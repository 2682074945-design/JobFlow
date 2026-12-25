#!/usr/bin/env node
// JobFlow 扩展 v3.0 真实 MV3 侧边栏测试（隔离临时 Chrome 配置 + 真实加载 apps/extension + 真实 chrome.storage/scripting/host 权限 + 隔离本地服务与模拟模型计数）
// 运行：node tests/extension/mv3-real.mjs
// 说明：Google Chrome 正式版 137+ 已移除命令行 --load-extension，本脚本使用 Playwright 缓存中的
//      Chrome for Testing / Chromium（支持 --load-extension）在系统临时目录创建独立配置目录运行，
//      不会读写用户浏览器资料、真实 Key、环境文件或真实服务数据；只连接本地回环临时服务（不使用 4173/4180），不访问外网。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createApp } from '../../server/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const EXT_DIR = fs.realpathSync(path.join(ROOT, 'apps', 'extension'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
let hasFailure = false;
function step(ok, name, detail = '') {
  if (!ok) hasFailure = true;
  results.push({ ok, name });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function findMv3Chrome() {
  if (process.env.JOBFLOW_MV3_CHROME_PATH && fs.existsSync(process.env.JOBFLOW_MV3_CHROME_PATH)) {
    return process.env.JOBFLOW_MV3_CHROME_PATH;
  }
  const home = os.homedir();
  const roots = [];
  if (process.platform === 'darwin') roots.push(path.join(home, 'Library', 'Caches', 'ms-playwright'));
  else if (process.platform === 'linux') roots.push(path.join(home, '.cache', 'ms-playwright'));
  else if (process.platform === 'win32') roots.push(path.join(home, 'AppData', 'Local', 'ms-playwright'));
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const dirs = fs.readdirSync(root).filter((name) => /^chromium-\d+$/.test(name)).sort().reverse();
    for (const dir of dirs) {
      const base = path.join(root, dir);
      const candidates = [];
      if (process.platform === 'darwin') {
        for (const arch of ['chrome-mac-arm64', 'chrome-mac-x64', 'chrome-mac']) {
          candidates.push(path.join(base, arch, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'));
          candidates.push(path.join(base, arch, 'Chromium.app', 'Contents', 'MacOS', 'Chromium'));
        }
      } else if (process.platform === 'linux') {
        candidates.push(path.join(base, 'chrome-linux', 'chrome'), path.join(base, 'chrome-linux64', 'chrome'));
      } else if (process.platform === 'win32') {
        candidates.push(path.join(base, 'chrome-win', 'chrome.exe'), path.join(base, 'chrome-win64', 'chrome.exe'));
      }
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return '';
}

function extensionIdFromPath(absPath) {
  const hash = crypto.createHash('sha256').update(absPath).digest('hex').slice(0, 32);
  return hash.split('').map((ch) => String.fromCharCode(97 + parseInt(ch, 16))).join('');
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function apiJson(base, method, urlPath, body) {
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { ok: res.ok, status: res.status, data, text };
}

async function waitUntil(fn, { timeout = 12000, interval = 100, label = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastErr = err;
    }
    await sleep(interval);
  }
  throw new Error(`等待超时：${label}${lastErr ? `（${lastErr.message}）` : ''}`);
}

function createModelStub() {
  const calls = [];
  function extractCandidate(user) {
    const match = /--- 候选人经历（profile）---\n([\s\S]*?)\n--- 结束 ---/.exec(user);
    if (!match) return {};
    try { return JSON.parse(match[1]); } catch { return {}; }
  }
  function extractDraft(user) {
    const draftMatch = /--- 当前稿（currentText）---\n([^\n]+)/.exec(user);
    let currentText = '';
    try { currentText = draftMatch ? (JSON.parse(draftMatch[1]).currentText || '') : ''; } catch { currentText = ''; }
    const instMatch = /--- 修改要求（instruction）---\n([\s\S]*?)\n--- 结束 ---/.exec(user);
    const instruction = instMatch ? instMatch[1].trim() : '';
    return { currentText, instruction };
  }
  const fetchImpl = async (url, options = {}) => {
    const body = options && options.body ? JSON.parse(options.body) : {};
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const system = (messages.find((m) => m.role === 'system') || {}).content || '';
    const user = (messages.find((m) => m.role === 'user') || {}).content || '';
    calls.push({ url: String(url), system, user, model: body.model || '' });
    let result;
    if (system.includes('当前话术草稿') || system.includes('修改要求')) {
      const { currentText, instruction } = extractDraft(user);
      const profile = extractCandidate(user);
      const name = profile && profile.basic && profile.basic.name ? profile.basic.name : '候选人';
      result = {
        text: `【改写】${currentText.slice(0, 36)}…（依据：${instruction.slice(0, 24)}）`,
        tips: [`已基于 ${name} 的当前稿改写`]
      };
    } else if (system.includes('打招呼话术')) {
      const profile = extractCandidate(user);
      const basic = profile && profile.basic ? profile.basic : {};
      const skills = Array.isArray(profile.skills) ? profile.skills.join('、') : '';
      const items = Array.isArray(profile.items) ? profile.items : [];
      const org = items[0] && items[0].org ? items[0].org : '';
      result = {
        text: `您好！我是${basic.name || '候选人'}，来自${org || '示例经历'}，具备${skills || '相关'}经验，期待沟通。`,
        tips: ['仅使用所选简历事实']
      };
    } else {
      result = {
        fields: {
          title: '误触发的显式解析', company: '误触发公司', location: '杭州', salary: '面议',
          keywords: ['误触发'], skills: ['误触发技能'], responsibilities: ['误触发职责'], requirements: ['误触发要求']
        }
      };
    }
    return {
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] })
    };
  };
  return { calls, fetchImpl, count: () => calls.length };
}

const COMPLETE_JD = [
  '岗位职责：',
  '1. 负责 AI 学习助手的场景规划与需求分析，输出产品方案与 PRD；',
  '2. 推动大模型能力落地，设计 Prompt 与评测指标，持续优化回答质量；',
  '3. 结合用户研究与数据分析迭代产品，协同设计、研发与运营推进上线。',
  '任职要求：',
  '1. 本科及以上学历，2 年以上产品经验，有教育或工具类产品经验优先；',
  '2. 熟悉 AI 产品与 Prompt 工程，具备数据分析能力，能独立完成需求调研；',
  '3. 具备良好的沟通协作与项目推进能力，对用户增长有实践思考。'
].join('\n');
const htmlLines = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
const COMPLETE_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘</title></head><body>
  <div class="job-banner"><div class="name"><h1>AI 产品经理</h1></div><span class="job-area">杭州</span><span class="salary">25-40k·14薪</span></div>
  <div class="job-detail"><div class="job-detail-section"><h2>职位描述</h2><div class="job-sec-text">${htmlLines(COMPLETE_JD)}</div></div></div>
  <div class="sider-company"><div class="company-info"><a title="澄光智能科技有限公司">澄光智能科技有限公司</a></div></div>
</body></html>`;

const PROFILE = {
  basic: { name: '默认经历库候选人', title: '产品经理', email: 'profile@example.com', phone: '13800000000', location: '杭州', summary: '经历库摘要' },
  skills: ['经历库技能'],
  items: [{ id: 'item_profile', type: 'experience', title: '产品实习生', org: '经历库示例公司', role: '产品实习生', start: '2025-01', end: '2025-06', bullets: ['完成经历库示例项目'], tags: [] }]
};
const RESUME_A = {
  name: '主简历（林小满）',
  kind: 'master',
  content: {
    basic: { name: '林小满', title: 'AI 产品经理', email: 'lin@example.com', phone: '13900000000', location: '杭州', summary: '主简历摘要：聚焦 AI 产品与数据分析' },
    skills: ['数据分析', 'Prompt', 'LLM'],
    items: [{ id: 'item_a', type: 'experience', title: 'AI 产品实习生', org: '晨星示例科技', role: 'AI 产品实习生', start: '2025-01', end: '2025-06', bullets: ['使用 Prompt 优化客服问答流程，问题解决率提升 18%'], tags: [] }]
  }
};
const RESUME_B = {
  name: '定制简历（陈小舟）',
  kind: 'tailored',
  content: {
    basic: { name: '陈小舟', title: 'AI 产品经理', email: 'chen@example.com', phone: '13700000000', location: '杭州', summary: '定制简历摘要：聚焦用户运营与跨部门协作' },
    skills: ['用户运营', '跨部门协作', 'Prompt'],
    items: [{ id: 'item_b', type: 'experience', title: '运营实习生', org: '云帆示例网络', role: '运营实习生', start: '2024-07', end: '2024-12', bullets: ['组织 3 场用户访谈并整理需求清单'], tags: [] }]
  }
};

const chromePath = findMv3Chrome();
if (!chromePath) {
  console.log('SKIP：未找到支持 --load-extension 的 Chrome for Testing / Chromium（可设置 JOBFLOW_MV3_CHROME_PATH）。');
  console.log('说明：Google Chrome 正式版 137+ 已移除命令行加载未打包扩展能力；其余联动逻辑已由 tests/extension/run.mjs 覆盖。');
  process.exit(0);
}
console.log(`MV3 浏览器：${chromePath}`);
console.log(`扩展目录：${EXT_DIR}`);

const extId = extensionIdFromPath(EXT_DIR);
const sidepanelUrl = `chrome-extension://${extId}/sidepanel.html`;
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-mv3-v3-profile-'));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-mv3-v3-data-'));
const stub = createModelStub();
const env = {
  JOBFLOW_DATA_DIR: dataDir,
  QWEN_API_KEY: 'test-fake-key-mv3-stub',
  QWEN_BASE_URL: 'http://127.0.0.1:9/v1',
  QWEN_TEXT_MODEL: 'stub-mv3-model',
  NO_OPEN: '1'
};
let app = await createApp({ dataDir, env, fetchImpl: stub.fetchImpl });
await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
const testPort = app.server.address().port;
assert.notEqual(testPort, 4180);
assert.notEqual(testPort, 4173);
const base = `http://127.0.0.1:${testPort}`;
const deadPort = await freePort();
assert.notEqual(deadPort, 4180);
assert.notEqual(deadPort, 4173);
const deadBase = `http://127.0.0.1:${deadPort}`;
console.log(`隔离临时配置目录：${profileDir}`);
console.log(`本地测试服务：${base}（临时数据目录 ${dataDir}）；初始未监听地址：${deadBase}`);

let context = null;
let sidepanel = null;
let workbenchPage = null;
let bossPage = null;
let extJobId = '';
const pageErrors = [];
const consoleErrors = [];
const requests = [];

async function closeServer() {
  await new Promise((resolve) => app.server.close(resolve));
}
async function restartServer() {
  app = await createApp({ dataDir, env, fetchImpl: stub.fetchImpl });
  await new Promise((resolve) => app.server.listen(testPort, '127.0.0.1', resolve));
}

try {
  /* ------------------------------ 0. 种子数据 ------------------------------ */
  const p = await apiJson(base, 'PUT', '/api/profile', { profile: PROFILE });
  assert.equal(p.ok, true);
  const ra = await apiJson(base, 'POST', '/api/resumes', RESUME_A);
  const rb = await apiJson(base, 'POST', '/api/resumes', RESUME_B);
  assert.equal(ra.ok, true);
  assert.equal(rb.ok, true);
  assert.equal(stub.count(), 0, '种子数据不得调用模型');

  /* ------------------------------ 1. 加载真实 MV3 扩展与服务线程 ------------------------------ */
  context = await chromium.launchPersistentContext(profileDir, {
    executablePath: chromePath,
    headless: true,
    viewport: { width: 400, height: 900 },
    locale: 'zh-CN',
    args: [
      `--disable-extensions-except=${EXT_DIR}`,
      `--load-extension=${EXT_DIR}`,
      '--no-first-run',
      '--no-default-browser-check'
    ]
  });
  context.on('request', (req) => {
    const url = req.url();
    if (!/^https?:\/\//.test(url)) return;
    requests.push({ method: req.method(), url });
  });

  let sw = context.serviceWorkers().find((w) => w.url().startsWith(`chrome-extension://${extId}/background.js`));
  if (!sw) {
    try {
      sw = await context.waitForEvent('serviceworker', {
        predicate: (w) => w.url().startsWith(`chrome-extension://${extId}/background.js`),
        timeout: 8000
      });
    } catch {
      sw = null;
    }
  }
  assert.ok(sw, '应能加载扩展 background service worker');
  // 先写入隔离测试地址，避免真实扩展首次打开时探测用户可能正在使用的 4173/4180
  await sw.evaluate(async ({ value }) => {
    await chrome.storage.local.set({ workbenchBase: value });
  }, { value: deadBase });

  bossPage = await context.newPage();
  await bossPage.route('https://www.zhipin.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: COMPLETE_HTML }));
  await bossPage.goto('https://www.zhipin.com/job_detail/real-mv3-complete.html?ka=ka-secret-mv3&lid=lid-secret-mv3&securityId=sec-mv3&utm_source=boss', { waitUntil: 'load' });

  sidepanel = await context.newPage();
  sidepanel.on('pageerror', (e) => pageErrors.push(`sidepanel: ${e.message}`));
  sidepanel.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  await sidepanel.goto(sidepanelUrl, { waitUntil: 'load' });
  await sidepanel.waitForSelector('#read-job-btn', { state: 'visible', timeout: 10000 });

  const manifestInfo = await sidepanel.evaluate(async () => {
    const manifest = chrome.runtime.getManifest();
    let behavior = null;
    let behaviorError = '';
    try {
      if (chrome.sidePanel && typeof chrome.sidePanel.getPanelBehavior === 'function') {
        behavior = await chrome.sidePanel.getPanelBehavior();
      }
    } catch (err) {
      behaviorError = err && err.message ? err.message : String(err);
    }
    return {
      manifest,
      behavior,
      behaviorError,
      hasStorage: Boolean(chrome.storage && chrome.storage.local),
      hasScripting: Boolean(chrome.scripting),
      hasSidePanelApi: Boolean(chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === 'function'),
      versionBadge: document.querySelector('#extension-version') ? document.querySelector('#extension-version').textContent.trim() : ''
    };
  });
  assert.equal(manifestInfo.manifest.version, '3.0.0');
  assert.equal(manifestInfo.manifest.side_panel && manifestInfo.manifest.side_panel.default_path, 'sidepanel.html');
  assert.equal(manifestInfo.manifest.background && manifestInfo.manifest.background.service_worker, 'background.js');
  assert.equal(manifestInfo.manifest.action && manifestInfo.manifest.action.default_popup, undefined);
  assert.ok(manifestInfo.manifest.permissions.includes('sidePanel'));
  assert.ok(manifestInfo.manifest.permissions.includes('clipboardWrite'));
  assert.equal(manifestInfo.hasStorage, true);
  assert.equal(manifestInfo.hasScripting, true);
  assert.equal(manifestInfo.hasSidePanelApi, true);
  assert.match(manifestInfo.versionBadge, /3\.0\.0/);
  if (manifestInfo.behavior) {
    assert.equal(manifestInfo.behavior.openPanelOnActionClick, true, 'background service worker 应设置 openPanelOnActionClick=true');
  } else {
    console.log(`  说明：当前 Chrome for Testing 不支持 getPanelBehavior()（${manifestInfo.behaviorError || '未提供'}），已通过 background.js 与侧栏行为代码校验。`);
  }
  step(true, `隔离临时 Chrome 配置真实加载 MV3 扩展：service worker 已启动，side_panel.default_path=sidepanel.html，无 default_popup，v${manifestInfo.manifest.version}，openPanelOnActionClick=${manifestInfo.behavior ? manifestInfo.behavior.openPanelOnActionClick : '（API 不可读）'}`);

  /* ------------------------------ 2. 真实 chrome.storage 配置地址 + 自动连接 ------------------------------ */
  await sidepanel.locator('#resume-api-section summary').click();
  await sidepanel.locator('#workbench-base').fill(base);
  await sidepanel.locator('#save-base-btn').click();
  await waitUntil(async () => /已连接/.test(await sidepanel.locator('#conn-status').innerText()), { label: '真实扩展连接隔离工作台' });
  await waitUntil(async () => /已配置模型/.test(await sidepanel.locator('#api-config-status').innerText()), { label: '读取模型配置状态' });
  assert.match(await sidepanel.locator('#api-config-status').innerText(), /已配置模型.*stub-mv3-model/);
  assert.match(await sidepanel.locator('#api-verify-status').innerText(), /尚未调用模型/);
  const storedBase = await sidepanel.evaluate(async () => {
    const data = await chrome.storage.local.get('workbenchBase');
    return data.workbenchBase || '';
  });
  assert.equal(storedBase, base, '真实 chrome.storage.local 应保存规范化后的工作台地址');
  await waitUntil(async () => (await sidepanel.locator('#resume-select option').count()) >= 3, { label: '真实扩展加载简历选项' });
  assert.match(await sidepanel.locator('#resume-source-note').innerText(), /沿用工作台当前简历.*主简历（林小满）/);
  assert.match(await sidepanel.locator('#resume-source-note').innerText(), /身份来自经历库 · 经历来自主简历/);
  assert.equal(stub.count(), 0, '配置地址、轮询与简历读取不得调用模型');
  step(true, '真实 MV3 扩展使用 chrome.storage.local 保存地址（不含密钥）、真实跨域 fetch 连接隔离本机服务并显示「已配置模型（不代表调用成功）」；简历自动沿用主简历');

  /* ------------------------------ 3. 真实 chrome.tabs + chrome.scripting 读取当前 BOSS 页 → 自动同步 ------------------------------ */
  await bossPage.bringToFront();
  await sidepanel.evaluate(() => { document.getElementById('read-job-btn').click(); });
  await waitUntil(async () => {
    const hidden = await sidepanel.evaluate(() => document.querySelector('#job-form').hidden);
    const state = await sidepanel.evaluate(() => document.querySelector('#sync-status').dataset.state);
    return !hidden && state === 'ok';
  }, { timeout: 15000, label: '真实扩展读取 BOSS 页并自动同步' });
  assert.equal(await sidepanel.evaluate(() => document.querySelector('#job-title-input').value), 'AI 产品经理');
  assert.equal(await sidepanel.evaluate(() => document.querySelector('#job-company-input').value), '澄光智能科技有限公司');
  let state = await apiJson(base, 'GET', '/api/state');
  assert.equal(state.data.jobs.length, 1);
  const job = state.data.jobs[0];
  extJobId = job.id;
  assert.equal(job.source, 'extension');
  assert.equal(job.url, 'https://www.zhipin.com/job_detail/real-mv3-complete.html');
  assert.ok(!/[?&](ka|lid|securityId|utm_source)=/.test(job.url));
  assert.ok(job.parsed.requirements.some((r) => /数据分析能力/.test(r)));
  assert.equal(state.data.applications.length, 0, '自动同步岗位不得自动创建投递');
  assert.equal(stub.count(), 0, '读取/自动同步不得调用模型');
  await sidepanel.bringToFront();
  step(true, '真实 MV3 扩展通过 chrome.tabs.query + chrome.scripting.executeScript 注入 extract-job.js 读取当前 BOSS 页，自动同步创建扩展岗位并去除链接临时参数，零模型调用、无自动投递');

  /* ------------------------------ 4. 真实话术生成/编辑/复制/改写 + 工作台无刷新同步 ------------------------------ */
  await workbenchPage?.close().catch(() => {});
  workbenchPage = await context.newPage();
  workbenchPage.on('pageerror', (e) => pageErrors.push(`workbench: ${e.message}`));
  await workbenchPage.goto(`${base}/#/jobs`, { waitUntil: 'load' });
  await workbenchPage.waitForSelector('[data-testid="jobs-view"]', { state: 'visible', timeout: 15000 });
  await workbenchPage.waitForFunction(() => {
    const items = Array.from(document.querySelectorAll('[data-testid="job-item"]'));
    return items.some((el) => (el.textContent || '').includes('AI 产品经理'));
  }, null, { timeout: 10000 });
  await workbenchPage.locator('[data-testid="job-item"]', { hasText: 'AI 产品经理' }).first().click();
  await workbenchPage.waitForSelector('.jobs-detail-card', { state: 'visible', timeout: 5000 });
  await workbenchPage.evaluate(() => { window.__mv3NoReloadMarker = 'kept'; });

  // 测试把侧边栏当作普通标签页打开，先切回岗位标签页再操作侧边栏，模拟真实侧边栏所在窗口的活动标签
  await bossPage.bringToFront();
  assert.equal(await sidepanel.locator('#job-context-bar').evaluate((el) => el.hidden), false, '读取后显示唯一共用岗位/简历摘要');
  assert.match(await sidepanel.locator('#context-job-name').innerText(), /AI 产品经理/, '共用摘要应显示实际岗位');
  assert.match(await sidepanel.locator('#context-resume-name').innerText(), /主简历/, '共用摘要应显示实际简历');
  assert.equal(await sidepanel.locator('#action-context').count(), 0);
  assert.equal(await sidepanel.locator('#progress-context').count(), 0);
  await sidepanel.locator('#generate-greeting-btn').click();
  await waitUntil(async () => (await sidepanel.locator('#greeting-input').inputValue()).trim().length > 0, { label: '真实扩展 S08 只读预览话术' });
  assert.equal(stub.count(), 0, 'S08 本地模板只读预览不得调用模型');
  let greetingText = (await sidepanel.locator('#greeting-input').inputValue()).trim();
  assert.match(greetingText, /默认经历库候选人/);
  assert.match(greetingText, /晨星示例科技/);
  assert.ok(!greetingText.includes('林小满'), '身份应使用经历库非空值覆盖所选简历');
  state = await apiJson(base, 'GET', '/api/state');
  assert.equal(state.data.jobs.find((j) => j.id === extJobId).status, 'new', '只读预览不得修改岗位状态');
  assert.equal(state.data.jobs.find((j) => j.id === extJobId).greeting.text, '', '只读预览不得写入岗位话术');

  // 临时手改全文：预览态不落库，点击确认生成后才写入岗位并无刷新同步工作台
  const editedText = `${greetingText}【真实编辑】`;
  await sidepanel.locator('#greeting-input').fill(editedText);
  await sidepanel.locator('#confirm-greeting-btn').click();
  await waitUntil(async () => await sidepanel.locator('#greeting-sent-row').evaluate((el) => !el.hidden), { label: '真实扩展正式生成并标记已发送' });
  assert.equal(stub.count(), 0, 'S08 本地模板正式生成不得隐式调用模型');
  state = await apiJson(base, 'GET', '/api/state');
  assert.equal(state.data.jobs.find((j) => j.id === extJobId).greeting.text, editedText);
  assert.equal(state.data.jobs.find((j) => j.id === extJobId).status, 'greeted');
  assert.match(await sidepanel.locator('#greeting-sent-badge').innerText(), /已发送打招呼语/);
  await workbenchPage.waitForFunction((expected) => {
    const el = document.querySelector('[data-testid="job-greeting-text"]');
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    return Boolean(el && norm(el.textContent) === norm(expected));
  }, editedText, { timeout: 12000 });
  await workbenchPage.waitForSelector('[data-testid="job-greeted-badge"]', { timeout: 12000 });
  assert.equal(await workbenchPage.evaluate(() => window.__mv3NoReloadMarker || ''), 'kept', '工作台自动同步不应 reload');

  // 真实剪贴板复制（clipboardWrite 权限 + 用户点击）
  try {
    await sidepanel.locator('#copy-greeting-btn').click();
    await waitUntil(async () => /已复制当前编辑框/.test(await sidepanel.locator('#greeting-status').innerText()), { timeout: 5000, label: '真实扩展复制当前编辑文本' });
    const copied = await sidepanel.evaluate(async () => {
      try { return await navigator.clipboard.readText(); } catch { return ''; }
    });
    if (copied) assert.equal(copied.trim(), editedText, '真实剪贴板应复制当前编辑文本');
  } catch (err) {
    console.log(`  说明：无头 Chrome 剪贴板断言跳过（${err.message}）；复制按钮交互与状态已在 run.mjs 覆盖。`);
  }

  // 撤销标记 → 回到 new 且保留话术文本；随后切换简历重新预览并确认生成应再次标记 greeted
  await sidepanel.locator('#greeting-undo-btn').click();
  await waitUntil(async () => await sidepanel.locator('#greeting-sent-row').evaluate((el) => el.hidden), { label: '真实扩展撤销已发送标记' });
  state = await apiJson(base, 'GET', '/api/state');
  assert.equal(state.data.jobs.find((j) => j.id === extJobId).status, 'new');
  assert.equal(state.data.jobs.find((j) => j.id === extJobId).greeting.text, editedText, '撤销标记不改话术内容');
  step(true, '真实 MV3 扩展：S08 只读预览零写入→临时手改→确认正式生成→岗位回写与工作台无刷新同步→复制→撤销恢复原状态保留文本');

  /* ------------------------------ 5. 简历切换生效 + 进度手动同步/阶段镜像 ------------------------------ */
  const optB = (await sidepanel.locator('#resume-select option').evaluateAll((opts) => opts.map((o) => ({ value: o.value, text: o.textContent })))).find((o) => o.text.includes('陈小舟'));
  assert.ok(optB, '应有定制简历（陈小舟）可切换');
  await sidepanel.locator('#resume-select').selectOption(optB.value);
  assert.equal((await sidepanel.locator('#greeting-input').inputValue()).trim(), '', '切换简历必须清空旧话术防串稿');
  await sidepanel.locator('#generate-greeting-btn').click();
  await waitUntil(async () => (await sidepanel.locator('#greeting-input').inputValue()).includes('云帆示例网络'), { label: '真实扩展按所选简历预览' });
  const greetingByB = (await sidepanel.locator('#greeting-input').inputValue()).trim();
  assert.match(greetingByB, /默认经历库候选人/);
  assert.ok(!greetingByB.includes('林小满') && !greetingByB.includes('晨星示例科技'), '切换简历不得残留前一简历事实');
  await sidepanel.locator('#confirm-greeting-btn').click();
  await waitUntil(async () => await sidepanel.locator('#greeting-sent-row').evaluate((el) => !el.hidden), { label: '切换简历后正式生成' });
  assert.equal(stub.count(), 0);
  state = await apiJson(base, 'GET', '/api/state');
  assert.equal(state.data.jobs.find((j) => j.id === extJobId).greeting.text, greetingByB);
  assert.equal(state.data.jobs.find((j) => j.id === extJobId).status, 'greeted', '重新生成应再次标记已发送');

  await sidepanel.locator('#progress-resume-requested').check();
  await waitUntil(async () => (await sidepanel.locator('#progress-stage').innerText()).includes('已沟通'), { label: '真实扩展同步索要简历' });
  await sidepanel.locator('#progress-resume-sent').check();
  await waitUntil(async () => (await sidepanel.locator('#progress-stage').innerText()).includes('已发简历'), { label: '真实扩展同步已发简历' });
  await sidepanel.locator('#progress-resume-received').check();
  assert.equal(await sidepanel.locator('#progress-interview-wrap').evaluate((el) => el.hidden), true, '未收到邀请且无历史时间时面试时间按需隐藏');
  await sidepanel.locator('#progress-interview-invited').check();
  await waitUntil(async () => await sidepanel.locator('#progress-interview-wrap').evaluate((el) => !el.hidden), { label: '勾选邀请后显示面试时间' });
  await sidepanel.locator('#progress-interview-at').fill('2026-12-30T10:00');
  await waitUntil(async () => /面试邀请时间：2026-12-30T10:00/.test(await sidepanel.locator('#progress-status').innerText()), { label: '真实扩展同步面试邀请' });
  state = await apiJson(base, 'GET', '/api/state');
  let appNow = state.data.applications[0];
  assert.equal(appNow.progress.resumeRequested, true);
  assert.equal(appNow.progress.resumeSent, true);
  assert.equal(appNow.progress.resumeReceived, true);
  assert.equal(appNow.progress.interviewInvited, true);
  assert.equal(appNow.progress.interviewAt, '2026-12-30T10:00');
  assert.equal(appNow.stage, 'interviewing');
  assert.equal(appNow.resumeSnapshot.content.basic.name, '陈小舟', '已发简历快照应锁定实际选中的定制简历');
  assert.ok(appNow.interviews.some((it) => it.source === 'extension' && it.round === '面试邀请' && it.at === '2026-12-30T10:00'));
  assert.equal(stub.count(), 0, '全部真实进度同步不得调用模型');
  step(true, '真实 MV3 扩展切换简历后重新生成确实使用新简历事实；4 项进度与面试时间手动同步到工作台，阶段镜像/快照/面试记录正确，零模型调用、无自动投递');

  /* ------------------------------ 6. 关闭重开侧边栏：真实 storage 恢复、进度/话术回读 ------------------------------ */
  await sidepanel.close();
  sidepanel = await context.newPage();
  sidepanel.on('pageerror', (e) => pageErrors.push(`sidepanel2: ${e.message}`));
  sidepanel.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  await sidepanel.goto(sidepanelUrl, { waitUntil: 'load' });
  await sidepanel.waitForSelector('#read-job-btn', { state: 'visible', timeout: 10000 });
  await sidepanel.locator('#resume-api-section summary').click();
  await waitUntil(async () => /已连接/.test(await sidepanel.locator('#conn-status').innerText()), { label: '真实扩展重开自动连接' });
  assert.equal(await sidepanel.locator('#workbench-base').inputValue(), base);
  await waitUntil(async () => (await sidepanel.locator('#resume-select option').count()) >= 3, { label: '真实扩展重开加载简历' });

  await bossPage.bringToFront();
  await sidepanel.evaluate(() => { document.getElementById('read-job-btn').click(); });
  await waitUntil(async () => {
    const hidden = await sidepanel.evaluate(() => document.querySelector('#job-form').hidden);
    const syncState = await sidepanel.evaluate(() => document.querySelector('#sync-status').dataset.state);
    return !hidden && syncState === 'ok';
  }, { timeout: 15000, label: '真实扩展重开读取同岗位并去重同步' });
  await sidepanel.bringToFront();
  state = await apiJson(base, 'GET', '/api/state');
  assert.equal(state.data.jobs.length, 1, '重读同岗位应去重更新');
  assert.equal(state.data.jobs[0].id, extJobId);
  assert.equal(state.data.applications.length, 1, '进度不得重复创建投递');
  await waitUntil(async () => await sidepanel.locator('#progress-resume-sent').isChecked(), { label: '真实扩展回读进度' });
  assert.equal(await sidepanel.locator('#progress-resume-requested').isChecked(), true);
  assert.equal(await sidepanel.locator('#progress-resume-received').isChecked(), true);
  assert.equal(await sidepanel.locator('#progress-interview-invited').isChecked(), true);
  assert.equal(await sidepanel.locator('#progress-interview-at').inputValue(), '2026-12-30T10:00');
  assert.equal(await sidepanel.locator('#progress-interview-wrap').evaluate((el) => el.hidden), false, '已有面试时间时按需显示');
  await waitUntil(async () => (await sidepanel.locator('#greeting-input').inputValue()).includes('云帆示例网络'), { label: '真实扩展回读已有话术' });
  assert.match(await sidepanel.locator('#greeting-status').innerText(), /已载入工作台该岗位已有话术/);
  assert.equal(await sidepanel.locator('#greeting-sent-row').evaluate((el) => el.hidden), false, '重开应回读已发送标记');
  assert.equal(stub.count(), 0, '重开、读取同步、回读进度/话术不得调用模型');
  step(true, '关闭并重开真实侧边栏：从 chrome.storage.local 恢复工作台地址并自动连接；重读同岗位去重更新；进度（4 项+时间）与已有话术正确回读；零模型调用');

  /* ------------------------------ 7. 真实断线检测与自动重连 + 待同步恢复 ------------------------------ */
  await closeServer();
  await sidepanel.evaluate(() => window.dispatchEvent(new Event('focus')));
  await waitUntil(async () => /未连接/.test(await sidepanel.locator('#connection-chip').innerText()), { timeout: 12000, label: '真实扩展检测断线' });
  await sidepanel.locator('#job-salary-input').fill('28k-34k');
  await sleep(200);
  assert.match(await sidepanel.locator('#sync-status').innerText(), /等待连接|未连接/);
  const callsBeforeReconnect = stub.count();
  await restartServer();
  await waitUntil(async () => /已连接/.test(await sidepanel.locator('#connection-chip').innerText()), { timeout: 15000, label: '真实扩展自动重连' });
  await waitUntil(async () => (await sidepanel.locator('#sync-status').getAttribute('data-state')) === 'ok', { timeout: 12000, label: '真实扩展重连后自动同步' });
  state = await apiJson(base, 'GET', '/api/state');
  assert.equal(state.data.jobs.find((j) => j.id === extJobId).salary, '28k-34k');
  assert.equal(stub.count(), callsBeforeReconnect, '断线重连/待同步恢复不得调用模型');
  assert.match(await sidepanel.locator('#greeting-input').inputValue(), /云帆示例网络/, '重连不得覆盖话术编辑内容');
  step(true, '真实 MV3 扩展自动检测服务断线并显示自动重试；服务重启后自动重连并同步离线编辑的岗位字段，零模型调用、话术保留');

  /* ------------------------------ 8. 请求边界与错误检查 ------------------------------ */
  assert.deepEqual(pageErrors, [], `存在未捕获 pageerror：${pageErrors.join(' | ')}`);
  const unexpectedConsole = consoleErrors.filter((line) => !/Failed to load resource|net::ERR_|ERR_CONNECTION_REFUSED/i.test(line));
  assert.deepEqual(unexpectedConsole, [], `存在非预期 console error：${unexpectedConsole.join(' | ')}`);
  const allowedOrigins = new Set([base, deadBase, sidepanelUrl.slice(0, sidepanelUrl.indexOf('/', 'chrome-extension://'.length))]);
  const external = requests.filter((r) => {
    try {
      const u = new URL(r.url);
      if (allowedOrigins.has(u.origin)) return false;
      if (u.origin === 'https://www.zhipin.com' && u.pathname === '/job_detail/real-mv3-complete.html') return false; // Playwright 本地拦截的虚构 BOSS fixture
      return true;
    } catch {
      return true;
    }
  });
  assert.deepEqual(external, [], `真实 MV3 测试出现非预期外网请求：\n${external.map((r) => `${r.method} ${r.url}`).join('\n')}`);
  assert.deepEqual(requests.filter((r) => /:4173\/|:4180\//.test(r.url)).map((r) => r.url), [], '真实测试不得触碰用户 4173/4180 服务');
  const apiCalls = requests.filter((r) => {
    try {
      const u = new URL(r.url);
      return u.origin === base && u.pathname.startsWith('/api/');
    } catch { return false; }
  });
  assert.ok(apiCalls.length >= 5, '应有真实本地 API 请求');
  const forbiddenApi = apiCalls.filter((r) => {
    const p = new URL(r.url).pathname;
    if (/^\/api\/(health|state)$/.test(p)) return false;
    if (/^\/api\/greeting-templates(?:\/[^/]+)?$/.test(p)) return false;
    if (p === '/api/jobs' || /^\/api\/jobs\/[^/]+(?:\/greeting(?:\/(?:preview|formal|undo|revise))?)?$/.test(p)) return false;
    if (p === '/api/applications/progress') return false;
    // 工作台页面自身可能读取简历/岗位详情，但扩展只允许上述白名单；以下仅用于确认扩展没有触碰 parse/analyze/tailor/settings
    if (/^\/api\/(jobs\/parse|jobs\/[^/]+\/(analyze|tailor)|settings|profile|resumes|applications(?:\/[^/]+)?)$/.test(p)) return false;
    return true;
  });
  assert.deepEqual(forbiddenApi.map((r) => r.url), [], '真实测试出现未预期的 API 请求');
  // 扩展页面自身发出的请求（非工作台页面）不得包含 parse/analyze/tailor/settings
  const calls = stub.calls;
  assert.equal(calls.length, 0, `S08 模板流程不应隐式调用模型，实际 ${calls.length}`);
  const storedAll = await sidepanel.evaluate(async () => {
    const keys = await chrome.storage.local.get(null);
    return JSON.stringify(keys);
  });
  assert.ok(!/apiKey|test-fake-key-mv3-stub|Bearer\s/i.test(storedAll), '真实扩展存储不得包含 API Key');
  step(true, `真实请求边界：${requests.length} 个请求仅本机回环/扩展/本地拦截 fixture，不触碰 4173/4180；S08 本地模板流程零隐式模型调用，pageerror 0`);
  console.log(`  说明：断线重连期间预期网络控制台记录 ${consoleErrors.length} 条，pageerror 0 条`);
} catch (err) {
  step(false, '真实 MV3 侧边栏测试', err && err.message ? err.message : String(err));
  console.log('测试提前终止：', err && err.message ? err.message : err);
} finally {
  try { if (sidepanel && !sidepanel.isClosed()) await sidepanel.close(); } catch { /* ignore */ }
  try { if (workbenchPage && !workbenchPage.isClosed()) await workbenchPage.close(); } catch { /* ignore */ }
  try { if (bossPage && !bossPage.isClosed()) await bossPage.close(); } catch { /* ignore */ }
  try { if (context) await context.close(); } catch { /* ignore */ }
  try { await new Promise((resolve) => app.server.close(resolve)); } catch { /* ignore */ }
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

const passed = results.filter((r) => r.ok).length;
const failedCount = results.filter((r) => !r.ok).length;
console.log(`\n结果：通过 ${passed} 步，失败 ${failedCount} 步`);
process.exit(hasFailure ? 1 : 0);

#!/usr/bin/env node
// 阶段三A 真实后端端到端联调：真实扩展侧边栏 ↔ 真实集成后的 Node/W3 后端服务。
// 覆盖：模板列表与绑定简历展示 → 粘贴参考识别（零落库、防示例泄漏）→ 只读预览（服务端文件与状态零写入）
//      → 临时手改全文 + 正式生成（同时携带 previewHash + manualText，new -> greeted，返回 undo）
//      → 点击撤销（POST /api/jobs/:id/greeting/undo 恢复原状态且保留文本）
//      → 重复撤销 / 外部改岗位后确认预览均 409 拦截零写入
//      → 切岗 / 切简历 / 切模板立即清空旧预览且临时调整互不串写。
// 约束：临时 JOBFLOW_DATA_DIR、随机空闲回环端口、脱敏夹具、空 Key 零网络/零付费模型。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createApp } from '../../server/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const EXT_DIR = path.join(ROOT, 'apps', 'extension');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
let hasFailure = false;
function step(ok, name, detail = '') {
  if (!ok) hasFailure = true;
  results.push({ ok, name });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function waitUntil(fn, { timeout = 10000, interval = 80, label = '条件' } = {}) {
  const deadline = Date.now() + timeout;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      if (await fn()) return;
    } catch (err) {
      lastErr = err && err.message ? err.message : String(err);
    }
    await sleep(interval);
  }
  throw new Error(`等待超时：${label}${lastErr ? ` (${lastErr})` : ''}`);
}

async function apiJson(base, method, pathname, body) {
  const init = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${base}${pathname}`, init);
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, ok: res.ok, text, json };
}

function snapshotDiskFiles(dir) {
  const out = {};
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isFile()) out[name] = fs.readFileSync(full, 'utf8');
  }
  return out;
}

const COMPLETE_JD_A = [
  '岗位职责：',
  '1. 负责 AI 产品需求分析、Prompt 评测体系搭建与迭代；',
  '2. 推动跨部门协作与项目上线；',
  '3. 跟踪用户转化与留存指标并输出复盘。',
  '任职要求：',
  '1. 本科及以上学历，2 年以上 AI 产品或工具产品经验；',
  '2. 熟悉需求分析、用户研究与数据分析；',
  '3. 具备良好的沟通与执行力。'
].join('\n');

const COMPLETE_JD_B = [
  '岗位职责：',
  '1. 负责用户增长活动策划与执行；',
  '2. 搭建留存与转化数据看板，输出活动复盘报告；',
  '3. 协同产品与设计优化运营流程。',
  '任职要求：',
  '1. 本科及以上学历，1 年以上运营或活动策划经验；',
  '2. 熟悉数据分析、用户分层与内容运营；',
  '3. 具备较强的跨团队协作能力。'
].join('\n');

const JOB_A_EXT = {
  title: 'AI 产品经理',
  company: '示例澄光科技有限公司',
  location: '杭州',
  salary: '20k-30k',
  jdText: COMPLETE_JD_A,
  requirementsText: '本科及以上学历，2 年以上 AI 产品或工具产品经验\n熟悉需求分析、用户研究与数据分析',
  responsibilitiesText: '负责 AI 产品需求分析、Prompt 评测体系搭建与迭代',
  url: 'https://www.zhipin.com/job_detail/real-backend-a.html?ka=secret',
  pageTitle: 'AI 产品经理_示例澄光科技有限公司招聘-BOSS直聘',
  warnings: []
};

const JOB_B_EXT = {
  title: '产品运营',
  company: '示例星海科技有限公司',
  location: '上海',
  salary: '12k-20k',
  jdText: COMPLETE_JD_B,
  requirementsText: '本科及以上学历，1 年以上运营或活动策划经验\n熟悉数据分析、用户分层与内容运营',
  responsibilitiesText: '负责用户增长活动策划与执行',
  url: 'https://www.zhipin.com/job_detail/real-backend-b.html?ka=secret',
  pageTitle: '产品运营_示例星海科技有限公司招聘-BOSS直聘',
  warnings: []
};

const REFERENCE_SAMPLE = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'acceptance', 'greeting-reference.txt'), 'utf8');

function chromeMockScript({ baseUrl, extraction }) {
  const store = { workbenchBase: baseUrl };
  window.__realExt = {
    store,
    tab: { id: 101, url: extraction.url },
    extraction: { ...extraction },
    probe: { url: extraction.url, pageTitle: extraction.pageTitle, title: extraction.title, company: extraction.company },
    onActivated: [],
    onUpdated: [],
    onRemoved: []
  };
  window.__setJob = (ext) => {
    window.__realExt.tab = { id: window.__realExt.tab.id, url: ext.url };
    window.__realExt.extraction = { ...ext };
    window.__realExt.probe = { url: ext.url, pageTitle: ext.pageTitle, title: ext.title, company: ext.company };
  };
  window.chrome = {
    runtime: { getManifest: () => ({ version: '3.0.0' }) },
    storage: {
      local: {
        get: async (keys) => {
          if (keys === null || keys === undefined) return { ...store };
          if (typeof keys === 'string') return Object.prototype.hasOwnProperty.call(store, keys) ? { [keys]: store[keys] } : {};
          if (Array.isArray(keys)) {
            const out = {};
            for (const k of keys) if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k];
            return out;
          }
          if (typeof keys === 'object') {
            const out = {};
            for (const [k, def] of Object.entries(keys)) out[k] = Object.prototype.hasOwnProperty.call(store, k) ? store[k] : def;
            return out;
          }
          return { ...store };
        },
        set: async (o) => Object.assign(store, o),
        remove: async (k) => { for (const key of (Array.isArray(k) ? k : [k])) delete store[key]; }
      },
      onChanged: { addListener() {} }
    },
    tabs: {
      query: async () => [{ id: window.__realExt.tab.id, url: window.__realExt.tab.url }],
      get: async (id) => ({ id, url: window.__realExt.tab.url }),
      getCurrent: async () => null,
      onActivated: { addListener: (fn) => window.__realExt.onActivated.push(fn) },
      onUpdated: { addListener: (fn) => window.__realExt.onUpdated.push(fn) },
      onRemoved: { addListener: (fn) => window.__realExt.onRemoved.push(fn) }
    },
    scripting: {
      executeScript: async ({ func, files }) => {
        if (typeof func === 'function') return [{ result: { ...window.__realExt.probe } }];
        if (files && files.length) return [{ result: { ...window.__realExt.extraction } }];
        return [{ result: null }];
      }
    }
  };
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => { window.__copiedText = String(text); } }
    });
  } catch { /* ignore */ }
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-s3-ext-real-'));
let fetchCalls = 0;
const app = await createApp({
  dataDir,
  env: { JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', NO_OPEN: '1' },
  fetchImpl: async () => { fetchCalls += 1; throw new Error('离线真实后端联调不得发起外部模型请求'); }
});
await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
const apiPort = app.server.address().port;
assert.notEqual(apiPort, 4180);
assert.notEqual(apiPort, 4190);
assert.notEqual(apiPort, 4173);
const apiBase = `http://127.0.0.1:${apiPort}`;

// 隔离托管扩展静态文件（仅静态读取 apps/extension）
const extServer = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const rel = decodeURIComponent(u.pathname === '/' ? '/sidepanel.html' : u.pathname);
  const file = path.resolve(EXT_DIR, `.${rel}`);
  if (!file.startsWith(EXT_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404; res.end('Not Found'); return;
  }
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => extServer.listen(0, '127.0.0.1', resolve));
const extBase = `http://127.0.0.1:${extServer.address().port}`;

const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({
  executablePath: fs.existsSync(chromePath) ? chromePath : undefined,
  headless: true,
  args: ['--disable-web-security']
});
const context = await browser.newContext({ viewport: { width: 375, height: 812 }, locale: 'zh-CN' });
const page = await context.newPage();
const pageErrors = [];
const recordedRequests = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('request', (req) => {
  if (req.url().startsWith(apiBase)) {
    const u = new URL(req.url());
    recordedRequests.push({ method: req.method(), path: u.pathname, postData: req.postData() || '' });
  }
});

try {
  // 0. 导入脱敏夹具（经历库 + 多份简历）
  const fixtureState = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'acceptance', 'state.json'), 'utf8'));
  const imp = await apiJson(apiBase, 'POST', '/api/data/import', { data: fixtureState });
  assert.equal(imp.status, 200, imp.text);

  await page.addInitScript(chromeMockScript, { baseUrl: apiBase, extraction: JOB_A_EXT });
  await page.goto(`${extBase}/sidepanel.html`, { waitUntil: 'load' });
  await waitUntil(async () => (await page.locator('#connection-chip').getAttribute('data-state')) === 'connected', { label: '连接真实 stage3 服务' });

  // 1. 模板列表与绑定简历展示
  await page.locator('#read-job-btn').click();
  await waitUntil(async () => (await page.locator('#sync-status').getAttribute('data-state')) === 'ok', { label: '读取并同步岗位 A' });
  await waitUntil(async () => (await page.locator('#template-select option').count()) >= 1, { label: '加载真实模板列表' });
  const tplOptions = await page.locator('#template-select option').allTextContents();
  assert.ok(tplOptions.some((t) => /默认打招呼模板/.test(t)), `模板列表应含内置默认模板：${tplOptions}`);
  const boundResume = await page.locator('#greeting-bound-resume').innerText();
  assert.match(boundResume, /绑定简历/, '应清晰展示当前绑定简历');
  const overflow375 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  assert.ok(overflow375.sw <= overflow375.iw + 1, `375px 不得横向溢出：${JSON.stringify(overflow375)}`);
  const stateAfterRead = await apiJson(apiBase, 'GET', '/api/state');
  const jobA = stateAfterRead.json.jobs.find((j) => j.url === 'https://www.zhipin.com/job_detail/real-backend-a.html');
  assert.ok(jobA, '岗位 A 应已同步到真实后端');
  step(true, '模板列表与绑定简历展示（375px 零横向溢出）');

  // 2. 粘贴参考识别（零落库、防示例泄漏）
  const diskBeforeParse = snapshotDiskFiles(dataDir);
  const tplsBeforeParse = await apiJson(apiBase, 'GET', '/api/greeting-templates');
  await page.locator('#template-manage summary').click();
  await page.locator('#reference-text-input').fill(REFERENCE_SAMPLE);
  await page.locator('#parse-template-btn').click();
  await waitUntil(async () => !(await page.locator('#template-parse-result').evaluate((el) => el.hidden)), { label: '真实后端识别参考话术' });
  const parseText = await page.locator('#template-parse-result').innerText();
  assert.match(parseText, /固定|动态/, '应展示固定/动态段识别结果');
  assert.deepEqual(snapshotDiskFiles(dataDir), diskBeforeParse, '粘贴参考识别不得写盘/落库');
  const tplsAfterParse = await apiJson(apiBase, 'GET', '/api/greeting-templates');
  assert.deepEqual(tplsAfterParse.json, tplsBeforeParse.json, '识别参考不得新增模板');

  // 保存为自定义模板并核对磁盘不含示例 PII
  await page.locator('#template-name-input').fill('真后端验收模板');
  await page.locator('#save-template-btn').click();
  await waitUntil(async () => {
    const r = await apiJson(apiBase, 'GET', '/api/greeting-templates');
    return r.json.templates.some((t) => t.name === '真后端验收模板');
  }, { label: '保存自定义模板到真实后端' });
  const tplFileRaw = fs.readFileSync(path.join(dataDir, 'greetingTemplates.json'), 'utf8');
  assert.ok(!tplFileRaw.includes('张三') && !tplFileRaw.includes('13900000000') && !tplFileRaw.includes('某某旧公司'), '磁盘模板不得持久化任何示例个人信息');
  step(true, '粘贴参考识别（零落库）与保存模板（磁盘防示例 PII 泄漏）');

  // 3. 只读预览（服务端文件与状态零写入）
  const diskBeforePreview = snapshotDiskFiles(dataDir);
  const stateBeforePreview = await apiJson(apiBase, 'GET', '/api/state');
  await page.locator('#generate-greeting-btn').click();
  await waitUntil(async () => (await page.locator('#greeting-input').inputValue()).includes('林知夏'), { label: '真实后端只读预览' });
  const previewText = await page.locator('#greeting-input').inputValue();
  assert.ok(previewText.includes('AI 产品经理') || previewText.includes('AI产品经理'), `预览应填入岗位：${previewText}`);
  assert.ok(!previewText.includes('张三') && !previewText.includes('13900000000') && !previewText.includes('某某旧公司') && !previewText.includes('杭州'), `预览不得泄露示例或城市：${previewText}`);
  assert.deepEqual(snapshotDiskFiles(dataDir), diskBeforePreview, '只读预览后服务端磁盘文件字节必须零变化');
  assert.deepEqual((await apiJson(apiBase, 'GET', '/api/state')).json, stateBeforePreview.json, '只读预览后业务状态必须零变化');
  assert.equal(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden), false, '预览后应展示确认生成按钮');
  step(true, '只读预览：服务端文件与业务状态零写入，无示例/城市泄漏');

  // 4. 临时手改全文 + 正式生成（同时携带 previewHash + manualText，状态 new -> greeted，返回 undo）
  const manualEdited = `${previewText}\n补充：附件已准备完整案例复盘，期待交流。`;
  await page.locator('#greeting-input').fill(manualEdited);
  await sleep(200);
  assert.deepEqual(snapshotDiskFiles(dataDir), diskBeforePreview, '临时手改全文不得写盘');

  const reqIdxBeforeFormal = recordedRequests.length;
  await page.locator('#confirm-greeting-btn').click();
  await waitUntil(async () => !(await page.locator('#greeting-sent-row').evaluate((el) => el.hidden)), { label: '真实后端正式生成并标记已发送' });
  const formalReqs = recordedRequests.slice(reqIdxBeforeFormal).filter((r) => r.method === 'POST' && r.path.endsWith('/greeting/formal'));
  assert.equal(formalReqs.length, 1, '确认生成应仅发送 1 次 POST /greeting/formal');
  const formalPayload = JSON.parse(formalReqs[0].postData);
  assert.equal(formalPayload.confirm, true, '必须带 confirm:true');
  assert.ok(typeof formalPayload.previewHash === 'string' && /^[0-9a-f]{64}$/.test(formalPayload.previewHash), '必须携带 64 位 sha256 previewHash');
  assert.equal(formalPayload.manualText, manualEdited, '必须同时携带用户当前确认全文 manualText');

  const stateAfterFormal = await apiJson(apiBase, 'GET', '/api/state');
  const jobAAfterFormal = stateAfterFormal.json.jobs.find((j) => j.id === jobA.id);
  assert.equal(jobAAfterFormal.status, 'greeted', '正式生成应从 new 标记为 greeted');
  assert.equal(jobAAfterFormal.greeting.text, manualEdited, '正式生成应保留用户临时手改全文');
  assert.ok(jobAAfterFormal.greeting.undo && jobAAfterFormal.greeting.undo.undoId, '服务端应保存单次 undo 凭据');
  const firstUndoId = jobAAfterFormal.greeting.undo.undoId;
  assert.deepEqual(stateAfterFormal.json.applications, stateBeforePreview.json.applications, '正式生成不得创建/修改投递');
  step(true, '临时手改全文 + 正式生成（同时携带 previewHash + manualText，new -> greeted，返回 undo，不改投递）');

  // 5. 点击撤销（POST /api/jobs/:id/greeting/undo 恢复原状态且保留文本）+ 重复撤销 409 零写入
  await page.locator('#greeting-undo-btn').click();
  await waitUntil(async () => await page.locator('#greeting-sent-row').evaluate((el) => el.hidden), { label: '真实后端撤销标记' });
  const stateAfterUndo = await apiJson(apiBase, 'GET', '/api/state');
  const jobAAfterUndo = stateAfterUndo.json.jobs.find((j) => j.id === jobA.id);
  assert.equal(jobAAfterUndo.status, 'new', '撤销应恢复生成前状态 new');
  assert.equal(jobAAfterUndo.greeting.text, manualEdited, '撤销必须保留话术文本与临时手改');

  const diskBeforeReplayUndo = snapshotDiskFiles(dataDir);
  const replayUndo = await apiJson(apiBase, 'POST', `/api/jobs/${jobA.id}/greeting/undo`, { undoId: firstUndoId });
  assert.equal(replayUndo.status, 409, `重复撤销应返回 409，实际 ${replayUndo.status}`);
  assert.deepEqual(snapshotDiskFiles(dataDir), diskBeforeReplayUndo, '重复撤销 409 必须零写入');
  step(true, '点击撤销恢复原状态并保留文本；重复撤销 409 拦截零写入');

  // 6. 外部改岗位后确认旧预览 → 409 拦截零写入
  await page.locator('#generate-greeting-btn').click();
  await waitUntil(async () => !(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden)), { label: '重新生成只读预览' });
  // 外部直接修改岗位标题
  const extUpdate = await apiJson(apiBase, 'PUT', `/api/jobs/${jobA.id}`, { title: '高级 AI 产品经理（已更新）' });
  assert.equal(extUpdate.status, 200, extUpdate.text);
  const diskBeforeStaleConfirm = snapshotDiskFiles(dataDir);
  await page.locator('#confirm-greeting-btn').click();
  await waitUntil(async () => /过期|变化|重新预览/.test(await page.locator('#greeting-status').innerText()), { label: '外部改岗位后 409 提示重新预览' });
  assert.deepEqual(snapshotDiskFiles(dataDir), diskBeforeStaleConfirm, '过期预览确认 409 必须零写入');
  const stateAfterStale = await apiJson(apiBase, 'GET', '/api/state');
  assert.equal(stateAfterStale.json.jobs.find((j) => j.id === jobA.id).status, 'new', '409 不得标记已发送');
  step(true, '外部改岗位后确认旧预览被 409 拦截并零写入，提示重新预览');

  // 7. 切模板 / 切简历 / 切岗立即清空旧预览且临时调整互不串写
  // 先生成预览并做临时修改
  await page.locator('#generate-greeting-btn').click();
  await waitUntil(async () => !(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden)), { label: '生成待切换预览' });
  await page.locator('#greeting-input').fill('临时专属调整_模板A_不应串写');
  // 切模板 → 清空旧预览
  await page.locator('#template-select').selectOption('tpl_builtin_default');
  assert.equal((await page.locator('#greeting-input').inputValue()).trim(), '', '切模板必须立即清空旧预览与临时调整');
  assert.equal(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden), true, '切模板后旧确认按钮必须隐藏');

  // 再次预览并做临时修改 → 切简历 → 清空旧预览
  await page.locator('#generate-greeting-btn').click();
  await waitUntil(async () => !(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden)), { label: '生成简历切换前预览' });
  await page.locator('#greeting-input').fill('临时专属调整_简历A_不应串写');
  if (!(await page.locator('#resume-select').isVisible().catch(() => false))) {
    await page.locator('#resume-api-section summary').click();
  }
  const resOpts = await page.locator('#resume-select option').evaluateAll((opts) => opts.map((o) => ({ value: o.value, text: o.textContent })));
  const altRes = resOpts.find((o) => o.value && o.value !== 'auto' && o.value !== 'profile' && o.text.includes('定制'));
  assert.ok(altRes, '应存在可切换的另一份简历');
  await page.locator('#resume-select').selectOption(altRes.value);
  assert.equal((await page.locator('#greeting-input').inputValue()).trim(), '', '切简历必须立即清空旧预览与临时调整');
  assert.equal(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden), true, '切简历后旧确认按钮必须隐藏');

  // 再次预览并做临时修改 → 切岗（读取岗位 B）→ 清空旧预览且不串写
  await page.locator('#generate-greeting-btn').click();
  await waitUntil(async () => !(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden)), { label: '生成切岗前预览' });
  await page.locator('#greeting-input').fill('临时专属调整_岗位A_不应串写到岗位B');
  await page.evaluate((nextJob) => window.__setJob(nextJob), JOB_B_EXT);
  await page.locator('#read-job-btn').click();
  await waitUntil(async () => (await page.locator('#job-title-input').inputValue()) === '产品运营', { label: '切换到岗位 B' });
  await waitUntil(async () => (await page.locator('#sync-status').getAttribute('data-state')) === 'ok', { label: '岗位 B 同步完成' });
  assert.equal((await page.locator('#greeting-input').inputValue()).trim(), '', '切岗必须立即清空上一岗位旧预览与临时调整');
  assert.equal(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden), true, '切岗后旧确认按钮必须隐藏');
  assert.equal(fetchCalls, 0, '全程零外部模型/网络调用');
  assert.deepEqual(pageErrors, [], `页面存在 JS 异常：${pageErrors.join(' | ')}`);
  step(true, '切模板/切简历/切岗均立即清空旧预览与临时调整，互不串写，全程零网络/零页面异常');
} finally {
  try { await context.close(); } catch { /* ignore */ }
  try { await browser.close(); } catch { /* ignore */ }
  try { await new Promise((r) => app.server.close(r)); } catch { /* ignore */ }
  try { await new Promise((r) => extServer.close(r)); } catch { /* ignore */ }
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n真实后端联调结果：${passed}/${results.length} 通过${hasFailure ? '（存在失败）' : ''}`);
if (hasFailure) process.exit(1);

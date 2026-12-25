#!/usr/bin/env node
// JobFlow 扩展 v3.0 侧边栏独立联动测试（Chrome 右侧 side panel UI + 隔离临时数据 + 本地模拟模型计数）
// 运行：node tests/extension/run.mjs
// 仅使用本机回环地址与临时目录；不调用真实付费模型，不读取真实密钥/环境文件/浏览器资料，不修改仓库数据，不使用 4180/4173 用户服务。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createApp } from '../../server/index.mjs';
import * as lib from '../../apps/extension/sidepanel-lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const EXT_DIR = path.join(ROOT, 'apps', 'extension');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const FAKE_API_KEY = 'test-fake-key-local-stub-not-real';
const results = [];
let hasFailure = false;
function step(ok, name, detail = '') {
  if (!ok) hasFailure = true;
  results.push({ ok, name });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function findChrome() {
  const list = [];
  if (process.env.JOBFLOW_CHROME_PATH) list.push(process.env.JOBFLOW_CHROME_PATH);
  if (process.platform === 'darwin') {
    list.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
    );
  } else if (process.platform === 'win32') {
    list.push(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
    );
  } else {
    list.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }
  return list.find((file) => {
    try { return fs.statSync(file).isFile(); } catch { return false; }
  });
}

async function launchChrome() {
  const executablePath = findChrome();
  const headless = process.env.JOBFLOW_E2E_HEADLESS !== '0';
  const args = [...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), '--disable-web-security'];
  if (executablePath) return chromium.launch({ executablePath, headless, args });
  for (const channel of ['chrome', 'msedge']) {
    try { return await chromium.launch({ channel, headless, args }); } catch { /* try next */ }
  }
  throw new Error('未找到可用的 Google Chrome / Chromium，请设置 JOBFLOW_CHROME_PATH 或安装 Chrome 后重试');
}

async function apiJson(base, method, urlPath, body) {
  const res = await fetch(base + urlPath, {
    method,
    headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { ok: res.ok, status: res.status, data, text };
}

async function waitUntil(fn, { timeout = 9000, interval = 80, label = 'condition' } = {}) {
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
  let delayMs = 0;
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
    if (delayMs > 0) await sleep(delayMs);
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
  return {
    calls,
    fetchImpl,
    setDelay(ms) { delayMs = ms; },
    count() { return calls.length; }
  };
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

const TRUNCATED_JD = '岗位职责：协助产品经理完成需求调研、竞品分析与 PRD 文档撰写；参与 AI 功能测试与数据整理，跟进项目进度并输出复盘材料；配合运营团队完成上线推广与效果跟踪，持续优化关键流程与文档规范。';

const MANUAL_JD = [
  '岗位职责：',
  '1. 负责手动岗位的日常运营与数据整理；',
  '2. 协同团队完成活动策划与执行。',
  '任职要求：',
  '1. 熟悉 Excel 与基础数据分析；',
  '2. 具备良好的沟通能力与执行力。'
].join('\n');

const htmlLines = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
const COMPLETE_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘</title></head><body>
  <div class="job-banner"><div class="name"><h1>AI 产品经理</h1></div><span class="job-area">杭州</span><span class="salary">25-40k·14薪</span></div>
  <div class="job-detail"><div class="job-detail-section"><h2>职位描述</h2><div class="job-sec-text">${htmlLines(COMPLETE_JD)}</div></div></div>
  <div class="sider-company"><div class="company-info"><a title="澄光智能科技有限公司">澄光智能科技有限公司</a></div></div>
</body></html>`;

const TRUNCATED_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>产品实习生（国际事业部B端/AI方向）_示例集团招聘-BOSS直聘</title></head><body>
  <div class="job-banner"><div class="name"><h1>产品实习生（国际事业部B端/AI方向）</h1></div><span class="job-area">北京</span><span class="salary">150-200/天</span></div>
  <div class="job-detail"><div class="job-detail-section"><h2>职位描述</h2><div class="job-sec-text">${htmlLines(TRUNCATED_JD)}</div></div></div>
  <div class="sider-company"><div class="company-info"><a title="示例集团">示例集团</a></div></div>
  <div class="login-tip">登录查看完整内容</div>
</body></html>`;

const MANUAL_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>手动保护岗位_示例手动公司招聘-BOSS直聘</title></head><body>
  <div class="job-banner"><div class="name"><h1>手动保护岗位</h1></div><span class="job-area">上海</span><span class="salary">19-26k</span></div>
  <div class="job-detail"><div class="job-detail-section"><h2>职位描述</h2><div class="job-sec-text">${htmlLines(MANUAL_JD)}</div></div></div>
  <div class="sider-company"><div class="company-info"><a title="示例手动公司">示例手动公司</a></div></div>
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

function chromeMockScript({ initial }) {
  window.__extMock = {
    storageData: { ...(initial || {}) },
    onChangedListeners: [],
    activeTabUrl: 'chrome://extensions/',
    extraction: null,
    executeScriptError: null,
    storageSetCalls: []
  };
  const fireChanges = (changes) => {
    if (!changes || !Object.keys(changes).length) return;
    for (const fn of [...window.__extMock.onChangedListeners]) {
      try { fn(changes, 'local'); } catch (err) { console.error('onChanged listener error', err); }
    }
  };
  window.chrome = {
    tabs: {
      query: async () => [{ id: 7, url: window.__extMock.activeTabUrl }]
    },
    scripting: {
      executeScript: async () => {
        if (window.__extMock.executeScriptError) throw new Error(window.__extMock.executeScriptError);
        return [{ result: window.__extMock.extraction }];
      }
    },
    storage: {
      local: {
        get: async (keys) => {
          const data = window.__extMock.storageData || {};
          if (!keys) return { ...data };
          if (typeof keys === 'string') return Object.prototype.hasOwnProperty.call(data, keys) ? { [keys]: data[keys] } : {};
          if (Array.isArray(keys)) {
            const out = {};
            for (const k of keys) if (Object.prototype.hasOwnProperty.call(data, k)) out[k] = data[k];
            return out;
          }
          return {};
        },
        set: async (obj) => {
          const changes = {};
          for (const k of Object.keys(obj)) {
            const oldValue = window.__extMock.storageData[k];
            if (oldValue !== obj[k]) changes[k] = { oldValue, newValue: obj[k] };
            window.__extMock.storageData[k] = obj[k];
          }
          window.__extMock.storageSetCalls.push(obj);
          fireChanges(changes);
        },
        remove: async (key) => {
          const oldValue = window.__extMock.storageData[key];
          delete window.__extMock.storageData[key];
          if (oldValue !== undefined) fireChanges({ [key]: { oldValue, newValue: undefined } });
        }
      },
      onChanged: {
        addListener: (fn) => { if (typeof fn === 'function') window.__extMock.onChangedListeners.push(fn); },
        removeListener: (fn) => {
          window.__extMock.onChangedListeners = window.__extMock.onChangedListeners.filter((item) => item !== fn);
        }
      }
    }
  };
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => { window.__copiedText = String(text); }
      }
    });
  } catch {
    // ignore
  }
}

async function setMockTab(page, data) {
  await page.evaluate((payload) => {
    window.__extMock.activeTabUrl = payload.url || 'chrome://extensions/';
    window.__extMock.extraction = payload.extraction || null;
    window.__extMock.executeScriptError = payload.error || null;
  }, data);
}

async function takeExtraction(browser, html, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.route('https://www.zhipin.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto(url, { waitUntil: 'load' });
  await page.addScriptTag({ path: path.join(EXT_DIR, 'extract-job.js') });
  const extraction = await page.evaluate(() => globalThis.__jobflowExtraction);
  await page.close();
  return extraction;
}

function buttonInViewport(rect, viewport) {
  const vw = viewport.width !== undefined ? viewport.width : viewport.innerWidth;
  const vh = viewport.height !== undefined ? viewport.height : viewport.innerHeight;
  return rect && rect.width > 0 && rect.height > 0 &&
    rect.top >= 0 && rect.left >= 0 &&
    rect.bottom <= vh && rect.right <= vw;
}

/* ------------------------------ 启动扩展静态托管与隔离测试服务 ------------------------------ */
const extServer = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.statusCode = 400; res.end(); return; }
  const name = pathname === '/' ? 'sidepanel.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(EXT_DIR, name);
  if (!file.startsWith(EXT_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Not Found');
    return;
  }
  const ext = path.extname(file).toLowerCase();
  const mime = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.css' ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'no-store');
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => extServer.listen(0, '127.0.0.1', resolve));
const extPort = extServer.address().port;
const sidepanelUrl = `http://127.0.0.1:${extPort}/sidepanel.html`;

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-ext-v3-'));
const stub = createModelStub();
const env = {
  JOBFLOW_DATA_DIR: dataDir,
  QWEN_API_KEY: FAKE_API_KEY,
  QWEN_BASE_URL: 'http://127.0.0.1:9/v1',
  QWEN_TEXT_MODEL: 'stub-text-model',
  NO_OPEN: '1'
};
let app = await createApp({ dataDir, env, fetchImpl: stub.fetchImpl });
await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
const testPort = app.server.address().port;
const base = `http://127.0.0.1:${testPort}`;
assert.notEqual(testPort, 4180, '测试不得使用 4180 用户服务端口');
assert.notEqual(testPort, 4173, '测试不得使用 4173 默认工作台端口');
console.log(`隔离测试服务：${base}（临时数据目录 ${dataDir}）；扩展托管：${sidepanelUrl}`);

const deadPort = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => {
    const { port } = srv.address();
    srv.close(() => resolve(port));
  });
});
const deadBase = `http://127.0.0.1:${deadPort}`;
assert.notEqual(deadPort, 4173);
assert.notEqual(deadPort, 4180);
console.log(`初始未监听回环地址（避免触碰用户默认服务）：${deadBase}`);

let browser = null;
let context = null;
let page = null;
let sidepanelRequests = [];
const pageErrors = [];
const consoleErrors = [];

async function closeServer() {
  await new Promise((resolve) => app.server.close(resolve));
}
async function startServerSamePort() {
  app = await createApp({ dataDir, env, fetchImpl: stub.fetchImpl });
  await new Promise((resolve) => app.server.listen(testPort, '127.0.0.1', resolve));
}
function newSidepanelPage(initialStorage = {}) {
  const p = context.newPage();
  return p.then(async (pg) => {
    pg.on('pageerror', (e) => pageErrors.push(e.message));
    pg.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    pg.on('request', (req) => {
      const url = req.url();
      if (!/^https?:\/\//.test(url)) return;
      let parsed;
      try { parsed = new URL(url); } catch { return; }
      sidepanelRequests.push({
        method: req.method(),
        url,
        origin: parsed.origin,
        path: parsed.pathname + parsed.search,
        headers: req.headers(),
        postData: req.postData() || '',
        pageUrl: pg.url()
      });
    });
    await pg.addInitScript(chromeMockScript, { initial: initialStorage });
    return pg;
  });
}

try {
  /* ------------------------------ 0. 纯逻辑与 manifest 断言 ------------------------------ */
  try {
    assert.equal(lib.sanitizeJobUrl('https://www.zhipin.com/job_detail/x.html?ka=secret&lid=secret&securityId=tok&utm_source=boss&jobId=J123#frag'), 'https://www.zhipin.com/job_detail/x.html?jobId=J123');
    assert.equal(lib.sanitizeJobUrl('https://user:password@example.com/job?id=1&token=secret'), 'https://example.com/job?id=1');
    assert.equal(lib.sanitizeJobUrl('javascript:alert(1)'), '');
    assert.equal(lib.normalizeJobUrl('https://www.zhipin.com/job_detail/x.html?ka=1#a'), lib.normalizeJobUrl('https://www.zhipin.com/job_detail/x.html?ka=2'));

    const qualityComplete = lib.evaluateJobQuality({ title: 'AI 产品经理', company: '澄光智能', jdText: COMPLETE_JD, requirementsText: '熟悉数据分析' }, { isTruncated: false }, false);
    assert.equal(qualityComplete.ok, true);
    const qualityShort = lib.evaluateJobQuality({ title: 'AI 产品经理', company: '澄光智能', jdText: '太短了', requirementsText: '熟悉数据分析' }, {}, false);
    assert.equal(qualityShort.ok, false);
    assert.equal(qualityShort.code, 'JD_TOO_SHORT');
    const qualityTruncated = lib.evaluateJobQuality({ title: '产品实习生', company: '示例集团', jdText: COMPLETE_JD, requirementsText: '熟悉数据分析' }, { isTruncated: true }, false);
    assert.equal(qualityTruncated.ok, false);
    assert.equal(qualityTruncated.code, 'JD_TRUNCATED');
    const qualityTruncatedEdited = lib.evaluateJobQuality({ title: '产品实习生', company: '示例集团', jdText: COMPLETE_JD, requirementsText: '熟悉数据分析' }, { isTruncated: true }, true);
    assert.equal(qualityTruncatedEdited.ok, true);
    const qualityMissingReq = lib.evaluateJobQuality({ title: '产品实习生', company: '示例集团', jdText: COMPLETE_JD, requirementsText: '' }, {}, false);
    assert.equal(qualityMissingReq.ok, false);
    assert.equal(qualityMissingReq.code, 'REQUIREMENTS_MISSING');

    const dup = lib.findDuplicateJob([{ id: 'job_manual', title: '同一 岗位', company: '示例 公司', url: 'https://www.zhipin.com/job_detail/a.html', source: 'manual' }], { title: '同一岗位', company: '示例公司', url: 'https://www.zhipin.com/job_detail/b.html?ka=1' });
    assert.equal(dup && dup.id, 'job_manual');

    const fallbackProfile = lib.resolveResumeChoice({ resumes: [], applications: [] }, '', 'auto');
    assert.equal(fallbackProfile.useProfile, true);
    assert.match(fallbackProfile.label, /个人经历库/);
    const masterChoice = lib.resolveResumeChoice({ resumes: [{ id: 'r_master', name: '主简历', kind: 'master', updatedAt: '2026-01-01' }, { id: 'r_tailored', name: '定制', kind: 'tailored', updatedAt: '2026-02-01' }], applications: [] }, '', 'auto');
    assert.equal(masterChoice.resumeId, 'r_master');
    assert.match(masterChoice.label, /沿用工作台当前简历/);
    const missingChoice = lib.resolveResumeChoice({ resumes: [{ id: 'r_master', name: '主简历', kind: 'master' }], applications: [] }, '', 'r_gone');
    assert.equal(missingChoice.resumeId, 'r_master');
    assert.match(missingChoice.label, /原选择简历已不可用，已回退/);
    const appSnapshotChoice = lib.resolveResumeChoice({ resumes: [{ id: 'r_master', name: '主简历', kind: 'master' }, { id: 'r_tailored', name: '定制', kind: 'tailored' }], applications: [{ jobId: 'j1', resumeId: 'r_tailored' }] }, 'j1', 'auto');
    assert.equal(appSnapshotChoice.resumeId, 'r_tailored');
    assert.equal(appSnapshotChoice.source, 'application-snapshot');
    assert.equal(
      lib.describeGreetingMerge({ useProfile: false, resume: { kind: 'master', content: { basic: { summary: '主简历摘要' }, items: [], skills: [], skillLines: [] } } }, PROFILE),
      '身份来自经历库 · 经历来自主简历',
      '合并来源说明应为身份来自经历库、经历来自主简历'
    );
    assert.equal(lib.describeGreetingMerge({ useProfile: true, resume: null }, PROFILE), '身份来自经历库 · 经历来自经历库');
    assert.equal(
      lib.describeGreetingMerge({ resume: { kind: 'master', content: { basic: { summary: '' }, items: [], skills: [], skillLines: [] } } }, { basic: {} }),
      '身份来自主简历 · 经历来自经历库',
      '来源为空时经历应回退经历库'
    );

    assert.equal(lib.normalizeBase('http://127.0.0.1:4180/').base, 'http://127.0.0.1:4180');
    assert.equal(lib.normalizeBase('http://127.0.0.1:4173?x=1').ok, false);
    assert.equal(lib.normalizeBase('chrome://settings').ok, false);
    const parsedLocal = lib.deriveParsedFromForm({ title: 'AI 产品经理', jdText: COMPLETE_JD, requirementsText: '熟悉 AI 产品与 Prompt 工程\n具备数据分析能力', responsibilitiesText: '负责 AI 学习助手场景规划' });
    assert.ok(parsedLocal.requirements.includes('熟悉 AI 产品与 Prompt 工程'));
    assert.ok(parsedLocal.skills.includes('数据分析'));
    assert.ok(lib.normalizeProgressFromApplication({ progress: { resumeSent: true, interviewAt: '2026-12-30T10:00' } }).resumeSent === true);
    step(true, '侧边栏纯逻辑：链接去敏、完整度、去重、简历自动选择/回退、地址校验与本地 parsed 推导通过');
  } catch (err) {
    step(false, '侧边栏纯逻辑', err.message);
    throw err;
  }

  try {
    const manifestText = fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestText);
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.version, '3.0.0');
    assert.equal(manifest.side_panel && manifest.side_panel.default_path, 'sidepanel.html');
    assert.equal(manifest.background && manifest.background.service_worker, 'background.js');
    assert.equal(manifest.action && manifest.action.default_popup, undefined, 'manifest 不应再设置 default_popup');
    for (const perm of ['activeTab', 'scripting', 'storage', 'sidePanel', 'clipboardWrite']) {
      assert.ok(Array.isArray(manifest.permissions) && manifest.permissions.includes(perm), `缺少权限 ${perm}`);
    }
    assert.deepEqual(manifest.host_permissions.slice().sort(), ['http://127.0.0.1/*', 'http://localhost/*', 'https://www.zhipin.com/*'].sort());
    assert.ok(!manifest.host_permissions.some((h) => /:4173|:4180|:8787/.test(h)));
    assert.ok(!manifest.host_permissions.includes('<all_urls>'));
    assert.ok(!manifestText.includes('default_popup'));
    assert.ok(fs.existsSync(path.join(EXT_DIR, 'sidepanel.html')));
    assert.ok(fs.existsSync(path.join(EXT_DIR, 'sidepanel.css')));
    assert.ok(fs.existsSync(path.join(EXT_DIR, 'sidepanel.js')));
    const bg = fs.readFileSync(path.join(EXT_DIR, 'background.js'), 'utf8');
    assert.match(bg, /setPanelBehavior\(\s*\{\s*openPanelOnActionClick:\s*true\s*\}\s*\)/);
    assert.match(bg, /sidePanel\.open/);
    const html = fs.readFileSync(path.join(EXT_DIR, 'sidepanel.html'), 'utf8');
    for (const marker of ['01', '岗位信息', '读取当前岗位', '02', '生成打招呼语', '03', '求职进度', '对方索要简历', '已发简历', '对方确认收到', '收到面试邀请', '04', '简历与 API', 'resume-api-section']) {
      assert.ok(html.includes(marker), `sidepanel.html 缺少 ${marker}`);
    }
    step(true, 'manifest v3.0.0 / service worker 工具栏打开侧边栏 / side_panel 配置 / 权限最小化 / sidepanel 结构校验通过');
  } catch (err) {
    step(false, 'manifest 与 sidepanel 静态校验', err.message);
    throw err;
  }

  /* ------------------------------ 1. 种子数据与 BOSS 真实提取 ------------------------------ */
  let completeExtraction = null;
  let truncatedExtraction = null;
  let manualExtraction = null;
  try {
    const p = await apiJson(base, 'PUT', '/api/profile', { profile: PROFILE });
    assert.equal(p.ok, true);
    const ra = await apiJson(base, 'POST', '/api/resumes', RESUME_A);
    const rb = await apiJson(base, 'POST', '/api/resumes', RESUME_B);
    assert.equal(ra.ok, true);
    assert.equal(rb.ok, true);
    const manualSeed = await apiJson(base, 'POST', '/api/jobs', {
      title: '手动保护岗位',
      company: '示例手动公司',
      location: '上海',
      salary: '15-18k',
      jdText: '这是手动岗位原始 JD，不应被插件自动同步覆盖；手动维护字段请保留。',
      url: 'https://www.zhipin.com/job_detail/manual-seed.html',
      source: 'manual',
      parsed: { requirements: ['手动原始要求'], responsibilities: ['手动原始职责'], skills: ['Excel'], keywords: ['手动'] }
    });
    assert.equal(manualSeed.ok, true);
    assert.equal(stub.count(), 0, '种子数据写入不得触发模型');
    console.log(`种子：简历 2 份（${ra.data.resume.id} / ${rb.data.resume.id}），手动岗位 ${manualSeed.data.job.id}`);

    browser = await launchChrome();
    completeExtraction = await takeExtraction(browser, COMPLETE_HTML, 'https://www.zhipin.com/job_detail/ext-v3-complete.html?ka=ka-secret-value&lid=lid-secret-value&securityId=sec-secret-value&utm_source=boss&utm_campaign=test');
    truncatedExtraction = await takeExtraction(browser, TRUNCATED_HTML, 'https://www.zhipin.com/job_detail/ext-v3-truncated.html?ka=ka-secret-truncated');
    manualExtraction = await takeExtraction(browser, MANUAL_HTML, 'https://www.zhipin.com/job_detail/manual-other.html?ka=ka-secret-manual');

    assert.equal(completeExtraction.title, 'AI 产品经理');
    assert.equal(completeExtraction.company, '澄光智能科技有限公司');
    assert.equal(completeExtraction.location, '杭州');
    assert.equal(completeExtraction.salary, '25-40k·14薪');
    assert.match(completeExtraction.url, /ext-v3-complete\.html\?ka=/);
    assert.equal(completeExtraction.isTruncated, false);
    assert.equal(completeExtraction.missingRequirements, false);
    assert.match(completeExtraction.requirementsText, /熟悉 AI 产品与 Prompt 工程/);
    assert.match(completeExtraction.responsibilitiesText, /负责 AI 学习助手/);
    assert.equal(truncatedExtraction.title, '产品实习生（国际事业部B端/AI方向）');
    assert.equal(truncatedExtraction.isTruncated, true);
    assert.equal(truncatedExtraction.requirementsText, '');
    assert.ok(truncatedExtraction.warnings.some((w) => /截断|仅显示摘要/.test(w)));
    assert.equal(manualExtraction.title, '手动保护岗位');
    assert.equal(manualExtraction.company, '示例手动公司');
    step(true, 'BOSS 风格页面真实提取：完整 JD 拆分职责/任职要求；截断 JD 标记 isTruncated 并提供警告；手动来源 fixture 就绪');
  } catch (err) {
    step(false, 'BOSS 页面真实提取与种子', err.message);
    throw err;
  }

  /* ------------------------------ 2. 打开侧边栏：窄宽首屏、默认折叠、配置 4180 风格地址 ------------------------------ */
  let storageSnapshot = {};
  try {
    context = await browser.newContext({ viewport: { width: 360, height: 680 }, locale: 'zh-CN' });
    page = await newSidepanelPage({ workbenchBase: deadBase });
    await page.goto(sidepanelUrl, { waitUntil: 'load' });
    await page.waitForSelector('#read-job-btn', { state: 'visible', timeout: 8000 });
    await page.waitForSelector('#generate-greeting-btn', { state: 'visible', timeout: 8000 });

    const layout = await page.evaluate(() => {
      const rectOf = (sel) => {
        const el = document.querySelector(sel);
        const r = el.getBoundingClientRect();
        return { top: r.top, left: r.left, bottom: r.bottom, right: r.right, width: r.width, height: r.height };
      };
      const details = document.querySelector('#resume-api-section');
      return {
        read: rectOf('#read-job-btn'),
        generate: rectOf('#generate-greeting-btn'),
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        detailsOpen: details ? details.open : null,
        labels: Array.from(document.querySelectorAll('h2, summary')).map((el) => el.textContent.replace(/\s+/g, ' ').trim())
      };
    });
    assert.ok(buttonInViewport(layout.read, layout), `窄宽首屏读取按钮不可见：${JSON.stringify(layout.read)}`);
    assert.ok(buttonInViewport(layout.generate, layout), `窄宽首屏生成按钮不可见：${JSON.stringify(layout.generate)}`);
    assert.ok(layout.scrollWidth <= layout.innerWidth + 1, `水平溢出：${layout.scrollWidth} > ${layout.innerWidth}`);
    assert.equal(layout.detailsOpen, false, '04 简历与 API 必须默认折叠');
    assert.ok(layout.labels.some((t) => t.includes('01') && t.includes('岗位信息')));
    assert.ok(layout.labels.some((t) => t.includes('02') && t.includes('生成打招呼语')));
    assert.ok(layout.labels.some((t) => t.includes('03') && t.includes('求职进度')));
    assert.ok(layout.labels.some((t) => t.includes('04') && t.includes('简历与 API')));
    assert.equal(await page.locator('#generate-greeting-btn').isDisabled(), true, '未读取岗位前生成按钮应禁用，避免无效点击');
    assert.match(await page.locator('#generate-greeting-btn').innerText(), /^生成打招呼语$/);
    assert.equal(await page.locator('#job-context-bar').evaluate((el) => el.hidden), true, '未读取时不显示重复的岗位/简历摘要卡片');
    assert.equal(await page.locator('#action-context').count(), 0, '02 不再重复显示岗位/简历卡片');
    assert.equal(await page.locator('#progress-context').count(), 0, '03 不再重复显示岗位/简历卡片');
    assert.match(await page.locator('#read-status').innerText(), /打开 BOSS 岗位详情页后点击「读取当前岗位」/, '未读时只保留一次读取引导');
    assert.equal(await page.locator('.version').count(), 0, '扩展版本号应移入 04 设置');
    assert.equal(await page.locator('#greeting-mode-chip').count(), 0, '模型胶囊应移入 04 设置');
    assert.equal(await page.locator('.sp-privacy-short').isVisible(), true, '页脚保留必要简短隐私告知');
    assert.equal(await page.locator('.sp-privacy-details p').isVisible(), false, '完整隐私说明默认折叠');
    await page.locator('.sp-privacy-details summary').click();
    assert.equal(await page.locator('.sp-privacy-details p').isVisible(), true, '完整隐私说明可展开');
    await page.locator('.sp-privacy-details summary').click();

    // 打开默认折叠的 04，填入测试工作台地址（持久化到 chrome.storage.local 的 workbenchBase）
    await page.locator('#resume-api-section summary').click();
    assert.equal(await page.locator('#resume-api-section').evaluate((el) => el.open), true);
    await page.locator('#workbench-base').fill(base);
    await page.locator('#save-base-btn').click();
    await waitUntil(async () => /已连接/.test(await page.locator('#conn-status').innerText()), { label: '连接隔离工作台' });
    await waitUntil(async () => /已配置模型/.test(await page.locator('#api-config-status').innerText()), { label: '读取 API 配置状态' });
    const configText = await page.locator('#api-config-status').innerText();
    const verifyBefore = await page.locator('#api-verify-status').innerText();
    assert.match(configText, /已配置模型.*stub-text-model/);
    assert.match(configText, /不代表调用成功/);
    assert.match(verifyBefore, /尚未调用模型/);
    assert.match(await page.locator('#conn-status').innerText(), /http:\/\/127\.0\.0\.1:\d+/, '完整地址与端口应在 04 详情中可见');
    assert.match(await page.locator('#extension-version').innerText(), /^v3\.0\.0$/, '扩展版本号应在 04 设置中可见');
    assert.equal(await page.locator('.version').count(), 0);
    assert.equal(stub.count(), 0, '连接/健康检查/状态读取不得触发模型');

    await waitUntil(async () => (await page.locator('#resume-select option').count()) >= 3, { label: '加载简历版本选项' });
    const noteText = await page.locator('#resume-source-note').innerText();
    assert.match(noteText, /沿用工作台当前简历.*主简历（林小满）/);
    assert.match(noteText, /身份来自经历库 · 经历来自主简历/, '简历来源注记应反映 D1 字段级合并来源');
    assert.match(await page.locator('#context-resume-name').textContent(), /主简历/, '操作处应显示实际简历');
    assert.equal(await page.locator('#job-context-bar').evaluate((el) => el.hidden), true, '未读取前共用摘要条隐藏');
    const storageData = await page.evaluate(() => ({ ...window.__extMock.storageData }));
    assert.equal(storageData.workbenchBase, base, '工作台地址应保存在 chrome.storage.local 的 workbenchBase');
    assert.ok(!JSON.stringify(storageData).includes('test-key'), 'storage 不得保存 API Key');
    storageSnapshot = storageData;
    step(true, '窄宽 360×680 首屏同时可见「读取当前岗位」与「生成打招呼语」；唯一共用摘要、04 默认折叠；版本/模型/完整地址移入设置；隐私短告知+可展开；地址持久化并显示「已配置模型（不代表调用成功）」');
  } catch (err) {
    step(false, '侧边栏初始化与首屏布局', err.message);
    throw err;
  }

  /* ------------------------------ 3. 读取完整岗位 → 自动同步 → 去重/自动更新 → 长文折叠 ------------------------------ */
  let extensionJobId = '';
  try {
    await setMockTab(page, { url: completeExtraction.url, extraction: completeExtraction });
    await page.locator('#read-job-btn').click();
    await waitUntil(async () => (await page.locator('#job-form').evaluate((el) => !el.hidden)), { label: '岗位表单显示' });
    await waitUntil(async () => (await page.locator('#sync-status').getAttribute('data-state')) === 'ok', { label: '首次自动同步完成' });
    await waitUntil(async () => /已自动同步到工作台/.test(await page.locator('#sync-status').innerText()), { label: '自动同步文案' });

    assert.equal(await page.locator('#job-title-input').inputValue(), 'AI 产品经理');
    assert.equal(await page.locator('#job-company-input').inputValue(), '澄光智能科技有限公司');
    assert.equal(await page.locator('#job-location-input').inputValue(), '杭州');
    assert.equal(await page.locator('#job-salary-input').inputValue(), '25-40k·14薪');
    assert.match(await page.locator('#job-jd-input').inputValue(), /Prompt/);
    assert.match(await page.locator('#job-requirements-input').inputValue(), /数据分析能力/);
    assert.equal(await page.locator('#job-quality-hint').getAttribute('data-state'), 'ok');
    assert.equal(await page.locator('#job-context-bar').evaluate((el) => el.hidden), false, '读取后显示唯一共用岗位/简历摘要');
    assert.match(await page.locator('#context-job-name').innerText(), /AI 产品经理.*澄光智能/, '共用摘要应显示实际岗位');
    assert.match(await page.locator('#context-resume-name').innerText(), /主简历/, '共用摘要应显示实际简历');
    assert.match(await page.locator('#connection-chip').innerText(), /^已连接$/, '顶部只保留简洁连接状态');
    assert.equal(await page.locator('#action-context').count(), 0);
    assert.equal(await page.locator('#progress-context').count(), 0);

    // 自动同步已创建扩展岗位，且 URL 去掉临时/敏感参数；不创建投递、不调用模型
    let state = await apiJson(base, 'GET', '/api/state');
    assert.equal(state.ok, true);
    assert.equal(state.data.jobs.length, 2, '应只有手动种子岗位 + 新建扩展岗位');
    const extJob = state.data.jobs.find((j) => j.source === 'extension' && j.title === 'AI 产品经理');
    assert.ok(extJob, '应自动创建扩展来源岗位');
    extensionJobId = extJob.id;
    assert.equal(extJob.url, 'https://www.zhipin.com/job_detail/ext-v3-complete.html');
    assert.ok(!/[?&](ka|lid|securityId|utm_source|utm_campaign)=/.test(extJob.url));
    assert.ok(extJob.parsed.requirements.some((r) => /数据分析能力/.test(r)), 'parsed.requirements 应随自动同步写入');
    assert.equal(state.data.applications.length, 0, '读取/同步岗位不得自动创建投递或自动标记已投');
    assert.equal(stub.count(), 0, '读取当前岗位与自动同步全程不得调用模型');

    // 长文默认收起、可展开/收起
    const collapseBefore = await page.evaluate(() => {
      const jd = document.querySelector('#job-jd-input');
      const req = document.querySelector('#job-requirements-input');
      return {
        jdClass: jd.className, jdHeight: jd.getBoundingClientRect().height,
        reqClass: req.className, reqHeight: req.getBoundingClientRect().height,
        jdBtnHidden: document.querySelector('#jd-expand-btn').hidden,
        jdBtnText: document.querySelector('#jd-expand-btn').textContent.trim(),
        reqBtnHidden: document.querySelector('#req-expand-btn').hidden,
        reqBtnText: document.querySelector('#req-expand-btn').textContent.trim()
      };
    });
    assert.match(collapseBefore.jdClass, /collapsed/);
    assert.match(collapseBefore.reqClass, /collapsed/);
    assert.equal(collapseBefore.jdBtnHidden, false);
    assert.equal(collapseBefore.jdBtnText, '展开全文');
    assert.equal(collapseBefore.reqBtnHidden, false);
    assert.equal(collapseBefore.reqBtnText, '展开全文');
    await page.locator('#jd-expand-btn').click();
    await page.locator('#req-expand-btn').click();
    const collapseAfter = await page.evaluate(() => {
      const jd = document.querySelector('#job-jd-input');
      const req = document.querySelector('#job-requirements-input');
      return {
        jdClass: jd.className, jdHeight: jd.getBoundingClientRect().height,
        reqClass: req.className, reqHeight: req.getBoundingClientRect().height,
        jdBtnText: document.querySelector('#jd-expand-btn').textContent.trim(),
        reqBtnText: document.querySelector('#req-expand-btn').textContent.trim()
      };
    });
    assert.match(collapseAfter.jdClass, /expanded/);
    assert.ok(collapseAfter.jdHeight > collapseBefore.jdHeight, 'JD 展开后高度应增大');
    assert.match(collapseAfter.reqClass, /expanded/);
    assert.ok(collapseAfter.reqHeight > collapseBefore.reqHeight, '任职要求展开后高度应增大');
    assert.equal(collapseAfter.jdBtnText, '收起');
    assert.equal(collapseAfter.reqBtnText, '收起');
    await page.locator('#jd-expand-btn').click();
    await page.locator('#req-expand-btn').click();

    // 折叠状态下再次确认窄宽首屏两个按钮仍可见
    const layoutAfterRead = await page.evaluate(() => {
      const rectOf = (sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { top: r.top, left: r.left, bottom: r.bottom, right: r.right, width: r.width, height: r.height };
      };
      return { read: rectOf('#read-job-btn'), generate: rectOf('#generate-greeting-btn'), innerWidth: window.innerWidth, innerHeight: window.innerHeight, scrollWidth: document.documentElement.scrollWidth };
    });
    assert.ok(buttonInViewport(layoutAfterRead.read, layoutAfterRead), '读取岗位后首屏读取按钮不可见');
    assert.ok(buttonInViewport(layoutAfterRead.generate, layoutAfterRead), `读取岗位后首屏生成按钮不可见：${JSON.stringify(layoutAfterRead)}`);
    assert.ok(layoutAfterRead.scrollWidth <= layoutAfterRead.innerWidth + 1);

    // 更窄 320×640 首屏也需同时可见两个主按钮且无横向溢出
    await page.setViewportSize({ width: 320, height: 640 });
    const layout320 = await page.evaluate(() => {
      const rectOf = (sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { top: r.top, left: r.left, bottom: r.bottom, right: r.right, width: r.width, height: r.height };
      };
      return {
        read: rectOf('#read-job-btn'),
        generate: rectOf('#generate-greeting-btn'),
        readLabel: document.querySelector('#read-job-btn').textContent.trim(),
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth
      };
    });
    assert.equal(layout320.readLabel, '读取当前岗位', '读取后按钮文字仍应为「读取当前岗位」');
    assert.ok(buttonInViewport(layout320.read, layout320), `320×640 首屏读取按钮不可见：${JSON.stringify(layout320)}`);
    assert.ok(buttonInViewport(layout320.generate, layout320), `320×640 首屏生成按钮不可见：${JSON.stringify(layout320)}`);
    assert.ok(layout320.scrollWidth <= layout320.innerWidth + 1);
    const stickyInfo = await page.evaluate(() => {
      const bar = document.querySelector('#job-context-bar');
      window.scrollTo(0, 260);
      const r = bar.getBoundingClientRect();
      const topbar = document.querySelector('.sp-topbar').getBoundingClientRect();
      const result = {
        position: getComputedStyle(bar).position,
        barTop: r.top,
        barBottom: r.bottom,
        topbarBottom: topbar.bottom,
        hidden: bar.hidden
      };
      window.scrollTo(0, 0);
      return result;
    });
    assert.equal(stickyInfo.hidden, false);
    assert.equal(stickyInfo.position, 'sticky', '共用摘要应使用 sticky 在滚动时可辨认');
    assert.ok(stickyInfo.barBottom > 0 && stickyInfo.barTop >= stickyInfo.topbarBottom - 2 && stickyInfo.barTop <= stickyInfo.topbarBottom + 4, `共用摘要滚动后应停在顶栏下方：${JSON.stringify(stickyInfo)}`);
    await page.setViewportSize({ width: 360, height: 680 });

    // 修改薪资 → 完整后自动同步更新已有扩展岗位（去重），不重复创建、不调用模型
    await page.locator('#job-salary-input').fill('26k-32k');
    await waitUntil(async () => /已更新已有插件岗位/.test(await page.locator('#sync-status').innerText()), { label: '编辑后自动同步更新' });
    state = await apiJson(base, 'GET', '/api/state');
    assert.equal(state.data.jobs.length, 2, '编辑后应 PUT 更新而非重复创建');
    const updatedJob = state.data.jobs.find((j) => j.id === extensionJobId);
    assert.equal(updatedJob.salary, '26k-32k');
    assert.equal(updatedJob.url, 'https://www.zhipin.com/job_detail/ext-v3-complete.html');
    assert.equal(stub.count(), 0, '编辑保存/自动同步不得调用模型');
    step(true, '读取完整岗位后自动同步、清理链接敏感参数、保留 parsed、去重更新、长文折叠展开，全程零模型调用');
  } catch (err) {
    step(false, '读取与自动同步/去重/折叠', err.message);
    throw err;
  }

  /* ------------------------------ 4. 求职进度：用户主动同步、阶段/面试镜像、回读 ------------------------------ */
  try {
    assert.equal(await page.locator('#progress-resume-requested').isChecked(), false);
    assert.equal(await page.locator('#progress-resume-sent').isChecked(), false);
    assert.match(await page.locator('#progress-status').innerText(), /尚未记录进度/);
    assert.equal(await page.locator('#progress-interview-wrap').evaluate((el) => el.hidden), true, '未收到邀请且无历史时间时面试时间按需隐藏');

    await page.locator('#progress-resume-requested').check();
    await waitUntil(async () => /已同步求职进度/.test(await page.locator('#progress-status').innerText()), { label: '同步索要简历进度' });
    let state = await apiJson(base, 'GET', '/api/state');
    assert.equal(state.data.applications.length, 1);
    let appNow = state.data.applications[0];
    assert.equal(appNow.jobId, extensionJobId);
    assert.equal(appNow.progress.resumeRequested, true);
    assert.equal(appNow.stage, 'contacted');
    assert.equal(stub.count(), 0, '进度同步不得调用模型');

    await page.locator('#progress-resume-sent').check();
    await waitUntil(async () => /已发简历/.test(await page.locator('#progress-stage').innerText()), { label: '同步已发简历阶段' });
    state = await apiJson(base, 'GET', '/api/state');
    appNow = state.data.applications[0];
    assert.equal(appNow.progress.resumeSent, true);
    assert.equal(appNow.stage, 'resume_sent');
    assert.ok(appNow.resumeSnapshot && appNow.resumeSnapshot.content.basic.name === '林小满', '已发简历应锁定所选主简历快照');
    assert.equal(await page.locator('#progress-resume-sent').isChecked(), true);

    await page.locator('#progress-resume-received').check();
    await waitUntil(async () => /阶段：已发简历/.test(await page.locator('#progress-status').innerText()), { label: '同步确认收到进度' });
    state = await apiJson(base, 'GET', '/api/state');
    appNow = state.data.applications[0];
    assert.equal(appNow.progress.resumeReceived, true);

    await page.locator('#progress-interview-invited').check();
    await waitUntil(async () => await page.locator('#progress-interview-wrap').evaluate((el) => !el.hidden), { label: '勾选收到面试邀请后显示面试时间' });
    await page.locator('#progress-interview-at').fill('2026-12-30T10:00');
    await waitUntil(async () => /面试邀请时间：2026-12-30T10:00/.test(await page.locator('#progress-status').innerText()), { label: '同步面试邀请与时间' });
    state = await apiJson(base, 'GET', '/api/state');
    appNow = state.data.applications[0];
    assert.equal(appNow.progress.interviewInvited, true);
    assert.equal(appNow.progress.interviewAt, '2026-12-30T10:00');
    assert.equal(appNow.stage, 'interviewing');
    assert.ok(appNow.interviews.some((it) => it.round === '面试邀请' && it.at === '2026-12-30T10:00' && it.source === 'extension'));
    assert.equal(stub.count(), 0, '全部进度同步操作不得调用模型');
    assert.ok(!/自动投递|自动发送/.test(appNow.notes || ''));
    step(true, '求职进度：仅在用户勾选后同步，阶段/面试镜像与回读正确，不自动投递/发消息/标记已投，全程零模型调用');
  } catch (err) {
    step(false, '求职进度同步', err.message);
    throw err;
  }

  /* ------------------------------ 5. 话术只读预览、临时修改、正式生成、复制、撤销、简历选择生效与防串稿 ------------------------------ */
  try {
    assert.equal(stub.count(), 0, '预览前必须仍为零模型调用');
    // 1) 点击生成先进入 S08 只读预览（零写入、零模型调用）
    const beforePreviewState = await apiJson(base, 'GET', '/api/state');
    await page.locator('#generate-greeting-btn').click();
    await waitUntil(async () => (await page.locator('#greeting-input').inputValue()).trim().length > 0, { label: '生成只读预览话术' });
    assert.equal(stub.count(), 0, 'S08 本地模板只读预览不得调用模型');
    let greetText = await page.locator('#greeting-input').inputValue();
    assert.match(greetText, /默认经历库候选人/, '身份应使用经历库非空姓名覆盖所选简历');
    assert.match(greetText, /晨星示例科技/);
    assert.ok(!greetText.includes('林小满'), '身份被经历库覆盖后不应残留所选简历的占位姓名');
    assert.ok(!greetText.includes('陈小舟'), '自动简历选择应使用主简历，不得混入其他简历');
    assert.ok(!greetText.includes('杭州'), '话术正文不得提及城市/所在地');
    let state = await apiJson(base, 'GET', '/api/state');
    assert.deepEqual(state.data, beforePreviewState.data, '只读预览不得写入岗位话术、状态或投递');

    // 2) 临时手改全文：预览态不自动同步回岗位（零写入），复制为当前手改文本
    const editedText = `${greetText}【手动修订】`;
    await page.locator('#greeting-input').fill(editedText);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await sleep(250);
    assert.equal(await page.locator('#greeting-input').inputValue(), editedText, '状态轮询不得覆盖正在编辑的临时话术');
    state = await apiJson(base, 'GET', '/api/state');
    assert.deepEqual(state.data, beforePreviewState.data, '预览态临时修改不得自动写入岗位');

    await page.locator('#copy-greeting-btn').click();
    await waitUntil(async () => (await page.evaluate(() => window.__copiedText)) === editedText, { label: '复制当前编辑文本' });
    assert.match(await page.locator('#greeting-status').innerText(), /已复制当前编辑框/);

    // 3) 确认正式生成：写入确认全文并按原规则标记已发送，不降级不代发，零模型调用
    await page.locator('#confirm-greeting-btn').click();
    await waitUntil(async () => await page.locator('#greeting-sent-row').evaluate((el) => !el.hidden), { label: '正式生成标记已发送' });
    state = await apiJson(base, 'GET', '/api/state');
    let extJob = state.data.jobs.find((j) => j.id === extensionJobId);
    assert.equal(extJob.greeting.text, editedText, '正式生成应写入已确认的临时手改全文');
    assert.equal(extJob.status, 'greeted', '正式生成成功应标记为已发送打招呼语');
    assert.match(await page.locator('#greeting-sent-badge').innerText(), /已发送打招呼语/);
    assert.match(await page.locator('#greeting-undo-btn').innerText(), /撤销/);
    assert.equal(stub.count(), 0, 'S08 模板正式生成不得隐式调用模型');

    // 4) 一键撤销：调用 /greeting/undo 恢复生成前状态（new），话术内容保留
    await page.locator('#greeting-undo-btn').click();
    await waitUntil(async () => await page.locator('#greeting-sent-row').evaluate((el) => el.hidden), { label: '撤销后隐藏已发送状态' });
    state = await apiJson(base, 'GET', '/api/state');
    extJob = state.data.jobs.find((j) => j.id === extensionJobId);
    assert.equal(extJob.status, 'new', '撤销后岗位状态应回到生成前');
    assert.equal(extJob.greeting.text, editedText, '撤销状态不得清空已生成话术');
    assert.match(await page.locator('#greeting-status').innerText(), /已撤销/);
    assert.equal(stub.count(), 0, '撤销标记不得调用模型');

    // 5) 切换简历：清空旧话术防串稿，重新预览+确认使用新简历事实
    const resumeOptions = await page.locator('#resume-select option').allTextContents();
    const optionB = (await page.locator('#resume-select option').evaluateAll((opts) => opts.map((o) => ({ value: o.value, text: o.textContent })))).find((o) => o.text.includes('陈小舟'));
    assert.ok(optionB, `缺少定制简历选项：${resumeOptions}`);
    await page.locator('#resume-select').selectOption(optionB.value);
    assert.equal((await page.locator('#greeting-input').inputValue()).trim(), '', '切换简历必须清空旧话术');
    assert.equal(await page.locator('#greeting-result').evaluate((el) => el.hidden), true);
    assert.match(await page.locator('#greeting-status').innerText(), /已切换简历|原话术已清空/);
    assert.match(await page.locator('#resume-source-note').innerText(), /已选简历：定制简历（陈小舟）/);
    assert.match(await page.locator('#resume-source-note').innerText(), /身份来自经历库 · 经历来自定制简历/);
    await page.locator('#generate-greeting-btn').click();
    await waitUntil(async () => (await page.locator('#greeting-input').inputValue()).includes('云帆示例网络'), { label: '切换简历后预览话术' });
    greetText = await page.locator('#greeting-input').inputValue();
    assert.match(greetText, /默认经历库候选人/);
    assert.match(greetText, /云帆示例网络/);
    assert.ok(!greetText.includes('陈小舟'), '身份由经历库覆盖后不残留旧简历姓名');
    assert.ok(!greetText.includes('林小满') && !greetText.includes('晨星示例科技'), '切换简历后不得残留上一份简历事实');
    await page.locator('#confirm-greeting-btn').click();
    await waitUntil(async () => await page.locator('#greeting-sent-row').evaluate((el) => !el.hidden), { label: '切换简历后正式生成' });
    state = await apiJson(base, 'GET', '/api/state');
    extJob = state.data.jobs.find((j) => j.id === extensionJobId);
    assert.equal(extJob.greeting.text, greetText);
    assert.equal(extJob.status, 'greeted', '重新生成应再次标记已发送');

    // 6) 在途预览切换简历：旧响应必须丢弃，不得串稿
    await page.route('**/api/jobs/*/greeting/preview', async (route) => {
      await sleep(500);
      await route.continue();
    });
    await page.locator('#generate-greeting-btn').click();
    await sleep(100);
    await page.locator('#resume-select').selectOption('auto');
    await sleep(650);
    await page.unroute('**/api/jobs/*/greeting/preview');
    assert.equal((await page.locator('#greeting-input').inputValue()).trim(), '', '切换简历后旧的在途预览响应不得写回编辑器');
    assert.match(await page.locator('#greeting-status').innerText(), /已切换简历|原话术已清空/);
    await page.locator('#generate-greeting-btn').click();
    await waitUntil(async () => (await page.locator('#greeting-input').inputValue()).includes('晨星示例科技'), { label: '切回自动简历重新预览' });
    await page.locator('#confirm-greeting-btn').click();
    await waitUntil(async () => {
      const s = await apiJson(base, 'GET', '/api/state');
      const j = s.data.jobs.find((x) => x.id === extensionJobId);
      return Boolean(j && j.greeting && j.greeting.text && j.greeting.text.includes('晨星示例科技'));
    }, { label: '切回自动简历正式生成写入岗位' });
    assert.match(await page.locator('#resume-source-note').innerText(), /沿用工作台当前简历/);
    assert.equal(stub.count(), 0, 'S08 本地模板流程全程零付费模型调用');
    step(true, '话术：S08 只读预览零写入、临时手改不落库、确认正式生成写入并标记、撤销恢复原状态、切换简历与在途响应防串稿');
  } catch (err) {
    step(false, '话术生成/编辑/改写/简历切换', err.message);
    throw err;
  }

  /* ------------------------------ 6. 手动来源去重保护、截断不完整提示、换岗防串稿 ------------------------------ */
  try {
    const beforeState = await apiJson(base, 'GET', '/api/state');
    const manualBefore = beforeState.data.jobs.find((j) => j.source === 'manual');
    const beforeModelCalls = stub.count();
    const beforeGreeting = await page.locator('#greeting-input').inputValue();

    await setMockTab(page, { url: manualExtraction.url, extraction: manualExtraction });
    await page.locator('#read-job-btn').click();
    await waitUntil(async () => (await page.locator('#job-form').evaluate((el) => !el.hidden)) && (await page.locator('#job-title-input').inputValue()) === '手动保护岗位', { label: '读取手动重复岗位' });
    await waitUntil(async () => (await page.locator('#sync-status').getAttribute('data-state')) === 'ok', { label: '手动重复同步结果' });
    const manualSyncText = await page.locator('#sync-status').innerText();
    assert.match(manualSyncText, /手动来源，未重复创建也未覆盖/);
    const afterState = await apiJson(base, 'GET', '/api/state');
    assert.equal(afterState.data.jobs.length, beforeState.data.jobs.length, '手动重复岗位不得重复创建');
    const manualAfter = afterState.data.jobs.find((j) => j.id === manualBefore.id);
    assert.equal(manualAfter.title, manualBefore.title);
    assert.equal(manualAfter.salary, manualBefore.salary, '手动来源岗位不得被插件覆盖');
    assert.equal(manualAfter.jdText, manualBefore.jdText, '手动来源岗位 JD 不得被覆盖');
    assert.deepEqual(manualAfter.parsed, manualBefore.parsed);
    assert.equal(await page.locator('#greeting-input').inputValue(), '', '换岗必须清空上一岗位话术，防串稿');
    assert.equal(await page.locator('#greeting-result').evaluate((el) => el.hidden), true);
    assert.equal(await page.locator('#progress-resume-requested').isChecked(), false, '换岗后应回读新岗位进度（无记录）');
    assert.equal(stub.count(), beforeModelCalls, '读取/同步手动重复岗位不得调用模型');

    // 截断 JD（不完整）：显示提示、不自动同步、不调用模型；补全 JD 与任职要求后自动同步
    await setMockTab(page, { url: truncatedExtraction.url, extraction: truncatedExtraction });
    await page.locator('#read-job-btn').click();
    await waitUntil(async () => (await page.locator('#job-title-input').inputValue()).includes('产品实习生'), { label: '读取截断岗位' });
    await waitUntil(async () => {
      const q = await page.locator('#job-quality-hint').innerText();
      return /截断|摘要|任职要求/.test(q);
    }, { label: '截断/缺失提示' });
    const incompleteState = await apiJson(base, 'GET', '/api/state');
    assert.equal(incompleteState.data.jobs.length, beforeState.data.jobs.length + 0, '不完整岗位不得自动同步创建');
    assert.notEqual(await page.locator('#sync-status').getAttribute('data-state'), 'ok');
    const callsBeforeIncompleteClick = stub.count();
    await page.locator('#generate-greeting-btn').click();
    await sleep(150);
    assert.equal(stub.count(), callsBeforeIncompleteClick, '不完整岗位点击生成也不得调用模型');
    assert.match(await page.locator('#greeting-status').innerText(), /补全|同步/);

    // 手动补全 JD 与任职要求 → 完整后自动同步（零模型）
    await page.locator('#job-jd-input').fill(`${TRUNCATED_JD}\n任职要求：\n1. 本科及以上学历，有产品实习经验优先；\n2. 熟悉数据分析与 Prompt 工具，具备良好的沟通协作能力。`);
    await page.locator('#job-requirements-input').fill('1. 本科及以上学历，有产品实习经验优先；\n2. 熟悉数据分析与 Prompt 工具，具备良好的沟通协作能力。');
    await waitUntil(async () => (await page.locator('#sync-status').getAttribute('data-state')) === 'ok', { label: '补全后自动同步' });
    const completedState = await apiJson(base, 'GET', '/api/state');
    assert.equal(completedState.data.jobs.length, beforeState.data.jobs.length + 1, '补全后应自动同步新建岗位');
    const truncatedJob = completedState.data.jobs.find((j) => j.title.includes('产品实习生'));
    assert.ok(truncatedJob && truncatedJob.source === 'extension');
    assert.ok(!/[?&](ka|lid)=/.test(truncatedJob.url), '补全岗位链接也需去掉临时参数');
    assert.equal(stub.count(), callsBeforeIncompleteClick, '补全与自动同步不得调用模型');

    // 非可读取页面：给出清晰错误，不触发模型
    await setMockTab(page, { url: 'chrome://extensions/', extraction: null });
    const requestsBeforeRestricted = sidepanelRequests.length;
    await page.locator('#read-job-btn').click();
    await waitUntil(async () => /读取失败/.test(await page.locator('#read-status').innerText()), { label: '受限页面读取提示' });
    assert.match(await page.locator('#read-status').innerText(), /不支持读取|不在可读取范围|浏览器内置页面/);
    assert.equal(sidepanelRequests.slice(requestsBeforeRestricted).filter((r) => r.origin === base).length, 0, '受限页面读取不应请求工作台');
    assert.equal(stub.count(), callsBeforeIncompleteClick);
    step(true, '手动来源去重保护不覆盖；截断/缺失提示且不自动同步/不调用模型；手动补全后自动同步；换岗清空上一岗位话术；受限页面错误清晰');
  } catch (err) {
    step(false, '手动去重/截断补全/换岗', err.message);
    throw err;
  }

  /* ------------------------------ 7. 新开侧边栏：地址持久化、进度回读、已有话术载入 ------------------------------ */
  let page2 = null;
  try {
    const storageNow = await page.evaluate(() => ({ ...window.__extMock.storageData }));
    storageSnapshot = storageNow;
    page2 = await newSidepanelPage(storageNow);
    await page2.goto(sidepanelUrl, { waitUntil: 'load' });
    await page2.locator('#resume-api-section summary').click();
    await waitUntil(async () => /已连接/.test(await page2.locator('#conn-status').innerText()), { label: '重开后自动连接已保存地址' });
    assert.equal(await page2.locator('#workbench-base').inputValue(), base, '重开侧边栏应沿用已保存的 workbenchBase');
    await waitUntil(async () => (await page2.locator('#resume-select option').count()) >= 3, { label: '重开后加载简历' });

    const beforeCalls = stub.count();
    await setMockTab(page2, { url: completeExtraction.url, extraction: completeExtraction });
    await page2.locator('#read-job-btn').click();
    await waitUntil(async () => (await page2.locator('#sync-status').getAttribute('data-state')) === 'ok', { label: '重开后读取同一岗位自动同步' });
    const state = await apiJson(base, 'GET', '/api/state');
    assert.equal(state.data.jobs.filter((j) => j.source === 'extension' && j.title === 'AI 产品经理').length, 1, '重读同一岗位应去重更新');
    assert.equal(state.data.applications.length, 1, '进度同步不得重复创建投递');
    await waitUntil(async () => await page2.locator('#progress-resume-requested').isChecked(), { label: '回读进度复选框' });
    assert.equal(await page2.locator('#progress-resume-sent').isChecked(), true);
    assert.equal(await page2.locator('#progress-resume-received').isChecked(), true);
    assert.equal(await page2.locator('#progress-interview-invited').isChecked(), true);
    assert.equal(await page2.locator('#progress-interview-at').inputValue(), '2026-12-30T10:00');
    assert.equal(await page2.locator('#progress-interview-wrap').evaluate((el) => el.hidden), false, '已有面试时间时按需显示');
    assert.equal(await page2.locator('#job-context-bar').evaluate((el) => el.hidden), false);
    assert.match(await page2.locator('#progress-stage').innerText(), /面试中/);
    await waitUntil(async () => (await page2.locator('#greeting-input').inputValue()).includes('晨星示例科技'), { label: '载入工作台已有话术' });
    assert.match(await page2.locator('#greeting-status').innerText(), /已载入工作台该岗位已有话术/);
    assert.equal(await page2.locator('#greeting-sent-row').evaluate((el) => el.hidden), false, '重开应回读已发送状态');
    assert.match(await page2.locator('#greeting-sent-badge').innerText(), /已发送打招呼语/);
    assert.equal(stub.count(), beforeCalls, '重开、读取同步、回读进度与话术全程不得调用模型');
    step(true, '新开侧边栏沿用 workbenchBase；同岗位去重；进度（4 项 + 面试时间）与已有话术正确回读；零模型调用');
  } catch (err) {
    step(false, '重开回读与持久化', err.message);
    throw err;
  }

  /* ------------------------------ 8. 断线重连：断线提示、自动重连、待同步恢复、零隐式模型 ------------------------------ */
  try {
    const callsBeforeOffline = stub.count();
    await closeServer();
    await page2.evaluate(() => window.dispatchEvent(new Event('focus')));
    await waitUntil(async () => (await page2.locator('#connection-chip').getAttribute('data-state')) === 'disconnected' ||
      /未连接/.test(await page2.locator('#connection-chip').innerText()), { label: '检测断线' });
    assert.match(await page2.locator('#conn-status').innerText(), /无法连接|超时/);

    // 离线编辑薪资：不丢本地内容、不调用模型、等待重连自动同步
    await page2.locator('#job-salary-input').fill('27k-33k');
    await sleep(200);
    assert.equal(await page2.locator('#job-salary-input').inputValue(), '27k-33k');
    assert.match(await page2.locator('#sync-status').innerText(), /等待连接|未连接/);
    assert.equal(stub.count(), callsBeforeOffline, '离线编辑不得调用模型');

    await startServerSamePort();
    await waitUntil(async () => /已连接/.test(await page2.locator('#conn-status').innerText()), { timeout: 15000, label: '自动重连成功' });
    await waitUntil(async () => (await page2.locator('#sync-status').getAttribute('data-state')) === 'ok', { timeout: 12000, label: '重连后自动同步待同步岗位' });
    const state = await apiJson(base, 'GET', '/api/state');
    const jobAfterReconnect = state.data.jobs.find((j) => j.id === extensionJobId);
    assert.equal(jobAfterReconnect.salary, '27k-33k');
    assert.equal(jobAfterReconnect.url, 'https://www.zhipin.com/job_detail/ext-v3-complete.html');
    assert.equal(stub.count(), callsBeforeOffline, '重连/状态同步/待同步恢复不得触发任何模型调用');
    assert.match(await page2.locator('#greeting-input').inputValue(), /晨星示例科技/, '重连与轮询不得覆盖话术编辑内容');
    step(true, '断线检测、自动重连、离线编辑保留并在重连后自动同步、话术不被覆盖，全程零模型调用');
  } catch (err) {
    step(false, '断线重连', err.message);
    throw err;
  }

  /* ------------------------------ 9. 请求边界、模型计数与截图 ------------------------------ */
  try {
    const allowedPath = (method, p) => {
      const pathOnly = p.split('?')[0];
      if (method === 'GET' && (pathOnly === '/api/health' || pathOnly === '/api/state')) return true;
      // 个性化话术模板能力与 S08 预览/正式生成/撤销白名单
      if (method === 'GET' && pathOnly === '/api/greeting-templates') return true;
      if (method === 'POST' && /^\/api\/greeting-templates(?:\/(?:parse|from-text|restore-default))?$/.test(pathOnly)) return true;
      if (method === 'PUT' && /^\/api\/greeting-templates\/[^/]+$/.test(pathOnly)) return true;
      if (method === 'DELETE' && /^\/api\/greeting-templates\/[^/]+$/.test(pathOnly)) return true;
      if (method === 'POST' && pathOnly === '/api/jobs') return true;
      if (method === 'PUT' && /^\/api\/jobs\/[^/]+$/.test(pathOnly)) return true;
      if (method === 'POST' && /^\/api\/jobs\/[^/]+\/greeting(?:\/(?:preview|formal|undo|revise))?$/.test(pathOnly)) return true;
      if (method === 'PUT' && /^\/api\/jobs\/[^/]+\/greeting$/.test(pathOnly)) return true;
      if (method === 'POST' && pathOnly === '/api/applications/progress') return true;
      return false;
    };
    const apiRequests = sidepanelRequests.filter((r) => r.origin === base);
    const disallowed = apiRequests.filter((r) => !allowedPath(r.method, r.path));
    assert.deepEqual(disallowed.map((r) => `${r.method} ${r.path}`), [], '扩展不得请求授权范围外的工作台接口（尤其不能隐式调用 parse/analyze/tailor/settings）');
    const external = sidepanelRequests.filter((r) => r.origin !== base && r.origin !== `http://127.0.0.1:${extPort}` && r.origin !== deadBase);
    assert.deepEqual(external.map((r) => r.url), [], '扩展不得访问本机回环测试地址以外的地址');
    assert.deepEqual(sidepanelRequests.filter((r) => /:4173\/|:4180\//.test(r.url)).map((r) => r.url), [], '测试不得触碰 4173/4180 默认或用户服务');
    for (const r of apiRequests) {
      assert.ok(!/\/api\/jobs\/parse|\/analyze|\/tailor|\/settings|\/profile|\/resumes/.test(r.path), `出现禁用接口：${r.method} ${r.path}`);
      assert.ok(!/apiKey|test-key-local-stub|Bearer\s+test/i.test(r.postData), '扩展请求不得携带或保存 API Key');
      assert.ok(!JSON.stringify(r.headers || {}).toLowerCase().includes('authorization'), '扩展请求不得携带 Authorization 头');
    }
    const calls = stub.calls;
    assert.equal(calls.length, 0, `S08 本地模板流程不应隐式调用模型，实际 ${calls.length}`);
    const allStorage = await page2.evaluate(() => ({ ...window.__extMock.storageData }));
    assert.ok(!JSON.stringify(allStorage).toLowerCase().includes('apikey'));
    assert.ok(!JSON.stringify(allStorage).includes(FAKE_API_KEY));
    assert.equal(allStorage.workbenchBase, base);
    assert.deepEqual(pageErrors, [], `页面 JS 异常：${pageErrors.join('; ')}`);
    const unexpectedConsole = consoleErrors.filter((line) => !/ERR_CONNECTION_REFUSED|Failed to load resource|net::ERR|favicon/i.test(line));
    assert.deepEqual(unexpectedConsole, [], `非预期控制台错误：${unexpectedConsole.join('; ')}`);
    step(true, '请求边界与零隐式模型验证：仅白名单接口、仅本机回环、无密钥、S08 模板流程零隐式模型调用');

    if (process.env.JOBFLOW_SCREENSHOT_DIR) {
      await page2.setViewportSize({ width: 400, height: 900 });
      await page2.evaluate(() => {
        window.scrollTo(0, 0);
        const d = document.querySelector('#resume-api-section');
        if (d) d.open = false;
      });
      await page2.screenshot({ path: path.join(process.env.JOBFLOW_SCREENSHOT_DIR, 'extension-sidepanel.png'), fullPage: false });
      await page2.evaluate(() => {
        const d = document.querySelector('#resume-api-section');
        if (d) d.open = true;
        d.scrollIntoView({ block: 'start' });
      });
      await sleep(150);
      await page2.screenshot({ path: path.join(process.env.JOBFLOW_SCREENSHOT_DIR, 'extension-sidepanel-details.png'), fullPage: false });
    }
    step(true, '测试过程无页面异常；截屏（如指定目录）来自纯虚构测试数据');
  } catch (err) {
    step(false, '请求边界/模型计数', err.message);
    throw err;
  }
} finally {
  try { if (page) await page.close(); } catch { /* ignore */ }
  try { if (context) await context.close(); } catch { /* ignore */ }
  try { if (browser) await browser.close(); } catch { /* ignore */ }
  try { await new Promise((resolve) => app.server.close(resolve)); } catch { /* ignore */ }
  try { await new Promise((resolve) => extServer.close(resolve)); } catch { /* ignore */ }
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n结果：${passed}/${results.length} 通过${hasFailure ? '（存在失败）' : ''}`);
if (hasFailure) process.exitCode = 1;

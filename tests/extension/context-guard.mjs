#!/usr/bin/env node
// 侧边栏岗位身份守卫专项测试（隔离静态服务 + 页面级 chrome/API 桩，不连接真实数据/模型/浏览器资料）
// 覆盖：未读取禁用生成、异步读取竞态、换标签、同标签 URL/站内换岗、异步生成/进度返回核对、
//       操作处岗位与简历可见并可切换、撤销标记保留话术。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const EXT_DIR = path.join(ROOT, 'apps', 'extension');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
let failed = false;
function step(ok, name, detail = '') {
  if (!ok) failed = true;
  results.push({ ok, name });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const COMPLETE_JD = [
  '岗位职责：',
  '1. 负责 AI 产品需求分析与原型设计；',
  '2. 推动跨部门协作与版本迭代；',
  '3. 跟踪核心指标并持续优化。',
  '任职要求：',
  '1. 本科及以上学历，3 年以上产品经验；',
  '2. 熟悉数据分析与用户研究；',
  '3. 具备良好的沟通与项目推进能力。'
].join('\n');

function nowIso() { return new Date().toISOString(); }
const state = {
  profile: {
    basic: { name: '顾小满', title: '产品经理', email: 'gu@example.com', phone: '13800000000', location: '成都', summary: '5 年产品经验' },
    items: [{ id: 'p1', type: 'experience', title: '产品实习生', org: '经历库示例公司', role: '产品实习生', start: '2024-01', end: '2024-06', bullets: ['负责示例需求分析'], tags: [] }],
    skills: ['数据分析'], skillLines: [], customFields: [], customSections: [], sectionOrder: [], sectionTitles: {}
  },
  resumes: [
    {
      id: 'r_master', name: '主简历', kind: 'master', updatedAt: '2026-12-20T10:00:00.000Z', createdAt: '2026-12-10T10:00:00.000Z',
      content: { basic: { name: '简历主名', title: '产品经理', email: 'master@example.com', phone: '13900000000', location: '杭州', summary: '主简历摘要' }, items: [{ id: 'i1', type: 'experience', title: '产品实习生', org: '晨星示例科技', role: '产品实习生', start: '2024-01', end: '2024-06', bullets: ['使用 Prompt 优化客服流程'], tags: [] }], skills: ['数据分析', 'Prompt'], skillLines: [], customFields: [], customSections: [], sectionOrder: [], sectionTitles: {} }
    },
    {
      id: 'r_tailored', name: '定制简历', kind: 'tailored', updatedAt: '2026-12-19T10:00:00.000Z', createdAt: '2026-12-09T10:00:00.000Z',
      content: { basic: { name: '定制简历名', title: '产品经理', email: 'tailored@example.com', phone: '13700000000', location: '上海', summary: '定制摘要' }, items: [{ id: 'i2', type: 'experience', title: '产品实习生', org: '云帆示例网络', role: '产品实习生', start: '2023-01', end: '2023-06', bullets: ['完成活动运营复盘'], tags: [] }], skills: ['活动策划'], skillLines: [], customFields: [], customSections: [], sectionOrder: [], sectionTitles: {} }
    }
  ],
  jobs: [],
  applications: [],
  progress: {}
};
const delay = { greetingMs: 0, progressMs: 0 };
const calls = [];

const staticServer = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname.startsWith('/api/')) {
    const method = req.method;
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
    calls.push({ method, path: u.pathname, body });
    const json = (obj, status = 200) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(obj));
    };
    if (u.pathname === '/api/health' && method === 'GET') {
      return json({ ok: true, version: '2.0.0', ai: { mode: 'live', textModel: 'stub-model', caps: { text: true, vision: true, audio: false } } });
    }
    if (u.pathname === '/api/state' && method === 'GET') {
      return json({ profile: state.profile, resumes: state.resumes, jobs: state.jobs, applications: state.applications, interviews: [], reviews: [], settings: { mode: 'live', textModel: 'stub-model' }, ai: { mode: 'live', textModel: 'stub-model', caps: { text: true, vision: true, audio: false } } });
    }
    if (u.pathname === '/api/jobs' && method === 'POST') {
      const job = { id: `job_${state.jobs.length + 1}`, ...body, status: 'new', source: body.source || 'extension', createdAt: nowIso(), updatedAt: nowIso() };
      state.jobs.push(job);
      return json({ job });
    }
    const jobMatch = /^\/api\/jobs\/([^/]+)$/.exec(u.pathname);
    if (jobMatch && method === 'PUT') {
      const job = state.jobs.find((j) => j.id === jobMatch[1]);
      if (!job) return json({ error: { code: 'NOT_FOUND', message: '未找到岗位' } }, 404);
      Object.assign(job, body, { updatedAt: nowIso() });
      return json({ job });
    }
    const greetMatch = /^\/api\/jobs\/([^/]+)\/greeting$/.exec(u.pathname);
    if (greetMatch && method === 'POST') {
      if (delay.greetingMs) await sleep(delay.greetingMs);
      const job = state.jobs.find((j) => j.id === greetMatch[1]);
      if (!job) return json({ error: { code: 'NOT_FOUND', message: '未找到岗位' } }, 404);
      job.greeting = { text: '您好，我是顾小满，期待与您沟通。', tips: ['保持简短'], updatedAt: nowIso() };
      job.status = 'greeted';
      return json({ job, greeting: job.greeting });
    }
    if (u.pathname === '/api/applications/progress' && method === 'POST') {
      if (delay.progressMs) await sleep(delay.progressMs);
      const jobId = body.jobId;
      let app = state.applications.find((a) => a.jobId === jobId);
      if (!app) {
        app = { id: `app_${state.applications.length + 1}`, jobId, stage: 'todo', resumeId: body.resumeId || null, resumeSnapshot: null, events: [], interviews: [], progress: { resumeRequested: false, resumeSent: false, resumeReceived: false, interviewInvited: false, interviewAt: '' }, createdAt: nowIso(), updatedAt: nowIso() };
        state.applications.push(app);
      }
      app.progress = { ...app.progress, ...(body.progress || {}) };
      if (app.progress.resumeRequested) app.stage = 'contacted';
      app.updatedAt = nowIso();
      return json({ application: app });
    }
    return json({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
  }
  let rel = decodeURIComponent(u.pathname === '/' ? '/sidepanel.html' : u.pathname);
  const file = path.resolve(EXT_DIR, `.${rel}`);
  if (!file.startsWith(EXT_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Not Found');
    return;
  }
  const ext = path.extname(file);
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  res.setHeader('Content-Type', mime[ext] || 'application/octet-stream');
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => staticServer.listen(0, '127.0.0.1', resolve));
const port = staticServer.address().port;
const base = `http://127.0.0.1:${port}`;
const sidepanelUrl = `${base}/sidepanel.html`;

const executablePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath: fs.existsSync(executablePath) ? executablePath : undefined, headless: true });
const context = await browser.newContext({ viewport: { width: 405, height: 795 }, locale: 'zh-CN' });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

function jobData(overrides = {}) {
  return {
    title: 'AI 产品经理', company: '澄光智能科技有限公司', location: '杭州', salary: '25k-40k',
    jdText: COMPLETE_JD, requirementsText: '本科及以上学历，3 年以上产品经验\n熟悉数据分析与用户研究', responsibilitiesText: '负责 AI 产品需求分析与原型设计',
    url: 'https://www.zhipin.com/job_detail/a.html?ka=secret', pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘',
    warnings: [], ...overrides
  };
}

await page.addInitScript(({ base }) => {
  const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  window.__guard = {
    base,
    tab: { id: 7, url: 'https://www.zhipin.com/job_detail/a.html' },
    extraction: {
      title: 'AI 产品经理', company: '澄光智能科技有限公司', location: '杭州', salary: '25k-40k',
      jdText: '岗位职责：\n1. 负责 AI 产品需求分析与原型设计；\n2. 推动跨部门协作与版本迭代；\n3. 跟踪核心指标并持续优化。\n任职要求：\n1. 本科及以上学历，3 年以上产品经验；\n2. 熟悉数据分析与用户研究；\n3. 具备良好的沟通与项目推进能力。',
      requirementsText: '本科及以上学历，3 年以上产品经验\n熟悉数据分析与用户研究',
      responsibilitiesText: '负责 AI 产品需求分析与原型设计',
      url: 'https://www.zhipin.com/job_detail/a.html?ka=secret',
      pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘',
      warnings: []
    },
    probe: {
      url: 'https://www.zhipin.com/job_detail/a.html?ka=secret',
      locationHref: 'https://www.zhipin.com/job_detail/a.html?ka=secret',
      pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘',
      title: 'AI 产品经理', company: '澄光智能科技有限公司'
    },
    extractDelayMs: 0,
    probeAvailable: true,
    onActivated: [], onUpdated: [], onRemoved: []
  };
  window.__emitActivated = (tabId) => { window.__guard.onActivated.forEach((fn) => fn({ tabId })); };
  window.__emitUpdated = (tabId, info) => { window.__guard.onUpdated.forEach((fn) => fn(tabId, info, window.__guard.tab)); };
  const store = { workbenchBase: base };
  window.chrome = {
    storage: {
      local: {
        get: async (k) => (k ? (Object.prototype.hasOwnProperty.call(store, k) ? { [k]: store[k] } : {}) : { ...store }),
        set: async (o) => Object.assign(store, o),
        remove: async (k) => { delete store[k]; }
      },
      onChanged: { addListener() {} }
    },
    tabs: {
      query: async () => [{ id: window.__guard.tab.id, url: window.__guard.tab.url }],
      get: async (id) => ({ id, url: window.__guard.tab.url }),
      getCurrent: async () => null,
      onActivated: { addListener: (fn) => window.__guard.onActivated.push(fn) },
      onUpdated: { addListener: (fn) => window.__guard.onUpdated.push(fn) },
      onRemoved: { addListener: (fn) => window.__guard.onRemoved.push(fn) }
    },
    scripting: {
      executeScript: async ({ target, func, files }) => {
        if (typeof func === 'function') {
          if (!window.__guard.probeAvailable) return [{ result: null }];
          return [{ result: { ...window.__guard.probe } }];
        }
        if (files && files.length) {
          const d = window.__guard.extractDelayMs || 0;
          if (d > 0) await new Promise((r) => setTimeout(r, d));
          return [{ result: { ...window.__guard.extraction } }];
        }
        return [{ result: null }];
      }
    }
  };
}, { base });

await page.goto(sidepanelUrl, { waitUntil: 'load' });
await page.waitForSelector('#read-job-btn', { state: 'visible' });
await page.waitForFunction(() => /已连接/.test(document.querySelector('#connection-chip')?.textContent || ''), null, { timeout: 8000 });

const snap = () => page.evaluate(() => {
  const text = (sel) => String(document.querySelector(sel)?.textContent || '').replace(/\s+/g, ' ').trim();
  return {
    genDisabled: document.querySelector('#generate-greeting-btn')?.disabled,
    genText: text('#generate-greeting-btn'),
    ctxJob: text('#context-job-name'),
    ctxResume: text('#context-resume-name'),
    barHidden: document.querySelector('#job-context-bar')?.hidden,
    interviewWrapHidden: document.querySelector('#progress-interview-wrap')?.hidden,
    warnHidden: document.querySelector('#job-context-warning')?.hidden,
    warnText: text('#job-context-warning-text'),
    readStatus: text('#read-status'),
    syncStatus: text('#sync-status'),
    greetingStatus: text('#greeting-status'),
    greetingInput: document.querySelector('#greeting-input')?.value || '',
    sentHidden: document.querySelector('#greeting-sent-row')?.hidden,
    jobFormHidden: document.querySelector('#job-form')?.hidden,
    progressDisabled: document.querySelector('#progress-resume-requested')?.disabled,
    progressStatus: text('#progress-status'),
    connChip: text('#connection-chip')
  };
});
const setTab = (patch) => page.evaluate((p) => Object.assign(window.__guard.tab, p), patch);
const setExtraction = (patch) => page.evaluate((p) => Object.assign(window.__guard.extraction, p), patch);
const setProbe = (patch) => page.evaluate((p) => Object.assign(window.__guard.probe, p), patch);
const setGuard = (patch) => page.evaluate((p) => Object.assign(window.__guard, p), patch);
const focusCheck = async () => {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await sleep(350);
};
const waitFor = async (fn, label, timeout = 5000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v) return v;
    await sleep(80);
  }
  throw new Error(`等待超时：${label}`);
};

try {
  /* 1. 未读取状态：生成按钮禁用、只保留一次读取引导、无重复摘要卡片；04 集中版本/模型/地址 */
  const init = await snap();
  assert.equal(init.genDisabled, true);
  assert.match(init.genText, /^生成打招呼语$/);
  assert.equal(init.barHidden, true, '未读取时不显示共用岗位/简历摘要');
  assert.equal(await page.locator('#action-context').count(), 0, '02 不再重复显示岗位/简历卡片');
  assert.equal(await page.locator('#progress-context').count(), 0, '03 不再重复显示岗位/简历卡片');
  assert.equal(await page.locator('#job-context-bar').isVisible(), false);
  assert.match(init.readStatus, /打开 BOSS 岗位详情页后点击「读取当前岗位」/);
  assert.match(init.connChip, /^已连接$/);
  assert.equal(await page.locator('.version').count(), 0, '版本号移入设置');
  assert.equal(await page.locator('#greeting-mode-chip').count(), 0, '模型胶囊移入设置');
  assert.equal(await page.locator('.sp-privacy-short').isVisible(), true);
  assert.equal(await page.locator('.sp-privacy-details p').isVisible(), false);
  await page.locator('.sp-privacy-details summary').click();
  assert.equal(await page.locator('.sp-privacy-details p').isVisible(), true);
  await page.locator('.sp-privacy-details summary').click();
  await page.locator('#resume-api-section summary').click();
  assert.equal(await page.locator('#resume-api-section').evaluate((el) => el.open), true);
  assert.match(await page.locator('#extension-version').innerText(), /^v3\.0\.0$/);
  assert.match(await page.locator('#conn-status').innerText(), /http:\/\/127\.0\.0\.1:\d+/);
  assert.match(await page.locator('#api-config-status').innerText(), /已配置模型|模拟模式/);
  await page.locator('#resume-api-section summary').click();
  step(true, '未读取时只保留一次读取引导、生成按钮禁用且无重复岗位/简历卡片；版本/模型/完整地址集中 04 设置；隐私短告知+可展开');

  /* 2. 异步读取期间同标签换岗/换 URL：返回时核对，阻止写入 */
  await setGuard({ extractDelayMs: 300 });
  const callsBeforeRace = calls.length;
  await page.locator('#read-job-btn').click();
  await sleep(80);
  await setTab({ url: 'https://www.zhipin.com/job_detail/b.html' });
  await setExtraction({ url: 'https://www.zhipin.com/job_detail/b.html?ka=2', title: '增长产品经理', company: '青柚互动科技有限公司', pageTitle: '增长产品经理_青柚互动科技有限公司招聘-BOSS直聘' });
  await setProbe({ url: 'https://www.zhipin.com/job_detail/b.html?ka=2', pageTitle: '增长产品经理_青柚互动科技有限公司招聘-BOSS直聘', title: '增长产品经理', company: '青柚互动科技有限公司' });
  await waitFor(async () => /读取失败/.test((await snap()).readStatus), '异步读取期间换页被拦截');
  const raceSnap = await snap();
  assert.match(raceSnap.readStatus, /读取期间当前页面已切换|读取期间当前页面地址已变化/, raceSnap.readStatus);
  assert.equal(raceSnap.jobFormHidden, true, '读取竞态失败时不得把旧/错页数据写入表单');
  assert.equal(calls.filter((c) => c.path === '/api/jobs' || /^\/api\/jobs\/[^/]+$/.test(c.path)).length, 0, '读取竞态失败不得写入岗位');
  step(true, '异步读取期间同标签换岗/换 URL：返回时核对并阻止错写');

  /* 3. 正常读取：身份记录、操作处显示实际岗位与简历 */
  await setGuard({ extractDelayMs: 0, tab: { id: 7, url: 'https://www.zhipin.com/job_detail/a.html' } });
  await setExtraction(jobData());
  await setProbe({ url: 'https://www.zhipin.com/job_detail/a.html?ka=secret', pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘', title: 'AI 产品经理', company: '澄光智能科技有限公司' });
  await page.locator('#read-job-btn').click();
  await waitFor(async () => /已自动同步到工作台|已更新已有插件岗位/.test((await snap()).syncStatus), '正常读取并同步');
  const readSnap = await snap();
  assert.equal(readSnap.barHidden, false, '读取后显示唯一共用岗位/简历摘要');
  assert.match(readSnap.ctxJob, /AI 产品经理 @ 澄光智能科技有限公司/);
  assert.match(readSnap.ctxResume, /主简历/);
  assert.match(readSnap.readStatus, /已读取：AI 产品经理.*JD \d+ 字/);
  assert.equal(await page.locator('#action-context').count(), 0);
  assert.equal(await page.locator('#progress-context').count(), 0);
  assert.equal(readSnap.progressDisabled, false);
  step(true, '读取成功后共用摘要显示实际岗位与简历');

  /* 4. 切换标签（tab id 变化）阻止生成/进度；切回后恢复 */
  await setTab({ id: 8, url: 'https://www.zhipin.com/job_detail/b.html' });
  await page.evaluate(() => window.__emitActivated(8));
  await waitFor(async () => (await snap()).warnHidden === false, '标签切换守卫提示');
  let s = await snap();
  assert.match(s.warnText, /标签页已切换/, s.warnText);
  assert.equal(s.genDisabled, true);
  assert.equal(s.progressDisabled, true);
  assert.equal(await page.locator('#context-bar-reread').isVisible(), true, '滚动时共用摘要条也应提供重新读取入口');
  const postBeforeBlocked = calls.filter((c) => c.method === 'POST' && /\/greeting$/.test(c.path)).length;
  await page.evaluate(() => document.querySelector('#generate-greeting-btn').click());
  await page.evaluate(() => document.querySelector('#progress-resume-requested').click());
  await sleep(450);
  assert.equal(calls.filter((c) => c.method === 'POST' && /\/greeting$/.test(c.path)).length, postBeforeBlocked, '标签切换后不得发出生成请求');
  assert.equal(calls.filter((c) => c.path === '/api/applications/progress').length, 0, '标签切换后不得发出进度请求');

  await setTab({ id: 7, url: 'https://www.zhipin.com/job_detail/a.html' });
  await page.evaluate(() => window.__emitActivated(7));
  await waitFor(async () => (await snap()).warnHidden === true, '切回原标签后恢复');
  s = await snap();
  assert.equal(s.genDisabled, false);
  assert.equal(s.progressDisabled, false);
  assert.equal(await page.locator('#context-bar-reread').isVisible(), false);
  step(true, '换标签时阻止生成/进度并提示，切回原岗位后自动恢复');

  /* 5. 同标签、同 URL 的站内动态换岗（SPA）：探测到标题/公司变化必须阻止 */
  await setProbe({ title: '增长产品经理', company: '青柚互动科技有限公司', pageTitle: '增长产品经理_青柚互动科技有限公司招聘-BOSS直聘' });
  await page.evaluate(() => window.__emitUpdated(7, { title: '增长产品经理_青柚互动科技有限公司招聘-BOSS直聘' }));
  await waitFor(async () => (await snap()).warnHidden === false, '站内换岗守卫提示');
  s = await snap();
  assert.match(s.warnText, /岗位标题与读取时不一致|公司信息与读取时不一致|内容与读取时不一致/, s.warnText);
  assert.equal(s.genDisabled, true);
  assert.equal(s.progressDisabled, true);
  await page.evaluate(() => document.querySelector('#generate-greeting-btn').click());
  await sleep(350);
  assert.equal(calls.filter((c) => c.method === 'POST' && /\/greeting$/.test(c.path)).length, postBeforeBlocked, '站内换岗后不得发出生成请求');

  // 无法探测身份时也不能确认
  await setGuard({ probeAvailable: false });
  await page.evaluate(() => window.__emitUpdated(7, { status: 'complete' }));
  await sleep(350);
  s = await snap();
  assert.equal(s.warnHidden, false);
  assert.match(s.warnText, /无法确认|重新/);
  assert.equal(s.genDisabled, true);
  await setGuard({ probeAvailable: true });
  await setProbe({ title: 'AI 产品经理', company: '澄光智能科技有限公司', pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘' });
  await page.evaluate(() => window.__emitUpdated(7, { title: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘' }));
  await waitFor(async () => (await snap()).warnHidden === true, '恢复原岗位');
  step(true, '同标签同 URL 站内换岗/无法确认身份时阻止写入；恢复原岗位后解除');

  /* 6. 异步生成返回时核对当前岗位：返回时已换标签则不把结果写入面板 */
  await setGuard({ tab: { id: 7, url: 'https://www.zhipin.com/job_detail/a.html' } });
  delay.greetingMs = 450;
  const greetingPostsBefore = calls.filter((c) => c.method === 'POST' && /\/greeting$/.test(c.path)).length;
  await page.locator('#generate-greeting-btn').click();
  await waitFor(() => calls.filter((c) => c.method === 'POST' && /\/greeting$/.test(c.path)).length > greetingPostsBefore, '生成请求已发出', 4000);
  await setTab({ id: 9, url: 'https://www.zhipin.com/job_detail/b.html' });
  await page.evaluate(() => window.__emitActivated(9));
  await waitFor(async () => /生成结果已返回/.test((await snap()).greetingStatus), '异步生成返回核对', 6000);
  s = await snap();
  assert.match(s.greetingStatus, /生成结果已返回，但/);
  assert.equal(s.greetingInput, '', '换页后返回的生成结果不得填入当前面板');
  assert.equal(s.sentHidden, true, '换页后返回的生成结果不得把当前面板显示为已发送');
  assert.equal(s.warnHidden, false);
  delay.greetingMs = 0;
  // 恢复原岗位并重新读取，载入已写入旧岗位的话术
  await setTab({ id: 7, url: 'https://www.zhipin.com/job_detail/a.html' });
  await page.locator('#read-job-btn').click();
  await waitFor(async () => (await snap()).greetingInput.includes('顾小满'), '重新读取后载入已有话术');
  assert.equal((await snap()).sentHidden, false);
  step(true, '异步生成返回时若页面已切换：不应用结果、提示重新读取；重读后正确载入原岗位话术');

  /* 7. 操作处切换简历：更新实际简历显示、清空旧话术 */
  await page.locator('#context-switch-resume').click();
  assert.equal(await page.locator('#resume-api-section').evaluate((el) => el.open), true);
  const beforeResume = await snap();
  assert.match(beforeResume.ctxResume, /主简历/);
  await page.locator('#resume-select').selectOption('r_tailored');
  await sleep(250);
  s = await snap();
  assert.match(s.ctxResume, /定制简历/);
  assert.equal(s.greetingInput, '', '切换简历后应清空旧话术，避免串稿');
  assert.match(s.greetingStatus, /已切换简历|原话术已清空/);
  await page.locator('#resume-api-section summary').click();
  step(true, '在共用摘要处展开并切换简历后更新实际简历显示并清空旧话术');

  /* 8. 撤销标记保留话术（网页/插件共用 D2 语义） */
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => (await snap()).greetingInput.includes('顾小满'), '切换简历后重新生成');
  s = await snap();
  assert.equal(s.sentHidden, false);
  assert.match(await page.locator('#greeting-sent-badge').innerText(), /已发送打招呼语/);
  assert.match(await page.locator('#greeting-undo-btn').innerText(), /撤销标记/);
  assert.match(s.greetingStatus, /仅标记/, '生成后简短提示仅标记');
  assert.match(s.greetingStatus, /手动复制发送/, '生成后简短提示需手动发送');
  assert.match(s.greetingStatus, /可撤销/, '生成后简短提示可撤销');
  assert.equal(await page.locator('#greeting-sent-row').innerText().then((t) => t.includes('仅标记')), false, '已发送行不再重复同义说明');
  await page.locator('#greeting-undo-btn').click();
  await waitFor(async () => (await snap()).sentHidden === true, '撤销标记');
  s = await snap();
  assert.ok(s.greetingInput.includes('顾小满'), '撤销标记后话术内容应保留');
  assert.match(s.greetingStatus, /已撤销「已发送打招呼语」标记（话术内容保留）/);
  step(true, '生成成功标「已发送打招呼语」并说明仅标记需手动发送；撤销后保留话术');

  /* 9. 面试时间按需出现；异步进度返回时核对当前岗位：换页后不应用结果 */
  await page.locator('#read-job-btn').click();
  await waitFor(async () => /已自动同步到工作台|已更新已有插件岗位/.test((await snap()).syncStatus), '重新读取岗位');
  assert.equal((await snap()).interviewWrapHidden, true, '未收到邀请且无历史时间时面试时间隐藏');
  await page.locator('#progress-resume-requested').check();
  await waitFor(async () => /已同步求职进度/.test((await snap()).progressStatus), '正常同步进度');
  await page.locator('#progress-interview-invited').check();
  await waitFor(async () => (await snap()).interviewWrapHidden === false, '勾选邀请后显示面试时间');
  await page.locator('#progress-interview-at').fill('2026-12-30T10:00');
  await waitFor(async () => /面试邀请时间：2026-12-30T10:00/.test((await snap()).progressStatus), '同步面试邀请时间');
  delay.progressMs = 450;
  const progressPostsBefore = calls.filter((c) => c.method === 'POST' && c.path === '/api/applications/progress').length;
  await page.locator('#progress-resume-sent').check();
  await waitFor(() => calls.filter((c) => c.method === 'POST' && c.path === '/api/applications/progress').length > progressPostsBefore, '进度请求已发出', 4000);
  await setTab({ id: 10, url: 'https://www.zhipin.com/job_detail/c.html' });
  await page.evaluate(() => window.__emitActivated(10));
  await waitFor(async () => /进度请求已返回/.test((await snap()).progressStatus), '异步进度返回核对', 6000);
  s = await snap();
  assert.match(s.progressStatus, /进度请求已返回，但/);
  assert.equal(s.warnHidden, false);
  delay.progressMs = 0;
  step(true, '异步进度返回时若页面已切换：不应用结果并提示重新读取');

  assert.deepEqual(pageErrors, [], `页面异常：${pageErrors.join('; ')}`);
} catch (err) {
  step(false, '岗位身份守卫专项', err && err.stack ? err.stack.split('\n').slice(0, 4).join(' | ') : String(err));
} finally {
  try { await context.close(); } catch { /* ignore */ }
  try { await browser.close(); } catch { /* ignore */ }
  try { await new Promise((resolve) => staticServer.close(resolve)); } catch { /* ignore */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n结果：${passed}/${results.length} 通过${failed ? '（存在失败）' : ''}`);
if (failed) process.exitCode = 1;

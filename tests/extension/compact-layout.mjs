#!/usr/bin/env node
// 侧边栏紧凑布局复验：在 405/375/320 宽度下实测初始、读取、生成、勾选面试邀请四态首屏与实图。
// 仅使用隔离静态/API 桩与虚构数据，不触碰真实工作台、账号或模型。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const EXT_DIR = path.join(ROOT, 'apps', 'extension');
const outDir = process.argv[2] || '';
if (!outDir) {
  console.error('用法：node tests/extension/compact-layout.mjs <截图输出目录>');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

function initialState() {
  return {
    profile: {
      basic: { name: '顾小满', title: '产品经理', email: 'gu@example.com', phone: '13800000000', location: '成都', summary: '5 年产品经验' },
      items: [{ id: 'p1', type: 'experience', title: '产品实习生', org: '经历库示例公司', role: '产品实习生', start: '2024-01', end: '2024-06', bullets: ['负责示例需求分析'], tags: [] }],
      skills: ['数据分析'], skillLines: [], customFields: [], customSections: [], sectionOrder: [], sectionTitles: {}
    },
    resumes: [
      { id: 'r_master', name: '主简历', kind: 'master', updatedAt: '2026-12-20T10:00:00.000Z', content: { basic: { name: '简历主名', title: '产品经理', email: 'master@example.com', phone: '13900000000', location: '杭州', summary: '主简历摘要' }, items: [{ id: 'i1', type: 'experience', title: '产品实习生', org: '晨星示例科技', role: '产品实习生', start: '2024-01', end: '2024-06', bullets: ['使用 Prompt 优化客服流程'], tags: [] }], skills: ['数据分析', 'Prompt'], skillLines: [], customFields: [], customSections: [], sectionOrder: [], sectionTitles: {} } },
      { id: 'r_tailored', name: '定制简历', kind: 'tailored', updatedAt: '2026-12-19T10:00:00.000Z', content: { basic: { name: '定制简历名', title: '产品经理', email: 'tailored@example.com', phone: '13700000000', location: '上海', summary: '定制摘要' }, items: [{ id: 'i2', type: 'experience', title: '产品实习生', org: '云帆示例网络', role: '产品实习生', start: '2023-01', end: '2023-06', bullets: ['完成活动运营复盘'], tags: [] }], skills: ['活动策划'], skillLines: [], customFields: [], customSections: [], sectionOrder: [], sectionTitles: {} } }
    ],
    jobs: [],
    applications: [],
    interviews: [],
    reviews: []
  };
}
let state = initialState();
const nowIso = () => new Date().toISOString();

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname.startsWith('/api/')) {
    const method = req.method;
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
    const json = (obj, status = 200) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(obj));
    };
    if (u.pathname === '/api/health' && method === 'GET') {
      return json({ ok: true, version: '2.0.0', ai: { mode: 'live', textModel: 'stub-model', caps: { text: true, vision: true, audio: false } } });
    }
    if (u.pathname === '/api/state' && method === 'GET') {
      return json({ ...state, settings: { mode: 'live', textModel: 'stub-model' }, ai: { mode: 'live', textModel: 'stub-model', caps: { text: true, vision: true, audio: false } } });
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
      const job = state.jobs.find((j) => j.id === greetMatch[1]);
      if (!job) return json({ error: { code: 'NOT_FOUND', message: '未找到岗位' } }, 404);
      job.greeting = { text: '您好，我是顾小满，看到贵司 AI 产品经理岗位，期待沟通。', tips: ['保持简短'], updatedAt: nowIso() };
      job.status = 'greeted';
      return json({ job, greeting: job.greeting });
    }
    if (u.pathname === '/api/applications/progress' && method === 'POST') {
      let app = state.applications.find((a) => a.jobId === body.jobId);
      if (!app) {
        app = { id: `app_${state.applications.length + 1}`, jobId: body.jobId, stage: 'todo', resumeId: body.resumeId || null, resumeSnapshot: null, events: [], interviews: [], progress: { resumeRequested: false, resumeSent: false, resumeReceived: false, interviewInvited: false, interviewAt: '' }, createdAt: nowIso(), updatedAt: nowIso() };
        state.applications.push(app);
      }
      app.progress = { ...app.progress, ...(body.progress || {}) };
      if (app.progress.interviewInvited) app.stage = 'interviewing';
      else if (app.progress.resumeSent) app.stage = 'resume_sent';
      else if (app.progress.resumeRequested) app.stage = 'contacted';
      app.updatedAt = nowIso();
      return json({ application: app });
    }
    return json({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
  }
  const rel = decodeURIComponent(u.pathname === '/' ? '/sidepanel.html' : u.pathname);
  const file = path.resolve(EXT_DIR, `.${rel}`);
  if (!file.startsWith(EXT_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }
  const ext = path.extname(file);
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  res.setHeader('Content-Type', mime[ext] || 'application/octet-stream');
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const sidepanelUrl = `${base}/sidepanel.html`;

const executablePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath: fs.existsSync(executablePath) ? executablePath : undefined, headless: true });

const WIDTHS = [
  { width: 405, height: 795 },
  { width: 375, height: 812 },
  { width: 320, height: 640 }
];
const metrics = {};

const measure = (page) => page.evaluate(() => {
  const rect = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right),
      height: Math.round(r.height), width: Math.round(r.width),
      hidden: Boolean(el.hidden) || cs.display === 'none' || cs.visibility === 'hidden'
    };
  };
  const text = (sel) => String(document.querySelector(sel)?.textContent || '').replace(/\s+/g, ' ').trim();
  const topbar = document.querySelector('.sp-topbar').getBoundingClientRect();
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    documentHeight: document.documentElement.scrollHeight,
    scrollWidth: document.documentElement.scrollWidth,
    topbar: { bottom: Math.round(topbar.bottom), height: Math.round(topbar.height) },
    contextBar: rect('#job-context-bar'),
    readBtn: rect('#read-job-btn'),
    generateBtn: rect('#generate-greeting-btn'),
    greetingSection: rect('#section-greeting'),
    progressSection: rect('#section-progress'),
    progressChecks: rect('.progress-checks'),
    interviewWrap: rect('#progress-interview-wrap'),
    footer: rect('.sp-footer'),
    readStatus: text('#read-status'),
    greetingStatus: text('#greeting-status'),
    progressStatus: text('#progress-status'),
    sentRow: text('#greeting-sent-row'),
    generateText: text('#generate-greeting-btn'),
    generateDisabled: document.querySelector('#generate-greeting-btn')?.disabled,
    actionContextCount: document.querySelectorAll('#action-context').length,
    progressContextCount: document.querySelectorAll('#progress-context').length,
    topVersionCount: document.querySelectorAll('.version').length,
    modeChipCount: document.querySelectorAll('#greeting-mode-chip').length,
    privacyShortVisible: !document.querySelector('.sp-privacy-short')?.hidden && getComputedStyle(document.querySelector('.sp-privacy-short')).display !== 'none',
    privacyFullVisible: Boolean(document.querySelector('.sp-privacy-details')?.open),
    interviewValue: document.querySelector('#progress-interview-at')?.value || ''
  };
});

const waitFor = async (fn, label, timeout = 8000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await sleep(80);
  }
  throw new Error(`等待超时：${label}`);
};

try {
  for (const { width, height } of WIDTHS) {
    state = initialState();
    const context = await browser.newContext({ viewport: { width, height }, locale: 'zh-CN' });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.addInitScript(({ base }) => {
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
          pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘',
          title: 'AI 产品经理', company: '澄光智能科技有限公司'
        }
      };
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
          onActivated: { addListener() {} },
          onUpdated: { addListener() {} },
          onRemoved: { addListener() {} }
        },
        scripting: {
          executeScript: async ({ func, files }) => {
            if (typeof func === 'function') return [{ result: { ...window.__guard.probe } }];
            if (files && files.length) return [{ result: { ...window.__guard.extraction } }];
            return [{ result: null }];
          }
        }
      };
    }, { base });
    await page.goto(sidepanelUrl, { waitUntil: 'load' });
    await page.waitForSelector('#read-job-btn', { state: 'visible' });
    await waitFor(async () => /已连接/.test(await page.locator('#connection-chip').innerText()), '连接桩服务');
    await waitFor(async () => (await page.locator('#resume-select option').count()) >= 3, '加载简历');

    const widthKey = String(width);
    metrics[widthKey] = {};

    // 初始态
    await page.screenshot({ path: path.join(outDir, `${width}-初始.png`) });
    let m = await measure(page);
    metrics[widthKey].initial = m;
    assert.equal(m.contextBar.hidden, true, `${width} 初始不应显示共用摘要`);
    assert.equal(m.actionContextCount, 0);
    assert.equal(m.progressContextCount, 0);
    assert.equal(m.topVersionCount, 0);
    assert.equal(m.modeChipCount, 0);
    assert.equal(m.generateText, '生成打招呼语');
    assert.equal(m.generateDisabled, true);
    assert.equal(m.greetingStatus, '', '未读时不重复生成/标记提示');
    assert.equal(m.progressStatus, '', '未读时不重复进度提示');
    assert.match(m.readStatus, /打开 BOSS 岗位详情页后点击「读取当前岗位」/, '未读时只有一次读取引导');
    assert.equal(m.privacyShortVisible, true);
    assert.equal(m.privacyFullVisible, false);
    assert.ok(m.scrollWidth <= m.viewport.width + 1, `${width} 初始横向溢出`);
    assert.ok(m.readBtn.bottom <= m.viewport.height && m.generateBtn.bottom <= m.viewport.height, `${width} 初始首屏应同时可见读取与生成按钮`);

    // 读取态
    await page.locator('#read-job-btn').click();
    await waitFor(async () => /已自动同步到工作台|已更新已有插件岗位/.test(await page.locator('#sync-status').innerText()), '读取并同步');
    await page.screenshot({ path: path.join(outDir, `${width}-读取.png`) });
    m = await measure(page);
    metrics[widthKey].read = m;
    assert.equal(m.contextBar.hidden, false, `${width} 读取后显示唯一共用摘要`);
    assert.ok(m.contextBar.top >= m.topbar.bottom - 2, `${width} 共用摘要应位于顶栏下方`);
    assert.match(m.greetingStatus, /^$|仅标记|已生成/, '读取后不应堆叠旧的长生成提示');
    assert.ok(m.generateBtn.bottom <= m.viewport.height, `${width} 读取后生成按钮仍应在首屏`);
    assert.ok(m.scrollWidth <= m.viewport.width + 1, `${width} 读取态横向溢出`);
    assert.equal(m.interviewWrap.hidden, true, `${width} 未邀请时面试时间隐藏`);

    // 生成态
    await page.locator('#generate-greeting-btn').click();
    await waitFor(async () => (await page.locator('#greeting-input').inputValue()).includes('顾小满'), '生成话术');
    await waitFor(async () => await page.locator('#greeting-sent-row').evaluate((el) => !el.hidden), '已发送标记出现');
    await page.screenshot({ path: path.join(outDir, `${width}-生成.png`) });
    m = await measure(page);
    metrics[widthKey].generate = m;
    assert.match(m.greetingStatus, /仅标记/, '生成后简短提示仅标记');
    assert.match(m.greetingStatus, /手动复制发送/, '生成后简短提示手动发送');
    assert.match(m.greetingStatus, /可撤销/, '生成后简短提示可撤销');
    assert.equal(m.sentRow.includes('仅标记'), false, '已发送行不重复同义说明');
    assert.ok(m.sentRow.includes('已发送打招呼语') && m.sentRow.includes('撤销标记'), '已发送行保留徽标与撤销');
    assert.ok(m.scrollWidth <= m.viewport.width + 1, `${width} 生成态横向溢出`);

    // 共用摘要滚动时仍可辨认（生成态内容足以滚动）
    const sticky = await page.evaluate(() => {
      const bar = document.querySelector('#job-context-bar');
      const topbar = document.querySelector('.sp-topbar');
      window.scrollTo(0, 320);
      const r = bar.getBoundingClientRect();
      const tb = topbar.getBoundingClientRect();
      const res = {
        position: getComputedStyle(bar).position,
        barTop: Math.round(r.top),
        barBottom: Math.round(r.bottom),
        topbarBottom: Math.round(tb.bottom),
        scrollY: Math.round(window.scrollY),
        docHeight: document.documentElement.scrollHeight,
        viewportHeight: window.innerHeight
      };
      window.scrollTo(0, 0);
      return res;
    });
    metrics[widthKey].sticky = sticky;
    assert.equal(sticky.position, 'sticky');
    if (sticky.docHeight > sticky.viewportHeight) {
      assert.ok(sticky.scrollY > 0, `${width} 应发生滚动`);
      assert.ok(sticky.barBottom > 0 && sticky.barTop >= sticky.topbarBottom - 2 && sticky.barTop <= sticky.topbarBottom + 4, `${width} 滚动后共用摘要应停在顶栏下方：${JSON.stringify(sticky)}`);
    }

    // 勾选邀请后：面试时间按需出现并同步
    await page.locator('#progress-interview-invited').check();
    await waitFor(async () => await page.locator('#progress-interview-wrap').evaluate((el) => !el.hidden), '勾选邀请后显示面试时间');
    await page.locator('#progress-interview-at').fill('2026-12-30T10:00');
    await waitFor(async () => /面试邀请时间：2026-12-30T10:00/.test(await page.locator('#progress-status').innerText()), '同步面试邀请时间');
    await page.screenshot({ path: path.join(outDir, `${width}-勾选邀请.png`) });
    m = await measure(page);
    metrics[widthKey].invited = m;
    assert.equal(m.interviewWrap.hidden, false, `${width} 勾选邀请后显示面试时间`);
    assert.equal(m.interviewValue, '2026-12-30T10:00');
    assert.ok(m.interviewWrap.top >= m.progressChecks.bottom - 2, '面试时间位于进度勾选之后');
    assert.ok(m.scrollWidth <= m.viewport.width + 1, `${width} 邀请态横向溢出`);
    // 取消勾选但已有历史面试时间：仍显示并保留值，不丢历史数据
    await page.locator('#progress-interview-invited').uncheck();
    assert.equal(await page.locator('#progress-interview-wrap').evaluate((el) => !el.hidden), true, '已有历史时间时仍按需显示');
    assert.equal(await page.locator('#progress-interview-at').inputValue(), '2026-12-30T10:00', '取消邀请勾选不得清空历史面试时间');
    await sleep(500);
    assert.deepEqual(pageErrors, [], `${width} 页面异常：${pageErrors.join('; ')}`);

    console.log(`✓ ${width}×${height}：初始/读取/生成/勾选邀请四态实图已保存；高度 初始 ${metrics[widthKey].initial.documentHeight} / 读取 ${metrics[widthKey].read.documentHeight} / 生成 ${metrics[widthKey].generate.documentHeight} / 邀请 ${metrics[widthKey].invited.documentHeight}`);
    await context.close();
  }
  fs.writeFileSync(path.join(outDir, '首屏高度-实测.json'), JSON.stringify(metrics, null, 2), 'utf8');
  console.log(`\n首屏高度与实图已输出：${outDir}`);
} finally {
  try { await browser.close(); } catch { /* ignore */ }
  try { await new Promise((resolve) => server.close(resolve)); } catch { /* ignore */ }
}

#!/usr/bin/env node
// 模拟面试 P0 端到端验收（W5）：
// 1) 本地服务（临时端口 + 临时 dataDir + 无 Key mock）：主链路 A/B/C/D/E/零分、反问持久化、报告与证据回查、
//    原题复练（independent 计入进步 / hinted→after_example 只升不降且不计入）、复盘按岗位聚合、分析/仪表盘隔离、
//    历史旧格式会话兼容、跨岗位同名隔离、真实/专项快照隔离。
// 2) 进程内 live 桩：D（缺分 → scoring_failed 待评价）→ 点击重评恢复（不调用真实模型）。
// 3) 演示站 docs/（demo 模式一致性）：旧版评分、复练与反问持久化、练习统计分离。
// 全程不碰 4180；截图写入 JOBFLOW_P0_SCREENSHOT_DIR（默认系统临时目录）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  attachErrorCollectors,
  assertNoNewErrors,
  countOf,
  createReporter,
  createScenario,
  getFreePort,
  launchBrowser,
  waitForText,
  waitResponse,
  waitResponseOk,
  waitVisible,
} from './lib.mjs';
import { createApp } from '../../server/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SHOT_DIR = process.env.JOBFLOW_P0_SCREENSHOT_DIR || '';

const B_ANSWER =
  '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。具体技术细节我记不太清了，反正体验提升挺明显的。';
const C_ANSWER =
  '上份实习我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%；我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底；上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%，日咨询约 2000 次；代价是长尾问题命中率降了约 3 个百分点，所以保留人工入口。';
const E_ANSWER = '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。';
const GENERIC_1 = '我在上一段实习里负责需求梳理和跨部门沟通，推动版本按计划上线，覆盖了 3 个业务团队。';
const GENERIC_2 = '我之前主导过内容推荐产品的用户访谈与需求优先级排序，完成 12 次访谈并整理成 PRD。';

const JD_A = [
  '岗位职责：',
  '1. 负责 AI 产品需求分析与 PRD 撰写；',
  '2. 推动大模型能力落地并设计 Prompt 与评测指标；',
  '3. 结合数据分析与用户研究迭代产品。',
  '任职要求：',
  '1. 本科及以上学历，2 年以上产品经验；',
  '2. 熟悉 Prompt 工程、数据分析与用户研究；',
  '3. 有 AI 工具类产品经验优先。',
].join('\n');

const JD_B = [
  '岗位职责：',
  '1. 负责智能客服产品的需求拆解与版本推进；',
  '2. 搭建评测集与指标体系，持续优化回答质量；',
  '任职要求：',
  '1. 熟悉需求分析、数据分析与用户访谈；',
  '2. 有 AI 应用落地经验优先。',
].join('\n');

const PROFILE = {
  basic: {
    name: '测试候选人', title: 'AI 产品经理', email: 'test-candidate@example.com', phone: '13800000000',
    location: '杭州', summary: '三年 AI 产品经验，关注指标与落地。',
  },
  skills: ['数据分析', '用户研究', 'Prompt 工程'],
  items: [
    {
      id: 'item_profile_1', type: 'project', title: '个人项目集', org: '个人项目', role: '负责人',
      start: '2022.01', end: '2022.06', bullets: ['使用数据分析方法完成需求优先级排序'], tags: ['数据分析'],
    },
  ],
};

const RESUME_A_OLD = {
  basic: { name: '测试候选人', title: 'AI 产品经理', email: '', phone: '', location: '上海', summary: '投递版旧快照内容。' },
  skills: ['数据分析', '用户研究'],
  items: [
    {
      id: 'item_a_old', type: 'project', title: '投递版旧项目', org: '星河科技', role: '产品经理',
      start: '2021.01', end: '2022.01', bullets: ['负责需求分析与版本迭代'], tags: ['数据分析'],
    },
  ],
};
const RESUME_A_NEW = {
  ...RESUME_A_OLD,
  items: [
    {
      id: 'item_a_new', type: 'project', title: '新版项目内容', org: '新城科技', role: '高级产品',
      start: '2023.01', end: '2024.01', bullets: ['最新版本内容，不应出现在已锁定投递快照中'], tags: ['数据分析'],
    },
  ],
};
const RESUME_B = {
  basic: { name: '测试候选人', title: 'AI 产品经理', email: '', phone: '', location: '北京', summary: '另一份简历版本。' },
  skills: ['Prompt 工程', '数据分析'],
  items: [
    {
      id: 'item_b_1', type: 'project', title: '另一版简历项目', org: '云帆产品', role: '产品经理',
      start: '2022.03', end: '2023.03', bullets: ['负责专项能力训练相关需求'], tags: ['Prompt 工程'],
    },
  ],
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

async function shot(page, name) {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, name), fullPage: true });
}

async function assertNoOverflow(page, label) {
  const m = await page.evaluate(() => ({
    doc: document.documentElement ? document.documentElement.scrollWidth : 0,
    body: document.body ? document.body.scrollWidth : 0,
    inner: window.innerWidth,
  }));
  assert.ok(m.doc <= m.inner && m.body <= m.inner, `${label} 横向溢出：doc=${m.doc} body=${m.body} inner=${m.inner}`);
}

async function api(baseUrl, method, urlPath, body) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { ok: res.ok, status: res.status, data, text };
}

async function apiOk(baseUrl, method, urlPath, body, label) {
  const res = await api(baseUrl, method, urlPath, body);
  assert.ok(res.ok, `${label || urlPath} 失败：HTTP ${res.status} ${res.text.slice(0, 200)}`);
  return res.data;
}

async function spawnServer(dataDir, port) {
  const env = {
    ...process.env,
    JOBFLOW_DATA_DIR: dataDir,
    PORT: String(port),
    QWEN_API_KEY: '',
    DASHSCOPE_API_KEY: '',
    NO_OPEN: '1',
  };
  const child = spawn(process.execPath, ['server/index.mjs'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', (chunk) => { logs += chunk.toString(); });
  child.stderr.on('data', (chunk) => { logs += chunk.toString(); });
  const baseUrl = `http://127.0.0.1:${port}`;
  let health = null;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        const data = await res.json();
        if (data && data.ok) { health = data; break; }
      }
    } catch { /* 等待就绪 */ }
    await sleep(120);
  }
  if (!health) {
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
    throw new Error(`本地服务启动失败（端口 ${port}）：\n${logs.slice(-1200)}`);
  }
  return {
    baseUrl,
    port,
    health,
    logs: () => logs,
    stop: async () => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      await new Promise((resolve) => {
        if (child.exitCode !== null) { resolve(); return; }
        const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 3000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    },
  };
}

async function startIsolatedServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-p0-e2e-'));
  const port = await getFreePort();
  const srv = await spawnServer(dataDir, port);
  return {
    ...srv,
    dataDir,
    close: async () => {
      await srv.stop();
      try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    },
  };
}

async function gotoHash(page, baseUrl, hash) {
  await page.goto(`${baseUrl}/${hash}`, { waitUntil: 'load' });
  await page.reload({ waitUntil: 'load' });
}

function trackPageErrors(page, sink) {
  page.on('pageerror', (err) => sink.push(err && err.message ? err.message : String(err)));
}

function legacyInterview(job, resume) {
  const at = '2025-01-01T08:00:00.000Z';
  return {
    id: 'itv_legacy_p0',
    jobId: job.id,
    resumeId: resume.id,
    resumeSnapshot: { resumeId: resume.id, name: resume.name, content: JSON.parse(JSON.stringify(RESUME_A_OLD)), lockedAt: at },
    title: '模拟面试 · 星河科技 一面',
    style: 'standard',
    round: '一面',
    durationMin: 15,
    status: 'completed',
    questions: [
      {
        id: 'q_legacy_1',
        index: 0,
        text: '请先做一个 1-2 分钟的自我介绍。',
        kind: 'opening',
        answer: '我是测试候选人，有三年 AI 产品经验，负责过需求分析与指标验证。',
        askedAt: at,
        answeredAt: at,
        evaluation: {
          score: 60,
          dimensions: { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 },
          feedback: '旧版反馈：表达基本清晰。',
          summary: '旧版总结',
          strengths: ['表达清晰'],
          improvements: ['补充量化结果'],
          improvedAnswer: '旧版参考改进回答。',
          quotedPhrase: '三年 AI 产品经验',
        },
        isFollowUp: false,
        rootId: 'q_legacy_1',
      },
    ],
    currentIndex: 1,
    startedAt: at,
    endedAt: '2025-01-01T08:10:00.000Z',
    report: {
      overallScore: 60,
      dimensions: { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 },
      summary: '旧版报告总结：基础表达完整，证据不足。',
      strengths: ['旧版亮点一'],
      weaknesses: ['旧版待提升一'],
      suggestions: ['旧版建议一', '旧版建议二'],
      nextPractice: ['请再完整练习一次自我介绍'],
    },
    source: 'mock',
    createdAt: at,
    updatedAt: at,
  };
}

/* ------------------------------ 本地服务主链路 ------------------------------ */

export async function runLocalP0Scenario({ browser, reporter }) {
  const scenario = createScenario({ reporter, title: '模拟面试P0' });
  const errors = [];
  const pageErrors = [];
  let server = null;
  let context = null;
  let context375 = null;
  let dataDirPath = '';

  try {
    await scenario.step('准备隔离服务、虚构数据与旧格式会话（重启后仍可读取）', async () => {
      server = await startIsolatedServer();
      dataDirPath = server.dataDir;
      const baseUrl = server.baseUrl;
      assert.equal(server.health.ok, true);
      assert.equal(server.health.ai && server.health.ai.mode, 'mock', '无 Key 应为 mock 模式');

      await apiOk(baseUrl, 'PUT', '/api/profile', { profile: PROFILE }, '保存经历库');
      const jobA = (await apiOk(baseUrl, 'POST', '/api/jobs', { title: 'AI 产品经理', company: '星河科技', location: '杭州', jdText: JD_A }, '创建岗位A')).job;
      const jobB = (await apiOk(baseUrl, 'POST', '/api/jobs', { title: 'AI 产品经理', company: '云帆科技', location: '上海', jdText: JD_B }, '创建同名岗位B')).job;
      assert.equal(jobA.title, jobB.title, '两个岗位应同名，用于跨岗位同名隔离验证');
      const resumeA = (await apiOk(baseUrl, 'POST', '/api/resumes', { name: '投递版简历', kind: 'master', content: RESUME_A_OLD }, '创建投递版简历')).resume;
      const resumeB = (await apiOk(baseUrl, 'POST', '/api/resumes', { name: '练习版简历', kind: 'tailored', content: RESUME_B }, '创建练习版简历')).resume;
      const appA = (await apiOk(baseUrl, 'POST', '/api/applications', { jobId: jobA.id, stage: 'todo', resumeId: resumeA.id }, '创建投递A')).application;
      await apiOk(baseUrl, 'POST', `/api/applications/${appA.id}/stage`, { stage: 'resume_sent' }, '推进投递A锁定快照');
      const appB = (await apiOk(baseUrl, 'POST', '/api/applications', { jobId: jobB.id, stage: 'todo', resumeId: resumeB.id }, '创建投递B')).application;
      await apiOk(baseUrl, 'POST', `/api/applications/${appB.id}/stage`, { stage: 'resume_sent' }, '推进投递B锁定快照');
      // 更新投递版简历为最新版：投递快照应保持旧内容
      await apiOk(baseUrl, 'PUT', `/api/resumes/${resumeA.id}`, { content: RESUME_A_NEW, note: '更新到最新版' }, '更新投递版简历');

      // 停止服务，写入旧格式会话（无 mode/report.version/status），重启验证兼容读取
      const keepDataDir = server.dataDir;
      const keepPort = server.port;
      await server.stop();
      const legacy = legacyInterview(jobA, resumeA);
      fs.writeFileSync(path.join(keepDataDir, 'interviews.json'), JSON.stringify([legacy], null, 2), 'utf8');
      server = await spawnServer(keepDataDir, keepPort);
      server.dataDir = keepDataDir;
      server.close = async () => {
        await server.stop();
        try { fs.rmSync(keepDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
      };
      const legacyRead = (await apiOk(baseUrl, 'GET', '/api/interviews/itv_legacy_p0', undefined, '读取旧格式会话')).interview;
      assert.equal(legacyRead.mode, undefined, '旧会话无 mode 不应被迁移写入');
      assert.equal(legacyRead.report.version, undefined, '旧报告不应被重算写入');
      assert.equal(legacyRead.questions[0].evaluation.status, undefined, '旧评分不应被迁移写入');
      reporter.log(`  隔离服务：${baseUrl}（数据目录 ${server.dataDir}）`);
    });
    if (scenario.failed) return;

    const baseUrl = server.baseUrl;
    context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
    const page = await context.newPage();
    attachErrorCollectors(page, errors);
    trackPageErrors(page, pageErrors);
    scenario.setPage(page);

    // 通过 API 取得基础实体
    const state0 = await apiOk(baseUrl, 'GET', '/api/state');
    const jobA = state0.jobs.find((j) => j.company === '星河科技');
    const jobB = state0.jobs.find((j) => j.company === '云帆科技');
    const resumeB = state0.resumes.find((r) => r.name === '练习版简历');
    const appA = state0.applications.find((a) => a.jobId === jobA.id);
    const appB = state0.applications.find((a) => a.jobId === jobB.id);

    let origId = '';
    let origQuestionIds = [];
    let retryR1Id = '';
    let retryR2Id = '';
    let practiceP1Id = '';
    let jobBItvId = '';
    let origReport = null;

    const submitAnswer = async (text) => {
      await page.waitForFunction(() => {
        const ta = document.querySelector('[data-testid="interview-answer"]');
        const btn = document.querySelector('[data-testid="interview-submit"]');
        return Boolean(ta && btn && !btn.disabled);
      }, null, { timeout: 15000 });
      const before = await page.locator('[data-testid="interview-log-item"]').count();
      await page.locator('[data-testid="interview-answer"]').fill(text);
      const respPromise = waitResponse(page, 'POST', /^\/api\/interviews\/[^/]+\/answer$/);
      await page.locator('[data-testid="interview-submit"]').click();
      const resp = await waitResponseOk(respPromise, '提交回答');
      const data = await resp.json();
      await page.waitForFunction((n) => document.querySelectorAll('[data-testid="interview-log-item"]').length >= n, before + 1, { timeout: 15000 });
      return data;
    };

    await scenario.step('岗位中心「准备面试」→ 真实模拟锁定投递快照；切换专项训练可选其他简历版本且不改投递', async () => {
      const errStart = errors.length;
      await gotoHash(page, baseUrl, '#/jobs');
      await waitVisible(page, '[data-testid="jobs-view"]', 15000);
      await page.locator(`[data-testid="job-item"][data-id="${jobA.id}"]`).click();
      const prep = page.locator('[data-testid="job-prepare-interview"]');
      await waitVisible(page, '[data-testid="job-prepare-interview"]', 10000);
      const href = await prep.getAttribute('href');
      assert.ok(href.includes(`jobId=${jobA.id}`) && href.includes(`applicationId=${appA.id}`) && href.includes('from=jobs'), `准备面试入口应带 jobId/applicationId/from，实际：${href}`);
      await prep.click();
      await waitVisible(page, '[data-testid="interview-setup"]', 15000);
      assert.equal(await page.locator('[data-testid="interview-job"]').inputValue(), jobA.id, '应预选岗位 A');
      const resumeSel = page.locator('[data-testid="interview-resume"]');
      assert.equal(await resumeSel.isDisabled(), true, '真实模拟应锁定投递快照');
      assert.match(await resumeSel.innerText(), /投递版简历（投递快照）/, '应显示投递快照版本');
      const hint = await page.locator('[data-testid="interview-snapshot-hint"]').innerText();
      assert.ok(hint.includes('投递快照「投递版简历」'), `真实模拟提示应显示投递快照，实际：${hint}`);
      assert.ok((await page.locator('[data-testid="interview-back-from"]').innerText()).includes('返回岗位中心'));
      await assertNoOverflow(page, '准备区-真实模拟-1440');
      await shot(page, 'p0-01-setup-real-1440.png');

      // 切到专项训练：可选其他简历版本
      await page.locator('[data-testid="interview-mode-tab-practice"]').click();
      await waitVisible(page, '[data-testid="interview-practice-hint"]', 5000);
      assert.equal(await resumeSel.isDisabled(), false, '专项训练应可选其他简历版本');
      const optionTexts = await resumeSel.locator('option').allInnerTexts();
      assert.ok(optionTexts.some((t) => t.includes('练习版简历')), '专项训练应能选择练习版简历');
      await page.locator('[data-testid="interview-practice-scope"]').selectOption('single_ability');
      await waitVisible(page, '[data-testid="interview-practice-ability"]', 5000);
      await page.locator('[data-testid="interview-practice-ability"]').fill('经历复盘');
      await page.locator('[data-testid="interview-resume"]').selectOption(resumeB.id);
      await assertNoOverflow(page, '准备区-专项训练-1440');
      await shot(page, 'p0-02-setup-practice-1440.png');
      await page.locator('[data-testid="interview-practice-scope"]').selectOption('full');

      // 切回真实模拟并开始：锁定的投递快照优先
      await page.locator('[data-testid="interview-mode-tab-real"]').click();
      await waitVisible(page, '[data-testid="interview-snapshot-hint"]', 5000);
      await page.locator('[data-testid="interview-duration"]').selectOption('45');
      const startResp = waitResponse(page, 'POST', '/api/interviews');
      await page.locator('[data-testid="interview-start"]').click();
      const startOk = await waitResponseOk(startResp, '开始真实模拟');
      const startData = await startOk.json();
      origId = startData.interview.id;
      assert.equal(startData.interview.mode, 'real');
      assert.equal(startData.interview.snapshotRef.source, 'application');
      assert.equal(startData.interview.sourceApplicationId, appA.id);
      assert.equal(startData.interview.resumeSnapshot.content.items[0].title, '投递版旧项目', '必须锁定投递时旧快照');
      assert.ok(String(startData.interview.questionSetFingerprint || '').startsWith('qf_v1_'));
      await waitVisible(page, '[data-testid="interview-room"]', 15000);
      await waitForText(page, '[data-testid="interview-room"]', /本场使用：投递快照「投递版简历」/);
      assert.ok((await page.locator('[data-testid="interview-mode-badge"]').innerText()).includes('真实模拟'));
      await assertNoOverflow(page, '面试室-真实模拟-1440');
      assertNoNewErrors(errors, errStart, '准备区与真实模拟创建');
    });
    if (scenario.failed) return;

    await scenario.step('作答验收 A/B/C/D/E 与零分：有效性闸门、追问与停止原因、待评价与 0 分保留', async () => {
      const errStart = errors.length;
      // A 你好 → invalid_answer，不给分、不追问
      const a = await submitAnswer('你好');
      assert.equal(a.evaluation.status, 'invalid_answer');
      assert.equal(a.evaluation.score, null);
      assert.equal(a.evaluation.dimensions, null);
      assert.equal(a.followUpDecision.shouldFollowUp, false);
      assert.equal(a.stopReason, 'invalid_answer');
      assert.equal(a.nextQuestion.isFollowUp, false);
      assert.equal(a.interview.followUpCount, 0);
      let lastLog = page.locator('[data-testid="interview-log-item"]').last();
      let logText = await lastLog.innerText();
      assert.ok(logText.includes('未有效作答') && logText.includes('不计分'), `A 作答记录应显示未有效作答不计分，实际：${logText.slice(0, 160)}`);
      assert.equal(await page.locator('[data-testid="interview-followup-badge"]').count(), 0, '无效回答不应产生追问');

      // B 空泛 → 低分 + 引用原话指缺口 + 1 条追问
      const b = await submitAnswer(B_ANSWER);
      assert.equal(b.evaluation.status, 'scored');
      assert.equal(b.evaluation.score, 42);
      assert.equal(b.evaluation.evidence[0].quote, '做了很多优化');
      assert.equal(b.followUpDecision.shouldFollowUp, true);
      assert.equal(b.stopReason, null);
      assert.equal(b.nextQuestion.isFollowUp, true);
      assert.equal(b.interview.followUpCount, 1);
      await waitVisible(page, '[data-testid="interview-followup-badge"]', 5000);
      await waitForText(page, '[data-testid="interview-question"]', /做了很多优化/);
      lastLog = page.locator('[data-testid="interview-log-item"]').last();
      logText = await lastLog.innerText();
      assert.ok(logText.includes('引用原话：「做了很多优化」'), 'B 评价应引用原话');
      assert.ok(logText.includes('42'), 'B 应显示低分 42');
      await assertNoOverflow(page, '面试室-追问-1440');
      await shot(page, 'p0-03-room-followup-1440.png');

      // 追问回答 E（无新信息）→ no_new_info 停止追问
      const noNew = await submitAnswer(E_ANSWER);
      assert.equal(noNew.evaluation.status, 'scored');
      assert.equal(noNew.followUpDecision.shouldFollowUp, false);
      assert.equal(noNew.stopReason, 'no_new_info');
      assert.equal(noNew.followUpDecision.stopReason, 'no_new_info');
      assert.equal(noNew.nextQuestion.isFollowUp, false);
      await page.waitForFunction(() => !document.querySelector('[data-testid="interview-followup-badge"]'), null, { timeout: 5000 });

      // 下一题 generic1 → 追问；追问回答 C（有新信息）→ depth_limit
      const g1 = await submitAnswer(GENERIC_1);
      assert.equal(g1.followUpDecision.shouldFollowUp, true);
      assert.equal(g1.nextQuestion.isFollowUp, true);
      const depth1 = await submitAnswer(C_ANSWER);
      assert.equal(depth1.evaluation.status, 'scored');
      assert.equal(depth1.evaluation.score, 82);
      assert.equal(depth1.followUpDecision.shouldFollowUp, false);
      assert.equal(depth1.stopReason, 'depth_limit');
      assert.equal(depth1.nextQuestion.isFollowUp, false);

      // 下一题 generic2 → 第 3 条追问；追问回答 C → depth_limit；再答 B → total_limit
      const g2 = await submitAnswer(GENERIC_2);
      assert.equal(g2.followUpDecision.shouldFollowUp, true);
      const depth2 = await submitAnswer(C_ANSWER);
      assert.equal(depth2.stopReason, 'depth_limit');
      const total = await submitAnswer(B_ANSWER);
      assert.equal(total.followUpDecision.shouldFollowUp, false);
      assert.equal(total.stopReason, 'total_limit');
      assert.equal(total.interview.followUpCount, 3);

      // D 缺分 → scoring_failed 待评价（不给分、不追问）
      const d = await submitAnswer('我做过一个完整项目，并推动上线。【P0:缺分】');
      assert.equal(d.evaluation.status, 'scoring_failed');
      assert.equal(d.evaluation.score, null);
      assert.equal(d.evaluation.dimensions, null);
      assert.equal(d.evaluation.retryable, true);
      assert.equal(d.stopReason, 'not_scored');
      assert.equal(d.nextQuestion.isFollowUp, false);
      lastLog = page.locator('[data-testid="interview-log-item"]').last();
      logText = await lastLog.innerText();
      assert.ok(logText.includes('已作答，未评分（待评价）'), `D 记录应显示待评价，实际：${logText.slice(0, 160)}`);

      // 有效 0 分保留
      const zero = await submitAnswer('我做过一个完整项目，并推动上线。【P0:零分】');
      assert.equal(zero.evaluation.status, 'scored');
      assert.equal(zero.evaluation.score, 0);
      assert.equal(zero.evaluation.dimensions.content, 0);
      lastLog = page.locator('[data-testid="interview-log-item"]').last();
      logText = await lastLog.innerText();
      assert.ok(/0\s*分/.test(logText), `零分题应显示 0 分，实际：${logText.slice(0, 160)}`);

      // 最后一题 C 有证据回答 → 高分 + 引用具体指标
      const cLast = await submitAnswer(C_ANSWER);
      assert.equal(cLast.evaluation.status, 'scored');
      assert.equal(cLast.evaluation.score, 82);
      assert.ok(cLast.evaluation.evidence.some((e) => e.quote === 'Top1 命中率 58%→76%'));
      assert.equal(cLast.nextQuestion, null, '计划题已全部问完');
      await waitVisible(page, '[data-testid="interview-all-done"]', 10000);
      await assertNoOverflow(page, '面试室-全部作答-1440');
      assertNoNewErrors(errors, errStart, 'A/B/C/D/E 作答');
    });
    if (scenario.failed) return;

    await scenario.step('提交反问并持久化（刷新不丢、不重复），报告展示反问', async () => {
      const errStart = errors.length;
      const askReverse = async (question) => {
        await page.locator('[data-testid="interview-reverse-input"]').fill(question);
        const respPromise = waitResponse(page, 'POST', /^\/api\/interviews\/[^/]+\/reverse$/);
        await page.locator('[data-testid="interview-reverse-submit"]').click();
        const resp = await waitResponseOk(respPromise, '提交反问');
        return resp.json();
      };
      const r1 = await askReverse('团队氛围和汇报关系怎么样？');
      assert.equal(r1.intent, 'team');
      assert.equal(r1.boundary, 'needs_confirmation');
      assert.equal(r1.reverse.items.length, 1);
      assert.equal(r1.reverses.length, 1);
      assert.equal(r1.reverse.items[0].intent, 'team');
      const r2 = await askReverse('我刚才的回答表现怎么样？');
      assert.equal(r2.intent, 'feedback');
      assert.equal(r2.reverse.items.length, 2);
      assert.ok(Array.isArray(r2.citations) && r2.citations.length >= 1, '反馈类反问应引用原回答原句');
      assert.ok(r2.reverse.items[1].citations.length >= 1);
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="interview-reverse-item"]').length === 2, null, { timeout: 10000 });
      await assertNoOverflow(page, '面试室-反问-1440');
      await shot(page, 'p0-04-room-reverse-1440.png');

      // 刷新后反问仍在且不重复
      await gotoHash(page, baseUrl, `#/interview?id=${origId}`);
      await waitVisible(page, '[data-testid="interview-room"]', 15000);
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="interview-reverse-item"]').length === 2, null, { timeout: 10000 });
      const saved = (await apiOk(baseUrl, 'GET', `/api/interviews/${origId}`)).interview;
      assert.equal(saved.reverse.items.length, 2);
      assert.equal(saved.reverse.items[0].question, '团队氛围和汇报关系怎么样？');
      assert.ok(saved.reverse.items[1].citations.length >= 1);
      assertNoNewErrors(errors, errStart, '反问持久化');
    });
    if (scenario.failed) return;

    await scenario.step('结束面试生成报告：完成度与表现分开、岗位要求覆盖单列、证据回查定位高亮、待评价与 0 分', async () => {
      const errStart = errors.length;
      const finishResp = waitResponse(page, 'POST', /^\/api\/interviews\/[^/]+\/finish$/);
      await page.locator('[data-testid="interview-finish"]').click();
      await waitVisible(page, '[data-testid="modal-confirm"]', 10000);
      await page.locator('[data-testid="modal-confirm"]').click();
      await waitResponseOk(finishResp, '结束面试');
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      await waitVisible(page, '[data-testid="report-shell"]', 10000);

      const saved = (await apiOk(baseUrl, 'GET', `/api/interviews/${origId}`)).interview;
      origReport = saved.report;
      origQuestionIds = saved.questions.map((q) => q.id);
      const scoredQs = saved.questions.filter((q) => q.answeredAt && q.evaluation && q.evaluation.status === 'scored');
      assert.equal(saved.questions.filter((q) => q.answeredAt).length, 11, '应已作答 11 题（8 主问题 + 3 追问）');
      assert.equal(scoredQs.length, 9, '9 题有效且已评分');
      assert.equal(saved.questions.filter((q) => q.evaluation && q.evaluation.status === 'invalid_answer').length, 1);
      assert.equal(saved.questions.filter((q) => q.evaluation && q.evaluation.status === 'scoring_failed').length, 1);
      assert.equal(saved.questions.find((q) => q.evaluation && q.evaluation.status === 'invalid_answer').evaluation.score, null);
      const zeroQ = saved.questions.find((q) => q.evaluation && q.evaluation.status === 'scored' && q.evaluation.score === 0);
      assert.ok(zeroQ, '显式 0 分应保留为 scored');
      assert.equal(origReport.version, 'p0-2');
      assert.equal(origReport.legacy, false);
      assert.equal(origReport.completion.answered, 11);
      assert.equal(origReport.completion.scored, 9);
      assert.equal(origReport.completion.invalid, 1);
      assert.equal(origReport.completion.pending, 1);
      assert.equal(origReport.completion.skipped, 0);
      assert.equal(origReport.completion.completionRate, 100);
      const expectedAvg = Math.round(scoredQs.reduce((sum, q) => sum + q.evaluation.score, 0) / scoredQs.length);
      assert.equal(origReport.performance.overallScore, expectedAvg);
      assert.equal(origReport.overallScore, expectedAvg);
      assert.equal(origReport.performance.basis, 'scored_only');
      assert.equal(origReport.performance.scoredCount, 9);
      assert.equal(origReport.performance.excludedCount, 2, '无效 1 + 待评价 1 不计入表现均分');
      assert.ok(Array.isArray(origReport.coverage) && origReport.coverage.length >= 1, '岗位要求覆盖应单列输出');
      assert.equal(origReport.perQuestion.length, 11);
      for (const pq of origReport.perQuestion) {
        for (const ev of pq.evidence || []) {
          const q = saved.questions.find((x) => x.id === pq.questionId);
          assert.equal(q.answer.slice(ev.start, ev.end), ev.quote, `证据定位必须命中原文子串（${pq.questionId}）`);
        }
      }
      const cPerQ = origReport.perQuestion.find((x) => x.questionId === origQuestionIds[10]);
      assert.ok(cPerQ.evidence.some((e) => e.quote === 'Top1 命中率 58%→76%'));
      assert.ok(origReport.coverage.some((c) => (c.evidenceRefs || []).some((r) => r.quote.includes('58%→76%'))));

      // UI：新版报告无旧版提示，完成度/表现分开，覆盖单列
      assert.equal(await page.locator('[data-testid="report-legacy-notice"]').count(), 0, '新报告不应显示旧版评分');
      const completionText = await page.locator('[data-testid="report-completion"]').innerText();
      assert.ok(completionText.includes('完成度') && completionText.includes('11 / 11 题'), `完成度区块异常：${completionText.slice(0, 120)}`);
      assert.ok(completionText.includes('9 题') && completionText.includes('待评价') && completionText.includes('100%'));
      const perfBlock = page.locator('[data-testid="report-performance"]');
      const perfText = await perfBlock.innerText();
      assert.ok(perfText.includes('表现（仅有效且已评分题）'));
      const scoreAttr = await page.locator('[data-testid="report-overall-score"]').getAttribute('data-score');
      assert.equal(Number(scoreAttr), expectedAvg);
      assert.equal(await perfBlock.locator('.report-dim-row').count(), 5, '五维仍为 5 项，覆盖情况不进入五维');
      const coverageText = await page.locator('[data-testid="report-coverage"]').innerText();
      assert.ok(coverageText.includes('岗位要求覆盖（单列，不计入总分）'));
      assert.equal(await page.locator('[data-testid="report-question-item"]').count(), 11);

      // 状态展示：无效、待评价、0 分
      const invalidItem = page.locator('[data-testid="report-question-item"][data-status="invalid_answer"]');
      assert.equal(await invalidItem.count(), 1);
      assert.ok((await invalidItem.innerText()).includes('未有效作答（不计分）'));
      const pendingItem = page.locator('[data-testid="report-question-item"][data-status="scoring_failed"]');
      assert.equal(await pendingItem.count(), 1);
      const pendingText = await pendingItem.innerText();
      assert.ok(pendingText.includes('已作答，未评分（待评价）'));
      await waitVisible(page, '[data-testid="report-rescore-bar"]', 5000);
      assert.equal(await page.locator('[data-testid="report-rescore-bar"] [data-testid="interview-rescore"]').count(), 1, '待评价题应有重评按钮');
      assert.ok((await page.locator('[data-testid="report-rescore-bar"]').innerText()).includes('有 1 题已作答但未评分（待评价）'));
      const zeroItem = page.locator(`[data-testid="report-question-item"][data-question-id="${zeroQ.id}"]`);
      assert.ok((await zeroItem.innerText()).includes('0 分'), '0 分题应显示 0 分');

      // 报告反问列表（2 条，不重复）
      assert.equal(await page.locator('[data-testid="report-slot-reverses"] [data-testid="interview-reverse-item"]').count(), 2);
      await assertNoOverflow(page, '报告-主会话-1440');
      await shot(page, 'p0-05-report-main-1440.png');

      // 点击证据按钮：展开原文并精确高亮原回答子串
      const cItem = page.locator(`[data-testid="report-question-item"][data-question-id="${origQuestionIds[10]}"]`);
      const evBtn = cItem.locator('[data-testid="report-evidence"]', { hasText: 'Top1 命中率 58%→76%' }).first();
      await evBtn.click();
      await page.waitForFunction(() => Boolean(document.querySelector('mark.interview-answer-highlight')), null, { timeout: 8000 });
      const highlight = await page.evaluate(() => {
        const mark = document.querySelector('mark.interview-answer-highlight');
        const item = mark ? mark.closest('[data-testid="interview-log-item"]') : null;
        const details = item ? item.closest('details') : null;
        return {
          text: mark ? mark.textContent : '',
          questionId: item ? item.getAttribute('data-question-id') : '',
          located: item ? item.classList.contains('interview-log-located') : false,
          detailsOpen: details ? details.open : false,
          insideAnswer: Boolean(mark && mark.closest('[data-testid="interview-answer-text"]')),
        };
      });
      assert.equal(highlight.text, 'Top1 命中率 58%→76%', '高亮子串应精确等于证据引用');
      assert.equal(highlight.questionId, origQuestionIds[10]);
      assert.equal(highlight.located, true);
      assert.equal(highlight.detailsOpen, true, '应自动展开回答原文');
      assert.equal(highlight.insideAnswer, true, '高亮应在完整原回答文本内');
      await assertNoOverflow(page, '报告-证据高亮-1440');
      await shot(page, 'p0-06-report-evidence-highlight-1440.png');
      assertNoNewErrors(errors, errStart, '报告与证据回查');
    });
    if (scenario.failed) return;

    await scenario.step('原题复练（independent）：原回答/原评分保留、进步仅对比独立作答', async () => {
      const errStart = errors.length;
      const p1Id = origQuestionIds[1]; // 第 2 题：B 空泛回答 42 分
      const origQ = (await apiOk(baseUrl, 'GET', `/api/interviews/${origId}`)).interview.questions.find((q) => q.id === p1Id);
      const row = page.locator(`.report-practice-row[data-question-id="${p1Id}"]`);
      await waitVisible(page, `.report-practice-row[data-question-id="${p1Id}"]`, 10000);
      await row.locator('[data-testid="attempt-mode-select"]').selectOption('independent');
      await row.locator('[data-testid="attempt-constraint"]').fill('如果研发资源减半');
      const retryRespPromise = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${origId}/retry$`));
      await row.locator('[data-testid="practice-entry"]').click();
      const retryResp = await waitResponseOk(retryRespPromise, '创建独立复练');
      const retryData = await retryResp.json();
      retryR1Id = retryData.interview.id;
      assert.notEqual(retryR1Id, origId);
      assert.equal(retryData.interview.mode, 'practice');
      assert.equal(retryData.interview.retryOf, origId);
      assert.equal(retryData.interview.attemptMode, 'independent');
      assert.equal(retryData.interview.assisted, false);
      assert.equal(retryData.interview.constraint, '如果研发资源减半');
      assert.equal(retryData.interview.questions[0].text, origQ.text, '复练首题必须是原题对象文本');
      assert.equal(retryData.interview.planned.length, 1, '单题复练 planned 仅原题');
      assert.equal(retryData.retryQuestion.answer, origQ.answer);
      assert.deepEqual(retryData.retryQuestion.evaluation, origQ.evaluation);

      await waitVisible(page, '[data-testid="interview-practice-banner"]', 10000);
      await waitVisible(page, '[data-testid="retry-origin"]', 10000);
      const originText = await page.locator('[data-testid="retry-origin"]').innerText();
      assert.ok(originText.includes(origQ.text), '应显示原题');
      assert.ok(originText.includes(origQ.answer), '应显示保留的原回答');
      assert.ok(originText.includes('42 分'), '应显示保留的原评分');
      assert.ok(originText.includes('如果研发资源减半'), '应显示本次约束');
      assert.ok((await page.locator('[data-testid="interview-mode-badge"]').innerText()).includes('专项训练'));
      assert.equal(await page.locator('[data-testid="interview-hint"]').isDisabled(), false, '未作答前可获取提示');
      assert.equal(await page.locator('[data-testid="interview-example"]').isDisabled(), false, '未作答前可查看示范');
      assert.equal(await page.locator('[data-testid="attempt-locked-note"]').count(), 0);

      // 独立作答 C（82 分）
      const r1Ans = await submitAnswer(C_ANSWER);
      assert.equal(r1Ans.evaluation.status, 'scored');
      assert.equal(r1Ans.evaluation.score, 82);
      await waitVisible(page, '[data-testid="interview-all-done"]', 10000);
      assert.equal(await page.locator('[data-testid="interview-hint"]').isDisabled(), true, '作答后提示按钮应禁用');
      assert.equal(await page.locator('[data-testid="interview-example"]').isDisabled(), true, '作答后示范按钮应禁用');
      await waitVisible(page, '[data-testid="attempt-locked-note"]', 5000);
      await assertNoOverflow(page, '复练室-独立作答-1440');
      await shot(page, 'p0-07-practice-room-independent-1440.png');

      // 原会话答案/评分未被覆盖，仅追加 attempts 索引
      const origAfter = (await apiOk(baseUrl, 'GET', `/api/interviews/${origId}`)).interview;
      const origQAfter = origAfter.questions.find((q) => q.id === p1Id);
      assert.equal(origQAfter.answer, origQ.answer);
      assert.deepEqual(origQAfter.evaluation, origQ.evaluation);
      assert.equal(origAfter.attempts.length, 1);
      assert.equal(origAfter.attempts[0].sessionId, retryR1Id);

      // 重新打开复练会话触发 retry-summary：基线 42，独立 82 → +40；无 excluded
      await gotoHash(page, baseUrl, `#/interview?id=${retryR1Id}`);
      await waitVisible(page, '[data-testid="attempt-progress"]', 15000);
      const progressText = await page.locator('[data-testid="attempt-progress"]').innerText();
      assert.ok(progressText.includes('仅对比独立作答'), `进步对比应说明仅对比独立作答，实际：${progressText.slice(0, 160)}`);
      assert.ok(progressText.includes('42 分'), '应显示原题基线 42 分');
      assert.ok(progressText.includes('+40 分'), '独立作答进步应 +40 分');
      assert.equal(await page.locator('[data-testid="attempt-independent-list"] li').count(), 1);
      assert.equal(await page.locator('[data-testid="attempt-excluded"]').count(), 0);
      await assertNoOverflow(page, '复练进步-独立-1440');
      await shot(page, 'p0-08-practice-progress-independent-1440.png');

      // 结束复练会话（计入练习统计）
      const finishRetry = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${retryR1Id}/finish$`));
      await page.locator('[data-testid="interview-finish"]').click();
      await waitVisible(page, '[data-testid="modal-confirm"]', 10000);
      await page.locator('[data-testid="modal-confirm"]').click();
      await waitResponseOk(finishRetry, '结束复练');
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      assert.equal(await page.locator('[data-testid="report-overall-score"]').getAttribute('data-score'), '82');
      assert.ok((await page.locator('[data-testid="interview-mode-badge"]').innerText()).includes('专项训练'));
      assertNoNewErrors(errors, errStart, '独立复练');
    });
    if (scenario.failed) return;

    await scenario.step('原题复练（hinted/after_example）：只升不降、不计入独立进步对比', async () => {
      const errStart = errors.length;
      const p1Id = origQuestionIds[1];
      const origBeforeR2 = (await apiOk(baseUrl, 'GET', `/api/interviews/${origId}`)).interview;
      const p1Before = origBeforeR2.questions.find((q) => q.id === p1Id);
      await gotoHash(page, baseUrl, `#/interview?id=${origId}`);
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      const row = page.locator(`.report-practice-row[data-question-id="${p1Id}"]`);
      await waitVisible(page, `.report-practice-row[data-question-id="${p1Id}"]`, 10000);
      await row.locator('[data-testid="attempt-mode-select"]').selectOption('hinted');
      const retryRespPromise = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${origId}/retry$`));
      await row.locator('[data-testid="practice-entry"]').click();
      const retryResp = await waitResponseOk(retryRespPromise, '创建提示后复练');
      const retryData = await retryResp.json();
      retryR2Id = retryData.interview.id;
      assert.equal(retryData.interview.attemptMode, 'hinted', '报告区选择的复练方式应真实传入 /retry');
      assert.equal(retryData.interview.assisted, true);
      await waitVisible(page, '[data-testid="interview-practice-banner"]', 10000);
      await waitForText(page, '[data-testid="interview-attempt-mode-badge"]', /提示后作答/);

      // 获取提示：hinted
      let respPromise = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${retryR2Id}/hint$`));
      await page.locator('[data-testid="interview-hint"]').click();
      let resp = await waitResponseOk(respPromise, '获取提示');
      let data = await resp.json();
      assert.equal(data.attemptMode, 'hinted');
      await waitForText(page, '[data-testid="interview-attempt-mode-badge"]', /提示后作答/);
      let savedR2 = (await apiOk(baseUrl, 'GET', `/api/interviews/${retryR2Id}`)).interview;
      assert.equal(savedR2.hints.length, 1);
      assert.equal(savedR2.exampleViewedAt, null);
      assert.equal(savedR2.attemptMode, 'hinted');

      // 查看示范：升级 after_example
      respPromise = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${retryR2Id}/example$`));
      await page.locator('[data-testid="interview-example"]').click();
      resp = await waitResponseOk(respPromise, '查看示范');
      data = await resp.json();
      assert.equal(data.attemptMode, 'after_example');
      await waitForText(page, '[data-testid="interview-attempt-mode-badge"]', /看示范后作答/);
      await waitVisible(page, '.practice-example', 5000);

      // 再看提示：只升不降，仍为 after_example
      respPromise = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${retryR2Id}/hint$`));
      await page.locator('[data-testid="interview-hint"]').click();
      resp = await waitResponseOk(respPromise, '再次获取提示');
      data = await resp.json();
      assert.equal(data.attemptMode, 'after_example', '协助等级只升不降');
      await waitForText(page, '[data-testid="interview-attempt-mode-badge"]', /看示范后作答/);
      savedR2 = (await apiOk(baseUrl, 'GET', `/api/interviews/${retryR2Id}`)).interview;
      assert.equal(savedR2.hints.length, 2);
      assert.ok(savedR2.exampleViewedAt && savedR2.example && savedR2.example.text);
      assert.equal(savedR2.attemptMode, 'after_example');

      // 作答 C（82 分）；作答后提示/示范锁定
      const r2Ans = await submitAnswer(C_ANSWER);
      assert.equal(r2Ans.evaluation.score, 82);
      await waitVisible(page, '[data-testid="interview-all-done"]', 10000);
      assert.equal(await page.locator('[data-testid="interview-hint"]').isDisabled(), true);
      assert.equal(await page.locator('[data-testid="interview-example"]').isDisabled(), true);

      // 进度对比：独立列表仍只有 R1（1 条），R2 列入 excluded 且不计入 delta
      await gotoHash(page, baseUrl, `#/interview?id=${retryR2Id}`);
      await waitVisible(page, '[data-testid="attempt-progress"]', 15000);
      const progressText = await page.locator('[data-testid="attempt-progress"]').innerText();
      assert.ok(progressText.includes('仅对比独立作答'));
      assert.ok(progressText.includes('+40 分'), 'delta 仍只来自独立作答（+40）');
      assert.equal(await page.locator('[data-testid="attempt-independent-list"] li').count(), 1, '独立作答列表仍只有 1 条');
      assert.equal(await page.locator('[data-testid="attempt-excluded"]').count(), 1, '提示/看示范后作答应列入不计入对比');
      const excludedText = await page.locator('[data-testid="attempt-excluded"]').innerText();
      assert.ok(excludedText.includes('看示范后作答') && excludedText.includes('不计入'), `excluded 应标注原因，实际：${excludedText.slice(0, 120)}`);
      await assertNoOverflow(page, '复练进步-不计入对比-1440');
      await shot(page, 'p0-09-practice-progress-excluded-1440.png');

      // 原会话仍保留原回答/原评分，attempts 追加到 2
      const origAfter = (await apiOk(baseUrl, 'GET', `/api/interviews/${origId}`)).interview;
      const origQAfter = origAfter.questions.find((q) => q.id === p1Id);
      assert.equal(origQAfter.answer, p1Before.answer, '复练不得覆盖原回答');
      assert.deepEqual(origQAfter.evaluation, p1Before.evaluation, '复练不得覆盖原评分');
      assert.equal(origQAfter.evaluation.score, 42);
      assert.equal(origAfter.attempts.length, 2);
      assertNoNewErrors(errors, errStart, '提示/示范复练');
    });
    if (scenario.failed) return;

    await scenario.step('专项训练页创建：可选其他简历版本，不改投递看板与真实进度', async () => {
      const errStart = errors.length;
      await gotoHash(page, baseUrl, '#/interview');
      await waitVisible(page, '[data-testid="interview-setup"]', 15000);
      await page.locator('[data-testid="interview-job"]').selectOption(jobA.id);
      await waitVisible(page, '[data-testid="interview-snapshot-hint"]', 5000);
      await page.locator('[data-testid="interview-mode-tab-practice"]').click();
      await waitVisible(page, '[data-testid="interview-practice-hint"]', 5000);
      await page.locator('[data-testid="interview-resume"]').selectOption(resumeB.id);
      await page.locator('[data-testid="interview-duration"]').selectOption('15');
      const startResp = waitResponse(page, 'POST', '/api/interviews');
      await page.locator('[data-testid="interview-start"]').click();
      const startOk = await waitResponseOk(startResp, '开始专项训练');
      const startData = await startOk.json();
      practiceP1Id = startData.interview.id;
      assert.equal(startData.interview.mode, 'practice');
      assert.equal(startData.interview.snapshotRef.source, 'resume');
      assert.equal(startData.interview.resumeSnapshot.content.items[0].title, '另一版简历项目');
      assert.equal(startData.interview.sourceApplicationId, null);
      await waitVisible(page, '[data-testid="interview-room"]', 15000);
      await waitForText(page, '[data-testid="interview-room"]', /本场使用：简历版本「练习版简历」/);
      assert.ok((await page.locator('[data-testid="interview-mode-badge"]').innerText()).includes('专项训练'));
      const p1Ans = await submitAnswer(C_ANSWER);
      assert.equal(p1Ans.evaluation.status, 'scored');
      assert.equal(p1Ans.evaluation.score, 82);
      const finishResp = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${practiceP1Id}/finish$`));
      await page.locator('[data-testid="interview-finish"]').click();
      await waitVisible(page, '[data-testid="modal-confirm"]', 10000);
      await page.locator('[data-testid="modal-confirm"]').click();
      await waitResponseOk(finishResp, '结束专项训练');
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      assert.equal(await page.locator('[data-testid="report-overall-score"]').getAttribute('data-score'), '82');

      // 投递看板与投递快照完全未变
      const appAAfter = (await apiOk(baseUrl, 'GET', '/api/state')).applications.find((a) => a.id === appA.id);
      assert.equal(appAAfter.stage, 'resume_sent');
      assert.equal(appAAfter.resumeSnapshot.content.items[0].title, '投递版旧项目');
      assert.equal(appAAfter.resumeSnapshot.resumeId, appA.resumeSnapshot.resumeId);
      await gotoHash(page, baseUrl, '#/applications');
      await waitVisible(page, '[data-testid="applications-view"]', 15000);
      const appCard = page.locator(`[data-testid="app-card"][data-id="${appA.id}"]`);
      await waitVisible(page, `[data-testid="app-card"][data-id="${appA.id}"]`, 10000);
      const cardText = await appCard.innerText();
      assert.ok(cardText.includes('投递版简历') || cardText.includes('投递快照'), `投递卡片应仍显示原快照，实际：${cardText.slice(0, 120)}`);
      assertNoNewErrors(errors, errStart, '专项训练创建');
    });
    if (scenario.failed) return;

    await scenario.step('跨岗位同名隔离：另一同名岗位锁定自己的投递快照与反问分组', async () => {
      const errStart = errors.length;
      await gotoHash(page, baseUrl, '#/jobs');
      await waitVisible(page, '[data-testid="jobs-view"]', 15000);
      await page.locator(`[data-testid="job-item"][data-id="${jobB.id}"]`).click();
      await waitVisible(page, '[data-testid="job-prepare-interview"]', 10000);
      await page.locator('[data-testid="job-prepare-interview"]').click();
      await waitVisible(page, '[data-testid="interview-setup"]', 15000);
      assert.equal(await page.locator('[data-testid="interview-job"]').inputValue(), jobB.id);
      await waitVisible(page, '[data-testid="interview-snapshot-hint"]', 5000);
      assert.ok((await page.locator('[data-testid="interview-snapshot-hint"]').innerText()).includes('投递快照「练习版简历」'));
      const startResp = waitResponse(page, 'POST', '/api/interviews');
      await page.locator('[data-testid="interview-start"]').click();
      const startOk = await waitResponseOk(startResp, '开始同名岗位B模拟');
      const startData = await startOk.json();
      jobBItvId = startData.interview.id;
      assert.equal(startData.interview.jobId, jobB.id);
      assert.equal(startData.interview.snapshotRef.source, 'application');
      assert.equal(startData.interview.sourceApplicationId, appB.id);
      assert.equal(startData.interview.resumeSnapshot.content.items[0].title, '另一版简历项目');
      assert.notEqual(startData.interview.questions[0].sourceJobId, jobA.id, '题目来源岗位应为 B 而非同名岗位 A');
      await waitVisible(page, '[data-testid="interview-room"]', 15000);
      await waitForText(page, '[data-testid="interview-room"]', /本场使用：投递快照「练习版简历」/);
      const ans = await submitAnswer(C_ANSWER);
      assert.equal(ans.evaluation.score, 82);
      await waitVisible(page, '[data-testid="interview-reverse-input"]', 10000);
      await page.locator('[data-testid="interview-reverse-input"]').fill('这个岗位的团队规模有多大？');
      const revRespPromise = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${jobBItvId}/reverse$`));
      await page.locator('[data-testid="interview-reverse-submit"]').click();
      const revResp = await waitResponseOk(revRespPromise, '岗位B提交反问');
      const revData = await revResp.json();
      assert.equal(revData.intent, 'team');
      assert.equal(revData.reverse.items.length, 1);
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="interview-reverse-item"]').length === 1, null, { timeout: 8000 });
      const finishResp = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${jobBItvId}/finish$`));
      await page.locator('[data-testid="interview-finish"]').click();
      await waitVisible(page, '[data-testid="modal-confirm"]', 10000);
      await page.locator('[data-testid="modal-confirm"]').click();
      await waitResponseOk(finishResp, '结束岗位B模拟');
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      const savedB = (await apiOk(baseUrl, 'GET', `/api/interviews/${jobBItvId}`)).interview;
      assert.equal(savedB.jobId, jobB.id);
      assert.equal(savedB.reverse.items.length, 1);
      assert.equal(savedB.questions[0].sourceJobId, jobB.id);
      const savedA = (await apiOk(baseUrl, 'GET', `/api/interviews/${origId}`)).interview;
      assert.equal(savedA.jobId, jobA.id);
      assert.equal(savedA.questions[0].sourceJobId, jobA.id);
      assert.equal(savedA.reverse.items.length, 2, '岗位B反问不应写入岗位A会话');
      assertNoNewErrors(errors, errStart, '跨岗位同名隔离');
    });
    if (scenario.failed) return;

    await scenario.step('历史旧格式会话照常打开并显示“旧版评分”', async () => {
      const errStart = errors.length;
      await gotoHash(page, baseUrl, '#/interview?id=itv_legacy_p0');
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      await waitVisible(page, '[data-testid="report-legacy-notice"]', 10000);
      const notice = await page.locator('[data-testid="report-legacy-notice"]').innerText();
      assert.ok(notice.includes('旧版评分'), `旧报告应显示旧版评分提示，实际：${notice}`);
      assert.ok((await page.locator('[data-testid="report-performance"]').innerText()).includes('旧版评分'));
      const legacyItem = page.locator('[data-testid="report-question-item"]').first();
      assert.ok((await legacyItem.innerText()).includes('旧版评分'));
      assert.equal(await page.locator('[data-testid="report-overall-score"]').getAttribute('data-score'), '60');
      await assertNoOverflow(page, '旧版报告-1440');
      await shot(page, 'p0-10-legacy-report-1440.png');
      // 读取不写盘：仍保持旧格式
      const legacyRead = (await apiOk(baseUrl, 'GET', '/api/interviews/itv_legacy_p0')).interview;
      assert.equal(legacyRead.mode, undefined);
      assert.equal(legacyRead.report.version, undefined);
      assert.equal(legacyRead.questions[0].evaluation.status, undefined);
      assertNoNewErrors(errors, errStart, '旧格式会话');
    });
    if (scenario.failed) return;

    await scenario.step('复盘页按岗位聚合查看反问；分析/仪表盘真实与练习统计隔离', async () => {
      const errStart = errors.length;
      await gotoHash(page, baseUrl, '#/review');
      await waitVisible(page, '[data-testid="review-view"]', 15000);
      await waitVisible(page, '[data-testid="review-reverse-section"]', 10000);
      const groups = page.locator('[data-testid="review-reverse-group"]');
      assert.equal(await groups.count(), 2, '应按岗位聚合为 2 组（同名岗位按 jobId 分开）');
      const groupA = page.locator(`[data-testid="review-reverse-group"][data-job-id="${jobA.id}"]`);
      const groupB = page.locator(`[data-testid="review-reverse-group"][data-job-id="${jobB.id}"]`);
      assert.equal(await groupA.locator('[data-testid="review-reverse-item"]').count(), 2);
      assert.equal(await groupB.locator('[data-testid="review-reverse-item"]').count(), 1);
      const groupAText = await groupA.innerText();
      assert.ok(groupAText.includes('星河科技') && groupAText.includes('团队氛围和汇报关系怎么样？') && groupAText.includes('我刚才的回答表现怎么样？'));
      const groupBText = await groupB.innerText();
      assert.ok(groupBText.includes('云帆科技') && groupBText.includes('这个岗位的团队规模有多大？'));
      await assertNoOverflow(page, '复盘-反问聚合-1440');
      await shot(page, 'p0-11-review-reverse-1440.png');

      // 求职分析：真实与练习分离
      const analytics = await apiOk(baseUrl, 'GET', '/api/analytics');
      assert.equal(analytics.interview.practice.count, 2, '已完成练习：独立复练 R1 + 专项训练 P1（R2 未结束）');
      assert.equal(analytics.interview.practice.scoredCount, 2);
      assert.equal(analytics.interview.practice.avgScore, 82);
      assert.equal(analytics.interview.count, 3, '真实模拟：旧会话 + 主会话 + 同名岗位B（练习不计入）');
      await gotoHash(page, baseUrl, '#/analytics');
      await waitVisible(page, '[data-testid="analytics-view"]', 15000);
      await waitVisible(page, '[data-testid="analytics-interview"]', 15000);
      await waitVisible(page, '[data-testid="analytics-practice"]', 10000);
      const interviewCardText = await page.locator('[data-testid="analytics-interview"]').innerText();
      assert.ok(interviewCardText.includes(`已完成 ${analytics.interview.count} 次模拟面试`), `分析页真实模拟场次应为 ${analytics.interview.count}，实际：${interviewCardText.slice(0, 200)}`);
      const practiceNote = await page.locator('[data-testid="analytics-practice"]').innerText();
      assert.ok(practiceNote.includes('专项训练 2 次') && practiceNote.includes('平均 82 分'), `练习统计应单独展示，实际：${practiceNote}`);
      assert.ok(practiceNote.includes('不计入真实模拟面试能力'));
      await assertNoOverflow(page, '分析-练习隔离-1440');
      await shot(page, 'p0-12-analytics-practice-1440.png');

      // 仪表盘：练习单独展示，不抬高真实进度
      await gotoHash(page, baseUrl, '#/dashboard');
      await waitVisible(page, '[data-testid="dashboard-view"]', 15000);
      await waitVisible(page, '[data-testid="stat-practice"]', 10000);
      const dashText = await page.locator('[data-testid="dashboard-view"]').innerText();
      assert.ok(dashText.includes('完成 3 次模拟面试'), `仪表盘真实模拟应为 3 次，实际片段：${dashText.slice(0, 300)}`);
      assert.equal(await page.locator('[data-testid="stat-practice"]').innerText(), '3', '专项练习总数应含进行中与已完成练习会话');
      const practiceStat = await page.locator('[data-testid="stat-practice"]').evaluate((el) => (el.closest('.stat-card') ? el.closest('.stat-card').innerText : ''));
      assert.ok(practiceStat.includes('专项练习') && practiceStat.includes('已完成 2 次') && practiceStat.includes('不计入真实进度'), `专项练习统计卡异常：${practiceStat}`);
      await assertNoOverflow(page, '仪表盘-练习隔离-1440');
      await shot(page, 'p0-13-dashboard-practice-1440.png');
      assertNoNewErrors(errors, errStart, '复盘与分析隔离');
    });
    if (scenario.failed) return;

    await scenario.step('375×812 窄屏逐页无横向溢出、无 pageerror', async () => {
      const errStart = errors.length;
      context375 = await browser.newContext({ viewport: { width: 375, height: 812 }, locale: 'zh-CN' });
      const page375 = await context375.newPage();
      attachErrorCollectors(page375, errors);
      trackPageErrors(page375, pageErrors);
      const views = [
        ['#/interview', '[data-testid="interview-setup"]', 'p0-20-setup-real-375.png'],
        [`#/interview?id=${origId}`, '[data-testid="interview-report"]', 'p0-21-report-main-375.png'],
        [`#/interview?id=${retryR2Id}`, '[data-testid="attempt-progress"]', 'p0-22-practice-room-375.png'],
        ['#/interview?id=itv_legacy_p0', '[data-testid="report-legacy-notice"]', 'p0-23-legacy-report-375.png'],
        ['#/review', '[data-testid="review-reverse-section"]', 'p0-24-review-reverse-375.png'],
        ['#/analytics', '[data-testid="analytics-practice"]', 'p0-25-analytics-practice-375.png'],
        ['#/dashboard', '[data-testid="stat-practice"]', 'p0-26-dashboard-practice-375.png'],
      ];
      for (const [hash, selector, file] of views) {
        await gotoHash(page375, baseUrl, hash);
        await waitVisible(page375, selector, 15000);
        await assertNoOverflow(page375, `${hash}-375`);
        await shot(page375, file);
      }
      assertNoNewErrors(errors, errStart, '375 窄屏');
    });
    if (scenario.failed) return;

    await scenario.step('主链路全程 pageerror === 0、console 无报错', async () => {
      assert.deepEqual(pageErrors, [], `存在 pageerror：${pageErrors.join(' | ')}`);
      assert.deepEqual(errors, [], `存在 console/page 错误：${errors.join(' | ')}`);
      reporter.log('  主链路 pageerror=0，console.error=0');
    });
  } catch (err) {
    reporter.log(`[模拟面试P0] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[模拟面试P0] 未预期异常', err);
  } finally {
    try { if (context375) await context375.close(); } catch { /* ignore */ }
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (server && typeof server.close === 'function') await server.close(); } catch { /* ignore */ }
    if (dataDirPath) {
      try { fs.rmSync(dataDirPath, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}

/* ------------------------------ live 桩：D 重评恢复 ------------------------------ */

export async function runLiveRescoreScenario({ browser, reporter }) {
  const scenario = createScenario({ reporter, title: 'P0重评恢复' });
  const errors = [];
  const pageErrors = [];
  let app = null;
  let dataDir = '';
  let context = null;

  try {
    await scenario.step('live 桩：缺分 → scoring_failed 待评价 → 点击重评恢复为已评分', async () => {
      const errStart = errors.length;
      let evalCount = 0;
      const fetchImpl = async (url, options) => {
        const body = JSON.parse(options.body || '{}');
        const user = String((body.messages || []).map((m) => m.content).join('\n'));
        let content = '{}';
        if (user.includes('道主问题')) {
          content = JSON.stringify({
            questions: [
              { text: '请讲一个你主导的 AI 产品项目。', kind: 'technical' },
              { text: '请再举一个例子。', kind: 'behavior' },
            ],
          });
        } else if (user.includes('评分与点评要求（两段式）')) {
          evalCount += 1;
          if (evalCount === 1) {
            content = JSON.stringify({
              evaluation: {
                dimensions: { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 },
                feedback: '缺分响应（待重评）',
              },
              followUp: null,
            });
          } else {
            content = JSON.stringify({
              validity: { status: 'valid', reason: 'valid' },
              evaluation: {
                score: 88,
                dimensions: { content: 90, structure: 86, evidence: 88, depth: 84, clarity: 92 },
                feedback: '重评成功：回答引用了「AI 产品项目」并给出量化结果。',
                strengths: ['有证据'],
                improvements: ['补口径'],
                improvedAnswer: '保持。',
                evidence: [{ quote: 'AI 产品项目' }],
                coverage: [{ requirement: '指标验证', status: 'covered', quote: 'AI 产品项目' }],
              },
              followUp: null,
            });
          }
        } else if (user.includes('已作答题目与状态')) {
          content = JSON.stringify({ report: { summary: 'AI 文字总结。', strengths: ['AI 亮点'], weaknesses: ['AI 待提升'], suggestions: ['建议一', '建议二'], nextPractice: [] } });
        } else if (user.includes('计划题单（planned）')) {
          content = JSON.stringify({ question: null });
        }
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };
      dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-p0-live-'));
      app = await createApp({
        dataDir,
        env: { JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: 'local-test-key' },
        fetchImpl,
      });
      await new Promise((resolve, reject) => {
        app.server.once('error', reject);
        app.server.listen(0, '127.0.0.1', resolve);
      });
      const baseUrl = `http://127.0.0.1:${app.server.address().port}`;
      context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
      const page = await context.newPage();
      attachErrorCollectors(page, errors);
      trackPageErrors(page, pageErrors);
      scenario.setPage(page);

      await gotoHash(page, baseUrl, '#/interview');
      await waitVisible(page, '[data-testid="interview-setup"]', 15000);
      const startResp = waitResponse(page, 'POST', '/api/interviews');
      await page.locator('[data-testid="interview-start"]').click();
      const startOk = await waitResponseOk(startResp, '开始 live 模拟');
      const startData = await startOk.json();
      const itvId = startData.interview.id;
      assert.equal(startData.interview.source, 'model');
      await waitVisible(page, '[data-testid="interview-room"]', 15000);
      await page.locator('[data-testid="interview-answer"]').fill('我负责过一个真实的 AI 产品项目，并用量化指标验证了效果。');
      const ansResp = waitResponse(page, 'POST', /^\/api\/interviews\/[^/]+\/answer$/);
      await page.locator('[data-testid="interview-submit"]').click();
      await waitResponseOk(ansResp, '提交回答（缺分）');
      await waitVisible(page, '[data-testid="interview-finish"]', 10000);
      const finishResp = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${itvId}/finish$`));
      await page.locator('[data-testid="interview-finish"]').click();
      await waitVisible(page, '[data-testid="modal-confirm"]', 10000);
      await page.locator('[data-testid="modal-confirm"]').click();
      await waitResponseOk(finishResp, '结束（含待评价）');
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      await waitVisible(page, '[data-testid="report-rescore-bar"]', 10000);
      const pendingItem = page.locator('[data-testid="report-question-item"][data-status="scoring_failed"]');
      assert.equal(await pendingItem.count(), 1);
      assert.ok((await pendingItem.innerText()).includes('已作答，未评分（待评价）'));
      assert.ok((await page.locator('[data-testid="report-performance"]').innerText()).includes('暂无已评分题目，表现分留空'));
      await assertNoOverflow(page, 'live-待评价-1440');
      await shot(page, 'p0-14a-live-scoring-failed-1440.png');

      // 点击重评恢复
      const rescoreRespPromise = waitResponse(page, 'POST', new RegExp(`^/api/interviews/${itvId}/questions/[^/]+/rescore$`));
      await page.locator('[data-testid="interview-rescore"]').first().click();
      await waitResponseOk(rescoreRespPromise, '点击重评');
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="report-overall-score"]');
        return el && el.getAttribute('data-score') === '88';
      }, null, { timeout: 15000 });
      assert.equal(await page.locator('[data-testid="report-question-item"][data-status="scored"]').count(), 1);
      assert.equal(await page.locator('[data-testid="interview-rescore"]').count(), 0, '重评成功后待评价按钮消失');
      const reportText = await page.locator('[data-testid="interview-report"]').innerText();
      assert.ok(reportText.includes('重评成功'));
      assert.ok(reportText.includes('88'));
      await assertNoOverflow(page, 'live-重评恢复-1440');
      await shot(page, 'p0-14-live-rescore-recovered-1440.png');
      assertNoNewErrors(errors, errStart, 'live 重评');
      assert.deepEqual(pageErrors, [], `live 重评存在 pageerror：${pageErrors.join(' | ')}`);
    });
  } catch (err) {
    reporter.log(`[P0重评恢复] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[P0重评恢复] 未预期异常', err);
  } finally {
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (app && app.server) await new Promise((resolve) => app.server.close(() => resolve())); } catch { /* ignore */ }
    try { if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/* ------------------------------ 演示站 demo 模式一致性 ------------------------------ */

function startStaticServer(docsDir) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch { res.statusCode = 400; res.end('Bad Request'); return; }
    requests.push(pathname);
    let rel = pathname.replace(/^\/+/, '');
    if (!rel) rel = 'index.html';
    const file = path.resolve(docsDir, rel);
    if (file !== docsDir && !file.startsWith(docsDir + path.sep)) { res.statusCode = 403; res.end('Forbidden'); return; }
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('Not Found'); return; }
      res.statusCode = 200;
      res.setHeader('Content-Type', MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(stat.size));
      fs.createReadStream(file).pipe(res);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}`, requests, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}

export async function runDemoP0Scenario({ browser, reporter, root }) {
  const scenario = createScenario({ reporter, title: '演示站P0' });
  const errors = [];
  const pageErrors = [];
  let staticServer = null;
  let context = null;
  try {
    await scenario.step('演示站：旧格式会话显示“旧版评分”；新流程 A/B/C、反问、报告、复练与统计分离', async () => {
      const errStart = errors.length;
      const docsDir = path.join(root, 'docs');
      staticServer = await startStaticServer(docsDir);
      const baseUrl = staticServer.baseUrl;
      context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
      const page = await context.newPage();
      attachErrorCollectors(page, errors);
      trackPageErrors(page, pageErrors);
      scenario.setPage(page);

      await gotoHash(page, baseUrl, '#/interview');
      await waitVisible(page, '[data-testid="interview-setup"]', 15000);
      await waitVisible(page, '[data-testid="interview-history"]', 10000);
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="interview-history-item"]').length >= 2, null, { timeout: 10000 });

      // 旧格式会话：旧版评分
      await page.locator('[data-action="open-session"][data-id="itv_sim_1"]').click();
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      await waitVisible(page, '[data-testid="report-legacy-notice"]', 10000);
      assert.ok((await page.locator('[data-testid="report-legacy-notice"]').innerText()).includes('旧版评分'));
      await assertNoOverflow(page, 'demo-旧版报告-1440');
      await shot(page, 'p0-15-demo-legacy-1440.png');

      // 新建演示会话：B → 追问 → E（无新信息停止）→ C；提交反问；结束报告
      await page.locator('[data-action="back-setup"]').click();
      await waitVisible(page, '[data-testid="interview-setup"]', 10000);
      await page.locator('[data-testid="interview-job"]').selectOption('job_ai_pm');
      await waitVisible(page, '[data-testid="interview-snapshot-hint"]', 5000);
      await page.locator('[data-testid="interview-duration"]').selectOption('15');
      await page.locator('[data-testid="interview-start"]').click();
      await waitVisible(page, '[data-testid="interview-room"]', 15000);
      const demoHash = await page.evaluate(() => location.hash);
      const demoId = new URLSearchParams(demoHash.split('?')[1] || '').get('id');
      assert.ok(demoId, '演示模式应生成会话 id');
      const demoAnswer = async (text) => {
        await page.waitForFunction(() => {
          const ta = document.querySelector('[data-testid="interview-answer"]');
          const btn = document.querySelector('[data-testid="interview-submit"]');
          return Boolean(ta && btn && !btn.disabled);
        }, null, { timeout: 15000 });
        const before = await page.locator('[data-testid="interview-log-item"]').count();
        await page.locator('[data-testid="interview-answer"]').fill(text);
        await page.locator('[data-testid="interview-submit"]').click();
        await page.waitForFunction((n) => document.querySelectorAll('[data-testid="interview-log-item"]').length >= n, before + 1, { timeout: 15000 });
        await page.waitForTimeout(80);
      };
      await demoAnswer(B_ANSWER);
      await waitVisible(page, '[data-testid="interview-followup-badge"]', 5000);
      await waitForText(page, '[data-testid="interview-question"]', /做了很多优化/);
      await demoAnswer(E_ANSWER);
      await page.waitForFunction(() => !document.querySelector('[data-testid="interview-followup-badge"]'), null, { timeout: 5000 });
      await demoAnswer(C_ANSWER);
      // 反问（demo 持久化）
      await page.locator('[data-testid="interview-reverse-input"]').fill('团队氛围和汇报关系怎么样？');
      await page.locator('[data-testid="interview-reverse-submit"]').click();
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="interview-reverse-item"]').length === 1, null, { timeout: 8000 });
      // 结束生成报告
      await page.locator('[data-testid="interview-finish"]').click();
      await waitVisible(page, '[data-testid="modal-confirm"]', 10000);
      await page.locator('[data-testid="modal-confirm"]').click();
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      await waitVisible(page, '[data-testid="report-completion"]', 10000);
      await waitVisible(page, '[data-testid="report-performance"]', 10000);
      await waitVisible(page, '[data-testid="report-coverage"]', 10000);
      assert.equal(await page.locator('[data-testid="report-legacy-notice"]').count(), 0, '演示新报告应为新版');
      assert.equal(await page.locator('[data-testid="report-question-item"]').count(), 3);
      const perfText = await page.locator('[data-testid="report-performance"]').innerText();
      assert.ok(perfText.includes('表现（仅有效且已评分题）'));
      assert.ok((await page.locator('[data-testid="report-coverage"]').innerText()).includes('岗位要求覆盖（单列，不计入总分）'));
      // 证据回查高亮
      const evBtn = page.locator('[data-testid="report-evidence"]', { hasText: 'Top1 命中率 58%→76%' }).first();
      await evBtn.click();
      await page.waitForFunction(() => Boolean(document.querySelector('mark.interview-answer-highlight')), null, { timeout: 8000 });
      assert.equal(await page.evaluate(() => document.querySelector('mark.interview-answer-highlight')?.textContent || ''), 'Top1 命中率 58%→76%');
      // 报告含反问 1 条
      assert.equal(await page.locator('[data-testid="report-slot-reverses"] [data-testid="interview-reverse-item"]').count(), 1);
      await assertNoOverflow(page, 'demo-报告-1440');
      await shot(page, 'p0-16-demo-report-1440.png');

      // 复练：提示 → 示范只升不降；作答后进入 progress（excluded 1）
      const row = page.locator('.report-practice-row').first();
      await row.locator('[data-testid="attempt-mode-select"]').selectOption('independent');
      await row.locator('[data-testid="practice-entry"]').click();
      await waitVisible(page, '[data-testid="interview-practice-banner"]', 10000);
      const retryHash = await page.evaluate(() => location.hash);
      const retryId = new URLSearchParams(retryHash.split('?')[1] || '').get('id');
      assert.ok(retryId && retryId !== demoId);
      await waitVisible(page, '[data-testid="retry-origin"]', 10000);
      await page.locator('[data-testid="interview-hint"]').click();
      await waitForText(page, '[data-testid="interview-attempt-mode-badge"]', /提示后作答/);
      await page.locator('[data-testid="interview-example"]').click();
      await waitForText(page, '[data-testid="interview-attempt-mode-badge"]', /看示范后作答/);
      await page.locator('[data-testid="interview-hint"]').click();
      await page.waitForTimeout(150);
      assert.match(await page.locator('[data-testid="interview-attempt-mode-badge"]').innerText(), /看示范后作答/);
      await demoAnswer(C_ANSWER);
      await waitVisible(page, '[data-testid="interview-all-done"]', 10000);
      assert.equal(await page.locator('[data-testid="interview-hint"]').isDisabled(), true);
      assert.equal(await page.locator('[data-testid="interview-example"]').isDisabled(), true);
      await gotoHash(page, baseUrl, `#/interview?id=${retryId}`);
      await waitVisible(page, '[data-testid="attempt-progress"]', 15000);
      assert.equal(await page.locator('[data-testid="attempt-excluded"]').count(), 1);
      assert.ok((await page.locator('[data-testid="attempt-progress"]').innerText()).includes('仅对比独立作答'));
      await assertNoOverflow(page, 'demo-复练-1440');
      await shot(page, 'p0-17-demo-practice-1440.png');

      // 结束复练 → 统计分离（analytics practice 1 次，真实模拟次数不变）
      await page.locator('[data-testid="interview-finish"]').click();
      await waitVisible(page, '[data-testid="modal-confirm"]', 10000);
      await page.locator('[data-testid="modal-confirm"]').click();
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      await gotoHash(page, baseUrl, `#/interview?id=${demoId}`);
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      assert.equal(await page.locator('[data-testid="report-slot-reverses"] [data-testid="interview-reverse-item"]').count(), 1, '刷新后反问仍持久化且不重复');
      await gotoHash(page, baseUrl, '#/analytics');
      await waitVisible(page, '[data-testid="analytics-view"]', 15000);
      await waitVisible(page, '[data-testid="analytics-interview"]', 15000);
      await waitVisible(page, '[data-testid="analytics-practice"]', 10000);
      const practiceNote = await page.locator('[data-testid="analytics-practice"]').innerText();
      assert.ok(practiceNote.includes('专项训练 1 次') && practiceNote.includes('不计入真实模拟面试能力'), `demo 练习统计应单独展示，实际：${practiceNote}`);
      await gotoHash(page, baseUrl, '#/dashboard');
      await waitVisible(page, '[data-testid="dashboard-view"]', 15000);
      await waitVisible(page, '[data-testid="stat-practice"]', 10000);
      assert.equal(await page.locator('[data-testid="stat-practice"]').innerText(), '1');
      const practiceStat = await page.locator('[data-testid="stat-practice"]').evaluate((el) => (el.closest('.stat-card') ? el.closest('.stat-card').innerText : ''));
      assert.ok(practiceStat.includes('专项练习') && practiceStat.includes('已完成 1 次'), `demo 仪表盘专项练习卡异常：${practiceStat}`);
      assertNoNewErrors(errors, errStart, '演示站 P0');
      assert.deepEqual(pageErrors, [], `演示站存在 pageerror：${pageErrors.join(' | ')}`);
      const apiRequests = staticServer.requests.filter((p) => p.startsWith('/api/'));
      assert.deepEqual(apiRequests, [], '演示站不应发出 /api 请求');
    });
  } catch (err) {
    reporter.log(`[演示站P0] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[演示站P0] 未预期异常', err);
  } finally {
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (staticServer) await staticServer.close(); } catch { /* ignore */ }
  }
}

export async function runInterviewP0Scenario({ browser, reporter, root = ROOT }) {
  await runLocalP0Scenario({ browser, reporter });
  reporter.log('');
  await runLiveRescoreScenario({ browser, reporter });
  reporter.log('');
  await runDemoP0Scenario({ browser, reporter, root });
}

async function main() {
  const reporter = createReporter();
  console.log('JobFlow 模拟面试 P0 端到端验收（W5）\n');
  let browser = null;
  let browserInfo = '';
  try {
    const launched = await launchBrowser();
    browser = launched.browser;
    browserInfo = launched.info;
    reporter.log(`浏览器：${browserInfo}\n`);
    await runInterviewP0Scenario({ browser, reporter, root: ROOT });
  } catch (err) {
    reporter.fail('[P0 E2E 启动/调度]', err);
  } finally {
    try { if (browser) await browser.close(); } catch { /* ignore */ }
  }
  console.log('\n—— 测试总结 ——');
  console.log(`浏览器：${browserInfo || '未启动'}`);
  console.log(`通过 ${reporter.passed} 步，失败 ${reporter.failed} 步，跳过 ${reporter.skipped} 步`);
  if (reporter.failed > 0) {
    console.log(`失败截图目录：${reporter.shotDir}`);
    for (const r of reporter.results) {
      if (!r.ok) console.log(`  - ${r.name}: ${r.message}`);
    }
  }
  reporter.cleanupShots();
  process.exit(reporter.failed > 0 ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('P0 E2E 运行器异常：', err);
    process.exit(1);
  });
}

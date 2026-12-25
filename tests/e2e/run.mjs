#!/usr/bin/env node
// JobFlow 浏览器端到端测试（本地服务器流程 + 演示站流程）
// 使用 playwright-core + 本机 Chrome（无头模式），全程临时数据目录 + mock AI，不调用真实付费模型。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  attachErrorCollectors,
  assertNoNewErrors,
  buildResumeDocx,
  countOf,
  createReporter,
  createScenario,
  getFreePort,
  inspectPdf,
  makeSolidPng,
  listExpectedResourceErrors,
  launchBrowser,
  takeExpectedResourceErrors,
  TINY_PNG_BASE64,
  waitForText,
  waitResponse,
  waitResponseOk,
  waitVisible,
} from './lib.mjs';
import { runDemoScenario } from './demo.mjs';
import { runEnglishDemoScenario } from './en-demo.mjs';
import { runJobResumeScenario } from './job-resumes.mjs';
import { runRepairScenario } from './repair-b.mjs';
import { buildChinesePdf } from '../unit/pdf-fixture.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function selectTextInElement(page, selector, phrase, occurrence = 0) {
  return page.evaluate(({ selector, phrase, occurrence }) => {
    const root = document.querySelector(selector);
    if (!root) return { ok: false, reason: 'no root' };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let full = '';
    let node = walker.nextNode();
    while (node) {
      nodes.push({ node, start: full.length, end: full.length + (node.nodeValue || '').length });
      full += node.nodeValue || '';
      node = walker.nextNode();
    }
    let from = 0;
    let hit = -1;
    for (let i = 0; i <= occurrence; i += 1) {
      hit = full.indexOf(phrase, from);
      if (hit < 0) break;
      from = hit + 1;
    }
    if (hit < 0) return { ok: false, reason: 'phrase not found', full };
    const end = hit + phrase.length;
    const locateStart = (offset) => {
      for (let i = 0; i < nodes.length; i += 1) {
        const item = nodes[i];
        if (offset >= item.start && offset < item.end) return { node: item.node, offset: offset - item.start };
        if (offset === item.end && i + 1 < nodes.length && nodes[i + 1].start === offset) return { node: nodes[i + 1].node, offset: 0 };
        if (offset === item.end && i === nodes.length - 1) return { node: item.node, offset: offset - item.start };
      }
      const last = nodes[nodes.length - 1];
      return { node: last.node, offset: (last.node.nodeValue || '').length };
    };
    const locateEnd = (offset) => {
      for (let i = nodes.length - 1; i >= 0; i -= 1) {
        const item = nodes[i];
        if (offset > item.start && offset <= item.end) return { node: item.node, offset: offset - item.start };
        if (offset === item.start && i > 0 && nodes[i - 1].end === offset) return { node: nodes[i - 1].node, offset: offset - nodes[i - 1].start };
        if (offset === item.start && i === 0) return { node: item.node, offset: 0 };
      }
      const first = nodes[0];
      return { node: first.node, offset: 0 };
    };
    const startPos = locateStart(hit);
    const endPos = locateEnd(end);
    try {
      const range = document.createRange();
      range.setStart(startPos.node, startPos.offset);
      range.setEnd(endPos.node, endPos.offset);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      if (root.isContentEditable) {
        try { root.focus({ preventScroll: true }); } catch { /* ignore */ }
        sel.removeAllRanges();
        sel.addRange(range);
      }
      document.dispatchEvent(new Event('selectionchange'));
      return { ok: true, selected: range.toString(), full };
    } catch (err) {
      return { ok: false, reason: String(err && err.message ? err.message : err), full };
    }
  }, { selector, phrase, occurrence });
}

const LOCAL_JD = [
  '岗位：AI 产品经理',
  '公司：示例未来科技有限公司',
  '工作地点：杭州',
  '薪资：20k-35k',
  '岗位职责：',
  '1. 负责 AI 产品需求分析与 PRD 撰写；',
  '2. 推动大模型能力落地并设计 Prompt 与评测指标；',
  '3. 结合数据分析与用户研究迭代产品。',
  '任职要求：',
  '1. 本科及以上学历，2 年以上产品经验；',
  '2. 熟悉 Prompt 工程、数据分析与用户研究；',
  '3. 有 AI 工具类产品经验优先。',
].join('\n');

const LOCAL_RESUME_TEXT = [
  '测试用户',
  '求职方向：AI 产品经理',
  '所在城市：杭州',
  '邮箱：test@example.com',
  '个人简介：2 年产品经验，熟悉需求分析、数据分析与 Prompt 工程。',
  '专业技能：需求分析，数据分析，Prompt 工程，用户研究',
  '教育背景',
  '江州大学 信息管理与信息系统 本科 2018-09 - 2022-06',
  '- 主修数据库原理与统计学，GPA 3.7/4.0，连续 3 学期获校级一等奖学金',
  '工作经历',
  '星河示例科技有限公司 产品经理实习生 2022-07 - 2023-01',
  '- 负责智能错题本需求调研与 PRD 撰写，访谈 18 位用户与 6 位教师',
  '- 推动错题解析接入大模型，人工录入耗时从 3 分钟降到 20 秒，使用率提升 42%',
  '项目经历',
  '小满模拟面试助手 项目负责人 2023-09 - 2023-12',
  '- 设计 6 类面试题型与五维评分报告，邀请 15 位同学试用，报告生成成功率达到 96%',
].join('\n');

const LOCAL_UPLOAD_RESUME_TEXT = [
  '上传测试用户',
  '求职方向：AI 产品经理',
  '所在城市：杭州',
  '邮箱：upload-test@example.com',
  '个人简介：3 年产品经验，熟悉需求分析、数据分析与 Prompt 工程。',
  '专业技能：需求分析，数据分析，Prompt 工程，用户研究',
  '教育背景',
  '江州大学 信息管理与信息系统 本科 2018-09 - 2022-06',
  '- 主修数据库原理与统计学，GPA 3.7/4.0',
  '工作经历',
  '星河示例科技有限公司 AI 产品经理 2022-07 - 至今',
  '- 负责 AI 产品需求分析与 PRD 撰写，推动大模型能力落地',
].join('\n');

const LOCAL_TRANSCRIPT = [
  '问：请先做一个简短的自我介绍，并说明为什么想做 AI 产品经理。',
  '答：面试官您好，我是测试用户，有 2 年产品经验。我在星河示例科技负责智能错题本，推动错题解析接入大模型，把录入耗时从 3 分钟降到 20 秒，功能使用率提升 42%。',
  '问：请讲一个你主导的需求从调研到上线的完整案例，你具体做了什么？',
  '答：我先访谈 18 位用户和 6 位教师，梳理 4 类高频场景并输出 PRD，再推动大模型解析上线，最后通过每周 12 项指标的数据看板跟踪效果。',
  '问：如果 AI 回答质量不稳定，你会怎么设计评测和迭代机制？',
  '答：我会先抽样统计错误类型，再建立覆盖高频题型的评测集，让老师按准确性、完整性和可读性打分，线上再看采纳率和追问率，每周复盘并沉淀 bad case。',
].join('\n');

async function openPastePanel(page) {
  const panel = page.locator('#paste-panel');
  if (!(await panel.isVisible().catch(() => false))) {
    await page.locator('[data-testid="toggle-paste-import"]').click();
  }
  await waitVisible(page, '#paste-panel', 5000);
}

async function openLayoutPanel(page) {
  const panel = page.locator('#layout-panel');
  if (!(await panel.isVisible().catch(() => false))) {
    await page.locator('[data-testid="toggle-layout-panel"]').click();
  }
  await waitVisible(page, '#layout-panel', 5000);
}

async function openProfileTab(page, tab = 'basic') {
  await ensureSplitOpen(page);
  const btn = page.locator(`.resume-inline-editor-pane [data-action="profile-tab"][data-tab="${tab}"]`);
  await btn.waitFor({ state: 'visible', timeout: 5000 });
  await btn.click();
  await waitVisible(page, `#profile-panel-${tab}`, 5000);
}

async function ensureSplitOpen(page) {
  const isOpen = await page.locator('[data-testid="resume-split-view"]').evaluate((el) => el.classList.contains('is-split')).catch(() => false);
  if (!isOpen) await page.locator('[data-testid="toggle-split-editor"]').click();
  await waitVisible(page, '[data-testid="resume-inline-editor-pane"]', 5000);
  await page.waitForTimeout(120);
}

async function expandProfileCustomSection(page, index = 0) {
  const card = page.locator('#profile-custom-sections .custom-section-card').nth(index);
  await card.waitFor({ state: 'visible', timeout: 5000 });
  const body = card.locator('.custom-section-body');
  if (!(await body.isVisible().catch(() => false))) {
    await card.locator('[data-action="toggle-custom-section"]').click();
  }
  await body.waitFor({ state: 'visible', timeout: 5000 });
}

async function startLocalServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-e2e-data-'));
  const port = await getFreePort();
  const env = {
    ...process.env,
    JOBFLOW_DATA_DIR: dataDir,
    PORT: String(port),
    QWEN_API_KEY: '',
    DASHSCOPE_API_KEY: '',
    NO_OPEN: '1',
  };
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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
        if (data && data.ok) {
          health = data;
          break;
        }
      }
    } catch {
      // 服务尚未就绪，继续等待
    }
    await sleep(150);
  }
  if (!health) {
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    throw new Error(`本地服务启动失败（端口 ${port}，数据目录 ${dataDir}）：\n${logs.slice(-1200)}`);
  }
  return {
    child,
    baseUrl,
    dataDir,
    port,
    health,
    logs: () => logs,
    close: async () => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      await new Promise((resolve) => {
        if (child.exitCode !== null) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
          resolve();
        }, 3000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    },
  };
}

async function runLocalScenario({ browser, reporter }) {
  const scenario = createScenario({ reporter, title: '本地服务' });
  const errors = [];
  let server = null;
  let context = null;

  try {
    await scenario.step('启动本地服务（临时数据目录 + 无 Key 模拟模式）', async () => {
      server = await startLocalServer();
      assert.equal(server.health.ok, true, '健康检查应返回 ok');
      assert.equal(server.health.ai && server.health.ai.mode, 'mock', '无 Key 时应为 mock 模式');
      reporter.log(`  本地服务已就绪：${server.baseUrl}（数据目录 ${server.dataDir}）`);
    });
    if (scenario.failed) return;

    const baseUrl = server.baseUrl;
    context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
    const page = await context.newPage();
    attachErrorCollectors(page, errors);
    scenario.setPage(page);

    /* ------------------------------ 1. 首页 ------------------------------ */
    await scenario.step('首页加载显示 dashboard-view 与模拟模式横幅', async () => {
      const errStart = errors.length;
      await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
      await waitVisible(page, '[data-testid="app-shell"]');
      await waitVisible(page, '[data-testid="dashboard-view"]');
      await waitVisible(page, '[data-testid="ai-mode-banner"]');
      const banner = await page.locator('[data-testid="ai-mode-banner"]').innerText();
      assert.ok(/模拟|API Key/.test(banner), `无 Key 横幅应提示模拟模式，实际：${banner}`);
      assert.ok(!/演示模式/.test(banner), '本地模式不应显示演示模式横幅');
      assertNoNewErrors(errors, errStart, '首页');
    });
    if (scenario.failed) return;

    /* ------------------------------ 2. 简历页 ------------------------------ */
    await scenario.step('简历页：填写经历库保存 → 新建主简历并显示 → 导入文本解析 → 保存', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-resume"]').click();
      await waitVisible(page, '[data-testid="resume-view"]');
      await waitVisible(page, '[data-testid="resume-inline-editor-pane"]', 15000);
      await openProfileTab(page, 'basic');
      await page.locator('[data-testid="profile-form"] [data-bind="basic.name"]').fill('测试用户');
      await page.locator('[data-testid="profile-form"] [data-bind="basic.title"]').fill('AI 产品经理');
      await page.locator('[data-testid="profile-form"] [data-bind="basic.email"]').fill('test@example.com');
      await page.locator('[data-testid="profile-form"] [data-bind="basic.location"]').fill('杭州');
      await page.locator('[data-testid="profile-form"] [data-bind="basic.summary"]').fill('2 年产品经验，熟悉需求分析、数据分析与 Prompt 工程。');
      await openProfileTab(page, 'skills');
      await page.locator('[data-testid="profile-form"] [data-bind="skills"]').fill('需求分析，数据分析，Prompt 工程，用户研究');

      const saveProfileResp = waitResponse(page, 'PUT', '/api/profile');
      await page.locator('[data-testid="profile-save"]').click();
      await waitResponseOk(saveProfileResp, '保存经历库');
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]');
        return el && el.value === '测试用户';
      }, null, { timeout: 10000 });

      const createResp = waitResponse(page, 'POST', '/api/resumes');
      await page.locator('[data-testid="resume-new"]').click();
      await waitResponseOk(createResp, '新建主简历');
      await waitVisible(page, '[data-testid="resume-item"]');
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="resume-item"]').length >= 1, null, { timeout: 10000 });
      const listText = await page.locator('[data-testid="resume-list"]').innerText();
      assert.ok(listText.includes('主简历'), `新建主简历后列表应包含「主简历」，实际：${listText.slice(0, 120)}`);
      await waitVisible(page, '[data-testid="resume-editor"]');
      await waitVisible(page, '[data-testid="resume-content"]');
      await waitVisible(page, '[data-testid="resume-preview"]');

      const saveResumeResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveResumeResp, '保存简历');

      // 导入文本解析（可选流程）
      await openPastePanel(page);
      await page.locator('[data-testid="resume-import-text"]').fill(LOCAL_RESUME_TEXT);
      const structResp = waitResponse(page, 'POST', '/api/resumes/structure');
      await page.locator('[data-testid="resume-import-parse"]').click();
      await waitResponseOk(structResp, '解析简历文本');
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]');
        return el && String(el.value || '').trim().length > 0;
      }, null, { timeout: 10000 });
      const parsedName = await page.locator('[data-testid="profile-form"] [data-bind="basic.name"]').inputValue();
      assert.ok(parsedName.includes('测试用户'), `解析结果应包含姓名「测试用户」，实际：${parsedName}`);
      const saveProfileResp2 = waitResponse(page, 'PUT', '/api/profile');
      await page.locator('[data-testid="profile-save"]').click();
      await waitResponseOk(saveProfileResp2, '保存解析后的经历库');
      assertNoNewErrors(errors, errStart, '简历页');
    });
    if (scenario.failed) return;

    /* ------------------------------ 2b. 上传已有简历 ------------------------------ */
    await scenario.step('简历页：上传已有简历 .txt → 自动解析填入经历库 → 保存', async () => {
      const errStart = errors.length;
      await waitVisible(page, '[data-testid="resume-upload-btn"]');
      await page.waitForSelector('[data-testid="resume-upload-file"]', { state: 'attached', timeout: 5000 });
      const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-e2e-upload-'));
      const uploadFile = path.join(uploadDir, '上传测试简历.txt');
      fs.writeFileSync(uploadFile, LOCAL_UPLOAD_RESUME_TEXT, 'utf8');
      try {
        const importResp = waitResponse(page, 'POST', '/api/resumes/import');
        const structResp = waitResponse(page, 'POST', '/api/resumes/structure');
        await page.locator('[data-testid="resume-upload-file"]').setInputFiles(uploadFile);
        await waitResponseOk(importResp, '上传已有简历');
        await waitResponseOk(structResp, '解析上传的简历文本');
        await waitForText(page, '[data-testid="resume-upload-status"]', /已解析.*保存经历库/);
        const statusText = (await page.locator('[data-testid="resume-upload-status"]').innerText()).trim();
        assert.ok(
          statusText.includes('上传测试简历.txt') && statusText.includes('保存经历库'),
          `上传状态应提示已解析文件并请核对保存，实际：${statusText}`
        );
        await page.waitForFunction(() => {
          const el = document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]');
          return el && el.value === '上传测试用户';
        }, null, { timeout: 10000 });
        const uploadName = await page.locator('[data-testid="profile-form"] [data-bind="basic.name"]').inputValue();
        assert.equal(uploadName, '上传测试用户', '上传解析后姓名应填入经历库');
        const uploadTitle = await page.locator('[data-testid="profile-form"] [data-bind="basic.title"]').inputValue();
        assert.ok(uploadTitle.includes('AI产品经理'), `上传解析后求职方向应为 AI产品经理，实际：${uploadTitle}`);
        const saveUploadedResp = waitResponse(page, 'PUT', '/api/profile');
        await page.locator('[data-testid="profile-save"]').click();
        await waitResponseOk(saveUploadedResp, '保存上传解析后的经历库');
        await waitForText(page, '[data-testid="toast"]', /已保存|经历库/);
        assertNoNewErrors(errors, errStart, '上传已有简历');
      } finally {
        try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    });
    if (scenario.failed) return;

    /* ------------------------------ 2c. 证件照与旧版排版 ------------------------------ */
    await scenario.step('简历页：上传证件照 → 保存经历库 → 预览显示头像与旧版排版结构', async () => {
      const errStart = errors.length;
      const closeBtn = page.locator('#editor-card [data-action="close-editor"]');
      if (await closeBtn.isVisible()) await closeBtn.click();
      await openProfileTab(page, 'basic');
      await page.waitForSelector('[data-testid="profile-photo-file"]', { state: 'attached', timeout: 5000 });
      const originalPreview = await page.locator('[data-testid="profile-photo-preview"]').getAttribute('src');
      await page.locator('[data-testid="profile-photo-file"]').setInputFiles({
        name: '证件照.png',
        mimeType: 'image/png',
        buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
      });
      await page.waitForFunction((original) => {
        const img = document.querySelector('[data-testid="profile-photo-preview"]');
        return Boolean(img && img.src.startsWith('data:image/') && img.src !== original);
      }, originalPreview || '', { timeout: 10000 });
      await waitVisible(page, '[data-testid="profile-photo-remove"]');
      const uploadedSrc = await page.evaluate(() => {
        const img = document.querySelector('[data-testid="profile-photo-preview"]');
        return img ? img.src : '';
      });
      assert.ok(uploadedSrc.startsWith('data:image/'), `上传后缩略图应为 data:image，实际：${uploadedSrc.slice(0, 40)}`);

      const savePhotoResp = waitResponse(page, 'PUT', '/api/profile');
      await page.locator('[data-testid="profile-save"]').click();
      await waitResponseOk(savePhotoResp, '保存含证件照的经历库');
      await page.waitForFunction(() => {
        const img = document.querySelector('#resume-preview .resume-photo');
        return Boolean(img && img.src.startsWith('data:image/') && img.complete && img.naturalWidth > 0);
      }, null, { timeout: 10000 });
      const photoPreviewInfo = await page.evaluate(() => {
        const img = document.querySelector('#resume-preview .resume-photo');
        const panel = document.querySelector('#resume-preview .name-panel');
        const frame = document.querySelector('#resume-preview .resume-photo-frame');
        const titles = Array.from(document.querySelectorAll('#resume-preview .resume-section-title'));
        const profileImg = document.querySelector('[data-testid="profile-photo-preview"]');
        return {
          imgSrc: img ? img.getAttribute('src') || '' : '',
          panelText: panel ? panel.textContent || '' : '',
          hasFrame: Boolean(frame),
          titleCount: titles.length,
          sectionTitles: titles.map((el) => (el.querySelector('h3')?.textContent || '').trim()),
          profileSrc: profileImg ? profileImg.getAttribute('src') || '' : '',
        };
      });
      assert.ok(photoPreviewInfo.imgSrc.startsWith('data:image/'), '预览 .resume-photo 应使用上传的 data:image 头像');
      assert.ok(photoPreviewInfo.profileSrc.startsWith('data:image/'), '经历库缩略图保存后仍应显示上传头像');
      assert.ok(photoPreviewInfo.hasFrame, '预览应包含旧版 .resume-photo-frame 结构');
      assert.ok(photoPreviewInfo.panelText.includes('上传测试用户'), `姓名区应显示姓名，实际：${photoPreviewInfo.panelText}`);
      assert.ok(photoPreviewInfo.titleCount >= 3, `旧版章节标题应至少渲染 3 个，实际：${photoPreviewInfo.titleCount}`);
      assert.ok(photoPreviewInfo.sectionTitles.includes('个人优势') && photoPreviewInfo.sectionTitles.includes('工作经历') && photoPreviewInfo.sectionTitles.includes('教育背景'), `章节标题应保留原稿标题（原稿为教育背景）并保持旧版排版，实际：${photoPreviewInfo.sectionTitles.join(' / ')}`);
      assert.ok(!photoPreviewInfo.sectionTitles.includes('个人简介'), `摘要章节不应回退为旧名称个人简介，实际：${photoPreviewInfo.sectionTitles.join(' / ')}`);
      assertNoNewErrors(errors, errStart, '上传证件照');
    });
    if (scenario.failed) return;

    /* ------------------------------ 2d. 排版设置 ------------------------------ */
    await scenario.step('简历页：调整排版字号 → 预览 CSS 变量更新、单页状态可见并随经历库保存', async () => {
      const errStart = errors.length;
      await openLayoutPanel(page);
      await waitVisible(page, '[data-testid="layout-settings"]');
      await waitVisible(page, '[data-testid="layout-font-size"]');
      await page.locator('[data-testid="layout-font-size"]').evaluate((el) => {
        el.value = '10.5';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.waitForFunction(() => {
        const paper = document.querySelector('#resume-preview .resume-paper');
        return Boolean(paper && paper.style.getPropertyValue('--resume-font-size').trim() === '10.5pt');
      }, null, { timeout: 5000 });
      const labelText = (await page.locator('[data-testid="layout-font-size-value"]').innerText()).trim();
      assert.equal(labelText, '10.5', '字号标签应同步显示 10.5');
      const statusText = (await page.locator('[data-testid="resume-page-status"]').innerText()).trim();
      assert.ok(/单页范围内|内容超出一页/.test(statusText), `单页状态文案异常：${statusText}`);

      const saveLayoutResp = waitResponse(page, 'PUT', '/api/profile');
      await page.locator('[data-testid="profile-save"]').click();
      await waitResponseOk(saveLayoutResp, '保存排版设置');
      await page.waitForFunction(() => {
        const paper = document.querySelector('#resume-preview .resume-paper');
        return Boolean(paper && paper.style.getPropertyValue('--resume-font-size').trim() === '10.5pt');
      }, null, { timeout: 5000 });
      assertNoNewErrors(errors, errStart, '排版设置');
    });
    if (scenario.failed) return;

    /* ------------------------------ 2e. 新建/优化保留头像与排版 ------------------------------ */
    await scenario.step('简历页：新建主简历保存 → 保守优化并保存新版本 → 头像与排版仍在', async () => {
      const errStart = errors.length;
      const createResp = waitResponse(page, 'POST', '/api/resumes');
      await page.locator('[data-testid="resume-new"]').click();
      await waitResponseOk(createResp, '新建带头像主简历');
      await waitVisible(page, '[data-testid="resume-editor"]');
      await page.waitForFunction(() => {
        const img = document.querySelector('#resume-preview .resume-photo');
        const paper = document.querySelector('#resume-preview .resume-paper');
        return Boolean(img && img.src.startsWith('data:image/') && paper && paper.style.getPropertyValue('--resume-font-size').trim() === '10.5pt');
      }, null, { timeout: 10000 });
      assert.equal(await page.locator('[data-testid="layout-font-size"]').inputValue(), '10.5', '选中新建主简历后排版设置应同步为 10.5');

      const saveResumeResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveResumeResp, '保存带头像主简历');
      await page.waitForFunction(() => {
        const img = document.querySelector('#resume-preview .resume-photo');
        const paper = document.querySelector('#resume-preview .resume-paper');
        return Boolean(img && img.src.startsWith('data:image/') && paper && paper.style.getPropertyValue('--resume-font-size').trim() === '10.5pt');
      }, null, { timeout: 10000 });

      const optimizeResp = waitResponse(page, 'POST', '/api/resumes/optimize');
      await page.locator('[data-testid="btn-optimize-conservative"]').click();
      await waitResponseOk(optimizeResp, '保守优化');
      await waitVisible(page, '[data-testid="optimize-save-new"]', 15000);
      const saveOptimizedResp = waitResponse(page, 'POST', '/api/resumes');
      await page.locator('[data-testid="optimize-save-new"]').click();
      await waitResponseOk(saveOptimizedResp, '保存优化版本');
      await page.waitForFunction(() => {
        const img = document.querySelector('#resume-preview .resume-photo');
        const paper = document.querySelector('#resume-preview .resume-paper');
        const editorImg = document.querySelector('[data-testid="resume-photo-preview"]');
        return Boolean(
          document.querySelector('[data-testid="resume-editor"]')
          && img && img.src.startsWith('data:image/')
          && paper && paper.style.getPropertyValue('--resume-font-size').trim() === '10.5pt'
          && editorImg && editorImg.src.startsWith('data:image/')
        );
      }, null, { timeout: 15000 });
      assert.equal(await page.locator('[data-testid="layout-font-size"]').inputValue(), '10.5', '优化版本应保留源排版字号');
      assertNoNewErrors(errors, errStart, '优化保留头像与排版');
    });
    if (scenario.failed) return;

    /* ------------------------------ 2e2. 直接编辑 + 重点强调 + 刷新取消 ------------------------------ */
    await scenario.step('简历页：直接编辑文字实时预览 → 要点选中文字设为重点 → 保存刷新后仍在 → 选区内再次点击取消', async () => {
      const errStart = errors.length;
      await waitVisible(page, '[data-testid="resume-editor"]');
      await openProfileTab(page, 'basic');
      await waitVisible(page, '[data-testid="resume-basic-title"]');
      await waitVisible(page, '[data-testid="resume-dirty-status"]');
      assert.equal((await page.locator('[data-testid="resume-dirty-status"]').innerText()).trim(), '已保存', '刚打开的简历应显示已保存');

      const editedTitle = 'AI产品经理（直接编辑）';
      await page.locator('[data-testid="resume-basic-title"]').fill(editedTitle);
      await page.waitForFunction((expected) => {
        const panel = document.querySelector('#resume-preview .name-panel');
        const status = document.querySelector('[data-testid="resume-dirty-status"]');
        return Boolean(panel && panel.textContent.includes(expected) && status && status.textContent.includes('有未保存修改'));
      }, editedTitle, { timeout: 10000 });
      await openProfileTab(page, 'items');
      await waitVisible(page, '[data-testid="resume-summary"]');

      const bulletsTextareas = page.locator('textarea[data-bind="edit.item.bullets"]');
      const taCount = await bulletsTextareas.count();
      let targetIndex = -1;
      for (let i = 0; i < taCount; i += 1) {
        const val = await bulletsTextareas.nth(i).inputValue();
        if (val.split('\n').some((line) => line.trim().length >= 6 && !line.includes('[[') && !line.includes(']]'))) {
          targetIndex = i;
          break;
        }
      }
      assert.ok(targetIndex >= 0, '应至少有一个可设置重点的要点文本框');
      const bulletsTa = bulletsTextareas.nth(targetIndex);
      const taId = await bulletsTa.getAttribute('id');
      const toggle = page.locator(`[data-testid="resume-emphasis-toggle"][data-emphasis-for="${taId}"]`);
      assert.equal(await toggle.count(), 1, `要点文本框应关联一个「重点强调」按钮（data-emphasis-for=${taId}）`);
      const selection = await bulletsTa.evaluate((el) => {
        const value = el.value;
        let offset = 0;
        for (const line of value.split('\n')) {
          if (line.trim().length >= 6 && !line.includes('[[') && !line.includes(']]')) {
            const start = offset + line.length - 6;
            const end = offset + line.length;
            el.focus();
            el.setSelectionRange(start, end);
            return { start, end, text: value.slice(start, end) };
          }
          offset += line.length + 1;
        }
        return null;
      });
      assert.ok(selection && selection.text.length >= 2, '应能在要点 textarea 中选中一段普通文字');
      await toggle.click();
      const marker = `[[${selection.text}]]`;
      await page.waitForFunction(({ index, expected }) => {
        const list = Array.from(document.querySelectorAll('textarea[data-bind="edit.item.bullets"]'));
        return Boolean(list[index] && list[index].value.includes(expected));
      }, { index: targetIndex, expected: marker }, { timeout: 10000 });
      const emphasisInfo = await page.evaluate(() => {
        const preview = document.querySelector('#resume-preview');
        const strongs = preview ? Array.from(preview.querySelectorAll('.resume-emphasis')) : [];
        const printStrongs = document.querySelectorAll('#print-root .resume-emphasis');
        return {
          previewCount: strongs.length,
          previewText: strongs.map((x) => x.textContent || '').join('|'),
          hasBrackets: preview ? (preview.textContent || '').includes('[[') || (preview.textContent || '').includes(']]') : true,
          printCount: printStrongs.length,
          dirty: document.querySelector('[data-testid="resume-dirty-status"]')?.textContent || '',
          status: document.querySelector('[data-testid="emphasis-status"]')?.textContent || '',
        };
      });
      assert.ok(emphasisInfo.previewCount >= 1, '预览应渲染 .resume-emphasis 重点样式');
      assert.ok(emphasisInfo.previewText.trim().length > 0, '重点元素应包含选中文字');
      assert.equal(emphasisInfo.hasBrackets, false, '预览不应显示 [[ ]] 标记符号');
      assert.ok(emphasisInfo.printCount >= 1, '打印克隆中应包含 .resume-emphasis 样式');
      assert.ok(emphasisInfo.dirty.includes('有未保存修改'), `添加重点后应提示有未保存修改，实际：${emphasisInfo.dirty}`);
      assert.ok(emphasisInfo.status.includes('已将所选文字设为'), `强调状态提示异常：${emphasisInfo.status}`);

      const saveEmphasisResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveEmphasisResp, '保存重点强调');
      await page.waitForFunction(() => {
        const status = document.querySelector('[data-testid="resume-dirty-status"]');
        return Boolean(status && status.textContent.includes('已保存') && document.querySelectorAll('#resume-preview .resume-emphasis').length >= 1);
      }, null, { timeout: 10000 });

      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await waitVisible(page, '[data-testid="resume-list"]', 15000);
      await page.locator('[data-testid="resume-item"]', { hasText: '保守优化版' }).first().click();
      await waitVisible(page, '[data-testid="resume-editor"]', 10000);
      await page.waitForFunction(({ index, expected, title }) => {
        const list = Array.from(document.querySelectorAll('textarea[data-bind="edit.item.bullets"]'));
        const titleInput = document.querySelector('[data-testid="resume-basic-title"]');
        const preview = document.querySelector('#resume-preview');
        return Boolean(
          list[index] && list[index].value.includes(expected)
          && titleInput && titleInput.value === title
          && preview && preview.querySelectorAll('.resume-emphasis').length >= 1
          && !(preview.textContent || '').includes('[[')
        );
      }, { index: targetIndex, expected: marker, title: editedTitle }, { timeout: 15000 });

      const reloadedTa = page.locator('textarea[data-bind="edit.item.bullets"]').nth(targetIndex);
      const cancelSelection = await reloadedTa.evaluate((el) => {
        const value = el.value;
        const start = value.indexOf('[[');
        if (start < 0) return null;
        const innerStart = start + 2;
        const innerEnd = value.indexOf(']]', innerStart);
        if (innerEnd < 0) return null;
        el.focus();
        el.setSelectionRange(innerStart, innerEnd);
        return { innerStart, innerEnd, text: value.slice(innerStart, innerEnd) };
      });
      assert.ok(cancelSelection && cancelSelection.text.length >= 2, '刷新后应能从 textarea 中选中已有重点内部文字');
      const reloadedToggle = page.locator(`[data-testid="resume-emphasis-toggle"][data-emphasis-for="${taId}"]`);
      assert.equal(await reloadedToggle.count(), 1, '刷新后「重点强调」按钮应仍关联原文本框');
      await reloadedToggle.click();
      await page.waitForFunction((index) => {
        const list = Array.from(document.querySelectorAll('textarea[data-bind="edit.item.bullets"]'));
        const preview = document.querySelector('#resume-preview');
        return Boolean(list[index] && !list[index].value.includes('[[') && !list[index].value.includes(']]')
          && preview && preview.querySelectorAll('.resume-emphasis').length === 0);
      }, targetIndex, { timeout: 10000 });
      const cancelStatus = await page.evaluate(() => ({
        emphasis: document.querySelector('[data-testid="emphasis-status"]')?.textContent || '',
        dirty: document.querySelector('[data-testid="resume-dirty-status"]')?.textContent || '',
      }));
      assert.ok(cancelStatus.emphasis.includes('已取消所选重点'), `取消重点后状态提示异常：${cancelStatus.emphasis}`);
      assert.ok(cancelStatus.dirty.includes('有未保存修改'), '取消重点后应提示有未保存修改');
      const saveCancelResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveCancelResp, '保存取消重点后的简历');
      await page.waitForFunction(() => {
        const status = document.querySelector('[data-testid="resume-dirty-status"]');
        return Boolean(status && status.textContent.includes('已保存'));
      }, null, { timeout: 10000 });
      reporter.log(`  直接编辑/重点强调实测：textarea 标记 ${marker}，预览 .resume-emphasis 可见且无 [[ ]] 符号`);
      assertNoNewErrors(errors, errStart, '直接编辑与重点强调');
    });
    if (scenario.failed) return;

    /* ------------------------------ 2f. PDF 导出（真实打印媒体） ------------------------------ */
    await scenario.step('简历页：PDF 导出为 A4 单页、含姓名文本并嵌入头像图片对象', async () => {
      const errStart = errors.length;
      await page.waitForFunction(() => {
        const img = document.querySelector('#resume-preview .resume-photo');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      }, null, { timeout: 10000 });
      const printState = await page.evaluate(() => {
        const root = document.getElementById('print-root');
        const style = document.getElementById('print-page-style');
        const paper = root ? root.querySelector('.resume-paper') : null;
        const nameEl = root ? root.querySelector('.name-panel h1') : null;
        return {
          hasPaper: Boolean(root && root.querySelector('.resume-paper')),
          buttonCount: root ? root.querySelectorAll('.btn').length : -1,
          target: root ? root.getAttribute('data-print-target') || '' : '',
          pageStyle: style ? style.textContent || '' : '',
          resumeBodyClass: document.body.classList.contains('print-target-resume'),
          paperBg: paper ? getComputedStyle(paper).backgroundColor : '',
          paperBorderColor: paper ? getComputedStyle(paper).borderLeftColor : '',
          nameColor: nameEl ? getComputedStyle(nameEl).color : '',
        };
      });
      assert.ok(printState.hasPaper, '打印前应已在 #print-root 准备好简历纸张（不依赖 beforeprint）');
      assert.equal(printState.buttonCount, 0, '打印区域不应包含按钮等交互控件');
      assert.equal(printState.target, 'resume', '打印区域应标记为 resume');
      assert.ok(/size:\s*A4/.test(printState.pageStyle) && /margin:\s*0/.test(printState.pageStyle), `应注入 A4 零边距 @page 规则，实际：${printState.pageStyle}`);
      assert.ok(printState.resumeBodyClass, '打印时应标记 body.print-target-resume');
      assert.equal(printState.paperBg, 'rgb(255, 255, 255)', '打印纸张背景应为纯白');
      assert.equal(printState.paperBorderColor, 'rgb(34, 63, 114)', '打印纸张竖条应为深蓝 #223F72');
      assert.equal(printState.nameColor, 'rgb(34, 63, 114)', '打印姓名应为深蓝 #223F72');

      const pdfBuffer = Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }));
      const pdfInfo = await inspectPdf(pdfBuffer);
      reporter.log(`  PDF 实测：${pdfInfo.pages} 页，${pdfInfo.width}×${pdfInfo.height} pt，图片对象=${pdfInfo.hasImageObject}`);
      assert.equal(pdfInfo.pages, 1, `简历 PDF 应为 1 页，实际 ${pdfInfo.pages} 页`);
      assert.ok(pdfInfo.normalizedText.includes('上传测试用户'), `PDF 文本应包含姓名「上传测试用户」，实际片段：${pdfInfo.normalizedText.slice(0, 80)}`);
      assert.ok(pdfInfo.hasImageObject, 'PDF 应包含嵌入的头像图片对象（/Subtype /Image 或 /XObject）');
      assert.ok(pdfInfo.width > 590 && pdfInfo.width < 600, `PDF 页面宽度应为 A4（约 595pt），实际 ${pdfInfo.width}`);
      assert.ok(pdfInfo.height > 838 && pdfInfo.height < 845, `PDF 页面高度应为 A4（约 842pt），实际 ${pdfInfo.height}`);
      assertNoNewErrors(errors, errStart, '简历 PDF 导出');
    });
    if (scenario.failed) return;

    /* ------------------------------ 3. 岗位页 ------------------------------ */
    await scenario.step('岗位页：粘贴 JD 解析保存 → 匹配分析出现分数 → 生成定制简历 → 打招呼话术', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-jobs"]').click();
      await waitVisible(page, '[data-testid="jobs-view"]');
      await waitVisible(page, '[data-testid="job-add-text"]');
      await page.locator('[data-testid="job-add-text"]').fill(LOCAL_JD);

      const parseResp = waitResponse(page, 'POST', '/api/jobs/parse');
      await page.locator('[data-testid="job-add-parse"]').click();
      await waitResponseOk(parseResp, '解析 JD');
      await waitVisible(page, '[data-testid="job-add-parsed"]');
      await page.waitForFunction(() => {
        const title = document.querySelector('[data-testid="job-add-title"]');
        const company = document.querySelector('[data-testid="job-add-company"]');
        return (title && /AI 产品经理/.test(title.value)) || (company && /示例未来科技/.test(company.value));
      }, null, { timeout: 10000 });

      const saveResp = waitResponse(page, 'POST', '/api/jobs');
      await page.locator('[data-testid="job-add-save"]').click();
      await waitResponseOk(saveResp, '保存岗位');
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="job-item"]').length >= 1, null, { timeout: 10000 });
      const jobListText = await page.locator('[data-testid="job-list"]').innerText();
      assert.ok(/示例未来科技|AI 产品经理/.test(jobListText), `岗位列表应出现新增岗位，实际：${jobListText.slice(0, 120)}`);

      await waitVisible(page, '[data-testid="job-analyze"]');
      const analyzeResp = waitResponse(page, 'POST', /^\/api\/jobs\/[^/]+\/analyze$/);
      await page.locator('[data-testid="job-analyze"]').click();
      await waitResponseOk(analyzeResp, '匹配分析');
      await waitVisible(page, '[data-testid="job-score"]', 15000);
      await waitForText(page, '[data-testid="job-score"]', /\d/);

      const tailorResp = waitResponse(page, 'POST', /^\/api\/jobs\/[^/]+\/tailor$/);
      await page.locator('[data-testid="job-tailor"]').click();
      await waitResponseOk(tailorResp, '生成定制简历');
      await waitVisible(page, '[data-testid="job-tailored-info"]', 15000);
      await waitVisible(page, '[data-testid="job-tailor-link"]', 15000);

      const greetingResp = waitResponse(page, 'POST', /^\/api\/jobs\/[^/]+\/greeting$/);
      await page.locator('[data-testid="job-greeting"]').click();
      await waitResponseOk(greetingResp, '生成打招呼话术');
      await waitVisible(page, '[data-testid="job-greeting-text"]', 15000);
      const greetingText = (await page.locator('[data-testid="job-greeting-text"]').innerText()).trim();
      assert.ok(greetingText.length >= 10, `打招呼话术内容过短：${greetingText}`);
      assert.ok(greetingText.includes('上传测试用户'), `话术应使用经历库身份姓名，实际：${greetingText}`);
      assert.ok(!greetingText.includes('杭州'), `话术正文不得提及城市/所在地，实际：${greetingText}`);

      const jobsNow = await (await fetch(`${baseUrl}/api/jobs`)).json();
      const savedJob = jobsNow.jobs.find((item) => /示例未来科技/.test(item.company || ''));
      assert.ok(savedJob, '应能通过 API 读取新建岗位');
      assert.equal(savedJob.status, 'greeted', '生成成功应标记为已发送打招呼语');
      const jobItem = page.locator('[data-testid="job-item"]', { hasText: '示例未来科技' }).first();
      await jobItem.locator('[data-testid="job-greeted-badge"]').waitFor({ state: 'visible', timeout: 8000 });
      assert.equal((await jobItem.locator('[data-testid="job-greeted-badge"]').innerText()).trim(), '已发送打招呼语');
      const undoBtn = jobItem.locator('[data-testid="job-greeting-undo"]');
      await undoBtn.waitFor({ state: 'visible', timeout: 8000 });
      const undoResp = waitResponse(page, 'POST', new RegExp(`^/api/jobs/${savedJob.id}/greeting/undo$`));
      await undoBtn.click();
      await waitResponseOk(undoResp, '撤销已发送打招呼语标记');
      await page.waitForFunction((id) => {
        const el = document.querySelector(`[data-testid="job-item"][data-id="${id}"]`);
        return Boolean(el && !el.querySelector('[data-testid="job-greeted-badge"]'));
      }, savedJob.id, { timeout: 8000 });
      const restoredStatus = (await jobItem.locator('.job-item-status').innerText()).trim();
      assert.equal(restoredStatus, '待投递', `撤销后岗位卡状态应恢复为待投递，实际：${restoredStatus}`);
      const jobsAfterUndo = await (await fetch(`${baseUrl}/api/jobs`)).json();
      const undoneJob = jobsAfterUndo.jobs.find((item) => item.id === savedJob.id);
      assert.equal(undoneJob.status, 'new', '撤销后状态应回到生成前');
      assert.equal(undoneJob.greeting.text, greetingText, '撤销状态不应清空话术文本');
      const greetingResp2 = waitResponse(page, 'POST', /^\/api\/jobs\/[^/]+\/greeting$/);
      await page.locator('[data-testid="job-greeting"]').click();
      await waitResponseOk(greetingResp2, '重新生成打招呼话术');
      await jobItem.locator('[data-testid="job-greeted-badge"]').waitFor({ state: 'visible', timeout: 8000 });
      const jobsAfterRegen = await (await fetch(`${baseUrl}/api/jobs`)).json();
      assert.equal(jobsAfterRegen.jobs.find((item) => item.id === savedJob.id).status, 'greeted', '重新生成应再次标记');
      assertNoNewErrors(errors, errStart, '岗位页');
    });
    if (scenario.failed) return;

    /* ------------------------------ 3b. 插件面板与不可用截图入口 ------------------------------ */
    await scenario.step('岗位页：插件面板折叠为一行、安装说明按需展开；模拟模式截图识别禁用且不发起无效请求', async () => {
      const errStart = errors.length;
      await waitVisible(page, '[data-testid="plugin-panel"]');
      await waitVisible(page, '[data-testid="plugin-job-count"]');
      const beforeCount = Number((await page.locator('[data-testid="plugin-job-count"]').innerText()).trim());
      assert.equal(beforeCount, 0, `初始插件导入岗位数应为 0，实际：${beforeCount}`);
      assert.equal(await page.locator('[data-testid="plugin-panel"]').getAttribute('data-placement'), 'top', '首次未连接时插件引导应位于顶部');
      const firstSummary = await page.locator('[data-testid="plugin-panel"] summary').innerText();
      assert.ok(firstSummary.includes('已导入 0 个岗位') && firstSummary.includes('查看安装步骤'), `首次未连接顶部摘要应简洁可展开，实际：${firstSummary}`);
      assert.equal(firstSummary.includes('已连接'), false, '首次未连接不得显示已连接');
      assert.equal(
        await page.locator('[data-testid="plugin-workbench-url"]').isVisible(),
        false,
        '插件安装说明默认折叠，工作台地址不应常驻首屏'
      );
      await page.locator('[data-testid="plugin-panel"] summary').click();
      await waitVisible(page, '[data-testid="plugin-workbench-url"]');
      const workbenchUrl = (await page.locator('[data-testid="plugin-workbench-url"]').innerText()).trim();
      assert.equal(workbenchUrl, baseUrl, `插件面板工作台地址应为当前服务 origin，实际：${workbenchUrl}`);
      const pluginText = await page.locator('[data-testid="plugin-panel"]').innerText();
      assert.ok(pluginText.includes('侧边栏顶部连接状态'), '插件说明应指向真实存在的侧边栏连接入口');
      assert.ok(pluginText.includes('首次使用？'), '首次未连接说明应给出安装引导');
      assert.equal(pluginText.includes('插件弹窗右上角'), false, '插件说明不应再指向不存在的插件弹窗设置');
      await page.locator('[data-testid="plugin-panel"] summary').click();
      assert.equal(
        await page.locator('[data-testid="plugin-workbench-url"]').isVisible(),
        false,
        '再次点击应折叠安装说明'
      );

      const draftJd = '截图上传前已填写的岗位 JD 草稿：负责 AI 产品需求分析与 PRD 撰写。';
      const draftTitle = '截图前草稿岗位';
      await page.locator('[data-testid="job-add-text"]').fill(draftJd);
      await page.locator('[data-testid="job-add-title"]').fill(draftTitle);

      const shotBtn = page.locator('[data-testid="job-screenshot-btn"]');
      assert.equal(await shotBtn.isDisabled(), true, '模拟模式下截图识别按钮应为禁用状态，避免无效点击');
      assert.equal(
        await page.locator('[data-testid="job-screenshot-file"]').isDisabled(),
        true,
        '模拟模式下截图文件输入也应禁用'
      );
      await waitForText(page, '[data-testid="job-screenshot-status"]', /模拟模式暂不支持截图识别/);
      const hintText = (await page.locator('[data-testid="job-screenshot-hint"]').innerText()).trim();
      assert.ok(hintText.includes('粘贴 JD') && hintText.includes('浏览器扩展'), `禁用说明应给出替代路径，实际：${hintText}`);
      assert.equal(await page.locator('[data-testid="job-add-text"]').inputValue(), draftJd, '草稿 JD 应保留');
      assert.equal(await page.locator('[data-testid="job-add-title"]').inputValue(), draftTitle, '草稿岗位名称应保留');
      assertNoNewErrors(errors, errStart, '插件面板与截图入口');
    });
    if (scenario.failed) return;

    /* ------------------------------ 3c. 插件自动刷新联动 ------------------------------ */
    await scenario.step('岗位页：插件导入岗位自动刷新显示来源徽章、计数增加并保留新增表单草稿', async () => {
      const errStart = errors.length;
      const draftJd = '插件导入期间保留的新增岗位 JD 草稿：负责 AI 产品需求分析与 PRD 撰写。';
      const draftTitle = '新增表单草稿岗位';
      await page.locator('[data-testid="job-add-text"]').fill(draftJd);
      await page.locator('[data-testid="job-add-title"]').fill(draftTitle);
      const beforeCount = Number((await page.locator('[data-testid="plugin-job-count"]').innerText()).trim());

      const extJd = [
        '岗位：插件导入测试岗',
        '公司：插件示例科技',
        '工作地点：杭州',
        '薪资：18k-28k',
        '岗位职责：',
        '1. 负责招聘网站岗位信息采集与结构化；',
        '任职要求：',
        '1. 熟悉 JavaScript、Chrome 扩展与页面解析。',
      ].join('\n');
      const createResp = await fetch(`${baseUrl}/api/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jdText: extJd,
          title: '插件导入测试岗',
          company: '插件示例科技',
          location: '杭州',
          salary: '18k-28k',
          source: 'extension',
        }),
      });
      assert.equal(createResp.ok, true, `模拟插件写入岗位失败：HTTP ${createResp.status}`);
      const created = await createResp.json();
      assert.equal(
        created && created.job && created.job.source,
        'extension',
        '通过插件接口创建的岗位 source 应为 extension'
      );

      // 不刷新页面，等待 ≤8s 让岗位页自动轮询刷新
      await page.waitForFunction(() => {
        const items = Array.from(document.querySelectorAll('[data-testid="job-item"]'));
        return items.some((el) => {
          const text = el.textContent || '';
          return text.includes('插件导入测试岗') && text.includes('插件示例科技');
        });
      }, null, { timeout: 8000 });
      const extItem = page.locator('[data-testid="job-item"]', { hasText: '插件示例科技' }).first();
      const extItemText = await extItem.innerText();
      assert.ok(extItemText.includes('浏览器扩展'), `新岗位应显示「浏览器扩展」来源标记，实际：${extItemText.slice(0, 160)}`);
      const badge = extItem.locator('[data-testid="job-source-badge"]');
      assert.ok((await badge.count()) >= 1, '新岗位应包含 job-source-badge');
      assert.ok((await badge.first().innerText()).includes('浏览器扩展'), 'job-source-badge 文本应包含「浏览器扩展」');

      await page.waitForFunction((expected) => {
        const el = document.querySelector('[data-testid="plugin-job-count"]');
        const panel = document.querySelector('[data-testid="plugin-panel"]');
        return el && Number(String(el.textContent || '').trim()) === expected && panel && panel.dataset.placement === 'bottom';
      }, beforeCount + 1, { timeout: 8000 });
      const afterCount = Number((await page.locator('[data-testid="plugin-job-count"]').innerText()).trim());
      reporter.log(`  插件导入岗位计数：${beforeCount} → ${afterCount}`);
      assert.equal(afterCount, beforeCount + 1, '插件导入岗位计数应增加 1');
      assert.equal(await page.locator('[data-testid="plugin-panel"]').getAttribute('data-placement'), 'bottom', '观测到本次扩展导入后，插件面板应移到底部折叠');
      const liveSummary = await page.locator('[data-testid="plugin-panel"] summary').innerText();
      assert.ok(liveSummary.includes('已导入 1 个岗位') && !liveSummary.includes('历史导入'), `本次实时导入后摘要应更新，实际：${liveSummary}`);
      await page.locator('[data-testid="plugin-panel"] summary').click();
      const livePanelText = await page.locator('[data-testid="plugin-panel"]').innerText();
      assert.ok(livePanelText.includes('打开岗位页时会自动显示扩展新导入的岗位'), '本次观测到导入后才显示实时同步说明');
      await page.locator('[data-testid="plugin-panel"] summary').click();

      const toastText = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="toast"]')).map((el) => el.textContent || '').join(' | '));
      if (/已从浏览器插件导入新岗位/.test(toastText)) {
        reporter.log(`  已捕获插件导入 toast：${toastText.slice(0, 80)}`);
      } else {
        reporter.log('  未捕获到插件导入 toast（列表自动刷新/来源徽章/计数已通过）');
      }
      assert.equal(await page.locator('[data-testid="job-add-text"]').inputValue(), draftJd, '插件自动刷新后新增岗位 JD 草稿应保留');
      assert.equal(await page.locator('[data-testid="job-add-title"]').inputValue(), draftTitle, '插件自动刷新后新增岗位名称草稿应保留');
      assertNoNewErrors(errors, errStart, '插件导入自动刷新');
    });
    if (scenario.failed) return;

    /* ------------------------------ 4. 投递页 ------------------------------ */
    await scenario.step('投递页：app-create 创建投递 → 推进已发简历（弹窗选简历锁定快照）→ 添加面试轮次', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-applications"]').click();
      await waitVisible(page, '[data-testid="applications-view"]');
      await waitVisible(page, '[data-testid="app-create"]');
      await page.locator('[data-testid="app-create"]').click();
      await waitVisible(page, '[data-testid="app-create-job"]', 10000);
      await page.locator('[data-testid="app-create-job"]').selectOption({ index: 0 });
      await page.locator('[data-testid="app-create-notes"]').fill('E2E 自动化测试投递');

      const createResp = waitResponse(page, 'POST', '/api/applications');
      await page.locator('[data-testid="app-create-confirm"]').click();
      await waitResponseOk(createResp, '创建投递');
      await waitVisible(page, '[data-testid="applications-board"]');
      await page.waitForSelector('[data-testid="app-card"]', { state: 'visible', timeout: 10000 });

      const stageResp = waitResponse(page, 'POST', /^\/api\/applications\/[^/]+\/stage$/);
      await page.locator('[data-testid="app-card"] [data-testid="app-stage-select"]').first().selectOption('resume_sent');
      await waitVisible(page, '[data-testid="app-resume-pick"]', 10000);
      await page.locator('[data-testid="app-resume-pick"]').selectOption({ index: 0 });
      await page.locator('[data-testid="app-resume-confirm"]').click();
      await waitResponseOk(stageResp, '推进到已发简历');
      await page.waitForSelector('[data-testid="app-card"][data-stage="resume_sent"]', { state: 'visible', timeout: 10000 });
      const sentCardText = await page.locator('[data-testid="app-card"][data-stage="resume_sent"]').innerText();
      assert.ok(sentCardText.includes('发送快照'), `进入已发简历后应显示发送快照，实际：${sentCardText.slice(0, 160)}`);

      const itvResp = waitResponse(page, 'POST', /^\/api\/applications\/[^/]+\/interviews$/);
      await page.locator('[data-testid="app-card"] [data-testid="app-add-interview"]').first().click();
      await waitVisible(page, '[data-testid="app-interview-confirm"]', 10000);
      await page.locator('[data-testid="app-interview-confirm"]').click();
      await waitResponseOk(itvResp, '添加面试轮次');
      await page.waitForSelector('[data-testid="app-card"][data-stage="interviewing"]', { state: 'visible', timeout: 10000 });
      const interviewingCardText = await page.locator('[data-testid="app-card"][data-stage="interviewing"]').innerText();
      assert.ok(/面试中/.test(interviewingCardText) && /1 轮/.test(interviewingCardText), `添加面试后卡片应自动进入面试中并显示 1 轮，实际：${interviewingCardText.slice(0, 160)}`);
      assertNoNewErrors(errors, errStart, '投递页');
    });
    if (scenario.failed) return;

    /* ------------------------------ 5. 模拟面试页 ------------------------------ */
    await scenario.step('模拟面试页：选择岗位/简历 → interview-start → 作答 2 题 → finish → report 出现总分', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-interview"]').click();
      await waitVisible(page, '[data-testid="interview-view"]');
      await waitVisible(page, '[data-testid="interview-setup"]');
      await page.locator('[data-testid="interview-job"]').selectOption({ index: 1 });
      await page.waitForTimeout(200);
      await waitVisible(page, '[data-testid="interview-setup"]');
      const resumeSel = page.locator('[data-testid="interview-resume"]');
      if (await resumeSel.isVisible() && !(await resumeSel.isDisabled())) {
        const optionCount = await resumeSel.locator('option').count();
        if (optionCount > 1) await resumeSel.selectOption({ index: 1 });
      }
      await page.locator('[data-testid="interview-style"]').selectOption('standard');
      await page.locator('[data-testid="interview-round"]').selectOption('一面');

      const startResp = waitResponse(page, 'POST', '/api/interviews');
      await page.locator('[data-testid="interview-start"]').click();
      await waitResponseOk(startResp, '开始模拟面试');
      await waitVisible(page, '[data-testid="interview-room"]', 15000);
      await waitForText(page, '[data-testid="interview-question"]', /[\u4e00-\u9fa5]/);

      const answerText = '我在星河示例科技负责智能错题本需求调研，访谈 18 位用户并输出 PRD，推动错题解析接入大模型，人工录入耗时从 3 分钟降到 20 秒，功能使用率提升 42%，并建立每周 12 项指标的数据看板。';
      for (let i = 1; i <= 2; i += 1) {
        await page.waitForFunction(() => {
          const ta = document.querySelector('[data-testid="interview-answer"]');
          const btn = document.querySelector('[data-testid="interview-submit"]');
          return Boolean(ta && btn && !btn.disabled);
        }, null, { timeout: 15000 });
        await page.locator('[data-testid="interview-answer"]').fill(answerText);
        const ansResp = waitResponse(page, 'POST', /^\/api\/interviews\/[^/]+\/answer$/);
        await page.locator('[data-testid="interview-submit"]').click();
        await waitResponseOk(ansResp, `第 ${i} 题作答`);
        await page.waitForFunction((expected) => document.querySelectorAll('[data-testid="interview-log-item"]').length >= expected, i, { timeout: 15000 });
        await page.waitForFunction((expected) => {
          const items = document.querySelectorAll('[data-testid="interview-log-item"]');
          if (items.length < expected) return false;
          const last = items[items.length - 1];
          return /分/.test(last.textContent || '');
        }, i, { timeout: 15000 });
      }

      await waitVisible(page, '[data-testid="interview-finish"]');
      const finishResp = waitResponse(page, 'POST', /^\/api\/interviews\/[^/]+\/finish$/);
      await page.locator('[data-testid="interview-finish"]').click();
      await waitVisible(page, '[data-testid="modal-confirm"]', 10000);
      await page.locator('[data-testid="modal-confirm"]').click();
      await waitResponseOk(finishResp, '结束模拟面试');
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      await waitForText(page, '[data-testid="interview-report"]', /综合得分/);
      const reportText = await page.locator('[data-testid="interview-report"]').innerText();
      assert.match(reportText, /综合得分/);
      assert.match(reportText, /\d+/);
      assert.ok(/已作答\s*2\s*题/.test(reportText), `报告应显示已作答 2 题，实际片段：${reportText.slice(0, 200)}`);
      assertNoNewErrors(errors, errStart, '模拟面试页');
    });
    if (scenario.failed) return;

    /* ------------------------------ 6. 复盘页 ------------------------------ */
    await scenario.step('复盘页：粘贴虚构逐字稿 → review-analyze → review-detail 出现', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-review"]').click();
      await waitVisible(page, '[data-testid="review-view"]');
      await waitVisible(page, '[data-testid="review-transcript"]');
      await page.locator('[data-testid="review-transcript"]').fill(LOCAL_TRANSCRIPT);
      const analyzeResp = waitResponse(page, 'POST', '/api/reviews');
      await page.locator('[data-testid="review-analyze"]').click();
      await waitResponseOk(analyzeResp, '复盘分析');
      await waitVisible(page, '[data-testid="review-detail"]', 20000);
      await waitForText(page, '[data-testid="review-detail"]', /复盘|点评|提升/);
      const detailText = await page.locator('[data-testid="review-detail"]').innerText();
      assert.ok(detailText.trim().length >= 20, '复盘详情内容过短');
      assertNoNewErrors(errors, errStart, '复盘页');
    });
    if (scenario.failed) return;

    /* ------------------------------ 7. 分析页 ------------------------------ */
    await scenario.step('分析页：analytics-view 加载、analytics-funnel 有数字、analytics-weekly 有内容', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-analytics"]').click();
      await waitVisible(page, '[data-testid="analytics-view"]');
      await waitVisible(page, '[data-testid="analytics-funnel"]', 20000);
      await waitVisible(page, '[data-testid="analytics-weekly"]', 20000);
      await waitForText(page, '[data-testid="analytics-funnel"]', /待投递/);
      const funnelText = await page.locator('[data-testid="analytics-funnel"]').innerText();
      assert.match(funnelText, /\d/, '漏斗区域应包含数字');
      const weeklyText = (await page.locator('[data-testid="analytics-weekly"]').innerText()).trim();
      assert.ok(weeklyText.length >= 10, '周报区域应有内容');
      const limitation = await countOf(page, '[data-testid="analytics-limitation"]');
      assert.ok(limitation >= 1, '仅 1 条投递时应显示样本不足提示（analytics-limitation）');
      assertNoNewErrors(errors, errStart, '分析页');
    });
    if (scenario.failed) return;

    /* ------------------------------ 8. 设置页 ------------------------------ */
    await scenario.step('设置页：settings-view 显示模拟模式、导出数据按钮存在', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-settings"]').click();
      await waitVisible(page, '[data-testid="settings-view"]');
      await waitVisible(page, '[data-testid="settings-mode"]');
      const modeText = await page.locator('[data-testid="settings-mode"]').innerText();
      assert.ok(/mock|模拟/.test(modeText), `设置页应显示模拟模式，实际：${modeText.slice(0, 120)}`);
      await waitVisible(page, '[data-testid="data-export"]');
      await waitVisible(page, '[data-testid="data-import-file"]');
      assertNoNewErrors(errors, errStart, '设置页');
    });
    if (scenario.failed) return;

    /* ------------------------------ 9. 刷新持久化 + 8 导航 + 375px ------------------------------ */
    await scenario.step('刷新页面后数据仍在（投递卡片与岗位仍在）', async () => {
      const errStart = errors.length;
      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="app-shell"]');
      await waitVisible(page, '[data-testid="settings-view"]', 15000);

      await page.locator('[data-testid="nav-applications"]').click();
      await waitVisible(page, '[data-testid="applications-view"]');
      await waitVisible(page, '[data-testid="app-card"]', 15000);
      const cardText = await page.locator('[data-testid="app-card"]').first().innerText();
      assert.ok(/示例未来科技|AI 产品经理/.test(cardText), `刷新后投递卡片应仍在，实际：${cardText.slice(0, 160)}`);

      await page.locator('[data-testid="nav-jobs"]').click();
      await waitVisible(page, '[data-testid="jobs-view"]');
      await waitVisible(page, '[data-testid="job-item"]', 15000);
      const jobText = await page.locator('[data-testid="job-list"]').innerText();
      assert.ok(/示例未来科技/.test(jobText), `刷新后岗位应仍在，实际：${jobText.slice(0, 160)}`);

      await page.locator('[data-testid="nav-resume"]').click();
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await waitVisible(page, '[data-testid="profile-form"]', 15000);
      await page.waitForFunction(() => {
        const profileImg = document.querySelector('[data-testid="profile-photo-preview"]');
        const previewImg = document.querySelector('#resume-preview .resume-photo');
        const slider = document.querySelector('[data-testid="layout-font-size"]');
        return Boolean(
          profileImg && profileImg.src.startsWith('data:image/')
          && previewImg && previewImg.src.startsWith('data:image/')
          && slider && slider.value === '10.5'
        );
      }, null, { timeout: 10000 });
      const optItem = page.locator('[data-testid="resume-item"]', { hasText: '保守优化版' }).first();
      await optItem.click();
      await waitVisible(page, '[data-testid="resume-editor"]', 10000);
      await page.waitForFunction(() => {
        const img = document.querySelector('#resume-preview .resume-photo');
        const paper = document.querySelector('#resume-preview .resume-paper');
        return Boolean(img && img.src.startsWith('data:image/') && paper && paper.style.getPropertyValue('--resume-font-size').trim() === '10.5pt');
      }, null, { timeout: 10000 });
      assert.equal(await page.locator('[data-testid="layout-font-size"]').inputValue(), '10.5', '刷新后优化简历应保留 10.5 字号');
      assertNoNewErrors(errors, errStart, '刷新持久化');
    });
    if (scenario.failed) return;

    await scenario.step('依次切换 8 个导航无 console error', async () => {
      const errStart = errors.length;
      const navTargets = [
        ['nav-dashboard', '[data-testid="dashboard-view"]'],
        ['nav-resume', '[data-testid="resume-view"]'],
        ['nav-jobs', '[data-testid="jobs-view"]'],
        ['nav-applications', '[data-testid="applications-view"]'],
        ['nav-interview', '[data-testid="interview-view"]'],
        ['nav-review', '[data-testid="review-view"]'],
        ['nav-analytics', '[data-testid="analytics-view"]'],
        ['nav-settings', '[data-testid="settings-view"]'],
      ];
      for (const [nav, view] of navTargets) {
        await page.locator(`[data-testid="${nav}"]`).click();
        await waitVisible(page, view, 15000);
        if (nav === 'nav-analytics') await waitVisible(page, '[data-testid="analytics-funnel"]', 20000);
        if (nav === 'nav-interview') await waitVisible(page, '[data-testid="interview-setup"]', 15000);
        if (nav === 'nav-resume') await waitVisible(page, '[data-testid="resume-list"]', 15000);
        await page.waitForTimeout(120);
      }
      assertNoNewErrors(errors, errStart, '8 个导航');
    });
    if (scenario.failed) return;

    await scenario.step('375px 宽度首页无明显横向溢出', async () => {
      const errStart = errors.length;
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`${baseUrl}/?mobile=1#/dashboard`, { waitUntil: 'load' });
      await waitVisible(page, '[data-testid="app-shell"]');
      await waitVisible(page, '[data-testid="dashboard-view"]');
      await page.waitForTimeout(300);
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      reporter.log(`  375px 首页宽度检查：documentElement.scrollWidth=${metrics.scrollWidth}, body.scrollWidth=${metrics.bodyScrollWidth}, innerWidth=${metrics.innerWidth}`);
      assert.ok(
        metrics.scrollWidth <= metrics.innerWidth + 2,
        `375px 首页出现横向溢出：scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`
      );
      assertNoNewErrors(errors, errStart, '375px 首页');
    });

    await scenario.step('本地流程全程无 console/page 错误', async () => {
      assert.deepEqual(errors, [], `存在 console/page 错误：${errors.join(' | ')}`);
    });
  } catch (err) {
    reporter.log(`[本地服务] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[本地服务] 未预期异常', err);
  } finally {
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (server) await server.close(); } catch { /* ignore */ }
  }
}

async function runResumeImportScenario({ browser, reporter }) {
  const scenario = createScenario({ reporter, title: '简历导入回归' });
  const errors = [];
  let server = null;
  let context = null;

  const FOUR_FIELDS_DOCX_PARAGRAPHS = [
    '个人情况',
    '姓名：林知夏',
    '性别：女',
    '出生年月：2001.03',
    '政治面貌：共青团员',
    '籍贯：广东汕头',
    '求职意向：B端AI产品实习生',
    '电话：138-0000-0000',
    '邮箱：linzhixia@example.com',
    '所在地：广东汕头',
    '个人优势',
    '- 具备扎实的数据分析与用户研究能力，熟练使用 SQL 与 Python',
    '- 主导 2 个数据看板项目，推动决策效率提升 30%',
    '工作经历',
    '示例科技有限公司 | 产品实习生 | 2024.01-2024.06',
    '- 负责需求调研与 PRD 撰写',
    '- 推动功能上线，使用率提升 42%',
  ];

  try {
    await scenario.step('启动隔离本地服务（临时数据目录 + 无 Key 模拟模式）', async () => {
      server = await startLocalServer();
      assert.equal(server.health.ok, true);
      assert.equal(server.health.ai && server.health.ai.mode, 'mock');
      reporter.log(`  隔离服务已就绪：${server.baseUrl}（数据目录 ${server.dataDir}）`);
    });
    if (scenario.failed) return;

    const baseUrl = server.baseUrl;
    context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
    const page = await context.newPage();
    attachErrorCollectors(page, errors);
    scenario.setPage(page);
    await page.goto(`${baseUrl}/#/resume`, { waitUntil: 'load' });
    await waitVisible(page, '[data-testid="resume-view"]', 15000);

    /* ------------------------------ 含四项 + 带图 + 短文本：解析/自动版式/预览/PDF ------------------------------ */
    await scenario.step('带图 DOCX：个人情况四项按原序保留、分条优势换行、自动提取头像并自动适配单页 → 预览与 PDF', async () => {
      const errStart = errors.length;
      const docx = await buildResumeDocx({
        paragraphs: FOUR_FIELDS_DOCX_PARAGRAPHS,
        images: [
          { buffer: makeSolidPng(120, 150, [210, 140, 110]), cx: 720000, cy: 900000 },
          { buffer: makeSolidPng(32, 32, [30, 30, 30]), cx: 288000, cy: 288000 },
        ],
      });
      await page.locator('[data-testid="resume-upload-file"]').setInputFiles({
        name: '林知夏-带照片.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: docx,
      });
      await page.waitForFunction(() => {
        const input = document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]');
        return Boolean(input && input.value === '林知夏');
      }, null, { timeout: 20000 });
      await page.waitForFunction(() => {
        const img = document.querySelector('#resume-preview .resume-photo');
        return Boolean(img && img.src.startsWith('data:image/') && img.complete && img.naturalWidth > 0);
      }, null, { timeout: 10000 });
      const statusText = (await page.locator('[data-testid="resume-upload-status"]').innerText()).trim();
      assert.ok(statusText.includes('已自动提取证件照并填入'), `上传状态应提示已自动提取证件照，实际：${statusText}`);
      assert.ok(statusText.includes('已自动适配排版'), `上传状态应提示已自动适配排版，实际：${statusText}`);

      const info = await page.evaluate(() => {
        const labels = Array.from(document.querySelectorAll('[data-testid="profile-custom-fields"] [data-bind="custom.label"]')).map((el) => el.value);
        const values = Array.from(document.querySelectorAll('[data-testid="profile-custom-fields"] [data-bind="custom.value"]')).map((el) => el.value);
        const summary = document.querySelector('[data-testid="profile-form"] [data-bind="basic.summary"]')?.value || '';
        const preview = document.querySelector('#resume-preview');
        const photo = document.querySelector('#resume-preview .resume-photo');
        const profilePhoto = document.querySelector('[data-testid="profile-photo-preview"]');
        const paper = document.querySelector('#resume-preview .resume-paper');
        const customText = preview ? preview.querySelector('.resume-custom-fields')?.textContent || '' : '';
        return {
          labels,
          values,
          summaryLines: summary.split('\n').filter(Boolean).length,
          previewSummaryLines: preview ? preview.querySelectorAll('.resume-summary-line').length : 0,
          customText,
          previewPhotoSrc: photo ? photo.getAttribute('src') || '' : '',
          profilePhotoSrc: profilePhoto ? profilePhoto.getAttribute('src') || '' : '',
          paperHeight: paper ? paper.offsetHeight : 0,
          font: document.querySelector('[data-testid="layout-font-size"]')?.value || '',
          margin: document.querySelector('[data-testid="layout-margin"]')?.value || '',
          spacing: document.querySelector('[data-testid="layout-spacing"]')?.value || '',
          pageStatus: document.querySelector('[data-testid="resume-page-status"]')?.textContent || '',
          candidateHidden: document.querySelector('[data-testid="import-photo-candidate"]')?.hasAttribute('hidden') !== false,
        };
      });
      assert.deepEqual(info.labels, ['性别', '出生年月', '政治面貌', '籍贯']);
      assert.deepEqual(info.values, ['女', '2001.03', '共青团员', '广东汕头']);
      assert.equal(info.summaryLines, 2, '分条个人优势应保留为 2 行');
      assert.equal(info.previewSummaryLines, 2, '预览应渲染 2 条个人优势');
      assert.ok(info.customText.includes('出生年月') && info.customText.includes('政治面貌') && info.customText.includes('广东汕头'), `预览页头应展示自定义信息，实际：${info.customText}`);
      assert.ok(info.previewPhotoSrc.startsWith('data:image/'), '预览头像应来自自动提取的证件照');
      assert.ok(info.profilePhotoSrc.startsWith('data:image/'), '经历库头像应自动填入');
      assert.ok(info.candidateHidden, '高置信头像应自动填入而不显示确认卡片');
      assert.ok(Number(info.font) > 9.5, `短文本应自动放大字号，实际 ${info.font}`);
      assert.ok(Number(info.margin) > 10 || Number(info.spacing) > 1, `短文本应自动调大边距或间距，实际 margin=${info.margin}, spacing=${info.spacing}`);
      assert.ok(info.paperHeight <= 1124.5, `自动适配后应保持单页 A4，实际高度 ${info.paperHeight}`);
      assert.ok(info.pageStatus.includes('单页范围内'), `短文本应为单页状态，实际：${info.pageStatus}`);

      const saveResp = waitResponse(page, 'PUT', '/api/profile');
      await page.locator('[data-testid="profile-save"]').click();
      await waitResponseOk(saveResp, '保存四项经历库');
      const createResp = waitResponse(page, 'POST', '/api/resumes');
      await page.locator('[data-testid="resume-new"]').click();
      await waitResponseOk(createResp, '生成主简历');
      await waitVisible(page, '[data-testid="resume-editor"]', 15000);
      await page.waitForFunction(() => {
        const labels = Array.from(document.querySelectorAll('[data-testid="resume-custom-fields"] [data-bind="edit.custom.label"]')).map((el) => el.value);
        return labels.join(',') === '性别,出生年月,政治面貌,籍贯';
      }, null, { timeout: 10000 });
      await openProfileTab(page, 'basic');
      const birthInput = page.locator('[data-testid="resume-custom-fields"] [data-bind="edit.custom.value"]').nth(1);
      await birthInput.fill('2001.04');
      await page.waitForFunction(() => {
        const custom = document.querySelector('#resume-preview .resume-custom-fields');
        const dirty = document.querySelector('[data-testid="resume-dirty-status"]');
        return Boolean(custom && custom.textContent.includes('2001.04') && dirty && dirty.textContent.includes('有未保存修改'));
      }, null, { timeout: 10000 });
      const saveEditedResumeResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveEditedResumeResp, '保存编辑后的自定义页头字段');
      await page.waitForFunction(() => {
        const dirty = document.querySelector('[data-testid="resume-dirty-status"]');
        const value = document.querySelectorAll('[data-testid="resume-custom-fields"] [data-bind="edit.custom.value"]')[1];
        return Boolean(dirty && dirty.textContent.includes('已保存') && value && value.value === '2001.04');
      }, null, { timeout: 10000 });
      const pdfBuffer = Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }));
      const pdfInfo = await inspectPdf(pdfBuffer);
      reporter.log(`  带图短简历 PDF：${pdfInfo.pages} 页，${pdfInfo.width}×${pdfInfo.height} pt，图片对象=${pdfInfo.hasImageObject}`);
      assert.equal(pdfInfo.pages, 1, '增强自动适配后的短简历应输出 1 页 A4');
      assert.ok(pdfInfo.normalizedText.includes('林知夏'), 'PDF 文本应包含姓名');
      assert.ok(pdfInfo.normalizedText.includes('性别') && pdfInfo.normalizedText.includes('出生年月') && pdfInfo.normalizedText.includes('政治面貌'), 'PDF 应保留页头自定义信息');
      assert.ok(pdfInfo.normalizedText.includes('2001.04'), 'PDF 应包含编辑后的自定义字段值');
      assert.ok(pdfInfo.hasImageObject, 'PDF 应包含自动提取的头像图片对象');
      assert.ok(pdfInfo.width > 590 && pdfInfo.width < 600 && pdfInfo.height > 838 && pdfInfo.height < 845, 'PDF 页面应为 A4');
      assertNoNewErrors(errors, errStart, '带图短简历导入');
    });
    if (scenario.failed) return;

    /* ------------------------------ 无图 / 低置信确认 / 已有照片不覆盖 ------------------------------ */
    await scenario.step('无图保留手动入口；低置信头像需确认；已有头像不会被导入覆盖', async () => {
      const errStart = errors.length;
      const closeBtn = page.locator('#editor-card [data-action="close-editor"]');
      if (await closeBtn.isVisible()) await closeBtn.click();
      await openProfileTab(page, 'basic');
      await page.waitForFunction(() => {
        const img = document.querySelector('[data-testid="profile-photo-preview"]');
        return Boolean(img && img.src.startsWith('data:image/'));
      }, null, { timeout: 10000 });
      await page.locator('[data-testid="profile-photo-remove"]').click();
      await page.waitForFunction(() => {
        const img = document.querySelector('[data-testid="profile-photo-preview"]');
        return Boolean(img && img.src.includes('/assets/profile-photo.svg'));
      }, null, { timeout: 10000 });

      const noImgDocx = await buildResumeDocx({
        paragraphs: ['个人情况', '姓名：无图简历', '性别：男', '出生年月：1998.05', '政治面貌：群众', '个人优势', '- 一条文本优势'],
        images: [],
      });
      await page.locator('[data-testid="resume-upload-file"]').setInputFiles({
        name: '无图简历.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: noImgDocx,
      });
      await page.waitForFunction(() => document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]')?.value === '无图简历', null, { timeout: 20000 });
      await page.waitForTimeout(300);
      const noPhotoInfo = await page.evaluate(() => ({
        status: document.querySelector('[data-testid="resume-upload-status"]')?.textContent || '',
        profilePhoto: document.querySelector('[data-testid="profile-photo-preview"]')?.getAttribute('src') || '',
        previewPhoto: document.querySelector('#resume-preview .resume-photo')?.getAttribute('src') || '',
        previewHasPhotoElement: Boolean(document.querySelector('#resume-preview .resume-photo')),
        previewHeaderHasNoPhoto: Boolean(document.querySelector('#resume-preview .resume-header.has-no-photo')),
        previewHasPhotoFrame: Boolean(document.querySelector('#resume-preview .resume-photo-frame')),
        candidateHidden: document.querySelector('[data-testid="import-photo-candidate"]')?.hasAttribute('hidden') !== false,
        manualVisible: document.querySelector('[data-testid="profile-photo-upload"]')?.offsetParent !== null,
      }));
      assert.ok(noPhotoInfo.status.includes('未识别到证件照'), `无图简历应提示未识别到证件照，实际：${noPhotoInfo.status}`);
      assert.ok(noPhotoInfo.profilePhoto.includes('/assets/profile-photo.svg'), '无图时经历库仍显示默认占位剪影与手动上传入口');
      assert.equal(noPhotoInfo.previewPhoto, '', '无图时预览不应渲染默认占位图片');
      assert.equal(noPhotoInfo.previewHasPhotoElement, false, '无图时预览不应渲染头像元素');
      assert.equal(noPhotoInfo.previewHasPhotoFrame, false, '无图时预览不应渲染占位头像框');
      assert.ok(noPhotoInfo.previewHeaderHasNoPhoto, '无图时页头应使用收紧样式 has-no-photo');
      assert.ok(noPhotoInfo.candidateHidden, '无图时不应显示确认卡片');
      assert.ok(noPhotoInfo.manualVisible, '无图时应保留手动上传入口');

      const lowDocx = await buildResumeDocx({
        paragraphs: ['个人情况', '姓名：低置信简历', '性别：女', '出生年月：2000.01', '政治面貌：团员', '个人优势', '- 低置信照片测试'],
        images: [{ buffer: makeSolidPng(80, 100, [80, 160, 220]), cx: 360000, cy: 450000 }],
      });
      await page.locator('[data-testid="resume-upload-file"]').setInputFiles({
        name: '低置信头像.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: lowDocx,
      });
      await page.waitForFunction(() => document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]')?.value === '低置信简历', null, { timeout: 20000 });
      await waitVisible(page, '[data-testid="import-photo-candidate"]', 10000);
      const lowInfo = await page.evaluate(() => ({
        status: document.querySelector('[data-testid="resume-upload-status"]')?.textContent || '',
        candidateStatus: document.querySelector('[data-testid="photo-candidate-status"]')?.textContent || '',
        photo: document.querySelector('[data-testid="profile-photo-preview"]')?.getAttribute('src') || '',
        uploadStatus: document.querySelector('[data-testid="resume-upload-status"]')?.textContent || '',
      }));
      assert.ok(lowInfo.status.includes('检测到疑似证件照'), `低置信应提示确认，实际：${lowInfo.status}`);
      assert.ok(lowInfo.candidateStatus.includes('请确认'), `确认卡片文案异常：${lowInfo.candidateStatus}`);
      assert.ok(lowInfo.photo.includes('/assets/profile-photo.svg'), '低置信照片在确认前不应自动填入');
      await page.locator('[data-testid="photo-candidate-accept"]').click();
      await page.waitForFunction(() => {
        const img = document.querySelector('[data-testid="profile-photo-preview"]');
        return Boolean(img && img.src.startsWith('data:image/') && document.querySelector('[data-testid="import-photo-candidate"]')?.hasAttribute('hidden'));
      }, null, { timeout: 10000 });
      const existingSrc = await page.evaluate(() => document.querySelector('[data-testid="profile-photo-preview"]').src);
      assert.ok(existingSrc.startsWith('data:image/'), '确认后应使用低置信提取的证件照');

      const protectDocx = await buildResumeDocx({
        paragraphs: ['个人情况', '姓名：覆盖保护简历', '性别：男', '出生年月：1997.07', '政治面貌：党员', '个人优势', '- 覆盖保护测试'],
        images: [{ buffer: makeSolidPng(120, 150, [120, 200, 120]), cx: 720000, cy: 900000 }],
      });
      await page.locator('[data-testid="resume-upload-file"]').setInputFiles({
        name: '覆盖保护.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: protectDocx,
      });
      await page.waitForFunction(() => document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]')?.value === '覆盖保护简历', null, { timeout: 20000 });
      await waitVisible(page, '[data-testid="import-photo-candidate"]', 10000);
      const protectInfo = await page.evaluate(() => ({
        status: document.querySelector('[data-testid="resume-upload-status"]')?.textContent || '',
        candidateStatus: document.querySelector('[data-testid="photo-candidate-status"]')?.textContent || '',
        photo: document.querySelector('[data-testid="profile-photo-preview"]')?.getAttribute('src') || '',
        preview: document.querySelector('#resume-preview .resume-photo')?.getAttribute('src') || '',
      }));
      assert.ok(protectInfo.status.includes('保留当前头像'), `已有头像时应提示未自动覆盖，实际：${protectInfo.status}`);
      assert.ok(protectInfo.candidateStatus.includes('已从原简历提取证件照'), `已有头像时仍应展示候选确认卡片，实际：${protectInfo.candidateStatus}`);
      assert.equal(protectInfo.photo, existingSrc, '已有头像不应被自动覆盖');
      assert.equal(protectInfo.preview, existingSrc, '预览中的已有头像不应被自动覆盖');
      await page.locator('[data-testid="photo-candidate-dismiss"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="import-photo-candidate"]')?.hasAttribute('hidden'), null, { timeout: 5000 });
      const preserved = await page.evaluate(() => document.querySelector('[data-testid="profile-photo-preview"]').src);
      assert.equal(preserved, existingSrc, '忽略候选后应保留原头像');
      assertNoNewErrors(errors, errStart, '无图/低置信/覆盖保护');
    });
    if (scenario.failed) return;

    /* ------------------------------ 长文本：自动收紧多页分页不截断 + 保存刷新 ------------------------------ */
    await scenario.step('长文本：自动收紧到可读下限并多页分页不截断，保存刷新后仍在，PDF 含首尾全部要点', async () => {
      const errStart = errors.length;
      const bullets = Array.from({ length: 70 }, (_, i) => `- 负责模块 ${i + 1} 的需求分析、方案设计与交付验收，推动使用率提升 ${10 + (i % 50)}%，沉淀可复用流程文档与测试清单，标记LONGEND${i + 1}`).join('\n');
      const longText = [
        '个人情况',
        '姓名：长文本测试',
        '性别：男',
        '出生年月：1999.01',
        '政治面貌：群众',
        '籍贯：浙江杭州',
        '求职意向：高级产品经理',
        '',
        '个人优势',
        '- 优势一：复杂业务抽象与跨团队协作',
        '- 优势二：数据驱动迭代与用户研究',
        '',
        '工作经历',
        '示例科技有限公司 | 高级产品经理 | 2020.01-至今',
        bullets,
      ].join('\n');
      await openPastePanel(page);
      await page.locator('[data-testid="resume-import-text"]').fill(longText);
      await page.locator('[data-testid="resume-import-parse"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]')?.value === '长文本测试', null, { timeout: 10000 });
      await page.waitForFunction(() => document.querySelectorAll('#resume-preview .resume-entry li').length >= 70, null, { timeout: 10000 });
      const longInfo = await page.evaluate(() => {
        const paper = document.querySelector('#resume-preview .resume-paper');
        return {
          bullets: document.querySelectorAll('#resume-preview .resume-entry li').length,
          font: Number(document.querySelector('[data-testid="layout-font-size"]')?.value),
          lineHeight: Number(document.querySelector('[data-testid="layout-line-height"]')?.value),
          margin: Number(document.querySelector('[data-testid="layout-margin"]')?.value),
          spacing: Number(document.querySelector('[data-testid="layout-spacing"]')?.value),
          paperHeight: paper ? paper.offsetHeight : 0,
          pageStatus: document.querySelector('[data-testid="resume-page-status"]')?.textContent || '',
        };
      });
      assert.equal(longInfo.bullets, 70, '长文本的全部 70 条要点应保留在预览中');
      const longAlign = await page.evaluate(() => {
        const header = document.querySelector('#resume-preview .resume-header')?.getBoundingClientRect();
        const blocks = Array.from(document.querySelectorAll('#resume-preview .resume-section-content')).map((el) => el.getBoundingClientRect());
        if (!header || !blocks.length) return { left: 0, right: 0 };
        return {
          left: Math.max(...blocks.map((r) => Math.abs(r.left - header.left))),
          right: Math.max(...blocks.map((r) => Math.abs(r.right - header.right)))
        };
      });
      assert.ok(longAlign.left <= 1 && longAlign.right <= 1, `多页长文正文/标题左右边界应与页头对齐，实际 ${JSON.stringify(longAlign)}`);
      assert.ok(longInfo.font <= 9.5, `长文本应自动收紧字号，实际 ${longInfo.font}`);
      assert.ok(longInfo.lineHeight <= 1.3, `长文本应自动收紧行距，实际 ${longInfo.lineHeight}`);
      assert.equal(longInfo.margin, 8, '长文本应自动收紧页边距到 8mm');
      assert.ok(longInfo.spacing <= 0.9, `长文本应自动收紧间距，实际 ${longInfo.spacing}`);
      assert.ok(longInfo.paperHeight > 1124, `长文本应超过单页高度而不是截断，实际 ${longInfo.paperHeight}`);
      assert.ok(longInfo.pageStatus.includes('内容超出一页') && longInfo.pageStatus.includes('自动分页'), `长文本应提示自动分页，实际：${longInfo.pageStatus}`);

      const saveLongResp = waitResponse(page, 'PUT', '/api/profile');
      await page.locator('[data-testid="profile-save"]').click();
      await waitResponseOk(saveLongResp, '保存长文本经历库');
      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await page.waitForFunction(() => {
        const input = document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]');
        const labels = Array.from(document.querySelectorAll('[data-testid="profile-custom-fields"] [data-bind="custom.label"]')).map((el) => el.value);
        const font = Number(document.querySelector('[data-testid="layout-font-size"]')?.value);
        const pageStatus = document.querySelector('[data-testid="resume-page-status"]')?.textContent || '';
        return Boolean(
          input && input.value === '长文本测试'
          && labels.join(',') === '性别,出生年月,政治面貌,籍贯'
          && font <= 9.5
          && pageStatus.includes('内容超出一页')
        );
      }, null, { timeout: 15000 });
      const pdfBuffer = Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }));
      const pdfInfo = await inspectPdf(pdfBuffer);
      reporter.log(`  长文本 PDF：${pdfInfo.pages} 页，${pdfInfo.width}×${pdfInfo.height} pt，首条=${pdfInfo.normalizedText.includes('LONGEND1')}，末条=${pdfInfo.normalizedText.includes('LONGEND70')}`);
      assert.equal(pdfInfo.pages, 2, `长文本 PDF 应正常分页为 2 页，实际 ${pdfInfo.pages} 页`);
      assert.ok(pdfInfo.normalizedText.includes('LONGEND1'), 'PDF 应包含第一条要点');
      assert.ok(pdfInfo.normalizedText.includes('LONGEND70'), 'PDF 应包含最后一条要点（不得截断）');
      assert.ok(pdfInfo.width > 590 && pdfInfo.width < 600 && pdfInfo.height > 838 && pdfInfo.height < 845, '多页 PDF 每页仍应为 A4');
      assertNoNewErrors(errors, errStart, '长文本分页');
    });
    if (scenario.failed) return;

    await scenario.step('简历导入回归流程全程无 console/page 错误', async () => {
      assert.deepEqual(errors, [], `存在 console/page 错误：${errors.join(' | ')}`);
    });
  } catch (err) {
    reporter.log(`[简历导入回归] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[简历导入回归] 未预期异常', err);
  } finally {
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (server) await server.close(); } catch { /* ignore */ }
  }
}


async function runSplitEditorScenario({ browser, reporter }) {
  const scenario = createScenario({ reporter, title: '左右对照编辑' });
  const errors = [];
  let server = null;
  let context = null;
  let page = null;
  const SPLIT_TEXT = [
    '个人情况',
    '姓名：林知夏',
    '性别：女',
    '出生年月：2001.03',
    '政治面貌：共青团员',
    '求职意向：B端AI产品实习生',
    '电话：138-0000-0000',
    '邮箱：linzhixia@example.com',
    '所在地：广东汕头',
    '个人优势',
    '- 具备扎实的数据分析与用户研究能力，熟练使用 SQL 与 Python',
    '- 主导 2 个数据看板项目，推动决策效率提升 30%',
    '工作经历',
    '示例科技有限公司 | 产品实习生 | 2024.01-2024.06',
    '- AI产品需求与方案：根据运营反馈梳理业务指标与分析场景，参与首期需求筛选；设计指标查询链路',
    '- AI评测与回归优化：建立覆盖参数提取、数值准确性的评测体系，核心场景通过率由 78% 提升至 93%',
    '- 负责需求调研与 PRD 撰写，[[旧重点成果]]稳定交付',
  ].join('\n');
  const LINE0 = 'item:0:bullets:0';
  const LINE1 = 'item:0:bullets:1';
  const LINE2 = 'item:0:bullets:2';

  async function styleOfFormattedText(targetId, text) {
    return page.evaluate(({ targetId, text }) => {
      const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
      const label = root ? root.querySelector('.resume-label') : null;
      const all = root ? Array.from(root.querySelectorAll('strong, span')) : [];
      const match = all.find((el) => (el.textContent || '').includes(text)) || null;
      const labelStyle = label ? getComputedStyle(label) : null;
      const body = root ? root.querySelector('.resume-bold, .resume-underline') : null;
      const style = match ? getComputedStyle(match) : null;
      const bodyBase = root ? getComputedStyle(root) : null;
      const normal = root ? Array.from(root.childNodes).find((n) => n.nodeType === 3 && (n.nodeValue || '').includes('根据运营反馈')) : null;
      let normalColor = '';
      if (normal) {
        const range = document.createRange();
        const idx = normal.nodeValue.indexOf('根据运营反馈');
        range.setStart(normal, Math.max(0, idx));
        range.setEnd(normal, Math.max(0, idx) + 2);
        const span = document.createElement('span');
        // 不修改 DOM，只读取根节点正文色即可
        normalColor = bodyBase ? bodyBase.color : '';
      }
      return {
        found: Boolean(match),
        html: root ? root.innerHTML : '',
        text: root ? root.textContent : '',
        className: match ? match.className : '',
        fontWeight: style ? style.fontWeight : '',
        textDecoration: style ? style.textDecorationLine : '',
        color: style ? style.color : '',
        labelClass: label ? label.className : '',
        labelColor: labelStyle ? labelStyle.color : '',
        labelWeight: labelStyle ? labelStyle.fontWeight : '',
        rootColor: bodyBase ? bodyBase.color : '',
        bodyColor: body ? getComputedStyle(body).color : '',
      };
    }, { targetId, text });
  }

  try {
    await scenario.step('启动隔离本地服务（临时数据目录 + 无 Key 模拟模式）', async () => {
      server = await startLocalServer();
      assert.equal(server.health.ok, true);
      assert.equal(server.health.ai && server.health.ai.mode, 'mock');
      reporter.log(`  对照编辑隔离服务：${server.baseUrl}（数据目录 ${server.dataDir}）`);
    });
    if (scenario.failed) return;

    const baseUrl = server.baseUrl;
    context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
    page = await context.newPage();
    attachErrorCollectors(page, errors);
    scenario.setPage(page);
    await page.goto(`${baseUrl}/#/resume`, { waitUntil: 'load' });
    await waitVisible(page, '[data-testid="resume-view"]', 15000);

    await scenario.step('双栏对照：左侧 A4 预览 + 右侧对应编辑区，点击左侧段落定位，右侧编辑时左侧位置保持可见', async () => {
      const errStart = errors.length;
      await openPastePanel(page);
      await page.locator('[data-testid="resume-import-text"]').fill(SPLIT_TEXT);
      await page.locator('[data-testid="resume-import-parse"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]')?.value === '林知夏', null, { timeout: 20000 });
      await ensureSplitOpen(page);
      await waitVisible(page, '[data-testid="resume-draft-editor"]', 10000);
      const saveProfileResp = waitResponse(page, 'PUT', '/api/profile');
      await page.locator('[data-testid="profile-save"]').click();
      await waitResponseOk(saveProfileResp, '保存对照编辑测试经历库');
      const createResp = waitResponse(page, 'POST', '/api/resumes');
      await page.locator('[data-testid="resume-new"]').click();
      await waitResponseOk(createResp, '创建对照编辑测试简历');
      await waitVisible(page, '[data-testid="resume-editor"]', 15000);
      await waitVisible(page, '[data-testid="resume-format-toolbar"]', 10000);
      await waitVisible(page, '#resume-preview [data-edit-target="item:0:bullets:0"]', 10000);

      const layoutInfo = await page.evaluate(() => {
        const split = document.querySelector('[data-testid="resume-split-view"]');
        const left = document.querySelector('[data-testid="resume-preview-pane"]');
        const right = document.querySelector('[data-testid="resume-inline-editor-pane"]');
        const leftRect = left.getBoundingClientRect();
        const rightRect = right.getBoundingClientRect();
        const toolbar = document.querySelector('[data-testid="resume-format-toolbar"]');
        const preview = document.querySelector('#resume-preview');
        const editorText = document.querySelector('.resume-inline-editor-pane').innerText || '';
        const previewText = preview.textContent || '';
        return {
          splitDisplay: split ? getComputedStyle(split).display : '',
          gridColumns: split ? getComputedStyle(split).gridTemplateColumns : '',
          leftPosition: left ? getComputedStyle(left).position : '',
          leftRect: { left: leftRect.left, right: leftRect.right, width: leftRect.width, top: leftRect.top, bottom: leftRect.bottom },
          rightRect: { left: rightRect.left, right: rightRect.right, width: rightRect.width, top: rightRect.top, bottom: rightRect.bottom },
          toolbarVisible: Boolean(toolbar && toolbar.offsetParent !== null),
          toolbarTitle: toolbar ? toolbar.querySelector('.format-toolbar-title')?.textContent || '' : '',
          previewText,
          editorHasBrackets: editorText.includes('[[') || editorText.includes(']]'),
          previewHasBrackets: previewText.includes('[[') || previewText.includes(']]'),
          labelCount: preview.querySelectorAll('.resume-label').length,
          editorVisible: Boolean(document.querySelector('[data-testid="resume-editor"]')),
          legacyEmphasisCount: preview.querySelectorAll('[data-edit-target="item:0:bullets:2"] .resume-emphasis').length,
          legacyEmphasisText: preview.querySelector('[data-edit-target="item:0:bullets:2"] .resume-emphasis')?.textContent || '',
        };
      });
      assert.equal(layoutInfo.splitDisplay, 'grid');
      assert.equal(layoutInfo.gridColumns.split(' ').length, 2, `桌面应为左右两栏，实际列：${layoutInfo.gridColumns}`);
      assert.ok(layoutInfo.leftRect.width > 300 && layoutInfo.rightRect.width > 300, `左右两栏宽度应足够，实际 ${layoutInfo.leftRect.width}/${layoutInfo.rightRect.width}`);
      assert.ok(layoutInfo.leftRect.right <= layoutInfo.rightRect.left + 1, '左侧 A4 预览应在右侧编辑区左边');
      assert.equal(layoutInfo.leftPosition, 'sticky', '桌面左侧预览应粘性定位保持可见');
      assert.ok(layoutInfo.toolbarVisible, '正文格式工具栏应可见');
      assert.ok(layoutInfo.toolbarTitle.includes('正文格式'));
      assert.ok(layoutInfo.editorVisible, '右侧应显示可编辑的简历编辑区');
      assert.equal(layoutInfo.previewHasBrackets, false, '预览不应显示 [[ ]] 标记');
      assert.equal(layoutInfo.editorHasBrackets, false, '右侧编辑区不应显示或要求输入 [[ ]] 标记');
      assert.ok(layoutInfo.labelCount >= 2, '预览应独立渲染蓝色小标题');
      assert.equal(layoutInfo.legacyEmphasisCount, 1, '旧 [[重点]] 标记应兼容渲染为 .resume-emphasis');
      assert.equal(layoutInfo.legacyEmphasisText, '旧重点成果');

      // 点击左侧第二条要点，定位右侧对应富文本编辑行
      await page.locator(`#resume-preview [data-edit-target="${LINE1}"]`).click();
      await page.waitForFunction((targetId) => {
        const pane = document.querySelector('.resume-inline-editor-pane');
        const active = document.activeElement;
        return Boolean(pane && active && active.classList && active.classList.contains('rich-line') && active.dataset.editTarget === targetId);
      }, LINE1, { timeout: 10000 });
      const focusedInfo = await page.evaluate((targetId) => {
        const pane = document.querySelector('.resume-inline-editor-pane');
        const active = document.activeElement;
        const wrap = document.querySelector('#resume-preview');
        const target = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        const paneRect = pane.getBoundingClientRect();
        const wrapRect = wrap.getBoundingClientRect();
        const targetRect = target ? target.getBoundingClientRect() : null;
        const leftRect = document.querySelector('[data-testid="resume-preview-pane"]').getBoundingClientRect();
        return {
          activeTarget: active?.dataset?.editTarget || '',
          activeClass: active?.className || '',
          status: document.querySelector('[data-testid="format-status"]')?.textContent || '',
          leftInViewport: leftRect.top < window.innerHeight && leftRect.bottom > 0 && leftRect.left >= 0 && leftRect.right <= window.innerWidth,
          targetInPreviewViewport: Boolean(targetRect && targetRect.top >= wrapRect.top - 2 && targetRect.bottom <= wrapRect.bottom + 2),
          targetActiveSource: target ? target.classList.contains('is-active-source') : false,
          editorPaneInViewport: paneRect.top < window.innerHeight && paneRect.bottom > 0,
          activeInPane: Boolean(pane && active && pane.contains(active)),
        };
      }, LINE1);
      assert.equal(focusedInfo.activeTarget, LINE1, '点击左侧段落应聚焦右侧对应编辑行');
      assert.ok(focusedInfo.activeClass.includes('rich-line'));
      assert.ok(focusedInfo.activeInPane, '聚焦元素应位于右侧编辑区');
      assert.ok(focusedInfo.leftInViewport, '点击定位后左侧预览应保持可见');
      assert.ok(focusedInfo.targetInPreviewViewport, '左侧对应段落应在预览窗口可见');
      assert.ok(focusedInfo.targetActiveSource, '左侧对应段落应有高亮联动');
      assert.ok(focusedInfo.status.includes('已定位到右侧对应段落'));

      // 在右侧对应行末尾继续输入，左侧实时同步且对应段落保持可见
      await page.keyboard.type('（已核对）');
      await page.waitForFunction((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        return Boolean(root && (root.textContent || '').includes('（已核对）'));
      }, LINE1, { timeout: 10000 });
      const editInfo = await page.evaluate((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        const rich = document.querySelector(`.resume-inline-editor-pane .rich-line[data-edit-target="${targetId}"]`);
        const wrap = document.querySelector('#resume-preview');
        const wrapRect = wrap.getBoundingClientRect();
        const targetRect = root.getBoundingClientRect();
        const leftRect = document.querySelector('[data-testid="resume-preview-pane"]').getBoundingClientRect();
        return {
          previewText: root.textContent || '',
          richText: rich ? rich.textContent || '' : '',
          richHasBrackets: rich ? (rich.textContent || '').includes('[[') : true,
          targetVisible: targetRect.top >= wrapRect.top - 2 && targetRect.bottom <= wrapRect.bottom + 2,
          leftInViewport: leftRect.top < window.innerHeight && leftRect.bottom > 0,
          dirty: document.querySelector('[data-testid="resume-dirty-status"]')?.textContent || '',
        };
      }, LINE1);
      assert.ok(editInfo.previewText.includes('（已核对）'), '右侧修改应实时同步左侧预览');
      assert.ok(editInfo.richText.includes('（已核对）'));
      assert.equal(editInfo.richHasBrackets, false);
      assert.ok(editInfo.targetVisible, '右侧修改时左侧对应位置应保持可见');
      assert.ok(editInfo.leftInViewport, '右侧修改时左侧预览栏应保持可见');
      assert.ok(editInfo.dirty.includes('有未保存修改'));
      assertNoNewErrors(errors, errStart, '双栏对照定位与编辑');
    });
    if (scenario.failed) return;

    await scenario.step('选区格式：预览/编辑区独立切换加粗与下划线、组合、多处、重叠调整与取消，不显示标记', async () => {
      const errStart = errors.length;
      // 1) 预览选中部分文本加粗；再选中重叠范围加下划线，验证调整范围与同一条多处
      const sel1 = await selectTextInElement(page, `#resume-preview [data-edit-target="${LINE0}"]`, '梳理业务指标');
      assert.equal(sel1.ok, true, `应能在预览选中文本：${JSON.stringify(sel1)}`);
      await page.locator('[data-testid="format-bold"]').click();
      await page.waitForFunction((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        return Boolean(root && root.querySelector('.resume-bold') && root.querySelector('.resume-bold')?.textContent === '梳理业务指标');
      }, LINE0, { timeout: 10000 });
      const boldOnly = await styleOfFormattedText(LINE0, '梳理业务指标');
      assert.ok(boldOnly.found && boldOnly.fontWeight === '700', `加粗应生效：${JSON.stringify(boldOnly)}`);
      assert.equal(boldOnly.textDecoration.includes('underline'), false, '仅加粗时不应有下划线');
      assert.equal(boldOnly.color, 'rgb(61, 61, 61)', '加粗正文应保持深灰');
      assert.equal(boldOnly.labelColor, 'rgb(34, 63, 114)', '蓝色小标题应独立保持深蓝');
      assert.equal(boldOnly.labelWeight, '700');

      const sel2 = await selectTextInElement(page, `#resume-preview [data-edit-target="${LINE0}"]`, '业务指标与分析场景');
      assert.equal(sel2.ok, true, `应能选中重叠范围：${JSON.stringify(sel2)}`);
      await page.locator('[data-testid="format-underline"]').click();
      await page.waitForFunction((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        if (!root) return false;
        const html = root.innerHTML;
        return html.includes('resume-bold') && html.includes('resume-underline') && root.querySelectorAll('.resume-bold').length >= 2;
      }, LINE0, { timeout: 10000 });
      const overlap = await page.evaluate((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        const info = (selector) => Array.from(root.querySelectorAll(selector)).map((el) => ({ text: el.textContent, cls: el.className }));
        return {
          html: root.innerHTML,
          bold: info('.resume-bold'),
          underline: info('.resume-underline'),
          plain: root.textContent,
          label: root.querySelector('.resume-label')?.textContent || '',
          labelColor: root.querySelector('.resume-label') ? getComputedStyle(root.querySelector('.resume-label')).color : '',
        };
      }, LINE0);
      assert.ok(overlap.bold.some((x) => x.text === '梳理' && !x.cls.includes('resume-underline')), `重叠调整后应有仅加粗片段：${JSON.stringify(overlap)}`);
      assert.ok(overlap.bold.some((x) => x.text === '业务指标' && x.cls.includes('resume-underline')), '重叠范围应组合加粗+下划线');
      assert.ok(overlap.underline.some((x) => x.text === '与分析场景' && !x.cls.includes('resume-bold')), '重叠范围外应有仅下划线片段');
      assert.equal(overlap.label, 'AI产品需求与方案');
      assert.equal(overlap.labelColor, 'rgb(34, 63, 114)');
      const overlapColor = await styleOfFormattedText(LINE0, '业务指标');
      assert.equal(overlapColor.color, 'rgb(61, 61, 61)', '组合强调正文应保持深灰');
      assert.ok(overlapColor.fontWeight === '700' && overlapColor.textDecoration.includes('underline'));

      // 2) 选中整段清除，再重新组合加粗＋下划线（保持选区连续操作）
      const sel3 = await selectTextInElement(page, `#resume-preview [data-edit-target="${LINE0}"]`, '梳理业务指标与分析场景');
      assert.equal(sel3.ok, true);
      await page.locator('[data-testid="format-clear"]').click();
      await page.waitForFunction((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        return Boolean(root && root.querySelectorAll('.resume-bold, .resume-underline, .resume-emphasis').length === 0);
      }, LINE0, { timeout: 10000 });
      const cleared = await page.evaluate((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        return { text: root.textContent, label: root.querySelector('.resume-label')?.textContent || '', labelColor: getComputedStyle(root.querySelector('.resume-label')).color };
      }, LINE0);
      assert.ok(cleared.text.includes('梳理业务指标与分析场景'));
      assert.equal(cleared.label, 'AI产品需求与方案');
      assert.equal(cleared.labelColor, 'rgb(34, 63, 114)');

      const sel4 = await selectTextInElement(page, `#resume-preview [data-edit-target="${LINE0}"]`, '梳理业务指标与分析场景');
      assert.equal(sel4.ok, true);
      await page.locator('[data-testid="format-bold"]').click();
      await page.waitForFunction(() => (window.getSelection()?.toString() || '') === '梳理业务指标与分析场景', null, { timeout: 10000 });
      await page.locator('[data-testid="format-underline"]').click();
      await page.waitForFunction((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        const el = root ? root.querySelector('.resume-bold.resume-underline') : null;
        return Boolean(el && el.textContent === '梳理业务指标与分析场景');
      }, LINE0, { timeout: 10000 });
      const combined = await styleOfFormattedText(LINE0, '梳理业务指标与分析场景');
      assert.equal(combined.fontWeight, '700');
      assert.ok(combined.textDecoration.includes('underline'));
      assert.equal(combined.color, 'rgb(61, 61, 61)');
      assert.equal(combined.labelColor, 'rgb(34, 63, 114)');
      assert.ok(combined.html.includes('resume-emphasis'), '组合强调应保留 .resume-emphasis 类');

      // 3) 取消另一处（先下划线再加下划线取消），验证独立取消与用户手动取消保留
      const selB = await selectTextInElement(page, `#resume-preview [data-edit-target="${LINE0}"]`, '参与首期需求筛选');
      assert.equal(selB.ok, true);
      await page.locator('[data-testid="format-underline"]').click();
      await page.waitForFunction((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        return Boolean(root && Array.from(root.querySelectorAll('.resume-underline')).some((el) => el.textContent === '参与首期需求筛选'));
      }, LINE0, { timeout: 10000 });
      await page.waitForFunction(() => (window.getSelection()?.toString() || '') === '参与首期需求筛选', null, { timeout: 10000 });
      await page.locator('[data-testid="format-underline"]').click();
      await page.waitForFunction((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        if (!root) return false;
        const formattedText = Array.from(root.querySelectorAll('.resume-bold, .resume-underline, .resume-emphasis')).map((el) => el.textContent || '').join('|');
        return !formattedText.includes('参与首期需求筛选') && (root.textContent || '').includes('参与首期需求筛选');
      }, LINE0, { timeout: 10000 });

      // 4) 编辑区选中另一处片段加粗，验证编辑区选区与同一条多处
      const selEditor = await selectTextInElement(page, `.resume-inline-editor-pane .rich-line[data-edit-target="${LINE0}"]`, '设计指标查询链路');
      assert.equal(selEditor.ok, true, `应能在编辑区选中文本：${JSON.stringify(selEditor)}`);
      await page.locator('[data-testid="format-bold"]').click();
      await page.waitForFunction((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        const rich = document.querySelector(`.resume-inline-editor-pane .rich-line[data-edit-target="${targetId}"]`);
        return Boolean(root && rich && Array.from(root.querySelectorAll('.resume-bold')).some((el) => el.textContent === '设计指标查询链路') && rich.querySelector('[data-fmt="b"]'));
      }, LINE0, { timeout: 10000 });
      const multiInfo = await page.evaluate((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        const rich = document.querySelector(`.resume-inline-editor-pane .rich-line[data-edit-target="${targetId}"]`);
        const hidden = document.querySelector('textarea[data-bind="edit.item.bullets"]');
        const visibleTexts = [
          document.querySelector('#resume-preview').textContent || '',
          document.querySelector('.resume-inline-editor-pane').innerText || '',
        ];
        return {
          formatted: Array.from(root.querySelectorAll('.resume-bold, .resume-underline, .resume-emphasis')).map((el) => ({ text: el.textContent, cls: el.className })),
          richHtml: rich ? rich.innerHTML : '',
          richText: rich ? rich.textContent : '',
          hiddenValue: hidden ? hidden.value : '',
          hasBracketsVisible: visibleTexts.some((t) => t.includes('[[') || t.includes(']]')),
        };
      }, LINE0);
      assert.ok(multiInfo.formatted.some((x) => x.text === '梳理业务指标与分析场景' && x.cls.includes('resume-bold') && x.cls.includes('resume-underline')));
      assert.ok(multiInfo.formatted.some((x) => x.text === '设计指标查询链路' && x.cls.includes('resume-bold') && !x.cls.includes('resume-underline')));
      assert.equal(multiInfo.formatted.some((x) => (x.text || '').includes('参与首期需求筛选')), false, '已取消的片段不应被任何格式包裹');
      assert.ok(multiInfo.richHtml.includes('data-fmt="bu"') && multiInfo.richHtml.includes('data-fmt="b"'));
      assert.ok(multiInfo.hiddenValue.includes('[[bu:梳理业务指标与分析场景]]'));
      assert.ok(multiInfo.hiddenValue.includes('[[b:设计指标查询链路]]'));
      assert.equal(multiInfo.hiddenValue.includes('参与首期需求筛选]]'), false, '取消后存储中不应残留该片段标记');
      assert.equal(multiInfo.hasBracketsVisible, false, '预览与编辑区不应显示标记');
      assertNoNewErrors(errors, errStart, '选区格式切换');
    });
    if (scenario.failed) return;

    await scenario.step('保存/刷新/自动适配/PDF 一致，旧重点兼容，手动取消不被自动规则覆盖', async () => {
      const errStart = errors.length;
      const saveResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveResp, '保存格式后的简历');
      await page.waitForFunction(() => {
        const status = document.querySelector('[data-testid="resume-dirty-status"]');
        return Boolean(status && status.textContent.includes('已保存'));
      }, null, { timeout: 10000 });
      const layoutBefore = await page.evaluate(() => ({
        font: document.querySelector('[data-testid="layout-font-size"]')?.value || '',
        pageStatus: document.querySelector('[data-testid="resume-page-status"]')?.textContent || '',
        paperHeight: document.querySelector('#resume-preview .resume-paper')?.offsetHeight || 0,
      }));
      assert.ok(Number(layoutBefore.font) > 9.5, `导入后应自动适配字号，实际 ${layoutBefore.font}`);
      assert.ok(layoutBefore.pageStatus.includes('单页范围内'));
      assert.ok(layoutBefore.paperHeight <= 1124.5);

      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await page.locator('[data-testid="resume-item"]').first().click();
      await waitVisible(page, '[data-testid="resume-editor"]', 15000);
      await waitVisible(page, `#resume-preview [data-edit-target="${LINE0}"]`, 10000);

      const persisted = await page.evaluate(({ line0, line1, line2 }) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${line0}"]`);
        const one = root ? root.querySelector('.resume-bold.resume-underline') : null;
        const boldOnly = root ? Array.from(root.querySelectorAll('.resume-bold')).find((el) => el.textContent === '设计指标查询链路') : null;
        const formattedText = root ? Array.from(root.querySelectorAll('.resume-bold, .resume-underline, .resume-emphasis')).map((el) => el.textContent || '').join('|') : '';
        const legacy = document.querySelector(`#resume-preview [data-edit-target="${line2}"] .resume-emphasis`);
        const label = root ? root.querySelector('.resume-label') : null;
        const rich = document.querySelector(`.resume-inline-editor-pane .rich-line[data-edit-target="${line0}"]`);
        const hidden = document.querySelector('textarea[data-bind="edit.item.bullets"]');
        const allText = [
          document.querySelector('#resume-preview')?.textContent || '',
          document.querySelector('.resume-inline-editor-pane')?.innerText || '',
          document.querySelector('#print-root')?.textContent || '',
        ];
        return {
          line1Text: document.querySelector(`#resume-preview [data-edit-target="${line1}"]`)?.textContent || '',
          combinedText: one ? one.textContent : '',
          combinedColor: one ? getComputedStyle(one).color : '',
          combinedWeight: one ? getComputedStyle(one).fontWeight : '',
          combinedDecoration: one ? getComputedStyle(one).textDecorationLine : '',
          boldOnly: Boolean(boldOnly),
          canceledStillPlain: !formattedText.includes('参与首期需求筛选'),
          labelColor: label ? getComputedStyle(label).color : '',
          labelText: label ? label.textContent : '',
          legacyText: legacy ? legacy.textContent : '',
          legacyStyle: legacy ? getComputedStyle(legacy) : null,
          richText: rich ? rich.textContent || '' : '',
          richHasBrackets: rich ? (rich.textContent || '').includes('[[') : true,
          hiddenValue: hidden ? hidden.value : '',
          hasBracketsVisible: allText.some((t) => t.includes('[[') || t.includes(']]')),
          font: document.querySelector('[data-testid="layout-font-size"]')?.value || '',
          pageStatus: document.querySelector('[data-testid="resume-page-status"]')?.textContent || '',
          paperHeight: document.querySelector('#resume-preview .resume-paper')?.offsetHeight || 0,
          printBoldCount: document.querySelectorAll('#print-root .resume-bold').length,
          printUnderlineCount: document.querySelectorAll('#print-root .resume-underline').length,
          printEmphasisCount: document.querySelectorAll('#print-root .resume-emphasis').length,
          printLabelCount: document.querySelectorAll('#print-root .resume-label').length,
          printText: document.querySelector('#print-root')?.textContent || '',
          splitColumns: getComputedStyle(document.querySelector('[data-testid="resume-split-view"]')).gridTemplateColumns,
        };
      }, { line0: LINE0, line1: LINE1, line2: LINE2 });
      assert.ok(persisted.line1Text.includes('（已核对）'), '刷新后右侧输入内容应保留');
      assert.equal(persisted.combinedText, '梳理业务指标与分析场景');
      assert.equal(persisted.combinedColor, 'rgb(61, 61, 61)');
      assert.equal(persisted.combinedWeight, '700');
      assert.ok(persisted.combinedDecoration.includes('underline'));
      assert.equal(persisted.boldOnly, true);
      assert.equal(persisted.canceledStillPlain, true, '保存刷新后手动取消的片段应保持无格式');
      assert.equal(persisted.labelText, 'AI产品需求与方案');
      assert.equal(persisted.labelColor, 'rgb(34, 63, 114)');
      assert.equal(persisted.legacyText, '旧重点成果', '旧重点标记刷新后应继续渲染');
      assert.equal(persisted.richHasBrackets, false);
      assert.equal(persisted.hasBracketsVisible, false, '刷新后预览/编辑区/打印区均不应显示标记');
      assert.ok(persisted.hiddenValue.includes('[[bu:梳理业务指标与分析场景]]'));
      assert.ok(persisted.hiddenValue.includes('[[b:设计指标查询链路]]'));
      assert.ok(persisted.hiddenValue.includes('[[旧重点成果]]'), '旧重点标记应保持原样兼容');
      assert.ok(Number(persisted.font) > 9.5, '刷新后自动适配字号应保持');
      assert.ok(persisted.pageStatus.includes('单页范围内'));
      assert.ok(persisted.paperHeight <= 1124.5);
      assert.ok(persisted.splitColumns.split(' ').length === 2, '刷新后仍保持桌面双栏');

      // 初始渲染与打印区克隆同步
      await page.evaluate(() => { window.dispatchEvent(new Event('jobflow:prepare-print')); });
      await page.waitForTimeout(150);
      const printInfo = await page.evaluate((line0) => {
        const printRoot = document.querySelector('#print-root');
        const target = printRoot ? printRoot.querySelector(`[data-edit-target="${line0}"]`) : null;
        return {
          targetHtml: target ? target.innerHTML : '',
          boldCount: printRoot ? printRoot.querySelectorAll('.resume-bold').length : 0,
          underlineCount: printRoot ? printRoot.querySelectorAll('.resume-underline').length : 0,
          emphasisCount: printRoot ? printRoot.querySelectorAll('.resume-emphasis').length : 0,
          labelCount: printRoot ? printRoot.querySelectorAll('.resume-label').length : 0,
          hasBrackets: (printRoot?.textContent || '').includes('[['),
        };
      }, LINE0);
      assert.ok(printInfo.targetHtml.includes('resume-bold') && printInfo.targetHtml.includes('resume-underline'), '打印克隆应保留加粗/下划线结构');
      assert.ok(printInfo.boldCount >= 2 && printInfo.underlineCount >= 1 && printInfo.emphasisCount >= 1 && printInfo.labelCount >= 2);
      assert.equal(printInfo.hasBrackets, false);

      const pdfBuffer = Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }));
      const pdfInfo = await inspectPdf(pdfBuffer);
      reporter.log(`  左右对照编辑 PDF：${pdfInfo.pages} 页，${pdfInfo.width}×${pdfInfo.height} pt`);
      assert.equal(pdfInfo.pages, 1, '格式修改后短简历仍应为 1 页 A4');
      assert.ok(pdfInfo.width > 590 && pdfInfo.width < 600 && pdfInfo.height > 838 && pdfInfo.height < 845, 'PDF 页面应为 A4');
      assert.ok(pdfInfo.normalizedText.includes('梳理业务指标与分析场景'), 'PDF 应包含加粗+下划线片段');
      assert.ok(pdfInfo.normalizedText.includes('设计指标查询链路'), 'PDF 应包含编辑区新增的加粗片段');
      assert.ok(pdfInfo.normalizedText.includes('旧重点成果'), 'PDF 应包含旧重点标记片段');
      assert.ok(pdfInfo.normalizedText.includes('已核对'), 'PDF 应包含右侧直接编辑追加的文字');
      assert.equal(pdfInfo.normalizedText.includes('[[') || pdfInfo.normalizedText.includes(']]'), false, 'PDF 不应包含标记符号');

      // 保存后再次手动取消加粗+下划线并刷新：取消结果保留，不被标签等自动规则覆盖
      const selCancel = await selectTextInElement(page, `#resume-preview [data-edit-target="${LINE0}"]`, '梳理业务指标与分析场景');
      assert.equal(selCancel.ok, true);
      await page.locator('[data-testid="format-clear"]').click();
      await page.waitForFunction((targetId) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${targetId}"]`);
        return Boolean(root && Array.from(root.querySelectorAll('.resume-bold, .resume-underline, .resume-emphasis')).every((el) => (el.textContent || '') !== '梳理业务指标与分析场景'));
      }, LINE0, { timeout: 10000 });
      const saveCancelResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveCancelResp, '保存手动取消格式后的简历');
      await page.evaluate(() => { window.dispatchEvent(new Event('jobflow:prepare-print')); });
      await page.waitForFunction(() => {
        const printRoot = document.querySelector('#print-root');
        return Boolean(printRoot && !(printRoot.textContent || '').includes('[[bu:梳理业务指标与分析场景]]'));
      }, null, { timeout: 5000 }).catch(() => {});
      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await page.locator('[data-testid="resume-item"]').first().click();
      await waitVisible(page, '[data-testid="resume-editor"]', 15000);
      await waitVisible(page, `#resume-preview [data-edit-target="${LINE0}"]`, 10000);
      const afterCancel = await page.evaluate(({ line0, line2 }) => {
        const root = document.querySelector(`#resume-preview [data-edit-target="${line0}"]`);
        const formatted = root ? Array.from(root.querySelectorAll('.resume-bold, .resume-underline, .resume-emphasis')).map((el) => el.textContent || '') : [];
        const label = root ? root.querySelector('.resume-label') : null;
        const legacy = document.querySelector(`#resume-preview [data-edit-target="${line2}"] .resume-emphasis`);
        const hidden = document.querySelector('textarea[data-bind="edit.item.bullets"]');
        return {
          text: root ? root.textContent : '',
          formattedText: formatted.join('|'),
          labelText: label ? label.textContent : '',
          labelColor: label ? getComputedStyle(label).color : '',
          labelWeight: label ? getComputedStyle(label).fontWeight : '',
          legacyText: legacy ? legacy.textContent : '',
          hiddenValue: hidden ? hidden.value : '',
          hasBracketsVisible: ((document.querySelector('#resume-preview')?.textContent || '') + (document.querySelector('.resume-inline-editor-pane')?.innerText || '')).includes('[['),
        };
      }, { line0: LINE0, line2: LINE2 });
      assert.ok(afterCancel.text.includes('梳理业务指标与分析场景'), '取消格式后正文原文应保留');
      assert.equal(afterCancel.formattedText.includes('梳理业务指标与分析场景'), false, '刷新后手动取消结果应保留，不应被自动规则覆盖');
      assert.ok(afterCancel.hiddenValue.includes('[[b:设计指标查询链路]]'), '取消一个片段不应影响同一条其他位置的格式');
      assert.equal(afterCancel.hiddenValue.includes('[[bu:梳理业务指标与分析场景]]'), false);
      assert.ok(afterCancel.hiddenValue.includes('[[旧重点成果]]'), '手动取消不应破坏旧重点标记');
      assert.equal(afterCancel.labelText, 'AI产品需求与方案');
      assert.equal(afterCancel.labelColor, 'rgb(34, 63, 114)');
      assert.equal(afterCancel.labelWeight, '700', '正文手动取消不影响蓝色小标题独立样式');
      assert.equal(afterCancel.legacyText, '旧重点成果');
      assert.equal(afterCancel.hasBracketsVisible, false);
      assertNoNewErrors(errors, errStart, '保存刷新 PDF 与手动取消');
    });
    if (scenario.failed) return;

    await scenario.step('左右对照编辑流程全程无 console/page 错误', async () => {
      assert.deepEqual(errors, [], `存在 console/page 错误：${errors.join(' | ')}`);
    });
  } catch (err) {
    reporter.log(`[左右对照编辑] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[左右对照编辑] 未预期异常', err);
  } finally {
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (server) await server.close(); } catch { /* ignore */ }
  }
}

async function runDynamicSectionsScenario({ browser, reporter }) {
  const scenario = createScenario({ reporter, title: '版式还原与动态章节' });
  const errors = [];
  let server = null;
  let context = null;
  let page = null;

  const advance = (text, size = 10) => Array.from(String(text)).length * size;
  const lines = [
    { text: '林知夏', x: 42, y: 790, fontSize: 21, bold: true },
    { text: '求职意向：', x: 42, y: 770, fontSize: 10 },
    { text: 'AI 产品实习生', x: 130, y: 770, fontSize: 10 },
    { text: '电话：138-0000-0000', x: 42, y: 754, fontSize: 10 },
    { text: '邮箱：linzhixia@example.com', x: 260, y: 754, fontSize: 10 },
    { text: '个人优势', x: 70, y: 718, fontSize: 13, bold: true },
    { text: '具备扎实的数据分析能力，', x: 42, y: 698, fontSize: 10, bold: true },
    { text: '能推动指标落地。', x: 42 + advance('具备扎实的数据分析能力，') + 3, y: 698, fontSize: 10 },
    { text: '主导数据看板项目，', x: 42, y: 682, fontSize: 10, bold: true },
    { text: '提升评审效率。', x: 42 + advance('主导数据看板项目，') + 3, y: 682, fontSize: 10, underline: true },
    { text: '校园经历', x: 70, y: 648, fontSize: 13, bold: true },
    { columns: [
      { text: '2023.09 – 2024.06', x: 42, y: 631, fontSize: 9.5, bold: true },
      { text: '示例大学', x: 200, y: 631, fontSize: 9.5, bold: true },
      { text: '学生会部长', x: 360, y: 631, fontSize: 9.5, bold: true }
    ] },
    { text: '组织 3 场校园活动，参与人数 200+。', x: 42, y: 613, fontSize: 10 },
    { text: '工作经历', x: 70, y: 578, fontSize: 13, bold: true },
    { columns: [
      { text: '2024.01 – 2024.06', x: 42, y: 561, fontSize: 9.5, bold: true },
      { text: '示例科技', x: 200, y: 561, fontSize: 9.5, bold: true },
      { text: '产品实习生', x: 360, y: 561, fontSize: 9.5, bold: true }
    ] },
    { text: 'AI产品需求与方案', x: 42, y: 543, fontSize: 10, bold: true },
    { text: '负责需求调研与原型设计，覆盖 Bad Case复盘与Client Portal体验，推动功能上线。', x: 42 + advance('AI产品需求与方案') + 3, y: 543, fontSize: 10 },
    { text: '获奖经历', x: 70, y: 508, fontSize: 13, bold: true },
    { text: '校级一等奖学金；优秀学生干部。', x: 42, y: 490, fontSize: 10 },
    { text: '项目经历', x: 70, y: 455, fontSize: 13, bold: true },
    { columns: [
      { text: '2023.02 – 2023.05', x: 42, y: 438, fontSize: 9.5, bold: true },
      { text: '数据看板助手', x: 200, y: 438, fontSize: 9.5, bold: true },
      { text: '项目负责人', x: 360, y: 438, fontSize: 9.5, bold: true }
    ] },
    { text: '设计首页视角成长看板，服务龙腾出行数据问答，15人试用。', x: 42, y: 420, fontSize: 10 },
    { text: '教育经历', x: 70, y: 385, fontSize: 13, bold: true },
    { columns: [
      { text: '2020.09 – 2024.06', x: 42, y: 368, fontSize: 9.5, bold: true },
      { text: '示例大学', x: 200, y: 368, fontSize: 9.5, bold: true },
      { text: '信息管理与信息系统 本科', x: 360, y: 368, fontSize: 9.5, bold: true }
    ] },
    { text: '主修数据库原理与统计学。', x: 42, y: 350, fontSize: 10 },
    { text: '专业技能', x: 70, y: 315, fontSize: 13, bold: true },
    { text: '平台与技术', x: 42, y: 297, fontSize: 10, bold: true },
    { text: 'Java、Spring Boot、MySQL', x: 42 + advance('平台与技术') + 3, y: 297, fontSize: 10 },
    { text: '工具与协作', x: 42, y: 279, fontSize: 10, bold: true },
    { text: 'Git、Docker', x: 42 + advance('工具与协作') + 3, y: 279, fontSize: 10 },
    { text: '数据分析', x: 42, y: 261, fontSize: 10, bold: true },
    { text: 'Excel、SQL、Python', x: 42 + advance('数据分析') + 3, y: 261, fontSize: 10 }
  ];
  const fixturePdf = buildChinesePdf({
    pages: [{ lines }],
    images: [{
      index: 1,
      page: 1,
      width: 480,
      height: 300,
      color: [210, 140, 110],
      x: 420,
      y: 700,
      w: 120,
      h: 80,
      clip: { x: 450, y: 705, w: 60, h: 75 }
    }]
  });
  const PASTE_WARN_TEXT = [
    '姓名：顾清和',
    '求职意向：AI 产品实习生',
    '个人简介：工作经历',
    '电话：13900000000 guqinghe@example.com',
    '具备良好的数据分析能力，能独立完成需求调研。',
    '个人优势',
    '工作经历',
    '项目经历',
    '教育经历',
    '专业技能'
  ].join('\n');
  const EXPECTED_TITLES = ['个人优势', '校园经历', '工作经历', '获奖经历', '项目经历', '教育经历', '专业技能'];

  try {
    await scenario.step('启动隔离本地服务（版式还原场景）', async () => {
      server = await startLocalServer();
      assert.equal(server.health.ok, true);
      reporter.log(`  版式还原隔离服务：${server.baseUrl}（数据目录 ${server.dataDir}）`);
    });
    if (scenario.failed) return;
    context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' });
    page = await context.newPage();
    attachErrorCollectors(page, errors);
    scenario.setPage(page);
    await page.goto(`${server.baseUrl}/#/resume`, { waitUntil: 'load' });
    await waitVisible(page, '[data-testid="resume-view"]', 15000);

    await scenario.step('粘贴导入：电话邮箱粘连/摘要混入标题/空节/未归属正文 → 保留正文并显示本机核对提示', async () => {
      const errStart = errors.length;
      await openPastePanel(page);
      await page.locator('[data-testid="resume-import-text"]').fill(PASTE_WARN_TEXT);
      await page.locator('[data-testid="resume-import-parse"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]')?.value === '顾清和', null, { timeout: 15000 });
      const info = await page.evaluate(() => {
        const warningNodes = Array.from(document.querySelectorAll('.resume-import-warnings')).filter((el) => !el.hidden);
        const head = document.querySelector('#resume-preview .resume-header');
        const summaryLines = Array.from(document.querySelectorAll('#resume-preview .resume-summary-line')).map((el) => el.textContent.trim());
        const customLines = Array.from(document.querySelectorAll('#resume-preview .resume-custom-line')).map((el) => el.textContent.trim());
        const sections = Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim());
        return {
          phone: document.querySelector('[data-testid="profile-form"] [data-bind="basic.phone"]')?.value || '',
          email: document.querySelector('[data-testid="profile-form"] [data-bind="basic.email"]')?.value || '',
          summary: document.querySelector('[data-testid="profile-form"] [data-bind="basic.summary"]')?.value || '',
          warningsText: warningNodes.map((el) => el.textContent).join('\n'),
          customLines,
          summaryLines,
          sections,
          headerNoPhoto: Boolean(document.querySelector('#resume-preview .resume-header.has-no-photo')),
          nameFontSize: parseFloat(getComputedStyle(document.querySelector('#resume-preview .name-panel h1')).fontSize) || 0,
          headerMarginBottom: parseFloat(getComputedStyle(document.querySelector('#resume-preview .resume-header')).marginBottom) || 0,
          contactMarginTop: parseFloat(getComputedStyle(document.querySelector('#resume-preview .resume-contact')).marginTop) || 0,
          namePanelGap: parseFloat(getComputedStyle(document.querySelector('#resume-preview .name-panel')).gap) || 0,
          horizontalAlign: (() => {
            const header = document.querySelector('#resume-preview .resume-header')?.getBoundingClientRect();
            const blocks = Array.from(document.querySelectorAll('#resume-preview .resume-section-content')).map((el) => el.getBoundingClientRect());
            if (!header || !blocks.length) return { left: 0, right: 0 };
            return {
              left: Math.max(...blocks.map((r) => Math.abs(r.left - header.left))),
              right: Math.max(...blocks.map((r) => Math.abs(r.right - header.right)))
            };
          })(),
          desktopSummary: document.querySelector('[data-testid="resume-import-text"]')?.value || ''
        };
      });
      assert.equal(info.phone, '13900000000', '粘连的电话应拆分保存');
      assert.equal(info.email, 'guqinghe@example.com', '粘连的邮箱应拆分保存');
      assert.equal(info.summary.trim(), '', '混入摘要的章节标题应移出');
      assert.ok(info.warningsText.includes('未归类正文'), `应提示未归类正文被保留，实际：${info.warningsText}`);
      assert.ok(info.warningsText.includes('摘要中混入章节标题'), '应提示摘要中混入章节标题');
      assert.ok(info.warningsText.includes('粘连') || info.warningsText.includes('拆分'), '应提示电话邮箱粘连已拆分');
      assert.ok(info.customLines.some((t) => t.includes('具备良好的数据分析能力')), '未归属正文应保留在自定义章节中');
      assert.ok(info.summaryLines.every((t) => !['个人优势', '工作经历', '项目经历', '教育经历', '专业技能'].includes(t)), '摘要不应渲染章节标题');
      assert.deepEqual(info.sections, ['未归类正文'], '空的常规章节不应出现在预览中');
      assert.ok(info.headerNoPhoto, '无照片时预览页头应收起占位');
      assert.ok(info.nameFontSize >= 40 && info.nameFontSize <= 43, `姓名字号应约 31pt（30-32pt），实际 ${info.nameFontSize}px`);
      assert.ok(info.headerMarginBottom >= 20 && info.headerMarginBottom <= 27, `无照片联系方式到章节应约 36-44px@150dpi（约 23-24px CSS），实际 ${info.headerMarginBottom}px`);
      assert.ok(info.contactMarginTop >= 6.5 && info.contactMarginTop <= 9, `姓名到联系方式应约 14-18px@150dpi，实际 contact margin ${info.contactMarginTop}px`);
      assert.ok(info.namePanelGap >= 0.4 && info.namePanelGap <= 1.2, `姓名面板小间距应固定，实际 ${info.namePanelGap}px`);
      assert.ok(info.horizontalAlign.left <= 1 && info.horizontalAlign.right <= 1, `无照片正文/标题左右边界应与页头对齐，实际 ${JSON.stringify(info.horizontalAlign)}`);
      assert.equal(info.desktopSummary.includes('[['), false, '粘贴文本框不显示格式标记');
      assertNoNewErrors(errors, errStart, '粘贴导入校验回退');
    });
    if (scenario.failed) return;

    await scenario.step('上传合成 PDF：可见裁切头像自动填入、原始顺序/自定义章节/粗体下划线还原 → 预览与单页 PDF', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="resume-upload-file"]').setInputFiles({
        name: '虚构-林知夏.pdf',
        mimeType: 'application/pdf',
        buffer: fixturePdf
      });
      await page.waitForFunction(() => document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]')?.value === '林知夏', null, { timeout: 25000 });
      await page.waitForFunction(() => {
        const img = document.querySelector('#resume-preview .resume-photo');
        return Boolean(img && img.src.startsWith('data:image/') && img.complete && img.naturalWidth > 0);
      }, null, { timeout: 10000 });
      await page.waitForTimeout(200);
      const info = await page.evaluate(() => {
        const warningNodes = Array.from(document.querySelectorAll('.resume-import-warnings')).filter((el) => !el.hidden);
        const preview = document.querySelector('#resume-preview');
        const titleEls = Array.from(preview.querySelectorAll('.resume-section-title h3')).map((el) => el.textContent.trim());
        const entriesBySection = {};
        for (const sec of preview.querySelectorAll('.resume-section')) {
          const t = sec.querySelector('.resume-section-title h3')?.textContent.trim() || '';
          entriesBySection[t] = {
            entries: sec.querySelectorAll('.resume-entry').length,
            bullets: Array.from(sec.querySelectorAll('.resume-entry')).map((e) => e.querySelectorAll('li').length),
            lines: Array.from(sec.querySelectorAll('.resume-custom-line')).map((l) => l.textContent.trim())
          };
        }
        const summaryLines = Array.from(preview.querySelectorAll('.resume-summary-line')).map((el) => el.textContent.trim());
        const skillRows = Array.from(preview.querySelectorAll('.resume-skill-line')).map((row) => ({
          label: row.querySelector('.resume-subtitle')?.textContent.trim() || '',
          content: row.querySelector('.resume-skill-content')?.textContent.trim() || ''
        }));
        const header = preview.querySelector('.resume-header');
        const photo = preview.querySelector('.resume-photo');
        const frame = preview.querySelector('.resume-photo-frame');
        const textarea = document.querySelector('[data-testid="resume-import-text"]');
        const paper = preview.querySelector('.resume-paper');
        const paperRect = paper ? paper.getBoundingClientRect() : null;
        const paperScale = paper && paper.offsetWidth ? paperRect.width / paper.offsetWidth : 1;
        const firstHeading = preview.querySelector('.resume-entry-heading');
        const firstOrg = firstHeading ? firstHeading.querySelector(':scope > strong') : null;
        const headingCols = firstHeading ? getComputedStyle(firstHeading).gridTemplateColumns.split(' ').map((v) => parseFloat(v) || 0) : [];
        const headingGap = firstHeading ? (parseFloat(getComputedStyle(firstHeading).columnGap) || 0) : 0;
        const orgRelCss = firstOrg && firstHeading ? (firstOrg.getBoundingClientRect().left - firstHeading.getBoundingClientRect().left) / paperScale : 0;
        const subtitleEls = Array.from(preview.querySelectorAll('.resume-subtitle'));
        const underlineEls = Array.from(preview.querySelectorAll('.resume-underline, .resume-emphasis'));
        const nowrapEls = Array.from(preview.querySelectorAll('.resume-nowrap'));
        return {
          titles: titleEls,
          entriesBySection,
          summaryLines,
          summaryText: Array.from(preview.querySelectorAll('.resume-summary-line')).map((el) => el.textContent || '').join(' '),
          skillRows,
          hasCoreSkillLabel: (preview.textContent || '').includes('核心技能'),
          nameFontSize: parseFloat(getComputedStyle(preview.querySelector('.name-panel h1')).fontSize) || 0,
          headerMarginBottom: parseFloat(getComputedStyle(header).marginBottom) || 0,
          contactMarginTop: parseFloat(getComputedStyle(preview.querySelector('.resume-contact')).marginTop) || 0,
          sectionTitleFontSize: parseFloat(getComputedStyle(preview.querySelector('.resume-section-title h3')).fontSize) || 0,
          orgRelCss,
          headingCols,
          headingGap,
          entryPeriods: Array.from(preview.querySelectorAll('.resume-entry-heading > span')).map((el) => el.textContent.trim()),
          dateDashSpans: Array.from(preview.querySelectorAll('.resume-date-dash')).map((el) => ({
            text: el.textContent,
            display: getComputedStyle(el).display,
            marginLeft: parseFloat(getComputedStyle(el).marginLeft) || 0,
            marginRight: parseFloat(getComputedStyle(el).marginRight) || 0
          })),
          subtitleInfo: subtitleEls.map((el) => ({
            text: (el.textContent || '').trim(),
            color: getComputedStyle(el).color,
            fontWeight: getComputedStyle(el).fontWeight,
            marginRight: parseFloat(getComputedStyle(el).marginRight) || 0,
            fontSize: parseFloat(getComputedStyle(el).fontSize) || 0
          })),
          underlineInfo: underlineEls.map((el) => ({
            color: getComputedStyle(el).color,
            decoration: getComputedStyle(el).textDecorationLine
          })),
          nowrapInfo: nowrapEls.map((el) => ({ text: el.textContent, whiteSpace: getComputedStyle(el).whiteSpace })),
          photoFrame: frame ? {
            width: frame.offsetWidth,
            height: frame.offsetHeight,
            borderTopWidth: parseFloat(getComputedStyle(frame).borderTopWidth) || 0,
            borderLeftWidth: parseFloat(getComputedStyle(frame).borderLeftWidth) || 0,
            objectFit: photo ? getComputedStyle(photo).objectFit : '',
            objectPosition: photo ? getComputedStyle(photo).objectPosition : ''
          } : null,
          horizontalAlign: (() => {
            const h = preview.querySelector('.resume-header')?.getBoundingClientRect();
            const blocks = Array.from(preview.querySelectorAll('.resume-section-content')).map((el) => el.getBoundingClientRect());
            if (!h || !blocks.length) return { left: 0, right: 0 };
            return {
              left: Math.max(...blocks.map((r) => Math.abs(r.left - h.left))),
              right: Math.max(...blocks.map((r) => Math.abs(r.right - h.right)))
            };
          })(),
          boldCount: preview.querySelectorAll('.resume-bold').length,
          underlineCount: preview.querySelectorAll('.resume-underline, .resume-emphasis').length,
          markersVisible: (preview.textContent || '').includes('[['),
          textareaHasMarkers: Boolean(textarea && textarea.value.includes('[[')),
          photo: {
            srcPrefix: (photo?.getAttribute('src') || '').slice(0, 22),
            naturalWidth: photo?.naturalWidth || 0,
            headerNoPhoto: Boolean(header?.classList.contains('has-no-photo')),
            profilePhotoPrefix: (document.querySelector('[data-testid="profile-photo-preview"]')?.getAttribute('src') || '').slice(0, 22),
            candidateHidden: document.querySelector('[data-testid="import-photo-candidate"]')?.hasAttribute('hidden') !== false
          },
          uploadStatus: document.querySelector('[data-testid="resume-upload-status"]')?.textContent || '',
          warningVisibleCount: warningNodes.length,
          customTitles: Array.from(document.querySelectorAll('#profile-custom-sections .custom-section-title')).map((el) => el.value),
          sectionOrder: Array.from(document.querySelectorAll('#profile-custom-sections .custom-section-card')).length,
          pageStatus: document.querySelector('[data-testid="resume-page-status"]')?.textContent || '',
          paperHeight: preview.querySelector('.resume-paper')?.offsetHeight || 0,
          font: document.querySelector('[data-testid="layout-font-size"]')?.value || '',
          phone: document.querySelector('[data-testid="profile-form"] [data-bind="basic.phone"]')?.value || ''
        };
      });
      assert.deepEqual(info.titles, EXPECTED_TITLES, '预览章节应按原简历顺序渲染并包含自定义章节');
      assert.equal(info.summaryLines.length, 2, '两段个人优势应分离保留');
      assert.ok(info.summaryText.includes('具备扎实的数据分析能力') && info.summaryText.includes('主导数据看板项目'));
      assert.equal(info.summaryLines.some((t) => EXPECTED_TITLES.includes(t)), false);
      assert.equal(info.entriesBySection['校园经历'].entries, 1);
      assert.equal(info.entriesBySection['校园经历'].entries, 1);
      assert.equal(info.entriesBySection['工作经历'].entries, 1);
      assert.equal(info.entriesBySection['获奖经历'].lines.length, 1);
      assert.ok(info.entriesBySection['获奖经历'].lines[0].includes('校级一等奖学金'));
      assert.equal(info.entriesBySection['项目经历'].entries, 1);
      assert.equal(info.entriesBySection['教育经历'].entries, 1);
      assert.ok(info.boldCount >= 3, '加粗格式应渲染为样式而非标记');
      assert.ok(info.underlineCount >= 1, '下划线格式应渲染为样式而非标记');
      assert.equal(info.markersVisible, false, '预览不应显示 [[ ]] 标记');
      assert.equal(info.hasCoreSkillLabel, false, '三行技能小标题不应被合并成「核心技能」');
      assert.deepEqual(info.skillRows, [
        { label: '平台与技术', content: 'Java、Spring Boot、MySQL' },
        { label: '工具与协作', content: 'Git、Docker' },
        { label: '数据分析', content: 'Excel、SQL、Python' }
      ], '技能章节应保留原稿三行粗体小标题+正文');
      assert.ok(info.nameFontSize >= 40 && info.nameFontSize <= 43, `有照片时姓名字号应约 31pt（30-32pt），实际 ${info.nameFontSize}px`);
      assert.ok(info.headerMarginBottom <= 6, `有照片页头与下方章节间距应收紧，实际 ${info.headerMarginBottom}px`);
      assert.ok(info.contactMarginTop >= 6.5 && info.contactMarginTop <= 9, `有照片姓名到联系方式应约 14-18px@150dpi，实际 contact margin ${info.contactMarginTop}px`);
      assert.ok(info.sectionTitleFontSize >= 16 && info.sectionTitleFontSize <= 18, `章节标题应略收小（约 12.5pt），实际 ${info.sectionTitleFontSize}px`);
      assert.equal(info.headingCols.length, 3, '经历标题应保持三列网格');
      assert.ok(Math.abs(info.headingCols[0] / info.headingCols[2] - 1.234) <= 0.02 && Math.abs(info.headingCols[1] / info.headingCols[2] - 1.4) <= 0.02, `单位列网格比例应校准为 1.234fr/1.4fr/1fr，实际 ${JSON.stringify(info.headingCols)}`);
      assert.ok(Math.abs(info.orgRelCss - (info.headingCols[0] + info.headingGap)) <= 1, '单位列应准确落在网格第二列起点');
      assert.ok(info.entryPeriods.includes('2023.09–2024.06') && info.entryPeriods.includes('2024.01–2024.06'), `日期应使用原连接线且前后无空格，实际 ${JSON.stringify(info.entryPeriods)}`);
      assert.ok(info.entryPeriods.every((p) => !/\s/.test(p)), `日期不应带多余空格，实际 ${JSON.stringify(info.entryPeriods)}`);
      assert.equal(info.dateDashSpans.length, 4, `合成 PDF 四条教育/校园短横日期应使用视觉收紧 span，实际 ${JSON.stringify(info.dateDashSpans)}`);
      assert.ok(info.dateDashSpans.every((x) => x.text === '–' && x.display === 'inline-block' && x.marginLeft < 0 && x.marginRight < 0), `短横收紧应仅通过样式负边距实现且不改文字：${JSON.stringify(info.dateDashSpans)}`);
      assert.ok(info.subtitleInfo.length >= 5, '个人优势/工作要点/教育/技能小标题均应渲染');
      assert.ok(info.subtitleInfo.every((x) => x.color === 'rgb(34, 63, 114)' && x.fontWeight === '700'), `所有小标题应统一主题蓝并加粗：${JSON.stringify(info.subtitleInfo.slice(0, 4))}`);
      assert.ok(info.subtitleInfo.every((x) => x.fontSize > 0 && x.marginRight / x.fontSize >= 0.25 && x.marginRight / x.fontSize <= 0.31), `小标题间隔应统一约 0.25–0.3em，实际 ${info.subtitleInfo.map((x) => (x.marginRight / x.fontSize).toFixed(3)).slice(0, 5)}`);
      assert.ok(info.underlineInfo.length >= 1 && info.underlineInfo.every((x) => x.color === 'rgb(61, 61, 61)' && x.decoration.includes('underline')), '正文重点应保持深灰加粗/下划线，不改为蓝色');
      assert.ok(info.nowrapInfo.some((x) => x.text.includes('Bad Case') && x.whiteSpace === 'nowrap'), '英文短语 Bad Case 应不拆行');
      assert.ok(info.nowrapInfo.some((x) => x.text.includes('Client Portal') && x.whiteSpace === 'nowrap'), '英文短语 Client Portal 应不拆行');
      assert.ok(info.photoFrame && Math.abs(info.photoFrame.width - 71.8) <= 1.5 && Math.abs(info.photoFrame.height - 102) <= 1.5, `头像框应约 19×27mm（150dpi 112×159px），实际 ${JSON.stringify(info.photoFrame)}`);
      assert.ok(info.photoFrame.borderTopWidth === 0 && info.photoFrame.borderLeftWidth === 0, '头像框不应有外圈线框');
      assert.equal(info.photoFrame.objectFit, 'cover', '头像应以 cover 等比裁切，不拉伸');
      assert.ok(info.horizontalAlign.left <= 1 && info.horizontalAlign.right <= 1, `有照片正文/标题左右边界应与页头对齐，实际 ${JSON.stringify(info.horizontalAlign)}`);
      assert.equal(info.textareaHasMarkers, false, '导入文本框应展示纯文本');
      assert.ok(info.photo.srcPrefix === 'data:image/png;base64,' && info.photo.naturalWidth > 0, '可见裁切的头像应自动提取并展示');
      assert.ok(info.photo.profilePhotoPrefix === 'data:image/png;base64,', '经历库头像应自动填入');
      assert.equal(info.photo.headerNoPhoto, false);
      assert.ok(info.photo.candidateHidden, '高置信头像自动填入后不应保留确认卡片');
      assert.ok(info.uploadStatus.includes('已自动提取证件照并填入'), `状态应提示自动填入证件照：${info.uploadStatus}`);
      assert.ok(info.uploadStatus.includes('已自动适配排版'), `状态应提示自动适配：${info.uploadStatus}`);
      assert.equal(info.warningVisibleCount, 0, '重新上传后应清空上一次粘贴的核对提示');
      assert.deepEqual(info.customTitles, ['校园经历', '获奖经历']);
      assert.equal(info.phone, '138-0000-0000');
      assert.ok(info.paperHeight <= 1124.5, `应尽量单页 A4，实际高度 ${info.paperHeight}`);
      assert.ok(info.pageStatus.includes('单页范围内'), `版心应在单页内：${info.pageStatus}`);

      const pdfBuffer = Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }));
      const pdfInfo = await inspectPdf(pdfBuffer);
      reporter.log(`  合成版式还原 PDF：${pdfInfo.pages} 页，${pdfInfo.width}×${pdfInfo.height} pt，头像图片对象=${pdfInfo.hasImageObject}`);
      assert.equal(pdfInfo.pages, 1, '还原后的合成简历应输出单页 A4');
      assert.ok(pdfInfo.hasImageObject, 'PDF 应包含裁切后的头像图片对象');
      for (const title of EXPECTED_TITLES) assert.ok(pdfInfo.normalizedText.includes(title), `PDF 应包含章节标题「${title}」`);
      assert.ok(pdfInfo.normalizedText.includes('组织3场校园活动'), 'PDF 应包含自定义章节的要点内容');
      assert.ok(pdfInfo.normalizedText.includes('BadCase复盘') && pdfInfo.normalizedText.includes('ClientPortal体验'), 'PDF 正文不应残留中英多余空格，同时保留英文词组内部空格');
      assert.ok(pdfInfo.text.includes('Bad Case') && pdfInfo.text.includes('Client Portal'), 'PDF 英文词组内部必要空格应保留');
      assert.ok(pdfInfo.normalizedText.includes('首页视角成长看板') && pdfInfo.normalizedText.includes('龙腾出行'), 'PDF 文字层应包含正常汉字而非部首变体');
      assert.ok(!/[\u2E80-\u2EFF]/.test(pdfInfo.text), `PDF 文字层不应含 CJK 部首变体：${Array.from(pdfInfo.text).filter((c) => c.codePointAt(0) >= 0x2E80 && c.codePointAt(0) <= 0x2EFF).join('')}`);
      assert.ok(pdfInfo.normalizedText.includes('2023.09–2024.06') && pdfInfo.normalizedText.includes('2020.09–2024.06'), 'PDF 文字层日期应保留连接线且无空格');
      assert.ok(pdfInfo.normalizedText.includes('校级一等奖学金'), 'PDF 应包含自定义列表章节内容');
      for (const label of ['平台与技术', '工具与协作', '数据分析']) assert.ok(pdfInfo.normalizedText.includes(label), `PDF 应包含技能小标题「${label}」`);
      assert.ok(pdfInfo.normalizedText.includes('SpringBoot') && pdfInfo.normalizedText.includes('Git') && pdfInfo.normalizedText.includes('Excel'), 'PDF 应包含技能正文');
      assert.equal(pdfInfo.normalizedText.includes('核心技能'), false, 'PDF 不应出现合并后的「核心技能」');
      assert.ok(!/\[\[|\]\]/.test(pdfInfo.text), 'PDF 不应输出格式标记');
      assertNoNewErrors(errors, errStart, '合成 PDF 导入与导出');
    });
    if (scenario.failed) return;

    await scenario.step('编辑自定义章节标题/要点、添加空章节隐藏与新增章节 → 保存刷新重建简历后仍在', async () => {
      const errStart = errors.length;
      await openProfileTab(page, 'custom');
      await expandProfileCustomSection(page, 0);
      await page.locator('#profile-custom-sections .custom-section-card').first().locator('input.custom-section-title').fill('校园实践');
      await page.locator('#profile-custom-sections .custom-section-card').first().locator('textarea[data-bind="customsec.item.bullets"]').fill('组织 5 场校园活动，参与人数 300+。\n新增一条自定义要点。');
      await page.waitForFunction(() => {
        const preview = document.querySelector('#resume-preview');
        const titles = Array.from(preview.querySelectorAll('.resume-section-title h3')).map((el) => el.textContent.trim());
        const entry = Array.from(preview.querySelectorAll('.resume-section')).find((sec) => sec.querySelector('h3')?.textContent.trim() === '校园实践');
        return titles.includes('校园实践') && entry && entry.querySelectorAll('.resume-entry li').length === 2;
      }, null, { timeout: 10000 });
      // 添加一个空的自定义章节：预览应隐藏；填写内容后显示
      await page.locator('[data-testid="profile-custom-section-add"]').click();
      await page.waitForFunction(() => document.querySelectorAll('#profile-custom-sections .custom-section-card').length === 3, null, { timeout: 5000 });
      const emptySectionInfo = await page.evaluate(() => {
        const titles = Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim());
        return {
          titles,
          cards: document.querySelectorAll('#profile-custom-sections .custom-section-card').length,
          lastTitle: document.querySelector('#profile-custom-sections .custom-section-card:last-child input.custom-section-title')?.value || '',
          emptyHidden: !titles.includes('自定义章节')
        };
      });
      assert.equal(emptySectionInfo.cards, 3);
      assert.equal(emptySectionInfo.emptyHidden, true, '空自定义章节不应出现在预览');
      const lastCard = page.locator('#profile-custom-sections .custom-section-card').last();
      await lastCard.locator('input.custom-section-title').fill('专利经历');
      await lastCard.locator('textarea[data-bind="customsec.lines"]').fill('获得示例发明专利 1 项。\n参与开源项目维护。');
      await page.waitForFunction(() => {
        const titles = Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim());
        const sec = Array.from(document.querySelectorAll('#resume-preview .resume-section')).find((s) => s.querySelector('h3')?.textContent.trim() === '专利经历');
        return titles.includes('专利经历') && sec && sec.querySelectorAll('.resume-custom-line').length === 2;
      }, null, { timeout: 10000 });
      const saveResp = waitResponse(page, 'PUT', '/api/profile');
      await page.locator('[data-testid="profile-save"]').click();
      await waitResponseOk(saveResp, '保存自定义章节修改');
      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await page.waitForFunction(() => document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]')?.value === '林知夏', null, { timeout: 15000 });
      const persisted = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('#profile-custom-sections .custom-section-card'));
        return {
          titles: cards.map((c) => c.querySelector('input.custom-section-title')?.value || ''),
          bulletText: cards[0]?.querySelector('textarea[data-bind="customsec.item.bullets"]')?.value || '',
          lineText: cards[2]?.querySelector('textarea[data-bind="customsec.lines"]')?.value || '',
          previewTitles: Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim()),
          previewSectionOrder: Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim()),
          previewBullets: Array.from(document.querySelectorAll('#resume-preview .resume-section')).find((s) => s.querySelector('h3')?.textContent.trim() === '校园实践')?.querySelectorAll('.resume-entry li').length || 0,
          previewLines: Array.from(document.querySelectorAll('#resume-preview .resume-section')).find((s) => s.querySelector('h3')?.textContent.trim() === '专利经历')?.querySelectorAll('.resume-custom-line').length || 0,
          photoKept: (document.querySelector('#resume-preview .resume-photo')?.getAttribute('src') || '').startsWith('data:image/')
        };
      });
      assert.deepEqual(persisted.titles, ['校园实践', '获奖经历', '专利经历']);
      assert.ok(persisted.bulletText.includes('新增一条自定义要点'));
      assert.ok(persisted.lineText.includes('获得示例发明专利'));
      assert.deepEqual(persisted.previewTitles, ['个人优势', '校园实践', '工作经历', '获奖经历', '项目经历', '教育经历', '专业技能', '专利经历']);
      assert.equal(persisted.previewBullets, 2);
      assert.equal(persisted.previewLines, 2);
      assert.equal(persisted.photoKept, true, '刷新后自动提取头像应随经历库保留');

      const createResp = waitResponse(page, 'POST', '/api/resumes');
      await page.locator('[data-testid="resume-new"]').click();
      await waitResponseOk(createResp, '重建主简历');
      await waitVisible(page, '[data-testid="resume-editor"]', 15000);
      await page.waitForFunction(() => {
        const titles = Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim());
        return titles.includes('校园实践') && titles.includes('专利经历');
      }, null, { timeout: 10000 });
      // 点击预览中的自定义章节列表行，应定位并聚焦右侧对应的富文本行
      const customLineTarget = await page.locator('#resume-preview .resume-custom-line').first().getAttribute('data-edit-target');
      await page.locator('#resume-preview .resume-custom-line').first().click();
      await page.waitForFunction((target) => document.activeElement && document.activeElement.getAttribute('data-edit-target') === target, customLineTarget, { timeout: 5000 });
      // 在编辑器中改自定义章节标题，预览实时更新并保存
      const editorCustomTitle = page.locator('[data-testid="resume-custom-sections"] .custom-section-card input.custom-section-title').first();
      await editorCustomTitle.fill('校园实践（编辑）');
      await page.waitForFunction(() => Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim()).includes('校园实践（编辑）'), null, { timeout: 10000 });
      const saveResumeResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveResumeResp, '保存编辑后的自定义章节简历');
      const pdfBuffer = Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }));
      const pdfInfo = await inspectPdf(pdfBuffer);
      assert.ok(pdfInfo.pages >= 1, '编辑版 PDF 应正常输出');
      assert.ok(pdfInfo.width > 590 && pdfInfo.width < 600 && pdfInfo.height > 838 && pdfInfo.height < 845, '编辑版 PDF 每页仍应为 A4');
      assert.ok(pdfInfo.hasImageObject, '编辑版 PDF 应保留头像图片');
      assert.ok(pdfInfo.normalizedText.includes('校园实践') && pdfInfo.normalizedText.includes('编辑'));
      assert.ok(pdfInfo.normalizedText.includes('专利经历'));
      assert.ok(pdfInfo.normalizedText.includes('新增一条自定义要点'));
      assert.ok(!/\[\[|\]\]/.test(pdfInfo.text), '编辑版 PDF 不应输出格式标记');
      assertNoNewErrors(errors, errStart, '自定义章节编辑保存导出');
    });
    if (scenario.failed) return;

    await scenario.step('版式还原与动态章节流程全程无 console/page 错误', async () => {
      assert.deepEqual(errors, [], `存在 console/page 错误：${errors.join(' | ')}`);
    });
  } catch (err) {
    reporter.log(`[版式还原与动态章节] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[版式还原与动态章节] 未预期异常', err);
  } finally {
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (server) await server.close(); } catch { /* ignore */ }
  }
}

async function runRedesignScenario({ browser, reporter }) {
  const scenario = createScenario({ reporter, title: '简历中心改版与 AI 优化' });
  const errors = [];
  let server = null;
  let context = null;
  let page = null;
  const REDESIGN_TEXT = [
    '姓名：林小满',
    '联系电话：13900000000',
    '电子邮箱：lin@example.com',
    '个人优势',
    'AI产品设计与评测 参与示例项目，推动效率提升30%',
    '工作经历',
    '示例科技 产品实习生 2024.01-2024.06',
    '- AI产品需求与方案设计 负责需求调研，输出Bad Case分析。',
    '项目经历',
    '示例项目 2024.02-2024.03',
    '- 产品设计 负责原型设计与需求梳理。',
    '教育经历',
    '示例大学 信息管理 本科 2024.09-2028.06',
    '- 研究方向 生成式人工智能与Bad Case分析',
    '专业技能',
    'AI技术与应用：LLM、Prompt/Workflow',
    '产品与开发工具：Figma',
    '校园经历',
    '- 组织 3 场校园活动。'
  ].join('\n');

  try {
    server = await startLocalServer();
    context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' });
    page = await context.newPage();
    attachErrorCollectors(page, errors);
    scenario.setPage(page);
    await page.goto(`${server.baseUrl}/#/resume`, { waitUntil: 'load' });
    await waitVisible(page, '[data-testid="resume-view"]', 15000);

    await scenario.step('移除独立编辑卡：左右对照默认展开、四页签覆盖全部编辑能力，收起后只留预览与预览工具条', async () => {
      const errStart = errors.length;
      const initial = await page.evaluate(() => {
        const q = (sel) => document.querySelector(sel);
        const cards = Array.from(document.querySelectorAll('.resume-view > .card')).map((c) => ({
          cls: c.className,
          top: Math.round(c.getBoundingClientRect().top + (q('.main')?.scrollTop || 0)),
          height: Math.round(c.offsetHeight)
        }));
        const last = cards[cards.length - 1] || { top: 0, height: 0 };
        return {
          cards,
          pasteHidden: q('#paste-panel')?.hidden === true,
          layoutHidden: q('#layout-panel')?.hidden === true,
          profileCard: Boolean(q('#profile-card')) || Boolean(q('.profile-card')),
          foldToggle: Boolean(q('[data-testid="profile-fold-toggle"]')),
          hasOldEditHeading: Array.from(document.querySelectorAll('.resume-view .section-title')).some((el) => (el.textContent || '').trim() === '编辑简历内容'),
          splitPaneHidden: q('[data-testid="resume-inline-editor-pane"]')?.hidden === true,
          isSplit: q('[data-testid="resume-split-view"]')?.classList.contains('is-split') === true,
          splitAria: q('[data-testid="toggle-split-editor"]')?.getAttribute('aria-expanded'),
          splitText: q('[data-testid="toggle-split-editor"]')?.textContent || '',
          pasteAria: q('[data-testid="toggle-paste-import"]')?.getAttribute('aria-expanded'),
          layoutAria: q('[data-testid="toggle-layout-panel"]')?.getAttribute('aria-expanded'),
          totalBottom: last.top + last.height,
          uploadCardCount: document.querySelectorAll('#resume-upload-card').length,
          pastePanelCount: document.querySelectorAll('#paste-panel').length,
          previewCard: Boolean(q('.preview-card')),
          optimizeCard: Boolean(q('.optimize-card')),
          versionsCard: Boolean(q('.versions-card')),
          tabs: Array.from(document.querySelectorAll('.resume-inline-editor-pane [data-action="profile-tab"]')).map((b) => ({ tab: b.dataset.tab, label: (b.textContent || '').trim(), active: b.classList.contains('active') })),
          profileFormVisible: q('[data-testid="profile-form"]')?.offsetParent !== null,
          toolbarVisible: q('[data-testid="resume-format-toolbar"]')?.offsetParent !== null,
          itemsPanelVisible: q('#profile-panel-items')?.offsetParent !== null,
          previewVisible: q('#resume-preview')?.offsetParent !== null,
          orderVisible: q('[data-testid="open-order-modal"]')?.offsetParent !== null,
          layoutBtnVisible: q('[data-testid="toggle-layout-panel"]')?.offsetParent !== null,
          exportVisible: q('[data-testid="resume-export-pdf"]')?.offsetParent !== null
        };
      });
      assert.equal(initial.cards.length, 4, `移除独立编辑卡后应为 4 张卡片，实际 ${JSON.stringify(initial.cards)}`);
      assert.equal(initial.uploadCardCount, 1, '上传与粘贴应合并为一张导入卡');
      assert.equal(initial.pastePanelCount, 1, '粘贴导入应为导入卡内的折叠面板');
      assert.ok(initial.previewCard && initial.optimizeCard && initial.versionsCard, '预览/AI/版本卡应齐全');
      assert.equal(initial.profileCard, false, '独立「编辑简历内容」折叠卡应从页面移除');
      assert.equal(initial.foldToggle, false, '独立编辑卡折叠按钮应从页面移除');
      assert.equal(initial.hasOldEditHeading, false, '页面不应再出现独立「编辑简历内容」标题');
      assert.equal(initial.pasteHidden, true, '粘贴文本导入默认折叠');
      assert.equal(initial.layoutHidden, true, '版式微调默认折叠');
      assert.equal(initial.pasteAria, 'false');
      assert.equal(initial.layoutAria, 'false');
      assert.equal(initial.isSplit, true, '左右对照编辑应默认展开');
      assert.equal(initial.splitPaneHidden, false, '右侧编辑区默认可见');
      assert.equal(initial.splitAria, 'true');
      assert.ok(initial.splitText.includes('收起对照编辑'), `默认展开时按钮应显示「收起对照编辑」，实际：${initial.splitText}`);
      assert.ok(initial.profileFormVisible && initial.itemsPanelVisible, '右侧默认显示经历条目页签与可编辑表单');
      assert.ok(initial.toolbarVisible, '默认展开时正文格式工具栏可见');
      assert.equal(initial.tabs.length, 4, '右侧应有 4 个编辑页签');
      assert.deepEqual(initial.tabs.map((t) => t.tab), ['items', 'basic', 'skills', 'custom']);
      assert.equal(initial.tabs.find((t) => t.active)?.tab, 'items', '默认页签应为经历条目');
      assert.ok(initial.totalBottom < 3000, `移除独立编辑卡后首屏总高度应保持紧凑，实际卡片底部 ${initial.totalBottom}px`);
      const cardCls = initial.cards.map((c) => c.cls).join(' | ');
      assert.ok(cardCls.indexOf('preview-card') < cardCls.indexOf('optimize-card') && cardCls.indexOf('optimize-card') < cardCls.indexOf('versions-card'), '卡片顺序应为预览→AI优化→版本');

      // 展开版式 / 粘贴 / 隐私说明
      await page.locator('[data-testid="toggle-layout-panel"]').click();
      await waitVisible(page, '#layout-panel', 5000);
      assert.equal(await page.locator('#layout-panel input[type="range"]').count(), 4, '展开版式微调应显示 4 个滑块');
      await page.locator('[data-testid="toggle-layout-panel"]').click();
      await page.locator('[data-testid="toggle-paste-import"]').click();
      await waitVisible(page, '#paste-panel', 5000);
      await page.locator('[data-testid="toggle-paste-import"]').click();
      await page.locator('[data-testid="toggle-import-help"]').click();
      await waitVisible(page, '#import-help', 5000);
      await page.locator('[data-testid="toggle-import-help"]').click();

      // 核对右侧页签覆盖原独立编辑卡全部能力
      await openProfileTab(page, 'basic');
      let cap = await page.evaluate(() => ({
        tab: document.querySelector('.resume-inline-editor-pane [data-action="profile-tab"].active')?.dataset.tab,
        nameInput: Boolean(document.querySelector('#profile-form [data-bind="basic.name"]')),
        photoFile: Boolean(document.querySelector('[data-testid="profile-photo-file"]')),
        photoUpload: Boolean(document.querySelector('[data-testid="profile-photo-upload"]')),
        customFields: Boolean(document.querySelector('[data-testid="profile-custom-fields"]')),
        customAdd: Boolean(document.querySelector('[data-testid="profile-custom-add"]'))
      }));
      assert.equal(cap.tab, 'basic');
      assert.ok(cap.nameInput && cap.photoFile && cap.photoUpload && cap.customFields && cap.customAdd, `基本信息页签应覆盖基本信息/证件照/页头自定义信息：${JSON.stringify(cap)}`);
      await openProfileTab(page, 'skills');
      cap = await page.evaluate(() => ({
        tab: document.querySelector('.resume-inline-editor-pane [data-action="profile-tab"].active')?.dataset.tab,
        skills: Boolean(document.querySelector('#profile-form [data-bind="skills"]')),
        skillLineAdd: Boolean(document.querySelector('[data-testid="profile-skill-line-add"]')),
        skillLines: Boolean(document.querySelector('[data-testid="profile-skill-lines"]'))
      }));
      assert.equal(cap.tab, 'skills');
      assert.ok(cap.skills && cap.skillLineAdd && cap.skillLines, `专业技能页签应覆盖技能与技能小标题行：${JSON.stringify(cap)}`);
      await page.locator('[data-testid="profile-skill-line-add"]').click();
      await page.waitForFunction(() => document.querySelectorAll('#profile-skill-lines .skill-line-row').length === 1, null, { timeout: 5000 });
      await page.locator('#profile-skill-lines [data-action="remove-skill-line"]').first().click();
      await page.waitForFunction(() => document.querySelectorAll('#profile-skill-lines .skill-line-row').length === 0, null, { timeout: 5000 });
      await openProfileTab(page, 'custom');
      cap = await page.evaluate(() => ({
        tab: document.querySelector('.resume-inline-editor-pane [data-action="profile-tab"].active')?.dataset.tab,
        add: Boolean(document.querySelector('[data-testid="profile-custom-section-add"]')),
        list: Boolean(document.querySelector('#profile-custom-sections'))
      }));
      assert.equal(cap.tab, 'custom');
      assert.ok(cap.add && cap.list, `自定义栏目页签应覆盖自定义章节：${JSON.stringify(cap)}`);
      await page.locator('[data-testid="profile-custom-section-add"]').click();
      await page.waitForFunction(() => document.querySelectorAll('#profile-custom-sections .custom-section-card').length === 1, null, { timeout: 5000 });
      await page.locator('#profile-custom-sections [data-action="remove-custom-section"]').first().click();
      await page.waitForFunction(() => document.querySelectorAll('#profile-custom-sections .custom-section-card').length === 0, null, { timeout: 5000 });
      await openProfileTab(page, 'items');
      cap = await page.evaluate(() => ({
        tab: document.querySelector('.resume-inline-editor-pane [data-action="profile-tab"].active')?.dataset.tab,
        addEdu: Boolean(document.querySelector('[data-testid="profile-add-item"]')),
        addExp: Boolean(document.querySelector('[data-testid="draft-add-item-experience"]')),
        addProj: Boolean(document.querySelector('[data-testid="draft-add-item-project"]'))
      }));
      assert.equal(cap.tab, 'items');
      assert.ok(cap.addEdu && cap.addExp && cap.addProj, `经历条目页签应覆盖教育/工作/项目添加：${JSON.stringify(cap)}`);

      // 收起对照编辑：只保留 A4 预览与预览工具条
      await page.locator('[data-testid="toggle-split-editor"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="resume-inline-editor-pane"]')?.hidden === true, null, { timeout: 5000 });
      const collapsed = await page.evaluate(() => {
        const q = (s) => document.querySelector(s);
        return {
          paneHidden: q('[data-testid="resume-inline-editor-pane"]')?.hidden === true,
          toggleText: q('[data-testid="toggle-split-editor"]')?.textContent || '',
          aria: q('[data-testid="toggle-split-editor"]')?.getAttribute('aria-expanded'),
          toolbarVisible: q('[data-testid="resume-format-toolbar"]')?.offsetParent !== null,
          previewVisible: q('#resume-preview')?.offsetParent !== null,
          orderVisible: q('[data-testid="open-order-modal"]')?.offsetParent !== null,
          layoutBtnVisible: q('[data-testid="toggle-layout-panel"]')?.offsetParent !== null,
          exportVisible: q('[data-testid="resume-export-pdf"]')?.offsetParent !== null,
          cols: getComputedStyle(q('[data-testid="resume-split-view"]')).gridTemplateColumns.split(' ').length
        };
      });
      assert.equal(collapsed.paneHidden, true, '收起后右侧编辑区应隐藏');
      assert.ok(collapsed.toggleText.includes('展开对照编辑'), `收起后按钮文案应提示可再次展开，实际：${collapsed.toggleText}`);
      assert.equal(collapsed.aria, 'false');
      assert.equal(collapsed.toolbarVisible, false, '收起后正文格式工具栏应隐藏');
      assert.ok(collapsed.previewVisible && collapsed.orderVisible && collapsed.layoutBtnVisible && collapsed.exportVisible, `收起后应只保留 A4 预览与预览工具条：${JSON.stringify(collapsed)}`);
      assert.equal(collapsed.cols, 1, '收起后预览应单列铺满');
      await page.locator('[data-testid="toggle-split-editor"]').click();
      await waitVisible(page, '[data-testid="resume-inline-editor-pane"]', 5000);
      await page.waitForFunction(() => document.querySelector('[data-testid="toggle-split-editor"]')?.getAttribute('aria-expanded') === 'true' && document.querySelector('[data-testid="resume-format-toolbar"]')?.offsetParent !== null, null, { timeout: 5000 });
      assertNoNewErrors(errors, errStart, '移除独立编辑卡与默认展开对照编辑');
    });
    if (scenario.failed) return;

    await scenario.step('合并导入与模块顺序：默认原稿顺序、导入顺序选择/默认顺序、排序弹层与持久化', async () => {
      const errStart = errors.length;
      // 先手动改成教育优先（模拟用户已手排顺序）
      await page.locator('[data-testid="open-order-modal"]').click();
      await waitVisible(page, '[data-testid="module-order-modal"]', 5000);
      await page.locator('[data-testid="order-preset-edu"]').click();
      await page.locator('[data-testid="order-apply"]').click();
      // 空草稿无章节时仅验证按钮可操作
      await openPastePanel(page);
      await page.locator('[data-testid="resume-import-text"]').fill(REDESIGN_TEXT);
      await page.locator('[data-testid="resume-import-parse"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]')?.value === '林小满', null, { timeout: 20000 });
      await waitVisible(page, '[data-testid="import-order-choice"]', 5000);
      const afterImport = await page.evaluate(() => ({
        splitOpen: document.querySelector('[data-testid="resume-inline-editor-pane"]')?.hidden === false,
        activeTab: document.querySelector('.resume-inline-editor-pane [data-action="profile-tab"].active')?.dataset.tab || '',
        status: document.querySelector('[data-testid="resume-upload-status"]')?.textContent || '',
        importStatus: document.querySelector('#import-status')?.textContent || '',
        orderChoiceText: document.querySelector('[data-testid="import-order-choice"]')?.textContent || '',
        order: Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim()),
        rawTextarea: document.querySelector('[data-testid="resume-import-text"]')?.value || '',
        flatSkillsInput: Boolean(document.querySelector('[data-testid="profile-form"] [data-bind="skills"]')),
        nameInputVisible: document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]')?.offsetParent !== null
      }));
      assert.equal(afterImport.splitOpen, true, '解析后左右对照编辑应保持展开');
      assert.equal(afterImport.activeTab, 'basic', '解析后右侧应切到基本信息页签');
      assert.equal(afterImport.nameInputVisible, true, '解析后应在右侧基本信息页签定位姓名输入框');
      assert.ok(afterImport.importStatus.includes('已自动适配排版'), `粘贴解析状态应保留已自动适配提示，实际：${afterImport.importStatus}`);
      assert.equal(/字号\s*\d/.test(afterImport.importStatus) || /页边距\s*\d/.test(afterImport.importStatus), false, '解析成功文案不应暴露字号/页边距等适配参数明细');
      assert.equal(/字号\s*\d/.test(afterImport.status), false, '上传状态文案不应暴露字号等适配参数明细');
      assert.equal(afterImport.order[0], '个人优势', `导入默认应保持原稿顺序，实际 ${afterImport.order}`);
      assert.ok(afterImport.orderChoiceText.includes('按原稿顺序') && afterImport.orderChoiceText.includes('套用'), '导入成功后应提供顺序选择，不静默覆盖用户手排顺序');
      // 套用导入前手排的教育优先顺序
      await page.locator('[data-testid="import-order-mine"]').click();
      await page.waitForFunction(() => document.querySelector('#resume-preview .resume-section-title h3')?.textContent.trim() === '教育经历', null, { timeout: 5000 });
      const eduOrder = await page.evaluate(() => Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim()));
      assert.equal(eduOrder[0], '教育经历', `套用我导入前顺序应教育置顶，实际 ${eduOrder}`);
      assert.ok(eduOrder.includes('校园经历'), '自定义栏目应保留并参与顺序');
      // 保存当前为我的默认顺序，再按原稿顺序/套用我的默认顺序切换
      await page.locator('[data-testid="import-order-save-default"]').click();
      await page.locator('[data-testid="import-order-original"]').click();
      await page.waitForFunction(() => document.querySelector('#resume-preview .resume-section-title h3')?.textContent.trim() === '个人优势', null, { timeout: 5000 });
      await page.locator('[data-testid="import-order-mine"]').click();
      await page.waitForFunction(() => document.querySelector('#resume-preview .resume-section-title h3')?.textContent.trim() === '教育经历', null, { timeout: 5000 });
      const savedPref = await page.evaluate(() => localStorage.getItem('jobflow-resume-default-order-v1') || '');
      assert.ok(savedPref.includes('education') && savedPref.includes('summary'), '保存为我的默认顺序应记入浏览器偏好');
      // 保存经历库并创建主简历，验证排序继承与独立版本排序
      const saveProfileResp = waitResponse(page, 'PUT', '/api/profile');
      await page.locator('[data-testid="profile-save"]').click();
      await waitResponseOk(saveProfileResp, '保存改版场景经历库');
      const createResp = waitResponse(page, 'POST', '/api/resumes');
      await page.locator('[data-testid="resume-new"]').click();
      await waitResponseOk(createResp, '新建改版场景主简历');
      await waitVisible(page, '[data-testid="resume-editor"]', 15000);
      await ensureSplitOpen(page);
      const masterOrder = await page.evaluate(() => Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim()));
      assert.equal(masterOrder[0], '教育经历', '新建主简历应继承草稿顺序');
      // 选中版本上改为项目优先并保存
      await page.locator('[data-testid="open-order-modal"]').click();
      await waitVisible(page, '[data-testid="module-order-modal"]', 5000);
      const modalRows = await page.locator('#order-list .order-row').count();
      assert.ok(modalRows >= 6, `模块顺序弹层应列出 5 个内置模块 + 自定义栏目，实际 ${modalRows}`);
      await page.locator('[data-testid="order-preset-proj"]').click();
      await page.locator('[data-testid="order-apply"]').click();
      await page.waitForFunction(() => document.querySelector('#resume-preview .resume-section-title h3')?.textContent.trim() === '项目经历', null, { timeout: 5000 });
      const dirtyAfterOrder = await page.locator('[data-testid="resume-dirty-status"]').innerText();
      assert.ok(dirtyAfterOrder.includes('有未保存修改'), `应用模块顺序后应标 dirty，实际：${dirtyAfterOrder}`);
      const saveResumeResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveResumeResp, '保存自定义顺序简历');
      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await page.locator('[data-testid="resume-item"]').first().click();
      await waitVisible(page, '[data-testid="resume-editor"]', 15000);
      await page.waitForFunction(() => document.querySelector('#resume-preview .resume-section-title h3')?.textContent.trim() === '项目经历', null, { timeout: 10000 });
      const persistedOrder = await page.evaluate(() => Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim()));
      assert.equal(persistedOrder[0], '项目经历', '保存重载后版本顺序应保留');
      // 重置默认
      await page.locator('[data-testid="open-order-modal"]').click();
      await waitVisible(page, '[data-testid="module-order-modal"]', 5000);
      await page.locator('[data-testid="order-reset"]').click();
      await page.locator('[data-testid="order-apply"]').click();
      await page.waitForFunction(() => document.querySelector('#resume-preview .resume-section-title h3')?.textContent.trim() === '个人优势', null, { timeout: 5000 });
      const badgeText = await page.locator('#order-badge').innerText();
      assert.ok(badgeText.includes('默认顺序'), `重置后顺序徽章应为默认顺序，实际：${badgeText}`);
      const saveResume2 = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveResume2, '保存重置默认顺序');
      assertNoNewErrors(errors, errStart, '导入顺序与模块排序');
    });
    if (scenario.failed) return;

    await scenario.step('左右对照编辑与角色工具栏：小标题/重点真实保存重载并在预览、编辑与 PDF 保留', async () => {
      const errStart = errors.length;
      await ensureSplitOpen(page);
      const splitInfo = await page.evaluate(() => {
        const split = document.querySelector('[data-testid="resume-split-view"]');
        const left = document.querySelector('[data-testid="resume-preview-pane"]').getBoundingClientRect();
        const right = document.querySelector('[data-testid="resume-inline-editor-pane"]').getBoundingClientRect();
        return {
          isSplit: split.classList.contains('is-split'),
          cols: getComputedStyle(split).gridTemplateColumns.split(' ').length,
          leftOfRight: left.left < right.left,
          sideSections: Array.from(document.querySelectorAll('.side-edit-section')).map((s) => s.dataset.sectionId),
          previewTitles: Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => el.textContent.trim()),
          activeTab: document.querySelector('.resume-inline-editor-pane [data-action="profile-tab"].active')?.dataset.tab || '',
          hasOldMetaDetails: Boolean(document.querySelector('.resume-inline-editor-pane details.editor-meta'))
        };
      });
      assert.ok(splitInfo.isSplit && splitInfo.cols === 2 && splitInfo.leftOfRight, `左右对照应并排显示：${JSON.stringify(splitInfo)}`);
      assert.equal(splitInfo.activeTab, 'items', '选中简历版本后右侧默认进入经历条目页签');
      assert.ok(splitInfo.sideSections.length >= 4, `右侧经历页签应列出个人优势与经历条目模块：${JSON.stringify(splitInfo.sideSections)}`);
      assert.equal(splitInfo.hasOldMetaDetails, false, '原折叠 meta 已改为右侧完整页签');
      // 核对右侧页签在简历版本编辑态完整覆盖：基本信息/证件照/页头字段、专业技能、自定义栏目
      await openProfileTab(page, 'basic');
      let editorCaps = await page.evaluate(() => ({
        basicName: Boolean(document.querySelector('[data-testid="resume-basic-name"]')),
        basicTitle: Boolean(document.querySelector('[data-testid="resume-basic-title"]')),
        photoBlock: Boolean(document.querySelector('[data-testid="resume-photo-block"]')),
        photoUpload: Boolean(document.querySelector('[data-testid="resume-photo-upload"]')),
        customFields: Boolean(document.querySelector('[data-testid="resume-custom-fields"]')),
        customAdd: Boolean(document.querySelector('[data-testid="resume-custom-add"]'))
      }));
      assert.ok(editorCaps.basicName && editorCaps.basicTitle && editorCaps.photoBlock && editorCaps.photoUpload && editorCaps.customFields && editorCaps.customAdd, `基本信息页签应完整覆盖版本编辑能力：${JSON.stringify(editorCaps)}`);
      await openProfileTab(page, 'skills');
      editorCaps = await page.evaluate(() => ({
        skills: Boolean(document.querySelector('[data-testid="resume-skills"]')),
        skillLines: Boolean(document.querySelector('[data-testid="resume-skill-lines"]')),
        addSkillLine: Boolean(document.querySelector('[data-testid="resume-skill-line-add"]'))
      }));
      assert.ok(editorCaps.skills && editorCaps.skillLines && editorCaps.addSkillLine, `专业技能页签应完整覆盖版本技能编辑：${JSON.stringify(editorCaps)}`);
      await openProfileTab(page, 'custom');
      editorCaps = await page.evaluate(() => ({
        customList: Boolean(document.querySelector('[data-testid="resume-custom-sections"]')),
        customAdd: Boolean(document.querySelector('[data-testid="resume-custom-section-add"]')),
        customCard: Boolean(document.querySelector('#resume-custom-sections .custom-section-card'))
      }));
      assert.ok(editorCaps.customList && editorCaps.customAdd && editorCaps.customCard, `自定义栏目页签应完整覆盖版本自定义章节编辑：${JSON.stringify(editorCaps)}`);
      await openProfileTab(page, 'items');
      // 设为小标题
      const summarySel = await selectTextInElement(page, '.resume-inline-editor-pane .rich-line[data-edit-target="summary:0"]', 'AI产品设计与评测');
      assert.equal(summarySel.ok, true, '应能在右侧个人优势行选中文字');
      await page.locator('[data-testid="format-subtitle"]').click();
      await page.waitForFunction(() => {
        const el = document.querySelector('#resume-preview .resume-summary-line .resume-subtitle');
        const hidden = document.querySelector('#edit-basic-summary');
        return Boolean(el && el.textContent.includes('AI产品设计与评测') && hidden && hidden.value.includes('[[h:AI产品设计与评测]]'));
      }, null, { timeout: 10000 });
      const subtitleStyle = await page.evaluate(() => {
        const el = document.querySelector('#resume-preview .resume-summary-line .resume-subtitle');
        const cs = getComputedStyle(el);
        return { color: cs.color, weight: cs.fontWeight, marginRight: parseFloat(cs.marginRight), fontSize: parseFloat(cs.fontSize) };
      });
      assert.equal(subtitleStyle.color, 'rgb(34, 63, 114)', '小标题应为主题蓝');
      assert.equal(subtitleStyle.weight, '700', '小标题应加粗');
      assert.ok(subtitleStyle.marginRight / subtitleStyle.fontSize >= 0.25 && subtitleStyle.marginRight / subtitleStyle.fontSize <= 0.31, '小标题应有统一约 0.28em 间隔');
      // 设为重点
      const bodySel = await selectTextInElement(page, '.resume-inline-editor-pane .rich-line[data-edit-target="summary:0"]', '参与示例项目');
      assert.equal(bodySel.ok, true, '应能选中正文重点文字');
      await page.locator('[data-testid="format-focus"]').click();
      await page.waitForFunction(() => {
        const el = document.querySelector('#resume-preview .resume-summary-line .resume-emphasis');
        const hidden = document.querySelector('#edit-basic-summary');
        return Boolean(el && el.textContent.includes('参与示例项目') && hidden && hidden.value.includes('[[bu:参与示例项目]]'));
      }, null, { timeout: 10000 });
      const focusStyle = await page.evaluate(() => {
        const el = document.querySelector('#resume-preview .resume-summary-line .resume-emphasis');
        const cs = getComputedStyle(el);
        return { color: cs.color, weight: cs.fontWeight, decoration: cs.textDecorationLine };
      });
      assert.equal(focusStyle.color, 'rgb(61, 61, 61)', '正文重点应保持深灰');
      assert.equal(focusStyle.weight, '700');
      assert.ok(focusStyle.decoration.includes('underline'));
      // 右侧直接改字实时同步并标 dirty
      const richSel = '.resume-inline-editor-pane .rich-line[data-edit-target="summary:0"]';
      await page.locator(richSel).click();
      await page.keyboard.press('End');
      await page.keyboard.type('（已核对）');
      await page.waitForFunction(() => {
        const preview = document.querySelector('#resume-preview .resume-summary-line');
        const dirty = document.querySelector('[data-testid="resume-dirty-status"]');
        return Boolean(preview && preview.textContent.includes('（已核对）') && dirty && dirty.textContent.includes('有未保存修改'));
      }, null, { timeout: 10000 });
      // 保存、刷新重开
      const saveResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveResp, '保存角色编辑简历');
      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await page.locator('[data-testid="resume-item"]').first().click();
      await waitVisible(page, '[data-testid="resume-editor"]', 15000);
      await ensureSplitOpen(page);
      await page.waitForFunction(() => Boolean(document.querySelector('#resume-preview .resume-summary-line .resume-subtitle')), null, { timeout: 10000 });
      const persistedRoles = await page.evaluate(() => {
        const sub = document.querySelector('#resume-preview .resume-summary-line .resume-subtitle');
        const em = document.querySelector('#resume-preview .resume-summary-line .resume-emphasis');
        const hidden = document.querySelector('#edit-basic-summary');
        return {
          subText: sub ? sub.textContent : '',
          subColor: sub ? getComputedStyle(sub).color : '',
          emText: em ? em.textContent : '',
          emColor: em ? getComputedStyle(em).color : '',
          emDeco: em ? getComputedStyle(em).textDecorationLine : '',
          hidden: hidden ? hidden.value : '',
          summaryText: document.querySelector('#resume-preview .resume-summary-line')?.textContent || '',
          editorHtml: document.querySelector('.resume-inline-editor-pane .rich-line[data-edit-target="summary:0"]')?.innerHTML || ''
        };
      });
      assert.ok(persistedRoles.subText.includes('AI产品设计与评测') && persistedRoles.subColor === 'rgb(34, 63, 114)');
      assert.ok(persistedRoles.emText.includes('参与示例项目') && persistedRoles.emColor === 'rgb(61, 61, 61)' && persistedRoles.emDeco.includes('underline'));
      assert.ok(persistedRoles.hidden.includes('[[h:AI产品设计与评测]]') && persistedRoles.hidden.includes('[[bu:参与示例项目]]'), `角色标记应真实保存重载：${persistedRoles.hidden}`);
      assert.ok(persistedRoles.summaryText.includes('（已核对）'), '右侧改写文字应保存重载');
      assert.ok(persistedRoles.editorHtml.includes('data-fmt="h"') && persistedRoles.editorHtml.includes('data-fmt="bu"'), '编辑区应回显角色标记');
      // 小标题/重点再次点击可取消、清除格式可取消
      const subCancel = await selectTextInElement(page, '.resume-inline-editor-pane .rich-line[data-edit-target="summary:0"]', 'AI产品设计与评测');
      assert.equal(subCancel.ok, true);
      await page.locator('[data-testid="format-subtitle"]').click();
      await page.waitForFunction(() => !document.querySelector('#resume-preview .resume-summary-line .resume-subtitle'), null, { timeout: 10000 });
      await page.locator('[data-testid="format-subtitle"]').click();
      await page.waitForFunction(() => Boolean(document.querySelector('#resume-preview .resume-summary-line .resume-subtitle')), null, { timeout: 10000 });
      // 导出 PDF：打印克隆与 PDF 文字层一致
      await page.evaluate(() => { try { window.dispatchEvent(new Event('jobflow:prepare-print')); } catch { /* ignore */ } });
      await page.waitForTimeout(120);
      const printRoles = await page.evaluate(() => ({
        sub: document.querySelectorAll('#print-root .resume-subtitle').length,
        em: document.querySelectorAll('#print-root .resume-emphasis').length,
        brackets: (document.querySelector('#print-root')?.textContent || '').includes('[[')
      }));
      assert.ok(printRoles.sub >= 1 && printRoles.em >= 1 && !printRoles.brackets, `打印克隆应保留小标题/重点且不显示标记：${JSON.stringify(printRoles)}`);
      const pdfBuffer = Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }));
      const pdfInfo = await inspectPdf(pdfBuffer);
      reporter.log(`  改版角色 PDF：${pdfInfo.pages} 页，${pdfInfo.width}×${pdfInfo.height} pt`);
      assert.ok(pdfInfo.pages >= 1, '角色编辑后 PDF 应正常输出');
      assert.ok(pdfInfo.width > 590 && pdfInfo.width < 600 && pdfInfo.height > 838 && pdfInfo.height < 845, 'PDF 页面应为 A4');
      assert.ok(pdfInfo.normalizedText.includes('AI产品设计与评测') && pdfInfo.normalizedText.includes('参与示例项目'));
      assert.equal(/\[\[|\]\]/.test(pdfInfo.text), false, 'PDF 文字层不应残留格式标记');
      const saveRoleResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveRoleResp, '保存取消再恢复后的角色');
      assertNoNewErrors(errors, errStart, '左右对照编辑与角色工具栏');
    });
    if (scenario.failed) return;

    await scenario.step('AI 优化：持久错误态、取消、本地降级、模式切换保留与本机草稿/替换确认', async () => {
      const errStart = errors.length;
      // 前一角色步骤在摘要行留下手改默认保护；AI 优化按约定跳过手改保护内容。
      // 这里刷新载入已保存版本（新会话无锁定）以验证“应用到当前草稿”本身。
      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await page.locator('[data-testid="resume-item"]').first().click();
      await waitVisible(page, '[data-testid="resume-editor"]', 15000);
      await ensureSplitOpen(page);
      const beforeSummary = await page.locator('#edit-basic-summary').inputValue();
      // 1) 拦截模拟 60 秒超时
      await page.route('**/api/resumes/optimize', async (route) => {
        await route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'AI_TIMEOUT', message: 'AI 请求超时（60 秒），请检查网络或稍后重试' } })
        });
      });
      await page.locator('[data-testid="btn-optimize-conservative"]').click();
      await waitVisible(page, '[data-testid="optimize-error"]', 10000);
      const errorInfo = await page.evaluate(() => {
        const box = document.querySelector('[data-testid="optimize-error"]');
        return {
          kind: box?.dataset.errorKind || '',
          text: box?.textContent || '',
          retry: Boolean(document.querySelector('[data-testid="optimize-retry"]')),
          local: Boolean(document.querySelector('[data-testid="optimize-local-fallback"]')),
          settings: Boolean(document.querySelector('[data-testid="optimize-go-settings"]')),
          unchanged: document.querySelector('#edit-basic-summary')?.value || ''
        };
      });
      assert.equal(errorInfo.kind, 'timeout', '应把 AI_TIMEOUT 分类为超时错误');
      assert.ok(errorInfo.text.includes('已等待') && errorInfo.text.includes('超时') && errorInfo.text.includes('简历内容未修改'), `持久错误态信息不足：${errorInfo.text.slice(0, 120)}`);
      assert.ok(errorInfo.retry && errorInfo.local && errorInfo.settings, '错误态应提供重试/本地规则优化/去设置按钮');
      assert.equal(errorInfo.unchanged, beforeSummary, '失败不应修改简历内容');
      takeExpectedResourceErrors(errors, /api\/resumes\/optimize/);
      await page.unroute('**/api/resumes/optimize');
      // 2) 本地规则降级成功、来源标识、统计与操作按钮
      await page.locator('[data-testid="optimize-local-fallback"]').click();
      await waitVisible(page, '[data-testid="optimize-result-card"]', 10000);
      const localInfo = await page.evaluate(() => ({
        source: document.querySelector('[data-testid="optimize-source"]')?.textContent || '',
        cardMode: document.querySelector('[data-testid="optimize-result-card"]')?.dataset.mode || '',
        errorGone: !document.querySelector('[data-testid="optimize-error"]'),
        actions: Array.from(document.querySelectorAll('.result-actions button')).map((b) => b.textContent.trim()),
        stats: Array.from(document.querySelectorAll('[data-testid^="optimize-stat-"]')).map((e) => e.textContent || ''),
        target: document.querySelector('[data-testid="optimize-target-badge"]')?.textContent || ''
      }));
      assert.ok(localInfo.source.includes('本地规则优化') && localInfo.source.includes('未联网'), `本地降级应标明未联网来源：${localInfo.source}`);
      assert.equal(localInfo.errorGone, true);
      assert.equal(localInfo.cardMode, 'conservative');
      assert.ok(localInfo.stats.length >= 3, '结果应显示改写/重排/建议补充统计');
      assert.ok(localInfo.actions.some((t) => t.includes('保存为优化版本')) && localInfo.actions.some((t) => t.includes('应用到当前草稿')) && localInfo.actions.some((t) => t.includes('重新生成')) && localInfo.actions.some((t) => t.includes('放弃')) && localInfo.actions.some((t) => t.includes('替换当前版本')), `结果操作按钮不完整：${localInfo.actions}`);
      // 3) 应用到当前草稿（未保存）：不得发起保存请求
      let saveWrites = 0;
      const countWrite = (req) => {
        if ((req.method() === 'PUT' && /\/api\/resumes\//.test(req.url())) || (req.method() === 'POST' && /\/api\/resumes$/.test(req.url()))) saveWrites += 1;
      };
      page.on('request', countWrite);
      await page.locator('[data-testid="optimize-apply-draft"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="resume-dirty-status"]')?.textContent.includes('有未保存修改'), null, { timeout: 10000 });
      assert.equal(saveWrites, 0, '应用到当前草稿不应自动保存或覆盖原经历库/简历');
      await page.waitForTimeout(150);
      page.off('request', countWrite);
      await page.locator('[data-testid="optimize-discard"]').click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="optimize-result-card"]') && Boolean(document.querySelector('[data-testid="optimize-empty"]')), null, { timeout: 5000 });
      // 4) 加载中取消，过期响应不得覆盖
      await page.route('**/api/resumes/optimize', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1600));
        try {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: '过期结果', source: 'live', content: { basic: { name: '过期' }, skills: [], items: [] }, changes: [] }) });
        } catch { /* ignore aborted */ }
      });
      await page.locator('[data-testid="btn-optimize-aggressive"]').click();
      await waitVisible(page, '[data-testid="optimize-loading"]', 5000);
      const loadingInfo = await page.evaluate(() => ({
        text: document.querySelector('[data-testid="optimize-loading"]')?.textContent || '',
        cancel: Boolean(document.querySelector('[data-testid="optimize-cancel"]')),
        elapsed: Boolean(document.querySelector('[data-testid="optimize-elapsed"]'))
      }));
      assert.ok(loadingInfo.text.includes('正在生成策略优化') && loadingInfo.text.includes('在线模型'), `加载态阶段文案异常：${loadingInfo.text.slice(0, 80)}`);
      assert.ok(loadingInfo.cancel && loadingInfo.elapsed, '加载态应显示取消按钮与已等待秒数');
      await page.locator('[data-testid="optimize-cancel"]').click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="optimize-loading"]') && Boolean(document.querySelector('[data-testid="optimize-empty"]')), null, { timeout: 5000 });
      await page.waitForTimeout(1900);
      assert.equal(await page.locator('[data-testid="optimize-result-card"]').count(), 0, '取消后的过期响应不应覆盖空态');
      await page.unroute('**/api/resumes/optimize');
      // 5) mock 模式下生成保守/策略两套结果，tab 切换互不丢失
      await page.locator('[data-testid="btn-optimize-conservative"]').click();
      await waitVisible(page, '[data-testid="optimize-result-card"]', 10000);
      await page.waitForFunction(() => document.querySelector('[data-testid="optimize-result-card"]')?.dataset.mode === 'conservative', null, { timeout: 10000 });
      await page.locator('[data-testid="btn-optimize-aggressive"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="optimize-result-card"]')?.dataset.mode === 'aggressive', null, { timeout: 10000 });
      const tabsState = await page.evaluate(() => ({
        cons: document.querySelector('[data-testid="optimize-result-tab-conservative"]')?.textContent || '',
        aggr: document.querySelector('[data-testid="optimize-result-tab-aggressive"]')?.textContent || '',
        hasBeforeAfter: document.querySelectorAll('.before-after, .reorder-item, .optimize-suggest').length > 0,
        source: document.querySelector('[data-testid="optimize-source"]')?.textContent || ''
      }));
      assert.ok(tabsState.cons.includes('保守优化') && !tabsState.cons.includes('未生成'), '保守优化结果应保留在 tab 中');
      assert.ok(tabsState.aggr.includes('策略优化') && !tabsState.aggr.includes('未生成'));
      assert.ok(tabsState.hasBeforeAfter, '结果展示应包含前后对比/重排/建议区');
      assert.ok(tabsState.source.includes('本地规则优化'), 'mock 模式结果应标明本地规则来源');
      await page.locator('[data-testid="optimize-result-tab-conservative"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="optimize-result-card"]')?.dataset.mode === 'conservative', null, { timeout: 5000 });
      await page.locator('[data-testid="optimize-result-tab-aggressive"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="optimize-result-card"]')?.dataset.mode === 'aggressive', null, { timeout: 5000 });
      // 6) 保存为新版本（不覆盖原版本）并清除旧目标结果
      const countBefore = await page.locator('[data-testid="resume-item"]').count();
      const createOptResp = waitResponse(page, 'POST', '/api/resumes');
      await page.locator('[data-testid="optimize-save-new"]').click();
      const createOptOk = await waitResponseOk(createOptResp, '保存优化版本');
      assert.ok([200, 201].includes(createOptOk.status()), '保存优化版本应成功');
      await page.waitForFunction((n) => document.querySelectorAll('[data-testid="resume-item"]').length === n + 1, countBefore, { timeout: 10000 });
      assert.equal(await page.locator('[data-testid="optimize-result-card"]').count(), 0, '保存新版本切换目标后应清空旧结果，防止误用');
      // 7) 切回原主简历，生成结果并测试替换确认（取消不发 PUT，确认才发 PUT）
      const items = page.locator('[data-testid="resume-item"]');
      await items.first().click();
      await waitVisible(page, '[data-testid="resume-editor"]', 10000);
      await ensureSplitOpen(page);
      await page.locator('[data-testid="btn-optimize-conservative"]').click();
      await waitVisible(page, '[data-testid="optimize-result-card"]', 10000);
      let putCount = 0;
      const countPut = (req) => { if (req.method() === 'PUT' && /\/api\/resumes\//.test(req.url())) putCount += 1; };
      page.on('request', countPut);
      await page.locator('[data-testid="optimize-apply"]').click();
      await waitVisible(page, '[data-testid="optimize-replace-confirm-box"]', 5000);
      await page.locator('[data-testid="optimize-replace-cancel"]').click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="optimize-replace-confirm-box"]'), null, { timeout: 5000 });
      await page.waitForTimeout(150);
      assert.equal(putCount, 0, '取消替换当前版本不应发起 PUT');
      const replaceResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="optimize-apply"]').click();
      await waitVisible(page, '[data-testid="optimize-replace-confirm-box"]', 5000);
      await page.locator('[data-testid="optimize-replace-confirm"]').click();
      await waitResponseOk(replaceResp, '确认替换当前版本');
      await page.waitForFunction(() => !document.querySelector('[data-testid="optimize-result-card"]'), null, { timeout: 10000 });
      assert.equal(putCount, 1, '确认替换应只发起一次 PUT');
      page.off('request', countPut);
      assertNoNewErrors(errors, errStart, 'AI 优化错误/降级/结果与替换确认');
    });
    if (scenario.failed) return;

    await scenario.step('改版流程全程无 console/page 错误', async () => {
      assert.deepEqual(errors, [], `存在 console/page 错误：${errors.join(' | ')}`);
    });
  } catch (err) {
    reporter.log(`[简历中心改版与 AI 优化] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[简历中心改版与 AI 优化] 未预期异常', err);
  } finally {
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (server) await server.close(); } catch { /* ignore */ }
  }
}

async function main() {
  const reporter = createReporter();
  console.log('JobFlow 浏览器 E2E 测试（本地服务器 + GitHub Pages 演示站）\n');

  let browser = null;
  let browserInfo = '';
  try {
    reporter.log('正在启动浏览器…');
    const launched = await launchBrowser();
    browser = launched.browser;
    browserInfo = launched.info;
    reporter.log(`浏览器：${browserInfo}\n`);
    const only = String(process.env.E2E_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
    const want = (name) => !only.length || only.includes(name);
    if (want('local')) {
      await runLocalScenario({ browser, reporter });
      reporter.log('');
    }
    if (want('import')) {
      await runResumeImportScenario({ browser, reporter });
      reporter.log('');
    }
    if (want('split')) {
      await runSplitEditorScenario({ browser, reporter });
      reporter.log('');
    }
    if (want('dynamic')) {
      await runDynamicSectionsScenario({ browser, reporter });
      reporter.log('');
    }
    if (want('redesign')) {
      await runRedesignScenario({ browser, reporter });
      reporter.log('');
    }
    for (const mode of ['local', 'mock']) {
      if (!want(`job-resumes-${mode}`) && !only.includes('job-resumes')) continue;
      await runJobResumeScenario({
        browser, reporter, startLocalServer, mode,
        resumeText: LOCAL_UPLOAD_RESUME_TEXT, jd: LOCAL_JD, transcript: LOCAL_TRANSCRIPT,
      });
      reporter.log('');
    }
    if (want('demo')) await runDemoScenario({ browser, reporter, root: ROOT });
    if (want('en-demo') || (only.includes('en-demo'))) await runEnglishDemoScenario({ browser, reporter, root: ROOT });
    if (want('repair')) {
      await runRepairScenario({ browser, reporter, startLocalServer });
      reporter.log('');
    }
  } catch (err) {
    reporter.fail('[E2E 启动/调度]', err);
  } finally {
    try { if (browser) await browser.close(); } catch { /* ignore */ }
  }

  console.log('\n—— 测试总结 ——');
  console.log(`浏览器：${browserInfo || '未启动'}`);
  console.log(`通过 ${reporter.passed} 步，失败 ${reporter.failed} 步，跳过 ${reporter.skipped} 步`);
  if (reporter.failed > 0) {
    console.log(`失败截图目录：${reporter.shotDir}`);
    console.log('失败步骤：');
    for (const r of reporter.results) {
      if (!r.ok) console.log(`  - ${r.name}: ${r.message}`);
    }
  }
  reporter.cleanupShots();
  process.exit(reporter.failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('E2E 运行器异常：', err);
  process.exit(1);
});

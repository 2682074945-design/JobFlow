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
  countOf,
  createReporter,
  createScenario,
  getFreePort,
  inspectPdf,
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
      await waitVisible(page, '[data-testid="profile-form"]');
      await page.locator('[data-testid="profile-form"] [data-bind="basic.name"]').fill('测试用户');
      await page.locator('[data-testid="profile-form"] [data-bind="basic.title"]').fill('AI 产品经理');
      await page.locator('[data-testid="profile-form"] [data-bind="basic.email"]').fill('test@example.com');
      await page.locator('[data-testid="profile-form"] [data-bind="basic.location"]').fill('杭州');
      await page.locator('[data-testid="profile-form"] [data-bind="basic.summary"]').fill('2 年产品经验，熟悉需求分析、数据分析与 Prompt 工程。');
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
        assert.ok(uploadTitle.includes('AI 产品经理'), `上传解析后求职方向应为 AI 产品经理，实际：${uploadTitle}`);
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
      assert.ok(photoPreviewInfo.sectionTitles.includes('个人优势') && photoPreviewInfo.sectionTitles.includes('工作经历') && photoPreviewInfo.sectionTitles.includes('教育经历'), `章节标题应使用旧版 navy 模板名称，实际：${photoPreviewInfo.sectionTitles.join(' / ')}`);
      assert.ok(!photoPreviewInfo.sectionTitles.includes('个人简介') && !photoPreviewInfo.sectionTitles.includes('教育背景'), `不应再出现旧章节名，实际：${photoPreviewInfo.sectionTitles.join(' / ')}`);
      assertNoNewErrors(errors, errStart, '上传证件照');
    });
    if (scenario.failed) return;

    /* ------------------------------ 2d. 排版设置 ------------------------------ */
    await scenario.step('简历页：调整排版字号 → 预览 CSS 变量更新、单页状态可见并随经历库保存', async () => {
      const errStart = errors.length;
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
      await waitVisible(page, '[data-testid="resume-basic-title"]');
      await waitVisible(page, '[data-testid="resume-summary"]');
      await waitVisible(page, '[data-testid="resume-dirty-status"]');
      assert.equal((await page.locator('[data-testid="resume-dirty-status"]').innerText()).trim(), '已保存', '刚打开的简历应显示已保存');

      const editedTitle = 'AI 产品经理（直接编辑）';
      await page.locator('[data-testid="resume-basic-title"]').fill(editedTitle);
      await page.waitForFunction((expected) => {
        const panel = document.querySelector('#resume-preview .name-panel');
        const status = document.querySelector('[data-testid="resume-dirty-status"]');
        return Boolean(panel && panel.textContent.includes(expected) && status && status.textContent.includes('有未保存修改'));
      }, editedTitle, { timeout: 10000 });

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
      assertNoNewErrors(errors, errStart, '岗位页');
    });
    if (scenario.failed) return;

    /* ------------------------------ 3b. 岗位截图与插件面板 ------------------------------ */
    await scenario.step('岗位页：插件面板与工作台地址可见；上传岗位截图提示需配置视觉模型且保留草稿', async () => {
      const errStart = errors.length;
      await waitVisible(page, '[data-testid="plugin-panel"]');
      await waitVisible(page, '[data-testid="plugin-workbench-url"]');
      const workbenchUrl = (await page.locator('[data-testid="plugin-workbench-url"]').innerText()).trim();
      assert.equal(workbenchUrl, baseUrl, `插件面板工作台地址应为当前服务 origin，实际：${workbenchUrl}`);
      await waitVisible(page, '[data-testid="plugin-job-count"]');
      const beforeCount = Number((await page.locator('[data-testid="plugin-job-count"]').innerText()).trim());
      assert.equal(beforeCount, 0, `初始插件导入岗位数应为 0，实际：${beforeCount}`);

      const draftJd = '截图上传前已填写的岗位 JD 草稿：负责 AI 产品需求分析与 PRD 撰写。';
      const draftTitle = '截图前草稿岗位';
      await page.locator('[data-testid="job-add-text"]').fill(draftJd);
      await page.locator('[data-testid="job-add-title"]').fill(draftTitle);

      const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-e2e-jobshot-'));
      const shotFile = path.join(shotDir, '岗位截图.png');
      fs.writeFileSync(shotFile, Buffer.from(TINY_PNG_BASE64, 'base64'));
      try {
        const imageRespPromise = waitResponse(page, 'POST', '/api/jobs/parse-image');
        await page.locator('[data-testid="job-screenshot-file"]').setInputFiles(shotFile);
        const imageResp = await imageRespPromise;
        assert.equal(imageResp.status(), 400, `模拟模式岗位截图接口应返回 400，实际 HTTP ${imageResp.status()}`);
        let imageBody = {};
        try { imageBody = await imageResp.json(); } catch { imageBody = {}; }
        const errCode = imageBody && imageBody.error ? imageBody.error.code : '';
        const errMsg = imageBody && imageBody.error ? String(imageBody.error.message || '') : '';
        assert.equal(errCode, 'VISION_REQUIRED', `接口错误码应为 VISION_REQUIRED，实际：${errCode}`);
        assert.ok(/需要配置支持图片理解的模型/.test(errMsg), `接口应返回中文视觉模型提示，实际：${errMsg}`);

        await waitForText(page, '[data-testid="job-screenshot-status"]', /需要配置支持图片理解的模型/);
        const shotStatus = (await page.locator('[data-testid="job-screenshot-status"]').innerText()).trim();
        assert.ok(
          shotStatus.includes('识别失败') && shotStatus.includes('qwen-vl-plus'),
          `截图状态行应展示中文错误提示，实际：${shotStatus}`
        );

        // Chrome 会把该 400 fetch 记为一条资源级 console error：仅提取并移除这一条预期错误，其它错误照常失败
        const expectedMatcher = /status of 400.*\/api\/jobs\/parse-image/;
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline && listExpectedResourceErrors(errors, expectedMatcher).length < 1) {
          await sleep(50);
        }
        const matched = takeExpectedResourceErrors(errors, expectedMatcher);
        assert.equal(
          matched.length,
          1,
          `应仅出现一次岗位截图上传的预期 400 资源错误，实际 ${matched.length} 条：${matched.join(' | ') || '（无）'}`
        );

        assert.equal(await page.locator('[data-testid="job-add-text"]').inputValue(), draftJd, '截图识别失败后原 JD 草稿应保留');
        assert.equal(await page.locator('[data-testid="job-add-title"]').inputValue(), draftTitle, '截图识别失败后原岗位名称草稿应保留');
        assertNoNewErrors(errors, errStart, '岗位截图上传');
      } finally {
        try { fs.rmSync(shotDir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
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
        return el && Number(String(el.textContent || '').trim()) === expected;
      }, beforeCount + 1, { timeout: 8000 });
      const afterCount = Number((await page.locator('[data-testid="plugin-job-count"]').innerText()).trim());
      reporter.log(`  插件导入岗位计数：${beforeCount} → ${afterCount}`);
      assert.equal(afterCount, beforeCount + 1, '插件导入岗位计数应增加 1');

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
    await runLocalScenario({ browser, reporter });
    reporter.log('');
    await runDemoScenario({ browser, reporter, root: ROOT });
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

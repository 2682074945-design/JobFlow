// 演示站 E2E：构建 docs/ → Node 静态服务器托管 → 无外部网络请求、各页面内容、演示交互与持久化、深链
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  attachErrorCollectors,
  assertNoNewErrors,
  countOf,
  createScenario,
  TINY_PNG_BASE64,
  waitForText,
  waitVisible,
} from './lib.mjs';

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
  '.md': 'text/markdown; charset=utf-8',
};

const ALLOWED_EXACT = new Set([
  '/',
  '/index.html',
  '/app.js',
  '/styles.css',
  '/demo-flag.js',
  '/demo-data.json',
  '/lang-switch.js',
]);

function isAllowedStaticPath(pathname) {
  if (ALLOWED_EXACT.has(pathname)) return true;
  if (pathname.startsWith('/views/') || pathname.startsWith('/lib/')) {
    return /\.(js|css)$/.test(pathname);
  }
  if (pathname.startsWith('/assets/')) {
    return /\.(svg|png|jpe?g|webp)$/i.test(pathname);
  }
  return false;
}

const PROGRESS = ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer'];

function reachedIndex(app) {
  if (!app || typeof app !== 'object') return -1;
  let best = 0;
  if (PROGRESS.includes(app.stage)) best = Math.max(best, PROGRESS.indexOf(app.stage));
  for (const event of app.events || []) {
    if (!event || event.type !== 'stage') continue;
    if (PROGRESS.includes(event.to)) best = Math.max(best, PROGRESS.indexOf(event.to));
  }
  return best;
}

function startStaticServer(docsDir) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      res.statusCode = 400;
      res.end('Bad Request');
      return;
    }
    requests.push(pathname);
    let rel = pathname.replace(/^\/+/, '');
    if (!rel) rel = 'index.html';
    const file = path.resolve(docsDir, rel);
    if (file !== docsDir && !file.startsWith(docsDir + path.sep)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Not Found');
        return;
      }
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
      resolve({
        server,
        port,
        requests,
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

export async function runDemoScenario({ browser, reporter, root }) {
  const scenario = createScenario({ reporter, title: '演示站' });
  const errors = [];
  const requests = [];
  let staticServer = null;
  let context = null;
  const docsDir = path.join(root, 'docs');
  const zhDocsDir = path.join(root, 'docs', 'zh');
  const demoDataPath = path.join(root, 'examples', 'demo-data.json');
  const enDemoDataPath = path.join(root, 'examples', 'demo-data.en.json');
  const NEW_JD = [
    '岗位：AI 产品经理（演示新增）',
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
  const NEW_COMPANY = '示例未来科技有限公司';
  const DEMO_UPLOAD_RESUME_TEXT = [
    '演示上传用户',
    '求职方向：AI 产品经理',
    '所在城市：杭州',
    '邮箱：demo-upload@example.com',
    '个人简介：3 年产品经验，熟悉需求分析、数据分析与 Prompt 工程。',
    '专业技能：需求分析，数据分析，Prompt 工程，用户研究',
    '工作经历',
    '示例未来科技有限公司 产品经理 2022-07 - 至今',
    '- 负责 AI 产品需求分析与 PRD 撰写，推动大模型能力落地',
  ].join('\n');

  try {
    /* ------------------------------ 0. 构建演示站 ------------------------------ */
    await scenario.step('构建演示站 docs/（npm run build:demo）', async () => {
      const result = spawnSync(process.execPath, ['scripts/build-demo.mjs'], {
        cwd: root,
        encoding: 'utf8',
        timeout: 60000,
      });
      if (result.status !== 0) {
        throw new Error(`build-demo 失败（exit ${result.status}）：${(result.stderr || result.stdout || '').slice(-600)}`);
      }
      for (const rel of ['docs/index.html', 'docs/demo-data.json', 'docs/demo-flag.js', 'docs/.nojekyll', 'docs/app.js']) {
        assert.ok(fs.existsSync(path.join(root, rel)), `缺少构建产物 ${rel}`);
      }
      const built = fs.readFileSync(path.join(docsDir, 'index.html'), 'utf8');
      assert.ok(built.includes('demo-flag.js'), 'docs/index.html 未注入 demo-flag.js');
      assert.ok(built.includes('i18n-en.js'), 'docs/index.html 未注入 i18n-en.js');
      assert.equal(
        fs.readFileSync(path.join(docsDir, 'demo-data.json'), 'utf8'),
        fs.readFileSync(enDemoDataPath, 'utf8'),
        'docs/demo-data.json 应与 examples/demo-data.en.json 一致'
      );
      const zhBuilt = fs.readFileSync(path.join(zhDocsDir, 'index.html'), 'utf8');
      assert.ok(zhBuilt.includes('demo-flag.js'), 'docs/zh/index.html 未注入 demo-flag.js');
      assert.equal(
        fs.readFileSync(path.join(zhDocsDir, 'demo-data.json'), 'utf8'),
        fs.readFileSync(demoDataPath, 'utf8'),
        'docs/zh/demo-data.json 应与 examples/demo-data.json 一致'
      );
    });
    if (scenario.failed) return;

    const demoData = JSON.parse(fs.readFileSync(demoDataPath, 'utf8'));
    staticServer = await startStaticServer(zhDocsDir);
    const baseUrl = staticServer.baseUrl;

    context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
    context.on('request', (req) => {
      const url = req.url();
      if (url.startsWith('data:')) return;
      requests.push(url);
    });

    const openPage = async () => {
      const page = await context.newPage();
      attachErrorCollectors(page, errors);
      return page;
    };

    const page = await openPage();
    scenario.setPage(page);

    /* ------------------------------ 1. 首页 ------------------------------ */
    await scenario.step('首页加载：演示模式横幅与示例统计、待办', async () => {
      const errStart = errors.length;
      await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
      await waitVisible(page, '[data-testid="app-shell"]');
      await waitVisible(page, '[data-testid="dashboard-view"]');
      await waitVisible(page, '[data-testid="ai-mode-banner"]');
      const banner = await page.locator('[data-testid="ai-mode-banner"]').innerText();
      assert.ok(banner.includes('演示模式'), `横幅应显示演示模式，实际：${banner}`);

      const apps = demoData.applications || [];
      const expected = {
        'stat-saved': (demoData.jobs || []).length,
        'stat-contacted': apps.filter((a) => reachedIndex(a) >= 1).length,
        'stat-sent': apps.filter((a) => reachedIndex(a) >= 2).length,
        'stat-interview': apps.filter((a) => reachedIndex(a) >= 3).length,
        'stat-offer': apps.filter((a) => reachedIndex(a) >= 4).length,
      };
      assert.equal(expected['stat-saved'], 4, '示例数据应有 4 个岗位');
      assert.equal(expected['stat-sent'], 3, '示例数据应有 3 条曾到达已发简历');
      for (const [testid, value] of Object.entries(expected)) {
        await page.waitForFunction(
          ({ selector, value }) => {
            const el = document.querySelector(selector);
            return el && String(el.textContent || '').trim() === String(value);
          },
          { selector: `[data-testid="${testid}"]`, value },
          { timeout: 10000 }
        );
        const actual = (await page.locator(`[data-testid="${testid}"]`).innerText()).trim();
        assert.equal(actual, String(value), `${testid} 应显示示例统计 ${value}，实际 ${actual}`);
      }
      await waitVisible(page, '[data-testid="dashboard-todos"]');
      const todosText = (await page.locator('[data-testid="dashboard-todos"]').innerText()).trim();
      assert.ok(todosText.length > 0, '首页待办区域应有示例待办内容');
      await waitVisible(page, '[data-testid="dashboard-practice-btn"]');
      assertNoNewErrors(errors, errStart, '演示站首页');
    });
    if (scenario.failed) return;

    /* ------------------------------ 2. 各页面内容 ------------------------------ */
    const pageChecks = [
      {
        name: '简历页：3 个简历版本可见',
        nav: 'nav-resume',
        view: '[data-testid="resume-view"]',
        check: async () => {
          await waitVisible(page, '[data-testid="resume-list"]');
          await page.waitForFunction(() => document.querySelectorAll('[data-testid="resume-item"]').length >= 3, null, { timeout: 10000 });
          const n = await countOf(page, '[data-testid="resume-item"]');
          assert.ok(n >= 3, `应显示 3 个简历版本，实际 ${n}`);
          await waitVisible(page, '[data-testid="resume-upload-btn"]');
          await page.locator('[data-testid="toggle-layout-panel"]').click();
          await waitVisible(page, '[data-testid="layout-font-size"]');
          await page.waitForFunction(() => {
            const img = document.querySelector('#resume-preview .resume-photo');
            return Boolean(img && img.complete && img.naturalWidth > 0);
          }, null, { timeout: 10000 });
          const resumeInfo = await page.evaluate(() => {
            const img = document.querySelector('#resume-preview .resume-photo');
            const panel = document.querySelector('#resume-preview .name-panel');
            const titles = document.querySelectorAll('#resume-preview .resume-section-title');
            const paper = document.querySelector('#resume-preview .resume-paper');
            const frame = document.querySelector('#resume-preview .resume-photo-frame');
            const slider = document.querySelector('[data-testid="layout-font-size"]');
            const status = document.querySelector('[data-testid="resume-page-status"]');
            return {
              photoSrc: img ? img.getAttribute('src') || '' : '',
              hasPanel: Boolean(panel),
              titleCount: titles.length,
              sectionTitles: Array.from(document.querySelectorAll('#resume-preview .resume-section-title h3')).map((el) => (el.textContent || '').trim()),
              nameColor: panel && panel.querySelector('h1') ? getComputedStyle(panel.querySelector('h1')).color : '',
              nameBg: panel ? getComputedStyle(panel).backgroundColor : '',
              paperBg: paper ? getComputedStyle(paper).backgroundColor : '',
              paperBorderColor: paper ? getComputedStyle(paper).borderLeftColor : '',
              titleColor: titles[0] ? getComputedStyle(titles[0].querySelector('h3')).color : '',
              photoRadius: frame ? getComputedStyle(frame).borderRadius : '',
              sliderVisible: Boolean(slider && slider.offsetParent !== null),
              statusText: status ? status.textContent || '' : '',
            };
          });
          assert.ok(resumeInfo.photoSrc.startsWith('data:image/'), `演示简历头像应为 data:image 开头，实际：${resumeInfo.photoSrc.slice(0, 40)}`);
          assert.ok(resumeInfo.hasPanel, '演示简历应包含 .name-panel 姓名区');
          assert.ok(resumeInfo.titleCount >= 3, `演示简历应包含旧版 .resume-section-title，实际 ${resumeInfo.titleCount}`);
          assert.ok(resumeInfo.sliderVisible, '演示站应显示排版设置 layout-font-size');
          assert.ok(/单页范围内|内容超出一页/.test(resumeInfo.statusText), `单页状态文案异常：${resumeInfo.statusText}`);
          assert.deepEqual(
            resumeInfo.sectionTitles,
            ['个人优势', '工作经历', '项目经历', '教育经历', '专业技能'],
            `演示简历章节名称与顺序应为旧版 navy 模板顺序，实际：${resumeInfo.sectionTitles.join(' / ')}`
          );
          assert.equal(resumeInfo.nameColor, 'rgb(34, 63, 114)', '左上角姓名应为深蓝 #223F72');
          assert.equal(resumeInfo.nameBg, 'rgb(255, 255, 255)', '姓名区应为白底（不得为彩色姓名块）');
          assert.equal(resumeInfo.paperBg, 'rgb(255, 255, 255)', '纸张背景应为纯白 #fff');
          assert.equal(resumeInfo.paperBorderColor, 'rgb(34, 63, 114)', '纸张左右竖条应为深蓝 #223F72');
          assert.equal(resumeInfo.titleColor, 'rgb(34, 63, 114)', '章节标题应为深蓝 #223F72');
          assert.equal(resumeInfo.photoRadius, '0px', '右上角证件照应为方角');
        },
      },
      {
        name: '岗位页：4 个示例岗位可见',
        nav: 'nav-jobs',
        view: '[data-testid="jobs-view"]',
        check: async () => {
          await waitVisible(page, '[data-testid="job-list"]');
          await page.waitForFunction(() => document.querySelectorAll('[data-testid="job-item"]').length >= 4, null, { timeout: 10000 });
          const listText = await page.locator('[data-testid="job-list"]').innerText();
          assert.ok(listText.includes('澄光智能'), '岗位列表应包含示例岗位');
          await waitVisible(page, '[data-testid="plugin-panel"]');
          await waitVisible(page, '[data-testid="plugin-job-count"]');
          assert.equal(await page.locator('[data-testid="plugin-panel"]').getAttribute('data-placement'), 'top', '演示站历史导入未连接时首次引导应在顶部');
          const demoSummary = await page.locator('[data-testid="plugin-panel"] summary').innerText();
          assert.ok(demoSummary.includes('历史导入') && demoSummary.includes('查看安装'), `演示站历史导入摘要应简洁，实际：${demoSummary}`);
          await page.locator('[data-testid="plugin-panel"] summary').click();
          await waitVisible(page, '[data-testid="plugin-workbench-url"]');
          const workbenchUrl = (await page.locator('[data-testid="plugin-workbench-url"]').innerText()).trim();
          assert.equal(workbenchUrl, baseUrl, `演示站插件面板工作台地址应为当前站点 origin，实际：${workbenchUrl}`);
          assert.ok((await page.locator('[data-testid="plugin-panel"]').innerText()).includes('不代表当前浏览器扩展在线'), '演示站历史导入不得冒充实时在线');
          await page.locator('[data-testid="plugin-panel"] summary').click();
        },
      },
      {
        name: '投递看板：4 条示例投递卡片可见',
        nav: 'nav-applications',
        view: '[data-testid="applications-view"]',
        check: async () => {
          await waitVisible(page, '[data-testid="applications-board"]');
          await page.waitForFunction(() => document.querySelectorAll('[data-testid="app-card"]').length >= 4, null, { timeout: 10000 });
          const n = await countOf(page, '[data-testid="app-card"]');
          assert.ok(n >= 4, `应显示 4 条投递卡片，实际 ${n}`);
        },
      },
      {
        name: '模拟面试页：历史记录与准备区有内容',
        nav: 'nav-interview',
        view: '[data-testid="interview-view"]',
        check: async () => {
          await waitVisible(page, '[data-testid="interview-setup"]');
          await waitVisible(page, '[data-testid="interview-history"]');
          await page.waitForFunction(() => document.querySelectorAll('[data-testid="interview-history-item"]').length >= 2, null, { timeout: 10000 });
          const n = await countOf(page, '[data-testid="interview-history-item"]');
          assert.ok(n >= 2, `应有至少 2 条模拟面试历史，实际 ${n}`);
        },
      },
      {
        name: '复盘页：示例复盘与详情可见',
        nav: 'nav-review',
        view: '[data-testid="review-view"]',
        check: async () => {
          await waitVisible(page, '[data-testid="review-list"]');
          await page.waitForFunction(() => document.querySelectorAll('[data-testid="review-list-item"]').length >= 1, null, { timeout: 10000 });
          const listText = await page.locator('[data-testid="review-list"]').innerText();
          assert.ok(listText.includes('复盘'), '复盘列表应有示例复盘');
        },
      },
      {
        name: '分析页：漏斗数字与周报内容可见',
        nav: 'nav-analytics',
        view: '[data-testid="analytics-view"]',
        check: async () => {
          await waitVisible(page, '[data-testid="analytics-funnel"]');
          await waitVisible(page, '[data-testid="analytics-weekly"]');
          await waitForText(page, '[data-testid="analytics-funnel"]', /待投递/);
          const funnelText = await page.locator('[data-testid="analytics-funnel"]').innerText();
          assert.match(funnelText, /\d/, '漏斗区域应包含数字');
          const weeklyText = (await page.locator('[data-testid="analytics-weekly"]').innerText()).trim();
          assert.ok(weeklyText.length >= 20, '周报区域应有内容');
          assert.equal(await countOf(page, '[data-testid="analytics-limitation"]'), 0, '4 条投递不应显示样本不足提示');
        },
      },
      {
        name: '设置页：演示模式与导出按钮可见',
        nav: 'nav-settings',
        view: '[data-testid="settings-view"]',
        check: async () => {
          await waitVisible(page, '[data-testid="settings-mode"]');
          const modeText = await page.locator('[data-testid="settings-mode"]').innerText();
          assert.ok(/demo|演示/.test(modeText), `设置页应显示演示模式，实际：${modeText.slice(0, 80)}`);
          await waitVisible(page, '[data-testid="data-export"]');
          await waitVisible(page, '[data-testid="demo-reset"]');
        },
      },
    ];

    for (const item of pageChecks) {
      await scenario.step(item.name, async () => {
        const errStart = errors.length;
        await page.locator(`[data-testid="${item.nav}"]`).click();
        await waitVisible(page, item.view);
        await item.check();
        assertNoNewErrors(errors, errStart, item.name);
      });
      if (scenario.failed) return;
    }

    /* ------------------------------ 2b. 上传已有简历（演示模式） ------------------------------ */
    await scenario.step('演示交互：上传已有简历入口首屏可见，.txt 可解析、.pdf 提示演示模式限制', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-resume"]').click();
      await waitVisible(page, '[data-testid="resume-view"]');
      await waitVisible(page, '[data-testid="resume-upload-btn"]');
      const btnInViewport = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="resume-upload-btn"]');
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.top < window.innerHeight;
      });
      assert.ok(btnInViewport, '「上传已有简历」按钮应在简历中心首屏可见');
      const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-demo-upload-'));
      const txtFile = path.join(uploadDir, '演示上传简历.txt');
      const pdfFile = path.join(uploadDir, '演示上传简历.pdf');
      fs.writeFileSync(txtFile, DEMO_UPLOAD_RESUME_TEXT, 'utf8');
      fs.writeFileSync(pdfFile, '%PDF-1.4 demo pdf placeholder', 'utf8');
      try {
        await page.locator('[data-testid="resume-upload-file"]').setInputFiles(txtFile);
        await waitForText(page, '[data-testid="resume-upload-status"]', /已解析.*保存经历库/);
        const statusText = (await page.locator('[data-testid="resume-upload-status"]').innerText()).trim();
        assert.ok(statusText.includes('演示上传简历.txt'), `演示模式 .txt 上传状态应包含文件名，实际：${statusText}`);
        await page.waitForFunction(() => {
          const el = document.querySelector('[data-testid="profile-form"] [data-bind="basic.name"]');
          return el && el.value === '演示上传用户';
        }, null, { timeout: 10000 });
        await page.locator('[data-testid="resume-upload-file"]').setInputFiles(pdfFile);
        await waitForText(page, '[data-testid="resume-upload-status"]', /演示模式仅支持 \.txt \/ \.md/);
        const pdfStatus = (await page.locator('[data-testid="resume-upload-status"]').innerText()).trim();
        assert.ok(pdfStatus.includes('本地部署版'), `演示模式 .pdf 上传应提示本地部署版支持，实际：${pdfStatus}`);
        const nameAfterError = await page.locator('[data-testid="profile-form"] [data-bind="basic.name"]').inputValue();
        assert.equal(nameAfterError, '演示上传用户', '上传失败不应清空已解析的经历库草稿');
      } finally {
        try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
      assertNoNewErrors(errors, errStart, '演示站上传已有简历');
    });
    if (scenario.failed) return;

    /* ------------------------------ 2b2. 证件照上传与刷新持久化（演示模式） ------------------------------ */
    await scenario.step('演示交互：上传证件照并保存 → 刷新后头像仍在', async () => {
      const errStart = errors.length;
      const pane = page.locator('[data-testid="resume-inline-editor-pane"]');
      if (!(await pane.isVisible().catch(() => false))) await page.locator('[data-testid="toggle-split-editor"]').click();
      await page.locator('.resume-inline-editor-pane [data-action="profile-tab"][data-tab="basic"]').click();
      await page.waitForSelector('[data-testid="profile-photo-file"]', { state: 'attached', timeout: 10000 });
      const originalSrc = await page.evaluate(() => {
        const img = document.querySelector('[data-testid="profile-photo-preview"]');
        return img ? img.src : '';
      });
      assert.ok(originalSrc.startsWith('data:image/'), `演示站初始证件照应为 data:image，实际：${originalSrc.slice(0, 40)}`);
      await page.locator('[data-testid="profile-photo-file"]').setInputFiles({
        name: '演示证件照.png',
        mimeType: 'image/png',
        buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
      });
      await page.waitForFunction((original) => {
        const img = document.querySelector('[data-testid="profile-photo-preview"]');
        return Boolean(img && img.src.startsWith('data:image/') && img.src !== original);
      }, originalSrc, { timeout: 10000 });
      await waitVisible(page, '[data-testid="profile-photo-remove"]');
      const uploadedSrc = await page.evaluate(() => {
        const img = document.querySelector('[data-testid="profile-photo-preview"]');
        return img ? img.src : '';
      });
      assert.ok(uploadedSrc.startsWith('data:image/'), '演示模式上传后缩略图应为 data:image');
      await page.locator('[data-testid="profile-save"]').click();
      await page.waitForFunction((uploaded) => {
        try {
          const raw = window.localStorage.getItem('jobflow-demo-v2');
          if (!raw) return false;
          const data = JSON.parse(raw);
          return Boolean(data && data.profile && data.profile.basic && data.profile.basic.photo === uploaded);
        } catch {
          return false;
        }
      }, uploadedSrc, { timeout: 10000 });
      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="app-shell"]');
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await page.waitForFunction((uploaded) => {
        const profileImg = document.querySelector('[data-testid="profile-photo-preview"]');
        const previewImg = document.querySelector('#resume-preview .resume-photo');
        return Boolean(
          profileImg && profileImg.src === uploaded
          && previewImg && previewImg.src === uploaded
        );
      }, uploadedSrc, { timeout: 15000 });
      await waitVisible(page, '[data-testid="resume-page-status"]', 10000);
      assertNoNewErrors(errors, errStart, '演示站证件照上传与刷新');
    });
    if (scenario.failed) return;

    /* ------------------------------ 2c. 岗位截图上传（演示模式） ------------------------------ */
    await scenario.step('演示交互：岗位面板折叠为一行，演示模式截图识别入口禁用并说明替代路径', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-jobs"]').click();
      await waitVisible(page, '[data-testid="jobs-view"]');
      await waitVisible(page, '[data-testid="plugin-panel"]');
      await waitVisible(page, '[data-testid="plugin-job-count"]');
      assert.equal(await page.locator('[data-testid="plugin-panel"]').getAttribute('data-placement'), 'top', '演示站首次/历史导入顶部简洁可展开');
      assert.equal(
        await page.locator('[data-testid="plugin-workbench-url"]').isVisible(),
        false,
        '演示站插件安装说明默认折叠，不挤占岗位首屏'
      );
      await page.locator('[data-testid="plugin-panel"] summary').click();
      await waitVisible(page, '[data-testid="plugin-workbench-url"]');
      const pluginText = await page.locator('[data-testid="plugin-panel"]').innerText();
      assert.ok(pluginText.includes('侧边栏顶部连接状态'), '插件说明应指向侧边栏真实设置入口');
      assert.equal(pluginText.includes('插件弹窗右上角'), false, '不应再指向不存在的插件弹窗');
      await page.locator('[data-testid="plugin-panel"] summary').click();

      const draftJd = '演示模式截图上传前的岗位 JD 草稿';
      await page.locator('[data-testid="job-add-text"]').fill(draftJd);
      const shotBtn = page.locator('[data-testid="job-screenshot-btn"]');
      assert.equal(await shotBtn.isDisabled(), true, '演示模式截图识别按钮应为禁用状态');
      assert.equal(await page.locator('[data-testid="job-screenshot-file"]').isDisabled(), true, '演示模式截图文件输入应禁用');
      await waitForText(page, '[data-testid="job-screenshot-status"]', /演示模式暂不支持截图识别/);
      const hintText = (await page.locator('[data-testid="job-screenshot-hint"]').innerText()).trim();
      assert.ok(hintText.includes('粘贴 JD') && hintText.includes('浏览器扩展'), `演示模式截图入口应说明替代方案，实际：${hintText}`);
      assert.equal(await page.locator('[data-testid="job-add-text"]').inputValue(), draftJd, '演示模式截图入口禁用后不应清空原 JD 草稿');
      assertNoNewErrors(errors, errStart, '演示站岗位截图');
    });
    if (scenario.failed) return;

    /* ------------------------------ 3. 演示交互：新增岗位 + 模拟 AI ------------------------------ */
    await scenario.step('演示交互：新增岗位（解析 JD → 保存）', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-jobs"]').click();
      await waitVisible(page, '[data-testid="jobs-view"]');
      await page.locator('[data-testid="job-add-text"]').fill(NEW_JD);
      await page.locator('[data-testid="job-add-parse"]').click();
      await waitVisible(page, '[data-testid="job-add-parsed"]', 10000);
      await page.waitForFunction(() => {
        const title = document.querySelector('[data-testid="job-add-title"]');
        const company = document.querySelector('[data-testid="job-add-company"]');
        return Boolean(
          (title && /AI 产品经理/.test(title.value)) ||
          (company && /示例未来科技/.test(company.value))
        );
      }, null, { timeout: 10000 });
      await page.locator('[data-testid="job-add-save"]').click();
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="job-item"]').length >= 5, null, { timeout: 10000 });
      const listText = await page.locator('[data-testid="job-list"]').innerText();
      assert.ok(listText.includes(NEW_COMPANY), '新增岗位应出现在岗位列表');
      assertNoNewErrors(errors, errStart, '演示站新增岗位');
    });
    if (scenario.failed) return;

    await scenario.step('演示交互：匹配分析出现分数、生成打招呼话术', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="job-analyze"]').click();
      await waitVisible(page, '[data-testid="job-score"]', 10000);
      await waitForText(page, '[data-testid="job-score"]', /\d/);
      await page.locator('[data-testid="job-greeting"]').click();
      await waitVisible(page, '[data-testid="job-greeting-text"]', 10000);
      const greeting = (await page.locator('[data-testid="job-greeting-text"]').innerText()).trim();
      assert.ok(greeting.length >= 10, `打招呼话术内容过短：${greeting}`);
      assert.ok(!greeting.includes('杭州'), `演示话术正文不得提及城市/所在地：${greeting}`);
      const demoJobItem = page.locator('[data-testid="job-item"]', { hasText: NEW_COMPANY }).first();
      await demoJobItem.locator('[data-testid="job-greeted-badge"]').waitFor({ state: 'visible', timeout: 8000 });
      assert.equal((await demoJobItem.locator('[data-testid="job-greeted-badge"]').innerText()).trim(), '已发送打招呼语');
      await demoJobItem.locator('[data-testid="job-greeting-undo"]').click();
      await page.waitForFunction((company) => {
        const items = Array.from(document.querySelectorAll('[data-testid="job-item"]'));
        const item = items.find((el) => (el.textContent || '').includes(company));
        return Boolean(item && !item.querySelector('[data-testid="job-greeted-badge"]'));
      }, NEW_COMPANY, { timeout: 8000 });
      await page.locator('[data-testid="job-greeting"]').click();
      await demoJobItem.locator('[data-testid="job-greeted-badge"]').waitFor({ state: 'visible', timeout: 8000 });
      assertNoNewErrors(errors, errStart, '演示站模拟 AI');
    });
    if (scenario.failed) return;

    /* ------------------------------ 4. 演示交互：推进阶段 + 刷新后保留 ------------------------------ */
    const todoApp = (demoData.applications || []).find((a) => a && a.stage === 'todo' && a.id);
    assert.ok(todoApp, '示例数据应包含一条 todo 投递');
    await scenario.step('演示交互：推进一条投递阶段（待投递 → 已沟通）', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-applications"]').click();
      await waitVisible(page, '[data-testid="applications-view"]');
      await waitVisible(page, `[data-testid="app-card"][data-id="${todoApp.id}"]`, 10000);
      const select = page.locator(`[data-testid="app-card"][data-id="${todoApp.id}"] [data-testid="app-stage-select"]`);
      await select.selectOption('contacted');
      await waitVisible(page, `[data-testid="app-card"][data-id="${todoApp.id}"][data-stage="contacted"]`, 10000);
      assertNoNewErrors(errors, errStart, '演示站推进阶段');
    });
    if (scenario.failed) return;

    await scenario.step('刷新页面后演示修改仍在（localStorage 保留）', async () => {
      const errStart = errors.length;
      await page.reload({ waitUntil: 'load' });
      await waitVisible(page, '[data-testid="app-shell"]');
      await waitVisible(page, `[data-testid="app-card"][data-id="${todoApp.id}"][data-stage="contacted"]`, 15000);
      await page.locator('[data-testid="nav-jobs"]').click();
      await waitVisible(page, '[data-testid="jobs-view"]');
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="job-item"]').length >= 5, null, { timeout: 10000 });
      const listText = await page.locator('[data-testid="job-list"]').innerText();
      assert.ok(listText.includes(NEW_COMPANY), '刷新后新增岗位应仍在列表中');
      const stored = await page.evaluate(() => {
        try { return Boolean(window.localStorage.getItem('jobflow-demo-v2')); } catch { return false; }
      });
      assert.ok(stored, '演示数据应保存在 localStorage 的 jobflow-demo-v2 中');
      assertNoNewErrors(errors, errStart, '演示站刷新持久化');
    });
    if (scenario.failed) return;

    /* ------------------------------ 5. hash 深链加载 ------------------------------ */
    await scenario.step('hash 深链可加载（#/jobs、#/applications、#/analytics、#/settings）', async () => {
      const errStart = errors.length;
      const deepPage = await openPage();
      await deepPage.goto(`${baseUrl}/#/jobs`, { waitUntil: 'load' });
      await waitVisible(deepPage, '[data-testid="jobs-view"]');
      await deepPage.waitForFunction(() => document.querySelectorAll('[data-testid="job-item"]').length >= 5, null, { timeout: 10000 });
      await deepPage.goto(`${baseUrl}/#/applications`, { waitUntil: 'load' });
      await waitVisible(deepPage, '[data-testid="applications-view"]');
      await waitVisible(deepPage, '[data-testid="app-card"]');
      await deepPage.goto(`${baseUrl}/#/analytics`, { waitUntil: 'load' });
      await waitVisible(deepPage, '[data-testid="analytics-view"]');
      await waitVisible(deepPage, '[data-testid="analytics-funnel"]');
      await deepPage.goto(`${baseUrl}/#/settings`, { waitUntil: 'load' });
      await waitVisible(deepPage, '[data-testid="settings-view"]');
      assertNoNewErrors(errors, errStart, '演示站深链');
      await deepPage.close();
    });
    if (scenario.failed) return;

    /* ------------------------------ 6. 无外部请求 / 无 API 请求 / 无报错 ------------------------------ */
    await scenario.step('零外部请求、无 /api/ 请求、无 console/page 错误', async () => {
      assert.deepEqual(errors, [], `存在 console/page 错误：${errors.join(' | ')}`);
      const violations = [];
      const paths = [];
      for (const raw of requests) {
        let u;
        try {
          u = new URL(raw);
        } catch {
          violations.push(`非法请求 URL：${raw}`);
          continue;
        }
        if (u.origin !== baseUrl) {
          violations.push(`外部请求：${raw}`);
          continue;
        }
        paths.push(u.pathname);
        if (u.pathname.startsWith('/api/')) {
          violations.push(`禁止的 /api/ 请求：${u.pathname}`);
          continue;
        }
        if (!isAllowedStaticPath(u.pathname)) {
          violations.push(`非白名单静态资源请求：${u.pathname}`);
        }
      }
      for (const p of staticServer.requests) {
        if (p.startsWith('/api/')) violations.push(`静态服务器收到 /api/ 请求：${p}`);
      }
      assert.deepEqual(violations, [], `演示站请求违规：\n${violations.join('\n')}`);
      for (const required of ['/demo-flag.js', '/demo-data.json', '/app.js', '/styles.css', '/']) {
        assert.ok(paths.includes(required), `演示站应加载静态资源 ${required}，实际请求：${[...new Set(paths)].join(', ')}`);
      }
      reporter.log(`  演示站共发出 ${requests.length} 个请求，全部为同源白名单静态资源（无外部请求、无 /api/ 请求）`);
    });
  } catch (err) {
    // 兜底：不让非步骤异常吞掉结果
    reporter.log(`[演示站] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[演示站] 未预期异常', err);
  } finally {
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (staticServer) await staticServer.close(); } catch { /* ignore */ }
  }
}

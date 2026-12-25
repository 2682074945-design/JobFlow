// English GitHub Pages demo E2E: builds docs/, serves under /JobFlow/, verifies English default,
// preserved Chinese demo, core flows, PDF export, mobile overflow, and no external/API requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  attachErrorCollectors,
  createScenario,
  waitVisible,
} from './lib.mjs';

const PREFIX = '/JobFlow/';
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
const CJK = /[\u4e00-\u9fff]/;

function startStaticServer(docsDir) {
  const requests = [];
  const failed = [];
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
    if (!pathname.startsWith(PREFIX)) {
      failed.push(`outside prefix: ${pathname}`);
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
    let rel = pathname.slice(PREFIX.length).replace(/^\/+/, '');
    if (!rel) rel = 'index.html';
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(docsDir, rel);
    if (file !== docsDir && !file.startsWith(docsDir + path.sep)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) {
        failed.push(`missing: ${pathname}`);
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
        failed,
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

async function collectUntranslated(page) {
  return page.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const p = n.parentElement;
      if (!p || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(p.tagName)) continue;
      const t = n.nodeValue.trim();
      if (t) out.push(t);
    }
    for (const el of document.querySelectorAll('*')) {
      for (const a of ['placeholder', 'title', 'aria-label', 'alt']) {
        const v = el.getAttribute && el.getAttribute(a);
        if (v && v.trim()) out.push(v.trim());
      }
    }
    for (const el of document.querySelectorAll('input, textarea')) {
      if (el.value && el.value.trim()) out.push(el.value.trim());
    }
    if (document.title) out.push(document.title);
    return [...new Set(out.filter((t) => /[\u4e00-\u9fff]/.test(t)))];
  });
}

async function assertNoCJK(page, label) {
  const bad = await collectUntranslated(page);
  assert.deepEqual(bad, [], `${label} still shows Chinese text: ${bad.slice(0, 5).join(' | ')}`);
}

async function assertNoOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  assert.ok(dims.sw <= dims.cw + 2, `${label} horizontal overflow: ${dims.sw} > ${dims.cw}`);
}

export async function runEnglishDemoScenario({ browser, reporter, root }) {
  const scenario = createScenario({ reporter, title: '英文演示站' });
  const errors = [];
  let staticServer = null;
  let context = null;
  let page = null;
  const docsDir = path.join(root, 'docs');
  const zhDocsDir = path.join(docsDir, 'zh');
  const enDataPath = path.join(root, 'examples', 'demo-data.en.json');
  const zhDataPath = path.join(root, 'examples', 'demo-data.json');

  try {
    await scenario.step('构建演示站并检查英文默认/中文保留产物', async () => {
      const result = spawnSync(process.execPath, ['scripts/build-demo.mjs'], {
        cwd: root,
        encoding: 'utf8',
        timeout: 60000,
      });
      if (result.status !== 0) {
        throw new Error(`build-demo failed (exit ${result.status}): ${(result.stderr || result.stdout || '').slice(-500)}`);
      }
      for (const rel of [
        'docs/index.html', 'docs/demo-data.json', 'docs/demo-flag.js', 'docs/.nojekyll',
        'docs/i18n-en.js', 'docs/lang-switch.js', 'docs/demo-en.css',
        'docs/zh/index.html', 'docs/zh/demo-data.json', 'docs/zh/demo-flag.js',
      ]) {
        assert.ok(fs.existsSync(path.join(root, rel)), `missing build output ${rel}`);
      }
      const enHtml = fs.readFileSync(path.join(docsDir, 'index.html'), 'utf8');
      assert.ok(enHtml.includes('i18n-en.js'), 'English index missing i18n-en.js');
      assert.ok(enHtml.includes('lang-switch.js'), 'English index missing lang-switch.js');
      assert.ok(enHtml.includes('demo-en.css'), 'English index missing demo-en.css');
      assert.equal(
        fs.readFileSync(path.join(docsDir, 'demo-data.json'), 'utf8'),
        fs.readFileSync(enDataPath, 'utf8'),
        'docs/demo-data.json should match examples/demo-data.en.json'
      );
      assert.equal(
        fs.readFileSync(path.join(zhDocsDir, 'demo-data.json'), 'utf8'),
        fs.readFileSync(zhDataPath, 'utf8'),
        'docs/zh/demo-data.json should match examples/demo-data.json'
      );
      const zhHtml = fs.readFileSync(path.join(zhDocsDir, 'index.html'), 'utf8');
      assert.ok(zhHtml.includes('lang-switch.js'), 'Chinese demo index missing lang-switch.js');
      assert.ok(!zhHtml.includes('i18n-en.js'), 'Chinese demo should not load the English translator');
    });
    if (scenario.failed) return;

    staticServer = await startStaticServer(docsDir);
    const baseUrl = staticServer.baseUrl;
    const siteUrl = `${baseUrl}${PREFIX}`;
    const requests = [];
    context = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'en-US' });
    context.on('request', (req) => {
      const url = req.url();
      if (url.startsWith('data:')) return;
      requests.push(url);
    });
    page = await context.newPage();
    attachErrorCollectors(page, errors);

    await scenario.step('首屏：英文默认、导航、演示提示、语言切换', async () => {
      await page.goto(siteUrl, { waitUntil: 'networkidle' });
      await waitVisible(page, '[data-testid="app-shell"]');
      await waitVisible(page, '[data-testid="dashboard-view"]');
      const first = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        title: document.title,
        heading: document.querySelector('#page-title')?.textContent || '',
        nav: [...document.querySelectorAll('.nav-item .nav-label')].map((e) => e.textContent.trim()),
        banner: document.querySelector('[data-testid="ai-mode-banner"]')?.innerText || '',
        switchText: document.querySelector('#jf-lang-switch')?.textContent || '',
        switchHref: document.querySelector('#jf-lang-switch')?.getAttribute('href') || '',
        chip: document.querySelector('#ai-mode-chip')?.textContent || '',
      }));
      assert.equal(first.lang, 'en');
      assert.match(first.title, /Dashboard/);
      assert.equal(first.heading.trim(), 'Dashboard');
      assert.deepEqual(first.nav, ['Dashboard', 'Resume', 'Jobs', 'Applications', 'Mock interview', 'Interview review', 'Analytics', 'Settings']);
      assert.match(first.banner, /Demo mode/i);
      assert.equal(first.chip.trim(), 'Demo mode');
      assert.equal(first.switchText.trim(), 'Chinese');
      assert.equal(first.switchHref, 'zh/');
      await assertNoCJK(page, 'first screen');
    });
    if (scenario.failed) return;

    await scenario.step('八个路由全部英文、无控制台错误', async () => {
      const views = {
        dashboard: 'dashboard-view', resume: 'resume-view', jobs: 'jobs-view',
        applications: 'applications-view', interview: 'interview-view',
        review: 'review-view', analytics: 'analytics-view', settings: 'settings-view',
      };
      for (const [route, testid] of Object.entries(views)) {
        await page.goto(`${siteUrl}#/${route}`, { waitUntil: 'networkidle' });
        await waitVisible(page, `[data-testid="${testid}"]`);
        await page.waitForTimeout(450);
        await assertNoCJK(page, `route ${route}`);
      }
      assert.deepEqual(errors, [], `console/page errors: ${errors.join(' | ')}`);
    });
    if (scenario.failed) return;

    await scenario.step('岗位：匹配分析、生成话术、只读话术预览', async () => {
      await page.goto(`${siteUrl}#/jobs`, { waitUntil: 'networkidle' });
      await waitVisible(page, '[data-testid="job-list"]');
      await page.waitForTimeout(500);
      await page.locator('[data-testid="job-analyze"]').first().click();
      await page.waitForTimeout(650);
      const score = (await page.locator('[data-testid="job-score"]').innerText()).trim();
      assert.match(score, /\d/);
      await page.locator('[data-testid="job-greeting"]').first().click();
      await waitVisible(page, '[data-testid="job-greeting-text"]');
      await page.waitForTimeout(350);
      const greeting = await page.locator('[data-testid="job-greeting-text"]').innerText();
      assert.ok(greeting.includes('Hello!') || greeting.includes('I am') || greeting.includes('Lin Xiaoman'), `greeting should be English: ${greeting.slice(0, 80)}`);
      await page.locator('[data-testid="greeting-template-preview"]').first().click();
      await page.waitForSelector('[data-testid="greeting-template-preview-text"]', { timeout: 8000 });
      await page.waitForTimeout(300);
      const preview = await page.locator('[data-testid="greeting-template-preview-text"]').innerText();
      assert.ok(preview.includes('Hello! I am Lin Xiaoman'), `preview should be English default template: ${preview.slice(0, 80)}`);
      await assertNoCJK(page, 'jobs flow');
    });
    if (scenario.failed) return;

    await scenario.step('岗位：英文 JD 解析与新增岗位', async () => {
      await page.locator('[data-testid="job-add-text"]').fill([
        'Job title: Data Product Manager',
        'Company: Example Cloud Labs',
        'Location: Shenzhen',
        'Salary: 25k-35k',
        'Responsibilities:',
        '1. Own the analytics dashboard roadmap and define product metrics.',
        '2. Work with engineers to ship data features.',
        'Requirements:',
        '1. 3+ years of product experience.',
        '2. Strong SQL and data analysis skills.',
      ].join('\n'));
      await page.locator('[data-testid="job-add-parse"]').click();
      await waitVisible(page, '[data-testid="job-add-parsed"]');
      await page.waitForTimeout(300);
      assert.equal(await page.locator('[data-testid="job-add-title"]').inputValue(), 'Data Product Manager');
      assert.equal(await page.locator('[data-testid="job-add-company"]').inputValue(), 'Example Cloud Labs');
      await page.locator('[data-testid="job-add-save"]').click();
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="job-item"]').length >= 5, null, { timeout: 8000 });
      await assertNoCJK(page, 'jobs add flow');
    });
    if (scenario.failed) return;

    await scenario.step('投递：用新增岗位创建投递记录', async () => {
      await page.locator('[data-testid="nav-applications"]').click();
      await waitVisible(page, '[data-testid="applications-board"]');
      await page.locator('[data-testid="app-create"]').click();
      await waitVisible(page, '[data-testid="app-create-job"]');
      await page.locator('[data-testid="app-create-notes"]').fill('Applied via referral');
      await page.locator('[data-testid="app-create-confirm"]').click();
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="app-card"]').length >= 5, null, { timeout: 8000 });
      const board = await page.locator('[data-testid="applications-board"]').innerText();
      assert.ok(board.includes('Example Cloud Labs'), 'new application card should appear');
      await assertNoCJK(page, 'applications flow');
    });
    if (scenario.failed) return;

    await scenario.step('简历：编辑并保存经历库，导出英文单页 PDF', async () => {
      await page.locator('[data-testid="nav-resume"]').click();
      await waitVisible(page, '[data-testid="resume-view"]');
      await page.locator('[data-testid="editor-tab-basic"]').click();
      const titleInput = page.locator('[data-profile-panel="basic"] [data-bind="basic.title"]');
      await titleInput.waitFor({ state: 'visible', timeout: 6000 });
      await titleInput.fill('AI Product Manager');
      await page.waitForTimeout(200);
      const statusBefore = (await page.locator('[data-testid="resume-top-status"]').innerText()).trim();
      assert.equal(statusBefore, 'Draft · Unsaved');
      await page.locator('[data-testid="draft-inline-save"]').click();
      await page.waitForTimeout(650);
      const toasts = await page.locator('[data-testid="toast"]').allInnerTexts();
      assert.ok(toasts.some((t) => /saved/i.test(t)), `save toast expected, got: ${toasts.join(' | ')}`);
      const statusAfter = (await page.locator('[data-testid="resume-top-status"]').innerText()).trim();
      assert.equal(statusAfter, 'Draft · Saved');
      await assertNoCJK(page, 'resume flow');
      await page.emulateMedia({ media: 'print' });
      const pdfBuffer = await page.pdf({ format: 'A4', printBackground: true });
      await page.emulateMedia({ media: 'screen' });
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const doc = await pdfjs.getDocument({ data: new Uint8Array(pdfBuffer) }).promise;
      assert.equal(doc.numPages, 1, 'exported resume should be one page');
      const pdfPage = await doc.getPage(1);
      const content = await pdfPage.getTextContent();
      const pdfText = content.items.map((it) => it.str).join(' ');
      assert.ok(pdfText.includes('Lin Xiaoman'), 'PDF should include the sample name');
      assert.ok(!CJK.test(pdfText), 'PDF should not contain Chinese text');
    });
    if (scenario.failed) return;

    await scenario.step('模拟面试：作答一题并生成英文报告', async () => {
      await page.locator('[data-testid="nav-interview"]').click();
      await waitVisible(page, '[data-testid="interview-setup"]');
      await page.locator('[data-testid="interview-start"]').click();
      await waitVisible(page, '[data-testid="interview-room"]');
      await page.waitForTimeout(450);
      await page.locator('[data-testid="interview-answer"]').fill('I interviewed 18 students and 6 teachers, mapped 4 scenarios, and shipped the feature. Manual entry time dropped from 3 minutes to 20 seconds and adoption rose 42% in 2 months.');
      await page.locator('[data-testid="interview-submit"]').click();
      await page.waitForTimeout(1000);
      await page.locator('[data-testid="interview-finish"]').click();
      await waitVisible(page, '[data-testid="modal"]');
      const modalText = await page.locator('[data-testid="modal"]').innerText();
      assert.match(modalText, /Finish interview/);
      assert.ok(!CJK.test(modalText), 'finish interview dialog should be English');
      await page.locator('[data-testid="modal"] .modal-actions .btn').last().click();
      await page.waitForSelector('[data-testid="interview-report"]', { timeout: 8000 });
      await page.waitForTimeout(500);
      const report = await page.locator('[data-testid="interview-report"]').innerText();
      assert.match(report, /Overall score/);
      assert.match(report, /Content relevance/);
      await assertNoCJK(page, 'interview report');
    });
    if (scenario.failed) return;

    await scenario.step('复盘：打开样例复盘并查看详情', async () => {
      await page.locator('[data-testid="nav-review"]').click();
      await waitVisible(page, '[data-testid="review-view"]');
      const item = page.locator('[data-testid="review-list-item"]').first();
      assert.ok(await item.count(), 'review list should contain the sample review');
      await item.click();
      await waitVisible(page, '[data-testid="review-detail"]');
      await page.waitForTimeout(400);
      await assertNoCJK(page, 'review detail');
    });
    if (scenario.failed) return;

    await scenario.step('设置：重置演示数据并恢复样例', async () => {
      await page.locator('[data-testid="nav-settings"]').click();
      await waitVisible(page, '[data-testid="settings-view"]');
      await page.locator('[data-testid="demo-reset"]').click();
      await waitVisible(page, '[data-testid="modal"]');
      const modalText = await page.locator('[data-testid="modal"]').innerText();
      assert.match(modalText, /Reset demo data/);
      assert.ok(!CJK.test(modalText), 'reset dialog should be English');
      await page.locator('.modal-actions .btn').filter({ hasText: /Reset and reload/ }).click();
      await page.waitForSelector('[data-testid="app-shell"]', { timeout: 8000 });
      await waitVisible(page, '[data-testid="settings-view"]');
      await page.waitForTimeout(500);
      assert.equal((await page.locator('.nav-item .nav-label').first().innerText()).trim(), 'Dashboard');
      await assertNoCJK(page, 'after reset');
    });
    if (scenario.failed) return;

    await scenario.step('语言切换：中文演示保留并可切回英文', async () => {
      await page.locator('#jf-lang-switch').click();
      await page.waitForURL(/\/JobFlow\/zh\//);
      await waitVisible(page, '[data-testid="app-shell"]');
      await page.waitForTimeout(400);
      const zh = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        nav: document.querySelector('.nav-item .nav-label')?.textContent.trim(),
        switchText: document.querySelector('#jf-lang-switch')?.textContent.trim(),
        switchHref: document.querySelector('#jf-lang-switch')?.getAttribute('href'),
      }));
      assert.equal(zh.lang, 'zh-CN');
      assert.equal(zh.nav, '仪表盘');
      assert.equal(zh.switchText, 'English');
      assert.equal(zh.switchHref, '../');
      await page.locator('#jf-lang-switch').click();
      await page.waitForURL((url) => url.pathname === '/JobFlow/' || url.pathname === '/JobFlow/index.html');
      await waitVisible(page, '[data-testid="app-shell"]');
      assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
    });
    if (scenario.failed) return;

    await scenario.step('移动端与常见宽度：关键路由无横向溢出', async () => {
      for (const width of [320, 375, 768, 1280]) {
        const ctx = await browser.newContext({ viewport: { width, height: 860 }, isMobile: width < 600, locale: 'en-US' });
        const p = await ctx.newPage();
        for (const route of ['dashboard', 'resume', 'jobs', 'applications', 'interview', 'review', 'analytics', 'settings']) {
          await p.goto(`${siteUrl}#/${route}`, { waitUntil: 'networkidle' });
          await p.waitForTimeout(350);
          await assertNoOverflow(p, `${width}px ${route}`);
        }
        await ctx.close();
      }
    });
    if (scenario.failed) return;

    await scenario.step('请求审计：无外部请求、无 /api/、无 404、无报错', async () => {
      assert.deepEqual(errors, [], `console/page errors: ${errors.join(' | ')}`);
      assert.deepEqual(staticServer.failed, [], `failed static requests: ${staticServer.failed.join(', ')}`);
      const violations = [];
      const paths = [];
      for (const raw of requests) {
        let u;
        try { u = new URL(raw); } catch { violations.push(`bad URL ${raw}`); continue; }
        if (u.origin !== baseUrl) { violations.push(`external request ${raw}`); continue; }
        paths.push(u.pathname);
        if (!u.pathname.startsWith(PREFIX)) violations.push(`outside ${PREFIX}: ${u.pathname}`);
        if (u.pathname.includes('/api/')) violations.push(`API request: ${u.pathname}`);
      }
      assert.deepEqual(violations, [], `request violations:\n${violations.join('\n')}`);
      for (const required of ['/JobFlow/', '/JobFlow/i18n-en.js', '/JobFlow/demo-data.json', '/JobFlow/demo-en.css', '/JobFlow/zh/']) {
        assert.ok(paths.includes(required), `expected request ${required}`);
      }
      reporter.log(`  英文演示站共发出 ${requests.length} 个同源请求，全部位于 /JobFlow/ 子路径（无外部请求、无 /api/、无 404）`);
    });
  } catch (err) {
    reporter.log(`[英文演示站] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[英文演示站] 未预期异常', err);
  } finally {
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (staticServer) await staticServer.close(); } catch { /* ignore */ }
  }
}

// W4 E2E：375/1280/1440 视觉与真实 PDF 超链接（/Subtype /Link + /URI）。
import assert from 'node:assert/strict';
import path from 'node:path';
import { findVisible, C } from '../acceptance/selectors.mjs';
import { apiJson, apiState, waitFor } from '../acceptance/page-helpers.mjs';
import { readFixture, clone, pending } from '../acceptance/support.mjs';

async function openResume(page, baseUrl) {
  await page.goto(`${baseUrl}/#/resume`, { waitUntil: 'load' });
  await findVisible(page, C.resumeView, '简历页');
  await findVisible(page, C.resumeList, '简历列表');
  const item = page.locator('[data-testid="resume-item"]').first();
  if (await item.count()) await item.click();
  await findVisible(page, C.resumeEditor, '简历编辑区');
}

export async function run({ page, baseUrl, reporter }) {
  let preflightOk = false;
  await reporter.step('[视觉] 预检：新 AI 入口/链接/预览 UI 已接入', async () => {
    await page.setViewportSize({ width: 1440, height: 950 });
    await openResume(page, baseUrl);
    await findVisible(page, C.aiEntry, '简历 AI 入口');
    preflightOk = true;
  });
  if (!preflightOk) return;

  for (const vp of [
    { id: '1440', width: 1440, height: 950 },
    { id: '1280', width: 1280, height: 800 },
    { id: '375', width: 375, height: 812 }
  ]) {
    await reporter.step(`[视觉] ${vp.width}×${vp.height}：无横向溢出/双栏或堆叠/紧凑 AI 入口/设计色`, async () => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await openResume(page, baseUrl);
      await new Promise((r) => setTimeout(r, 250));
      const metrics = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const split = document.querySelector('[data-testid="resume-split-view"]');
        const splitCols = split ? getComputedStyle(split).gridTemplateColumns : '';
        const paper = document.querySelector('#resume-preview .resume-paper');
        const nameEl = document.querySelector('#resume-preview .name-panel, #resume-preview .resume-name');
        return {
          innerWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          bodyScrollWidth: document.body.scrollWidth,
          splitCols,
          bg: root.getPropertyValue('--c-bg').trim(),
          primary: root.getPropertyValue('--c-primary').trim(),
          resumeAccent: root.getPropertyValue('--resume-accent').trim(),
          nameColor: nameEl ? getComputedStyle(nameEl).color : '',
          paperWidth: paper ? paper.getBoundingClientRect().width : 0
        };
      });
      assert.ok(metrics.scrollWidth <= metrics.innerWidth + 2, `${vp.id} 横向溢出：scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`);
      assert.ok(metrics.bodyScrollWidth <= metrics.innerWidth + 2, `${vp.id} body 横向溢出`);
      assert.ok(metrics.bg && /#fffaf6|rgb\(255,\s*250,\s*246\)/i.test(metrics.bg), `暖白背景 token 异常：${metrics.bg}`);
      assert.ok(metrics.primary && /#ff7a45|rgb\(255,\s*122,\s*69\)/i.test(metrics.primary), `橙色主色 token 异常：${metrics.primary}`);
      if (vp.width >= 1280) {
        assert.equal(metrics.splitCols.split(' ').filter(Boolean).length, 2, `${vp.id} 应左预览右编辑双栏：${metrics.splitCols}`);
        assert.ok(metrics.paperWidth > 300, 'A4 预览宽度异常');
      }
      if (vp.width === 375) {
        assert.ok(await (await findVisible(page, C.aiEntry, '紧凑 AI 入口')).isVisible());
      }
      const shot = path.join(reporter.shotsDir, `resume-${vp.id}.png`);
      await page.screenshot({ path: shot, fullPage: true });
      await findVisible(page, C.aiEntry, 'AI 入口可见');
    });
  }

  await reporter.step('[视觉/PDF] 四类作品链接真实 <a href> 持久，导出 PDF 含 /Subtype /Link + /URI', async () => {
    await page.setViewportSize({ width: 1440, height: 950 });
    const st = await apiState(baseUrl);
    const resume = st.resumes.find((r) => r.id === 'res_master');
    const linksDoc = readFixture('links.json');
    const content = clone(resume.content);
    content.links = clone(linksDoc.links);
    const put = await apiJson(baseUrl, 'PUT', '/api/resumes/res_master', { content, expectedRevision: resume.revision ?? 1 });
    assert.equal(put.status, 200, put.text);
    if (!put.json?.resume?.content?.links || put.json.resume.content.links.length !== linksDoc.links.length) {
      pending('W0/W6 content.links 持久化尚未接入，无法导出 PDF 链接');
    }
    await page.reload({ waitUntil: 'load' });
    await openResume(page, baseUrl);
    await waitFor(async () => (await page.locator('#resume-preview a[href^="https://"]').count()) >= 4, { label: '预览四类真实链接' });
    const hrefs = await page.locator('#resume-preview a[href]').evaluateAll((els) => els.map((a) => a.getAttribute('href')));
    for (const l of linksDoc.links) assert.ok(hrefs.includes(l.url), `预览缺少链接 ${l.url}`);
    const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
    const raw = Buffer.from(pdf).toString('latin1');
    assert.ok(/\/Subtype\s*\/Link/.test(raw), 'PDF 应含 /Subtype /Link');
    assert.ok(/\/URI/.test(raw), 'PDF 应含 /URI 动作');
    assert.ok(!/javascript:/i.test(raw) && !/data:text\/html/i.test(raw) && !/file:\/\/\//i.test(raw), 'PDF 不应含不安全协议');
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await getDocument({ data: new Uint8Array(pdf) }).promise;
    const found = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const pg = await doc.getPage(p);
      const anns = await pg.getAnnotations();
      for (const a of anns) if (a.subtype === 'Link' && a.url) found.push(a.url);
    }
    for (const l of linksDoc.links) assert.ok(found.includes(l.url), `PDF 缺少真实 URI 注释：${l.url}`);
    await page.screenshot({ path: path.join(reporter.shotsDir, 'resume-1440-links.png'), fullPage: true });
  });
}

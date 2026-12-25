// W6 真实 PDF 超链接验收：用 Playwright/Chrome 走打印克隆生成 PDF，解析 /Subtype /Link + /URI 注解
// 全部使用脱敏虚构数据；无本机 Chrome 或 playwright-core 时自动跳过（不影响纯单测）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderProjectLinksHtml, normalizeLinks } from '../../web/lib/resume-links.js'
import { extractPdfLinkAnnotations } from '../../server/pdf-layout.mjs'
import { extractPdfLayout } from '../../server/pdf-layout.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')

async function loadPlaywright() {
  try {
    return await import('playwright-core')
  } catch {
    return null
  }
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.PLAYWRIGHT_CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  return candidates.find((p) => {
    try { return fs.existsSync(p) } catch { return false }
  }) || ''
}

const playwright = await loadPlaywright()
const chromePath = findChrome()
const skipReason = !playwright ? 'playwright-core 不可用' : (!chromePath ? '未找到本机 Chrome/Chromium' : '')

const FIXTURE_URLS = [
  'https://github.com/example/interview-assistant-demo',
  'https://demo.example.com/interview-assistant?from=resume&scene=preview',
  'https://portfolio.example.com/linzhixia/interview-assistant',
  'https://docs.example.com/interview-assistant-case',
]

function buildFixtureContent() {
  return {
    basic: { name: 'Example User', title: 'AI Product Manager', email: 'example@example.com', phone: '138-0000-0000', location: 'Example City' },
    items: [
      {
        id: 'proj_demo',
        type: 'project',
        title: 'Demo Project',
        org: 'Personal project',
        role: 'Project lead',
        start: '2023.09',
        end: '2023.12',
        bullets: ['Designed 6 interview question types and a five-dimension score report, tested with 15 students.', 'Shipped the feature and reached a 96% report generation success rate.'],
      },
    ],
    links: normalizeLinks([
      { id: 'lnk_gh', type: 'github', label: 'GitHub', url: FIXTURE_URLS[0], itemId: 'proj_demo' },
      { id: 'lnk_demo', type: 'demo', label: 'Live demo', url: FIXTURE_URLS[1], itemId: 'proj_demo' },
      { id: 'lnk_portfolio', type: 'portfolio', label: 'Portfolio', url: FIXTURE_URLS[2], itemId: 'proj_demo' },
      { id: 'lnk_custom', type: 'custom', label: 'Case study', url: FIXTURE_URLS[3], itemId: 'proj_demo' },
      { id: 'lnk_bad', type: 'custom', label: 'Script', url: 'javascript:alert(1)', itemId: 'proj_demo' },
      { id: 'lnk_bad2', type: 'custom', label: 'Data', url: 'data:text/html,<script>alert(1)</script>', itemId: 'proj_demo' },
    ]),
  }
}

function buildHtml() {
  const stylesCss = fs.readFileSync(path.join(ROOT, 'web/styles.css'), 'utf8')
  const resumeCss = fs.readFileSync(path.join(ROOT, 'web/views/resume.css'), 'utf8')
  const printCss = fs.readFileSync(path.join(ROOT, 'web/lib/resume-print.css'), 'utf8')
  const content = buildFixtureContent()
  const linksHtml = renderProjectLinksHtml(content, 'proj_demo', { mode: 'compact' })
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>W6 PDF link check</title>
<style>${stylesCss}</style>
<style>${resumeCss}</style>
<style>${printCss}</style>
<style id="print-page-style">@page { size: A4; margin: 0; }</style>
</head>
<body class="has-print-target print-target-resume">
<div id="resume-preview">
  <div class="resume-preview-wrap">
    <div class="resume-preview-stage">
      <div class="resume-paper" style="--resume-font-size:9.5pt;--resume-line-height:1.35;--resume-margin:10mm;--resume-spacing:1;">
        <header class="resume-header has-no-photo">
          <div class="name-panel"><h1>Example User</h1><p>AI Product Manager</p></div>
        </header>
        <section class="resume-section">
          <div class="resume-section-title"><h3>Projects</h3></div>
          <div class="resume-section-content">
            <div class="resume-entry" data-item-index="0">
              <div class="resume-entry-heading">
                <span class="resume-editable-ref">2023.09—2023.12</span>
                <strong class="resume-editable-ref">Demo Project</strong>
                <em class="resume-editable-ref">Project lead</em>
              </div>
              <ul><li class="resume-editable-line">Designed 6 interview question types and a five-dimension score report, tested with 15 students.</li></ul>
              ${linksHtml}
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</div>
<div id="narrow-check" style="width:320px;max-width:100%;margin:12px auto;padding:0 8px;box-sizing:border-box;background:#fff;">
  ${linksHtml}
</div>
<div id="print-root" aria-hidden="true"></div>
<script>
  function preparePrint() {
    var root = document.getElementById('print-root');
    var target = document.querySelector('#resume-preview');
    root.innerHTML = '';
    if (!target) return;
    var clone = target.cloneNode(true);
    clone.removeAttribute('id');
    clone.classList.add('print-clone');
    root.appendChild(clone);
    root.setAttribute('data-print-target', 'resume');
    document.body.classList.add('print-target-resume', 'has-print-target');
  }
  preparePrint();
</script>
</body></html>`
}

test('真实 PDF 超链接：打印克隆保留四类 <a href>，PDF 含 Link+URI 注解且无非法协议', { skip: skipReason || false }, async () => {
  assert.ok(playwright && chromePath)
  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--no-sandbox'] })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 950 } })
    await page.setContent(buildHtml(), { waitUntil: 'load' })

    const dom = await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll('#print-root a.resume-link'))
      return {
        previewCount: document.querySelectorAll('#resume-preview a.resume-link').length,
        printCount: anchors.length,
        hrefs: anchors.map((a) => a.getAttribute('href')),
        targets: anchors.map((a) => a.getAttribute('target')),
        rels: anchors.map((a) => a.getAttribute('rel')),
        visibleText: document.querySelector('#print-root .resume-links')?.textContent || '',
        printPaper: Boolean(document.querySelector('#print-root .resume-paper')),
        printTarget: document.getElementById('print-root')?.getAttribute('data-print-target') || '',
        hasUnsafeAnchor: Array.from(document.querySelectorAll('a')).some((a) => /^(javascript:|data:|file:)/i.test(a.getAttribute('href') || '')),
      }
    })
    assert.equal(dom.previewCount, 4)
    assert.equal(dom.printCount, 4, '打印克隆应保留全部 4 个真实 <a>')
    assert.equal(dom.printPaper, true)
    assert.equal(dom.printTarget, 'resume')
    assert.deepEqual([...dom.hrefs].sort(), [...FIXTURE_URLS].sort())
    assert.ok(dom.targets.every((t) => t === '_blank'))
    assert.ok(dom.rels.every((r) => r === 'noopener noreferrer'))
    assert.equal(dom.hasUnsafeAnchor, false, '不得渲染 javascript/data/file 链接')
    for (const label of ['GitHub', 'Live demo', 'Portfolio', 'Case study']) {
      assert.ok(dom.visibleText.includes(label), `紧凑标签行应包含 ${label}`)
    }
    assert.equal(dom.visibleText.includes('https://'), false, '紧凑标签行不展开 URL 文本')
    assert.equal(dom.visibleText.includes('javascript:'), false)

    // 窄屏 375px：320px 容器内的链接行不得横向溢出
    await page.setViewportSize({ width: 375, height: 800 })
    const narrow = await page.evaluate(() => {
      const box = document.getElementById('narrow-check')
      const links = box.querySelector('.resume-links')
      const anchors = Array.from(box.querySelectorAll('a.resume-link'))
      const boxRect = box.getBoundingClientRect()
      const maxRight = anchors.reduce((m, a) => Math.max(m, a.getBoundingClientRect().right), 0)
      return {
        clientWidth: links.clientWidth,
        scrollWidth: links.scrollWidth,
        boxRight: boxRect.right,
        maxRight,
        fontSize: getComputedStyle(links).fontSize,
      }
    })
    assert.ok(narrow.scrollWidth <= narrow.clientWidth + 1, `窄屏链接行不应横向溢出：scrollWidth=${narrow.scrollWidth} clientWidth=${narrow.clientWidth}`)
    assert.ok(narrow.maxRight <= narrow.boxRight + 1, '窄屏下链接锚点不得超出容器')

    // 生成真实 PDF（A4、打印背景、页面尺寸由 @page 控制）
    const pdfBuffer = Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }))
    assert.ok(pdfBuffer.length > 1000)

    const rawPdf = pdfBuffer.toString('latin1')
    const links = await extractPdfLinkAnnotations(pdfBuffer)
    assert.ok(links.pageCount >= 1)
    assert.equal(links.hasLinkSubtype, true, 'PDF 原始字节应含 /Subtype /Link')
    assert.equal(links.hasUriAction, true, 'PDF 原始字节应含 /S /URI 动作')
    assert.equal(links.unsafeUrls.length, 0, 'PDF 不得包含非法协议链接注解')
    for (const url of FIXTURE_URLS) {
      assert.ok(links.urls.includes(url), `PDF 应包含链接 URI 注解：${url}`)
      assert.ok(rawPdf.includes(url), `PDF 原始字节应包含 URL：${url}`)
    }
    const fixtureAnnotations = links.annotations.filter((a) => FIXTURE_URLS.includes(a.url))
    assert.equal(fixtureAnnotations.length, FIXTURE_URLS.length, '四类链接应各有一个 URI 注解')
    for (const ann of fixtureAnnotations) {
      assert.equal(ann.subtype, 'Link')
      assert.equal(ann.page, 1)
      assert.equal(ann.safeHttp, true)
      assert.ok(Array.isArray(ann.rect) && ann.rect.length === 4, '链接注解应带页面位置 rect')
    }
    assert.equal(/javascript:|data:text\/html|file:\/\/\//.test(links.urls.join('\n')), false)

    if (process.env.W6_PDF_DEBUG) {
      console.log(JSON.stringify({
        pdfBytes: pdfBuffer.length,
        pageCount: links.pageCount,
        annotationCount: links.annotations.length,
        urls: links.urls,
        hasLinkSubtype: links.hasLinkSubtype,
        hasUriAction: links.hasUriAction,
        rawSubtypeLink: rawPdf.includes('/Subtype /Link'),
        rawUri: rawPdf.includes('/URI'),
        mediaBox: (rawPdf.match(/\/MediaBox\s*\[[^\]]+\]/) || [''])[0],
      }))
    }
    const layout = await extractPdfLayout(pdfBuffer)
    const text = layout.text.replace(/\s+/g, '')
    for (const label of ['GitHub', 'Live demo', 'Portfolio', 'Case study']) {
      assert.ok(text.includes(label.replace(/\s+/g, '')), `PDF 可见文本应包含标签 ${label}`)
    }
    assert.equal((text.match(/DemoProject/g) || []).length, 1, '项目标题只显示一次')
    for (const url of FIXTURE_URLS) {
      assert.equal(text.includes(url), false, `PDF 可见正文不应展开长 URL：${url}`)
    }
    assert.equal(text.includes('https://'), false, 'PDF 可见正文不应出现 URL 文本（链接仅在注解中）')

    const mediaBox = rawPdf.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/)
    assert.ok(mediaBox, 'PDF 应包含 MediaBox')
    const width = Number(mediaBox[1])
    const height = Number(mediaBox[2])
    assert.ok(width > 590 && width < 600, `A4 宽度约 595pt，实际 ${width}`)
    assert.ok(height > 838 && height < 845, `A4 高度约 842pt，实际 ${height}`)
  } finally {
    await browser.close()
  }
})

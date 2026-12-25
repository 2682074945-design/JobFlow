// G1 作品链接编辑器实测（优先真实浏览器交互）：
// 覆盖四类链接增改删、非法协议与校验、取消/Esc 键盘关闭、保留其他项目链接、不可变性、
// 销毁清理、无仓库网络请求、桌面/375px 响应式与局部样式隔离。
// 全部使用脱敏示例数据与临时回环端口；无本机 Chrome 或 playwright-core 时浏览器用例自动跳过。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { mountLinkEditor } from '../../web/lib/resume-ui-links.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')
const WEB_DIR = path.join(ROOT, 'web')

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

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
}

function buildHarnessHtml() {
  const hasPrintCss = fs.existsSync(path.join(WEB_DIR, 'lib/resume-print.css'))
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>G1 Link Editor Test Harness</title>
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/views/resume.css">
  ${hasPrintCss ? '<link rel="stylesheet" href="/lib/resume-print.css">' : ''}
  <style>
    body { overflow: auto; padding: 16px; background: #fffaf6; }
    #host-sentinel {
      margin-bottom: 12px;
      padding: 8px 12px;
      border: 2px solid rgb(12, 34, 56);
      background: rgb(240, 248, 255);
      color: rgb(12, 34, 56);
    }
    #host-overlay {
      width: 100%;
      max-width: 100%;
    }
  </style>
</head>
<body>
  <div id="host-sentinel">
    <button type="button" id="host-trigger">编辑作品链接</button>
    <input id="host-input" type="text" value="宿主输入" style="border: 2px solid rgb(10, 20, 30); padding: 4px;">
  </div>
  <div id="host-overlay"></div>
  <div id="preview-output"></div>
  <script type="module">
    import { mountLinkEditor } from '/lib/resume-ui-links.js'
    import { renderProjectLinksHtml, renderUnmatchedLinksHtml } from '/lib/resume-links.js'

    window.__g1 = {
      mountLinkEditor,
      renderProjectLinksHtml,
      renderUnmatchedLinksHtml,
      xssTriggered: false,
      activeDestroy: null,
      changes: [],
      closes: 0,
      deepFreeze(obj) {
        if (!obj || typeof obj !== 'object') return obj
        Object.freeze(obj)
        for (const key of Object.keys(obj)) {
          window.__g1.deepFreeze(obj[key])
        }
        return obj
      },
      mount(content, itemId, { freeze = true, autoDestroyOnChange = false, autoDestroyOnClose = false } = {}) {
        const container = document.getElementById('host-overlay')
        window.__g1.changes = []
        window.__g1.closes = 0
        const data = freeze ? window.__g1.deepFreeze(structuredClone(content)) : content
        const destroy = mountLinkEditor(container, {
          content: data,
          itemId,
          onChange(nextLinks) {
            window.__g1.changes.push(nextLinks)
            if (autoDestroyOnChange && typeof destroy === 'function') destroy()
          },
          onClose() {
            window.__g1.closes += 1
            if (autoDestroyOnClose && typeof destroy === 'function') destroy()
          },
        })
        window.__g1.activeDestroy = destroy
        return true
      },
      destroy() {
        if (typeof window.__g1.activeDestroy === 'function') {
          window.__g1.activeDestroy()
        }
      },
    }
    window.__g1Ready = true
  </script>
</body>
</html>`
}

async function startStaticServer() {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
    if (reqUrl.pathname === '/harness.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(buildHarnessHtml())
      return
    }
    const rel = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '')
    const abs = path.resolve(WEB_DIR, rel)
    if (!abs.startsWith(WEB_DIR + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    const ext = path.extname(abs).toLowerCase()
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' })
    fs.createReadStream(abs).pipe(res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    async close() {
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

function makeFixtureContent() {
  return {
    basic: { name: '示例用户', title: 'AI 产品经理' },
    items: [
      { id: 'proj_alpha', type: 'project', title: '智能面试助手' },
      { id: 'proj_beta', type: 'project', title: '求职看板系统' },
      { id: 'exp_1', type: 'experience', title: '示例科技', role: '产品实习生' },
    ],
    links: [
      {
        id: 'lnk_alpha_gh',
        type: 'github',
        label: 'GitHub',
        url: 'https://github.com/example/interview-alpha',
        projectTitle: '智能面试助手',
        itemId: 'proj_alpha',
      },
      {
        id: 'lnk_beta_demo',
        type: 'demo',
        label: '在线演示',
        url: 'https://demo.example.com/job-board',
        projectTitle: '求职看板系统',
        itemId: 'proj_beta',
      },
      {
        id: 'lnk_unmatched_portfolio',
        type: 'portfolio',
        label: '个人作品集',
        url: 'https://portfolio.example.com/demo-user',
        projectTitle: '',
        itemId: '',
      },
    ],
  }
}

test('Node 侧保护：传入空容器或非 DOM 时安全返回幂等清理函数', () => {
  const destroyNull = mountLinkEditor(null, {})
  assert.equal(typeof destroyNull, 'function')
  assert.doesNotThrow(() => {
    destroyNull()
    destroyNull()
  })
  const destroyEmpty = mountLinkEditor({}, {})
  assert.equal(typeof destroyEmpty, 'function')
  assert.doesNotThrow(() => destroyEmpty())
})

const playwright = await loadPlaywright()
const chromePath = findChrome()
const browserSkipReason = !playwright
  ? 'playwright-core 不可用'
  : (!chromePath ? '未找到本机 Chrome/Chromium' : '')

test('真实浏览器交互：四类链接新增、直接确认、不可变性、保留其他项目链接且不发仓库请求', { skip: browserSkipReason || false }, async () => {
  const srv = await startStaticServer()
  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--no-sandbox'] })
  const externalRequests = []
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    page.on('request', (req) => {
      const url = req.url()
      if (!url.startsWith(srv.baseUrl) && !url.startsWith('data:')) {
        externalRequests.push(url)
      }
    })
    await page.goto(`${srv.baseUrl}/harness.html`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__g1Ready === true)

    const fixture = makeFixtureContent()
    await page.evaluate((content) => window.__g1.mount(content, 'proj_alpha', { freeze: true }), fixture)

    // 初始仅显示 proj_alpha 的 1 条链接，底部提示其他经历另有 2 条链接自动保留
    assert.equal(await page.locator('[data-testid="link-editor-item"]').count(), 1)
    const footMeta = await page.locator('[data-testid="link-editor-foot-meta"]').textContent()
    assert.match(footMeta, /其他经历另有 2 条链接/)

    // 1) 新增 demo（留空标签 -> W6 自动补“在线演示”）
    await page.selectOption('[data-testid="link-type"]', 'demo')
    await page.fill('[data-testid="link-url"]', 'https://demo.example.com/interview-alpha')
    await page.click('[data-testid="link-form-submit"]')
    assert.equal(await page.locator('[data-testid="link-editor-item"]').count(), 2)

    // 2) 新增 portfolio（自定义标签）
    await page.selectOption('[data-testid="link-type"]', 'portfolio')
    await page.fill('[data-testid="link-label"]', '交互原型集')
    await page.fill('[data-testid="link-url"]', 'https://portfolio.example.com/interview-alpha')
    await page.click('[data-testid="link-form-submit"]')
    assert.equal(await page.locator('[data-testid="link-editor-item"]').count(), 3)

    // 3) 填写 custom 后直接点击「确认保存」（未先点添加到列表，应自动校验并合并）
    await page.selectOption('[data-testid="link-type"]', 'custom')
    await page.fill('[data-testid="link-label"]', '案例复盘')
    await page.fill('[data-testid="link-url"]', 'https://docs.example.com/interview-alpha-case')
    await page.click('[data-testid="link-editor-confirm"]')

    const result = await page.evaluate(() => ({
      changes: window.__g1.changes,
      closes: window.__g1.closes,
    }))
    assert.equal(result.closes, 0, '确认保存只调用 onChange，不误调 onClose')
    assert.equal(result.changes.length, 1)
    const nextLinks = result.changes[0]
    assert.equal(nextLinks.length, 6, '原有 3 条 + 新增 3 条 = 6 条完整 links 数组')

    // 验证 proj_alpha 的四类链接齐备
    const alphaLinks = nextLinks.filter((l) => l.itemId === 'proj_alpha')
    assert.deepEqual(alphaLinks.map((l) => l.type), ['github', 'demo', 'portfolio', 'custom'])
    assert.deepEqual(alphaLinks.map((l) => l.label), ['GitHub', '在线演示', '交互原型集', '案例复盘'])
    assert.ok(alphaLinks.every((l) => l.projectTitle === '智能面试助手'))

    // 验证其他项目与未关联链接原样保留
    assert.deepEqual(nextLinks.find((l) => l.id === 'lnk_beta_demo'), fixture.links[1])
    assert.deepEqual(nextLinks.find((l) => l.id === 'lnk_unmatched_portfolio'), fixture.links[2])

    // 验证与 W6 renderProjectLinksHtml / renderUnmatchedLinksHtml 无缝联动
    const rendered = await page.evaluate((links) => {
      const content = {
        items: [
          { id: 'proj_alpha', type: 'project', title: '智能面试助手' },
          { id: 'proj_beta', type: 'project', title: '求职看板系统' },
        ],
        links,
      }
      return {
        alphaHtml: window.__g1.renderProjectLinksHtml(content, 'proj_alpha', { mode: 'compact' }),
        betaHtml: window.__g1.renderProjectLinksHtml(content, 'proj_beta', { mode: 'compact' }),
        unmatchedHtml: window.__g1.renderUnmatchedLinksHtml(content, { mode: 'compact' }),
      }
    }, nextLinks)
    for (const label of ['GitHub', '在线演示', '交互原型集', '案例复盘']) {
      assert.ok(rendered.alphaHtml.includes(label), `W6 紧凑渲染应包含 ${label}`)
    }
    assert.ok(rendered.betaHtml.includes('https://demo.example.com/job-board'))
    assert.ok(rendered.unmatchedHtml.includes('个人作品集'))

    // 验证绝不请求外部仓库或任何外站
    assert.deepEqual(externalRequests, [], '不得发起任何外部网络请求（包括 GitHub 仓库）')
  } finally {
    await browser.close()
    await srv.close()
  }
})

test('真实浏览器交互：编辑链接、取消编辑、删除链接及旧无 itemId 链接匹配', { skip: browserSkipReason || false }, async () => {
  const srv = await startStaticServer()
  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--no-sandbox'] })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    await page.goto(`${srv.baseUrl}/harness.html`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__g1Ready === true)

    const fixture = makeFixtureContent()
    // 增加一条只有 projectTitle 没有 itemId 的旧链接，验证按项目标题归属后可编辑/删除
    fixture.links.push({
      id: 'lnk_legacy_title',
      type: 'custom',
      label: '旧版文档',
      url: 'https://docs.example.com/legacy-alpha',
      projectTitle: '智能面试助手',
      itemId: '',
    })

    await page.evaluate((content) => window.__g1.mount(content, 'proj_alpha', { freeze: true }), fixture)
    assert.equal(await page.locator('[data-testid="link-editor-item"]').count(), 2)

    // 点击编辑第一条链接，修改类型与地址
    await page.locator('[data-link-id="lnk_alpha_gh"] [data-action="edit"]').click()
    assert.equal(await page.locator('[data-testid="link-form-heading"]').textContent(), '编辑作品链接')
    assert.equal(await page.locator('[data-testid="link-url"]').inputValue(), 'https://github.com/example/interview-alpha')

    // 切换类型 github -> demo，默认标签 “GitHub” 应自动清空以便补新默认标签
    await page.selectOption('[data-testid="link-type"]', 'demo')
    assert.equal(await page.locator('[data-testid="link-label"]').inputValue(), '')
    await page.fill('[data-testid="link-url"]', 'https://demo.example.com/alpha-v2')
    await page.click('[data-testid="link-form-submit"]')

    // 进入编辑旧链接后点「取消编辑」，再删除旧链接
    await page.locator('[data-link-id="lnk_legacy_title"] [data-action="edit"]').click()
    await page.click('[data-testid="link-form-cancel-edit"]')
    assert.equal(await page.locator('[data-testid="link-form-heading"]').textContent(), '添加作品链接')
    await page.locator('[data-link-id="lnk_legacy_title"] [data-action="delete"]').click()
    assert.equal(await page.locator('[data-testid="link-editor-item"]').count(), 1)

    // 确认保存
    await page.click('[data-testid="link-editor-confirm"]')
    const nextLinks = await page.evaluate(() => window.__g1.changes[0])
    assert.equal(nextLinks.length, 3)
    const updatedAlpha = nextLinks.find((l) => l.id === 'lnk_alpha_gh')
    assert.equal(updatedAlpha.type, 'demo')
    assert.equal(updatedAlpha.label, '在线演示')
    assert.equal(updatedAlpha.url, 'https://demo.example.com/alpha-v2')
    assert.equal(updatedAlpha.itemId, 'proj_alpha')
    assert.equal(nextLinks.some((l) => l.id === 'lnk_legacy_title'), false, '被删旧链接应已移除')
    assert.ok(nextLinks.some((l) => l.id === 'lnk_beta_demo'), '其他项目链接应保留')
    assert.ok(nextLinks.some((l) => l.id === 'lnk_unmatched_portfolio'), '通用链接应保留')

    // 额外验证：旧数据完全无 links 字段也能新增并清空
    await page.evaluate(() => window.__g1.mount({ items: [{ id: 'p1', type: 'project', title: '新项目' }] }, 'p1', { freeze: true }))
    assert.equal(await page.locator('[data-testid="link-editor-empty"]').count(), 1)
    await page.fill('[data-testid="link-url"]', 'https://github.com/example/new-p1')
    await page.click('[data-testid="link-form-submit"]')
    await page.locator('[data-testid="link-item-delete"]').click()
    await page.click('[data-testid="link-editor-confirm"]')
    const emptyLinks = await page.evaluate(() => window.__g1.changes[0])
    assert.deepEqual(emptyLinks, [])
  } finally {
    await browser.close()
    await srv.close()
  }
})

test('真实浏览器交互：非法协议拦截、自定义必填标签、重复去重、超长校验与 XSS 防护', { skip: browserSkipReason || false }, async () => {
  const srv = await startStaticServer()
  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--no-sandbox'] })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    await page.goto(`${srv.baseUrl}/harness.html`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__g1Ready === true)

    const fixture = makeFixtureContent()
    // 故意带潜在 XSS 字符的项目标题，验证纯文本转义
    fixture.items[0].title = '<img src=x onerror="window.__g1.xssTriggered=true">示例项目'
    await page.evaluate((content) => window.__g1.mount(content, 'proj_alpha', { freeze: true }), fixture)
    assert.equal(await page.evaluate(() => window.__g1.xssTriggered), false)

    // 非法协议集合：点添加到列表与直接点确认保存都必须拦截
    const invalidUrls = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(2)',
      'data:text/html,<script>window.__g1.xssTriggered=true</script>',
      'file:///etc/passwd',
      'ftp://example.com/file.zip',
      '/relative/path',
    ]
    for (const badUrl of invalidUrls) {
      await page.fill('[data-testid="link-url"]', badUrl)
      await page.click('[data-testid="link-form-submit"]')
      const err = page.locator('[data-testid="link-editor-error"]')
      assert.equal(await err.isVisible(), true, `应拦截非法 URL: ${badUrl}`)
      assert.equal(await err.getAttribute('data-error-code'), 'INVALID_URL')
      assert.match(await err.textContent(), /http:\/\/ 或 https:\/\//)

      // 此时直接点确认保存也必须拦截，不得调用 onChange
      await page.click('[data-testid="link-editor-confirm"]')
      assert.equal(await page.evaluate(() => window.__g1.changes.length), 0, `非法 URL 不得触发 onChange: ${badUrl}`)
    }

    // 空地址
    await page.fill('[data-testid="link-url"]', '   ')
    await page.click('[data-testid="link-form-submit"]')
    assert.equal(await page.locator('[data-testid="link-editor-error"]').getAttribute('data-error-code'), 'INVALID_URL')

    // 超长 URL (> 2048)
    await page.fill('[data-testid="link-url"]', `https://example.com/${'a'.repeat(2050)}`)
    await page.click('[data-testid="link-form-submit"]')
    assert.equal(await page.locator('[data-testid="link-editor-error"]').getAttribute('data-error-code'), 'URL_TOO_LONG')

    // custom 类型缺标签
    await page.selectOption('[data-testid="link-type"]', 'custom')
    await page.fill('[data-testid="link-label"]', '   ')
    await page.fill('[data-testid="link-url"]', 'https://example.com/custom-doc')
    await page.click('[data-testid="link-form-submit"]')
    assert.equal(await page.locator('[data-testid="link-editor-error"]').getAttribute('data-error-code'), 'LABEL_REQUIRED')
    assert.match(await page.locator('[data-testid="link-editor-error"]').textContent(), /自定义链接必须填写标签/)

    // 同项目重复地址
    await page.selectOption('[data-testid="link-type"]', 'github')
    await page.fill('[data-testid="link-label"]', '')
    await page.fill('[data-testid="link-url"]', 'https://github.com/example/interview-alpha')
    await page.click('[data-testid="link-form-submit"]')
    assert.equal(await page.locator('[data-testid="link-editor-error"]').getAttribute('data-error-code'), 'DUPLICATE_LINK')

    // 跨项目允许相同地址（使用 proj_beta 的地址挂到 proj_alpha 应允许）
    await page.selectOption('[data-testid="link-type"]', 'demo')
    await page.fill('[data-testid="link-url"]', 'https://demo.example.com/job-board')
    await page.click('[data-testid="link-form-submit"]')
    assert.equal(await page.locator('[data-testid="link-editor-error"]').isVisible(), false)
    assert.equal(await page.locator('[data-testid="link-editor-item"]').count(), 2)

    // XSS 标签测试：添加含 HTML 标签的自定义标签，不得执行脚本
    await page.selectOption('[data-testid="link-type"]', 'custom')
    await page.fill('[data-testid="link-label"]', '<script>window.__g1.xssTriggered=true</script>')
    await page.fill('[data-testid="link-url"]', 'https://example.com/safe-xss-label')
    await page.click('[data-testid="link-form-submit"]')

    const securityCheck = await page.evaluate(() => ({
      xss: window.__g1.xssTriggered,
      unsafeAnchors: Array.from(document.querySelectorAll('a')).filter((a) => /^(javascript:|data:|file:)/i.test(a.getAttribute('href') || '')).length,
    }))
    assert.equal(securityCheck.xss, false)
    assert.equal(securityCheck.unsafeAnchors, 0)
  } finally {
    await browser.close()
    await srv.close()
  }
})

test('真实浏览器交互：取消按钮、关闭图标、Escape 键盘关闭与销毁清理幂等性', { skip: browserSkipReason || false }, async () => {
  const srv = await startStaticServer()
  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--no-sandbox'] })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    await page.goto(`${srv.baseUrl}/harness.html`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__g1Ready === true)

    const fixture = makeFixtureContent()

    // 1) 改动后点击「取消」：触发 onClose，不触发 onChange
    await page.locator('#host-trigger').focus()
    await page.evaluate((content) => window.__g1.mount(content, 'proj_alpha', { freeze: true }), fixture)
    await page.fill('[data-testid="link-url"]', 'https://github.com/example/unsaved-cancel')
    await page.click('[data-testid="link-form-submit"]')
    await page.locator('[data-link-id="lnk_alpha_gh"] [data-action="delete"]').click()
    await page.click('[data-testid="link-editor-cancel"]')
    assert.deepEqual(await page.evaluate(() => ({ changes: window.__g1.changes.length, closes: window.__g1.closes })), { changes: 0, closes: 1 })

    // 2) 点击顶部 × 关闭按钮
    await page.click('[data-testid="link-editor-close"]')
    assert.deepEqual(await page.evaluate(() => ({ changes: window.__g1.changes.length, closes: window.__g1.closes })), { changes: 0, closes: 2 })

    // 3) 键盘 Escape 关闭
    await page.keyboard.press('Escape')
    assert.deepEqual(await page.evaluate(() => ({ changes: window.__g1.changes.length, closes: window.__g1.closes })), { changes: 0, closes: 3 })

    // 4) 调用 destroy()：DOM 与局部样式完全清除，焦点恢复，后续按 Escape 不再触发 onClose，重复销毁幂等
    await page.evaluate(() => {
      window.__g1.destroy()
      window.__g1.destroy()
    })
    const afterDestroy = await page.evaluate(() => ({
      containerChildren: document.getElementById('host-overlay').children.length,
      styleCount: document.querySelectorAll('[data-jf-link-editor-style]').length,
      activeId: document.activeElement?.id || '',
    }))
    assert.equal(afterDestroy.containerChildren, 0, 'destroy 后容器应清空')
    assert.equal(afterDestroy.styleCount, 0, 'destroy 后局部样式应一并移除')
    assert.equal(afterDestroy.activeId, 'host-trigger', 'destroy 后焦点应恢复到触发按钮')

    await page.keyboard.press('Escape')
    assert.equal(await page.evaluate(() => window.__g1.closes), 3, 'destroy 后按 Esc 不得再触发 onClose')

    // 5) 同一容器连续两次挂载：第二次挂载自动清理第一次的监听，按 Esc 只触发一次 onClose
    await page.evaluate((content) => {
      window.__g1.mount(content, 'proj_alpha', { freeze: true })
      window.__g1.mount(content, 'proj_beta', { freeze: true })
    }, fixture)
    await page.keyboard.press('Escape')
    assert.equal(await page.evaluate(() => window.__g1.closes), 1, '重复挂载同一容器不得残留旧 keydown 监听')
    await page.evaluate(() => window.__g1.destroy())
  } finally {
    await browser.close()
    await srv.close()
  }
})

test('真实浏览器交互：桌面与 375px 窄屏无横向溢出、局部样式不污染宿主、全局模式可用', { skip: browserSkipReason || false }, async () => {
  const srv = await startStaticServer()
  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--no-sandbox'] })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    await page.goto(`${srv.baseUrl}/harness.html`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__g1Ready === true)

    // 记录挂载前宿主外部元素样式
    const beforeHostStyle = await page.evaluate(() => {
      const sentinel = document.getElementById('host-sentinel')
      const input = document.getElementById('host-input')
      return {
        sentinelBg: getComputedStyle(sentinel).backgroundColor,
        sentinelBorder: getComputedStyle(sentinel).borderTopColor,
        inputBorder: getComputedStyle(input).borderTopColor,
      }
    })

    const fixture = makeFixtureContent()
    // 全局模式（不传 itemId），带一条很长的 URL 考验窄屏换行
    fixture.links.push({
      id: 'lnk_long_url',
      type: 'custom',
      label: '超长作品说明文档演示链接名称测试',
      url: 'https://portfolio.example.com/very-long-segment/subpath/with/many/characters/index.html?ref=resume_v2_test_narrow',
      projectTitle: '智能面试助手',
      itemId: 'proj_alpha',
    })
    await page.evaluate((content) => window.__g1.mount(content, '', { freeze: true }), fixture)
    assert.equal(await page.locator('[data-testid="link-editor-item"]').count(), 4)
    assert.equal(await page.locator('[data-testid="link-item-select"]').count(), 1, '无 itemId 时提供关联经历下拉')

    // 验证宿主外部元素样式未被污染
    const afterHostStyle = await page.evaluate(() => {
      const sentinel = document.getElementById('host-sentinel')
      const input = document.getElementById('host-input')
      return {
        sentinelBg: getComputedStyle(sentinel).backgroundColor,
        sentinelBorder: getComputedStyle(sentinel).borderTopColor,
        inputBorder: getComputedStyle(input).borderTopColor,
      }
    })
    assert.deepEqual(afterHostStyle, beforeHostStyle, '局部样式不得污染宿主外部元素')

    // 验证正式版配色（标题深蓝 #223F72，确认按钮橙色系，底部暖白）
    const themeColors = await page.evaluate(() => {
      const title = document.querySelector('.jf-le-title')
      const confirmBtn = document.querySelector('[data-testid="link-editor-confirm"]')
      const foot = document.querySelector('.jf-le-foot')
      return {
        titleColor: getComputedStyle(title).color,
        confirmBg: getComputedStyle(confirmBtn).backgroundImage,
        footBg: getComputedStyle(foot).backgroundColor,
      }
    })
    assert.equal(themeColors.titleColor, 'rgb(34, 63, 114)', '标题应复用正式版深蓝 #223F72')
    assert.match(themeColors.confirmBg, /255, 122, 69/, '主按钮应复用正式版橙色')
    assert.equal(themeColors.footBg, 'rgb(255, 250, 246)', '底栏应复用正式版暖白 #fffaf6')

    // 桌面 1280px 无横向溢出
    const desktopMetrics = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="link-editor"]')
      return {
        clientWidth: root.clientWidth,
        scrollWidth: root.scrollWidth,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })
    assert.ok(desktopMetrics.scrollWidth <= desktopMetrics.clientWidth + 1)
    assert.ok(desktopMetrics.docOverflow <= 1)

    // 切换 375px 窄屏检查无横向溢出且关键控件全部在可视宽度内
    await page.setViewportSize({ width: 375, height: 812 })
    const narrowMetrics = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="link-editor"]')
      const controls = [
        '[data-testid="link-type"]',
        '[data-testid="link-label"]',
        '[data-testid="link-url"]',
        '[data-testid="link-form-submit"]',
        '[data-testid="link-editor-cancel"]',
        '[data-testid="link-editor-confirm"]',
      ].map((sel) => {
        const el = root.querySelector(sel)
        const rect = el.getBoundingClientRect()
        return { sel, left: rect.left, right: rect.right, width: rect.width, height: rect.height }
      })
      return {
        clientWidth: root.clientWidth,
        scrollWidth: root.scrollWidth,
        bodyScrollWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        controls,
      }
    })
    assert.ok(narrowMetrics.scrollWidth <= narrowMetrics.clientWidth + 1, `375px 编辑器不得横向溢出: ${narrowMetrics.scrollWidth} > ${narrowMetrics.clientWidth}`)
    assert.ok(narrowMetrics.bodyScrollWidth <= narrowMetrics.viewportWidth + 1, `375px 页面不得横向溢出: ${narrowMetrics.bodyScrollWidth} > ${narrowMetrics.viewportWidth}`)
    for (const c of narrowMetrics.controls) {
      assert.ok(c.width > 0 && c.height >= 28, `375px 控件应可见可点: ${c.sel}`)
      assert.ok(c.left >= 0 && c.right <= narrowMetrics.viewportWidth + 1, `375px 控件不得超出视口: ${c.sel} right=${c.right}`)
    }

    // 在 375px 下用全局模式新增一条绑定到 proj_beta 的链接并确认保存
    await page.selectOption('[data-testid="link-type"]', 'github')
    await page.fill('[data-testid="link-url"]', 'https://github.com/example/beta-repo')
    await page.selectOption('[data-testid="link-item-select"]', 'proj_beta')
    await page.click('[data-testid="link-editor-confirm"]')
    const globalSaved = await page.evaluate(() => window.__g1.changes[0])
    const added = globalSaved.find((l) => l.url === 'https://github.com/example/beta-repo')
    assert.ok(added)
    assert.equal(added.itemId, 'proj_beta')
    assert.equal(added.projectTitle, '求职看板系统')
  } finally {
    await browser.close()
    await srv.close()
  }
})

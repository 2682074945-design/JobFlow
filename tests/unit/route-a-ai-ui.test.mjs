// Route A 简历 AI 修改链路 UI 回归（真实 Chrome + 临时隔离服务）
// A1 面板直选板块/单段经历；A2「个人优势里添加…」单段经历下错配预检与一键切换；
// A3 拟补充草案确认卡→取消零变动→确认写入草稿（可撤销/自动保存/不污染原版本/后续请求带 confirmedClaims）；
// A4 建议显性条+一键展开；可行动错误横幅（原因+原句+修改指令/改用离线等出口）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../server/index.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')
const STATE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/acceptance/state.json'), 'utf8'))
const clone = (v) => JSON.parse(JSON.stringify(v))

async function loadPlaywright() {
  try { return await import('playwright-core') } catch { return null }
}
function findChrome() {
  const candidates = [
    process.env.CHROME_PATH, process.env.PLAYWRIGHT_CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
  ].filter(Boolean)
  return candidates.find((p) => { try { return fs.existsSync(p) } catch { return false } }) || ''
}
const playwright = await loadPlaywright()
const chromePath = findChrome()
const skipReason = !playwright ? 'playwright-core 不可用' : (!chromePath ? '未找到本机 Chrome/Chromium' : '')

async function req(base, method, pathname, body) {
  const init = { method, headers: { Accept: 'application/json' } }
  if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body) }
  const res = await fetch(base + pathname, init)
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* ignore */ }
  return { status: res.status, text, json }
}

async function withEnv(fn) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-route-a-ui-'))
  const app = await createApp({
    dataDir,
    env: { ...process.env, JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', NO_OPEN: '1' }
  })
  await new Promise((resolve, reject) => { app.server.once('error', reject); app.server.listen(0, '127.0.0.1', resolve) })
  const base = `http://127.0.0.1:${app.server.address().port}`
  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--no-sandbox'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'zh-CN' })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  try {
    const imp = await req(base, 'POST', '/api/data/import', { data: clone(STATE) })
    assert.equal(imp.status, 200, imp.text)
    await fn({ base, page, context, errors })
  } finally {
    try { await context.close() } catch { /* ignore */ }
    try { await browser.close() } catch { /* ignore */ }
    await new Promise((resolve) => app.server.close(resolve))
    try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

async function openResumeAndAi(page, base) {
  await page.goto(`${base}/#/resume`, { waitUntil: 'load' })
  await page.waitForSelector('[data-testid="resume-view"]', { state: 'visible' })
  await page.waitForSelector('[data-testid="resume-item"][data-id="res_master"]', { state: 'visible' })
  await page.locator('[data-testid="resume-item"][data-id="res_master"]').click()
  await page.waitForSelector('[data-testid="resume-editor"]', { state: 'visible' })
  await page.locator('[data-testid="ai-panel-toggle"]').first().click()
  await page.waitForSelector('[data-testid="ai-panel"]', { state: 'visible' })
}

test('Route A UI A1/A2/A3：面板直选范围、错配预检一键切换、拟补充草案确认写入草稿与撤销', { skip: skipReason || false }, async () => {
  await withEnv(async ({ base, page }) => {
    await openResumeAndAi(page, base)
    // A1：板块下拉
    await page.locator('[data-testid="ai-scope-section"]').click()
    await page.waitForSelector('[data-testid="ai-section-select"]', { state: 'visible' })
    const sectionValues = await page.locator('[data-testid="ai-section-select"] option').evaluateAll((els) => els.map((e) => e.value))
    for (const id of ['summary', 'experience', 'project', 'education', 'skills']) assert.ok(sectionValues.includes(id), `板块下拉应含 ${id}`)
    await page.locator('[data-testid="ai-section-select"]').selectOption('summary')
    await page.waitForFunction(() => (document.querySelector('[data-testid="ai-target-label"]')?.textContent || '').includes('个人优势'))
    assert.ok(await page.locator('#resume-preview .resume-section[data-section-id="summary"].scope-target').count() > 0, '下拉切板块后预览高亮应同步')
    // A1：单段经历下拉
    await page.locator('[data-testid="ai-scope-item"]').click()
    await page.waitForSelector('[data-testid="ai-item-select"]', { state: 'visible' })
    await page.locator('[data-testid="ai-item-select"]').selectOption('item_xinghe')
    await page.waitForFunction(() => (document.querySelector('[data-testid="ai-target-label"]')?.textContent || '').includes('单段经历'))
    assert.ok(await page.locator('#resume-preview .resume-entry[data-item-id="item_xinghe"].scope-target').count() > 0, '下拉切经历后预览高亮应同步')
    // 375 窄屏无横向溢出
    await page.setViewportSize({ width: 375, height: 812 })
    await page.waitForTimeout(120)
    const panelRect = await page.evaluate(() => { const p = document.getElementById('ai-panel'); const r = p.getBoundingClientRect(); return { right: r.right, left: r.left, vw: window.innerWidth } })
    assert.ok(panelRect.right <= panelRect.vw + 1 && panelRect.left >= -1, `375px 下 AI 面板不得溢出：${JSON.stringify(panelRect)}`)
    await page.setViewportSize({ width: 1440, height: 950 })

    // A2：错配预检（不调后端/模型）
    const skillRunReqs = []
    const onReq = (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/resumes/skill/run') skillRunReqs.push(r.postDataJSON())
    }
    page.on('request', onReq)
    await page.locator('[data-testid="ai-instruction-input"]').fill('个人优势里面添加持续关注ai相关的信息')
    await page.locator('[data-testid="ai-run-instruction"]').click()
    await page.waitForSelector('[data-testid="ai-panel-notice"]', { state: 'visible' })
    const noticeText = await page.locator('[data-testid="ai-panel-notice"]').innerText()
    assert.ok(/指令指向「个人优势」/.test(noticeText), noticeText)
    assert.ok(/单段经历/.test(noticeText), noticeText)
    assert.equal(skillRunReqs.length, 0, '错配预检拦截请求，不得调用后端/模型')
    assert.ok(await page.locator('[data-testid="ai-notice-action-ai-mismatch-switch"]').isVisible(), '应提供一键切换按钮')
    assert.ok(await page.locator('[data-testid="ai-notice-action-ai-mismatch-continue"]').isVisible(), '应提供仍按当前范围执行按钮')

    // A2→A3：点击一键切换并执行 → 自动切到个人优势并生成拟补充草案
    const addResp = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/resumes/skill/run')
    await page.locator('[data-testid="ai-notice-action-ai-mismatch-switch"]').click()
    const resp1 = await addResp
    assert.equal(resp1.status(), 200)
    await page.waitForSelector('[data-testid="ai-addition-confirm"]', { state: 'visible' })
    assert.equal(await page.locator('[data-testid="ai-section-select"]').inputValue(), 'summary', '切换后范围应变为个人优势')
    const addText = await page.locator('[data-testid="ai-addition-text"]').inputValue()
    assert.ok(/持续关注/.test(addText) && /AI/.test(addText), `拟补充草案应含持续关注 AI：${addText}`)
    const req1 = skillRunReqs[skillRunReqs.length - 1]
    assert.equal(req1.scope.kind, 'section')
    assert.equal(req1.scope.sectionId, 'summary')
    assert.ok(req1.additionIntent && req1.additionIntent.active === true, '请求应携带结构化补充意图')
    let previewText = await page.locator('#resume-preview').innerText()
    assert.equal(previewText.includes('持续关注AI相关领域动态'), false, '拟补充草案不得静默覆盖正文')

    // A3：取消零变动
    await page.locator('[data-testid="ai-addition-cancel"]').click()
    assert.equal(await page.locator('[data-testid="ai-addition-confirm"]').count(), 0)
    assert.equal((await page.locator('#resume-preview').innerText()).includes('持续关注AI相关领域动态'), false, '取消后草稿零变动')

    // A3：再次生成并确认写入当前草稿
    const beforeState = (await req(base, 'GET', '/api/state')).json
    const resumeBefore = JSON.stringify(beforeState.resumes)
    const addResp2 = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/resumes/skill/run')
    await page.locator('[data-testid="ai-run-instruction"]').click()
    await addResp2
    await page.waitForSelector('[data-testid="ai-addition-confirm"]', { state: 'visible' })
    await page.locator('[data-testid="ai-addition-confirm-btn"]').click()
    await page.waitForFunction(() => (document.querySelector('#resume-preview')?.innerText || '').includes('持续关注AI相关领域动态'))
    previewText = await page.locator('#resume-preview').innerText()
    assert.ok(previewText.includes('持续关注AI相关领域动态'), '确认后应写入当前草稿预览')
    assert.equal(await page.locator('[data-testid="ai-addition-confirm"]').count(), 0)
    assert.equal(await page.locator('[data-testid="draft-undo"]').isDisabled().catch(() => true), false, '确认写入应进入撤销栈')
    await page.waitForFunction(() => {
      try { return (localStorage.getItem('jobflow-resume-edit-session-v1') || '').includes('持续关注AI相关领域动态') } catch { return false }
    }, null, { timeout: 4000 })
    const afterConfirmState = (await req(base, 'GET', '/api/state')).json
    assert.equal(JSON.stringify(afterConfirmState.resumes), resumeBefore, '确认补充仅进入草稿，原简历版本/经历库不得变化')

    // A3：后续 AI 优化请求携带本会话 confirmedClaims
    let capturedReq = null
    await page.route('**/api/resumes/skill/run', async (route) => {
      const body = route.request().postDataJSON()
      capturedReq = body
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          requestId: body.requestId, skillId: body.skillId, status: 'no_change', source: 'local', offline: true,
          baseRevision: body.baseRevision, baseHash: body.baseHash, scope: body.scope,
          patch: { patchId: 'patch_empty', skillId: body.skillId, baseRevision: body.baseRevision, baseHash: body.baseHash, scope: body.scope, ops: [], summary: '保持原文' },
          preview: { hasRealChange: false, summary: '保持原文', diff: [], risks: [], oneLineHint: '保持原文' },
          suggestions: [], warnings: [], violations: []
        })
      })
    })
    await page.locator('[data-testid="ai-instruction-input"]').fill('整体优化，不新增事实')
    const nextResp = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/resumes/skill/run')
    await page.locator('[data-testid="ai-run-instruction"]').click()
    await nextResp
    await page.waitForTimeout(150)
    assert.ok(capturedReq && Array.isArray(capturedReq.claims) && capturedReq.claims.length >= 1, '后续 AI 请求应携带 confirmedClaims')
    assert.equal(capturedReq.claims[0].verification_status, '已确认')
    assert.ok(String(capturedReq.claims[0].candidate_wording).includes('持续关注AI相关领域动态'))
    assert.ok(Array.isArray(capturedReq.confirmedClaims) && capturedReq.confirmedClaims.length >= 1)
    assert.ok((await page.locator('#resume-preview').innerText()).includes('持续关注AI相关领域动态'), '后续 AI 无变化不得丢失用户已确认事实')
    await page.unroute('**/api/resumes/skill/run')

    // 撤销恢复未补充状态
    await page.locator('[data-testid="draft-undo"]').click()
    await page.waitForFunction(() => !(document.querySelector('#resume-preview')?.innerText || '').includes('持续关注AI相关领域动态'))
    page.off('request', onReq)
  })
})

test('Route A UI A4：建议显性条一键展开；错误横幅展示原因/原句与可行动出口', { skip: skipReason || false }, async () => {
  await withEnv(async ({ base, page }) => {
    await openResumeAndAi(page, base)
    await page.locator('[data-testid="ai-scope-resume"]').click()
    await page.locator('[data-testid="ai-instruction-input"]').fill('整体优化，不新增事实')
    const before = (await req(base, 'GET', '/api/state')).json

    // suggestions 显性可见 + 一键展开差异区建议
    await page.route('**/api/resumes/skill/run', async (route) => {
      const body = route.request().postDataJSON()
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          requestId: body.requestId, skillId: body.skillId, status: 'no_change', source: 'local', offline: true,
          baseRevision: body.baseRevision, baseHash: body.baseHash, scope: body.scope,
          patch: { patchId: 'patch_empty', skillId: body.skillId, baseRevision: body.baseRevision, baseHash: body.baseHash, scope: body.scope, ops: [], summary: '内容已较完整' },
          preview: { hasRealChange: false, summary: '内容已较完整', diff: [], risks: [], oneLineHint: '没有实际改动，可改试其他动作' },
          suggestions: [{ type: 'gap', topic: '建议补充项目真实结果数据', placeholder: '[待补：项目结果]', why: '让成果更可验证', priority: 'high' }],
          warnings: [], violations: []
        })
      })
    })
    const r1 = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/resumes/skill/run')
    await page.locator('[data-testid="ai-run-instruction"]').click()
    await r1
    await page.waitForSelector('[data-testid="ai-suggestions-bar"]', { state: 'visible' })
    const sugText = await page.locator('[data-testid="ai-suggestions-bar"]').innerText()
    assert.ok(sugText.includes('建议补充项目真实结果数据'), sugText)
    assert.ok(sugText.includes('查看 1 条补充建议'), sugText)
    await page.locator('[data-testid="ai-open-suggestions"]').click()
    await page.waitForSelector('[data-testid="diff-suggestions"]', { state: 'visible' })
    assert.ok((await page.locator('[data-testid="diff-suggestions"]').innerText()).includes('建议补充项目真实结果数据'), '一键展开后差异区应显示建议列表')
    await page.unroute('**/api/resumes/skill/run')

    // 可行动错误横幅：具体原因 + 原句片段 + 修改指令/改试/离线出口
    await page.route('**/api/resumes/skill/run', async (route) => {
      await route.fulfill({
        status: 422, contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'FACT_VIOLATION',
            message: '团队/参与经历被写成个人主导（AI 产品经理）',
            details: { violations: [{ code: 'FACT_VIOLATION', message: '团队/参与经历被写成个人主导（AI 产品经理）', quote: '推动需求落地，主导项目评审', path: 'items[item_xinghe].bullets' }] }
          }
        })
      })
    })
    const r2 = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/resumes/skill/run')
    await page.locator('[data-testid="ai-run-instruction"]').click()
    await r2
    await page.waitForSelector('[data-testid="ai-panel-notice"][data-notice-type="error"]', { state: 'visible' })
    const errText = await page.locator('[data-testid="ai-panel-notice"]').innerText()
    assert.ok(errText.includes('团队/参与经历被写成个人主导（AI 产品经理）'), errText)
    assert.ok(errText.includes('命中原句') && errText.includes('推动需求落地，主导项目评审'), errText)
    assert.ok(errText.includes('FACT_VIOLATION'), errText)
    assert.ok(await page.locator('[data-testid="ai-notice-action-ai-focus-instruction"]').isVisible(), '应提供修改指令出口')
    assert.ok(await page.locator('[data-testid="ai-notice-action-ai-retry-offline"]').isVisible(), '应提供改用本地规则（离线）出口')
    await page.locator('[data-testid="ai-notice-action-ai-focus-instruction"]').click()
    const focusedId = await page.evaluate(() => document.activeElement && document.activeElement.id)
    assert.equal(focusedId, 'ai-instruction-input', '点击修改指令应聚焦指令输入框')
    await page.unroute('**/api/resumes/skill/run')
    const after = (await req(base, 'GET', '/api/state')).json
    assert.deepEqual(after, before, '建议/错误流程不得写库或改动真实数据')
  })
})

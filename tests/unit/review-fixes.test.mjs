// 千问评审修复轮回归（P1-1 / P1-2 / P2-4）：真实 Chrome + 隔离临时服务与数据目录
// - P1-1 替换当前版本携带 expectedRevision，并发修订 409 不覆盖且保留优化结果并显示冲突横幅
// - P1-2 优化结果校验失败整包拒绝（编造数字 / 改写 basic 身份字段两个触发链），不穿透无校验直写兜底
// - P2-4 话术路径（预览/一键生成/确认正式生成/旧版生成/撤销）在选中岗位失效时报错提示，不回退 jobs[0]
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../server/index.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')
const STATE_FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/acceptance/state.json'), 'utf8'))
const clone = (v) => JSON.parse(JSON.stringify(v))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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
    '/usr/bin/chromium-browser'
  ].filter(Boolean)
  return candidates.find((p) => {
    try { return fs.existsSync(p) } catch { return false }
  }) || ''
}

const playwright = await loadPlaywright()
const chromePath = findChrome()
const skipReason = !playwright ? 'playwright-core 不可用' : (!chromePath ? '未找到本机 Chrome/Chromium' : '')

async function req(base, method, pathname, body) {
  const init = { method, headers: { Accept: 'application/json' } }
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const res = await fetch(base + pathname, init)
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* ignore */ }
  return { status: res.status, text, json }
}

async function withEnv(fn) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-review-ui-'))
  const app = await createApp({
    dataDir,
    env: { ...process.env, JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', NO_OPEN: '1' }
  })
  await new Promise((resolve, reject) => {
    app.server.once('error', reject)
    app.server.listen(0, '127.0.0.1', resolve)
  })
  const base = `http://127.0.0.1:${app.server.address().port}`
  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--no-sandbox'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'zh-CN' })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  try {
    const imp = await req(base, 'POST', '/api/data/import', { data: clone(STATE_FIXTURE) })
    assert.equal(imp.status, 200, imp.text)
    await fn({ base, page, context, errors })
  } finally {
    try { await context.close() } catch { /* ignore */ }
    try { await browser.close() } catch { /* ignore */ }
    await new Promise((resolve) => app.server.close(resolve))
    try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

async function openResumeMaster(page, base) {
  await page.goto(`${base}/#/resume`, { waitUntil: 'load' })
  await page.waitForSelector('[data-testid="resume-view"]', { state: 'visible' })
  await page.waitForSelector('[data-testid="resume-item"][data-id="res_master"]', { state: 'visible' })
  await page.locator('[data-testid="resume-item"][data-id="res_master"]').click()
  await page.waitForSelector('[data-testid="resume-editor"]', { state: 'visible' })
}

test('评审 P1-1：替换当前版本携带 expectedRevision，并发修订 409 不覆盖并显示冲突横幅', { skip: skipReason || false }, async () => {
  await withEnv(async ({ base, page }) => {
    await openResumeMaster(page, base)
    await page.locator('[data-testid="btn-optimize-conservative"]').click()
    await page.waitForSelector('[data-testid="optimize-result-card"]', { state: 'visible' })
    const beforeState = (await req(base, 'GET', '/api/state')).json
    const resume = beforeState.resumes.find((r) => r.id === 'res_master')
    const oldRevision = Number(resume.revision) || 1
    // 模拟另一标签页并发保存（服务端 revision 前进，客户端仍停留在旧基线）
    const concurrent = clone(resume.content)
    concurrent.basic.summary = `${concurrent.basic.summary || ''}（他端并发保存）`
    const put = await req(base, 'PUT', '/api/resumes/res_master', { content: concurrent, expectedRevision: oldRevision })
    assert.equal(put.status, 200, put.text)
    const revisionAfterConcurrent = Number(put.json.resume.revision)
    assert.equal(revisionAfterConcurrent, oldRevision + 1)
    // 捕获替换请求体，断言带 expectedRevision 且不自动重试
    let captured = null
    const onReq = (r) => {
      if (r.method() === 'PUT' && /\/api\/resumes\/res_master$/.test(new URL(r.url()).pathname)) captured = r.postDataJSON()
    }
    page.on('request', onReq)
    await page.locator('[data-testid="optimize-apply"]').click()
    await page.waitForSelector('[data-testid="optimize-replace-confirm-box"]', { state: 'visible' })
    await page.locator('[data-testid="optimize-replace-confirm"]').click()
    await page.waitForSelector('[data-testid="revision-conflict-banner"]', { state: 'visible' })
    await sleep(250)
    page.off('request', onReq)
    assert.ok(captured, '应发起替换 PUT 请求')
    assert.equal(captured.expectedRevision, oldRevision, '替换当前版本必须携带结果生成时的 expectedRevision')
    assert.equal(await page.locator('[data-testid="optimize-result-card"]').count(), 1, '409 后应保留优化结果')
    const bannerText = await page.locator('[data-testid="revision-conflict-banner"]').innerText()
    assert.match(bannerText, /冲突|版本已更新/, bannerText)
    const afterState = (await req(base, 'GET', '/api/state')).json
    const afterResume = afterState.resumes.find((r) => r.id === 'res_master')
    assert.equal(afterResume.revision, revisionAfterConcurrent, '409 冲突不得推进 revision')
    assert.ok(String(afterResume.content.basic.summary).includes('（他端并发保存）'), '409 冲突不得覆盖他端已保存内容')
    assert.equal(String(afterResume.content.basic.summary).includes('优化'), false, '不得把旧基线优化结果写入服务端')
  })
})

test('评审 P1-2：优化结果校验失败整包不应用（编造数字 / 改 basic 身份字段）不穿透兜底', { skip: skipReason || false }, async () => {
  await withEnv(async ({ base, page }) => {
    await openResumeMaster(page, base)
    const st = (await req(base, 'GET', '/api/state')).json
    const resume = st.resumes.find((r) => r.id === 'res_master')
    const baseContent = clone(resume.content)
    const originalName = baseContent.basic.name
    let candidate = clone(baseContent)
    await page.route('**/api/resumes/optimize', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ name: '评审回归优化', content: clone(candidate), changes: [], source: 'live', local: false })
      })
    })

    // 触发链 1：模型在摘要编造数字 99%
    candidate = clone(baseContent)
    candidate.basic.summary = `${candidate.basic.summary || ''} 效率提升 99%。`
    await page.locator('[data-testid="btn-optimize-conservative"]').click()
    await page.waitForSelector('[data-testid="optimize-result-card"]', { state: 'visible' })
    await page.locator('[data-testid="optimize-apply-draft"]').click()
    await page.waitForSelector('[data-testid="optimize-apply-notice"]', { state: 'visible' })
    let notice = await page.locator('[data-testid="optimize-apply-notice"]').innerText()
    assert.ok(/数字事实|FACT_VIOLATION|未通过校验/.test(notice), `应提示校验失败首条：${notice}`)
    let previewText = await page.locator('#resume-preview').innerText()
    assert.equal(previewText.includes('99%'), false, '编造数字不得进入草稿预览')
    assert.equal(await page.locator('[data-testid="optimize-result-card"]').count(), 1, '校验失败后保留优化结果')

    // 触发链 2：模型改写 basic 身份字段（姓名）
    candidate = clone(baseContent)
    candidate.basic.name = '编造姓名'
    const regenResp = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/resumes/optimize')
    await page.locator('[data-testid="optimize-regenerate"]').click()
    await regenResp
    await page.waitForFunction(() => !document.querySelector('[data-testid="optimize-apply-notice"]'))
    await page.locator('[data-testid="optimize-apply-draft"]').click()
    await page.waitForSelector('[data-testid="optimize-apply-notice"]', { state: 'visible' })
    notice = await page.locator('[data-testid="optimize-apply-notice"]').innerText()
    assert.ok(/basic\.name|页头保护字段|PROTECTED_FIELD|未通过校验/.test(notice), `应提示身份保护违规：${notice}`)
    previewText = await page.locator('#resume-preview').innerText()
    assert.equal(previewText.includes('编造姓名'), false, '伪造身份字段不得进入草稿预览')
    assert.equal(previewText.includes(originalName), true, '草稿应保持原姓名')
    assert.equal(previewText.includes('99%'), false, '草稿不得残留数字编造')
    const dirtyStatus = await page.locator('[data-testid="resume-dirty-status"]').innerText().catch(() => '')
    assert.equal(dirtyStatus.includes('有未保存修改'), false, `校验失败不得把草稿标脏/写入：${dirtyStatus}`)
    await page.unroute('**/api/resumes/optimize')
  })
})

test('评审 P2-4：话术路径选中岗位失效时报错提示且不回退 jobs[0]', { skip: skipReason || false }, async () => {
  await withEnv(async ({ base, page }) => {
    const jobId = 'job_ai_pm'
    const openAndSelect = async () => {
      await page.goto(`${base}/#/jobs`, { waitUntil: 'load' })
      // 每段用完整刷新重新从服务端拉取状态（上一段只在客户端内存中移除了选中岗位）
      await page.reload({ waitUntil: 'load' })
      await page.waitForSelector('[data-testid="jobs-view"]', { state: 'visible' })
      await page.waitForSelector(`[data-testid="job-item"][data-id="${jobId}"]`, { state: 'visible' })
      await page.locator(`[data-testid="job-item"][data-id="${jobId}"]`).click()
      await page.waitForSelector('[data-testid="job-greeting"]', { state: 'visible' })
      await page.waitForSelector('[data-testid="greeting-template-panel"]', { state: 'visible' })
    }
    const breakSelectedJob = async () => {
      await page.evaluate((id) => {
        const st = window.__jobflow && window.__jobflow.store && window.__jobflow.store.state
        if (st && Array.isArray(st.jobs)) st.jobs = st.jobs.filter((j) => j && j.id !== id)
      }, jobId)
    }
    const startRequests = () => {
      const reqs = []
      const handler = (r) => {
        const m = r.method()
        const p = new URL(r.url()).pathname
        if (['POST', 'PUT', 'DELETE'].includes(m) && /^\/api\/jobs\//.test(p)) reqs.push(`${m} ${p}`)
      }
      page.on('request', handler)
      return { reqs, stop: () => page.off('request', handler) }
    }
    const waitToastLike = (pattern) => page.waitForFunction((source) => {
      const re = new RegExp(source)
      return Array.from(document.querySelectorAll('[data-testid="toast"]')).some((el) => re.test(el.textContent || ''))
    }, pattern.source)

    // 1) 模板预览路径
    await openAndSelect()
    await breakSelectedJob()
    let tracker = startRequests()
    await page.locator('[data-testid="greeting-template-preview"]').first().click()
    await page.waitForSelector('[data-testid="greeting-template-error"]', { state: 'visible' })
    let errText = await page.locator('[data-testid="greeting-template-error"]').innerText()
    assert.ok(/重新选择岗位|失效|未选择/.test(errText), `预览应提示重新选择岗位：${errText}`)
    await sleep(200)
    assert.deepEqual(tracker.reqs, [], '失效选中时预览不得请求任何岗位接口')
    tracker.stop()

    // 2) 预览确认（正式生成）路径
    await openAndSelect()
    await page.locator('[data-testid="greeting-template-preview"]').first().click()
    await page.waitForSelector('[data-testid="greeting-template-preview-text"]', { state: 'visible' })
    await breakSelectedJob()
    tracker = startRequests()
    await page.locator('[data-testid="greeting-template-confirm"]').click()
    await page.waitForSelector('[data-testid="greeting-template-error"]', { state: 'visible' })
    errText = await page.locator('[data-testid="greeting-template-error"]').innerText()
    assert.ok(/重新选择岗位|失效|未选择/.test(errText), `正式生成应提示重新选择岗位：${errText}`)
    await sleep(200)
    assert.deepEqual(tracker.reqs, [], '失效选中时确认正式生成不得请求任何岗位接口')
    tracker.stop()

    // 3) 一键直接生成路径
    await openAndSelect()
    await breakSelectedJob()
    tracker = startRequests()
    await page.locator('[data-testid="greeting-template-direct-generate"]').click()
    await page.waitForSelector('[data-testid="greeting-template-error"]', { state: 'visible' })
    errText = await page.locator('[data-testid="greeting-template-error"]').innerText()
    assert.ok(/重新选择岗位|失效|未选择/.test(errText), `直接生成应提示重新选择岗位：${errText}`)
    await sleep(200)
    assert.deepEqual(tracker.reqs, [], '失效选中时一键生成不得请求任何岗位接口')
    tracker.stop()

    // 4) 旧版 AI 生成入口路径
    await openAndSelect()
    await breakSelectedJob()
    tracker = startRequests()
    await page.locator('[data-testid="job-greeting"]').click()
    await waitToastLike(/重新选择岗位|失效/)
    await sleep(200)
    assert.deepEqual(tracker.reqs, [], '失效选中时旧版生成不得请求任何岗位接口')
    tracker.stop()

    // 5) 撤销路径（先正常生成取得 undo 按钮，再使客户端选中失效）
    await openAndSelect()
    const greetResp = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/jobs/${jobId}/greeting`)
    await page.locator('[data-testid="job-greeting"]').click()
    await greetResp
    await page.waitForSelector('[data-testid="job-greeting-text"]', { state: 'visible' })
    await page.waitForSelector('[data-testid="job-greeting-undo-detail"]', { state: 'visible' })
    await breakSelectedJob()
    tracker = startRequests()
    await page.locator('[data-testid="job-greeting-undo-detail"]').click()
    await waitToastLike(/重新选择岗位|失效/)
    await sleep(200)
    assert.deepEqual(tracker.reqs, [], '失效选中时撤销不得请求任何岗位接口')
    tracker.stop()
  })
})

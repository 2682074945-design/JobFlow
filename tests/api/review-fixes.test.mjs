// 千问评审修复轮回归（P2-1 / P2-2）：
// - 服务端遗留 optimize 门禁拒数字事实与身份改写；restoreMediaFields 恢复 basic 身份字段；浏览器镜像/三镜像同构
// - /api/resumes/skill/run（服务端与 mock）在 content 草稿缺 baseHash 时返回 400 INVALID_REQUEST
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../server/index.mjs'
import { normalizeProfile, contentHash as modelHash } from '../../packages/shared/model.mjs'
import { checkFactConstraints, restoreMediaFields } from '../../packages/resume/rules.mjs'
import { restoreMediaFields as restoreMediaFieldsWeb } from '../../web/lib/resume-local-parser.js'
import { normalizeProfile as mockNormalize, createMockBackend } from '../../web/lib/mock-backend.js'
import { normalizeContentForDraft, contentHash as draftHash } from '../../web/lib/resume-draft.js'
import { contentHashWith } from '../../web/lib/content-hash.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')
const STATE_FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/acceptance/state.json'), 'utf8'))
const clone = (v) => JSON.parse(JSON.stringify(v))

const PROFILE = {
  basic: { name: '示例用户', title: '产品实习生', email: 'demo@example.com', phone: '13800000000', location: '杭州', summary: '[[h:个人优势]]负责需求调研。', photo: 'data:image/png;base64,AAAA' },
  layout: { fontSize: 9, lineHeight: 1.2, marginMm: 12, spacing: 0.9 },
  customFields: [{ label: '籍贯', value: '示例市' }],
  skills: ['SQL'],
  skillLines: [{ label: '工具', content: 'SQL' }],
  items: [{ id: 'i1', type: 'experience', title: '产品实习生', org: '示例科技', role: '产品实习生', start: '2024.01', end: '2024.06', dateDash: '–', bullets: ['[[h:需求调研]]负责需求调研，[[bu:效率提升20%]]。'], tags: [] }],
  sectionOrder: ['education', 'summary', 'experience', 'project', 'skills', 'sec_1'],
  sectionTitles: { summary: '个人优势', experience: '工作经历', project: '项目经历', education: '教育经历', skills: '专业技能' },
  customSections: [{ id: 'sec_1', title: '校园经历', kind: 'lines', lines: ['[[b:校园活动]]组织活动。'], items: [] }],
  links: [{ id: 'lnk_1', type: 'github', label: 'GitHub', url: 'https://github.com/example/demo', projectTitle: '示例项目', itemId: 'i1' }]
}

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-review-fixes-')) }
function rm(dir) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }

async function startApp({ env = {}, fetchImpl } = {}) {
  const dir = tmpDir()
  const app = await createApp({
    dataDir: dir,
    fetchImpl,
    env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', ...env }
  })
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${app.server.address().port}`
  return {
    app,
    async request(method, pathname, body) {
      const res = await fetch(base + pathname, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
      const text = await res.text()
      let json = null
      try { json = JSON.parse(text) } catch { /* ignore */ }
      return { status: res.status, json, text }
    },
    async close() {
      await new Promise((resolve) => app.server.close(resolve))
      rm(dir)
    }
  }
}

function liveResponse(content, changes = []) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ name: '优化结果', content, changes }) } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  })
}

test('P2-1 restoreMediaFields 恢复 basic 身份字段，浏览器镜像同构，三镜像 hash 一致', () => {
  const source = normalizeProfile(PROFILE)
  const sourceBefore = JSON.stringify(source)
  const target = normalizeProfile({
    ...PROFILE,
    basic: { ...PROFILE.basic, name: '伪造姓名', title: '伪造职位', email: 'fake@example.com', phone: '13900000000', location: '伪造城市', summary: '改写摘要' },
    skills: ['React'],
    items: []
  })
  const restored = restoreMediaFields(target, source)
  for (const field of ['name', 'title', 'email', 'phone', 'location']) {
    assert.equal(restored.basic[field], source.basic[field], `服务端 restoreMediaFields 应恢复 basic.${field}`)
  }
  assert.equal(restored.basic.summary, '改写摘要', '摘要仍允许优化')
  assert.equal(restored.basic.photo, source.basic.photo)
  assert.deepEqual(restored.links, source.links)
  assert.deepEqual(restored.customSections, source.customSections)
  assert.equal(JSON.stringify(source), sourceBefore, '不得修改源对象')

  const restoredWeb = restoreMediaFieldsWeb(target, source)
  assert.deepEqual(restoredWeb, restored, '浏览器 resume-local-parser 镜像恢复结果应与服务端一致')
  for (const field of ['name', 'title', 'email', 'phone', 'location']) {
    assert.equal(restoredWeb.basic[field], source.basic[field], `浏览器镜像应恢复 basic.${field}`)
  }

  const hModel = modelHash(source)
  assert.equal(draftHash(source), hModel, 'resume-draft normalizeContentForDraft 与服务端 hash 同构')
  assert.equal(contentHashWith(mockNormalize(source), mockNormalize), hModel, 'mock-backend normalizeProfile 与服务端 hash 同构')
  const targetHash = modelHash(restored)
  assert.equal(contentHashWith(mockNormalize(restored), mockNormalize), targetHash)
})

test('P2-1 checkFactConstraints 拒绝新增/改写数字事实与 basic 身份字段改写', () => {
  const base = normalizeProfile(PROFILE)
  const ok = clone(base)
  ok.basic.summary = '[[h:个人优势]]主导需求调研。'
  ok.items[0].bullets[0] = '[[h:需求调研]]主导需求调研，[[bu:效率提升20%]]。'
  assert.deepEqual(checkFactConstraints(base, ok), { ok: true, violations: [] })

  const number = clone(base)
  number.basic.summary = '[[h:个人优势]]负责需求调研，效率提升 99%。'
  const numberRes = checkFactConstraints(base, number)
  assert.equal(numberRes.ok, false, '新增数字事实应被拒绝')
  assert.ok(numberRes.violations.some((v) => v.includes('数字事实') && v.includes('99%')), JSON.stringify(numberRes.violations))

  const identity = clone(base)
  identity.basic.name = '伪造姓名'
  identity.basic.phone = '13900000000'
  identity.basic.location = '伪造城市'
  const idRes = checkFactConstraints(base, identity)
  assert.equal(idRes.ok, false, '改写 basic 身份字段应被拒绝')
  for (const field of ['name', 'phone', 'location']) {
    assert.ok(idRes.violations.some((v) => v.includes('页头保护字段被修改') && v.includes(field)), `应指出 ${field}：${JSON.stringify(idRes.violations)}`)
  }
})

test('P2-1 服务端 optimize 门禁：live 编造数字返回 AI_FACT_VIOLATION，身份改写被原文恢复', async () => {
  let candidate = null
  const fetchImpl = async () => liveResponse(JSON.parse(JSON.stringify(candidate)), [])
  const ctx = await startApp({ fetchImpl })
  try {
    ctx.app.store.saveSettings({ apiKey: 'sk-fake-live', baseUrl: 'https://ai.example.invalid/v1', textModel: 'qwen-plus', visionModel: 'qwen-vl-plus' })
    // 1) 编造数字：格式角色保持，但新增 99% 数字 token -> 502 AI_FACT_VIOLATION
    candidate = clone(PROFILE)
    candidate.basic.photo = ''
    candidate.basic.summary = '[[h:个人优势]]负责需求调研，效率提升 99%。'
    let r = await ctx.request('POST', '/api/resumes/optimize', { profile: PROFILE, mode: 'conservative' })
    assert.equal(r.status, 502, r.text)
    assert.equal(r.json.error.code, 'AI_FACT_VIOLATION')
    assert.ok(/数字事实|99%/.test(r.json.error.message), r.json.error.message)

    // 2) 身份改写：restoreMediaFields 以原文恢复姓名/电话/城市（响应不返回伪造身份）
    candidate = clone(PROFILE)
    candidate.basic.photo = ''
    candidate.basic.name = '伪造姓名'
    candidate.basic.email = 'fake@example.com'
    candidate.basic.phone = '13900000000'
    candidate.basic.location = '伪造城市'
    r = await ctx.request('POST', '/api/resumes/optimize', { profile: PROFILE, mode: 'conservative' })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.content.basic.name, PROFILE.basic.name, '姓名必须恢复原文')
    assert.equal(r.json.content.basic.email, PROFILE.basic.email, '邮箱必须恢复原文')
    assert.equal(r.json.content.basic.phone, PROFILE.basic.phone, '电话必须恢复原文')
    assert.equal(r.json.content.basic.location, PROFILE.basic.location, '城市必须恢复原文')
    assert.equal(JSON.stringify(r.text).includes('伪造姓名'), false)
    assert.equal(JSON.stringify(r.text).includes('13900000000'), false, '响应不得包含模型伪造电话')
  } finally { await ctx.close() }
})

test('P2-2 skill/run：content 草稿缺 baseHash 返回 400 INVALID_REQUEST（服务端 + mock 同构）', async () => {
  const ctx = await startApp()
  try {
    let imp = await ctx.request('POST', '/api/data/import', { data: STATE_FIXTURE })
    assert.equal(imp.status, 200, imp.text)
    const resume = STATE_FIXTURE.resumes.find((r) => r.id === 'res_master')
    const content = resume.content
    const hash = modelHash(content)
    const baseBody = { skillId: 'S01', scope: { kind: 'resume' }, baseRevision: 0, offline: true }

    let r = await ctx.request('POST', '/api/resumes/skill/run', { ...baseBody, content })
    assert.equal(r.status, 400, `缺 baseHash 应 400：${r.status} ${r.text}`)
    assert.equal(r.json.error.code, 'INVALID_REQUEST')
    assert.match(r.json.error.message, /baseHash/)

    r = await ctx.request('POST', '/api/resumes/skill/run', { ...baseBody, resumeId: 'res_master', content })
    assert.equal(r.status, 400, 'content+resumeId 缺 baseHash 同样 400')
    assert.equal(r.json.error.code, 'INVALID_REQUEST')

    r = await ctx.request('POST', '/api/resumes/skill/run', { ...baseBody, content, baseHash: '0'.repeat(64) })
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'HASH_MISMATCH')

    r = await ctx.request('POST', '/api/resumes/skill/run', { ...baseBody, content, baseHash: hash })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.baseHash, hash)
  } finally { await ctx.close() }

  // mock-backend 同构
  const mock = createMockBackend({ fetchDemoData: async () => clone(STATE_FIXTURE) })
  const resume = STATE_FIXTURE.resumes.find((r) => r.id === 'res_master')
  const content = resume.content
  const baseBody = { skillId: 'S01', scope: { kind: 'resume' }, baseRevision: 0, offline: true }
  let mockErr = null
  try {
    await mock.api('POST', '/resumes/skill/run', { ...baseBody, content })
  } catch (err) { mockErr = err }
  assert.ok(mockErr, 'mock 缺 baseHash 应抛错')
  assert.equal(mockErr.status, 400)
  assert.equal(mockErr.code, 'INVALID_REQUEST')
  const mockHash = contentHashWith(mockNormalize(content), mockNormalize)
  const ok = await mock.api('POST', '/resumes/skill/run', { ...baseBody, content, baseHash: mockHash })
  assert.equal(ok.baseHash, mockHash)
  assert.ok(['ok', 'no_change'].includes(ok.status), `mock 带 baseHash 成功：${JSON.stringify(ok.status)}`)
})

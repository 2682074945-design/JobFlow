// AI 优化 API：本地降级不联网、live 超时/max_tokens 透传、事实/格式保护（虚构数据，无真实网络）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../../server/index.mjs'

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-opt-')) }
function rm(dir) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }

async function startApp({ env = {}, fetchImpl } = {}) {
  const dir = tmpDir()
  const app = await createApp({
    dataDir: dir,
    fetchImpl,
    env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', ...env }
  })
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const port = app.server.address().port
  const base = `http://127.0.0.1:${port}`
  return {
    app,
    base,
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

const PROFILE = {
  basic: { name: '示例用户', title: '产品实习生', email: 'demo@example.com', phone: '13800000000', location: '杭州', summary: '[[h:个人优势]]负责需求调研。', photo: 'data:image/png;base64,AAAA' },
  layout: { fontSize: 9, lineHeight: 1.2, marginMm: 12, spacing: 0.9 },
  skills: ['SQL'],
  skillLines: [{ label: '工具', content: 'SQL' }],
  items: [{ id: 'i1', type: 'experience', title: '产品实习生', org: '示例科技', role: '产品实习生', start: '2024.01', end: '2024.06', dateDash: '–', bullets: ['[[h:需求调研]]负责需求调研，[[bu:效率提升20%]]。'], tags: [] }],
  sectionOrder: ['education', 'summary', 'experience', 'project', 'skills', 'sec_1'],
  sectionTitles: { summary: '个人优势', experience: '工作经历', project: '项目经历', education: '教育经历', skills: '专业技能' },
  customSections: [{ id: 'sec_1', title: '校园经历', kind: 'lines', lines: ['[[b:校园活动]]组织活动。'], items: [] }]
}

function liveResponse(content, changes = []) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ name: '优化结果', content, changes }) } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  })
}

test('AI 优化本地规则降级：local=true 不调用在线 fetch、source=local、保留结构/照片/版式/角色', async () => {
  let fetchCalls = 0
  const ctx = await startApp({ fetchImpl: async () => { fetchCalls += 1; throw new Error('不应调用在线模型') } })
  try {
    ctx.app.store.saveSettings({ apiKey: 'sk-fake-live', baseUrl: 'https://ai.example.invalid/v1', textModel: 'qwen-plus', visionModel: 'qwen-vl-plus' })
    const r = await ctx.request('POST', '/api/resumes/optimize', { profile: PROFILE, mode: 'conservative', local: true })
    assert.equal(r.status, 200, r.text)
    assert.equal(fetchCalls, 0, 'local=true 不应发起在线 fetch')
    assert.equal(r.json.source, 'local')
    assert.equal(r.json.local, true)
    assert.equal(r.json.content.basic.photo, PROFILE.basic.photo)
    assert.deepEqual(r.json.content.layout, PROFILE.layout)
    assert.deepEqual(r.json.content.sectionOrder, PROFILE.sectionOrder)
    assert.deepEqual(r.json.content.skillLines, PROFILE.skillLines)
    assert.deepEqual(r.json.content.customSections, PROFILE.customSections)
    assert.ok(r.json.content.items[0].dateDash === '–')
    assert.ok(Array.isArray(r.json.changes) && r.json.changes.length >= 1)
    const state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.resumes.length, 0, '优化接口本身不落库')
  } finally { await ctx.close() }
})

test('AI 优化 live：透传 optimize 超时/max_tokens 配置并保留格式角色', async () => {
  let captured = null
  const fetchImpl = async (url, options) => {
    captured = JSON.parse(options.body)
    const content = JSON.parse(JSON.stringify(PROFILE))
    content.basic.photo = ''
    content.basic.summary = '[[h:个人优势]]主导需求调研。'
    return liveResponse(content, [{ section: 'summary', before: '负责需求调研。', after: '主导需求调研。', reason: '措辞优化' }])
  }
  const ctx = await startApp({ env: { JOBFLOW_OPTIMIZE_TIMEOUT_MS: '180000', JOBFLOW_OPTIMIZE_MAX_TOKENS: '2048' }, fetchImpl })
  try {
    ctx.app.store.saveSettings({ apiKey: 'sk-fake-live', baseUrl: 'https://ai.example.invalid/v1', textModel: 'qwen-plus', visionModel: 'qwen-vl-plus' })
    const r = await ctx.request('POST', '/api/resumes/optimize', { profile: PROFILE, mode: 'conservative' })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.source, 'live')
    assert.equal(captured.max_tokens, 2048)
    assert.ok(String(captured.messages[0].content).includes('[[h:...]]'), '提示词应包含小标题标记保护说明')
    assert.equal(r.json.content.basic.photo, PROFILE.basic.photo)
    assert.ok(r.json.content.basic.summary.includes('[[h:个人优势]]'))
    assert.ok(r.json.content.items[0].bullets[0].includes('[[h:需求调研]]') && r.json.content.items[0].bullets[0].includes('[[bu:效率提升20%]]'))
  } finally { await ctx.close() }
})

test('AI 优化 live 保护：事实编造/丢失格式角色返回清晰错误码且无数据落库', async () => {
  const responses = [
    () => {
      const content = JSON.parse(JSON.stringify(PROFILE))
      content.basic.photo = ''
      content.items[0].org = '编造公司'
      return liveResponse(content, [])
    },
    () => {
      const content = JSON.parse(JSON.stringify(PROFILE))
      content.basic.photo = ''
      content.basic.summary = '负责需求调研。'
      content.items[0].bullets = ['负责需求调研，效率提升20%。']
      return liveResponse(content, [])
    },
    () => { const content = JSON.parse(JSON.stringify(PROFILE)); content.basic.photo = ''; return liveResponse(content, []) }
  ]
  let call = 0
  const fetchImpl = async () => responses[call++]()
  const ctx = await startApp({ fetchImpl })
  try {
    ctx.app.store.saveSettings({ apiKey: 'sk-fake-live', baseUrl: 'https://ai.example.invalid/v1', textModel: 'qwen-plus', visionModel: 'qwen-vl-plus' })
    let r = await ctx.request('POST', '/api/resumes/optimize', { profile: PROFILE, mode: 'conservative' })
    assert.equal(r.status, 502)
    assert.equal(r.json.error.code, 'AI_FACT_VIOLATION')
    r = await ctx.request('POST', '/api/resumes/optimize', { profile: PROFILE, mode: 'conservative' })
    assert.equal(r.status, 502)
    assert.equal(r.json.error.code, 'AI_FORMAT_LOST')
    assert.ok(r.json.error.message.includes('小标题') || r.json.error.message.includes('重点'))
    r = await ctx.request('POST', '/api/resumes/optimize', { profile: PROFILE, mode: 'aggressive', local: false })
    assert.equal(r.status, 200, '缺省 live 响应有效时正常返回')
    assert.equal(call, 3, '前两次在校验环节拒绝，第三次调用模型成功')
    const state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.resumes.length, 0)
  } finally { await ctx.close() }
})

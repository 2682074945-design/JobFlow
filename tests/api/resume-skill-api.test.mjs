// W2 Skill API 集成测试：临时数据目录、本地回环随机端口、脱敏模型桩；不联网、不调用付费模型、不写主树
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../../server/index.mjs'
import { contentHash } from '../../packages/shared/model.mjs'
let draft = null
try { draft = await import('../../packages/resume/draft.mjs') } catch { draft = null }

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-w2-skill-')) }
function rm(dir) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }

function baseContent() {
  return {
    basic: {
      name: '林晓', title: 'AI产品经理', email: 'linxiao@example.com', phone: '13800010000', location: '杭州',
      summary: '本人负责需求调研。\n具备 Axure 与 SQL 基础。', photo: 'data:image/png;base64,AAAA'
    },
    layout: { fontSize: 9.5, lineHeight: 1.35, marginMm: 10, spacing: 1 },
    customFields: [{ label: '语言能力', value: '英语 CET-6' }],
    skills: ['SQL', 'Axure', 'Prompt'],
    skillLines: [{ label: '工具', content: 'Axure、SQL' }],
    items: [
      {
        id: 'edu_1', type: 'education', title: '信息管理与信息系统', org: '示例大学', role: '本科',
        start: '2019.09', end: '2023.06', dateDash: '–', bullets: ['主修课程：数据库原理、统计学基础。'], tags: []
      },
      {
        id: 'exp_1', type: 'experience', title: '产品实习生', org: '星澜科技', role: '产品实习生',
        start: '2023.07', end: '2024.06', dateDash: '–',
        bullets: ['[[h:需求调研]]本人负责用户调研与竞品分析，输出调研报告。', '[[bu:原型设计]]使用 Axure 完成后台配置页面原型，参与评审。'],
        tags: []
      },
      {
        id: 'proj_1', type: 'project', title: '智能客服知识库助手', org: '', role: '项目成员',
        start: '2023.09', end: '2024.03', dateDash: '–',
        bullets: ['使用 Prompt 与知识库整理客服问答，参与评测集整理。', '负责收集 30 条常见问题并分类。'],
        tags: ['AI产品']
      }
    ],
    sectionOrder: ['summary', 'experience', 'project', 'education', 'skills'],
    sectionTitles: { summary: '个人优势', experience: '工作经历', project: '项目经历', education: '教育经历', skills: '专业技能' },
    customSections: [],
    links: [{ id: 'lnk_1', type: 'github', label: 'GitHub', url: 'https://github.com/demo/kb', projectTitle: '智能客服知识库助手', itemId: 'proj_1' }]
  }
}
const JOB = {
  id: 'job_1', title: 'AI 产品经理', company: '星海智能',
  jdText: '负责 AI 应用产品需求分析、PRD 与原型设计；本科及以上学历；2 年以上产品经验；熟悉大模型、RAG、Agent、Prompt 与知识库产品；有评测经验优先。',
  parsed: {
    skills: ['大模型', 'RAG', 'Agent', 'Prompt', '知识库', '评测', 'PRD', '原型'],
    keywords: ['AI产品', '需求分析'],
    requirements: ['本科及以上学历', '2 年以上产品经验', '熟悉大模型、RAG、Agent、Prompt 与知识库产品', '有评测经验优先']
  }
}

async function startApp({ fetchImpl, settings } = {}) {
  const dir = tmpDir()
  let fetchCalls = 0
  const wrappedFetch = fetchImpl ? async (...args) => { fetchCalls += 1; return fetchImpl(...args) } : async () => { throw new Error('不应调用在线模型') }
  const app = await createApp({
    dataDir: dir,
    env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', QWEN_BASE_URL: 'https://ai.example.invalid/v1' },
    fetchImpl: wrappedFetch
  })
  if (settings) app.store.saveSettings(settings)
  app.store.setSection('jobs', [JOB])
  const content = baseContent()
  app.store.setSection('resumes', [{
    id: 'res_1', name: '测试简历', kind: 'master', jobId: null, content, changes: [], note: '',
    revision: 2, history: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  }])
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${app.server.address().port}`
  return {
    app, dir, base, content,
    get fetchCalls() { return fetchCalls },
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
function liveSettings() {
  return { apiKey: 'sk-test-fake', baseUrl: 'https://ai.example.invalid/v1', textModel: 'qwen-plus', visionModel: '' }
}
function liveResponse(content, extra = {}) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ content, ...extra }) } }] }), {
    status: 200, headers: { 'Content-Type': 'application/json' }
  })
}

test('目录与推荐接口：S07 不启用、S02 仅岗位存在时推荐、3–4 个动作、无密钥/无网络', async () => {
  const ctx = await startApp()
  try {
    const cat = await ctx.request('GET', '/api/skills/catalog')
    assert.equal(cat.status, 200)
    assert.equal(cat.json.skills.length, 8)
    assert.equal(cat.json.skills.find((s) => s.id === 'S07').enabled, false)
    assert.ok(!JSON.stringify(cat.json).includes('apiKey'))

    const rec = await ctx.request('POST', '/api/resumes/skill/recommend', { resumeId: 'res_1', jobId: 'job_1', scope: { kind: 'resume' } })
    assert.equal(rec.status, 200)
    assert.ok(Array.isArray(rec.json.recommendations))
    assert.ok(rec.json.recommendations.length >= 3 && rec.json.recommendations.length <= 4)
    assert.equal(rec.json.recommendations[0].skillId, 'S02')
    assert.equal(rec.json.primary, 'S02')
    assert.equal(rec.json.max, 4)
    assert.ok(!rec.json.recommendations.some((r) => ['S07', 'S08'].includes(r.skillId)))

    const noJob = await ctx.request('POST', '/api/resumes/skill/recommend', { resumeId: 'res_1', scope: { kind: 'item', itemId: 'exp_1' }, contentType: 'experience' })
    assert.equal(noJob.status, 200)
    assert.ok(!noJob.json.recommendations.some((r) => r.skillId === 'S02'))
    assert.deepEqual(noJob.json.recommendations.map((r) => r.skillId), ['S03', 'S04', 'S05'])

    const badJob = await ctx.request('POST', '/api/resumes/skill/recommend', { resumeId: 'res_1', jobId: 'job_missing', scope: { kind: 'resume' } })
    assert.equal(badJob.status, 404)
    assert.equal(badJob.json.error.code, 'JOB_NOT_FOUND')
    assert.equal(ctx.fetchCalls, 0)
  } finally { await ctx.close() }
})

test('离线 S01：source=local/offline=true、patch/preview、不落库不改版本、回显 requestId/baseRevision/baseHash', async () => {
  const ctx = await startApp()
  try {
    const r = await ctx.request('POST', '/api/resumes/skill/run', {
      requestId: 'req_001', skillId: 'S01', resumeId: 'res_1', scope: { kind: 'resume' }, baseRevision: 2, mode: 'conservative'
    })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.requestId, 'req_001')
    assert.equal(r.json.skillId, 'S01')
    assert.equal(r.json.status, 'ok')
    assert.equal(r.json.source, 'local')
    assert.equal(r.json.offline, true)
    assert.equal(r.json.offlineReason, 'no_key')
    assert.equal(r.json.baseRevision, 2)
    assert.equal(r.json.baseHash, contentHash(ctx.content))
    assert.ok(r.json.patch && r.json.patch.ops.length >= 1)
    assert.ok(r.json.preview && r.json.preview.hasRealChange === true)
    assert.ok(r.json.preview.diff.every((d) => d.reason))
    assert.equal(r.json.patch.source, 'local')
    assert.equal(r.json.patch.offline, true)
    // 补丁可应用且保留链接/身份/格式
    if (draft) {
      const applied = draft.applyPatch(ctx.content, r.json.patch, { revision: 2 })
      assert.equal(applied.ok, true, JSON.stringify(applied.violations || []))
      assert.equal(applied.content.basic.summary.split('\n')[0], '负责需求调研。')
      assert.deepEqual(applied.content.links, ctx.content.links)
      assert.deepEqual(applied.content.customFields, ctx.content.customFields)
    }
    // 不落库、不改版本/历史
    const state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.resumes.length, 1)
    assert.equal(state.json.resumes[0].revision, 2)
    assert.equal(state.json.resumes[0].history.length, 0)
    assert.equal(state.json.resumes[0].content.basic.summary, ctx.content.basic.summary)
    assert.equal(ctx.fetchCalls, 0)
  } finally { await ctx.close() }
})

test('离线 S02/S07/S08 与参数错误：JOB_REQUIRED/SKILL_NOT_ENABLED/SKILL_SCOPE_UNSUPPORTED', async () => {
  const ctx = await startApp()
  try {
    const noJob = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S02', resumeId: 'res_1', scope: { kind: 'resume' }, baseRevision: 2 })
    assert.equal(noJob.status, 400)
    assert.equal(noJob.json.error.code, 'JOB_REQUIRED')
    assert.equal(noJob.json.status, 'failed')
    assert.equal(noJob.json.patch, null)

    const s02 = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S02', resumeId: 'res_1', jobId: 'job_1', scope: { kind: 'resume' }, baseRevision: 2 })
    assert.equal(s02.status, 200, s02.text)
    assert.equal(s02.json.source, 'local')
    assert.ok(s02.json.matchMatrix)
    assert.equal(s02.json.matchMatrix.matchEngine, 'local_keyword')
    assert.ok(s02.json.matchMatrix.requirements.length >= 3)
    assert.ok(!/score/.test(JSON.stringify(s02.json.matchMatrix)))
    assert.ok(s02.json.patch.ops.length >= 0)

    const s07 = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S07', resumeId: 'res_1', scope: { kind: 'resume' } })
    assert.equal(s07.status, 400)
    assert.equal(s07.json.error.code, 'SKILL_NOT_ENABLED')

    const s08 = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S08', resumeId: 'res_1', scope: { kind: 'resume' } })
    assert.equal(s08.status, 400)
    assert.equal(s08.json.error.code, 'SKILL_SCOPE_UNSUPPORTED')

    const missingScope = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S01', resumeId: 'res_1' })
    assert.equal(missingScope.status, 400)
    assert.equal(missingScope.json.error.code, 'INVALID_REQUEST')
    assert.equal(ctx.fetchCalls, 0)
  } finally { await ctx.close() }
})

test('最新草稿优先：content+resumeId 用 content 验 baseHash；不匹配 400；过期 409 STALE_REVISION', async () => {
  const ctx = await startApp()
  try {
    const draftContent = JSON.parse(JSON.stringify(ctx.content))
    draftContent.basic.summary = '本人负责最新草稿的需求调研。'
    const hash = contentHash(draftContent)
    const r = await ctx.request('POST', '/api/resumes/skill/run', {
      skillId: 'S01', resumeId: 'res_1', content: draftContent, baseHash: hash, baseRevision: 2, scope: { kind: 'section', sectionId: 'summary' }
    })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.baseHash, hash)
    assert.equal(r.json.status, 'ok')
    assert.equal(r.json.preview.diff[0].after.includes('最新草稿'), true)
    // 库中旧内容未被读取/修改
    const state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.resumes[0].content.basic.summary, ctx.content.basic.summary)

    const mismatch = await ctx.request('POST', '/api/resumes/skill/run', {
      skillId: 'S01', resumeId: 'res_1', content: draftContent, baseHash: 'deadbeef', baseRevision: 2, scope: { kind: 'resume' }
    })
    assert.equal(mismatch.status, 400)
    assert.equal(mismatch.json.error.code, 'HASH_MISMATCH')

    const stale = await ctx.request('POST', '/api/resumes/skill/run', {
      skillId: 'S01', resumeId: 'res_1', content: draftContent, baseHash: hash, baseRevision: 1, scope: { kind: 'resume' }
    })
    assert.equal(stale.status, 409)
    assert.equal(stale.json.error.code, 'STALE_REVISION')
    assert.equal(stale.json.error.details.currentRevision, 2)
    assert.ok(stale.json.error.details.currentContentHash)
    assert.equal(ctx.fetchCalls, 0)
  } finally { await ctx.close() }
})

test('S04 选区：重复文本消歧只改选中条目；受保护字段拒绝；锁定拒绝', async () => {
  const ctx = await startApp()
  try {
    const dup = JSON.parse(JSON.stringify(ctx.content))
    dup.items = [
      { ...ctx.content.items[1], id: 'dup_1', org: '示例科技', bullets: ['[[h:需求调研]]本人负责需求调研，[[bu:效率提升20%]]。'] },
      { ...ctx.content.items[1], id: 'dup_2', org: '另一示例科技', bullets: ['[[h:需求调研]]本人负责需求调研，[[bu:效率提升20%]]。'] }
    ]
    const hash = contentHash(dup)
    const scope = { kind: 'range', segments: [{ targetId: 'item:dup_2:bullets:0', start: 0, end: 2, quote: '本人', occurrence: 0 }] }
    const r = await ctx.request('POST', '/api/resumes/skill/run', {
      skillId: 'S04', content: dup, baseHash: hash, scope, baseRevision: 0
    })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.status, 'ok')
    assert.equal(r.json.preview.diff.length, 1)
    assert.equal(r.json.preview.diff[0].after, '[[h:需求调研]]负责需求调研，[[bu:效率提升20%]]。')
    if (draft) {
      const applied = draft.applyPatch(dup, r.json.patch, { revision: 0 })
      assert.equal(applied.ok, true, JSON.stringify(applied.violations || []))
      assert.equal(applied.content.items[1].bullets[0], '[[h:需求调研]]负责需求调研，[[bu:效率提升20%]]。')
      assert.equal(applied.content.items[0].bullets[0], dup.items[0].bullets[0])
    }

    const protectedScope = { kind: 'range', segments: [{ targetId: 'basic.phone', start: 0, end: 5, quote: '13800', occurrence: 0 }] }
    const p = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S04', content: dup, baseHash: hash, scope: protectedScope, baseRevision: 0 })
    assert.equal(p.status, 422)
    assert.equal(p.json.error.code, 'PROTECTED_FIELD')

    const lock = { id: 'lock_1', kind: 'range', anchor: { kind: 'range', segments: scope.segments }, origin: 'explicit' }
    const locked = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S04', content: dup, baseHash: hash, scope, locks: [lock], baseRevision: 0 })
    assert.equal(locked.status, 409)
    assert.equal(locked.json.error.code, 'LOCKED_CONTENT')
  } finally { await ctx.close() }
})

test('S05 事实审计：只读、返回 findings/violations/warnings、不产生可应用补丁', async () => {
  const ctx = await startApp()
  try {
    const bad = JSON.parse(JSON.stringify(ctx.content))
    bad.items[0].start = '2024.09'; bad.items[0].end = '2023.06'
    bad.items[1].bullets = ['完成成本测算，实现履约成本降低 8%。', '[待补：量化成果]']
    const hash = contentHash(bad)
    const r = await ctx.request('POST', '/api/resumes/skill/run', {
      skillId: 'S05', content: bad, baseHash: hash, scope: { kind: 'resume' }, baseRevision: 0, exportContext: true
    })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.status, 'ok')
    assert.equal(r.json.patch.ops.length, 0)
    assert.equal(r.json.preview.hasRealChange, false)
    assert.ok(r.json.audit)
    const codes = r.json.audit.findings.map((f) => f.code)
    assert.ok(codes.includes('TIME_CONFLICT'))
    assert.ok(codes.includes('ESTIMATE_AS_ACTUAL'))
    assert.ok(codes.includes('PLACEHOLDER_IN_FINAL'))
    assert.ok(r.json.violations.length >= 1)
    assert.ok(r.json.warnings.length >= 1)
  } finally { await ctx.close() }
})

test('S06 显式压缩：可改 layout、保留链接/锁定/身份；无溢出 no_change', async () => {
  const ctx = await startApp()
  try {
    const content = JSON.parse(JSON.stringify(ctx.content))
    content.basic.summary = '第一行。\n第二行。\n第三行。'
    const hash = contentHash(content)
    const r = await ctx.request('POST', '/api/resumes/skill/run', {
      skillId: 'S06', content, baseHash: hash, scope: { kind: 'resume' }, baseRevision: 0, overflow: true
    })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.status, 'ok')
    assert.ok(r.json.patch.ops.some((op) => op.target && op.target.field === 'layout'))
    assert.ok(!r.json.patch.ops.some((op) => JSON.stringify(op.target || {}).includes('links')))
    if (draft) {
      const applied = draft.applyPatch(content, r.json.patch, { revision: 0 })
      assert.equal(applied.ok, true, JSON.stringify(applied.violations || []))
      assert.ok(applied.content.layout.spacing < content.layout.spacing)
      assert.deepEqual(applied.content.links, content.links)
      assert.equal(applied.content.basic.summary.split('\n').length, 2)
    }

    const noChange = await ctx.request('POST', '/api/resumes/skill/run', {
      skillId: 'S06', content, baseHash: hash, scope: { kind: 'resume' }, baseRevision: 0, overflow: false
    })
    assert.equal(noChange.status, 200)
    assert.equal(noChange.json.status, 'no_change')
    assert.equal(noChange.json.patch.ops.length, 0)
    assert.ok(noChange.json.preview.oneLineHint)
  } finally { await ctx.close() }
})

test('在线模型：S01 摘要范围仅发送当前范围；source=live、回传 model、补丁可应用', async () => {
  let captured = null
  const fetchImpl = async (url, opts) => {
    captured = { url, body: JSON.parse(opts.body) }
    return liveResponse({ summary: '负责需求调研。' }, {
      changes: [{ path: 'basic.summary', section: 'summary', before: '本人负责需求调研。', after: '负责需求调研。', reason: '去除填充词，未改事实', kind: 'rewrite' }],
      suggestions: []
    })
  }
  const ctx = await startApp({ fetchImpl, settings: liveSettings() })
  try {
    const r = await ctx.request('POST', '/api/resumes/skill/run', {
      requestId: 'live_001', skillId: 'S01', resumeId: 'res_1', scope: { kind: 'section', sectionId: 'summary' }, baseRevision: 2, mode: 'conservative'
    })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.source, 'live')
    assert.equal(r.json.offline, false)
    assert.equal(r.json.model, 'qwen-plus')
    assert.equal(r.json.requestId, 'live_001')
    assert.equal(r.json.status, 'ok')
    assert.equal(r.json.patch.source, 'live')
    assert.equal(r.json.patch.offline, false)
    assert.equal(ctx.fetchCalls, 1)
    assert.equal(captured.url, 'https://ai.example.invalid/v1/chat/completions')
    assert.equal(captured.body.model, 'qwen-plus')
    assert.equal(captured.body.response_format.type, 'json_object')
    const userMsg = captured.body.messages[1].content
    assert.ok(captured.body.messages[0].content.includes('严禁编造'))
    assert.ok(userMsg.includes('本人负责需求调研'))
    assert.ok(!userMsg.includes('星澜科技'), '摘要范围不应把其他条目发给模型')
    assert.ok(!userMsg.includes('data:image'), '不得发送头像')
    if (draft) {
      const applied = draft.applyPatch(ctx.content, r.json.patch, { revision: 2 })
      assert.equal(applied.ok, true, JSON.stringify(applied.violations || []))
      assert.equal(applied.content.basic.summary, '负责需求调研。')
    }
    // 不落库
    const state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.resumes[0].content.basic.summary, ctx.content.basic.summary)
  } finally { await ctx.close() }
})

test('在线模型异常：事实违规 422、保护字段 422、锁定 409、超时 504、坏 JSON 502，均不应用', async () => {
  // 事实违规（新增数字）
  let ctx = await startApp({ fetchImpl: async () => liveResponse({ summary: '负责需求调研，覆盖 200 名用户。' }), settings: liveSettings() })
  try {
    const r = await ctx.request('POST', '/api/resumes/skill/run', { requestId: 'bad1', skillId: 'S01', resumeId: 'res_1', scope: { kind: 'section', sectionId: 'summary' }, baseRevision: 2 })
    assert.equal(r.status, 422, r.text)
    assert.equal(r.json.error.code, 'FACT_VIOLATION')
    assert.equal(r.json.status, 'failed')
    assert.equal(r.json.patch, null)
    assert.equal(r.json.requestId, 'bad1')
    assert.ok(r.json.error.details.violations.some((v) => v.reason === 'METRIC_NEW'))
    const state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.resumes[0].content.basic.summary, ctx.content.basic.summary)
  } finally { await ctx.close() }

  // 保护字段被改（resume 范围模型改 basic.name）
  ctx = await startApp({
    fetchImpl: async () => {
      const c = baseContent(); c.basic.name = '篡改姓名'
      return liveResponse(c)
    },
    settings: liveSettings()
  })
  try {
    const r = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S01', resumeId: 'res_1', scope: { kind: 'resume' }, baseRevision: 2 })
    assert.equal(r.status, 422, r.text)
    assert.equal(r.json.error.code, 'PROTECTED_FIELD')
    assert.equal(r.json.patch, null)
  } finally { await ctx.close() }

  // 锁定内容被改
  ctx = await startApp({
    fetchImpl: async () => {
      const c = baseContent(); c.items[1].bullets[0] = '[[h:需求调研]]负责用户调研与竞品分析，输出调研报告。'
      return liveResponse(c)
    },
    settings: liveSettings()
  })
  try {
    const lock = { id: 'lock_1', kind: 'item', anchor: { kind: 'item', itemId: 'exp_1' }, origin: 'explicit' }
    const r = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S01', resumeId: 'res_1', scope: { kind: 'resume' }, locks: [lock], baseRevision: 2 })
    assert.equal(r.status, 409, r.text)
    assert.equal(r.json.error.code, 'LOCKED_CONTENT')
    assert.equal(r.json.patch, null)
  } finally { await ctx.close() }

  // 超时（本地桩抛 AbortError -> AI_TIMEOUT 504）
  ctx = await startApp({ fetchImpl: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }) }, settings: liveSettings() })
  try {
    const r = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S01', resumeId: 'res_1', scope: { kind: 'resume' }, baseRevision: 2 })
    assert.equal(r.status, 504, r.text)
    assert.equal(r.json.error.code, 'AI_TIMEOUT')
    assert.equal(r.json.status, 'failed')
    assert.equal(r.json.patch, null)
    assert.equal(r.json.error.details.retryable, true)
  } finally { await ctx.close() }

  // 坏 JSON
  ctx = await startApp({
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: 'not json at all' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    settings: liveSettings()
  })
  try {
    const r = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S01', resumeId: 'res_1', scope: { kind: 'resume' }, baseRevision: 2 })
    assert.equal(r.status, 502, r.text)
    assert.equal(r.json.error.code, 'AI_BAD_JSON')
    assert.equal(r.json.patch, null)
  } finally { await ctx.close() }
})

test('无 Key 时不发起网络；offline:true 显式离线标注 local_requested', async () => {
  const ctx = await startApp()
  try {
    const r = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S01', resumeId: 'res_1', scope: { kind: 'resume' }, baseRevision: 2, offline: true })
    assert.equal(r.status, 200)
    assert.equal(r.json.source, 'local')
    assert.equal(r.json.offline, true)
    assert.equal(r.json.offlineReason, 'local_requested')
    assert.equal(ctx.fetchCalls, 0)
  } finally { await ctx.close() }
})

// Route A 简历 AI 修改链路修复回归（A2/A3/A4 服务端与纯函数）
// 覆盖：范围错配检测、新增意图识别、拟补充草案（在线桩+离线+模型不安全回退）、事实门禁未放松、
// confirmedClaims 不过度误杀、Prompt 强化、错误 details.violations(quote/path) 脱敏、mock 同构。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../server/index.mjs'
import { createMockBackend } from '../../web/lib/mock-backend.js'
import {
  detectInstructionScopeMismatch,
  detectAdditionIntent,
} from '../../web/lib/resume-ui-ai.js'
import {
  buildAdditionDraftLocal,
  isAdditionDraftSafe,
  runSkillLocal,
  validateSkillResult,
  buildSkillPrompt,
  normalizeContentForSkills,
} from '../../web/lib/resume-skills.js'
import { renderAiPanelHtml } from '../../web/lib/resume-ui-panel.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')
const STATE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/acceptance/state.json'), 'utf8'))
const clone = (v) => JSON.parse(JSON.stringify(v))

function smallContent() {
  return {
    basic: {
      name: '林晓', title: 'AI 产品经理', email: 'linxiao@example.com', phone: '13800000000', location: '杭州',
      summary: '本人负责需求调研。\n具备 Axure 与 SQL 基础。', photo: 'data:image/png;base64,AAAA'
    },
    layout: { fontSize: 9.5, lineHeight: 1.35, marginMm: 10, spacing: 1 },
    customFields: [{ label: '语言能力', value: '英语 CET-6' }],
    skills: ['SQL', 'Axure', 'Prompt'],
    skillLines: [{ label: '工具', content: 'Axure、SQL' }],
    items: [
      {
        id: 'exp_1', type: 'experience', title: 'AI 产品实习生', org: '星澜科技', role: 'AI 产品实习生',
        start: '2023.07', end: '2024.06', dateDash: '–',
        bullets: ['[[h:需求调研]]本人负责用户调研与竞品分析，输出调研报告。', '[[bu:原型设计]]使用 Axure 完成后台配置页面原型，参与评审。'],
        tags: []
      },
      {
        id: 'proj_1', type: 'project', title: '智能客服知识库助手', org: '', role: '项目成员',
        start: '2023.09', end: '2024.03', dateDash: '–',
        bullets: ['使用 Prompt 与知识库整理客服问答，参与评测集整理。'], tags: ['AI产品']
      }
    ],
    sectionOrder: ['summary', 'experience', 'project', 'education', 'skills'],
    sectionTitles: { summary: '个人优势', experience: '工作经历', project: '项目经历', education: '教育经历', skills: '专业技能' },
    customSections: [],
    links: []
  }
}

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-route-a-')) }
function rm(dir) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }

async function startApp({ fetchImpl, settings } = {}) {
  const dir = tmpDir()
  let fetchCalls = 0
  const wrappedFetch = async (...args) => {
    fetchCalls += 1
    if (!fetchImpl) throw new Error('不应调用在线模型')
    return fetchImpl(...args)
  }
  const app = await createApp({
    dataDir: dir,
    env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', QWEN_BASE_URL: 'https://ai.example.invalid/v1' },
    fetchImpl: wrappedFetch
  })
  if (settings) app.store.saveSettings(settings)
  const content = smallContent()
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
const liveSettings = () => ({ apiKey: 'sk-test-fake', baseUrl: 'https://ai.example.invalid/v1', textModel: 'qwen-plus', visionModel: '' })
function liveJson(obj) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

test('Route A A2/A3：范围错配检测与新增意图识别（含自定义章节/点名经历/否定与润色排除）', () => {
  const content = STATE.resumes.find((r) => r.id === 'res_master').content
  const inst = '个人优势里面添加持续关注ai相关的信息'
  const item = content.items.find((it) => it.type === 'experience')
  const m = detectInstructionScopeMismatch(inst, { kind: 'item', itemId: item.id }, content)
  assert.ok(m, '单段经历下指令指向个人优势应判错配')
  assert.equal(m.targetKind, 'section')
  assert.equal(m.targetSectionId, 'summary')
  assert.equal(m.targetLabel, '个人优势')
  assert.match(m.text, /指令指向「个人优势」/)
  assert.match(m.text, /单段经历/)
  assert.equal(detectInstructionScopeMismatch(inst, { kind: 'section', sectionId: 'summary' }, content), null, '同板块不判错配')
  assert.equal(detectInstructionScopeMismatch(inst, { kind: 'resume' }, content), null, '整份不判错配')
  const other = content.items.find((it) => it.id !== item.id)
  const m2 = detectInstructionScopeMismatch(`把「${other.title}」改成更突出成果`, { kind: 'item', itemId: item.id }, content)
  assert.ok(m2 && m2.targetKind === 'item' && m2.targetItemId === other.id, '点名另一段经历应提示错配')
  const customContent = clone(content)
  customContent.customSections = [{ id: 'sec_campus', title: '校园经历', kind: 'lines', lines: ['组织活动'], items: [] }]
  const m3 = detectInstructionScopeMismatch('在校园经历里补充社团负责人工作', { kind: 'section', sectionId: 'summary' }, customContent)
  assert.ok(m3 && m3.targetSectionId === 'custom:sec_campus')

  assert.equal(detectAdditionIntent(inst), true)
  assert.equal(detectAdditionIntent('补充持续关注AI行业动态'), true)
  assert.equal(detectAdditionIntent('整体优化，不新增事实'), false, '否定式“不新增”不是新增意图')
  assert.equal(detectAdditionIntent('补充说明一下原句'), false, '纯润色补充不算新增')
  assert.equal(detectAdditionIntent('优化表达并润色'), false)
})

test('Route A A3：离线拟补充草案按板块生成；runSkillLocal/mock 返回草案不改正文', async () => {
  const content = smallContent()
  const summary = buildAdditionDraftLocal({ content, scope: { kind: 'section', sectionId: 'summary' }, instruction: '个人优势里面添加持续关注ai相关的信息' })
  assert.match(summary.additionDraft.text, /持续关注.*AI/)
  assert.equal(summary.additionDraft.targetKind, 'summary')
  assert.equal(summary.additionDraft.targetPath, 'basic.summary')
  const skills = buildAdditionDraftLocal({ content, scope: { kind: 'section', sectionId: 'skills' }, instruction: '专业技能里补充 RAG 与 Agent' })
  assert.equal(skills.additionDraft.targetKind, 'skills')
  assert.match(skills.additionDraft.text, /RAG/)
  const itemAdd = buildAdditionDraftLocal({ content, scope: { kind: 'item', itemId: 'exp_1' }, instruction: '工作经历里补充定期复盘用户反馈' })
  assert.equal(itemAdd.additionDraft.targetKind, 'itemBullets')
  assert.match(itemAdd.additionDraft.text, /定期复盘用户反馈/)

  const r = runSkillLocal({ skillId: 'S03', content, scope: { kind: 'section', sectionId: 'summary' }, instruction: '个人优势里面添加持续关注ai相关的信息', additionIntent: { active: true } })
  assert.equal(r.status, 'no_change')
  assert.equal(r.patch.ops.length, 0, '拟补充草案不得直接产生改正文的补丁')
  assert.ok(r.additionDraft && /持续关注.*AI/.test(r.additionDraft.text))
  assert.equal(isAdditionDraftSafe('持续关注 AI 产品动态', { instruction: '个人优势里面添加持续关注ai相关的信息', content }), true)
  assert.equal(isAdditionDraftSafe('效率提升 99%', { instruction: '个人优势里面添加持续关注ai相关的信息', content }), false, '模型额外编造数字的草案应拒绝')
  assert.equal(isAdditionDraftSafe('主导 AI 产品规划', { instruction: '个人优势里面添加持续关注ai相关的信息', content }), false, '模型升级主导的草案应拒绝')

  const mock = createMockBackend({ fetchDemoData: async () => clone(STATE) })
  const before = JSON.stringify(mock._internals.getData ? mock._internals.getData() : null)
  const res = await mock.api('POST', '/resumes/skill/run', {
    skillId: 'S03', scope: { kind: 'section', sectionId: 'summary' },
    resumeId: 'res_master', baseRevision: 1, content: STATE.resumes.find((r) => r.id === 'res_master').content,
    baseHash: undefined, instruction: '个人优势里面添加持续关注ai相关的信息', additionIntent: { active: true }
  }).catch((e) => e)
  // mock 需要最新 content + baseHash；用正确 hash 再试
  const hash = (await import('../../web/lib/content-hash.js')).contentHashWith((await import('../../web/lib/mock-backend.js')).normalizeProfile(STATE.resumes.find((r) => r.id === 'res_master').content), (await import('../../web/lib/mock-backend.js')).normalizeProfile)
  const mockOk = await mock.api('POST', '/resumes/skill/run', {
    skillId: 'S03', scope: { kind: 'section', sectionId: 'summary' },
    resumeId: 'res_master', baseRevision: 1, content: STATE.resumes.find((r) => r.id === 'res_master').content, baseHash: hash,
    instruction: '个人优势里面添加持续关注ai相关的信息', additionIntent: { active: true }
  })
  assert.equal(mockOk.status, 'no_change')
  assert.equal(mockOk.patch.ops.length, 0)
  assert.match(mockOk.additionDraft.text, /持续关注.*AI/)
  void before; void res
})

test('Route A A3/A4：事实门禁未放松；confirmedClaims 只放行已确认事实；Prompt 首行指令与确认事实注入', () => {
  const base = normalizeContentForSkills(smallContent())
  const mutate = (fn) => { const c = clone(base); fn(c); return normalizeContentForSkills(c) }
  const ctx = { skillId: 'S03', scope: { kind: 'resume' } }
  // 1) 未确认：新增数字/团队→主导/新增技能 全部拒绝
  let r = validateSkillResult(base, mutate((c) => { c.basic.summary += ' 效率提升 20%。' }), ctx)
  assert.ok(r.violations.some((v) => v.code === 'FACT_VIOLATION' && v.reason === 'METRIC_NEW'))
  r = validateSkillResult(base, mutate((c) => { c.items[0].bullets[1] = '[[bu:原型设计]]使用 Axure 完成后台配置页面原型，主导评审。' }), ctx)
  assert.ok(r.violations.some((v) => v.code === 'FACT_VIOLATION' && v.reason === 'TEAM_AS_PERSONAL'))
  assert.ok(r.violations.some((v) => v.quote && /主导评审/.test(v.quote)), '违规明细应带原句 quote')
  r = validateSkillResult(base, mutate((c) => { c.skills.push('RAG') }), ctx)
  assert.ok(r.violations.some((v) => v.code === 'FACT_VIOLATION' && /新增了原文不存在的技能/.test(v.message)))
  // 2) 已确认事实：仅该声明放行
  const claims = [{ verification_status: '已确认', candidate_wording: '效率提升 20%', source_fact: '用户确认', boundary: '用户主动确认' }]
  r = validateSkillResult(base, mutate((c) => { c.basic.summary += ' 效率提升 20%。' }), { ...ctx, claims })
  assert.equal(r.violations.some((v) => v.reason === 'METRIC_NEW'), false, '已确认数字不应误杀')
  r = validateSkillResult(base, mutate((c) => { c.skills.push('RAG') }), { ...ctx, claims: [{ verification_status: '已确认', candidate_wording: 'RAG' }] })
  assert.equal(r.violations.some((v) => /新增了原文不存在的技能/.test(v.message)), false, '已确认技能不应误杀')
  r = validateSkillResult(base, mutate((c) => { c.basic.summary += ' 效率提升 20%。' }), { ...ctx, claims: [{ verification_status: '待确认', candidate_wording: '效率提升 20%' }] })
  assert.equal(r.ok, false, '未确认状态的 claim 不得放行')

  const prompt = buildSkillPrompt('S03', {
    content: smallContent(), scope: { kind: 'section', sectionId: 'summary' },
    instruction: '个人优势里面添加持续关注ai相关的信息',
    claims: [{ verification_status: '已确认', candidate_wording: '持续关注 AI 领域动态' }],
    additionIntent: { active: true }
  })
  const lines = prompt.user.split('\n')
  assert.ok(lines[0].startsWith('用户明确指令'), `首行应为独立用户指令段：${lines[0]}`)
  assert.ok(lines[0].includes('个人优势里面添加持续关注ai相关的信息'))
  assert.ok(prompt.user.includes('已确认事实') && prompt.user.includes('持续关注 AI 领域动态'))
  assert.ok(/additionDraft/.test(prompt.user) && /不得直接改写正文/.test(prompt.user))
  assert.ok(prompt.system.includes('noChange') && prompt.system.includes('suggestions') && prompt.system.includes('已确认事实'))
})

test('Route A A3/A4 API：在线桩返回 additionDraft 不改正文；不安全草案回退本地；live 事实违规返回脱敏 details.violations', async () => {
  let mode = 'addition'
  let responseMode = 'safe'
  const ctx = await startApp({
    settings: liveSettings(),
    fetchImpl: async () => {
      if (mode === 'addition') {
        if (responseMode === 'unsafe') return liveJson({ additionDraft: { text: '效率提升 99%' }, suggestions: [] })
        return liveJson({ additionDraft: { text: '持续关注 AI 产品动态' }, suggestions: [{ text: '可补充具体关注方向' }] })
      }
      return liveJson({ content: { id: 'exp_1', bullets: ['[[h:需求调研]]本人负责用户调研与竞品分析，输出调研报告。', '[[bu:原型设计]]使用 Axure 完成后台配置页面原型，主导评审并推动落地。'] }, suggestions: [] })
    }
  })
  try {
    const baseBody = { skillId: 'S03', scope: { kind: 'section', sectionId: 'summary' }, resumeId: 'res_1', baseRevision: 2, instruction: '个人优势里面添加持续关注ai相关的信息', additionIntent: { active: true } }
    let r = await ctx.request('POST', '/api/resumes/skill/run', baseBody)
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.status, 'no_change')
    assert.equal(r.json.patch.ops.length, 0, '在线拟补充草案不得直接返回改正文补丁')
    assert.equal(r.json.additionDraft.text, '持续关注 AI 产品动态')
    assert.equal(r.json.source, 'live')
    assert.ok(r.json.suggestions.some((s) => /关注方向/.test(s.topic || s.text || s.message || '')))
    let state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.resumes[0].content.basic.summary, smallContent().basic.summary, '草案阶段不得写库/改正文')

    responseMode = 'unsafe'
    r = await ctx.request('POST', '/api/resumes/skill/run', baseBody)
    assert.equal(r.status, 200)
    assert.equal(r.json.patch.ops.length, 0)
    assert.equal(String(r.json.additionDraft.text).includes('99%'), false, '模型编造数字草案不得采用')
    assert.equal(r.json.source, 'local')
    assert.ok(r.json.additionDraft.text.includes('持续关注'))

    // live 事实违规：团队/参与写成个人主导 -> 422 FACT_VIOLATION + details.violations(quote/path) 脱敏
    mode = 'error'
    const beforeCalls = ctx.fetchCalls
    r = await ctx.request('POST', '/api/resumes/skill/run', { skillId: 'S03', scope: { kind: 'item', itemId: 'exp_1' }, resumeId: 'res_1', baseRevision: 2, instruction: '' })
    assert.ok(ctx.fetchCalls > beforeCalls)
    assert.equal(r.status, 422, r.text)
    assert.equal(r.json.error.code, 'FACT_VIOLATION')
    assert.ok(Array.isArray(r.json.error.details.violations) && r.json.error.details.violations.length > 0)
    const v = r.json.error.details.violations[0]
    assert.ok(v.code && v.message && typeof v.quote === 'string' && typeof v.path === 'string')
    assert.ok(r.json.error.details.violations.some((x) => x.quote && /主导评审/.test(x.quote)), '应返回命中原句片段')
    assert.equal(r.text.includes('硬性规则'), false, '错误响应不得泄露完整 prompt')
    assert.equal(r.text.includes('sk-test-fake'), false, '错误响应不得泄露 Key')
    state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.resumes[0].content.items[0].bullets[1], smallContent().items[0].bullets[1], '被拒结果不得写库')
  } finally { await ctx.close() }
})

test('Route A A1/A4 面板纯渲染：板块/经历下拉、建议显性条、新增确认卡', () => {
  const content = STATE.resumes.find((r) => r.id === 'res_master').content
  const baseVm = { open: true, scopeKind: 'section', sectionId: 'summary', itemId: '', customSectionId: null, targetLabel: '板块 · 个人优势', scopeKey: 'section:summary', recommendations: [], upcoming: [], liveAvailable: false, content }
  let html = renderAiPanelHtml(baseVm)
  assert.ok(html.includes('data-action="ai-pick-section"') && html.includes('data-testid="ai-section-select"'))
  assert.ok(html.includes('value="summary"') && html.includes('value="experience"') && html.includes('value="skills"'))
  html = renderAiPanelHtml({ ...baseVm, scopeKind: 'item', itemId: 'item_xinghe', targetLabel: '单段经历 · AI 产品经理' })
  assert.ok(html.includes('data-action="ai-pick-item"') && html.includes('data-testid="ai-item-select"'))
  assert.ok(html.includes('value="item_xinghe"') && html.includes('data-testid="ai-item-select"'))
  html = renderAiPanelHtml({ ...baseVm, suggestions: [{ text: '建议补充项目真实结果数据' }] })
  assert.ok(html.includes('data-testid="ai-suggestions-bar"') && html.includes('查看 1 条补充建议') && html.includes('建议补充项目真实结果数据'))
  html = renderAiPanelHtml({ ...baseVm, additionDraft: { text: '持续关注AI相关领域动态。', targetLabel: '个人优势' } })
  assert.ok(html.includes('data-testid="ai-addition-confirm"') && html.includes('持续关注AI相关领域动态') && html.includes('确认属实并写入草稿'))
})

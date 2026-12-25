// W2 专业简历 Skill 单元测试：目录/推荐/本地规则/校验/模型结果合并/提示词（全部脱敏虚构数据，无网络/无付费模型）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as skills from '../../packages/resume/skills.mjs'
import * as browserSkills from '../../web/lib/resume-skills.js'
import * as model from '../../packages/shared/model.mjs'
import { handlers as mockSkillHandlers } from '../../packages/ai/mock/resume-skills.mjs'

const {
  SKILLS, SKILL_IDS, SKILL_ERROR_CODES, classifyJobCategory, inferContentType, recommendSkills,
  runSkillLocal, validateSkillResult, buildSkillPrompt, applyModelResult,
  normalizeContentForSkills, normalizeScopeForSkills, plainFromFormatting, SkillError
} = skills

function baseContent(overrides = {}) {
  const c = {
    basic: {
      name: '林晓', title: 'AI产品经理', email: 'linxiao@example.com', phone: '13800010000', location: '杭州',
      summary: '本人负责需求调研。\n具备 Axure 与 SQL 基础。', photo: 'data:image/png;base64,AAAA'
    },
    layout: { fontSize: 9.5, lineHeight: 1.35, marginMm: 10, spacing: 1 },
    customFields: [{ label: '语言能力', value: '英语 CET-6' }],
    skills: ['SQL', 'Axure', 'Prompt', '需求分析'],
    skillLines: [{ label: '工具', content: 'Axure、SQL' }],
    items: [
      {
        id: 'edu_1', type: 'education', title: '信息管理与信息系统', org: '示例大学', role: '本科',
        start: '2019.09', end: '2023.06', dateDash: '–', bullets: ['主修课程：数据库原理、统计学基础。'], tags: []
      },
      {
        id: 'exp_1', type: 'experience', title: '产品实习生', org: '星澜科技', role: '产品实习生',
        start: '2023.07', end: '2024.06', dateDash: '–',
        bullets: [
          '[[h:需求调研]]本人负责用户调研与竞品分析，输出调研报告。',
          '[[bu:原型设计]]使用 Axure 完成后台配置页面原型，参与评审。',
          '协同研发与运营推进版本上线，负责验收用例整理。'
        ],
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
  return { ...c, ...overrides }
}
const JOB = {
  id: 'job_1', title: 'AI 产品经理', company: '星海智能',
  jdText: '岗位职责：负责 AI 应用产品需求分析、PRD 与原型设计，推进上线。任职要求：本科及以上学历；2 年以上产品经验；熟悉大模型、RAG、Agent、Prompt 与知识库产品；有 AI 产品评测经验优先。',
  parsed: {
    skills: ['大模型', 'RAG', 'Agent', 'Prompt', '知识库', '评测', 'PRD', '原型'],
    keywords: ['AI产品', '需求分析', '跨团队沟通'],
    requirements: ['本科及以上学历', '2 年以上产品经验', '熟悉大模型、RAG、Agent、Prompt 与知识库产品', '有 AI 产品评测经验优先']
  }
}

test('目录与必需导出：S01–S08 定义、S07 不启用、浏览器/服务端同构', () => {
  assert.deepEqual(SKILL_IDS, ['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08'])
  assert.equal(SKILLS.length, 8)
  const s07 = SKILLS.find((s) => s.id === 'S07')
  assert.equal(s07.enabled, false)
  const s02 = SKILLS.find((s) => s.id === 'S02')
  assert.equal(s02.requiresJob, true)
  for (const name of ['SKILLS', 'SKILL_IDS', 'classifyJobCategory', 'inferContentType', 'recommendSkills', 'runSkillLocal', 'validateSkillResult', 'buildSkillPrompt', 'SKILL_ERROR_CODES']) {
    assert.ok(name in skills, `missing ${name}`)
    assert.ok(name in browserSkills, `missing browser ${name}`)
  }
  assert.equal(typeof skills.default, 'object')
  assert.ok(SKILL_ERROR_CODES.FACT_VIOLATION)
  assert.ok(SKILL_ERROR_CODES.SKILL_NOT_ENABLED)
})

test('岗位分类与内容类型推断', () => {
  assert.equal(classifyJobCategory({ title: 'AI 产品经理', jdText: '大模型 RAG Agent' }), 'ai-product')
  assert.equal(classifyJobCategory({ title: 'B 端产品经理', jdText: '需求分析 原型 PRD' }), 'product')
  assert.equal(classifyJobCategory({ title: '用户运营', jdText: '社群 活动 留存' }), 'operations')
  assert.equal(classifyJobCategory({ title: '后端开发工程师', jdText: 'Java Spring MySQL Redis' }), 'engineering')
  assert.equal(classifyJobCategory({ title: '数据分析师', jdText: 'SQL 指标 看板' }), 'analytics')
  assert.equal(classifyJobCategory({ title: '初中数学教师', jdText: '教研 教案 课堂' }), 'education')
  assert.equal(classifyJobCategory({ title: '用户运营', jobCategory: 'unrelated' }), 'unrelated')
  assert.equal(classifyJobCategory({ title: '其他', jdText: '无关键词' }), 'unknown')
  assert.equal(inferContentType({ kind: 'resume' }, baseContent()), 'mixed')
  assert.equal(inferContentType({ kind: 'section', sectionId: 'summary' }, baseContent()), 'summary')
  assert.equal(inferContentType({ kind: 'item', itemId: 'proj_1' }, baseContent()), 'project')
  assert.equal(inferContentType({ kind: 'range', segments: [{ targetId: 'item:exp_1:bullets:0' }] }, baseContent()), 'experience')
  assert.equal(inferContentType({ kind: 'range', segments: [{ targetId: 'summary:0' }] }, baseContent()), 'summary')
})

test('推荐矩阵：3–4 个动作、S02 仅岗位存在时出现、S07 永不推荐、W0 示例对齐', () => {
  const content = baseContent()
  const whole = recommendSkills({ content, job: JOB, jobId: 'job_1', scope: { kind: 'resume' } })
  assert.equal(whole.recommendations[0].skillId, 'S02')
  assert.deepEqual(whole.recommendations.map((r) => r.skillId), ['S02', 'S01', 'S05', 'S06'])
  assert.equal(whole.max, 4)
  assert.equal(whole.primary, 'S02')
  assert.ok(whole.recommendations.every((r) => r.offline === true && !['S07', 'S08'].includes(r.skillId)))

  const itemNoJob = recommendSkills({ content, scope: { kind: 'item', itemId: 'exp_1' }, contentType: 'experience' })
  assert.deepEqual(itemNoJob.recommendations.map((r) => r.skillId), ['S03', 'S04', 'S05'])
  assert.ok(!itemNoJob.recommendations.some((r) => r.skillId === 'S02'))

  const skillsSec = recommendSkills({ content, job: JOB, jobId: 'job_1', scope: { kind: 'section', sectionId: 'skills' }, contentType: 'skills' })
  assert.deepEqual(skillsSec.recommendations.map((r) => r.skillId), ['S02', 'S05', 'S01'])

  const eduSec = recommendSkills({ content, scope: { kind: 'section', sectionId: 'education' }, contentType: 'education' })
  assert.deepEqual(eduSec.recommendations.map((r) => r.skillId), ['S01', 'S04', 'S05'])

  const noJob = recommendSkills({ content, scope: { kind: 'resume' } })
  assert.ok(noJob.recommendations.length >= 3 && noJob.recommendations.length <= 4)
  assert.ok(!noJob.recommendations.some((r) => r.skillId === 'S02'))

  const protectedRec = recommendSkills({ content, scope: { kind: 'range', segments: [{ targetId: 'basic.phone', start: 0, end: 5, quote: '13800' }] }, contentType: 'identity' })
  assert.ok(protectedRec.recommendations.every((r) => r.readOnly === true))
  assert.ok(!protectedRec.recommendations.some((r) => r.skillId === 'S04'))

  const r1 = recommendSkills({ content, job: JOB, jobId: 'job_1', scope: { kind: 'resume' } })
  const r2 = recommendSkills({ content, job: JOB, jobId: 'job_1', scope: { kind: 'resume' } })
  assert.deepEqual(r1.recommendations.map((r) => r.skillId), r2.recommendations.map((r) => r.skillId))
})

test('S01 本地：去填充词、保留格式/链接/身份/技能行/自定义字段、不新增数字', () => {
  const content = baseContent()
  const res = runSkillLocal({ skillId: 'S01', content, scope: { kind: 'resume' }, job: JOB, mode: 'conservative', overflow: false })
  assert.equal(res.source, 'local')
  assert.equal(res.offline, true)
  assert.ok(res.patch.ops.length >= 1)
  assert.equal(res.content.basic.summary.split('\n')[0], '负责需求调研。')
  assert.equal(res.content.basic.name, content.basic.name)
  assert.deepEqual(res.content.customFields, content.customFields)
  assert.deepEqual(res.content.skillLines, content.skillLines)
  assert.deepEqual(res.content.links, content.links)
  assert.ok(res.content.items[1].bullets.some((b) => b === '[[h:需求调研]]负责用户调研与竞品分析，输出调研报告。'))
  assert.ok(Array.isArray(res.suggestions))
  assert.equal(res.patch.source, 'local')
  assert.equal(res.patch.offline, true)
  assert.ok(res.patch.patchId)
  assert.equal(res.preview.hasRealChange, true)
  assert.ok(res.preview.diff.every((d) => d.reason))
})

test('S01 已整洁内容：无实际改动返回 no_change + 一行方向，不造版本/不造风险', () => {
  const content = baseContent({
    basic: { ...baseContent().basic, summary: '负责需求调研。' },
    items: baseContent().items.map((it) => ({ ...it, bullets: it.bullets.map((b) => b.replace('本人', '')) }))
  })
  const res = runSkillLocal({ skillId: 'S01', content, scope: { kind: 'resume' }, job: null, overflow: false })
  assert.equal(res.status, 'no_change')
  assert.equal(res.patch.ops.length, 0)
  assert.equal(res.preview.hasRealChange, false)
  assert.ok(res.preview.oneLineHint && res.preview.oneLineHint.length > 4)
  assert.equal(res.warnings.filter((w) => w.severity === 'blocking').length, 0)
})

test('S02 本地：必须有岗位；逐条匹配/硬门槛/缺口分级；不输出百分比、不写 JD 为经历', () => {
  const content = baseContent()
  assert.throws(() => runSkillLocal({ skillId: 'S02', content, scope: { kind: 'resume' } }), (e) => e instanceof SkillError && e.code === 'JOB_REQUIRED')
  const res = runSkillLocal({ skillId: 'S02', content, scope: { kind: 'resume' }, job: JOB })
  assert.ok(res.matchMatrix)
  assert.equal(res.matchMatrix.matchEngine, 'local_keyword')
  assert.ok(res.matchMatrix.requirements.length >= 3)
  assert.ok(res.matchMatrix.hardGates.length >= 1)
  assert.ok(['建议投递', '补充材料后投递', '谨慎投递', '暂不建议投递'].includes(res.matchMatrix.decision))
  assert.ok(res.matchMatrix.priorityGaps.length <= 5)
  assert.equal(typeof res.matchMatrix.counts.matched, 'number')
  assert.ok(!/score|percent|%/.test(JSON.stringify(res.matchMatrix)))
  const text = JSON.stringify(res.content)
  assert.ok(!text.includes('RAG'))
  assert.ok(!text.includes('Agent'))
  assert.deepEqual(res.content.links, content.links)
  assert.ok(res.suggestions.some((s) => s.type === 'gap'))
})

test('S03 本地：经历重构保持事实/数字/贡献/链接，只给结构建议', () => {
  const content = baseContent()
  const res = runSkillLocal({ skillId: 'S03', content, scope: { kind: 'item', itemId: 'exp_1' }, job: JOB })
  assert.equal(res.content.items[1].bullets.length, content.items[1].bullets.length)
  assert.deepEqual(res.content.links, content.links)
  assert.equal(res.content.items[1].org, content.items[1].org)
  assert.ok(res.content.items[1].bullets.join('\n').includes('30') === false)
  assert.ok(res.suggestions.length >= 1)
  const proj = runSkillLocal({ skillId: 'S03', content, scope: { kind: 'item', itemId: 'proj_1' }, job: JOB })
  assert.ok(proj.content.items[2].bullets.join('\n').includes('30'))
  assert.ok(proj.suggestions.some((s) => s.type === 'missing_fact'))
})

test('S04 本地选区：重复文本消歧、格式标记保留、范围外不变、锁定拒绝', () => {
  const dup = baseContent({
    items: [
      { ...baseContent().items[1], id: 'dup_1', org: '示例科技', bullets: ['[[h:需求调研]]本人负责需求调研，[[bu:效率提升20%]]。'] },
      { ...baseContent().items[1], id: 'dup_2', org: '另一示例科技', bullets: ['[[h:需求调研]]本人负责需求调研，[[bu:效率提升20%]]。'] }
    ]
  })
  const line = dup.items[1].bullets[0]
  const plain = plainFromFormatting(line)
  const start = plain.indexOf('本人')
  const scope = { kind: 'range', segments: [{ targetId: 'item:dup_2:bullets:0', start, end: start + 2, quote: '本人', prefix: '', suffix: '', occurrence: 0 }] }
  const res = runSkillLocal({ skillId: 'S04', content: dup, scope })
  assert.equal(res.status, 'ok')
  assert.equal(res.content.items[1].bullets[0], '[[h:需求调研]]负责需求调研，[[bu:效率提升20%]]。')
  assert.equal(res.content.items[0].bullets[0], dup.items[0].bullets[0])
  assert.equal(res.preview.diff.length, 1)
  assert.equal(res.preview.diff[0].kind, 'rewrite')
  assert.equal(res.content.links.length, dup.links.length)

  const lock = { id: 'lock_1', kind: 'range', anchor: { kind: 'range', segments: scope.segments }, origin: 'explicit' }
  assert.throws(() => runSkillLocal({ skillId: 'S04', content: dup, scope, locks: [lock] }), (e) => e instanceof SkillError && e.code === 'LOCKED_CONTENT')

  const protectedScope = { kind: 'range', segments: [{ targetId: 'basic.phone', start: 0, end: 5, quote: '13800', occurrence: 0 }] }
  assert.throws(() => runSkillLocal({ skillId: 'S04', content: dup, scope: protectedScope }), (e) => e instanceof SkillError && e.code === 'PROTECTED_FIELD')
})

test('S04 已清晰选区：no_change 一行方向', () => {
  const content = baseContent()
  const line = content.items[1].bullets[0]
  const plain = plainFromFormatting(line)
  const start = plain.indexOf('用户调研')
  const scope = { kind: 'range', segments: [{ targetId: 'item:exp_1:bullets:0', start, end: start + 4, quote: '用户调研', occurrence: 0 }] }
  const res = runSkillLocal({ skillId: 'S04', content, scope })
  assert.equal(res.status, 'no_change')
  assert.equal(res.patch.ops.length, 0)
  assert.ok(res.preview.oneLineHint)
})

test('S05 事实保护审计：时间冲突/测算写实现/强主张/占位符/JD 污染；只读不改内容', () => {
  const content = baseContent({
    basic: { ...baseContent().basic, summary: '熟悉 RAG 与 Agent 编排。' },
    items: [
      { ...baseContent().items[0], start: '2024.09', end: '2023.06' },
      { ...baseContent().items[1], bullets: ['完成成本测算，实现履约成本降低 8%。', '主导用户增长项目，独立负责全部结果。'] },
      { ...baseContent().items[2], bullets: ['[待补：量化成果]'] }
    ]
  })
  const res = runSkillLocal({ skillId: 'S05', content, scope: { kind: 'resume' }, job: JOB, exportContext: true })
  assert.equal(res.status, 'ok')
  assert.equal(res.preview.hasRealChange, false)
  assert.deepEqual(res.content, normalizeContentForSkills(content))
  const codes = res.audit.findings.map((f) => f.code)
  assert.ok(codes.includes('TIME_CONFLICT'))
  assert.ok(codes.includes('ESTIMATE_AS_ACTUAL'))
  assert.ok(codes.includes('STRONG_CLAIM_UNVERIFIED'))
  assert.ok(codes.includes('PLACEHOLDER_IN_FINAL'))
  assert.ok(codes.includes('JD_AS_EXPERIENCE'))
  assert.ok(res.audit.findings.every((f) => f.message && f.fix))
  const clean = runSkillLocal({ skillId: 'S05', content: baseContent(), scope: { kind: 'resume' }, job: null })
  assert.equal(clean.audit.ok, true)
  assert.equal(clean.audit.findings.length, 0)
  assert.equal(clean.audit.summary, '未发现事实风险')
})

test('S06 本地压缩：仅显式 S06 改版式、保留链接/锁定/身份/项目上下文，allowRemove 可精简', () => {
  const content = baseContent({
    basic: { ...baseContent().basic, summary: '第一行。\n第二行。\n第三行。' },
    items: [
      ...baseContent().items,
      { id: 'proj_2', type: 'project', title: '旧项目', org: '', role: '成员', start: '2019.01', end: '2019.06', bullets: ['负责页面文案整理。', '参与需求讨论。', '协助测试。', '整理项目文档。'], tags: [] }
    ]
  })
  const lock = { id: 'lock_1', kind: 'item', anchor: { kind: 'item', itemId: 'exp_1' }, origin: 'explicit' }
  const res = runSkillLocal({ skillId: 'S06', content, scope: { kind: 'resume' }, job: JOB, overflow: true, allowRemove: true, locks: [lock] })
  assert.equal(res.status, 'ok')
  assert.ok(res.content.layout.spacing < content.layout.spacing)
  assert.equal(res.content.basic.summary.split('\n').length, 2)
  assert.deepEqual(res.content.links, content.links)
  assert.deepEqual(res.content.items[1], content.items[1]) // 锁定条目不变
  assert.equal(res.content.items[0].org, content.items[0].org)
  const oldProj = res.content.items.find((it) => it.id === 'proj_2')
  assert.ok(oldProj.bullets.length <= 3 && oldProj.bullets.length >= 1)
  assert.ok(!JSON.stringify(res.content).includes('显著提升'))
  const noOverflow = runSkillLocal({ skillId: 'S06', content, scope: { kind: 'resume' }, overflow: false })
  assert.equal(noOverflow.status, 'no_change')
  assert.equal(noOverflow.content.layout.spacing, content.layout.spacing)
  const allLocked = { itemIds: content.items.map((it) => it.id) }
  const still = runSkillLocal({ skillId: 'S06', content, scope: { kind: 'resume' }, overflow: true, locks: { itemIds: allLocked.itemIds } })
  assert.ok(still.warnings.some((w) => w.code === 'OVERFLOW_REMAINS' || w.code === 'PAGE_OVERFLOW'))
})

test('校验器：事实/数字/贡献/结果性质/技能等级/学历/JD/格式/保护/范围/锁定拦截', () => {
  const before = normalizeContentForSkills(baseContent())
  const mutate = (fn) => { const c = JSON.parse(JSON.stringify(before)); fn(c); return c }
  const codes = (after, ctx = {}) => validateSkillResult(before, after, { skillId: 'S01', scope: { kind: 'resume' }, ...ctx })
  // 新增数字
  let r = codes(mutate((c) => { c.items[1].bullets[0] = '[[h:需求调研]]负责用户调研，覆盖 200 名用户。' }))
  assert.equal(r.ok, false)
  assert.ok(r.violations.some((v) => v.code === 'FACT_VIOLATION' && v.reason === 'METRIC_NEW'))
  // 贡献升级
  r = codes(mutate((c) => { c.items[1].bullets[1] = '[[bu:原型设计]]主导后台配置页面原型，参与评审。' }))
  assert.ok(r.violations.some((v) => v.code === 'FACT_VIOLATION' && v.reason === 'ROLE_INFLATION'))
  // 团队写个人
  r = codes(mutate((c) => { c.items[1].bullets[2] = '主导研发与运营推进版本上线，负责验收用例整理。' }))
  assert.ok(r.violations.some((v) => v.reason === 'TEAM_AS_PERSONAL' || v.reason === 'ROLE_INFLATION'))
  // 技能等级升级
  r = codes(mutate((c) => { c.basic.summary = '精通 SQL 与 Axure。' }))
  assert.ok(r.violations.some((v) => v.reason === 'ROLE_INFLATION' || v.reason === 'METRIC_NEW' || v.code === 'FACT_VIOLATION'))
  // 新增技能
  r = codes(mutate((c) => { c.skills.push('RAG') }))
  assert.ok(r.violations.some((v) => v.code === 'FACT_VIOLATION'))
  // 新增学历/证书
  r = codes(mutate((c) => { c.items[1].bullets[0] = '[[h:需求调研]]负责用户调研，持有 PMP 证书。' }))
  assert.ok(r.violations.some((v) => v.reason === 'DEGREE_OR_CERT_NEW'))
  // 结构保护
  r = codes(mutate((c) => { c.basic.name = '别人' }))
  assert.ok(r.violations.some((v) => v.code === 'PROTECTED_FIELD'))
  // 链接
  r = codes(mutate((c) => { c.links[0].url = 'https://github.com/demo/other' }))
  assert.ok(r.violations.some((v) => v.code === 'PROTECTED_FIELD'))
  // 格式角色丢失
  r = codes(mutate((c) => { c.items[1].bullets[0] = '负责用户调研与竞品分析，输出调研报告。' }))
  assert.ok(r.violations.some((v) => v.code === 'FORMAT_LOST'))
  // 占位符
  r = codes(mutate((c) => { c.basic.summary += '\n[待补：量化成果]' }))
  assert.ok(r.violations.some((v) => v.reason === 'PLACEHOLDER_IN_FINAL'))
  // 非 S06 改 layout
  r = codes(mutate((c) => { c.layout.fontSize = 9 }))
  assert.ok(r.violations.some((v) => v.code === 'PROTECTED_FIELD'))
  // S06 允许改 layout
  r = validateSkillResult(before, mutate((c) => { c.layout.fontSize = 9 }), { skillId: 'S06', scope: { kind: 'resume' } })
  assert.ok(!r.violations.some((v) => v.code === 'PROTECTED_FIELD'))
  // 范围外
  r = validateSkillResult(before, mutate((c) => { c.items[1].bullets[0] = '[[h:需求调研]]负责用户调研。' }), { skillId: 'S01', scope: { kind: 'section', sectionId: 'summary' } })
  assert.ok(r.violations.some((v) => v.code === 'OUT_OF_SCOPE'))
  // 锁定
  const lock = { id: 'lock_1', kind: 'item', anchor: { kind: 'item', itemId: 'exp_1' }, origin: 'explicit' }
  r = validateSkillResult(before, mutate((c) => { c.items[1].bullets[0] = '[[h:需求调研]]负责用户调研。' }), { skillId: 'S01', scope: { kind: 'resume' }, locks: [lock] })
  assert.ok(r.violations.some((v) => v.code === 'LOCKED_CONTENT'))
  // JD 污染
  r = validateSkillResult(before, mutate((c) => { c.items[1].bullets[0] = '[[h:需求调研]]负责用户调研，熟悉 RAG 与 Agent。' }), { skillId: 'S01', scope: { kind: 'resume' }, job: JOB })
  assert.ok(r.violations.some((v) => v.reason === 'JD_AS_EXPERIENCE'))
  // 干净无改动
  r = codes(mutate(() => {}))
  assert.equal(r.ok, true)
  assert.equal(r.violations.length, 0)
})

test('模型结果合并：resume/section/item/range；结构保护字段被改拒绝；提示词只含当前范围', () => {
  const content = normalizeContentForSkills(baseContent())
  const sectionScope = normalizeScopeForSkills({ kind: 'section', sectionId: 'summary' }, content)
  const merged = applyModelResult(content, sectionScope, { content: { summary: '负责需求调研。' } })
  assert.equal(merged.basic.summary, '负责需求调研。')
  assert.equal(merged.items.length, content.items.length)

  const itemScope = normalizeScopeForSkills({ kind: 'item', itemId: 'exp_1' }, content)
  const itemMerged = applyModelResult(content, itemScope, { content: { id: 'exp_1', bullets: ['负责用户调研。'] } })
  assert.deepEqual(itemMerged.items[1].bullets, ['负责用户调研。'])
  assert.equal(itemMerged.items[1].title, content.items[1].title)
  assert.throws(() => applyModelResult(content, itemScope, { content: { id: 'exp_1', title: '篡改职位', bullets: ['x'] } }), (e) => e instanceof SkillError && e.code === 'PROTECTED_FIELD')

  const line = content.items[1].bullets[0]
  const plain = plainFromFormatting(line)
  const start = plain.indexOf('本人')
  const rangeScope = normalizeScopeForSkills({ kind: 'range', segments: [{ targetId: 'item:exp_1:bullets:0', start, end: start + 2, quote: '本人', occurrence: 0 }] }, content)
  const rangeMerged = applyModelResult(content, rangeScope, { replacement: '' })
  assert.equal(rangeMerged.items[1].bullets[0], '[[h:需求调研]]负责用户调研与竞品分析，输出调研报告。')
  assert.equal(rangeMerged.items[1].bullets[1], content.items[1].bullets[1])

  const prompt = buildSkillPrompt('S01', { content, scope: { kind: 'section', sectionId: 'summary' }, job: JOB, mode: 'conservative' })
  assert.ok(prompt.system.includes('严禁编造'))
  assert.ok(prompt.user.includes('本人负责需求调研'))
  assert.ok(!prompt.user.includes('星澜科技'), '非 resume 范围不应把其他条目内容发给模型')
  assert.ok(!prompt.user.includes('data:image'), '不得发送头像')
  const p4 = buildSkillPrompt('S04', { content, scope: { kind: 'range', segments: [{ targetId: 'item:exp_1:bullets:0', start: 0, end: 2, quote: '负责', occurrence: 0 }] } })
  assert.ok(p4.user.includes('replacement'))
})

test('mock handler：resume.skill.S01–S06 注册并返回模型形状', () => {
  for (const id of ['S01', 'S02', 'S03', 'S04', 'S05', 'S06']) {
    assert.equal(typeof mockSkillHandlers[`resume.skill.${id}`], 'function')
  }
  const content = baseContent()
  const out = mockSkillHandlers['resume.skill.S01']({ content, scope: { kind: 'resume' } })
  assert.ok(out.content && Array.isArray(out.changes))
  const s02 = mockSkillHandlers['resume.skill.S02']({ content, scope: { kind: 'resume' }, job: JOB })
  assert.ok(s02.matchMatrix && s02.matchMatrix.requirements.length)
  assert.equal(model.contentHash(out.content), skills.contentHashForSkills(out.content))
})

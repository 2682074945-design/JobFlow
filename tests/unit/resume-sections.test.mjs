// 动态章节（顺序/标题/自定义章节）模型、前后端解析镜像一致、Mock 与 AI 保留回归
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  emptyProfile,
  normalizeProfile,
  validateImportData,
  DEFAULT_SECTION_ORDER,
  DEFAULT_SECTION_TITLES,
  normalizeSectionOrder,
  normalizeSectionTitles,
  normalizeCustomSections
} from '../../packages/shared/model.mjs'
import { parseResumeLocal } from '../../packages/resume/local-parser.mjs'
import { parseResumeLocal as parseResumeLocalWeb } from '../../web/lib/resume-local-parser.js'
import { createMockBackend } from '../../web/lib/mock-backend.js'
import { tailorResume, toResumeContent } from '../../packages/jobs/tailor.mjs'
import { restoreMediaFields } from '../../packages/resume/rules.mjs'
import { mockRespond } from '../../packages/ai/mock/index.mjs'

test('model：默认章节顺序/标题/自定义章节规范化与校验', () => {
  const p = emptyProfile()
  assert.deepEqual(p.sectionOrder, DEFAULT_SECTION_ORDER)
  assert.deepEqual(p.sectionTitles, DEFAULT_SECTION_TITLES)
  assert.deepEqual(p.customSections, [])
  assert.deepEqual(p.skillLines, [])
  const normalized = normalizeProfile({
    basic: { name: '林知夏' },
    sectionOrder: ['custom_x', 'education', 'summary', 'bogus', 'education'],
    sectionTitles: { summary: '优势亮点', education: '', skills: '技能清单' },
    skillLines: [
      { label: ' 数据分析 ', content: ' Excel、SQL ' },
      { label: '数据分析', content: 'Excel、SQL' },
      { label: '产品与协作', content: 'Figma、Jira' },
      '工具：Git、Docker'
    ],
    customSections: [
      {
        id: 'custom_x',
        title: '校园经历',
        kind: 'entries',
        items: [
          { title: '学生会部长', org: '示例大学', role: '学生会部长', start: '2023.09', end: '2024.06', bullets: ['组织校园活动', '  '] }
        ]
      },
      { title: '获奖经历', kind: 'lines', lines: ['校级一等奖学金'] },
      { title: '  ', kind: 'lines', lines: [''] }
    ]
  })
  assert.deepEqual(normalized.customSections.map((s) => s.title), ['校园经历', '获奖经历'])
  assert.equal(normalized.customSections[0].kind, 'entries')
  assert.deepEqual(normalized.customSections[0].items[0].bullets, ['组织校园活动'])
  assert.equal(normalized.customSections[0].id, 'custom_x')
  assert.match(normalized.customSections[1].id, /^sec_/)
  assert.equal(normalized.sectionTitles.summary, '优势亮点')
  assert.equal(normalized.sectionTitles.education, DEFAULT_SECTION_TITLES.education)
  assert.equal(normalized.sectionTitles.skills, '技能清单')
  assert.deepEqual(normalized.skillLines, [
    { label: '数据分析', content: 'Excel、SQL' },
    { label: '产品与协作', content: 'Figma、Jira' },
    { label: '工具', content: 'Git、Docker' }
  ])
  assert.ok(normalized.sectionOrder.includes(normalized.customSections[0].id))
  assert.ok(normalized.sectionOrder.includes('experience') && normalized.sectionOrder.includes('skills'))
  assert.equal(new Set(normalized.sectionOrder).size, normalized.sectionOrder.length)
  assert.equal(normalized.sectionOrder.filter((id) => id === 'education').length, 1)
  assert.ok(normalized.sectionOrder.indexOf('education') < normalized.sectionOrder.indexOf('summary'), '原顺序优先保留')

  const safeOrder = normalizeSectionOrder(['summary', 'ghost', 'summary'], normalized.customSections)
  assert.equal(new Set(safeOrder).size, safeOrder.length)
  assert.equal(safeOrder[0], 'summary')
  assert.ok(safeOrder.includes('ghost') === false)
  const titles = normalizeSectionTitles({ education: '教育背景' }, normalized.customSections)
  assert.equal(titles.education, '教育背景')

  const limited = normalizeCustomSections(Array.from({ length: 40 }, (_, i) => ({ id: `sec_${i}`, title: `章节${i}`, kind: 'lines', lines: ['内容'] })))
  assert.equal(limited.length, 30)

  assert.doesNotThrow(() => validateImportData({ schemaVersion: 2, profile: normalized }))
})

test('前后端本地解析器镜像输出一致（含自定义章节/格式/警告）', () => {
  const text = [
    '林知夏',
    '求职意向：AI 产品实习生',
    '个人简介：工作经历',
    '电话：13900000000 linzhixia@example.com',
    '具备扎实的数据分析能力，能推动指标落地。',
    '个人优势',
    '工作经历',
    '项目经历',
    '教育经历',
    '专业技能'
  ].join('\n')
  const a = parseResumeLocal({ text })
  const b = parseResumeLocalWeb({ text })
  assert.deepEqual(a, b)
  assert.ok(a.warnings.length >= 3)
  const richText = [
    '林知夏',
    '求职意向：AI 产品实习生',
    '电话：138-0000-0000',
    '邮箱：linzhixia@example.com',
    '校园经历',
    '2023.09 - 2024.06 | 示例大学 | 学生会部长',
    '- 组织 3 场校园活动',
    '获奖经历',
    '校级一等奖学金；优秀学生干部。',
    '工作经历',
    '示例科技有限公司 | 产品实习生 | 2024.01-2024.06',
    '- [[b:负责需求调研]]与原型设计',
    '专业技能',
    '平台与技术：Java、Spring Boot、MySQL',
    '工具与协作：Git、Docker'
  ].join('\n')
  const c = parseResumeLocal({ text: richText })
  const d = parseResumeLocalWeb({ text: richText })
  assert.deepEqual(c, d)
  assert.equal(c.profile.customSections.length, 2)
  assert.equal(c.profile.items.length, 1)
  assert.ok(c.profile.items[0].bullets[0].includes('[[b:'))
  assert.deepEqual(c.profile.skillLines, [
    { label: '平台与技术', content: 'Java、Spring Boot、MySQL' },
    { label: '工具与协作', content: 'Git、Docker' }
  ])
  assert.deepEqual(c.profile.skills, ['Java', 'Spring Boot', 'MySQL', 'Git', 'Docker'])
})

test('演示模式 mock-backend：动态章节结构解析、保存、优化与岗位定制均保留', async () => {
  const backend = createMockBackend()
  await backend.init()
  const text = [
    '个人情况',
    '姓名：林知夏',
    '性别：女',
    '求职意向：AI 产品实习生',
    '电话：13800000000',
    '邮箱：linzhixia@example.com',
    '个人优势',
    '- 具备数据分析能力',
    '校园经历',
    '2023.09 - 2024.06 | 示例大学 | 学生会部长',
    '- 组织校园活动',
    '获奖经历',
    '校级一等奖学金。',
    '工作经历',
    '示例科技有限公司 | 产品实习生 | 2024.01-2024.06',
    '- 负责需求调研',
    '专业技能',
    '平台与技术：Java、Spring Boot、MySQL',
    '工具与协作：Git、Docker'
  ].join('\n')
  const structured = await backend.api('POST', '/resumes/structure', { text })
  const p = structured.profile
  assert.deepEqual(p.customSections.map((s) => s.title), ['校园经历', '获奖经历'])
  const order = p.sectionOrder
  assert.ok(order.indexOf('summary') < order.indexOf(p.customSections[0].id))
  assert.ok(order.indexOf(p.customSections[0].id) < order.indexOf(p.customSections[1].id))
  assert.ok(order.indexOf(p.customSections[1].id) < order.indexOf('experience'))
  assert.ok(order.indexOf('experience') < order.indexOf('skills'))
  assert.equal(p.customSections[0].items[0].org, '示例大学')
  assert.equal(p.sectionTitles.summary, '个人优势')
  assert.deepEqual(p.skillLines, [
    { label: '平台与技术', content: 'Java、Spring Boot、MySQL' },
    { label: '工具与协作', content: 'Git、Docker' }
  ])
  const saved = await backend.api('PUT', '/profile', { profile: p })
  assert.deepEqual(saved.profile.customSections, p.customSections)
  assert.deepEqual(saved.profile.sectionOrder, p.sectionOrder)
  assert.deepEqual(saved.profile.skillLines, p.skillLines)
  const created = await backend.api('POST', '/resumes', { name: '主简历', kind: 'master', content: saved.profile })
  assert.deepEqual(created.resume.content.customSections, p.customSections)
  const optimized = await backend.api('POST', '/resumes/optimize', { profile: saved.profile, mode: 'conservative' })
  assert.deepEqual(optimized.content.customSections, p.customSections)
  assert.deepEqual(optimized.content.sectionOrder, p.sectionOrder)
  assert.deepEqual(optimized.content.skillLines, p.skillLines)
  const mockAI = mockRespond('resume.tailor', {
    profile: saved.profile,
    job: { title: 'AI 产品实习生', company: '示例公司', jdText: '需要数据分析与用户研究能力' },
    mode: 'conservative'
  })
  assert.deepEqual(mockAI.content.customSections, p.customSections)
  assert.deepEqual(mockAI.content.sectionOrder, p.sectionOrder)
  assert.deepEqual(mockAI.content.skillLines, p.skillLines)
  const jobResp = await backend.api('POST', '/jobs', {
    title: 'AI 产品实习生',
    company: '示例公司',
    jdText: '需要数据分析与用户研究能力'
  })
  const tailored = await backend.api('POST', `/jobs/${jobResp.job.id}/tailor`, { resumeId: created.resume.id, mode: 'conservative' })
  assert.deepEqual(tailored.resume.content.customSections, p.customSections)
  assert.deepEqual(tailored.resume.content.sectionOrder, p.sectionOrder)
  assert.deepEqual(tailored.resume.content.skillLines, p.skillLines)
})

test('AI 定制（失败回退与模型返回）保留动态章节顺序/标题/自定义章节；toResumeContent 同步', async () => {
  const profile = normalizeProfile({
    basic: { name: '林知夏', title: 'AI 产品实习生', summary: '具备数据分析能力' },
    skills: ['SQL', '数据分析'],
    skillLines: [
      { label: '数据分析', content: 'SQL、Python' },
      { label: '产品与协作', content: 'Figma、Jira' }
    ],
    items: [{ id: 'i1', type: 'experience', title: '示例科技', org: '示例科技', role: '产品实习生', start: '2024.01', end: '2024.06', bullets: ['负责需求调研'] }],
    customSections: [
      { id: 'campus', title: '校园经历', kind: 'entries', items: [{ id: 'c1', title: '学生会部长', org: '示例大学', role: '学生会部长', start: '2023.09', end: '2024.06', bullets: ['组织校园活动'] }] },
      { id: 'awards', title: '获奖经历', kind: 'lines', lines: ['校级一等奖学金'] }
    ],
    sectionOrder: ['summary', 'experience', 'campus', 'awards', 'skills'],
    sectionTitles: { experience: '实习经历' }
  })
  const base = toResumeContent(profile)
  assert.equal(base.customSections.length, 2)
  assert.deepEqual(base.sectionOrder, profile.sectionOrder)
  assert.equal(base.sectionTitles.experience, '实习经历')
  assert.equal(base.skillLines.length, 2)

  const job = { title: 'AI 产品实习生', company: '示例公司', jdText: '需要 SQL 数据分析 用户研究' }
  const fallback = await tailorResume({ ai: { chat: async () => { throw new Error('offline') } }, profile, job, mode: 'conservative' })
  assert.deepEqual(fallback.content.customSections, profile.customSections)
  assert.deepEqual(fallback.content.sectionOrder, profile.sectionOrder)
  assert.equal(fallback.content.sectionTitles.experience, '实习经历')
  assert.deepEqual(fallback.content.skillLines, profile.skillLines)

  // 模拟模型只返回普通字段，动态章节仍由源资料恢复
  const live = await tailorResume({
    ai: {
      chat: async () => ({
        name: '示例科技-定制版',
        content: {
          basic: { ...profile.basic, summary: '定制摘要' },
          skills: profile.skills,
          items: profile.items.map((it) => ({ ...it, bullets: ['定制要点'] }))
        },
        changes: []
      })
    },
    profile,
    job,
    mode: 'aggressive'
  })
  assert.deepEqual(live.content.customSections, profile.customSections)
  assert.deepEqual(live.content.sectionOrder, profile.sectionOrder)
  assert.equal(live.content.sectionTitles.experience, '实习经历')
  assert.deepEqual(live.content.skillLines, profile.skillLines)

  const restored = restoreMediaFields({ basic: { name: '林知夏' }, skills: [], items: [] }, profile)
  assert.deepEqual(restored.customSections, profile.customSections)
  assert.deepEqual(restored.sectionOrder, profile.sectionOrder)
  assert.equal(restored.sectionTitles.experience, '实习经历')
  assert.deepEqual(restored.skillLines, profile.skillLines)
  assert.deepEqual(mockRespond('resume.structure', { text: '姓名：林知夏\n个人优势\n- 具备数据分析能力\n校园经历\n2023.09 - 2024.06 | 示例大学 | 学生会部长\n- 组织校园活动\n工作经历\n示例科技 | 产品实习生 | 2024.01-2024.06\n- 负责需求调研' }).profile.customSections.map((s) => s.title), ['校园经历'])
})

// W6 分页检测、链接紧凑与 S06 本地排版压缩（无 DOM 估算 + 注入 measure 函数）
import test from 'node:test'
import assert from 'node:assert/strict'
import * as pagination from '../../web/lib/resume-pagination.js'
import * as webLayout from '../../web/lib/resume-layout.js'
import * as nodeLayout from '../../packages/resume/layout.mjs'

function smallContent() {
  return {
    basic: { name: '示例用户', title: 'AI 产品经理', summary: '具备需求分析与用户研究能力，推动需求落地。' },
    layout: { fontSize: 10, lineHeight: 1.35, marginMm: 10, spacing: 1 },
    skills: ['需求分析', 'SQL', 'Python'],
    items: [
      { id: 'i1', type: 'experience', title: '示例科技', org: '示例科技', role: '产品实习生', start: '2023.01', end: '2023.06', bullets: ['负责需求调研与原型设计，推动功能上线。'] },
      { id: 'p1', type: 'project', title: '示例项目', org: '个人项目', role: '负责人', start: '2023.09', end: '2023.12', bullets: ['设计 6 类面试题型，邀请 15 位同学试用。'] },
    ],
    links: [
      { id: 'l1', type: 'github', label: 'GitHub', url: 'https://github.com/example/demo', itemId: 'p1' },
      { id: 'l2', type: 'demo', label: '在线演示', url: 'https://demo.example.com/demo', itemId: 'p1' },
    ],
  }
}

function longContent(multiplier = 1) {
  const summaryLines = Array.from({ length: 24 * multiplier }, (_, i) => `具备扎实的数据分析与用户研究能力，推动需求落地并复盘效果，第 ${i + 1} 行内容用于分页测试。`)
  const items = Array.from({ length: 8 * multiplier }, (_, i) => ({
    id: `it_${i + 1}`,
    type: i % 2 === 0 ? 'experience' : 'project',
    title: `示例项目 ${i + 1}`,
    org: '示例公司',
    role: '产品经理',
    start: '2020.01',
    end: '2024.01',
    bullets: [
      '负责需求调研与原型设计，推动功能上线并复盘数据指标，形成可复用流程。',
      '整理竞品资料与用户反馈，输出分析周报并推动迭代落地，覆盖 3 个业务场景。',
      '协同研发与设计完成版本交付，跟踪上线效果并沉淀评测规则，提升协作效率。',
      '建立指标看板与复盘机制，持续优化用户体验与转化路径，支持团队决策。',
    ],
  }))
  return {
    basic: { name: '示例用户', title: 'AI 产品经理', summary: summaryLines.join('\n') },
    layout: { fontSize: 10, lineHeight: 1.35, marginMm: 10, spacing: 1 },
    skills: ['需求分析', '用户研究', 'Prompt 工程', '数据分析', 'SQL'],
    items,
    links: [
      { id: 'l1', type: 'github', label: 'GitHub', url: 'https://github.com/example/long-demo', itemId: items[1].id },
      { id: 'l2', type: 'demo', label: '在线演示', url: 'https://demo.example.com/long-demo', itemId: items[1].id },
      { id: 'l3', type: 'portfolio', label: '作品集', url: 'https://portfolio.example.com/u', itemId: items[1].id },
      { id: 'l4', type: 'custom', label: '案例复盘', url: 'https://docs.example.com/case', itemId: items[1].id },
    ],
  }
}

test('布局助手：tightenLayoutOnce 顺序为 间距→行距→页边距→字号，且不低于 LAYOUT_LIMITS', () => {
  const start = { fontSize: 10, lineHeight: 1.35, marginMm: 10, spacing: 1 }
  const seen = []
  let layout = start
  for (let i = 0; i < 100; i += 1) {
    const step = webLayout.tightenLayoutOnce(layout)
    if (!step.changed) break
    seen.push(step.key)
    assert.ok(step.to >= webLayout.LAYOUT_LIMITS[step.key].min - 1e-9)
    assert.ok(step.to <= step.from)
    layout = step.layout
  }
  const firstIndexOf = (key) => seen.indexOf(key)
  assert.ok(firstIndexOf('spacing') !== -1 && firstIndexOf('lineHeight') !== -1 && firstIndexOf('marginMm') !== -1 && firstIndexOf('fontSize') !== -1)
  assert.ok(firstIndexOf('spacing') < firstIndexOf('lineHeight'))
  assert.ok(firstIndexOf('lineHeight') < firstIndexOf('marginMm'))
  assert.ok(firstIndexOf('marginMm') < firstIndexOf('fontSize'))
  assert.deepEqual(layout, webLayout.minReadableLayout())
  assert.equal(webLayout.tightenLayoutOnce(layout).changed, false)

  assert.equal(webLayout.A4_HEIGHT_PX > 1100 && webLayout.A4_HEIGHT_PX < 1130, true)
  assert.equal(webLayout.A4_WIDTH_PX > 780 && webLayout.A4_WIDTH_PX < 800, true)

  // Node 镜像与浏览器模块行为一致
  assert.deepEqual(nodeLayout.minReadableLayout(), webLayout.minReadableLayout())
  assert.deepEqual(nodeLayout.tightenLayoutOnce(start), webLayout.tightenLayoutOnce(start))
  const content = smallContent()
  assert.equal(nodeLayout.estimateResumeHeightPx(content, start), webLayout.estimateResumeHeightPx(content, start))
})

test('estimateContentHeightPx：正文 + 链接行；布局越紧高度越低，链接越紧凑高度越低', () => {
  const content = longContent()
  const layout = { fontSize: 10, lineHeight: 1.35, marginMm: 10, spacing: 1 }
  const full = pagination.estimateContentHeightPx(content, layout, { linkMode: 'full' })
  const compact = pagination.estimateContentHeightPx(content, layout, { linkMode: 'compact' })
  const labels = pagination.estimateContentHeightPx(content, layout, { linkMode: 'labels-only' })
  assert.ok(full >= compact)
  assert.ok(compact >= labels)
  const tighter = pagination.estimateContentHeightPx(content, webLayout.tightenLayoutOnce(webLayout.tightenLayoutOnce(layout)).layout, { linkMode: 'compact' })
  assert.ok(tighter < compact)

  const withoutLinks = { ...content, links: [] }
  assert.ok(pagination.estimateContentHeightPx(withoutLinks, layout, { linkMode: 'compact' }) < compact)
})

test('detectPagination：无溢出时仅返回状态，不产生 layout 变更', () => {
  const content = smallContent()
  const res = pagination.detectPagination({ content, layout: content.layout })
  assert.equal(res.overflow, false)
  assert.equal(res.pages, 1)
  assert.equal(res.overflowPx, 0)
  assert.equal(res.overflowLines, 0)
  assert.equal(res.linkOverflow, false)
  assert.ok(res.pageHeightPx > 1100 && res.pageHeightPx < 1130)
  assert.ok(res.contentHeightPx > 0 && res.contentHeightPx < res.pageHeightPx)
  assert.equal(res.compactPlan.linkMode, 'compact')
  assert.equal('layout' in res.compactPlan, false, '无溢出时不应给出 layout 变更')
  assert.deepEqual(res.compactPlan.trims, [])
})

test('detectPagination：长简历溢出，先链接紧凑再按顺序压缩版式，仍溢出才给安全精简建议', () => {
  const content = longContent()
  const res = pagination.detectPagination({ content, layout: content.layout })
  assert.equal(res.overflow, true)
  assert.ok(res.pages >= 2)
  assert.ok(res.overflowPx > 0)
  assert.ok(res.overflowLines > 0)
  assert.equal(res.linkOverflow, true)
  assert.equal(res.compactPlan.linkMode, 'labels-only')
  assert.ok(res.compactPlan.layout, '需要压缩版式时应给出 layout')
  assert.ok(res.compactPlan.layout.fontSize >= 9)
  assert.ok(res.compactPlan.layout.lineHeight >= 1)
  assert.ok(res.compactPlan.layout.marginMm >= 8)
  assert.ok((res.compactPlan.layout.spacing ?? 1) >= 0.7)
  assert.ok(res.compactPlan.layout.spacing <= 1)
  assert.equal(res.compactPlan.layout.fontSize, 10, '先收紧间距/行距/页边距，不应先降字号')
  assert.ok(Array.isArray(res.compactPlan.trims))
  assert.ok(res.compactPlan.trims.length <= 5)

  const veryLong = longContent(3)
  const hard = pagination.detectPagination({ content: veryLong, layout: veryLong.layout })
  assert.equal(hard.overflow, true)
  assert.equal(hard.compactPlan.layout.fontSize, 9)
  assert.equal(hard.compactPlan.layout.lineHeight, 1)
  assert.equal(hard.compactPlan.layout.marginMm, 8)
  assert.equal(hard.compactPlan.layout.spacing, 0.7)
  assert.ok(hard.compactPlan.trims.length > 0, '压到可读下限仍溢出时应给精简建议')
  for (const trim of hard.compactPlan.trims) {
    assert.ok(trim.anchor && trim.anchor.kind === 'field')
    assert.ok(typeof trim.anchor.targetId === 'string' && trim.anchor.targetId.length > 0)
    assert.ok(typeof trim.reason === 'string' && trim.reason.includes('保留事实'))
    assert.equal(trim.anchor.targetId.startsWith('basic.'), false, '不得建议删除身份字段')
    assert.equal(/links|link/.test(trim.anchor.targetId), false, '不得建议删除链接')
  }
})

test('detectPagination：注入同步 measure 时按真实高度工作，并按 full→compact→labels-only 选择链接档位', () => {
  const content = smallContent()
  const layout = content.layout
  const calls = []
  const measureOnlyLinks = ({ linkMode }) => {
    calls.push(linkMode)
    if (linkMode === 'full') return 1200
    if (linkMode === 'compact') return 900
    return 800
  }
  const res = pagination.detectPagination({ content, layout, measure: measureOnlyLinks, linkMode: 'full' })
  assert.equal(res.overflow, true)
  assert.equal(res.compactPlan.linkMode, 'compact')
  assert.equal('layout' in res.compactPlan, false)
  assert.ok(calls.includes('full') && calls.includes('compact'))

  const labelsOnly = ({ linkMode }) => (linkMode === 'labels-only' ? 900 : 1200)
  const res2 = pagination.detectPagination({ content, layout, measure: labelsOnly, linkMode: 'compact' })
  assert.equal(res2.compactPlan.linkMode, 'labels-only')
  assert.equal('layout' in res2.compactPlan, false)

  const needsLayout = ({ layout: l }) => (l.spacing !== undefined && l.spacing < 1 ? 900 : 1200)
  const res3 = pagination.detectPagination({ content, layout, measure: needsLayout, linkMode: 'compact' })
  assert.equal(res3.compactPlan.linkMode, 'labels-only')
  assert.ok(res3.compactPlan.layout)
  assert.ok(res3.compactPlan.layout.spacing < 1)
  assert.equal(res3.compactPlan.layout.fontSize, 10)

  const objectMeasure = pagination.detectPagination({ content, layout, measure: { contentHeightPx: 1500, pageHeightPx: 1000 } })
  assert.equal(objectMeasure.pageHeightPx, 1000)
  assert.equal(objectMeasure.contentHeightPx, 1500)
  assert.equal(objectMeasure.pages, 2)
  assert.equal(objectMeasure.overflow, true)
})

test('suggestCompression：按顺序收紧直到 fit；不可 fit 时停在可读下限', () => {
  const content = longContent()
  const layout = { fontSize: 10, lineHeight: 1.35, marginMm: 10, spacing: 1 }
  const fitsBySpacing = ({ layout: l }) => (l.spacing !== undefined && l.spacing <= 0.95 ? 1000 : 1200)
  const res = pagination.suggestCompression({ content, layout, measure: fitsBySpacing })
  assert.equal(res.changed, true)
  assert.equal(res.fits, true)
  assert.deepEqual(res.steps.map((s) => s.key), ['spacing'])
  assert.equal(res.layout.spacing, 0.95)
  assert.equal(res.pages, 1)

  const impossible = pagination.suggestCompression({ content, layout, measure: () => 5000 })
  assert.equal(impossible.changed, true)
  assert.equal(impossible.fits, false)
  assert.deepEqual(impossible.layout, webLayout.minReadableLayout())
  const keys = impossible.steps.map((s) => s.key)
  assert.equal(keys[0], 'spacing')
  assert.equal(keys[keys.length - 1], 'fontSize')
  assert.equal(keys.indexOf('lineHeight') < keys.indexOf('marginMm'), true)

  const alreadyFits = pagination.suggestCompression({ content: smallContent(), layout, measure: () => 500 })
  assert.equal(alreadyFits.changed, false)
  assert.equal(alreadyFits.fits, true)
  assert.deepEqual(alreadyFits.steps, [])
})

test('measurePageOverflow：返回分页字段与链接溢出标记', () => {
  const content = longContent()
  const res = pagination.measurePageOverflow({ content, layout: content.layout })
  for (const key of ['pages', 'overflow', 'overflowPx', 'overflowLines', 'pageHeightPx', 'contentHeightPx', 'linkOverflow']) {
    assert.ok(key in res, `缺少字段 ${key}`)
  }
  assert.equal(res.overflow, true)
  assert.equal(res.linkOverflow, true)
  const noLinks = pagination.measurePageOverflow({ content: { ...content, links: [] }, layout: content.layout })
  assert.equal(noLinks.linkOverflow, false)
})

test('suggestTrims：只建议可编辑文本行，跳过锁定/结构/链接，不自动删除', () => {
  const content = longContent(1)
  const locks = [
    { id: 'lock_item', kind: 'item', anchor: { kind: 'item', itemId: 'it_1' }, origin: 'explicit' },
    { id: 'lock_sec', kind: 'section', anchor: { kind: 'section', sectionId: 'summary' }, origin: 'explicit' },
    { id: 'lock_range', kind: 'range', anchor: { kind: 'range', segments: [{ targetId: 'item:it_2:bullets:0' }] }, origin: 'manual-edit' },
    { id: 'lock_field', kind: 'field', anchor: { kind: 'field', targetId: 'item:it_3:bullets:1' }, origin: 'manual-edit' },
  ]
  const trims = pagination.suggestTrims(content, { locks, limit: 10 })
  assert.ok(trims.length > 0)
  const targets = trims.map((t) => t.anchor.targetId)
  assert.equal(targets.some((t) => t.startsWith('summary:')), false, '锁定 summary 板块后不应建议摘要行')
  assert.equal(targets.some((t) => t.startsWith('item:it_1:')), false, '锁定条目后不应建议该条目要点')
  assert.equal(targets.includes('item:it_2:bullets:0'), false, '锁定选区命中的行应跳过')
  assert.equal(targets.includes('item:it_3:bullets:1'), false, '锁定字段命中的行应跳过')
  assert.ok(targets.includes('item:it_2:bullets:1'), '未锁定行仍可建议')
  assert.ok(targets.every((t) => /^(summary:|item:)/.test(t)))
  assert.equal(targets.some((t) => /basic\.|links|title|org|start|end/.test(t)), false)
  assert.equal(trims.length <= 10, true)

  const limited = pagination.suggestTrims(content, { limit: 2 })
  assert.equal(limited.length, 2)
  assert.ok(limited[0].reason.includes('字'))

  const headingRoles = {
    basic: { summary: '[[h:个人优势]]具备扎实的数据分析能力，推动需求落地并复盘效果。' },
    items: [{ id: 'hi', type: 'experience', title: '示例公司', bullets: ['[[h:项目成果]]负责需求调研与原型设计，推动功能上线并复盘数据指标。'] }],
  }
  assert.deepEqual(pagination.suggestTrims(headingRoles, { limit: 10 }), [], '含 [[h:]] 标题角色的行不进入精简建议')
})

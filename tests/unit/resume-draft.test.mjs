import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import * as webDraft from '../../web/lib/resume-draft.js'
import * as pkgDraft from '../../packages/resume/draft.mjs'
import { plainFromFormatting as formatPlain } from '../../web/lib/resume-format.js'

function makeContent() {
  return {
    basic: {
      name: '示例用户',
      title: '产品经理',
      email: 'demo@example.com',
      phone: '13800000000',
      location: '杭州',
      summary: '负责需求调研与竞品分析\n负责需求调研与竞品分析\n推动[[使用率提升]]并上线'
    },
    layout: { fontSize: 9.5, lineHeight: 1.35, marginMm: 10 },
    customFields: [{ label: '政治面貌', value: '群众' }],
    skills: ['需求调研', 'SQL', '竞品分析', '数据分析'],
    skillLines: [{ label: '数据', content: 'SQL、Excel' }],
    items: [
      {
        id: 'item_a',
        type: 'experience',
        title: '产品经理',
        org: '示例科技',
        role: '实习',
        start: '2024.01',
        end: '2024.06',
        bullets: ['负责需求调研与竞品分析，使用需求调研方法', '推动[[使用率提升]]并上线'],
        tags: []
      },
      {
        id: 'item_b',
        type: 'experience',
        title: '产品助理',
        org: '另一公司',
        role: '实习',
        start: '2023.01',
        end: '2023.06',
        bullets: ['负责需求调研与竞品分析，支持需求调研'],
        tags: []
      },
      {
        id: 'item_proj',
        type: 'project',
        title: '示例项目',
        org: '',
        role: '负责人',
        start: '2024.03',
        end: '2024.05',
        bullets: ['设计[[b:核心流程]]并完成[[u:文档]]'],
        tags: []
      }
    ],
    sectionOrder: ['summary', 'experience', 'project', 'education', 'skills'],
    sectionTitles: { summary: '个人优势', experience: '工作经历', project: '项目经历', education: '教育经历', skills: '专业技能' },
    customSections: [{ id: 'sec_award', title: '获奖经历', kind: 'lines', lines: ['获得[[h:一等奖]]学金'], items: [] }],
    links: [{ id: 'lnk_1', type: 'github', label: 'GitHub', url: 'https://github.com/example/demo', projectTitle: '示例项目', itemId: 'item_proj' }]
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function firstIndex(text, quote, occurrence = 0) {
  let from = 0
  for (let i = 0; i <= occurrence; i += 1) {
    const idx = text.indexOf(quote, from)
    if (idx === -1) return -1
    if (i === occurrence) return idx
    from = idx + quote.length
  }
  return -1
}

test('同构导出：web 与 packages 同一 API 且哈希与 node crypto 一致', () => {
  const required = [
    'resolveAnchor', 'buildPatch', 'validatePatch', 'applyPatch', 'diffContent', 'contentHash', 'stableStringify',
    'createSession', 'applySessionPatch', 'undo', 'redo', 'discard', 'saveSession', 'restoreSession', 'isLocked',
    'createManualLock', 'unlock', 'legacyTargetToCanonical', 'canonicalToLegacyTarget'
  ]
  for (const name of required) {
    assert.equal(typeof webDraft[name], 'function', `web missing ${name}`)
    assert.equal(typeof pkgDraft[name], 'function', `packages missing ${name}`)
    assert.equal(webDraft[name], pkgDraft[name], `${name} should be same function`)
  }
  const content = makeContent()
  const expected = crypto.createHash('sha256').update(webDraft.stableStringify(webDraft.normalizeContentForDraft(content)), 'utf8').digest('hex')
  assert.equal(webDraft.contentHash(content), expected)
  assert.equal(pkgDraft.contentHash(content), expected)
  assert.equal(webDraft.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('stableStringify 与 contentHash：键序无关、undefined 省略、null 保留、旧数据 links 缺省', () => {
  assert.equal(webDraft.stableStringify({ b: 1, a: { d: null, c: undefined, e: [2, undefined, 3] } }), '{"a":{"d":null,"e":[2,null,3]},"b":1}')
  const a = makeContent()
  const b = { ...clone(a) }
  const reordered = { links: b.links, customSections: b.customSections, sectionTitles: b.sectionTitles, sectionOrder: b.sectionOrder, items: b.items, skillLines: b.skillLines, skills: b.skills, customFields: b.customFields, layout: b.layout, basic: b.basic }
  assert.equal(webDraft.contentHash(a), webDraft.contentHash(reordered))
  const old = clone(a)
  delete old.links
  assert.deepEqual(webDraft.normalizeContentForDraft(old).links, [])
  assert.equal(webDraft.contentHash(old), webDraft.contentHash({ ...old, links: [] }))
  assert.deepEqual(webDraft.normalizeContentForDraft(webDraft.normalizeContentForDraft(a)), webDraft.normalizeContentForDraft(a))
})

test('plainFromFormatting 与既有 resume-format 解析一致', () => {
  const samples = [
    '推动[[使用率提升 42%]]并上线',
    '标签：[[bu:加粗下划线]][[b:只加粗]]普通[[u:只下划线]]',
    '获得[[h:一等奖]]学金',
    '第一段[[核心成果]]，第二段[[使用率提升]]'
  ]
  for (const raw of samples) {
    assert.equal(webDraft.plainFromFormatting(raw), formatPlain(raw))
  }
})

test('锚点解析：多行重复文本按 targetId + 行号区分，不跨行/跨条目猜改', () => {
  const content = makeContent()
  const r0 = webDraft.resolveAnchor(content, { kind: 'range', segments: [{ targetId: 'summary:0', start: 2, end: 6, quote: '需求调研', occurrence: 0 }] })
  const r1 = webDraft.resolveAnchor(content, { kind: 'range', segments: [{ targetId: 'summary:1', start: 2, end: 6, quote: '需求调研', occurrence: 0 }] })
  assert.equal(r0.ok, true)
  assert.equal(r1.ok, true)
  assert.equal(r0.resolved.segments[0].targetId, 'summary:0')
  assert.equal(r1.resolved.segments[0].targetId, 'summary:1')
  // 行位移重定位：仍只在本 targetId 内查找
  const moved = clone(content)
  moved.basic.summary = '主导负责需求调研与竞品分析\n负责需求调研与竞品分析\n推动[[使用率提升]]并上线'
  const relocated = webDraft.resolveAnchor(moved, { kind: 'range', segments: [{ targetId: 'summary:0', start: 2, end: 6, quote: '需求调研', prefix: '负责', suffix: '与竞品分析', occurrence: 0 }] })
  assert.equal(relocated.ok, true)
  assert.equal(relocated.resolved.segments[0].quote, '需求调研')
  // 跨条目重复句子不会误配到另一条经历
  const itemB = webDraft.resolveAnchor(content, { kind: 'range', segments: [{ targetId: 'item:item_b:bullets:0', start: 2, end: 6, quote: '需求调研', occurrence: 0 }] })
  assert.equal(itemB.ok, true)
  assert.equal(itemB.resolved.segments[0].itemId, 'item_b')
  const missing = webDraft.resolveAnchor(content, { kind: 'range', segments: [{ targetId: 'item:item_b:bullets:0', quote: '不存在的句子' }] })
  assert.equal(missing.ok, false)
  assert.equal(missing.error.code, 'ANCHOR_NOT_FOUND')
})

test('锚点解析：同字段同词多次出现靠 occurrence + 上下文唯一定位，歧义拒绝', () => {
  const content = makeContent()
  const plain = content.items[0].bullets[0]
  const first = firstIndex(plain, '需求调研', 0)
  const second = firstIndex(plain, '需求调研', 1)
  assert.ok(first >= 0 && second > first)
  const a = webDraft.resolveAnchor(content, { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:0', start: first, end: first + 4, quote: '需求调研', prefix: '负责', suffix: '与竞品分析', occurrence: 0 }] })
  const b = webDraft.resolveAnchor(content, { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:0', start: second, end: second + 4, quote: '需求调研', prefix: '使用', suffix: '方法', occurrence: 1 }] })
  assert.equal(a.ok, true)
  assert.equal(b.ok, true)
  assert.equal(a.resolved.segments[0].start, first)
  assert.equal(b.resolved.segments[0].start, second)
  const ambiguous = webDraft.resolveAnchor(content, { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:0', quote: '需求调研' }] })
  assert.equal(ambiguous.ok, false)
  assert.equal(ambiguous.error.code, 'ANCHOR_AMBIGUOUS')
  assert.equal(ambiguous.error.details.candidates.length, 2)
})

test('锚点解析：旧格式标记按纯文本偏移定位并保留标记语义', () => {
  const content = makeContent()
  const legacy = content.items[0].bullets[1]
  assert.equal(webDraft.plainFromFormatting(legacy), '推动使用率提升并上线')
  const r = webDraft.resolveAnchor(content, { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:1', start: 2, end: 7, quote: '使用率提升', occurrence: 0 }] })
  assert.equal(r.ok, true)
  assert.equal(r.resolved.segments[0].quote, '使用率提升')
  assert.equal(r.resolved.segments[0].rawSlice, '使用率提升')
  const proj = content.items[2].bullets[0]
  assert.equal(webDraft.plainFromFormatting(proj), '设计核心流程并完成文档')
  const rp = webDraft.resolveAnchor(content, { kind: 'range', segments: [{ targetId: 'item:item_proj:bullets:0', start: 2, end: 6, quote: '核心流程', occurrence: 0 }] })
  assert.equal(rp.ok, true)
  assert.equal(rp.resolved.segments[0].rawSlice, '核心流程')
  const h = webDraft.resolveAnchor(content, { kind: 'range', segments: [{ targetId: 'customsec:sec_award:line:0', start: 2, end: 5, quote: '一等奖', occurrence: 0 }] })
  assert.equal(h.ok, true)
  assert.equal(h.resolved.segments[0].rawSlice, '一等奖')
})

test('锚点解析：多段选区逐段验证，任一段失效整体失败', () => {
  const content = makeContent()
  const multi = webDraft.resolveAnchor(content, {
    kind: 'range',
    segments: [
      { targetId: 'summary:0', start: 2, end: 6, quote: '需求调研', occurrence: 0 },
      { targetId: 'summary:1', start: 6, end: 10, quote: '竞品分析', occurrence: 0 }
    ]
  })
  assert.equal(multi.ok, true)
  assert.equal(multi.resolved.segments.length, 2)
  assert.equal(multi.resolved.multiField, true)
  assert.equal(multi.resolved.multiItem, false)
  const bad = webDraft.resolveAnchor(content, {
    kind: 'range',
    segments: [
      { targetId: 'summary:0', start: 2, end: 6, quote: '需求调研', occurrence: 0 },
      { targetId: 'summary:1', start: 999, end: 1003, quote: '不存在', occurrence: 0 }
    ]
  })
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'ANCHOR_NOT_FOUND')
})

test('legacyTargetToCanonical / canonicalToLegacyTarget 兼容旧下标 DOM 目标', () => {
  const content = makeContent()
  assert.equal(webDraft.legacyTargetToCanonical(content, 'item:0:bullets:0'), 'item:item_a:bullets:0')
  assert.equal(webDraft.legacyTargetToCanonical(content, 'item:2:title'), 'item:item_proj:title')
  assert.equal(webDraft.canonicalToLegacyTarget(content, 'item:item_b:bullets:0'), 'item:1:bullets:0')
  assert.equal(webDraft.legacyTargetToCanonical(content, 'custom:0'), 'customfield:0:value')
  assert.equal(webDraft.canonicalToLegacyTarget(content, 'customfield:0:value'), 'custom:0')
  assert.equal(webDraft.legacyTargetToCanonical(content, 'skillline:0:label'), 'skillline:0')
  assert.equal(webDraft.canonicalToLegacyTarget(content, 'skillline:0'), 'skillline:0:label')
  assert.equal(webDraft.legacyTargetToCanonical(content, 'customsec:sec_award:line:0'), 'customsec:sec_award:line:0')
  assert.equal(webDraft.legacyTargetToCanonical(content, 'item:99:bullets:0'), null)
  assert.equal(webDraft.canonicalToLegacyTarget(content, 'item:item_missing:bullets:0'), null)
  // 两个参数顺序也兼容
  assert.equal(webDraft.legacyTargetToCanonical('item:1:title', content), 'item:item_b:title')
})

test('buildPatch：整份候选展开为行级操作，受保护字段与链接记录违规不生成覆盖操作', () => {
  const content = makeContent()
  const candidate = clone(content)
  candidate.basic.summary = '主导需求调研与竞品分析\n负责需求调研与竞品分析\n推动[[使用率提升]]并上线'
  candidate.items[0].bullets[0] = '主导需求调研与竞品分析，使用需求调研方法'
  candidate.skills = ['SQL', '需求调研', '竞品分析', '数据分析']
  candidate.basic.name = '改名'
  candidate.links = []
  candidate.layout = { fontSize: 11, lineHeight: 1.35, marginMm: 10 }
  const patch = webDraft.buildPatch(content, candidate, { skillId: 'S01', baseRevision: 2 })
  const targets = patch.ops.map((op) => op.target.kind === 'field' ? op.target.targetId : op.target.kind)
  assert.ok(targets.includes('summary:0'))
  assert.ok(targets.includes('item:item_a:bullets:0'))
  assert.ok(targets.includes('skills'))
  assert.equal(patch.ops.some((op) => op.target.targetId === 'basic.name'), false)
  assert.equal(patch.ops.some((op) => op.target.targetId === 'links'), false)
  assert.ok(patch.violations.some((v) => v.code === 'PROTECTED_FIELD' && /basic\.name/.test(v.message)))
  assert.ok(patch.violations.some((v) => v.code === 'PROTECTED_FIELD' && /链接/.test(v.message)))
  assert.ok(patch.violations.some((v) => v.code === 'PROTECTED_FIELD' && /版式/.test(v.message)))
  assert.equal(patch.baseHash, webDraft.contentHash(content))
  assert.equal(patch.baseRevision, 2)
})

test('buildPatch + applyPatch：整份改写保留其他条目、旧格式标记与链接，修订号推进', () => {
  const content = makeContent()
  const candidate = clone(content)
  candidate.items[0].bullets[0] = '主导需求调研与竞品分析，使用需求调研方法'
  candidate.items[1].bullets[0] = '负责需求调研与竞品分析，支持需求调研'
  candidate.skills = ['SQL', '需求调研', '竞品分析', '数据分析']
  const patch = webDraft.buildPatch(content, candidate, { skillId: 'S01', baseRevision: 2 })
  assert.deepEqual(patch.violations, [])
  const applied = webDraft.applyPatch(content, patch, { revision: 2 })
  assert.equal(applied.ok, true)
  assert.equal(applied.changed, true)
  assert.equal(applied.nextRevision, 3)
  assert.equal(applied.content.items[0].bullets[0], '主导需求调研与竞品分析，使用需求调研方法')
  assert.equal(applied.content.items[1].bullets[0], content.items[1].bullets[0])
  assert.equal(applied.content.items[0].bullets[1], '推动[[使用率提升]]并上线')
  assert.equal(applied.content.items[2].bullets[0], '设计[[b:核心流程]]并完成[[u:文档]]')
  assert.deepEqual(applied.content.links, content.links)
  assert.equal(applied.diff.hasRealChange, true)
  assert.ok(applied.diff.changes.length >= 2)
})

test('buildPatch 范围作用域：仅生成范围内精确 range 操作，候选越界记录 OUT_OF_SCOPE', () => {
  const content = makeContent()
  const baseLine = content.items[0].bullets[0]
  const first = firstIndex(baseLine, '需求调研', 0)
  const scope = { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0, start: first, end: first + 4, quote: '需求调研', prefix: '负责', suffix: '与竞品分析', occurrence: 0 }] }
  const candidate = clone(content)
  candidate.items[0].bullets[0] = baseLine.replace('需求调研', '用户需求调研')
  const patch = webDraft.buildPatch(content, candidate, { skillId: 'S04', scope, baseRevision: 2 })
  assert.deepEqual(patch.violations, [])
  assert.equal(patch.ops.length, 1)
  assert.equal(patch.ops[0].target.kind, 'range')
  const seg = patch.ops[0].target.segments[0]
  assert.equal(seg.start, first)
  assert.equal(seg.end, first + 4)
  assert.equal(patch.ops[0].before, '需求调研')
  assert.equal(patch.ops[0].afterPlain, '用户需求调研')
  const applied = webDraft.applyPatch(content, patch, { revision: 2 })
  assert.equal(applied.ok, true)
  assert.equal(applied.content.items[0].bullets[0], baseLine.replace('需求调研', '用户需求调研'))
  assert.equal(applied.content.items[1].bullets[0], content.items[1].bullets[0])
  // 候选同时改了范围外
  const badCandidate = clone(candidate)
  badCandidate.items[1].bullets[0] = '改动范围外'
  const bad = webDraft.buildPatch(content, badCandidate, { skillId: 'S04', scope, baseRevision: 2 })
  assert.ok(bad.violations.some((v) => v.code === 'OUT_OF_SCOPE'))
  assert.equal(bad.ops.some((op) => op.target.segments && op.target.segments[0].targetId === 'item:item_b:bullets:0'), false)
})

test('applyPatch 范围替换：旧 [[重点]] 标记内修改保留旧格式；未选中标记原样不动', () => {
  const content = makeContent()
  const line = content.items[0].bullets[1]
  assert.equal(line, '推动[[使用率提升]]并上线')
  const seg = { targetId: 'item:item_a:bullets:1', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 1, start: 2, end: 7, quote: '使用率提升', prefix: '推动', suffix: '并上线', occurrence: 0 }
  const patch = {
    patchId: 'patch_legacy',
    skillId: 'S04',
    baseHash: webDraft.contentHash(content),
    scope: { kind: 'range', segments: [seg] },
    ops: [{ id: 'op_1', op: 'replace', target: { kind: 'range', segments: [seg] }, before: '使用率提升', after: '核心指标提升', beforePlain: '使用率提升', afterPlain: '核心指标提升', reason: '措辞精修', risk: 'none' }]
  }
  const result = webDraft.applyPatch(content, patch, { revision: 1 })
  assert.equal(result.ok, true)
  assert.equal(result.changed, true)
  assert.equal(result.content.items[0].bullets[1], '推动[[核心指标提升]]并上线')
  assert.equal(result.content.items[1].bullets[0], content.items[1].bullets[0])
  assert.equal(result.content.links.length, 1)
  // 编辑行首未触及旧标记
  const patch2 = {
    patchId: 'patch_legacy2',
    skillId: 'S04',
    baseHash: webDraft.contentHash(content),
    ops: [{ id: 'op_1', op: 'replace', target: { kind: 'field', targetId: 'item:item_a:bullets:1', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 1 }, before: line, after: '主导[[使用率提升]]并上线', beforePlain: '推动使用率提升并上线', afterPlain: '主导使用率提升并上线' }]
  }
  const result2 = webDraft.applyPatch(content, patch2)
  assert.equal(result2.ok, true)
  assert.equal(result2.content.items[0].bullets[1], '主导[[使用率提升]]并上线')
})

test('格式约束：丢失/转换/新增格式角色、Markdown/HTML、嵌套跨行标记均拒绝 FORMAT_LOST', () => {
  const content = makeContent()
  const line = content.items[0].bullets[1]
  const mk = (after) => ({ patchId: 'p', baseHash: webDraft.contentHash(content), ops: [{ id: 'op_1', op: 'replace', target: { kind: 'field', targetId: 'item:item_a:bullets:1', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 1 }, before: line, after }] })
  const lost = webDraft.validatePatch(content, mk('推动使用率提升并上线'))
  assert.equal(lost.ok, false)
  assert.ok(lost.violations.some((v) => v.code === 'FORMAT_LOST'))
  const converted = webDraft.validatePatch(content, mk('推动[[bu:使用率提升]]并上线'))
  assert.equal(converted.ok, false)
  assert.ok(converted.violations.some((v) => v.code === 'FORMAT_LOST'))
  const added = webDraft.validatePatch(content, mk('推动[[使用率提升]]并[[b:上线]]'))
  assert.equal(added.ok, false)
  const md = webDraft.validatePatch(content, mk('推动[[使用率提升]]并**上线**'))
  assert.equal(md.ok, false)
  const html = webDraft.validatePatch(content, mk('推动[[使用率提升]]并<b>上线</b>'))
  assert.equal(html.ok, false)
  const nested = webDraft.validatePatch(content, mk('推动[[使用率[[b:提升]]]]并上线'))
  assert.equal(nested.ok, false)
})

test('范围替换跨格式边界：after 保留标记则通过，丢弃标记则 FORMAT_LOST', () => {
  const content = makeContent()
  const line = content.items[2].bullets[0]
  assert.equal(line, '设计[[b:核心流程]]并完成[[u:文档]]')
  const seg = { targetId: 'item:item_proj:bullets:0', itemId: 'item_proj', sectionId: 'project', field: 'bullets', lineIndex: 0, start: 1, end: 7, quote: '计核心流程并', prefix: '设', suffix: '完成文档', occurrence: 0 }
  const base = { patchId: 'p', baseHash: webDraft.contentHash(content), ops: [{ id: 'op_1', op: 'replace', target: { kind: 'range', segments: [seg] }, before: '计核心流程并', after: '计新流程并', beforePlain: '计核心流程并', afterPlain: '计新流程并' }] }
  const rejected = webDraft.validatePatch(content, base)
  assert.equal(rejected.ok, false)
  assert.ok(rejected.violations.some((v) => v.code === 'FORMAT_LOST'))
  const good = clone(base)
  good.ops[0].after = '计[[b:新流程]]并'
  good.ops[0].afterPlain = '计新流程并'
  const applied = webDraft.applyPatch(content, good)
  assert.equal(applied.ok, true)
  assert.equal(applied.content.items[2].bullets[0], '设计[[b:新流程]]并完成[[u:文档]]')
})

test('validatePatch：baseHash / before 不一致、越范围、结构保护、新增技能/数字/条目均拒绝', () => {
  const content = makeContent()
  const line = content.items[0].bullets[0]
  const okPatch = { patchId: 'p', baseHash: webDraft.contentHash(content), ops: [{ id: 'op_1', op: 'replace', target: { kind: 'field', targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0 }, before: line, after: '主导需求调研与竞品分析，使用需求调研方法' }] }
  assert.equal(webDraft.validatePatch(content, okPatch).ok, true)
  const staleHash = clone(okPatch)
  staleHash.baseHash = '0'.repeat(64)
  assert.ok(webDraft.validatePatch(content, staleHash).violations.some((v) => v.code === 'PATCH_BASE_MISMATCH'))
  const staleBefore = clone(okPatch)
  staleBefore.ops[0].before = '旧内容'
  assert.ok(webDraft.validatePatch(content, staleBefore).violations.some((v) => v.code === 'PATCH_BASE_MISMATCH'))
  const protectedTargets = ['basic.name', 'item:item_a:title', 'skillline:0', 'customfield:0:value', 'links']
  for (const targetId of protectedTargets) {
    const p = { patchId: 'p', baseHash: webDraft.contentHash(content), ops: [{ id: 'op_1', op: 'replace', target: { kind: 'field', targetId }, before: '', after: '篡改' }] }
    const res = webDraft.validatePatch(content, p)
    assert.equal(res.ok, false, targetId)
    assert.ok(res.violations.some((v) => v.code === 'PROTECTED_FIELD'), targetId)
  }
  const outScope = { patchId: 'p', baseHash: webDraft.contentHash(content), scope: { kind: 'item', itemId: 'item_b' }, ops: [okPatch.ops[0]] }
  assert.ok(webDraft.validatePatch(content, outScope).violations.some((v) => v.code === 'OUT_OF_SCOPE'))
  const newNumber = { patchId: 'p', baseHash: webDraft.contentHash(content), ops: [{ id: 'op_1', op: 'replace', target: { kind: 'field', targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0 }, before: line, after: '负责需求调研与竞品分析，使用需求调研方法，提升 88%' }] }
  const nr = webDraft.validatePatch(content, newNumber)
  assert.equal(nr.ok, false)
  assert.ok(nr.violations.some((v) => v.code === 'FACT_VIOLATION'))
  const suggestion = { patchId: 'p', baseHash: webDraft.contentHash(content), ops: [{ id: 'op_1', op: 'replace', target: { kind: 'field', targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0 }, before: line, after: '负责需求调研与竞品分析，使用需求调研方法[建议补充：数据]' }] }
  assert.equal(webDraft.validatePatch(content, suggestion).ok, false)
  const newSkill = { patchId: 'p', skillId: 'S02', baseHash: webDraft.contentHash(content), ops: [{ id: 'op_1', op: 'replace', target: { kind: 'skills' }, beforeValue: content.skills, afterValue: [...content.skills, 'Python'] }] }
  assert.ok(webDraft.validatePatch(content, newSkill).violations.some((v) => v.code === 'FACT_VIOLATION'))
  const newItem = clone(content)
  newItem.items.push({ id: 'item_new', type: 'project', title: '虚构项目', org: '', role: '', start: '', end: '', bullets: ['虚构'], tags: [] })
  const built = webDraft.buildPatch(content, newItem, { skillId: 'S01' })
  assert.ok(built.violations.some((v) => v.code === 'FACT_VIOLATION'))
  // 原子失败不改内容
  const failed = webDraft.applyPatch(content, newNumber)
  assert.equal(failed.ok, false)
  assert.equal(failed.changed, false)
  assert.deepEqual(failed.content, webDraft.normalizeContentForDraft(content))
})

test('无实际改动：空候选/等价候选不生成操作，应用无变化不推进修订', () => {
  const content = makeContent()
  const emptyPatch = webDraft.buildPatch(content, null, { skillId: 'S01', baseRevision: 2 })
  assert.deepEqual(emptyPatch.ops, [])
  const equalPatch = webDraft.buildPatch(content, clone(content), { skillId: 'S01', baseRevision: 2 })
  assert.deepEqual(equalPatch.ops, [])
  assert.deepEqual(equalPatch.violations, [])
  const noop = webDraft.applyPatch(content, { patchId: 'p_noop', skillId: 'S04', baseHash: webDraft.contentHash(content), ops: [{ id: 'op_1', op: 'replace', target: { kind: 'field', targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0 }, before: content.items[0].bullets[0], after: content.items[0].bullets[0] }] }, { revision: 2 })
  assert.equal(noop.ok, true)
  assert.equal(noop.changed, false)
  assert.equal(noop.nextRevision, 2)
  assert.deepEqual(noop.appliedOps, [])
  assert.equal(noop.diff.hasRealChange, false)
})

test('三级锁与手改保护：range/item/section 锁交集判定、filterLocked 跳过与原子拒绝', () => {
  const content = makeContent()
  const rangeLock = webDraft.createManualLock({
    kind: 'range',
    segments: [{ targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0, start: 2, end: 6, quote: '需求调研', prefix: '负责', suffix: '与竞品分析', occurrence: 0 }]
  }, { origin: 'explicit', label: '锁定开头', id: 'lock_range', now: '2026-01-01T00:00:00.000Z' })
  const itemLock = webDraft.createManualLock({ kind: 'item', itemId: 'item_a' }, { origin: 'explicit', label: '锁经历', id: 'lock_item', now: '2026-01-01T00:00:00.000Z' })
  const sectionLock = webDraft.createManualLock({ kind: 'section', sectionId: 'experience' }, { origin: 'explicit', label: '锁板块', id: 'lock_section', now: '2026-01-01T00:00:00.000Z' })
  const fieldLock = webDraft.createManualLock({ kind: 'field', targetId: 'item:item_b:bullets:0', itemId: 'item_b', sectionId: 'experience', field: 'bullets', lineIndex: 0 }, { origin: 'manual-edit', label: '手改', id: 'lock_field', now: '2026-01-01T00:00:00.000Z' })
  const targetA0 = { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0, start: 2, end: 6 }] }
  const targetA1 = { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:1', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 1, start: 0, end: 2 }] }
  const targetProj = { kind: 'range', segments: [{ targetId: 'item:item_proj:bullets:0', itemId: 'item_proj', sectionId: 'project', field: 'bullets', lineIndex: 0, start: 0, end: 2 }] }
  assert.equal(webDraft.isLocked(targetA0, [rangeLock]).locked, true)
  assert.equal(webDraft.isLocked(targetA1, [rangeLock]).locked, false)
  assert.equal(webDraft.isLocked(targetA1, [itemLock]).locked, true)
  assert.equal(webDraft.isLocked(targetA0, [sectionLock]).locked, true)
  assert.equal(webDraft.isLocked(targetProj, [sectionLock]).locked, false)
  assert.equal(webDraft.isLocked(targetA0, [fieldLock]).locked, false)
  assert.equal(webDraft.isLocked({ kind: 'field', targetId: 'item:item_b:bullets:0', itemId: 'item_b', sectionId: 'experience', field: 'bullets', lineIndex: 0 }, [fieldLock]).locked, true)
  const resolvedLocked = webDraft.resolveAnchor(content, targetA0, { locks: [rangeLock] })
  assert.equal(resolvedLocked.ok, false)
  assert.equal(resolvedLocked.error.code, 'LOCKED_CONTENT')
  assert.equal(resolvedLocked.error.details.lockId, 'lock_range')
  // 补丁：两处修改，命中 item_a 锁与 item_b 手改锁
  const patch = {
    patchId: 'p_locks',
    skillId: 'S01',
    baseHash: webDraft.contentHash(content),
    ops: [
      { id: 'op_a', op: 'replace', target: { kind: 'field', targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0 }, before: content.items[0].bullets[0], after: '改写 A' },
      { id: 'op_b', op: 'replace', target: { kind: 'field', targetId: 'item:item_b:bullets:0', itemId: 'item_b', sectionId: 'experience', field: 'bullets', lineIndex: 0 }, before: content.items[1].bullets[0], after: '主导[[使用率提升]]并上线' },
      { id: 'op_p', op: 'replace', target: { kind: 'field', targetId: 'item:item_proj:bullets:0', itemId: 'item_proj', sectionId: 'project', field: 'bullets', lineIndex: 0 }, before: content.items[2].bullets[0], after: '设计[[b:核心流程]]并完善[[u:文档]]' }
    ]
  }
  const atomic = webDraft.applyPatch(content, patch, { locks: [rangeLock, fieldLock] })
  assert.equal(atomic.ok, false)
  assert.ok(atomic.violations.some((v) => v.code === 'LOCKED_CONTENT'))
  assert.equal(atomic.changed, false)
  const filtered = webDraft.applyPatch(content, patch, { locks: [rangeLock, fieldLock], filterLocked: true })
  assert.equal(filtered.ok, true)
  assert.equal(filtered.changed, true)
  assert.equal(filtered.content.items[0].bullets[0], content.items[0].bullets[0])
  assert.equal(filtered.content.items[1].bullets[0], content.items[1].bullets[0])
  assert.equal(filtered.content.items[2].bullets[0], '设计[[b:核心流程]]并完善[[u:文档]]')
  assert.equal(filtered.skippedLocked.length, 2)
  assert.ok(filtered.skippedLocked.some((s) => s.lockId === 'lock_range'))
  assert.ok(filtered.skippedLocked.some((s) => s.lockId === 'lock_field' && s.reason === '手改保护'))
  // 全部被锁跳过 → changed:false
  const onlyLocked = webDraft.applyPatch(content, { ...patch, ops: [patch.ops[0], patch.ops[1]] }, { locks: [rangeLock, fieldLock], filterLocked: true })
  assert.equal(onlyLocked.ok, true)
  assert.equal(onlyLocked.changed, false)
  assert.deepEqual(onlyLocked.content, webDraft.normalizeContentForDraft(content))
  // buildPatch 传入 locks 时直接跳过锁定操作
  const candidate = clone(content)
  candidate.items[0].bullets[0] = '改写 A'
  candidate.items[2].bullets[0] = '设计[[b:核心流程]]并完善[[u:文档]]'
  const built = webDraft.buildPatch(content, candidate, { skillId: 'S01', locks: [rangeLock, itemLock] })
  assert.equal(built.ops.some((op) => op.target.targetId === 'item:item_a:bullets:0'), false)
  assert.ok(built.ops.some((op) => op.target.targetId === 'item:item_proj:bullets:0'))
  assert.ok(built.skippedLocked.length >= 1)
  // unlock 解除
  const unlocked = webDraft.unlock([rangeLock, fieldLock], 'lock_range')
  assert.equal(unlocked.length, 1)
  assert.equal(unlocked[0].id, 'lock_field')
  const unlockedManual = webDraft.unlock([rangeLock, fieldLock], 'lock_field', { origin: 'manual-edit' })
  assert.equal(unlockedManual.length, 1)
  const afterUnlock = webDraft.applyPatch(content, { ...patch, ops: [{ ...patch.ops[0], after: '主导需求调研与竞品分析，使用需求调研方法' }] }, { locks: unlocked })
  assert.equal(afterUnlock.ok, true)
  assert.equal(afterUnlock.content.items[0].bullets[0], '主导需求调研与竞品分析，使用需求调研方法')
})

test('锁定片段前后编辑：锁偏移随内容前移保持位置；手动改锁内文本则锁扩展/保守扩大', () => {
  const content = makeContent()
  const line = content.items[0].bullets[0]
  const second = firstIndex(line, '需求调研', 1)
  const lockAnchor = { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0, start: second, end: second + 4, quote: '需求调研', prefix: line.slice(Math.max(0, second - 24), second), suffix: line.slice(second + 4, second + 4 + 24), occurrence: 1 }] }
  const lock = webDraft.createManualLock(lockAnchor, { origin: 'explicit', label: '锁第二处', id: 'lock_second', now: '2026-01-01T00:00:00.000Z' })
  // 在第一处前插入文本：范围补丁 [0,2) 负责→主导负责
  const patch = {
    patchId: 'p_shift',
    skillId: 'S04',
    baseHash: webDraft.contentHash(content),
    scope: { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0, start: 0, end: 2, quote: '负责', prefix: '', suffix: '需求调研与竞品分析，使用需求调研方法', occurrence: 0 }] },
    ops: [{ id: 'op_1', op: 'replace', target: { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0, start: 0, end: 2, quote: '负责', prefix: '', suffix: '需求调研与竞品分析，使用需求调研方法', occurrence: 0 }] }, before: '负责', after: '主导负责', beforePlain: '负责', afterPlain: '主导负责' }]
  }
  const session = webDraft.createSession(content, { resumeId: 'res_1', baseRevision: 1, locks: [lock], now: '2026-01-01T00:00:00.000Z' })
  const applied = webDraft.applySessionPatch(session, patch, { filterLocked: true, now: '2026-01-01T00:00:01.000Z' })
  assert.equal(applied.ok, true)
  assert.equal(applied.changed, true)
  assert.equal(applied.content.items[0].bullets[0], `主导负责${line.slice(2)}`)
  const rebasedLock = applied.session.locks.find((l) => l.id === 'lock_second')
  assert.ok(rebasedLock)
  assert.equal(rebasedLock.kind, 'range')
  assert.equal(rebasedLock.anchor.segments[0].start, second + 2)
  assert.equal(rebasedLock.anchor.segments[0].end, second + 6)
  assert.equal(rebasedLock.anchor.segments[0].quote, '需求调研')
  // 再次尝试修改锁定的第二处（用旧偏移）仍被跳过
  const nextLine = applied.content.items[0].bullets[0]
  const oldSeg = { targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0, start: second, end: second + 4, quote: '需求调研', prefix: line.slice(0, second), suffix: line.slice(second + 4), occurrence: 1 }
  const hitPatch = {
    patchId: 'p_hit',
    skillId: 'S04',
    baseHash: webDraft.contentHash(applied.content),
    ops: [{ id: 'op_1', op: 'replace', target: { kind: 'range', segments: [oldSeg] }, before: '需求调研', after: '用户调研', beforePlain: '需求调研', afterPlain: '用户调研' }]
  }
  const hit = webDraft.applyPatch(applied.content, hitPatch, { locks: applied.session.locks, filterLocked: true })
  assert.equal(hit.ok, true)
  assert.equal(hit.changed, false)
  assert.ok(hit.skippedLocked.some((s) => s.lockId === 'lock_second'))
  void nextLine
  // 手动编辑锁内文本：锁扩展到新文本
  const manual = webDraft.applyManualEdit(session, { targetId: 'item:item_a:bullets:0', start: second, end: second + 4, after: '用户调研' }, { now: '2026-01-01T00:00:02.000Z' })
  const manualLock = manual.locks.find((l) => l.origin === 'manual-edit')
  assert.ok(manualLock)
  assert.equal(manual.content.items[0].bullets[0], line.slice(0, second) + '用户调研' + line.slice(second + 4))
  const oldExplicit = manual.locks.find((l) => l.id === 'lock_second')
  assert.ok(oldExplicit)
  assert.equal(oldExplicit.kind, 'range')
  assert.equal(oldExplicit.anchor.segments[0].quote.includes('用户调研'), true)
  // 无法可靠重定位时保守扩大为整行 field 锁
  const broken = clone(content)
  broken.items[0].bullets[0] = '完全不同的句子'
  const rebased = webDraft.rebaseLocks(content, broken, [lock])
  assert.equal(rebased[0].kind, 'field')
  assert.equal(rebased[0].anchor.targetId, 'item:item_a:bullets:0')
  assert.equal(webDraft.isLocked({ kind: 'range', segments: [{ targetId: 'item:item_a:bullets:0', start: 0, end: 2 }] }, rebased, { content: broken }).locked, true)
})

test('继续改写：基于最新草稿连续应用补丁，旧补丁因 baseHash 不一致失效', () => {
  const content = makeContent()
  const baseLineA = content.items[0].bullets[0]
  const first = firstIndex(baseLineA, '需求调研', 0)
  const scopeA = { kind: 'range', segments: [{ targetId: 'item:item_a:bullets:0', itemId: 'item_a', sectionId: 'experience', field: 'bullets', lineIndex: 0, start: first, end: first + 4, quote: '需求调研', prefix: '负责', suffix: '与竞品分析', occurrence: 0 }] }
  const cand1 = clone(content)
  cand1.items[0].bullets[0] = baseLineA.replace('需求调研', '用户需求调研')
  const patch1 = webDraft.buildPatch(content, cand1, { skillId: 'S04', scope: scopeA, baseRevision: 1, summary: 'S04 局部精修' })
  const session0 = webDraft.createSession(content, { resumeId: 'res_1', jobId: 'job_1', baseRevision: 1, now: '2026-01-01T00:00:00.000Z' })
  const r1 = webDraft.applySessionPatch(session0, patch1, { expected: { sessionId: session0.sessionId, resumeId: 'res_1', jobId: 'job_1', baseRevision: 1, baseHash: webDraft.contentHash(content), sessionRevision: 1 }, instruction: '更突出用户调研', now: '2026-01-01T00:00:01.000Z' })
  assert.equal(r1.ok, true)
  assert.equal(r1.changed, true)
  assert.equal(r1.session.revision, 2)
  assert.equal(r1.session.dirty, true)
  assert.equal(r1.session.content.items[0].bullets[0], baseLineA.replace('需求调研', '用户需求调研'))
  assert.equal(r1.session.originalContent.items[0].bullets[0], baseLineA)
  assert.ok(r1.session.lastRunsByScope[`range:item:item_a:bullets:0:${first}-${first + 4}`])
  // 第二处（另一条目）继续改写
  const cand2 = clone(r1.session.content)
  cand2.items[1].bullets[0] = '主导需求调研与竞品分析，支持需求调研'
  const scopeB = { kind: 'range', segments: [{ targetId: 'item:item_b:bullets:0', itemId: 'item_b', sectionId: 'experience', field: 'bullets', lineIndex: 0, start: 0, end: 2, quote: '负责', occurrence: 0 }] }
  const patch2 = webDraft.buildPatch(r1.session.content, cand2, { skillId: 'S04', scope: scopeB, baseRevision: 1, summary: 'S04 另一处' })
  assert.deepEqual(patch2.violations, [])
  assert.equal(patch2.baseHash, webDraft.contentHash(r1.session.content))
  const r2 = webDraft.applySessionPatch(r1.session, patch2, { instruction: '突出负责动作', now: '2026-01-01T00:00:02.000Z' })
  assert.equal(r2.ok, true)
  assert.equal(r2.session.revision, 3)
  assert.equal(r2.session.content.items[1].bullets[0], '主导需求调研与竞品分析，支持需求调研')
  assert.equal(r2.session.content.items[0].bullets[0], r1.session.content.items[0].bullets[0])
  assert.equal(Object.keys(r2.session.lastRunsByScope).length, 2)
  assert.equal(r2.session.lastRunsByScope[`range:item:item_a:bullets:0:${first}-${first + 4}`].instruction, '更突出用户调研')
  assert.equal(r2.session.lastRunsByScope['range:item:item_b:bullets:0:0-2'].instruction, '突出负责动作')
  // 旧补丁重放被丢弃
  const replay = webDraft.applySessionPatch(r2.session, patch1)
  assert.equal(replay.ok, false)
  assert.equal(replay.discarded, true)
  assert.equal(replay.error.code, 'PATCH_BASE_MISMATCH')
  assert.equal(replay.session.revision, r2.session.revision)
  assert.equal(replay.session.content.items[0].bullets[0], r2.session.content.items[0].bullets[0])
  const directReplay = webDraft.applyPatch(r2.session.content, patch1)
  assert.equal(directReplay.ok, false)
  assert.ok(directReplay.violations.some((v) => v.code === 'PATCH_BASE_MISMATCH'))
  // 累计对比 original -> current
  const cumulative = webDraft.diffContent(r2.session.originalContent, r2.session.content, { locks: r2.session.locks })
  assert.equal(cumulative.hasRealChange, true)
  assert.equal(cumulative.changes.length, 2)
  assert.ok(cumulative.changes.some((c) => c.anchor.targetId === 'item:item_a:bullets:0'))
  assert.ok(cumulative.changes.some((c) => c.anchor.targetId === 'item:item_b:bullets:0'))
  assert.equal(webDraft.diffContent(r2.session.content, r2.session.content).hasRealChange, false)
  assert.equal(webDraft.diffContent(r2.session.content, r2.session.content).oneLineHint, '没有实际改动')
})

test('手改默认保护与解除：手改后自动建立 manual-edit 锁，后续整份改写跳过，解除后可改', () => {
  const content = makeContent()
  const line = content.items[0].bullets[0]
  const session0 = webDraft.createSession(content, { resumeId: 'res_1', baseRevision: 1, now: '2026-01-01T00:00:00.000Z' })
  const session1 = webDraft.applyManualEdit(session0, { targetId: 'item:item_a:bullets:0', newRaw: '手改后的要点' }, { now: '2026-01-01T00:00:01.000Z' })
  assert.equal(session1.content.items[0].bullets[0], '手改后的要点')
  assert.equal(session1.locks.length, 1)
  assert.equal(session1.locks[0].origin, 'manual-edit')
  assert.equal(session1.locks[0].kind, 'field')
  assert.equal(session1.locks[0].anchor.targetId, 'item:item_a:bullets:0')
  const candidate = clone(session1.content)
  candidate.items[0].bullets[0] = 'AI 改写'
  candidate.items[1].bullets[0] = 'AI 改写另一条'
  const patch = webDraft.buildPatch(session1.content, candidate, { skillId: 'S01', baseRevision: 1, locks: session1.locks })
  assert.equal(patch.ops.some((op) => op.target.targetId === 'item:item_a:bullets:0'), false)
  assert.ok(patch.ops.some((op) => op.target.targetId === 'item:item_b:bullets:0'))
  const applied = webDraft.applySessionPatch(session1, patch, { filterLocked: true, now: '2026-01-01T00:00:02.000Z' })
  assert.equal(applied.ok, true)
  assert.equal(applied.content.items[0].bullets[0], '手改后的要点')
  assert.equal(applied.content.items[1].bullets[0], 'AI 改写另一条')
  // 手改同一范围去重
  const sessionDup = webDraft.applyManualEdit(session1, { targetId: 'item:item_a:bullets:0', newRaw: '再次手改' }, { now: '2026-01-01T00:00:03.000Z' })
  const manualLocks = sessionDup.locks.filter((l) => l.origin === 'manual-edit')
  assert.equal(manualLocks.length, 1)
  // 解除手改保护
  const unlocked = webDraft.removeSessionLock(sessionDup, manualLocks[0].id, { now: '2026-01-01T00:00:04.000Z' })
  assert.equal(unlocked.locks.length, 0)
  const candidate2 = clone(unlocked.content)
  candidate2.items[0].bullets[0] = 'AI 现在可改写'
  const patch2 = webDraft.buildPatch(unlocked.content, candidate2, { skillId: 'S01', locks: unlocked.locks })
  const applied2 = webDraft.applySessionPatch(unlocked, patch2, { now: '2026-01-01T00:00:05.000Z' })
  assert.equal(applied2.ok, true)
  assert.equal(applied2.content.items[0].bullets[0], 'AI 现在可改写')
  void line
})

test('撤销/重做/放弃：快照含 content 与 locks，最多 50 步，新编辑清空 redo，不改变 originalContent', () => {
  const content = makeContent()
  let session = webDraft.createSession(content, { resumeId: 'res_1', baseRevision: 1, now: '2026-01-01T00:00:00.000Z' })
  const originalHash = webDraft.contentHash(session.originalContent)
  for (let i = 0; i < 55; i += 1) {
    session = webDraft.applyManualEdit(session, { targetId: 'item:item_a:bullets:0', newRaw: `手改第 ${i} 版` }, { now: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z` })
  }
  assert.equal(session.undoStack.length, 50)
  assert.equal(session.content.items[0].bullets[0], '手改第 54 版')
  const beforeUndoRevision = session.revision
  const undone = webDraft.undo(session)
  assert.equal(undone.content.items[0].bullets[0], '手改第 53 版')
  assert.equal(undone.revision, beforeUndoRevision + 1)
  assert.equal(webDraft.contentHash(undone.originalContent), originalHash)
  assert.equal(undone.redoStack.length, 1)
  const redone = webDraft.redo(undone)
  assert.equal(redone.content.items[0].bullets[0], '手改第 54 版')
  assert.equal(webDraft.contentHash(redone.originalContent), originalHash)
  // 新编辑清空 redo
  const undone2 = webDraft.undo(redone)
  const edited = webDraft.applyManualEdit(undone2, { targetId: 'item:item_a:bullets:0', newRaw: '新分支' })
  assert.equal(edited.redoStack.length, 0)
  // 撤销锁变更
  const locksBeforeAdd = session.locks.length
  const withLock = webDraft.addSessionLock(session, { kind: 'item', itemId: 'item_a' }, { origin: 'explicit', label: '锁', now: '2026-01-01T00:01:00.000Z' })
  assert.equal(withLock.locks.length, locksBeforeAdd + 1)
  assert.equal(withLock.revision, session.revision + 1)
  const lockUndone = webDraft.undo(withLock)
  assert.equal(lockUndone.locks.length, locksBeforeAdd)
  assert.equal(lockUndone.content.items[0].bullets[0], '手改第 54 版')
  const lockRedone = webDraft.redo(lockUndone)
  assert.equal(lockRedone.locks.length, locksBeforeAdd + 1)
  // 放弃
  const discarded = webDraft.discard(withLock, { now: '2026-01-01T00:02:00.000Z' })
  assert.equal(discarded.content.items[0].bullets[0], content.items[0].bullets[0])
  assert.equal(webDraft.contentHash(discarded.content), originalHash)
  assert.equal(discarded.locks.length, 0)
  assert.equal(discarded.undoStack.length, 0)
  assert.equal(discarded.redoStack.length, 0)
  assert.equal(discarded.dirty, false)
  assert.deepEqual(discarded.lastRunsByScope, {})
  assert.equal(discarded.revision, withLock.revision + 1)
})

test('防串写：响应上下文任一字段不匹配即丢弃，切岗切版本 epoch 递增', () => {
  const content = makeContent()
  const baseSession = webDraft.createSession(content, { resumeId: 'res_1', jobId: 'job_1', baseRevision: 2, now: '2026-01-01T00:00:00.000Z' })
  const candidate = clone(content)
  candidate.items[1].bullets[0] = '主导需求调研与竞品分析，支持需求调研'
  const patch = webDraft.buildPatch(content, candidate, { skillId: 'S04', scope: { kind: 'item', itemId: 'item_b' }, baseRevision: 2 })
  const hash = webDraft.contentHash(content)
  const goodExpected = { sessionId: baseSession.sessionId, resumeId: 'res_1', jobId: 'job_1', baseRevision: 2, baseHash: hash, sessionRevision: baseSession.revision, sessionEpoch: 0 }
  const ok = webDraft.applySessionPatch(baseSession, patch, { expected: goodExpected })
  assert.equal(ok.ok, true)
  const badContexts = [
    { ...goodExpected, sessionId: 'sess_other' },
    { ...goodExpected, resumeId: 'res_2' },
    { ...goodExpected, jobId: 'job_2' },
    { ...goodExpected, baseRevision: 3 },
    { ...goodExpected, baseHash: 'f'.repeat(64) },
    { ...goodExpected, sessionRevision: 99 },
    { ...goodExpected, sessionEpoch: 1 }
  ]
  for (const expected of badContexts) {
    const res = webDraft.applySessionPatch(baseSession, patch, { expected })
    assert.equal(res.ok, false)
    assert.equal(res.discarded, true)
    assert.equal(res.error.code, 'STALE_SESSION')
    assert.equal(res.session.revision, baseSession.revision)
    assert.equal(res.session.content.items[1].bullets[0], content.items[1].bullets[0])
  }
  const badRequest = webDraft.applySessionPatch(baseSession, patch, { expected: goodExpected, activeRequestId: 'req_2', requestId: 'req_1' })
  assert.equal(badRequest.discarded, true)
  // 切岗/切版本 epoch+1 后旧 epoch 响应丢弃
  const switched = webDraft.advanceSessionEpoch(baseSession, { now: '2026-01-01T00:00:05.000Z' })
  assert.equal(switched.sessionEpoch, 1)
  assert.equal(switched.revision, baseSession.revision + 1)
  const stale = webDraft.applySessionPatch(switched, patch, { expected: goodExpected })
  assert.equal(stale.discarded, true)
  // patch.baseRevision 与 session.baseRevision 不一致丢弃
  const oldRevPatch = { ...patch, baseRevision: 1 }
  const staleRev = webDraft.applySessionPatch(baseSession, oldRevPatch)
  assert.equal(staleRev.discarded, true)
  assert.equal(staleRev.error.code, 'STALE_REVISION')
})

test('保存会话：成功后更新 baseRevision/baseHash/originalContent 并保留锁；异常返回 saveError 不改会话', () => {
  const content = makeContent()
  let session = webDraft.createSession(content, { resumeId: 'res_1', jobId: 'job_1', baseRevision: 1, now: '2026-01-01T00:00:00.000Z' })
  session = webDraft.applyManualEdit(session, { targetId: 'item:item_a:bullets:0', newRaw: '保存前修改' }, { now: '2026-01-01T00:00:01.000Z' })
  assert.equal(session.locks.length, 1)
  assert.equal(session.dirty, true)
  const savedContent = clone(session.content)
  const savedResume = { id: 'res_1', jobId: 'job_1', revision: 2, content: savedContent, contentHash: webDraft.contentHash(savedContent) }
  const saved = webDraft.saveSession(session, savedResume, { expectedRevision: 1, now: '2026-01-01T00:00:02.000Z' })
  assert.equal(saved.saveError, undefined)
  assert.equal(saved.baseRevision, 2)
  assert.equal(saved.baseHash, webDraft.contentHash(savedContent))
  assert.equal(saved.dirty, false)
  assert.equal(saved.savedAt, '2026-01-01T00:00:02.000Z')
  assert.equal(webDraft.contentHash(saved.originalContent), webDraft.contentHash(savedContent))
  assert.equal(saved.locks.length, 1)
  assert.equal(saved.revision, session.revision + 1)
  const stale = webDraft.saveSession(session, savedResume, { expectedRevision: 9 })
  assert.ok(stale.saveError)
  assert.equal(stale.saveError.code, 'STALE_REVISION')
  const notAdvanced = webDraft.saveSession(session, { ...savedResume, revision: 1 })
  assert.equal(notAdvanced.saveError.code, 'STALE_REVISION')
  const wrongId = webDraft.saveSession(session, { ...savedResume, id: 'res_other' })
  assert.equal(wrongId.saveError.code, 'SESSION_MISMATCH')
  const wrongContent = webDraft.saveSession(session, { ...savedResume, content: makeContent() })
  assert.equal(wrongContent.saveError.code, 'HASH_MISMATCH')
  // 原会话未被修改
  assert.equal(session.baseRevision, 1)
  assert.equal(session.dirty, true)
})

test('刷新恢复：restoreSession 区分恢复/过期草稿，不自动覆盖当前内容', () => {
  const content = makeContent()
  const session = webDraft.createSession(content, { resumeId: 'res_1', baseRevision: 2, now: '2026-01-01T00:00:00.000Z' })
  const edited = webDraft.applyManualEdit(session, { targetId: 'item:item_a:bullets:0', newRaw: '未保存草稿' }, { now: '2026-01-01T00:00:01.000Z' })
  const current = { id: 'res_1', revision: 2, content }
  const restored = webDraft.restoreSession(edited, current)
  assert.equal(restored.status, 'restored')
  assert.equal(restored.restorable, true)
  assert.equal(restored.session.content.items[0].bullets[0], '未保存草稿')
  assert.equal(restored.session.locks.length, 1)
  assert.equal(restored.autoApply, false)
  // revision 变化 → 过期草稿，仍可查看/放弃但不自动覆盖
  const stale = webDraft.restoreSession(edited, { id: 'res_1', revision: 3, content })
  assert.equal(stale.status, 'stale')
  assert.equal(stale.restorable, false)
  assert.equal(stale.autoApply, false)
  assert.equal(stale.session.content.items[0].bullets[0], '未保存草稿')
  // revision 相同但内容哈希不一致（跨版本防串）→ 过期
  const changed = clone(content)
  changed.items[0].bullets[0] = '服务端已变化'
  const staleHash = webDraft.restoreSession(edited, { id: 'res_1', revision: 2, content: changed })
  assert.equal(staleHash.status, 'stale')
  assert.equal(staleHash.reason, 'base_hash_mismatch')
  // 其他简历不恢复
  const mismatch = webDraft.restoreSession(edited, { id: 'res_2', revision: 2, content })
  assert.equal(mismatch.status, 'mismatch')
  assert.equal(mismatch.session, null)
  const none = webDraft.restoreSession(null, current)
  assert.equal(none.status, 'none')
})

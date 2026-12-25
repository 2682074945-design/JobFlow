// JobFlow V2 — 简历专业 Skill（S01–S08 定义、推荐矩阵、本地规则、校验、提示词）
// 浏览器/服务端同构（无 Node 依赖）；由 packages/resume/skills.mjs 原样再导出。
// 契约：W0/契约.md §5、§9.2；实现：S01–S06 本地确定性 + 在线提示词/模型结果合并，S07 不启用，S08 走 W3 话术接口。
import { normalizeLinks } from './resume-schema.js'
import { contentHashWith, stableStringify } from './content-hash.js'

const ITEM_TYPES = ['education', 'experience', 'project']
const BASIC_FIELDS = ['name', 'title', 'email', 'phone', 'location', 'summary', 'photo']
const BASIC_PROTECTED_FIELDS = ['name', 'title', 'email', 'phone', 'location', 'photo']
const SECTION_IDS = ['summary', 'experience', 'project', 'education', 'skills']
const DEFAULT_SECTION_ORDER = ['summary', 'experience', 'project', 'education', 'skills']
const DEFAULT_SECTION_TITLES = {
  summary: '个人优势', experience: '工作经历', project: '项目经历', education: '教育经历', skills: '专业技能'
}
const LAYOUT_DEFAULTS = { fontSize: 9.5, lineHeight: 1.35, marginMm: 10 }
const LAYOUT_LIMITS = {
  fontSize: { min: 9, max: 13, step: 0.5 },
  lineHeight: { min: 1, max: 1.8, step: 0.01 },
  marginMm: { min: 8, max: 25, step: 1 },
  spacing: { min: 0.7, max: 1.3, step: 0.05 }
}
const CUSTOM_SECTION_LIMIT = 30
const CUSTOM_FIELD_LIMIT = 40
const SKILL_LINE_LIMIT = 30
const CONTENT_TYPES = ['summary', 'experience', 'project', 'education', 'skills', 'mixed']
const ROLE_CATEGORIES = ['ai-product', 'product', 'operations', 'engineering', 'analytics', 'education', 'unrelated', 'unknown']

export const SKILL_IDS = ['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08']

export const SKILLS = [
  {
    id: 'S01', name: '整体优化', description: '整份/板块/单段整体优化：去冗余、统一表达与顺序，仅基于已有事实。',
    scopes: ['resume', 'section', 'item', 'range'], contentTypes: [...CONTENT_TYPES],
    requiresJob: false, offline: true, outputKind: 'resume-patch', enabled: true, version: '1.0.0', recommendedModes: ['conservative', 'strategy']
  },
  {
    id: 'S02', name: '岗位匹配', description: '对照目标岗位逐条匹配与缺口分级，重排已有技能/要点并给出建议；必须有岗位。',
    scopes: ['resume', 'section', 'item'], contentTypes: [...CONTENT_TYPES],
    requiresJob: true, offline: true, outputKind: 'resume-patch', enabled: true, version: '1.0.0', recommendedModes: ['conservative', 'strategy']
  },
  {
    id: 'S03', name: '经历重构', description: '在事实边界内按“问题/动作/产物/结果”重构经历要点，不虚构指标与决策。',
    scopes: ['item', 'range', 'resume'], contentTypes: ['experience', 'project', 'education'],
    requiresJob: false, offline: true, outputKind: 'resume-patch', enabled: true, version: '1.0.0', recommendedModes: ['conservative', 'strategy']
  },
  {
    id: 'S04', name: '局部精修', description: '对选区/单字段/单段做最小必要的措辞、标点与表达精修，严格限制在范围内。',
    scopes: ['range', 'field', 'item', 'section'], contentTypes: ['summary', 'experience', 'project', 'education'],
    requiresJob: false, offline: true, outputKind: 'resume-patch', enabled: true, version: '1.0.0', recommendedModes: ['conservative']
  },
  {
    id: 'S05', name: '事实保护', description: '审计事实、个人贡献边界、结果性质、JD 污染、结构与链接，输出可定位风险与建议。',
    scopes: ['resume', 'section', 'item', 'range', 'field'], contentTypes: [...CONTENT_TYPES],
    requiresJob: false, offline: true, outputKind: 'resume-patch', enabled: true, version: '1.0.0', recommendedModes: ['conservative']
  },
  {
    id: 'S06', name: '排版压缩', description: '显式调用时压缩文字密度并按需收紧版式，保留链接/锁定/身份/时间与关键成果。',
    scopes: ['resume', 'section', 'item'], contentTypes: [...CONTENT_TYPES],
    requiresJob: false, offline: true, outputKind: 'resume-patch', enabled: true, version: '1.0.0', recommendedModes: ['conservative']
  },
  {
    id: 'S07', name: '价值挖掘', description: '结构化问题库挖掘缺失事实；本轮先整理不启用。',
    scopes: [], contentTypes: [], requiresJob: false, offline: false, outputKind: 'none', enabled: false, version: '0.1.0', recommendedModes: []
  },
  {
    id: 'S08', name: '个性化话术', description: '由 W3 话术接口提供，不走 /api/resumes/skill/run。',
    scopes: ['greeting'], contentTypes: ['greeting'], requiresJob: true, offline: true, outputKind: 'greeting-preview', enabled: false, version: '1.0.0', recommendedModes: []
  }
]

export const SKILL_ERROR_CODES = {
  INVALID_REQUEST: { status: 400, retryable: false },
  ANCHOR_INVALID: { status: 400, retryable: false },
  ANCHOR_NOT_FOUND: { status: 400, retryable: false },
  ANCHOR_AMBIGUOUS: { status: 409, retryable: false },
  ANCHOR_CROSS_SCOPE: { status: 400, retryable: false },
  LOCKED_CONTENT: { status: 409, retryable: false },
  PROTECTED_FIELD: { status: 422, retryable: false },
  OUT_OF_SCOPE: { status: 422, retryable: false },
  FACT_VIOLATION: { status: 422, retryable: false },
  FORMAT_LOST: { status: 422, retryable: false },
  PATCH_BASE_MISMATCH: { status: 409, retryable: false },
  STALE_REVISION: { status: 409, retryable: false },
  HASH_MISMATCH: { status: 400, retryable: false },
  JOB_REQUIRED: { status: 400, retryable: false },
  JOB_NOT_FOUND: { status: 404, retryable: false },
  SKILL_NOT_ENABLED: { status: 400, retryable: false },
  SKILL_SCOPE_UNSUPPORTED: { status: 400, retryable: false },
  AI_NOT_CONFIGURED: { status: 400, retryable: false },
  AI_TIMEOUT: { status: 504, retryable: true },
  AI_NETWORK_ERROR: { status: 502, retryable: true },
  AI_RATE_LIMITED: { status: 429, retryable: true },
  AI_UPSTREAM_ERROR: { status: 502, retryable: true },
  AI_BAD_JSON: { status: 502, retryable: true },
  AI_BAD_RESPONSE: { status: 502, retryable: true },
  AI_CONTENT_TOO_LONG: { status: 413, retryable: false },
  CANCELLED: { status: 499, retryable: false }
}

export class SkillError extends Error {
  constructor(code, message, details = null) {
    super(message || code || 'Skill 执行失败')
    this.name = 'SkillError'
    this.code = code || 'INVALID_REQUEST'
    this.status = (SKILL_ERROR_CODES[code] && SKILL_ERROR_CODES[code].status) || 400
    this.retryable = Boolean(SKILL_ERROR_CODES[code] && SKILL_ERROR_CODES[code].retryable)
    if (details && typeof details === 'object') this.details = details
  }
}

// ---------- 基础工具 ----------
function isPlain(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v) }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)) }
function str(v) { return v === null || v === undefined ? '' : String(v) }
function cleanStr(v, max = 4000) { return str(v).replace(/\r\n?/g, '\n').trim().slice(0, max) }
function plainObjectOr(v, fallback) { return isPlain(v) ? v : fallback }
function round2(n) { return Math.round(Number(n) * 100) / 100 }
function clampLayoutValue(value, key) {
  const lim = LAYOUT_LIMITS[key]
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return LAYOUT_DEFAULTS[key] !== undefined ? LAYOUT_DEFAULTS[key] : 1
  const clamped = Math.max(lim.min, Math.min(lim.max, parsed))
  const snapped = Math.round(Number((clamped / lim.step).toPrecision(12))) * lim.step
  const bounded = Math.max(lim.min, Math.min(lim.max, snapped))
  return Number(bounded.toFixed(lim.step >= 1 ? 0 : (lim.step === 0.5 ? 1 : 2)))
}
function normalizeLayoutForSkills(layout) {
  const src = isPlain(layout) ? layout : {}
  const out = {
    fontSize: clampLayoutValue(src.fontSize !== undefined ? src.fontSize : LAYOUT_DEFAULTS.fontSize, 'fontSize'),
    lineHeight: clampLayoutValue(src.lineHeight !== undefined ? src.lineHeight : LAYOUT_DEFAULTS.lineHeight, 'lineHeight'),
    marginMm: clampLayoutValue(src.marginMm !== undefined ? src.marginMm : LAYOUT_DEFAULTS.marginMm, 'marginMm')
  }
  if (src.spacing !== undefined) out.spacing = clampLayoutValue(src.spacing, 'spacing')
  return out
}
function toStringArrayForSkills(value, maxItems = 200, maxLength = 2000) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const cleaned = cleanStr(entry, maxLength)
    if (!cleaned) continue
    if (seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
    if (out.length >= maxItems) break
  }
  return out
}
function normalizeItemForSkills(src, index) {
  const s = isPlain(src) ? src : {}
  const rawType = cleanStr(s.type, 40).toLowerCase()
  const type = ITEM_TYPES.includes(rawType) ? rawType : 'experience'
  const dateDash = ['—', '–', '-'].includes(cleanStr(s.dateDash, 4)) ? cleanStr(s.dateDash, 4) : ''
  return {
    id: cleanStr(s.id, 80) || `item_${index + 1}`,
    type,
    title: cleanStr(s.title, 200),
    org: cleanStr(s.org, 200),
    role: cleanStr(s.role, 200),
    start: cleanStr(s.start, 60),
    end: cleanStr(s.end, 60),
    ...(dateDash ? { dateDash } : {}),
    bullets: toStringArrayForSkills(s.bullets, 200, 2000),
    tags: toStringArrayForSkills(s.tags, 40, 80)
  }
}
function normalizeCustomItemForSkills(src, index) {
  const s = isPlain(src) ? src : {}
  const dateDash = ['—', '–', '-'].includes(cleanStr(s.dateDash, 4)) ? cleanStr(s.dateDash, 4) : ''
  return {
    id: cleanStr(s.id, 80) || `citem_${index + 1}`,
    title: cleanStr(s.title, 200),
    org: cleanStr(s.org, 200),
    role: cleanStr(s.role, 200),
    start: cleanStr(s.start, 60),
    end: cleanStr(s.end, 60),
    ...(dateDash ? { dateDash } : {}),
    bullets: toStringArrayForSkills(s.bullets, 200, 4000),
    tags: toStringArrayForSkills(s.tags, 40, 80)
  }
}
function normalizeCustomSectionForSkills(src, index) {
  const s = isPlain(src) ? src : {}
  const id = cleanStr(s.id, 80).replace(/[^\w\-]/g, '_') || `sec_${index + 1}`
  const title = cleanStr(s.title, 40)
  const items = (Array.isArray(s.items) ? s.items : []).map(normalizeCustomItemForSkills).filter((it) => it.title || it.org || it.role || it.start || it.end || it.bullets.length || it.tags.length)
  const lines = items.length ? [] : toStringArrayForSkills(s.lines, 200, 4000)
  const kind = items.length ? 'entries' : (cleanStr(s.kind, 20) === 'text' ? 'text' : 'lines')
  return { id, title, kind, lines, items }
}
export function normalizeContentForSkills(content) {
  const src = isPlain(content) ? content : {}
  const basicSrc = isPlain(src.basic) ? src.basic : {}
  const basic = {
    name: cleanStr(basicSrc.name, 300),
    title: cleanStr(basicSrc.title, 300),
    email: cleanStr(basicSrc.email, 300),
    phone: cleanStr(basicSrc.phone, 300),
    location: cleanStr(basicSrc.location, 300),
    summary: cleanStr(basicSrc.summary, 6000),
    photo: cleanStr(basicSrc.photo, 600000)
  }
  const customFields = (Array.isArray(src.customFields) ? src.customFields : [])
    .filter(isPlain)
    .map((f) => ({ label: cleanStr(f.label, 60), value: cleanStr(f.value, 300) }))
    .filter((f) => f.label || f.value)
    .slice(0, CUSTOM_FIELD_LIMIT)
  const skills = toStringArrayForSkills(src.skills, 120, 120)
  const skillLines = (Array.isArray(src.skillLines) ? src.skillLines : [])
    .filter(isPlain)
    .map((l) => ({ label: cleanStr(l.label, 80), content: cleanStr(l.content, 2000) }))
    .filter((l) => l.label || l.content)
    .slice(0, SKILL_LINE_LIMIT)
  const items = (Array.isArray(src.items) ? src.items : []).map(normalizeItemForSkills)
  const customSections = (Array.isArray(src.customSections) ? src.customSections : []).map(normalizeCustomSectionForSkills).slice(0, CUSTOM_SECTION_LIMIT)
  const customIds = new Set(customSections.map((s) => s.id))
  const order = []
  const seen = new Set()
  const pushOrder = (id) => {
    if (!id || seen.has(id)) return
    if (!SECTION_IDS.includes(id) && !customIds.has(id)) return
    seen.add(id); order.push(id)
  }
  if (Array.isArray(src.sectionOrder)) src.sectionOrder.forEach((id) => pushOrder(cleanStr(id, 80)))
  DEFAULT_SECTION_ORDER.forEach(pushOrder)
  customIds.forEach(pushOrder)
  const sectionTitles = {}
  const srcTitles = isPlain(src.sectionTitles) ? src.sectionTitles : {}
  for (const id of SECTION_IDS) sectionTitles[id] = cleanStr(srcTitles[id], 40) || DEFAULT_SECTION_TITLES[id]
  return {
    basic,
    layout: normalizeLayoutForSkills(src.layout),
    customFields,
    skills,
    skillLines,
    items,
    sectionOrder: order,
    sectionTitles,
    customSections,
    links: normalizeLinks(src.links)
  }
}
export function contentHashForSkills(content) {
  return contentHashWith(content, normalizeContentForSkills)
}
function stripPhotoForSkills(content) {
  const c = clone(normalizeContentForSkills(content))
  c.basic.photo = ''
  return c
}

// ---------- 行内格式标记与纯文本偏移 ----------
const MARKER_RE = /\[\[([^\]\n]+)\]\]/g
function markerPlain(inner) { return String(inner || '').replace(/^(?:bu|b|u|h):/, '') }
export function plainFromFormatting(raw) {
  return str(raw).replace(MARKER_RE, (_, inner) => markerPlain(inner))
}
function plainMap(raw) {
  const source = str(raw)
  const plain = []
  const map = []
  let cursor = 0
  let m
  MARKER_RE.lastIndex = 0
  const pushText = (text, rawStart) => {
    for (let i = 0; i < text.length; i += 1) {
      plain.push(text[i])
      map.push({ rawStart: rawStart + i, rawEnd: rawStart + i + 1 })
    }
  }
  while ((m = MARKER_RE.exec(source))) {
    if (m.index > cursor) pushText(source.slice(cursor, m.index), cursor)
    const inner = markerPlain(m[1])
    const innerStart = m.index + 2 + (m[1].length - inner.length)
    pushText(inner, innerStart)
    cursor = m.index + m[0].length
  }
  if (cursor < source.length) pushText(source.slice(cursor), cursor)
  return { plain: plain.join(''), map, raw: source }
}
function rawRangeForPlain(raw, start, end) {
  const pm = plainMap(raw)
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > pm.map.length || start >= end) return null
  return { rawStart: pm.map[start].rawStart, rawEnd: pm.map[end - 1].rawEnd, plain: pm.plain.slice(start, end), plainMap: pm }
}
function mapOutsideMarkers(text, fn) {
  const source = str(text)
  let out = ''
  let last = 0
  let m
  MARKER_RE.lastIndex = 0
  while ((m = MARKER_RE.exec(source))) {
    if (m.index > last) out += fn(source.slice(last, m.index))
    out += m[0]
    last = m.index + m[0].length
  }
  if (last < source.length) out += fn(source.slice(last))
  return out
}
function cleanRawText(raw, options = {}) {
  const source = str(raw)
  if (!source) return source
  let out = mapOutsideMarkers(source, (chunk) => {
    let s = chunk
    s = s.replace(/^([ \t]*)(本人[：:，,\s]*|我个人[：:，,\s]*)/, '$1')
    s = s.replace(/[ \t]+/g, ' ')
    s = s.replace(/，，+/g, '，').replace(/。。+/g, '。').replace(/；；+/g, '；').replace(/、、+/g, '、').replace(/：：+/g, '：').replace(/！！+/g, '！').replace(/？？+/g, '？')
    s = s.replace(/[ \t]+([，。；：！？、])/g, '$1')
    s = s.replace(/进行(优化|分析|调研|设计|开发|测试|复盘|整理|沟通|协调|推进)/g, '$1')
    return s
  })
  out = out.replace(/(^|\n)([ \t]*)(本人[：:，,\s]*|我个人[：:，,\s]*)/g, '$1$2')
  if (options.trim !== false) out = out.trim()
  return out
}
function countRoles(text) {
  const counts = { h: 0, bu: 0, b: 0, u: 0, legacy: 0 }
  for (const m of str(text).matchAll(MARKER_RE)) {
    const pm = m[1].match(/^(bu|b|u|h):/)
    counts[pm ? pm[1] : 'legacy'] += 1
  }
  return counts
}
function collectAllRoles(content) {
  const total = { h: 0, bu: 0, b: 0, u: 0, legacy: 0 }
  const add = (t) => { const c = countRoles(t); for (const k of Object.keys(total)) total[k] += c[k] }
  add(content.basic.summary)
  content.items.forEach((it) => it.bullets.forEach(add))
  content.skillLines.forEach((l) => add(l.content))
  content.customSections.forEach((sec) => { sec.lines.forEach(add); sec.items.forEach((it) => it.bullets.forEach(add)) })
  return total
}
function containsMarkdownOrHtml(text) {
  const s = str(text)
  return /(^|\n)\s*#{1,6}\s/.test(s) || /\*\*[^*\n]+\*\*/.test(s) || /```/.test(s) || /<\/?(?:b|strong|i|em|u|br|p|div|span|a|ul|ol|li|h[1-6])\b[^>]*>/i.test(s)
}
function numericTokens(text) {
  return (str(text).match(/\d+(?:\.\d+)?/g) || []).slice().sort()
}
function multisetSubset(afterTokens, beforeTokens) {
  const counts = new Map()
  for (const t of beforeTokens) counts.set(t, (counts.get(t) || 0) + 1)
  const newOnes = []
  for (const t of afterTokens) {
    const c = counts.get(t) || 0
    if (c <= 0) newOnes.push(t)
    else counts.set(t, c - 1)
  }
  return newOnes
}
function multisetDropped(beforeTokens, afterTokens) {
  const counts = new Map()
  for (const t of afterTokens) counts.set(t, (counts.get(t) || 0) + 1)
  const dropped = []
  for (const t of beforeTokens) {
    const c = counts.get(t) || 0
    if (c <= 0) dropped.push(t)
    else counts.set(t, c - 1)
  }
  return dropped
}
function textIncludesAny(text, terms) {
  const t = str(text).toLowerCase().replace(/\s+/g, '')
  return terms.some((term) => {
    const k = str(term).toLowerCase().replace(/\s+/g, '')
    return k && t.includes(k)
  })
}

// ---------- 目标解析（W0 targetId / 兼容 legacy fieldPath） ----------
function parseTargetId(content, targetId) {
  const rawId = str(targetId)
  if (!rawId) return { error: new SkillError('ANCHOR_INVALID', '缺少目标 targetId') }
  if (rawId === 'basic.summary') return { type: 'summaryField' }
  if (rawId === 'skills') return { type: 'skills' }
  if (rawId.startsWith('basic.')) return { error: new SkillError('PROTECTED_FIELD', `受保护字段不可修改：${rawId}`) }
  const parts = rawId.split(':')
  if (parts[0] === 'summary') {
    const idx = Number(parts[1])
    return { type: 'summaryLine', lineIndex: idx }
  }
  if (parts[0] === 'basic') {
    if (parts[1] === 'summary') return { type: 'summaryField' }
    return { error: new SkillError('PROTECTED_FIELD', `受保护字段不可修改：${rawId}`) }
  }
  if (parts[0] === 'skillline' || parts[0] === 'customfield') return { error: new SkillError('PROTECTED_FIELD', `受保护字段不可修改：${rawId}`) }
  if (parts[0] === 'item') {
    const itemId = parts[1]
    const field = parts[2]
    if (field === 'bullets') return { type: 'itemBullet', itemId, lineIndex: Number(parts[3]) }
    return { error: new SkillError('PROTECTED_FIELD', `受保护条目字段不可修改：${rawId}`) }
  }
  if (parts[0] === 'customsec') {
    const sectionId = parts[1]
    if (parts[2] === 'line') return { type: 'customLine', sectionId, lineIndex: Number(parts[3]) }
    if (parts[2] === 'item') {
      const itemId = parts[3]
      if (parts[4] === 'bullets') return { type: 'customItemBullet', sectionId, itemId, lineIndex: Number(parts[5]) }
      return { error: new SkillError('PROTECTED_FIELD', `受保护自定义条目字段不可修改：${rawId}`) }
    }
    return { error: new SkillError('PROTECTED_FIELD', `受保护自定义章节结构不可修改：${rawId}`) }
  }
  // legacy fieldPath 兼容
  if (rawId === 'basic.summary') return { type: 'summaryField' }
  let m = rawId.match(/^items\[(\d+)\]\.bullets\[(\d+)\]$/)
  if (m) return { type: 'itemBulletByIndex', itemIndex: Number(m[1]), lineIndex: Number(m[2]) }
  m = rawId.match(/^items\[(\d+)\]\.bullets$/)
  if (m) return { type: 'itemBulletsByIndex', itemIndex: Number(m[1]) }
  m = rawId.match(/^customSections\[(\d+)\]\.lines\[(\d+)\]$/)
  if (m) return { type: 'customLineByIndex', sectionIndex: Number(m[1]), lineIndex: Number(m[2]) }
  m = rawId.match(/^customSections\[(\d+)\]\.items\[(\d+)\]\.bullets\[(\d+)\]$/)
  if (m) return { type: 'customItemBulletByIndex', sectionIndex: Number(m[1]), itemIndex: Number(m[2]), lineIndex: Number(m[3]) }
  return { error: new SkillError('ANCHOR_INVALID', `无法解析目标：${rawId}`) }
}
function findItem(content, itemId) {
  for (let i = 0; i < content.items.length; i += 1) {
    if (content.items[i].id === itemId) return { item: content.items[i], kind: 'item', sectionId: content.items[i].type }
  }
  for (const sec of content.customSections) {
    for (const it of sec.items) {
      if (it.id === itemId) return { item: it, kind: 'customItem', sectionId: `custom:${sec.id}`, customSectionId: sec.id }
    }
  }
  return null
}
function resolveTarget(content, targetId) {
  const parsed = parseTargetId(content, targetId)
  if (parsed.error) throw parsed.error
  if (parsed.type === 'summaryField') {
    return {
      targetId: 'basic.summary', type: 'summaryField', sectionId: 'summary', field: 'summary',
      get: () => content.basic.summary,
      set: (v) => { content.basic.summary = v }
    }
  }
  if (parsed.type === 'summaryLine') {
    const lines = content.basic.summary.split('\n')
    if (parsed.lineIndex < 0 || parsed.lineIndex >= lines.length) throw new SkillError('ANCHOR_NOT_FOUND', `摘要行不存在：${parsed.lineIndex}`)
    return {
      targetId: `summary:${parsed.lineIndex}`, type: 'summaryLine', sectionId: 'summary', field: 'summary', lineIndex: parsed.lineIndex,
      get: () => lines[parsed.lineIndex],
      set: (v) => { const next = content.basic.summary.split('\n'); next[parsed.lineIndex] = v; content.basic.summary = next.join('\n') }
    }
  }
  if (parsed.type === 'itemBullet' || parsed.type === 'itemBulletByIndex') {
    const found = parsed.type === 'itemBullet' ? findItem(content, parsed.itemId) : (content.items[parsed.itemIndex] ? { item: content.items[parsed.itemIndex], kind: 'item', sectionId: content.items[parsed.itemIndex].type } : null)
    if (!found) throw new SkillError('ANCHOR_NOT_FOUND', `条目不存在：${parsed.itemId || parsed.itemIndex}`)
    const lineIndex = parsed.lineIndex
    if (lineIndex < 0 || lineIndex >= found.item.bullets.length) throw new SkillError('ANCHOR_NOT_FOUND', `要点不存在：${lineIndex}`)
    const targetId = found.kind === 'customItem' ? `customsec:${found.customSectionId}:item:${found.item.id}:bullets:${lineIndex}` : `item:${found.item.id}:bullets:${lineIndex}`
    return {
      targetId, type: 'bullet', itemId: found.item.id, sectionId: found.sectionId, customSectionId: found.customSectionId || null, field: 'bullets', lineIndex,
      get: () => found.item.bullets[lineIndex],
      set: (v) => { found.item.bullets[lineIndex] = v }
    }
  }
  if (parsed.type === 'customLine' || parsed.type === 'customLineByIndex') {
    const sec = parsed.type === 'customLine' ? content.customSections.find((s) => s.id === parsed.sectionId) : content.customSections[parsed.sectionIndex]
    if (!sec) throw new SkillError('ANCHOR_NOT_FOUND', `自定义章节不存在：${parsed.sectionId || parsed.sectionIndex}`)
    if (parsed.lineIndex < 0 || parsed.lineIndex >= sec.lines.length) throw new SkillError('ANCHOR_NOT_FOUND', `自定义行不存在：${parsed.lineIndex}`)
    return {
      targetId: `customsec:${sec.id}:line:${parsed.lineIndex}`, type: 'customLine', sectionId: `custom:${sec.id}`, customSectionId: sec.id, field: 'lines', lineIndex: parsed.lineIndex,
      get: () => sec.lines[parsed.lineIndex],
      set: (v) => { sec.lines[parsed.lineIndex] = v }
    }
  }
  if (parsed.type === 'customItemBullet' || parsed.type === 'customItemBulletByIndex') {
    let sec = null
    let item = null
    if (parsed.type === 'customItemBullet') {
      sec = content.customSections.find((s) => s.id === parsed.sectionId)
      item = sec && sec.items.find((it) => it.id === parsed.itemId)
    } else {
      sec = content.customSections[parsed.sectionIndex]
      item = sec && sec.items[parsed.itemIndex]
    }
    if (!sec || !item) throw new SkillError('ANCHOR_NOT_FOUND', '自定义条目不存在')
    if (parsed.lineIndex < 0 || parsed.lineIndex >= item.bullets.length) throw new SkillError('ANCHOR_NOT_FOUND', `自定义要点不存在：${parsed.lineIndex}`)
    return {
      targetId: `customsec:${sec.id}:item:${item.id}:bullets:${parsed.lineIndex}`, type: 'bullet', itemId: item.id, sectionId: `custom:${sec.id}`, customSectionId: sec.id, field: 'bullets', lineIndex: parsed.lineIndex,
      get: () => item.bullets[parsed.lineIndex],
      set: (v) => { item.bullets[parsed.lineIndex] = v }
    }
  }
  if (parsed.type === 'itemBulletsByIndex') {
    const item = content.items[parsed.itemIndex]
    if (!item) throw new SkillError('ANCHOR_NOT_FOUND', '条目不存在')
    return {
      targetId: `item:${item.id}:bullets`, type: 'bulletsArray', itemId: item.id, sectionId: item.type, field: 'bullets',
      get: () => item.bullets,
      set: (v) => { item.bullets = v }
    }
  }
  if (parsed.type === 'skills') {
    return {
      targetId: 'skills', type: 'skills', sectionId: 'skills', field: 'skills',
      get: () => content.skills,
      set: (v) => { content.skills = v }
    }
  }
  throw new SkillError('ANCHOR_INVALID', `不支持的目标：${targetId}`)
}

// ---------- 范围规范化与锚点解析 ----------
export function normalizeScopeForSkills(scope, content) {
  const src = isPlain(scope) ? scope : {}
  let kind = str(src.kind) || 'resume'
  if (kind === 'whole') kind = 'resume'
  if (kind === 'selection') kind = 'range'
  if (!['resume', 'section', 'item', 'range', 'field'].includes(kind)) throw new SkillError('INVALID_REQUEST', `不支持的 scope.kind：${kind}`)
  const out = { ...src, kind }
  if (kind === 'section') {
    const sid = str(src.sectionId || src.section || '')
    if (!sid) throw new SkillError('INVALID_REQUEST', 'section 范围缺少 sectionId')
    out.sectionId = sid
  }
  if (kind === 'item') {
    const itemId = str(src.itemId || '')
    if (!itemId) throw new SkillError('INVALID_REQUEST', 'item 范围缺少 itemId')
    out.itemId = itemId
    if (src.customSectionId) out.customSectionId = src.customSectionId
  }
  if (kind === 'field') {
    if (!src.targetId && src.fieldPath) out.targetId = src.fieldPath
    if (!out.targetId) throw new SkillError('INVALID_REQUEST', 'field 范围缺少 targetId')
  }
  if (kind === 'range') {
    let segs = Array.isArray(src.segments) ? src.segments : []
    if (!segs.length && src.fieldPath) {
      segs = [{
        targetId: src.targetId || src.fieldPath, fieldPath: src.fieldPath,
        start: src.start, end: src.end, text: src.text, quote: src.quote,
        beforeContext: src.beforeContext, afterContext: src.afterContext,
        occurrence: src.occurrence
      }]
    }
    if (!segs.length) throw new SkillError('INVALID_REQUEST', 'range 范围缺少 segments')
    out.segments = segs.map((seg) => normalizeSegmentForSkills(seg, content))
    const itemIds = new Set(out.segments.map((s) => {
      if (s.itemId) return s.itemId
      const m = /^item:([^:]+):/.exec(s.targetId || '')
      return m ? m[1] : ''
    }).filter(Boolean))
    const targetIds = new Set(out.segments.map((s) => s.targetId).filter(Boolean))
    const sectionIds = new Set(out.segments.map((s) => s.sectionId).filter(Boolean))
    out.multiItem = Boolean(src.multiItem) || itemIds.size > 1 || sectionIds.size > 1
    out.multiField = Boolean(src.multiField) || targetIds.size > 1
  }
  return out
}
function normalizeSegmentForSkills(seg, content) {
  const s = isPlain(seg) ? seg : {}
  const targetId = str(s.targetId || s.fieldPath || '')
  if (!targetId) throw new SkillError('ANCHOR_INVALID', '选区缺少 targetId')
  let start = Number(s.start)
  let end = Number(s.end)
  let quote = typeof s.quote === 'string' ? s.quote : (typeof s.text === 'string' ? s.text : '')
  // 兼容旧 raw 偏移：若 raw[start:end] 恰好等于 text，则换算为纯文本偏移
  let rawTarget = null
  try { rawTarget = resolveTarget(content, targetId) } catch { rawTarget = null }
  if (rawTarget && typeof s.text === 'string' && s.text) {
    const raw = str(rawTarget.get())
    if (raw.slice(start, end) === s.text && plainFromFormatting(raw).slice(start, end) !== s.text) {
      const pm = plainMap(raw)
      let plainStart = 0
      let plainEnd = 0
      for (let i = 0; i < pm.map.length; i += 1) {
        if (pm.map[i].rawEnd <= start) plainStart = i + 1
        if (pm.map[i].rawEnd <= end) plainEnd = i + 1
      }
      start = plainStart; end = plainEnd; quote = s.text
    }
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) throw new SkillError('ANCHOR_INVALID', '选区偏移无效')
  return {
    targetId,
    itemId: s.itemId || null,
    sectionId: s.sectionId || null,
    field: s.field || null,
    lineIndex: s.lineIndex,
    start,
    end,
    quote,
    prefix: typeof s.prefix === 'string' ? s.prefix : (typeof s.beforeContext === 'string' ? s.beforeContext.slice(-24) : ''),
    suffix: typeof s.suffix === 'string' ? s.suffix : (typeof s.afterContext === 'string' ? s.afterContext.slice(0, 24) : ''),
    occurrence: s.occurrence === undefined || s.occurrence === null ? null : Number(s.occurrence),
    multiItem: Boolean(s.multiItem),
    multiField: Boolean(s.multiField)
  }
}
function resolveSegment(content, seg) {
  const desc = resolveTarget(content, seg.targetId)
  if (desc.type === 'skills') throw new SkillError('ANCHOR_CROSS_SCOPE', '选区不能作用于技能数组')
  const raw = str(desc.get())
  const pm = plainMap(raw)
  const plain = pm.plain
  let start = seg.start
  let end = seg.end
  let quote = seg.quote || plain.slice(start, end)
  const slice = plain.slice(start, end)
  if (quote && slice !== quote) {
    const positions = []
    let from = 0
    while (true) {
      const idx = plain.indexOf(quote, from)
      if (idx < 0) break
      positions.push(idx)
      from = idx + Math.max(1, quote.length)
    }
    let candidates = positions
    if (seg.prefix) candidates = candidates.filter((p) => plain.slice(Math.max(0, p - seg.prefix.length), p) === seg.prefix)
    if (seg.suffix) candidates = candidates.filter((p) => plain.slice(p + quote.length, p + quote.length + seg.suffix.length) === seg.suffix)
    if (positions.length === 0) throw new SkillError('ANCHOR_NOT_FOUND', `选区文本不存在：${quote}`)
    if (seg.occurrence !== null && seg.occurrence >= 0 && seg.occurrence < positions.length) {
      const p = positions[seg.occurrence]
      const ctxOk = (!seg.prefix || plain.slice(Math.max(0, p - seg.prefix.length), p) === seg.prefix) && (!seg.suffix || plain.slice(p + quote.length, p + quote.length + seg.suffix.length) === seg.suffix)
      if (ctxOk) candidates = [p]
    }
    if (candidates.length !== 1) throw new SkillError(candidates.length > 1 ? 'ANCHOR_AMBIGUOUS' : 'ANCHOR_NOT_FOUND', candidates.length > 1 ? '选区文本存在多处匹配，无法消歧' : '选区文本与上下文不匹配')
    start = candidates[0]; end = start + quote.length
  }
  if (start < 0 || end > plain.length || start >= end) throw new SkillError('ANCHOR_INVALID', '选区偏移超出字段长度')
  const occurrenceCount = quote ? plain.slice(0, start).split(quote).length - 1 : 0
  if (seg.occurrence === null && !seg.prefix && !seg.suffix && quote) {
    const total = plain.split(quote).length - 1
    if (total > 1) throw new SkillError('ANCHOR_AMBIGUOUS', '选区文本存在多处匹配，缺少上下文或出现序号无法消歧')
  }
  if (seg.occurrence !== null && seg.occurrence >= 0 && occurrenceCount !== seg.occurrence) {
    const total = quote ? plain.split(quote).length - 1 : 1
    if (total > 1) throw new SkillError('ANCHOR_AMBIGUOUS', '选区出现序号与文本不一致')
  }
  if (!quote) quote = plain.slice(start, end)
  const mapped = rawRangeForPlain(raw, start, end)
  if (!mapped) throw new SkillError('ANCHOR_INVALID', '选区偏移映射失败')
  return { ...seg, desc, raw, plain, start, end, quote, rawStart: mapped.rawStart, rawEnd: mapped.rawEnd, plainMap: pm }
}
function resolveRange(content, scope) {
  const segments = scope.segments.map((seg) => resolveSegment(content, seg))
  return segments
}
function rangeTouchesLocks(segments, lockState) {
  for (const seg of segments) {
    if (lockState.itemIds.has(seg.itemId) || lockState.sectionIds.has(seg.sectionId) || lockState.targetIds.has(seg.targetId)) return true
    const ranges = lockState.rangeTargets.get(seg.targetId)
    if (ranges && ranges.some((r) => seg.start < r.end && seg.end > r.start)) return true
  }
  return false
}

// ---------- 锁定解析 ----------
function buildLockState(content, locks) {
  const state = {
    itemIds: new Set(),
    sectionIds: new Set(),
    targetIds: new Set(),
    rangeTargets: new Map(),
    all: Array.isArray(locks) ? locks : []
  }
  const addRange = (targetId, start, end) => {
    if (!targetId || !Number.isInteger(start) || !Number.isInteger(end)) return
    if (!state.rangeTargets.has(targetId)) state.rangeTargets.set(targetId, [])
    state.rangeTargets.get(targetId).push({ start, end })
  }
  const addLock = (lock) => {
    if (!isPlain(lock)) return
    const anchor = isPlain(lock.anchor) ? lock.anchor : lock
    const kind = str(lock.kind || anchor.kind)
    if (kind === 'item') { if (anchor.itemId) state.itemIds.add(anchor.itemId); if (anchor.customSectionId) state.sectionIds.add(`custom:${anchor.customSectionId}`) }
    else if (kind === 'section') { if (anchor.sectionId) state.sectionIds.add(anchor.sectionId) }
    else if (kind === 'field') { if (anchor.targetId) state.targetIds.add(anchor.targetId) }
    else if (kind === 'range') {
      for (const seg of Array.isArray(anchor.segments) ? anchor.segments : []) {
        if (seg && seg.targetId) addRange(seg.targetId, Number(seg.start), Number(seg.end))
      }
    }
  }
  if (Array.isArray(locks)) locks.forEach(addLock)
  else if (isPlain(locks)) {
    // 兼容旧简化形状 { itemIds, sectionIds, selections }
    ;(Array.isArray(locks.itemIds) ? locks.itemIds : []).forEach((id) => state.itemIds.add(id))
    ;(Array.isArray(locks.sectionIds) ? locks.sectionIds : []).forEach((id) => state.sectionIds.add(id))
    ;(Array.isArray(locks.selections) ? locks.selections : []).forEach((sel) => addRange(sel.targetId || sel.fieldPath, Number(sel.start), Number(sel.end)))
  }
  return state
}
function isLineLocked(lockState, targetId, itemId, sectionId) {
  if (!lockState) return false
  if (itemId && lockState.itemIds.has(itemId)) return true
  if (sectionId && lockState.sectionIds.has(sectionId)) return true
  if (targetId && lockState.targetIds.has(targetId)) return true
  if (targetId && lockState.rangeTargets.has(targetId)) return true
  return false
}

// ---------- 岗位分类、关键词与推荐 ----------
const ROLE_KEYWORDS = {
  'ai-product': ['AI产品', 'AI 产品', '大模型', 'LLM', 'AIGC', 'Agent', '智能体', 'RAG', 'Prompt', '提示词', '知识库', '评测', '多模态', 'AI应用', 'AI 应用', '人工智能产品', '产品经理', '需求分析', 'PRD', '原型', '用户研究', '上线'],
  product: ['产品经理', '产品助理', '产品专员', '产品策划', 'B端产品', 'C端产品', 'B 端', 'C 端', '需求分析', '需求调研', '原型', 'PRD', 'Axure', 'Figma', '用户研究', '竞品分析', '优先级', '版本', '迭代', '上线'],
  operations: ['运营', '增长', '内容运营', '用户运营', '活动运营', '社群', '新媒体', '渠道', '投放', '直播', '拉新', '留存', '转化', '复购', '活动策划', '数据复盘', 'SOP', '复盘', '电商'],
  engineering: ['开发', '工程师', '前端', '后端', '全栈', '客户端', '测试开发', '架构', 'Java', 'Python', 'Go', 'Node', 'React', 'Vue', 'Spring', 'MySQL', 'Redis', 'Docker', 'Kubernetes', '微服务', '分布式', '接口', '性能优化', '数据库', '缓存'],
  analytics: ['数据分析', '商业分析', '经营分析', 'BI', '数据科学', '策略分析', 'SQL', 'Excel', '指标', '口径', '看板', '报表', '建模', '统计', '漏斗', 'A/B', '归因', '预测', '用户分析', '留存'],
  education: ['教师', '老师', '教研', '讲师', '培训', '课程', '教案', '学科', '班主任', '教务', '教育', '学生', '课堂', '评价', '考试', '题库', '校区', '家长', '教学', '作业设计', '学情'],
  unrelated: ['转行', '跨行', '无相关经验', '未关联'],
  unknown: []
}
const TECH_TERMS = [
  'JavaScript', 'TypeScript', 'Node.js', 'React', 'Vue', 'Angular', 'Python', 'Java', 'Go', 'Rust', 'C++', 'C#', 'PHP', 'Kotlin', 'Swift',
  'SQL', 'MySQL', 'PostgreSQL', 'MongoDB', 'Redis', 'Elasticsearch', 'Docker', 'Kubernetes', 'K8s', 'Linux', 'Git', 'Spring', 'Spring Boot',
  'Django', 'Flask', 'FastAPI', 'Express', 'Koa', 'Flutter', '小程序', '微信小程序', '数据分析', '数据挖掘', '机器学习', '深度学习', 'NLP',
  '大模型', 'LLM', 'Prompt', 'RAG', 'Agent', 'TensorFlow', 'PyTorch', 'Pandas', 'NumPy', 'Spark', 'Hadoop', '产品设计', '产品经理',
  '需求分析', '原型设计', 'Axure', 'Figma', 'Sketch', '用户研究', '竞品分析', '项目管理', '敏捷开发', 'Scrum', '运营', '市场营销',
  '自动化测试', '性能优化', '微服务', '分布式', '高并发', '架构设计', 'DevOps', 'GraphQL', 'RESTful', 'PRD', 'SQL', 'Excel', 'BI', 'A/B', 'SOP'
]
function dedupeStrings(list) {
  const out = []
  const seen = new Set()
  for (const item of Array.isArray(list) ? list : []) {
    const v = cleanStr(item, 120)
    if (!v) continue
    const k = v.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k); out.push(v)
  }
  return out
}
function jobText(job) {
  if (typeof job === 'string') return job
  if (!isPlain(job)) return ''
  const parsed = isPlain(job.parsed) ? job.parsed : {}
  return [
    job.title, job.company, job.jdText,
    ...(Array.isArray(parsed.skills) ? parsed.skills : []),
    ...(Array.isArray(parsed.keywords) ? parsed.keywords : []),
    ...(Array.isArray(parsed.requirements) ? parsed.requirements : [])
  ].filter(Boolean).join('\n')
}
function scoreRoleText(text, keywords) {
  const t = str(text).toLowerCase()
  let score = 0
  for (const kw of keywords) {
    const k = kw.toLowerCase()
    if (k && t.includes(k)) score += 1
  }
  return score
}
export function classifyJobCategory(input, options = {}) {
  if (typeof input === 'string') {
    if (ROLE_CATEGORIES.includes(input)) return input
    if (input === 'ai_product') return 'ai-product'
    if (input === 'development') return 'engineering'
    if (input === 'analysis') return 'analytics'
    if (input === 'general') return 'unknown'
  }
  const explicit = isPlain(input) && typeof input.jobCategory === 'string' ? input.jobCategory : (options.jobCategory || '')
  if (explicit) {
    if (ROLE_CATEGORIES.includes(explicit)) return explicit
    const mapped = { ai_product: 'ai-product', development: 'engineering', analysis: 'analytics', general: 'unknown', 'ai产品': 'ai-product', '开发': 'engineering', '分析': 'analytics', '未关联': 'unrelated', '教育': 'education', '运营': 'operations', '产品': 'product' }[explicit]
    if (mapped) return mapped
  }
  const job = isPlain(input) ? input : {}
  const title = str(job.title)
  const parsed = isPlain(job.parsed) ? job.parsed : {}
  const parsedText = [...(Array.isArray(parsed.skills) ? parsed.skills : []), ...(Array.isArray(parsed.keywords) ? parsed.keywords : []), ...(Array.isArray(parsed.requirements) ? parsed.requirements : [])].join('\n')
  const jd = str(job.jdText)
  let best = 'unknown'
  let bestScore = 0
  for (const role of ['ai-product', 'product', 'operations', 'engineering', 'analytics', 'education', 'unrelated']) {
    const kws = ROLE_KEYWORDS[role]
    const score = scoreRoleText(title, kws) * 5 + scoreRoleText(parsedText, kws) * 3 + scoreRoleText(jd, kws) * 1
    if (score > bestScore) { bestScore = score; best = role }
  }
  if (bestScore <= 0) return 'unknown'
  return best
}
function contentEvidenceText(content) {
  const c = normalizeContentForSkills(content)
  return [
    ...c.skills,
    ...c.skillLines.map((l) => `${l.label} ${l.content}`),
    ...c.items.flatMap((it) => [it.title, it.role, ...it.bullets, ...it.tags]),
    ...c.customSections.flatMap((sec) => [...sec.lines, ...sec.items.flatMap((it) => [it.title, it.role, ...it.bullets])])
  ].join('\n')
}
function contentMatchesRole(content, category) {
  if (!content || category === 'unknown' || category === 'unrelated') return true
  const kws = ROLE_KEYWORDS[category] || []
  if (!kws.length) return true
  const text = contentEvidenceText(content)
  if (!text.trim()) return true
  return scoreRoleText(text, kws) > 0
}
export function inferContentType(scope, content) {
  const s = isPlain(scope) ? scope : {}
  const explicit = str(s.contentType)
  if (CONTENT_TYPES.includes(explicit)) return explicit
  let kind = str(s.kind) || 'resume'
  if (kind === 'whole') kind = 'resume'
  if (kind === 'selection') kind = 'range'
  const c = content ? normalizeContentForSkills(content) : null
  if (kind === 'resume') return 'mixed'
  if (kind === 'section') {
    const sid = str(s.sectionId || s.section || '')
    if (SECTION_IDS.includes(sid)) return sid
    if (sid.startsWith('custom:')) return 'mixed'
    return 'mixed'
  }
  if (kind === 'item') {
    if (c) {
      const found = findItem(c, str(s.itemId))
      if (found) return found.item.type
    }
    return 'experience'
  }
  if (kind === 'range') {
    const seg = (Array.isArray(s.segments) && s.segments[0]) || s
    const tid = str(seg.targetId || seg.fieldPath || '')
    if (tid === 'basic.summary' || tid.startsWith('summary:')) return 'summary'
    if (tid === 'skills') return 'skills'
    if (tid.startsWith('item:')) {
      const id = tid.split(':')[1]
      if (c) { const found = findItem(c, id); if (found) return found.item.type }
      return 'experience'
    }
    if (tid.startsWith('customsec:')) return 'mixed'
    return 'mixed'
  }
  if (kind === 'field') {
    const tid = str(s.targetId || s.fieldPath || '')
    if (tid === 'basic.summary' || tid.startsWith('summary:')) return 'summary'
    if (tid.startsWith('item:')) {
      const id = tid.split(':')[1]
      if (c) { const found = findItem(c, id); if (found) return found.item.type }
    }
    return 'experience'
  }
  return 'mixed'
}
function scopeVolume(content, scope) {
  const c = normalizeContentForSkills(content)
  let text = ''
  const add = (s) => { text += str(s) + '\n' }
  if (scope.kind === 'resume') {
    add(c.basic.summary)
    c.skills.forEach(add)
    c.items.forEach((it) => { add(it.title); add(it.org); it.bullets.forEach(add) })
    c.customSections.forEach((sec) => { sec.lines.forEach(add); sec.items.forEach((it) => it.bullets.forEach(add)) })
  } else if (scope.kind === 'section') {
    if (scope.sectionId === 'summary') add(c.basic.summary)
    else if (scope.sectionId === 'skills') { c.skills.forEach(add); c.skillLines.forEach((l) => add(l.content)) }
    else if (SECTION_IDS.includes(scope.sectionId)) c.items.filter((it) => it.type === scope.sectionId).forEach((it) => { add(it.title); it.bullets.forEach(add) })
    else if (scope.sectionId.startsWith('custom:')) { const sec = c.customSections.find((x) => x.id === scope.sectionId.slice(7)); if (sec) { sec.lines.forEach(add); sec.items.forEach((it) => it.bullets.forEach(add)) } }
  } else if (scope.kind === 'item') {
    const found = findItem(c, scope.itemId)
    if (found) { add(found.item.title); found.item.bullets.forEach(add) }
  } else if (scope.kind === 'range') {
    add((scope.segments || []).map((s) => s.quote || s.text || '').join(''))
  }
  return text.length
}
function normalizeScopeKind(scope) {
  let kind = str(isPlain(scope) ? scope.kind : '') || 'resume'
  if (kind === 'whole') kind = 'resume'
  if (kind === 'selection') kind = 'range'
  return kind
}
function recommendScoreBase(category, scope, contentType, ctx) {
  const kind = normalizeScopeKind(scope)
  const hasJob = ctx.hasJob
  const overflow = Boolean(ctx.overflow)
  const volumeLarge = ctx.volumeLarge
  const hasNumbers = ctx.hasNumbers
  const hasClaims = Boolean(ctx.hasClaims)
  const hasLocks = ctx.lockedCount > 0
  const base = {}
  const set = (id, v) => { base[id] = v }
  if (kind === 'resume') {
    set('S01', 100); set('S02', 95); set('S05', 85); set('S06', 80); set('S03', 55); set('S04', 0)
  } else if (kind === 'section') {
    if (contentType === 'summary') { set('S01', 95); set('S02', 90); set('S05', 82); set('S04', 88); set('S06', 70); set('S03', 0) }
    else if (contentType === 'skills') { set('S02', 95); set('S05', 88); set('S01', 85); set('S06', 65); set('S04', 0); set('S03', 0) }
    else if (contentType === 'education') { set('S01', 102); set('S04', 96); set('S05', 84); set('S02', 82); set('S06', 66); set('S03', 68) }
    else if (contentType === 'project') { set('S02', 95); set('S03', 92); set('S05', 86); set('S01', 85); set('S04', 70); set('S06', 70) }
    else { set('S02', 92); set('S03', 90); set('S01', 88); set('S05', 85); set('S04', 70); set('S06', 70) }
  } else if (kind === 'item') {
    if (contentType === 'education') { set('S05', 92); set('S04', 94); set('S02', 82); set('S06', 68); set('S01', 60); set('S03', 55) }
    else if (contentType === 'project') { set('S03', 100); set('S02', 92); set('S04', 96); set('S05', 86); set('S01', 62); set('S06', 66) }
    else { set('S03', 100); set('S02', 90); set('S04', 96); set('S05', 86); set('S01', 62); set('S06', 66) }
  } else if (kind === 'range' || kind === 'field') {
    set('S04', 100); set('S05', 88); set('S03', 78); set('S02', hasJob ? 80 : 0); set('S01', 58); set('S06', 0)
  }
  // 角色修正
  const roleMods = {
    'ai-product': { S01: 4, S02: 18, S03: 10, S04: 0, S05: 8, S06: 2 },
    product: { S01: 10, S02: 15, S03: 8, S04: 0, S05: 6, S06: 2 },
    operations: { S01: 8, S02: 12, S03: 4, S04: 0, S05: 6, S06: 8 },
    engineering: { S01: 0, S02: 8, S03: 15, S04: 0, S05: 10, S06: 6 },
    analytics: { S01: 0, S02: 12, S03: 10, S04: 0, S05: 14, S06: 4 },
    unrelated: { S01: 8, S02: 18, S03: -6, S04: 0, S05: 10, S06: -4 },
    education: { S01: 10, S02: 4, S03: 8, S04: 8, S05: 8, S06: 4 },
    unknown: {}
  }
  const mods = roleMods[category] || {}
  for (const id of Object.keys(base)) base[id] += mods[id] || 0
  // 上下文修正
  if (hasJob) base.S02 = (base.S02 || 0) + 12
  if (overflow) base.S06 = (base.S06 || 0) + 25
  if (kind === 'range' || kind === 'field') base.S04 = (base.S04 || 0) + 25
  if (kind === 'range' && ctx.parentType && ['experience', 'project', 'education'].includes(ctx.parentType)) base.S03 = (base.S03 || 0) + 8
  if (hasLocks) {
    base.S05 = (base.S05 || 0) + 12
    base.S01 = (base.S01 || 0) - 8
    base.S03 = (base.S03 || 0) - 8
    base.S04 = (base.S04 || 0) - 8
    base.S06 = (base.S06 || 0) - 4
  }
  if (ctx.targetEmpty) {
    base.S05 = (base.S05 || 0) + 5
    base.S02 = (base.S02 || 0) + 5
    base.S01 = (base.S01 || 0) - 15
    base.S03 = (base.S03 || 0) - 15
    base.S04 = (base.S04 || 0) - 15
    base.S06 = (base.S06 || 0) - 15
  }
  if (!hasNumbers && ['experience', 'project', 'education'].includes(contentType)) {
    base.S03 = (base.S03 || 0) + 8
    base.S05 = (base.S05 || 0) + 6
    base.S02 = (base.S02 || 0) + 4
  }
  if (hasNumbers) { base.S02 = (base.S02 || 0) + 4; base.S05 = (base.S05 || 0) + 4 }
  if (hasClaims) base.S05 = (base.S05 || 0) + 15
  if (contentType === 'education') {
    base.S03 = (base.S03 || 0) - 20
    base.S05 = (base.S05 || 0) + 10
    base.S02 = (base.S02 || 0) + 2
    base.S04 = (base.S04 || 0) + 4
  }
  return base
}
function skillApplicable(id, kind, contentType, ctx) {
  if (id === 'S07' || id === 'S08') return false
  if (id === 'S02' && !ctx.hasJob) return false
  if (id === 'S01') {
    if (kind === 'resume' || kind === 'section' || kind === 'item') return true
    if (kind === 'range') return ctx.multiSegment || ctx.multiItem || ctx.multiField
    return false
  }
  if (id === 'S02') return ['resume', 'section', 'item', 'range', 'field'].includes(kind)
  if (id === 'S03') {
    if (!['experience', 'project', 'education', 'mixed'].includes(contentType)) return false
    return kind === 'item' || kind === 'section' || kind === 'resume' || kind === 'range'
  }
  if (id === 'S04') {
    if (kind === 'range' || kind === 'field' || kind === 'item') return ['summary', 'experience', 'project', 'education', 'mixed'].includes(contentType)
    if (kind === 'section') return contentType === 'summary' || contentType === 'education'
    return false
  }
  if (id === 'S05') return true
  if (id === 'S06') return ['resume', 'section', 'item'].includes(kind)
  return false
}
export function recommendSkills(input = {}, options = {}) {
  const src = isPlain(input) ? input : {}
  const content = isPlain(src.content) ? normalizeContentForSkills(src.content) : null
  const scopeRaw = isPlain(src.scope) ? src.scope : { kind: 'resume' }
  const kind = normalizeScopeKind(scopeRaw)
  const job = isPlain(src.job) ? src.job : null
  const jobId = src.jobId !== undefined && src.jobId !== null && src.jobId !== '' ? String(src.jobId) : ''
  const hasJob = Boolean(jobId || job || src.hasJob === true)
  let category = classifyJobCategory(src.jobCategory || job || { title: src.jobTitle || '' }, { jobCategory: src.jobCategory })
  if (content && category !== 'unknown' && category !== 'unrelated' && !contentMatchesRole(content, category)) category = 'unrelated'
  const contentType = inferContentType({ ...scopeRaw, contentType: src.contentType }, content)
  const overflow = src.overflow === true || (isPlain(src.pagination) && Number(src.pagination.pageCount) > Number(src.pagination.targetPages || 1))
  const volume = content ? scopeVolume(content, { ...scopeRaw, kind }) : 0
  const volumeLarge = volume >= 30
  const hasNumbers = content ? /\d/.test([content.basic.summary, ...content.items.flatMap((it) => it.bullets), ...content.customSections.flatMap((s) => [...s.lines, ...s.items.flatMap((it) => it.bullets)])].join(' ')) : false
  const hasClaims = Boolean(src.hasClaims || (Array.isArray(src.claims) && src.claims.length) || (isPlain(src.claims) && Array.isArray(src.claims.claims) && src.claims.claims.length))
  const locks = src.locks
  const lockedCount = Array.isArray(locks) ? locks.length : (isPlain(locks) ? ((locks.itemIds || []).length + (locks.sectionIds || []).length + (locks.selections || []).length) : 0)
  const targetEmpty = content ? (kind === 'resume' ? !content.basic.summary && !content.skills.length && !content.items.length && !content.customSections.length : kind === 'section' ? (contentType === 'summary' ? !content.basic.summary : contentType === 'skills' ? !content.skills.length : contentType === 'education' || contentType === 'experience' || contentType === 'project' ? !content.items.some((it) => it.type === contentType) : false) : false) : false
  const parentType = kind === 'range' || kind === 'field' ? inferContentType(scopeRaw, content) : ''
  const ctx = {
    hasJob, overflow, volumeLarge, hasNumbers, hasClaims, lockedCount, targetEmpty,
    parentType: ['experience', 'project', 'education'].includes(parentType) ? parentType : '',
    multiSegment: Array.isArray(scopeRaw.segments) && scopeRaw.segments.length > 1,
    multiItem: Boolean(scopeRaw.multiItem),
    multiField: Boolean(scopeRaw.multiField)
  }
  // 受保护内容：identity/links 或受保护字段选区
  const protectedTarget = src.contentType === 'identity' || src.contentType === 'links' || (kind === 'range' && (String((scopeRaw.segments && scopeRaw.segments[0] && (scopeRaw.segments[0].targetId || scopeRaw.segments[0].fieldPath)) || '').match(/^basic\.(?!summary$)|^skillline:|^customfield:|:title$|:org$|:role$|:start$|:end$/)))
  const tieOrder = { S02: 6, S03: 5, S05: 4, S06: 3, S01: 2, S04: 1 }
  let ids = []
  let readOnly = false
  if (protectedTarget) {
    readOnly = true
    ids = ['S05', 'S01', 'S06']
    if (hasJob) ids.splice(1, 0, 'S02')
  } else {
    const base = recommendScoreBase(category, scopeRaw, contentType, ctx)
    const entries = []
    for (const id of Object.keys(base)) {
      if (!skillApplicable(id, kind, contentType, ctx)) continue
      let score = base[id]
      if (id === 'S06' && !overflow && !volumeLarge) continue
      if (id === 'S01' && kind === 'range' && !ctx.multiSegment && !ctx.multiItem && !ctx.multiField) score = 58
      entries.push([id, score])
    }
    entries.sort((a, b) => (b[1] - a[1]) || ((tieOrder[b[0]] || 0) - (tieOrder[a[0]] || 0)))
    const minScore = 70
    for (const [id, score] of entries) {
      if (ids.length >= 4) break
      if (score >= minScore) ids.push(id)
    }
    // 兜底补齐到 3 个（不使用 S07/S08）
    const fallbackPool = ['S05', 'S01', 'S06', 'S04', 'S03', 'S02']
    for (const id of fallbackPool) {
      if (ids.length >= 3) break
      if (ids.includes(id)) continue
      if (id === 'S02' && !hasJob) continue
      if (!skillApplicable(id, kind, contentType, ctx) && id !== 'S01' && id !== 'S06') continue
      ids.push(id)
    }
    if (ids.length > 4) ids = ids.slice(0, 4)
  }
  const byId = Object.fromEntries(SKILLS.map((s) => [s.id, s]))
  const recs = ids.map((id, index) => {
    const def = byId[id] || { name: id }
    const score = protectedTarget ? 0.9 - index * 0.05 : round2(Math.max(0.05, Math.min(0.99, (id === 'S05' && hasNumbers ? 0.85 : 0.8) - index * 0.06)))
    return {
      skillId: id,
      name: def.name || id,
      reason: recommendReason(id, { kind, contentType, category, hasJob, overflow, protectedTarget, targetEmpty, hasNumbers, hasClaims }),
      priority: index + 1,
      offline: true,
      score,
      ...(readOnly ? { readOnly: true } : {})
    }
  })
  const now = options.now || (isPlain(src) && src.now) || new Date().toISOString()
  return {
    recommendations: recs,
    primary: recs.length ? recs[0].skillId : null,
    max: 4,
    jobCategory: category,
    contentType,
    generatedAt: now
  }
}
function recommendReason(id, ctx) {
  if (ctx.protectedTarget) return '该内容受保护，仅支持事实核对；其他动作会自动跳过受保护内容'
  if (id === 'S04') return ctx.kind === 'range' || ctx.kind === 'field' ? '选区/单字段适合做最小必要的措辞与标点精修' : '局部内容适合做保守精修，不改动事实与结构'
  if (id === 'S03') return '该段经历适合在事实边界内按动作—产物—结果重构'
  if (id === 'S02') return ctx.hasJob ? '已关联目标岗位，可逐条匹配并前置已有相关事实、标出缺口' : '缺少岗位，暂不做岗位匹配'
  if (id === 'S06') return ctx.overflow ? '页面溢出，优先压缩文字密度并按需收紧版式' : '内容体量接近一页上限，可显式压缩并保留关键成果'
  if (id === 'S05') return ctx.hasNumbers || ctx.hasClaims ? '正文含数字/成果或强主张，先核对事实与个人贡献边界更稳妥' : '可核对事实、格式、链接与锁定保护'
  if (id === 'S01') return '整份/板块可做去冗余、顺序与表达一致性优化'
  return '与当前岗位和内容类型相关的通用优化动作'
}

// ---------- 校验 ----------
const STRONG_ROLE_RE = /(主导|独立负责|负责人|Owner|从0到1|从零到一|牵头|全面负责|核心作者|第一作者)/g
const STRONG_TITLE_RE = /(总监|架构师|专家|首席|合伙人|副总裁|VP|CTO|CEO|COO)/g
const SKILL_LEVEL_RE = /(精通|熟练掌握)/g
const ESTIMATE_HEDGE_RE = /(预计|测算|目标|计划|模拟|有望)/
const ACHIEVE_RE = /(实现|达成|带来|已提升|已降低|已增长|已节省)/
const TEAM_MARK_RE = /(团队|协同|配合|参与|共同|协助)/
const DEGREE_CERT_RE = /(本科|硕士|博士|学士|MBA|大专|CET-?[46]|雅思|托福|CPA|PMP|教师资格证|软考|法律职业资格)/g
const PLACEHOLDER_RE = /\[(?:待补|建议补充)[：:][^\]\n]*\]/g
function normalizeTextForCompare(s) { return str(s).replace(/\s+/g, '') }
function getItemStructuralSignature(item) {
  return JSON.stringify({
    id: item.id, type: item.type, title: item.title, org: item.org, role: item.role,
    start: item.start, end: item.end, dateDash: item.dateDash || '', tags: item.tags || []
  })
}
function collectConfirmedClaims(claims) {
  let list = []
  if (Array.isArray(claims)) list = claims
  else if (isPlain(claims) && Array.isArray(claims.claims)) list = claims.claims
  return list.filter((c) => isPlain(c) && c.verification_status === '已确认')
}
function claimConfirmsText(confirmed, text) {
  const t = normalizeTextForCompare(text)
  if (!t) return false
  return confirmed.some((c) => {
    const fields = [c.candidate_wording, c.source_fact, c.boundary].filter(Boolean).map(normalizeTextForCompare)
    return fields.some((f) => f && (t.includes(f) || f.includes(t)))
  })
}
function jdKeywordsFor(job) {
  if (!isPlain(job)) return []
  const parsed = isPlain(job.parsed) ? job.parsed : {}
  const raw = [
    ...(Array.isArray(parsed.skills) ? parsed.skills : []),
    ...(Array.isArray(parsed.keywords) ? parsed.keywords : []),
    ...(Array.isArray(parsed.requirements) ? parsed.requirements.map((r) => str(r).replace(/^[^：:]{1,8}[：:]/, '')) : [])
  ]
  const text = [job.title, job.jdText].filter(Boolean).join(' ')
  const found = []
  for (const term of TECH_TERMS) {
    if (text.toLowerCase().includes(term.toLowerCase())) found.push(term)
  }
  return dedupeStrings([...raw, ...found].map((s) => cleanStr(s, 40)).filter((s) => s && s.length <= 40 && !/[。！？]/.test(s))).filter((s) => !['负责', '参与', '项目', '经验', '能力', '沟通', '团队', '产品', '开发', '数据', '运营'].includes(s))
}
function contentTextForChecks(content) {
  return [
    content.basic.summary,
    ...content.skills,
    ...content.skillLines.map((l) => l.content),
    ...content.items.flatMap((it) => [it.title, it.org, it.role, ...it.bullets, ...it.tags]),
    ...content.customSections.flatMap((sec) => [...sec.lines, ...sec.items.flatMap((it) => [it.title, ...it.bullets])])
  ].filter(Boolean).join('\n')
}
function changedEditablePaths(before, after) {
  const paths = []
  if (before.basic.summary !== after.basic.summary) {
    const bLines = before.basic.summary.split('\n')
    const aLines = after.basic.summary.split('\n')
    if (bLines.length !== aLines.length) paths.push({ kind: 'summaryLines', targetId: 'basic.summary', sectionId: 'summary' })
    const max = Math.max(bLines.length, aLines.length)
    for (let i = 0; i < max; i += 1) {
      if (bLines[i] !== aLines[i]) paths.push({ kind: 'summaryLine', targetId: `summary:${i}`, sectionId: 'summary', lineIndex: i })
    }
  }
  if (JSON.stringify(before.skills) !== JSON.stringify(after.skills)) paths.push({ kind: 'skills', targetId: 'skills', sectionId: 'skills' })
  if (JSON.stringify(before.layout) !== JSON.stringify(after.layout)) paths.push({ kind: 'layout', targetId: 'layout', sectionId: 'layout' })
  const beforeItems = new Map()
  before.items.forEach((it) => beforeItems.set(it.id, it))
  for (const item of after.items) {
    const b = beforeItems.get(item.id)
    if (!b) { paths.push({ kind: 'item', itemId: item.id, sectionId: item.type }); continue }
    if (JSON.stringify(b.bullets) !== JSON.stringify(item.bullets)) {
      paths.push({ kind: 'bullets', itemId: item.id, sectionId: item.type })
      const max = Math.max(b.bullets.length, item.bullets.length)
      for (let i = 0; i < max; i += 1) {
        if (b.bullets[i] !== item.bullets[i]) paths.push({ kind: 'bullet', itemId: item.id, sectionId: item.type, targetId: `item:${item.id}:bullets:${i}`, lineIndex: i })
      }
    }
  }
  const beforeSecs = new Map()
  before.customSections.forEach((s) => beforeSecs.set(s.id, s))
  for (const sec of after.customSections) {
    const b = beforeSecs.get(sec.id)
    if (!b) { paths.push({ kind: 'customSection', sectionId: `custom:${sec.id}`, customSectionId: sec.id }); continue }
    if (JSON.stringify(b.lines) !== JSON.stringify(sec.lines)) {
      paths.push({ kind: 'customLines', sectionId: `custom:${sec.id}`, customSectionId: sec.id })
      const max = Math.max(b.lines.length, sec.lines.length)
      for (let i = 0; i < max; i += 1) if (b.lines[i] !== sec.lines[i]) paths.push({ kind: 'customLine', sectionId: `custom:${sec.id}`, customSectionId: sec.id, targetId: `customsec:${sec.id}:line:${i}`, lineIndex: i })
    }
    const bItems = new Map(b.items.map((it) => [it.id, it]))
    for (const item of sec.items) {
      const bi = bItems.get(item.id)
      if (!bi) { paths.push({ kind: 'customItem', sectionId: `custom:${sec.id}`, customSectionId: sec.id, itemId: item.id }); continue }
      if (JSON.stringify(bi.bullets) !== JSON.stringify(item.bullets)) {
        paths.push({ kind: 'customBullets', sectionId: `custom:${sec.id}`, customSectionId: sec.id, itemId: item.id })
        const max = Math.max(bi.bullets.length, item.bullets.length)
        for (let i = 0; i < max; i += 1) if (bi.bullets[i] !== item.bullets[i]) paths.push({ kind: 'customBullet', sectionId: `custom:${sec.id}`, customSectionId: sec.id, itemId: item.id, targetId: `customsec:${sec.id}:item:${item.id}:bullets:${i}`, lineIndex: i })
      }
    }
  }
  return paths
}
function scopeAllowsPath(path, scope, before) {
  if (!scope || scope.kind === 'resume') return true
  if (scope.kind === 'section') {
    const sid = scope.sectionId
    if (sid === 'summary') return path.kind === 'summaryLine' || path.kind === 'summary' || path.kind === 'summaryLines' || path.targetId === 'basic.summary'
    if (sid === 'skills') return path.kind === 'skills'
    if (sid === 'experience' || sid === 'project' || sid === 'education') return (path.sectionId === sid) && (path.kind === 'bullets' || path.kind === 'bullet' || path.kind === 'item')
    if (sid.startsWith('custom:')) {
      const cid = sid.slice(7)
      return path.customSectionId === cid
    }
    return false
  }
  if (scope.kind === 'item') return path.itemId === scope.itemId && (path.kind === 'bullets' || path.kind === 'bullet')
  if (scope.kind === 'field') {
    if (scope.targetId === 'basic.summary') return path.kind === 'summaryLine' || path.kind === 'summary' || path.kind === 'summaryLines'
    if (String(scope.targetId).startsWith('summary:')) return path.kind === 'summaryLine' || path.targetId === scope.targetId
    return path.targetId === scope.targetId || (path.kind === 'bullets' && String(scope.targetId).startsWith(`item:${path.itemId}:bullets`))
  }
  if (scope.kind === 'range') return true // 下面单独做精确范围校验
  return true
}
function checkRangeScope(before, after, scope) {
  const violations = []
  let resolved = []
  try { resolved = resolveRange(before, scope) } catch (e) {
    violations.push({ code: e.code || 'ANCHOR_INVALID', message: e.message || '选区锚点无效', severity: 'blocking' })
    return violations
  }
  const changed = changedEditablePaths(before, after)
  const allowedTargets = new Set(resolved.map((r) => r.targetId))
  const containerKinds = new Set(['summary', 'summaryLines', 'bullets', 'customBullets', 'item', 'customItem', 'customLines', 'customSection', 'skills', 'layout'])
  for (const p of changed) {
    if (p.kind === 'skills' || p.kind === 'layout') {
      violations.push({ code: 'OUT_OF_SCOPE', message: `选区范围外的字段被修改：${p.targetId || p.kind}`, severity: 'blocking' })
      continue
    }
    if (containerKinds.has(p.kind)) continue
    if (p.kind === 'bullet' || p.kind === 'customBullet' || p.kind === 'summaryLine' || p.kind === 'customLine') {
      if (!allowedTargets.has(p.targetId)) violations.push({ code: 'OUT_OF_SCOPE', message: `选区范围外的行被修改：${p.targetId}`, severity: 'blocking' })
    }
  }
  for (const seg of resolved) {
    let afterDesc
    try { afterDesc = resolveTarget(after, seg.targetId) } catch { violations.push({ code: 'OUT_OF_SCOPE', message: `选区目标在结果中不存在：${seg.targetId}`, severity: 'blocking' }); continue }
    const afterRaw = str(afterDesc.get())
    const afterPlain = plainFromFormatting(afterRaw)
    const beforePlain = seg.plain
    const prefixOk = afterPlain.slice(0, seg.start) === beforePlain.slice(0, seg.start)
    const suffixBefore = beforePlain.slice(seg.end)
    const suffixOk = afterPlain.slice(afterPlain.length - suffixBefore.length) === suffixBefore
    if (!prefixOk || !suffixOk) violations.push({ code: 'OUT_OF_SCOPE', message: '选区外的前后文被修改', severity: 'blocking', path: seg.targetId })
  }
  return violations
}
export function validateSkillResult(beforeInput, afterInput, context = {}) {
  const before = normalizeContentForSkills(beforeInput)
  const after = normalizeContentForSkills(afterInput)
  const skillId = str(context.skillId || '')
  const scope = context.scope && isPlain(context.scope) ? context.scope : null
  const allowRemove = context.allowRemove === true || context.options?.allowRemove === true
  const allowLayout = skillId === 'S06' || context.allowLayout === true
  const confirmed = collectConfirmedClaims(context.claims)
  const claimTexts = confirmed
    .flatMap((c) => [c.candidate_wording, c.source_fact, c.boundary])
    .filter(Boolean)
    .map((x) => normalizeTextForCompare(x))
  const tokenConfirmed = (token) => {
    const t = normalizeTextForCompare(token)
    return Boolean(t) && claimTexts.some((x) => x.includes(t))
  }
  const violations = []
  const warnings = []
  const push = (code, message, extra = {}, severity = 'blocking') => {
    const v = { code, message, severity, ...extra }
    if (severity === 'warning') warnings.push(v)
    else violations.push(v)
  }
  // 结构保护字段
  for (const field of BASIC_PROTECTED_FIELDS) {
    if (str(before.basic[field]) !== str(after.basic[field])) push('PROTECTED_FIELD', `身份/联系/头像/求职意向字段被修改：basic.${field}`, { path: `basic.${field}`, reason: 'PROTECTED_FIELD' })
  }
  if (JSON.stringify(before.customFields) !== JSON.stringify(after.customFields)) push('PROTECTED_FIELD', '页头自定义字段被修改', { path: 'customFields', reason: 'PROTECTED_FIELD' })
  if (JSON.stringify(before.skillLines) !== JSON.stringify(after.skillLines)) push('PROTECTED_FIELD', '技能小标题行被修改', { path: 'skillLines', reason: 'PROTECTED_FIELD' })
  if (JSON.stringify(before.sectionOrder) !== JSON.stringify(after.sectionOrder)) push('PROTECTED_FIELD', '板块顺序被修改', { path: 'sectionOrder', reason: 'PROTECTED_FIELD' })
  if (JSON.stringify(before.sectionTitles) !== JSON.stringify(after.sectionTitles)) push('PROTECTED_FIELD', '板块标题被修改', { path: 'sectionTitles', reason: 'PROTECTED_FIELD' })
  if (JSON.stringify(before.links) !== JSON.stringify(after.links)) push('PROTECTED_FIELD', '作品链接不得由 AI 修改', { path: 'links', reason: 'LINK_CHANGED' })
  if (JSON.stringify(before.layout) !== JSON.stringify(after.layout) && !allowLayout) push('PROTECTED_FIELD', '未显式调用 S06 不得修改版式 layout', { path: 'layout', reason: 'PROTECTED_FIELD' })
  // 条目与自定义章节结构
  if (before.items.length !== after.items.length) push('FACT_VIOLATION', `经历条目数量变化（原 ${before.items.length}，现 ${after.items.length}）`, { path: 'items', reason: 'FACT_VIOLATION' })
  const beforeById = new Map(before.items.map((it) => [it.id, it]))
  const afterIds = after.items.map((it) => it.id)
  for (const id of beforeById.keys()) if (!afterIds.includes(id)) push('FACT_VIOLATION', `原有经历条目被删除：${id}`, { path: 'items', reason: 'FACT_VIOLATION' })
  for (const item of after.items) {
    const b = beforeById.get(item.id)
    if (!b) { push('FACT_VIOLATION', `新增了原文不存在的经历条目：${item.title || item.id}`, { path: 'items', reason: 'FACT_VIOLATION' }); continue }
    if (getItemStructuralSignature(b) !== getItemStructuralSignature(item)) push('PROTECTED_FIELD', `条目事实字段被修改：${item.title || item.id}`, { path: `items[${item.id}]`, reason: 'PROTECTED_FIELD' })
    if (item.bullets.length > b.bullets.length) push('FACT_VIOLATION', `条目要点数量增加：${item.title || item.id}`, { path: `items[${item.id}].bullets`, reason: 'FACT_VIOLATION' })
    const beforeNums = numericTokens(b.bullets.join('\n'))
    const afterNums = numericTokens(item.bullets.join('\n'))
    const newNums = multisetSubset(afterNums, beforeNums)
    const unconfirmedNewNums = newNums.filter((n) => !tokenConfirmed(n))
    if (unconfirmedNewNums.length) push('FACT_VIOLATION', `要点新增原文不存在的数字：${unconfirmedNewNums.slice(0, 5).join('、')}（${item.title || item.id}）`, { path: `items[${item.id}].bullets`, reason: 'METRIC_NEW', quote: item.bullets.join('\n').slice(0, 120) })
    const dropped = multisetDropped(beforeNums, afterNums)
    if (dropped.length && skillId !== 'S06' && !allowRemove) push('FACT_VIOLATION', `要点丢失原文数字：${dropped.slice(0, 5).join('、')}（${item.title || item.id}）`, { path: `items[${item.id}].bullets`, reason: 'METRIC_DROPPED' }, 'warning')
    // 贡献/结果性质/技能等级/头衔资质
    const beforeBulletText = b.bullets.join('\n')
    const afterBulletText = item.bullets.join('\n')
    const beforeHasStrong = STRONG_ROLE_RE.test(beforeBulletText); STRONG_ROLE_RE.lastIndex = 0
    const afterStrongMatches = afterBulletText.match(STRONG_ROLE_RE) || []
    if (afterStrongMatches.length && !beforeHasStrong && !claimConfirmsText(confirmed, afterBulletText)) {
      push('FACT_VIOLATION', `贡献表述被升级：${afterStrongMatches.slice(0, 2).join('、')}（${item.title || item.id}）`, { path: `items[${item.id}].bullets`, reason: 'ROLE_INFLATION', quote: afterBulletText.slice(0, 120) })
    }
    if (afterStrongMatches.length && TEAM_MARK_RE.test(beforeBulletText) && !claimConfirmsText(confirmed, afterBulletText)) {
      push('FACT_VIOLATION', `团队/参与经历被写成个人主导（${item.title || item.id}）`, { path: `items[${item.id}].bullets`, reason: 'TEAM_AS_PERSONAL', quote: afterBulletText.slice(0, 120) })
    }
    if (ESTIMATE_HEDGE_RE.test(beforeBulletText) && ACHIEVE_RE.test(afterBulletText) && !ESTIMATE_HEDGE_RE.test(afterBulletText)) {
      push('FACT_VIOLATION', `测算/预计结果被写成已实现（${item.title || item.id}）`, { path: `items[${item.id}].bullets`, reason: 'ESTIMATE_AS_ACTUAL', quote: afterBulletText.slice(0, 120) })
    }
    if (/了解|熟悉/.test(beforeBulletText) && /精通|熟练掌握/.test(afterBulletText) && !/精通|熟练掌握/.test(beforeBulletText) && !claimConfirmsText(confirmed, afterBulletText)) {
      push('FACT_VIOLATION', `技能熟练度被升级为精通/熟练掌握（${item.title || item.id}）`, { path: `items[${item.id}].bullets`, reason: 'SKILL_LEVEL_INFLATION', quote: afterBulletText.slice(0, 120) })
    }
    const newTitles = (afterBulletText.match(STRONG_TITLE_RE) || []).filter((t) => !beforeBulletText.includes(t))
    if (newTitles.length && !claimConfirmsText(confirmed, afterBulletText)) push('FACT_VIOLATION', `新增头衔/职级表述：${newTitles.slice(0, 2).join('、')}`, { path: `items[${item.id}].bullets`, reason: 'TITLE_INFLATION', quote: afterBulletText.slice(0, 120) })
    const newDegrees = (afterBulletText.match(DEGREE_CERT_RE) || []).filter((t) => !beforeBulletText.includes(t))
    if (newDegrees.length && !claimConfirmsText(confirmed, afterBulletText)) push('FACT_VIOLATION', `新增学历/证书表述：${newDegrees.slice(0, 2).join('、')}`, { path: `items[${item.id}].bullets`, reason: 'DEGREE_OR_CERT_NEW', quote: afterBulletText.slice(0, 120) })
    // 格式角色
    const bRoles = countRoles(b.bullets.join('\n'))
    const aRoles = countRoles(item.bullets.join('\n'))
    for (const k of ['h', 'bu', 'b', 'u', 'legacy']) {
      if (aRoles[k] > bRoles[k] || (aRoles[k] !== bRoles[k] && skillId !== 'S06')) push('FORMAT_LOST', `要点格式角色数量变化：${k}（${bRoles[k]}→${aRoles[k]}）`, { path: `items[${item.id}].bullets`, reason: 'FORMAT_LOST' })
    }
    if (containsMarkdownOrHtml(afterBulletText) && !containsMarkdownOrHtml(beforeBulletText)) push('FORMAT_LOST', '要点引入了 Markdown/HTML', { path: `items[${item.id}].bullets`, reason: 'FORMAT_LOST' })
  }
  // 技能：不得新增；删除仅 S06/allowRemove
  const beforeSkillsLower = new Set(before.skills.map((s) => s.toLowerCase()))
  for (const s of after.skills) if (!beforeSkillsLower.has(s.toLowerCase()) && !tokenConfirmed(s)) push('FACT_VIOLATION', `新增了原文不存在的技能：${s}`, { path: 'skills', reason: 'FACT_VIOLATION', quote: s })
  if (skillId !== 'S06' && !allowRemove) {
    const afterSkillsLower = new Set(after.skills.map((s) => s.toLowerCase()))
    for (const s of before.skills) if (!afterSkillsLower.has(s.toLowerCase())) push('FACT_VIOLATION', `删除了原有技能：${s}`, { path: 'skills', reason: 'FACT_VIOLATION' })
  }
  // 摘要数字/强主张/格式
  const summaryNewNums = multisetSubset(numericTokens(after.basic.summary), numericTokens(before.basic.summary))
  const unconfirmedSummaryNums = summaryNewNums.filter((n) => !tokenConfirmed(n))
  if (unconfirmedSummaryNums.length) push('FACT_VIOLATION', `摘要新增原文没有的数字：${unconfirmedSummaryNums.slice(0, 5).join('、')}`, { path: 'basic.summary', reason: 'METRIC_NEW', quote: after.basic.summary.slice(0, 120) })
  const beforeSummaryStrong = STRONG_ROLE_RE.test(before.basic.summary); STRONG_ROLE_RE.lastIndex = 0
  const afterSummaryStrong = after.basic.summary.match(STRONG_ROLE_RE) || []
  if (afterSummaryStrong.length && !beforeSummaryStrong && !claimConfirmsText(confirmed, after.basic.summary)) push('FACT_VIOLATION', `摘要新增强主张：${afterSummaryStrong.slice(0, 2).join('、')}`, { path: 'basic.summary', reason: 'ROLE_INFLATION', quote: after.basic.summary.slice(0, 120) })
  if (/精通|熟练掌握/.test(after.basic.summary) && !/精通|熟练掌握/.test(before.basic.summary) && !claimConfirmsText(confirmed, after.basic.summary)) push('FACT_VIOLATION', '摘要将技能等级升级为精通/熟练掌握', { path: 'basic.summary', reason: 'SKILL_LEVEL_INFLATION', quote: after.basic.summary.slice(0, 120) })
  const bSumRoles = countRoles(before.basic.summary)
  const aSumRoles = countRoles(after.basic.summary)
  for (const k of ['h', 'bu', 'b', 'u', 'legacy']) if (aSumRoles[k] !== bSumRoles[k] && skillId !== 'S06') push('FORMAT_LOST', `摘要格式角色数量变化：${k}`, { path: 'basic.summary', reason: 'FORMAT_LOST' })
  if (containsMarkdownOrHtml(after.basic.summary) && !containsMarkdownOrHtml(before.basic.summary)) push('FORMAT_LOST', '摘要引入了 Markdown/HTML', { path: 'basic.summary', reason: 'FORMAT_LOST' })
  // 自定义章节行/条目数字与格式
  const beforeSecMap = new Map(before.customSections.map((s) => [s.id, s]))
  for (const sec of after.customSections) {
    const bsec = beforeSecMap.get(sec.id)
    if (!bsec) { push('PROTECTED_FIELD', `新增自定义章节：${sec.id}`, { path: 'customSections', reason: 'PROTECTED_FIELD' }); continue }
    if (bsec.title !== sec.title || bsec.kind !== sec.kind) push('PROTECTED_FIELD', `自定义章节标题/类型被修改：${sec.id}`, { path: `customSections[${sec.id}]`, reason: 'PROTECTED_FIELD' })
    if (sec.lines.length > bsec.lines.length) push('FACT_VIOLATION', `自定义章节行数增加：${sec.id}`, { path: `customSections[${sec.id}].lines`, reason: 'FACT_VIOLATION' })
    const newNums = multisetSubset(numericTokens(sec.lines.join('\n')), numericTokens(bsec.lines.join('\n')))
    const unconfirmedCustomNums = newNums.filter((n) => !tokenConfirmed(n))
    if (unconfirmedCustomNums.length) push('FACT_VIOLATION', `自定义行新增数字：${unconfirmedCustomNums.slice(0, 5).join('、')}`, { path: `customSections[${sec.id}].lines`, reason: 'METRIC_NEW', quote: sec.lines.join('\n').slice(0, 120) })
    const bRoles = countRoles(bsec.lines.join('\n')); const aRoles = countRoles(sec.lines.join('\n'))
    for (const k of ['h', 'bu', 'b', 'u', 'legacy']) if (aRoles[k] !== bRoles[k] && skillId !== 'S06') push('FORMAT_LOST', `自定义行格式角色变化：${k}`, { path: `customSections[${sec.id}].lines`, reason: 'FORMAT_LOST' })
    const bItems = new Map(bsec.items.map((it) => [it.id, it]))
    for (const item of sec.items) {
      const bi = bItems.get(item.id)
      if (!bi) { push('FACT_VIOLATION', `新增自定义条目：${item.id}`, { path: `customSections[${sec.id}].items`, reason: 'FACT_VIOLATION' }); continue }
      if (getItemStructuralSignature(bi) !== getItemStructuralSignature(item)) push('PROTECTED_FIELD', `自定义条目事实字段被修改：${item.id}`, { path: `customSections[${sec.id}].items[${item.id}]`, reason: 'PROTECTED_FIELD' })
      if (item.bullets.length > bi.bullets.length) push('FACT_VIOLATION', `自定义条目要点数量增加：${item.id}`, { path: `customSections[${sec.id}].items[${item.id}].bullets`, reason: 'FACT_VIOLATION' })
      const newNums2 = multisetSubset(numericTokens(item.bullets.join('\n')), numericTokens(bi.bullets.join('\n')))
      const unconfirmedCustomItemNums = newNums2.filter((n) => !tokenConfirmed(n))
      if (unconfirmedCustomItemNums.length) push('FACT_VIOLATION', `自定义要点新增数字：${unconfirmedCustomItemNums.slice(0, 5).join('、')}`, { path: `customSections[${sec.id}].items[${item.id}].bullets`, reason: 'METRIC_NEW', quote: item.bullets.join('\n').slice(0, 120) })
    }
  }
  for (const bsec of before.customSections) if (!after.customSections.some((s) => s.id === bsec.id)) push('PROTECTED_FIELD', `自定义章节被删除：${bsec.id}`, { path: 'customSections', reason: 'PROTECTED_FIELD' })
  // 全量格式角色（S01–S05 必须完全一致；S06 允许减少）
  const bAllRoles = collectAllRoles(before); const aAllRoles = collectAllRoles(after)
  for (const k of ['h', 'bu', 'b', 'u', 'legacy']) {
    if (aAllRoles[k] > bAllRoles[k] || (aAllRoles[k] !== bAllRoles[k] && skillId !== 'S06')) push('FORMAT_LOST', `格式角色数量变化：${k}（${bAllRoles[k]}→${aAllRoles[k]}）`, { path: 'content', reason: 'FORMAT_LOST' })
  }
  // JD 污染：JD 关键词出现在 after 正文但 before 正文没有
  if (isPlain(context.job)) {
    const beforeText = contentTextForChecks(before); const afterText = contentTextForChecks(after)
    for (const kw of jdKeywordsFor(context.job)) {
      if (!textIncludesAny(beforeText, [kw]) && textIncludesAny(afterText, [kw])) {
        push('FACT_VIOLATION', `将岗位 JD 中的要求/关键词写成了个人内容：${kw}`, { path: 'content', reason: 'JD_AS_EXPERIENCE' })
      }
    }
  }
  // 占位符
  const beforePh = (JSON.stringify(before).match(PLACEHOLDER_RE) || []).length
  const afterPh = (JSON.stringify(after).match(PLACEHOLDER_RE) || []).length
  if (afterPh > beforePh) push('FORMAT_LOST', '正文新增了 [待补]/[建议补充] 占位符', { path: 'content', reason: 'PLACEHOLDER_IN_FINAL' })
  if (context.exportContext && afterPh > 0) push('FORMAT_LOST', '正式导出前仍存在占位符', { path: 'content', reason: 'PLACEHOLDER_IN_FINAL' })
  // 范围检查
  if (scope) {
    if (scope.kind === 'range') {
      for (const v of checkRangeScope(before, after, scope)) violations.push(v)
    } else {
      for (const p of changedEditablePaths(before, after)) {
        if (!scopeAllowsPath(p, scope, before)) push('OUT_OF_SCOPE', `修改超出当前范围：${p.targetId || p.kind || p.sectionId || ''}`, { path: p.targetId || p.sectionId || 'content', reason: 'OUT_OF_SCOPE' })
      }
    }
  }
  // 锁定检查（保守：目标行/条目/板块/范围有变化即视为命中）
  if (context.locks) {
    const lockState = buildLockState(before, context.locks)
    const changed = changedEditablePaths(before, after)
    for (const p of changed) {
      if (p.kind === 'layout') continue
      if (p.itemId && lockState.itemIds.has(p.itemId)) push('LOCKED_CONTENT', `修改了锁定的经历条目：${p.itemId}`, { path: p.targetId || p.itemId, reason: 'LOCKED_CONTENT' })
      if (p.sectionId && lockState.sectionIds.has(p.sectionId)) push('LOCKED_CONTENT', `修改了锁定的板块：${p.sectionId}`, { path: p.targetId || p.sectionId, reason: 'LOCKED_CONTENT' })
      if (p.targetId && (lockState.targetIds.has(p.targetId) || lockState.rangeTargets.has(p.targetId))) push('LOCKED_CONTENT', `修改了锁定/手改保护内容：${p.targetId}`, { path: p.targetId, reason: 'LOCKED_CONTENT' })
    }
  }
  // 去重相同 code/message
  const seen = new Set()
  const dedupedViolations = violations.filter((v) => { const k = `${v.code}|${v.reason || ''}|${v.message}|${v.path || ''}`; if (seen.has(k)) return false; seen.add(k); return true })
  return { ok: dedupedViolations.length === 0, violations: dedupedViolations, warnings }
}

// ---------- 本地规则辅助 ----------
function jobKeywords(job) {
  if (!isPlain(job)) return []
  const parsed = isPlain(job.parsed) ? job.parsed : {}
  const direct = dedupeStrings([
    ...(Array.isArray(parsed.skills) ? parsed.skills : []),
    ...(Array.isArray(parsed.keywords) ? parsed.keywords : []),
    ...(Array.isArray(parsed.requirements) ? parsed.requirements.map((r) => str(r).replace(/^[^：:]{1,8}[：:]/, '')) : [])
  ]).map((s) => cleanStr(s, 30)).filter((s) => s && s.length <= 30 && !/[。！？]/.test(s))
  const text = [job.title, job.jdText].filter(Boolean).join(' ')
  const found = TECH_TERMS.filter((term) => text.toLowerCase().includes(term.toLowerCase()))
  return dedupeStrings([...direct, ...found]).slice(0, 20)
}
function keywordHits(text, keywords) {
  const t = str(text).toLowerCase().replace(/\s+/g, '')
  let hits = 0
  for (const kw of keywords) {
    const k = str(kw).toLowerCase().replace(/\s+/g, '')
    if (k && t.includes(k)) hits += 1
  }
  return hits
}
function bulletScore(text, keywords) {
  return keywordHits(text, keywords) * 4 + (/\d/.test(text) ? 2 : 0) + (/[负责主导设计实现搭建优化推动完成分析输出交付组织策划研发重构]/.test(text) ? 1 : 0)
}
function reorderListByScore(list, scoreFn, lockedIndexes = new Set()) {
  const indexed = list.map((v, i) => ({ v, i, s: scoreFn(v) }))
  const unlocked = indexed.filter((x) => !lockedIndexes.has(x.i)).sort((a, b) => (b.s - a.s) || (a.i - b.i))
  const out = indexed.slice()
  let u = 0
  for (let i = 0; i < out.length; i += 1) if (!lockedIndexes.has(i)) out[i] = unlocked[u++]
  return out.map((x) => x.v)
}
function reorderSkills(skills, keywords) {
  if (!keywords.length) return skills.slice()
  return reorderListByScore(skills, (s) => keywordHits(s, keywords))
}
function buildSummaryFallback(content) {
  const parts = []
  if (content.basic.title && !/\d/.test(content.basic.title)) parts.push(`求职方向：${content.basic.title}`)
  const skills = content.skills.filter((s) => !/\d/.test(s)).slice(0, 5)
  if (skills.length) parts.push(`具备 ${skills.join('、')} 等技能`)
  if (content.items.length) parts.push('拥有教育/实习/项目经历')
  if (!parts.length) return ''
  return `${parts.join('；')}。`
}
function findTargetItem(content, itemId) {
  const found = findItem(content, itemId)
  if (!found) throw new SkillError('ANCHOR_NOT_FOUND', `条目不存在：${itemId}`)
  return found
}
function itemTargetPrefix(found) {
  return found.kind === 'customItem' ? `customsec:${found.customSectionId}:item:${found.item.id}:bullets:` : `item:${found.item.id}:bullets:`
}
function transformItemBullets(found, options = {}) {
  const { keywords = [], reorder = false, clean = true, allowRemove = false, lockState = null, maxBullets = null, preserveContext = true } = options
  const item = found.item
  const prefix = itemTargetPrefix(found)
  const sectionId = found.sectionId
  const lockedIndexes = new Set()
  for (let i = 0; i < item.bullets.length; i += 1) {
    if (isLineLocked(lockState, `${prefix}${i}`, item.id, sectionId)) lockedIndexes.add(i)
  }
  let bullets = item.bullets.map((b, i) => (lockedIndexes.has(i) || !clean) ? b : cleanRawText(b))
  if (reorder && !bullets.some((b) => /\[\[[^\]\n]+\]\]/.test(b))) bullets = reorderListByScore(bullets, (b) => bulletScore(b, keywords), lockedIndexes)
  if (allowRemove && bullets.length > 1) {
    const targetMax = maxBullets || (item.type === 'education' ? 2 : 3)
    if (bullets.length > targetMax) {
      const contextIndexes = new Set()
      if (preserveContext) {
        bullets.forEach((b, i) => { if (/项目一句话描述|项目描述|一句话描述/.test(b)) contextIndexes.add(i) })
      }
      const ranked = bullets.map((b, i) => ({ b, i, s: bulletScore(b, keywords) + (contextIndexes.has(i) ? 100 : 0) + (lockedIndexes.has(i) ? 1000 : 0) }))
      ranked.sort((a, b) => (b.s - a.s) || (a.i - b.i))
      const keep = new Set(ranked.slice(0, Math.max(targetMax, lockedIndexes.size + contextIndexes.size)).map((x) => x.i))
      bullets = bullets.filter((_, i) => keep.has(i))
    }
  }
  return { bullets, lockedIndexes }
}
function targetItemsForScope(content, scope) {
  if (scope.kind === 'resume') return content.items.map((it) => ({ item: it, kind: 'item', sectionId: it.type }))
  if (scope.kind === 'section') {
    if (['experience', 'project', 'education'].includes(scope.sectionId)) return content.items.filter((it) => it.type === scope.sectionId).map((it) => ({ item: it, kind: 'item', sectionId: it.type }))
    return []
  }
  if (scope.kind === 'item') return [findTargetItem(content, scope.itemId)]
  return []
}
function targetCustomSectionsForScope(content, scope) {
  if (scope.kind === 'resume') return content.customSections
  if (scope.kind === 'section' && scope.sectionId.startsWith('custom:')) return content.customSections.filter((s) => s.id === scope.sectionId.slice(7))
  if (scope.kind === 'item') {
    const found = findItem(content, scope.itemId)
    if (found && found.kind === 'customItem') return content.customSections.filter((s) => s.id === found.customSectionId)
  }
  return []
}
function sectionLocked(scope, lockState) {
  if (!lockState) return false
  if (scope.kind === 'section' && lockState.sectionIds.has(scope.sectionId)) return true
  return false
}
function itemLocked(found, lockState) {
  if (!lockState) return false
  if (lockState.itemIds.has(found.item.id)) return true
  if (lockState.sectionIds.has(found.sectionId)) return true
  if (found.kind === 'customItem' && lockState.sectionIds.has(`custom:${found.customSectionId}`)) return true
  return false
}
function makeSuggestion(type, targetPath, topic, placeholder, why, priority = 'medium') {
  return { id: `sug_${Math.random().toString(36).slice(2, 8)}`, type, targetPath: targetPath || '', topic: topic || '', placeholder: placeholder || '', why: why || '', priority, status: 'suggest_only' }
}
function deterministicSuggestion(index, type, targetPath, topic, placeholder, why, priority = 'medium') {
  return { id: `sug_${index + 1}`, type, targetPath: targetPath || '', topic: topic || '', placeholder: placeholder || '', why: why || '', priority, status: 'suggest_only' }
}
function buildSuggestions(content, scope, job, options = {}) {
  const list = []
  const push = (type, targetPath, topic, placeholder, why, priority) => {
    if (list.length >= 12) return
    list.push(deterministicSuggestion(list.length, type, targetPath, topic, placeholder, why, priority))
  }
  const keywords = jobKeywords(job)
  const items = scope.kind === 'resume' ? content.items : targetItemsForScope(content, scope).map((f) => f.item)
  for (const item of items) {
    if (item.type === 'project' && item.bullets.length && !item.bullets.some((b) => /项目一句话描述|项目描述|一句话描述/.test(b))) {
      push('missing_fact', `items:${item.id}:bullets`, '项目缺少一句话上下文', '[待补：项目一句话描述]', '项目缺少系统定位/服务对象/业务问题，面试官难以判断价值', 'high')
    }
    const text = item.bullets.join('\n')
    if (item.bullets.length && !/\d/.test(text)) {
      push('metric', `items:${item.id}:bullets`, '缺少可核验结果数据', '[待补：真实结果/范围/口径]', '要点没有数字或范围，可补充真实指标或定性结果，不编造', 'medium')
    }
    if (item.type !== 'education' && item.bullets.length && !/产出|交付|输出|设计|搭建|实现|系统|平台|模块|工具|规范|流程|看板|报告|方案|课程|活动/.test(text)) {
      push('missing_fact', `items:${item.id}:bullets`, '缺少交付产物', '[待补：交付物]', '建议说明你实际交付了什么产物', 'medium')
    }
  }
  if (keywords.length && content) {
    const text = contentTextForChecks(content)
    const missing = keywords.filter((kw) => !textIncludesAny(text, [kw]))
    for (const kw of missing.slice(0, 3)) push('gap', 'content', `岗位关键词未体现：${kw}`, `[待补：${kw}]`, '岗位要求中的关键词在当前简历中未体现；请确认确有其事后补充，不要虚构', 'high')
  }
  return list
}
function makeViolation(code, message, extra = {}, severity = 'blocking') { return { code, message, severity, ...extra } }

// ---------- 各 Skill 本地规则 ----------
function applyRangeLocalClean(before, scope, lockState) {
  const resolved = resolveRange(before, scope)
  if (rangeTouchesLocks(resolved, lockState)) throw new SkillError('LOCKED_CONTENT', '选区命中锁定/手改保护内容')
  const cand = clone(before)
  const groups = new Map()
  for (const seg of resolved) {
    if (!groups.has(seg.targetId)) groups.set(seg.targetId, [])
    groups.get(seg.targetId).push(seg)
  }
  for (const [targetId, segs] of groups) {
    const desc = resolveTarget(cand, targetId)
    let raw = str(desc.get())
    const sorted = segs.slice().sort((a, b) => b.rawStart - a.rawStart)
    for (const seg of sorted) {
      const slice = raw.slice(seg.rawStart, seg.rawEnd)
      let replacement = cleanRawText(slice, { trim: true })
      if (!replacement && !/^(?:本人[：:，,\s]*|我个人[：:，,\s]*|\s+)$/.test(slice)) replacement = slice
      if (replacement !== slice) raw = raw.slice(0, seg.rawStart) + replacement + raw.slice(seg.rawEnd)
    }
    desc.set(raw)
  }
  return cand
}
function cleanScopeText(content, scope, lockState, options = {}) {
  const cand = clone(content)
  const { keywords = [], reorder = false, allowRemove = false, maxBullets = null, clean = true } = options
  let skippedLocked = 0
  if (scope.kind === 'resume' || (scope.kind === 'section' && scope.sectionId === 'summary')) {
    if (!isLineLocked(lockState, 'basic.summary', null, 'summary')) {
      const next = clean ? cleanRawText(cand.basic.summary) : cand.basic.summary
      if (next !== cand.basic.summary) cand.basic.summary = next
    } else skippedLocked += 1
  }
  if (scope.kind === 'resume' || (scope.kind === 'section' && scope.sectionId === 'skills')) {
    if (!(lockState && lockState.sectionIds.has('skills'))) {
      const next = reorder ? reorderSkills(cand.skills, keywords) : cand.skills.slice()
      if (JSON.stringify(next) !== JSON.stringify(cand.skills)) cand.skills = next
    } else skippedLocked += 1
  }
  if (scope.kind === 'section' && scope.sectionId === 'summary' && clean) {
    // 摘要为空时生成概览（不含新数字）
    if (!cand.basic.summary && !isLineLocked(lockState, 'basic.summary', null, 'summary')) {
      const fb = buildSummaryFallback(cand)
      if (fb) cand.basic.summary = fb
    }
  }
  if (scope.kind === 'resume' && clean && !cand.basic.summary) {
    const fb = buildSummaryFallback(cand)
    if (fb) cand.basic.summary = fb
  }
  const items = targetItemsForScope(cand, scope)
  for (const found of items) {
    if (itemLocked(found, lockState)) { skippedLocked += 1; continue }
    const res = transformItemBullets(found, { keywords, reorder, clean, allowRemove, lockState, maxBullets })
    if (JSON.stringify(res.bullets) !== JSON.stringify(found.item.bullets)) found.item.bullets = res.bullets
    skippedLocked += res.lockedIndexes.size
  }
  const customSecs = targetCustomSectionsForScope(cand, scope)
  for (const sec of customSecs) {
    if (lockState && lockState.sectionIds.has(`custom:${sec.id}`)) { skippedLocked += 1; continue }
    if (scope.kind === 'resume' || scope.kind === 'section' || scope.kind === 'item') {
      for (let i = 0; i < sec.lines.length; i += 1) {
        const targetId = `customsec:${sec.id}:line:${i}`
        if (isLineLocked(lockState, targetId, null, `custom:${sec.id}`)) { skippedLocked += 1; continue }
        const next = clean ? cleanRawText(sec.lines[i]) : sec.lines[i]
        if (next !== sec.lines[i]) sec.lines[i] = next
      }
      if (scope.kind === 'resume' || (scope.kind === 'section' && scope.sectionId === `custom:${sec.id}`)) {
        for (const it of sec.items) {
          const found = { item: it, kind: 'customItem', sectionId: `custom:${sec.id}`, customSectionId: sec.id }
          if (itemLocked(found, lockState)) { skippedLocked += 1; continue }
          const res = transformItemBullets(found, { keywords, reorder, clean, allowRemove, lockState, maxBullets })
          if (JSON.stringify(res.bullets) !== JSON.stringify(it.bullets)) it.bullets = res.bullets
          skippedLocked += res.lockedIndexes.size
        }
      }
    }
  }
  return { content: cand, skippedLocked }
}
function scopeNeedsCleanRange(scope) { return scope.kind === 'range' || scope.kind === 'field' }

function runLocalS01(before, scope, ctx) {
  const keywords = jobKeywords(ctx.job)
  if (scopeNeedsCleanRange(scope)) {
    if (scope.kind === 'range') return { content: applyRangeLocalClean(before, scope, ctx.lockState), skippedLocked: 0 }
    // field：对目标行/字段清理
    const desc = resolveTarget(before, scope.targetId)
    if (desc.type === 'skills') {
      const cand = clone(before); cand.skills = reorderSkills(cand.skills, keywords); return { content: cand, skippedLocked: 0 }
    }
    if (isLineLocked(ctx.lockState, desc.targetId, desc.itemId, desc.sectionId)) throw new SkillError('LOCKED_CONTENT', '字段命中锁定/手改保护')
    const cand = clone(before)
    const d2 = resolveTarget(cand, scope.targetId)
    d2.set(cleanRawText(d2.get()))
    return { content: cand, skippedLocked: 0 }
  }
  const res = cleanScopeText(before, scope, ctx.lockState, { keywords, reorder: keywords.length > 0 || ctx.mode === 'strategy', allowRemove: false })
  return res
}
function runLocalS02(before, scope, ctx) {
  if (!isPlain(ctx.job)) throw new SkillError('JOB_REQUIRED', 'S02 岗位匹配需要关联岗位（jobId）')
  const keywords = jobKeywords(ctx.job)
  let cand
  let skippedLocked = 0
  if (scope.kind === 'range') {
    cand = applyRangeLocalClean(before, scope, ctx.lockState)
  } else {
    const res = cleanScopeText(before, scope, ctx.lockState, { keywords, reorder: true, allowRemove: false })
    cand = res.content; skippedLocked = res.skippedLocked
  }
  const matrix = buildMatchMatrix(before, ctx.job)
  return { content: cand, skippedLocked, matchMatrix: matrix }
}
function runLocalS03(before, scope, ctx) {
  const keywords = jobKeywords(ctx.job)
  if (scope.kind === 'range') return { content: applyRangeLocalClean(before, scope, ctx.lockState), skippedLocked: 0 }
  if (scope.kind === 'field') {
    const desc = resolveTarget(before, scope.targetId)
    if (desc.type === 'skills') throw new SkillError('SKILL_SCOPE_UNSUPPORTED', 'S03 不支持技能字段')
    if (isLineLocked(ctx.lockState, desc.targetId, desc.itemId, desc.sectionId)) throw new SkillError('LOCKED_CONTENT', '字段命中锁定/手改保护')
    const cand = clone(before); const d2 = resolveTarget(cand, scope.targetId); d2.set(cleanRawText(d2.get())); return { content: cand, skippedLocked: 0 }
  }
  const res = cleanScopeText(before, scope, ctx.lockState, { keywords, reorder: true, allowRemove: false })
  return res
}
function runLocalS04(before, scope, ctx) {
  if (scope.kind === 'range') return { content: applyRangeLocalClean(before, scope, ctx.lockState), skippedLocked: 0 }
  if (scope.kind === 'field') {
    const desc = resolveTarget(before, scope.targetId)
    if (desc.type === 'skills') throw new SkillError('SKILL_SCOPE_UNSUPPORTED', 'S04 不支持技能数组，请使用 S02 重排')
    if (isLineLocked(ctx.lockState, desc.targetId, desc.itemId, desc.sectionId)) throw new SkillError('LOCKED_CONTENT', '字段命中锁定/手改保护')
    const cand = clone(before); const d2 = resolveTarget(cand, scope.targetId); d2.set(cleanRawText(d2.get())); return { content: cand, skippedLocked: 0 }
  }
  if (scope.kind === 'item') {
    const found = findTargetItem(before, scope.itemId)
    if (itemLocked(found, ctx.lockState)) throw new SkillError('LOCKED_CONTENT', '条目命中锁定/手改保护')
    const res = cleanScopeText(before, scope, ctx.lockState, { keywords: [], reorder: false, allowRemove: false })
    return res
  }
  if (scope.kind === 'section') {
    if (sectionLocked(scope, ctx.lockState)) throw new SkillError('LOCKED_CONTENT', '板块命中锁定/手改保护')
    const res = cleanScopeText(before, scope, ctx.lockState, { keywords: [], reorder: false, allowRemove: false })
    return res
  }
  return { content: clone(before), skippedLocked: 0 }
}
function tightenLayoutFallback(layout) {
  const l = normalizeLayoutForSkills(layout)
  const spacing = l.spacing === undefined ? 1 : l.spacing
  const entries = [
    ['spacing', spacing, LAYOUT_LIMITS.spacing.min, LAYOUT_LIMITS.spacing.step],
    ['lineHeight', l.lineHeight, LAYOUT_LIMITS.lineHeight.min, LAYOUT_LIMITS.lineHeight.step],
    ['marginMm', l.marginMm, LAYOUT_LIMITS.marginMm.min, LAYOUT_LIMITS.marginMm.step],
    ['fontSize', l.fontSize, LAYOUT_LIMITS.fontSize.min, LAYOUT_LIMITS.fontSize.step]
  ]
  for (const [key, cur, min, step] of entries) {
    if (cur > min + 1e-9) {
      const next = Math.max(min, Math.round((cur - step) * 100) / 100)
      const nextLayout = normalizeLayoutForSkills({ ...l, [key]: next })
      if (nextLayout[key] === cur) continue
      return { layout: nextLayout, changed: true, key, from: cur, to: nextLayout[key] }
    }
  }
  return { layout: l, changed: false, key: null, from: null, to: null }
}
function runLocalS06(before, scope, ctx) {
  const instruction = str(ctx.instruction)
  const wantsCompress = ctx.overflow !== false || /压缩|精简|一页|紧凑|缩短/.test(instruction)
  if (!wantsCompress) return { content: clone(before), skippedLocked: 0, noChangeDirection: '当前已满足页数，无需压缩；如需更紧凑可锁定核心成果后显式执行 S06。' }
  const keywords = jobKeywords(ctx.job)
  const res = cleanScopeText(before, scope, ctx.lockState, { keywords, reorder: false, allowRemove: ctx.allowRemove, maxBullets: ctx.allowRemove ? 3 : null })
  const cand = res.content
  let skippedLocked = res.skippedLocked
  // 摘要压缩：超过 2 行保留前 2 行
  if ((scope.kind === 'resume' || (scope.kind === 'section' && scope.sectionId === 'summary')) && !isLineLocked(ctx.lockState, 'basic.summary', null, 'summary')) {
    const lines = cand.basic.summary.split('\n').filter((l) => l.trim())
    if (lines.length > 2) cand.basic.summary = lines.slice(0, 2).join('\n')
  }
  // 显式 S06 且 resume/section 允许收紧版式（W6 tightenLayoutOnce 若可用由 route 注入）
  if ((scope.kind === 'resume' || scope.kind === 'section') && !(ctx.lockState && ctx.lockState.sectionIds.has('layout'))) {
    let tightened = typeof ctx.tightenLayout === 'function' ? ctx.tightenLayout(cand.layout) : null
    if (!tightened) tightened = tightenLayoutFallback(cand.layout)
    if (tightened && tightened.changed) cand.layout = tightened.layout
  }
  return { content: cand, skippedLocked }
}

// ---------- 匹配矩阵（S02） ----------
function extractRequirements(job) {
  const parsed = isPlain(job.parsed) ? job.parsed : {}
  const reqs = []
  const seen = new Set()
  const add = (text, type = 'responsibility', importance = 'must') => {
    const t = cleanStr(text, 160)
    if (!t) return
    const key = t.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    reqs.push({ id: `req_${reqs.length + 1}`, text: t, type, importance })
  }
  const rawList = Array.isArray(parsed.requirements) && parsed.requirements.length
    ? parsed.requirements
    : [
        ...(Array.isArray(parsed.skills) ? parsed.skills.map((s) => `熟悉 ${s}`) : []),
        ...(Array.isArray(parsed.keywords) ? parsed.keywords : [])
      ]
  for (const item of rawList) {
    const t = cleanStr(item, 160)
    if (!t) continue
    let type = 'responsibility'
    let importance = 'must'
    if (/优先|加分/.test(t)) { importance = 'plus'; type = 'bonus' }
    else if (/本科|硕士|博士|大专|学历|年经验|年以上|资格证|证书|专业|地点|城市|工作授权/.test(t)) { type = 'hard_gate'; importance = 'must' }
    else if (/沟通|协作|表达|推进|团队/.test(t)) type = 'soft_skill'
    else if (/熟悉|掌握|精通|了解|使用|技能|工具/.test(t)) type = 'hard_skill'
    else if (/负责|参与|推进|设计|搭建|分析|运营|开发/.test(t)) type = 'responsibility'
    add(t, type, importance)
  }
  if (!reqs.length && job.title) add(`胜任 ${job.title} 相关职责`, 'responsibility', 'must')
  return reqs
}
function requirementKeywords(reqText, job) {
  const parsed = isPlain(job.parsed) ? job.parsed : {}
  const all = dedupeStrings([
    ...(Array.isArray(parsed.skills) ? parsed.skills : []),
    ...(Array.isArray(parsed.keywords) ? parsed.keywords : []),
    ...TECH_TERMS
  ]).filter((t) => str(reqText).toLowerCase().includes(t.toLowerCase()))
  if (all.length) return all
  return str(reqText).split(/[\s、，,;；/与和及]+/).map((s) => cleanStr(s, 30)).filter((s) => s.length >= 2 && !/熟悉|掌握|了解|具备|优先|以上|相关|经验|能力/.test(s)).slice(0, 4)
}
function evidenceForKeyword(content, keyword) {
  const evidence = []
  const kw = str(keyword)
  if (!kw) return evidence
  content.items.forEach((it) => {
    if (textIncludesAny([it.title, it.role, it.org].join(' '), [kw])) evidence.push({ path: `items[${it.id}]`, quote: it.title || it.role || it.org, itemId: it.id })
    it.bullets.forEach((b, i) => { if (textIncludesAny(b, [kw])) evidence.push({ path: `items[${it.id}].bullets[${i}]`, quote: b, itemId: it.id, bulletIndex: i }) })
  })
  content.customSections.forEach((sec) => {
    sec.lines.forEach((l, i) => { if (textIncludesAny(l, [kw])) evidence.push({ path: `customSections[${sec.id}].lines[${i}]`, quote: l }) })
    sec.items.forEach((it) => it.bullets.forEach((b, i) => { if (textIncludesAny(b, [kw])) evidence.push({ path: `customSections[${sec.id}].items[${it.id}].bullets[${i}]`, quote: b, itemId: it.id }) }))
  })
  content.skills.forEach((s) => { if (textIncludesAny(s, [kw])) evidence.push({ path: 'skills', quote: s }) })
  if (textIncludesAny(content.basic.summary, [kw])) evidence.push({ path: 'basic.summary', quote: content.basic.summary })
  return evidence
}
function buildMatchMatrix(content, job) {
  const reqs = extractRequirements(job)
  const fullText = contentTextForChecks(content)
  const requirements = []
  const hardGates = []
  for (const req of reqs) {
    const kws = requirementKeywords(req.text, job)
    let status = '真实缺口'
    let band = 'gap'
    let evidence = []
    let gapAction = 'train'
    let nextStep = '当前简历未体现该要求；请确认是否真实具备，再补充证据或调整投递策略'
    if (req.type === 'hard_gate') {
      const gateKeywords = kws.length ? kws : [req.text.replace(/本科及以上|硕士及以上|大专及以上|年以上|以上|学历|要求|必须/g, '').trim()].filter(Boolean)
      const foundEvidence = gateKeywords.flatMap((k) => evidenceForKeyword(content, k))
      let gateStatus = 'unknown'
      if (foundEvidence.length) gateStatus = 'satisfied'
      else if (/本科及以上|硕士及以上|大专及以上/.test(req.text)) {
        const eduText = content.items.filter((it) => it.type === 'education').map((it) => `${it.role} ${it.title} ${it.org}`).join(' ')
        if (/本科|学士/.test(req.text) && /大专|专科/.test(eduText) && !/本科|学士/.test(eduText)) gateStatus = 'unmet'
        else if (/硕士|博士/.test(req.text) && /本科|学士/.test(eduText) && !/硕士|博士/.test(eduText)) gateStatus = 'unmet'
        else if (eduText) gateStatus = 'satisfied'
      }
      hardGates.push({ requirement: req.text, status: gateStatus, evidence: foundEvidence[0] ? `${foundEvidence[0].path}：${foundEvidence[0].quote}` : '', note: gateStatus === 'unknown' ? '本地规则未能确认，请人工核对' : '' })
      if (gateStatus === 'satisfied') { status = '已匹配'; band = 'direct'; evidence = foundEvidence; gapAction = 'highlight'; nextStep = '硬性门槛已满足' }
      else if (gateStatus === 'unmet') { status = '真实缺口'; band = 'gap'; gapAction = 'skip'; nextStep = '硬性门槛未满足，建议谨慎投递或补充材料' }
      else { status = '待确认'; band = 'gap'; gapAction = 'collect_evidence'; nextStep = '硬性门槛信息不足，请补充确认' }
    } else {
      const hits = kws.length ? kws.filter((k) => textIncludesAny(fullText, [k])) : (textIncludesAny(fullText, [req.text]) ? [req.text] : [])
      const evidenceAll = hits.flatMap((k) => evidenceForKeyword(content, k))
      const nonSummary = evidenceAll.filter((e) => e.path !== 'basic.summary' && e.path !== 'skills')
      if (hits.length && nonSummary.length) {
        status = '已匹配'; band = 'direct'; evidence = nonSummary.slice(0, 3); gapAction = 'highlight'; nextStep = '已有事实证据，可前置/强调，不新增内容'
      } else if (hits.length) {
        status = '表达缺口'; band = 'adjacent'; evidence = evidenceAll.slice(0, 3); gapAction = 'reframe'; nextStep = '简历有相关表述但证据偏弱，可基于已有事实写清'
      } else if (req.type === 'bonus') {
        status = '真实缺口'; band = 'gap'; gapAction = 'skip'; nextStep = '加分项暂未体现，不影响基本投递'
      } else {
        status = '真实缺口'; band = 'gap'; gapAction = 'train'; nextStep = '当前简历未体现该要求；请确认是否真实具备，再补充证据或调整投递策略'
      }
    }
    requirements.push({
      id: req.id, text: req.text, type: req.type, importance: req.importance,
      status, confidenceBand: band, evidence, boundary: evidence.length ? '仅基于当前简历已有事实' : '',
      gapAction, nextStep
    })
  }
  const counts = { matched: 0, transferable: 0, expressionGap: 0, evidenceInsufficient: 0, realGap: 0, unknown: 0 }
  for (const r of requirements) {
    if (r.status === '已匹配') counts.matched += 1
    else if (r.status === '可迁移') counts.transferable += 1
    else if (r.status === '表达缺口') counts.expressionGap += 1
    else if (r.status === '证据不足') counts.evidenceInsufficient += 1
    else if (r.status === '真实缺口') counts.realGap += 1
    else counts.unknown += 1
  }
  const priorityGaps = requirements.filter((r) => ['表达缺口', '证据不足', '真实缺口', '待确认'].includes(r.status)).slice(0, 5).map((r) => ({
    requirementId: r.id,
    status: r.status,
    action: r.status === '表达缺口' ? '调整表达' : r.status === '证据不足' || r.status === '待确认' ? '补证据' : '补能力',
    nextStep: r.nextStep
  }))
  let decision = '建议投递'
  const reasons = []
  const unmetGate = hardGates.filter((g) => g.status === 'unmet')
  const unknownGate = hardGates.filter((g) => g.status === 'unknown')
  if (unmetGate.length) { decision = '谨慎投递'; reasons.push(`硬性门槛未满足：${unmetGate.map((g) => g.requirement).join('；')}`) }
  else if (unknownGate.length) { decision = '补充材料后投递'; reasons.push(`硬性门槛待确认：${unknownGate.map((g) => g.requirement).join('；')}`) }
  else if (counts.realGap >= 2) { decision = '谨慎投递'; reasons.push(`存在 ${counts.realGap} 项真实缺口，需评估匹配度`) }
  else if (counts.expressionGap + counts.evidenceInsufficient > 0) { decision = '补充材料后投递'; reasons.push(`存在表达缺口/证据不足 ${counts.expressionGap + counts.evidenceInsufficient} 项，可先补强`) }
  reasons.push(`直接证据 ${counts.matched} 项，表达缺口 ${counts.expressionGap} 项，真实缺口 ${counts.realGap} 项`)
  return {
    jobContext: 'full', matchEngine: 'local_keyword',
    note: '本地规则匹配，未经模型语义判断',
    requirements, hardGates, priorityGaps, decision, decisionReasons: reasons, counts
  }
}

// ---------- S05 审计 ----------
function parseYearMonth(value) {
  const s = str(value)
  if (/至今|现在|目前|present|now/i.test(s)) return { current: true }
  const m = s.match(/((?:19|20)\d{2})(?:\D+(\d{1,2}))?/)
  if (!m) return null
  return { year: Number(m[1]), month: m[2] ? Number(m[2]) : 12, current: false }
}
function compareYearMonth(a, b) {
  if (a.year !== b.year) return a.year - b.year
  return a.month - b.month
}
function auditContent(content, ctx = {}) {
  const findings = []
  const push = (code, message, extra = {}, severity = 'warning') => findings.push({ code, message, severity, ...extra })
  // 时间冲突
  let currentCount = 0
  for (const item of content.items) {
    const s = parseYearMonth(item.start)
    const e = parseYearMonth(item.end)
    if (e && e.current) currentCount += 1
    if (s && e && !e.current && compareYearMonth(e, s) < 0) {
      push('TIME_CONFLICT', `条目时间倒置：${item.title || item.org || item.id}（${item.start}–${item.end}）`, { path: `items[${item.id}].end`, quote: `${item.start}–${item.end}`, why: '结束时间早于开始时间', fix: '核对并修正起止时间' }, 'blocking')
    }
    const text = item.bullets.join('\n')
    if (text) {
      // 团队成果写个人
      if (TEAM_MARK_RE.test(text) && /(主导|独立负责|负责人|Owner|独立|个人)/.test(text)) {
        push('TEAM_AS_PERSONAL', `团队/参与经历出现个人主导表述：${item.title || item.org || item.id}`, { path: `items[${item.id}].bullets`, quote: text.slice(0, 120), why: '团队成果不应写成个人主导', fix: '保留团队边界，写明个人负责模块' })
      }
      // 测算写成实现
      if (/(测算|预计|目标|计划|模拟)/.test(text) && /(实现|达成|带来|已提升|已降低|已增长|已节省)/.test(text)) {
        push('ESTIMATE_AS_ACTUAL', `测算/预计结果出现已实现表述：${item.title || item.org || item.id}`, { path: `items[${item.id}].bullets`, quote: text.slice(0, 120), why: '测算/预计不是已实现结果', fix: '保留预计/测算限定词，或补充实际验证数据' })
      }
      // 强主张无账本
      const strong = text.match(STRONG_ROLE_RE) || []
      if (strong.length && !claimConfirmsText(collectConfirmedClaims(ctx.claims), text)) {
        push('STRONG_CLAIM_UNVERIFIED', `强主张缺少已确认证据：${strong.slice(0, 2).join('、')}`, { path: `items[${item.id}].bullets`, quote: text.slice(0, 120), why: '主导/负责人等强主张需要证据与个人边界', fix: '补充账本证据或降级为参与/负责模块' })
        if (!text.includes('参与') && !text.includes('协同')) push('ROLE_INFLATION', `可能出现贡献升级：${strong.slice(0, 2).join('、')}`, { path: `items[${item.id}].bullets`, quote: text.slice(0, 120), why: '需确认是否有主导/决策/交付证据', fix: '确认证据或降级表述' })
      }
      // 技能等级
      if (/精通|熟练掌握/.test(text) && !/项目|开发|使用|设计|搭建|负责/.test(text)) {
        push('SKILL_LEVEL_INFLATION', '技能等级表述缺少项目证据', { path: `items[${item.id}].bullets`, quote: text.slice(0, 120), why: '精通/熟练掌握需项目印证', fix: '补充项目证据或改为熟悉/了解' })
      }
    }
  }
  if (currentCount > 1) push('TIME_CONFLICT', `存在 ${currentCount} 段“至今”经历，请核对时间线`, { path: 'items', quote: `${currentCount} 段至今`, why: '可能时间线冲突', fix: '核对是否均为当前经历' })
  // 账本状态不可用
  if (ctx.claims) {
    const list = Array.isArray(ctx.claims) ? ctx.claims : (Array.isArray(ctx.claims.claims) ? ctx.claims.claims : [])
    const fullText = contentTextForChecks(content)
    for (const c of list) {
      if (!isPlain(c)) continue
      if (['待确认', '已过期', '不采用'].includes(c.verification_status)) {
        const wording = str(c.candidate_wording)
        if (wording && !wording.startsWith('[') && textIncludesAny(fullText, [wording])) {
          push('LEDGER_STATUS_UNUSABLE', `正文使用了${c.verification_status}主张：${wording.slice(0, 40)}`, { path: 'content', quote: wording.slice(0, 80), why: `账本状态为${c.verification_status}，不应进入正文`, fix: '待确认后再写入或删除' })
        }
      }
    }
  }
  // JD 污染：JD 关键词出现在摘要/技能但条目无证据
  if (isPlain(ctx.job)) {
    const jdKws = jdKeywordsFor(ctx.job)
    const itemText = content.items.map((it) => it.bullets.join('\n')).join('\n')
    for (const kw of jdKws) {
      const inSummary = textIncludesAny(content.basic.summary, [kw])
      const inSkills = content.skills.some((s) => textIncludesAny(s, [kw]))
      const inItems = textIncludesAny(itemText, [kw])
      if ((inSummary || inSkills) && !inItems) {
        push('JD_AS_EXPERIENCE', `岗位关键词出现在摘要/技能但无经历证据：${kw}`, { path: 'basic.summary', quote: kw, why: 'JD 要求不得写成个人已具备的能力', fix: '补充真实经历证据或从摘要/技能移除' })
      }
    }
  }
  // 占位符
  const ph = JSON.stringify(content).match(PLACEHOLDER_RE) || []
  if (ph.length) {
    push('PLACEHOLDER_IN_FINAL', `正文存在 ${ph.length} 处占位符`, { path: 'content', quote: ph.slice(0, 2).join('、'), why: '正式成稿/导出前必须清理占位符', fix: '补充事实或删除占位符' }, ctx.exportContext ? 'blocking' : 'warning')
  }
  // 数字缺少口径（保守）
  for (const item of content.items) {
    for (const b of item.bullets) {
      if (/\d/.test(b) && /(提升|降低|增长|减少|节省|转化|留存)/.test(b) && !/(%|ms|毫秒|秒|分钟|小时|天|周|月|年|元|万|亿|倍|人|个|条|次|期|QPS|DAU|MAU|GMV|口径|预计|测算|统计)/.test(b)) {
        push('METRIC_WITHOUT_SCOPE', '数字结果缺少口径/时间/范围', { path: `items[${item.id}].bullets`, quote: b.slice(0, 100), why: '指标需注明口径、时间窗口或范围', fix: '补充口径/时间/范围，或说明为团队/阶段结果' })
      }
    }
  }
  return findings
}
function runLocalS05(before, scope, ctx) {
  const findings = auditContent(before, ctx)
  return { content: clone(before), skippedLocked: 0, audit: { ok: findings.filter((f) => f.severity === 'blocking').length === 0, findings, counts: { blocking: findings.filter((f) => f.severity === 'blocking').length, warning: findings.filter((f) => f.severity === 'warning').length, info: 0 }, summary: findings.length ? `发现 ${findings.length} 项事实风险，请查看` : '未发现事实风险' } }
}

// ---------- 预览/补丁（内部兜底；W5 可用时由 route 替换） ----------
function makeId(prefix) { return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` }
function lineAnchorFor(desc, beforeRaw, afterRaw) {
  const rawBefore = str(beforeRaw)
  const beforePlain = plainFromFormatting(rawBefore)
  const afterPlain = plainFromFormatting(afterRaw)
  let start = 0
  while (start < beforePlain.length && start < afterPlain.length && beforePlain[start] === afterPlain[start]) start += 1
  let endB = beforePlain.length; let endA = afterPlain.length
  while (endB > start && endA > start && beforePlain[endB - 1] === afterPlain[endA - 1]) { endB -= 1; endA -= 1 }
  const mapped = rawRangeForPlain(rawBefore, start, endB)
  const mappedAfter = rawRangeForPlain(afterRaw, start, endA)
  if (!mapped || !mappedAfter) return null
  const segment = {
    targetId: desc.targetId, itemId: desc.itemId || null, sectionId: desc.sectionId || null, field: desc.field || null, lineIndex: desc.lineIndex,
    start, end: endB, quote: beforePlain.slice(start, endB),
    prefix: beforePlain.slice(Math.max(0, start - 24), start),
    suffix: beforePlain.slice(endB, endB + 24),
    occurrence: beforePlain.slice(0, start).split(beforePlain.slice(start, endB)).length - 1
  }
  return {
    anchor: { kind: 'range', segments: [segment] },
    op: { op: 'replace', target: { kind: 'range', segments: [segment] }, before: rawBefore.slice(mapped.rawStart, mapped.rawEnd), after: afterRaw.slice(mappedAfter.rawStart, mappedAfter.rawEnd), beforePlain: beforePlain.slice(start, endB), afterPlain: afterPlain.slice(start, endA) }
  }
}
function buildInternalPatchAndPreview(before, after, opts = {}) {
  const skillId = opts.skillId || ''
  const scope = opts.scope || { kind: 'resume' }
  const reason = opts.reason || ''
  const ops = []
  const changes = []
  const addChange = (anchor, section, beforeText, afterText, kind, risk = 'none') => {
    changes.push({ anchor, section, before: beforeText, after: afterText, reason: reason || defaultReason(skillId, kind), kind, locked: false, risk })
  }
  const addLineChange = (desc, beforeRaw, afterRaw, kind = 'rewrite') => {
    if (beforeRaw === afterRaw) return
    if (scope.kind === 'range') {
      const built = lineAnchorFor(desc, beforeRaw, afterRaw)
      if (built) {
        ops.push({ id: `op_${ops.length + 1}`, ...built.op, reason: reason || defaultReason(skillId, kind), risk: 'none' })
        addChange(built.anchor, desc.sectionId || 'content', built.op.before, built.op.after, kind)
        return
      }
    }
    const anchor = { kind: 'field', targetId: desc.targetId, itemId: desc.itemId || null, sectionId: desc.sectionId || null, field: desc.field || null, lineIndex: desc.lineIndex }
    ops.push({
      id: `op_${ops.length + 1}`, op: 'replace', target: anchor,
      before: beforeRaw, after: afterRaw, beforePlain: plainFromFormatting(beforeRaw), afterPlain: plainFromFormatting(afterRaw),
      reason: reason || defaultReason(skillId, kind), risk: 'none'
    })
    addChange(anchor, desc.sectionId || 'content', beforeRaw, afterRaw, kind)
  }
  // layout
  if (JSON.stringify(before.layout) !== JSON.stringify(after.layout)) {
    ops.push({
      id: `op_${ops.length + 1}`, op: 'replace', target: { kind: 'resume', field: 'layout' },
      before: JSON.stringify(before.layout), after: JSON.stringify(after.layout),
      beforeValue: clone(before.layout), afterValue: clone(after.layout),
      reason: reason || '显式 S06 收紧版式', risk: 'none'
    })
    addChange({ kind: 'resume', field: 'layout' }, 'layout', JSON.stringify(before.layout), JSON.stringify(after.layout), 'rewrite')
  }
  // summary
  if (before.basic.summary !== after.basic.summary) {
    const bLines = before.basic.summary.split('\n'); const aLines = after.basic.summary.split('\n')
    if (bLines.length === aLines.length) {
      for (let i = 0; i < bLines.length; i += 1) {
        if (bLines[i] === aLines[i]) continue
        const desc = { targetId: `summary:${i}`, sectionId: 'summary', field: 'summary', lineIndex: i }
        addLineChange(desc, bLines[i], aLines[i])
      }
    } else {
      const anchor = { kind: 'field', targetId: 'basic.summary', itemId: null, sectionId: 'summary', field: 'summary', lineIndex: null }
      ops.push({ id: `op_${ops.length + 1}`, op: 'replace', target: anchor, before: before.basic.summary, after: after.basic.summary, beforePlain: plainFromFormatting(before.basic.summary), afterPlain: plainFromFormatting(after.basic.summary), reason: reason || defaultReason(skillId, 'rewrite'), risk: 'none' })
      addChange(anchor, 'summary', before.basic.summary, after.basic.summary, 'rewrite')
    }
  }
  // skills
  if (JSON.stringify(before.skills) !== JSON.stringify(after.skills)) {
    const anchor = { kind: 'field', targetId: 'skills', itemId: null, sectionId: 'skills', field: 'skills', lineIndex: null }
    ops.push({ id: `op_${ops.length + 1}`, op: 'move', target: anchor, before: JSON.stringify(before.skills), after: JSON.stringify(after.skills), beforeValue: clone(before.skills), afterValue: clone(after.skills), reason: reason || defaultReason(skillId, 'reorder'), risk: 'none' })
    addChange(anchor, 'skills', before.skills.join('、'), after.skills.join('、'), 'reorder')
  }
  // items
  const beforeById = new Map(before.items.map((it) => [it.id, it]))
  for (const item of after.items) {
    const b = beforeById.get(item.id)
    if (!b) continue
    if (JSON.stringify(b.bullets) === JSON.stringify(item.bullets)) continue
    if (b.bullets.length === item.bullets.length) {
      for (let i = 0; i < b.bullets.length; i += 1) {
        if (b.bullets[i] === item.bullets[i]) continue
        const desc = { targetId: `item:${item.id}:bullets:${i}`, itemId: item.id, sectionId: item.type, field: 'bullets', lineIndex: i }
        addLineChange(desc, b.bullets[i], item.bullets[i])
      }
    } else {
      const anchor = { kind: 'field', targetId: `item:${item.id}:bullets`, itemId: item.id, sectionId: item.type, field: 'bullets', lineIndex: null }
      ops.push({ id: `op_${ops.length + 1}`, op: 'replace', target: anchor, before: JSON.stringify(b.bullets), after: JSON.stringify(item.bullets), beforeValue: clone(b.bullets), afterValue: clone(item.bullets), reason: reason || defaultReason(skillId, 'compress'), risk: 'none' })
      addChange(anchor, item.type, b.bullets.join('；'), item.bullets.join('；'), 'rewrite')
    }
  }
  // custom sections
  const beforeSecs = new Map(before.customSections.map((s) => [s.id, s]))
  for (const sec of after.customSections) {
    const bsec = beforeSecs.get(sec.id)
    if (!bsec) continue
    if (bsec.lines.join('\n') !== sec.lines.join('\n')) {
      if (bsec.lines.length === sec.lines.length) {
        for (let i = 0; i < bsec.lines.length; i += 1) {
          if (bsec.lines[i] === sec.lines[i]) continue
          const desc = { targetId: `customsec:${sec.id}:line:${i}`, sectionId: `custom:${sec.id}`, customSectionId: sec.id, field: 'lines', lineIndex: i }
          addLineChange(desc, bsec.lines[i], sec.lines[i])
        }
      } else {
        const anchor = { kind: 'field', targetId: `customsec:${sec.id}:lines`, sectionId: `custom:${sec.id}`, field: 'lines' }
        ops.push({ id: `op_${ops.length + 1}`, op: 'replace', target: anchor, before: JSON.stringify(bsec.lines), after: JSON.stringify(sec.lines), beforeValue: clone(bsec.lines), afterValue: clone(sec.lines), reason: reason || defaultReason(skillId, 'compress'), risk: 'none' })
        addChange(anchor, `custom:${sec.id}`, bsec.lines.join('\n'), sec.lines.join('\n'), 'rewrite')
      }
    }
    const bItems = new Map(bsec.items.map((it) => [it.id, it]))
    for (const item of sec.items) {
      const bi = bItems.get(item.id)
      if (!bi || JSON.stringify(bi.bullets) === JSON.stringify(item.bullets)) continue
      if (bi.bullets.length === item.bullets.length) {
        for (let i = 0; i < bi.bullets.length; i += 1) {
          if (bi.bullets[i] === item.bullets[i]) continue
          const desc = { targetId: `customsec:${sec.id}:item:${item.id}:bullets:${i}`, itemId: item.id, sectionId: `custom:${sec.id}`, customSectionId: sec.id, field: 'bullets', lineIndex: i }
          addLineChange(desc, bi.bullets[i], item.bullets[i])
        }
      } else {
        const anchor = { kind: 'field', targetId: `customsec:${sec.id}:item:${item.id}:bullets`, itemId: item.id, sectionId: `custom:${sec.id}`, field: 'bullets' }
        ops.push({ id: `op_${ops.length + 1}`, op: 'replace', target: anchor, before: JSON.stringify(bi.bullets), after: JSON.stringify(item.bullets), beforeValue: clone(bi.bullets), afterValue: clone(item.bullets), reason: reason || defaultReason(skillId, 'compress'), risk: 'none' })
        addChange(anchor, `custom:${sec.id}`, bi.bullets.join('；'), item.bullets.join('；'), 'rewrite')
      }
    }
  }
  const hasRealChange = ops.length > 0
  const summary = hasRealChange ? `${skillId} 修改 ${changes.length} 处` : (opts.noChangeSummary || '内容已较完整')
  const patch = {
    patchId: hasRealChange ? makeId('patch') : 'patch_empty',
    skillId, baseRevision: opts.baseRevision ?? null, baseHash: opts.baseHash || contentHashForSkills(before),
    scope, ops, summary, source: 'local', offline: true, createdAt: opts.now || new Date().toISOString()
  }
  const preview = {
    hasRealChange,
    summary,
    diff: changes,
    risks: opts.risks || [],
    oneLineHint: hasRealChange ? null : (opts.oneLineHint || null)
  }
  return { patch, preview }
}
function defaultReason(skillId, kind) {
  if (kind === 'reorder') return '按岗位相关度重排已有内容，未新增事实'
  if (kind === 'compress') return '显式 S06 压缩：保留关键成果与链接，未编造事实'
  if (skillId === 'S04') return '局部精修：规范标点/措辞，未改变事实'
  if (skillId === 'S03') return '经历重构：基于原文事实整理表达，未新增指标'
  if (skillId === 'S02') return '岗位匹配：按已有事实重排/强调，未写入 JD 要求'
  return '整体优化：去冗余/规范表达，未新增事实'
}

// ---------- A3 拟补充草案（用户主动新增/补充信息，先草案确认再写入） ----------
const ADDITION_SECTION_ALIASES = [
  { id: 'summary', words: ['个人优势', '自我评价', '个人总结', '个人简介', '摘要', '简介'] },
  { id: 'skills', words: ['专业技能', '技能清单', '技术栈', '技能'] },
  { id: 'experience', words: ['工作经历', '实习经历'] },
  { id: 'project', words: ['项目经历', '项目经验'] },
  { id: 'education', words: ['教育经历', '教育背景', '学历'] }
]
function additionSectionTitle(content, sid) {
  if (sid.startsWith('custom:')) {
    const sec = (content.customSections || []).find((s) => s && s.id === sid.slice(7))
    return (sec && sec.title) || sid.slice(7)
  }
  const fallback = { summary: '个人优势', skills: '专业技能', experience: '工作经历', project: '项目经历', education: '教育经历' }
  return (content.sectionTitles && content.sectionTitles[sid]) || fallback[sid] || sid
}
function additionTargetFromSection(content, sid) {
  const sectionId = str(sid)
  if (sectionId === 'summary') return { targetKind: 'summary', targetPath: 'basic.summary', sectionId: 'summary', targetLabel: additionSectionTitle(content, 'summary') }
  if (sectionId === 'skills') return { targetKind: 'skills', targetPath: 'skills', sectionId: 'skills', targetLabel: additionSectionTitle(content, 'skills') }
  if (sectionId.startsWith('custom:')) {
    const sec = (content.customSections || []).find((s) => s && s.id === sectionId.slice(7))
    if (!sec) return null
    if (sec.kind === 'items' && Array.isArray(sec.items) && sec.items.length) {
      const it = sec.items[0]
      return {
        targetKind: 'customItemBullets',
        targetPath: `customsec:${sec.id}:item:${it.id}:bullets`,
        sectionId,
        customSectionId: sec.id,
        itemId: it.id,
        targetLabel: `单段经历 · ${it.title || it.org || sec.title || it.id}`
      }
    }
    return {
      targetKind: 'customLines',
      targetPath: `customsec:${sec.id}:lines`,
      sectionId,
      customSectionId: sec.id,
      itemId: null,
      targetLabel: sec.title || sec.id
    }
  }
  if (['experience', 'project', 'education'].includes(sectionId)) {
    const it = (content.items || []).find((x) => x && x.type === sectionId)
    if (!it) return null
    return {
      targetKind: 'itemBullets',
      targetPath: `item:${it.id}:bullets`,
      sectionId,
      itemId: it.id,
      customSectionId: null,
      targetLabel: `单段经历 · ${it.title || it.org || it.id}`
    }
  }
  return null
}
function additionTargetForItem(content, itemId) {
  const found = findItem(content, str(itemId))
  if (!found) return null
  const it = found.item
  const custom = found.kind === 'customItem'
  return {
    targetKind: custom ? 'customItemBullets' : 'itemBullets',
    targetPath: custom ? `customsec:${found.customSectionId}:item:${it.id}:bullets` : `item:${it.id}:bullets`,
    sectionId: found.sectionId,
    itemId: it.id,
    customSectionId: found.customSectionId || null,
    targetLabel: `单段经历 · ${it.title || it.org || it.role || it.id}`
  }
}
function additionTargetFromTargetId(content, targetId) {
  const tid = str(targetId)
  if (tid === 'basic.summary' || tid.startsWith('summary:')) return additionTargetFromSection(content, 'summary')
  if (tid === 'skills') return additionTargetFromSection(content, 'skills')
  let m = tid.match(/^item:([^:]+):/)
  if (m) return additionTargetForItem(content, m[1])
  m = tid.match(/^customsec:([^:]+):item:([^:]+):/)
  if (m) return additionTargetForItem(content, m[2])
  m = tid.match(/^customsec:([^:]+):line/)
  if (m) return additionTargetFromSection(content, `custom:${m[1]}`)
  return null
}
function resolveAdditionTarget(content, scope, instruction) {
  const kind = scope && scope.kind ? scope.kind : 'resume'
  if (kind === 'section') return additionTargetFromSection(content, scope.sectionId)
  if (kind === 'item') return additionTargetForItem(content, scope.itemId)
  if (kind === 'field') return additionTargetFromTargetId(content, scope.targetId)
  if (kind === 'range') {
    const seg = Array.isArray(scope.segments) && scope.segments[0]
    if (seg && seg.targetId) return additionTargetFromTargetId(content, seg.targetId)
    return null
  }
  // 整份简历：优先按指令指向的板块/经历，否则默认个人优势
  const text = str(instruction)
  for (const sec of content.customSections || []) {
    if (sec && sec.title && text.includes(sec.title)) {
      const t = additionTargetFromSection(content, `custom:${sec.id}`)
      if (t) return t
    }
  }
  for (const p of ADDITION_SECTION_ALIASES) {
    if (p.words.some((w) => text.includes(w))) {
      const t = additionTargetFromSection(content, p.id)
      if (t) return t
    }
  }
  for (const it of content.items || []) {
    if (it && it.title && it.title.length >= 2 && text.includes(it.title)) {
      const t = additionTargetForItem(content, it.id)
      if (t) return t
    }
  }
  return additionTargetFromSection(content, 'summary')
}
function escapeRegExpLocal(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }
function extractAdditionCore(instruction, content) {
  let s = str(instruction).replace(/\s+/g, ' ').trim()
  if (!s) return ''
  const words = []
  for (const p of ADDITION_SECTION_ALIASES) words.push(...p.words)
  for (const sec of content.customSections || []) if (sec && sec.title) words.push(sec.title)
  const alt = dedupeStrings(words.filter((w) => w && w.length >= 2)).sort((a, b) => b.length - a.length).map(escapeRegExpLocal).join('|')
  if (alt) {
    s = s.replace(new RegExp(`^(?:请|麻烦|帮我|帮忙|我想|我要|希望)?\\s*(?:在|向|往|给|把|将)?\\s*(?:我的)?(?:${alt})(?:里面|中|里|内|部分|板块|方面|一栏)?\\s*(?:添加|加上|补充|新增|增加|写上|加入|写进)?(?:一下|一些|一点)?\\s*`), '')
    s = s.replace(new RegExp(`(?:在|向|往|给|把|将)?\\s*(?:我的)?(?:${alt})(?:里面|中|里|内|部分|板块|方面|一栏)?\\s*`), '')
  }
  s = s.replace(/^(?:请|麻烦|帮我|帮忙|我想|我要|希望)?\s*(?:添加|加上|补充|新增|增加|写上|加入|写进)(?:一下|一些|一点)?\s*/, '')
  s = s.replace(/^(?:在|向|往|给|把|将|关于|有关)\s*/, '')
  s = s.replace(/(?:的)?(?:相关信息|信息|相关内容|内容|知识|方面|方向|经历|等)+$/g, '')
  s = s.replace(/^[：:，,、\s]+|[：:，,、；;。！？!?\s]+$/g, '')
  return s.trim()
}
function makeAdditionDraftText(core, target) {
  let text = str(core).trim()
  if (!text) return ''
  text = text.replace(/(^|[^A-Za-z])ai(?![A-Za-z])/gi, '$1AI')
  if (target && target.targetKind === 'skills') {
    return text.replace(/[和及与]/g, '、').replace(/[。]+$/g, '').trim()
  }
  if (/相关$/.test(text)) text += '领域动态'
  else if (/相关领域$/.test(text)) text += '动态'
  if (!/[。！？.!?]$/.test(text)) text += '。'
  return text
}
/** 在线模型返回的拟补充草案安全检查：不得额外编造数字、主导升级或格式标记；不通过则回退本地确定性草案 */
export function isAdditionDraftSafe(text, context = {}) {
  const raw = str(text)
  if (!raw || raw.length > 600) return false
  if (/[<>]|\[\[|\]\]/.test(raw)) return false
  const instruction = str(context.instruction)
  const baseText = JSON.stringify(context.content || {})
  const allowed = new Set([...numericTokens(instruction), ...numericTokens(baseText)])
  for (const n of numericTokens(raw)) if (!allowed.has(n)) return false
  const strongRe = /(?:主导|独立负责|负责人|Owner|从0到1|牵头|全面负责|核心作者|第一作者)/i
  if (strongRe.test(raw) && !strongRe.test(instruction)) return false
  return true
}
export function buildAdditionDraftLocal(payload = {}) {
  const content = normalizeContentForSkills(payload.content || payload.profile || {})
  const scope = normalizeScopeForSkills(payload.scope || { kind: 'resume' }, content)
  const instruction = str(payload.instruction)
  const target = resolveAdditionTarget(content, scope, instruction)
  if (!target) throw new SkillError('SKILL_SCOPE_UNSUPPORTED', '当前范围暂不支持新增/补充草案，请改选个人优势、经历要点或专业技能')
  const core = extractAdditionCore(instruction, content)
  const text = makeAdditionDraftText(core, target)
  if (!text) throw new SkillError('INVALID_REQUEST', '未从指令中提取到可补充的要点，请直接说明要补充的内容')
  const summary = `已生成拟补充草案（${target.targetLabel}），请确认属实后写入草稿`
  return {
    summary,
    additionDraft: {
      text,
      targetKind: target.targetKind,
      targetPath: target.targetPath,
      sectionId: target.sectionId,
      itemId: target.itemId || null,
      customSectionId: target.customSectionId || null,
      targetLabel: target.targetLabel,
      source: 'local'
    },
    suggestions: []
  }
}

// ---------- 提示词 ----------
const COMMON_SYSTEM = [
  '你是 JobFlow 的资深中文简历优化顾问与事实审计员。你只基于用户当前简历中已有的事实做重组、强调、措辞和结构优化。',
  '硬性规则（违反任一规则的结果都会被程序拒绝）：',
  '1. 严禁编造：不得新增原文不存在的公司、学校、项目、职位、角色、时间、技能、证书、学历、奖项、链接、数字、百分比或成果；原文没有的数字一律不得出现。',
  '2. 严禁升级：不得把“参与/协助/配合/团队完成”升级为“主导/独立负责/负责人/Owner/从0到1/牵头/全面负责/核心作者/第一作者”；不得把“了解/熟悉”升级为“精通/熟练掌握”。',
  '3. 结果性质保持：预计/测算/目标/计划/模拟不得写成已实现/带来/提升/达成；团队结果不得写成个人结果。',
  '4. 不得把目标岗位 JD 的职责/要求/技能写成个人经历；JD 未体现的要求只能写入 suggestions。',
  '5. 不得改动结构保护字段：basic 的 name/phone/email/location/title/photo、customFields、sectionOrder、sectionTitles、skillLines、items 的 id/type/title/org/role/start/end/dateDash、customSections 结构、layout、links。',
  '6. 不得修改锁定/手改保护范围；不得修改当前 scope 以外的任何字段或顺序。',
  '7. 行内格式标记 [[h:...]]、[[bu:...]]、[[b:...]]、[[u:...]]、旧 [[重点]] 必须原样保留；不得输出 Markdown 或 HTML。',
  '8. 不得在正文插入 [建议补充：...] 或 [待补：...]；缺失事实写入 suggestions。',
  '9. 没有安全、有意义的改动时原样返回内容，并在 noChange.direction 给出一行换方向建议。',
  '10. 若用户指令要求新增原文不存在的事实且不在已确认事实中，不得改写正文硬凑或升级团队贡献，应保持正文不变（noChange）并在 suggestions 中提供贴合当前板块风格的拟补充草案。',
  '11. 只返回一个合法 JSON 对象，不要输出任何解释文字、Markdown 或代码围栏。'
].join('\n')
function scopedPayloadForPrompt(skillId, payload, content) {
  const scope = payload.scope || { kind: 'resume' }
  const kind = normalizeScopeKind(scope)
  const base = {
    skillId,
    mode: payload.mode || 'conservative',
    scope,
    instruction: payload.instruction || '',
    job: isPlain(payload.job) ? {
      title: payload.job.title || '', company: payload.job.company || '',
      jdText: str(payload.job.jdText).slice(0, 3000),
      parsed: isPlain(payload.job.parsed) ? payload.job.parsed : {}
    } : null
  }
  if (kind === 'resume') return { ...base, target: stripPhotoForSkills(content), outputShape: 'full content' }
  if (kind === 'section') {
    const sid = str(scope.sectionId || '')
    let target = {}
    if (sid === 'summary') target = { summary: content.basic.summary }
    else if (sid === 'skills') target = { skills: content.skills.slice() }
    else if (['experience', 'project', 'education'].includes(sid)) target = { items: content.items.filter((it) => it.type === sid) }
    else if (sid.startsWith('custom:')) {
      const sec = content.customSections.find((s) => s.id === sid.slice(7))
      target = sec ? { customSection: sec } : {}
    }
    return { ...base, target, outputShape: 'same scoped shape with only editable fields changed' }
  }
  if (kind === 'item') {
    const found = findItem(content, str(scope.itemId || ''))
    return { ...base, target: found ? { item: found.item, customSectionId: found.customSectionId || null } : {}, outputShape: 'item object or {bullets:[...]}' }
  }
  if (kind === 'field') {
    const desc = resolveTarget(content, str(scope.targetId || ''))
    return { ...base, target: { targetId: desc.targetId, text: desc.get() }, outputShape: '{"content":{"text":"..."}} or {"replacement":"..."}' }
  }
  if (kind === 'range') {
    let segs = []
    try { segs = resolveRange(content, normalizeScopeForSkills(scope, content)) } catch { segs = [] }
    const seg = segs[0] || {}
    return {
      ...base,
      target: {
        targetId: seg.targetId || '',
        text: seg.quote || (scope.segments && scope.segments[0] && (scope.segments[0].quote || scope.segments[0].text)) || '',
        beforeContext: seg.plain ? seg.plain.slice(Math.max(0, seg.start - 24), seg.start) : '',
        afterContext: seg.plain ? seg.plain.slice(seg.end, seg.end + 24) : ''
      },
      outputShape: '{"replacement":"只替换选中片段的新文本","changes":[],"suggestions":[],"noChange":null}'
    }
  }
  return base
}
export function buildSkillPrompt(skillId, payload = {}, options = {}) {
  const content = normalizeContentForSkills(payload.content || payload.profile || {})
  const scoped = scopedPayloadForPrompt(skillId, payload, content)
  const taskHints = {
    S01: '任务：对当前范围执行整体优化（保守/策略）；去冗余、统一表达与顺序，只基于已有事实。',
    S02: '任务：对照目标岗位逐条匹配与缺口分级，在当前范围重排已有技能/要点并给出 suggestions；不得把 JD 要求写成个人经历；返回 matchMatrix。',
    S03: '任务：在事实边界内按“业务问题/技术挑战→关键动作→交付产物→可感知结果”重构当前经历；不得虚构指标、方案对比或贡献。',
    S04: '任务：只精修用户选中片段，返回 replacement（只替换选区）；保留格式标记与标点；不改选区外任何字符。',
    S05: '任务：只读审计当前内容的事实、个人贡献边界、结果性质、JD 污染与占位符；返回 audit.findings，不改内容。',
    S06: '任务：显式压缩当前范围；保留项目一句话上下文、链接、锁定/身份/时间与关键成果；可收紧 layout；不得新增事实。'
  }
  const instruction = str(payload.instruction)
  const claimsInput = payload.claims || payload.confirmedClaims || null
  const confirmed = collectConfirmedClaims(claimsInput)
  const confirmedLines = confirmed.map((c) => str(c.candidate_wording || c.source_fact || '').slice(0, 160)).filter(Boolean)
  const additionMode = Boolean(payload.additionIntent)
  const lines = []
  if (instruction) lines.push(`用户明确指令（最高优先级，独立指令段）：${instruction}`)
  if (confirmedLines.length) lines.push(`已确认事实（用户明确确认属实，可写入/保留，不属于编造）：${confirmedLines.join('；')}`)
  lines.push(taskHints[skillId] || '任务：按 JobFlow 简历 Skill 规则处理当前范围。')
  lines.push(`作用范围：${JSON.stringify(payload.scope || { kind: 'resume' })}`)
  lines.push(`锁定/手改保护：${JSON.stringify(Array.isArray(payload.locks) ? payload.locks.map((l) => ({ kind: l.kind || (l.anchor && l.anchor.kind), id: l.id })) : (payload.locks || {}))}`)
  lines.push(`输入（仅当前范围与必要上下文）：${JSON.stringify(scoped)}`)
  if (additionMode) {
    lines.push('补充意图：本次为“拟补充草案”模式。只根据用户明确指令给出的事实范围，结合当前目标板块风格生成贴合文案；严禁额外编造数字、公司、学校、职位、技能或把参与升级为主导；仅返回草案，不得直接改写正文。')
    lines.push('返回 JSON：{"additionDraft":{"text":"拟补充到当前范围的文案"},"suggestions":[{"text":"可选补充建议"}],"noChange":{"direction":"一行说明"},"content":null,"changes":[]}')
  } else {
    lines.push('返回 JSON：{"content":<按 outputShape 返回的内容>,"replacement":"仅选区场景","changes":[{"path":"...","section":"...","before":"...","after":"...","reason":"具体中文理由","kind":"rewrite|reorder|compress|remove"}],"suggestions":[],"noChange":null,"matchMatrix":null,"audit":null}')
  }
  return { system: COMMON_SYSTEM, user: lines.join('\n'), scoped }
}

// ---------- 模型结果合并（服务端用） ----------
function mergeSectionItems(base, sectionId, modelItems) {
  if (!Array.isArray(modelItems)) throw new SkillError('AI_BAD_RESPONSE', '模型返回缺少 items 数组')
  const baseItems = base.items.filter((it) => it.type === sectionId)
  const modelIds = modelItems.map((it) => str(it && it.id))
  if (modelIds.length !== baseItems.length || modelIds.some((id) => !baseItems.some((b) => b.id === id))) {
    throw new SkillError('FACT_VIOLATION', '模型返回的条目集合与当前板块不一致（不得新增/删除条目）')
  }
  const cand = clone(base)
  for (const mit of modelItems) {
    const target = cand.items.find((it) => it.id === mit.id)
    if (!mit || !Array.isArray(mit.bullets)) throw new SkillError('AI_BAD_RESPONSE', `模型返回条目缺少 bullets：${mit && mit.id}`)
    const b = base.items.find((it) => it.id === mit.id)
    for (const field of ['title', 'org', 'role', 'start', 'end', 'type', 'dateDash']) {
      if (mit[field] !== undefined && str(mit[field]) !== str(b[field] || '')) throw new SkillError('PROTECTED_FIELD', `模型修改了受保护字段：${mit.id}.${field}`)
    }
    target.bullets = mit.bullets.map((x) => cleanStr(x, 2000)).filter(Boolean)
  }
  return cand
}
function mergeItem(base, itemId, modelItem) {
  const found = findItem(base, itemId)
  if (!found) throw new SkillError('ANCHOR_NOT_FOUND', `条目不存在：${itemId}`)
  const mit = isPlain(modelItem) && isPlain(modelItem.item) ? modelItem.item : modelItem
  if (!isPlain(mit) || !Array.isArray(mit.bullets)) throw new SkillError('AI_BAD_RESPONSE', '模型返回缺少 item.bullets')
  const b = found.item
  for (const field of ['title', 'org', 'role', 'start', 'end', 'type', 'dateDash']) {
    if (mit[field] !== undefined && str(mit[field]) !== str(b[field] || '')) throw new SkillError('PROTECTED_FIELD', `模型修改了受保护字段：${itemId}.${field}`)
  }
  const cand = clone(base)
  const target = findItem(cand, itemId).item
  target.bullets = mit.bullets.map((x) => cleanStr(x, 2000)).filter(Boolean)
  return cand
}
export function applyModelResult(baseInput, scopeInput, result) {
  const base = normalizeContentForSkills(baseInput)
  const scope = normalizeScopeForSkills(scopeInput, base)
  if (!isPlain(result)) throw new SkillError('AI_BAD_RESPONSE', '模型返回不是对象')
  const content = result.content
  if (scope.kind === 'resume') {
    if (!isPlain(content)) throw new SkillError('AI_BAD_RESPONSE', '模型返回缺少 content 对象')
    return normalizeContentForSkills(content)
  }
  if (scope.kind === 'section') {
    const sid = scope.sectionId
    if (sid === 'summary') {
      const val = typeof content === 'string' ? content : (isPlain(content) ? (typeof content.summary === 'string' ? content.summary : (isPlain(content.basic) ? content.basic.summary : '')) : '')
      if (typeof val !== 'string') throw new SkillError('AI_BAD_RESPONSE', '模型返回缺少 summary')
      const cand = clone(base); cand.basic.summary = cleanStr(val, 6000); return cand
    }
    if (sid === 'skills') {
      const arr = Array.isArray(content) ? content : (isPlain(content) && Array.isArray(content.skills) ? content.skills : null)
      if (!arr) throw new SkillError('AI_BAD_RESPONSE', '模型返回缺少 skills 数组')
      const cand = clone(base); cand.skills = arr.map((s) => cleanStr(s, 120)).filter(Boolean); return cand
    }
    if (['experience', 'project', 'education'].includes(sid)) {
      if (!isPlain(content)) throw new SkillError('AI_BAD_RESPONSE', '模型返回缺少 content 对象')
      return mergeSectionItems(base, sid, content.items)
    }
    if (sid.startsWith('custom:')) {
      const secId = sid.slice(7)
      if (!isPlain(content)) throw new SkillError('AI_BAD_RESPONSE', '模型返回缺少 content 对象')
      const ms = isPlain(content.customSection) ? content.customSection : content
      const cand = clone(base)
      const target = cand.customSections.find((s) => s.id === secId)
      if (!target) throw new SkillError('ANCHOR_NOT_FOUND', `自定义章节不存在：${secId}`)
      if (Array.isArray(ms.lines)) target.lines = ms.lines.map((x) => cleanStr(x, 4000)).filter(Boolean)
      if (Array.isArray(ms.items)) {
        if (ms.items.length !== target.items.length) throw new SkillError('FACT_VIOLATION', '不得新增/删除自定义条目')
        for (const mit of ms.items) {
          const ti = target.items.find((it) => it.id === mit.id)
          if (!ti) throw new SkillError('FACT_VIOLATION', `自定义条目不存在：${mit.id}`)
          if (Array.isArray(mit.bullets)) ti.bullets = mit.bullets.map((x) => cleanStr(x, 4000)).filter(Boolean)
        }
      }
      return cand
    }
    throw new SkillError('SKILL_SCOPE_UNSUPPORTED', `不支持的内容范围：${sid}`)
  }
  if (scope.kind === 'item') {
    if (isPlain(content) && !isPlain(content.item) && !Array.isArray(content.bullets) && (isPlain(content.basic) || Array.isArray(content.items))) {
      return normalizeContentForSkills(content)
    }
    return mergeItem(base, scope.itemId, content)
  }
  if (scope.kind === 'field') {
    const desc = resolveTarget(base, scope.targetId)
    const cand = clone(base); const d2 = resolveTarget(cand, scope.targetId)
    let val = ''
    if (typeof result.replacement === 'string') val = result.replacement
    else if (typeof content === 'string') val = content
    else if (isPlain(content) && typeof content.text === 'string') val = content.text
    else throw new SkillError('AI_BAD_RESPONSE', '模型返回缺少 replacement/text')
    if (desc.type === 'skills') throw new SkillError('SKILL_SCOPE_UNSUPPORTED', '不支持技能字段替换')
    d2.set(cleanStr(val, 6000)); return cand
  }
  if (scope.kind === 'range') {
    const resolved = resolveRange(base, scope)
    const replacements = Array.isArray(result.replacements) ? result.replacements : null
    if (typeof result.replacement !== 'string' && !replacements) throw new SkillError('AI_BAD_RESPONSE', '模型返回缺少 replacement')
    if (resolved.length > 1 && !replacements) throw new SkillError('AI_BAD_RESPONSE', '多段选区需要 replacements 数组')
    const cand = clone(base)
    const groups = new Map()
    resolved.forEach((seg, idx) => {
      if (!groups.has(seg.targetId)) groups.set(seg.targetId, [])
      groups.get(seg.targetId).push({ ...seg, replacement: replacements ? str(replacements[idx]) : result.replacement })
    })
    for (const [targetId, segs] of groups) {
      const desc = resolveTarget(cand, targetId)
      let raw = str(desc.get())
      for (const seg of segs.slice().sort((a, b) => b.rawStart - a.rawStart)) {
        raw = raw.slice(0, seg.rawStart) + seg.replacement + raw.slice(seg.rawEnd)
      }
      desc.set(raw)
    }
    return cand
  }
  throw new SkillError('SKILL_SCOPE_UNSUPPORTED', `不支持的 scope.kind：${scope.kind}`)
}

// ---------- 主入口：runSkillLocal ----------
export function runSkillLocal(payload = {}, options = {}) {
  const src = isPlain(payload) ? payload : {}
  const skillId = str(src.skillId)
  if (skillId === 'S07') throw new SkillError('SKILL_NOT_ENABLED', 'S07 价值挖掘本轮未启用（先整理）')
  if (skillId === 'S08') throw new SkillError('SKILL_SCOPE_UNSUPPORTED', 'S08 个性化话术请走话术接口')
  const def = SKILLS.find((s) => s.id === skillId && s.enabled)
  if (!def) throw new SkillError('INVALID_REQUEST', `未知或未启用的 Skill：${skillId}`)
  const contentInput = src.content || src.profile || src.draft || {}
  const before = normalizeContentForSkills(contentInput)
  const scope = normalizeScopeForSkills(src.scope, before)
  if (scope.kind === 'range') {
    if ((skillId === 'S03' || skillId === 'S04') && scope.multiItem) {
      throw new SkillError('ANCHOR_CROSS_SCOPE', `${skillId} 仅支持单条目/单字段范围，请改选整份或板块`)
    }
    resolveRange(before, scope) // 先校验锚点
  }
  const job = isPlain(src.job) ? src.job : null
  if (skillId === 'S02' && !job) throw new SkillError('JOB_REQUIRED', 'S02 岗位匹配必须关联岗位')
  const locks = src.locks || (isPlain(src.options) ? src.options.locks : null)
  const lockState = buildLockState(before, locks)
  const mode = ['conservative', 'strategy'].includes(str(src.mode)) ? str(src.mode) : 'conservative'
  const instruction = str(src.instruction)
  const allowRemove = src.allowRemove === true || (isPlain(src.options) && src.options.allowRemove === true)
  const overflow = src.overflow !== undefined ? src.overflow === true : (isPlain(src.pagination) ? Number(src.pagination.pageCount) > Number(src.pagination.targetPages || 1) : undefined)
  const claims = src.claims || src.confirmedClaims || null
  const ctx = {
    job, mode, instruction, locks, lockState, allowRemove, overflow, claims,
    exportContext: src.exportContext === true || (isPlain(src.options) && src.options.exportContext === true),
    tightenLayout: typeof options.tightenLayout === 'function' ? options.tightenLayout : (typeof src.tightenLayout === 'function' ? src.tightenLayout : null)
  }
  // A3：新增/补充类指令先生成拟补充草案（不直接改正文，待用户确认）
  if (src.additionIntent) {
    const add = buildAdditionDraftLocal({ content: before, scope, job, instruction, baseRevision: src.baseRevision ?? null, baseHash: src.baseHash || contentHashForSkills(before) })
    const patch = {
      patchId: 'patch_empty', skillId, baseRevision: src.baseRevision ?? null, baseHash: src.baseHash || contentHashForSkills(before),
      scope, ops: [], summary: add.summary, source: 'local', offline: true, createdAt: options.now || new Date().toISOString()
    }
    const preview = { hasRealChange: false, summary: add.summary, diff: [], risks: [], oneLineHint: add.summary }
    return {
      skillId, status: 'no_change', source: 'local', offline: true, content: before, patch, preview,
      suggestions: add.suggestions || [], warnings: [], violations: [], additionDraft: add.additionDraft,
      stats: { rewrites: 0, reorders: 0, compressions: 0, removals: 0, skippedLocked: 0 },
      oneLineHint: add.summary
    }
  }
  // S05 审计（只读）
  if (skillId === 'S05') {
    const auditRes = runLocalS05(before, scope, ctx)
    const warnings = auditRes.audit.findings.filter((f) => f.severity === 'warning')
    const violations = auditRes.audit.findings.filter((f) => f.severity === 'blocking')
    const patch = {
      patchId: 'patch_empty', skillId, baseRevision: src.baseRevision ?? null, baseHash: src.baseHash || contentHashForSkills(before),
      scope, ops: [], summary: auditRes.audit.summary, source: 'local', offline: true, createdAt: options.now || new Date().toISOString()
    }
    const preview = { hasRealChange: false, summary: auditRes.audit.summary, diff: [], risks: warnings, oneLineHint: auditRes.audit.summary }
    return {
      skillId, status: 'ok', source: 'local', offline: true, content: before, patch, preview,
      suggestions: [], warnings, violations, audit: auditRes.audit, stats: { rewrites: 0, reorders: 0, compressions: 0, removals: 0, skippedLocked: 0 }
    }
  }
  let res
  if (skillId === 'S01') res = runLocalS01(before, scope, ctx)
  else if (skillId === 'S02') res = runLocalS02(before, scope, ctx)
  else if (skillId === 'S03') res = runLocalS03(before, scope, ctx)
  else if (skillId === 'S04') res = runLocalS04(before, scope, ctx)
  else if (skillId === 'S06') res = runLocalS06(before, scope, ctx)
  else throw new SkillError('INVALID_REQUEST', `未实现的 Skill：${skillId}`)
  const after = normalizeContentForSkills(res.content)
  const validation = validateSkillResult(before, after, {
    skillId, scope, locks, job, claims, allowRemove, allowLayout: skillId === 'S06', exportContext: ctx.exportContext
  })
  if (!validation.ok) {
    const first = validation.violations[0]
    throw new SkillError(first.code || 'FACT_VIOLATION', first.message || 'Skill 本地结果未通过校验', { violations: validation.violations, reason: first.reason || null })
  }
  const same = JSON.stringify(before) === JSON.stringify(after)
  const warnings = [...validation.warnings]
  const suggestions = buildSuggestions(after, scope, job, { skillId })
  let oneLineHint = null
  let noChangeSummary = '内容已较完整，无需改动'
  if (same) {
    oneLineHint = res.noChangeDirection || (skillId === 'S06' ? '当前内容已满足页数/无需压缩；可改试 S01 整体优化或 S02 岗位匹配。' : '当前范围内没有安全、有意义的改动；可改试其他范围或补充真实证据。')
    noChangeSummary = oneLineHint
  }
  if (skillId === 'S06' && overflow === true) {
    const layoutAtMin = (() => {
      const l = after.layout
      return l.fontSize <= LAYOUT_LIMITS.fontSize.min + 1e-9 && l.lineHeight <= LAYOUT_LIMITS.lineHeight.min + 1e-9 && l.marginMm <= LAYOUT_LIMITS.marginMm.min + 1e-9 && (l.spacing === undefined || l.spacing <= LAYOUT_LIMITS.spacing.min + 1e-9)
    })()
    if (same || res.skippedLocked > 0 || !layoutAtMin) {
      warnings.push({ code: 'OVERFLOW_REMAINS', message: 'S06 压缩后仍可能溢出，请手动精简或允许删除低信息内容', severity: 'warning', path: 'layout', quote: '', why: '版式已达可读下限或没有可安全删减的内容', fix: '手动精简低信息要点或允许精简后重试' })
    }
  }
  if (skillId === 'S02' && res.matchMatrix) {
    for (const g of res.matchMatrix.hardGates || []) {
      if (g.status === 'unmet') warnings.push({ code: 'HARD_GATE_UNMET', message: `硬性门槛未满足：${g.requirement}`, severity: 'warning', path: 'matchMatrix.hardGates', quote: g.requirement, why: '硬性门槛不满足', fix: '谨慎投递或补充材料' })
      else if (g.status === 'unknown') warnings.push({ code: 'HARD_GATE_UNKNOWN', message: `硬性门槛待确认：${g.requirement}`, severity: 'warning', path: 'matchMatrix.hardGates', quote: g.requirement, why: '缺少决定性信息', fix: '人工确认' })
    }
  }
  // W5 引擎优先（route 可注入）；否则使用内部补丁
  let patchAndPreview = null
  const draftEngine = options.draft || (isPlain(src.draftEngine) ? src.draftEngine : null)
  if (draftEngine && typeof draftEngine.buildPatch === 'function' && !same) {
    try {
      const patch = draftEngine.buildPatch(before, after, {
        skillId, scope, baseRevision: src.baseRevision ?? null, baseHash: src.baseHash || contentHashForSkills(before),
        locks: Array.isArray(locks) ? locks : undefined, allowLayout: skillId === 'S06',
        reason: '', summary: `${skillId} 修改`, now: options.now
      })
      if (patch && Array.isArray(patch.violations) && patch.violations.length) {
        const v = patch.violations[0]
        throw new SkillError(v.code || 'FACT_VIOLATION', v.message || '补丁校验失败', { violations: patch.violations })
      }
      let preview
      if (typeof draftEngine.diffContent === 'function') {
        const diff = draftEngine.diffContent(before, after, { locks: Array.isArray(locks) ? locks : undefined })
        const changes = (diff.changes || []).map((c) => ({ ...c, reason: c.reason || defaultReason(skillId, c.kind), risk: c.risk || 'none' }))
        preview = { hasRealChange: Boolean(diff.hasRealChange), summary: `${skillId} 修改 ${changes.length} 处`, diff: changes, risks: warnings, oneLineHint: null }
      }
      if (!preview) preview = buildInternalPatchAndPreview(before, after, { skillId, scope, baseRevision: src.baseRevision, baseHash: src.baseHash || contentHashForSkills(before), locks, risks: warnings, now: options.now }).preview
      patch.source = 'local'; patch.offline = true
      if (!patch.patchId) patch.patchId = makeId('patch')
      patchAndPreview = { patch, preview }
    } catch (err) {
      if (err instanceof SkillError) throw err
      patchAndPreview = null
    }
  }
  if (!patchAndPreview) {
    patchAndPreview = buildInternalPatchAndPreview(before, after, {
      skillId, scope, baseRevision: src.baseRevision, baseHash: src.baseHash || contentHashForSkills(before),
      risks: warnings, oneLineHint, noChangeSummary, now: options.now
    })
  }
  const status = patchAndPreview.preview.hasRealChange ? 'ok' : 'no_change'
  if (status === 'no_change') {
    patchAndPreview.preview.oneLineHint = oneLineHint || patchAndPreview.preview.oneLineHint || '当前范围内没有安全改动，可改试其他范围或补充真实证据。'
    patchAndPreview.patch.summary = oneLineHint || patchAndPreview.patch.summary
  }
  const stats = {
    rewrites: patchAndPreview.preview.diff.filter((d) => d.kind === 'rewrite').length,
    reorders: patchAndPreview.preview.diff.filter((d) => d.kind === 'reorder').length,
    compressions: patchAndPreview.preview.diff.filter((d) => d.kind === 'rewrite' && skillId === 'S06').length,
    removals: 0,
    skippedLocked: res.skippedLocked || 0
  }
  return {
    skillId, status, source: 'local', offline: true, content: after,
    patch: patchAndPreview.patch, preview: patchAndPreview.preview,
    suggestions, warnings, violations: [],
    ...(res.matchMatrix ? { matchMatrix: res.matchMatrix } : {}),
    stats,
    oneLineHint: status === 'no_change' ? patchAndPreview.preview.oneLineHint : null
  }
}

export default {
  SKILLS, SKILL_IDS, SKILL_ERROR_CODES, SkillError,
  classifyJobCategory, inferContentType, recommendSkills,
  runSkillLocal, validateSkillResult, buildSkillPrompt, applyModelResult,
  normalizeContentForSkills, contentHashForSkills, plainFromFormatting,
  normalizeScopeForSkills, buildSkillPatchPreview, buildMatchMatrixForSkills,
  buildAdditionDraftLocal, isAdditionDraftSafe
}

// 供服务端路由/测试使用的额外导出（仍保持浏览器/服务端同构）
export function buildSkillPatchPreview(beforeInput, afterInput, opts = {}) {
  const before = normalizeContentForSkills(beforeInput)
  const after = normalizeContentForSkills(afterInput)
  const skillId = opts.skillId || ''
  const draftEngine = opts.draft || null
  if (draftEngine && typeof draftEngine.buildPatch === 'function' && JSON.stringify(before) !== JSON.stringify(after)) {
    try {
      const patch = draftEngine.buildPatch(before, after, {
        skillId, scope: opts.scope, baseRevision: opts.baseRevision ?? null,
        baseHash: opts.baseHash || contentHashForSkills(before),
        locks: Array.isArray(opts.locks) ? opts.locks : undefined,
        allowLayout: skillId === 'S06', reason: opts.reason || '', summary: `${skillId} 修改`, now: opts.now
      })
      if (patch && Array.isArray(patch.violations) && patch.violations.length) {
        const v = patch.violations[0]
        throw new SkillError(v.code || 'FACT_VIOLATION', v.message || '补丁校验失败', { violations: patch.violations })
      }
      let preview
      if (typeof draftEngine.diffContent === 'function') {
        const diff = draftEngine.diffContent(before, after, { locks: Array.isArray(opts.locks) ? opts.locks : undefined })
        const changes = (diff.changes || []).map((c) => ({ ...c, reason: c.reason || defaultReason(skillId, c.kind), risk: c.risk || 'none' }))
        preview = { hasRealChange: Boolean(diff.hasRealChange), summary: `${skillId} 修改 ${changes.length} 处`, diff: changes, risks: opts.risks || [], oneLineHint: null }
      }
      if (!preview) preview = buildInternalPatchAndPreview(before, after, { ...opts, skillId, scope: opts.scope, baseRevision: opts.baseRevision, baseHash: opts.baseHash || contentHashForSkills(before) }).preview
      patch.source = 'local'; patch.offline = true
      if (!patch.patchId) patch.patchId = makeId('patch')
      return { patch, preview }
    } catch (err) {
      if (err instanceof SkillError) throw err
    }
  }
  return buildInternalPatchAndPreview(before, after, { ...opts, skillId, scope: opts.scope, baseRevision: opts.baseRevision, baseHash: opts.baseHash || contentHashForSkills(before) })
}
export function buildMatchMatrixForSkills(content, job) {
  return buildMatchMatrix(normalizeContentForSkills(content), job)
}

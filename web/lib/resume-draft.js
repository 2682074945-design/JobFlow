// JobFlow V2 — 草稿、选区锚点、修订、补丁与锁定引擎（浏览器/服务端同构，无 Node 依赖）
// 契约：W0/契约.md §4、§6；由 packages/resume/draft.mjs 原样再导出，服务端与浏览器同 API。

const ITEM_TYPES = ['education', 'experience', 'project']
const BASIC_FIELDS = ['name', 'title', 'email', 'phone', 'location', 'summary', 'photo']
const BASIC_PROTECTED_FIELDS = ['name', 'title', 'email', 'phone', 'location', 'photo']
const SECTION_IDS = ['summary', 'experience', 'project', 'education', 'skills']
const DEFAULT_SECTION_ORDER = ['summary', 'experience', 'project', 'education', 'skills']
const DEFAULT_SECTION_TITLES = {
  summary: '个人优势',
  experience: '工作经历',
  project: '项目经历',
  education: '教育经历',
  skills: '专业技能'
}
const LAYOUT_DEFAULTS = { fontSize: 9.5, lineHeight: 1.35, marginMm: 10 }
const LAYOUT_LIMITS = {
  fontSize: { min: 9, max: 13, step: 0.5 },
  lineHeight: { min: 1, max: 1.8, step: 0.01 },
  marginMm: { min: 8, max: 25, step: 1 },
  spacing: { min: 0.7, max: 1.3, step: 0.05 }
}
const CUSTOM_FIELD_LIMIT = 40
const CUSTOM_SECTION_LIMIT = 30
const CUSTOM_SECTION_ITEM_LIMIT = 100
const SKILL_LINE_LIMIT = 30
const PHOTO_MAX_LENGTH = 600000
const PHOTO_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,/i
const BASE64_BODY_RE = /^[A-Za-z0-9+/]+={0,2}$/
const LINK_TYPES = ['github', 'demo', 'portfolio', 'custom']
const LINK_DEFAULT_LABELS = { github: 'GitHub', demo: '在线演示', portfolio: '作品集', custom: '' }
const FORMAT_MARKER_RE = /\[\[([^\]\n]+)\]\]/g
const FORMAT_PREFIX_RE = /^(bu|b|u|h):/
const LOCK_KINDS = ['range', 'item', 'section', 'field', 'link', 'resume']
const MAX_UNDO = 50
const CONTEXT_PADDING = 24

let idCounter = 0

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function deepClone(value) {
  if (value === undefined) return undefined
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value)
    } catch {
      // fall through
    }
  }
  return JSON.parse(JSON.stringify(value))
}

function nowIso() {
  return new Date().toISOString()
}

function createId(prefix = 'id') {
  idCounter += 1
  const time = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 7)
  return `${prefix}_${time}${idCounter.toString(36)}${rand}`
}

function str(value) {
  if (value === null || value === undefined) return ''
  return String(value)
}

function cleanStr(value, maxLength = 4000) {
  const s = typeof value === 'string' ? value : str(value)
  return s.replace(/\r\n?/g, '\n').trim().slice(0, maxLength)
}

function toStringArray(value, maxItems = 200, maxLength = 2000) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const entry of value) {
    if (entry === null || entry === undefined) continue
    if (typeof entry !== 'string') continue
    const cleaned = entry.replace(/\r\n?/g, '\n').trim().slice(0, maxLength)
    if (!cleaned) continue
    if (seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
    if (out.length >= maxItems) break
  }
  return out
}

function clampInt(n, min, max) {
  return Math.max(min, Math.min(max, n))
}

function utf8Bytes(text) {
  const s = String(text === null || text === undefined ? '' : text)
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s)
  const bytes = []
  for (let i = 0; i < s.length; i += 1) {
    let code = s.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
        i += 1
      }
    }
    if (code < 0x80) bytes.push(code)
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
  }
  return new Uint8Array(bytes)
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n))
}

function sha256Bytes(bytes) {
  const len = bytes.length
  const bitLen = len * 8
  const paddedLen = (((len + 9 + 63) >> 6) << 6)
  const buf = new Uint8Array(paddedLen)
  buf.set(bytes)
  buf[len] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000))
  view.setUint32(paddedLen - 4, bitLen >>> 0)
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ])
  const w = new Uint32Array(64)
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = h[0]; let b = h[1]; let c = h[2]; let d = h[3]
    let e = h[4]; let f = h[5]; let g = h[6]; let hh = h[7]
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0
      hh = g; g = f; f = e; e = (d + temp1) >>> 0
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0
  }
  return Array.from(h).map((x) => x.toString(16).padStart(8, '0')).join('')
}

export function sha256Hex(text) {
  return sha256Bytes(utf8Bytes(text))
}

/** 稳定序列化：对象键按字典序排序、无多余空白、数组保序、undefined 省略、null 保留 */
export function stableStringify(value) {
  if (value === undefined) return 'null'
  if (value === null) return 'null'
  const t = typeof value
  if (t === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null'
  if (t === 'boolean' || t === 'string') return JSON.stringify(value)
  if (t === 'bigint') return JSON.stringify(String(value))
  if (Array.isArray(value)) {
    return `[${value.map((entry) => (entry === undefined ? 'null' : stableStringify(entry))).join(',')}]`
  }
  if (t === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
  }
  return 'null'
}

function layoutNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function normalizeLayoutValue(value, key) {
  const { min, max, step } = LAYOUT_LIMITS[key]
  const fallback = LAYOUT_DEFAULTS[key]
  const parsed = layoutNumber(value)
  if (parsed === null) return fallback
  const clamped = Math.max(min, Math.min(max, parsed))
  const snapped = Math.round(Number((clamped / step).toPrecision(12))) * step
  const bounded = Math.max(min, Math.min(max, snapped))
  if (step >= 1) return Math.round(bounded)
  const decimals = step === 0.5 ? 1 : 2
  return Number(bounded.toFixed(decimals))
}

function normalizeLayout(layout) {
  const src = isPlainObject(layout) ? layout : {}
  const out = {
    fontSize: normalizeLayoutValue(src.fontSize, 'fontSize'),
    lineHeight: normalizeLayoutValue(src.lineHeight, 'lineHeight'),
    marginMm: normalizeLayoutValue(src.marginMm, 'marginMm')
  }
  if (src.spacing !== undefined) out.spacing = normalizeLayoutValue(src.spacing, 'spacing')
  return out
}

function normalizePhoto(value) {
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  if (!raw || raw.length > PHOTO_MAX_LENGTH) return ''
  if (!PHOTO_DATA_URL_RE.test(raw)) return ''
  const body = raw.slice(raw.indexOf(',') + 1).replace(/\s+/g, '')
  if (!body || !BASE64_BODY_RE.test(body)) return ''
  return raw
}

function normalizeCustomFields(value) {
  const list = Array.isArray(value) ? value : []
  const out = []
  for (const entry of list) {
    if (!isPlainObject(entry)) continue
    const label = cleanStr(entry.label ?? entry.name ?? entry.key ?? '', 60)
    const val = cleanStr(entry.value ?? entry.content ?? entry.text ?? '', 300)
    if (!label && !val) continue
    out.push({ label, value: val })
    if (out.length >= CUSTOM_FIELD_LIMIT) break
  }
  return out
}

function normalizeDateDash(value) {
  const s = cleanStr(value, 4)
  return s === '—' || s === '–' || s === '-' ? s : ''
}

function normalizeCustomEntry(item = {}, index = 0) {
  const src = isPlainObject(item) ? item : {}
  const dateDash = normalizeDateDash(src.dateDash ?? src.dateSeparator)
  return {
    id: cleanStr(src.id, 80) || `citem_${index + 1}`,
    title: cleanStr(src.title ?? src.name ?? src.project ?? src.company ?? src.school, 200),
    org: cleanStr(src.org ?? src.organization ?? src.company ?? src.school ?? src.university, 200),
    role: cleanStr(src.role ?? src.position ?? src.degree ?? src.major, 200),
    start: cleanStr(src.start ?? src.startDate, 60),
    end: cleanStr(src.end ?? src.endDate, 60),
    ...(dateDash ? { dateDash } : {}),
    bullets: toStringArray(src.bullets ?? src.highlights ?? src.contentItems, 200, 4000),
    tags: toStringArray(src.tags, 40, 80)
  }
}

function normalizeSkillLines(value) {
  const list = Array.isArray(value) ? value : []
  const out = []
  const seen = new Set()
  for (const entry of list) {
    if (out.length >= SKILL_LINE_LIMIT) break
    let label = ''
    let content = ''
    if (typeof entry === 'string') {
      const raw = cleanStr(entry, 2000)
      if (!raw) continue
      const bold = raw.match(/^\[\[(?:b:|bu:)([^\]]+)\]\]([\s\S]*)$/)
      if (bold) {
        label = cleanStr(bold[1], 80)
        content = cleanStr(bold[2], 2000).replace(/^[：:]\s*/, '')
      } else {
        const colon = raw.match(/^([^：:]{1,24})[：:]\s*([\s\S]+)$/)
        if (colon) {
          label = cleanStr(colon[1], 80)
          content = cleanStr(colon[2], 2000)
        } else {
          content = raw
        }
      }
    } else if (isPlainObject(entry)) {
      label = cleanStr(entry.label ?? entry.name ?? entry.title ?? entry.heading, 80)
      content = cleanStr(entry.content ?? entry.value ?? entry.text ?? entry.items, 2000)
    }
    if (!label && !content) continue
    const key = `${label.toLowerCase()}\u0000${content.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ label, content })
  }
  return out
}

function normalizeCustomSections(value) {
  const list = Array.isArray(value) ? value : []
  const out = []
  const usedIds = new Set()
  for (let index = 0; index < list.length; index += 1) {
    const src = list[index]
    if (!isPlainObject(src)) continue
    if (out.length >= CUSTOM_SECTION_LIMIT) break
    let id = cleanStr(src.id, 80).replace(/[^\w\-]/g, '_') || `sec_${index + 1}`
    let suffix = 2
    while (usedIds.has(id)) {
      id = `sec_${index + 1}_${suffix}`
      suffix += 1
    }
    usedIds.add(id)
    const title = cleanStr(src.title ?? src.name ?? src.heading, 40)
    const rawItems = Array.isArray(src.items) ? src.items : []
    const items = rawItems
      .filter((it) => isPlainObject(it))
      .slice(0, CUSTOM_SECTION_ITEM_LIMIT)
      .map((it, itemIndex) => normalizeCustomEntry(it, itemIndex))
      .filter((it) => it.title || it.org || it.role || it.start || it.end || it.bullets.length || it.tags.length)
    const lines = toStringArray(src.lines ?? src.paragraphs ?? src.content, 200, 4000)
    const requestedKind = cleanStr(src.kind, 20)
    const kind = items.length ? 'entries' : (requestedKind === 'text' ? 'text' : 'lines')
    if (!title && !lines.length && !items.length) continue
    out.push({ id, title, kind, lines: items.length ? [] : lines, items })
  }
  return out
}

function normalizeSectionOrder(value, customSections = []) {
  const customIds = new Set((Array.isArray(customSections) ? customSections : []).map((sec) => sec && sec.id).filter(Boolean))
  const known = new Set(SECTION_IDS)
  const out = []
  const seen = new Set()
  const push = (id) => {
    if (!id || seen.has(id)) return
    if (!known.has(id) && !customIds.has(id)) return
    seen.add(id)
    out.push(id)
  }
  if (Array.isArray(value)) for (const raw of value) push(cleanStr(raw, 80))
  for (const id of DEFAULT_SECTION_ORDER) push(id)
  for (const id of customIds) push(id)
  return out
}

function normalizeSectionTitles(value) {
  const src = isPlainObject(value) ? value : {}
  const out = {}
  for (const id of SECTION_IDS) {
    const title = cleanStr(src[id], 40)
    out[id] = title || DEFAULT_SECTION_TITLES[id]
  }
  return out
}

function normalizeItem(item = {}, index = 0) {
  const src = isPlainObject(item) ? item : {}
  const rawType = cleanStr(src.type, 40).toLowerCase()
  const type = ITEM_TYPES.includes(rawType) ? rawType : 'experience'
  const title = cleanStr(src.title ?? src.name ?? src.project ?? src.company ?? src.school, 200)
  const org = cleanStr(src.org ?? src.organization ?? src.company ?? src.school ?? src.university, 200)
  const role = cleanStr(src.role ?? src.position ?? src.degree ?? src.major, 200)
  const dateDash = normalizeDateDash(src.dateDash ?? src.dateSeparator)
  return {
    id: cleanStr(src.id, 80) || `item_${index + 1}`,
    type,
    title,
    org,
    role,
    start: cleanStr(src.start ?? src.startDate, 60),
    end: cleanStr(src.end ?? src.endDate, 60),
    ...(dateDash ? { dateDash } : {}),
    bullets: toStringArray(src.bullets ?? src.highlights ?? src.contentItems, 200, 2000),
    tags: toStringArray(src.tags, 40, 80)
  }
}

function normalizeLinkUrl(value) {
  const s = cleanStr(value, 2048)
  if (!s || s.length > 2048) return ''
  if (!/^https?:\/\//i.test(s)) return ''
  try {
    const parsed = new URL(s)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
  } catch {
    return ''
  }
  return s
}

/** 链接规范化（契约 §3.1；W6 接管后以 W6 normalizeLinks 为准，字段形状保持一致） */
function normalizeLinks(value) {
  const list = Array.isArray(value) ? value : []
  const out = []
  const seen = new Set()
  for (let index = 0; index < list.length; index += 1) {
    const entry = list[index]
    if (!isPlainObject(entry)) continue
    const type = LINK_TYPES.includes(entry.type) ? entry.type : 'custom'
    let label = cleanStr(entry.label ?? entry.name, 60)
    if (!label) label = LINK_DEFAULT_LABELS[type] || ''
    if (type === 'custom' && !label) continue
    const url = normalizeLinkUrl(entry.url)
    if (!url) continue
    const projectTitle = cleanStr(entry.projectTitle ?? entry.project, 100)
    const itemId = cleanStr(entry.itemId, 80)
    const key = `${itemId}\u0000${url}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      id: cleanStr(entry.id, 80) || `lnk_${index + 1}`,
      type,
      label,
      url,
      projectTitle,
      itemId
    })
  }
  return out
}

/** 与 packages/shared/model.mjs normalizeContent 对齐，并补 links 缺省 []（W0 集成后保持同一哈希口径） */
export function normalizeContentForDraft(content = {}) {
  const src = isPlainObject(content) ? content : {}
  const basicSrc = isPlainObject(src.basic) ? src.basic : {}
  const basic = { name: '', title: '', email: '', phone: '', location: '', summary: '', photo: '' }
  for (const field of BASIC_FIELDS) {
    if (field === 'photo') continue
    basic[field] = cleanStr(basicSrc[field], field === 'summary' ? 6000 : 300)
  }
  basic.photo = normalizePhoto(basicSrc.photo)
  const layout = normalizeLayout(src.layout)
  const customFields = normalizeCustomFields(src.customFields ?? src.extraFields ?? basicSrc.customFields ?? basicSrc.extraFields)
  const skills = toStringArray(src.skills, 120, 120)
  const skillLines = normalizeSkillLines(src.skillLines ?? src.skillRows ?? src.skill_rows)
  const items = (Array.isArray(src.items) ? src.items : []).map((item, index) => normalizeItem(item, index))
  const customSections = normalizeCustomSections(src.customSections ?? src.extraSections)
  const sectionOrder = normalizeSectionOrder(src.sectionOrder, customSections)
  const sectionTitles = normalizeSectionTitles(src.sectionTitles)
  const links = normalizeLinks(src.links)
  return { basic, layout, customFields, skills, skillLines, items, sectionOrder, sectionTitles, customSections, links }
}

export const normalizeDraftContent = normalizeContentForDraft

export function contentHash(content) {
  return sha256Hex(stableStringify(normalizeContentForDraft(content)))
}

// ---------- 行内格式解析/序列化（保持旧 [[重点]] 兼容与真实 raw 偏移映射） ----------

function parseMarkedText(raw) {
  const source = str(raw)
  const cells = []
  const markers = []
  let plain = ''
  let cursor = 0
  FORMAT_MARKER_RE.lastIndex = 0
  let match
  const pushPlain = (text, startRaw, flags) => {
    for (let i = 0; i < text.length; i += 1) {
      const cell = {
        ch: text[i],
        rawIndex: startRaw + i,
        plainIndex: plain.length,
        bold: Boolean(flags && flags.bold),
        underline: Boolean(flags && flags.underline),
        legacy: Boolean(flags && flags.legacy),
        lead: Boolean(flags && flags.lead)
      }
      cells.push(cell)
      plain += text[i]
    }
  }
  while ((match = FORMAT_MARKER_RE.exec(source))) {
    const before = source.slice(cursor, match.index)
    if (before) pushPlain(before, cursor, null)
    const inner = match[1]
    let flags = { bold: true, underline: true, legacy: true, lead: false }
    let text = inner
    let prefix = ''
    if (inner.startsWith('bu:')) {
      prefix = 'bu'; flags = { bold: true, underline: true, legacy: false, lead: false }; text = inner.slice(3)
    } else if (inner.startsWith('h:')) {
      prefix = 'h'; flags = { bold: true, underline: false, legacy: false, lead: true }; text = inner.slice(2)
    } else if (inner.startsWith('b:')) {
      prefix = 'b'; flags = { bold: true, underline: false, legacy: false, lead: false }; text = inner.slice(2)
    } else if (inner.startsWith('u:')) {
      prefix = 'u'; flags = { bold: false, underline: true, legacy: false, lead: false }; text = inner.slice(2)
    }
    const textStart = match.index + 2 + (inner.length - text.length)
    if (text) pushPlain(text, textStart, flags)
    markers.push({ rawStart: match.index, rawEnd: match.index + match[0].length, inner, prefix, text, flags })
    cursor = match.index + match[0].length
  }
  const rest = source.slice(cursor)
  if (rest) pushPlain(rest, cursor, null)
  return { raw: source, plain, cells, markers }
}

function flagsOfCell(cell) {
  return {
    bold: Boolean(cell && cell.bold),
    underline: Boolean(cell && cell.underline),
    legacy: Boolean(cell && cell.legacy),
    lead: Boolean(cell && cell.lead)
  }
}

function serializeCells(cells) {
  const list = Array.isArray(cells) ? cells : []
  let out = ''
  let i = 0
  while (i < list.length) {
    const first = list[i]
    const key = `${first.bold ? 1 : 0}${first.underline ? 1 : 0}${first.legacy ? 1 : 0}${first.lead ? 1 : 0}`
    let j = i + 1
    let text = first.ch
    while (j < list.length) {
      const cell = list[j]
      const k = `${cell.bold ? 1 : 0}${cell.underline ? 1 : 0}${cell.legacy ? 1 : 0}${cell.lead ? 1 : 0}`
      if (k !== key) break
      text += cell.ch
      j += 1
    }
    if (!text) {
      i = j
      continue
    }
    if (!first.bold && !first.underline && !first.lead) out += text
    else if (first.lead && first.bold && !first.underline && !first.legacy) out += `[[h:${text}]]`
    else if (first.bold && first.underline && first.legacy) out += `[[${text}]]`
    else if (first.bold && first.underline) out += `[[bu:${text}]]`
    else if (first.bold) out += `[[b:${text}]]`
    else out += `[[u:${text}]]`
    i = j
  }
  return out
}

export function plainFromFormatting(raw) {
  return parseMarkedText(raw).plain
}

function countOccurrences(text, quote) {
  if (!quote) return 0
  let count = 0
  let from = 0
  while (from <= text.length - quote.length) {
    const idx = text.indexOf(quote, from)
    if (idx === -1) break
    count += 1
    from = idx + quote.length
  }
  return count
}

function occurrenceAt(text, start, quote) {
  return countOccurrences(text.slice(0, start), quote)
}

function rawSliceForPlainSpan(parsed, start, end) {
  if (!parsed || !parsed.cells.length || start < 0 || end > parsed.cells.length || start >= end) return ''
  const rawStart = parsed.cells[start].rawIndex
  const rawEnd = parsed.cells[end - 1].rawIndex + 1
  return parsed.raw.slice(rawStart, rawEnd)
}

/** 仅重建选区命中的格式标记区域，未选中的旧 [[重点]] 等保持原字节不变 */
function replacePlainSpanInRaw(raw, start, end, afterRaw) {
  const base = parseMarkedText(raw)
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > base.cells.length || start >= end) {
    return { ok: false, error: 'RANGE_INVALID', raw: base.raw }
  }
  let rawStart = base.cells[start].rawIndex
  let rawEnd = base.cells[end - 1].rawIndex + 1
  for (const marker of base.markers) {
    if (marker.rawStart < rawEnd && marker.rawEnd > rawStart) {
      rawStart = Math.min(rawStart, marker.rawStart)
      rawEnd = Math.max(rawEnd, marker.rawEnd)
    }
  }
  const regionRaw = base.raw.slice(rawStart, rawEnd)
  const region = parseMarkedText(regionRaw)
  const firstCellInRegion = base.cells.find((c) => c.rawIndex >= rawStart)
  const regionPlainOffset = firstCellInRegion ? firstCellInRegion.plainIndex : 0
  const selStartLocal = start - regionPlainOffset
  const selEndLocal = end - regionPlainOffset
  if (selStartLocal < 0 || selEndLocal > region.cells.length || selStartLocal >= selEndLocal) {
    // fallback：整行重解析重建（仍保持 flags）
    const afterParsed = parseMarkedText(afterRaw)
    const hasMarker = afterParsed.markers.length > 0
    const def = flagsOfCell(base.cells[start])
    const afterCells = afterParsed.cells.map((c) => (hasMarker ? flagsOfCell(c) : def))
    const newCells = [...base.cells.slice(0, start).map((c) => ({ ...c, ...flagsOfCell(c) })), ...afterCells.map((c, i) => ({ ...c, ...flagsOfCell(afterCells[i]) })), ...base.cells.slice(end).map((c) => ({ ...c, ...flagsOfCell(c) }))]
    return { ok: true, raw: serializeCells(newCells) }
  }
  const afterParsed = parseMarkedText(afterRaw)
  const hasMarker = afterParsed.markers.length > 0
  const defaultFlags = flagsOfCell(region.cells[selStartLocal])
  const afterCells = afterParsed.cells.map((cell) => ({
    ch: cell.ch,
    ...(hasMarker ? flagsOfCell(cell) : defaultFlags)
  }))
  const newRegionCells = [
    ...region.cells.slice(0, selStartLocal).map((c) => ({ ch: c.ch, ...flagsOfCell(c) })),
    ...afterCells,
    ...region.cells.slice(selEndLocal).map((c) => ({ ch: c.ch, ...flagsOfCell(c) }))
  ]
  const newRegionRaw = serializeCells(newRegionCells)
  return { ok: true, raw: base.raw.slice(0, rawStart) + newRegionRaw + base.raw.slice(rawEnd) }
}

function collectFormatRolesText(raw) {
  const counts = { h: 0, bu: 0, b: 0, u: 0, legacy: 0 }
  const source = str(raw)
  for (const match of source.matchAll(FORMAT_MARKER_RE)) {
    const inner = match[1]
    const pm = inner.match(FORMAT_PREFIX_RE)
    counts[pm ? pm[1] : 'legacy'] += 1
  }
  return counts
}

function collectFormatRolesContent(content) {
  const src = normalizeContentForDraft(content)
  const total = { h: 0, bu: 0, b: 0, u: 0, legacy: 0 }
  const add = (raw) => {
    const c = collectFormatRolesText(raw)
    for (const key of Object.keys(total)) total[key] += c[key]
  }
  add(src.basic.summary)
  for (const item of src.items) for (const bullet of item.bullets) add(bullet)
  for (const sec of src.customSections) {
    for (const line of sec.lines) add(line)
    for (const item of sec.items) for (const bullet of item.bullets) add(bullet)
  }
  for (const line of src.skillLines) add(line.content)
  return total
}

function rolesEqual(a, b) {
  return ['h', 'bu', 'b', 'u', 'legacy'].every((key) => a[key] === b[key])
}

function hasMalformedMarkers(raw) {
  const source = str(raw)
  let rest = ''
  let last = 0
  FORMAT_MARKER_RE.lastIndex = 0
  let m
  while ((m = FORMAT_MARKER_RE.exec(source))) {
    rest += source.slice(last, m.index)
    if (m[1].includes('[[') || m[1].includes(']]')) return true
    last = m.index + m[0].length
  }
  rest += source.slice(last)
  return rest.includes('[[') || rest.includes(']]')
}

function countMarkdownHtml(raw) {
  const source = str(raw)
  const count = (re) => (source.match(re) || []).length
  return {
    html: count(/<[a-zA-Z][^>\n]*>/g),
    bold: count(/\*\*[^*\n]+\*\*/g),
    heading: count(/^#{1,6}\s/gm),
    code: count(/`[^`\n]+`/g),
    mdlink: count(/\[[^\]\n]+\]\([^)\n]+\)/g)
  }
}

// ---------- 目标定位 ----------

function findItemById(content, itemId) {
  for (let index = 0; index < content.items.length; index += 1) {
    if (content.items[index].id === itemId) {
      return { item: content.items[index], index, sectionId: content.items[index].type, customSectionId: null }
    }
  }
  for (const sec of content.customSections) {
    for (let index = 0; index < sec.items.length; index += 1) {
      if (sec.items[index].id === itemId) {
        return { item: sec.items[index], index, sectionId: `custom:${sec.id}`, customSectionId: sec.id }
      }
    }
  }
  return null
}

function findCustomSection(content, sectionId) {
  return content.customSections.find((sec) => sec.id === sectionId) || null
}

function summaryLinesOf(content) {
  const summary = content.basic.summary
  if (!summary) return []
  return summary.split('\n')
}

function getTargetDescriptor(content, targetId) {
  if (typeof targetId !== 'string' || !targetId) return null
  const src = normalizeContentForDraft(content)
  const base = { targetId, itemId: null, customSectionId: null, field: '', lineIndex: null, protected: false, editable: true, structured: false, isLineTarget: false }
  if (targetId === 'skills') {
    return { ...base, kind: 'skills', sectionId: 'skills', field: 'skills', structured: true, editable: true, raw: JSON.stringify(src.skills), plain: src.skills.join('\n'), parsed: parseMarkedText('') }
  }
  if (targetId === 'links') {
    return { ...base, kind: 'links', sectionId: 'links', field: 'links', protected: true, editable: false, raw: JSON.stringify(src.links), plain: '', parsed: parseMarkedText('') }
  }
  let m = targetId.match(/^summary:(\d+)$/)
  if (m) {
    const lines = summaryLinesOf(src)
    const idx = Number(m[1])
    if (idx < 0 || idx >= lines.length) return null
    const raw = lines[idx]
    return { ...base, kind: 'summary-line', sectionId: 'summary', field: 'summary', lineIndex: idx, raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), isLineTarget: true }
  }
  m = targetId.match(/^basic\.(name|title|email|phone|location|summary|photo)$/)
  if (m) {
    const field = m[1]
    const raw = str(src.basic[field])
    const protectedField = field !== 'summary'
    return { ...base, kind: 'basic-field', sectionId: field === 'summary' ? 'summary' : 'basic', field, raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), protected: protectedField, editable: !protectedField }
  }
  m = targetId.match(/^item:([^:]+):(title|org|role|start|end)$/)
  if (m) {
    const found = findItemById(src, m[1])
    if (!found) return null
    const field = m[2]
    const raw = str(found.item[field])
    return { ...base, kind: 'item-fact', itemId: m[1], sectionId: found.sectionId, customSectionId: found.customSectionId, field, raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), protected: true, editable: false }
  }
  m = targetId.match(/^item:([^:]+):bullets:(\d+)$/)
  if (m) {
    const found = findItemById(src, m[1])
    if (!found) return null
    const idx = Number(m[2])
    if (idx < 0 || idx >= found.item.bullets.length) return null
    const raw = found.item.bullets[idx]
    return { ...base, kind: 'bullet', itemId: m[1], sectionId: found.sectionId, customSectionId: found.customSectionId, field: 'bullets', lineIndex: idx, raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), isLineTarget: true }
  }
  if (/^item:([^:]+):tags$/.test(targetId)) {
    const found = findItemById(src, targetId.split(':')[1])
    if (!found) return null
    const raw = found.item.tags.join('，')
    return { ...base, kind: 'item-tags', itemId: found.item.id, sectionId: found.sectionId, customSectionId: found.customSectionId, field: 'tags', raw, plain: raw, parsed: parseMarkedText(raw), protected: true, editable: false }
  }
  m = targetId.match(/^skillline:(\d+)(?::(label|content))?$/)
  if (m) {
    const idx = Number(m[1])
    if (idx < 0 || idx >= src.skillLines.length) return null
    const line = src.skillLines[idx]
    const sub = m[2] || ''
    const raw = sub ? str(line[sub]) : (line.label ? `${line.label}：${line.content}` : line.content)
    return { ...base, kind: 'skillline', sectionId: 'skills', field: sub || 'line', lineIndex: idx, raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), protected: true, editable: false }
  }
  m = targetId.match(/^customfield:(\d+):(label|value)$/)
  if (m) {
    const idx = Number(m[1])
    if (idx < 0 || idx >= src.customFields.length) return null
    const field = m[2]
    const raw = str(src.customFields[idx][field])
    return { ...base, kind: 'customfield', sectionId: 'basic', field, lineIndex: idx, raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), protected: true, editable: false }
  }
  m = targetId.match(/^custom:(\d+)$/)
  if (m) {
    const idx = Number(m[1])
    if (idx < 0 || idx >= src.customFields.length) return null
    const raw = str(src.customFields[idx].value)
    return { ...base, kind: 'customfield', sectionId: 'basic', field: 'value', lineIndex: idx, raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), protected: true, editable: false }
  }
  m = targetId.match(/^customsec:([^:]+):line:(\d+)$/)
  if (m) {
    const sec = findCustomSection(src, m[1])
    if (!sec) return null
    const idx = Number(m[2])
    if (idx < 0 || idx >= sec.lines.length) return null
    const raw = sec.lines[idx]
    return { ...base, kind: 'customsec-line', sectionId: `custom:${sec.id}`, customSectionId: sec.id, field: 'lines', lineIndex: idx, raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), isLineTarget: true }
  }
  m = targetId.match(/^customsec:([^:]+):title$/)
  if (m) {
    const sec = findCustomSection(src, m[1])
    if (!sec) return null
    const raw = str(sec.title)
    return { ...base, kind: 'customsec-title', sectionId: `custom:${sec.id}`, customSectionId: sec.id, field: 'title', raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), protected: true, editable: false }
  }
  m = targetId.match(/^customsec:([^:]+):item:([^:]+):(title|org|role|start|end)$/)
  if (m) {
    const sec = findCustomSection(src, m[1])
    if (!sec) return null
    const item = sec.items.find((it) => it.id === m[2])
    if (!item) return null
    const field = m[3]
    const raw = str(item[field])
    return { ...base, kind: 'customsec-item-fact', itemId: m[2], sectionId: `custom:${sec.id}`, customSectionId: sec.id, field, raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), protected: true, editable: false }
  }
  m = targetId.match(/^customsec:([^:]+):item:([^:]+):bullets:(\d+)$/)
  if (m) {
    const sec = findCustomSection(src, m[1])
    if (!sec) return null
    const item = sec.items.find((it) => it.id === m[2])
    if (!item) return null
    const idx = Number(m[3])
    if (idx < 0 || idx >= item.bullets.length) return null
    const raw = item.bullets[idx]
    return { ...base, kind: 'customsec-bullet', itemId: m[2], sectionId: `custom:${sec.id}`, customSectionId: sec.id, field: 'bullets', lineIndex: idx, raw, plain: parseMarkedText(raw).plain, parsed: parseMarkedText(raw), isLineTarget: true }
  }
  m = targetId.match(/^customsec:([^:]+):item:([^:]+):tags$/)
  if (m) {
    const sec = findCustomSection(src, m[1])
    if (!sec) return null
    const item = sec.items.find((it) => it.id === m[2])
    if (!item) return null
    const raw = item.tags.join('，')
    return { ...base, kind: 'customsec-item-tags', itemId: item.id, sectionId: `custom:${sec.id}`, customSectionId: sec.id, field: 'tags', raw, plain: raw, parsed: parseMarkedText(raw), protected: true, editable: false }
  }
  return null
}

function setTargetRaw(content, targetId, newRaw) {
  const value = str(newRaw)
  if (targetId === 'skills') return content
  let m = targetId.match(/^summary:(\d+)$/)
  if (m) {
    const lines = summaryLinesOf(content)
    const idx = Number(m[1])
    if (idx >= 0 && idx < lines.length) {
      lines[idx] = value
      content.basic.summary = lines.join('\n')
    }
    return content
  }
  m = targetId.match(/^basic\.(name|title|email|phone|location|summary|photo)$/)
  if (m) {
    content.basic[m[1]] = value
    return content
  }
  m = targetId.match(/^item:([^:]+):(title|org|role|start|end)$/)
  if (m) {
    const found = findItemById(content, m[1])
    if (found) found.item[m[2]] = value
    return content
  }
  m = targetId.match(/^item:([^:]+):bullets:(\d+)$/)
  if (m) {
    const found = findItemById(content, m[1])
    const idx = Number(m[2])
    if (found && idx >= 0 && idx < found.item.bullets.length) found.item.bullets[idx] = value
    return content
  }
  m = targetId.match(/^skillline:(\d+)(?::(label|content))?$/)
  if (m) {
    const idx = Number(m[1])
    const line = content.skillLines && content.skillLines[idx]
    if (line) {
      if (m[2]) line[m[2]] = value
      else {
        const colon = value.match(/^([^：:]{1,24})[：:]\s*([\s\S]*)$/)
        if (colon) { line.label = colon[1]; line.content = colon[2] } else { line.content = value }
      }
    }
    return content
  }
  m = targetId.match(/^customfield:(\d+):(label|value)$/)
  if (m) {
    const idx = Number(m[1])
    if (content.customFields && content.customFields[idx]) content.customFields[idx][m[2]] = value
    return content
  }
  m = targetId.match(/^custom:(\d+)$/)
  if (m) {
    const idx = Number(m[1])
    if (content.customFields && content.customFields[idx]) content.customFields[idx].value = value
    return content
  }
  m = targetId.match(/^customsec:([^:]+):line:(\d+)$/)
  if (m) {
    const sec = findCustomSection(content, m[1])
    const idx = Number(m[2])
    if (sec && idx >= 0 && idx < sec.lines.length) sec.lines[idx] = value
    return content
  }
  m = targetId.match(/^customsec:([^:]+):title$/)
  if (m) {
    const sec = findCustomSection(content, m[1])
    if (sec) sec.title = value
    return content
  }
  m = targetId.match(/^customsec:([^:]+):item:([^:]+):(title|org|role|start|end)$/)
  if (m) {
    const sec = findCustomSection(content, m[1])
    const item = sec && sec.items.find((it) => it.id === m[2])
    if (item) item[m[3]] = value
    return content
  }
  m = targetId.match(/^customsec:([^:]+):item:([^:]+):bullets:(\d+)$/)
  if (m) {
    const sec = findCustomSection(content, m[1])
    const item = sec && sec.items.find((it) => it.id === m[2])
    const idx = Number(m[3])
    if (item && idx >= 0 && idx < item.bullets.length) item.bullets[idx] = value
    return content
  }
  return content
}

function deleteTargetLine(content, targetId) {
  let m = targetId.match(/^summary:(\d+)$/)
  if (m) {
    const lines = summaryLinesOf(content)
    lines.splice(Number(m[1]), 1)
    content.basic.summary = lines.join('\n')
    return true
  }
  m = targetId.match(/^item:([^:]+):bullets:(\d+)$/)
  if (m) {
    const found = findItemById(content, m[1])
    if (found) { found.item.bullets.splice(Number(m[2]), 1); return true }
    return false
  }
  m = targetId.match(/^customsec:([^:]+):line:(\d+)$/)
  if (m) {
    const sec = findCustomSection(content, m[1])
    if (sec) { sec.lines.splice(Number(m[2]), 1); return true }
    return false
  }
  m = targetId.match(/^customsec:([^:]+):item:([^:]+):bullets:(\d+)$/)
  if (m) {
    const sec = findCustomSection(content, m[1])
    const item = sec && sec.items.find((it) => it.id === m[2])
    if (item) { item.bullets.splice(Number(m[3]), 1); return true }
    return false
  }
  return false
}

function insertTargetLineAfter(content, targetId, newRaw) {
  const value = str(newRaw)
  let m = targetId.match(/^summary:(\d+)$/)
  if (m) {
    const lines = summaryLinesOf(content)
    lines.splice(Number(m[1]) + 1, 0, value)
    content.basic.summary = lines.join('\n')
    return true
  }
  if (targetId === 'basic.summary') {
    content.basic.summary = content.basic.summary ? `${content.basic.summary}\n${value}` : value
    return true
  }
  m = targetId.match(/^item:([^:]+):bullets:(\d+)$/)
  if (m) {
    const found = findItemById(content, m[1])
    if (found) { found.item.bullets.splice(Number(m[2]) + 1, 0, value); return true }
    return false
  }
  m = targetId.match(/^customsec:([^:]+):line:(\d+)$/)
  if (m) {
    const sec = findCustomSection(content, m[1])
    if (sec) { sec.lines.splice(Number(m[2]) + 1, 0, value); return true }
    return false
  }
  m = targetId.match(/^customsec:([^:]+):item:([^:]+):bullets:(\d+)$/)
  if (m) {
    const sec = findCustomSection(content, m[1])
    const item = sec && sec.items.find((it) => it.id === m[2])
    if (item) { item.bullets.splice(Number(m[3]) + 1, 0, value); return true }
    return false
  }
  return false
}

function listSectionItemIds(content, sectionId) {
  if (ITEM_TYPES.includes(sectionId)) return content.items.filter((it) => it.type === sectionId).map((it) => it.id)
  if (sectionId.startsWith('custom:')) {
    const sec = findCustomSection(content, sectionId.slice('custom:'.length))
    return sec ? sec.items.map((it) => it.id) : []
  }
  return []
}

function listSectionTargets(content, sectionId) {
  const src = normalizeContentForDraft(content)
  const targets = []
  const protectedTargets = []
  if (sectionId === 'summary') {
    const lines = summaryLinesOf(src)
    lines.forEach((raw, idx) => targets.push({ targetId: `summary:${idx}`, kind: 'summary-line', sectionId: 'summary', field: 'summary', lineIndex: idx, raw, plain: parseMarkedText(raw).plain }))
  } else if (sectionId === 'skills') {
    targets.push({ targetId: 'skills', kind: 'skills', sectionId: 'skills', field: 'skills', structured: true })
    src.skillLines.forEach((line, idx) => protectedTargets.push({ targetId: `skillline:${idx}`, kind: 'skillline', sectionId: 'skills', lineIndex: idx }))
  } else if (ITEM_TYPES.includes(sectionId)) {
    for (const item of src.items.filter((it) => it.type === sectionId)) {
      item.bullets.forEach((raw, idx) => targets.push({ targetId: `item:${item.id}:bullets:${idx}`, kind: 'bullet', itemId: item.id, sectionId, field: 'bullets', lineIndex: idx, raw, plain: parseMarkedText(raw).plain }))
      for (const field of ['title', 'org', 'role', 'start', 'end']) protectedTargets.push({ targetId: `item:${item.id}:${field}`, kind: 'item-fact', itemId: item.id, sectionId, field })
    }
  } else if (sectionId.startsWith('custom:')) {
    const sid = sectionId.slice('custom:'.length)
    const sec = findCustomSection(src, sid)
    if (sec) {
      sec.lines.forEach((raw, idx) => targets.push({ targetId: `customsec:${sid}:line:${idx}`, kind: 'customsec-line', sectionId, customSectionId: sid, field: 'lines', lineIndex: idx, raw, plain: parseMarkedText(raw).plain }))
      for (const item of sec.items) {
        item.bullets.forEach((raw, idx) => targets.push({ targetId: `customsec:${sid}:item:${item.id}:bullets:${idx}`, kind: 'customsec-bullet', itemId: item.id, sectionId, customSectionId: sid, field: 'bullets', lineIndex: idx, raw, plain: parseMarkedText(raw).plain }))
        for (const field of ['title', 'org', 'role', 'start', 'end']) protectedTargets.push({ targetId: `customsec:${sid}:item:${item.id}:${field}`, kind: 'customsec-item-fact', itemId: item.id, sectionId, customSectionId: sid, field })
      }
    }
  }
  return { targets, protectedTargets }
}

function listItemTargets(content, itemId) {
  const src = normalizeContentForDraft(content)
  const found = findItemById(src, itemId)
  if (!found) return null
  const targets = []
  const protectedTargets = []
  const prefix = found.customSectionId ? `customsec:${found.customSectionId}:item:${itemId}` : `item:${itemId}`
  found.item.bullets.forEach((raw, idx) => targets.push({ targetId: `${prefix}:bullets:${idx}`, kind: found.customSectionId ? 'customsec-bullet' : 'bullet', itemId, sectionId: found.sectionId, customSectionId: found.customSectionId, field: 'bullets', lineIndex: idx, raw, plain: parseMarkedText(raw).plain }))
  for (const field of ['title', 'org', 'role', 'start', 'end']) protectedTargets.push({ targetId: `${prefix}:${field}`, kind: found.customSectionId ? 'customsec-item-fact' : 'item-fact', itemId, sectionId: found.sectionId, customSectionId: found.customSectionId, field })
  return { targets, protectedTargets, item: found.item, sectionId: found.sectionId, customSectionId: found.customSectionId }
}

function anchorError(code, message, details) {
  return { code, message, ...(details ? { details } : {}) }
}

function resolveSegment(content, seg) {
  if (!isPlainObject(seg)) return { ok: false, error: anchorError('ANCHOR_INVALID', '选区片段格式无效') }
  const desc = getTargetDescriptor(content, seg.targetId)
  if (!desc) return { ok: false, error: anchorError('ANCHOR_NOT_FOUND', `找不到选区目标：${str(seg.targetId)}`, { targetId: seg.targetId }) }
  if (desc.structured || desc.kind === 'skills') return { ok: false, error: anchorError('ANCHOR_INVALID', '技能列表不支持文本选区', { targetId: seg.targetId }) }
  const plain = desc.plain
  const raw = desc.raw
  const quote = typeof seg.quote === 'string' ? seg.quote : ''
  let start = Number.isInteger(seg.start) ? seg.start : null
  let end = Number.isInteger(seg.end) ? seg.end : null
  const offsetsValid = start !== null && end !== null && start >= 0 && end > start && end <= plain.length
  let exact = false
  if (offsetsValid) {
    const slice = plain.slice(start, end)
    const q = quote || slice
    if (slice === q) {
      const occ = occurrenceAt(plain, start, q)
      const explicitNullNoCtx = seg.occurrence === null && !(typeof seg.prefix === 'string' && seg.prefix.length > 0) && !(typeof seg.suffix === 'string' && seg.suffix.length > 0)
      let multipleMatches = false
      if (explicitNullNoCtx && q) {
        const firstIdx = plain.indexOf(q)
        multipleMatches = firstIdx >= 0 && plain.indexOf(q, firstIdx + q.length) >= 0
      }
      if (!multipleMatches && (seg.occurrence === undefined || seg.occurrence === null || Number(seg.occurrence) === occ)) {
        exact = true
        const prefix = plain.slice(Math.max(0, start - CONTEXT_PADDING), start)
        const suffix = plain.slice(end, Math.min(plain.length, end + CONTEXT_PADDING))
        return {
          ok: true,
          segment: {
            targetId: desc.targetId,
            itemId: desc.itemId ?? seg.itemId ?? null,
            sectionId: desc.sectionId,
            customSectionId: desc.customSectionId ?? null,
            field: desc.field,
            lineIndex: desc.lineIndex,
            start,
            end,
            quote: q,
            prefix,
            suffix,
            occurrence: occ,
            rawStart: desc.parsed.cells[start].rawIndex,
            rawEnd: desc.parsed.cells[end - 1].rawIndex + 1,
            rawSlice: rawSliceForPlainSpan(desc.parsed, start, end),
            exact: true,
            relocated: false,
            targetKind: desc.kind
          }
        }
      }
    }
  }
  const searchQuote = quote || (offsetsValid ? plain.slice(start, end) : '')
  if (!searchQuote) return { ok: false, error: anchorError('ANCHOR_INVALID', '选区缺少可定位的文本', { targetId: seg.targetId }) }
  const occurrences = []
  let from = 0
  while (from <= plain.length - searchQuote.length) {
    const idx = plain.indexOf(searchQuote, from)
    if (idx === -1) break
    occurrences.push(idx)
    from = idx + searchQuote.length
  }
  if (!occurrences.length) return { ok: false, error: anchorError('ANCHOR_NOT_FOUND', `选区文本在当前内容中已不存在：${searchQuote}`, { targetId: seg.targetId, quote: searchQuote }) }
  let candidates = occurrences.map((s, occIdx) => ({
    start: s,
    end: s + searchQuote.length,
    occurrence: occIdx,
    prefix: plain.slice(Math.max(0, s - CONTEXT_PADDING), s),
    suffix: plain.slice(s + searchQuote.length, Math.min(plain.length, s + searchQuote.length + CONTEXT_PADDING))
  }))
  const hasPrefix = typeof seg.prefix === 'string' && seg.prefix.length > 0
  const hasSuffix = typeof seg.suffix === 'string' && seg.suffix.length > 0
  if (hasPrefix || hasSuffix) {
    const scored = candidates.map((c) => {
      let score = 0
      if (hasPrefix && c.prefix.endsWith(seg.prefix)) score += 1
      if (hasSuffix && c.suffix.startsWith(seg.suffix)) score += 1
      return { ...c, score }
    })
    const maxScore = Math.max(...scored.map((c) => c.score))
    if (maxScore > 0) candidates = scored.filter((c) => c.score === maxScore)
  }
  if (candidates.length > 1 && seg.occurrence !== undefined && seg.occurrence !== null) {
    const byOcc = candidates.find((c) => c.occurrence === Number(seg.occurrence))
    if (byOcc) candidates = [byOcc]
  }
  if (candidates.length === 1) {
    const chosen = candidates[0]
    return {
      ok: true,
      segment: {
        targetId: desc.targetId,
        itemId: desc.itemId ?? seg.itemId ?? null,
        sectionId: desc.sectionId,
        customSectionId: desc.customSectionId ?? null,
        field: desc.field,
        lineIndex: desc.lineIndex,
        start: chosen.start,
        end: chosen.end,
        quote: plain.slice(chosen.start, chosen.end),
        prefix: chosen.prefix,
        suffix: chosen.suffix,
        occurrence: chosen.occurrence,
        rawStart: desc.parsed.cells[chosen.start].rawIndex,
        rawEnd: desc.parsed.cells[chosen.end - 1].rawIndex + 1,
        rawSlice: rawSliceForPlainSpan(desc.parsed, chosen.start, chosen.end),
        exact: false,
        relocated: true,
        targetKind: desc.kind
      }
    }
  }
  if (candidates.length > 1 && occurrences.length === 1) {
    // 上下文冲突但全行唯一：保守返回歧义，禁止猜测
  }
  return {
    ok: false,
    error: anchorError('ANCHOR_AMBIGUOUS', `选区文本存在 ${candidates.length} 处候选，无法唯一定位，请重新选择`, {
      targetId: seg.targetId,
      quote: searchQuote,
      candidates: candidates.map((c) => ({ start: c.start, end: c.end, occurrence: c.occurrence, prefix: c.prefix, suffix: c.suffix }))
    })
  }
}

export function resolveAnchor(content, anchor, options = {}) {
  const src = normalizeContentForDraft(content)
  if (!isPlainObject(anchor)) return { ok: false, resolved: null, error: anchorError('ANCHOR_INVALID', '锚点格式无效') }
  let resolved = null
  if (anchor.kind === 'resume') {
    const targets = []
    const protectedTargets = []
    const allSections = [...SECTION_IDS, ...src.customSections.map((sec) => `custom:${sec.id}`)]
    for (const sid of allSections) {
      const listed = listSectionTargets(src, sid)
      targets.push(...listed.targets)
      protectedTargets.push(...listed.protectedTargets)
    }
    resolved = { kind: 'resume', scopeKey: 'resume', targets, protectedTargets, multiItem: false, multiField: false }
  } else if (anchor.kind === 'section') {
    const sectionId = typeof anchor.sectionId === 'string' ? anchor.sectionId : ''
    const validBuiltin = SECTION_IDS.includes(sectionId)
    const validCustom = sectionId.startsWith('custom:') && Boolean(findCustomSection(src, sectionId.slice('custom:'.length)))
    if (!validBuiltin && !validCustom) {
      return { ok: false, resolved: null, error: anchorError('ANCHOR_NOT_FOUND', `找不到板块：${sectionId}`, { sectionId }) }
    }
    const listed = listSectionTargets(src, sectionId)
    resolved = {
      kind: 'section',
      sectionId,
      scopeKey: `section:${sectionId}`,
      itemIds: listSectionItemIds(src, sectionId),
      targets: listed.targets,
      protectedTargets: listed.protectedTargets,
      multiItem: false,
      multiField: false
    }
  } else if (anchor.kind === 'item') {
    const itemId = typeof anchor.itemId === 'string' ? anchor.itemId : ''
    const listed = listItemTargets(src, itemId)
    if (!listed) return { ok: false, resolved: null, error: anchorError('ANCHOR_NOT_FOUND', `找不到经历条目：${itemId}`, { itemId }) }
    resolved = {
      kind: 'item',
      itemId,
      customSectionId: listed.customSectionId,
      sectionId: listed.sectionId,
      scopeKey: `item:${itemId}`,
      targets: listed.targets,
      protectedTargets: listed.protectedTargets,
      multiItem: false,
      multiField: false
    }
  } else if (anchor.kind === 'field') {
    let targetId = typeof anchor.targetId === 'string' ? anchor.targetId : ''
    if (!targetId && anchor.itemId && anchor.field) {
      targetId = `item:${anchor.itemId}:${anchor.field}${anchor.lineIndex !== undefined && anchor.lineIndex !== null ? `:${anchor.lineIndex}` : ''}`
    } else if (!targetId && anchor.field === 'summary' && anchor.lineIndex !== undefined && anchor.lineIndex !== null) {
      targetId = `summary:${anchor.lineIndex}`
    }
    const desc = getTargetDescriptor(src, targetId)
    if (!desc) return { ok: false, resolved: null, error: anchorError('ANCHOR_NOT_FOUND', `找不到字段目标：${targetId}`, { targetId }) }
    resolved = {
      kind: 'field',
      targetId,
      itemId: desc.itemId,
      sectionId: desc.sectionId,
      customSectionId: desc.customSectionId,
      field: desc.field,
      lineIndex: desc.lineIndex,
      raw: desc.raw,
      plain: desc.plain,
      start: 0,
      end: desc.plain.length,
      quote: desc.plain,
      editable: desc.editable,
      protected: desc.protected,
      structured: desc.structured,
      scopeKey: `field:${targetId}`,
      multiItem: false,
      multiField: false
    }
  } else if (anchor.kind === 'range') {
    if (!Array.isArray(anchor.segments) || !anchor.segments.length) {
      return { ok: false, resolved: null, error: anchorError('ANCHOR_INVALID', '范围选区缺少 segments') }
    }
    const segments = []
    for (const seg of anchor.segments) {
      const r = resolveSegment(src, seg)
      if (!r.ok) return { ok: false, resolved: null, error: r.error }
      segments.push(r.segment)
    }
    const itemIds = new Set(segments.map((s) => s.itemId).filter(Boolean))
    const targetIds = new Set(segments.map((s) => s.targetId))
    resolved = {
      kind: 'range',
      segments,
      quote: typeof anchor.quote === 'string' && anchor.quote ? anchor.quote : segments.map((s) => s.quote).join('\n'),
      multiItem: itemIds.size > 1,
      multiField: targetIds.size > 1,
      scopeKey: `range:${segments.map((s) => `${s.targetId}:${s.start}-${s.end}`).join('|')}`
    }
  } else if (anchor.kind === 'link') {
    resolved = { kind: 'link', scopeKey: 'link', protected: true, editable: false, multiItem: false, multiField: false }
  } else {
    return { ok: false, resolved: null, error: anchorError('ANCHOR_INVALID', `未知锚点类型：${str(anchor.kind)}`) }
  }
  if (options.checkProtection) {
    const protectedHit = resolved.protected || (Array.isArray(resolved.segments) && resolved.segments.some((seg) => {
      const desc = getTargetDescriptor(src, seg.targetId)
      return !desc || desc.protected || !desc.editable
    }))
    if (protectedHit) return { ok: false, resolved: null, error: anchorError('PROTECTED_FIELD', '目标属于不可由 AI 修改的结构保护字段') }
  }
  if (Array.isArray(options.locks) && options.locks.length && options.checkLocks !== false) {
    const locked = isLocked(resolved, options.locks, { content: src })
    if (locked.locked) {
      const first = locked.locks[0]
      return {
        ok: false,
        resolved: null,
        error: anchorError('LOCKED_CONTENT', `选区命中锁定/手改保护内容，请先解除锁定或改选范围`, {
          lockId: first.id,
          lockIds: locked.locks.map((l) => l.id),
          reason: lockReason(first)
        })
      }
    }
  }
  return { ok: true, resolved }
}

// ---------- 锁定 ----------

function lockReason(lock) {
  if (!lock) return '已锁定内容'
  if (lock.origin === 'manual-edit') return '手改保护'
  return lock.label || '已锁定内容'
}

function anchorToMeta(anchor, content) {
  const meta = {
    whole: false,
    link: false,
    sectionWhole: new Set(),
    itemWhole: new Set(),
    sectionIds: new Set(),
    itemIds: new Set(),
    targetIds: new Set(),
    ranges: []
  }
  if (!isPlainObject(anchor)) return meta
  const addItemInfo = (itemId, customSectionId) => {
    if (!content || !itemId) return
    const found = findItemById(content, itemId)
    if (!found) return
    meta.sectionIds.add(found.sectionId)
    if (customSectionId) meta.sectionIds.add(`custom:${customSectionId}`)
    if (found.customSectionId) meta.sectionIds.add(`custom:${found.customSectionId}`)
  }
  if (anchor.kind === 'resume') {
    meta.whole = true
  } else if (anchor.kind === 'link') {
    meta.link = true
  } else if (anchor.kind === 'section') {
    if (anchor.sectionId) {
      meta.sectionWhole.add(anchor.sectionId)
      meta.sectionIds.add(anchor.sectionId)
    }
    if (content && anchor.sectionId) {
      for (const id of listSectionItemIds(content, anchor.sectionId)) {
        meta.itemIds.add(id)
        meta.itemWhole.add(id)
      }
    }
  } else if (anchor.kind === 'item') {
    if (anchor.itemId) {
      meta.itemWhole.add(anchor.itemId)
      meta.itemIds.add(anchor.itemId)
    }
    if (anchor.customSectionId) meta.sectionIds.add(`custom:${anchor.customSectionId}`)
    addItemInfo(anchor.itemId, anchor.customSectionId)
  } else if (anchor.kind === 'field') {
    if (anchor.targetId) meta.targetIds.add(anchor.targetId)
    if (anchor.itemId) meta.itemIds.add(anchor.itemId)
    if (anchor.sectionId) meta.sectionIds.add(anchor.sectionId)
    if (anchor.customSectionId) meta.sectionIds.add(`custom:${anchor.customSectionId}`)
    if (anchor.targetId === 'skills') meta.sectionIds.add('skills')
    if (anchor.targetId === 'links') meta.link = true
    const m = anchor.targetId ? anchor.targetId.match(/^(?:item|([^:]+))/) : null
    const itemMatch = anchor.targetId ? anchor.targetId.match(/^item:([^:]+):/) : null
    if (itemMatch) {
      meta.itemIds.add(itemMatch[1])
      addItemInfo(itemMatch[1], anchor.customSectionId)
    }
    const customItemMatch = anchor.targetId ? anchor.targetId.match(/^customsec:([^:]+):item:([^:]+):/) : null
    if (customItemMatch) {
      meta.itemIds.add(customItemMatch[2])
      meta.sectionIds.add(`custom:${customItemMatch[1]}`)
    }
    const summaryMatch = anchor.targetId ? anchor.targetId.match(/^summary:\d+$/) : null
    if (summaryMatch) meta.sectionIds.add('summary')
    const basicMatch = anchor.targetId ? anchor.targetId.match(/^basic\.(name|title|email|phone|location|photo)$/) : null
    if (basicMatch) meta.sectionIds.add('basic')
    void m
  } else if (anchor.kind === 'range') {
    for (const seg of Array.isArray(anchor.segments) ? anchor.segments : []) {
      if (!isPlainObject(seg)) continue
      if (seg.targetId) meta.targetIds.add(seg.targetId)
      if (seg.itemId) meta.itemIds.add(seg.itemId)
      if (seg.sectionId) meta.sectionIds.add(seg.sectionId)
      if (seg.customSectionId) meta.sectionIds.add(`custom:${seg.customSectionId}`)
      const itemMatch = seg.targetId ? seg.targetId.match(/^item:([^:]+):/) : null
      if (itemMatch) {
        meta.itemIds.add(itemMatch[1])
        addItemInfo(itemMatch[1], seg.customSectionId)
      }
      const customItemMatch = seg.targetId ? seg.targetId.match(/^customsec:([^:]+):item:([^:]+):/) : null
      if (customItemMatch) {
        meta.itemIds.add(customItemMatch[2])
        meta.sectionIds.add(`custom:${customItemMatch[1]}`)
      }
      const summaryMatch = seg.targetId ? seg.targetId.match(/^summary:\d+$/) : null
      if (summaryMatch) meta.sectionIds.add('summary')
      const start = Number(seg.start)
      const end = Number(seg.end)
      meta.ranges.push({
        targetId: seg.targetId,
        start,
        end,
        hasOffsets: Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start
      })
    }
  }
  return meta
}

function lockToMeta(lock, content) {
  if (!isPlainObject(lock)) return anchorToMeta(null, content)
  const base = isPlainObject(lock.anchor) ? lock.anchor : null
  let anchor = base
  if (lock.kind === 'range' && base && content) {
    const r = resolveAnchor(content, base, { checkLocks: false })
    if (r.ok) {
      anchor = { kind: 'range', segments: r.resolved.segments }
    } else {
      const segs = Array.isArray(base.segments) ? base.segments : []
      anchor = {
        kind: 'range',
        segments: segs.map((seg) => ({ ...seg, start: 0, end: Number.MAX_SAFE_INTEGER }))
      }
    }
  }
  const meta = anchorToMeta(anchor, content)
  if (lock.kind === 'item' && base && base.itemId) {
    meta.itemWhole.add(base.itemId)
    meta.itemIds.add(base.itemId)
  }
  if (lock.kind === 'section' && base && base.sectionId) {
    meta.sectionWhole.add(base.sectionId)
    meta.sectionIds.add(base.sectionId)
  }
  if (lock.kind === 'field' && base && base.targetId) meta.targetIds.add(base.targetId)
  if (lock.kind === 'link') meta.link = true
  return meta
}

function metaIntersects(target, lock) {
  if (target.whole || lock.whole) return true
  if (target.link || lock.link) {
    if (target.link && lock.link) return true
    if (target.link && (lock.targetIds.has('links') || lock.targetIds.has('link'))) return true
    if (lock.link && (target.targetIds.has('links') || target.targetIds.has('link'))) return true
    return false
  }
  for (const sid of lock.sectionWhole) if (target.sectionIds.has(sid)) return true
  for (const sid of target.sectionWhole) if (lock.sectionIds.has(sid)) return true
  for (const iid of lock.itemWhole) if (target.itemIds.has(iid)) return true
  for (const iid of target.itemWhole) if (lock.itemIds.has(iid)) return true
  for (const tid of target.targetIds) {
    if (!lock.targetIds.has(tid)) continue
    const tr = target.ranges.filter((r) => r.targetId === tid)
    const lr = lock.ranges.filter((r) => r.targetId === tid)
    if (!tr.length || !lr.length) return true
    for (const a of tr) {
      for (const b of lr) {
        if (!a.hasOffsets || !b.hasOffsets) return true
        if (a.start < b.end && b.start < a.end) return true
      }
    }
  }
  return false
}

export function isLocked(anchor, locks, options = {}) {
  const list = Array.isArray(locks) ? locks : []
  const content = options.content || options.baseContent || null
  const targetMeta = anchorToMeta(anchor, content)
  const matched = []
  for (const lock of list) {
    if (!isPlainObject(lock)) continue
    const lockMeta = lockToMeta(lock, content)
    if (metaIntersects(targetMeta, lockMeta)) matched.push(lock)
  }
  return { locked: matched.length > 0, locks: matched }
}

function lockSignature(lock) {
  if (!isPlainObject(lock)) return ''
  const kind = lock.kind || (lock.anchor && lock.anchor.kind) || ''
  const anchor = lock.anchor || {}
  if (kind === 'range' || anchor.kind === 'range') {
    const segs = Array.isArray(anchor.segments) ? anchor.segments : []
    return `range|${segs.map((s) => `${s.targetId}:${s.start}-${s.end}`).join('|')}`
  }
  if (kind === 'item' || anchor.kind === 'item') return `item|${anchor.itemId || ''}`
  if (kind === 'section' || anchor.kind === 'section') return `section|${anchor.sectionId || ''}`
  if (kind === 'link' || anchor.kind === 'link') return 'link'
  if (kind === 'resume' || anchor.kind === 'resume') return 'resume'
  return `field|${anchor.targetId || ''}`
}

function canonicalRangeAnchor(anchor, content) {
  if (!anchor || anchor.kind !== 'range' || !Array.isArray(anchor.segments)) return anchor
  if (!content) return anchor
  const r = resolveAnchor(content, anchor, { checkLocks: false })
  if (!r.ok) return anchor
  return {
    kind: 'range',
    segments: r.resolved.segments.map((seg) => ({
      targetId: seg.targetId,
      itemId: seg.itemId,
      sectionId: seg.sectionId,
      field: seg.field,
      lineIndex: seg.lineIndex,
      start: seg.start,
      end: seg.end,
      quote: seg.quote,
      prefix: seg.prefix,
      suffix: seg.suffix,
      occurrence: seg.occurrence
    })),
    quote: r.resolved.quote
  }
}

function normalizeLockAnchor(anchor, content) {
  if (typeof anchor === 'string') {
    const targetId = anchor
    const desc = content ? getTargetDescriptor(content, targetId) : null
    if (targetId === 'skills') return { kind: 'field', targetId: 'skills', itemId: null, sectionId: 'skills', field: 'skills', lineIndex: null }
    if (desc) {
      return { kind: 'field', targetId, itemId: desc.itemId, sectionId: desc.sectionId, field: desc.field, lineIndex: desc.lineIndex }
    }
    return { kind: 'field', targetId }
  }
  if (!isPlainObject(anchor)) return { kind: 'field', targetId: '' }
  if (anchor.kind === 'range') return canonicalRangeAnchor(deepClone(anchor), content)
  return deepClone(anchor)
}

export function createManualLock(anchor, options = {}) {
  const content = options.content || null
  const normalizedAnchor = normalizeLockAnchor(anchor, content)
  const kind = options.kind || normalizedAnchor.kind || 'field'
  const lock = {
    id: options.id || createId('lock'),
    kind: LOCK_KINDS.includes(kind) ? kind : 'field',
    anchor: normalizedAnchor,
    origin: options.origin || 'manual-edit',
    label: options.label || (options.origin === 'explicit' ? '已锁定' : '手改默认保护'),
    createdAt: options.createdAt || options.now || nowIso()
  }
  if (Array.isArray(options.locks)) {
    const sig = lockSignature(lock)
    const existing = options.locks.find((entry) => entry && entry.origin === lock.origin && lockSignature(entry) === sig)
    if (existing) return deepClone(existing)
    if (lock.origin === 'manual-edit' && lock.kind === 'range') {
      const seg = lock.anchor.segments && lock.anchor.segments[0]
      if (seg) {
        const covered = options.locks.find((entry) => entry && entry.origin === 'manual-edit' && entry.kind === 'field' && entry.anchor && entry.anchor.targetId === seg.targetId)
        if (covered) return deepClone(covered)
      }
    }
  }
  return lock
}

export function mergeLocks(locks, newLock, options = {}) {
  const list = Array.isArray(locks) ? locks.map((l) => deepClone(l)) : []
  if (!isPlainObject(newLock)) return list
  const lock = deepClone(newLock)
  if (list.some((entry) => entry.id === lock.id)) return list
  const sig = lockSignature(lock)
  if (list.some((entry) => entry.origin === lock.origin && lockSignature(entry) === sig)) return list
  if (lock.origin === 'manual-edit') {
    if (lock.kind === 'range' && lock.anchor && Array.isArray(lock.anchor.segments) && lock.anchor.segments.length === 1) {
      const seg = lock.anchor.segments[0]
      const covered = list.find((entry) => entry.origin === 'manual-edit' && entry.kind === 'field' && entry.anchor && entry.anchor.targetId === seg.targetId)
      if (covered) return list
      const overlaps = list.filter((entry) => {
        if (entry.origin !== 'manual-edit' || entry.kind !== 'range') return false
        const es = entry.anchor && entry.anchor.segments && entry.anchor.segments[0]
        if (!es || es.targetId !== seg.targetId) return false
        return es.start <= seg.end && seg.start <= es.end
      })
      if (overlaps.length) {
        const content = options.content || null
        if (overlaps.some((entry) => {
          const es = entry.anchor.segments[0]
          return es.start <= seg.start && seg.end <= es.end
        })) return list
        let start = seg.start
        let end = seg.end
        for (const entry of overlaps) {
          const es = entry.anchor.segments[0]
          start = Math.min(start, es.start)
          end = Math.max(end, es.end)
        }
        if (content) {
          const desc = getTargetDescriptor(content, seg.targetId)
          if (desc && start >= 0 && end <= desc.plain.length && start < end) {
            const quote = desc.plain.slice(start, end)
            const mergedAnchor = {
              kind: 'range',
              segments: [{
                targetId: seg.targetId,
                itemId: desc.itemId ?? seg.itemId ?? null,
                sectionId: desc.sectionId,
                field: desc.field,
                lineIndex: desc.lineIndex,
                start,
                end,
                quote,
                prefix: desc.plain.slice(Math.max(0, start - CONTEXT_PADDING), start),
                suffix: desc.plain.slice(end, Math.min(desc.plain.length, end + CONTEXT_PADDING)),
                occurrence: occurrenceAt(desc.plain, start, quote)
              }],
              quote
            }
            const base = overlaps[0]
            const merged = { ...deepClone(base), anchor: mergedAnchor }
            return [...list.filter((entry) => !overlaps.includes(entry)), merged]
          }
        }
      }
    }
    if (lock.kind === 'field') {
      const tid = lock.anchor && lock.anchor.targetId
      const filtered = list.filter((entry) => !(entry.origin === 'manual-edit' && entry.anchor && entry.anchor.targetId === tid && (entry.kind === 'range' || entry.kind === 'field')))
      return [...filtered, lock]
    }
  }
  list.push(lock)
  return list
}

function anchorsEquivalent(a, b) {
  if (!isPlainObject(a) || !isPlainObject(b)) return false
  if (a.kind !== b.kind) return false
  if (a.kind === 'range') {
    const as = Array.isArray(a.segments) ? a.segments : []
    const bs = Array.isArray(b.segments) ? b.segments : []
    if (as.length !== bs.length) return false
    return as.every((seg, i) => seg.targetId === bs[i].targetId && seg.start === bs[i].start && seg.end === bs[i].end)
  }
  if (a.kind === 'item') return a.itemId === b.itemId
  if (a.kind === 'section') return a.sectionId === b.sectionId
  if (a.kind === 'field') return a.targetId === b.targetId
  if (a.kind === 'link' || a.kind === 'resume') return true
  return false
}

export function unlock(locks, target, options = {}) {
  const list = Array.isArray(locks) ? locks : []
  if (target === null || target === undefined) return list.map((l) => deepClone(l))
  if (target === '*') {
    return list.filter((lock) => options.origin && lock.origin !== options.origin).map((l) => deepClone(l))
  }
  if (typeof target === 'string') {
    const matchedById = list.some((lock) => lock && lock.id === target)
    if (matchedById) return list.filter((lock) => lock.id !== target).map((l) => deepClone(l))
    const asAnchor = { kind: 'field', targetId: target }
    return list.filter((lock) => {
      if (options.origin && lock.origin !== options.origin) return true
      return !anchorsEquivalent(lock.anchor, asAnchor)
    }).map((l) => deepClone(l))
  }
  if (isPlainObject(target)) {
    if (typeof target.id === 'string' && target.anchor) {
      return list.filter((lock) => lock.id !== target.id).map((l) => deepClone(l))
    }
    return list.filter((lock) => {
      if (options.origin && lock.origin !== options.origin) return true
      return !anchorsEquivalent(lock.anchor, target)
    }).map((l) => deepClone(l))
  }
  return list.map((l) => deepClone(l))
}

export function scopeKey(anchor, content) {
  if (typeof anchor === 'string') return anchor
  if (!isPlainObject(anchor)) return 'resume'
  if (anchor.kind === 'resume') return 'resume'
  if (anchor.kind === 'section') return `section:${anchor.sectionId || ''}`
  if (anchor.kind === 'item') return `item:${anchor.itemId || ''}`
  if (anchor.kind === 'field') return `field:${anchor.targetId || ''}`
  if (anchor.kind === 'link') return 'link'
  if (anchor.kind === 'range') {
    let segs = Array.isArray(anchor.segments) ? anchor.segments : []
    if (content) {
      const r = resolveAnchor(content, anchor, { checkLocks: false })
      if (r.ok) segs = r.resolved.segments
    }
    return `range:${segs.map((s) => `${s.targetId}:${s.start}-${s.end}`).join('|')}`
  }
  return String(anchor.kind || 'resume')
}

function violation(code, message, details) {
  return { code, message, ...(details ? { details } : {}) }
}

function pushViolation(list, code, message, details) {
  list.push(violation(code, message, details))
}

function countNumbersInText(text) {
  const out = []
  for (const m of str(text).matchAll(/\d+(?:\.\d+)?%?/g)) out.push(m[0])
  return out
}

function collectNumberTokens(content) {
  const src = normalizeContentForDraft(content)
  const tokens = new Set()
  const add = (text) => { for (const t of countNumbersInText(text)) tokens.add(t) }
  add(src.basic.summary)
  for (const item of src.items) {
    for (const field of ['title', 'org', 'role', 'start', 'end']) add(item[field])
    for (const b of item.bullets) add(b)
  }
  for (const sec of src.customSections) {
    for (const line of sec.lines) add(line)
    for (const item of sec.items) {
      for (const field of ['title', 'org', 'role', 'start', 'end']) add(item[field])
      for (const b of item.bullets) add(b)
    }
  }
  for (const s of src.skills) add(s)
  for (const l of src.skillLines) add(`${l.label} ${l.content}`)
  return tokens
}

function collectBodyText(content) {
  const src = normalizeContentForDraft(content)
  const parts = [src.basic.summary]
  for (const item of src.items) parts.push(...item.bullets)
  for (const sec of src.customSections) {
    parts.push(...sec.lines)
    for (const item of sec.items) parts.push(...item.bullets)
  }
  return parts.join('\n')
}

function draftClaimTexts(claims) {
  const list = Array.isArray(claims) ? claims : (claims && Array.isArray(claims.claims) ? claims.claims : [])
  return list
    .filter((c) => c && typeof c === 'object' && c.verification_status === '已确认')
    .flatMap((c) => [c.candidate_wording, c.source_fact, c.boundary])
    .filter(Boolean)
    .map((x) => String(x).replace(/\s+/g, '').toLowerCase())
}
function draftClaimAllows(claimTexts, text) {
  const t = String(text || '').replace(/\s+/g, '').toLowerCase()
  return Boolean(t) && claimTexts.some((c) => c.includes(t))
}

export function checkFactViolations(base, next, options = {}) {
  const a = normalizeContentForDraft(base)
  const b = normalizeContentForDraft(next)
  const claimTexts = draftClaimTexts(options && options.claims)
  const out = []
  if (b.items.length > a.items.length) out.push(violation('FACT_VIOLATION', `经历条目数量增加（原 ${a.items.length} 条，现 ${b.items.length} 条）`))
  const aById = new Map(a.items.map((it) => [it.id, it]))
  const bById = new Map(b.items.map((it) => [it.id, it]))
  for (const item of a.items) {
    if (!bById.has(item.id)) out.push(violation('PROTECTED_FIELD', `不得删除或替换经历条目：${item.title || item.org || item.id}`))
  }
  for (const item of b.items) {
    if (!aById.has(item.id)) {
      out.push(violation('FACT_VIOLATION', `新增了原文不存在的经历条目：${item.title || item.org || item.id}`))
      continue
    }
    const orig = aById.get(item.id)
    for (const field of ['type', 'org', 'title', 'role', 'start', 'end', 'dateDash']) {
      if (str(orig[field]) !== str(item[field])) out.push(violation('PROTECTED_FIELD', `条目事实字段被修改：${orig.org || orig.title || orig.id} 的 ${field}`))
    }
    if (JSON.stringify(orig.tags) !== JSON.stringify(item.tags)) out.push(violation('PROTECTED_FIELD', `条目标签被修改：${orig.org || orig.title || orig.id}`))
  }
  if (a.items.map((it) => it.id).join('|') !== b.items.map((it) => it.id).join('|')) {
    const sameSet = a.items.length === b.items.length && a.items.every((it) => bById.has(it.id))
    if (!sameSet) out.push(violation('FACT_VIOLATION', '经历条目集合被修改'))
  }
  if (a.customSections.length !== b.customSections.length) out.push(violation('PROTECTED_FIELD', '自定义章节结构被修改'))
  else {
    for (let i = 0; i < a.customSections.length; i += 1) {
      const sa = a.customSections[i]
      const sb = b.customSections[i]
      if (sa.id !== sb.id || sa.title !== sb.title || sa.kind !== sb.kind) {
        out.push(violation('PROTECTED_FIELD', `自定义章节结构/标题被修改：${sa.title || sa.id}`))
        continue
      }
      if (sa.items.length !== sb.items.length) {
        out.push(violation('PROTECTED_FIELD', `自定义章节条目数量被修改：${sa.title || sa.id}`))
        continue
      }
      for (let j = 0; j < sa.items.length; j += 1) {
        const ia = sa.items[j]
        const ib = sb.items[j]
        if (ia.id !== ib.id) { out.push(violation('PROTECTED_FIELD', `自定义章节条目身份被修改：${sa.title || sa.id}`)); continue }
        for (const field of ['title', 'org', 'role', 'start', 'end', 'dateDash']) {
          if (str(ia[field]) !== str(ib[field])) out.push(violation('PROTECTED_FIELD', `自定义章节条目事实字段被修改：${ia.title || ia.org || ia.id} 的 ${field}`))
        }
        if (JSON.stringify(ia.tags) !== JSON.stringify(ib.tags)) out.push(violation('PROTECTED_FIELD', `自定义章节条目标签被修改：${ia.title || ia.org || ia.id}`))
      }
    }
  }
  for (const field of BASIC_PROTECTED_FIELDS) {
    if (str(a.basic[field]) !== str(b.basic[field])) out.push(violation('PROTECTED_FIELD', `页头保护字段被修改：${field}`))
  }
  if (JSON.stringify(a.customFields) !== JSON.stringify(b.customFields)) out.push(violation('PROTECTED_FIELD', '页头自定义字段被修改'))
  if (JSON.stringify(a.skillLines) !== JSON.stringify(b.skillLines)) out.push(violation('PROTECTED_FIELD', '技能小标题行被修改'))
  if (JSON.stringify(a.sectionOrder) !== JSON.stringify(b.sectionOrder)) out.push(violation('PROTECTED_FIELD', '板块顺序被修改'))
  if (JSON.stringify(a.sectionTitles) !== JSON.stringify(b.sectionTitles)) out.push(violation('PROTECTED_FIELD', '板块标题被修改'))
  if (JSON.stringify(a.links) !== JSON.stringify(b.links)) out.push(violation('PROTECTED_FIELD', '作品链接不得由 AI 修改'))
  const aSkills = new Set(a.skills.map((s) => s.toLowerCase()))
  for (const skill of b.skills) {
    if (skill.startsWith('[建议补充')) continue
    if (!aSkills.has(skill.toLowerCase()) && !draftClaimAllows(claimTexts, skill)) out.push(violation('FACT_VIOLATION', `新增了原文不存在的技能：${skill}`))
  }
  const aNums = collectNumberTokens(a)
  const bNums = collectNumberTokens(b)
  const newNums = [...bNums].filter((t) => !aNums.has(t) && !draftClaimAllows(claimTexts, t))
  if (newNums.length) out.push(violation('FACT_VIOLATION', `新增或改写了数字事实：${newNums.slice(0, 5).join('、')}`))
  const aBody = collectBodyText(a)
  const bBody = collectBodyText(b)
  const aSug = (aBody.match(/\[建议补充/g) || []).length
  const bSug = (bBody.match(/\[建议补充/g) || []).length
  if (bSug > aSug) out.push(violation('FACT_VIOLATION', '建议补充标记不得写入正文'))
  return out
}

export function checkFormatViolations(base, next) {
  const a = normalizeContentForDraft(base)
  const b = normalizeContentForDraft(next)
  const out = []
  const ra = collectFormatRolesContent(a)
  const rb = collectFormatRolesContent(b)
  if (!rolesEqual(ra, rb)) {
    const labels = { h: '小标题', bu: '重点', b: '加粗', u: '下划线', legacy: '旧重点' }
    const diffs = ['h', 'bu', 'b', 'u', 'legacy'].filter((k) => ra[k] !== rb[k]).map((k) => `${labels[k]}(${ra[k]}→${rb[k]})`)
    out.push(violation('FORMAT_LOST', `格式角色数量变化：${diffs.join('、')}`))
  }
  const lines = []
  lines.push(...summaryLinesOf(b))
  for (const item of b.items) lines.push(...item.bullets)
  for (const sec of b.customSections) {
    lines.push(...sec.lines)
    for (const item of sec.items) lines.push(...item.bullets)
  }
  for (const line of lines) {
    if (hasMalformedMarkers(line)) {
      out.push(violation('FORMAT_LOST', '存在未闭合、嵌套或跨行的格式标记'))
      break
    }
  }
  const countPatterns = (content) => {
    const texts = []
    texts.push(content.basic.summary)
    for (const item of content.items) texts.push(...item.bullets)
    for (const sec of content.customSections) {
      texts.push(...sec.lines)
      for (const item of sec.items) texts.push(...item.bullets)
    }
    const total = { html: 0, bold: 0, heading: 0, code: 0, mdlink: 0 }
    for (const text of texts) {
      const c = countMarkdownHtml(text)
      for (const k of Object.keys(total)) total[k] += c[k]
    }
    return total
  }
  const ma = countPatterns(a)
  const mb = countPatterns(b)
  for (const key of Object.keys(ma)) {
    if (mb[key] > ma[key]) {
      out.push(violation('FORMAT_LOST', '不得引入 Markdown/HTML 标记'))
      break
    }
  }
  return out
}

function mergeCustomViolations(list, result, code, fallbackMessage) {
  if (!result) return
  const items = Array.isArray(result) ? result : (Array.isArray(result.violations) ? result.violations : [])
  for (const item of items) {
    if (typeof item === 'string') list.push(violation(code, item || fallbackMessage))
    else if (isPlainObject(item)) list.push(violation(item.code || code, item.message || fallbackMessage, item.details))
  }
}

// ---------- 差异对比 ----------

export function diffContent(beforeContent, afterContent, options = {}) {
  const before = normalizeContentForDraft(beforeContent)
  const after = normalizeContentForDraft(afterContent)
  const locks = Array.isArray(options.locks) ? options.locks : []
  const changes = []
  const isLockedAnchor = (anchor) => isLocked(anchor, locks, { content: after }).locked
  const lineLocked = (anchor, beforeRaw, afterRaw) => {
    if (!locks.length) return false
    const desc = getTargetDescriptor(after, anchor.targetId)
    if (!desc) return isLockedAnchor(anchor)
    const bp = plainFromFormatting(beforeRaw)
    const ap = plainFromFormatting(afterRaw)
    const minLen = Math.min(bp.length, ap.length)
    let p = 0
    while (p < minLen && bp[p] === ap[p]) p += 1
    let s = 0
    while (s < minLen - p && bp[bp.length - 1 - s] === ap[ap.length - 1 - s]) s += 1
    let start = p
    let end = ap.length - s
    if (start === end) {
      if (start < ap.length) end = start + 1
      else if (start > 0) start -= 1
    }
    if (start >= end) return isLockedAnchor(anchor)
    const rangeAnchor = {
      kind: 'range',
      segments: [{
        targetId: anchor.targetId,
        itemId: desc.itemId ?? anchor.itemId ?? null,
        sectionId: desc.sectionId,
        customSectionId: desc.customSectionId ?? null,
        field: desc.field,
        lineIndex: desc.lineIndex,
        start,
        end,
        quote: ap.slice(start, end),
        occurrence: occurrenceAt(ap, start, ap.slice(start, end))
      }]
    }
    return isLocked(rangeAnchor, locks, { content: after }).locked
  }
  const addChange = (change) => changes.push(change)
  for (const field of BASIC_PROTECTED_FIELDS) {
    if (str(before.basic[field]) !== str(after.basic[field])) {
      addChange({
        anchor: { kind: 'field', targetId: `basic.${field}`, sectionId: 'basic', field },
        section: 'basic',
        before: before.basic[field],
        after: after.basic[field],
        beforePlain: before.basic[field],
        afterPlain: after.basic[field],
        kind: 'rewrite',
        locked: true,
        risk: 'high'
      })
    }
  }
  const bSummary = summaryLinesOf(before)
  const aSummary = summaryLinesOf(after)
  if (before.basic.summary !== after.basic.summary) {
    const max = Math.max(bSummary.length, aSummary.length)
    for (let i = 0; i < max; i += 1) {
      const bLine = bSummary[i] ?? ''
      const aLine = aSummary[i] ?? ''
      if (i < bSummary.length && i < aSummary.length && bLine === aLine) continue
      if (i >= bSummary.length && i >= aSummary.length) continue
      const anchor = { kind: 'field', targetId: `summary:${i}`, sectionId: 'summary', field: 'summary', lineIndex: i }
      const locked = lineLocked(anchor, bLine, aLine)
      addChange({
        anchor,
        section: 'summary',
        before: bLine,
        after: aLine,
        beforePlain: plainFromFormatting(bLine),
        afterPlain: plainFromFormatting(aLine),
        kind: 'rewrite',
        locked,
        risk: locked ? 'medium' : 'none'
      })
    }
  }
  if (JSON.stringify(before.layout) !== JSON.stringify(after.layout)) {
    addChange({
      anchor: { kind: 'resume', field: 'layout' },
      section: 'layout',
      before: JSON.stringify(before.layout),
      after: JSON.stringify(after.layout),
      kind: 'rewrite',
      locked: false,
      risk: 'none'
    })
  }
  if (JSON.stringify(before.customFields) !== JSON.stringify(after.customFields)) {
    addChange({ anchor: { kind: 'field', targetId: 'customfields', sectionId: 'basic' }, section: 'basic', before: JSON.stringify(before.customFields), after: JSON.stringify(after.customFields), kind: 'rewrite', locked: true, risk: 'high' })
  }
  if (JSON.stringify(before.skillLines) !== JSON.stringify(after.skillLines)) {
    addChange({ anchor: { kind: 'field', targetId: 'skilllines', sectionId: 'skills' }, section: 'skills', before: JSON.stringify(before.skillLines), after: JSON.stringify(after.skillLines), kind: 'rewrite', locked: true, risk: 'high' })
  }
  const aItemsById = new Map(after.items.map((it) => [it.id, it]))
  const bItemsById = new Map(before.items.map((it) => [it.id, it]))
  for (const item of before.items) {
    if (!aItemsById.has(item.id)) {
      addChange({ anchor: { kind: 'item', itemId: item.id }, section: item.type, before: JSON.stringify(item), after: '', kind: 'rewrite', locked: true, risk: 'high' })
      continue
    }
    const nextItem = aItemsById.get(item.id)
    for (const field of ['type', 'org', 'title', 'role', 'start', 'end', 'dateDash']) {
      if (str(item[field]) !== str(nextItem[field])) {
        addChange({ anchor: { kind: 'field', targetId: `item:${item.id}:${field}`, itemId: item.id, sectionId: item.type, field }, section: item.type, before: str(item[field]), after: str(nextItem[field]), kind: 'rewrite', locked: true, risk: 'high' })
      }
    }
    if (JSON.stringify(item.tags) !== JSON.stringify(nextItem.tags)) {
      addChange({ anchor: { kind: 'field', targetId: `item:${item.id}:tags`, itemId: item.id, sectionId: item.type, field: 'tags' }, section: item.type, before: item.tags.join('，'), after: nextItem.tags.join('，'), kind: 'rewrite', locked: true, risk: 'high' })
    }
    const max = Math.max(item.bullets.length, nextItem.bullets.length)
    for (let i = 0; i < max; i += 1) {
      const bLine = item.bullets[i] ?? ''
      const aLine = nextItem.bullets[i] ?? ''
      if (i < item.bullets.length && i < nextItem.bullets.length && bLine === aLine) continue
      if (i >= item.bullets.length && i >= nextItem.bullets.length) continue
      const anchor = { kind: 'field', targetId: `item:${item.id}:bullets:${i}`, itemId: item.id, sectionId: item.type, field: 'bullets', lineIndex: i }
      const locked = lineLocked(anchor, bLine, aLine)
      addChange({ anchor, section: item.type, before: bLine, after: aLine, beforePlain: plainFromFormatting(bLine), afterPlain: plainFromFormatting(aLine), kind: 'rewrite', locked, risk: locked ? 'medium' : 'none' })
    }
  }
  for (const item of after.items) {
    if (!bItemsById.has(item.id)) {
      addChange({ anchor: { kind: 'item', itemId: item.id }, section: item.type, before: '', after: JSON.stringify(item), kind: 'rewrite', locked: true, risk: 'high' })
    }
  }
  if (before.items.map((it) => it.id).join('|') !== after.items.map((it) => it.id).join('|')) {
    const sameSet = before.items.length === after.items.length && before.items.every((it) => aItemsById.has(it.id))
    if (sameSet) {
      addChange({ anchor: { kind: 'resume', field: 'items' }, section: 'items', before: JSON.stringify(before.items.map((it) => it.id)), after: JSON.stringify(after.items.map((it) => it.id)), kind: 'reorder', locked: false, risk: 'none' })
    }
  }
  if (JSON.stringify(before.skills) !== JSON.stringify(after.skills)) {
    const sameSet = before.skills.length === after.skills.length && before.skills.every((s) => after.skills.includes(s))
    const anchor = { kind: 'field', targetId: 'skills', sectionId: 'skills', field: 'skills' }
    const locked = isLockedAnchor(anchor)
    addChange({ anchor, section: 'skills', before: JSON.stringify(before.skills), after: JSON.stringify(after.skills), kind: sameSet ? 'reorder' : 'rewrite', locked, risk: locked ? 'medium' : 'none' })
  }
  const bSecById = new Map(before.customSections.map((sec) => [sec.id, sec]))
  const aSecById = new Map(after.customSections.map((sec) => [sec.id, sec]))
  for (const sec of before.customSections) {
    if (!aSecById.has(sec.id)) {
      addChange({ anchor: { kind: 'section', sectionId: `custom:${sec.id}` }, section: `custom:${sec.id}`, before: JSON.stringify(sec), after: '', kind: 'rewrite', locked: true, risk: 'high' })
      continue
    }
    const nextSec = aSecById.get(sec.id)
    if (sec.title !== nextSec.title || sec.kind !== nextSec.kind) {
      addChange({ anchor: { kind: 'section', sectionId: `custom:${sec.id}` }, section: `custom:${sec.id}`, before: `${sec.title}|${sec.kind}`, after: `${nextSec.title}|${nextSec.kind}`, kind: 'rewrite', locked: true, risk: 'high' })
    }
    const maxLines = Math.max(sec.lines.length, nextSec.lines.length)
    for (let i = 0; i < maxLines; i += 1) {
      const bLine = sec.lines[i] ?? ''
      const aLine = nextSec.lines[i] ?? ''
      if (i < sec.lines.length && i < nextSec.lines.length && bLine === aLine) continue
      if (i >= sec.lines.length && i >= nextSec.lines.length) continue
      const anchor = { kind: 'field', targetId: `customsec:${sec.id}:line:${i}`, sectionId: `custom:${sec.id}`, customSectionId: sec.id, field: 'lines', lineIndex: i }
      const locked = lineLocked(anchor, bLine, aLine)
      addChange({ anchor, section: `custom:${sec.id}`, before: bLine, after: aLine, beforePlain: plainFromFormatting(bLine), afterPlain: plainFromFormatting(aLine), kind: 'rewrite', locked, risk: locked ? 'medium' : 'none' })
    }
    const aItemById = new Map(nextSec.items.map((it) => [it.id, it]))
    for (const item of sec.items) {
      if (!aItemById.has(item.id)) {
        addChange({ anchor: { kind: 'item', itemId: item.id, customSectionId: sec.id }, section: `custom:${sec.id}`, before: JSON.stringify(item), after: '', kind: 'rewrite', locked: true, risk: 'high' })
        continue
      }
      const nextItem = aItemById.get(item.id)
      for (const field of ['title', 'org', 'role', 'start', 'end', 'dateDash']) {
        if (str(item[field]) !== str(nextItem[field])) {
          addChange({ anchor: { kind: 'field', targetId: `customsec:${sec.id}:item:${item.id}:${field}`, itemId: item.id, customSectionId: sec.id, sectionId: `custom:${sec.id}`, field }, section: `custom:${sec.id}`, before: str(item[field]), after: str(nextItem[field]), kind: 'rewrite', locked: true, risk: 'high' })
        }
      }
      const maxB = Math.max(item.bullets.length, nextItem.bullets.length)
      for (let i = 0; i < maxB; i += 1) {
        const bLine = item.bullets[i] ?? ''
        const aLine = nextItem.bullets[i] ?? ''
        if (i < item.bullets.length && i < nextItem.bullets.length && bLine === aLine) continue
        if (i >= item.bullets.length && i >= nextItem.bullets.length) continue
        const anchor = { kind: 'field', targetId: `customsec:${sec.id}:item:${item.id}:bullets:${i}`, itemId: item.id, customSectionId: sec.id, sectionId: `custom:${sec.id}`, field: 'bullets', lineIndex: i }
        const locked = lineLocked(anchor, bLine, aLine)
        addChange({ anchor, section: `custom:${sec.id}`, before: bLine, after: aLine, beforePlain: plainFromFormatting(bLine), afterPlain: plainFromFormatting(aLine), kind: 'rewrite', locked, risk: locked ? 'medium' : 'none' })
      }
    }
    for (const item of nextSec.items) {
      if (!sec.items.some((it) => it.id === item.id)) {
        addChange({ anchor: { kind: 'item', itemId: item.id, customSectionId: sec.id }, section: `custom:${sec.id}`, before: '', after: JSON.stringify(item), kind: 'rewrite', locked: true, risk: 'high' })
      }
    }
  }
  for (const sec of after.customSections) {
    if (!bSecById.has(sec.id)) {
      addChange({ anchor: { kind: 'section', sectionId: `custom:${sec.id}` }, section: `custom:${sec.id}`, before: '', after: JSON.stringify(sec), kind: 'rewrite', locked: true, risk: 'high' })
    }
  }
  if (JSON.stringify(before.links) !== JSON.stringify(after.links)) {
    addChange({ anchor: { kind: 'field', targetId: 'links', sectionId: 'links', field: 'links' }, section: 'links', before: JSON.stringify(before.links), after: JSON.stringify(after.links), kind: 'rewrite', locked: true, risk: 'high' })
  }
  const stats = { rewrite: 0, reorder: 0, suggestion: 0, skippedLocked: 0 }
  for (const change of changes) {
    if (change.kind === 'reorder') stats.reorder += 1
    else if (change.kind === 'suggestion') stats.suggestion += 1
    else stats.rewrite += 1
    if (change.locked) stats.skippedLocked += 1
  }
  const hashChanged = contentHash(before) !== contentHash(after)
  const hasRealChange = hashChanged || changes.length > 0
  return {
    hasRealChange,
    stats,
    changes,
    oneLineHint: hasRealChange ? null : '没有实际改动'
  }
}

// ---------- 补丁构建 ----------

function formatRoleViolationForLine(baseRaw, candRaw) {
  const a = collectFormatRolesText(baseRaw)
  const b = collectFormatRolesText(candRaw)
  if (!rolesEqual(a, b)) return violation('FORMAT_LOST', '格式角色数量变化，需保留原有 [[重点]]/[[b:]]/[[u:]]/[[bu:]]/[[h:]] 角色')
  if (hasMalformedMarkers(candRaw)) return violation('FORMAT_LOST', '格式标记未闭合、嵌套或跨行')
  const ma = countMarkdownHtml(baseRaw)
  const mb = countMarkdownHtml(candRaw)
  for (const key of Object.keys(ma)) if (mb[key] > ma[key]) return violation('FORMAT_LOST', '不得引入 Markdown/HTML 标记')
  return null
}

function makeFieldAnchorFromDesc(desc) {
  return {
    kind: 'field',
    targetId: desc.targetId,
    itemId: desc.itemId ?? null,
    sectionId: desc.sectionId,
    customSectionId: desc.customSectionId ?? null,
    field: desc.field,
    lineIndex: desc.lineIndex
  }
}

function targetInScope(scopeResolved, target, base) {
  if (!scopeResolved) return true
  if (scopeResolved.kind === 'resume') return true
  if (target.kind === 'layout') return scopeResolved.kind === 'resume' || (scopeResolved.kind === 'section' && target.skillId === 'S06')
  if (scopeResolved.kind === 'section') {
    const sid = scopeResolved.sectionId
    if (target.sectionId === sid) return true
    if (sid === 'summary' && (target.targetId === 'basic.summary' || String(target.targetId || '').startsWith('summary:'))) return true
    if (sid === 'skills' && (target.targetId === 'skills' || target.kind === 'skills')) return true
    if (sid.startsWith('custom:')) {
      const csid = sid.slice('custom:'.length)
      if (String(target.targetId || '').startsWith(`customsec:${csid}:`)) return true
      if (target.customSectionId === csid) return true
    }
    if (target.itemId && base) {
      const found = findItemById(base, target.itemId)
      if (found && found.sectionId === sid) return true
    }
    return false
  }
  if (scopeResolved.kind === 'item') {
    if (target.itemId && target.itemId === scopeResolved.itemId) return true
    if (target.targetId && String(target.targetId).startsWith(`item:${scopeResolved.itemId}:`)) return true
    return false
  }
  if (scopeResolved.kind === 'field') {
    if (target.targetId === scopeResolved.targetId) return true
    if (scopeResolved.targetId === 'basic.summary' && String(target.targetId || '').startsWith('summary:')) return true
    return false
  }
  if (scopeResolved.kind === 'range') {
    if (target.kind !== 'range') return false
    const seg = target.segment
    if (!seg) return false
    return scopeResolved.segments.some((s) => s.targetId === seg.targetId && s.start <= seg.start && seg.end <= s.end)
  }
  return false
}

function buildLineOp(base, desc, candRaw, { skillId, reason, risk }) {
  return {
    op: 'replace',
    target: { kind: 'field', ...makeFieldAnchorFromDesc(desc) },
    before: desc.raw,
    after: candRaw,
    beforePlain: desc.plain,
    afterPlain: plainFromFormatting(candRaw),
    reason: reason || '',
    risk: risk || 'none',
    ...(skillId ? { skillId } : {})
  }
}

function buildRangeOpForLine(base, desc, candRaw, scopeResolved, { skillId, reason, risk }) {
  const basePlain = desc.plain
  const candParsed = parseMarkedText(candRaw)
  const candPlain = candParsed.plain
  const segs = scopeResolved.segments.filter((s) => s.targetId === desc.targetId)
  const delta = candPlain.length - basePlain.length
  let matched = null
  for (const seg of segs) {
    const segBase = basePlain.slice(seg.start, seg.end)
    const mappedEnd = seg.end + delta
    if (mappedEnd < seg.start || mappedEnd > candPlain.length) continue
    const prefixOk = candPlain.slice(0, seg.start) === basePlain.slice(0, seg.start)
    const suffixOk = candPlain.slice(mappedEnd) === basePlain.slice(seg.end)
    if (!prefixOk || !suffixOk) continue
    const segCand = candPlain.slice(seg.start, mappedEnd)
    if (segCand === segBase) continue
    matched = { seg, cStart: seg.start, cEnd: mappedEnd }
    break
  }
  if (!matched) {
    if (basePlain === candPlain) return { op: null, violation: null }
    return { op: null, violation: violation('OUT_OF_SCOPE', '候选内容改动超出选区范围') }
  }
  const bStart = matched.seg.start
  const bEnd = matched.seg.end
  const cStart = matched.cStart
  const cEnd = matched.cEnd
  const quote = basePlain.slice(bStart, bEnd)
  const occurrence = occurrenceAt(basePlain, bStart, quote)
  const segment = {
    targetId: desc.targetId,
    itemId: desc.itemId ?? null,
    sectionId: desc.sectionId,
    customSectionId: desc.customSectionId ?? null,
    field: desc.field,
    lineIndex: desc.lineIndex,
    start: bStart,
    end: bEnd,
    quote,
    prefix: basePlain.slice(Math.max(0, bStart - CONTEXT_PADDING), bStart),
    suffix: basePlain.slice(bEnd, Math.min(basePlain.length, bEnd + CONTEXT_PADDING)),
    occurrence
  }
  const before = rawSliceForPlainSpan(desc.parsed, bStart, bEnd)
  const afterCells = cStart < cEnd ? candParsed.cells.slice(cStart, cEnd) : []
  const after = serializeCells(afterCells)
  const afterPlain = candPlain.slice(cStart, cEnd)
  return {
    op: {
      op: 'replace',
      target: { kind: 'range', segments: [segment], quote },
      before,
      after,
      beforePlain: quote,
      afterPlain,
      reason: reason || '',
      risk: risk || 'none',
      ...(skillId ? { skillId } : {})
    },
    violation: null,
    segment
  }
}

function isEmptyCandidate(candidate) {
  if (!isPlainObject(candidate)) return true
  if (Object.keys(candidate).length === 0) return true
  const hasKnown = ['basic', 'items', 'skills', 'customSections', 'layout', 'customFields', 'skillLines', 'sectionOrder', 'sectionTitles', 'links'].some((k) => candidate[k] !== undefined)
  return !hasKnown
}

function candidateToNormalized(candidate) {
  if (!isPlainObject(candidate)) return normalizeContentForDraft({})
  return normalizeContentForDraft(candidate)
}

export function buildPatch(baseContent, candidateContent, options = {}) {
  const base = normalizeContentForDraft(baseContent)
  const skillId = options.skillId || null
  const locks = Array.isArray(options.locks) ? options.locks : []
  const violations = []
  const skippedLocked = []
  const ops = []
  const scope = options.scope || { kind: 'resume' }
  const scopeRes = resolveAnchor(base, scope, { checkLocks: false })
  if (!scopeRes.ok) {
    violations.push(violation(scopeRes.error.code, scopeRes.error.message, scopeRes.error.details))
    return buildPatchResult(base, [], violations, skippedLocked, options, scope)
  }
  const scopeResolved = scopeRes.resolved
  if (isEmptyCandidate(candidateContent)) {
    return buildPatchResult(base, [], violations, skippedLocked, options, scope)
  }
  const cand = candidateToNormalized(candidateContent)
  const allowLayout = options.allowLayout === true || skillId === 'S06'
  const pushOp = (op, anchorForLock) => {
    if (!op) return
    if (locks.length && anchorForLock) {
      const locked = isLocked(anchorForLock, locks, { content: base })
      if (locked.locked) {
        const first = locked.locks[0]
        const entry = { lockId: first.id, reason: lockReason(first) }
        if (locked.locks.length > 1) entry.lockIds = locked.locks.map((l) => l.id)
        skippedLocked.push(entry)
        return
      }
    }
    const id = `op_${ops.length + 1}`
    ops.push({ id, ...op })
  }
  // 页头保护字段 / 自定义字段 / 技能小标题 / 板块顺序标题
  for (const field of BASIC_PROTECTED_FIELDS) {
    if (str(base.basic[field]) !== str(cand.basic[field])) violations.push(violation('PROTECTED_FIELD', `结构保护字段被修改：basic.${field}`))
  }
  if (JSON.stringify(base.customFields) !== JSON.stringify(cand.customFields)) violations.push(violation('PROTECTED_FIELD', '页头自定义字段被修改'))
  if (JSON.stringify(base.skillLines) !== JSON.stringify(cand.skillLines)) violations.push(violation('PROTECTED_FIELD', '技能小标题行被修改'))
  if (JSON.stringify(base.sectionOrder) !== JSON.stringify(cand.sectionOrder)) violations.push(violation('PROTECTED_FIELD', '板块顺序被修改'))
  if (JSON.stringify(base.sectionTitles) !== JSON.stringify(cand.sectionTitles)) violations.push(violation('PROTECTED_FIELD', '板块标题被修改'))
  if (JSON.stringify(base.links) !== JSON.stringify(cand.links)) violations.push(violation('PROTECTED_FIELD', '作品链接不得由 AI 修改'))
  // 版式
  if (JSON.stringify(base.layout) !== JSON.stringify(cand.layout)) {
    if (!allowLayout) {
      violations.push(violation('PROTECTED_FIELD', '未显式调用 S06 排版压缩不得修改版式 layout'))
    } else if (targetInScope(scopeResolved, { kind: 'layout', skillId }, base)) {
      pushOp({
        op: 'replace',
        target: { kind: 'resume', field: 'layout' },
        before: JSON.stringify(base.layout),
        after: JSON.stringify(cand.layout),
        beforeValue: deepClone(base.layout),
        afterValue: deepClone(cand.layout),
        reason: options.reason || '',
        risk: options.risk || 'none'
      }, null)
    } else {
      violations.push(violation('OUT_OF_SCOPE', '版式修改超出当前范围'))
    }
  }
  // 摘要
  const bSummary = summaryLinesOf(base)
  const cSummary = summaryLinesOf(cand)
  if (base.basic.summary !== cand.basic.summary) {
    if (bSummary.length !== cSummary.length) {
      if (scopeResolved.kind === 'range') {
        violations.push(violation('OUT_OF_SCOPE', '选区范围不允许增删摘要行'))
      } else if (targetInScope(scopeResolved, { kind: 'field', targetId: 'basic.summary', sectionId: 'summary', field: 'summary' }, base)) {
        const op = {
          op: 'replace',
          target: { kind: 'field', targetId: 'basic.summary', itemId: null, sectionId: 'summary', field: 'summary', lineIndex: null },
          before: base.basic.summary,
          after: cand.basic.summary,
          beforePlain: plainFromFormatting(base.basic.summary),
          afterPlain: plainFromFormatting(cand.basic.summary),
          reason: options.reason || '',
          risk: options.risk || 'none'
        }
        pushOp(op, { kind: 'field', targetId: 'basic.summary', sectionId: 'summary', field: 'summary' })
      } else {
        violations.push(violation('OUT_OF_SCOPE', '摘要行增删超出当前范围'))
      }
    } else {
      for (let i = 0; i < bSummary.length; i += 1) {
        if (bSummary[i] === cSummary[i]) continue
        const desc = getTargetDescriptor(base, `summary:${i}`)
        if (!desc) continue
        const fv = formatRoleViolationForLine(bSummary[i], cSummary[i])
        if (fv) { violations.push(fv); continue }
        if (scopeResolved.kind === 'range') {
          const built = buildRangeOpForLine(base, desc, cSummary[i], scopeResolved, { skillId, reason: options.reason, risk: options.risk })
          if (built.violation) violations.push(built.violation)
          else if (built.op) pushOp(built.op, { kind: 'range', segments: [built.segment] })
        } else if (targetInScope(scopeResolved, { kind: 'field', targetId: desc.targetId, sectionId: 'summary', field: 'summary' }, base)) {
          pushOp(buildLineOp(base, desc, cSummary[i], { skillId, reason: options.reason, risk: options.risk }), makeFieldAnchorFromDesc(desc))
        } else {
          violations.push(violation('OUT_OF_SCOPE', `摘要第 ${i + 1} 行修改超出当前范围`))
        }
      }
    }
  }
  // 经历条目
  const candItemsById = new Map(cand.items.map((it) => [it.id, it]))
  for (const baseItem of base.items) {
    if (!candItemsById.has(baseItem.id)) {
      violations.push(violation('PROTECTED_FIELD', `不得删除或替换经历条目：${baseItem.title || baseItem.org || baseItem.id}`))
      continue
    }
    const candItem = candItemsById.get(baseItem.id)
    for (const field of ['type', 'org', 'title', 'role', 'start', 'end', 'dateDash']) {
      if (str(baseItem[field]) !== str(candItem[field])) violations.push(violation('PROTECTED_FIELD', `条目事实字段被修改：${baseItem.org || baseItem.title || baseItem.id} 的 ${field}`))
    }
    if (JSON.stringify(baseItem.tags) !== JSON.stringify(candItem.tags)) violations.push(violation('PROTECTED_FIELD', `条目标签被修改：${baseItem.org || baseItem.title || baseItem.id}`))
    if (baseItem.bullets.length === candItem.bullets.length) {
      for (let i = 0; i < baseItem.bullets.length; i += 1) {
        if (baseItem.bullets[i] === candItem.bullets[i]) continue
        const desc = getTargetDescriptor(base, `item:${baseItem.id}:bullets:${i}`)
        if (!desc) continue
        const fv = formatRoleViolationForLine(baseItem.bullets[i], candItem.bullets[i])
        if (fv) { violations.push(fv); continue }
        if (scopeResolved.kind === 'range') {
          const built = buildRangeOpForLine(base, desc, candItem.bullets[i], scopeResolved, { skillId, reason: options.reason, risk: options.risk })
          if (built.violation) violations.push(built.violation)
          else if (built.op) pushOp(built.op, { kind: 'range', segments: [built.segment] })
        } else if (targetInScope(scopeResolved, { kind: 'field', targetId: desc.targetId, itemId: baseItem.id, sectionId: desc.sectionId, field: 'bullets' }, base)) {
          pushOp(buildLineOp(base, desc, candItem.bullets[i], { skillId, reason: options.reason, risk: options.risk }), makeFieldAnchorFromDesc(desc))
        } else {
          violations.push(violation('OUT_OF_SCOPE', `经历条目要点修改超出当前范围：${baseItem.title || baseItem.id}`))
        }
      }
    } else {
      if (scopeResolved.kind === 'range') {
        violations.push(violation('OUT_OF_SCOPE', '选区范围不允许增删要点行'))
      } else if (targetInScope(scopeResolved, { kind: 'field', targetId: `item:${baseItem.id}:bullets`, itemId: baseItem.id, sectionId: baseItem.type, field: 'bullets' }, base)) {
        const beforeRoles = baseItem.bullets.reduce((acc, raw) => { const c = collectFormatRolesText(raw); for (const k of Object.keys(acc)) acc[k] += c[k]; return acc }, { h: 0, bu: 0, b: 0, u: 0, legacy: 0 })
        const afterRoles = candItem.bullets.reduce((acc, raw) => { const c = collectFormatRolesText(raw); for (const k of Object.keys(acc)) acc[k] += c[k]; return acc }, { h: 0, bu: 0, b: 0, u: 0, legacy: 0 })
        if (!rolesEqual(beforeRoles, afterRoles)) violations.push(violation('FORMAT_LOST', '要点增删导致格式角色数量变化'))
        else {
          const op = {
            op: 'replace',
            target: { kind: 'field', targetId: `item:${baseItem.id}:bullets`, itemId: baseItem.id, sectionId: baseItem.type, field: 'bullets', lineIndex: null },
            before: JSON.stringify(baseItem.bullets),
            after: JSON.stringify(candItem.bullets),
            beforeValue: deepClone(baseItem.bullets),
            afterValue: deepClone(candItem.bullets),
            reason: options.reason || '',
            risk: options.risk || 'none'
          }
          pushOp(op, { kind: 'item', itemId: baseItem.id, sectionId: baseItem.type })
        }
      } else {
        violations.push(violation('OUT_OF_SCOPE', `经历条目要点增删超出当前范围：${baseItem.title || baseItem.id}`))
      }
    }
  }
  for (const item of cand.items) {
    if (!base.items.some((it) => it.id === item.id)) violations.push(violation('FACT_VIOLATION', `新增了原文不存在的经历条目：${item.title || item.org || item.id}`))
  }
  // 条目顺序
  const baseIds = base.items.map((it) => it.id)
  const candIds = cand.items.map((it) => it.id)
  if (baseIds.join('|') !== candIds.join('|')) {
    const sameSet = baseIds.length === candIds.length && baseIds.every((id) => candIds.includes(id))
    if (sameSet) {
      if (targetInScope(scopeResolved, { kind: 'resume', field: 'items' }, base)) {
        pushOp({
          op: 'move',
          target: { kind: 'resume', field: 'items' },
          before: JSON.stringify(baseIds),
          after: JSON.stringify(candIds),
          beforeValue: deepClone(baseIds),
          afterValue: deepClone(candIds),
          reason: options.reason || '',
          risk: options.risk || 'none'
        }, { kind: 'resume' })
      } else {
        violations.push(violation('OUT_OF_SCOPE', '条目顺序调整超出当前范围'))
      }
    }
  }
  // 技能
  if (JSON.stringify(base.skills) !== JSON.stringify(cand.skills)) {
    const baseSkillsLower = new Set(base.skills.map((s) => s.toLowerCase()))
    const newSkills = cand.skills.filter((s) => !baseSkillsLower.has(s.toLowerCase()))
    if (newSkills.length) {
      violations.push(violation('FACT_VIOLATION', `新增了原文不存在的技能：${newSkills.join('、')}`))
    } else if (!targetInScope(scopeResolved, { kind: 'field', targetId: 'skills', sectionId: 'skills', field: 'skills' }, base)) {
      violations.push(violation('OUT_OF_SCOPE', '技能顺序调整超出当前范围'))
    } else {
      const sameSet = base.skills.length === cand.skills.length && base.skills.every((s) => cand.skills.includes(s))
      const op = {
        op: sameSet ? 'move' : 'replace',
        target: { kind: 'skills' },
        before: JSON.stringify(base.skills),
        after: JSON.stringify(cand.skills),
        beforeValue: deepClone(base.skills),
        afterValue: deepClone(cand.skills),
        reason: options.reason || '',
        risk: options.risk || 'none'
      }
      pushOp(op, { kind: 'field', targetId: 'skills', sectionId: 'skills', field: 'skills' })
    }
  }
  // 自定义章节
  const candSecById = new Map(cand.customSections.map((sec) => [sec.id, sec]))
  for (const baseSec of base.customSections) {
    if (!candSecById.has(baseSec.id)) {
      violations.push(violation('PROTECTED_FIELD', `不得删除自定义章节：${baseSec.title || baseSec.id}`))
      continue
    }
    const candSec = candSecById.get(baseSec.id)
    if (baseSec.title !== candSec.title || baseSec.kind !== candSec.kind) violations.push(violation('PROTECTED_FIELD', `自定义章节结构/标题被修改：${baseSec.title || baseSec.id}`))
    if (baseSec.lines.length === candSec.lines.length) {
      for (let i = 0; i < baseSec.lines.length; i += 1) {
        if (baseSec.lines[i] === candSec.lines[i]) continue
        const desc = getTargetDescriptor(base, `customsec:${baseSec.id}:line:${i}`)
        if (!desc) continue
        const fv = formatRoleViolationForLine(baseSec.lines[i], candSec.lines[i])
        if (fv) { violations.push(fv); continue }
        if (scopeResolved.kind === 'range') {
          const built = buildRangeOpForLine(base, desc, candSec.lines[i], scopeResolved, { skillId, reason: options.reason, risk: options.risk })
          if (built.violation) violations.push(built.violation)
          else if (built.op) pushOp(built.op, { kind: 'range', segments: [built.segment] })
        } else if (targetInScope(scopeResolved, { kind: 'field', targetId: desc.targetId, sectionId: desc.sectionId, customSectionId: baseSec.id, field: 'lines' }, base)) {
          pushOp(buildLineOp(base, desc, candSec.lines[i], { skillId, reason: options.reason, risk: options.risk }), makeFieldAnchorFromDesc(desc))
        } else {
          violations.push(violation('OUT_OF_SCOPE', `自定义章节文本修改超出当前范围：${baseSec.title || baseSec.id}`))
        }
      }
    } else if (baseSec.lines.length !== candSec.lines.length) {
      if (scopeResolved.kind === 'range') violations.push(violation('OUT_OF_SCOPE', '选区范围不允许增删自定义章节行'))
      else if (targetInScope(scopeResolved, { kind: 'field', targetId: `customsec:${baseSec.id}:line`, sectionId: `custom:${baseSec.id}`, customSectionId: baseSec.id, field: 'lines' }, base)) {
        const beforeRoles = baseSec.lines.reduce((acc, raw) => { const c = collectFormatRolesText(raw); for (const k of Object.keys(acc)) acc[k] += c[k]; return acc }, { h: 0, bu: 0, b: 0, u: 0, legacy: 0 })
        const afterRoles = candSec.lines.reduce((acc, raw) => { const c = collectFormatRolesText(raw); for (const k of Object.keys(acc)) acc[k] += c[k]; return acc }, { h: 0, bu: 0, b: 0, u: 0, legacy: 0 })
        if (!rolesEqual(beforeRoles, afterRoles)) violations.push(violation('FORMAT_LOST', '自定义章节行增删导致格式角色数量变化'))
        else pushOp({ op: 'replace', target: { kind: 'field', targetId: `customsec:${baseSec.id}:line`, sectionId: `custom:${baseSec.id}`, customSectionId: baseSec.id, field: 'lines', lineIndex: null }, before: JSON.stringify(baseSec.lines), after: JSON.stringify(candSec.lines), beforeValue: deepClone(baseSec.lines), afterValue: deepClone(candSec.lines), reason: options.reason || '', risk: options.risk || 'none' }, { kind: 'section', sectionId: `custom:${baseSec.id}` })
      } else violations.push(violation('OUT_OF_SCOPE', '自定义章节行增删超出当前范围'))
    }
    if (baseSec.items.length !== candSec.items.length) violations.push(violation('PROTECTED_FIELD', `自定义章节条目数量被修改：${baseSec.title || baseSec.id}`))
    else {
      for (let j = 0; j < baseSec.items.length; j += 1) {
        const bi = baseSec.items[j]
        const ci = candSec.items.find((it) => it.id === bi.id)
        if (!ci) { violations.push(violation('PROTECTED_FIELD', `不得删除自定义章节条目：${bi.title || bi.id}`)); continue }
        for (const field of ['title', 'org', 'role', 'start', 'end', 'dateDash']) {
          if (str(bi[field]) !== str(ci[field])) violations.push(violation('PROTECTED_FIELD', `自定义章节条目事实字段被修改：${bi.title || bi.org || bi.id} 的 ${field}`))
        }
        if (JSON.stringify(bi.tags) !== JSON.stringify(ci.tags)) violations.push(violation('PROTECTED_FIELD', `自定义章节条目标签被修改：${bi.title || bi.org || bi.id}`))
        if (bi.bullets.length === ci.bullets.length) {
          for (let k = 0; k < bi.bullets.length; k += 1) {
            if (bi.bullets[k] === ci.bullets[k]) continue
            const desc = getTargetDescriptor(base, `customsec:${baseSec.id}:item:${bi.id}:bullets:${k}`)
            if (!desc) continue
            const fv = formatRoleViolationForLine(bi.bullets[k], ci.bullets[k])
            if (fv) { violations.push(fv); continue }
            if (scopeResolved.kind === 'range') {
              const built = buildRangeOpForLine(base, desc, ci.bullets[k], scopeResolved, { skillId, reason: options.reason, risk: options.risk })
              if (built.violation) violations.push(built.violation)
              else if (built.op) pushOp(built.op, { kind: 'range', segments: [built.segment] })
            } else if (targetInScope(scopeResolved, { kind: 'field', targetId: desc.targetId, itemId: bi.id, sectionId: desc.sectionId, customSectionId: baseSec.id, field: 'bullets' }, base)) {
              pushOp(buildLineOp(base, desc, ci.bullets[k], { skillId, reason: options.reason, risk: options.risk }), makeFieldAnchorFromDesc(desc))
            } else {
              violations.push(violation('OUT_OF_SCOPE', `自定义章节条目要点修改超出当前范围：${bi.title || bi.id}`))
            }
          }
        } else if (scopeResolved.kind === 'range') {
          violations.push(violation('OUT_OF_SCOPE', '选区范围不允许增删自定义章节条目要点'))
        } else if (targetInScope(scopeResolved, { kind: 'field', targetId: `customsec:${baseSec.id}:item:${bi.id}:bullets`, itemId: bi.id, sectionId: `custom:${baseSec.id}`, customSectionId: baseSec.id, field: 'bullets' }, base)) {
          const beforeRoles = bi.bullets.reduce((acc, raw) => { const c = collectFormatRolesText(raw); for (const k of Object.keys(acc)) acc[k] += c[k]; return acc }, { h: 0, bu: 0, b: 0, u: 0, legacy: 0 })
          const afterRoles = ci.bullets.reduce((acc, raw) => { const c = collectFormatRolesText(raw); for (const k of Object.keys(acc)) acc[k] += c[k]; return acc }, { h: 0, bu: 0, b: 0, u: 0, legacy: 0 })
          if (!rolesEqual(beforeRoles, afterRoles)) violations.push(violation('FORMAT_LOST', '自定义章节条目要点增删导致格式角色数量变化'))
          else pushOp({ op: 'replace', target: { kind: 'field', targetId: `customsec:${baseSec.id}:item:${bi.id}:bullets`, itemId: bi.id, sectionId: `custom:${baseSec.id}`, customSectionId: baseSec.id, field: 'bullets', lineIndex: null }, before: JSON.stringify(bi.bullets), after: JSON.stringify(ci.bullets), beforeValue: deepClone(bi.bullets), afterValue: deepClone(ci.bullets), reason: options.reason || '', risk: options.risk || 'none' }, { kind: 'item', itemId: bi.id, sectionId: `custom:${baseSec.id}` })
        } else violations.push(violation('OUT_OF_SCOPE', '自定义章节条目要点增删超出当前范围'))
      }
    }
  }
  for (const sec of cand.customSections) {
    if (!base.customSections.some((s) => s.id === sec.id)) violations.push(violation('PROTECTED_FIELD', `不得新增自定义章节：${sec.title || sec.id}`))
  }
  return buildPatchResult(base, ops, violations, skippedLocked, options, scope)
}

function buildPatchResult(base, ops, violations, skippedLocked, options, scope) {
  return {
    patchId: options.patchId || createId('patch'),
    skillId: options.skillId || null,
    baseRevision: options.baseRevision ?? null,
    baseHash: options.baseHash || contentHash(base),
    scope: scope || { kind: 'resume' },
    ops,
    summary: options.summary || (ops.length ? `共 ${ops.length} 处修改` : '未生成修改'),
    source: options.source ?? 'local',
    offline: options.offline ?? true,
    createdAt: options.createdAt || nowIso(),
    violations,
    skippedLocked
  }
}

// ---------- 补丁校验与执行 ----------

function cloneOp(op, index) {
  return { ...op, id: op && op.id ? String(op.id) : `op_${index + 1}` }
}

function targetIsProtected(target, base) {
  if (!isPlainObject(target)) return false
  if (target.kind === 'link') return true
  if (target.kind === 'field') {
    if (target.targetId === 'links') return true
    const desc = getTargetDescriptor(base, target.targetId)
    if (desc && (desc.protected || !desc.editable) && desc.kind !== 'skills') return true
  }
  return false
}

function parseArrayValue(op, key) {
  if (Array.isArray(op[key])) return op[key]
  if (typeof op[key === 'beforeValue' ? 'before' : 'after'] === 'string') {
    try {
      const parsed = JSON.parse(op[key === 'beforeValue' ? 'before' : 'after'])
      if (Array.isArray(parsed)) return parsed
    } catch {
      // ignore
    }
  }
  return null
}

function executePatch(baseContent, patch, options = {}) {
  const base = normalizeContentForDraft(baseContent)
  const baseHashValue = contentHash(base)
  const violations = []
  const skippedLocked = []
  const patchObj = isPlainObject(patch) ? patch : {}
  // 补丁由 buildPatch({ locks }) 生成时已把命中锁定的操作记录在 patch.skippedLocked，
  // 再次应用（如 UI 的 applySessionPatch）时应保留这些跳过记录，避免误报“无变化”。
  if (Array.isArray(patchObj.skippedLocked)) {
    for (const entry of patchObj.skippedLocked) {
      if (!isPlainObject(entry)) continue
      const normalized = {
        lockId: entry.lockId || (Array.isArray(entry.lockIds) && entry.lockIds[0]) || '',
        reason: entry.reason || '锁定/手改保护',
        opId: entry.opId === undefined ? null : entry.opId
      }
      if (Array.isArray(entry.lockIds)) normalized.lockIds = entry.lockIds.slice()
      skippedLocked.push(normalized)
    }
  }
  const ops = Array.isArray(patchObj.ops) ? patchObj.ops : []
  const scope = options.scope !== undefined ? options.scope : (patchObj.scope || null)
  const locks = Array.isArray(options.locks) ? options.locks : []
  const filterLocked = options.filterLocked === true || patchObj.filterLocked === true
  const baseRevision = typeof options.revision === 'number' ? options.revision : (typeof patchObj.baseRevision === 'number' ? patchObj.baseRevision : null)
  const failResult = (extra = {}) => ({
    ok: false,
    changed: false,
    content: deepClone(base),
    nextRevision: baseRevision ?? undefined,
    appliedOps: [],
    skippedLocked,
    violations,
    diff: diffContent(base, base, { locks }),
    ...extra
  })
  if (!isPlainObject(patch) || !Array.isArray(patchObj.ops)) {
    violations.push(violation('INVALID_REQUEST', '补丁格式无效：缺少 ops 数组'))
    return failResult()
  }
  if (Array.isArray(patchObj.violations) && patchObj.violations.length) {
    for (const v of patchObj.violations) violations.push(v)
    return failResult()
  }
  if (patchObj.baseHash && patchObj.baseHash !== baseHashValue) {
    violations.push(violation('PATCH_BASE_MISMATCH', '补丁基于旧内容，当前内容哈希不一致，请重新生成'))
  }
  if (typeof options.revision === 'number' && patchObj.baseRevision !== null && patchObj.baseRevision !== undefined && Number(patchObj.baseRevision) !== Number(options.revision)) {
    violations.push(violation('PATCH_BASE_MISMATCH', `补丁基于旧修订号 ${patchObj.baseRevision}，当前修订号 ${options.revision}`))
  }
  let scopeResolved = null
  if (scope) {
    const sr = resolveAnchor(base, scope, { checkLocks: false })
    if (!sr.ok) {
      violations.push(violation(sr.error.code, sr.error.message, sr.error.details))
      return failResult()
    }
    scopeResolved = sr.resolved
  }
  if (violations.length) return failResult()
  const plans = []
  const recordLockedOrViolation = (locked, opId, anchor) => {
    if (locked.locked) {
      if (filterLocked) {
        const first = locked.locks[0]
        const entry = { lockId: first.id, reason: lockReason(first), opId }
        if (locked.locks.length > 1) entry.lockIds = locked.locks.map((l) => l.id)
        skippedLocked.push(entry)
        return 'skip'
      }
      const first = locked.locks[0]
      violations.push(violation('LOCKED_CONTENT', `操作命中锁定/手改保护内容（${lockReason(first)}），请先解除锁定或改选范围`, { opId, lockId: first.id, lockIds: locked.locks.map((l) => l.id) }))
      return 'violation'
    }
    return 'ok'
  }
  for (let i = 0; i < ops.length; i += 1) {
    const op = cloneOp(ops[i], i)
    const opId = op.id
    if (!isPlainObject(op)) { violations.push(violation('INVALID_REQUEST', `第 ${i + 1} 个补丁操作格式无效`, { opId })); continue }
    if (!['replace', 'insert', 'delete', 'move'].includes(op.op)) { violations.push(violation('INVALID_REQUEST', `不支持的补丁操作：${str(op.op)}`, { opId })); continue }
    const target = isPlainObject(op.target) ? op.target : null
    if (!target) { violations.push(violation('INVALID_REQUEST', '补丁操作缺少 target', { opId })); continue }
    if (target.kind === 'link' || (target.kind === 'field' && target.targetId === 'links')) {
      violations.push(violation('PROTECTED_FIELD', '作品链接不得由补丁修改', { opId }))
      continue
    }
    // 版式
    const isLayout = target.kind === 'resume' && (target.field === 'layout' || (isPlainObject(op.afterValue) && !Array.isArray(op.afterValue)) || op.op === 'layout')
    if (isLayout) {
      if (patchObj.skillId !== 'S06' && options.allowLayout !== true && op.allowLayout !== true) {
        violations.push(violation('PROTECTED_FIELD', '仅显式 S06 排版压缩可修改版式', { opId }))
        continue
      }
      if (!isPlainObject(op.afterValue)) { violations.push(violation('INVALID_REQUEST', '版式操作缺少 afterValue', { opId })); continue }
      const beforeVal = isPlainObject(op.beforeValue) ? normalizeLayout(op.beforeValue) : base.layout
      if (JSON.stringify(beforeVal) !== JSON.stringify(base.layout)) { violations.push(violation('PATCH_BASE_MISMATCH', '版式补丁基于旧内容', { opId })); continue }
      if (scopeResolved && scopeResolved.kind !== 'resume' && !(patchObj.skillId === 'S06' && scopeResolved.kind === 'section')) {
        violations.push(violation('OUT_OF_SCOPE', '版式修改超出当前范围', { opId }))
        continue
      }
      plans.push({ type: 'layout', op, opId, afterLayout: normalizeLayout(op.afterValue) })
      continue
    }
    // 技能
    if (target.kind === 'skills' || (target.kind === 'field' && target.targetId === 'skills')) {
      if (op.op !== 'move' && op.op !== 'replace') { violations.push(violation('INVALID_REQUEST', '技能操作仅支持 move/replace', { opId })); continue }
      const beforeValue = parseArrayValue(op, 'beforeValue')
      const afterValue = parseArrayValue(op, 'afterValue')
      if (!Array.isArray(afterValue)) { violations.push(violation('INVALID_REQUEST', '技能操作缺少 afterValue', { opId })); continue }
      if (beforeValue && JSON.stringify(beforeValue) !== JSON.stringify(base.skills)) { violations.push(violation('PATCH_BASE_MISMATCH', '技能补丁基于旧内容', { opId })); continue }
      const baseLower = new Set(base.skills.map((s) => s.toLowerCase()))
      const newSkills = afterValue.filter((s) => typeof s !== 'string' || !baseLower.has(s.toLowerCase()))
      if (newSkills.length) { violations.push(violation('FACT_VIOLATION', `技能只能是原有技能子集：${newSkills.join('、')}`, { opId })); continue }
      if (op.op === 'move') {
        const sameSet = base.skills.length === afterValue.length && base.skills.every((s) => afterValue.includes(s))
        if (!sameSet) { violations.push(violation('FACT_VIOLATION', 'move 仅允许重排原有技能', { opId })); continue }
      }
      if (!targetInScope(scopeResolved, { kind: 'field', targetId: 'skills', sectionId: 'skills', field: 'skills' }, base)) {
        violations.push(violation('OUT_OF_SCOPE', '技能顺序修改超出当前范围', { opId }))
        continue
      }
      const lockRes = recordLockedOrViolation(isLocked({ kind: 'field', targetId: 'skills', sectionId: 'skills', field: 'skills' }, locks, { content: base }), opId, null)
      if (lockRes === 'skip') continue
      if (lockRes === 'violation') continue
      plans.push({ type: 'skills', op, opId, afterSkills: afterValue.map((s) => String(s).trim()).filter(Boolean) })
      continue
    }
    // 条目顺序 move
    if (op.op === 'move' && target.kind === 'resume' && target.field === 'items') {
      const beforeValue = parseArrayValue(op, 'beforeValue')
      const afterValue = parseArrayValue(op, 'afterValue')
      if (!Array.isArray(afterValue)) { violations.push(violation('INVALID_REQUEST', '条目顺序操作缺少 afterValue', { opId })); continue }
      const currentIds = base.items.map((it) => it.id)
      if (beforeValue && JSON.stringify(beforeValue) !== JSON.stringify(currentIds)) { violations.push(violation('PATCH_BASE_MISMATCH', '条目顺序补丁基于旧内容', { opId })); continue }
      const sameSet = currentIds.length === afterValue.length && currentIds.every((id) => afterValue.includes(id))
      if (!sameSet) { violations.push(violation('FACT_VIOLATION', '条目顺序 move 仅允许重排原有条目', { opId })); continue }
      if (scopeResolved && scopeResolved.kind !== 'resume') { violations.push(violation('OUT_OF_SCOPE', '条目顺序修改超出当前范围', { opId })); continue }
      let lockHit = { locked: false, locks: [] }
      for (const itemId of currentIds) {
        const one = isLocked({ kind: 'item', itemId }, locks, { content: base })
        if (one.locked) { lockHit = { locked: true, locks: [...lockHit.locks, ...one.locks] }; break }
      }
      if (lockHit.locked) {
        const res = recordLockedOrViolation(lockHit, opId, null)
        if (res !== 'ok') continue
      }
      plans.push({ type: 'items-move', op, opId, afterIds: afterValue })
      continue
    }
    // 范围文本
    if (target.kind === 'range') {
      if (op.op === 'insert') { violations.push(violation('INVALID_REQUEST', '范围目标不支持 insert，请使用行级 insert', { opId })); continue }
      const segs = Array.isArray(target.segments) ? target.segments : []
      if (segs.length !== 1) { violations.push(violation('INVALID_REQUEST', '范围补丁操作需单段选区', { opId })); continue }
      const r = resolveAnchor(base, { kind: 'range', segments: [segs[0]] }, { checkLocks: false })
      if (!r.ok) { violations.push(violation(r.error.code, r.error.message, { ...(r.error.details || {}), opId })); continue }
      const resolvedSeg = r.resolved.segments[0]
      const desc = getTargetDescriptor(base, resolvedSeg.targetId)
      if (!desc) { violations.push(violation('ANCHOR_NOT_FOUND', `找不到目标：${resolvedSeg.targetId}`, { opId })); continue }
      if (desc.protected || !desc.editable) { violations.push(violation('PROTECTED_FIELD', '目标属于结构保护字段', { opId })); continue }
      const start = resolvedSeg.start
      const end = resolvedSeg.end
      const plainSlice = desc.plain.slice(start, end)
      const rawSlice = rawSliceForPlainSpan(desc.parsed, start, end)
      if (op.op === 'replace') {
        if (typeof op.before !== 'string') { violations.push(violation('INVALID_REQUEST', '范围替换缺少 before', { opId })); continue }
        if (op.before !== rawSlice && op.before !== plainSlice) { violations.push(violation('PATCH_BASE_MISMATCH', '范围补丁 before 与当前内容不一致', { opId })); continue }
      } else if (typeof op.before === 'string' && op.before !== rawSlice && op.before !== plainSlice) {
        violations.push(violation('PATCH_BASE_MISMATCH', '范围补丁 before 与当前内容不一致', { opId }))
        continue
      }
      if (op.beforePlain !== undefined && op.beforePlain !== null && op.beforePlain !== plainSlice) {
        violations.push(violation('PATCH_BASE_MISMATCH', '范围补丁 beforePlain 与当前内容不一致', { opId }))
        continue
      }
      const afterRaw = op.op === 'delete' ? '' : (typeof op.after === 'string' ? op.after : null)
      if (op.op === 'replace' && afterRaw === null) { violations.push(violation('INVALID_REQUEST', '范围替换缺少 after', { opId })); continue }
      if (/[\r\n]/.test(afterRaw || '')) { violations.push(violation('FORMAT_LOST', '范围替换不得包含换行', { opId })); continue }
      const afterPlain = op.afterPlain !== undefined && op.afterPlain !== null ? op.afterPlain : plainFromFormatting(afterRaw || '')
      if (op.afterPlain !== undefined && op.afterPlain !== null && op.afterPlain !== plainFromFormatting(afterRaw || '')) {
        violations.push(violation('INVALID_REQUEST', 'afterPlain 与 after 纯文本不一致', { opId }))
        continue
      }
      const replaced = replacePlainSpanInRaw(desc.raw, start, end, afterRaw || '')
      if (!replaced.ok) { violations.push(violation('ANCHOR_INVALID', '范围替换失败', { opId })); continue }
      const anchor = {
        kind: 'range',
        segments: [{
          targetId: desc.targetId,
          itemId: desc.itemId ?? null,
          sectionId: desc.sectionId,
          customSectionId: desc.customSectionId ?? null,
          field: desc.field,
          lineIndex: desc.lineIndex,
          start,
          end,
          quote: plainSlice,
          prefix: resolvedSeg.prefix,
          suffix: resolvedSeg.suffix,
          occurrence: resolvedSeg.occurrence
        }],
        quote: plainSlice
      }
      if (!targetInScope(scopeResolved, { kind: 'range', segment: anchor.segments[0], targetId: desc.targetId, itemId: desc.itemId, sectionId: desc.sectionId, field: desc.field }, base)) {
        violations.push(violation('OUT_OF_SCOPE', '范围修改超出当前范围', { opId }))
        continue
      }
      const lockRes = recordLockedOrViolation(isLocked(anchor, locks, { content: base }), opId, anchor)
      if (lockRes !== 'ok') continue
      const roleA = collectFormatRolesText(desc.raw)
      const roleB = collectFormatRolesText(replaced.raw)
      if (!rolesEqual(roleA, roleB)) { violations.push(violation('FORMAT_LOST', '范围替换导致格式角色数量变化', { opId })); continue }
      plans.push({ type: 'range', op, opId, targetId: desc.targetId, start, end, afterRaw: afterRaw || '', afterPlain, newRaw: replaced.raw, anchor })
      continue
    }
    // 结构化行数组（bullets/lines 整数组替换）
    if (target.kind === 'field' && /^(?:item:[^:]+:bullets|customsec:[^:]+:line|customsec:[^:]+:item:[^:]+:bullets)$/.test(str(target.targetId))) {
      const targetId = target.targetId
      if (!Array.isArray(op.afterValue)) { violations.push(violation('INVALID_REQUEST', '结构化行操作缺少 afterValue', { opId })); continue }
      let container = null
      let prefix = ''
      let sectionId = ''
      let itemId = null
      let customSectionId = null
      let itemMatch = targetId.match(/^item:([^:]+):bullets$/)
      if (itemMatch) {
        const found = findItemById(base, itemMatch[1])
        if (!found) { violations.push(violation('ANCHOR_NOT_FOUND', `找不到条目：${itemMatch[1]}`, { opId })); continue }
        container = found.item.bullets
        prefix = `item:${itemMatch[1]}:bullets`
        sectionId = found.sectionId
        itemId = itemMatch[1]
        customSectionId = found.customSectionId
      } else {
        itemMatch = targetId.match(/^customsec:([^:]+):item:([^:]+):bullets$/)
        if (itemMatch) {
          const sec = findCustomSection(base, itemMatch[1])
          const item = sec && sec.items.find((it) => it.id === itemMatch[2])
          if (!item) { violations.push(violation('ANCHOR_NOT_FOUND', `找不到自定义章节条目：${itemMatch[2]}`, { opId })); continue }
          container = item.bullets
          prefix = targetId
          sectionId = `custom:${itemMatch[1]}`
          itemId = itemMatch[2]
          customSectionId = itemMatch[1]
        } else {
          const lineMatch = targetId.match(/^customsec:([^:]+):line$/)
          const sec = lineMatch && findCustomSection(base, lineMatch[1])
          if (!sec) { violations.push(violation('ANCHOR_NOT_FOUND', `找不到自定义章节：${targetId}`, { opId })); continue }
          container = sec.lines
          prefix = `customsec:${lineMatch[1]}:line`
          sectionId = `custom:${lineMatch[1]}`
          customSectionId = lineMatch[1]
        }
      }
      const beforeValue = parseArrayValue(op, 'beforeValue')
      if (beforeValue && JSON.stringify(beforeValue) !== JSON.stringify(container)) { violations.push(violation('PATCH_BASE_MISMATCH', '结构化行补丁基于旧内容', { opId })); continue }
      const afterValue = op.afterValue.map((v) => str(v))
      if (afterValue.some((v) => /[\r\n]/.test(v))) { violations.push(violation('FORMAT_LOST', '行内容不得包含换行', { opId })); continue }
      if (scopeResolved && scopeResolved.kind === 'range') { violations.push(violation('OUT_OF_SCOPE', '结构化行修改超出选区范围', { opId })); continue }
      if (scopeResolved && !targetInScope(scopeResolved, { kind: 'field', targetId, itemId, sectionId, customSectionId, field: 'bullets' }, base)) {
        violations.push(violation('OUT_OF_SCOPE', '结构化行修改超出当前范围', { opId }))
        continue
      }
      const maxLen = Math.max(container.length, afterValue.length)
      const matchedLocks = []
      for (let k = 0; k < maxLen; k += 1) {
        if (container[k] === afterValue[k]) continue
        const lineAnchor = { kind: 'field', targetId: `${prefix}:${k}`, itemId, sectionId, customSectionId, field: prefix.endsWith(':line') ? 'lines' : 'bullets', lineIndex: k }
        const one = isLocked(lineAnchor, locks, { content: base })
        if (one.locked) {
          for (const l of one.locks) if (!matchedLocks.some((m) => m.id === l.id)) matchedLocks.push(l)
        }
      }
      if (matchedLocks.length) {
        const res = recordLockedOrViolation({ locked: true, locks: matchedLocks }, opId, null)
        if (res !== 'ok') continue
      }
      const roleTotal = (arr) => arr.reduce((acc, raw) => { const c = collectFormatRolesText(raw); for (const k of Object.keys(acc)) acc[k] += c[k]; return acc }, { h: 0, bu: 0, b: 0, u: 0, legacy: 0 })
      if (!rolesEqual(roleTotal(container), roleTotal(afterValue))) { violations.push(violation('FORMAT_LOST', '结构化行修改导致格式角色数量变化', { opId })); continue }
      plans.push({ type: 'structured-lines', op, opId, targetId, containerRef: prefix, beforeValue: deepClone(container), afterValue })
      continue
    }
    // 字段/行文本
    if (target.kind === 'field') {
      const targetId = str(target.targetId)
      const desc = getTargetDescriptor(base, targetId)
      if (!desc) { violations.push(violation('ANCHOR_NOT_FOUND', `找不到字段目标：${targetId}`, { opId })); continue }
      if (desc.kind === 'skills' || desc.structured) { violations.push(violation('INVALID_REQUEST', '技能目标请使用结构化操作', { opId })); continue }
      if (desc.protected || !desc.editable) { violations.push(violation('PROTECTED_FIELD', `目标属于结构保护字段：${targetId}`, { opId })); continue }
      if (op.op === 'move') { violations.push(violation('INVALID_REQUEST', '文本目标不支持 move', { opId })); continue }
      let afterRaw = null
      if (op.op === 'delete') afterRaw = ''
      else if (typeof op.after === 'string') afterRaw = op.after
      else { violations.push(violation('INVALID_REQUEST', `${op.op} 操作缺少 after`, { opId })); continue }
      if (desc.isLineTarget && /[\r\n]/.test(afterRaw)) { violations.push(violation('FORMAT_LOST', '行级替换不得包含换行', { opId })); continue }
      if (op.op !== 'insert') {
        if (typeof op.before === 'string' && op.before !== desc.raw) { violations.push(violation('PATCH_BASE_MISMATCH', '行/字段补丁 before 与当前内容不一致', { opId })); continue }
        if (op.op === 'replace' && typeof op.before !== 'string') { violations.push(violation('INVALID_REQUEST', 'replace 操作缺少 before', { opId })); continue }
      }
      const anchor = makeFieldAnchorFromDesc(desc)
      if (!targetInScope(scopeResolved, { kind: 'field', targetId, itemId: desc.itemId, sectionId: desc.sectionId, customSectionId: desc.customSectionId, field: desc.field }, base)) {
        violations.push(violation('OUT_OF_SCOPE', `修改超出当前范围：${targetId}`, { opId }))
        continue
      }
      const lockRes = recordLockedOrViolation(isLocked(anchor, locks, { content: base }), opId, anchor)
      if (lockRes !== 'ok') continue
      if (op.op !== 'insert' && !desc.isLineTarget) {
        if (desc.kind === 'basic-field' && desc.field === 'summary') {
          const fv = formatRoleViolationForLine(desc.raw, afterRaw)
          if (fv) { violations.push({ ...fv, details: { ...(fv.details || {}), opId } }); continue }
        }
      }
      if (desc.isLineTarget && op.op === 'replace') {
        const fv = formatRoleViolationForLine(desc.raw, afterRaw)
        if (fv) { violations.push({ ...fv, details: { ...(fv.details || {}), opId } }); continue }
      }
      plans.push({ type: op.op === 'insert' ? 'line-insert' : (desc.isLineTarget && op.op === 'delete' ? 'line-delete' : 'field-replace'), op, opId, targetId, desc, afterRaw, anchor })
      continue
    }
    violations.push(violation('INVALID_REQUEST', `不支持的补丁目标类型：${str(target.kind)}`, { opId }))
  }
  if (violations.length) return failResult()
  // 模拟应用
  const next = deepClone(base)
  const appliedPlans = []
  const lineGroups = new Map()
  for (const plan of plans) {
    if (['range', 'field-replace', 'line-delete', 'line-insert'].includes(plan.type)) {
      const tid = plan.targetId || plan.targetId === '' ? plan.targetId : (plan.type === 'range' ? plan.targetId : '')
      const key = plan.type === 'range' ? plan.targetId : plan.targetId
      if (!lineGroups.has(key)) lineGroups.set(key, [])
      lineGroups.get(key).push(plan)
      void tid
    }
  }
  let simError = null
  for (const [targetId, group] of lineGroups) {
    const whole = group.filter((p) => p.type !== 'range')
    const ranges = group.filter((p) => p.type === 'range')
    if (whole.length > 1 || (whole.length && ranges.length)) { simError = violation('INVALID_REQUEST', `同一目标存在冲突的多个补丁操作：${targetId}`); break }
    if (whole.length === 1) {
      const p = whole[0]
      if (p.type === 'field-replace') setTargetRaw(next, targetId, p.afterRaw)
      else if (p.type === 'line-delete') { if (!deleteTargetLine(next, targetId)) { simError = violation('ANCHOR_NOT_FOUND', `无法删除行：${targetId}`); break } }
      else if (p.type === 'line-insert') { if (!insertTargetLineAfter(next, targetId, p.afterRaw)) { simError = violation('ANCHOR_NOT_FOUND', `无法插入行：${targetId}`); break } }
      appliedPlans.push(p)
      continue
    }
    const sorted = [...ranges].sort((a, b) => a.start - b.start)
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i].start < sorted[i - 1].end) { simError = violation('INVALID_REQUEST', `补丁范围重叠：${targetId}`); break }
    }
    if (simError) break
    for (let i = sorted.length - 1; i >= 0; i -= 1) {
      const p = sorted[i]
      const desc = getTargetDescriptor(next, targetId)
      if (!desc) { simError = violation('ANCHOR_NOT_FOUND', `找不到目标：${targetId}`); break }
      const replaced = replacePlainSpanInRaw(desc.raw, p.start, p.end, p.afterRaw)
      if (!replaced.ok) { simError = violation('INVALID_REQUEST', `范围替换失败：${targetId}`); break }
      setTargetRaw(next, targetId, replaced.raw)
      appliedPlans.push(p)
    }
    if (simError) break
  }
  if (!simError) {
    for (const plan of plans) {
      if (plan.type === 'layout') {
        next.layout = normalizeLayout(plan.afterLayout)
        appliedPlans.push(plan)
      } else if (plan.type === 'skills') {
        next.skills = plan.afterSkills
        appliedPlans.push(plan)
      } else if (plan.type === 'items-move') {
        const byId = new Map(next.items.map((it) => [it.id, it]))
        next.items = plan.afterIds.map((id) => byId.get(id)).filter(Boolean)
        appliedPlans.push(plan)
      } else if (plan.type === 'structured-lines') {
        let container = null
        const targetId = plan.targetId
        let itemMatch = targetId.match(/^item:([^:]+):bullets$/)
        if (itemMatch) {
          const found = findItemById(next, itemMatch[1])
          container = found && found.item.bullets
        } else {
          itemMatch = targetId.match(/^customsec:([^:]+):item:([^:]+):bullets$/)
          if (itemMatch) {
            const sec = findCustomSection(next, itemMatch[1])
            const item = sec && sec.items.find((it) => it.id === itemMatch[2])
            container = item && item.bullets
          } else {
            const lineMatch = targetId.match(/^customsec:([^:]+):line$/)
            const sec = lineMatch && findCustomSection(next, lineMatch[1])
            container = sec && sec.lines
          }
        }
        if (!container || JSON.stringify(container) !== JSON.stringify(plan.beforeValue)) {
          simError = violation('PATCH_BASE_MISMATCH', '结构化行容器已被其他操作修改，操作冲突')
          break
        }
        container.splice(0, container.length, ...plan.afterValue)
        appliedPlans.push(plan)
      }
    }
  }
  if (simError) {
    violations.push(simError)
    return failResult()
  }
  const nextNorm = normalizeContentForDraft(next)
  // 格式与事实约束
  if (options.format !== false) {
    if (typeof options.format === 'function') {
      mergeCustomViolations(violations, options.format(base, nextNorm, patchObj), 'FORMAT_LOST', '格式校验失败')
    } else if (isPlainObject(options.format) && typeof options.format.check === 'function') {
      mergeCustomViolations(violations, options.format.check(base, nextNorm, patchObj), 'FORMAT_LOST', '格式校验失败')
    } else {
      violations.push(...checkFormatViolations(base, nextNorm))
    }
  }
  if (options.facts !== false) {
    if (typeof options.facts === 'function') {
      mergeCustomViolations(violations, options.facts(base, nextNorm, patchObj), 'FACT_VIOLATION', '事实校验失败')
    } else if (isPlainObject(options.facts) && typeof options.facts.check === 'function') {
      mergeCustomViolations(violations, options.facts.check(base, nextNorm, patchObj), 'FACT_VIOLATION', '事实校验失败')
    } else {
      violations.push(...checkFactViolations(base, nextNorm, { claims: options.claims || null }))
    }
  }
  if (violations.length) return failResult()
  const diff = diffContent(base, nextNorm, { locks })
  const changed = diff.hasRealChange || contentHash(nextNorm) !== baseHashValue
  if (!changed) {
    return {
      ok: true,
      changed: false,
      content: deepClone(base),
      nextRevision: baseRevision ?? undefined,
      appliedOps: [],
      skippedLocked,
      violations: [],
      diff: diffContent(base, base, { locks })
    }
  }
  const appliedOps = appliedPlans.map((p) => p.opId)
  return {
    ok: true,
    changed: true,
    content: nextNorm,
    nextRevision: baseRevision === null ? undefined : baseRevision + 1,
    appliedOps,
    skippedLocked,
    violations: [],
    diff
  }
}

export function validatePatch(baseContent, patch, options = {}) {
  const result = executePatch(baseContent, patch, options)
  return { ok: result.ok, violations: result.violations, skippedLocked: result.skippedLocked }
}

export function applyPatch(baseContent, patch, options = {}) {
  const result = executePatch(baseContent, patch, { ...options, claims: options.claims || null })
  return {
    ok: result.ok,
    changed: result.changed,
    content: result.content,
    nextRevision: result.nextRevision,
    appliedOps: result.appliedOps,
    skippedLocked: result.skippedLocked,
    violations: result.violations,
    diff: result.diff
  }
}

// ---------- 会话、撤销重做、存储恢复 ----------

function cloneSession(session) {
  return deepClone(session)
}

function normalizeLocksForSession(locks) {
  if (!Array.isArray(locks)) return []
  return locks.filter((l) => isPlainObject(l)).map((l) => deepClone(l))
}

export function createSession(contentOrOptions, maybeOptions = {}) {
  let options
  let content
  const looksLikeOptions = isPlainObject(contentOrOptions) && (
    Object.prototype.hasOwnProperty.call(contentOrOptions, 'content')
    || Object.prototype.hasOwnProperty.call(contentOrOptions, 'resumeId')
    || Object.prototype.hasOwnProperty.call(contentOrOptions, 'jobId')
    || Object.prototype.hasOwnProperty.call(contentOrOptions, 'isProfileDraft')
  )
  if (looksLikeOptions) {
    options = contentOrOptions
    content = options.content
  } else {
    content = contentOrOptions
    options = maybeOptions || {}
  }
  const normalized = normalizeContentForDraft(content || {})
  const resumeId = options.resumeId ?? null
  const baseRevision = options.baseRevision !== undefined ? options.baseRevision : (resumeId ? 1 : null)
  const now = options.now || nowIso()
  return {
    sessionId: options.sessionId || createId('sess'),
    resumeId,
    jobId: options.jobId ?? null,
    isProfileDraft: options.isProfileDraft !== undefined ? Boolean(options.isProfileDraft) : !resumeId,
    baseRevision,
    baseHash: options.baseHash || contentHash(normalized),
    originalContent: deepClone(normalized),
    content: deepClone(normalized),
    revision: options.revision ?? 1,
    undoStack: Array.isArray(options.undoStack) ? deepClone(options.undoStack) : [],
    redoStack: Array.isArray(options.redoStack) ? deepClone(options.redoStack) : [],
    locks: normalizeLocksForSession(options.locks),
    lastRunsByScope: isPlainObject(options.lastRunsByScope) ? deepClone(options.lastRunsByScope) : {},
    dirty: Boolean(options.dirty),
    savedAt: options.savedAt ?? null,
    updatedAt: options.updatedAt || now,
    sessionEpoch: options.sessionEpoch ?? 0
  }
}

export function checkSessionContext(session, expected = {}, options = {}) {
  const mismatches = []
  if (!isPlainObject(session)) return { ok: false, mismatches: ['session'], reason: 'session 无效' }
  const exp = isPlainObject(expected) ? expected : {}
  const norm = (v) => (v === undefined ? null : v)
  if (exp.sessionId !== undefined && exp.sessionId !== null && session.sessionId !== exp.sessionId) mismatches.push('sessionId')
  if (exp.resumeId !== undefined && norm(session.resumeId) !== norm(exp.resumeId)) mismatches.push('resumeId')
  if (exp.jobId !== undefined && norm(session.jobId) !== norm(exp.jobId)) mismatches.push('jobId')
  if (exp.baseRevision !== undefined && exp.baseRevision !== null) {
    if (session.baseRevision === null || session.baseRevision === undefined || Number(session.baseRevision) !== Number(exp.baseRevision)) mismatches.push('baseRevision')
  }
  if (exp.baseHash !== undefined && exp.baseHash !== null) {
    if (exp.baseHash !== contentHash(session.content)) mismatches.push('baseHash')
  }
  if (exp.sessionRevision !== undefined && exp.sessionRevision !== null && Number(session.revision) !== Number(exp.sessionRevision)) mismatches.push('sessionRevision')
  if (exp.revision !== undefined && exp.revision !== null && Number(session.revision) !== Number(exp.revision)) mismatches.push('revision')
  const epoch = exp.sessionEpoch !== undefined ? exp.sessionEpoch : exp.epoch
  if (epoch !== undefined && epoch !== null && Number(session.sessionEpoch ?? 0) !== Number(epoch)) mismatches.push('sessionEpoch')
  if (exp.requestId !== undefined && exp.requestId !== null) {
    const active = options.activeRequestId !== undefined ? options.activeRequestId : options.currentRequestId
    if (active !== undefined && active !== null && active !== exp.requestId) mismatches.push('requestId')
  }
  return { ok: mismatches.length === 0, mismatches, reason: mismatches.length ? `上下文不匹配：${mismatches.join(', ')}` : '' }
}

export function isSessionCompatible(session, expected = {}, options = {}) {
  return checkSessionContext(session, expected, options).ok
}

function extractExpectedContext(options = {}) {
  const exp = isPlainObject(options.expected) ? options.expected : (isPlainObject(options.context) ? options.context : {})
  const keys = ['sessionId', 'resumeId', 'jobId', 'baseRevision', 'baseHash', 'sessionRevision', 'revision', 'sessionEpoch', 'epoch', 'requestId']
  const out = {}
  for (const key of keys) if (options[key] !== undefined) out[key] = options[key]
  for (const key of keys) if (exp[key] !== undefined) out[key] = exp[key]
  return out
}

function derivePatchLabel(patch, options = {}) {
  if (options.label) return options.label
  if (patch && patch.label) return patch.label
  if (patch && patch.summary) return patch.summary
  if (patch && patch.skillId) return `${patch.skillId} 修改`
  return 'AI 修改'
}

function discardResult(session, code, message, details) {
  const unchanged = cloneSession(session)
  return {
    ok: false,
    changed: false,
    discarded: true,
    stale: true,
    error: { code, message, ...(details ? { details } : {}) },
    violations: [{ code, message, ...(details ? { details } : {}) }],
    skippedLocked: [],
    appliedOps: [],
    diff: diffContent(session.originalContent, session.content, { locks: session.locks }),
    nextRevision: session.revision,
    ...unchanged,
    session: unchanged
  }
}

export function rebaseLocks(baseContent, nextContent, locks) {
  const base = normalizeContentForDraft(baseContent)
  const next = normalizeContentForDraft(nextContent)
  const list = Array.isArray(locks) ? locks : []
  return list.map((lock) => {
    if (!isPlainObject(lock)) return lock
    if (lock.kind === 'range' && lock.anchor && Array.isArray(lock.anchor.segments)) {
      const newSegs = []
      let failed = false
      for (const seg of lock.anchor.segments) {
        const oldRes = resolveAnchor(base, { kind: 'range', segments: [seg] }, { checkLocks: false })
        if (!oldRes.ok) {
          const direct = resolveAnchor(next, { kind: 'range', segments: [seg] }, { checkLocks: false })
          if (direct.ok) {
            const ns = direct.resolved.segments[0]
            newSegs.push({ targetId: ns.targetId, itemId: ns.itemId, sectionId: ns.sectionId, customSectionId: ns.customSectionId ?? null, field: ns.field, lineIndex: ns.lineIndex, start: ns.start, end: ns.end, quote: ns.quote, prefix: ns.prefix, suffix: ns.suffix, occurrence: ns.occurrence })
            continue
          }
          failed = true
          break
        }
        const oldSeg = oldRes.resolved.segments[0]
        const nextRes = resolveAnchor(next, {
          kind: 'range',
          segments: [{
            targetId: oldSeg.targetId,
            itemId: oldSeg.itemId,
            sectionId: oldSeg.sectionId,
            field: oldSeg.field,
            lineIndex: oldSeg.lineIndex,
            start: oldSeg.start,
            end: oldSeg.end,
            quote: oldSeg.quote,
            prefix: oldSeg.prefix,
            suffix: oldSeg.suffix,
            occurrence: oldSeg.occurrence
          }]
        }, { checkLocks: false })
        if (!nextRes.ok) { failed = true; break }
        const ns = nextRes.resolved.segments[0]
        newSegs.push({ targetId: ns.targetId, itemId: ns.itemId, sectionId: ns.sectionId, customSectionId: ns.customSectionId ?? null, field: ns.field, lineIndex: ns.lineIndex, start: ns.start, end: ns.end, quote: ns.quote, prefix: ns.prefix, suffix: ns.suffix, occurrence: ns.occurrence })
      }
      if (!failed && newSegs.length === lock.anchor.segments.length) {
        return { ...deepClone(lock), anchor: { ...deepClone(lock.anchor), kind: 'range', segments: newSegs } }
      }
      const firstSeg = lock.anchor.segments[0]
      const desc = firstSeg ? getTargetDescriptor(next, firstSeg.targetId) : null
      if (desc) {
        return {
          ...deepClone(lock),
          kind: 'field',
          anchor: {
            kind: 'field',
            targetId: firstSeg.targetId,
            itemId: desc.itemId ?? null,
            sectionId: desc.sectionId,
            customSectionId: desc.customSectionId ?? null,
            field: desc.field,
            lineIndex: desc.lineIndex
          }
        }
      }
      return deepClone(lock)
    }
    return deepClone(lock)
  })
}

function mapLockThroughEdit(lock, targetId, editStart, editEnd, newEnd, nextDesc) {
  if (!isPlainObject(lock) || lock.kind !== 'range' || !lock.anchor || !Array.isArray(lock.anchor.segments)) return null
  const seg = lock.anchor.segments[0]
  if (!seg || seg.targetId !== targetId) return null
  const s = Number(seg.start)
  const e = Number(seg.end)
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null
  if (!(s < editEnd && editStart < e)) return null
  const delta = newEnd - editEnd
  const oldStartNew = s <= editStart ? s : (s >= editEnd ? s + delta : editStart)
  const oldEndNew = e <= editStart ? e : (e >= editEnd ? e + delta : newEnd)
  const newStart = Math.min(oldStartNew, editStart)
  const newEndPos = Math.max(oldEndNew, newEnd)
  if (!nextDesc || newStart < 0 || newEndPos > nextDesc.plain.length || newStart >= newEndPos) return null
  const quote = nextDesc.plain.slice(newStart, newEndPos)
  return {
    ...deepClone(lock),
    anchor: {
      kind: 'range',
      segments: [{
        targetId,
        itemId: nextDesc.itemId ?? seg.itemId ?? null,
        sectionId: nextDesc.sectionId,
        customSectionId: nextDesc.customSectionId ?? null,
        field: nextDesc.field,
        lineIndex: nextDesc.lineIndex,
        start: newStart,
        end: newEndPos,
        quote,
        prefix: nextDesc.plain.slice(Math.max(0, newStart - CONTEXT_PADDING), newStart),
        suffix: nextDesc.plain.slice(newEndPos, Math.min(nextDesc.plain.length, newEndPos + CONTEXT_PADDING)),
        occurrence: occurrenceAt(nextDesc.plain, newStart, quote)
      }],
      quote
    }
  }
}

export function applySessionPatch(session, patch, options = {}) {
  const expected = extractExpectedContext(options)
  const ctx = checkSessionContext(session, expected, options)
  if (!ctx.ok) return discardResult(session, 'STALE_SESSION', '结果已过期，已丢弃', { mismatches: ctx.mismatches })
  const curHash = contentHash(session.content)
  if (patch && typeof patch.baseHash === 'string' && patch.baseHash !== curHash) {
    return discardResult(session, 'PATCH_BASE_MISMATCH', '补丁基于旧草稿内容，已丢弃', { currentHash: curHash })
  }
  if (patch && patch.baseRevision !== null && patch.baseRevision !== undefined && session.baseRevision !== null && session.baseRevision !== undefined && Number(patch.baseRevision) !== Number(session.baseRevision)) {
    return discardResult(session, 'STALE_REVISION', '简历版本已变化，补丁已丢弃', { sessionBaseRevision: session.baseRevision, patchBaseRevision: patch.baseRevision })
  }
  const result = applyPatch(session.content, patch, {
    locks: session.locks || [],
    filterLocked: options.filterLocked,
    scope: options.scope,
    facts: options.facts,
    format: options.format,
    claims: options.claims || session.confirmedClaims || null
  })
  if (!result.ok) {
    const first = result.violations[0] || { code: 'PATCH_REJECTED', message: '补丁校验失败' }
    const unchanged = cloneSession(session)
    return {
      ok: false,
      changed: false,
      discarded: false,
      stale: false,
      error: { code: first.code || 'PATCH_REJECTED', message: first.message || '补丁校验失败', ...(first.details ? { details: first.details } : {}) },
      violations: result.violations,
      skippedLocked: result.skippedLocked,
      appliedOps: [],
      diff: result.diff,
      nextRevision: session.revision,
      ...unchanged,
      session: unchanged
    }
  }
  if (!result.changed) {
    const unchanged = cloneSession(session)
    return {
      ok: true,
      changed: false,
      appliedOps: [],
      skippedLocked: result.skippedLocked,
      violations: [],
      diff: result.diff,
      nextRevision: session.revision,
      ...unchanged,
      session: unchanged
    }
  }
  const now = options.now || nowIso()
  const oldLocks = deepClone(session.locks || [])
  const undoEntry = {
    rev: session.revision,
    content: deepClone(session.content),
    locks: oldLocks,
    label: derivePatchLabel(patch, options),
    at: now
  }
  const undoStack = [...(session.undoStack || []), undoEntry].slice(-MAX_UNDO)
  const rebased = rebaseLocks(session.content, result.content, oldLocks)
  const runScope = (patch && patch.scope) || options.scope || { kind: 'resume' }
  const runKey = options.scopeKey || scopeKey(runScope)
  const newSession = {
    ...cloneSession(session),
    content: result.content,
    revision: (session.revision || 0) + 1,
    undoStack,
    redoStack: [],
    locks: rebased,
    dirty: contentHash(result.content) !== contentHash(session.originalContent),
    updatedAt: now,
    lastRunsByScope: {
      ...(isPlainObject(session.lastRunsByScope) ? deepClone(session.lastRunsByScope) : {}),
      [runKey]: {
        skillId: (patch && patch.skillId) || options.skillId || null,
        instruction: options.instruction ?? '',
        patchId: (patch && patch.patchId) || null,
        resultHash: contentHash(result.content),
        at: now
      }
    }
  }
  return {
    ok: true,
    changed: true,
    appliedOps: result.appliedOps,
    skippedLocked: result.skippedLocked,
    violations: [],
    diff: result.diff,
    nextRevision: newSession.revision,
    ...newSession,
    session: newSession
  }
}

export function addSessionLock(session, anchorOrLock, options = {}) {
  const now = options.now || nowIso()
  let lock
  if (isPlainObject(anchorOrLock) && anchorOrLock.id && anchorOrLock.kind && anchorOrLock.anchor) {
    lock = deepClone(anchorOrLock)
  } else {
    lock = createManualLock(anchorOrLock, {
      ...options,
      content: session.content,
      locks: session.locks || []
    })
  }
  const oldLocks = deepClone(session.locks || [])
  const newLocks = mergeLocks(oldLocks, lock, { content: session.content })
  if (newLocks.length === oldLocks.length && newLocks.every((l, i) => l.id === oldLocks[i].id)) {
    return cloneSession(session)
  }
  const undoEntry = { rev: session.revision, content: deepClone(session.content), locks: deepClone(oldLocks), label: options.label || '添加锁定', at: now }
  return {
    ...cloneSession(session),
    locks: newLocks,
    revision: (session.revision || 0) + 1,
    undoStack: [...(session.undoStack || []), undoEntry].slice(-MAX_UNDO),
    redoStack: [],
    updatedAt: now
  }
}

export function removeSessionLock(session, target, options = {}) {
  const oldLocks = deepClone(session.locks || [])
  const newLocks = unlock(oldLocks, target, options)
  if (newLocks.length === oldLocks.length) return cloneSession(session)
  const now = options.now || nowIso()
  const undoEntry = { rev: session.revision, content: deepClone(session.content), locks: deepClone(oldLocks), label: options.label || '解除锁定', at: now }
  return {
    ...cloneSession(session),
    locks: newLocks,
    revision: (session.revision || 0) + 1,
    undoStack: [...(session.undoStack || []), undoEntry].slice(-MAX_UNDO),
    redoStack: [],
    updatedAt: now
  }
}

export function applyManualEdit(session, edit = {}, options = {}) {
  const base = normalizeContentForDraft(session.content)
  const nextRaw = deepClone(base)
  let targetId = edit.targetId || null
  let start = edit.start
  let end = edit.end
  let afterRaw = null
  let wholeLine = false
  if (edit.anchor && isPlainObject(edit.anchor)) {
    if (edit.anchor.kind === 'range' && Array.isArray(edit.anchor.segments) && edit.anchor.segments.length === 1) {
      const seg = edit.anchor.segments[0]
      targetId = targetId || seg.targetId
      start = start !== undefined ? start : seg.start
      end = end !== undefined ? end : seg.end
    } else if (edit.anchor.kind === 'field') {
      targetId = targetId || edit.anchor.targetId
    }
  }
  if (edit.newRaw !== undefined) { afterRaw = String(edit.newRaw); wholeLine = true; start = undefined; end = undefined }
  else if (edit.after !== undefined) afterRaw = String(edit.after)
  else if (edit.value !== undefined) afterRaw = String(edit.value)
  else if (edit.raw !== undefined) afterRaw = String(edit.raw)
  if (!targetId || afterRaw === null) return cloneSession(session)
  const desc = getTargetDescriptor(base, targetId)
  if (!desc || desc.structured || desc.kind === 'skills' || desc.kind === 'links') return cloneSession(session)
  let nextContentRaw
  let lockAnchor
  let editStart = null
  let editEnd = null
  let newEnd = null
  let nextDesc = null
  const rangeMode = !wholeLine && Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= desc.plain.length
  if (rangeMode) {
    const replaced = replacePlainSpanInRaw(desc.raw, start, end, afterRaw)
    if (!replaced.ok) return cloneSession(session)
    setTargetRaw(nextRaw, targetId, replaced.raw)
    const afterPlainLen = plainFromFormatting(afterRaw).length
    editStart = start
    editEnd = end
    newEnd = start + afterPlainLen
    nextContentRaw = normalizeContentForDraft(nextRaw)
    nextDesc = getTargetDescriptor(nextContentRaw, targetId)
    if (!nextDesc) return cloneSession(session)
    const quote = nextDesc.plain.slice(editStart, newEnd)
    lockAnchor = {
      kind: 'range',
      segments: [{
        targetId,
        itemId: desc.itemId ?? null,
        sectionId: desc.sectionId,
        customSectionId: desc.customSectionId ?? null,
        field: desc.field,
        lineIndex: desc.lineIndex,
        start: editStart,
        end: newEnd,
        quote,
        prefix: nextDesc.plain.slice(Math.max(0, editStart - CONTEXT_PADDING), editStart),
        suffix: nextDesc.plain.slice(newEnd, Math.min(nextDesc.plain.length, newEnd + CONTEXT_PADDING)),
        occurrence: occurrenceAt(nextDesc.plain, editStart, quote)
      }],
      quote
    }
  } else {
    if (desc.isLineTarget && /[\r\n]/.test(afterRaw)) return cloneSession(session)
    if (desc.kind === 'skills') return cloneSession(session)
    setTargetRaw(nextRaw, targetId, afterRaw)
    nextContentRaw = normalizeContentForDraft(nextRaw)
    nextDesc = getTargetDescriptor(nextContentRaw, targetId)
    lockAnchor = { kind: 'field', targetId, itemId: desc.itemId ?? null, sectionId: desc.sectionId, customSectionId: desc.customSectionId ?? null, field: desc.field, lineIndex: desc.lineIndex }
  }
  if (contentHash(nextContentRaw) === contentHash(base)) return cloneSession(session)
  const now = options.now || nowIso()
  const oldLocks = deepClone(session.locks || [])
  const handledIds = new Set()
  const updatedOld = []
  for (const lock of oldLocks) {
    if (lock.kind === 'range' && lock.anchor && Array.isArray(lock.anchor.segments)) {
      const seg = lock.anchor.segments[0]
      if (seg && seg.targetId === targetId) {
        if (wholeLine) {
          const fieldDesc = nextDesc || desc
          updatedOld.push({
            ...deepClone(lock),
            kind: 'field',
            anchor: { kind: 'field', targetId, itemId: fieldDesc.itemId ?? null, sectionId: fieldDesc.sectionId, customSectionId: fieldDesc.customSectionId ?? null, field: fieldDesc.field, lineIndex: fieldDesc.lineIndex }
          })
          handledIds.add(lock.id)
          continue
        }
        if (rangeMode) {
          const mapped = mapLockThroughEdit(lock, targetId, editStart, editEnd, newEnd, nextDesc)
          if (mapped) {
            updatedOld.push(mapped)
            handledIds.add(lock.id)
            continue
          }
        }
      }
    }
    updatedOld.push(lock)
  }
  const toRebase = updatedOld.filter((l) => !handledIds.has(l.id))
  const rebased = rebaseLocks(base, nextContentRaw, toRebase)
  const kept = updatedOld.filter((l) => handledIds.has(l.id))
  let locks = [...kept, ...rebased]
  const manual = createManualLock(lockAnchor, { origin: 'manual-edit', label: options.label || '手改默认保护', now, content: nextContentRaw, locks })
  locks = mergeLocks(locks, manual, { content: nextContentRaw })
  const undoEntry = { rev: session.revision, content: deepClone(base), locks: deepClone(oldLocks), label: options.label || '手改', at: now }
  return {
    ...cloneSession(session),
    content: nextContentRaw,
    locks,
    revision: (session.revision || 0) + 1,
    undoStack: [...(session.undoStack || []), undoEntry].slice(-MAX_UNDO),
    redoStack: [],
    dirty: contentHash(nextContentRaw) !== contentHash(session.originalContent),
    updatedAt: now
  }
}

export function undo(session, options = {}) {
  if (!isPlainObject(session) || !Array.isArray(session.undoStack) || !session.undoStack.length) return cloneSession(session)
  const entry = session.undoStack[session.undoStack.length - 1]
  const now = options.now || nowIso()
  const current = {
    rev: session.revision,
    content: deepClone(session.content),
    locks: deepClone(session.locks || []),
    label: entry.label || '修改',
    at: now
  }
  const next = cloneSession(session)
  next.content = deepClone(entry.content)
  next.locks = deepClone(entry.locks || [])
  next.revision = (session.revision || 0) + 1
  next.undoStack = session.undoStack.slice(0, -1).map((e) => deepClone(e))
  next.redoStack = [...(session.redoStack || []).map((e) => deepClone(e)), current]
  next.dirty = contentHash(next.content) !== contentHash(session.originalContent)
  next.updatedAt = now
  return next
}

export function redo(session, options = {}) {
  if (!isPlainObject(session) || !Array.isArray(session.redoStack) || !session.redoStack.length) return cloneSession(session)
  const entry = session.redoStack[session.redoStack.length - 1]
  const now = options.now || nowIso()
  const current = {
    rev: session.revision,
    content: deepClone(session.content),
    locks: deepClone(session.locks || []),
    label: entry.label || '修改',
    at: now
  }
  const next = cloneSession(session)
  next.content = deepClone(entry.content)
  next.locks = deepClone(entry.locks || [])
  next.revision = (session.revision || 0) + 1
  next.undoStack = [...(session.undoStack || []).map((e) => deepClone(e)), current].slice(-MAX_UNDO)
  next.redoStack = session.redoStack.slice(0, -1).map((e) => deepClone(e))
  next.dirty = contentHash(next.content) !== contentHash(session.originalContent)
  next.updatedAt = now
  return next
}

export function discard(session, options = {}) {
  const now = options.now || nowIso()
  const original = deepClone(session.originalContent || session.content)
  return {
    ...cloneSession(session),
    content: deepClone(original),
    locks: [],
    undoStack: [],
    redoStack: [],
    lastRunsByScope: {},
    dirty: false,
    revision: (session.revision || 0) + 1,
    updatedAt: now
  }
}

export function saveSession(session, saved, options = {}) {
  const record = saved && saved.resume ? saved.resume : (saved || {})
  const savedId = record.id ?? record.resumeId ?? null
  const savedRev = record.revision
  const savedContent = record.content
  const now = options.now || nowIso()
  const unchanged = cloneSession(session)
  const fail = (code, message, details) => ({ ...unchanged, saveError: { code, message, ...(details ? { details } : {}) } })
  if (savedId && session.resumeId && savedId !== session.resumeId) {
    return fail('SESSION_MISMATCH', '保存响应与当前会话版本不一致，未更新会话基线')
  }
  if (options.expectedRevision !== undefined && options.expectedRevision !== null && session.baseRevision !== null && session.baseRevision !== undefined && Number(options.expectedRevision) !== Number(session.baseRevision)) {
    return fail('STALE_REVISION', '保存请求的 expectedRevision 与当前会话基线不一致')
  }
  if (savedRev !== undefined && savedRev !== null) {
    const expectedBase = options.expectedRevision !== undefined && options.expectedRevision !== null ? Number(options.expectedRevision) : (session.baseRevision !== null && session.baseRevision !== undefined ? Number(session.baseRevision) : null)
    if (expectedBase !== null && savedId && session.resumeId && savedId === session.resumeId && Number(savedRev) <= expectedBase) {
      return fail('STALE_REVISION', `保存响应修订号 ${savedRev} 未推进（当前基线 ${expectedBase}）`)
    }
  }
  let baseContent = normalizeContentForDraft(savedContent !== undefined ? savedContent : session.content)
  if (savedContent !== undefined) {
    const actualHash = contentHash(baseContent)
    if (record.contentHash && record.contentHash !== actualHash) {
      return fail('HASH_MISMATCH', '保存响应内容哈希与 content 不一致，请刷新确认')
    }
    if (actualHash !== contentHash(session.content)) {
      return fail('HASH_MISMATCH', '保存后的服务端内容与会话草稿不一致，请刷新确认')
    }
  }
  const newSession = cloneSession(session)
  newSession.resumeId = savedId || session.resumeId || null
  newSession.jobId = record.jobId !== undefined ? (record.jobId || null) : session.jobId
  newSession.isProfileDraft = !newSession.resumeId
  newSession.baseRevision = savedRev !== undefined && savedRev !== null ? savedRev : session.baseRevision
  newSession.baseHash = contentHash(baseContent)
  newSession.originalContent = deepClone(baseContent)
  newSession.content = deepClone(baseContent)
  newSession.dirty = false
  newSession.savedAt = now
  newSession.updatedAt = now
  newSession.revision = (session.revision || 0) + 1
  delete newSession.saveError
  return newSession
}

function hydrateStoredSession(stored) {
  if (!isPlainObject(stored)) return null
  const content = normalizeContentForDraft(stored.content || stored.originalContent || {})
  const originalContent = normalizeContentForDraft(stored.originalContent || stored.content || {})
  return {
    sessionId: stored.sessionId || createId('sess'),
    resumeId: stored.resumeId ?? null,
    jobId: stored.jobId ?? null,
    isProfileDraft: stored.isProfileDraft !== undefined ? Boolean(stored.isProfileDraft) : !stored.resumeId,
    baseRevision: stored.baseRevision ?? null,
    baseHash: stored.baseHash || contentHash(originalContent),
    originalContent: deepClone(originalContent),
    content: deepClone(content),
    revision: typeof stored.revision === 'number' ? stored.revision : 1,
    undoStack: Array.isArray(stored.undoStack) ? deepClone(stored.undoStack) : [],
    redoStack: Array.isArray(stored.redoStack) ? deepClone(stored.redoStack) : [],
    locks: normalizeLocksForSession(stored.locks),
    lastRunsByScope: isPlainObject(stored.lastRunsByScope) ? deepClone(stored.lastRunsByScope) : {},
    dirty: Boolean(stored.dirty),
    savedAt: stored.savedAt ?? null,
    updatedAt: stored.updatedAt || nowIso(),
    sessionEpoch: stored.sessionEpoch ?? 0
  }
}

export function restoreSession(stored, currentResume, options = {}) {
  let storedObj = stored
  if (typeof stored === 'string') {
    try { storedObj = JSON.parse(stored) } catch { storedObj = null }
  }
  if (!isPlainObject(storedObj) || !storedObj.content) {
    return { status: 'none', session: null, restorable: false, stale: false, reason: 'no_stored_session' }
  }
  const session = hydrateStoredSession(storedObj)
  const current = currentResume && currentResume.resume ? currentResume.resume : (currentResume || {})
  const currentId = current.id ?? current.resumeId ?? null
  const storedId = session.resumeId ?? null
  if ((currentId ?? null) !== (storedId ?? null)) {
    return { status: 'mismatch', session: null, restorable: false, stale: false, reason: 'resume_id_mismatch', canView: false, canDiscard: false, autoApply: false }
  }
  const currentRevision = current.revision ?? null
  const storedBaseRevision = session.baseRevision ?? null
  if ((currentRevision === null) !== (storedBaseRevision === null) || (currentRevision !== null && Number(currentRevision) !== Number(storedBaseRevision))) {
    return { status: 'stale', session, restorable: false, stale: true, reason: 'base_revision_mismatch', canView: true, canDiscard: true, autoApply: false, expectedRevision: currentRevision, storedBaseRevision }
  }
  if (current.content !== undefined || current.contentHash) {
    const currentHash = current.contentHash || contentHash(current.content)
    if (session.baseHash && currentHash !== session.baseHash) {
      return { status: 'stale', session, restorable: false, stale: true, reason: 'base_hash_mismatch', canView: true, canDiscard: true, autoApply: false, expectedHash: currentHash, storedBaseHash: session.baseHash }
    }
  }
  return { status: 'restored', session, restorable: true, stale: false, reason: null, canView: true, canDiscard: true, autoApply: false, needsPrompt: true }
}

export function advanceSessionEpoch(session, options = {}) {
  const next = cloneSession(session)
  next.sessionEpoch = (session.sessionEpoch || 0) + 1
  next.revision = (session.revision || 0) + 1
  next.updatedAt = options.now || nowIso()
  return next
}

// ---------- 兼容旧 DOM data-edit-target ----------

function swapArgsIfNeeded(content, target) {
  if (typeof content === 'string' && isPlainObject(target)) return { content: target, target: content }
  return { content, target }
}

export function legacyTargetToCanonical(content, legacyTarget) {
  const args = swapArgsIfNeeded(content, legacyTarget)
  content = args.content
  legacyTarget = args.target
  if (typeof legacyTarget !== 'string' || !legacyTarget) return null
  const src = normalizeContentForDraft(content || {})
  let m = legacyTarget.match(/^item:(\d+):(.+)$/)
  if (m) {
    const item = src.items[Number(m[1])]
    if (!item) return null
    return `item:${item.id}:${m[2]}`
  }
  m = legacyTarget.match(/^customsec:([^:]+):item:(\d+):(.+)$/)
  if (m) {
    const sec = findCustomSection(src, m[1])
    const item = sec && sec.items[Number(m[2])]
    if (!item) return null
    return `customsec:${sec.id}:item:${item.id}:${m[3]}`
  }
  m = legacyTarget.match(/^custom:(\d+)$/)
  if (m) return `customfield:${m[1]}:value`
  m = legacyTarget.match(/^skillline:(\d+)(?::(?:label|content))?$/)
  if (m) return `skillline:${m[1]}`
  if (/^(summary:\d+|basic\.[a-z]+|skills|customsec:[^:]+:(?:line:\d+|title))$/.test(legacyTarget)) return legacyTarget
  if (/^item:[^:]+:/.test(legacyTarget)) {
    const idMatch = legacyTarget.match(/^item:([^:]+):/)
    if (idMatch && findItemById(src, idMatch[1])) return legacyTarget
    return null
  }
  return null
}

export function canonicalToLegacyTarget(content, canonicalTarget) {
  const args = swapArgsIfNeeded(content, canonicalTarget)
  content = args.content
  canonicalTarget = args.target
  if (typeof canonicalTarget !== 'string' || !canonicalTarget) return null
  const src = normalizeContentForDraft(content || {})
  let m = canonicalTarget.match(/^item:([^:]+):(.+)$/)
  if (m) {
    const idx = src.items.findIndex((it) => it.id === m[1])
    if (idx >= 0) return `item:${idx}:${m[2]}`
    for (const sec of src.customSections) {
      const cidx = sec.items.findIndex((it) => it.id === m[1])
      if (cidx >= 0) return `customsec:${sec.id}:item:${cidx}:${m[2]}`
    }
    return null
  }
  m = canonicalTarget.match(/^customsec:([^:]+):item:([^:]+):(.+)$/)
  if (m) {
    const sec = findCustomSection(src, m[1])
    const idx = sec ? sec.items.findIndex((it) => it.id === m[2]) : -1
    if (sec && idx >= 0) return `customsec:${sec.id}:item:${idx}:${m[3]}`
    return null
  }
  m = canonicalTarget.match(/^customfield:(\d+):(?:label|value)$/)
  if (m) return `custom:${m[1]}`
  m = canonicalTarget.match(/^skillline:(\d+)$/)
  if (m) return `skillline:${m[1]}:label`
  if (/^(summary:\d+|basic\.[a-z]+|skills|customsec:[^:]+:(?:line:\d+|title))$/.test(canonicalTarget)) return canonicalTarget
  return null
}

export const API = {
  resolveAnchor,
  buildPatch,
  validatePatch,
  applyPatch,
  diffContent,
  contentHash,
  stableStringify,
  createSession,
  applySessionPatch,
  undo,
  redo,
  discard,
  saveSession,
  restoreSession,
  isLocked,
  createManualLock,
  unlock,
  legacyTargetToCanonical,
  canonicalToLegacyTarget,
  normalizeContentForDraft,
  normalizeDraftContent,
  plainFromFormatting,
  scopeKey,
  mergeLocks,
  rebaseLocks,
  applyManualEdit,
  addSessionLock,
  removeSessionLock,
  addLock: addSessionLock,
  removeLock: removeSessionLock,
  checkSessionContext,
  isSessionCompatible,
  advanceSessionEpoch,
  checkFactViolations,
  checkFormatViolations
}

export default API

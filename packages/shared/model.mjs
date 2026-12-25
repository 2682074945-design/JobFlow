// JobFlow 共享数据模型与校验（schemaVersion: 2）
import { randomBytes } from 'node:crypto'
import { stableStringify, sha256Hex } from '../../web/lib/content-hash.js'
export { stableStringify }

export const SCHEMA_VERSION = 2

export const STAGES = ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer', 'rejected']

export const STAGE_LABELS = {
  todo: '待投递',
  contacted: '已联系',
  resume_sent: '已发简历',
  interviewing: '面试中',
  offer: '已获 Offer',
  rejected: '未通过'
}

// 岗位级状态：位于「新岗位」与投递阶段（todo 待投递等）之间；不改变投递漏斗口径
export const JOB_STATUSES = ['new', 'greeted']
export const JOB_STATUS_LABELS = {
  new: '新岗位',
  greeted: '已发送打招呼语'
}

export const SECTION_NAMES = ['profile', 'resumes', 'jobs', 'applications', 'interviews', 'reviews', 'greetingTemplates']
export const ARRAY_SECTIONS = ['resumes', 'jobs', 'applications', 'interviews', 'reviews']
export const RESUME_KINDS = ['master', 'tailored', 'optimized']
export const ITEM_TYPES = ['education', 'experience', 'project']
export const BASIC_FIELDS = ['name', 'title', 'email', 'phone', 'location', 'summary', 'photo']

// W0 共享 schema 增量：作品链接、简历修订与历史快照、模板分区
export const LINK_TYPES = Object.freeze(['github', 'demo', 'portfolio', 'custom'])
export const LINK_TYPE_LABELS = Object.freeze({ github: 'GitHub', demo: '在线演示', portfolio: '作品集', custom: '自定义' })
export const LINK_LIMITS = Object.freeze({ maxPerResume: 50, label: 60, url: 2048, projectTitle: 100, itemId: 80 })
export const RESUME_HISTORY_LIMIT = 10

export const PHOTO_MAX_LENGTH = 600000
export const LAYOUT_DEFAULTS = Object.freeze({ fontSize: 9.5, lineHeight: 1.35, marginMm: 10 })
export const LAYOUT_LIMITS = Object.freeze({
  fontSize: Object.freeze({ min: 9, max: 13, step: 0.5 }),
  lineHeight: Object.freeze({ min: 1, max: 1.8, step: 0.01 }),
  marginMm: Object.freeze({ min: 8, max: 25, step: 1 }),
  spacing: Object.freeze({ min: 0.7, max: 1.3, step: 0.05 })
})
export const CUSTOM_FIELD_LIMIT = 40

export const SECTION_IDS = ['summary', 'experience', 'project', 'education', 'skills']
export const DEFAULT_SECTION_ORDER = Object.freeze(['summary', 'experience', 'project', 'education', 'skills'])
export const DEFAULT_SECTION_TITLES = Object.freeze({
  summary: '个人优势',
  experience: '工作经历',
  project: '项目经历',
  education: '教育经历',
  skills: '专业技能'
})
export const CUSTOM_SECTION_KINDS = ['entries', 'lines', 'text']
export const CUSTOM_SECTION_LIMIT = 30
export const CUSTOM_SECTION_ITEM_LIMIT = 100
export const SKILL_LINE_LIMIT = 30

export function createId(prefix = 'id') {
  const p = String(prefix || 'id').replace(/[^a-zA-Z0-9_-]/g, '') || 'id'
  return `${p}_${Date.now().toString(36)}${randomBytes(5).toString('hex')}`
}

export function nowIso() {
  return new Date().toISOString()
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
    const s = entry
    const cleaned = s.replace(/\r\n?/g, '\n').trim().slice(0, maxLength)
    if (!cleaned) continue
    if (seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
    if (out.length >= maxItems) break
  }
  return out
}

const PHOTO_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,/i
const BASE64_BODY_RE = /^[A-Za-z0-9+/]+={0,2}$/

// 证件照仅允许白名单内的 data:image base64；其余字符串一律清洗为空串
export function isValidPhoto(value) {
  if (typeof value !== 'string') return false
  const raw = value.trim()
  if (!raw || raw.length > PHOTO_MAX_LENGTH) return false
  const m = raw.match(PHOTO_DATA_URL_RE)
  if (!m) return false
  const body = raw.slice(m[0].length).replace(/\s+/g, '')
  if (!body || !BASE64_BODY_RE.test(body)) return false
  return true
}

export function normalizePhoto(value) {
  if (!isValidPhoto(value)) return ''
  return value.trim()
}

export function defaultLayout() {
  return { ...LAYOUT_DEFAULTS }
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

export function normalizeLayout(layout) {
  const src = layout && typeof layout === 'object' && !Array.isArray(layout) ? layout : {}
  const out = {
    fontSize: normalizeLayoutValue(src.fontSize, 'fontSize'),
    lineHeight: normalizeLayoutValue(src.lineHeight, 'lineHeight'),
    marginMm: normalizeLayoutValue(src.marginMm, 'marginMm')
  }
  // spacing 为旧版布局的可选扩展：只在输入包含时保留，旧数据布局对象保持 3 字段兼容
  if (src.spacing !== undefined) out.spacing = normalizeLayoutValue(src.spacing, 'spacing')
  return out
}

// ---------- 作品链接（content.links） ----------
function isPlainObjectLoose(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

export function isValidLinkUrl(value) {
  if (typeof value !== 'string') return false
  const raw = value.trim()
  if (!raw || raw.length > LINK_LIMITS.url) return false
  if (/[\u0000-\u001f\u007f\s]/.test(raw)) return false
  try {
    const u = new URL(raw)
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname)
  } catch {
    return false
  }
}

export function inferLinkType(url) {
  try {
    const host = new URL(String(url || '')).hostname.toLowerCase()
    if (host === 'github.com' || host.endsWith('.github.com') || host.endsWith('.github.io')) return 'github'
  } catch {
    // ignore
  }
  return 'custom'
}

export function validateLink(input) {
  if (!isPlainObjectLoose(input)) return { ok: false, code: 'LINK_INVALID', message: '链接必须为对象' }
  const url = typeof input.url === 'string' ? input.url.trim() : ''
  if (!url) return { ok: false, code: 'LINK_URL_REQUIRED', message: '链接地址不能为空' }
  if (url.length > LINK_LIMITS.url) return { ok: false, code: 'LINK_URL_TOO_LONG', message: `链接地址过长（最多 ${LINK_LIMITS.url} 字符）` }
  if (!isValidLinkUrl(url)) return { ok: false, code: 'LINK_INVALID_URL', message: '链接仅支持 http:// 或 https:// 地址' }
  if (input.type !== undefined && !LINK_TYPES.includes(input.type)) return { ok: false, code: 'LINK_TYPE_INVALID', message: '链接类型必须为 github、demo、portfolio 或 custom' }
  if (input.label !== undefined && input.label !== null && typeof input.label !== 'string') return { ok: false, code: 'LINK_LABEL_INVALID', message: '链接标签必须为字符串' }
  if (typeof input.label === 'string' && input.label.trim().length > LINK_LIMITS.label) return { ok: false, code: 'LINK_LABEL_TOO_LONG', message: `链接标签过长（最多 ${LINK_LIMITS.label} 字符）` }
  if (input.projectTitle !== undefined && input.projectTitle !== null && typeof input.projectTitle !== 'string') return { ok: false, code: 'LINK_PROJECT_INVALID', message: '关联项目标题必须为字符串' }
  if (input.itemId !== undefined && input.itemId !== null && typeof input.itemId !== 'string') return { ok: false, code: 'LINK_ITEM_INVALID', message: '关联条目 ID 必须为字符串' }
  return { ok: true }
}

export function normalizeLinks(value) {
  const list = Array.isArray(value) ? value : []
  const out = []
  const seen = new Set()
  for (const entry of list) {
    if (!isPlainObjectLoose(entry)) continue
    if (!validateLink(entry).ok) continue
    const url = entry.url.trim()
    const itemId = cleanStr(entry.itemId, LINK_LIMITS.itemId) || null
    const projectTitle = cleanStr(entry.projectTitle, LINK_LIMITS.projectTitle)
    const key = `${itemId || ''}|${url}`
    if (seen.has(key)) continue
    seen.add(key)
    const type = LINK_TYPES.includes(entry.type) ? entry.type : inferLinkType(url)
    const label = cleanStr(entry.label, LINK_LIMITS.label) || LINK_TYPE_LABELS[type] || '链接'
    out.push({
      id: cleanStr(entry.id, 80) || `lnk_${out.length + 1}`,
      type,
      label,
      url,
      projectTitle,
      itemId
    })
    if (out.length >= LINK_LIMITS.maxPerResume) break
  }
  return out
}

export function validateLinks(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) return ['links 必须为数组']
  const errors = []
  value.forEach((entry, index) => {
    const res = validateLink(entry)
    if (!res.ok) errors.push(`links[${index}].url ${res.message}`)
  })
  if (value.length > LINK_LIMITS.maxPerResume) errors.push(`links 最多 ${LINK_LIMITS.maxPerResume} 条`)
  return errors
}

// ---------- 简历修订号、历史快照与内容哈希 ----------
export function contentHash(content) {
  return sha256Hex(stableStringify(normalizeContent(content || {})))
}

export function normalizeResumeRevision(value) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 ? n : 1
}

export function normalizeResumeHistory(value) {
  const list = Array.isArray(value) ? value : []
  const out = []
  for (const entry of list) {
    if (!isPlainObjectLoose(entry)) continue
    const content = normalizeContent(isPlainObjectLoose(entry.content) ? entry.content : {})
    out.push({
      id: cleanStr(entry.id, 80) || `snap_${out.length + 1}`,
      createdAt: cleanStr(entry.createdAt, 60),
      label: cleanStr(entry.label, 100),
      reason: cleanStr(entry.reason, 80),
      contentHash: cleanStr(entry.contentHash, 128) || contentHash(content),
      content
    })
  }
  return out.slice(-RESUME_HISTORY_LIMIT)
}

export function appendResumeHistory(history, snapshot) {
  const current = normalizeResumeHistory(history)
  if (!isPlainObjectLoose(snapshot)) return current
  const content = normalizeContent(isPlainObjectLoose(snapshot.content) ? snapshot.content : {})
  current.push({
    id: cleanStr(snapshot.id, 80) || createId('snap'),
    createdAt: cleanStr(snapshot.createdAt, 60),
    label: cleanStr(snapshot.label, 100) || '保存前快照',
    reason: cleanStr(snapshot.reason, 80) || 'update-current',
    contentHash: cleanStr(snapshot.contentHash, 128) || contentHash(content),
    content
  })
  return current.slice(-RESUME_HISTORY_LIMIT)
}

// 读/写响应派生字段（不写盘）：旧记录缺 revision 按 1、history 按 []；contentHash 按当前内容计算
export function presentResume(resume) {
  const src = isPlainObjectLoose(resume) ? resume : {}
  return {
    ...src,
    revision: normalizeResumeRevision(src.revision),
    contentHash: contentHash(src.content || {}),
    history: normalizeResumeHistory(src.history)
  }
}

export function emptyBasic() {
  return { name: '', title: '', email: '', phone: '', location: '', summary: '', photo: '' }
}

export function emptyProfile() {
  return {
    basic: emptyBasic(),
    layout: defaultLayout(),
    customFields: [],
    skills: [],
    skillLines: [],
    items: [],
    sectionOrder: [...DEFAULT_SECTION_ORDER],
    sectionTitles: { ...DEFAULT_SECTION_TITLES },
    customSections: [],
    links: []
  }
}

export function normalizeCustomFields(value) {
  const list = Array.isArray(value) ? value : []
  const out = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const label = cleanStr(entry.label ?? entry.name ?? entry.key ?? '', 60)
    const val = cleanStr(entry.value ?? entry.content ?? entry.text ?? '', 300)
    if (!label && !val) continue
    out.push({ label, value: val })
    if (out.length >= CUSTOM_FIELD_LIMIT) break
  }
  return out
}

function normalizeCustomEntry(item = {}, index = 0) {
  const src = item && typeof item === 'object' && !Array.isArray(item) ? item : {}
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

export function normalizeSkillLines(value) {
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
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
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

export function normalizeCustomSections(value) {
  const list = Array.isArray(value) ? value : []
  const out = []
  const usedIds = new Set()
  for (let index = 0; index < list.length; index += 1) {
    const src = list[index]
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue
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
      .filter((it) => it && typeof it === 'object' && !Array.isArray(it))
      .slice(0, CUSTOM_SECTION_ITEM_LIMIT)
      .map((it, itemIndex) => normalizeCustomEntry(it, itemIndex))
      .filter((it) => it.title || it.org || it.role || it.start || it.end || it.bullets.length || it.tags.length)
    const lines = toStringArray(src.lines ?? src.paragraphs ?? src.content, 200, 4000)
    const requestedKind = cleanStr(src.kind, 20)
    const kind = items.length
      ? 'entries'
      : (requestedKind === 'text' ? 'text' : 'lines')
    if (!title && !lines.length && !items.length) continue
    out.push({ id, title, kind, lines: items.length ? [] : lines, items })
  }
  return out
}

export function normalizeSectionOrder(value, customSections = []) {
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
  if (Array.isArray(value)) {
    for (const raw of value) push(cleanStr(raw, 80))
  }
  for (const id of DEFAULT_SECTION_ORDER) push(id)
  for (const id of customIds) push(id)
  return out
}

export function normalizeSectionTitles(value, customSections = []) {
  const src = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const out = {}
  for (const id of SECTION_IDS) {
    const title = cleanStr(src[id], 40)
    out[id] = title || DEFAULT_SECTION_TITLES[id]
  }
  // 自定义章节标题保存在 customSections 自身，这里只保留内置章节标题以保持单一来源
  void customSections
  return out
}

export function normalizeDateDash(value) {
  const s = cleanStr(value, 4)
  return s === '—' || s === '–' || s === '-' ? s : ''
}

export function normalizeItem(item = {}, index = 0) {
  const src = item && typeof item === 'object' && !Array.isArray(item) ? item : {}
  const rawType = cleanStr(src.type, 40).toLowerCase()
  const type = ITEM_TYPES.includes(rawType) ? rawType : 'experience'
  const title = cleanStr(src.title ?? src.name ?? src.project ?? src.company ?? src.school, 200)
  const org = cleanStr(src.org ?? src.organization ?? src.company ?? src.school ?? src.university, 200)
  const role = cleanStr(src.role ?? src.position ?? src.degree ?? src.major, 200)
  const dateDash = normalizeDateDash(src.dateDash ?? src.dateSeparator)
  return {
    id: cleanStr(src.id, 80) || createId('item'),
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

export function normalizeContent(content = {}) {
  const src = content && typeof content === 'object' && !Array.isArray(content) ? content : {}
  const basicSrc = src.basic && typeof src.basic === 'object' && !Array.isArray(src.basic) ? src.basic : {}
  const basic = emptyBasic()
  for (const field of BASIC_FIELDS) {
    if (field === 'photo') continue
    basic[field] = cleanStr(basicSrc[field], field === 'summary' ? 6000 : 300)
  }
  basic.photo = normalizePhoto(basicSrc.photo)
  const layout = normalizeLayout(src.layout)
  const customFields = normalizeCustomFields(
    src.customFields ?? src.extraFields ?? basicSrc.customFields ?? basicSrc.extraFields
  )
  const skills = toStringArray(src.skills, 120, 120)
  const skillLines = normalizeSkillLines(src.skillLines ?? src.skillRows ?? src.skill_rows)
  const items = (Array.isArray(src.items) ? src.items : []).map((item, index) => normalizeItem(item, index))
  const customSections = normalizeCustomSections(src.customSections ?? src.extraSections)
  const sectionOrder = normalizeSectionOrder(src.sectionOrder, customSections)
  const sectionTitles = normalizeSectionTitles(src.sectionTitles, customSections)
  return { basic, layout, customFields, skills, skillLines, items, sectionOrder, sectionTitles, customSections, links: normalizeLinks(src.links) }
}

export function normalizeProfile(profile = {}) {
  return normalizeContent(profile)
}

export function emptyData() {
  return {
    schemaVersion: SCHEMA_VERSION,
    profile: emptyProfile(),
    resumes: [],
    jobs: [],
    applications: [],
    interviews: [],
    reviews: []
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function validateProfileShape(profile, errors, prefix = 'profile') {
  if (!isPlainObject(profile)) {
    errors.push(`${prefix} 必须为对象`)
    return
  }
  if (profile.basic !== undefined) {
    if (!isPlainObject(profile.basic)) {
      errors.push(`${prefix}.basic 必须为对象`)
    } else {
      for (const field of BASIC_FIELDS) {
        const v = profile.basic[field]
        if (v !== undefined && v !== null && typeof v !== 'string') {
          errors.push(`${prefix}.basic.${field} 必须为字符串`)
        }
      }
      if (typeof profile.basic.photo === 'string' && profile.basic.photo.trim() && !isValidPhoto(profile.basic.photo)) {
        errors.push(`${prefix}.basic.photo 必须为空或合法的 data:image/(png|jpeg|jpg|webp);base64 数据 URL`)
      }
    }
  }
  if (profile.layout !== undefined && profile.layout !== null) {
    if (!isPlainObject(profile.layout)) {
      errors.push(`${prefix}.layout 必须为对象`)
    }
  }
  if (profile.customFields !== undefined && profile.customFields !== null) {
    if (!Array.isArray(profile.customFields)) {
      errors.push(`${prefix}.customFields 必须为数组`)
    } else {
      profile.customFields.forEach((field, index) => {
        if (!isPlainObject(field)) {
          errors.push(`${prefix}.customFields[${index}] 必须为对象`)
          return
        }
        for (const key of ['label', 'value']) {
          const v = field[key]
          if (v !== undefined && v !== null && typeof v !== 'string') {
            errors.push(`${prefix}.customFields[${index}].${key} 必须为字符串`)
          }
        }
      })
    }
  }
  if (profile.skills !== undefined) {
    if (!Array.isArray(profile.skills)) {
      errors.push(`${prefix}.skills 必须为数组`)
    } else if (profile.skills.some((s) => typeof s !== 'string')) {
      errors.push(`${prefix}.skills 中的每一项必须为字符串`)
    }
  }
  if (profile.skillLines !== undefined && profile.skillLines !== null) {
    if (!Array.isArray(profile.skillLines)) {
      errors.push(`${prefix}.skillLines 必须为数组`)
    } else {
      profile.skillLines.forEach((line, index) => {
        if (!isPlainObject(line)) {
          errors.push(`${prefix}.skillLines[${index}] 必须为对象`)
          return
        }
        for (const key of ['label', 'content']) {
          const v = line[key]
          if (v !== undefined && v !== null && typeof v !== 'string') {
            errors.push(`${prefix}.skillLines[${index}].${key} 必须为字符串`)
          }
        }
      })
    }
  }
  if (profile.items !== undefined) {
    if (!Array.isArray(profile.items)) {
      errors.push(`${prefix}.items 必须为数组`)
    } else {
      profile.items.forEach((item, index) => {
        if (!isPlainObject(item)) {
          errors.push(`${prefix}.items[${index}] 必须为对象`)
          return
        }
        if (item.type !== undefined && !ITEM_TYPES.includes(item.type)) {
          errors.push(`${prefix}.items[${index}].type 必须为 education、experience 或 project`)
        }
        if (item.bullets !== undefined && !Array.isArray(item.bullets)) {
          errors.push(`${prefix}.items[${index}].bullets 必须为数组`)
        }
        if (item.tags !== undefined && !Array.isArray(item.tags)) {
          errors.push(`${prefix}.items[${index}].tags 必须为数组`)
        }
        for (const field of ['title', 'org', 'role', 'start', 'end', 'id']) {
          const v = item[field]
          if (v !== undefined && v !== null && typeof v !== 'string') {
            errors.push(`${prefix}.items[${index}].${field} 必须为字符串`)
          }
        }
      })
    }
  }
  if (profile.sectionOrder !== undefined && profile.sectionOrder !== null) {
    if (!Array.isArray(profile.sectionOrder) || profile.sectionOrder.some((s) => typeof s !== 'string')) {
      errors.push(`${prefix}.sectionOrder 必须为字符串数组`)
    }
  }
  if (profile.sectionTitles !== undefined && profile.sectionTitles !== null) {
    if (!isPlainObject(profile.sectionTitles)) {
      errors.push(`${prefix}.sectionTitles 必须为对象`)
    } else {
      for (const [key, val] of Object.entries(profile.sectionTitles)) {
        if (typeof val !== 'string') errors.push(`${prefix}.sectionTitles.${key} 必须为字符串`)
      }
    }
  }
  if (profile.customSections !== undefined && profile.customSections !== null) {
    if (!Array.isArray(profile.customSections)) {
      errors.push(`${prefix}.customSections 必须为数组`)
    } else {
      profile.customSections.forEach((sec, index) => {
        if (!isPlainObject(sec)) {
          errors.push(`${prefix}.customSections[${index}] 必须为对象`)
          return
        }
        if (sec.kind !== undefined && !CUSTOM_SECTION_KINDS.includes(sec.kind)) {
          errors.push(`${prefix}.customSections[${index}].kind 必须为 entries、lines 或 text`)
        }
        if (sec.lines !== undefined && !Array.isArray(sec.lines)) {
          errors.push(`${prefix}.customSections[${index}].lines 必须为数组`)
        }
        if (sec.items !== undefined && !Array.isArray(sec.items)) {
          errors.push(`${prefix}.customSections[${index}].items 必须为数组`)
        }
        for (const field of ['id', 'title']) {
          const v = sec[field]
          if (v !== undefined && v !== null && typeof v !== 'string') {
            errors.push(`${prefix}.customSections[${index}].${field} 必须为字符串`)
          }
        }
      })
    }
  }
  if (profile.links !== undefined && profile.links !== null) {
    for (const message of validateLinks(profile.links)) errors.push(`${prefix}.${message}`)
  }
}

export function hasTailoredResume(job, resumes) {
  return Boolean(
    typeof job?.id === 'string' && job.id.trim() &&
    typeof job.tailoredResumeId === 'string' && job.tailoredResumeId.trim() &&
    resumes.find((resume) => resume?.id === job.tailoredResumeId)?.jobId === job.id
  )
}

export function validateImportData(data) {
  const errors = []
  if (!isPlainObject(data)) {
    return { ok: false, errors: ['导入数据必须为 JSON 对象'] }
  }
  if (data.schemaVersion !== undefined && data.schemaVersion !== null) {
    if (data.schemaVersion !== SCHEMA_VERSION) {
      errors.push(`schemaVersion 必须为 ${SCHEMA_VERSION}（当前为 ${String(data.schemaVersion)}）`)
    }
  }
  if (data.profile === undefined) {
    errors.push('缺少 profile 对象')
  } else {
    validateProfileShape(data.profile, errors, 'profile')
  }
  for (const name of ARRAY_SECTIONS) {
    if (data[name] === undefined) {
      errors.push(`缺少 ${name} 数组`)
      continue
    }
    if (!Array.isArray(data[name])) {
      errors.push(`${name} 必须为数组`)
      continue
    }
    data[name].forEach((entry, index) => {
      if (!isPlainObject(entry)) {
        errors.push(`${name}[${index}] 必须为对象`)
        return
      }
      if (entry.id !== undefined && typeof entry.id !== 'string') {
        errors.push(`${name}[${index}].id 必须为字符串`)
      }
      if (name === 'jobs' && entry.useTailoredResume !== undefined && typeof entry.useTailoredResume !== 'boolean') {
        errors.push(`jobs[${index}].useTailoredResume 必须为布尔值`)
      }
    })
  }
  if (Array.isArray(data.resumes)) {
    data.resumes.forEach((resume, index) => {
      if (!isPlainObject(resume)) return
      if (resume.kind !== undefined && !RESUME_KINDS.includes(resume.kind)) {
        errors.push(`resumes[${index}].kind 必须为 master、tailored 或 optimized`)
      }
      if (resume.content !== undefined) {
        validateProfileShape(resume.content, errors, `resumes[${index}].content`)
      }
      if (resume.changes !== undefined && !Array.isArray(resume.changes)) {
        errors.push(`resumes[${index}].changes 必须为数组`)
      }
      if (resume.revision !== undefined && resume.revision !== null) {
        if (!Number.isInteger(resume.revision) || resume.revision < 1) {
          errors.push(`resumes[${index}].revision 必须为大于等于 1 的整数`)
        }
      }
      if (resume.history !== undefined && resume.history !== null) {
        if (!Array.isArray(resume.history)) {
          errors.push(`resumes[${index}].history 必须为数组`)
        } else {
          resume.history.forEach((entry, hIndex) => {
            if (!isPlainObject(entry)) {
              errors.push(`resumes[${index}].history[${hIndex}] 必须为对象`)
              return
            }
            if (entry.content !== undefined) {
              validateProfileShape(entry.content, errors, `resumes[${index}].history[${hIndex}].content`)
            }
          })
        }
      }
      if (resume.parentResumeId !== undefined && resume.parentResumeId !== null && typeof resume.parentResumeId !== 'string') {
        errors.push(`resumes[${index}].parentResumeId 必须为字符串或 null`)
      }
      if (resume.sourceRevision !== undefined && resume.sourceRevision !== null && (!Number.isInteger(resume.sourceRevision) || resume.sourceRevision < 1)) {
        errors.push(`resumes[${index}].sourceRevision 必须为大于等于 1 的整数或 null`)
      }
    })
  }
  if (data.greetingTemplates !== undefined && data.greetingTemplates !== null) {
    if (!Array.isArray(data.greetingTemplates)) {
      errors.push('greetingTemplates 必须为数组')
    } else {
      data.greetingTemplates.forEach((entry, index) => {
        if (!isPlainObject(entry)) {
          errors.push(`greetingTemplates[${index}] 必须为对象`)
          return
        }
        if (entry.id !== undefined && typeof entry.id !== 'string') errors.push(`greetingTemplates[${index}].id 必须为字符串`)
        if (entry.segments !== undefined && !Array.isArray(entry.segments)) errors.push(`greetingTemplates[${index}].segments 必须为数组`)
      })
    }
  }
  return { ok: errors.length === 0, errors }
}

export default {
  SCHEMA_VERSION,
  STAGES,
  STAGE_LABELS,
  JOB_STATUSES,
  JOB_STATUS_LABELS,
  SECTION_NAMES,
  ARRAY_SECTIONS,
  RESUME_KINDS,
  ITEM_TYPES,
  BASIC_FIELDS,
  PHOTO_MAX_LENGTH,
  LAYOUT_DEFAULTS,
  LAYOUT_LIMITS,
  CUSTOM_FIELD_LIMIT,
  SECTION_IDS,
  DEFAULT_SECTION_ORDER,
  DEFAULT_SECTION_TITLES,
  CUSTOM_SECTION_KINDS,
  CUSTOM_SECTION_LIMIT,
  CUSTOM_SECTION_ITEM_LIMIT,
  SKILL_LINE_LIMIT,
  createId,
  nowIso,
  isValidPhoto,
  normalizePhoto,
  defaultLayout,
  normalizeLayout,
  normalizeCustomFields,
  normalizeCustomSections,
  normalizeSkillLines,
  normalizeDateDash,
  normalizeSectionOrder,
  normalizeSectionTitles,
  emptyBasic,
  emptyProfile,
  emptyData,
  normalizeItem,
  normalizeContent,
  normalizeProfile,
  LINK_TYPES,
  LINK_TYPE_LABELS,
  LINK_LIMITS,
  RESUME_HISTORY_LIMIT,
  isValidLinkUrl,
  inferLinkType,
  validateLink,
  normalizeLinks,
  validateLinks,
  contentHash,
  normalizeResumeRevision,
  normalizeResumeHistory,
  appendResumeHistory,
  presentResume,
  hasTailoredResume,
  validateImportData
}

// ===== 模拟面试 P0 共享契约增量（W1–W4 原样追加，W5 合并去重）=====
export const INTERVIEW_P0_VERSION = 'p0-2'
export const INTERVIEW_MODES = ['real', 'practice']
export const INTERVIEW_MODE_LABELS = { real: '真实模拟', practice: '专项训练' }
export const EVALUATION_STATUSES = ['scored', 'invalid_answer', 'not_assessed', 'skipped', 'scoring_failed']
export const EVALUATION_STATUS_LABELS = {
  scored: '已评分',
  invalid_answer: '未有效作答',
  not_assessed: '未评估',
  skipped: '已跳过',
  scoring_failed: '评分失败（待评价）'
}
export const FOLLOWUP_STOP_REASONS = [
  'depth_limit', 'total_limit', 'invalid_answer', 'skipped', 'not_scored',
  'no_new_info', 'max_questions', 'answered_enough'
]
export const ATTEMPT_MODES = ['independent', 'hinted', 'after_example']
export const ATTEMPT_MODE_LABELS = {
  independent: '独立作答',
  hinted: '提示后作答',
  after_example: '看示范后作答'
}
export const REVERSE_INTENTS = [
  'role', 'team', 'salary', 'process', 'growth', 'business',
  'feedback', 'result', 'end', 'other'
]
export const REVERSE_INTENT_LABELS = {
  role: '岗位职责', team: '团队情况', salary: '薪资待遇', process: '面试流程',
  growth: '成长发展', business: '业务方向', feedback: '表现反馈',
  result: '面试结果', end: '结束', other: '其他'
}
export const PRACTICE_SCOPES = ['full', 'single_ability']
export const INTERVIEW_P0_LIMITS = Object.freeze({
  maxFollowUpDepthPerQuestion: 1,
  maxFollowUpTotal: 3,
  maxNoNewInfoStreak: 1,
  maxQuestionsOffset: 3,
  maxQuoteLength: 60,
  maxReverseQuestionLength: 500,
  maxMemoryItems: 24
})
export function isInterviewMode(value) { return INTERVIEW_MODES.includes(value) }
export function isEvaluationStatus(value) { return EVALUATION_STATUSES.includes(value) }
export function isAttemptMode(value) { return ATTEMPT_MODES.includes(value) }
export function isReverseIntent(value) { return REVERSE_INTENTS.includes(value) }
export function isPracticeScope(value) { return PRACTICE_SCOPES.includes(value) }

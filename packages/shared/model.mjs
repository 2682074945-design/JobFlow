// JobFlow 共享数据模型与校验（schemaVersion: 2）
import { randomBytes } from 'node:crypto'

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

export const SECTION_NAMES = ['profile', 'resumes', 'jobs', 'applications', 'interviews', 'reviews']
export const ARRAY_SECTIONS = ['resumes', 'jobs', 'applications', 'interviews', 'reviews']
export const RESUME_KINDS = ['master', 'tailored', 'optimized']
export const ITEM_TYPES = ['education', 'experience', 'project']
export const BASIC_FIELDS = ['name', 'title', 'email', 'phone', 'location', 'summary', 'photo']

export const PHOTO_MAX_LENGTH = 600000
export const LAYOUT_DEFAULTS = Object.freeze({ fontSize: 9.5, lineHeight: 1.35, marginMm: 10 })
export const LAYOUT_LIMITS = Object.freeze({
  fontSize: Object.freeze({ min: 9, max: 13, step: 0.5 }),
  lineHeight: Object.freeze({ min: 1, max: 1.8, step: 0.01 }),
  marginMm: Object.freeze({ min: 8, max: 25, step: 1 })
})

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
  return {
    fontSize: normalizeLayoutValue(src.fontSize, 'fontSize'),
    lineHeight: normalizeLayoutValue(src.lineHeight, 'lineHeight'),
    marginMm: normalizeLayoutValue(src.marginMm, 'marginMm')
  }
}

export function emptyBasic() {
  return { name: '', title: '', email: '', phone: '', location: '', summary: '', photo: '' }
}

export function emptyProfile() {
  return { basic: emptyBasic(), layout: defaultLayout(), skills: [], items: [] }
}

export function normalizeItem(item = {}, index = 0) {
  const src = item && typeof item === 'object' && !Array.isArray(item) ? item : {}
  const rawType = cleanStr(src.type, 40).toLowerCase()
  const type = ITEM_TYPES.includes(rawType) ? rawType : 'experience'
  const title = cleanStr(src.title ?? src.name ?? src.project ?? src.company ?? src.school, 200)
  const org = cleanStr(src.org ?? src.organization ?? src.company ?? src.school ?? src.university, 200)
  const role = cleanStr(src.role ?? src.position ?? src.degree ?? src.major, 200)
  return {
    id: cleanStr(src.id, 80) || createId('item'),
    type,
    title,
    org,
    role,
    start: cleanStr(src.start ?? src.startDate, 60),
    end: cleanStr(src.end ?? src.endDate, 60),
    bullets: toStringArray(src.bullets ?? src.highlights ?? src.contentItems, 40, 2000),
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
  const skills = toStringArray(src.skills, 120, 120)
  const items = (Array.isArray(src.items) ? src.items : []).map((item, index) => normalizeItem(item, index))
  return { basic, layout, skills, items }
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
  if (profile.skills !== undefined) {
    if (!Array.isArray(profile.skills)) {
      errors.push(`${prefix}.skills 必须为数组`)
    } else if (profile.skills.some((s) => typeof s !== 'string')) {
      errors.push(`${prefix}.skills 中的每一项必须为字符串`)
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
    })
  }
  return { ok: errors.length === 0, errors }
}

export default {
  SCHEMA_VERSION,
  STAGES,
  STAGE_LABELS,
  SECTION_NAMES,
  ARRAY_SECTIONS,
  RESUME_KINDS,
  ITEM_TYPES,
  BASIC_FIELDS,
  PHOTO_MAX_LENGTH,
  LAYOUT_DEFAULTS,
  LAYOUT_LIMITS,
  createId,
  nowIso,
  isValidPhoto,
  normalizePhoto,
  defaultLayout,
  normalizeLayout,
  emptyBasic,
  emptyProfile,
  emptyData,
  normalizeItem,
  normalizeContent,
  normalizeProfile,
  validateImportData
}

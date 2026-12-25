// W0 共享 schema 增量（浏览器镜像）：作品链接、简历修订/历史、模板分区常量。
// 服务端 packages/shared/model.mjs 保持同构导出；W6 的 resume-links.js 可直接复用/扩展 normalizeLinks。
export const LINK_TYPES = Object.freeze(['github', 'demo', 'portfolio', 'custom'])
export const LINK_TYPE_LABELS = Object.freeze({ github: 'GitHub', demo: '在线演示', portfolio: '作品集', custom: '自定义' })
export const LINK_LIMITS = Object.freeze({ maxPerResume: 50, label: 60, url: 2048, projectTitle: 100, itemId: 80 })
export const RESUME_HISTORY_LIMIT = 10

function cleanStr(value, max = 200) {
  if (value === null || value === undefined) return ''
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max)
}

function plainObject(v) {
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
  } catch { /* ignore */ }
  return 'custom'
}

export function validateLink(input) {
  if (!plainObject(input)) return { ok: false, code: 'LINK_INVALID', message: '链接必须为对象' }
  const url = typeof input.url === 'string' ? input.url.trim() : ''
  if (!url) return { ok: false, code: 'LINK_URL_REQUIRED', message: '链接地址不能为空' }
  if (url.length > LINK_LIMITS.url) return { ok: false, code: 'LINK_URL_TOO_LONG', message: `链接地址过长（最多 ${LINK_LIMITS.url} 字符）` }
  if (!isValidLinkUrl(url)) return { ok: false, code: 'LINK_INVALID_URL', message: '链接仅支持 http:// 或 https:// 地址' }
  if (input.type !== undefined && !LINK_TYPES.includes(input.type)) return { ok: false, code: 'LINK_TYPE_INVALID', message: '链接类型必须为 github、demo、portfolio 或 custom' }
  if (input.label !== undefined && input.label !== null && typeof input.label !== 'string') return { ok: false, code: 'LINK_LABEL_INVALID', message: '链接标签必须为字符串' }
  if (input.label && input.label.trim().length > LINK_LIMITS.label) return { ok: false, code: 'LINK_LABEL_TOO_LONG', message: `链接标签过长（最多 ${LINK_LIMITS.label} 字符）` }
  if (input.projectTitle !== undefined && input.projectTitle !== null && typeof input.projectTitle !== 'string') return { ok: false, code: 'LINK_PROJECT_INVALID', message: '关联项目标题必须为字符串' }
  if (input.itemId !== undefined && input.itemId !== null && typeof input.itemId !== 'string') return { ok: false, code: 'LINK_ITEM_INVALID', message: '关联条目 ID 必须为字符串' }
  return { ok: true }
}

function defaultId() {
  return `lnk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

export function normalizeLinks(value, options = {}) {
  const list = Array.isArray(value) ? value : []
  const makeId = typeof options.makeId === 'function' ? options.makeId : defaultId
  const out = []
  const seen = new Set()
  for (const entry of list) {
    if (!plainObject(entry)) continue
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

export function normalizeResumeRevision(value) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 ? n : 1
}

export function normalizeResumeHistory(value, options = {}) {
  const list = Array.isArray(value) ? value : []
  const normalizeContent = typeof options.normalizeContent === 'function' ? options.normalizeContent : (v) => v
  const hash = typeof options.hash === 'function' ? options.hash : null
  const makeId = typeof options.makeId === 'function' ? options.makeId : defaultId
  const out = []
  for (const entry of list) {
    if (!plainObject(entry)) continue
    const content = normalizeContent(entry.content && plainObject(entry.content) ? entry.content : {})
    out.push({
      id: cleanStr(entry.id, 80) || `snap_${out.length + 1}`,
      createdAt: cleanStr(entry.createdAt, 60),
      label: cleanStr(entry.label, 100),
      reason: cleanStr(entry.reason, 80),
      contentHash: cleanStr(entry.contentHash, 128) || (hash ? hash(content) : ''),
      content
    })
  }
  return out.slice(-RESUME_HISTORY_LIMIT)
}

export function appendResumeHistory(history, snapshot, options = {}) {
  const current = normalizeResumeHistory(history, options)
  if (!snapshot || !plainObject(snapshot)) return current
  const makeId = typeof options.makeId === 'function' ? options.makeId : defaultId
  const normalizeContent = typeof options.normalizeContent === 'function' ? options.normalizeContent : (v) => v
  const hash = typeof options.hash === 'function' ? options.hash : null
  const content = normalizeContent(snapshot.content && plainObject(snapshot.content) ? snapshot.content : {})
  current.push({
    id: cleanStr(snapshot.id, 80) || makeId(),
    createdAt: cleanStr(snapshot.createdAt, 60),
    label: cleanStr(snapshot.label, 100) || '保存前快照',
    reason: cleanStr(snapshot.reason, 80) || 'update-current',
    contentHash: cleanStr(snapshot.contentHash, 128) || (hash ? hash(content) : ''),
    content
  })
  return current.slice(-RESUME_HISTORY_LIMIT)
}

export function presentResumeMeta(resume, options = {}) {
  const src = plainObject(resume) ? resume : {}
  const hash = typeof options.hash === 'function' ? options.hash : (c) => ''
  const history = normalizeResumeHistory(src.history, options)
  return {
    ...src,
    revision: normalizeResumeRevision(src.revision),
    contentHash: hash(src.content || {}),
    history
  }
}

export default {
  LINK_TYPES,
  LINK_TYPE_LABELS,
  LINK_LIMITS,
  RESUME_HISTORY_LIMIT,
  isValidLinkUrl,
  inferLinkType,
  validateLink,
  normalizeLinks,
  validateLinks,
  normalizeResumeRevision,
  normalizeResumeHistory,
  appendResumeHistory,
  presentResumeMeta
}

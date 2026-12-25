// JobFlow — 作品链接：校验、规范化、按项目分组、紧凑渲染与持久化辅助
// 纯函数、无第三方依赖；packages/resume/links.mjs 与 web/lib/resume-links.js 同构同 API。
// 安全边界：仅允许 http:// / https:// 绝对地址；渲染出的每个链接都是带 target/rel 的真实 <a href>。

export const LINK_TYPES = Object.freeze(['github', 'demo', 'portfolio', 'custom'])

export const LINK_TYPE_LABELS = Object.freeze({
  github: 'GitHub',
  demo: '在线演示',
  portfolio: '作品集',
  custom: '自定义链接',
})

export const LINK_TYPE_OPTIONS = Object.freeze([
  { value: 'github', label: 'GitHub', defaultLabel: 'GitHub' },
  { value: 'demo', label: '在线演示', defaultLabel: '在线演示' },
  { value: 'portfolio', label: '作品集', defaultLabel: '作品集' },
  { value: 'custom', label: '自定义', defaultLabel: '' },
])

export const LINK_LIMITS = Object.freeze({
  urlMaxLength: 2048,
  labelMaxLength: 60,
  projectTitleMaxLength: 100,
  idMaxLength: 80,
  maxLinks: 200,
})

export const LINK_ERROR_CODES = Object.freeze({
  INVALID_URL: 'INVALID_URL',
  URL_TOO_LONG: 'URL_TOO_LONG',
  LABEL_REQUIRED: 'LABEL_REQUIRED',
  DUPLICATE_LINK: 'DUPLICATE_LINK',
  INVALID_TYPE: 'INVALID_TYPE',
  LINK_NOT_FOUND: 'LINK_NOT_FOUND',
  LINK_LIMIT: 'LINK_LIMIT',
})

const UNSAFE_TEXT_RE = /[\u0000-\u0020\u007f]/

function toText(value) {
  return value === null || value === undefined ? '' : String(value)
}

function cleanInline(value, max) {
  const s = toText(value).replace(/\r\n?/g, ' ').replace(/\s+/g, ' ').trim()
  return max ? s.slice(0, max) : s
}

function cleanId(value) {
  return cleanInline(value, LINK_LIMITS.idMaxLength).replace(/[^\w\-:.]/g, '_')
}

function randomHex(bytes = 4) {
  try {
    const cryptoObj = globalThis.crypto
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      const arr = new Uint8Array(bytes)
      cryptoObj.getRandomValues(arr)
      return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('')
    }
  } catch { /* ignore */ }
  let out = ''
  while (out.length < bytes * 2) out += Math.floor(Math.random() * 16).toString(16)
  return out.slice(0, bytes * 2)
}

export function generateLinkId() {
  return `lnk_${randomHex(4)}`
}

export function defaultLabelForType(type) {
  return LINK_TYPES.includes(type) && type !== 'custom' ? LINK_TYPE_LABELS[type] : ''
}

export function isSafeHttpUrl(value) {
  if (typeof value !== 'string') return false
  const s = value.trim()
  if (!s || s.length > LINK_LIMITS.urlMaxLength) return false
  if (UNSAFE_TEXT_RE.test(s)) return false
  if (!/^https?:\/\//i.test(s)) return false
  try {
    const u = new URL(s)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    if (!u.hostname) return false
    return true
  } catch {
    return false
  }
}

export function normalizeLinkUrl(value) {
  if (typeof value !== 'string') return ''
  const s = value.trim()
  return isSafeHttpUrl(s) ? s : ''
}

export function inferLinkType(url, label = '') {
  const rawUrl = typeof url === 'string' ? url.trim() : ''
  let host = ''
  try {
    const u = new URL(rawUrl)
    host = u.hostname.toLowerCase()
  } catch { /* ignore */ }
  const text = `${toText(label)} ${rawUrl}`.toLowerCase()
  if (/(^|\.)github\.com$|(^|\.)github\.io$|(^|\.)gist\.github\.com$/.test(host) || host.includes('github')) return 'github'
  if (/作品集|作品|portfolio|个人主页|主页|behance|dribbble|notion\.site|about\.me|github\.io/.test(text)) return 'portfolio'
  if (/演示|demo|preview|在线体验|在线预览|sandbox|vercel\.app|netlify\.app|pages\.dev/.test(text)) return 'demo'
  return 'custom'
}

function buildLink(src, type, url, label, id) {
  return {
    id,
    type,
    label,
    url,
    projectTitle: cleanInline(src.projectTitle ?? src.project, LINK_LIMITS.projectTitleMaxLength),
    itemId: cleanInline(src.itemId ?? src.projectId, LINK_LIMITS.idMaxLength),
  }
}

function isDuplicateOfExisting(link, existing, options = {}) {
  const list = Array.isArray(existing) ? existing : []
  return list.some((other, idx) => {
    if (!other || typeof other !== 'object' || Array.isArray(other)) return false
    if (options.index === idx) return false
    if (options.ignoreId && other.id === options.ignoreId) return false
    if (link.id && other.id === link.id) return false
    const otherUrl = toText(other.url).trim()
    if (otherUrl !== link.url) return false
    const otherItemId = cleanInline(other.itemId ?? other.projectId, LINK_LIMITS.idMaxLength)
    const otherTitle = cleanInline(other.projectTitle ?? other.project, LINK_LIMITS.projectTitleMaxLength)
    if (link.itemId) return otherItemId === link.itemId
    if (link.projectTitle) return !otherItemId && otherTitle === link.projectTitle
    return !otherItemId && !otherTitle
  })
}

/**
 * 校验单条链接并返回规范化结果。
 * 返回 { ok, code, message, errors: string[], link: Link|null }。
 * 错误码：INVALID_URL / URL_TOO_LONG / LABEL_REQUIRED / DUPLICATE_LINK / INVALID_TYPE。
 */
export function validateLink(input, options = {}) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const errors = []
  let code = null
  const fail = (errCode, message) => {
    if (!code) code = errCode
    errors.push(message)
  }

  const rawType = toText(src.type).trim().toLowerCase()
  let type = rawType
  if (!type) type = inferLinkType(src.url, src.label)
  if (!LINK_TYPES.includes(type)) {
    fail(LINK_ERROR_CODES.INVALID_TYPE, '链接类型必须是 GitHub、在线演示、作品集或自定义')
  }

  const rawUrl = typeof src.url === 'string' ? src.url.trim() : toText(src.url).trim()
  let url = ''
  if (!rawUrl) {
    fail(LINK_ERROR_CODES.INVALID_URL, '请填写链接地址')
  } else if (rawUrl.length > LINK_LIMITS.urlMaxLength) {
    fail(LINK_ERROR_CODES.URL_TOO_LONG, `链接地址不能超过 ${LINK_LIMITS.urlMaxLength} 个字符`)
  } else if (!isSafeHttpUrl(rawUrl)) {
    fail(LINK_ERROR_CODES.INVALID_URL, '仅支持 http:// 或 https:// 开头的链接地址')
  } else {
    url = rawUrl
  }

  const labelRaw = cleanInline(src.label, 0)
  let label = labelRaw.slice(0, LINK_LIMITS.labelMaxLength)
  if (!label && type !== 'custom') label = defaultLabelForType(type)
  if (!label) {
    fail(LINK_ERROR_CODES.LABEL_REQUIRED, '自定义链接必须填写标签')
  }

  const id = cleanId(src.id) || generateLinkId()
  const normalizedType = LINK_TYPES.includes(type) ? type : 'custom'
  const link = buildLink(src, normalizedType, url, label, id)

  if (url && !errors.length && isDuplicateOfExisting(link, options.existing, options)) {
    fail(LINK_ERROR_CODES.DUPLICATE_LINK, '该项目已存在相同地址的链接')
  }

  return {
    ok: errors.length === 0,
    code: errors.length ? code : null,
    message: errors.join('；'),
    errors,
    link: errors.length === 0 ? link : null,
  }
}

export function normalizeLink(input, options = {}) {
  const res = validateLink(input, options)
  return res.ok ? res.link : null
}

/**
 * 规范化链接数组：裁剪、补默认标签/ID、校验 URL、按 (itemId/projectTitle + url) 去重。
 * 非法项被丢弃；传入 options.report 数组可收集 { index, code, message, input }。
 * 返回 Link[]（可直接写入 content.links）。
 */
export function normalizeLinks(list, options = {}) {
  if (!Array.isArray(list)) return []
  const report = options && Array.isArray(options.report) ? options.report : null
  const out = []
  const seenKeys = new Set()
  const seenIds = new Set()
  for (let index = 0; index < list.length; index += 1) {
    const raw = list[index]
    if (out.length >= LINK_LIMITS.maxLinks) {
      if (report) report.push({ index, code: LINK_ERROR_CODES.LINK_LIMIT, message: `链接数量不能超过 ${LINK_LIMITS.maxLinks} 条`, input: raw })
      continue
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      if (report) report.push({ index, code: LINK_ERROR_CODES.INVALID_URL, message: '链接数据格式无效', input: raw })
      continue
    }
    const res = validateLink(raw, { existing: out, index: -1 })
    if (!res.ok) {
      if (report) report.push({ index, code: res.code, message: res.message, input: raw })
      continue
    }
    let link = res.link
    const key = `${link.itemId || `title:${link.projectTitle}`}|${link.url}`
    if (seenKeys.has(key)) {
      if (report) report.push({ index, code: LINK_ERROR_CODES.DUPLICATE_LINK, message: '重复链接已去重', input: raw })
      continue
    }
    if (seenIds.has(link.id)) {
      link = { ...link, id: generateLinkId() }
    }
    seenKeys.add(key)
    seenIds.add(link.id)
    out.push(link)
  }
  return out
}

export function normalizeLinksReport(list) {
  const dropped = []
  const links = normalizeLinks(list, { report: dropped })
  return {
    links,
    dropped,
    warnings: dropped.map((item) => ({ index: item.index, code: item.code, message: item.message })),
  }
}

/**
 * 严格校验整组链接（服务端 validateProfileInput 用）：任意一项非法或重复即 ok:false。
 * 返回 { ok, errors: [{ index, id, code, message, errors }], links }。
 */
export function validateLinks(list) {
  const errors = []
  const links = []
  const seen = []
  const seenIds = new Set()
  const seenKeys = new Set()
  const source = Array.isArray(list) ? list : []
  for (let index = 0; index < source.length; index += 1) {
    const raw = source[index]
    const res = validateLink(raw, { existing: seen, index: -1 })
    if (!res.ok) {
      errors.push({
        index,
        id: raw && typeof raw === 'object' ? toText(raw.id) : '',
        code: res.code,
        message: res.message,
        errors: res.errors,
      })
      continue
    }
    const key = `${res.link.itemId || `title:${res.link.projectTitle}`}|${res.link.url}`
    if (seenIds.has(res.link.id) || seenKeys.has(key)) {
      errors.push({
        index,
        id: res.link.id,
        code: LINK_ERROR_CODES.DUPLICATE_LINK,
        message: '存在重复的链接 ID 或地址',
        errors: ['存在重复的链接 ID 或地址'],
      })
      continue
    }
    seenIds.add(res.link.id)
    seenKeys.add(key)
    seen.push(res.link)
    links.push(res.link)
  }
  return { ok: errors.length === 0, errors, links }
}

/** 新增链接（不修改入参）；重复/非法返回 ok:false 与中文提示。 */
export function createLink(input, existing = []) {
  const list = Array.isArray(existing) ? existing : []
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const idCollides = Boolean(src.id && list.some((item) => item && item.id === cleanId(src.id)))
  const res = validateLink(idCollides ? { ...src, id: '' } : src, { existing: list })
  if (!res.ok) return { ok: false, link: null, code: res.code, message: res.message, errors: res.errors }
  let link = res.link
  if (list.some((item) => item && item.id === link.id)) link = { ...link, id: generateLinkId() }
  return { ok: true, link, code: null, message: '', errors: [] }
}

/** 修改链接（按 id 定位，不修改入参）；patch 可含 type/label/url/projectTitle/itemId。 */
export function updateLink(links, id, patch = {}) {
  const list = Array.isArray(links) ? links : []
  const index = list.findIndex((item) => item && item.id === id)
  if (index === -1) {
    return { ok: false, code: LINK_ERROR_CODES.LINK_NOT_FOUND, message: '链接不存在', errors: ['链接不存在'], link: null, links: list }
  }
  const current = list[index]
  const merged = {
    ...current,
    ...(patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}),
    id: current.id,
  }
  const res = validateLink(merged, { existing: list, index, ignoreId: current.id })
  if (!res.ok) {
    return { ok: false, code: res.code, message: res.message, errors: res.errors, link: null, links: list }
  }
  const next = list.slice()
  next[index] = res.link
  return { ok: true, code: null, message: '', errors: [], link: res.link, links: next }
}

/** 删除链接（按 id 定位，不修改入参）。 */
export function removeLink(links, id) {
  const list = Array.isArray(links) ? links : []
  const removed = list.find((item) => item && item.id === id) || null
  if (!removed) {
    return { ok: false, code: LINK_ERROR_CODES.LINK_NOT_FOUND, message: '链接不存在', errors: ['链接不存在'], removed: null, links: list }
  }
  return { ok: true, code: null, message: '', errors: [], removed, links: list.filter((item) => !item || item.id !== id) }
}

/** PUT 保存时 links 字段缺省则保留原值；显式传入（含 []）则规范化覆盖。 */
export function resolveLinksForUpdate(existingLinks, incomingLinks) {
  if (incomingLinks === undefined) return normalizeLinks(existingLinks)
  return normalizeLinks(incomingLinks)
}

function normalizeTitle(value) {
  return cleanInline(value, 200).toLowerCase()
}

function collectProjectCandidates(content) {
  const src = content && typeof content === 'object' && !Array.isArray(content) ? content : {}
  const candidates = []
  const seenKeys = new Set()
  const pushCandidate = (item, customSectionId, source) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return
    const itemId = cleanInline(item.id, LINK_LIMITS.idMaxLength)
    const title = cleanInline(item.title || item.org || item.name || '', 200)
    if (!itemId && !title) return
    const key = customSectionId ? `custom:${customSectionId}:${itemId || title}` : `item:${itemId || title}`
    if (seenKeys.has(key)) return
    seenKeys.add(key)
    candidates.push({ key, itemId, title, customSectionId, source })
  }
  const items = Array.isArray(src.items) ? src.items : []
  for (const item of items) {
    if (item && item.type === 'project') pushCandidate(item, null, 'item')
  }
  const customSections = Array.isArray(src.customSections) ? src.customSections : []
  for (const sec of customSections) {
    if (!sec || typeof sec !== 'object' || sec.kind !== 'entries') continue
    const secItems = Array.isArray(sec.items) ? sec.items : []
    for (const item of secItems) pushCandidate(item, cleanInline(sec.id, 80) || '', 'custom')
  }
  return candidates
}

function compactTextOf(links) {
  return (Array.isArray(links) ? links : []).map((l) => l && l.label).filter(Boolean).join(' · ')
}

function makeGroup({ key, title, itemId, customSectionId, matchedBy, unmatched = false, links = [] }) {
  const list = Array.isArray(links) ? links : []
  const labels = list.map((l) => l.label).filter(Boolean)
  return {
    key,
    title,
    itemId: itemId || '',
    customSectionId: customSectionId || '',
    matchedBy: matchedBy || 'none',
    unmatched: Boolean(unmatched),
    links: list,
    labels,
    compactText: labels.join(' · '),
  }
}

/**
 * 按项目标题/条目分组链接：itemId 优先；否则 projectTitle 精确匹配，再标题包含匹配（唯一或取第一个并提示）。
 * 无匹配项目归入 unmatchedGroup（标题“作品链接”）。每条链接只会出现在一个组里。
 * 返回 { groups, unmatchedGroup, unmatched, byItemId, byProjectTitle, warnings, linkCount, matchedCount, unmatchedCount }。
 */
export function groupLinksByProject(links, content) {
  let rawLinks = links
  let contentObj = content
  if (!Array.isArray(rawLinks) && rawLinks && typeof rawLinks === 'object' && !Array.isArray(rawLinks)) {
    if (Array.isArray(rawLinks.links)) {
      if (!contentObj) contentObj = rawLinks
      rawLinks = rawLinks.links
    } else if (rawLinks.content && Array.isArray(rawLinks.content.links)) {
      contentObj = rawLinks.content
      rawLinks = rawLinks.content.links
    } else {
      rawLinks = []
    }
  }
  if (!Array.isArray(rawLinks)) rawLinks = []
  const report = []
  const normalized = normalizeLinks(rawLinks, { report })
  const warnings = report.map((item) => ({
    code: item.code,
    message: item.message,
    index: item.index,
    linkId: item.input && typeof item.input === 'object' ? toText(item.input.id) : '',
  }))
  const hasExplicitContent = contentObj !== undefined && contentObj !== null && typeof contentObj === 'object'
  const candidates = hasExplicitContent ? collectProjectCandidates(contentObj) : []
  if (!hasExplicitContent) {
    const seenSynth = new Set()
    for (const link of normalized) {
      if (!link.itemId && !link.projectTitle) continue
      const key = link.itemId ? `item:${link.itemId}` : `title:${normalizeTitle(link.projectTitle)}`
      if (seenSynth.has(key)) continue
      seenSynth.add(key)
      candidates.push({
        key,
        itemId: link.itemId || '',
        title: link.projectTitle || link.itemId || '项目',
        customSectionId: null,
        source: 'link',
      })
    }
  }
  const groupMap = new Map()
  const unmatched = []
  const byItemId = {}
  const byProjectTitle = {}

  for (const link of normalized) {
    let candidate = null
    let matchedBy = 'none'
    if (link.itemId) {
      candidate = candidates.find((c) => c.itemId && c.itemId === link.itemId) || null
      if (candidate) matchedBy = 'itemId'
    }
    if (!candidate && link.projectTitle) {
      const needle = normalizeTitle(link.projectTitle)
      const exact = candidates.filter((c) => c.title && normalizeTitle(c.title) === needle)
      if (exact.length) {
        candidate = exact[0]
        matchedBy = 'title'
        if (exact.length > 1) {
          warnings.push({ code: 'LINK_PROJECT_AMBIGUOUS', message: `项目标题「${link.projectTitle}」匹配到多个项目，已挂到第一个`, linkId: link.id })
        }
      } else if (needle) {
        const contains = candidates.filter((c) => {
          const t = normalizeTitle(c.title)
          return t && (t.includes(needle) || needle.includes(t))
        })
        if (contains.length) {
          candidate = contains[0]
          matchedBy = 'contains'
          if (contains.length > 1) {
            warnings.push({ code: 'LINK_PROJECT_AMBIGUOUS', message: `项目标题「${link.projectTitle}」包含匹配到多个项目，已挂到第一个`, linkId: link.id })
          }
        }
      }
    }
    if (!candidate) {
      if (link.itemId || link.projectTitle) {
        warnings.push({ code: 'LINK_PROJECT_UNMATCHED', message: `链接「${link.label}」未匹配到项目，已归入作品链接`, linkId: link.id })
      }
      unmatched.push(link)
      continue
    }
    let group = groupMap.get(candidate.key)
    if (!group) {
      group = makeGroup({
        key: candidate.key,
        title: candidate.title || link.projectTitle || '项目',
        itemId: candidate.itemId,
        customSectionId: candidate.customSectionId,
        matchedBy,
        links: [],
      })
      groupMap.set(candidate.key, group)
    }
    group.links.push(link)
  }

  const groups = []
  for (const candidate of candidates) {
    const group = groupMap.get(candidate.key)
    if (!group || !group.links.length) continue
    group.labels = group.links.map((l) => l.label).filter(Boolean)
    group.compactText = group.labels.join(' · ')
    groups.push(group)
    if (group.itemId) {
      if (!Array.isArray(byItemId[group.itemId])) byItemId[group.itemId] = []
      byItemId[group.itemId].push(...group.links)
    }
    if (group.title) {
      if (!Array.isArray(byProjectTitle[group.title])) byProjectTitle[group.title] = []
      byProjectTitle[group.title].push(...group.links)
    }
  }
  const unmatchedGroup = makeGroup({
    key: 'unmatched',
    title: '作品链接',
    matchedBy: 'none',
    unmatched: true,
    links: unmatched,
  })
  const matchedCount = groups.reduce((n, g) => n + g.links.length, 0)
  return {
    groups,
    unmatchedGroup,
    unmatched,
    byItemId,
    byProjectTitle,
    warnings,
    linkCount: normalized.length,
    matchedCount,
    unmatchedCount: unmatched.length,
  }
}

function escapeHtml(value) {
  return toText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, '&#96;')
}

function normalizeMode(mode) {
  return mode === 'full' || mode === 'labels-only' || mode === 'compact' ? mode : 'compact'
}

function shortenUrlForDisplay(url) {
  const s = toText(url).replace(/^https?:\/\//i, '')
  return s.length <= 44 ? s : `${s.slice(0, 41)}…`
}

function renderAnchorHtml(link, mode) {
  if (!link || typeof link !== 'object') return ''
  const url = isSafeHttpUrl(link.url) ? link.url.trim() : ''
  if (!url) return ''
  const type = LINK_TYPES.includes(link.type) ? link.type : 'custom'
  const label = cleanInline(link.label, LINK_LIMITS.labelMaxLength) || defaultLabelForType(type) || '链接'
  const id = cleanId(link.id)
  const title = mode === 'full' ? url : label
  const urlSpan = mode === 'full' ? `<span class="resume-link-url">${escapeHtml(shortenUrlForDisplay(url))}</span>` : ''
  return `<a class="resume-link" href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer"${id ? ` data-link-id="${escapeAttr(id)}"` : ''} data-link-type="${escapeAttr(type)}" title="${escapeAttr(title)}">${escapeHtml(label)}</a>${urlSpan}`
}

function renderGroupHtml(group, options) {
  if (!group || !Array.isArray(group.links) || !group.links.length) return ''
  const mode = normalizeMode(options.mode)
  const anchors = group.links.map((link) => renderAnchorHtml(link, mode)).filter(Boolean)
  if (!anchors.length) return ''
  const showTitle = options.includeProjectTitles !== false && Boolean(group.title)
  const title = group.unmatched ? (options.unmatchedTitle || '作品链接') : group.title
  const classes = ['resume-link-group']
  if (group.unmatched) classes.push('resume-link-group-unmatched')
  const attrs = [
    `class="${escapeAttr(classes.join(' '))}"`,
    `data-link-group="${escapeAttr(group.key || '')}"`,
  ]
  if (group.itemId) attrs.push(`data-project-item-id="${escapeAttr(group.itemId)}"`)
  if (group.customSectionId) attrs.push(`data-custom-section="${escapeAttr(group.customSectionId)}"`)
  const titleHtml = showTitle ? `<span class="resume-link-group-title">${escapeHtml(title)}</span>` : ''
  return `<div ${attrs.join(' ')}>${titleHtml}<span class="resume-link-list">${anchors.join('<span class="resume-link-sep" aria-hidden="true"> · </span>')}</span></div>`
}

function renderGroupingHtml(grouping, options = {}) {
  const mode = normalizeMode(options.mode)
  const parts = []
  const groups = Array.isArray(grouping.groups) ? grouping.groups : []
  for (const group of groups) {
    const html = renderGroupHtml(group, { ...options, mode })
    if (html) parts.push(html)
  }
  const unmatched = grouping.unmatchedGroup
  if (unmatched && Array.isArray(unmatched.links) && unmatched.links.length) {
    const html = renderGroupHtml(unmatched, { ...options, mode })
    if (html) parts.push(html)
  }
  if (!parts.length) return ''
  const classes = ['resume-links', `resume-links-${mode}`]
  if (options.className) classes.push(String(options.className))
  return `<div class="${escapeAttr(classes.join(' '))}" data-link-mode="${escapeAttr(mode)}">${parts.join('')}</div>`
}

function resolveGrouping(input, options = {}) {
  if (input && typeof input === 'object' && !Array.isArray(input) && Array.isArray(input.groups) && Array.isArray(input.unmatched)) {
    return input
  }
  let content = options.content || null
  let links = []
  if (Array.isArray(input)) {
    links = input
  } else if (input && typeof input === 'object') {
    if (Array.isArray(input.links)) {
      links = input.links
      if (!content) content = input
    } else if (input.content && Array.isArray(input.content.links)) {
      content = input.content
      links = input.content.links
    }
  }
  return groupLinksByProject(links, content || {})
}

function planGroup(group, mode) {
  if (!group) return null
  const links = Array.isArray(group.links) ? group.links : []
  const labels = links.map((l) => (l && l.label) || '').filter(Boolean)
  const text = labels.join(' · ')
  const estimatedLines = mode === 'full'
    ? Math.max(1, links.length)
    : Math.max(1, Math.ceil(text.length / (mode === 'labels-only' ? 30 : 24)))
  return {
    key: group.key,
    title: group.unmatched ? '作品链接' : group.title,
    itemId: group.itemId || '',
    customSectionId: group.customSectionId || '',
    unmatched: Boolean(group.unmatched),
    matchedBy: group.matchedBy || 'none',
    links,
    labels,
    text,
    compactText: text,
    estimatedLines,
  }
}

/**
 * 紧凑链接方案：mode = full（标签+短地址）| compact（按项目合并标签行）| labels-only（最紧凑标签行）。
 * 输入可为链接数组、content（含 links）或 groupLinksByProject 结果。
 * 返回 { mode, groups, unmatched, allGroups, linkCount, visibleUrlCount, estimatedLines, html, warnings }。
 */
export function compactLinkPlan(input, options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const mode = normalizeMode(opts.mode)
  const grouping = resolveGrouping(input, opts)
  const groups = grouping.groups.map((g) => planGroup(g, mode)).filter(Boolean)
  const unmatchedPlan = grouping.unmatched.length ? planGroup(grouping.unmatchedGroup, mode) : null
  const allGroups = unmatchedPlan ? [...groups, ...(Array.isArray(unmatchedPlan.links) && unmatchedPlan.links.length ? [unmatchedPlan] : [])] : groups
  const estimatedLines = allGroups.reduce((n, g) => n + (g.estimatedLines || 0), 0)
  return {
    mode,
    groups,
    unmatched: unmatchedPlan ? unmatchedPlan.links : [],
    allGroups,
    linkCount: grouping.linkCount,
    matchedCount: grouping.matchedCount,
    unmatchedCount: grouping.unmatchedCount,
    visibleUrlCount: mode === 'full' ? allGroups.reduce((n, g) => n + g.links.length, 0) : 0,
    estimatedLines,
    html: renderGroupingHtml(grouping, { ...opts, mode }),
    warnings: grouping.warnings,
  }
}

/**
 * 渲染安全 HTML（真实 <a href>，仅 http/https，转义全部文本/属性）。
 * options:
 *  - content: 用于按项目分组的简历内容（含 items/customSections）
 *  - mode: 'full' | 'compact'(默认) | 'labels-only'
 *  - projectId/itemId: 只渲染该项目下的链接（不重复输出项目标题）
 *  - onlyUnmatched / section:'unmatched': 只渲染“作品链接”行
 *  - includeProjectTitles: 是否输出项目标题（默认：未指定 projectId 时为 true，指定 projectId 时为 false）
 *  - unmatchedTitle: 默认“作品链接”
 *  - className: 追加到外层 .resume-links 的类名
 */
export function renderLinksHtml(input, options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const grouping = resolveGrouping(input, opts)
  const mode = normalizeMode(opts.mode)
  const projectId = opts.projectId || opts.itemId || ''
  const onlyUnmatched = Boolean(opts.onlyUnmatched) || opts.section === 'unmatched'
  const includeProjectTitles = opts.includeProjectTitles !== undefined ? Boolean(opts.includeProjectTitles) : !projectId
  let groups = grouping.groups
  let unmatchedGroup = grouping.unmatchedGroup
  if (onlyUnmatched) {
    groups = []
  } else if (projectId) {
    groups = groups.filter((g) => g.itemId === projectId || g.key === `item:${projectId}` || g.key.endsWith(`:${projectId}`))
    unmatchedGroup = makeGroup({ key: 'unmatched', title: '作品链接', matchedBy: 'none', unmatched: true, links: [] })
  } else if (opts.section === 'matched') {
    unmatchedGroup = makeGroup({ key: 'unmatched', title: '作品链接', matchedBy: 'none', unmatched: true, links: [] })
  }
  return renderGroupingHtml({ ...grouping, groups, unmatchedGroup }, {
    ...opts,
    mode,
    includeProjectTitles,
    unmatchedTitle: opts.unmatchedTitle || '作品链接',
  })
}

export function renderLinkHtml(link, options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const mode = normalizeMode(opts.mode)
  const html = renderAnchorHtml(link, mode)
  if (!html) return ''
  if (opts.wrap === false) return html
  return `<span class="resume-link-list">${html}</span>`
}

export function renderProjectLinksHtml(content, itemId, options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  return renderLinksHtml(content, {
    ...opts,
    content,
    projectId: itemId,
    includeProjectTitles: opts.includeProjectTitles === undefined ? false : opts.includeProjectTitles,
  })
}

export function renderUnmatchedLinksHtml(content, options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  return renderLinksHtml(content, {
    ...opts,
    content,
    onlyUnmatched: true,
    includeProjectTitles: opts.includeProjectTitles === undefined ? true : opts.includeProjectTitles,
  })
}

export default {
  LINK_TYPES,
  LINK_TYPE_LABELS,
  LINK_TYPE_OPTIONS,
  LINK_LIMITS,
  LINK_ERROR_CODES,
  generateLinkId,
  defaultLabelForType,
  isSafeHttpUrl,
  normalizeLinkUrl,
  inferLinkType,
  validateLink,
  normalizeLink,
  normalizeLinks,
  normalizeLinksReport,
  validateLinks,
  createLink,
  updateLink,
  removeLink,
  resolveLinksForUpdate,
  groupLinksByProject,
  compactLinkPlan,
  renderLinksHtml,
  renderLinkHtml,
  renderProjectLinksHtml,
  renderUnmatchedLinksHtml,
}

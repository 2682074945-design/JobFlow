// JobFlow — 简历正文行内格式：独立加粗/下划线、兼容旧 [[重点]] 标记
// 存储仍为纯字符串：旧 [[文本]] = 加粗+下划线；新 [[b:文本]] / [[u:文本]] / [[bu:文本]] / [[h:文本]]（[[h:...]]=小标题角色）
// 编辑器与预览之间通过纯文本偏移映射，不要求用户看到或输入标记。
import { normalizeRadicalText } from './resume-layout.js'

export const FMT_BOLD = 'bold'
export const FMT_UNDERLINE = 'underline'

const MARKER_RE = /\[\[([^\]\n]+)\]\]/g
const horizontalSpace = /[\p{Zs}\t]/u
const numberOrSymbol = /[\d\p{P}\p{S}]/u
const han = /\p{Script=Han}/u

function makeCellsFromPlain(text, startRawIndex, flags) {
  const cells = []
  for (let i = 0; i < text.length; i += 1) {
    cells.push({
      ch: text[i],
      bold: Boolean(flags && flags.bold),
      underline: Boolean(flags && flags.underline),
      legacy: Boolean(flags && flags.legacy),
      lead: Boolean(flags && flags.lead),
      rawIndex: startRawIndex + i,
    })
  }
  return cells
}

/** 解析一行文本为逐字符格式单元；plain 偏移与 rawIndex 一一对应（不含标记字符） */
export function parseFormatting(raw) {
  const source = String(raw === null || raw === undefined ? '' : raw)
  const cells = []
  let cursor = 0
  let plainIndex = 0
  let match
  MARKER_RE.lastIndex = 0
  while ((match = MARKER_RE.exec(source))) {
    const before = source.slice(cursor, match.index)
    if (before) {
      cells.push(...makeCellsFromPlain(before, plainIndex, null))
      plainIndex += before.length
    }
    const inner = match[1]
    let flags = { bold: true, underline: true, legacy: true, lead: false }
    let text = inner
    if (inner.startsWith('bu:')) {
      flags = { bold: true, underline: true, legacy: false, lead: false }
      text = inner.slice(3)
    } else if (inner.startsWith('h:')) {
      flags = { bold: true, underline: false, legacy: false, lead: true }
      text = inner.slice(2)
    } else if (inner.startsWith('b:')) {
      flags = { bold: true, underline: false, legacy: false, lead: false }
      text = inner.slice(2)
    } else if (inner.startsWith('u:')) {
      flags = { bold: false, underline: true, legacy: false, lead: false }
      text = inner.slice(2)
    }
    if (text) {
      cells.push(...makeCellsFromPlain(text, plainIndex, flags))
      plainIndex += text.length
    }
    cursor = match.index + match[0].length
  }
  const rest = source.slice(cursor)
  if (rest) {
    cells.push(...makeCellsFromPlain(rest, plainIndex, null))
    plainIndex += rest.length
  }
  return cells
}

export function plainFromFormatting(raw) {
  return parseFormatting(raw).map((cell) => cell.ch).join('')
}

/** 将逐字符格式单元序列化回字符串；保持旧 [[文本]] 片段为旧格式，新增格式用 b/u/bu 前缀 */
export function serializeFormatting(cells) {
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
    if (!first.bold && !first.underline && !first.lead) {
      out += text
    } else if (first.lead && first.bold && !first.underline && !first.legacy) {
      out += `[[h:${text}]]`
    } else if (first.bold && first.underline && first.legacy) {
      out += `[[${text}]]`
    } else if (first.bold && first.underline) {
      out += `[[bu:${text}]]`
    } else if (first.bold) {
      out += `[[b:${text}]]`
    } else {
      out += `[[u:${text}]]`
    }
    i = j
  }
  return out
}

export function formatFlagsForRange(raw, start, end) {
  const cells = parseFormatting(raw)
  const s = Math.max(0, Math.min(cells.length, Number(start) || 0))
  const e = Math.max(s, Math.min(cells.length, Number(end) || 0))
  if (s >= e) return { empty: true, bold: false, underline: false, mixedBold: false, mixedUnderline: false, lead: false, focus: false, mixedLead: false, mixedFocus: false }
  const slice = cells.slice(s, e)
  const isLead = (cell) => Boolean(cell.lead && cell.bold && !cell.underline && !cell.legacy)
  const isFocus = (cell) => Boolean(cell.bold && cell.underline && !cell.lead)
  const allBold = slice.every((cell) => cell.bold)
  const allUnderline = slice.every((cell) => cell.underline)
  const anyBold = slice.some((cell) => cell.bold)
  const anyUnderline = slice.some((cell) => cell.underline)
  const allLead = slice.every(isLead)
  const anyLead = slice.some(isLead)
  const allFocus = slice.every(isFocus)
  const anyFocus = slice.some(isFocus)
  return {
    empty: false,
    bold: allBold,
    underline: allUnderline,
    mixedBold: anyBold && !allBold,
    mixedUnderline: anyUnderline && !allUnderline,
    lead: allLead,
    focus: allFocus,
    mixedLead: anyLead && !allLead,
    mixedFocus: anyFocus && !allFocus,
  }
}

/** 对 [start, end) 范围的纯文本偏移切换独立加粗或下划线；已全部开启则关闭，否则开启 */
export function toggleFormatRange(raw, start, end, key) {
  if (key !== FMT_BOLD && key !== FMT_UNDERLINE) return { raw: String(raw ?? ''), changed: false, active: false }
  const cells = parseFormatting(raw)
  const s = Math.max(0, Math.min(cells.length, Number(start) || 0))
  const e = Math.max(s, Math.min(cells.length, Number(end) || 0))
  if (s >= e) return { raw: String(raw ?? ''), changed: false, active: false }
  const allActive = cells.slice(s, e).every((cell) => Boolean(cell[key]))
  for (let i = s; i < e; i += 1) {
    cells[i] = { ...cells[i], [key]: !allActive, legacy: false, lead: false }
  }
  return { raw: serializeFormatting(cells), changed: true, active: !allActive }
}

/** 切换 [start, end) 范围的语义角色：lead=小标题（[[h:]]），focus=重点（[[bu:]]）；点击已激活角色则取消为普通文字 */
export function toggleRoleFormat(raw, start, end, role) {
  if (role !== 'lead' && role !== 'focus') return { raw: String(raw ?? ''), changed: false, active: false }
  const cells = parseFormatting(raw)
  const s = Math.max(0, Math.min(cells.length, Number(start) || 0))
  const e = Math.max(s, Math.min(cells.length, Number(end) || 0))
  if (s >= e) return { raw: String(raw ?? ''), changed: false, active: false }
  const slice = cells.slice(s, e)
  const isLead = (c) => Boolean(c.lead && c.bold && !c.underline && !c.legacy)
  const isFocus = (c) => Boolean(c.bold && c.underline && !c.lead)
  const allActive = role === 'lead' ? slice.every(isLead) : slice.every(isFocus)
  const active = !allActive
  for (let i = s; i < e; i += 1) {
    if (active) {
      cells[i] = role === 'lead'
        ? { ...cells[i], bold: true, underline: false, legacy: false, lead: true }
        : { ...cells[i], bold: true, underline: true, legacy: false, lead: false }
    } else {
      cells[i] = { ...cells[i], bold: false, underline: false, legacy: false, lead: false }
    }
  }
  return { raw: serializeFormatting(cells), changed: true, active }
}

export function clearFormatRange(raw, start, end) {
  const cells = parseFormatting(raw)
  const s = Math.max(0, Math.min(cells.length, Number(start) || 0))
  const e = Math.max(s, Math.min(cells.length, Number(end) || 0))
  if (s >= e) return { raw: String(raw ?? ''), changed: false }
  let changed = false
  for (let i = s; i < e; i += 1) {
    if (cells[i].bold || cells[i].underline || cells[i].legacy || cells[i].lead) {
      cells[i] = { ...cells[i], bold: false, underline: false, legacy: false, lead: false }
      changed = true
    }
  }
  return { raw: changed ? serializeFormatting(cells) : String(raw ?? ''), changed }
}

/** 在纯文本偏移处把带格式的一行拆成两行（用于回车新增一行，保留两侧格式） */
export function splitFormattedLine(raw, plainOffset) {
  const cells = parseFormatting(raw)
  const offset = Math.max(0, Math.min(cells.length, Number(plainOffset) || 0))
  return [serializeFormatting(cells.slice(0, offset)), serializeFormatting(cells.slice(offset))]
}

function shouldDropResumeSpace(previous, next) {
  if (!previous || !next) return true
  if (previous === '\n' || next === '\n' || previous === '\r' || next === '\r') return true
  // English demo keeps normal Latin spacing; the default Chinese workbench keeps its typography rules.
  if (typeof globalThis !== 'undefined' && globalThis.__JOBFLOW_EN__ === true) return false
  if (numberOrSymbol.test(previous) || numberOrSymbol.test(next)) return true
  if (han.test(previous) && han.test(next)) return true
  const prevLatin = /[A-Za-z0-9%]/.test(previous)
  const nextLatin = /[A-Za-z0-9%]/.test(next)
  if ((han.test(previous) && nextLatin) || (prevLatin && han.test(next))) return true
  return false
}

function normalizeCellsForDisplay(cells) {
  const out = []
  let index = 0
  while (index < cells.length) {
    const cell = cells[index]
    if (!horizontalSpace.test(cell.ch)) {
      out.push({ ...cell, ch: normalizeRadicalText(cell.ch) })
      index += 1
      continue
    }
    let nextIndex = index + 1
    while (nextIndex < cells.length && horizontalSpace.test(cells[nextIndex].ch)) nextIndex += 1
    const previous = out.length ? out[out.length - 1].ch : ''
    const next = nextIndex < cells.length ? normalizeRadicalText(cells[nextIndex].ch) : ''
    if (!shouldDropResumeSpace(previous, next)) out.push({ ...cell, ch: ' ' })
    index = nextIndex
  }
  return out
}

// 行首连续「仅加粗」（非下划线/非旧重点）片段视为小标题；小标题与正文间的字面空格移除，由 CSS margin 统一留白
function classifyLeadingSubtitle(cells, opts = {}) {
  const dropBoundarySpace = opts.dropBoundarySpace !== false
  let lastBold = -1
  let i = 0
  while (i < cells.length) {
    const cell = cells[i]
    if (cell.bold && !cell.underline && !cell.legacy) {
      lastBold = i
      i += 1
      continue
    }
    if (horizontalSpace.test(cell.ch) && lastBold >= 0) {
      let j = i + 1
      while (j < cells.length && horizontalSpace.test(cells[j].ch)) j += 1
      if (j < cells.length && cells[j].bold && !cells[j].underline && !cells[j].legacy) {
        i = j
        continue
      }
    }
    break
  }
  if (lastBold < 0) return cells.map((cell) => ({ ...cell, role: cell.lead && cell.bold && !cell.underline && !cell.legacy ? 'subtitle' : 'body' }))
  if (!dropBoundarySpace) {
    return cells.map((cell, idx) => {
      const explicitLead = cell.lead && cell.bold && !cell.underline && !cell.legacy
      if (idx <= lastBold || explicitLead) return { ...cell, role: 'subtitle', bold: true, underline: false }
      return { ...cell, role: 'body' }
    })
  }
  let end = lastBold + 1
  while (end < cells.length && horizontalSpace.test(cells[end].ch)) end += 1
  const out = []
  for (let k = 0; k <= lastBold; k += 1) out.push({ ...cells[k], role: 'subtitle', bold: true, underline: false, legacy: false })
  for (let k = end; k < cells.length; k += 1) out.push({ ...cells[k], role: 'body' })
  // 显式 [[h:...]] 小标题若出现在正文中间，也应保持小标题角色
  const merged = out.map((cell) => (cell.role === 'body' && cell.lead && cell.bold && !cell.underline && !cell.legacy ? { ...cell, role: 'subtitle', underline: false, legacy: false } : cell))
  return merged
}

function labelBounds(plain) {
  const match = plain.match(/^(.{1,28}?)[：:]\s*(.+)$/)
  if (!match || /^https?:\/\//i.test(plain)) return null
  const labelLen = match[1].length
  let contentStart = labelLen + 1
  while (contentStart < plain.length && /\s/.test(plain[contentStart])) contentStart += 1
  if (contentStart >= plain.length) return null
  return { labelLen, contentStart }
}

/** 预览展示模型：应用旧版空格规范化 + 标签规则（隐藏标签后的冒号），同时保留纯文本↔原始字符映射 */
export function buildPreviewDisplay(raw) {
  const parsed = parseFormatting(raw)
  const normalized = normalizeCellsForDisplay(parsed)
  const plain = normalized.map((cell) => cell.ch).join('')
  const bounds = labelBounds(plain)
  let displayCells = []
  if (bounds) {
    for (let i = 0; i < bounds.labelLen; i += 1) displayCells.push({ ...normalized[i], role: 'label' })
    for (let i = bounds.contentStart; i < normalized.length; i += 1) {
      const cell = normalized[i]
      const explicitLead = cell.lead && cell.bold && !cell.underline && !cell.legacy
      displayCells.push({ ...cell, role: explicitLead ? 'subtitle' : 'body' })
    }
  } else {
    displayCells = classifyLeadingSubtitle(normalized)
  }
  const displayText = displayCells.map((cell) => cell.ch).join('')
  return {
    raw: String(raw ?? ''),
    plain,
    displayText,
    cells: displayCells,
    hasLabel: Boolean(bounds),
    labelText: bounds ? plain.slice(0, bounds.labelLen) : '',
    contentText: bounds ? plain.slice(bounds.contentStart) : displayText,
  }
}

/** 编辑区展示模型：原样显示原始纯文本（包含标签后的冒号），不折叠空格，便于直接编辑原文 */
export function buildEditorDisplay(raw) {
  const cells = parseFormatting(raw)
  const plain = cells.map((cell) => cell.ch).join('')
  const bounds = labelBounds(plain)
  const labelEnd = bounds ? bounds.contentStart : 0
  const out = []
  for (let i = 0; i < Math.min(labelEnd, cells.length); i += 1) out.push({ ...cells[i], role: 'label' })
  const rest = classifyLeadingSubtitle(cells.slice(labelEnd), { dropBoundarySpace: false })
  for (const cell of rest) out.push(cell)
  return {
    raw: String(raw ?? ''),
    plain,
    displayText: plain,
    cells: out,
    hasLabel: Boolean(bounds),
    labelEnd,
  }
}

/** 行内格式化展示（不应用标签规则，用于页头自定义信息等非正文行） */
export function buildInlineDisplay(raw) {
  const parsed = parseFormatting(raw)
  const normalized = normalizeCellsForDisplay(parsed)
  const displayCells = normalized.map((cell) => ({ ...cell, role: 'body' }))
  return {
    raw: String(raw ?? ''),
    plain: parsed.map((cell) => cell.ch).join(''),
    displayText: displayCells.map((cell) => cell.ch).join(''),
    cells: displayCells,
    hasLabel: false,
  }
}

/** 将展示字符按相同角色与格式合并为 run（供预览/编辑区生成 DOM） */
export function formatRuns(cells) {
  const runs = []
  let i = 0
  while (i < cells.length) {
    const first = cells[i]
    const key = `${first.role || 'body'}|${first.bold ? 1 : 0}${first.underline ? 1 : 0}${first.legacy ? 1 : 0}${first.lead ? 1 : 0}`
    let j = i + 1
    let text = first.ch
    while (j < cells.length) {
      const cell = cells[j]
      const k = `${cell.role || 'body'}|${cell.bold ? 1 : 0}${cell.underline ? 1 : 0}${cell.legacy ? 1 : 0}${cell.lead ? 1 : 0}`
      if (k !== key) break
      text += cell.ch
      j += 1
    }
    runs.push({
      text,
      role: first.role || 'body',
      bold: Boolean(first.bold),
      underline: Boolean(first.underline),
      legacy: Boolean(first.legacy),
      lead: Boolean(first.lead),
      rawStart: first.rawIndex,
      rawEnd: cells[j - 1].rawIndex + 1,
    })
    i = j
  }
  return runs
}

/** 预览展示偏移 → 原始纯文本偏移范围 */
export function previewDisplayRangeToRaw(raw, displayStart, displayEnd) {
  const model = buildPreviewDisplay(raw)
  const len = model.cells.length
  const s = Math.max(0, Math.min(len, Number(displayStart) || 0))
  const e = Math.max(s, Math.min(len, Number(displayEnd) || 0))
  if (s >= e) return { start: 0, end: 0, empty: true }
  const start = model.cells[s].rawIndex
  const end = model.cells[e - 1].rawIndex + 1
  return { start, end, empty: false }
}

/** 原始纯文本偏移范围 → 预览展示偏移（用于切换格式后恢复选区） */
export function rawRangeToPreviewDisplay(raw, rawStart, rawEnd) {
  const model = buildPreviewDisplay(raw)
  let first = -1
  let last = -1
  for (let i = 0; i < model.cells.length; i += 1) {
    const cell = model.cells[i]
    if (cell.rawIndex >= rawStart && cell.rawIndex < rawEnd) {
      if (first < 0) first = i
      last = i
    }
  }
  if (first < 0 || last < 0) return null
  return { start: first, end: last + 1 }
}

export default {
  parseFormatting,
  plainFromFormatting,
  serializeFormatting,
  formatFlagsForRange,
  toggleFormatRange,
  toggleRoleFormat,
  clearFormatRange,
  splitFormattedLine,
  buildPreviewDisplay,
  buildEditorDisplay,
  buildInlineDisplay,
  formatRuns,
  previewDisplayRangeToRaw,
  rawRangeToPreviewDisplay,
}

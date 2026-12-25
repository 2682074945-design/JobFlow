// JobFlow — 简历分页检测、链接紧凑与 S06 本地排版压缩建议
// 纯函数；无 DOM 时基于 estimateResumeLoad 估算，有 DOM 时由调用方注入同步 measure 函数。
// 原则：只给出 compactPlan 建议，不自动改 layout、不删除任何内容；压缩顺序 间距→行距→页边距→字号，不低于 LAYOUT_LIMITS 可读下限。

import {
  A4_HEIGHT_PX,
  DEFAULT_LAYOUT,
  estimateResumeHeightPx,
  normalizeLayout,
  tightenLayoutOnce,
} from './resume-layout.js'
import { compactLinkPlan } from './resume-links.js'

export const PAGE_TOLERANCE_PX = 1.5
export const LINK_MODES = Object.freeze(['full', 'compact', 'labels-only'])

function round1(value) {
  return Math.round(Number(value) * 10) / 10
}

function normalizeLinkMode(mode) {
  return LINK_MODES.includes(mode) ? mode : 'compact'
}

function getLinks(content) {
  return content && typeof content === 'object' && Array.isArray(content.links) ? content.links : []
}

function lineHeightPxOf(layout) {
  const l = normalizeLayout(layout)
  const spacing = l.spacing === undefined ? 1 : l.spacing
  return Math.max(1, l.fontSize * (96 / 72) * l.lineHeight * spacing)
}

/** 估算链接区域高度：按 compactLinkPlan 的行数乘以当前行高。 */
function estimateLinkHeightPx(content, layout, linkMode) {
  const links = getLinks(content)
  const mode = normalizeLinkMode(linkMode)
  const plan = compactLinkPlan({ links }, { mode, content: content || {} })
  const linePx = lineHeightPxOf(layout)
  return {
    lines: plan.estimatedLines,
    heightPx: round1(plan.estimatedLines * linePx * 0.92),
    plan,
  }
}

/** 无 DOM 时估算内容总高度（px）：正文估算 + 链接行高度。 */
export function estimateContentHeightPx(content, layout, options = {}) {
  const l = normalizeLayout(layout || (content && content.layout) || DEFAULT_LAYOUT)
  const mode = normalizeLinkMode(options.linkMode)
  const base = estimateResumeHeightPx(content || {}, l)
  const link = estimateLinkHeightPx(content || {}, l, mode)
  return round1(base + link.heightPx)
}

function parseMeasureResult(result, fallbackPageHeightPx) {
  if (typeof result === 'number' && Number.isFinite(result)) {
    return { contentHeightPx: result, pageHeightPx: fallbackPageHeightPx }
  }
  if (result && typeof result === 'object') {
    const rawHeight = result.contentHeightPx ?? result.height ?? result.contentHeight
    const rawPage = result.pageHeightPx ?? result.a4HeightPx ?? result.pageHeight
    const height = Number(rawHeight)
    const page = Number(rawPage)
    if (Number.isFinite(height)) {
      return {
        contentHeightPx: height,
        pageHeightPx: Number.isFinite(page) && page > 0 ? page : fallbackPageHeightPx,
      }
    }
  }
  return null
}

function callMeasure(measure, payload) {
  try {
    const result = measure(payload)
    if (result && typeof result.then === 'function') return null
    return parseMeasureResult(result, payload.pageHeightPx)
  } catch {
    return null
  }
}

function sameLayout(a, b) {
  return a.fontSize === b.fontSize
    && a.lineHeight === b.lineHeight
    && a.marginMm === b.marginMm
    && (a.spacing === undefined ? 1 : a.spacing) === (b.spacing === undefined ? 1 : b.spacing)
}

function createMeasurementContext({ content, layout, measure, linkMode }) {
  const baseLayout = normalizeLayout(layout || (content && content.layout) || DEFAULT_LAYOUT)
  const baseLinkMode = normalizeLinkMode(linkMode)
  let pageHeightPx = A4_HEIGHT_PX
  let baseContentHeightPx = null
  let measureKind = 'estimate'
  let scale = 1

  if (measure && typeof measure === 'object') {
    const parsed = parseMeasureResult(measure, pageHeightPx)
    if (parsed) {
      pageHeightPx = parsed.pageHeightPx
      baseContentHeightPx = parsed.contentHeightPx
      measureKind = 'object'
    }
  }
  if (typeof measure === 'function') {
    measureKind = 'function'
    const parsed = callMeasure(measure, { content, layout: baseLayout, linkMode: baseLinkMode, pageHeightPx })
    if (parsed) {
      pageHeightPx = parsed.pageHeightPx
      baseContentHeightPx = parsed.contentHeightPx
    } else {
      measureKind = 'estimate'
    }
  }

  const baseEstimate = estimateContentHeightPx(content || {}, baseLayout, { linkMode: baseLinkMode })
  if (baseContentHeightPx === null) baseContentHeightPx = baseEstimate
  if (measureKind === 'object' && baseEstimate > 0) {
    scale = baseContentHeightPx / baseEstimate
  }

  const heightAt = (layoutOverride, linkModeOverride) => {
    const l = normalizeLayout(layoutOverride || baseLayout)
    const m = normalizeLinkMode(linkModeOverride || baseLinkMode)
    if (measureKind === 'function') {
      const parsed = callMeasure(measure, { content, layout: l, linkMode: m, pageHeightPx })
      if (parsed) {
        return { contentHeightPx: parsed.contentHeightPx, pageHeightPx: parsed.pageHeightPx || pageHeightPx, layout: l, linkMode: m }
      }
      return { contentHeightPx: estimateContentHeightPx(content || {}, l, { linkMode: m }), pageHeightPx, layout: l, linkMode: m }
    }
    if (measureKind === 'object') {
      if (sameLayout(l, baseLayout) && m === baseLinkMode) {
        return { contentHeightPx: baseContentHeightPx, pageHeightPx, layout: l, linkMode: m }
      }
      const est = estimateContentHeightPx(content || {}, l, { linkMode: m }) * scale
      return { contentHeightPx: round1(est), pageHeightPx, layout: l, linkMode: m }
    }
    return { contentHeightPx: estimateContentHeightPx(content || {}, l, { linkMode: m }), pageHeightPx, layout: l, linkMode: m }
  }

  return { baseLayout, baseLinkMode, pageHeightPx, heightAt }
}

function metricsFromHeight(contentHeightPx, pageHeightPx, layout) {
  const overflowPx = Math.max(0, contentHeightPx - pageHeightPx)
  const overflow = contentHeightPx > pageHeightPx + PAGE_TOLERANCE_PX
  const pages = overflow ? Math.max(1, Math.ceil((contentHeightPx - 1) / pageHeightPx)) : 1
  const linePx = lineHeightPxOf(layout)
  return {
    pages,
    overflow,
    overflowPx: round1(overflowPx),
    overflowLines: overflowPx > 0 ? Math.ceil(overflowPx / linePx) : 0,
    pageHeightPx: round1(pageHeightPx),
    contentHeightPx: round1(contentHeightPx),
    lineHeightPx: round1(linePx),
  }
}

/**
 * 仅测量当前内容/版式的分页溢出情况。
 * measure 可为同步函数 ({content, layout, linkMode, pageHeightPx}) => number|{contentHeightPx,pageHeightPx}，
 * 或静态对象 {contentHeightPx, pageHeightPx}，或省略（按 estimateResumeLoad 估算）。
 */
export function measurePageOverflow({ content, layout, measure, linkMode } = {}) {
  const ctx = createMeasurementContext({ content, layout, measure, linkMode })
  const at = ctx.heightAt(ctx.baseLayout, ctx.baseLinkMode)
  const metrics = metricsFromHeight(at.contentHeightPx, at.pageHeightPx, at.layout)
  const linkInfo = estimateLinkHeightPx(content || {}, ctx.baseLayout, ctx.baseLinkMode)
  return {
    ...metrics,
    layout: ctx.baseLayout,
    linkMode: ctx.baseLinkMode,
    linkCount: linkInfo.plan.linkCount,
    linkLines: linkInfo.lines,
    linkHeightPx: linkInfo.heightPx,
    linkOverflow: Boolean(metrics.overflow && linkInfo.plan.linkCount > 0),
  }
}

/**
 * S06 本地排版压缩：按 间距→行距→页边距→字号 逐档收紧直到 fit 或到 LAYOUT_LIMITS 可读下限。
 * 返回 { layout, changed, fits, steps: [{key,from,to}], pages, overflow, overflowPx, overflowLines, pageHeightPx, contentHeightPx, linkMode }。
 */
export function suggestCompression({ content, layout, measure, linkMode } = {}) {
  const ctx = createMeasurementContext({ content, layout, measure, linkMode })
  let currentLayout = ctx.baseLayout
  let current = ctx.heightAt(currentLayout, ctx.baseLinkMode)
  const steps = []
  let guard = 0
  while (current.contentHeightPx > current.pageHeightPx + PAGE_TOLERANCE_PX && guard < 200) {
    guard += 1
    const tightened = tightenLayoutOnce(currentLayout)
    if (!tightened.changed) break
    currentLayout = tightened.layout
    current = ctx.heightAt(currentLayout, ctx.baseLinkMode)
    steps.push({ key: tightened.key, from: tightened.from, to: tightened.to })
  }
  const metrics = metricsFromHeight(current.contentHeightPx, current.pageHeightPx, currentLayout)
  return {
    layout: currentLayout,
    changed: steps.length > 0,
    fits: !metrics.overflow,
    steps,
    linkMode: ctx.baseLinkMode,
    ...metrics,
  }
}

function anchorTouchesLock(anchor, lock) {
  if (!lock || typeof lock !== 'object') return false
  const lockKind = lock.kind || (lock.anchor && lock.anchor.kind) || ''
  const lockAnchor = lock.anchor && typeof lock.anchor === 'object' ? lock.anchor : {}
  if (lockKind === 'link') return false
  if (lockKind === 'section') {
    const sid = lockAnchor.sectionId || lockAnchor.section || lock.sectionId || ''
    return Boolean(sid && sid === anchor.sectionId)
  }
  if (lockKind === 'item') {
    const itemId = lockAnchor.itemId || lock.itemId || ''
    return Boolean(itemId && itemId === anchor.itemId)
  }
  if (lockKind === 'field') {
    const targetId = lockAnchor.targetId || lock.targetId || ''
    if (targetId) return targetId === anchor.targetId
    if (lockAnchor.itemId && lockAnchor.itemId === anchor.itemId && lockAnchor.field === anchor.field) return true
    if (lockAnchor.sectionId && lockAnchor.sectionId === anchor.sectionId && lockAnchor.field === anchor.field) return true
    return false
  }
  if (lockKind === 'range') {
    const segs = Array.isArray(lockAnchor.segments) ? lockAnchor.segments : []
    return segs.some((seg) => {
      if (!seg || typeof seg !== 'object') return false
      if (seg.targetId && seg.targetId === anchor.targetId) return true
      if (anchor.itemId && seg.itemId && seg.itemId === anchor.itemId && seg.field === anchor.field) return true
      return false
    })
  }
  if (lockKind === 'resume') return true
  return false
}

function isAnchorLocked(anchor, locks) {
  if (!Array.isArray(locks) || !locks.length) return false
  return locks.some((lock) => anchorTouchesLock(anchor, lock))
}

function plainLine(line) {
  return String(line === null || line === undefined ? '' : line)
    .replace(/\[\[(?:b:|u:|bu:|h:)?([^\]\n]*)\]\]/g, '$1')
    .trim()
}

/**
 * 生成“可手动精简”的安全建议（不自动删除、不包含链接/结构字段/锁定内容）。
 * 返回 [{ anchor, reason }]；anchor 为 W5 规范 field 锚点。
 */
export function suggestTrims(content, options = {}) {
  const src = content && typeof content === 'object' ? content : {}
  const locks = Array.isArray(options.locks) ? options.locks : []
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 5
  const candidates = []

  const summaryLines = String(src.basic && src.basic.summary ? src.basic.summary : '').split(/\r?\n/)
  for (let lineIndex = 0; lineIndex < summaryLines.length; lineIndex += 1) {
    if (/\[\[h:/.test(String(summaryLines[lineIndex]))) continue
    const plain = plainLine(summaryLines[lineIndex])
    if (plain.length < 18) continue
    const anchor = { kind: 'field', targetId: `summary:${lineIndex}`, sectionId: 'summary', field: 'summary', lineIndex }
    if (isAnchorLocked(anchor, locks)) continue
    candidates.push({
      order: candidates.length,
      length: plain.length,
      anchor,
      reason: `个人优势第 ${lineIndex + 1} 行约 ${plain.length} 字，可精简重复表述；保留事实、数字、格式角色与锁定内容`,
    })
  }

  const items = Array.isArray(src.items) ? src.items : []
  for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
    const item = items[itemIndex]
    if (!item || typeof item !== 'object') continue
    const itemId = String(item.id || `item_${itemIndex + 1}`)
    const sectionId = ['experience', 'project', 'education'].includes(item.type) ? item.type : 'experience'
    const bullets = Array.isArray(item.bullets) ? item.bullets : []
    for (let lineIndex = 0; lineIndex < bullets.length; lineIndex += 1) {
      if (/\[\[h:/.test(String(bullets[lineIndex]))) continue
      const plain = plainLine(bullets[lineIndex])
      if (plain.length < 18) continue
      const anchor = {
        kind: 'field',
        targetId: `item:${itemId}:bullets:${lineIndex}`,
        itemId,
        sectionId,
        field: 'bullets',
        lineIndex,
      }
      if (isAnchorLocked(anchor, locks)) continue
      candidates.push({
        order: candidates.length,
        length: plain.length,
        anchor,
        reason: `该要点约 ${plain.length} 字，可精简重复表述；保留事实、数字、格式角色与锁定内容`,
      })
    }
  }

  return candidates
    .sort((a, b) => b.length - a.length || a.order - b.order)
    .slice(0, limit)
    .map(({ anchor, reason }) => ({ anchor, reason }))
}

/**
 * 分页检测 + 紧凑计划。
 * 返回 {
 *   pages, overflow, overflowPx, overflowLines, pageHeightPx, contentHeightPx,
 *   linkOverflow, compactPlan: { linkMode, layout?, trims? }, ...
 * }
 * compactPlan 只是建议：调用方（W1）不得在未显式 S06/手动操作时自动应用 layout。
 */
export function detectPagination({ content, layout, measure, linkMode, locks } = {}) {
  const ctx = createMeasurementContext({ content, layout, measure, linkMode })
  const baseAt = ctx.heightAt(ctx.baseLayout, ctx.baseLinkMode)
  const baseMetrics = metricsFromHeight(baseAt.contentHeightPx, baseAt.pageHeightPx, ctx.baseLayout)
  const links = getLinks(content)
  const linkInfo = estimateLinkHeightPx(content || {}, ctx.baseLayout, ctx.baseLinkMode)
  const currentMode = ctx.baseLinkMode
  let compactPlan

  if (!baseMetrics.overflow) {
    compactPlan = { linkMode: currentMode, trims: [] }
  } else {
    const modesToTry = currentMode === 'full'
      ? ['compact', 'labels-only']
      : (currentMode === 'compact' ? ['labels-only'] : [])
    let selectedMode = null
    if (links.length) {
      for (const mode of modesToTry) {
        const trial = ctx.heightAt(ctx.baseLayout, mode)
        const m = metricsFromHeight(trial.contentHeightPx, trial.pageHeightPx, ctx.baseLayout)
        if (!m.overflow) {
          selectedMode = mode
          break
        }
      }
    }
    if (selectedMode) {
      compactPlan = { linkMode: selectedMode, trims: [] }
    } else {
      const tightestMode = links.length ? 'labels-only' : currentMode
      const compressed = suggestCompression({ content, layout: ctx.baseLayout, measure, linkMode: tightestMode })
      const trims = compressed.fits ? [] : suggestTrims(content, { locks, limit: 5 })
      compactPlan = { linkMode: tightestMode, trims }
      if (compressed.changed) compactPlan.layout = compressed.layout
    }
  }

  return {
    ...baseMetrics,
    linkOverflow: Boolean(baseMetrics.overflow && linkInfo.plan.linkCount > 0),
    compactPlan,
    layout: ctx.baseLayout,
    linkMode: currentMode,
    linkCount: linkInfo.plan.linkCount,
    linkLines: linkInfo.lines,
    linkHeightPx: linkInfo.heightPx,
  }
}

export default {
  PAGE_TOLERANCE_PX,
  LINK_MODES,
  estimateContentHeightPx,
  measurePageOverflow,
  suggestCompression,
  suggestTrims,
  detectPagination,
}

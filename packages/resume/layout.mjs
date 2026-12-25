// 导入后自动排版：根据内容体量估算 A4 单页填充度，给出一组可读的初始版式参数
// 前端预览还会基于真实 DOM 高度做进一步微调；这里保证 API/演示模式的默认版式一致。
import { normalizeProfile, normalizeLayout, LAYOUT_LIMITS, LAYOUT_DEFAULTS } from '../shared/model.mjs'

export function hasResumeContent(profile) {
  const p = profile && typeof profile === 'object' ? profile : {}
  const basic = p.basic && typeof p.basic === 'object' ? p.basic : {}
  return Boolean(
    String(basic.name || '').trim()
    || String(basic.title || '').trim()
    || String(basic.summary || '').trim()
    || (Array.isArray(p.skills) && p.skills.length)
    || (Array.isArray(p.items) && p.items.length)
    || (Array.isArray(p.customSections) && p.customSections.some((sec) => sec && (sec.lines?.length || sec.items?.length || String(sec.title || '').trim())))
  )
}

export function estimateResumeLoad(profile) {
  const p = normalizeProfile(profile || {})
  const lineChars = 44
  const summaryLines = String(p.basic.summary || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const summaryLineCount = summaryLines.reduce(
    (sum, line) => sum + Math.max(1, Math.ceil(line.length / lineChars)),
    0
  )
  const summary = summaryLineCount
  const skills = p.skills.length ? Math.max(1, Math.ceil(p.skills.join('、').length / 52)) : 0
  const itemLines = p.items.reduce((sum, item) => {
    const heading = (item.title || item.org || item.role || item.start || item.end) ? 1 : 0
    const bullets = item.bullets.reduce(
      (n, bullet) => n + Math.max(1, Math.ceil(String(bullet).length / lineChars)),
      0
    )
    return sum + heading + bullets + 0.5
  }, 0)
  const customSectionLines = (Array.isArray(p.customSections) ? p.customSections : []).reduce((sum, sec) => {
    if (!sec || typeof sec !== 'object') return sum
    if (sec.kind === 'entries') {
      return sum + sec.items.reduce((n, item) => {
        const heading = (item.title || item.org || item.role || item.start || item.end) ? 1 : 0
        const bullets = item.bullets.reduce((b, bullet) => b + Math.max(1, Math.ceil(String(bullet).length / lineChars)), 0)
        return n + heading + bullets + 0.5
      }, 0)
    }
    return sum + sec.lines.reduce((n, line) => n + Math.max(1, Math.ceil(String(line).length / lineChars)), 0)
  }, 0)
  const header = (p.basic.name ? 1 : 0)
    + (p.basic.title ? 0.5 : 0)
    + ((p.customFields.length || p.basic.phone || p.basic.email || p.basic.location) ? 1 : 0)
    + 1.2
  return Math.round((header + summary + skills + itemLines + customSectionLines) * 10) / 10
}

const FIT_TIERS = [
  { max: 10, layout: { fontSize: 13, lineHeight: 1.65, marginMm: 14, spacing: 1.2 } },
  { max: 18, layout: { fontSize: 12, lineHeight: 1.55, marginMm: 13, spacing: 1.12 } },
  { max: 28, layout: { fontSize: 11, lineHeight: 1.45, marginMm: 11, spacing: 1.05 } },
  { max: 40, layout: { fontSize: 10, lineHeight: 1.38, marginMm: 10, spacing: 1 } },
  { max: 60, layout: { fontSize: 9.5, lineHeight: 1.3, marginMm: 9, spacing: 0.92 } },
  { max: 85, layout: { fontSize: 9, lineHeight: 1.24, marginMm: 8, spacing: 0.85 } },
  { max: Infinity, layout: { fontSize: 9, lineHeight: 1.2, marginMm: 8, spacing: 0.8 } }
]

export function autoFitLayoutForProfile(profile) {
  const p = profile && typeof profile === 'object' ? profile : {}
  const load = estimateResumeLoad(p)
  const tier = FIT_TIERS.find((entry) => load <= entry.max) || FIT_TIERS[FIT_TIERS.length - 1]
  return normalizeLayout({ ...tier.layout })
}

/* ---------- W6：分页/排版压缩共用的布局步进与高度估算（与 web/lib/resume-layout.js 同 API） ---------- */
export const A4_HEIGHT_PX = (297 * 96) / 25.4
export const A4_WIDTH_PX = (210 * 96) / 25.4
export const LAYOUT_SHRINK_ORDER = Object.freeze(['spacing', 'lineHeight', 'marginMm', 'fontSize'])

function roundLayoutValue(value) {
  return Math.round(value * 100) / 100
}

export function minReadableLayout() {
  return normalizeLayout({
    fontSize: LAYOUT_LIMITS.fontSize.min,
    lineHeight: LAYOUT_LIMITS.lineHeight.min,
    marginMm: LAYOUT_LIMITS.marginMm.min,
    spacing: LAYOUT_LIMITS.spacing.min,
  })
}

export function tightenLayoutOnce(input) {
  const layout = normalizeLayout(input)
  const spacing = layout.spacing === undefined ? 1 : layout.spacing
  const entries = [
    ['spacing', spacing, LAYOUT_LIMITS.spacing.min, LAYOUT_LIMITS.spacing.step],
    ['lineHeight', layout.lineHeight, LAYOUT_LIMITS.lineHeight.min, LAYOUT_LIMITS.lineHeight.step],
    ['marginMm', layout.marginMm, LAYOUT_LIMITS.marginMm.min, LAYOUT_LIMITS.marginMm.step],
    ['fontSize', layout.fontSize, LAYOUT_LIMITS.fontSize.min, LAYOUT_LIMITS.fontSize.step],
  ]
  for (const [key, current, min, step] of entries) {
    if (current > min + 1e-9) {
      const next = Math.max(min, roundLayoutValue(current - step))
      const nextLayout = normalizeLayout({ ...layout, [key]: next })
      if (nextLayout[key] === current) continue
      return { layout: nextLayout, changed: true, key, from: current, to: nextLayout[key] }
    }
  }
  return { layout, changed: false, key: null, from: null, to: null }
}

export function estimateResumeHeightPx(profile, layout, options = {}) {
  const p = profile && typeof profile === 'object' ? profile : {}
  const l = normalizeLayout(layout || p.layout || LAYOUT_DEFAULTS)
  const spacing = l.spacing === undefined ? 1 : l.spacing
  const load = estimateResumeLoad(p)
  const fontPx = l.fontSize * (96 / 72)
  const linePx = fontPx * l.lineHeight * spacing
  const marginPx = l.marginMm * (96 / 25.4) * 2
  const paddingPx = 20
  const extraHeightPx = Number.isFinite(Number(options.extraHeightPx)) ? Number(options.extraHeightPx) : 0
  return Math.max(0, Math.round((load * linePx * 0.92 + marginPx + paddingPx + extraHeightPx) * 10) / 10)
}

export default {
  hasResumeContent,
  estimateResumeLoad,
  autoFitLayoutForProfile,
  A4_HEIGHT_PX,
  A4_WIDTH_PX,
  LAYOUT_SHRINK_ORDER,
  minReadableLayout,
  tightenLayoutOnce,
  estimateResumeHeightPx,
}


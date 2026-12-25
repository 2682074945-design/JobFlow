// PDF 版面感知提取：按坐标/字号/字体/分栏/图形样式重建阅读顺序，保留粗体与下划线标记。
// 全程在内存中处理，不落盘、不联网；只提取文字与样式元数据，不读取/输出图片像素。
import { createRequire } from 'node:module'
import { normalizeCompatValue } from '../packages/resume/local-parser.mjs'

const BOLD_FONT_RE = /(?:bold|semibold|demi|heavy|black|extrabold|ultrabold)/i

/** 仅规范化 CJK 兼容/部首区字符用于识别与显示；保留原有数字、英文与标点。 */
export function normalizeCompatText(value) {
  // 复用本地解析器的 CJK 兼容/部首区归一（含 U+2E80–U+2EFF 部首变体 → 标准汉字）
  return normalizeCompatValue(value)
}

export function normalizeCompatMatch(value) {
  return normalizeMatchText(value)
}

function normalizeMatchText(value) {
  return normalizeCompatText(value).normalize('NFKC').replace(/[\s\u3000]+/g, '')
}

function buildPdfjsOptions() {
  return {
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0
  }
}

function multiplyMatrix(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5]
  ]
}

function transformPoint(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

function resolveFontMap(page, content, fontNames) {
  const names = Array.from(new Set(fontNames)).filter(Boolean)
  return Promise.all(names.map((name) => new Promise((resolve) => {
    let settled = false
    const done = (font) => {
      if (settled) return
      settled = true
      const fontName = font && typeof font.name === 'string' ? font.name : ''
      resolve([name, { name: fontName, bold: BOLD_FONT_RE.test(fontName || name) }])
    }
    const timer = setTimeout(() => done(null), 400)
    try {
      page.commonObjs.get(name, (font) => {
        clearTimeout(timer)
        done(font)
      })
    } catch {
      clearTimeout(timer)
      done(null)
    }
  }))).then((entries) => new Map(entries))
}

function collectUnderlineShapes(ops, OPS, pageWidth, pageHeight) {
  const shapes = []
  let ctm = [1, 0, 0, 1, 0, 0]
  const stack = []
  const addShape = (x0, y0, x1, y1) => {
    const w = Math.abs(x1 - x0)
    const h = Math.abs(y1 - y0)
    if (w < 4 || w > pageWidth * 0.98) return
    if (h > 2.6) return
    if (w / Math.max(h, 0.05) < 3) return
    const minY = Math.min(y0, y1)
    const maxY = Math.max(y0, y1)
    shapes.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), y: (minY + maxY) / 2, h })
  }
  for (let i = 0; i < ops.fnArray.length; i += 1) {
    const fn = ops.fnArray[i]
    const args = ops.argsArray[i]
    if (fn === OPS.save) stack.push(ctm.slice())
    else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0]
    else if (fn === OPS.transform) {
      const m = Array.isArray(args) && args.length >= 6 ? args.map(Number) : null
      if (m && m.every(Number.isFinite)) ctm = multiplyMatrix(ctm, m)
    } else if (fn === OPS.constructPath) {
      const pathOps = Array.isArray(args && args[0]) ? args[0] : []
      const coords = Array.isArray(args && args[1]) ? args[1].map(Number) : []
      let ci = 0
      let cur = null
      const nextPoint = () => {
        if (ci + 1 >= coords.length) return null
        const pt = transformPoint(ctm, coords[ci], coords[ci + 1])
        ci += 2
        return pt
      }
      for (const op of pathOps) {
        if (op === 19) {
          if (ci + 3 < coords.length) {
            const x = coords[ci]
            const y = coords[ci + 1]
            const w = coords[ci + 2]
            const h = coords[ci + 3]
            ci += 4
            const pts = [
              transformPoint(ctm, x, y),
              transformPoint(ctm, x + w, y),
              transformPoint(ctm, x + w, y + h),
              transformPoint(ctm, x, y + h)
            ]
            const xs = pts.map((p) => p[0])
            const ys = pts.map((p) => p[1])
            addShape(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))
          }
        } else if (op === 13) {
          cur = nextPoint()
        } else if (op === 14) {
          const pt = nextPoint()
          if (cur && pt && Math.abs(pt[1] - cur[1]) <= 1.2) addShape(cur[0], cur[1], pt[0], pt[1])
          cur = pt || cur
        } else if (op === 15) {
          if (ci + 5 < coords.length) {
            const end = transformPoint(ctm, coords[ci + 4], coords[ci + 5])
            ci += 6
            cur = end
          }
        } else if (op === 16 || op === 17) {
          if (ci + 3 < coords.length) {
            const end = transformPoint(ctm, coords[ci + 2], coords[ci + 3])
            ci += 4
            cur = end
          }
        } else if (op === 18) {
          // closePath
        }
      }
    }
  }
  // 过滤掉靠近页面边缘的装饰线（只保留可能的文字下划线）
  return shapes.filter((s) => s.y > 4 && s.y < pageHeight - 4 && s.x0 > 2 && s.x1 < pageWidth - 2)
}

function renderColumn(cells) {
  // 去掉列首尾空白
  let start = 0
  let end = cells.length
  while (start < end && !cells[start].ch.trim()) start += 1
  while (end > start && !cells[end - 1].ch.trim()) end -= 1
  const trimmed = cells.slice(start, end)
  const plain = trimmed.map((c) => c.ch).join('')
  let formatted = ''
  let i = 0
  while (i < trimmed.length) {
    const first = trimmed[i]
    const isSpace = !first.ch.trim()
    const bold = Boolean(first.bold && !isSpace)
    const underline = Boolean(first.underline && !isSpace)
    let j = i + 1
    let text = first.ch
    while (j < trimmed.length) {
      const c = trimmed[j]
      const cSpace = !c.ch.trim()
      if (Boolean(c.bold && !cSpace) !== bold || Boolean(c.underline && !cSpace) !== underline) break
      text += c.ch
      j += 1
    }
    if (!text) { i = j; continue }
    if (!bold && !underline) formatted += text
    else if (bold && underline) formatted += `[[bu:${text}]]`
    else if (bold) formatted += `[[b:${text}]]`
    else formatted += `[[u:${text}]]`
    i = j
  }
  return { plain, formatted, cells: trimmed }
}

function isUnderlinedAt(underlines, x0, x1, baseline, fontSize) {
  if (!underlines.length) return false
  const minY = baseline - Math.max(3.2, fontSize * 0.55)
  const maxY = baseline + Math.max(1.0, fontSize * 0.12)
  for (const u of underlines) {
    if (u.y < minY || u.y > maxY) continue
    const overlap = Math.min(x1, u.x1) - Math.max(x0, u.x0)
    if (overlap > Math.max(0.4, Math.min(x1 - x0, u.x1 - u.x0) * 0.25)) return true
  }
  return false
}

async function extractPageLines(page, pageNum, OPS) {
  const content = await page.getTextContent()
  const ops = await page.getOperatorList()
  const view = Array.isArray(page.view) ? page.view : [0, 0, 612, 792]
  const pageWidth = Math.abs(view[2] - view[0]) || 612
  const pageHeight = Math.abs(view[3] - view[1]) || 792
  const rawItems = Array.isArray(content && content.items) ? content.items : []
  const fontNames = rawItems.filter((it) => it && typeof it.str === 'string' && it.str.trim()).map((it) => it.fontName)
  const fontMap = await resolveFontMap(page, content, fontNames)
  const underlines = collectUnderlineShapes(ops, OPS, pageWidth, pageHeight)

  const items = []
  for (const it of rawItems) {
    if (!it || typeof it.str !== 'string') continue
    const str = normalizeCompatText(it.str)
    if (!str.trim()) continue
    const tr = Array.isArray(it.transform) && it.transform.length >= 6 ? it.transform : [1, 0, 0, 1, 0, 0]
    const fontSize = Math.max(1, Math.hypot(Number(tr[2]) || 0, Number(tr[3]) || 0) || Number(it.height) || 10)
    const x = Number(tr[4]) || 0
    const y = Number(tr[5]) || 0
    const width = Number.isFinite(it.width) && it.width > 0 ? Math.abs(it.width) : (Array.from(str).length * fontSize * 0.55)
    const fontInfo = fontMap.get(it.fontName) || { name: '', bold: BOLD_FONT_RE.test(String(it.fontName || '')) }
    const chars = Array.from(str)
    const cellWidth = width / Math.max(1, chars.length)
    items.push({
      text: str,
      x,
      y,
      width,
      height: Number(it.height) || fontSize,
      fontSize,
      fontName: it.fontName,
      fontFamily: fontInfo.name,
      bold: Boolean(fontInfo.bold),
      chars,
      cellWidth
    })
  }
  if (!items.length) return []

  // 视觉行分组（按基线 y，从上到下）
  items.sort((a, b) => b.y - a.y || a.x - b.x)
  const lines = []
  for (const item of items) {
    const tolerance = Math.max(2.2, Math.min(item.fontSize, 21) * 0.25)
    let line = lines.find((l) => Math.abs(l.y - item.y) <= tolerance)
    if (!line) {
      line = { y: item.y, items: [] }
      lines.push(line)
    }
    line.items.push(item)
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x)
  lines.sort((a, b) => b.y - a.y)

  const out = []
  for (const line of lines) {
    const lineFontSize = Math.max(...line.items.map((it) => it.fontSize))
    const spaceThreshold = Math.max(1.25, lineFontSize * 0.16)
    const columnThreshold = Math.max(8, lineFontSize * 0.9)
    const columns = []
    let currentCells = []
    let prevEnd = null
    let columnX0 = null
    let columnX1 = null
    for (const item of line.items) {
      if (prevEnd !== null) {
        const gap = item.x - prevEnd
        if (gap > columnThreshold) {
          if (currentCells.length) columns.push({ x0: columnX0, x1: columnX1, cells: currentCells })
          currentCells = []
          columnX0 = item.x
          columnX1 = null
        } else if (gap > spaceThreshold) {
          const last = currentCells[currentCells.length - 1]
          if (!last || last.ch.trim()) currentCells.push({ ch: ' ', bold: false, underline: false, fontSize: item.fontSize, x0: prevEnd, x1: item.x })
        }
      }
      if (columnX0 === null) columnX0 = item.x
      for (let i = 0; i < item.chars.length; i += 1) {
        const ch = item.chars[i]
        const x0 = item.x + item.cellWidth * i
        const x1 = item.x + item.cellWidth * (i + 1)
        const underline = isUnderlinedAt(underlines, x0, x1, item.y, item.fontSize)
        currentCells.push({
          ch,
          bold: item.bold,
          underline,
          fontSize: item.fontSize,
          x0,
          x1
        })
        columnX1 = x1
      }
      prevEnd = item.x + item.width
    }
    if (currentCells.length) columns.push({ x0: columnX0, x1: columnX1, cells: currentCells })
    const renderedColumns = columns.map((col) => renderColumn(col.cells)).filter((c) => c.plain || c.formatted)
    if (!renderedColumns.length) continue
    const plain = renderedColumns.map((c) => c.plain).join('\t').trimEnd()
    const formatted = renderedColumns.map((c) => c.formatted).join('\t').trimEnd()
    const nonSpaceCells = renderedColumns.flatMap((c) => c.cells).filter((c) => c.ch.trim())
    const boldChars = nonSpaceCells.filter((c) => c.bold).length
    const underlineChars = nonSpaceCells.filter((c) => c.underline).length
    out.push({
      page: pageNum,
      y: Math.round(line.y * 100) / 100,
      x0: Math.round(Math.min(...columns.map((c) => c.x0)) * 100) / 100,
      x1: Math.round(Math.max(...columns.map((c) => c.x1)) * 100) / 100,
      maxFontSize: Math.round(lineFontSize * 100) / 100,
      plain,
      formatted,
      columns: renderedColumns.map((c, idx) => ({
        index: idx,
        plain: c.plain,
        formatted: c.formatted,
        boldStart: Boolean(c.cells.find((x) => x.ch.trim())?.bold),
        allBold: c.cells.filter((x) => x.ch.trim()).length > 0 && c.cells.filter((x) => x.ch.trim()).every((x) => x.bold),
        x0: Math.round(columns[idx].x0 * 100) / 100,
        x1: Math.round(columns[idx].x1 * 100) / 100
      })),
      boldChars,
      underlineChars,
      allBold: nonSpaceCells.length > 0 && boldChars === nonSpaceCells.length,
      firstBold: Boolean(renderedColumns[0] && renderedColumns[0].cells.find((x) => x.ch.trim())?.bold)
    })
  }
  return out
}

export async function extractPdfLayout(buffer) {
  let pdfjs
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  } catch (err) {
    const error = new Error(`PDF 解析组件不可用：${err && err.message ? err.message : '未知错误'}`)
    error.code = 'PDFJS_UNAVAILABLE'
    throw error
  }
  let doc = null
  try {
    // 复制一份交给 pdfjs，避免 worker 转移底层 ArrayBuffer 影响后续照片提取
    const data = Uint8Array.from(buffer)
    doc = await pdfjs.getDocument({ data, ...buildPdfjsOptions() }).promise
    const pageCount = Math.min(doc.numPages || 0, 60)
    const pages = []
    const lines = []
    for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
      const page = await doc.getPage(pageNum)
      const pageLines = await extractPageLines(page, pageNum, pdfjs.OPS)
      pages.push({ page: pageNum, lines: pageLines })
      lines.push(...pageLines)
    }
    const text = lines.map((line) => line.plain).join('\n')
    const formattedText = lines.map((line) => line.formatted).join('\n')
    return { pageCount, pages, lines, text, plainText: text, formattedText }
  } finally {
    if (doc) {
      try { await doc.destroy() } catch { /* ignore */ }
    }
  }
}

/**
 * 解析 PDF 中的链接注解（/Subtype /Link + /URI 动作），用于验证真实 PDF 超链接。
 * 返回 { pageCount, annotations, links, urls, unsafeUrls, hasLinkSubtype, hasUriAction }。
 * 纯内存解析，不落盘、不联网。
 */
export async function extractPdfLinkAnnotations(buffer) {
  let pdfjs
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  } catch (err) {
    const error = new Error(`PDF 解析组件不可用：${err && err.message ? err.message : '未知错误'}`)
    error.code = 'PDFJS_UNAVAILABLE'
    throw error
  }
  let doc = null
  try {
    const data = Uint8Array.from(buffer)
    doc = await pdfjs.getDocument({ data, ...buildPdfjsOptions() }).promise
    const pageCount = Math.min(doc.numPages || 0, 60)
    const annotations = []
    const urls = []
    const unsafeUrls = []
    for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
      const page = await doc.getPage(pageNum)
      let raw = []
      try {
        raw = await page.getAnnotations({ intent: 'display' })
      } catch {
        raw = await page.getAnnotations()
      }
      for (const ann of Array.isArray(raw) ? raw : []) {
        if (!ann || typeof ann !== 'object') continue
        const subtype = typeof ann.subtype === 'string' ? ann.subtype : ''
        const url = typeof ann.url === 'string'
          ? ann.url
          : (typeof ann.unsafeUrl === 'string' ? ann.unsafeUrl : '')
        const dest = typeof ann.dest === 'string' ? ann.dest : (ann.dest ? String(ann.dest) : '')
        const isLink = subtype === 'Link' || Boolean(url) || Boolean(dest)
        if (!isLink) continue
        const rect = Array.isArray(ann.rect)
          ? ann.rect.map((n) => Math.round(Number(n) * 100) / 100)
          : null
        const safeHttp = /^https?:\/\//i.test(url) && !/[\u0000-\u0020\u007f]/.test(url)
        const entry = {
          page: pageNum,
          subtype: subtype || 'Link',
          url,
          unsafeUrl: typeof ann.unsafeUrl === 'string' && ann.unsafeUrl !== url ? ann.unsafeUrl : null,
          dest: dest || null,
          rect,
          safeHttp,
        }
        annotations.push(entry)
        if (url) {
          urls.push(url)
          if (!safeHttp) unsafeUrls.push(url)
        }
      }
    }
    const rawText = Buffer.from(buffer).toString('latin1')
    return {
      pageCount,
      annotations,
      links: annotations.filter((item) => Boolean(item.url)),
      urls,
      unsafeUrls,
      hasLinkSubtype: /\/Subtype\s*\/Link\b/.test(rawText),
      hasUriAction: /\/S\s*\/URI\b/.test(rawText),
    }
  } finally {
    if (doc) {
      try { await doc.destroy() } catch { /* ignore */ }
    }
  }
}

export const extractPdfUriAnnotations = extractPdfLinkAnnotations

export default { extractPdfLayout, extractPdfLinkAnnotations, extractPdfUriAnnotations, normalizeCompatText, normalizeCompatMatch }

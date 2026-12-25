// 本地证件照提取：解析 PDF / DOCX 中内嵌图片并筛选疑似证件照，全程在内存中处理，不落盘、不联网
import zlib from 'node:zlib'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { PHOTO_MAX_LENGTH } from '../packages/shared/model.mjs'

const PHOTO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const PHOTO_MIN_WIDTH = 60
const PHOTO_MIN_HEIGHT = 80
const PHOTO_RATIO_MIN = 0.55
const PHOTO_RATIO_MAX = 0.92
const MAX_CANDIDATES = 8

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const body = Buffer.concat([typeBuf, data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

function encodePng(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function resizeRgba(rgba, srcW, srcH, dstW, dstH) {
  const out = Buffer.alloc(dstW * dstH * 4)
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * srcH / dstH))
    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor((x + 0.5) * srcW / dstW))
      const si = (sy * srcW + sx) * 4
      const di = (y * dstW + x) * 4
      out[di] = rgba[si]
      out[di + 1] = rgba[si + 1]
      out[di + 2] = rgba[si + 2]
      out[di + 3] = rgba[si + 3]
    }
  }
  return out
}

function pdfImageToRgba(img) {
  const width = Number(img && img.width) || 0
  const height = Number(img && img.height) || 0
  const kind = Number(img && img.kind) || 0
  const data = img && img.data
  if (!width || !height || !data) return null
  const total = width * height
  const rgba = Buffer.alloc(total * 4)
  if (kind === 3) {
    if (data.length < total * 4) return null
    for (let i = 0; i < total * 4; i += 1) rgba[i] = data[i]
    return { width, height, rgba }
  }
  if (kind === 2) {
    if (data.length < total * 3) return null
    for (let i = 0; i < total; i += 1) {
      rgba[i * 4] = data[i * 3]
      rgba[i * 4 + 1] = data[i * 3 + 1]
      rgba[i * 4 + 2] = data[i * 3 + 2]
      rgba[i * 4 + 3] = 255
    }
    return { width, height, rgba }
  }
  if (kind === 1) {
    const rowBytes = Math.ceil(width / 8)
    if (data.length < rowBytes * height) return null
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const bit = (data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1
        const v = bit ? 0 : 255
        const i = (y * width + x) * 4
        rgba[i] = v
        rgba[i + 1] = v
        rgba[i + 2] = v
        rgba[i + 3] = 255
      }
    }
    return { width, height, rgba }
  }
  return null
}

function encodePhotoPng(img) {
  let { width, height, rgba } = img
  const maxW = 480
  const maxH = 600
  let scale = Math.min(1, maxW / width, maxH / height)
  let outW = Math.max(1, Math.round(width * scale))
  let outH = Math.max(1, Math.round(height * scale))
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const resized = outW === width && outH === height ? rgba : resizeRgba(rgba, width, height, outW, outH)
    const png = encodePng(outW, outH, resized)
    const dataUrl = `data:image/png;base64,${png.toString('base64')}`
    if (dataUrl.length <= PHOTO_MAX_LENGTH) return { dataUrl, width: outW, height: outH }
    if (outW <= 120 || outH <= 150) break
    outW = Math.max(1, Math.round(outW * 0.78))
    outH = Math.max(1, Math.round(outH * 0.78))
  }
  return null
}

function multiplyMatrix(a, b) {
  // 2D affine matrix [a,b,c,d,e,f] 相乘：先应用 a 再应用 b
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5]
  ]
}

function getPdfObj(page, id) {
  return new Promise((resolve) => {
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      resolve(value)
    }
    const timer = setTimeout(() => finish(null), 500)
    try {
      page.objs.get(id, (obj) => {
        clearTimeout(timer)
        finish(obj)
      })
    } catch {
      clearTimeout(timer)
      finish(null)
    }
  })
}

function invertMatrix(m) {
  const [a, b, c, d, e, f] = m
  const det = a * d - b * c
  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null
  return [
    d / det,
    -b / det,
    -c / det,
    a / det,
    (c * f - d * e) / det,
    (b * e - a * f) / det
  ]
}

function pointInMatrix(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

function pathBoundingBox(pathOps, coords, ctm) {
  let ci = 0
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const add = (x, y) => {
    const pt = pointInMatrix(ctm, x, y)
    minX = Math.min(minX, pt[0])
    maxX = Math.max(maxX, pt[0])
    minY = Math.min(minY, pt[1])
    maxY = Math.max(maxY, pt[1])
  }
  for (const op of pathOps || []) {
    if (op === 19 && ci + 3 < coords.length) {
      const x = coords[ci]
      const y = coords[ci + 1]
      const w = coords[ci + 2]
      const h = coords[ci + 3]
      ci += 4
      add(x, y)
      add(x + w, y + h)
    } else if ((op === 13 || op === 14) && ci + 1 < coords.length) {
      add(coords[ci], coords[ci + 1])
      ci += 2
    } else if (op === 15 && ci + 5 < coords.length) {
      add(coords[ci + 4], coords[ci + 5])
      ci += 6
    } else if ((op === 16 || op === 17) && ci + 3 < coords.length) {
      add(coords[ci + 2], coords[ci + 3])
      ci += 4
    } else if (op === 18) {
      // closePath
    } else {
      break
    }
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null
}

function intersectBox(a, b) {
  if (!a) return b ? b.slice() : null
  if (!b) return a.slice()
  const x0 = Math.max(a[0], b[0])
  const y0 = Math.max(a[1], b[1])
  const x1 = Math.min(a[2], b[2])
  const y1 = Math.min(a[3], b[3])
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return null
  return [x0, y0, x1, y1]
}

function cropRgba(rgba, width, height, u0, v0, u1, v1) {
  const sx0 = Math.max(0, Math.min(width - 1, Math.floor(u0 * width)))
  const sx1 = Math.max(sx0 + 1, Math.min(width, Math.ceil(u1 * width)))
  // PDF 图像样本第 0 行在上方，单位 v=1 对应图像顶部
  const sy0 = Math.max(0, Math.min(height - 1, Math.floor((1 - v1) * height)))
  const sy1 = Math.max(sy0 + 1, Math.min(height, Math.ceil((1 - v0) * height)))
  const cw = sx1 - sx0
  const ch = sy1 - sy0
  const out = Buffer.alloc(cw * ch * 4)
  for (let y = 0; y < ch; y += 1) {
    const srcStart = ((sy0 + y) * width + sx0) * 4
    rgba.copy(out, y * cw * 4, srcStart, srcStart + cw * 4)
  }
  return { width: cw, height: ch, rgba: out }
}

function pdfCandidateScore({ width, height, displayW, displayH, pageNum, pageW, pageH, x, y }) {
  let score = 0
  const ratio = width / height
  if (ratio >= 0.58 && ratio <= 0.92) score += 25
  else if (ratio >= PHOTO_RATIO_MIN && ratio <= PHOTO_RATIO_MAX) score += 12
  if (width >= 100 && height >= 120) score += 15
  if (displayW >= 32 && displayH >= 40) score += 20
  else if (displayW >= 24 && displayH >= 30) score += 8
  if (pageNum === 1) score += 10
  const cx = displayW > 0 ? (x + displayW / 2) / pageW : 0
  const cy = displayH > 0 ? (y + displayH / 2) / pageH : 0
  const top = cy >= 0.5
  const right = cx >= 0.5
  if (top) score += 10
  if (right) score += 10
  if (pageNum === 1 && top && right) score += 10
  return score
}

export async function extractPdfPhotoCandidates(buffer) {
  let pdfjs
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  } catch {
    return []
  }
  let doc = null
  try {
    // 复制一份交给 pdfjs，避免转移底层 ArrayBuffer 影响同一请求中的文本提取/后续读取
    const data = Uint8Array.from(buffer)
    doc = await pdfjs.getDocument({
      data,
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0
    }).promise
    const OPS = pdfjs.OPS
    const imageOps = new Set([
      OPS.paintImageXObject,
      OPS.paintInlineImageXObject,
      OPS.paintImageXObjectRepeat
    ].filter((v) => v !== undefined))
    const candidates = []
    const seen = new Set()
    const numPages = Math.min(doc.numPages || 0, 10)
    for (let pageNum = 1; pageNum <= numPages; pageNum += 1) {
      const page = await doc.getPage(pageNum)
      const view = Array.isArray(page.view) ? page.view : [0, 0, 612, 792]
      const pageW = Math.abs(view[2] - view[0]) || 612
      const pageH = Math.abs(view[3] - view[1]) || 792
      const ops = await page.getOperatorList()
      let ctm = [1, 0, 0, 1, 0, 0]
      let clip = null
      let lastPathBox = null
      const stack = []
      const clipStack = []
      for (let i = 0; i < ops.fnArray.length; i += 1) {
        const fn = ops.fnArray[i]
        const args = ops.argsArray[i]
        if (fn === OPS.save) {
          stack.push(ctm.slice())
          clipStack.push(clip ? clip.slice() : null)
        } else if (fn === OPS.restore) {
          ctm = stack.pop() || [1, 0, 0, 1, 0, 0]
          clip = clipStack.pop() || null
        } else if (fn === OPS.transform) {
          const m = Array.isArray(args) && args.length >= 6 ? args.map(Number) : null
          if (m && m.every(Number.isFinite)) ctm = multiplyMatrix(ctm, m)
        } else if (fn === OPS.constructPath) {
          const pathOps = Array.isArray(args && args[0]) ? args[0] : []
          const coords = Array.isArray(args && args[1]) ? args[1].map(Number) : []
          lastPathBox = pathBoundingBox(pathOps, coords, ctm)
        } else if (fn === OPS.clip || fn === OPS.eoClip) {
          if (lastPathBox) clip = intersectBox(clip, lastPathBox)
        } else if (imageOps.has(fn)) {
          let img = null
          if (fn === OPS.paintInlineImageXObject) {
            img = args && args[0] && args[0].width ? args[0] : null
          } else {
            const id = args && args[0]
            if (typeof id === 'string') img = await getPdfObj(page, id)
          }
          const converted = pdfImageToRgba(img)
          if (!converted) continue
          const fullW = converted.width
          const fullH = converted.height
          // 图像绘制区域（单位正方形经 CTM 变换）
          const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => pointInMatrix(ctm, x, y))
          const xs = corners.map((p) => p[0])
          const ys = corners.map((p) => p[1])
          const imageBox = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
          const visibleBox = clip ? intersectBox(imageBox, clip) : imageBox.slice()
          if (!visibleBox) continue
          const displayW = visibleBox[2] - visibleBox[0]
          const displayH = visibleBox[3] - visibleBox[1]
          if (!(displayW > 0 && displayH > 0)) continue
          // 可见裁切区域 → 源图像归一化坐标
          const inv = invertMatrix(ctm)
          let crop = converted
          if (inv) {
            const unitPts = [[visibleBox[0], visibleBox[1]], [visibleBox[2], visibleBox[1]], [visibleBox[2], visibleBox[3]], [visibleBox[0], visibleBox[3]]]
              .map(([x, y]) => pointInMatrix(inv, x, y))
            const us = unitPts.map((p) => p[0])
            const vs = unitPts.map((p) => p[1])
            const u0 = Math.max(0, Math.min(1, Math.min(...us)))
            const u1 = Math.max(0, Math.min(1, Math.max(...us)))
            const v0 = Math.max(0, Math.min(1, Math.min(...vs)))
            const v1 = Math.max(0, Math.min(1, Math.max(...vs)))
            const clippedX = (u0 > 0.006) || (u1 < 0.994)
            const clippedY = (v0 > 0.006) || (v1 < 0.994)
            if ((clippedX || clippedY) && u1 - u0 > 0.02 && v1 - v0 > 0.02) {
              crop = cropRgba(converted.rgba, fullW, fullH, u0, v0, u1, v1)
            }
          }
          if (crop.width < PHOTO_MIN_WIDTH || crop.height < PHOTO_MIN_HEIGHT) continue
          const visibleRatio = displayW / displayH
          if (visibleRatio < PHOTO_RATIO_MIN || visibleRatio > PHOTO_RATIO_MAX) continue
          if (displayW < 24 || displayH < 30) continue
          const encoded = encodePhotoPng(crop)
          if (!encoded) continue
          const hash = createHash('sha1').update(encoded.dataUrl).digest('hex')
          if (seen.has(hash)) continue
          seen.add(hash)
          const score = pdfCandidateScore({
            width: crop.width,
            height: crop.height,
            displayW,
            displayH,
            pageNum,
            pageW,
            pageH,
            x: visibleBox[0],
            y: visibleBox[1]
          })
          candidates.push({
            dataUrl: encoded.dataUrl,
            width: encoded.width,
            height: encoded.height,
            originalWidth: fullW,
            originalHeight: fullH,
            visibleWidth: crop.width,
            visibleHeight: crop.height,
            source: 'pdf',
            page: pageNum,
            clipped: crop.width !== fullW || crop.height !== fullH,
            displayWidthMm: Math.round((displayW / 72) * 25.4 * 10) / 10,
            displayHeightMm: Math.round((displayH / 72) * 25.4 * 10) / 10,
            score,
            confidence: score >= 80 ? 'high' : 'low'
          })
        }
      }
    }
    return candidates.sort((a, b) => b.score - a.score).slice(0, MAX_CANDIDATES)
  } catch {
    return []
  } finally {
    if (doc) {
      try { await doc.destroy() } catch { /* ignore */ }
    }
  }
}

function readImageDimensions(buf, mime) {
  try {
    if (mime === 'image/png') {
      if (buf.length < 24) return null
      if (buf.readUInt32BE(0) !== 0x89504e47) return null
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
    }
    if (mime === 'image/jpeg') {
      let i = 2
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i += 1; continue }
        const marker = buf[i + 1]
        i += 2
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue
        if (i + 1 >= buf.length) break
        const len = buf.readUInt16BE(i)
        if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
          if (i + 6 >= buf.length) break
          return { width: buf.readUInt16BE(i + 5), height: buf.readUInt16BE(i + 3) }
        }
        if (len < 2) break
        i += len
      }
      return null
    }
    if (mime === 'image/webp') {
      if (buf.length < 30) return null
      if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null
      const chunk = buf.toString('ascii', 12, 16)
      if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
      if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
      return null
    }
  } catch {
    return null
  }
  return null
}

function detectImageMime(buf, filename = '') {
  if (!buf || buf.length < 12) return ''
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  const ext = path.extname(String(filename || '')).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  return ''
}

function docxAttr(tag, name) {
  const m = String(tag || '').match(new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*"([^"]*)"`, 'i'))
  return m ? m[1] : ''
}

function parseRelationships(xml, partPath) {
  const map = new Map()
  const re = /<Relationship\b[^>]*>/gi
  let m
  while ((m = re.exec(String(xml || '')))) {
    const id = docxAttr(m[0], 'Id')
    const target = docxAttr(m[0], 'Target')
    if (!id || !target) continue
    let resolved
    if (target.startsWith('/')) {
      resolved = target.replace(/^\/+/, '')
    } else {
      const baseDir = partPath.includes('/') ? partPath.slice(0, partPath.lastIndexOf('/') + 1) : ''
      const parts = (baseDir + target).split('/')
      const out = []
      for (const seg of parts) {
        if (!seg || seg === '.') continue
        if (seg === '..') out.pop()
        else out.push(seg)
      }
      resolved = out.join('/')
    }
    map.set(id, resolved)
  }
  return map
}

function parseDrawings(xml) {
  const result = []
  const re = /<w:drawing\b[\s\S]*?<\/w:drawing>|<w:pict\b[\s\S]*?<\/w:pict>/gi
  let m
  while ((m = re.exec(String(xml || '')))) {
    const block = m[0]
    const blip = block.match(/<a:blip\b[^>]*>/i)
    const imageData = block.match(/<v:imagedata\b[^>]*>/i)
    const relId = (blip && (docxAttr(blip[0], 'r:embed') || docxAttr(blip[0], 'r:link')))
      || (imageData && docxAttr(imageData[0], 'r:id'))
      || ''
    if (!relId) continue
    let widthMm = null
    let heightMm = null
    const extent = block.match(/<wp:extent\b[^>]*>/i)
    if (extent) {
      const cx = Number(docxAttr(extent[0], 'cx'))
      const cy = Number(docxAttr(extent[0], 'cy'))
      if (Number.isFinite(cx) && Number.isFinite(cy) && cx > 0 && cy > 0) {
        widthMm = Math.round((cx / 36000) * 10) / 10
        heightMm = Math.round((cy / 36000) * 10) / 10
      }
    }
    if (widthMm === null) {
      const shape = block.match(/<v:shape\b[^>]*>/i)
      const style = shape ? docxAttr(shape[0], 'style') : ''
      const wm = style.match(/(?:^|;)\s*width\s*:\s*([\d.]+)\s*(mm|cm|in|pt|px)/i)
      const hm = style.match(/(?:^|;)\s*height\s*:\s*([\d.]+)\s*(mm|cm|in|pt|px)/i)
      const convert = (val, unit) => {
        const n = Number(val)
        if (!Number.isFinite(n)) return null
        const u = String(unit).toLowerCase()
        if (u === 'mm') return n
        if (u === 'cm') return n * 10
        if (u === 'in') return n * 25.4
        if (u === 'pt') return (n / 72) * 25.4
        if (u === 'px') return (n / 96) * 25.4
        return n
      }
      if (wm) widthMm = Math.round(convert(wm[1], wm[2]) * 10) / 10
      if (hm) heightMm = Math.round(convert(hm[1], hm[2]) * 10) / 10
    }
    result.push({ relId, widthMm, heightMm })
  }
  return result
}

export async function extractDocxPhotoCandidates(buffer) {
  let JSZip
  try {
    const mod = await import('jszip')
    JSZip = mod.default || mod
  } catch {
    return []
  }
  let zip
  try {
    zip = await JSZip.loadAsync(buffer)
  } catch {
    return []
  }
  const fileNames = Object.keys(zip.files || {})
  const headers = fileNames
    .filter((name) => /^word\/header\d*\.xml$/i.test(name))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const parts = [...headers, 'word/document.xml'].filter((name) => zip.file(name))
  const candidates = []
  const seen = new Set()
  for (const part of parts) {
    let xml = ''
    let relsXml = ''
    try {
      xml = await zip.file(part).async('string')
      const dir = part.includes('/') ? part.slice(0, part.lastIndexOf('/') + 1) : ''
      const base = part.slice(part.lastIndexOf('/') + 1)
      const relsPath = `${dir}_rels/${base}.rels`
      if (zip.file(relsPath)) relsXml = await zip.file(relsPath).async('string')
    } catch {
      continue
    }
    const rels = parseRelationships(relsXml, part)
    const drawings = parseDrawings(xml)
    for (let order = 0; order < drawings.length; order += 1) {
      const item = drawings[order]
      const target = rels.get(item.relId)
      if (!target) continue
      const zipEntry = zip.file(target) || zip.file(target.replace(/^word\//, ''))
      if (!zipEntry) continue
      let buf
      try {
        buf = await zipEntry.async('nodebuffer')
      } catch {
        continue
      }
      const mime = detectImageMime(buf, target)
      if (!PHOTO_TYPES.has(mime)) continue
      const dims = readImageDimensions(buf, mime)
      if (!dims) continue
      const ratio = dims.width / dims.height
      if (dims.width < PHOTO_MIN_WIDTH || dims.height < PHOTO_MIN_HEIGHT) continue
      if (ratio < PHOTO_RATIO_MIN || ratio > PHOTO_RATIO_MAX) continue
      if (item.widthMm !== null && item.heightMm !== null) {
        if (item.widthMm < 8 || item.heightMm < 10) continue
        const displayRatio = item.widthMm / item.heightMm
        if (displayRatio < 0.5 || displayRatio > 0.98) continue
      }
      const dataUrl = `data:${mime};base64,${buf.toString('base64')}`
      if (dataUrl.length > PHOTO_MAX_LENGTH) continue
      const hash = createHash('sha1').update(dataUrl).digest('hex')
      if (seen.has(hash)) continue
      seen.add(hash)
      let score = 0
      if (ratio >= 0.58 && ratio <= 0.92) score += 25
      else score += 12
      if (dims.width >= 100 && dims.height >= 120) score += 15
      if (item.widthMm >= 12 && item.heightMm >= 15) score += 25
      else if (item.widthMm >= 8 && item.heightMm >= 10) score += 10
      if (/\/header/i.test(part)) score += 10
      if (order === 0) score += 10
      candidates.push({
        dataUrl,
        width: dims.width,
        height: dims.height,
        source: 'docx',
        part,
        order,
        displayWidthMm: item.widthMm,
        displayHeightMm: item.heightMm,
        score,
        confidence: score >= 75 ? 'high' : 'low'
      })
    }
  }
  const sorted = candidates.sort((a, b) => b.score - a.score).slice(0, MAX_CANDIDATES)
  if (sorted.length > 1 && sorted[1].score >= 75 && sorted[0].score - sorted[1].score < 15) {
    sorted[0].confidence = 'low'
  }
  return sorted
}

export function extractImageFilePhotoCandidate(buffer, mime, filename = '') {
  const resolvedMime = mime || detectImageMime(buffer, filename)
  if (!PHOTO_TYPES.has(resolvedMime)) return []
  const dims = readImageDimensions(buffer, resolvedMime)
  if (!dims) return []
  const ratio = dims.width / dims.height
  if (dims.width < 200 || dims.height < 250) return []
  if (ratio < 0.72 || ratio > 0.88) return []
  if (Math.max(dims.width, dims.height) > 1600) return []
  const dataUrl = `data:${resolvedMime};base64,${buffer.toString('base64')}`
  if (dataUrl.length > PHOTO_MAX_LENGTH) return []
  return [{
    dataUrl,
    width: dims.width,
    height: dims.height,
    source: 'image',
    score: 45,
    confidence: 'low'
  }]
}

export async function extractPhotoCandidatesForFile({ filename, buffer } = {}) {
  if (!buffer || !Buffer.isBuffer(buffer) || !buffer.length) return []
  const ext = path.extname(String(filename || '')).toLowerCase()
  if (ext === '.pdf') return extractPdfPhotoCandidates(buffer)
  if (ext === '.docx') return extractDocxPhotoCandidates(buffer)
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
    return extractImageFilePhotoCandidate(buffer, '', filename)
  }
  return []
}

export function photoResultFromCandidates(candidates = []) {
  const list = Array.isArray(candidates) ? candidates.filter((c) => c && c.dataUrl) : []
  if (!list.length) {
    return { photo: '', photoConfidence: 'none', photoSource: '', photoDetails: null, photoCandidates: [] }
  }
  const best = list[0]
  return {
    photo: best.dataUrl,
    photoConfidence: best.confidence || 'low',
    photoSource: best.source || '',
    photoDetails: {
      width: best.width || 0,
      height: best.height || 0,
      source: best.source || '',
      page: best.page || null,
      displayWidthMm: best.displayWidthMm ?? null,
      displayHeightMm: best.displayHeightMm ?? null
    },
    photoCandidates: list.slice(0, 5).map((c) => ({
      dataUrl: c.dataUrl,
      width: c.width || 0,
      height: c.height || 0,
      source: c.source || '',
      confidence: c.confidence || 'low',
      page: c.page || null,
      clipped: Boolean(c.clipped),
      displayWidthMm: c.displayWidthMm ?? null,
      displayHeightMm: c.displayHeightMm ?? null
    }))
  }
}

export default {
  extractPdfPhotoCandidates,
  extractDocxPhotoCandidates,
  extractImageFilePhotoCandidate,
  extractPhotoCandidatesForFile,
  photoResultFromCandidates
}

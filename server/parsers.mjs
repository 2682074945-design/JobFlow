// 简历文件解析：.txt/.md/.json（UTF-8）、.docx（mammoth）、.pdf（pdfjs-dist legacy）
// 以及图片简历（.png/.jpg/.jpeg/.webp/.gif 或 data:image/... base64）识别辅助
import path from 'node:path'
import { HttpError } from './http-utils.mjs'
import { IMAGE_EXT_MIME } from '../packages/resume/vision.mjs'

const TEXT_EXTS = new Set(['.txt', '.md', '.markdown', '.json', '.text'])
const SUPPORTED_EXTS = new Set([...TEXT_EXTS, '.docx', '.pdf'])
export const IMAGE_EXTS = new Set(Object.keys(IMAGE_EXT_MIME))
const SUPPORTED_FORMATS_LABEL = '.pdf/.docx/.txt/.md/.png/.jpg/.jpeg/.webp/.gif'

export function safeFilename(filename) {
  const raw = typeof filename === 'string' ? filename.trim() : ''
  if (!raw) return ''
  const base = path.basename(raw.replace(/\\/g, '/'))
  return base.replace(/[\u0000-\u001f]/g, '').slice(0, 200)
}

function cleanExtractedText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function parseBase64Input(input) {
  if (typeof input !== 'string') {
    throw new HttpError(400, 'INVALID_FILE', 'base64 字段必须为字符串')
  }
  let raw = input.trim()
  if (!raw) throw new HttpError(400, 'INVALID_FILE', '文件内容为空，请重新选择文件')
  // 兼容 data URL：data:application/pdf;base64,JVBERi...
  let mime = ''
  const dataUrl = raw.match(/^data:([^,]*);base64,/i)
  if (dataUrl) {
    mime = String(dataUrl[1] || '').split(';')[0].trim().toLowerCase()
    raw = raw.slice(dataUrl[0].length)
  }
  raw = raw.replace(/\s+/g, '')
  if (!raw) throw new HttpError(400, 'INVALID_FILE', '文件内容为空，请重新选择文件')
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) {
    throw new HttpError(400, 'INVALID_FILE', '文件内容不是合法的 Base64 编码')
  }
  const buf = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  if (!buf || buf.length === 0) {
    throw new HttpError(400, 'INVALID_FILE', '文件内容为空或无法解码，请重新选择文件')
  }
  return { mime, base64: raw, buffer: buf }
}

function decodeBase64(input) {
  return parseBase64Input(input).buffer
}

// 识别图片简历导入（按扩展名或 data:image/... base64），返回规范化后的 data URL；
// 非图片返回 null。全程在内存中处理，不落盘。
export function detectImageImport({ filename, base64 } = {}) {
  const safeName = safeFilename(filename)
  const ext = safeName ? path.extname(safeName).toLowerCase() : ''
  const hasBase64 = typeof base64 === 'string' && base64.trim().length > 0
  if (!hasBase64) return null
  const raw = base64.trim()
  const dataUrl = raw.match(/^data:([^,]*);base64,/i)
  const dataUrlMime = dataUrl ? String(dataUrl[1] || '').split(';')[0].trim().toLowerCase() : ''
  const mimeFromDataUrl = dataUrlMime.startsWith('image/') ? dataUrlMime : ''
  const mimeFromExt = IMAGE_EXT_MIME[ext] || ''
  if (!mimeFromDataUrl && !mimeFromExt) return null
  const parsed = parseBase64Input(base64)
  const mime = mimeFromDataUrl || mimeFromExt
  return {
    filename: safeName || 'resume.png',
    mime,
    dataUrl: `data:${mime};base64,${parsed.base64}`,
    bytes: parsed.buffer.length
  }
}

async function extractDocxText(buffer) {
  let mammoth
  try {
    const mod = await import('mammoth')
    mammoth = mod.default || mod
  } catch (err) {
    throw new HttpError(422, 'PARSE_FAILED', `DOCX 解析组件不可用：${err && err.message ? err.message : '未知错误'}`)
  }
  try {
    const result = await mammoth.extractRawText({ buffer })
    return result && typeof result.value === 'string' ? result.value : ''
  } catch (err) {
    const msg = err && err.message ? String(err.message).slice(0, 120) : '未知错误'
    throw new HttpError(422, 'PARSE_FAILED', `DOCX 文件解析失败，请确认文件未损坏：${msg}`)
  }
}

async function extractPdfText(buffer) {
  let pdfjs
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  } catch (err) {
    throw new HttpError(422, 'PARSE_FAILED', `PDF 解析组件不可用：${err && err.message ? err.message : '未知错误'}`)
  }
  let doc = null
  try {
    const data = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    const loadingTask = pdfjs.getDocument({
      data,
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0
    })
    doc = await loadingTask.promise
    const pages = []
    const numPages = Math.min(doc.numPages || 0, 60)
    for (let i = 1; i <= numPages; i += 1) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      const items = Array.isArray(content && content.items) ? content.items : []
      let pageText = ''
      for (const item of items) {
        const str = item && typeof item.str === 'string' ? item.str : ''
        pageText += str
        if (item && item.hasEOL) pageText += '\n'
      }
      pages.push(pageText)
    }
    try {
      await doc.destroy()
    } catch {
      // ignore
    }
    doc = null
    return pages.join('\n')
  } catch (err) {
    if (err instanceof HttpError) throw err
    const name = err && err.name ? err.name : ''
    if (name === 'PasswordException') {
      throw new HttpError(422, 'PARSE_FAILED', 'PDF 文件已加密，请先解除密码后再导入')
    }
    const msg = err && err.message ? String(err.message).slice(0, 140) : '未知错误'
    throw new HttpError(422, 'PARSE_FAILED', `PDF 文件解析失败，请确认文件未损坏：${msg}`)
  } finally {
    if (doc) {
      try {
        doc.destroy()
      } catch {
        // ignore
      }
    }
  }
}

export async function extractResumeText({ filename, text, base64 } = {}) {
  const safeName = safeFilename(filename)
  const hasText = typeof text === 'string' && text.trim().length > 0
  const hasBase64 = typeof base64 === 'string' && base64.trim().length > 0

  if (text !== undefined && text !== null && typeof text !== 'string') {
    throw new HttpError(400, 'INVALID_TEXT', 'text 字段必须为字符串')
  }
  if (!hasText && !hasBase64) {
    throw new HttpError(400, 'EMPTY_CONTENT', '请提供简历文本（text）或文件内容（base64）')
  }

  const ext = safeName ? path.extname(safeName).toLowerCase() : ''
  let displayName = safeName || (hasBase64 ? 'resume.txt' : 'pasted.txt')
  let extracted = ''

  if (hasText && !hasBase64) {
    // 直接粘贴的文本：不限制扩展名（前端可能沿用原文件名）
    extracted = text
  } else if (hasText && hasBase64 && (!ext || TEXT_EXTS.has(ext))) {
    extracted = text
  } else {
    // 走文件解析
    const effectiveExt = ext || '.txt'
    if (!SUPPORTED_EXTS.has(effectiveExt)) {
      throw new HttpError(400, 'UNSUPPORTED_FILE', `不支持的文件类型：${effectiveExt || '未知'}（仅支持 ${SUPPORTED_FORMATS_LABEL}）`)
    }
    if (!hasBase64) {
      throw new HttpError(400, 'EMPTY_CONTENT', '请提供文件内容（base64）')
    }
    const buffer = decodeBase64(base64)
    if (TEXT_EXTS.has(effectiveExt)) {
      extracted = buffer.toString('utf8')
    } else if (effectiveExt === '.docx') {
      extracted = await extractDocxText(buffer)
    } else if (effectiveExt === '.pdf') {
      extracted = await extractPdfText(buffer)
    }
  }

  const cleaned = cleanExtractedText(extracted)
  if (!cleaned) {
    if (ext === '.pdf') {
      throw new HttpError(422, 'EMPTY_RESUME', '未能从 PDF 中提取到文本内容（可能是扫描图片），请复制文字后粘贴导入')
    }
    if (ext === '.docx') {
      throw new HttpError(422, 'EMPTY_RESUME', '未能从 DOCX 中提取到文本内容，请确认文档不是空文件或纯图片')
    }
    throw new HttpError(422, 'EMPTY_RESUME', '简历内容为空，请检查文本或文件内容')
  }

  return {
    filename: displayName,
    kind: 'text',
    text: cleaned,
    chars: cleaned.length
  }
}

export default { extractResumeText, detectImageImport }

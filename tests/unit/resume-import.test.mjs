// 简历导入回归：个人情况四项保留、分条个人优势、自动版式、PDF/DOCX 证件照本地提取
import { test } from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import JSZip from 'jszip'

import { mockRespond } from '../../packages/ai/mock/index.mjs'
import { autoFitLayoutForProfile, estimateResumeLoad } from '../../packages/resume/layout.mjs'
import { autoFitLayoutForProfile as webAutoFitLayout, normalizeLayout as webNormalizeLayout } from '../../web/lib/resume-layout.js'
import { extractResumeText } from '../../server/parsers.mjs'
import {
  extractPdfPhotoCandidates,
  extractDocxPhotoCandidates,
  extractPhotoCandidatesForFile
} from '../../server/photo-extract.mjs'
import { createMockBackend } from '../../web/lib/mock-backend.js'
import { normalizeProfile } from '../../packages/shared/model.mjs'
import { tailorResume } from '../../packages/jobs/tailor.mjs'

const FOUR_FIELDS_TEXT = [
  '个人情况',
  '姓名：林知夏',
  '性别：女',
  '出生年月：2001.03',
  '政治面貌：共青团员',
  '籍贯：广东汕头',
  '求职意向：B端AI产品实习生',
  '电话：138-0000-0000',
  '邮箱：linzhixia@example.com',
  '所在地：广东汕头',
  '',
  '个人优势',
  '- 具备扎实的数据分析与用户研究能力，熟练使用 SQL 与 Python',
  '- 主导 2 个数据看板项目，推动决策效率提升30%',
  '',
  '工作经历',
  '示例科技有限公司 | 产品实习生 | 2024.01-2024.06',
  '- 负责需求调研与 PRD 撰写',
  '- 推动功能上线，使用率提升 42%',
  '',
  '教育经历',
  '示例大学 信息管理与信息系统 本科 2020.09-2024.06'
].join('\n')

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
function makePng(width, height, rgb = [210, 140, 110]) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0
    for (let x = 0; x < width; x += 1) {
      const i = y * (width * 4 + 1) + 1 + x * 4
      raw[i] = rgb[0]
      raw[i + 1] = rgb[1]
      raw[i + 2] = rgb[2]
      raw[i + 3] = 255
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body), 0)
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
function pngDimensions(dataUrl) {
  const buf = Buffer.from(String(dataUrl).split(',')[1] || '', 'base64')
  assert.equal(buf.readUInt32BE(0), 0x89504e47)
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

function buildPdfWithImages(images = [], text = 'Resume Photo Test') {
  const imgObjs = []
  const resources = []
  const contentParts = []
  if (text) contentParts.push(`BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`)
  images.forEach((img, index) => {
    const raw = Buffer.alloc(img.width * img.height * 3)
    const color = img.color || [210, 140, 110]
    for (let i = 0; i < img.width * img.height; i += 1) {
      raw[i * 3] = color[0]
      raw[i * 3 + 1] = color[1]
      raw[i * 3 + 2] = color[2]
    }
    const z = zlib.deflateSync(raw)
    const objNo = 5 + index
    imgObjs.push(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${z.length} >>\nstream\n${z.toString('latin1')}\nendstream`)
    resources.push(`/Im${index + 1} ${objNo} 0 R`)
    contentParts.push(`q ${img.displayW} 0 0 ${img.displayH} ${img.x} ${img.y} cm /Im${index + 1} Do Q`)
  })
  const content = contentParts.join('\n')
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 ${5 + images.length} 0 R >> /XObject << ${resources.join(' ')} >> >> >>`,
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    ...imgObjs,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let out = '%PDF-1.4\n'
  const offsets = [0]
  objs.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${obj}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objs.length; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

async function buildDocx(paragraphs = [], images = []) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const zip = new JSZip()
  const relEntries = ['<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>']
  const mediaEntries = []
  const drawingXml = []
  images.forEach((img, index) => {
    const rid = `rId${10 + index}`
    const name = `media/image${index + 1}.${img.ext || 'png'}`
    relEntries.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${name}"/>`)
    mediaEntries.push({ name: `word/${name}`, data: img.buffer })
    drawingXml.push(`<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${img.cx}" cy="${img.cy}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip r:embed="${rid}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`)
  })
  const body = paragraphs.map((p) => `<w:p><w:r><w:t>${esc(p)}</w:t></w:r></w:p>`).join('') + drawingXml.join('')
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relEntries.join('')}</Relationships>`)
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}</w:body></w:document>`)
  for (const media of mediaEntries) zip.file(media.name, media.data)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

test('mock resume.structure：个人情况四项按原序保留、分条个人优势保留换行、条目顺序不变', () => {
  const r1 = mockRespond('resume.structure', { text: FOUR_FIELDS_TEXT })
  const r2 = mockRespond('resume.structure', { text: FOUR_FIELDS_TEXT })
  assert.deepEqual(r1, r2)
  const p = r1.profile
  assert.equal(p.basic.name, '林知夏')
  assert.equal(p.basic.title, 'B端AI产品实习生')
  assert.equal(p.basic.phone, '138-0000-0000')
  assert.equal(p.basic.email, 'linzhixia@example.com')
  assert.equal(p.basic.location, '广东汕头')
  assert.deepEqual(p.customFields.map((f) => f.label), ['性别', '出生年月', '政治面貌', '籍贯'])
  assert.deepEqual(p.customFields.map((f) => f.value), ['女', '2001.03', '共青团员', '广东汕头'])
  const summaryLines = p.basic.summary.split('\n')
  assert.equal(summaryLines.length, 2)
  assert.ok(summaryLines[0].includes('数据分析'))
  assert.ok(summaryLines[1].includes('决策效率提升30%'))
  assert.equal(p.items.length, 2)
  assert.equal(p.items[0].type, 'experience')
  assert.equal(p.items[1].type, 'education')
  assert.deepEqual(p.items[0].bullets, ['负责需求调研与PRD撰写', '推动功能上线，使用率提升42%'])
  assert.ok(p.layout.spacing >= 0.8 && p.layout.spacing <= 1.3)
  assert.ok(p.layout.fontSize >= 9 && p.layout.fontSize <= 13)
})

test('自动版式：短文本放大填充、长文本收紧（前后端规则一致）', () => {
  const shortProfile = normalizeProfile({
    basic: { name: '短简历', title: '产品经理', summary: '一句话优势。' }
  })
  const longBullets = Array.from({ length: 60 }, (_, i) => `负责模块 ${i + 1} 的需求分析、设计与交付，推动使用率提升 ${i + 10}%`)
  const longProfile = normalizeProfile({
    basic: { name: '长简历', title: '产品经理' },
    skills: ['SQL', 'Python', '数据分析', '需求分析'],
    items: [{ type: 'experience', title: '产品经理', org: '示例公司', role: '产品经理', start: '2020.01', end: '至今', bullets: longBullets }]
  })
  assert.ok(estimateResumeLoad(shortProfile) < estimateResumeLoad(longProfile))
  const shortLayout = autoFitLayoutForProfile(shortProfile)
  const longLayout = autoFitLayoutForProfile(longProfile)
  assert.ok(shortLayout.fontSize > 9.5, `短简历应放大字号，实际 ${shortLayout.fontSize}`)
  assert.ok(shortLayout.marginMm > 10 || shortLayout.spacing > 1)
  assert.ok(longLayout.fontSize <= 9.5, `长简历应收紧字号，实际 ${longLayout.fontSize}`)
  assert.ok(longLayout.lineHeight <= 1.3)
  assert.equal(longLayout.marginMm, 8)
  assert.ok(shortLayout.spacing >= 1)
  assert.ok(longLayout.spacing <= 1)
  assert.deepEqual(webAutoFitLayout(shortProfile), shortLayout)
  // spacing 为可选字段：旧数据 3 字段布局保持兼容
  assert.deepEqual(webNormalizeLayout({ fontSize: 10, lineHeight: 1.4, marginMm: 12 }), { fontSize: 10, lineHeight: 1.4, marginMm: 12 })
  assert.equal(webNormalizeLayout({ spacing: 1.17 }).spacing, 1.15)
})

test('PDF 证件照本地提取：高置信头像 + 排除图标；中心小图判为低置信；无图返回空', async () => {
  const pdf = buildPdfWithImages([
    { width: 120, height: 150, displayW: 60, displayH: 75, x: 450, y: 650, color: [220, 150, 120] },
    { width: 8, height: 8, displayW: 8, displayH: 8, x: 40, y: 40, color: [20, 20, 20] }
  ], 'Resume With Photo')
  const result = await extractResumeText({ filename: 'resume.pdf', base64: pdf.toString('base64') })
  assert.ok(result.text.includes('Resume With Photo'))
  assert.ok(result.photo.startsWith('data:image/png;base64,'), `应提取 PDF 内嵌头像，实际前缀 ${String(result.photo).slice(0, 30)}`)
  assert.equal(result.photoConfidence, 'high')
  assert.equal(result.photoSource, 'pdf')
  assert.equal(result.photoCandidates.length, 1, '小图标应被排除')
  assert.deepEqual(pngDimensions(result.photo), { width: 120, height: 150 })

  const lowPdf = buildPdfWithImages([
    { width: 80, height: 100, displayW: 26, displayH: 32, x: 100, y: 100, color: [180, 160, 140] }
  ], 'Low Confidence Photo')
  const low = await extractResumeText({ filename: 'low.pdf', base64: lowPdf.toString('base64') })
  assert.ok(low.photo.startsWith('data:image/png;base64,'))
  assert.equal(low.photoConfidence, 'low')

  const noImgPdf = buildPdfWithImages([], 'No Photo Resume')
  const none = await extractResumeText({ filename: 'none.pdf', base64: noImgPdf.toString('base64') })
  assert.equal(none.photo, '')
  assert.equal(none.photoConfidence, 'none')
  assert.deepEqual(none.photoCandidates, [])
  assert.deepEqual(await extractPdfPhotoCandidates(noImgPdf), [])

  const txt = await extractResumeText({ filename: 'resume.txt', text: FOUR_FIELDS_TEXT })
  assert.equal(txt.photo, '')
  assert.equal(txt.photoConfidence, 'none')
})

test('DOCX 证件照本地提取：内嵌头像高置信、排除图标、无图返回空', async () => {
  const docx = await buildDocx(FOUR_FIELDS_TEXT.split('\n'), [
    { buffer: makePng(120, 150, [210, 140, 110]), cx: 720000, cy: 900000 },
    { buffer: makePng(32, 32, [30, 30, 30]), cx: 288000, cy: 288000 }
  ])
  const result = await extractResumeText({ filename: 'resume.docx', base64: docx.toString('base64') })
  assert.ok(result.text.includes('林知夏'))
  assert.ok(result.text.includes('政治面貌'))
  assert.ok(result.photo.startsWith('data:image/png;base64,'))
  assert.equal(result.photoConfidence, 'high')
  assert.equal(result.photoSource, 'docx')
  assert.equal(result.photoCandidates.length, 1, '32x32 图标应被排除')
  assert.deepEqual(pngDimensions(result.photo), { width: 120, height: 150 })

  const noImg = await buildDocx(['姓名：无图简历', '教育经历', '示例大学 本科'], [])
  const none = await extractResumeText({ filename: 'noimg.docx', base64: noImg.toString('base64') })
  assert.equal(none.photo, '')
  assert.equal(none.photoConfidence, 'none')
  assert.deepEqual(await extractDocxPhotoCandidates(noImg), [])

  assert.deepEqual(await extractPhotoCandidatesForFile({ filename: 'resume.txt', buffer: Buffer.from('姓名：张三') }), [])
})

test('演示模式 mock-backend：个人情况四项、分条优势、自动版式在保存/优化后仍保留', async () => {
  const backend = createMockBackend()
  await backend.init()
  const structured = await backend.api('POST', '/resumes/structure', { text: FOUR_FIELDS_TEXT })
  const profile = structured.profile
  assert.deepEqual(profile.customFields.map((f) => f.label), ['性别', '出生年月', '政治面貌', '籍贯'])
  assert.equal(profile.basic.summary.split('\n').length, 2)
  assert.ok(profile.layout.spacing >= 0.8)
  const saved = await backend.api('PUT', '/profile', { profile })
  assert.deepEqual(saved.profile.customFields, profile.customFields)
  const created = await backend.api('POST', '/resumes', { name: '主简历', kind: 'master', content: saved.profile })
  assert.deepEqual(created.resume.content.customFields, profile.customFields)
  const optimized = await backend.api('POST', '/resumes/optimize', { profile: saved.profile, mode: 'conservative' })
  assert.deepEqual(optimized.content.customFields, profile.customFields)
  assert.ok(optimized.content.basic.summary.includes('\n'))
  assert.deepEqual(optimized.content.layout, profile.layout)
})

test('岗位定制兜底：保留 customFields、分条个人优势与自动版式 spacing', async () => {
  const profile = mockRespond('resume.structure', { text: FOUR_FIELDS_TEXT }).profile
  const result = await tailorResume({
    ai: { chat: async () => { throw new Error('offline') } },
    profile,
    job: { title: 'B端产品经理', company: '示例科技' },
    mode: 'conservative'
  })
  assert.deepEqual(result.content.customFields, profile.customFields)
  assert.deepEqual(result.content.layout, profile.layout)
  assert.ok(result.content.basic.summary.includes('数据分析'))
})

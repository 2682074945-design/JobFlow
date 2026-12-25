// 简历导入 API 回归：个人情况四项/分条优势保留、自动版式、DOCX 证件照本地提取、保存与优化保留
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import JSZip from 'jszip'
import { createApp } from '../../server/index.mjs'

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
  '- 主导 2 个数据看板项目，推动决策效率提升 30%',
  '',
  '工作经历',
  '示例科技有限公司 | 产品实习生 | 2024.01-2024.06',
  '- 负责需求调研与 PRD 撰写',
  '- 推动功能上线，使用率提升 42%'
].join('\n')

function crc32(buf) {
  const table = (() => {
    const t = new Uint32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      t[n] = c >>> 0
    }
    return t
  })()
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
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
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

async function buildDocx(paragraphs, images = []) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const zip = new JSZip()
  const rels = ['<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>']
  const drawings = []
  const media = []
  images.forEach((img, i) => {
    const rid = `rId${10 + i}`
    const name = `media/photo${i + 1}.png`
    rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${name}"/>`)
    media.push({ name: `word/${name}`, data: img.buffer })
    drawings.push(`<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${img.cx}" cy="${img.cy}"/><a:graphic><a:graphicData><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip r:embed="${rid}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`)
  })
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`)
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${esc(p)}</w:t></w:r></w:p>`).join('')}${drawings.join('')}</w:body></w:document>`)
  for (const item of media) zip.file(item.name, item.data)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

async function startApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-import-api-'))
  const app = await createApp({ dataDir: dir, env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '' } })
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${app.server.address().port}`
  const request = async (method, pathname, body) => {
    const headers = {}
    let payload
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    const res = await fetch(`${base}${pathname}`, { method, headers, body: payload })
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { json = null }
    return { status: res.status, ok: res.ok, json, text }
  }
  return {
    app,
    request,
    close: async () => {
      await new Promise((resolve) => app.server.close(resolve))
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }
}

test('API 简历导入：DOCX 自动提取证件照、排除图标；无图返回空且保留手动入口数据', async () => {
  const ctx = await startApp()
  try {
    const docx = await buildDocx(FOUR_FIELDS_TEXT.split('\n'), [
      { buffer: makePng(120, 150, [210, 140, 110]), cx: 720000, cy: 900000 },
      { buffer: makePng(32, 32, [30, 30, 30]), cx: 288000, cy: 288000 }
    ])
    const r = await ctx.request('POST', '/api/resumes/import', {
      filename: '带照片简历.docx',
      base64: docx.toString('base64')
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.kind, 'text')
    assert.ok(r.json.text.includes('林知夏'))
    assert.ok(r.json.photo.startsWith('data:image/png;base64,'))
    assert.equal(r.json.photoConfidence, 'high')
    assert.equal(r.json.photoSource, 'docx')
    assert.equal(r.json.photoCandidates.length, 1)

    const noImgDocx = await buildDocx(['姓名：无图简历', '个人优势', '- 只有文字优势'], [])
    const r2 = await ctx.request('POST', '/api/resumes/import', {
      filename: '无图简历.docx',
      base64: noImgDocx.toString('base64')
    })
    assert.equal(r2.status, 200)
    assert.equal(r2.json.photo, '')
    assert.equal(r2.json.photoConfidence, 'none')
    assert.deepEqual(r2.json.photoCandidates, [])

    const r3 = await ctx.request('POST', '/api/resumes/import', {
      filename: '纯文本.txt',
      base64: Buffer.from(FOUR_FIELDS_TEXT).toString('base64')
    })
    assert.equal(r3.status, 200)
    assert.equal(r3.json.photo, '')
    assert.equal(r3.json.photoConfidence, 'none')
  } finally {
    await ctx.close()
  }
})

test('API 结构化/保存/优化：个人情况四项按原序保留、分条优势换行与自动版式不丢失', async () => {
  const ctx = await startApp()
  try {
    const structured = await ctx.request('POST', '/api/resumes/structure', { text: FOUR_FIELDS_TEXT })
    assert.equal(structured.status, 200)
    const profile = structured.json.profile
    assert.equal(profile.basic.name, '林知夏')
    assert.deepEqual(profile.customFields.map((f) => f.label), ['性别', '出生年月', '政治面貌', '籍贯'])
    assert.deepEqual(profile.customFields.map((f) => f.value), ['女', '2001.03', '共青团员', '广东汕头'])
    assert.equal(profile.basic.summary.split('\n').length, 2)
    assert.ok(profile.layout.spacing >= 0.8 && profile.layout.spacing <= 1.3)
    assert.ok(profile.layout.fontSize >= 9 && profile.layout.fontSize <= 13)

    const saved = await ctx.request('PUT', '/api/profile', { profile })
    assert.equal(saved.status, 200)
    assert.deepEqual(saved.json.profile.customFields, profile.customFields)
    assert.deepEqual(saved.json.profile.layout, profile.layout)
    const state = await ctx.request('GET', '/api/state')
    assert.deepEqual(state.json.profile.customFields, profile.customFields)
    assert.equal(state.json.profile.basic.summary.split('\n').length, 2)

    const created = await ctx.request('POST', '/api/resumes', { name: '主简历', kind: 'master', content: saved.json.profile })
    assert.equal(created.status, 200)
    assert.deepEqual(created.json.resume.content.customFields, profile.customFields)
    assert.deepEqual(created.json.resume.content.layout, profile.layout)

    const optimized = await ctx.request('POST', '/api/resumes/optimize', { profile: saved.json.profile, mode: 'conservative' })
    assert.equal(optimized.status, 200)
    assert.deepEqual(optimized.json.content.customFields, profile.customFields)
    assert.ok(optimized.json.content.basic.summary.includes('\n'))
    assert.deepEqual(optimized.json.content.layout, profile.layout)

    // 旧客户端仅更新 basic/skills 时不会清空 customFields
    const partial = await ctx.request('PUT', `/api/resumes/${created.json.resume.id}`, {
      content: {
        basic: { ...profile.basic, name: '林知夏（改）' },
        skills: profile.skills,
        items: profile.items
      }
    })
    assert.equal(partial.status, 200)
    assert.deepEqual(partial.json.resume.content.customFields, profile.customFields)
  } finally {
    await ctx.close()
  }
})

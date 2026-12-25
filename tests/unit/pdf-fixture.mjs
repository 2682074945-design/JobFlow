// 测试用最小合成 PDF（中国字 + 粗体 + 下划线 + 分栏 + 裁剪图片），全部使用虚构数据，不包含真实简历。
import zlib from 'node:zlib'

function toHex(n, pad = 4) {
  return Number(n).toString(16).padStart(pad, '0').toUpperCase()
}

function buildCMap(chars) {
  const pairs = chars.map((ch, idx) => `<${toHex(idx + 1)}> <${toHex(ch.codePointAt(0))}>`)
  const blocks = []
  for (let i = 0; i < pairs.length; i += 90) {
    const chunk = pairs.slice(i, i + 90)
    blocks.push(`${chunk.length} beginbfchar\n${chunk.join('\n')}\nendbfchar`)
  }
  return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${blocks.join('\n')}
endcmap
CMapName currentdict /CMap defineresource pop
end
end`
}

export function buildChinesePdf({ pages = [], images = [], version = '1.4' } = {}) {
  const texts = []
  for (const page of pages) {
    for (const line of (page.lines || [])) {
      if (line.text) texts.push(line.text)
      for (const col of (line.columns || [])) if (col && col.text) texts.push(col.text)
    }
  }
  const chars = Array.from(new Set([...texts.join(''), ...texts.flatMap((t) => Array.from(t))]))
  const orderedChars = Array.from(new Set(chars))
  const cid = new Map(orderedChars.map((ch, idx) => [ch, idx + 1]))
  const encodeText = (text) => Array.from(String(text)).map((ch) => toHex(cid.get(ch) || 32)).join('')
  const cmap = buildCMap(orderedChars)
  const spaceCid = cid.get(' ')
  const widthEntry = spaceCid ? ` /W [${spaceCid} [300]]` : ''

  const pageCount = Math.max(1, pages.length)
  const pageIds = []
  const contentIds = []
  for (let i = 0; i < pageCount; i += 1) {
    pageIds.push(10 + i * 2)
    contentIds.push(11 + i * 2)
  }
  const imageIds = images.map((_, idx) => 11 + pageCount * 2 + idx)
  const fontRegular = 3
  const fontBold = 4
  const descRegular = 5
  const descBold = 6
  const descriptorRegular = 7
  const descriptorBold = 8
  const toUnicodeId = 9

  const contentStreams = []
  for (let pi = 0; pi < pageCount; pi += 1) {
    const page = pages[pi] || {}
    const parts = []
    for (const line of (page.lines || [])) {
      const font = line.bold ? '/F2' : '/F1'
      const size = Number(line.fontSize) || 10
      const x = Number(line.x) || 42
      const y = Number(line.y) || 700
      if (line.text) {
        parts.push(`BT ${font} ${size} Tf ${x} ${y} Td <${encodeText(line.text)}> Tj ET`)
      }
      for (const col of (line.columns || [])) {
        if (!col || !col.text) continue
        const colFont = col.bold ? '/F2' : '/F1'
        const colSize = Number(col.fontSize) || size
        const cx = Number(col.x) || x
        const cy = Number(col.y) || y
        parts.push(`BT ${colFont} ${colSize} Tf ${cx} ${cy} Td <${encodeText(col.text)}> Tj ET`)
        if (col.underline) {
          const width = Math.max(8, Array.from(String(col.text || '')).length * colSize * 0.97)
          parts.push(`q 0 0 0 rg ${cx} ${(cy - 1.5).toFixed(2)} ${width.toFixed(2)} 0.8 re f Q`)
        }
      }
      if (line.underline) {
        const width = Math.max(8, Array.from(String(line.text || '')).length * size * 0.97)
        parts.push(`q 0 0 0 rg ${x} ${(y - 1.5).toFixed(2)} ${width.toFixed(2)} 0.8 re f Q`)
      }
    }
    for (const img of images.filter((im) => (im.page || 1) === pi + 1)) {
      const x = Number(img.x) || 0
      const y = Number(img.y) || 0
      const w = Number(img.w) || 60
      const h = Number(img.h) || 80
      const clip = img.clip
      if (clip) {
        parts.push(`q ${clip.x} ${clip.y} ${clip.w} ${clip.h} re W n`)
      } else {
        parts.push('q')
      }
      parts.push(`q ${w} 0 0 ${h} ${x} ${y} cm /Im${img.index} Do Q`)
      parts.push('Q')
    }
    contentStreams.push(parts.join('\n'))
  }

  const objs = []
  const setObj = (id, body) => {
    while (objs.length < id) objs.push(null)
    objs[id - 1] = body
  }
  setObj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  setObj(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>`)
  setObj(fontRegular, `<< /Type /Font /Subtype /Type0 /BaseFont /JobFlowTest-Regular /Encoding /Identity-H /ToUnicode ${toUnicodeId} 0 R /DescendantFonts [${descRegular} 0 R] >>`)
  setObj(fontBold, `<< /Type /Font /Subtype /Type0 /BaseFont /JobFlowTest-Bold /Encoding /Identity-H /ToUnicode ${toUnicodeId} 0 R /DescendantFonts [${descBold} 0 R] >>`)
  setObj(descRegular, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /JobFlowTest-Regular /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorRegular} 0 R /DW 1000${widthEntry} >>`)
  setObj(descBold, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /JobFlowTest-Bold /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorBold} 0 R /DW 1000${widthEntry} >>`)
  setObj(descriptorRegular, '<< /Type /FontDescriptor /FontName /JobFlowTest-Regular /Flags 4 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 >>')
  setObj(descriptorBold, '<< /Type /FontDescriptor /FontName /JobFlowTest-Bold /Flags 4 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 140 >>')
  setObj(toUnicodeId, `<< /Length ${Buffer.byteLength(cmap)} >>\nstream\n${cmap}\nendstream`)
  for (let pi = 0; pi < pageCount; pi += 1) {
    const pageImages = images.filter((im) => (im.page || 1) === pi + 1)
    const xobj = pageImages.length
      ? ` /XObject << ${pageImages.map((im) => `/Im${im.index} ${imageIds[images.indexOf(im)]} 0 R `).join('')}>>`
      : ''
    setObj(pageIds[pi], `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >>${xobj} >> /Contents ${contentIds[pi]} 0 R >>`)
    const content = contentStreams[pi]
    setObj(contentIds[pi], `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`)
  }
  images.forEach((img, idx) => {
    const width = Number(img.width) || 200
    const height = Number(img.height) || 240
    const color = img.color || [210, 140, 110]
    const topColor = img.topColor || color
    const bottomColor = img.bottomColor || color
    const raw = Buffer.alloc(width * height * 3)
    for (let y = 0; y < height; y += 1) {
      const rowColor = y < height / 2 ? topColor : bottomColor
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 3
        raw[i] = rowColor[0]
        raw[i + 1] = rowColor[1]
        raw[i + 2] = rowColor[2]
      }
    }
    const z = zlib.deflateSync(raw)
    setObj(imageIds[idx], `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${z.length} >>\nstream\n${z.toString('latin1')}\nendstream`)
  })
  // 填补未使用对象位为空对象
  const finalObjs = objs.map((o, idx) => o || `<< /Type /Null >>`)
  let out = `%PDF-${version}\n`
  const offsets = []
  finalObjs.forEach((body, idx) => {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${idx + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${finalObjs.length + 1}\n0000000000 65535 f \n`
  offsets.forEach((off) => {
    out += `${String(off).padStart(10, '0')} 00000 n \n`
  })
  out += `trailer\n<< /Size ${finalObjs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(out, 'latin1')
}

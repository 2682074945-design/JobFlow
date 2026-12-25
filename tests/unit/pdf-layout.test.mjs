// PDF 版面感知解析、本地确定性结构化、校验回退与裁切照片提取回归（全部使用合成虚构夹具）
import test from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import { buildChinesePdf } from './pdf-fixture.mjs'
import { extractPdfLayout } from '../../server/pdf-layout.mjs'
import { extractPdfPhotoCandidates } from '../../server/photo-extract.mjs'
import { parseResumeLocal, stripInlineMarkers } from '../../packages/resume/local-parser.mjs'
import { extractResumeText } from '../../server/parsers.mjs'
import { normalizeProfile } from '../../packages/shared/model.mjs'

function advance(text, size = 10) {
  return Array.from(String(text)).length * size
}

function buildRichFixture() {
  return buildChinesePdf({
    pages: [{
      lines: [
        { text: '林知夏', x: 42, y: 790, fontSize: 21, bold: true },
        { text: '求职意向：', x: 42, y: 770, fontSize: 10 },
        { text: 'AI 产品实习生', x: 130, y: 770, fontSize: 10 },
        { text: '电话：138-0000-0000', x: 42, y: 754, fontSize: 10 },
        { text: '邮箱：linzhixia@example.com', x: 260, y: 754, fontSize: 10 },
        { text: '个\u2F08优势', x: 70, y: 720, fontSize: 13, bold: true },
        { text: '具备扎实的数据分析能力，', x: 42, y: 700, fontSize: 10, bold: true },
        { text: '能推动指标落地。', x: 42 + advance('具备扎实的数据分析能力，') + 3, y: 700, fontSize: 10 },
        { text: '主导数据看板项目，', x: 42, y: 685, fontSize: 10, bold: true },
        { text: '提升评审效率。', x: 42 + advance('主导数据看板项目，') + 3, y: 685, fontSize: 10, underline: true },
        { text: '校园经历', x: 70, y: 650, fontSize: 13, bold: true },
        { columns: [
          { text: '2023.09 – 2024.06', x: 42, y: 633, fontSize: 9.5, bold: true },
          { text: '示例大学', x: 200, y: 633, fontSize: 9.5, bold: true },
          { text: '学生会部长', x: 360, y: 633, fontSize: 9.5, bold: true }
        ] },
        { text: '组织 3 场校园活动，参与人数 200+。', x: 42, y: 615, fontSize: 10 },
        { text: '工作经历', x: 70, y: 580, fontSize: 13, bold: true },
        { columns: [
          { text: '2024.01 – 2024.06', x: 42, y: 563, fontSize: 9.5, bold: true },
          { text: '示例科技', x: 200, y: 563, fontSize: 9.5, bold: true },
          { text: '产品实习生', x: 360, y: 563, fontSize: 9.5, bold: true }
        ] },
        { text: 'AI产品需求与方案', x: 42, y: 545, fontSize: 10, bold: true },
        { text: '负责需求调研与原型设计，', x: 42 + advance('AI产品需求与方案') + 3, y: 545, fontSize: 10 },
        { text: '推动功能上线。', x: 42, y: 530, fontSize: 10 },
        { columns: [
          { text: '2023.06 – 2023.09', x: 42, y: 510, fontSize: 9.5, bold: true },
          { text: '示例网络', x: 200, y: 510, fontSize: 9.5, bold: true },
          { text: '产品助理', x: 360, y: 510, fontSize: 9.5, bold: true }
        ] },
        { text: '整理竞品资料与用户反馈，输出分析周报。', x: 42, y: 492, fontSize: 10 },
        { text: '获奖经历', x: 70, y: 460, fontSize: 13, bold: true },
        { text: '校级一等奖学金；优秀学生干部。', x: 42, y: 440, fontSize: 10 },
        { text: '项目经历', x: 70, y: 405, fontSize: 13, bold: true },
        { columns: [
          { text: '2023.02 – 2023.05', x: 42, y: 388, fontSize: 9.5, bold: true },
          { text: '数据看板助手', x: 200, y: 388, fontSize: 9.5, bold: true },
          { text: '项目负责人', x: 360, y: 388, fontSize: 9.5, bold: true }
        ] },
        { text: '设计指标卡与自动归因报告，15 人试用。', x: 42, y: 370, fontSize: 10 },
        { text: '教育经历', x: 70, y: 335, fontSize: 13, bold: true },
        { columns: [
          { text: '2020.09 – 2024.06', x: 42, y: 318, fontSize: 9.5, bold: true },
          { text: '示例大学', x: 200, y: 318, fontSize: 9.5, bold: true },
          { text: '信息管理与信息系统 本科', x: 360, y: 318, fontSize: 9.5, bold: true }
        ] },
        { text: '主修数据库原理与统计学。', x: 42, y: 300, fontSize: 10 },
        { text: '专业技能', x: 70, y: 265, fontSize: 13, bold: true },
        { text: '数据分析、SQL、Python', x: 42, y: 245, fontSize: 10 }
      ]
    }]
  })
}

test('PDF 版面解析：坐标/字号/分栏/粗体/下划线/兼容字符与动态章节顺序', async () => {
  const layout = await extractPdfLayout(buildRichFixture())
  assert.equal(layout.pageCount, 1)
  const headings = layout.lines.map((l) => l.plain.normalize('NFKC').replace(/\s+/g, ''))
  assert.ok(headings.includes('个人优势'), '兼容区字符经识别归一化为个人优势')
  assert.ok(!layout.text.includes('\u2F08'), '提取文本中的兼容部首字符已规范化')
  const workHeader = layout.lines.find((l) => l.plain.includes('2024.01') && l.plain.includes('示例科技'))
  assert.ok(workHeader, '分栏标题行应保留')
  assert.ok(workHeader.columns.length >= 3, `日期/组织/角色应识别为 3 栏，实际 ${workHeader.columns.length}`)
  const styledLine = layout.lines.find((l) => l.plain.includes('主导数据看板项目') && l.plain.includes('提升评审效率'))
  assert.ok(styledLine, '同一视觉行内粗体小标题与正文应合并')
  assert.ok(styledLine.formatted.includes('[[b:'), '粗体应转换为兼容行内格式标记')
  assert.ok(styledLine.formatted.includes('[[u:') || styledLine.formatted.includes('[[bu:'), '下划线应转换为兼容行内格式标记')

  const { profile, warnings } = parseResumeLocal({ text: layout.formattedText, layout })
  assert.deepEqual(warnings, [])
  assert.equal(profile.basic.name, '林知夏')
  assert.equal(profile.basic.title, 'AI产品实习生')
  assert.equal(profile.basic.phone, '138-0000-0000')
  assert.equal(profile.basic.email, 'linzhixia@example.com')
  const summaryLines = profile.basic.summary.split('\n').filter(Boolean)
  assert.equal(summaryLines.length, 2, '两段个人优势应合并自然折行并保留为两段')
  assert.ok(summaryLines.every((l) => !['个人优势', '工作经历', '项目经历', '教育经历', '专业技能'].includes(stripInlineMarkers(l).normalize('NFKC').replace(/\s+/g, ''))))
  assert.ok(profile.basic.summary.includes('[[b:'), '摘要应保留粗体')
  assert.ok(profile.basic.summary.includes('[[u:') || profile.basic.summary.includes('[[bu:'), '摘要应保留下划线')
  assert.equal(stripInlineMarkers(summaryLines.join('')).replace(/\s+/g, '').includes('个人优势'), false)

  const types = profile.items.map((it) => it.type)
  assert.deepEqual(types, ['experience', 'experience', 'project', 'education'])
  assert.equal(profile.items[0].start, '2024.01')
  assert.equal(profile.items[0].end, '2024.06')
  assert.equal(profile.items[0].org, '示例科技')
  assert.equal(profile.items[0].role, '产品实习生')
  assert.equal(profile.items[0].bullets.length, 1, '同一要点自然折行应合并为一个要点')
  assert.ok(profile.items[0].bullets[0].includes('[[b:'), '要点保留行首粗体小标题')
  assert.ok(profile.items[0].bullets[0].includes('推动功能上线'), '要点自然折行内容完整保留')
  assert.equal(profile.items[1].org, '示例网络')
  assert.equal(profile.items[3].org, '示例大学')
  assert.ok(profile.items[3].role.includes('本科'))

  assert.deepEqual(profile.customSections.map((s) => ({ title: s.title, kind: s.kind })), [
    { title: '校园经历', kind: 'entries' },
    { title: '获奖经历', kind: 'lines' }
  ])
  assert.equal(profile.customSections[0].items.length, 1)
  assert.equal(profile.customSections[0].items[0].org, '示例大学')
  assert.equal(profile.customSections[1].lines.length, 1)
  assert.deepEqual(profile.sectionOrder, ['summary', 'sec_1', 'experience', 'sec_2', 'project', 'education', 'skills'], '原章节顺序应保留')
  assert.deepEqual(profile.skills, ['数据分析', 'SQL', 'Python'])
  assert.equal(normalizeProfile(profile).sectionOrder.length, 7)
})

test('文本输入回退：标题混入摘要、空节、正文无归属、电话邮箱粘连均不静默丢失并提示核对', () => {
  const glued = parseResumeLocal({
    text: [
      '林知夏',
      '求职意向：AI 产品实习生',
      '电话：13800000000 linzhixia@example.com',
      '个人简介：工作经历',
      '工作经历',
      '项目经历',
      '教育经历',
      '专业技能'
    ].join('\n')
  })
  assert.equal(glued.profile.basic.phone, '13800000000')
  assert.equal(glued.profile.basic.email, 'linzhixia@example.com')
  assert.ok(glued.warnings.some((w) => w.includes('粘连') || w.includes('拆分')))
  assert.equal(glued.profile.basic.summary, '', '摘要中混入的章节标题应移出')
  assert.ok(glued.warnings.some((w) => w.includes('未识别到正文')), '空节应提示核对')
  assert.ok(glued.warnings.some((w) => w.includes('摘要中混入章节标题')), '摘要混入标题应提示')

  const lateHeadings = parseResumeLocal({
    text: [
      '林知夏',
      '求职意向：AI 产品实习生',
      '电话：13800000000 邮箱：linzhixia@example.com',
      '具备扎实的数据分析能力，能推动指标落地。',
      '负责需求调研与原型设计，推动功能上线。',
      '个人优势',
      '工作经历',
      '项目经历',
      '教育经历',
      '专业技能'
    ].join('\n')
  })
  const serialized = JSON.stringify(linkedProfileForText(lateHeadings.profile))
  assert.ok(serialized.includes('具备扎实的数据分析能力'), '未归属章节的正文应保留，不静默丢弃')
  assert.ok(serialized.includes('负责需求调研与原型设计'), '未归属章节的正文应保留，不静默丢弃')
  assert.ok(lateHeadings.warnings.some((w) => w.includes('未归类正文') || w.includes('未识别正文归属')))
  assert.equal(lateHeadings.profile.basic.summary.split('\n').filter(Boolean).some((l) => ['个人优势', '工作经历', '项目经历', '教育经历', '专业技能'].includes(stripInlineMarkers(l).trim())), false)
})

function linkedProfileForText(profile) {
  return {
    summary: profile.basic.summary,
    items: profile.items,
    customSections: profile.customSections,
    skills: profile.skills
  }
}

test('PDF 文字提取接口返回格式文本、纯文本与版面元数据，照片仍可提取', async () => {
  const pdf = buildRichFixture()
  const res = await extractResumeText({ filename: '虚构简历.pdf', base64: pdf.toString('base64') })
  assert.equal(res.kind, 'text')
  assert.ok(res.layout && res.layout.lines.length > 0)
  assert.ok(res.text.includes('[['), 'text 保留粗体/下划线标记供结构解析')
  assert.ok(!res.plainText.includes('[['), 'plainText 不包含标记，供界面展示')
  assert.ok(res.plainText.includes('个人优势'))
  assert.equal(res.text.includes('\u2F08'), false)
  const parsed = parseResumeLocal({ text: res.text, layout: res.layout })
  assert.equal(parsed.profile.items.length, 4)
  assert.equal(parsed.profile.basic.summary.split('\n').filter(Boolean).length, 2)
})

test('PDF 证件照：按可见裁切区域识别头像并采用竖向裁切比例，未裁切的横向图不误报', async () => {
  const clippedPdf = buildChinesePdf({
    pages: [{ lines: [{ text: '示例用户', x: 42, y: 790, fontSize: 20, bold: true }] }],
    images: [{
      index: 1,
      page: 1,
      width: 480,
      height: 300,
      color: [210, 140, 110],
      x: 400,
      y: 700,
      w: 120,
      h: 80,
      clip: { x: 430, y: 705, w: 60, h: 75 }
    }]
  })
  const candidates = await extractPdfPhotoCandidates(clippedPdf)
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].clipped, true)
  assert.ok(candidates[0].width < 480 && candidates[0].height < 300)
  const ratio = candidates[0].displayWidthMm / candidates[0].displayHeightMm
  assert.ok(ratio >= 0.55 && ratio <= 0.92, `裁剪后的显示比例应为竖向头像，实际 ${ratio}`)
  assert.equal(candidates[0].confidence, 'high')

  const landscapePdf = buildChinesePdf({
    pages: [{ lines: [{ text: '示例用户', x: 42, y: 790, fontSize: 20, bold: true }] }],
    images: [{
      index: 1,
      page: 1,
      width: 480,
      height: 300,
      color: [210, 140, 110],
      x: 400,
      y: 700,
      w: 120,
      h: 80
    }]
  })
  assert.deepEqual(await extractPdfPhotoCandidates(landscapePdf), [])
})

test('PDF 裁切头像方向：按页面可见区域裁剪后上下方向与 PDF 渲染一致', async () => {
  const pdf = buildChinesePdf({
    pages: [{ lines: [{ text: '示例用户', x: 42, y: 790, fontSize: 20, bold: true }] }],
    images: [{
      index: 1,
      page: 1,
      width: 200,
      height: 240,
      topColor: [255, 0, 0],
      bottomColor: [0, 0, 255],
      x: 100,
      y: 500,
      w: 120,
      h: 160,
      clip: { x: 110, y: 510, w: 100, h: 140 }
    }]
  })
  const candidates = await extractPdfPhotoCandidates(pdf)
  assert.equal(candidates.length, 1)
  const c = candidates[0]
  assert.equal(c.clipped, true)
  assert.ok(c.displayWidthMm / c.displayHeightMm >= 0.55 && c.displayWidthMm / c.displayHeightMm <= 0.92)
  const png = Buffer.from(String(c.dataUrl).split(',')[1] || '', 'base64')
  const idats = []
  let offset = 8
  while (offset < png.length) {
    const len = png.readUInt32BE(offset)
    const type = png.slice(offset + 4, offset + 8).toString('ascii')
    if (type === 'IDAT') idats.push(png.slice(offset + 8, offset + 8 + len))
    offset += 12 + len
  }
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  const raw = zlib.inflateSync(Buffer.concat(idats))
  const stride = width * 4 + 1
  const pixel = (x, y) => {
    const i = y * stride + 1 + x * 4
    return [raw[i], raw[i + 1], raw[i + 2]]
  }
  const top = pixel(width >> 1, 2)
  const bottom = pixel(width >> 1, height - 3)
  assert.ok(top[0] > 200 && top[2] < 80, `裁切顶部应保持原图顶部红色，实际 ${top}`)
  assert.ok(bottom[2] > 200 && bottom[0] < 80, `裁切底部应保持原图底部蓝色，实际 ${bottom}`)
})

test('技能章节：保留多行粗体小标题+正文，技能 token 提取不改写原文', async () => {
  const advance = (text, size = 10) => Array.from(String(text)).length * size
  const rows = [
    { label: '平台与技术', content: 'Java、Spring Boot、MySQL、Redis', y: 300 },
    { label: '工具与协作', content: 'Git、Docker、Jenkins', y: 282 },
    { label: '数据分析', content: 'Excel、SQL、Python', y: 264 }
  ]
  const pdf = buildChinesePdf({
    pages: [{
      lines: [
        { text: '示例用户', x: 42, y: 790, fontSize: 21, bold: true },
        { text: '专业技能', x: 70, y: 340, fontSize: 13, bold: true },
        ...rows.flatMap((row) => [
          { text: row.label, x: 42, y: row.y, fontSize: 10, bold: true },
          { text: row.content, x: 42 + advance(row.label) + 3, y: row.y, fontSize: 10 }
        ])
      ]
    }]
  })
  const layout = await extractPdfLayout(pdf)
  const { profile, warnings } = parseResumeLocal({ text: layout.formattedText, layout })
  assert.deepEqual(warnings, [])
  assert.equal(profile.skillLines.length, 3)
  assert.deepEqual(profile.skillLines, rows.map((row) => ({ label: row.label, content: row.content })))
  assert.deepEqual(profile.skills, ['Java', 'Spring Boot', 'MySQL', 'Redis', 'Git', 'Docker', 'Jenkins', 'Excel', 'SQL', 'Python'])
  assert.equal(normalizeProfile(profile).skillLines.length, 3)

  const textOnly = parseResumeLocal({
    text: [
      '姓名：示例用户',
      '专业技能',
      '平台与技术：Java、Spring Boot、MySQL、Redis',
      '工具与协作：Git、Docker、Jenkins',
      '数据分析：Excel、SQL、Python'
    ].join('\n')
  })
  assert.deepEqual(textOnly.profile.skillLines, rows.map((row) => ({ label: row.label, content: row.content })))
  assert.deepEqual(textOnly.profile.skills, profile.skills)
})


test('原文还原：日期连接线/今、中英数字空格清理、英文词组与部首错字归一', () => {
  assert.equal(stripInlineMarkers('[[b:AI 产品]]'), 'AI 产品')
  const text = [
    '姓名：林知夏',
    '联系电话：138-0000-0000',
    '电子邮箱：linzhixia@example.com',
    '个人优势',
    'AI 产品设计与评测 参与 B 端与 C 端项目，覆盖 Bad Case 分析与 Client Portal，提升10 个目标岗位与8 轮模拟面试。',
    '工作经历',
    '示例科技 产品实习生 2026.03—2026.07',
    '- AI需求分析与方案设计 负责示例项目，输出 PDF 导出与 App 首页，提升CTR 由30%至45%。',
    '教育经历',
    '示例大学 信息管理 本科 2025.09–今',
    '- 研究方向 生成式人工智能与 Bad Case 分析',
    '- 课题 首⻚视⻆成⻓与⻰腾出行数据研究'
  ].join('\n')
  const { profile } = parseResumeLocal({ text })
  const summary = profile.basic.summary
  assert.equal(summary.includes('AI产品设计与评测参与B端与C端项目'), true)
  for (const bad of ['AI 产品', 'B 端', 'C 端', 'Bad Case 分析', '10 个', '8 轮', 'PDF 导出', 'App 首页', 'CTR 由']) {
    assert.equal((summary + '\n' + profile.items.flatMap((it) => it.bullets).join('\n')).includes(bad), false, `不应残留 ${bad}`)
  }
  assert.ok(summary.includes('Bad Case分析') && summary.includes('Client Portal'), '英文词组内部空格保留，与中文之间多余空格清理')
  const work = profile.items.find((it) => it.type === 'experience')
  assert.equal(work.start, '2026.03')
  assert.equal(work.end, '2026.07')
  assert.equal(work.dateDash, '—')
  const edu = profile.items.find((it) => it.type === 'education')
  assert.equal(edu.start, '2025.09')
  assert.equal(edu.end, '今')
  assert.equal(edu.dateDash, '–')
  const all = JSON.stringify(profile)
  assert.ok(all.includes('首页视角成长') && all.includes('龙腾出行'))
  assert.ok(!/[\u2E80-\u2EFF]/.test(all), '解析结果不应含 CJK 部首变体')
})

// 普通简历导入/结构化默认本机解析、动态章节、照片裁切、保存与 AI 优化保留、live 配置下不联网
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../../server/index.mjs'
import { buildChinesePdf } from '../unit/pdf-fixture.mjs'

async function startApp({ fetchImpl } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-local-api-'))
  const calls = []
  const fetcher = fetchImpl || (async (url) => {
    calls.push(String(url))
    throw new Error('测试不应访问网络')
  })
  const app = await createApp({
    dataDir: dir,
    env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '' },
    fetchImpl: fetcher
  })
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
    calls,
    close: async () => {
      await new Promise((resolve) => app.server.close(resolve))
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }
}

function makePdf() {
  const advance = (text, size = 10) => Array.from(String(text)).length * size
  return buildChinesePdf({
    pages: [{
      lines: [
        { text: '林知夏', x: 42, y: 790, fontSize: 21, bold: true },
        { text: '求职意向：', x: 42, y: 770, fontSize: 10 },
        { text: 'AI 产品实习生', x: 130, y: 770, fontSize: 10 },
        { text: '电话：138-0000-0000', x: 42, y: 754, fontSize: 10 },
        { text: '邮箱：linzhixia@example.com', x: 260, y: 754, fontSize: 10 },
        { text: '个人优势', x: 70, y: 720, fontSize: 13, bold: true },
        { text: '具备扎实的数据分析能力，', x: 42, y: 700, fontSize: 10, bold: true },
        { text: '能推动指标落地。', x: 42 + advance('具备扎实的数据分析能力，') + 3, y: 700, fontSize: 10 },
        { text: '主导数据看板项目，提升评审效率。', x: 42, y: 685, fontSize: 10, bold: true, underline: true },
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
        { text: '负责需求调研与原型设计，推动功能上线。', x: 42, y: 545, fontSize: 10 },
        { text: '项目经历', x: 70, y: 510, fontSize: 13, bold: true },
        { columns: [
          { text: '2023.02 – 2023.05', x: 42, y: 493, fontSize: 9.5, bold: true },
          { text: '数据看板助手', x: 200, y: 493, fontSize: 9.5, bold: true },
          { text: '项目负责人', x: 360, y: 493, fontSize: 9.5, bold: true }
        ] },
        { text: '设计指标卡与自动归因报告。', x: 42, y: 475, fontSize: 10 },
        { text: '教育经历', x: 70, y: 440, fontSize: 13, bold: true },
        { columns: [
          { text: '2020.09 – 2024.06', x: 42, y: 423, fontSize: 9.5, bold: true },
          { text: '示例大学', x: 200, y: 423, fontSize: 9.5, bold: true },
          { text: '信息管理与信息系统 本科', x: 360, y: 423, fontSize: 9.5, bold: true }
        ] },
        { text: '主修数据库原理与统计学。', x: 42, y: 405, fontSize: 10 },
        { text: '专业技能', x: 70, y: 370, fontSize: 13, bold: true },
        { text: '平台与技术', x: 42, y: 350, fontSize: 10, bold: true },
        { text: 'Java、Spring Boot、MySQL', x: 42 + advance('平台与技术') + 3, y: 350, fontSize: 10 },
        { text: '工具与协作', x: 42, y: 332, fontSize: 10, bold: true },
        { text: 'Git、Docker', x: 42 + advance('工具与协作') + 3, y: 332, fontSize: 10 },
        { text: '数据分析', x: 42, y: 314, fontSize: 10, bold: true },
        { text: 'Excel、SQL、Python', x: 42 + advance('数据分析') + 3, y: 314, fontSize: 10 }
      ]
    }],
    images: [{
      index: 1,
      page: 1,
      width: 480,
      height: 300,
      color: [210, 140, 110],
      x: 420,
      y: 700,
      w: 120,
      h: 80,
      clip: { x: 450, y: 705, w: 60, h: 75 }
    }]
  })
}

test('API 本机导入：PDF 版面元数据、纯文本、裁切照片，结构化保留顺序/自定义章节与格式', async () => {
  const ctx = await startApp()
  try {
    const pdf = makePdf()
    const imp = await ctx.request('POST', '/api/resumes/import', {
      filename: '虚构简历.pdf',
      base64: pdf.toString('base64')
    })
    assert.equal(imp.status, 200)
    assert.equal(imp.json.kind, 'text')
    assert.ok(imp.json.layout && imp.json.layout.lines.length > 0)
    assert.ok(imp.json.text.includes('[['))
    assert.ok(!imp.json.plainText.includes('[['))
    assert.ok(imp.json.plainText.includes('个人优势'))
    assert.equal(imp.json.photoConfidence, 'high')
    assert.equal(imp.json.photoSource, 'pdf')
    assert.ok(imp.json.photo.startsWith('data:image/png;base64,'))
    assert.equal(imp.json.photoCandidates[0].clipped, true)
    assert.ok(imp.json.photoDetails.width < 480 && imp.json.photoDetails.height < 300)
    assert.equal(ctx.calls.length, 0, 'PDF 导入不访问外网')

    const st = await ctx.request('POST', '/api/resumes/structure', {
      text: imp.json.text,
      layout: imp.json.layout
    })
    assert.equal(st.status, 200)
    assert.equal(st.json.source, 'mock')
    assert.deepEqual(st.json.warnings, [])
    const p = st.json.profile
    assert.equal(p.basic.name, '林知夏')
    assert.equal(p.basic.title, 'AI产品实习生')
    assert.equal(p.basic.phone, '138-0000-0000')
    assert.equal(p.basic.email, 'linzhixia@example.com')
    const summaryLines = p.basic.summary.split('\n').filter(Boolean)
    assert.equal(summaryLines.length, 2)
    assert.ok(p.basic.summary.includes('[['))
    assert.ok(summaryLines.every((l) => !['个人优势', '工作经历', '项目经历', '教育经历', '专业技能'].includes(l.trim())))
    assert.deepEqual(p.items.map((it) => it.type), ['experience', 'project', 'education'])
    assert.equal(p.customSections.length, 1)
    assert.equal(p.customSections[0].title, '校园经历')
    assert.equal(p.customSections[0].items[0].org, '示例大学')
    assert.equal(p.customSections[0].items[0].role, '学生会部长')
    assert.deepEqual(p.sectionOrder, ['summary', 'sec_1', 'experience', 'project', 'education', 'skills'])
    assert.deepEqual(p.skillLines, [
      { label: '平台与技术', content: 'Java、Spring Boot、MySQL' },
      { label: '工具与协作', content: 'Git、Docker' },
      { label: '数据分析', content: 'Excel、SQL、Python' }
    ])
    assert.deepEqual(p.skills, ['Java', 'Spring Boot', 'MySQL', 'Git', 'Docker', 'Excel', 'SQL', 'Python'])
    assert.equal(ctx.calls.length, 0, '结构化解析不访问外网')

    // 保存经历库：自定义章节/顺序/标题完整落盘
    p.sectionTitles.skills = '专业技能清单'
    let r = await ctx.request('PUT', '/api/profile', { profile: p })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json.profile.sectionOrder, p.sectionOrder)
    assert.equal(r.json.profile.sectionTitles.skills, '专业技能清单')
    assert.deepEqual(r.json.profile.skillLines.map((l) => l.label), ['平台与技术', '工具与协作', '数据分析'])
    assert.equal(r.json.profile.customSections[0].title, '校园经历')
    assert.equal(r.json.profile.skillLines.length, 3)
    // 局部提交未带新字段时保留原值
    r = await ctx.request('PUT', '/api/profile', { profile: { basic: { name: '林知夏（改）' } } })
    assert.equal(r.status, 200)
    assert.equal(r.json.profile.basic.name, '林知夏（改）')
    assert.equal(r.json.profile.customSections.length, 1)
    assert.deepEqual(r.json.profile.sectionOrder, p.sectionOrder)
    assert.equal(r.json.profile.sectionTitles.skills, '专业技能清单')
    assert.deepEqual(r.json.profile.skillLines.map((l) => l.label), ['平台与技术', '工具与协作', '数据分析'])

    // 新建简历：保留动态章节；局部 PUT 不清空；优化结果保留
    r = await ctx.request('POST', '/api/resumes', { name: 'AI 产品实习版', content: r.json.profile })
    assert.equal(r.status, 200)
    const resumeId = r.json.resume.id
    assert.equal(r.json.resume.content.customSections.length, 1)
    r = await ctx.request('PUT', `/api/resumes/${resumeId}`, { content: { basic: { name: '林知夏（简历）' }, summary: '' } })
    assert.equal(r.status, 200)
    assert.equal(r.json.resume.content.basic.name, '林知夏（简历）')
    assert.equal(r.json.resume.content.customSections.length, 1)
    assert.deepEqual(r.json.resume.content.sectionOrder, p.sectionOrder)
    assert.equal(r.json.resume.content.sectionTitles.skills, '专业技能清单')
    assert.equal(r.json.resume.content.skillLines.length, 3)

    const state = await ctx.request('GET', '/api/state')
    const savedProfile = state.json.profile
    const opt = await ctx.request('POST', '/api/resumes/optimize', {
      profile: savedProfile,
      mode: 'conservative'
    })
    assert.equal(opt.status, 200)
    assert.equal(opt.json.content.customSections.length, 1)
    assert.equal(opt.json.content.customSections[0].title, '校园经历')
    assert.deepEqual(opt.json.content.sectionOrder, savedProfile.sectionOrder)
    assert.equal(opt.json.content.sectionTitles.skills, '专业技能清单')
    assert.equal(opt.json.content.skillLines.length, 3)
    assert.equal(opt.json.content.skillLines[0].label, '平台与技术')
    assert.equal(ctx.calls.length, 0)
  } finally {
    await ctx.close()
  }
})

test('live 配置下普通 PDF 导入与结构化仍走本机，不调用在线模型', async () => {
  const ctx = await startApp({ fetchImpl: async (url) => { ctx.calls.push(url); throw new Error('不应联网') } })
  try {
    const s = await ctx.request('PUT', '/api/settings', {
      apiKey: 'sk-fake-local-live-key',
      baseUrl: 'http://127.0.0.1:9/v1',
      textModel: 'qwen-max'
    })
    assert.equal(s.status, 200)
    const state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.settings.mode, 'live')
    const imp = await ctx.request('POST', '/api/resumes/import', {
      filename: '虚构简历.pdf',
      base64: makePdf().toString('base64')
    })
    assert.equal(imp.status, 200)
    const st = await ctx.request('POST', '/api/resumes/structure', {
      text: imp.json.text,
      layout: imp.json.layout
    })
    assert.equal(st.status, 200)
    assert.equal(st.json.source, 'local')
    assert.equal(st.json.profile.items.length, 3)
    assert.equal(st.json.profile.customSections.length, 1)
    assert.equal(ctx.calls.length, 0, '即使配置了在线模型，普通导入/结构解析也不应联网')
  } finally {
    await ctx.close()
  }
})

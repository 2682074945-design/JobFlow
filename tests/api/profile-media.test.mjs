// 证件照与排版设置 API：profile/简历读写、mock 保留、投递快照锁定、live 请求剥离 photo、导出/导入
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../../server/index.mjs'

const PHOTO_MARKER_A = 'PHOTOMARKERA1234567890ABCDEF'
const PHOTO_MARKER_B = 'PHOTOMARKERB1234567890ABCDEFGH'
const PHOTO_A = `data:image/png;base64,${PHOTO_MARKER_A}`
const PHOTO_B = `data:image/webp;base64,${PHOTO_MARKER_B}`
const LAYOUT_A = { fontSize: 11, lineHeight: 1.5, marginMm: 14 }
const LAYOUT_B = { fontSize: 10, lineHeight: 1.25, marginMm: 20 }
const DEFAULT_LAYOUT = { fontSize: 9.5, lineHeight: 1.35, marginMm: 10 }
const FAKE_LIVE_KEY = ['sk', 'media', 'fake', 'key'].join('-')

function makeTempDir(prefix = 'jobflow-media-api-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function rmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // ignore
  }
}

async function startApp({ env = {}, fetchImpl } = {}) {
  const dir = makeTempDir()
  const app = await createApp({
    dataDir: dir,
    fetchImpl,
    env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', ...env }
  })
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const port = app.server.address().port
  const base = `http://127.0.0.1:${port}`
  async function request(method, pathname, body) {
    const headers = {}
    let payload
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    const res = await fetch(`${base}${pathname}`, { method, headers, body: payload })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    return { status: res.status, ok: res.ok, text, json }
  }
  async function close() {
    await new Promise((resolve) => app.server.close(resolve))
    rmDir(dir)
  }
  return { app, dir, base, request, close }
}

function makeProfile({ photo = PHOTO_A, layout = LAYOUT_A, name = '张三' } = {}) {
  return {
    basic: {
      name,
      title: '前端开发工程师',
      email: 'zhangsan@example.com',
      phone: '13800000000',
      location: '杭州',
      summary: '具备 React 与 Node.js 开发经验。',
      photo
    },
    layout,
    skills: ['React', 'JavaScript', 'Node.js'],
    items: [
      {
        id: 'item_exp_1',
        type: 'experience',
        title: '前端开发实习生',
        org: '示例科技有限公司',
        role: '前端开发实习生',
        start: '2024.01',
        end: '2024.06',
        bullets: ['负责公司官网页面开发', '参与组件库维护'],
        tags: ['React']
      }
    ]
  }
}

const SAMPLE_JD = [
  '岗位：前端开发工程师',
  '公司：星河科技有限公司',
  '工作地点：杭州',
  '岗位职责：',
  '1. 负责 React 前端页面开发',
  '任职要求：',
  '1. 熟悉 React、JavaScript 与 Node.js'
].join('\n')

async function createBaseJob(request, extra = {}) {
  const created = await request('POST', '/api/jobs', {
    jdText: SAMPLE_JD,
    title: '前端开发工程师',
    company: '星河科技有限公司',
    ...extra
  })
  assert.equal(created.status, 200)
  return created.json.job
}

test('API: PUT /api/profile 保存 photo/layout，GET /api/state 一致；非法 photo 400；越界 layout 规范化', async () => {
  const ctx = await startApp()
  try {
    let r = await ctx.request('PUT', '/api/profile', { profile: makeProfile({ photo: PHOTO_A, layout: LAYOUT_A }) })
    assert.equal(r.status, 200)
    assert.equal(r.json.profile.basic.photo, PHOTO_A)
    assert.deepEqual(r.json.profile.layout, LAYOUT_A)

    let state = await ctx.request('GET', '/api/state')
    assert.equal(state.status, 200)
    assert.equal(state.json.profile.basic.photo, PHOTO_A)
    assert.deepEqual(state.json.profile.layout, LAYOUT_A)
    assert.equal(state.json.profile.basic.name, '张三')

    for (const badPhoto of [
      'http://example.com/a.png',
      'https://example.com/a.png',
      'javascript:alert(1)',
      'data:image/svg+xml;base64,PHN2Zz4=',
      `data:image/png;base64,${'A'.repeat(600001)}`
    ]) {
      r = await ctx.request('PUT', '/api/profile', {
        profile: makeProfile({ photo: badPhoto, layout: LAYOUT_A })
      })
      assert.equal(r.status, 400, `非法 photo 应返回 400：${badPhoto.slice(0, 40)}`)
      assert.equal(r.json.error.code, 'VALIDATION_ERROR')
      assert.ok(/[\u4e00-\u9fa5]/.test(r.json.error.message))
    }
    // 校验失败不修改原数据
    state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.profile.basic.photo, PHOTO_A)
    assert.deepEqual(state.json.profile.layout, LAYOUT_A)

    // 越界数值按范围钳制 / 步长吸附
    r = await ctx.request('PUT', '/api/profile', {
      profile: { basic: { name: '排版测试' }, layout: { fontSize: 20, lineHeight: 0.4, marginMm: 100 }, skills: [], items: [] }
    })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json.profile.layout, { fontSize: 13, lineHeight: 1, marginMm: 25 })
    assert.equal(r.json.profile.basic.photo, PHOTO_A, '未提交 photo 时应保留原头像')

    // 非法 layout 字段回默认而不是报错
    r = await ctx.request('PUT', '/api/profile', {
      profile: { basic: { name: '排版默认' }, layout: { fontSize: 'bad', lineHeight: null, marginMm: 'x' }, skills: [], items: [] }
    })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json.profile.layout, DEFAULT_LAYOUT)
    // 显式清空 photo 应生效
    r = await ctx.request('PUT', '/api/profile', {
      profile: { basic: { name: '排版默认', photo: '' }, layout: DEFAULT_LAYOUT, skills: [], items: [] }
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.profile.basic.photo, '')
  } finally {
    await ctx.close()
  }
})

test('API: 简历 POST/PUT 保存并返回 photo/layout，旧内容自动补齐默认，非法 photo 400', async () => {
  const ctx = await startApp()
  try {
    let r = await ctx.request('POST', '/api/resumes', {
      name: '主简历',
      kind: 'master',
      content: makeProfile({ photo: PHOTO_B, layout: LAYOUT_B })
    })
    assert.equal(r.status, 200)
    const resume = r.json.resume
    assert.equal(resume.content.basic.photo, PHOTO_B)
    assert.deepEqual(resume.content.layout, LAYOUT_B)

    let list = await ctx.request('GET', '/api/resumes')
    assert.equal(list.json.resumes.length, 1)
    assert.equal(list.json.resumes[0].content.basic.photo, PHOTO_B)
    assert.deepEqual(list.json.resumes[0].content.layout, LAYOUT_B)

    // 更新为另一张头像与排版
    r = await ctx.request('PUT', `/api/resumes/${resume.id}`, {
      content: makeProfile({ photo: PHOTO_A, layout: LAYOUT_A, name: '李四' })
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.resume.content.basic.photo, PHOTO_A)
    assert.deepEqual(r.json.resume.content.layout, LAYOUT_A)
    list = await ctx.request('GET', '/api/resumes')
    assert.equal(list.json.resumes[0].content.basic.photo, PHOTO_A)
    assert.deepEqual(list.json.resumes[0].content.layout, LAYOUT_A)

    // 局部更新 content 未携带 photo/layout 时保留原值
    r = await ctx.request('PUT', `/api/resumes/${resume.id}`, {
      content: {
        basic: { name: '局部更新', title: '', email: '', phone: '', location: '', summary: '' },
        skills: ['React'],
        items: []
      }
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.resume.content.basic.photo, PHOTO_A)
    assert.deepEqual(r.json.resume.content.layout, LAYOUT_A)

    // 旧格式 content 无 photo/layout：自动补齐
    r = await ctx.request('POST', '/api/resumes', {
      name: '旧格式简历',
      kind: 'master',
      content: {
        basic: { name: '旧用户', title: '', email: '', phone: '', location: '', summary: '' },
        skills: ['React'],
        items: []
      }
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.resume.content.basic.photo, '')
    assert.deepEqual(r.json.resume.content.layout, DEFAULT_LAYOUT)

    // 非法 photo 400
    r = await ctx.request('POST', '/api/resumes', {
      name: '坏头像简历',
      kind: 'master',
      content: makeProfile({ photo: 'javascript:alert(1)' })
    })
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'VALIDATION_ERROR')
    r = await ctx.request('PUT', `/api/resumes/${resume.id}`, {
      content: makeProfile({ photo: 'data:image/svg+xml;base64,PHN2Zz4=' })
    })
    assert.equal(r.status, 400)
  } finally {
    await ctx.close()
  }
})

test('API: mock 模式 optimize 与 tailor 保留源 photo/layout，tailor 优先使用 resumeId 对应内容', async () => {
  const ctx = await startApp()
  try {
    let r = await ctx.request('PUT', '/api/profile', { profile: makeProfile({ photo: PHOTO_A, layout: LAYOUT_A }) })
    assert.equal(r.status, 200)
    const job = await createBaseJob(ctx.request)

    // 优化：profile 源
    r = await ctx.request('POST', '/api/resumes/optimize', {
      profile: makeProfile({ photo: PHOTO_A, layout: LAYOUT_A }),
      mode: 'conservative'
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.source, 'mock')
    assert.equal(r.json.content.basic.photo, PHOTO_A)
    assert.deepEqual(r.json.content.layout, LAYOUT_A)

    r = await ctx.request('POST', '/api/resumes/optimize', {
      profile: makeProfile({ photo: PHOTO_A, layout: LAYOUT_A }),
      mode: 'aggressive'
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.content.basic.photo, PHOTO_A)
    assert.deepEqual(r.json.content.layout, LAYOUT_A)

    // 定制：默认使用经历库 profile
    r = await ctx.request('POST', `/api/jobs/${job.id}/tailor`, {})
    assert.equal(r.status, 200)
    assert.equal(r.json.resume.content.basic.photo, PHOTO_A)
    assert.deepEqual(r.json.resume.content.layout, LAYOUT_A)

    // 定制：指定 resumeId 时优先使用该简历内容中的 photo/layout
    const resumeRes = await ctx.request('POST', '/api/resumes', {
      name: '带照片简历',
      kind: 'master',
      content: makeProfile({ photo: PHOTO_B, layout: LAYOUT_B, name: '李四' })
    })
    assert.equal(resumeRes.status, 200)
    const resumeId = resumeRes.json.resume.id
    r = await ctx.request('POST', `/api/jobs/${job.id}/tailor`, { resumeId, mode: 'conservative' })
    assert.equal(r.status, 200)
    assert.equal(r.json.resume.content.basic.photo, PHOTO_B)
    assert.deepEqual(r.json.resume.content.layout, LAYOUT_B)
    assert.equal(r.json.resume.content.basic.name, '李四')
  } finally {
    await ctx.close()
  }
})

test('API: 投递推进 resume_sent 锁定含 photo/layout 的快照，之后修改简历不影响快照', async () => {
  const ctx = await startApp()
  try {
    const job = await createBaseJob(ctx.request)
    let r = await ctx.request('POST', '/api/resumes', {
      name: '投递版简历',
      kind: 'master',
      content: makeProfile({ photo: PHOTO_B, layout: LAYOUT_B })
    })
    assert.equal(r.status, 200)
    const resume = r.json.resume

    r = await ctx.request('POST', '/api/applications', { jobId: job.id, stage: 'todo', resumeId: resume.id })
    assert.equal(r.status, 200)
    const app = r.json.application
    r = await ctx.request('POST', `/api/applications/${app.id}/stage`, {
      stage: 'resume_sent',
      resumeId: resume.id
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.application.stage, 'resume_sent')
    assert.equal(r.json.application.resumeSnapshot.content.basic.photo, PHOTO_B)
    assert.deepEqual(r.json.application.resumeSnapshot.content.layout, LAYOUT_B)

    // 修改简历头像与排版后，快照保持不变
    r = await ctx.request('PUT', `/api/resumes/${resume.id}`, {
      content: makeProfile({ photo: PHOTO_A, layout: LAYOUT_A, name: '修改后姓名' })
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.resume.content.basic.photo, PHOTO_A)
    const apps = await ctx.request('GET', '/api/applications')
    const saved = apps.json.applications.find((item) => item.id === app.id)
    assert.equal(saved.resumeSnapshot.content.basic.photo, PHOTO_B)
    assert.deepEqual(saved.resumeSnapshot.content.layout, LAYOUT_B)
    assert.equal(saved.resumeSnapshot.content.basic.name, '张三')
  } finally {
    await ctx.close()
  }
})

test('API 重点标记：profile/简历读写、optimize/tailor、导出导入与投递快照均保留 [[...]] 标记', async () => {
  const marker = '[[使用率提升 42%]]'
  const ctx = await startApp()
  try {
    const profile = makeProfile({ photo: PHOTO_A, layout: LAYOUT_A })
    profile.basic.summary = `负责核心页面，${marker}`
    profile.items[0].bullets = [`负责页面开发 ${marker}`, '参与组件库维护']

    // PUT profile
    let r = await ctx.request('PUT', '/api/profile', { profile })
    assert.equal(r.status, 200)
    assert.ok(r.json.profile.basic.summary.includes(marker))
    assert.ok(r.json.profile.items[0].bullets.some((b) => b.includes(marker)))
    let state = await ctx.request('GET', '/api/state')
    assert.ok(state.json.profile.basic.summary.includes(marker))

    // POST / PUT 简历
    r = await ctx.request('POST', '/api/resumes', {
      name: '带重点标记简历',
      kind: 'master',
      content: profile
    })
    assert.equal(r.status, 200)
    const resume = r.json.resume
    assert.ok(resume.content.basic.summary.includes(marker))
    assert.ok(resume.content.items[0].bullets.some((b) => b.includes(marker)))
    r = await ctx.request('PUT', `/api/resumes/${resume.id}`, {
      content: {
        ...profile,
        basic: { ...profile.basic, name: '更新后姓名' }
      }
    })
    assert.equal(r.status, 200)
    assert.ok(r.json.resume.content.basic.summary.includes(marker))
    assert.ok(r.json.resume.content.items[0].bullets.some((b) => b.includes(marker)))
    let resumes = await ctx.request('GET', '/api/resumes')
    assert.ok(resumes.json.resumes[0].content.basic.summary.includes(marker))

    // mock optimize 两种模式
    for (const mode of ['conservative', 'aggressive']) {
      r = await ctx.request('POST', '/api/resumes/optimize', { profile, mode })
      assert.equal(r.status, 200)
      assert.ok(r.json.content.basic.summary.includes(marker), `${mode} optimize 摘要应保留标记`)
      assert.ok(r.json.content.items[0].bullets.some((b) => b.includes(marker)), `${mode} optimize 要点应保留标记`)
    }

    // tailor
    const job = await createBaseJob(ctx.request)
    r = await ctx.request('POST', `/api/jobs/${job.id}/tailor`, { mode: 'conservative' })
    assert.equal(r.status, 200)
    assert.ok(r.json.resume.content.basic.summary.includes(marker))
    assert.ok(r.json.resume.content.items[0].bullets.some((b) => b.includes(marker)))

    // resume_sent 快照保留标记，之后修改简历不影响快照
    r = await ctx.request('POST', '/api/applications', { jobId: job.id, stage: 'todo', resumeId: resume.id })
    assert.equal(r.status, 200)
    const app = r.json.application
    r = await ctx.request('POST', `/api/applications/${app.id}/stage`, {
      stage: 'resume_sent',
      resumeId: resume.id
    })
    assert.equal(r.status, 200)
    assert.ok(r.json.application.resumeSnapshot.content.basic.summary.includes(marker))
    assert.ok(r.json.application.resumeSnapshot.content.items[0].bullets.some((b) => b.includes(marker)))
    await ctx.request('PUT', `/api/resumes/${resume.id}`, {
      content: {
        ...profile,
        basic: { ...profile.basic, summary: '已被修改的摘要' },
        items: [{ ...profile.items[0], bullets: ['已被修改的要点'] }]
      }
    })
    const apps = await ctx.request('GET', '/api/applications')
    const snapshotContent = apps.json.applications.find((a) => a.id === app.id).resumeSnapshot.content
    assert.ok(snapshotContent.basic.summary.includes(marker))
    assert.ok(snapshotContent.items[0].bullets.some((b) => b.includes(marker)))

    // 导出/导入往返保留标记
    const exported = (await ctx.request('GET', '/api/data/export')).json
    assert.ok(exported.profile.basic.summary.includes(marker))
    assert.ok(exported.resumes.some((item) => JSON.stringify(item.content).includes(marker)))
    r = await ctx.request('POST', '/api/data/import', { data: exported })
    assert.equal(r.status, 200)
    state = await ctx.request('GET', '/api/state')
    assert.ok(state.json.profile.basic.summary.includes(marker))
    assert.ok(state.json.resumes.some((item) => JSON.stringify(item.content).includes(marker)))
  } finally {
    await ctx.close()
  }
})

test('API: 导出/导入备份往返保留 photo/layout，非法 photo 导入 400 且不改数据', async () => {
  const ctx = await startApp()
  try {
    let r = await ctx.request('PUT', '/api/profile', { profile: makeProfile({ photo: PHOTO_A, layout: LAYOUT_A }) })
    assert.equal(r.status, 200)
    r = await ctx.request('POST', '/api/resumes', {
      name: '主简历',
      kind: 'master',
      content: makeProfile({ photo: PHOTO_B, layout: LAYOUT_B })
    })
    assert.equal(r.status, 200)
    const resumeId = r.json.resume.id

    const exportedRes = await ctx.request('GET', '/api/data/export')
    assert.equal(exportedRes.status, 200)
    const exported = exportedRes.json
    assert.equal(exported.profile.basic.photo, PHOTO_A)
    assert.deepEqual(exported.profile.layout, LAYOUT_A)
    assert.equal(exported.resumes[0].content.basic.photo, PHOTO_B)
    assert.deepEqual(exported.resumes[0].content.layout, LAYOUT_B)

    // 修改当前数据，再导入恢复
    await ctx.request('PUT', '/api/profile', { profile: { basic: { name: '临时用户' }, skills: [], items: [] } })
    await ctx.request('PUT', `/api/resumes/${resumeId}`, {
      content: makeProfile({ photo: PHOTO_A, layout: LAYOUT_A })
    })

    // 非法 photo 导入失败且不改数据
    const badImport = JSON.parse(JSON.stringify(exported))
    badImport.profile.basic.photo = 'https://example.com/photo.png'
    r = await ctx.request('POST', '/api/data/import', { data: badImport })
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'VALIDATION_ERROR')
    const stateBefore = await ctx.request('GET', '/api/state')
    assert.equal(stateBefore.json.profile.basic.name, '临时用户')

    // 合法导入：photo/layout 往返一致
    r = await ctx.request('POST', '/api/data/import', { data: exported })
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    const state = await ctx.request('GET', '/api/state')
    assert.equal(state.json.profile.basic.photo, PHOTO_A)
    assert.deepEqual(state.json.profile.layout, LAYOUT_A)
    assert.equal(state.json.resumes[0].content.basic.photo, PHOTO_B)
    assert.deepEqual(state.json.resumes[0].content.layout, LAYOUT_B)
  } finally {
    await ctx.close()
  }
})

test('API live: optimize/tailor/analyze/greeting/interviews 请求不发送头像，响应恢复源 photo/layout', async () => {
  const responses = [
    {
      name: '优化后的简历',
      content: {
        basic: { name: '张三', title: '前端开发工程师', email: '', phone: '', location: '', summary: '优化摘要' },
        skills: ['React'],
        items: []
      },
      changes: [{ section: 'summary', before: '', after: '优化摘要', reason: '测试优化' }]
    },
    {
      name: '定制简历',
      content: {
        basic: { name: '李四', title: '前端开发工程师', email: '', phone: '', location: '', summary: '定制摘要' },
        skills: ['React'],
        items: []
      },
      changes: []
    },
    {
      analysis: {
        score: 78,
        matched: ['React'],
        gaps: ['TypeScript'],
        suggestions: ['建议 1', '建议 2'],
        summary: '匹配度良好'
      }
    },
    { text: '您好，我是张三，对前端开发工程师岗位很感兴趣。', tips: ['建议 1', '建议 2', '建议 3'] },
    {
      questions: [
        { text: '请先做一个简单的自我介绍。', kind: 'opening' },
        { text: '请讲讲你最有成就感的 React 项目。', kind: 'resume' },
        { text: '你为什么想加入我们公司？', kind: 'job' }
      ]
    }
  ]
  const sentBodies = []
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body)
    sentBodies.push(body)
    const content = responses[sentBodies.length - 1]
    assert.ok(content !== undefined, `意外的第 ${sentBodies.length} 次模型调用`)
    return new Response(
      JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(content) } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }
  const ctx = await startApp({ fetchImpl })
  try {
    // 先在 mock 模式准备数据
    let r = await ctx.request('PUT', '/api/profile', { profile: makeProfile({ photo: PHOTO_A, layout: LAYOUT_A }) })
    assert.equal(r.status, 200)
    const job = await createBaseJob(ctx.request)
    r = await ctx.request('POST', '/api/resumes', {
      name: '投递简历',
      kind: 'master',
      content: makeProfile({ photo: PHOTO_B, layout: LAYOUT_B, name: '李四' })
    })
    assert.equal(r.status, 200)
    const resumeId = r.json.resume.id

    ctx.app.store.saveSettings({
      apiKey: FAKE_LIVE_KEY,
      baseUrl: 'https://ai.example.com/v1',
      textModel: 'qwen-plus',
      visionModel: 'qwen-vl-plus'
    })

    // 1) resume.optimize
    r = await ctx.request('POST', '/api/resumes/optimize', {
      profile: makeProfile({ photo: PHOTO_A, layout: LAYOUT_A }),
      mode: 'conservative'
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.source, 'live')
    assert.equal(r.json.content.basic.photo, PHOTO_A)
    assert.deepEqual(r.json.content.layout, LAYOUT_A)

    // 2) job.tailor（使用 resumeId，源为简历 B）
    r = await ctx.request('POST', `/api/jobs/${job.id}/tailor`, { resumeId, mode: 'conservative' })
    assert.equal(r.status, 200)
    assert.equal(r.json.resume.content.basic.photo, PHOTO_B)
    assert.deepEqual(r.json.resume.content.layout, LAYOUT_B)

    // 3) job.analyze
    r = await ctx.request('POST', `/api/jobs/${job.id}/analyze`, {})
    assert.equal(r.status, 200)
    assert.equal(r.json.analysis.score, 78)

    // 4) job.greeting
    r = await ctx.request('POST', `/api/jobs/${job.id}/greeting`, {})
    assert.equal(r.status, 200)
    assert.ok(r.json.greeting.text.includes('张三'))

    // 5) interview.start（带简历快照，含 photo/layout）
    r = await ctx.request('POST', '/api/interviews', {
      jobId: job.id,
      resumeId,
      style: 'standard',
      round: '一面',
      durationMin: 15
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.interview.source, 'model')
    assert.equal(r.json.interview.resumeSnapshot.content.basic.photo, PHOTO_B)
    assert.deepEqual(r.json.interview.resumeSnapshot.content.layout, LAYOUT_B)
    const interviewId = r.json.interview.id
    const detail = await ctx.request('GET', `/api/interviews/${interviewId}`)
    assert.equal(detail.json.interview.resumeSnapshot.content.basic.photo, PHOTO_B)
    assert.deepEqual(detail.json.interview.resumeSnapshot.content.layout, LAYOUT_B)

    assert.equal(sentBodies.length, 5, '五个接口各应触发一次模型调用')
    for (let i = 0; i < sentBodies.length; i += 1) {
      const bodyText = JSON.stringify(sentBodies[i])
      assert.equal(bodyText.includes('data:image'), false, `第 ${i + 1} 次请求不应包含 data:image`)
      assert.equal(bodyText.includes(PHOTO_MARKER_A), false, `第 ${i + 1} 次请求不应包含头像 A base64`)
      assert.equal(bodyText.includes(PHOTO_MARKER_B), false, `第 ${i + 1} 次请求不应包含头像 B base64`)
    }
    // optimize / tailor 的 live 提示词要求保留 [[重点]] 强调标记
    assert.ok(String(sentBodies[0].messages[0].content).includes('[[重点]]'))
    assert.ok(String(sentBodies[1].messages[0].content).includes('[[重点]]'))
  } finally {
    await ctx.close()
  }
})

// 简历证件照与排版设置：数据模型、导入校验、mock 保留、AI 剥离与导出/导入往返
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  emptyProfile,
  normalizeProfile,
  normalizeContent,
  validateImportData,
  emptyData
} from '../../packages/shared/model.mjs'
import { createStore } from '../../server/store.mjs'
import { mockRespond } from '../../packages/ai/mock/index.mjs'
import {
  stripPhotoForAI,
  restoreMediaFields,
  normalizeContent as rulesNormalizeContent
} from '../../packages/resume/rules.mjs'
import { analyzeJob } from '../../packages/jobs/analyze.mjs'
import { generateGreeting } from '../../packages/jobs/greeting.mjs'
import { tailorResume, TAILOR_SYSTEM_PROMPT, buildTailorUserPrompt } from '../../packages/jobs/tailor.mjs'
import {
  planInterview,
  evaluateAnswer,
  decideNext,
  buildReport,
  answerReverse,
  analyzeReview
} from '../../packages/interview/engine.mjs'

const PHOTO_PNG = `data:image/png;base64,${'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}`
const PHOTO_JPEG = `data:image/jpeg;base64,${'UNIQUEJPEGPHOTOMARKER1234567890ABCDEF'}`
const PHOTO_JPG = `data:image/jpg;base64,${'UNIQUEJPGPHOTOMARKER1234567890ABCDEF'}`
const PHOTO_WEBP = `data:image/webp;base64,${'UNIQUEWEBPPHOTOMARKER1234567890ABCDEF'}`
const PHOTO_LONG = `data:image/png;base64,${'A'.repeat(200000)}`
const LAYOUT_CUSTOM = { fontSize: 11.5, lineHeight: 1.6, marginMm: 16 }
const DEFAULT_LAYOUT = { fontSize: 9.5, lineHeight: 1.35, marginMm: 10 }

function tmpDir(prefix = 'jobflow-media-unit-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function rmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // ignore
  }
}

function sampleProfile(photo = PHOTO_PNG, layout = LAYOUT_CUSTOM) {
  return {
    basic: {
      name: '张三',
      title: '前端开发工程师',
      email: 'zhangsan@example.com',
      phone: '13800000000',
      location: '杭州',
      summary: '具备 React 与 Node.js 开发经验。',
      photo
    },
    layout,
    skills: ['React', 'JavaScript'],
    items: [
      {
        id: 'item_1',
        type: 'experience',
        title: '前端开发实习生',
        org: '示例科技有限公司',
        role: '前端开发实习生',
        start: '2024.01',
        end: '2024.06',
        bullets: ['负责页面开发'],
        tags: ['React']
      }
    ]
  }
}

test('model: emptyProfile 包含 photo 与默认 layout，旧数据 normalize 自动补齐', () => {
  const p = emptyProfile()
  assert.equal(p.basic.photo, '')
  assert.deepEqual(p.layout, DEFAULT_LAYOUT)
  assert.deepEqual(normalizeProfile({}), p)
  const legacy = normalizeProfile({ basic: { name: '旧用户' }, skills: ['React'], items: [] })
  assert.equal(legacy.basic.name, '旧用户')
  assert.equal(legacy.basic.photo, '')
  assert.deepEqual(legacy.layout, DEFAULT_LAYOUT)
  // 每次返回独立对象
  const p2 = emptyProfile()
  assert.notEqual(p.layout, p2.layout)
  p2.basic.photo = 'x'
  assert.equal(p.basic.photo, '')
})

test('model: normalizeProfile 保留合法图片 data URL（png/jpeg/jpg/webp/长内容/空白与大小写），清洗非法值', () => {
  for (const photo of [PHOTO_PNG, PHOTO_JPEG, PHOTO_JPG, PHOTO_WEBP, PHOTO_LONG]) {
    const p = normalizeProfile({ basic: { name: '张三', photo } })
    assert.equal(p.basic.photo, photo, `应保留合法 photo（长度 ${photo.length}）`)
  }

  const spaces = '  DATA:IMAGE/JPEG;base64, iVBORw0K\nGgoAAAAN  '
  const withSpaces = normalizeProfile({ basic: { photo: spaces } })
  assert.equal(withSpaces.basic.photo, spaces.trim(), '应容忍换行/空白与大小写 mime 并去除首尾空白')

  const invalid = [
    'http://example.com/photo.png',
    'https://example.com/photo.jpg',
    'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
    'data:text/html;base64,PHNjcmlwdD4=',
    'not-a-data-url',
    'data:image/png;base64,',
    `data:image/png;base64,${'A'.repeat(600001)}`,
    '',
    123,
    null,
    { data: 'x' }
  ]
  for (const bad of invalid) {
    const p = normalizeProfile({ basic: { name: '张三', photo: bad } })
    assert.equal(p.basic.photo, '', `非法 photo 应清洗为空串：${String(bad).slice(0, 60)}`)
  }
})

test('model: layout 默认值、范围钳制、步长吸附与非法值回默认', () => {
  assert.deepEqual(normalizeProfile({}).layout, DEFAULT_LAYOUT)
  assert.deepEqual(
    normalizeProfile({ layout: { fontSize: 20, lineHeight: 0.5, marginMm: 100 } }).layout,
    { fontSize: 13, lineHeight: 1, marginMm: 25 }
  )
  assert.deepEqual(
    normalizeProfile({ layout: { fontSize: 1, lineHeight: 3, marginMm: 1 } }).layout,
    { fontSize: 9, lineHeight: 1.8, marginMm: 8 }
  )
  assert.deepEqual(
    normalizeProfile({ layout: { fontSize: 10.74, lineHeight: 1.236, marginMm: 12.6 } }).layout,
    { fontSize: 10.5, lineHeight: 1.24, marginMm: 13 }
  )
  for (const badLayout of [
    null,
    'bad',
    [],
    { fontSize: 'large', lineHeight: Number.NaN, marginMm: null },
    { fontSize: {}, lineHeight: [], marginMm: undefined }
  ]) {
    assert.deepEqual(normalizeProfile({ layout: badLayout }).layout, DEFAULT_LAYOUT)
  }
  // resume content 同样补齐
  const content = normalizeContent({ basic: { name: '李四' }, skills: [], items: [] })
  assert.equal(content.basic.photo, '')
  assert.deepEqual(content.layout, DEFAULT_LAYOUT)
})

test('model: validateImportData 允许旧数据与合法 photo/layout，非法 photo/layout 报中文错误', () => {
  assert.deepEqual(validateImportData(emptyData()), { ok: true, errors: [] })
  const legacy = {
    ...emptyData(),
    profile: { basic: { name: '旧用户' }, skills: ['React'], items: [] },
    resumes: [{ id: 'res_1', name: '旧简历', kind: 'master', content: { basic: { name: '旧用户' }, skills: [], items: [] } }]
  }
  assert.equal(validateImportData(legacy).ok, true)

  const valid = {
    ...emptyData(),
    profile: normalizeProfile(sampleProfile()),
    resumes: [{ id: 'res_2', name: '新简历', kind: 'master', content: normalizeProfile(sampleProfile(PHOTO_WEBP, DEFAULT_LAYOUT)) }]
  }
  assert.equal(validateImportData(valid).ok, true)

  const badPhoto = {
    ...emptyData(),
    profile: { basic: { name: '坏头像', photo: 'https://example.com/a.png' }, skills: [], items: [] }
  }
  const badPhotoRes = validateImportData(badPhoto)
  assert.equal(badPhotoRes.ok, false)
  assert.ok(badPhotoRes.errors.some((e) => /basic\.photo/.test(e)))
  assert.ok(badPhotoRes.errors.every((e) => /[\u4e00-\u9fa5]/.test(e)))

  const badResumePhoto = {
    ...emptyData(),
    resumes: [{
      id: 'res_bad',
      name: '坏简历',
      kind: 'master',
      content: { basic: { photo: 'javascript:alert(1)' }, skills: [], items: [] }
    }]
  }
  const badResumeRes = validateImportData(badResumePhoto)
  assert.equal(badResumeRes.ok, false)
  assert.ok(badResumeRes.errors.some((e) => /resumes\[0\]\.content\.basic\.photo/.test(e)))

  const badLayout = {
    ...emptyData(),
    profile: { basic: {}, layout: 'bad', skills: [], items: [] }
  }
  const badLayoutRes = validateImportData(badLayout)
  assert.equal(badLayoutRes.ok, false)
  assert.ok(badLayoutRes.errors.some((e) => /layout/.test(e)))
})

test('store: 导出/导入往返保留 profile 与简历 content 的 photo/layout', () => {
  const dir1 = tmpDir()
  const dir2 = tmpDir()
  try {
    const profile = normalizeProfile(sampleProfile())
    const resumeContent = normalizeProfile(sampleProfile(PHOTO_WEBP, { fontSize: 12, lineHeight: 1.5, marginMm: 20 }))
    const storeA = createStore({ dataDir: dir1, env: {} })
    storeA.init()
    storeA.setSection('profile', profile)
    storeA.setSection('resumes', [{
      id: 'res_1',
      name: '主简历',
      kind: 'master',
      jobId: null,
      content: resumeContent,
      changes: [],
      note: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }])
    const exported = storeA.exportAll()
    assert.equal(exported.profile.basic.photo, PHOTO_PNG)
    assert.deepEqual(exported.profile.layout, LAYOUT_CUSTOM)
    assert.equal(exported.resumes[0].content.basic.photo, PHOTO_WEBP)

    const storeB = createStore({ dataDir: dir2, env: {} })
    storeB.init()
    storeB.importAll(exported)
    assert.deepEqual(storeB.getSection('profile'), profile)
    assert.deepEqual(storeB.getSection('resumes')[0].content, resumeContent)
    assert.deepEqual(storeB.exportAll().profile, normalizedExpected(profile))
  } finally {
    rmDir(dir1)
    rmDir(dir2)
  }
})

function normalizedExpected(profile) {
  return normalizeProfile(profile)
}

test('AI 媒体工具：stripPhotoForAI 去除 profile/简历包装中的 photo，restoreMediaFields 恢复 photo/layout 并补齐 basic', () => {
  const source = sampleProfile(PHOTO_PNG, LAYOUT_CUSTOM)
  const originalJson = JSON.stringify(source)
  const stripped = stripPhotoForAI(source)
  assert.equal(stripped.basic.photo, '')
  assert.deepEqual(stripped.layout, LAYOUT_CUSTOM)
  assert.equal(stripped.basic.name, source.basic.name)
  assert.deepEqual(stripped.skills, source.skills)
  assert.equal(JSON.stringify(stripped).includes('data:image'), false)
  assert.equal(JSON.stringify(stripped).includes('iVBORw0KGgo'), false)
  assert.equal(JSON.stringify(source), originalJson, '不应修改源对象')

  const wrapper = stripPhotoForAI({ name: '简历', content: source })
  assert.equal(wrapper.content.basic.photo, '')
  assert.deepEqual(wrapper.content.layout, LAYOUT_CUSTOM)

  const restored = restoreMediaFields({ skills: ['React'], items: [] }, source)
  assert.ok(restored.basic && typeof restored.basic === 'object')
  assert.equal(restored.basic.photo, PHOTO_PNG)
  assert.deepEqual(restored.layout, LAYOUT_CUSTOM)
  assert.deepEqual(restored.skills, ['React'])

  const overridden = restoreMediaFields(
    { basic: { name: 'AI 返回', photo: 'data:image/png;base64,AAAA' }, layout: { fontSize: 9, lineHeight: 1, marginMm: 8 }, skills: [], items: [] },
    source
  )
  assert.equal(overridden.basic.photo, PHOTO_PNG)
  assert.deepEqual(overridden.layout, LAYOUT_CUSTOM)
  // P2-1 修复：页头身份字段以原文为准，AI 返回的姓名等身份改写不得生效
  assert.equal(overridden.basic.name, source.basic.name)
  assert.equal(overridden.basic.title, source.basic.title)
  assert.equal(overridden.basic.email, source.basic.email)
  assert.equal(overridden.basic.phone, source.basic.phone)
  assert.equal(overridden.basic.location, source.basic.location)
})

test('mock AI: resume.optimize / resume.tailor 输出深拷贝保留 photo 与 layout', () => {
  const profile = sampleProfile(PHOTO_PNG, LAYOUT_CUSTOM)
  const job = {
    id: 'job_1',
    title: '前端开发工程师',
    company: '示例科技',
    jdText: '熟悉 React 与 JavaScript',
    parsed: { skills: ['React'], keywords: ['React'], requirements: [], responsibilities: [] }
  }
  for (const mode of ['conservative', 'aggressive']) {
    const opt = mockRespond('resume.optimize', { profile, mode, job })
    assert.equal(opt.content.basic.photo, PHOTO_PNG)
    assert.deepEqual(opt.content.layout, LAYOUT_CUSTOM)
    assert.notEqual(opt.content.basic, profile.basic)
    assert.notEqual(opt.content.layout, profile.layout)

    const tail = mockRespond('resume.tailor', { profile, job, mode })
    assert.equal(tail.content.basic.photo, PHOTO_PNG)
    assert.deepEqual(tail.content.layout, LAYOUT_CUSTOM)
    assert.notEqual(tail.content.basic, profile.basic)
    assert.notEqual(tail.content.layout, profile.layout)
  }
  // 修改 mock 输出不影响原输入
  const opt = mockRespond('resume.optimize', { profile, mode: 'conservative' })
  opt.content.basic.photo = ''
  assert.equal(profile.basic.photo, PHOTO_PNG)
})

test('重点标记：normalize 与 mock optimize/tailor 保留 [[...]] 强调片段，live tailor 提示词要求保留', () => {
  const marker = '[[使用率提升 42%]]'
  const profile = sampleProfile(PHOTO_PNG, LAYOUT_CUSTOM)
  profile.basic.summary = `负责核心页面，${marker}`
  profile.items[0].bullets = [`负责页面开发 ${marker}`, '参与组件库维护']
  const normalized = normalizeProfile(profile)
  assert.equal(normalized.basic.summary, `负责核心页面，${marker}`)
  assert.deepEqual(normalized.items[0].bullets, [`负责页面开发 ${marker}`, '参与组件库维护'])

  const job = {
    id: 'job_marker',
    title: '前端开发工程师',
    company: '示例科技',
    jdText: '熟悉 React，关注使用率提升',
    parsed: { skills: ['React'], keywords: ['React', '使用率'], requirements: [], responsibilities: [] }
  }
  for (const mode of ['conservative', 'aggressive']) {
    const opt = mockRespond('resume.optimize', { profile: normalized, mode, job })
    const tail = mockRespond('resume.tailor', { profile: normalized, mode, job })
    for (const result of [opt, tail]) {
      assert.ok(result.content.basic.summary.includes(marker), `${mode} 摘要应保留 ${marker}`)
      assert.ok(result.content.items[0].bullets.some((b) => b.includes(marker)), `${mode} 要点应保留 ${marker}`)
      assert.equal(result.content.basic.photo, PHOTO_PNG)
      assert.deepEqual(result.content.layout, LAYOUT_CUSTOM)
    }
  }
  assert.ok(TAILOR_SYSTEM_PROMPT.includes('[[重点]]'))
  assert.ok(TAILOR_SYSTEM_PROMPT.includes('不要输出其他 markdown'))
  assert.ok(buildTailorUserPrompt(normalized, job, 'conservative', '名称').includes(marker))
})

test('AI 调用层：job.analyze / job.greeting / resume.tailor / 面试引擎均不向模型发送 photo，tailor 恢复源 photo/layout', async () => {
  const photoMarker = 'SUPERSECRETPHOTOMARKER1234567890'
  const photo = `data:image/png;base64,${photoMarker}`
  const profile = sampleProfile(photo, LAYOUT_CUSTOM)
  const job = {
    id: 'job_2',
    title: '前端开发工程师',
    company: '示例科技',
    jdText: '熟悉 React 与 JavaScript',
    parsed: { skills: ['React'], keywords: ['React'], requirements: [], responsibilities: [] }
  }
  const resume = {
    resumeId: 'res_1',
    name: '投递简历',
    content: {
      ...profile,
      layout: { fontSize: 12, lineHeight: 1.5, marginMm: 18 }
    }
  }
  const calls = []
  const fakeAI = {
    async chat(request) {
      calls.push(request)
      switch (request.task) {
        case 'job.analyze':
          return { analysis: { score: 80, matched: ['React'], gaps: [], suggestions: ['建议 1', '建议 2'], summary: '匹配良好' } }
        case 'job.greeting':
          return { text: '您好，我是张三。', tips: ['建议 1', '建议 2', '建议 3'] }
        case 'resume.tailor':
          return {
            name: '定制简历',
            content: { basic: { name: '张三' }, skills: ['React'], items: [] },
            changes: []
          }
        case 'interview.start':
          return { questions: [{ text: '请先做一个简单的自我介绍。', kind: 'opening' }] }
        case 'interview.evaluate':
          return {
            evaluation: {
              score: 80,
              dimensions: { content: 80, structure: 80, evidence: 80, depth: 80, clarity: 80 },
              feedback: '回答完整。',
              strengths: ['表达清晰'],
              improvements: ['补充数据'],
              improvedAnswer: '可以更具体。',
              quotedPhrase: '自我介绍'
            },
            followUp: null
          }
        case 'interview.next':
          return { question: { text: '请讲一个你最有成就感的项目。', kind: 'behavior' } }
        case 'interview.report':
          return {
            report: {
              summary: '整体表现稳定。',
              strengths: ['表达清晰'],
              weaknesses: ['缺少数据'],
              suggestions: ['补充量化结果', '用 STAR 结构'],
              nextPractice: ['请讲一个你最有成就感的项目。']
            }
          }
        case 'interview.reverse':
          return { answer: '团队氛围很好，具体以实际沟通为准。' }
        case 'review.analyze':
          return {
            analysis: {
              overallScore: 80,
              dimensions: { content: 80, structure: 80, evidence: 80, depth: 80, clarity: 80 },
              items: [],
              summary: '复盘总结',
              strengths: ['优点'],
              weaknesses: ['不足'],
              suggestions: ['建议一', '建议二']
            }
          }
        default:
          throw new Error(`unexpected task ${request.task}`)
      }
    }
  }

  await analyzeJob({ ai: fakeAI, job, profile })
  await generateGreeting({ ai: fakeAI, job, profile })
  const tailored = await tailorResume({ ai: fakeAI, profile, job, mode: 'conservative' })
  assert.equal(tailored.content.basic.photo, photo)
  assert.deepEqual(tailored.content.layout, LAYOUT_CUSTOM)

  const { questions } = await planInterview({ ai: fakeAI, job, resume, style: 'standard', round: '一面', durationMin: 15 })
  assert.ok(questions.length >= 3)
  const q = { text: '请先做一个简单的自我介绍。', kind: 'opening' }
  const answer = '我是张三，有 React 开发经验。'
  const { evaluation, followUp } = await evaluateAnswer({ ai: fakeAI, job, resume, question: q, answer, history: [] })
  assert.equal(evaluation.score, 80)
  assert.equal(followUp, null)
  await decideNext({
    ai: fakeAI,
    job,
    resume,
    question: q,
    answer,
    history: [{ question: q.text, answer, kind: 'opening', score: 80 }],
    askedCount: 1,
    planned: [
      { text: q.text, kind: 'opening' },
      { text: '请讲一个你最有成就感的项目。', kind: 'behavior' },
      { text: '你还有什么想问的？', kind: 'reverse' }
    ]
  })
  const answeredQuestion = {
    id: 'q_1',
    text: q.text,
    kind: 'opening',
    answer,
    answeredAt: '2026-01-01T00:00:00.000Z',
    evaluation
  }
  await buildReport({ ai: fakeAI, job, resume, questions: [answeredQuestion] })
  await answerReverse({ ai: fakeAI, job, question: '团队氛围如何？', history: [] })
  await analyzeReview({
    ai: fakeAI,
    job,
    items: [{ question: '请介绍一下你自己。', answer, topic: '综合' }]
  })

  assert.ok(calls.length >= 8)
  for (const call of calls) {
    const serialized = JSON.stringify({ payload: call.payload, system: call.system, user: call.user })
    assert.equal(serialized.includes('data:image'), false, `${call.task} 请求不应包含 data:image`)
    assert.equal(serialized.includes(photoMarker), false, `${call.task} 请求不应包含头像 base64`)
  }
  // 工具导出仍可用
  assert.equal(typeof rulesNormalizeContent, 'function')
})

// 核心 API 测试：health/state/settings/profile/resumes/data/静态服务/路径穿越（全部使用临时数据目录与 mock 模式）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createApp } from '../../server/index.mjs'
import { checkFactConstraints } from '../../packages/resume/rules.mjs'

function makeTempDir(prefix = 'jobflow-api-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function rmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // ignore
  }
}

async function startApp({ env = {}, repoRoot, dataDir, fetchImpl } = {}) {
  const dir = dataDir || makeTempDir()
  const app = await createApp({
    dataDir: dir,
    repoRoot,
    fetchImpl,
    env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', ...env }
  })
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const port = app.server.address().port
  const base = `http://127.0.0.1:${port}`
  return {
    app,
    dir,
    port,
    base,
    async close({ keepDir = false } = {}) {
      await new Promise((resolve) => app.server.close(resolve))
      if (!dataDir && !keepDir) rmDir(dir)
    }
  }
}

async function req(base, method, pathname, body, extraHeaders = {}) {
  const headers = { ...extraHeaders }
  let payload
  if (body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json'
    payload = typeof body === 'string' ? body : JSON.stringify(body)
  }
  const res = await fetch(`${base}${pathname}`, { method, headers, body: payload })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  return { status: res.status, ok: res.ok, headers: res.headers, text, json }
}

function rawRequest(port, rawPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: rawPath, method }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { body += c })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
    })
    r.on('error', reject)
    r.end()
  })
}

const PROFILE_FIXTURE = {
  basic: {
    name: '张三',
    title: '前端开发工程师',
    email: 'zhangsan@example.com',
    phone: '13800000000',
    location: '杭州',
    summary: '具备 React 与 Node.js 开发经验。'
  },
  skills: ['React', 'Vue', 'JavaScript', 'Node.js'],
  items: [
    {
      id: 'item_edu_1',
      type: 'education',
      title: '计算机科学与技术',
      org: '示例大学',
      role: '本科',
      start: '2019.09',
      end: '2023.06',
      bullets: ['主修数据结构与操作系统'],
      tags: []
    },
    {
      id: 'item_exp_1',
      type: 'experience',
      title: '前端开发实习生',
      org: '示例科技有限公司',
      role: '前端开发实习生',
      start: '2022.06',
      end: '2022.09',
      bullets: ['负责公司官网页面开发', '参与组件库维护'],
      tags: []
    }
  ]
}

const SAMPLE_TEXT = [
  '张三',
  '求职意向：前端开发工程师',
  '电话：13800000000 邮箱：zhangsan@example.com 现居：杭州',
  '',
  '教育背景',
  '示例大学 计算机科学与技术 本科 2019.09-2023.06',
  '主修课程：数据结构、操作系统',
  '',
  '工作经历',
  '示例科技有限公司 | 前端开发实习生 | 2022.06-2022.09',
  '- 负责公司官网页面开发',
  '- 参与组件库维护',
  '',
  '项目经历',
  'JobFlow 求职工作台 | 全栈开发 | 2022.03-2022.08',
  '- 使用 React 与 Node.js 开发',
  '',
  '专业技能',
  'React、Vue、JavaScript、Node.js'
].join('\n')

// 1x1 透明 PNG 的最小合法内容（测试视觉导入时作为图片 base64）
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

test('GET /api/health 与 GET /api/state（无 Key mock 模式，不泄露 Key）', async () => {
  const ctx = await startApp()
  try {
    const health = await req(ctx.base, 'GET', '/api/health')
    assert.equal(health.status, 200)
    assert.equal(health.json.ok, true)
    assert.equal(health.json.version, '2.0.0')
    assert.equal(health.json.ai.mode, 'mock')
    assert.equal(health.json.ai.hasKey, false)
    assert.equal(health.json.ai.caps.text, true)
    assert.equal(health.json.ai.caps.vision, false)
    assert.equal(health.text.includes('apiKey'), false)

    const state = await req(ctx.base, 'GET', '/api/state')
    assert.equal(state.status, 200)
    for (const key of ['profile', 'resumes', 'jobs', 'applications', 'interviews', 'reviews', 'settings', 'ai']) {
      assert.ok(key in state.json, `state 缺少 ${key}`)
    }
    for (const key of ['resumes', 'jobs', 'applications', 'interviews', 'reviews']) {
      assert.deepEqual(state.json[key], [])
    }
    assert.equal(state.json.profile.basic.name, '')
    assert.equal(state.json.settings.mode, 'mock')
    assert.equal(state.json.settings.hasKey, false)
    assert.equal('apiKey' in state.json.settings, false)
    assert.equal(state.json.ai.mode, 'mock')
    assert.equal(state.text.includes('apiKey'), false)
  } finally {
    await ctx.close()
  }
})

test('settings：GET/PUT 不泄露 Key 明文、hasKey/mode 切换、clearKey、非法参数 400', async () => {
  const ctx = await startApp()
  try {
    let r = await req(ctx.base, 'GET', '/api/settings')
    assert.equal(r.status, 200)
    assert.equal(r.json.hasKey, false)
    assert.equal(r.json.mode, 'mock')
    assert.equal(r.json.provider, 'qwen')
    assert.ok(r.json.baseUrl.startsWith('https://'))
    assert.equal('apiKey' in r.json, false)
    assert.equal('caps' in r.json, false)

    // 保存假 Key（不发起任何 AI 请求）
    const fakeKey = 'sk-local-fake-key'
    r = await req(ctx.base, 'PUT', '/api/settings', { apiKey: fakeKey, textModel: 'qwen-max', audioModel: '' })
    assert.equal(r.status, 200)
    assert.equal(r.json.hasKey, true)
    assert.equal(r.json.mode, 'live')
    assert.equal(r.json.textModel, 'qwen-max')
    assert.equal(r.text.includes(fakeKey), false)
    assert.equal('apiKey' in r.json, false)
    assert.ok(typeof r.json.apiKeyMask === 'string' && r.json.apiKeyMask.includes('***'))

    // 磁盘 settings.json 权限 0600 且已持久化
    const diskSettings = JSON.parse(fs.readFileSync(path.join(ctx.dir, 'settings.json'), 'utf8'))
    assert.equal(diskSettings.apiKey, fakeKey)
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(path.join(ctx.dir, 'settings.json')).mode & 0o777, 0o600)
    }

    const state = await req(ctx.base, 'GET', '/api/state')
    assert.equal(state.json.settings.hasKey, true)
    assert.equal(state.json.settings.mode, 'live')
    assert.equal(state.text.includes(fakeKey), false)
    const health = await req(ctx.base, 'GET', '/api/health')
    assert.equal(health.json.ai.mode, 'live')
    assert.equal(health.text.includes(fakeKey), false)

    // 非法 baseUrl -> 400，设置不变
    r = await req(ctx.base, 'PUT', '/api/settings', { baseUrl: 'not a url' })
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'VALIDATION_ERROR')
    assert.ok(/[\u4e00-\u9fa5]/.test(r.json.error.message))
    const still = await req(ctx.base, 'GET', '/api/settings')
    assert.equal(still.json.mode, 'live')

    // 非法 JSON
    r = await req(ctx.base, 'PUT', '/api/settings', '{bad json')
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'INVALID_JSON')

    // clearKey 清空
    r = await req(ctx.base, 'PUT', '/api/settings', { clearKey: true })
    assert.equal(r.status, 200)
    assert.equal(r.json.hasKey, false)
    assert.equal(r.json.mode, 'mock')
    assert.equal('apiKeyMask' in r.json, false)
    const diskAfter = JSON.parse(fs.readFileSync(path.join(ctx.dir, 'settings.json'), 'utf8'))
    assert.equal(diskAfter.apiKey, '')
  } finally {
    await ctx.close()
  }
})

test('POST /api/settings/test：mock 模式返回文本可用/视觉音频不可用', async () => {
  const ctx = await startApp()
  try {
    const r = await req(ctx.base, 'POST', '/api/settings/test', {})
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(r.json.text.ok, true)
    assert.ok(r.json.text.message.includes('模拟模式'))
    assert.equal(r.json.vision.ok, false)
    assert.equal(r.json.audio.ok, false)
    assert.ok(typeof r.json.vision.message === 'string' && r.json.vision.message.length > 0)
    assert.ok(typeof r.json.audio.message === 'string' && r.json.audio.message.length > 0)
  } finally {
    await ctx.close()
  }
})

test('PUT /api/profile：规范化保存、校验失败 400', async () => {
  const ctx = await startApp()
  try {
    let r = await req(ctx.base, 'PUT', '/api/profile', {
      profile: { basic: { name: '  王五  ', title: '后端工程师' }, skills: [' Node.js ', 'Node.js', 'MySQL'], items: [{ type: 'project', title: '示例系统', org: '', bullets: ['完成接口开发'], tags: [] }] }
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.profile.basic.name, '王五')
    assert.equal(r.json.profile.basic.email, '')
    assert.deepEqual(r.json.profile.skills, ['Node.js', 'MySQL'])
    assert.equal(r.json.profile.items.length, 1)
    assert.ok(r.json.profile.items[0].id.startsWith('item_'))

    const state = await req(ctx.base, 'GET', '/api/state')
    assert.equal(state.json.profile.basic.title, '后端工程师')
    assert.equal(state.json.profile.items[0].title, '示例系统')

    r = await req(ctx.base, 'PUT', '/api/profile', {})
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'VALIDATION_ERROR')
    assert.ok(/[\u4e00-\u9fa5]/.test(r.json.error.message))

    r = await req(ctx.base, 'PUT', '/api/profile', { profile: { basic: {}, skills: 'not-array', items: [] } })
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'VALIDATION_ERROR')

    r = await req(ctx.base, 'PUT', '/api/profile', { profile: { basic: {}, skills: [], items: [{ type: 'bad-type' }] } })
    assert.equal(r.status, 400)

    // 原数据保持不变
    const stateAgain = await req(ctx.base, 'GET', '/api/state')
    assert.equal(stateAgain.json.profile.basic.name, '王五')
  } finally {
    await ctx.close()
  }
})

test('resumes 导入：text/base64(.md/.txt)、错误码', async () => {
  const ctx = await startApp()
  try {
    let r = await req(ctx.base, 'POST', '/api/resumes/import', { filename: '我的简历.txt', text: SAMPLE_TEXT })
    assert.equal(r.status, 200)
    assert.equal(r.json.filename, '我的简历.txt')
    assert.equal(r.json.kind, 'text')
    assert.ok(r.json.text.includes('示例大学'))
    assert.equal(r.json.chars, r.json.text.length)

    const mdText = '# 李四\n\n## 教育背景\n\n示例大学 软件工程 本科'
    r = await req(ctx.base, 'POST', '/api/resumes/import', {
      filename: 'resume.md',
      base64: Buffer.from(mdText, 'utf8').toString('base64')
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.kind, 'text')
    assert.ok(r.json.text.includes('示例大学'))

    // 路径信息会被去除为纯文件名
    r = await req(ctx.base, 'POST', '/api/resumes/import', { filename: '../../etc/passwd.txt', text: '文本内容' })
    assert.equal(r.status, 200)
    assert.equal(r.json.filename, 'passwd.txt')

    r = await req(ctx.base, 'POST', '/api/resumes/import', {})
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'EMPTY_CONTENT')

    r = await req(ctx.base, 'POST', '/api/resumes/import', { filename: 'resume.exe', base64: 'AAAA' })
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'UNSUPPORTED_FILE')
    for (const fmt of ['.pdf', '.docx', '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp', '.gif']) {
      assert.ok(r.json.error.message.includes(fmt), `UNSUPPORTED_FILE 提示应包含 ${fmt}`)
    }

    r = await req(ctx.base, 'POST', '/api/resumes/import', { filename: 'resume.zip', base64: 'AAAA' })
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'UNSUPPORTED_FILE')
    assert.ok(r.json.error.message.includes('.png'))

    r = await req(ctx.base, 'POST', '/api/resumes/import', { filename: 'resume.txt', base64: Buffer.from('   ').toString('base64') })
    assert.equal(r.status, 422)
    assert.equal(r.json.error.code, 'EMPTY_RESUME')
    assert.ok(/[\u4e00-\u9fa5]/.test(r.json.error.message))
  } finally {
    await ctx.close()
  }
})

const FAKE_VISION_KEY = ['sk', 'local', 'fake', 'vision', 'key'].join('-')
const FAKE_VISION_BASE_URL = 'https://ai.example.com/v1'

async function withLiveImageApp(fetchImpl, fn, settingsPatch = {}) {
  const ctx = await startApp({ fetchImpl })
  try {
    ctx.app.store.saveSettings({
      apiKey: FAKE_VISION_KEY,
      baseUrl: FAKE_VISION_BASE_URL,
      textModel: 'qwen-plus',
      visionModel: 'qwen-vl-plus',
      ...settingsPatch
    })
    return await fn(ctx)
  } finally {
    await ctx.close()
  }
}

test('resumes 导入图片：mock 模式返回 400 VISION_REQUIRED 且不改动数据', async () => {
  const ctx = await startApp()
  try {
    const before = await req(ctx.base, 'GET', '/api/state')
    const expectedMessage =
      '图片简历需要配置支持图片理解的模型（如 qwen-vl-plus）后才能解析；当前为模拟模式（未配置 API Key）。也可以上传 PDF / Word / TXT 简历，或直接粘贴简历文本。'
    for (const filename of ['resume.png', 'resume.jpg', 'resume.jpeg', 'resume.webp', 'resume.gif']) {
      const r = await req(ctx.base, 'POST', '/api/resumes/import', { filename, base64: PNG_BASE64 })
      assert.equal(r.status, 400, filename)
      assert.equal(r.json.error.code, 'VISION_REQUIRED', filename)
      assert.equal(r.json.error.message, expectedMessage, filename)
    }

    // data:image/... 形式的 base64 同样识别为图片
    const dataUrlRes = await req(ctx.base, 'POST', '/api/resumes/import', {
      filename: 'resume.txt',
      base64: `data:image/png;base64,${PNG_BASE64}`
    })
    assert.equal(dataUrlRes.status, 400)
    assert.equal(dataUrlRes.json.error.code, 'VISION_REQUIRED')
    assert.ok(/[\u4e00-\u9fa5]/.test(dataUrlRes.json.error.message))

    const after = await req(ctx.base, 'GET', '/api/state')
    assert.deepEqual(after.json.profile, before.json.profile)
    assert.deepEqual(after.json.resumes, before.json.resumes)
  } finally {
    await ctx.close()
  }
})

test('resumes 导入图片：live 视觉模型解析成功，返回 kind:image + profile 并可保存到经历库', async () => {
  const fakeProfile = {
    basic: {
      name: '李四',
      title: '视觉算法工程师',
      email: 'lisi@example.com',
      phone: '13900000000',
      location: '上海',
      summary: '识别自图片简历'
    },
    skills: ['Python', 'OpenCV'],
    items: [
      {
        type: 'education',
        title: '计算机科学与技术',
        org: '示例大学',
        role: '本科',
        start: '2018.09',
        end: '2022.06',
        bullets: ['主修数据结构与计算机视觉'],
        tags: []
      },
      {
        type: 'experience',
        title: '视觉算法实习生',
        org: '示例科技有限公司',
        role: '实习生',
        start: '2021.06',
        end: '2021.09',
        bullets: ['参与图像识别项目开发'],
        tags: []
      }
    ]
  }
  let captured = null
  const fakeFetch = async (url, options) => {
    captured = { url, options, body: JSON.parse(options.body) }
    return new Response(
      JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify({ profile: fakeProfile }) } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }

  await withLiveImageApp(fakeFetch, async (ctx) => {
    const r = await req(ctx.base, 'POST', '/api/resumes/import', {
      filename: '我的图片简历.png',
      base64: PNG_BASE64
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.filename, '我的图片简历.png')
    assert.equal(r.json.kind, 'image')
    assert.equal(r.json.text, '（已从图片简历识别）')
    assert.equal(r.json.chars, 0)
    assert.ok(r.json.profile)
    assert.equal(r.json.profile.basic.name, '李四')
    assert.equal(r.json.profile.basic.title, '视觉算法工程师')
    assert.deepEqual(r.json.profile.skills, ['Python', 'OpenCV'])
    assert.equal(r.json.profile.items.length, 2)
    for (const item of r.json.profile.items) {
      assert.equal(typeof item.id, 'string')
      assert.ok(item.id.startsWith('item_'), `item 缺少 id：${JSON.stringify(item)}`)
    }

    // 断言实际发出的视觉请求格式
    assert.ok(captured, '应调用注入的 fetchImpl')
    assert.equal(captured.url, `${FAKE_VISION_BASE_URL}/chat/completions`)
    assert.equal(captured.options.method, 'POST')
    assert.equal(captured.options.headers.Authorization, `Bearer ${FAKE_VISION_KEY}`)
    assert.equal(captured.body.model, 'qwen-vl-plus')
    assert.equal(captured.body.messages.length, 2)
    assert.equal(captured.body.messages[0].role, 'system')
    assert.ok(/[\u4e00-\u9fa5]/.test(captured.body.messages[0].content))
    assert.equal(captured.body.messages[1].role, 'user')
    const userParts = captured.body.messages[1].content
    assert.ok(Array.isArray(userParts), '视觉请求 user content 应为 content parts 数组')
    const textPart = userParts.find((p) => p && p.type === 'text')
    const imagePart = userParts.find((p) => p && p.type === 'image_url')
    assert.ok(textPart && typeof textPart.text === 'string')
    assert.ok(textPart.text.includes('profile'))
    assert.ok(/[\u4e00-\u9fa5]/.test(textPart.text))
    assert.ok(imagePart && imagePart.image_url && typeof imagePart.image_url.url === 'string')
    assert.equal(imagePart.image_url.url, `data:image/png;base64,${PNG_BASE64}`)
    // 视觉任务不传 response_format，兼容更多视觉模型
    assert.equal('response_format' in captured.body, false)

    // 返回的 profile 可直接保存进经历库
    const saved = await req(ctx.base, 'PUT', '/api/profile', { profile: r.json.profile })
    assert.equal(saved.status, 200)
    assert.equal(saved.json.profile.basic.name, '李四')
    assert.equal(saved.json.profile.items.length, 2)
    const state = await req(ctx.base, 'GET', '/api/state')
    assert.equal(state.json.profile.basic.name, '李四')
    assert.equal(state.json.profile.items[0].id, r.json.profile.items[0].id)
  })
})

test('resumes 导入图片：视觉调用失败（401/403/400/坏 JSON/超时）返回 400 VISION_UNAVAILABLE 且不泄露 Key', async () => {
  const cases = [
    {
      name: '401',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: `Invalid API key ${FAKE_VISION_KEY}` } }), { status: 401 })
    },
    {
      name: '403',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: `Forbidden ${FAKE_VISION_KEY}` } }), { status: 403 })
    },
    {
      name: '400 模型不可用',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: 'Model not found or no permission' } }), { status: 400 })
    },
    {
      name: '坏 JSON',
      fetchImpl: async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: '这不是 JSON 内容' } }] }), { status: 200 })
    },
    {
      name: '超时',
      fetchImpl: async () => {
        const err = new Error('aborted')
        err.name = 'AbortError'
        throw err
      }
    }
  ]

  for (const c of cases) {
    await withLiveImageApp(c.fetchImpl, async (ctx) => {
      const r = await req(ctx.base, 'POST', '/api/resumes/import', {
        filename: 'resume.png',
        base64: PNG_BASE64
      })
      assert.equal(r.status, 400, c.name)
      assert.equal(r.json.error.code, 'VISION_UNAVAILABLE', c.name)
      assert.ok(r.json.error.message.startsWith('图片简历解析失败：'), c.name)
      assert.ok(/[\u4e00-\u9fa5]/.test(r.json.error.message), c.name)
      assert.ok(r.json.error.message.endsWith('请确认 Key 有图片理解模型（如 qwen-vl-plus）权限，或改用 PDF / Word / 粘贴文本。'), c.name)
      assert.equal(r.json.error.message.includes(FAKE_VISION_KEY), false, `${c.name} 不应泄露完整 Key`)
      assert.equal(r.text.includes(FAKE_VISION_KEY), false, `${c.name} 响应不应泄露完整 Key`)
    })
  }

  // 视觉模型返回合法 JSON 但缺少 profile
  await withLiveImageApp(
    async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ foo: 'bar' }) } }] }), {
        status: 200
      }),
    async (ctx) => {
      const r = await req(ctx.base, 'POST', '/api/resumes/import', { filename: 'resume.png', base64: PNG_BASE64 })
      assert.equal(r.status, 400)
      assert.equal(r.json.error.code, 'VISION_UNAVAILABLE')
      assert.ok(r.json.error.message.includes('缺少 profile'))
    }
  )
})

test('resumes structure / optimize：mock 返回 source、不落库、不编造事实', async () => {
  const ctx = await startApp()
  try {
    let r = await req(ctx.base, 'POST', '/api/resumes/structure', { text: SAMPLE_TEXT })
    assert.equal(r.status, 200)
    assert.equal(r.json.source, 'mock')
    assert.equal(r.json.profile.basic.name, '张三')
    assert.equal(r.json.profile.basic.email, 'zhangsan@example.com')
    assert.ok(r.json.profile.items.length >= 3)
    assert.ok(r.json.profile.skills.includes('React'))
    const structured = r.json.profile

    r = await req(ctx.base, 'POST', '/api/resumes/structure', { text: '   ' })
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'VALIDATION_ERROR')

    // 保守优化
    r = await req(ctx.base, 'POST', '/api/resumes/optimize', { profile: structured, mode: 'conservative' })
    assert.equal(r.status, 200)
    assert.equal(r.json.source, 'mock')
    assert.ok(r.json.name)
    assert.ok(r.json.content && r.json.content.basic)
    assert.ok(Array.isArray(r.json.changes) && r.json.changes.length > 0)
    for (const c of r.json.changes) {
      assert.equal(typeof c.section, 'string')
      assert.equal(typeof c.before, 'string')
      assert.equal(typeof c.after, 'string')
      assert.ok(typeof c.reason === 'string' && c.reason.length > 0)
    }
    assert.equal(checkFactConstraints(structured, r.json.content).ok, true)
    const conservativeContent = r.json.content

    // 激进优化
    r = await req(ctx.base, 'POST', '/api/resumes/optimize', { profile: structured, mode: 'aggressive' })
    assert.equal(r.status, 200)
    assert.equal(r.json.source, 'mock')
    assert.ok(r.json.changes.length > 0)
    assert.equal(checkFactConstraints(structured, r.json.content).ok, true)
    assert.notDeepEqual(r.json.content, conservativeContent)

    // 优化不落库
    const list = await req(ctx.base, 'GET', '/api/resumes')
    assert.deepEqual(list.json.resumes, [])

    // 非法 mode / 缺少 profile / 不存在的岗位
    r = await req(ctx.base, 'POST', '/api/resumes/optimize', { profile: structured, mode: 'weird' })
    assert.equal(r.status, 400)
    r = await req(ctx.base, 'POST', '/api/resumes/optimize', { mode: 'conservative' })
    assert.equal(r.status, 400)
    r = await req(ctx.base, 'POST', '/api/resumes/optimize', { profile: structured, mode: 'conservative', jobId: 'job_missing' })
    assert.equal(r.status, 404)
    assert.equal(r.json.error.code, 'JOB_NOT_FOUND')

    // 关联岗位
    ctx.app.store.setSection('jobs', [{
      id: 'job_tailor_1',
      title: '高级前端开发工程师',
      company: '示例网络科技',
      jdText: '负责 React、TypeScript、Node.js 开发与性能优化',
      parsed: { keywords: ['React', 'TypeScript', 'Node.js', '性能优化'], skills: ['React', 'TypeScript', 'Node.js'], requirements: [], responsibilities: [] }
    }])
    r = await req(ctx.base, 'POST', '/api/resumes/optimize', { profile: structured, mode: 'aggressive', jobId: 'job_tailor_1' })
    assert.equal(r.status, 200)
    assert.ok(r.json.content.basic.summary.includes('高级前端开发工程师') || r.json.content.basic.summary.includes('建议补充'))
    assert.equal(checkFactConstraints(structured, r.json.content).ok, true)
    r = await req(ctx.base, 'POST', '/api/resumes/optimize', { profile: structured, mode: 'conservative', jobId: 123 })
    assert.equal(r.status, 400)
  } finally {
    await ctx.close()
  }
})

test('resumes CRUD：kind 校验、默认 changes:[]、更新与删除、404', async () => {
  const ctx = await startApp()
  try {
    let r = await req(ctx.base, 'GET', '/api/resumes')
    assert.equal(r.status, 200)
    assert.deepEqual(r.json.resumes, [])

    r = await req(ctx.base, 'POST', '/api/resumes', { name: '主简历', kind: 'master', content: PROFILE_FIXTURE })
    assert.equal(r.status, 200)
    const resume = r.json.resume
    assert.match(resume.id, /^res_/)
    assert.equal(resume.name, '主简历')
    assert.equal(resume.kind, 'master')
    assert.equal(resume.jobId, null)
    assert.deepEqual(resume.changes, [])
    assert.equal(resume.note, '')
    assert.equal(resume.content.basic.name, '张三')
    assert.ok(resume.createdAt && resume.updatedAt)

    // 非法 kind
    r = await req(ctx.base, 'POST', '/api/resumes', { name: '坏简历', kind: 'bad', content: PROFILE_FIXTURE })
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'VALIDATION_ERROR')
    assert.ok(/kind/.test(r.json.error.message))

    // 非法 content 类型
    r = await req(ctx.base, 'POST', '/api/resumes', { name: '坏内容', kind: 'master', content: { skills: 'bad' } })
    assert.equal(r.status, 400)

    // 带 jobId/changes/note 的定制简历
    r = await req(ctx.base, 'POST', '/api/resumes', {
      name: '定制简历',
      kind: 'tailored',
      jobId: 'job_1',
      note: '用于示例岗位',
      content: PROFILE_FIXTURE,
      changes: [{ section: 'summary', before: '', after: 'x', reason: 'r' }]
    })
    assert.equal(r.status, 200)
    const tailored = r.json.resume
    assert.equal(tailored.kind, 'tailored')
    assert.equal(tailored.jobId, 'job_1')
    assert.equal(tailored.changes.length, 1)
    assert.equal(tailored.note, '用于示例岗位')

    r = await req(ctx.base, 'GET', '/api/resumes')
    assert.equal(r.json.resumes.length, 2)

    // 更新
    r = await req(ctx.base, 'PUT', `/api/resumes/${resume.id}`, {
      name: '主简历（更新）',
      note: '备注',
      content: { basic: { name: '张三丰' }, skills: ['Go'], items: [] }
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.resume.name, '主简历（更新）')
    assert.equal(r.json.resume.note, '备注')
    assert.equal(r.json.resume.content.basic.name, '张三丰')
    assert.equal(r.json.resume.id, resume.id)
    assert.equal(r.json.resume.kind, 'master')
    assert.equal(r.json.resume.createdAt, resume.createdAt)

    r = await req(ctx.base, 'PUT', `/api/resumes/${resume.id}`, { name: '   ' })
    assert.equal(r.status, 400)
    r = await req(ctx.base, 'PUT', '/api/resumes/res_missing', { name: 'x' })
    assert.equal(r.status, 404)
    assert.equal(r.json.error.code, 'RESUME_NOT_FOUND')

    // 删除
    r = await req(ctx.base, 'DELETE', `/api/resumes/${tailored.id}`)
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, { ok: true })
    r = await req(ctx.base, 'DELETE', `/api/resumes/${tailored.id}`)
    assert.equal(r.status, 404)

    r = await req(ctx.base, 'GET', '/api/resumes')
    assert.equal(r.json.resumes.length, 1)
    assert.equal(r.json.resumes[0].id, resume.id)
  } finally {
    await ctx.close()
  }
})

test('data export/import：往返一致、导入前备份、非法导入 400 且不改数据', async () => {
  const ctx = await startApp()
  try {
    // 伪造本机 Key，确认导出接口不包含密钥
    ctx.app.store.saveSettings({ apiKey: 'sk-local-fake-key' })
    ctx.app.store.setSection('profile', PROFILE_FIXTURE)
    ctx.app.store.setSection('resumes', [{
      id: 'res_1', name: '主简历', kind: 'master', jobId: null,
      content: PROFILE_FIXTURE, changes: [], note: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
    }])
    ctx.app.store.setSection('jobs', [{ id: 'job_1', title: '前端开发工程师', company: '示例科技', priority: 'medium', parsed: {}, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }])
    ctx.app.store.setSection('applications', [{ id: 'app_1', jobId: 'job_1', stage: 'todo', resumeId: null, notes: '', events: [], interviews: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }])
    ctx.app.store.setSection('interviews', [])
    ctx.app.store.setSection('reviews', [{ id: 'rev_1', title: '示例复盘', company: '', role: '', at: '', transcript: '', extracted: [], analysis: null, createdAt: '2026-01-01T00:00:00.000Z' }])

    let r = await req(ctx.base, 'GET', '/api/data/export')
    assert.equal(r.status, 200)
    const exported = r.json
    assert.equal(exported.schemaVersion, 2)
    assert.ok(!Number.isNaN(Date.parse(exported.exportedAt)))
    assert.equal(exported.profile.basic.name, '张三')
    assert.equal(exported.resumes.length, 1)
    assert.equal(exported.jobs.length, 1)
    assert.equal(exported.applications.length, 1)
    assert.equal(exported.reviews.length, 1)
    assert.equal(r.text.includes('sk-local-fake-key'), false)
    assert.equal(r.text.includes('apiKey'), false)
    assert.equal('settings' in exported, false)

    // 构造待导入数据（包含新 profile/简历/岗位）
    const imported = JSON.parse(JSON.stringify(exported))
    imported.profile.basic.name = '导入后的用户'
    imported.resumes = [{ id: 'res_2', name: '导入简历', kind: 'optimized', jobId: null, content: PROFILE_FIXTURE, changes: [], note: '', createdAt: '2026-02-01T00:00:00.000Z', updatedAt: '2026-02-01T00:00:00.000Z' }]
    imported.jobs = []
    imported.applications = []
    imported.reviews = []

    const backupsDir = path.join(ctx.dir, 'backups')
    const backupsBefore = fs.readdirSync(backupsDir).length

    // 非法导入：不改数据、不新增备份
    r = await req(ctx.base, 'POST', '/api/data/import', { data: { ...imported, schemaVersion: 1 } })
    assert.equal(r.status, 400)
    assert.equal(r.json.error.code, 'VALIDATION_ERROR')
    assert.ok(/[\u4e00-\u9fa5]/.test(r.json.error.message))
    assert.equal(fs.readdirSync(backupsDir).length, backupsBefore)
    assert.equal(ctx.app.store.getSection('profile').basic.name, '张三')
    assert.equal(ctx.app.store.getSection('resumes')[0].id, 'res_1')

    r = await req(ctx.base, 'POST', '/api/data/import', { data: { profile: 'bad' } })
    assert.equal(r.status, 400)
    r = await req(ctx.base, 'POST', '/api/data/import', { data: 'not-object' })
    assert.equal(r.status, 400)
    r = await req(ctx.base, 'POST', '/api/data/import', {})
    assert.equal(r.status, 400)

    // 合法导入
    r = await req(ctx.base, 'POST', '/api/data/import', { data: imported })
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.match(r.json.backup, /\.json$/)
    assert.deepEqual(r.json.counts, { resumes: 1, jobs: 0, applications: 0, interviews: 0, reviews: 0 })
    const backupPath = path.join(backupsDir, r.json.backup)
    assert.ok(fs.existsSync(backupPath), '导入前应备份现有数据')
    const backupJson = JSON.parse(fs.readFileSync(backupPath, 'utf8'))
    assert.equal(backupJson.profile.basic.name, '张三')
    assert.equal(backupJson.resumes[0].id, 'res_1')
    assert.equal(backupJson.jobs.length, 1)
    assert.equal(backupJson.settings.apiKey, 'sk-local-fake-key')

    const state = await req(ctx.base, 'GET', '/api/state')
    assert.equal(state.json.profile.basic.name, '导入后的用户')
    assert.equal(state.json.resumes[0].id, 'res_2')
    assert.deepEqual(state.json.jobs, [])
    assert.deepEqual(state.json.applications, [])
    assert.deepEqual(state.json.reviews, [])

    // 导出/导入往返一致
    const exportedAfter = (await req(ctx.base, 'GET', '/api/data/export')).json
    assert.deepEqual(exportedAfter.profile, imported.profile)
    assert.deepEqual(exportedAfter.resumes, imported.resumes)
    assert.deepEqual(exportedAfter.jobs, imported.jobs)
    assert.deepEqual(exportedAfter.applications, imported.applications)
    assert.deepEqual(exportedAfter.interviews, imported.interviews)
    assert.deepEqual(exportedAfter.reviews, imported.reviews)

    // 再次把 exportedAfter 导入回去仍成功
    r = await req(ctx.base, 'POST', '/api/data/import', { data: exportedAfter })
    assert.equal(r.status, 200)
    const exportedAgain = (await req(ctx.base, 'GET', '/api/data/export')).json
    assert.deepEqual(exportedAgain.profile, exportedAfter.profile)
    assert.deepEqual(exportedAgain.resumes, exportedAfter.resumes)
  } finally {
    await ctx.close()
  }
})

test('静态文件服务：MIME、HEAD、回退 index、未知 API 404、方法限制', async () => {
  const repoRoot = makeTempDir('jobflow-static-repo-')
  const webDir = path.join(repoRoot, 'web')
  fs.mkdirSync(path.join(webDir, 'views'), { recursive: true })
  fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><html><head><title>JobFlow</title></head><body>JobFlow 静态首页</body></html>')
  fs.writeFileSync(path.join(webDir, 'app.js'), 'console.log("jobflow app")\n')
  fs.writeFileSync(path.join(webDir, 'styles.css'), 'body { color: #333; }\n')
  fs.writeFileSync(path.join(webDir, 'views', 'jobs.js'), 'export default {}\n')
  fs.writeFileSync(path.join(webDir, 'data.json'), '{"ok":true}\n')
  fs.writeFileSync(path.join(repoRoot, 'secret.txt'), 'TOP SECRET 不应被访问')

  const ctx = await startApp({ repoRoot })
  try {
    let r = await req(ctx.base, 'GET', '/')
    assert.equal(r.status, 200)
    assert.ok(r.headers.get('content-type').includes('text/html'))
    assert.ok(r.text.includes('JobFlow 静态首页'))

    r = await req(ctx.base, 'GET', '/app.js')
    assert.equal(r.status, 200)
    assert.ok(r.headers.get('content-type').includes('javascript'))
    assert.ok(r.text.includes('jobflow app'))

    r = await req(ctx.base, 'GET', '/styles.css')
    assert.equal(r.status, 200)
    assert.ok(r.headers.get('content-type').includes('text/css'))

    r = await req(ctx.base, 'GET', '/views/jobs.js')
    assert.equal(r.status, 200)
    assert.ok(r.headers.get('content-type').includes('javascript'))

    r = await req(ctx.base, 'GET', '/data.json')
    assert.equal(r.status, 200)
    assert.ok(r.headers.get('content-type').includes('application/json'))
    assert.deepEqual(r.json, { ok: true })

    // 非 API 未命中回退 index.html
    r = await req(ctx.base, 'GET', '/some/unknown/route')
    assert.equal(r.status, 200)
    assert.ok(r.headers.get('content-type').includes('text/html'))
    assert.ok(r.text.includes('JobFlow 静态首页'))

    // HEAD
    const headRes = await fetch(`${ctx.base}/app.js`, { method: 'HEAD' })
    assert.equal(headRes.status, 200)
    assert.ok(headRes.headers.get('content-type').includes('javascript'))
    assert.equal(await headRes.text(), '')

    // 未知 API -> 404 JSON（不回退 index）
    r = await req(ctx.base, 'GET', '/api/unknown')
    assert.equal(r.status, 404)
    assert.ok(r.headers.get('content-type').includes('application/json'))
    assert.equal(r.json.error.code, 'NOT_FOUND')
    assert.ok(/[\u4e00-\u9fa5]/.test(r.json.error.message))

    r = await req(ctx.base, 'POST', '/api/unknown', {})
    assert.equal(r.status, 404)
    assert.equal(r.json.error.code, 'NOT_FOUND')

    // 非 GET/HEAD 静态请求
    r = await req(ctx.base, 'POST', '/app.js', {})
    assert.equal(r.status, 405)
    assert.equal(r.json.error.code, 'METHOD_NOT_ALLOWED')

    // 路径穿越（原始 HTTP 请求，绕过客户端 URL 规范化）
    for (const rawPath of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/views/..%2f..%2fsecret.txt', '/..%5csecret.txt']) {
      const raw = await rawRequest(ctx.port, rawPath)
      assert.equal(raw.status, 403, `路径 ${rawPath} 应被拒绝，实际 ${raw.status}`)
      assert.equal(raw.body.includes('TOP SECRET'), false, `路径 ${rawPath} 不应泄露文件内容`)
      assert.ok(raw.headers['content-type'].includes('application/json'))
      const payload = JSON.parse(raw.body)
      assert.equal(payload.error.code, 'FORBIDDEN')
    }

    // 绝对路径不在 web 内：同样被拒绝
    const abs = await rawRequest(ctx.port, `/..${'/'}..${'/'}secret.txt`)
    assert.equal(abs.status, 403)
  } finally {
    await ctx.close()
    rmDir(repoRoot)
  }
})

test('静态首页缺失时：非 API 请求 404 文本，API 仍正常', async () => {
  const repoRoot = makeTempDir('jobflow-empty-repo-')
  const ctx = await startApp({ repoRoot })
  try {
    const r = await req(ctx.base, 'GET', '/')
    assert.equal(r.status, 404)
    assert.ok(r.headers.get('content-type').includes('text/plain'))
    assert.equal(r.text, 'Not Found')

    const health = await req(ctx.base, 'GET', '/api/health')
    assert.equal(health.status, 200)
    assert.equal(health.json.ok, true)
  } finally {
    await ctx.close()
    rmDir(repoRoot)
  }
})

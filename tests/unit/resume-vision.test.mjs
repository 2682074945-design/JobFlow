// 图片简历（视觉模型）单元测试：解析辅助、提示词、错误脱敏与 AI 客户端多模态请求
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStore } from '../../server/store.mjs'
import { extractResumeText, detectImageImport } from '../../server/parsers.mjs'
import { createAI, AIError } from '../../packages/ai/client.mjs'
import {
  VISION_REQUIRED_MESSAGE,
  buildVisionMessages,
  summarizeVisionError,
  visionUnavailableMessage
} from '../../packages/resume/vision.mjs'

function tmpDir(prefix = 'jobflow-vision-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function rmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // ignore
  }
}

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

test('parsers: 图片导入识别（扩展名 / data URL）与文本 kind 字段', async () => {
  const fromExt = detectImageImport({ filename: 'resume.PNG', base64: PNG_BASE64 })
  assert.ok(fromExt)
  assert.equal(fromExt.filename, 'resume.PNG')
  assert.equal(fromExt.mime, 'image/png')
  assert.equal(fromExt.dataUrl, `data:image/png;base64,${PNG_BASE64}`)
  assert.ok(fromExt.bytes > 0)

  const fromDataUrl = detectImageImport({ filename: 'resume.txt', base64: `data:image/jpeg;base64,${PNG_BASE64}` })
  assert.ok(fromDataUrl)
  assert.equal(fromDataUrl.mime, 'image/jpeg')
  assert.equal(fromDataUrl.filename, 'resume.txt')
  assert.equal(fromDataUrl.dataUrl, `data:image/jpeg;base64,${PNG_BASE64}`)

  const jpg = detectImageImport({ filename: 'a.jpg', base64: PNG_BASE64 })
  assert.equal(jpg.mime, 'image/jpeg')
  const webp = detectImageImport({ filename: 'a.webp', base64: PNG_BASE64 })
  assert.equal(webp.mime, 'image/webp')
  const gif = detectImageImport({ filename: 'a.gif', base64: PNG_BASE64 })
  assert.equal(gif.mime, 'image/gif')

  assert.equal(detectImageImport({ filename: 'resume.exe', base64: 'AAAA' }), null)
  assert.equal(detectImageImport({ filename: 'resume.txt', base64: Buffer.from('文本').toString('base64') }), null)
  assert.equal(detectImageImport({ filename: 'resume.png', text: '粘贴文本' }), null)

  assert.throws(
    () => detectImageImport({ filename: 'resume.png', base64: 'not base64 !!' }),
    (err) => err.status === 400 && err.code === 'INVALID_FILE'
  )

  const textResult = await extractResumeText({ filename: 'resume.txt', text: '张三 简历' })
  assert.equal(textResult.kind, 'text')
  assert.equal(textResult.filename, 'resume.txt')
  assert.equal(textResult.chars, textResult.text.length)
})

test('vision: 中文提示词与错误摘要脱敏', () => {
  assert.ok(VISION_REQUIRED_MESSAGE.includes('qwen-vl-plus'))
  assert.ok(VISION_REQUIRED_MESSAGE.includes('模拟模式'))
  assert.ok(VISION_REQUIRED_MESSAGE.includes('PDF'))

  const { system, user } = buildVisionMessages({ dataUrl: `data:image/png;base64,${PNG_BASE64}` })
  assert.ok(/[\u4e00-\u9fa5]/.test(system))
  assert.ok(system.includes('JSON'))
  assert.ok(Array.isArray(user))
  assert.equal(user.length, 2)
  assert.equal(user[0].type, 'text')
  assert.ok(user[0].text.includes('profile'))
  assert.ok(user[0].text.includes('education'))
  assert.ok(/[\u4e00-\u9fa5]/.test(user[0].text))
  assert.equal(user[1].type, 'image_url')
  assert.equal(user[1].image_url.url, `data:image/png;base64,${PNG_BASE64}`)

  const fakeKey = ['sk', 'local', 'secret', 'key', '12345'].join('-')
  const reason401 = summarizeVisionError(
    { code: 'AI_HTTP_ERROR', status: 401, message: `Invalid API key ${fakeKey}` },
    fakeKey
  )
  assert.ok(reason401.includes('HTTP 401'))
  assert.ok(/[\u4e00-\u9fa5]/.test(reason401))
  assert.equal(reason401.includes(fakeKey), false)
  const msg401 = visionUnavailableMessage(reason401)
  assert.ok(msg401.startsWith('图片简历解析失败：'))
  assert.ok(msg401.includes('qwen-vl-plus'))
  assert.ok(msg401.endsWith('。请确认 Key 有图片理解模型（如 qwen-vl-plus）权限，或改用 PDF / Word / 粘贴文本。'))
  assert.equal(msg401.includes(fakeKey), false)

  assert.ok(summarizeVisionError({ code: 'AI_BAD_JSON', message: 'bad' }).includes('JSON'))
  assert.ok(summarizeVisionError({ code: 'AI_TIMEOUT', message: 'timeout' }).includes('超时'))

  // 未知异常里的密钥（即使未显式传入 secret）也不应出现在摘要中
  const reasonRaw = summarizeVisionError({ message: `oops Bearer ${fakeKey} failed` }, '')
  assert.equal(reasonRaw.includes(fakeKey), false)
})

test('AI client: mock 模式下 resume.vision 抛出 VISION_REQUIRED（不联网）', async () => {
  const dir = tmpDir()
  try {
    const store = createStore({ dataDir: dir, env: {} })
    store.init()
    let fetched = false
    const ai = createAI({
      store,
      env: {},
      fetchImpl: () => {
        fetched = true
        throw new Error('mock 模式不应发起网络请求')
      }
    })
    assert.equal(ai.getStatus().mode, 'mock')
    assert.equal(ai.getStatus().caps.vision, false)
    await assert.rejects(
      ai.chat({
        task: 'resume.vision',
        payload: { filename: 'resume.png' },
        system: '系统',
        user: [
          { type: 'text', text: '请识别' },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_BASE64}` } }
        ]
      }),
      (err) =>
        err instanceof AIError &&
        err.code === 'VISION_REQUIRED' &&
        err.status === 400 &&
        err.message === VISION_REQUIRED_MESSAGE
    )
    assert.equal(fetched, false)
  } finally {
    rmDir(dir)
  }
})

test('AI client: live 视觉任务使用 visionModel、多模态 content parts，且不带 response_format', async () => {
  const dir = tmpDir()
  try {
    const fakeKey = ['sk', 'local', 'fake', 'vision', 'key'].join('-')
    const store = createStore({ dataDir: dir, env: {} })
    store.init()
    store.saveSettings({
      apiKey: fakeKey,
      baseUrl: 'https://ai.example.com/v1',
      textModel: 'qwen-plus',
      visionModel: 'qwen-vl-plus'
    })
    let captured = null
    const ai = createAI({
      store,
      env: {},
      fetchImpl: async (url, options) => {
        captured = { url, options, body: JSON.parse(options.body) }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: '```json\n{"profile":{"basic":{"name":"张三"},"skills":["React"],"items":[]}}\n```'
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
    })
    assert.equal(ai.getStatus().mode, 'live')
    assert.equal(ai.getStatus().caps.vision, true)

    const userParts = [
      { type: 'text', text: '请识别这张简历图片' },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_BASE64}` } }
    ]
    const result = await ai.chat({
      task: 'resume.vision',
      payload: { filename: 'resume.png' },
      system: '系统提示',
      user: userParts
    })
    assert.equal(result.profile.basic.name, '张三')
    assert.deepEqual(result.profile.skills, ['React'])

    assert.ok(captured)
    assert.equal(captured.url, 'https://ai.example.com/v1/chat/completions')
    assert.equal(captured.options.method, 'POST')
    assert.equal(captured.options.headers.Authorization, `Bearer ${fakeKey}`)
    assert.equal(captured.body.model, 'qwen-vl-plus')
    assert.equal(captured.body.messages.length, 2)
    assert.equal(captured.body.messages[0].role, 'system')
    assert.equal(captured.body.messages[0].content, '系统提示')
    assert.equal(captured.body.messages[1].role, 'user')
    assert.deepEqual(captured.body.messages[1].content, userParts)
    assert.equal('response_format' in captured.body, false)
  } finally {
    rmDir(dir)
  }
})

test('AI client: 视觉请求体较大时正常序列化发送，错误不泄露 Key', async () => {
  const dir = tmpDir()
  try {
    const fakeKey = ['sk', 'local', 'fake', 'vision', 'key'].join('-')
    const store = createStore({ dataDir: dir, env: {} })
    store.init()
    store.saveSettings({ apiKey: fakeKey, baseUrl: 'https://ai.example.com/v1', visionModel: 'qwen-vl-plus' })

    const largeBase64 = Buffer.alloc(200 * 1024, 1).toString('base64')
    const largeDataUrl = `data:image/png;base64,${largeBase64}`
    let capturedSize = 0
    let capturedUrlLength = 0
    const aiOk = createAI({
      store,
      env: {},
      fetchImpl: async (url, options) => {
        capturedSize = Buffer.byteLength(options.body)
        const parsed = JSON.parse(options.body)
        capturedUrlLength = parsed.messages[1].content[1].image_url.url.length
        return new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify({ profile: { basic: { name: '大图' } } }) } }] }),
          { status: 200 }
        )
      }
    })
    const result = await aiOk.chat({
      task: 'resume.vision',
      payload: { filename: 'big.png' },
      system: '系统',
      user: [
        { type: 'text', text: '识别' },
        { type: 'image_url', image_url: { url: largeDataUrl } }
      ]
    })
    assert.equal(result.profile.basic.name, '大图')
    assert.ok(capturedSize > largeDataUrl.length)
    assert.equal(capturedUrlLength, largeDataUrl.length)

    // 403 时 AIError 消息中不包含 Key 明文
    const aiFail = createAI({
      store,
      env: {},
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: `Invalid API key ${fakeKey}` } }), { status: 403 })
    })
    await assert.rejects(
      aiFail.chat({
        task: 'resume.vision',
        payload: { filename: 'resume.png' },
        system: '系统',
        user: [{ type: 'text', text: '识别' }]
      }),
      (err) => {
        assert.ok(err instanceof AIError)
        assert.equal(err.code, 'AI_HTTP_ERROR')
        assert.equal(err.status, 403)
        assert.equal(err.message.includes(fakeKey), false)
        assert.ok(err.message.includes('***'))
        return true
      }
    )
  } finally {
    rmDir(dir)
  }
})

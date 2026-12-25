// AI 客户端：有 Key 走 OpenAI 兼容接口（千问），无 Key 走内置确定性 mock
import { mockRespond } from './mock/index.mjs'
import { VISION_REQUIRED_MESSAGE } from '../resume/vision.mjs'

export class AIError extends Error {
  constructor(code, message, status = null) {
    super(message || 'AI 服务调用失败')
    this.name = 'AIError'
    this.isAIError = true
    this.code = code || 'AI_ERROR'
    this.status = status === undefined ? null : status
  }
}

function maskKey(key) {
  const k = String(key || '')
  if (!k) return ''
  if (k.length <= 8) return '***'
  return `${k.slice(0, 3)}***${k.slice(-3)}`
}

function scrubSecret(text, secret) {
  let out = String(text === undefined || text === null ? '' : text)
  if (secret && typeof secret === 'string' && secret.length >= 4) {
    out = out.split(secret).join('***')
  }
  return out
}

// 兜底：纯文本任务发往模型前移除头像 data URL（视觉任务走多模态分支，不经过此处）
function scrubPhotoFromPrompt(text) {
  let out = String(text === undefined || text === null ? '' : text)
  out = out.replace(/("photo"\s*:\s*")[^"]*(")/gi, '$1$2')
  out = out.replace(/data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]*/gi, '')
  return out
}

function normalizeBaseUrl(baseUrl) {
  const raw = String(baseUrl || '').trim() || 'https://dashscope.aliyuncs.com/compatible-mode/v1'
  return raw.replace(/\/+$/, '')
}

// 从模型回复文本中解析 JSON，容忍 ```json 围栏与前后杂文字
export function parseJsonLoose(rawText) {
  let text = String(rawText === undefined || rawText === null ? '' : rawText).trim()
  if (!text) throw new AIError('AI_BAD_JSON', 'AI 返回内容为空，无法解析为 JSON', 502)
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const fence = text.match(/```(?:json|JSON)?\s*([\s\S]*?)```/)
  const candidates = []
  if (fence && fence[1]) candidates.push(fence[1].trim())
  candidates.push(text)

  const tryParse = (candidate) => {
    try {
      return { ok: true, value: JSON.parse(candidate) }
    } catch {
      return { ok: false }
    }
  }

  for (const candidate of candidates) {
    const direct = tryParse(candidate)
    if (direct.ok) return direct.value
    // 截取第一个 { 到最后一个 }，或第一个 [ 到最后一个 ]
    const objStart = candidate.indexOf('{')
    const objEnd = candidate.lastIndexOf('}')
    if (objStart >= 0 && objEnd > objStart) {
      const r = tryParse(candidate.slice(objStart, objEnd + 1))
      if (r.ok) return r.value
    }
    const arrStart = candidate.indexOf('[')
    const arrEnd = candidate.lastIndexOf(']')
    if (arrStart >= 0 && arrEnd > arrStart) {
      const r = tryParse(candidate.slice(arrStart, arrEnd + 1))
      if (r.ok) return r.value
    }
  }
  throw new AIError('AI_BAD_JSON', 'AI 返回内容不是合法 JSON，请重试或切换模型', 502)
}

function extractMessageContent(data) {
  const choice = data && Array.isArray(data.choices) ? data.choices[0] : null
  if (!choice) return ''
  const msg = choice.message || choice.delta || {}
  const content = msg.content !== undefined ? msg.content : choice.text
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part.text === 'string') return part.text
        if (part && part.type === 'text' && typeof part.content === 'string') return part.content
        return ''
      })
      .join('')
  }
  return ''
}

export function createAI({ store, env = process.env, fetchImpl = fetch, timeoutMs = 60000 } = {}) {
  if (!store) throw new TypeError('createAI 需要传入 store')
  const activeEnv = env && typeof env === 'object' ? env : process.env
  const fetchFn = typeof fetchImpl === 'function' ? fetchImpl : fetch
  const effectiveTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : 60000

  function capsFor(settings) {
    const hasKey = Boolean(settings.apiKey)
    if (!hasKey) return { text: true, vision: false, audio: false }
    return {
      text: true,
      vision: Boolean(settings.visionModel && String(settings.visionModel).trim()),
      audio: Boolean(settings.audioModel)
    }
  }

  function toPublicSettings(settings) {
    const hasKey = Boolean(settings.apiKey)
    const pub = {
      provider: settings.provider || 'qwen',
      baseUrl: settings.baseUrl,
      textModel: settings.textModel,
      visionModel: settings.visionModel,
      audioModel: settings.audioModel || '',
      hasKey,
      mode: hasKey ? 'live' : 'mock'
    }
    if (hasKey) pub.apiKeyMask = maskKey(settings.apiKey)
    return pub
  }

  function readSettings() {
    const s = (() => {
      try {
        const maybe = store.getSettings()
        return maybe && typeof maybe.then === 'function' ? null : maybe
      } catch {
        return null
      }
    })()
    if (!s) {
      // 正常情况下 store.getSettings() 为同步返回；若外部注入了异步 store，则退回环境变量默认值
      return {
        provider: 'qwen',
        apiKey: activeEnv.QWEN_API_KEY || activeEnv.DASHSCOPE_API_KEY || '',
        baseUrl: normalizeBaseUrl(activeEnv.QWEN_BASE_URL),
        textModel: activeEnv.QWEN_TEXT_MODEL || 'qwen-plus',
        visionModel: activeEnv.QWEN_VISION_MODEL || 'qwen-vl-plus',
        audioModel: ''
      }
    }
    return {
      provider: s.provider || 'qwen',
      apiKey: s.apiKey || activeEnv.QWEN_API_KEY || activeEnv.DASHSCOPE_API_KEY || '',
      baseUrl: normalizeBaseUrl(s.baseUrl || activeEnv.QWEN_BASE_URL),
      textModel: s.textModel || activeEnv.QWEN_TEXT_MODEL || 'qwen-plus',
      visionModel: s.visionModel || activeEnv.QWEN_VISION_MODEL || 'qwen-vl-plus',
      audioModel: s.audioModel || ''
    }
  }

  async function requestCompletion({ settings, messages, json = true, model, temperature = 0.2, maxTokens, timeout = effectiveTimeout }) {
    if (!settings.apiKey) {
      throw new AIError('AI_NOT_CONFIGURED', '未配置 API Key，请先在设置中填写千问 API Key', 400)
    }
    const url = `${normalizeBaseUrl(settings.baseUrl)}/chat/completions`
    const body = {
      model: model || settings.textModel,
      messages,
      temperature
    }
    if (json) body.response_format = { type: 'json_object' }
    if (Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0) body.max_tokens = Number(maxTokens)

    const controller = new AbortController()
    let timer = null
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        try {
          controller.abort()
        } catch {
          // ignore
        }
        reject(new AIError('AI_TIMEOUT', `AI 请求超时（${Math.max(1, Math.round(timeout / 1000))} 秒），请检查网络或稍后重试`, 504))
      }, timeout)
    })

    let response
    try {
      const requestPromise = Promise.resolve(fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiKey}`
        },
        body: JSON.stringify(body),
        signal: controller.signal
      }))
      response = await Promise.race([requestPromise, timeoutPromise])
    } catch (err) {
      if (timer) clearTimeout(timer)
      if (err instanceof AIError) throw err
      if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
        throw new AIError('AI_TIMEOUT', `AI 请求超时（${Math.max(1, Math.round(timeout / 1000))} 秒），请检查网络或稍后重试`, 504)
      }
      const msg = scrubSecret(err && err.message ? err.message : String(err), settings.apiKey)
      throw new AIError('AI_NETWORK_ERROR', `无法连接 AI 服务：${msg || '网络错误'}`, 502)
    }

    let status = 0
    let rawBody = ''
    try {
      status = Number(response && response.status) || 0
      if (response && typeof response.text === 'function') {
        rawBody = await Promise.race([response.text(), timeoutPromise])
      } else if (response && typeof response.json === 'function') {
        const j = await Promise.race([response.json(), timeoutPromise])
        rawBody = JSON.stringify(j)
      }
    } catch (err) {
      if (timer) clearTimeout(timer)
      if (err instanceof AIError) throw err
      if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
        throw new AIError('AI_TIMEOUT', `AI 请求超时（${Math.max(1, Math.round(timeout / 1000))} 秒），请检查网络或稍后重试`, 504)
      }
      throw new AIError('AI_BAD_RESPONSE', '读取 AI 服务响应失败，请稍后重试', 502)
    }
    if (timer) clearTimeout(timer)

    let data = null
    if (rawBody) {
      try {
        data = JSON.parse(rawBody)
      } catch {
        data = null
      }
    }

    if (!(status >= 200 && status < 300)) {
      let detail = ''
      if (data && typeof data === 'object') {
        detail = (data.error && (data.error.message || data.error)) || data.message || data.msg || ''
      }
      if (!detail && rawBody) detail = rawBody.slice(0, 200)
      detail = scrubSecret(detail, settings.apiKey)
      const suffix = detail ? `：${detail}` : ''
      throw new AIError('AI_HTTP_ERROR', `AI 服务请求失败（HTTP ${status || '未知'}）${suffix}`, status || 502)
    }
    if (!data || typeof data !== 'object') {
      throw new AIError('AI_BAD_RESPONSE', 'AI 服务返回内容不是合法 JSON', 502)
    }
    const content = extractMessageContent(data)
    if (!content) {
      throw new AIError('AI_BAD_RESPONSE', 'AI 返回内容缺少消息正文', 502)
    }
    return { content, raw: data }
  }

  const ai = {
    getStatus() {
      const settings = readSettings()
      return {
        ...toPublicSettings(settings),
        caps: capsFor(settings)
      }
    },

    getPublicSettings() {
      return toPublicSettings(readSettings())
    },

    async chat({ task, payload = {}, system, user, json = true, timeout, maxTokens } = {}) {
      const settings = readSettings()
      // 多模态消息（OpenAI content parts 数组）与视觉任务走视觉模型，且不用于 mock 图片识别
      const isMultimodal = Array.isArray(user)
      const isVisionTask = task === 'resume.vision' || isMultimodal
      if (!settings.apiKey) {
        if (isVisionTask) {
          throw new AIError('VISION_REQUIRED', VISION_REQUIRED_MESSAGE, 400)
        }
        // 无 Key：确定性模拟，忽略 system/user
        return mockRespond(task, payload)
      }
      if (isVisionTask && !String(settings.visionModel || '').trim()) {
        throw new AIError('VISION_REQUIRED', VISION_REQUIRED_MESSAGE, 400)
      }
      const messages = []
      messages.push({
        role: 'system',
        content: system || '你是 JobFlow 求职工作台的 AI 助手。只输出合法 JSON，不编造用户不存在的经历、数字或技能。'
      })
      let userContent
      if (isMultimodal) {
        userContent = user
      } else {
        const rawUser = user !== undefined && user !== null && String(user).trim()
          ? String(user)
          : JSON.stringify(payload && typeof payload === 'object' ? payload : {})
        userContent = scrubPhotoFromPrompt(rawUser)
      }
      messages.push({ role: 'user', content: userContent })

      // 视觉模型对 response_format 的支持因厂商/模型而异，视觉任务不传 response_format，
      // 仍通过提示词约束 + parseJsonLoose 解析 JSON，兼容性更稳。
      const callTimeout = Number.isFinite(Number(timeout)) && Number(timeout) > 0 ? Number(timeout) : effectiveTimeout
      const { content } = await requestCompletion({
        settings,
        messages,
        model: isVisionTask ? settings.visionModel : settings.textModel,
        json: !isVisionTask && json !== false,
        timeout: callTimeout,
        maxTokens
      })
      if (json === false) {
        return { text: content.trim() }
      }
      return parseJsonLoose(content)
    },

    async testConnection() {
      const settings = readSettings()
      if (!settings.apiKey) {
        return {
          ok: true,
          text: { ok: true, message: '模拟模式：未配置 API Key，当前使用内置模拟 AI，无需联网' },
          vision: { ok: false, message: '未配置 Key' },
          audio: { ok: false, message: '未配置' }
        }
      }
      try {
        const result = await requestCompletion({
          settings,
          messages: [
            { role: 'system', content: '你是一个连通性测试助手。' },
            { role: 'user', content: '请只回复两个字：正常' }
          ],
          json: false,
          temperature: 0,
          maxTokens: 16
        })
        const reply = String(result.content || '').trim().slice(0, 40)
        return {
          ok: true,
          text: { ok: true, message: `连接成功（模型 ${settings.textModel}${reply ? `，返回：${reply}` : ''}）` },
          vision: settings.visionModel
            ? { ok: true, message: `视觉模型 ${settings.visionModel} 已配置（未额外发送图片测试）` }
            : { ok: false, message: '未配置视觉模型' },
          audio: settings.audioModel
            ? { ok: true, message: `音频模型 ${settings.audioModel} 已配置` }
            : { ok: false, message: '未配置音频模型' }
        }
      } catch (err) {
        const message = scrubSecret(err && err.message ? err.message : '连接失败', settings.apiKey)
        return {
          ok: false,
          text: { ok: false, message },
          vision: { ok: false, message: `文本接口连接失败，未验证视觉模型（${message}）` },
          audio: settings.audioModel
            ? { ok: false, message: `文本接口连接失败，未验证音频模型（${message}）` }
            : { ok: false, message: '未配置音频模型' }
        }
      }
    }
  }

  return ai
}

export default { createAI, AIError }

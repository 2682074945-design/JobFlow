// 设置路由：公开设置读取、保存（不返回 Key 明文）、连接测试
import { readJson, sendJson, HttpError } from '../http-utils.mjs'

async function publicSettings(ai) {
  const status = await ai.getStatus()
  const { caps, ...pub } = status || {}
  return pub
}

function validatePatch(body) {
  const patch = {}
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'VALIDATION_ERROR', '设置参数必须为对象')
  }
  if (body.clearKey !== undefined && typeof body.clearKey !== 'boolean') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'clearKey 必须为布尔值')
  }
  if (body.clearKey === true) patch.clearKey = true
  if (body.apiKey !== undefined) {
    if (typeof body.apiKey !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'apiKey 必须为字符串')
    }
    if (body.apiKey.trim().length > 300) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'apiKey 过长')
    }
    patch.apiKey = body.apiKey
  }
  if (body.baseUrl !== undefined) {
    if (typeof body.baseUrl !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'baseUrl 必须为字符串')
    }
    const url = body.baseUrl.trim()
    if (url) {
      let parsed
      try {
        parsed = new URL(url)
      } catch {
        throw new HttpError(400, 'VALIDATION_ERROR', 'baseUrl 必须为合法的 http(s) 地址')
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new HttpError(400, 'VALIDATION_ERROR', 'baseUrl 仅支持 http 或 https 地址')
      }
    }
    patch.baseUrl = url
  }
  for (const field of ['textModel', 'visionModel', 'audioModel']) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'string') {
        throw new HttpError(400, 'VALIDATION_ERROR', `${field} 必须为字符串`)
      }
      if (body[field].trim().length > 120) {
        throw new HttpError(400, 'VALIDATION_ERROR', `${field} 过长`)
      }
      patch[field] = body[field]
    }
  }
  if (body.provider !== undefined) {
    if (typeof body.provider !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'provider 必须为字符串')
    }
    patch.provider = body.provider
  }
  return patch
}

export function register(router, ctx) {
  const { store, ai } = ctx

  router.add('GET', '/api/settings', async (req, res) => {
    sendJson(res, 200, await publicSettings(ai))
  })

  router.add('PUT', '/api/settings', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)
    const patch = validatePatch(body)
    try {
      store.saveSettings(patch)
    } catch (err) {
      if (err && err.code === 'VALIDATION_ERROR') {
        throw new HttpError(400, err.code, err.message)
      }
      throw err
    }
    sendJson(res, 200, await publicSettings(ai))
  })

  router.add('POST', '/api/settings/test', async (req, res) => {
    if (req.body === undefined) await readJson(req)
    const result = await ai.testConnection()
    sendJson(res, 200, {
      ok: true,
      text: result && result.text ? result.text : { ok: false, message: '未知结果' },
      vision: result && result.vision ? result.vision : { ok: false, message: '未知结果' },
      audio: result && result.audio ? result.audio : { ok: false, message: '未知结果' }
    })
  })
}

export default { register }

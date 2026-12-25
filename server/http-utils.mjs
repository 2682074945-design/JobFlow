// 轻量 HTTP 工具：路由、JSON 读取、统一响应
export const MAX_BODY_BYTES = 10 * 1024 * 1024

export class HttpError extends Error {
  constructor(status, code, message, extra = null) {
    super(message || '请求失败')
    this.name = 'HttpError'
    this.status = status
    this.httpStatus = status
    this.code = code || 'HTTP_ERROR'
    if (extra && typeof extra === 'object') this.extra = extra
  }
}

export function sendJson(res, status, obj) {
  if (res.writableEnded) return
  let body
  try {
    body = JSON.stringify(obj === undefined ? null : obj)
  } catch {
    body = JSON.stringify({ error: { code: 'SERIALIZE_ERROR', message: '响应序列化失败' } })
    status = 500
  }
  const buf = Buffer.from(body, 'utf8')
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Content-Length', String(buf.length))
  res.setHeader('Cache-Control', 'no-store')
  if (res.req && res.req.method === 'HEAD') {
    res.end()
  } else {
    res.end(buf)
  }
}

export function sendError(res, status, code, message, details) {
  const error = {
    code: String(code || 'ERROR'),
    message: String(message || '请求失败')
  }
  if (details && typeof details === 'object' && !Array.isArray(details)) error.details = details
  sendJson(res, status, { error })
}

// 读取并解析 JSON 请求体。解析结果缓存在 req 上，重复调用返回同一对象。
export function readJson(req, maxBytes = MAX_BODY_BYTES) {
  const limit = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0 ? Number(maxBytes) : MAX_BODY_BYTES
  const limitLabel = limit >= 1024 * 1024 ? `${Math.round(limit / 1024 / 1024)}MB` : `${limit} 字节`
  if (req._jsonParsed) {
    if (typeof req._jsonRawLength === 'number' && req._jsonRawLength > limit) {
      return Promise.reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', `请求体过大（上限 ${limitLabel}）`))
    }
    return Promise.resolve(req._jsonBody)
  }
  if (req.body !== undefined && req._bodyParsed) return Promise.resolve(req.body)
  if (req._jsonPromise) return req._jsonPromise

  const promise = new Promise((resolve, reject) => {
    let settled = false
    let total = 0
    const chunks = []

    const cleanup = () => {
      req.removeListener('data', onData)
      req.removeListener('end', onEnd)
      req.removeListener('error', onError)
      req.removeListener('aborted', onAborted)
    }
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      cleanup()
      req._jsonParsed = true
      req._jsonRawLength = total
      fn(value)
    }
    const onData = (chunk) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.length
      if (total > limit) {
        // 不再累积，丢弃剩余数据
        req.resume()
        const err = new HttpError(413, 'PAYLOAD_TOO_LARGE', `请求体过大（上限 ${limitLabel}）`)
        finish(reject, err)
        return
      }
      chunks.push(buf)
    }
    const onEnd = () => {
      if (settled) return
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) {
        req._jsonBody = {}
        finish(resolve, {})
        return
      }
      let parsed
      try {
        parsed = JSON.parse(raw)
      } catch {
        const err = new HttpError(400, 'INVALID_JSON', '请求体不是合法的 JSON')
        finish(reject, err)
        return
      }
      if (parsed === null || parsed === undefined) parsed = {}
      if (typeof parsed !== 'object' || Array.isArray(parsed)) {
        const err = new HttpError(400, 'INVALID_JSON', '请求体必须为 JSON 对象')
        finish(reject, err)
        return
      }
      req._jsonBody = parsed
      finish(resolve, parsed)
    }
    const onError = () => {
      const err = new HttpError(400, 'REQUEST_ABORTED', '读取请求体失败')
      finish(reject, err)
    }
    const onAborted = () => {
      const err = new HttpError(400, 'REQUEST_ABORTED', '请求被中断')
      finish(reject, err)
    }

    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
  })

  req._jsonPromise = promise
  promise.then(
    (value) => {
      req._jsonBody = value
      req._jsonPromise = null
    },
    () => {
      req._jsonPromise = null
    }
  )
  return promise
}

// 路径模式匹配：支持 /api/resumes/:id
export function routeMatch(pattern, pathname) {
  const pSegs = String(pattern || '').split('/').filter((s) => s.length > 0)
  const rawPath = String(pathname || '')
  const pathSegs = rawPath.split('/').filter((s) => s.length > 0)
  if (pSegs.length !== pathSegs.length) return null
  const params = {}
  for (let i = 0; i < pSegs.length; i += 1) {
    const p = pSegs[i]
    let seg = pathSegs[i]
    try {
      seg = decodeURIComponent(seg)
    } catch {
      return null
    }
    if (p.startsWith(':')) {
      const key = p.slice(1)
      if (!key) return null
      params[key] = seg
    } else if (p !== seg) {
      return null
    }
  }
  return params
}

export function handleError(res, err) {
  if (!err) {
    sendError(res, 500, 'INTERNAL_ERROR', '服务器内部错误')
    return
  }
  if (res && res.writableEnded) return
  const name = err.name || ''
  const status = Number(err.status || err.httpStatus || 0)
  if (name === 'AIError' || err.isAIError) {
    const code = typeof err.code === 'string' && err.code ? err.code : 'AI_ERROR'
    const message = err.message || 'AI 服务调用失败'
    sendError(res, 502, code, message)
    return
  }
  if (name === 'HttpError' || (status >= 400 && status < 600 && typeof err.code === 'string')) {
    sendError(res, status >= 400 && status < 600 ? status : 400, err.code || 'BAD_REQUEST', err.message || '请求失败', err.extra)
    return
  }
  if (err instanceof SyntaxError) {
    sendError(res, 400, 'INVALID_JSON', '请求体不是合法的 JSON')
    return
  }
  if (typeof console !== 'undefined' && console.error) {
    console.error('[JobFlow] 未处理的请求错误:', err && err.message ? err.message : err)
  }
  sendError(res, 500, 'INTERNAL_ERROR', '服务器内部错误')
}

export function createRouter() {
  const routes = []
  const router = {
    routes,
    ctx: null,
    add(method, pattern, handler) {
      if (typeof pattern !== 'string' || typeof handler !== 'function') {
        throw new TypeError('router.add(method, pattern, handler) 参数无效')
      }
      routes.push({
        method: String(method || 'GET').toUpperCase(),
        pattern,
        handler
      })
      return router
    },
    async dispatch(req, res, ctx = null) {
      let url
      try {
        url = new URL(req.url || '/', 'http://127.0.0.1')
      } catch {
        sendError(res, 400, 'BAD_REQUEST', '请求地址无效')
        return true
      }
      const pathname = url.pathname
      const method = String(req.method || 'GET').toUpperCase()
      let matchedRoute = null
      let params = null
      for (const route of routes) {
        if (route.method !== method && !(method === 'HEAD' && route.method === 'GET')) continue
        const p = routeMatch(route.pattern, pathname)
        if (p) {
          matchedRoute = route
          params = p
          break
        }
      }
      if (!matchedRoute) return false

      const activeCtx = ctx || router.ctx || {}
      req.params = params
      req.query = Object.fromEntries(url.searchParams.entries())
      req.pathname = pathname
      req.ctx = activeCtx
      res.req = req

      try {
        if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
          // 预解析请求体并缓存，路由处理函数既可直接用 req.body，也可 await readJson(req)
          const body = await readJson(req)
          req.body = body
          req._bodyParsed = true
        }
        // 路由契约：handler 签名为 async (req, res, params)
        // params 为路径参数对象（如 { id }）；ctx 通过 register(router, ctx) 闭包使用。
        // 同时保留 req.params / req.ctx / req.body，并兼容返回对象自动发送的实现。
        const result = await matchedRoute.handler(req, res, params)
        if (!res.writableEnded && !res.headersSent) {
          if (result !== undefined) {
            sendJson(res, 200, result)
          } else {
            sendError(res, 500, 'EMPTY_RESPONSE', '接口未返回响应')
          }
        }
      } catch (err) {
        handleError(res, err)
      }
      return true
    }
  }
  router.readJson = readJson
  router.sendJson = sendJson
  router.sendError = sendError
  router.routeMatch = routeMatch
  return router
}

export default {
  MAX_BODY_BYTES,
  HttpError,
  readJson,
  sendJson,
  sendError,
  routeMatch,
  handleError,
  createRouter
}

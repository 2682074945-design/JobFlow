// JobFlow 服务端入口：createApp({ dataDir, env, fetchImpl }) -> { server, store, ai }
import http from 'node:http'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from './store.mjs'
import { createAI } from './ai.mjs'
import { createRouter, sendJson, sendError, handleError } from './http-utils.mjs'
import { registerRoutes } from './routes/index.mjs'
import { presentResume } from '../packages/shared/model.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf'
}

function mimeFor(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
}

function readVersion(repoRoot) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
    if (pkg && typeof pkg.version === 'string' && pkg.version) return pkg.version
  } catch {
    // ignore
  }
  return '2.0.0'
}

async function statSafe(filePath) {
  try {
    return await fsp.stat(filePath)
  } catch {
    return null
  }
}

// 检测原始请求地址中是否包含路径穿越（含编码形式）
function hasPathTraversal(rawUrl) {
  const pathPart = String(rawUrl || '').split('?')[0].split('#')[0]
  if (!pathPart) return false
  if (/(^|[\\/])\.\.([\\/]|$)/.test(pathPart)) return true
  let decoded
  try {
    decoded = decodeURIComponent(pathPart)
  } catch {
    return true
  }
  if (decoded.includes('\0')) return true
  const segments = decoded.split(/[\\/]+/)
  return segments.includes('..')
}

async function sendFile(req, res, filePath, stat) {
  res.statusCode = 200
  res.setHeader('Content-Type', mimeFor(filePath))
  res.setHeader('Content-Length', String(stat.size))
  res.setHeader('Cache-Control', 'no-cache')
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  await new Promise((resolve) => {
    const stream = fs.createReadStream(filePath)
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve()
    }
    stream.on('error', () => {
      if (!res.headersSent) {
        sendError(res, 500, 'STATIC_ERROR', '读取静态文件失败')
      } else {
        try {
          res.end()
        } catch {
          // ignore
        }
      }
      finish()
    })
    res.on('close', finish)
    stream.on('end', finish)
    stream.pipe(res)
  })
}

async function serveStatic(req, res, pathname, webRoot) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    sendError(res, 400, 'BAD_REQUEST', '请求路径编码无效')
    return
  }
  if (decoded.includes('\0')) {
    sendError(res, 403, 'FORBIDDEN', '禁止访问该路径')
    return
  }
  const segments = decoded.split(/[\\/]+/)
  if (segments.includes('..')) {
    sendError(res, 403, 'FORBIDDEN', '禁止路径穿越访问')
    return
  }

  const relative = decoded.replace(/^\/+/, '')
  let filePath
  if (!relative) {
    filePath = path.join(webRoot, 'index.html')
  } else {
    const candidate = path.resolve(webRoot, relative)
    if (candidate !== webRoot && !candidate.startsWith(webRoot + path.sep)) {
      sendError(res, 403, 'FORBIDDEN', '禁止访问该路径')
      return
    }
    filePath = candidate
  }

  let stat = await statSafe(filePath)
  if (stat && stat.isDirectory()) {
    filePath = path.join(filePath, 'index.html')
    stat = await statSafe(filePath)
  }
  if (stat && stat.isFile()) {
    await sendFile(req, res, filePath, stat)
    return
  }

  // 非 API 路由未命中静态文件：回退 web/index.html（若存在）
  const indexFile = path.join(webRoot, 'index.html')
  const indexStat = await statSafe(indexFile)
  if (indexStat && indexStat.isFile()) {
    await sendFile(req, res, indexFile, indexStat)
    return
  }
  const body = 'Not Found'
  res.statusCode = 404
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.setHeader('Content-Length', String(Buffer.byteLength(body)))
  res.end(req.method === 'HEAD' ? undefined : body)
}

export async function createApp({ dataDir, env, fetchImpl, repoRoot } = {}) {
  const activeEnv = env && typeof env === 'object' ? env : process.env
  const root = repoRoot ? path.resolve(repoRoot) : DEFAULT_REPO_ROOT
  const resolvedDataDir = path.resolve(dataDir || activeEnv.JOBFLOW_DATA_DIR || path.join(root, 'data'))
  const version = readVersion(root)

  const store = createStore({ dataDir: resolvedDataDir, env: activeEnv })
  store.init()
  const ai = createAI({ store, env: activeEnv, fetchImpl })
  const router = createRouter()
  const ctx = { store, ai, repoRoot: root, env: activeEnv, version }
  router.ctx = ctx

  // 健康检查与状态聚合
  router.add('GET', '/api/health', async (req, res) => {
    sendJson(res, 200, {
      ok: true,
      version,
      ai: await ai.getStatus()
    })
  })

  router.add('GET', '/api/state', async (req, res) => {
    const aiStatus = await ai.getStatus()
    const { caps, ...publicSettings } = aiStatus || {}
    sendJson(res, 200, {
      profile: store.getSection('profile'),
      resumes: store.getSection('resumes').map(presentResume),
      jobs: store.getSection('jobs'),
      applications: store.getSection('applications'),
      interviews: store.getSection('interviews'),
      reviews: store.getSection('reviews'),
      settings: publicSettings,
      ai: aiStatus
    })
  })

  await registerRoutes(router, ctx)

  const webRoot = path.join(root, 'web')

  async function handleRequest(req, res) {
    res.req = req
    try {
      if (hasPathTraversal(req.url)) {
        sendError(res, 403, 'FORBIDDEN', '禁止路径穿越访问')
        return
      }
      let url
      try {
        url = new URL(req.url || '/', 'http://127.0.0.1')
      } catch {
        sendError(res, 400, 'BAD_REQUEST', '请求地址无效')
        return
      }
      const pathname = url.pathname
      const method = String(req.method || 'GET').toUpperCase()

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        const matched = await router.dispatch(req, res, ctx)
        if (!matched) {
          sendError(res, 404, 'NOT_FOUND', `接口不存在：${method} ${pathname}`)
        }
        return
      }

      if (method !== 'GET' && method !== 'HEAD') {
        sendError(res, 405, 'METHOD_NOT_ALLOWED', '静态资源仅支持 GET/HEAD 请求')
        return
      }
      await serveStatic(req, res, pathname, webRoot)
    } catch (err) {
      handleError(res, err)
    }
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      try {
        handleError(res, err)
      } catch {
        // ignore
      }
    })
  })

  return { server, store, ai, router, ctx, repoRoot: root, webRoot, version }
}

async function main() {
  const port = Number(process.env.PORT) || 4173
  let app
  try {
    app = await createApp({})
  } catch (err) {
    console.error(`JobFlow 启动失败：${err && err.message ? err.message : err}`)
    process.exit(1)
    return
  }
  const { server, ai } = app

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`端口 ${port} 已被占用，请先关闭占用该端口的程序，或设置 PORT 环境变量改用其它端口。`)
    } else {
      console.error(`服务运行出错：${err && err.message ? err.message : err}`)
    }
    process.exit(1)
  })

  server.listen(port, '127.0.0.1', () => {
    const status = ai.getStatus()
    console.log(`JobFlow 已启动: http://127.0.0.1:${port}`)
    if (status.mode === 'live') {
      console.log(`AI 模式: 在线模式（模型 ${status.textModel}，接口 ${status.baseUrl}）`)
    } else {
      console.log('AI 模式: 模拟模式（未配置 API Key，可在页面「设置」中填写千问 API Key）')
    }
    console.log('按 Ctrl+C 停止服务')
  })

  let closing = false
  const shutdown = (signal) => {
    if (closing) return
    closing = true
    console.log(`\n收到 ${signal}，正在关闭 JobFlow 服务...`)
    server.close(() => {
      process.exit(0)
    })
    // 兜底：2 秒后强制退出
    const timer = setTimeout(() => process.exit(0), 2000)
    if (timer && typeof timer.unref === 'function') timer.unref()
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename
if (isDirectRun) {
  main().catch((err) => {
    console.error(`JobFlow 启动失败：${err && err.message ? err.message : err}`)
    process.exit(1)
  })
}

export default { createApp }

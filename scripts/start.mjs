#!/usr/bin/env node
// 一键启动：检查 Node 版本 -> 必要时自动安装依赖 -> 启动服务 -> 等待健康检查 -> 打开浏览器
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const args = new Set(process.argv.slice(2))
const noOpen = args.has('--no-open') || process.env.NO_OPEN === '1' || Boolean(process.env.CI)
const port = Number(process.env.PORT) || 4173
const host = '127.0.0.1'
const url = `http://${host}:${port}`

function log(msg) {
  console.log(msg)
}

function fail(msg) {
  console.error(msg)
  process.exit(1)
}

function checkNodeVersion() {
  const major = Number(String(process.versions.node || '0').split('.')[0])
  if (!Number.isFinite(major) || major < 18) {
    fail(`Node.js 版本过低（当前 ${process.versions.node}），JobFlow 2.0 需要 Node.js 18 及以上版本。请升级后重试。`)
  }
}

function readPackageJson() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  } catch {
    return {}
  }
}

function ensureDependencies() {
  const pkg = readPackageJson()
  const deps = pkg && pkg.dependencies && typeof pkg.dependencies === 'object' ? Object.keys(pkg.dependencies) : []
  const hasLock = fs.existsSync(path.join(ROOT, 'package-lock.json'))
  const nodeModules = path.join(ROOT, 'node_modules')
  const missing = !fs.existsSync(nodeModules) || (deps.length > 0 && fs.readdirSync(nodeModules).length === 0)
  if (deps.length === 0 || !missing) return
  log('检测到尚未安装依赖，正在执行 npm install（首次可能需要几分钟）...')
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const installArgs = ['install', '--no-audit', '--no-fund']
  const result = spawnSync(npmCmd, installArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  })
  if (result.error || result.status !== 0) {
    if (hasLock) {
      log('npm install 失败，请检查网络后重试；也可以手动执行 npm install。')
    }
    fail('依赖安装失败，无法启动 JobFlow 2.0。')
  }
}

function checkHealth() {
  return new Promise((resolve) => {
    const req = http.get(`${url}/api/health`, { timeout: 1200 }, (res) => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
    req.on('error', () => resolve(false))
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function openBrowser(targetUrl) {
  try {
    let cmd
    let cmdArgs
    if (process.platform === 'darwin') {
      cmd = 'open'
      cmdArgs = [targetUrl]
    } else if (process.platform === 'win32') {
      cmd = 'cmd'
      cmdArgs = ['/c', 'start', '', targetUrl]
    } else {
      cmd = 'xdg-open'
      cmdArgs = [targetUrl]
    }
    const child = spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true })
    child.on('error', () => {
      log(`未能自动打开浏览器，请手动访问：${url}`)
    })
    child.unref()
  } catch {
    log(`未能自动打开浏览器，请手动访问：${url}`)
  }
}

async function main() {
  checkNodeVersion()
  ensureDependencies()

  const serverEntry = path.join(ROOT, 'server', 'index.mjs')
  if (!fs.existsSync(serverEntry)) {
    fail(`未找到服务端入口：${serverEntry}，请确认仓库文件完整。`)
  }

  const child = spawn(process.execPath, [serverEntry], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), NO_OPEN: noOpen ? '1' : '' },
    stdio: 'inherit'
  })

  let childExited = false
  let exitInfo = null
  child.on('exit', (code, signal) => {
    childExited = true
    exitInfo = { code, signal }
  })

  const forward = (signal) => {
    if (!childExited) {
      try {
        child.kill(signal)
      } catch {
        // ignore
      }
    }
  }
  process.on('SIGINT', () => forward('SIGINT'))
  process.on('SIGTERM', () => forward('SIGTERM'))

  const ready = await Promise.race([
    (async () => {
      const deadline = Date.now() + 20000
      while (Date.now() < deadline) {
        if (childExited) return false
        if (await checkHealth()) return true
        await sleep(300)
      }
      return false
    })(),
    new Promise((resolve) => {
      child.on('exit', () => resolve(false))
    })
  ])

  if (!ready) {
    if (childExited) {
      process.exit(exitInfo && typeof exitInfo.code === 'number' && exitInfo.code !== 0 ? exitInfo.code : 1)
    }
    console.error(`等待服务就绪超时（${url}/api/health 无响应）。请检查端口 ${port} 是否被占用，或查看上方日志。`)
    forward('SIGTERM')
    setTimeout(() => process.exit(1), 300)
    return
  }

  log('')
  log(`JobFlow 2.0 已就绪: ${url}`)
  log('提示：按 Ctrl+C 可停止服务；首次使用建议先到「设置」页填写千问 API Key（不填也能以模拟模式体验）。')
  if (!noOpen) {
    log('正在打开浏览器...')
    openBrowser(url)
  }

  child.on('exit', (code, signal) => {
    if (signal) process.exit(0)
    process.exit(typeof code === 'number' ? code : 0)
  })
}

main().catch((err) => {
  console.error(`启动失败：${err && err.message ? err.message : err}`)
  process.exit(1)
})

#!/usr/bin/env node
// 干净安装冒烟测试：复制发布文件到系统临时目录 -> npm install -> 启动服务器 -> 冒烟请求 -> 清理
import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import path from 'node:path'
import http from 'node:http'
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'data', 'coverage', 'test-results', '.local'])

function log(msg) {
  console.log(msg)
}

function walkFiles(dir, base = '', out = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const rel = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue
      walkFiles(path.join(dir, entry.name), rel, out)
    } else if (entry.isFile()) {
      out.push(rel)
    }
  }
  return out
}

function gitList(args) {
  try {
    const out = execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  } catch {
    return null
  }
}

function collectWhitelistFiles() {
  const tracked = gitList(['ls-files'])
  let files
  if (tracked) {
    const untracked = gitList(['ls-files', '--others', '--exclude-standard']) || []
    files = [...new Set([...tracked, ...untracked])]
  } else {
    files = walkFiles(ROOT)
  }
  const out = []
  for (const raw of files) {
    const rel = raw.replace(/\\/g, '/')
    const segments = rel.split('/')
    if (segments.some((s) => EXCLUDED_DIRS.has(s))) continue
    if (rel.endsWith('.log') || rel.endsWith('.DS_Store')) continue
    const abs = path.join(ROOT, rel)
    try {
      if (!fs.statSync(abs).isFile()) continue
    } catch {
      continue
    }
    out.push(rel)
  }
  return out
}

function copyWhitelist(target) {
  const files = collectWhitelistFiles()
  for (const rel of files) {
    const src = path.join(ROOT, rel)
    const dest = path.join(target, rel)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(src, dest)
    try {
      const mode = fs.statSync(src).mode
      fs.chmodSync(dest, mode)
    } catch {
      // ignore
    }
  }
  return files.length
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

function httpGet(port, pathname, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathname, timeout: timeoutMs }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { body += c })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
    })
    req.on('timeout', () => {
      req.destroy()
      resolve(null)
    })
    req.on('error', () => resolve(null))
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function api(port, method, pathname, body) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal
    })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      json = null
    }
    return { status: res.status, ok: res.ok, text, json, headers: res.headers }
  } finally {
    clearTimeout(timer)
  }
}

async function main() {
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-clean-install-'))
  const target = path.join(tempBase, 'jobflow')
  fs.mkdirSync(target, { recursive: true })
  const results = []
  let child = null

  const record = (name, ok, detail) => {
    results.push({ name, ok, detail })
    log(`${ok ? '✅' : '❌'} ${name}${detail ? `：${detail}` : ''}`)
  }

  try {
    const copied = copyWhitelist(target)
    log(`已复制 ${copied} 个发布文件到临时目录：${target}`)

    // 1) npm install（最多等待 180 秒）
    log('正在执行 npm install --no-audit --no-fund（最长等待 180 秒）...')
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    const installStart = Date.now()
    const install = spawnSync(npmCmd, ['install', '--no-audit', '--no-fund'], {
      cwd: target,
      timeout: 180000,
      encoding: 'utf8',
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, npm_config_audit: 'false', npm_config_fund: 'false' }
    })
    const installSecs = ((Date.now() - installStart) / 1000).toFixed(1)
    if (install.error || install.status !== 0) {
      const detail = install.error
        ? install.error.message
        : `exit ${install.status}${install.signal ? ` signal ${install.signal}` : ''}`
      const tail = `${install.stdout || ''}\n${install.stderr || ''}`.trim().split('\n').slice(-8).join('\n')
      record('npm install', false, `${detail}（${installSecs}s）${tail ? `\n${tail}` : ''}`)
      throw new Error('npm install 失败，后续冒烟测试无法继续')
    }
    record('npm install', true, `耗时 ${installSecs}s`)

    // 2) 启动服务器（临时数据目录、随机端口、mock 模式）
    const port = await getFreePort()
    const dataDir = path.join(target, 'data')
    const serverLogs = []
    child = spawn(process.execPath, ['server/index.mjs'], {
      cwd: target,
      env: {
        ...process.env,
        PORT: String(port),
        JOBFLOW_DATA_DIR: dataDir,
        NO_OPEN: '1',
        QWEN_API_KEY: '',
        DASHSCOPE_API_KEY: ''
      },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    child.stdout.on('data', (d) => serverLogs.push(String(d)))
    child.stderr.on('data', (d) => serverLogs.push(String(d)))
    let exited = false
    let exitCode = null
    child.on('exit', (code) => {
      exited = true
      exitCode = code
    })

    const deadline = Date.now() + 20000
    let healthy = false
    while (Date.now() < deadline) {
      if (exited) break
      const res = await httpGet(port, '/api/health', 1000)
      if (res && res.status === 200) {
        healthy = true
        break
      }
      await sleep(300)
    }
    if (!healthy) {
      const tail = serverLogs.join('').trim().split('\n').slice(-10).join('\n')
      record('启动服务器', false, exited ? `服务提前退出（code ${exitCode}）${tail ? `\n${tail}` : ''}` : `等待 /api/health 就绪超时${tail ? `\n${tail}` : ''}`)
      throw new Error('服务未能启动')
    }
    record('启动服务器', true, `http://127.0.0.1:${port}（JOBFLOW_DATA_DIR=${dataDir}）`)

    // 3) /api/health
    try {
      const r = await api(port, 'GET', '/api/health')
      const ok = r.status === 200 && r.json && r.json.ok === true && r.json.ai && r.json.ai.mode === 'mock'
      record('GET /api/health', Boolean(ok), `status=${r.status} mode=${r.json && r.json.ai ? r.json.ai.mode : 'n/a'}`)
    } catch (err) {
      record('GET /api/health', false, err.message)
    }

    // 4) /api/state
    try {
      const r = await api(port, 'GET', '/api/state')
      const ok = r.status === 200 && r.json && r.json.profile && Array.isArray(r.json.resumes) && r.json.settings && r.json.settings.mode === 'mock'
      record('GET /api/state', Boolean(ok), `status=${r.status}`)
    } catch (err) {
      record('GET /api/state', false, err.message)
    }

    // 5) 首页静态文件
    try {
      const r = await api(port, 'GET', '/')
      const ct = r.headers.get('content-type') || ''
      const ok = r.status === 200 && ct.includes('text/html') && /<html|<!doctype/i.test(r.text)
      record('GET /', Boolean(ok), `status=${r.status} content-type=${ct.split(';')[0]}`)
    } catch (err) {
      record('GET /', false, err.message)
    }

    // 6) POST /api/jobs（mock AI 解析）
    let jobCreated = false
    try {
      const r = await api(port, 'POST', '/api/jobs', {
        jdText: '岗位名称：前端开发工程师\n公司名称：示例科技有限公司\n岗位职责：负责 React 前端开发与组件维护\n任职要求：熟悉 JavaScript、Node.js 与 CSS，具备良好的沟通能力',
        source: 'paste'
      })
      jobCreated = r.status === 200 && r.json && r.json.job && typeof r.json.job.id === 'string'
      record('POST /api/jobs', Boolean(jobCreated), `status=${r.status}${r.json && r.json.job ? ` job=${r.json.job.id}` : ''}${r.json && r.json.error ? ` error=${r.json.error.code}` : ''}`)
    } catch (err) {
      record('POST /api/jobs', false, err.message)
    }

    // 7) GET /api/analytics
    try {
      const r = await api(port, 'GET', '/api/analytics')
      const ok = r.status === 200 && r.json && Array.isArray(r.json.funnel) && r.json.funnel.length >= 6
      record('GET /api/analytics', Boolean(ok), `status=${r.status}${r.json && r.json.error ? ` error=${r.json.error.code}` : ''}`)
    } catch (err) {
      record('GET /api/analytics', false, err.message)
    }
  } catch (err) {
    if (results.length === 0 || results[results.length - 1].ok !== false) {
      record('冒烟测试', false, err.message)
    }
  } finally {
    if (child && !child.killed) {
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
      const waitUntil = Date.now() + 3000
      while (child.exitCode === null && Date.now() < waitUntil) {
        await sleep(100)
      }
      if (child.exitCode === null) {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
    }
    try {
      fs.rmSync(tempBase, { recursive: true, force: true })
    } catch {
      log(`提示：清理临时目录失败，请手动删除：${tempBase}`)
    }
  }

  const failed = results.filter((r) => !r.ok)
  log('')
  if (failed.length > 0) {
    console.error(`❌ clean install 冒烟测试失败：${failed.length}/${results.length} 项未通过`)
    for (const f of failed) console.error(`  - ${f.name}: ${f.detail}`)
    process.exit(1)
  }
  log(`✅ clean install 冒烟测试通过（${results.length}/${results.length} 项）`)
  process.exit(0)
}

main().catch((err) => {
  console.error(`clean install 测试异常：${err && err.message ? err.message : err}`)
  process.exit(1)
})

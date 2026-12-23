#!/usr/bin/env node
// 构建 GitHub Pages 静态演示：web/** + examples/demo-data.json -> docs/
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const WEB_DIR = path.join(ROOT, 'web')
const DOCS_DIR = path.join(ROOT, 'docs')
const DEMO_DATA_SRC = path.join(ROOT, 'examples', 'demo-data.json')
const DEMO_DATA_DEST = path.join(DOCS_DIR, 'demo-data.json')
const DEMO_FLAG_FILE = path.join(DOCS_DIR, 'demo-flag.js')
const NOJEKYLL_FILE = path.join(DOCS_DIR, '.nojekyll')

function log(msg) {
  console.log(msg)
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue
    const srcPath = path.join(src, entry.name)
    const destPath = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath)
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath)
    }
  }
}

function main() {
  if (!fs.existsSync(WEB_DIR)) {
    console.error(`构建失败：未找到 web/ 目录（${WEB_DIR}）`)
    process.exit(1)
  }
  fs.mkdirSync(DOCS_DIR, { recursive: true })

  // 1) 清理 docs/ 中旧的演示构建产物，保留 *.md 与 .nojekyll（.nojekyll 会重新写入）
  let removed = 0
  for (const entry of fs.readdirSync(DOCS_DIR, { withFileTypes: true })) {
    if (entry.name.endsWith('.md')) continue
    if (entry.name === '.nojekyll') continue
    fs.rmSync(path.join(DOCS_DIR, entry.name), { recursive: true, force: true })
    removed += 1
  }
  log(`已清理 docs/ 中旧构建产物 ${removed} 项（保留 *.md）`)

  // 2) 复制 web/** -> docs/
  copyDirRecursive(WEB_DIR, DOCS_DIR)
  log('已复制 web/** 到 docs/')

  // 3) 复制示例数据（examples/demo-data.json 由示例数据 owner 提供）
  if (fs.existsSync(DEMO_DATA_SRC)) {
    fs.copyFileSync(DEMO_DATA_SRC, DEMO_DATA_DEST)
    log('已复制 examples/demo-data.json -> docs/demo-data.json')
  } else {
    log('提示：examples/demo-data.json 暂不存在，已跳过复制（待示例数据创建后重新运行 npm run build:demo）')
  }

  // 4) 写 docs/demo-flag.js
  fs.writeFileSync(DEMO_FLAG_FILE, 'window.__JOBFLOW_DEMO__ = true;\n', 'utf8')
  log('已写入 docs/demo-flag.js')

  // 5) 在 docs/index.html 的 </head> 前注入 demo-flag 脚本（已存在则不重复）
  const indexFile = path.join(DOCS_DIR, 'index.html')
  if (fs.existsSync(indexFile)) {
    let html = fs.readFileSync(indexFile, 'utf8')
    if (html.includes('demo-flag.js')) {
      log('docs/index.html 已包含 demo-flag.js 引用，无需重复注入')
    } else {
      const tag = '<script src="./demo-flag.js"></script>'
      const headClose = html.search(/<\/head>/i)
      if (headClose >= 0) {
        html = `${html.slice(0, headClose)}  ${tag}\n${html.slice(headClose)}`
      } else {
        html = `${tag}\n${html}`
      }
      fs.writeFileSync(indexFile, html, 'utf8')
      log('已在 docs/index.html 的 </head> 前注入 demo-flag.js')
    }
  } else {
    log('提示：docs/index.html 不存在（web/index.html 尚未创建），已跳过脚本注入')
  }

  // 6) 写 docs/.nojekyll
  fs.writeFileSync(NOJEKYLL_FILE, '', 'utf8')
  log('已写入 docs/.nojekyll')

  log('')
  log('演示站点构建完成：docs/ 可直接作为 GitHub Pages（Source: main / docs）发布。')
}

main()

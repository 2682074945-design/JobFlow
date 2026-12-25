#!/usr/bin/env node
// 构建 GitHub Pages 静态演示：英文默认（docs/）+ 中文原版演示（docs/zh/）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const WEB_DIR = path.join(ROOT, 'web')
const DOCS_DIR = path.join(ROOT, 'docs')
const EN_RES_DIR = path.join(ROOT, 'scripts', 'en')
const DEMO_DATA_ZH = path.join(ROOT, 'examples', 'demo-data.json')
const DEMO_DATA_EN = path.join(ROOT, 'examples', 'demo-data.en.json')
const TRANSLATOR_SRC = path.join(EN_RES_DIR, 'translator.js')
const LANG_SWITCH_SRC = path.join(EN_RES_DIR, 'lang-switch.js')
const UI_MAP_FILE = path.join(EN_RES_DIR, 'ui-map.json')
const DEMO_CSS_SRC = path.join(EN_RES_DIR, 'demo-en.css')
const NOJEKYLL_FILE = path.join(DOCS_DIR, '.nojekyll')

function log(msg) {
  console.log(msg)
}

function fail(msg) {
  console.error(`构建失败：${msg}`)
  process.exit(1)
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

function injectBeforeHeadClose(html, tags) {
  const missing = tags.filter((tag) => !html.includes(tag.match(/src="([^"]+)"/)?.[1] || tag))
  if (!missing.length) return html
  const headClose = html.search(/<\/head>/i)
  if (headClose < 0) return `${missing.join('\n')}\n${html}`
  return `${html.slice(0, headClose)}  ${missing.join('\n')}\n${html.slice(headClose)}`
}

function injectBeforeAppScript(html, tags) {
  const marker = /<script\s+type="module"\s+src="\.\/app\.js"><\/script>/i
  if (marker.test(html)) return html.replace(marker, (m) => `${tags.join('\n')}\n  ${m}`)
  const bodyClose = html.search(/<\/body>/i)
  if (bodyClose < 0) return `${html}\n${tags.join('\n')}`
  return `${html.slice(0, bodyClose)}${tags.join('\n')}\n${html.slice(bodyClose)}`
}

function writeLangSwitch(dest, target, label, aria) {
  const src = fs.readFileSync(LANG_SWITCH_SRC, 'utf8')
  const prefix = `window.__JF_LANG_TARGET__ = ${JSON.stringify(target)};\nwindow.__JF_LANG_LABEL__ = ${JSON.stringify(label)};\nwindow.__JF_LANG_ARIA__ = ${JSON.stringify(aria)};\n`
  fs.writeFileSync(dest, prefix + src, 'utf8')
}

function writeTranslator(dest) {
  const map = JSON.parse(fs.readFileSync(UI_MAP_FILE, 'utf8'))
  const payload = JSON.stringify(map).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  const runtime = fs.readFileSync(TRANSLATOR_SRC, 'utf8')
  fs.writeFileSync(dest, `window.__JF_EN__ = { map: ${payload} };\n${runtime}`, 'utf8')
}

function main() {
  if (!fs.existsSync(WEB_DIR)) fail(`未找到 web/ 目录（${WEB_DIR}）`)
  if (!fs.existsSync(DEMO_DATA_EN)) fail('未找到 examples/demo-data.en.json（英文演示数据）')
  if (!fs.existsSync(TRANSLATOR_SRC)) fail('未找到 scripts/en/translator.js')
  if (!fs.existsSync(LANG_SWITCH_SRC)) fail('未找到 scripts/en/lang-switch.js')
  if (!fs.existsSync(UI_MAP_FILE)) fail('未找到 scripts/en/ui-map.json')
  if (!fs.existsSync(DEMO_CSS_SRC)) fail('未找到 scripts/en/demo-en.css')

  fs.mkdirSync(DOCS_DIR, { recursive: true })

  // 1) 清理 docs/ 中旧的演示构建产物，保留顶层 *.md 与 .nojekyll
  let removed = 0
  for (const entry of fs.readdirSync(DOCS_DIR, { withFileTypes: true })) {
    if (entry.name.endsWith('.md')) continue
    if (entry.name === '.nojekyll') continue
    fs.rmSync(path.join(DOCS_DIR, entry.name), { recursive: true, force: true })
    removed += 1
  }
  log(`已清理 docs/ 中旧构建产物 ${removed} 项（保留 *.md）`)

  // 2) 英文默认演示：web/** -> docs/（源码保持中文单语工作台，由独立英文资源翻译演示层）
  copyDirRecursive(WEB_DIR, DOCS_DIR)
  fs.copyFileSync(DEMO_CSS_SRC, path.join(DOCS_DIR, 'demo-en.css'))
  log('已复制 web/** 到 docs/（英文演示默认入口）')

  // 3) 中文演示保留：web/** -> docs/zh/，使用原始中文示例数据与中文界面
  const zhDir = path.join(DOCS_DIR, 'zh')
  copyDirRecursive(WEB_DIR, zhDir)
  fs.copyFileSync(DEMO_DATA_ZH, path.join(zhDir, 'demo-data.json'))
  fs.writeFileSync(path.join(zhDir, 'demo-flag.js'), 'window.__JOBFLOW_DEMO__ = true;\n', 'utf8')
  writeLangSwitch(path.join(zhDir, 'lang-switch.js'), '../', 'English', 'Switch to English')
  let zhHtml = fs.readFileSync(path.join(zhDir, 'index.html'), 'utf8')
  zhHtml = injectBeforeHeadClose(zhHtml, ['<script src="./demo-flag.js"></script>'])
  zhHtml = injectBeforeAppScript(zhHtml, ['<script src="./lang-switch.js"></script>'])
  fs.writeFileSync(path.join(zhDir, 'index.html'), zhHtml, 'utf8')
  log('已生成 docs/zh/ 中文演示（保留原中文界面与示例数据）')

  // 4) 英文演示数据与翻译资源
  fs.copyFileSync(DEMO_DATA_EN, path.join(DOCS_DIR, 'demo-data.json'))
  log('已复制 examples/demo-data.en.json -> docs/demo-data.json')
  fs.writeFileSync(path.join(DOCS_DIR, 'demo-flag.js'), 'window.__JOBFLOW_DEMO__ = true;\n', 'utf8')
  writeTranslator(path.join(DOCS_DIR, 'i18n-en.js'))
  writeLangSwitch(path.join(DOCS_DIR, 'lang-switch.js'), 'zh/', 'Chinese', 'Switch to Chinese')
  let html = fs.readFileSync(path.join(DOCS_DIR, 'index.html'), 'utf8')
  // English demo HTML shell (local web/index.html remains Chinese and is copied to docs/zh/).
  html = html
    .replace('<html lang="zh-CN">', '<html lang="en">')
    .replace('<title>JobFlow · AI 求职工作台</title>', '<title>JobFlow · AI Job Search Workbench</title>')
    .replace('content="JobFlow — 本地优先、自带 API Key 的 AI 求职全流程工作台：简历、岗位、投递、模拟面试、复盘与求职分析。"', 'content="JobFlow — a local-first AI job search workbench with your own API key: resumes, jobs, applications, mock interviews, reviews, and analytics."')
    .replace('正在启动 AI 求职工作台…', 'Starting the AI job search workbench…')
    .replace('JobFlow 需要启用 JavaScript 才能运行，请在现代浏览器中打开并启用 JavaScript。', 'JobFlow needs JavaScript. Open it in a modern browser and enable JavaScript.')
  html = injectBeforeHeadClose(html, ['<script src="./demo-flag.js"></script>', '<link rel="stylesheet" href="./demo-en.css">'])
  html = injectBeforeAppScript(html, ['<script src="./i18n-en.js"></script>', '<script src="./lang-switch.js"></script>'])
  fs.writeFileSync(path.join(DOCS_DIR, 'index.html'), html, 'utf8')
  log('已注入英文演示标记、英文界面资源与语言切换链接')

  // 5) .nojekyll
  fs.writeFileSync(NOJEKYLL_FILE, '', 'utf8')
  log('已写入 docs/.nojekyll')

  log('')
  log('演示站点构建完成：docs/ 默认英文，docs/zh/ 为中文；可部署到 GitHub Pages（main / docs）。')
}

main()

#!/usr/bin/env node
// 发布前检查：密钥/本机路径/真实手机号/敏感文件/必需产物
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const EXCLUDED_DIR_NAMES = new Set(['node_modules', '.git', 'data', 'coverage', 'test-results', '.local'])
const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.pdf', '.docx', '.zip', '.gz', '.tar', '.mp3', '.mp4', '.mov', '.wasm'
])

// 构造正则时拆开字面量，避免检查脚本自身被误报
const SECRET_PATTERNS = [
  { name: 'sk- 密钥样式', re: new RegExp('(?:^|[^A-Za-z0-9_-])' + 'sk' + '-[A-Za-z0-9_-]{20,}') },
  { name: 'GitHub Token（ghp_）', re: new RegExp('gh' + 'p_[A-Za-z0-9]{20,}') },
  { name: 'GitHub Token（github_pat_）', re: new RegExp('github' + '_pat_[A-Za-z0-9_]{20,}') },
  { name: 'AWS Access Key', re: new RegExp('AK' + 'IA[0-9A-Z]{16}') },
  { name: 'Google API Key', re: new RegExp('AI' + 'za[0-9A-Za-z_-]{30,}') },
  { name: '私钥文件内容', re: new RegExp('-----BEGIN ' + '(?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----') }
]

const PHONE_RE = new RegExp('(?<![0-9A-Za-z])' + '1' + '[3-9]\\d{9}' + '(?![0-9A-Za-z])', 'g')

const PATH_PATTERNS = [
  { name: 'macOS 本机绝对路径', re: new RegExp('/' + 'Us' + 'ers/[A-Za-z0-9._-]+/') },
  { name: 'Windows 本机绝对路径', re: new RegExp('[A-Za-z]:\\\\' + 'Us' + 'ers\\\\[^\\s\\\\]+', 'i') }
]

// 白名单：明显虚构的手机号（结尾 0000，如 13800000000）与常见占位号
function isWhitelistedPhone(phone) {
  return /^1[3-9]\d{5}0000$/.test(phone) || phone === '138' + '00138000'
}

const REQUIRED_FILES = [
  'README.md',
  'docs/index.html',
  'docs/demo-data.json',
  'docs/.nojekyll',
  '.gitignore',
  'LICENSE'
]

const failures = []
const notes = []

function fail(category, message) {
  failures.push(`[${category}] ${message}`)
}

function walkFiles(dir, base = '', out = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.name === '.DS_Store') continue
    const rel = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (EXCLUDED_DIR_NAMES.has(entry.name)) continue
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

function collectCandidates() {
  const tracked = gitList(['ls-files'])
  if (tracked) {
    const untracked = gitList(['ls-files', '--others', '--exclude-standard']) || []
    const all = [...new Set([...tracked, ...untracked])]
    const files = []
    for (const rel of all) {
      const abs = path.join(ROOT, rel)
      try {
        const st = fs.statSync(abs)
        if (st.isFile()) files.push(rel.replace(/\\/g, '/'))
      } catch {
        // 文件已被删除（仅在 git 索引中），跳过
      }
    }
    return { tracked, files }
  }
  // 无 git 时按文件系统扫描（仍排除 node_modules/.git/data 等）
  return { tracked: null, files: walkFiles(ROOT) }
}

function looksBinary(rel) {
  const ext = path.extname(rel).toLowerCase()
  return BINARY_EXTS.has(ext)
}

function scanContent(rel, content) {
  for (const { name, re } of SECRET_PATTERNS) {
    const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`
    const globalRe = new RegExp(re.source, flags)
    const m = globalRe.exec(content)
    if (m) {
      fail('密钥样式', `${rel} 疑似包含 ${name}：${m[0].slice(0, 24)}...`)
    }
  }
  for (const { name, re } of PATH_PATTERNS) {
    const m = re.exec(content)
    if (m) {
      fail('本机绝对路径', `${rel} 包含${name}：${m[0].slice(0, 40)}`)
    }
  }
  PHONE_RE.lastIndex = 0
  const seenPhones = new Set()
  let pm
  while ((pm = PHONE_RE.exec(content)) !== null) {
    const phone = pm[0]
    if (isWhitelistedPhone(phone)) continue
    if (seenPhones.has(phone)) continue
    seenPhones.add(phone)
    fail('真实手机号', `${rel} 疑似包含真实手机号：${phone.slice(0, 3)}****${phone.slice(-4)}`)
  }
}

function checkTrackedForbidden(tracked) {
  if (!tracked) return
  for (const rel of tracked) {
    const normalized = rel.replace(/\\/g, '/')
    const base = path.basename(normalized)
    if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) {
      fail('敏感文件', `${normalized} 被 git 跟踪，请移除并加入 .gitignore`)
    }
    if (normalized === 'data' || normalized.startsWith('data/')) {
      fail('数据目录', `${normalized} 被 git 跟踪，本机 data/ 数据不应进入仓库`)
    }
    if (normalized.startsWith('.local/') || normalized.includes('/.local/')) {
      fail('敏感目录', `${normalized} 属于 .local/，不应进入仓库`)
    }
    if (base.endsWith('.local.json') || base.endsWith('.local.env')) {
      fail('敏感文件', `${normalized} 为本机配置文件，不应进入仓库`)
    }
  }
}

function checkFilesystemSensitive() {
  if (fs.existsSync(path.join(ROOT, '.local'))) {
    fail('敏感目录', '仓库根目录存在 .local/ 目录，请删除后再发布')
  }
  // 检查所有待发布文件路径名
  const { files } = collectCandidates()
  const inFilesystemWalk = !gitList(['ls-files'])
  for (const rel of files) {
    const base = path.basename(rel)
    if (rel.split('/').includes('.local')) {
      fail('敏感目录', `${rel} 位于 .local/ 目录内`)
    }
    if (base === '.local' || base.endsWith('.local.json') || base.endsWith('.local.env')) {
      fail('敏感文件', `${rel} 是本机配置文件，不应被发布`)
    }
    if (inFilesystemWalk && (base === '.env' || (base.startsWith('.env.') && base !== '.env.example'))) {
      fail('敏感文件', `${rel} 存在且未被忽略，请删除或加入 .gitignore`)
    }
  }
}

function checkRequiredFiles() {
  for (const rel of REQUIRED_FILES) {
    const abs = path.join(ROOT, rel)
    if (!fs.existsSync(abs)) {
      fail('必需文件', `缺少 ${rel}`)
    } else {
      try {
        const st = fs.statSync(abs)
        if (!st.isFile() || (rel !== 'docs/.nojekyll' && st.size === 0 && rel !== '.nojekyll')) {
          if (rel !== 'docs/.nojekyll' && st.size === 0) fail('必需文件', `${rel} 为空文件`)
        }
      } catch {
        fail('必需文件', `无法读取 ${rel}`)
      }
    }
  }
}

function checkGitignore() {
  const gitignore = path.join(ROOT, '.gitignore')
  if (!fs.existsSync(gitignore)) return
  const content = fs.readFileSync(gitignore, 'utf8')
  const required = ['node_modules', 'data', '.env', '.local']
  for (const item of required) {
    if (!content.includes(item)) {
      fail('.gitignore', `.gitignore 缺少对 ${item} 的忽略规则`)
    }
  }
  const ignoredDocs = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .some((l) => l === 'docs' || l === 'docs/' || l === '/docs' || l === '/docs/')
  if (ignoredDocs) {
    fail('.gitignore', '.gitignore 不应忽略 docs/（演示构建产物需要提交）')
  }
}

function checkDocsIndex() {
  const indexFile = path.join(ROOT, 'docs', 'index.html')
  if (!fs.existsSync(indexFile)) return
  const html = fs.readFileSync(indexFile, 'utf8')
  const bad = html.match(/(?:src|href)\s*=\s*["']?\/web\//i) || html.match(/["'(]\s*\/web\//)
  if (bad) {
    fail('演示页路径', `docs/index.html 含 /web/ 绝对路径引用（应使用相对路径 ./）：${bad[0].slice(0, 40)}`)
  }
  // 演示页不应加载外部 CDN 资源（普通超链接文本不算）
  const ext = html.match(/<(?:script|link|img|iframe|source)\b[^>]*(?:src|href)\s*=\s*["']https?:\/\/[^"']+/i)
  if (ext) {
    fail('演示页外链', `docs/index.html 加载了外部资源（Pages 演示需零外链）：${ext[0].slice(0, 60)}`)
  }
}

function main() {
  const { tracked, files } = collectCandidates()

  checkTrackedForbidden(tracked)
  checkFilesystemSensitive()
  checkRequiredFiles()
  checkGitignore()
  checkDocsIndex()

  let scanned = 0
  for (const rel of files) {
    if (looksBinary(rel)) continue
    const abs = path.join(ROOT, rel)
    let stat
    try {
      stat = fs.statSync(abs)
    } catch {
      continue
    }
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue
    let content
    try {
      content = fs.readFileSync(abs, 'utf8')
    } catch {
      continue
    }
    // 跳过明显二进制内容
    if (content.includes('\u0000')) continue
    scanned += 1
    scanContent(rel, content)
  }

  if (failures.length > 0) {
    console.error(`❌ release check failed：发现 ${failures.length} 个问题`)
    for (const f of failures) console.error(`  - ${f}`)
    process.exit(1)
  }
  notes.push(`已扫描 ${scanned} 个文本文件`)
  notes.push('手机号白名单：结尾为 0000 的明显虚构号码（如 13800000000）与 13800138000')
  console.log('✅ release check passed')
  for (const n of notes) console.log(`  · ${n}`)
}

main()

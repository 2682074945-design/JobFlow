// 单元测试：数据模型、存储、HTTP 工具、解析器、mock AI、AI 客户端（注入 fetch，不访问网络）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'

import {
  SCHEMA_VERSION,
  STAGES,
  STAGE_LABELS,
  createId,
  nowIso,
  emptyProfile,
  emptyData,
  normalizeProfile,
  validateImportData
} from '../../packages/shared/model.mjs'
import { createStore, StoreValidationError } from '../../server/store.mjs'
import { createRouter, routeMatch, HttpError, sendJson, sendError, readJson } from '../../server/http-utils.mjs'
import { extractResumeText } from '../../server/parsers.mjs'
import { createAI, AIError, parseJsonLoose } from '../../packages/ai/client.mjs'
import { AIError as ServerAIError } from '../../server/ai.mjs'
import { mockRespond, handlers } from '../../packages/ai/mock/index.mjs'
import { checkFactConstraints, cloneContent } from '../../packages/resume/rules.mjs'

function tmpDir(prefix = 'jobflow-unit-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function rmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // ignore
  }
}

// ---------- 最小 DOCX（stored zip）构造 ----------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function buildZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const dataBuf = Buffer.from(data, 'utf8')
    const crc = crc32(dataBuf)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(dataBuf.length, 18)
    local.writeUInt32LE(dataBuf.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, nameBuf, dataBuf)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(dataBuf.length, 20)
    central.writeUInt32LE(dataBuf.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuf)

    offset += local.length + nameBuf.length + dataBuf.length
  }
  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

function buildDocx(paragraphs) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const body = paragraphs
    .map((p) => `<w:p><w:r><w:t>${esc(p)}</w:t></w:r></w:p>`)
    .join('')
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '</Types>'
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '</Relationships>'
  const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + `<w:body>${body}</w:body></w:document>`
  return buildZip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: document }
  ])
}

// ---------- 最小 PDF 构造 ----------
function buildPdf(text) {
  const escText = text.replace(/[()\\]/g, '\\$&')
  const stream = `BT /F1 12 Tf 72 720 Td (${escText}) Tj ET`
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let out = '%PDF-1.4\n'
  const offsets = [0]
  objs.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(out))
    out += `${i + 1} 0 obj\n${obj}\nendobj\n`
  })
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objs.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

const SAMPLE_RESUME_TEXT = [
  '张三',
  '求职意向：前端开发工程师',
  '电话：13800000000 邮箱：zhangsan@example.com 现居：杭州',
  '',
  '教育背景',
  '示例大学 计算机科学与技术 本科 2019.09-2023.06',
  '主修课程：数据结构、操作系统',
  '',
  '工作经历',
  '示例科技有限公司 | 前端开发实习生 | 2022.06-2022.09',
  '- 负责公司官网页面开发与性能优化',
  '- 参与组件库维护，编写单元测试',
  '',
  '项目经历',
  'JobFlow 求职工作台 | 全栈开发 | 2022.03-2022.08',
  '- 使用 React 与 Node.js 实现简历与岗位管理',
  '- 编写自动化测试脚本保障质量',
  '',
  '专业技能',
  'React、Vue、JavaScript、Node.js、CSS'
].join('\n')

test('model: 常量与 ID、时间、空结构', () => {
  assert.equal(SCHEMA_VERSION, 2)
  assert.deepEqual(STAGES, ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer', 'rejected'])
  for (const s of STAGES) assert.ok(typeof STAGE_LABELS[s] === 'string' && STAGE_LABELS[s].length > 0)
  const id = createId('res')
  assert.match(id, /^res_[a-z0-9]+$/)
  const set = new Set(Array.from({ length: 200 }, () => createId('item')))
  assert.equal(set.size, 200)
  assert.ok(!Number.isNaN(Date.parse(nowIso())))
  const p = emptyProfile()
  assert.deepEqual(Object.keys(p.basic).sort(), ['email', 'location', 'name', 'phone', 'photo', 'summary', 'title'])
  assert.equal(p.basic.photo, '')
  assert.deepEqual(p.layout, { fontSize: 9.5, lineHeight: 1.35, marginMm: 10 })
  assert.deepEqual(p.skills, [])
  assert.deepEqual(p.items, [])
  const d = emptyData()
  assert.equal(d.schemaVersion, 2)
  for (const k of ['resumes', 'jobs', 'applications', 'interviews', 'reviews']) assert.deepEqual(d[k], [])
})

test('model: normalizeProfile 规范化与容错', () => {
  const p = normalizeProfile({
    basic: { name: '  张三  ', title: '前端', email: 'a@b.com', extra: 'x' },
    skills: [' React ', 'React', '', 'Vue', 123],
    items: [
      { type: 'education', title: ' 计算机 ', org: '示例大学', bullets: ['a', ' a ', 'b'], tags: ['x'], id: 'item_keep' },
      { type: 'unknown', title: 'x' }
    ]
  })
  assert.equal(p.basic.name, '张三')
  assert.equal(p.basic.phone, '')
  assert.equal('extra' in p.basic, false)
  assert.deepEqual(p.skills, ['React', 'Vue'])
  assert.equal(p.items.length, 2)
  assert.equal(p.items[0].id, 'item_keep')
  assert.deepEqual(p.items[0].bullets, ['a', 'b'])
  assert.equal(p.items[1].type, 'experience')
  assert.ok(p.items[1].id && p.items[1].id !== 'item_keep')
})

test('model: validateImportData 合法与非法数据中文报错', () => {
  assert.deepEqual(validateImportData(emptyData()), { ok: true, errors: [] })
  assert.equal(validateImportData(null).ok, false)
  const cases = [
    [{ ...emptyData(), schemaVersion: 1 }, /schemaVersion/],
    [{ ...emptyData(), profile: 'bad' }, /profile/],
    [{ ...emptyData(), resumes: 'bad' }, /resumes/],
    [{ ...emptyData(), jobs: [null] }, /jobs\[0\]/],
    [{ ...emptyData(), applications: [{ id: 123 }] }, /applications\[0\]\.id/],
    [{ ...emptyData(), profile: { basic: { name: 1 }, skills: ['a'] } }, /basic\.name/],
    [{ ...emptyData(), profile: { basic: {}, skills: 'x', items: [] } }, /skills/],
    [{ ...emptyData(), profile: { basic: {}, skills: [], items: [{ type: 'bad' }] } }, /type/],
    [{ ...emptyData(), resumes: [{ kind: 'bad' }] }, /kind/]
  ]
  for (const [data, re] of cases) {
    const r = validateImportData(data)
    assert.equal(r.ok, false)
    assert.ok(r.errors.some((e) => re.test(e)), `期望包含 ${re}，实际：${JSON.stringify(r.errors)}`)
    assert.ok(r.errors.every((e) => /[\u4e00-\u9fa5]/.test(e)))
  }
  const { schemaVersion, ...withoutVersion } = emptyData()
  assert.equal(validateImportData(withoutVersion).ok, true)
})

test('store: 初始化、读写、原子写入与 settings 权限 0600', () => {
  const dir = tmpDir()
  try {
    const store = createStore({ dataDir: dir, env: {} })
    store.init()
    for (const name of ['profile', 'resumes', 'jobs', 'applications', 'interviews', 'reviews', 'settings']) {
      assert.ok(fs.existsSync(path.join(dir, `${name}.json`)), `缺少 ${name}.json`)
    }
    assert.deepEqual(store.getSection('profile'), emptyProfile())
    assert.deepEqual(store.getSection('resumes'), [])
    const saved = store.setSection('profile', { basic: { name: '李四' }, skills: [' JS '], items: [] })
    assert.equal(saved.basic.name, '李四')
    assert.deepEqual(saved.skills, ['JS'])
    assert.equal(store.getSection('profile').basic.name, '李四')

    store.setSection('jobs', [{ id: 'job_1', title: '前端' }])
    assert.equal(store.getSection('jobs').length, 1)
    assert.throws(() => store.setSection('jobs', {}), /必须为数组/)
    assert.throws(() => store.getSection('unknown'), /未知/)

    const settings = store.getSettings()
    assert.equal(settings.provider, 'qwen')
    assert.equal(settings.apiKey, '')
    assert.ok(settings.baseUrl.startsWith('https://'))
    const updated = store.saveSettings({ apiKey: 'sk-local-fake-key', textModel: 'qwen-max', audioModel: 'qwen-audio' })
    assert.equal(updated.apiKey, 'sk-local-fake-key')
    assert.equal(updated.textModel, 'qwen-max')
    assert.equal(updated.audioModel, 'qwen-audio')
    if (process.platform !== 'win32') {
      const mode = fs.statSync(path.join(dir, 'settings.json')).mode & 0o777
      assert.equal(mode, 0o600)
    }
    // 空串与掩码不会覆盖已有 key
    store.saveSettings({ apiKey: '' })
    assert.equal(store.getSettings().apiKey, 'sk-local-fake-key')
    store.saveSettings({ apiKey: 'sk-***key' })
    assert.equal(store.getSettings().apiKey, 'sk-local-fake-key')
    // clearKey 清空
    store.saveSettings({ clearKey: true })
    assert.equal(store.getSettings().apiKey, '')
  } finally {
    rmDir(dir)
  }
})

test('store: 环境变量提供默认值，磁盘设置优先', () => {
  const dir = tmpDir()
  try {
    const env = { QWEN_API_KEY: 'env-key-value', QWEN_BASE_URL: 'https://env.example.com/v1', QWEN_TEXT_MODEL: 'env-model' }
    const store = createStore({ dataDir: dir, env })
    store.init()
    // 磁盘初始化的是默认值，环境变量作为默认值生效
    let s = store.getSettings()
    assert.equal(s.apiKey, 'env-key-value')
    assert.equal(s.baseUrl, 'https://env.example.com/v1')
    assert.equal(s.textModel, 'env-model')
    // 磁盘显式保存后优先于环境变量
    store.saveSettings({ apiKey: 'disk-key-value', baseUrl: 'https://disk.example.com/v1', textModel: 'disk-model' })
    s = store.getSettings()
    assert.equal(s.apiKey, 'disk-key-value')
    assert.equal(s.baseUrl, 'https://disk.example.com/v1')
    assert.equal(s.textModel, 'disk-model')
    // DASHSCOPE_API_KEY 也可作为环境默认
    const dir2 = tmpDir()
    try {
      const s2 = createStore({ dataDir: dir2, env: { DASHSCOPE_API_KEY: 'dash-env' } })
      s2.init()
      assert.equal(s2.getSettings().apiKey, 'dash-env')
    } finally {
      rmDir(dir2)
    }
  } finally {
    rmDir(dir)
  }
})

test('store: 导出不含密钥，导入前备份并整体替换，非法导入不改数据', () => {
  const dir = tmpDir()
  try {
    const store = createStore({ dataDir: dir, env: {} })
    store.init()
    store.saveSettings({ apiKey: 'sk-local-fake-key' })
    store.setSection('profile', { basic: { name: '原用户' }, skills: ['A'], items: [] })
    store.setSection('resumes', [{ id: 'res_old', name: '旧简历', kind: 'master', content: emptyProfile(), changes: [], note: '', createdAt: nowIso(), updatedAt: nowIso() }])
    store.setSection('jobs', [{ id: 'job_old', title: '旧岗位' }])

    const exported = store.exportAll()
    assert.equal(exported.schemaVersion, 2)
    assert.equal(exported.profile.basic.name, '原用户')
    assert.equal(exported.resumes.length, 1)
    const exportedText = JSON.stringify(exported)
    assert.equal(exportedText.includes('sk-local-fake-key'), false)
    assert.equal(exportedText.includes('apiKey'), false)
    assert.equal('settings' in exported, false)

    // 非法导入：抛 StoreValidationError 且数据/备份不变
    const backupsBefore = fs.readdirSync(path.join(dir, 'backups')).length
    assert.throws(
      () => store.importAll({ ...exported, schemaVersion: 1 }),
      (err) => err instanceof StoreValidationError && err.status === 400 && /schemaVersion/.test(err.message)
    )
    assert.equal(fs.readdirSync(path.join(dir, 'backups')).length, backupsBefore)
    assert.equal(store.getSection('profile').basic.name, '原用户')

    const incoming = {
      schemaVersion: 2,
      profile: { basic: { name: '新用户', title: '后端' }, skills: ['Node.js'], items: [] },
      resumes: [{ id: 'res_new', name: '新简历', kind: 'master', content: emptyProfile(), changes: [], note: '', createdAt: nowIso(), updatedAt: nowIso() }],
      jobs: [],
      applications: [{ id: 'app_1', jobId: 'job_x', stage: 'todo' }],
      interviews: [],
      reviews: []
    }
    const result = store.importAll(incoming)
    assert.match(result.backup, /\.json$/)
    assert.deepEqual(result.counts, { resumes: 1, jobs: 0, applications: 1, interviews: 0, reviews: 0 })
    const backupPath = path.join(dir, 'backups', result.backup)
    assert.ok(fs.existsSync(backupPath))
    const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'))
    assert.equal(backup.profile.basic.name, '原用户')
    assert.equal(backup.resumes[0].id, 'res_old')
    assert.equal(backup.settings.apiKey, 'sk-local-fake-key')

    assert.equal(store.getSection('profile').basic.name, '新用户')
    assert.equal(store.getSection('resumes')[0].id, 'res_new')
    assert.equal(store.getSection('applications').length, 1)
    assert.deepEqual(store.getSection('jobs'), [])

    // 导出/导入往返一致
    const roundtrip = store.importAll(store.exportAll())
    assert.ok(roundtrip.backup)
    const exportedAgain = store.exportAll()
    assert.deepEqual(exportedAgain.profile, normalizeProfile(incoming.profile))
    assert.deepEqual(exportedAgain.resumes, incoming.resumes)
    assert.deepEqual(exportedAgain.applications, incoming.applications)
  } finally {
    rmDir(dir)
  }
})

test('store: 读取旧岗位时不写盘，缺省、非布尔或失效的默认开关均关闭', () => {
  const dir = tmpDir()
  try {
    const store = createStore({ dataDir: dir, env: {} }).init()
    store.setSection('resumes', [{ id: 'r1', jobId: 'j1' }, { id: 'r2', jobId: 'j2' }])
    const file = path.join(dir, 'jobs.json')
    const raw = JSON.stringify([
      { id: 'j1', tailoredResumeId: 'r1' },
      { id: 'j2', tailoredResumeId: 'r2', useTailoredResume: 'true' },
      { id: 'j3', tailoredResumeId: 'r1', useTailoredResume: true },
      { id: 'j4', tailoredResumeId: 'missing', useTailoredResume: true }
    ])
    fs.writeFileSync(file, raw)
    assert.deepEqual(store.exportAll().jobs.map((job) => job.useTailoredResume), [false, false, false, false])
    assert.equal(fs.readFileSync(file, 'utf8'), raw)
  } finally {
    rmDir(dir)
  }
})

test('http-utils: routeMatch 参数解析', () => {
  assert.deepEqual(routeMatch('/api/resumes/:id', '/api/resumes/res_123'), { id: 'res_123' })
  assert.deepEqual(routeMatch('/api/health', '/api/health'), {})
  assert.equal(routeMatch('/api/resumes/:id', '/api/resumes'), null)
  assert.equal(routeMatch('/api/resumes/:id', '/api/jobs/res_1'), null)
  assert.deepEqual(routeMatch('/api/jobs/:id/files/:name', '/api/jobs/j%201/files/a%20b.txt'), { id: 'j 1', name: 'a b.txt' })
  assert.equal(routeMatch('/api/resumes/:id', '/api/resumes/%E0%A4%A'), null)
})

test('http-utils: router dispatch、请求体解析、413、未知过滤与错误不泄露堆栈', async () => {
  const router = createRouter()
  router.add('GET', '/api/echo/:id', async (req, res) => {
    sendJson(res, 200, { id: req.params.id, query: req.query })
  })
  router.add('GET', '/api/params/:id/:sub', async (req, res, params) => {
    sendJson(res, 200, { fromParams: params, fromReq: req.params, same: params.id === req.params.id })
  })
  router.add('POST', '/api/echo', async (req, res) => {
    sendJson(res, 200, { received: req.body, same: await readJson(req) })
  })
  router.add('POST', '/api/small', async (req, res) => {
    const parsed = await readJson(req, 10)
    sendJson(res, 200, parsed)
  })
  router.add('GET', '/api/http-error', async () => {
    throw new HttpError(422, 'CUSTOM_CODE', '自定义中文错误')
  })
  router.add('GET', '/api/crash', async () => {
    throw new Error('内部数据库密码不应泄露')
  })
  router.add('GET', '/api/return', async () => ({ auto: true }))
  router.add('GET', '/api/ai-error', async () => {
    throw new AIError('AI_BAD_JSON', 'AI 返回内容不是合法 JSON', 502)
  })

  const server = http.createServer(async (req, res) => {
    const matched = await router.dispatch(req, res, {})
    if (!matched) sendError(res, 404, 'NOT_FOUND', '未找到')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`
  try {
    let r = await fetch(`${base}/api/echo/res_1?x=1&y=2`)
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { id: 'res_1', query: { x: '1', y: '2' } })

    r = await fetch(`${base}/api/params/res_9/detail`)
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), {
      fromParams: { id: 'res_9', sub: 'detail' },
      fromReq: { id: 'res_9', sub: 'detail' },
      same: true
    })

    r = await fetch(`${base}/api/echo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hello: '世界' }) })
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { received: { hello: '世界' }, same: { hello: '世界' } })

    r = await fetch(`${base}/api/echo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json' })
    assert.equal(r.status, 400)
    let j = await r.json()
    assert.equal(j.error.code, 'INVALID_JSON')
    assert.ok(/[\u4e00-\u9fa5]/.test(j.error.message))

    r = await fetch(`${base}/api/small`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a: '01234567890123456789' }) })
    assert.equal(r.status, 413)
    j = await r.json()
    assert.equal(j.error.code, 'PAYLOAD_TOO_LARGE')

    r = await fetch(`${base}/api/http-error`)
    assert.equal(r.status, 422)
    j = await r.json()
    assert.deepEqual(j, { error: { code: 'CUSTOM_CODE', message: '自定义中文错误' } })

    r = await fetch(`${base}/api/crash`)
    assert.equal(r.status, 500)
    j = await r.json()
    assert.equal(j.error.code, 'INTERNAL_ERROR')
    assert.equal(JSON.stringify(j).includes('数据库密码'), false)
    assert.equal(JSON.stringify(j).includes('at '), false)

    r = await fetch(`${base}/api/return`)
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { auto: true })

    r = await fetch(`${base}/api/ai-error`)
    assert.equal(r.status, 502)
    j = await r.json()
    assert.equal(j.error.code, 'AI_BAD_JSON')

    r = await fetch(`${base}/api/nope`)
    assert.equal(r.status, 404)
    assert.equal((await r.json()).error.code, 'NOT_FOUND')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('parsers: txt/md/json 直接文本与 base64', async () => {
  const direct = await extractResumeText({ filename: '简历.txt', text: '  张三\r\n前端开发  \r\n\r\n\r\n技能：React  ' })
  assert.equal(direct.filename, '简历.txt')
  assert.equal(direct.text, '张三\n前端开发\n\n技能：React')
  assert.equal(direct.chars, direct.text.length)

  const md = '# 李四\n\n## 教育背景\n\n示例大学 软件工程'
  const mdResult = await extractResumeText({ filename: 'resume.md', base64: Buffer.from(md, 'utf8').toString('base64') })
  assert.equal(mdResult.filename, 'resume.md')
  assert.ok(mdResult.text.includes('示例大学'))
  assert.equal(mdResult.chars, mdResult.text.length)

  const jsonText = JSON.stringify({ basic: { name: '王五' } })
  const jsonResult = await extractResumeText({ filename: 'resume.json', base64: Buffer.from(jsonText).toString('base64') })
  assert.equal(jsonResult.text, jsonText)

  const dataUrl = `data:text/plain;base64,${Buffer.from('data url 文本').toString('base64')}`
  const dataUrlResult = await extractResumeText({ filename: 'a.txt', base64: dataUrl })
  assert.equal(dataUrlResult.text, 'data url 文本')

  // 仅粘贴文本、无文件名
  const pasted = await extractResumeText({ text: '粘贴的简历' })
  assert.ok(pasted.filename)
  assert.equal(pasted.text, '粘贴的简历')
})

test('parsers: docx（mammoth）与 pdf（pdfjs legacy）解析', async () => {
  const docxBuf = buildDocx(['张三 前端开发工程师', '教育背景', '示例大学 计算机科学与技术 本科'])
  const docxResult = await extractResumeText({ filename: 'resume.docx', base64: docxBuf.toString('base64') })
  assert.ok(docxResult.text.includes('张三'))
  assert.ok(docxResult.text.includes('示例大学'))

  const pdfBuf = buildPdf('Hello JobFlow PDF Resume')
  const pdfResult = await extractResumeText({ filename: 'resume.pdf', base64: pdfBuf.toString('base64') })
  assert.ok(pdfResult.text.includes('Hello JobFlow PDF Resume'), `PDF 提取结果：${pdfResult.text}`)
})

test('parsers: 非法/空文件返回中文错误', async () => {
  await assert.rejects(
    extractResumeText({}),
    (err) => err instanceof HttpError && err.status === 400 && err.code === 'EMPTY_CONTENT' && /[\u4e00-\u9fa5]/.test(err.message)
  )
  await assert.rejects(
    extractResumeText({ filename: 'resume.exe', base64: 'AAAA' }),
    (err) => err.status === 400 && err.code === 'UNSUPPORTED_FILE'
  )
  await assert.rejects(
    extractResumeText({ filename: 'resume.txt', base64: 'not base64 !!' }),
    (err) => err.status === 400 && err.code === 'INVALID_FILE'
  )
  await assert.rejects(
    extractResumeText({ filename: 'resume.txt', base64: Buffer.from('   \n\t ').toString('base64') }),
    (err) => err.status === 422 && err.code === 'EMPTY_RESUME'
  )
  await assert.rejects(
    extractResumeText({ filename: 'resume.pdf', base64: Buffer.from('这不是一个 PDF 文件').toString('base64') }),
    (err) => err.status === 422 && err.code === 'PARSE_FAILED'
  )
  await assert.rejects(
    extractResumeText({ filename: 'resume.docx', base64: Buffer.from('这不是一个 docx 文件').toString('base64') }),
    (err) => err.status === 422 && err.code === 'PARSE_FAILED'
  )
  await assert.rejects(
    extractResumeText({ filename: 'resume.txt', text: 123 }),
    (err) => err.status === 400
  )
})

test('mock resume.structure: 启发式提取、默认值与确定性', () => {
  assert.equal(typeof handlers['resume.structure'], 'function')
  const r1 = mockRespond('resume.structure', { text: SAMPLE_RESUME_TEXT })
  const r2 = mockRespond('resume.structure', { text: SAMPLE_RESUME_TEXT })
  assert.deepEqual(r1, r2)
  const p = r1.profile
  assert.equal(p.basic.name, '张三')
  assert.equal(p.basic.title, '前端开发工程师')
  assert.equal(p.basic.email, 'zhangsan@example.com')
  assert.equal(p.basic.phone, '13800000000')
  assert.equal(p.basic.location, '杭州')
  assert.ok(p.skills.includes('React'))
  assert.ok(p.skills.includes('Node.js'))
  const types = p.items.map((it) => it.type)
  assert.ok(types.includes('education'))
  assert.ok(types.includes('experience'))
  assert.ok(types.includes('project'))
  const edu = p.items.find((it) => it.type === 'education')
  assert.equal(edu.org, '示例大学')
  assert.equal(edu.role, '本科')
  assert.equal(edu.start, '2019.09')
  assert.equal(edu.end, '2023.06')
  assert.ok(edu.bullets.length > 0)
  const exp = p.items.find((it) => it.type === 'experience')
  assert.equal(exp.org, '示例科技有限公司')
  assert.equal(exp.start, '2022.06')
  assert.equal(exp.bullets.length, 2)
  const proj = p.items.find((it) => it.type === 'project')
  assert.equal(proj.title, 'JobFlow求职工作台')
  assert.ok(proj.bullets.length >= 2)
  for (const item of p.items) assert.ok(item.id && item.id.startsWith('item_'))

  // 缺失字段给默认值
  const empty = mockRespond('resume.structure', { text: '只有一句话的简述' })
  assert.ok(empty.profile.basic && typeof empty.profile.basic.name === 'string')
  assert.ok(Array.isArray(empty.profile.skills))
  assert.ok(Array.isArray(empty.profile.items))
  const none = mockRespond('resume.structure', { text: '' })
  assert.deepEqual(none.profile, emptyProfile())
})

test('mock resume.optimize: 两种模式、不编造事实、changes 非空且确定性', () => {
  const profile = mockRespond('resume.structure', { text: SAMPLE_RESUME_TEXT }).profile
  const job = {
    id: 'job_1',
    title: '高级前端开发工程师',
    company: '示例网络科技',
    jdText: '需要熟悉 React、TypeScript、Node.js，负责性能优化',
    parsed: { skills: ['React', 'TypeScript', 'Node.js'], keywords: ['性能优化'], requirements: [], responsibilities: [] }
  }
  for (const mode of ['conservative', 'aggressive']) {
    const r1 = mockRespond('resume.optimize', { profile, mode, job })
    const r2 = mockRespond('resume.optimize', { profile, mode, job })
    assert.deepEqual(r1, r2)
    assert.ok(r1.name && r1.name.length > 0)
    assert.ok(r1.content && r1.content.basic && Array.isArray(r1.content.skills) && Array.isArray(r1.content.items))
    assert.ok(Array.isArray(r1.changes) && r1.changes.length > 0, `${mode} 应产生 changes`)
    for (const c of r1.changes) {
      assert.equal(typeof c.section, 'string')
      assert.equal(typeof c.before, 'string')
      assert.equal(typeof c.after, 'string')
      assert.ok(c.reason && /[\u4e00-\u9fa5]/.test(c.reason))
    }
    const facts = checkFactConstraints(profile, r1.content)
    assert.equal(facts.ok, true, `不应编造事实：${JSON.stringify(facts.violations)}`)
    assert.equal(r1.content.basic.name, profile.basic.name)
    assert.equal(r1.content.items.length, profile.items.length)
    assert.ok(r1.content.basic.summary.length > 0)
  }
  const conservative = mockRespond('resume.optimize', { profile, mode: 'conservative', job })
  const aggressive = mockRespond('resume.optimize', { profile, mode: 'aggressive', job })
  assert.notDeepEqual(conservative.content, aggressive.content)
  assert.notEqual(conservative.name, aggressive.name)
  // aggressive 会更强调并提示量化成果，但不新增事实
  const aggressiveText = JSON.stringify(aggressive.content)
  assert.ok(/建议补充|主导推进|深度参与|熟练掌握/.test(aggressiveText))
  // 缺少个人简介的情况也能生成并提示
  const noSummary = cloneContent(profile)
  noSummary.basic.summary = ''
  const optNoSummary = mockRespond('resume.optimize', { profile: noSummary, mode: 'conservative' })
  assert.ok(optNoSummary.content.basic.summary.length > 0)
  assert.ok(optNoSummary.changes.length > 0)
  assert.equal(checkFactConstraints(noSummary, optNoSummary.content).ok, true)
})

test('mock resume.tailor: 结合岗位调整摘要/技能/要点，缺失关键词仅标记建议', () => {
  const profile = mockRespond('resume.structure', { text: SAMPLE_RESUME_TEXT }).profile
  const job = {
    id: 'job_2',
    title: '前端开发工程师',
    company: '示例网络科技',
    jdText: '负责 React 与 TypeScript 开发，熟悉 Node.js、性能优化',
    parsed: {
      skills: ['React', 'TypeScript', 'Node.js', '性能优化'],
      keywords: ['组件化', '前端工程化'],
      requirements: [],
      responsibilities: []
    }
  }
  const r1 = mockRespond('resume.tailor', { profile, job, mode: 'conservative' })
  const r2 = mockRespond('resume.tailor', { profile, job, mode: 'conservative' })
  assert.deepEqual(r1, r2)
  assert.ok(r1.name.includes('前端开发工程师'))
  assert.ok(r1.name.includes('示例网络科技'))
  const summary = r1.content.basic.summary
  assert.ok(summary.includes('求职目标'))
  assert.ok(summary.includes('前端开发工程师'))
  assert.ok(summary.includes('[建议补充：'))
  assert.ok(r1.changes.length > 0)
  assert.ok(r1.changes.every((c) => c.reason && c.reason.length > 0))
  const matchedIdx = r1.content.skills.findIndex((s) => /React/i.test(s))
  assert.ok(matchedIdx >= 0)
  const facts = checkFactConstraints(profile, r1.content)
  assert.equal(facts.ok, true, JSON.stringify(facts.violations))
  assert.equal(checkFactConstraints(profile, r1.content).ok, true)
  assert.equal(r1.content.items.length, profile.items.length)

  const aggressive = mockRespond('resume.tailor', { profile, job, mode: 'aggressive' })
  assert.notDeepEqual(aggressive.content, r1.content)
  assert.equal(checkFactConstraints(profile, aggressive.content).ok, true)
})

test('mock index: 合并 resume/jobs/interview handlers 且未知任务抛错', () => {
  assert.equal(typeof handlers['resume.structure'], 'function')
  assert.equal(typeof handlers['resume.optimize'], 'function')
  assert.throws(
    () => mockRespond('not.exist.task', {}),
    (err) => err.name === 'AIError' && err.code === 'AI_TASK_UNSUPPORTED'
  )
})

test('AI client: mock 模式 getStatus 与 chat（无网络）', async () => {
  const dir = tmpDir()
  try {
    const store = createStore({ dataDir: dir, env: {} })
    store.init()
    const ai = createAI({ store, env: {}, fetchImpl: () => { throw new Error('mock 模式不应发起网络请求') } })
    const status = ai.getStatus()
    assert.equal(status.mode, 'mock')
    assert.equal(status.hasKey, false)
    assert.equal('apiKey' in status, false)
    assert.deepEqual(status.caps, { text: true, vision: false, audio: false })
    assert.equal(status.provider, 'qwen')
    const result = await ai.chat({ task: 'resume.structure', payload: { text: SAMPLE_RESUME_TEXT } })
    assert.equal(result.profile.basic.name, '张三')
    const testResult = await ai.testConnection()
    assert.equal(testResult.ok, true)
    assert.equal(testResult.text.ok, true)
    assert.ok(testResult.text.message.includes('模拟模式'))
    assert.equal(testResult.vision.ok, false)
    assert.equal(testResult.audio.ok, false)
  } finally {
    rmDir(dir)
  }
})

test('AI client: 与 server/ai.mjs 导出同一个 AIError 类', () => {
  assert.equal(AIError, ServerAIError)
  const err = new AIError('X_CODE', '中文消息', 500)
  assert.ok(err instanceof Error)
  assert.equal(err.name, 'AIError')
  assert.equal(err.code, 'X_CODE')
  assert.equal(err.status, 500)
})

test('AI client: parseJsonLoose 容忍围栏与杂文字', () => {
  assert.deepEqual(parseJsonLoose('```json\n{"a":1}\n```'), { a: 1 })
  assert.deepEqual(parseJsonLoose('模型返回：\n{"b":{"c":[1,2]}}\n希望有帮助'), { b: { c: [1, 2] } })
  assert.deepEqual(parseJsonLoose('结果 [1,2,3] 完毕'), [1, 2, 3])
  assert.throws(() => parseJsonLoose('完全不是 JSON'), (e) => e instanceof AIError && e.code === 'AI_BAD_JSON')
  assert.throws(() => parseJsonLoose(''), (e) => e.code === 'AI_BAD_JSON')
})

test('AI client: live 请求格式、JSON 解析与密钥不泄露', async () => {
  const dir = tmpDir()
  const savedConsole = { log: console.log, error: console.error, warn: console.warn }
  const logs = []
  console.log = (...a) => logs.push(a.join(' '))
  console.error = (...a) => logs.push(a.join(' '))
  console.warn = (...a) => logs.push(a.join(' '))
  try {
    const store = createStore({ dataDir: dir, env: {} })
    store.init()
    store.saveSettings({ apiKey: 'sk-local-fake-key', baseUrl: 'https://ai.example.com/v1', textModel: 'qwen-plus' })
    let captured = null
    const fakeOk = async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) }
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: '好的，结果如下：\n```json\n{"profile":{"basic":{"name":"张三"},"skills":["React"],"items":[]}}\n```\n完成' } }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    const ai = createAI({ store, env: {}, fetchImpl: fakeOk })
    const status = ai.getStatus()
    assert.equal(status.mode, 'live')
    assert.equal(status.hasKey, true)
    assert.equal('apiKey' in status, false)
    assert.ok(status.apiKeyMask.includes('***'))
    assert.equal(JSON.stringify(status).includes('sk-local-fake-key'), false)
    assert.deepEqual(status.caps, { text: true, vision: true, audio: false })

    const result = await ai.chat({ task: 'resume.structure', payload: { text: 'x' }, system: '系统提示', user: '用户提示' })
    assert.equal(result.profile.basic.name, '张三')
    assert.equal(captured.url, 'https://ai.example.com/v1/chat/completions')
    assert.equal(captured.options.method, 'POST')
    assert.equal(captured.options.headers.Authorization, 'Bearer sk-local-fake-key')
    assert.equal(captured.body.model, 'qwen-plus')
    assert.deepEqual(captured.body.response_format, { type: 'json_object' })
    assert.equal(captured.body.messages.length, 2)
    assert.equal(captured.body.messages[0].role, 'system')
    assert.equal(captured.body.messages[0].content, '系统提示')
    assert.equal(captured.body.messages[1].role, 'user')
    assert.equal(captured.body.messages[1].content, '用户提示')
    assert.equal(logs.join('\n').includes('sk-local-fake-key'), false)

    // json:false 返回 { text }
    const aiText = createAI({
      store,
      env: {},
      fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: '纯文本' } }] }), { status: 200 })
    })
    assert.deepEqual(await aiText.chat({ task: 'x', payload: {}, system: 's', user: 'u', json: false }), { text: '纯文本' })
  } finally {
    console.log = savedConsole.log
    console.error = savedConsole.error
    console.warn = savedConsole.warn
    rmDir(dir)
  }
})

test('AI client: HTTP 错误/坏 JSON/超时/网络错误 均抛 AIError 且不泄露 Key', async () => {
  const dir = tmpDir()
  try {
    const store = createStore({ dataDir: dir, env: {} })
    store.init()
    const key = 'sk-local-fake-key'
    store.saveSettings({ apiKey: key, baseUrl: 'https://ai.example.com/v1' })

    // HTTP 错误
    const aiHttp = createAI({
      store,
      env: {},
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: `Invalid API key ${key}` } }), { status: 401 })
    })
    await assert.rejects(
      aiHttp.chat({ task: 'resume.structure', payload: { text: 'x' }, system: 's', user: 'u' }),
      (err) => {
        assert.ok(err instanceof AIError)
        assert.equal(err.code, 'AI_HTTP_ERROR')
        assert.equal(err.status, 401)
        assert.ok(err.message.includes('HTTP 401'))
        assert.equal(err.message.includes(key), false, '错误消息不应包含 Key 明文')
        assert.ok(err.message.includes('***'))
        return true
      }
    )

    // 坏 JSON
    const aiBad = createAI({
      store,
      env: {},
      fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: '这不是 JSON 内容' } }] }), { status: 200 })
    })
    await assert.rejects(
      aiBad.chat({ task: 'resume.structure', payload: { text: 'x' }, system: 's', user: 'u' }),
      (err) => err instanceof AIError && err.code === 'AI_BAD_JSON' && err.status === 502
    )

    // 响应缺少正文
    const aiEmpty = createAI({
      store,
      env: {},
      fetchImpl: async () => new Response(JSON.stringify({ choices: [] }), { status: 200 })
    })
    await assert.rejects(
      aiEmpty.chat({ task: 'resume.structure', payload: { text: 'x' }, system: 's', user: 'u' }),
      (err) => err instanceof AIError && err.code === 'AI_BAD_RESPONSE'
    )

    // 超时（fake fetch 响应 abort 信号）
    const aiTimeout = createAI({
      store,
      env: {},
      fetchImpl: (url, options) => new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          const e = new Error('aborted')
          e.name = 'AbortError'
          reject(e)
        })
      }),
      timeoutMs: 40
    })
    await assert.rejects(
      aiTimeout.chat({ task: 'resume.structure', payload: { text: 'x' }, system: 's', user: 'u' }),
      (err) => err instanceof AIError && err.code === 'AI_TIMEOUT'
    )

    // 超时（fake fetch 完全忽略 abort 信号，靠 Promise.race 兜底）
    const aiTimeout2 = createAI({
      store,
      env: {},
      fetchImpl: () => new Promise(() => {}),
      timeoutMs: 30
    })
    await assert.rejects(
      aiTimeout2.chat({ task: 'resume.structure', payload: { text: 'x' }, system: 's', user: 'u' }),
      (err) => err instanceof AIError && err.code === 'AI_TIMEOUT'
    )

    // 网络错误
    const aiNet = createAI({
      store,
      env: {},
      fetchImpl: async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:443')
      }
    })
    await assert.rejects(
      aiNet.chat({ task: 'resume.structure', payload: { text: 'x' }, system: 's', user: 'u' }),
      (err) => err instanceof AIError && err.code === 'AI_NETWORK_ERROR'
    )

    // testConnection 失败不抛错，写入各 {ok:false,message}
    const aiFail = createAI({
      store,
      env: {},
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: `bad key ${key}` } }), { status: 403 })
    })
    const failResult = await aiFail.testConnection()
    assert.equal(failResult.ok, false)
    assert.equal(failResult.text.ok, false)
    assert.equal(failResult.vision.ok, false)
    assert.equal(failResult.audio.ok, false)
    assert.ok(failResult.text.message.includes('HTTP 403'))
    assert.equal(JSON.stringify(failResult).includes(key), false)

    // testConnection 成功
    const aiOk = createAI({
      store,
      env: {},
      fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: '正常' } }] }), { status: 200 })
    })
    const okResult = await aiOk.testConnection()
    assert.equal(okResult.ok, true)
    assert.equal(okResult.text.ok, true)
    assert.equal(okResult.vision.ok, true)
    assert.equal(okResult.audio.ok, false)
  } finally {
    rmDir(dir)
  }
})

test('resume rules: checkFactConstraints 能识别编造内容', () => {
  const base = {
    basic: { name: '张三', title: '', email: '', phone: '', location: '', summary: '' },
    skills: ['React'],
    items: [
      { id: 'item_1', type: 'experience', title: '前端实习生', org: '示例科技', role: '前端实习生', start: '2022.01', end: '2022.03', bullets: ['负责页面开发'], tags: [] }
    ]
  }
  const ok = cloneContent(base)
  ok.basic.summary = '具备 React 技能。'
  ok.items[0].bullets = ['负责页面开发与优化']
  assert.equal(checkFactConstraints(base, ok).ok, true)

  const fab1 = cloneContent(base)
  fab1.items.push({ id: 'item_2', type: 'experience', title: '架构师', org: '不存在的公司', role: '架构师', start: '', end: '', bullets: [], tags: [] })
  assert.equal(checkFactConstraints(base, fab1).ok, false)

  const fab2 = cloneContent(base)
  fab2.skills.push('Rust')
  assert.equal(checkFactConstraints(base, fab2).ok, false)

  const fab3 = cloneContent(base)
  fab3.items[0].org = '伪造公司'
  assert.equal(checkFactConstraints(base, fab3).ok, false)
})

// W0 阶段二共享接入单测：schema 增量、修订/历史、模板分区、hash 同构、mock 扩展点、打印链接规则
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  emptyProfile,
  normalizeProfile,
  normalizeLinks,
  validateImportData,
  contentHash,
  presentResume,
  normalizeResumeRevision,
  normalizeResumeHistory,
  SECTION_NAMES,
  LINK_TYPES,
  RESUME_HISTORY_LIMIT
} from '../../packages/shared/model.mjs'
import { contentHashWith } from '../../web/lib/content-hash.js'
import { normalizeProfile as mockNormalize, createMockBackend } from '../../web/lib/mock-backend.js'
import { createStore } from '../../server/store.mjs'
import { restoreMediaFields } from '../../packages/resume/rules.mjs'
import { parseResumeLocal } from '../../packages/resume/local-parser.mjs'
import { parseResumeLocal as parseResumeLocalWeb } from '../../web/lib/resume-local-parser.js'
import { registerRoutes } from '../../server/routes/index.mjs'

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-w0-shared-')) }
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }

const SAMPLE = {
  basic: { name: '示例用户', title: '产品实习生', email: 'demo@example.com', phone: '13800000000', location: '杭州', summary: '[[h:个人优势]]负责需求调研。', photo: '' },
  layout: { fontSize: 9.5, lineHeight: 1.35, marginMm: 10, spacing: 1 },
  customFields: [{ label: '籍贯', value: '示例市' }],
  skills: ['SQL', 'React'],
  skillLines: [{ label: '工具', content: 'SQL' }],
  items: [{ id: 'item_1', type: 'experience', title: '产品实习生', org: '示例科技', role: '产品实习生', start: '2024.01', end: '2024.06', bullets: ['负责需求调研'], tags: [] }],
  sectionOrder: ['summary', 'experience', 'project', 'education', 'skills'],
  sectionTitles: { summary: '个人优势', experience: '工作经历', project: '项目经历', education: '教育经历', skills: '专业技能' },
  customSections: [],
  links: [
    { id: 'lnk_1', type: 'github', label: 'GitHub', url: 'https://github.com/example/demo', projectTitle: '示例项目', itemId: 'item_1' }
  ]
}

test('W0 schema：links 规范化/校验、旧数据缺省、模板分区注册', () => {
  assert.equal(SECTION_NAMES.includes('greetingTemplates'), true)
  assert.deepEqual(LINK_TYPES, ['github', 'demo', 'portfolio', 'custom'])
  assert.deepEqual(emptyProfile().links, [])
  const p = normalizeProfile({ basic: { name: '示例' } })
  assert.deepEqual(p.links, [])
  const normalized = normalizeLinks([
    { type: 'github', url: 'https://github.com/example/demo', projectTitle: '示例项目' },
    { type: 'github', url: 'https://github.com/example/demo', projectTitle: '重复' },
    { url: 'javascript:alert(1)' },
    { url: 'http://example.com/demo', type: 'demo', label: '演示' },
    { url: 'data:text/html,hi' }
  ])
  assert.equal(normalized.length, 2)
  assert.equal(normalized[0].type, 'github')
  assert.equal(normalized[0].label, 'GitHub')
  assert.equal(normalized[1].type, 'demo')
  assert.match(normalized[0].id, /^lnk_/)
  const profile = normalizeProfile({ ...SAMPLE, links: [{ type: 'portfolio', url: 'https://portfolio.example.com/u' }, { url: 'file:///etc/passwd' }] })
  assert.equal(profile.links.length, 1)
  assert.equal(profile.links[0].type, 'portfolio')
})

test('W0 schema：导入校验接受可选 links/revision/history/greetingTemplates，拒绝非法值', () => {
  const good = {
    schemaVersion: 2,
    profile: normalizeProfile(SAMPLE),
    resumes: [{
      id: 'res_1', name: '示例简历', kind: 'master',
      content: normalizeProfile(SAMPLE),
      revision: 2,
      history: [{ id: 'snap_1', createdAt: '2026-01-01T00:00:00.000Z', label: '旧版', reason: 'update-current', content: normalizeProfile(SAMPLE) }]
    }],
    jobs: [], applications: [], interviews: [], reviews: [],
    greetingTemplates: [{ id: 'tpl_1', name: '模板', segments: [{ id: 'seg_1', kind: 'fixed', text: '您好' }] }]
  }
  assert.deepEqual(validateImportData(good), { ok: true, errors: [] })
  const old = { ...good }
  delete old.greetingTemplates
  assert.deepEqual(validateImportData(old), { ok: true, errors: [] })

  const badLink = JSON.parse(JSON.stringify(good))
  badLink.resumes[0].content.links = [{ url: 'javascript:alert(1)' }]
  assert.equal(validateImportData(badLink).ok, false)
  assert.ok(validateImportData(badLink).errors.some((e) => /links/.test(e)))

  const badRevision = JSON.parse(JSON.stringify(good))
  badRevision.resumes[0].revision = 0
  assert.equal(validateImportData(badRevision).ok, false)
  const badHistory = JSON.parse(JSON.stringify(good))
  badHistory.resumes[0].history = 'bad'
  assert.equal(validateImportData(badHistory).ok, false)
  const badTemplates = JSON.parse(JSON.stringify(good))
  badTemplates.greetingTemplates = 'bad'
  assert.equal(validateImportData(badTemplates).ok, false)
})

test('W0 hash：稳定序列化 + 服务端/浏览器同构 sha256，contentHash 跨端一致且稳定', () => {
  const reordered = {
    links: SAMPLE.links,
    customSections: [],
    sectionTitles: { skills: '专业技能', education: '教育经历', project: '项目经历', experience: '工作经历', summary: '个人优势' },
    sectionOrder: SAMPLE.sectionOrder,
    items: SAMPLE.items,
    skillLines: SAMPLE.skillLines,
    skills: SAMPLE.skills,
    customFields: SAMPLE.customFields,
    layout: SAMPLE.layout,
    basic: SAMPLE.basic
  }
  const h1 = contentHash(SAMPLE)
  const h2 = contentHash(reordered)
  assert.match(h1, /^[0-9a-f]{64}$/)
  assert.equal(h1, h2, '键顺序不应影响 contentHash')
  const mockHash = contentHashWith(mockNormalize(SAMPLE), mockNormalize)
  assert.equal(h1, mockHash, '服务端与浏览器 mock 的 contentHash 必须一致')
  const withId = { ...SAMPLE, links: [{ type: 'demo', url: 'https://demo.example.com/a' }] }
  assert.equal(contentHash(withId), contentHash(JSON.parse(JSON.stringify(withId))), '缺省链接 id 也必须确定性')
})

test('W0 修订/历史：presentResume 只读派生，不改原记录；历史上限 10', () => {
  const raw = { id: 'res_old', name: '旧简历', kind: 'master', content: normalizeProfile(SAMPLE) }
  const presented = presentResume(raw)
  assert.equal(presented.revision, 1)
  assert.deepEqual(presented.history, [])
  assert.equal(presented.contentHash, contentHash(raw.content))
  assert.equal('revision' in raw, false, 'presentResume 不得写回原记录')
  assert.equal(normalizeResumeRevision(undefined), 1)
  assert.equal(normalizeResumeRevision(3), 3)
  const many = Array.from({ length: 15 }, (_, i) => ({ id: `snap_${i}`, content: { basic: { name: `u${i}` } } }))
  const hist = normalizeResumeHistory(many)
  assert.equal(hist.length, RESUME_HISTORY_LIMIT)
  assert.equal(hist[0].id, 'snap_5')
  assert.equal(hist[hist.length - 1].id, 'snap_14')
})

test('W0 保护：restoreMediaFields 保留 links；服务端/浏览器本地解析器 links 镜像一致', () => {
  const source = normalizeProfile(SAMPLE)
  const target = normalizeProfile({ ...SAMPLE, links: [], basic: { ...SAMPLE.basic, summary: '改写摘要' } })
  const restored = restoreMediaFields(target, source)
  assert.deepEqual(restored.links, source.links)
  const text = '姓名：示例用户\n个人优势\n- 负责需求调研\n工作经历\n示例科技 | 产品实习生 | 2024.01-2024.06\n- 负责需求调研'
  const a = parseResumeLocal({ text })
  const b = parseResumeLocalWeb({ text })
  assert.deepEqual(a, b)
  assert.deepEqual(a.profile.links, [])
})

test('W0 store：greetingTemplates 分区落盘/导出/导入兼容旧数据，旧简历读取不写回', () => {
  const dir = tmpDir()
  try {
    const store = createStore({ dataDir: dir, env: {} }).init()
    assert.equal(fs.existsSync(path.join(dir, 'greetingTemplates.json')), false, '旧库启动不得新建空 greetingTemplates.json')
    assert.deepEqual(store.getSection('greetingTemplates'), [])
    assert.equal(fs.existsSync(path.join(dir, 'greetingTemplates.json')), false, '只读 GET/导出不得落盘')
    const exportedBefore = store.exportAll()
    assert.deepEqual(exportedBefore.greetingTemplates, [])
    assert.equal(fs.existsSync(path.join(dir, 'greetingTemplates.json')), false)
    store.setSection('greetingTemplates', [{ id: 'tpl_1', name: '模板', segments: [] }])
    assert.ok(fs.existsSync(path.join(dir, 'greetingTemplates.json')), '首次显式写模板才落盘')
    const exported = store.exportAll()
    assert.equal(exported.greetingTemplates.length, 1)
    assert.equal('settings' in exported, false)

    const dir2 = tmpDir()
    try {
      const store2 = createStore({ dataDir: dir2, env: {} }).init()
      store2.importAll(exported)
      assert.deepEqual(store2.getSection('greetingTemplates'), [{ id: 'tpl_1', name: '模板', segments: [] }])
      const old = JSON.parse(JSON.stringify(exported))
      delete old.greetingTemplates
      store2.importAll(old)
      assert.deepEqual(store2.getSection('greetingTemplates'), [{ id: 'tpl_1', name: '模板', segments: [] }], '旧备份不含模板分区时不得清空/改写已有模板')
      const dir3 = tmpDir()
      try {
        const store3 = createStore({ dataDir: dir3, env: {} }).init()
        store3.importAll(old)
        assert.equal(fs.existsSync(path.join(dir3, 'greetingTemplates.json')), false, '旧备份导入不得新建空模板文件')
      } finally { rmDir(dir3) }
    } finally { rmDir(dir2) }

    store.setSection('resumes', [{ id: 'res_old', name: '旧', kind: 'master', content: { basic: { name: '旧' } } }])
    const file = path.join(dir, 'resumes.json')
    const before = fs.readFileSync(file, 'utf8')
    const got = store.getSection('resumes')
    assert.equal('revision' in got[0], false, 'store 读取旧简历不得隐式迁移')
    assert.equal(fs.readFileSync(file, 'utf8'), before)
    assert.deepEqual(store.exportAll().resumes[0], { id: 'res_old', name: '旧', kind: 'master', content: { basic: { name: '旧' } } })
  } finally { rmDir(dir) }
})

test('W0 mock：修订/历史/expectedRevision/links 保留、扩展点、导出含模板分区', async () => {
  const mem = new Map()
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { mem.set(k, String(v)) }, removeItem: (k) => { mem.delete(k) } }
  const calls = []
  const backend = createMockBackend({
    storage,
    extensions: {
      async dispatch(ctx) {
        if (ctx.method === 'GET' && ctx.path === '/test/ping') return { pong: true, count: ctx.data.resumes.length }
        return undefined
      }
    }
  })
  await backend.init()
  const ping = await backend.api('GET', '/api/test/ping')
  assert.equal(ping.pong, true)
  assert.equal(typeof ping.count, 'number')
  assert.equal((await backend.api('GET', '/health')).ok, true, '扩展未命中时继续内置路由')

  const created = await backend.api('POST', '/api/resumes', { name: '示例简历', kind: 'master', content: SAMPLE })
  assert.equal(created.resume.revision, 1)
  assert.equal(created.resume.contentHash, contentHash(SAMPLE))
  assert.deepEqual(created.resume.history, [])
  assert.equal(created.resume.content.links.length, 1)

  const updated = await backend.api('PUT', `/api/resumes/${created.resume.id}`, {
    expectedRevision: 1,
    content: { ...SAMPLE, basic: { ...SAMPLE.basic, summary: '改写摘要' } }
  })
  assert.equal(updated.resume.revision, 2)
  assert.deepEqual(updated.resume.content.links, SAMPLE.links, '未提交 links 时保留原链接')
  assert.equal(updated.resume.history.length, 1)
  assert.equal(updated.resume.history[0].content.basic.summary, SAMPLE.basic.summary)

  await assert.rejects(
    () => backend.api('PUT', `/api/resumes/${created.resume.id}`, { expectedRevision: 1, name: '旧版本写入' }),
    (err) => err.code === 'STALE_REVISION' && err.status === 409 && err.details && err.details.currentRevision === 2
  )
  const exported = await backend.api('GET', '/api/data/export')
  assert.ok(Array.isArray(exported.greetingTemplates))
  const state = await backend.api('GET', '/api/state')
  assert.equal(state.resumes.find((r) => r.id === created.resume.id).revision, 2)
})

test('W0 路由注册：registerRoutes 为异步且缺少可选增量文件时安全跳过', async () => {
  const added = []
  const router = { add(method, pattern) { added.push([method, pattern]); return router } }
  const ctx = { store: {}, ai: { getStatus: async () => ({ mode: 'mock' }) }, env: {}, repoRoot: '' }
  const result = await registerRoutes(router, ctx)
  assert.equal(result, router)
  assert.ok(added.length > 10)
  assert.ok(added.some(([m, p]) => m === 'POST' && p === '/api/resumes/optimize'))
})

test('W0 路由可选加载：已存在文件内部错误/缺 register 必须上抛，不静默吞掉', async () => {
  const dir = tmpDir()
  try {
    const router = { add() { return router } }
    const ctx = { store: {}, ai: { getStatus: async () => ({ mode: 'mock' }) }, env: {}, repoRoot: '' }
    fs.writeFileSync(path.join(dir, 'resume-skills.mjs'), "export function register() { throw new Error('boom-optional-internal') }\n", 'utf8')
    await assert.rejects(
      () => registerRoutes(router, ctx, { routesDir: dir, optionalFiles: ['resume-skills.mjs'] }),
      /boom-optional-internal/
    )
    fs.writeFileSync(path.join(dir, 'greeting-templates.mjs'), 'export const notRegister = 1\n', 'utf8')
    await assert.rejects(
      () => registerRoutes(router, ctx, { routesDir: dir, optionalFiles: ['greeting-templates.mjs'] }),
      /未导出 register/
    )
    fs.writeFileSync(path.join(dir, 'ok-route.mjs'), "export function register(r) { r.add('GET', '/api/ok-route', () => ({})) }\n", 'utf8')
    const added = []
    const router2 = { add(m, p) { added.push([m, p]); return router2 } }
    await registerRoutes(router2, ctx, { routesDir: dir, optionalFiles: ['missing.mjs', 'ok-route.mjs'] })
    assert.ok(added.some(([m, p]) => m === 'GET' && p === '/api/ok-route'))
  } finally { rmDir(dir) }
})

// W0 阶段二 API 测试：简历 revision/contentHash/history、expectedRevision 冲突、links 保留、
// 定制/优化不丢链接、profile links 保留、导出导入模板分区兼容（临时目录 + mock AI，无外网）
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../../server/index.mjs'

const CONTENT = {
  basic: { name: '示例用户', title: '产品实习生', email: 'demo@example.com', phone: '13800000000', location: '杭州', summary: '[[h:个人优势]]负责需求调研。', photo: '' },
  layout: { fontSize: 9.5, lineHeight: 1.35, marginMm: 10, spacing: 1 },
  customFields: [],
  skills: ['SQL'],
  skillLines: [],
  items: [{ id: 'item_1', type: 'project', title: '示例项目', org: '示例大学', role: '项目负责人', start: '2024.01', end: '2024.06', bullets: ['负责需求调研'], tags: [] }],
  sectionOrder: ['summary', 'experience', 'project', 'education', 'skills'],
  sectionTitles: { summary: '个人优势', experience: '工作经历', project: '项目经历', education: '教育经历', skills: '专业技能' },
  customSections: [],
  links: [
    { id: 'lnk_1', type: 'github', label: 'GitHub', url: 'https://github.com/example/demo', projectTitle: '示例项目', itemId: 'item_1' },
    { id: 'lnk_2', type: 'demo', label: '在线演示', url: 'https://demo.example.com/demo', projectTitle: '示例项目', itemId: 'item_1' }
  ]
}

async function startApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-w0-api-'))
  const app = await createApp({ dataDir: dir, env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '' } })
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${app.server.address().port}`
  async function request(method, pathname, body) {
    const res = await fetch(base + pathname, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* ignore */ }
    return { status: res.status, json, text }
  }
  return {
    app,
    request,
    close: async () => {
      await new Promise((resolve) => app.server.close(resolve))
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }
}

test('W0 API 修订：POST 1 / PUT 递增 + 历史快照 + 冲突 409 + links 保留 + 读取派生字段', async () => {
  const ctx = await startApp()
  try {
    const created = await ctx.request('POST', '/api/resumes', { name: '示例简历', kind: 'master', content: CONTENT })
    assert.equal(created.status, 200, created.text)
    const resume = created.json.resume
    assert.equal(resume.revision, 1)
    assert.match(resume.contentHash, /^[0-9a-f]{64}$/)
    assert.deepEqual(resume.history, [])
    assert.equal(resume.content.links.length, 2)

    const list = await ctx.request('GET', '/api/resumes')
    assert.deepEqual(list.json.resumes[0], resume)
    const state = await ctx.request('GET', '/api/state')
    assert.deepEqual(state.json.resumes[0], resume)

    // 修改内容但省略 links：应保留原链接，revision+1，追加保存前快照
    const nextContent = { ...CONTENT, basic: { ...CONTENT.basic, summary: '[[h:个人优势]]主导需求调研。' } }
    delete nextContent.links
    const updated = await ctx.request('PUT', `/api/resumes/${resume.id}`, { expectedRevision: 1, content: nextContent })
    assert.equal(updated.status, 200, updated.text)
    assert.equal(updated.json.resume.revision, 2)
    assert.deepEqual(updated.json.resume.content.links, CONTENT.links)
    assert.equal(updated.json.resume.history.length, 1)
    assert.equal(updated.json.resume.history[0].content.basic.summary, CONTENT.basic.summary)
    assert.equal(updated.json.resume.history[0].contentHash, resume.contentHash)
    assert.notEqual(updated.json.resume.contentHash, resume.contentHash)

    // 过期 expectedRevision：409 STALE_REVISION 带 details，数据不变
    const stale = await ctx.request('PUT', `/api/resumes/${resume.id}`, { expectedRevision: 1, name: '过期写入' })
    assert.equal(stale.status, 409)
    assert.equal(stale.json.error.code, 'STALE_REVISION')
    assert.equal(stale.json.error.details.currentRevision, 2)
    assert.equal(stale.json.error.details.currentContentHash, updated.json.resume.contentHash)
    const afterStale = await ctx.request('GET', '/api/resumes')
    assert.equal(afterStale.json.resumes[0].name, '示例简历')
    assert.equal(afterStale.json.resumes[0].revision, 2)

    // 只改名不传 content：revision+1，历史不追加，contentHash 不变
    const renamed = await ctx.request('PUT', `/api/resumes/${resume.id}`, { expectedRevision: 2, name: '改名' })
    assert.equal(renamed.status, 200, renamed.text)
    assert.equal(renamed.json.resume.revision, 3)
    assert.equal(renamed.json.resume.contentHash, updated.json.resume.contentHash)
    assert.equal(renamed.json.resume.history.length, 1)

    // 非法 expectedRevision / 非法链接
    const badExpected = await ctx.request('PUT', `/api/resumes/${resume.id}`, { expectedRevision: 0, name: 'x' })
    assert.equal(badExpected.status, 400)
    const badLink = await ctx.request('POST', '/api/resumes', {
      name: '坏链接', kind: 'master', content: { ...CONTENT, links: [{ url: 'javascript:alert(1)' }] }
    })
    assert.equal(badLink.status, 400)
    assert.equal(badLink.json.error.code, 'VALIDATION_ERROR')
  } finally { await ctx.close() }
})

test('W0 API 兼容：tailor 返回与 state 一致、optimize 保留 links、profile 局部更新保留 links', async () => {
  const ctx = await startApp()
  try {
    // profile links 保存与局部更新保留
    let r = await ctx.request('PUT', '/api/profile', { profile: { ...CONTENT, links: CONTENT.links } })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.profile.links.length, 2)
    r = await ctx.request('PUT', '/api/profile', { profile: { basic: { name: '改名' } } })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.profile.links.length, 2)
    r = await ctx.request('PUT', '/api/profile', { profile: { links: [{ url: 'file:///etc/passwd' }] } })
    assert.equal(r.status, 400)

    // optimize local 保留 links
    const opt = await ctx.request('POST', '/api/resumes/optimize', { profile: CONTENT, mode: 'conservative', local: true })
    assert.equal(opt.status, 200, opt.text)
    assert.deepEqual(opt.json.content.links, CONTENT.links)

    // tailor 创建简历：revision/contentHash/history 与 state 一致
    const jobRes = await ctx.request('POST', '/api/jobs', { title: '产品实习生', company: '示例科技', jdText: '负责需求调研与竞品分析，熟悉 SQL。' })
    assert.equal(jobRes.status, 200, jobRes.text)
    const jobId = jobRes.json.job.id
    const tailor = await ctx.request('POST', `/api/jobs/${jobId}/tailor`, {})
    assert.equal(tailor.status, 200, tailor.text)
    const tailored = tailor.json.resume
    assert.equal(tailored.revision, 1)
    assert.match(tailored.contentHash, /^[0-9a-f]{64}$/)
    assert.deepEqual(tailored.history, [])
    assert.deepEqual(tailored.content.links, CONTENT.links)
    const state = await ctx.request('GET', '/api/state')
    assert.deepEqual(state.json.resumes.find((x) => x.id === tailored.id), tailored)

    // data export 含 greetingTemplates；旧数据导入（缺 greetingTemplates）仍成功
    const exported = await ctx.request('GET', '/api/data/export')
    assert.equal(exported.status, 200)
    assert.ok(Array.isArray(exported.json.greetingTemplates))
    const oldImport = JSON.parse(JSON.stringify(exported.json))
    delete oldImport.greetingTemplates
    const imp = await ctx.request('POST', '/api/data/import', { data: oldImport })
    assert.equal(imp.status, 200, imp.text)
    assert.equal(imp.json.ok, true)
  } finally { await ctx.close() }
})

test('W0 API 并发：两个相同 expectedRevision 并发保存只能一个成功，另一个 409 STALE_REVISION', async () => {
  const ctx = await startApp()
  try {
    const created = await ctx.request('POST', '/api/resumes', { name: '并发简历', kind: 'master', content: CONTENT })
    const id = created.json.resume.id
    const [a, b] = await Promise.all([
      ctx.request('PUT', `/api/resumes/${id}`, { expectedRevision: 1, name: '并发 A', content: { ...CONTENT, basic: { ...CONTENT.basic, name: '并发A' } } }),
      ctx.request('PUT', `/api/resumes/${id}`, { expectedRevision: 1, name: '并发 B', content: { ...CONTENT, basic: { ...CONTENT.basic, name: '并发B' } } })
    ])
    const statuses = [a.status, b.status].sort((x, y) => x - y)
    assert.deepEqual(statuses, [200, 409])
    const winner = a.status === 200 ? a : b
    const loser = a.status === 409 ? a : b
    assert.equal(winner.json.resume.revision, 2)
    assert.equal(loser.json.error.code, 'STALE_REVISION')
    assert.equal(loser.json.error.details.currentRevision, 2)
    const list = await ctx.request('GET', '/api/resumes')
    assert.equal(list.json.resumes.find((r) => r.id === id).revision, 2)
    assert.equal(list.json.resumes.find((r) => r.id === id).name, winner.json.resume.name)
    assert.equal(list.json.resumes.find((r) => r.id === id).history.length, 1)
  } finally { await ctx.close() }
})

test('W0 旧库只读：启动与 GET 不新建 greetingTemplates.json、不改写其他业务文件；首次显式写模板才落盘', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-w0-legacy-'))
  try {
    // 先按旧库形态准备：仅 legacy 分区（无 greetingTemplates.json），含旧简历（无 revision/history/links）
    const { createStore } = await import('../../server/store.mjs')
    const seedStore = createStore({ dataDir: dir, env: {} }).init()
    seedStore.setSection('profile', { basic: { name: '旧用户' }, skills: [], items: [] })
    seedStore.setSection('resumes', [{ id: 'res_legacy', name: '旧简历', kind: 'master', content: { basic: { name: '旧用户' }, items: [] }, changes: [], note: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }])
    seedStore.setSection('jobs', [])
    seedStore.setSection('applications', [])
    seedStore.setSection('interviews', [])
    seedStore.setSection('reviews', [])
    const snapshot = () => {
      const out = {}
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name)
        if (fs.statSync(full).isFile()) out[name] = fs.readFileSync(full, 'utf8')
      }
      return out
    }
    assert.equal(fs.existsSync(path.join(dir, 'greetingTemplates.json')), false)
    const before = snapshot()

    const app = await createApp({ dataDir: dir, env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '' } })
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${app.server.address().port}`
    try {
      for (const pathname of ['/api/health', '/api/state', '/api/resumes', '/api/jobs', '/api/data/export', '/api/profile']) {
        const res = await fetch(base + pathname)
        await res.text()
        assert.ok(res.status === 200 || res.status === 404, `${pathname} -> ${res.status}`)
      }
      const afterReads = snapshot()
      assert.deepEqual(afterReads, before, '旧库启动与只读 GET 不得新建 greetingTemplates.json 或改写业务文件')
      assert.equal(fs.existsSync(path.join(dir, 'greetingTemplates.json')), false)

      // 首次显式写模板才落盘
      app.store.setSection('greetingTemplates', [{ id: 'tpl_1', name: '模板', segments: [] }])
      assert.ok(fs.existsSync(path.join(dir, 'greetingTemplates.json')))
      const afterWrite = snapshot()
      assert.equal(afterWrite['greetingTemplates.json'].includes('tpl_1'), true)
      for (const name of Object.keys(before)) {
        if (name === 'greetingTemplates.json') continue
        assert.equal(afterWrite[name], before[name], `显式写模板不得改写 ${name}`)
      }
    } finally {
      await new Promise((resolve) => app.server.close(resolve))
    }
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})

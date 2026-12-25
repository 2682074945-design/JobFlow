// AI 优化配置、按任务超时、事实与格式角色保护（全部虚构数据，不发真实网络）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAI, AIError } from '../../packages/ai/client.mjs'
import { resolveOptimizeConfig } from '../../server/routes/resumes.mjs'
import { checkFactConstraints, checkFormatConstraints, collectFormatRoles } from '../../packages/resume/rules.mjs'

const SOURCE = {
  basic: { name: '示例用户', title: '产品实习生', email: 'demo@example.com', phone: '13800000000', location: '杭州', summary: '[[h:个人优势]]负责需求调研。', photo: '' },
  layout: { fontSize: 9.5, lineHeight: 1.35, marginMm: 10, spacing: 1 },
  skills: ['SQL'],
  skillLines: [{ label: '工具', content: 'SQL' }],
  items: [{ id: 'i1', type: 'experience', title: '产品实习生', org: '示例科技', role: '产品实习生', start: '2024.01', end: '2024.06', bullets: ['[[h:需求调研]]负责需求调研，[[bu:效率提升20%]]。'], tags: [] }],
  sectionOrder: ['education', 'summary', 'experience', 'project', 'skills'],
  sectionTitles: { summary: '个人优势', experience: '工作经历', project: '项目经历', education: '教育经历', skills: '专业技能' },
  customSections: []
}

test('AI 优化配置：默认 150s / 4096 tokens，可由环境变量/设置覆盖并钳制范围', () => {
  assert.deepEqual(resolveOptimizeConfig({ getSettings: () => ({}) }, {}), { timeout: 150000, maxTokens: 4096 })
  assert.deepEqual(resolveOptimizeConfig({ getSettings: () => ({ optimizeTimeoutMs: 123456, optimizeMaxTokens: 3000 }) }, {}), { timeout: 123456, maxTokens: 3000 })
  assert.deepEqual(resolveOptimizeConfig({ getSettings: () => ({}) }, { JOBFLOW_OPTIMIZE_TIMEOUT_MS: '5', JOBFLOW_OPTIMIZE_MAX_TOKENS: '999999' }), { timeout: 15000, maxTokens: 16384 })
  assert.deepEqual(resolveOptimizeConfig({ getSettings: () => ({}) }, { QWEN_OPTIMIZE_TIMEOUT_MS: '180000' }), { timeout: 180000, maxTokens: 4096 })
})

test('AI 客户端：按任务传入 timeout 与 maxTokens 生效，超时抛 AI_TIMEOUT 且不拖累默认值', async () => {
  const store = { getSettings: () => ({ apiKey: 'sk-test-fake', baseUrl: 'https://ai.example.invalid/v1', textModel: 'qwen-plus', visionModel: '' }) }
  let captured = null
  const ai = createAI({
    store,
    env: {},
    timeoutMs: 60000,
    fetchImpl: (url, opts) => {
      captured = { url, body: JSON.parse(opts.body), signal: opts.signal }
      return new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
      })
    }
  })
  const t0 = Date.now()
  await assert.rejects(
    () => ai.chat({ task: 'resume.optimize', payload: {}, system: 's', user: 'u', timeout: 60, maxTokens: 321 }),
    (e) => e instanceof AIError && e.code === 'AI_TIMEOUT'
  )
  assert.ok(Date.now() - t0 < 1000, '按任务 60ms 超时应快速触发，不等待默认 60s')
  assert.ok(captured && captured.signal.aborted, '超时应 abort 底层请求')
  assert.equal(captured.body.max_tokens, 321, 'maxTokens 应传入请求体')
})

test('事实约束与格式角色保护：重排允许，编造/丢角色被拦截', () => {
  const reordered = JSON.parse(JSON.stringify(SOURCE))
  reordered.items[0].bullets = ['[[h:需求调研]]负责需求调研，[[bu:效率提升20%]]。']
  assert.deepEqual(checkFactConstraints(SOURCE, reordered), { ok: true, violations: [] })
  const fabricated = JSON.parse(JSON.stringify(SOURCE))
  fabricated.items[0].org = '编造公司'
  fabricated.skills.push('不存在的技能')
  const fact = checkFactConstraints(SOURCE, fabricated)
  assert.equal(fact.ok, false)
  assert.ok(fact.violations.some((v) => v.includes('编造公司')) && fact.violations.some((v) => v.includes('不存在的技能')))
  assert.deepEqual(collectFormatRoles(SOURCE), { h: 2, bu: 1, b: 0, u: 0, legacy: 0 })
  const good = JSON.parse(JSON.stringify(SOURCE))
  assert.equal(checkFormatConstraints(SOURCE, good).ok, true)
  const lost = JSON.parse(JSON.stringify(SOURCE))
  lost.basic.summary = '负责需求调研。'
  lost.items[0].bullets = ['负责需求调研，效率提升20%。']
  const fmt = checkFormatConstraints(SOURCE, lost)
  assert.equal(fmt.ok, false)
  assert.ok(fmt.violations.some((v) => v.includes('小标题')) && fmt.violations.some((v) => v.includes('重点')))
})

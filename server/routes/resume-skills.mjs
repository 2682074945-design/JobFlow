// W2 专业简历 Skill 路由：目录、本地推荐、S01–S06 运行（离线本地规则 / 在线模型通道）
import { readJson, sendJson, HttpError } from '../http-utils.mjs'
import { AIError } from '../ai.mjs'
import {
  normalizeContent,
  normalizeProfile,
  contentHash,
  nowIso,
  createId
} from '../../packages/shared/model.mjs'
import { resolveOptimizeConfig } from './resumes.mjs'
import { stripPhotoForAI } from '../../packages/resume/rules.mjs'
import * as layoutMod from '../../packages/resume/layout.mjs'
import {
  SKILLS,
  SKILL_IDS,
  SKILL_ERROR_CODES,
  SkillError,
  classifyJobCategory,
  inferContentType,
  recommendSkills,
  runSkillLocal,
  validateSkillResult,
  buildSkillPrompt,
  applyModelResult,
  normalizeContentForSkills,
  normalizeScopeForSkills,
  contentHashForSkills,
  buildSkillPatchPreview,
  buildMatchMatrixForSkills,
  buildAdditionDraftLocal,
  isAdditionDraftSafe
} from '../../packages/resume/skills.mjs'

const ALLOWED_STATUSES = ['已匹配', '可迁移', '表达缺口', '证据不足', '真实缺口', '待确认']
const ALLOWED_BANDS = ['direct', 'transferable', 'adjacent', 'gap']
const ALLOWED_DECISIONS = ['建议投递', '补充材料后投递', '谨慎投递', '暂不建议投递']

function isPlain(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v) }
function cleanStr(v, max = 200) { return v === null || v === undefined ? '' : String(v).replace(/\r\n?/g, '\n').trim().slice(0, max) }

let draftEnginePromise = null
async function getDraftEngine() {
  if (!draftEnginePromise) {
    draftEnginePromise = import('../../packages/resume/draft.mjs').then((m) => m).catch(() => null)
  }
  return draftEnginePromise
}
function tightenLayoutOnce(layout) {
  if (layoutMod && typeof layoutMod.tightenLayoutOnce === 'function') return layoutMod.tightenLayoutOnce(layout)
  return null
}

function sanitizeViolationsForResponse(list) {
  if (!Array.isArray(list)) return []
  return list.slice(0, 10).map((v) => {
    const src = isPlain(v) ? v : {}
    return {
      code: cleanStr(src.code || src.reason || 'FACT_VIOLATION', 60),
      message: cleanStr(src.message || '未通过事实/范围/格式校验', 200),
      quote: cleanStr(src.quote || '', 120),
      path: cleanStr(src.path || '', 120),
      ...(src.reason ? { reason: cleanStr(src.reason, 60) } : {})
    }
  })
}
function sanitizeSkillErrorDetails(details) {
  if (!isPlain(details)) return {}
  const out = {}
  for (const key of ['skillId', 'retryable', 'reason', 'currentRevision', 'currentContentHash']) {
    if (details[key] !== undefined) out[key] = details[key]
  }
  if (Array.isArray(details.violations)) out.violations = sanitizeViolationsForResponse(details.violations)
  if (Array.isArray(details.candidates)) out.candidates = details.candidates.slice(0, 5)
  if (Array.isArray(details.lockIds)) out.lockIds = details.lockIds.slice(0, 10)
  if (details.opId) out.opId = cleanStr(details.opId, 60)
  return out
}
function sendSkillFailure(res, status, code, message, details, meta = {}) {
  const error = { code: String(code || 'ERROR'), message: String(message || '请求失败') }
  if (details && typeof details === 'object' && !Array.isArray(details)) error.details = details
  sendJson(res, status, {
    error,
    requestId: meta.requestId || null,
    skillId: meta.skillId || null,
    status: 'failed',
    baseRevision: meta.baseRevision === undefined ? null : meta.baseRevision,
    baseHash: meta.baseHash || null,
    patch: null
  })
}
function statusForCode(code) {
  return (SKILL_ERROR_CODES[code] && SKILL_ERROR_CODES[code].status) || 422
}
function mapAiError(err) {
  const code = err && err.code ? String(err.code) : 'AI_ERROR'
  if (code === 'AI_NOT_CONFIGURED') return { status: 400, code, message: err.message || '未配置 API Key，请改用本地规则（离线）' }
  if (code === 'AI_TIMEOUT') return { status: 504, code, message: err.message || 'AI 请求超时，请重试或改用本地规则（离线）' }
  if (code === 'AI_NETWORK_ERROR') return { status: 502, code, message: err.message || '无法连接 AI 服务' }
  if (code === 'AI_BAD_JSON') return { status: 502, code, message: err.message || '模型返回不是合法 JSON' }
  if (code === 'AI_BAD_RESPONSE') return { status: 502, code, message: err.message || '模型返回内容无效' }
  if (code === 'AI_HTTP_ERROR') {
    const upstreamStatus = Number(err && err.status) || 0
    if (upstreamStatus === 429) return { status: 429, code: 'AI_RATE_LIMITED', message: err.message || 'AI 服务限流' }
    return { status: 502, code: 'AI_UPSTREAM_ERROR', message: err.message || 'AI 服务请求失败' }
  }
  if (code === 'VISION_REQUIRED') return { status: 400, code, message: err.message || '当前任务需要视觉模型' }
  return { status: 502, code, message: err && err.message ? err.message : 'AI 服务调用失败' }
}
function handleRouteError(res, err, meta) {
  if (err instanceof SkillError) {
    const status = err.status || statusForCode(err.code)
    const safeDetails = sanitizeSkillErrorDetails({ skillId: meta.skillId, retryable: Boolean(err.retryable), ...(err.details || {}) })
    sendSkillFailure(res, status, err.code, err.message, safeDetails, meta)
    return true
  }
  if (err instanceof HttpError || (err && err.name === 'HttpError')) {
    const status = Number(err.status) || 400
    sendSkillFailure(res, status, err.code || 'INVALID_REQUEST', err.message || '请求失败', { skillId: meta.skillId, ...(err.extra || {}) }, meta)
    return true
  }
  if (err && (err.name === 'AIError' || err.isAIError)) {
    const mapped = mapAiError(err)
    sendSkillFailure(res, mapped.status, mapped.code, mapped.message, { skillId: meta.skillId, retryable: mapped.status === 429 || mapped.status === 502 || mapped.status === 504 }, meta)
    return true
  }
  return false
}

function findResume(store, resumeId) {
  const resumes = store.getSection('resumes')
  const resume = (Array.isArray(resumes) ? resumes : []).find((r) => r && r.id === resumeId)
  if (!resume) throw new HttpError(404, 'RESUME_NOT_FOUND', '简历不存在')
  return resume
}
function findJob(store, jobId) {
  const jobs = store.getSection('jobs')
  const job = (Array.isArray(jobs) ? jobs : []).find((j) => j && j.id === jobId)
  if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', '岗位不存在')
  return job
}
function revisionOf(resume) {
  const n = Number(resume && resume.revision)
  return Number.isInteger(n) && n >= 1 ? n : 1
}
function resolveBase(body, store) {
  const hasContent = body.content !== undefined && body.content !== null
  const resumeId = typeof body.resumeId === 'string' && body.resumeId.trim() ? body.resumeId.trim() : ''
  let base = null
  let baseRevision = body.baseRevision !== undefined && body.baseRevision !== null ? Number(body.baseRevision) : null
  let resume = null
  if (hasContent) {
    if (!isPlain(body.content)) throw new HttpError(400, 'INVALID_REQUEST', 'content 必须为对象')
    // 契约 §5.2：未保存草稿（content）必须显式携带 baseHash，避免基于过期草稿继续生成
    if (body.baseHash === undefined || body.baseHash === null || !String(body.baseHash).trim()) {
      throw new HttpError(400, 'INVALID_REQUEST', '草稿内容必须提供 baseHash（请基于最新草稿内容计算后重试）')
    }
    base = normalizeContent(body.content)
    if (resumeId) {
      resume = findResume(store, resumeId)
      const currentRevision = revisionOf(resume)
      if (baseRevision !== null && currentRevision !== baseRevision) {
        throw new HttpError(409, 'STALE_REVISION', '简历已被更新，请刷新后重新生成', { currentRevision, currentContentHash: contentHash(resume.content || {}) })
      }
      if (baseRevision === null) baseRevision = currentRevision
    }
    const computed = contentHash(base)
    if (String(body.baseHash).trim().toLowerCase() !== computed.toLowerCase()) {
      throw new HttpError(400, 'HASH_MISMATCH', '草稿内容与 baseHash 不一致，请刷新后重试')
    }
    if (baseRevision === null) baseRevision = 0
    return { base, baseRevision, baseHash: computed, resume }
  }
  if (!resumeId) throw new HttpError(400, 'INVALID_REQUEST', '需要提供 resumeId 或 content（未保存草稿）')
  resume = findResume(store, resumeId)
  const currentRevision = revisionOf(resume)
  if (baseRevision !== null && currentRevision !== baseRevision) {
    throw new HttpError(409, 'STALE_REVISION', '简历已被更新，请刷新后重新生成', { currentRevision, currentContentHash: contentHash(resume.content || {}) })
  }
  base = normalizeContent(resume.content || {})
  const computed = contentHash(base)
  if (body.baseHash !== undefined && body.baseHash !== null && String(body.baseHash)) {
    if (String(body.baseHash).toLowerCase() !== computed.toLowerCase()) throw new HttpError(400, 'HASH_MISMATCH', '草稿内容与 baseHash 不一致，请刷新后重试')
  }
  return { base, baseRevision: baseRevision !== null ? baseRevision : currentRevision, baseHash: computed, resume }
}
function resolveJobForRun(body, store, skillId) {
  const jobId = typeof body.jobId === 'string' && body.jobId.trim() ? body.jobId.trim() : ''
  let job = null
  if (jobId) job = findJob(store, jobId)
  if (skillId === 'S02' && !job) throw new HttpError(400, 'JOB_REQUIRED', 'S02 岗位匹配必须关联岗位（jobId）')
  return job
}

// 模型返回的简历内容：缺失的结构保护字段用基线补齐（不改变明确改动的字段，交给校验拦截）
function mergeProtectedDefaults(rawContent, base, skillId) {
  if (!isPlain(rawContent)) return rawContent
  const raw = JSON.parse(JSON.stringify(rawContent))
  const b = normalizeContentForSkills(base)
  if (!isPlain(raw.basic)) raw.basic = {}
  for (const field of ['name', 'title', 'email', 'phone', 'location', 'photo']) {
    if (raw.basic[field] === undefined) raw.basic[field] = b.basic[field]
  }
  if (raw.basic.photo !== undefined) raw.basic.photo = b.basic.photo
  if (raw.layout === undefined) raw.layout = b.layout
  if (raw.customFields === undefined) raw.customFields = b.customFields
  if (raw.skillLines === undefined) raw.skillLines = b.skillLines
  if (raw.sectionOrder === undefined) raw.sectionOrder = b.sectionOrder
  if (raw.sectionTitles === undefined) raw.sectionTitles = b.sectionTitles
  if (raw.customSections === undefined) raw.customSections = b.customSections
  if (raw.links === undefined) raw.links = b.links
  if (raw.items === undefined) raw.items = b.items
  if (raw.skills === undefined) raw.skills = b.skills
  if (raw.basic.summary === undefined) raw.basic.summary = b.basic.summary
  return raw
}
function sanitizeSuggestions(raw) {
  if (!Array.isArray(raw)) return []
  const allowedTypes = ['missing_fact', 'gap', 'metric', 'strong_claim', 'hard_gate', 'link']
  const out = []
  for (const item of raw) {
    if (!isPlain(item)) continue
    const type = allowedTypes.includes(item.type) ? item.type : 'gap'
    const text = cleanStr(item.topic || item.message || item.text || '', 120)
    if (!text) continue
    out.push({
      id: `sug_${out.length + 1}`,
      type,
      targetPath: cleanStr(item.targetPath || item.path || '', 160),
      topic: text,
      placeholder: cleanStr(item.placeholder || `[待补：${text}]`, 160),
      why: cleanStr(item.why || item.reason || '', 240),
      priority: ['high', 'medium', 'low'].includes(item.priority) ? item.priority : 'medium',
      status: 'suggest_only'
    })
    if (out.length >= 12) break
  }
  return out
}
function sanitizeMatchMatrix(raw, fallback) {
  if (!isPlain(raw)) return fallback
  const reqs = Array.isArray(raw.requirements) ? raw.requirements : null
  if (!reqs || !reqs.length) return fallback
  const requirements = []
  for (const r of reqs) {
    if (!isPlain(r)) continue
    const status = ALLOWED_STATUSES.includes(r.status) ? r.status : '待确认'
    const band = ALLOWED_BANDS.includes(r.confidenceBand) ? r.confidenceBand : (status === '已匹配' ? 'direct' : status === '表达缺口' || status === '证据不足' ? 'adjacent' : status === '可迁移' ? 'transferable' : 'gap')
    const evidence = Array.isArray(r.evidence) ? r.evidence.filter(isPlain).slice(0, 6).map((e) => ({ path: cleanStr(e.path, 160), quote: cleanStr(e.quote, 240), ...(e.itemId ? { itemId: cleanStr(e.itemId, 80) } : {}) })) : []
    requirements.push({
      id: cleanStr(r.id || `req_${requirements.length + 1}`, 40),
      text: cleanStr(r.text || r.requirement || '', 200),
      type: ['responsibility', 'hard_skill', 'soft_skill', 'bonus', 'hard_gate'].includes(r.type) ? r.type : 'responsibility',
      importance: ['must', 'should', 'plus'].includes(r.importance) ? r.importance : 'must',
      status, confidenceBand: band, evidence,
      boundary: cleanStr(r.boundary || '', 240),
      gapAction: ['highlight', 'reframe', 'collect_evidence', 'train', 'skip'].includes(r.gapAction) ? r.gapAction : 'reframe',
      nextStep: cleanStr(r.nextStep || '', 240)
    })
    if (requirements.length >= 30) break
  }
  if (!requirements.length) return fallback
  const hardGates = Array.isArray(raw.hardGates) ? raw.hardGates.filter(isPlain).slice(0, 12).map((g) => ({
    requirement: cleanStr(g.requirement || '', 200),
    status: ['satisfied', 'unmet', 'unknown'].includes(g.status) ? g.status : 'unknown',
    evidence: cleanStr(g.evidence || '', 240),
    note: cleanStr(g.note || '', 240)
  })) : []
  const priorityGaps = Array.isArray(raw.priorityGaps) ? raw.priorityGaps.filter(isPlain).slice(0, 5).map((g) => ({
    requirementId: cleanStr(g.requirementId || '', 40),
    status: ALLOWED_STATUSES.includes(g.status) ? g.status : '待确认',
    action: ['调整表达', '补证据', '补能力'].includes(g.action) ? g.action : '补证据',
    nextStep: cleanStr(g.nextStep || '', 240)
  })) : []
  const counts = { matched: 0, transferable: 0, expressionGap: 0, evidenceInsufficient: 0, realGap: 0, unknown: 0 }
  for (const r of requirements) {
    if (r.status === '已匹配') counts.matched += 1
    else if (r.status === '可迁移') counts.transferable += 1
    else if (r.status === '表达缺口') counts.expressionGap += 1
    else if (r.status === '证据不足') counts.evidenceInsufficient += 1
    else if (r.status === '真实缺口') counts.realGap += 1
    else counts.unknown += 1
  }
  return {
    jobContext: ['full', 'title_only', 'none'].includes(raw.jobContext) ? raw.jobContext : 'full',
    matchEngine: 'model',
    requirements,
    hardGates,
    priorityGaps,
    decision: ALLOWED_DECISIONS.includes(raw.decision) ? raw.decision : fallback.decision,
    decisionReasons: Array.isArray(raw.decisionReasons) ? raw.decisionReasons.map((x) => cleanStr(x, 200)).filter(Boolean).slice(0, 6) : fallback.decisionReasons,
    counts
  }
}
function sanitizeAudit(raw, fallback) {
  if (!isPlain(raw) || !Array.isArray(raw.findings)) return fallback
  const findings = []
  for (const f of raw.findings) {
    if (!isPlain(f)) continue
    const severity = ['blocking', 'warning', 'info'].includes(f.severity) ? f.severity : 'warning'
    findings.push({
      code: cleanStr(f.code || 'FACT_RISK', 60),
      message: cleanStr(f.message || '', 240),
      severity,
      path: cleanStr(f.path || '', 160),
      quote: cleanStr(f.quote || '', 240),
      why: cleanStr(f.why || '', 240),
      fix: cleanStr(f.fix || '', 240)
    })
    if (findings.length >= 30) break
  }
  return {
    ok: findings.filter((f) => f.severity === 'blocking').length === 0,
    findings,
    counts: { blocking: findings.filter((f) => f.severity === 'blocking').length, warning: findings.filter((f) => f.severity === 'warning').length, info: findings.filter((f) => f.severity === 'info').length },
    summary: cleanStr(raw.summary || (findings.length ? `发现 ${findings.length} 项事实风险` : '未发现事实风险'), 240)
  }
}

export function register(router, ctx) {
  const { store, ai, env } = ctx || {}

  router.add('GET', '/api/skills/catalog', async (req, res) => {
    sendJson(res, 200, { skills: SKILLS })
  })

  router.add('POST', '/api/resumes/skill/recommend', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)
    if (!isPlain(body)) throw new HttpError(400, 'INVALID_REQUEST', '请求体必须为对象')
    try {
      let content = null
      if (isPlain(body.content)) content = normalizeContent(body.content)
      else if (typeof body.resumeId === 'string' && body.resumeId.trim()) {
        const resume = findResume(store, body.resumeId.trim())
        content = normalizeContent(resume.content || {})
      }
      let job = null
      const jobId = typeof body.jobId === 'string' && body.jobId.trim() ? body.jobId.trim() : ''
      if (jobId) job = findJob(store, jobId)
      const result = recommendSkills({
        resumeId: body.resumeId || null,
        jobId: jobId || null,
        job,
        jobCategory: body.jobCategory || null,
        scope: isPlain(body.scope) ? body.scope : { kind: 'resume' },
        contentType: body.contentType,
        content,
        overflow: body.overflow === true,
        locks: body.locks,
        claims: body.claims,
        hasClaims: body.hasClaims === true
      })
      sendJson(res, 200, result)
    } catch (err) {
      if (err instanceof HttpError) {
        sendSkillFailure(res, Number(err.status) || 400, err.code || 'INVALID_REQUEST', err.message || '请求失败', err.extra || {}, { requestId: body.requestId || null })
        return
      }
      throw err
    }
  })

  router.add('POST', '/api/resumes/skill/run', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)
    const started = Date.now()
    const requestId = body && body.requestId ? body.requestId : null
    const meta = { requestId, skillId: null, baseRevision: null, baseHash: null }
    try {
      if (!isPlain(body)) throw new HttpError(400, 'INVALID_REQUEST', '请求体必须为对象')
      const skillId = typeof body.skillId === 'string' ? body.skillId.trim() : ''
      meta.skillId = skillId || null
      if (!skillId) throw new HttpError(400, 'INVALID_REQUEST', '缺少 skillId')
      if (skillId === 'S07') throw new HttpError(400, 'SKILL_NOT_ENABLED', 'S07 价值挖掘本轮未启用（先整理）')
      if (skillId === 'S08') throw new HttpError(400, 'SKILL_SCOPE_UNSUPPORTED', 'S08 个性化话术请走话术接口')
      if (!SKILL_IDS.includes(skillId)) throw new HttpError(400, 'INVALID_REQUEST', `未知 Skill：${skillId}`)
      if (!isPlain(body.scope)) throw new HttpError(400, 'INVALID_REQUEST', '缺少 scope')
      const resolved = resolveBase(body, store)
      meta.baseRevision = resolved.baseRevision
      meta.baseHash = resolved.baseHash
      const job = resolveJobForRun(body, store, skillId)
      const base = resolved.base
      let scope
      try {
        scope = normalizeScopeForSkills(body.scope, normalizeContentForSkills(base))
      } catch (err) {
        if (err instanceof SkillError) throw err
        throw new HttpError(400, 'INVALID_REQUEST', err && err.message ? err.message : 'scope 无效')
      }
      if (scope.kind === 'range' && (skillId === 'S03' || skillId === 'S04') && scope.multiItem) {
        throw new SkillError('ANCHOR_CROSS_SCOPE', `${skillId} 仅支持单条目/单字段范围，请改选整份或板块`)
      }
      const draftEngine = await getDraftEngine()
      const lockList = Array.isArray(body.locks) ? body.locks : []
      const overflow = body.overflow !== undefined ? body.overflow === true : (isPlain(body.pagination) ? Number(body.pagination.pageCount) > Number(body.pagination.targetPages || 1) : undefined)
      const aiStatus = await ai.getStatus()
      const offline = body.offline === true || !aiStatus || aiStatus.mode !== 'live'
      const mode = ['conservative', 'strategy'].includes(body.mode) ? body.mode : 'conservative'
      const instruction = typeof body.instruction === 'string' ? body.instruction : ''
      const claimsInput = body.claims || body.confirmedClaims || null
      const additionIntent = isPlain(body.additionIntent) ? body.additionIntent : null
      let result
      if (additionIntent) {
        // A3：新增/补充类指令只生成「拟补充草案」，不静默覆盖正文；用户确认后由草稿会话写入
        const localAdd = buildAdditionDraftLocal({ content: base, scope, job, instruction, baseRevision: resolved.baseRevision, baseHash: resolved.baseHash })
        let additionDraft = localAdd.additionDraft
        let suggestions = []
        let draftSource = 'local'
        let draftOffline = true
        let draftModel = null
        const draftWarnings = []
        if (offline) {
          draftWarnings.push('拟补充草案由本地规则确定性生成；请确认属实后再写入草稿')
        } else {
          try {
            const { system, user } = buildSkillPrompt(skillId, {
              content: base, scope, job, mode, instruction, locks: lockList, claims: claimsInput, additionIntent
            })
            const { timeout, maxTokens } = resolveOptimizeConfig(store, env || process.env)
            const modelResult = await ai.chat({
              task: `resume.skill.addition.${skillId}`,
              payload: {
                skillId, mode, scope, profile: stripPhotoForAI(base),
                ...(job ? { job } : {}), instruction, locks: lockList, additionIntent,
                ...(claimsInput ? { claims: claimsInput, confirmedClaims: claimsInput } : {})
              },
              system, user, json: true, timeout, maxTokens
            })
            if (!isPlain(modelResult)) throw new AIError('AI_BAD_RESPONSE', 'AI 未返回有效对象')
            suggestions = sanitizeSuggestions(modelResult.suggestions)
            const rawDraft = modelResult.additionDraft
            const draftText = typeof rawDraft === 'string'
              ? rawDraft
              : (isPlain(rawDraft) && typeof rawDraft.text === 'string' ? rawDraft.text : '')
            if (draftText && isAdditionDraftSafe(draftText, { instruction, content: base })) {
              additionDraft = { ...additionDraft, text: cleanStr(draftText, 600), source: 'live' }
              draftSource = 'live'
              draftOffline = false
              draftModel = aiStatus.textModel || null
            } else {
              draftWarnings.push('在线拟补充草案未通过安全校验，已回退本地规则草案，请确认属实后再写入草稿')
            }
          } catch (err) {
            if (!(err && (err.name === 'AIError' || err.isAIError))) throw err
            draftWarnings.push('在线拟补充草案生成失败，已回退本地规则草案，请确认属实后再写入草稿')
          }
        }
        const addSummary = `已生成拟补充草案（${additionDraft.targetLabel}），请确认属实后写入草稿`
        const addPatch = {
          patchId: 'patch_empty', skillId, baseRevision: resolved.baseRevision, baseHash: resolved.baseHash,
          scope, ops: [], summary: addSummary, source: draftSource, offline: draftOffline, createdAt: nowIso()
        }
        result = {
          skillId, status: 'no_change', source: draftSource, offline: draftOffline, model: draftModel,
          content: base, patch: addPatch,
          preview: { hasRealChange: false, summary: addSummary, diff: [], risks: draftWarnings, oneLineHint: addSummary },
          suggestions, warnings: draftWarnings, violations: [], additionDraft,
          stats: { rewrites: 0, reorders: 0, compressions: 0, removals: 0, skippedLocked: 0 },
          oneLineHint: addSummary
        }
      } else if (offline) {
        result = runSkillLocal({
          ...body,
          skillId,
          content: base,
          scope,
          job,
          locks: lockList,
          claims: claimsInput,
          confirmedClaims: claimsInput,
          baseRevision: resolved.baseRevision,
          baseHash: resolved.baseHash,
          overflow,
          mode,
          instruction
        }, {
          draft: draftEngine,
          tightenLayout: tightenLayoutOnce,
          now: nowIso()
        })
        result.source = 'local'
        result.offline = true
        result.aiMode = aiStatus ? aiStatus.mode : 'mock'
        result.offlineReason = body.offline === true ? 'local_requested' : 'no_key'
      } else {
        // 在线模型通道：只发送当前范围 + 岗位上下文，不含头像/Key/其他数据
        const { system, user } = buildSkillPrompt(skillId, {
          content: base, scope, job, mode, instruction, locks: lockList, claims: claimsInput
        })
        const { timeout, maxTokens } = resolveOptimizeConfig(store, env || process.env)
        const modelPayload = {
          skillId, mode, scope,
          profile: stripPhotoForAI(base),
          ...(job ? { job } : {}),
          instruction,
          locks: lockList,
          ...(claimsInput ? { claims: claimsInput, confirmedClaims: claimsInput } : {})
        }
        let modelResult
        try {
          modelResult = await ai.chat({ task: `resume.skill.${skillId}`, payload: modelPayload, system, user, json: true, timeout, maxTokens })
        } catch (err) {
          if (err && (err.name === 'AIError' || err.isAIError)) throw err
          throw new AIError('AI_BAD_RESPONSE', 'AI 服务调用失败')
        }
        if (!isPlain(modelResult)) throw new AIError('AI_BAD_RESPONSE', 'AI 未返回有效对象')
        if (skillId === 'S05') {
          // S05 以本地审计为基线，在线结果仅补充语义 finding
          const local = runSkillLocal({ ...body, skillId, content: base, scope, job, locks: lockList, baseRevision: resolved.baseRevision, baseHash: resolved.baseHash, mode, instruction }, { draft: draftEngine, tightenLayout: tightenLayoutOnce, now: nowIso() })
          const modelAudit = sanitizeAudit(modelResult.audit || modelResult, local.audit)
          const merged = mergeAudits(local.audit, modelAudit)
          const violations = merged.findings.filter((f) => f.severity === 'blocking')
          const warnings = merged.findings.filter((f) => f.severity === 'warning')
          result = {
            ...local,
            source: 'live', offline: false, model: aiStatus.textModel || null,
            audit: merged, violations, warnings,
            patch: { ...local.patch, source: 'live', offline: false },
            preview: { ...local.preview, risks: warnings }
          }
        } else {
          // 模型结果合并：结构保护字段缺失时用基线补齐；明确改动交给校验拦截
          let modelContent = modelResult
          if (scope.kind === 'resume' && isPlain(modelResult.content)) {
            modelContent = { ...modelResult, content: mergeProtectedDefaults(modelResult.content, base, skillId) }
          }
          const candidateRaw = applyModelResult(base, scope, modelContent)
          const filterLocked = isPlain(body.options) && body.options.filterLocked === true
          const { candidate, skippedLockedCount } = (filterLocked && lockList.length > 0)
            ? restoreLockedTargets(base, candidateRaw, lockList, draftEngine)
            : { candidate: candidateRaw, skippedLockedCount: 0 }
          const validation = validateSkillResult(base, candidate, {
            skillId, scope, locks: lockList, job, claims: claimsInput,
            allowRemove: body.allowRemove === true, allowLayout: skillId === 'S06',
            exportContext: body.exportContext === true
          })
          if (!validation.ok) {
            const first = validation.violations.find((v) => v.code === 'OUT_OF_SCOPE')
              || validation.violations.find((v) => v.code === 'FACT_VIOLATION')
              || validation.violations[0]
            throw new SkillError(first.code || 'FACT_VIOLATION', first.message || '模型结果未通过校验', { violations: validation.violations.slice(0, 10), reason: first.reason || null, skillId, retryable: true })
          }
          const after = normalizeContentForSkills(candidate)
          const same = JSON.stringify(normalizeContentForSkills(base)) === JSON.stringify(after)
          const warnings = [...validation.warnings]
          const suggestions = sanitizeSuggestions(modelResult.suggestions)
          const matrixFallback = skillId === 'S02' ? buildMatchMatrixForSkills(base, job) : null
          const matchMatrix = skillId === 'S02' ? sanitizeMatchMatrix(modelResult.matchMatrix, matrixFallback) : undefined
          if (skillId === 'S02' && matchMatrix) {
            for (const g of matchMatrix.hardGates || []) {
              if (g.status === 'unmet') warnings.push({ code: 'HARD_GATE_UNMET', message: `硬性门槛未满足：${g.requirement}`, severity: 'warning', path: 'matchMatrix.hardGates', quote: g.requirement, why: '硬性门槛不满足', fix: '谨慎投递或补充材料' })
              else if (g.status === 'unknown') warnings.push({ code: 'HARD_GATE_UNKNOWN', message: `硬性门槛待确认：${g.requirement}`, severity: 'warning', path: 'matchMatrix.hardGates', quote: g.requirement, why: '缺少决定性信息', fix: '人工确认' })
            }
          }
          let patchPreview
          if (same) {
            const direction = modelResult.noChange && typeof modelResult.noChange.direction === 'string'
              ? modelResult.noChange.direction
              : '当前范围内没有安全、有意义的改动；可改试其他范围或补充真实证据。'
            patchPreview = {
              patch: {
                patchId: 'patch_empty', skillId, baseRevision: resolved.baseRevision, baseHash: resolved.baseHash,
                scope, ops: [], summary: direction, source: 'live', offline: false, createdAt: nowIso()
              },
              preview: { hasRealChange: false, summary: direction, diff: [], risks: warnings, oneLineHint: direction }
            }
          } else {
            patchPreview = buildSkillPatchPreview(base, after, {
              skillId, scope, baseRevision: resolved.baseRevision, baseHash: resolved.baseHash,
              locks: lockList, risks: warnings, draft: draftEngine, now: nowIso()
            })
            patchPreview.patch.source = 'live'
            patchPreview.patch.offline = false
          }
          result = {
            skillId,
            status: patchPreview.preview.hasRealChange ? 'ok' : 'no_change',
            source: 'live', offline: false, model: aiStatus.textModel || null,
            content: after, patch: patchPreview.patch, preview: patchPreview.preview,
            suggestions, warnings, violations: [],
            ...(matchMatrix ? { matchMatrix } : {}),
            stats: {
              rewrites: patchPreview.preview.diff.filter((d) => d.kind === 'rewrite').length,
              reorders: patchPreview.preview.diff.filter((d) => d.kind === 'reorder').length,
              compressions: 0, removals: 0, skippedLocked: skippedLockedCount
            },
            oneLineHint: patchPreview.preview.hasRealChange ? null : patchPreview.preview.oneLineHint
          }
        }
      }
      const response = {
        requestId,
        skillId,
        status: result.status,
        source: result.source,
        offline: Boolean(result.offline),
        model: result.model || (result.source === 'live' ? (aiStatus && aiStatus.textModel) || null : null),
        baseRevision: resolved.baseRevision,
        baseHash: resolved.baseHash,
        scope,
        patch: result.patch,
        preview: result.preview,
        suggestions: result.suggestions || [],
        warnings: result.warnings || [],
        violations: result.violations || [],
        timing: { elapsedMs: Math.max(0, Date.now() - started) },
        createdAt: nowIso(),
        ...(result.matchMatrix ? { matchMatrix: result.matchMatrix } : {}),
        ...(result.audit ? { audit: result.audit } : {}),
        ...(result.stats ? { stats: result.stats } : {}),
        ...(result.offlineReason ? { offlineReason: result.offlineReason } : {}),
        ...(result.oneLineHint ? { oneLineHint: result.oneLineHint } : {}),
        ...(result.additionDraft ? { additionDraft: result.additionDraft } : {})
      }
      sendJson(res, 200, response)
    } catch (err) {
      if (handleRouteError(res, err, meta)) return
      throw err
    }
  })
}

function restoreLockedTargets(baseInput, candInput, locks, draftEngine) {
  const b = normalizeContentForSkills(baseInput)
  const c = JSON.parse(JSON.stringify(candInput))
  let skippedLockedCount = 0
  const isLockedFn = draftEngine && typeof draftEngine.isLocked === 'function' ? draftEngine.isLocked : null
  const hitLock = (anchor) => {
    if (isLockedFn) return Boolean(isLockedFn(anchor, locks, { content: b }).locked)
    return false
  }
  // 1) summary lines
  const bSum = String(b.basic?.summary || '').split('\n')
  const cSum = String(c.basic?.summary || '').split('\n')
  let sumChanged = false
  for (let i = 0; i < Math.min(bSum.length, cSum.length); i += 1) {
    if (bSum[i] !== cSum[i] && hitLock({ kind: 'field', targetId: `summary:${i}`, sectionId: 'summary', field: 'summary', lineIndex: i })) {
      cSum[i] = bSum[i]; sumChanged = true; skippedLockedCount += 1
    }
  }
  if (sumChanged && c.basic) c.basic.summary = cSum.join('\n')
  // 2) items bullets（逐行检查，item/section 锁同样会在行级命中，不会误把同条目未锁定的其他行一起回退）
  const bItems = Array.isArray(b.items) ? b.items : []
  const cItems = Array.isArray(c.items) ? c.items : []
  for (let idx = 0; idx < bItems.length; idx += 1) {
    const bi = bItems[idx]
    const ci = cItems.find((x) => x && x.id === bi.id) || cItems[idx]
    if (!bi || !ci || !Array.isArray(bi.bullets) || !Array.isArray(ci.bullets)) continue
    for (let li = 0; li < Math.min(bi.bullets.length, ci.bullets.length); li += 1) {
      if (bi.bullets[li] !== ci.bullets[li] && hitLock({ kind: 'field', targetId: `item:${bi.id}:bullets:${li}`, itemId: bi.id, sectionId: bi.type, field: 'bullets', lineIndex: li })) {
        ci.bullets[li] = bi.bullets[li]; skippedLockedCount += 1
      }
    }
  }
  // 3) customSections lines & items bullets
  const bSecs = Array.isArray(b.customSections) ? b.customSections : []
  const cSecs = Array.isArray(c.customSections) ? c.customSections : []
  for (const bs of bSecs) {
    const cs = cSecs.find((x) => x && x.id === bs.id)
    if (!cs) continue
    if (Array.isArray(bs.lines) && Array.isArray(cs.lines)) {
      for (let li = 0; li < Math.min(bs.lines.length, cs.lines.length); li += 1) {
        if (bs.lines[li] !== cs.lines[li] && hitLock({ kind: 'field', targetId: `customsec:${bs.id}:line:${li}`, sectionId: `custom:${bs.id}`, field: 'lines', lineIndex: li })) {
          cs.lines[li] = bs.lines[li]; skippedLockedCount += 1
        }
      }
    }
    if (Array.isArray(bs.items) && Array.isArray(cs.items)) {
      for (const bi of bs.items) {
        const ci = cs.items.find((x) => x && x.id === bi.id)
        if (!ci || !Array.isArray(bi.bullets) || !Array.isArray(ci.bullets)) continue
        for (let li = 0; li < Math.min(bi.bullets.length, ci.bullets.length); li += 1) {
          if (bi.bullets[li] !== ci.bullets[li] && hitLock({ kind: 'field', targetId: `customsec:${bs.id}:item:${bi.id}:bullets:${li}`, itemId: bi.id, sectionId: `custom:${bs.id}`, field: 'bullets', lineIndex: li })) {
            ci.bullets[li] = bi.bullets[li]; skippedLockedCount += 1
          }
        }
      }
    }
  }
  return { candidate: c, skippedLockedCount }
}

function mergeAudits(localAudit, modelAudit) {
  const findings = []
  const seen = new Set()
  const add = (f) => {
    const k = `${f.code}|${f.path || ''}|${cleanStr(f.quote || '', 60)}`
    if (seen.has(k)) return
    seen.add(k); findings.push(f)
  }
  for (const f of (localAudit && localAudit.findings) || []) add(f)
  for (const f of (modelAudit && modelAudit.findings) || []) add(f)
  const blocking = findings.filter((f) => f.severity === 'blocking').length
  const warning = findings.filter((f) => f.severity === 'warning').length
  const info = findings.filter((f) => f.severity === 'info').length
  return {
    ok: blocking === 0,
    findings,
    counts: { blocking, warning, info },
    summary: findings.length ? `发现 ${findings.length} 项事实风险，请查看` : '未发现事实风险'
  }
}

export default { register }

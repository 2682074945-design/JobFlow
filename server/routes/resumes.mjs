// 简历路由：文件导入、AI 结构化/优化（不落库）、简历版本 CRUD
import { readJson, sendJson, HttpError } from '../http-utils.mjs'
import { AIError } from '../ai.mjs'
import { extractResumeText, detectImageImport } from '../parsers.mjs'
import { extractImageFilePhotoCandidate, photoResultFromCandidates } from '../photo-extract.mjs'
import {
  createId,
  nowIso,
  normalizeContent,
  normalizeProfile,
  RESUME_KINDS,
  contentHash,
  normalizeResumeRevision,
  appendResumeHistory,
  presentResume
} from '../../packages/shared/model.mjs'
import {
  VISION_REQUIRED_MESSAGE,
  buildVisionMessages,
  summarizeVisionError,
  visionUnavailableMessage
} from '../../packages/resume/vision.mjs'
import { stripPhotoForAI, restoreMediaFields, checkFactConstraints, checkFormatConstraints } from '../../packages/resume/rules.mjs'
import { mockRespond } from '../../packages/ai/mock/index.mjs'
import { parseResumeLocal } from '../../packages/resume/local-parser.mjs'
import { autoFitLayoutForProfile, hasResumeContent } from '../../packages/resume/layout.mjs'
import { validateProfileInput } from './profile.mjs'

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

const DEFAULT_OPTIMIZE_TIMEOUT_MS = 150000
const DEFAULT_OPTIMIZE_MAX_TOKENS = 4096

export function resolveOptimizeConfig(store, env = process.env) {
  let stored = {}
  try {
    const raw = store && typeof store.getSettings === 'function' ? store.getSettings() : null
    if (raw && typeof raw === 'object' && typeof raw.then !== 'function') stored = raw
  } catch {
    stored = {}
  }
  const rawTimeout = stored.optimizeTimeoutMs ?? env.JOBFLOW_OPTIMIZE_TIMEOUT_MS ?? env.QWEN_OPTIMIZE_TIMEOUT_MS
  const rawMaxTokens = stored.optimizeMaxTokens ?? env.JOBFLOW_OPTIMIZE_MAX_TOKENS
  const timeoutNum = Number(rawTimeout)
  const timeout = Number.isFinite(timeoutNum) && timeoutNum > 0
    ? Math.min(600000, Math.max(15000, Math.round(timeoutNum)))
    : DEFAULT_OPTIMIZE_TIMEOUT_MS
  const maxTokensNum = Number(rawMaxTokens)
  const maxTokens = Number.isFinite(maxTokensNum) && maxTokensNum > 0
    ? Math.min(16384, Math.max(512, Math.round(maxTokensNum)))
    : DEFAULT_OPTIMIZE_MAX_TOKENS
  return { timeout, maxTokens }
}

function hasOptimizeContent(raw) {
  if (!isPlainObject(raw)) return false
  if (isPlainObject(raw.basic)) return true
  if (Array.isArray(raw.items) || Array.isArray(raw.skills)) return true
  return false
}

function normalizeChanges(value) {
  if (!Array.isArray(value)) return []
  return value
    .filter((c) => isPlainObject(c))
    .map((c) => ({
      section: typeof c.section === 'string' ? c.section : '',
      before: typeof c.before === 'string' ? c.before : (c.before === undefined || c.before === null ? '' : String(c.before)),
      after: typeof c.after === 'string' ? c.after : (c.after === undefined || c.after === null ? '' : String(c.after)),
      reason: typeof c.reason === 'string' ? c.reason : ''
    }))
    .slice(0, 200)
}

async function aiSource(ai) {
  try {
    const status = await ai.getStatus()
    return status && status.mode === 'live' ? 'live' : 'mock'
  } catch {
    return 'mock'
  }
}

function buildStructureMessages(text) {
  const system = [
    '你是严谨的中文简历结构化引擎。只提取和整理用户原文中的信息，不编造单位、学校、时间、职位、技能、结果或数字。',
    '只返回合法 JSON，不要输出任何解释文字或 Markdown。'
  ].join('')
  const user = [
    '请把下面的简历纯文本结构化为 JSON，输出格式必须为：',
    '{"profile":{"basic":{"name":"","title":"","email":"","phone":"","location":"","summary":""},"customFields":[{"label":"","value":""}],"skills":["技能"],"items":[{"id":"item_1","type":"education","title":"专业或项目/岗位名称","org":"学校或公司","role":"学历或岗位角色","start":"2019.09","end":"2023.06","bullets":["原文要点"],"tags":[]}]}}',
    '规则：',
    '1. type 只能是 education（教育）、experience（工作/实习/校园经历）、project（项目）之一。',
    '2. 原文中「个人情况 / 基本信息 / 个人信息」等页头字段必须逐项保留：已知字段（姓名、求职意向、电话、邮箱、所在地）放入 basic；其余字段（如性别、出生年月、政治面貌、籍贯、期望薪资等）按原文顺序逐项放入 customFields 数组的 label/value，不得合并、遗漏或改写。缺失字段一律用空字符串或空数组，不得猜测。',
    '3. basic.summary 只在原文有自我评价/个人简介/个人优势时填写；原文分条的个人优势必须每条一行用 \\n 保留，不得合并成一条；summary 缺失时用空字符串。',
    '4. bullets 尽量保留原文措辞，每条一行并按原文顺序保留，不要添加原文没有的数字或成果；items 保持原文出现顺序。',
    '5. skills 只列原文出现过的技能或工具。',
    '6. 日期尽量规范为 YYYY.MM 或 YYYY，结束时间可用「至今」。',
    '简历原文：',
    String(text || '').slice(0, 20000)
  ].join('\n')
  return { system, user }
}

function buildOptimizeMessages({ profile, mode, job }) {
  const modeLabel = mode === 'aggressive' ? '策略优化（更强调成果与关键词）' : '保守优化（保持事实，仅润色措辞、调整顺序）'
  const system = [
    '你是资深中文简历优化顾问。你只能基于用户已有的事实做重组、强调、措辞优化，严禁编造不存在的公司、学校、项目、技能、证书、数字或成果。',
    '缺失但重要的内容请用 [建议补充：...] 标记或在 changes 中说明，不要直接写入虚构信息；输出必须改动或说明，不得返回空 changes。',
    '若输入文本包含 [[重点]]、[[b:...]]、[[u:...]]、[[bu:...]]、[[h:...]] 等行内格式标记，请原样保留这些标记（旧 [[重点]] 兼容表示加粗+下划线；[[b:...]] 加粗；[[u:...]] 下划线；[[bu:...]] 重点（深色加粗+下划线）；[[h:...]] 小标题（主题蓝加粗并自动留空），不要改写标记文字或丢失角色，不要输出其他 markdown。',
    '只返回合法 JSON，不要输出任何解释文字或 Markdown。'
  ].join('')
  const jobPart = job
    ? `目标岗位信息（供参考，可适当强调相关既有事实，但不得虚构）：\n${JSON.stringify({
      title: job.title || '',
      company: job.company || '',
      parsed: job.parsed || {},
      jdText: String(job.jdText || '').slice(0, 3000)
    }, null, 2)}\n`
    : ''
  const user = [
    `请对以下简历内容进行「${modeLabel}」，输出格式必须为：`,
    '{"name":"优化后的简历名称","content":{"basic":{"name":"","title":"","email":"","phone":"","location":"","summary":""},"customFields":[{"label":"","value":""}],"skills":[],"items":[{"id":"保持原 id","type":"education|experience|project","title":"","org":"","role":"","start":"","end":"","bullets":[],"tags":[]}]},"changes":[{"section":"summary|skills|bullets|items|suggestions","before":"修改前原文","after":"修改后内容","reason":"中文说明理由"}]}',
    '规则：',
    '1. 不得新增经历条目，不得修改已有条目的单位/学校、职位、时间等事实字段，不得删除原有技能。',
    '2. basic 与 customFields 中的页头信息（姓名、联系方式、性别、出生年月、政治面貌等）必须完整保留原字段与原顺序，不得删除或改写；summary 原有的分条换行需要用 \\n 保留。',
    '3. 可以调整 summary、要点措辞与顺序、技能顺序；每条 change 要说明处理理由。',
    '4. 需要用户补充但原文没有的内容，用 [建议补充：...] 标记，不得编造数字。',
    jobPart,
    '当前简历 JSON：',
    JSON.stringify(normalizeProfile(stripPhotoForAI(profile)), null, 2).slice(0, 16000)
  ].filter(Boolean).join('\n')
  return { system, user }
}

export function register(router, ctx) {
  const { store, ai, env } = ctx

  // 文件导入（txt/md/json/docx/pdf/图片简历 或直接粘贴文本）
  router.add('POST', '/api/resumes/import', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)

    // 图片简历：需 live 模式 + 视觉模型；mock 或缺少视觉能力时直接拒绝，不调用 mock AI
    const image = detectImageImport({ filename: body.filename, base64: body.base64 })
    if (image) {
      let status = null
      try {
        status = await ai.getStatus()
      } catch {
        status = null
      }
      const visionReady = Boolean(
        status &&
        status.mode === 'live' &&
        status.caps &&
        status.caps.vision === true &&
        String(status.visionModel || '').trim()
      )
      if (!visionReady) {
        throw new HttpError(400, 'VISION_REQUIRED', VISION_REQUIRED_MESSAGE)
      }

      const { system, user } = buildVisionMessages({ dataUrl: image.dataUrl })
      let result
      try {
        result = await ai.chat({
          task: 'resume.vision',
          payload: { filename: image.filename },
          system,
          user,
          json: true
        })
      } catch (err) {
        let secret = ''
        try {
          const settings = store.getSettings()
          secret = settings && typeof settings.apiKey === 'string' ? settings.apiKey : ''
        } catch {
          secret = ''
        }
        throw new HttpError(400, 'VISION_UNAVAILABLE', visionUnavailableMessage(summarizeVisionError(err, secret)))
      }

      const rawProfile = isPlainObject(result) && isPlainObject(result.profile)
        ? result.profile
        : (isPlainObject(result) && (result.basic !== undefined || result.skills !== undefined || result.items !== undefined) ? result : null)
      if (!rawProfile) {
        throw new HttpError(
          400,
          'VISION_UNAVAILABLE',
          visionUnavailableMessage('视觉模型未返回有效的简历结构（缺少 profile）')
        )
      }
      const profile = normalizeProfile(rawProfile)
      if (hasResumeContent(profile)) profile.layout = autoFitLayoutForProfile(profile)
      let imageBuffer = null
      try {
        imageBuffer = Buffer.from(image.dataUrl.split(',')[1] || '', 'base64')
      } catch {
        imageBuffer = null
      }
      const photoInfo = photoResultFromCandidates(
        imageBuffer ? extractImageFilePhotoCandidate(imageBuffer, image.mime, image.filename) : []
      )
      sendJson(res, 200, {
        filename: image.filename,
        kind: 'image',
        text: '（已从图片简历识别）',
        chars: 0,
        profile,
        ...photoInfo
      })
      return
    }

    const result = await extractResumeText({
      filename: body.filename,
      text: body.text,
      base64: body.base64
    })
    sendJson(res, 200, result)
  })

  // AI 简历结构化（不落库）
  router.add('POST', '/api/resumes/structure', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text) throw new HttpError(400, 'VALIDATION_ERROR', '请提供简历文本（text）')
    if (text.length > 60000) throw new HttpError(400, 'VALIDATION_ERROR', '简历文本过长（最多 60000 字符）')
    // 普通导入默认本机确定性解析：不调用在线模型、不上传简历文本。
    const parsed = parseResumeLocal({
      text,
      layout: isPlainObject(body.layout) ? body.layout : undefined
    })
    const profile = normalizeProfile(parsed.profile)
    if (hasResumeContent(profile)) profile.layout = autoFitLayoutForProfile(profile)
    const statusSource = await aiSource(ai)
    sendJson(res, 200, {
      profile,
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
      source: statusSource === 'live' ? 'local' : 'mock'
    })
  })

  // AI 简历优化（不落库）
  router.add('POST', '/api/resumes/optimize', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)
    if (!isPlainObject(body.profile)) {
      throw new HttpError(400, 'VALIDATION_ERROR', '请提供 profile 对象')
    }
    validateProfileInput(body.profile)
    const mode = body.mode === undefined || body.mode === null || body.mode === '' ? 'conservative' : body.mode
    if (mode !== 'conservative' && mode !== 'aggressive') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'mode 必须为 conservative 或 aggressive')
    }
    let job = null
    if (body.jobId !== undefined && body.jobId !== null && body.jobId !== '') {
      if (typeof body.jobId !== 'string') throw new HttpError(400, 'VALIDATION_ERROR', 'jobId 必须为字符串')
      const jobs = store.getSection('jobs')
      job = jobs.find((j) => j && j.id === body.jobId) || null
      if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', '关联的岗位不存在')
    }
    if (body.local !== undefined && typeof body.local !== 'boolean') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'local 必须为布尔值')
    }
    const sourceProfile = normalizeProfile(body.profile)
    const aiProfile = stripPhotoForAI(sourceProfile)
    const payload = { profile: aiProfile, mode }
    if (job) payload.job = job
    const { system, user } = buildOptimizeMessages({ profile: aiProfile, mode, job })
    const useLocal = body.local === true
    let result
    if (useLocal) {
      // 本地规则降级：不联网、不调用模型，复用确定性本地优化规则
      result = mockRespond('resume.optimize', payload)
    } else {
      const { timeout, maxTokens } = resolveOptimizeConfig(store, env || process.env)
      result = await ai.chat({ task: 'resume.optimize', payload, system, user, json: true, timeout, maxTokens })
    }
    if (!isPlainObject(result)) {
      throw new AIError('AI_BAD_RESPONSE', 'AI 未返回有效的优化结果', 502)
    }
    const rawContent = isPlainObject(result.content) ? result.content : (isPlainObject(result.profile) ? result.profile : null)
    if (!hasOptimizeContent(rawContent)) {
      throw new AIError('AI_BAD_RESPONSE', 'AI 未返回有效的优化简历内容（缺少 content/basic/items）', 502)
    }
    const content = restoreMediaFields(rawContent, sourceProfile)
    const factCheck = checkFactConstraints(sourceProfile, content)
    if (!factCheck.ok) {
      throw new AIError('AI_FACT_VIOLATION', `AI 优化结果未通过事实约束检查：${factCheck.violations.slice(0, 3).join('；')}`, 502)
    }
    const formatCheck = checkFormatConstraints(sourceProfile, content)
    if (!formatCheck.ok) {
      throw new AIError('AI_FORMAT_LOST', `AI 优化结果丢失或改动了小标题/重点等格式角色：${formatCheck.violations.slice(0, 3).join('；')}`, 502)
    }
    const name = typeof result.name === 'string' && result.name.trim()
      ? result.name.trim().slice(0, 100)
      : `${content.basic.name || '我的'}简历 · ${mode === 'aggressive' ? '策略优化版' : '保守优化版'}`
    const changes = normalizeChanges(result.changes)
    const source = useLocal ? 'local' : await aiSource(ai)
    sendJson(res, 200, { name, content, changes, source, local: useLocal })
  })

  // 简历列表
  router.add('GET', '/api/resumes', async (req, res) => {
    sendJson(res, 200, { resumes: store.getSection('resumes').map(presentResume) })
  })

  // 新建简历
  router.add('POST', '/api/resumes', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)
    const kind = body.kind === undefined || body.kind === null || body.kind === '' ? 'master' : body.kind
    if (typeof kind !== 'string' || !RESUME_KINDS.includes(kind)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'kind 必须为 master、tailored 或 optimized')
    }
    if (body.content !== undefined && body.content !== null) {
      validateProfileInput(body.content, 'content')
    }
    if (body.changes !== undefined && !Array.isArray(body.changes)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'changes 必须为数组')
    }
    if (body.name !== undefined && body.name !== null && typeof body.name !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'name 必须为字符串')
    }
    if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'note 必须为字符串')
    }
    if (body.jobId !== undefined && body.jobId !== null && body.jobId !== '' && typeof body.jobId !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'jobId 必须为字符串或 null')
    }
    if (body.parentResumeId !== undefined && body.parentResumeId !== null && typeof body.parentResumeId !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'parentResumeId 必须为字符串或 null')
    }
    if (body.sourceRevision !== undefined && body.sourceRevision !== null && (!Number.isInteger(body.sourceRevision) || body.sourceRevision < 1)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'sourceRevision 必须为大于等于 1 的整数或 null')
    }
    const now = nowIso()
    const content = normalizeContent(body.content || {})
    const resume = {
      id: createId('res'),
      name: typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 100) : '未命名简历',
      kind,
      jobId: typeof body.jobId === 'string' && body.jobId.trim() ? body.jobId.trim() : null,
      content,
      changes: normalizeChanges(body.changes),
      note: typeof body.note === 'string' ? body.note.slice(0, 2000) : '',
      revision: 1,
      contentHash: contentHash(content),
      history: [],
      ...(body.parentResumeId !== undefined ? { parentResumeId: body.parentResumeId } : {}),
      ...(body.sourceRevision !== undefined ? { sourceRevision: body.sourceRevision } : {}),
      createdAt: now,
      updatedAt: now
    }
    const resumes = store.getSection('resumes')
    resumes.push(resume)
    store.setSection('resumes', resumes)
    sendJson(res, 200, { resume: presentResume(resume) })
  })

  // 更新简历
  router.add('PUT', '/api/resumes/:id', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)
    const resumes = store.getSection('resumes')
    const index = resumes.findIndex((r) => r && r.id === req.params.id)
    if (index < 0) throw new HttpError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除')
    const current = resumes[index]
    const next = { ...current }
    const currentRevision = normalizeResumeRevision(current.revision)
    if (body.expectedRevision !== undefined && body.expectedRevision !== null) {
      if (!Number.isInteger(body.expectedRevision) || body.expectedRevision < 1) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'expectedRevision 必须为大于等于 1 的整数')
      }
      if (body.expectedRevision !== currentRevision) {
        throw new HttpError(409, 'STALE_REVISION', '简历已被更新，请刷新或另存为新版本后再保存', {
          currentRevision,
          currentContentHash: contentHash(current.content || {})
        })
      }
    }
    if (body.parentResumeId !== undefined && body.parentResumeId !== null && typeof body.parentResumeId !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'parentResumeId 必须为字符串或 null')
    }
    if (body.sourceRevision !== undefined && body.sourceRevision !== null && (!Number.isInteger(body.sourceRevision) || body.sourceRevision < 1)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'sourceRevision 必须为大于等于 1 的整数或 null')
    }
    let historyNext = Array.isArray(current.history) ? current.history : []
    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || !body.name.trim()) {
        throw new HttpError(400, 'VALIDATION_ERROR', '简历名称不能为空')
      }
      next.name = body.name.trim().slice(0, 100)
    }
    if (body.content !== undefined) {
      validateProfileInput(body.content, 'content')
      const hasPhoto =
        isPlainObject(body.content.basic) && Object.prototype.hasOwnProperty.call(body.content.basic, 'photo')
      const hasLayout = Object.prototype.hasOwnProperty.call(body.content, 'layout')
      const hasCustomFields = Object.prototype.hasOwnProperty.call(body.content, 'customFields')
      const hasSkillLines = Object.prototype.hasOwnProperty.call(body.content, 'skillLines')
      const hasCustomSections = Object.prototype.hasOwnProperty.call(body.content, 'customSections')
      const hasSectionOrder = Object.prototype.hasOwnProperty.call(body.content, 'sectionOrder')
      const hasSectionTitles = Object.prototype.hasOwnProperty.call(body.content, 'sectionTitles')
      const hasLinks = Object.prototype.hasOwnProperty.call(body.content, 'links')
      const normalized = normalizeContent(body.content)
      if (!hasPhoto || !hasLayout || !hasCustomFields || !hasSkillLines || !hasCustomSections || !hasSectionOrder || !hasSectionTitles || !hasLinks) {
        const existing = normalizeContent(current.content || {})
        if (!hasPhoto) normalized.basic.photo = existing.basic.photo
        if (!hasLayout) normalized.layout = existing.layout
        if (!hasCustomFields) normalized.customFields = existing.customFields
        if (!hasSkillLines) normalized.skillLines = existing.skillLines
        if (!hasCustomSections) normalized.customSections = existing.customSections
        if (!hasSectionOrder) normalized.sectionOrder = existing.sectionOrder
        if (!hasSectionTitles) normalized.sectionTitles = existing.sectionTitles
        if (!hasLinks) normalized.links = existing.links
      }
      if (contentHash(normalized) !== contentHash(current.content || {})) {
        historyNext = appendResumeHistory(current.history, {
          createdAt: nowIso(),
          label: '保存前快照',
          reason: typeof body.historyReason === 'string' && body.historyReason.trim() ? body.historyReason.trim().slice(0, 80) : 'update-current',
          content: normalizeContent(current.content || {})
        })
      }
      next.content = normalized
    }
    if (body.note !== undefined) {
      if (typeof body.note !== 'string') throw new HttpError(400, 'VALIDATION_ERROR', 'note 必须为字符串')
      next.note = body.note.slice(0, 2000)
    }
    if (body.changes !== undefined) {
      if (!Array.isArray(body.changes)) throw new HttpError(400, 'VALIDATION_ERROR', 'changes 必须为数组')
      next.changes = normalizeChanges(body.changes)
    }
    if (body.jobId !== undefined) {
      if (body.jobId !== null && typeof body.jobId !== 'string') {
        throw new HttpError(400, 'VALIDATION_ERROR', 'jobId 必须为字符串或 null')
      }
      next.jobId = body.jobId === null ? null : (body.jobId.trim() || null)
    }
    if (body.parentResumeId !== undefined) next.parentResumeId = body.parentResumeId
    if (body.sourceRevision !== undefined) next.sourceRevision = body.sourceRevision
    next.id = current.id
    next.kind = current.kind
    next.revision = currentRevision + 1
    next.history = historyNext
    next.contentHash = contentHash(next.content || {})
    next.createdAt = current.createdAt
    next.updatedAt = nowIso()
    resumes[index] = next
    store.setSection('resumes', resumes)
    sendJson(res, 200, { resume: presentResume(next) })
  })

  // 删除简历
  router.add('DELETE', '/api/resumes/:id', async (req, res) => {
    const resumes = store.getSection('resumes')
    const index = resumes.findIndex((r) => r && r.id === req.params.id)
    if (index < 0) throw new HttpError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除')
    resumes.splice(index, 1)
    store.setSection('resumes', resumes)
    sendJson(res, 200, { ok: true })
  })
}

export default { register }

// 简历路由：文件导入、AI 结构化/优化（不落库）、简历版本 CRUD
import { readJson, sendJson, HttpError } from '../http-utils.mjs'
import { AIError } from '../ai.mjs'
import { extractResumeText, detectImageImport } from '../parsers.mjs'
import {
  createId,
  nowIso,
  normalizeContent,
  normalizeProfile,
  RESUME_KINDS
} from '../../packages/shared/model.mjs'
import {
  VISION_REQUIRED_MESSAGE,
  buildVisionMessages,
  summarizeVisionError,
  visionUnavailableMessage
} from '../../packages/resume/vision.mjs'
import { stripPhotoForAI, restoreMediaFields } from '../../packages/resume/rules.mjs'
import { validateProfileInput } from './profile.mjs'

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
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
    '{"profile":{"basic":{"name":"","title":"","email":"","phone":"","location":"","summary":""},"skills":["技能"],"items":[{"id":"item_1","type":"education","title":"专业或项目/岗位名称","org":"学校或公司","role":"学历或岗位角色","start":"2019.09","end":"2023.06","bullets":["原文要点"],"tags":[]}]}}',
    '规则：',
    '1. type 只能是 education（教育）、experience（工作/实习/校园经历）、project（项目）之一。',
    '2. basic.summary 只在原文有自我评价/个人简介时填写；缺失字段一律用空字符串，不得猜测。',
    '3. bullets 尽量保留原文措辞，每条一行，不要添加原文没有的数字或成果。',
    '4. skills 只列原文出现过的技能或工具。',
    '5. 日期尽量规范为 YYYY.MM 或 YYYY，结束时间可用「至今」。',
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
    '若输入文本包含 [[重点]] 标记，请在改写结果中保留对应强调标记，不要输出其他 markdown。',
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
    '{"name":"优化后的简历名称","content":{"basic":{"name":"","title":"","email":"","phone":"","location":"","summary":""},"skills":[],"items":[{"id":"保持原 id","type":"education|experience|project","title":"","org":"","role":"","start":"","end":"","bullets":[],"tags":[]}]},"changes":[{"section":"summary|skills|bullets|items|suggestions","before":"修改前原文","after":"修改后内容","reason":"中文说明理由"}]}',
    '规则：',
    '1. 不得新增经历条目，不得修改已有条目的单位/学校、职位、时间等事实字段，不得删除原有技能。',
    '2. 可以调整 summary、要点措辞与顺序、技能顺序；每条 change 要说明处理理由。',
    '3. 需要用户补充但原文没有的内容，用 [建议补充：...] 标记，不得编造数字。',
    jobPart,
    '当前简历 JSON：',
    JSON.stringify(normalizeProfile(stripPhotoForAI(profile)), null, 2).slice(0, 16000)
  ].filter(Boolean).join('\n')
  return { system, user }
}

export function register(router, ctx) {
  const { store, ai } = ctx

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
      sendJson(res, 200, {
        filename: image.filename,
        kind: 'image',
        text: '（已从图片简历识别）',
        chars: 0,
        profile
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
    const { system, user } = buildStructureMessages(text)
    const result = await ai.chat({ task: 'resume.structure', payload: { text }, system, user, json: true })
    const rawProfile = isPlainObject(result) && isPlainObject(result.profile)
      ? result.profile
      : (isPlainObject(result) && (result.basic !== undefined || result.skills !== undefined || result.items !== undefined) ? result : null)
    if (!rawProfile) throw new AIError('AI_BAD_RESPONSE', 'AI 未返回有效的结构化简历（缺少 profile）', 502)
    const profile = normalizeProfile(rawProfile)
    sendJson(res, 200, { profile, source: await aiSource(ai) })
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
    const sourceProfile = normalizeProfile(body.profile)
    const aiProfile = stripPhotoForAI(sourceProfile)
    const payload = { profile: aiProfile, mode }
    if (job) payload.job = job
    const { system, user } = buildOptimizeMessages({ profile: aiProfile, mode, job })
    const result = await ai.chat({ task: 'resume.optimize', payload, system, user, json: true })
    if (!isPlainObject(result)) {
      throw new AIError('AI_BAD_RESPONSE', 'AI 未返回有效的优化结果', 502)
    }
    const rawContent = isPlainObject(result.content) ? result.content : (isPlainObject(result.profile) ? result.profile : null)
    if (!rawContent) throw new AIError('AI_BAD_RESPONSE', 'AI 未返回优化后的简历内容', 502)
    const content = restoreMediaFields(rawContent, sourceProfile)
    const name = typeof result.name === 'string' && result.name.trim()
      ? result.name.trim().slice(0, 100)
      : `${content.basic.name || '我的'}简历 · ${mode === 'aggressive' ? '策略优化版' : '保守优化版'}`
    const changes = normalizeChanges(result.changes)
    sendJson(res, 200, { name, content, changes, source: await aiSource(ai) })
  })

  // 简历列表
  router.add('GET', '/api/resumes', async (req, res) => {
    sendJson(res, 200, { resumes: store.getSection('resumes') })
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
    const now = nowIso()
    const resume = {
      id: createId('res'),
      name: typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 100) : '未命名简历',
      kind,
      jobId: typeof body.jobId === 'string' && body.jobId.trim() ? body.jobId.trim() : null,
      content: normalizeContent(body.content || {}),
      changes: normalizeChanges(body.changes),
      note: typeof body.note === 'string' ? body.note.slice(0, 2000) : '',
      createdAt: now,
      updatedAt: now
    }
    const resumes = store.getSection('resumes')
    resumes.push(resume)
    store.setSection('resumes', resumes)
    sendJson(res, 200, { resume })
  })

  // 更新简历
  router.add('PUT', '/api/resumes/:id', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)
    const resumes = store.getSection('resumes')
    const index = resumes.findIndex((r) => r && r.id === req.params.id)
    if (index < 0) throw new HttpError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除')
    const current = resumes[index]
    const next = { ...current }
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
      const normalized = normalizeContent(body.content)
      if (!hasPhoto || !hasLayout) {
        const existing = normalizeContent(current.content || {})
        if (!hasPhoto) normalized.basic.photo = existing.basic.photo
        if (!hasLayout) normalized.layout = existing.layout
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
    next.id = current.id
    next.kind = current.kind
    next.createdAt = current.createdAt
    next.updatedAt = nowIso()
    resumes[index] = next
    store.setSection('resumes', resumes)
    sendJson(res, 200, { resume: next })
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

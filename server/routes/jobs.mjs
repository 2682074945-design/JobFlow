// 岗位中心路由：解析 JD、岗位 CRUD、岗位匹配分析、定制简历与打招呼话术
import { HttpError, readJson } from '../http-utils.mjs';
import { createId, nowIso, normalizeProfile, hasTailoredResume, JOB_STATUSES, contentHash, presentResume } from '../../packages/shared/model.mjs';
import {
  parseJobFields,
  parseJobFieldsLocal,
  analyzeJob,
  generateGreeting,
  reviseGreeting,
  mergeGreetingProfile,
  tailorResume
} from '../../packages/jobs/index.mjs';
import {
  parseGreetingTemplate,
  fillGreetingTemplate,
  validateFilledGreeting,
  validateTemplateStructure,
  normalizeTemplateSegments,
  computePreviewHash,
  DEFAULT_TEMPLATE_ID,
  DEFAULT_GREETING_TEMPLATE,
  cloneValue as cloneGreetingValue
} from '../../packages/jobs/greeting-template.mjs';
import {
  JOB_VISION_REQUIRED_MESSAGE,
  UNSUPPORTED_IMAGE_MESSAGE,
  detectJobImage,
  buildJobVisionMessages,
  normalizeJobVisionFields,
  hasJobVisionFields,
  summarizeJobVisionError,
  jobVisionUnavailableMessage
} from '../../packages/jobs/vision.mjs';

const PRIORITIES = ['high', 'medium', 'low'];
const SOURCES = ['manual', 'paste', 'extension', 'demo'];

async function bodyOf(req) {
  const body = req && req.body;
  if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  if (!req || typeof req.on !== 'function') return {};
  const parsed = await readJson(req);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function pathParam(req, third, key) {
  if (req && req.params && typeof req.params === 'object' && req.params[key] !== undefined) return req.params[key];
  if (third && typeof third === 'object' && third[key] !== undefined) return third[key];
  return '';
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanStr(value, max = 400) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function optionalString(value, label, max = 400) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new HttpError(400, 'VALIDATION_ERROR', `${label} 必须为字符串`);
  return value.trim().slice(0, max);
}

function validateTailoredDefault(value, available = false) {
  if (value !== undefined && typeof value !== 'boolean') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'useTailoredResume 必须为布尔值');
  }
  if (value && !available) {
    throw new HttpError(400, 'VALIDATION_ERROR', '请先为该岗位生成有效的定制简历');
  }
}

function toStrList(value, limit, itemMax = 200) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    let text = '';
    if (typeof item === 'string') text = item;
    else if (item && typeof item === 'object') text = item.text ?? item.name ?? item.title ?? '';
    else if (typeof item === 'number') text = String(item);
    const cleaned = cleanStr(text, itemMax);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

function normalizeParsed(source) {
  const src = isPlainObject(source) ? source : {};
  return {
    keywords: toStrList(src.keywords, 10, 60),
    responsibilities: toStrList(src.responsibilities, 12, 400),
    requirements: toStrList(src.requirements, 12, 400),
    skills: toStrList(src.skills, 12, 60)
  };
}

function createLock() {
  let tail = Promise.resolve();
  return function withLock(fn) {
    const run = tail.then(fn, fn);
    tail = run.then(
      () => {},
      () => {}
    );
    return run;
  };
}

async function loadResumeOrThrow(store, resumeId) {
  const resumes = await store.getSection('resumes');
  const list = Array.isArray(resumes) ? resumes : [];
  const resume = list.find((item) => item && item.id === resumeId);
  if (!resume) throw new HttpError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
  return resume;
}

export function register(router, ctx = {}) {
  const { store, ai } = ctx;
  const withLock = createLock();

  async function loadJobs() {
    const jobs = await store.getSection('jobs');
    return Array.isArray(jobs) ? jobs : [];
  }

  function findJobIndex(list, id) {
    const index = list.findIndex((job) => job && job.id === id);
    if (index < 0) throw new HttpError(404, 'JOB_NOT_FOUND', '岗位不存在或已被删除');
    return index;
  }

  /* ---------------- S08 话术模板：解析/预览/正式生成/撤销 ---------------- */
  async function loadGreetingTemplates() {
    const list = await store.getSection('greetingTemplates');
    return Array.isArray(list) ? list.filter((t) => t && typeof t === 'object' && t.id) : [];
  }

  function defaultGreetingTemplateIdOf(list) {
    const found = (Array.isArray(list) ? list : []).find((t) => t && t.id !== DEFAULT_TEMPLATE_ID && t.isDefault === true);
    return found ? found.id : DEFAULT_TEMPLATE_ID;
  }

  function validateTemplateRequestTypes(body, formal) {
    if ('overrides' in body && body.overrides !== null && body.overrides !== undefined && !isPlainObject(body.overrides)) {
      throw new HttpError(400, 'INVALID_REQUEST', 'overrides 必须为对象');
    }
    for (const key of ['manualText', 'temporaryText', 'confirmedText', 'rawText', 'templateId', 'resumeId', 'expectedUpdatedAt', 'previewHash']) {
      if (key in body && body[key] !== null && body[key] !== undefined && typeof body[key] !== 'string') {
        throw new HttpError(400, 'INVALID_REQUEST', `${key} 必须为字符串`);
      }
    }
    if ('useAI' in body && body.useAI !== null && body.useAI !== undefined && typeof body.useAI !== 'boolean') {
      throw new HttpError(400, 'INVALID_REQUEST', 'useAI 必须为布尔值');
    }
    if ('useProfile' in body && body.useProfile !== null && body.useProfile !== undefined && typeof body.useProfile !== 'boolean') {
      throw new HttpError(400, 'INVALID_REQUEST', 'useProfile 必须为布尔值');
    }
    if ('omitLocationTitle' in body && body.omitLocationTitle !== null && body.omitLocationTitle !== undefined && typeof body.omitLocationTitle !== 'boolean') {
      throw new HttpError(400, 'INVALID_REQUEST', 'omitLocationTitle 必须为布尔值');
    }
    if (formal && 'confirm' in body && typeof body.confirm !== 'boolean') {
      throw new HttpError(400, 'INVALID_REQUEST', 'confirm 必须为布尔值');
    }
  }

  async function resolveTemplateForRequest(body) {
    if (isPlainObject(body.template)) {
      const rawSegs = Array.isArray(body.template.segments) ? body.template.segments : [];
      const segments = normalizeTemplateSegments(rawSegs);
      const check = validateTemplateStructure({ segments });
      if (!check.ok) {
        const first = check.errors[0];
        throw new HttpError(first.code === 'TEMPLATE_SAMPLE_LEAK' ? 422 : 400, first.code || 'INVALID_REQUEST', first.message || '模板不合法');
      }
      const samples = [];
      for (const seg of rawSegs) {
        if (seg && seg.kind === 'dynamic' && typeof seg.sample === 'string' && seg.sample.trim()) samples.push(seg.sample.trim());
      }
      if (Array.isArray(body.template.sampleValues)) {
        for (const v of body.template.sampleValues) if (typeof v === 'string' && v.trim()) samples.push(v.trim());
      }
      return {
        id: cleanStr(body.template.id, 120) || null,
        name: cleanStr(body.template.name, 200) || '临时模板',
        builtin: false,
        version: Number.isFinite(Number(body.template.version)) && Number(body.template.version) >= 1 ? Math.floor(Number(body.template.version)) : 1,
        segments,
        updatedAt: '',
        sampleValues: samples
      };
    }
    if (typeof body.rawText === 'string' && body.rawText.trim()) {
      const parsed = parseGreetingTemplate(body.rawText);
      if (parsed.error) throw new HttpError(parsed.error.status || 400, parsed.error.code || 'INVALID_REQUEST', parsed.error.message);
      return {
        id: null,
        name: '临时模板',
        builtin: false,
        version: 1,
        segments: normalizeTemplateSegments(parsed.template.segments),
        updatedAt: '',
        sampleValues: Array.isArray(parsed.sampleValues) ? parsed.sampleValues.slice() : []
      };
    }
    const list = await loadGreetingTemplates();
    const defaultId = defaultGreetingTemplateIdOf(list);
    const templateId = cleanStr(body.templateId, 120) || defaultId;
    if (templateId === DEFAULT_TEMPLATE_ID) {
      const builtin = cloneGreetingValue(DEFAULT_GREETING_TEMPLATE);
      return { ...builtin, segments: normalizeTemplateSegments(builtin.segments), sampleValues: [] };
    }
    const found = list.find((t) => t && t.id === templateId);
    if (!found) throw new HttpError(404, 'TEMPLATE_NOT_FOUND', '模板不存在或已被删除');
    return { ...found, segments: normalizeTemplateSegments(found.segments), sampleValues: [] };
  }

  function collectSampleValuesForRequest(body, template) {
    const out = [];
    const push = (v) => {
      const s = cleanStr(v, 200);
      if (s.length >= 2 && !out.includes(s)) out.push(s);
    };
    if (Array.isArray(body.sampleValues)) body.sampleValues.forEach(push);
    if (isPlainObject(body.template)) {
      if (Array.isArray(body.template.sampleValues)) body.template.sampleValues.forEach(push);
      if (Array.isArray(body.template.segments)) {
        for (const seg of body.template.segments) {
          if (seg && seg.kind === 'dynamic' && typeof seg.sample === 'string') push(seg.sample);
        }
      }
    }
    if (template && Array.isArray(template.sampleValues)) template.sampleValues.forEach(push);
    return out;
  }

  async function resolveTemplateContext(job, { resumeId = '', useProfile = false } = {}) {
    const profile = normalizeProfile((await store.getSection('profile')) || {});
    if (useProfile) return { profile, resume: null, identitySource: 'profile', resumeId: '' };
    if (resumeId) {
      const resume = await loadResumeOrThrow(store, resumeId);
      return { profile, resume, identitySource: 'resume', resumeId: resume.id };
    }
    const applications = await store.getSection('applications');
    const apps = Array.isArray(applications) ? applications : [];
    const matched = apps.filter((a) => a && a.jobId === job.id && a.resumeSnapshot && isPlainObject(a.resumeSnapshot.content));
    const app = matched[matched.length - 1];
    if (app) {
      const snapshotContent = app.resumeSnapshot.content;
      const snapId = cleanStr(app.resumeId, 120) || cleanStr(app.resumeSnapshot.resumeId, 120);
      const resumes = await store.getSection('resumes');
      const rec = (Array.isArray(resumes) ? resumes : []).find((r) => r && r.id === snapId) || null;
      const resume = rec
        ? { ...rec, content: snapshotContent }
        : { id: snapId, name: cleanStr(app.resumeSnapshot.name, 200) || '投递快照', updatedAt: app.updatedAt || '', content: snapshotContent };
      return { profile, resume, identitySource: 'application-snapshot', resumeId: snapId };
    }
    return { profile, resume: null, identitySource: 'profile', resumeId: '' };
  }

  function applyGreetingMark(job, greetingBase, at) {
    const previousStatus = typeof job.status === 'string' && job.status ? job.status : 'new';
    // 沿用原标记规则：仅从 new 标记为 greeted；不降级后续/已标记状态
    const canMark = previousStatus === 'new';
    const nextStatus = canMark ? 'greeted' : previousStatus;
    const greeting = { ...greetingBase };
    delete greeting.undo;
    let undo = null;
    if (canMark) {
      const undoId = createId('gundo');
      undo = { undoId, previousStatus };
      greeting.undo = { undoId, previousStatus, markedAt: at };
    }
    return { status: nextStatus, greeting, undo, newlyMarked: canMark };
  }

  function buildTemplateFill(template, ctx, job, body) {
    const sampleValues = collectSampleValuesForRequest(body, template);
    const fill = fillGreetingTemplate(template, { profile: ctx.profile, resume: ctx.resume, job }, {
      overrides: body.overrides,
      manualText: body.manualText,
      temporaryText: body.temporaryText,
      omitLocationTitle: body.omitLocationTitle !== false,
      useAI: body.useAI === true
    });
    if (fill.error) throw new HttpError(fill.error.status || 400, fill.error.code || 'INVALID_REQUEST', fill.error.message);
    const validation = validateFilledGreeting(fill.text, {
      template,
      sampleValues,
      context: { profile: ctx.profile, resume: ctx.resume, job }
    });
    if (!validation.ok) {
      const first = validation.errors[0] || { code: 'INVALID_REQUEST', message: '话术校验失败' };
      throw new HttpError(first.code === 'TEMPLATE_SAMPLE_LEAK' ? 422 : 400, first.code || 'INVALID_REQUEST', first.message || '话术校验失败');
    }
    const previewHash = computePreviewHash({
      job,
      profile: ctx.profile,
      resume: ctx.resume,
      template,
      templateId: template.id || '',
      overrides: body.overrides,
      omitLocationTitle: body.omitLocationTitle !== false,
      useAI: body.useAI === true,
      resumeId: ctx.resumeId,
      useProfile: body.useProfile === true,
      identitySource: ctx.identitySource
    });
    return { fill, previewHash };
  }

  // 解析 JD（不落库）
  router.add('POST', '/api/jobs/parse', async (req, res, third) => {
    const body = await bodyOf(req);
    const raw = body.text !== undefined ? body.text : body.jdText;
    if (typeof raw !== 'string' || !raw.trim()) {
      throw new HttpError(400, 'TEXT_REQUIRED', '请提供需要解析的岗位描述文本');
    }
    if (!ai || typeof ai.chat !== 'function') {
      throw new HttpError(500, 'AI_UNAVAILABLE', 'AI 服务未初始化');
    }
    const { fields } = await parseJobFields({ ai, text: raw });
    return { fields };
  });

  // 解析岗位截图（不落库；仅 live 模式 + 视觉模型可用时调用视觉模型，mock/缺视觉能力直接拒绝）
  router.add('POST', '/api/jobs/parse-image', async (req, res, third) => {
    const body = await bodyOf(req);
    const image = detectJobImage({ filename: body.filename, base64: body.base64 });
    if (!image) {
      throw new HttpError(400, 'UNSUPPORTED_FILE', UNSUPPORTED_IMAGE_MESSAGE);
    }

    let status = null;
    if (ai && typeof ai.getStatus === 'function') {
      try {
        status = await ai.getStatus();
      } catch {
        status = null;
      }
    }
    const visionReady = Boolean(
      status &&
        status.caps &&
        status.caps.vision === true &&
        String(status.visionModel || '').trim() &&
        status.mode !== 'mock' &&
        ai &&
        typeof ai.chat === 'function'
    );
    if (!visionReady) {
      throw new HttpError(400, 'VISION_REQUIRED', JOB_VISION_REQUIRED_MESSAGE);
    }

    const { system, user } = buildJobVisionMessages({ dataUrl: image.dataUrl });
    let result;
    try {
      result = await ai.chat({
        task: 'job.vision',
        payload: { filename: image.filename },
        system,
        user,
        json: true
      });
    } catch (err) {
      let secret = '';
      try {
        const settings = await store.getSettings();
        secret = settings && typeof settings.apiKey === 'string' ? settings.apiKey : '';
      } catch {
        secret = '';
      }
      throw new HttpError(
        400,
        'VISION_UNAVAILABLE',
        jobVisionUnavailableMessage(summarizeJobVisionError(err, secret), secret)
      );
    }

    if (!hasJobVisionFields(result)) {
      throw new HttpError(
        400,
        'VISION_UNAVAILABLE',
        jobVisionUnavailableMessage('视觉模型未返回有效的岗位信息（缺少 fields）')
      );
    }
    const fields = normalizeJobVisionFields(result);
    return { fields };
  });

  // 岗位列表
  router.add('GET', '/api/jobs', async () => {
    const jobs = await loadJobs();
    return { jobs };
  });

  // 新增岗位：缺 title/company 时只用本地确定性解析补全，不隐式调用任何模型（job.parse 仅在显式解析接口调用）
  router.add('POST', '/api/jobs', async (req, res, third) => {
    const body = await bodyOf(req);
    if (typeof body.jdText !== 'string' || !body.jdText.trim()) {
      throw new HttpError(400, 'JD_REQUIRED', '岗位描述（jdText）不能为空');
    }
    const jdText = cleanStr(body.jdText, 50000);
    validateTailoredDefault(body.useTailoredResume);
    const inputTitle = optionalString(body.title, 'title', 200) || '';
    const inputCompany = optionalString(body.company, 'company', 200) || '';
    const inputLocation = optionalString(body.location, 'location', 120);
    const inputSalary = optionalString(body.salary, 'salary', 120);
    const inputUrl = optionalString(body.url, 'url', 1000);
    const inputNotes = optionalString(body.notes, 'notes', 4000);
    const inputSource = optionalString(body.source, 'source', 40);
    const source = SOURCES.includes(inputSource) ? inputSource : 'paste';
    const inputPriority = optionalString(body.priority, 'priority', 20);
    if (inputPriority !== undefined && !PRIORITIES.includes(inputPriority)) {
      throw new HttpError(400, 'INVALID_PRIORITY', '优先级必须为 high、medium 或 low');
    }

    return withLock(async () => {
      let fields = null;
      try {
        fields = parseJobFieldsLocal(jdText);
      } catch {
        fields = null;
      }
      const parsed = normalizeParsed(fields || {});
      // 允许前端提交用户在解析结果里手工修改后的 parsed 字段（附加扩展，不改变 SPEC 必填字段）
      if (isPlainObject(body.parsed)) {
        const provided = normalizeParsed(body.parsed);
        for (const key of ['keywords', 'responsibilities', 'requirements', 'skills']) {
          if (provided[key].length) parsed[key] = provided[key];
        }
      }
      const title = inputTitle || cleanStr(fields && fields.title, 200) || '未命名岗位';
      const company = inputCompany || cleanStr(fields && fields.company, 200) || '目标公司';
      const location =
        inputLocation !== undefined && inputLocation !== '' ? inputLocation : cleanStr(fields && fields.location, 120);
      const salary =
        inputSalary !== undefined && inputSalary !== '' ? inputSalary : cleanStr(fields && fields.salary, 120);
      const at = nowIso();
      const job = {
        id: createId('job'),
        title,
        company,
        location,
        salary,
        jdText,
        url: inputUrl || '',
        source,
        priority: inputPriority || 'medium',
        parsed,
        analysis: null,
        tailoredResumeId: null,
        useTailoredResume: false,
        status: 'new',
        greeting: { text: '', tips: [], updatedAt: '' },
        notes: inputNotes || '',
        createdAt: at,
        updatedAt: at
      };
      const jobs = await loadJobs();
      jobs.push(job);
      await store.setSection('jobs', jobs);
      return { job };
    });
  });

  // 修改岗位基础信息 / 优先级
  router.add('PUT', '/api/jobs/:id', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    return withLock(async () => {
      const jobs = await loadJobs();
      const index = findJobIndex(jobs, id);
      const current = jobs[index];
      const next = { ...current };

      if ('useTailoredResume' in body) {
        const available = body.useTailoredResume === true && hasTailoredResume(current, await store.getSection('resumes'));
        validateTailoredDefault(body.useTailoredResume, available);
        next.useTailoredResume = body.useTailoredResume;
      }
      if ('title' in body) {
        const value = optionalString(body.title, 'title', 200);
        if (value) next.title = value;
      }
      if ('company' in body) {
        const value = optionalString(body.company, 'company', 200);
        if (value) next.company = value;
      }
      if ('location' in body) {
        const value = optionalString(body.location, 'location', 120);
        if (value !== undefined) next.location = value;
      }
      if ('salary' in body) {
        const value = optionalString(body.salary, 'salary', 120);
        if (value !== undefined) next.salary = value;
      }
      if ('url' in body) {
        const value = optionalString(body.url, 'url', 1000);
        if (value !== undefined) next.url = value;
      }
      if ('notes' in body) {
        const value = optionalString(body.notes, 'notes', 4000);
        if (value !== undefined) next.notes = value;
      }
      if ('priority' in body) {
        const value = optionalString(body.priority, 'priority', 20);
        if (!PRIORITIES.includes(value)) {
          throw new HttpError(400, 'INVALID_PRIORITY', '优先级必须为 high、medium 或 low');
        }
        next.priority = value;
      }
      if ('status' in body) {
        const value = typeof body.status === 'string' ? body.status.trim() : '';
        if (!JOB_STATUSES.includes(value)) {
          throw new HttpError(400, 'INVALID_STATUS', '岗位状态必须为 new 或 greeted');
        }
        next.status = value;
        if (next.greeting && typeof next.greeting === 'object' && next.greeting.undo) {
          const g = { ...next.greeting };
          delete g.undo;
          next.greeting = g;
        }
      }
      if ('jdText' in body) {
        const value = optionalString(body.jdText, 'jdText', 50000);
        if (!value) throw new HttpError(400, 'JD_REQUIRED', '岗位描述不能为空');
        next.jdText = value;
      }
      if (isPlainObject(body.parsed)) {
        const parsedNext = normalizeParsed(next.parsed || {});
        for (const key of ['keywords', 'responsibilities', 'requirements', 'skills']) {
          if (Object.prototype.hasOwnProperty.call(body.parsed, key)) {
            parsedNext[key] = normalizeParsed({ [key]: body.parsed[key] })[key];
          }
        }
        next.parsed = parsedNext;
      }
      next.updatedAt = nowIso();
      jobs[index] = next;
      await store.setSection('jobs', jobs);
      return { job: next };
    });
  });

  // 删除岗位
  router.add('DELETE', '/api/jobs/:id', async (req, res, third) => {
    const id = pathParam(req, third, 'id');
    return withLock(async () => {
      const jobs = await loadJobs();
      const index = findJobIndex(jobs, id);
      jobs.splice(index, 1);
      await store.setSection('jobs', jobs);
      return { ok: true };
    });
  });

  // 岗位匹配分析（写入 job.analysis）
  router.add('POST', '/api/jobs/:id/analyze', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    const resumeId = cleanStr(body.resumeId, 120);
    return withLock(async () => {
      const jobs = await loadJobs();
      const index = findJobIndex(jobs, id);
      const job = jobs[index];

      let profile;
      if (resumeId) {
        const resume = await loadResumeOrThrow(store, resumeId);
        profile = normalizeProfile(resume.content || {});
      } else {
        profile = normalizeProfile((await store.getSection('profile')) || {});
      }
      if (!ai || typeof ai.chat !== 'function') {
        throw new HttpError(500, 'AI_UNAVAILABLE', 'AI 服务未初始化');
      }
      const { analysis } = await analyzeJob({ ai, job, profile });
      const updated = { ...job, analysis, updatedAt: nowIso() };
      jobs[index] = updated;
      await store.setSection('jobs', jobs);
      return { analysis };
    });
  });

  // 生成定制简历（创建新简历并写回 job.tailoredResumeId）
  router.add('POST', '/api/jobs/:id/tailor', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    const resumeId = cleanStr(body.resumeId, 120);
    const mode = cleanStr(body.mode, 30) || 'standard';
    return withLock(async () => {
      const jobs = await loadJobs();
      const index = findJobIndex(jobs, id);
      const job = jobs[index];

      let baseProfile;
      if (resumeId) {
        const sourceResume = await loadResumeOrThrow(store, resumeId);
        baseProfile = normalizeProfile(sourceResume.content || {});
      } else {
        baseProfile = normalizeProfile((await store.getSection('profile')) || {});
      }
      if (!ai || typeof ai.chat !== 'function') {
        throw new HttpError(500, 'AI_UNAVAILABLE', 'AI 服务未初始化');
      }

      const defaultName = `${cleanStr(job.company, 40) || '目标公司'}-${cleanStr(job.title, 40) || '目标岗位'} 定制简历`;
      const tailored = await tailorResume({ ai, profile: baseProfile, job, mode, resumeName: defaultName });
      const at = nowIso();
      const resume = {
        id: createId('res'),
        name: cleanStr(tailored.name, 120) || defaultName,
        kind: 'tailored',
        jobId: job.id,
        content: tailored.content,
        changes: Array.isArray(tailored.changes) ? tailored.changes : [],
        note: '',
        revision: 1,
        contentHash: contentHash(tailored.content),
        history: [],
        createdAt: at,
        updatedAt: at
      };

      const resumes = await store.getSection('resumes');
      const resumeList = Array.isArray(resumes) ? resumes : [];
      resumeList.push(resume);
      await store.setSection('resumes', resumeList);

      const updated = { ...job, tailoredResumeId: resume.id, updatedAt: at };
      jobs[index] = updated;
      await store.setSection('jobs', jobs);
      return { resume: presentResume(resume) };
    });
  });

  async function resolveGreetingProfile(job, { resumeId = '', useProfile = false } = {}) {
    const profile = normalizeProfile((await store.getSection('profile')) || {});
    if (useProfile) return mergeGreetingProfile(profile, profile);
    let source = null;
    if (resumeId) {
      const resume = await loadResumeOrThrow(store, resumeId);
      source = resume.content || {};
    } else {
      const applications = await store.getSection('applications');
      const appList = Array.isArray(applications) ? applications : [];
      const matchedApps = appList.filter(
        (app) => app && app.jobId === job.id && app.resumeSnapshot && isPlainObject(app.resumeSnapshot.content)
      );
      const app = matchedApps[matchedApps.length - 1];
      source = app ? app.resumeSnapshot.content : profile;
    }
    // D1：读时字段级合并，仅在内存中完成，任何文件都不落盘
    return mergeGreetingProfile(source, profile);
  }

  function normalizeGreetingTips(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const out = [];
    for (const item of value) {
      const tip = cleanStr(item, 360);
      const key = tip.toLowerCase();
      if (!tip || seen.has(key)) continue;
      seen.add(key);
      out.push(tip);
      if (out.length >= 6) break;
    }
    return out;
  }

  // 生成打招呼话术（仅由用户显式点击触发模型调用；优先使用投递快照简历，其次请求指定简历，最后经历库）
  router.add('POST', '/api/jobs/:id/greeting', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    const resumeId = cleanStr(body.resumeId, 120);
    const useProfile = body.useProfile === true;
    if ('useProfile' in body && body.useProfile !== null && body.useProfile !== undefined && typeof body.useProfile !== 'boolean') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'useProfile 必须为布尔值');
    }
    return withLock(async () => {
      const jobs = await loadJobs();
      const index = findJobIndex(jobs, id);
      const job = jobs[index];
      const profile = await resolveGreetingProfile(job, { resumeId, useProfile });
      if (!ai || typeof ai.chat !== 'function') {
        throw new HttpError(500, 'AI_UNAVAILABLE', 'AI 服务未初始化');
      }
      const greeting = await generateGreeting({ ai, job, profile });
      const at = nowIso();
      const mark = applyGreetingMark(job, greeting, at);
      const updated = { ...job, status: mark.status, greeting: mark.greeting, updatedAt: at };
      jobs[index] = updated;
      await store.setSection('jobs', jobs);
      return { greeting: mark.greeting, job: updated, undo: mark.undo };
    });
  });

  // 按用户修改要求改写当前话术草稿（仅由用户显式点击触发模型调用，并同步回对应岗位）
  router.add('POST', '/api/jobs/:id/greeting/revise', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    const instruction = cleanStr(body.instruction, 500);
    if (!instruction) throw new HttpError(400, 'INSTRUCTION_REQUIRED', '请填写修改要求');
    const currentText = cleanStr(body.text, 4000);
    if (!currentText) throw new HttpError(400, 'GREETING_REQUIRED', '请先生成或填写当前话术草稿');
    const resumeId = cleanStr(body.resumeId, 120);
    const useProfile = body.useProfile === true;
    if ('useProfile' in body && body.useProfile !== null && body.useProfile !== undefined && typeof body.useProfile !== 'boolean') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'useProfile 必须为布尔值');
    }
    return withLock(async () => {
      const jobs = await loadJobs();
      const index = findJobIndex(jobs, id);
      const job = jobs[index];
      const profile = await resolveGreetingProfile(job, { resumeId, useProfile });
      if (!ai || typeof ai.chat !== 'function') {
        throw new HttpError(500, 'AI_UNAVAILABLE', 'AI 服务未初始化');
      }
      const greeting = await reviseGreeting({ ai, job, profile, currentText, instruction });
      const updated = { ...job, greeting, updatedAt: nowIso() };
      jobs[index] = updated;
      await store.setSection('jobs', jobs);
      return { greeting, job: updated };
    });
  });

  // 保存用户手动编辑后的当前话术文本（不调用任何模型），同步回对应岗位
  router.add('PUT', '/api/jobs/:id/greeting', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    const text = cleanStr(body.text, 4000);
    if (!text) throw new HttpError(400, 'GREETING_REQUIRED', '话术内容不能为空');
    let tipsInput;
    if ('tips' in body && body.tips !== null && body.tips !== undefined) {
      if (!Array.isArray(body.tips)) throw new HttpError(400, 'VALIDATION_ERROR', 'tips 必须为数组');
      tipsInput = normalizeGreetingTips(body.tips);
    }
    return withLock(async () => {
      const jobs = await loadJobs();
      const index = findJobIndex(jobs, id);
      const job = jobs[index];
      const previous = job.greeting && typeof job.greeting === 'object' ? job.greeting : {};
      const tips = tipsInput !== undefined
        ? tipsInput
        : (Array.isArray(previous.tips) ? normalizeGreetingTips(previous.tips) : []);
      const at = nowIso();
      const greeting = { text, tips, updatedAt: at };
      const updated = { ...job, greeting, updatedAt: at };
      jobs[index] = updated;
      await store.setSection('jobs', jobs);
      return { greeting, job: updated };
    });
  });

  // S08 话术预览（只读：不写 job.greeting / job.status / applications / 模板 / 任何文件；不调用模型）
  router.add('POST', '/api/jobs/:id/greeting/preview', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    validateTemplateRequestTypes(body, false);
    const jobs = await loadJobs();
    const index = findJobIndex(jobs, id);
    const job = jobs[index];
    const template = await resolveTemplateForRequest(body);
    const ctx = await resolveTemplateContext(job, {
      resumeId: cleanStr(body.resumeId, 120),
      useProfile: body.useProfile === true
    });
    const built = buildTemplateFill(template, ctx, job, body);
    return {
      previewId: createId('prev'),
      previewHash: built.previewHash,
      jobId: job.id,
      jobUpdatedAt: job.updatedAt || '',
      resumeId: ctx.resumeId || '',
      identitySource: ctx.identitySource,
      templateId: template.id || null,
      templateName: template.name || '临时模板',
      text: built.fill.text,
      tips: built.fill.tips,
      segments: built.fill.segments,
      resolvedFields: built.fill.resolvedFields,
      missingFields: built.fill.missingFields,
      warnings: built.fill.warnings,
      source: 'local',
      offline: true,
      writes: 'none',
      generatedAt: nowIso()
    };
  });

  // S08 正式生成：刷新岗位、按最新数据填充、校验 previewHash/确认全文、写话术、按原规则标记已发送（仅标记，不代发）
  // 正式生成不降级后续状态、不改投递/简历/经历库；撤销快照写入 job.greeting.undo（单次标记），不清空任何客户端会话临时调整。
  router.add('POST', '/api/jobs/:id/greeting/formal', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    validateTemplateRequestTypes(body, true);
    if (body.confirm !== true) throw new HttpError(400, 'INVALID_REQUEST', '正式生成需要 confirm:true 确认');
    return withLock(async () => {
      const jobs = await loadJobs();
      const index = findJobIndex(jobs, id);
      const job = jobs[index];
      if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== null && String(body.expectedUpdatedAt) !== String(job.updatedAt || '')) {
        throw new HttpError(409, 'JOB_CHANGED', '岗位已更新，请重新预览后再确认', { currentUpdatedAt: job.updatedAt || '' });
      }
      const template = await resolveTemplateForRequest(body);
      const ctx = await resolveTemplateContext(job, {
        resumeId: cleanStr(body.resumeId, 120),
        useProfile: body.useProfile === true
      });
      const built = buildTemplateFill(template, ctx, job, body);
      const hasPreviewHash = typeof body.previewHash === 'string' && body.previewHash.trim() !== '';
      if (hasPreviewHash && body.previewHash.trim() !== built.previewHash) {
        throw new HttpError(409, 'PREVIEW_STALE', '预览后岗位、简历、身份或模板已变化，请重新预览后再确认', { currentPreviewHash: built.previewHash });
      }
      // 确认预览时客户端同时传 previewHash（稳定输入指纹）与 manualText（用户当前确认全文）；普通无预览一键生成可不传二者
      const confirmedText = typeof body.confirmedText === 'string' ? body.confirmedText : '';
      if (confirmedText && confirmedText !== built.fill.text) {
        throw new HttpError(409, 'PREVIEW_STALE', '确认文本与当前输入生成结果不一致，请重新预览', { currentPreviewHash: built.previewHash });
      }
      const at = nowIso();
      const greetingBase = {
        text: built.fill.text,
        tips: built.fill.tips,
        updatedAt: at,
        templateId: template.id || null,
        templateName: template.name || '临时模板',
        templateVersion: template.version || 1,
        source: 'local',
        offline: true,
        previewHash: built.previewHash
      };
      const mark = applyGreetingMark(job, greetingBase, at);
      const updated = { ...job, status: mark.status, greeting: mark.greeting, updatedAt: at };
      jobs[index] = updated;
      await store.setSection('jobs', jobs);
      return {
        greeting: mark.greeting,
        job: updated,
        markedSent: mark.status === 'greeted',
        newlyMarked: mark.newlyMarked,
        applicationsTouched: false,
        sentExternally: false,
        undo: mark.undo,
        source: 'local',
        offline: true,
        previewHash: built.previewHash,
        generatedAt: at
      };
    });
  });

  // S08 撤销已发送标记：仅恢复生成前岗位状态（previousStatus），保留生成文本；不回滚时间/投递；过期或状态变化 409
  router.add('POST', '/api/jobs/:id/greeting/undo', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    const undoId = cleanStr(body.undoId, 120);
    if (!undoId) throw new HttpError(400, 'INVALID_REQUEST', '缺少 undoId');
    return withLock(async () => {
      const jobs = await loadJobs();
      const index = findJobIndex(jobs, id);
      const job = jobs[index];
      const greeting = job.greeting && typeof job.greeting === 'object' ? job.greeting : null;
      const snap = greeting && greeting.undo && typeof greeting.undo === 'object' ? greeting.undo : null;
      if (!snap || snap.undoId !== undoId) {
        throw new HttpError(409, 'GREETING_UNDO_INVALID', '撤销已过期或已使用，请刷新岗位状态', { reason: 'undo_expired' });
      }
      if (job.status !== 'greeted') {
        throw new HttpError(409, 'GREETING_UNDO_INVALID', '岗位状态已变化，无法撤销该标记', { reason: 'status_changed', currentStatus: job.status || 'new' });
      }
      const previousStatus = typeof snap.previousStatus === 'string' && snap.previousStatus ? snap.previousStatus : 'new';
      const nextGreeting = { ...greeting };
      delete nextGreeting.undo;
      const updated = { ...job, status: previousStatus, greeting: nextGreeting };
      jobs[index] = updated;
      await store.setSection('jobs', jobs);
      return {
        job: updated,
        restored: true,
        previousStatus,
        undo: null,
        markedSent: previousStatus === 'greeted',
        applicationsTouched: false,
        sentExternally: false
      };
    });
  });
}

export default { register };

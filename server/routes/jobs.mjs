// 岗位中心路由：解析 JD、岗位 CRUD、岗位匹配分析、定制简历与打招呼话术
import { HttpError, readJson } from '../http-utils.mjs';
import { createId, nowIso, normalizeProfile } from '../../packages/shared/model.mjs';
import { parseJobFields, analyzeJob, generateGreeting, tailorResume } from '../../packages/jobs/index.mjs';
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

  // 新增岗位：缺 title/company 时自动解析 JD 补全
  router.add('POST', '/api/jobs', async (req, res, third) => {
    const body = await bodyOf(req);
    if (typeof body.jdText !== 'string' || !body.jdText.trim()) {
      throw new HttpError(400, 'JD_REQUIRED', '岗位描述（jdText）不能为空');
    }
    const jdText = cleanStr(body.jdText, 50000);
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
      let parseError = null;
      if (ai && typeof ai.chat === 'function') {
        try {
          const result = await parseJobFields({ ai, text: jdText });
          fields = result.fields;
        } catch (err) {
          parseError = err;
        }
      }
      if (parseError && (!inputTitle || !inputCompany)) {
        throw parseError;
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
      if ('jdText' in body) {
        const value = optionalString(body.jdText, 'jdText', 50000);
        if (!value) throw new HttpError(400, 'JD_REQUIRED', '岗位描述不能为空');
        next.jdText = value;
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
      return { resume };
    });
  });

  // 生成打招呼话术（优先使用投递快照简历，其次请求指定简历，最后经历库）
  router.add('POST', '/api/jobs/:id/greeting', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    const resumeId = cleanStr(body.resumeId, 120);
    return withLock(async () => {
      const jobs = await loadJobs();
      const index = findJobIndex(jobs, id);
      const job = jobs[index];

      let profile = null;
      if (resumeId) {
        const resume = await loadResumeOrThrow(store, resumeId);
        profile = normalizeProfile(resume.content || {});
      }
      if (!profile) {
        const applications = await store.getSection('applications');
        const appList = Array.isArray(applications) ? applications : [];
        const matchedApps = appList.filter(
          (app) => app && app.jobId === job.id && app.resumeSnapshot && isPlainObject(app.resumeSnapshot.content)
        );
        const app = matchedApps[matchedApps.length - 1];
        if (app) profile = normalizeProfile(app.resumeSnapshot.content);
      }
      if (!profile) {
        profile = normalizeProfile((await store.getSection('profile')) || {});
      }
      if (!ai || typeof ai.chat !== 'function') {
        throw new HttpError(500, 'AI_UNAVAILABLE', 'AI 服务未初始化');
      }

      const greeting = await generateGreeting({ ai, job, profile });
      const updated = { ...job, greeting, updatedAt: nowIso() };
      jobs[index] = updated;
      await store.setSection('jobs', jobs);
      return { greeting, job: updated };
    });
  });
}

export default { register };

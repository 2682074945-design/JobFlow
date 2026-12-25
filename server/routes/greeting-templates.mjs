// 话术模板管理路由（W3 S08）：/api/greeting-templates/*
// 静态路由（parse / default / restore-default / from-text）必须先于 /:id 注册。
// 存储：store.getSection('greetingTemplates')（仅自定义模板；内置 tpl_builtin_default 由代码提供，不落库）。
// 隐私：模板 sampleValues 恒为 []（不落库示例身份/薪资/旧公司）；参考原文不落盘。
import { HttpError, readJson } from '../http-utils.mjs';
import { createId, nowIso, normalizeProfile } from '../../packages/shared/model.mjs';
import {
  DEFAULT_TEMPLATE_ID,
  DEFAULT_GREETING_TEMPLATE,
  TEMPLATE_LIMITS,
  parseGreetingTemplate,
  prepareTemplateForSave,
  fromTextToTemplate,
  cloneValue
} from '../../packages/jobs/greeting-template.mjs';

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

function cleanStr(value, max = 400) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function createLock() {
  let tail = Promise.resolve();
  return function withLock(fn) {
    const run = tail.then(fn, fn);
    tail = run.then(() => {}, () => {});
    return run;
  };
}

function computeDefaultId(list) {
  const found = (Array.isArray(list) ? list : []).find((t) => t && t.id !== DEFAULT_TEMPLATE_ID && t.isDefault === true);
  return found ? found.id : DEFAULT_TEMPLATE_ID;
}

function presentTemplate(tpl, defaultId) {
  const base = cloneValue(tpl);
  return {
    ...base,
    builtin: base.builtin === true,
    isDefault: base.id === defaultId,
    version: Number.isFinite(Number(base.version)) && Number(base.version) >= 1 ? Math.floor(Number(base.version)) : 1,
    sampleValues: []
  };
}

function presentBuiltin(defaultId) {
  return presentTemplate({ ...cloneValue(DEFAULT_GREETING_TEMPLATE), builtin: true }, defaultId);
}

function failFromResult(result) {
  const err = result && result.error ? result.error : { code: 'INVALID_REQUEST', message: '请求处理失败' };
  throw new HttpError(err.status || 400, err.code || 'INVALID_REQUEST', err.message || '请求处理失败');
}

export function register(router, ctx = {}) {
  const { store } = ctx;
  if (!store) throw new Error('greeting-templates 路由缺少 store');
  const withLock = createLock();

  async function loadTemplates() {
    const list = await store.getSection('greetingTemplates');
    return Array.isArray(list) ? list.filter((t) => t && typeof t === 'object' && t.id) : [];
  }

  async function saveTemplates(list) {
    await store.setSection('greetingTemplates', list);
  }

  function validateTemplateIdInput(body) {
    const templateId = cleanStr(body.templateId, 120);
    if (!templateId) throw new HttpError(400, 'INVALID_REQUEST', '请提供 templateId');
    return templateId;
  }

  // 识别参考话术（不落库、不保存示例值）
  router.add('POST', '/api/greeting-templates/parse', async (req, res, third) => {
    const body = await bodyOf(req);
    const raw = body.rawText !== undefined ? body.rawText : body.text;
    if (typeof raw !== 'string' || !raw.trim()) throw new HttpError(400, 'INVALID_REQUEST', '请提供需要识别的参考话术（rawText）');
    const parsed = parseGreetingTemplate(raw);
    if (parsed.error) failFromResult(parsed);
    return {
      template: parsed.template,
      fieldsUsed: parsed.fieldsUsed,
      unknownPlaceholders: parsed.unknownPlaceholders,
      warnings: parsed.warnings,
      normalizedText: parsed.normalizedText,
      sampleValues: parsed.sampleValues
    };
  });

  // 列表（内置 + 自定义；只读不落盘）
  router.add('GET', '/api/greeting-templates', async () => {
    const list = await loadTemplates();
    const defaultId = computeDefaultId(list);
    return {
      templates: [presentBuiltin(defaultId), ...list.map((t) => presentTemplate(t, defaultId))],
      defaultTemplateId: defaultId
    };
  });

  // 保存自定义模板（可设默认）
  router.add('POST', '/api/greeting-templates', async (req) => {
    const body = await bodyOf(req);
    return withLock(async () => {
      const list = await loadTemplates();
      if (list.length >= TEMPLATE_LIMITS.templatesMax) throw new HttpError(400, 'INVALID_REQUEST', `模板数量已达上限（${TEMPLATE_LIMITS.templatesMax} 个）`);
      const at = nowIso();
      const prepared = prepareTemplateForSave({
        name: body.name,
        rawText: body.rawText !== undefined ? body.rawText : body.text,
        segments: body.segments,
        isDefault: body.isDefault === true || body.is_default === true,
        id: createId('tpl'),
        createdAt: at,
        updatedAt: at,
        version: 1
      });
      if (prepared.error) failFromResult(prepared);
      const template = prepared.template;
      if (template.isDefault) {
        for (const item of list) item.isDefault = false;
      }
      list.push(template);
      await saveTemplates(list);
      const defaultId = computeDefaultId(list);
      return { template: presentTemplate(template, defaultId), defaultTemplateId: defaultId };
    });
  });

  // 手改另存为模板（当前上下文值反向识别为动态字段；示例值不入库）
  router.add('POST', '/api/greeting-templates/from-text', async (req) => {
    const body = await bodyOf(req);
    return withLock(async () => {
      const list = await loadTemplates();
      if (list.length >= TEMPLATE_LIMITS.templatesMax) throw new HttpError(400, 'INVALID_REQUEST', `模板数量已达上限（${TEMPLATE_LIMITS.templatesMax} 个）`);
      const text = body.text !== undefined ? body.text : body.rawText;
      if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'INVALID_REQUEST', '请提供需要另存的话术文本（text）');
      const profile = normalizeProfile((await store.getSection('profile')) || {});
      let resume = null;
      let job = null;
      const resumeId = cleanStr(body.resumeId, 120);
      if (resumeId) {
        const resumes = await store.getSection('resumes');
        resume = (Array.isArray(resumes) ? resumes : []).find((r) => r && r.id === resumeId) || null;
        if (!resume) throw new HttpError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
      }
      const jobId = cleanStr(body.jobId, 120);
      if (jobId) {
        const jobs = await store.getSection('jobs');
        job = (Array.isArray(jobs) ? jobs : []).find((j) => j && j.id === jobId) || null;
        if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', '岗位不存在或已被删除');
      }
      const at = nowIso();
      const result = fromTextToTemplate(text, {
        name: body.name,
        isDefault: body.isDefault === true || body.is_default === true,
        id: createId('tpl'),
        now: at,
        context: { profile, resume, job: job || {} }
      });
      if (result.error) failFromResult(result);
      const template = result.template;
      template.version = 1;
      template.createdAt = at;
      template.updatedAt = at;
      template.sampleValues = [];
      if (template.isDefault) {
        for (const item of list) item.isDefault = false;
      }
      list.push(template);
      await saveTemplates(list);
      const defaultId = computeDefaultId(list);
      return {
        template: presentTemplate(template, defaultId),
        defaultTemplateId: defaultId,
        fieldsUsed: result.fieldsUsed || [],
        warnings: result.warnings || []
      };
    });
  });

  // 恢复内置默认（不清空自定义模板）
  router.add('POST', '/api/greeting-templates/restore-default', async () => {
    return withLock(async () => {
      const list = await loadTemplates();
      for (const item of list) item.isDefault = false;
      await saveTemplates(list);
      return { defaultTemplateId: DEFAULT_TEMPLATE_ID, template: presentBuiltin(DEFAULT_TEMPLATE_ID) };
    });
  });

  // 设置默认模板（静态路由先于 /:id）
  router.add('PUT', '/api/greeting-templates/default', async (req) => {
    const body = await bodyOf(req);
    const templateId = validateTemplateIdInput(body);
    return withLock(async () => {
      const list = await loadTemplates();
      if (templateId === DEFAULT_TEMPLATE_ID) {
        for (const item of list) item.isDefault = false;
        await saveTemplates(list);
        return { defaultTemplateId: DEFAULT_TEMPLATE_ID, template: presentBuiltin(DEFAULT_TEMPLATE_ID) };
      }
      const target = list.find((t) => t.id === templateId);
      if (!target) throw new HttpError(404, 'TEMPLATE_NOT_FOUND', '模板不存在或已被删除');
      for (const item of list) item.isDefault = item.id === templateId;
      target.updatedAt = nowIso();
      await saveTemplates(list);
      return { defaultTemplateId: templateId, template: presentTemplate(target, templateId) };
    });
  });

  // 修改自定义模板（内置不可改：403 BUILTIN_TEMPLATE）
  router.add('PUT', '/api/greeting-templates/:id', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    if (id === DEFAULT_TEMPLATE_ID) throw new HttpError(403, 'BUILTIN_TEMPLATE', '内置默认模板不可修改，请另存为自定义模板');
    return withLock(async () => {
      const list = await loadTemplates();
      const index = list.findIndex((t) => t.id === id);
      if (index < 0) throw new HttpError(404, 'TEMPLATE_NOT_FOUND', '模板不存在或已被删除');
      const existing = list[index];
      if (existing.builtin === true) throw new HttpError(403, 'BUILTIN_TEMPLATE', '内置默认模板不可修改，请另存为自定义模板');
      const at = nowIso();
      const hasContentUpdate = body.rawText !== undefined || body.segments !== undefined;
      const prepared = prepareTemplateForSave({
        name: body.name !== undefined ? body.name : existing.name,
        rawText: hasContentUpdate ? body.rawText : undefined,
        segments: body.segments !== undefined ? body.segments : (hasContentUpdate ? undefined : existing.segments),
        isDefault: body.isDefault !== undefined ? body.isDefault === true : existing.isDefault === true,
        id: existing.id,
        createdAt: existing.createdAt || at,
        updatedAt: at,
        version: (Number(existing.version) || 1) + 1
      });
      if (prepared.error) failFromResult(prepared);
      const next = prepared.template;
      if (body.isDefault === true) {
        for (const item of list) item.isDefault = item.id === id;
      } else {
        next.isDefault = existing.isDefault === true && body.isDefault !== false;
        if (body.isDefault === false) next.isDefault = false;
      }
      list[index] = next;
      await saveTemplates(list);
      const defaultId = computeDefaultId(list);
      return { template: presentTemplate(next, defaultId), defaultTemplateId: defaultId };
    });
  });

  // 删除自定义模板（内置不可删：403 BUILTIN_TEMPLATE；默认回退内置）
  router.add('DELETE', '/api/greeting-templates/:id', async (req, res, third) => {
    const id = pathParam(req, third, 'id');
    if (id === DEFAULT_TEMPLATE_ID) throw new HttpError(403, 'BUILTIN_TEMPLATE', '内置默认模板不可删除');
    return withLock(async () => {
      const list = await loadTemplates();
      const target = list.find((t) => t.id === id);
      if (!target) throw new HttpError(404, 'TEMPLATE_NOT_FOUND', '模板不存在或已被删除');
      if (target.builtin === true) throw new HttpError(403, 'BUILTIN_TEMPLATE', '内置默认模板不可删除');
      const next = list.filter((t) => t.id !== id);
      if (target.isDefault === true) {
        for (const item of next) item.isDefault = false;
      }
      await saveTemplates(next);
      return { ok: true, defaultTemplateId: computeDefaultId(next) };
    });
  });
}

export default { register };

#!/usr/bin/env node
// 侧边栏个性化话术（W7）联动测试：隔离静态托管 + 契约 API 桩 + 页面级 chrome 桩。
// 覆盖：模板选择/识别/保存默认/手改另存/恢复默认、只读预览零写入、临时修改、正式生成刷新与撤销、
//       身份守卫（换标签/换 URL/在途预览返回丢弃）、375px 与 320px 窄屏无横向溢出。
// 仅使用临时内存数据与本地回环随机端口，不连接真实工作台/真实数据/付费模型/4173/4180。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const EXT_DIR = path.join(ROOT, 'apps', 'extension');
const BUILTIN_ID = 'tpl_builtin_default';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
let failed = false;
function step(ok, name, detail = '') {
  if (!ok) failed = true;
  results.push({ ok, name });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const COMPLETE_JD = [
  '岗位职责：',
  '1. 负责 AI 产品需求分析与原型设计；',
  '2. 推动跨部门协作与版本迭代；',
  '3. 跟踪核心指标并持续优化。',
  '任职要求：',
  '1. 本科及以上学历，3 年以上产品经验；',
  '2. 熟悉数据分析与用户研究；',
  '3. 具备良好的沟通与项目推进能力。'
].join('\n');

let tick = 0;
const nowIso = () => new Date(Date.now() + (tick++)).toISOString();
const clone = (value) => JSON.parse(JSON.stringify(value));

function initialState() {
  return {
    profile: {
      basic: { name: '默认经历库候选人', title: '产品经理', email: 'profile@example.com', phone: '13800000000', location: '成都', summary: '5 年产品经验' },
      items: [{ id: 'p1', type: 'experience', title: '产品实习生', org: '经历库示例公司', role: '产品实习生', start: '2024-01', end: '2024-06', bullets: ['负责示例需求分析'], tags: [] }],
      skills: ['数据分析'],
      skillLines: [],
      customFields: [],
      customSections: [],
      sectionOrder: [],
      sectionTitles: {}
    },
    resumes: [
      {
        id: 'r_master', name: '主简历', kind: 'master', updatedAt: '2026-12-20T10:00:00.000Z', createdAt: '2026-12-10T10:00:00.000Z',
        content: {
          basic: { name: '简历主名', title: '产品经理', email: 'master@example.com', phone: '13900000000', location: '杭州', summary: '主简历摘要' },
          items: [{ id: 'i1', type: 'experience', title: '产品实习生', org: '晨星示例科技', role: '产品实习生', start: '2024-01', end: '2024-06', bullets: ['使用 Prompt 优化客服流程'], tags: [] }],
          skills: ['数据分析', 'Prompt'], skillLines: [], customFields: [], customSections: [], sectionOrder: [], sectionTitles: {}
        }
      },
      {
        id: 'r_tailored', name: '定制简历', kind: 'tailored', updatedAt: '2026-12-19T10:00:00.000Z', createdAt: '2026-12-09T10:00:00.000Z',
        content: {
          basic: { name: '定制简历名', title: '产品经理', email: 'tailored@example.com', phone: '13700000000', location: '上海', summary: '定制摘要' },
          items: [{ id: 'i2', type: 'experience', title: '产品实习生', org: '云帆示例网络', role: '产品实习生', start: '2023-01', end: '2023-06', bullets: ['完成活动运营复盘'], tags: [] }],
          skills: ['活动策划'], skillLines: [], customFields: [], customSections: [], sectionOrder: [], sectionTitles: {}
        }
      }
    ],
    jobs: [],
    applications: [],
    templates: [],
    defaultTemplateId: BUILTIN_ID,
    templateSeq: 0,
    undoSeq: 0
  };
}
let state = initialState();

const BUILTIN_TEMPLATE = {
  id: BUILTIN_ID,
  name: '默认打招呼模板',
  builtin: true,
  version: 1,
  segments: [
    { id: 'seg_1', kind: 'fixed', text: '您好！我是' },
    { id: 'seg_2', kind: 'dynamic', field: 'candidate.name', placeholder: '{{姓名}}', fallback: '求职者' },
    { id: 'seg_3', kind: 'fixed', text: '，看到' },
    { id: 'seg_4', kind: 'dynamic', field: 'job.company', placeholder: '{{公司}}', fallback: '贵公司' },
    { id: 'seg_5', kind: 'fixed', text: '正在招聘' },
    { id: 'seg_6', kind: 'dynamic', field: 'job.title', placeholder: '{{岗位}}', fallback: '该岗位' },
    { id: 'seg_7', kind: 'fixed', text: '，我对该岗位很感兴趣。\n\n我具备' },
    { id: 'seg_8', kind: 'dynamic', field: 'candidate.skills', placeholder: '{{技能}}', fallback: '' },
    { id: 'seg_9', kind: 'fixed', text: '相关经验，期待与您进一步沟通，感谢您的时间！' }
  ],
  sampleValues: [],
  createdAt: '2026-12-25T08:00:00.000Z',
  updatedAt: '2026-12-25T08:00:00.000Z'
};

const PLACEHOLDER_FIELDS = {
  '姓名': 'candidate.name', '名字': 'candidate.name', name: 'candidate.name',
  '电话': 'candidate.phone', '手机': 'candidate.phone', phone: 'candidate.phone',
  '邮箱': 'candidate.email', email: 'candidate.email',
  '公司': 'job.company', '公司名': 'job.company', company: 'job.company',
  '岗位': 'job.title', '职位': 'job.title', '岗位名称': 'job.title', jobTitle: 'job.title',
  '技能': 'candidate.skills', skills: 'candidate.skills',
  '城市': 'candidate.location', '所在地': 'candidate.location',
  '求职意向': 'candidate.jobIntent'
};

function allTemplates() {
  const custom = state.templates.map((tpl) => ({ ...tpl, isDefault: tpl.id === state.defaultTemplateId }));
  return [{ ...BUILTIN_TEMPLATE, isDefault: state.defaultTemplateId === BUILTIN_ID }, ...custom];
}
function findTemplate(id) {
  if (id === BUILTIN_ID) return { ...BUILTIN_TEMPLATE, isDefault: state.defaultTemplateId === BUILTIN_ID };
  const tpl = state.templates.find((t) => t.id === id);
  return tpl ? { ...tpl, isDefault: tpl.id === state.defaultTemplateId } : null;
}

function parseReference(rawText) {
  const text = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  const sampleValues = [];
  const addSample = (value) => {
    const v = String(value || '').trim();
    if (v.length >= 2 && !sampleValues.includes(v)) sampleValues.push(v);
  };
  const pieces = [];
  // 先扫描占位符与确定性示例片段，按出现位置切分固定/动态段
  const patterns = [
    { re: /\{\{([^{}]{1,20})\}\}/g, type: 'placeholder' },
    { re: /(?:我是|我叫)([^，,。！!\n]{1,12})/g, type: 'name' },
    { re: /(?:来自|就职于)([^，,。！!\n]{1,16})/g, type: 'company' },
    { re: /(?:应聘|申请|求职)([^，,。！!\n]{1,16}?)(?:岗位|职位)/g, type: 'title' },
    { re: /1[3-9]\d{9}/g, type: 'phone' }
  ];
  const hits = [];
  for (const pattern of patterns) {
    let m;
    pattern.re.lastIndex = 0;
    while ((m = pattern.re.exec(text))) {
      let start = m.index;
      let end = m.index + m[0].length;
      let field = '';
      let placeholder = '';
      let sample = '';
      if (pattern.type === 'placeholder') {
        const key = m[1].trim();
        field = PLACEHOLDER_FIELDS[key] || `custom.${key}`;
        placeholder = `{{${key}}}`;
      } else if (pattern.type === 'name') {
        field = 'candidate.name'; placeholder = '{{姓名}}'; sample = m[1];
        start = m.index; end = m.index + m[0].length;
      } else if (pattern.type === 'company') {
        field = 'job.company'; placeholder = '{{公司}}'; sample = m[1];
      } else if (pattern.type === 'title') {
        field = 'job.title'; placeholder = '{{岗位}}'; sample = m[1];
        // 把“应聘XX岗位”整体替换为“应聘{{岗位}}岗位”，保留固定前后缀
        start = m.index + 2; end = m.index + 2 + m[1].length;
      } else if (pattern.type === 'phone') {
        field = 'candidate.phone'; placeholder = '{{电话}}'; sample = m[0];
      }
      if (field) hits.push({ start, end, field, placeholder, sample, raw: m[0] });
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const filtered = [];
  let lastEnd = -1;
  for (const hit of hits) {
    if (hit.start < lastEnd) continue;
    filtered.push(hit);
    lastEnd = hit.end;
  }
  let cursor = 0;
  const segments = [];
  let segIndex = 0;
  const pushFixed = (value) => {
    if (!value) return;
    segments.push({ id: `seg_${++segIndex}`, kind: 'fixed', text: value });
  };
  const warnings = [];
  for (const hit of filtered) {
    if (hit.start > cursor) pushFixed(text.slice(cursor, hit.start));
    if (hit.field.startsWith('custom.')) warnings.push(`未知占位符 ${hit.placeholder} 已按自定义字段处理`);
    segments.push({ id: `seg_${++segIndex}`, kind: 'dynamic', field: hit.field, placeholder: hit.placeholder, fallback: '' });
    if (hit.sample) addSample(hit.sample);
    cursor = hit.end;
  }
  if (cursor < text.length) pushFixed(text.slice(cursor));
  if (!segments.length) segments.push({ id: 'seg_1', kind: 'fixed', text });
  const fieldsUsed = [...new Set(segments.filter((s) => s.kind === 'dynamic').map((s) => s.field))];
  return { template: { segments, sampleValues }, fieldsUsed, unknownPlaceholders: fieldsUsed.filter((f) => f.startsWith('custom.')), warnings };
}

function resolveContext(job, body) {
  const profile = state.profile || {};
  const pBasic = profile.basic || {};
  let resume = null;
  let identitySource = 'profile';
  if (body && body.useProfile === true) {
    resume = null;
    identitySource = 'profile';
  } else if (body && body.resumeId) {
    resume = state.resumes.find((r) => r.id === body.resumeId) || null;
    if (!resume) return { error: { status: 404, code: 'RESUME_NOT_FOUND', message: '未找到所选简历' } };
    identitySource = 'resume';
  } else {
    resume = state.resumes.find((r) => r.kind === 'master') || state.resumes[0] || null;
    identitySource = resume ? 'resume' : 'profile';
  }
  const content = resume && resume.content ? resume.content : {};
  const cBasic = content.basic || {};
  const skills = Array.isArray(content.skills) && content.skills.length
    ? content.skills
    : (Array.isArray(profile.skills) ? profile.skills : []);
  return {
    resumeId: resume ? resume.id : null,
    identitySource,
    fields: {
      'candidate.name': pBasic.name || cBasic.name || '',
      'candidate.phone': pBasic.phone || cBasic.phone || '',
      'candidate.email': pBasic.email || cBasic.email || '',
      'job.company': job.company || '',
      'job.title': job.title || '',
      'candidate.skills': skills.join('、'),
      'candidate.experience': (content.items && content.items[0] && content.items[0].org) || '',
      // 城市与求职意向默认不自动写入
      'candidate.location': '',
      'candidate.jobIntent': ''
    }
  };
}

function fillTemplate(template, fields, overrides, warnings) {
  const resolved = { ...fields };
  for (const [key, value] of Object.entries(overrides || {})) {
    if (typeof value === 'string' && value.trim()) resolved[key] = value.trim();
  }
  const missingFields = [];
  const missingSeen = new Set();
  const usedFields = [];
  const segmentsOut = [];
  for (const seg of Array.isArray(template.segments) ? template.segments : []) {
    if (seg.kind === 'dynamic') {
      const field = String(seg.field || '');
      usedFields.push(field);
      if ((field === 'candidate.location' || field === 'candidate.jobIntent') && !overrides?.[field]) {
        if (!warnings.includes('LOCATION_TITLE_OMITTED')) warnings.push('LOCATION_TITLE_OMITTED');
        resolved[field] = '';
      }
      const value = resolved[field] !== undefined ? resolved[field] : '';
      const hasOverride = Boolean(overrides && typeof overrides[field] === 'string' && overrides[field].trim());
      if (!String(value).trim() && !hasOverride && !(seg.fallback && String(seg.fallback).trim())) {
        if (!missingSeen.has(field)) {
          missingSeen.add(field);
          missingFields.push({ field, label: field.startsWith('custom.') ? field.slice(7) : field });
        }
      }
      const finalValue = String(value || seg.fallback || '');
      segmentsOut.push({ id: seg.id, kind: 'dynamic', field, value: finalValue, missing: !finalValue.trim() });
      continue;
    }
    segmentsOut.push({ id: seg.id, kind: 'fixed', text: String(seg.text || '') });
  }
  const text = (Array.isArray(template.segments) ? template.segments : []).map((seg) => {
    if (seg.kind !== 'dynamic') return String(seg.text || '');
    const field = String(seg.field || '');
    const value = resolved[field] !== undefined ? resolved[field] : '';
    return String(value || seg.fallback || '');
  }).join('');
  return { text, segments: segmentsOut, resolvedFields: resolved, missingFields, usedFields };
}

function previewHashFor(job, template, resumeId, useProfile, overrides) {
  const payload = JSON.stringify({
    jobId: job.id,
    jobUpdatedAt: job.updatedAt,
    templateId: template.id,
    templateUpdatedAt: template.updatedAt || '',
    resumeId: resumeId || null,
    useProfile: Boolean(useProfile),
    overrides: Object.keys(overrides || {}).sort().map((k) => [k, overrides[k]])
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function templateFromText(body) {
  const text = String(body.text || '').replace(/\r\n?/g, '\n');
  const job = state.jobs.find((j) => j.id === body.jobId) || null;
  const ctx = job ? resolveContext(job, body) : null;
  const fields = ctx && ctx.fields ? ctx.fields : {};
  const values = [
    ['candidate.name', fields['candidate.name'], '{{姓名}}'],
    ['job.company', fields['job.company'], '{{公司}}'],
    ['job.title', fields['job.title'], '{{岗位}}'],
    ['candidate.skills', fields['candidate.skills'], '{{技能}}']
  ].filter(([, value]) => typeof value === 'string' && value.trim().length >= 2);
  const sampleValues = [];
  const segments = [];
  let segIndex = 0;
  let cursor = 0;
  const hits = [];
  for (const [field, value, placeholder] of values) {
    let from = 0;
    while (from < text.length) {
      const idx = text.indexOf(value, from);
      if (idx < 0) break;
      hits.push({ start: idx, end: idx + value.length, field, placeholder, value });
      from = idx + value.length;
    }
  }
  hits.sort((a, b) => a.start - b.start);
  for (const hit of hits) {
    if (hit.start < cursor) continue;
    if (hit.start > cursor) segments.push({ id: `seg_${++segIndex}`, kind: 'fixed', text: text.slice(cursor, hit.start) });
    segments.push({ id: `seg_${++segIndex}`, kind: 'dynamic', field: hit.field, placeholder: hit.placeholder, fallback: '' });
    if (!sampleValues.includes(hit.value)) sampleValues.push(hit.value);
    cursor = hit.end;
  }
  if (cursor < text.length) segments.push({ id: `seg_${++segIndex}`, kind: 'fixed', text: text.slice(cursor) });
  if (!segments.length) segments.push({ id: 'seg_1', kind: 'fixed', text });
  return { segments, sampleValues };
}

/* ------------------------------ 隔离契约 API 桩 ------------------------------ */
const requests = [];
const calls = { preview: [], formal: [], undo: [], parse: [], saveTemplate: [], fromText: [], defaultTemplate: [], restoreDefault: [], legacyGreeting: [] };
const delay = { previewMs: 0, formalMs: 0 };
const probe = { mode: 'templates' };

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const method = req.method;
  if (u.pathname.startsWith('/api/')) {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
    requests.push({ method, path: u.pathname, body, headers: req.headers });
    const json = (obj, status = 200) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(obj));
    };
    if (u.pathname === '/api/health' && method === 'GET') {
      return json({ ok: true, version: '2.0.0', ai: { mode: 'live', textModel: 'stub-model', caps: { text: true, vision: true, audio: false } } });
    }
    if (u.pathname === '/api/state' && method === 'GET') {
      return json({
        profile: state.profile,
        resumes: state.resumes,
        jobs: state.jobs,
        applications: state.applications,
        interviews: [],
        reviews: [],
        settings: { mode: 'live', textModel: 'stub-model' },
        ai: { mode: 'live', textModel: 'stub-model', caps: { text: true, vision: true, audio: false } }
      });
    }
    if (u.pathname === '/api/jobs' && method === 'POST') {
      const job = { id: `job_${state.jobs.length + 1}`, ...body, status: 'new', greeting: null, source: body.source || 'extension', createdAt: nowIso(), updatedAt: nowIso() };
      state.jobs.push(job);
      return json({ job });
    }
    const jobMatch = /^\/api\/jobs\/([^/]+)$/.exec(u.pathname);
    if (jobMatch && method === 'PUT') {
      const job = state.jobs.find((j) => j.id === jobMatch[1]);
      if (!job) return json({ error: { code: 'JOB_NOT_FOUND', message: '未找到岗位' } }, 404);
      Object.assign(job, body, { updatedAt: nowIso() });
      return json({ job });
    }
    if (u.pathname === '/api/applications/progress' && method === 'POST') {
      return json({ application: { id: 'app_1', jobId: body.jobId, stage: 'todo', progress: body.progress || {} } });
    }
    if (u.pathname === '/api/greeting-templates' && method === 'GET') {
      if (probe.mode === 'abort') {
        req.socket.destroy();
        return;
      }
      if (probe.mode === '500') return json({ error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用' } }, 500);
      if (probe.mode === '429') return json({ error: { code: 'RATE_LIMITED', message: '请求过于频繁，请稍后重试' } }, 429);
      if (probe.mode === 'empty') return json({ templates: [], defaultTemplateId: BUILTIN_ID });
      if (probe.mode === 'bad') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('not-json-response');
        return;
      }
      if (probe.mode === '404' || probe.mode === '405' || probe.mode === '501') {
        return json({ error: { code: 'NOT_FOUND', message: '未提供模板接口' } }, Number(probe.mode));
      }
      return json({ templates: allTemplates(), defaultTemplateId: state.defaultTemplateId });
    }
    if (u.pathname === '/api/greeting-templates/parse' && method === 'POST') {
      calls.parse.push(body);
      return json(parseReference(body.rawText));
    }
    if (u.pathname === '/api/greeting-templates' && method === 'POST') {
      calls.saveTemplate.push(body);
      const segments = Array.isArray(body.segments) && body.segments.length
        ? body.segments
        : (body.rawText ? parseReference(body.rawText).template.segments : [{ id: 'seg_1', kind: 'fixed', text: '' }]);
      const tpl = {
        id: `tpl_custom_${++state.templateSeq}`,
        name: String(body.name || '自定义话术模板'),
        builtin: false,
        version: 1,
        segments,
        sampleValues: Array.isArray(body.sampleValues) ? body.sampleValues : [],
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      state.templates.push(tpl);
      if (body.isDefault === true) state.defaultTemplateId = tpl.id;
      return json({ template: { ...tpl, isDefault: state.defaultTemplateId === tpl.id } });
    }
    if (u.pathname === '/api/greeting-templates/default' && method === 'PUT') {
      calls.defaultTemplate.push(body);
      const tpl = findTemplate(body.templateId);
      if (!tpl) return json({ error: { code: 'TEMPLATE_NOT_FOUND', message: '未找到模板' } }, 404);
      state.defaultTemplateId = tpl.id;
      return json({ defaultTemplateId: state.defaultTemplateId, template: { ...tpl, isDefault: true } });
    }
    if (u.pathname === '/api/greeting-templates/restore-default' && method === 'POST') {
      calls.restoreDefault.push(body);
      state.defaultTemplateId = BUILTIN_ID;
      return json({ defaultTemplateId: BUILTIN_ID, template: { ...BUILTIN_TEMPLATE, isDefault: true } });
    }
    if (u.pathname === '/api/greeting-templates/from-text' && method === 'POST') {
      calls.fromText.push(body);
      const built = templateFromText(body);
      const tpl = {
        id: `tpl_custom_${++state.templateSeq}`,
        name: String(body.name || '手改话术模板'),
        builtin: false,
        version: 1,
        segments: built.segments,
        sampleValues: built.sampleValues,
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      state.templates.push(tpl);
      if (body.isDefault === true) state.defaultTemplateId = tpl.id;
      return json({ template: { ...tpl, isDefault: state.defaultTemplateId === tpl.id } });
    }
    const previewMatch = /^\/api\/jobs\/([^/]+)\/greeting\/preview$/.exec(u.pathname);
    if (previewMatch && method === 'POST') {
      calls.preview.push(body);
      if (delay.previewMs) await sleep(delay.previewMs);
      const job = state.jobs.find((j) => j.id === previewMatch[1]);
      if (!job) return json({ error: { code: 'JOB_NOT_FOUND', message: '未找到岗位' } }, 404);
      const template = findTemplate(body.templateId || state.defaultTemplateId);
      if (!template) return json({ error: { code: 'TEMPLATE_NOT_FOUND', message: '未找到模板' } }, 404);
      const ctx = resolveContext(job, body);
      if (ctx.error) return json({ error: { code: ctx.error.code, message: ctx.error.message } }, ctx.error.status);
      const warnings = [];
      const filled = fillTemplate(template, ctx.fields, body.overrides, warnings);
      const previewHash = previewHashFor(job, template, ctx.resumeId, body.useProfile, body.overrides);
      return json({
        previewId: `prev_${Date.now()}`,
        previewHash,
        jobId: job.id,
        jobUpdatedAt: job.updatedAt,
        resumeId: ctx.resumeId,
        identitySource: ctx.identitySource,
        templateId: template.id,
        templateName: template.name,
        text: filled.text,
        tips: ['发送前核对岗位名称与姓名', '仅标记，不代发'],
        segments: filled.segments,
        resolvedFields: filled.resolvedFields,
        missingFields: filled.missingFields,
        warnings,
        source: 'local',
        offline: true,
        generatedAt: nowIso()
      });
    }
    const formalMatch = /^\/api\/jobs\/([^/]+)\/greeting\/formal$/.exec(u.pathname);
    if (formalMatch && method === 'POST') {
      calls.formal.push(body);
      if (delay.formalMs) await sleep(delay.formalMs);
      const job = state.jobs.find((j) => j.id === formalMatch[1]);
      if (!job) return json({ error: { code: 'JOB_NOT_FOUND', message: '未找到岗位' } }, 404);
      if (body.confirm !== true) return json({ error: { code: 'CONFIRM_REQUIRED', message: '正式生成必须显式确认' } }, 400);
      if (!body.previewHash || typeof body.manualText !== 'string' || !body.manualText.trim()) {
        return json({ error: { code: 'INVALID_REQUEST', message: '正式生成必须同时携带 previewHash 与已确认全文 manualText' } }, 400);
      }
      if (body.expectedUpdatedAt && body.expectedUpdatedAt !== job.updatedAt) {
        return json({ error: { code: 'JOB_CHANGED', message: '岗位已变化，请重新预览' } }, 409);
      }
      const template = findTemplate(body.templateId || state.defaultTemplateId);
      if (!template) return json({ error: { code: 'TEMPLATE_NOT_FOUND', message: '未找到模板' } }, 404);
      const ctx = resolveContext(job, body);
      if (ctx.error) return json({ error: { code: ctx.error.code, message: ctx.error.message } }, ctx.error.status);
      const currentHash = previewHashFor(job, template, ctx.resumeId, body.useProfile, body.overrides);
      if (body.previewHash !== currentHash) {
        return json({ error: { code: 'PREVIEW_STALE', message: '预览已过期，请重新预览' }, currentPreviewHash: currentHash }, 409);
      }
      const warnings = [];
      const filled = fillTemplate(template, ctx.fields, body.overrides, warnings);
      const confirmedText = body.manualText;
      if (!confirmedText.trim()) return json({ error: { code: 'GREETING_REQUIRED', message: '话术文本不能为空' } }, 400);
      const currentValues = Object.values(ctx.fields || {}).filter((v) => typeof v === 'string' && v.trim());
      for (const sample of template.sampleValues || []) {
        if (typeof sample !== 'string' || sample.trim().length < 2) continue;
        const value = sample.trim();
        // 与当前上下文相同的值不算示例泄漏；仅拦截与当前上下文不同的示例值
        const sameAsCurrent = currentValues.some((v) => v === value || v.includes(value) || value.includes(v));
        if (!sameAsCurrent && confirmedText.includes(value)) {
          return json({ error: { code: 'TEMPLATE_SAMPLE_LEAK', message: '话术中仍含参考示例信息' } }, 422);
        }
      }
      const previousStatus = job.status || 'new';
      const laterStatuses = new Set(['contacted', 'resume_sent', 'interviewing', 'offer', 'rejected']);
      const nextStatus = laterStatuses.has(previousStatus) ? previousStatus : 'greeted';
      const undo = { undoId: `undo_${++state.undoSeq}`, previousStatus, atStatus: nextStatus };
      const greeting = {
        text: confirmedText,
        tips: ['发送前核对岗位名称与姓名', '仅标记，不代发'],
        updatedAt: nowIso(),
        templateId: template.id,
        templateName: template.name,
        templateVersion: template.version || 1,
        source: 'local',
        offline: true,
        previewHash: currentHash,
        undo
      };
      job.greeting = greeting;
      job.status = nextStatus;
      job.updatedAt = nowIso();
      return json({
        greeting,
        job,
        markedSent: true,
        applicationsTouched: false,
        sentExternally: false,
        undo: { undoId: undo.undoId, previousStatus: undo.previousStatus },
        source: 'local',
        offline: true,
        previewHash: currentHash,
        generatedAt: nowIso()
      });
    }
    const undoMatch = /^\/api\/jobs\/([^/]+)\/greeting\/undo$/.exec(u.pathname);
    if (undoMatch && method === 'POST') {
      calls.undo.push(body);
      const job = state.jobs.find((j) => j.id === undoMatch[1]);
      if (!job) return json({ error: { code: 'JOB_NOT_FOUND', message: '未找到岗位' } }, 404);
      const currentUndo = job.greeting && job.greeting.undo && typeof job.greeting.undo === 'object' ? job.greeting.undo : null;
      if (!currentUndo || !body.undoId || currentUndo.undoId !== body.undoId || (currentUndo.atStatus && job.status !== currentUndo.atStatus)) {
        return json({ error: { code: 'UNDO_CONFLICT', message: '撤销标记已过期或岗位状态已变化' } }, 409);
      }
      const previousStatus = currentUndo.previousStatus || 'new';
      job.greeting = { ...job.greeting, undo: null };
      job.status = previousStatus;
      job.updatedAt = nowIso();
      return json({ ok: true, job, greeting: job.greeting, previousStatus, status: job.status });
    }
    const legacyGreetMatch = /^\/api\/jobs\/([^/]+)\/greeting$/.exec(u.pathname);
    if (legacyGreetMatch && method === 'PUT') {
      calls.legacyGreeting.push({ method, path: u.pathname, body });
      const job = state.jobs.find((j) => j.id === legacyGreetMatch[1]);
      if (!job) return json({ error: { code: 'JOB_NOT_FOUND', message: '未找到岗位' } }, 404);
      job.greeting = { ...(job.greeting || {}), ...body, updatedAt: nowIso() };
      return json({ greeting: job.greeting, job });
    }
    if (legacyGreetMatch && method === 'POST') {
      calls.legacyGreeting.push({ method, path: u.pathname, body });
      const job = state.jobs.find((j) => j.id === legacyGreetMatch[1]);
      if (!job) return json({ error: { code: 'JOB_NOT_FOUND', message: '未找到岗位' } }, 404);
      const greeting = { text: '旧版生成话术：您好，我是默认经历库候选人。', tips: ['旧版兼容'], updatedAt: nowIso() };
      job.greeting = greeting;
      job.status = 'greeted';
      job.updatedAt = nowIso();
      return json({ job, greeting });
    }
    return json({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
  }
  const rel = decodeURIComponent(u.pathname === '/' ? '/sidepanel.html' : u.pathname);
  const file = path.resolve(EXT_DIR, `.${rel}`);
  if (!file.startsWith(EXT_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Not Found');
    return;
  }
  const ext = path.extname(file);
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  res.setHeader('Content-Type', mime[ext] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const sidepanelUrl = `${base}/sidepanel.html`;
assert.notEqual(server.address().port, 4180);
assert.notEqual(server.address().port, 4173);

const executablePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath: fs.existsSync(executablePath) ? executablePath : undefined, headless: true });

function chromeMockScript({ initial, baseUrl }) {
  const store = { workbenchBase: baseUrl, ...(initial || {}) };
  window.__gt = {
    base: baseUrl,
    store,
    tab: { id: 7, url: 'https://www.zhipin.com/job_detail/a.html' },
    extraction: {
      title: 'AI 产品经理',
      company: '澄光智能科技有限公司',
      location: '杭州',
      salary: '25k-40k',
      jdText: '岗位职责：\n1. 负责 AI 产品需求分析与原型设计；\n2. 推动跨部门协作与版本迭代；\n3. 跟踪核心指标并持续优化。\n任职要求：\n1. 本科及以上学历，3 年以上产品经验；\n2. 熟悉数据分析与用户研究；\n3. 具备良好的沟通与项目推进能力。',
      requirementsText: '本科及以上学历，3 年以上产品经验\n熟悉数据分析与用户研究',
      responsibilitiesText: '负责 AI 产品需求分析与原型设计',
      url: 'https://www.zhipin.com/job_detail/a.html?ka=secret',
      pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘',
      warnings: []
    },
    probe: {
      url: 'https://www.zhipin.com/job_detail/a.html?ka=secret',
      pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘',
      title: 'AI 产品经理',
      company: '澄光智能科技有限公司'
    },
    probeAvailable: true,
    onActivated: [],
    onUpdated: [],
    onRemoved: []
  };
  window.__emitActivated = (tabId) => { window.__gt.onActivated.forEach((fn) => fn({ tabId })); };
  window.__emitUpdated = (tabId, info) => { window.__gt.onUpdated.forEach((fn) => fn(tabId, info, window.__gt.tab)); };
  window.chrome = {
    runtime: { getManifest: () => ({ version: '3.0.0' }) },
    storage: {
      local: {
        get: async (k) => (k ? (Object.prototype.hasOwnProperty.call(store, k) ? { [k]: store[k] } : {}) : { ...store }),
        set: async (o) => Object.assign(store, o),
        remove: async (k) => { delete store[k]; }
      },
      onChanged: { addListener() {} }
    },
    tabs: {
      query: async () => [{ id: window.__gt.tab.id, url: window.__gt.tab.url }],
      get: async (id) => ({ id, url: window.__gt.tab.url }),
      getCurrent: async () => null,
      onActivated: { addListener: (fn) => window.__gt.onActivated.push(fn) },
      onUpdated: { addListener: (fn) => window.__gt.onUpdated.push(fn) },
      onRemoved: { addListener: (fn) => window.__gt.onRemoved.push(fn) }
    },
    scripting: {
      executeScript: async ({ func, files }) => {
        if (typeof func === 'function') {
          if (!window.__gt.probeAvailable) return [{ result: null }];
          return [{ result: { ...window.__gt.probe } }];
        }
        if (files && files.length) return [{ result: { ...window.__gt.extraction } }];
        return [{ result: null }];
      }
    }
  };
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => { window.__copiedText = String(text); } }
    });
  } catch { /* ignore */ }
}

const pageErrors = [];
const consoleErrors = [];
let context = null;
let page = null;

async function openPage(initialStorage = {}, viewport = { width: 375, height: 812 }, options = {}) {
  const ctx = await browser.newContext({ viewport, locale: 'zh-CN' });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => pageErrors.push(e.message));
  pg.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  await pg.addInitScript(chromeMockScript, { initial: initialStorage, baseUrl: base });
  await pg.goto(sidepanelUrl, { waitUntil: 'load' });
  await pg.waitForSelector('#read-job-btn', { state: 'visible', timeout: 8000 });
  await waitFor(async () => /已连接/.test(await pg.locator('#connection-chip').innerText()), '连接桩服务');
  if (options.expectTemplates !== false) {
    await waitFor(async () => await pg.locator('#greeting-template-bar').evaluate((el) => !el.hidden), '模板栏显示（新接口模式）');
  }
  await waitFor(async () => (await pg.locator('#resume-select option').count()) >= 3, '加载简历选项');
  return { ctx, pg };
}

const waitFor = async (fn, label, timeout = 8000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await sleep(80);
  }
  throw new Error(`等待超时：${label}`);
};

const snapState = () => clone({
  jobs: state.jobs,
  applications: state.applications,
  templates: state.templates,
  defaultTemplateId: state.defaultTemplateId,
  resumes: state.resumes,
  profile: state.profile
});
// 只读预览/识别按契约使用 POST，但不得产生任何业务写入，因此不计入写请求
const writesSince = (startIndex) => requests.slice(startIndex).filter((r) => {
  if (r.method === 'GET') return false;
  if (/\/greeting\/preview$/.test(r.path) || /\/greeting-templates\/parse$/.test(r.path)) return false;
  return true;
});

try {
  const opened = await openPage();
  context = opened.ctx;
  page = opened.pg;

  /* 1. 模板栏与 375px 初始窄屏布局 */
  assert.equal(await page.locator('#template-select').inputValue(), BUILTIN_ID, '默认选中默认模板');
  assert.match(await page.locator('#template-select option:checked').innerText(), /默认打招呼模板（内置·默认）/);
  assert.equal(await page.locator('#generate-greeting-btn').innerText(), '预览话术（不写入）');
  assert.equal(await page.locator('#generate-greeting-btn').isDisabled(), true, '未读取岗位前预览按钮禁用');
  assert.equal(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden), true, '未预览前不显示确认生成');
  assert.equal(await page.locator('#revise-block').evaluate((el) => el.hidden), true, '新流程隐藏旧改写块，避免绕过预览直接写入');
  let metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    readBottom: Math.round(document.querySelector('#read-job-btn').getBoundingClientRect().bottom),
    generateBottom: Math.round(document.querySelector('#generate-greeting-btn').getBoundingClientRect().bottom),
    templateBottom: Math.round(document.querySelector('#greeting-template-bar').getBoundingClientRect().bottom),
    viewportHeight: window.innerHeight
  }));
  assert.ok(metrics.scrollWidth <= metrics.innerWidth + 1, `375px 初始横向溢出：${metrics.scrollWidth} > ${metrics.innerWidth}`);
  assert.ok(metrics.templateBottom <= metrics.viewportHeight, '375px 模板栏在首屏可见');
  step(true, '375px 初始：模板选择默认选中内置默认模板；预览与确认入口清晰区分；无横向溢出');

  /* 2. 读取岗位并自动同步（唯一一次岗位字段写入） */
  await page.locator('#read-job-btn').click();
  await waitFor(async () => /已自动同步到工作台/.test(await page.locator('#sync-status').innerText()), '读取并自动同步');
  assert.equal(state.jobs.length, 1);
  const jobId = state.jobs[0].id;
  assert.equal(state.applications.length, 0, '读取/同步不自动创建投递');
  const snapshotAfterSync = snapState();
  const marker = requests.length;

  /* 3. 只读预览：零写入、未保存标注、来源标注、无城市/求职意向 */
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => (await page.locator('#greeting-input').inputValue()).trim().length > 0, '只读预览生成');
  const previewText = await page.locator('#greeting-input').inputValue();
  assert.equal(calls.preview.length, 1);
  assert.equal(calls.preview[0].templateId, BUILTIN_ID);
  assert.equal(calls.preview[0].resumeId, 'r_master', '默认沿用主简历');
  assert.equal(calls.preview[0].confirm, undefined, '预览请求不带 confirm');
  assert.equal(calls.formal.length, 0, '预览不得触发正式生成');
  assert.equal(calls.legacyGreeting.length, 0, '新流程不得回退旧写入接口');
  assert.deepEqual(snapState(), snapshotAfterSync, '预览后服务端状态必须完全不变');
  assert.deepEqual(writesSince(marker).map((r) => `${r.method} ${r.path}`), [], `预览后不得产生任何写请求：${JSON.stringify(writesSince(marker))}`);
  assert.equal(await page.locator('#greeting-preview-badge').evaluate((el) => el.hidden), false);
  assert.match(await page.locator('#greeting-preview-badge').innerText(), /试用预览.*未保存.*不写入/);
  assert.match(await page.locator('#greeting-source').innerText(), /本地模板（离线，不联网）/);
  assert.match(await page.locator('#greeting-bound-resume').innerText(), /绑定简历：主简历/);
  assert.match(previewText, /默认经历库候选人/, '身份取经历库');
  assert.match(previewText, /澄光智能科技有限公司/);
  assert.match(previewText, /AI 产品经理/);
  assert.match(previewText, /数据分析、Prompt/, '经历/技能取所选主简历');
  assert.ok(!previewText.includes('杭州') && !previewText.includes('成都') && !previewText.includes('求职意向'), '默认不写城市与求职意向');
  assert.match(await page.locator('#greeting-sync-note').innerText(), /预览未保存.*本地模板（离线，不联网）.*绑定简历：主简历.*身份来自经历库 · 经历来自主简历/);
  assert.equal(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden), false, '预览后显示确认生成');
  assert.equal(await page.locator('#greeting-sent-row').evaluate((el) => el.hidden), true, '预览不得显示已发送');
  step(true, '只读预览：POST preview 不带 confirm；服务端状态与写请求为 0；明确标注「试用预览·未保存·不写入」与本地模板来源');

  /* 4. 临时修改与复制：不自动同步、不写岗位 */
  const tempEdited = `${previewText}\n【临时调整】`;
  await page.locator('#greeting-input').fill(tempEdited);
  await sleep(800);
  assert.equal(calls.legacyGreeting.length, 0, '预览临时修改不得触发旧 PUT 保存');
  assert.deepEqual(writesSince(marker), [], '临时修改不得产生写请求');
  assert.deepEqual(snapState(), snapshotAfterSync, '临时修改不得改变服务端状态');
  assert.match(await page.locator('#greeting-preview-badge').innerText(), /临时修改.*未保存/);
  assert.match(await page.locator('#greeting-sync-note').innerText(), /临时修改仅本次预览生效.*不会写入岗位/);
  await page.locator('#copy-greeting-btn').click();
  await waitFor(async () => (await page.evaluate(() => window.__copiedText)) === tempEdited, '复制临时修改文本');
  assert.deepEqual(writesSince(marker), [], '复制不得产生写请求');
  step(true, '预览临时修改：不触发旧保存/不写岗位/不改变服务端状态；复制为当前临时文本');

  /* 5. 粘贴参考识别（仅预览不落库）→ 保存为模板（非默认） */
  await page.locator('#template-manage summary').click();
  const referenceText = '您好，我是张三，来自某某旧公司，应聘旧岗位，电话13900000000。\n\n我熟悉{{技能}}，也做过{{作品集}}，期待沟通！';
  await page.locator('#reference-text-input').fill(referenceText);
  await page.locator('#parse-template-btn').click();
  await waitFor(async () => await page.locator('#template-parse-result').evaluate((el) => !el.hidden), '识别结果预览');
  assert.equal(calls.parse.length, 1);
  assert.equal(calls.parse[0].rawText, referenceText);
  const parseText = await page.locator('#template-parse-result').innerText();
  assert.match(parseText, /仅预览，尚未保存模板/);
  assert.match(parseText, /示例值.*转为动态占位/);
  assert.match(parseText, /\{\{姓名\}\}|\{\{公司\}\}|\{\{岗位\}\}/);
  assert.match(parseText, /未知占位符.*\{\{作品集\}\}/);
  assert.equal(calls.saveTemplate.length, 0, '识别预览不得保存模板');
  assert.deepEqual(snapState(), snapshotAfterSync, '识别预览不得写入服务端');
  assert.deepEqual(writesSince(marker), [], '识别预览不得产生写请求');

  await page.locator('#template-name-input').fill('我的测试模板');
  await page.locator('#save-template-btn').click();
  await waitFor(async () => /已保存模板/.test(await page.locator('#template-status').innerText()), '保存识别模板');
  assert.equal(calls.saveTemplate.length, 1);
  assert.equal(calls.saveTemplate[0].name, '我的测试模板');
  assert.equal(calls.saveTemplate[0].isDefault, false);
  assert.ok(Array.isArray(calls.saveTemplate[0].segments) && calls.saveTemplate[0].segments.length > 0);
  const customTemplateId = state.templates[0].id;
  assert.equal(state.defaultTemplateId, BUILTIN_ID, '保存模板不自动改变默认模板');
  await waitFor(async () => (await page.locator('#template-select').inputValue()) === customTemplateId, '新模板被选中');
  const optionsText = await page.locator('#template-select').innerText();
  assert.match(optionsText, /我的测试模板/);
  assert.deepEqual(writesSince(marker).filter((r) => r.path.startsWith('/api/jobs')), [], '保存模板不得写岗位');
  step(true, '粘贴参考：识别固定/动态段并预览确认前不落库；保存为模板后选中新模板但不改变默认模板、不写岗位');

  /* 6. 新模板预览缺失字段：补全后需重新预览；临时修改后正式生成 */
  const markerPreview2 = requests.length;
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => (await page.locator('#greeting-missing').evaluate((el) => !el.hidden)), '缺失字段输入区');
  assert.equal(calls.preview.length, 2);
  assert.equal(calls.preview[1].templateId, customTemplateId);
  assert.deepEqual(snapState().jobs, snapshotAfterSync.jobs, '新模板预览仍不得写岗位');
  assert.deepEqual(writesSince(markerPreview2), [], '新模板预览零写入');
  assert.match(await page.locator('#greeting-missing').innerText(), /补全 作品集/);
  assert.equal(await page.locator('#greeting-missing [data-missing-field="custom.作品集"]').count(), 1);
  await page.locator('#greeting-missing [data-missing-field="custom.作品集"]').fill('我的作品集：example.com/demo');
  assert.equal(await page.locator('#confirm-greeting-btn').isDisabled(), true, '缺失字段修改后未重新预览前禁止确认生成');
  assert.match(await page.locator('#greeting-sync-note').innerText(), /缺失字段已修改.*重新点击「预览话术」/);
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => (await page.locator('#greeting-input').inputValue()).includes('我的作品集：example.com/demo'), '补全缺失字段后重新预览');
  assert.equal(calls.preview.length, 3);
  assert.deepEqual(calls.preview[2].overrides, { 'custom.作品集': '我的作品集：example.com/demo' });
  assert.equal(await page.locator('#greeting-missing').evaluate((el) => el.hidden), true, '补全后不再提示缺失');
  assert.equal(await page.locator('#confirm-greeting-btn').isDisabled(), false);
  const confirmedText = `${await page.locator('#greeting-input').inputValue()}\n【手改确认】`;
  const updatedAtBeforeFormal = state.jobs[0].updatedAt;
  await page.locator('#greeting-input').fill(confirmedText);
  await page.locator('#confirm-greeting-btn').click();
  await waitFor(async () => /已标记已发送/.test(await page.locator('#greeting-status').innerText()), '正式生成并标记已发送');
  assert.equal(calls.formal.length, 1);
  const formalBody = calls.formal[0];
  assert.equal(formalBody.confirm, true);
  assert.equal(formalBody.templateId, customTemplateId);
  assert.equal(formalBody.resumeId, 'r_master');
  assert.deepEqual(formalBody.overrides, { 'custom.作品集': '我的作品集：example.com/demo' });
  assert.equal(formalBody.manualText, confirmedText, '临时手改文本作为已确认文本提交');
  assert.ok(formalBody.previewHash, '确认预览时同时保留服务端返回的 previewHash');
  assert.equal(formalBody.manualText, confirmedText, '确认预览时同时传用户当前确认全文 manualText');
  assert.equal(state.jobs[0].greeting.text, confirmedText, '正式生成后岗位话术为已确认文本');
  assert.equal(state.jobs[0].status, 'greeted');
  assert.equal(state.jobs[0].greeting.templateId, customTemplateId);
  assert.equal(state.applications.length, 0, '正式生成不得创建/推进投递');
  assert.equal(calls.legacyGreeting.length, 0, '新流程不得调用旧写入接口');
  assert.equal(await page.locator('#greeting-sent-row').evaluate((el) => el.hidden), false);
  assert.equal(await page.locator('#greeting-preview-badge').evaluate((el) => el.hidden), true, '正式生成后隐藏试用预览标记');
  const formalStatus = await page.locator('#greeting-status').innerText();
  assert.match(formalStatus, /仅标记/);
  assert.match(formalStatus, /手动复制发送/);
  assert.match(formalStatus, /可撤销/);
  assert.match(await page.locator('#greeting-sync-note').innerText(), /已正式生成并写入岗位.*本地模板（离线，不联网）.*绑定简历：主简历/);
  step(true, '缺失字段补全需重新预览；确认生成带 confirm:true、模板、已确认文本与 overrides；写入岗位并标记已发送，不创建投递、不代发');

  /* 7. 撤销标记：POST /api/jobs/:id/greeting/undo {undoId} 恢复生成前状态，话术/临时手改保留、投递不变 */
  const writesBeforeUndo = requests.length;
  await page.locator('#greeting-undo-btn').click();
  await waitFor(async () => await page.locator('#greeting-sent-row').evaluate((el) => el.hidden), '撤销已发送标记');
  const undoRequest = requests.slice(writesBeforeUndo).find((r) => r.method === 'POST' && r.path === `/api/jobs/${jobId}/greeting/undo`);
  assert.ok(undoRequest, '新流程撤销应调用 POST /api/jobs/:id/greeting/undo');
  assert.deepEqual(undoRequest.body, { undoId: 'undo_1' });
  assert.equal(calls.undo.length, 1);
  assert.equal(requests.slice(writesBeforeUndo).some((r) => r.method === 'PUT' && r.path === `/api/jobs/${jobId}`), false, '新流程撤销不得硬重置 PUT status:new');
  assert.equal(state.jobs[0].status, 'new');
  assert.equal(state.jobs[0].greeting.text, confirmedText, '撤销标记保留话术内容');
  assert.notEqual(state.jobs[0].updatedAt, updatedAtBeforeFormal, '撤销不得回滚时间');
  assert.equal(state.applications.length, 0, '撤销标记不改投递');
  assert.equal((await page.locator('#greeting-input').inputValue()), confirmedText, '撤销后编辑框保留话术');
  assert.match(await page.locator('#greeting-status').innerText(), /已撤销/);
  assert.match(await page.locator('#greeting-status').innerText(), /恢复生成前岗位状态/);
  step(true, '撤销标记：POST greeting/undo 传 undoId 恢复生成前状态，保留话术与手改、不回滚时间、不触碰投递');

  /* 8. 保存默认（刷新后仍在）→ 恢复默认（保留自定义模板） */
  if ((await page.locator('#template-select').inputValue()) !== customTemplateId) {
    await page.locator('#template-select').selectOption(customTemplateId);
    await waitFor(async () => /已切换话术模板/.test(await page.locator('#greeting-status').innerText()), '切换模板提示');
  }
  const writesBeforeDefault = requests.length;
  await page.locator('#save-default-template-btn').click();
  await waitFor(async () => /已保存为默认模板/.test(await page.locator('#template-status').innerText()), '保存默认模板');
  assert.equal(calls.defaultTemplate.length, 1);
  assert.deepEqual(calls.defaultTemplate[0], { templateId: customTemplateId });
  assert.equal(state.defaultTemplateId, customTemplateId);
  assert.deepEqual(writesSince(writesBeforeDefault).filter((r) => r.path.startsWith('/api/jobs')), [], '保存默认不得写岗位');
  assert.equal(state.jobs[0].greeting.text, confirmedText, '保存默认不改岗位已保存话术');
  assert.match(await page.locator('#template-select option:checked').innerText(), /我的测试模板（默认）/);

  // 模拟刷新：新页面沿用 chrome.storage.local（仅地址）重新读取默认模板
  const storedSnapshot = await page.evaluate(() => ({ ...window.__gt.store }));
  const reopened = await openPage(storedSnapshot);
  const page2 = reopened.pg;
  assert.equal(await page2.locator('#template-select').inputValue(), customTemplateId, '刷新后默认模板仍生效');
  await reopened.ctx.close();

  const writesBeforeRestore = requests.length;
  await page.locator('#restore-default-template-btn').click();
  await waitFor(async () => /已恢复默认模板/.test(await page.locator('#template-status').innerText()), '恢复默认模板');
  assert.equal(calls.restoreDefault.length, 1);
  assert.equal(state.defaultTemplateId, BUILTIN_ID);
  assert.ok(state.templates.some((t) => t.id === customTemplateId), '恢复默认保留自定义模板');
  await waitFor(async () => (await page.locator('#template-select').inputValue()) === BUILTIN_ID, '恢复后选中内置默认模板');
  assert.match(await page.locator('#template-select').innerText(), /我的测试模板/);
  assert.equal(state.jobs[0].greeting.text, confirmedText, '恢复默认不改岗位已保存话术');
  assert.deepEqual(writesSince(writesBeforeRestore).filter((r) => r.path.startsWith('/api/jobs')), [], '恢复默认不得写岗位');
  step(true, '保存默认：PUT default 只改默认模板、刷新后仍生效、不改岗位话术；恢复默认：回到内置默认并保留自定义模板');

  /* 9. 手改另存：预览→临时修改→另存为模板；不改默认、不写岗位、保留预览 */
  const writesBeforeFromText = requests.length;
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => /已生成试用预览/.test(await page.locator('#greeting-status').innerText()), '恢复默认模板后预览');
  assert.ok((await page.locator('#greeting-input').inputValue()).includes('默认经历库候选人'));
  const fromTextBodyText = `${await page.locator('#greeting-input').inputValue()}\n【手改另存】`;
  await page.locator('#greeting-input').fill(fromTextBodyText);
  await page.locator('#template-name-input').fill('手改另存模板');
  await page.locator('#save-as-template-btn').click();
  await waitFor(async () => /已将当前文本另存为模板/.test(await page.locator('#template-status').innerText()), '手改另存模板');
  assert.equal(calls.fromText.length, 1);
  assert.equal(calls.fromText[0].name, '手改另存模板');
  assert.equal(calls.fromText[0].text, fromTextBodyText);
  assert.equal(calls.fromText[0].jobId, jobId);
  assert.equal(calls.fromText[0].resumeId, 'r_master');
  assert.equal(state.defaultTemplateId, BUILTIN_ID, '手改另存不改变默认模板');
  assert.equal(state.jobs[0].greeting.text, confirmedText, '手改另存不写岗位已保存话术');
  assert.deepEqual(writesSince(writesBeforeFromText).filter((r) => r.path.startsWith('/api/jobs')), [], '手改另存不得写岗位');
  assert.match(await page.locator('#template-select').innerText(), /手改另存模板/);
  assert.equal(await page.locator('#greeting-input').inputValue(), fromTextBodyText, '另存后保留当前预览文本');
  assert.equal(await page.locator('#greeting-preview-badge').evaluate((el) => el.hidden), false, '另存后仍为未保存预览');
  assert.match(await page.locator('#greeting-status').innerText(), /预览仍未写入岗位/);
  step(true, '手改另存：from-text 以当前手改文本/岗位/简历生成新模板；不改变默认模板、不写岗位、预览仍保持未保存');

  /* 10. 预览过期：手改确认与未手改确认均同时带 previewHash+manualText，岗位变化 409 无写入 */
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => /已生成试用预览/.test(await page.locator('#greeting-status').innerText()), '过期测试前重新预览');
  const savedGreetingBeforeStale = state.jobs[0].greeting.text;
  const previewTextBeforeStale = await page.locator('#greeting-input').inputValue();
  const editedBeforeStale = `${previewTextBeforeStale}\n【手改确认-过期】`;
  await page.locator('#greeting-input').fill(editedBeforeStale);
  state.jobs[0].updatedAt = '2026-12-25T09:59:59.000Z';
  const formalCountBefore = calls.formal.length;
  const writesBeforeStale = requests.length;
  await page.locator('#confirm-greeting-btn').click();
  await waitFor(async () => /预览已过期/.test(await page.locator('#greeting-status').innerText()), '手改确认过期提示');
  assert.equal(calls.formal.length, formalCountBefore + 1);
  const staleEditedBody = calls.formal[calls.formal.length - 1];
  assert.ok(staleEditedBody.previewHash, '手改确认仍保留服务端 previewHash');
  assert.equal(staleEditedBody.manualText, editedBeforeStale, '手改确认携带当前确认全文 manualText');
  assert.equal(state.jobs[0].greeting.text, savedGreetingBeforeStale, '预览过期不得覆盖岗位已保存话术');
  assert.equal(state.jobs[0].status, 'new', '预览过期不得改变岗位状态');
  assert.deepEqual(
    writesSince(writesBeforeStale).filter((r) => r.path.startsWith('/api/jobs') && !/\/greeting\/formal$/.test(r.path)),
    [],
    '预览过期不得写岗位（仅允许被 409 拒绝的 formal 请求）'
  );
  assert.equal(await page.locator('#greeting-input').inputValue(), editedBeforeStale, '过期后保留用户手改文本');
  assert.equal(await page.locator('#confirm-greeting-btn').isDisabled(), true, '过期后需重新预览');
  assert.equal(calls.legacyGreeting.length, 0, '过期不得回退旧生成接口');
  // 未手改预览同样同时携带 previewHash 与 manualText
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => /已生成试用预览/.test(await page.locator('#greeting-status').innerText()), '再次重新预览');
  const uneditedPreviewText = await page.locator('#greeting-input').inputValue();
  state.jobs[0].updatedAt = '2026-12-25T10:00:30.000Z';
  const formalCountBefore2 = calls.formal.length;
  await page.locator('#confirm-greeting-btn').click();
  await waitFor(async () => /预览已过期/.test(await page.locator('#greeting-status').innerText()), '未手改预览过期提示');
  assert.equal(calls.formal.length, formalCountBefore2 + 1);
  const staleCleanBody = calls.formal[calls.formal.length - 1];
  assert.ok(staleCleanBody.previewHash, '未手改预览正式生成带 previewHash');
  assert.equal(staleCleanBody.manualText, uneditedPreviewText, '未手改预览也同时携带确认全文 manualText');
  assert.equal(state.jobs[0].greeting.text, savedGreetingBeforeStale, '未手改预览过期不得覆盖岗位话术');
  assert.equal(state.jobs[0].status, 'new', '未手改预览过期不得改变岗位状态');
  assert.equal(await page.locator('#confirm-greeting-btn').isDisabled(), true, '过期后需重新预览');
  step(true, '预览指纹与过期保护：手改/未手改确认均同时带 previewHash+manualText；岗位变化 409 不写入并提示重新预览');

  /* 11. 身份守卫：换标签阻止预览/确认；在途预览返回丢弃；切换简历清空预览 */
  // 先重新预览（临时修改场景）以便测试在途返回与切换
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => /已生成试用预览/.test(await page.locator('#greeting-status').innerText()), '守卫测试前预览');
  await page.evaluate(() => { window.__gt.tab = { id: 8, url: 'https://www.zhipin.com/job_detail/b.html' }; window.__emitActivated(8); });
  await waitFor(async () => await page.locator('#job-context-warning').evaluate((el) => !el.hidden), '标签切换守卫提示');
  assert.equal(await page.locator('#generate-greeting-btn').isDisabled(), true, '换标签后预览禁用');
  assert.equal(await page.locator('#confirm-greeting-btn').isDisabled(), true, '换标签后确认生成禁用');
  const previewCountBlocked = calls.preview.length;
  const formalCountBlocked = calls.formal.length;
  await page.evaluate(() => { document.querySelector('#generate-greeting-btn').click(); document.querySelector('#confirm-greeting-btn').click(); });
  await sleep(350);
  assert.equal(calls.preview.length, previewCountBlocked, '换标签后不得发出预览请求');
  assert.equal(calls.formal.length, formalCountBlocked, '换标签后不得发出正式生成请求');
  // 切回原标签恢复
  await page.evaluate(() => { window.__gt.tab = { id: 7, url: 'https://www.zhipin.com/job_detail/a.html' }; window.__emitActivated(7); });
  await waitFor(async () => await page.locator('#job-context-warning').evaluate((el) => el.hidden), '切回原标签恢复');

  // 在途预览返回时换标签：结果丢弃、不覆盖编辑框
  const beforeInflightText = await page.locator('#greeting-input').inputValue();
  delay.previewMs = 400;
  const previewCountBeforeInflight = calls.preview.length;
  await page.locator('#generate-greeting-btn').click();
  await waitFor(() => calls.preview.length > previewCountBeforeInflight, '在途预览请求已发出', 4000);
  await page.evaluate(() => { window.__gt.tab = { id: 9, url: 'https://www.zhipin.com/job_detail/c.html' }; window.__emitActivated(9); });
  await waitFor(async () => /预览结果已返回，但/.test(await page.locator('#greeting-status').innerText()), '在途预览返回丢弃提示', 6000);
  assert.equal(await page.locator('#greeting-input').inputValue(), beforeInflightText, '换页后返回的预览不得写入编辑框');
  assert.equal(state.jobs[0].status, 'new');
  assert.equal(await page.locator('#greeting-sent-row').evaluate((el) => el.hidden), true);
  delay.previewMs = 0;
  // 切回原标签
  await page.evaluate(() => { window.__gt.tab = { id: 7, url: 'https://www.zhipin.com/job_detail/a.html' }; window.__emitActivated(7); });
  await waitFor(async () => await page.locator('#job-context-warning').evaluate((el) => el.hidden), '再次切回原标签恢复');

  // 切换简历清空预览且不写岗位
  const markerResume = requests.length;
  await page.locator('#resume-api-section summary').click();
  await page.locator('#resume-select').selectOption('r_tailored');
  await waitFor(async () => /已切换简历|原话术已清空/.test(await page.locator('#greeting-status').innerText()), '切换简历清空预览');
  assert.equal((await page.locator('#greeting-input').inputValue()).trim(), '', '切换简历清空旧预览文本');
  assert.equal(await page.locator('#greeting-result').evaluate((el) => el.hidden), true);
  assert.equal(await page.locator('#greeting-preview-badge').evaluate((el) => el.hidden), true);
  assert.match(await page.locator('#greeting-bound-resume').innerText(), /绑定简历：定制简历/, '切换简历后显示当前绑定简历');
  assert.equal(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden), true, '旧预览不可确认');
  assert.deepEqual(writesSince(markerResume), [], '切换简历不得产生写请求');
  await page.locator('#resume-api-section summary').click();
  step(true, '身份守卫：换标签阻止预览/确认请求；在途预览返回被丢弃不覆盖编辑框；切换简历清空预览且零写入');

  /* 12. 窄屏 320px 与生成态无横向溢出 */
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => {
    const d = document.querySelector('#template-manage');
    if (d) d.open = true;
  });
  await sleep(100);
  let narrow = await page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) };
    };
    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      templateSelect: rect('#template-select'),
      generate: rect('#generate-greeting-btn'),
      parseBtn: rect('#parse-template-btn'),
      reference: rect('#reference-text-input')
    };
  });
  assert.ok(narrow.scrollWidth <= narrow.innerWidth + 1, `320px 横向溢出：${narrow.scrollWidth} > ${narrow.innerWidth}`);
  for (const [name, rect] of Object.entries({ templateSelect: narrow.templateSelect, generate: narrow.generate, parseBtn: narrow.parseBtn, reference: narrow.reference })) {
    assert.ok(rect && rect.left >= 0 && rect.right <= narrow.innerWidth + 1, `320px ${name} 超出视口：${JSON.stringify(rect)}`);
  }
  // 375px 预览态与模板设置展开时也无横向溢出
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => /已生成试用预览/.test(await page.locator('#greeting-status').innerText()), '375 预览态');
  const narrow375 = await page.evaluate(() => ({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth }));
  assert.ok(narrow375.scrollWidth <= narrow375.innerWidth + 1, `375px 预览态横向溢出：${narrow375.scrollWidth} > ${narrow375.innerWidth}`);
  step(true, '320px 与 375px 预览态：模板选择/识别/预览/确认入口均在视口内，无横向溢出');

  /* 12b. 临时调整按岗位/简历/模板隔离：切换模板清空旧预览与临时修改，零写入不串写 */
  const markerTemplateSwitch = requests.length;
  const isolatedPreviewText = await page.locator('#greeting-input').inputValue();
  await page.locator('#greeting-input').fill(`${isolatedPreviewText}\n【模板隔离临时修改】`);
  const fromTextTemplate = state.templates.find((t) => t.name === '手改另存模板');
  assert.ok(fromTextTemplate, '手改另存模板应存在');
  await page.locator('#template-select').selectOption(fromTextTemplate.id);
  await waitFor(async () => /模板已切换|原预览已清空/.test(await page.locator('#greeting-status').innerText()), '切换模板清空预览');
  assert.equal((await page.locator('#greeting-input').inputValue()).trim(), '', '切换模板清空旧预览与临时修改');
  assert.equal(await page.locator('#greeting-result').evaluate((el) => el.hidden), true);
  assert.equal(await page.locator('#greeting-preview-badge').evaluate((el) => el.hidden), true);
  assert.equal(await page.locator('#confirm-greeting-btn').evaluate((el) => el.hidden), true, '旧模板预览不可确认');
  assert.deepEqual(writesSince(markerTemplateSwitch), [], '切换模板不得产生写请求');
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => /已生成试用预览/.test(await page.locator('#greeting-status').innerText()), '新模板预览');
  const switchedPreviewText = await page.locator('#greeting-input').inputValue();
  assert.ok(!switchedPreviewText.includes('模板隔离临时修改'), '旧模板临时修改不得串到新模板');
  assert.equal(await page.locator('#greeting-preview-badge').evaluate((el) => el.hidden), false);
  step(true, '临时调整隔离：按模板切换清空旧预览与临时修改，零写入且不串到新模板');

  /* 12c. 正式生成不降级后续状态；撤销恢复生成前状态（非无条件 new）；409 拒绝并刷新 */
  state.jobs[0].status = 'interviewing';
  const formalBeforeLater = calls.formal.length;
  const undoBeforeLater = calls.undo.length;
  await page.locator('#confirm-greeting-btn').click();
  await waitFor(async () => /已标记已发送/.test(await page.locator('#greeting-status').innerText()), '后续状态岗位正式生成');
  assert.equal(calls.formal.length, formalBeforeLater + 1);
  const laterBody = calls.formal[calls.formal.length - 1];
  assert.ok(laterBody.previewHash, '后续状态确认仍带 previewHash');
  assert.ok(laterBody.manualText, '后续状态确认仍带 manualText');
  assert.equal(state.jobs[0].status, 'interviewing', '正式生成不得降级已有后续状态');
  assert.equal(await page.locator('#greeting-sent-row').evaluate((el) => el.hidden), false, '后续状态仍显示已标记');
  assert.equal(await page.locator('#greeting-undo-btn').evaluate((el) => el.hidden), false, '有 undoId 时显示撤销');
  const laterGreetingText = state.jobs[0].greeting.text;
  await page.locator('#greeting-undo-btn').click();
  await waitFor(async () => await page.locator('#greeting-sent-row').evaluate((el) => el.hidden), '撤销恢复后续状态');
  assert.equal(calls.undo.length, undoBeforeLater + 1);
  assert.match(String(calls.undo[calls.undo.length - 1].undoId), /^undo_\d+$/);
  assert.equal(state.jobs[0].status, 'interviewing', '撤销恢复生成前状态而非无条件 new');
  assert.equal(state.jobs[0].greeting.text, laterGreetingText, '撤销保留生成文本与临时手改');
  assert.equal(await page.locator('#greeting-input').inputValue(), laterGreetingText);
  assert.equal(state.applications.length, 0, '撤销不触碰投递');

  // 正式生成后岗位状态被外部改变 → 撤销返回 409，不修改并刷新岗位
  await page.locator('#generate-greeting-btn').click();
  await waitFor(async () => /已生成试用预览/.test(await page.locator('#greeting-status').innerText()), '409 测试前预览');
  await page.locator('#confirm-greeting-btn').click();
  await waitFor(async () => /已标记已发送/.test(await page.locator('#greeting-status').innerText()), '409 测试前正式生成');
  const greetingBefore409 = state.jobs[0].greeting.text;
  const undoBefore409 = calls.undo.length;
  const writesBefore409 = requests.length;
  state.jobs[0].status = 'resume_sent';
  await page.locator('#greeting-undo-btn').click();
  await waitFor(async () => /无法撤销/.test(await page.locator('#greeting-status').innerText()), '撤销 409 提示');
  assert.equal(calls.undo.length, undoBefore409 + 1);
  assert.equal(state.jobs[0].status, 'resume_sent', '撤销 409 不得修改岗位状态');
  assert.equal(state.jobs[0].greeting.text, greetingBefore409, '撤销 409 不得清空话术');
  assert.equal(requests.slice(writesBefore409).some((r) => r.method === 'PUT' && r.path === `/api/jobs/${jobId}`), false, '撤销 409 不得硬重置 PUT status:new');
  assert.match(await page.locator('#greeting-status').innerText(), /已过期|状态已变化/);
  assert.equal(await page.locator('#greeting-undo-btn').evaluate((el) => el.hidden), true, '409 后撤销凭据失效隐藏按钮');
  assert.equal(await page.locator('#greeting-input').inputValue(), greetingBefore409, '撤销 409 保留话术文本');
  state.jobs[0].status = 'new';
  step(true, '后续状态保护与撤销 409：正式生成不降级 interviewing；撤销恢复 interviewing；状态变化后 409 拒绝并刷新');

  /* 13. 请求边界、存储与页面异常 */
  const apiRequests = requests.filter((r) => r.path.startsWith('/api/'));
  const forbidden = apiRequests.filter((r) => /\/api\/(jobs\/parse|jobs\/[^/]+\/(analyze|tailor|greeting\/revise)|settings|profile|resumes|applications(?:\/[^/]+)?)$/.test(r.path));
  assert.deepEqual(forbidden.map((r) => `${r.method} ${r.path}`), [], '扩展不得调用授权范围外接口');
  assert.equal(calls.legacyGreeting.length, 0, '新流程全程不得调用旧 /greeting 写入接口');
  assert.ok(apiRequests.every((r) => !/authorization/i.test(JSON.stringify(r.headers))), '扩展请求不得携带 Authorization 头');
  const storedAll = await page.evaluate(() => JSON.stringify(window.__gt.store));
  assert.ok(!/apiKey|Bearer\s/i.test(storedAll), 'chrome.storage 不得保存 API Key');
  assert.ok(!JSON.stringify(requests.map((r) => r.body)).includes('test-key'), '请求不得包含密钥');
  assert.deepEqual(pageErrors, [], `页面异常：${pageErrors.join('; ')}`);
  // 409 为刻意验证的 PREVIEW_STALE 过期响应，浏览器会记录一条资源失败日志
  const unexpectedConsole = consoleErrors.filter((line) => !/favicon|Failed to load resource.*(404|409)/i.test(line));
  assert.deepEqual(unexpectedConsole, [], `非预期控制台错误：${unexpectedConsole.join('; ')}`);
  step(true, `请求边界与存储：${apiRequests.length} 个 API 请求均属新流程白名单，无旧写入接口/无密钥/无页面异常`);

  /* 14. 能力异常矩阵：仅 404/405/501 展示旧版正式生成入口；5xx/429/空/坏/网络异常提示重试且绝不回退写入 */
  const errorModes = [
    { mode: '500', pattern: /HTTP 500/ },
    { mode: '429', pattern: /HTTP 429/ },
    { mode: 'empty', pattern: /为空或格式异常/ },
    { mode: 'bad', pattern: /为空或格式异常/ },
    { mode: 'abort', pattern: /网络异常|连接/ }
  ];
  for (const item of errorModes) {
    probe.mode = item.mode;
    const openedErr = await openPage({}, { width: 375, height: 812 }, { expectTemplates: false });
    const errPage = openedErr.pg;
    try {
      await waitFor(async () => await errPage.locator('#greeting-fallback-note').evaluate((el) => !el.hidden), `能力异常提示 ${item.mode}`);
      const note = await errPage.locator('#greeting-fallback-note').innerText();
      assert.match(note, /暂不可用/);
      assert.match(note, /重试/);
      assert.match(note, /不会回退旧版写入/);
      assert.match(note, item.pattern);
      assert.equal(await errPage.locator('#greeting-template-bar').evaluate((el) => el.hidden), true, `${item.mode} 不显示模板栏`);
      assert.equal(await errPage.locator('#revise-block').evaluate((el) => el.hidden), true, `${item.mode} 不显示旧改写入口`);
      assert.equal(await errPage.locator('#generate-greeting-btn').isDisabled(), true, `${item.mode} 禁用生成按钮避免回退写入`);
      assert.equal(await errPage.locator('#generate-greeting-btn').innerText(), '话术模板暂不可用');
      // 读取岗位仍可用（岗位同步不是话术生成），但点击预览/生成绝不回退旧写入或自动保存
      await errPage.locator('#read-job-btn').click();
      await waitFor(async () => /已自动同步到工作台|已更新已有插件岗位/.test(await errPage.locator('#sync-status').innerText()), `能力异常 ${item.mode} 读取同步`);
      const legacyBefore = calls.legacyGreeting.length;
      const previewBefore = calls.preview.length;
      const formalBefore = calls.formal.length;
      const markerErr = requests.length;
      await errPage.evaluate(() => { document.querySelector('#generate-greeting-btn').click(); });
      await sleep(250);
      assert.equal(calls.legacyGreeting.length, legacyBefore, `${item.mode} 不得回退旧生成接口`);
      assert.equal(calls.preview.length, previewBefore, `${item.mode} 不可用时不发预览`);
      assert.equal(calls.formal.length, formalBefore, `${item.mode} 不可用时不发正式生成`);
      assert.deepEqual(writesSince(markerErr), [], `${item.mode} 点击不得产生写入/自动保存`);
    } finally {
      await openedErr.ctx.close();
    }
  }
  step(true, '能力异常矩阵：500/429/空响应/坏响应/网络异常均提示重试并禁用生成，绝不回退旧版写入，预览/生成零写入');

  // 仅 404/405/501 展示旧版正式生成入口；404 下普通无预览一键生成与旧撤销仍兼容
  for (const code of ['405', '501']) {
    probe.mode = code;
    const openedLegacy = await openPage({}, { width: 375, height: 812 }, { expectTemplates: false });
    try {
      await waitFor(async () => await openedLegacy.pg.locator('#greeting-fallback-note').evaluate((el) => !el.hidden), `旧版入口 ${code}`);
      assert.match(await openedLegacy.pg.locator('#greeting-fallback-note').innerText(), /旧版正式生成入口/);
      assert.match(await openedLegacy.pg.locator('#greeting-fallback-note').innerText(), /直接写入岗位/);
      assert.equal(await openedLegacy.pg.locator('#generate-greeting-btn').innerText(), '生成打招呼语');
    } finally {
      await openedLegacy.ctx.close();
    }
  }
  probe.mode = '404';
  const openedLegacy404 = await openPage({}, { width: 375, height: 812 }, { expectTemplates: false });
  const legacyPage = openedLegacy404.pg;
  try {
    await waitFor(async () => await legacyPage.locator('#greeting-fallback-note').evaluate((el) => !el.hidden), '旧版入口 404');
    assert.match(await legacyPage.locator('#greeting-fallback-note').innerText(), /旧版正式生成入口/);
    assert.match(await legacyPage.locator('#greeting-fallback-note').innerText(), /直接写入岗位/);
    assert.equal(await legacyPage.locator('#generate-greeting-btn').innerText(), '生成打招呼语');
    assert.equal(await legacyPage.locator('#revise-block').evaluate((el) => el.hidden), false, '旧版兼容模式保留改写入口');
    await legacyPage.locator('#read-job-btn').click();
    await waitFor(async () => /已自动同步到工作台|已更新已有插件岗位/.test(await legacyPage.locator('#sync-status').innerText()), '旧版读取同步');
    const legacyPostsBefore = calls.legacyGreeting.filter((r) => r.method === 'POST').length;
    await legacyPage.locator('#generate-greeting-btn').click();
    await waitFor(() => calls.legacyGreeting.filter((r) => r.method === 'POST').length > legacyPostsBefore, '旧版一键生成请求');
    await waitFor(async () => /已生成并同步|仅标记/.test(await legacyPage.locator('#greeting-status').innerText()), '旧版一键生成完成');
    assert.ok((await legacyPage.locator('#greeting-input').inputValue()).length > 0);
    assert.equal(calls.legacyGreeting.filter((r) => r.method === 'POST').length, legacyPostsBefore + 1, '404 兼容模式走旧版生成');
    assert.equal(state.jobs[0].status, 'greeted');
    assert.equal(await legacyPage.locator('#greeting-sent-row').evaluate((el) => el.hidden), false);
    await legacyPage.locator('#greeting-undo-btn').click();
    await waitFor(async () => await legacyPage.locator('#greeting-sent-row').evaluate((el) => el.hidden), '旧版撤销兼容');
    assert.equal(state.jobs[0].status, 'new');
    const legacyUndoPut = requests.slice().reverse().find((r) => r.method === 'PUT' && r.path === `/api/jobs/${jobId}`);
    assert.ok(legacyUndoPut && legacyUndoPut.body && legacyUndoPut.body.status === 'new', '仅旧版回退模式沿用 PUT status:new 撤销');
  } finally {
    await openedLegacy404.ctx.close();
  }
  probe.mode = 'templates';
  assert.deepEqual(pageErrors, [], `页面异常：${pageErrors.join('; ')}`);
  const unexpectedConsoleAll = consoleErrors.filter((line) => !/favicon|Failed to load resource.*(404|405|409|429|500|501)|net::ERR|ERR_CONNECTION|ERR_EMPTY_RESPONSE/i.test(line));
  assert.deepEqual(unexpectedConsoleAll, [], `能力矩阵后非预期控制台错误：${unexpectedConsoleAll.join('; ')}`);
  step(true, '旧版回退：仅 404/405/501 展示清晰旧版正式生成入口；404 下一键生成/改写/旧撤销兼容');
} catch (err) {
  step(false, '插件个性化话术联动', err && err.stack ? err.stack.split('\n').slice(0, 5).join(' | ') : String(err));
} finally {
  try { if (context) await context.close(); } catch { /* ignore */ }
  try { await browser.close(); } catch { /* ignore */ }
  try { await new Promise((resolve) => server.close(resolve)); } catch { /* ignore */ }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n结果：${passed}/${results.length} 通过${failed ? '（存在失败）' : ''}`);
if (failed) process.exitCode = 1;

// JobFlow 岗位助手 — 个性化话术模板纯逻辑（零 DOM、零网络，可在 Node 中单测）
// 约定：这里只做数据形状归一化与请求体构造，不写任何业务数据；
// 预览（preview）只读，正式生成（formal）必须显式 confirm:true 并由用户点击触发。

export const BUILTIN_TEMPLATE_ID = 'tpl_builtin_default';

const UNSUPPORTED_TEMPLATE_ENDPOINT_STATUSES = new Set([404, 405, 501]);

export function isUnsupportedTemplateEndpointStatus(status) {
  return UNSUPPORTED_TEMPLATE_ENDPOINT_STATUSES.has(Number(status));
}

/** 归一化 GET /api/greeting-templates 响应，缺省回退内置默认模板 */
export function normalizeTemplatesResponse(data) {
  const src = data && typeof data === 'object' ? data : {};
  const seen = new Set();
  const templates = [];
  for (const item of Array.isArray(src.templates) ? src.templates : []) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    templates.push(item);
  }
  const defaultIdRaw = typeof src.defaultTemplateId === 'string' ? src.defaultTemplateId.trim() : '';
  const flagged = templates.find((t) => t.isDefault === true);
  const builtin = templates.find((t) => t.id === BUILTIN_TEMPLATE_ID);
  const defaultTemplateId = templates.some((t) => t.id === defaultIdRaw)
    ? defaultIdRaw
    : (flagged ? flagged.id : (builtin ? builtin.id : (templates[0] ? templates[0].id : '')));
  return { templates, defaultTemplateId };
}

export function resolveSelectedTemplateId(templates, defaultTemplateId, selectedId) {
  const list = Array.isArray(templates) ? templates.filter((t) => t && typeof t.id === 'string' && t.id) : [];
  if (selectedId && list.some((t) => t.id === selectedId)) return selectedId;
  if (defaultTemplateId && list.some((t) => t.id === defaultTemplateId)) return defaultTemplateId;
  return list[0] ? list[0].id : '';
}

export function templateLabel(template) {
  if (!template || typeof template !== 'object') return '';
  const name = String(template.name || template.id || '未命名模板').trim() || '未命名模板';
  const tags = [];
  if (template.id === BUILTIN_TEMPLATE_ID || template.builtin === true) tags.push('内置');
  if (template.isDefault === true) tags.push('默认');
  return tags.length ? `${name}（${tags.join('·')}）` : name;
}

/** 预览/正式生成来源标注：离线本地模板绝不显示为在线模型 */
export function formatGreetingSourceLabel(data) {
  const src = data && typeof data === 'object' ? data : {};
  const source = typeof src.source === 'string' ? src.source : '';
  const offline = src.offline;
  if (source === 'live' || (offline === false && source !== 'local')) {
    const model = src.model ? ` ${String(src.model)}` : '';
    return `在线模型${model}`;
  }
  return '本地模板（离线，不联网）';
}

export function normalizeMissingFields(missingFields) {
  const list = Array.isArray(missingFields) ? missingFields : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    let field = '';
    let label = '';
    if (typeof item === 'string') {
      field = item.trim();
      label = field;
    } else if (item && typeof item === 'object') {
      field = String(item.field || item.id || item.key || item.name || '').trim();
      label = String(item.label || item.name || field).trim();
    }
    if (!field || seen.has(field)) continue;
    seen.add(field);
    out.push({ field, label: label || field });
  }
  return out;
}

export function normalizeOverrides(overrides) {
  const out = {};
  if (!overrides || typeof overrides !== 'object') return out;
  for (const [key, value] of Object.entries(overrides)) {
    const field = String(key || '').trim();
    if (!field) continue;
    const text = typeof value === 'string' ? value.trim() : '';
    if (text) out[field] = text;
  }
  return out;
}

export function stableOverridesKey(overrides) {
  const normalized = normalizeOverrides(overrides);
  return JSON.stringify(Object.keys(normalized).sort().map((key) => [key, normalized[key]]));
}

export function normalizeTemplateSegments(input) {
  const raw = Array.isArray(input)
    ? input
    : (Array.isArray(input && input.segments)
      ? input.segments
      : (Array.isArray(input && input.template && input.template.segments) ? input.template.segments : []));
  const out = [];
  for (const seg of raw) {
    if (!seg || typeof seg !== 'object') continue;
    const kind = seg.kind === 'dynamic' ? 'dynamic' : 'fixed';
    out.push({
      kind,
      text: kind === 'dynamic'
        ? String(seg.placeholder || seg.field || '')
        : String(seg.text || ''),
      field: typeof seg.field === 'string' ? seg.field : '',
      placeholder: typeof seg.placeholder === 'string' ? seg.placeholder : ''
    });
  }
  return out;
}

/** 归一化 POST /api/greeting-templates/parse 响应（识别预览，不落库） */
export function normalizeParseResult(data) {
  const src = data && typeof data === 'object' ? data : {};
  const template = src.template && typeof src.template === 'object' ? src.template : src;
  const rawSegments = Array.isArray(template.segments)
    ? template.segments.filter((seg) => seg && typeof seg === 'object')
    : [];
  return {
    segments: normalizeTemplateSegments(rawSegments),
    rawSegments,
    sampleValues: Array.isArray(template.sampleValues)
      ? template.sampleValues.filter((value) => typeof value === 'string' && value.trim())
      : [],
    fieldsUsed: Array.isArray(src.fieldsUsed) ? src.fieldsUsed : [],
    unknownPlaceholders: Array.isArray(src.unknownPlaceholders) ? src.unknownPlaceholders : [],
    warnings: Array.isArray(src.warnings) ? src.warnings.filter(Boolean).map(String) : [],
    templateId: typeof template.id === 'string' ? template.id : '',
    templateName: typeof template.name === 'string' ? template.name : ''
  };
}

export function buildPreviewRequestBody({ templateId, resume, overrides, useAI, polishInstruction } = {}) {
  const body = {};
  if (templateId) body.templateId = String(templateId);
  if (resume && resume.useProfile === true) body.useProfile = true;
  else if (resume && resume.resumeId) body.resumeId = String(resume.resumeId);
  const cleanOverrides = normalizeOverrides(overrides);
  if (Object.keys(cleanOverrides).length) body.overrides = cleanOverrides;
  if (useAI === true) {
    body.useAI = true;
    if (polishInstruction) body.polishInstruction = String(polishInstruction);
  }
  return body;
}

/**
 * 正式生成请求体：
 * - 必带 confirm:true；
 * - 一律保留服务端预览返回的 previewHash（稳定输入指纹，独立于输出文本及 manualText；输入变化会 409 PREVIEW_STALE）；
 * - 一律携带 manualText 为用户当前确认全文（含临时手改/在线预览结果），避免正式生成再次随机改写或吞掉临时修改；
 * - 不再二选一；overrides 与预览时不一致时由调用方要求重新预览，避免旧指纹误用。
 */
export function buildFormalRequestBody({
  templateId,
  resume,
  overrides,
  previewHash,
  manualText,
  useAI,
  polishInstruction,
  previewText,
  previewSource,
  previewOverrides
} = {}) {
  const body = buildPreviewRequestBody({ templateId, resume, overrides, useAI, polishInstruction });
  body.confirm = true;
  const text = typeof manualText === 'string' ? manualText : '';
  const hash = typeof previewHash === 'string' ? previewHash.trim() : '';
  if (hash) body.previewHash = hash;
  if (text.trim()) body.manualText = text;
  return body;
}

export function buildSaveTemplateRequestBody({ name, rawText, segments, sampleValues, isDefault } = {}) {
  const body = {
    name: String(name || '').trim() || '自定义话术模板',
    isDefault: isDefault === true
  };
  if (typeof rawText === 'string' && rawText.trim()) body.rawText = rawText;
  const cleanSegments = Array.isArray(segments)
    ? segments.filter((seg) => seg && typeof seg === 'object')
    : [];
  if (cleanSegments.length) body.segments = cleanSegments;
  const cleanSamples = Array.isArray(sampleValues)
    ? sampleValues.filter((value) => typeof value === 'string' && value.trim())
    : [];
  if (cleanSamples.length) body.sampleValues = cleanSamples;
  return body;
}

export function buildFromTextRequestBody({ name, text, jobId, resume, isDefault } = {}) {
  const body = {
    name: String(name || '').trim() || '手改话术模板',
    text: typeof text === 'string' ? text : '',
    isDefault: isDefault === true
  };
  if (jobId) body.jobId = String(jobId);
  if (resume && resume.useProfile === true) body.useProfile = true;
  else if (resume && resume.resumeId) body.resumeId = String(resume.resumeId);
  return body;
}

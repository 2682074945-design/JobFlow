// 侧边栏个性化话术模板纯函数单测：模板选择/来源标注/缺失字段/识别结果/请求体构造（不写业务数据）
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_TEMPLATE_ID,
  isUnsupportedTemplateEndpointStatus,
  normalizeTemplatesResponse,
  resolveSelectedTemplateId,
  templateLabel,
  formatGreetingSourceLabel,
  normalizeMissingFields,
  normalizeOverrides,
  stableOverridesKey,
  normalizeTemplateSegments,
  normalizeParseResult,
  buildPreviewRequestBody,
  buildFormalRequestBody,
  buildSaveTemplateRequestBody,
  buildFromTextRequestBody
} from '../../apps/extension/greeting-templates.js';

test('normalizeTemplatesResponse / resolveSelectedTemplateId：内置默认与自定义模板', () => {
  const data = normalizeTemplatesResponse({
    templates: [
      { id: 'tpl_custom', name: '我的模板', isDefault: false },
      { id: BUILTIN_TEMPLATE_ID, name: '默认打招呼模板', builtin: true, isDefault: false }
    ],
    defaultTemplateId: BUILTIN_TEMPLATE_ID
  });
  assert.equal(data.templates.length, 2);
  assert.equal(data.defaultTemplateId, BUILTIN_TEMPLATE_ID);
  assert.equal(resolveSelectedTemplateId(data.templates, data.defaultTemplateId, ''), BUILTIN_TEMPLATE_ID);
  assert.equal(resolveSelectedTemplateId(data.templates, data.defaultTemplateId, 'tpl_custom'), 'tpl_custom');
  assert.equal(resolveSelectedTemplateId(data.templates, data.defaultTemplateId, 'missing'), BUILTIN_TEMPLATE_ID);
  assert.equal(resolveSelectedTemplateId([], '', 'x'), '');

  // 响应缺 defaultTemplateId 时按 isDefault 标记或内置模板回退
  assert.equal(normalizeTemplatesResponse({ templates: [{ id: 'a', isDefault: true }] }).defaultTemplateId, 'a');
  assert.equal(normalizeTemplatesResponse({ templates: [{ id: BUILTIN_TEMPLATE_ID }] }).defaultTemplateId, BUILTIN_TEMPLATE_ID);
  // 去重/过滤非法项
  assert.equal(normalizeTemplatesResponse({ templates: [{ id: 'a' }, { id: 'a' }, null, { name: 'no-id' }] }).templates.length, 1);

  assert.equal(templateLabel({ id: BUILTIN_TEMPLATE_ID, name: '默认打招呼模板', builtin: true, isDefault: true }), '默认打招呼模板（内置·默认）');
  assert.equal(templateLabel({ id: 'x', name: '自定义' }), '自定义');
});

test('formatGreetingSourceLabel：离线本地模板不得显示为在线模型', () => {
  assert.equal(formatGreetingSourceLabel({ source: 'local', offline: true }), '本地模板（离线，不联网）');
  assert.equal(formatGreetingSourceLabel({ source: 'local', offline: false }), '本地模板（离线，不联网）');
  assert.equal(formatGreetingSourceLabel({ source: 'live', offline: false, model: 'qwen-max' }), '在线模型 qwen-max');
  assert.equal(formatGreetingSourceLabel({ source: 'live', offline: false }), '在线模型');
  assert.equal(formatGreetingSourceLabel(null), '本地模板（离线，不联网）');
});

test('normalizeMissingFields / normalizeOverrides：字符串与对象形状兼容、去重、稳定键', () => {
  assert.deepEqual(normalizeMissingFields(['job.title', { field: 'candidate.skills', label: '技能' }, { field: 'job.title', label: '重复' }, null]), [
    { field: 'job.title', label: 'job.title' },
    { field: 'candidate.skills', label: '技能' }
  ]);
  assert.deepEqual(normalizeOverrides({ 'job.title': ' AI 产品经理 ', '': 'x', 'candidate.name': '   ' }), { 'job.title': 'AI 产品经理' });
  assert.equal(stableOverridesKey({ b: '2', a: '1' }), stableOverridesKey({ a: '1', b: '2' }));
  assert.notEqual(stableOverridesKey({ a: '1' }), stableOverridesKey({ a: '2' }));
});

test('normalizeParseResult / normalizeTemplateSegments：识别预览保留固定段与动态占位', () => {
  const parsed = normalizeParseResult({
    template: {
      segments: [
        { id: 's1', kind: 'fixed', text: '您好！我是' },
        { id: 's2', kind: 'dynamic', field: 'candidate.name', placeholder: '{{姓名}}' },
        { id: 's3', kind: 'fixed', text: '，看到' },
        { id: 's4', kind: 'dynamic', field: 'job.company', placeholder: '{{公司}}' }
      ],
      sampleValues: ['张三', '某某旧公司']
    },
    fieldsUsed: ['candidate.name', 'job.company'],
    unknownPlaceholders: [],
    warnings: ['示例公司已转为动态占位']
  });
  assert.equal(parsed.segments.length, 4);
  assert.equal(parsed.segments[0].kind, 'fixed');
  assert.equal(parsed.segments[0].text, '您好！我是');
  assert.equal(parsed.segments[1].kind, 'dynamic');
  assert.equal(parsed.segments[1].text, '{{姓名}}');
  assert.equal(parsed.segments[1].field, 'candidate.name');
  assert.deepEqual(parsed.sampleValues, ['张三', '某某旧公司']);
  assert.equal(parsed.rawSegments.length, 4);
  assert.equal(parsed.warnings.length, 1);
  assert.deepEqual(normalizeTemplateSegments([{ kind: 'dynamic', field: 'job.title' }]), [
    { kind: 'dynamic', text: 'job.title', field: 'job.title', placeholder: '' }
  ]);
});

test('buildPreviewRequestBody：模板/简历选择/缺失字段覆盖，不携带 confirm', () => {
  const body = buildPreviewRequestBody({
    templateId: 'tpl_custom',
    resume: { useProfile: false, resumeId: 'res_master' },
    overrides: { 'job.title': 'AI 产品经理', '': 'ignored' }
  });
  assert.deepEqual(body, {
    templateId: 'tpl_custom',
    resumeId: 'res_master',
    overrides: { 'job.title': 'AI 产品经理' }
  });
  assert.equal('confirm' in body, false);
  assert.deepEqual(
    buildPreviewRequestBody({ templateId: BUILTIN_TEMPLATE_ID, resume: { useProfile: true, resumeId: 'ignored' } }),
    { templateId: BUILTIN_TEMPLATE_ID, useProfile: true }
  );
});

test('buildFormalRequestBody：必带 confirm，同时保留 previewHash 与确认全文 manualText（不二选一）', () => {
  const base = {
    templateId: 'tpl_custom',
    resume: { resumeId: 'res_master' },
    overrides: { 'job.title': 'AI 产品经理' },
    previewText: '您好，我是示例用户。',
    previewSource: 'local',
    previewOverrides: { 'job.title': 'AI 产品经理' }
  };

  // 1) 本地预览未手改：同时带 previewHash 与 manualText
  const clean = buildFormalRequestBody({ ...base, previewHash: 'hash_1', manualText: '您好，我是示例用户。' });
  assert.deepEqual(clean, {
    templateId: 'tpl_custom',
    resumeId: 'res_master',
    overrides: { 'job.title': 'AI 产品经理' },
    confirm: true,
    previewHash: 'hash_1',
    manualText: '您好，我是示例用户。'
  });

  // 2) 临时手改预览文本：仍保留服务端 previewHash，并携带当前确认全文
  const edited = buildFormalRequestBody({ ...base, previewHash: 'hash_1', manualText: '您好，我是示例用户！' });
  assert.equal(edited.confirm, true);
  assert.equal(edited.previewHash, 'hash_1');
  assert.equal(edited.manualText, '您好，我是示例用户！');

  // 3) 在线模型预览：保留 previewHash，同时带已确认文本避免正式生成再次随机改写
  const live = buildFormalRequestBody({ ...base, previewSource: 'live', previewHash: 'hash_live', manualText: '您好，我是示例用户。' });
  assert.equal(live.confirm, true);
  assert.equal(live.previewHash, 'hash_live');
  assert.equal(live.manualText, '您好，我是示例用户。');

  // 4) overrides 与预览时不一致：仍保留 previewHash（由服务端复核输入并 409），manualText 照传
  const overrideChanged = buildFormalRequestBody({
    ...base,
    previewOverrides: { 'job.title': '旧岗位' },
    previewHash: 'hash_1',
    manualText: '您好，我是示例用户。'
  });
  assert.equal(overrideChanged.previewHash, 'hash_1');
  assert.equal(overrideChanged.manualText, '您好，我是示例用户。');
  assert.equal(overrideChanged.confirm, true);
});

test('buildSaveTemplateRequestBody / buildFromTextRequestBody：显式另存不默认设为默认', () => {
  const save = buildSaveTemplateRequestBody({
    name: ' 我的模板 ',
    rawText: '您好，我是{{姓名}}',
    segments: [{ id: 's1', kind: 'fixed', text: '您好，我是' }],
    sampleValues: ['张三']
  });
  assert.equal(save.name, '我的模板');
  assert.equal(save.isDefault, false);
  assert.equal(save.rawText, '您好，我是{{姓名}}');
  assert.equal(save.segments.length, 1);
  assert.deepEqual(save.sampleValues, ['张三']);

  const fromText = buildFromTextRequestBody({
    name: '手改模板',
    text: '您好，我是示例用户。',
    jobId: 'job_1',
    resume: { useProfile: true }
  });
  assert.deepEqual(fromText, { name: '手改模板', text: '您好，我是示例用户。', isDefault: false, jobId: 'job_1', useProfile: true });
  assert.equal(buildFromTextRequestBody({ text: 'x' }).name, '手改话术模板');
});

test('isUnsupportedTemplateEndpointStatus：旧服务 404/405/501 走兼容回退', () => {
  assert.equal(isUnsupportedTemplateEndpointStatus(404), true);
  assert.equal(isUnsupportedTemplateEndpointStatus(405), true);
  assert.equal(isUnsupportedTemplateEndpointStatus(501), true);
  assert.equal(isUnsupportedTemplateEndpointStatus(200), false);
  assert.equal(isUnsupportedTemplateEndpointStatus(500), false);
});

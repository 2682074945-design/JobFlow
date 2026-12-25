import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DYNAMIC_FIELDS,
  DEFAULT_GREETING_TEMPLATE,
  DEFAULT_TEMPLATE_ID,
  parseGreetingTemplate,
  fillGreetingTemplate,
  validateFilledGreeting,
  detectSampleLeak,
  fromTextToTemplate,
  mergeTemplateContext,
  prepareTemplateForSave,
  validateTemplateStructure,
  computePreviewHash,
  extractKnownValues
} from '../../packages/jobs/greeting-template.mjs';

const PROFILE = {
  basic: {
    name: '周予安', title: '产品经理', email: 'zhou.yuan@example.com', phone: '13956780000', location: '上海', summary: ''
  },
  customFields: [{ label: '微信', value: 'zhouyuan_pm' }, { label: '内推人', value: '李老师' }, { label: '薪资', value: '35k' }],
  skills: ['需求分析', '用户研究', '数据分析', 'AI产品'],
  skillLines: [{ label: '产品能力', content: '需求分析、用户研究、数据分析' }],
  items: [
    { type: 'education', org: '华东理工大学', role: '信息管理与信息系统', start: '2019.09', end: '2023.06', bullets: [] },
    { type: 'experience', org: '澄明数据', role: '产品经理', start: '2023.07', end: '今', bullets: ['主导智能客服知识库重构，客服一次解决率提升 18%', '搭建需求优先级评估模型，将跨部门评审周期缩短 30%'] },
    { type: 'project', org: '内部 AI 助手', role: '核心产品成员', bullets: ['设计 RAG 问答评测集，覆盖 120 个高频问题'] }
  ]
};

const RESUME = {
  id: 'res_ai', name: 'AI产品经理-定制版', updatedAt: '2026-12-25T09:30:00+08:00',
  content: {
    basic: { name: '简历旧名', title: 'AI产品经理', email: 'resume.old@example.com', phone: '13899990000', location: '北京', summary: '' },
    customFields: [{ label: '学校', value: '简历学校' }],
    skills: ['需求分析', '用户研究', '数据分析', 'RAG'],
    skillLines: [{ label: '产品能力', content: '需求分析、用户研究、RAG' }],
    items: [
      { type: 'education', org: '华东理工大学', role: '信息管理与信息系统', bullets: [] },
      { type: 'experience', org: '澄明数据', role: '产品经理', bullets: ['主导智能客服知识库重构，客服一次解决率提升 18%', '设计 RAG 问答评测集，覆盖 120 个高频问题'] }
    ]
  }
};

const JOB = {
  id: 'job_xinghai', title: 'AI产品经理', company: '星海智能', location: '深圳', salary: '28k-45k·14薪',
  url: 'https://example.com/jobs/xinghai', updatedAt: '2026-12-25T09:10:00+08:00',
  parsed: { skills: ['需求分析', 'RAG', 'AI产品'], keywords: ['AI产品', '智能客服'] }
};

const SAMPLE = '您好，我是许清和，目前在杭州，之前做新媒体运营，看到云杉科技正在招聘AI产品经理，想应聘这个岗位。\n\n我毕业于浙江工业大学，期望薪资20k-30k，曾在星河科技负责智能客服产品，熟悉需求分析、用户研究和数据分析。\n\n方便的话期待和您进一步沟通，我的手机是13812340000，邮箱xu.qinghe@example.com，微信xqh_2026。也感谢王经理的推荐。\n\n祝工作顺利！';

test('S08 默认模板与字段表：W0 命名、内置 ID、默认 fallback', () => {
  assert.equal(DEFAULT_TEMPLATE_ID, 'tpl_builtin_default');
  assert.equal(DEFAULT_GREETING_TEMPLATE.id, 'tpl_builtin_default');
  assert.equal(DEFAULT_GREETING_TEMPLATE.builtin, true);
  assert.ok(DYNAMIC_FIELDS['candidate.name']);
  assert.equal(DYNAMIC_FIELDS['candidate.name'].fallback, '求职者');
  assert.equal(DYNAMIC_FIELDS['job.company'].fallback, '贵公司');
  assert.equal(DYNAMIC_FIELDS['job.title'].fallback, '该岗位');
  assert.equal(DYNAMIC_FIELDS['candidate.location'].omitByDefault, true);
  assert.equal(DYNAMIC_FIELDS['candidate.jobIntent'].omitByDefault, true);
});

test('S08 识别：固定段保真、动态字段映射、示例值仅内存记录', () => {
  const parsed = parseGreetingTemplate(SAMPLE);
  assert.ok(!parsed.error, JSON.stringify(parsed.error));
  const fields = parsed.template.segments.filter((s) => s.kind === 'dynamic').map((s) => s.field);
  for (const f of ['candidate.name', 'candidate.location', 'custom.旧岗位', 'job.company', 'job.title', 'candidate.school', 'custom.薪资', 'custom.旧公司', 'candidate.skills', 'candidate.phone', 'candidate.email', 'candidate.wechat', 'custom.内推人']) {
    assert.ok(fields.includes(f), `应识别字段 ${f}，实际：${fields.join(',')}`);
  }
  // 固定段逐字保留（仅 CRLF→LF、去首尾空白）：用示例值/占位符还原应与原文一致
  let restored = '';
  for (const seg of parsed.template.segments) {
    if (seg.kind === 'fixed') restored += seg.text;
    else restored += `${seg.prefix || ''}${seg.sample !== undefined ? seg.sample : seg.placeholder}${seg.suffix || ''}`;
  }
  assert.equal(restored, parsed.normalizedText);
  assert.ok(parsed.template.segments.some((s) => s.kind === 'fixed' && s.text.includes('\n\n祝工作顺利！')));
  // 示例值记录在内存，供本次防泄漏校验；保存时剥离
  assert.ok(parsed.sampleValues.includes('许清和'));
  assert.ok(parsed.sampleValues.includes('13812340000'));
  assert.ok(parsed.sampleValues.includes('xu.qinghe@example.com'));
  assert.ok(parsed.sampleValues.includes('云杉科技'));
  assert.ok(parsed.sampleValues.includes('20k-30k') || parsed.sampleValues.some((v) => v.includes('20k-30k')));
  assert.ok(parsed.sampleValues.some((v) => v.includes('星河科技')));
  const saved = prepareTemplateForSave({ name: '我的模板', rawText: SAMPLE });
  assert.ok(!saved.error, JSON.stringify(saved.error));
  const blob = JSON.stringify(saved.template);
  assert.deepEqual(saved.template.sampleValues, []);
  for (const leak of ['许清和', '13812340000', 'xu.qinghe@example.com', 'xqh_2026', '云杉科技', '浙江工业大学', '星河科技', '王经理', '20k-30k', '新媒体运营']) {
    assert.ok(!blob.includes(leak), `保存模板不应包含示例值：${leak}`);
  }
  assert.ok(!saved.template.segments.some((s) => s.kind === 'dynamic' && 'sample' in s));
});

test('S08 识别：显式占位符别名、未知占位符与 custom.<label>', () => {
  const parsed = parseGreetingTemplate('{{姓名}}您好，看到{{公司}}招聘{{岗位}}。学校：{{学校}}，内推人：{{内推人}}，补充：{{我的补充}}。');
  const dyn = parsed.template.segments.filter((s) => s.kind === 'dynamic');
  assert.deepEqual(dyn.map((s) => s.field), ['candidate.name', 'job.company', 'job.title', 'candidate.school', 'candidate.referrer', 'custom.我的补充']);
  assert.deepEqual(parsed.unknownPlaceholders, ['我的补充']);
  assert.ok(parsed.warnings.some((w) => w.code === 'UNKNOWN_PLACEHOLDER'));
  assert.ok(parsed.template.segments.some((s) => s.kind === 'fixed' && s.text.includes('您好，看到')));
});

test('S08 识别：样例身份/薪资/旧公司不进入固定段，保存时校验拦截残留 PII', () => {
  const parsed = parseGreetingTemplate(SAMPLE);
  const fixed = parsed.template.segments.filter((s) => s.kind === 'fixed').map((s) => s.text).join('');
  for (const bad of ['许清和', '13812340000', 'xu.qinghe@example.com', '云杉科技', '20k-30k', '星河科技', '王经理']) {
    assert.ok(!fixed.includes(bad), `固定段不应保留示例值：${bad}`);
  }
  const bad1 = prepareTemplateForSave({ name: 'bad', segments: [{ kind: 'fixed', text: '我的电话是13812340000，欢迎联系' }] });
  assert.equal(bad1.error.code, 'TEMPLATE_SAMPLE_LEAK');
  const bad2 = prepareTemplateForSave({ name: 'bad', segments: [{ kind: 'fixed', text: '期望薪资20k-30k，曾在星河科技工作' }] });
  assert.equal(bad2.error.code, 'TEMPLATE_SAMPLE_LEAK');
  const bad3 = prepareTemplateForSave({ name: '', segments: [{ kind: 'fixed', text: '你好' }] });
  assert.equal(bad3.error.code, 'INVALID_REQUEST');
});

test('S08 填充：身份取经历库、经历优先所选简历空时回退经历库', () => {
  const parsed = parseGreetingTemplate(SAMPLE);
  const tpl = prepareTemplateForSave({ name: 't', rawText: SAMPLE }).template;
  const filled = fillGreetingTemplate(tpl, { profile: PROFILE, resume: RESUME, job: JOB }, {});
  assert.ok(!filled.error, JSON.stringify(filled.error));
  // 身份取经历库（覆盖简历旧手机/邮箱/姓名）
  assert.ok(filled.text.includes('我是周予安'));
  assert.ok(filled.text.includes('我的手机是13956780000'));
  assert.ok(filled.text.includes('邮箱zhou.yuan@example.com'));
  assert.ok(filled.text.includes('微信zhouyuan_pm'));
  assert.ok(!filled.text.includes('简历旧名'));
  assert.ok(!filled.text.includes('13899990000'));
  assert.ok(!filled.text.includes('resume.old@example.com'));
  // 经历取所选简历
  assert.ok(filled.text.includes('我毕业于华东理工大学'));
  assert.ok(filled.text.includes('熟悉需求分析、RAG'));
  // 示例身份/公司/薪资/旧公司/旧岗位/城市/推荐人全部不沿用
  for (const leak of ['许清和', '云杉科技', '20k-30k', '星河科技', '新媒体运营', '杭州', '王经理', '13812340000']) {
    assert.ok(!filled.text.includes(leak), `输出不应包含示例值：${leak}`);
  }
  // 城市/求职意向默认不写 + 警告
  assert.ok(filled.warnings.some((w) => w.code === 'LOCATION_TITLE_OMITTED' && w.field === 'candidate.location'));
  assert.equal(filled.resolvedFields['candidate.location'], '');
  // 固定段保真：不自动删标点、编号/换行保留
  assert.ok(filled.text.includes('想应聘这个岗位。\n\n'));
  assert.ok(filled.text.includes('\n\n祝工作顺利！'));
  assert.ok(!/，，|。。/.test(filled.text), `不应残留重复标点：${filled.text}`);
  assert.deepEqual(filled.missingFields, []);
  // 空白简历：经历字段回退经历库
  const emptyResume = { id: 'res_empty', name: '空白', content: { basic: { name: '旧名', phone: '13800000000' }, items: [], skills: [], skillLines: [] } };
  const fb = fillGreetingTemplate(tpl, { profile: PROFILE, resume: emptyResume, job: JOB }, {});
  assert.ok(fb.text.includes('我毕业于华东理工大学'));
  assert.ok(fb.text.includes('我是周予安'));
  assert.ok(fb.text.includes('我的手机是13956780000'));
  assert.ok(!fb.text.includes('旧名'));
  // 纯经历库（不选简历）
  const only = fillGreetingTemplate(tpl, { profile: PROFILE, resume: null, job: JOB }, {});
  assert.ok(only.text.includes('我毕业于华东理工大学'));
  // 合并函数语义
  const merged = mergeTemplateContext(PROFILE, RESUME.content);
  assert.equal(merged.basic.name, '周予安');
  assert.equal(merged.basic.phone, '13956780000');
  assert.deepEqual(merged.skills, RESUME.content.skills);
  assert.equal(merged.customFields.find((f) => f.label === '学校').value, '简历学校'); // profile 无学校时用简历 customFields
});

test('S08 填充：缺失字段提示、fallback、敏感字段不默认填、custom.<label> 显式值', () => {
  const tpl = prepareTemplateForSave({
    name: 't',
    segments: [
      { kind: 'fixed', text: '您好，我是' },
      { kind: 'dynamic', field: 'candidate.name', placeholder: '{{姓名}}', fallback: '求职者' },
      { kind: 'fixed', text: '，电话' },
      { kind: 'dynamic', field: 'candidate.phone', placeholder: '{{电话}}', fallback: '' },
      { kind: 'fixed', text: '，学校' },
      { kind: 'dynamic', field: 'candidate.school', placeholder: '{{学校}}', fallback: '' },
      { kind: 'fixed', text: '，内推人' },
      { kind: 'dynamic', field: 'candidate.referrer', placeholder: '{{内推人}}', fallback: '' },
      { kind: 'fixed', text: '，城市' },
      { kind: 'dynamic', field: 'candidate.location', placeholder: '{{城市}}', fallback: '' },
      { kind: 'fixed', text: '，补充' },
      { kind: 'dynamic', field: 'custom.我的补充', placeholder: '{{我的补充}}', fallback: '' }
    ]
  }).template;
  const emptyProfile = { basic: { name: '', phone: '', email: '', location: '上海', title: '产品经理' }, customFields: [], skills: [], items: [] };
  const res = fillGreetingTemplate(tpl, { profile: emptyProfile, resume: null, job: { title: '', company: '' } }, {});
  assert.ok(!res.error);
  assert.ok(res.text.includes('我是求职者')); // 姓名 fallback
  assert.ok(res.missingFields.includes('candidate.name'));
  assert.ok(res.missingFields.includes('candidate.phone'));
  assert.ok(res.missingFields.includes('candidate.school'));
  assert.ok(res.missingFields.includes('candidate.referrer'));
  assert.ok(res.missingFields.includes('custom.我的补充'));
  assert.ok(!res.missingFields.includes('candidate.location'));
  assert.ok(res.warnings.some((w) => w.code === 'FALLBACK_USED' && w.field === 'candidate.name'));
  assert.ok(res.warnings.some((w) => w.code === 'FIELD_MISSING' && w.field === 'candidate.phone'));
  assert.ok(res.warnings.some((w) => w.code === 'LOCATION_TITLE_OMITTED'));
  assert.ok(!res.text.includes('上海')); // 城市默认不写，不默认填敏感信息
  assert.ok(!res.text.includes('产品经理'));
  // 显式 custom.<label> 读取 customFields 对应值；缺失提示
  const withCustom = fillGreetingTemplate(tpl, { profile: { ...PROFILE, basic: { ...PROFILE.basic, name: '周予安' } }, resume: null, job: JOB }, {});
  assert.ok(withCustom.text.includes('内推人李老师'));
  assert.ok(withCustom.text.includes('学校华东理工大学'));
  // 显式 {{薪资}} 才读 customFields 薪资；样例自动识别的 custom.薪资(sampleOnly) 不读
  const explicitSalary = prepareTemplateForSave({ name: 's', segments: [{ kind: 'fixed', text: '薪资：' }, { kind: 'dynamic', field: 'custom.薪资', placeholder: '{{薪资}}', fallback: '' }] }).template;
  assert.ok(fillGreetingTemplate(explicitSalary, { profile: PROFILE, resume: null, job: JOB }, {}).text.includes('薪资：35k'));
  const parsed = parseGreetingTemplate(SAMPLE);
  const fromSample = fillGreetingTemplate(preparedFromParsed(parsed), { profile: PROFILE, resume: RESUME, job: JOB }, {});
  assert.ok(!fromSample.text.includes('35k'));
  assert.ok(fromSample.warnings.some((w) => w.code === 'SAMPLE_FIELD_OMITTED'));
});

function preparedFromParsed(parsed) {
  return { ...parsed.template, sampleValues: [], segments: parsed.template.segments.map(({ sample, ...rest }) => rest) };
}

test('S08 填充：overrides 临时字段、manualText 确认全文、非法确认文本拒绝', () => {
  const tpl = prepareTemplateForSave({ name: 't', rawText: '您好，我是{{姓名}}，电话{{电话}}，城市{{城市}}。' }).template;
  const withOverride = fillGreetingTemplate(tpl, { profile: { ...PROFILE, basic: { ...PROFILE.basic, phone: '' } }, resume: null, job: JOB }, { overrides: { 'candidate.phone': '13911110000', 'candidate.location': '深圳' } });
  assert.ok(withOverride.text.includes('电话13911110000'));
  assert.ok(!withOverride.text.includes('深圳'), '城市默认不写，override 也不自动写（需手动编辑全文）');
  const manual = '您好，我是周予安，希望在深圳工作。';
  const res = fillGreetingTemplate(tpl, { profile: PROFILE, resume: null, job: JOB }, { manualText: manual });
  assert.equal(res.text, manual);
  assert.equal(res.manualUsed, true);
  const bad = fillGreetingTemplate(tpl, { profile: PROFILE, resume: null, job: JOB }, { manualText: '您好，{{姓名}}' });
  assert.equal(bad.error.code, 'INVALID_REQUEST');
  const temp = fillGreetingTemplate(tpl, { profile: PROFILE, resume: null, job: JOB }, { temporaryText: '临时全文' });
  assert.equal(temp.text, '临时全文');
});

test('S08 防泄漏与校验：TEMPLATE_SAMPLE_LEAK、同上下文值不算泄漏', () => {
  const leaked = detectSampleLeak('您好，我是许清和，来自云杉科技，需求分析', ['许清和', '云杉科技', '需求分析'], ['需求分析', '周予安']);
  assert.deepEqual(leaked.sort(), ['云杉科技', '许清和'].sort());
  const ok = validateFilledGreeting('您好，我是周予安，熟悉需求分析。', {
    template: DEFAULT_GREETING_TEMPLATE,
    sampleValues: ['许清和', '需求分析'],
    context: { profile: PROFILE, resume: RESUME, job: JOB }
  });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  const bad = validateFilledGreeting('您好，我是许清和，来自云杉科技。', {
    template: DEFAULT_GREETING_TEMPLATE,
    sampleValues: ['许清和', '云杉科技'],
    context: { profile: PROFILE, resume: RESUME, job: JOB }
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors[0].code, 'TEMPLATE_SAMPLE_LEAK');
  const unresolved = validateFilledGreeting('您好，{{姓名}}', {});
  assert.equal(unresolved.ok, false);
  assert.equal(unresolved.errors[0].code, 'INVALID_REQUEST');
});

test('S08 手改另存：已知值反向识别、样例薪资/旧公司不固化、sampleValues 不落库', () => {
  const tpl = prepareTemplateForSave({ name: 't', rawText: SAMPLE }).template;
  const filled = fillGreetingTemplate(tpl, { profile: PROFILE, resume: RESUME, job: JOB }, {});
  const edited = `${filled.text}\n\n期待尽快收到您的回复！`;
  const known = extractKnownValues({ profile: PROFILE, resume: RESUME, job: JOB });
  assert.ok(known.some((k) => k.field === 'candidate.name' && k.value === '周予安'));
  const saved = fromTextToTemplate(edited, { name: '我的跟进模板', context: { profile: PROFILE, resume: RESUME, job: JOB } });
  assert.ok(!saved.error, JSON.stringify(saved.error));
  assert.deepEqual(saved.template.sampleValues, []);
  const fields = saved.template.segments.filter((s) => s.kind === 'dynamic').map((s) => s.field);
  for (const f of ['candidate.name', 'candidate.phone', 'candidate.email', 'candidate.wechat', 'job.company', 'job.title', 'candidate.school', 'candidate.skills']) {
    assert.ok(fields.includes(f), `另存模板应还原字段 ${f}，实际 ${fields.join(',')}`);
  }
  const blob = JSON.stringify(saved.template);
  for (const v of ['周予安', '13956780000', 'zhou.yuan@example.com', 'zhouyuan_pm', '星海智能', '华东理工大学']) {
    assert.ok(!blob.includes(v), `另存模板不应写死当前值：${v}`);
  }
  // 另存模板再次填充应还原当前文本（追加句保留在模板固定段）
  const refill = fillGreetingTemplate(saved.template, { profile: PROFILE, resume: RESUME, job: JOB }, {});
  assert.ok(refill.text.includes('期待尽快收到您的回复！'));
  assert.ok(refill.text.includes('我是周予安'));
  // 文本中的示例手机/旧公司应转为动态字段（不固化、不落库），而非保留为固定文案
  const bad = fromTextToTemplate('我的电话是13812340000，曾在星河科技工作', { name: 'bad', context: { profile: PROFILE, resume: RESUME, job: JOB } });
  assert.ok(!bad.error, JSON.stringify(bad.error));
  const badBlob = JSON.stringify(bad.template);
  assert.ok(!badBlob.includes('13812340000'));
  assert.ok(!badBlob.includes('星河科技'));
  const badFixed = bad.template.segments.filter((s) => s.kind === 'fixed').map((s) => s.text).join('');
  assert.ok(!badFixed.includes('13812340000') && !badFixed.includes('星河科技'));
  assert.ok(bad.template.segments.some((s) => s.kind === 'dynamic' && s.field === 'candidate.phone'));
});

test('S08 预览稳定输入指纹：独立于输出文本/manualText，随岗位/简历/身份/模板/overrides 变化', () => {
  const tpl = prepareTemplateForSave({ name: 't', rawText: SAMPLE }).template;
  const base = { job: JOB, profile: PROFILE, resume: RESUME, template: tpl, templateId: tpl.id || '', overrides: {}, resumeId: RESUME.id, identitySource: 'resume' };
  const h1 = computePreviewHash(base);
  assert.match(h1, /^[0-9a-f]{64}$/);
  const h2 = computePreviewHash({ ...base, manualText: '完全不同的确认全文', temporaryText: '临时' });
  assert.equal(h1, h2, '指纹不应包含 manualText/temporaryText/输出文本');
  const h3 = computePreviewHash({ ...base, overrides: { 'candidate.phone': '13911110000' } });
  assert.notEqual(h1, h3, 'overrides 变化应使指纹变化');
  const h4 = computePreviewHash({ ...base, job: { ...JOB, title: '用户增长经理' } });
  assert.notEqual(h1, h4, '岗位变化应使指纹变化');
  const h5 = computePreviewHash({ ...base, profile: { ...PROFILE, basic: { ...PROFILE.basic, name: '新名字' } } });
  assert.notEqual(h1, h5, '身份变化应使指纹变化');
  const h6 = computePreviewHash({ ...base, resume: { ...RESUME, content: { ...RESUME.content, skills: ['RAG'] } } });
  assert.notEqual(h1, h6, '简历变化应使指纹变化');
  const h7 = computePreviewHash({ ...base, template: { ...tpl, segments: tpl.segments.map((s, i) => (i === 0 ? { ...s, text: '您好！！我是' } : s)) } });
  assert.notEqual(h1, h7, '模板变化应使指纹变化');
});

test('S08 模板结构校验：内置不可被覆盖语义与字段合法性', () => {
  assert.equal(validateTemplateStructure(DEFAULT_GREETING_TEMPLATE).ok, true);
  assert.equal(validateTemplateStructure({ segments: [] }).ok, false);
  assert.equal(validateTemplateStructure({ segments: [{ kind: 'dynamic', field: 'unknown.field', placeholder: '{{x}}' }] }).ok, false);
  const tooLong = prepareTemplateForSave({ name: 'x', segments: [{ kind: 'fixed', text: '啊'.repeat(4001) }] });
  assert.equal(tooLong.error.code, 'INVALID_REQUEST');
});

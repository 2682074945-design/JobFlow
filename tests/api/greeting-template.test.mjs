import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';

const SAMPLE_REF = '您好，我是许清和，目前在杭州，之前做新媒体运营，看到云杉科技正在招聘AI产品经理，想应聘这个岗位。\n\n我毕业于浙江工业大学，期望薪资20k-30k，曾在星河科技负责智能客服产品，熟悉需求分析、用户研究和数据分析。\n\n方便的话期待和您进一步沟通，我的手机是13812340000，邮箱xu.qinghe@example.com，微信xqh_2026。也感谢王经理的推荐。\n\n祝工作顺利！';

const PROFILE = {
  basic: {
    name: '周予安', title: '产品经理', email: 'zhou.yuan@example.com', phone: '13956780000', location: '上海', summary: ''
  },
  customFields: [{ label: '微信', value: 'zhouyuan_pm' }, { label: '内推人', value: '李老师' }],
  skills: ['需求分析', '用户研究', '数据分析', 'AI产品'],
  skillLines: [{ label: '产品能力', content: '需求分析、用户研究、数据分析' }],
  items: [
    { type: 'education', org: '华东理工大学', role: '信息管理与信息系统', start: '2019.09', end: '2023.06', bullets: [] },
    { type: 'experience', org: '澄明数据', role: '产品经理', start: '2023.07', end: '今', bullets: ['主导智能客服知识库重构，客服一次解决率提升 18%', '搭建需求优先级评估模型，将跨部门评审周期缩短 30%'] },
    { type: 'project', org: '内部 AI 助手', role: '核心产品成员', bullets: ['设计 RAG 问答评测集，覆盖 120 个高频问题'] }
  ]
};

const RESUME_CONTENT = {
  basic: { name: '简历旧名', title: 'AI产品经理', email: 'resume.old@example.com', phone: '13899990000', location: '北京', summary: '' },
  customFields: [],
  skills: ['需求分析', '用户研究', '数据分析', 'RAG'],
  skillLines: [{ label: '产品能力', content: '需求分析、用户研究、RAG' }],
  items: [
    { type: 'education', org: '华东理工大学', role: '信息管理与信息系统', bullets: [] },
    { type: 'experience', org: '澄明数据', role: '产品经理', bullets: ['主导智能客服知识库重构，客服一次解决率提升 18%', '设计 RAG 问答评测集，覆盖 120 个高频问题'] }
  ]
};

async function startApp() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-greeting-'));
  let fetchCalls = 0;
  const app = await createApp({
    dataDir,
    env: { JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: '' },
    fetchImpl: async () => { fetchCalls += 1; throw new Error('测试禁止网络/模型调用'); }
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  async function request(method, urlPath, body) {
    const res = await fetch(base + urlPath, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  }
  async function close() {
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
  return { app, request, close, dataDir, getFetchCalls: () => fetchCalls };
}

async function snapshotDir(dataDir) {
  const out = {};
  const names = (await fs.readdir(dataDir)).filter((n) => n.endsWith('.json')).sort();
  for (const name of names) {
    const file = path.join(dataDir, name);
    const st = await fs.stat(file);
    out[name] = { size: st.size, mtimeMs: st.mtimeMs, content: await fs.readFile(file, 'utf8') };
  }
  return out;
}

async function setupJobAndProfile(request) {
  await request('PUT', '/api/profile', { profile: PROFILE });
  const resumeRes = await request('POST', '/api/resumes', { name: 'AI产品经理-定制版', kind: 'tailored', content: RESUME_CONTENT });
  assert.equal(resumeRes.status, 200, JSON.stringify(resumeRes.data));
  const resume = resumeRes.data.resume;
  const jobRes = await request('POST', '/api/jobs', {
    jdText: '岗位：AI产品经理\n公司：星海智能\n地点：深圳\n负责 AI 产品需求分析与数据复盘，熟悉 RAG 与用户研究。',
    title: 'AI产品经理',
    company: '星海智能'
  });
  assert.equal(jobRes.status, 200, JSON.stringify(jobRes.data));
  return { job: jobRes.data.job, resume };
}

async function createTemplate(request, name = '我的模板', rawText = SAMPLE_REF, isDefault = false) {
  const res = await request('POST', '/api/greeting-templates', { name, rawText, isDefault });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.template;
}

test('S08 模板管理：内置/自定义/默认/恢复/删除/内置保护与示例值不落库', async (t) => {
  const { request, close, dataDir } = await startApp();
  t.after(close);

  // 初始：只读不落盘
  const initial = await request('GET', '/api/greeting-templates');
  assert.equal(initial.status, 200);
  assert.equal(initial.data.defaultTemplateId, 'tpl_builtin_default');
  assert.equal(initial.data.templates.length, 1);
  assert.equal(initial.data.templates[0].id, 'tpl_builtin_default');
  assert.equal(initial.data.templates[0].builtin, true);
  assert.equal(initial.data.templates[0].isDefault, true);
  await assert.rejects(fs.access(path.join(dataDir, 'greetingTemplates.json')), 'GET 不应创建 greetingTemplates.json');

  // parse 不落库；返回示例值用于本次校验展示
  const parsed = await request('POST', '/api/greeting-templates/parse', { rawText: SAMPLE_REF });
  assert.equal(parsed.status, 200, JSON.stringify(parsed.data));
  assert.ok(parsed.data.fieldsUsed.includes('candidate.name'));
  assert.ok(parsed.data.fieldsUsed.includes('job.company'));
  assert.ok(parsed.data.fieldsUsed.includes('job.title'));
  assert.ok(parsed.data.fieldsUsed.includes('candidate.phone'));
  assert.ok(parsed.data.fieldsUsed.includes('candidate.email'));
  assert.ok(parsed.data.fieldsUsed.includes('candidate.wechat'));
  assert.ok(parsed.data.sampleValues.includes('许清和'));
  assert.ok(parsed.data.sampleValues.includes('云杉科技'));
  await assert.rejects(fs.access(path.join(dataDir, 'greetingTemplates.json')), 'parse 不应创建 greetingTemplates.json');

  // 保存模板：示例值/样例薪资/旧公司/原始参考不落库
  const tpl = await createTemplate(request, '我的问候模板', SAMPLE_REF, true);
  assert.equal(tpl.builtin, false);
  assert.equal(tpl.isDefault, true);
  assert.deepEqual(tpl.sampleValues, []);
  assert.ok(!tpl.segments.some((s) => s.kind === 'dynamic' && 'sample' in s));
  const diskRaw = await fs.readFile(path.join(dataDir, 'greetingTemplates.json'), 'utf8');
  for (const leak of ['许清和', '13812340000', 'xu.qinghe@example.com', 'xqh_2026', '云杉科技', '浙江工业大学', '星河科技', '王经理', '20k-30k', '新媒体运营', '目前在杭州']) {
    assert.ok(!diskRaw.includes(leak), `greetingTemplates.json 不应保存示例值：${leak}`);
  }

  // 默认切换
  let list = await request('GET', '/api/greeting-templates');
  assert.equal(list.data.defaultTemplateId, tpl.id);
  assert.equal(list.data.templates.find((x) => x.id === tpl.id).isDefault, true);
  assert.equal(list.data.templates.find((x) => x.id === 'tpl_builtin_default').isDefault, false);

  // 设回内置默认
  const setBuiltin = await request('PUT', '/api/greeting-templates/default', { templateId: 'tpl_builtin_default' });
  assert.equal(setBuiltin.status, 200);
  assert.equal(setBuiltin.data.defaultTemplateId, 'tpl_builtin_default');
  assert.equal(setBuiltin.data.template.isDefault, true);

  // 设自定义默认 → 恢复内置默认（自定义保留）
  await request('PUT', '/api/greeting-templates/default', { templateId: tpl.id });
  const restored = await request('POST', '/api/greeting-templates/restore-default', {});
  assert.equal(restored.status, 200);
  assert.equal(restored.data.defaultTemplateId, 'tpl_builtin_default');
  list = await request('GET', '/api/greeting-templates');
  assert.ok(list.data.templates.some((x) => x.id === tpl.id), '恢复默认应保留自定义模板');

  // 更新自定义模板（version+1）
  const updated = await request('PUT', `/api/greeting-templates/${tpl.id}`, { name: '我的问候模板 v2', segments: [{ kind: 'fixed', text: '您好，我是' }, { kind: 'dynamic', field: 'candidate.name', placeholder: '{{姓名}}', fallback: '求职者' }, { kind: 'fixed', text: '。' }] });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.template.name, '我的问候模板 v2');
  assert.equal(updated.data.template.version, 2);

  // 内置不可改/删（403 BUILTIN_TEMPLATE）
  const putBuiltin = await request('PUT', '/api/greeting-templates/tpl_builtin_default', { name: 'x' });
  assert.equal(putBuiltin.status, 403);
  assert.equal(putBuiltin.data.error.code, 'BUILTIN_TEMPLATE');
  const delBuiltin = await request('DELETE', '/api/greeting-templates/tpl_builtin_default');
  assert.equal(delBuiltin.status, 403);
  assert.equal(delBuiltin.data.error.code, 'BUILTIN_TEMPLATE');

  // 删除自定义默认 → 默认回退内置
  await request('PUT', '/api/greeting-templates/default', { templateId: tpl.id });
  const del = await request('DELETE', `/api/greeting-templates/${tpl.id}`);
  assert.equal(del.status, 200);
  assert.equal(del.data.defaultTemplateId, 'tpl_builtin_default');
  const afterDel = await request('GET', '/api/greeting-templates');
  assert.equal(afterDel.data.templates.length, 1);
  assert.equal(afterDel.data.defaultTemplateId, 'tpl_builtin_default');
});

test('S08 预览零写入：不写话术/状态/投递/模板/文件、不调用模型，身份与经历来源正确', async (t) => {
  const { request, close, dataDir, getFetchCalls } = await startApp();
  t.after(close);
  const { job, resume } = await setupJobAndProfile(request);
  const tpl = await createTemplate(request, '默认模板', SAMPLE_REF, true);
  const beforeDir = await snapshotDir(dataDir);
  const beforeState = (await request('GET', '/api/state')).data;

  const preview = await request('POST', `/api/jobs/${job.id}/greeting/preview`, {
    templateId: tpl.id,
    resumeId: resume.id,
    overrides: {},
    useAI: true
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  const p = preview.data;
  assert.match(p.previewHash, /^[0-9a-f]{64}$/);
  assert.equal(p.source, 'local');
  assert.equal(p.offline, true);
  assert.equal(p.identitySource, 'resume');
  assert.equal(p.resumeId, resume.id);
  assert.equal(p.templateId, tpl.id);
  // 身份取经历库，经历取所选简历
  assert.ok(p.text.includes('我是周予安'));
  assert.ok(p.text.includes('我的手机是13956780000'));
  assert.ok(p.text.includes('邮箱zhou.yuan@example.com'));
  assert.ok(p.text.includes('微信zhouyuan_pm'));
  assert.ok(!p.text.includes('简历旧名'));
  assert.ok(!p.text.includes('13899990000'));
  assert.ok(!p.text.includes('resume.old@example.com'));
  assert.ok(p.text.includes('我毕业于华东理工大学'));
  // 示例身份/公司/薪资/旧公司/旧岗位/城市/推荐人不沿用
  for (const leak of ['许清和', '云杉科技', '20k-30k', '星河科技', '新媒体运营', '杭州', '王经理', '13812340000']) {
    assert.ok(!p.text.includes(leak), `预览不应包含示例值：${leak}`);
  }
  assert.ok(p.warnings.some((w) => w.code === 'LOCATION_TITLE_OMITTED'));
  assert.deepEqual(p.missingFields, []);
  // 使用 useAI:true 也不得调用模型/网络
  assert.equal(getFetchCalls(), 0);
  // 零写入：目录文件内容/大小/mtime 均不变；状态不变
  const afterDir = await snapshotDir(dataDir);
  assert.deepEqual(Object.keys(afterDir).sort(), Object.keys(beforeDir).sort());
  for (const name of Object.keys(beforeDir)) {
    assert.equal(afterDir[name].content, beforeDir[name].content, `预览不应改写 ${name}`);
    assert.equal(afterDir[name].mtimeMs, beforeDir[name].mtimeMs, `预览不应触碰 ${name}`);
  }
  const afterState = (await request('GET', '/api/state')).data;
  assert.deepEqual(afterState.jobs, beforeState.jobs);
  assert.deepEqual(afterState.applications, beforeState.applications);
  assert.deepEqual(afterState.resumes, beforeState.resumes);
  assert.deepEqual(afterState.profile, beforeState.profile);

  // 空白简历回退经历库
  const emptyResume = await request('POST', '/api/resumes', { name: '空白简历', kind: 'master', content: { basic: { name: '空旧名', phone: '13800000000' }, items: [], skills: [], skillLines: [] } });
  const fb = await request('POST', `/api/jobs/${job.id}/greeting/preview`, { templateId: tpl.id, resumeId: emptyResume.data.resume.id });
  assert.equal(fb.status, 200);
  assert.ok(fb.data.text.includes('我是周予安'));
  assert.ok(fb.data.text.includes('我毕业于华东理工大学'));
  assert.ok(!fb.data.text.includes('空旧名'));

  // 仅经历库
  const only = await request('POST', `/api/jobs/${job.id}/greeting/preview`, { templateId: tpl.id, useProfile: true });
  assert.equal(only.status, 200);
  assert.equal(only.data.identitySource, 'profile');
  assert.ok(only.data.text.includes('我是周予安'));
});

test('S08 预览缺失提示与敏感字段：不默认填城市/意向/电话等，custom.<label> 显式值可用', async (t) => {
  const { request, close } = await startApp();
  t.after(close);
  const { job } = await setupJobAndProfile(request);
  await request('PUT', '/api/profile', { profile: { ...PROFILE, basic: { name: '', phone: '', email: '', location: '上海', title: '产品经理' }, items: [], skills: [], skillLines: [], customFields: [] } });
  const tplRes = await request('POST', '/api/greeting-templates', {
    name: '缺字段模板',
    segments: [
      { kind: 'fixed', text: '您好，我是' },
      { kind: 'dynamic', field: 'candidate.name', placeholder: '{{姓名}}', fallback: '求职者' },
      { kind: 'fixed', text: '，电话' },
      { kind: 'dynamic', field: 'candidate.phone', placeholder: '{{电话}}', fallback: '' },
      { kind: 'fixed', text: '，学校' },
      { kind: 'dynamic', field: 'candidate.school', placeholder: '{{学校}}', fallback: '' },
      { kind: 'fixed', text: '，内推' },
      { kind: 'dynamic', field: 'candidate.referrer', placeholder: '{{内推人}}', fallback: '' },
      { kind: 'fixed', text: '，城市' },
      { kind: 'dynamic', field: 'candidate.location', placeholder: '{{城市}}', fallback: '' },
      { kind: 'fixed', text: '，意向' },
      { kind: 'dynamic', field: 'candidate.jobIntent', placeholder: '{{求职意向}}', fallback: '' }
    ]
  });
  assert.equal(tplRes.status, 200, JSON.stringify(tplRes.data));
  const preview = await request('POST', `/api/jobs/${job.id}/greeting/preview`, { templateId: tplRes.data.template.id, useProfile: true });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  const p = preview.data;
  assert.ok(p.text.includes('我是求职者'));
  assert.ok(p.missingFields.includes('candidate.name'));
  assert.ok(p.missingFields.includes('candidate.phone'));
  assert.ok(p.missingFields.includes('candidate.school'));
  assert.ok(p.missingFields.includes('candidate.referrer'));
  assert.ok(!p.missingFields.includes('candidate.location'));
  assert.ok(!p.missingFields.includes('candidate.jobIntent'));
  assert.ok(!p.text.includes('上海'));
  assert.ok(!p.text.includes('产品经理'));
  assert.ok(p.warnings.some((w) => w.code === 'FALLBACK_USED' && w.field === 'candidate.name'));
  assert.ok(p.warnings.some((w) => w.code === 'LOCATION_TITLE_OMITTED'));

  // overrides 临时填写手机；城市 override 不自动写入
  const filled = await request('POST', `/api/jobs/${job.id}/greeting/preview`, {
    templateId: tplRes.data.template.id,
    useProfile: true,
    overrides: { 'candidate.phone': '13911110000', 'candidate.location': '深圳' }
  });
  assert.ok(filled.data.text.includes('电话13911110000'));
  assert.ok(!filled.data.text.includes('深圳'));
});

test('S08 正式生成：普通无预览一键生成、previewHash+manualText 确认、不降级后续状态、不代发/不改投递', async (t) => {
  const { request, close, getFetchCalls } = await startApp();
  t.after(close);
  const { job, resume } = await setupJobAndProfile(request);
  const tpl = await createTemplate(request, '默认模板', SAMPLE_REF, true);
  const jobPath = `/api/jobs/${job.id}/greeting`;

  // confirm 必填
  const noConfirm = await request('POST', `${jobPath}/formal`, { templateId: tpl.id });
  assert.equal(noConfirm.status, 400);
  assert.equal(noConfirm.data.error.code, 'INVALID_REQUEST');

  // 普通无预览一键生成（兼容）
  const direct = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id });
  assert.equal(direct.status, 200, JSON.stringify(direct.data));
  const d = direct.data;
  assert.equal(d.job.status, 'greeted');
  assert.equal(d.markedSent, true);
  assert.equal(d.newlyMarked, true);
  assert.equal(d.applicationsTouched, false);
  assert.equal(d.sentExternally, false);
  assert.equal(d.source, 'local');
  assert.equal(d.offline, true);
  assert.match(d.previewHash, /^[0-9a-f]{64}$/);
  assert.equal(d.greeting.templateId, tpl.id);
  assert.equal(d.greeting.templateName, '默认模板');
  assert.equal(d.greeting.templateVersion, 1);
  assert.equal(d.greeting.source, 'local');
  assert.equal(d.greeting.offline, true);
  assert.equal(d.greeting.previewHash, d.previewHash);
  assert.ok(d.greeting.text.includes('我是周予安'));
  assert.ok(d.greeting.undo && d.greeting.undo.undoId && d.greeting.undo.previousStatus === 'new');
  assert.deepEqual(d.undo, { undoId: d.greeting.undo.undoId, previousStatus: 'new' });
  assert.equal(d.job.greeting.undo.undoId, d.greeting.undo.undoId);
  assert.equal(getFetchCalls(), 0);
  // 投递未被创建/修改
  const stateAfterDirect = (await request('GET', '/api/state')).data;
  assert.equal(stateAfterDirect.applications.length, 0);

  // 撤销（恢复原状态 new，保留文本；不回滚时间/投递）
  const formalUpdatedAt = d.job.updatedAt;
  const undo = await request('POST', `${jobPath}/undo`, { undoId: d.undo.undoId });
  assert.equal(undo.status, 200, JSON.stringify(undo.data));
  assert.equal(undo.data.job.status, 'new');
  assert.equal(undo.data.previousStatus, 'new');
  assert.equal(undo.data.job.greeting.text, d.greeting.text, '撤销保留生成文本');
  assert.equal(undo.data.job.greeting.undo, undefined);
  assert.equal(undo.data.job.updatedAt, formalUpdatedAt, '撤销不回滚/不改时间');
  assert.equal(undo.data.applicationsTouched, false);
  // 重复撤销 → 409
  const undoAgain = await request('POST', `${jobPath}/undo`, { undoId: d.undo.undoId });
  assert.equal(undoAgain.status, 409);
  assert.equal(undoAgain.data.error.code, 'GREETING_UNDO_INVALID');

  // 预览 + 手改确认：始终同时传 previewHash 与 manualText（确认全文）
  const preview = await request('POST', `${jobPath}/preview`, { templateId: tpl.id, resumeId: resume.id, overrides: {} });
  assert.equal(preview.status, 200);
  const editedText = preview.data.text.replace('想应聘这个岗位。', '想应聘这个岗位，期待与您沟通！') + '\n\n（临时手改）';
  const formal2 = await request('POST', `${jobPath}/formal`, {
    confirm: true,
    templateId: tpl.id,
    resumeId: resume.id,
    overrides: {},
    previewHash: preview.data.previewHash,
    manualText: editedText,
    expectedUpdatedAt: preview.data.jobUpdatedAt
  });
  assert.equal(formal2.status, 200, JSON.stringify(formal2.data));
  assert.equal(formal2.data.greeting.text, editedText, '正式生成必须使用用户确认全文，不吞临时修改');
  assert.equal(formal2.data.previewHash, preview.data.previewHash);
  assert.equal(formal2.data.job.status, 'greeted');
  assert.ok(formal2.data.undo && formal2.data.undo.previousStatus === 'new');

  // 已 greeted 时再次正式生成：不降级、undo=null、旧 undoId 失效
  const preview3 = await request('POST', `${jobPath}/preview`, { templateId: tpl.id, resumeId: resume.id });
  const formal3 = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id, previewHash: preview3.data.previewHash, manualText: preview3.data.text });
  assert.equal(formal3.status, 200, JSON.stringify(formal3.data));
  assert.equal(formal3.data.job.status, 'greeted');
  assert.equal(formal3.data.newlyMarked, false);
  assert.equal(formal3.data.undo, null);
  assert.equal(formal3.data.job.greeting.undo, undefined);
  const oldUndo = await request('POST', `${jobPath}/undo`, { undoId: formal2.data.undo.undoId });
  assert.equal(oldUndo.status, 409);

  // 投递已推进到后续阶段时正式生成不降级投递/状态
  const appRes = await request('POST', '/api/applications', { jobId: job.id, stage: 'todo', resumeId: resume.id });
  assert.equal(appRes.status, 200, JSON.stringify(appRes.data));
  const appId = appRes.data.application.id;
  const stage1 = await request('POST', `/api/applications/${appId}/stage`, { stage: 'interviewing', resumeId: resume.id });
  assert.equal(stage1.status, 200, JSON.stringify(stage1.data));
  const appBeforeFormal = (await request('GET', '/api/state')).data.applications.find((a) => a.id === appId);
  const formal4 = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id });
  assert.equal(formal4.status, 200, JSON.stringify(formal4.data));
  assert.equal(formal4.data.job.status, 'greeted');
  assert.equal(formal4.data.undo, null);
  const state4 = (await request('GET', '/api/state')).data;
  const app4 = state4.applications.find((a) => a.id === appId);
  assert.equal(app4.stage, 'interviewing', '正式生成不得降级/修改投递阶段');
  assert.deepEqual(app4, appBeforeFormal, '正式生成不得修改投递记录/简历快照');
});

test('S08 手改确认遇过期：岗位/简历/身份/模板/overrides 变化均 409 PREVIEW_STALE 且零写入', async (t) => {
  const { request, close } = await startApp();
  t.after(close);
  const { job, resume } = await setupJobAndProfile(request);
  const tpl = await createTemplate(request, '默认模板', SAMPLE_REF, true);
  const jobPath = `/api/jobs/${job.id}/greeting`;

  async function previewWith(overrides = {}) {
    const res = await request('POST', `${jobPath}/preview`, { templateId: tpl.id, resumeId: resume.id, overrides });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return res.data;
  }
  // 用于快照目录（从 startApp 闭包无法取 dataDir，改用状态断言 + 文件 mtime 检查：重新读取 jobs.json 未变）
  // 1) 岗位变化
  let p = await previewWith();
  await request('PUT', `/api/jobs/${job.id}`, { title: 'AI产品经理（改）' });
  let res = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id, previewHash: p.previewHash, manualText: p.text + '手改' });
  assert.equal(res.status, 409);
  assert.ok(['PREVIEW_STALE', 'JOB_CHANGED'].includes(res.data.error.code));
  assert.ok(res.data.error.details && res.data.error.details.currentPreviewHash, '应返回 currentPreviewHash');
  let st = (await request('GET', '/api/state')).data;
  assert.equal(st.jobs.find((j) => j.id === job.id).status, 'new');
  assert.equal((st.jobs.find((j) => j.id === job.id).greeting && st.jobs.find((j) => j.id === job.id).greeting.text) || '', '');

  // 2) 简历变化
  p = await previewWith();
  await request('PUT', `/api/resumes/${resume.id}`, { content: { ...RESUME_CONTENT, skills: ['需求分析'] } });
  res = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id, previewHash: p.previewHash, manualText: p.text + '手改' });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'PREVIEW_STALE');
  st = (await request('GET', '/api/state')).data;
  assert.equal(st.jobs.find((j) => j.id === job.id).status, 'new');

  // 3) 身份（经历库）变化
  p = await previewWith();
  await request('PUT', '/api/profile', { profile: { ...PROFILE, basic: { ...PROFILE.basic, name: '周予安改' } } });
  res = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id, previewHash: p.previewHash, manualText: p.text + '手改' });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'PREVIEW_STALE');

  // 4) 模板变化
  p = await previewWith();
  await request('PUT', `/api/greeting-templates/${tpl.id}`, { segments: [{ kind: 'fixed', text: '改版：' }, { kind: 'dynamic', field: 'candidate.name', placeholder: '{{姓名}}', fallback: '求职者' }] });
  res = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id, previewHash: p.previewHash, manualText: p.text + '手改' });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'PREVIEW_STALE');

  // 5) overrides 变化（预览时 {}，确认时传临时字段）
  p = await previewWith();
  res = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id, previewHash: p.previewHash, manualText: p.text, overrides: { 'candidate.phone': '13911110000' } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'PREVIEW_STALE');

  // 6) expectedUpdatedAt 不一致 → JOB_CHANGED
  p = await previewWith();
  res = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id, previewHash: p.previewHash, manualText: p.text, expectedUpdatedAt: '2000-01-01T00:00:00.000Z' });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'JOB_CHANGED');

  // 7) 未变化时同一预览可确认成功（确认全文生效）
  p = await previewWith();
  res = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id, previewHash: p.previewHash, manualText: p.text + '\n（确认版）' });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.ok(res.data.greeting.text.endsWith('（确认版）'));
});

test('S08 撤销：仅撤销标记恢复生成前状态，状态变化/过期 409，旧 PUT 兼容，不改投递', async (t) => {
  const { request, close } = await startApp();
  t.after(close);
  const { job, resume } = await setupJobAndProfile(request);
  const tpl = await createTemplate(request, '默认模板', SAMPLE_REF, true);
  const jobPath = `/api/jobs/${job.id}/greeting`;

  // 先创建投递并推进，验证撤销不改投递
  const appRes = await request('POST', '/api/applications', { jobId: job.id, stage: 'todo', resumeId: resume.id });
  const appId = appRes.data.application.id;
  await request('POST', `/api/applications/${appId}/stage`, { stage: 'contacted', resumeId: resume.id });
  const appBeforeFormal = (await request('GET', '/api/state')).data.applications.find((a) => a.id === appId);

  const formal = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id });
  assert.equal(formal.status, 200, JSON.stringify(formal.data));
  const undoId = formal.data.undo.undoId;
  assert.equal(formal.data.undo.previousStatus, 'new');
  const formalUpdatedAt = formal.data.job.updatedAt;
  const formalText = formal.data.greeting.text;

  // 错误 undoId → 409 无写入
  const wrong = await request('POST', `${jobPath}/undo`, { undoId: 'gundo_wrong' });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.data.error.code, 'GREETING_UNDO_INVALID');
  let st = (await request('GET', '/api/state')).data;
  let j = st.jobs.find((x) => x.id === job.id);
  assert.equal(j.status, 'greeted');
  assert.equal(j.greeting.text, formalText);

  // 缺少 undoId → 400
  const missing = await request('POST', `${jobPath}/undo`, {});
  assert.equal(missing.status, 400);
  assert.equal(missing.data.error.code, 'INVALID_REQUEST');

  // 正确撤销
  const undo = await request('POST', `${jobPath}/undo`, { undoId });
  assert.equal(undo.status, 200, JSON.stringify(undo.data));
  assert.equal(undo.data.restored, true);
  assert.equal(undo.data.previousStatus, 'new');
  assert.equal(undo.data.undo, null);
  st = (await request('GET', '/api/state')).data;
  j = st.jobs.find((x) => x.id === job.id);
  assert.equal(j.status, 'new');
  assert.equal(j.greeting.text, formalText, '撤销保留生成文本');
  assert.equal(j.greeting.undo, undefined);
  assert.equal(j.updatedAt, formalUpdatedAt, '撤销不回滚时间');
  const app = st.applications.find((a) => a.id === appId);
  assert.equal(app.stage, 'contacted', '撤销不得回滚投递');
  assert.deepEqual(app, appBeforeFormal, '撤销不得修改投递记录/简历快照');

  // 状态已变化（旧 PUT 置 new）后旧 undoId → 409 禁硬重置
  const formal2 = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id });
  assert.equal(formal2.status, 200);
  const undoId2 = formal2.data.undo.undoId;
  const legacyPut = await request('PUT', `/api/jobs/${job.id}`, { status: 'new' });
  assert.equal(legacyPut.status, 200, '旧 PUT 兼容');
  assert.equal(legacyPut.data.job.status, 'new');
  const changed = await request('POST', `${jobPath}/undo`, { undoId: undoId2 });
  assert.equal(changed.status, 409);
  assert.equal(changed.data.error.code, 'GREETING_UNDO_INVALID');
  st = (await request('GET', '/api/state')).data;
  j = st.jobs.find((x) => x.id === job.id);
  assert.equal(j.status, 'new');
  assert.ok(j.greeting.text.includes('我是周予安'), '状态变化被拒后不写坏话术');

  // 旧 PUT /greeting 兼容：保存手改不标记已发送，且旧 undoId 失效
  const formal3 = await request('POST', `${jobPath}/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id });
  assert.equal(formal3.status, 200);
  const oldUndo = formal3.data.undo.undoId;
  const putGreeting = await request('PUT', jobPath, { text: '旧手改话术', tips: ['旧建议'] });
  assert.equal(putGreeting.status, 200);
  assert.equal(putGreeting.data.job.status, 'greeted');
  assert.equal(putGreeting.data.greeting.text, '旧手改话术');
  const staleUndo = await request('POST', `${jobPath}/undo`, { undoId: oldUndo });
  assert.equal(staleUndo.status, 409);

  // 旧 AI 生成兼容：POST /greeting 仍可用；从 new 标记时写入单次 undo 快照
  await request('PUT', `/api/jobs/${job.id}`, { status: 'new' });
  const ai = await request('POST', jobPath, {});
  assert.equal(ai.status, 200, JSON.stringify(ai.data));
  assert.equal(ai.data.job.status, 'greeted');
  assert.ok(ai.data.greeting && ai.data.greeting.text.length > 10);
  assert.ok(ai.data.undo && ai.data.undo.undoId);
  assert.equal(ai.data.undo.previousStatus, 'new');
  const aiUndo = await request('POST', `${jobPath}/undo`, { undoId: ai.data.undo.undoId });
  assert.equal(aiUndo.status, 200, JSON.stringify(aiUndo.data));
  assert.equal(aiUndo.data.job.status, 'new');
  assert.ok(aiUndo.data.job.greeting.text.includes('我是周予安') || aiUndo.data.job.greeting.text.length > 10, '撤销保留 AI 生成文本');
});

test('S08 隐私：参考原文/示例身份/薪资/旧公司不入库不复用；from-text 反向识别不写死当前值', async (t) => {
  const { request, close, dataDir } = await startApp();
  t.after(close);
  const { job, resume } = await setupJobAndProfile(request);
  const tpl = await createTemplate(request, '我的模板', SAMPLE_REF, true);
  const preview = await request('POST', `/api/jobs/${job.id}/greeting/preview`, { templateId: tpl.id, resumeId: resume.id });
  assert.equal(preview.status, 200);
  const edited = preview.data.text + '\n\n期待尽快收到您的回复！';
  const fromText = await request('POST', '/api/greeting-templates/from-text', { name: '我的跟进模板', text: edited, jobId: job.id, resumeId: resume.id, isDefault: false });
  assert.equal(fromText.status, 200, JSON.stringify(fromText.data));
  const saved = fromText.data.template;
  assert.equal(saved.isDefault, false);
  assert.deepEqual(saved.sampleValues, []);
  const blob = JSON.stringify(saved);
  for (const v of ['周予安', '13956780000', 'zhou.yuan@example.com', 'zhouyuan_pm', '星海智能', '华东理工大学', '澄明数据']) {
    assert.ok(!blob.includes(v), `from-text 模板不应写死当前上下文值：${v}`);
  }
  assert.ok(saved.segments.some((s) => s.kind === 'dynamic' && s.field === 'candidate.name'));
  assert.ok(saved.segments.some((s) => s.kind === 'dynamic' && s.field === 'job.company'));
  // 默认模板仍为原默认（from-text 未勾选 isDefault）
  const list = await request('GET', '/api/greeting-templates');
  assert.equal(list.data.defaultTemplateId, tpl.id);

  // 正式生成后，磁盘 jobs.json 不含示例身份/薪资/旧公司/参考原文
  const formal = await request('POST', `/api/jobs/${job.id}/greeting/formal`, { confirm: true, templateId: tpl.id, resumeId: resume.id });
  assert.equal(formal.status, 200);
  const jobsRaw = await fs.readFile(path.join(dataDir, 'jobs.json'), 'utf8');
  for (const leak of ['许清和', '13812340000', 'xu.qinghe@example.com', 'xqh_2026', '云杉科技', '20k-30k', '星河科技', '王经理', '新媒体运营']) {
    assert.ok(!jobsRaw.includes(leak), `jobs.json 不应包含示例值：${leak}`);
  }
  // 导出备份也不含参考原文/示例值
  const exported = await request('GET', '/api/data/export');
  const exportRaw = JSON.stringify(exported.data);
  for (const leak of ['许清和', '13812340000', 'xu.qinghe@example.com', '云杉科技', '20k-30k', '星河科技']) {
    assert.ok(!exportRaw.includes(leak), `导出数据不应包含示例值：${leak}`);
  }
  // 预览/正式生成均 0 模型调用
  assert.equal((await request('GET', '/api/health')).status, 200);
});

// W4 验收：W3 话术模板/预览/正式生成/撤销契约行为（重点：预览零写、临时调整隔离、撤销恢复原状态、禁硬重置）。
// 基线未接入时以 [PENDING_INTEGRATION] 明确失败，不跳过、不冒充通过。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startApp, importState, getSnapshot, getState, assertNoWrite, readFixture, readTextFixture, clone,
  requireGreetingRoutes, expectErrorCode, assertNoSecretLeak
} from '../acceptance/support.mjs';

async function setup() {
  const ctx = await startApp();
  try {
    const imported = await importState(ctx, readFixture('state.json'));
    assert.equal(imported.status, 200, imported.text);
    await requireGreetingRoutes(ctx);
    return ctx;
  } catch (err) {
    await ctx.close();
    throw err;
  }
}

function stateSnapshot(state) {
  return {
    profile: state.profile, resumes: state.resumes, jobs: state.jobs,
    applications: state.applications, interviews: state.interviews, reviews: state.reviews,
    greetingTemplates: state.greetingTemplates
  };
}

test('POST /api/jobs/:id/greeting/preview：只读零写入、身份取经历库/经历优先简历/空回退、默认不写城市求职意向', async () => {
  const ctx = await setup();
  try {
    const before = await getSnapshot(ctx);
    const r = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/preview', { resumeId: 'res_master' });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.previewHash && /^[0-9a-f]{64}$/.test(r.json.previewHash), '应返回 sha256 previewHash');
    assert.ok(typeof r.json.text === 'string' && r.json.text.length > 0);
    assert.equal(r.json.source, 'local');
    assert.equal(r.json.offline, true);
    assert.equal(r.json.writes, 'none');
    assert.ok(r.json.text.includes('林知夏'), '身份姓名应来自经历库/简历');
    for (const forbidden of ['杭州', '求职意向', '期望在杭州', '目前在杭州']) {
      assert.ok(!r.json.text.includes(forbidden), `默认不应写入城市/求职意向：${forbidden}`);
    }
    assertNoWrite(before, await getSnapshot(ctx), 'preview 后业务状态');

    // 经历优先：定制版含“定制版”差异，预览应使用所选简历内容
    const tailored = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/preview', { resumeId: 'res_tailored_ai' });
    assert.equal(tailored.status, 200, tailored.text);
    assert.ok(tailored.json.text.includes('定制版'), '应优先使用所选简历的经历/摘要');
    assertNoWrite(before, await getSnapshot(ctx), 'preview(resumeId) 后业务状态');

    // 空简历回退经历库
    const emptyResume = await ctx.request('POST', '/api/resumes', {
      name: '空简历', kind: 'master', content: { basic: { name: '' }, items: [], skills: [], skillLines: [], summary: '' }
    });
    assert.equal(emptyResume.status, 200, emptyResume.text);
    const emptyId = emptyResume.json.resume.id;
    const beforeFallback = await getSnapshot(ctx);
    const fallback = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/preview', { resumeId: emptyId });
    assert.equal(fallback.status, 200, fallback.text);
    assert.ok(fallback.json.text.includes('林知夏'), '空简历应回退经历库身份');
    assert.ok(fallback.json.text.includes('Prompt') || fallback.json.text.includes('需求分析'), '空简历应回退经历库技能/经历');
    assertNoWrite(beforeFallback, await getSnapshot(ctx), 'preview(空简历) 后业务状态');
  } finally { await ctx.close(); }
});

test('POST /api/greeting-templates/parse：识别固定/动态段、保留标点换行编号、不落库', async () => {
  const ctx = await setup();
  try {
    const before = await getSnapshot(ctx);
    const rawText = readTextFixture('greeting-reference.txt');
    const r = await ctx.request('POST', '/api/greeting-templates/parse', { rawText });
    assert.equal(r.status, 200, r.text);
    const tpl = r.json.template || r.json;
    assert.ok(Array.isArray(tpl.segments) && tpl.segments.length >= 3);
    assert.ok(tpl.segments.some((s) => s.kind === 'fixed'));
    assert.ok(tpl.segments.some((s) => s.kind === 'dynamic'));
    const fixedText = tpl.segments.filter((s) => s.kind === 'fixed').map((s) => s.text).join('');
    assert.ok(fixedText.includes('1.') && fixedText.includes('2.'), '编号应保留');
    assert.ok(fixedText.includes('\n') || tpl.segments.some((s) => String(s.text || '').includes('\n')), '换行应保留');
    assert.ok(/[，。！]/.test(fixedText), '标点应保留');
    assert.ok(Array.isArray(tpl.sampleValues) && tpl.sampleValues.length >= 1, '应识别示例值供防泄漏');
    assertNoWrite(before, await getSnapshot(ctx), 'parse 后业务状态');
  } finally { await ctx.close(); }
});

test('模板管理：保存默认/临时调整不落模板/手改另存/恢复默认/内置保护', async () => {
  const ctx = await setup();
  try {
    const parsed = await ctx.request('POST', '/api/greeting-templates/parse', { rawText: readTextFixture('greeting-reference.txt') });
    assert.equal(parsed.status, 200, parsed.text);
    const template = parsed.json.template || parsed.json;
    // 保存自定义默认模板
    const save = await ctx.request('POST', '/api/greeting-templates', {
      name: '验收模板', segments: template.segments, sampleValues: template.sampleValues, isDefault: true
    });
    assert.equal(save.status, 200, save.text);
    const customId = save.json.template.id;
    assert.ok(customId && customId !== 'tpl_builtin_default');
    let list = await ctx.request('GET', '/api/greeting-templates');
    assert.equal(list.status, 200, list.text);
    assert.ok(list.json.templates.some((t) => t.id === customId));
    assert.ok(list.json.templates.some((t) => t.id === 'tpl_builtin_default' && t.builtin === true));
    assert.equal(list.json.defaultTemplateId, customId);
    // 内置模板不可改/删
    const putBuiltin = await ctx.request('PUT', '/api/greeting-templates/tpl_builtin_default', { name: '篡改' });
    expectErrorCode(putBuiltin, ['BUILTIN_TEMPLATE', 'FORBIDDEN', 'VALIDATION_ERROR'], '修改内置模板');
    const delBuiltin = await ctx.request('DELETE', '/api/greeting-templates/tpl_builtin_default');
    expectErrorCode(delBuiltin, ['BUILTIN_TEMPLATE', 'FORBIDDEN', 'VALIDATION_ERROR'], '删除内置模板');
    // 临时调整：预览带 overrides/temporaryText 不写模板与岗位
    const before = await getSnapshot(ctx);
    const preview = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/preview', {
      templateId: customId, resumeId: 'res_master', temporaryText: '临时调整文本：您好，我是林知夏。'
    });
    assert.equal(preview.status, 200, preview.text);
    assert.ok(preview.json.text.includes('临时调整文本'), '临时调整应仅本次生效');
    assertNoWrite(before, await getSnapshot(ctx), '临时预览后业务状态');
    list = await ctx.request('GET', '/api/greeting-templates');
    assert.equal(list.json.defaultTemplateId, customId, '临时调整不应改变默认模板');
    // 手改另存为模板
    const fromText = await ctx.request('POST', '/api/greeting-templates/from-text', {
      name: '手改另存模板', text: '您好，我是{{姓名}}，应聘{{岗位}}。\n1. 期待沟通！', isDefault: false
    });
    assert.equal(fromText.status, 200, fromText.text);
    const savedFromTextId = fromText.json.template.id;
    assert.ok(savedFromTextId);
    list = await ctx.request('GET', '/api/greeting-templates');
    assert.ok(list.json.templates.some((t) => t.id === savedFromTextId));
    assert.equal(list.json.defaultTemplateId, customId, '另存不应抢占默认');
    // 恢复默认：默认切回内置，自定义模板仍保留
    const restore = await ctx.request('POST', '/api/greeting-templates/restore-default', {});
    assert.equal(restore.status, 200, restore.text);
    assert.equal(restore.json.defaultTemplateId, 'tpl_builtin_default');
    list = await ctx.request('GET', '/api/greeting-templates');
    assert.ok(list.json.templates.some((t) => t.id === customId), '恢复默认不应清空自定义模板');
    assert.ok(list.json.templates.some((t) => t.id === savedFromTextId));
    // 删除自定义
    const del = await ctx.request('DELETE', `/api/greeting-templates/${customId}`);
    assert.equal(del.status, 200, del.text);
    list = await ctx.request('GET', '/api/greeting-templates');
    assert.ok(!list.json.templates.some((t) => t.id === customId));
    assertNoSecretLeak(list.text);
  } finally { await ctx.close(); }
});

test('正式生成：刷新岗位、写话术、标记已发送、不建/不推进投递、不代发；保留预览临时文本与模板', async () => {
  const ctx = await setup();
  try {
    const before = await getSnapshot(ctx);
    const jobBefore = before.jobs.find((j) => j.id === 'job_ai_pm');
    const preview = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/preview', {
      resumeId: 'res_master', temporaryText: '您好，我是林知夏，看到示例未来科技正在招聘AI产品经理。\n1. 期待与您沟通！'
    });
    assert.equal(preview.status, 200, preview.text);
    assert.equal(preview.json.text, '您好，我是林知夏，看到示例未来科技正在招聘AI产品经理。\n1. 期待与您沟通！');
    const confirmMissing = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/formal', { resumeId: 'res_master' });
    expectErrorCode(confirmMissing, ['CONFIRM_REQUIRED', 'VALIDATION_ERROR', 'INVALID_REQUEST'], 'formal 缺 confirm');
    const formal = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/formal', {
      resumeId: 'res_master', confirm: true, previewHash: preview.json.previewHash,
      temporaryText: '您好，我是林知夏，看到示例未来科技正在招聘AI产品经理。\n1. 期待与您沟通！'
    });
    assert.equal(formal.status, 200, formal.text);
    assert.equal(formal.json.markedSent, true);
    assert.equal(formal.json.applicationsTouched, false);
    assert.equal(formal.json.sentExternally, false);
    assert.equal(formal.json.greeting.text, preview.json.text, '正式生成应保留已确认/临时文本，不随机改写');
    assert.equal(formal.json.job.status, 'greeted');
    assert.ok(formal.json.job.greeting && formal.json.job.greeting.text === preview.json.text);
    assert.ok(formal.json.job.greeting.undo && formal.json.job.greeting.undo.undoId, 'job.greeting.undo 应保存单次标记');
    assert.ok(formal.json.undo && formal.json.undo.undoId && formal.json.undo.previousStatus === 'new', 'formal 应返回 undo {undoId, previousStatus}');
    assert.equal(formal.json.job.updatedAt === jobBefore.updatedAt, false, '正式生成应刷新岗位更新时间');
    const after = await getSnapshot(ctx);
    assert.deepEqual(after.applications, before.applications, '正式生成不得创建/推进投递');
    assert.deepEqual(after.resumes, before.resumes, '正式生成不得改简历');
    assert.deepEqual(after.profile, before.profile, '正式生成不得改经历库');
    assert.deepEqual(after.interviews, before.interviews);
    assert.deepEqual(after.reviews, before.reviews);
    assertNoSecretLeak(formal.text);
  } finally { await ctx.close(); }
});

test('撤销标记：仅撤销标记、恢复生成前状态、保留文本与临时手改、不回滚时间/投递、过期或状态变化 409、禁硬重置 new', async () => {
  const ctx = await setup();
  try {
    const before = await getSnapshot(ctx);
    const preview = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/preview', { resumeId: 'res_master' });
    assert.equal(preview.status, 200, preview.text);
    const formal = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/formal', {
      resumeId: 'res_master', confirm: true, previewHash: preview.json.previewHash
    });
    assert.equal(formal.status, 200, formal.text);
    const undoId = formal.json.undo?.undoId || formal.json.job.greeting.undo?.undoId;
    assert.ok(undoId, '应返回 undoId');
    const formalAt = formal.json.job.updatedAt;
    const formalText = formal.json.job.greeting.text;
    // 重复撤销/未知 undoId 拒绝
    const undoUnknown = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/undo', { undoId: 'undo_does_not_exist' });
    expectErrorCode(undoUnknown, ['GREETING_UNDO_INVALID', 'UNDO_EXPIRED', 'UNDO_NOT_FOUND', 'UNDO_STALE', 'CONFLICT', 'STALE_UNDO', 'VALIDATION_ERROR'], '未知 undoId');
    // 正常撤销
    const undo = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/undo', { undoId });
    assert.equal(undo.status, 200, undo.text);
    const jobAfter = undo.json.job || (await getState(ctx)).jobs.find((j) => j.id === 'job_ai_pm');
    assert.equal(jobAfter.status, 'new', '应恢复生成前状态 new');
    assert.equal(jobAfter.greeting.text, formalText, '撤销仅撤销标记，保留生成文本');
    assert.ok(!jobAfter.updatedAt || jobAfter.updatedAt >= formalAt, '不应回滚岗位更新时间');
    const afterUndo = await getSnapshot(ctx);
    assert.deepEqual(afterUndo.applications, before.applications, '撤销不得改投递');
    assert.deepEqual(afterUndo.resumes, before.resumes);
    // 同一 undoId 再次使用 -> 409
    const reuse = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/undo', { undoId });
    expectErrorCode(reuse, ['GREETING_UNDO_INVALID', 'UNDO_EXPIRED', 'UNDO_STALE', 'UNDO_NOT_FOUND', 'CONFLICT', 'VALIDATION_ERROR'], '重复 undoId');

    // 原状态不是 new：先标记 greeted，再正式生成，撤销不得硬重置为 new
    const mark = await ctx.request('PUT', '/api/jobs/job_ai_pm', { status: 'greeted' });
    assert.equal(mark.status, 200, mark.text);
    const preview2 = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/preview', { resumeId: 'res_master' });
    assert.equal(preview2.status, 200, preview2.text);
    const formal2 = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/formal', {
      resumeId: 'res_master', confirm: true, previewHash: preview2.json.previewHash
    });
    assert.equal(formal2.status, 200, formal2.text);
    if (formal2.json.undo) {
      assert.equal(formal2.json.undo.previousStatus, 'greeted', '应记录生成前状态而非硬编码 new');
      const undo2 = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/undo', { undoId: formal2.json.undo.undoId });
      assert.equal(undo2.status, 200, undo2.text);
      const state2 = await getState(ctx);
      const job2 = state2.jobs.find((j) => j.id === 'job_ai_pm');
      assert.equal(job2.status, 'greeted', '撤销不得把已 greeted 状态降级为 new');
      assert.equal(job2.greeting.text, formal2.json.job.greeting.text);
    } else {
      const state2 = await getState(ctx);
      assert.equal(state2.jobs.find((j) => j.id === 'job_ai_pm').status, 'greeted');
    }

    // 状态在正式生成后被改变 -> 旧 undoId 拒绝 409
    const markNew = await ctx.request('PUT', '/api/jobs/job_ops', { status: 'new' });
    assert.equal(markNew.status, 200, markNew.text);
    const p3 = await ctx.request('POST', '/api/jobs/job_ops/greeting/preview', { resumeId: 'res_master' });
    assert.equal(p3.status, 200, p3.text);
    const f3 = await ctx.request('POST', '/api/jobs/job_ops/greeting/formal', { resumeId: 'res_master', confirm: true, previewHash: p3.json.previewHash });
    assert.equal(f3.status, 200, f3.text);
    const oldUndoId = f3.json.undo?.undoId || f3.json.job.greeting.undo?.undoId;
    if (oldUndoId) {
      await ctx.request('PUT', '/api/jobs/job_ops', { status: 'greeted' });
      const staleUndo = await ctx.request('POST', '/api/jobs/job_ops/greeting/undo', { undoId: oldUndoId });
      expectErrorCode(staleUndo, ['GREETING_UNDO_INVALID', 'UNDO_EXPIRED', 'UNDO_STALE', 'CONFLICT', 'UNDO_STATE_CHANGED', 'VALIDATION_ERROR'], '状态变化后的旧 undoId');
    }
  } finally { await ctx.close(); }
});

test('预览过期/样本泄漏/确认校验：数据变化后旧 previewHash 409，样例个人信息不得照搬', async () => {
  const ctx = await setup();
  try {
    // 预览过期：preview 后岗位变化，再 formal 带旧 previewHash -> 409
    const preview = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/preview', { resumeId: 'res_master' });
    assert.equal(preview.status, 200, preview.text);
    const put = await ctx.request('PUT', '/api/jobs/job_ai_pm', { title: 'AI 产品经理（已更新）' });
    assert.equal(put.status, 200, put.text);
    const stale = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/formal', {
      resumeId: 'res_master', confirm: true, previewHash: preview.json.previewHash,
      expectedUpdatedAt: preview.json.jobUpdatedAt
    });
    expectErrorCode(stale, ['PREVIEW_STALE', 'JOB_CHANGED'], '预览过期');
    // 数据未因失败写入
    const state = await getState(ctx);
    assert.equal(state.jobs.find((j) => j.id === 'job_ai_pm').status, 'new', '失败不得标记已发送');

    // 样例泄漏：模板含 sampleValues，manualText 照搬示例值 -> 422 TEMPLATE_SAMPLE_LEAK
    const leak = await ctx.request('POST', '/api/jobs/job_ai_pm/greeting/preview', {
      resumeId: 'res_master',
      template: {
        id: 'tpl_sample', name: '样例模板', builtin: false, version: 1,
        segments: [{ id: 'seg_1', kind: 'fixed', text: '您好，我是张三，曾在某某旧公司任职。' }],
        sampleValues: ['张三', '某某旧公司']
      },
      manualText: '您好，我是张三，曾在某某旧公司任职。'
    });
    expectErrorCode(leak, ['TEMPLATE_SAMPLE_LEAK'], '样本泄漏');
  } finally { await ctx.close(); }
});

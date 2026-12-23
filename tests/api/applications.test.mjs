import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';

const SAMPLE_JD = [
  '岗位：前端开发工程师',
  '公司：星河科技有限公司',
  '岗位职责：',
  '1. 负责 React 前端页面开发',
  '任职要求：',
  '1. 熟悉 JavaScript、TypeScript 与 React',
  '2. 了解 Node.js、SQL 优先'
].join('\n');

const DATA_JD = [
  '岗位：数据分析师',
  '公司：云帆数据',
  '岗位职责：负责数据分析报表',
  '任职要求：熟悉 SQL 与 Excel、数据分析'
].join('\n');

const PROFILE = {
  basic: {
    name: '小林',
    title: '前端开发工程师',
    email: 'lin@example.com',
    phone: '13800000000',
    location: '杭州',
    summary: '专注前端开发'
  },
  skills: ['React', 'TypeScript', 'Node.js'],
  items: []
};

const RESUME1_CONTENT = {
  basic: {
    name: '小林',
    title: '前端开发工程师',
    email: 'lin@example.com',
    phone: '13800000000',
    location: '杭州',
    summary: '原始摘要，未被修改。'
  },
  skills: ['React', 'TypeScript', 'Node.js'],
  items: [
    {
      id: 'item_1',
      type: 'experience',
      title: '前端开发实习生',
      org: '星河示例公司',
      role: '前端开发实习生',
      start: '2025-01',
      end: '2025-06',
      bullets: ['使用 React 开发后台管理页面'],
      tags: ['React']
    }
  ]
};

const RESUME2_CONTENT = {
  basic: {
    name: '小林',
    title: '前端开发工程师',
    email: 'lin@example.com',
    phone: '13800000000',
    location: '杭州',
    summary: '备选简历摘要。'
  },
  skills: ['Vue'],
  items: [
    {
      id: 'item_2',
      type: 'project',
      title: '校园二手平台',
      org: '示例学院',
      role: '前端负责人',
      start: '2024-09',
      end: '2024-12',
      bullets: ['使用 Vue 完成页面搭建'],
      tags: ['Vue']
    }
  ]
};

async function startApp() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-apps-'));
  const app = await createApp({ dataDir, env: { JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: '' } });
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
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }
  async function close() {
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
  return { app, request, close };
}

function funnelByStage(analytics) {
  return Object.fromEntries(analytics.funnel.map((item) => [item.stage, item]));
}

test('投递全流程：创建校验、阶段幂等、简历快照锁定、面试自动推进、撤销再记录、漏斗、删除', async () => {
  const { request, close } = await startApp();
  try {
    assert.equal((await request('PUT', '/api/profile', { profile: PROFILE })).status, 200);

    const resume1Res = await request('POST', '/api/resumes', {
      name: '主简历',
      kind: 'master',
      content: RESUME1_CONTENT
    });
    assert.equal(resume1Res.status, 200);
    const resume1 = resume1Res.data.resume;
    const resume2Res = await request('POST', '/api/resumes', {
      name: '备选简历',
      kind: 'master',
      content: RESUME2_CONTENT
    });
    assert.equal(resume2Res.status, 200);
    const resume2 = resume2Res.data.resume;

    const job1Res = await request('POST', '/api/jobs', {
      jdText: SAMPLE_JD,
      title: '前端开发工程师',
      company: '星河科技有限公司'
    });
    assert.equal(job1Res.status, 200);
    const job1 = job1Res.data.job;
    const job2Res = await request('POST', '/api/jobs', { jdText: DATA_JD });
    assert.equal(job2Res.status, 200);
    const job2 = job2Res.data.job;
    assert.equal(job2.title, '数据分析师');

    // 创建校验
    const unknownJob = await request('POST', '/api/applications', { jobId: 'job_missing' });
    assert.equal(unknownJob.status, 404);
    assert.equal(unknownJob.data.error.code, 'JOB_NOT_FOUND');
    const noJobId = await request('POST', '/api/applications', {});
    assert.equal(noJobId.status, 400);
    const badStageCreate = await request('POST', '/api/applications', { jobId: job1.id, stage: 'bogus' });
    assert.equal(badStageCreate.status, 400);
    assert.equal(badStageCreate.data.error.code, 'INVALID_STAGE');
    const resumeSentNoResume = await request('POST', '/api/applications', {
      jobId: job1.id,
      stage: 'resume_sent'
    });
    assert.equal(resumeSentNoResume.status, 400);
    assert.equal(resumeSentNoResume.data.error.code, 'RESUME_REQUIRED');
    const unknownResume = await request('POST', '/api/applications', {
      jobId: job1.id,
      resumeId: 'res_missing'
    });
    assert.equal(unknownResume.status, 404);
    assert.equal(unknownResume.data.error.code, 'RESUME_NOT_FOUND');

    // 创建投递（默认 todo）
    const created = await request('POST', '/api/applications', { jobId: job1.id });
    assert.equal(created.status, 200);
    const app1 = created.data.application;
    assert.match(app1.id, /^app_/);
    assert.equal(app1.jobId, job1.id);
    assert.equal(app1.stage, 'todo');
    assert.equal(app1.resumeId, null);
    assert.equal(app1.resumeSnapshot, null);
    assert.equal(app1.notes, '');
    assert.deepEqual(app1.interviews, []);
    assert.equal(app1.events.length, 1);
    const createdEvent = app1.events[0];
    assert.equal(createdEvent.type, 'created');
    assert.equal(createdEvent.to, 'todo');
    assert.match(createdEvent.id, /^evt_/);
    assert.ok(!Number.isNaN(Date.parse(createdEvent.at)));
    assert.ok(!Number.isNaN(Date.parse(app1.createdAt)));
    assert.equal(app1.createdAt, app1.updatedAt);

    // 同岗位唯一
    const duplicate = await request('POST', '/api/applications', { jobId: job1.id });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.data.error.code, 'APPLICATION_EXISTS');

    // 阶段错误码
    const badStage = await request('POST', `/api/applications/${app1.id}/stage`, { stage: 'unknown' });
    assert.equal(badStage.status, 400);
    assert.equal(badStage.data.error.code, 'INVALID_STAGE');
    const missingApp = await request('POST', '/api/applications/app_missing/stage', { stage: 'contacted' });
    assert.equal(missingApp.status, 404);
    assert.equal(missingApp.data.error.code, 'APPLICATION_NOT_FOUND');

    // 未绑定简历不能进入 resume_sent
    const noResumeStage = await request('POST', `/api/applications/${app1.id}/stage`, { stage: 'resume_sent' });
    assert.equal(noResumeStage.status, 400);
    assert.equal(noResumeStage.data.error.code, 'RESUME_REQUIRED');
    let appsNow = (await request('GET', '/api/applications')).data.applications;
    assert.equal(appsNow.find((item) => item.id === app1.id).stage, 'todo');
    assert.equal(appsNow.find((item) => item.id === app1.id).events.length, 1);

    // todo -> contacted
    const contacted = await request('POST', `/api/applications/${app1.id}/stage`, {
      stage: 'contacted',
      note: '已发送打招呼'
    });
    assert.equal(contacted.status, 200);
    const aContacted = contacted.data.application;
    assert.equal(aContacted.stage, 'contacted');
    assert.equal(aContacted.events.length, 2);
    const stageEvent = aContacted.events[1];
    assert.equal(stageEvent.type, 'stage');
    assert.equal(stageEvent.from, 'todo');
    assert.equal(stageEvent.to, 'contacted');
    assert.equal(stageEvent.note, '已发送打招呼');
    assert.match(stageEvent.id, /^evt_/);
    assert.ok(!Number.isNaN(Date.parse(stageEvent.at)));

    // 同阶段幂等：不新增事件、不改 updatedAt
    const contactedAgain = await request('POST', `/api/applications/${app1.id}/stage`, {
      stage: 'contacted',
      note: '重复提交'
    });
    assert.equal(contactedAgain.status, 200);
    assert.equal(contactedAgain.data.application.events.length, 2);
    assert.equal(contactedAgain.data.application.updatedAt, aContacted.updatedAt);
    assert.equal(contactedAgain.data.application.events[1].note, '已发送打招呼');

    // contacted -> resume_sent 绑定简历并锁定快照
    const sent = await request('POST', `/api/applications/${app1.id}/stage`, {
      stage: 'resume_sent',
      resumeId: resume1.id
    });
    assert.equal(sent.status, 200);
    const aSent = sent.data.application;
    assert.equal(aSent.stage, 'resume_sent');
    assert.equal(aSent.resumeId, resume1.id);
    assert.equal(aSent.resumeSnapshot.resumeId, resume1.id);
    assert.equal(aSent.resumeSnapshot.name, '主简历');
    assert.ok(!Number.isNaN(Date.parse(aSent.resumeSnapshot.lockedAt)));
    assert.deepEqual(aSent.resumeSnapshot.content, resume1.content);
    assert.equal(aSent.events.length, 3);
    assert.equal(aSent.events[2].from, 'contacted');
    assert.equal(aSent.events[2].to, 'resume_sent');

    // 修改原简历内容后，快照保持不变
    const editedResume = await request('PUT', `/api/resumes/${resume1.id}`, {
      name: '主简历（已修改）',
      content: {
        ...RESUME1_CONTENT,
        basic: { ...RESUME1_CONTENT.basic, name: '修改后姓名', summary: '修改后的摘要' },
        skills: ['Vue', 'CSS'],
        items: []
      }
    });
    assert.equal(editedResume.status, 200);
    appsNow = (await request('GET', '/api/applications')).data.applications;
    const aAfterEdit = appsNow.find((item) => item.id === app1.id);
    assert.deepEqual(aAfterEdit.resumeSnapshot.content, resume1.content);
    assert.equal(aAfterEdit.resumeSnapshot.content.basic.name, '小林');
    assert.equal(aAfterEdit.resumeSnapshot.content.basic.summary, '原始摘要，未被修改。');
    assert.deepEqual(aAfterEdit.resumeSnapshot.content.skills, ['React', 'TypeScript', 'Node.js']);
    assert.equal(aAfterEdit.resumeSnapshot.content.items.length, 1);
    assert.equal(aAfterEdit.resumeSnapshot.name, '主简历');

    // 打招呼优先使用投递快照简历（而非修改后的简历或经历库）
    const greetingRes = await request('POST', `/api/jobs/${job1.id}/greeting`, {});
    assert.equal(greetingRes.status, 200);
    assert.ok(greetingRes.data.greeting.text.includes('小林'));
    assert.ok(greetingRes.data.greeting.text.includes('React'));
    assert.ok(!greetingRes.data.greeting.text.includes('修改后姓名'));
    assert.ok(!greetingRes.data.greeting.text.includes('Vue'));

    // 添加面试：todo/contacted/resume_sent 自动推进到 interviewing
    const interview1 = await request('POST', `/api/applications/${app1.id}/interviews`, {
      round: '一面',
      at: '2026-01-10T10:00:00.000Z',
      note: '线上视频'
    });
    assert.equal(interview1.status, 200);
    const aInterview = interview1.data.application;
    assert.equal(aInterview.stage, 'interviewing');
    assert.equal(aInterview.interviews.length, 1);
    assert.match(aInterview.interviews[0].id, /^itv_/);
    assert.equal(aInterview.interviews[0].round, '一面');
    assert.equal(aInterview.interviews[0].at, '2026-01-10T10:00:00.000Z');
    assert.equal(aInterview.interviews[0].note, '线上视频');
    assert.equal(aInterview.events.length, 5);
    const autoStageEvent = aInterview.events[3];
    assert.equal(autoStageEvent.type, 'stage');
    assert.equal(autoStageEvent.from, 'resume_sent');
    assert.equal(autoStageEvent.to, 'interviewing');
    const interviewEvent = aInterview.events[4];
    assert.equal(interviewEvent.type, 'interview');
    assert.match(interviewEvent.id, /^evt_/);

    // 已在 interviewing：再加轮次不再产生 stage 事件
    const interview2 = await request('POST', `/api/applications/${app1.id}/interviews`, {
      round: '二面',
      at: '2026-01-15T14:00:00.000Z'
    });
    assert.equal(interview2.status, 200);
    const aInterview2 = interview2.data.application;
    assert.equal(aInterview2.stage, 'interviewing');
    assert.equal(aInterview2.interviews.length, 2);
    assert.equal(aInterview2.events.length, 6);
    assert.equal(aInterview2.events[5].type, 'interview');

    // 面试参数错误
    const noRound = await request('POST', `/api/applications/${app1.id}/interviews`, { at: '2026-01-15' });
    assert.equal(noRound.status, 400);
    assert.equal(noRound.data.error.code, 'ROUND_REQUIRED');
    const noAt = await request('POST', `/api/applications/${app1.id}/interviews`, { round: '三面' });
    assert.equal(noAt.status, 400);
    assert.equal(noAt.data.error.code, 'AT_REQUIRED');
    const badAt = await request('POST', `/api/applications/${app1.id}/interviews`, { round: '三面', at: 123 });
    assert.equal(badAt.status, 400);
    assert.equal(badAt.data.error.code, 'AT_REQUIRED');

    // 回退到 contacted 再重新记录：仍保留曾到达 interviewing 的 ever 计数
    const rollback = await request('POST', `/api/applications/${app1.id}/stage`, { stage: 'contacted' });
    assert.equal(rollback.status, 200);
    assert.equal(rollback.data.application.stage, 'contacted');
    assert.equal(rollback.data.application.events.length, 7);
    const interview3 = await request('POST', `/api/applications/${app1.id}/interviews`, {
      round: 'HR 面',
      at: '2026-01-20 10:00'
    });
    assert.equal(interview3.status, 200);
    const aInterview3 = interview3.data.application;
    assert.equal(aInterview3.stage, 'interviewing');
    assert.equal(aInterview3.interviews.length, 3);
    assert.equal(aInterview3.events.length, 9);
    assert.equal(aInterview3.events[7].type, 'stage');
    assert.equal(aInterview3.events[7].from, 'contacted');
    assert.equal(aInterview3.events[7].to, 'interviewing');
    assert.equal(aInterview3.events[8].type, 'interview');

    // 修改备注
    const notesUpdated = await request('PUT', `/api/applications/${app1.id}`, { notes: '面试跟进中' });
    assert.equal(notesUpdated.status, 200);
    assert.equal(notesUpdated.data.application.notes, '面试跟进中');
    const badNotes = await request('PUT', `/api/applications/${app1.id}`, { notes: 123 });
    assert.equal(badNotes.status, 400);

    // 漏斗检查（单条投递处于 interviewing）
    let analytics = (await request('GET', '/api/analytics')).data;
    let byStage = funnelByStage(analytics);
    assert.deepEqual([byStage.todo.ever, byStage.contacted.ever, byStage.resume_sent.ever, byStage.interviewing.ever, byStage.offer.ever, byStage.rejected.ever], [1, 1, 1, 1, 0, 0]);
    assert.deepEqual([byStage.todo.current, byStage.contacted.current, byStage.resume_sent.current, byStage.interviewing.current, byStage.offer.current, byStage.rejected.current], [0, 0, 0, 1, 0, 0]);

    // rejected
    const rejected = await request('POST', `/api/applications/${app1.id}/stage`, {
      stage: 'rejected',
      note: '岗位关闭'
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.data.application.stage, 'rejected');
    analytics = (await request('GET', '/api/analytics')).data;
    byStage = funnelByStage(analytics);
    assert.equal(byStage.rejected.ever, 1);
    assert.equal(byStage.rejected.current, 1);
    assert.equal(byStage.interviewing.ever, 1);
    assert.equal(byStage.interviewing.current, 0);

    // rejected 后允许重新推进，ever 不重复累计
    const offer = await request('POST', `/api/applications/${app1.id}/stage`, { stage: 'offer' });
    assert.equal(offer.status, 200);
    const aOffer = offer.data.application;
    assert.equal(aOffer.stage, 'offer');
    assert.equal(aOffer.events[aOffer.events.length - 1].type, 'stage');
    assert.equal(aOffer.events[aOffer.events.length - 1].from, 'rejected');
    assert.equal(aOffer.events[aOffer.events.length - 1].to, 'offer');
    analytics = (await request('GET', '/api/analytics')).data;
    byStage = funnelByStage(analytics);
    assert.deepEqual([byStage.todo.ever, byStage.contacted.ever, byStage.resume_sent.ever, byStage.interviewing.ever, byStage.offer.ever, byStage.rejected.ever], [1, 1, 1, 1, 1, 0]);
    assert.deepEqual([byStage.todo.current, byStage.contacted.current, byStage.resume_sent.current, byStage.interviewing.current, byStage.offer.current, byStage.rejected.current], [0, 0, 0, 0, 1, 0]);

    // offer 同阶段幂等
    const offerAgain = await request('POST', `/api/applications/${app1.id}/stage`, { stage: 'offer' });
    assert.equal(offerAgain.status, 200);
    assert.equal(offerAgain.data.application.events.length, aOffer.events.length);
    assert.equal(offerAgain.data.application.updatedAt, aOffer.updatedAt);

    // 直接创建处于 resume_sent 的投递：需带简历并锁快照
    const direct = await request('POST', '/api/applications', {
      jobId: job2.id,
      stage: 'resume_sent',
      resumeId: resume2.id
    });
    assert.equal(direct.status, 200);
    const app2 = direct.data.application;
    assert.match(app2.id, /^app_/);
    assert.equal(app2.stage, 'resume_sent');
    assert.equal(app2.resumeId, resume2.id);
    assert.equal(app2.resumeSnapshot.resumeId, resume2.id);
    assert.equal(app2.resumeSnapshot.name, '备选简历');
    assert.deepEqual(app2.resumeSnapshot.content, resume2.content);
    assert.equal(app2.events.length, 1);
    assert.equal(app2.events[0].type, 'created');
    assert.equal(app2.events[0].to, 'resume_sent');

    // 删除
    const deleted = await request('DELETE', `/api/applications/${app2.id}`);
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.data, { ok: true });
    const listAfterDelete = (await request('GET', '/api/applications')).data.applications;
    assert.equal(listAfterDelete.length, 1);
    assert.ok(!listAfterDelete.some((item) => item.id === app2.id));
    const deleteAgain = await request('DELETE', `/api/applications/${app2.id}`);
    assert.equal(deleteAgain.status, 404);
    assert.equal(deleteAgain.data.error.code, 'APPLICATION_NOT_FOUND');
  } finally {
    await close();
  }
});

test('投递：同一岗位唯一 + 单独多条投递的漏斗 current/ever 统计', async () => {
  const { request, close } = await startApp();
  try {
    const jobRes = await request('POST', '/api/jobs', { jdText: SAMPLE_JD });
    assert.equal(jobRes.status, 200);
    const jobId = jobRes.data.job.id;
    const resumeRes = await request('POST', '/api/resumes', {
      name: '主简历',
      kind: 'master',
      content: RESUME1_CONTENT
    });
    const resumeId = resumeRes.data.resume.id;

    const app = (await request('POST', '/api/applications', { jobId })).data.application;
    assert.equal(app.stage, 'todo');
    // 处于 todo 的申请也计入 ever.todo
    let analytics = (await request('GET', '/api/analytics')).data;
    let byStage = funnelByStage(analytics);
    assert.equal(byStage.todo.ever, 1);
    assert.equal(byStage.todo.current, 1);
    assert.equal(byStage.contacted.ever, 0);
    assert.ok(analytics.weekly.limited);

    // 撤销/回退：先推进到 resume_sent 再回 contacted，ever.resume_sent 仍为 1
    await request('POST', `/api/applications/${app.id}/stage`, { stage: 'resume_sent', resumeId });
    await request('POST', `/api/applications/${app.id}/stage`, { stage: 'contacted' });
    analytics = (await request('GET', '/api/analytics')).data;
    byStage = funnelByStage(analytics);
    assert.equal(byStage.resume_sent.ever, 1);
    assert.equal(byStage.resume_sent.current, 0);
    assert.equal(byStage.contacted.current, 1);
    assert.equal(byStage.contacted.ever, 1);

    // 再次进入 resume_sent 且 resumeId 相同：保留原快照（不因简历过期而改变）
    const before = (await request('GET', '/api/applications')).data.applications.find((item) => item.id === app.id);
    const lockedAt = before.resumeSnapshot.lockedAt;
    await request('PUT', `/api/resumes/${resumeId}`, {
      content: { ...RESUME1_CONTENT, basic: { ...RESUME1_CONTENT.basic, summary: '第二次修改' } }
    });
    const reentered = await request('POST', `/api/applications/${app.id}/stage`, {
      stage: 'resume_sent',
      resumeId
    });
    assert.equal(reentered.status, 200);
    assert.equal(reentered.data.application.resumeSnapshot.lockedAt, lockedAt);
    assert.equal(reentered.data.application.resumeSnapshot.content.basic.summary, '原始摘要，未被修改。');
  } finally {
    await close();
  }
});

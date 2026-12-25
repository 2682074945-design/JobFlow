// W5 集成验收（demo 后端）：W2 web/lib/mock-backend.js 与 W3/W4 契约口径一致
// 覆盖：practice 快照不读投递快照、单题原题复练、attemptMode 只升不降、作答后锁定提示/示范、
// retry-summary 支持复练会话 id 且仅 independent 计入进步、反问持久化响应、analytics 练习分离、E 停止原因。
import test from 'node:test';
import assert from 'node:assert/strict';

const B_ANSWER =
  '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。具体技术细节我记不太清了，反正体验提升挺明显的。';
const C_ANSWER =
  '上份实习我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%；我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底；上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%，日咨询约 2000 次；代价是长尾问题命中率降了约 3 个百分点，所以保留人工入口。';
const E_ANSWER = '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。';
const GENERIC_1 = '我在上一段实习里负责需求梳理和跨部门沟通，推动版本按计划上线。';
const GENERIC_2 = '我之前主导过内容推荐产品的用户访谈与需求优先级排序，并整理成需求文档。';

const PROFILE = {
  basic: { name: '演示候选人', title: 'AI 产品经理', email: 'demo@example.com', phone: '13800000000', location: '杭州', summary: '演示用经历库' },
  skills: ['数据分析', '用户研究'],
  items: [{ id: 'item_profile', type: 'project', title: '个人经历库项目', org: '个人', role: '负责人', start: '2022-01', end: '2022-06', bullets: ['演示经历'], tags: [] }],
};
const RESUME_A = {
  basic: { ...PROFILE.basic, summary: '投递快照版本' },
  skills: ['数据分析'],
  items: [{ id: 'item_a', type: 'project', title: '投递版旧项目', org: '星河科技', role: '产品经理', start: '2021-01', end: '2022-01', bullets: ['旧版内容'], tags: [] }],
};
const RESUME_A_NEW = { ...RESUME_A, items: [{ ...RESUME_A.items[0], id: 'item_a_new', title: '新版项目内容' }] };
const RESUME_B = {
  basic: { ...PROFILE.basic, summary: '练习版简历' },
  skills: ['Prompt 工程'],
  items: [{ id: 'item_b', type: 'project', title: '另一版简历项目', org: '云帆产品', role: '产品经理', start: '2022-03', end: '2023-03', bullets: ['练习版内容'], tags: [] }],
};
const JD = '岗位职责：\n1. 负责 AI 产品需求分析与 PRD 撰写；\n2. 推动大模型能力落地并设计指标；\n任职要求：\n1. 熟悉 Prompt 工程、数据分析与用户研究。';

function makeStorage() {
  const mem = new Map();
  return {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
  };
}

test('W5 demo 集成：practice 快照隔离、单题原题复练、只升不降、作答锁定、retry-summary 与 analytics 练习分离', async () => {
  const { createMockBackend } = await import('../../web/lib/mock-backend.js');
  const backend = createMockBackend({ fetchDemoData: async () => null, storage: makeStorage() });
  await backend.api('GET', '/state');

  const prof = await backend.api('PUT', '/profile', { profile: PROFILE });
  assert.equal(prof.profile.basic.name, '演示候选人');
  const job = (await backend.api('POST', '/jobs', { title: 'AI 产品经理', company: '星河科技', jdText: JD })).job;
  const resumeA = (await backend.api('POST', '/resumes', { name: '投递版简历', kind: 'master', content: RESUME_A })).resume;
  const resumeB = (await backend.api('POST', '/resumes', { name: '练习版简历', kind: 'tailored', content: RESUME_B })).resume;
  const app = (await backend.api('POST', '/applications', { jobId: job.id, stage: 'todo', resumeId: resumeA.id })).application;
  const staged = await backend.api('POST', `/applications/${app.id}/stage`, { stage: 'resume_sent' });
  assert.equal(staged.application.resumeSnapshot.content.items[0].title, '投递版旧项目');
  await backend.api('PUT', `/resumes/${resumeA.id}`, { content: RESUME_A_NEW, note: '更新到最新版' });

  // 1) practice 未指定简历时不得读取投递快照（回退 profile）
  const pracProfile = (await backend.api('POST', '/interviews', { jobId: job.id, mode: 'practice', practice: { scope: 'full' }, durationMin: 15 })).interview;
  assert.equal(pracProfile.mode, 'practice');
  assert.equal(pracProfile.snapshotRef.source, 'profile');
  assert.equal(pracProfile.resumeSnapshot.content.items[0].title, '个人经历库项目');
  assert.equal(pracProfile.sourceApplicationId, null);

  // 2) practice + 显式 resumeId 选另一版，不读投递快照；不改投递
  const pracOther = (await backend.api('POST', '/interviews', { jobId: job.id, resumeId: resumeB.id, mode: 'practice', durationMin: 15 })).interview;
  assert.equal(pracOther.snapshotRef.source, 'resume');
  assert.equal(pracOther.resumeSnapshot.content.items[0].title, '另一版简历项目');
  const appsAfter = (await backend.api('GET', '/applications')).applications;
  assert.equal(appsAfter.find((a) => a.id === app.id).stage, 'resume_sent');
  assert.equal(appsAfter.find((a) => a.id === app.id).resumeSnapshot.content.items[0].title, '投递版旧项目');

  // 3) real 锁定投递快照
  const realItv = (await backend.api('POST', '/interviews', { jobId: job.id, resumeId: resumeA.id, durationMin: 15 })).interview;
  assert.equal(realItv.mode, 'real');
  assert.equal(realItv.snapshotRef.source, 'application');
  assert.equal(realItv.snapshotRef.applicationId, app.id);
  assert.equal(realItv.resumeSnapshot.content.items[0].title, '投递版旧项目');

  // 4) E 停止原因（demo）：invalid_answer → no_new_info → depth_limit → total_limit
  const eItv = (await backend.api('POST', '/interviews', { jobId: job.id, durationMin: 15 })).interview;
  let q = eItv.questions[0];
  const ans = async (text) => {
    const res = await backend.api('POST', `/interviews/${eItv.id}/answer`, { questionId: q.id, answer: text });
    q = res.nextQuestion;
    return res;
  };
  const a = await ans('你好');
  assert.equal(a.evaluation.status, 'invalid_answer');
  assert.equal(a.stopReason, 'invalid_answer');
  const b = await ans(B_ANSWER);
  assert.equal(b.evaluation.status, 'scored');
  assert.equal(b.stopReason, null);
  assert.equal(b.nextQuestion.isFollowUp, true);
  const noNew = await ans(E_ANSWER);
  assert.equal(noNew.stopReason, 'no_new_info');
  assert.equal(noNew.followUpDecision.shouldFollowUp, false);
  const g1 = await ans(GENERIC_1);
  assert.equal(g1.followUpDecision.shouldFollowUp, true);
  const f2 = q;
  assert.equal(f2.isFollowUp, true);
  const depthStop = await ans(C_ANSWER);
  assert.equal(depthStop.stopReason, 'depth_limit');
  const g2 = await ans(GENERIC_2);
  assert.equal(g2.followUpDecision.shouldFollowUp, true);
  const depthStop2 = await ans(C_ANSWER);
  assert.equal(depthStop2.stopReason, 'depth_limit');
  const totalStop = await ans(B_ANSWER);
  assert.equal(totalStop.stopReason, 'total_limit');

  // 5) 复练：单题原题对象、保留原回答/原评分、planned 仅原题
  const retrySrc = (await backend.api('POST', '/interviews', { jobId: job.id, durationMin: 15 })).interview;
  const rb = await backend.api('POST', `/interviews/${retrySrc.id}/answer`, { questionId: retrySrc.questions[0].id, answer: B_ANSWER });
  const origQ = rb.interview.questions[0];
  const retry = await backend.api('POST', `/interviews/${retrySrc.id}/retry`, { questionId: origQ.id, constraint: '如果研发资源减半' });
  const retryItv = retry.interview;
  assert.equal(retryItv.mode, 'practice');
  assert.equal(retryItv.retryOf, retrySrc.id);
  assert.equal(retryItv.questions[0].text, origQ.text);
  assert.equal(retryItv.questions[0].origin, 'retry');
  assert.equal(retryItv.questions[0].retryOfQuestionId, origQ.id);
  assert.equal(retryItv.planned.length, 1, '单题复练 planned 仅原题');
  assert.equal(retryItv.planned[0].text, origQ.text);
  assert.equal(retryItv.retryQuestion.answer, B_ANSWER);
  assert.equal(retryItv.retryQuestion.evaluation.score, 42);
  assert.equal(retryItv.constraint, '如果研发资源减半');
  assert.equal(retryItv.attemptMode, 'independent');
  assert.equal(retryItv.assisted, false);

  // 6) hint / example 只升不降；作答后锁定
  const hint1 = await backend.api('POST', `/interviews/${retryItv.id}/hint`, {});
  assert.equal(hint1.attemptMode, 'hinted');
  assert.equal(hint1.interview.hints.length, 1);
  const hint2 = await backend.api('POST', `/interviews/${retryItv.id}/hint`, {});
  assert.equal(hint2.attemptMode, 'hinted');
  assert.equal(hint2.interview.hints.length, 2);
  const example = await backend.api('POST', `/interviews/${retryItv.id}/example`, {});
  assert.equal(example.attemptMode, 'after_example');
  assert.ok(example.interview.example && example.interview.example.text);
  const hintAfterExample = await backend.api('POST', `/interviews/${retryItv.id}/hint`, {});
  assert.equal(hintAfterExample.attemptMode, 'after_example', 'after_example 不因再次获取提示而降低');
  const retryAnswer = await backend.api('POST', `/interviews/${retryItv.id}/answer`, { questionId: retryItv.questions[0].id, answer: C_ANSWER });
  assert.equal(retryAnswer.evaluation.status, 'scored');
  let locked = null;
  try {
    await backend.api('POST', `/interviews/${retryItv.id}/hint`, {});
  } catch (err) {
    locked = err;
  }
  assert.ok(locked, '作答后获取提示应被拒绝');
  assert.equal(locked.code, 'ATTEMPT_ALREADY_ANSWERED');
  let locked2 = null;
  try {
    await backend.api('POST', `/interviews/${retryItv.id}/example`, {});
  } catch (err) {
    locked2 = err;
  }
  assert.ok(locked2 && locked2.code === 'ATTEMPT_ALREADY_ANSWERED');

  // 7) 独立复练计入进步；提示/示范复练列入 excluded；retry-summary 支持复练会话 id
  const retryIndep = await backend.api('POST', `/interviews/${retrySrc.id}/retry`, { questionId: origQ.id });
  const indepAns = await backend.api('POST', `/interviews/${retryIndep.interview.id}/answer`, {
    questionId: retryIndep.interview.questions[0].id,
    answer: C_ANSWER,
  });
  assert.equal(indepAns.evaluation.status, 'scored');
  assert.ok(indepAns.evaluation.score > 42);
  const summaryByOriginal = await backend.api('GET', `/interviews/${retrySrc.id}/retry-summary?questionId=${origQ.id}`);
  assert.equal(summaryByOriginal.attempts.length, 2);
  assert.equal(summaryByOriginal.progress.independent.length, 1);
  assert.equal(summaryByOriginal.progress.excluded.length, 1);
  assert.ok(summaryByOriginal.progress.delta > 0, '仅独立作答参与进步 delta');
  assert.ok(summaryByOriginal.progress.label.includes('仅对比独立作答'));
  const summaryByRetry = await backend.api('GET', `/interviews/${retryIndep.interview.id}/retry-summary`);
  assert.equal(summaryByRetry.attempts.length, 2, 'retry-summary 传入复练会话 id 也应返回原题尝试');
  assert.equal(summaryByRetry.progress.independent.length, 1);
  assert.equal(summaryByRetry.questionId, origQ.id);

  // 8) 反问持久化响应包含 interview；再次读取不重复
  const rv = await backend.api('POST', `/interviews/${realItv.id}/reverse`, { question: '团队氛围和成长机会怎么样？' });
  assert.ok(rv.reverse && rv.reverse.id);
  assert.ok(rv.interview && Array.isArray(rv.interview.reverse.items) && rv.interview.reverse.items.length === 1);
  const rvDetail = await backend.api('GET', `/interviews/${realItv.id}`);
  assert.equal(rvDetail.interview.reverse.items.length, 1);
  const revSummary = await backend.api('GET', '/interviews/reverse-summary');
  assert.ok(revSummary.total >= 1);

  // 9) analytics：真实与练习分离统计
  const analyticsBefore = await backend.api('GET', '/analytics');
  const realBefore = analyticsBefore.interview.count;
  const practiceBefore = analyticsBefore.interview.practice || { count: 0, scoredCount: 0, avgScore: 0 };
  // 完成一场真实模拟（C 作答 → 82 分）
  const realFinish = (await backend.api('POST', '/interviews', { jobId: job.id, durationMin: 15 })).interview;
  const rfa = await backend.api('POST', `/interviews/${realFinish.id}/answer`, { questionId: realFinish.questions[0].id, answer: C_ANSWER });
  await backend.api('POST', `/interviews/${realFinish.id}/finish`, {});
  // 完成一场专项训练（C 作答 → 82 分）
  const pracFinish = (await backend.api('POST', '/interviews', { jobId: job.id, mode: 'practice', resumeId: resumeB.id, durationMin: 15 })).interview;
  const pfa = await backend.api('POST', `/interviews/${pracFinish.id}/answer`, { questionId: pracFinish.questions[0].id, answer: C_ANSWER });
  await backend.api('POST', `/interviews/${pracFinish.id}/finish`, {});
  assert.equal(rfa.evaluation.score, 82);
  assert.equal(pfa.evaluation.score, 82);
  const analyticsAfter = await backend.api('GET', '/analytics');
  assert.equal(analyticsAfter.interview.count, realBefore + 1, '真实模拟统计只计 real');
  assert.equal(analyticsAfter.interview.practice.count, practiceBefore.count + 1, '专项训练单独统计');
  assert.equal(analyticsAfter.interview.practice.scoredCount, practiceBefore.scoredCount + 1);
  assert.ok(analyticsAfter.interview.practice.avgScore > 0);
  assert.equal(analyticsAfter.sample.interviews, analyticsAfter.interview.count, 'sample.interviews 只计真实模拟');
});

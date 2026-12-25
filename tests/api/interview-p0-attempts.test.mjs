import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';

const V3_CONTENT = {
  basic: { name: '测试候选人', title: 'AI 产品经理', location: '上海', summary: 'V3 投递版摘要' },
  skills: ['用户研究', '数据分析'],
  items: [
    {
      id: 'item_v3',
      type: 'project',
      title: '投递版 V3 项目',
      org: '星河科技',
      role: '产品实习生',
      start: '2025-01',
      end: '2025-06',
      bullets: ['V3 独有内容：按高频问题分 5 类做意图识别']
    }
  ]
};

const V5_CONTENT = {
  basic: { name: '测试候选人', title: 'AI 产品经理', location: '上海', summary: 'V5 练习版摘要' },
  skills: ['用户研究', '数据分析', 'AI 产品'],
  items: [
    {
      id: 'item_v5',
      type: 'project',
      title: '练习版 V5 项目',
      org: '云帆产品',
      role: '产品实习生',
      start: '2025-06',
      end: '2025-12',
      bullets: ['V5 独有内容：保留人工转接兜底']
    }
  ]
};

const Q_LOW_TEXT =
  '请结合你做过的一个 AI 产品项目，讲清楚你发现了什么用户问题、怎么判断要不要用 AI、最后用什么指标验证效果。';
const Q_HIGH_TEXT = '如果研发资源减半，你会怎么调整这个方案？';
const Q_SUGGESTION_TEXT = '用 STAR 重述项目并补充量化结果（这是建议文本，不是原题）';

async function startApp() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-p0-attempts-'));
  const app = await createApp({ dataDir, env: { JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: '' } });
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(0, '127.0.0.1', resolve);
  });
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  async function api(method, apiPath, body) {
    const res = await fetch(`${base}${apiPath}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    let data = null;
    const text = await res.text();
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data };
  }
  async function close() {
    await new Promise((resolve) => app.server.close(() => resolve()));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
  return { app, api, base, close };
}

async function seedJobAndApplication(api, { title = 'AI 产品经理', company = '星河科技' } = {}) {
  const profileRes = await api('PUT', '/api/profile', {
    profile: {
      basic: { name: '测试候选人', title: 'AI 产品经理', location: '上海', summary: '测试用个人经历库' },
      skills: ['需求分析'],
      items: []
    }
  });
  assert.equal(profileRes.status, 200);
  const jobRes = await api('POST', '/api/jobs', {
    title,
    company,
    jdText: '负责 AI 效率产品规划与需求分析，要求熟悉用户研究、数据分析与 AI 产品评估。'
  });
  assert.equal(jobRes.status, 200);
  const job = jobRes.data.job;
  const resumeV3Res = await api('POST', '/api/resumes', {
    name: '投递版 V3',
    kind: 'master',
    content: V3_CONTENT
  });
  assert.equal(resumeV3Res.status, 200);
  const resumeV3 = resumeV3Res.data.resume;
  const resumeV5Res = await api('POST', '/api/resumes', {
    name: '练习版 V5',
    kind: 'tailored',
    content: V5_CONTENT
  });
  assert.equal(resumeV5Res.status, 200);
  const resumeV5 = resumeV5Res.data.resume;
  const appCreate = await api('POST', '/api/applications', {
    jobId: job.id,
    stage: 'todo',
    resumeId: resumeV3.id
  });
  assert.equal(appCreate.status, 200);
  const application = appCreate.data.application;
  const appStage = await api('POST', `/api/applications/${application.id}/stage`, { stage: 'resume_sent' });
  assert.equal(appStage.status, 200);
  assert.equal(appStage.data.application.resumeSnapshot.content.items[0].title, '投递版 V3 项目');
  return {
    job,
    application: appStage.data.application,
    resumeV3,
    resumeV5
  };
}

function snapshotOf(resume, lockedAt = '2026-12-20T10:00:00.000Z') {
  return {
    resumeId: resume.id,
    name: resume.name,
    content: JSON.parse(JSON.stringify(resume.content)),
    lockedAt
  };
}

function makeOriginalSession({
  id = 'itv_orig',
  jobId,
  resumeSnapshot,
  title = '模拟面试 · 星河科技 一面',
  questions,
  report = null,
  attempts = [],
  mode = undefined,
  status = 'completed'
} = {}) {
  const base = {
    id,
    jobId,
    resumeId: resumeSnapshot ? resumeSnapshot.resumeId || null : null,
    resumeSnapshot,
    snapshotRef: resumeSnapshot
      ? {
          source: 'application',
          applicationId: 'app_locked',
          resumeId: resumeSnapshot.resumeId || null,
          name: resumeSnapshot.name,
          lockedAt: resumeSnapshot.lockedAt
        }
      : null,
    title,
    style: 'standard',
    round: '一面',
    durationMin: 15,
    status,
    questions,
    planned: questions.map((q) => ({ text: q.text, kind: q.kind })),
    currentIndex: questions.length,
    startedAt: '2026-12-24T09:00:00.000Z',
    endedAt: status === 'completed' ? '2026-12-24T09:30:00.000Z' : null,
    report,
    source: 'mock',
    questionSetFingerprint: 'qf_v1_original',
    fingerprintInput: null,
    attempts,
    createdAt: '2026-12-24T09:00:00.000Z',
    updatedAt: '2026-12-24T09:30:00.000Z'
  };
  if (mode !== undefined) base.mode = mode;
  return base;
}

function makeQuestions() {
  return [
    {
      id: 'q_low',
      index: 0,
      text: Q_LOW_TEXT,
      kind: 'resume',
      competency: '经历复盘',
      answer: '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。',
      askedAt: '2026-12-24T09:01:00.000Z',
      answeredAt: '2026-12-24T09:02:00.000Z',
      evaluation: {
        score: 42,
        dimensions: { content: 48, structure: 40, evidence: 25, depth: 32, clarity: 55 },
        feedback: '缺少具体动作与量化结果。',
        improvements: ['补充具体动作和优化前后指标'],
        improvedAnswer: '原示范：在 AI 客服知识库改版中，先按高频问题分 5 类做意图识别。'
      },
      isFollowUp: false,
      rootId: 'q_low'
    },
    {
      id: 'q_high',
      index: 1,
      text: Q_HIGH_TEXT,
      kind: 'technical',
      competency: '专业技能',
      answer: '我会优先保留人工转接兜底，并把全量检索降级为高频问题优先。',
      askedAt: '2026-12-24T09:05:00.000Z',
      answeredAt: '2026-12-24T09:06:00.000Z',
      evaluation: {
        status: 'scored',
        score: 82,
        dimensions: { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 },
        feedback: '有取舍与护栏。',
        improvements: ['补充基线数据'],
        improvedAnswer: '原示范：先保人工兜底，再按频次分级召回。'
      },
      isFollowUp: false,
      rootId: 'q_high'
    },
    {
      id: 'q_unanswered',
      index: 2,
      text: '你还有什么想问我们的吗？',
      kind: 'reverse',
      competency: '反问',
      answer: '',
      askedAt: '2026-12-24T09:10:00.000Z',
      answeredAt: null,
      evaluation: null,
      isFollowUp: false,
      rootId: 'q_unanswered'
    }
  ];
}

test('原题复练 API：使用原题对象、保留原回答/原评分、提示/示范显式记录、仅独立作答比较', async () => {
  const srv = await startApp();
  try {
    const { api, app } = srv;
    const { job, application, resumeV3 } = await seedJobAndApplication(api);
    const snapshot = JSON.parse(JSON.stringify(application.resumeSnapshot));
    assert.equal(snapshot.content.items[0].title, '投递版 V3 项目');
    const original = makeOriginalSession({
      jobId: job.id,
      resumeSnapshot: snapshot,
      questions: makeQuestions(),
      report: {
        overallScore: 62,
        dimensions: { content: 66, structure: 60, evidence: 56, depth: 55, clarity: 65 },
        nextPractice: [Q_SUGGESTION_TEXT],
        summary: '旧版报告',
        strengths: [],
        weaknesses: [],
        suggestions: []
      }
    });
    app.store.setSection('interviews', [original]);

    const appsBefore = JSON.stringify((await api('GET', '/api/applications')).data.applications);
    const originalBefore = JSON.parse(JSON.stringify((await api('GET', '/api/interviews/itv_orig')).data.interview));

    // 1) 创建原题复练（显式 questionId=q_high，独立作答）
    const retryRes = await api('POST', '/api/interviews/itv_orig/retry', {
      questionId: 'q_high',
      attemptMode: 'independent'
    });
    assert.equal(retryRes.status, 200);
    const retry = retryRes.data.interview;
    const attemptEntry = retryRes.data.attempt;
    assert.ok(retry && retry.id && retry.id !== original.id);
    assert.equal(retry.mode, 'practice');
    assert.equal(retry.retryOf, 'itv_orig');
    assert.equal(retry.attemptMode, 'independent');
    assert.equal(retry.assisted, false);
    assert.equal(retry.status, 'in_progress');
    assert.equal(retry.attemptOf.interviewId, 'itv_orig');
    assert.equal(retry.attemptOf.questionId, 'q_high');
    assert.equal(retry.practice.scope, 'single_ability');
    assert.equal(retry.practice.ability, '专业技能');
    assert.equal(retry.retryQuestion.text, Q_HIGH_TEXT);
    assert.equal(retry.retryQuestion.answer, original.questions[1].answer);
    assert.equal(retry.retryQuestion.answeredAt, original.questions[1].answeredAt);
    assert.equal(retry.retryQuestion.evaluation.score, 82);
    assert.equal(retry.retryQuestion.evaluation.status, 'scored');
    assert.equal(retry.retryQuestion.interviewId, 'itv_orig');
    assert.deepEqual(retryRes.data.retryQuestion, retry.retryQuestion);
    // 首题是原题对象，不是 nextPractice 建议文本
    assert.equal(retry.questions[0].text, Q_HIGH_TEXT);
    assert.notEqual(retry.questions[0].text, Q_SUGGESTION_TEXT);
    assert.equal(retry.planned[0].text, Q_HIGH_TEXT);
    assert.equal(retry.questions[0].origin, 'retry');
    assert.equal(retry.questions[0].retryOfQuestionId, 'q_high');
    assert.equal(retry.questions[0].attemptMode, 'independent');
    // 快照沿用原会话（不回读岗位投递快照的更新）
    assert.equal(retry.resumeSnapshot.content.items[0].title, '投递版 V3 项目');
    assert.equal(retry.snapshotRef.source, 'application');
    assert.equal(retry.sourceApplicationId, null);
    assert.ok(attemptEntry && attemptEntry.sessionId === retry.id);
    assert.equal(attemptEntry.questionId, 'q_high');
    assert.equal(attemptEntry.attemptMode, 'independent');
    assert.equal(attemptEntry.retryScopeKey, retry.retryScopeKey);

    // 原会话仅追加 attempts 索引，原回答/原评分/时间不变
    const originalAfterRetry = (await api('GET', '/api/interviews/itv_orig')).data.interview;
    assert.equal(originalAfterRetry.questions[0].answer, originalBefore.questions[0].answer);
    assert.equal(originalAfterRetry.questions[0].evaluation.score, 42);
    assert.equal(originalAfterRetry.questions[1].answer, originalBefore.questions[1].answer);
    assert.equal(originalAfterRetry.questions[1].evaluation.score, 82);
    assert.equal(originalAfterRetry.questions[1].answeredAt, originalBefore.questions[1].answeredAt);
    assert.equal(originalAfterRetry.attempts.length, 1);
    assert.equal(originalAfterRetry.attempts[0].sessionId, retry.id);
    // 投递记录与快照完全不变
    assert.equal(JSON.stringify((await api('GET', '/api/applications')).data.applications), appsBefore);

    // 2) 提示：显式记录并升为 hinted；重复获取不降级
    const hintRes = await api('POST', `/api/interviews/${retry.id}/hint`, {});
    assert.equal(hintRes.status, 200);
    assert.equal(typeof hintRes.data.hint.text, 'string');
    assert.ok(hintRes.data.hint.text.length > 5);
    assert.equal(hintRes.data.hint.level, 'nudge');
    assert.equal(hintRes.data.attemptMode, 'hinted');
    assert.equal(hintRes.data.interview.attemptMode, 'hinted');
    assert.equal(hintRes.data.interview.assisted, true);
    assert.equal(hintRes.data.interview.hints.length, 1);
    assert.equal(hintRes.data.interview.hints[0].requested, true);
    assert.equal(hintRes.data.interview.questions[0].attemptMode, 'hinted');

    const hint2Res = await api('POST', `/api/interviews/${retry.id}/hint`, {});
    assert.equal(hint2Res.status, 200);
    assert.equal(hint2Res.data.hint.level, 'structure');
    assert.equal(hint2Res.data.interview.hints.length, 2);
    assert.equal(hint2Res.data.attemptMode, 'hinted');

    // 3) 示范：显式记录并升为 after_example；之后再看提示不降级
    const exampleRes = await api('POST', `/api/interviews/${retry.id}/example`, {});
    assert.equal(exampleRes.status, 200);
    assert.equal(exampleRes.data.attemptMode, 'after_example');
    assert.ok(exampleRes.data.example && typeof exampleRes.data.example.text === 'string');
    assert.ok(exampleRes.data.example.text.includes('原示范'), '优先使用原评分中的参考示范');
    assert.ok(exampleRes.data.example.at);
    assert.equal(exampleRes.data.interview.attemptMode, 'after_example');
    assert.equal(exampleRes.data.interview.assisted, true);
    assert.ok(exampleRes.data.interview.exampleViewedAt);
    assert.equal(exampleRes.data.interview.questions[0].attemptMode, 'after_example');
    const hint3Res = await api('POST', `/api/interviews/${retry.id}/hint`, {});
    assert.equal(hint3Res.status, 200);
    assert.equal(hint3Res.data.attemptMode, 'after_example', '协助等级只升不降');
    assert.equal(hint3Res.data.interview.hints.length, 3);
    // 原会话仍未被改动
    const originalMid = (await api('GET', '/api/interviews/itv_orig')).data.interview;
    assert.equal(originalMid.questions[1].answer, originalBefore.questions[1].answer);
    assert.equal(originalMid.questions[1].evaluation.score, 82);

    // 4) 作答复用既有 answer；作答后不可再获取提示/示范
    const answerRes = await api('POST', `/api/interviews/${retry.id}/answer`, {
      answer: '优先保留人工转接兜底，并把全量检索降级为高频问题优先，先验证 Top1 命中率。',
      questionId: retry.questions[0].id
    });
    assert.equal(answerRes.status, 200);
    const answeredRetry = answerRes.data.interview;
    assert.ok(answeredRetry.questions[0].answeredAt);
    assert.ok(answeredRetry.questions[0].evaluation);
    assert.equal(answeredRetry.attemptMode, 'after_example');
    const hintAfterAnswer = await api('POST', `/api/interviews/${retry.id}/hint`, {});
    assert.equal(hintAfterAnswer.status, 400);
    assert.equal(hintAfterAnswer.data.error.code, 'ATTEMPT_ALREADY_ANSWERED');
    const exampleAfterAnswer = await api('POST', `/api/interviews/${retry.id}/example`, {});
    assert.equal(exampleAfterAnswer.status, 400);
    assert.equal(exampleAfterAnswer.data.error.code, 'ATTEMPT_ALREADY_ANSWERED');

    // 原会话的 q_high 仍未被复练覆盖
    const originalAfterAnswer = (await api('GET', '/api/interviews/itv_orig')).data.interview;
    assert.equal(originalAfterAnswer.questions[1].answer, originalBefore.questions[1].answer);
    assert.equal(originalAfterAnswer.questions[1].evaluation.score, 82);
    assert.equal(originalAfterAnswer.attempts.length, 1);

    // 5) retry-summary：只把 independent 放入对比；after_example 进 excluded
    const summaryAfterExample = await api('GET', `/api/interviews/itv_orig/retry-summary?questionId=q_high`);
    assert.equal(summaryAfterExample.status, 200);
    assert.equal(summaryAfterExample.data.attempts.length, 1);
    assert.deepEqual(summaryAfterExample.data.progress.baseline, { score: 82, status: 'scored' });
    assert.equal(summaryAfterExample.data.progress.independent.length, 0);
    assert.equal(summaryAfterExample.data.progress.excluded.length, 1);
    assert.equal(summaryAfterExample.data.progress.excluded[0].mode, 'after_example');
    assert.equal(summaryAfterExample.data.progress.delta, null);
    assert.equal(summaryAfterExample.data.progress.label, '仅对比独立作答（未看提示/示范）');
    // 复练会话 id 亦可查询同一 progress
    const summaryByRetryId = await api('GET', `/api/interviews/${retry.id}/retry-summary`);
    assert.equal(summaryByRetryId.status, 200);
    assert.deepEqual(summaryByRetryId.data.progress.baseline, { score: 82, status: 'scored' });
    assert.equal(summaryByRetryId.data.progress.excluded.length, 1);

    // 6) 再建一个独立作答尝试并作答 → 进入 independent 与 delta
    const retry2Res = await api('POST', '/api/interviews/itv_orig/retry', { questionId: 'q_high' });
    assert.equal(retry2Res.status, 200);
    const retry2 = retry2Res.data.interview;
    assert.equal(retry2.attemptMode, 'independent');
    assert.equal(retry2.assisted, false);
    const answer2 = await api('POST', `/api/interviews/${retry2.id}/answer`, {
      answer: '先保兜底再按频次分级召回，并用 Top1 命中率和人工转接率验证。',
      questionId: retry2.questions[0].id
    });
    assert.equal(answer2.status, 200);
    const score2 = answer2.data.evaluation.score;
    assert.ok(Number.isFinite(score2));
    const summary2 = await api('GET', '/api/interviews/itv_orig/retry-summary?questionId=q_high');
    assert.equal(summary2.status, 200);
    const indep2 = summary2.data.progress.independent.find((x) => x.sessionId === retry2.id);
    assert.ok(indep2);
    assert.equal(indep2.score, score2);
    assert.equal(indep2.delta, score2 - 82);
    assert.equal(summary2.data.progress.delta, score2 - 82);
    assert.equal(summary2.data.progress.excluded.length, 1, '提示/示范尝试不进入独立对比');
    // 原会话 attempts 追加，不改原题
    const originalFinal = (await api('GET', '/api/interviews/itv_orig')).data.interview;
    assert.equal(originalFinal.attempts.length, 2);
    assert.equal(originalFinal.questions[1].answer, originalBefore.questions[1].answer);
    assert.equal(originalFinal.questions[1].evaluation.score, 82);

    // 7) 错误处理
    const notRetryHint = await api('POST', '/api/interviews/itv_orig/hint', {});
    assert.equal(notRetryHint.status, 400);
    assert.equal(notRetryHint.data.error.code, 'NOT_RETRY_SESSION');
    const notRetryExample = await api('POST', '/api/interviews/itv_orig/example', {});
    assert.equal(notRetryExample.status, 400);
    assert.equal(notRetryExample.data.error.code, 'NOT_RETRY_SESSION');
    const badMode = await api('POST', '/api/interviews/itv_orig/retry', { attemptMode: 'assisted' });
    assert.equal(badMode.status, 400);
    assert.equal(badMode.data.error.code, 'INVALID_ATTEMPT_MODE');
    const missingQuestion = await api('POST', '/api/interviews/itv_orig/retry', { questionId: 'q_missing' });
    assert.equal(missingQuestion.status, 404);
    assert.equal(missingQuestion.data.error.code, 'QUESTION_NOT_FOUND');
    const missingInterview = await api('POST', '/api/interviews/itv_missing/retry', {});
    assert.equal(missingInterview.status, 404);
    assert.equal(missingInterview.data.error.code, 'INTERVIEW_NOT_FOUND');
    const missingResume = await api('POST', '/api/interviews/itv_orig/retry', {
      questionId: 'q_high',
      resumeId: 'res_missing'
    });
    assert.equal(missingResume.status, 404);
    assert.equal(missingResume.data.error.code, 'RESUME_NOT_FOUND');
    const unknownHint = await api('POST', '/api/interviews/itv_missing/hint', {});
    assert.equal(unknownHint.status, 404);

    // 未作答的题不能复练
    const unansweredRetry = await api('POST', '/api/interviews/itv_orig/retry', { questionId: 'q_unanswered' });
    assert.equal(unansweredRetry.status, 400);
    assert.equal(unansweredRetry.data.error.code, 'NO_ANSWERED_QUESTION');
    app.store.setSection('interviews', [
      ...app.store.getSection('interviews'),
      makeOriginalSession({
        id: 'itv_no_answers',
        jobId: job.id,
        resumeSnapshot: snapshot,
        status: 'in_progress',
        questions: [{ id: 'q_only', index: 0, text: '请做自我介绍', kind: 'opening', answer: '', answeredAt: null, evaluation: null }]
      })
    ]);
    const noAnswerRetry = await api('POST', '/api/interviews/itv_no_answers/retry', {});
    assert.equal(noAnswerRetry.status, 400);
    assert.equal(noAnswerRetry.data.error.code, 'NO_ANSWERED_QUESTION');

    // 8) 未显式 questionId：取最低分已答题原题（q_low 42），绝不取 nextPractice 建议文本
    const autoRetry = await api('POST', '/api/interviews/itv_orig/retry', {});
    assert.equal(autoRetry.status, 200);
    assert.equal(autoRetry.data.interview.retryQuestion.questionId, 'q_low');
    assert.equal(autoRetry.data.interview.questions[0].text, Q_LOW_TEXT);
    assert.notEqual(autoRetry.data.interview.questions[0].text, Q_SUGGESTION_TEXT);
    assert.equal(autoRetry.data.interview.retryQuestion.answer, originalBefore.questions[0].answer);
    assert.equal(autoRetry.data.interview.retryQuestion.evaluation.score, 42);
  } finally {
    await srv.close();
  }
});

test('模式与快照隔离 API：专项训练可选他版、不改投递/看板/真实进度；跨岗位同名题与不同版本互不串；旧数据兼容', async () => {
  const srv = await startApp();
  try {
    const { api, app } = srv;
    const { job, application, resumeV3, resumeV5 } = await seedJobAndApplication(api, {
      title: 'AI 产品经理',
      company: '星河科技'
    });
    // 第二个岗位（同名岗位/同名题隔离）
    const jobBRes = await api('POST', '/api/jobs', {
      title: 'AI 产品经理',
      company: '云帆产品',
      jdText: '负责 AI 客服产品规划与需求分析。'
    });
    assert.equal(jobBRes.status, 200);
    const jobB = jobBRes.data.job;
    const appBRes = await api('POST', '/api/applications', { jobId: jobB.id, stage: 'todo', resumeId: resumeV3.id });
    assert.equal(appBRes.status, 200);
    const appB = appBRes.data.application;
    const appBStage = await api('POST', `/api/applications/${appB.id}/stage`, { stage: 'resume_sent' });
    assert.equal(appBStage.status, 200);

    const snapshotA = snapshotOf(resumeV3);
    const snapshotB = snapshotOf(resumeV3, '2026-12-19T10:00:00.000Z');
    const sameText = '请做一下自我介绍，重点说明你与目标岗位最相关的经历和优势。';
    const sameQuestion = {
      id: 'q_same',
      index: 0,
      text: sameText,
      kind: 'opening',
      competency: '自我表达',
      answer: '我是测试候选人，有两年 AI 产品实习经验。',
      askedAt: '2026-12-24T09:00:00.000Z',
      answeredAt: '2026-12-24T09:01:00.000Z',
      evaluation: {
        score: 60,
        dimensions: { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 },
        feedback: '可补充量化结果。',
        improvedAnswer: '示范：我是测试候选人，曾负责 AI 客服知识库改版，Top1 命中率从 58% 提升到 76%。'
      },
      isFollowUp: false,
      rootId: 'q_same'
    };
    const origA = makeOriginalSession({
      id: 'itv_a_orig',
      jobId: job.id,
      resumeSnapshot: snapshotA,
      questions: [JSON.parse(JSON.stringify(sameQuestion))],
      attempts: []
    });
    const origB = makeOriginalSession({
      id: 'itv_b_orig',
      jobId: jobB.id,
      resumeSnapshot: snapshotB,
      questions: [JSON.parse(JSON.stringify(sameQuestion))],
      attempts: [],
      title: '模拟面试 · 云帆产品 一面'
    });
    // 旧格式会话：无 mode/attempts/retryQuestion/snapshotRef，旧评分无 status，旧报告无 version
    const legacy = {
      id: 'itv_legacy',
      jobId: job.id,
      resumeId: resumeV3.id,
      resumeSnapshot: snapshotA,
      title: '旧版模拟面试',
      style: 'standard',
      round: '综合',
      durationMin: 15,
      status: 'completed',
      questions: [
        {
          id: 'q_legacy',
          index: 0,
          text: '请讲一段你最有成就感的项目经历。',
          kind: 'behavior',
          answer: '我做过一个校园项目，负责需求分析和原型设计。',
          askedAt: '2026-12-01T09:00:00.000Z',
          answeredAt: '2026-12-01T09:02:00.000Z',
          evaluation: {
            score: 55,
            dimensions: { content: 55, structure: 55, evidence: 55, depth: 55, clarity: 55 },
            feedback: '旧版评分点评',
            strengths: ['表达清楚'],
            improvements: ['补充结果'],
            improvedAnswer: '旧版参考回答'
          },
          isFollowUp: false,
          rootId: 'q_legacy'
        }
      ],
      planned: [{ text: '请讲一段你最有成就感的项目经历。', kind: 'behavior' }],
      currentIndex: 1,
      startedAt: '2026-12-01T09:00:00.000Z',
      endedAt: '2026-12-01T09:10:00.000Z',
      report: {
        overallScore: 55,
        dimensions: { content: 55, structure: 55, evidence: 55, depth: 55, clarity: 55 },
        summary: '旧版报告',
        strengths: ['表达清楚'],
        weaknesses: ['缺少量化'],
        suggestions: ['补充数据'],
        nextPractice: ['建议：把项目结果量化（不是原题）']
      },
      source: 'mock',
      createdAt: '2026-12-01T09:00:00.000Z',
      updatedAt: '2026-12-01T09:10:00.000Z'
    };
    // 分析用已完成会话：真实 2 场（含旧格式）+ 专项训练 2 场完成（其中 1 场无评分）+ 1 场进行中
    const analyticsSeed = [
      {
        id: 'itv_real_1',
        mode: 'real',
        status: 'completed',
        endedAt: '2026-12-10T10:00:00.000Z',
        report: {
          overallScore: 80,
          dimensions: { content: 80, structure: 80, evidence: 80, depth: 80, clarity: 80 },
          weaknesses: ['真实薄弱项']
        }
      },
      {
        id: 'itv_practice_1',
        mode: 'practice',
        status: 'completed',
        endedAt: '2026-12-11T10:00:00.000Z',
        report: {
          overallScore: 70,
          dimensions: { content: 70, structure: 70, evidence: 70, depth: 70, clarity: 70 },
          weaknesses: ['练习薄弱项']
        }
      },
      {
        id: 'itv_practice_2',
        mode: 'practice',
        status: 'completed',
        endedAt: '2026-12-12T10:00:00.000Z',
        report: { overallScore: null, dimensions: null, weaknesses: ['练习薄弱项'] }
      },
      {
        id: 'itv_practice_running',
        mode: 'practice',
        status: 'in_progress',
        endedAt: null,
        report: null
      }
    ];
    app.store.setSection('interviews', [origA, origB, legacy, ...analyticsSeed]);
    const appsBefore = JSON.stringify((await api('GET', '/api/applications')).data.applications);

    // 1) 旧数据只读兼容：GET 不改写旧记录
    const legacyGet = await api('GET', '/api/interviews/itv_legacy');
    assert.equal(legacyGet.status, 200);
    assert.equal(legacyGet.data.interview.mode, undefined, '读取旧会话不自动补写 mode');
    assert.equal(legacyGet.data.interview.attempts, undefined);
    const legacySummary = await api('GET', '/api/interviews/itv_legacy/retry-summary?questionId=q_legacy');
    assert.equal(legacySummary.status, 200);
    assert.deepEqual(legacySummary.data.attempts, []);
    assert.deepEqual(legacySummary.data.progress.baseline, { score: 55, status: 'scored' });
    assert.equal(legacySummary.data.progress.label, '仅对比独立作答（未看提示/示范）');
    const stillLegacy = app.store.getSection('interviews').find((x) => x.id === 'itv_legacy');
    assert.equal(stillLegacy.mode, undefined);
    assert.equal(stillLegacy.attempts, undefined);

    // 旧格式会话也能原题复练，使用原题对象而非 old report.nextPractice 建议
    const legacyRetryRes = await api('POST', '/api/interviews/itv_legacy/retry', {});
    assert.equal(legacyRetryRes.status, 200);
    const legacyRetry = legacyRetryRes.data.interview;
    assert.equal(legacyRetry.mode, 'practice');
    assert.equal(legacyRetry.retryQuestion.questionId, 'q_legacy');
    assert.equal(legacyRetry.questions[0].text, '请讲一段你最有成就感的项目经历。');
    assert.notEqual(legacyRetry.questions[0].text, '建议：把项目结果量化（不是原题）');
    assert.equal(legacyRetry.retryQuestion.evaluation.score, 55);
    const legacyAfterRetry = (await api('GET', '/api/interviews/itv_legacy')).data.interview;
    assert.equal(legacyAfterRetry.mode, undefined);
    assert.equal(legacyAfterRetry.questions[0].answer, '我做过一个校园项目，负责需求分析和原型设计。');
    assert.equal(legacyAfterRetry.questions[0].evaluation.score, 55);
    assert.equal(legacyAfterRetry.attempts.length, 1);

    // 2) 跨岗位同名题隔离：两岗位同 q_same 文本，隔离键不同
    const retryA1 = (await api('POST', '/api/interviews/itv_a_orig/retry', {})).data.interview;
    const retryB1 = (await api('POST', '/api/interviews/itv_b_orig/retry', {})).data.interview;
    assert.equal(retryA1.retryQuestion.questionId, 'q_same');
    assert.equal(retryB1.retryQuestion.questionId, 'q_same');
    assert.notEqual(retryA1.retryScopeKey, retryB1.retryScopeKey);
    assert.ok(retryA1.retryScopeKey.startsWith(`${job.id}|`));
    assert.ok(retryB1.retryScopeKey.startsWith(`${jobB.id}|`));
    // 两岗位原会话 attempts 各自独立
    const origAState = (await api('GET', '/api/interviews/itv_a_orig')).data.interview;
    const origBState = (await api('GET', '/api/interviews/itv_b_orig')).data.interview;
    assert.equal(origAState.attempts.length, 1);
    assert.equal(origBState.attempts.length, 1);
    assert.equal(origAState.attempts[0].sessionId, retryA1.id);
    assert.equal(origBState.attempts[0].sessionId, retryB1.id);

    // 3) 不同简历版本隔离：同岗位同一题用 V5 显式练习，使用 V5 快照且不读投递 V3；投递记录不变
    const retryAV5Res = await api('POST', '/api/interviews/itv_a_orig/retry', {
      questionId: 'q_same',
      resumeId: resumeV5.id
    });
    assert.equal(retryAV5Res.status, 200);
    const retryAV5 = retryAV5Res.data.interview;
    assert.equal(retryAV5.mode, 'practice');
    assert.equal(retryAV5.resumeSnapshot.resumeId, resumeV5.id);
    assert.equal(retryAV5.resumeSnapshot.content.items[0].title, '练习版 V5 项目');
    assert.equal(retryAV5.retryQuestion.resumeVersion.resumeId, resumeV5.id);
    assert.equal(retryAV5.snapshotRef.source, 'resume');
    assert.notEqual(retryAV5.retryScopeKey, retryA1.retryScopeKey);
    assert.equal(JSON.stringify((await api('GET', '/api/applications')).data.applications), appsBefore);
    // 投递 application 快照仍是 V3
    const appsAfterV5 = (await api('GET', '/api/applications')).data.applications;
    const appA = appsAfterV5.find((a) => a.jobId === job.id);
    assert.equal(appA.stage, 'resume_sent');
    assert.equal(appA.resumeSnapshot.content.items[0].title, '投递版 V3 项目');

    // 岗位后来更新投递快照为 V5：原会话复练（不传 resumeId）仍沿用原快照 V3，不静默换简历
    app.store.setSection(
      'applications',
      app.store.getSection('applications').map((a) =>
        a.jobId === job.id
          ? { ...a, resumeSnapshot: { ...snapshotOf(resumeV5, '2026-12-25T08:00:00.000Z') }, updatedAt: '2026-12-25T08:00:00.000Z' }
          : a
      )
    );
    const appsBeforePractice = JSON.stringify((await api('GET', '/api/applications')).data.applications);
    const retryA2Res = await api('POST', '/api/interviews/itv_a_orig/retry', { questionId: 'q_same' });
    assert.equal(retryA2Res.status, 200);
    const retryA2 = retryA2Res.data.interview;
    assert.equal(retryA2.resumeSnapshot.resumeId, resumeV3.id);
    assert.equal(retryA2.resumeSnapshot.content.items[0].title, '投递版 V3 项目');
    assert.equal(retryA2.retryScopeKey, retryA1.retryScopeKey);

    // 4) 隔离汇总：jobA 原会话只含 V3 尝试，不含显式 V5；jobB 只含自己的尝试
    const summaryA = await api('GET', '/api/interviews/itv_a_orig/retry-summary?questionId=q_same');
    assert.equal(summaryA.status, 200);
    const sessionIdsA = summaryA.data.attempts.map((a) => a.sessionId).sort();
    assert.deepEqual(sessionIdsA, [retryA1.id, retryA2.id].sort());
    assert.equal(summaryA.data.progress.baseline.score, 60);
    assert.ok(!summaryA.data.attempts.some((a) => a.resumeId === resumeV5.id));
    assert.ok(summaryA.data.attempts.every((a) => a.retryScopeKey === retryA1.retryScopeKey));

    const summaryAV5 = await api('GET', `/api/interviews/${retryAV5.id}/retry-summary`);
    assert.equal(summaryAV5.status, 200);
    assert.deepEqual(summaryAV5.data.attempts.map((a) => a.sessionId), [retryAV5.id]);
    assert.ok(summaryAV5.data.attempts.every((a) => a.retryScopeKey === retryAV5.retryScopeKey));

    const summaryB = await api('GET', '/api/interviews/itv_b_orig/retry-summary?questionId=q_same');
    assert.equal(summaryB.status, 200);
    assert.deepEqual(summaryB.data.attempts.map((a) => a.sessionId), [retryB1.id]);
    assert.ok(summaryB.data.attempts.every((a) => a.retryScopeKey === retryB1.retryScopeKey));

    // 5) 专项训练作答/结束不改投递快照与看板，且真实/练习统计分开
    // 用 V5 复练会话作答并结束
    const answerV5 = await api('POST', `/api/interviews/${retryAV5.id}/answer`, {
      answer: '我是测试候选人，负责过 AI 客服知识库改版，按高频问题分 5 类做意图识别，Top1 命中率从 58% 提升到 76%。',
      questionId: retryAV5.questions[0].id
    });
    assert.equal(answerV5.status, 200);
    const finishV5 = await api('POST', `/api/interviews/${retryAV5.id}/finish`, {});
    assert.equal(finishV5.status, 200);
    assert.equal(finishV5.data.interview.mode, 'practice');
    // 练习作答/结束不改投递记录（与练习前完全一致；复练本身不写入 applications）
    assert.equal(JSON.stringify((await api('GET', '/api/applications')).data.applications), appsBeforePractice);
    const appsAfterPractice = (await api('GET', '/api/applications')).data.applications;
    const appAAfter = appsAfterPractice.find((a) => a.jobId === job.id);
    assert.equal(appAAfter.stage, 'resume_sent');
    assert.equal(appAAfter.resumeSnapshot.content.items[0].title, '练习版 V5 项目', '复练不会改写投递快照');
    assert.ok(!JSON.stringify(appAAfter).includes(retryAV5.id), '投递记录不引用练习会话');

    // 分析：真实进度只计 real（含旧格式 legacy），practice 单独统计
    const analyticsRes = await api('GET', '/api/analytics');
    assert.equal(analyticsRes.status, 200);
    const analytics = analyticsRes.data;
    // 真实统计包含全部未标记 practice 的已完成会话：itv_real_1 + itv_legacy + itv_a_orig + itv_b_orig = 4
    assert.equal(
      analytics.interview.count,
      [analyticsSeed[0], legacy, origA, origB].filter((x) => x.status === 'completed').length
    );
    assert.equal(analytics.sample.interviews, analytics.interview.count, 'sample.interviews 只计真实模拟');
    // real 五维均分不受 practice 的 70 分影响：itv_real_1（80）与 legacy（55）→ 67.5（若混入 practice 70 会变成 68.3）
    assert.equal(analytics.interview.avgByDimension.content, 67.5);
    assert.equal(analytics.interview.avgByDimension.evidence, 67.5);
    // 趋势只含真实日期，不含 practice 日期
    const trendDates = analytics.interview.trend.map((p) => p.date);
    assert.ok(trendDates.includes('2026-12-10'));
    assert.ok(!trendDates.includes('2026-12-11'));
    // 薄弱项只来自真实（itv_real_1）
    assert.ok(analytics.interview.weakTopics.some((w) => w.topic === '真实薄弱项'));
    assert.ok(!analytics.interview.weakTopics.some((w) => w.topic === '练习薄弱项'));
    // practice 单独统计：内置 2 场完成（1 场有分 70）+ 本次 finish 的 retryAV5 + legacyRetry 未完成不计
    // legacyRetry 未作答/未完成；retryAV5 已完成且有分
    assert.ok(analytics.interview.practice.count >= 3);
    assert.ok(analytics.interview.practice.scoredCount >= 2);
    assert.ok(analytics.interview.practice.avgScore > 0);
  } finally {
    await srv.close();
  }
});

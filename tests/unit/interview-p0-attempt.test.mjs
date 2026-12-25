import test from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveRetryQuestion,
  buildRetryQuestionPayload,
  buildRetrySession,
  appendAttemptIndex,
  applyHint,
  applyExample,
  listRetryAttempts,
  evaluationStatusOf,
  evaluationScoreOf,
  isRetrySession
} from '../../packages/interview/p0-attempt.mjs';
import {
  buildRetryScopeKey,
  snapshotContentHash,
  isPracticeInterview
} from '../../packages/interview/p0-mode.mjs';
import {
  renderPracticeEntry,
  renderAttemptModeFields,
  renderAttemptComparison,
  renderRetryQuestionPanel
} from '../../web/lib/interview-practice-view.js';

const SNAPSHOT = {
  resumeId: 'res_v3',
  name: '投递版 V3',
  content: {
    basic: { name: '测试候选人', title: '产品经理' },
    skills: ['用户研究', '数据分析'],
    items: [{ id: 'item_1', type: 'project', title: 'AI 客服知识库改版', bullets: ['按高频问题分 5 类做意图识别'] }]
  },
  lockedAt: '2026-12-20T10:00:00.000Z'
};

const JOB = { id: 'job_a', title: 'AI 产品经理', company: '星河科技' };

function makeOriginal(overrides = {}) {
  return {
    id: 'itv_orig',
    jobId: 'job_a',
    style: 'standard',
    round: '一面',
    durationMin: 15,
    resumeSnapshot: SNAPSHOT,
    questionSetFingerprint: 'qf_v1_demo',
    questions: [
      {
        id: 'q_low',
        index: 0,
        text: '请结合你做过的一个 AI 产品项目，讲清楚你发现了什么用户问题、怎么判断要不要用 AI、最后用什么指标验证效果。',
        kind: 'resume',
        answer: '我负责过一个 AI 客服项目，做了很多优化，效果很好。',
        answeredAt: '2026-12-24T09:00:00.000Z',
        evaluation: {
          score: 42,
          dimensions: { content: 48, structure: 40, evidence: 25, depth: 32, clarity: 55 },
          feedback: '缺少具体动作与量化结果。',
          improvements: ['补充具体动作和优化前后指标'],
          improvedAnswer: '在 AI 客服知识库改版中，我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底。'
        }
      },
      {
        id: 'q_high',
        index: 1,
        text: '如果研发资源减半，你会怎么调整这个方案？',
        kind: 'technical',
        answer: '我会优先保留人工转接兜底，并把全量检索降级为高频问题优先。',
        answeredAt: '2026-12-24T09:05:00.000Z',
        evaluation: {
          status: 'scored',
          score: 82,
          dimensions: { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 },
          feedback: '有取舍与护栏。',
          improvements: ['补充基线数据'],
          improvedAnswer: '示范：先保兜底，再按频次排序。'
        }
      },
      {
        id: 'q_unanswered',
        index: 2,
        text: '你还有什么想问我们的吗？',
        kind: 'reverse',
        answer: '',
        answeredAt: null,
        evaluation: null
      }
    ],
    attempts: [],
    ...overrides
  };
}

function makeRetrySession(overrides = {}) {
  const original = makeOriginal();
  const originalQuestion = original.questions[0];
  const retryQuestion = buildRetryQuestionPayload(originalQuestion, {
    original,
    job: JOB,
    snapshot: SNAPSHOT,
    constraint: '如果研发资源减半，你会怎么调整？',
    at: '2026-12-25T01:00:00.000Z'
  });
  return buildRetrySession({
    id: 'itv_retry_1',
    originalSession: original,
    originalQuestion,
    retryQuestion,
    job: JOB,
    snapshot: SNAPSHOT,
    at: '2026-12-25T01:00:00.000Z',
    source: 'mock',
    attemptMode: 'independent',
    constraint: '如果研发资源减半，你会怎么调整？',
    ...overrides
  });
}

test('evaluationStatusOf / evaluationScoreOf：兼容旧版评分并保留显式 0', () => {
  assert.equal(evaluationStatusOf({ score: 42 }), 'scored');
  assert.equal(evaluationStatusOf({ status: 'scored', score: 0 }), 'scored');
  assert.equal(evaluationStatusOf({ status: 'invalid_answer', score: null }), 'invalid_answer');
  assert.equal(evaluationStatusOf({ status: 'scoring_failed', score: null }), 'scoring_failed');
  assert.equal(evaluationStatusOf({ status: 'skipped', score: null }), 'skipped');
  assert.equal(evaluationStatusOf(null), 'not_assessed');
  assert.equal(evaluationStatusOf({ score: null }, { skipped: true }), 'skipped');
  assert.equal(evaluationStatusOf({ validity: { invalid: true }, score: null }), 'invalid_answer');
  assert.equal(evaluationScoreOf({ score: 0 }, null), 0);
  assert.equal(evaluationScoreOf({ status: 'invalid_answer', score: 99 }, null), null);
  assert.equal(evaluationScoreOf({ score: 'abc' }, null), null);
});

test('resolveRetryQuestion：显式 questionId 或最低分已答题；绝不使用 nextPractice 建议文本', () => {
  const original = makeOriginal();
  // 显式 questionId
  const picked = resolveRetryQuestion(original, { questionId: 'q_high' });
  assert.equal(picked.question.id, 'q_high');
  assert.equal(picked.reason, 'explicit_question_id');
  // 返回的是副本，修改不影响原会话
  picked.question.text = '被改';
  assert.notEqual(original.questions[1].text, '被改');

  // 未指定 questionId：最低分已答题（q_low 42 < q_high 82），忽略未答题与 nextPractice 建议
  const lowest = resolveRetryQuestion(original, {
    report: { nextPractice: ['请用 STAR 重述项目并补充量化结果', '多练习表达'] }
  });
  assert.equal(lowest.question.id, 'q_low');
  assert.equal(lowest.reason, 'lowest_score');
  assert.equal(lowest.question.text, original.questions[0].text);
  assert.ok(!lowest.question.text.includes('STAR'));
  assert.ok(!lowest.question.text.includes('多练习'));

  // 问不存在的题 → 404 QUESTION_NOT_FOUND
  assert.throws(
    () => resolveRetryQuestion(original, { questionId: 'q_missing' }),
    (err) => err && err.status === 404 && err.code === 'QUESTION_NOT_FOUND'
  );
  // 未作答题不可复练 → 400 NO_ANSWERED_QUESTION
  assert.throws(
    () => resolveRetryQuestion(original, { questionId: 'q_unanswered' }),
    (err) => err && err.status === 400 && err.code === 'NO_ANSWERED_QUESTION'
  );
  // 没有任何已答题 → 400 NO_ANSWERED_QUESTION
  const unansweredOnly = makeOriginal({
    questions: [{ id: 'q1', text: '未答', kind: 'behavior', answeredAt: null, evaluation: null }]
  });
  assert.throws(
    () => resolveRetryQuestion(unansweredOnly, {}),
    (err) => err && err.status === 400 && err.code === 'NO_ANSWERED_QUESTION'
  );
});

test('buildRetryQuestionPayload：保留原回答/原评分与原题元数据，constraint 单列', () => {
  const original = makeOriginal();
  const q = original.questions[0];
  const payload = buildRetryQuestionPayload(q, {
    original,
    job: JOB,
    snapshot: SNAPSHOT,
    constraint: `换一个约束：${'限'.repeat(260)}`,
    at: '2026-12-25T01:00:00.000Z'
  });
  assert.equal(payload.interviewId, 'itv_orig');
  assert.equal(payload.questionId, 'q_low');
  assert.equal(payload.id, 'q_low');
  assert.equal(payload.text, q.text);
  assert.equal(payload.kind, 'resume');
  assert.equal(payload.competency, '经历复盘');
  assert.equal(payload.sourceJobId, 'job_a');
  assert.equal(payload.sourceJobTitle, 'AI 产品经理');
  assert.equal(payload.sourceCompany, '星河科技');
  assert.equal(payload.fingerprint, 'qf_v1_demo');
  assert.equal(payload.resumeVersion.resumeId, 'res_v3');
  assert.equal(payload.resumeVersion.name, '投递版 V3');
  assert.equal(payload.resumeVersion.lockedAt, '2026-12-20T10:00:00.000Z');
  assert.equal(payload.resumeVersion.contentHash, snapshotContentHash(SNAPSHOT));
  assert.equal(payload.answer, q.answer);
  assert.equal(payload.answeredAt, q.answeredAt);
  assert.deepEqual(payload.evaluation, q.evaluation);
  assert.equal(payload.constraint.length, 200, 'constraint 应截断到 200 字');
  // 深拷贝：改动 payload 不影响原题
  payload.evaluation.score = 0;
  assert.equal(q.evaluation.score, 42);
  // 题目已带 competency 时优先使用
  const withCompetency = buildRetryQuestionPayload({ ...q, competency: '评估设计' }, { original, job: JOB, snapshot: SNAPSHOT });
  assert.equal(withCompetency.competency, '评估设计');
});

test('buildRetrySession：首题为原题对象、mode=practice、不覆盖原回答/原评分', () => {
  const original = makeOriginal();
  const originalSnapshot = JSON.stringify(original);
  const retry = makeRetrySession();
  assert.equal(retry.mode, 'practice');
  assert.equal(isPracticeInterview(retry), true);
  assert.equal(retry.retryOf, 'itv_orig');
  assert.equal(retry.status, 'in_progress');
  assert.equal(retry.attemptMode, 'independent');
  assert.equal(retry.assisted, false);
  assert.deepEqual(retry.hints, []);
  assert.equal(retry.exampleViewedAt, null);
  assert.equal(retry.example, null);
  assert.equal(retry.sourceApplicationId, null);
  assert.equal(retry.attemptOf.interviewId, 'itv_orig');
  assert.equal(retry.attemptOf.questionId, 'q_low');
  assert.equal(retry.practice.scope, 'single_ability');
  assert.equal(retry.practice.ability, '经历复盘');
  assert.equal(retry.practice.baseInterviewId, 'itv_orig');
  assert.equal(retry.practice.baseQuestionId, 'q_low');
  assert.equal(retry.retryScopeKey, buildRetryScopeKey({ jobId: 'job_a', resumeSnapshot: SNAPSHOT, question: original.questions[0] }));

  // 原题对象快照
  assert.equal(retry.retryQuestion.text, original.questions[0].text);
  assert.equal(retry.retryQuestion.answer, original.questions[0].answer);
  assert.equal(retry.retryQuestion.evaluation.score, 42);
  assert.equal(retry.retryQuestion.constraint, '如果研发资源减半，你会怎么调整？');

  // 首题由原题对象生成，constraint 不覆盖题面
  assert.equal(retry.questions.length, 1);
  const first = retry.questions[0];
  assert.equal(first.text, original.questions[0].text);
  assert.ok(!first.text.includes('研发资源减半'), '约束单列，不改写题面');
  assert.equal(first.kind, 'resume');
  assert.equal(first.competency, '经历复盘');
  assert.equal(first.origin, 'retry');
  assert.equal(first.retryOfQuestionId, 'q_low');
  assert.equal(first.attemptMode, 'independent');
  assert.equal(first.answeredAt, null);
  assert.equal(first.sourceJobId, 'job_a');
  assert.equal(first.resumeVersion.resumeId, 'res_v3');
  assert.equal(first.fingerprint, 'qf_v1_demo');
  assert.equal(first.source, 'resume');
  assert.deepEqual(retry.planned, [{ text: original.questions[0].text, kind: 'resume', competency: '经历复盘' }]);
  // 原会话完全未被修改
  assert.equal(JSON.stringify(original), originalSnapshot);

  // 非 independent 初始模式
  const hinted = makeRetrySession({ attemptMode: 'hinted' });
  assert.equal(hinted.attemptMode, 'hinted');
  assert.equal(hinted.assisted, true);
  assert.equal(hinted.questions[0].attemptMode, 'hinted');
});

test('appendAttemptIndex：只追加索引返回新对象，不原地改原会话', () => {
  const original = makeOriginal();
  const before = JSON.stringify(original);
  const next1 = appendAttemptIndex(original, {
    id: 'att_1',
    questionId: 'q_low',
    sessionId: 'itv_retry_1',
    attemptMode: 'independent',
    status: 'pending',
    score: null,
    retryScopeKey: 'job_a|hash|q_low',
    createdAt: '2026-12-25T01:00:00.000Z'
  });
  assert.equal(JSON.stringify(original), before);
  assert.equal(original.attempts.length, 0);
  assert.equal(next1.attempts.length, 1);
  assert.equal(next1.attempts[0].id, 'att_1');
  assert.equal(next1.attempts[0].status, 'pending');
  assert.equal(next1.attempts[0].score, null);

  const next2 = appendAttemptIndex(next1, {
    id: 'att_2',
    questionId: 'q_low',
    sessionId: 'itv_retry_2',
    attemptMode: 'hinted'
  });
  assert.equal(next1.attempts.length, 1);
  assert.equal(next2.attempts.length, 2);
  assert.equal(next2.attempts[1].id, 'att_2');
  assert.equal(next2.attempts[1].attemptMode, 'hinted');

  // 旧数据无 attempts 字段
  const legacy = { id: 'itv_legacy' };
  const withAttempts = appendAttemptIndex(legacy, { id: 'att_legacy', questionId: 'q_1', sessionId: 'itv_p' });
  assert.equal(legacy.attempts, undefined);
  assert.equal(withAttempts.attempts.length, 1);
});

test('applyHint / applyExample：显式记录且协助等级只升不降，非复练会话拒绝', () => {
  const retry = makeRetrySession();
  const before = JSON.stringify(retry);
  const hinted = applyHint(retry, { text: '按 STAR 结构补充量化结果', level: 'nudge', at: '2026-12-25T01:01:00.000Z' });
  assert.equal(JSON.stringify(retry), before, 'applyHint 不得原地修改入参');
  assert.equal(hinted.attemptMode, 'hinted');
  assert.equal(hinted.assisted, true);
  assert.equal(hinted.hints.length, 1);
  assert.deepEqual(hinted.hints[0], {
    at: '2026-12-25T01:01:00.000Z',
    level: 'nudge',
    text: '按 STAR 结构补充量化结果',
    requested: true
  });
  assert.equal(hinted.questions[0].attemptMode, 'hinted');

  const hintedAgain = applyHint(hinted, { text: '再补充一个基线数据', level: 'structure', at: '2026-12-25T01:02:00.000Z' });
  assert.equal(hintedAgain.hints.length, 2);
  assert.equal(hintedAgain.attemptMode, 'hinted');
  assert.equal(hinted.hints.length, 1, '已有提示不可被覆盖');

  const afterExample = applyExample(hintedAgain, { text: '示范回答内容', at: '2026-12-25T01:03:00.000Z' });
  assert.equal(afterExample.attemptMode, 'after_example');
  assert.equal(afterExample.assisted, true);
  assert.equal(afterExample.exampleViewedAt, '2026-12-25T01:03:00.000Z');
  assert.deepEqual(afterExample.example, { text: '示范回答内容', at: '2026-12-25T01:03:00.000Z' });
  assert.equal(afterExample.questions[0].attemptMode, 'after_example');

  // 已看示范后再看提示：不降级
  const stillAfterExample = applyHint(afterExample, { text: '另一个提示', at: '2026-12-25T01:04:00.000Z' });
  assert.equal(stillAfterExample.attemptMode, 'after_example');
  assert.equal(stillAfterExample.assisted, true);
  assert.equal(stillAfterExample.hints.length, 3);

  // 直接看示范
  const directExample = applyExample(makeRetrySession(), { text: '示范' });
  assert.equal(directExample.attemptMode, 'after_example');
  assert.ok(directExample.exampleViewedAt);

  // 非复练会话
  assert.equal(isRetrySession(makeOriginal()), false);
  assert.throws(
    () => applyHint(makeOriginal(), { text: '提示' }),
    (err) => err && err.status === 400 && err.code === 'NOT_RETRY_SESSION'
  );
  assert.throws(
    () => applyExample(makeOriginal(), { text: '示范' }),
    (err) => err && err.status === 400 && err.code === 'NOT_RETRY_SESSION'
  );
  assert.throws(
    () => applyHint(retry, { text: '   ' }),
    (err) => err && err.status === 400 && err.code === 'HINT_EMPTY'
  );
  assert.throws(
    () => applyExample(retry, { text: '' }),
    (err) => err && err.status === 400 && err.code === 'EXAMPLE_EMPTY'
  );
});

function makeAttemptSession({
  id,
  originalId = 'itv_orig',
  questionId = 'q_low',
  scopeKey,
  attemptMode = 'independent',
  answered = true,
  status = 'scored',
  score = 68,
  hints = [],
  exampleViewedAt = null
}) {
  const base = makeRetrySession({
    id,
    attemptMode,
    originalSession: makeOriginal({ id: originalId })
  });
  const session = {
    ...base,
    id,
    retryOf: originalId,
    attemptOf: { interviewId: originalId, questionId },
    attemptMode,
    assisted: attemptMode !== 'independent',
    hints,
    exampleViewedAt,
    example: exampleViewedAt ? { text: '示范', at: exampleViewedAt } : null,
    retryScopeKey: scopeKey || base.retryScopeKey
  };
  session.questions = [
    {
      ...base.questions[0],
      attemptMode,
      answeredAt: answered ? '2026-12-25T02:00:00.000Z' : null,
      answer: answered ? '复练后的回答' : '',
      evaluation: answered
        ? {
            status,
            score,
            dimensions: status === 'scored' ? { content: score, structure: score, evidence: score, depth: score, clarity: score } : null
          }
        : null
    }
  ];
  return session;
}

test('listRetryAttempts：仅 independent 参与进步对比，hinted/after_example 列入 excluded', () => {
  const originalQuestion = makeOriginal().questions[0];
  const scopeKey = buildRetryScopeKey({ jobId: 'job_a', resumeSnapshot: SNAPSHOT, question: originalQuestion });
  const original = makeOriginal({
    attempts: [
      { id: 'att_ind', questionId: 'q_low', sessionId: 'sess_ind', attemptMode: 'independent', status: 'pending', score: null, retryScopeKey: scopeKey, createdAt: '2026-12-25T02:00:00.000Z' },
      { id: 'att_hint', questionId: 'q_low', sessionId: 'sess_hint', attemptMode: 'hinted', status: 'pending', score: null, retryScopeKey: scopeKey, createdAt: '2026-12-25T02:05:00.000Z' },
      { id: 'att_ex', questionId: 'q_low', sessionId: 'sess_ex', attemptMode: 'after_example', status: 'pending', score: null, retryScopeKey: scopeKey, createdAt: '2026-12-25T02:10:00.000Z' },
      { id: 'att_pending', questionId: 'q_low', sessionId: 'sess_pending', attemptMode: 'independent', status: 'pending', score: null, retryScopeKey: scopeKey, createdAt: '2026-12-25T02:15:00.000Z' }
    ]
  });
  const sessions = [
    makeAttemptSession({ id: 'sess_ind', scopeKey, attemptMode: 'independent', score: 68 }),
    makeAttemptSession({ id: 'sess_hint', scopeKey, attemptMode: 'hinted', score: 78, hints: [{ at: 't', level: 'nudge', text: '提示', requested: true }] }),
    makeAttemptSession({ id: 'sess_ex', scopeKey, attemptMode: 'after_example', score: 82, exampleViewedAt: '2026-12-25T02:09:00.000Z' }),
    makeAttemptSession({ id: 'sess_pending', scopeKey, attemptMode: 'independent', answered: false })
  ];
  const result = listRetryAttempts({ originalSession: original, originalQuestion, attemptSessions: sessions });

  assert.equal(result.attempts.length, 4);
  assert.deepEqual(result.progress.baseline, { score: 42, status: 'scored' });
  assert.equal(result.progress.label, '仅对比独立作答（未看提示/示范）');
  assert.equal(result.progress.independent.length, 2);
  const indDone = result.progress.independent.find((item) => item.sessionId === 'sess_ind');
  assert.equal(indDone.score, 68);
  assert.equal(indDone.delta, 26);
  const indPending = result.progress.independent.find((item) => item.sessionId === 'sess_pending');
  assert.equal(indPending.score, null);
  assert.equal(indPending.delta, null);
  assert.equal(result.progress.delta, 26, '只取已评分的 independent 尝试');
  assert.equal(result.progress.excluded.length, 2);
  assert.deepEqual(
    result.progress.excluded.map((item) => item.mode).sort(),
    ['after_example', 'hinted']
  );
  for (const ex of result.progress.excluded) {
    assert.ok(ex.id);
    assert.ok(ex.reason && ex.reason.length > 0);
  }
  const normalAttempts = result.attempts.filter((a) => a.attemptMode === 'independent');
  assert.equal(normalAttempts.length, 2);
  // attempts 详情保留了提示/示范显式记录
  const hintAttempt = result.attempts.find((a) => a.sessionId === 'sess_hint');
  assert.equal(hintAttempt.hintsCount, 1);
  assert.equal(hintAttempt.assisted, true);
  const exAttempt = result.attempts.find((a) => a.sessionId === 'sess_ex');
  assert.equal(exAttempt.exampleViewed, true);
});

test('listRetryAttempts：旧数据无索引/无 attempts 字段时从复练会话补全；显式 0 与无效基线', () => {
  const originalQuestion = makeOriginal().questions[0];
  const scopeKey = buildRetryScopeKey({ jobId: 'job_a', resumeSnapshot: SNAPSHOT, question: originalQuestion });
  const legacy = makeOriginal();
  delete legacy.attempts;
  const sessions = [makeAttemptSession({ id: 'sess_legacy', scopeKey, attemptMode: 'independent', score: 70 })];
  const result = listRetryAttempts({ originalSession: legacy, originalQuestion, attemptSessions: sessions });
  assert.equal(result.attempts.length, 1);
  assert.equal(result.attempts[0].sessionId, 'sess_legacy');
  assert.equal(result.progress.independent[0].delta, 28);

  // 显式 0 基线保留，不被当成缺失
  const zeroQuestion = {
    ...originalQuestion,
    evaluation: { status: 'scored', score: 0, dimensions: { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 } }
  };
  const zeroOriginal = makeOriginal({ attempts: [] });
  const zeroResult = listRetryAttempts({
    originalSession: zeroOriginal,
    originalQuestion: zeroQuestion,
    attemptSessions: [makeAttemptSession({ id: 'sess_zero', scopeKey, attemptMode: 'independent', score: 12 })]
  });
  assert.deepEqual(zeroResult.progress.baseline, { score: 0, status: 'scored' });
  assert.equal(zeroResult.progress.delta, 12);

  // 无效基线（无内容分）→ delta 为空，不伪造 0 分
  const invalidQuestion = {
    ...originalQuestion,
    evaluation: { status: 'invalid_answer', score: null, dimensions: null }
  };
  const invalidResult = listRetryAttempts({
    originalSession: makeOriginal({ attempts: [] }),
    originalQuestion: invalidQuestion,
    attemptSessions: [makeAttemptSession({ id: 'sess_invalid', scopeKey, attemptMode: 'independent', score: 66 })]
  });
  assert.deepEqual(invalidResult.progress.baseline, { score: null, status: 'invalid_answer' });
  assert.equal(invalidResult.progress.independent[0].delta, null);
  assert.equal(invalidResult.progress.delta, null);

  // 完全没有尝试
  const emptyResult = listRetryAttempts({ originalSession: makeOriginal({ attempts: [] }), originalQuestion, attemptSessions: [] });
  assert.equal(emptyResult.attempts.length, 0);
  assert.deepEqual(emptyResult.progress.independent, []);
  assert.deepEqual(emptyResult.progress.excluded, []);
  assert.equal(emptyResult.progress.delta, null);
});

test('listRetryAttempts：不同简历版本/隔离键互不串写', () => {
  const originalQuestion = makeOriginal().questions[0];
  const scopeV3 = buildRetryScopeKey({ jobId: 'job_a', resumeSnapshot: SNAPSHOT, question: originalQuestion });
  const snapshotV5 = {
    resumeId: 'res_v5',
    name: '练习版 V5',
    content: { ...SNAPSHOT.content, items: [{ id: 'item_5', type: 'project', title: 'V5 项目' }] },
    lockedAt: SNAPSHOT.lockedAt
  };
  const scopeV5 = buildRetryScopeKey({ jobId: 'job_a', resumeSnapshot: snapshotV5, question: originalQuestion });
  assert.notEqual(scopeV3, scopeV5);

  const original = makeOriginal({
    attempts: [
      { id: 'att_v3', questionId: 'q_low', sessionId: 'sess_v3', attemptMode: 'independent', status: 'pending', score: null, retryScopeKey: scopeV3, createdAt: '2026-12-25T02:00:00.000Z' },
      { id: 'att_v5', questionId: 'q_low', sessionId: 'sess_v5', attemptMode: 'independent', status: 'pending', score: null, retryScopeKey: scopeV5, createdAt: '2026-12-25T02:10:00.000Z' }
    ]
  });
  const sessions = [
    makeAttemptSession({ id: 'sess_v3', scopeKey: scopeV3, attemptMode: 'independent', score: 68 }),
    makeAttemptSession({ id: 'sess_v5', scopeKey: scopeV5, attemptMode: 'independent', score: 90 })
  ];
  const v3Result = listRetryAttempts({
    originalSession: original,
    originalQuestion,
    attemptSessions: sessions,
    scopeKey: scopeV3
  });
  assert.deepEqual(v3Result.attempts.map((a) => a.sessionId), ['sess_v3']);
  assert.equal(v3Result.progress.delta, 26);

  const v5Result = listRetryAttempts({
    originalSession: original,
    originalQuestion,
    attemptSessions: sessions,
    scopeKey: scopeV5
  });
  assert.deepEqual(v5Result.attempts.map((a) => a.sessionId), ['sess_v5']);
  assert.equal(v5Result.progress.delta, 48);
});

test('practice view：复练入口仅已答题显示；模式字段/原题对照/仅独立对比渲染且有明确标注', () => {
  const interview = {
    id: 'itv_practice_ui',
    mode: 'practice',
    attemptMode: 'hinted',
    constraint: '如果研发资源减半，你会怎么调整？',
    questions: [
      { id: 'q_done', text: '已答题', answeredAt: '2026-12-25T09:00:00.000Z' },
      { id: 'q_todo', text: '未答题', answeredAt: null }
    ],
    retryQuestion: {
      questionId: 'q_done',
      text: '请结合项目说明你的判断依据。',
      kind: 'resume',
      answer: '我负责过一个 AI 客服项目，做了很多优化。',
      evaluation: { status: 'scored', score: 42, improvedAnswer: '不应在对照面板提前展示的示范' }
    }
  };
  const entry = renderPracticeEntry({ interview, questionId: 'q_done' });
  assert.ok(entry.includes('data-testid="practice-entry"'));
  assert.ok(entry.includes('data-question-id="q_done"'));
  assert.equal(renderPracticeEntry({ interview, questionId: 'q_todo' }), '');
  assert.equal(renderPracticeEntry({ interview: { id: 'x', questions: [] }, questionId: 'q' }), '');

  const fields = renderAttemptModeFields({
    questionId: 'q_done',
    attemptMode: 'hinted',
    constraint: '如果研发资源减半，你会怎么调整？',
    hintText: '按 STAR 结构补充量化结果'
  });
  assert.ok(fields.includes('data-testid="attempt-mode"'));
  assert.ok(fields.includes('data-testid="attempt-constraint"'));
  assert.ok(fields.includes('data-testid="attempt-hint-text"'));
  assert.ok(fields.includes('data-testid="attempt-example-text"'));
  assert.ok(fields.includes('value="hinted" selected'));
  assert.ok(fields.includes('如果研发资源减半'));
  assert.ok(fields.includes('不计入独立进步对比'));

  const origin = renderRetryQuestionPanel({ interview });
  assert.ok(origin.includes('data-testid="retry-question-panel"'));
  assert.ok(origin.includes('原题对照'));
  assert.ok(origin.includes('提示后作答'));
  assert.ok(origin.includes('42'));
  assert.ok(origin.includes('我负责过一个 AI 客服项目'));
  assert.ok(!origin.includes('不应在对照面板提前展示的示范'), '未显式获取示范前不展示参考回答');
  assert.ok(origin.includes('如果研发资源减半'));

  const compare = renderAttemptComparison({
    progress: {
      baseline: { score: 42, status: 'scored' },
      independent: [{ attemptId: 'att_1', sessionId: 'itv_p1', score: 68, status: 'scored', delta: 26 }],
      excluded: [{ id: 'att_2', mode: 'hinted', reason: '使用了提示（提示后作答）' }],
      delta: 26,
      label: '仅对比独立作答（未看提示/示范）'
    },
    attempts: [
      { attemptId: 'att_1', sessionId: 'itv_p1', attemptMode: 'independent', status: 'scored', score: 68 },
      { attemptId: 'att_2', sessionId: 'itv_p2', attemptMode: 'hinted', status: 'scored', score: 78 }
    ]
  });
  assert.ok(compare.includes('data-testid="attempt-progress"'));
  assert.ok(compare.includes('仅对比独立作答（未看提示/示范）'));
  assert.ok(compare.includes('data-testid="attempt-independent-list"'));
  assert.ok(compare.includes('+26 分'));
  assert.ok(compare.includes('不计入对比'));
  assert.ok(compare.includes('提示后作答'));

  // 无独立作答时明确提示，不伪造进步
  const noIndependent = renderAttemptComparison({
    progress: {
      baseline: { score: 42, status: 'scored' },
      independent: [],
      excluded: [{ id: 'att_x', mode: 'after_example', reason: '查看了示范（看示范后作答）' }],
      delta: null,
      label: '仅对比独立作答（未看提示/示范）'
    }
  });
  assert.ok(noIndependent.includes('data-testid="attempt-independent-empty"'));
  assert.ok(noIndependent.includes('暂无独立作答对比'));
  // HTML 转义
  const escaped = renderAttemptModeFields({ questionId: '"><script>', constraint: '<img src=x>' });
  assert.ok(!escaped.includes('<script>'));
  assert.ok(escaped.includes('&lt;img src=x&gt;'));
});

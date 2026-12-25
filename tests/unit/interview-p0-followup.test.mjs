import test from 'node:test';
import assert from 'node:assert/strict';

import { handlers } from '../../packages/ai/mock/index.mjs';
import {
  FOLLOWUP_DEFAULTS,
  normalizeFollowUpText,
  evaluateFollowUpStop,
  decideNextP0,
} from '../../packages/interview/p0-followup.mjs';

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function mockAI() {
  const calls = [];
  return {
    calls,
    getStatus: () => ({ mode: 'mock', hasKey: false }),
    chat: async ({ task, payload, system, user }) => {
      calls.push({ task, payload: clone(payload), system, user });
      const handler = handlers[task];
      assert.equal(typeof handler, 'function', `缺少 mock handler: ${task}`);
      return clone(handler(clone(payload)));
    },
  };
}

const ANSWER_B =
  '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。具体技术细节我记不太清了，反正体验提升挺明显的。';
const ANSWER_E =
  '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。';
const ANSWER_NEW =
  '具体是我按高频问题分 5 类做意图识别，Top1 命中率从 58% 提升到 76%。';

const PLANNED = [
  { text: '题目一', kind: 'opening' },
  { text: '题目二', kind: 'technical' },
  { text: '题目三', kind: 'behavior' },
  { text: '题目四', kind: 'job' },
  { text: '题目五', kind: 'resume' },
];

const SCORED_EVAL = {
  status: 'scored',
  score: 42,
  dimensions: { content: 48, structure: 40, evidence: 25, depth: 32, clarity: 55 },
  evidence: [{ quote: '做了很多优化', start: 8, end: 14 }],
  quote: { text: '做了很多优化', start: 8, end: 14 },
  quotedPhrase: '做了很多优化',
  feedback: '回答缺少具体动作和指标。',
  improvements: ['补充具体优化动作与前后指标'],
};

const Q0 = { id: 'q0', rootId: 'q0', index: 0, text: '题目一', kind: 'opening', isFollowUp: false };
const Q0_ANSWERED = {
  id: 'q0',
  rootId: 'q0',
  question: '题目一',
  text: '题目一',
  kind: 'opening',
  isFollowUp: false,
  answer: ANSWER_B,
  score: 42,
};
const F1 = { id: 'f1', rootId: 'q0', index: 1, text: '追问一', kind: 'opening', isFollowUp: true };

test('p0-followup：FOLLOWUP_DEFAULTS 与 normalizeFollowUpText 约束', () => {
  assert.deepEqual(FOLLOWUP_DEFAULTS, {
    maxDepthPerQuestion: 1,
    maxTotalFollowUps: 3,
    maxNoNewInfoStreak: 1,
    maxQuestionsOffset: 3,
  });
  assert.equal(normalizeFollowUpText('  你说的优化\n具体改了什么？  '), '你说的优化 具体改了什么？');
  assert.equal(normalizeFollowUpText({ text: '你个人负责哪一部分？' }), '你个人负责哪一部分？');
  assert.equal(normalizeFollowUpText({ question: '结果数字是多少？' }), '结果数字是多少？');
  assert.equal(normalizeFollowUpText('   '), null);
  assert.equal(normalizeFollowUpText(null), null);
  assert.equal(normalizeFollowUpText(undefined), null);
  const long = normalizeFollowUpText('问'.repeat(200));
  assert.equal(long.length, 120);
});

test('p0-followup：evaluateFollowUpStop 停止条件优先级（skipped/invalid/not_scored/no_new_info/depth/total/max_questions/answered_enough）', () => {
  const followUp = '你说的优化具体改了什么？';
  const base = {
    question: Q0,
    history: [],
    answer: ANSWER_B,
    evaluation: SCORED_EVAL,
    followUp,
    askedCount: 1,
    planned: PLANNED,
    followUpCount: 0,
  };

  // 1) skipped
  const skipped = evaluateFollowUpStop({
    ...base,
    question: { ...Q0, skipped: true },
    evaluation: { ...SCORED_EVAL, status: 'skipped', score: null, dimensions: null },
    followUpCount: 3,
  });
  assert.equal(skipped.shouldFollowUp, false);
  assert.equal(skipped.stopReason, 'skipped');
  assert.equal(skipped.totalAfter, 3);

  // 2) invalid_answer（即使有分数/已到深度也优先）
  const invalid = evaluateFollowUpStop({
    ...base,
    question: F1,
    history: [Q0_ANSWERED],
    evaluation: { status: 'invalid_answer', score: null, dimensions: null },
    followUpCount: 3,
  });
  assert.equal(invalid.shouldFollowUp, false);
  assert.equal(invalid.stopReason, 'invalid_answer');
  assert.equal(invalid.depth, 1);

  // 3) scoring_failed / not_assessed → not_scored
  for (const status of ['scoring_failed', 'not_assessed']) {
    const r = evaluateFollowUpStop({ ...base, evaluation: { status, score: null, dimensions: null } });
    assert.equal(r.shouldFollowUp, false);
    assert.equal(r.stopReason, 'not_scored', status);
  }

  // 4) depth_limit：P0 默认同题最多 1 层追问，当前题已是追问层 → 停
  const depth = evaluateFollowUpStop({
    ...base,
    question: F1,
    history: [Q0_ANSWERED],
    answer: ANSWER_NEW,
    askedCount: 2,
    followUpCount: 1,
  });
  assert.equal(depth.shouldFollowUp, false);
  assert.equal(depth.stopReason, 'depth_limit');
  assert.equal(depth.depth, 1);

  // 5) total_limit：全场已用 3 次追问 → 停
  const total = evaluateFollowUpStop({ ...base, followUpCount: 3 });
  assert.equal(total.shouldFollowUp, false);
  assert.equal(total.stopReason, 'total_limit');

  // 6) no_new_info：把同题深度放宽到 2 后，追问回答与父回答相比无新信息 → 停
  const noNew = evaluateFollowUpStop({
    ...base,
    question: F1,
    history: [Q0_ANSWERED],
    answer: ANSWER_E,
    askedCount: 2,
    followUpCount: 1,
    options: { maxDepthPerQuestion: 2 },
  });
  assert.equal(noNew.shouldFollowUp, false);
  assert.equal(noNew.stopReason, 'no_new_info');

  // 同条件下回答有新信息 → 允许继续追问
  const withNew = evaluateFollowUpStop({
    ...base,
    question: F1,
    history: [Q0_ANSWERED],
    answer: ANSWER_NEW,
    askedCount: 2,
    followUpCount: 1,
    options: { maxDepthPerQuestion: 2 },
  });
  assert.equal(withNew.shouldFollowUp, true);
  assert.equal(withNew.stopReason, null);
  assert.equal(withNew.totalAfter, 2);
  assert.equal(withNew.evidenceFrom, '做了很多优化');

  // 7) max_questions：planned=5 → 上限 8；已答 8 题时不能再追加第 9 题
  const maxQ = evaluateFollowUpStop({ ...base, askedCount: 8 });
  assert.equal(maxQ.shouldFollowUp, false);
  assert.equal(maxQ.stopReason, 'max_questions');
  const maxQNoPlanned = evaluateFollowUpStop({ ...base, askedCount: 6, planned: [] });
  assert.equal(maxQNoPlanned.stopReason, 'max_questions');

  // 8) answered_enough：追问为空/无效/重复原题/重复历史追问 → 停
  for (const fu of [null, '', '   ', Q0.text]) {
    const r = evaluateFollowUpStop({ ...base, followUp: fu });
    assert.equal(r.shouldFollowUp, false, `followUp=${String(fu)}`);
    assert.equal(r.stopReason, 'answered_enough');
  }
  const dupHistory = evaluateFollowUpStop({
    ...base,
    question: F1,
    history: [Q0_ANSWERED, { ...Q0_ANSWERED, id: 'f0', isFollowUp: true, rootId: 'q0', question: followUp, text: followUp, answer: '上次回答' }],
    answer: ANSWER_NEW,
    askedCount: 3,
    followUpCount: 1,
    options: { maxDepthPerQuestion: 3 },
  });
  assert.equal(dupHistory.shouldFollowUp, false);
  assert.equal(dupHistory.stopReason, 'answered_enough');

  // 9) 正常追问
  const ok = evaluateFollowUpStop(base);
  assert.equal(ok.shouldFollowUp, true);
  assert.equal(ok.stopReason, null);
  assert.equal(ok.depth, 0);
  assert.equal(ok.totalAfter, 1);
  assert.equal(ok.fu, followUp);
  assert.equal(ok.evidenceFrom, '做了很多优化');
});

test('p0-followup：旧 evaluation 无 status 的历史兼容（有有限 score 按 scored，无分数按 not_scored）', () => {
  const base = {
    question: Q0,
    history: [],
    answer: ANSWER_B,
    followUp: '能再具体说说吗？',
    askedCount: 1,
    planned: PLANNED,
    followUpCount: 0,
  };
  const legacy = evaluateFollowUpStop({
    ...base,
    evaluation: { score: 70, dimensions: { content: 70, structure: 70, evidence: 70, depth: 70, clarity: 70 } },
  });
  assert.equal(legacy.shouldFollowUp, true);
  assert.equal(legacy.stopReason, null);

  const legacyNoScore = evaluateFollowUpStop({
    ...base,
    evaluation: { feedback: '缺少评分' },
  });
  assert.equal(legacyNoScore.shouldFollowUp, false);
  assert.equal(legacyNoScore.stopReason, 'not_scored');

  const noEvaluation = evaluateFollowUpStop({ ...base, evaluation: null });
  assert.equal(noEvaluation.shouldFollowUp, false);
  assert.equal(noEvaluation.stopReason, 'not_scored');
});

test('p0-followup：decideNextP0 追问时直接返回追问（不调 AI）并产出 followUpDecision', async () => {
  const ai = mockAI();
  const at = '2026-12-25T00:00:00.000Z';
  const evaluation = clone(SCORED_EVAL);
  const res = await decideNextP0({
    ai,
    job: { id: 'job_ai_1', title: 'AI 产品经理', company: '星河科技' },
    resume: null,
    style: 'standard',
    question: Q0,
    answer: ANSWER_B,
    evaluation,
    history: [],
    askedCount: 1,
    planned: PLANNED,
    followUp: '  你说的优化\n具体改了什么？ ',
    followUpCount: 0,
    at,
  });
  assert.equal(ai.calls.length, 0, '追问时不应调用 interview.next');
  assert.equal(res.isFollowUp, true);
  assert.equal(res.stopReason, null);
  assert.equal(res.question.text, '你说的优化 具体改了什么？');
  assert.equal(res.question.kind, 'opening');
  assert.equal(res.question.isFollowUp, true);
  assert.equal(res.question.rootId, 'q0');
  assert.deepEqual(res.followUpDecision, {
    shouldFollowUp: true,
    stopReason: null,
    budget: { sameQuestionFollowUps: 0, totalFollowUps: 0, maxSameQuestion: 1, maxTotal: 3 },
    at,
    evidenceFrom: '做了很多优化',
  });
  assert.deepEqual(evaluation, SCORED_EVAL, '追问不改变已存评分');
});

test('p0-followup：decideNextP0 无效/跳过/未评分不追问，转下一计划题（调用 interview.next）', async () => {
  const cases = [
    ['invalid_answer', { status: 'invalid_answer', score: null, dimensions: null }],
    ['scoring_failed', { status: 'scoring_failed', score: null, dimensions: null }],
    ['not_assessed', { status: 'not_assessed', score: null, dimensions: null }],
  ];
  for (const [label, evaluation] of cases) {
    const ai = mockAI();
    const res = await decideNextP0({
      ai,
      job: { id: 'job_ai_1', title: 'AI 产品经理', company: '星河科技' },
      question: Q0,
      answer: ANSWER_B,
      evaluation,
      history: [],
      askedCount: 1,
      planned: PLANNED,
      followUp: '你说的优化具体改了什么？',
      followUpCount: 0,
    });
    assert.equal(res.isFollowUp, false, label);
    assert.equal(res.stopReason, label === 'invalid_answer' ? 'invalid_answer' : 'not_scored', label);
    assert.equal(res.followUpDecision.shouldFollowUp, false);
    assert.equal(res.question.text, '题目二', '无效/未评分题应直接进入下一计划题');
    assert.equal(ai.calls.length, 1);
    assert.equal(ai.calls[0].task, 'interview.next');
    assert.equal(ai.calls[0].payload.followUp, undefined);
  }

  // 跳过题
  const skipAI = mockAI();
  const skippedRes = await decideNextP0({
    ai: skipAI,
    question: { ...Q0, skipped: true },
    answer: '',
    evaluation: { status: 'skipped', score: null, dimensions: null },
    history: [],
    askedCount: 1,
    planned: PLANNED,
    followUp: '还继续吗？',
    followUpCount: 0,
  });
  assert.equal(skippedRes.stopReason, 'skipped');
  assert.equal(skippedRes.isFollowUp, false);
  assert.equal(skippedRes.question.text, '题目二');
});

test('p0-followup：decideNextP0 深度/全场/无新信息/题数上限停止并记录 stopReason', async () => {
  // 深度上限：追问回答后再给 followUp 也不追问
  const aiDepth = mockAI();
  const depthRes = await decideNextP0({
    ai: aiDepth,
    job: { id: 'job_ai_1', title: 'AI 产品经理', company: '星河科技' },
    question: F1,
    answer: ANSWER_NEW,
    evaluation: SCORED_EVAL,
    history: [Q0_ANSWERED],
    askedCount: 2,
    planned: PLANNED,
    followUp: '再追问一层？',
    followUpCount: 1,
  });
  assert.equal(depthRes.isFollowUp, false);
  assert.equal(depthRes.stopReason, 'depth_limit');
  assert.equal(depthRes.followUpDecision.stopReason, 'depth_limit');
  assert.deepEqual(depthRes.followUpDecision.budget, {
    sameQuestionFollowUps: 1,
    totalFollowUps: 1,
    maxSameQuestion: 1,
    maxTotal: 3,
  });
  assert.equal(depthRes.question.text, '题目二');
  assert.equal(aiDepth.calls.length, 1);

  // 无新信息：同题深度放宽到 2 时命中 no_new_info
  const aiNoNew = mockAI();
  const noNewRes = await decideNextP0({
    ai: aiNoNew,
    job: { id: 'job_ai_1', title: 'AI 产品经理', company: '星河科技' },
    question: F1,
    answer: ANSWER_E,
    evaluation: SCORED_EVAL,
    history: [Q0_ANSWERED],
    askedCount: 2,
    planned: PLANNED,
    followUp: '还有补充吗？',
    followUpCount: 1,
    options: { maxDepthPerQuestion: 2 },
  });
  assert.equal(noNewRes.isFollowUp, false);
  assert.equal(noNewRes.stopReason, 'no_new_info');
  assert.equal(noNewRes.question.text, '题目二');

  // 全场追问上限：已用 3 次
  const aiTotal = mockAI();
  const totalRes = await decideNextP0({
    ai: aiTotal,
    question: Q0,
    answer: ANSWER_B,
    evaluation: SCORED_EVAL,
    history: [],
    askedCount: 1,
    planned: PLANNED,
    followUp: '你说的优化具体改了什么？',
    followUpCount: 3,
  });
  assert.equal(totalRes.stopReason, 'total_limit');
  assert.equal(totalRes.followUpDecision.stopReason, 'total_limit');

  // 题数上限：不调 AI、不追问
  const aiMax = mockAI();
  const maxRes = await decideNextP0({
    ai: aiMax,
    question: Q0,
    answer: ANSWER_B,
    evaluation: SCORED_EVAL,
    history: [],
    askedCount: 8,
    planned: PLANNED,
    followUp: '你说的优化具体改了什么？',
    followUpCount: 0,
  });
  assert.equal(maxRes.isFollowUp, false);
  assert.equal(maxRes.question, null);
  assert.equal(maxRes.stopReason, 'max_questions');
  assert.equal(aiMax.calls.length, 0);

  // 回答充分（无 followUp）→ answered_enough，转下一题
  const aiEnough = mockAI();
  const enoughRes = await decideNextP0({
    ai: aiEnough,
    job: { id: 'job_ai_1', title: 'AI 产品经理', company: '星河科技' },
    question: Q0,
    answer: ANSWER_B,
    evaluation: SCORED_EVAL,
    history: [],
    askedCount: 1,
    planned: PLANNED,
    followUp: null,
    followUpCount: 0,
  });
  assert.equal(enoughRes.isFollowUp, false);
  assert.equal(enoughRes.stopReason, 'answered_enough');
  assert.equal(enoughRes.question.text, '题目二');
});

test('p0-followup：验收 E 连续输入——空泛追问一次、追问无新信息即停、连续 3 次追问后全场封顶', async () => {
  const job = { id: 'job_ai_1', title: 'AI 产品经理', company: '星河科技' };
  // 第 1 轮：空泛回答 B → 生成 1 条针对缺口的追问
  const ai = mockAI();
  const step1 = await decideNextP0({
    ai,
    job,
    question: Q0,
    answer: ANSWER_B,
    evaluation: SCORED_EVAL,
    history: [],
    askedCount: 1,
    planned: PLANNED,
    followUp: '你说的优化具体改了什么？前后指标是多少？',
    followUpCount: 0,
  });
  assert.equal(step1.isFollowUp, true);
  assert.equal(step1.stopReason, null);
  assert.equal(step1.followUpDecision.budget.totalFollowUps, 0);
  assert.equal(ai.calls.length, 0);
  const followUpCountAfter1 = step1.isFollowUp ? 1 : 0;
  assert.equal(followUpCountAfter1, 1);

  // 第 2 轮：对追问回答 E（无新信息）→ 默认同题 1 层深度下显式记录 no_new_info（W5 裁决：no_new_info 先于 depth_limit）
  const f1 = { id: 'f1', rootId: 'q0', text: step1.question.text, kind: 'opening', isFollowUp: true };
  const step2 = await decideNextP0({
    ai,
    job,
    question: f1,
    answer: ANSWER_E,
    evaluation: SCORED_EVAL,
    history: [Q0_ANSWERED],
    askedCount: 2,
    planned: PLANNED,
    followUp: '还有更具体的数据吗？',
    followUpCount: followUpCountAfter1,
  });
  assert.equal(step2.isFollowUp, false);
  assert.equal(step2.stopReason, 'no_new_info', '追问回答无新信息时显式记录 no_new_info');
  assert.equal(step2.followUpDecision.shouldFollowUp, false);
  assert.equal(step2.question.text, '题目二');

  // 同样输入在放宽深度时仍记录 no_new_info
  const step2b = await decideNextP0({
    ai,
    job,
    question: f1,
    answer: ANSWER_E,
    evaluation: SCORED_EVAL,
    history: [Q0_ANSWERED],
    askedCount: 2,
    planned: PLANNED,
    followUp: '还有更具体的数据吗？',
    followUpCount: followUpCountAfter1,
    options: { maxDepthPerQuestion: 2 },
  });
  assert.equal(step2b.stopReason, 'no_new_info');

  // 全场追问封顶：连续 3 个主问题各追问 1 次后，第 4 次不再追问
  let followUpCount = 0;
  for (let i = 0; i < 3; i += 1) {
    const res = await decideNextP0({
      ai,
      job,
      question: Q0,
      answer: ANSWER_B,
      evaluation: SCORED_EVAL,
      history: [],
      askedCount: 1,
      planned: PLANNED,
      followUp: '你说的优化具体改了什么？',
      followUpCount,
    });
    assert.equal(res.isFollowUp, true, `第 ${i + 1} 次追问应允许`);
    followUpCount += 1;
    assert.equal(res.followUpDecision.budget.totalFollowUps, i);
  }
  assert.equal(followUpCount, 3);
  const fourth = await decideNextP0({
    ai,
    job,
    question: Q0,
    answer: ANSWER_B,
    evaluation: SCORED_EVAL,
    history: [],
    askedCount: 1,
    planned: PLANNED,
    followUp: '你说的优化具体改了什么？',
    followUpCount,
  });
  assert.equal(fourth.isFollowUp, false);
  assert.equal(fourth.stopReason, 'total_limit');
  assert.equal(fourth.followUpDecision.stopReason, 'total_limit');
});

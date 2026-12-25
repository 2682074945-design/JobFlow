import test from 'node:test';
import assert from 'node:assert/strict';

import {
  evaluationStatusOf,
  aggregateQuestionsP0,
  buildLocalReportPartsP0,
  buildReportP0,
  normalizeStoredReport,
  buildEvidenceLookup,
  reportConsistentWithQuestions,
} from '../../packages/interview/p0-report.mjs';
import { handlers } from '../../packages/ai/mock/interview.mjs';
import { aggregateQuestions, buildReport } from '../../packages/interview/engine.mjs';

const C_ANSWER =
  '上份实习我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%；我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底；上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%，日咨询约 2000 次；代价是长尾问题命中率降了约 3 个百分点，所以保留人工入口。';

function qScored(id, score, dims, extra = {}) {
  return {
    id,
    index: 0,
    text: `题目 ${id}`,
    kind: 'technical',
    answer: C_ANSWER,
    answeredAt: '2026-12-25T01:00:00.000Z',
    evaluation: {
      status: 'scored',
      score,
      dimensions: dims,
      feedback: '回答引用了具体证据。',
      strengths: ['有证据'],
      improvements: ['补口径'],
      improvedAnswer: '保持。',
      evidence: [{ quote: 'Top1 命中率 58%→76%', start: C_ANSWER.indexOf('Top1 命中率 58%→76%'), end: C_ANSWER.indexOf('Top1 命中率 58%→76%') + 'Top1 命中率 58%→76%'.length }],
      quote: { text: 'Top1 命中率 58%→76%', start: C_ANSWER.indexOf('Top1 命中率 58%→76%'), end: C_ANSWER.indexOf('Top1 命中率 58%→76%') + 'Top1 命中率 58%→76%'.length },
      quotedPhrase: 'Top1 命中率 58%→76%',
      coverage: [{ requirement: '指标验证', status: 'covered', quote: 'Top1 命中率 58%→76%' }],
      ...extra,
    },
  };
}

function qStatus(id, status, extra = {}) {
  return {
    id,
    index: 1,
    text: `题目 ${id}`,
    kind: 'behavior',
    answer: '回答内容',
    answeredAt: '2026-12-25T01:01:00.000Z',
    evaluation: {
      status,
      score: null,
      dimensions: null,
      feedback: status === 'invalid_answer' ? '未有效作答' : '待评价',
      evidence: [],
      quote: null,
      coverage: [],
      ...extra,
    },
  };
}

test('P0 evaluationStatusOf：status 优先，旧评分无 status 按有限 score 推断', () => {
  assert.equal(evaluationStatusOf(null), null);
  assert.equal(evaluationStatusOf({ status: 'scored', score: 0 }), 'scored');
  assert.equal(evaluationStatusOf({ status: 'invalid_answer', score: null }), 'invalid_answer');
  assert.equal(evaluationStatusOf({ status: 'scoring_failed', score: null }), 'scoring_failed');
  // 旧数据：无 status，有有限 score → scored（旧版评分）
  assert.equal(evaluationStatusOf({ score: 66, dimensions: {} }), 'scored');
  assert.equal(evaluationStatusOf({ score: 0 }), 'scored');
  // 旧数据无 score → not_assessed
  assert.equal(evaluationStatusOf({ score: null }), 'not_assessed');
  assert.equal(evaluationStatusOf({}), 'not_assessed');
});

test('P0 aggregateQuestionsP0：完成度与表现分离，只聚合 scored，无 scored 为 null', () => {
  const dims = { content: 80, structure: 70, evidence: 90, depth: 60, clarity: 75 };
  const questions = [
    qScored('q1', 0, { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 }),
    qScored('q2', 80, dims),
    qStatus('q3', 'invalid_answer'),
    qStatus('q4', 'skipped', { skipped: true }),
    qStatus('q5', 'scoring_failed'),
    qStatus('q6', 'not_assessed'),
    { id: 'q7', index: 6, text: '未作答', kind: 'job', answer: '', answeredAt: null, evaluation: null },
  ];
  const { completion, performance } = aggregateQuestionsP0(questions);
  assert.equal(completion.total, 7);
  assert.equal(completion.planned, 7);
  assert.equal(completion.answered, 6);
  assert.equal(completion.valid, 4); // scored 2 + pending 1 + not_assessed 1
  assert.equal(completion.scored, 2);
  assert.equal(completion.invalid, 1);
  assert.equal(completion.skipped, 1);
  assert.equal(completion.pending, 1);
  assert.equal(completion.notAssessed, 1);
  assert.equal(completion.completionRate, Math.round((6 / 7) * 100));
  // 显式 0 分计入表现：(0 + 80) / 2 = 40
  assert.equal(performance.scoredCount, 2);
  assert.equal(performance.overallScore, 40);
  assert.equal(performance.dimensions.content, 40);
  assert.equal(performance.dimensions.evidence, 45);
  assert.equal(performance.excludedCount, 4);
  assert.equal(performance.basis, 'scored_only');

  // 无 scored → overallScore/dimensions 为 null
  const none = aggregateQuestionsP0([qStatus('a', 'invalid_answer'), qStatus('b', 'scoring_failed')]);
  assert.equal(none.performance.scoredCount, 0);
  assert.equal(none.performance.overallScore, null);
  assert.equal(none.performance.dimensions, null);
  assert.equal(none.completion.pending, 1);
  assert.equal(none.completion.invalid, 1);

  // 旧 evaluation 无 status → 按 scored 旧版评分计入
  const legacy = aggregateQuestionsP0([
    {
      id: 'l1',
      answeredAt: '2026-01-01T00:00:00.000Z',
      evaluation: { score: 66, dimensions: { content: 68, structure: 64, evidence: 62, depth: 65, clarity: 72 } },
    },
  ]);
  assert.equal(legacy.completion.scored, 1);
  assert.equal(legacy.performance.overallScore, 66);
  assert.equal(legacy.performance.dimensions.content, 68);

  // engine.aggregateQuestions 兼容包装
  const wrapped = aggregateQuestions(questions);
  assert.equal(wrapped.count, 2);
  assert.equal(wrapped.scoredCount, 2);
  assert.equal(wrapped.overallScore, 40);
  assert.equal(wrapped.dimensions.evidence, 45);
});

test('P0 buildReportP0：只采信本地聚合，perQuestion/coverage/证据可核对，nextPractice 优先原题', async () => {
  const dims = { content: 80, structure: 70, evidence: 90, depth: 60, clarity: 75 };
  const questions = [
    { ...qScored('q1', 42, { content: 48, structure: 40, evidence: 25, depth: 32, clarity: 55 }), text: '空泛题原文', index: 0 },
    { ...qScored('q2', 82, dims), text: '有证据题原文', index: 1 },
    qStatus('q3', 'invalid_answer'),
    qStatus('q4', 'scoring_failed'),
  ];
  const ai = {
    chat: async () => ({
      report: {
        overallScore: 1,
        dimensions: { content: 1 },
        summary: 'AI 文字总结。',
        strengths: ['AI 亮点'],
        weaknesses: ['AI 待提升'],
        suggestions: ['AI 建议一', 'AI 建议二', 'AI 建议三'],
        nextPractice: ['AI 练习建议'],
      },
    }),
  };
  const report = await buildReportP0({
    ai,
    job: { title: 'AI 产品经理', company: '云杉科技' },
    resume: { name: '投递版 V3', content: {} },
    questions,
    reverses: [{ intent: 'growth' }, { intent: 'salary' }],
    at: '2026-12-25T02:00:00.000Z',
  });
  assert.equal(report.version, 'p0-2');
  assert.equal(report.legacy, false);
  // 数字来自本地聚合，不采信 AI
  assert.equal(report.overallScore, Math.round((42 + 82) / 2));
  assert.equal(report.performance.overallScore, 62);
  assert.equal(report.performance.scoredCount, 2);
  assert.equal(report.dimensions.content, Math.round((48 + 80) / 2));
  assert.equal(report.completion.answered, 4);
  assert.equal(report.completion.scored, 2);
  assert.equal(report.completion.invalid, 1);
  assert.equal(report.completion.pending, 1);
  assert.equal(report.completion.valid, 3);
  assert.equal(report.summary, 'AI 文字总结。');
  // nextPractice 优先原题文本
  assert.equal(report.nextPractice[0], '空泛题原文');
  assert.ok(report.nextPractice.includes('有证据题原文'));
  // perQuestion 与证据定位
  assert.equal(report.perQuestion.length, 4);
  const pq2 = report.perQuestion.find((x) => x.questionId === 'q2');
  assert.equal(pq2.status, 'scored');
  assert.equal(pq2.score, 82);
  assert.equal(pq2.quote.text, 'Top1 命中率 58%→76%');
  assert.equal(C_ANSWER.slice(pq2.quote.start, pq2.quote.end), pq2.quote.text);
  assert.equal(pq2.answerExcerpt.length <= 121, true);
  const pq3 = report.perQuestion.find((x) => x.questionId === 'q3');
  assert.equal(pq3.status, 'invalid_answer');
  assert.equal(pq3.score, null);
  assert.equal(pq3.dimensions, null);
  // coverage 单列聚合
  assert.equal(report.coverage.length, 1);
  assert.equal(report.coverage[0].requirement, '指标验证');
  assert.equal(report.coverage[0].status, 'covered');
  assert.ok(report.coverage[0].evidenceRefs.some((r) => r.questionId === 'q2'));
  // 反问卷数
  assert.equal(report.reverseSummary.count, 2);
  assert.equal(report.reverseSummary.intents.growth, 1);
  assert.equal(report.generatedAt, '2026-12-25T02:00:00.000Z');
  // 一致性校验
  assert.equal(reportConsistentWithQuestions(report, questions), true);
  const tampered = { ...report, performance: { ...report.performance, overallScore: 99 } };
  assert.equal(reportConsistentWithQuestions(tampered, questions), false);
  // 证据查询表
  const lookup = buildEvidenceLookup(report, questions);
  assert.equal(lookup instanceof Map, true);
  const hit = lookup.get('q2');
  assert.equal(hit.status, 'scored');
  assert.equal(hit.score, 82);
  assert.equal(hit.quote.text, 'Top1 命中率 58%→76%');
  assert.equal(lookup.get('q3').score, null);

  // 仅无效/待评价：无 scored → 综合分 null，本地文字不伪造 0 分
  const noScoreReport = await buildReportP0({
    ai: { chat: async () => ({ report: { summary: '', strengths: [], weaknesses: [], suggestions: [], nextPractice: [] } }) },
    questions: [qStatus('a', 'invalid_answer'), qStatus('b', 'scoring_failed')],
    at: '2026-12-25T03:00:00.000Z',
  });
  assert.equal(noScoreReport.overallScore, null);
  assert.equal(noScoreReport.dimensions, null);
  assert.equal(noScoreReport.performance.overallScore, null);
  assert.equal(noScoreReport.completion.scored, 0);
  assert.ok(noScoreReport.summary.includes('表现分留空'));
  assert.ok(noScoreReport.summary.includes('待评价 1 题'));
  assert.ok(noScoreReport.summary.includes('未有效作答 1 题'));
  assert.ok(noScoreReport.strengths.length >= 1);
  assert.ok(noScoreReport.suggestions.length >= 1);
  assert.ok(noScoreReport.nextPractice.length >= 2);
  assert.equal(reportConsistentWithQuestions(noScoreReport, [qStatus('a', 'invalid_answer'), qStatus('b', 'scoring_failed')]), true);

  // AI 失败时回退本地文字，数字仍本地聚合
  const fallback = await buildReportP0({
    ai: { chat: async () => { throw new Error('AI 超时'); } },
    questions: [qScored('s1', 70, dims)],
  });
  assert.equal(fallback.overallScore, 70);
  assert.ok(fallback.summary.includes('70'));
  assert.ok(fallback.nextPractice.length >= 2);
});

test('P0 normalizeStoredReport：旧报告标 legacy、不补 completion、不重算；新报告保留', () => {
  const oldReport = {
    overallScore: 73,
    dimensions: { content: 74, structure: 71, evidence: 70, depth: 72, clarity: 78 },
    summary: '旧版总结',
    strengths: ['优点'],
    weaknesses: ['不足'],
    suggestions: ['建议'],
    nextPractice: ['练习'],
  };
  const view = normalizeStoredReport(oldReport);
  assert.equal(view.legacy, true);
  assert.equal(view.version, 'legacy');
  assert.equal(view.completion, null);
  assert.equal(view.performance.overallScore, 73);
  assert.equal(view.performance.basis, 'legacy');
  assert.equal(view.performance.scoredCount, null);
  assert.equal(view.overallScore, 73);
  // 不修改原对象
  assert.equal(oldReport.legacy, undefined);
  assert.equal(oldReport.version, undefined);
  // legacy 报告一致性视为 true（不重算）
  assert.equal(reportConsistentWithQuestions(view, []), true);

  const newReport = { version: 'p0-2', legacy: false, overallScore: 62, dimensions: { content: 66 }, completion: { scored: 2 }, performance: { overallScore: 62, dimensions: { content: 66 }, scoredCount: 2 } };
  const newView = normalizeStoredReport(newReport);
  assert.equal(newView.legacy, false);
  assert.equal(newView.version, 'p0-2');
  assert.equal(newView.completion.scored, 2);
});

test('P0 mock interview.report 状态感知：只聚合 scored，无 scored 时 overallScore=null', () => {
  const dims = { content: 80, structure: 70, evidence: 90, depth: 60, clarity: 75 };
  const questions = [
    qScored('q1', 42, { content: 48, structure: 40, evidence: 25, depth: 32, clarity: 55 }),
    qScored('q2', 82, dims),
    qStatus('q3', 'invalid_answer'),
    qStatus('q4', 'scoring_failed'),
  ];
  const rep = handlers['interview.report']({ questions });
  assert.equal(rep.report.version, 'p0-2');
  assert.equal(rep.report.overallScore, 62);
  assert.equal(rep.report.completion.scored, 2);
  assert.equal(rep.report.completion.pending, 1);
  assert.equal(rep.report.perQuestion.length, 4);
  assert.ok(rep.report.perQuestion.find((x) => x.questionId === 'q2').evidence.length >= 1);

  const none = handlers['interview.report']({ questions: [qStatus('a', 'invalid_answer'), qStatus('b', 'scoring_failed')] });
  assert.equal(none.report.overallScore, null);
  assert.equal(none.report.dimensions, null);
  assert.equal(none.report.performance.overallScore, null);
  assert.equal(none.report.completion.scored, 0);
});

test('P0 engine.buildReport 兼容包装返回新报告字段', async () => {
  const dims = { content: 80, structure: 70, evidence: 90, depth: 60, clarity: 75 };
  const report = await buildReport({ ai: { chat: async () => ({}) }, questions: [qScored('q1', 80, dims)] });
  assert.equal(report.version, 'p0-2');
  assert.equal(report.overallScore, 80);
  assert.equal(report.completion.scored, 1);
  assert.equal(report.perQuestion.length, 1);
  const local = buildLocalReportPartsP0([qStatus('x', 'invalid_answer')]);
  assert.ok(local.summary.includes('表现分留空'));
  assert.ok(local.nextPractice.length >= 2);
});

test('P0 demo mock-backend：有效性闸门/B/C/D/报告/重评/复练/反问与字段保留', async () => {
  const B_ANSWER =
    '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。具体技术细节我记不太清了，反正体验提升挺明显的。';
  const { createMockBackend } = await import('../../web/lib/mock-backend.js');
  const { renderReportBodyHtml } = await import('../../web/lib/interview-report-view.js');
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
  };
  const backend = createMockBackend({ fetchDemoData: async () => null, storage });
  await backend.api('GET', '/state');
  const state = await backend.api('GET', '/state');
  // 演示种子保留旧格式会话，展示“旧版评分”
  const seedOld = state.interviews.find((it) => it.id === 'itv_seed_done');
  assert.ok(seedOld);
  assert.equal(seedOld.report.version, undefined);
  assert.equal(seedOld.questions[0].evaluation.status, undefined);
  assert.ok(renderReportBodyHtml({ interview: seedOld }).includes('data-testid="report-legacy-notice"'));

  // 创建新会话包含 P0 字段
  const created = await backend.api('POST', '/interviews', { durationMin: 15 });
  const itv = created.interview;
  assert.equal(itv.mode, 'real');
  assert.equal(itv.evaluationVersion, 2);
  assert.deepEqual(itv.reverse.items, []);
  assert.deepEqual(itv.attempts, []);

  // A 你好
  const a = await backend.api('POST', `/interviews/${itv.id}/answer`, { questionId: itv.questions[0].id, answer: '你好' });
  assert.equal(a.evaluation.status, 'invalid_answer');
  assert.equal(a.evaluation.score, null);
  assert.equal(a.evaluation.dimensions, null);
  assert.equal(a.followUpDecision.shouldFollowUp, false);
  assert.equal(a.followUpDecision.stopReason, 'invalid_answer');
  assert.equal(a.nextQuestion.isFollowUp, false);

  // B 空泛
  const itvB = (await backend.api('POST', '/interviews', { durationMin: 15 })).interview;
  const b = await backend.api('POST', `/interviews/${itvB.id}/answer`, { questionId: itvB.questions[0].id, answer: B_ANSWER });
  assert.equal(b.evaluation.status, 'scored');
  assert.equal(b.evaluation.score, 42);
  assert.deepEqual(b.evaluation.dimensions, { content: 48, structure: 40, evidence: 25, depth: 32, clarity: 55 });
  assert.equal(b.evaluation.evidence[0].quote, '做了很多优化');
  assert.equal(b.evaluation.quote.text, '做了很多优化');
  assert.equal(b.followUpDecision.shouldFollowUp, true);
  assert.equal(b.nextQuestion.isFollowUp, true);
  assert.ok(b.evaluation.improvedAnswer.includes('【请补充：真实指标】'));

  // C 有证据
  const itvC = (await backend.api('POST', '/interviews', { durationMin: 15 })).interview;
  const c = await backend.api('POST', `/interviews/${itvC.id}/answer`, { questionId: itvC.questions[0].id, answer: C_ANSWER });
  assert.equal(c.evaluation.status, 'scored');
  assert.equal(c.evaluation.score, 82);
  assert.deepEqual(c.evaluation.dimensions, { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 });
  assert.ok(c.evaluation.evidence.some((e) => e.quote === 'Top1 命中率 58%→76%'));
  assert.ok(c.evaluation.coverage.length >= 1);
  assert.equal(c.followUpDecision.shouldFollowUp, false);

  // D 触发词
  const itvD = (await backend.api('POST', '/interviews', { durationMin: 15 })).interview;
  const d = await backend.api('POST', `/interviews/${itvD.id}/answer`, { questionId: itvD.questions[0].id, answer: '我做过一个完整项目。【P0:缺分】' });
  assert.equal(d.evaluation.status, 'scoring_failed');
  assert.equal(d.evaluation.score, null);
  assert.equal(d.evaluation.retryable, true);
  assert.ok(d.evaluation.meta.rawResponse);
  assert.equal(d.followUpDecision.stopReason, 'not_scored');
  const zero = await backend.api('POST', '/interviews', { durationMin: 15 });
  const z = await backend.api('POST', `/interviews/${zero.interview.id}/answer`, { questionId: zero.interview.questions[0].id, answer: '我做过一个完整项目。【P0:零分】' });
  assert.equal(z.evaluation.status, 'scored');
  assert.equal(z.evaluation.score, 0);

  // 跳过
  const itvSkip = (await backend.api('POST', '/interviews', { durationMin: 15 })).interview;
  const s = await backend.api('POST', `/interviews/${itvSkip.id}/answer`, { questionId: itvSkip.questions[0].id, skipped: true });
  assert.equal(s.evaluation.status, 'skipped');
  assert.equal(s.followUpDecision.stopReason, 'skipped');

  // 报告：A invalid + B scored 42 + C scored 82 + D pending
  const itvR = (await backend.api('POST', '/interviews', { durationMin: 15 })).interview;
  const r1 = await backend.api('POST', `/interviews/${itvR.id}/answer`, { questionId: itvR.questions[0].id, answer: '你好' });
  const r2 = await backend.api('POST', `/interviews/${itvR.id}/answer`, { questionId: r1.nextQuestion.id, answer: B_ANSWER });
  const r3 = await backend.api('POST', `/interviews/${itvR.id}/answer`, { questionId: r2.nextQuestion.id, answer: C_ANSWER });
  const r4 = await backend.api('POST', `/interviews/${itvR.id}/answer`, { questionId: r3.nextQuestion.id, answer: '我会分阶段灰度上线。【P0:缺分】' });
  assert.equal(r4.evaluation.status, 'scoring_failed');
  const fin = await backend.api('POST', `/interviews/${itvR.id}/finish`, {});
  const rep = fin.interview.report;
  assert.equal(rep.version, 'p0-2');
  assert.equal(rep.legacy, false);
  assert.equal(rep.completion.answered, 4);
  assert.equal(rep.completion.scored, 2);
  assert.equal(rep.completion.invalid, 1);
  assert.equal(rep.completion.pending, 1);
  assert.equal(rep.performance.overallScore, Math.round((42 + 82) / 2));
  assert.equal(rep.overallScore, rep.performance.overallScore);
  assert.equal(rep.perQuestion.length, 4);
  const pqC = rep.perQuestion.find((x) => x.questionId === r2.nextQuestion.id);
  assert.equal(pqC.status, 'scored');
  assert.ok(pqC.evidence.length >= 1);
  assert.ok(rep.coverage.length >= 1);
  assert.ok(renderReportBodyHtml({ interview: fin.interview }).includes('data-testid="report-completion"'));

  // 重评（已完成会话）
  const rescore = await backend.api('POST', `/interviews/${itvR.id}/questions/${r1.nextQuestion.id}/rescore`, {});
  assert.equal(rescore.evaluation.status, 'scored');
  assert.equal(rescore.interview.status, 'completed');
  assert.ok(rescore.interview.endedAt);

  // 复练：保留原回答与原评分，hint/example 只升不降，进度只比较独立作答
  const itvRetry = (await backend.api('POST', '/interviews', { durationMin: 15 })).interview;
  const rb = await backend.api('POST', `/interviews/${itvRetry.id}/answer`, { questionId: itvRetry.questions[0].id, answer: B_ANSWER });
  const origQ = rb.interview.questions[0];
  const retry = await backend.api('POST', `/interviews/${itvRetry.id}/retry`, { questionId: origQ.id, constraint: '如果研发资源减半' });
  assert.equal(retry.interview.mode, 'practice');
  assert.equal(retry.interview.retryOf, itvRetry.id);
  assert.equal(retry.interview.attemptMode, 'independent');
  assert.equal(retry.interview.questions[0].text, origQ.text);
  assert.equal(retry.retryQuestion.answer, B_ANSWER);
  assert.equal(retry.retryQuestion.evaluation.score, 42);
  assert.equal(retry.retryQuestion.constraint, '如果研发资源减半');
  assert.equal(retry.attempt.attemptMode, 'independent');
  const hint = await backend.api('POST', `/interviews/${retry.interview.id}/hint`, {});
  assert.equal(hint.attemptMode, 'hinted');
  assert.equal(hint.interview.hints.length, 1);
  const example = await backend.api('POST', `/interviews/${retry.interview.id}/example`, {});
  assert.equal(example.attemptMode, 'after_example');
  const summary = await backend.api('GET', `/interviews/${itvRetry.id}/retry-summary?questionId=${origQ.id}`);
  assert.equal(summary.attempts.length, 1);
  assert.equal(summary.progress.excluded.length, 1);
  assert.equal(summary.progress.independent.length, 0);
  assert.ok(summary.progress.label.includes('仅对比独立作答'));

  // 反问持久化与按岗位聚合
  const rv = await backend.api('POST', `/interviews/${itvC.id}/reverse`, { question: '团队氛围和成长机会怎么样？' });
  assert.ok(rv.reverse && rv.reverse.id);
  assert.equal(rv.reverse.intent, 'team');
  assert.equal(rv.reverse.boundary, 'needs_confirmation');
  assert.ok(Array.isArray(rv.reverses) && rv.reverses.length >= 1);
  const detail = await backend.api('GET', `/interviews/${itvC.id}`);
  assert.ok(detail.interview.reverse.items.some((x) => x.question.includes('团队氛围')));
  const revSummary = await backend.api('GET', '/interviews/reverse-summary');
  assert.ok(revSummary.total >= 1 && revSummary.groups.length >= 1);

  // 读盘保留 P0 新字段（换一个 backend 实例读同一 storage）
  const backend2 = createMockBackend({ fetchDemoData: async () => null, storage });
  const reloaded = await backend2.api('GET', `/interviews/${itvC.id}`);
  assert.equal(reloaded.interview.evaluationVersion, 2);
  assert.equal(reloaded.interview.mode, 'real');
  assert.ok(reloaded.interview.reverse.items.length >= 1);
  assert.equal(reloaded.interview.questions[0].evaluation.status, 'scored');
  const reloadedRetry = await backend2.api('GET', `/interviews/${retry.interview.id}`);
  assert.equal(reloadedRetry.interview.mode, 'practice');
  assert.equal(reloadedRetry.interview.retryQuestion.answer, B_ANSWER);
  assert.equal(reloadedRetry.interview.attemptMode, 'after_example');
});

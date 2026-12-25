import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';
import { reportConsistentWithQuestions } from '../../packages/interview/p0-report.mjs';
import { validateImprovedAnswerNumbers } from '../../packages/interview/p0-score.mjs';

const B_ANSWER =
  '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。具体技术细节我记不太清了，反正体验提升挺明显的。';
const C_ANSWER =
  '上份实习我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%；我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底；上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%，日咨询约 2000 次；代价是长尾问题命中率降了约 3 个百分点，所以保留人工入口。';
const DIMS = ['content', 'structure', 'evidence', 'depth', 'clarity'];

async function startApp(dataDir, { env = {}, fetchImpl } = {}) {
  const app = await createApp({
    dataDir,
    env: { JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: '', ...env },
    fetchImpl,
  });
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
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let json = null;
    const text = await res.text();
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, data: json };
  }
  async function close() {
    await new Promise((resolve) => app.server.close(() => resolve()));
  }
  return { app, base, api, close };
}

async function withMockApp(fn) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-p0-score-'));
  let srv = await startApp(dataDir);
  try {
    await fn({ srv, dataDir });
  } finally {
    try {
      await srv.close();
    } catch {
      // ignore
    }
    await fs.rm(dataDir, { recursive: true, force: true });
  }
}

async function createInterview(srv, extra = {}) {
  const res = await srv.api('POST', '/api/interviews', { durationMin: 15, ...extra });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.interview;
}

async function answer(srv, interview, question, body) {
  return srv.api('POST', `/api/interviews/${interview.id}/answer`, { questionId: question.id, ...body });
}

test('P0 API 验收 A–D：无效闸门、空泛/有证据评分、缺分拒收、跳过与零分', async () => {
  await withMockApp(async ({ srv }) => {
    // 创建新会话包含 P0 字段（mode/snapshotRef/evaluationVersion/reverse/attempts）
    const interview = await createInterview(srv);
    assert.equal(interview.evaluationVersion, 2);
    assert.equal(interview.mode, 'real');
    assert.ok(interview.snapshotRef && typeof interview.snapshotRef.source === 'string');
    assert.deepEqual(interview.reverse.items, []);
    assert.deepEqual(interview.attempts, []);

    // A「你好」：invalid_answer，不给内容分，不计表现均分，不追问
    const q1 = interview.questions[0];
    const aRes = await answer(srv, interview, q1, { answer: '你好' });
    assert.equal(aRes.status, 200);
    const aEval = aRes.data.evaluation;
    assert.equal(aEval.status, 'invalid_answer');
    assert.equal(aEval.score, null);
    assert.equal(aEval.dimensions, null);
    assert.deepEqual(aEval.evidence, []);
    assert.equal(aEval.quote, null);
    assert.equal(aEval.validity.source, 'rule');
    assert.equal(aEval.validity.reason, 'greeting');
    assert.equal(aEval.retryable, false);
    assert.ok(aEval.feedback.includes('未有效作答'));
    assert.equal(aRes.data.followUpDecision.shouldFollowUp, false);
    assert.equal(aRes.data.followUpDecision.stopReason, 'invalid_answer');
    assert.equal(aRes.data.nextQuestion.isFollowUp, false);
    assert.equal(aRes.data.interview.questions[0].evaluation.status, 'invalid_answer');

    // 其他 A 变体
    for (const input of ['你好。', '嗯', '1', '？', '不知道']) {
      const itv = await createInterview(srv);
      const r = await answer(srv, itv, itv.questions[0], { answer: input });
      assert.equal(r.status, 200, input);
      assert.equal(r.data.evaluation.status, 'invalid_answer', input);
      assert.equal(r.data.evaluation.score, null, input);
      assert.equal(r.data.followUpDecision.shouldFollowUp, false, input);
    }

    // B 空泛回答：scored 42，引用原话，缺证据，不新增数字，至多 1 条追问
    const itvB = await createInterview(srv);
    const bRes = await answer(srv, itvB, itvB.questions[0], { answer: B_ANSWER });
    assert.equal(bRes.status, 200);
    const bEval = bRes.data.evaluation;
    assert.equal(bEval.status, 'scored');
    assert.equal(bEval.score, 42);
    assert.deepEqual(bEval.dimensions, { content: 48, structure: 40, evidence: 25, depth: 32, clarity: 55 });
    assert.equal(bEval.evidence[0].quote, '做了很多优化');
    assert.equal(B_ANSWER.slice(bEval.evidence[0].start, bEval.evidence[0].end), '做了很多优化');
    assert.equal(bEval.quote.text, '做了很多优化');
    assert.ok(bEval.feedback.includes('做了很多优化'));
    assert.equal(validateImprovedAnswerNumbers(bEval.improvedAnswer, B_ANSWER).ok, true);
    assert.ok(bEval.improvedAnswer.includes('【请补充：真实指标】'));
    assert.equal(bRes.data.followUpDecision.shouldFollowUp, true);
    assert.equal(bRes.data.nextQuestion.isFollowUp, true);
    assert.equal(bRes.data.followUpDecision.stopReason, null);
    assert.equal(bRes.data.interview.followUpCount, 1);

    // C 有证据回答：scored 82，引用具体证据，不强制追问
    const itvC = await createInterview(srv);
    const cRes = await answer(srv, itvC, itvC.questions[0], { answer: C_ANSWER });
    assert.equal(cRes.status, 200);
    const cEval = cRes.data.evaluation;
    assert.equal(cEval.status, 'scored');
    assert.equal(cEval.score, 82);
    assert.deepEqual(cEval.dimensions, { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 });
    const cQuotes = cEval.evidence.map((e) => e.quote);
    assert.ok(cQuotes.includes('Top1 命中率 58%→76%'));
    assert.ok(cQuotes.includes('人工转接率 31%→22%'));
    for (const e of cEval.evidence) assert.equal(C_ANSWER.slice(e.start, e.end), e.quote);
    assert.equal(validateImprovedAnswerNumbers(cEval.improvedAnswer, C_ANSWER).ok, true);
    assert.ok(cEval.coverage.length >= 1);
    assert.equal(cEval.coverage[0].status, 'covered');
    assert.equal(cRes.data.followUpDecision.shouldFollowUp, false);
    assert.equal(cRes.data.followUpDecision.stopReason, 'answered_enough');
    assert.ok(!cRes.data.nextQuestion || cRes.data.nextQuestion.isFollowUp === false);

    // D 缺分/越界/非数字/超时/离题/零分
    const dCases = [
      ['缺分', 'scoring_failed'],
      ['越界', 'scoring_failed'],
      ['非数字', 'scoring_failed'],
      ['超时', 'scoring_failed'],
      ['离题', 'invalid_answer'],
    ];
    for (const [marker, expected] of dCases) {
      const itv = await createInterview(srv);
      const r = await answer(srv, itv, itv.questions[0], { answer: `我做过一个真实的 AI 产品项目并做了数据验证。【P0:${marker}】` });
      assert.equal(r.status, 200, marker);
      assert.equal(r.data.evaluation.status, expected, marker);
      assert.equal(r.data.evaluation.score, null, marker);
      assert.equal(r.data.evaluation.dimensions, null, marker);
      assert.equal(r.data.followUpDecision.shouldFollowUp, false, marker);
      assert.equal(r.data.nextQuestion.isFollowUp, false, marker);
      assert.equal(r.data.interview.questions[0].evaluation.status, expected, marker);
      if (expected === 'scoring_failed') {
        assert.equal(r.data.evaluation.retryable, true, marker);
        assert.equal(r.data.followUpDecision.stopReason, 'not_scored', marker);
        if (marker === '超时') assert.equal(r.data.evaluation.meta.errorCode, 'AI_TIMEOUT', marker);
        else assert.ok(r.data.evaluation.meta.rawResponse, `${marker} 应保留 rawResponse`);
      } else {
        assert.equal(r.data.evaluation.validity.source, 'model', marker);
        assert.equal(r.data.evaluation.validity.reason, 'off_topic', marker);
        assert.equal(r.data.followUpDecision.stopReason, 'invalid_answer', marker);
      }
    }

    // 显式零分：scored 0 保留并计入表现
    const itvZero = await createInterview(srv);
    const zRes = await answer(srv, itvZero, itvZero.questions[0], { answer: '我做过一个完整项目并验证了效果。【P0:零分】' });
    assert.equal(zRes.data.evaluation.status, 'scored');
    assert.equal(zRes.data.evaluation.score, 0);
    for (const k of DIMS) assert.equal(zRes.data.evaluation.dimensions[k], 0);
    const zFinish = await srv.api('POST', `/api/interviews/${itvZero.id}/finish`, {});
    assert.equal(zFinish.status, 200);
    assert.equal(zFinish.data.interview.report.overallScore, 0);
    assert.equal(zFinish.data.interview.report.performance.overallScore, 0);
    assert.equal(zFinish.data.interview.report.completion.scored, 1);

    // 跳过：skipped，无分数、不追问
    const itvSkip = await createInterview(srv);
    const sRes = await answer(srv, itvSkip, itvSkip.questions[0], { skipped: true });
    assert.equal(sRes.status, 200);
    assert.equal(sRes.data.evaluation.status, 'skipped');
    assert.equal(sRes.data.evaluation.score, null);
    assert.equal(sRes.data.followUpDecision.shouldFollowUp, false);
    assert.equal(sRes.data.followUpDecision.stopReason, 'skipped');
    const skipQ = sRes.data.interview.questions[0];
    assert.equal(skipQ.skipped, true);
    assert.equal(skipQ.answer, '');
    assert.ok(skipQ.answeredAt);
  });
});

test('P0 API 报告：完成度与表现分离、perQuestion 证据可核对、旧报告兼容、无 scored 留空', async () => {
  await withMockApp(async ({ srv }) => {
    const itv = await createInterview(srv);
    // 1) 你好 → invalid
    const r1 = await answer(srv, itv, itv.questions[0], { answer: '你好' });
    let cur = r1.data.interview;
    // 2) B 空泛 → scored 42（产生追问）
    const r2 = await answer(srv, cur, r1.data.nextQuestion, { answer: B_ANSWER });
    cur = r2.data.interview;
    // 3) 追问题回答 C → scored 82
    const r3 = await answer(srv, cur, r2.data.nextQuestion, { answer: C_ANSWER });
    cur = r3.data.interview;
    // 4) 下一题触发缺分 → scoring_failed
    const r4 = await answer(srv, cur, r3.data.nextQuestion, { answer: '我会分阶段灰度上线并保留人工兜底。【P0:缺分】' });
    cur = r4.data.interview;
    assert.equal(r4.data.evaluation.status, 'scoring_failed');

    const finish = await srv.api('POST', `/api/interviews/${itv.id}/finish`, {});
    assert.equal(finish.status, 200);
    const finished = finish.data.interview;
    const report = finished.report;
    assert.equal(report.version, 'p0-2');
    assert.equal(report.legacy, false);
    assert.equal(report.completion.answered, 4);
    assert.equal(report.completion.scored, 2);
    assert.equal(report.completion.invalid, 1);
    assert.equal(report.completion.pending, 1);
    assert.equal(report.completion.valid, 3);
    assert.equal(report.performance.scoredCount, 2);
    assert.equal(report.overallScore, Math.round((42 + 82) / 2));
    assert.equal(report.performance.overallScore, report.overallScore);
    for (const k of DIMS) {
      assert.equal(
        report.dimensions[k],
        Math.round((r2.data.evaluation.dimensions[k] + r3.data.evaluation.dimensions[k]) / 2),
        `维度 ${k} 均值应为本地聚合`
      );
    }
    assert.equal(report.perQuestion.length, 4);
    const scoredPQ = report.perQuestion.find((x) => x.questionId === r2.data.nextQuestion.id);
    assert.equal(scoredPQ.status, 'scored');
    assert.equal(scoredPQ.score, 82);
    assert.ok(scoredPQ.evidence.length >= 1);
    for (const e of scoredPQ.evidence) {
      assert.equal(C_ANSWER.slice(e.start, e.end), e.quote);
    }
    const invalidPQ = report.perQuestion.find((x) => x.status === 'invalid_answer');
    assert.equal(invalidPQ.score, null);
    assert.equal(invalidPQ.dimensions, null);
    const pendingPQ = report.perQuestion.find((x) => x.status === 'scoring_failed');
    assert.equal(pendingPQ.score, null);
    assert.ok(report.coverage.length >= 1);
    assert.equal(reportConsistentWithQuestions(report, finished.questions), true);
    // finish 幂等
    const again = await srv.api('POST', `/api/interviews/${itv.id}/finish`, {});
    assert.equal(again.data.interview.endedAt, finished.endedAt);
    assert.equal(again.data.interview.report.overallScore, report.overallScore);

    // 仅无效/待评价：综合分留空（不是 0/60）
    const itv2 = await createInterview(srv);
    const n1 = await answer(srv, itv2, itv2.questions[0], { answer: '嗯' });
    const n2 = await answer(srv, n1.data.interview, n1.data.nextQuestion, { answer: '我做过一个项目。【P0:缺分】' });
    assert.equal(n2.data.evaluation.status, 'scoring_failed');
    const fin2 = await srv.api('POST', `/api/interviews/${itv2.id}/finish`, {});
    const rep2 = fin2.data.interview.report;
    assert.equal(rep2.overallScore, null);
    assert.equal(rep2.dimensions, null);
    assert.equal(rep2.performance.overallScore, null);
    assert.equal(rep2.performance.dimensions, null);
    assert.equal(rep2.completion.scored, 0);
    assert.equal(rep2.completion.invalid, 1);
    assert.equal(rep2.completion.pending, 1);
    assert.ok(rep2.summary.includes('表现分留空'));
  });
});

test('P0 API live 桩：缺分拒收 scoring_failed → 重评成功 → 报告重算；网络异常不 502', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-p0-live-'));
  let evalCount = 0;
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body || '{}');
    const user = String((body.messages || []).map((m) => m.content).join('\n'));
    let content = '{}';
    if (user.includes('触发网络异常')) {
      throw new Error('simulated network down');
    }
    if (user.includes('生成') && user.includes('道主问题')) {
      content = JSON.stringify({
        questions: [
          { text: '请讲一个你主导的 AI 产品项目。', kind: 'technical' },
          { text: '请再举一个例子。', kind: 'behavior' },
          { text: '你的核心优势是什么？', kind: 'job' },
        ],
      });
    } else if (user.includes('评分与点评要求（两段式）')) {
      evalCount += 1;
      if (evalCount === 1) {
        // 第一次：缺 score → 拒收 scoring_failed
        content = JSON.stringify({
          evaluation: {
            dimensions: { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 },
            feedback: '缺分响应',
          },
          followUp: null,
        });
      } else {
        content = JSON.stringify({
          validity: { status: 'valid', reason: 'valid' },
          evaluation: {
            score: 88,
            dimensions: { content: 90, structure: 86, evidence: 88, depth: 84, clarity: 92 },
            feedback: '回答引用了「AI 产品项目」并给出量化结果。',
            strengths: ['有证据'],
            improvements: ['补口径'],
            improvedAnswer: '保持。',
            evidence: [{ quote: 'AI 产品项目' }],
            coverage: [{ requirement: '指标验证', status: 'covered', quote: 'AI 产品项目' }],
          },
          followUp: null,
        });
      }
    } else if (user.includes('已作答题目与状态')) {
      content = JSON.stringify({
        report: {
          summary: 'AI 文字总结。',
          strengths: ['AI 亮点'],
          weaknesses: ['AI 待提升'],
          suggestions: ['建议一', '建议二'],
          nextPractice: ['请讲一个你主导的 AI 产品项目。'],
        },
      });
    } else if (user.includes('planned')) {
      content = JSON.stringify({ question: null });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  let srv = await startApp(dataDir, { env: { QWEN_API_KEY: 'local-test-key' }, fetchImpl });
  try {
    const create = await srv.api('POST', '/api/interviews', { durationMin: 15 });
    assert.equal(create.status, 200);
    const itv = create.data.interview;
    assert.equal(itv.source, 'model');
    const answerText = '我负责过一个真实的 AI 产品项目，并用量化指标验证了效果。';
    const ans = await srv.api('POST', `/api/interviews/${itv.id}/answer`, {
      questionId: itv.questions[0].id,
      answer: answerText,
    });
    assert.equal(ans.status, 200, JSON.stringify(ans.data));
    assert.equal(ans.data.evaluation.status, 'scoring_failed');
    assert.equal(ans.data.evaluation.score, null);
    assert.equal(ans.data.evaluation.dimensions, null);
    assert.equal(ans.data.evaluation.retryable, true);
    assert.ok(ans.data.evaluation.meta.errors.includes('EVALUATION_FIELD_MISSING:score'));
    assert.equal(ans.data.evaluation.meta.source, 'model');
    assert.equal(ans.data.followUpDecision.stopReason, 'not_scored');
    const qid = ans.data.interview.questions[0].id;

    // 重评：第二次模型返回合法评分 → scored 88
    const rescore = await srv.api('POST', `/api/interviews/${itv.id}/questions/${qid}/rescore`, {});
    assert.equal(rescore.status, 200, JSON.stringify(rescore.data));
    assert.equal(rescore.data.evaluation.status, 'scored');
    assert.equal(rescore.data.evaluation.score, 88);
    assert.equal(rescore.data.evaluation.evidence[0].quote, 'AI 产品项目');
    assert.equal(answerText.slice(rescore.data.evaluation.evidence[0].start, rescore.data.evaluation.evidence[0].end), 'AI 产品项目');
    assert.equal(rescore.data.evaluation.coverage.length, 1);

    const fin = await srv.api('POST', `/api/interviews/${itv.id}/finish`, {});
    assert.equal(fin.status, 200);
    assert.equal(fin.data.interview.report.overallScore, 88);
    assert.equal(fin.data.interview.report.completion.scored, 1);
    assert.equal(fin.data.interview.report.completion.pending, 0);
    const endedAt = fin.data.interview.endedAt;

    // 已完成会话重评：保持 endedAt，报告重算
    const rescore2 = await srv.api('POST', `/api/interviews/${itv.id}/questions/${qid}/rescore`, {});
    assert.equal(rescore2.status, 200);
    assert.equal(rescore2.data.evaluation.status, 'scored');
    assert.equal(rescore2.data.interview.endedAt, endedAt);
    assert.equal(rescore2.data.interview.report.overallScore, 88);

    // 网络异常：作答不 502，保存为 scoring_failed 待评价
    const itv2 = await createInterview(srv);
    const errAns = await srv.api('POST', `/api/interviews/${itv2.id}/answer`, {
      questionId: itv2.questions[0].id,
      answer: '请触发网络异常：我做过一个完整项目并验证了效果。',
    });
    assert.equal(errAns.status, 200, JSON.stringify(errAns.data));
    assert.equal(errAns.data.evaluation.status, 'scoring_failed');
    assert.equal(errAns.data.evaluation.score, null);
    assert.ok(errAns.data.evaluation.meta.errorCode);

    // 重评未作答题目 → 400；不存在题目 → 404
    const notAnswered = await srv.api('POST', `/api/interviews/${itv2.id}/questions/${itv2.questions[1]?.id || 'q_missing'}/rescore`, {});
    assert.ok([400, 404].includes(notAnswered.status));
    const missingQ = await srv.api('POST', `/api/interviews/${itv2.id}/questions/q_missing/rescore`, {});
    assert.equal(missingQ.status, 404);
  } finally {
    try {
      await srv.close();
    } catch {
      // ignore
    }
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('P0 API 历史兼容：旧格式会话与旧报告读取不报错、不写盘、不迁移', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-p0-legacy-api-'));
  const oldInterview = {
    id: 'itv_old_api_1',
    jobId: null,
    resumeId: null,
    resumeSnapshot: { resumeId: null, name: '个人经历库', content: {}, lockedAt: '2026-12-20T00:00:00.000Z' },
    title: '模拟面试 · 旧版会话',
    style: 'standard',
    round: '综合',
    durationMin: 15,
    status: 'completed',
    questions: [
      {
        id: 'oq1',
        index: 0,
        text: '请做自我介绍',
        kind: 'opening',
        answer: '我是测试候选人，有三年前端开发经验。',
        askedAt: '2026-12-20T00:00:00.000Z',
        answeredAt: '2026-12-20T00:01:00.000Z',
        evaluation: {
          score: 66,
          dimensions: { content: 68, structure: 64, evidence: 62, depth: 65, clarity: 72 },
          feedback: '回答较简短。',
          summary: '回答较简短。',
          strengths: ['能回应'],
          improvements: ['补数据'],
          improvedAnswer: '按 STAR 展开。',
          quotedPhrase: '我是测试候选人',
        },
        isFollowUp: false,
        rootId: 'oq1',
      },
      {
        id: 'oq2',
        index: 1,
        text: '请讲一个项目',
        kind: 'resume',
        answer: '我主导了首屏优化，耗时降低 40%。',
        askedAt: '2026-12-20T00:01:30.000Z',
        answeredAt: '2026-12-20T00:02:00.000Z',
        evaluation: {
          score: 80,
          dimensions: { content: 80, structure: 78, evidence: 78, depth: 78, clarity: 84 },
          feedback: '能结合数据说明效果。',
          summary: '能结合数据说明效果。',
          strengths: ['数据支撑'],
          improvements: ['补贡献'],
          improvedAnswer: '继续保持。',
          quotedPhrase: '我主导了首屏优化',
        },
        isFollowUp: false,
        rootId: 'oq2',
      },
    ],
    planned: [{ text: '请做自我介绍', kind: 'opening' }],
    currentIndex: 2,
    startedAt: '2026-12-20T00:00:00.000Z',
    endedAt: '2026-12-20T00:03:00.000Z',
    report: {
      overallScore: 73,
      dimensions: { content: 74, structure: 71, evidence: 70, depth: 72, clarity: 78 },
      summary: '旧版总结：综合得分 73 分。',
      strengths: ['表达清晰'],
      weaknesses: ['缺少量化'],
      suggestions: ['用 STAR 结构'],
      nextPractice: ['请做自我介绍'],
    },
    source: 'mock',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:03:00.000Z',
  };
  // 旧格式进行中会话（用于验证旧评分继续作答 → 新报告按 scored 聚合）
  const oldInProgress = {
    id: 'itv_old_api_2',
    title: '模拟面试 · 旧版进行中',
    style: 'standard',
    round: '综合',
    durationMin: 15,
    status: 'in_progress',
    questions: [
      {
        id: 'oq3',
        index: 0,
        text: '请讲一个项目',
        kind: 'resume',
        answer: '我做过一个 AI 项目并验证了效果。',
        askedAt: '2026-12-21T00:00:00.000Z',
        answeredAt: '2026-12-21T00:01:00.000Z',
        evaluation: {
          score: 66,
          dimensions: { content: 68, structure: 64, evidence: 62, depth: 65, clarity: 72 },
          feedback: '旧版点评',
          quotedPhrase: '我做过一个 AI 项目',
        },
        isFollowUp: false,
        rootId: 'oq3',
      },
    ],
    planned: [{ text: '请讲一个项目', kind: 'resume' }],
    currentIndex: 1,
    startedAt: '2026-12-21T00:00:00.000Z',
    endedAt: null,
    report: null,
    source: 'mock',
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:01:00.000Z',
  };
  await fs.writeFile(path.join(dataDir, 'interviews.json'), JSON.stringify([oldInterview, oldInProgress], null, 2));
  const before = await fs.readFile(path.join(dataDir, 'interviews.json'), 'utf8');
  let srv = await startApp(dataDir);
  try {
    const get = await srv.api('GET', `/api/interviews/${oldInterview.id}`);
    assert.equal(get.status, 200);
    assert.equal(get.data.interview.evaluationVersion, undefined, '旧会话不应被自动写入新字段');
    assert.equal(get.data.interview.report.version, undefined);
    assert.equal(get.data.interview.report.overallScore, 73);
    assert.equal(get.data.interview.questions[0].evaluation.status, undefined);
    // 读取不写盘
    const afterRead = await fs.readFile(path.join(dataDir, 'interviews.json'), 'utf8');
    assert.equal(afterRead, before, 'GET 读取旧数据不应写盘迁移');
    const list = await srv.api('GET', '/api/interviews');
    assert.equal(list.data.interviews.length, 2);

    // 旧进行中会话继续作答 → 新评价 scored；finish 报告按旧 scored + 新 scored 聚合
    const nextQ = oldInProgress.questions[1];
    // 旧进行中会话没有待答题，先通过 finish 验证旧 scored 聚合
    const fin = await srv.api('POST', `/api/interviews/${oldInProgress.id}/finish`, {});
    assert.equal(fin.status, 200, JSON.stringify(fin.data));
    const rep = fin.data.interview.report;
    assert.equal(rep.version, 'p0-2');
    assert.equal(rep.completion.scored, 1);
    assert.equal(rep.overallScore, 66);
    assert.equal(rep.performance.overallScore, 66);
    assert.equal(rep.perQuestion.length, 1);
    assert.equal(rep.perQuestion[0].status, 'scored');
    assert.ok(rep.perQuestion[0].evidence.length >= 1);
    void nextQ;
  } finally {
    try {
      await srv.close();
    } catch {
      // ignore
    }
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('P0 API 模式校验：practice 模式字段与非法参数 400', async () => {
  await withMockApp(async ({ srv }) => {
    const practice = await createInterview(srv, {
      mode: 'practice',
      practice: { scope: 'single_ability', ability: '指标设计' },
    });
    assert.equal(practice.mode, 'practice');
    assert.equal(practice.practice.scope, 'single_ability');
    assert.equal(practice.practice.ability, '指标设计');
    assert.equal(practice.snapshotRef.source, 'profile');
    const badMode = await srv.api('POST', '/api/interviews', { mode: 'weird' });
    assert.equal(badMode.status, 400);
    assert.equal(badMode.data.error.code, 'INVALID_MODE');
    const badScope = await srv.api('POST', '/api/interviews', { mode: 'practice', practice: { scope: 'single_ability' } });
    assert.equal(badScope.status, 400);
    assert.equal(badScope.data.error.code, 'INVALID_PRACTICE_SCOPE');
  });
});

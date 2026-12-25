import test from 'node:test';
import assert from 'node:assert/strict';

import {
  P0_FIXTURE_QUESTION,
  isInvalidAnswer,
  evidenceFor,
  validateImprovedAnswerNumbers,
  sanitizeImprovedAnswer,
  validateCoverage,
  validateEvaluation,
  invalidEvaluation,
  skippedEvaluation,
  notAssessedEvaluation,
  scoringFailedEvaluation,
  evaluateAnswerP0,
  rescoreAnswer,
} from '../../packages/interview/p0-score.mjs';
import { handlers } from '../../packages/ai/mock/interview.mjs';

const B_ANSWER =
  '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。具体技术细节我记不太清了，反正体验提升挺明显的。';
const C_ANSWER =
  '上份实习我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%；我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底；上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%，日咨询约 2000 次；代价是长尾问题命中率降了约 3 个百分点，所以保留人工入口。';
const FULL_DIMS = { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 };

function okEval(extra = {}) {
  return {
    score: 75,
    dimensions: { ...FULL_DIMS },
    feedback: '回答引用了原话。',
    strengths: ['有结构'],
    improvements: ['补数据'],
    improvedAnswer: '可以更具体。',
    quotedPhrase: '',
    ...extra,
  };
}

test('P0 第一段规则闸门：你好/寒暄/空泛/拒答 → invalid，有实质内容放行', () => {
  const cases = [
    ['你好', 'greeting'],
    ['你好。', 'greeting'],
    ['嗯', 'greeting'],
    ['1', 'empty'],
    ['？', 'empty'],
    ['', 'empty'],
    ['。。。', 'empty'],
    ['不知道', 'refusal'],
    ['不知道，没做过', 'refusal'],
    ['   ', 'empty'],
  ];
  for (const [input, reason] of cases) {
    const r = isInvalidAnswer(input);
    assert.equal(r.invalid, true, `${input} 应判无效`);
    assert.equal(r.reason, reason, `${input} 原因应为 ${reason}`);
  }
  for (const input of [B_ANSWER, C_ANSWER, '你好，我想应聘产品经理，之前做过三年数据产品。', '我做了三年半前端，主要做中后台系统与性能优化。']) {
    const r = isInvalidAnswer(input);
    assert.equal(r.invalid, false, `${input.slice(0, 12)}… 应放行给模型`);
    assert.equal(r.reason, null);
  }
  assert.ok(P0_FIXTURE_QUESTION.includes('AI 产品项目'));
});

test('P0 evidenceFor：原文子串与 0-based 定位；非子串/超长处理', () => {
  const answer = '我在星河科技负责审批系统优化，首屏耗时降低 40%。';
  const ev = evidenceFor(answer, '首屏耗时降低 40%');
  assert.ok(ev);
  assert.equal(answer.slice(ev.start, ev.end), ev.quote);
  assert.equal(ev.start, answer.indexOf('首屏耗时降低 40%'));
  assert.equal(evidenceFor(answer, '不存在的句子'), null);
  assert.equal(evidenceFor(answer, ''), null);
  const longQuote = 'x'.repeat(80);
  assert.equal(evidenceFor(longQuote, longQuote).quote.length, 60);
});

test('P0 improvedAnswer 数字溯源：只复用原回答已有数字，替换未知数字', () => {
  const answer = '首屏耗时从 3.2 秒降到 1.4 秒，覆盖 2000 名用户，提升 56%。';
  assert.deepEqual(validateImprovedAnswerNumbers('保留 3.2 秒到 1.4 秒，覆盖 2000 名用户，提升 56%。', answer), { ok: true, unsupported: [] });
  const bad = validateImprovedAnswerNumbers('可以提升 30%，覆盖 5000 名用户，周期 6 个月。', answer);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.unsupported.sort(), ['30%', '5000', '6'].sort());
  const sanitized = sanitizeImprovedAnswer('1. 结论：提升 30%，覆盖 2000 名用户。\n2. 行动：补 3.2 秒基线。', answer);
  assert.ok(sanitized.includes('【请补充：真实数据】'));
  assert.ok(sanitized.includes('2000'));
  assert.ok(sanitized.includes('3.2'));
  // 列表序号不被误判
  assert.equal(validateImprovedAnswerNumbers('1. 结论\n2. 行动\n3. 结果', '这是一段没有数字的回答文本').ok, true);
});

test('P0 validateCoverage：状态归一、单列、引文非子串则丢弃', () => {
  const answer = C_ANSWER;
  const cov = validateCoverage(
    [
      { requirement: '指标验证效果', status: '已覆盖', quote: 'Top1 命中率 58%→76%' },
      { requirement: '代价与护栏', status: 'partial', quote: '这句不在原文里' },
      { requirement: '用户问题', status: 'not assessed', quote: 'AI 客服知识库问答改版' },
      { requirement: '', status: 'covered' },
      '字符串要求',
    ],
    { answer }
  );
  assert.equal(cov.length, 4);
  assert.equal(cov[0].status, 'covered');
  assert.equal(cov[0].quote, 'Top1 命中率 58%→76%');
  assert.equal(cov[1].status, 'partial');
  assert.equal(cov[1].quote, undefined, '非子串引文应丢弃');
  assert.equal(cov[2].status, 'not_assessed');
  assert.equal(cov[3].requirement, '字符串要求');
  assert.equal(cov[3].status, 'not_assessed');
});

test('P0 validateEvaluation：缺分/缺维/越界/非数字 → scoring_failed；显式 0 保留', () => {
  const answer = '我在星河科技做了性能优化，首屏耗时降低 40%。';
  const badCases = [
    ['缺 score', { dimensions: { ...FULL_DIMS } }, 'EVALUATION_FIELD_MISSING:score'],
    ['score=null', { score: null, dimensions: { ...FULL_DIMS } }, 'EVALUATION_FIELD_MISSING:score'],
    ['score 非数字', { score: '80', dimensions: { ...FULL_DIMS } }, 'EVALUATION_FIELD_NOT_NUMBER:score'],
    ['score=NaN', { score: NaN, dimensions: { ...FULL_DIMS } }, 'EVALUATION_FIELD_NOT_NUMBER:score'],
    ['score=140', { score: 140, dimensions: { ...FULL_DIMS } }, 'EVALUATION_OUT_OF_RANGE:score'],
    ['score=-1', { score: -1, dimensions: { ...FULL_DIMS } }, 'EVALUATION_OUT_OF_RANGE:score'],
    ['缺 evidence 维', { score: 80, dimensions: { content: 80, structure: 80, depth: 80, clarity: 80 } }, 'EVALUATION_FIELD_MISSING:dimensions.evidence'],
    ['evidence 为 null', { score: 80, dimensions: { ...FULL_DIMS, evidence: null } }, 'EVALUATION_FIELD_MISSING:dimensions.evidence'],
    ['evidence 为字符串', { score: 80, dimensions: { ...FULL_DIMS, evidence: '88' } }, 'EVALUATION_FIELD_NOT_NUMBER:dimensions.evidence'],
    ['evidence 越界', { score: 80, dimensions: { ...FULL_DIMS, evidence: 120 } }, 'EVALUATION_OUT_OF_RANGE:dimensions.evidence'],
  ];
  for (const [name, raw, expectedError] of badCases) {
    const r = validateEvaluation(raw, { answer });
    assert.equal(r.ok, false, name);
    assert.equal(r.status, 'scoring_failed', name);
    assert.ok(r.errors.includes(expectedError), `${name} 应包含错误 ${expectedError}，实际 ${r.errors.join(',')}`);
    assert.equal(r.evaluation.status, 'scoring_failed');
    assert.equal(r.evaluation.score, null);
    assert.equal(r.evaluation.dimensions, null);
    assert.equal(r.evaluation.retryable, true);
    assert.ok(r.evaluation.meta.errors.length >= 1);
  }
  // 非对象/自由文本
  const nonObj = validateEvaluation('自由文本', { answer });
  assert.equal(nonObj.status, 'scoring_failed');
  assert.equal(nonObj.evaluation.score, null);

  // 显式全 0 合法并保留
  const zero = validateEvaluation(
    { score: 0, dimensions: { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 }, feedback: '无内容' },
    { answer }
  );
  assert.equal(zero.ok, true);
  assert.equal(zero.status, 'scored');
  assert.equal(zero.evaluation.score, 0);
  assert.deepEqual(zero.evaluation.dimensions, { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 });

  // 合法评分：证据定位、coverage 单列、improvedAnswer 数字清洗
  const good = validateEvaluation(
    {
      ...okEval(),
      score: 80,
      quotedPhrase: '首屏耗时降低 40%',
      evidence: [{ quote: '性能优化' }, { quote: '不存在的引文' }],
      improvedAnswer: '可以补充 30% 的提升和 40% 的耗时下降。',
      coverage: [{ requirement: '性能优化', status: 'covered', quote: '性能优化' }],
    },
    { answer }
  );
  assert.equal(good.status, 'scored');
  assert.equal(good.evaluation.score, 80);
  assert.equal(good.evaluation.evidence.length, 2);
  assert.equal(answer.slice(good.evaluation.quote.start, good.evaluation.quote.end), good.evaluation.quote.text);
  assert.equal(good.evaluation.quotedPhrase, good.evaluation.quote.text);
  assert.equal(good.evaluation.coverage.length, 1);
  assert.equal(good.evaluation.coverage[0].status, 'covered');
  assert.ok(good.evaluation.improvedAnswer.includes('【请补充：真实数据】'));
  assert.ok(good.evaluation.improvedAnswer.includes('40%'));

  // 模型判定层：离题 → invalid_answer（无分数）
  const offTopic = validateEvaluation({ validity: { invalid: true, reason: 'off_topic' } }, { answer });
  assert.equal(offTopic.status, 'invalid_answer');
  assert.equal(offTopic.evaluation.score, null);
  assert.equal(offTopic.evaluation.dimensions, null);
  assert.equal(offTopic.evaluation.validity.invalid, true);
  assert.equal(offTopic.evaluation.validity.reason, 'off_topic');
});

test('P0 评价对象：invalid/skipped/not_assessed/scoring_failed 形状与状态', () => {
  const inv = invalidEvaluation('greeting', { answer: '你好' });
  assert.equal(inv.status, 'invalid_answer');
  assert.equal(inv.score, null);
  assert.equal(inv.dimensions, null);
  assert.deepEqual(inv.evidence, []);
  assert.equal(inv.quote, null);
  assert.equal(inv.validity.source, 'rule');
  assert.equal(inv.validity.reason, 'greeting');
  assert.ok(inv.feedback.includes('未有效作答'));

  const skip = skippedEvaluation();
  assert.equal(skip.status, 'skipped');
  assert.equal(skip.score, null);
  assert.equal(skip.validity.source, 'skip');

  const na = notAssessedEvaluation();
  assert.equal(na.status, 'not_assessed');
  assert.equal(na.score, null);

  const fail = scoringFailedEvaluation({ errors: ['EVALUATION_OUT_OF_RANGE:score'], rawResponse: { score: 140 } });
  assert.equal(fail.status, 'scoring_failed');
  assert.equal(fail.score, null);
  assert.equal(fail.retryable, true);
  assert.equal(fail.meta.errorCode, 'EVALUATION_OUT_OF_RANGE:score');
  assert.ok(fail.meta.rawResponse.includes('140'));
});

test('P0 evaluateAnswerP0：规则闸门不调用模型；模型无效/异常/零分/跳过分支', async () => {
  // 规则命中：不调用 ai.chat
  let calls = 0;
  const spyAI = {
    getStatus: () => ({ mode: 'mock' }),
    chat: async () => {
      calls += 1;
      throw new Error('不应调用模型');
    },
  };
  const greeting = await evaluateAnswerP0({ ai: spyAI, question: { text: P0_FIXTURE_QUESTION, kind: 'technical' }, answer: '你好' });
  assert.equal(calls, 0, '规则闸门命中时不应调用模型');
  assert.equal(greeting.evaluation.status, 'invalid_answer');
  assert.equal(greeting.evaluation.score, null);
  assert.equal(greeting.followUp, null);

  // 跳过
  const skipped = await evaluateAnswerP0({ ai: spyAI, answer: '', skipped: true });
  assert.equal(calls, 0);
  assert.equal(skipped.evaluation.status, 'skipped');
  assert.equal(skipped.followUp, null);

  // 模型判离题
  const offAI = {
    getStatus: () => ({ mode: 'model', textModel: 'stub-model' }),
    chat: async () => ({ evaluation: { validity: { invalid: true, reason: 'off_topic' } }, followUp: '不应保留' }),
  };
  const off = await evaluateAnswerP0({ ai: offAI, question: { text: P0_FIXTURE_QUESTION }, answer: '今天天气不错，我们聊点别的吧。' });
  assert.equal(off.evaluation.status, 'invalid_answer');
  assert.equal(off.evaluation.score, null);
  assert.equal(off.evaluation.validity.source, 'model');
  assert.equal(off.followUp, null);

  // 模型正常 scored（含显式 0）
  const zeroAI = {
    getStatus: () => ({ mode: 'mock' }),
    chat: async () => ({
      evaluation: {
        score: 0,
        dimensions: { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 },
        feedback: '显式 0 分。',
        improvedAnswer: '建议补充真实经历。',
        evidence: [{ quote: '我做了三年' }],
      },
      followUp: '能具体说说吗？',
    }),
  };
  const zero = await evaluateAnswerP0({ ai: zeroAI, question: { text: P0_FIXTURE_QUESTION }, answer: '我做了三年产品。' });
  assert.equal(zero.evaluation.status, 'scored');
  assert.equal(zero.evaluation.score, 0);
  assert.equal(zero.evaluation.dimensions.evidence, 0);
  assert.equal(zero.evaluation.meta.source, 'mock');
  assert.equal(zero.followUp, '能具体说说吗？');

  // AI 异常（超时）→ scoring_failed，不抛给调用方、不补分
  const timeoutAI = {
    getStatus: () => ({ mode: 'live', textModel: 'qwen-plus' }),
    chat: async () => {
      const err = new Error('超时');
      err.name = 'AIError';
      err.code = 'AI_TIMEOUT';
      throw err;
    },
  };
  const failed = await evaluateAnswerP0({ ai: timeoutAI, question: { text: P0_FIXTURE_QUESTION }, answer: '我负责过一个真实项目并做了数据验证。' });
  assert.equal(failed.evaluation.status, 'scoring_failed');
  assert.equal(failed.evaluation.score, null);
  assert.equal(failed.evaluation.dimensions, null);
  assert.equal(failed.evaluation.meta.errorCode, 'AI_TIMEOUT');
  assert.equal(failed.evaluation.retryable, true);
  assert.equal(failed.followUp, null);

  // 缺分输出 → scoring_failed，保留 rawResponse
  const badAI = {
    getStatus: () => ({ mode: 'mock' }),
    chat: async () => ({ evaluation: { dimensions: { ...FULL_DIMS }, feedback: '缺分' }, followUp: '追问不应保留' }),
  };
  const bad = await evaluateAnswerP0({ ai: badAI, question: { text: P0_FIXTURE_QUESTION }, answer: '我负责过一个真实项目并做了数据验证。' });
  assert.equal(bad.evaluation.status, 'scoring_failed');
  assert.equal(bad.evaluation.score, null);
  assert.ok(bad.evaluation.meta.rawResponse.includes('dimensions'));
  assert.equal(bad.followUp, null);

  // rescoreAnswer 忽略 skipped，用已存回答重评
  const rescored = await rescoreAnswer({ ai: zeroAI, question: { text: P0_FIXTURE_QUESTION }, answer: '我做了三年产品。', skipped: true });
  assert.equal(rescored.evaluation.status, 'scored');
  assert.equal(rescored.evaluation.score, 0);
});

test('P0 mock interview.evaluate：A/B/C/D 确定性桩与旧启发式', () => {
  // A 你好
  const a = handlers['interview.evaluate']({ question: { text: P0_FIXTURE_QUESTION }, answer: '你好' });
  assert.equal(a.evaluation.status, 'invalid_answer');
  assert.equal(a.evaluation.score, null);
  assert.equal(a.evaluation.dimensions, null);
  assert.deepEqual(a.evaluation.evidence, []);
  assert.equal(a.evaluation.quote, null);
  assert.equal(a.evaluation.validity.source, 'rule');
  assert.equal(a.evaluation.validity.reason, 'greeting');
  assert.equal(a.followUp, null);

  // B 空泛回答
  const b = handlers['interview.evaluate']({ question: { text: P0_FIXTURE_QUESTION }, answer: B_ANSWER });
  assert.equal(b.evaluation.status, 'scored');
  assert.equal(b.evaluation.score, 42);
  assert.deepEqual(b.evaluation.dimensions, { content: 48, structure: 40, evidence: 25, depth: 32, clarity: 55 });
  assert.equal(b.evaluation.evidence[0].quote, '做了很多优化');
  assert.equal(B_ANSWER.slice(b.evaluation.evidence[0].start, b.evaluation.evidence[0].end), '做了很多优化');
  assert.ok(b.evaluation.feedback.includes('做了很多优化'));
  assert.equal(validateImprovedAnswerNumbers(b.evaluation.improvedAnswer, B_ANSWER).ok, true);
  assert.ok(b.evaluation.improvedAnswer.includes('【请补充：真实指标】'));
  assert.ok(typeof b.followUp === 'string' && b.followUp.length <= 120 && (b.followUp.match(/？/g) || []).length <= 1);

  // C 有证据回答
  const c = handlers['interview.evaluate']({ question: { text: P0_FIXTURE_QUESTION }, answer: C_ANSWER });
  assert.equal(c.evaluation.status, 'scored');
  assert.equal(c.evaluation.score, 82);
  assert.deepEqual(c.evaluation.dimensions, { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 });
  const quotes = c.evaluation.evidence.map((e) => e.quote);
  assert.ok(quotes.includes('Top1 命中率 58%→76%'));
  assert.ok(quotes.includes('人工转接率 31%→22%'));
  for (const e of c.evaluation.evidence) assert.equal(C_ANSWER.slice(e.start, e.end), e.quote);
  assert.equal(validateImprovedAnswerNumbers(c.evaluation.improvedAnswer, C_ANSWER).ok, true);
  assert.ok(c.evaluation.coverage.length >= 1);
  assert.equal(c.followUp, null);

  // D 触发词
  const missing = handlers['interview.evaluate']({ question: { text: P0_FIXTURE_QUESTION }, answer: '我做过一个完整项目。【P0:缺分】' });
  assert.equal(missing.evaluation.score, undefined);
  const oob = handlers['interview.evaluate']({ question: { text: P0_FIXTURE_QUESTION }, answer: '我做过一个完整项目。【P0:越界】' });
  assert.equal(oob.evaluation.score, 140);
  const nan = handlers['interview.evaluate']({ question: { text: P0_FIXTURE_QUESTION }, answer: '我做过一个完整项目。【P0:非数字】' });
  assert.equal(nan.evaluation.score, 'abc');
  assert.throws(() => handlers['interview.evaluate']({ question: { text: P0_FIXTURE_QUESTION }, answer: '我做过一个完整项目。【P0:超时】' }), (err) => err.code === 'AI_TIMEOUT');
  const zero = handlers['interview.evaluate']({ question: { text: P0_FIXTURE_QUESTION }, answer: '我做过一个完整项目。【P0:零分】' });
  assert.equal(zero.evaluation.status, 'scored');
  assert.equal(zero.evaluation.score, 0);
  assert.equal(zero.evaluation.dimensions.evidence, 0);
  const off = handlers['interview.evaluate']({ question: { text: P0_FIXTURE_QUESTION }, answer: '我做过一个完整项目。【P0:离题】' });
  assert.equal(off.evaluation.validity.invalid, true);
  assert.equal(off.evaluation.validity.reason, 'off_topic');

  // 其他有效回答：55-90 确定性且引用原文
  const other = handlers['interview.evaluate']({ question: { text: '请介绍项目', kind: 'behavior' }, answer: '我在星河科技负责审批系统重构，将首屏耗时降低了 40%，覆盖 2000 名用户。' });
  assert.equal(other.evaluation.status, 'scored');
  assert.ok(other.evaluation.score >= 55 && other.evaluation.score <= 90);
  assert.ok('我在星河科技负责审批系统重构，将首屏耗时降低了 40%，覆盖 2000 名用户。'.includes(other.evaluation.quotedPhrase));
});

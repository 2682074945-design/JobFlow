import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyReverseIntent,
  reverseBoundaryFor,
  sanitizeReverseAnswer,
  extractReverseCitations,
  answerReverseP0,
  normalizeReverses,
  appendReverse,
  summarizeReversesByJob,
} from '../../packages/interview/p0-reverse.mjs';
import { REVERSE_INTENTS, REVERSE_INTENT_LABELS } from '../../packages/shared/model.mjs';

const SAMPLE_JOB = {
  id: 'job_1',
  title: 'AI 产品经理',
  company: '星河科技',
  salary: '20k-30k',
  jdText: '负责 AI 客服产品规划，要求熟悉需求分析与数据指标，团队规模 8 人。',
  parsed: { skills: ['需求分析', '数据分析'], requirements: ['熟悉 AI 产品'] },
};

test('W4 反问：意图分类覆盖 10 类且结束语不误判', () => {
  const cases = [
    ['这个岗位日常负责什么？', 'role'],
    ['团队有多少人，汇报给谁？', 'team'],
    ['你们转正率多少？', 'team'],
    ['薪资范围和年终奖怎么算？', 'salary'],
    ['面试流程还有几轮？', 'process'],
    ['加班多吗？工作地点在哪里？', 'process'],
    ['新人培养和晋升机制是怎样的？', 'growth'],
    ['公司业务方向和新项目规划？', 'business'],
    ['我刚才哪段讲得不好？', 'feedback'],
    ['我能不能拿到 offer？', 'result'],
    ['多久能出结果？', 'result'],
    ['谢谢，没有别的问题了。', 'end'],
    ['没有预算怎么做增长？', 'other'],
    ['公司附近有食堂吗？', 'other'],
  ];
  for (const [q, expected] of cases) {
    const got = classifyReverseIntent(q);
    assert.equal(got, expected, `「${q}」应分类为 ${expected}，实际 ${got}`);
    assert.ok(REVERSE_INTENTS.includes(got));
  }
  assert.equal(classifyReverseIntent(''), 'other');
  assert.equal(classifyReverseIntent(null), 'other');
  // 边界规则：结果类不承诺；薪资/团队/成长/流程需要确认；反馈/职责/结束不额外追加
  assert.equal(reverseBoundaryFor('result', '能否通过').boundary, 'no_commitment');
  assert.ok(reverseBoundaryFor('result', '能否通过').boundaries.includes('no_commitment'));
  for (const intent of ['salary', 'team', 'growth', 'process', 'other']) {
    const b = reverseBoundaryFor(intent, '问一下');
    assert.equal(b.boundary, 'needs_confirmation', `${intent} 边界应为 needs_confirmation`);
    assert.ok(Array.isArray(b.boundaries) && b.boundaries.length >= 1);
  }
  for (const intent of ['role', 'business', 'feedback', 'end']) {
    assert.equal(reverseBoundaryFor(intent, '问一下').boundary, 'ok');
  }
});

test('W4 反问：sanitizeReverseAnswer 过滤承诺措辞与未验证内部数字并补边界提示', () => {
  const result = sanitizeReverseAnswer('你肯定能通过，已通过面试，录用你！', {
    intent: 'result',
    boundary: 'no_commitment',
    job: SAMPLE_JOB,
    question: '我能不能拿到 offer？',
  });
  assert.ok(!result.includes('肯定能通过'));
  assert.ok(!result.includes('已通过面试'));
  assert.ok(!result.includes('录用你'));
  assert.match(result, /正式通知/);
  assert.match(result, /无法提前承诺/);
  assert.ok(result.length <= 600);

  // 否定句不被误删
  const negative = sanitizeReverseAnswer('我无法提前承诺结果，也不能保证通过，面试结果以正式通知为准。', {
    intent: 'result',
    boundary: 'no_commitment',
    job: SAMPLE_JOB,
    question: '我能通过吗',
  });
  assert.match(negative, /无法提前承诺/);
  assert.match(negative, /正式通知/);
  assert.ok(!negative.includes('面试结果以正式通知为准，我无法提前承诺是否通过或录用。\n'));

  // 团队/薪资：JD 未写明的数字不保留，补“向用人团队确认 / 以实际沟通为准”
  const team = sanitizeReverseAnswer('我们团队有 25 人，转正率 80%，加班每周 3 次，氛围不错。', {
    intent: 'team',
    boundary: 'needs_confirmation',
    job: SAMPLE_JOB,
    question: '团队有几个人？',
  });
  assert.ok(!team.includes('25'));
  assert.ok(!team.includes('80%'));
  assert.ok(!team.includes('每周 3 次'));
  assert.match(team, /向用人团队确认/);
  assert.match(team, /以实际.{0,4}沟通|正式通知/);

  // JD 已写明的数字（团队规模 8 人）允许保留，不编造额外数字
  const teamFromJd = sanitizeReverseAnswer('岗位说明提到团队规模 8 人，具体分工建议向用人团队确认。', {
    intent: 'team',
    boundary: 'needs_confirmation',
    job: SAMPLE_JOB,
    question: '团队有几个人？',
  });
  assert.match(teamFromJd, /8/);
  assert.match(teamFromJd, /向用人团队确认/);

  // 超长回答截断到 600 字以内且保留边界句
  const long = sanitizeReverseAnswer(`${'这是一个很长的回答。'.repeat(120)}具体以实际沟通为准。`, {
    intent: 'process',
    boundary: 'needs_confirmation',
    job: SAMPLE_JOB,
    question: '面试流程是怎样的？',
  });
  assert.ok(long.length <= 600, `长度应 <=600，实际 ${long.length}`);
  assert.match(long, /以实际沟通|为准/);
});

test('W4 反问：引用只取回答原句并保持 start/end 为子串定位', () => {
  const answer =
    '我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%。我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底。上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%。';
  const history = [
    { questionId: 'q1', questionIndex: 0, question: '介绍一下项目', answer: '我做过一个数据看板。' },
    { questionId: 'q2', questionIndex: 1, question: '请讲 AI 项目', answer },
  ];
  const interview = {
    id: 'itv_1',
    questions: [
      { id: 'q1', index: 0, text: '介绍一下项目', answer: history[0].answer },
      { id: 'q2', index: 1, text: '请讲 AI 项目', answer: history[1].answer },
    ],
  };
  const citations = extractReverseCitations({
    question: '我刚才哪段讲得不好？',
    intent: 'feedback',
    history,
    interview,
  });
  assert.ok(citations.length >= 1 && citations.length <= 2);
  for (const c of citations) {
    assert.equal(c.questionId, 'q2');
    assert.ok(c.quote.length > 0 && c.quote.length <= 60);
    assert.equal(answer.slice(c.start, c.end), c.quote, 'quote 必须是原回答的子串定位');
    assert.ok(Number.isInteger(c.sentenceIndex));
    assert.ok(Number.isInteger(c.questionIndex));
  }
  // 非评价/未问及本人回答的反问不强行引用
  assert.deepEqual(
    extractReverseCitations({ question: '团队有多少人？', intent: 'team', history, interview }),
    []
  );
  // 没有历史回答时不报错
  assert.deepEqual(
    extractReverseCitations({ question: '我刚才表现如何？', intent: 'feedback', history: [], interview: null }),
    []
  );
});

function fakeAI(answer, { throws = false } = {}) {
  const calls = [];
  return {
    calls,
    async chat(req) {
      calls.push(req);
      if (throws) throw new Error('AI_DOWN');
      return { answer };
    },
  };
}

test('W4 反问：answerReverseP0 组装持久化对象、边界与引用', async () => {
  const answerHistory = [
    {
      questionId: 'q1',
      questionIndex: 0,
      question: '请介绍一个 AI 项目',
      answer: '我负责 AI 客服知识库问答改版，Top1 命中率 58%→76%，人工转接率 31%→22%。',
    },
  ];
  const interview = {
    id: 'itv_1',
    questions: [{ id: 'q1', index: 0, text: '请介绍一个 AI 项目', answer: answerHistory[0].answer, answeredAt: '2026-01-01T00:00:00.000Z' }],
    status: 'in_progress',
  };
  const ai = fakeAI('你在项目里讲了命中率 58%→76%，但没说样本量和统计口径。');
  const res = await answerReverseP0({
    ai,
    job: SAMPLE_JOB,
    question: '我刚才哪段讲得不好？',
    history: answerHistory,
    interview,
    at: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(res.intent, 'feedback');
  assert.equal(res.intentLabel, '表现反馈');
  assert.equal(res.boundary, 'ok');
  assert.equal(res.citations.length, 1);
  assert.equal(res.reverse.id.startsWith('revq'), true);
  assert.equal(res.reverse.question, '我刚才哪段讲得不好？');
  assert.equal(res.reverse.answer, res.answer);
  assert.equal(res.reverse.phase, 'ending', '全部题目已答时默认进入尾声');
  assert.equal(res.reverse.at, '2026-01-01T00:00:00.000Z');
  assert.equal(ai.calls[0].task, 'interview.reverse');

  // 结果类：模型承诺被清洗
  const res2 = await answerReverseP0({
    ai: fakeAI('肯定能通过，已通过面试，录用你。'),
    job: SAMPLE_JOB,
    question: '我能不能拿到 offer？',
    history: answerHistory,
    interview,
    phase: 'during',
  });
  assert.equal(res2.intent, 'result');
  assert.equal(res2.boundary, 'no_commitment');
  assert.ok(res2.boundaries.includes('no_commitment'));
  assert.match(res2.answer, /正式通知|无法提前承诺/);
  assert.ok(!/肯定能通过|已通过面试|录用你/.test(res2.answer));
  assert.equal(res2.reverse.phase, 'during');

  // 模型异常时仍给出确定性保守回答
  const res3 = await answerReverseP0({
    ai: fakeAI('', { throws: true }),
    job: SAMPLE_JOB,
    question: '团队有几个人？',
    history: [],
    interview: null,
  });
  assert.equal(res3.intent, 'team');
  assert.equal(res3.boundary, 'needs_confirmation');
  assert.ok(res3.answer.length > 10);
  assert.match(res3.answer, /向用人团队确认|以实际/);
  assert.equal(res3.reverse.id.startsWith('revq'), true);
});

test('W4 反问：normalizeReverses 兼容旧格式且只读不改写', () => {
  assert.deepEqual(normalizeReverses(null), []);
  assert.deepEqual(normalizeReverses({ id: 'itv_old' }), []);
  assert.deepEqual(normalizeReverses({ reverse: { items: [] } }), []);

  const single = normalizeReverses({
    reverse: { question: '团队氛围怎么样？', answer: '建议向面试官了解。', intent: 'fit' },
  });
  assert.equal(single.length, 1);
  assert.equal(single[0].question, '团队氛围怎么样？');
  assert.equal(single[0].intent, 'feedback', '旧 intent=fit 归一为 feedback');
  assert.equal(single[0].intentLabel, REVERSE_INTENT_LABELS.feedback);
  assert.deepEqual(single[0].boundaries, ['based_on_answers']);
  assert.equal(single[0].phase, 'during');

  const arrCompat = normalizeReverses({
    reverse: [{ question: '薪资多少？', answer: '面议。', intent: 'unknown' }],
  });
  assert.equal(arrCompat.length, 1);
  assert.equal(arrCompat[0].intent, 'salary');
  assert.equal(arrCompat[0].boundary, 'needs_confirmation');

  const reversesLegacy = normalizeReverses({
    reverses: [
      { question: '还有几轮？', answer: '由 HR 通知。', intent: 'process', citations: [{ questionId: 'q1', quote: '我负责改版', start: 0, end: 5 }] },
    ],
  });
  assert.equal(reversesLegacy.length, 1);
  assert.equal(reversesLegacy[0].intent, 'process');
  assert.equal(reversesLegacy[0].citations.length, 1);
  assert.equal(reversesLegacy[0].citations[0].quote, '我负责改版');

  // 新格式优先于旧 reverses[]
  const both = normalizeReverses({
    reverse: { items: [{ id: 'r_new', question: '新问题', answer: '新回答', intent: 'role' }], updatedAt: '2026-01-01T00:00:00.000Z' },
    reverses: [{ question: '旧问题', answer: '旧回答' }],
  });
  assert.equal(both.length, 1);
  assert.equal(both[0].id, 'r_new');
});

test('W4 反问：appendReverse 返回新会话并统一 reverse.items', () => {
  const original = {
    id: 'itv_1',
    jobId: 'job_1',
    status: 'in_progress',
    report: null,
    reverse: { question: '旧问题', answer: '旧回答', intent: 'role' },
  };
  const snapshot = JSON.stringify(original);
  const next = appendReverse(original, {
    id: 'revq_new',
    question: '团队氛围怎么样？',
    answer: '建议直接向面试官了解，以实际沟通为准。',
    intent: 'team',
    intentLabel: '团队情况',
    boundary: 'needs_confirmation',
    boundaries: ['no_internal_facts', 'based_on_jd'],
    citations: [],
    phase: 'ending',
    at: '2026-01-02T00:00:00.000Z',
  });
  assert.equal(JSON.stringify(original), snapshot, '不得原地修改原会话');
  assert.equal(next.id, 'itv_1');
  assert.equal(next.report, null);
  assert.ok(Array.isArray(next.reverse.items));
  assert.equal(next.reverse.items.length, 2);
  assert.equal(next.reverse.items[0].question, '旧问题');
  assert.equal(next.reverse.items[1].id, 'revq_new');
  assert.equal(next.reverse.items[1].intentLabel, '团队情况');
  assert.equal(next.reverse.updatedAt, '2026-01-02T00:00:00.000Z');
  assert.equal(next.updatedAt, '2026-01-02T00:00:00.000Z');
});

test('W4 反问：summarizeReversesByJob 按 jobId 聚合且无岗位归综合练习', () => {
  const jobs = [
    { id: 'job_1', title: 'AI 产品经理', company: '星河科技' },
    { id: 'job_2', title: '前端工程师', company: '云帆科技' },
  ];
  const mk = (id, jobId, title, q, at) => ({
    id,
    jobId,
    title,
    startedAt: '2026-01-01T00:00:00.000Z',
    status: 'completed',
    reverse: {
      items: [
        {
          id: `r_${id}`,
          question: q,
          answer: '以实际沟通为准。',
          intent: 'team',
          intentLabel: '团队情况',
          boundary: 'needs_confirmation',
          boundaries: ['no_internal_facts'],
          citations: [],
          phase: 'ending',
          at,
        },
      ],
      updatedAt: at,
    },
  });
  const interviews = [
    mk('itv_1', 'job_1', '模拟面试 · 星河科技 一面', '团队几个人？', '2026-01-01T10:00:00.000Z'),
    mk('itv_2', 'job_1', '另一场同名岗位面试', '薪资多少？', '2026-01-02T10:00:00.000Z'),
    mk('itv_3', 'job_2', '模拟面试 · 云帆科技', '还有几轮？', '2026-01-03T10:00:00.000Z'),
    mk('itv_4', null, '模拟面试 · 综合练习', '成长路径怎样？', '2026-01-04T10:00:00.000Z'),
    mk('itv_5', 'job_missing', '模拟面试 · 已删岗位', '业务方向？', '2026-01-05T10:00:00.000Z'),
    { id: 'itv_legacy', jobId: 'job_1', title: '旧会话', status: 'completed' },
  ];
  const summary = summarizeReversesByJob({ interviews, jobs });
  assert.equal(summary.total, 5);
  const byKey = new Map(summary.groups.map((g) => [g.jobId || '__none__', g]));
  assert.equal(byKey.get('job_1').jobTitle, 'AI 产品经理');
  assert.equal(byKey.get('job_1').company, '星河科技');
  assert.equal(byKey.get('job_1').count, 2);
  assert.equal(byKey.get('job_1').items.length, 2);
  assert.equal(byKey.get('job_1').items[0].question, '薪资多少？', '组内按时间倒序');
  assert.equal(byKey.get('job_1').items[0].interviewId, 'itv_2');
  assert.equal(byKey.get('job_2').count, 1);
  assert.equal(byKey.get('__none__').jobId, null);
  assert.equal(byKey.get('__none__').jobTitle, '综合练习');
  assert.equal(byKey.get('job_missing').jobTitle, '岗位已删除');
  assert.equal(summary.groups.length, 4);
});

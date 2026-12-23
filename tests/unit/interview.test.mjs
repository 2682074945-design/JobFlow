import test from 'node:test';
import assert from 'node:assert/strict';

import {
  QUESTION_BANK,
  getTopics,
  pickQuestionsFor,
  FOLLOW_UP_TEMPLATES,
} from '../../packages/knowledge/question-bank.mjs';
import { handlers } from '../../packages/ai/mock/interview.mjs';
import {
  planInterview,
  evaluateAnswer,
  decideNext,
  buildReport,
  answerReverse,
  extractTranscript,
  analyzeReview,
  aggregateQuestions,
  questionCountForDuration,
  normalizeEvaluation,
  sanitizeQuestionList,
  DIMENSION_KEYS,
  computeFollowUpDepth,
  maxQuestionsFor,
  normalizeAnalysis,
} from '../../packages/interview/engine.mjs';

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

/** 用 mock handlers 驱动的确定性 AI 客户端 */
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

const SAMPLE_JOB = {
  id: 'job_sample',
  title: '前端开发工程师',
  company: '星河科技',
  parsed: {
    skills: ['JavaScript', 'React', '性能优化'],
    keywords: ['前端', '组件化'],
    responsibilities: ['负责 Web 前端开发'],
    requirements: ['熟悉 React'],
  },
  jdText: '负责公司核心 Web 产品的前端开发，要求熟悉 JavaScript、React 与性能优化。',
};

const SAMPLE_RESUME = {
  resumeId: 'res_sample',
  name: '投递版简历',
  content: {
    basic: { name: '测试候选人', title: '前端工程师', location: '上海', summary: '三年 Web 前端开发经验' },
    skills: ['JavaScript', 'React', 'CSS'],
    items: [
      {
        id: 'item_1',
        type: 'project',
        title: '审批系统',
        org: '星河科技',
        role: '前端负责人',
        start: '2022.01',
        end: '2023.06',
        bullets: ['重构列表渲染，将首屏耗时降低 40%', '沉淀通用组件库'],
        tags: ['React'],
      },
      {
        id: 'item_2',
        type: 'experience',
        title: '前端实习生',
        org: '晨光数据',
        role: '前端开发',
        start: '2021.06',
        end: '2021.12',
        bullets: ['参与数据看板开发'],
        tags: [],
      },
    ],
  },
};

test('知识库：至少 60 道题、字段完整且 id 唯一', () => {
  assert.ok(QUESTION_BANK.length >= 60, `题库数量不足：${QUESTION_BANK.length}`);
  const ids = new Set();
  const validKinds = new Set(['opening', 'resume', 'job', 'behavior', 'technical', 'reverse']);
  for (const q of QUESTION_BANK) {
    assert.equal(typeof q.id, 'string');
    assert.ok(q.id.length > 0);
    assert.ok(!ids.has(q.id), `重复的题目 id: ${q.id}`);
    ids.add(q.id);
    assert.equal(typeof q.topic, 'string');
    assert.ok(q.topic.length > 0);
    assert.ok(validKinds.has(q.kind), `非法 kind: ${q.kind}`);
    assert.equal(typeof q.text, 'string');
    assert.ok(q.text.length >= 8, `题目过短: ${q.text}`);
    assert.ok(Array.isArray(q.tags) && q.tags.length > 0);
  }
  const topics = getTopics();
  assert.ok(topics.length >= 8);
  for (const t of ['通用行为面', '产品', '运营', '数据分析', '前端', '后端', '测试']) {
    assert.ok(topics.includes(t), `缺少主题：${t}`);
  }
  assert.ok(Array.isArray(FOLLOW_UP_TEMPLATES) && FOLLOW_UP_TEMPLATES.length >= 3);
});

test('知识库：pickQuestionsFor 按岗位匹配方向题，数量与确定性正确', () => {
  const cases = [
    [{ title: '前端开发工程师', parsed: { skills: ['JavaScript', 'React'] } }, '前端'],
    [{ title: '后端开发工程师', parsed: { skills: ['Java', 'MySQL', 'Redis'] } }, '后端'],
    [{ title: '产品经理', parsed: { skills: ['需求分析', 'PRD'] } }, '产品'],
    [{ title: '数据分析师', parsed: { skills: ['SQL', 'Python'] } }, '数据分析'],
    [{ title: '测试工程师', parsed: { skills: ['自动化测试'] } }, '测试'],
  ];
  for (const [job, expectedTopic] of cases) {
    const picked = pickQuestionsFor({ job, count: 8, round: '一面' });
    assert.equal(picked.length, 8);
    const directionCount = picked.filter((q) => q.topic === expectedTopic).length;
    assert.ok(directionCount >= 4, `${expectedTopic} 方向题占比不足：${directionCount}`);
    // 不相关方向不应混入（例如前端岗位不应出现后端题）
    const unrelated = picked.filter(
      (q) => !['通用行为面', '求职动机', expectedTopic].includes(q.topic)
    );
    assert.equal(unrelated.length, 0, `${expectedTopic} 岗位混入不相关题目：${unrelated.map((q) => q.topic).join(',')}`);
    // 确定性
    const again = pickQuestionsFor({ job, count: 8, round: '一面' });
    assert.deepEqual(again.map((q) => q.id), picked.map((q) => q.id));
    // 不修改题库
    assert.notEqual(again[0], picked[0]);
  }
  // 无岗位：通用练习，仍能返回足量不重复题目
  const general = pickQuestionsFor({ job: null, count: 6, round: '综合' });
  assert.equal(general.length, 6);
  assert.equal(new Set(general.map((q) => q.text)).size, 6);
  // 数量不足/超量都安全
  assert.ok(pickQuestionsFor({ job: null, count: 1 }).length >= 1);
  assert.ok(pickQuestionsFor({ job: null, count: 100 }).length <= 30);
});

test('mock interview.start：结合岗位/简历生成足量题单且确定性', () => {
  const payload = {
    job: SAMPLE_JOB,
    resume: SAMPLE_RESUME,
    style: 'standard',
    round: '一面',
    durationMin: 15,
    count: 6,
    knowledge: pickQuestionsFor({ job: SAMPLE_JOB, count: 8, round: '一面' }),
  };
  const r1 = handlers['interview.start'](clone(payload));
  const r2 = handlers['interview.start'](clone(payload));
  assert.deepEqual(r1, r2);
  assert.equal(r1.questions.length, 6);
  const kinds = new Set(r1.questions.map((q) => q.kind));
  for (const k of ['opening', 'resume', 'job', 'technical', 'behavior', 'reverse']) {
    assert.ok(kinds.has(k), `缺少题型 ${k}`);
  }
  for (const q of r1.questions) {
    assert.ok(q.text.length > 5 && q.text.length <= 230);
  }
  // 引用简历真实条目
  const allText = r1.questions.map((q) => q.text).join('\n');
  assert.ok(allText.includes('星河科技'), '应引用简历中的真实公司/条目名');
  assert.ok(/审批系统|前端实习生/.test(allText));
  // 不能出现简历里没有的经历名
  assert.ok(!allText.includes('腾讯') && !allText.includes('阿里'));

  // 无简历也能正常生成
  const noResume = handlers['interview.start']({ job: SAMPLE_JOB, count: 5, style: 'standard', round: '综合' });
  assert.equal(noResume.questions.length, 5);
  assert.ok(noResume.questions.every((q) => q.text.trim().length > 0));

  // 风格影响措辞
  const gentle = handlers['interview.start']({ ...clone(payload), style: 'gentle' });
  const stress = handlers['interview.start']({ ...clone(payload), style: 'stress' });
  assert.notDeepEqual(gentle.questions, stress.questions);
  assert.ok(gentle.questions[0].text.includes('放轻松'));
  assert.ok(/时间有限|直接说重点|直接回答/.test(stress.questions[0].text));
  // 不同 count
  for (const count of [3, 4, 5, 7, 8, 9]) {
    const r = handlers['interview.start']({ ...clone(payload), count });
    assert.equal(r.questions.length, count, `count=${count} 题数不符`);
  }
});

test('mock interview.evaluate：评分 55-90、维度有差异、引用原文、追问合理', () => {
  const question = { text: '请讲一个你主导的性能优化项目。', kind: 'technical' };
  const shortAnswer = '做过一些优化。';
  const rShort = handlers['interview.evaluate']({ job: SAMPLE_JOB, resume: SAMPLE_RESUME, question, answer: shortAnswer });
  assert.ok(rShort.evaluation.score >= 55 && rShort.evaluation.score <= 90);
  for (const k of DIMENSION_KEYS) {
    const v = rShort.evaluation.dimensions[k];
    assert.ok(Number.isInteger(v) && v >= 0 && v <= 100, `维度 ${k} 越界：${v}`);
  }
  assert.equal(new Set(Object.values(rShort.evaluation.dimensions)).size > 1, true, '五维应有差异');
  assert.ok(shortAnswer.includes(rShort.evaluation.quotedPhrase));
  assert.ok(rShort.evaluation.feedback.length > 10);
  assert.ok(rShort.evaluation.strengths.length >= 1);
  assert.ok(rShort.evaluation.improvements.length >= 1);
  assert.ok(rShort.evaluation.improvedAnswer.length > 10);
  assert.equal(typeof rShort.followUp, 'string');
  assert.ok(rShort.followUp.length > 0, '过短回答应给出追问');

  const strongAnswer =
    '首先交代背景：在星河科技负责审批系统前端重构，目标是解决列表卡顿问题。其次我主导了虚拟列表与组件拆分，使用 React 和性能剖析工具定位瓶颈，将首屏耗时降低了 40%，页面交互响应提升了 35%，覆盖了 2000 多名日活用户。然后我推动建立了性能监控看板，每周跟踪首屏时间、长任务数量和接口耗时三项指标，并把排查步骤写成文档，帮助两位新同事在两周内独立完成优化。最后我沉淀了通用组件库并组织团队复盘，形成可复用的性能优化清单，后续三个项目直接复用，累计节省了约 15 人日的重复开发工作量，该方案也推广到了移动端 H5 页面，团队整体的发布质量和稳定性都有明显改善，我也因此获得了季度优秀员工提名。';
  const rStrong = handlers['interview.evaluate']({ job: SAMPLE_JOB, resume: SAMPLE_RESUME, question, answer: strongAnswer });
  assert.ok(rStrong.evaluation.score > rShort.evaluation.score, '充分回答得分应更高');
  assert.ok(rStrong.evaluation.score <= 90);
  assert.ok(strongAnswer.includes(rStrong.evaluation.quotedPhrase));
  assert.ok(rStrong.evaluation.quotedPhrase.length <= 30);
  assert.equal(rStrong.followUp, null, '长且有数据/结构的回答不应继续追问');
  // 确定性
  const again = handlers['interview.evaluate']({ job: SAMPLE_JOB, resume: SAMPLE_RESUME, question, answer: strongAnswer });
  assert.deepEqual(again, rStrong);
});

test('mock interview.next：按 planned 返回未问题目，全部问完返回 null', () => {
  const planned = [
    { text: '题目一', kind: 'opening' },
    { text: '题目二', kind: 'technical' },
    { text: '题目三', kind: 'behavior' },
  ];
  const r1 = handlers['interview.next']({
    job: SAMPLE_JOB,
    planned,
    question: { text: '题目一', kind: 'opening' },
    history: [],
  });
  assert.deepEqual(r1.question, { text: '题目二', kind: 'technical' });
  const r2 = handlers['interview.next']({
    job: SAMPLE_JOB,
    planned,
    question: { text: '题目二', kind: 'technical' },
    history: [{ question: '题目一' }, { question: '题目二' }],
  });
  assert.deepEqual(r2.question, { text: '题目三', kind: 'behavior' });
  const r3 = handlers['interview.next']({
    job: SAMPLE_JOB,
    planned,
    question: { text: '题目三', kind: 'behavior' },
    history: [{ question: '题目一' }, { question: '题目二' }, { question: '题目三' }],
  });
  assert.equal(r3.question, null);
  // 无 planned 时按题库生成新题
  const r4 = handlers['interview.next']({ job: SAMPLE_JOB, planned: [], question: null, history: [] });
  assert.ok(r4.question && r4.question.text.length > 5);
});

test('mock interview.reverse / report / review.extract / review.analyze', () => {
  const rev = handlers['interview.reverse']({
    job: SAMPLE_JOB,
    question: '请问团队氛围和成长机会怎么样？',
    history: [],
  });
  assert.equal(typeof rev.answer, 'string');
  assert.ok(rev.answer.length > 20);
  assert.ok(rev.answer.includes('星河科技') || rev.answer.includes('前端开发工程师'));
  assert.ok(/以实际沟通为准|以实际.*为准/.test(rev.answer));

  // 薪资问题不编造具体数字
  const salary = handlers['interview.reverse']({ job: SAMPLE_JOB, question: '这个岗位薪资多少？' });
  assert.ok(!/\d+\s*[kK万]/.test(salary.answer), '不应编造具体薪资数字');
  assert.ok(/实际沟通|书面 offer|HR/.test(salary.answer));

  const questions = [
    {
      text: '请做自我介绍',
      kind: 'opening',
      answer: '我是测试候选人，有三年经验。',
      answeredAt: '2024-01-01T00:00:00.000Z',
      evaluation: {
        score: 62,
        dimensions: { content: 64, structure: 60, evidence: 58, depth: 60, clarity: 68 },
        feedback: '回答较简短，缺少量化结果。',
        strengths: ['能够正面回应问题'],
        improvements: ['补充量化结果', '用 STAR 结构展开'],
        improvedAnswer: '按 STAR 结构展开。',
        quotedPhrase: '我是测试候选人',
      },
    },
    {
      text: '请讲一个你主导的性能优化项目',
      kind: 'technical',
      answer: '首先在星河科技负责审批系统重构，将首屏耗时降低 40%，覆盖 2000 名用户，最后组织复盘沉淀组件库。',
      answeredAt: '2024-01-01T00:01:00.000Z',
      evaluation: {
        score: 84,
        dimensions: { content: 86, structure: 84, evidence: 88, depth: 80, clarity: 82 },
        feedback: '回答完整，数据充分。',
        strengths: ['有数据支撑'],
        improvements: ['突出个人贡献'],
        improvedAnswer: '继续保持。',
        quotedPhrase: '首先在星河科技负责审批系统重构',
      },
    },
    {
      text: '未作答的题目',
      kind: 'behavior',
      answer: '',
      answeredAt: null,
      evaluation: { score: 100 },
    },
  ];
  const rep = handlers['interview.report']({ job: SAMPLE_JOB, resume: SAMPLE_RESUME, questions });
  const report = rep.report;
  assert.ok(report.overallScore >= 55 && report.overallScore <= 90);
  assert.ok(report.summary.length > 10);
  assert.ok(report.strengths.length >= 1 && report.weaknesses.length >= 1);
  assert.ok(report.suggestions.length >= 2);
  assert.ok(report.nextPractice.length >= 2 && report.nextPractice.length <= 4);
  assert.ok(report.nextPractice[0].includes('自我介绍') || report.nextPractice[0].includes('请做自我介绍'), '应优先低分题');
  for (const k of DIMENSION_KEYS) assert.ok(report.dimensions[k] >= 0 && report.dimensions[k] <= 100);

  // 逐字稿切分：标签形式
  const transcript = [
    '面试官：请先做一个自我介绍。',
    '候选人：我是测试候选人，有三年产品经验，擅长需求分析。',
    '面试官：请讲一次你推动跨部门协作的经历。',
    '候选人：在星河科技，我首先梳理了三个部门的流程，其次组织评审，最终上线后审批耗时缩短 40%。',
    '面试官：你还有什么想问的吗？',
    '候选人：想了解团队未来的业务重点。',
  ].join('\n');
  const ex = handlers['review.extract']({ transcript });
  assert.equal(ex.items.length, 3);
  assert.ok(ex.items[0].question.includes('自我介绍'));
  assert.ok(ex.items[0].answer.includes('测试候选人'));
  assert.ok(ex.items.every((it) => it.question && it.answer && it.topic));

  // 空行分隔 / 无标签单段也能至少 1 条
  const exBlank = handlers['review.extract']({
    transcript: '请介绍一下你的项目。\n\n我从零搭建了审批系统，将审批耗时缩短 40%。',
  });
  assert.ok(exBlank.items.length >= 1);
  const exSingle = handlers['review.extract']({ transcript: '面试过程比较简短，只聊了项目经历和求职动机。' });
  assert.ok(exSingle.items.length >= 1);
  assert.ok(exSingle.items[0].answer.length > 0);

  const an = handlers['review.analyze']({ items: ex.items, job: SAMPLE_JOB });
  const analysis = an.analysis;
  assert.ok(analysis.overallScore >= 55 && analysis.overallScore <= 90);
  assert.equal(analysis.items.length, ex.items.length);
  for (const it of analysis.items) {
    assert.ok(it.score >= 55 && it.score <= 90);
    assert.ok(it.feedback.length > 8);
    assert.ok(it.improvedAnswer.length > 10);
    assert.equal(it.question.length > 0, true);
  }
  for (const k of DIMENSION_KEYS) assert.ok(analysis.dimensions[k] >= 0 && analysis.dimensions[k] <= 100);
  assert.ok(analysis.summary.length > 10);
  assert.ok(analysis.strengths.length >= 1 && analysis.weaknesses.length >= 1 && analysis.suggestions.length >= 2);
});

test('engine：questionCountForDuration 与 aggregateQuestions（未作答不计分）', () => {
  assert.equal(questionCountForDuration(10), 5);
  assert.equal(questionCountForDuration(15), 5);
  assert.ok([6, 7].includes(questionCountForDuration(30)));
  assert.ok([8, 9].includes(questionCountForDuration(45)));
  assert.ok([8, 9].includes(questionCountForDuration(60)));
  assert.ok(questionCountForDuration(5) >= 3);
  assert.ok(questionCountForDuration(undefined) >= 3);

  const questions = [
    {
      answeredAt: '2024-01-01T00:00:00.000Z',
      evaluation: { score: 60, dimensions: { content: 60, structure: 62, evidence: 58, depth: 64, clarity: 66 } },
    },
    {
      answeredAt: '2024-01-01T00:01:00.000Z',
      evaluation: { score: 81, dimensions: { content: 82, structure: 80, evidence: 84, depth: 78, clarity: 86 } },
    },
    {
      answeredAt: null,
      answer: '未提交答案',
      evaluation: { score: 100, dimensions: { content: 100, structure: 100, evidence: 100, depth: 100, clarity: 100 } },
    },
  ];
  const agg = aggregateQuestions(questions);
  assert.equal(agg.count, 2);
  assert.equal(agg.overallScore, Math.round((60 + 81) / 2));
  assert.equal(agg.dimensions.content, 71);
  assert.equal(agg.dimensions.clarity, 76);
  // 没有已答题
  const empty = aggregateQuestions([questions[2]]);
  assert.equal(empty.count, 0);
  assert.equal(empty.overallScore, 0);
  assert.deepEqual(empty.dimensions, { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 });
});

test('engine：planInterview 调用 interview.start，清洗空题/超长/非法 kind 并补齐', async () => {
  const ai = mockAI();
  const plan = await planInterview({
    ai,
    job: SAMPLE_JOB,
    resume: SAMPLE_RESUME,
    style: 'standard',
    round: '一面',
    durationMin: 15,
  });
  assert.equal(plan.questions.length, 5);
  const call = ai.calls.find((c) => c.task === 'interview.start');
  assert.ok(call, '应调用 interview.start');
  assert.equal(call.payload.count, 5);
  assert.ok(Array.isArray(call.payload.knowledge) && call.payload.knowledge.length <= 8 && call.payload.knowledge.length >= 3);
  assert.ok(call.payload.job.title === SAMPLE_JOB.title);
  assert.ok(call.payload.resume.content.items.length >= 1);
  assert.ok(call.payload.job.jdText.length <= 1200);
  assert.ok(call.payload.resume.content.basic.name !== undefined);
  assert.ok(typeof call.system === 'string' && call.system.includes('JSON'));
  assert.ok(typeof call.user === 'string' && call.user.length > 20);

  // 脏数据：空题、重复、超长、非法 kind，只返回 1 题 → 应清洗并补齐到 5 题
  const dirtyAI = {
    calls: [],
    chat: async ({ task }) => {
      if (task === 'interview.start') {
        return {
          questions: [
            { text: '   ', kind: 'behavior' },
            { text: '请介绍一下你自己', kind: 'opening' },
            { text: '请介绍一下你自己', kind: 'opening' },
            'x'.repeat(500),
            { text: '请讲讲你的项目', kind: 'not-a-kind' },
          ],
        };
      }
      throw new Error(`unexpected task ${task}`);
    },
  };
  const cleaned = await planInterview({ ai: dirtyAI, job: SAMPLE_JOB, style: 'stress', round: '二面', durationMin: 45 });
  assert.equal(cleaned.questions.length, 8);
  assert.ok(cleaned.questions.every((q) => q.text.length > 0 && q.text.length <= 180));
  assert.equal(new Set(cleaned.questions.map((q) => q.text)).size, cleaned.questions.length);
  const validKinds = ['opening', 'resume', 'job', 'behavior', 'technical', 'reverse'];
  for (const q of cleaned.questions) assert.ok(validKinds.includes(q.kind));

  // 极端：AI 返回空对象 → 全部用知识库/固定题补齐
  const emptyAI = { chat: async () => ({}) };
  const filled = await planInterview({ ai: emptyAI, job: null, style: 'gentle', round: '综合', durationMin: 10 });
  assert.ok(filled.questions.length >= 3);
  assert.ok(filled.questions.every((q) => q.text.length > 3));
  // sanitizeQuestionList 纯函数
  const sanitized = sanitizeQuestionList([null, 12, { text: '有效问题一', kind: 'weird' }], { count: 3, job: SAMPLE_JOB });
  assert.equal(sanitized.length, 3);
  assert.equal(sanitized[0].text, '有效问题一');
});

test('engine：evaluateAnswer 清洗 bounds 与 quotedPhrase 兜底', async () => {
  const ai = mockAI();
  const answer = '我在星河科技负责审批系统前端优化，将首屏耗时降低了 40%。';
  const { evaluation, followUp } = await evaluateAnswer({
    ai,
    job: SAMPLE_JOB,
    resume: SAMPLE_RESUME,
    style: 'standard',
    question: { id: 'q_1', text: '请讲讲你主导的优化项目', kind: 'technical' },
    answer,
    history: [],
  });
  assert.ok(evaluation.score >= 0 && evaluation.score <= 100);
  for (const k of DIMENSION_KEYS) {
    assert.ok(evaluation.dimensions[k] >= 0 && evaluation.dimensions[k] <= 100);
  }
  assert.ok(answer.includes(evaluation.quotedPhrase));
  assert.ok(followUp === null || typeof followUp === 'string');

  // 越界 AI 输出 → 清洗
  const badAI = {
    chat: async () => ({
      evaluation: {
        score: 999,
        dimensions: { content: -20, structure: 500, evidence: 'abc', depth: 88, clarity: 70 },
        feedback: '',
        strengths: [],
        improvements: '不是数组',
        improvedAnswer: '',
        quotedPhrase: '回答里根本没有这句话',
        summary: 123,
      },
      followUp: '   ',
    }),
  };
  const cleaned = await evaluateAnswer({
    ai: badAI,
    job: null,
    answer,
    question: { text: '问题', kind: 'behavior' },
  });
  assert.equal(cleaned.evaluation.score, 100);
  assert.equal(cleaned.evaluation.dimensions.content, 0);
  assert.equal(cleaned.evaluation.dimensions.structure, 100);
  assert.ok(cleaned.evaluation.dimensions.evidence >= 0 && cleaned.evaluation.dimensions.evidence <= 100);
  assert.ok(cleaned.evaluation.feedback.length > 0);
  assert.ok(Array.isArray(cleaned.evaluation.strengths) && cleaned.evaluation.strengths.length >= 1);
  assert.ok(Array.isArray(cleaned.evaluation.improvements) && cleaned.evaluation.improvements.length >= 1);
  assert.ok(cleaned.evaluation.improvedAnswer.length > 0);
  assert.ok(answer.includes(cleaned.evaluation.quotedPhrase), 'quotedPhrase 必须来自回答原文');
  assert.equal(cleaned.followUp, null);

  // normalizeEvaluation 纯函数：quotedPhrase 为原文前 30 字以内
  const ev = normalizeEvaluation({ score: 150, dimensions: {}, quotedPhrase: '不存在' }, '这是一段很长的回答原文，用来测试引用短语的兜底逻辑是否正确。');
  assert.equal(ev.score, 100);
  assert.ok(ev.quotedPhrase.length > 0 && ev.quotedPhrase.length <= 30);
  assert.ok('这是一段很长的回答原文，用来测试引用短语的兜底逻辑是否正确。'.includes(ev.quotedPhrase));
});

test('engine：decideNext 追问深度上限 2 与 maxQuestions = planned + 3 上限', async () => {
  // 1) followUp 优先返回追问
  const planned = [
    { text: '题目一', kind: 'opening' },
    { text: '题目二', kind: 'technical' },
    { text: '题目三', kind: 'behavior' },
  ];
  let aiCalls = 0;
  const ai = {
    chat: async () => {
      aiCalls += 1;
      return { question: { text: '新的题目', kind: 'behavior' } };
    },
  };
  const q0 = { id: 'q0', text: '题目一', kind: 'opening', isFollowUp: false, rootId: 'q0' };
  const r1 = await decideNext({
    ai,
    job: SAMPLE_JOB,
    question: q0,
    answer: '回答',
    history: [],
    askedCount: 1,
    planned,
    followUp: '能再具体说说吗？',
  });
  assert.equal(r1.isFollowUp, true);
  assert.equal(r1.question.text, '能再具体说说吗？');
  assert.equal(r1.question.kind, 'opening');
  assert.equal(r1.question.isFollowUp, true);
  assert.equal(aiCalls, 0, '有追问时不应调用 interview.next');

  // 2) 追问深度：原题 0 → 追问1(1) → 追问2(2) → 第三次不再追问
  const f1 = { id: 'f1', text: '追问一', kind: 'opening', isFollowUp: true, rootId: 'q0' };
  const f2 = { id: 'f2', text: '追问二', kind: 'opening', isFollowUp: true, rootId: 'q0' };
  assert.equal(computeFollowUpDepth([q0], q0), 0);
  assert.equal(computeFollowUpDepth([q0], f1), 1);
  assert.equal(computeFollowUpDepth([q0, f1], f2), 2);
  const r2 = await decideNext({
    ai,
    question: f1,
    answer: '回答',
    history: [q0],
    askedCount: 2,
    planned,
    followUp: '再追问一层？',
  });
  assert.equal(r2.isFollowUp, true, '深度 1 时仍允许一次追问');
  const r3 = await decideNext({
    ai,
    question: f2,
    answer: '回答',
    history: [q0, f1],
    askedCount: 3,
    planned,
    followUp: '第三次追问？',
  });
  assert.equal(r3.isFollowUp, false, '深度达到 2 后不再追问');
  assert.equal(aiCalls, 1, '不再追问时应调用 interview.next');
  assert.equal(r3.question.text, '新的题目');

  // 3) maxQuestions = planned + 3：AI 每次都返回新题时也必须在达到上限后返回 null
  assert.equal(maxQuestionsFor(planned), 6);
  let aiSeq = 0;
  const alwaysAI = {
    chat: async () => {
      aiSeq += 1;
      return { question: { text: `新题 ${aiSeq}`, kind: 'behavior' } };
    },
  };
  let asked = 0;
  let last = null;
  let guard = 0;
  while (guard < 12) {
    guard += 1;
    const q = { id: `q_${guard}`, text: `当前题 ${guard}`, kind: 'behavior', isFollowUp: false };
    asked += 1;
    last = await decideNext({
      ai: alwaysAI,
      question: q,
      answer: '回答',
      history: Array.from({ length: asked - 1 }, (_, i) => ({ question: `当前题 ${i + 1}`, kind: 'behavior' })),
      askedCount: asked,
      planned,
      followUp: null,
    });
    if (!last.question) break;
  }
  // planned=3 → maxQuestions=6，已答题数达到 6 时不能再追加第 7 题
  assert.equal(asked, 6);
  assert.equal(last.question, null);
  assert.equal(asked + 1 > maxQuestionsFor(planned), true);
});

test('engine：buildReport 只聚合已答题，AI 为空时本地兜底并合并去重', async () => {
  const questions = [
    {
      text: '请做自我介绍',
      kind: 'opening',
      answer: '我是测试候选人。',
      answeredAt: '2024-01-01T00:00:00.000Z',
      evaluation: {
        score: 58,
        dimensions: { content: 60, structure: 56, evidence: 55, depth: 58, clarity: 64 },
        feedback: '自我介绍偏短，缺少与岗位的关联。',
        strengths: ['表达清晰'],
        improvements: ['补充与岗位相关的经历亮点', '说明求职动机'],
        improvedAnswer: '',
      },
    },
    {
      text: '请讲讲你的性能优化项目',
      kind: 'technical',
      answer: '我主导了首屏优化，耗时降低 40%。',
      answeredAt: '2024-01-01T00:02:00.000Z',
      evaluation: {
        score: 82,
        dimensions: { content: 84, structure: 80, evidence: 86, depth: 78, clarity: 82 },
        feedback: '能结合数据说明优化效果，逻辑清晰。',
        strengths: ['数据支撑充分'],
        improvements: ['补充个人贡献'],
        improvedAnswer: '',
      },
    },
    {
      text: '未作答题',
      kind: 'behavior',
      answer: '',
      answeredAt: null,
      evaluation: {
        score: 100,
        dimensions: { content: 100, structure: 100, evidence: 100, depth: 100, clarity: 100 },
      },
    },
  ];
  // AI 返回空内容（甚至有错误分数）→ 使用本地计算与兜底
  const emptyAI = {
    chat: async () => ({ report: { overallScore: 1, dimensions: {}, summary: '', strengths: [], weaknesses: [], suggestions: [], nextPractice: [] } }),
  };
  const report = await buildReport({ ai: emptyAI, job: SAMPLE_JOB, resume: SAMPLE_RESUME, questions });
  assert.equal(report.overallScore, Math.round((58 + 82) / 2));
  assert.equal(report.dimensions.content, Math.round((60 + 84) / 2));
  assert.equal(report.dimensions.evidence, Math.round((55 + 86) / 2));
  assert.ok(report.summary.length > 10 && report.summary.includes('2'));
  assert.ok(report.strengths.length >= 1);
  assert.ok(report.strengths.some((s) => s.includes('数据支撑充分') || s.includes('逻辑清晰')));
  assert.ok(report.weaknesses.some((w) => w.includes('自我介绍') || w.includes('补充')));
  assert.ok(report.suggestions.length >= 2);
  assert.ok(report.nextPractice.length >= 2 && report.nextPractice.length <= 4);
  assert.equal(report.nextPractice[0], '请做自我介绍', 'nextPractice 应优先最低分题');
  // 未作答题目不计入
  assert.ok(!JSON.stringify(report).includes('未作答题'));
  // AI 抛错时仍能兜底
  const failingAI = { chat: async () => { throw new Error('AI 超时'); } };
  const fallback = await buildReport({ ai: failingAI, job: null, questions });
  assert.equal(fallback.overallScore, 70);
  assert.ok(fallback.nextPractice.length >= 2);
  // 只有 1 题已答时 nextPractice 至少 2 条
  const oneReport = await buildReport({ ai: emptyAI, job: null, questions: [questions[0], questions[2]] });
  assert.equal(oneReport.overallScore, 58);
  assert.ok(oneReport.nextPractice.length >= 2);
});

test('engine：answerReverse / extractTranscript / analyzeReview 清洗', async () => {
  const ai = mockAI();
  const rev = await answerReverse({ ai, job: SAMPLE_JOB, question: '团队氛围如何？', history: [] });
  assert.ok(rev.answer.length > 10);

  const ex = await extractTranscript({
    ai,
    transcript: '面试官：请介绍一下自己。\n候选人：我是测试候选人，做过三个前端项目。\n面试官：为什么应聘？\n候选人：因为喜欢这个方向。',
  });
  assert.equal(ex.items.length, 2);
  assert.ok(ex.items.every((it) => it.question && it.answer));

  // AI 返回脏 items 时清洗过滤
  const dirtyAI = {
    chat: async () => ({
      items: [
        { question: '', answer: '答', topic: '产品' },
        { question: '有效问题', answer: '有效回答', topic: '' },
        { question: '另一个问题', answer: '' },
      ],
    }),
  };
  const ex2 = await extractTranscript({ ai: dirtyAI, transcript: '原始逐字稿' });
  assert.equal(ex2.items.length, 1);
  assert.equal(ex2.items[0].question, '有效问题');
  assert.equal(ex2.items[0].topic, '综合');
  // 空 AI items → 本地兜底至少 1 条
  const ex3 = await extractTranscript({ ai: { chat: async () => ({ items: [] }) }, transcript: '这是一段没有标签的逐字稿内容。' });
  assert.ok(ex3.items.length >= 1);

  // analyzeReview 清洗：补齐缺失字段、对齐 items 数量
  const items = [
    { question: '问题一', answer: '首先我负责了需求分析，最终转化率提升 10%。', topic: '产品' },
    { question: '问题二', answer: '我做了用户访谈。', topic: '产品' },
  ];
  const an = await analyzeReview({ ai: { chat: async () => ({ analysis: { overallScore: 999, items: [{ score: -5, feedback: '' }] } }) }, items, job: null });
  const analysis = an.analysis;
  assert.equal(analysis.overallScore, 100);
  assert.equal(analysis.items.length, 2);
  assert.equal(analysis.items[0].question, '问题一');
  assert.equal(analysis.items[1].answer, '我做了用户访谈。');
  for (const it of analysis.items) {
    assert.ok(it.score >= 0 && it.score <= 100);
    assert.ok(it.feedback.length > 0);
    assert.ok(it.improvedAnswer.length > 0);
  }
  for (const k of DIMENSION_KEYS) assert.ok(analysis.dimensions[k] >= 0 && analysis.dimensions[k] <= 100);
  assert.ok(analysis.summary.length > 0);
  assert.ok(analysis.strengths.length >= 1 && analysis.weaknesses.length >= 1 && analysis.suggestions.length >= 1);

  // normalizeAnalysis：overallScore 缺失时取逐题均值
  const normalized = normalizeAnalysis({ items: [{ score: 60 }, { score: 80 }] }, items);
  assert.equal(normalized.overallScore, 70);
  assert.equal(normalized.items.length, 2);
});

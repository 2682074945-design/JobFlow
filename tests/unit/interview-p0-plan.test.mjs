import test from 'node:test';
import assert from 'node:assert/strict';

import { handlers } from '../../packages/ai/mock/index.mjs';
import {
  stableHash,
  buildJobKey,
  buildResumeVersionKey,
  fingerprintInputOf,
  questionSetFingerprint,
  isQuestionSetStale,
  competencyForQuestion,
  buildQuestionObject,
  planInterviewP0,
  FINGERPRINT_VERSION,
} from '../../packages/interview/p0-plan.mjs';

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

const JOB_A = {
  id: 'job_ai_1',
  title: 'AI 产品经理',
  company: '星河科技',
  jdText: '负责 AI 客服知识库问答改版，关注意图识别、命中率与人工转接兜底。',
  parsed: {
    skills: ['AI 产品', '数据分析'],
    keywords: ['RAG', '意图识别'],
    responsibilities: ['负责 AI 产品需求与效果评估'],
    requirements: ['2 年以上产品经验'],
  },
};

const JOB_B_SAME_TITLE = {
  ...JOB_A,
  id: 'job_ai_2',
  company: '另一家公司',
};

const RESUME_V3 = {
  resumeId: 'res_ai_v3',
  name: '投递版 V3',
  lockedAt: '2026-12-01T00:00:00.000Z',
  content: {
    basic: { name: '测试候选人', title: 'AI 产品经理', photo: '' },
    skills: ['AI 产品', '数据分析'],
    items: [
      {
        id: 'item_1',
        type: 'project',
        title: 'AI 客服知识库问答改版',
        org: '星河科技',
        role: '产品实习生',
        bullets: ['意图识别与人工转接兜底'],
      },
    ],
  },
};

test('p0-plan：stableHash 确定性，buildJobKey 归一化空白，简历版本 key 忽略照片/lockedAt', () => {
  assert.equal(stableHash('abc'), stableHash('abc'));
  assert.notEqual(stableHash('abc'), stableHash('abd'));
  assert.equal(typeof stableHash(''), 'string');

  const spaced = clone(JOB_A);
  spaced.jdText = `  ${JOB_A.jdText.replace('，', ' ， ')}  `;
  spaced.parsed.skills = JOB_A.parsed.skills.map((s) => ` ${s} `);
  assert.equal(buildJobKey(JOB_A), buildJobKey(spaced));

  const key = buildResumeVersionKey(RESUME_V3);
  assert.equal(key.resumeId, 'res_ai_v3');
  assert.equal(key.name, '投递版 V3');
  assert.equal(typeof key.hash, 'string');

  const withPhoto = clone(RESUME_V3);
  withPhoto.content.basic.photo = 'data:image/png;base64,AAAA';
  withPhoto.lockedAt = '2027-01-01T00:00:00.000Z';
  assert.equal(buildResumeVersionKey(withPhoto).hash, key.hash, '照片/lockedAt 不应影响简历内容指纹');

  const changed = clone(RESUME_V3);
  changed.content.items[0].bullets = ['新增了另一段经历描述'];
  assert.notEqual(buildResumeVersionKey(changed).hash, key.hash);
});

test('p0-plan：题库指纹 = 岗位关键内容 + 简历版本，变化即失效，同名岗位跨公司不串', () => {
  const base = questionSetFingerprint({ job: JOB_A, resumeSnapshot: RESUME_V3, round: '一面', style: 'standard' });
  assert.ok(base.startsWith('qf_v1_'));
  assert.equal(
    base,
    questionSetFingerprint({ job: clone(JOB_A), resumeSnapshot: clone(RESUME_V3), round: '一面', style: 'standard' })
  );

  // 岗位 JD / 公司变化 → 指纹变化（同名岗位跨公司不串）
  const jdChanged = { ...clone(JOB_A), jdText: `${JOB_A.jdText} 需要熟悉 RAG 评估。` };
  assert.notEqual(
    questionSetFingerprint({ job: jdChanged, resumeSnapshot: RESUME_V3, round: '一面', style: 'standard' }),
    base
  );
  assert.notEqual(
    questionSetFingerprint({ job: JOB_B_SAME_TITLE, resumeSnapshot: RESUME_V3, round: '一面', style: 'standard' }),
    base
  );

  // 简历版本内容变化 → 指纹变化
  const resumeChanged = clone(RESUME_V3);
  resumeChanged.content.items[0].title = '另一个项目';
  assert.notEqual(
    questionSetFingerprint({ job: JOB_A, resumeSnapshot: resumeChanged, round: '一面', style: 'standard' }),
    base
  );

  // 轮次/风格变化 → 指纹变化
  assert.notEqual(
    questionSetFingerprint({ job: JOB_A, resumeSnapshot: RESUME_V3, round: 'HR面', style: 'standard' }),
    base
  );
  assert.notEqual(
    questionSetFingerprint({ job: JOB_A, resumeSnapshot: RESUME_V3, round: '一面', style: 'stress' }),
    base
  );

  const input = fingerprintInputOf({ job: JOB_A, resumeSnapshot: RESUME_V3, round: '一面', style: 'standard' });
  assert.equal(input.version, FINGERPRINT_VERSION);
  assert.equal(input.jobId, 'job_ai_1');
  assert.equal(input.jobTitle, 'AI 产品经理');
  assert.equal(input.company, '星河科技');
  assert.equal(input.resumeId, 'res_ai_v3');
  assert.equal(input.resumeName, '投递版 V3');
  assert.equal(input.round, '一面');
  assert.equal(input.style, 'standard');
  assert.equal(typeof input.jobKeyHash, 'string');
  assert.equal(typeof input.resumeHash, 'string');
});

test('p0-plan：isQuestionSetStale 判定旧数据缺失/指纹不一致/一致', () => {
  const fp = questionSetFingerprint({ job: JOB_A, resumeSnapshot: RESUME_V3, round: '一面', style: 'standard' });
  assert.equal(isQuestionSetStale('', fp), true);
  assert.equal(isQuestionSetStale(null, fp), true);
  assert.equal(isQuestionSetStale(undefined, fp), true);
  assert.equal(isQuestionSetStale(fp, fp), false);
  assert.equal(isQuestionSetStale({ questionSetFingerprint: fp }, fp), false);
  assert.equal(
    isQuestionSetStale(fp, { job: JOB_A, resumeSnapshot: RESUME_V3, round: '一面', style: 'standard' }),
    false
  );
  assert.equal(
    isQuestionSetStale(fp, { job: JOB_B_SAME_TITLE, resumeSnapshot: RESUME_V3, round: '一面', style: 'standard' }),
    true
  );
  assert.equal(isQuestionSetStale(fp, ''), true);
});

test('p0-plan：competencyForQuestion 与 buildQuestionObject 字段完整', () => {
  assert.equal(competencyForQuestion({ kind: 'opening', text: '自我介绍' }), '自我表达');
  assert.equal(competencyForQuestion({ kind: 'resume', text: '项目经历' }), '经历复盘');
  assert.equal(competencyForQuestion({ kind: 'job', text: '岗位理解' }), '岗位理解');
  assert.equal(competencyForQuestion({ kind: 'behavior', text: '冲突' }), '行为面试');
  assert.equal(competencyForQuestion({ kind: 'technical', text: 'SQL 索引' }), '专业技能');
  assert.equal(competencyForQuestion({ kind: 'reverse', text: '反问' }), '反问');
  assert.equal(competencyForQuestion({ kind: 'unknown', text: '请做自我介绍' }), '自我表达');
  // 无合法 kind 时按文本推断（index=0 无明确线索默认 opening → 自我表达）
  assert.equal(competencyForQuestion({ kind: '', text: '没有明确类型的问题' }), '自我表达');

  const q = buildQuestionObject({
    id: 'q_1',
    index: 0,
    text: '请结合项目讲讲你的做法。',
    kind: 'resume',
    isFollowUp: false,
    at: '2026-12-25T00:00:00.000Z',
    sourceJobId: 'job_ai_1',
    sourceJobTitle: 'AI 产品经理',
    sourceCompany: '星河科技',
    resumeVersion: { resumeId: 'res_ai_v3', name: '投递版 V3', lockedAt: '2026-12-01T00:00:00.000Z', contentHash: 'abc' },
    competency: '',
    fingerprint: 'qf_v1_test',
    origin: 'planned',
  });
  assert.equal(q.id, 'q_1');
  assert.equal(q.rootId, 'q_1');
  assert.equal(q.isFollowUp, false);
  assert.equal(q.sourceJobId, 'job_ai_1');
  assert.equal(q.sourceJobTitle, 'AI 产品经理');
  assert.equal(q.sourceCompany, '星河科技');
  assert.equal(q.resumeVersion.contentHash, 'abc');
  assert.equal(q.competency, '经历复盘');
  assert.equal(q.fingerprint, 'qf_v1_test');
  assert.equal(q.source, 'resume');
  assert.equal(q.origin, 'planned');
  assert.equal(q.answer, '');
  assert.equal(q.answeredAt, null);
  assert.equal(q.evaluation, null);
  assert.equal(q.askedAt, '2026-12-25T00:00:00.000Z');

  const follow = buildQuestionObject({
    id: 'q_2',
    index: 1,
    text: '你说的优化具体改了什么？',
    kind: 'technical',
    isFollowUp: true,
    rootId: 'q_1',
    at: '2026-12-25T00:01:00.000Z',
    fingerprint: 'qf_v1_test',
  });
  assert.equal(follow.isFollowUp, true);
  assert.equal(follow.rootId, 'q_1');
  assert.equal(follow.origin, 'follow_up');
  assert.equal(follow.source, 'knowledge');
  assert.equal(follow.competency, '专业技能');
  assert.equal(follow.rootId === follow.id, false);

  const retry = buildQuestionObject({
    text: '原题复练文本',
    kind: 'behavior',
    origin: 'retry',
    retryOfQuestionId: 'q_1',
    fingerprint: 'qf_v1_test',
  });
  assert.equal(retry.origin, 'retry');
  assert.equal(retry.retryOfQuestionId, 'q_1');
  assert.ok(retry.id.startsWith('q_'));
  assert.equal(retry.rootId, retry.id);
});

test('p0-plan：planInterviewP0 生成题单并补能力项/来源/指纹', async () => {
  const ai = mockAI();
  const result = await planInterviewP0({
    ai,
    job: JOB_A,
    resume: RESUME_V3,
    style: 'standard',
    round: '一面',
    durationMin: 15,
    knowledge: [],
  });
  assert.equal(result.reused, false);
  assert.ok(result.fingerprint.startsWith('qf_v1_'));
  assert.equal(
    result.fingerprint,
    questionSetFingerprint({ job: JOB_A, resumeSnapshot: RESUME_V3, round: '一面', style: 'standard' })
  );
  assert.equal(result.fingerprintInput.jobId, 'job_ai_1');
  assert.equal(result.planned.length, 5);
  for (const item of result.planned) {
    assert.equal(typeof item.text, 'string');
    assert.ok(item.text.length > 0);
    assert.ok(['opening', 'resume', 'job', 'behavior', 'technical', 'reverse'].includes(item.kind));
    assert.ok(typeof item.competency === 'string' && item.competency.length > 0);
    assert.ok(['job', 'resume', 'behavior', 'knowledge'].includes(item.source));
  }
  assert.equal(ai.calls.length, 1);
  assert.equal(ai.calls[0].task, 'interview.start');
  assert.equal(ai.calls[0].payload.job.title, 'AI 产品经理');
});

test('p0-plan：同岗位同简历复用不调 AI，JD/简历变化或强制重出时重出', async () => {
  const ai1 = mockAI();
  const first = await planInterviewP0({
    ai: ai1,
    job: JOB_A,
    resume: RESUME_V3,
    style: 'standard',
    round: '一面',
    durationMin: 15,
    knowledge: [],
  });
  const previousInterview = {
    questionSetFingerprint: first.fingerprint,
    planned: first.planned.map((q) => ({ text: q.text, kind: q.kind })),
  };

  const ai2 = mockAI();
  const reused = await planInterviewP0({
    ai: ai2,
    job: JOB_A,
    resume: RESUME_V3,
    style: 'standard',
    round: '一面',
    durationMin: 15,
    knowledge: [],
    previousInterview,
  });
  assert.equal(reused.reused, true);
  assert.equal(ai2.calls.length, 0, '指纹一致时应复用原 planned，不调用 AI');
  assert.equal(reused.planned.length, previousInterview.planned.length);
  for (const item of reused.planned) {
    assert.ok(item.competency && item.source, '旧 planned 补齐 competency/source');
  }

  const ai3 = mockAI();
  const jdChanged = { ...clone(JOB_A), jdText: `${JOB_A.jdText} 需要熟悉 RAG 评估。` };
  const replanJd = await planInterviewP0({
    ai: ai3,
    job: jdChanged,
    resume: RESUME_V3,
    style: 'standard',
    round: '一面',
    durationMin: 15,
    knowledge: [],
    previousInterview,
  });
  assert.equal(replanJd.reused, false);
  assert.notEqual(replanJd.fingerprint, first.fingerprint);
  assert.equal(ai3.calls.length, 1);

  const ai4 = mockAI();
  const resumeChanged = clone(RESUME_V3);
  resumeChanged.content.items[0].title = '另一个项目';
  const replanResume = await planInterviewP0({
    ai: ai4,
    job: JOB_A,
    resume: resumeChanged,
    style: 'standard',
    round: '一面',
    durationMin: 15,
    knowledge: [],
    previousInterview,
  });
  assert.equal(replanResume.reused, false);
  assert.notEqual(replanResume.fingerprint, first.fingerprint);

  const ai5 = mockAI();
  const forced = await planInterviewP0({
    ai: ai5,
    job: JOB_A,
    resume: RESUME_V3,
    style: 'standard',
    round: '一面',
    durationMin: 15,
    knowledge: [],
    previousInterview,
    forceReplan: true,
  });
  assert.equal(forced.reused, false);
  assert.equal(ai5.calls.length, 1);
});

test('p0-plan：历史兼容——旧会话无指纹/旧 planned 结构时重出且不报错', async () => {
  const oldInterview = {
    id: 'itv_old',
    planned: [{ text: '旧版计划题一', kind: 'behavior' }, { text: '旧版计划题二', kind: 'resume' }],
    questions: [{ id: 'q_old', text: '旧版计划题一', kind: 'behavior', answeredAt: '2026-01-01T00:00:00.000Z' }],
  };
  const ai = mockAI();
  const result = await planInterviewP0({
    ai,
    job: JOB_A,
    resume: RESUME_V3,
    style: 'standard',
    round: '一面',
    durationMin: 15,
    knowledge: [],
    previousInterview: oldInterview,
  });
  assert.equal(result.reused, false, '旧会话无 questionSetFingerprint 视为失效重出');
  assert.equal(ai.calls.length, 1);

  // 旧简历快照形态（无 content 包裹）也能生成指纹不报错
  const plainProfile = { basic: { name: '候选人' }, skills: ['AI'], items: [] };
  const fp = questionSetFingerprint({ job: null, resumeSnapshot: plainProfile, round: '综合', style: 'standard' });
  assert.ok(fp.startsWith('qf_v1_'));
  const noJob = await planInterviewP0({
    ai: mockAI(),
    job: null,
    resume: null,
    durationMin: 15,
    knowledge: [],
  });
  assert.equal(noJob.planned.length, 5);
  assert.ok(noJob.fingerprint.startsWith('qf_v1_'));
});

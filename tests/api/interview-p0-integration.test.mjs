// W5 集成验收（API 层）：W2 路由对 W3 p0-mode 的真实接线、真实/练习快照隔离、验收 E 停止条件记录。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';

const B_ANSWER =
  '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。具体技术细节我记不太清了，反正体验提升挺明显的。';
const C_ANSWER =
  '上份实习我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%；我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底；上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%，日咨询约 2000 次；代价是长尾问题命中率降了约 3 个百分点，所以保留人工入口。';
const E_ANSWER = '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。';
const GENERIC_ANSWER_1 = '我在上一段实习里负责需求梳理和跨部门沟通，推动版本按计划上线，覆盖了 3 个业务团队。';
const GENERIC_ANSWER_2 = '我之前主导过内容推荐产品的用户访谈与需求优先级排序，完成 12 次访谈并整理成 PRD。';

const PROFILE = {
  basic: {
    name: '测试候选人', title: 'AI 产品经理', email: 'test-candidate@example.com', phone: '13800000000',
    location: '上海', summary: '三年 AI 产品经验，关注指标与落地。',
  },
  skills: ['数据分析', '用户研究', 'Prompt 工程'],
  items: [
    {
      id: 'item_profile_1', type: 'project', title: '个人项目集', org: '个人项目', role: '负责人',
      start: '2022.01', end: '2022.06', bullets: ['使用数据分析方法完成需求优先级排序'], tags: ['数据分析'],
    },
  ],
};

const RESUME_A_OLD = {
  basic: { name: '测试候选人', title: 'AI 产品经理', email: '', phone: '', location: '上海', summary: '旧版投递快照内容。' },
  skills: ['数据分析', '用户研究'],
  items: [
    {
      id: 'item_a_old', type: 'project', title: '投递版旧项目', org: '星河科技', role: '产品经理',
      start: '2021.01', end: '2022.01', bullets: ['负责需求分析与版本迭代'], tags: ['数据分析'],
    },
  ],
};

const RESUME_A_NEW = {
  ...RESUME_A_OLD,
  items: [
    {
      id: 'item_a_new', type: 'project', title: '新版项目内容', org: '新城科技', role: '高级产品',
      start: '2023.01', end: '2024.01', bullets: ['最新版本内容，不应出现在已锁定投递快照中'], tags: ['数据分析'],
    },
  ],
};

const RESUME_B = {
  basic: { name: '测试候选人', title: 'AI 产品经理', email: '', phone: '', location: '北京', summary: '另一份简历版本。' },
  skills: ['Prompt 工程', '数据分析'],
  items: [
    {
      id: 'item_b_1', type: 'project', title: '另一版简历项目', org: '云帆产品', role: '产品经理',
      start: '2022.03', end: '2023.03', bullets: ['负责专项能力训练相关需求'], tags: ['Prompt 工程'],
    },
  ],
};

const JOB_JD = [
  '岗位职责：',
  '1. 负责 AI 产品需求分析与 PRD 撰写；',
  '2. 推动大模型能力落地并设计 Prompt 与评测指标；',
  '3. 结合数据分析与用户研究迭代产品。',
  '任职要求：',
  '1. 本科及以上学历，2 年以上产品经验；',
  '2. 熟悉 Prompt 工程、数据分析与用户研究；',
  '3. 有 AI 工具类产品经验优先。',
].join('\n');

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

async function withApp(fn, opts = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-p0-integration-'));
  let srv = await startApp(dataDir, opts);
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

async function seedBase(srv) {
  const prof = await srv.api('PUT', '/api/profile', { profile: PROFILE });
  assert.equal(prof.status, 200);
  const jobRes = await srv.api('POST', '/api/jobs', { title: 'AI 产品经理', company: '星河科技', jdText: JOB_JD });
  assert.equal(jobRes.status, 200);
  const job = jobRes.data.job;
  const resA = await srv.api('POST', '/api/resumes', { name: '投递版简历', kind: 'master', content: RESUME_A_OLD });
  assert.equal(resA.status, 200);
  const resumeA = resA.data.resume;
  const resB = await srv.api('POST', '/api/resumes', { name: '练习版简历', kind: 'tailored', content: RESUME_B });
  assert.equal(resB.status, 200);
  const resumeB = resB.data.resume;
  const appCreate = await srv.api('POST', '/api/applications', { jobId: job.id, stage: 'todo', resumeId: resumeA.id });
  assert.equal(appCreate.status, 200);
  const application = appCreate.data.application;
  const staged = await srv.api('POST', `/api/applications/${application.id}/stage`, { stage: 'resume_sent' });
  assert.equal(staged.status, 200);
  assert.equal(staged.data.application.resumeSnapshot.content.items[0].title, '投递版旧项目');
  // 更新原简历为最新版：投递快照应保持旧内容
  const upd = await srv.api('PUT', `/api/resumes/${resumeA.id}`, { content: RESUME_A_NEW, note: '更新到最新版' });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.resume.content.items[0].title, '新版项目内容');
  return { job, resumeA, resumeB, application: staged.data.application };
}

test('W5 集成：POST /api/interviews 真实走 W3 p0-mode（real 投递快照 / practice 不读投递快照 / 不改投递）', async () => {
  await withApp(async ({ srv }) => {
    const { job, resumeA, resumeB, application } = await seedBase(srv);
    const appsBefore = (await srv.api('GET', '/api/applications')).data.applications;

    // real：锁定投递快照（旧内容），写 snapshotRef/sourceApplicationId
    const realRes = await srv.api('POST', '/api/interviews', {
      jobId: job.id,
      resumeId: resumeA.id,
      style: 'standard',
      round: '一面',
      durationMin: 15,
    });
    assert.equal(realRes.status, 200, JSON.stringify(realRes.data));
    const real = realRes.data.interview;
    assert.equal(real.mode, 'real');
    assert.equal(real.resumeSnapshot.content.items[0].title, '投递版旧项目');
    assert.equal(real.snapshotRef.source, 'application');
    assert.equal(real.snapshotRef.applicationId, application.id);
    assert.equal(real.sourceApplicationId, application.id);
    assert.equal(real.resumeSnapshot.resumeId, resumeA.id);
    assert.ok(real.questionSetFingerprint && real.questionSetFingerprint.startsWith('qf_v1_'));
    assert.ok(real.fingerprintInput && real.fingerprintInput.jobId === job.id);
    assert.ok(real.memory && Array.isArray(real.memory.answeredPoints));
    assert.ok(real.questions[0].competency);
    assert.equal(real.questions[0].origin, 'planned');

    // practice + 显式 resumeId：选另一份简历版本，不读投递快照
    const pracOther = await srv.api('POST', '/api/interviews', {
      jobId: job.id,
      resumeId: resumeB.id,
      mode: 'practice',
      practice: { scope: 'full' },
      durationMin: 15,
    });
    assert.equal(pracOther.status, 200, JSON.stringify(pracOther.data));
    const pOther = pracOther.data.interview;
    assert.equal(pOther.mode, 'practice');
    assert.equal(pOther.resumeSnapshot.content.items[0].title, '另一版简历项目');
    assert.equal(pOther.snapshotRef.source, 'resume');
    assert.equal(pOther.sourceApplicationId, null);
    assert.equal(pOther.practice.scope, 'full');

    // practice 未指定简历：不读投递快照，回退 profile（W3 resolveModeSnapshot 行为）
    const pracProfile = await srv.api('POST', '/api/interviews', {
      jobId: job.id,
      mode: 'practice',
      practice: { scope: 'single_ability', ability: '经历复盘' },
      durationMin: 15,
    });
    assert.equal(pracProfile.status, 200, JSON.stringify(pracProfile.data));
    const pProfile = pracProfile.data.interview;
    assert.equal(pProfile.mode, 'practice');
    assert.equal(pProfile.snapshotRef.source, 'profile');
    assert.equal(pProfile.resumeSnapshot.name, '个人经历库');
    assert.equal(pProfile.resumeSnapshot.content.items[0].title, '个人项目集');
    assert.equal(pProfile.sourceApplicationId, null);
    assert.equal(pProfile.practice.scope, 'single_ability');
    assert.equal(pProfile.practice.ability, '经历复盘');

    // practice + baseInterviewId：使用练习依据会话的快照（不读投递快照）
    const pracBase = await srv.api('POST', '/api/interviews', {
      jobId: job.id,
      mode: 'practice',
      practice: { scope: 'single_ability', ability: '自我表达', baseInterviewId: real.id },
      durationMin: 15,
    });
    assert.equal(pracBase.status, 200, JSON.stringify(pracBase.data));
    const pBase = pracBase.data.interview;
    assert.equal(pBase.snapshotRef.source, 'interview');
    assert.equal(pBase.resumeSnapshot.content.items[0].title, '投递版旧项目');

    // 练习/真实创建全程不改投递记录与投递快照
    const appsAfter = (await srv.api('GET', '/api/applications')).data.applications;
    assert.equal(appsAfter.length, appsBefore.length);
    const appAfter = appsAfter.find((a) => a.id === application.id);
    assert.equal(appAfter.stage, 'resume_sent');
    assert.equal(appAfter.resumeSnapshot.content.items[0].title, '投递版旧项目');
    assert.deepEqual(appAfter.resumeSnapshot, application.resumeSnapshot);

    // 参数校验
    const badMode = await srv.api('POST', '/api/interviews', { mode: 'weird' });
    assert.equal(badMode.status, 400);
    assert.equal(badMode.data.error.code, 'INVALID_MODE');
    const badScope = await srv.api('POST', '/api/interviews', { mode: 'practice', practice: { scope: 'single_ability' } });
    assert.equal(badScope.status, 400);
    assert.equal(badScope.data.error.code, 'INVALID_PRACTICE_SCOPE');
    const badResume = await srv.api('POST', '/api/interviews', { mode: 'practice', resumeId: 'res_missing' });
    assert.equal(badResume.status, 404);
    assert.equal(badResume.data.error.code, 'RESUME_NOT_FOUND');
  });
});

test('W5 集成：验收 E API 层——invalid_answer / no_new_info / depth_limit / total_limit 记录 stopReason', async () => {
  await withApp(async ({ srv }) => {
    const { job } = await seedBase(srv);
    const create = await srv.api('POST', '/api/interviews', { jobId: job.id, durationMin: 15 });
    assert.equal(create.status, 200);
    const itv = create.data.interview;
    const answer = (questionId, text) => srv.api('POST', `/api/interviews/${itv.id}/answer`, { questionId, answer: text });

    // 1) A 你好 → invalid_answer，不给分、不追问
    const a = await answer(itv.questions[0].id, '你好');
    assert.equal(a.status, 200, JSON.stringify(a.data));
    assert.equal(a.data.evaluation.status, 'invalid_answer');
    assert.equal(a.data.evaluation.score, null);
    assert.equal(a.data.evaluation.dimensions, null);
    assert.equal(a.data.followUpDecision.shouldFollowUp, false);
    assert.equal(a.data.stopReason, 'invalid_answer');
    assert.equal(a.data.followUpDecision.stopReason, 'invalid_answer');
    assert.equal(a.data.nextQuestion.isFollowUp, false, '无效回答不应产生追问');
    assert.equal(a.data.interview.followUpCount, 0);

    // 2) B 空泛 → 有效低分 + 1 条追问
    const b = await answer(a.data.nextQuestion.id, B_ANSWER);
    assert.equal(b.status, 200, JSON.stringify(b.data));
    assert.equal(b.data.evaluation.status, 'scored');
    assert.equal(b.data.evaluation.score, 42);
    assert.equal(b.data.followUpDecision.shouldFollowUp, true);
    assert.equal(b.data.stopReason, null);
    assert.equal(b.data.nextQuestion.isFollowUp, true);
    assert.equal(b.data.interview.followUpCount, 1);
    const f1 = b.data.nextQuestion;

    // 3) 追问回答无新信息 → no_new_info（默认同题 1 层深度下也显式记录）
    const noNew = await answer(f1.id, E_ANSWER);
    assert.equal(noNew.status, 200, JSON.stringify(noNew.data));
    assert.equal(noNew.data.followUpDecision.shouldFollowUp, false);
    assert.equal(noNew.data.stopReason, 'no_new_info');
    assert.equal(noNew.data.followUpDecision.stopReason, 'no_new_info');
    assert.equal(noNew.data.nextQuestion.isFollowUp, false, '停止追问后转下一计划题');
    assert.equal(noNew.data.interview.followUpCount, 1);

    // 4) 下一题（用不同有效回答避免重复追问文本）→ 第 2 条追问；追问回答有新信息 → depth_limit
    const b2 = await answer(noNew.data.nextQuestion.id, GENERIC_ANSWER_1);
    assert.equal(b2.status, 200, JSON.stringify(b2.data));
    assert.equal(b2.data.evaluation.status, 'scored');
    assert.equal(b2.data.followUpDecision.shouldFollowUp, true);
    assert.equal(b2.data.interview.followUpCount, 2);
    const f2 = b2.data.nextQuestion;
    assert.equal(f2.isFollowUp, true);
    const depthStop = await answer(f2.id, C_ANSWER);
    assert.equal(depthStop.status, 200, JSON.stringify(depthStop.data));
    assert.equal(depthStop.data.evaluation.status, 'scored');
    assert.equal(depthStop.data.followUpDecision.shouldFollowUp, false);
    assert.equal(depthStop.data.stopReason, 'depth_limit');
    assert.equal(depthStop.data.followUpDecision.stopReason, 'depth_limit');
    assert.equal(depthStop.data.nextQuestion.isFollowUp, false);
    assert.equal(depthStop.data.interview.followUpCount, 2);

    // 5) 下一题 → 第 3 条追问（全场预算用尽）；再答一题有效回答 → total_limit
    const b3 = await answer(depthStop.data.nextQuestion.id, GENERIC_ANSWER_2);
    assert.equal(b3.status, 200, JSON.stringify(b3.data));
    assert.equal(b3.data.followUpDecision.shouldFollowUp, true);
    assert.equal(b3.data.interview.followUpCount, 3);
    assert.equal(b3.data.nextQuestion.isFollowUp, true);
    const f3 = b3.data.nextQuestion;
    const f3Ans = await answer(f3.id, C_ANSWER);
    assert.equal(f3Ans.data.stopReason, 'depth_limit');
    const nextMain = f3Ans.data.nextQuestion;
    assert.ok(nextMain && !nextMain.isFollowUp);
    const totalStop = await answer(nextMain.id, B_ANSWER);
    assert.equal(totalStop.status, 200, JSON.stringify(totalStop.data));
    assert.equal(totalStop.data.followUpDecision.shouldFollowUp, false);
    assert.equal(totalStop.data.stopReason, 'total_limit');
    assert.equal(totalStop.data.followUpDecision.stopReason, 'total_limit');
    assert.ok(!totalStop.data.nextQuestion || totalStop.data.nextQuestion.isFollowUp === false);
    assert.equal(totalStop.data.interview.followUpCount, 3);

    // 所有停止决策均持久化在题目 followUpDecision 上
    const saved = (await srv.api('GET', `/api/interviews/${itv.id}`)).data.interview;
    const reasons = saved.questions.filter((q) => q.followUpDecision).map((q) => q.followUpDecision.stopReason);
    assert.ok(reasons.includes('invalid_answer'));
    assert.ok(reasons.includes('no_new_info'));
    assert.ok(reasons.includes('depth_limit'));
    assert.ok(reasons.includes('total_limit'));
    for (const q of saved.questions.filter((x) => x.followUpDecision)) {
      assert.equal(typeof q.followUpDecision.shouldFollowUp, 'boolean');
      assert.ok(q.followUpDecision.budget && q.followUpDecision.budget.maxSameQuestion === 1 && q.followUpDecision.budget.maxTotal === 3);
    }
  });
});

test('W5 集成：验收 E API 层——max_questions 达到题数上限停止追问（live 桩）', async () => {
  let nextSeq = 0;
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body || '{}');
    const user = String((body.messages || []).map((m) => m.content).join('\n'));
    let content = '{}';
    if (user.includes('道主问题')) {
      content = JSON.stringify({
        questions: [
          { text: '请讲一个你主导的 AI 产品项目。', kind: 'technical' },
          { text: '请再举一个例子。', kind: 'behavior' },
          { text: '你的核心优势是什么？', kind: 'job' },
          { text: '你如何做需求优先级？', kind: 'behavior' },
          { text: '你如何验证上线效果？', kind: 'technical' },
        ],
      });
    } else if (user.includes('评分与点评要求（两段式）')) {
      content = JSON.stringify({
        validity: { status: 'valid', reason: 'valid' },
        evaluation: {
          score: 80,
          dimensions: { content: 82, structure: 78, evidence: 80, depth: 79, clarity: 81 },
          feedback: '回答引用了「AI 产品项目」并说明指标。',
          strengths: ['有证据'],
          improvements: ['补口径'],
          improvedAnswer: '保持。',
          evidence: [{ quote: 'AI 产品项目' }],
          coverage: [{ requirement: '指标验证', status: 'covered', quote: 'AI 产品项目' }],
        },
        followUp: null,
      });
    } else if (user.includes('计划题单（planned）')) {
      nextSeq += 1;
      content = JSON.stringify({ question: { text: `请补充第 ${nextSeq} 个追问式案例。`, kind: 'behavior' } });
    } else if (user.includes('已作答题目与状态')) {
      content = JSON.stringify({ report: { summary: '总结', strengths: ['亮点'], weaknesses: ['待提升'], suggestions: ['建议一', '建议二'], nextPractice: [] } });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  await withApp(async ({ srv }) => {
    const create = await srv.api('POST', '/api/interviews', { durationMin: 15 });
    assert.equal(create.status, 200, JSON.stringify(create.data));
    const itv = create.data.interview;
    assert.equal(itv.source, 'model');
    assert.equal(itv.planned.length, 5);
    const answerText = '我负责过一个真实的 AI 产品项目，并用量化指标验证了效果。';
    let current = itv.questions[0];
    let last = null;
    for (let i = 1; i <= 8; i += 1) {
      const res = await srv.api('POST', `/api/interviews/${itv.id}/answer`, {
        questionId: current.id,
        answer: answerText,
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      assert.equal(res.data.evaluation.status, 'scored');
      last = res.data;
      if (i < 8) {
        assert.equal(res.data.stopReason, 'answered_enough', `第 ${i} 题应正常进入下一题`);
        assert.ok(res.data.nextQuestion && res.data.nextQuestion.id, `第 ${i} 题后应有下一题`);
        current = res.data.nextQuestion;
      }
    }
    // maxQuestions = max(3, planned 5) + 3 = 8；第 8 题作答后 askedCount+1=9 > 8 → max_questions
    assert.equal(last.followUpDecision.shouldFollowUp, false);
    assert.equal(last.stopReason, 'max_questions');
    assert.equal(last.followUpDecision.stopReason, 'max_questions');
    assert.equal(last.nextQuestion, null);
    const saved = (await srv.api('GET', `/api/interviews/${itv.id}`)).data.interview;
    assert.equal(saved.questions.filter((q) => q.answeredAt).length, 8);
    const lastQ = saved.questions.filter((q) => q.answeredAt).slice(-1)[0];
    assert.equal(lastQ.followUpDecision.stopReason, 'max_questions');
  }, { env: { QWEN_API_KEY: 'local-test-key' }, fetchImpl });
});

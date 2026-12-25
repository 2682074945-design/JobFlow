import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';

const DIM_KEYS = ['content', 'structure', 'evidence', 'depth', 'clarity'];

async function startApp(dataDir) {
  const app = await createApp({
    dataDir,
    env: { JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: '' },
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

const PROFILE = {
  basic: {
    name: '测试候选人',
    title: '前端工程师',
    email: 'test-candidate@example.com',
    phone: '13800000000',
    location: '上海',
    summary: '三年 Web 前端开发经验，关注性能优化与组件化。',
  },
  skills: ['JavaScript', 'React', 'CSS'],
  items: [
    {
      id: 'item_profile_1',
      type: 'project',
      title: '个人作品集',
      org: '个人项目',
      role: '开发者',
      start: '2022.01',
      end: '2022.06',
      bullets: ['使用 React 实现作品展示与筛选'],
      tags: ['React'],
    },
  ],
};

const OLD_RESUME_CONTENT = {
  basic: {
    name: '测试候选人',
    title: '前端工程师',
    email: 'test-candidate@example.com',
    phone: '13800000000',
    location: '上海',
    summary: '三年 Web 前端开发经验。',
  },
  skills: ['JavaScript', 'React', '性能优化'],
  items: [
    {
      id: 'item_old_1',
      type: 'project',
      title: '旧版审批系统',
      org: '星河科技',
      role: '前端负责人',
      start: '2021.01',
      end: '2022.01',
      bullets: ['重构列表渲染，将首屏耗时降低 40%'],
      tags: ['React'],
    },
  ],
};

const NEW_RESUME_CONTENT = {
  ...OLD_RESUME_CONTENT,
  items: [
    {
      id: 'item_new_1',
      type: 'project',
      title: '新版重构项目',
      org: '新城科技',
      role: '高级前端',
      start: '2023.01',
      end: '2024.01',
      bullets: ['最新版本内容，不应出现在已锁定快照中'],
      tags: ['React'],
    },
  ],
};

const LONG_ANSWER =
  '首先交代背景：在星河科技负责旧版审批系统前端重构，目标是解决列表卡顿问题。其次我主导了虚拟列表与组件拆分，使用 React 和性能剖析工具定位瓶颈，将首屏耗时降低了 40%，页面交互响应提升了 35%，覆盖了 2000 多名日活用户。然后我推动建立了性能监控看板，每周跟踪首屏时间、长任务数量和接口耗时三项指标，并把排查步骤写成文档，帮助两位新同事在两周内独立完成优化。最后我沉淀了通用组件库并组织团队复盘，形成可复用的性能优化清单，后续三个项目直接复用，累计节省了约 15 人日的重复开发工作量，该方案也推广到了移动端 H5 页面，团队整体的发布质量和稳定性都有明显改善，我也因此获得了季度优秀员工提名。';

test('模拟面试 API 全流程：简历快照锁定、作答评估/追问、报告聚合、续练、反问、删除', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-interview-api-'));
  let srv = await startApp(dataDir);
  try {
    // 1) 保存 profile
    const profileRes = await srv.api('PUT', '/api/profile', { profile: PROFILE });
    assert.equal(profileRes.status, 200);

    // 2) 创建岗位
    const jobRes = await srv.api('POST', '/api/jobs', {
      title: '前端开发工程师',
      company: '星河科技',
      jdText: '负责核心 Web 产品前端开发，要求熟悉 JavaScript、React 与性能优化，具备良好的工程化意识。',
    });
    assert.equal(jobRes.status, 200);
    const job = jobRes.data.job;
    assert.ok(job && job.id);

    // 3) 创建简历
    const resumeRes = await srv.api('POST', '/api/resumes', {
      name: '投递版简历',
      kind: 'master',
      content: OLD_RESUME_CONTENT,
    });
    assert.equal(resumeRes.status, 200);
    const resume = resumeRes.data.resume;
    assert.ok(resume && resume.id);

    // 4) 创建投递并推进到 resume_sent 锁定快照
    const appCreate = await srv.api('POST', '/api/applications', {
      jobId: job.id,
      stage: 'todo',
      resumeId: resume.id,
    });
    assert.equal(appCreate.status, 200);
    const application = appCreate.data.application;
    const appStage = await srv.api('POST', `/api/applications/${application.id}/stage`, {
      stage: 'resume_sent',
    });
    assert.equal(appStage.status, 200);
    assert.equal(appStage.data.application.stage, 'resume_sent');
    assert.equal(appStage.data.application.resumeSnapshot.content.items[0].title, '旧版审批系统');

    // 5) 修改原简历内容为最新版
    const resumeUpdate = await srv.api('PUT', `/api/resumes/${resume.id}`, {
      name: '投递版简历',
      content: NEW_RESUME_CONTENT,
      note: '更新到最新版',
    });
    assert.equal(resumeUpdate.status, 200);
    assert.equal(resumeUpdate.data.resume.content.items[0].title, '新版重构项目');

    // 6) 创建模拟面试：优先使用投递快照（即使传了 resumeId）
    const createRes = await srv.api('POST', '/api/interviews', {
      jobId: job.id,
      resumeId: resume.id,
      style: 'standard',
      round: '一面',
      durationMin: 15,
    });
    assert.equal(createRes.status, 200);
    const interview = createRes.data.interview;
    assert.equal(interview.source, 'mock', '无 Key 时应为 mock');
    assert.equal(interview.jobId, job.id);
    assert.equal(interview.style, 'standard');
    assert.equal(interview.round, '一面');
    assert.equal(interview.durationMin, 15);
    assert.equal(interview.status, 'in_progress');
    assert.ok(interview.title.includes('模拟面试') && interview.title.includes('星河科技'));
    assert.equal(interview.resumeSnapshot.content.items[0].title, '旧版审批系统', '必须使用发送时旧快照');
    assert.ok(!JSON.stringify(interview.resumeSnapshot).includes('新版重构项目'));
    assert.equal(interview.resumeSnapshot.resumeId, resume.id);
    assert.ok(interview.resumeSnapshot.lockedAt);
    assert.equal(interview.questions.length, 1);
    assert.equal(interview.questions[0].index, 0);
    assert.equal(interview.questions[0].answeredAt, null);
    assert.equal(interview.currentIndex, 0);
    assert.ok(interview.questions[0].text.length > 3);

    // 7) 空回答 400 EMPTY_ANSWER
    const emptyAns = await srv.api('POST', `/api/interviews/${interview.id}/answer`, {
      answer: '   ',
      questionId: interview.questions[0].id,
    });
    assert.equal(emptyAns.status, 400);
    assert.equal(emptyAns.data.error.code, 'EMPTY_ANSWER');
    const missingAns = await srv.api('POST', `/api/interviews/${interview.id}/answer`, {});
    assert.equal(missingAns.status, 400);
    assert.equal(missingAns.data.error.code, 'EMPTY_ANSWER');

    // 8) 作答第 1 题
    const q1 = interview.questions[0];
    const answer1 = '我叫测试候选人，有三年 Web 前端开发经验，熟悉 React 与 JavaScript。';
    const a1 = await srv.api('POST', `/api/interviews/${interview.id}/answer`, {
      answer: answer1,
      questionId: q1.id,
    });
    assert.equal(a1.status, 200);
    assert.ok(a1.data.interview && a1.data.evaluation && a1.data.nextQuestion);
    const eval1 = a1.data.evaluation;
    const q2 = a1.data.nextQuestion;
    assert.ok(eval1.score >= 55 && eval1.score <= 90);
    for (const k of DIM_KEYS) {
      assert.ok(Number.isInteger(eval1.dimensions[k]) && eval1.dimensions[k] >= 0 && eval1.dimensions[k] <= 100);
    }
    assert.ok(eval1.feedback.length > 5);
    assert.ok(Array.isArray(eval1.strengths) && eval1.strengths.length >= 1);
    assert.ok(Array.isArray(eval1.improvements) && eval1.improvements.length >= 1);
    assert.ok(eval1.improvedAnswer.length > 5);
    assert.ok(answer1.includes(eval1.quotedPhrase), 'quotedPhrase 必须来自回答原文');
    assert.ok(q2.id && q2.index === 1 && q2.kind && q2.text.length > 3 && q2.askedAt && q2.answeredAt === null);
    assert.equal(a1.data.interview.questions.length, 2);
    assert.equal(a1.data.interview.questions[0].answeredAt !== null, true);
    assert.equal(a1.data.interview.questions[0].answer, answer1);
    assert.equal(a1.data.interview.questions[0].evaluation.score, eval1.score);
    assert.equal(a1.data.interview.currentIndex, 1);

    // 9) 重复答同一题 400 ALREADY_ANSWERED（按 questionId）
    const dup = await srv.api('POST', `/api/interviews/${interview.id}/answer`, {
      answer: '重复提交第一题',
      questionId: q1.id,
    });
    assert.equal(dup.status, 400);
    assert.equal(dup.data.error.code, 'ALREADY_ANSWERED');

    // 10) 作答第 2 题（不传 questionId，应定位到最后一个未作答题目）
    const a2 = await srv.api('POST', `/api/interviews/${interview.id}/answer`, {
      answer: LONG_ANSWER,
    });
    assert.equal(a2.status, 200);
    const eval2 = a2.data.evaluation;
    assert.ok(eval2.score >= 55 && eval2.score <= 90);
    assert.ok(LONG_ANSWER.includes(eval2.quotedPhrase));
    assert.ok(a2.data.nextQuestion, '计划题单未问完应继续出下一题');
    assert.equal(a2.data.interview.questions.length, 3);
    assert.equal(a2.data.interview.questions[1].answer, LONG_ANSWER);
    assert.equal(a2.data.interview.questions[1].answeredAt !== null, true);
    const q3 = a2.data.nextQuestion;
    assert.equal(q3.index, 2);
    assert.equal(a2.data.interview.currentIndex, 2);

    // 11) 结束面试 → 报告只聚合 2 道已答题
    const finishRes = await srv.api('POST', `/api/interviews/${interview.id}/finish`, {});
    assert.equal(finishRes.status, 200);
    const finished = finishRes.data.interview;
    assert.equal(finished.status, 'completed');
    assert.ok(finished.endedAt);
    const report = finished.report;
    assert.ok(report);
    assert.equal(report.overallScore, Math.round((eval1.score + eval2.score) / 2));
    for (const k of DIM_KEYS) {
      assert.equal(
        report.dimensions[k],
        Math.round((eval1.dimensions[k] + eval2.dimensions[k]) / 2),
        `维度 ${k} 均值不正确`
      );
    }
    assert.ok(report.summary.length > 10);
    assert.ok(report.strengths.length >= 1);
    assert.ok(report.weaknesses.length >= 1);
    assert.ok(report.suggestions.length >= 2);
    assert.ok(report.nextPractice.length >= 2 && report.nextPractice.length <= 4);
    assert.equal(finished.questions.length, 3);
    assert.equal(finished.questions[2].answeredAt, null);
    assert.equal(finished.questions[2].evaluation, null);
    assert.equal(finished.currentIndex, 3);
    // 未作答的第 3 题不应影响报告
    const answeredCount = finished.questions.filter((q) => q.answeredAt).length;
    assert.equal(answeredCount, 2);

    // 12) 重复 finish 幂等
    const finishAgain = await srv.api('POST', `/api/interviews/${interview.id}/finish`, {});
    assert.equal(finishAgain.status, 200);
    assert.equal(finishAgain.data.interview.endedAt, finished.endedAt);
    assert.equal(finishAgain.data.interview.report.overallScore, report.overallScore);

    // 13) 已结束后继续作答 400 INTERVIEW_COMPLETED
    const afterDone = await srv.api('POST', `/api/interviews/${interview.id}/answer`, {
      answer: '结束后再答',
      questionId: q3.id,
    });
    assert.equal(afterDone.status, 400);
    assert.equal(afterDone.data.error.code, 'INTERVIEW_COMPLETED');

    // 14) 反问
    const reverseRes = await srv.api('POST', `/api/interviews/${interview.id}/reverse`, {
      question: '团队氛围和成长机会怎么样？',
    });
    assert.equal(reverseRes.status, 200);
    assert.equal(typeof reverseRes.data.answer, 'string');
    assert.ok(reverseRes.data.answer.length > 15);
    const reverseEmpty = await srv.api('POST', `/api/interviews/${interview.id}/reverse`, { question: '  ' });
    assert.equal(reverseEmpty.status, 400);
    assert.ok(reverseEmpty.data.error.code);

    // 15) retry：原题对象复练（W3 契约 §2.7/§4.6）——首题为最低分已答题原题对象而非建议文本，
    //     单题复练 planned 仅原题；保留原回答/原评分，原会话只追加 attempts 索引
    const answeredOriginals = finished.questions
      .filter((q) => q && q.answeredAt)
      .sort((a, b) => a.evaluation.score - b.evaluation.score);
    const expectedRetryQuestion = answeredOriginals[0];
    assert.ok(expectedRetryQuestion && expectedRetryQuestion.text);
    const retryRes = await srv.api('POST', `/api/interviews/${interview.id}/retry`, {});
    assert.equal(retryRes.status, 200);
    const retry = retryRes.data.interview;
    assert.notEqual(retry.id, interview.id);
    assert.equal(retry.status, 'in_progress');
    assert.equal(retry.mode, 'practice');
    assert.equal(retry.retryOf, interview.id);
    assert.equal(retry.jobId, job.id);
    assert.equal(retry.style, interview.style);
    assert.equal(retry.round, interview.round);
    assert.equal(retry.durationMin, interview.durationMin);
    assert.equal(retry.source, 'mock');
    assert.equal(retry.resumeSnapshot.content.items[0].title, '旧版审批系统');
    assert.equal(retry.questions[0].text, expectedRetryQuestion.text, '首题必须是原题对象文本');
    assert.equal(retry.questions[0].text, retryRes.data.retryQuestion.text);
    assert.equal(retry.questions[0].origin, 'retry');
    assert.equal(retry.questions[0].retryOfQuestionId, expectedRetryQuestion.id);
    assert.equal(retry.questions[0].index, 0);
    assert.equal(retry.questions[0].answeredAt, null);
    assert.equal(retry.planned.length, 1, '单题复练 planned 仅含原题');
    assert.equal(retry.planned[0].text, expectedRetryQuestion.text);
    // 原回答与原评分快照保留，不被复练覆盖
    assert.equal(retry.retryQuestion.answer, expectedRetryQuestion.answer);
    assert.equal(retry.retryQuestion.answeredAt, expectedRetryQuestion.answeredAt);
    assert.deepEqual(retry.retryQuestion.evaluation, expectedRetryQuestion.evaluation);
    assert.equal(retry.attemptMode, 'independent');
    assert.equal(retry.assisted, false);
    assert.ok(retryRes.data.attempt && retryRes.data.attempt.questionId === expectedRetryQuestion.id);
    // 原会话仅追加 attempts 索引，原题答案/评分未被改写
    const originalAfterRetry = (await srv.api('GET', `/api/interviews/${interview.id}`)).data.interview;
    assert.equal(originalAfterRetry.questions.length, finished.questions.length);
    assert.equal(originalAfterRetry.questions[0].answer, finished.questions[0].answer);
    assert.equal(originalAfterRetry.questions[0].answer, answer1);
    assert.equal(originalAfterRetry.questions[0].evaluation.score, eval1.score);
    assert.equal(originalAfterRetry.questions[1].answer, LONG_ANSWER);
    assert.equal(originalAfterRetry.questions[1].evaluation.score, eval2.score);
    assert.equal(originalAfterRetry.attempts.length, 1);
    assert.equal(originalAfterRetry.attempts[0].sessionId, retry.id);

    // 16) 新建空会话：finish 报 NO_ANSWERS
    const emptySessionRes = await srv.api('POST', '/api/interviews', {
      jobId: job.id,
      style: 'gentle',
      round: '综合',
      durationMin: 30,
    });
    assert.equal(emptySessionRes.status, 200);
    const emptySession = emptySessionRes.data.interview;
    assert.equal(emptySession.style, 'gentle');
    assert.equal(emptySession.durationMin, 30);
    const finishEmpty = await srv.api('POST', `/api/interviews/${emptySession.id}/finish`, {});
    assert.equal(finishEmpty.status, 400);
    assert.equal(finishEmpty.data.error.code, 'NO_ANSWERS');

    // 17) 进行中的会话 B（用于重启后续练）
    const sessionBRes = await srv.api('POST', '/api/interviews', {
      jobId: job.id,
      style: 'standard',
      round: '二面',
      durationMin: 15,
    });
    assert.equal(sessionBRes.status, 200);
    const sessionB = sessionBRes.data.interview;
    const b1 = await srv.api('POST', `/api/interviews/${sessionB.id}/answer`, {
      answer: '我做了三年半前端，主要做中后台系统与性能优化。',
    });
    assert.equal(b1.status, 200);
    assert.ok(b1.data.nextQuestion);
    const bState = b1.data.interview;
    assert.equal(bState.questions.length, 2);

    // 18) 列表接口
    const listRes = await srv.api('GET', '/api/interviews');
    assert.equal(listRes.status, 200);
    const ids = listRes.data.interviews.map((it) => it.id);
    assert.ok(ids.includes(interview.id) && ids.includes(retry.id) && ids.includes(sessionB.id));

    // 19) 关闭服务，重新 createApp 指向同一 dataDir → 会话仍在且可继续作答
    await srv.close();
    srv = await startApp(dataDir);

    const getFinished = await srv.api('GET', `/api/interviews/${interview.id}`);
    assert.equal(getFinished.status, 200);
    assert.equal(getFinished.data.interview.status, 'completed');
    assert.equal(getFinished.data.interview.report.overallScore, report.overallScore);

    const getB = await srv.api('GET', `/api/interviews/${sessionB.id}`);
    assert.equal(getB.status, 200);
    assert.equal(getB.data.interview.status, 'in_progress');
    assert.equal(getB.data.interview.questions.length, 2);
    assert.equal(getB.data.interview.questions[0].answeredAt !== null, true);
    assert.equal(getB.data.interview.questions[1].answeredAt, null);
    const nextId = getB.data.interview.questions[1].id;
    const b2 = await srv.api('POST', `/api/interviews/${sessionB.id}/answer`, {
      answer: '重启之后继续作答：我首先梳理了需求，然后拆解任务，最后把首屏耗时降低了 30%。',
      questionId: nextId,
    });
    assert.equal(b2.status, 200);
    assert.ok(b2.data.evaluation.score >= 55 && b2.data.evaluation.score <= 90);
    assert.equal(b2.data.interview.questions[1].answeredAt !== null, true);

    // 20) 无投递快照时：resumeId 深拷贝锁快照；之后修改简历不影响已创建会话
    const job2Res = await srv.api('POST', '/api/jobs', {
      title: '产品经理',
      company: '云帆产品',
      jdText: '负责效率工具产品规划与需求分析，熟悉用户研究与数据分析。',
    });
    assert.equal(job2Res.status, 200);
    const job2 = job2Res.data.job;
    const resume2Res = await srv.api('POST', '/api/resumes', {
      name: '产品简历',
      kind: 'master',
      content: {
        basic: { name: '测试候选人', title: '产品经理', email: '', phone: '', location: '杭州', summary: '' },
        skills: ['需求分析', '数据分析'],
        items: [
          {
            id: 'item_pm_1',
            type: 'project',
            title: '校园二手交易平台',
            org: '晨光工作室',
            role: '产品负责人',
            start: '2021.01',
            end: '2021.09',
            bullets: ['负责需求调研与原型设计'],
            tags: [],
          },
        ],
      },
    });
    assert.equal(resume2Res.status, 200);
    const resume2 = resume2Res.data.resume;
    const byResume = await srv.api('POST', '/api/interviews', {
      jobId: job2.id,
      resumeId: resume2.id,
      style: 'stress',
      round: 'HR面',
      durationMin: 45,
    });
    assert.equal(byResume.status, 200);
    const itv2 = byResume.data.interview;
    assert.equal(itv2.resumeSnapshot.content.items[0].title, '校园二手交易平台');
    assert.equal(itv2.resumeSnapshot.resumeId, resume2.id);
    assert.equal(itv2.resumeId, resume2.id);
    // 修改简历 2 的内容，不应改变已创建会话的快照
    const upd2 = await srv.api('PUT', `/api/resumes/${resume2.id}`, {
      content: { ...NEW_RESUME_CONTENT },
    });
    assert.equal(upd2.status, 200);
    const itv2Again = await srv.api('GET', `/api/interviews/${itv2.id}`);
    assert.equal(itv2Again.data.interview.resumeSnapshot.content.items[0].title, '校园二手交易平台');

    // 21) 无 job 无 resume：使用当前 profile 作为快照
    const noJobRes = await srv.api('POST', '/api/interviews', {});
    assert.equal(noJobRes.status, 200);
    const itvNoJob = noJobRes.data.interview;
    assert.equal(itvNoJob.jobId, null);
    assert.equal(itvNoJob.resumeId, null);
    assert.equal(itvNoJob.resumeSnapshot.resumeId, null);
    assert.equal(itvNoJob.resumeSnapshot.name, '个人经历库');
    assert.equal(itvNoJob.resumeSnapshot.content.basic.name, '测试候选人');
    assert.equal(itvNoJob.style, 'standard');
    assert.equal(itvNoJob.round, '综合');
    assert.equal(itvNoJob.durationMin, 15);
    assert.ok(itvNoJob.title.includes('模拟面试'));
    assert.ok(itvNoJob.questions.length >= 1);

    // 22) 校验错误：岗位不存在 404 JOB_NOT_FOUND；非法风格/时长 400
    const badJob = await srv.api('POST', '/api/interviews', { jobId: 'job_does_not_exist' });
    assert.equal(badJob.status, 404);
    assert.equal(badJob.data.error.code, 'JOB_NOT_FOUND');
    const badStyle = await srv.api('POST', '/api/interviews', { style: 'weird' });
    assert.equal(badStyle.status, 400);
    const badDuration = await srv.api('POST', '/api/interviews', { durationMin: -5 });
    assert.equal(badDuration.status, 400);
    const badResume = await srv.api('POST', '/api/interviews', { resumeId: 'res_missing' });
    assert.equal(badResume.status, 404);
    assert.equal(badResume.data.error.code, 'RESUME_NOT_FOUND');

    // 23) GET 不存在 404；DELETE
    const getMissing = await srv.api('GET', '/api/interviews/itv_missing');
    assert.equal(getMissing.status, 404);
    assert.equal(getMissing.data.error.code, 'INTERVIEW_NOT_FOUND');
    const del = await srv.api('DELETE', `/api/interviews/${itvNoJob.id}`);
    assert.equal(del.status, 200);
    assert.equal(del.data.ok, true);
    const afterDel = await srv.api('GET', `/api/interviews/${itvNoJob.id}`);
    assert.equal(afterDel.status, 404);
    const delAgain = await srv.api('DELETE', `/api/interviews/${itvNoJob.id}`);
    assert.equal(delAgain.status, 404);
  } finally {
    try {
      await srv.close();
    } catch {
      // ignore
    }
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

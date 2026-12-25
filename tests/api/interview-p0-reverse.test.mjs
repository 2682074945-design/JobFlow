import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';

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
    const text = await res.text();
    let json = null;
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
    title: 'AI 产品经理',
    email: 'test-candidate@example.com',
    phone: '13800000000',
    location: '上海',
    summary: '三年 AI 产品经验。',
  },
  skills: ['需求分析', '数据分析'],
  items: [
    {
      id: 'item_p0_1',
      type: 'project',
      title: 'AI 客服知识库问答改版',
      org: '星河科技',
      role: '产品负责人',
      start: '2024.01',
      end: '2025.06',
      bullets: ['按高频问题分 5 类做意图识别，Top1 命中率 58%→76%'],
      tags: ['AI'],
    },
  ],
};

const ANSWER_WITH_EVIDENCE =
  '上份实习我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%；我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底；上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%，日咨询约 2000 次；代价是长尾问题命中率降了约 3 个百分点，所以保留人工入口。';

test('W4 反问 API：持久化、意图边界、原句引用、重启保留、按岗位聚合且不影响报告分数', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-w4-reverse-'));
  let srv = await startApp(dataDir);
  try {
    assert.equal((await srv.api('PUT', '/api/profile', { profile: PROFILE })).status, 200);
    const jobRes = await srv.api('POST', '/api/jobs', {
      title: 'AI 产品经理',
      company: '星河科技',
      jdText: '负责 AI 客服产品规划与需求分析，要求熟悉数据分析与指标体系。',
    });
    assert.equal(jobRes.status, 200);
    const job = jobRes.data.job;

    const createRes = await srv.api('POST', '/api/interviews', {
      jobId: job.id,
      style: 'standard',
      round: '一面',
      durationMin: 15,
    });
    assert.equal(createRes.status, 200);
    const interview = createRes.data.interview;
    const q1 = interview.questions[0];

    const ansRes = await srv.api('POST', `/api/interviews/${interview.id}/answer`, {
      answer: ANSWER_WITH_EVIDENCE,
      questionId: q1.id,
    });
    assert.equal(ansRes.status, 200);
    assert.ok(ansRes.data.evaluation);

    // 先结束生成报告，记录报告分数；反问不应改变报告
    const finishRes = await srv.api('POST', `/api/interviews/${interview.id}/finish`, {});
    assert.equal(finishRes.status, 200);
    const reportBefore = finishRes.data.interview.report;
    const overallBefore = reportBefore.overallScore;

    // 1) 评价类反问：引用原句必须来自回答原文
    const rev1 = await srv.api('POST', `/api/interviews/${interview.id}/reverse`, {
      question: '我刚才哪段讲得不好？',
      phase: 'ending',
    });
    assert.equal(rev1.status, 200);
    assert.equal(typeof rev1.data.answer, 'string');
    assert.ok(rev1.data.answer.length > 10 && rev1.data.answer.length <= 600);
    assert.equal(rev1.data.intent, 'feedback');
    assert.equal(rev1.data.boundary, 'ok');
    assert.ok(Array.isArray(rev1.data.reverse.items));
    assert.equal(rev1.data.reverse.items.length, 1);
    assert.equal(rev1.data.reverses.length, 1);
    assert.ok(rev1.data.reverse.updatedAt);
    const item1 = rev1.data.reverse.items[0];
    assert.ok(String(item1.id).startsWith('revq'));
    assert.equal(item1.intent, 'feedback');
    assert.equal(item1.intentLabel, '表现反馈');
    assert.equal(item1.phase, 'ending');
    assert.ok(Array.isArray(item1.citations) && item1.citations.length >= 1 && item1.citations.length <= 2);
    const q1Answer = ANSWER_WITH_EVIDENCE;
    for (const c of item1.citations) {
      assert.equal(c.questionId, q1.id);
      assert.ok(typeof c.quote === 'string' && c.quote.length > 0 && c.quote.length <= 60);
      assert.ok(q1Answer.includes(c.quote), '引用必须能在原回答中找到');
      assert.equal(q1Answer.slice(c.start, c.end), c.quote, 'start/end 必须定位到原句');
      assert.ok(Number.isInteger(c.sentenceIndex));
    }
    // 已结束会话仍允许记录反问（兼容旧测试）
    assert.equal((await srv.api('GET', `/api/interviews/${interview.id}`)).data.interview.status, 'completed');

    // 2) 团队类反问：不编造内部人数/转正率，需向用人团队确认
    const rev2 = await srv.api('POST', `/api/interviews/${interview.id}/reverse`, {
      question: '团队有几个人，转正率多少？',
    });
    assert.equal(rev2.status, 200);
    assert.equal(rev2.data.intent, 'team');
    assert.equal(rev2.data.boundary, 'needs_confirmation');
    assert.ok(rev2.data.boundaries.includes('no_internal_facts'));
    assert.match(rev2.data.answer, /向用人团队确认|以实际/);
    assert.ok(!/\d+\s*人/.test(rev2.data.answer), '不得编造团队人数');
    assert.equal(rev2.data.reverse.items.length, 2);

    // 3) 结果类反问：不承诺通过/录用
    const rev3 = await srv.api('POST', `/api/interviews/${interview.id}/reverse`, {
      question: '我能不能拿到 offer？',
    });
    assert.equal(rev3.status, 200);
    assert.equal(rev3.data.intent, 'result');
    assert.equal(rev3.data.boundary, 'no_commitment');
    assert.ok(rev3.data.boundaries.includes('no_commitment'));
    assert.match(rev3.data.answer, /正式通知|无法提前承诺/);
    assert.ok(!/肯定能通过|已通过面试|录用你/.test(rev3.data.answer));
    assert.equal(rev3.data.reverse.items.length, 3);
    assert.equal(rev3.data.reverse.items[2].phase, 'ending', '已结束会话默认进入尾声阶段');
    // 每条 id 唯一
    const ids = rev3.data.reverse.items.map((x) => x.id);
    assert.equal(new Set(ids).size, 3);

    // 报告分数不被反问改变
    const afterReverse = await srv.api('GET', `/api/interviews/${interview.id}`);
    assert.equal(afterReverse.status, 200);
    assert.equal(afterReverse.data.interview.report.overallScore, overallBefore);
    assert.equal(afterReverse.data.interview.reverse.items.length, 3);
    assert.equal(afterReverse.data.interview.reverse.items[0].question, '我刚才哪段讲得不好？');

    // 4) 无岗位会话 → 综合练习组
    const noJobRes = await srv.api('POST', '/api/interviews', { durationMin: 15 });
    assert.equal(noJobRes.status, 200);
    const noJob = noJobRes.data.interview;
    const revNoJob = await srv.api('POST', `/api/interviews/${noJob.id}/reverse`, {
      question: '成长路径和晋升机制是怎样的？',
    });
    assert.equal(revNoJob.status, 200);
    assert.equal(revNoJob.data.intent, 'growth');
    assert.equal(revNoJob.data.boundary, 'needs_confirmation');
    assert.match(revNoJob.data.answer, /向用人团队确认|以实际/);
    assert.equal(revNoJob.data.reverse.items[0].phase, 'during', '未答完的进行中会话默认为过程中');

    // 5) 按岗位聚合
    const summaryRes = await srv.api('GET', '/api/interviews/reverse-summary');
    assert.equal(summaryRes.status, 200);
    assert.equal(summaryRes.data.total, 4);
    assert.equal(summaryRes.data.groups.length, 2);
    const jobGroup = summaryRes.data.groups.find((g) => g.jobId === job.id);
    assert.ok(jobGroup);
    assert.equal(jobGroup.jobTitle, 'AI 产品经理');
    assert.equal(jobGroup.company, '星河科技');
    assert.equal(jobGroup.count, 3);
    assert.equal(jobGroup.items.length, 3);
    assert.ok(jobGroup.items.every((x) => x.interviewId === interview.id));
    const noneGroup = summaryRes.data.groups.find((g) => g.jobId === null);
    assert.ok(noneGroup);
    assert.equal(noneGroup.jobTitle, '综合练习');
    assert.equal(noneGroup.count, 1);

    const filtered = await srv.api('GET', `/api/interviews/reverse-summary?jobId=${encodeURIComponent(job.id)}`);
    assert.equal(filtered.status, 200);
    assert.equal(filtered.data.total, 3);
    assert.equal(filtered.data.groups.length, 1);
    assert.equal(filtered.data.groups[0].jobId, job.id);
    const missingFilter = await srv.api('GET', '/api/interviews/reverse-summary?jobId=job_not_exist');
    assert.equal(missingFilter.status, 200);
    assert.equal(missingFilter.data.total, 0);
    assert.deepEqual(missingFilter.data.groups, []);

    // 6) 校验错误
    const emptyQ = await srv.api('POST', `/api/interviews/${interview.id}/reverse`, { question: '   ' });
    assert.equal(emptyQ.status, 400);
    assert.equal(emptyQ.data.error.code, 'QUESTION_REQUIRED');
    const tooLong = await srv.api('POST', `/api/interviews/${interview.id}/reverse`, { question: '问'.repeat(501) });
    assert.equal(tooLong.status, 400);
    assert.equal(tooLong.data.error.code, 'QUESTION_TOO_LONG');
    const missingItv = await srv.api('POST', '/api/interviews/itv_missing/reverse', { question: '团队如何？' });
    assert.equal(missingItv.status, 404);
    assert.equal(missingItv.data.error.code, 'INTERVIEW_NOT_FOUND');

    // 7) 重启后仍在
    await srv.close();
    srv = await startApp(dataDir);
    const persisted = await srv.api('GET', `/api/interviews/${interview.id}`);
    assert.equal(persisted.status, 200);
    assert.equal(persisted.data.interview.reverse.items.length, 3);
    assert.equal(persisted.data.interview.reverse.items[1].intent, 'team');
    const summaryAgain = await srv.api('GET', '/api/interviews/reverse-summary');
    assert.equal(summaryAgain.status, 200);
    assert.equal(summaryAgain.data.total, 4);
    assert.equal(summaryAgain.data.groups.find((g) => g.jobId === job.id).count, 3);
  } finally {
    try {
      await srv.close();
    } catch {
      // ignore
    }
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('W4 反问 API：旧格式会话只读兼容（无 reverse / 单对象 / reverses[]）且读取不写盘', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-w4-legacy-'));
  let srv = await startApp(dataDir);
  try {
    await srv.api('PUT', '/api/profile', { profile: PROFILE });
    await srv.close();
    srv = null;

    const now = '2026-01-01T00:00:00.000Z';
    const legacyJob = { id: 'job_legacy', title: '旧版产品经理', company: '旧公司', parsed: {}, createdAt: now, updatedAt: now };
    const legacyInterviews = [
      {
        id: 'itv_legacy_none',
        jobId: 'job_legacy',
        title: '旧版模拟面试',
        style: 'standard',
        round: '一面',
        durationMin: 15,
        status: 'completed',
        source: 'mock',
        questions: [
          {
            id: 'q_old_1',
            index: 0,
            text: '请先做一个自我介绍。',
            kind: 'opening',
            answer: '我是测试候选人，有三年 AI 产品经验。',
            askedAt: now,
            answeredAt: now,
            evaluation: { score: 60, dimensions: { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 }, feedback: '旧版评分', quotedPhrase: '三年 AI 产品经验' },
          },
        ],
        currentIndex: 1,
        startedAt: now,
        endedAt: now,
        report: { overallScore: 60, dimensions: { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 }, summary: '旧报告', strengths: ['旧亮点'], weaknesses: ['旧不足'], suggestions: ['旧建议'], nextPractice: ['旧复练'] },
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'itv_legacy_single',
        jobId: 'job_legacy',
        title: '旧版单对象反问',
        status: 'in_progress',
        questions: [],
        reverse: { question: '团队氛围怎么样？', answer: '具体以实际沟通为准。', intent: 'fit' },
        startedAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'itv_legacy_reverses',
        jobId: null,
        title: '旧版数组反问',
        status: 'completed',
        questions: [],
        reverses: [
          { question: '薪资多少？', answer: '面议，以实际沟通为准。', intent: 'salary', citations: [{ questionId: 'q_old_1', quote: '三年 AI 产品经验', start: 4, end: 14 }] },
        ],
        startedAt: now,
        createdAt: now,
        updatedAt: now,
      },
    ];
    await fs.writeFile(path.join(dataDir, 'jobs.json'), JSON.stringify([legacyJob], null, 2) + '\n');
    const legacyJson = JSON.stringify(legacyInterviews, null, 2) + '\n';
    await fs.writeFile(path.join(dataDir, 'interviews.json'), legacyJson);

    srv = await startApp(dataDir);

    const listRes = await srv.api('GET', '/api/interviews');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.interviews.length, 3);
    const none = listRes.data.interviews.find((x) => x.id === 'itv_legacy_none');
    assert.equal(none.report.overallScore, 60);
    assert.equal(none.reverse, undefined, '旧会话不被自动改写成新格式');

    const detailNone = await srv.api('GET', '/api/interviews/itv_legacy_none');
    assert.equal(detailNone.status, 200);
    assert.equal(detailNone.data.interview.report.summary, '旧报告');

    const detailSingle = await srv.api('GET', '/api/interviews/itv_legacy_single');
    assert.equal(detailSingle.status, 200);
    assert.equal(detailSingle.data.interview.reverse.question, '团队氛围怎么样？');

    // 读取旧格式不写盘
    const afterRead = await fs.readFile(path.join(dataDir, 'interviews.json'), 'utf8');
    assert.equal(afterRead, legacyJson, 'GET 只读，不得迁移写盘');

    // 聚合接口兼容旧形态
    const summary = await srv.api('GET', '/api/interviews/reverse-summary');
    assert.equal(summary.status, 200);
    assert.equal(summary.data.total, 2, '无 reverse 的旧会话不计入');
    const gJob = summary.data.groups.find((g) => g.jobId === 'job_legacy');
    assert.ok(gJob);
    assert.equal(gJob.jobTitle, '旧版产品经理');
    assert.equal(gJob.count, 1);
    assert.equal(gJob.items[0].intent, 'feedback', '旧 intent=fit 归一为 feedback');
    const gNone = summary.data.groups.find((g) => g.jobId === null);
    assert.ok(gNone);
    assert.equal(gNone.jobTitle, '综合练习');
    assert.equal(gNone.count, 1);
    assert.equal(gNone.items[0].intent, 'salary');
    assert.equal(gNone.items[0].citations[0].quote, '三年 AI 产品经验');

    // 旧会话仍可追加新反问，且保留旧报告/旧字段
    const appended = await srv.api('POST', '/api/interviews/itv_legacy_none/reverse', {
      question: '还有几轮面试？',
    });
    assert.equal(appended.status, 200);
    assert.equal(appended.data.intent, 'process');
    assert.equal(appended.data.reverse.items.length, 1);
    assert.equal(appended.data.interview.report.overallScore, 60, '旧报告保持不变');
    assert.equal(appended.data.interview.questions[0].evaluation.score, 60, '旧评分保持不变');
    assert.equal(appended.data.interview.reverse.items[0].question, '还有几轮面试？');
  } finally {
    try {
      if (srv) await srv.close();
    } catch {
      // ignore
    }
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

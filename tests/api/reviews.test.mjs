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

const TRANSCRIPT = [
  '面试官：请先做一个简单的自我介绍。',
  '候选人：我是测试候选人，有三年产品运营经验，主要负责用户增长和活动策划，曾主导一次拉新活动带来 3000 名新用户。',
  '面试官：请讲一次你推动跨部门协作的经历。',
  '候选人：在星河科技，我负责推动审批系统改版，首先梳理了三个部门的流程，其次组织评审并拆解任务，最终上线后审批耗时缩短 40%，用户满意度提升了 20%。',
  '面试官：如果某个核心指标下降，你会怎么排查？',
  '候选人：我会先确认口径，然后按渠道、用户分层和功能路径拆解，定位问题后再设计实验验证。',
].join('\n');

test('面试复盘 API：参数校验、逐字稿提取与分析、保存、查询、删除', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-review-api-'));
  const srv = await startApp(dataDir);
  try {
    // 1) 无逐字稿 400 TRANSCRIPT_REQUIRED
    const noBody = await srv.api('POST', '/api/reviews', {});
    assert.equal(noBody.status, 400);
    assert.equal(noBody.data.error.code, 'TRANSCRIPT_REQUIRED');
    const blank = await srv.api('POST', '/api/reviews', { transcript: '   \n  ' });
    assert.equal(blank.status, 400);
    assert.equal(blank.data.error.code, 'TRANSCRIPT_REQUIRED');
    const notString = await srv.api('POST', '/api/reviews', { transcript: 123 });
    assert.equal(notString.status, 400);
    assert.equal(notString.data.error.code, 'TRANSCRIPT_REQUIRED');

    // 2) 正常逐字稿：extract 多题 + analyze 结构完整
    const created = await srv.api('POST', '/api/reviews', {
      transcript: TRANSCRIPT,
      title: '星河科技产品运营一面复盘',
      company: '星河科技',
      role: '产品运营',
      at: '2024-05-20',
    });
    assert.equal(created.status, 200);
    const review = created.data.review;
    assert.ok(review && review.id);
    assert.equal(review.title, '星河科技产品运营一面复盘');
    assert.equal(review.company, '星河科技');
    assert.equal(review.role, '产品运营');
    assert.equal(review.at, '2024-05-20');
    assert.equal(review.transcript, TRANSCRIPT);
    assert.ok(review.createdAt);

    // extracted
    assert.ok(Array.isArray(review.extracted));
    assert.ok(review.extracted.length >= 3, `应提取多题，实际 ${review.extracted.length}`);
    for (const it of review.extracted) {
      assert.equal(typeof it.question, 'string');
      assert.equal(typeof it.answer, 'string');
      assert.ok(it.question.trim().length > 0);
      assert.ok(it.answer.trim().length > 0);
      assert.equal(typeof it.topic, 'string');
      assert.ok(it.topic.length > 0);
    }
    assert.ok(review.extracted[0].question.includes('自我介绍'));
    assert.ok(review.extracted[0].answer.includes('测试候选人'));
    assert.ok(review.extracted.some((it) => it.question.includes('跨部门')));

    // analysis
    const analysis = review.analysis;
    assert.ok(analysis);
    assert.ok(Number.isInteger(analysis.overallScore) && analysis.overallScore >= 55 && analysis.overallScore <= 90);
    for (const k of DIM_KEYS) {
      assert.ok(
        Number.isInteger(analysis.dimensions[k]) && analysis.dimensions[k] >= 0 && analysis.dimensions[k] <= 100,
        `维度 ${k} 越界`
      );
    }
    assert.equal(analysis.items.length, review.extracted.length);
    for (let i = 0; i < analysis.items.length; i += 1) {
      const item = analysis.items[i];
      assert.equal(item.question, review.extracted[i].question);
      assert.equal(item.answer, review.extracted[i].answer);
      assert.ok(Number.isInteger(item.score) && item.score >= 55 && item.score <= 90);
      assert.ok(item.feedback.length > 5);
      assert.ok(item.improvedAnswer.length > 5);
    }
    assert.ok(analysis.summary.length > 10);
    assert.ok(Array.isArray(analysis.strengths) && analysis.strengths.length >= 1);
    assert.ok(Array.isArray(analysis.weaknesses) && analysis.weaknesses.length >= 1);
    assert.ok(Array.isArray(analysis.suggestions) && analysis.suggestions.length >= 2);

    // 3) 默认标题为「真实面试复盘 · 日期」，空行分隔也能提取
    const second = await srv.api('POST', '/api/reviews', {
      transcript: '请介绍一下你的项目经历。\n\n我在学校做过一个校园二手交易平台，负责需求调研和原型设计，上线后累计 500 名用户使用。',
    });
    assert.equal(second.status, 200);
    const review2 = second.data.review;
    assert.ok(review2.title.startsWith('真实面试复盘 · '), `默认标题不符：${review2.title}`);
    assert.ok(review2.at && review2.at.length >= 10);
    assert.equal(review2.company, '');
    assert.equal(review2.role, '');
    assert.ok(review2.extracted.length >= 1);
    assert.ok(review2.extracted[0].answer.includes('校园二手交易平台'));
    assert.ok(review2.analysis.items.length === review2.extracted.length);

    // 无标签单段逐字稿也能得到至少 1 条
    const third = await srv.api('POST', '/api/reviews', {
      transcript: '这次面试主要聊了我的项目经历、离职原因和职业规划，整体沟通比较顺畅。',
    });
    assert.equal(third.status, 200);
    assert.ok(third.data.review.extracted.length >= 1);
    assert.ok(third.data.review.analysis.items.length >= 1);

    // 4) 列表 & 详情
    const listRes = await srv.api('GET', '/api/reviews');
    assert.equal(listRes.status, 200);
    assert.ok(Array.isArray(listRes.data.reviews));
    const ids = listRes.data.reviews.map((r) => r.id);
    assert.ok(ids.includes(review.id) && ids.includes(review2.id) && ids.includes(third.data.review.id));
    assert.equal(listRes.data.reviews.length, 3);

    const detail = await srv.api('GET', `/api/reviews/${review.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.review.id, review.id);
    assert.equal(detail.data.review.analysis.overallScore, analysis.overallScore);
    assert.equal(detail.data.review.extracted.length, review.extracted.length);

    const missing = await srv.api('GET', '/api/reviews/rev_does_not_exist');
    assert.equal(missing.status, 404);
    assert.equal(missing.data.error.code, 'REVIEW_NOT_FOUND');

    // 5) 删除
    const del = await srv.api('DELETE', `/api/reviews/${review.id}`);
    assert.equal(del.status, 200);
    assert.equal(del.data.ok, true);
    const afterDel = await srv.api('GET', `/api/reviews/${review.id}`);
    assert.equal(afterDel.status, 404);
    const listAfter = await srv.api('GET', '/api/reviews');
    assert.equal(listAfter.data.reviews.length, 2);
    assert.ok(!listAfter.data.reviews.some((r) => r.id === review.id));
    const delAgain = await srv.api('DELETE', `/api/reviews/${review.id}`);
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

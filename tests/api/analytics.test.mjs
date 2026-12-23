import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';

const REACT_JD = [
  '岗位：前端开发工程师',
  '公司：星河科技',
  '岗位职责：负责 React 前端页面开发',
  '任职要求：熟悉 JavaScript、TypeScript 与 React'
].join('\n');

const PYTHON_JD = [
  '岗位：后端开发工程师',
  '公司：云帆数据',
  '岗位职责：负责服务端接口开发',
  '任职要求：熟悉 Python 与 SQL'
].join('\n');

const PRODUCT_JD = [
  '岗位：产品经理',
  '公司：橘子科技',
  '岗位职责：负责产品设计与数据分析',
  '任职要求：具备用户增长与沟通能力'
].join('\n');

const OPS_JD = [
  '岗位：运营专员',
  '公司：青柠文化',
  '岗位职责：负责内容运营',
  '任职要求：具备文案写作与活动策划能力'
].join('\n');

const PROFILE = {
  basic: {
    name: '小林',
    title: '前端开发工程师',
    email: 'lin@example.com',
    phone: '13800000000',
    location: '杭州',
    summary: '专注前端开发'
  },
  skills: ['React', 'TypeScript', 'Node.js'],
  items: [
    {
      id: 'item_1',
      type: 'experience',
      title: '前端开发实习生',
      org: '星河示例公司',
      role: '前端开发实习生',
      start: '2025-01',
      end: '2025-06',
      bullets: ['使用 React 开发后台管理页面'],
      tags: ['React']
    }
  ]
};

function resumeContent(name) {
  return {
    basic: {
      name: '小林',
      title: '前端开发工程师',
      email: 'lin@example.com',
      phone: '13800000000',
      location: '杭州',
      summary: `${name}摘要`
    },
    skills: ['React', 'TypeScript'],
    items: PROFILE.items
  };
}

async function startApp() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-analytics-'));
  const app = await createApp({ dataDir, env: { JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: '' } });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  async function request(method, urlPath, body) {
    const res = await fetch(base + urlPath, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data, headers: res.headers };
  }
  async function close() {
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
  return { app, request, close };
}

test('analytics：空数据时结构完整、不崩溃、weekly limited 友好提示', async () => {
  const { request, close } = await startApp();
  try {
    const res = await request('GET', '/api/analytics');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    const data = res.data;

    assert.equal(data.funnel.length, 6);
    assert.deepEqual(
      data.funnel.map((item) => item.stage),
      ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer', 'rejected']
    );
    assert.ok(data.funnel.every((item) => item.ever === 0 && item.current === 0));
    assert.ok(data.funnel.every((item) => typeof item.label === 'string' && item.label.length > 0));
    assert.deepEqual(data.totals, { jobs: 0, applications: 0, sent: 0, interviews: 0, offers: 0 });
    assert.deepEqual(data.directions, []);
    assert.deepEqual(data.resumeVersions, []);
    assert.deepEqual(data.greetings, []);
    assert.equal(data.interview.count, 0);
    assert.deepEqual(data.interview.avgByDimension, { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 });
    assert.deepEqual(data.interview.trend, []);
    assert.deepEqual(data.interview.weakTopics, []);
    assert.equal(data.weekly.limited, true);
    assert.equal(data.weekly.sampleSize, 0);
    assert.ok(data.weekly.summary.includes('样本不足'));
    assert.ok(data.weekly.summary.includes('不构成确定结论'));
    assert.ok(Array.isArray(data.weekly.suggestions));
    assert.ok(data.weekly.suggestions.length >= 2 && data.weekly.suggestions.length <= 4);
    assert.deepEqual(data.sample, { applications: 0, interviews: 0, jobs: 0 });
  } finally {
    await close();
  }
});

test('analytics：申请数 <3 时 weekly.limited=true 并提示样本不足', async () => {
  const { request, close } = await startApp();
  try {
    const jobA = (await request('POST', '/api/jobs', { jdText: REACT_JD })).data.job;
    const jobB = (await request('POST', '/api/jobs', { jdText: PYTHON_JD })).data.job;
    await request('POST', '/api/applications', { jobId: jobA.id });
    await request('POST', '/api/applications', { jobId: jobB.id });

    const res = await request('GET', '/api/analytics');
    assert.equal(res.status, 200);
    const data = res.data;
    assert.equal(data.sample.applications, 2);
    assert.equal(data.weekly.limited, true);
    assert.equal(data.weekly.sampleSize, 2);
    assert.ok(data.weekly.summary.includes('样本不足'));
    assert.ok(data.weekly.summary.includes('仅基于 2 条记录'));
    assert.ok(data.weekly.summary.includes('不构成确定结论'));
    assert.ok(data.weekly.suggestions.length >= 2 && data.weekly.suggestions.length <= 4);
    assert.equal(data.totals.applications, 2);
    assert.equal(data.totals.jobs, 2);
    // 处于 todo 的申请也计入 ever.todo
    const byStage = Object.fromEntries(data.funnel.map((item) => [item.stage, item]));
    assert.equal(byStage.todo.ever, 2);
    assert.equal(byStage.todo.current, 2);
  } finally {
    await close();
  }
});

test('analytics：有数据时漏斗、方向、简历版本、招呼、模拟面试、周报完整正确', async () => {
  const { app, request, close } = await startApp();
  try {
    assert.equal((await request('PUT', '/api/profile', { profile: PROFILE })).status, 200);

    const resume1 = (await request('POST', '/api/resumes', { name: '主简历', kind: 'master', content: resumeContent('主简历') })).data.resume;
    const resume2 = (await request('POST', '/api/resumes', { name: '定制简历', kind: 'tailored', content: resumeContent('定制简历') })).data.resume;

    const jobA = (await request('POST', '/api/jobs', { jdText: REACT_JD })).data.job;
    const jobB = (await request('POST', '/api/jobs', { jdText: PYTHON_JD })).data.job;
    const jobC = (await request('POST', '/api/jobs', { jdText: PRODUCT_JD })).data.job;
    const jobD = (await request('POST', '/api/jobs', { jdText: OPS_JD })).data.job;
    assert.equal(jobA.title, '前端开发工程师');
    assert.equal(jobB.title, '后端开发工程师');
    assert.equal(jobC.title, '产品经理');
    assert.equal(jobD.title, '运营专员');

    // 投递 A：todo -> contacted -> resume_sent（主简历）-> 添加面试自动 interviewing
    const appA = (await request('POST', '/api/applications', { jobId: jobA.id })).data.application;
    await request('POST', `/api/applications/${appA.id}/stage`, { stage: 'contacted' });
    await request('POST', `/api/applications/${appA.id}/stage`, { stage: 'resume_sent', resumeId: resume1.id });
    const appAItv = await request('POST', `/api/applications/${appA.id}/interviews`, {
      round: '一面',
      at: '2026-02-01T10:00:00.000Z'
    });
    assert.equal(appAItv.status, 200);
    assert.equal(appAItv.data.application.stage, 'interviewing');

    // 投递 B：todo -> contacted -> resume_sent（主简历）-> interviewing -> offer
    const appB = (await request('POST', '/api/applications', { jobId: jobB.id })).data.application;
    await request('POST', `/api/applications/${appB.id}/stage`, { stage: 'contacted' });
    await request('POST', `/api/applications/${appB.id}/stage`, { stage: 'resume_sent', resumeId: resume1.id });
    await request('POST', `/api/applications/${appB.id}/stage`, { stage: 'interviewing' });
    const appBOffer = await request('POST', `/api/applications/${appB.id}/stage`, { stage: 'offer' });
    assert.equal(appBOffer.data.application.stage, 'offer');

    // 投递 C：todo -> contacted -> resume_sent（定制简历）-> rejected
    const appC = (await request('POST', '/api/applications', { jobId: jobC.id })).data.application;
    await request('POST', `/api/applications/${appC.id}/stage`, { stage: 'contacted' });
    await request('POST', `/api/applications/${appC.id}/stage`, { stage: 'resume_sent', resumeId: resume2.id });
    const appCRejected = await request('POST', `/api/applications/${appC.id}/stage`, { stage: 'rejected' });
    assert.equal(appCRejected.data.application.stage, 'rejected');

    // 生成打招呼话术：jobA（有投递与快照）与 jobD（无投递），jobB/jobC 不生成
    const greetA = await request('POST', `/api/jobs/${jobA.id}/greeting`, {});
    assert.equal(greetA.status, 200);
    const greetD = await request('POST', `/api/jobs/${jobD.id}/greeting`, {});
    assert.equal(greetD.status, 200);

    // 直接通过 store 预置模拟面试数据（不依赖 D 的面试路由）
    app.store.setSection('interviews', [
      {
        id: 'itv_1',
        status: 'completed',
        endedAt: '2026-01-10T10:00:00.000Z',
        report: {
          overallScore: 70,
          dimensions: { content: 70, structure: 60, evidence: 50, depth: 80, clarity: 90 },
          weaknesses: ['案例缺少量化', '表达太快']
        }
      },
      {
        id: 'itv_2',
        status: 'completed',
        endedAt: '2026-01-03T09:00:00.000Z',
        report: {
          overallScore: 60,
          dimensions: { content: 60, structure: 70, evidence: 40, depth: 60, clarity: 80 },
          weaknesses: ['案例缺少量化']
        }
      },
      {
        id: 'itv_3',
        status: 'completed',
        endedAt: '2026-01-17T09:00:00.000Z',
        report: {
          overallScore: 85,
          dimensions: { content: 80, structure: 80, evidence: 70, depth: 90, clarity: 90 },
          weaknesses: ['项目背景太长', '案例缺少量化', '深度不足', '紧张', '语速偏快', '多余项']
        }
      },
      {
        id: 'itv_4',
        status: 'in_progress',
        endedAt: null,
        startedAt: '2026-01-18T09:00:00.000Z',
        report: null
      }
    ]);

    const res = await request('GET', '/api/analytics');
    assert.equal(res.status, 200);
    const data = res.data;

    // totals / sample
    assert.deepEqual(data.totals, { jobs: 4, applications: 3, sent: 3, interviews: 2, offers: 1 });
    assert.deepEqual(data.sample, { applications: 3, interviews: 3, jobs: 4 });

    // funnel
    assert.equal(data.funnel.length, 6);
    const byStage = Object.fromEntries(data.funnel.map((item) => [item.stage, item]));
    assert.deepEqual(
      data.funnel.map((item) => [item.stage, item.ever, item.current]),
      [
        ['todo', 3, 0],
        ['contacted', 3, 0],
        ['resume_sent', 3, 0],
        ['interviewing', 2, 1],
        ['offer', 1, 1],
        ['rejected', 1, 1]
      ]
    );
    assert.equal(byStage.offer.label, '已获 Offer');
    assert.equal(byStage.rejected.label, '未通过');

    // directions：按 job.parsed.skills[0] || keywords[0] || '其他' 分组
    const directionOf = (job) => job.parsed.skills[0] || job.parsed.keywords[0] || '其他';
    const expectedDirections = new Map();
    const addExpected = (job, reachedInterviewing) => {
      const key = directionOf(job);
      if (!expectedDirections.has(key)) {
        expectedDirections.set(key, { key, label: key, count: 0, interviewCount: 0, interviewRate: 0 });
      }
      const entry = expectedDirections.get(key);
      entry.count += 1;
      if (reachedInterviewing) entry.interviewCount += 1;
    };
    addExpected(jobA, true);
    addExpected(jobB, true);
    addExpected(jobC, false);
    for (const entry of expectedDirections.values()) {
      entry.interviewRate = Math.round((entry.interviewCount / entry.count) * 100);
    }
    assert.equal(data.directions.length, expectedDirections.size);
    for (const expected of expectedDirections.values()) {
      const actual = data.directions.find((item) => item.key === expected.key);
      assert.deepEqual(actual, expected, `方向 ${expected.key} 统计不符`);
    }
    assert.equal(data.directions.reduce((sum, item) => sum + item.count, 0), 3);
    for (const item of data.directions) {
      assert.ok(Number.isInteger(item.interviewRate) && item.interviewRate >= 0 && item.interviewRate <= 100);
    }

    // resumeVersions：按投递快照聚合
    assert.equal(data.resumeVersions.length, 2);
    assert.deepEqual(data.resumeVersions[0], {
      resumeId: resume1.id,
      name: '主简历',
      sentCount: 2,
      interviewCount: 2,
      interviewRate: 100
    });
    assert.deepEqual(data.resumeVersions[1], {
      resumeId: resume2.id,
      name: '定制简历',
      sentCount: 1,
      interviewCount: 0,
      interviewRate: 0
    });

    // greetings：逐岗位
    assert.equal(data.greetings.length, 4);
    const greetRowA = data.greetings.find((item) => item.jobId === jobA.id);
    assert.deepEqual(greetRowA, {
      jobId: jobA.id,
      company: '星河科技',
      title: '前端开发工程师',
      stage: 'interviewing',
      hasGreeting: true,
      replied: true
    });
    const greetRowB = data.greetings.find((item) => item.jobId === jobB.id);
    assert.deepEqual(greetRowB, {
      jobId: jobB.id,
      company: '云帆数据',
      title: '后端开发工程师',
      stage: 'offer',
      hasGreeting: false,
      replied: true
    });
    const greetRowC = data.greetings.find((item) => item.jobId === jobC.id);
    assert.equal(greetRowC.stage, 'rejected');
    assert.equal(greetRowC.hasGreeting, false);
    assert.equal(greetRowC.replied, true);
    const greetRowD = data.greetings.find((item) => item.jobId === jobD.id);
    assert.deepEqual(greetRowD, {
      jobId: jobD.id,
      company: '青柠文化',
      title: '运营专员',
      stage: '',
      hasGreeting: true,
      replied: false
    });

    // interview
    assert.equal(data.interview.count, 3);
    assert.equal(data.interview.avgByDimension.content, 70);
    assert.equal(data.interview.avgByDimension.structure, 70);
    assert.equal(data.interview.avgByDimension.evidence, 53.3);
    assert.equal(data.interview.avgByDimension.depth, 76.7);
    assert.equal(data.interview.avgByDimension.clarity, 86.7);
    assert.deepEqual(data.interview.trend, [
      { date: '2026-01-03', score: 60 },
      { date: '2026-01-10', score: 70 },
      { date: '2026-01-17', score: 85 }
    ]);
    assert.equal(data.interview.weakTopics.length, 5);
    assert.deepEqual(data.interview.weakTopics[0], { topic: '案例缺少量化', count: 3 });
    assert.deepEqual(
      data.interview.weakTopics.slice(1).map((item) => item.topic),
      ['表达太快', '项目背景太长', '深度不足', '紧张']
    );

    // weekly（AI mock）
    assert.equal(data.weekly.limited, false);
    assert.equal(data.weekly.sampleSize, 3);
    assert.equal(typeof data.weekly.summary, 'string');
    assert.ok(data.weekly.summary.length > 20);
    assert.ok(data.weekly.summary.includes('主简历'));
    assert.ok(Array.isArray(data.weekly.suggestions));
    assert.ok(data.weekly.suggestions.length >= 2 && data.weekly.suggestions.length <= 4);
    assert.ok(data.weekly.suggestions.every((item) => typeof item === 'string' && item.length > 0));
  } finally {
    await close();
  }
});

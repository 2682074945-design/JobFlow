import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';

const SAMPLE_JD = [
  '岗位：AI 产品经理',
  '公司：澄光智能科技有限公司',
  '工作地点：杭州',
  '薪资：20k-30k',
  '',
  '岗位职责：',
  '1. 负责 AI 产品需求分析与原型设计',
  '2. 推动跨部门协作与产品落地',
  '',
  '任职要求：',
  '1. 熟悉数据分析、Prompt 与 LLM 应用',
  '2. 具备良好的沟通能力和用户研究经验'
].join('\n');

const PROFILE = {
  basic: {
    name: '默认经历库候选人',
    title: '产品经理',
    email: 'profile@example.com',
    phone: '13800000000',
    location: '杭州',
    summary: '经历库摘要：关注 AI 产品与数据分析。'
  },
  skills: ['经历库技能'],
  items: [
    {
      id: 'item_profile',
      type: 'experience',
      title: '产品实习生',
      org: '经历库示例公司',
      role: '产品实习生',
      start: '2025-01',
      end: '2025-06',
      bullets: ['完成经历库示例项目'],
      tags: []
    }
  ]
};

const RESUME_A = {
  name: '主简历（林小满）',
  kind: 'master',
  content: {
    basic: {
      name: '林小满',
      title: 'AI 产品经理',
      email: 'lin@example.com',
      phone: '13900000000',
      location: '杭州',
      summary: '主简历摘要：聚焦 AI 产品与数据分析。'
    },
    skills: ['数据分析', 'Prompt', 'LLM'],
    items: [
      {
        id: 'item_a',
        type: 'experience',
        title: 'AI 产品实习生',
        org: '晨星示例科技',
        role: 'AI 产品实习生',
        start: '2025-01',
        end: '2025-06',
        bullets: ['使用 Prompt 优化客服问答流程，问题解决率提升 18%'],
        tags: []
      }
    ]
  }
};

const RESUME_B = {
  name: '定制简历（陈小舟）',
  kind: 'tailored',
  content: {
    basic: {
      name: '陈小舟',
      title: 'AI 产品经理',
      email: 'chen@example.com',
      phone: '13700000000',
      location: '杭州',
      summary: '定制简历摘要：聚焦用户运营与跨部门协作。'
    },
    skills: ['用户运营', '跨部门协作', 'Prompt'],
    items: [
      {
        id: 'item_b',
        type: 'experience',
        title: '运营实习生',
        org: '云帆示例网络',
        role: '运营实习生',
        start: '2024-07',
        end: '2024-12',
        bullets: ['组织 3 场用户访谈并整理需求清单'],
        tags: []
      }
    ]
  }
};

function createModelStub() {
  const calls = [];
  let delayMs = 0;
  function extractCandidate(user) {
    const match = /--- 候选人经历（profile）---\n([\s\S]*?)\n--- 结束 ---/.exec(user);
    if (!match) return {};
    try {
      return JSON.parse(match[1]);
    } catch {
      return {};
    }
  }
  function extractDraft(user) {
    const draftMatch = /--- 当前稿（currentText）---\n([^\n]+)/.exec(user);
    let currentText = '';
    try {
      currentText = draftMatch ? (JSON.parse(draftMatch[1]).currentText || '') : '';
    } catch {
      currentText = '';
    }
    const instMatch = /--- 修改要求（instruction）---\n([\s\S]*?)\n--- 结束 ---/.exec(user);
    const instruction = instMatch ? instMatch[1].trim() : '';
    return { currentText, instruction };
  }
  const fetchImpl = async (url, options = {}) => {
    const body = options && options.body ? JSON.parse(options.body) : {};
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const system = (messages.find((m) => m.role === 'system') || {}).content || '';
    const user = (messages.find((m) => m.role === 'user') || {}).content || '';
    calls.push({ url: String(url), system, user, model: body.model || '' });
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    let result;
    if (system.includes('当前话术草稿') || system.includes('修改要求')) {
      const { currentText, instruction } = extractDraft(user);
      const profile = extractCandidate(user);
      const name = profile && profile.basic && profile.basic.name ? profile.basic.name : '候选人';
      result = {
        text: `【改写】${currentText.slice(0, 36)}…（依据：${instruction.slice(0, 24)}）`,
        tips: [`已基于 ${name} 的当前稿改写`]
      };
    } else if (system.includes('打招呼话术')) {
      const profile = extractCandidate(user);
      const basic = profile && profile.basic ? profile.basic : {};
      const skills = Array.isArray(profile.skills) ? profile.skills.join('、') : '';
      const items = Array.isArray(profile.items) ? profile.items : [];
      const org = items[0] && items[0].org ? items[0].org : '';
      result = {
        text: `您好！我是${basic.name || '候选人'}，来自${org || '示例经历'}，具备${skills || '相关'}经验，期待沟通。`,
        tips: ['仅使用所选简历事实']
      };
    } else {
      result = {
        fields: {
          title: '显式解析岗位',
          company: '显式解析公司',
          location: '杭州',
          salary: '面议',
          keywords: ['显式解析'],
          skills: ['显式解析技能'],
          responsibilities: ['显式解析职责'],
          requirements: ['显式解析要求']
        }
      };
    }
    return {
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] })
    };
  };
  return {
    calls,
    fetchImpl,
    setDelay(ms) { delayMs = ms; }
  };
}

async function startApp(options = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-ext-backend-'));
  const stub = createModelStub();
  const app = await createApp({
    dataDir,
    env: {
      JOBFLOW_DATA_DIR: dataDir,
      QWEN_API_KEY: options.mock ? '' : 'test-key-local-stub',
      QWEN_BASE_URL: 'http://127.0.0.1:9/v1',
      QWEN_TEXT_MODEL: 'stub-text-model'
    },
    fetchImpl: stub.fetchImpl
  });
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
    return { status: res.status, data };
  }
  async function close() {
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
  return { app, base, request, close, stub };
}

test('插件后端接口：读写/进度零隐式模型调用，显式生成/改写才调用并真实使用所选简历', async () => {
  const { request, close, stub } = await startApp();
  try {
    const health = await request('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ai.mode, 'live');
    assert.equal(health.data.ai.textModel, 'stub-text-model');

    // 1) 新增岗位（仅 jdText）：本地确定性解析，不触发 job.parse
    const created = await request('POST', '/api/jobs', { jdText: SAMPLE_JD, title: 'AI 产品经理', company: '澄光智能科技有限公司', source: 'extension', url: 'https://www.zhipin.com/job_detail/ext-test.html' });
    assert.equal(created.status, 200);
    assert.equal(created.data.job.title, 'AI 产品经理');
    assert.ok(created.data.job.parsed.skills.includes('数据分析'));
    assert.equal(stub.calls.length, 0, 'POST /api/jobs 不能隐式调用模型');

    // 裸 JD 也仍能用本地解析补全（保留工作台正常创建功能）
    const bare = await request('POST', '/api/jobs', { jdText: SAMPLE_JD });
    assert.equal(bare.status, 200);
    assert.equal(bare.data.job.title, 'AI 产品经理');
    assert.equal(bare.data.job.company, '澄光智能科技有限公司');
    assert.equal(bare.data.job.location, '杭州');
    assert.match(bare.data.job.salary, /20k-30k/i);
    assert.ok(bare.data.job.parsed.skills.includes('Prompt'));
    assert.equal(stub.calls.length, 0, '缺字段补全也不得调用模型');

    // 2) 显式字段 + parsed 覆盖（带编辑后的任职要求）不触发模型
    const jobId = created.data.job.id;
    const updated = await request('PUT', `/api/jobs/${jobId}`, {
      title: 'AI 产品经理（插件修订）',
      salary: '22k-32k',
      jdText: SAMPLE_JD,
      parsed: {
        requirements: ['熟悉数据分析与 Prompt', '具备跨部门沟通经验'],
        responsibilities: ['负责 AI 产品规划', '推动项目落地'],
        skills: ['数据分析', 'Prompt', 'LLM'],
        keywords: ['AI 产品经理', '数据分析']
      }
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.job.title, 'AI 产品经理（插件修订）');
    assert.deepEqual(updated.data.job.parsed.requirements, ['熟悉数据分析与 Prompt', '具备跨部门沟通经验']);
    assert.deepEqual(updated.data.job.parsed.responsibilities, ['负责 AI 产品规划', '推动项目落地']);
    assert.equal(stub.calls.length, 0, 'PUT /api/jobs 也不得调用模型');

    // 3) 种子 profile / 两个简历版本
    const putProfile = await request('PUT', '/api/profile', { profile: PROFILE });
    assert.equal(putProfile.status, 200);
    const resumeA = await request('POST', '/api/resumes', RESUME_A);
    assert.equal(resumeA.status, 200);
    const resumeB = await request('POST', '/api/resumes', RESUME_B);
    assert.equal(resumeB.status, 200);
    const profileId = resumeA.data.resume.id;
    const tailoredId = resumeB.data.resume.id;
    assert.notEqual(profileId, tailoredId);

    // 4) 显式生成：一次请求，真实使用所选简历事实
    const greetA = await request('POST', `/api/jobs/${jobId}/greeting`, { resumeId: profileId });
    assert.equal(greetA.status, 200);
    assert.equal(stub.calls.length, 1, '一次生成只调一次模型');
    assert.match(greetA.data.greeting.text, /默认经历库候选人/, 'D1：身份使用经历库非空姓名');
    assert.match(greetA.data.greeting.text, /晨星示例科技/, 'D1：经历来自所选主简历');
    assert.match(greetA.data.greeting.text, /数据分析/);
    assert.ok(!greetA.data.greeting.text.includes('经历库示例公司'), '所选简历经历非空时不回退经历库经历');
    assert.ok(!greetA.data.greeting.text.includes('经历库技能'));
    assert.equal(greetA.data.job.status, 'greeted');
    assert.match(stub.calls[0].system, /城市\/所在地/);
    assert.match(stub.calls[0].system, /岗位 JD/);
    const promptA = JSON.parse(/--- 候选人经历（profile）---\n([\s\S]*?)\n--- 结束 ---/.exec(stub.calls[0].user)[1]);
    assert.equal(promptA.basic.name, '默认经历库候选人');
    assert.equal(promptA.basic.location, '杭州');
    assert.equal(promptA.items[0].org, '晨星示例科技');
    assert.equal(greetA.data.job.greeting.text, greetA.data.greeting.text);

    const greetB = await request('POST', `/api/jobs/${jobId}/greeting`, { resumeId: tailoredId });
    assert.equal(greetB.status, 200);
    assert.equal(stub.calls.length, 2);
    assert.match(greetB.data.greeting.text, /默认经历库候选人/);
    assert.match(greetB.data.greeting.text, /云帆示例网络/);
    assert.match(greetB.data.greeting.text, /用户运营/);
    assert.ok(!greetB.data.greeting.text.includes('林小满') && !greetB.data.greeting.text.includes('晨星示例科技'), '切换简历后不应残留上一个简历事实');
    assert.equal(greetB.data.job.status, 'greeted');

    // 无简历/明确 useProfile 回退个人经历库
    const greetProfile = await request('POST', `/api/jobs/${jobId}/greeting`, { useProfile: true });
    assert.equal(greetProfile.status, 200);
    assert.equal(stub.calls.length, 3);
    assert.match(greetProfile.data.greeting.text, /默认经历库候选人/);
    assert.match(greetProfile.data.greeting.text, /经历库示例公司/);
    assert.match(greetProfile.data.greeting.text, /经历库技能/);

    // 缺失简历：404，且不调用模型
    const missingResume = await request('POST', `/api/jobs/${jobId}/greeting`, { resumeId: 'res_missing' });
    assert.equal(missingResume.status, 404);
    assert.equal(missingResume.data.error.code, 'RESUME_NOT_FOUND');
    assert.equal(stub.calls.length, 3, '404 不得调用模型');

    // 5) 手动编辑保存话术：不调用模型，保留 tips，同步回岗位
    const savedEdit = await request('PUT', `/api/jobs/${jobId}/greeting`, { text: `${greetB.data.greeting.text}（手动修订）` });
    assert.equal(savedEdit.status, 200);
    assert.equal(stub.calls.length, 3, 'PUT 保存编辑不能调用模型');
    assert.equal(savedEdit.data.greeting.text, `${greetB.data.greeting.text}（手动修订）`);
    assert.ok(Array.isArray(savedEdit.data.greeting.tips) && savedEdit.data.greeting.tips.length > 0);
    assert.equal(savedEdit.data.job.status, 'greeted', '手动编辑保存话术不改状态');
    const savedEmpty = await request('PUT', `/api/jobs/${jobId}/greeting`, { text: '   ' });
    assert.equal(savedEmpty.status, 400);
    assert.equal(savedEmpty.data.error.code, 'GREETING_REQUIRED');
    assert.equal(stub.calls.length, 3);

    // 6) 按要求改写：基于当前稿，一次请求，同步回岗位
    const revised = await request('POST', `/api/jobs/${jobId}/greeting/revise`, {
      text: greetB.data.greeting.text,
      instruction: '请更简短正式一些',
      resumeId: tailoredId
    });
    assert.equal(revised.status, 200);
    assert.equal(stub.calls.length, 4, '一次改写只调一次模型');
    assert.notEqual(revised.data.greeting.text, greetB.data.greeting.text);
    assert.match(revised.data.greeting.text, /【改写】/);
    assert.match(revised.data.greeting.text, /请更简短正式一些/);
    assert.match(revised.data.greeting.text, /默认经历库候选人/);
    assert.equal(revised.data.job.greeting.text, revised.data.greeting.text);
    const noInstruction = await request('POST', `/api/jobs/${jobId}/greeting/revise`, { text: '旧稿', instruction: '   ' });
    assert.equal(noInstruction.status, 400);
    assert.equal(noInstruction.data.error.code, 'INSTRUCTION_REQUIRED');
    assert.equal(stub.calls.length, 4);

    // 7) 显式解析仍保留（工作台正常功能），会调用模型一次
    const parse = await request('POST', '/api/jobs/parse', { text: SAMPLE_JD });
    assert.equal(parse.status, 200);
    assert.equal(parse.data.fields.title, '显式解析岗位');
    assert.equal(stub.calls.length, 5, '只有显式 /api/jobs/parse 才会调用 job.parse');
  } finally {
    await close();
  }
});

test('插件后端接口：求职进度用户主动同步、阶段/面试镜像与回读，全程零模型调用', async () => {
  const { request, close, stub } = await startApp();
  try {
    const job = await request('POST', '/api/jobs', {
      jdText: SAMPLE_JD,
      title: 'AI 产品经理',
      company: '澄光智能科技有限公司',
      source: 'extension'
    });
    assert.equal(job.status, 200);
    const jobId = job.data.job.id;
    const resume = await request('POST', '/api/resumes', RESUME_A);
    assert.equal(resume.status, 200);
    const resumeId = resume.data.resume.id;

    // 仅创建岗位不自动创建投递
    let state = await request('GET', '/api/state');
    assert.equal(state.status, 200);
    assert.equal(state.data.applications.length, 0, '读取/保存岗位不得自动创建投递');
    assert.equal(stub.calls.length, 0);

    // 1) 对方索要简历 -> 创建投递并同步到 contacted
    const p1 = await request('POST', '/api/applications/progress', {
      jobId,
      resumeId,
      progress: { resumeRequested: true, resumeSent: false, resumeReceived: false, interviewInvited: false, interviewAt: '' }
    });
    assert.equal(p1.status, 200);
    const app1 = p1.data.application;
    assert.equal(app1.jobId, jobId);
    assert.equal(app1.stage, 'contacted');
    assert.equal(app1.progress.resumeRequested, true);
    assert.ok(app1.progress.resumeRequestedAt);
    assert.equal(stub.calls.length, 0, '进度同步不能调用模型');

    // 1b) 仅勾选「对方确认收到」不得替用户自动标记已发简历或推进阶段
    const pReceiveOnly = await request('POST', '/api/applications/progress', {
      jobId,
      resumeId,
      progress: { resumeRequested: true, resumeSent: false, resumeReceived: true, interviewInvited: false, interviewAt: '' }
    });
    assert.equal(pReceiveOnly.status, 200);
    const appReceiveOnly = pReceiveOnly.data.application;
    assert.equal(appReceiveOnly.stage, 'contacted', '单独勾选确认收到不能自动推进到已发简历阶段');
    assert.equal(appReceiveOnly.progress.resumeReceived, true);
    assert.equal(appReceiveOnly.progress.resumeSent, false);
    assert.equal(appReceiveOnly.resumeSnapshot, null, '未勾选已发简历不应锁定发送快照');
    assert.equal(stub.calls.length, 0);

    // 2) 已发简历 -> 阶段 resume_sent 并锁定当前所选简历快照
    const p2 = await request('POST', '/api/applications/progress', {
      jobId,
      resumeId,
      progress: { resumeRequested: true, resumeSent: true, resumeReceived: false, interviewInvited: false, interviewAt: '' }
    });
    assert.equal(p2.status, 200);
    const app2 = p2.data.application;
    assert.equal(app2.stage, 'resume_sent');
    assert.equal(app2.resumeId, resumeId);
    assert.equal(app2.resumeSnapshot.resumeId, resumeId);
    assert.equal(app2.resumeSnapshot.content.basic.name, '林小满');
    assert.equal(app2.progress.resumeSent, true);
    assert.equal(stub.calls.length, 0);

    // 3) 对方确认收到
    const p3 = await request('POST', '/api/applications/progress', {
      jobId,
      resumeId,
      progress: { resumeRequested: true, resumeSent: true, resumeReceived: true, interviewInvited: false, interviewAt: '' }
    });
    assert.equal(p3.status, 200);
    assert.equal(p3.data.application.progress.resumeReceived, true);
    assert.ok(p3.data.application.events.some((evt) => evt.type === 'note' && /确认收到/.test(evt.note)));
    assert.equal(stub.calls.length, 0);

    // 4) 收到面试邀请 + 时间 -> interviewing + 插件面试记录
    const p4 = await request('POST', '/api/applications/progress', {
      jobId,
      resumeId,
      progress: { resumeRequested: true, resumeSent: true, resumeReceived: true, interviewInvited: true, interviewAt: '2026-12-30T10:00' }
    });
    assert.equal(p4.status, 200);
    const app4 = p4.data.application;
    assert.equal(app4.stage, 'interviewing');
    assert.equal(app4.progress.interviewInvited, true);
    assert.equal(app4.progress.interviewAt, '2026-12-30T10:00');
    const pluginInterviews = app4.interviews.filter((it) => it.source === 'extension');
    assert.equal(pluginInterviews.length, 1);
    assert.equal(pluginInterviews[0].round, '面试邀请');
    assert.equal(pluginInterviews[0].at, '2026-12-30T10:00');
    assert.equal(stub.calls.length, 0);

    // 重复同步不重复追加面试，仅更新时间
    const p5 = await request('POST', '/api/applications/progress', {
      jobId,
      progress: { interviewInvited: true, interviewAt: '2026-12-31T09:30' }
    });
    assert.equal(p5.status, 200);
    const pluginAfter = p5.data.application.interviews.filter((it) => it.source === 'extension');
    assert.equal(pluginAfter.length, 1);
    assert.equal(pluginAfter[0].at, '2026-12-31T09:30');
    assert.equal(stub.calls.length, 0);

    // 回读 /api/state 可见进度字段
    state = await request('GET', '/api/state');
    assert.equal(state.data.applications.length, 1);
    const readback = state.data.applications[0];
    assert.equal(readback.progress.resumeRequested, true);
    assert.equal(readback.progress.resumeSent, true);
    assert.equal(readback.progress.resumeReceived, true);
    assert.equal(readback.progress.interviewInvited, true);
    assert.equal(readback.progress.interviewAt, '2026-12-31T09:30');
    assert.equal(readback.resumeSnapshot.resumeId, resumeId);

    // 取消面试邀请 -> 进度回读为 false，插件面试记录移除，不自动删除岗位/投递
    const p6 = await request('POST', '/api/applications/progress', {
      jobId,
      progress: { interviewInvited: false, interviewAt: '' }
    });
    assert.equal(p6.status, 200);
    assert.equal(p6.data.application.progress.interviewInvited, false);
    assert.equal(p6.data.application.interviews.filter((it) => it.source === 'extension').length, 0);
    assert.equal(stub.calls.length, 0);

    // 校验与错误码
    const bad = await request('POST', '/api/applications/progress', {
      jobId,
      progress: { resumeSent: 'yes' }
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.error.code, 'VALIDATION_ERROR');
    const badTime = await request('POST', '/api/applications/progress', {
      jobId,
      progress: { interviewAt: 'not-a-date' }
    });
    assert.equal(badTime.status, 400);
    assert.equal(badTime.data.error.code, 'INVALID_TIME');
    const missingJob = await request('POST', '/api/applications/progress', {
      jobId: 'job_missing',
      progress: { resumeRequested: true }
    });
    assert.equal(missingJob.status, 404);
    assert.equal(missingJob.data.error.code, 'JOB_NOT_FOUND');
    const missingResume = await request('POST', '/api/applications/progress', {
      jobId,
      resumeId: 'res_missing',
      progress: { resumeRequested: true }
    });
    assert.equal(missingResume.status, 404);
    assert.equal(missingResume.data.error.code, 'RESUME_NOT_FOUND');
    assert.equal(stub.calls.length, 0);
  } finally {
    await close();
  }
});


test('插件后端接口：模拟模式生成与按要求改写无需真实模型，改写基于当前稿且可回读', async () => {
  const { request, close, stub } = await startApp({ mock: true });
  try {
    const health = await request('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ai.mode, 'mock');
    const created = await request('POST', '/api/jobs', { jdText: SAMPLE_JD, title: 'AI 产品经理', company: '澄光智能科技有限公司', source: 'extension' });
    assert.equal(created.status, 200);
    const jobId = created.data.job.id;
    const resume = await request('POST', '/api/resumes', RESUME_A);
    assert.equal(resume.status, 200);
    const greeting = await request('POST', `/api/jobs/${jobId}/greeting`, { resumeId: resume.data.resume.id });
    assert.equal(greeting.status, 200);
    assert.match(greeting.data.greeting.text, /林小满/);
    assert.match(greeting.data.greeting.text, /晨星示例科技/);
    assert.equal(greeting.data.job.status, 'greeted');
    const current = greeting.data.greeting.text;
    const revised = await request('POST', `/api/jobs/${jobId}/greeting/revise`, {
      text: current,
      instruction: '请更简短一些',
      resumeId: resume.data.resume.id
    });
    assert.equal(revised.status, 200);
    assert.ok(revised.data.greeting.text.length > 0);
    assert.notEqual(revised.data.greeting.text, current);
    assert.ok(revised.data.greeting.text.length <= current.length + 4, '模拟改写应按简短要求缩短或保持紧凑');
    assert.equal(revised.data.job.greeting.text, revised.data.greeting.text);
    assert.equal(stub.calls.length, 0, '模拟模式不调用外部模型');
    const state = await request('GET', '/api/state');
    assert.equal(state.data.jobs.find((j) => j.id === jobId).greeting.text, revised.data.greeting.text);
  } finally {
    await close();
  }
});

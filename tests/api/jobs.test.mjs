import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';
import { createMockBackend } from '../../web/lib/mock-backend.js';

const SAMPLE_JD = [
  '岗位：前端开发工程师',
  '公司：星河科技有限公司',
  '工作地点：杭州',
  '薪资：20k-35k',
  '',
  '岗位职责：',
  '1. 负责 React 前端页面开发与维护',
  '2. 参与组件库建设与性能优化',
  '',
  '任职要求：',
  '1. 熟悉 JavaScript、TypeScript 与 React',
  '2. 了解 Node.js、SQL 优先'
].join('\n');

const PROFILE = {
  basic: {
    name: '小林',
    title: '前端开发工程师',
    email: 'lin@example.com',
    phone: '13800000000',
    location: '杭州',
    summary: '专注前端开发，熟悉 React 技术栈。'
  },
  skills: ['React', 'JavaScript', 'Node.js'],
  items: [
    {
      id: 'item_1',
      type: 'experience',
      title: '前端开发实习生',
      org: '星河示例公司',
      role: '前端开发实习生',
      start: '2025-01',
      end: '2025-06',
      bullets: ['使用 React 开发后台管理页面', '优化列表渲染性能'],
      tags: ['React', 'JavaScript']
    }
  ]
};

async function startApp(prefix = 'jobflow-jobs-') {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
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
    return { status: res.status, data };
  }
  async function close() {
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
  return { app, request, close };
}

// 同一组契约分别走临时目录中的 HTTP 服务与独立内存存储的演示后端。
async function jobApi(t, backend) {
  if (backend === 'mock') {
    const saved = new Map();
    const storage = { getItem: (key) => saved.get(key), setItem: (key, value) => saved.set(key, value) };
    const fetchDemoData = () => ({ jobs: [], resumes: [], profile: PROFILE });
    // 每个请求从存储重新加载，确保写入能跨刷新保留。
    return (...args) => createMockBackend({ storage, fetchDemoData }).api(...args);
  }
  const { request, close } = await startApp();
  t.after(close);
  return async (...args) => {
    const { status, data } = await request(...args);
    if (status !== 200) throw Object.assign(new Error(data.error.message), { status, code: data.error.code });
    return data;
  };
}

for (const backend of ['http', 'mock']) {
  const invalid = { status: 400, code: 'VALIDATION_ERROR' };
  const jobInput = { jdText: SAMPLE_JD, title: '前端开发工程师', company: '星河科技' };

  test(`${backend}：仅为本岗位有效定制简历启用默认，重新生成时跟随，改绑或删除时关闭`, async (t) => {
    const api = await jobApi(t, backend);
    await assert.rejects(api('POST', '/api/jobs', { ...jobInput, useTailoredResume: true }), invalid);
    const { job } = await api('POST', '/api/jobs', jobInput);
    const path = `/api/jobs/${job.id}`;
    const readJob = async () => (await api('GET', '/api/state')).jobs[0];
    assert.equal(job.useTailoredResume, false);
    for (const value of [true, 'false', 1, null]) {
      await assert.rejects(api('PUT', path, { title: '不应写入', useTailoredResume: value }), invalid);
    }
    assert.equal((await readJob()).title, job.title);
    const { resume: first } = await api('POST', path + '/tailor', {});
    assert.equal(first.jobId, job.id);
    assert.doesNotMatch(first.content.basic.summary, /岗位核心要求/);
    assert.equal((await readJob()).useTailoredResume, false);
    await api('PUT', path, { useTailoredResume: true });
    assert.equal((await api('GET', '/api/data/export')).jobs[0].useTailoredResume, true);
    await api('PUT', path, { useTailoredResume: false });
    assert.equal((await readJob()).useTailoredResume, false);
    assert.equal((await readJob()).tailoredResumeId, first.id);
    await api('PUT', path, { useTailoredResume: true });
    const { resume } = await api('POST', path + '/tailor', { mode: ' aggressive ' });
    assert.match(resume.content.basic.summary, /岗位核心要求/);
    assert.notEqual(resume.id, first.id);
    assert.equal((await readJob()).tailoredResumeId, resume.id);
    assert.equal((await readJob()).useTailoredResume, true);
    const resumePath = `/api/resumes/${resume.id}`;
    await assert.rejects(api('PUT', resumePath, { jobId: 1 }), invalid);
    const moved = await api('PUT', resumePath, { jobId: ' other ' });
    assert.equal(moved.resume.jobId, 'other');
    assert.equal((await readJob()).useTailoredResume, false);
    await assert.rejects(api('PUT', path, { useTailoredResume: true }), invalid);
    await api('PUT', resumePath, { jobId: job.id });
    assert.equal((await readJob()).useTailoredResume, false);
    await api('PUT', path, { useTailoredResume: true });
    await api('DELETE', resumePath);
    assert.equal((await readJob()).useTailoredResume, false);
    await assert.rejects(api('PUT', path, { useTailoredResume: true }), invalid);
    assert.equal((await api('PUT', path, { useTailoredResume: false })).job.useTailoredResume, false);
  });

  test(`${backend}：手改 parsed 支持部分覆盖和清空，本地优化只在保存简历时关联岗位`, async (t) => {
    const api = await jobApi(t, backend);
    const { job } = await api('POST', '/api/jobs', jobInput);
    const path = `/api/jobs/${job.id}`;
    const { job: updated } = await api('PUT', path, {
      parsed: { skills: [' React ', 'REACT', { name: 'SQL' }], requirements: [] }
    });
    assert.deepEqual(updated.parsed, { ...job.parsed, skills: ['React', 'SQL'], requirements: [] });
    const params = { profile: PROFILE, jobId: job.id };
    const optimize = (body) => api('POST', '/api/resumes/optimize', { ...params, ...body });
    await assert.rejects(optimize({ local: 'true' }), invalid);
    await assert.rejects(optimize({ jobId: 123 }), invalid);
    const preview = await optimize({ local: true });
    assert.equal(preview.local, true);
    assert.equal(preview.source, 'local');
    const normal = await optimize({});
    assert.equal(normal.local, false);
    assert.equal(normal.source, 'mock');
    assert.equal((await api('GET', '/api/resumes')).resumes.length, 0);
    const { resume } = await api('POST', '/api/resumes', { ...preview, kind: 'optimized', jobId: job.id });
    assert.equal(resume.jobId, job.id);
    assert.equal((await api('GET', '/api/jobs')).jobs[0].tailoredResumeId, null);
    await assert.rejects(api('PUT', path, { tailoredResumeId: resume.id, useTailoredResume: true }), invalid);
    const { resume: tailored } = await api('POST', path + '/tailor', { resumeId: resume.id, mode: 'standard' });
    await api('PUT', path, { useTailoredResume: true });
    await api('PUT', path, { priority: 'high', tailoredResumeId: resume.id });
    const edited = await api('PUT', '/api/resumes/' + resume.id, { jobId: null });
    assert.equal(edited.resume.jobId, null);
    await api('PUT', '/api/resumes/' + resume.id, { jobId: job.id });
    const current = (await api('GET', '/api/jobs')).jobs[0];
    assert.equal(current.tailoredResumeId, tailored.id);
    assert.equal(current.useTailoredResume, true);
    assert.deepEqual(current.parsed, updated.parsed);
  });

  test(`${backend}：旧数据与无效关联默认关闭，导入拒绝非布尔开关`, async (t) => {
    const api = await jobApi(t, backend);
    const data = {
      profile: PROFILE, applications: [], interviews: [], reviews: [],
      resumes: [{ id: 'r', jobId: 'a', kind: 'tailored', content: PROFILE }],
      jobs: [
        { id: 'a', tailoredResumeId: 'r' },
        { id: 'b', tailoredResumeId: 'r', useTailoredResume: true },
        { id: 'c', tailoredResumeId: 'missing', useTailoredResume: true }
      ]
    };
    await api('POST', '/api/data/import', { data });
    assert.deepEqual((await api('GET', '/api/jobs')).jobs.map((j) => j.useTailoredResume), [false, false, false]);
    data.jobs[0].useTailoredResume = 'true';
    await assert.rejects(api('POST', '/api/data/import', { data }), invalid);
    data.jobs[0].useTailoredResume = true;
    await api('POST', '/api/data/import', { data });
    assert.deepEqual((await api('GET', '/api/state')).jobs.map((j) => j.useTailoredResume), [true, false, false]);
    const legacy = (await api('GET', '/api/jobs')).jobs;
    assert.ok(legacy.every((j) => !j.status || j.status === 'new'), '无 status 的旧数据应兼容为默认新岗位');
    const marked = await api('PUT', '/api/jobs/a', { status: 'greeted' });
    assert.equal(marked.job.status, 'greeted');
    assert.equal((await api('PUT', '/api/jobs/a', { status: 'new' })).job.status, 'new');
  });

  test(`${backend}：D1 四来源字段级合并，话术禁提城市/求职意向`, async (t) => {
    const api = await jobApi(t, backend);
    const profile = {
      ...PROFILE,
      basic: { ...PROFILE.basic, location: '成都', title: '视觉设计师' }
    };
    await api('PUT', '/api/profile', { profile });
    const { resume: sourceResume } = await api('POST', '/api/resumes', {
      name: '备选简历',
      kind: 'master',
      content: {
        basic: {
          name: '小陈',
          title: '视觉设计师',
          email: 'chen@example.com',
          phone: '13900000000',
          location: '上海',
          summary: '专注视觉与交互设计。'
        },
        skills: ['Vue', 'CSS'],
        items: [
          {
            id: 'item_alt',
            type: 'project',
            title: '校园二手交易平台',
            org: '示例学院',
            role: '前端负责人',
            start: '2024-09',
            end: '2024-12',
            bullets: ['使用 Vue 完成页面搭建'],
            tags: ['Vue']
          }
        ]
      }
    });
    const { job } = await api('POST', '/api/jobs', {
      jdText: SAMPLE_JD,
      title: '前端开发工程师',
      company: '星河科技'
    });
    const greetingPath = `/api/jobs/${job.id}/greeting`;
    const assertNoD3 = (text) => {
      assert.ok(!text.includes('成都'), `话术不得提及城市：${text}`);
      assert.ok(!text.includes('视觉设计师'), `话术不得提及求职意向：${text}`);
    };

    // 分支 1：无简历/无投递回退经历库
    const gFallback = await api('POST', greetingPath, {});
    assert.ok(gFallback.greeting.text.includes('小林'));
    assert.ok(gFallback.greeting.text.includes('星河示例公司'));
    assertNoD3(gFallback.greeting.text);

    // 分支 2：useProfile
    const gUseProfile = await api('POST', greetingPath, { useProfile: true });
    assert.ok(gUseProfile.greeting.text.includes('小林'));
    assert.ok(gUseProfile.greeting.text.includes('星河示例公司'));
    assertNoD3(gUseProfile.greeting.text);

    // 分支 3：resumeId —— 身份用经历库覆盖，经历用所选简历
    const gResume = await api('POST', greetingPath, { resumeId: sourceResume.id });
    assert.ok(gResume.greeting.text.includes('小林'));
    assert.ok(gResume.greeting.text.includes('示例学院'));
    assert.ok(!gResume.greeting.text.includes('小陈'));
    assert.ok(!gResume.greeting.text.includes('星河示例公司'));
    assertNoD3(gResume.greeting.text);

    // 分支 4：投递快照 —— 同样按字段级合并
    await api('POST', '/api/applications', { jobId: job.id, stage: 'resume_sent', resumeId: sourceResume.id });
    const gSnapshot = await api('POST', greetingPath, {});
    assert.ok(gSnapshot.greeting.text.includes('小林'));
    assert.ok(gSnapshot.greeting.text.includes('示例学院'));
    assert.ok(!gSnapshot.greeting.text.includes('小陈'));
    assertNoD3(gSnapshot.greeting.text);
  });

  test(`${backend}：生成标记已发送、撤销、手动编辑不改状态、重新生成幂等`, async (t) => {
    const api = await jobApi(t, backend);
    const invalidStatus = { status: 400, code: 'INVALID_STATUS' };
    await api('PUT', '/api/profile', { profile: PROFILE });
    const { job } = await api('POST', '/api/jobs', {
      jdText: SAMPLE_JD,
      title: '前端开发工程师',
      company: '星河科技'
    });
    assert.equal(job.status, 'new');
    const jobPath = `/api/jobs/${job.id}`;
    const first = await api('POST', jobPath + '/greeting', {});
    assert.equal(first.job.status, 'greeted');
    assert.ok(first.job.greeting.text.length > 10);
    assert.equal((await api('GET', '/api/state')).jobs[0].status, 'greeted');

    const edited = await api('PUT', jobPath + '/greeting', { text: first.greeting.text + '【手动】' });
    assert.equal(edited.job.status, 'greeted', '手动编辑保存话术不改状态');
    for (const bad of ['applied', '', 'GREETED', null, 1]) {
      await assert.rejects(api('PUT', jobPath, { status: bad }), invalidStatus);
    }
    const undone = await api('PUT', jobPath, { status: 'new' });
    assert.equal(undone.job.status, 'new');
    const afterUndo = (await api('GET', '/api/jobs')).jobs[0];
    assert.equal(afterUndo.status, 'new');
    assert.equal(afterUndo.greeting.text, edited.greeting.text, '撤销状态不改话术内容');

    const editedAfterUndo = await api('PUT', jobPath + '/greeting', { text: '手动再改一次' });
    assert.equal(editedAfterUndo.job.status, 'new', '手动编辑不会重新标记已发送');
    const regenerated = await api('POST', jobPath + '/greeting', {});
    assert.equal(regenerated.job.status, 'greeted', '重新生成再次标记');
    const again = await api('POST', jobPath + '/greeting', {});
    assert.equal(again.job.status, 'greeted', '重新生成标记幂等');
  });
}

test('岗位：解析、创建（自动补全与手动字段）、更新、删除与错误码', async () => {
  const { request, close } = await startApp();
  try {
    const putProfile = await request('PUT', '/api/profile', { profile: PROFILE });
    assert.equal(putProfile.status, 200);

    // 解析接口
    const parsed = await request('POST', '/api/jobs/parse', { text: SAMPLE_JD });
    assert.equal(parsed.status, 200);
    assert.equal(parsed.data.fields.title, '前端开发工程师');
    assert.equal(parsed.data.fields.company, '星河科技有限公司');
    assert.ok(parsed.data.fields.skills.includes('React'));
    assert.ok(parsed.data.fields.keywords.length > 0);
    assert.ok(parsed.data.fields.responsibilities.length > 0);
    assert.ok(parsed.data.fields.requirements.length > 0);

    const parseMissing = await request('POST', '/api/jobs/parse', {});
    assert.equal(parseMissing.status, 400);
    assert.ok(parseMissing.data.error.code);
    const parseBlank = await request('POST', '/api/jobs/parse', { text: '   ' });
    assert.equal(parseBlank.status, 400);

    // 缺 title/company 自动解析补全
    const created = await request('POST', '/api/jobs', { jdText: SAMPLE_JD });
    assert.equal(created.status, 200);
    const job = created.data.job;
    assert.match(job.id, /^job_/);
    assert.equal(job.title, '前端开发工程师');
    assert.equal(job.company, '星河科技有限公司');
    assert.equal(job.location, '杭州');
    assert.match(job.salary, /20k-35k/i);
    assert.equal(job.priority, 'medium');
    assert.equal(job.source, 'paste');
    assert.equal(job.analysis, null);
    assert.equal(job.tailoredResumeId, null);
    assert.ok(job.greeting && typeof job.greeting.text === 'string' && Array.isArray(job.greeting.tips));
    for (const key of ['keywords', 'responsibilities', 'requirements', 'skills']) {
      assert.ok(Array.isArray(job.parsed[key]), `parsed.${key} 应为数组`);
    }
    assert.ok(job.parsed.skills.includes('React'));
    assert.ok(!Number.isNaN(Date.parse(job.createdAt)));
    assert.equal(job.createdAt, job.updatedAt);

    // 显式字段优先
    const explicit = await request('POST', '/api/jobs', {
      jdText: SAMPLE_JD,
      title: '高级前端工程师',
      company: '自定义示例公司',
      location: '上海',
      salary: '30k-40k',
      url: 'https://example.com/jobs/1',
      source: 'manual'
    });
    assert.equal(explicit.status, 200);
    const job2 = explicit.data.job;
    assert.equal(job2.title, '高级前端工程师');
    assert.equal(job2.company, '自定义示例公司');
    assert.equal(job2.location, '上海');
    assert.equal(job2.salary, '30k-40k');
    assert.equal(job2.url, 'https://example.com/jobs/1');
    assert.equal(job2.source, 'manual');
    assert.ok(job2.parsed.skills.includes('React'), '手动字段创建时仍应补全 parsed');

    // 列表
    const list = await request('GET', '/api/jobs');
    assert.equal(list.status, 200);
    assert.equal(list.data.jobs.length, 2);
    assert.ok(list.data.jobs.some((item) => item.id === job.id));
    assert.ok(list.data.jobs.some((item) => item.id === job2.id));

    // 校验错误
    const noJd = await request('POST', '/api/jobs', { title: '前端工程师', company: '示例公司' });
    assert.equal(noJd.status, 400);
    assert.ok(noJd.data.error.code);
    assert.ok(noJd.data.error.message.length > 0);

    // 更新
    const updated = await request('PUT', `/api/jobs/${job.id}`, {
      title: '前端开发工程师（高级）',
      location: '深圳',
      salary: '25k-40k',
      url: 'https://example.com/jobs/updated',
      priority: 'high',
      notes: '内推岗位'
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.job.title, '前端开发工程师（高级）');
    assert.equal(updated.data.job.location, '深圳');
    assert.equal(updated.data.job.salary, '25k-40k');
    assert.equal(updated.data.job.url, 'https://example.com/jobs/updated');
    assert.equal(updated.data.job.priority, 'high');
    assert.equal(updated.data.job.notes, '内推岗位');
    assert.equal(updated.data.job.company, '星河科技有限公司');
    assert.ok(Date.parse(updated.data.job.updatedAt) >= Date.parse(job.updatedAt));

    const badPriority = await request('PUT', `/api/jobs/${job.id}`, { priority: 'urgent' });
    assert.equal(badPriority.status, 400);
    assert.equal(badPriority.data.error.code, 'INVALID_PRIORITY');

    const updateMissing = await request('PUT', '/api/jobs/job_not_exists', { title: 'x' });
    assert.equal(updateMissing.status, 404);
    assert.equal(updateMissing.data.error.code, 'JOB_NOT_FOUND');

    // 删除
    const deleted = await request('DELETE', `/api/jobs/${job.id}`);
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.data, { ok: true });
    const afterDelete = await request('GET', '/api/jobs');
    assert.equal(afterDelete.data.jobs.length, 1);
    assert.ok(!afterDelete.data.jobs.some((item) => item.id === job.id));
    const deleteAgain = await request('DELETE', `/api/jobs/${job.id}`);
    assert.equal(deleteAgain.status, 404);
    assert.equal(deleteAgain.data.error.code, 'JOB_NOT_FOUND');
  } finally {
    await close();
  }
});

test('岗位：AI 分析、定制简历、打招呼话术与简历来源', async () => {
  const { request, close } = await startApp();
  try {
    assert.equal((await request('PUT', '/api/profile', { profile: PROFILE })).status, 200);

    const mainResume = await request('POST', '/api/resumes', {
      name: '主简历',
      kind: 'master',
      content: PROFILE
    });
    assert.equal(mainResume.status, 200);
    const resumeId = mainResume.data.resume.id;

    const altContent = {
      basic: {
        name: '小陈',
        title: '视觉设计师',
        email: 'chen@example.com',
        phone: '13900000000',
        location: '上海',
        summary: '专注视觉与交互设计。'
      },
      skills: ['Vue', 'CSS'],
      items: [
        {
          id: 'item_alt',
          type: 'project',
          title: '校园二手交易平台',
          org: '示例学院',
          role: '前端负责人',
          start: '2024-09',
          end: '2024-12',
          bullets: ['使用 Vue 完成页面搭建'],
          tags: ['Vue']
        }
      ]
    };
    const altResume = await request('POST', '/api/resumes', {
      name: '备选简历',
      kind: 'master',
      content: altContent
    });
    assert.equal(altResume.status, 200);
    const altResumeId = altResume.data.resume.id;

    const created = await request('POST', '/api/jobs', {
      jdText: SAMPLE_JD,
      title: '前端开发工程师',
      company: '星河科技有限公司'
    });
    assert.equal(created.status, 200);
    const jobId = created.data.job.id;

    // analyze：默认使用经历库 profile
    const analyzed = await request('POST', `/api/jobs/${jobId}/analyze`, {});
    assert.equal(analyzed.status, 200);
    const analysis = analyzed.data.analysis;
    assert.ok(analysis.score >= 60 && analysis.score <= 90);
    assert.ok(analysis.matched.includes('React'));
    assert.ok(analysis.matched.includes('JavaScript'));
    assert.ok(analysis.gaps.includes('TypeScript'));
    assert.ok(Array.isArray(analysis.suggestions) && analysis.suggestions.length >= 2);
    assert.ok(analysis.summary.includes('星河科技有限公司'));
    assert.ok(!Number.isNaN(Date.parse(analysis.updatedAt)));

    const jobsAfterAnalyze = await request('GET', '/api/jobs');
    const jobAfterAnalyze = jobsAfterAnalyze.data.jobs.find((item) => item.id === jobId);
    assert.deepEqual(jobAfterAnalyze.analysis, analysis);

    // analyze：指定 resumeId 时用该简历内容
    const analyzedAlt = await request('POST', `/api/jobs/${jobId}/analyze`, { resumeId: altResumeId });
    assert.equal(analyzedAlt.status, 200);
    assert.equal(analyzedAlt.data.analysis.score, 60);
    assert.ok(analyzedAlt.data.analysis.gaps.includes('React'));
    assert.ok(analyzedAlt.data.analysis.gaps.includes('JavaScript'));
    assert.ok(analyzedAlt.data.analysis.matched.length < analysis.matched.length);

    const analyzeMissingResume = await request('POST', `/api/jobs/${jobId}/analyze`, { resumeId: 'res_missing' });
    assert.equal(analyzeMissingResume.status, 404);
    assert.equal(analyzeMissingResume.data.error.code, 'RESUME_NOT_FOUND');
    const analyzeMissingJob = await request('POST', '/api/jobs/job_missing/analyze', {});
    assert.equal(analyzeMissingJob.status, 404);
    assert.equal(analyzeMissingJob.data.error.code, 'JOB_NOT_FOUND');

    // tailor：默认基于经历库 profile
    const tailored = await request('POST', `/api/jobs/${jobId}/tailor`, {});
    assert.equal(tailored.status, 200);
    const resume = tailored.data.resume;
    assert.match(resume.id, /^res_/);
    assert.equal(resume.kind, 'tailored');
    assert.equal(resume.jobId, jobId);
    assert.ok(resume.name.includes('定制简历'));
    assert.ok(Array.isArray(resume.changes) && resume.changes.length > 0);
    for (const change of resume.changes) {
      for (const key of ['section', 'before', 'after', 'reason']) {
        assert.equal(typeof change[key], 'string');
      }
    }
    assert.equal(resume.content.basic.name, '小林');
    assert.ok(Array.isArray(resume.content.skills) && resume.content.skills.length > 0);
    // 不新增不存在的技能，且岗位相关技能前置（React 在首位）
    assert.ok(resume.content.skills.every((skill) => PROFILE.skills.includes(skill)));
    assert.equal(resume.content.skills[0], 'React');
    assert.equal(resume.content.items.length, PROFILE.items.length);

    const jobsAfterTailor = await request('GET', '/api/jobs');
    const jobAfterTailor = jobsAfterTailor.data.jobs.find((item) => item.id === jobId);
    assert.equal(jobAfterTailor.tailoredResumeId, resume.id);
    const resumesAfterTailor = await request('GET', '/api/resumes');
    assert.ok(resumesAfterTailor.data.resumes.some((item) => item.id === resume.id));

    // tailor：指定 resumeId 作为 base
    const tailoredAlt = await request('POST', `/api/jobs/${jobId}/tailor`, { resumeId: altResumeId, mode: 'conservative' });
    assert.equal(tailoredAlt.status, 200);
    assert.equal(tailoredAlt.data.resume.content.basic.name, '小陈');
    assert.deepEqual([...tailoredAlt.data.resume.content.skills].sort(), ['CSS', 'Vue']);
    assert.equal(tailoredAlt.data.resume.content.items.length, altContent.items.length);
    const jobsAfterTailorAlt = await request('GET', '/api/jobs');
    assert.equal(
      jobsAfterTailorAlt.data.jobs.find((item) => item.id === jobId).tailoredResumeId,
      tailoredAlt.data.resume.id
    );

    const tailorMissingResume = await request('POST', `/api/jobs/${jobId}/tailor`, { resumeId: 'res_missing' });
    assert.equal(tailorMissingResume.status, 404);
    assert.equal(tailorMissingResume.data.error.code, 'RESUME_NOT_FOUND');
    const tailorMissingJob = await request('POST', '/api/jobs/job_missing/tailor', {});
    assert.equal(tailorMissingJob.status, 404);
    assert.equal(tailorMissingJob.data.error.code, 'JOB_NOT_FOUND');

    // greeting：默认使用经历库 profile
    const greetingRes = await request('POST', `/api/jobs/${jobId}/greeting`, {});
    assert.equal(greetingRes.status, 200);
    const { greeting, job: jobWithGreeting } = greetingRes.data;
    assert.equal(typeof greeting.text, 'string');
    assert.ok(greeting.text.includes('小林'));
    assert.ok(greeting.text.includes('星河科技有限公司'));
    assert.ok(greeting.text.includes('前端开发工程师'));
    assert.ok(Array.isArray(greeting.tips) && greeting.tips.length >= 3);
    assert.ok(!Number.isNaN(Date.parse(greeting.updatedAt)));
    assert.deepEqual(jobWithGreeting.greeting, greeting);
    assert.equal(jobWithGreeting.id, jobId);
    assert.equal(jobWithGreeting.status, 'greeted', '生成成功应标记为已发送打招呼语');

    const jobsAfterGreeting = await request('GET', '/api/jobs');
    assert.deepEqual(jobsAfterGreeting.data.jobs.find((item) => item.id === jobId).greeting, greeting);

    // greeting：指定 resumeId 时按 D1 合并（身份用经历库非空值，经历用所选简历非空值）
    const greetingAlt = await request('POST', `/api/jobs/${jobId}/greeting`, { resumeId: altResumeId });
    assert.equal(greetingAlt.status, 200);
    assert.ok(greetingAlt.data.greeting.text.includes('小林'));
    assert.ok(!greetingAlt.data.greeting.text.includes('小陈'));
    assert.ok(greetingAlt.data.greeting.text.includes('示例学院'));
    assert.ok(Array.isArray(greetingAlt.data.job.greeting.tips));
    assert.ok(!Number.isNaN(Date.parse(greetingAlt.data.greeting.updatedAt)));

    const greetingMissingResume = await request('POST', `/api/jobs/${jobId}/greeting`, { resumeId: 'res_missing' });
    assert.equal(greetingMissingResume.status, 404);
    assert.equal(greetingMissingResume.data.error.code, 'RESUME_NOT_FOUND');
    const greetingMissingJob = await request('POST', '/api/jobs/job_missing/greeting', {});
    assert.equal(greetingMissingJob.status, 404);
    assert.equal(greetingMissingJob.data.error.code, 'JOB_NOT_FOUND');

    assert.equal(typeof resumeId, 'string');
  } finally {
    await close();
  }
});

test('岗位：解析结果编辑后可随创建请求保存（parsed 覆盖）', async () => {
  const { request, close } = await startApp();
  try {
    const created = await request('POST', '/api/jobs', {
      jdText: SAMPLE_JD,
      title: '前端开发工程师',
      company: '星河科技有限公司',
      parsed: {
        keywords: ['自定义关键词', 'React'],
        skills: ['React', 'TypeScript'],
        responsibilities: ['编辑后的岗位职责'],
        requirements: ['编辑后的任职要求']
      }
    });
    assert.equal(created.status, 200);
    const job = created.data.job;
    assert.deepEqual(job.parsed.keywords, ['自定义关键词', 'React']);
    assert.deepEqual(job.parsed.skills, ['React', 'TypeScript']);
    assert.deepEqual(job.parsed.responsibilities, ['编辑后的岗位职责']);
    assert.deepEqual(job.parsed.requirements, ['编辑后的任职要求']);
    assert.equal(job.title, '前端开发工程师');
    assert.equal(job.company, '星河科技有限公司');
  } finally {
    await close();
  }
});

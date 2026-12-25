// 两种后端共用相同的交互与断言。浏览器模拟模式直接加载 web/，不依赖 docs/ 构建产物。
import assert from 'node:assert/strict';
import { attachErrorCollectors, assertNoNewErrors, createScenario, waitForText } from './lib.mjs';

export async function runJobResumeScenario({ browser, reporter, startLocalServer, mode, resumeText, jd, transcript }) {
  const mock = mode === 'mock';
  const title = '岗位与简历 · ' + (mock ? '浏览器模拟' : '本地服务');
  const scenario = createScenario({ reporter, title });
  const errors = [];
  let server, context, page, job, other, master, tailored, optimized, sent, interview;
  const ui = (id) => page.getByTestId(id);
  const item = (resume) => page.locator('[data-testid="resume-item"][data-id="' + resume.id + '"]');
  const group = (resume) => ui('resume-list').locator('[role="group"][id]').filter({ has: item(resume) });
  const chip = (id) => page.locator('[data-testid="resume-job-group"][data-job-id="' + id + '"]');
  const api = (method, path, body) => page.evaluate(
    ([m, p, b]) => window.__jobflow.store.api(m, p, b), [method, path, body],
  );
  const read = () => api('GET', '/data/export');
  const currentJob = async () => (await read()).jobs.find((j) => j.id === job.id);
  const open = async (view) => {
    await ui('nav-' + view).click();
    await ui(view + '-view').waitFor();
  };
  const selectJob = async (id) => {
    await page.locator('[data-testid="job-item"][data-id="' + id + '"]').click();
    await ui('job-tailored-status').waitFor();
  };
  const toggle = async (enabled) => {
    await ui('job-use-tailored').click();
    await page.waitForFunction(({ id, enabled }) =>
      window.__jobflow.store.state.jobs.find((j) => j.id === id)?.useTailoredResume === enabled,
    { id: job.id, enabled });
    assert.equal((await currentJob()).useTailoredResume, enabled);
    assert.equal(await ui('job-use-tailored').isChecked(), enabled);
  };
  const move = async (resume, jobId) => {
    await ui('resume-job-select').selectOption(jobId);
    await ui('resume-save').click();
    await page.waitForFunction(({ id, jobId }) =>
      (window.__jobflow.store.state.resumes.find((r) => r.id === id)?.jobId || '') === jobId,
    { id: resume.id, jobId });
    assert.equal((await read()).resumes.find((r) => r.id === resume.id).jobId, jobId || null);
  };

  try {
    await scenario.step('隔离环境导入 TXT、保存经历库并新建主简历', async () => {
      server = await startLocalServer();
      assert.equal(server.health.ai.mode, 'mock');
      context = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'zh-CN' });
      if (mock) await context.addInitScript(() => { window.__JOBFLOW_DEMO__ = true; });
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== server.baseUrl || (mock && url.pathname.startsWith('/api/'))) {
          errors.push('意外请求 ' + url.href);
          return route.abort();
        }
        if (mock && url.pathname === '/demo-data.json') return route.fulfill({ json: { jobs: [] } });
        return route.continue();
      });
      page = await context.newPage();
      page.setDefaultTimeout(10000);
      scenario.setPage(page);
      attachErrorCollectors(page, errors);
      await page.goto(server.baseUrl + '/#/resume');
      await ui('resume-view').waitFor();
      assert.equal(await page.evaluate(() => window.__jobflow.store.isDemo), mock);
      assert.equal((await read()).resumes.length, 0);
      await ui('resume-upload-file').setInputFiles({
        name: '岗位分组.txt', mimeType: 'text/plain', buffer: Buffer.from(resumeText),
      });
      await waitForText(page, '[data-testid="resume-upload-status"]', /已解析/);
      await ui('profile-save').click();
      await page.waitForFunction(() => window.__jobflow.store.state.profile.basic.name === '上传测试用户');
      await ui('resume-new').click();
      await ui('resume-editor').waitFor();
      [master] = (await read()).resumes;
      assert.equal(master.kind, 'master');
      assert.equal(master.jobId, null);
      assert.equal(master.content.basic.name, '上传测试用户');
      await item(master).waitFor();
    });

    await scenario.step('解析 JD、分析匹配、生成定制版后留在岗位页，核对归属与默认关闭', async () => {
      ({ job: other } = await api('POST', '/jobs', {
        company: '示例北辰科技', title: '数据分析师', jdText: '数据分析师，负责指标看板及用户研究。',
      }));
      await open('jobs');
      await ui('job-add-text').fill(jd);
      await ui('job-add-parse').click();
      await ui('job-add-parsed').waitFor();
      await ui('job-add-save').click();
      await ui('job-item').filter({ hasText: '示例未来科技' }).waitFor();
      job = (await read()).jobs.find((j) => j.id !== other.id);
      await selectJob(job.id);
      assert.equal(job.useTailoredResume, false);
      assert.equal(await ui('job-use-tailored').isDisabled(), true);
      await ui('job-analyze').click();
      await waitForText(page, '[data-testid="job-score"]', /\d/);
      await ui('job-tailor').click();
      await ui('job-tailor-link').waitFor();
      assert.match(new URL(page.url()).hash, /^#\/jobs(?:\?|$)/);
      assert.match(await ui('job-tailored-status').innerText(), /已生成/);
      const savedJob = await currentJob();
      tailored = (await read()).resumes.find((r) => r.id === savedJob.tailoredResumeId);
      assert.equal(tailored.kind, 'tailored');
      assert.equal(tailored.jobId, job.id);
      assert.equal(savedJob.useTailoredResume, false);
      assert.equal(await ui('job-use-tailored').isChecked(), false);
      await ui('job-greeting').click();
      await ui('job-greeting-text').waitFor();
      await open('interview');
      await ui('interview-job').selectOption(job.id);
      assert.equal(await ui('interview-resume').inputValue(), '', '关闭时仍使用经历库');
    });

    await scenario.step('开启岗位默认值并刷新，AI 另存到同岗位，不覆盖定制版', async () => {
      await open('jobs');
      await selectJob(job.id);
      await toggle(true);
      await page.reload();
      await selectJob(job.id);
      assert.equal(await ui('job-use-tailored').isChecked(), true);
      await ui('job-tailor-link').click();
      await ui('resume-editor').waitFor();
      assert.equal(await ui('resume-name').inputValue(), tailored.name);
      assert.match(await chip(job.id).innerText(), /示例未来科技/);
      assert.equal(await chip(job.id).getAttribute('aria-expanded'), 'true');
      assert.equal(await group(master).count(), 0, '主简历独立显示');
      assert.equal(await group(tailored).getByTestId('resume-item').count(), 1);
      await ui('resume-back-master').click();
      assert.equal(await ui('resume-name').inputValue(), master.name);
      await ui('btn-optimize-conservative').click();
      await ui('optimize-result-card').waitFor();
      assert.equal(await ui('optimize-job-select').inputValue(), '');
      await ui('optimize-job-select').selectOption(job.id);
      await ui('optimize-save-new').click();
      await ui('optimize-result-card').waitFor({ state: 'hidden' });
      const after = await read();
      optimized = after.resumes.find((r) => r.kind === 'optimized');
      assert.equal(optimized.jobId, job.id);
      assert.notEqual(optimized.id, tailored.id);
      assert.deepEqual(after.resumes.find((r) => r.id === tailored.id), tailored);
      assert.deepEqual(after.resumes.find((r) => r.id === master.id), master);
      assert.equal((await currentJob()).tailoredResumeId, tailored.id);
      assert.equal((await currentJob()).useTailoredResume, true);
      assert.equal(await group(tailored).getByTestId('resume-item').count(), 2);
      assert.equal(await group(optimized).getAttribute('id'), await chip(job.id).getAttribute('aria-controls'));
      await chip(job.id).click();
      assert.equal(await chip(job.id).getAttribute('aria-expanded'), 'false');
      assert.ok(await item(optimized).isVisible(), '收起时显示最近更新的版本');
      assert.ok(await item(tailored).isHidden());
      assert.ok(await item(master).isVisible());
      await chip(job.id).click();
      assert.ok(await item(tailored).isVisible());
      assert.match(await item(tailored).innerText(), /投递默认/);
    });

    await scenario.step('修改优化版归属、移至无归属，刷新后仍可选择和编辑', async () => {
      await item(optimized).click();
      assert.equal(await ui('resume-job-select').inputValue(), job.id);
      await move(optimized, other.id);
      assert.equal(await group(optimized).getAttribute('id'), await chip(other.id).getAttribute('aria-controls'));
      assert.match(await chip(other.id).innerText(), /示例北辰科技/);
      assert.equal(await group(tailored).getByTestId('resume-item').count(), 1);
      await move(optimized, '');
      await page.reload();
      await item(optimized).click();
      assert.equal(await ui('resume-job-select').inputValue(), '');
      assert.match(await group(optimized).innerText(), /未归类/);
      assert.equal((await currentJob()).tailoredResumeId, tailored.id);
    });

    await scenario.step('模拟面试随岗位预选，可改用主简历，作答并生成报告', async () => {
      await open('interview');
      await ui('interview-job').selectOption(job.id);
      assert.equal(await ui('interview-resume').inputValue(), tailored.id);
      await ui('interview-job').selectOption(other.id);
      assert.equal(await ui('interview-resume').inputValue(), '');
      await ui('interview-job').selectOption(job.id);
      await ui('interview-resume').selectOption(master.id);
      await ui('interview-style').selectOption('standard');
      assert.equal(await ui('interview-resume').inputValue(), master.id);
      await ui('interview-start').click();
      await ui('interview-question').waitFor();
      await ui('interview-answer').fill('我访谈了 18 位用户，梳理需求并推动错题解析上线，录入耗时降到 20 秒。');
      await ui('interview-submit').click();
      await waitForText(page, '[data-testid="interview-log-item"]', /分/);
      await ui('interview-finish').click();
      await ui('modal-confirm').click();
      await waitForText(page, '[data-testid="interview-report"]', /综合得分/);
      [interview] = (await read()).interviews;
      assert.equal(interview.jobId, job.id);
      assert.equal(interview.resumeSnapshot.resumeId, master.id);
      assert.ok(interview.report);
    });

    await scenario.step('投递随岗位预选，改用优化版并锁定发送快照', async () => {
      await open('applications');
      await ui('app-create').click();
      await ui('app-create-job').selectOption(other.id);
      assert.equal(await ui('app-create-resume').inputValue(), '');
      await ui('app-create-job').selectOption(job.id);
      assert.equal(await ui('app-create-resume').inputValue(), tailored.id);
      await ui('app-create-resume').selectOption(optimized.id);
      await ui('app-create-confirm').click();
      await ui('app-card').waitFor();
      const [app] = (await read()).applications;
      assert.equal(app.jobId, job.id);
      assert.equal(app.resumeId, optimized.id);
      assert.equal(app.resumeSnapshot, null);
      await ui('app-stage-select').selectOption('resume_sent');
      await waitForText(page, '[data-testid="app-card"]', /发送快照/);
      [sent] = (await read()).applications;
      assert.equal(sent.resumeSnapshot.resumeId, optimized.id);
      assert.deepEqual(sent.resumeSnapshot.content, optimized.content);
    });

    await scenario.step('开关切换与编辑不改历史，已发快照优先于岗位默认值', async () => {
      await open('jobs');
      await selectJob(job.id);
      await toggle(false);
      await toggle(true);
      await open('resume');
      await item(optimized).click();
      await ui('resume-name').fill('发送后修订版');
      await page.locator('[data-action="profile-tab"][data-tab="basic"]').click();
      await ui('resume-basic-title').fill('发送后修改方向');
      await ui('resume-save').click();
      await item(optimized).filter({ hasText: '发送后修订版' }).waitFor();
      await page.reload();
      await ui('resume-view').waitFor();
      const after = await read();
      assert.equal(after.resumes.find((r) => r.id === optimized.id).content.basic.title, '发送后修改方向');
      assert.deepEqual(after.applications, [sent]);
      assert.deepEqual(after.interviews, [interview]);
      await open('interview');
      await ui('interview-job').selectOption(job.id);
      assert.ok((await ui('interview-snapshot-hint').innerText()).includes(sent.resumeSnapshot.name));
      await ui('interview-start').click();
      await ui('interview-room').waitFor();
      const next = (await read()).interviews.find((i) => i.id !== interview.id);
      assert.equal(next.resumeSnapshot.resumeId, optimized.id);
      assert.equal(next.resumeSnapshot.name, sent.resumeSnapshot.name);
      assert.deepEqual(next.resumeSnapshot.content, sent.resumeSnapshot.content);
    });

    await scenario.step('逐字稿复盘、求职分析与刷新持久化', async () => {
      await open('review');
      await ui('review-transcript').fill(transcript);
      await ui('review-analyze').click();
      await ui('review-detail').waitFor();
      await open('analytics');
      await waitForText(page, '[data-testid="analytics-funnel"]', /\d/);
      await ui('analytics-weekly').waitFor();
      await page.reload();
      await ui('analytics-view').waitFor();
      const after = await read();
      assert.equal(after.reviews.length, 1);
      assert.ok(after.reviews[0].analysis);
      assert.deepEqual(after.applications, [sent]);
      assert.deepEqual(after.interviews.find((i) => i.id === interview.id), interview);
      assertNoNewErrors(errors, 0, title);
    });

    await scenario.step('改绑定制版后原岗位失效，主简历关联岗位仍独立，历史记录不变', async () => {
      const history = await read();
      await open('resume');
      await item(master).click();
      await move(master, other.id);
      assert.equal(await group(master).count(), 0);
      assert.match(await item(master).innerText(), /示例北辰科技/);
      await item(tailored).click();
      await move(tailored, other.id);
      await page.reload();
      await ui('resume-view').waitFor();
      const after = await read();
      assert.equal((await currentJob()).useTailoredResume, false);
      assert.equal(after.jobs.find((j) => j.id === other.id).tailoredResumeId, null);
      assert.deepEqual(after.applications, history.applications);
      assert.deepEqual(after.interviews, history.interviews);
      assert.deepEqual(after.reviews, history.reviews);
      await open('jobs');
      await selectJob(job.id);
      assert.match(await ui('job-tailored-status').innerText(), /失效/);
      assert.ok(await ui('job-use-tailored').isDisabled());
      assert.ok(await ui('job-tailor-link').isHidden());
    });

    await scenario.step('导入旧备份，缺失版本、错绑岗位和已删岗位均安全回退', async () => {
      // 仅向本场景的临时后端写入故意损坏关联的虚构备份。
      const backup = await read();
      const missing = { ...other, id: 'job_missing', tailoredResumeId: 'res_missing', useTailoredResume: true };
      const wrong = { ...job, tailoredResumeId: tailored.id, useTailoredResume: true };
      const legacy = { ...other, tailoredResumeId: tailored.id };
      delete legacy.useTailoredResume;
      const orphan = { ...optimized, id: 'res_orphan', jobId: 'job_deleted', name: '旧岗位版' };
      await api('POST', '/data/import', { data: {
        ...backup, jobs: [legacy, wrong, missing], resumes: [...backup.resumes, orphan],
        applications: [], interviews: [], reviews: [],
      } });
      await page.reload();
      await ui('jobs-view').waitFor();
      const restored = await read();
      assert.deepEqual(restored.jobs.map((j) => j.useTailoredResume), [false, false, false]);
      for (const invalid of [missing, wrong]) {
        await selectJob(invalid.id);
        assert.match(await ui('job-tailored-status').innerText(), /失效/);
        assert.ok(await ui('job-use-tailored').isDisabled());
        assert.equal(await ui('job-use-tailored').isChecked(), false);
        assert.ok(await ui('job-tailor-link').isHidden());
      }
      await open('resume');
      assert.match(await group(orphan).innerText(), /岗位已删/);
      assert.notEqual(await group(orphan).getAttribute('id'), await group(optimized).getAttribute('id'));
      await item(orphan).click();
      assert.equal(await ui('resume-job-select').inputValue(), orphan.jobId);
      await move(orphan, '');
      assert.equal(await group(orphan).getAttribute('id'), await group(optimized).getAttribute('id'));
      await open('interview');
      for (const target of [legacy, wrong, missing]) {
        await ui('interview-job').selectOption(target.id);
        assert.equal(await ui('interview-resume').inputValue(), '');
      }
      await open('applications');
      await ui('app-create').click();
      for (const target of [legacy, wrong, missing]) {
        await ui('app-create-job').selectOption(target.id);
        assert.equal(await ui('app-create-resume').inputValue(), '');
      }
      assertNoNewErrors(errors, 0, title);
    });
  } finally {
    await context?.close();
    await server?.close();
  }
}

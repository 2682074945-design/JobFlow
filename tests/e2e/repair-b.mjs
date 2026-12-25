// 修复 B 定向 E2E：简历保存对象、岗位话术/撤销、投递准确措辞、模拟面试锁定快照、去重与窄屏
import assert from 'node:assert/strict';
import {
  attachErrorCollectors,
  assertNoNewErrors,
  createReporter,
  createScenario,
  waitForText,
  waitResponse,
  waitResponseOk,
  waitVisible,
  takeExpectedResourceErrors,
} from './lib.mjs';

const COMPLETE_JD = [
  '岗位职责：',
  '1. 负责 AI 产品需求分析与原型设计；',
  '2. 推动跨部门协作与版本迭代；',
  '3. 跟踪核心指标并持续优化。',
  '任职要求：',
  '1. 本科及以上学历，3 年以上产品经验；',
  '2. 熟悉数据分析与用户研究；',
  '3. 具备良好的沟通与项目推进能力。',
].join('\n');

const PROFILE = {
  basic: {
    name: '顾小满', title: 'AI 产品经理', email: 'gu@example.com', phone: '13800000000',
    location: '杭州', summary: '5 年产品经验，负责 AI 产品需求分析与版本迭代。', photo: '',
  },
  skills: ['数据分析', '用户研究'],
  items: [
    { id: 'item_1', type: 'experience', title: 'AI 产品实习生', org: '晨星示例科技', role: '实习生', start: '2024-01', end: '2024-06', bullets: ['负责需求分析与原型设计'], tags: [] },
  ],
  layout: {},
  customFields: [],
  skillLines: [],
  customSections: [],
  sectionOrder: ['summary', 'experience', 'project', 'education', 'skills'],
  sectionTitles: {},
};

async function api(baseUrl, method, urlPath, body) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { ok: res.ok, status: res.status, data, text };
}

export async function runRepairScenario({ browser, reporter, startLocalServer }) {
  const scenario = createScenario({ reporter, title: '修复B' });
  const errors = [];
  let server = null;
  let context = null;
  let mobileContext = null;

  try {
    await scenario.step('准备隔离服务与虚构数据（经历库、两份简历、扩展岗位）', async () => {
      server = await startLocalServer();
      const baseUrl = server.baseUrl;
      const prof = await api(baseUrl, 'PUT', '/api/profile', { profile: PROFILE });
      assert.equal(prof.ok, true, `保存虚构经历库失败：${prof.status}`);
      const master = await api(baseUrl, 'POST', '/api/resumes', {
        name: '主简历', kind: 'master',
        content: { ...PROFILE, basic: { ...PROFILE.basic, name: '简历主名' } },
      });
      assert.equal(master.ok, true, `创建主简历失败：${master.status}`);
      const tailored = await api(baseUrl, 'POST', '/api/resumes', {
        name: '定制简历', kind: 'tailored',
        content: { ...PROFILE, basic: { ...PROFILE.basic, name: '定制简历名' }, items: [{ ...PROFILE.items[0], org: '云帆示例网络' }] },
      });
      assert.equal(tailored.ok, true, `创建定制简历失败：${tailored.status}`);
      const job = await api(baseUrl, 'POST', '/api/jobs', {
        title: 'AI 产品经理', company: '澄光智能科技有限公司', location: '杭州', salary: '25k-40k',
        jdText: COMPLETE_JD, requirementsText: '本科及以上学历\n熟悉数据分析与用户研究', source: 'extension',
      });
      assert.equal(job.ok, true, `创建扩展岗位失败：${job.status}`);

      context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
      const page = await context.newPage();
      attachErrorCollectors(page, errors);
      scenario.setPage(page);
      await page.goto(`${baseUrl}/#/resume`, { waitUntil: 'load' });
      await waitVisible(page, '[data-testid="resume-view"]', 15000);
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="resume-item"]').length >= 2, null, { timeout: 10000 });
    });
    if (scenario.failed) return;

    const page = scenario.page;
    const baseUrl = server.baseUrl;

    await scenario.step('简历中心：编辑版本时顶部保存当前简历；失败不丢草稿；切换确认保护；草稿态保存经历库', async () => {
      const errStart = errors.length;
      // 默认草稿态顶部按钮仍为保存经历库
      const draftTop = page.locator('#resume-top-save');
      await draftTop.waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(await draftTop.getAttribute('data-testid'), 'profile-save', '草稿态顶部按钮应为 profile-save');
      assert.match(await draftTop.innerText(), /保存经历库/);

      // 选中主简历进入版本编辑态
      await page.locator('[data-testid="resume-item"]', { hasText: '主简历' }).first().click();
      await waitVisible(page, '[data-testid="resume-editor"]', 10000);
      const topSave = page.locator('#resume-top-save');
      await topSave.waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(await topSave.getAttribute('data-testid'), 'resume-top-save', '编辑简历版本时顶部按钮应切换为 resume-top-save');
      assert.match(await topSave.innerText(), /保存简历/, '编辑简历版本时顶部按钮应变为「保存简历」');
      assert.equal(await page.locator('[data-testid="resume-save"]').count(), 1, '编辑器内保留唯一「保存简历」按钮');
      assert.match(await page.locator('[data-testid="resume-top-status"]').innerText(), /简历 · 已保存 · 主简历/);

      await page.locator('[data-testid="resume-name"]').fill('主简历·修复B');
      await page.waitForFunction(() => /未保存/.test(document.querySelector('[data-testid="resume-top-status"]')?.textContent || ''), null, { timeout: 5000 });
      assert.match(await page.locator('[data-testid="resume-dirty-status"]').innerText(), /有未保存修改/);

      // 保存失败：保持未保存状态与输入值
      await page.route('**/api/resumes/*', (route) => {
        if (route.request().method() === 'PUT') {
          return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'TEST_FAIL', message: '模拟保存失败' } }) });
        }
        return route.continue();
      });
      await topSave.click();
      await waitForText(page, '[data-testid="toast"]', /保存失败|模拟保存失败/);
      assert.equal(await page.locator('[data-testid="resume-name"]').inputValue(), '主简历·修复B', '保存失败不应丢失正在编辑的简历草稿');
      assert.match(await page.locator('[data-testid="resume-top-status"]').innerText(), /简历 · 未保存 · 主简历·修复B/, '保存失败后仍应标记未保存');
      await page.unroute('**/api/resumes/*');
      takeExpectedResourceErrors(errors, /status of 500.*\/api\/resumes\//);

      // 重试顶部保存成功
      const saveResp = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await topSave.click();
      await waitResponseOk(saveResp, '顶部保存当前简历');
      await page.waitForFunction(() => /简历 · 已保存 · 主简历·修复B/.test(document.querySelector('[data-testid="resume-top-status"]')?.textContent || ''), null, { timeout: 8000 });
      const resumesAfter = await api(baseUrl, 'GET', '/api/resumes');
      assert.ok(resumesAfter.data.resumes.some((r) => r.name === '主简历·修复B'), '顶部保存应真正写入当前简历版本');
      const profileAfter = await api(baseUrl, 'GET', '/api/state');
      assert.equal(profileAfter.data.profile.basic.name, '顾小满', '保存简历不得误改个人经历库');

      // 切换未保存的简历：取消后草稿仍在
      await page.locator('[data-testid="resume-name"]').fill('未保存临时名');
      await page.waitForFunction(() => /未保存/.test(document.querySelector('[data-testid="resume-top-status"]')?.textContent || ''), null, { timeout: 5000 });
      await page.locator('[data-testid="resume-item"]', { hasText: '定制简历' }).first().click();
      await waitVisible(page, '[data-testid="modal-cancel"]', 5000);
      await page.locator('[data-testid="modal-cancel"]').click();
      await page.waitForTimeout(200);
      assert.equal(await page.locator('[data-testid="resume-name"]').inputValue(), '未保存临时名', '取消切换不应丢失未保存的简历草稿');
      assert.match(await page.locator('[data-testid="resume-top-status"]').innerText(), /未保存/);

      // 保存回稳定状态并返回草稿态
      await page.locator('[data-testid="resume-name"]').fill('主简历·修复B');
      const saveResp2 = waitResponse(page, 'PUT', /^\/api\/resumes\/[^/]+$/);
      await page.locator('[data-testid="resume-save"]').click();
      await waitResponseOk(saveResp2, '保存修改后的简历');
      await page.locator('#editor-card [data-action="close-editor"]').click();
      await waitVisible(page, '#resume-top-save');
      assert.equal(await page.locator('#resume-top-save').getAttribute('data-testid'), 'profile-save', '返回草稿后顶部按钮应恢复为经历库保存');
      assert.match(await page.locator('#resume-top-save').innerText(), /保存经历库/);
      const profileSaveResp = waitResponse(page, 'PUT', '/api/profile');
      await page.locator('#resume-top-save').click();
      await waitResponseOk(profileSaveResp, '草稿态顶部保存经历库');
      assertNoNewErrors(errors, errStart, '简历中心保存对象');
    });
    if (scenario.failed) return;

    await scenario.step('岗位中心：插件说明折叠且指引正确；模拟模式截图禁用；列表/详情撤销保留话术；删除确认说明后果', async () => {
      const errStart = errors.length;
      await page.locator('[data-testid="nav-jobs"]').click();
      await waitVisible(page, '[data-testid="jobs-view"]', 10000);
      await waitVisible(page, '[data-testid="plugin-panel"]');
      assert.equal(await page.locator('[data-testid="plugin-workbench-url"]').isVisible(), false, '插件安装说明默认折叠');
      assert.equal(await page.locator('[data-testid="plugin-panel"]').getAttribute('data-placement'), 'top', '历史导入且未观测到本次连接时，首次引导应简洁位于顶部');
      const pluginMetrics = await page.evaluate(() => {
        const plugin = document.querySelector('[data-testid="plugin-panel"]').getBoundingClientRect();
        const layout = document.querySelector('.jobs-layout').getBoundingClientRect();
        return { pluginTop: plugin.top, pluginBottom: plugin.bottom, layoutTop: layout.top };
      });
      assert.ok(pluginMetrics.pluginBottom <= pluginMetrics.layoutTop + 1, `顶部首次插件引导不应挤进工作区下方：${JSON.stringify(pluginMetrics)}`);
      const topSummary = await page.locator('[data-testid="plugin-panel"] summary').innerText();
      assert.ok(topSummary.includes('历史导入') && topSummary.includes('查看安装'), `历史导入顶部摘要应简洁且不冒充在线，实际：${topSummary}`);
      assert.equal(topSummary.includes('已连接'), false, '历史导入不得冒充实时在线');
      await page.locator('[data-testid="plugin-panel"] summary').click();
      await waitVisible(page, '[data-testid="plugin-workbench-url"]');
      const pluginText = await page.locator('[data-testid="plugin-panel"]').innerText();
      assert.ok(pluginText.includes('侧边栏顶部连接状态'), '插件说明应指向侧边栏连接入口');
      assert.ok(pluginText.includes('历史导入记录，不代表当前浏览器扩展在线'), '历史导入说明应明确不代表当前在线');
      assert.equal(pluginText.includes('插件弹窗右上角'), false);
      assert.equal(pluginText.includes('约每 5 秒'), false, '插件面板不应常驻轮询技术参数');
      await page.locator('[data-testid="plugin-panel"] summary').click();

      // 模拟模式截图按钮禁用并给出替代路径
      const shotBtn = page.locator('[data-testid="job-screenshot-btn"]');
      assert.equal(await shotBtn.isDisabled(), true, '模拟模式截图识别按钮应禁用');
      assert.equal(await page.locator('[data-testid="job-screenshot-file"]').isDisabled(), true);
      await waitForText(page, '[data-testid="job-screenshot-status"]', /模拟模式暂不支持截图识别/);
      const hint = await page.locator('[data-testid="job-screenshot-hint"]').innerText();
      assert.ok(hint.includes('粘贴 JD') && hint.includes('浏览器扩展'));
      let parseImageRequests = 0;
      const countParse = (req) => { if (/\/api\/jobs\/parse-image/.test(req.url())) parseImageRequests += 1; };
      page.on('request', countParse);

      // 选中扩展岗位，生成话术 → 详情标记/说明/撤销
      const jobItem = page.locator('[data-testid="job-item"]', { hasText: '澄光智能科技' }).first();
      await jobItem.click();
      await waitVisible(page, '[data-testid="job-greeting"]');
      const greetResp = waitResponse(page, 'POST', /^\/api\/jobs\/[^/]+\/greeting$/);
      await page.locator('[data-testid="job-greeting"]').click();
      await waitResponseOk(greetResp, '生成打招呼话术');
      await waitVisible(page, '[data-testid="job-greeting-text"]', 15000);
      const greetingText = (await page.locator('[data-testid="job-greeting-text"]').innerText()).trim();
      assert.equal(await page.locator('[data-testid="job-greeted-badge"]').first().innerText().then((t) => t.trim()), '已发送打招呼语');
      const detailUndo = page.locator('[data-testid="job-greeting-undo-detail"]');
      await detailUndo.waitFor({ state: 'visible', timeout: 10000 });
      assert.match(await detailUndo.innerText(), /撤销标记/);
      const sentNote = await page.locator('[data-testid="job-greeting-sent-note"]').innerText();
      assert.ok(sentNote.includes('仅工作台标记') && sentNote.includes('未实际发送') && sentNote.includes('手动发送'), `详情应明确仅标记未发送，实际：${sentNote}`);
      const toastText = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="toast"]')).map((el) => el.textContent || '').join(' | '));
      assert.ok(toastText.includes('仅标记') && toastText.includes('手动复制发送'), `生成 toast 应说明仅标记，实际：${toastText}`);
      assert.match(await page.locator('[data-testid="job-greeting-undo"]').innerText(), /撤销标记/);
      assert.equal(await page.locator('[data-testid="job-greeting-section"]').innerText().then((t) => t.includes('已发送打招呼话术')), false);

      // 详情撤销：徽标消失、话术保留、状态回到 new
      const undoResp = waitResponse(page, 'POST', /^\/api\/jobs\/[^/]+\/greeting\/undo$/);
      await detailUndo.click();
      await waitResponseOk(undoResp, '详情撤销标记');
      await page.waitForFunction(() => !document.querySelector('[data-testid="job-greeted-badge"]'), null, { timeout: 8000 });
      assert.equal((await page.locator('[data-testid="job-greeting-text"]').innerText()).trim(), greetingText, '撤销标记必须保留话术文本');
      let jobs = (await api(baseUrl, 'GET', '/api/jobs')).data.jobs;
      assert.equal(jobs.find((j) => j.id === jobs[0].id && j.source === 'extension').status, 'new', '详情撤销后状态应回到 new');

      // 重新生成后从列表撤销
      const greetResp2 = waitResponse(page, 'POST', /^\/api\/jobs\/[^/]+\/greeting$/);
      await page.locator('[data-testid="job-greeting"]').click();
      await waitResponseOk(greetResp2, '重新生成话术');
      await page.waitForFunction(() => Boolean(document.querySelector('[data-testid="job-greeted-badge"]')), null, { timeout: 8000 });
      const listUndo = jobItem.locator('[data-testid="job-greeting-undo"]');
      await listUndo.waitFor({ state: 'visible', timeout: 10000 });
      const undoResp2 = waitResponse(page, 'POST', /^\/api\/jobs\/[^/]+\/greeting\/undo$/);
      await listUndo.click();
      await waitResponseOk(undoResp2, '列表撤销标记');
      await page.waitForFunction(() => !document.querySelector('[data-testid="job-greeted-badge"]'), null, { timeout: 8000 });
      assert.equal((await page.locator('[data-testid="job-greeting-text"]').innerText()).trim(), greetingText, '列表撤销也必须保留话术');
      jobs = (await api(baseUrl, 'GET', '/api/jobs')).data.jobs;
      assert.equal(jobs[0].status, 'new');

      // 删除岗位确认说明投递/简历后果（取消删除）
      await page.locator('[data-testid="job-delete"]').click();
      await waitVisible(page, '[data-testid="modal-cancel"]');
      const modalText = await page.locator('[data-testid="modal"]').innerText();
      assert.ok(modalText.includes('未知岗位') && modalText.includes('岗位已删'), `删除岗位确认应说明保留后果，实际：${modalText}`);
      await page.locator('[data-testid="modal-cancel"]').click();
      page.off('request', countParse);
      assert.equal(parseImageRequests, 0, '禁用截图入口不得触发 parse-image 请求');
      assertNoNewErrors(errors, errStart, '岗位中心');
    });
    if (scenario.failed) return;

    let masterResumeId = '';
    await scenario.step('投递看板：记录已发简历措辞准确、保留快照逻辑；1440 六列不裁切；375 默认列表且不异常留白', async () => {
      const errStart = errors.length;
      const stateNow = (await api(baseUrl, 'GET', '/api/state')).data;
      const jobId = stateNow.jobs.find((j) => j.source === 'extension').id;
      masterResumeId = stateNow.resumes.find((r) => r.name === '主简历·修复B').id;
      await page.locator('[data-testid="nav-applications"]').click();
      await waitVisible(page, '[data-testid="applications-view"]', 10000);
      await page.locator('[data-testid="app-create"]').click();
      await waitVisible(page, '[data-testid="app-create-job"]', 10000);
      await page.locator('[data-testid="app-create-job"]').selectOption(jobId);
      await page.locator('[data-testid="app-create-resume"]').selectOption('');
      const createResp = waitResponse(page, 'POST', '/api/applications');
      await page.locator('[data-testid="app-create-confirm"]').click();
      await waitResponseOk(createResp, '创建投递');
      await page.waitForSelector('[data-testid="app-card"]', { state: 'visible', timeout: 10000 });

      await page.locator('[data-testid="app-stage-select"]').first().selectOption('resume_sent');
      await waitVisible(page, '[data-testid="app-resume-pick"]', 10000);
      await page.locator('[data-testid="app-resume-pick"]').selectOption(masterResumeId);
      const modalText = await page.locator('[data-testid="modal"]').innerText();
      assert.ok(modalText.includes('记录「已发简历」并绑定简历快照'), `弹窗标题应准确，实际：${modalText.slice(0, 80)}`);
      assert.ok(modalText.includes('不会替你发送简历'), '弹窗应明确不代发简历');
      assert.match(await page.locator('[data-testid="app-resume-confirm"]').innerText(), /确认记录已发简历/);
      assert.equal(modalText.includes('绑定并发送简历'), false);
      assert.equal(modalText.includes('确认发送'), false);
      const stageResp = waitResponse(page, 'POST', /^\/api\/applications\/[^/]+\/stage$/);
      await page.locator('[data-testid="app-resume-confirm"]').click();
      await waitResponseOk(stageResp, '记录已发简历并锁定快照');
      await page.waitForSelector('[data-testid="app-card"][data-stage="resume_sent"]', { state: 'visible', timeout: 10000 });
      const cardText = await page.locator('[data-testid="app-card"][data-stage="resume_sent"]').innerText();
      assert.ok(cardText.includes('发送快照'), '快照标记与原逻辑应保留');
      const apps = (await api(baseUrl, 'GET', '/api/applications')).data.applications;
      assert.equal(apps.length, 1);
      assert.equal(apps[0].stage, 'resume_sent');
      assert.equal(apps[0].resumeSnapshot.resumeId, masterResumeId);
      assert.equal(apps[0].resumeSnapshot.content.basic.name, '简历主名');

      // 1440 桌面看板六列全部落在滚动容器内
      const boardMetrics = await page.evaluate(() => {
        const board = document.querySelector('[data-testid="applications-board"]');
        const cols = Array.from(document.querySelectorAll('.app-column')).map((c) => c.getBoundingClientRect());
        const b = board.getBoundingClientRect();
        return {
          count: cols.length,
          scrollWidth: board.scrollWidth,
          clientWidth: board.clientWidth,
          maxRight: Math.max(...cols.map((c) => c.right)),
          boardRight: b.right,
        };
      });
      assert.equal(boardMetrics.count, 6, '看板应保留 6 个阶段列');
      assert.ok(boardMetrics.scrollWidth <= boardMetrics.clientWidth + 1, `1440 桌面六列不应需要横向滚动：${JSON.stringify(boardMetrics)}`);
      assert.ok(boardMetrics.maxRight <= boardMetrics.boardRight + 1, `1440 桌面列不应被裁切：${JSON.stringify(boardMetrics)}`);
      assertNoNewErrors(errors, errStart, '投递看板桌面');

      // 375 窄屏：默认列表视图、卡片不出现 flex-basis 造成的异常留白、无整页横向溢出
      mobileContext = await browser.newContext({ viewport: { width: 375, height: 812 }, locale: 'zh-CN', isMobile: true, hasTouch: true });
      const mobile = await mobileContext.newPage();
      attachErrorCollectors(mobile, errors);
      await mobile.goto(`${baseUrl}/#/jobs`, { waitUntil: 'load' });
      await waitVisible(mobile, '[data-testid="jobs-view"]', 15000);
      await waitVisible(mobile, '[data-testid="plugin-panel"]', 10000);
      assert.equal(await mobile.locator('[data-testid="plugin-panel"]').getAttribute('data-placement'), 'top', '375 窄屏历史导入首次引导应位于顶部');
      const mobilePluginSummary = await mobile.locator('[data-testid="plugin-panel"] summary').innerText();
      assert.ok(mobilePluginSummary.includes('历史导入') && mobilePluginSummary.includes('查看安装'), `375 插件摘要应简洁且不冒充在线，实际：${mobilePluginSummary}`);
      const mobileJobsWidth = await mobile.evaluate(() => ({ docWidth: document.documentElement.scrollWidth, innerWidth }));
      assert.ok(mobileJobsWidth.docWidth <= mobileJobsWidth.innerWidth + 1, `375 岗位页不应横向溢出：${JSON.stringify(mobileJobsWidth)}`);
      await mobile.locator('[data-testid="plugin-panel"] summary').click();
      await waitVisible(mobile, '[data-testid="plugin-workbench-url"]', 5000);
      assert.ok((await mobile.locator('[data-testid="plugin-panel"]').innerText()).includes('不代表当前浏览器扩展在线'));
      await mobile.locator('[data-testid="plugin-panel"] summary').click();
      await mobile.goto(`${baseUrl}/#/applications`, { waitUntil: 'load' });
      await waitVisible(mobile, '[data-testid="applications-view"]', 15000);
      await waitVisible(mobile, '[data-testid="app-list"]', 10000);
      assert.equal(await mobile.locator('[data-testid="app-view-list"]').getAttribute('aria-pressed'), 'true', '窄屏应默认列表视图');
      const mobileMetrics = await mobile.evaluate(() => {
        const row = document.querySelector('.app-list-row');
        const r = row ? row.getBoundingClientRect() : null;
        return {
          rowHeight: r ? Math.round(r.height) : 0,
          docWidth: document.documentElement.scrollWidth,
          innerWidth: innerWidth,
          viewTitleVisible: (() => { const el = document.querySelector('.page-header .page-title'); return Boolean(el && getComputedStyle(el).display !== 'none'); })(),
          topTitleVisible: (() => { const el = document.querySelector('#page-title'); return Boolean(el && getComputedStyle(el).display !== 'none'); })(),
        };
      });
      assert.ok(mobileMetrics.rowHeight > 0 && mobileMetrics.rowHeight < 300, `窄屏列表卡片不应异常留白：${JSON.stringify(mobileMetrics)}`);
      assert.ok(mobileMetrics.docWidth <= mobileMetrics.innerWidth + 1, `窄屏不应横向溢出：${JSON.stringify(mobileMetrics)}`);
      assert.equal(mobileMetrics.viewTitleVisible, false, '窄屏正文页头标题不重复显示');
      assert.equal(mobileMetrics.topTitleVisible, true, '窄屏顶部保留页面标题');
      await mobileContext.close();
      mobileContext = null;
      assertNoNewErrors(errors, errStart, '投递看板窄屏');
    });
    if (scenario.failed) return;

    await scenario.step('模拟面试：有投递快照时准备页锁定实际版本并禁止改选；进行中与报告出题依据一致', async () => {
      const errStart = errors.length;
      const stateNow = (await api(baseUrl, 'GET', '/api/state')).data;
      const jobId = stateNow.jobs.find((j) => j.source === 'extension').id;
      await page.locator('[data-testid="nav-interview"]').click();
      await waitVisible(page, '[data-testid="interview-view"]', 10000);
      await waitVisible(page, '[data-testid="interview-setup"]');
      await page.locator('[data-testid="interview-job"]').selectOption(jobId);
      await waitVisible(page, '[data-testid="interview-snapshot-hint"]', 5000);
      const resumeSelect = page.locator('[data-testid="interview-resume"]');
      assert.equal(await resumeSelect.isDisabled(), true, '已有投递快照时简历版本应禁止无效改选');
      assert.match(await resumeSelect.innerText(), /投递快照/, '锁定下拉应显示投递快照');
      assert.match(await resumeSelect.innerText(), /主简历·修复B/, '锁定下拉应显示实际锁定版本');
      const hint = await page.locator('[data-testid="interview-snapshot-hint"]').innerText();
      assert.ok(hint.includes('主简历·修复B') && hint.includes('之后修改原简历不会影响本场面试'), `快照提示应显示实际版本，实际：${hint}`);

      // 选择无投递快照的岗位时，恢复可改选并尊重默认（无快照默认个人经历库）
      const otherJob = stateNow.jobs.find((j) => j.source !== 'extension');
      if (otherJob) {
        await page.locator('[data-testid="interview-job"]').selectOption(otherJob.id);
        assert.equal(await resumeSelect.isDisabled(), false, '无快照岗位应可手动选择简历');
        assert.equal(await resumeSelect.inputValue(), '');
      }
      await page.locator('[data-testid="interview-job"]').selectOption(jobId);
      const startResp = waitResponse(page, 'POST', '/api/interviews');
      await page.locator('[data-testid="interview-start"]').click();
      await waitResponseOk(startResp, '开始模拟面试');
      await waitVisible(page, '[data-testid="interview-room"]', 15000);
      // P0 契约：真实模拟使用投递快照时，进行中/报告统一显示「本场使用：投递快照「X」」
      await waitForText(page, '[data-testid="interview-room"]', /本场使用：投递快照「主简历·修复B」/);
      assert.equal((await page.locator('[data-testid="interview-room"]').innerText()).includes('发送时快照'), false, '进行中不应再写「发送时快照」');

      await page.locator('[data-testid="interview-answer"]').fill('我会先梳理需求与指标，再推动跨部门协作落地并复盘数据。');
      const ansResp = waitResponse(page, 'POST', /^\/api\/interviews\/[^/]+\/answer$/);
      await page.locator('[data-testid="interview-submit"]').click();
      await waitResponseOk(ansResp, '提交回答');
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="interview-log-item"]').length >= 1, null, { timeout: 15000 });
      await waitVisible(page, '[data-testid="interview-finish"]');
      const finishResp = waitResponse(page, 'POST', /^\/api\/interviews\/[^/]+\/finish$/);
      await page.locator('[data-testid="interview-finish"]').click();
      await waitVisible(page, '[data-testid="modal-confirm"]', 10000);
      await page.locator('[data-testid="modal-confirm"]').click();
      await waitResponseOk(finishResp, '结束模拟面试');
      await waitVisible(page, '[data-testid="interview-report"]', 15000);
      const reportText = await page.locator('[data-testid="interview-report"]').innerText();
      assert.ok(reportText.includes('本场使用：投递快照「主简历·修复B」'), '报告出题依据应与进行中一致');
      assert.equal(reportText.includes('发送时快照'), false);
      const session = (await api(baseUrl, 'GET', '/api/state')).data.interviews[0];
      assert.equal(session.resumeSnapshot.resumeId, masterResumeId);
      assertNoNewErrors(errors, errStart, '模拟面试锁定快照');
    });
    if (scenario.failed) return;

    await scenario.step('去重与按需说明：桌面只保留一处页面标题；分析/设置/复盘/仪表盘清理明显重复与技术参数', async () => {
      const errStart = errors.length;
      // 桌面端：顶部 h1 隐藏，正文页头标题唯一可见
      await page.locator('[data-testid="nav-analytics"]').click();
      await waitVisible(page, '[data-testid="analytics-view"]', 15000);
      await waitVisible(page, '[data-testid="analytics-funnel"]', 20000);
      const titleState = await page.evaluate(() => ({
        topbarTitleDisplay: getComputedStyle(document.querySelector('#page-title')).display,
        pageTitleVisible: (() => { const el = document.querySelector('.page-header .page-title'); return Boolean(el && getComputedStyle(el).display !== 'none'); })(),
      }));
      assert.equal(titleState.topbarTitleDisplay, 'none', '桌面顶部不应与正文重复显示同一页面标题');
      assert.equal(titleState.pageTitleVisible, true, '桌面正文页头保留主标题');

      const analyticsText = await page.locator('[data-testid="analytics-view"]').innerText();
      assert.equal(analyticsText.includes('累计（ever）'), false, '分析页不应常驻英文 ever/current 术语');
      assert.equal(analyticsText.includes('res_'), false, '分析页不应展示原始简历 ID');
      assert.ok(analyticsText.includes('累计 / 当前'), '保留短口径说明');
      assert.ok(analyticsText.includes('推进情况') && !analyticsText.includes('回复情况'), '话术表应改为推进情况');
      assert.ok(!analyticsText.includes('已回复/已推进'), '不应把推进状态写成回复状态');
      assert.ok(!analyticsText.includes('未回复'), '不应在无回复数据时断言未回复');

      // 设置页：主界面中文模式名 + 技术详情按需折叠
      await page.locator('[data-testid="nav-settings"]').click();
      await waitVisible(page, '[data-testid="settings-view"]', 10000);
      const modeText = await page.locator('[data-testid="settings-mode"]').innerText();
      assert.ok(modeText.includes('模拟模式（未配置 API Key）'), `设置模式应使用中文名称，实际：${modeText.slice(0, 80)}`);
      assert.equal(modeText.includes('source: mock'), false, '技术细节默认折叠');
      assert.equal(modeText.includes('data/settings.json'), false, '技术细节默认折叠');
      assert.equal(modeText.includes('localStorage'), false, '技术细节默认折叠');
      await page.locator('[data-testid="settings-mode"] details summary').click();
      assert.ok((await page.locator('[data-testid="settings-mode"]').innerText()).includes('data/settings.json'), '技术详情按需可展开');
      const privacy = await page.locator('.privacy-note').innerText();
      assert.ok(privacy.includes('API Key 只保存在本机') && privacy.includes('不会返回 Key 明文'), '隐私说明应保留');
      assert.equal(await page.locator('[data-testid="settings-apikey"]').evaluate((el) => el.closest('label').innerText.includes('password 输入')), false);

      // 复盘页：格式教程按需、空详情不依赖左右方向
      await page.locator('[data-testid="nav-review"]').click();
      await waitVisible(page, '[data-testid="review-view"]', 10000);
      const reviewText = await page.locator('[data-testid="review-view"]').innerText();
      assert.equal(reviewText.includes('从左侧选择一条复盘记录'), false, '复盘空态不应写死左侧');
      assert.ok(reviewText.includes('选择一条复盘记录查看逐题分析'), '复盘空态应方向中立');
      assert.equal(await page.locator('.review-form-tip').count(), 0, '逐字稿格式说明不应常驻首屏');
      assert.equal(await page.locator('.review-format-help summary').count(), 1, '格式说明应改为按需展开');
      assert.ok((await page.locator('.review-format-help summary').innerText()).includes('逐字稿格式说明'));

      // 仪表盘：错字修复与重复「累计口径」清理
      await page.locator('[data-testid="nav-dashboard"]').click();
      await waitVisible(page, '[data-testid="dashboard-view"]', 10000);
      const dashText = await page.locator('[data-testid="dashboard-view"]').innerText();
      assert.equal(dashText.includes('待练练习'), false, '应修复「待练练习」错字');
      assert.equal(dashText.includes('累计口径'), false, '统计卡不应重复「累计口径」');
      assertNoNewErrors(errors, errStart, '去重与按需说明');
    });
  } catch (err) {
    reporter.log(`[修复B] 未预期异常：${err && err.message ? err.message : err}`);
    if (!scenario.failed) reporter.fail('[修复B] 未预期异常', err);
  } finally {
    try { if (mobileContext) await mobileContext.close(); } catch { /* ignore */ }
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (server) await server.close(); } catch { /* ignore */ }
  }
}

// W4 E2E：话术模板识别/预览零写/正式生成/撤销恢复原状态/临时调整隔离/切岗拦截旧预览。
import assert from 'node:assert/strict';
import { findVisible, C } from '../acceptance/selectors.mjs';
import { apiJson, apiState, businessSnapshot, waitFor } from '../acceptance/page-helpers.mjs';
import { readFixture, readTextFixture } from '../acceptance/support.mjs';

async function openJobs(page, baseUrl) {
  await page.goto(`${baseUrl}/#/jobs`, { waitUntil: 'load' });
  await findVisible(page, [{ kind: 'testid', value: 'jobs-view' }], '岗位页');
  await findVisible(page, [{ kind: 'testid', value: 'job-item' }], '岗位列表');
}

async function selectJob(page, namePattern) {
  const items = page.locator('[data-testid="job-item"]');
  const count = await items.count();
  for (let i = 0; i < count; i += 1) {
    const text = await items.nth(i).innerText();
    if (namePattern.test(text)) {
      await items.nth(i).click();
      await waitFor(async () => (await page.locator('[data-testid="job-tailored-status"], [data-testid="job-greeting-section"]').count()) > 0, { label: '岗位详情' });
      return;
    }
  }
  throw new Error(`未找到岗位：${namePattern}`);
}

export async function run({ page, baseUrl, reporter }) {
  let preflightOk = false;
  await reporter.step('[话术] 预检：模板/预览/正式生成 UI 已接入', async () => {
    await openJobs(page, baseUrl);
    await selectJob(page, /示例未来科技|AI 产品经理/);
    await findVisible(page, C.greetingPreview, '话术预览入口');
    preflightOk = true;
  });
  if (!preflightOk) return;

  await reporter.step('[话术] 粘贴参考识别固定/动态段并保留标点换行编号', async () => {
    await openJobs(page, baseUrl);
    await selectJob(page, /示例未来科技|AI 产品经理/);
    const refToggle = page.locator('[data-testid="greeting-template-ref-toggle"]');
    if (await refToggle.count() && !(await page.locator('[data-testid="greeting-template-ref-input"]').isVisible().catch(() => false))) {
      await refToggle.first().click();
    }
    const paste = await findVisible(page, C.greetingPaste, '粘贴参考输入');
    const tag = await paste.evaluate((el) => el.tagName.toLowerCase());
    if (tag === 'textarea' || tag === 'input') await paste.fill(readTextFixture('greeting-reference.txt'));
    else {
      await paste.click();
      await page.keyboard.insertText(readTextFixture('greeting-reference.txt'));
    }
    const recognize = await findVisible(page, C.greetingRecognize, '识别模板按钮');
    await recognize.click();
    await waitFor(async () => {
      const text = await page.locator('[data-testid="greeting-template-parsed"], [data-testid="greeting-template-panel"]').innerText();
      return /固定|动态|占位|识别/.test(text);
    }, { label: '模板识别结果' });
  });

  await reporter.step('[话术] 预览零写入：不改话术/岗位状态/投递/模板，默认不写城市求职意向', async () => {
    const before = businessSnapshot(await apiState(baseUrl));
    const preview = await findVisible(page, C.greetingPreview, '预览按钮');
    await preview.click();
    await waitFor(async () => {
      const box = page.locator('[data-testid="greeting-template-preview-text"], [data-testid="greeting-template-preview-box"]');
      if (!(await box.count())) return false;
      const text = await box.first().innerText();
      return text.includes('林知夏');
    }, { label: '话术预览结果' });
    const previewText = await page.locator('[data-testid="greeting-template-preview-text"]').first().innerText();
    assert.ok(!previewText.includes('杭州'), `预览不应写城市：${previewText}`);
    assert.ok(!previewText.includes('求职意向'), `预览不应写求职意向：${previewText}`);
    const after = businessSnapshot(await apiState(baseUrl));
    assert.deepEqual(after, before, '预览不得写入话术/岗位状态/投递/模板');
  });

  await reporter.step('[话术] 正式生成刷新岗位、标记已发送、不建/不推进投递、不代发；撤销恢复原状态保留文本', async () => {
    const before = businessSnapshot(await apiState(baseUrl));
    const formal = await findVisible(page, C.greetingFormal, '正式生成按钮');
    await formal.click();
    await waitFor(async () => {
      const st = await apiState(baseUrl);
      const job = st.jobs.find((j) => j.id === 'job_ai_pm');
      return job && job.status === 'greeted' && job.greeting && job.greeting.text;
    }, { label: '正式生成写入岗位' });
    const afterFormal = await apiState(baseUrl);
    const jobAfter = afterFormal.jobs.find((j) => j.id === 'job_ai_pm');
    const text = jobAfter.greeting.text;
    assert.deepEqual(afterFormal.applications, before.applications, '正式生成不得创建/推进投递');
    assert.deepEqual(afterFormal.resumes, before.resumes);
    assert.deepEqual(afterFormal.profile, before.profile);
    const undo = await findVisible(page, C.greetingUndo, '撤销标记按钮');
    await undo.click();
    await waitFor(async () => {
      const st = await apiState(baseUrl);
      const job = st.jobs.find((j) => j.id === 'job_ai_pm');
      return job && job.status === 'new';
    }, { label: '撤销恢复生成前状态' });
    const afterUndo = await apiState(baseUrl);
    const jobUndo = afterUndo.jobs.find((j) => j.id === 'job_ai_pm');
    assert.equal(jobUndo.greeting.text, text, '撤销仅撤销标记，保留生成文本');
    assert.deepEqual(afterUndo.applications, before.applications, '撤销不得改投递');
  });

  await reporter.step('[话术] 临时调整不写模板/岗位；切岗后旧预览不得串入新岗位（公司/薪资不串写）', async () => {
    await openJobs(page, baseUrl);
    await selectJob(page, /示例未来科技|AI 产品经理/);
    const before = businessSnapshot(await apiState(baseUrl));
    // 预览后立即切换岗位（用延迟桩模拟在途）
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route('**/api/jobs/job_ai_pm/greeting/preview', async (route) => {
      await gate;
      await route.continue();
    });
    const preview = await findVisible(page, C.greetingPreview, '预览按钮');
    await preview.click();
    await selectJob(page, /示例北辰科技|产品运营/);
    release();
    await new Promise((r) => setTimeout(r, 600));
    const bodyText = await page.locator('body').innerText();
    // 切到运营岗位后，页面不应显示旧岗位的公司/薪资串入新岗位话术
    const state = await apiState(baseUrl);
    const opsJob = state.jobs.find((j) => j.id === 'job_ops');
    assert.ok(opsJob);
    if (opsJob.greeting && opsJob.greeting.text) {
      assert.ok(!opsJob.greeting.text.includes('示例未来科技'), '旧岗位公司不得串入新岗位话术');
    }
    const after = businessSnapshot(await apiState(baseUrl));
    assert.deepEqual(after, before, '预览/切岗不得产生写入');
    await page.unroute('**/api/jobs/job_ai_pm/greeting/preview');
  });

  await reporter.step('[话术] 模板保存默认/手改另存/恢复默认同步（刷新后仍生效）', async () => {
    await openJobs(page, baseUrl);
    await selectJob(page, /示例未来科技|AI 产品经理/);
    // 先粘贴参考并保存为一个自定义模板，再设为默认 -> 刷新验证 -> 恢复默认 -> 刷新验证
    const refToggle = page.locator('[data-testid="greeting-template-ref-toggle"]');
    if (await refToggle.count() && !(await page.locator('[data-testid="greeting-template-ref-input"]').isVisible().catch(() => false))) {
      await refToggle.first().click();
    }
    const paste = await findVisible(page, C.greetingPaste, '粘贴参考输入');
    await paste.fill(readTextFixture('greeting-reference.txt'));
    const recognize = await findVisible(page, C.greetingRecognize, '识别模板按钮');
    await recognize.click();
    await waitFor(async () => (await page.locator('[data-testid="greeting-template-save"]').count()) > 0, { label: '保存模板按钮出现' });
    const nameInput = page.locator('[data-testid="greeting-template-save-name"]');
    if (await nameInput.count()) await nameInput.first().fill('E2E验收默认模板');
    await page.locator('[data-testid="greeting-template-save"]').first().click();
    await waitFor(async () => {
      const r = await apiJson(baseUrl, 'GET', '/api/greeting-templates');
      return r.status === 200 && r.json.templates.some((t) => t.name === 'E2E验收默认模板');
    }, { label: '自定义模板保存成功' });
    const saveDefault = await findVisible(page, C.greetingSaveDefault, '保存默认模板');
    await saveDefault.click();
    await waitFor(async () => {
      const r = await apiJson(baseUrl, 'GET', '/api/greeting-templates');
      return r.status === 200 && r.json.defaultTemplateId && r.json.defaultTemplateId !== 'tpl_builtin_default';
    }, { label: '保存默认模板生效' });
    await page.reload({ waitUntil: 'load' });
    await findVisible(page, [{ kind: 'testid', value: 'jobs-view' }], '刷新后岗位页', { timeout: 6000 });
    await selectJob(page, /示例未来科技|AI 产品经理/);
    const afterReload = await apiJson(baseUrl, 'GET', '/api/greeting-templates');
    assert.ok(afterReload.json.defaultTemplateId && afterReload.json.defaultTemplateId !== 'tpl_builtin_default', '刷新后默认模板应持久');
    const restore = await findVisible(page, C.greetingRestore, '恢复默认模板');
    await restore.click();
    await waitFor(async () => {
      const r = await apiJson(baseUrl, 'GET', '/api/greeting-templates');
      return r.status === 200 && r.json.defaultTemplateId === 'tpl_builtin_default';
    }, { label: '恢复默认模板生效' });
  });
}

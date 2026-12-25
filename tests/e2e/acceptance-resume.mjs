// W4 E2E：简历连续编辑全链路（整份→经历→跨句/重复文字→链接→锁定→再整体→压缩→保存）、手改保护、自动恢复、同草稿竞态、无变化/异常。
// 基线/未联调 UI 缺失时由 findVisible 抛出 PENDING_INTEGRATION（不计为通过）。
import assert from 'node:assert/strict';
import { findVisible, C } from '../acceptance/selectors.mjs';
import { apiJson, apiState, businessSnapshot, selectTextInElement, waitFor } from '../acceptance/page-helpers.mjs';
import { readFixture, clone, contentHash, makeSegment, makeRangeAnchor, isPendingError } from '../acceptance/support.mjs';

async function openResume(page, baseUrl) {
  await page.goto(`${baseUrl}/#/resume`, { waitUntil: 'load' });
  await findVisible(page, C.resumeView, '简历页', { timeout: 6000 });
  await findVisible(page, C.resumeList, '简历列表', { timeout: 6000 });
}

async function selectMaster(page) {
  const items = page.locator('[data-testid="resume-item"]');
  const count = await items.count();
  if (!count) throw new Error('简历列表为空');
  await items.first().click();
  await findVisible(page, C.resumeEditor, '简历编辑区', { timeout: 6000 });
}

async function clickAi(page) {
  const panel = page.locator('[data-testid="ai-panel"]');
  if (await panel.count() && await panel.first().isVisible().catch(() => false)) return;
  const entry = await findVisible(page, C.aiEntry, '简历 AI 入口');
  await entry.click();
  await waitFor(async () => (await panel.count()) > 0 && await panel.first().isVisible().catch(() => false), { label: 'AI 面板展开' });
}

async function submitAi(page) {
  const btn = await findVisible(page, C.aiSubmit, 'AI 提交按钮');
  await btn.click();
}

async function maybeSelectScope(page, scope) {
  const tabKey = scope === 'selection' ? 'range' : scope;
  const tab = page.locator(`[data-testid="ai-scope-${tabKey}"]`);
  if (await tab.count() && await tab.first().isVisible().catch(() => false)) {
    const disabled = await tab.first().isDisabled().catch(() => false);
    if (!disabled) await tab.first().click();
    return;
  }
  const scopeEl = page.locator('[data-testid="resume-ai-scope"]');
  if (await scopeEl.count()) {
    const tag = await scopeEl.first().evaluate((el) => el.tagName.toLowerCase());
    if (tag === 'select') {
      const options = await scopeEl.first().locator('option').allTextContents();
      const target = options.find((t) => new RegExp(scope === 'resume' ? '整份|整体' : scope === 'item' ? '经历' : scope === 'selection' ? '选区|选中' : scope).test(t));
      if (target) await scopeEl.first().selectOption({ label: target });
    }
  }
}

async function maybeFillInstruction(page, text) {
  const input = page.locator('[data-testid="ai-instruction-input"], [data-testid="resume-ai-instruction"]');
  if (await input.count()) {
    const first = input.first();
    const tag = await first.evaluate((el) => el.tagName.toLowerCase());
    if (tag === 'select') await first.selectOption({ label: '自定义' }).catch(() => {});
    else await first.fill(text);
  }
}

function patchResponse({ content, baseRevision = 1, ops, preview, status = 'ok', reqBody = null }) {
  const baseHash = (reqBody && reqBody.baseHash) || contentHash(content);
  const rev = (reqBody && reqBody.baseRevision !== undefined) ? reqBody.baseRevision : baseRevision;
  const requestId = (reqBody && reqBody.requestId) || 'req_e2e_1';
  return {
    requestId, skillId: (reqBody && reqBody.skillId) || 'S01', status, source: 'local', offline: true, model: null,
    baseRevision: rev, baseHash, scope: (reqBody && reqBody.scope) || { kind: 'resume' },
    patch: { patchId: 'patch_e2e', skillId: (reqBody && reqBody.skillId) || 'S01', baseRevision: rev, baseHash, scope: (reqBody && reqBody.scope) || { kind: 'resume' }, ops, summary: 'E2E 桩补丁' },
    preview: preview || { hasRealChange: ops.length > 0, summary: 'E2E 桩补丁', diff: [], risks: [], oneLineHint: null },
    suggestions: [], warnings: [], violations: [],
    timing: { elapsedMs: 1 }, createdAt: new Date().toISOString()
  };
}

function replaceOp(content, targetId, quote, after, occurrence = 0) {
  const seg = makeSegment(content, targetId, quote, occurrence);
  return {
    id: `op_${targetId.replace(/[^a-zA-Z0-9]/g, '_')}_${seg.start}`,
    op: 'replace',
    target: { kind: 'range', segments: [seg] },
    before: quote,
    after,
    beforePlain: quote,
    afterPlain: after,
    reason: 'E2E 验收补丁',
    risk: 'none'
  };
}

export async function run({ page, baseUrl, reporter }) {
  // 预检：新 AI 入口/编辑 UI 未接入则整体标记待联调，不跳过冒充通过
  let preflightOk = false;
  await reporter.step('[简历] 预检：新 AI 入口/草稿 UI 已接入', async () => {
    await openResume(page, baseUrl);
    await selectMaster(page);
    await findVisible(page, C.aiEntry, '简历 AI 入口');
    preflightOk = true;
  });
  if (!preflightOk) return;

  const state0 = await apiState(baseUrl);
  const resume0 = state0.resumes.find((r) => r.id === 'res_master');
  const content0 = clone(resume0.content);

  await reporter.step('[简历] 整份 AI 直接进入可编辑草稿，原版本/经历库/投递快照不变', async () => {
    const before = businessSnapshot(await apiState(baseUrl));
    const ops = [replaceOp(content0, 'summary:1', '推动需求落地', '落地需求')];
    await page.route('**/api/resumes/skill/run', (route) => {
      const reqBody = route.request().postDataJSON();
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(patchResponse({ reqBody, content: content0, baseRevision: resume0.revision ?? 1, ops, preview: { hasRealChange: true, summary: '整份润色 1 处', diff: [{ anchor: ops[0].target, section: 'summary', before: '推动需求落地', after: '落地需求', reason: 'E2E', kind: 'rewrite', locked: false, risk: 'none' }], risks: [], oneLineHint: null } }))
      });
    });
    await clickAi(page);
    await maybeSelectScope(page, 'resume');
    await maybeFillInstruction(page, '整体优化，不新增事实');
    await submitAi(page);
    await waitFor(async () => (await page.locator('[data-testid="draft-change-bar"], [data-testid="resume-ai-result"], .ai-result, .optimize-result-card').count()) > 0 && (await page.locator('#resume-preview').innerText()).includes('落地需求'), { label: 'AI 结果进入草稿' });
    const previewText = await page.locator('#resume-preview').innerText();
    assert.ok(previewText.includes('落地需求'), 'AI 结果应直接进入可编辑草稿');
    const bodyText = await page.locator('body').innerText();
    assert.ok(!/接受整份|先保存版本/.test(bodyText), '不应要求先接受整份或先存版本');
    const after = businessSnapshot(await apiState(baseUrl));
    assert.deepEqual(after, before, '未保存前原版本/经历库/投递快照不得变化');
    await page.unroute('**/api/resumes/skill/run');
  });

  await reporter.step('[简历] 双侧重复文字/跨句选区可选中并触发选区 AI（不越界）', async () => {
    await page.evaluate(() => { try { localStorage.removeItem('jobflow-resume-edit-session-v1'); } catch {} });
    await page.reload({ waitUntil: 'load' });
    await openResume(page, baseUrl);
    await selectMaster(page);
    const sel1 = await selectTextInElement(page, '#resume-preview', '推动需求落地，主导 3 次版本迭代并沉淀评测规则。', 0);
    assert.equal(sel1.ok, true, `预览区跨句选择失败：${JSON.stringify(sel1)}`);
    const sel2 = await selectTextInElement(page, '.resume-inline-editor-pane', '推动需求落地', 0);
    assert.equal(sel2.ok, true, `编辑区选择失败：${JSON.stringify(sel2)}`);
    const sel3 = await selectTextInElement(page, '#resume-preview', '推动需求落地', 3);
    assert.equal(sel3.ok, true, '预览区第 4 处重复词应可选');
    assert.equal(sel3.selected, '推动需求落地');
    // 选区上下文 AI 入口（若有）可见；不要求与顶部重复
    const contextAi = await findVisible(page, [
      { kind: 'testid', value: 'ctx-open-ai' },
      { kind: 'testid', value: 'resume-selection-ai' },
      { kind: 'role', value: /AI\s*改写|局部精修|优化选中|AI\s*优化/ }
    ], '选区上下文 AI 入口');
    assert.ok(await contextAi.isVisible());
  });

  await reporter.step('[简历] 作品链接：新增/保存/刷新后真实 <a href> 持久', async () => {
    const linksDoc = readFixture('links.json');
    const link = linksDoc.links.find((l) => l.type === 'demo');
    const itemChip = page.locator('[data-testid="item-link-btn-item_xiaoman"]');
    if (await itemChip.count() && await itemChip.first().isVisible().catch(() => false)) {
      await itemChip.first().click();
    } else {
      await findVisible(page, C.links, '作品链接区');
      const add = await findVisible(page, C.linkAdd, '添加链接');
      await add.click();
    }
    const typeSelect = page.locator('[data-testid="link-type"], [data-testid="resume-link-type"]');
    if (await typeSelect.count()) await typeSelect.first().selectOption('demo').catch(() => {});
    const labelInput = await findVisible(page, [
      { kind: 'testid', value: 'link-label' },
      { kind: 'testid', value: 'resume-link-label' },
      { kind: 'label', value: /标签|显示/ }
    ], '链接标签输入');
    await labelInput.fill(link.label);
    const urlInput = await findVisible(page, [
      { kind: 'testid', value: 'link-url' },
      { kind: 'testid', value: 'resume-link-url' },
      { kind: 'label', value: /URL|链接地址/ }
    ], '链接 URL 输入');
    await urlInput.fill(link.url);
    const confirmLink = page.locator('[data-testid="link-editor-confirm"]');
    if (await confirmLink.count() && await confirmLink.first().isVisible().catch(() => false)) {
      await confirmLink.first().click();
    }
    await waitFor(async () => (await page.locator(`#resume-preview a[href="${link.url}"]`).count()) > 0, { label: '预览出现真实链接' });
    const saveBtn = await findVisible(page, C.saveResume, '保存简历');
    await saveBtn.click();
    await waitFor(async () => {
      const st = await apiState(baseUrl);
      const saved = st.resumes.find((r) => r.id === 'res_master');
      return Boolean(saved && Array.isArray(saved.content.links) && saved.content.links.some((l) => l.url === link.url));
    }, { label: '链接持久化到服务端' });
    await page.reload({ waitUntil: 'load' });
    await findVisible(page, C.resumeView, '刷新后简历页', { timeout: 6000 });
    await selectMaster(page);
    await waitFor(async () => (await page.locator(`#resume-preview a[href="${link.url}"]`).count()) > 0, { label: '刷新后链接持久' });
    const st = await apiState(baseUrl);
    const saved = st.resumes.find((r) => r.id === 'res_master');
    assert.ok(saved.content.links.some((l) => l.url === link.url), '链接应持久到 content.links');
  });

  await reporter.step('[简历] 锁定不穿透：锁定选区后整份 AI 跳过锁定并保留，非锁定改动生效', async () => {
    await openResume(page, baseUrl);
    await selectMaster(page);
    const state = await apiState(baseUrl);
    const resume = state.resumes.find((r) => r.id === 'res_master');
    const content = resume.content;
    const segLocked = makeSegment(content, 'item:item_xinghe:bullets:1', '推动需求落地', 0);
    const segOther = makeSegment(content, 'item:item_xinghe:bullets:0', '负责错题本需求调研', 0);
    const ops = [
      { id: 'op_locked', op: 'replace', target: { kind: 'range', segments: [segLocked] }, before: '推动需求落地', after: '主导需求落地', reason: '改锁定', risk: 'none' },
      { id: 'op_other', op: 'replace', target: { kind: 'range', segments: [segOther] }, before: '负责错题本需求调研', after: '负责错题本用户需求调研', reason: '非锁定', risk: 'none' }
    ];
    // 真实在 UI 中锁定 item_xinghe 的第 2 行（bullets:1）
    const lineLockBtn = page.locator('[data-testid="line-lock-item:0:bullets:1"]');
    if (await lineLockBtn.count() && await lineLockBtn.first().isVisible().catch(() => false)) {
      const pressed = await lineLockBtn.first().getAttribute('aria-pressed');
      if (pressed !== 'true') await lineLockBtn.first().click();
    } else {
      const lockBtn = await findVisible(page, C.lockToggle, '锁定选区按钮');
      await lockBtn.click();
    }
    // 以桩响应包含锁定与非锁定操作，UI/W5 应用时 filterLocked 应跳过锁定 op
    await page.route('**/api/resumes/skill/run', (route) => {
      const reqBody = route.request().postDataJSON();
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(patchResponse({
          reqBody, content, baseRevision: resume.revision ?? 1, ops,
          preview: { hasRealChange: true, summary: '整份润色', diff: [], risks: [], oneLineHint: null }
        }))
      });
    });
    await clickAi(page);
    await maybeSelectScope(page, 'resume');
    await submitAi(page);
    await waitFor(async () => (await page.locator('#resume-preview').innerText()).includes('负责错题本用户需求调研'), { label: '非锁定改动生效' });
    const previewText = await page.locator('#resume-preview').innerText();
    assert.ok(previewText.includes('推动需求落地'), '锁定片段必须原样保留');
    assert.ok(!previewText.includes('主导需求落地'), '锁定片段不得被改');
    await page.unroute('**/api/resumes/skill/run');
  });

  await reporter.step('[简历] 压缩与保存：压缩不丢链接/锁定，保存刷新持久，投递快照不变', async () => {
    const before = businessSnapshot(await apiState(baseUrl));
    await clickAi(page);
    await maybeSelectScope(page, 'resume');
    const compress = await findVisible(page, C.compress, '压缩/排版压缩入口');
    await compress.click();
    await waitFor(async () => (await page.locator('[data-testid="draft-change-bar"], [data-testid="ai-panel-notice"], [data-testid="resume-ai-result"], .ai-result, .optimize-result-card, [data-testid="resume-compress-result"]').count()) > 0, { label: '压缩结果' });
    const saveBtn = await findVisible(page, C.saveResume, '保存简历');
    await saveBtn.click();
    await waitFor(async () => {
      const st = await apiState(baseUrl);
      const r = st.resumes.find((x) => x.id === 'res_master');
      return r && r.revision > (before.resumes.find((x) => x.id === 'res_master').revision || 1);
    }, { label: '保存后 revision 递增' });
    await page.reload({ waitUntil: 'load' });
    await findVisible(page, C.resumeView, '刷新后简历页', { timeout: 6000 });
    await selectMaster(page);
    const after = businessSnapshot(await apiState(baseUrl));
    assert.deepEqual(after.applications, before.applications, '保存不得改投递快照');
    assert.deepEqual(after.profile, before.profile, '保存不得改经历库');
    const saved = after.resumes.find((r) => r.id === 'res_master');
    assert.ok(saved.content.links.length >= 1, '压缩/保存不得丢链接');
  });

  await reporter.step('[简历] 手改保护与自动恢复：手改默认保护、刷新可恢复草稿、放弃不写库', async () => {
    await openResume(page, baseUrl);
    await selectMaster(page);
    const line = page.locator('.resume-inline-editor-pane [contenteditable="true"]').first();
    if (!(await line.count())) throw new Error('未找到可编辑行');
    await line.click();
    await page.keyboard.press('End');
    await page.keyboard.type('（手改验收）');
    await waitFor(async () => {
      const raw = await page.evaluate(() => localStorage.getItem('jobflow-resume-edit-session-v1'));
      return Boolean(raw && raw.includes('手改验收'));
    }, { label: '自动保存草稿到 localStorage' });
    await page.reload({ waitUntil: 'load' });
    await findVisible(page, C.resumeView, '刷新后简历页', { timeout: 6000 });
    await selectMaster(page);
    const restore = await findVisible(page, C.draftRestore, '恢复未保存草稿入口');
    await restore.click();
    await waitFor(async () => (await page.locator('#resume-preview').innerText()).includes('手改验收'), { label: '恢复草稿内容' });
    // 手改保护标记/解锁入口可见
    const protectedBadge = await findVisible(page, [...C.manualProtected, ...C.lockBadge], '手改保护/锁定标记');
    assert.ok(await protectedBadge.isVisible());
    // 放弃草稿不写库
    const beforeDiscard = businessSnapshot(await apiState(baseUrl));
    const discardBtn = await findVisible(page, C.draftDiscard, '放弃草稿按钮');
    await discardBtn.click();
    const modalConfirm = page.locator('[data-testid="modal-confirm"]');
    if (await modalConfirm.isVisible({ timeout: 1500 }).catch(() => false)) {
      await modalConfirm.click();
    }
    await waitFor(async () => !(await page.locator('#resume-preview').innerText()).includes('手改验收'), { label: '放弃草稿恢复原稿' });
    assert.deepEqual(businessSnapshot(await apiState(baseUrl)), beforeDiscard, '放弃草稿不得写库');
  });

  await reporter.step('[简历] 同岗同版本在途 AI + 手改并自动保存后返回：不覆盖正文与撤销栈', async () => {
    await openResume(page, baseUrl);
    await selectMaster(page);
    const st = await apiState(baseUrl);
    const resume = st.resumes.find((r) => r.id === 'res_master');
    const content = clone(resume.content);
    const ops = [replaceOp(content, 'summary:1', '推动需求落地', '陈旧响应落地')];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route('**/api/resumes/skill/run', async (route) => {
      const reqBody = route.request().postDataJSON();
      await gate;
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(patchResponse({ reqBody, content, baseRevision: resume.revision ?? 1, ops }))
      });
    });
    await clickAi(page);
    await maybeSelectScope(page, 'resume');
    await submitAi(page);
    // 在途时手改同一行并等待自动保存
    const line = page.locator('.resume-inline-editor-pane [contenteditable="true"]').first();
    await line.click();
    await page.keyboard.press('End');
    await page.keyboard.type('（在途手改）');
    await waitFor(async () => {
      const raw = await page.evaluate(() => localStorage.getItem('jobflow-resume-edit-session-v1'));
      return Boolean(raw && raw.includes('在途手改'));
    }, { label: '在途手改自动保存' });
    release();
    await new Promise((r) => setTimeout(r, 600));
    const previewText = await page.locator('#resume-preview').innerText();
    assert.ok(previewText.includes('在途手改'), '迟到的旧响应不得覆盖手改正文');
    assert.ok(!previewText.includes('陈旧响应落地'), '旧响应不得写入当前草稿');
    const undoBtn = page.locator('[data-testid="draft-undo"], [data-testid="resume-undo"]');
    if (await undoBtn.count() && !(await undoBtn.first().isDisabled().catch(() => true))) {
      await undoBtn.first().click();
      const afterUndo = await page.locator('#resume-preview').innerText();
      assert.ok(!afterUndo.includes('陈旧响应落地'), '撤销栈不得包含过期响应');
    }
    await page.unroute('**/api/resumes/skill/run');
  });

  await reporter.step('[简历] 无变化仅一行换方向、异常模型不改稿不写库', async () => {
    await page.evaluate(() => { try { localStorage.removeItem('jobflow-resume-edit-session-v1'); } catch {} });
    await page.reload({ waitUntil: 'load' });
    await openResume(page, baseUrl);
    await selectMaster(page);
    const before = businessSnapshot(await apiState(baseUrl));
    const st = await apiState(baseUrl);
    const resume = st.resumes.find((r) => r.id === 'res_master');
    const content = resume.content;
    await page.route('**/api/resumes/skill/run', (route) => {
      const reqBody = route.request().postDataJSON();
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(patchResponse({
          reqBody, content, baseRevision: resume.revision ?? 1, ops: [], status: 'no_change',
          preview: { hasRealChange: false, summary: '内容已较完整', diff: [], risks: [], oneLineHint: '没有实际改动，可改试 S02 岗位匹配' }
        }))
      });
    });
    await clickAi(page);
    await maybeSelectScope(page, 'resume');
    await submitAi(page);
    await waitFor(async () => (await page.locator('[data-testid="ai-panel-notice"][data-notice-type="nochange"]').count()) > 0, { label: '无变化一行提示' });
    await findVisible(page, C.aiNoChange, '无变化一行提示');
    const bodyText = await page.locator('body').innerText();
    assert.ok(!/风险提醒|高风险/.test(bodyText), '无变化不应显示风险提醒');
    await page.unroute('**/api/resumes/skill/run');

    // 异常模型 502：显示错误、不改稿、不写库
    const errCountBefore = Array.isArray(reporter.errors) ? reporter.errors.length : 0;
    await page.route('**/api/resumes/skill/run', (route) => route.fulfill({
      status: 502, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'AI_BAD_RESPONSE', message: 'AI 返回内容不是合法 JSON，请重试' } })
    }));
    await clickAi(page);
    await maybeSelectScope(page, 'resume');
    await submitAi(page);
    await waitFor(async () => (await page.locator('[data-testid="ai-panel-notice"][data-notice-type="error"]').count()) > 0, { label: '异常模型错误提示' });
    await findVisible(page, C.aiError, '异常模型错误提示');
    await page.unroute('**/api/resumes/skill/run');
    // 仅剔除本步主动模拟 502 返回触发的浏览器网络层日志，不屏蔽任何真实前端报错
    if (Array.isArray(reporter.errors) && reporter.errors.length > errCountBefore) {
      for (let i = reporter.errors.length - 1; i >= errCountBefore; i -= 1) {
        if (/502.*\/api\/resumes\/skill\/run/.test(reporter.errors[i])) reporter.errors.splice(i, 1);
      }
    }
    const after = businessSnapshot(await apiState(baseUrl));
    assert.deepEqual(after, before, '无变化/异常不得写库');
  });

  await reporter.step('[简历] 切版本竞态：旧响应不得写入新版本', async () => {
    await page.evaluate(() => { try { localStorage.removeItem('jobflow-resume-edit-session-v1'); } catch {} });
    await page.reload({ waitUntil: 'load' });
    await openResume(page, baseUrl);
    await selectMaster(page);
    const st = await apiState(baseUrl);
    const resume = st.resumes.find((r) => r.id === 'res_master');
    const ops = [replaceOp(resume.content, 'summary:1', '推动需求落地', '串写旧版本')];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route('**/api/resumes/skill/run', async (route) => {
      const reqBody = route.request().postDataJSON();
      await gate;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(patchResponse({ reqBody, content: resume.content, baseRevision: resume.revision ?? 1, ops })) });
    });
    await clickAi(page);
    await maybeSelectScope(page, 'resume');
    await submitAi(page);
    // 切到另一个版本
    const items = page.locator('[data-testid="resume-item"]');
    if (await items.count() > 1) {
      await items.nth(1).click();
      const modalConfirm = page.locator('[data-testid="modal-confirm"]');
      if (await modalConfirm.isVisible({ timeout: 500 }).catch(() => false)) {
        await modalConfirm.click();
      }
    }
    release();
    await new Promise((r) => setTimeout(r, 600));
    const previewText = await page.locator('#resume-preview').innerText();
    assert.ok(!previewText.includes('串写旧版本'), '旧响应不得写入新版本');
    await page.unroute('**/api/resumes/skill/run');
  });

  await reporter.step('[简历] 推荐动作：不同岗位/范围可见 3–4 个合适动作', async () => {
    await openResume(page, baseUrl);
    await selectMaster(page);
    await clickAi(page);
    const recs = await findVisible(page, C.recommendations, '推荐动作区域');
    assert.ok(await recs.isVisible());
    const items = page.locator('[data-testid^="ai-rec-"], [data-testid="resume-recommendation"]');
    const count = await items.count();
    assert.ok(count >= 3 && count <= 4, `推荐数量应为 3-4，实际 ${count}`);
  });
}

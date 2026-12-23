// JobFlow 2.0 — 设置：AI 模式、API Key、连接测试、数据导出/导入与演示数据重置
import { escapeHtml, fmtDate } from '../lib/dom.js';
import { spinner } from '../lib/ui.js';

const DEMO_STORAGE_KEY = 'jobflow-demo-v2';
const TEST_ITEMS = [
  { key: 'text', label: '文本模型（对话 / 简历 / 面试）' },
  { key: 'vision', label: '图片理解（简历截图 / 图片识别）' },
  { key: 'audio', label: '语音模型（语音相关能力）' },
];

function modeInfo(ctx) {
  const state = ctx.getState() || {};
  const pub = state.settings || {};
  const ai = state.ai || {};
  const isDemo = !!ctx.isDemo;
  const mode = isDemo ? 'demo' : ((pub.mode || ai.mode) === 'live' ? 'live' : 'mock');
  const hasKey = isDemo ? false : !!(pub.hasKey ?? ai.hasKey);
  const apiKeyMask = pub.apiKeyMask || ai.apiKeyMask || '';
  return {
    isDemo,
    mode,
    hasKey,
    apiKeyMask,
    baseUrl: pub.baseUrl || ai.baseUrl || '',
    textModel: pub.textModel || ai.textModel || '',
    visionModel: pub.visionModel || ai.visionModel || '',
    provider: pub.provider || ai.provider || 'qwen',
    caps: ai.caps || pub.caps || null,
  };
}

export default {
  id: 'settings',
  title: '设置',
  icon: 'settings',

  async mount(container, ctx) {
    const { icons, api, toast } = ctx;
    const abort = new AbortController();
    const signal = abort.signal;
    const q = (sel) => container.querySelector(sel);

    const info = modeInfo(ctx);

    function modeHtml() {
      const m = modeInfo(ctx);
      if (m.mode === 'demo') {
        return `
          <div class="mode-head">
            <span class="mode-badge mode-badge-demo">演示模式</span>
            <h3 class="section-title">当前模式：demo（示例数据 + 模拟 AI）</h3>
          </div>
          <p class="muted">当前页面运行在静态演示模式：不连接本地服务、不发起外部网络请求。示例数据保存在本机浏览器的 localStorage（键 <code>${DEMO_STORAGE_KEY}</code>），刷新后修改仍在；AI 功能全部由本机确定性模拟生成，无需也不能使用真实 API Key。</p>
          <p class="field-hint muted">想使用真实模型？请在本地运行 <code>npm start</code> 打开工作台，在设置中填写通义千问 API Key。</p>`;
      }
      if (m.mode === 'mock') {
        return `
          <div class="mode-head">
            <span class="mode-badge mode-badge-mock">模拟 AI</span>
            <h3 class="section-title">当前模式：mock（未配置 API Key，AI 结果为模拟）</h3>
          </div>
          <p class="muted">模式来源：本地服务读取 <code>data/settings.json</code> 与环境变量 <code>QWEN_API_KEY</code> / <code>DASHSCOPE_API_KEY</code>，磁盘设置优先于环境变量。当前没有检测到可用 Key，所有 AI 接口都会返回确定性的模拟结果（<code>source: mock</code>），页面可用但不会调用真实模型。</p>
          <p class="field-hint muted">在下方填写通义千问 API Key 并保存后，将切换为 live 真实模型模式。</p>`;
      }
      return `
        <div class="mode-head">
          <span class="mode-badge mode-badge-live">AI 已连接</span>
          <h3 class="section-title">当前模式：live（已配置 API Key，使用真实模型）</h3>
        </div>
        <div class="mode-grid">
          <div class="mode-item"><span class="label">模式来源</span><strong>本地设置 / 环境变量已配置 Key</strong></div>
          <div class="mode-item"><span class="label">接口地址</span><strong>${escapeHtml(m.baseUrl || '—')}</strong></div>
          <div class="mode-item"><span class="label">文本模型</span><strong>${escapeHtml(m.textModel || '—')}</strong></div>
          <div class="mode-item"><span class="label">图片理解模型</span><strong>${escapeHtml(m.visionModel || '—')}</strong></div>
          <div class="mode-item"><span class="label">API Key</span><strong>${escapeHtml(m.apiKeyMask || '已配置（不显示明文）')}</strong></div>
          <div class="mode-item"><span class="label">安全说明</span><strong>Key 只保存在本机，不会返回浏览器明文</strong></div>
        </div>`;
    }

    function apiKeyUi() {
      const m = modeInfo(ctx);
      const input = q('#settings-apikey');
      const hint = q('#apikey-hint');
      if (input) {
        if (m.mode === 'demo') {
          input.placeholder = '演示模式无需填写 API Key（填写也不会发起真实请求）';
        } else if (m.hasKey) {
          input.placeholder = `已配置：${m.apiKeyMask || 'sk-***'}（留空表示不修改）`;
        } else {
          input.placeholder = '输入通义千问 API Key，例如 sk-...';
        }
      }
      if (hint) {
        if (m.mode === 'demo') {
          hint.textContent = '演示模式：Key 不会被使用或发送；重置演示数据后可恢复初始状态。';
        } else if (m.hasKey) {
          hint.textContent = `当前已配置 API Key：${m.apiKeyMask || 'sk-***'}。出于安全考虑不回显明文，留空保存表示不修改 Key。`;
        } else {
          hint.textContent = '尚未配置 API Key。Key 只会保存在本机 data/settings.json，绝不上传到其他服务器。';
        }
      }
      const clearBtn = q('#settings-clear-key');
      if (clearBtn) clearBtn.hidden = !(m.hasKey && m.mode === 'live');
    }

    function renderMode() {
      const block = q('[data-testid="settings-mode"]');
      if (block) block.innerHTML = modeHtml();
      const demoBlock = q('#demo-reset-block');
      if (demoBlock) demoBlock.hidden = !ctx.isDemo;
      const advancedBase = q('#settings-baseurl');
      const advancedText = q('#settings-textmodel');
      const advancedVision = q('#settings-visionmodel');
      const m = modeInfo(ctx);
      if (advancedBase && !advancedBase.dataset.touched) advancedBase.value = m.baseUrl || '';
      if (advancedText && !advancedText.dataset.touched) advancedText.value = m.textModel || '';
      if (advancedVision && !advancedVision.dataset.touched) advancedVision.value = m.visionModel || '';
      apiKeyUi();
    }

    /* ------------------------- 保存设置 ------------------------- */
    async function saveSettings(form) {
      const btn = form.querySelector('[data-testid="settings-save"]');
      if (btn && btn.disabled) return;
      const keyInput = q('#settings-apikey');
      const apiKey = (keyInput && keyInput.value ? keyInput.value : '').trim();
      const payload = {};
      if (apiKey) payload.apiKey = apiKey;
      const baseUrlEl = q('#settings-baseurl');
      const textEl = q('#settings-textmodel');
      const visionEl = q('#settings-visionmodel');
      const baseUrl = baseUrlEl ? baseUrlEl.value.trim() : '';
      const textModel = textEl ? textEl.value.trim() : '';
      const visionModel = visionEl ? visionEl.value.trim() : '';
      if (baseUrl) payload.baseUrl = baseUrl;
      if (textModel) payload.textModel = textModel;
      if (visionModel) payload.visionModel = visionModel;

      if (!apiKey && !baseUrl && !textModel && !visionModel) {
        toast('没有需要保存的修改；如需配置请填写 API Key', 'info');
        return;
      }
      if (btn) btn.disabled = true;
      try {
        await api('PUT', '/settings', payload);
        await ctx.refresh();
        if (keyInput) keyInput.value = '';
        if (baseUrlEl) delete baseUrlEl.dataset.touched;
        if (textEl) delete textEl.dataset.touched;
        if (visionEl) delete visionEl.dataset.touched;
        renderMode();
        if (ctx.isDemo) {
          toast('演示模式：设置已保存到本机浏览器（不会用于真实请求）', 'success');
        } else {
          toast(apiKey ? '设置已保存，API Key 已更新' : '设置已保存', 'success');
        }
      } catch (err) {
        toast(err.message || '保存设置失败', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function clearKey(btn) {
      const ok = await ctx.confirm({
        title: '清除 API Key',
        message: '清除后 AI 功能将切换回模拟模式（mock），确定要继续吗？',
        confirmText: '清除 Key',
        danger: true,
      });
      if (!ok) return;
      if (btn) btn.disabled = true;
      try {
        await api('PUT', '/settings', { clearKey: true });
        await ctx.refresh();
        renderMode();
        toast('API Key 已清除，已切换为模拟模式', 'success');
      } catch (err) {
        toast(err.message || '清除 API Key 失败', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    /* ------------------------- 测试连接 ------------------------- */
    async function testConnection(btn) {
      const result = q('#settings-test-result');
      if (btn && btn.disabled) return;
      if (btn) btn.disabled = true;
      if (result) result.innerHTML = `<div class="test-loading">${spinner('正在测试模型连接…')}</div>`;
      try {
        const res = await api('POST', '/settings/test', {});
        const m = modeInfo(ctx);
        const simulated = m.mode !== 'live';
        const rows = TEST_ITEMS.map((item) => {
          const r = (res && res[item.key]) || { ok: false, message: '未返回测试结果' };
          const ok = !!r.ok;
          return `<li class="test-row ${ok ? 'test-ok' : 'test-fail'}" data-testid="settings-test-${item.key}">
            <span class="test-icon" aria-hidden="true">${ok ? icons.check : icons.x}</span>
            <span class="test-main">
              <span class="test-label">${escapeHtml(item.label)}</span>
              <span class="test-message">${escapeHtml(r.message || (ok ? '可用' : '不可用'))}</span>
            </span>
            <span class="badge ${ok ? 'badge-success' : 'badge-danger'}">${ok ? '正常' : '未就绪'}</span>
          </li>`;
        }).join('');
        if (result) {
          result.innerHTML = `
            <div class="test-head">
              <span class="badge ${res && res.ok ? 'badge-success' : 'badge-warn'}">${res && res.ok ? '测试完成' : '测试发现问题'}</span>
              <span class="muted">${simulated
                ? `当前为${m.mode === 'demo' ? '演示' : '模拟'}模式：以下为模拟结论，不会发起真实网络请求`
                : '已向配置的模型服务发起真实连通性测试'}</span>
            </div>
            <ul class="test-list">${rows}</ul>
            ${simulated ? '<p class="field-hint muted">模拟模式下文本模型返回本地确定性结果；配置真实 API Key 并切换到 live 后可测试图片理解与语音能力。</p>' : ''}`;
        }
        toast(simulated ? '模拟模式测试完成（未发起真实请求）' : '连接测试完成', res && res.ok ? 'success' : 'error');
      } catch (err) {
        if (result) {
          result.innerHTML = `<div class="test-error"><span class="badge badge-danger">测试失败</span> <span>${escapeHtml(err.message || '连接测试失败')}</span></div>`;
        }
        toast(err.message || '连接测试失败', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    /* ------------------------- 数据导出 / 导入 ------------------------- */
    async function exportData(btn) {
      if (btn && btn.disabled) return;
      if (btn) btn.disabled = true;
      try {
        const data = await api('GET', '/data/export');
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const date = fmtDate(new Date()) || 'backup';
        a.href = url;
        a.download = `jobflow-backup-${date}.json`;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 1500);
        toast('备份文件已导出', 'success');
      } catch (err) {
        toast(err.message || '导出备份失败', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function importData(btn) {
      const input = q('#data-import-file');
      const note = q('#import-note');
      const file = input && input.files && input.files[0];
      if (!file) {
        toast('请先选择备份文件（.json）', 'error');
        if (input) input.focus();
        return;
      }
      let text;
      try {
        text = await file.text();
      } catch {
        toast('读取文件失败，请重试', 'error');
        return;
      }
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        toast('备份文件不是有效的 JSON，请检查文件内容', 'error');
        return;
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        toast('备份文件内容格式不正确', 'error');
        return;
      }
      const counts = [
        Array.isArray(data.resumes) ? `简历 ${data.resumes.length} 份` : null,
        Array.isArray(data.jobs) ? `岗位 ${data.jobs.length} 个` : null,
        Array.isArray(data.applications) ? `投递 ${data.applications.length} 条` : null,
        Array.isArray(data.interviews) ? `模拟面试 ${data.interviews.length} 次` : null,
        Array.isArray(data.reviews) ? `复盘 ${data.reviews.length} 条` : null,
      ].filter(Boolean).join('、');
      const ok = await ctx.confirm({
        title: '导入数据备份',
        message: `将用「${file.name}」覆盖当前全部数据${counts ? `（${counts}）` : ''}，导入前会自动备份现有数据。确定继续导入吗？`,
        confirmText: '确认导入',
      });
      if (!ok) return;
      if (btn && btn.disabled) return;
      if (btn) btn.disabled = true;
      try {
        const res = await api('POST', '/data/import', { data });
        await ctx.refresh();
        if (input) input.value = '';
        if (note) {
          const parts = [`上次导入：${file.name}`];
          if (res && res.backup) parts.push(`已自动备份为 ${res.backup}`);
          if (res && res.counts) {
            parts.push(`导入简历 ${res.counts.resumes ?? 0} 份、岗位 ${res.counts.jobs ?? 0} 个、投递 ${res.counts.applications ?? 0} 条`);
          }
          note.textContent = parts.join(' · ');
        }
        renderMode();
        toast(`已导入「${file.name}」${res && res.backup ? `（原数据已备份为 ${res.backup}）` : ''}`, 'success');
      } catch (err) {
        toast(err.message || '导入备份失败', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function resetDemo(btn) {
      const ok = await ctx.confirm({
        title: '重置演示数据',
        message: '将清除本机浏览器中的全部演示修改（localStorage 键 jobflow-demo-v2），并恢复为初始示例数据，页面会重新加载。确定继续吗？',
        confirmText: '重置并刷新',
        danger: true,
      });
      if (!ok) return;
      if (btn) btn.disabled = true;
      try {
        localStorage.removeItem(DEMO_STORAGE_KEY);
        localStorage.removeItem(`${DEMO_STORAGE_KEY}-backup`);
      } catch { /* ignore */ }
      try { location.reload(); } catch { toast('已清除演示数据，请手动刷新页面', 'success'); }
    }

    /* ------------------------- 初始渲染 ------------------------- */
    container.innerHTML = `
      <div class="view-page settings-view" data-testid="settings-view">
        <div class="page-header">
          <div>
            <h2 class="page-title">设置</h2>
            <p class="page-sub">配置 AI 模型与 API Key，管理本机数据备份；所有数据与密钥只保存在你的电脑。</p>
          </div>
        </div>

        <section class="card settings-mode-card" data-testid="settings-mode">${modeHtml()}</section>

        <section class="card settings-ai-card">
          <div class="card-head">
            <div>
              <h3 class="section-title">通义千问 API Key 与模型</h3>
              <p class="muted">填写 DashScope（通义千问）API Key 后即可使用真实模型；不填 Key 也能以模拟 AI 完整体验全部功能。</p>
            </div>
          </div>
          <form id="settings-form" class="stack" novalidate autocomplete="off">
            <label class="field">
              <span class="label">API Key（password 输入，保存后不回显）</span>
              <input class="input" type="password" id="settings-apikey" data-testid="settings-apikey" autocomplete="new-password" spellcheck="false" aria-describedby="apikey-hint" placeholder="输入通义千问 API Key">
            </label>
            <p class="field-hint muted" id="apikey-hint"></p>
            <div class="row">
              <button type="submit" class="btn btn-primary" id="settings-save" data-testid="settings-save">${icons.save} 保存设置</button>
              <button type="button" class="btn btn-ghost" data-action="test" data-testid="settings-test">${icons.sparkles} 测试连接</button>
              <button type="button" class="btn btn-ghost" data-action="clear-key" data-testid="settings-clear-key" id="settings-clear-key" hidden>清除 Key</button>
            </div>
          </form>

          <details class="advanced">
            <summary>高级设置：接口地址与模型名称</summary>
            <div class="form-grid advanced-grid">
              <label class="field field-full"><span class="label">Base URL（兼容 OpenAI 接口格式）</span><input class="input" id="settings-baseurl" data-testid="settings-baseurl" placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1" autocomplete="off"></label>
              <label class="field"><span class="label">文本模型</span><input class="input" id="settings-textmodel" data-testid="settings-textmodel" placeholder="qwen-plus" autocomplete="off"></label>
              <label class="field"><span class="label">图片理解模型（可选）</span><input class="input" id="settings-visionmodel" data-testid="settings-visionmodel" placeholder="qwen-vl-plus" autocomplete="off"></label>
            </div>
            <p class="field-hint muted">通常保持默认即可；如使用代理或兼容接口，请确认其兼容 OpenAI <code>/chat/completions</code> 协议。修改后点击上方「保存设置」。</p>
          </details>

          <div class="test-result" id="settings-test-result" data-testid="settings-test-result" aria-live="polite"></div>

          <div class="privacy-note">
            <strong>${icons.info} 隐私与数据说明：</strong>
            <ul>
              <li>API Key 只保存在本机 <code>data/settings.json</code>，不会上传到任何服务器，浏览器接口也绝不返回 Key 明文。</li>
              <li>AI 功能只发送你当前操作所需的最小资料范围：经历库 / 当前简历内容、当前岗位 JD / 岗位信息，以及你正在作答的面试题目与回答；不会发送与当前操作无关的数据。</li>
              <li>所有求职数据（经历、简历、岗位、投递、模拟面试、复盘）都保存在本机，可随时在下方导出备份。</li>
            </ul>
          </div>
        </section>

        <section class="card data-card">
          <div class="card-head">
            <div>
              <h3 class="section-title">数据管理</h3>
              <p class="muted">导出的 JSON 包含经历库、简历、岗位、投递、模拟面试与复盘，可用于备份或迁移到另一台电脑。</p>
            </div>
          </div>
          <div class="data-grid">
            <div class="data-block">
              <h4 class="data-title">${icons.download} 导出备份</h4>
              <p class="muted">下载完整数据 JSON（文件名 jobflow-backup-日期.json）。</p>
              <button type="button" class="btn btn-ghost" data-action="export" data-testid="data-export">${icons.download} 导出备份 JSON</button>
            </div>
            <div class="data-block">
              <h4 class="data-title">${icons.upload} 导入备份</h4>
              <p class="muted">选择之前导出的备份 JSON。导入前会自动备份当前数据；格式校验失败不会改动现有数据。</p>
              <label class="field">
                <span class="label">备份文件（.json）</span>
                <input class="input" type="file" id="data-import-file" data-testid="data-import-file" accept=".json,application/json">
              </label>
              <div class="row">
                <button type="button" class="btn btn-primary" data-action="import" data-testid="data-import-btn">${icons.upload} 读取并导入</button>
              </div>
              <p class="field-hint muted" id="import-note" data-testid="import-note">尚未导入备份文件。</p>
            </div>
            <div class="data-block data-danger" id="demo-reset-block" hidden>
              <h4 class="data-title">${icons.refresh} 重置演示数据</h4>
              <p class="muted">演示模式下的修改保存在本机浏览器 localStorage（键 <code>${DEMO_STORAGE_KEY}</code>）。重置后将清空这些修改并恢复为示例数据。</p>
              <button type="button" class="btn btn-danger" data-action="reset-demo" data-testid="demo-reset">${icons.refresh} 重置演示数据</button>
            </div>
          </div>
        </section>
      </div>`;

    renderMode();

    const viewRoot = container.querySelector('.settings-view');
    if (viewRoot) viewRoot._jobflowAbort = abort;

    const onClick = (e) => {
      const target = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
      if (!target || !container.contains(target)) return;
      const action = target.dataset.action;
      if (action === 'test') testConnection(target);
      else if (action === 'clear-key') clearKey(target);
      else if (action === 'export') exportData(target);
      else if (action === 'import') importData(target);
      else if (action === 'reset-demo') resetDemo(target);
    };

    const onSubmit = (e) => {
      if (e.target && e.target.id === 'settings-form') {
        e.preventDefault();
        saveSettings(e.target);
      }
    };

    const onInput = (e) => {
      const t = e.target;
      if (!t || !t.id) return;
      if (['settings-baseurl', 'settings-textmodel', 'settings-visionmodel'].includes(t.id)) {
        t.dataset.touched = '1';
      }
    };

    container.addEventListener('click', onClick, { signal });
    container.addEventListener('submit', onSubmit, { signal });
    container.addEventListener('input', onInput, { signal });

    return undefined;
  },

  unmount() {
    if (typeof document === 'undefined') return;
    const rootEl = document.querySelector('.settings-view');
    const controller = rootEl && rootEl._jobflowAbort;
    if (controller) {
      try { controller.abort(); } catch { /* ignore */ }
      rootEl._jobflowAbort = null;
    }
  },
};

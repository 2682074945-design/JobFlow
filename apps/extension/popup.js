// JobFlow 2.0 岗位采集助手 — popup 逻辑（零构建原生 JS）
// 约定：只在用户点击按钮时读取当前页；保存前可编辑确认；不接触 API Key；不自动发送消息或投递。
(() => {
  'use strict';

  const API_BASE = 'http://127.0.0.1:4173';
  const DRAFT_KEY = 'jobflow-ext-draft-v2';
  const STAGE_LABELS = {
    todo: '待投递',
    contacted: '已沟通',
    resume_sent: '已发简历',
    interviewing: '面试中',
    offer: 'Offer',
    rejected: '未通过',
  };

  const $ = (id) => document.getElementById(id);

  const els = {
    readJobBtn: $('readJobBtn'),
    readStatus: $('readStatus'),
    previewPanel: $('previewPanel'),
    warnings: $('warnings'),
    fieldTitle: $('fieldTitle'),
    fieldCompany: $('fieldCompany'),
    fieldLocation: $('fieldLocation'),
    fieldSalary: $('fieldSalary'),
    fieldUrl: $('fieldUrl'),
    fieldJd: $('fieldJd'),
    jdCount: $('jdCount'),
    saveJobBtn: $('saveJobBtn'),
    clearJobBtn: $('clearJobBtn'),
    saveStatus: $('saveStatus'),
    savedResult: $('savedResult'),
    savedText: $('savedText'),
    openSavedJobBtn: $('openSavedJobBtn'),
    openJobsBtn: $('openJobsBtn'),
    refreshOverviewBtn: $('refreshOverviewBtn'),
    overviewStatus: $('overviewStatus'),
    overviewStats: $('overviewStats'),
    statJobs: $('statJobs'),
    statApps: $('statApps'),
    statInterviews: $('statInterviews'),
    statOffers: $('statOffers'),
    overviewList: $('overviewList'),
  };

  let lastExtracted = null;
  let lastSavedJobId = null;
  let saving = false;
  let reading = false;
  let savedSignature = '';

  /* ------------------------------ 状态提示 ------------------------------ */
  function setStatus(el, message, kind = '') {
    if (!el) return;
    el.textContent = message || '';
    if (kind) el.dataset.state = kind;
    else delete el.dataset.state;
  }

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ------------------------------ 表单读写 ------------------------------ */
  function collectForm() {
    return {
      title: (els.fieldTitle.value || '').trim(),
      company: (els.fieldCompany.value || '').trim(),
      location: (els.fieldLocation.value || '').trim(),
      salary: (els.fieldSalary.value || '').trim(),
      url: (els.fieldUrl.value || '').trim(),
      jdText: (els.fieldJd.value || '').trim(),
    };
  }

  function signatureOf(payload) {
    return [payload.title, payload.company, payload.location, payload.salary, payload.url, payload.jdText].join('\u0001');
  }

  function updateCharCount() {
    const len = (els.fieldJd.value || '').trim().length;
    els.jdCount.textContent = `${len} 字`;
  }

  function fillForm(data = {}) {
    els.fieldTitle.value = data.title || '';
    els.fieldCompany.value = data.company || '';
    els.fieldLocation.value = data.location || '';
    els.fieldSalary.value = data.salary || '';
    els.fieldUrl.value = data.url || '';
    els.fieldJd.value = data.jdText || '';
    updateCharCount();
    const warnings = Array.isArray(data.warnings) ? data.warnings.filter(Boolean) : [];
    if (warnings.length) {
      els.warnings.hidden = false;
      els.warnings.innerHTML = warnings.map((w) => `<div>· ${escapeHtml(w)}</div>`).join('');
    } else {
      els.warnings.hidden = true;
      els.warnings.textContent = '';
    }
    els.previewPanel.hidden = false;
  }

  function refreshSaveButton({ allowRetry = false } = {}) {
    const payload = collectForm();
    const hasJd = payload.jdText.length >= 10;
    if (!hasJd) {
      els.saveJobBtn.disabled = true;
      els.saveJobBtn.textContent = '保存到 JobFlow';
      return;
    }
    const unchanged = lastSavedJobId && savedSignature && signatureOf(payload) === savedSignature;
    if (unchanged) {
      els.saveJobBtn.disabled = true;
      els.saveJobBtn.textContent = '已保存 ✓';
      return;
    }
    els.saveJobBtn.disabled = false;
    els.saveJobBtn.textContent = allowRetry ? '重试保存' : '保存到 JobFlow';
  }

  function saveDraft() {
    if (!els.previewPanel || els.previewPanel.hidden) return;
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const draft = collectForm();
        draft.warnings = lastExtracted && Array.isArray(lastExtracted.warnings) ? lastExtracted.warnings : [];
        Promise.resolve(chrome.storage.local.set({ [DRAFT_KEY]: draft })).catch(() => {});
      }
    } catch {
      // 忽略草稿保存异常，不影响主流程
    }
  }

  async function loadDraft() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
      const result = await chrome.storage.local.get(DRAFT_KEY);
      const draft = result && result[DRAFT_KEY];
      if (draft && typeof draft === 'object' && (draft.title || draft.jdText)) {
        fillForm(draft);
        lastSavedJobId = null;
        savedSignature = '';
        refreshSaveButton();
        setStatus(els.readStatus, '已恢复上次读取/编辑的草稿，可重新点击「读取当前岗位」覆盖。', '');
      }
    } catch {
      // 忽略草稿恢复异常
    }
  }

  /* ------------------------------ 读取当前岗位 ------------------------------ */
  function assertChromeReady() {
    if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.scripting) {
      throw new Error('当前环境不支持 Chrome 扩展 API，请在 Chrome/Edge 扩展弹窗中使用');
    }
  }

  function isRestrictedUrl(url) {
    const value = String(url || '').toLowerCase();
    return !value ||
      value.startsWith('chrome://') ||
      value.startsWith('chrome-extension://') ||
      value.startsWith('edge://') ||
      value.startsWith('about:') ||
      value.startsWith('devtools://') ||
      value.startsWith('view-source:') ||
      value.startsWith('https://chromewebstore.google.com') ||
      value.startsWith('https://chrome.google.com/webstore');
  }

  async function readCurrentJob() {
    if (reading) return;
    reading = true;
    els.readJobBtn.disabled = true;
    els.readJobBtn.textContent = '读取中…';
    setStatus(els.readStatus, '正在读取当前页面可见的岗位信息…', '');
    setStatus(els.saveStatus, '', '');
    try {
      assertChromeReady();
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) throw new Error('未找到当前标签页');
      if (isRestrictedUrl(tab.url)) {
        throw new Error('当前页面不支持读取，请在招聘网站（如 BOSS 直聘）的岗位详情页使用');
      }
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['extract-job.js'],
      });
      const extraction = results && results[0] && results[0].result;
      if (!extraction || typeof extraction !== 'object') {
        throw new Error('未能从当前页面读取到岗位信息，请刷新页面或手动填写');
      }
      lastExtracted = extraction;
      lastSavedJobId = null;
      savedSignature = '';
      fillForm({
        title: extraction.title || '',
        company: extraction.company || '',
        location: extraction.location || '',
        salary: extraction.salary || '',
        url: extraction.url || tab.url || '',
        jdText: extraction.jdText || '',
        warnings: extraction.warnings || [],
      });
      els.savedResult.hidden = true;
      refreshSaveButton();
      saveDraft();
      const jdLen = (extraction.jdText || '').trim().length;
      if (jdLen < 10 && !(extraction.title || '').trim()) {
        setStatus(els.readStatus, '未能完整识别岗位信息，请在下方手动补全后保存。', 'warn');
      } else {
        setStatus(els.readStatus, `已读取：${extraction.title || '（未识别标题）'}${extraction.company ? ` @ ${extraction.company}` : ''}，JD ${jdLen} 字。请核对后点击「保存到 JobFlow」。`, 'ok');
      }
    } catch (err) {
      const message = (err && err.message) || '读取失败';
      setStatus(els.readStatus, `读取失败：${message}`, 'error');
    } finally {
      reading = false;
      els.readJobBtn.disabled = false;
      els.readJobBtn.textContent = '再读一次';
    }
  }

  /* ------------------------------ 保存到 JobFlow ------------------------------ */
  async function saveToJobFlow() {
    if (saving) return;
    const payload = collectForm();
    if (payload.jdText.length < 10) {
      setStatus(els.saveStatus, '请先读取或粘贴岗位描述（JD 至少 10 个字）后再保存。', 'error');
      els.fieldJd.focus();
      return;
    }
    if (!payload.title) {
      setStatus(els.saveStatus, '请填写岗位名称后再保存。', 'error');
      els.fieldTitle.focus();
      return;
    }
    saving = true;
    els.saveJobBtn.disabled = true;
    els.saveJobBtn.textContent = '保存中…';
    setStatus(els.saveStatus, '正在保存到本机 JobFlow…', '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${API_BASE}/api/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          jdText: payload.jdText,
          title: payload.title,
          company: payload.company,
          location: payload.location,
          salary: payload.salary,
          url: payload.url,
          source: 'extension',
        }),
        signal: controller.signal,
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res.ok) {
        const message = (data && data.error && data.error.message) || `保存失败（HTTP ${res.status}）`;
        throw new Error(message);
      }
      const job = data && data.job ? data.job : null;
      const savedId = job && job.id ? job.id : '';
      lastSavedJobId = savedId || 'saved';
      savedSignature = signatureOf(payload);
      els.saveStatus.dataset.state = 'ok';
      els.saveStatus.textContent = `已保存到本机 JobFlow：${(job && job.company) || payload.company || '目标公司'} · ${(job && job.title) || payload.title}。`;
      els.savedResult.hidden = false;
      els.savedText.textContent = '岗位已加入岗位中心，可在工作台继续做匹配分析、生成定制简历与投递记录。';
      els.openSavedJobBtn.hidden = !savedId;
      els.openSavedJobBtn.dataset.jobId = savedId;
      els.savedResult.dataset.jobId = savedId;
      refreshSaveButton();
      saveDraft();
      loadOverview();
    } catch (err) {
      const aborted = err && err.name === 'AbortError';
      const message = aborted ? '连接本机 JobFlow 超时' : ((err && err.message) || '网络错误');
      setStatus(els.saveStatus, `保存失败：${message}。请确认已在本机运行 npm start（${API_BASE}），然后点击「重试保存」。`, 'error');
      refreshSaveButton({ allowRetry: true });
      if (!els.saveJobBtn.disabled) els.saveJobBtn.textContent = '重试保存';
    } finally {
      clearTimeout(timer);
      saving = false;
    }
  }

  function clearForm() {
    fillForm({});
    els.previewPanel.hidden = true;
    lastExtracted = null;
    lastSavedJobId = null;
    savedSignature = '';
    setStatus(els.saveStatus, '', '');
    setStatus(els.readStatus, '已清空草稿。在岗位详情页点击「读取当前岗位」开始。', '');
    els.savedResult.hidden = true;
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        Promise.resolve(chrome.storage.local.remove(DRAFT_KEY)).catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  /* ------------------------------ 本机投递概况 ------------------------------ */
  function openWorkbench(hash) {
    const url = `${API_BASE}/${hash || '#/dashboard'}`;
    try {
      if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) {
        chrome.tabs.create({ url });
        return;
      }
    } catch {
      // fallthrough
    }
    window.open(url, '_blank', 'noopener');
  }

  function renderOverview(state) {
    const jobs = Array.isArray(state.jobs) ? state.jobs : [];
    const apps = Array.isArray(state.applications) ? state.applications : [];
    const jobById = new Map(jobs.map((job) => [job.id, job]));
    els.statJobs.textContent = String(jobs.length);
    els.statApps.textContent = String(apps.length);
    els.statInterviews.textContent = String(apps.filter((a) => a.stage === 'interviewing').length);
    els.statOffers.textContent = String(apps.filter((a) => a.stage === 'offer').length);
    els.overviewStats.hidden = false;
    const sorted = apps.slice().sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
    if (!sorted.length) {
      els.overviewList.hidden = false;
      els.overviewList.innerHTML = '<li><span class="app-title">还没有投递记录，先保存岗位并在工作台创建投递吧。</span></li>';
      return;
    }
    els.overviewList.hidden = false;
    els.overviewList.innerHTML = sorted.slice(0, 6).map((app) => {
      const job = jobById.get(app.jobId) || {};
      const title = job.title || '已删除/未知岗位';
      const company = job.company || '';
      const stage = STAGE_LABELS[app.stage] || app.stage || '待投递';
      const nextInterview = Array.isArray(app.interviews) && app.interviews.length
        ? app.interviews[app.interviews.length - 1]
        : null;
      const sub = [company, nextInterview && nextInterview.round ? `${nextInterview.round}` : ''].filter(Boolean).join(' · ');
      return `<li><span class="app-title">${escapeHtml(title)}${sub ? `<small>${escapeHtml(sub)}</small>` : ''}</span><span class="badge" data-stage="${escapeHtml(app.stage || 'todo')}">${escapeHtml(stage)}</span></li>`;
    }).join('');
  }

  async function loadOverview() {
    els.refreshOverviewBtn.disabled = true;
    setStatus(els.overviewStatus, '正在读取本机工作台数据…', '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(`${API_BASE}/api/state`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const state = await res.json();
      renderOverview(state || {});
      const mode = state && state.ai && state.ai.mode === 'live' ? 'AI 已连接' : '模拟 AI 模式';
      setStatus(els.overviewStatus, `已连接本机工作台（${mode}）`, 'ok');
    } catch (err) {
      const aborted = err && err.name === 'AbortError';
      els.overviewStats.hidden = true;
      els.overviewList.hidden = true;
      setStatus(
        els.overviewStatus,
        aborted
          ? `连接本机工作台超时，请确认已运行 npm start（${API_BASE}）。`
          : `未检测到本机 JobFlow 服务（${API_BASE}）。请先在项目目录运行 npm start 后点击「刷新」。`,
        'warn'
      );
    } finally {
      clearTimeout(timer);
      els.refreshOverviewBtn.disabled = false;
    }
  }

  /* ------------------------------ 事件绑定 ------------------------------ */
  els.readJobBtn.addEventListener('click', readCurrentJob);
  els.saveJobBtn.addEventListener('click', saveToJobFlow);
  els.clearJobBtn.addEventListener('click', clearForm);
  els.refreshOverviewBtn.addEventListener('click', loadOverview);
  els.openSavedJobBtn.addEventListener('click', () => {
    const jobId = els.savedResult.dataset.jobId || '';
    openWorkbench(jobId ? `#/jobs?id=${encodeURIComponent(jobId)}` : '#/jobs');
  });
  els.openJobsBtn.addEventListener('click', () => openWorkbench('#/jobs'));
  document.querySelectorAll('[data-open-hash]').forEach((btn) => {
    btn.addEventListener('click', () => openWorkbench(btn.getAttribute('data-open-hash')));
  });

  ['fieldTitle', 'fieldCompany', 'fieldLocation', 'fieldSalary', 'fieldUrl', 'fieldJd'].forEach((id) => {
    const el = els[id];
    if (!el) return;
    el.addEventListener('input', () => {
      updateCharCount();
      if (els.savedResult && !els.savedResult.hidden) els.savedResult.hidden = true;
      if (els.saveStatus.dataset.state === 'error') setStatus(els.saveStatus, '', '');
      refreshSaveButton();
      saveDraft();
    });
  });

  loadDraft().finally(() => {
    refreshSaveButton();
    loadOverview();
  });
})();

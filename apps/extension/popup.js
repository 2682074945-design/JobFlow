// JobFlow 岗位采集助手 v2.1.0 — popup 逻辑（零构建原生 JS）
// 约定：只在用户点击按钮时读取当前页；保存前可编辑确认；不接触 API Key；不自动发送消息或投递。
// 工作台地址可配置（默认 http://127.0.0.1:4173，保存于 chrome.storage.local 的 workbenchBase），支持任意本机端口（如 4180）。
(() => {
  'use strict';

  const DEFAULT_BASE = 'http://127.0.0.1:4173';
  const BASE_KEY = 'workbenchBase';
  const DRAFT_KEY = 'jobflow-ext-draft-v2';
  const RECENT_LIMIT = 5;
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
    settingsToggleBtn: $('settingsToggleBtn'),
    settingsPanel: $('settingsPanel'),
    closeSettingsBtn: $('closeSettingsBtn'),
    workbenchBase: $('workbenchBase'),
    saveBaseBtn: $('saveBaseBtn'),
    resetBaseBtn: $('resetBaseBtn'),
    settingsStatus: $('settingsStatus'),
    workbenchUrlText: $('workbenchUrlText'),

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
    recentJobsSection: $('recentJobsSection'),
    recentJobsList: $('recentJobsList'),
    overviewAppsSection: $('overviewAppsSection'),
    overviewList: $('overviewList'),
  };

  let workbenchBase = DEFAULT_BASE;
  let lastExtracted = null;
  let lastSavedJobId = null;
  let saving = false;
  let savingBase = false;
  let reading = false;
  let savedSignature = '';
  let loadSeq = 0;

  /* ------------------------------ 基础工具 ------------------------------ */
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

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function fmtShortDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getMonth() + 1}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function isAbortError(err) {
    return Boolean(err && (err.name === 'AbortError' || err.code === 20));
  }

  /* ------------------------------ 扩展存储 ------------------------------ */
  function hasStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  async function storageGet(key) {
    if (!hasStorage()) return {};
    try {
      const result = await chrome.storage.local.get(key);
      return result && typeof result === 'object' ? result : {};
    } catch {
      return {};
    }
  }

  async function storageSet(obj) {
    if (!hasStorage()) return false;
    try {
      await chrome.storage.local.set(obj);
      return true;
    } catch {
      return false;
    }
  }

  async function storageRemove(key) {
    if (!hasStorage()) return false;
    try {
      await chrome.storage.local.remove(key);
      return true;
    } catch {
      return false;
    }
  }

  /* ------------------------------ 工作台地址配置 ------------------------------ */
  function normalizeBase(input) {
    const raw = String(input === undefined || input === null ? '' : input).trim();
    if (!raw) {
      return { ok: false, message: '请输入本地工作台地址，例如 http://127.0.0.1:4173 或 http://127.0.0.1:4180' };
    }
    if (/\s/.test(raw)) {
      return { ok: false, message: '地址不能包含空格，请输入如 http://127.0.0.1:4173 或 http://127.0.0.1:4180' };
    }
    let url;
    try {
      url = new URL(raw);
    } catch {
      return { ok: false, message: '地址格式不正确，请输入以 http:// 或 https:// 开头的地址，例如 http://127.0.0.1:4173 或 http://127.0.0.1:4180' };
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { ok: false, message: '仅支持 http:// 或 https:// 地址，不能使用其他协议；例如 http://127.0.0.1:4173 或 http://127.0.0.1:4180' };
    }
    if (!url.hostname) {
      return { ok: false, message: '地址缺少主机名，请输入如 http://127.0.0.1:4173 或 http://localhost:4180' };
    }
    if (url.username || url.password) {
      return { ok: false, message: '工作台地址中不要包含用户名或密码，请输入如 http://127.0.0.1:4173' };
    }
    if (url.search || url.hash) {
      return { ok: false, message: '工作台地址中不要包含 ? 或 #，请输入如 http://127.0.0.1:4173 的纯地址' };
    }
    const pathPart = url.pathname && url.pathname !== '/' ? url.pathname.replace(/\/+$/, '') : '';
    const base = `${url.protocol}//${url.host}${pathPart}`;
    return { ok: true, base };
  }

  function applyBaseToUi() {
    if (els.workbenchUrlText) els.workbenchUrlText.textContent = `${workbenchBase}/`;
    if (els.workbenchBase && document.activeElement !== els.workbenchBase) {
      els.workbenchBase.value = workbenchBase;
    }
  }

  async function loadWorkbenchBase() {
    const stored = await storageGet(BASE_KEY);
    const raw = stored && stored[BASE_KEY];
    if (typeof raw === 'string') {
      const checked = normalizeBase(raw);
      if (checked.ok) workbenchBase = checked.base;
    }
    if (els.workbenchBase) els.workbenchBase.value = workbenchBase;
    applyBaseToUi();
  }

  function setSettingsOpen(open) {
    const next = Boolean(open);
    if (els.settingsPanel) els.settingsPanel.hidden = !next;
    if (els.settingsToggleBtn) {
      els.settingsToggleBtn.setAttribute('aria-expanded', next ? 'true' : 'false');
      els.settingsToggleBtn.classList.toggle('active', next);
    }
    if (next) {
      if (els.workbenchBase) {
        els.workbenchBase.value = workbenchBase;
        if (typeof els.workbenchBase.focus === 'function') els.workbenchBase.focus();
      }
      setStatus(els.settingsStatus, '', '');
    }
  }

  async function saveWorkbenchBase() {
    if (savingBase || !els.workbenchBase) return;
    const checked = normalizeBase(els.workbenchBase.value);
    if (!checked.ok) {
      setStatus(els.settingsStatus, checked.message, 'error');
      return;
    }
    savingBase = true;
    if (els.saveBaseBtn) els.saveBaseBtn.disabled = true;
    try {
      const previous = workbenchBase;
      workbenchBase = checked.base;
      els.workbenchBase.value = workbenchBase;
      applyBaseToUi();
      const persisted = await storageSet({ [BASE_KEY]: workbenchBase });
      const baseChanged = previous !== workbenchBase;
      if (baseChanged) {
        lastSavedJobId = null;
        savedSignature = '';
        if (els.savedResult) els.savedResult.hidden = true;
        if (els.saveStatus && els.saveStatus.dataset.state === 'error') setStatus(els.saveStatus, '', '');
        refreshSaveButton();
      }
      setStatus(els.settingsStatus, `已保存工作台地址：${workbenchBase}，正在重新检测连接…`, '');
      const ok = await loadWorkbench();
      if (ok) {
        setStatus(els.settingsStatus, `已保存并连接成功：${workbenchBase}${persisted ? '' : '（存储不可用，仅本次打开有效）'}`, 'ok');
      } else {
        setStatus(els.settingsStatus, `已保存地址：${workbenchBase}，但暂未连接成功；请确认服务已启动或检查端口（见下方连接状态，可再次修改后保存）。`, 'warn');
      }
    } finally {
      savingBase = false;
      if (els.saveBaseBtn) els.saveBaseBtn.disabled = false;
    }
  }

  async function resetWorkbenchBase() {
    if (els.workbenchBase) els.workbenchBase.value = DEFAULT_BASE;
    await saveWorkbenchBase();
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
    if (!els.jdCount) return;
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
    if (!els.saveJobBtn || !els.fieldJd) return;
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
      const draft = collectForm();
      draft.warnings = lastExtracted && Array.isArray(lastExtracted.warnings) ? lastExtracted.warnings : [];
      storageSet({ [DRAFT_KEY]: draft });
    } catch {
      // 忽略草稿保存异常，不影响主流程
    }
  }

  async function loadDraft() {
    try {
      const result = await storageGet(DRAFT_KEY);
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

  function friendlyReadError(err) {
    const raw = String((err && err.message) || '读取失败');
    if (/cannot access|not allowed|permission|gallery|chrome:\/\/|edge:\/\/|receiving end|missing host|无法访问|cannot be scripted/i.test(raw)) {
      return '当前页面不在可读取范围内（可能是浏览器内置页面、扩展商店或未授权访问的页面），请打开招聘网站（如 BOSS 直聘）的岗位详情页后重试。';
    }
    return raw;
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
        throw new Error('当前页面不支持读取（浏览器内置页面或未授权访问的页面），请在招聘网站（如 BOSS 直聘）的岗位详情页使用「读取当前岗位」');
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
      setStatus(els.readStatus, `读取失败：${friendlyReadError(err)}`, 'error');
    } finally {
      reading = false;
      els.readJobBtn.disabled = false;
      els.readJobBtn.textContent = '再读一次';
    }
  }

  /* ------------------------------ 保存到本地工作台 ------------------------------ */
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
    const base = workbenchBase;
    saving = true;
    els.saveJobBtn.disabled = true;
    els.saveJobBtn.textContent = '保存中…';
    setStatus(els.saveStatus, `正在保存到本地工作台（${base}）…`, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(`${base}/api/jobs`, {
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
      const text = await response.text().catch(() => '');
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!response.ok) {
        const serverMessage = (data && data.error && data.error.message) || `请求失败（HTTP ${response.status}）`;
        const err = new Error(serverMessage);
        err.kind = 'http';
        err.status = response.status;
        throw err;
      }
      const job = data && data.job ? data.job : null;
      if (!job || !job.id) {
        const err = new Error('invalid');
        err.kind = 'invalid';
        throw err;
      }
      const savedId = job.id;
      const savedTitle = job.title || payload.title;
      const savedCompany = job.company || payload.company || '';
      lastSavedJobId = savedId;
      savedSignature = signatureOf(payload);
      els.saveStatus.dataset.state = 'ok';
      els.saveStatus.textContent = `已保存到本地工作台（${base}）：${savedCompany ? `${savedCompany} · ` : ''}${savedTitle}。`;
      els.savedResult.hidden = false;
      els.savedText.textContent = `岗位「${savedTitle}」已加入工作台岗位中心（来源：浏览器扩展），可继续做匹配分析、生成定制简历与投递记录。`;
      els.openSavedJobBtn.hidden = false;
      els.openSavedJobBtn.dataset.jobId = savedId;
      els.savedResult.dataset.jobId = savedId;
      refreshSaveButton();
      saveDraft();
      loadWorkbench();
    } catch (err) {
      const hintBase = '请确认已在本地运行 npm start；默认地址为 http://127.0.0.1:4173，如果你使用了其他端口（如 4180）或地址不对，请点右上角「设置」修改工作台地址，然后点击「重试保存」。';
      let message;
      if (err && err.kind === 'http') {
        message = `保存失败（HTTP ${err.status}）：${err.message}。当前工作台地址：${base}；如地址或端口不正确请点右上角「设置」修改，或确认本地服务正常后点击「重试保存」。`;
      } else if (err && err.kind === 'invalid') {
        message = `保存失败：该地址（${base}）返回的不是 JobFlow 工作台的保存结果，可能端口或地址填错了。${hintBase}`;
      } else if (isAbortError(err)) {
        message = `保存失败：连接本地工作台超时（${base}）。${hintBase}`;
      } else {
        message = `保存失败：无法连接本地工作台（${base}）。${hintBase}`;
      }
      setStatus(els.saveStatus, message, 'error');
      els.saveJobBtn.disabled = false;
      els.saveJobBtn.textContent = '重试保存';
      loadWorkbench();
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
    if (!hasStorage()) return;
    storageRemove(DRAFT_KEY);
  }

  /* ------------------------------ 工作台连接与联动概况 ------------------------------ */
  function openWorkbench(hash) {
    const suffix = hash || '#/dashboard';
    const url = `${workbenchBase}/${suffix}`;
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

  async function requestJson(url, options = {}, timeoutMs = 4500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      const text = await res.text().catch(() => '');
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      return { ok: res.ok, status: res.status, data, text };
    } finally {
      clearTimeout(timer);
    }
  }

  function connectionErrorMessage(base, kind, detail) {
    const hint = '请确认已在本地运行 npm start；默认地址为 http://127.0.0.1:4173，如果你使用了其他端口（如 4180）或地址不对，请点右上角「设置」修改工作台地址后点击「刷新」。';
    if (kind === 'timeout') return `连接本地工作台超时（${base}）。${hint}`;
    if (kind === 'http') {
      return `本地工作台返回错误（HTTP ${detail}）：${base}。请确认地址与端口是否正确，可在右上角「设置」修改工作台地址后点击「刷新」。`;
    }
    if (kind === 'invalid') return `该地址（${base}）返回的不是 JobFlow 工作台数据，可能地址或端口填错了。${hint}`;
    return `无法连接本地工作台（${base}）。${hint}`;
  }

  function hideOverviewData() {
    if (els.overviewStats) els.overviewStats.hidden = true;
    if (els.recentJobsSection) els.recentJobsSection.hidden = true;
    if (els.overviewAppsSection) els.overviewAppsSection.hidden = true;
  }

  function renderOverview(state) {
    const jobs = Array.isArray(state.jobs) ? state.jobs : [];
    const apps = Array.isArray(state.applications) ? state.applications : [];
    const jobById = new Map();
    for (const job of jobs) {
      if (job && job.id) jobById.set(job.id, job);
    }
    if (els.statJobs) els.statJobs.textContent = String(jobs.length);
    if (els.statApps) els.statApps.textContent = String(apps.length);
    if (els.statInterviews) els.statInterviews.textContent = String(apps.filter((a) => a && a.stage === 'interviewing').length);
    if (els.statOffers) els.statOffers.textContent = String(apps.filter((a) => a && a.stage === 'offer').length);
    if (els.overviewStats) els.overviewStats.hidden = false;

    // 最近从插件保存的岗位：jobs.filter(source === 'extension') 按 createdAt 倒序，最多 5 条
    const extensionJobs = jobs
      .filter((job) => job && job.source === 'extension')
      .slice()
      .sort((a, b) => String(b.createdAt || b.updatedAt || '').localeCompare(String(a.createdAt || a.updatedAt || '')))
      .slice(0, RECENT_LIMIT);
    if (els.recentJobsSection) els.recentJobsSection.hidden = false;
    if (els.recentJobsList) {
      if (!extensionJobs.length) {
        els.recentJobsList.innerHTML = '<li class="recent-empty">还没有从插件保存的岗位。在招聘网站岗位页点击「读取当前岗位」并保存后会显示在这里。</li>';
      } else {
        els.recentJobsList.innerHTML = extensionJobs.map((job) => {
          const title = job.title || '未命名岗位';
          const meta = [job.company || '', job.location || '', fmtShortDate(job.createdAt || job.updatedAt)].filter(Boolean).join(' · ');
          return `<li><button type="button" class="recent-job" data-job-id="${escapeHtml(job.id)}" data-testid="recent-job-item" aria-label="在工作台查看岗位：${escapeHtml(title)}"><span class="recent-job-main"><strong class="recent-job-title">${escapeHtml(title)}</strong><small>${escapeHtml(meta || '浏览器扩展')}</small></span><span class="recent-job-arrow" aria-hidden="true">查看 →</span></button></li>`;
        }).join('');
      }
    }

    // 最近投递
    if (els.overviewAppsSection) els.overviewAppsSection.hidden = false;
    if (els.overviewList) {
      const sorted = apps.slice().sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
      if (!sorted.length) {
        els.overviewList.innerHTML = '<li class="recent-empty">还没有投递记录，先保存岗位并在工作台创建投递吧。</li>';
      } else {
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
    }
  }

  async function loadWorkbench() {
    const seq = ++loadSeq;
    const base = workbenchBase;
    if (els.refreshOverviewBtn) els.refreshOverviewBtn.disabled = true;
    setStatus(els.overviewStatus, `正在连接本地工作台（${base}）…`, '');
    if (els.overviewStatus) els.overviewStatus.dataset.mode = '';
    try {
      const [healthRes, stateRes] = await Promise.all([
        requestJson(`${base}/api/health`, { headers: { Accept: 'application/json' } }, 4000),
        requestJson(`${base}/api/state`, { headers: { Accept: 'application/json' } }, 5000),
      ]);
      if (seq !== loadSeq) return false;
      if (!healthRes.ok) {
        const err = new Error('http');
        err.kind = 'http';
        const detail = healthRes.data && healthRes.data.error && healthRes.data.error.message
          ? `${healthRes.status}：${healthRes.data.error.message}`
          : String(healthRes.status);
        err.detail = detail;
        throw err;
      }
      if (!healthRes.data || typeof healthRes.data !== 'object' || healthRes.data.ok !== true) {
        const err = new Error('invalid');
        err.kind = 'invalid';
        throw err;
      }
      if (!stateRes.ok) {
        const err = new Error('http');
        err.kind = 'http';
        err.detail = String(stateRes.status);
        throw err;
      }
      if (!stateRes.data || typeof stateRes.data !== 'object' || (!Array.isArray(stateRes.data.jobs) && !Array.isArray(stateRes.data.applications))) {
        const err = new Error('invalid');
        err.kind = 'invalid';
        throw err;
      }
      const health = healthRes.data;
      const state = stateRes.data;
      const ai = health.ai && typeof health.ai === 'object'
        ? health.ai
        : (state.ai && typeof state.ai === 'object' ? state.ai : (state.settings || {}));
      const aiMode = ai.mode === 'live' ? 'live' : 'mock';
      const version = health.version ? ` · v${health.version}` : '';
      const modeText = aiMode === 'live'
        ? `已连接 AI 模型${ai.textModel ? `（${ai.textModel}）` : ''}`
        : '模拟模式（未配置 API Key）';
      renderOverview(state);
      setStatus(els.overviewStatus, `已连接本地工作台（${base}${version}）· ${modeText}`, 'ok');
      if (els.overviewStatus) els.overviewStatus.dataset.mode = aiMode;
      return true;
    } catch (err) {
      if (seq !== loadSeq) return false;
      hideOverviewData();
      let message;
      if (isAbortError(err)) message = connectionErrorMessage(base, 'timeout');
      else if (err && err.kind === 'http') message = connectionErrorMessage(base, 'http', err.detail);
      else if (err && err.kind === 'invalid') message = connectionErrorMessage(base, 'invalid');
      else message = connectionErrorMessage(base, 'network');
      setStatus(els.overviewStatus, message, 'error');
      if (els.overviewStatus) els.overviewStatus.dataset.mode = '';
      return false;
    } finally {
      if (seq === loadSeq && els.refreshOverviewBtn) els.refreshOverviewBtn.disabled = false;
    }
  }

  /* ------------------------------ 事件绑定 ------------------------------ */
  if (els.settingsToggleBtn) {
    els.settingsToggleBtn.addEventListener('click', () => {
      const isOpen = els.settingsPanel && !els.settingsPanel.hidden;
      setSettingsOpen(!isOpen);
    });
  }
  if (els.closeSettingsBtn) {
    els.closeSettingsBtn.addEventListener('click', () => setSettingsOpen(false));
  }
  if (els.saveBaseBtn) els.saveBaseBtn.addEventListener('click', saveWorkbenchBase);
  if (els.resetBaseBtn) els.resetBaseBtn.addEventListener('click', resetWorkbenchBase);
  if (els.workbenchBase) {
    els.workbenchBase.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        saveWorkbenchBase();
      }
    });
    els.workbenchBase.addEventListener('input', () => {
      if (els.settingsStatus && els.settingsStatus.dataset.state === 'error') setStatus(els.settingsStatus, '', '');
    });
  }

  if (els.readJobBtn) els.readJobBtn.addEventListener('click', readCurrentJob);
  if (els.saveJobBtn) els.saveJobBtn.addEventListener('click', saveToJobFlow);
  if (els.clearJobBtn) els.clearJobBtn.addEventListener('click', clearForm);
  if (els.refreshOverviewBtn) els.refreshOverviewBtn.addEventListener('click', loadWorkbench);
  if (els.openSavedJobBtn) {
    els.openSavedJobBtn.addEventListener('click', () => {
      const jobId = els.openSavedJobBtn.dataset.jobId || els.savedResult.dataset.jobId || '';
      openWorkbench(jobId ? `#/jobs?id=${encodeURIComponent(jobId)}` : '#/jobs');
    });
  }
  if (els.openJobsBtn) els.openJobsBtn.addEventListener('click', () => openWorkbench('#/jobs'));
  if (els.recentJobsList) {
    els.recentJobsList.addEventListener('click', (event) => {
      const target = event.target && event.target.closest ? event.target.closest('[data-job-id]') : null;
      if (!target) return;
      const jobId = target.getAttribute('data-job-id') || '';
      if (jobId) openWorkbench(`#/jobs?id=${encodeURIComponent(jobId)}`);
    });
  }
  document.querySelectorAll('[data-open-hash]').forEach((btn) => {
    btn.addEventListener('click', () => openWorkbench(btn.getAttribute('data-open-hash')));
  });

  ['fieldTitle', 'fieldCompany', 'fieldLocation', 'fieldSalary', 'fieldUrl', 'fieldJd'].forEach((id) => {
    const el = els[id];
    if (!el) return;
    el.addEventListener('input', () => {
      updateCharCount();
      if (els.savedResult && !els.savedResult.hidden) els.savedResult.hidden = true;
      if (els.saveStatus && els.saveStatus.dataset.state === 'error') setStatus(els.saveStatus, '', '');
      refreshSaveButton();
      saveDraft();
    });
  });

  async function init() {
    await loadWorkbenchBase();
    await loadDraft();
    refreshSaveButton();
    await loadWorkbench();
  }

  init();
})();

// JobFlow 岗位采集助手 v2.2.0 — popup 逻辑（零构建原生 JS）
// 约定：只在用户点击按钮时读取当前页；保存前可编辑确认；不接触/保存/展示 API Key；不自动发送消息、投递或绕过站点限制。
// 工作台地址可配置（默认 http://127.0.0.1:4173，保存于 chrome.storage.local 的 workbenchBase），支持任意本机端口（如 4180）；
// 自动连接、断线重连与状态刷新；话术等 AI 能力通过本地工作台 API 代理生成（密钥只保留在工作台）。
(() => {
  'use strict';

  const DEFAULT_BASE = 'http://127.0.0.1:4173';
  const BASE_KEY = 'workbenchBase';
  const DRAFT_KEY = 'jobflow-ext-draft-v2';
  const RECENT_LIMIT = 5;
  const RECONNECT_BASE_MS = 1500;
  const RECONNECT_MAX_MS = 10000;
  const HEALTH_POLL_MS = 5000;
  const GREETING_TIMEOUT_MS = 30000;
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
    jdQualityHint: $('jdQualityHint'),
    saveJobBtn: $('saveJobBtn'),
    clearJobBtn: $('clearJobBtn'),
    saveStatus: $('saveStatus'),
    savedResult: $('savedResult'),
    savedText: $('savedText'),
    openSavedJobBtn: $('openSavedJobBtn'),
    generateGreetingBtn: $('generateGreetingBtn'),
    openJobsBtn: $('openJobsBtn'),

    greetingSection: $('greetingSection'),
    closeGreetingBtn: $('closeGreetingBtn'),
    greetingJobLabel: $('greetingJobLabel'),
    greetingStatus: $('greetingStatus'),
    greetingText: $('greetingText'),
    greetingTips: $('greetingTips'),
    greetingModeNote: $('greetingModeNote'),
    copyGreetingBtn: $('copyGreetingBtn'),
    regenerateGreetingBtn: $('regenerateGreetingBtn'),

    refreshOverviewBtn: $('refreshOverviewBtn'),
    overviewStatus: $('overviewStatus'),
    apiStatus: $('apiStatus'),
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
  let lastExtractionMeta = { isTruncated: false, missingRequirements: false };
  let jdManuallyEdited = false;
  let lastSavedJob = null;
  let lastSavedJobId = null;
  let activeGreetingJob = null;
  let lastAiStatus = null;
  let saving = false;
  let savingBase = false;
  let reading = false;
  let generatingGreeting = false;
  let savedSignature = '';
  let loadSeq = 0;
  let reconnectDelay = RECONNECT_BASE_MS;
  let reconnectTimer = null;
  let pollTimer = null;
  let initialized = false;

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

  function normText(value) {
    return String(value === undefined || value === null ? '' : value).trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function normalizeJobUrl(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return value.toLowerCase();
      const pathname = url.pathname.replace(/\/+$/, '') || '/';
      return `${url.protocol}//${url.host.toLowerCase()}${pathname}`.toLowerCase();
    } catch {
      return value.toLowerCase();
    }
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

  /* ------------------------------ 工作台地址配置（可信本机地址） ------------------------------ */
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

  function isLoopbackBase(base) {
    try {
      const host = new URL(base).hostname.toLowerCase();
      return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    } catch {
      return false;
    }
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

  function resetSavedStateForBaseChange() {
    lastSavedJobId = null;
    lastSavedJob = null;
    savedSignature = '';
    if (els.savedResult) els.savedResult.hidden = true;
    if (els.saveStatus && els.saveStatus.dataset.state === 'error') setStatus(els.saveStatus, '', '');
    hideGreetingSection(true);
    refreshSaveButton();
  }

  function applyExternalBase(nextBase, rawValue) {
    workbenchBase = nextBase;
    if (typeof rawValue !== 'string' || rawValue !== nextBase) {
      storageSet({ [BASE_KEY]: nextBase });
    }
    if (els.workbenchBase) els.workbenchBase.value = workbenchBase;
    applyBaseToUi();
    resetSavedStateForBaseChange();
    setStatus(els.settingsStatus, `检测到工作台地址已更新为 ${workbenchBase}，正在自动重新检测连接…`, '');
    reconnectDelay = RECONNECT_BASE_MS;
    loadWorkbench({ reason: 'base-change' });
  }

  function registerStorageChangeListener() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged ||
        typeof chrome.storage.onChanged.addListener !== 'function') return;
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName && areaName !== 'local') return;
        if (!changes || !Object.prototype.hasOwnProperty.call(changes, BASE_KEY)) return;
        const raw = changes[BASE_KEY] ? changes[BASE_KEY].newValue : undefined;
        const checked = normalizeBase(raw === undefined || raw === null || raw === '' ? DEFAULT_BASE : raw);
        if (!checked.ok) return;
        if (checked.base === workbenchBase) {
          applyBaseToUi();
          return;
        }
        applyExternalBase(checked.base, raw);
      });
    } catch {
      // 忽略监听注册异常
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
      if (previous !== workbenchBase) {
        resetSavedStateForBaseChange();
      }
      reconnectDelay = RECONNECT_BASE_MS;
      setStatus(els.settingsStatus, `已保存工作台地址：${workbenchBase}，正在重新检测连接…`, '');
      const ok = await loadWorkbench({ reason: 'base-change' });
      if (ok) {
        const trustNote = isLoopbackBase(workbenchBase) ? '' : '（当前为非本机回环地址，请确认可信且已在 manifest 中授权）';
        setStatus(els.settingsStatus, `已保存并连接成功：${workbenchBase}${trustNote}${persisted ? '' : '（存储不可用，仅本次打开有效）'}`, 'ok');
      } else {
        const trustNote = isLoopbackBase(workbenchBase) ? '' : '（当前为非本机回环地址，请确认可信且已在 manifest 中授权）';
        setStatus(els.settingsStatus, `已保存地址：${workbenchBase}${trustNote}，但暂未连接成功；请确认服务已启动或检查端口（会自动重试，也可再次修改后保存）。`, 'warn');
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

  /* ------------------------------ JD 完整性检查 ------------------------------ */
  function evaluateJdQuality(rawText, meta, manuallyEdited) {
    const text = String(rawText || '').trim();
    const len = Array.from(text).length;
    if (!len) {
      return { ok: false, state: 'error', code: 'JD_EMPTY', message: 'JD 为空：请点击「读取当前岗位」或手动粘贴岗位描述后再保存。' };
    }
    if (len < 40) {
      return { ok: false, state: 'error', code: 'JD_TOO_SHORT', message: `JD 不完整：当前仅 ${len} 字，请补充岗位职责与任职要求（至少 40 字）后再保存。` };
    }
    if (!manuallyEdited && meta && meta.isTruncated) {
      return { ok: false, state: 'warn', code: 'JD_TRUNCATED', message: 'JD 可能不完整：职位描述可能被网站截断或只显示了摘要。请登录后重新读取，或在下方手动补全 JD 与任职要求（编辑后会重新检查）。' };
    }
    if (!manuallyEdited && meta && meta.missingRequirements && len < 160) {
      return { ok: false, state: 'warn', code: 'JD_MISSING_REQUIREMENTS', message: 'JD 可能不完整：未识别到「任职要求 / 岗位要求」等关键内容，请核对并补充后再保存（编辑后会重新检查）。' };
    }
    if (!/(岗位职责|工作职责|职位描述|工作内容|岗位描述|负责|参与|推动|主导)/.test(text) && len < 80) {
      return { ok: false, state: 'warn', code: 'JD_UNSTRUCTURED', message: 'JD 内容偏简单：未识别到明确的职责描述，请补充岗位职责与任职要求后再保存。' };
    }
    return { ok: true, state: 'ok', code: 'OK', message: `JD 完整性检查通过（${len} 字），可同步到本地工作台。` };
  }

  function updateJdQualityUi() {
    const payload = collectForm();
    const result = evaluateJdQuality(payload.jdText, lastExtractionMeta, jdManuallyEdited);
    if (els.jdQualityHint) {
      els.jdQualityHint.hidden = false;
      els.jdQualityHint.dataset.state = result.state;
      els.jdQualityHint.dataset.code = result.code || 'OK';
      els.jdQualityHint.textContent = result.message;
    }
    return result;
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
    updateJdQualityUi();
  }

  function refreshSaveButton({ allowRetry = false } = {}) {
    if (!els.saveJobBtn || !els.fieldJd) return;
    const payload = collectForm();
    const quality = evaluateJdQuality(payload.jdText, lastExtractionMeta, jdManuallyEdited);
    if (!quality.ok) {
      els.saveJobBtn.disabled = true;
      els.saveJobBtn.textContent = quality.code === 'JD_EMPTY' || quality.code === 'JD_TOO_SHORT' ? '请先补全 JD' : '请补充 JD 后保存';
      return;
    }
    if (!payload.title) {
      els.saveJobBtn.disabled = true;
      els.saveJobBtn.textContent = '请填写岗位名称';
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
      draft.meta = {
        isTruncated: Boolean(lastExtractionMeta.isTruncated),
        missingRequirements: Boolean(lastExtractionMeta.missingRequirements),
      };
      draft.jdManuallyEdited = Boolean(jdManuallyEdited);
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
        lastExtractionMeta = draft.meta && typeof draft.meta === 'object'
          ? {
            isTruncated: Boolean(draft.meta.isTruncated),
            missingRequirements: Boolean(draft.meta.missingRequirements),
          }
          : { isTruncated: false, missingRequirements: false };
        jdManuallyEdited = draft.jdManuallyEdited !== undefined ? Boolean(draft.jdManuallyEdited) : true;
        fillForm(draft);
        lastSavedJobId = null;
        lastSavedJob = null;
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

  function deriveExtractionMeta(extraction) {
    const warnings = extraction && Array.isArray(extraction.warnings) ? extraction.warnings.filter(Boolean) : [];
    const warningText = warnings.join(' ');
    return {
      isTruncated: Boolean(extraction && extraction.isTruncated) || /截断|仅显示摘要|登录后查看|登录查看完整/.test(warningText),
      missingRequirements: Boolean(extraction && extraction.missingRequirements) ||
        (/任职要求/.test(warningText) && /未识别|缺少|补充/.test(warningText)),
    };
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
      lastExtractionMeta = deriveExtractionMeta(extraction);
      jdManuallyEdited = false;
      lastSavedJobId = null;
      lastSavedJob = null;
      activeGreetingJob = null;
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
      hideGreetingSection(true);
      const quality = evaluateJdQuality(extraction.jdText || '', lastExtractionMeta, false);
      refreshSaveButton();
      saveDraft();
      const jdLen = (extraction.jdText || '').trim().length;
      const label = `${extraction.title || '（未识别标题）'}${extraction.company ? ` @ ${extraction.company}` : ''}`;
      if (!quality.ok) {
        setStatus(els.readStatus, `已读取：${label}，JD ${jdLen} 字；但 ${quality.message}`, quality.state === 'error' ? 'error' : 'warn');
      } else if (jdLen < 10 && !(extraction.title || '').trim()) {
        setStatus(els.readStatus, '未能完整识别岗位信息，请在下方手动补全后保存。', 'warn');
      } else {
        setStatus(els.readStatus, `已读取：${label}，JD ${jdLen} 字。请核对后点击「保存到 JobFlow」。`, 'ok');
      }
    } catch (err) {
      setStatus(els.readStatus, `读取失败：${friendlyReadError(err)}`, 'error');
    } finally {
      reading = false;
      els.readJobBtn.disabled = false;
      els.readJobBtn.textContent = '再读一次';
    }
  }

  /* ------------------------------ 去重匹配 ------------------------------ */
  function findDuplicateJob(jobs, payload) {
    const list = Array.isArray(jobs) ? jobs.filter((job) => job && job.id) : [];
    const url = normalizeJobUrl(payload.url);
    if (url) {
      const byUrl = list.find((job) => normalizeJobUrl(job.url) === url);
      if (byUrl) return byUrl;
    }
    const title = normText(payload.title);
    const company = normText(payload.company);
    if (title && company) {
      const byName = list.find((job) => normText(job.title) === title && normText(job.company) === company);
      if (byName) return byName;
    }
    return null;
  }

  /* ------------------------------ 工作台 API 调用 ------------------------------ */
  async function requestJson(url, options = {}, timeoutMs = 5000) {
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

  async function callApi(base, path, { method = 'GET', body, timeoutMs = 6000 } = {}) {
    const headers = { Accept: 'application/json' };
    const options = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    try {
      return await requestJson(`${base}${path}`, options, timeoutMs);
    } catch (err) {
      const wrapped = new Error(isAbortError(err) ? 'timeout' : 'network');
      wrapped.kind = 'connection';
      wrapped.aborted = isAbortError(err);
      throw wrapped;
    }
  }

  /* ------------------------------ 保存岗位（同步 + 去重） ------------------------------ */
  function formatSaveError(err, base) {
    const hintBase = '请确认已在本地运行 npm start；默认地址为 http://127.0.0.1:4173，如果你使用了其他端口（如 4180）或地址不对，请点右上角「设置」修改工作台地址，然后点击「重试保存」。';
    if (err && err.kind === 'connection') {
      return err.aborted
        ? `保存失败：连接本地工作台超时（${base}）。${hintBase}`
        : `保存失败：无法连接本地工作台（${base}）。${hintBase}`;
    }
    if (err && err.kind === 'invalid') {
      return `保存失败：该地址（${base}）返回的不是 JobFlow 工作台的数据，可能端口或地址填错了。${hintBase}`;
    }
    if (err && err.kind === 'http') {
      const code = err.code || '';
      if (code.startsWith('AI_') || err.status === 502 || err.status === 504) {
        return `保存失败：工作台 AI 接口调用失败（HTTP ${err.status}${code ? ` / ${code}` : ''}）：${err.message}。岗位尚未保存；请到本地工作台「设置」检查 API Key、接口地址与模型配置（或先使用模拟模式）后点击「重试保存」。当前地址：${base}。`;
      }
      if (err.status === 400) {
        return `保存失败（HTTP 400）：${err.message}。工作台拒绝了该岗位信息，请检查 JD 是否完整、岗位名称是否填写后点击「重试保存」。当前地址：${base}。`;
      }
      if (err.status === 404) {
        return `保存失败（HTTP 404）：${err.message}。工作台接口或岗位不存在，请确认当前地址是 JobFlow 工作台且版本匹配（当前地址：${base}）。`;
      }
      return `保存失败（HTTP ${err.status}）：${err.message}。当前工作台地址：${base}；如地址或端口不正确请点右上角「设置」修改，或确认本地服务正常后点击「重试保存」。`;
    }
    return `保存失败：无法连接本地工作台（${base}）。${hintBase}`;
  }

  function httpErrorFromResponse(res, activeBase) {
    const data = res.data;
    const code = data && data.error && data.error.code ? String(data.error.code) : '';
    const message = (data && data.error && data.error.message) || `请求失败（HTTP ${res.status}）`;
    const err = new Error(message);
    err.kind = 'http';
    err.status = res.status;
    err.code = code;
    err.base = activeBase;
    return err;
  }

  async function saveToJobFlow() {
    if (saving) return;
    const payload = collectForm();
    const quality = evaluateJdQuality(payload.jdText, lastExtractionMeta, jdManuallyEdited);
    if (!quality.ok) {
      updateJdQualityUi();
      setStatus(els.saveStatus, `${quality.message}`, 'error');
      if (typeof els.fieldJd.focus === 'function') els.fieldJd.focus();
      refreshSaveButton();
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
    els.saveJobBtn.textContent = '同步中…';
    setStatus(els.saveStatus, `正在同步到本地工作台（${base}）…`, '');
    try {
      // 1) 读取最新岗位列表用于去重（同时确认连接可用）
      const stateRes = await callApi(base, '/api/state', { timeoutMs: 6000 });
      if (!stateRes.ok) throw httpErrorFromResponse(stateRes, base);
      const stateData = stateRes.data;
      if (!stateData || typeof stateData !== 'object' || (!Array.isArray(stateData.jobs) && !Array.isArray(stateData.applications))) {
        const err = new Error('invalid');
        err.kind = 'invalid';
        throw err;
      }
      const existing = findDuplicateJob(stateData.jobs || [], payload);
      let job = null;
      let resultKind = 'created';

      if (existing) {
        if (existing.source === 'extension') {
          // 已是插件岗位：用 PUT 更新，不重复创建
          const updateRes = await callApi(base, `/api/jobs/${encodeURIComponent(existing.id)}`, {
            method: 'PUT',
            body: {
              title: payload.title,
              company: payload.company,
              location: payload.location,
              salary: payload.salary,
              jdText: payload.jdText,
              url: payload.url,
            },
            timeoutMs: 12000,
          });
          if (updateRes.status === 404) {
            // 岗位在读取后被删除：回退为新建
            job = null;
          } else if (!updateRes.ok) {
            throw httpErrorFromResponse(updateRes, base);
          } else {
            const updated = updateRes.data && updateRes.data.job ? updateRes.data.job : null;
            if (!updated || !updated.id) {
              const err = new Error('invalid');
              err.kind = 'invalid';
              throw err;
            }
            job = updated;
            resultKind = 'updated';
          }
        } else {
          // 非插件来源（手动/粘贴等）：只提示已存在，不覆盖原内容、不重复创建
          job = existing;
          resultKind = 'duplicate';
        }
      }

      if (!job) {
        const createRes = await callApi(base, '/api/jobs', {
          method: 'POST',
          body: {
            jdText: payload.jdText,
            title: payload.title,
            company: payload.company,
            location: payload.location,
            salary: payload.salary,
            url: payload.url,
            source: 'extension',
          },
          timeoutMs: 12000,
        });
        if (!createRes.ok) throw httpErrorFromResponse(createRes, base);
        const created = createRes.data && createRes.data.job ? createRes.data.job : null;
        if (!created || !created.id) {
          const err = new Error('invalid');
          err.kind = 'invalid';
          throw err;
        }
        job = created;
        resultKind = 'created';
      }

      const savedId = String(job.id);
      const savedTitle = job.title || payload.title;
      const savedCompany = job.company || payload.company || '';
      lastSavedJobId = savedId;
      lastSavedJob = { id: savedId, title: savedTitle, company: savedCompany };
      savedSignature = signatureOf(payload);

      els.saveStatus.dataset.state = 'ok';
      if (resultKind === 'updated') {
        els.saveStatus.textContent = `已保存到本地工作台（${base}）：已更新已有岗位（未重复创建）· ${savedCompany ? `${savedCompany} · ` : ''}${savedTitle}。`;
        els.savedText.textContent = `已更新工作台中的插件岗位「${savedTitle}」（来源：浏览器扩展），未重复创建；可继续做匹配分析、生成话术或投递记录。`;
      } else if (resultKind === 'duplicate') {
        els.saveStatus.textContent = `已保存到本地工作台（${base}）：该岗位已存在（未重复创建）· ${savedCompany ? `${savedCompany} · ` : ''}${savedTitle}。`;
        els.savedText.textContent = `工作台已存在相同岗位「${savedTitle}」（可能是手动或其他来源添加），未重复创建、也未覆盖原内容；可点击「在工作台查看该岗位」查看已有记录。`;
      } else {
        els.saveStatus.textContent = `已保存到本地工作台（${base}）：${savedCompany ? `${savedCompany} · ` : ''}${savedTitle}。`;
        els.savedText.textContent = `岗位「${savedTitle}」已加入工作台岗位中心（来源：浏览器扩展），可继续做匹配分析、生成定制简历、生成话术或投递记录。`;
      }
      els.savedResult.hidden = false;
      els.openSavedJobBtn.hidden = false;
      els.openSavedJobBtn.dataset.jobId = savedId;
      els.savedResult.dataset.jobId = savedId;
      els.savedResult.dataset.resultKind = resultKind;
      if (els.generateGreetingBtn) {
        els.generateGreetingBtn.hidden = false;
        els.generateGreetingBtn.disabled = false;
        els.generateGreetingBtn.dataset.jobId = savedId;
        els.generateGreetingBtn.textContent = '生成打招呼话术';
      }
      refreshSaveButton();
      saveDraft();
      loadWorkbench({ reason: 'poll' });
    } catch (err) {
      setStatus(els.saveStatus, formatSaveError(err, base), 'error');
      els.saveJobBtn.disabled = false;
      els.saveJobBtn.textContent = '重试保存';
      if (err && err.kind === 'connection') {
        loadWorkbench({ reason: 'manual' });
      }
    } finally {
      saving = false;
    }
  }

  function clearForm() {
    fillForm({});
    els.previewPanel.hidden = true;
    lastExtracted = null;
    lastExtractionMeta = { isTruncated: false, missingRequirements: false };
    jdManuallyEdited = false;
    lastSavedJobId = null;
    lastSavedJob = null;
    savedSignature = '';
    setStatus(els.saveStatus, '', '');
    setStatus(els.readStatus, '已清空草稿。在岗位详情页点击「读取当前岗位」开始。', '');
    els.savedResult.hidden = true;
    hideGreetingSection(true);
    if (!hasStorage()) return;
    storageRemove(DRAFT_KEY);
  }

  /* ------------------------------ 工作台代理生成打招呼话术 ------------------------------ */
  function greetingModeLabel() {
    if (!lastAiStatus) return '由本地工作台代理生成';
    if (lastAiStatus.mode === 'live') {
      const model = lastAiStatus.textModel ? `当前模型：${lastAiStatus.textModel}` : '已连接模型';
      return `由本地工作台代理生成（${model}）`;
    }
    return '由本地工作台代理生成（当前为模拟模式，未配置 API Key）';
  }

  function hideGreetingSection(reset = false) {
    if (els.greetingSection) els.greetingSection.hidden = true;
    if (!reset) return;
    activeGreetingJob = null;
    if (els.greetingJobLabel) els.greetingJobLabel.textContent = '';
    if (els.greetingText) {
      els.greetingText.textContent = '';
      els.greetingText.hidden = true;
    }
    if (els.greetingTips) {
      els.greetingTips.innerHTML = '';
      els.greetingTips.hidden = true;
    }
    if (els.greetingModeNote) els.greetingModeNote.textContent = '';
    if (els.greetingStatus) setStatus(els.greetingStatus, '', '');
    if (els.copyGreetingBtn) {
      els.copyGreetingBtn.hidden = true;
      els.copyGreetingBtn.disabled = true;
    }
    if (els.regenerateGreetingBtn) {
      els.regenerateGreetingBtn.hidden = true;
      els.regenerateGreetingBtn.disabled = false;
      els.regenerateGreetingBtn.textContent = '重新生成';
    }
    if (els.greetingSection) delete els.greetingSection.dataset.lastError;
  }

  function setGreetingBusy(busy) {
    if (els.generateGreetingBtn) {
      els.generateGreetingBtn.disabled = Boolean(busy);
      els.generateGreetingBtn.textContent = busy ? '生成中…' : '生成打招呼话术';
    }
    if (els.regenerateGreetingBtn) els.regenerateGreetingBtn.disabled = Boolean(busy);
    document.querySelectorAll('[data-testid="recent-job-greeting"]').forEach((btn) => {
      btn.disabled = Boolean(busy);
    });
  }

  async function generateGreetingFor(job) {
    if (generatingGreeting) return;
    const target = job && job.id
      ? { id: String(job.id), title: job.title || '未命名岗位', company: job.company || '' }
      : null;
    if (!target) {
      setStatus(els.saveStatus, '请先保存岗位后再生成打招呼话术。', 'warn');
      return;
    }
    const base = workbenchBase;
    activeGreetingJob = target;
    if (els.greetingSection) els.greetingSection.hidden = false;
    if (els.greetingJobLabel) els.greetingJobLabel.textContent = `目标岗位：${target.company ? `${target.company} · ` : ''}${target.title}`;
    if (els.greetingText) {
      els.greetingText.textContent = '';
      els.greetingText.hidden = true;
    }
    if (els.greetingTips) {
      els.greetingTips.innerHTML = '';
      els.greetingTips.hidden = true;
    }
    if (els.greetingModeNote) els.greetingModeNote.textContent = '';
    if (els.copyGreetingBtn) {
      els.copyGreetingBtn.hidden = true;
      els.copyGreetingBtn.disabled = true;
    }
    if (els.regenerateGreetingBtn) {
      els.regenerateGreetingBtn.hidden = false;
      els.regenerateGreetingBtn.textContent = '重新生成';
    }
    if (els.greetingSection) delete els.greetingSection.dataset.lastError;
    generatingGreeting = true;
    setGreetingBusy(true);
    setStatus(els.greetingStatus, `正在由本地工作台生成打招呼话术（${base}）…`, '');
    let succeeded = false;
    try {
      const res = await callApi(base, `/api/jobs/${encodeURIComponent(target.id)}/greeting`, {
        method: 'POST',
        body: {},
        timeoutMs: GREETING_TIMEOUT_MS,
      });
      if (!res.ok) throw httpErrorFromResponse(res, base);
      const greeting = res.data && res.data.greeting
        ? res.data.greeting
        : (res.data && res.data.job && res.data.job.greeting ? res.data.job.greeting : null);
      const text = greeting && typeof greeting.text === 'string' ? greeting.text.trim() : '';
      if (!text) {
        const err = new Error('invalid');
        err.kind = 'invalid';
        throw err;
      }
      if (els.greetingText) {
        els.greetingText.textContent = text;
        els.greetingText.hidden = false;
      }
      const tips = Array.isArray(greeting.tips) ? greeting.tips.map((t) => String(t || '').trim()).filter(Boolean) : [];
      if (els.greetingTips) {
        els.greetingTips.innerHTML = tips.map((t) => `<li>${escapeHtml(t)}</li>`).join('');
        els.greetingTips.hidden = !tips.length;
      }
      if (els.greetingModeNote) {
        els.greetingModeNote.textContent = `生成方式：${greetingModeLabel()}；API Key 仅保存在本地工作台，扩展不保存或展示密钥。`;
      }
      if (els.copyGreetingBtn) {
        els.copyGreetingBtn.hidden = false;
        els.copyGreetingBtn.disabled = false;
      }
      setStatus(els.greetingStatus, '话术已由本地工作台生成。请核对内容后手动复制发送，扩展不会自动发送消息或投递。', 'ok');
      succeeded = true;
    } catch (err) {
      let message;
      if (err && err.kind === 'connection') {
        message = err.aborted
          ? `生成话术失败：连接本地工作台超时（${base}）。请确认已在本地运行 npm start；如果你使用了其他端口（如 4180），请点右上角「设置」修改工作台地址后重试。`
          : `生成话术失败：无法连接本地工作台（${base}）。请确认已在本地运行 npm start；如果你使用了其他端口（如 4180），请点右上角「设置」修改工作台地址后重试。`;
        loadWorkbench({ reason: 'manual' });
      } else if (err && err.kind === 'invalid') {
        message = `生成话术失败：该地址（${base}）返回的不是 JobFlow 工作台的话术结果，可能地址或端口填错了。请点右上角「设置」检查工作台地址后重试。`;
      } else if (err && err.kind === 'http') {
        const code = err.code || '';
        if (code.startsWith('AI_') || err.status === 502 || err.status === 504) {
          message = `工作台 AI 配置/调用问题（${code || `HTTP ${err.status}`}）：${err.message}。岗位已保存、未自动发送；请到本地工作台「设置」检查 API Key、接口地址与模型配置（或先使用模拟模式）后点击「重试生成」。`;
        } else if (err.status === 404) {
          message = `工作台里找不到该岗位（可能已被删除）：${err.message}。请重新读取并保存岗位后再生成话术。`;
        } else if (err.status === 400) {
          message = `生成话术请求被工作台拒绝（HTTP 400）：${err.message}。请检查岗位 JD 与工作台配置后重试。`;
        } else {
          message = `生成话术失败（HTTP ${err.status}）：${err.message}。当前工作台地址：${base}，请确认本地工作台服务与配置正常后重试。`;
        }
      } else {
        message = `生成话术失败：无法连接本地工作台（${base}）。请确认已在本地运行 npm start；如果你使用了其他端口（如 4180），请点右上角「设置」修改工作台地址后重试。`;
      }
      setStatus(els.greetingStatus, message, 'error');
      if (els.greetingSection) els.greetingSection.dataset.lastError = '1';
    } finally {
      generatingGreeting = false;
      setGreetingBusy(false);
      if (els.regenerateGreetingBtn) {
        els.regenerateGreetingBtn.disabled = false;
        els.regenerateGreetingBtn.textContent = succeeded ? '重新生成' : '重试生成';
      }
    }
  }

  async function copyGreeting() {
    const text = els.greetingText ? String(els.greetingText.textContent || '') : '';
    if (!text.trim()) {
      setStatus(els.greetingStatus, '还没有可复制的话术，请先生成。', 'warn');
      return;
    }
    let ok = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        if (typeof ta.select === 'function') ta.select();
        ok = typeof document.execCommand === 'function' && document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    setStatus(
      els.greetingStatus,
      ok ? '话术已复制到剪贴板，请到招聘平台手动发送（扩展不会自动发送）。' : '自动复制失败，请手动选中上方话术文本复制。',
      ok ? 'ok' : 'warn'
    );
  }

  /* ------------------------------ 工作台连接、自动重连与概况 ------------------------------ */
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

  function clearScheduledLoads() {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function scheduleReconnect(delayMs) {
    if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      loadWorkbench({ reason: 'reconnect' });
    }, delayMs);
  }

  function scheduleHealthPoll() {
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      pollTimer = null;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      loadWorkbench({ reason: 'poll' });
    }, HEALTH_POLL_MS);
  }

  function connectionErrorMessage(base, kind, detail, retryDelayMs) {
    const retryNote = retryDelayMs
      ? `将在约 ${(retryDelayMs / 1000).toFixed(1)} 秒后自动重试（也可点击「刷新」立即重试）。`
      : '';
    const hint = `请确认已在本地运行 npm start；默认地址为 http://127.0.0.1:4173，如果你使用了其他端口（如 4180）或地址不对，请点右上角「设置」修改工作台地址后点击「刷新」。${retryNote}`;
    if (kind === 'timeout') return `连接本地工作台超时（${base}）。${hint}`;
    if (kind === 'http') {
      return `本地工作台返回错误（HTTP ${detail}）：${base}。请确认地址与端口是否正确，可在右上角「设置」修改工作台地址后点击「刷新」。${retryNote}`;
    }
    if (kind === 'invalid') return `该地址（${base}）返回的不是 JobFlow 工作台数据，可能地址或端口填错了。${hint}`;
    return `无法连接本地工作台（${base}）。${hint}`;
  }

  function hideOverviewData() {
    if (els.overviewStats) els.overviewStats.hidden = true;
    if (els.apiStatus) els.apiStatus.hidden = true;
    if (els.recentJobsSection) els.recentJobsSection.hidden = true;
    if (els.overviewAppsSection) els.overviewAppsSection.hidden = true;
  }

  function renderApiStatus(ai, base) {
    if (!els.apiStatus) return;
    const mode = ai && ai.mode === 'live' ? 'live' : 'mock';
    const model = ai && ai.textModel ? String(ai.textModel) : '';
    const trustNote = isLoopbackBase(base) ? '' : '（当前为非本机回环地址，请确认可信且已在 manifest 中授权）';
    let text;
    if (mode === 'live') {
      text = `工作台 API 配置：已配置模型${model ? ` ${model}` : ''}（仅表示本地工作台已保存模型配置，不代表模型调用已成功；实际调用以生成话术结果或工作台「测试连接」为准。由本地工作台代理话术等 AI 请求，API Key 只保存在工作台，扩展不保存/不展示密钥）${trustNote}`;
    } else {
      text = `工作台 API 配置：模拟模式（未配置 API Key，由工作台内置模拟 AI 处理；API Key 只保存在工作台，扩展不保存/不展示密钥；在本地工作台「设置」配置后会自动切换为真实模型）${trustNote}`;
    }
    els.apiStatus.hidden = false;
    els.apiStatus.dataset.mode = mode;
    els.apiStatus.textContent = text;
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
          const company = job.company || '';
          const meta = [company, job.location || '', fmtShortDate(job.createdAt || job.updatedAt)].filter(Boolean).join(' · ');
          return `<li class="recent-job-row">
            <button type="button" class="recent-job" data-job-id="${escapeHtml(job.id)}" data-testid="recent-job-item" aria-label="在工作台查看岗位：${escapeHtml(title)}">
              <span class="recent-job-main"><strong class="recent-job-title">${escapeHtml(title)}</strong><small>${escapeHtml(meta || '浏览器扩展')}</small></span>
              <span class="recent-job-arrow" aria-hidden="true">查看 →</span>
            </button>
            <button type="button" class="recent-job-greeting" data-testid="recent-job-greeting" data-greeting-job-id="${escapeHtml(job.id)}" data-job-title="${escapeHtml(title)}" data-job-company="${escapeHtml(company)}" aria-label="用本地工作台生成「${escapeHtml(title)}」的打招呼话术" title="由本地工作台代理生成打招呼话术" ${generatingGreeting ? 'disabled' : ''}>话术</button>
          </li>`;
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

  async function loadWorkbench({ reason = 'manual' } = {}) {
    const seq = ++loadSeq;
    const base = workbenchBase;
    clearScheduledLoads();
    if (els.refreshOverviewBtn) els.refreshOverviewBtn.disabled = true;
    if (reason === 'manual' || reason === 'init' || reason === 'base-change') {
      setStatus(els.overviewStatus, `正在连接本地工作台（${base}）…`, '');
      if (els.overviewStatus) {
        els.overviewStatus.dataset.connection = 'connecting';
        els.overviewStatus.dataset.mode = '';
      }
      if (els.apiStatus) els.apiStatus.hidden = true;
    } else if (reason === 'reconnect') {
      setStatus(els.overviewStatus, `正在重新连接本地工作台（${base}）…`, '');
      if (els.overviewStatus) els.overviewStatus.dataset.connection = 'connecting';
    }
    try {
      const [healthRes, stateRes] = await Promise.all([
        callApi(base, '/api/health', { timeoutMs: 4000 }),
        callApi(base, '/api/state', { timeoutMs: 5000 }),
      ]);
      if (seq !== loadSeq) return false;
      if (!healthRes.ok) throw httpErrorFromResponse(healthRes, base);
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
      lastAiStatus = { mode: aiMode, textModel: ai.textModel ? String(ai.textModel) : '' };
      const version = health.version ? ` · v${health.version}` : '';
      const modeText = aiMode === 'live'
        ? `模型已配置${ai.textModel ? `（${ai.textModel}）` : ''}，调用结果以话术生成或工作台测试连接为准`
        : '模拟模式（未配置 API Key）';
      renderOverview(state);
      renderApiStatus(ai, base);
      setStatus(els.overviewStatus, `已连接本地工作台（${base}${version}）· ${modeText}`, 'ok');
      if (els.overviewStatus) {
        els.overviewStatus.dataset.connection = 'connected';
        els.overviewStatus.dataset.mode = aiMode;
      }
      reconnectDelay = RECONNECT_BASE_MS;
      scheduleHealthPoll();
      return true;
    } catch (err) {
      if (seq !== loadSeq) return false;
      lastAiStatus = null;
      hideOverviewData();
      const delay = reconnectDelay;
      reconnectDelay = Math.min(Math.round(reconnectDelay * 1.6), RECONNECT_MAX_MS);
      let message;
      if (err && err.kind === 'connection') {
        message = connectionErrorMessage(base, err.aborted ? 'timeout' : 'network', null, delay);
      } else if (err && err.kind === 'http') {
        const detail = err.status ? `${err.status}${err.message ? `：${err.message}` : ''}` : (err.detail || '');
        message = connectionErrorMessage(base, 'http', detail, delay);
      } else if (err && err.kind === 'invalid') {
        message = connectionErrorMessage(base, 'invalid', null, delay);
      } else {
        message = connectionErrorMessage(base, 'network', null, delay);
      }
      setStatus(els.overviewStatus, message, 'error');
      if (els.overviewStatus) {
        els.overviewStatus.dataset.connection = 'disconnected';
        els.overviewStatus.dataset.mode = '';
      }
      scheduleReconnect(delay);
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
  if (els.refreshOverviewBtn) {
    els.refreshOverviewBtn.addEventListener('click', () => {
      reconnectDelay = RECONNECT_BASE_MS;
      loadWorkbench({ reason: 'manual' });
    });
  }
  if (els.openSavedJobBtn) {
    els.openSavedJobBtn.addEventListener('click', () => {
      const jobId = els.openSavedJobBtn.dataset.jobId || els.savedResult.dataset.jobId || '';
      openWorkbench(jobId ? `#/jobs?id=${encodeURIComponent(jobId)}` : '#/jobs');
    });
  }
  if (els.openJobsBtn) els.openJobsBtn.addEventListener('click', () => openWorkbench('#/jobs'));
  if (els.generateGreetingBtn) {
    els.generateGreetingBtn.addEventListener('click', () => {
      const jobId = els.generateGreetingBtn.dataset.jobId || els.openSavedJobBtn.dataset.jobId || els.savedResult.dataset.jobId || '';
      if (!jobId) {
        setStatus(els.saveStatus, '请先保存岗位后再生成打招呼话术。', 'warn');
        return;
      }
      const job = lastSavedJob && lastSavedJob.id === jobId ? lastSavedJob : { id: jobId, title: '', company: '' };
      generateGreetingFor(job);
    });
  }
  if (els.regenerateGreetingBtn) {
    els.regenerateGreetingBtn.addEventListener('click', () => {
      if (activeGreetingJob) generateGreetingFor(activeGreetingJob);
    });
  }
  if (els.copyGreetingBtn) els.copyGreetingBtn.addEventListener('click', copyGreeting);
  if (els.closeGreetingBtn) els.closeGreetingBtn.addEventListener('click', () => hideGreetingSection(false));

  if (els.recentJobsList) {
    els.recentJobsList.addEventListener('click', (event) => {
      const greetingBtn = event.target && event.target.closest ? event.target.closest('[data-greeting-job-id]') : null;
      if (greetingBtn) {
        const id = greetingBtn.getAttribute('data-greeting-job-id') || '';
        if (id) {
          generateGreetingFor({
            id,
            title: greetingBtn.getAttribute('data-job-title') || '',
            company: greetingBtn.getAttribute('data-job-company') || '',
          });
        }
        return;
      }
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
      if (id === 'fieldJd') {
        jdManuallyEdited = true;
        updateCharCount();
        updateJdQualityUi();
      }
      if (els.savedResult && !els.savedResult.hidden) els.savedResult.hidden = true;
      if (els.saveStatus && els.saveStatus.dataset.state === 'error') setStatus(els.saveStatus, '', '');
      refreshSaveButton();
      saveDraft();
    });
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!initialized || document.visibilityState === 'hidden') return;
      reconnectDelay = RECONNECT_BASE_MS;
      loadWorkbench({ reason: 'poll' });
    });
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', () => {
      if (!initialized) return;
      reconnectDelay = RECONNECT_BASE_MS;
      loadWorkbench({ reason: 'poll' });
    });
    window.addEventListener('pagehide', clearScheduledLoads);
    window.addEventListener('beforeunload', clearScheduledLoads);
  }

  async function init() {
    await loadWorkbenchBase();
    await loadDraft();
    refreshSaveButton();
    registerStorageChangeListener();
    initialized = true;
    await loadWorkbench({ reason: 'init' });
  }

  init();
})();

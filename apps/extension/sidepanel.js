// JobFlow 岗位助手 v3.0 — Chrome 右侧常驻侧边栏逻辑（零构建原生 ES Module）
// 约定：
// - 只在用户点击按钮时读取当前页、生成/改写信、记录进度；不自动投递、不自动发送消息、不绕过站点限制。
// - 读取、保存/自动同步、进度记录、状态同步、断线重连均不触发任何模型调用；只有用户显式点击「匹配简历并生成话术」「重新生成」「按修改要求改写」才会调用工作台 AI 代理。
// - 不读取、不保存、不展示、不复制 API Key；工作台地址与简历选择说明只来自公开接口 /api/health 与 /api/state。

import {
  DEFAULT_BASE,
  BASE_KEY,
  normalizeBase,
  isLoopbackBase,
  sanitizeJobUrl,
  findDuplicateJob,
  splitListLines,
  extractSectionsFromText,
  deriveParsedFromForm,
  evaluateJobQuality,
  kindLabel,
  resolveResumeChoice,
  describeGreetingMerge,
  normalizeProgressFromApplication,
  normalizeContextUrl,
  compareJobContext,
  STAGE_LABELS
} from './sidepanel-lib.js';
import {
  BUILTIN_TEMPLATE_ID,
  normalizeTemplatesResponse,
  resolveSelectedTemplateId,
  templateLabel,
  formatGreetingSourceLabel,
  normalizeMissingFields,
  normalizeParseResult,
  normalizeOverrides,
  stableOverridesKey,
  buildPreviewRequestBody,
  buildFormalRequestBody,
  buildSaveTemplateRequestBody,
  buildFromTextRequestBody,
  isUnsupportedTemplateEndpointStatus
} from './greeting-templates.js';

const RECONNECT_BASE_MS = 1500;
const RECONNECT_MAX_MS = 10000;
const HEALTH_POLL_MS = 5000;
const GREETING_TIMEOUT_MS = 30000;
const AUTO_SYNC_DEBOUNCE_MS = 500;
const GREETING_SAVE_DEBOUNCE_MS = 600;
const PROGRESS_DEBOUNCE_MS = 300;
const CONTEXT_POLL_MS = 2500;

const $ = (id) => document.getElementById(id);
const els = {
  connectionChip: $('connection-chip'),
  readJobBtn: $('read-job-btn'),
  readStatus: $('read-status'),
  jobForm: $('job-form'),
  warnings: $('warnings'),
  titleInput: $('job-title-input'),
  companyInput: $('job-company-input'),
  locationInput: $('job-location-input'),
  salaryInput: $('job-salary-input'),
  jdInput: $('job-jd-input'),
  jdCount: $('jd-count'),
  jdExpandBtn: $('jd-expand-btn'),
  reqInput: $('job-requirements-input'),
  reqExpandBtn: $('req-expand-btn'),
  qualityHint: $('job-quality-hint'),
  syncStatus: $('sync-status'),
  syncNowBtn: $('sync-now-btn'),
  jobContextWarning: $('job-context-warning'),
  jobContextWarningText: $('job-context-warning-text'),
  contextRereadBtn: $('context-reread-btn'),
  jobContextBar: $('job-context-bar'),
  contextBarReread: $('context-bar-reread'),

  contextJobName: $('context-job-name'),
  contextResumeName: $('context-resume-name'),
  contextSwitchResume: $('context-switch-resume'),
  generateBtn: $('generate-greeting-btn'),
  confirmBtn: $('confirm-greeting-btn'),
  greetingStatus: $('greeting-status'),
  greetingSentRow: $('greeting-sent-row'),
  greetingUndoBtn: $('greeting-undo-btn'),
  greetingResult: $('greeting-result'),
  greetingPreviewMeta: $('greeting-preview-meta'),
  greetingPreviewBadge: $('greeting-preview-badge'),
  greetingSource: $('greeting-source'),
  greetingWarnings: $('greeting-warnings'),
  greetingMissing: $('greeting-missing'),
  greetingInputLabel: $('greeting-input-label'),
  greetingInput: $('greeting-input'),
  copyGreetingBtn: $('copy-greeting-btn'),
  regenerateBtn: $('regenerate-greeting-btn'),
  saveAsTemplateBtn: $('save-as-template-btn'),
  greetingSyncNote: $('greeting-sync-note'),
  greetingTips: $('greeting-tips'),
  revisionInput: $('revision-input'),
  reviseBtn: $('revise-greeting-btn'),
  reviseBlock: $('revise-block'),

  templateBar: $('greeting-template-bar'),
  templateSelect: $('template-select'),
  greetingBoundResume: $('greeting-bound-resume'),
  saveDefaultTemplateBtn: $('save-default-template-btn'),
  restoreDefaultTemplateBtn: $('restore-default-template-btn'),
  templateManage: $('template-manage'),
  referenceInput: $('reference-text-input'),
  parseTemplateBtn: $('parse-template-btn'),
  saveTemplateBtn: $('save-template-btn'),
  templateParseResult: $('template-parse-result'),
  templateNameInput: $('template-name-input'),
  templateStatus: $('template-status'),
  greetingFallbackNote: $('greeting-fallback-note'),

  progressStage: $('progress-stage'),
  progressRequested: $('progress-resume-requested'),
  progressSent: $('progress-resume-sent'),
  progressReceived: $('progress-resume-received'),
  progressInvited: $('progress-interview-invited'),
  progressInterviewWrap: $('progress-interview-wrap'),
  progressInterviewAt: $('progress-interview-at'),
  progressStatus: $('progress-status'),

  resumeApiSection: $('resume-api-section'),
  resumeSelect: $('resume-select'),
  resumeSourceNote: $('resume-source-note'),
  connStatus: $('conn-status'),
  extensionVersion: $('extension-version'),
  apiConfigStatus: $('api-config-status'),
  apiVerifyStatus: $('api-verify-status'),
  baseInput: $('workbench-base'),
  saveBaseBtn: $('save-base-btn'),
  resetBaseBtn: $('reset-base-btn'),
  baseStatus: $('base-status')
};

/* ------------------------------ 全局状态 ------------------------------ */
let workbenchBase = DEFAULT_BASE;
let workbenchState = { jobs: [], resumes: [], applications: [] };
let connection = {
  connected: false,
  mode: '',
  model: '',
  version: '',
  lastError: '',
  verified: null
};
let reconnectDelay = RECONNECT_BASE_MS;
let reconnectTimer = null;
let pollTimer = null;
let loadSeq = 0;
let initialized = false;
let savingBase = false;
let reading = false;

let currentJobId = '';
let currentJobSource = '';
let currentJobData = null;
let currentUrl = '';
let currentTabId = null;
let currentJobIdentity = null;
let jobContextState = { ok: true, reason: 'no-job', message: '' };
let selfTabId = null;
let contextCheckTimer = null;
let contextPollTimer = null;
let contextCheckInFlight = false;
let contextSeq = 0;
let contextAppliedSeq = 0;
let contextInFlight = 0;
let extractionMeta = { isTruncated: false, missingRequirements: false };
let jdManuallyEdited = false;
let lastResponsibilitiesText = '';
let jobFormDirty = false;
let syncedSignature = '';
let syncPromise = null;
let autoSyncTimer = null;
let jdExpanded = false;
let reqExpanded = false;

let selectedResumeValue = 'auto';
let resolvedResume = null;
let resumeFallbackNotice = '';

let greeting = {
  requestSeq: 0,
  loading: false,
  loadingAction: '',
  dirty: false,
  jobId: '',
  resumeKey: '',
  tips: [],
  lastError: '',
  suppressAutoLoad: false,
  previewActive: false,
  previewHash: '',
  previewText: '',
  previewSource: 'local',
  previewSourceLabel: '',
  previewMissing: [],
  previewWarnings: [],
  previewEdited: false,
  previewStale: false,
  previewOverrides: {},
  previewScope: null,
  formalBusy: false,
  undo: null,
  justFormalMarked: false,
  undoDismissed: false
};
let greetingSaveTimer = null;
let greetingSaveSeq = 0;
let greetingUndoBusy = false;
let greetingTemplates = {
  loaded: false,
  checkedBase: '',
  loading: false,
  loadingPromise: null,
  mode: 'unknown',
  legacy: false,
  probeError: '',
  supported: false,
  list: [],
  defaultTemplateId: '',
  selectedId: '',
  busy: false,
  parsing: false,
  parse: null
};

let progress = {
  jobId: '',
  values: { resumeRequested: false, resumeSent: false, resumeReceived: false, interviewInvited: false, interviewAt: '' },
  dirty: false,
  syncing: false,
  timer: null
};

/* ------------------------------ 通用工具 ------------------------------ */
function setStatus(el, message, state = '') {
  if (!el) return;
  el.textContent = message || '';
  if (state) el.dataset.state = state;
  else delete el.dataset.state;
}

function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 20));
}

function shortTime() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function escapeHtml(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 注入当前招聘页面轻量读取岗位身份（仅用于确认页面没有换岗，不落盘、不读取聊天/浏览历史）。
 * 该函数会被序列化到页面上下文执行，必须保持自包含。
 */
function probePageIdentityInPage() {
  const clean = (value) => String(value || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const isVisible = (element) => {
    try {
      if (!element || !element.getClientRects || !element.getClientRects().length) return false;
      if (element.closest('[aria-hidden="true"], [inert], [hidden]')) return false;
      const style = getComputedStyle(element);
      return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
    } catch {
      return false;
    }
  };
  const firstText = (selectors) => {
    for (const selector of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const node of nodes) {
        if (!isVisible(node)) continue;
        const text = clean(node.innerText || node.textContent || '');
        if (text) return text;
      }
    }
    return '';
  };
  const host = String((location && location.hostname) || '').toLowerCase();
  const isZhipin = /(^|\.)zhipin\.com$/.test(host);
  let effectiveUrl = location.href;
  let title = '';
  let company = '';
  if (isZhipin) {
    if (location.pathname === '/web/geek/jobs') {
      const more = [...document.querySelectorAll('a[href*="/job_detail/"]')]
        .find((link) => isVisible(link) && clean(link.innerText || link.textContent || '').includes('查看更多信息'));
      if (more) {
        try {
          const linkUrl = new URL(more.getAttribute('href') || more.href, location.href);
          const selectedPath = linkUrl.pathname;
          let selectedLink = null;
          if (selectedPath) {
            selectedLink = [...document.querySelectorAll('a[href*="/job_detail/"]')]
              .find((link) => link !== more && isVisible(link) && !clean(link.innerText || link.textContent || '').includes('查看更多信息') &&
                (() => { try { return new URL(link.href).pathname === selectedPath; } catch { return false; } })());
            if (selectedPath) effectiveUrl = `${location.origin}${selectedPath}`;
          }
          if (selectedLink) title = clean(selectedLink.innerText || selectedLink.textContent || '');
        } catch { /* ignore */ }
      }
    }
    if (!title) {
      title = firstText([
        '.job-primary .name h1',
        '.job-banner .name h1',
        '.job-detail .job-name',
        '.job-detail-box .job-name',
        '[class*="job-detail"] h1',
        'h1'
      ]);
    }
    company = firstText([
      '.sider-company .company-info a',
      '.sider-company .company-info a[title]',
      '.company-info .company-name',
      '.job-detail .company-name',
      '.job-boss-info .name'
    ]);
  } else {
    title = firstText(['h1', '[class*="job-title"]', '[class*="jobTitle"]', '[class*="position-name"]']) ||
      clean(String(document.title || '').split(/[-_|·—]/)[0] || '');
    company = firstText([
      '[class*="company-name"]',
      '[class*="companyName"]',
      '[class*="company"] [class*="name"]',
      'meta[name="author"]'
    ]);
  }
  return {
    url: effectiveUrl,
    locationHref: location.href,
    pageTitle: String(document.title || ''),
    title: clean(title),
    company: clean(company)
  };
}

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

function displayBase(base) {
  try {
    const u = new URL(base);
    return `${u.host}`;
  } catch {
    return base;
  }
}

/* ------------------------------ 当前岗位身份守卫 ------------------------------ */
function isJobContextBlocked() {
  const hasJob = Boolean(currentJobId || (els.jobForm && !els.jobForm.hidden));
  return hasJob && jobContextState && jobContextState.ok === false;
}

function displayContextResumeLabel(resolved) {
  if (!resolved) return '—';
  if (resolved.useProfile) return '个人经历库';
  const kind = resolved.resume ? kindLabel(resolved.resume.kind) : '';
  const name = resolved.resumeName || '未命名简历';
  const suffix = kind && !name.includes(kind) ? `（${kind}）` : '';
  return `${resumeFallbackNotice ? '回退：' : ''}${name}${suffix}`;
}

function updateActionContext() {
  const hasJob = Boolean(els.jobForm && !els.jobForm.hidden);
  const payload = hasJob ? collectJobForm() : { title: '', company: '' };
  const jobLabel = hasJob
    ? ([payload.title, payload.company].filter(Boolean).join(' @ ') || '未命名岗位')
    : '尚未读取';
  const resumeLabel = displayContextResumeLabel(resolvedResume);
  if (els.jobContextBar) els.jobContextBar.hidden = !hasJob;
  if (els.contextJobName) {
    els.contextJobName.textContent = jobLabel;
    els.contextJobName.title = jobLabel;
  }
  if (els.contextResumeName) {
    els.contextResumeName.textContent = resumeLabel;
    els.contextResumeName.title = resumeLabel;
  }
  const hasResumeChoice = Array.isArray(workbenchState.resumes) && workbenchState.resumes.length > 0 || Boolean(resolvedResume);
  if (els.contextSwitchResume) els.contextSwitchResume.hidden = !hasResumeChoice;
}

function revealResumeSettings() {
  if (els.resumeApiSection) {
    els.resumeApiSection.open = true;
    if (typeof els.resumeApiSection.scrollIntoView === 'function') {
      try { els.resumeApiSection.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* ignore */ }
    }
  }
  if (els.resumeSelect) {
    try { els.resumeSelect.focus({ preventScroll: true }); } catch { /* ignore */ }
  }
}

function setJobContextState(result) {
  const ok = !(result && result.ok === false);
  jobContextState = {
    ok,
    reason: result && result.reason ? String(result.reason) : (ok ? 'ok' : 'unconfirmed'),
    message: result && result.message ? String(result.message) : ''
  };
  const stale = !ok;
  if (els.jobContextWarning) {
    els.jobContextWarning.hidden = !stale;
    if (stale && els.jobContextWarningText) {
      els.jobContextWarningText.textContent = jobContextState.message || '当前页面已变化，请重新读取岗位。';
    }
  }
  if (els.jobContextBar) els.jobContextBar.classList.toggle('is-stale', stale);
  if (els.contextBarReread) els.contextBarReread.hidden = !stale;
  updateGreetingButtons();
  applyProgressControlsEnabled();
}

async function getSelfTabId() {
  if (selfTabId !== null) return selfTabId;
  try {
    if (typeof chrome !== 'undefined' && chrome.tabs && typeof chrome.tabs.getCurrent === 'function') {
      const tab = await chrome.tabs.getCurrent();
      if (tab && tab.id !== undefined && tab.id !== null) selfTabId = tab.id;
    }
  } catch { /* ignore */ }
  return selfTabId;
}

async function probeTabIdentity(tabId, tabUrl = '') {
  if (typeof chrome === 'undefined' || !chrome.scripting || typeof chrome.scripting.executeScript !== 'function') return null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: probePageIdentityInPage
    });
    const value = results && results[0] && results[0].result;
    if (!value || typeof value !== 'object') return null;
    return {
      tabId,
      url: value.url || tabUrl || '',
      locationHref: value.locationHref || tabUrl || '',
      pageTitle: value.pageTitle || '',
      title: value.title || '',
      company: value.company || ''
    };
  } catch {
    return null;
  }
}

async function captureContextObservation() {
  if (typeof chrome === 'undefined' || !chrome.tabs || typeof chrome.tabs.query !== 'function') {
    return { available: false, reason: 'unconfirmed', message: '当前环境无法确认岗位页面，请重新读取当前岗位。' };
  }
  if (!currentTabId) {
    return { available: false, reason: 'unconfirmed', message: '尚未确认读取岗位的标签页，请重新读取当前岗位。' };
  }
  let active = null;
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    active = tabs && tabs[0] ? tabs[0] : null;
  } catch {
    return { available: false, reason: 'unconfirmed', message: '无法确认当前标签页，请重新读取当前岗位。' };
  }
  if (!active || active.id === undefined || active.id === null) {
    return { available: false, reason: 'unconfirmed', message: '无法确认当前标签页，请重新读取当前岗位。' };
  }
  let target = active;
  if (String(active.id) !== String(currentTabId)) {
    const selfId = await getSelfTabId();
    const activeUrl = String(active.url || '');
    const activeIsSelf = selfId !== null && String(active.id) === String(selfId);
    if (!activeIsSelf) {
      // 返回当前活动标签的身份，让 compareJobContext 判断为 tab-switched
      return {
        available: true,
        observed: { tabId: active.id, url: activeUrl, pageTitle: '', title: '', company: '', tabUrl: activeUrl }
      };
    }
    try {
      if (!chrome.tabs.get || typeof chrome.tabs.get !== 'function') {
        return { available: false, reason: 'unconfirmed', message: '无法确认原岗位标签页，请重新读取当前岗位。' };
      }
      target = await chrome.tabs.get(currentTabId);
    } catch {
      return { available: false, reason: 'tab-missing', message: '原岗位标签页已关闭，请重新读取当前岗位。' };
    }
    if (!target || target.id === undefined || target.id === null) {
      return { available: false, reason: 'tab-missing', message: '原岗位标签页已关闭，请重新读取当前岗位。' };
    }
  }
  const tabUrl = String(target.url || '');
  const probe = await probeTabIdentity(target.id, tabUrl);
  if (!probe) {
    return { available: false, reason: 'unconfirmed', message: '无法确认当前页面仍是该岗位，请重新点击「读取当前岗位」。' };
  }
  return { available: true, observed: probe };
}

async function verifyJobContext({ updateUi = true, background = false } = {}) {
  if (background && contextInFlight > 0) {
    return { ok: jobContextState.ok, reason: jobContextState.reason, message: jobContextState.message, skipped: true };
  }
  const hasJob = Boolean(currentJobId || (els.jobForm && !els.jobForm.hidden));
  if (!hasJob) {
    if (updateUi) setJobContextState({ ok: true, reason: 'no-job', message: '' });
    return { ok: true, reason: 'no-job', message: '' };
  }
  if (!currentJobIdentity) {
    const result = { ok: false, reason: 'unconfirmed', message: '尚未确认当前岗位身份，请重新点击「读取当前岗位」。' };
    if (updateUi) setJobContextState(result);
    return result;
  }
  const identity = currentJobIdentity;
  const checkId = ++contextSeq;
  contextInFlight += 1;
  try {
    const observation = await captureContextObservation();
    if (identity !== currentJobIdentity) {
      return { ok: false, reason: 'superseded', message: '岗位信息已更新，请重试。' };
    }
    let result;
    if (!observation.available) {
      result = {
        ok: false,
        reason: observation.reason || 'unconfirmed',
        message: observation.message || '无法确认当前页面仍是该岗位，请重新读取当前岗位。'
      };
    } else {
      result = compareJobContext(identity, observation.observed);
      if (!result.ok && !result.message) result.message = '当前页面已变化，请重新点击「读取当前岗位」。';
    }
    if (updateUi && checkId >= contextAppliedSeq) {
      contextAppliedSeq = checkId;
      setJobContextState(result);
    }
    return result;
  } finally {
    contextInFlight = Math.max(0, contextInFlight - 1);
  }
}

function scheduleContextCheck(delay = 120) {
  if (contextCheckTimer !== null) clearTimeout(contextCheckTimer);
  contextCheckTimer = setTimeout(async () => {
    contextCheckTimer = null;
    if (!initialized || !currentJobIdentity) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    await verifyJobContext({ updateUi: true, background: true });
  }, delay);
}

function scheduleContextPoll() {
  if (contextPollTimer !== null) clearTimeout(contextPollTimer);
  contextPollTimer = setTimeout(async () => {
    contextPollTimer = null;
    if (!currentJobIdentity) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') {
      await verifyJobContext({ updateUi: true, background: true });
    }
    if (currentJobIdentity) scheduleContextPoll();
  }, CONTEXT_POLL_MS);
}

function clearContextTimers() {
  if (contextCheckTimer !== null) {
    clearTimeout(contextCheckTimer);
    contextCheckTimer = null;
  }
  if (contextPollTimer !== null) {
    clearTimeout(contextPollTimer);
    contextPollTimer = null;
  }
}

/* ------------------------------ 网络与错误分类 ------------------------------ */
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

function httpErrorFromResponse(res) {
  const data = res.data;
  const code = data && data.error && data.error.code ? String(data.error.code) : '';
  const message = (data && data.error && data.error.message) || `请求失败（HTTP ${res.status}）`;
  const err = new Error(message);
  err.kind = 'http';
  err.status = res.status;
  err.code = code;
  return err;
}

function connectionErrorMessage(base, kind, detail, retryDelayMs) {
  const retryNote = retryDelayMs
    ? `将在约 ${(retryDelayMs / 1000).toFixed(1)} 秒后自动重试（也可点击连接状态立即重试）。`
    : '';
  const hint = `请确认已在本地运行 npm start；默认 http://127.0.0.1:4173，若使用 4180 等端口请在下方「04 简历与 API」中填写正确地址。${retryNote}`;
  if (kind === 'timeout') return `连接本地工作台超时（${base}）。${hint}`;
  if (kind === 'http') return `本地工作台返回错误（HTTP ${detail}）：${base}。请检查地址与端口是否正确。${retryNote}`;
  if (kind === 'invalid') return `该地址（${base}）返回的不是 JobFlow 工作台数据，可能地址或端口填错了。${hint}`;
  return `无法连接本地工作台（${base}）。${hint}`;
}

function classifyActionError(err, base, actionLabel) {
  if (err && err.kind === 'connection') {
    return {
      code: 'CONNECTION',
      message: err.aborted
        ? `${actionLabel}失败：连接本地工作台超时（${base}）。请确认已运行 npm start，且第 04 节的地址/端口正确；恢复连接后请重试。`
        : `${actionLabel}失败：无法连接本地工作台（${base}）。请确认已运行 npm start，且第 04 节的地址/端口正确；扩展会自动重连，恢复后请重试。`
    };
  }
  if (err && err.kind === 'invalid') {
    return {
      code: 'INVALID_RESPONSE',
      message: `${actionLabel}失败：该地址（${base}）返回的不是 JobFlow 工作台结果，可能端口或地址填错了。请在下方第 04 节检查工作台地址。`
    };
  }
  if (err && err.kind === 'http') {
    const code = err.code || '';
    if (code.startsWith('AI_') || err.status === 502 || err.status === 504) {
      return {
        code,
        message: `工作台 AI 配置/调用问题（${code || `HTTP ${err.status}`}）：${err.message}。注意：已配置模型不代表调用成功；请到本地工作台「设置」检查 API Key、接口地址与模型配置，或先使用模拟模式后重试。`
      };
    }
    if (err.status === 404) {
      return { code, message: `${actionLabel}失败：工作台里找不到当前岗位（可能已被删除），请重新读取并同步岗位后重试。` };
    }
    if (err.status === 400) {
      return { code, message: `${actionLabel}请求被工作台拒绝（HTTP 400）：${err.message}。请检查岗位信息、所选简历或修改要求后重试。` };
    }
    return { code, message: `${actionLabel}失败（HTTP ${err.status}）：${err.message}。请确认工作台服务与配置正常后重试。` };
  }
  return { code: 'UNKNOWN', message: `${actionLabel}失败：${err && err.message ? err.message : '未知错误'}` };
}

/* ------------------------------ 连接、自动重连与 API 状态 ------------------------------ */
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

function updateConnectionUi() {
  const base = workbenchBase;
  if (els.connectionChip) {
    if (connection.connected) {
      els.connectionChip.dataset.state = 'connected';
      els.connectionChip.textContent = '已连接';
      els.connectionChip.title = `已连接本地工作台 ${base}（点击查看地址/API 设置）`;
    } else if (connection.lastError) {
      els.connectionChip.dataset.state = 'disconnected';
      els.connectionChip.textContent = '未连接';
      els.connectionChip.title = connection.lastError;
    } else {
      els.connectionChip.dataset.state = 'connecting';
      els.connectionChip.textContent = '连接中…';
      els.connectionChip.title = `正在连接 ${base}`;
    }
  }
  if (els.connStatus) {
    if (connection.connected) {
      setStatus(els.connStatus, `已连接 ${base}${connection.version ? ` · 工作台 v${connection.version}` : ''}`, 'ok');
    } else if (connection.lastError) {
      setStatus(els.connStatus, connection.lastError, 'error');
    } else {
      setStatus(els.connStatus, `正在连接 ${base}…`, '');
    }
  }
  if (els.extensionVersion) {
    let extVersion = '3.0.0';
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function') {
        const v = chrome.runtime.getManifest().version;
        if (v) extVersion = String(v);
      }
    } catch {
      // 测试桩无 runtime.getManifest 时使用默认版本号
    }
    els.extensionVersion.textContent = `v${extVersion}`;
  }
  if (els.apiConfigStatus) {
    if (!connection.connected) {
      els.apiConfigStatus.textContent = '—（未连接工作台）';
      els.apiConfigStatus.dataset.mode = '';
    } else if (connection.mode === 'live') {
      els.apiConfigStatus.textContent = `已配置模型 ${connection.model || '（未命名）'}（仅表示工作台已保存配置，不代表调用成功）`;
      els.apiConfigStatus.dataset.mode = 'live';
    } else {
      els.apiConfigStatus.textContent = '模拟模式（未配置 API Key，由工作台内置模拟 AI 处理，不调用真实模型）';
      els.apiConfigStatus.dataset.mode = 'mock';
    }
  }
  if (els.apiVerifyStatus) {
    if (connection.verified && connection.verified.ok) {
      const v = connection.verified;
      const action = v.action === 'revise' ? '按要求改写'
        : v.action === 'preview' ? '预览话术'
          : v.action === 'formal' ? '正式生成话术'
            : '生成话术';
      const modeText = v.mode === 'live'
        ? `真实模型调用成功（模型 ${v.model || connection.model || '已配置'}）`
        : '模拟模式调用成功（未调用真实模型）';
      setStatus(els.apiVerifyStatus, `实测成功：${modeText} · ${action}`, 'ok');
    } else if (connection.verified && !connection.verified.ok) {
      const v = connection.verified;
      setStatus(els.apiVerifyStatus, `实测失败：${v.code ? `${v.code} · ` : ''}${v.message || '调用失败'}`, 'error');
    } else {
      setStatus(els.apiVerifyStatus, '尚未调用模型（已配置不代表实测成功）', '');
    }
  }
  updateGreetingSentUi();
}

function updateBaseInputs() {
  if (els.baseInput && document.activeElement !== els.baseInput) els.baseInput.value = workbenchBase;
}

async function loadBaseConfig() {
  const stored = await storageGet(BASE_KEY);
  const raw = stored && stored[BASE_KEY];
  if (typeof raw === 'string') {
    const checked = normalizeBase(raw);
    if (checked.ok) workbenchBase = checked.base;
  }
  if (els.baseInput) els.baseInput.value = workbenchBase;
}

function resetAllStateForBaseChange() {
  clearScheduledLoads();
  if (autoSyncTimer) {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = null;
  }
  if (greetingSaveTimer) {
    clearTimeout(greetingSaveTimer);
    greetingSaveTimer = null;
  }
  if (progress.timer) {
    clearTimeout(progress.timer);
    progress.timer = null;
  }
  currentJobId = '';
  currentJobSource = '';
  currentJobData = null;
  currentUrl = '';
  currentTabId = null;
  currentJobIdentity = null;
  clearContextTimers();
  extractionMeta = { isTruncated: false, missingRequirements: false };
  jdManuallyEdited = false;
  lastResponsibilitiesText = '';
  jobFormDirty = false;
  syncedSignature = '';
  syncPromise = null;
  if (els.jobForm) els.jobForm.hidden = true;
  if (els.warnings) els.warnings.hidden = true;
  if (els.qualityHint) els.qualityHint.hidden = true;
  setStatus(els.readStatus, '工作台地址已切换，请重新点击「读取当前岗位」。', '');
  setSyncStatus('', '');
  resetGreetingForNewJob();
  resetGreetingTemplatesState();
  resetProgressForNewJob();
  setJobContextState({ ok: true, reason: 'no-job', message: '' });
  updateActionContext();
  connection.verified = null;
  updateConnectionUi();
  applyProgressControlsEnabled();
}

function applyExternalBase(nextBase, rawValue) {
  workbenchBase = nextBase;
  if (typeof rawValue !== 'string' || rawValue !== nextBase) {
    storageSet({ [BASE_KEY]: nextBase });
  }
  updateBaseInputs();
  resetAllStateForBaseChange();
  setStatus(els.baseStatus, `检测到工作台地址已更新为 ${workbenchBase}，正在自动重新检测连接…`, '');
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
        updateBaseInputs();
        return;
      }
      applyExternalBase(checked.base, raw);
    });
  } catch {
    // ignore
  }
}

async function saveBaseConfig() {
  if (savingBase || !els.baseInput) return;
  const checked = normalizeBase(els.baseInput.value);
  if (!checked.ok) {
    setStatus(els.baseStatus, checked.message, 'error');
    return;
  }
  savingBase = true;
  if (els.saveBaseBtn) els.saveBaseBtn.disabled = true;
  try {
    const previous = workbenchBase;
    workbenchBase = checked.base;
    els.baseInput.value = workbenchBase;
    updateBaseInputs();
    const persisted = await storageSet({ [BASE_KEY]: workbenchBase });
    if (previous !== workbenchBase) resetAllStateForBaseChange();
    reconnectDelay = RECONNECT_BASE_MS;
    setStatus(els.baseStatus, `已保存工作台地址：${workbenchBase}，正在重新检测连接…`, '');
    const ok = await loadWorkbench({ reason: 'base-change' });
    const trustNote = isLoopbackBase(workbenchBase) ? '' : '（当前为非本机回环地址，请确认可信且已在 manifest.json 授权）';
    if (ok) {
      setStatus(els.baseStatus, `已保存并连接成功：${workbenchBase}${trustNote}${persisted ? '' : '（存储不可用，仅本次有效）'}`, 'ok');
    } else {
      setStatus(els.baseStatus, `已保存地址：${workbenchBase}${trustNote}，但暂未连接成功；请确认 npm start 正在运行且端口正确（会自动重试）。`, 'warn');
    }
  } finally {
    savingBase = false;
    if (els.saveBaseBtn) els.saveBaseBtn.disabled = false;
  }
}

async function resetBaseConfig() {
  if (els.baseInput) els.baseInput.value = DEFAULT_BASE;
  await saveBaseConfig();
}

/* ------------------------------ 工作台状态、简历与进度回读 ------------------------------ */
function applyWorkbenchState(stateData) {
  const src = stateData && typeof stateData === 'object' ? stateData : {};
  workbenchState = {
    jobs: Array.isArray(src.jobs) ? src.jobs : [],
    resumes: Array.isArray(src.resumes) ? src.resumes : [],
    applications: Array.isArray(src.applications) ? src.applications : [],
    profile: src.profile && typeof src.profile === 'object' ? src.profile : null
  };
  updateResumeOptions();
  applyProgressReadbackFromState();
}

function currentResumeKey() {
  if (!resolvedResume) return 'profile';
  return resolvedResume.useProfile ? 'profile' : `resume:${resolvedResume.resumeId}`;
}

function updateResumeOptions({ clearMessage } = {}) {
  const resumes = Array.isArray(workbenchState.resumes) ? workbenchState.resumes.filter((r) => r && r.id) : [];
  let resolved = resolveResumeChoice(workbenchState, currentJobId, selectedResumeValue);
  if (resolved.selectedMissing) {
    resumeFallbackNotice = resolved.label;
    selectedResumeValue = 'auto';
    resolved = resolveResumeChoice(workbenchState, currentJobId, 'auto');
  }
  resolvedResume = resolved;
  if (els.greetingBoundResume) {
    const boundName = resolved.useProfile ? '个人经历库' : (resolved.resumeName || '未命名简历');
    els.greetingBoundResume.textContent = `绑定简历：${boundName}`;
  }
  if (els.resumeSelect) {
    const sel = els.resumeSelect;
    sel.innerHTML = '';
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = resolved.resumeId
      ? `自动：沿用工作台当前简历（${resolved.resumeName}）`
      : '自动：沿用工作台当前简历（暂无，回退个人经历库）';
    sel.appendChild(autoOpt);
    for (const resume of resumes) {
      const opt = document.createElement('option');
      opt.value = resume.id;
      opt.textContent = `${resume.name || '未命名简历'}（${kindLabel(resume.kind)}）`;
      sel.appendChild(opt);
    }
    sel.value = selectedResumeValue === 'auto' || resumes.some((r) => r.id === selectedResumeValue) ? selectedResumeValue : 'auto';
  }
  if (els.resumeSourceNote) {
    const mergeNote = describeGreetingMerge(resolved, workbenchState.profile);
    els.resumeSourceNote.textContent = `${resumeFallbackNotice || resolved.label} · ${mergeNote}`;
    els.resumeSourceNote.dataset.source = resolved.source || '';
  }
  updateActionContext();
  const newKey = resolved.useProfile ? 'profile' : `resume:${resolved.resumeId}`;
  if (greeting.resumeKey && greeting.resumeKey !== newKey &&
    (els.greetingInput.value.trim() || greeting.loading || greeting.dirty || greeting.previewActive || greeting.formalBusy)) {
    clearGreetingForResumeChange(clearMessage || '简历选择已变化，原话术已清空，请重新点击「匹配简历并生成话术」。', newKey);
  } else if (!greeting.resumeKey || (!els.greetingInput.value.trim() && !greeting.loading && !greeting.dirty)) {
    greeting.resumeKey = newKey;
  }
  updateGreetingSentUi();
}

function currentJobStatus() {
  if (!currentJobId) return 'new';
  const direct = currentJobData && currentJobData.id === currentJobId ? currentJobData : null;
  const job = (workbenchState.jobs || []).find((item) => item && item.id === currentJobId) || direct || null;
  return job && job.status === 'greeted' ? 'greeted' : 'new';
}

function currentJobRecord() {
  if (!currentJobId) return null;
  const direct = currentJobData && currentJobData.id === currentJobId ? currentJobData : null;
  return (workbenchState.jobs || []).find((item) => item && item.id === currentJobId) || direct || null;
}

function currentGreetingUndoInfo() {
  if (greeting.undoDismissed) return null;
  if (greeting.undo && typeof greeting.undo.undoId === 'string' && greeting.undo.undoId) {
    return { undoId: greeting.undo.undoId, previousStatus: greeting.undo.previousStatus || null };
  }
  const job = currentJobRecord();
  const g = job && job.greeting && typeof job.greeting === 'object' ? job.greeting : null;
  if (g && g.undo && typeof g.undo.undoId === 'string' && g.undo.undoId) {
    return { undoId: g.undo.undoId, previousStatus: g.undo.previousStatus || null };
  }
  return null;
}

function currentGreetingMarked() {
  if (!currentJobId) return false;
  const templateMode = greetingTemplates.mode === 'templates' && Boolean(greetingTemplates.supported);
  if (!templateMode) return currentJobStatus() === 'greeted';
  if (currentJobStatus() === 'greeted') return true;
  if (greeting.justFormalMarked) return true;
  if (currentGreetingUndoInfo()) return true;
  const job = currentJobRecord();
  const g = job && job.greeting && typeof job.greeting === 'object' ? job.greeting : null;
  return Boolean(g && g.markedSent === true);
}

function updateGreetingSentUi() {
  const marked = currentGreetingMarked();
  if (els.greetingSentRow) els.greetingSentRow.hidden = !marked;
  if (els.greetingUndoBtn) {
    const undoInfo = currentGreetingUndoInfo();
    const templateMode = greetingTemplates.mode === 'templates' && Boolean(greetingTemplates.supported);
    const legacyMode = greetingTemplates.mode === 'legacy';
    if (templateMode) {
      els.greetingUndoBtn.hidden = !undoInfo;
      els.greetingUndoBtn.disabled = !undoInfo || greeting.loading || greeting.formalBusy || greetingUndoBusy || !connection.connected || isJobContextBlocked();
      els.greetingUndoBtn.title = undoInfo ? '撤销已发送标记并恢复生成前岗位状态（保留话术，不回滚时间或投递）' : '当前标记不可撤销';
    } else if (legacyMode) {
      els.greetingUndoBtn.hidden = false;
      els.greetingUndoBtn.disabled = greeting.loading || greeting.formalBusy || greetingUndoBusy || !connection.connected || isJobContextBlocked();
    } else {
      els.greetingUndoBtn.hidden = true;
      els.greetingUndoBtn.disabled = true;
      els.greetingUndoBtn.title = '话术模板接口暂不可用，请稍后重试';
    }
  }
}

function handleResumeChange() {
  selectedResumeValue = els.resumeSelect ? (els.resumeSelect.value || 'auto') : 'auto';
  resumeFallbackNotice = '';
  updateResumeOptions({ clearMessage: '已切换简历，原话术已清空，请重新点击「匹配简历并生成话术」。' });
  updateGreetingButtons();
}

function updateJobInState(jobId, jobOrNull, greetingOnly = null) {
  if (!jobId) return;
  const jobs = Array.isArray(workbenchState.jobs) ? workbenchState.jobs.slice() : [];
  const idx = jobs.findIndex((item) => item && item.id === jobId);
  if (jobOrNull && jobOrNull.id === jobId) {
    if (idx >= 0) jobs[idx] = jobOrNull;
    else jobs.push(jobOrNull);
  } else if (idx >= 0 && greetingOnly) {
    jobs[idx] = { ...jobs[idx], greeting: greetingOnly };
  }
  workbenchState = { ...workbenchState, jobs };
}

function findCurrentApplication() {
  if (!currentJobId) return null;
  return (workbenchState.applications || []).find((app) => app && app.jobId === currentJobId) || null;
}

function progressDomValues() {
  return {
    resumeRequested: Boolean(els.progressRequested && els.progressRequested.checked),
    resumeSent: Boolean(els.progressSent && els.progressSent.checked),
    resumeReceived: Boolean(els.progressReceived && els.progressReceived.checked),
    interviewInvited: Boolean(els.progressInvited && els.progressInvited.checked),
    interviewAt: els.progressInterviewAt ? String(els.progressInterviewAt.value || '') : ''
  };
}

function sameProgress(a, b) {
  return Boolean(a && b) &&
    a.resumeRequested === b.resumeRequested &&
    a.resumeSent === b.resumeSent &&
    a.resumeReceived === b.resumeReceived &&
    a.interviewInvited === b.interviewInvited &&
    a.interviewAt === b.interviewAt;
}

function applyProgressValuesToDom(values) {
  if (els.progressRequested) els.progressRequested.checked = Boolean(values.resumeRequested);
  if (els.progressSent) els.progressSent.checked = Boolean(values.resumeSent);
  if (els.progressReceived) els.progressReceived.checked = Boolean(values.resumeReceived);
  if (els.progressInvited) els.progressInvited.checked = Boolean(values.interviewInvited);
  if (els.progressInterviewAt) els.progressInterviewAt.value = values.interviewAt || '';
  updateInterviewTimeVisibility();
}

function updateInterviewTimeVisibility() {
  if (!els.progressInterviewWrap) return;
  const invited = Boolean(els.progressInvited && els.progressInvited.checked);
  const timeValue = els.progressInterviewAt ? String(els.progressInterviewAt.value || '') : '';
  els.progressInterviewWrap.hidden = !(invited || Boolean(timeValue));
}

function applyProgressControlsEnabled() {
  const enabled = Boolean(currentJobId && connection.connected && !isJobContextBlocked());
  [els.progressRequested, els.progressSent, els.progressReceived, els.progressInvited, els.progressInterviewAt]
    .forEach((el) => { if (el) el.disabled = !enabled; });
}

function updateProgressStage(app) {
  if (!els.progressStage) return;
  if (!currentJobId) {
    els.progressStage.textContent = '';
    return;
  }
  if (app && app.stage) {
    els.progressStage.textContent = `工作台阶段：${STAGE_LABELS[app.stage] || app.stage}`;
  } else {
    els.progressStage.textContent = '工作台暂无投递记录';
  }
}

function applyProgressReadbackFromState({ force = false } = {}) {
  if (!els.jobForm || els.jobForm.hidden) {
    applyProgressControlsEnabled();
    return;
  }
  if (!currentJobId) {
    updateProgressStage(null);
    applyProgressControlsEnabled();
    return;
  }
  const app = findCurrentApplication();
  const incoming = normalizeProgressFromApplication(app);
  if (progress.dirty && !force) {
    updateProgressStage(app);
    applyProgressControlsEnabled();
    return;
  }
  if (progress.syncing && !force) return;
  const sameJob = progress.jobId === currentJobId;
  if (!force && sameJob && sameProgress(progress.values, incoming)) {
    updateProgressStage(app);
    applyProgressControlsEnabled();
    return;
  }
  progress.jobId = currentJobId;
  progress.values = incoming;
  progress.dirty = false;
  applyProgressValuesToDom(incoming);
  updateProgressStage(app);
  applyProgressControlsEnabled();
  if (app) {
    const checkedCount = ['resumeRequested', 'resumeSent', 'resumeReceived', 'interviewInvited']
      .filter((key) => incoming[key]).length;
    setStatus(els.progressStatus, checkedCount
      ? `已从工作台回读进度（已勾选 ${checkedCount} 项${incoming.interviewAt ? `，面试时间 ${incoming.interviewAt}` : ''}）。`
      : '工作台已有该岗位投递记录，但尚未记录插件进度；可手动勾选同步。', '');
  } else {
    setStatus(els.progressStatus, '尚未记录进度。', '');
  }
  if (incoming.interviewInvited && !incoming.interviewAt) {
    setStatus(els.progressStatus, '已记录收到面试邀请；可补充面试时间。', 'warn');
  }
}

function resetProgressForNewJob() {
  if (progress.timer) {
    clearTimeout(progress.timer);
    progress.timer = null;
  }
  progress = {
    jobId: '',
    values: { resumeRequested: false, resumeSent: false, resumeReceived: false, interviewInvited: false, interviewAt: '' },
    dirty: false,
    syncing: false,
    timer: null
  };
  applyProgressValuesToDom(progress.values);
  if (els.progressStage) els.progressStage.textContent = '';
  setStatus(els.progressStatus, '', '');
  applyProgressControlsEnabled();
}

function scheduleProgressSync(delay = PROGRESS_DEBOUNCE_MS) {
  if (progress.timer) clearTimeout(progress.timer);
  progress.timer = setTimeout(() => {
    progress.timer = null;
    if (progress.dirty) syncProgress();
  }, delay);
}

function handleProgressChange() {
  if (!currentJobId) {
    setStatus(els.progressStatus, '请先读取并同步岗位，再手动记录进度。', 'warn');
    const app = findCurrentApplication();
    applyProgressValuesToDom(normalizeProgressFromApplication(app));
    return;
  }
  if (isJobContextBlocked()) {
    applyProgressValuesToDom(progress.values);
    setStatus(els.progressStatus, jobContextState.message || '当前页面已变化，请重新读取岗位后再记录进度。', 'error');
    return;
  }
  progress.jobId = currentJobId;
  progress.values = progressDomValues();
  updateInterviewTimeVisibility();
  progress.dirty = true;
  setStatus(els.progressStatus, connection.connected ? '正在同步求职进度到工作台…' : '等待连接工作台后自动同步进度…', '');
  if (connection.connected) scheduleProgressSync();
}

async function syncProgress() {
  if (!currentJobId || progress.syncing) {
    if (progress.syncing) progress.dirty = true;
    return false;
  }
  if (!connection.connected) {
    setStatus(els.progressStatus, '等待连接工作台后自动同步进度…', 'warn');
    return false;
  }
  const base = workbenchBase;
  const jobId = currentJobId;
  const sentValues = progressDomValues();
  const resumeId = resolvedResume && resolvedResume.resumeId ? resolvedResume.resumeId : '';
  progress.syncing = true;
  setStatus(els.progressStatus, '正在同步求职进度到工作台…', '');
  try {
    const beforeCheck = await verifyJobContext({ updateUi: true });
    if (!beforeCheck.ok) {
      progress.syncing = false;
      progress.dirty = false;
      applyProgressValuesToDom(progress.values);
      setStatus(els.progressStatus, beforeCheck.message || '当前页面已变化，请重新读取岗位后再记录进度。', 'error');
      return false;
    }
    progress.dirty = false;
    progress.values = sentValues;
    const res = await callApi(base, '/api/applications/progress', {
      method: 'POST',
      body: {
        jobId,
        ...(resumeId ? { resumeId } : {}),
        progress: { ...sentValues }
      },
      timeoutMs: 12000
    });
    if (base !== workbenchBase || jobId !== currentJobId) return false;
    if (!res.ok) throw httpErrorFromResponse(res);
    const afterCheck = await verifyJobContext({ updateUi: true });
    if (!afterCheck.ok) {
      progress.syncing = false;
      progress.dirty = false;
      setStatus(els.progressStatus, `进度请求已返回，但${afterCheck.message}`, 'error');
      return false;
    }
    const app = res.data && res.data.application ? res.data.application : null;
    if (!app || !app.id) {
      const err = new Error('invalid');
      err.kind = 'invalid';
      throw err;
    }
    const apps = Array.isArray(workbenchState.applications) ? workbenchState.applications.slice() : [];
    const idx = apps.findIndex((item) => item && item.jobId === jobId);
    if (idx >= 0) apps[idx] = app;
    else apps.push(app);
    workbenchState = { ...workbenchState, applications: apps };
    const incoming = normalizeProgressFromApplication(app);
    const domNow = progressDomValues();
    progress.syncing = false;
    progress.jobId = jobId;
    if (sameProgress(domNow, sentValues)) {
      progress.values = incoming;
      progress.dirty = false;
      applyProgressValuesToDom(incoming);
    } else {
      progress.values = domNow;
      progress.dirty = true;
    }
    updateProgressStage(app);
    const stageLabel = STAGE_LABELS[app.stage] || app.stage || '待投递';
    let message = `已同步求职进度到工作台（阶段：${stageLabel}）`;
    if (incoming.interviewInvited && !incoming.interviewAt) message += '；建议填写面试时间以同步面试安排';
    if (incoming.interviewInvited && incoming.interviewAt) message += `；面试邀请时间：${incoming.interviewAt}`;
    setStatus(els.progressStatus, message, incoming.interviewInvited && !incoming.interviewAt ? 'warn' : 'ok');
    if (progress.dirty) scheduleProgressSync(100);
    return true;
  } catch (err) {
    if (base !== workbenchBase || jobId !== currentJobId) return false;
    progress.syncing = false;
    progress.dirty = true;
    if (err && err.kind === 'connection') {
      setStatus(els.progressStatus, '同步进度失败：无法连接本地工作台；恢复连接后会自动重试同步。', 'error');
      loadWorkbench({ reason: 'manual' });
    } else {
      const info = classifyActionError(err, base, '同步进度');
      setStatus(els.progressStatus, info.message, 'error');
    }
    return false;
  } finally {
    progress.syncing = false;
  }
}

/* ------------------------------ 岗位信息、完整度与自动同步 ------------------------------ */
function applyCollapseState(kind) {
  if (kind === 'jd') {
    const text = els.jdInput ? els.jdInput.value || '' : '';
    const long = text.trim().length > 80;
    if (els.jdInput) {
      els.jdInput.classList.toggle('collapsed', long && !jdExpanded);
      els.jdInput.classList.toggle('expanded', long && jdExpanded);
    }
    if (els.jdExpandBtn) {
      els.jdExpandBtn.hidden = !long;
      els.jdExpandBtn.textContent = jdExpanded ? '收起' : '展开全文';
      els.jdExpandBtn.setAttribute('aria-expanded', jdExpanded ? 'true' : 'false');
    }
  } else {
    const text = els.reqInput ? els.reqInput.value || '' : '';
    const long = text.trim().length > 50;
    if (els.reqInput) {
      els.reqInput.classList.toggle('collapsed', long && !reqExpanded);
      els.reqInput.classList.toggle('expanded', long && reqExpanded);
    }
    if (els.reqExpandBtn) {
      els.reqExpandBtn.hidden = !long;
      els.reqExpandBtn.textContent = reqExpanded ? '收起' : '展开全文';
      els.reqExpandBtn.setAttribute('aria-expanded', reqExpanded ? 'true' : 'false');
    }
  }
}

function updateJdCount() {
  if (!els.jdCount || !els.jdInput) return;
  els.jdCount.textContent = `${els.jdInput.value.trim().length} 字`;
}

function collectJobForm() {
  return {
    title: els.titleInput ? els.titleInput.value.trim() : '',
    company: els.companyInput ? els.companyInput.value.trim() : '',
    location: els.locationInput ? els.locationInput.value.trim() : '',
    salary: els.salaryInput ? els.salaryInput.value.trim() : '',
    jdText: els.jdInput ? els.jdInput.value.trim() : '',
    requirementsText: els.reqInput ? els.reqInput.value.trim() : '',
    url: currentUrl
  };
}

function signatureOfPayload(payload) {
  return JSON.stringify([
    payload.title,
    payload.company,
    payload.location,
    payload.salary,
    payload.url,
    payload.jdText,
    payload.requirementsText
  ]);
}

function buildParsed(payload) {
  const sections = extractSectionsFromText(payload.jdText);
  return deriveParsedFromForm({
    title: payload.title,
    jdText: payload.jdText,
    requirementsText: payload.requirementsText,
    responsibilitiesText: sections.responsibilitiesText || lastResponsibilitiesText
  });
}

function collectJobAndQuality() {
  const payload = collectJobForm();
  const quality = evaluateJobQuality(payload, extractionMeta, jdManuallyEdited);
  const parsed = buildParsed(payload);
  return { payload, parsed, quality, key: signatureOfPayload(payload) };
}

function renderQualityUi(quality) {
  if (!els.qualityHint) return;
  if (!els.jobForm || els.jobForm.hidden) {
    els.qualityHint.hidden = true;
    return;
  }
  els.qualityHint.hidden = quality.state === 'ok';
  els.qualityHint.dataset.state = quality.state;
  els.qualityHint.dataset.code = quality.code || 'OK';
  els.qualityHint.textContent = quality.message;
}

function setSyncStatus(state, message) {
  if (!els.syncStatus) return;
  els.syncStatus.textContent = message || '';
  if (state) els.syncStatus.dataset.state = state;
  else delete els.syncStatus.dataset.state;
}

function refreshSyncButton() {
  if (!els.syncNowBtn) return;
  const hiddenForm = !els.jobForm || els.jobForm.hidden;
  if (hiddenForm) {
    els.syncNowBtn.hidden = true;
    return;
  }
  const { quality, key } = collectJobAndQuality();
  const needs = quality.ok && (!currentJobId || key !== syncedSignature);
  els.syncNowBtn.hidden = !(needs || (els.syncStatus && els.syncStatus.dataset.state === 'error'));
  els.syncNowBtn.textContent = currentJobId ? '重新同步' : '立即同步';
}

function refreshQualityAndActions() {
  const info = collectJobAndQuality();
  renderQualityUi(info.quality);
  updateJdCount();
  applyCollapseState('jd');
  applyCollapseState('req');
  refreshSyncButton();
  if (!info.quality.ok) {
    setSyncStatus(info.quality.state === 'error' ? 'error' : 'incomplete',
      info.quality.state === 'error' ? `${info.quality.message}` : `${info.quality.message}`);
  }
  return info;
}

function setWarnings(warnings) {
  if (!els.warnings) return;
  const list = Array.isArray(warnings) ? warnings.filter(Boolean) : [];
  if (!list.length) {
    els.warnings.hidden = true;
    els.warnings.textContent = '';
    return;
  }
  els.warnings.hidden = false;
  els.warnings.innerHTML = list.map((item) => `<div>· ${escapeHtml(item)}</div>`).join('');
}

function deriveExtractionMeta(extraction) {
  const warnings = extraction && Array.isArray(extraction.warnings) ? extraction.warnings.filter(Boolean) : [];
  const text = warnings.join(' ');
  return {
    isTruncated: Boolean(extraction && extraction.isTruncated) || /截断|仅显示摘要|登录后查看|登录查看完整/.test(text),
    missingRequirements: Boolean(extraction && extraction.missingRequirements) ||
      (/任职要求/.test(text) && /未识别|缺少|补充/.test(text))
  };
}

function resetGreetingForNewJob() {
  greeting.requestSeq += 1;
  if (greetingSaveTimer) {
    clearTimeout(greetingSaveTimer);
    greetingSaveTimer = null;
  }
  greeting = {
    requestSeq: greeting.requestSeq,
    loading: false,
    loadingAction: '',
    dirty: false,
    jobId: '',
    resumeKey: '',
    tips: [],
    lastError: '',
    suppressAutoLoad: false,
    previewActive: false,
    previewHash: '',
    previewText: '',
    previewSource: 'local',
    previewSourceLabel: '',
    previewMissing: [],
    previewWarnings: [],
    previewEdited: false,
    previewStale: false,
    previewOverrides: {},
    previewScope: null,
    formalBusy: false,
    undo: null,
    justFormalMarked: false,
    undoDismissed: false
  };
  if (els.greetingInput) els.greetingInput.value = '';
  if (els.revisionInput) els.revisionInput.value = '';
  renderGreetingTips([]);
  if (els.greetingResult) els.greetingResult.hidden = true;
  if (els.greetingSyncNote) els.greetingSyncNote.textContent = '';
  setStatus(els.greetingStatus, '', '');
  renderGreetingPreviewMeta();
  renderGreetingMissingFields();
  if (greetingTemplates.supported && greetingTemplates.list.length) {
    greetingTemplates.selectedId = resolveSelectedTemplateId(
      greetingTemplates.list,
      greetingTemplates.defaultTemplateId,
      greetingTemplates.defaultTemplateId
    );
    renderTemplateUi();
  }
  updateGreetingSentUi();
  updateGreetingButtons();
}

function clearGreetingForResumeChange(message, newKey) {
  greeting.requestSeq += 1;
  if (greetingSaveTimer) {
    clearTimeout(greetingSaveTimer);
    greetingSaveTimer = null;
  }
  greeting.loading = false;
  greeting.loadingAction = '';
  greeting.dirty = false;
  greeting.jobId = '';
  greeting.tips = [];
  greeting.lastError = '';
  greeting.suppressAutoLoad = true;
  greeting.resumeKey = newKey || currentResumeKey();
  greeting.formalBusy = false;
  resetGreetingPreviewFields();
  if (els.greetingInput) els.greetingInput.value = '';
  if (els.greetingResult) els.greetingResult.hidden = true;
  if (els.greetingSyncNote) els.greetingSyncNote.textContent = '';
  renderGreetingTips([]);
  setStatus(els.greetingStatus, message || '简历选择已变化，原话术已清空，请重新生成。', 'warn');
  updateGreetingSentUi();
  updateGreetingButtons();
}

function applyJobToForm(data) {
  currentJobId = '';
  currentJobSource = '';
  currentJobData = null;
  currentUrl = sanitizeJobUrl(data.url || '');
  extractionMeta = data.meta || { isTruncated: false, missingRequirements: false };
  jdManuallyEdited = false;
  jobFormDirty = false;
  syncedSignature = '';
  lastResponsibilitiesText = data.responsibilitiesText || '';
  jdExpanded = false;
  reqExpanded = false;
  if (els.titleInput) els.titleInput.value = data.title || '';
  if (els.companyInput) els.companyInput.value = data.company || '';
  if (els.locationInput) els.locationInput.value = data.location || '';
  if (els.salaryInput) els.salaryInput.value = data.salary || '';
  if (els.jdInput) els.jdInput.value = data.jdText || '';
  if (els.reqInput) els.reqInput.value = data.requirementsText || '';
  setWarnings(data.warnings || []);
  resetProgressForNewJob();
  resetGreetingForNewJob();
  updateResumeOptions();
  if (els.jobForm) els.jobForm.hidden = false;
  setSyncStatus('', '');
  refreshQualityAndActions();
  updateActionContext();
  updateGreetingButtons();
  applyProgressControlsEnabled();
}

function updateFieldFromInput() {
  jobFormDirty = true;
  const info = refreshQualityAndActions();
  updateActionContext();
  if (isJobContextBlocked()) {
    cancelAutoSync();
    setSyncStatus('error', jobContextState.message || '当前页面已变化，请重新读取岗位后再同步。');
    return;
  }
  if (!info.quality.ok) {
    cancelAutoSync();
    if (jobFormDirty && currentJobId) {
      setSyncStatus(info.quality.state === 'error' ? 'error' : 'incomplete', info.quality.message);
    }
    return;
  }
  if (info.quality.ok) {
    if (!connection.connected) {
      setSyncStatus('waiting', '岗位信息完整，等待连接本地工作台后自动同步…');
    } else {
      setSyncStatus('', '岗位信息完整，正在准备自动同步…');
      scheduleAutoSync();
    }
    refreshSyncButton();
  }
}

function cancelAutoSync() {
  if (autoSyncTimer) {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = null;
  }
}

function scheduleAutoSync(delay = AUTO_SYNC_DEBOUNCE_MS) {
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    autoSyncTimer = null;
    if (els.jobForm && !els.jobForm.hidden) autoSyncCurrentJob();
  }, delay);
}

function loadExistingGreetingIfAppropriate(job) {
  if (!job || greeting.dirty || greeting.loading || greeting.previewActive || greeting.formalBusy || greeting.suppressAutoLoad) return;
  if (els.greetingInput && els.greetingInput.value.trim()) return;
  const g = job.greeting && typeof job.greeting === 'object' ? job.greeting : null;
  const text = g && typeof g.text === 'string' ? g.text.trim() : '';
  if (!text || !currentJobId || greeting.jobId === currentJobId) return;
  resetGreetingPreviewFields();
  greeting.jobId = currentJobId;
  greeting.resumeKey = currentResumeKey();
  greeting.tips = Array.isArray(g.tips) ? g.tips : [];
  greeting.undo = g && g.undo && typeof g.undo.undoId === 'string' && g.undo.undoId
    ? { undoId: g.undo.undoId, previousStatus: g.undo.previousStatus || null }
    : null;
  greeting.justFormalMarked = false;
  greeting.undoDismissed = false;
  greeting.dirty = false;
  greeting.lastError = '';
  if (els.greetingInput) els.greetingInput.value = text;
  renderGreetingTips(greeting.tips);
  if (els.greetingResult) els.greetingResult.hidden = false;
  if (els.greetingSyncNote) els.greetingSyncNote.textContent = '已载入工作台已有话术';
  setStatus(els.greetingStatus, '已载入工作台该岗位已有话术；仅标记，请手动复制发送。', '');
  updateGreetingButtons();
}

async function doAutoSync() {
  if (!els.jobForm || els.jobForm.hidden) return false;
  const initial = collectJobAndQuality();
  if (!initial.quality.ok) {
    renderQualityUi(initial.quality);
    setSyncStatus(initial.quality.state === 'error' ? 'error' : 'incomplete', initial.quality.message);
    refreshSyncButton();
    return false;
  }
  if (!connection.connected) {
    setSyncStatus('waiting', '岗位信息完整，等待连接本地工作台后自动同步…');
    refreshSyncButton();
    return false;
  }
  if (isJobContextBlocked()) {
    setSyncStatus('error', jobContextState.message || '当前页面已变化，请重新读取岗位后再同步。');
    refreshSyncButton();
    return false;
  }
  const base = workbenchBase;
  const payload = initial.payload;
  const parsed = initial.parsed;
  const key = initial.key;
  setSyncStatus('', '正在自动同步到本地工作台…');
  refreshSyncButton();
  try {
    const stateRes = await callApi(base, '/api/state', { timeoutMs: 6000 });
    if (base !== workbenchBase) return false;
    if (!stateRes.ok) throw httpErrorFromResponse(stateRes);
    const stateData = stateRes.data;
    if (!stateData || typeof stateData !== 'object' || (!Array.isArray(stateData.jobs) && !Array.isArray(stateData.applications))) {
      const err = new Error('invalid');
      err.kind = 'invalid';
      throw err;
    }
    applyWorkbenchState(stateData);
    const beforeWriteCheck = await verifyJobContext({ updateUi: true });
    if (!beforeWriteCheck.ok) {
      setSyncStatus('error', beforeWriteCheck.message || '当前页面已变化，已停止同步；请重新读取岗位。');
      refreshSyncButton();
      return false;
    }
    const duplicate = findDuplicateJob(stateData.jobs || [], payload);
    let job = null;
    let kind = 'created';
    if (duplicate) {
      if (duplicate.source === 'extension') {
        const updateRes = await callApi(base, `/api/jobs/${encodeURIComponent(duplicate.id)}`, {
          method: 'PUT',
          body: {
            title: payload.title,
            company: payload.company,
            location: payload.location,
            salary: payload.salary,
            jdText: payload.jdText,
            url: payload.url,
            parsed
          },
          timeoutMs: 12000
        });
        if (base !== workbenchBase) return false;
        if (updateRes.status === 404) {
          job = null;
        } else if (!updateRes.ok) {
          throw httpErrorFromResponse(updateRes);
        } else {
          const updated = updateRes.data && updateRes.data.job ? updateRes.data.job : null;
          if (!updated || !updated.id) {
            const err = new Error('invalid');
            err.kind = 'invalid';
            throw err;
          }
          job = updated;
          kind = 'updated';
        }
      } else {
        job = duplicate;
        kind = 'duplicate-manual';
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
          parsed
        },
        timeoutMs: 12000
      });
      if (base !== workbenchBase) return false;
      if (!createRes.ok) throw httpErrorFromResponse(createRes);
      const created = createRes.data && createRes.data.job ? createRes.data.job : null;
      if (!created || !created.id) {
        const err = new Error('invalid');
        err.kind = 'invalid';
        throw err;
      }
      job = created;
      kind = 'created';
    }
    if (base !== workbenchBase) return false;
    const afterWriteCheck = await verifyJobContext({ updateUi: true });
    if (!afterWriteCheck.ok) {
      setSyncStatus('error', `同步结果已返回，但${afterWriteCheck.message}`);
      refreshSyncButton();
      return false;
    }
    currentJobId = String(job.id);
    currentJobSource = job.source || 'extension';
    currentJobData = job;
    syncedSignature = key;
    updateJobInState(currentJobId, job);
    persistCurrentJobId();
    updateResumeOptions();
    applyProgressReadbackFromState({ force: progress.jobId !== currentJobId && !progress.dirty });
    loadExistingGreetingIfAppropriate(job);
    const latest = collectJobAndQuality();
    jobFormDirty = !(latest.quality.ok && latest.key === key);
    let label = '已自动同步到工作台（新建）';
    if (kind === 'updated') label = '已更新已有插件岗位（未重复创建）';
    if (kind === 'duplicate-manual') label = '工作台已存在相同岗位（手动来源，未重复创建也未覆盖）';
    setSyncStatus('ok', `${label} · ${shortTime()}`);
    scheduleContextPoll();
    refreshSyncButton();
    if (jobFormDirty && latest.quality.ok && connection.connected) scheduleAutoSync(200);
    return true;
  } catch (err) {
    if (base !== workbenchBase) return false;
    if (err && err.kind === 'connection') {
      connection.connected = false;
      connection.lastError = connectionErrorMessage(base, err.aborted ? 'timeout' : 'network', null, reconnectDelay);
      updateConnectionUi();
      setSyncStatus('error', `同步失败：无法连接本地工作台（${base}）。请确认已运行 npm start；若使用 4180 等端口请在下方第 04 节修改地址，恢复连接后会自动同步。`);
      loadWorkbench({ reason: 'manual' });
    } else if (err && err.kind === 'http') {
      const code = err.code || '';
      if (code.startsWith('AI_') || err.status === 502 || err.status === 504) {
        setSyncStatus('error', `同步失败：工作台接口异常（HTTP ${err.status}${code ? ` / ${code}` : ''}）：${err.message}`);
      } else if (err.status === 400) {
        setSyncStatus('error', `同步失败（HTTP 400）：${err.message}。请检查岗位名称、JD 与任职要求是否完整。`);
      } else {
        setSyncStatus('error', `同步失败（HTTP ${err.status}）：${err.message}`);
      }
    } else if (err && err.kind === 'invalid') {
      setSyncStatus('error', `同步失败：地址（${base}）返回的不是 JobFlow 工作台数据，请检查工作台地址或端口。`);
    } else {
      setSyncStatus('error', `同步失败：${(err && err.message) || '未知错误'}`);
    }
    refreshSyncButton();
    return false;
  }
}

function autoSyncCurrentJob() {
  cancelAutoSync();
  if (syncPromise) {
    return syncPromise.then((ok) => {
      if (!ok || !els.jobForm || els.jobForm.hidden) return Boolean(ok);
      const latest = collectJobAndQuality();
      if (latest.quality.ok && (!currentJobId || latest.key !== syncedSignature)) {
        return autoSyncCurrentJob();
      }
      return true;
    });
  }
  syncPromise = doAutoSync().finally(() => { syncPromise = null; });
  return syncPromise;
}

async function ensureSyncedForAction({ force = false } = {}) {
  if (!els.jobForm || els.jobForm.hidden) return false;
  const contextCheck = await verifyJobContext({ updateUi: true });
  if (!contextCheck.ok) {
    setStatus(els.greetingStatus, contextCheck.message || '当前页面已变化，请重新读取岗位后再操作。', 'error');
    return false;
  }
  let info = collectJobAndQuality();
  renderQualityUi(info.quality);
  if (!info.quality.ok) return false;
  if (!force && currentJobId && info.key === syncedSignature && !syncPromise) return true;
  if (!connection.connected) {
    const ok = await loadWorkbench({ reason: 'manual' });
    if (!ok) return false;
    info = collectJobAndQuality();
    if (!info.quality.ok) return false;
  }
  const synced = await autoSyncCurrentJob();
  if (!synced) return false;
  info = collectJobAndQuality();
  if (!info.quality.ok) return false;
  return Boolean(currentJobId && info.key === syncedSignature);
}

async function readCurrentJob() {
  if (reading) return;
  reading = true;
  if (els.readJobBtn) {
    els.readJobBtn.disabled = true;
    els.readJobBtn.textContent = '读取中…';
  }
  setStatus(els.readStatus, '正在读取当前页面可见的岗位信息…', '');
  cancelAutoSync();
  try {
    if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.scripting) {
      throw new Error('当前环境不支持 Chrome 扩展 API，请在 Chrome/Edge 扩展侧边栏中使用');
    }
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || !tab.id) throw new Error('未找到当前标签页');
    const urlValue = String(tab.url || '').toLowerCase();
    const restricted = !urlValue ||
      urlValue.startsWith('chrome://') ||
      urlValue.startsWith('chrome-extension://') ||
      urlValue.startsWith('edge://') ||
      urlValue.startsWith('about:') ||
      urlValue.startsWith('devtools://') ||
      urlValue.startsWith('view-source:') ||
      urlValue.startsWith('https://chromewebstore.google.com') ||
      urlValue.startsWith('https://chrome.google.com/webstore');
    if (restricted) {
      throw new Error('当前页面不支持读取（浏览器内置页面或未授权访问的页面），请在招聘网站（如 BOSS 直聘）的岗位详情页使用「读取当前岗位」');
    }
    let results;
    try {
      results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extract-job.js'] });
    } catch (err) {
      const raw = String((err && err.message) || err || '读取失败');
      if (/cannot access|not allowed|permission|gallery|chrome:\/\/|edge:\/\/|receiving end|missing host|无法访问|cannot be scripted/i.test(raw)) {
        throw new Error('当前页面不在可读取范围内（可能是浏览器内置页面、扩展商店或未授权访问的页面），请打开招聘网站（如 BOSS 直聘）的岗位详情页后重试。');
      }
      throw err;
    }
    const extraction = results && results[0] && results[0].result;
    if (!extraction || typeof extraction !== 'object') throw new Error('未能从当前页面读取到岗位信息，请刷新页面或手动填写');

    const sectionsFromJd = extractSectionsFromText(extraction.jdText || '');
    const meta = deriveExtractionMeta(extraction);
    const sanitizedUrl = sanitizeJobUrl(extraction.url || tab.url || '');
    const data = {
      title: extraction.title || '',
      company: extraction.company || '',
      location: extraction.location || '',
      salary: extraction.salary || '',
      jdText: extraction.jdText || '',
      requirementsText: extraction.requirementsText || sectionsFromJd.requirementsText || '',
      responsibilitiesText: extraction.responsibilitiesText || sectionsFromJd.responsibilitiesText || '',
      url: sanitizedUrl,
      warnings: extraction.warnings || [],
      meta
    };
    // 读取是异步的：返回时再次核对当前标签页与页面身份，避免把切换前/换岗后的页面当成当前岗位
    const freshTabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const freshTab = freshTabs && freshTabs[0];
    if (!freshTab || String(freshTab.id) !== String(tab.id)) {
      throw new Error('读取期间当前页面已切换，请重新点击「读取当前岗位」。');
    }
    if (normalizeContextUrl(freshTab.url || '') !== normalizeContextUrl(tab.url || '')) {
      throw new Error('读取期间当前页面地址已变化，请重新点击「读取当前岗位」。');
    }
    const identity = {
      tabId: tab.id,
      url: sanitizedUrl || tab.url || '',
      pageTitle: extraction.pageTitle || '',
      title: data.title || '',
      company: data.company || ''
    };
    const probe = await probeTabIdentity(tab.id, tab.url || '');
    if (!probe) {
      throw new Error('读取后无法确认当前页面岗位，请重新点击「读取当前岗位」。');
    }
    const readCheck = compareJobContext(identity, probe);
    if (!readCheck.ok) {
      throw new Error(readCheck.message || '读取期间当前页面已变化，请重新点击「读取当前岗位」。');
    }
    currentTabId = tab.id;
    currentJobIdentity = identity;
    contextSeq += 1;
    contextAppliedSeq = contextSeq;
    applyJobToForm(data);
    setJobContextState({ ok: true, reason: 'ok', message: '' });
    scheduleContextPoll();
    persistCurrentJobId();
    const q = refreshQualityAndActions();
    const label = `${data.title || '（未识别标题）'}${data.company ? ` @ ${data.company}` : ''}`;
    const jdLen = data.jdText.trim().length;
    if (!q.quality.ok) {
      setStatus(els.readStatus, `已读取：${label}，JD ${jdLen} 字；${q.quality.message}`, q.quality.state === 'error' ? 'error' : 'warn');
    } else {
      setStatus(els.readStatus, `已读取：${label}，JD ${jdLen} 字；信息完整，正在自动同步到工作台…`, 'ok');
      const synced = await autoSyncCurrentJob();
      if (synced && currentJobId) {
        setStatus(els.readStatus, `已读取：${label}（JD ${jdLen} 字）`, 'ok');
        scheduleContextPoll();
      } else if (!synced) {
        const syncText = els.syncStatus ? els.syncStatus.textContent : '';
        const syncState = els.syncStatus && els.syncStatus.dataset.state === 'error' ? 'error' : 'warn';
        setStatus(els.readStatus, `已读取：${label}（JD ${jdLen} 字）${syncText ? `；${syncText}` : '；尚未同步到工作台'}`,
          isJobContextBlocked() || syncState === 'error' ? 'error' : 'warn');
      }
    }
  } catch (err) {
    setStatus(els.readStatus, `读取失败：${(err && err.message) || '读取失败'}`, 'error');
  } finally {
    reading = false;
    if (els.readJobBtn) {
      els.readJobBtn.disabled = false;
      els.readJobBtn.textContent = '读取当前岗位';
    }
  }
}

/* ------------------------------ 话术编辑、复制、生成与改写 ------------------------------ */
function greetingTextValue() {
  return els.greetingInput ? String(els.greetingInput.value || '') : '';
}
function revisionValue() {
  return els.revisionInput ? String(els.revisionInput.value || '').trim() : '';
}

function renderGreetingTips(tips) {
  if (!els.greetingTips) return;
  const list = Array.isArray(tips) ? tips.map((t) => String(t || '').trim()).filter(Boolean) : [];
  els.greetingTips.innerHTML = list.map((tip) => `<li>${escapeHtml(tip)}</li>`).join('');
  els.greetingTips.hidden = !list.length;
}

function updateGreetingButtons() {
  const loading = greeting.loading;
  const hasText = greetingTextValue().trim().length > 0;
  const hasJob = Boolean(els.jobForm && !els.jobForm.hidden);
  const blocked = isJobContextBlocked();
  const templateMode = greetingTemplates.mode === 'templates' && Boolean(greetingTemplates.supported);
  const legacyMode = greetingTemplates.mode === 'legacy';
  const modeError = greetingTemplates.mode === 'error';
  const templateBusy = greetingTemplates.busy || greetingTemplates.parsing;
  const connected = Boolean(connection.connected);
  if (els.generateBtn) {
    els.generateBtn.disabled = loading || greeting.formalBusy || !hasJob || blocked || modeError || (templateMode && !connected);
    els.generateBtn.textContent = modeError
      ? '话术模板暂不可用'
      : (loading && greeting.loadingAction === 'generate'
        ? (templateMode ? '正在预览…' : '正在生成话术…')
        : (templateMode ? '预览话术（不写入）' : '生成打招呼语'));
    els.generateBtn.title = !hasJob
      ? '请先在上方点击「读取当前岗位」'
      : (modeError
        ? (greetingTemplates.probeError || '话术模板接口暂不可用，请稍后重试；不会回退旧版写入')
        : (blocked
          ? (jobContextState.message || '当前页面已变化，请重新读取岗位')
          : (templateMode
            ? '只读试用预览：不写入岗位话术、岗位状态或投递状态'
            : (legacyMode
              ? '旧版正式生成入口：点击将直接写入岗位并标记已发送'
              : '正在读取话术模板能力…'))));
  }
  if (els.regenerateBtn) {
    els.regenerateBtn.disabled = loading || greeting.formalBusy || !hasJob || blocked || modeError || (templateMode && !connected);
    els.regenerateBtn.textContent = modeError
      ? '暂不可用'
      : (loading && greeting.loadingAction === 'generate'
        ? (templateMode ? '预览中…' : '生成中…')
        : (templateMode ? '重新预览' : '重新生成'));
  }
  if (els.confirmBtn) {
    const canConfirm = templateMode && greeting.previewActive && isPreviewBoundToCurrent();
    els.confirmBtn.hidden = !canConfirm;
    els.confirmBtn.disabled = !canConfirm || loading || greeting.formalBusy || !hasText || !hasJob || blocked || !connected || greeting.previewStale;
    els.confirmBtn.textContent = greeting.formalBusy ? '正在确认生成…' : '确认生成并标记已发送';
  }
  if (els.copyGreetingBtn) els.copyGreetingBtn.disabled = loading || greeting.formalBusy || !hasText;
  if (els.saveAsTemplateBtn) {
    const showSaveAs = templateMode && hasText;
    els.saveAsTemplateBtn.hidden = !showSaveAs;
    els.saveAsTemplateBtn.disabled = !showSaveAs || templateBusy || loading || greeting.formalBusy || blocked || !connected;
    els.saveAsTemplateBtn.textContent = greetingTemplates.busy ? '保存中…' : '手改另存为模板';
  }
  if (els.reviseBtn) {
    els.reviseBtn.disabled = loading || !hasText || !revisionValue() || !hasJob || blocked;
    els.reviseBtn.textContent = loading && greeting.loadingAction === 'revise' ? '改写中…' : '按修改要求改写';
  }
  if (els.templateSelect) els.templateSelect.disabled = !templateMode || templateBusy || loading || greeting.formalBusy || !connected || !greetingTemplates.list.length;
  if (els.saveDefaultTemplateBtn) {
    els.saveDefaultTemplateBtn.disabled = templateBusy || loading || greeting.formalBusy || !connected || !templateMode || !greetingTemplates.list.length;
  }
  if (els.restoreDefaultTemplateBtn) {
    els.restoreDefaultTemplateBtn.disabled = templateBusy || loading || greeting.formalBusy || !connected || !templateMode;
  }
  if (els.parseTemplateBtn) {
    els.parseTemplateBtn.disabled = !templateMode || templateBusy || !connected;
    els.parseTemplateBtn.textContent = greetingTemplates.parsing ? '识别中…' : '识别固定/动态部分';
  }
  if (els.saveTemplateBtn) {
    els.saveTemplateBtn.disabled = !templateMode || templateBusy || !connected || !greetingTemplates.parse;
    els.saveTemplateBtn.textContent = greetingTemplates.busy ? '保存中…' : '保存为模板';
  }
  if (els.referenceInput) els.referenceInput.disabled = greetingTemplates.parsing;
  if (els.templateNameInput) els.templateNameInput.disabled = greetingTemplates.busy;
}

/* ------------------------------ 个性化话术模板与只读预览 ------------------------------ */
function renderGreetingPreviewMeta() {
  const active = Boolean(greeting.previewActive);
  if (els.greetingPreviewMeta) els.greetingPreviewMeta.hidden = !active;
  if (els.greetingPreviewBadge) {
    els.greetingPreviewBadge.hidden = !active;
    if (active) {
      els.greetingPreviewBadge.textContent = greeting.previewEdited
        ? '试用预览 · 临时修改（未保存，不写入岗位/投递）'
        : '试用预览 · 未保存（不写入岗位/投递）';
      els.greetingPreviewBadge.dataset.state = greeting.previewEdited ? 'edited' : 'preview';
    }
  }
  if (els.greetingSource) {
    els.greetingSource.hidden = !active;
    const sourceLabel = greeting.previewSourceLabel || formatGreetingSourceLabel({ source: greeting.previewSource });
    const boundLabel = greeting.previewScope && greeting.previewScope.resumeLabel
      ? ` · 绑定简历：${greeting.previewScope.resumeLabel}`
      : '';
    els.greetingSource.textContent = active ? `${sourceLabel}${boundLabel}` : '';
  }
  if (els.greetingWarnings) {
    const list = active && Array.isArray(greeting.previewWarnings)
      ? greeting.previewWarnings.filter(Boolean)
      : [];
    els.greetingWarnings.hidden = !list.length;
    els.greetingWarnings.innerHTML = list.map((w) => `<div>· ${escapeHtml(w)}</div>`).join('');
  }
}

function collectMissingOverrides() {
  const out = {};
  // 上一次预览中已生效、但本次不再显示为缺失的临时补全值需保留
  if (greeting.previewActive) {
    Object.assign(out, normalizeOverrides(greeting.previewOverrides));
  }
  if (els.greetingMissing) {
    els.greetingMissing.querySelectorAll('[data-missing-field]').forEach((input) => {
      const field = input.getAttribute('data-missing-field') || '';
      const value = String(input.value || '').trim();
      if (!field) return;
      if (value) out[field] = value;
      else delete out[field];
    });
  }
  return normalizeOverrides(out);
}

function renderGreetingMissingFields(overrides) {
  if (!els.greetingMissing) return;
  const fields = greeting.previewActive && Array.isArray(greeting.previewMissing)
    ? greeting.previewMissing
    : [];
  if (!fields.length) {
    els.greetingMissing.hidden = true;
    els.greetingMissing.innerHTML = '';
    return;
  }
  const values = overrides && typeof overrides === 'object' ? overrides : collectMissingOverrides();
  els.greetingMissing.hidden = false;
  const rows = fields.map((item, idx) => {
    const inputId = `greeting-missing-${idx}`;
    const value = values[item.field] || '';
    return `<div class="missing-item"><label for="${inputId}">补全 ${escapeHtml(item.label || item.field)}</label>` +
      `<input id="${inputId}" class="input" type="text" data-missing-field="${escapeHtml(item.field)}" value="${escapeHtml(value)}" autocomplete="off"></div>`;
  }).join('');
  els.greetingMissing.innerHTML = '<p class="hint tiny">缺失字段可临时补全（仅本次预览/生成使用，不写入模板）；修改后请重新点击「预览话术」。</p>' + rows;
}

function handleMissingFieldInput() {
  if (!greeting.previewActive) return;
  const changed = stableOverridesKey(collectMissingOverrides()) !== stableOverridesKey(greeting.previewOverrides);
  greeting.previewStale = changed;
  if (changed && els.greetingSyncNote) {
    els.greetingSyncNote.textContent = '缺失字段已修改，请重新点击「预览话术」更新预览后再确认生成（预览不会写入岗位）。';
  }
  updateGreetingButtons();
}

function resetGreetingPreviewFields() {
  greeting.previewActive = false;
  greeting.previewHash = '';
  greeting.previewText = '';
  greeting.previewSource = 'local';
  greeting.previewSourceLabel = '';
  greeting.previewMissing = [];
  greeting.previewWarnings = [];
  greeting.previewEdited = false;
  greeting.previewStale = false;
  greeting.previewOverrides = {};
  greeting.previewScope = null;
  renderGreetingPreviewMeta();
  renderGreetingMissingFields();
}

function isPreviewBoundToCurrent() {
  if (!greeting.previewActive || !greeting.previewScope) return false;
  const templateId = resolveSelectedTemplateId(
    greetingTemplates.list,
    greetingTemplates.defaultTemplateId,
    greetingTemplates.selectedId
  );
  return greeting.previewScope.jobId === currentJobId &&
    greeting.previewScope.resumeKey === currentResumeKey() &&
    greeting.previewScope.templateId === templateId;
}

function renderParseResult() {
  if (!els.templateParseResult) return;
  const parse = greetingTemplates.parse;
  if (!parse) {
    els.templateParseResult.hidden = true;
    els.templateParseResult.innerHTML = '';
    return;
  }
  const segs = Array.isArray(parse.segments) ? parse.segments : [];
  const segHtml = segs.map((seg) => {
    if (seg.kind === 'dynamic') {
      const text = seg.text || `{{${seg.field || ''}}}`;
      return `<span class="parse-seg parse-seg-dynamic" title="${escapeHtml(seg.field || '')}">${escapeHtml(text)}</span>`;
    }
    return `<span class="parse-seg parse-seg-fixed">${escapeHtml(seg.text || '')}</span>`;
  }).join('');
  const notes = [];
  const sampleCount = Array.isArray(parse.sampleValues) ? parse.sampleValues.length : 0;
  if (sampleCount) notes.push(`已识别示例值 ${sampleCount} 个并转为动态占位（不会沿用示例姓名/公司/旧岗位/电话）。`);
  if (Array.isArray(parse.unknownPlaceholders) && parse.unknownPlaceholders.length) {
    notes.push(`未知占位符：${parse.unknownPlaceholders.join('、')}（已按自定义字段处理）。`);
  }
  for (const w of Array.isArray(parse.warnings) ? parse.warnings : []) notes.push(String(w));
  els.templateParseResult.hidden = false;
  els.templateParseResult.innerHTML =
    `<div class="parse-head">识别结果（仅预览，尚未保存模板）· 固定/动态 ${segs.length} 段</div>` +
    `<div class="parse-segments">${segHtml || '<span class="muted">（无内容）</span>'}</div>` +
    (notes.length ? `<ul class="parse-notes">${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>` : '');
}

function renderTemplateUi() {
  const supported = greetingTemplates.mode === 'templates' && Boolean(greetingTemplates.supported && greetingTemplates.list.length);
  const legacy = greetingTemplates.mode === 'legacy';
  if (els.templateBar) els.templateBar.hidden = !supported;
  if (els.templateSelect) {
    if (!supported) {
      els.templateSelect.innerHTML = '';
      delete els.templateSelect.dataset.sig;
    } else {
      const selectedId = resolveSelectedTemplateId(
        greetingTemplates.list,
        greetingTemplates.defaultTemplateId,
        greetingTemplates.selectedId
      );
      greetingTemplates.selectedId = selectedId;
      const options = greetingTemplates.list.map((tpl) => {
        const display = { ...tpl, isDefault: tpl.id === greetingTemplates.defaultTemplateId || tpl.isDefault === true };
        return `<option value="${escapeHtml(tpl.id)}">${escapeHtml(templateLabel(display))}</option>`;
      }).join('');
      const sig = `${selectedId}\u0001${options}`;
      if (els.templateSelect.dataset.sig !== sig) {
        els.templateSelect.innerHTML = options;
        els.templateSelect.dataset.sig = sig;
      }
      els.templateSelect.value = selectedId;
    }
  }
  if (els.greetingInputLabel) {
    els.greetingInputLabel.textContent = supported
      ? '话术文本（预览可临时修改，仅本次生效；确认生成后才写入岗位）'
      : (legacy
        ? '可编辑话术（直接修改后会自动同步回对应岗位）'
        : '话术文本（模板接口不可用时不会写入岗位）');
  }
  if (els.reviseBlock) els.reviseBlock.hidden = !legacy;
  if (els.greetingFallbackNote) {
    if (legacy) {
      els.greetingFallbackNote.hidden = false;
      els.greetingFallbackNote.dataset.mode = 'legacy';
      els.greetingFallbackNote.textContent = '旧版正式生成入口（工作台未提供模板预览接口）：点击将直接写入岗位并标记已发送，请先确认文本。';
    } else if (greetingTemplates.mode === 'error') {
      els.greetingFallbackNote.hidden = false;
      els.greetingFallbackNote.dataset.mode = 'error';
      els.greetingFallbackNote.textContent = `话术模板接口暂不可用${greetingTemplates.probeError ? `（${greetingTemplates.probeError}）` : ''}，请稍后重试；不会回退旧版写入，也不会自动保存。`;
    } else {
      els.greetingFallbackNote.hidden = true;
      delete els.greetingFallbackNote.dataset.mode;
      els.greetingFallbackNote.textContent = '';
    }
  }
  renderParseResult();
  updateGreetingButtons();
}

function resetGreetingTemplatesState() {
  greetingTemplates = {
    loaded: false,
    checkedBase: '',
    loading: false,
    loadingPromise: null,
    mode: 'unknown',
    legacy: false,
    probeError: '',
    supported: false,
    list: [],
    defaultTemplateId: '',
    selectedId: '',
    busy: false,
    parsing: false,
    parse: null
  };
  if (els.referenceInput) els.referenceInput.value = '';
  if (els.templateNameInput) els.templateNameInput.value = '';
  setStatus(els.templateStatus, '', '');
  renderTemplateUi();
}

async function loadGreetingTemplates({ force = false } = {}) {
  if (!connection.connected) return false;
  const base = workbenchBase;
  if (!force && greetingTemplates.loaded && greetingTemplates.checkedBase === base) {
    return greetingTemplates.supported;
  }
  if (greetingTemplates.loading) {
    try {
      await greetingTemplates.loadingPromise;
    } catch {
      // 忽略：等待当前探测结束
    }
    return greetingTemplates.supported;
  }
  greetingTemplates.loading = true;
  const promise = loadGreetingTemplatesOnce();
  greetingTemplates.loadingPromise = promise;
  try {
    return await promise;
  } finally {
    greetingTemplates.loading = false;
    greetingTemplates.loadingPromise = null;
  }
}

async function loadGreetingTemplatesOnce() {
  const base = workbenchBase;
  const previousSelected = greetingTemplates.selectedId;
  const previousMode = greetingTemplates.mode;
  try {
    const res = await callApi(base, '/api/greeting-templates', { timeoutMs: 6000 });
    if (base !== workbenchBase) return false;
    if (!res.ok) {
      if (isUnsupportedTemplateEndpointStatus(res.status)) {
        // 仅明确能力缺失（404/405/501）才展示旧版正式生成入口
        greetingTemplates.loaded = true;
        greetingTemplates.checkedBase = base;
        greetingTemplates.mode = 'legacy';
        greetingTemplates.legacy = true;
        greetingTemplates.supported = false;
        greetingTemplates.probeError = '';
        greetingTemplates.list = [];
        greetingTemplates.defaultTemplateId = '';
        greetingTemplates.selectedId = '';
        greetingTemplates.parse = null;
        if (greeting.previewActive) {
          greeting.requestSeq += 1;
          resetGreetingPreviewFields();
          if (els.greetingInput) els.greetingInput.value = '';
          if (els.greetingResult) els.greetingResult.hidden = true;
          if (els.greetingSyncNote) els.greetingSyncNote.textContent = '';
        }
        renderTemplateUi();
        return false;
      }
      // 5xx / 429 等服务端异常：绝不可回退旧写入，保留原模板或提示重试
      const reason = `HTTP ${res.status}`;
      greetingTemplates.loaded = false;
      greetingTemplates.checkedBase = base;
      greetingTemplates.probeError = reason;
      greetingTemplates.legacy = false;
      if (previousMode === 'templates') {
        greetingTemplates.mode = 'templates';
        setStatus(els.templateStatus, `刷新模板列表失败（${reason}），请稍后重试；已保留当前模板列表。`, 'error');
      } else {
        greetingTemplates.mode = 'error';
        greetingTemplates.supported = false;
        greetingTemplates.list = [];
        greetingTemplates.defaultTemplateId = '';
        greetingTemplates.selectedId = '';
        greetingTemplates.parse = null;
      }
      renderTemplateUi();
      return false;
    }
    const normalized = normalizeTemplatesResponse(res.data);
    if (!normalized.templates.length) {
      // 空或坏响应：不可回退旧写入，提示重试
      greetingTemplates.loaded = false;
      greetingTemplates.checkedBase = base;
      greetingTemplates.probeError = '返回模板列表为空或格式异常';
      greetingTemplates.legacy = false;
      if (previousMode === 'templates') {
        greetingTemplates.mode = 'templates';
        setStatus(els.templateStatus, '刷新模板列表返回空或格式异常，请稍后重试；已保留当前模板列表。', 'error');
      } else {
        greetingTemplates.mode = 'error';
        greetingTemplates.supported = false;
        greetingTemplates.list = [];
        greetingTemplates.defaultTemplateId = '';
        greetingTemplates.selectedId = '';
        greetingTemplates.parse = null;
      }
      renderTemplateUi();
      return false;
    }
    greetingTemplates.loaded = true;
    greetingTemplates.checkedBase = base;
    greetingTemplates.mode = 'templates';
    greetingTemplates.legacy = false;
    greetingTemplates.supported = true;
    greetingTemplates.probeError = '';
    greetingTemplates.list = normalized.templates;
    greetingTemplates.defaultTemplateId = normalized.defaultTemplateId;
    greetingTemplates.selectedId = resolveSelectedTemplateId(
      normalized.templates,
      normalized.defaultTemplateId,
      greetingTemplates.selectedId
    );
    if (previousSelected && greetingTemplates.selectedId !== previousSelected && greeting.previewActive) {
      greeting.requestSeq += 1;
      resetGreetingPreviewFields();
      if (els.greetingInput) els.greetingInput.value = '';
      if (els.greetingResult) els.greetingResult.hidden = true;
      if (els.greetingSyncNote) els.greetingSyncNote.textContent = '';
      setStatus(els.greetingStatus, '原模板已不可用，预览已清空（未写入岗位）；请重新点击「预览话术」。', 'warn');
    }
    renderTemplateUi();
    return true;
  } catch (err) {
    if (base === workbenchBase) {
      const reason = err && err.kind === 'connection'
        ? (err.aborted ? '连接超时' : '网络异常')
        : ((err && err.message) || '响应异常');
      greetingTemplates.loaded = false;
      greetingTemplates.checkedBase = base;
      greetingTemplates.probeError = reason;
      greetingTemplates.legacy = false;
      if (previousMode === 'templates') {
        greetingTemplates.mode = 'templates';
        setStatus(els.templateStatus, `刷新模板列表失败（${reason}），请稍后重试；已保留当前模板列表。`, 'error');
      } else {
        greetingTemplates.mode = 'error';
        greetingTemplates.supported = false;
        greetingTemplates.list = [];
        greetingTemplates.defaultTemplateId = '';
        greetingTemplates.selectedId = '';
        greetingTemplates.parse = null;
      }
      renderTemplateUi();
    }
    return greetingTemplates.supported;
  }
}

function applyTemplateSelection(nextId, { reason = 'select' } = {}) {
  const id = resolveSelectedTemplateId(greetingTemplates.list, greetingTemplates.defaultTemplateId, nextId);
  if (!id) return;
  const changed = greetingTemplates.selectedId !== id;
  greetingTemplates.selectedId = id;
  renderTemplateUi();
  if (!changed && reason === 'select') return;
  greeting.requestSeq += 1;
  if (greeting.loading || greeting.formalBusy) {
    greeting.loading = false;
    greeting.loadingAction = '';
    greeting.formalBusy = false;
  }
  const hadPreview = greeting.previewActive;
  resetGreetingPreviewFields();
  if (hadPreview) {
    if (els.greetingInput) els.greetingInput.value = '';
    if (els.greetingResult) els.greetingResult.hidden = true;
    if (els.greetingSyncNote) els.greetingSyncNote.textContent = '';
    setStatus(els.greetingStatus, '模板已切换，原预览已清空（未写入岗位）；请重新点击「预览话术」。', 'warn');
  } else if (reason === 'select') {
    setStatus(els.greetingStatus, '已切换话术模板；点击「预览话术」查看效果（不会修改已保存话术）。', '');
  }
  updateGreetingSentUi();
  updateGreetingButtons();
}

function handleTemplateSelectChange() {
  if (!els.templateSelect) return;
  applyTemplateSelection(els.templateSelect.value, { reason: 'select' });
}

async function handlePrimaryGreetingAction() {
  if (greetingTemplates.mode === 'unknown') {
    await loadGreetingTemplates();
  }
  if (greetingTemplates.mode === 'templates' && greetingTemplates.supported) return previewGreeting();
  if (greetingTemplates.mode === 'legacy') return generateGreeting();
  const reason = greetingTemplates.probeError || '模板接口暂不可用';
  setStatus(els.greetingStatus, `话术模板接口暂不可用（${reason}），请稍后重试；不会回退旧版写入，也不会自动保存。`, 'error');
  return false;
}

async function previewGreeting() {
  if (greeting.loading || greeting.formalBusy) return;
  if (greetingTemplates.mode !== 'templates' || !greetingTemplates.supported) {
    const reason = greetingTemplates.probeError || '模板接口暂不可用';
    setStatus(els.greetingStatus, `话术模板接口暂不可用（${reason}），请稍后重试；预览不会回退旧版写入或自动保存。`, 'error');
    return;
  }
  if (!els.jobForm || els.jobForm.hidden) {
    setStatus(els.greetingStatus, '请先点击「读取当前岗位」，补全信息并等待同步后再预览话术。', 'error');
    return;
  }
  if (!connection.connected) {
    setStatus(els.greetingStatus, '工作台未连接，暂时无法预览话术。', 'error');
    return;
  }
  const contextCheck = await verifyJobContext({ updateUi: true });
  if (!contextCheck.ok) {
    setStatus(els.greetingStatus, contextCheck.message || '当前页面已变化，请重新读取岗位后再预览。', 'error');
    return;
  }
  const initial = collectJobAndQuality();
  if (!initial.quality.ok) {
    renderQualityUi(initial.quality);
    setStatus(els.greetingStatus, `请先补全岗位信息并等待同步后再预览：${initial.quality.message}`, 'error');
    return;
  }
  if (!currentJobId || initial.key !== syncedSignature || syncPromise) {
    setStatus(els.greetingStatus, '岗位尚未同步到本地工作台；请等待自动同步完成或点击「立即同步」后再预览（预览不会写入岗位）。', 'warn');
    return;
  }
  updateResumeOptions();
  const resume = resolvedResume || resolveResumeChoice(workbenchState, currentJobId, selectedResumeValue);
  const templateId = resolveSelectedTemplateId(greetingTemplates.list, greetingTemplates.defaultTemplateId, greetingTemplates.selectedId);
  if (!templateId) {
    setStatus(els.greetingStatus, '暂无可用的个性化话术模板，请先在模板设置中识别并保存模板。', 'error');
    return;
  }
  const overrides = collectMissingOverrides();
  const jobId = currentJobId;
  const base = workbenchBase;
  const resumeKey = resume.useProfile ? 'profile' : `resume:${resume.resumeId}`;
  const seq = ++greeting.requestSeq;
  greeting.loading = true;
  greeting.loadingAction = 'generate';
  greeting.jobId = jobId;
  greeting.resumeKey = resumeKey;
  greeting.lastError = '';
  greeting.suppressAutoLoad = false;
  greeting.dirty = false;
  cancelGreetingSave();
  updateGreetingButtons();
  setStatus(els.greetingStatus, '正在生成只读试用预览（不写入岗位话术、岗位状态或投递状态）…', '');
  try {
    const body = buildPreviewRequestBody({ templateId, resume, overrides });
    const res = await callApi(base, `/api/jobs/${encodeURIComponent(jobId)}/greeting/preview`, {
      method: 'POST',
      body,
      timeoutMs: GREETING_TIMEOUT_MS
    });
    if (seq !== greeting.requestSeq || jobId !== currentJobId || base !== workbenchBase) return;
    if (!res.ok) throw httpErrorFromResponse(res);
    const afterCheck = await verifyJobContext({ updateUi: true });
    if (!afterCheck.ok) {
      greeting.lastError = afterCheck.message;
      setStatus(els.greetingStatus, `预览结果已返回，但${afterCheck.message}`, 'error');
      return;
    }
    const data = res.data && typeof res.data === 'object' ? res.data : {};
    const text = typeof data.text === 'string' ? data.text : '';
    if (!text.trim()) {
      const err = new Error('预览结果为空');
      err.kind = 'invalid';
      throw err;
    }
    greeting.previewActive = true;
    greeting.previewHash = typeof data.previewHash === 'string' ? data.previewHash : '';
    greeting.previewText = text;
    greeting.previewSource = data.source === 'live' ? 'live' : 'local';
    greeting.previewSourceLabel = formatGreetingSourceLabel(data);
    greeting.previewMissing = normalizeMissingFields(data.missingFields);
    greeting.previewWarnings = Array.isArray(data.warnings) ? data.warnings.filter(Boolean).map(String) : [];
    greeting.previewOverrides = normalizeOverrides(overrides);
    greeting.previewEdited = false;
    greeting.previewStale = false;
    const resumeLabel = resume.useProfile ? '个人经历库' : (resume.resumeName || '未命名简历');
    greeting.previewScope = { jobId, resumeKey, templateId, resumeLabel };
    greeting.tips = Array.isArray(data.tips) ? data.tips.filter(Boolean).map(String) : [];
    greeting.jobId = jobId;
    greeting.resumeKey = resumeKey;
    greeting.dirty = false;
    greeting.lastError = '';
    if (els.greetingInput) els.greetingInput.value = text;
    renderGreetingTips(greeting.tips);
    renderGreetingPreviewMeta();
    renderGreetingMissingFields(overrides);
    if (els.greetingResult) els.greetingResult.hidden = false;
    if (els.greetingSyncNote) {
      els.greetingSyncNote.textContent = `预览未保存（不写入岗位/投递） · ${greeting.previewSourceLabel} · 绑定简历：${resumeLabel} · ${describeGreetingMerge(resume, workbenchState.profile)}`;
    }
    setStatus(els.greetingStatus, '已生成试用预览，未保存、不写入岗位；可临时修改或填写缺失字段，确认无误后点击「确认生成」。', 'ok');
    if (data.source === 'live' && data.offline !== true) {
      connection.verified = {
        ok: true,
        action: 'preview',
        mode: connection.mode,
        model: data.model || connection.model,
        at: new Date().toISOString()
      };
    }
    updateApiInfoSafe();
    updateGreetingButtons();
  } catch (err) {
    if (seq !== greeting.requestSeq || jobId !== currentJobId || base !== workbenchBase) return;
    const info = classifyActionError(err, base, '预览话术');
    greeting.lastError = info.message;
    setStatus(els.greetingStatus, info.message, 'error');
    if (err && err.kind === 'http') {
      connection.verified = { ok: false, action: 'preview', mode: connection.mode, code: info.code || '', message: info.message };
      updateApiInfoSafe();
    }
    if (err && err.kind === 'connection') loadWorkbench({ reason: 'manual' });
  } finally {
    if (seq === greeting.requestSeq) {
      greeting.loading = false;
      greeting.loadingAction = '';
      updateGreetingSentUi();
      updateGreetingButtons();
    }
  }
}

async function formalGreeting() {
  if (greeting.loading || greeting.formalBusy) return;
  if (!els.jobForm || els.jobForm.hidden) {
    setStatus(els.greetingStatus, '请先点击「读取当前岗位」，补全信息并等待同步后再正式生成。', 'error');
    return;
  }
  if (!connection.connected) {
    setStatus(els.greetingStatus, '工作台未连接，暂时无法正式生成。', 'error');
    return;
  }
  const contextCheck = await verifyJobContext({ updateUi: true });
  if (!contextCheck.ok) {
    setStatus(els.greetingStatus, contextCheck.message || '当前页面已变化，请重新读取岗位后再正式生成。', 'error');
    return;
  }
  const initial = collectJobAndQuality();
  if (!initial.quality.ok) {
    renderQualityUi(initial.quality);
    setStatus(els.greetingStatus, `请先补全岗位信息并等待同步后再正式生成：${initial.quality.message}`, 'error');
    return;
  }
  if (!currentJobId || initial.key !== syncedSignature || syncPromise) {
    setStatus(els.greetingStatus, '岗位尚未同步到本地工作台，无法正式生成；请等待自动同步完成或点击「立即同步」。', 'warn');
    return;
  }
  if (!greeting.previewActive) {
    setStatus(els.greetingStatus, '请先点击「预览话术」确认预览内容，再点击「确认生成」。', 'warn');
    return;
  }
  if (greeting.previewStale) {
    setStatus(els.greetingStatus, '缺失字段已修改，请先重新点击「预览话术」更新预览后再确认生成。', 'warn');
    return;
  }
  const text = greetingTextValue();
  if (!text.trim()) {
    setStatus(els.greetingStatus, '预览文本为空，无法确认生成；请先重新预览。', 'warn');
    return;
  }
  const overrides = collectMissingOverrides();
  if (stableOverridesKey(overrides) !== stableOverridesKey(greeting.previewOverrides)) {
    greeting.previewStale = true;
    updateGreetingButtons();
    setStatus(els.greetingStatus, '缺失字段已修改，请先重新点击「预览话术」更新预览后再确认生成。', 'warn');
    return;
  }
  if (!greeting.previewHash) {
    setStatus(els.greetingStatus, '预览缺少服务端确认指纹，请重新点击「预览话术」后再确认生成。', 'warn');
    return;
  }
  updateResumeOptions();
  const resume = resolvedResume || resolveResumeChoice(workbenchState, currentJobId, selectedResumeValue);
  const templateId = resolveSelectedTemplateId(greetingTemplates.list, greetingTemplates.defaultTemplateId, greetingTemplates.selectedId);
  const jobId = currentJobId;
  const base = workbenchBase;
  const resumeKey = resume.useProfile ? 'profile' : `resume:${resume.resumeId}`;
  if (!greeting.previewScope ||
    greeting.previewScope.jobId !== jobId ||
    greeting.previewScope.resumeKey !== resumeKey ||
    greeting.previewScope.templateId !== templateId) {
    greeting.requestSeq += 1;
    resetGreetingPreviewFields();
    if (els.greetingInput) els.greetingInput.value = '';
    if (els.greetingResult) els.greetingResult.hidden = true;
    if (els.greetingSyncNote) els.greetingSyncNote.textContent = '';
    setStatus(els.greetingStatus, '当前预览绑定的岗位、简历或模板已变化，旧预览不可确认（未写入岗位）；请重新点击「预览话术」。', 'warn');
    updateGreetingButtons();
    return;
  }
  const seq = ++greeting.requestSeq;
  greeting.formalBusy = true;
  greeting.loadingAction = 'formal';
  greeting.lastError = '';
  cancelGreetingSave();
  updateGreetingButtons();
  setStatus(els.greetingStatus, '正在正式生成并写入岗位（仅标记已发送，不代发、不改投递阶段）…', '');
  try {
    const body = buildFormalRequestBody({
      templateId,
      resume,
      overrides,
      previewHash: greeting.previewHash,
      manualText: text,
      previewText: greeting.previewText,
      previewSource: greeting.previewSource,
      previewOverrides: greeting.previewOverrides
    });
    const res = await callApi(base, `/api/jobs/${encodeURIComponent(jobId)}/greeting/formal`, {
      method: 'POST',
      body,
      timeoutMs: GREETING_TIMEOUT_MS
    });
    if (seq !== greeting.requestSeq || jobId !== currentJobId || base !== workbenchBase) return;
    if (!res.ok) throw httpErrorFromResponse(res);
    const afterCheck = await verifyJobContext({ updateUi: true });
    if (!afterCheck.ok) {
      greeting.lastError = afterCheck.message;
      setStatus(els.greetingStatus, `正式生成结果已返回，但${afterCheck.message}`, 'error');
      return;
    }
    const data = res.data && typeof res.data === 'object' ? res.data : {};
    const g = data.greeting && typeof data.greeting === 'object'
      ? data.greeting
      : (data.job && data.job.greeting && typeof data.job.greeting === 'object' ? data.job.greeting : null);
    const finalText = g && typeof g.text === 'string' ? g.text : text;
    if (!finalText.trim()) {
      const err = new Error('正式生成结果为空');
      err.kind = 'invalid';
      throw err;
    }
    greeting.tips = Array.isArray(g && g.tips) ? g.tips.filter(Boolean).map(String) : greeting.tips;
    greeting.dirty = false;
    greeting.jobId = jobId;
    greeting.resumeKey = resumeKey;
    greeting.lastError = '';
    greeting.previewActive = false;
    greeting.previewHash = typeof data.previewHash === 'string' ? data.previewHash : '';
    greeting.previewEdited = false;
    greeting.previewStale = false;
    greeting.previewOverrides = {};
    greeting.previewScope = null;
    greeting.previewMissing = [];
    greeting.previewWarnings = [];
    if (els.greetingInput) els.greetingInput.value = finalText;
    renderGreetingTips(greeting.tips);
    renderGreetingPreviewMeta();
    renderGreetingMissingFields();
    if (els.greetingResult) els.greetingResult.hidden = false;
    const sourceLabel = formatGreetingSourceLabel(data);
    const returnedJob = data.job && data.job.id ? data.job : null;
    const undoRaw = data.undo !== undefined ? data.undo : (g && g.undo);
    const undoInfo = undoRaw && typeof undoRaw === 'object' && typeof undoRaw.undoId === 'string' && undoRaw.undoId
      ? { undoId: undoRaw.undoId, previousStatus: undoRaw.previousStatus || null }
      : null;
    greeting.undo = undoInfo;
    greeting.justFormalMarked = data.markedSent !== false;
    greeting.undoDismissed = false;
    const mergedGreeting = g
      ? { ...g, undo: (g.undo && typeof g.undo === 'object' && g.undo.undoId) ? g.undo : undoInfo }
      : { text: finalText, tips: greeting.tips, updatedAt: new Date().toISOString(), undo: undoInfo };
    const mergedJob = returnedJob
      ? {
        ...returnedJob,
        status: returnedJob.status || (data.markedSent === false ? currentJobStatus() : 'greeted'),
        greeting: returnedJob.greeting && typeof returnedJob.greeting === 'object'
          ? { ...returnedJob.greeting, undo: (returnedJob.greeting.undo && returnedJob.greeting.undo.undoId) ? returnedJob.greeting.undo : undoInfo }
          : mergedGreeting
      }
      : {
        ...(currentJobData && currentJobData.id === jobId ? currentJobData : { id: jobId }),
        status: data.markedSent === false ? currentJobStatus() : 'greeted',
        greeting: mergedGreeting
      };
    currentJobData = mergedJob;
    updateJobInState(jobId, mergedJob);
    if (els.greetingSyncNote) {
      const boundLabel = resume.useProfile ? '个人经历库' : (resume.resumeName || '未命名简历');
      els.greetingSyncNote.textContent = `已正式生成并写入岗位 · ${sourceLabel} · 绑定简历：${boundLabel} · ${describeGreetingMerge(resume, workbenchState.profile)}`;
    }
    updateGreetingSentUi();
    if (data.source === 'live' && data.offline !== true) {
      connection.verified = {
        ok: true,
        action: 'formal',
        mode: connection.mode,
        model: data.model || connection.model,
        at: new Date().toISOString()
      };
    }
    setStatus(els.greetingStatus, undoInfo
      ? '已生成并写入岗位，已标记已发送（仅标记，请手动复制发送；可撤销）。'
      : '已生成并写入岗位，已标记已发送（仅标记，请手动复制发送；当前标记不可撤销）。', 'ok');
    updateApiInfoSafe();
    updateGreetingButtons();
  } catch (err) {
    if (seq !== greeting.requestSeq || jobId !== currentJobId || base !== workbenchBase) return;
    const info = classifyActionError(err, base, '正式生成');
    greeting.lastError = info.message;
    const code = err && err.code ? String(err.code) : '';
    if (err && err.kind === 'http' && (code === 'PREVIEW_STALE' || code === 'JOB_CHANGED' || err.status === 409)) {
      greeting.previewStale = true;
      if (code === 'JOB_CHANGED') {
        setStatus(els.greetingStatus, '岗位已变化，未写入岗位；请重新读取岗位并重新预览后再确认生成。', 'error');
      } else {
        setStatus(els.greetingStatus, '预览已过期（岗位或模板数据已变化），未写入岗位；请重新点击「预览话术」后再确认生成。', 'error');
      }
    } else {
      setStatus(els.greetingStatus, info.message, 'error');
      if (err && err.kind === 'connection') loadWorkbench({ reason: 'manual' });
    }
    if (err && err.kind === 'http') {
      connection.verified = {
        ok: false,
        action: 'formal',
        mode: connection.mode,
        code: code || info.code || '',
        message: info.message
      };
      updateApiInfoSafe();
    }
  } finally {
    if (seq === greeting.requestSeq) {
      greeting.formalBusy = false;
      greeting.loadingAction = '';
      updateGreetingSentUi();
      updateGreetingButtons();
    }
  }
}

async function parseReferenceTemplate() {
  if (greetingTemplates.parsing || greetingTemplates.busy) return;
  if (!connection.connected) {
    setStatus(els.templateStatus, '工作台未连接，无法识别参考话术。', 'error');
    return;
  }
  const rawText = els.referenceInput ? String(els.referenceInput.value || '') : '';
  if (!rawText.trim()) {
    setStatus(els.templateStatus, '请先粘贴参考话术文本，再点击「识别固定/动态部分」。', 'warn');
    return;
  }
  const base = workbenchBase;
  greetingTemplates.parsing = true;
  greetingTemplates.parse = null;
  renderParseResult();
  updateGreetingButtons();
  setStatus(els.templateStatus, '正在识别参考话术的固定/动态部分（仅预览，不保存模板）…', '');
  try {
    const res = await callApi(base, '/api/greeting-templates/parse', {
      method: 'POST',
      body: { rawText },
      timeoutMs: 8000
    });
    if (base !== workbenchBase) return;
    if (!res.ok) throw httpErrorFromResponse(res);
    const parsed = normalizeParseResult(res.data);
    greetingTemplates.parse = { ...parsed, rawText };
    renderParseResult();
    setStatus(
      els.templateStatus,
      `已识别 ${parsed.segments.length} 段（固定/动态），示例值已转为动态占位；预览确认前未保存任何模板。`,
      parsed.warnings.length ? 'warn' : 'ok'
    );
    updateGreetingButtons();
  } catch (err) {
    if (base !== workbenchBase) return;
    const info = classifyActionError(err, base, '识别模板');
    setStatus(els.templateStatus, info.message, 'error');
    if (err && err.kind === 'connection') loadWorkbench({ reason: 'manual' });
  } finally {
    greetingTemplates.parsing = false;
    updateGreetingButtons();
  }
}

async function saveParsedTemplate() {
  if (greetingTemplates.busy || greetingTemplates.parsing) return;
  if (!connection.connected) {
    setStatus(els.templateStatus, '工作台未连接，无法保存模板。', 'error');
    return;
  }
  const parse = greetingTemplates.parse;
  if (!parse) {
    setStatus(els.templateStatus, '请先点击「识别固定/动态部分」预览识别结果。', 'warn');
    return;
  }
  const name = (els.templateNameInput && els.templateNameInput.value.trim()) || '自定义话术模板';
  const base = workbenchBase;
  greetingTemplates.busy = true;
  updateGreetingButtons();
  setStatus(els.templateStatus, `正在保存模板「${name}」（未设为默认，不影响当前岗位话术）…`, '');
  try {
    const body = buildSaveTemplateRequestBody({
      name,
      rawText: parse.rawText,
      segments: parse.rawSegments,
      sampleValues: parse.sampleValues,
      isDefault: false
    });
    const res = await callApi(base, '/api/greeting-templates', {
      method: 'POST',
      body,
      timeoutMs: 8000
    });
    if (base !== workbenchBase) return;
    if (!res.ok) throw httpErrorFromResponse(res);
    const saved = res.data && res.data.template && typeof res.data.template === 'object' ? res.data.template : null;
    const savedId = saved && typeof saved.id === 'string' ? saved.id : '';
    await loadGreetingTemplates({ force: true });
    if (savedId && greetingTemplates.list.some((tpl) => tpl.id === savedId)) {
      applyTemplateSelection(savedId, { reason: 'saved' });
    }
    setStatus(els.templateStatus, `已保存模板「${saved && saved.name ? saved.name : name}」（未改变默认模板）。`, 'ok');
    updateGreetingButtons();
  } catch (err) {
    if (base !== workbenchBase) return;
    const info = classifyActionError(err, base, '保存模板');
    setStatus(els.templateStatus, info.message, 'error');
    if (err && err.kind === 'connection') loadWorkbench({ reason: 'manual' });
  } finally {
    greetingTemplates.busy = false;
    updateGreetingButtons();
  }
}

async function saveDefaultGreetingTemplate() {
  if (greetingTemplates.busy || greetingTemplates.parsing) return;
  if (!connection.connected) {
    setStatus(els.templateStatus, '工作台未连接，无法保存默认模板。', 'error');
    return;
  }
  const templateId = resolveSelectedTemplateId(greetingTemplates.list, greetingTemplates.defaultTemplateId, greetingTemplates.selectedId);
  if (!templateId) {
    setStatus(els.templateStatus, '请先选择要设为默认的话术模板。', 'warn');
    return;
  }
  const base = workbenchBase;
  greetingTemplates.busy = true;
  updateGreetingButtons();
  setStatus(els.templateStatus, '正在保存默认模板（只影响默认模板，不修改当前岗位已保存话术）…', '');
  try {
    const res = await callApi(base, '/api/greeting-templates/default', {
      method: 'PUT',
      body: { templateId },
      timeoutMs: 8000
    });
    if (base !== workbenchBase) return;
    if (!res.ok) throw httpErrorFromResponse(res);
    const data = res.data && typeof res.data === 'object' ? res.data : {};
    await loadGreetingTemplates({ force: true });
    const defaultId = typeof data.defaultTemplateId === 'string' && data.defaultTemplateId
      ? data.defaultTemplateId
      : greetingTemplates.defaultTemplateId;
    greetingTemplates.defaultTemplateId = defaultId;
    greetingTemplates.list = greetingTemplates.list.map((tpl) => ({ ...tpl, isDefault: tpl.id === defaultId }));
    greetingTemplates.selectedId = resolveSelectedTemplateId(greetingTemplates.list, defaultId, templateId);
    renderTemplateUi();
    const tpl = greetingTemplates.list.find((item) => item.id === defaultId);
    setStatus(
      els.templateStatus,
      `已保存为默认模板：「${tpl && tpl.name ? tpl.name : defaultId}」（刷新后仍生效；未修改当前岗位已保存话术）。`,
      'ok'
    );
    updateGreetingButtons();
  } catch (err) {
    if (base !== workbenchBase) return;
    const info = classifyActionError(err, base, '保存默认模板');
    setStatus(els.templateStatus, info.message, 'error');
    if (err && err.kind === 'connection') loadWorkbench({ reason: 'manual' });
  } finally {
    greetingTemplates.busy = false;
    updateGreetingButtons();
  }
}

async function restoreDefaultGreetingTemplate() {
  if (greetingTemplates.busy || greetingTemplates.parsing) return;
  if (!connection.connected) {
    setStatus(els.templateStatus, '工作台未连接，无法恢复默认模板。', 'error');
    return;
  }
  const base = workbenchBase;
  greetingTemplates.busy = true;
  updateGreetingButtons();
  setStatus(els.templateStatus, '正在恢复内置默认模板（保留自定义模板；不修改当前岗位已保存话术）…', '');
  try {
    const res = await callApi(base, '/api/greeting-templates/restore-default', {
      method: 'POST',
      body: {},
      timeoutMs: 8000
    });
    if (base !== workbenchBase) return;
    if (!res.ok) throw httpErrorFromResponse(res);
    const data = res.data && typeof res.data === 'object' ? res.data : {};
    await loadGreetingTemplates({ force: true });
    const defaultId = typeof data.defaultTemplateId === 'string' && data.defaultTemplateId
      ? data.defaultTemplateId
      : BUILTIN_TEMPLATE_ID;
    greetingTemplates.defaultTemplateId = defaultId;
    greetingTemplates.list = greetingTemplates.list.map((tpl) => ({ ...tpl, isDefault: tpl.id === defaultId }));
    applyTemplateSelection(defaultId, { reason: 'restore' });
    const tpl = greetingTemplates.list.find((item) => item.id === defaultId);
    setStatus(
      els.templateStatus,
      `已恢复默认模板：「${tpl && tpl.name ? tpl.name : defaultId}」（自定义模板保留；当前岗位已保存话术不变）。`,
      'ok'
    );
    updateGreetingButtons();
  } catch (err) {
    if (base !== workbenchBase) return;
    const info = classifyActionError(err, base, '恢复默认模板');
    setStatus(els.templateStatus, info.message, 'error');
    if (err && err.kind === 'connection') loadWorkbench({ reason: 'manual' });
  } finally {
    greetingTemplates.busy = false;
    updateGreetingButtons();
  }
}

async function saveCurrentTextAsTemplate() {
  if (greetingTemplates.busy || greetingTemplates.parsing || greeting.loading || greeting.formalBusy) return;
  if (!connection.connected) {
    setStatus(els.templateStatus, '工作台未连接，无法另存模板。', 'error');
    return;
  }
  const text = greetingTextValue();
  if (!text.trim()) {
    setStatus(els.templateStatus, '还没有可另存的话术文本，请先预览或编辑。', 'warn');
    return;
  }
  const contextCheck = await verifyJobContext({ updateUi: true });
  if (!contextCheck.ok) {
    setStatus(els.greetingStatus, contextCheck.message || '当前页面已变化，请重新读取岗位后再另存模板。', 'error');
    return;
  }
  const jobId = currentJobId;
  const base = workbenchBase;
  const resume = resolvedResume || resolveResumeChoice(workbenchState, currentJobId, selectedResumeValue);
  const name = (els.templateNameInput && els.templateNameInput.value.trim()) || '手改话术模板';
  greetingTemplates.busy = true;
  updateGreetingButtons();
  setStatus(els.templateStatus, '正在将当前手改文本另存为模板（不改变默认模板，不写入岗位）…', '');
  try {
    const body = buildFromTextRequestBody({ name, text, jobId, resume });
    const res = await callApi(base, '/api/greeting-templates/from-text', {
      method: 'POST',
      body,
      timeoutMs: 8000
    });
    if (base !== workbenchBase) return;
    if (!res.ok) throw httpErrorFromResponse(res);
    const saved = res.data && res.data.template && typeof res.data.template === 'object' ? res.data.template : null;
    await loadGreetingTemplates({ force: true });
    setStatus(
      els.templateStatus,
      `已将当前文本另存为模板「${saved && saved.name ? saved.name : name}」（未改变默认模板；当前岗位已保存话术不变）。`,
      'ok'
    );
    setStatus(els.greetingStatus, '已将当前手改文本另存为模板；预览仍未写入岗位，确认无误后请点击「确认生成」。', 'ok');
    updateGreetingButtons();
  } catch (err) {
    if (base !== workbenchBase) return;
    const info = classifyActionError(err, base, '另存模板');
    setStatus(els.templateStatus, info.message, 'error');
    if (err && err.kind === 'connection') loadWorkbench({ reason: 'manual' });
  } finally {
    greetingTemplates.busy = false;
    updateGreetingButtons();
  }
}

function cancelGreetingSave() {
  if (greetingSaveTimer) {
    clearTimeout(greetingSaveTimer);
    greetingSaveTimer = null;
  }
}

function scheduleGreetingSave(delay = GREETING_SAVE_DEBOUNCE_MS) {
  if (greetingSaveTimer) clearTimeout(greetingSaveTimer);
  greetingSaveTimer = setTimeout(() => {
    greetingSaveTimer = null;
    saveGreetingEdit();
  }, delay);
}

async function saveGreetingEdit() {
  if (greeting.previewActive) return false;
  if (greeting.loading) {
    scheduleGreetingSave(300);
    return false;
  }
  if (!currentJobId || greeting.jobId !== currentJobId) return false;
  const text = greetingTextValue().trim();
  if (!text) return false;
  if (!greeting.dirty) {
    return true;
  }
  if (!connection.connected) {
    if (els.greetingSyncNote) els.greetingSyncNote.textContent = '等待连接工作台后同步编辑…';
    return false;
  }
  const contextCheck = await verifyJobContext({ updateUi: true });
  if (!contextCheck.ok) {
    greeting.dirty = true;
    if (els.greetingSyncNote) els.greetingSyncNote.textContent = '当前页面已变化，未同步编辑；请重新读取岗位后再修改。';
    setStatus(els.greetingStatus, contextCheck.message || '当前页面已变化，请重新读取岗位。', 'error');
    return false;
  }
  const base = workbenchBase;
  const jobId = currentJobId;
  const seq = ++greetingSaveSeq;
  if (els.greetingSyncNote) els.greetingSyncNote.textContent = '正在同步编辑到对应岗位…';
  try {
    const res = await callApi(base, `/api/jobs/${encodeURIComponent(jobId)}/greeting`, {
      method: 'PUT',
      body: { text, tips: greeting.tips },
      timeoutMs: 8000
    });
    if (seq !== greetingSaveSeq || jobId !== currentJobId || base !== workbenchBase) return false;
    if (!res.ok) throw httpErrorFromResponse(res);
    const afterCheck = await verifyJobContext({ updateUi: true });
    if (!afterCheck.ok) {
      greeting.dirty = true;
      if (els.greetingSyncNote) els.greetingSyncNote.textContent = `同步结果已返回，但${afterCheck.message}`;
      return false;
    }
    const g = res.data && res.data.greeting ? res.data.greeting : null;
    if (!g || typeof g.text !== 'string') {
      const err = new Error('invalid');
      err.kind = 'invalid';
      throw err;
    }
    greeting.tips = Array.isArray(g.tips) ? g.tips : greeting.tips;
    if (res.data && res.data.job && res.data.job.id === jobId) currentJobData = res.data.job;
    else if (currentJobData) currentJobData = { ...currentJobData, greeting: g };
    updateJobInState(jobId, res.data && res.data.job ? res.data.job : null, g);
    updateGreetingSentUi();
    if (greetingTextValue().trim() === text) {
      greeting.dirty = false;
      if (els.greetingSyncNote) els.greetingSyncNote.textContent = '已同步回对应岗位';
    } else {
      greeting.dirty = true;
      scheduleGreetingSave(250);
      if (els.greetingSyncNote) els.greetingSyncNote.textContent = '编辑中…';
    }
    updateGreetingButtons();
    return true;
  } catch (err) {
    if (seq !== greetingSaveSeq || jobId !== currentJobId || base !== workbenchBase) return false;
    greeting.dirty = true;
    if (els.greetingSyncNote) {
      els.greetingSyncNote.textContent = err && err.kind === 'connection'
        ? '同步编辑失败：工作台未连接，恢复连接后会继续尝试'
        : `同步编辑失败：${(err && err.message) || '未知错误'}`;
    }
    if (err && err.kind === 'connection') loadWorkbench({ reason: 'manual' });
    return false;
  }
}

function handleGreetingInput() {
  if (greetingTemplates.supported && greeting.previewActive) {
    greeting.previewEdited = greetingTextValue() !== greeting.previewText;
    renderGreetingPreviewMeta();
    if (els.greetingSyncNote) {
      els.greetingSyncNote.textContent = greeting.previewEdited
        ? '临时修改仅本次预览生效，不会写入岗位；点击「确认生成」后才保存，也可「手改另存为模板」。'
        : '预览未保存（不写入岗位/投递）；确认无误后点击「确认生成」。';
    }
    updateGreetingButtons();
    return;
  }
  greeting.dirty = true;
  if (els.greetingSyncNote) els.greetingSyncNote.textContent = '编辑中…（稍后自动同步回对应岗位）';
  updateGreetingButtons();
  if (currentJobId && greeting.jobId === currentJobId) scheduleGreetingSave();
}

async function copyCurrentGreeting() {
  const rawText = greetingTextValue();
  const text = rawText.trim() ? rawText : '';
  if (!text.trim()) {
    setStatus(els.greetingStatus, '还没有可复制的话术，请先生成。', 'warn');
    return;
  }
  let copied = false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (!copied) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      copied = typeof document.execCommand === 'function' && document.execCommand('copy');
      document.body.removeChild(ta);
    } catch {
      copied = false;
    }
  }
  if (!greeting.previewActive && greeting.dirty) saveGreetingEdit();
  if (copied) {
    if (els.greetingSyncNote) els.greetingSyncNote.textContent = '已复制当前编辑框文本（含手动修改）';
    setStatus(els.greetingStatus, '已复制当前编辑框中的文本；请到招聘平台手动发送。', 'ok');
  } else {
    setStatus(els.greetingStatus, '自动复制失败，请手动选中话术文本复制。', 'warn');
  }
  updateGreetingButtons();
}

async function generateGreeting() {
  if (greeting.loading) return;
  if (!els.jobForm || els.jobForm.hidden) {
    setStatus(els.greetingStatus, '请先点击「读取当前岗位」，补全信息并等待自动同步后再生成话术。', 'error');
    return;
  }
  const contextCheck = await verifyJobContext({ updateUi: true });
  if (!contextCheck.ok) {
    setStatus(els.greetingStatus, contextCheck.message || '当前页面已变化，请重新读取岗位后再生成。', 'error');
    return;
  }
  const initial = collectJobAndQuality();
  if (!initial.quality.ok) {
    renderQualityUi(initial.quality);
    setStatus(els.greetingStatus, `请先补全岗位信息并等待自动同步后再生成：${initial.quality.message}`, 'error');
    return;
  }
  // 生成前复用自动同步的本地解析/写入路径刷新当前岗位字段：不调用模型、不重复建岗位
  const synced = await ensureSyncedForAction({ force: true });
  if (!synced || !currentJobId) {
    if (els.greetingStatus.dataset.state !== 'error') {
      setStatus(els.greetingStatus, '岗位尚未同步到本地工作台，请确认工作台连接正常并补全信息后重试。', 'error');
    }
    return;
  }
  updateResumeOptions();
  const resume = resolvedResume || resolveResumeChoice(workbenchState, currentJobId, selectedResumeValue);
  const jobId = currentJobId;
  const base = workbenchBase;
  const resumeKey = resume.useProfile ? 'profile' : `resume:${resume.resumeId}`;
  const seq = ++greeting.requestSeq;
  greeting.loading = true;
  greeting.loadingAction = 'generate';
  greeting.jobId = jobId;
  greeting.resumeKey = resumeKey;
  greeting.lastError = '';
  greeting.suppressAutoLoad = false;
  greeting.dirty = false;
  cancelGreetingSave();
  updateGreetingButtons();
  setStatus(els.greetingStatus, `正在由本地工作台基于${resume.resumeName ? `简历「${resume.resumeName}」` : '个人经历库'}生成话术（一次请求）…`, '');
  try {
    const body = resume.useProfile ? { useProfile: true } : { resumeId: resume.resumeId };
    const res = await callApi(base, `/api/jobs/${encodeURIComponent(jobId)}/greeting`, {
      method: 'POST',
      body,
      timeoutMs: GREETING_TIMEOUT_MS
    });
    if (seq !== greeting.requestSeq || jobId !== currentJobId || base !== workbenchBase) return;
    if (!res.ok) throw httpErrorFromResponse(res);
    const afterCheck = await verifyJobContext({ updateUi: true });
    if (!afterCheck.ok) {
      greeting.lastError = afterCheck.message;
      setStatus(els.greetingStatus, `生成结果已返回，但${afterCheck.message}`, 'error');
      return;
    }
    const data = res.data && typeof res.data === 'object' ? res.data : {};
    const g = data.greeting && typeof data.greeting === 'object' ? data.greeting : (data.job && data.job.greeting ? data.job.greeting : null);
    const text = g && typeof g.text === 'string' ? g.text.trim() : '';
    if (!text) {
      const err = new Error('invalid');
      err.kind = 'invalid';
      throw err;
    }
    greeting.tips = Array.isArray(g.tips) ? g.tips : [];
    greeting.dirty = false;
    greeting.jobId = jobId;
    greeting.resumeKey = resumeKey;
    greeting.lastError = '';
    if (els.greetingInput) els.greetingInput.value = text;
    renderGreetingTips(greeting.tips);
    if (els.greetingResult) els.greetingResult.hidden = false;
    if (els.greetingSyncNote) els.greetingSyncNote.textContent = `已同步回对应岗位 · ${describeGreetingMerge(resume, workbenchState.profile)}`;
    const returnedJob = data.job && data.job.id ? data.job : null;
    if (returnedJob) currentJobData = returnedJob;
    else if (currentJobData) currentJobData = { ...currentJobData, greeting: g, status: 'greeted' };
    updateJobInState(jobId, data.job && data.job.id ? data.job : null, g);
    updateGreetingSentUi();
    connection.verified = { ok: true, action: 'generate', mode: connection.mode, model: connection.model, at: new Date().toISOString() };
    setStatus(els.greetingStatus, '已生成并同步；仅标记，请手动复制发送，可撤销。', 'ok');
    updateApiInfoSafe();
  } catch (err) {
    if (seq !== greeting.requestSeq || jobId !== currentJobId || base !== workbenchBase) return;
    const info = classifyActionError(err, base, '生成话术');
    greeting.lastError = info.message;
    setStatus(els.greetingStatus, info.message, 'error');
    connection.verified = { ok: false, action: 'generate', mode: connection.mode, code: info.code || '', message: info.message };
    updateApiInfoSafe();
    if (err && err.kind === 'connection') loadWorkbench({ reason: 'manual' });
  } finally {
    if (seq === greeting.requestSeq) {
      greeting.loading = false;
      greeting.loadingAction = '';
      updateGreetingSentUi();
      updateGreetingButtons();
    }
  }
}

async function undoGreetingStatus() {
  if (greetingUndoBusy || !currentJobId) return;
  if (!connection.connected) {
    setStatus(els.greetingStatus, '工作台未连接，暂时无法撤销「已发送打招呼语」标记。', 'error');
    return;
  }
  const contextCheck = await verifyJobContext({ updateUi: true });
  if (!contextCheck.ok) {
    setStatus(els.greetingStatus, contextCheck.message || '当前页面已变化，请重新读取岗位后再撤销标记。', 'error');
    return;
  }
  const jobId = currentJobId;
  const base = workbenchBase;
  const templateMode = greetingTemplates.mode === 'templates' && Boolean(greetingTemplates.supported);
  const legacyMode = greetingTemplates.mode === 'legacy';
  if (!templateMode && !legacyMode) {
    setStatus(els.greetingStatus, '话术模板接口暂不可用，暂时无法撤销标记；请稍后重试，不会回退旧版写入。', 'error');
    return;
  }
  if (templateMode) {
    const undoInfo = currentGreetingUndoInfo();
    if (!undoInfo || !undoInfo.undoId) {
      setStatus(els.greetingStatus, '当前标记没有可用的撤销凭据（可能已撤销或已过期），无法撤销；请刷新岗位后重试。', 'error');
      updateGreetingSentUi();
      return;
    }
    greetingUndoBusy = true;
    updateGreetingSentUi();
    try {
      const res = await callApi(base, `/api/jobs/${encodeURIComponent(jobId)}/greeting/undo`, {
        method: 'POST',
        body: { undoId: undoInfo.undoId },
        timeoutMs: 8000
      });
      if (jobId !== currentJobId || base !== workbenchBase) return;
      if (!res.ok) throw httpErrorFromResponse(res);
      const afterCheck = await verifyJobContext({ updateUi: true });
      if (!afterCheck.ok) {
        setStatus(els.greetingStatus, `撤销请求已返回，但${afterCheck.message}`, 'error');
        return;
      }
      const data = res.data && typeof res.data === 'object' ? res.data : {};
      const baseJob = currentJobRecord() || currentJobData || { id: jobId };
      const returnedJob = data.job && data.job.id ? data.job : null;
      const previousStatus = (returnedJob && returnedJob.status) ||
        data.previousStatus || data.status || undoInfo.previousStatus || baseJob.status || 'new';
      const currentGreeting = returnedJob && returnedJob.greeting && typeof returnedJob.greeting === 'object'
        ? returnedJob.greeting
        : (data.greeting && typeof data.greeting === 'object'
          ? data.greeting
          : (baseJob.greeting && typeof baseJob.greeting === 'object' ? baseJob.greeting : null));
      const clearedGreeting = currentGreeting ? { ...currentGreeting, undo: null } : null;
      const updatedJob = returnedJob
        ? { ...returnedJob, status: returnedJob.status || previousStatus, greeting: clearedGreeting || returnedJob.greeting || null }
        : { ...baseJob, id: jobId, status: previousStatus, greeting: clearedGreeting };
      currentJobData = updatedJob;
      updateJobInState(jobId, updatedJob);
      greeting.undo = null;
      greeting.justFormalMarked = false;
      greeting.undoDismissed = false;
      updateGreetingSentUi();
      setStatus(els.greetingStatus, '已撤销「已发送打招呼语」标记（已恢复生成前岗位状态，话术内容与临时手改保留；未回滚时间或投递）。', 'ok');
    } catch (err) {
      if (jobId !== currentJobId || base !== workbenchBase) return;
      if (err && err.kind === 'connection') {
        setStatus(els.greetingStatus, '撤销标记失败：无法连接本地工作台，恢复连接后请重试。', 'error');
        loadWorkbench({ reason: 'manual' });
      } else if (err && err.kind === 'http' && err.status === 409) {
        greeting.undoDismissed = true;
        setStatus(els.greetingStatus, '无法撤销「已发送打招呼语」标记：标记已过期或岗位状态已变化，未做任何修改；已刷新岗位，请核对后重试。', 'error');
        loadWorkbench({ reason: 'poll' });
      } else {
        const info = classifyActionError(err, base, '撤销标记');
        setStatus(els.greetingStatus, info.message, 'error');
      }
    } finally {
      greetingUndoBusy = false;
      if (jobId === currentJobId) updateGreetingSentUi();
    }
    return;
  }
  greetingUndoBusy = true;
  updateGreetingSentUi();
  try {
    const res = await callApi(base, `/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'PUT',
      body: { status: 'new' },
      timeoutMs: 8000
    });
    if (jobId !== currentJobId || base !== workbenchBase) return;
    if (!res.ok) throw httpErrorFromResponse(res);
    const afterCheck = await verifyJobContext({ updateUi: true });
    if (!afterCheck.ok) {
      setStatus(els.greetingStatus, `撤销请求已返回，但${afterCheck.message}`, 'error');
      return;
    }
    const updatedJob = res.data && res.data.job && res.data.job.id ? res.data.job : { ...(currentJobData || {}), id: jobId, status: 'new' };
    currentJobData = updatedJob;
    updateJobInState(jobId, updatedJob);
    updateGreetingSentUi();
    setStatus(els.greetingStatus, '已撤销「已发送打招呼语」标记（话术内容保留）。', 'ok');
  } catch (err) {
    if (jobId !== currentJobId || base !== workbenchBase) return;
    if (err && err.kind === 'connection') {
      setStatus(els.greetingStatus, '撤销标记失败：无法连接本地工作台，恢复连接后请重试。', 'error');
      loadWorkbench({ reason: 'manual' });
    } else {
      const info = classifyActionError(err, base, '撤销标记');
      setStatus(els.greetingStatus, info.message, 'error');
    }
  } finally {
    greetingUndoBusy = false;
    if (jobId === currentJobId) updateGreetingSentUi();
  }
}

async function reviseGreeting() {
  if (greeting.loading) return;
  const currentText = greetingTextValue().trim();
  const instruction = revisionValue();
  if (!currentText) {
    setStatus(els.greetingStatus, '请先生成或填写当前话术文本，再输入修改要求。', 'warn');
    return;
  }
  if (!instruction) {
    setStatus(els.greetingStatus, '请填写修改要求（例如：更简短正式一些，突出真实项目成果）。', 'warn');
    return;
  }
  if (!els.jobForm || els.jobForm.hidden) {
    setStatus(els.greetingStatus, '请先读取岗位并等待同步后再改写话术。', 'error');
    return;
  }
  const contextCheck = await verifyJobContext({ updateUi: true });
  if (!contextCheck.ok) {
    setStatus(els.greetingStatus, contextCheck.message || '当前页面已变化，请重新读取岗位后再改写。', 'error');
    return;
  }
  const initial = collectJobAndQuality();
  if (!initial.quality.ok) {
    setStatus(els.greetingStatus, `请先补全岗位信息后再改写：${initial.quality.message}`, 'error');
    return;
  }
  const synced = await ensureSyncedForAction();
  if (!synced || !currentJobId) {
    setStatus(els.greetingStatus, '岗位尚未同步到本地工作台，无法改写话术。', 'error');
    return;
  }
  updateResumeOptions();
  const resume = resolvedResume || resolveResumeChoice(workbenchState, currentJobId, selectedResumeValue);
  const jobId = currentJobId;
  const base = workbenchBase;
  const resumeKey = resume.useProfile ? 'profile' : `resume:${resume.resumeId}`;
  const seq = ++greeting.requestSeq;
  greeting.loading = true;
  greeting.loadingAction = 'revise';
  greeting.jobId = jobId;
  greeting.resumeKey = resumeKey;
  greeting.lastError = '';
  greeting.suppressAutoLoad = false;
  greeting.dirty = false;
  cancelGreetingSave();
  updateGreetingButtons();
  setStatus(els.greetingStatus, '正在基于当前稿按修改要求改写（一次请求）…', '');
  try {
    const body = { text: currentText, instruction, ...(resume.useProfile ? { useProfile: true } : { resumeId: resume.resumeId }) };
    const res = await callApi(base, `/api/jobs/${encodeURIComponent(jobId)}/greeting/revise`, {
      method: 'POST',
      body,
      timeoutMs: GREETING_TIMEOUT_MS
    });
    if (seq !== greeting.requestSeq || jobId !== currentJobId || base !== workbenchBase) return;
    if (!res.ok) throw httpErrorFromResponse(res);
    const afterCheck = await verifyJobContext({ updateUi: true });
    if (!afterCheck.ok) {
      greeting.lastError = afterCheck.message;
      setStatus(els.greetingStatus, `改写结果已返回，但${afterCheck.message}`, 'error');
      return;
    }
    const data = res.data && typeof res.data === 'object' ? res.data : {};
    const g = data.greeting && typeof data.greeting === 'object' ? data.greeting : (data.job && data.job.greeting ? data.job.greeting : null);
    const text = g && typeof g.text === 'string' ? g.text.trim() : '';
    if (!text) {
      const err = new Error('invalid');
      err.kind = 'invalid';
      throw err;
    }
    greeting.tips = Array.isArray(g.tips) ? g.tips : [];
    greeting.dirty = false;
    greeting.jobId = jobId;
    greeting.resumeKey = resumeKey;
    greeting.lastError = '';
    if (els.greetingInput) els.greetingInput.value = text;
    renderGreetingTips(greeting.tips);
    if (els.greetingResult) els.greetingResult.hidden = false;
    if (els.greetingSyncNote) els.greetingSyncNote.textContent = '已按修改要求改写并同步回对应岗位';
    if (currentJobData) currentJobData = { ...currentJobData, greeting: g };
    updateJobInState(jobId, data.job && data.job.id ? data.job : null, g);
    updateGreetingSentUi();
    connection.verified = { ok: true, action: 'revise', mode: connection.mode, model: connection.model, at: new Date().toISOString() };
    setStatus(els.greetingStatus, '已按修改要求改写并同步回对应岗位。', 'ok');
    updateApiInfoSafe();
  } catch (err) {
    if (seq !== greeting.requestSeq || jobId !== currentJobId || base !== workbenchBase) return;
    const info = classifyActionError(err, base, '按要求改写');
    greeting.lastError = info.message;
    setStatus(els.greetingStatus, info.message, 'error');
    connection.verified = { ok: false, action: 'revise', mode: connection.mode, code: info.code || '', message: info.message };
    updateApiInfoSafe();
    if (err && err.kind === 'connection') loadWorkbench({ reason: 'manual' });
  } finally {
    if (seq === greeting.requestSeq) {
      greeting.loading = false;
      greeting.loadingAction = '';
      updateGreetingButtons();
    }
  }
}

function updateApiInfoSafe() {
  try {
    updateConnectionUi();
  } catch {
    // ignore
  }
}

/* ------------------------------ 连接与自动重连主循环 ------------------------------ */
async function loadWorkbench({ reason = 'manual' } = {}) {
  const seq = ++loadSeq;
  const base = workbenchBase;
  clearScheduledLoads();
  if (reason === 'manual' || reason === 'init' || reason === 'base-change') {
    if (els.connectionChip) {
      els.connectionChip.dataset.state = 'connecting';
      els.connectionChip.textContent = '连接中…';
    }
    if (els.connStatus) setStatus(els.connStatus, `正在连接本地工作台（${base}）…`, '');
    if (els.baseStatus && reason === 'base-change') {
      // keep existing base status text; base save handles it
    }
  } else if (reason === 'reconnect') {
    if (els.connectionChip) els.connectionChip.dataset.state = 'connecting';
  }
  try {
    const [healthRes, stateRes] = await Promise.all([
      callApi(base, '/api/health', { timeoutMs: 4000 }),
      callApi(base, '/api/state', { timeoutMs: 5000 })
    ]);
    if (seq !== loadSeq) return false;
    if (!healthRes.ok) throw httpErrorFromResponse(healthRes);
    if (!healthRes.data || typeof healthRes.data !== 'object' || healthRes.data.ok !== true) {
      const err = new Error('invalid');
      err.kind = 'invalid';
      throw err;
    }
    if (!stateRes.ok) {
      const err = new Error('http');
      err.kind = 'http';
      err.status = stateRes.status;
      err.code = '';
      err.message = `读取工作台状态失败（HTTP ${stateRes.status}）`;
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
    const mode = ai.mode === 'live' ? 'live' : 'mock';
    connection = {
      connected: true,
      mode,
      model: ai.textModel ? String(ai.textModel) : '',
      version: health.version ? String(health.version) : '',
      lastError: '',
      verified: connection.verified
    };
    reconnectDelay = RECONNECT_BASE_MS;
    applyWorkbenchState(state);
    updateConnectionUi();
    updateBaseInputs();
    applyProgressControlsEnabled();
    scheduleHealthPoll();
    loadGreetingTemplates();

    // 断线/地址配置后自动恢复未同步内容（仅同步岗位数据，不触发任何模型）
    if (els.jobForm && !els.jobForm.hidden) {
      const info = collectJobAndQuality();
      if (info.quality.ok && (!currentJobId || info.key !== syncedSignature)) {
        autoSyncCurrentJob();
      }
    }
    if (currentJobId && progress.dirty && connection.connected) {
      scheduleProgressSync(100);
    }
    if (currentJobId && greeting.dirty && connection.connected && greeting.jobId === currentJobId && !greeting.loading) {
      scheduleGreetingSave(150);
    }
    return true;
  } catch (err) {
    if (seq !== loadSeq) return false;
    const delay = reconnectDelay;
    reconnectDelay = Math.min(Math.round(reconnectDelay * 1.6), RECONNECT_MAX_MS);
    let kind = 'network';
    let detail = null;
    if (err && err.kind === 'connection') kind = err.aborted ? 'timeout' : 'network';
    else if (err && err.kind === 'http') {
      kind = 'http';
      detail = err.status ? `${err.status}${err.message ? `：${err.message}` : ''}` : '请求失败';
    } else if (err && err.kind === 'invalid') kind = 'invalid';
    const message = connectionErrorMessage(base, kind, detail, delay);
    connection = {
      connected: false,
      mode: '',
      model: '',
      version: '',
      lastError: message,
      verified: null
    };
    updateConnectionUi();
    if (els.baseStatus && reason === 'manual' && connection.lastError) {
      // manual reconnect click from chip: do not overwrite saved base status
    }
    if (currentJobId) {
      setSyncStatus('waiting', '本地工作台未连接，恢复连接后会自动同步岗位。');
    }
    scheduleReconnect(delay);
    return false;
  }
}

/* ------------------------------ 事件绑定与初始化 ------------------------------ */
function bindEvents() {
  if (els.connectionChip) {
    els.connectionChip.addEventListener('click', () => {
      if (els.resumeApiSection && typeof els.resumeApiSection.scrollIntoView === 'function') {
        els.resumeApiSection.open = true;
        els.resumeApiSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      reconnectDelay = RECONNECT_BASE_MS;
      loadWorkbench({ reason: 'manual' });
    });
  }
  if (els.readJobBtn) els.readJobBtn.addEventListener('click', readCurrentJob);
  if (els.contextRereadBtn) els.contextRereadBtn.addEventListener('click', readCurrentJob);
  if (els.contextBarReread) els.contextBarReread.addEventListener('click', readCurrentJob);
  [els.contextSwitchResume].forEach((btn) => {
    if (btn) btn.addEventListener('click', revealResumeSettings);
  });
  if (els.syncNowBtn) {
    els.syncNowBtn.addEventListener('click', () => {
      if (els.jobForm && !els.jobForm.hidden) autoSyncCurrentJob();
    });
  }
  if (els.generateBtn) els.generateBtn.addEventListener('click', handlePrimaryGreetingAction);
  if (els.regenerateBtn) els.regenerateBtn.addEventListener('click', handlePrimaryGreetingAction);
  if (els.confirmBtn) els.confirmBtn.addEventListener('click', formalGreeting);
  if (els.greetingUndoBtn) els.greetingUndoBtn.addEventListener('click', undoGreetingStatus);
  if (els.reviseBtn) els.reviseBtn.addEventListener('click', reviseGreeting);
  if (els.copyGreetingBtn) els.copyGreetingBtn.addEventListener('click', copyCurrentGreeting);
  if (els.saveAsTemplateBtn) els.saveAsTemplateBtn.addEventListener('click', saveCurrentTextAsTemplate);
  if (els.greetingInput) els.greetingInput.addEventListener('input', handleGreetingInput);
  if (els.greetingMissing) els.greetingMissing.addEventListener('input', handleMissingFieldInput);
  if (els.templateSelect) els.templateSelect.addEventListener('change', handleTemplateSelectChange);
  if (els.saveDefaultTemplateBtn) els.saveDefaultTemplateBtn.addEventListener('click', saveDefaultGreetingTemplate);
  if (els.restoreDefaultTemplateBtn) els.restoreDefaultTemplateBtn.addEventListener('click', restoreDefaultGreetingTemplate);
  if (els.parseTemplateBtn) els.parseTemplateBtn.addEventListener('click', parseReferenceTemplate);
  if (els.saveTemplateBtn) els.saveTemplateBtn.addEventListener('click', saveParsedTemplate);
  if (els.referenceInput) {
    els.referenceInput.addEventListener('input', () => {
      if (els.templateStatus && els.templateStatus.dataset.state === 'error') setStatus(els.templateStatus, '', '');
    });
  }
  if (els.revisionInput) {
    els.revisionInput.addEventListener('input', () => updateGreetingButtons());
  }
  if (els.resumeSelect) els.resumeSelect.addEventListener('change', handleResumeChange);

  if (els.jdInput) {
    els.jdInput.addEventListener('input', () => {
      jdManuallyEdited = true;
      updateJdCount();
      updateFieldFromInput();
    });
  }
  if (els.reqInput) {
    els.reqInput.addEventListener('input', () => updateFieldFromInput());
  }
  [els.titleInput, els.companyInput, els.locationInput, els.salaryInput].forEach((input) => {
    if (input) input.addEventListener('input', updateFieldFromInput);
  });
  if (els.jdExpandBtn) {
    els.jdExpandBtn.addEventListener('click', () => {
      jdExpanded = !jdExpanded;
      applyCollapseState('jd');
    });
  }
  if (els.reqExpandBtn) {
    els.reqExpandBtn.addEventListener('click', () => {
      reqExpanded = !reqExpanded;
      applyCollapseState('req');
    });
  }

  [els.progressRequested, els.progressSent, els.progressReceived, els.progressInvited, els.progressInterviewAt].forEach((el) => {
    if (!el) return;
    el.addEventListener('change', handleProgressChange);
    if (el.type !== 'checkbox') el.addEventListener('input', handleProgressChange);
  });

  if (els.saveBaseBtn) els.saveBaseBtn.addEventListener('click', saveBaseConfig);
  if (els.resetBaseBtn) els.resetBaseBtn.addEventListener('click', resetBaseConfig);
  if (els.baseInput) {
    els.baseInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        saveBaseConfig();
      }
    });
    els.baseInput.addEventListener('input', () => {
      if (els.baseStatus && els.baseStatus.dataset.state === 'error') setStatus(els.baseStatus, '', '');
    });
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!initialized || document.visibilityState === 'hidden') return;
      reconnectDelay = RECONNECT_BASE_MS;
      loadWorkbench({ reason: 'poll' });
      if (currentJobIdentity) scheduleContextCheck(80);
    });
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', () => {
      if (!initialized) return;
      reconnectDelay = RECONNECT_BASE_MS;
      loadWorkbench({ reason: 'poll' });
      if (currentJobIdentity) scheduleContextCheck(80);
    });
    window.addEventListener('pagehide', () => { clearScheduledLoads(); clearContextTimers(); });
    window.addEventListener('beforeunload', () => { clearScheduledLoads(); clearContextTimers(); });
  }
  try {
    if (typeof chrome !== 'undefined' && chrome.tabs) {
      if (chrome.tabs.onActivated && typeof chrome.tabs.onActivated.addListener === 'function') {
        chrome.tabs.onActivated.addListener(() => {
          if (initialized && currentJobIdentity) scheduleContextCheck(80);
        });
      }
      if (chrome.tabs.onUpdated && typeof chrome.tabs.onUpdated.addListener === 'function') {
        chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
          if (!initialized || !currentJobIdentity) return;
          if (String(tabId) !== String(currentTabId)) return;
          if (changeInfo && (changeInfo.url || changeInfo.title || changeInfo.status === 'complete')) {
            scheduleContextCheck(80);
          }
        });
      }
      if (chrome.tabs.onRemoved && typeof chrome.tabs.onRemoved.addListener === 'function') {
        chrome.tabs.onRemoved.addListener((tabId) => {
          if (!initialized || !currentJobIdentity) return;
          if (String(tabId) === String(currentTabId)) scheduleContextCheck(80);
        });
      }
    }
  } catch {
    // 忽略测试环境或旧版 Chrome 缺少事件 API
  }
}

async function init() {
  await loadBaseConfig();
  bindEvents();
  registerStorageChangeListener();
  updateConnectionUi();
  updateActionContext();
  updateGreetingButtons();
  applyProgressControlsEnabled();
  initialized = true;
  await loadWorkbench({ reason: 'init' });
}

function persistCurrentJobId() {
  // 仅存当前岗位 ID 用于调试/诊断，不包含聊天、链接或任何隐私内容
  try {
    if (hasStorage()) storageSet({ jobflow_side_current_job: currentJobId || '' });
  } catch {
    // ignore
  }
}

init();

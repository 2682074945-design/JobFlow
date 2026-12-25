// JobFlow — 应用外壳、路由与全局增强
import dashboardView from './views/dashboard.js';
import resumeView from './views/resume.js';
import jobsView from './views/jobs.js';
import applicationsView from './views/applications.js';
import interviewView from './views/interview.js';
import reviewView from './views/review.js';
import analyticsView from './views/analytics.js';
import settingsView from './views/settings.js';
import { store as appStore } from './lib/store.js';
import { escapeHtml } from './lib/dom.js';
import { icons, spinner, modal, confirmDialog, toast } from './lib/ui.js';

/* ------------------------------------------------------------------ */
/* 视图注册表                                                          */
/* ------------------------------------------------------------------ */
const views = {
  dashboard: dashboardView,
  resume: resumeView,
  jobs: jobsView,
  applications: applicationsView,
  interview: interviewView,
  review: reviewView,
  analytics: analyticsView,
  settings: settingsView,
};

const NAV_ITEMS = [
  { id: 'dashboard', label: '仪表盘', icon: 'dashboard', href: '#/dashboard' },
  { id: 'resume', label: '简历中心', icon: 'resume', href: '#/resume' },
  { id: 'jobs', label: '岗位中心', icon: 'jobs', href: '#/jobs' },
  { id: 'applications', label: '投递看板', icon: 'applications', href: '#/applications' },
  { id: 'interview', label: '模拟面试', icon: 'interview', href: '#/interview' },
  { id: 'review', label: '面试复盘', icon: 'review', href: '#/review' },
  { id: 'analytics', label: '求职分析', icon: 'analytics', href: '#/analytics' },
  { id: 'settings', label: '设置', icon: 'settings', href: '#/settings' },
];

/* ------------------------------------------------------------------ */
/* 外壳模板                                                            */
/* ------------------------------------------------------------------ */
function shellHtml() {
  const navHtml = NAV_ITEMS.map((item) => `
    <a class="nav-item" href="${item.href}" data-route="${item.id}" data-testid="nav-${item.id}">
      <span class="nav-icon" aria-hidden="true">${icons[item.icon] || icons.file}</span>
      <span class="nav-label">${escapeHtml(item.label)}</span>
    </a>`).join('');

  return `
  <div class="app-shell" data-testid="app-shell">
    <aside class="sidebar" id="sidebar" aria-label="侧边导航">
      <a class="brand" href="#/dashboard" aria-label="JobFlow 首页">
        <span class="brand-logo" aria-hidden="true">🍑</span>
        <span class="brand-text">
          <strong class="brand-name">JobFlow</strong>
          <span class="brand-sub">AI 求职工作台</span>
        </span>
      </a>
      <nav class="nav" aria-label="主导航">${navHtml}</nav>
      <div class="sidebar-foot">
        <div class="sidebar-badge" id="ai-mode-pill" aria-live="polite">AI 状态加载中…</div>
        <p class="sidebar-note">本地优先 · 数据保存在你的电脑</p>
      </div>
    </aside>
    <div class="sidebar-backdrop" id="sidebar-backdrop" hidden></div>
    <div class="main">
      <header class="topbar">
        <div class="topbar-left">
          <button type="button" class="menu-btn" id="menu-toggle" data-testid="menu-toggle" aria-label="打开导航菜单" aria-controls="sidebar" aria-expanded="false">
            ${icons.menu}
          </button>
          <div class="topbar-heading">
            <div class="crumbs" aria-hidden="true"><span class="crumb-brand">🍑 JobFlow</span><span class="crumb-sep">/</span><span id="page-crumb">仪表盘</span></div>
            <h1 class="topbar-title" id="page-title">仪表盘</h1>
          </div>
        </div>
        <div class="topbar-right">
          <span class="mode-chip" id="ai-mode-chip">加载中…</span>
        </div>
      </header>
      <div class="ai-banner" id="ai-mode-banner" data-testid="ai-mode-banner" role="status" hidden></div>
      <main class="content" id="view-root" tabindex="-1">
        <div class="view-loading">${spinner('正在准备工作台…')}</div>
      </main>
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* 路由解析                                                            */
/* ------------------------------------------------------------------ */
function parseHash() {
  const raw = typeof location !== 'undefined' ? String(location.hash || '') : '';
  const cleaned = raw.replace(/^#\/?/, '');
  const qIdx = cleaned.indexOf('?');
  let path = qIdx === -1 ? cleaned : cleaned.slice(0, qIdx);
  const query = qIdx === -1 ? '' : cleaned.slice(qIdx + 1);
  path = path.replace(/^\/+|\/+$/g, '');
  if (!path) path = 'dashboard';
  return { name: path, params: new URLSearchParams(query) };
}

/* ------------------------------------------------------------------ */
/* 应用状态                                                            */
/* ------------------------------------------------------------------ */
let store = null;
let renderSeq = 0;
let currentView = null;

function isDemo() {
  return !!(store && store.isDemo);
}

function currentMode() {
  if (isDemo()) return 'demo';
  const s = store ? store.state : {};
  const mode = (s.settings && s.settings.mode) || (s.ai && s.ai.mode) || 'mock';
  return mode === 'live' ? 'live' : 'mock';
}

function applyModeUi() {
  const mode = currentMode();
  const banner = document.getElementById('ai-mode-banner');
  const chip = document.getElementById('ai-mode-chip');
  const pill = document.getElementById('ai-mode-pill');
  const state = store ? store.state : {};

  if (banner) {
    if (mode === 'live') {
      banner.hidden = true;
      banner.innerHTML = '';
      banner.className = 'ai-banner';
    } else {
      const text = mode === 'demo'
        ? '演示模式：示例数据 + 模拟 AI，无需安装即可体验'
        : '未配置 API Key，当前 AI 结果为模拟；可在「设置」填写通义千问 API Key';
      banner.hidden = false;
      banner.className = `ai-banner ai-banner-${mode}`;
      banner.innerHTML = `<span class="ai-banner-dot" aria-hidden="true"></span><span class="ai-banner-text">${escapeHtml(text)}</span>${mode === 'mock' ? '<a class="ai-banner-link" href="#/settings">去设置</a>' : ''}`;
    }
  }

  if (chip) {
    if (mode === 'demo') {
      chip.textContent = '演示模式';
      chip.className = 'mode-chip mode-chip-demo';
      chip.title = '使用示例数据与本机模拟 AI，不发起任何网络请求';
    } else if (mode === 'mock') {
      chip.textContent = '模拟 AI';
      chip.className = 'mode-chip mode-chip-mock';
      chip.title = '尚未配置 API Key，AI 结果为模拟';
    } else {
      const model = state.settings?.textModel || state.ai?.textModel || '';
      chip.textContent = model ? `AI 已连接 · ${model}` : 'AI 已连接';
      chip.className = 'mode-chip mode-chip-live';
      chip.title = '已配置 API Key，AI 功能由真实模型提供';
    }
  }

  if (pill) {
    if (mode === 'demo') pill.textContent = '🧪 演示模式 · 模拟 AI';
    else if (mode === 'mock') pill.textContent = '⚡ 模拟 AI · 未配置 Key';
    else pill.textContent = '🟢 AI 已连接';
    pill.className = `sidebar-badge sidebar-badge-${mode}`;
  }
}

function updateChrome(routeName, view) {
  const title = view && view.title ? view.title : routeName;
  const crumb = document.getElementById('page-crumb');
  const heading = document.getElementById('page-title');
  if (crumb) crumb.textContent = title;
  if (heading) heading.textContent = title;
  document.title = `${title} · JobFlow`;
  document.querySelectorAll('.nav-item').forEach((a) => {
    const active = a.dataset.route === routeName;
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function openDrawer() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const toggle = document.getElementById('menu-toggle');
  if (sidebar) sidebar.classList.add('open');
  if (backdrop) backdrop.hidden = false;
  if (toggle) toggle.setAttribute('aria-expanded', 'true');
}

function closeDrawer() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const toggle = document.getElementById('menu-toggle');
  if (sidebar) sidebar.classList.remove('open');
  if (backdrop) backdrop.hidden = true;
  if (toggle) toggle.setAttribute('aria-expanded', 'false');
}

function errorCardHtml(title, message, actionLabel) {
  return `
    <div class="view-page">
      <div class="card error-card" data-testid="error-card" role="alert">
        <div class="error-icon" aria-hidden="true">${icons.alert}</div>
        <h2>${escapeHtml(title)}</h2>
        <p class="error-msg">${escapeHtml(message)}</p>
        ${actionLabel ? `<button type="button" class="btn btn-primary" data-action="retry-view">${escapeHtml(actionLabel)}</button>` : ''}
      </div>
    </div>`;
}

/* ------------------------------------------------------------------ */
/* 路由渲染                                                            */
/* ------------------------------------------------------------------ */
async function renderRoute() {
  const seq = ++renderSeq;
  const parsed = parseHash();
  let routeName = parsed.name;
  if (!views[routeName]) {
    routeName = 'dashboard';
    try { history.replaceState(null, '', '#/dashboard'); } catch { /* ignore */ }
  }
  const view = views[routeName];
  store.setParams(parsed.params);
  updateChrome(routeName, view);

  const root = document.getElementById('view-root');
  if (!root) return;

  if (currentView && typeof currentView.unmount === 'function') {
    try { await currentView.unmount(); } catch (err) { console.error('[app] unmount failed', err); }
  }
  currentView = null;
  if (seq !== renderSeq) return;

  root.innerHTML = `<div class="view-loading">${spinner('正在加载…')}</div>`;
  root.scrollTop = 0;

  const ctx = { ...store.ctx, params: parsed.params };
  try {
    await view.mount(root, ctx);
    if (seq !== renderSeq) {
      if (typeof view.unmount === 'function') {
        try { await view.unmount(); } catch { /* ignore */ }
      }
      return;
    }
    currentView = view;
  } catch (err) {
    console.error(`[app] 视图「${routeName}」加载失败`, err);
    if (seq !== renderSeq) return;
    const message = (err && err.message) || '页面加载失败，请稍后重试';
    root.innerHTML = errorCardHtml(`「${view.title || routeName}」加载失败`, message, '重新加载');
    const retry = root.querySelector('[data-action="retry-view"]');
    if (retry) retry.addEventListener('click', () => { renderRoute(); });
  }
}

/* ------------------------------------------------------------------ */
/* 打印支持：简历（#resume-preview）与报告（.print-area / 报告区域）     */
/* ------------------------------------------------------------------ */
const PRINT_PAGE_STYLE_ID = 'print-page-style';

function setResumePageStyle(enabled) {
  let style = document.getElementById(PRINT_PAGE_STYLE_ID);
  if (enabled) {
    if (!style) {
      style = document.createElement('style');
      style.id = PRINT_PAGE_STYLE_ID;
      style.textContent = '@page { size: A4; margin: 0; }';
      document.head.appendChild(style);
    }
  } else if (style) {
    style.remove();
  }
}

// W0 共享打印接入：打印克隆保留真实 <a href>（Chrome 打印/另存 PDF 可生成 URI 注解），
// 仅允许 http/https，拒绝 javascript:/data:/file: 等不安全协议。
function preparePrintAnchors(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('a[href]').forEach((a) => {
    const href = String(a.getAttribute('href') || '').trim();
    if (!/^https?:\/\/[^\s]+$/i.test(href)) {
      a.removeAttribute('href');
      return;
    }
    a.setAttribute('href', href);
    a.setAttribute('rel', 'noopener noreferrer');
    if (!a.getAttribute('target')) a.setAttribute('target', '_blank');
    if (!a.getAttribute('title')) a.setAttribute('title', href);
    a.setAttribute('data-print-link', '1');
  });
}

function preparePrint() {
  let root = document.getElementById('print-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'print-root';
    root.setAttribute('aria-hidden', 'true');
    document.body.appendChild(root);
  }
  root.innerHTML = '';
  const resumeTarget = document.querySelector('#resume-preview');
  const target = resumeTarget
    || document.querySelector('.print-area')
    || document.querySelector('[data-testid="interview-report"]')
    || document.querySelector('[data-testid="review-detail"]');
  document.body.classList.remove('print-target-resume', 'print-target-report');
  if (!target) {
    root.removeAttribute('data-print-target');
    document.body.classList.remove('has-print-target');
    setResumePageStyle(false);
    return;
  }
  const clone = target.cloneNode(true);
  clone.removeAttribute('id');
  clone.removeAttribute('data-testid');
  clone.classList.add('print-clone');
  preparePrintAnchors(clone);
  root.appendChild(clone);
  if (resumeTarget) {
    root.setAttribute('data-print-target', 'resume');
    document.body.classList.add('print-target-resume');
    setResumePageStyle(true);
  } else {
    root.setAttribute('data-print-target', 'report');
    document.body.classList.add('print-target-report');
    setResumePageStyle(false);
  }
  document.body.classList.add('has-print-target');
}

function clearPrint() {
  const root = document.getElementById('print-root');
  if (root) root.innerHTML = '';
  if (root) root.removeAttribute('data-print-target');
  document.body.classList.remove('has-print-target', 'print-target-resume', 'print-target-report');
  setResumePageStyle(false);
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */
function bindShell(storeRef) {
  store = storeRef;
  const toggle = document.getElementById('menu-toggle');
  const backdrop = document.getElementById('sidebar-backdrop');
  const sidebar = document.getElementById('sidebar');
  if (toggle) toggle.addEventListener('click', () => {
    if (sidebar && sidebar.classList.contains('open')) closeDrawer();
    else openDrawer();
  });
  if (backdrop) backdrop.addEventListener('click', closeDrawer);
  // 点击导航后关闭移动端抽屉
  document.getElementById('app')?.addEventListener('click', (e) => {
    const link = e.target && e.target.closest ? e.target.closest('.nav-item, .brand') : null;
    if (link) closeDrawer();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDrawer();
  });
}

async function startStoreAndRoute() {
  const root = document.getElementById('view-root');
  try {
    await store.init();
    if (root) root.innerHTML = `<div class="view-loading">${spinner('正在加载…')}</div>`;
  } catch (err) {
    console.error('[app] 初始化失败', err);
    applyModeUi();
    if (root) {
      const message = (err && err.message) || '无法加载数据';
      root.innerHTML = errorCardHtml('无法连接到 JobFlow 服务', `${message}。请确认已通过 npm start 启动本地服务后重试。`, '重试连接');
      const retry = root.querySelector('[data-action="retry-view"]');
      if (retry) retry.addEventListener('click', () => { startStoreAndRoute(); });
    }
    return;
  }
  applyModeUi();
  await renderRoute();
}

async function boot() {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = shellHtml();
  bindShell(appStore);
  applyModeUi();
  window.addEventListener('beforeprint', preparePrint);
  window.addEventListener('afterprint', clearPrint);
  window.addEventListener('jobflow:prepare-print', preparePrint);
  window.addEventListener('hashchange', () => {
    if (appStore._booted) renderRoute();
  });
  window.addEventListener('error', (e) => {
    console.error('[app] 未捕获的错误：', e.error || e.message);
  });
  window.addEventListener('unhandledrejection', (e) => {
    console.error('[app] 未处理的 Promise 拒绝：', e.reason);
  });
  appStore.subscribe(() => applyModeUi());
  window.__jobflow = { store: appStore };
  await startStoreAndRoute();
  appStore._booted = true;
  // 兜底：首次渲染时 hash 可能为空，统一规范到 #/dashboard（若首次已渲染则无需变动）
  if (!location.hash || location.hash === '#') {
    try { history.replaceState(null, '', '#/dashboard'); } catch { /* ignore */ }
  }
}

boot();

// 便于调试与端到端测试访问（不影响业务）
export { views, parseHash };

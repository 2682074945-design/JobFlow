// JobFlow — 全局状态与 API 客户端（支持本地后端 + 演示模式模拟后端）
import { createMockBackend } from './mock-backend.js';
import { toast, modal, confirmDialog, icons } from './ui.js';
import { normalizeLayout, normalizePhoto, normalizeCustomFields, normalizeCustomSections, normalizeSkillLines, normalizeSectionOrder, normalizeSectionTitles, DEFAULT_SECTION_ORDER, DEFAULT_SECTION_TITLES } from './resume-layout.js';
import { normalizeLinks } from './resume-schema.js';

function emptyProfile() {
  return {
    basic: { name: '', title: '', email: '', phone: '', location: '', summary: '', photo: '' },
    skills: [],
    skillLines: [],
    items: [],
    layout: normalizeLayout(),
    customFields: [],
    sectionOrder: [...DEFAULT_SECTION_ORDER],
    sectionTitles: { ...DEFAULT_SECTION_TITLES },
    customSections: [],
    links: [],
  };
}

function normalizeState(data) {
  const src = data && typeof data === 'object' ? data : {};
  const settings = src.settings && typeof src.settings === 'object'
    ? src.settings
    : (src.ai && typeof src.ai === 'object' ? src.ai : {});
  const profile = src.profile && typeof src.profile === 'object' ? src.profile : emptyProfile();
  const basic = profile.basic && typeof profile.basic === 'object' ? profile.basic : {};
  return {
    profile: {
      basic: {
        name: String(basic.name || ''),
        title: String(basic.title || ''),
        email: String(basic.email || ''),
        phone: String(basic.phone || ''),
        location: String(basic.location || ''),
        summary: String(basic.summary || ''),
        photo: normalizePhoto(basic.photo),
      },
      skills: Array.isArray(profile.skills) ? profile.skills.slice() : [],
      items: Array.isArray(profile.items) ? profile.items.slice() : [],
      layout: normalizeLayout(profile.layout),
      customFields: normalizeCustomFields(profile.customFields),
      skillLines: normalizeSkillLines(profile.skillLines),
      customSections: normalizeCustomSections(profile.customSections),
      sectionOrder: normalizeSectionOrder(profile.sectionOrder, normalizeCustomSections(profile.customSections)),
      sectionTitles: normalizeSectionTitles(profile.sectionTitles),
      links: normalizeLinks(profile.links),
    },
    resumes: Array.isArray(src.resumes) ? src.resumes : [],
    jobs: Array.isArray(src.jobs) ? src.jobs : [],
    applications: Array.isArray(src.applications) ? src.applications : [],
    interviews: Array.isArray(src.interviews) ? src.interviews : [],
    reviews: Array.isArray(src.reviews) ? src.reviews : [],
    settings: { ...settings },
    ai: src.ai && typeof src.ai === 'object' ? { ...src.ai } : { ...settings },
    demo: src.demo === true,
  };
}

function normalizePath(path) {
  let p = String(path === undefined || path === null ? '' : path).trim();
  p = p.replace(/^#/, '');
  const qIdx = p.indexOf('?');
  const query = qIdx === -1 ? '' : p.slice(qIdx);
  if (qIdx !== -1) p = p.slice(0, qIdx);
  if (!p.startsWith('/')) p = `/${p}`;
  if (p === '/api') p = '/';
  else if (p.startsWith('/api/')) p = p.slice(4);
  p = p.replace(/\/{2,}/g, '/');
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p + query;
}

export function createStore() {
  let state = normalizeState({});
  let mock = null;
  let demo = false;
  let params = new URLSearchParams();
  let initialized = false;
  const listeners = new Set();

  function emit() {
    for (const fn of Array.from(listeners)) {
      try { fn(state); } catch (err) { console.error('[store] subscriber error', err); }
    }
  }

  function demoGlobal() {
    return typeof window !== 'undefined' && window.__JOBFLOW_DEMO__ === true;
  }

  async function fetchDemoData() {
    try {
      const res = await fetch('./demo-data.json', { cache: 'no-store' });
      if (!res || !res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  const store = {
    get state() { return state; },
    get isDemo() { return demo; },
    get isMockMode() {
      const mode = state.settings?.mode || state.ai?.mode;
      return demo || mode === 'mock';
    },
    get params() { return params; },

    get ctx() {
      return {
        api: (method, path, body, opts) => store.api(method, path, body, opts),
        getState: () => store.state,
        refresh: async () => { await store.refresh(); },
        navigate: (hash) => store.navigate(hash),
        toast,
        modal,
        confirm: confirmDialog,
        params,
        get isDemo() { return demo; },
        icons,
      };
    },

    setParams(next) {
      params = next instanceof URLSearchParams ? next : new URLSearchParams(next || '');
    },

    async init() {
      demo = demoGlobal();
      if (demo) {
        mock = createMockBackend({ fetchDemoData });
        await mock.init();
      }
      initialized = true;
      await store.refresh();
      return state;
    },

    async api(method, path, body, opts = {}) {
      const m = String(method || 'GET').toUpperCase();
      const p = normalizePath(path);
      if (demo) {
        if (!mock) throw new Error('演示模式尚未初始化，请刷新页面重试');
        return mock.api(m, p, body);
      }
      const options = { method: m, headers: { Accept: 'application/json' } };
      if (opts && opts.signal) options.signal = opts.signal;
      if (body !== undefined && body !== null && m !== 'GET' && m !== 'HEAD') {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(body);
      }
      let res;
      try {
        // 使用相对路径 'api/...'，兼容本地根路径与 GitHub Pages 子路径
        res = await fetch(`api${p}`, options);
      } catch (cause) {
        if (cause && (cause.name === 'AbortError' || cause.code === 'ABORT_ERR')) throw cause;
        const err = new Error('无法连接到 JobFlow 本地服务，请确认服务已启动后重试');
        err.code = 'NETWORK_ERROR';
        err.cause = cause;
        throw err;
      }
      const text = await res.text();
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch { data = null; }
      }
      if (!res.ok) {
        const message = (data && data.error && data.error.message) || `请求失败（HTTP ${res.status}）`;
        const err = new Error(message);
        err.code = (data && data.error && data.error.code) || `HTTP_${res.status}`;
        err.status = res.status;
        if (data && data.error && data.error.details !== undefined) err.details = data.error.details;
        if (data && data.error) err.error = data.error;
        throw err;
      }
      if (data === null && text) return text;
      return data;
    },

    async refresh() {
      const data = await store.api('GET', '/state');
      const next = normalizeState(data);
      next.demo = demo;
      state = next;
      emit();
      return state;
    },

    navigate(hash) {
      let h = String(hash === undefined || hash === null ? '' : hash).trim();
      h = h.replace(/^#/, '').replace(/^\/+/, '');
      if (!h) h = 'dashboard';
      const target = `#/${h}`;
      if (typeof location !== 'undefined') {
        if (location.hash === target) {
          try { window.dispatchEvent(new Event('hashchange')); } catch { /* ignore */ }
        } else {
          location.hash = target;
        }
      }
      return h;
    },

    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /** 演示模式：清除本机演示数据并重新加载种子/示例数据 */
    async resetDemo() {
      if (mock && typeof mock.reset === 'function') {
        mock.reset();
        await mock.init();
        await store.refresh();
      }
    },
  };

  return store;
}

export const store = createStore();
export default store;

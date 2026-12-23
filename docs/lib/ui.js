// JobFlow 2.0 — 通用 UI 组件：toast / modal / confirm / icons / statusBadge / spinner
import { escapeHtml } from './dom.js';

/* ------------------------------------------------------------------ */
/* 阶段映射（内置，不依赖其他模块）                                      */
/* ------------------------------------------------------------------ */
export const STAGE_LABELS = Object.freeze({
  todo: '待投递',
  contacted: '已沟通',
  resume_sent: '已发简历',
  interviewing: '面试中',
  offer: 'Offer',
  rejected: '未通过',
});

const STAGE_BADGE_CLASS = Object.freeze({
  todo: 'badge-muted',
  contacted: 'badge-info',
  resume_sent: 'badge-primary',
  interviewing: 'badge-warn',
  offer: 'badge-success',
  rejected: 'badge-danger',
});

/** 阶段中文徽章 HTML */
export function statusBadge(stage) {
  const key = String(stage || '');
  const label = STAGE_LABELS[key] || (key || '未知');
  const cls = STAGE_BADGE_CLASS[key] || 'badge-muted';
  return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
}

/* ------------------------------------------------------------------ */
/* 内联 SVG 图标（统一 24x24，currentColor 描边）                       */
/* ------------------------------------------------------------------ */
const svgWrap = (inner) =>
  `<svg class="icon-svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;

export const icons = {
  dashboard: svgWrap('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  resume: svgWrap('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>'),
  jobs: svgWrap('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 13h18"/>'),
  applications: svgWrap('<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="13" rx="1.5"/>'),
  interview: svgWrap('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3M8 21h8"/>'),
  review: svgWrap('<path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l.9-5A8 8 0 1 1 21 12z"/><path d="M9 11h6M9 15h4"/>'),
  analytics: svgWrap('<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>'),
  settings: svgWrap('<path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="14" cy="18" r="2"/>'),
  plus: svgWrap('<path d="M12 5v14M5 12h14"/>'),
  edit: svgWrap('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  trash: svgWrap('<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>'),
  upload: svgWrap('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>'),
  download: svgWrap('<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>'),
  sparkles: svgWrap('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/><path d="M5 16l.6 1.6L7 18l-1.4.4L5 20l-.6-1.6L3 18l1.4-.4z"/>'),
  play: svgWrap('<polygon points="7 4 20 12 7 20 7 4"/>'),
  check: svgWrap('<path d="M4 12.5l5 5L20 6.5"/>'),
  x: svgWrap('<path d="M6 6l12 12M18 6L6 18"/>'),
  arrowRight: svgWrap('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  search: svgWrap('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'),
  file: svgWrap('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
  chart: svgWrap('<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>'),
  calendar: svgWrap('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 11h18"/>'),
  clock: svgWrap('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  refresh: svgWrap('<path d="M20 11a8 8 0 0 0-14.9-4M4 5v4h4"/><path d="M4 13a8 8 0 0 0 14.9 4M20 19v-4h-4"/>'),
  save: svgWrap('<path d="M5 3h11l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M8 3v6h8V3M8 21v-7h8v7"/>'),
  copy: svgWrap('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'),
  printer: svgWrap('<path d="M6 9V4h12v5"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v6H6z"/>'),
  send: svgWrap('<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>'),
  menu: svgWrap('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  info: svgWrap('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'),
  alert: svgWrap('<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>'),
  lightbulb: svgWrap('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.6 1 1.4 1 2.5h6c0-1.1.3-1.9 1-2.5A6 6 0 0 0 12 3z"/>'),
  target: svgWrap('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>'),
  external: svgWrap('<path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>'),
  user: svgWrap('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  mail: svgWrap('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
  phone: svgWrap('<path d="M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>'),
  mapPin: svgWrap('<path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/>'),
  star: svgWrap('<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>'),
  link: svgWrap('<path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1-1"/>'),
};

/** 返回带包裹的图标 HTML（字符串） */
export function renderIcon(name, className = '') {
  const svg = icons[name] || icons.file;
  const cls = className ? `icon ${className}` : 'icon';
  return `<span class="${cls}" aria-hidden="true">${svg}</span>`;
}

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */
function toastRoot() {
  let root = document.getElementById('toast-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toast-root';
    root.className = 'toast-root';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);
  }
  return root;
}

export function toast(message, kind = 'info') {
  if (typeof document === 'undefined') return null;
  const safeKind = ['success', 'error', 'info', 'warn'].includes(kind) ? kind : 'info';
  const node = document.createElement('div');
  node.className = `toast toast-${safeKind}`;
  node.setAttribute('data-testid', 'toast');
  node.setAttribute('data-kind', safeKind);
  node.setAttribute('role', safeKind === 'error' ? 'alert' : 'status');
  node.title = '点击关闭';
  const dot = document.createElement('span');
  dot.className = 'toast-dot';
  dot.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'toast-msg';
  text.textContent = String(message === null || message === undefined ? '' : message);
  node.append(dot, text);

  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    node.classList.add('toast-leave');
    setTimeout(() => node.remove(), 200);
  };
  node.addEventListener('click', remove);
  const root = toastRoot();
  // 同时最多保留 3 条 toast，避免连续操作时堆叠遮挡内容
  while (root.children.length >= 3) {
    root.firstElementChild.remove();
  }
  root.appendChild(node);
  requestAnimationFrame(() => node.classList.add('toast-show'));
  setTimeout(remove, 3000);
  return node;
}

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */
export function modal({ title = '', body = '', actions = [] } = {}) {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.setAttribute('data-testid', 'modal');

    const box = document.createElement('div');
    box.className = 'modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', title || '对话框');
    box.tabIndex = -1;

    const head = document.createElement('div');
    head.className = 'modal-head';
    const h = document.createElement('h3');
    h.className = 'modal-title';
    h.textContent = title || '';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.setAttribute('data-testid', 'modal-close');
    closeBtn.innerHTML = icons.x;
    head.append(h, closeBtn);

    const bodyEl = document.createElement('div');
    bodyEl.className = 'modal-body';
    if (typeof Node !== 'undefined' && body instanceof Node) {
      bodyEl.appendChild(body);
    } else {
      bodyEl.innerHTML = body === null || body === undefined ? '' : String(body);
    }

    const foot = document.createElement('div');
    foot.className = 'modal-actions';
    const list = Array.isArray(actions) && actions.length
      ? actions
      : [{ label: '关闭', value: null, kind: 'ghost' }];
    for (const action of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const kind = action.kind || 'ghost';
      btn.className = `btn ${kind === 'primary' ? 'btn-primary' : kind === 'danger' ? 'btn-danger' : 'btn-ghost'}`;
      btn.textContent = action.label || '确定';
      if (action.testid) btn.setAttribute('data-testid', action.testid);
      btn.addEventListener('click', () => close(action.value === undefined ? null : action.value));
      foot.appendChild(btn);
    }

    box.append(head, bodyEl, foot);
    overlay.appendChild(box);

    const previousFocus = document.activeElement;
    let closed = false;
    function close(value) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      try {
        if (previousFocus && typeof previousFocus.focus === 'function' && document.contains(previousFocus)) {
          previousFocus.focus();
        }
      } catch { /* ignore */ }
      resolve(value === undefined ? null : value);
    }
    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(null);
      }
    }

    closeBtn.addEventListener('click', () => close(null));
    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay) close(null);
    });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(overlay);
    requestAnimationFrame(() => {
      const primary = foot.querySelector('.btn-primary, .btn-danger') || box;
      try { primary.focus({ preventScroll: true }); } catch { /* ignore */ }
    });
  });
}

export async function confirmDialog({
  title = '请确认',
  message = '',
  confirmText = '确定',
  cancelText = '取消',
  danger = false,
} = {}) {
  const body = `<p class="modal-message">${escapeHtml(message)}</p>`;
  const result = await modal({
    title,
    body,
    actions: [
      { label: cancelText, value: false, kind: 'ghost', testid: 'modal-cancel' },
      { label: confirmText, value: true, kind: danger ? 'danger' : 'primary', testid: 'modal-confirm' },
    ],
  });
  return result === true;
}

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */
export function spinner(label = '') {
  const text = label ? `<span class="spinner-label">${escapeHtml(label)}</span>` : '';
  return `<div class="spinner-wrap" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span>${text}</div>`;
}

export default {
  toast,
  modal,
  confirmDialog,
  icons,
  renderIcon,
  statusBadge,
  spinner,
  STAGE_LABELS,
};

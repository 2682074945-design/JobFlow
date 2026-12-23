// JobFlow 2.0 — DOM 与格式化小工具（零依赖，浏览器原生 ES Module）

export function $(selector, root) {
  const scope = root || (typeof document !== 'undefined' ? document : null);
  if (!scope) return null;
  return scope.querySelector(selector);
}

export function $$(selector, root) {
  const scope = root || (typeof document !== 'undefined' ? document : null);
  if (!scope) return [];
  return Array.from(scope.querySelectorAll(selector));
}

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** 转义所有用户 / 模型文本，插入 HTML 前必须使用 */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

/** HTML 字符串 → 单个元素节点（若传入节点则原样返回） */
export function el(html) {
  if (typeof Node !== 'undefined' && html instanceof Node) return html;
  if (typeof document === 'undefined') return null;
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html === null || html === undefined ? '' : html).trim();
  return tpl.content.firstElementChild;
}

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 2025-01-02（withTime 时追加 HH:mm）；空或非法值返回 '' */
export function fmtDate(iso, withTime = false) {
  const d = toDate(iso);
  if (!d) return '';
  const base = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  if (!withTime) return base;
  return `${base} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 2025-01-02 14:30 */
export function fmtDateTime(iso) {
  return fmtDate(iso, true);
}

/** 中文相对时间：刚刚 / 5 分钟前 / 3 小时前 / 昨天 / 3 天前 / 2025-01-02 */
export function formatRelative(iso) {
  const d = toDate(iso);
  if (!d) return '';
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  const abs = Math.abs(diff);
  const future = diff < 0;

  if (!future) {
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 60 * 60 * 1000) return `${Math.floor(diff / (60 * 1000))} 分钟前`;
    if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / (60 * 60 * 1000))} 小时前`;
  }

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfThat = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfThat) / (24 * 60 * 60 * 1000));

  if (!future) {
    if (dayDiff === 1) return '昨天';
    if (dayDiff > 1 && dayDiff < 7) return `${dayDiff} 天前`;
    return fmtDate(iso);
  }

  // 未来时间
  if (abs < 60 * 60 * 1000) return `${Math.max(1, Math.floor(abs / (60 * 1000)))} 分钟后`;
  if (abs < 24 * 60 * 60 * 1000) return `${Math.floor(abs / (60 * 60 * 1000))} 小时后`;
  if (dayDiff < 0 && dayDiff > -7) return `${Math.abs(dayDiff)} 天后`;
  return fmtDate(iso);
}

export default { $, $$, escapeHtml, el, fmtDate, fmtDateTime, formatRelative };

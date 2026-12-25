// JobFlow — 作品链接编辑弹层内部组件（G1 独占模块）
// 命名导出 mountLinkEditor(container, { content, itemId, onChange, onClose }) -> destroy()
// 复用 W6 web/lib/resume-links.js 的校验与增改删工具，不重复实现底层逻辑；
// 样式完全限定在 .jf-link-editor-root 内部，不污染宿主页面；默认仅保存链接，不请求仓库、不虚构贡献。

import {
  LINK_TYPE_LABELS,
  LINK_TYPE_OPTIONS,
  LINK_LIMITS,
  LINK_ERROR_CODES,
  defaultLabelForType,
  isSafeHttpUrl,
  normalizeLinks,
  createLink,
  updateLink,
  removeLink,
  groupLinksByProject,
} from './resume-links.js'

const mountedDestroyMap = new WeakMap()
let editorSeq = 0

const ICON_LINK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1-1"/></svg>'
const ICON_CLOSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
const ICON_EXTERNAL = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>'

const SCOPED_STYLE_TEXT = `
.jf-link-editor-root,
.jf-link-editor-root *,
.jf-link-editor-root *::before,
.jf-link-editor-root *::after {
  box-sizing: border-box;
}

.jf-link-editor-root {
  width: min(540px, 100%);
  max-width: 100%;
  margin: 0 auto;
  background: var(--c-surface, #ffffff);
  color: var(--c-text, #2f2621);
  border: 1px solid var(--c-border, #f2e4da);
  border-radius: 16px;
  box-shadow: 0 20px 56px rgba(70, 40, 20, 0.22);
  font-family: var(--font-sans, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif);
  font-size: 14px;
  line-height: 1.55;
  display: flex;
  flex-direction: column;
  max-height: min(86vh, 720px);
  overflow: hidden;
  outline: none;
}

.jf-link-editor-root .jf-le-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px 12px;
  background: linear-gradient(180deg, var(--c-bg, #fffaf6) 0%, #ffffff 100%);
  border-bottom: 1px solid var(--c-border, #f2e4da);
  flex: 0 0 auto;
}

.jf-link-editor-root .jf-le-head-main {
  min-width: 0;
  flex: 1 1 auto;
}

.jf-link-editor-root .jf-le-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.jf-link-editor-root .jf-le-icon-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  background: rgba(34, 63, 114, 0.09);
  color: #223F72;
  flex: 0 0 auto;
}

.jf-link-editor-root .jf-le-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: #223F72;
  line-height: 1.3;
}

.jf-link-editor-root .jf-le-project-chip {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--c-primary-weak, #fff0e8);
  color: var(--c-primary-strong, #e9612c);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.jf-link-editor-root .jf-le-subtitle {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--c-muted, #8a7a70);
  line-height: 1.5;
}

.jf-link-editor-root .jf-le-close {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 9px;
  background: #fbf1ea;
  color: #7c5e4e;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex: 0 0 auto;
  transition: background 0.15s ease, color 0.15s ease;
}

.jf-link-editor-root .jf-le-close:hover {
  background: #ffe4d5;
  color: var(--c-primary-strong, #e9612c);
}

.jf-link-editor-root .jf-le-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 14px 20px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  background: #ffffff;
}

.jf-link-editor-root .jf-le-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}

.jf-link-editor-root .jf-le-section-title {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  color: #223F72;
}

.jf-link-editor-root .jf-le-count-hint {
  font-size: 12px;
  color: var(--c-muted, #8a7a70);
}

.jf-link-editor-root .jf-le-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.jf-link-editor-root .jf-le-empty {
  margin: 0;
  padding: 14px 14px;
  border: 1px dashed #ecd9cc;
  border-radius: 11px;
  background: var(--c-bg, #fffaf6);
  color: var(--c-muted, #8a7a70);
  font-size: 12.5px;
  line-height: 1.55;
  text-align: center;
}

.jf-link-editor-root .jf-le-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid #f0dfd4;
  border-radius: 11px;
  background: var(--c-bg, #fffaf6);
  transition: border-color 0.15s ease, background 0.15s ease;
  min-width: 0;
}

.jf-link-editor-root .jf-le-item.is-editing {
  border-color: var(--c-primary, #ff7a45);
  background: #fff4ec;
  box-shadow: 0 0 0 2px rgba(255, 122, 69, 0.14);
}

.jf-link-editor-root .jf-le-item-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.jf-link-editor-root .jf-le-item-top {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}

.jf-link-editor-root .jf-le-type-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  background: rgba(34, 63, 114, 0.1);
  color: #223F72;
  white-space: nowrap;
  flex: 0 0 auto;
}

.jf-link-editor-root .jf-le-type-tag[data-type="demo"] {
  background: var(--c-primary-weak, #fff0e8);
  color: var(--c-primary-strong, #e9612c);
}

.jf-link-editor-root .jf-le-type-tag[data-type="portfolio"] {
  background: #eaf2fd;
  color: #223F72;
}

.jf-link-editor-root .jf-le-type-tag[data-type="custom"] {
  background: #f4ece7;
  color: #6b564a;
}

.jf-link-editor-root .jf-le-item-label {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--c-text, #2f2621);
  overflow-wrap: anywhere;
  word-break: break-word;
}

.jf-link-editor-root .jf-le-item-project {
  font-size: 11.5px;
  color: var(--c-muted, #8a7a70);
  overflow-wrap: anywhere;
}

.jf-link-editor-root .jf-le-item-url {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  font-size: 12px;
  color: #223F72;
  text-decoration: none;
  overflow-wrap: anywhere;
  word-break: break-all;
}

.jf-link-editor-root .jf-le-item-url:hover {
  color: var(--c-primary-strong, #e9612c);
  text-decoration: underline;
}

.jf-link-editor-root .jf-le-item-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}

.jf-link-editor-root .jf-le-form-card {
  padding: 13px 14px;
  border: 1px solid #f0dfd4;
  border-radius: 12px;
  background: var(--c-bg, #fffaf6);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.jf-link-editor-root .jf-le-form-card.is-editing {
  border-color: rgba(255, 122, 69, 0.55);
  background: #fff7f1;
}

.jf-link-editor-root .jf-le-form-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.jf-link-editor-root .jf-le-form-title {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  color: #223F72;
}

.jf-link-editor-root .jf-le-form-grid {
  display: grid;
  grid-template-columns: minmax(120px, 0.85fr) minmax(0, 1.35fr);
  gap: 10px;
}

.jf-link-editor-root .jf-le-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.jf-link-editor-root .jf-le-field-full {
  grid-column: 1 / -1;
}

.jf-link-editor-root .jf-le-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: #5f5047;
}

.jf-link-editor-root .jf-le-req {
  font-size: 11px;
  font-weight: 600;
  color: var(--c-muted, #8a7a70);
}

.jf-link-editor-root .jf-le-req.is-required {
  color: var(--c-primary-strong, #e9612c);
}

.jf-link-editor-root .jf-le-input,
.jf-link-editor-root .jf-le-select {
  width: 100%;
  min-width: 0;
  padding: 8px 11px;
  font-family: inherit;
  font-size: 13.5px;
  line-height: 1.4;
  color: var(--c-text, #2f2621);
  background: #ffffff;
  border: 1px solid #ead9cd;
  border-radius: 9px;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.jf-link-editor-root .jf-le-input::placeholder {
  color: #b7a69b;
}

.jf-link-editor-root .jf-le-input:hover,
.jf-link-editor-root .jf-le-select:hover {
  border-color: #efcab4;
}

.jf-link-editor-root .jf-le-input:focus,
.jf-link-editor-root .jf-le-select:focus {
  border-color: var(--c-primary, #ff7a45);
  box-shadow: 0 0 0 3px rgba(255, 122, 69, 0.16);
}

.jf-link-editor-root .jf-le-input[aria-invalid="true"],
.jf-link-editor-root .jf-le-select[aria-invalid="true"] {
  border-color: var(--c-danger, #d64545);
  background: #fffafa;
  box-shadow: 0 0 0 3px rgba(214, 69, 69, 0.12);
}

.jf-link-editor-root .jf-le-select {
  appearance: none;
  -webkit-appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23223F72' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 10px center;
  background-size: 12px;
  padding-right: 28px;
}

.jf-link-editor-root .jf-le-error {
  margin: 0;
  padding: 8px 11px;
  border-radius: 9px;
  border: 1px solid #f4c6c2;
  background: var(--c-danger-weak, #fdecec);
  color: #b33434;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.jf-link-editor-root .jf-le-error[hidden] {
  display: none;
}

.jf-link-editor-root .jf-le-form-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}

.jf-link-editor-root .jf-le-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 34px;
  padding: 6px 13px;
  border-radius: 9px;
  border: 1px solid var(--c-border, #f2e4da);
  background: #ffffff;
  color: var(--c-text, #2f2621);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.25;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}

.jf-link-editor-root .jf-le-btn:hover {
  border-color: #f0c9b4;
  background: #fff7f1;
}

.jf-link-editor-root .jf-le-btn:focus-visible,
.jf-link-editor-root .jf-le-close:focus-visible,
.jf-link-editor-root .jf-le-item-url:focus-visible {
  outline: 2px solid var(--c-primary, #ff7a45);
  outline-offset: 2px;
}

.jf-link-editor-root .jf-le-btn-sm {
  min-height: 28px;
  padding: 4px 9px;
  font-size: 12px;
  border-radius: 8px;
}

.jf-link-editor-root .jf-le-btn-primary {
  background: linear-gradient(135deg, #ff8d5c 0%, #ff7a45 55%, #f66a34 100%);
  border-color: transparent;
  color: #ffffff;
  box-shadow: 0 4px 12px rgba(255, 122, 69, 0.25);
}

.jf-link-editor-root .jf-le-btn-primary:hover {
  background: linear-gradient(135deg, #ff9a6e 0%, #ff8150 55%, #fa723b 100%);
  border-color: transparent;
  color: #ffffff;
}

.jf-link-editor-root .jf-le-btn-secondary {
  background: rgba(34, 63, 114, 0.08);
  border-color: rgba(34, 63, 114, 0.22);
  color: #223F72;
}

.jf-link-editor-root .jf-le-btn-secondary:hover {
  background: rgba(34, 63, 114, 0.14);
  border-color: rgba(34, 63, 114, 0.34);
  color: #19315c;
}

.jf-link-editor-root .jf-le-btn-ghost {
  background: transparent;
  border-color: transparent;
  color: #6b584d;
}

.jf-link-editor-root .jf-le-btn-ghost:hover {
  background: var(--c-primary-weak, #fff0e8);
  border-color: transparent;
  color: var(--c-primary-strong, #e9612c);
}

.jf-link-editor-root .jf-le-btn-danger {
  background: #ffffff;
  border-color: #f3c9c9;
  color: var(--c-danger, #d64545);
}

.jf-link-editor-root .jf-le-btn-danger:hover {
  background: var(--c-danger-weak, #fdecec);
  border-color: #e8aaaa;
  color: #b33434;
}

.jf-link-editor-root .jf-le-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 12px 20px 14px;
  background: var(--c-bg, #fffaf6);
  border-top: 1px solid var(--c-border, #f2e4da);
  flex: 0 0 auto;
}

.jf-link-editor-root .jf-le-foot-meta {
  font-size: 12px;
  color: var(--c-muted, #8a7a70);
  min-width: 0;
  overflow-wrap: anywhere;
}

.jf-link-editor-root .jf-le-foot-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex-wrap: wrap;
}

@media (max-width: 480px) {
  .jf-link-editor-root {
    border-radius: 13px;
    max-height: 90vh;
  }

  .jf-link-editor-root .jf-le-head {
    padding: 12px 14px 10px;
  }

  .jf-link-editor-root .jf-le-body {
    padding: 12px 14px;
    gap: 12px;
  }

  .jf-link-editor-root .jf-le-form-grid {
    grid-template-columns: 1fr;
  }

  .jf-link-editor-root .jf-le-item {
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
  }

  .jf-link-editor-root .jf-le-form-card {
    padding: 10px 12px;
    gap: 8px;
  }

  .jf-link-editor-root .jf-le-item-actions {
    width: 100%;
    justify-content: flex-end;
  }

  .jf-link-editor-root .jf-le-foot {
    padding: 10px 14px 12px;
  }

  .jf-link-editor-root .jf-le-foot-actions {
    width: 100%;
    justify-content: flex-end;
  }

  .jf-link-editor-root .jf-le-btn {
    min-height: 36px;
  }
}
`

function cleanText(value) {
  return value === null || value === undefined
    ? ''
    : String(value).replace(/\r\n?/g, ' ').replace(/\s+/g, ' ').trim()
}

function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function cloneLinks(list) {
  return (Array.isArray(list) ? list : []).map((item) => ({ ...item }))
}

function collectLinkableItems(content) {
  const src = content && typeof content === 'object' ? content : {}
  const out = []
  const seen = new Set()
  const push = (item, kindLabel) => {
    if (!item || typeof item !== 'object') return
    const id = cleanText(item.id)
    if (!id || seen.has(id)) return
    seen.add(id)
    const title = cleanText(item.title || item.org || item.role || '') || '未命名经历'
    out.push({ id, title, type: cleanText(item.type) || kindLabel })
  }
  const items = Array.isArray(src.items) ? src.items : []
  for (const item of items) {
    if (item && item.type === 'project') push(item, 'project')
  }
  for (const item of items) {
    if (item && item.type !== 'project') push(item, cleanText(item.type) || 'experience')
  }
  const customSections = Array.isArray(src.customSections) ? src.customSections : []
  for (const sec of customSections) {
    if (!sec || typeof sec !== 'object' || sec.kind !== 'entries') continue
    const secItems = Array.isArray(sec.items) ? sec.items : []
    for (const item of secItems) push(item, 'custom')
  }
  return out
}

function resolveTargetItem(content, itemId) {
  const id = cleanText(itemId)
  if (!id) return { itemId: '', title: '', type: '', found: false }
  const candidates = collectLinkableItems(content)
  const hit = candidates.find((it) => it.id === id)
  if (hit) return { itemId: hit.id, title: hit.title, type: hit.type, found: true }
  return { itemId: id, title: '', type: '', found: false }
}

function labelPlaceholderForType(type) {
  if (type === 'custom') return '必填，例如：案例复盘、设计稿、作品文档'
  const def = defaultLabelForType(type) || '链接'
  return `留空默认显示「${def}」`
}

function shortenDisplayUrl(url) {
  const clean = cleanText(url).replace(/^https?:\/\//i, '')
  return clean.length <= 56 ? clean : `${clean.slice(0, 53)}…`
}

/**
 * 挂载作品链接编辑器到 W1 传入的独立弹层容器内。
 *
 * @param {HTMLElement} container W1 创建的空弹层容器
 * @param {object} [options]
 * @param {object} [options.content] 当前简历草稿 content（只读，绝不原地修改）
 * @param {string} [options.itemId] 当前关联经历/项目条目 ID（缺省时管理全部/通用链接）
 * @param {(nextLinks: Array<object>) => void} [options.onChange] 确认变更回调，传入更新后的完整 content.links 数组
 * @param {() => void} [options.onClose] 取消/关闭回调
 * @returns {() => void} 清理销毁函数（幂等）
 */
export function mountLinkEditor(container, options = {}) {
  if (!container || typeof container !== 'object' || typeof container.appendChild !== 'function') {
    return () => {}
  }

  const prevDestroy = mountedDestroyMap.get(container)
  if (typeof prevDestroy === 'function') {
    try { prevDestroy() } catch { /* ignore */ }
  }

  const opts = options && typeof options === 'object' ? options : {}
  const content = opts.content && typeof opts.content === 'object' ? opts.content : {}
  const targetInfo = resolveTargetItem(content, opts.itemId)
  const scopedItemId = targetInfo.itemId
  const onChange = typeof opts.onChange === 'function' ? opts.onChange : null
  const onClose = typeof opts.onClose === 'function' ? opts.onClose : null
  const linkableItems = collectLinkableItems(content)
  const itemTitleById = new Map(linkableItems.map((it) => [it.id, it.title]))

  const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null)
  if (!doc) return () => {}

  editorSeq += 1
  const uidPrefix = `jf-le-${editorSeq}`
  const previousFocus = doc.activeElement || null

  // 以 W6 normalizeLinks 初始化工作副本，绝不原地修改传入的 content.links
  let workingLinks = normalizeLinks(content.links)
  let editingId = null
  let lastType = 'github'
  let destroyed = false
  let dirty = false

  function getMatchedIdsForCurrentItem() {
    if (!scopedItemId) return new Set()
    const grouping = groupLinksByProject(workingLinks, content)
    const matched = Array.isArray(grouping.byItemId && grouping.byItemId[scopedItemId])
      ? grouping.byItemId[scopedItemId]
      : []
    return new Set(matched.map((l) => l.id))
  }

  function getVisibleLinks() {
    if (!scopedItemId) return workingLinks.slice()
    const matchedIds = getMatchedIdsForCurrentItem()
    return workingLinks.filter((link) => {
      if (link.itemId) return link.itemId === scopedItemId
      return matchedIds.has(link.id)
    })
  }

  // 构建容器内部 DOM（样式局部作用域于 .jf-link-editor-root）
  const root = doc.createElement('div')
  root.className = 'jf-link-editor-root'
  root.setAttribute('data-jf-link-editor', '1')
  root.setAttribute('data-testid', 'link-editor')
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-labelledby', `${uidPrefix}-title`)
  root.tabIndex = -1

  const styleEl = doc.createElement('style')
  styleEl.setAttribute('data-jf-link-editor-style', '1')
  styleEl.textContent = SCOPED_STYLE_TEXT
  root.appendChild(styleEl)

  const headerProjectLabel = scopedItemId
    ? (targetInfo.title || '当前经历')
    : '通用作品链接'

  const typeOptionsHtml = LINK_TYPE_OPTIONS.map((opt) => (
    `<option value="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</option>`
  )).join('')

  const itemSelectHtml = !scopedItemId
    ? `<div class="jf-le-field jf-le-field-full">
        <label class="jf-le-label" for="${uidPrefix}-item">
          <span>关联经历</span>
          <span class="jf-le-req">选填</span>
        </label>
        <select class="jf-le-select" id="${uidPrefix}-item" name="targetItemId" data-testid="link-item-select">
          <option value="">不关联具体经历（归入作品链接）</option>
          ${linkableItems.map((it) => `<option value="${escapeHtml(it.id)}">${escapeHtml(it.title)}</option>`).join('')}
        </select>
      </div>`
    : ''

  const shell = doc.createElement('div')
  shell.style.display = 'contents'
  shell.innerHTML = `
    <div class="jf-le-head">
      <div class="jf-le-head-main">
        <div class="jf-le-title-row">
          <span class="jf-le-icon-badge">${ICON_LINK}</span>
          <h3 class="jf-le-title" id="${uidPrefix}-title">作品链接</h3>
          <span class="jf-le-project-chip" data-testid="link-editor-project">${escapeHtml(headerProjectLabel)}</span>
        </div>
        <p class="jf-le-subtitle">仅保存填写的作品链接，不读取代码仓库，不自动生成或虚构项目内容。按 Esc 可取消关闭。</p>
      </div>
      <button type="button" class="jf-le-close" aria-label="关闭" title="关闭（Esc）" data-testid="link-editor-close">
        ${ICON_CLOSE}
      </button>
    </div>

    <div class="jf-le-body">
      <section class="jf-le-list-section" aria-label="已添加的作品链接">
        <div class="jf-le-section-head">
          <h4 class="jf-le-section-title">${scopedItemId ? '当前经历链接' : '全部作品链接'}</h4>
          <span class="jf-le-count-hint" data-testid="link-editor-count"></span>
        </div>
        <ul class="jf-le-list" data-testid="link-editor-list"></ul>
      </section>

      <form class="jf-le-form-card" novalidate data-testid="link-editor-form">
        <div class="jf-le-form-head">
          <h4 class="jf-le-form-title" data-testid="link-form-heading">添加作品链接</h4>
        </div>
        <div class="jf-le-form-grid">
          <div class="jf-le-field">
            <label class="jf-le-label" for="${uidPrefix}-type">
              <span>链接类型</span>
              <span class="jf-le-req is-required">必选</span>
            </label>
            <select class="jf-le-select" id="${uidPrefix}-type" name="type" data-testid="link-type">
              ${typeOptionsHtml}
            </select>
          </div>
          <div class="jf-le-field">
            <label class="jf-le-label" for="${uidPrefix}-label">
              <span>展示标签</span>
              <span class="jf-le-req" data-testid="link-label-req">选填</span>
            </label>
            <input
              class="jf-le-input"
              id="${uidPrefix}-label"
              name="label"
              type="text"
              maxlength="${LINK_LIMITS.labelMaxLength}"
              autocomplete="off"
              placeholder="${escapeHtml(labelPlaceholderForType('github'))}"
              data-testid="link-label"
            >
          </div>
          <div class="jf-le-field jf-le-field-full">
            <label class="jf-le-label" for="${uidPrefix}-url">
              <span>链接地址</span>
              <span class="jf-le-req is-required">仅支持 http(s)://</span>
            </label>
            <input
              class="jf-le-input"
              id="${uidPrefix}-url"
              name="url"
              type="text"
              inputmode="url"
              autocomplete="off"
              spellcheck="false"
              placeholder="https://github.com/example/project"
              data-testid="link-url"
            >
          </div>
          ${itemSelectHtml}
        </div>

        <p class="jf-le-error" role="alert" aria-live="assertive" hidden data-testid="link-editor-error"></p>

        <div class="jf-le-form-actions">
          <button type="button" class="jf-le-btn jf-le-btn-ghost" hidden data-testid="link-form-cancel-edit">取消编辑</button>
          <button type="submit" class="jf-le-btn jf-le-btn-secondary" data-testid="link-form-submit">添加到列表</button>
        </div>
      </form>
    </div>

    <div class="jf-le-foot">
      <span class="jf-le-foot-meta" data-testid="link-editor-foot-meta"></span>
      <div class="jf-le-foot-actions">
        <button type="button" class="jf-le-btn jf-le-btn-ghost" data-testid="link-editor-cancel">取消</button>
        <button type="button" class="jf-le-btn jf-le-btn-primary" data-testid="link-editor-confirm">确认保存</button>
      </div>
    </div>
  `
  root.appendChild(shell)

  const closeBtn = root.querySelector('[data-testid="link-editor-close"]')
  const countEl = root.querySelector('[data-testid="link-editor-count"]')
  const listEl = root.querySelector('[data-testid="link-editor-list"]')
  const formEl = root.querySelector('[data-testid="link-editor-form"]')
  const formHeadingEl = root.querySelector('[data-testid="link-form-heading"]')
  const typeSelect = root.querySelector('[data-testid="link-type"]')
  const labelInput = root.querySelector('[data-testid="link-label"]')
  const labelReqEl = root.querySelector('[data-testid="link-label-req"]')
  const urlInput = root.querySelector('[data-testid="link-url"]')
  const itemSelect = root.querySelector('[data-testid="link-item-select"]')
  const errorEl = root.querySelector('[data-testid="link-editor-error"]')
  const cancelEditBtn = root.querySelector('[data-testid="link-form-cancel-edit"]')
  const submitBtn = root.querySelector('[data-testid="link-form-submit"]')
  const footMetaEl = root.querySelector('[data-testid="link-editor-foot-meta"]')
  const cancelBtn = root.querySelector('[data-testid="link-editor-cancel"]')
  const confirmBtn = root.querySelector('[data-testid="link-editor-confirm"]')

  function clearError() {
    errorEl.hidden = true
    errorEl.textContent = ''
    errorEl.removeAttribute('data-error-code')
    typeSelect.removeAttribute('aria-invalid')
    labelInput.removeAttribute('aria-invalid')
    urlInput.removeAttribute('aria-invalid')
  }

  function showError(message, code) {
    errorEl.textContent = message || '链接信息有误，请检查后重试'
    if (code) errorEl.setAttribute('data-error-code', code)
    else errorEl.removeAttribute('data-error-code')
    errorEl.hidden = false

    typeSelect.removeAttribute('aria-invalid')
    labelInput.removeAttribute('aria-invalid')
    urlInput.removeAttribute('aria-invalid')

    let focusTarget = urlInput
    if (code === LINK_ERROR_CODES.LABEL_REQUIRED) {
      labelInput.setAttribute('aria-invalid', 'true')
      focusTarget = labelInput
    } else if (code === LINK_ERROR_CODES.INVALID_TYPE) {
      typeSelect.setAttribute('aria-invalid', 'true')
      focusTarget = typeSelect
    } else {
      urlInput.setAttribute('aria-invalid', 'true')
      focusTarget = urlInput
    }
    try { focusTarget.focus({ preventScroll: true }) } catch { /* ignore */ }
    try { errorEl.scrollIntoView({ block: 'nearest' }) } catch { /* ignore */ }
  }

  function syncTypeUi(nextType) {
    const isCustom = nextType === 'custom'
    labelReqEl.textContent = isCustom ? '必填' : '选填'
    labelReqEl.classList.toggle('is-required', isCustom)
    labelInput.placeholder = labelPlaceholderForType(nextType)
    if (nextType === 'github') urlInput.placeholder = 'https://github.com/example/project'
    else if (nextType === 'demo') urlInput.placeholder = 'https://demo.example.com/project'
    else if (nextType === 'portfolio') urlInput.placeholder = 'https://portfolio.example.com'
    else urlInput.placeholder = 'https://example.com/work'
  }

  function resetForm({ keepFocus = false } = {}) {
    editingId = null
    lastType = 'github'
    typeSelect.value = 'github'
    labelInput.value = ''
    urlInput.value = ''
    if (itemSelect) itemSelect.value = ''
    formEl.classList.remove('is-editing')
    formHeadingEl.textContent = '添加作品链接'
    submitBtn.textContent = '添加到列表'
    cancelEditBtn.hidden = true
    syncTypeUi('github')
    clearError()
    renderList()
    if (keepFocus) {
      try { urlInput.focus({ preventScroll: true }) } catch { /* ignore */ }
    }
  }

  function startEdit(linkId) {
    const target = workingLinks.find((item) => item.id === linkId)
    if (!target) return
    editingId = target.id
    lastType = target.type || 'custom'
    typeSelect.value = lastType
    labelInput.value = target.label || ''
    urlInput.value = target.url || ''
    if (itemSelect) itemSelect.value = target.itemId || ''
    formEl.classList.add('is-editing')
    formHeadingEl.textContent = '编辑作品链接'
    submitBtn.textContent = '更新此条'
    cancelEditBtn.hidden = false
    syncTypeUi(lastType)
    clearError()
    renderList()
    try { urlInput.focus({ preventScroll: true }) } catch { /* ignore */ }
  }

  function resolveFormLinkTarget() {
    if (scopedItemId) {
      return {
        itemId: scopedItemId,
        projectTitle: targetInfo.title || '',
      }
    }
    const chosenId = itemSelect ? cleanText(itemSelect.value) : ''
    return {
      itemId: chosenId,
      projectTitle: chosenId ? (itemTitleById.get(chosenId) || '') : '',
    }
  }

  function commitForm() {
    clearError()
    const type = cleanText(typeSelect.value).toLowerCase()
    const label = labelInput.value
    const url = urlInput.value
    const target = resolveFormLinkTarget()

    if (editingId) {
      const current = workingLinks.find((item) => item.id === editingId)
      const patch = {
        type,
        label,
        url,
        itemId: target.itemId,
        projectTitle: target.projectTitle || (current ? current.projectTitle : ''),
      }
      const res = updateLink(workingLinks, editingId, patch)
      if (!res.ok) {
        showError(res.message, res.code)
        return false
      }
      workingLinks = res.links
      dirty = true
      resetForm({ keepFocus: true })
      return true
    }

    const res = createLink({
      type,
      label,
      url,
      itemId: target.itemId,
      projectTitle: target.projectTitle,
    }, workingLinks)
    if (!res.ok) {
      showError(res.message, res.code)
      return false
    }
    workingLinks = [...workingLinks, res.link]
    dirty = true
    resetForm({ keepFocus: true })
    return true
  }

  function handleDelete(linkId) {
    const res = removeLink(workingLinks, linkId)
    if (!res.ok) {
      showError(res.message, res.code)
      return
    }
    workingLinks = res.links
    dirty = true
    if (editingId === linkId) {
      resetForm()
    } else {
      clearError()
      renderList()
    }
  }

  function renderList() {
    const visible = getVisibleLinks()
    const otherCount = workingLinks.length - visible.length
    countEl.textContent = `${visible.length} 条`
    if (scopedItemId && otherCount > 0) {
      footMetaEl.textContent = `${dirty ? '有待确认变更 · ' : ''}其他经历另有 ${otherCount} 条链接，保存时自动保留`
    } else if (dirty) {
      footMetaEl.textContent = `当前共 ${workingLinks.length} 条链接，点击「确认保存」生效`
    } else {
      footMetaEl.textContent = `当前共 ${workingLinks.length} 条链接`
    }

    listEl.textContent = ''
    if (!visible.length) {
      const emptyLi = doc.createElement('li')
      emptyLi.className = 'jf-le-empty'
      emptyLi.setAttribute('data-testid', 'link-editor-empty')
      emptyLi.textContent = scopedItemId
        ? '当前经历暂无作品链接，可在下方添加 GitHub、在线演示、作品集或自定义链接。'
        : '暂无作品链接，可在下方添加 GitHub、在线演示、作品集或自定义链接。'
      listEl.appendChild(emptyLi)
      return
    }

    for (const link of visible) {
      const li = doc.createElement('li')
      li.className = `jf-le-item${editingId === link.id ? ' is-editing' : ''}`
      li.setAttribute('data-link-id', link.id)
      li.setAttribute('data-testid', 'link-editor-item')

      const main = doc.createElement('div')
      main.className = 'jf-le-item-main'

      const top = doc.createElement('div')
      top.className = 'jf-le-item-top'

      const tag = doc.createElement('span')
      tag.className = 'jf-le-type-tag'
      tag.setAttribute('data-type', link.type)
      tag.textContent = LINK_TYPE_LABELS[link.type] || '自定义'

      const labelEl = doc.createElement('span')
      labelEl.className = 'jf-le-item-label'
      labelEl.textContent = link.label
      top.append(tag, labelEl)

      if (!scopedItemId) {
        const assocTitle = (link.itemId && itemTitleById.get(link.itemId)) || link.projectTitle
        if (assocTitle) {
          const projEl = doc.createElement('span')
          projEl.className = 'jf-le-item-project'
          projEl.textContent = `· ${assocTitle}`
          top.appendChild(projEl)
        }
      }

      main.appendChild(top)

      if (isSafeHttpUrl(link.url)) {
        const anchor = doc.createElement('a')
        anchor.className = 'jf-le-item-url'
        anchor.href = link.url
        anchor.target = '_blank'
        anchor.rel = 'noopener noreferrer'
        anchor.title = link.url
        anchor.textContent = shortenDisplayUrl(link.url)
        const iconSpan = doc.createElement('span')
        iconSpan.innerHTML = ICON_EXTERNAL
        anchor.appendChild(iconSpan)
        main.appendChild(anchor)
      }

      const actions = doc.createElement('div')
      actions.className = 'jf-le-item-actions'

      const editBtn = doc.createElement('button')
      editBtn.type = 'button'
      editBtn.className = 'jf-le-btn jf-le-btn-sm jf-le-btn-secondary'
      editBtn.textContent = editingId === link.id ? '编辑中' : '编辑'
      editBtn.setAttribute('data-action', 'edit')
      editBtn.setAttribute('data-link-id', link.id)
      editBtn.setAttribute('data-testid', 'link-item-edit')

      const delBtn = doc.createElement('button')
      delBtn.type = 'button'
      delBtn.className = 'jf-le-btn jf-le-btn-sm jf-le-btn-danger'
      delBtn.textContent = '删除'
      delBtn.setAttribute('data-action', 'delete')
      delBtn.setAttribute('data-link-id', link.id)
      delBtn.setAttribute('data-testid', 'link-item-delete')

      actions.append(editBtn, delBtn)
      li.append(main, actions)
      listEl.appendChild(li)
    }
  }

  function triggerCancel() {
    if (destroyed) return
    if (onClose) onClose()
  }

  function triggerConfirm() {
    if (destroyed) return
    const hasPendingInput = Boolean(
      editingId !== null
      || urlInput.value.trim() !== ''
      || labelInput.value.trim() !== ''
    )
    if (hasPendingInput) {
      const ok = commitForm()
      if (!ok) return
    }
    const nextLinks = cloneLinks(workingLinks)
    if (onChange) onChange(nextLinks)
  }

  function onTypeChange() {
    const nextType = cleanText(typeSelect.value).toLowerCase() || 'github'
    const prevDefault = defaultLabelForType(lastType)
    const curLabel = cleanText(labelInput.value)
    if (prevDefault && curLabel === prevDefault) {
      labelInput.value = ''
    }
    lastType = nextType
    syncTypeUi(nextType)
    clearError()
  }

  function onCancelEdit() {
    if (!destroyed) resetForm({ keepFocus: true })
  }

  function onFieldInput() {
    if (!errorEl.hidden) clearError()
  }

  function onFormSubmit(event) {
    event.preventDefault()
    if (destroyed) return
    commitForm()
  }

  function onListClick(event) {
    if (destroyed) return
    const btn = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('button[data-action]')
      : null
    if (!btn || !listEl.contains(btn)) return
    const action = btn.getAttribute('data-action')
    const id = btn.getAttribute('data-link-id')
    if (!id) return
    if (action === 'edit') startEdit(id)
    else if (action === 'delete') handleDelete(id)
  }

  function onKeyDown(event) {
    if (destroyed) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      triggerCancel()
    }
  }

  typeSelect.addEventListener('change', onTypeChange)
  labelInput.addEventListener('input', onFieldInput)
  urlInput.addEventListener('input', onFieldInput)
  formEl.addEventListener('submit', onFormSubmit)
  listEl.addEventListener('click', onListClick)
  cancelEditBtn.addEventListener('click', onCancelEdit)
  closeBtn.addEventListener('click', triggerCancel)
  cancelBtn.addEventListener('click', triggerCancel)
  confirmBtn.addEventListener('click', triggerConfirm)
  doc.addEventListener('keydown', onKeyDown, true)

  container.textContent = ''
  container.appendChild(root)
  syncTypeUi('github')
  renderList()

  try {
    urlInput.focus({ preventScroll: true })
  } catch { /* ignore */ }

  function destroy() {
    if (destroyed) return
    destroyed = true
    doc.removeEventListener('keydown', onKeyDown, true)
    typeSelect.removeEventListener('change', onTypeChange)
    labelInput.removeEventListener('input', onFieldInput)
    urlInput.removeEventListener('input', onFieldInput)
    formEl.removeEventListener('submit', onFormSubmit)
    listEl.removeEventListener('click', onListClick)
    cancelEditBtn.removeEventListener('click', onCancelEdit)
    closeBtn.removeEventListener('click', triggerCancel)
    cancelBtn.removeEventListener('click', triggerCancel)
    confirmBtn.removeEventListener('click', triggerConfirm)

    const shouldRestoreFocus = Boolean(
      previousFocus
      && typeof previousFocus.focus === 'function'
      && doc.contains(previousFocus)
      && (!doc.activeElement || doc.activeElement === doc.body || container.contains(doc.activeElement))
    )

    if (root.parentNode === container) {
      container.removeChild(root)
    } else if (root.parentNode) {
      root.parentNode.removeChild(root)
    }
    if (mountedDestroyMap.get(container) === destroy) {
      mountedDestroyMap.delete(container)
    }

    if (shouldRestoreFocus) {
      try { previousFocus.focus({ preventScroll: true }) } catch { /* ignore */ }
    }
  }

  mountedDestroyMap.set(container, destroy)
  return destroy
}

export default {
  mountLinkEditor,
}

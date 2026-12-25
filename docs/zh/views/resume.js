// JobFlow — 简历中心：个人经历库、导入解析、简历版本、编辑、A4 预览与 AI 优化
import { escapeHtml, fmtDate } from '../lib/dom.js';
import { spinner } from '../lib/ui.js';
import {
  DEFAULT_LAYOUT,
  DEFAULT_PROFILE_PHOTO,
  DEFAULT_SECTION_ORDER,
  DEFAULT_SECTION_TITLES,
  LAYOUT_LIMITS,
  PHOTO_MAX_DATA_URL_LENGTH,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
  RESUME_SPACING_DEFAULT,
  autoFitLayoutForProfile,
  hasResumeContent,
  normalizeCustomFields,
  normalizeCustomSections,
  normalizeSkillLines,
  normalizeLayout,
  normalizeSectionOrder,
  normalizeSectionTitles,
  normalizePhoto,
  normalizeResumeSpacing,
} from '../lib/resume-layout.js';
import {
  buildEditorDisplay,
  buildInlineDisplay,
  buildPreviewDisplay,
  clearFormatRange,
  formatFlagsForRange,
  formatRuns,
  plainFromFormatting,
  previewDisplayRangeToRaw,
  rawRangeToPreviewDisplay,
  splitFormattedLine,
  toggleFormatRange,
  toggleRoleFormat,
} from '../lib/resume-format.js';
import { loadResumeDeps, loadLinkEditorModule } from '../lib/resume-ui-deps.js';
import {
  captureSelectionAnchor,
  buildScopeAnchor,
  formatScopeDescription,
  toCanonicalTargetId,
  toLegacyTargetId,
  describeCanonicalTarget,
} from '../lib/resume-ui-selection.js';
import {
  fetchSkillRecommendations,
  buildLocalS06Patch,
  SKILL_META,
  detectInstructionScopeMismatch,
  detectAdditionIntent,
} from '../lib/resume-ui-ai.js';
import {
  UI_ICONS,
  renderRecoveryBannerHtml,
  renderRevisionConflictHtml,
  renderAiPanelHtml,
  renderContextBarHtml,
  renderChangeAndDiffHtml,
  renderHistoryPanelHtml,
} from '../lib/resume-ui-panel.js';

let activeLinksMod = null;

function isSafeHttpUrlFallback(url) {
  const s = String(url || '').trim();
  if (!s || s.length > 2048 || /[\s\u0000-\u001f]/.test(s)) return false;
  return /^https?:\/\/[^/\s]+/i.test(s);
}

function normalizeClientLinks(list) {
  if (activeLinksMod && typeof activeLinksMod.normalizeLinks === 'function') {
    return activeLinksMod.normalizeLinks(list);
  }
  if (!Array.isArray(list)) return [];
  const defaultLabels = { github: 'GitHub', demo: '在线演示', portfolio: '作品集', custom: '' };
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const url = String(raw.url || '').trim();
    if (!isSafeHttpUrlFallback(url)) continue;
    const type = ['github', 'demo', 'portfolio', 'custom'].includes(raw.type) ? raw.type : 'custom';
    const label = String(raw.label || defaultLabels[type] || '').trim().slice(0, 60);
    if (!label) continue;
    const itemId = String(raw.itemId || '').trim().slice(0, 80);
    const projectTitle = String(raw.projectTitle || '').trim().slice(0, 100);
    const dedupeKey = `${itemId || `title:${projectTitle.toLowerCase()}`}|${url}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      id: String(raw.id || '').trim() || uid('lnk'),
      type,
      label,
      url,
      projectTitle,
      itemId,
    });
  }
  return out;
}

function renderFallbackLinksHtml(links, { title = '', mode = 'compact', unmatched = false } = {}) {
  const safe = normalizeClientLinks(links);
  if (!safe.length) return '';
  const anchors = safe.map((lnk) => (
    `<a class="resume-link" href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer" data-link-id="${escapeHtml(lnk.id)}" data-link-type="${escapeHtml(lnk.type)}" title="${escapeHtml(lnk.label)}">${escapeHtml(lnk.label)}</a>`
  )).join('<span class="resume-link-sep" aria-hidden="true"> · </span>');
  return `<div class="resume-links resume-links-${escapeHtml(mode)}" data-link-mode="${escapeHtml(mode)}"><div class="resume-link-group${unmatched ? ' resume-link-group-unmatched' : ''}">${title ? `<span class="resume-link-group-title">${escapeHtml(title)}</span>` : ''}<span class="resume-link-list">${anchors}</span></div></div>`;
}

function renderItemLinksPreviewHtml(content, itemId, { mode = 'compact', linksMod = activeLinksMod } = {}) {
  if (!itemId || !content || !Array.isArray(content.links) || !content.links.length) return '';
  if (linksMod && typeof linksMod.renderProjectLinksHtml === 'function') {
    return linksMod.renderProjectLinksHtml(content, itemId, { mode });
  }
  const matched = content.links.filter((l) => l && l.itemId === itemId);
  return renderFallbackLinksHtml(matched, { mode });
}

function renderUnmatchedLinksPreviewHtml(content, { mode = 'compact', linksMod = activeLinksMod } = {}) {
  if (!content || !Array.isArray(content.links) || !content.links.length) return '';
  if (linksMod && typeof linksMod.renderUnmatchedLinksHtml === 'function') {
    return linksMod.renderUnmatchedLinksHtml(content, { mode });
  }
  const projectIds = new Set([
    ...(content.items || []).filter((it) => it && it.type === 'project').map((it) => it.id),
    ...(content.customSections || []).filter((s) => s && s.kind === 'entries').flatMap((s) => (s.items || []).map((it) => it && it.id)),
  ].filter(Boolean));
  const unmatched = content.links.filter((l) => l && !projectIds.has(l.itemId));
  return renderFallbackLinksHtml(unmatched, { title: '作品链接', mode, unmatched: true });
}

const KIND_LABELS = { master: '主简历', optimized: '优化版', tailored: '定制版' };
const KIND_BADGE = { master: 'primary', optimized: 'success', tailored: 'info' };
const ITEM_TYPE_LABELS = { education: '教育', experience: '工作/实习', project: '项目' };
const ITEM_TYPE_FULL = { education: '教育经历', experience: '工作经历', project: '项目经历' };

let localSeq = 0;
function uid(prefix = 'item') {
  localSeq += 1;
  return `${prefix}_${Date.now().toString(36)}${localSeq}${Math.random().toString(36).slice(2, 5)}`;
}

function clone(v) {
  if (v === undefined || v === null) return v;
  if (typeof structuredClone === 'function') {
    try { return structuredClone(v); } catch { /* fall through */ }
  }
  return JSON.parse(JSON.stringify(v));
}

function splitList(value) {
  const out = [];
  const seen = new Set();
  for (const part of String(value === undefined || value === null ? '' : value).split(/[\n,，、;；|]+/)) {
    const s = part.trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function splitLines(value) {
  return String(value === undefined || value === null ? '' : value)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeClientProfile(input) {
  const p = input && typeof input === 'object' ? input : {};
  const b = p.basic && typeof p.basic === 'object' ? p.basic : {};
  const basic = {};
  for (const k of ['name', 'title', 'email', 'phone', 'location', 'summary']) {
    basic[k] = b[k] === undefined || b[k] === null ? '' : String(b[k]);
  }
  basic.photo = normalizePhoto(b.photo);
  const skills = Array.isArray(p.skills) ? p.skills.map(String).map((s) => s.trim()).filter(Boolean) : splitList(p.skills);
  const arr = Array.isArray(p.items) ? p.items : [];
  const items = arr.filter((it) => it && typeof it === 'object').map((it) => {
    const dash = String(it.dateDash ?? it.dateSeparator ?? '').trim();
    return {
      id: String(it.id || '') || uid('item'),
      type: ['education', 'experience', 'project'].includes(it.type) ? it.type : 'experience',
      title: String(it.title === undefined || it.title === null ? '' : it.title),
      org: String(it.org === undefined || it.org === null ? '' : it.org),
      role: String(it.role === undefined || it.role === null ? '' : it.role),
      start: String(it.start === undefined || it.start === null ? '' : it.start),
      end: String(it.end === undefined || it.end === null ? '' : it.end),
      ...(dash === '—' || dash === '–' || dash === '-' ? { dateDash: dash } : {}),
      bullets: Array.isArray(it.bullets) ? it.bullets.map(String).map((s) => s.trim()).filter(Boolean) : splitLines(it.bullets),
      tags: Array.isArray(it.tags) ? it.tags.map(String).map((s) => s.trim()).filter(Boolean) : splitList(it.tags),
    };
  });
  const customFields = normalizeCustomFields(p.customFields ?? p.extraFields ?? b.customFields);
  const customSections = normalizeCustomSections(p.customSections ?? p.extraSections);
  const sectionOrder = normalizeSectionOrder(p.sectionOrder, customSections);
  const sectionTitles = normalizeSectionTitles(p.sectionTitles, customSections);
  const skillLines = normalizeSkillLines(p.skillLines ?? p.skillRows);
  const links = normalizeClientLinks(p.links);
  return { basic, skills, skillLines, items, layout: normalizeLayout(p.layout), customFields, sectionOrder, sectionTitles, customSections, links };
}

function sectionLabel(section) {
  const s = String(section || '');
  if (s === 'summary') return '个人简介';
  if (s === 'skills') return '专业技能';
  if (s === 'items') return '经历条目';
  if (s === 'suggestions') return '补充建议';
  if (s === 'name') return '简历名称';
  if (s.startsWith('items·')) return `经历条目 · ${s.slice(6)}`;
  return s || '修改';
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

function photoFileAllowed(file) {
  const type = String((file && file.type) || '').toLowerCase();
  if (type) return PHOTO_TYPES.includes(type);
  return /\.(png|jpe?g|webp)$/i.test(String((file && file.name) || ''));
}

/** 校验 + 压缩证件照：居中裁切为 4:5，最大 480×600，输出 JPEG（质量 0.85）data URL */
function compressPhotoFile(file) {
  if (!file) return Promise.reject(new Error('请选择证件照文件'));
  if (file.size > PHOTO_MAX_BYTES) return Promise.reject(new Error('证件照文件过大（超过 2MB），请压缩后重新选择'));
  if (!photoFileAllowed(file)) return Promise.reject(new Error('仅支持 JPG / PNG / WebP 格式的证件照'));
  return readFileAsDataUrl(file).then((dataUrl) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const nw = img.naturalWidth || img.width;
        const nh = img.naturalHeight || img.height;
        if (!nw || !nh) {
          reject(new Error('图片尺寸无效，请更换图片'));
          return;
        }
        const ratio = 4 / 5;
        let sx = 0;
        let sy = 0;
        let sw = nw;
        let sh = nh;
        if (nw / nh > ratio) {
          sw = nh * ratio;
          sx = (nw - sw) / 2;
        } else {
          sh = nw / ratio;
          sy = (nh - sh) / 2;
        }
        const maxW = 480;
        const maxH = 600;
        let outW = Math.min(maxW, Math.max(1, Math.round(sw)));
        let outH = Math.round(outW * (maxH / maxW));
        if (outH > maxH) {
          outH = maxH;
          outW = Math.round(outH * (maxW / maxH));
        }
        if (outH < 1) outH = 1;
        if (outW < 1) outW = 1;
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const c2d = canvas.getContext('2d');
        if (!c2d) {
          reject(new Error('当前浏览器不支持图片处理'));
          return;
        }
        c2d.fillStyle = '#fffdfa';
        c2d.fillRect(0, 0, outW, outH);
        c2d.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
        const tryEncode = (w, h) => {
          const c = w === outW && h === outH ? canvas : document.createElement('canvas');
          if (c !== canvas) {
            c.width = w;
            c.height = h;
            const cx = c.getContext('2d');
            if (!cx) return '';
            cx.fillStyle = '#fffdfa';
            cx.fillRect(0, 0, w, h);
            cx.drawImage(canvas, 0, 0, w, h);
          }
          for (const quality of [0.85, 0.72, 0.58, 0.45]) {
            const encoded = c.toDataURL('image/jpeg', quality);
            if (encoded.length <= PHOTO_MAX_DATA_URL_LENGTH && normalizePhoto(encoded)) return encoded;
          }
          return '';
        };
        let out = tryEncode(outW, outH);
        for (const factor of [0.8, 0.65, 0.5, 0.35]) {
          if (out) break;
          const w = Math.max(1, Math.round(outW * factor));
          const h = Math.max(1, Math.round(outH * factor));
          out = tryEncode(w, h);
        }
        if (!out) {
          reject(new Error('证件照文件过大，压缩后仍超过大小限制，请选择更小的图片'));
          return;
        }
        resolve(out);
      } catch {
        reject(new Error('证件照处理失败，请更换图片'));
      }
    };
    img.onerror = () => reject(new Error('无法读取该图片，请选择有效的 JPG / PNG / WebP 文件'));
    img.src = dataUrl;
  }));
}

/* ------------------------------------------------------------------ */
/* 预览 HTML                                                           */
/* ------------------------------------------------------------------ */
const RESUME_ICONS = {
  strengths: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 9 10-5 10 5-10 5L2 9Z M5 11v5c4 3 10 3 14 0v-5 M22 9v6"/></svg>',
  work: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="12" rx="1"/><path d="M8 8V5h8v3M3 13h18M11 12v3h2v-3"/></svg>',
  projects: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="12" rx="1"/><path d="M8 8V5h8v3M3 13h18M11 12v3h2v-3"/></svg>',
  education: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="1"/><path d="M8 8h8M8 12h8M8 16h6"/></svg>',
  skills: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="1"/><path d="M8 8h8M8 12h8M8 16h6"/></svg>',
  awards: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="5"/><path d="m8.5 12 1.5 8 2-2 2 2 1.5-8"/></svg>',
  campus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 9 10-5 10 5-10 5L2 9Z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/></svg>',
  custom: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="1"/><path d="M8 8h8M8 12h8M8 16h6"/></svg>',
};

function customSectionIconKey(title) {
  const t = String(title || '');
  if (/奖|荣誉|证书|资格|专利/.test(t)) return 'awards';
  if (/校园|社团|学生|实践|志愿|活动|组织/.test(t)) return 'campus';
  return 'custom';
}

const NOWRAP_EN_PHRASE_RE = /[A-Za-z][A-Za-z0-9._/+#-]*(?:[ \t]+[A-Za-z][A-Za-z0-9._/+#-]*)+/g;
function escapeWithNowrap(value) {
  const raw = String(value === undefined || value === null ? '' : value);
  let out = '';
  let last = 0;
  NOWRAP_EN_PHRASE_RE.lastIndex = 0;
  let match;
  while ((match = NOWRAP_EN_PHRASE_RE.exec(raw))) {
    out += escapeHtml(raw.slice(last, match.index));
    out += `<span class="resume-nowrap">${escapeHtml(match[0])}</span>`;
    last = match.index + match[0].length;
  }
  out += escapeHtml(raw.slice(last));
  return out;
}

function previewRunHtml(run) {
  const text = escapeWithNowrap(run.text);
  if (run.role === 'subtitle') return `<span class="resume-subtitle resume-bold">${text}</span>`;
  const isLabel = run.role === 'label';
  const classes = [];
  if (isLabel) classes.push('resume-label');
  if (run.bold) classes.push('resume-bold');
  if (run.underline) classes.push('resume-underline');
  if (run.bold && run.underline) classes.push('resume-emphasis');
  if (run.legacy) classes.push('metric');
  if (!isLabel && !run.bold && !run.underline) return text;
  const tag = (isLabel || run.bold) ? 'strong' : 'span';
  return `<${tag} class="${classes.join(' ')}">${text}</${tag}>`;
}

function editorRunHtml(run) {
  const text = escapeWithNowrap(run.text);
  if (run.role === 'subtitle') return `<span class="resume-subtitle resume-bold" data-fmt="${run.lead ? 'h' : 'b'}">${text}</span>`;
  const isLabel = run.role === 'label';
  let fmt = '';
  if (run.bold && run.underline) fmt = run.legacy ? 'legacy' : 'bu';
  else if (run.bold) fmt = 'b';
  else if (run.underline) fmt = 'u';
  if (!isLabel && !fmt) return text;
  const classes = [];
  if (isLabel) classes.push('rich-label');
  else {
    if (run.bold) classes.push('resume-bold');
    if (run.underline) classes.push('resume-underline');
    if (run.bold && run.underline) classes.push('resume-emphasis');
  }
  if (run.legacy) classes.push('metric');
  const tag = (!isLabel && run.bold) ? 'strong' : 'span';
  const attrs = [`class="${classes.join(' ')}"`];
  if (fmt) attrs.push(`data-fmt="${fmt}"`);
  if (isLabel) attrs.push('data-rich-label="1"');
  return `<${tag} ${attrs.join(' ')}>${text}</${tag}>`;
}

function renderResumeLineHtml(raw) {
  const model = buildPreviewDisplay(raw);
  return formatRuns(model.cells).map(previewRunHtml).join('');
}

function renderEditorLineHtml(raw) {
  const model = buildEditorDisplay(raw);
  return formatRuns(model.cells).map(editorRunHtml).join('');
}

function renderInlineFormattedHtml(raw) {
  const model = buildInlineDisplay(raw);
  return formatRuns(model.cells).map(previewRunHtml).join('');
}

function splitRawLines(value) {
  return String(value === undefined || value === null ? '' : value).split(/\r?\n/);
}

function getSummaryRawLines(content) {
  const b = content && content.basic && typeof content.basic === 'object' ? content.basic : {};
  return splitRawLines(b.summary || '');
}

function setSummaryRawLines(content, lines) {
  if (!content.basic || typeof content.basic !== 'object') content.basic = {};
  content.basic.summary = (Array.isArray(lines) && lines.length ? lines : ['']).join('\n');
}

function getItemRawLines(item) {
  const out = [];
  for (const bullet of (item && Array.isArray(item.bullets) ? item.bullets : [])) {
    out.push(...splitRawLines(bullet));
  }
  return out.length ? out : [''];
}

function setItemRawLines(item, lines) {
  item.bullets = Array.isArray(lines) && lines.length ? lines.map((line) => String(line ?? '')) : [''];
}

function richEditorLinesHtml({ lines, targetPrefix, group, scope, fieldKey, itemIndex, placeholder, testId, addTestId, lockLookup }) {
  const rawLines = Array.isArray(lines) && lines.length ? lines : [''];
  const itemAttr = itemIndex !== undefined && itemIndex !== null ? ` data-item-index="${itemIndex}"` : '';
  return `<div class="rich-lines-editor" data-rich-group="${escapeHtml(group)}" data-rich-scope="${escapeHtml(scope)}" data-rich-field="${escapeHtml(fieldKey)}"${itemAttr}${testId ? ` data-testid="${escapeHtml(testId)}"` : ''}>
    <div class="rich-lines-list" data-rich-list>
      ${rawLines.map((raw, idx) => {
        const lineTarget = `${targetPrefix}:${idx}`;
        const lk = typeof lockLookup === 'function' ? lockLookup(lineTarget) : null;
        const isLocked = Boolean(lk && lk.locked);
        const isManual = Boolean(lk && lk.manual);
        const lockCls = isLocked ? (isManual ? ' is-locked is-manual-locked' : ' is-locked') : '';
        const lockTitle = isLocked
          ? (isManual ? '手改默认保护（点击解除保护）' : '已锁定（点击解除锁定）')
          : '锁定此行，防止 AI 改写';
        return `<div class="rich-row" data-rich-row="${escapeHtml(lineTarget)}"><div class="rich-line${lockCls}" contenteditable="true" spellcheck="false" role="textbox" aria-label="可编辑正文行" data-rich-line="1" data-line-index="${idx}" data-edit-target="${escapeHtml(lineTarget)}" data-placeholder="${escapeHtml(placeholder || '输入内容')}">${renderEditorLineHtml(raw)}</div><button type="button" class="line-lock${lockCls}" data-action="toggle-line-lock" data-edit-target="${escapeHtml(lineTarget)}" data-testid="line-lock-${escapeHtml(lineTarget)}" aria-pressed="${isLocked ? 'true' : 'false'}" title="${escapeHtml(lockTitle)}" aria-label="${escapeHtml(lockTitle)}">${isLocked ? UI_ICONS.lock : UI_ICONS.unlock}</button></div>`;
      }).join('')}
    </div>
    <div class="rich-lines-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-action="add-rich-line" data-rich-group="${escapeHtml(group)}" data-rich-scope="${escapeHtml(scope)}"${itemIndex !== undefined && itemIndex !== null ? ` data-item-index="${itemIndex}"` : ''}${addTestId ? ` data-testid="${escapeHtml(addTestId)}"` : ''}>＋ 添加一行</button>
      <span class="rich-lines-hint">可直接编辑；选中文字后用顶部工具栏设置格式或 AI 局部优化</span>
    </div>
  </div>`;
}

function editTargetEl(root, targetId) {
  if (!root || !targetId) return null;
  const escaped = String(targetId).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return root.querySelector(`[data-edit-target="${escaped}"]`);
}

function serializeRichNode(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.nodeValue || '';
  if (node.nodeType !== 1) return '';
  const tag = node.tagName ? node.tagName.toLowerCase() : '';
  if (tag === 'br') return '';
  const inner = Array.from(node.childNodes).map(serializeRichNode).join('');
  const fmt = node.getAttribute ? node.getAttribute('data-fmt') || '' : '';
  if (fmt === 'b') return inner ? `[[b:${inner}]]` : '';
  if (fmt === 'u') return inner ? `[[u:${inner}]]` : '';
  if (fmt === 'bu') return inner ? `[[bu:${inner}]]` : '';
  if (fmt === 'h') return inner ? `[[h:${inner}]]` : '';
  if (fmt === 'legacy') return inner ? `[[${inner}]]` : '';
  return inner;
}

function serializeRichLineDom(lineEl) {
  if (!lineEl) return '';
  return Array.from(lineEl.childNodes)
    .map(serializeRichNode)
    .join('')
    .replace(/\u00a0/g, ' ')
    .replace(/\r?\n/g, ' ');
}

function offsetWithinElement(root, node, offset) {
  if (!root || !node) return 0;
  try {
    const range = document.createRange();
    range.selectNodeContents(root);
    range.setEnd(node, offset);
    return range.toString().length;
  } catch {
    return 0;
  }
}

function textPositionAt(root, targetOffset) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, Number(targetOffset) || 0);
  let lastText = null;
  let node = walker.nextNode();
  while (node) {
    const len = (node.nodeValue || '').length;
    lastText = node;
    if (remaining <= len) return { node, offset: remaining };
    remaining -= len;
    node = walker.nextNode();
  }
  if (lastText) return { node: lastText, offset: (lastText.nodeValue || '').length };
  return { node: root, offset: 0 };
}

function setSelectionOffsetsInElement(root, start, end) {
  if (!root || typeof window === 'undefined') return false;
  const sel = window.getSelection();
  if (!sel) return false;
  const total = (root.textContent || '').length;
  const s = Math.max(0, Math.min(total, Number(start) || 0));
  const e = Math.max(s, Math.min(total, Number(end) || s));
  const startPos = textPositionAt(root, s);
  const endPos = textPositionAt(root, e);
  try {
    const range = document.createRange();
    if (startPos.node === root) range.setStart(root, 0);
    else range.setStart(startPos.node, startPos.offset);
    if (endPos.node === root) range.setEnd(root, root.childNodes.length);
    else range.setEnd(endPos.node, endPos.offset);
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  } catch {
    return false;
  }
}

function getSelectionOffsetsWithin(root, range) {
  const start = offsetWithinElement(root, range.startContainer, range.startOffset);
  const end = offsetWithinElement(root, range.endContainer, range.endOffset);
  return start <= end ? { start, end } : { start: end, end: start };
}

function combineLabels(...values) {
  const out = [];
  for (const raw of values) {
    const s = normalizeResumeSpacing(raw || '').trim();
    if (!s) continue;
    const idx = out.findIndex((x) => x === s || x.includes(s) || s.includes(x));
    if (idx === -1) {
      out.push(s);
    } else if (s.length > out[idx].length) {
      out[idx] = s;
    }
  }
  return out.join(' · ');
}

function resumeEntryHtml(item, origIdx, options = {}) {
  const customSectionId = options && options.customSectionId ? String(options.customSectionId) : '';
  const targetPrefix = customSectionId ? `customsec:${customSectionId}:item:${origIdx}` : `item:${origIdx}`;
  const fallbackMain = options && options.fallbackTitle ? String(options.fallbackTitle) : '';
  const start = normalizeResumeSpacing(item.start || '').trim();
  const end = normalizeResumeSpacing(item.end || '').trim();
  const dateDash = item.dateDash === '–' || item.dateDash === '-' ? item.dateDash : '—';
  const periodHtml = start && end
    ? `${escapeHtml(start)}${dateDash === '–' ? '<span class="resume-date-dash">–</span>' : escapeHtml(dateDash)}${escapeHtml(end)}`
    : escapeHtml(start || end);
  const period = start && end ? `${start}${dateDash}${end}` : (start || end);
  const org = normalizeResumeSpacing(item.org || '').trim();
  const title = normalizeResumeSpacing(item.title || '').trim();
  const role = normalizeResumeSpacing(item.role || '').trim();
  let main = '';
  let aside = '';
  let extra = '';
  if (item.type === 'education') {
    main = org || title;
    aside = combineLabels(role, title);
  } else if (item.type === 'project') {
    main = title || org;
    aside = combineLabels(role, org && org !== main ? org : '');
  } else {
    main = org || title;
    aside = role || title;
    if (role && title && !role.includes(title) && !title.includes(role)) extra = title;
  }
  if (aside === main) aside = '';
  const mainTarget = item.type === 'project' || (customSectionId && !org && title) ? 'title' : 'org';
  const rawLines = getItemRawLines(item);
  const entryTextLength = rawLines.reduce((sum, line) => sum + plainFromFormatting(String(line || '')).length, 0);
  const longEntry = rawLines.length >= 24 || entryTextLength >= 1800;
  const bullets = rawLines.map((line, lineIdx) => {
    if (!String(line).trim()) return '';
    return `<li data-edit-target="${targetPrefix}:bullets:${lineIdx}" data-edit-kind="body-text" class="resume-editable-line">${renderResumeLineHtml(line)}</li>`;
  }).join('');
  const showItemLinks = item.type === 'project' || Boolean(customSectionId);
  const itemLinksHtml = showItemLinks && options.contentForLinks && item.id
    ? renderItemLinksPreviewHtml(options.contentForLinks, item.id, { mode: options.linkMode || 'compact', linksMod: options.linksMod || activeLinksMod })
    : '';
  return `<div class="resume-entry${longEntry ? ' resume-entry-long' : ''}" data-item-index="${origIdx}" data-item-id="${escapeHtml(item.id || '')}"${customSectionId ? ` data-custom-section="${escapeHtml(customSectionId)}"` : ''}>
    <div class="resume-entry-heading" data-pick-item="${escapeHtml(item.id || '')}"${customSectionId ? ` data-pick-custom-section="${escapeHtml(customSectionId)}"` : ''}>
      <span data-edit-target="${targetPrefix}:start" class="resume-editable-ref">${periodHtml}</span>
      <strong data-edit-target="${targetPrefix}:${mainTarget}" class="resume-editable-ref">${escapeHtml(main || fallbackMain || ITEM_TYPE_FULL[item.type] || '经历')}${extra ? ` <small data-edit-target="${targetPrefix}:title" class="resume-entry-extra">${escapeHtml(extra)}</small>` : ''}</strong>
      <em data-edit-target="${targetPrefix}:role" class="resume-editable-ref">${escapeHtml(aside)}</em>
    </div>
    ${itemLinksHtml}
    ${bullets ? `<ul>${bullets}</ul>` : ''}
  </div>`;
}

function resumeSectionHtml(iconKey, title, contentHtml, options = {}) {
  if (!contentHtml) return '';
  const editTarget = options && options.editTarget ? ` data-edit-target="${escapeHtml(options.editTarget)}"` : '';
  const titleClass = editTarget ? ' class="resume-editable-ref"' : '';
  const sectionId = options && options.sectionId ? ` data-custom-section="${escapeHtml(options.sectionId)}"` : '';
  const pickSectionId = options && options.pickSectionId ? String(options.pickSectionId) : '';
  const secAttr = pickSectionId ? ` data-section-id="${escapeHtml(pickSectionId)}"` : '';
  const pickAttr = pickSectionId ? ` data-pick-section="${escapeHtml(pickSectionId)}"` : '';
  return `<section class="resume-section"${secAttr}${sectionId}>
    <div class="resume-section-title">
      <span class="section-icon" aria-hidden="true">${RESUME_ICONS[iconKey] || RESUME_ICONS.custom || RESUME_ICONS.strengths}</span>
      <h3${titleClass}${editTarget}${pickAttr}>${escapeHtml(title)}</h3>
      <span class="section-rule section-rule-right" aria-hidden="true"></span>
    </div>
    <div class="resume-section-content">${contentHtml}</div>
  </section>`;
}

function previewPaperHtml(content, fallbackProfile, previewOpts = {}) {
  const c = normalizeClientProfileLoose(content);
  const linkMode = previewOpts.linkMode || 'compact';
  const linksMod = previewOpts.linksMod || activeLinksMod;
  const b = c.basic;
  const contact = [b.phone, b.email, b.location].filter(Boolean);
  const skills = c.skills;
  const skillLines = Array.isArray(c.skillLines) ? c.skillLines : [];
  const items = c.items;
  const customSections = c.customSections || [];
  const hasCustomContent = customSections.some((sec) => sec && ((sec.lines && sec.lines.some((l) => String(l).trim())) || (sec.items && sec.items.some((it) => it && ((it.title || it.org || it.role || it.bullets?.length))))));
  const empty = !b.name && !b.title && !b.summary && !skills.length && !skillLines.length && !items.length && !customSections.some((s) => s && s.title) && !contact.length;
  const layout = normalizeLayout(c.layout);
  const style = `--resume-font-size:${layout.fontSize}pt;--resume-line-height:${layout.lineHeight};--resume-margin:${layout.marginMm}mm;--resume-spacing:${layout.spacing ?? RESUME_SPACING_DEFAULT};`;

  if (empty) {
    return `<div class="resume-paper resume-paper-empty" style="${style}">
      <div class="empty">
        <p>简历预览为空</p>
        <p class="muted">填写个人经历库，或新建 / 选择一份简历版本后，这里会实时生成 A4 预览。</p>
      </div>
    </div>`;
  }

  const fallbackPhoto = normalizePhoto(fallbackProfile && fallbackProfile.basic && fallbackProfile.basic.photo);
  const photo = normalizePhoto(b.photo) || fallbackPhoto;
  const contacts = [
    ['▣', '联系电话：', normalizeResumeSpacing(b.phone || '').trim(), 'basic.phone'],
    ['✉', '电子邮箱：', normalizeResumeSpacing(b.email || '').trim(), 'basic.email'],
    ['⌖', '所在地：', normalizeResumeSpacing(b.location || '').trim(), 'basic.location'],
  ].filter(([, , value]) => value);
  const contactHtml = contacts.length
    ? `<div class="resume-contact">${contacts.map(([icon, label, value, target]) => `<span data-edit-target="${target}" class="resume-editable-ref"><i>${icon}</i>${escapeHtml(label)}${escapeHtml(value)}</span>`).join('')}</div>`
    : '';

  const customFields = (c.customFields || [])
    .map((field, index) => ({
      label: normalizeResumeSpacing(field.label || '').trim(),
      value: normalizeResumeSpacing(field.value || '').trim(),
      index,
    }))
    .filter((field) => field.label || field.value);
  const customFieldsHtml = customFields.length
    ? `<div class="resume-custom-fields">${customFields.map((field) => `<span data-edit-target="custom:${field.index}" class="resume-editable-ref">${field.label ? `<strong>${escapeHtml(field.label)}：</strong>` : ''}<span>${renderInlineFormattedHtml(field.value)}</span></span>`).join('')}</div>`
    : '';

  const sectionOrder = normalizeSectionOrder(c.sectionOrder, customSections);
  const sectionTitles = normalizeSectionTitles(c.sectionTitles, customSections);
  const builtinIcons = { experience: 'work', project: 'projects', education: 'education' };
  const builtinDefaults = { experience: '工作经历', project: '项目经历', education: '教育经历' };

  const summaryRawLines = getSummaryRawLines(c);
  const summaryLinesHtml = summaryRawLines.map((line, lineIdx) => {
    if (!String(line).trim()) return '';
    return `<div class="resume-summary-line resume-editable-line" data-edit-target="summary:${lineIdx}" data-edit-kind="body-text">${renderResumeLineHtml(line)}</div>`;
  }).join('');
  const summaryHtml = summaryLinesHtml
    ? resumeSectionHtml('strengths', sectionTitles.summary || '个人优势', summaryLinesHtml, { pickSectionId: 'summary' })
    : '';
  const cleanSkills = skills.map((s) => normalizeResumeSpacing(s).trim()).filter(Boolean);
  const cleanSkillLines = skillLines
    .map((line) => ({ label: String(line && line.label ? line.label : '').trim(), content: String(line && line.content ? line.content : '').trim() }))
    .filter((line) => line.label || line.content);
  const skillsHtml = cleanSkillLines.length
    ? resumeSectionHtml('skills', sectionTitles.skills || '专业技能', cleanSkillLines.map((line, idx) => `<div class="resume-skill-line resume-editable-ref" data-edit-target="skillline:${idx}:label" data-skill-line-index="${idx}"><span class="resume-subtitle">${escapeHtml(line.label)}</span><span class="resume-skill-content">${renderInlineFormattedHtml(line.content)}</span></div>`).join(''), { pickSectionId: 'skills' })
    : (cleanSkills.length
      ? resumeSectionHtml('skills', sectionTitles.skills || '专业技能', `<div class="resume-skill-line resume-editable-ref" data-edit-target="skills"><span class="resume-subtitle">核心技能</span><span class="resume-skill-content">${cleanSkills.map((s) => escapeHtml(s)).join('、')}</span></div>`, { pickSectionId: 'skills' })
      : '');
  const itemsWithIndex = items.map((item, index) => ({ ...item, _origIdx: index }));
  const unmatchedLinksHtml = renderUnmatchedLinksPreviewHtml(c, { mode: linkMode, linksMod });
  let unmatchedInserted = false;

  const sectionsHtml = sectionOrder.map((sectionId) => {
    if (sectionId === 'summary') return summaryHtml;
    if (sectionId === 'skills') return skillsHtml;
    if (builtinIcons[sectionId]) {
      const list = itemsWithIndex.filter((it) => it.type === sectionId);
      if (!list.length) return '';
      const title = sectionTitles[sectionId] || builtinDefaults[sectionId];
      let inner = list.map((it) => resumeEntryHtml(it, it._origIdx, { contentForLinks: c, linkMode, linksMod })).join('');
      if (sectionId === 'project' && unmatchedLinksHtml && !unmatchedInserted) {
        inner += unmatchedLinksHtml;
        unmatchedInserted = true;
      }
      return resumeSectionHtml(builtinIcons[sectionId], title, inner, { pickSectionId: sectionId });
    }
    const sec = customSections.find((x) => x.id === sectionId);
    if (!sec) return '';
    const title = normalizeResumeSpacing(sec.title || '').trim() || '自定义章节';
    if (sec.kind === 'entries') {
      const list = (Array.isArray(sec.items) ? sec.items : []).filter((it) => it && ((it.title || it.org || it.role || it.start || it.end) || (Array.isArray(it.bullets) && it.bullets.some((b) => String(b).trim()))));
      if (!list.length) return '';
      return resumeSectionHtml(customSectionIconKey(title), title, list.map((it, index) => resumeEntryHtml(it, index, { customSectionId: sec.id, fallbackTitle: title, contentForLinks: c, linkMode, linksMod })).join(''), { editTarget: `customsec:${sec.id}:title`, sectionId: sec.id, pickSectionId: `custom:${sec.id}` });
    }
    const lines = (Array.isArray(sec.lines) ? sec.lines : []).filter((l) => String(l).trim());
    if (!lines.length) return '';
    const linesHtml = lines.map((line, lineIdx) => `<div class="resume-custom-line resume-editable-line" data-edit-target="customsec:${sec.id}:line:${lineIdx}" data-edit-kind="body-text">${renderResumeLineHtml(line)}</div>`).join('');
    return resumeSectionHtml(customSectionIconKey(title), title, `<div class="resume-custom-lines">${linesHtml}</div>`, { editTarget: `customsec:${sec.id}:title`, sectionId: sec.id, pickSectionId: `custom:${sec.id}` });
  }).filter(Boolean).join('\n');

  const trailingUnmatchedHtml = unmatchedLinksHtml && !unmatchedInserted
    ? `<div class="resume-unmatched-links-wrap">${unmatchedLinksHtml}</div>`
    : '';

  return `<div class="resume-paper" style="${style}">
    <header class="resume-header${photo ? '' : ' has-no-photo'}">
      <div class="name-panel">
        <h1 data-edit-target="basic.name" class="resume-editable-ref">${escapeHtml(normalizeResumeSpacing(b.name || '你的姓名'))}</h1>
        ${b.title ? `<p data-edit-target="basic.title" class="resume-editable-ref">${escapeHtml(normalizeResumeSpacing(b.title))}</p>` : ''}
        ${contactHtml}
        ${customFieldsHtml}
      </div>
      ${photo ? `<div class="header-assets">\n        <div class="resume-photo-frame"><img class="resume-photo" src="${escapeHtml(photo)}" alt="个人证件照"></div>\n      </div>` : ''}
    </header>
    ${sectionsHtml}
    ${trailingUnmatchedHtml}
  </div>`;
}

function normalizeClientProfileLoose(input) {
  const p = input && typeof input === 'object' ? input : {};
  const b = p.basic && typeof p.basic === 'object' ? p.basic : {};
  const basic = {};
  for (const k of ['name', 'title', 'email', 'phone', 'location', 'summary']) {
    basic[k] = b[k] === undefined || b[k] === null ? '' : String(b[k]);
  }
  basic.photo = normalizePhoto(b.photo);
  return {
    basic,
    skills: (Array.isArray(p.skills) ? p.skills : splitList(p.skills)).map(String).map((s) => s.trim()).filter(Boolean),
    items: (Array.isArray(p.items) ? p.items : []).filter((it) => it && typeof it === 'object').map((it) => {
      const dash = String(it.dateDash ?? it.dateSeparator ?? '').trim();
      return {
        id: String(it.id || ''),
        type: ['education', 'experience', 'project'].includes(it.type) ? it.type : 'experience',
        title: String(it.title || ''),
        org: String(it.org || ''),
        role: String(it.role || ''),
        start: String(it.start || ''),
        end: String(it.end || ''),
        ...(dash === '—' || dash === '–' || dash === '-' ? { dateDash: dash } : {}),
        bullets: Array.isArray(it.bullets) ? it.bullets.map(String) : splitLines(it.bullets),
        tags: Array.isArray(it.tags) ? it.tags.map(String) : splitList(it.tags),
      };
    }),
    layout: normalizeLayout(p.layout),
    customFields: normalizeCustomFields(p.customFields ?? p.extraFields ?? b.customFields),
    skillLines: normalizeSkillLines(p.skillLines ?? p.skillRows),
    customSections: normalizeCustomSections(p.customSections ?? p.extraSections),
    sectionOrder: normalizeSectionOrder(p.sectionOrder, normalizeCustomSections(p.customSections ?? p.extraSections)),
    sectionTitles: normalizeSectionTitles(p.sectionTitles),
    links: normalizeClientLinks(p.links),
  };
}

const A4_HEIGHT_PX = (297 * 96) / 25.4;
const AUTO_FIT_MIN = { fontSize: 9, lineHeight: 1.2, marginMm: 8, spacing: 0.8 };
const AUTO_FIT_MAX = { fontSize: 13, lineHeight: 1.8, marginMm: 18, spacing: 1.3 };

function measureA4HeightPx() {
  if (typeof document === 'undefined') return A4_HEIGHT_PX;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;height:297mm;width:0;visibility:hidden;pointer-events:none;';
  document.body.appendChild(probe);
  const h = probe.getBoundingClientRect().height;
  probe.remove();
  return h || A4_HEIGHT_PX;
}

/** 基于真实 DOM 高度自动适配：短内容放大字号/行距/间距/页边距，长内容逐级收紧直到 fit 或到可读下限 */
function autoFitLayoutByMeasurement(profile) {
  const baseProfile = normalizeClientProfile(profile);
  const fallbackLayout = normalizeLayout({
    ...DEFAULT_LAYOUT,
    spacing: RESUME_SPACING_DEFAULT,
  });
  if (typeof document === 'undefined' || typeof document.body === 'undefined') {
    const layout = hasResumeContent(baseProfile) ? autoFitLayoutForProfile(baseProfile) : fallbackLayout;
    return { layout: normalizeLayout(layout), pages: 1, height: 0, overflow: false, autoFit: true };
  }
  const a4Height = measureA4HeightPx();
  const targetMax = a4Height - 1.5;
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:-10000px;top:0;width:210mm;visibility:hidden;pointer-events:none;z-index:-1;';
  document.body.appendChild(host);
  const measure = (layout) => {
    host.innerHTML = previewPaperHtml({ ...baseProfile, layout }, baseProfile);
    const paper = host.querySelector('.resume-paper');
    if (!paper) return 0;
    paper.style.height = 'auto';
    paper.style.minHeight = '0';
    paper.style.overflow = 'visible';
    paper.style.transform = 'none';
    paper.style.boxShadow = 'none';
    return paper.getBoundingClientRect().height || 0;
  };
  try {
    if (!hasResumeContent(baseProfile)) {
      return { layout: fallbackLayout, pages: 1, height: measure(fallbackLayout), overflow: false, autoFit: true };
    }
    let layout = normalizeLayout({ ...DEFAULT_LAYOUT, spacing: 1 });
    let height = measure(layout);
    if (height > targetMax) {
      // 先调间距、行距与页边距，最后才降低字号：尽量保留可读字号
      const shrinkSteps = [
        ['spacing', AUTO_FIT_MIN.spacing, 0.05],
        ['lineHeight', AUTO_FIT_MIN.lineHeight, 0.05],
        ['marginMm', AUTO_FIT_MIN.marginMm, 1],
        ['fontSize', AUTO_FIT_MIN.fontSize, 0.5],
      ];
      let fitted = false;
      for (const [key, minValue, delta] of shrinkSteps) {
        while (!fitted && layout[key] > minValue + 1e-9) {
          const nextValue = Math.max(minValue, Number((layout[key] - delta).toFixed(2)));
          const candidate = normalizeLayout({ ...layout, [key]: nextValue });
          if (candidate[key] === layout[key]) break;
          layout = candidate;
          height = measure(layout);
          if (height <= targetMax) fitted = true;
        }
        if (fitted) break;
      }
    } else {
      // 先放宽间距、行距与页边距，空间仍富余时再放大字号
      const growSteps = [
        ['spacing', AUTO_FIT_MAX.spacing, 0.05],
        ['lineHeight', AUTO_FIT_MAX.lineHeight, 0.05],
        ['marginMm', AUTO_FIT_MAX.marginMm, 1],
        ['fontSize', AUTO_FIT_MAX.fontSize, 0.5],
      ];
      for (const [key, maxValue, delta] of growSteps) {
        while (layout[key] < maxValue - 1e-9) {
          const nextValue = Math.min(maxValue, Number((layout[key] + delta).toFixed(2)));
          const candidate = normalizeLayout({ ...layout, [key]: nextValue });
          if (candidate[key] === layout[key]) break;
          const nextHeight = measure(candidate);
          if (nextHeight <= targetMax) {
            layout = candidate;
            height = nextHeight;
          } else {
            break;
          }
        }
      }
    }
    const normalized = normalizeLayout(layout);
    const pages = Math.max(1, Math.ceil((height - 1) / a4Height));
    return {
      layout: normalized,
      pages,
      height: Math.round(height * 10) / 10,
      a4Height: Math.round(a4Height * 10) / 10,
      overflow: height > targetMax,
      autoFit: true,
    };
  } finally {
    host.remove();
  }
}

/* ------------------------------------------------------------------ */
/* 视图                                                                */
/* ------------------------------------------------------------------ */
export default {
  id: 'resume',
  title: '简历中心',
  icon: 'resume',

  async mount(container, ctx) {
    const { icons, api, toast, confirm } = ctx;
    const abort = new AbortController();
    const signal = abort.signal;

    const deps = await loadResumeDeps();
    const w5 = deps.draft;
    const w5Storage = deps.draftStorage;
    const w6Links = deps.links;
    const w6Pagination = deps.pagination;
    const w2Skills = deps.skills;
    activeLinksMod = w6Links || null;

    const initial = ctx.getState() || {};
    let draft = normalizeClientProfile(initial.profile || {});
    let selectedId = null;
    let editorDraft = null;
    let editorName = '';
    let editorJobId = '';
    let expandedGroup = '';
    let optimizeResults = { conservative: null, aggressive: null };
    let optimizeActiveMode = 'conservative';
    let optimizeError = null;
    let optimizeLoading = false;
    let optimizeLoadingLocal = false;
    let optimizeBusy = false;
    let optimizeController = null;
    let optimizeRunToken = 0;
    let optimizeStartedAt = 0;
    let optimizeTimer = 0;
    let optimizeConfirmReplace = false;
    let optimizeApplyNotice = '';
    let draftDirty = false;
    let layoutPanelOpen = false;
    let splitOpen = true;
    let profileTab = 'items';
    let orderModalOpen = false;
    let orderDraft = [];
    const expandedCustomSections = new Set();
    const orderPresets = {
      default: ['summary', 'experience', 'project', 'education', 'skills'],
      edu: ['education', 'summary', 'experience', 'project', 'skills'],
      proj: ['project', 'summary', 'experience', 'education', 'skills'],
    };
    let pendingImportOrder = null;
    let pastePanelOpen = false;
    let importHelpOpen = false;
    let editorBaseline = null;
    let uploadBusy = false;
    let pasteBusy = false;
    let photoBusy = false;
    let layoutRaf = 0;
    let pendingPhotoCandidate = null;
    let lastAutoFit = null;

    /* ------------------------- V2 连续编辑会话 / 锁定 / AI / 链接 / 分页 状态 ------------------------- */
    const draftAutosave = w5Storage && typeof w5Storage.createDraftAutosave === 'function'
      ? w5Storage.createDraftAutosave({ debounceMs: 300 })
      : null;
    let draftSession = null;
    let sessionEpoch = 1;
    let pendingRecovery = null;
    let revisionConflict = null;
    let historyPanelOpen = false;
    let linkMode = 'compact';
    let lastPaginationInfo = null;
    let activeLinkEditorCleanup = null;
    let activeLinkEditorOverlay = null;

    // 按需 AI 面板与选区状态（无 AI 时默认收起，保持正式版布局不变）
    let aiPanelOpen = false;
    let aiScopeKind = 'resume'; // 'resume' | 'section' | 'item' | 'range'
    let aiSectionId = 'experience';
    let aiItemId = '';
    let aiCustomSectionId = null;
    let aiSelection = null; // captureSelectionAnchor 结果
    let aiProtectedSelection = null; // 命中 identity/links 时只读推荐
    let aiInstruction = '';
    let aiPreferOffline = false;
    let aiRecommendations = [];
    let aiPrimarySkillId = 'S01';
    let aiUpcoming = [];
    let aiRunning = false;
    let aiRunningSkillId = '';
    let aiController = null;
    let aiActiveRequestId = '';
    let aiNotice = null;
    let aiPendingMismatch = null;
    let aiAdditionDraft = null;
    let aiLastSource = '';
    let aiLastModel = '';
    let aiLastRun = null;
    let diffOpen = false;
    let diffTab = 'last';
    let ctxBarState = { visible: false, label: '', x: 0, y: 0, locked: false, hasManual: false };
    let recommendSeq = 0;
    let changedTargets = new Set();

    function nowIsoLocal() {
      return new Date().toISOString();
    }

    function isLiveAiMode() {
      const st = (ctx.getState && ctx.getState()) || {};
      if (ctx.isDemo || st.demo) return false;
      const mode = (st.settings && st.settings.mode) || (st.ai && st.ai.mode) || 'mock';
      return mode === 'live';
    }

    function computeContentHash(content) {
      if (w5 && typeof w5.contentHash === 'function') {
        try { return w5.contentHash(content); } catch { /* fallback */ }
      }
      try { return JSON.stringify(normalizeClientProfile(content || {})); } catch { return ''; }
    }

    function destroyLinkEditor() {
      if (typeof activeLinkEditorCleanup === 'function') {
        try { activeLinkEditorCleanup(); } catch { /* ignore */ }
      }
      activeLinkEditorCleanup = null;
      if (activeLinkEditorOverlay) {
        try { activeLinkEditorOverlay.remove(); } catch { /* ignore */ }
      }
      activeLinkEditorOverlay = null;
    }

    function cancelActiveSkillRun({ silent = false } = {}) {
      if (aiController) {
        try { aiController.abort(); } catch { /* ignore */ }
        aiController = null;
      }
      aiActiveRequestId = '';
      if (aiRunning) {
        aiRunning = false;
        aiRunningSkillId = '';
        if (!silent) {
          renderAiPanel();
          toast('已取消当前 AI 操作，草稿未改动', 'info');
        }
      }
    }

    function buildFallbackSession(content, opts = {}) {
      const norm = normalizeClientProfile(content || {});
      return {
        sessionId: uid('sess'),
        resumeId: opts.resumeId ?? null,
        jobId: opts.jobId ?? null,
        isProfileDraft: Boolean(opts.isProfileDraft),
        baseRevision: opts.baseRevision ?? null,
        baseHash: computeContentHash(norm),
        originalContent: clone(norm),
        content: clone(norm),
        revision: 1,
        sessionEpoch,
        undoStack: [],
        redoStack: [],
        locks: [],
        lastRunsByScope: {},
        confirmedClaims: Array.isArray(opts.confirmedClaims) ? clone(opts.confirmedClaims) : [],
        dirty: false,
        savedAt: null,
        updatedAt: nowIsoLocal(),
      };
    }

    function initDraftSession(content, { resume = null, skipRecovery = false } = {}) {
      destroyLinkEditor();
      cancelActiveSkillRun({ silent: true });
      sessionEpoch += 1;
      const norm = normalizeClientProfile(content || {});
      const isProfileDraft = !resume;
      const resumeId = resume ? resume.id : null;
      const jobId = resume ? (resume.jobId || null) : null;
      const baseRevision = resume ? (Number(resume.revision) || 1) : null;
      draftSession = w5 && typeof w5.createSession === 'function'
        ? w5.createSession(norm, { resumeId, jobId, baseRevision, isProfileDraft })
        : buildFallbackSession(norm, { resumeId, jobId, baseRevision, isProfileDraft });
      draftSession.sessionEpoch = sessionEpoch;
      if (!Array.isArray(draftSession.confirmedClaims)) draftSession.confirmedClaims = [];
      aiLastRun = null;
      aiNotice = null;
      aiPendingMismatch = null;
      aiAdditionDraft = null;
      aiSelection = null;
      aiProtectedSelection = null;
      revisionConflict = null;
      historyPanelOpen = false;
      diffOpen = false;
      changedTargets = new Set();
      hideContextBar();

      // 检查是否存在上次未保存草稿（W5 restoreSession / recoverDraftSession，绝不自动覆盖当前内容）
      pendingRecovery = null;
      if (!skipRecovery && w5Storage && typeof w5Storage.recoverDraftSession === 'function') {
        const currentTarget = resume
          ? { id: resume.id, revision: Number(resume.revision) || 1, content: norm }
          : { id: null, revision: null, content: norm };
        const rec = w5Storage.recoverDraftSession(currentTarget, { resumeId });
        if (rec && (rec.status === 'restored' || rec.status === 'stale') && rec.session) {
          const hasDiff = computeContentHash(rec.session.content) !== computeContentHash(norm);
          const hasLocks = Array.isArray(rec.session.locks) && rec.session.locks.length > 0;
          if (hasDiff || hasLocks || rec.status === 'stale') {
            pendingRecovery = rec;
          }
        }
      }
    }

    function persistDraftSessionAutosave() {
      if (!draftSession || !draftAutosave) return;
      const hasLocks = Array.isArray(draftSession.locks) && draftSession.locks.length > 0;
      if (draftSession.dirty || hasLocks) {
        draftAutosave.save(draftSession);
      } else if (w5Storage && typeof w5Storage.clearDraftSession === 'function') {
        draftAutosave.cancel();
        w5Storage.clearDraftSession(draftSession.resumeId);
      }
    }

    function syncDraftFromSession(nextSession, { rerenderEditor = false, rerenderPreview = true, scheduleSave = true } = {}) {
      if (!nextSession) return;
      draftSession = nextSession;
      if (draftSession.sessionEpoch !== sessionEpoch) draftSession.sessionEpoch = sessionEpoch;
      const synced = normalizeClientProfile(draftSession.content);
      if (selectedId) {
        editorDraft = synced;
      } else {
        draft = synced;
        draftDirty = Boolean(draftSession.dirty);
      }
      if (scheduleSave) persistDraftSessionAutosave();
      if (rerenderEditor) refreshRightEditor();
      if (rerenderPreview) updatePreview();
      else {
        updateEditorDirtyStatus();
        updateTopDirtyStatus();
      }
      renderChangeAndDiff();
      renderAiPanel();
    }

    /** 记录非行级内容变更（链接/版式/结构等）到 W5 会话历史，同时递增 revision 使在途旧请求失效 */
    function commitSessionContent(nextContent, { label = '手动修改', clearRedo = true } = {}) {
      cancelActiveSkillRun({ silent: true });
      const norm = normalizeClientProfile(nextContent);
      if (!draftSession) {
        initDraftSession(norm, { resume: getSelectedResume(), skipRecovery: true });
        return;
      }
      const prevContent = clone(draftSession.content);
      if (computeContentHash(prevContent) === computeContentHash(norm)) return;
      const prevLocks = clone(draftSession.locks || []);
      const nextLocks = w5 && typeof w5.rebaseLocks === 'function'
        ? w5.rebaseLocks(prevContent, norm, prevLocks)
        : prevLocks;
      const undoEntry = {
        rev: draftSession.revision,
        content: prevContent,
        locks: prevLocks,
        label,
        at: nowIsoLocal(),
      };
      draftSession = {
        ...clone(draftSession),
        content: clone(norm),
        locks: nextLocks,
        revision: (draftSession.revision || 0) + 1,
        sessionEpoch,
        undoStack: [...(draftSession.undoStack || []), undoEntry].slice(-50),
        redoStack: clearRedo ? [] : clone(draftSession.redoStack || []),
        dirty: computeContentHash(norm) !== computeContentHash(draftSession.originalContent),
        updatedAt: nowIsoLocal(),
      };
      if (selectedId) editorDraft = norm;
      else { draft = norm; draftDirty = Boolean(draftSession.dirty); }
      persistDraftSessionAutosave();
      renderChangeAndDiff();
      renderAiPanel();
    }

    /** 手改单行正文：直接走 W5 applyManualEdit（自动建立/合并 manual-edit 默认保护锁、平移其他锁、压撤销栈、推进 revision） */
    function commitManualLineEdit(legacyTargetId, newRaw, label = '手改正文') {
      cancelActiveSkillRun({ silent: true });
      const content = currentPreviewContent();
      const canonical = toCanonicalTargetId(content, legacyTargetId, w5);
      if (w5 && typeof w5.applyManualEdit === 'function' && draftSession && canonical) {
        const beforeRev = draftSession.revision;
        const nextSess = w5.applyManualEdit(draftSession, { targetId: canonical, newRaw }, { label });
        if (nextSess && nextSess.revision !== beforeRev) {
          draftSession = nextSess;
          draftSession.sessionEpoch = sessionEpoch;
          const synced = normalizeClientProfile(draftSession.content);
          if (selectedId) editorDraft = synced;
          else { draft = synced; draftDirty = Boolean(draftSession.dirty); }
          // 若当前选区位于刚手改的行，自动退回单段经历/板块避免过时选区
          if (aiSelection && aiSelection.segments && aiSelection.segments.some((s) => s.targetId === canonical)) {
            aiSelection = null;
            if (aiScopeKind === 'range') aiScopeKind = aiItemId ? 'item' : 'section';
          }
          persistDraftSessionAutosave();
          refreshLockBadgesInDom();
          renderChangeAndDiff();
          renderAiPanel();
          return;
        }
      }
      commitSessionContent(content, { label });
    }

    function getLockStatusForAnchor(anchor) {
      if (!draftSession || !Array.isArray(draftSession.locks) || !draftSession.locks.length || !anchor) {
        return { locked: false, manual: false, locks: [] };
      }
      if (w5 && typeof w5.isLocked === 'function') {
        const res = w5.isLocked(anchor, draftSession.locks, { content: draftSession.content });
        const list = Array.isArray(res && res.locks) ? res.locks : [];
        return {
          locked: Boolean(res && res.locked),
          manual: list.some((l) => l && l.origin === 'manual-edit'),
          locks: list,
        };
      }
      return { locked: false, manual: false, locks: [] };
    }

    function getLockStatusForLegacyLine(legacyTarget) {
      const content = currentPreviewContent();
      const canonical = toCanonicalTargetId(content, legacyTarget, w5);
      if (!canonical) return { locked: false, manual: false, locks: [] };
      const desc = describeCanonicalTarget(content, canonical);
      if (!desc) return { locked: false, manual: false, locks: [] };
      return getLockStatusForAnchor({
        kind: 'field',
        targetId: canonical,
        itemId: desc.itemId,
        sectionId: desc.sectionId,
        customSectionId: desc.customSectionId,
        field: desc.field,
        lineIndex: desc.lineIndex,
      });
    }

    function getItemLinksSummary(content, itemId) {
      if (!content || !itemId) return { links: [], label: '+ 作品链接', hasLinks: false };
      let matched = [];
      if (w6Links && typeof w6Links.groupLinksByProject === 'function') {
        const grouped = w6Links.groupLinksByProject(content);
        matched = (grouped.byItemId && grouped.byItemId[itemId]) || [];
      }
      if (!matched.length && Array.isArray(content.links)) {
        matched = content.links.filter((l) => l && l.itemId === itemId);
      }
      if (!matched.length) return { links: [], label: '+ 作品链接', hasLinks: false };
      const labels = matched.map((l) => l.label).filter(Boolean);
      const compact = labels.slice(0, 2).join(' · ') + (labels.length > 2 ? ` +${labels.length - 2}` : '');
      return { links: matched, label: compact || `作品链接 (${matched.length})`, hasLinks: true };
    }

    function loadEditor(resume) {
      selectedId = resume?.id || null;
      editorDraft = resume ? normalizeClientProfile(resume.content) : null;
      editorName = resume ? resume.name || '未命名简历' : '';
      editorJobId = resume?.jobId || '';
      editorBaseline = editorDraft ? editorSnapshot() : null;
      expandedGroup = resume ? groupKey(resume) : '';
      initDraftSession(resume ? resume.content : draft, { resume: resume || null });
    }

    // 从 ?id= 参数打开指定简历
    const paramId = ctx.params && ctx.params.get ? ctx.params.get('id') : null;

    const q = (sel) => container.querySelector(sel);

    const UI_PREFS_KEY = 'jobflow-resume-ui-v2';
    const DEFAULT_ORDER_PREF_KEY = 'jobflow-resume-default-order-v1';
    function readJsonStorage(key, fallback) {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : fallback;
      } catch { return fallback; }
    }
    function writeJsonStorage(key, value) {
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
    }
    const uiPrefs = readJsonStorage(UI_PREFS_KEY, {});
    if (uiPrefs.pastePanelOpen === true) pastePanelOpen = true;
    if (uiPrefs.importHelpOpen === true) importHelpOpen = true;
    if (uiPrefs.layoutPanelOpen === true) layoutPanelOpen = true;
    if (uiPrefs.profileTab === 'basic' || uiPrefs.profileTab === 'items' || uiPrefs.profileTab === 'skills' || uiPrefs.profileTab === 'custom') profileTab = uiPrefs.profileTab;
    if (uiPrefs.splitOpen === false) splitOpen = false;
    function saveUiPrefs() {
      writeJsonStorage(UI_PREFS_KEY, {
        pastePanelOpen,
        importHelpOpen,
        layoutPanelOpen,
        profileTab,
        splitOpen,
      });
    }
    function readSavedDefaultOrder() {
      const v = readJsonStorage(DEFAULT_ORDER_PREF_KEY, null);
      return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null;
    }

    const getResumes = () => (ctx.getState() && ctx.getState().resumes) || [];
    const getJobs = () => (ctx.getState() && ctx.getState().jobs) || [];
    const getSelectedResume = () => getResumes().find((r) => r.id === selectedId) || null;
    const findJob = (id) => id && getJobs().find((job) => job.id === id);
    if (paramId) loadEditor(getResumes().find((r) => r.id === paramId));
    else initDraftSession(draft, { resume: null });

    /* ------------------------- 证件照 / 排版辅助 ------------------------- */
    function profilePhotoBlockHtml() {
      const photo = normalizePhoto(draft.basic && draft.basic.photo);
      const has = Boolean(photo);
      return `<div class="photo-field" data-testid="profile-photo-block">
        <div class="photo-thumb-wrap">
          <img class="photo-thumb" data-testid="profile-photo-preview" src="${escapeHtml(photo || DEFAULT_PROFILE_PHOTO)}" alt="证件照预览">
        </div>
        <div class="photo-meta">
          <h4 class="form-section-title">证件照</h4>
          <p class="muted photo-hint">建议 1 寸/2 寸证件照，JPG/PNG/WebP，≤2MB；仅保存在本机</p>
          <div class="photo-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-action="profile-photo-upload" data-testid="profile-photo-upload">${icons.upload} ${has ? '更换证件照' : '上传证件照'}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="profile-photo-remove" data-testid="profile-photo-remove" ${has ? '' : 'hidden'}>移除</button>
          </div>
          <input type="file" accept="image/png,image/jpeg,image/webp" data-testid="profile-photo-file" aria-label="选择证件照文件" hidden>
        </div>
      </div>`;
    }

    function editorPhotoBlockHtml() {
      const explicit = normalizePhoto(editorDraft && editorDraft.basic && editorDraft.basic.photo);
      const fallback = normalizePhoto(draft.basic && draft.basic.photo);
      const src = explicit || fallback || DEFAULT_PROFILE_PHOTO;
      const has = Boolean(explicit);
      return `<div class="form-section">
        <h4 class="form-section-title">证件照（当前简历版本）</h4>
        <div class="photo-field" data-testid="resume-photo-block">
          <div class="photo-thumb-wrap">
            <img class="photo-thumb" data-testid="resume-photo-preview" src="${escapeHtml(src)}" alt="简历证件照预览">
          </div>
          <div class="photo-meta">
            <p class="muted photo-hint">上传后仅保存在该简历版本；不单独上传时预览默认沿用个人经历库证件照。建议 1 寸/2 寸证件照，JPG/PNG/WebP，≤2MB。</p>
            <div class="photo-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-action="resume-photo-upload" data-testid="resume-photo-upload">${icons.upload} ${has ? '更换证件照' : '上传证件照'}</button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="resume-photo-remove" data-testid="resume-photo-remove" ${has ? '' : 'hidden'}>移除</button>
            </div>
            <input type="file" accept="image/png,image/jpeg,image/webp" data-testid="resume-photo-file" aria-label="选择简历证件照文件" hidden>
          </div>
        </div>
      </div>`;
    }

    function syncProfilePhotoUi() {
      const photo = normalizePhoto(draft.basic && draft.basic.photo);
      const has = Boolean(photo);
      const img = q('[data-testid="profile-photo-preview"]');
      const removeBtn = q('[data-testid="profile-photo-remove"]');
      const uploadBtn = q('[data-testid="profile-photo-upload"]');
      if (img) img.src = photo || DEFAULT_PROFILE_PHOTO;
      if (removeBtn) removeBtn.hidden = !has;
      if (uploadBtn) uploadBtn.innerHTML = `${icons.upload} ${has ? '更换证件照' : '上传证件照'}`;
    }

    function sourcePhotoLabel(source) {
      if (source === 'pdf') return 'PDF 内嵌图片';
      if (source === 'docx') return 'Word 内嵌图片';
      if (source === 'image') return '图片文件';
      return '原简历';
    }

    function renderPhotoCandidate() {
      const wrap = q('[data-testid="import-photo-candidate"]');
      if (!wrap) return;
      const candidate = pendingPhotoCandidate;
      if (!candidate || !candidate.dataUrl) {
        wrap.hidden = true;
        wrap.innerHTML = '';
        return;
      }
      const hasExisting = Boolean(normalizePhoto(draft.basic && draft.basic.photo));
      const isHigh = candidate.confidence === 'high';
      const title = isHigh ? '已从原简历提取证件照' : '检测到疑似证件照，请确认';
      const hint = hasExisting
        ? '当前已有证件照，未自动覆盖；确认后才会替换。'
        : (isHigh ? '可核对后使用或忽略；也可在下方手动更换。' : '置信度较低，确认后才会填入证件照。');
      const meta = [sourcePhotoLabel(candidate.source), candidate.width && candidate.height ? `${candidate.width}×${candidate.height}` : ''].filter(Boolean).join(' · ');
      wrap.hidden = false;
      wrap.innerHTML = `<div class="photo-candidate-card" data-testid="photo-candidate-card" data-confidence="${escapeHtml(candidate.confidence || 'low')}">
        <img class="photo-candidate-thumb" data-testid="import-photo-candidate-preview" src="${escapeHtml(candidate.dataUrl)}" alt="从原简历提取的证件照">
        <div class="photo-candidate-meta">
          <strong data-testid="photo-candidate-status">${escapeHtml(title)}</strong>
          <p class="muted">${escapeHtml(hint)}${meta ? ` 来源：${escapeHtml(meta)}` : ''}</p>
          <div class="row">
            <button type="button" class="btn btn-primary btn-sm" data-action="photo-candidate-accept" data-testid="photo-candidate-accept">${hasExisting ? '使用提取照片（替换当前）' : '使用该证件照'}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="photo-candidate-dismiss" data-testid="photo-candidate-dismiss">${hasExisting ? '保留当前' : '忽略'}</button>
          </div>
        </div>
      </div>`;
    }

    function acceptPhotoCandidate() {
      if (!pendingPhotoCandidate || !pendingPhotoCandidate.dataUrl) return;
      draft.basic.photo = pendingPhotoCandidate.dataUrl;
      pendingPhotoCandidate = null;
      markDraftDirty();
      syncProfilePhotoUi();
      renderPhotoCandidate();
      updatePreview();
      toast('已使用从简历中提取的证件照，保存后生效', 'success');
    }

    function dismissPhotoCandidate() {
      if (!pendingPhotoCandidate) return;
      pendingPhotoCandidate = null;
      renderPhotoCandidate();
      toast('已忽略提取的证件照，可手动上传', 'info');
    }

    function syncEditorPhotoUi() {
      if (!editorDraft) return;
      const explicit = normalizePhoto(editorDraft.basic && editorDraft.basic.photo);
      const fallback = normalizePhoto(draft.basic && draft.basic.photo);
      const has = Boolean(explicit);
      const img = q('[data-testid="resume-photo-preview"]');
      const removeBtn = q('[data-testid="resume-photo-remove"]');
      const uploadBtn = q('[data-testid="resume-photo-upload"]');
      if (img) img.src = explicit || fallback || DEFAULT_PROFILE_PHOTO;
      if (removeBtn) removeBtn.hidden = !has;
      if (uploadBtn) uploadBtn.innerHTML = `${icons.upload} ${has ? '更换证件照' : '上传证件照'}`;
    }

    async function handlePhotoFile(file, scope) {
      if (!file || photoBusy) return;
      photoBusy = true;
      try {
        const dataUrl = await compressPhotoFile(file);
        if (scope === 'editor') {
          if (!editorDraft) return;
          editorDraft.basic.photo = dataUrl;
          syncEditorPhotoUi();
        } else {
          draft.basic.photo = dataUrl;
          pendingPhotoCandidate = null;
          markDraftDirty();
          syncProfilePhotoUi();
          renderPhotoCandidate();
        }
        updatePreview();
        toast('证件照已更新，保存后生效', 'success');
      } catch (err) {
        toast((err && err.message) || '证件照处理失败，请更换图片', 'error');
      } finally {
        photoBusy = false;
        const input = q(scope === 'editor' ? '[data-testid="resume-photo-file"]' : '[data-testid="profile-photo-file"]');
        if (input) input.value = '';
      }
    }

    function removePhoto(scope) {
      if (scope === 'editor') {
        if (!editorDraft) return;
        editorDraft.basic.photo = '';
        syncEditorPhotoUi();
      } else {
        draft.basic.photo = '';
        pendingPhotoCandidate = null;
        markDraftDirty();
        syncProfilePhotoUi();
        renderPhotoCandidate();
      }
      updatePreview();
    }

    function currentLayoutTarget() {
      return editorDraft || draft;
    }

    function getTargetLayout() {
      const target = currentLayoutTarget();
      target.layout = normalizeLayout(target.layout);
      return target.layout;
    }

    function syncLayoutControls() {
      const l = getTargetLayout();
      const values = {
        fontSize: l.fontSize,
        lineHeight: l.lineHeight,
        marginMm: l.marginMm,
        spacing: l.spacing ?? RESUME_SPACING_DEFAULT,
      };
      const mapping = [
        ['fontSize', '[data-testid="layout-font-size"]', '[data-testid="layout-font-size-value"]'],
        ['lineHeight', '[data-testid="layout-line-height"]', '[data-testid="layout-line-height-value"]'],
        ['marginMm', '[data-testid="layout-margin"]', '[data-testid="layout-margin-value"]'],
        ['spacing', '[data-testid="layout-spacing"]', '[data-testid="layout-spacing-value"]'],
      ];
      for (const [key, inputSel, valueSel] of mapping) {
        const input = q(inputSel);
        const valueEl = q(valueSel);
        const value = values[key];
        if (input) input.value = String(value);
        if (valueEl) valueEl.textContent = String(value);
      }
      const summary = q('#layout-summary');
      if (summary) summary.textContent = `${values.fontSize}pt / ${values.lineHeight} / ${values.marginMm}mm / 间距 ${values.spacing}`;
    }

    function applyLayoutChange(key, rawValue) {
      const limits = LAYOUT_LIMITS[key];
      if (!limits) return;
      const target = currentLayoutTarget();
      const next = normalizeLayout({ ...normalizeLayout(target.layout), [key]: Number(rawValue) });
      target.layout = next;
      const idSuffix = key === 'fontSize' ? 'font-size' : key === 'lineHeight' ? 'line-height' : key === 'spacing' ? 'spacing' : 'margin';
      const valueEl = q(`[data-testid="layout-${idSuffix}-value"]`);
      const nextValue = key === 'spacing' ? (next.spacing ?? RESUME_SPACING_DEFAULT) : next[key];
      if (valueEl) valueEl.textContent = String(nextValue);
      const input = q(`[data-testid="layout-${idSuffix}"]`);
      if (input) input.value = String(nextValue);
      if (!editorDraft) markDraftDirty();
      updatePreview();
    }

    function resetLayout() {
      const target = currentLayoutTarget();
      target.layout = { ...DEFAULT_LAYOUT };
      if (!editorDraft) markDraftDirty();
      syncLayoutControls();
      updatePreview();
    }

    /* ------------------------- 编辑器状态 / 重点强调 ------------------------- */
    function editorSnapshot(version = null) {
      const content = version ? version.content : editorDraft;
      if (!content) return '';
      return JSON.stringify({
        name: String((version ? version.name : editorName) || ''),
        jobId: (version ? version.jobId : editorJobId) || '',
        content: normalizeClientProfile(content),
      });
    }

    function editorIsDirty() {
      return editorBaseline !== null && editorSnapshot() !== editorBaseline;
    }

    function confirmDiscardEditor() {
      return !editorIsDirty() || confirm({
        title: '简历有未保存的修改',
        message: `继续将放弃「${editorName || '未命名简历'}」的未保存修改。可先取消并保存简历。`,
        confirmText: '放弃修改并继续',
        danger: true,
      });
    }

    function updateTopDirtyStatus() {
      const badge = q('[data-testid="resume-top-status"]');
      if (!badge) return;
      const target = currentOptimizeTarget();
      let dirty = draftDirty;
      let label = '草稿';
      if (editorDraft) {
        dirty = editorIsDirty();
        label = '简历';
      }
      badge.textContent = `${label} · ${dirty ? '未保存' : '已保存'}${editorDraft ? ` · ${editorName || '未命名简历'}` : ''}`;
      badge.classList.toggle('is-dirty', Boolean(dirty));
      badge.dataset.dirty = dirty ? 'true' : 'false';
      const targetEl = q('[data-testid="resume-current-target"]');
      if (targetEl) targetEl.textContent = `当前编辑对象：${target.label}`;
      updateTopSaveButton();
    }

    function updateTopSaveButton() {
      const btn = q('#resume-top-save');
      if (!btn) return;
      const editingResume = Boolean(editorDraft);
      const action = editingResume ? 'resume-save' : 'save-profile';
      const testid = editingResume ? 'resume-top-save' : 'profile-save';
      if (btn.dataset.action !== action) btn.dataset.action = action;
      if (btn.getAttribute('data-testid') !== testid) btn.setAttribute('data-testid', testid);
      btn.innerHTML = `${icons.save} ${editingResume ? '保存简历' : '保存经历库'}`;
      btn.title = editingResume ? '保存当前正在编辑的简历版本' : '保存个人经历库';
    }

    function markDraftDirty() {
      if (editorDraft) return;
      draftDirty = true;
      updateTopDirtyStatus();
    }

    function updateEditorDirtyStatus() {
      const el = q('[data-testid="resume-dirty-status"]');
      if (!el) {
        updateTopDirtyStatus();
        return;
      }
      if (!editorDraft) {
        el.textContent = '已保存';
        el.classList.remove('is-dirty');
        el.dataset.dirty = 'false';
        updateTopDirtyStatus();
        return;
      }
      const dirty = editorIsDirty();
      el.textContent = dirty ? '有未保存修改' : '已保存';
      el.classList.toggle('is-dirty', dirty);
      el.dataset.dirty = dirty ? 'true' : 'false';
      updateTopDirtyStatus();
    }

    function setEmphasisStatus(message, isError = false) {
      const el = q('[data-testid="emphasis-status"]');
      if (el) {
        el.textContent = message;
        el.classList.toggle('is-error', Boolean(isError));
      }
    }

    function toggleEmphasis(button) {
      if (!editorDraft || !button) return;
      const targetId = button.getAttribute('data-emphasis-for') || '';
      const textarea = targetId ? container.querySelector(`#${targetId}`) : null;
      if (!textarea) {
        setEmphasisStatus('未找到要强调的文本框。', true);
        return;
      }
      const text = textarea.value;
      const start = Number.isFinite(textarea.selectionStart) ? textarea.selectionStart : 0;
      const end = Number.isFinite(textarea.selectionEnd) ? textarea.selectionEnd : 0;
      const ranges = [...text.matchAll(/\[\[([^\]\n]+)\]\]/g)].map((match) => ({
        fullStart: match.index,
        fullEnd: match.index + match[0].length,
        innerStart: match.index + 2,
        innerEnd: match.index + match[0].length - 2,
      }));
      const active = ranges.find((range) => start >= range.fullStart && end <= range.fullEnd);
      let nextStart = start;
      let nextEnd = end;
      let nextValue;
      let statusMsg;
      if (active) {
        const inner = text.slice(active.innerStart, active.innerEnd);
        const stripped = inner.replace(/^(?:bu|b|u|h):/, '');
        nextValue = text.slice(0, active.fullStart) + stripped + text.slice(active.fullEnd);
        nextStart = active.fullStart;
        nextEnd = active.fullStart + stripped.length;
        statusMsg = '已取消所选重点的格式。';
      } else {
        if (start === end) {
          setEmphasisStatus('请先在摘要或要点中选中要强调的文字。', true);
          try { textarea.focus(); } catch { /* ignore */ }
          return;
        }
        const selected = text.slice(start, end);
        if (selected.includes('\n') || selected.includes('[[') || selected.includes(']]') || !selected.trim() || ranges.some((range) => start < range.fullEnd && end > range.fullStart)) {
          setEmphasisStatus('请只选中同一行内的一段普通文字，或点进已有重点后取消。', true);
          try { textarea.focus(); } catch { /* ignore */ }
          return;
        }
        nextValue = text.slice(0, start) + '[[' + selected + ']]' + text.slice(end);
        nextStart = start + 2;
        nextEnd = end + 2;
        statusMsg = '已将所选文字设为加粗＋下划线。';
      }
      textarea.value = nextValue;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      setEmphasisStatus(statusMsg, false);
      try {
        textarea.focus();
        textarea.setSelectionRange(nextStart, nextEnd);
      } catch { /* ignore */ }
    }

    /* ------------------------- 经历库 HTML ------------------------- */
    function customFieldsBlockHtml(scope) {
      const isEditor = scope === 'editor';
      const fields = (isEditor ? (editorDraft && editorDraft.customFields) : (draft && draft.customFields)) || [];
      const prefix = isEditor ? 'edit.custom' : 'custom';
      const addTestId = isEditor ? 'resume-custom-add' : (scope === 'draft' ? 'draft-custom-add' : 'profile-custom-add');
      const listTestId = isEditor ? 'resume-custom-fields' : (scope === 'draft' ? 'draft-custom-fields' : 'profile-custom-fields');
      const attachTarget = true;
      return `<div class="form-section custom-fields-section" data-scope="${scope}">
        <div class="card-head">
          <h4 class="form-section-title">页头自定义信息</h4>
          <button type="button" class="btn btn-ghost btn-sm" data-action="add-custom-field" data-scope="${scope}" data-testid="${addTestId}">${icons.plus} 添加自定义信息</button>
        </div>
        <p class="field-hint muted">按原简历逐项保留并编辑（如 性别、出生年月、政治面貌、籍贯等），按原顺序显示在简历页头。</p>
        <div class="custom-fields-list" data-scope="${scope}" data-testid="${listTestId}">
          ${fields.length ? fields.map((field, idx) => `<div class="custom-field-row" data-testid="custom-field-row" data-index="${idx}">
            <input class="input" data-bind="${prefix}.label" data-scope="${scope}" data-index="${idx}" value="${escapeHtml(field.label || '')}" placeholder="字段名，如 出生年月" aria-label="自定义字段名" autocomplete="off">
            <input class="input" data-bind="${prefix}.value" data-scope="${scope}" data-index="${idx}"${attachTarget ? ` data-edit-target="custom:${idx}"` : ''} value="${escapeHtml(field.value || '')}" placeholder="内容，如 2001.03" aria-label="自定义字段内容" autocomplete="off">
            <button type="button" class="btn btn-ghost btn-sm btn-icon" data-action="remove-custom-field" data-scope="${scope}" data-index="${idx}" aria-label="删除该自定义字段" title="删除该字段">${icons.trash}</button>
          </div>`).join('') : '<p class="muted custom-fields-empty">暂无自定义信息；导入简历时会自动保留原简历的页头字段，也可以点击右上角手动添加。</p>'}
        </div>
      </div>`;
    }

    function getCustomSectionsForScope(scope) {
      const target = scope === 'editor' ? editorDraft : draft;
      return target && Array.isArray(target.customSections) ? target.customSections : [];
    }

    function customSectionCardHtml(sec, sIdx, scope, options = {}) {
      const attach = scope === 'editor' || scope === 'draft';
      const bind = scope === 'editor' ? 'edit.customsec' : 'customsec';
      const secTarget = `customsec:${sec.id}`;
      const key = `${scope}:${sec.id}`;
      const collapsible = options.collapsible !== false;
      const expanded = expandedCustomSections.has(key) || !collapsible;
      const titleInput = `<input class="input custom-section-title" data-bind="${bind}.title" data-scope="${scope}" data-index="${sIdx}" data-edit-target="${secTarget}:title" value="${escapeHtml(sec.title || '')}" placeholder="章节标题，如 校园经历 / 获奖经历" aria-label="自定义章节标题" autocomplete="off">`;
      const items = Array.isArray(sec.items) ? sec.items : [];
      const itemsHtml = sec.kind === 'entries' ? items.map((item, iIdx) => {
        const itemTarget = `${secTarget}:item:${iIdx}`;
        const itemBind = `${bind}.item`;
        const bulletsHtml = attach
          ? richEditorLinesHtml({ lines: getItemRawLines(item), targetPrefix: `${itemTarget}:bullets`, group: `${itemTarget}:bullets`, scope, fieldKey: `${bind}.item.bullets`, itemIndex: iIdx, placeholder: '输入要点', testId: `customsec-rich-bullets-${sec.id}-${iIdx}`, addTestId: `customsec-add-line-${sec.id}-${iIdx}` })
          : `<textarea class="textarea" rows="3" data-bind="${itemBind}.bullets" data-scope="${scope}" data-index="${sIdx}" data-item-index="${iIdx}" data-edit-target="${itemTarget}:bullets:0" placeholder="每行一条要点">${escapeHtml((item.bullets || []).join('\n'))}</textarea>`;
        return `<div class="custom-section-item editor-item" data-index="${iIdx}" data-item-index="${iIdx}" data-edit-target="${itemTarget}:title">
          <div class="editor-item-head">
            <span class="badge badge-muted">条目 ${iIdx + 1}</span>
            <button type="button" class="btn btn-ghost btn-sm btn-icon" data-action="remove-custom-section-item" data-scope="${scope}" data-index="${sIdx}" data-item-index="${iIdx}" aria-label="删除自定义章节条目" title="删除该条目">${icons.trash}</button>
          </div>
          <div class="form-grid">
            <label class="field"><span class="label">标题 / 名称</span><input class="input" data-bind="${itemBind}.title" data-scope="${scope}" data-index="${sIdx}" data-item-index="${iIdx}" data-edit-target="${itemTarget}:title" value="${escapeHtml(item.title || '')}"></label>
            <label class="field"><span class="label">组织 / 学校 / 机构</span><input class="input" data-bind="${itemBind}.org" data-scope="${scope}" data-index="${sIdx}" data-item-index="${iIdx}" data-edit-target="${itemTarget}:org" value="${escapeHtml(item.org || '')}"></label>
            <label class="field"><span class="label">角色 / 专业 / 奖项等级</span><input class="input" data-bind="${itemBind}.role" data-scope="${scope}" data-index="${sIdx}" data-item-index="${iIdx}" data-edit-target="${itemTarget}:role" value="${escapeHtml(item.role || '')}"></label>
            <div class="field-row">
              <label class="field"><span class="label">开始时间</span><input class="input" data-bind="${itemBind}.start" data-scope="${scope}" data-index="${sIdx}" data-item-index="${iIdx}" data-edit-target="${itemTarget}:start" value="${escapeHtml(item.start || '')}"></label>
              <label class="field"><span class="label">结束时间</span><input class="input" data-bind="${itemBind}.end" data-scope="${scope}" data-index="${sIdx}" data-item-index="${iIdx}" data-edit-target="${itemTarget}:end" value="${escapeHtml(item.end || '')}"></label>
            </div>
            <div class="field field-full">
              <span class="label">要点（每行一条；可直接编辑与格式）</span>
              ${bulletsHtml}
            </div>
          </div>
        </div>`;
      }).join('') + `<div class="custom-section-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="add-custom-section-item" data-scope="${scope}" data-index="${sIdx}" data-testid="custom-section-item-add-${scope}-${sIdx}">${icons.plus} 添加条目</button></div>` : '';
      const linesHtml = sec.kind === 'entries' ? itemsHtml : (attach
        ? richEditorLinesHtml({ lines: Array.isArray(sec.lines) && sec.lines.length ? sec.lines : [''], targetPrefix: `${secTarget}:line`, group: `${secTarget}:line`, scope, fieldKey: `${bind}.lines`, placeholder: '输入内容', testId: `customsec-rich-lines-${sec.id}`, addTestId: `customsec-add-line-${sec.id}` })
        : `<label class="field field-full"><span class="label">内容（每行一条）</span><textarea class="textarea" rows="3" data-bind="${bind}.lines" data-scope="${scope}" data-index="${sIdx}" data-edit-target="${secTarget}:line:0" placeholder="每行一条内容">${escapeHtml((sec.lines || []).join('\n'))}</textarea></label>`);
      const bodyId = `customsec-body-${scope}-${escapeHtml(sec.id)}`;
      return `<div class="custom-section-card${expanded ? ' is-open' : ''}" data-section-id="${escapeHtml(sec.id)}" data-index="${sIdx}">
        <div class="custom-section-head">
          ${titleInput}
          <span class="badge badge-${sec.kind === 'entries' ? 'primary' : 'muted'}">${sec.kind === 'entries' ? '条目型' : '列表型'}</span>
          ${collapsible ? `<button type="button" class="btn btn-ghost btn-sm item-fold-btn" data-action="toggle-custom-section" data-scope="${scope}" data-index="${sIdx}" aria-expanded="${expanded}" aria-controls="${bodyId}">${expanded ? '收起 ▴' : '展开 ▾'}</button>` : ''}
          <button type="button" class="btn btn-ghost btn-sm btn-icon" data-action="remove-custom-section" data-scope="${scope}" data-index="${sIdx}" aria-label="删除自定义章节" title="删除该章节">${icons.trash}</button>
        </div>
        <div class="custom-section-body" id="${bodyId}" ${expanded ? '' : 'hidden'}>${linesHtml}</div>
      </div>`;
    }

    function customSectionsBlockHtml(scope, options = {}) {
      const sections = getCustomSectionsForScope(scope);
      const containerTestId = scope === 'editor' ? 'resume-custom-sections' : (scope === 'draft' ? 'draft-custom-sections' : 'profile-custom-sections');
      const addTestId = scope === 'editor' ? 'resume-custom-section-add' : (scope === 'draft' ? 'draft-custom-section-add' : 'profile-custom-section-add');
      const sectionHtml = sections.length ? sections.map((sec, sIdx) => customSectionCardHtml(sec, sIdx, scope, { collapsible: options.collapsible !== false })).join('') : '<p class="muted custom-sections-empty">暂无自定义章节；导入含校园经历等章节时会自动保留，也可以点击「添加自定义章节」。</p>';
      if (options.embedded) return sectionHtml;
      return `<div class="form-section custom-sections-section" data-scope="${scope}">
        <div class="card-head compact-head">
          <h4 class="form-section-title">自定义章节</h4>
          <button type="button" class="btn btn-ghost btn-sm" data-action="add-custom-section" data-scope="${scope}" data-testid="${addTestId}">${icons.plus} 添加自定义章节</button>
        </div>
        <div class="custom-sections-list" id="${containerTestId}" data-testid="${containerTestId}">${sectionHtml}</div>
      </div>`;
    }

    function skillLinesEditorHtml(scope) {
      const content = scope === 'editor' ? editorDraft : draft;
      const lines = content && Array.isArray(content.skillLines) ? content.skillLines : [];
      const attach = true;
      const bind = scope === 'editor' ? 'edit.skillline' : 'skillline';
      const containerId = scope === 'editor' ? 'resume-skill-lines' : (scope === 'draft' ? 'draft-skill-lines' : 'profile-skill-lines');
      const addTestId = scope === 'editor' ? 'resume-skill-line-add' : (scope === 'draft' ? 'draft-skill-line-add' : 'profile-skill-line-add');
      return `<div class="skill-lines-editor" id="${containerId}" data-testid="${containerId}" data-scope="${scope}">
        <div class="skill-lines-head">
          <span class="label">技能小标题行（保留原稿小标题与正文，按多行展示）</span>
          <button type="button" class="btn btn-ghost btn-sm" data-action="add-skill-line" data-scope="${scope}" data-testid="${addTestId}">${icons.plus} 添加一行</button>
        </div>
        <div class="skill-lines-list">
          ${lines.length ? lines.map((line, idx) => `<div class="skill-line-row" data-index="${idx}">
            <input class="input skill-line-label" data-bind="${bind}.label" data-scope="${scope}" data-index="${idx}"${attach ? ` data-edit-target="skillline:${idx}:label"` : ''} value="${escapeHtml(line.label || '')}" placeholder="小标题，如 数据分析" aria-label="技能小标题" autocomplete="off">
            <input class="input skill-line-content" data-bind="${bind}.content" data-scope="${scope}" data-index="${idx}"${attach ? ` data-edit-target="skillline:${idx}:content"` : ''} value="${escapeHtml(line.content || '')}" placeholder="正文，如 Excel、SQL、Python" aria-label="技能正文" autocomplete="off">
            <button type="button" class="btn btn-ghost btn-sm btn-icon" data-action="remove-skill-line" data-scope="${scope}" data-index="${idx}" aria-label="删除该技能行" title="删除该技能行">${icons.trash}</button>
          </div>`).join('') : '<p class="muted skill-lines-empty">暂无技能小标题行；可点击「添加一行」按小标题+正文维护，或直接编辑上方技能文本。</p>'}
        </div>
      </div>`;
    }

    function basicFieldsHtml() {
      const b = draft.basic || {};
      return `<div class="form-section">
        <h4 class="form-section-title">基本信息</h4>
        <div class="form-grid">
          <label class="field"><span class="label">姓名</span><input class="input" data-bind="basic.name" data-edit-target="basic.name" value="${escapeHtml(b.name)}" placeholder="如：林小满" autocomplete="off"></label>
          <label class="field"><span class="label">求职方向 / 当前职位</span><input class="input" data-bind="basic.title" data-edit-target="basic.title" value="${escapeHtml(b.title)}" placeholder="如：前端开发工程师" autocomplete="off"></label>
          <label class="field"><span class="label">邮箱</span><input class="input" type="email" data-bind="basic.email" data-edit-target="basic.email" value="${escapeHtml(b.email)}" placeholder="name@example.com" autocomplete="off"></label>
          <label class="field"><span class="label">手机</span><input class="input" data-bind="basic.phone" data-edit-target="basic.phone" value="${escapeHtml(b.phone)}" placeholder="如：138-0000-0000" autocomplete="off"></label>
          <label class="field"><span class="label">所在城市</span><input class="input" data-bind="basic.location" data-edit-target="basic.location" value="${escapeHtml(b.location)}" placeholder="如：杭州" autocomplete="off"></label>
          <label class="field field-full"><span class="label">个人简介 / 摘要（含格式标记，可视化编辑请用「经历条目」页签的个人优势）</span><textarea class="textarea" rows="3" data-bind="basic.summary" placeholder="用 1-3 句话概括你的经验、优势与求职方向">${escapeHtml(b.summary)}</textarea></label>
        </div>
      </div>`;
    }

    /* ------------------------- 简历列表 HTML ------------------------- */
    function jobLabel(job) {
      return [job.title || '未命名岗位', job.company].filter(Boolean).join(' · ');
    }

    function jobSelectHtml(testId, value, disabled = false) {
      const jobs = getJobs();
      const missing = value && !findJob(value);
      return `<select class="select" data-testid="${testId}" ${disabled ? 'disabled' : ''}>
        <option value="">不关联岗位</option>
        ${missing ? `<option value="${escapeHtml(value)}" selected disabled>岗位已删（保留原关联）</option>` : ''}
        ${jobs.map((job) => `<option value="${escapeHtml(job.id)}" ${job.id === value ? 'selected' : ''}>${escapeHtml(jobLabel(job))}</option>`).join('')}
      </select>`;
    }

    function groupKey(resume, job = findJob(resume.jobId)) {
      if (resume.kind === 'master') return '';
      if (!resume.jobId) return 'unassigned';
      return job ? `job:${resume.jobId}` : 'deleted';
    }

    function resumeDate(resume) {
      return resume.updatedAt || resume.createdAt;
    }

    function newestFirst(a, b) {
      return (Date.parse(resumeDate(b)) || 0) - (Date.parse(resumeDate(a)) || 0);
    }

    function versionHtml(resume, job, { summary = '', hidden = false } = {}) {
      const selected = resume.id === selectedId;
      const latestTailored = job && job.id === resume.jobId && job.tailoredResumeId === resume.id;
      const details = [
        resume.kind === 'master' && resume.jobId && (job ? jobLabel(job) : '岗位已删'),
        resume.changes?.length && `改动 ${resume.changes.length} 处`,
        fmtDate(resumeDate(resume), true),
      ].filter(Boolean).join(' · ');
      const id = escapeHtml(resume.id);
      return `<div class="resume-version${summary ? ' is-summary' : ''}" ${hidden ? 'hidden' : ''}>
        <button type="button" class="resume-item ${selected ? 'selected' : ''}" data-testid="resume-item" data-action="select-resume" data-id="${id}" aria-pressed="${selected}">
          <span class="resume-item-main">
            <span class="resume-item-title">
              ${summary ? `<span class="resume-summary-label">${escapeHtml(summary)} · 最近更新</span>` : ''}
              <span class="resume-item-name">${escapeHtml(resume.name || '未命名简历')}</span>
              <span class="badge badge-${KIND_BADGE[resume.kind] || 'muted'}">${escapeHtml(KIND_LABELS[resume.kind] || '简历')}</span>
              ${latestTailored ? `<span class="badge badge-info">${job.useTailoredResume === true ? '投递默认' : '最新定制'}</span>` : ''}
              ${selected ? '<span class="badge badge-primary">当前编辑</span>' : ''}
            </span>
            <span class="resume-item-meta">${escapeHtml(details)}</span>
          </span>
          <span class="resume-item-go">${icons.edit} 查看编辑</span>
        </button>
        ${!summary ? `<button type="button" class="btn btn-ghost btn-sm" data-action="export-version" data-id="${id}" aria-label="导出${escapeHtml(resume.name || '未命名简历')}">导出</button>` : ''}
      </div>`;
    }

    function resumeListHtml() {
      const resumes = getResumes().slice().sort(newestFirst);
      if (!resumes.length) {
        return `<div class="empty">
          <div class="empty-icon" aria-hidden="true">${icons.resume}</div>
          <p>还没有简历版本</p>
          <p class="muted">点击右上角「新建主简历」，从个人经历库生成第一份主简历；之后可以再做 AI 优化或按岗位定制。</p>
        </div>`;
      }
      const masters = [];
      const groups = new Map();
      const jobs = new Map(getJobs().map((job) => [job.id, job]));
      for (const resume of resumes) {
        const job = jobs.get(resume.jobId) || null;
        const key = groupKey(resume, job);
        if (!key) {
          masters.push(versionHtml(resume, job));
          continue;
        }
        if (!groups.has(key)) {
          const label = job ? jobLabel(job) : resume.jobId ? '岗位已删' : '未归类';
          groups.set(key, { key, job, label, versions: [] });
        }
        groups.get(key).versions.push(resume);
      }
      const entries = Array.from(groups.values()).sort((a, b) => Number(Boolean(b.job)) - Number(Boolean(a.job)));
      return `${masters.length ? `<div class="resume-items resume-masters">${masters.join('')}</div>` : ''}
        ${entries.length ? `<div class="resume-job-chips" role="group" aria-label="按岗位展开简历版本">
          ${entries.map(({ key, label, job, versions }, index) => {
            const expanded = key === expandedGroup;
            return `<button type="button" class="resume-job-chip" data-testid="resume-job-group" data-action="toggle-resume-group"
              data-group="${escapeHtml(key)}" data-job-id="${escapeHtml(job?.id || '')}" aria-expanded="${expanded}" aria-controls="resume-group-${index}">
              <span>${escapeHtml(label)}</span><small>${versions.length} 版</small><span aria-hidden="true">${expanded ? '▴' : '▾'}</span>
            </button>`;
          }).join('')}
        </div>` : ''}
        ${entries.map(({ key, label, job, versions }, index) => {
          const expanded = key === expandedGroup;
          return `<div id="resume-group-${index}" class="resume-group${expanded ? ' is-expanded' : ''}" role="group" aria-label="${escapeHtml(label)}">
            ${expanded ? `<div class="resume-group-title">${escapeHtml(label)} · 共 ${versions.length} 版</div>` : ''}
            <div class="resume-items">${versions.map((resume, i) => versionHtml(resume, job, {
              summary: !expanded && !i ? label : '',
              hidden: !expanded && i > 0,
            })).join('')}</div>
          </div>`;
        }).join('')}`;
    }

    /* ------------------------- 编辑器 HTML ------------------------- */
    function itemHeadToolsHtml(content, item, idx) {
      const itemId = item && item.id ? String(item.id) : '';
      const linkInfo = getItemLinksSummary(content, itemId);
      const itemLock = itemId ? getLockStatusForAnchor({ kind: 'item', itemId, customSectionId: null }) : { locked: false, manual: false };
      const lockTitle = itemLock.locked
        ? (itemLock.manual ? '包含手改保护（点击解除）' : '已锁定此经历（点击解锁）')
        : '锁定此段经历，防止 AI 改写';
      const titlePreview = String(item.title || item.org || ITEM_TYPE_LABELS[item.type] || '经历').trim();
      return `<div class="side-item-tools">
        ${itemId ? `<button type="button" class="item-pick-chip" data-pick-item="${escapeHtml(itemId)}" title="选中此段经历作为 AI 作用范围">${escapeHtml(titlePreview.length > 12 ? `${titlePreview.slice(0, 12)}…` : titlePreview)}</button>` : ''}
        ${itemId ? `<button type="button" class="item-link-chip${linkInfo.hasLinks ? ' has-links' : ''}" data-action="open-link-editor" data-item-id="${escapeHtml(itemId)}" data-testid="item-link-btn-${escapeHtml(itemId)}" title="新增或编辑该经历的作品链接（GitHub / 在线演示 / 作品集 / 自定义）">${UI_ICONS.link}<span class="link-chip-text">${escapeHtml(linkInfo.label)}</span></button>` : ''}
        ${itemId ? `<button type="button" class="lock-btn${itemLock.locked ? ' is-locked' : ''}${itemLock.manual ? ' is-manual-locked' : ''}" data-action="toggle-item-lock" data-item-id="${escapeHtml(itemId)}" data-testid="lock-item-${escapeHtml(itemId)}" aria-pressed="${itemLock.locked ? 'true' : 'false'}" title="${escapeHtml(lockTitle)}" aria-label="${escapeHtml(lockTitle)}">${itemLock.locked ? UI_ICONS.lock : UI_ICONS.unlock}</button>` : ''}
      </div>`;
    }

    function editorItemHtml(item, idx) {
      const bulletLines = getItemRawLines(item);
      const group = `item:${idx}:bullets`;
      const itemId = item && item.id ? String(item.id) : '';
      return `<div class="editor-item side-edit-item" data-index="${idx}" data-item-id="${escapeHtml(itemId)}">
        <div class="editor-item-head">
          <div class="row">
            <span class="badge badge-primary">${escapeHtml(ITEM_TYPE_LABELS[item.type] || '经历')}</span>
            <select class="select select-sm" data-bind="edit.item.type" data-index="${idx}" aria-label="条目类型">
              <option value="education" ${item.type === 'education' ? 'selected' : ''}>教育</option>
              <option value="experience" ${item.type === 'experience' ? 'selected' : ''}>工作 / 实习</option>
              <option value="project" ${item.type === 'project' ? 'selected' : ''}>项目</option>
            </select>
          </div>
          <div class="row editor-item-right">
            ${itemHeadToolsHtml(editorDraft, item, idx)}
            <button type="button" class="btn btn-ghost btn-sm btn-icon" data-action="editor-remove-item" data-index="${idx}" aria-label="删除该条目" title="删除该条目">${icons.trash}</button>
          </div>
        </div>
        <div class="form-grid">
          <label class="field"><span class="label">标题 / 岗位 / 项目名</span><input class="input" data-bind="edit.item.title" data-index="${idx}" data-edit-target="item:${idx}:title" value="${escapeHtml(item.title)}"></label>
          <label class="field"><span class="label">公司 / 学校 / 组织</span><input class="input" data-bind="edit.item.org" data-index="${idx}" data-edit-target="item:${idx}:org" value="${escapeHtml(item.org)}"></label>
          <label class="field"><span class="label">角色 / 专业</span><input class="input" data-bind="edit.item.role" data-index="${idx}" data-edit-target="item:${idx}:role" value="${escapeHtml(item.role)}"></label>
          <div class="field-row">
            <label class="field"><span class="label">开始时间</span><input class="input" data-bind="edit.item.start" data-index="${idx}" data-edit-target="item:${idx}:start" value="${escapeHtml(item.start)}"></label>
            <label class="field"><span class="label">结束时间</span><input class="input" data-bind="edit.item.end" data-index="${idx}" data-edit-target="item:${idx}:end" value="${escapeHtml(item.end)}"></label>
          </div>
          <div class="field field-full">
            <div class="field-label-row">
              <span class="label">要点（每行一条；可直接编辑与格式）</span>
              <button type="button" class="btn btn-ghost btn-sm emphasis-toggle" data-action="resume-emphasis-toggle" data-testid="resume-emphasis-toggle" data-emphasis-for="edit-bullets-${idx}">${icons.sparkles} 重点强调</button>
            </div>
            ${richEditorLinesHtml({ lines: bulletLines, targetPrefix: group, group, scope: 'editor', fieldKey: 'edit.item.bullets', itemIndex: idx, placeholder: '输入要点', testId: 'resume-item-rich-bullets', addTestId: 'resume-item-bullets-add-line', lockLookup: getLockStatusForLegacyLine })}
            <textarea class="rich-source" id="edit-bullets-${idx}" data-bind="edit.item.bullets" data-index="${idx}" data-testid="resume-item-bullets" aria-hidden="true" tabindex="-1">${escapeHtml((item.bullets || []).join('\n'))}</textarea>
          </div>
          <label class="field field-full"><span class="label">标签（逗号分隔）</span><input class="input" data-bind="edit.item.tags" data-index="${idx}" value="${escapeHtml((item.tags || []).join('，'))}"></label>
        </div>
      </div>`;
    }

    function draftQuickItemHtml(item, idx) {
      const itemId = item && item.id ? String(item.id) : '';
      return `<div class="quick-item editor-item side-edit-item" data-index="${idx}" data-item-id="${escapeHtml(itemId)}">
        <div class="editor-item-head">
          <div class="row">
            <span class="badge badge-primary">${escapeHtml(ITEM_TYPE_LABELS[item.type] || '经历')}</span>
            <select class="select select-sm" data-bind="item.type" data-index="${idx}" aria-label="条目类型">
              <option value="education" ${item.type === 'education' ? 'selected' : ''}>教育</option>
              <option value="experience" ${item.type === 'experience' ? 'selected' : ''}>工作 / 实习</option>
              <option value="project" ${item.type === 'project' ? 'selected' : ''}>项目</option>
            </select>
          </div>
          <div class="row editor-item-right">
            ${itemHeadToolsHtml(draft, item, idx)}
            <button type="button" class="btn btn-ghost btn-sm btn-icon" data-action="remove-item" data-index="${idx}" aria-label="删除该经历条目" title="删除该经历条目">${icons.trash}</button>
          </div>
        </div>
        <div class="form-grid">
          <label class="field"><span class="label">标题 / 岗位 / 项目名</span><input class="input" data-bind="item.title" data-index="${idx}" data-edit-target="item:${idx}:title" value="${escapeHtml(item.title || '')}"></label>
          <label class="field"><span class="label">公司 / 学校 / 组织</span><input class="input" data-bind="item.org" data-index="${idx}" data-edit-target="item:${idx}:org" value="${escapeHtml(item.org || '')}"></label>
          <label class="field"><span class="label">角色 / 专业</span><input class="input" data-bind="item.role" data-index="${idx}" data-edit-target="item:${idx}:role" value="${escapeHtml(item.role || '')}"></label>
          <div class="field-row">
            <label class="field"><span class="label">开始时间</span><input class="input" data-bind="item.start" data-index="${idx}" data-edit-target="item:${idx}:start" value="${escapeHtml(item.start || '')}"></label>
            <label class="field"><span class="label">结束时间</span><input class="input" data-bind="item.end" data-index="${idx}" data-edit-target="item:${idx}:end" value="${escapeHtml(item.end || '')}"></label>
          </div>
          <div class="field field-full">
            <span class="label">要点（每行一条；选中文字可用顶部工具栏加粗 / 下划线 / 小标题 / 重点）</span>
            ${richEditorLinesHtml({ lines: getItemRawLines(item), targetPrefix: `item:${idx}:bullets`, group: `item:${idx}:bullets`, scope: 'draft', fieldKey: 'quick.item.bullets', itemIndex: idx, placeholder: '输入要点', testId: `draft-item-rich-bullets-${idx}`, addTestId: `draft-item-bullets-add-line-${idx}`, lockLookup: getLockStatusForLegacyLine })}
            <textarea class="rich-source" id="draft-item-bullets-${idx}" data-bind="item.bullets" data-index="${idx}" data-testid="draft-item-bullets" aria-hidden="true" tabindex="-1">${escapeHtml((item.bullets || []).join('\n'))}</textarea>
          </div>
          <label class="field field-full"><span class="label">标签（逗号分隔）</span><input class="input" data-bind="item.tags" data-index="${idx}" data-edit-target="item:${idx}:tags" value="${escapeHtml((item.tags || []).join('，'))}"></label>
        </div>
      </div>`;
    }

    function sectionTitleForContent(content, id) {
      const titles = normalizeSectionTitles((content && content.sectionTitles) || {}, (content && content.customSections) || []);
      if (id === 'summary') return titles.summary || '个人优势';
      if (id === 'experience') return titles.experience || '工作经历';
      if (id === 'project') return titles.project || '项目经历';
      if (id === 'education') return titles.education || '教育经历';
      if (id === 'skills') return titles.skills || '专业技能';
      const sec = ((content && content.customSections) || []).find((x) => x && x.id === id);
      return normalizeResumeSpacing((sec && sec.title) || '').trim() || '自定义章节';
    }

    function sectionHasContent(content, id) {
      if (!content) return false;
      if (id === 'summary') return getSummaryRawLines(content).some((l) => String(l || '').trim());
      if (id === 'skills') return Boolean((content.skills || []).some((s) => String(s || '').trim()) || (content.skillLines || []).some((l) => l && (String(l.label || '').trim() || String(l.content || '').trim())));
      if (['experience', 'project', 'education'].includes(id)) return (content.items || []).some((it) => it && it.type === id);
      const sec = ((content && content.customSections) || []).find((x) => x && x.id === id);
      if (!sec) return false;
      if (sec.kind === 'entries') return (sec.items || []).some((it) => it && (it.title || it.org || it.role || it.start || it.end || (it.bullets || []).some((b) => String(b || '').trim())));
      return (sec.lines || []).some((l) => String(l || '').trim());
    }

    function rightAddItemsHtml(scope) {
      if (scope === 'editor') {
        return `<div class="side-add-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-action="editor-add-item" data-type="education" data-testid="resume-add-item-education">${icons.plus} 教育</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="editor-add-item" data-type="experience" data-testid="resume-add-item-experience">${icons.plus} 工作 / 实习</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="editor-add-item" data-type="project" data-testid="resume-add-item-project">${icons.plus} 项目</button>
        </div>`;
      }
      return `<div class="side-add-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-action="add-item" data-type="education" data-testid="profile-add-item">${icons.plus} 教育</button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="add-item" data-type="experience" data-testid="draft-add-item-experience">${icons.plus} 工作 / 实习</button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="add-item" data-type="project" data-testid="draft-add-item-project">${icons.plus} 项目</button>
      </div>`;
    }

    function sectionHeadRowHtml(dot, title, sectionId, extraHtml = '') {
      const secLock = getLockStatusForAnchor({ kind: 'section', sectionId });
      const lockTitle = secLock.locked
        ? (secLock.manual ? '板块含手改保护（点击解除）' : '已锁定此板块（点击解锁）')
        : '锁定此板块，AI 改写时自动跳过';
      return `<div class="edit-sec-head">
        <div class="edit-sec-title" data-pick-section="${escapeHtml(sectionId)}" title="点击将「${escapeHtml(title)}」设为 AI 作用板块"><span class="edit-sec-dot">${dot}</span>${escapeHtml(title)}</div>
        <div class="edit-sec-actions">
          ${extraHtml}
          <button type="button" class="lock-btn${secLock.locked ? ' is-locked' : ''}${secLock.manual ? ' is-manual-locked' : ''}" data-action="toggle-section-lock" data-section-id="${escapeHtml(sectionId)}" data-testid="lock-section-${escapeHtml(sectionId)}" aria-pressed="${secLock.locked ? 'true' : 'false'}" title="${escapeHtml(lockTitle)}" aria-label="${escapeHtml(lockTitle)}">${secLock.locked ? UI_ICONS.lock : UI_ICONS.unlock}</button>
        </div>
      </div>`;
    }

    function orderedEditorSectionsHtml(scope, content, options = {}) {
      const include = typeof options.include === 'function' ? options.include : () => true;
      const order = normalizeSectionOrder(content.sectionOrder, content.customSections || []);
      const customSections = Array.isArray(content.customSections) ? content.customSections : [];
      const parts = [];
      for (const id of order) {
        if (!include(id)) continue;
        if (id === 'summary') {
          const lines = getSummaryRawLines(content);
          if (!lines.some((l) => String(l || '').trim())) continue;
          const summaryRich = richEditorLinesHtml({
            lines,
            targetPrefix: 'summary',
            group: 'summary',
            scope,
            fieldKey: scope === 'editor' ? 'edit.basic.summary' : 'quick.basic.summary',
            placeholder: '输入个人优势 / 简介',
            testId: scope === 'editor' ? 'resume-summary' : 'draft-rich-summary',
            addTestId: scope === 'editor' ? 'resume-summary-add-line' : 'draft-summary-add-line',
            lockLookup: getLockStatusForLegacyLine,
          });
          parts.push(`<div class="side-edit-section side-edit-summary" data-section-id="summary">
            ${sectionHeadRowHtml('✦', sectionTitleForContent(content, 'summary'), 'summary')}
            ${summaryRich}
            ${scope === 'editor' ? `<div class="rich-lines-actions"><button type="button" class="btn btn-ghost btn-sm emphasis-toggle" data-action="resume-emphasis-toggle" data-testid="resume-emphasis-toggle" data-emphasis-for="edit-basic-summary">${icons.sparkles} 重点强调</button></div><textarea class="rich-source" id="edit-basic-summary" data-bind="edit.basic.summary" data-testid="resume-summary-source" aria-hidden="true" tabindex="-1">${escapeHtml((content.basic && content.basic.summary) || '')}</textarea>` : ''}
          </div>`);
          continue;
        }
        if (['experience', 'project', 'education'].includes(id)) {
          const items = (content.items || []).map((it, idx) => ({ it, idx })).filter((x) => x.it && x.it.type === id);
          if (!items.length) continue;
          const extra = id === 'project'
            ? `<button type="button" class="item-link-chip${(content.links || []).length ? ' has-links' : ''}" data-action="open-link-editor" data-item-id="" data-testid="manage-all-links-btn" title="管理作品链接（GitHub / 演示 / 作品集 / 自定义）">${UI_ICONS.link}<span class="link-chip-text">${(content.links || []).length ? `全部链接 (${content.links.length})` : '+ 作品链接'}</span></button>`
            : '';
          parts.push(`<div class="side-edit-section" data-section-id="${id}">
            ${sectionHeadRowHtml('▣', sectionTitleForContent(content, id), id, extra)}
            ${items.map(({ it, idx }) => (scope === 'editor' ? editorItemHtml(it, idx) : draftQuickItemHtml(it, idx))).join('')}
          </div>`);
          continue;
        }
        if (id === 'skills') {
          if (!include('skills') || !sectionHasContent(content, 'skills')) continue;
          const flatBind = scope === 'editor' ? 'edit.skills' : 'skills';
          const flatTestId = scope === 'editor' ? 'resume-skills' : 'draft-inline-skills';
          parts.push(`<div class="side-edit-section side-edit-skills" data-section-id="skills">
            ${sectionHeadRowHtml('▦', sectionTitleForContent(content, 'skills'), 'skills')}
            <label class="field"><span class="label">技能（逗号、顿号或换行分隔）</span><textarea class="textarea" rows="2" data-bind="${flatBind}" data-edit-target="skills" data-testid="${flatTestId}">${escapeHtml((content.skills || []).join('，'))}</textarea></label>
            ${skillLinesEditorHtml(scope)}
          </div>`);
          continue;
        }
        if (!include(id)) continue;
        const secIdx = customSections.findIndex((x) => x && x.id === id);
        const sec = secIdx >= 0 ? customSections[secIdx] : null;
        if (!sec || !sectionHasContent(content, id)) continue;
        parts.push(`<div class="side-edit-section side-edit-custom" data-section-id="custom:${escapeHtml(id)}">
          ${sectionHeadRowHtml('▤', sectionTitleForContent(content, id), `custom:${id}`)}
          ${customSectionCardHtml(sec, secIdx, scope, { collapsible: true })}
        </div>`);
      }
      const actions = options.addActions === false ? '' : rightAddItemsHtml(scope);
      if (!parts.length) {
        return `<div class="empty compact-empty"><p>当前暂无可编辑内容</p><p class="muted">可在下方页签补充基本信息／技能／自定义栏目，或点击下方按钮添加经历条目。</p></div>${actions}`;
      }
      const containerId = scope === 'editor' ? 'editor-content-sections' : 'draft-content-sections';
      return `<div class="side-ordered-sections" id="${containerId}" data-testid="${containerId}">${parts.join('')}</div>${actions}`;
    }

    function rightEditorTabsHtml() {
      const tabs = [
        ['items', '经历条目'],
        ['basic', '基本信息'],
        ['skills', '专业技能'],
        ['custom', '自定义栏目'],
      ];
      const tabHtml = tabs.map(([id, label]) => `<button type="button" class="mini-tab${profileTab === id ? ' active' : ''}" role="tab" aria-selected="${profileTab === id ? 'true' : 'false'}" aria-controls="profile-panel-${id}" data-action="profile-tab" data-tab="${id}" data-testid="editor-tab-${id}">${label}</button>`).join('');
      return `<div class="profile-tabs mini-tabs right-editor-tabs" role="tablist" aria-label="右侧编辑页签">${tabHtml}</div>`;
    }

    function rightPanelHtml(id, inner) {
      return `<div class="profile-tab-panel right-editor-panel" id="profile-panel-${id}" data-profile-panel="${id}" role="tabpanel" ${profileTab === id ? '' : 'hidden'}>${inner}</div>`;
    }

    function rightBasicFieldsEditorHtml() {
      const b = (editorDraft && editorDraft.basic) || {};
      return `<div class="form-section">
        <h4 class="form-section-title">基本信息</h4>
        <div class="form-grid">
          <label class="field"><span class="label">姓名</span><input class="input" data-testid="resume-basic-name" data-bind="edit.basic.name" data-edit-target="basic.name" value="${escapeHtml(b.name || '')}" autocomplete="off"></label>
          <label class="field"><span class="label">求职方向 / 当前职位</span><input class="input" data-testid="resume-basic-title" data-bind="edit.basic.title" data-edit-target="basic.title" value="${escapeHtml(b.title || '')}" autocomplete="off"></label>
          <label class="field"><span class="label">邮箱</span><input class="input" type="email" data-testid="resume-basic-email" data-bind="edit.basic.email" data-edit-target="basic.email" value="${escapeHtml(b.email || '')}" autocomplete="off"></label>
          <label class="field"><span class="label">手机</span><input class="input" data-testid="resume-basic-phone" data-bind="edit.basic.phone" data-edit-target="basic.phone" value="${escapeHtml(b.phone || '')}" autocomplete="off"></label>
          <label class="field"><span class="label">所在城市</span><input class="input" data-testid="resume-basic-location" data-bind="edit.basic.location" data-edit-target="basic.location" value="${escapeHtml(b.location || '')}" autocomplete="off"></label>
        </div>
      </div>`;
    }

    function rightBasicPanelHtml(scope) {
      if (scope === 'editor') {
        return `${rightBasicFieldsEditorHtml()}${editorPhotoBlockHtml()}${customFieldsBlockHtml('editor')}`;
      }
      return `${basicFieldsHtml()}${profilePhotoBlockHtml()}${customFieldsBlockHtml('profile')}`;
    }

    function rightSkillsPanelHtml(scope) {
      const content = scope === 'editor' ? editorDraft : draft;
      const flatBind = scope === 'editor' ? 'edit.skills' : 'skills';
      const flatTestId = scope === 'editor' ? 'resume-skills' : 'profile-skills';
      const skillScope = scope === 'editor' ? 'editor' : 'profile';
      return `<div class="form-section">
        <h4 class="form-section-title">专业技能</h4>
        <label class="field"><span class="label">技能（用逗号、顿号或换行分隔）</span><textarea class="textarea" rows="2" data-bind="${flatBind}" data-edit-target="skills" data-testid="${flatTestId}" placeholder="如：JavaScript, React, TypeScript, 性能优化">${escapeHtml(((content && content.skills) || []).join('，'))}</textarea></label>
        ${skillLinesEditorHtml(skillScope)}
      </div>`;
    }

    function rightCustomPanelHtml(scope) {
      return scope === 'editor' ? customSectionsBlockHtml('editor') : customSectionsBlockHtml('profile');
    }

    function editorHtml() {
      const resume = getSelectedResume();
      const c = editorDraft;
      const includeItems = (id) => id === 'summary' || ['experience', 'project', 'education'].includes(id);
      const historyCount = resume && Array.isArray(resume.history) ? resume.history.length : 0;
      const revText = resume && resume.revision ? ` · v${resume.revision}` : '';
      return `<div class="editor-inner" data-testid="resume-editor">
        <div class="card-head">
          <div>
            <h3 class="section-title">编辑简历</h3>
            <p class="muted">${resume ? `${escapeHtml(KIND_LABELS[resume.kind] || '简历')}${revText}${resume.updatedAt ? ` · 上次更新 ${escapeHtml(fmtDate(resume.updatedAt, true))}` : ''}` : '编辑内容'}</p>
          </div>
          <div class="row editor-actions">
            <span class="editor-dirty-status" data-testid="resume-dirty-status" id="resume-dirty-status" role="status" aria-live="polite">已保存</span>
            <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-history-panel" data-testid="resume-history-toggle" aria-expanded="${historyPanelOpen ? 'true' : 'false'}">${UI_ICONS.history} 历史快照${historyCount ? ` (${historyCount})` : ''}</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="resume-save" data-testid="resume-save">${icons.save} 保存简历</button>
            <button type="button" class="btn btn-danger btn-sm" data-action="resume-delete" data-testid="resume-delete">${icons.trash} 删除</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="close-editor">返回草稿</button>
          </div>
        </div>
        <div id="resume-history-slot">${renderHistoryPanelHtml(resume, historyPanelOpen)}</div>
        <div class="editor-top">
          <label class="field"><span class="label">简历名称</span><input class="input" data-testid="resume-name" data-bind="edit.name" value="${escapeHtml(editorName)}" placeholder="如：主简历 / 云杉科技定制版" autocomplete="off"></label>
          <label class="field"><span class="label">关联岗位</span>${jobSelectHtml('resume-job-select', editorJobId)}</label>
        </div>
        <p class="emphasis-status" data-testid="emphasis-status" id="emphasis-status" role="status" aria-live="polite">保存前不改原经历库。</p>
        ${rightEditorTabsHtml()}
        <div class="resume-content right-editor-content" data-testid="resume-content">
          ${rightPanelHtml('items', orderedEditorSectionsHtml('editor', c, { include: includeItems, addActions: true }))}
          ${rightPanelHtml('basic', rightBasicPanelHtml('editor'))}
          ${rightPanelHtml('skills', rightSkillsPanelHtml('editor'))}
          ${rightPanelHtml('custom', rightCustomPanelHtml('editor'))}
        </div>
      </div>`;
    }

    function draftQuickEditorHtml() {
      const includeItems = (id) => id === 'summary' || ['experience', 'project', 'education'].includes(id);
      return `<div class="inline-editor-inner draft-inline-inner" data-testid="resume-draft-editor">
        <div class="card-head">
          <div>
            <h3 class="section-title">左右对照编辑</h3>
            <p class="muted">当前编辑个人经历库草稿；修改后点击「保存经历库」写入本机。</p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="save-profile" data-testid="draft-inline-save">${icons.save} 保存经历库</button>
        </div>
        ${rightEditorTabsHtml()}
        <form class="profile-form right-editor-form" id="profile-form" data-testid="profile-form" novalidate autocomplete="off">
          ${rightPanelHtml('items', orderedEditorSectionsHtml('draft', draft, { include: includeItems, addActions: true }))}
          ${rightPanelHtml('basic', rightBasicPanelHtml('draft'))}
          ${rightPanelHtml('skills', rightSkillsPanelHtml('draft'))}
          ${rightPanelHtml('custom', rightCustomPanelHtml('draft'))}
        </form>
      </div>`;
    }

    function applyProfileTabState() {
      const panels = Array.from(container.querySelectorAll('[data-profile-panel]'));
      for (const panel of panels) panel.hidden = panel.dataset.profilePanel !== profileTab;
      const tabs = Array.from(container.querySelectorAll('[data-action="profile-tab"]'));
      for (const tab of tabs) {
        const active = tab.dataset.tab === profileTab;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
      }
    }

    function refreshRightEditor() {
      if (editorDraft) renderEditor();
      else renderDraftInlineEditor();
      applyProfileTabState();
      if (typeof syncLayoutControls === 'function') syncLayoutControls();
    }

    function renderProfileFields() {
      refreshRightEditor();
    }

    function renderProfileItems() {
      refreshRightEditor();
    }

    function renderList() {
      const wrap = q('#resume-list');
      if (wrap) wrap.innerHTML = resumeListHtml();
    }

    function applyPastePanelState() {
      const panel = q('#paste-panel');
      if (panel) panel.hidden = !pastePanelOpen;
      const btn = q('[data-testid="toggle-paste-import"]');
      if (btn) {
        btn.setAttribute('aria-expanded', pastePanelOpen ? 'true' : 'false');
        btn.innerHTML = `改用粘贴文本导入 ${pastePanelOpen ? '▴' : '▾'}`;
      }
    }

    function applyImportHelpState() {
      const panel = q('#import-help');
      if (panel) panel.hidden = !importHelpOpen;
      const btn = q('[data-testid="toggle-import-help"]');
      if (btn) btn.setAttribute('aria-expanded', importHelpOpen ? 'true' : 'false');
    }

    function applyLayoutPanelState() {
      const panel = q('#layout-panel');
      if (panel) panel.hidden = !layoutPanelOpen;
      const btn = q('[data-testid="toggle-layout-panel"]');
      if (btn) {
        btn.setAttribute('aria-expanded', layoutPanelOpen ? 'true' : 'false');
        btn.innerHTML = layoutPanelOpen ? '版式微调 ▴' : '版式微调 ▾';
      }
      const summary = q('#layout-summary');
      if (summary) summary.hidden = layoutPanelOpen;
    }

    function applySplitState() {
      const split = q('[data-testid="resume-split-view"]');
      if (split) split.classList.toggle('is-split', splitOpen);
      const pane = q('.resume-inline-editor-pane');
      if (pane) pane.hidden = !splitOpen;
      const card = q('.preview-card');
      if (card) card.classList.toggle('is-editor-collapsed', !splitOpen);
      const toolbar = q('[data-testid="resume-format-toolbar"]');
      if (toolbar) toolbar.hidden = !splitOpen;
      const note = q('.split-note');
      if (note) note.hidden = !splitOpen;
      const btn = q('[data-testid="toggle-split-editor"]');
      if (btn) {
        btn.setAttribute('aria-expanded', splitOpen ? 'true' : 'false');
        btn.classList.toggle('is-active', splitOpen);
        btn.textContent = splitOpen ? '收起对照编辑' : '展开对照编辑';
      }
    }

    function setSplitOpen(open, opts = {}) {
      splitOpen = Boolean(open);
      saveUiPrefs();
      applySplitState();
      if (splitOpen && opts.render !== false) {
        if (editorDraft) renderEditor();
        else renderDraftInlineEditor();
      }
      schedulePreviewLayout();
      updateFormatToolbar();
    }

    function updateOrderBadge() {
      const badge = q('#order-badge');
      if (!badge) return;
      const content = currentPreviewContent();
      const customSections = (content && content.customSections) || [];
      const order = normalizeSectionOrder(content && content.sectionOrder, customSections);
      const defaultFull = normalizeSectionOrder(DEFAULT_SECTION_ORDER, customSections);
      if (order.join('|') === defaultFull.join('|')) {
        badge.textContent = '默认顺序';
        badge.classList.remove('is-custom');
      } else {
        const names = order.slice(0, 2).map((id) => sectionTitleForContent(content, id));
        badge.textContent = `已自定义顺序 · ${names.join(' → ')}…`;
        badge.classList.add('is-custom');
      }
    }

    function remapOrderForContent(order, content) {
      const customSections = (content && content.customSections) || [];
      const customIds = new Set(customSections.map((sec) => sec && sec.id).filter(Boolean));
      const source = Array.isArray(order) ? order : [];
      const builtin = source.filter((id) => DEFAULT_SECTION_ORDER.includes(id));
      for (const id of DEFAULT_SECTION_ORDER) if (!builtin.includes(id)) builtin.push(id);
      const customOrdered = source.filter((id) => customIds.has(id));
      for (const sec of customSections) if (sec && sec.id && !customOrdered.includes(sec.id)) customOrdered.push(sec.id);
      return normalizeSectionOrder([...builtin, ...customOrdered], customSections);
    }

    function renderOrderModal() {
      const overlay = q('#order-overlay');
      if (overlay) overlay.hidden = !orderModalOpen;
      const list = q('#order-list');
      if (!list) return;
      const content = currentPreviewContent();
      const customSections = (content && content.customSections) || [];
      const order = normalizeSectionOrder(orderDraft.length ? orderDraft : content.sectionOrder, customSections);
      list.innerHTML = order.map((id, idx) => {
        const empty = !sectionHasContent(content, id);
        const title = sectionTitleForContent(content, id);
        return `<li class="order-row" data-order-row="${escapeHtml(id)}">
          <span class="order-num">${idx + 1}</span>
          <span class="order-name">${escapeHtml(title)}${empty ? '<span class="order-empty">（空，预览不显示）</span>' : ''}</span>
          <span class="order-actions">
            <button type="button" class="order-btn" data-action="order-move" data-dir="up" data-index="${idx}" ${idx === 0 ? 'disabled' : ''} aria-label="上移${escapeHtml(title)}">↑</button>
            <button type="button" class="order-btn" data-action="order-move" data-dir="down" data-index="${idx}" ${idx === order.length - 1 ? 'disabled' : ''} aria-label="下移${escapeHtml(title)}">↓</button>
          </span>
        </li>`;
      }).join('');
    }

    function openOrderModal() {
      const content = currentPreviewContent();
      orderDraft = normalizeSectionOrder(content.sectionOrder, content.customSections || []);
      orderModalOpen = true;
      renderOrderModal();
      const closeBtn = q('[data-testid="order-close"]');
      if (closeBtn && typeof closeBtn.focus === 'function') { try { closeBtn.focus(); } catch { /* ignore */ } }
    }

    function closeOrderModal() {
      orderModalOpen = false;
      renderOrderModal();
    }

    function applyOrderPreset(preset) {
      const content = currentPreviewContent();
      const customSections = (content && content.customSections) || [];
      const base = orderPresets[preset] || orderPresets.default;
      const customIds = customSections.map((sec) => sec && sec.id).filter(Boolean);
      orderDraft = normalizeSectionOrder([...base, ...customIds], customSections);
      renderOrderModal();
    }

    function applyOrderDraft() {
      const content = currentPreviewContent();
      if (!content) return;
      content.sectionOrder = normalizeSectionOrder(orderDraft, content.customSections || []);
      content.sectionTitles = normalizeSectionTitles(content.sectionTitles, content.customSections || []);
      orderModalOpen = false;
      if (editorDraft) { renderEditor(); updateEditorDirtyStatus(); }
      else { markDraftDirty(); if (!editorDraft) renderDraftInlineEditor(); }
      renderOrderModal();
      updatePreview();
      updateOrderBadge();
      toast('已应用模块顺序 · 预览与导出顺序已更新', 'success');
    }

    function renderImportOrderChoice(active) {
      const wrap = q('#import-order-choice');
      if (!wrap) return;
      if (!pendingImportOrder) {
        wrap.hidden = true;
        wrap.innerHTML = '';
        return;
      }
      const pending = pendingImportOrder;
      if (active === 'original' || active === 'mine') pending.activeChoice = active;
      else if (!pending.activeChoice) pending.activeChoice = 'original';
      const currentActive = pending.activeChoice;
      const saved = readSavedDefaultOrder();
      const defaultOrder = saved || pending.previousOrder;
      const canMine = Array.isArray(defaultOrder) && defaultOrder.length > 0;
      const savedLabel = saved ? '套用我的默认顺序' : '套用我导入前的顺序';
      wrap.hidden = false;
      wrap.innerHTML = `<div class="import-order-choice" data-testid="import-order-choice">
        <span>模块顺序：<strong>${currentActive === 'original' ? '按原稿顺序' : '已套用自定义顺序'}</strong>（默认保持原稿顺序，不会静默覆盖你已手排的顺序）</span>
        <div class="row">
          <button type="button" class="btn btn-ghost btn-sm" data-action="import-order-choice" data-choice="original" data-testid="import-order-original" ${currentActive === 'original' ? 'disabled' : ''}>按原稿顺序</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="import-order-choice" data-choice="mine" data-testid="import-order-mine" ${canMine ? '' : 'disabled'}>${savedLabel}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="import-order-choice" data-choice="save-default" data-testid="import-order-save-default">保存当前顺序为我的默认顺序</button>
        </div>
      </div>`;
    }

    function renderDraftInlineEditor() {
      const pane = q('#draft-inline-editor');
      if (!pane) return;
      if (editorDraft) {
        pane.hidden = true;
        pane.innerHTML = '';
        return;
      }
      pane.hidden = false;
      pane.innerHTML = draftQuickEditorHtml();
      applyProfileTabState();
    }

    function renderEditor() {
      const card = q('#editor-card');
      if (!card) return;
      if (!editorDraft) {
        card.hidden = true;
        card.innerHTML = '';
        editorBaseline = null;
        syncLayoutControls();
        updateEditorDirtyStatus();
        renderDraftInlineEditor();
        return;
      }
      card.hidden = false;
      card.innerHTML = editorHtml();
      applyProfileTabState();
      renderDraftInlineEditor();
      if (editorBaseline === null) editorBaseline = editorSnapshot();
      updateOptimizeBaseHint();
      syncLayoutControls();
      updateEditorDirtyStatus();
    }

    function updateOptimizeBaseHint() {
      const hint = q('#optimize-base-hint');
      if (!hint) return;
      const target = currentOptimizeTarget();
      hint.textContent = `作用对象：${target.label}${target.jobId ? '（将参考关联岗位关键词）' : ''}`;
    }

    function currentOptimizeBase() {
      return normalizeClientProfile(currentPreviewContent());
    }

    function currentOptimizeTarget() {
      const selected = getSelectedResume();
      if (editorDraft) {
        return {
          key: `resume:${selectedId || 'editing'}:${editorJobId}`,
          jobId: findJob(editorJobId)?.id || '',
          label: `简历「${editorName || (selected && selected.name) || '未命名简历'}」`,
        };
      }
      return { key: 'draft', label: '个人经历库草稿（未保存前不改原经历库）', jobId: '' };
    }

    function optimizeTargetSignature(content) {
      try { return JSON.stringify(normalizeClientProfile(content || {})); } catch { return ''; }
    }

    function isOptimizeResultStale(result) {
      if (!result) return true;
      const target = currentOptimizeTarget();
      return result.targetKey !== target.key || result.baseSignature !== optimizeTargetSignature(currentOptimizeBase());
    }

    function stopOptimizeTimer() {
      if (optimizeTimer) {
        clearInterval(optimizeTimer);
        optimizeTimer = 0;
      }
    }

    function abortOptimizeRequest() {
      if (optimizeController) {
        try { optimizeController.abort(); } catch { /* ignore */ }
        optimizeController = null;
      }
    }

    function resetOptimizeState() {
      optimizeRunToken += 1;
      abortOptimizeRequest();
      stopOptimizeTimer();
      optimizeLoading = false;
      optimizeLoadingLocal = false;
      optimizeError = null;
      optimizeConfirmReplace = false;
      optimizeApplyNotice = '';
      optimizeResults = { conservative: null, aggressive: null };
      optimizeActiveMode = 'conservative';
    }

    function startOptimizeTimer() {
      stopOptimizeTimer();
      optimizeStartedAt = Date.now();
      optimizeTimer = setInterval(() => {
        const sec = Math.max(0, Math.floor((Date.now() - optimizeStartedAt) / 1000));
        const el = q('#optimize-elapsed');
        if (el) el.textContent = String(sec);
        const bar = q('#optimize-progress');
        if (bar) bar.style.width = `${Math.min(92, 8 + sec * 8)}%`;
      }, 250);
    }

    function formatOptimizeDuration(ms) {
      const n = Math.max(0, Number(ms) || 0);
      if (n < 1000) return `${Math.round(n)}ms`;
      return `${(n / 1000).toFixed(1)}s`;
    }

    function optimizeModelLabel() {
      const st = (ctx.getState && ctx.getState()) || {};
      const ai = st.ai || st.settings || {};
      return String(ai.textModel || 'qwen-plus');
    }

    function classifyOptimizeError(err, mode, elapsedMs, local) {
      const code = String((err && err.code) || '')
      const message = String((err && err.message) || 'AI 优化失败')
      const elapsedSec = Math.max(0, Math.round((Number(elapsedMs) || 0) / 1000))
      const tm = message.match(/（(\d+)\s*秒）/) || message.match(/(\d+)\s*秒/)
      const timeoutSec = tm ? Number(tm[1]) : null
      const base = { mode, code, message, elapsedMs, elapsedSec, timeoutSec, local: Boolean(local) }
      if (local) {
        return { ...base, kind: 'local', title: `本地规则优化失败（${elapsedSec} 秒）`, detail: `${message}。当前简历内容未修改，可重试本地规则优化。` }
      }
      if (code === 'AI_TIMEOUT' || /超时/.test(message)) {
        return {
          ...base,
          kind: 'timeout',
          title: `在线模型请求超时（已等待 ${elapsedSec} 秒${timeoutSec ? ` / 超时 ${timeoutSec} 秒` : ''}）`,
          detail: `请求超过 ${timeoutSec || 150} 秒被中止，简历内容未修改。你可以重试、改用本地规则优化（不联网、秒出），或检查模型设置。`
        }
      }
      if (code === 'NETWORK_ERROR' || code === 'AI_NETWORK_ERROR' || /无法连接|网络|Failed to fetch/i.test(message)) {
        return {
          ...base,
          kind: 'network',
          title: '无法连接在线模型（网络不可用）',
          detail: `${message}。简历内容未修改；可以重试、改用本地规则优化（不联网），或稍后检查网络/代理。`
        }
      }
      if (code === 'AI_NOT_CONFIGURED' || /API Key|Key 无效|未配置|HTTP 401|HTTP 403/i.test(message)) {
        return {
          ...base,
          kind: 'key',
          title: '在线模型 Key 不可用或未配置',
          detail: `${message}。简历内容未修改；可去设置检查 Key/模型，或改用本地规则优化（不联网）。`
        }
      }
      if (['AI_BAD_JSON', 'AI_BAD_RESPONSE', 'AI_FACT_VIOLATION', 'AI_FORMAT_LOST'].includes(code) || /JSON|无法解析|事实约束|格式角色/i.test(message)) {
        return {
          ...base,
          kind: 'parse',
          title: '在线模型返回内容无法使用',
          detail: `${message}。简历内容未修改；可以重试，或改用本地规则优化（不联网）。`
        }
      }
      return {
        ...base,
        kind: 'error',
        title: 'AI 优化失败',
        detail: `${message}。简历内容未修改；可重试、改用本地规则优化（不联网），或检查模型设置。`
      }
    }

    const SUGGESTION_MARKER_RE = /\[建议补充[：:][^\]]*\]/g

    function stripSuggestionText(value, bucket) {
      const text = String(value === undefined || value === null ? '' : value)
      let changed = false
      const out = text.replace(SUGGESTION_MARKER_RE, (m) => {
        changed = true
        if (Array.isArray(bucket) && !bucket.includes(m)) bucket.push(m)
        return ''
      })
      return changed ? out.replace(/[ \t]{2,}/g, ' ').trim() : text
    }

    function sanitizeOptimizeContent(rawContent) {
      const content = normalizeClientProfile(rawContent)
      const suggestions = []
      if (content.basic && typeof content.basic.summary === 'string') {
        content.basic.summary = stripSuggestionText(content.basic.summary, suggestions)
      }
      for (const item of content.items || []) {
        item.bullets = (item.bullets || []).map((b) => stripSuggestionText(b, suggestions))
      }
      for (const sec of content.customSections || []) {
        sec.lines = (sec.lines || []).map((l) => stripSuggestionText(l, suggestions))
        for (const item of sec.items || []) {
          item.bullets = (item.bullets || []).map((b) => stripSuggestionText(b, suggestions))
        }
      }
      for (const line of content.skillLines || []) {
        line.content = stripSuggestionText(line.content, suggestions)
      }
      return { content, suggestions }
    }

    function collectSuggestionTexts(result) {
      const out = []
      const add = (value) => {
        const text = String(value || '').trim()
        if (!text) return
        if (Array.isArray(value)) return
        if (!out.includes(text)) out.push(text)
      }
      for (const s of result.suggestions || []) add(s)
      const scan = (value) => {
        const text = String(value === undefined || value === null ? '' : value)
        for (const m of text.matchAll(SUGGESTION_MARKER_RE)) add(m[0])
      }
      for (const c of result.changes || []) {
        if (c && c.section === 'suggestions' && c.after && !c.after.includes('[建议补充')) add(c.after)
        scan(c && c.before)
        scan(c && c.after)
      }
      if (result.rawContent) {
        const raw = result.rawContent
        scan(raw.basic && raw.basic.summary)
        for (const item of raw.items || []) for (const b of item.bullets || []) scan(b)
        for (const sec of raw.customSections || []) {
          for (const l of sec.lines || []) scan(l)
          for (const item of sec.items || []) for (const b of item.bullets || []) scan(b)
        }
        for (const line of raw.skillLines || []) scan(line.content)
      }
      return out
    }

    function splitReorderArray(text) {
      const s = String(text || '').trim()
      if (!s) return []
      if (s.includes('→')) return s.split(/→/).map((x) => x.trim()).filter(Boolean)
      if (/[；;\n]/.test(s)) return s.split(/[；;\n]+/).map((x) => x.trim()).filter(Boolean)
      if (s.includes('、')) return s.split(/、/).map((x) => x.trim()).filter(Boolean)
      if (s.includes('，')) return s.split(/，/).map((x) => x.trim()).filter(Boolean)
      return []
    }

    function highlightDiffText(before, after) {
      const a = String(before || '')
      const b = String(after || '')
      if (!a) return `<span class="diff-add">${escapeHtml(b)}</span>`
      if (!b) return `<span class="diff-del">${escapeHtml(a)}</span>`
      let start = 0
      const maxStart = Math.min(a.length, b.length)
      while (start < maxStart && a[start] === b[start]) start += 1
      let endA = a.length
      let endB = b.length
      while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
      const prefix = escapeHtml(a.slice(0, start))
      const suffix = escapeHtml(a.slice(endA))
      const cutA = escapeHtml(a.slice(start, endA))
      const cutB = escapeHtml(b.slice(start, endB))
      const left = `${prefix}${cutA ? `<span class="diff-del">${cutA}</span>` : ''}${suffix}`
      const right = `${prefix}${cutB ? `<span class="diff-add">${cutB}</span>` : ''}${suffix}`
      return { beforeHtml: left, afterHtml: right }
    }

    function analyzeOptimizeChanges(result) {
      const rewrites = []
      const reorders = []
      const suggestions = collectSuggestionTexts(result)
      for (const raw of result.changes || []) {
        if (!raw || !raw.section) continue
        const before = String(raw.before || '')
        const after = String(raw.after || '')
        const beforeClean = before.replace(SUGGESTION_MARKER_RE, '').replace(/[ \t]{2,}/g, ' ').trim()
        const afterClean = after.replace(SUGGESTION_MARKER_RE, '').replace(/[ \t]{2,}/g, ' ').trim()
        if (raw.section === 'suggestions') continue
        if (!beforeClean && !afterClean) continue
        if (beforeClean === afterClean) continue
        const reason = String(raw.reason || '')
        const bars = /(?:排序|重排|顺序|前置|调整.*顺序)/.test(reason) && !/改写|措辞|润色/.test(reason)
        const isReorderSection = raw.section === 'skills' || raw.section === 'items'
        let beforeArr = []
        let afterArr = []
        if (isReorderSection || bars || /→/.test(afterClean)) {
          beforeArr = splitReorderArray(beforeClean)
          afterArr = splitReorderArray(afterClean)
          if (!beforeArr.length && raw.section === 'items') beforeArr = beforeClean ? [beforeClean] : []
          if (!afterArr.length && raw.section === 'items') afterArr = afterClean ? [afterClean] : []
        }
        if ((isReorderSection || bars) && (beforeArr.length >= 2 || afterArr.length >= 2)) {
          reorders.push({ ...raw, before: beforeClean, after: afterClean, beforeItems: beforeArr, afterItems: afterArr })
        } else {
          rewrites.push({ ...raw, before: beforeClean, after: afterClean })
        }
      }
      return { rewrites, reorders, suggestions }
    }

    function optimizeErrorHtml(err) {
      const sec = err.elapsedSec || 0
      return `<div class="ai-error optimize-error" data-testid="optimize-error" data-error-kind="${escapeHtml(err.kind)}" role="alert">
        <div class="err-title">⚠ ${escapeHtml(err.title)}</div>
        <div class="err-detail">${escapeHtml(err.detail || err.message || '请稍后重试')}${err.code ? `<span class="err-code">错误码：${escapeHtml(err.code)}${sec ? ` · 已等待 ${sec} 秒` : ''}${err.timeoutSec ? ` · 超时 ${err.timeoutSec} 秒` : ''}</span>` : ''}</div>
        <div class="err-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="optimize-retry" data-testid="optimize-retry">重试</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="optimize-local-fallback" data-testid="optimize-local-fallback">${icons.sparkles} 改用本地规则优化（不联网）</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="optimize-go-settings" data-testid="optimize-go-settings">去设置检查 Key</button>
        </div>
      </div>`
    }

    function optimizeResultHtml(result) {
      const stale = isOptimizeResultStale(result)
      const mode = result.mode === 'aggressive' ? 'aggressive' : 'conservative'
      const modeLabel = mode === 'aggressive' ? '策略优化' : '保守优化'
      const local = Boolean(result.local || result.source !== 'live')
      const sourceLabel = local
        ? '本地规则优化 · 未联网'
        : `在线 ${optimizeModelLabel()}`
      const { rewrites, reorders, suggestions } = analyzeOptimizeChanges(result)
      const stats = {
        rewrite: rewrites.length,
        reorder: reorders.length,
        suggest: suggestions.length,
        keep: '头像 / 版式 / 自定义栏目 / 顺序 / 格式角色均保留',
      }
      let bodyHtml = ''
      if (rewrites.length) {
        bodyHtml += `<div class="change-group"><div class="cg-head"><span class="dot blue"></span>改写 · ${rewrites.length} 处</div>`
        for (const c of rewrites) {
          const diff = highlightDiffText(c.before, c.after)
          const beforeHtml = c.before ? diff.beforeHtml : '<span class="muted">（空）</span>'
          const afterHtml = c.after ? diff.afterHtml : '<span class="muted">（空）</span>'
          bodyHtml += `<div class="change-item" data-testid="optimize-change-rewrite">
            <div class="change-item-head">
              <span class="badge badge-primary">${escapeHtml(sectionLabel(c.section))}</span>
              ${c.reason ? `<span class="change-reason muted">${escapeHtml(c.reason)}</span>` : ''}
            </div>
            <div class="before-after">
              <div class="ba-col before"><span class="ba-tag">修改前</span>${beforeHtml}</div>
              <div class="ba-col after"><span class="ba-tag">修改后</span>${afterHtml}</div>
            </div>
          </div>`
        }
        bodyHtml += `</div>`
      }
      if (reorders.length) {
        bodyHtml += `<div class="change-group"><div class="cg-head"><span class="dot green"></span>重排 · ${reorders.length} 处</div>`
        for (const c of reorders) {
          const b = c.beforeItems || []
          const a = c.afterItems || []
          bodyHtml += `<div class="reorder-item" data-testid="optimize-change-reorder">
            <div class="hint">${escapeHtml(sectionLabel(c.section))}${c.reason ? ` · ${escapeHtml(c.reason)}` : ''}</div>
            <div class="chips-flow">${b.map((x) => `<span class="flow-chip">${escapeHtml(x)}</span>`).join('')}${b.length && a.length ? '<span class="flow-arrow">→</span>' : ''}${a.map((x) => `<span class="flow-chip new">${escapeHtml(x)}</span>`).join('')}</div>
          </div>`
        }
        bodyHtml += `</div>`
      }
      if (suggestions.length) {
        bodyHtml += `<div class="suggest optimize-suggest" data-testid="optimize-suggestions">
          <strong>需要你补充 / 确认（不会直接当作事实写入）</strong>
          <div>${suggestions.map((s) => `<div>${escapeHtml(s)}</div>`).join('')}</div>
        </div>`
      }
      if (!bodyHtml) {
        bodyHtml = `<div class="empty"><p>本次优化未产生可对比的修改，可直接保存为新版本。</p></div>`
      }
      const tabs = ['conservative', 'aggressive'].map((m) => {
        const r = optimizeResults[m]
        const active = m === mode
        const label = m === 'aggressive' ? '策略优化' : '保守优化'
        return `<button type="button" class="mode-tab${active ? ' active' : ''}" data-action="optimize-switch-mode" data-mode="${m}" data-result-mode="${m}" data-testid="optimize-result-tab-${m}" aria-pressed="${active}">${label}${r ? '' : '<span class="tag">未生成</span>'}</button>`
      }).join('')
      const selected = getSelectedResume()
      const canReplace = Boolean(selected) && !stale && !optimizeBusy
      const engineReady = Boolean(w5 && draftSession && typeof w5.buildPatch === 'function' && typeof w5.applySessionPatch === 'function')
      const applyNoticeText = optimizeApplyNotice || (!engineReady ? '草稿引擎（W5）未加载：当前环境将降级为未经校验地写入内存草稿，请手动核对内容后再保存。' : '')
      return `<div class="ai-result optimize-result-card" data-testid="optimize-result-card" data-mode="${mode}">
        <div class="result-head">
          <div class="result-top">
            <div class="result-tabs" role="tablist" aria-label="优化模式结果">${tabs}</div>
            <span class="badge" data-testid="optimize-target-badge">作用对象：${escapeHtml(result.targetLabel || (selected ? `简历「${selected.name || ''}」` : '个人经历库草稿'))}</span>
          </div>
          <div class="result-meta">
            <span class="meta-chip ${local ? 'src-local' : 'src-live'}" data-testid="optimize-source">${escapeHtml(sourceLabel)}</span>
            <span class="meta-chip" data-testid="optimize-stat-rewrite">改写 ${stats.rewrite} 处</span>
            <span class="meta-chip" data-testid="optimize-stat-reorder">重排 ${stats.reorder} 处</span>
            <span class="meta-chip" data-testid="optimize-stat-suggest">建议补充 ${stats.suggest} 处</span>
            <span class="meta-chip">${escapeHtml(stats.keep)}</span>
          </div>
        </div>
        <div class="result-body">${bodyHtml}</div>
        ${stale ? '<div class="confirm-box optimize-stale" data-testid="optimize-stale-warning">当前简历内容/编辑对象已变化，这次结果基于旧内容，已停用应用与保存；请重新生成或放弃。</div>' : ''}
        ${applyNoticeText ? `<div class="confirm-box optimize-apply-notice" data-testid="optimize-apply-notice" role="${optimizeApplyNotice ? 'alert' : 'status'}">${escapeHtml(applyNoticeText)}</div>` : ''}
        <div class="result-actions">
          <label class="optimize-job-field">另存归属${jobSelectHtml('optimize-job-select', result.saveJobId, optimizeBusy || stale)}</label>
          <button type="button" class="btn btn-primary" data-action="optimize-save-new" data-testid="optimize-save-new" ${(optimizeBusy || stale) ? 'disabled' : ''}>${icons.save} 保存为优化版本</button>
          <button type="button" class="btn btn-ghost" data-action="optimize-apply-draft" data-testid="optimize-apply-draft" ${(optimizeBusy || stale) ? 'disabled' : ''}>应用到当前草稿（未保存）</button>
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost btn-sm" data-action="optimize-regenerate" data-testid="optimize-regenerate" ${optimizeBusy ? 'disabled' : ''}>重新生成</button>
          <button type="button" class="danger-link" data-action="optimize-discard" data-testid="optimize-discard" ${optimizeBusy ? 'disabled' : ''}>放弃结果</button>
          <button type="button" class="danger-link" data-action="optimize-replace-open" data-testid="optimize-apply" ${canReplace ? '' : 'disabled'} title="${selected ? (stale ? '当前结果已过期，请重新生成' : '用优化结果覆盖当前选中的简历内容') : '请先在下方简历版本中选择一份简历版本'}">替换当前版本…</button>
        </div>
        ${optimizeConfirmReplace ? `<div class="confirm-box replace-confirm" data-testid="optimize-replace-confirm-box">
          <div>确认替换当前简历「${escapeHtml(selected ? selected.name || '未命名简历' : '')}」？这会覆盖当前版本内容，原经历库不变；建议优先使用「保存为优化版本」保留可回退记录。</div>
          <div>
            <button type="button" class="btn btn-ghost btn-sm" data-action="optimize-replace-cancel" data-testid="optimize-replace-cancel">取消</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="optimize-replace-confirm" data-testid="optimize-replace-confirm" ${optimizeBusy ? 'disabled' : ''}>确认替换</button>
          </div>
        </div>` : ''}
      </div>`
    }

    function currentPreviewContent() {
      return editorDraft || draft;
    }

    function getCustomSectionById(content, sectionId) {
      const list = content && Array.isArray(content.customSections) ? content.customSections : [];
      return list.find((sec) => sec && sec.id === sectionId) || null;
    }

    function getRawLinesForGroup(group, content) {
      if (group === 'summary') return getSummaryRawLines(content);
      let match = /^item:(\d+):bullets$/.exec(group || '');
      if (match) {
        const item = content && Array.isArray(content.items) ? content.items[Number(match[1])] : null;
        return item ? getItemRawLines(item) : [''];
      }
      match = /^customsec:([^:]+):line$/.exec(group || '');
      if (match) {
        const sec = getCustomSectionById(content, match[1]);
        return sec && Array.isArray(sec.lines) && sec.lines.length ? sec.lines.slice() : [''];
      }
      match = /^customsec:([^:]+):item:(\d+):bullets$/.exec(group || '');
      if (match) {
        const sec = getCustomSectionById(content, match[1]);
        const item = sec && Array.isArray(sec.items) ? sec.items[Number(match[2])] : null;
        return item ? getItemRawLines(item) : [''];
      }
      return [];
    }

    function setRawLinesForGroup(group, lines, content) {
      if (group === 'summary') {
        setSummaryRawLines(content, lines);
        return true;
      }
      let match = /^item:(\d+):bullets$/.exec(group || '');
      if (match) {
        const item = content && Array.isArray(content.items) ? content.items[Number(match[1])] : null;
        if (!item) return false;
        setItemRawLines(item, lines);
        return true;
      }
      match = /^customsec:([^:]+):line$/.exec(group || '');
      if (match) {
        const sec = getCustomSectionById(content, match[1]);
        if (!sec) return false;
        sec.kind = sec.kind === 'entries' && (sec.items || []).length ? 'entries' : (sec.kind === 'text' ? 'text' : 'lines');
        sec.lines = Array.isArray(lines) && lines.length ? lines.map((line) => String(line ?? '')) : [''];
        return true;
      }
      match = /^customsec:([^:]+):item:(\d+):bullets$/.exec(group || '');
      if (match) {
        const sec = getCustomSectionById(content, match[1]);
        const item = sec && Array.isArray(sec.items) ? sec.items[Number(match[2])] : null;
        if (!item) return false;
        setItemRawLines(item, lines);
        return true;
      }
      return false;
    }

    function parseLineTargetId(targetId) {
      const m = /^(.*):(\d+)$/.exec(String(targetId || ''));
      if (!m) return null;
      const group = m[1];
      const index = Number(m[2]);
      if (group === 'summary' || /^item:\d+:bullets$/.test(group) || /^customsec:[^:]+:line$/.test(group) || /^customsec:[^:]+:item:\d+:bullets$/.test(group)) {
        return { group, index };
      }
      return null;
    }

    function getRawLineByTarget(targetId, content) {
      const parsed = parseLineTargetId(targetId);
      if (!parsed) return '';
      return getRawLinesForGroup(parsed.group, content)[parsed.index] || '';
    }

    function setRawLineByTarget(targetId, raw, content) {
      const parsed = parseLineTargetId(targetId);
      if (!parsed) return false;
      const lines = getRawLinesForGroup(parsed.group, content).slice();
      while (lines.length <= parsed.index) lines.push('');
      lines[parsed.index] = String(raw ?? '');
      return setRawLinesForGroup(parsed.group, lines, content);
    }

    function syncHiddenTextareaForGroup(group, content) {
      if (!content) return;
      if (group === 'summary') {
        const ta = q('#edit-basic-summary');
        if (ta) ta.value = String((content.basic && content.basic.summary) || '');
        return;
      }
      const match = /^item:(\d+):bullets$/.exec(group || '');
      if (!match) return;
      const idx = Number(match[1]);
      const ta = q(`#edit-bullets-${idx}`);
      if (!ta) return;
      const item = Array.isArray(content.items) ? content.items[idx] : null;
      ta.value = item ? getItemRawLines(item).join('\n') : '';
    }

    function refreshRichLinesGroup(group, content) {
      const pane = q('.resume-inline-editor-pane');
      if (!pane) return;
      const editors = Array.from(pane.querySelectorAll('.rich-lines-editor')).filter((el) => el.dataset.richGroup === group && !el.closest('[hidden]') && el.offsetParent !== null);
      const lines = getRawLinesForGroup(group, content);
      for (const editor of editors) {
        const list = editor.querySelector('.rich-lines-list');
        if (!list) continue;
        const existing = editor.querySelector('.rich-line');
        const placeholder = (existing && existing.dataset.placeholder) || (group === 'summary' ? '输入个人优势 / 简介' : '输入要点');
        list.innerHTML = lines.map((raw, idx) => `<div class="rich-line" contenteditable="true" spellcheck="false" role="textbox" aria-label="可编辑正文行" data-rich-line="1" data-line-index="${idx}" data-edit-target="${escapeHtml(group)}:${idx}" data-placeholder="${escapeHtml(placeholder)}">${renderEditorLineHtml(raw)}</div>`).join('');
      }
    }

    function refreshRichLineDom(targetId, content) {
      const pane = q('.resume-inline-editor-pane');
      if (!pane) return null;
      let updated = null;
      const raw = getRawLineByTarget(targetId, content);
      pane.querySelectorAll('.rich-line[data-edit-target]').forEach((lineEl) => {
        if (lineEl.dataset.editTarget === targetId) {
          lineEl.innerHTML = renderEditorLineHtml(raw);
          updated = lineEl;
        }
      });
      return updated;
    }

    function setFormatStatus(text) {
      const el = q('[data-testid="format-status"]');
      if (el) el.textContent = text;
    }

    function closestLineElement(node, selector, root) {
      const base = node && node.nodeType === 1 ? node : (node && node.parentElement ? node.parentElement : null);
      if (!base || !root || !root.contains(base)) return null;
      const found = base.closest(selector);
      return found && root.contains(found) ? found : null;
    }

    function getActiveSelectionContext() {
      if (typeof window === 'undefined') return null;
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return { empty: true };
      const range = sel.getRangeAt(0);
      const previewWrap = q('#resume-preview');
      const pane = q('.resume-inline-editor-pane');
      let source = '';
      let root = null;
      if (previewWrap && previewWrap.contains(range.startContainer) && previewWrap.contains(range.endContainer)) {
        const startLine = closestLineElement(range.startContainer, '[data-edit-target][data-edit-kind="body-text"]', previewWrap);
        const endLine = closestLineElement(range.endContainer, '[data-edit-target][data-edit-kind="body-text"]', previewWrap);
        if (!startLine || !endLine || startLine !== endLine) return { error: 'cross' };
        source = 'preview';
        root = startLine;
      } else if (pane && pane.contains(range.startContainer) && pane.contains(range.endContainer)) {
        const startLine = closestLineElement(range.startContainer, '.rich-line[data-edit-target]', pane);
        const endLine = closestLineElement(range.endContainer, '.rich-line[data-edit-target]', pane);
        if (!startLine || !endLine || startLine !== endLine) return { error: 'cross' };
        source = 'editor';
        root = startLine;
      } else {
        return null;
      }
      if (range.collapsed) return { empty: true, source, root };
      const targetId = root.dataset.editTarget || '';
      if (!parseLineTargetId(targetId)) return { empty: true, source, root };
      const content = currentPreviewContent();
      const raw = getRawLineByTarget(targetId, content);
      const offsets = getSelectionOffsetsWithin(root, range);
      let start = offsets.start;
      let end = offsets.end;
      if (source === 'preview') {
        const mapped = previewDisplayRangeToRaw(raw, offsets.start, offsets.end);
        if (mapped.empty) return { empty: true, source, root };
        start = mapped.start;
        end = mapped.end;
      } else {
        const plainLength = plainFromFormatting(raw).length;
        start = Math.max(0, Math.min(plainLength, start));
        end = Math.max(start, Math.min(plainLength, end));
      }
      if (start >= end) return { empty: true, source, root };
      return { source, root, targetId, raw, start, end };
    }

    function setToolbarButtonState(button, active, mixed) {
      if (!button) return;
      button.classList.toggle('is-active', Boolean(active));
      button.classList.toggle('is-mixed', Boolean(mixed && !active));
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    function updateFormatToolbar() {
      const boldBtn = q('[data-testid="format-bold"]');
      const underlineBtn = q('[data-testid="format-underline"]');
      const subtitleBtn = q('[data-testid="format-subtitle"]');
      const focusBtn = q('[data-testid="format-focus"]');
      const clearBtn = q('[data-testid="format-clear"]');
      if (!boldBtn || !underlineBtn || !clearBtn) return;
      const reset = () => {
        setToolbarButtonState(boldBtn, false, false);
        setToolbarButtonState(underlineBtn, false, false);
        setToolbarButtonState(subtitleBtn, false, false);
        setToolbarButtonState(focusBtn, false, false);
        clearBtn.classList.remove('is-active');
      };
      const sel = typeof window !== 'undefined' ? window.getSelection() : null;
      if (!sel || !sel.rangeCount || sel.isCollapsed) { reset(); return; }
      const ctx = getActiveSelectionContext();
      if (!ctx || ctx.empty) {
        reset();
        if (ctx && ctx.error) setFormatStatus('请在同一行正文内选择文字（支持自动折行）；跨行请分别选择');
        return;
      }
      const flags = formatFlagsForRange(ctx.raw, ctx.start, ctx.end);
      setToolbarButtonState(boldBtn, flags.bold, flags.mixedBold);
      setToolbarButtonState(underlineBtn, flags.underline, flags.mixedUnderline);
      setToolbarButtonState(subtitleBtn, flags.lead, flags.mixedLead);
      setToolbarButtonState(focusBtn, flags.focus, flags.mixedFocus);
      clearBtn.classList.toggle('is-active', false);
      const bText = flags.bold ? '已加粗' : (flags.mixedBold ? '部分加粗' : '未加粗');
      const uText = flags.underline ? '已加下划线' : (flags.mixedUnderline ? '部分下划线' : '未加下划线');
      const lText = flags.lead ? '已设小标题' : (flags.mixedLead ? '部分小标题' : '未设小标题');
      const fText = flags.focus ? '已设重点' : (flags.mixedFocus ? '部分重点' : '未设重点');
      setFormatStatus(`已选中 ${ctx.end - ctx.start} 字：B ${bText} · U ${uText} · ${lText} · ${fText}（再次点击可取消角色）`);
    }

    function restorePreviewSelection(targetId, raw, rawStart, rawEnd) {
      const wrap = q('#resume-preview');
      const root = editTargetEl(wrap, targetId);
      if (!root) return;
      const mapped = rawRangeToPreviewDisplay(raw, rawStart, rawEnd);
      if (!mapped) return;
      setSelectionOffsetsInElement(root, mapped.start, mapped.end);
    }

    function markActivePreviewTarget(targetId) {
      const wrap = q('#resume-preview');
      if (!wrap) return;
      wrap.querySelectorAll('.is-active-source').forEach((el) => el.classList.remove('is-active-source'));
      let target = editTargetEl(wrap, targetId);
      if (!target) {
        const match = /^item:(\d+):/.exec(targetId || '');
        if (match) target = wrap.querySelector(`.resume-entry[data-item-index="${match[1]}"]`);
      }
      if (!target && String(targetId || '').startsWith('summary:')) target = wrap.querySelector('.resume-summary-line');
      if (target) target.classList.add('is-active-source');
    }

    function ensurePreviewTargetVisible(targetId) {
      const wrap = q('#resume-preview');
      if (!wrap) return;
      let target = editTargetEl(wrap, targetId);
      if (!target) {
        const match = /^item:(\d+):/.exec(targetId || '');
        if (match) target = wrap.querySelector(`.resume-entry[data-item-index="${match[1]}"]`);
      }
      if (!target && String(targetId || '').startsWith('summary:')) target = wrap.querySelector('.resume-summary-line');
      if (!target) return;
      const wrapRect = wrap.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const margin = 32;
      if (targetRect.top < wrapRect.top + margin || targetRect.bottom > wrapRect.bottom - margin) {
        wrap.scrollTop += (targetRect.top - wrapRect.top) - wrap.clientHeight / 2 + targetRect.height / 2;
      }
      markActivePreviewTarget(targetId);
    }

    function tabForEditTarget(targetId) {
      const id = String(targetId || '');
      if (/^customsec:/.test(id)) return 'custom';
      if (id === 'skills' || /^skillline:/.test(id)) return 'skills';
      if (/^(?:basic\.|custom:)/.test(id)) return 'basic';
      return 'items';
    }

    function focusEditorTarget(targetId) {
      if (!splitOpen) {
        splitOpen = true;
        saveUiPrefs();
        applySplitState();
      }
      const desiredTab = tabForEditTarget(targetId);
      // 个人经历库草稿的自定义栏目复用原 profile 作用域，选中的简历版本用 editor 作用域
      const scope = editorDraft ? 'editor' : 'profile';
      const mCustom = /^customsec:([^:]+):/.exec(String(targetId || ''));
      let needRender = profileTab !== desiredTab;
      if (mCustom) {
        const key = `${scope}:${mCustom[1]}`;
        if (!expandedCustomSections.has(key)) {
          expandedCustomSections.add(key);
          needRender = true;
        }
      }
      profileTab = desiredTab;
      saveUiPrefs();
      if (needRender) {
        if (editorDraft) renderEditor();
        else renderDraftInlineEditor();
      }
      applyProfileTabState();
      schedulePreviewLayout();
      const pane = q('.resume-inline-editor-pane');
      if (!pane) return false;
      const el = editTargetEl(pane, targetId);
      if (!el) {
        setFormatStatus('未找到对应编辑项，可能该内容不在当前可编辑范围');
        return false;
      }
      const richLine = el.closest('.rich-line');
      container.querySelectorAll('.is-editor-target').forEach((node) => node.classList.remove('is-editor-target'));
      (richLine || el.closest('.editor-item') || el).classList.add('is-editor-target');
      try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch { /* ignore */ }
      if (richLine) {
        try { richLine.focus({ preventScroll: true }); } catch { /* ignore */ }
        const range = document.createRange();
        range.selectNodeContents(richLine);
        range.collapse(false);
        const sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }
      } else if (typeof el.focus === 'function') {
        try { el.focus({ preventScroll: true }); } catch { el.focus(); }
      }
      ensurePreviewTargetVisible(targetId);
      markActivePreviewTarget(targetId);
      setFormatStatus(richLine ? '已定位到右侧对应段落，可直接修改；选中文字后用顶部工具栏设置加粗、下划线、小标题或重点' : '已定位到右侧对应编辑项');
      updateFormatToolbar();
      return true;
    }

    function applyFormatAction(action) {
      const ctx = getActiveSelectionContext();
      if (!ctx || ctx.empty) {
        setFormatStatus('请先在左侧预览或右侧编辑区选中同一行正文文字（支持自动折行），再点击 B / U');
        updateFormatToolbar();
        return;
      }
      if (ctx.error) {
        setFormatStatus('请在同一行正文内选择文字（支持自动折行）；跨行请分别选择');
        updateFormatToolbar();
        return;
      }
      const content = currentPreviewContent();
      let nextRaw = ctx.raw;
      let changed = false;
      if (action === 'format-clear') {
        const result = clearFormatRange(ctx.raw, ctx.start, ctx.end);
        nextRaw = result.raw;
        changed = result.changed;
      } else if (action === 'format-subtitle' || action === 'format-focus') {
        const result = toggleRoleFormat(ctx.raw, ctx.start, ctx.end, action === 'format-subtitle' ? 'lead' : 'focus');
        nextRaw = result.raw;
        changed = result.changed;
      } else {
        const key = action === 'format-bold' ? 'bold' : 'underline';
        const result = toggleFormatRange(ctx.raw, ctx.start, ctx.end, key);
        nextRaw = result.raw;
        changed = result.changed;
      }
      if (!changed) {
        setFormatStatus(action === 'format-clear' ? '所选范围没有手动加粗或下划线' : '选区未发生变化');
        updateFormatToolbar();
        return;
      }
      setRawLineByTarget(ctx.targetId, nextRaw, content);
      commitManualLineEdit(ctx.targetId, nextRaw, '调整正文格式');
      const group = ctx.targetId.replace(/:\d+$/, '');
      syncHiddenTextareaForGroup(group, content);
      if (!editorDraft) mirrorRichGroupToProfileForm(group, content);
      if (ctx.source === 'preview') {
        updatePreview();
        refreshRichLineDom(ctx.targetId, content);
        restorePreviewSelection(ctx.targetId, nextRaw, ctx.start, ctx.end);
      } else {
        updatePreview();
        const lineEl = refreshRichLineDom(ctx.targetId, content);
        if (lineEl) {
          try { lineEl.focus({ preventScroll: true }); } catch { /* ignore */ }
          setSelectionOffsetsInElement(lineEl, ctx.start, ctx.end);
        }
      }
      ensurePreviewTargetVisible(ctx.targetId);
      updateFormatToolbar();
    }

    function mirrorToProfileForm(sourceEl, value) {
      if (!sourceEl || !sourceEl.closest('#draft-inline-editor')) return;
      const pf = q('#profile-form');
      if (!pf) return;
      const bind = sourceEl.dataset.bind;
      if (!bind) return;
      const idx = sourceEl.dataset.index;
      const selector = idx !== undefined ? `[data-bind="${bind}"][data-index="${idx}"]` : `[data-bind="${bind}"]`;
      const mirror = pf.querySelector(selector);
      if (mirror && mirror !== sourceEl && mirror.value !== value) mirror.value = value;
    }

    function syncDraftQuickFromSource(sourceEl) {
      if (editorDraft || !sourceEl || sourceEl.closest('#draft-inline-editor')) return;
      const pane = q('#draft-inline-editor');
      if (!pane) return;
      const bind = sourceEl.dataset.bind;
      if (!bind) return;
      const idx = sourceEl.dataset.index;
      const selector = idx !== undefined ? `[data-bind="${bind}"][data-index="${idx}"]` : `[data-bind="${bind}"]`;
      const mirror = pane.querySelector(selector);
      if (mirror && mirror !== sourceEl && mirror.value !== sourceEl.value) mirror.value = sourceEl.value;
      if (bind === 'basic.summary') refreshRichLinesGroup('summary', draft);
      else if (bind === 'item.bullets' && idx !== undefined) refreshRichLinesGroup(`item:${idx}:bullets`, draft);
    }

    function mirrorRichGroupToProfileForm(group, content) {
      if (editorDraft) return;
      const pf = q('#profile-form');
      if (!pf || !content) return;
      if (group === 'summary') {
        const ta = pf.querySelector('[data-bind="basic.summary"]');
        if (ta) ta.value = String((content.basic && content.basic.summary) || '');
        return;
      }
      let match = /^item:(\d+):bullets$/.exec(group || '');
      if (match) {
        const idx = Number(match[1]);
        const ta = pf.querySelector(`[data-bind="item.bullets"][data-index="${idx}"]`);
        if (!ta) return;
        const item = Array.isArray(content.items) ? content.items[idx] : null;
        ta.value = item ? getItemRawLines(item).join('\n') : '';
        return;
      }
      match = /^customsec:([^:]+):line$/.exec(group || '');
      if (match) {
        const sec = getCustomSectionById(content, match[1]);
        const secIndex = (content.customSections || []).findIndex((x) => x && x.id === match[1]);
        const ta = pf.querySelector(`[data-bind="customsec.lines"][data-index="${secIndex}"]`);
        if (ta && sec) ta.value = (sec.lines || []).join('\n');
        return;
      }
      match = /^customsec:([^:]+):item:(\d+):bullets$/.exec(group || '');
      if (match) {
        const sec = getCustomSectionById(content, match[1]);
        const secIndex = (content.customSections || []).findIndex((x) => x && x.id === match[1]);
        const item = sec && Array.isArray(sec.items) ? sec.items[Number(match[2])] : null;
        const ta = pf.querySelector(`[data-bind="customsec.item.bullets"][data-index="${secIndex}"][data-item-index="${Number(match[2])}"]`);
        if (ta && item) ta.value = getItemRawLines(item).join('\n');
      }
    }

    function customSectionContentForScope(scope) {
      return scope === 'editor' ? editorDraft : draft;
    }

    function rerenderCustomScope(scope, focusSelector = '') {
      if (scope === 'editor') {
        renderEditor();
      } else {
        renderProfileFields();
        if (!editorDraft) renderDraftInlineEditor();
      }
      if (scope !== 'editor') markDraftDirty();
      updatePreview();
      updateEditorDirtyStatus();
      if (focusSelector) {
        const host = scope === 'editor' ? q('.resume-inline-editor-pane') : (scope === 'draft' ? q('#draft-inline-editor') : q('#profile-form'));
        const target = host ? host.querySelector(focusSelector) : null;
        if (target && typeof target.focus === 'function') {
          try { target.focus({ preventScroll: false }); } catch { /* ignore */ }
        }
      }
    }

    function addCustomSection(scope) {
      const content = customSectionContentForScope(scope);
      if (!content) return;
      if (!Array.isArray(content.customSections)) content.customSections = [];
      const id = uid('sec');
      content.customSections.push({ id, title: '自定义章节', kind: 'lines', lines: [''], items: [] });
      const order = Array.isArray(content.sectionOrder) ? content.sectionOrder.slice() : [];
      if (!order.includes(id)) order.push(id);
      content.sectionOrder = normalizeSectionOrder(order, content.customSections);
      content.sectionTitles = normalizeSectionTitles(content.sectionTitles, content.customSections);
      expandedCustomSections.add(`${scope}:${id}`);
      profileTab = 'custom';
      saveUiPrefs();
      applyProfileTabState();
      markDraftDirty();
      rerenderCustomScope(scope, `.custom-section-card[data-section-id="${id}"] input.custom-section-title`);
    }

    function removeCustomSection(scope, idx) {
      const content = customSectionContentForScope(scope);
      if (!content || !Array.isArray(content.customSections) || !content.customSections[idx]) return;
      const removed = content.customSections[idx];
      content.customSections.splice(idx, 1);
      content.sectionOrder = normalizeSectionOrder(
        (content.sectionOrder || []).filter((id) => id !== (removed && removed.id)),
        content.customSections
      );
      rerenderCustomScope(scope);
    }

    function addCustomSectionItem(scope, secIdx) {
      const content = customSectionContentForScope(scope);
      const sec = content && Array.isArray(content.customSections) ? content.customSections[secIdx] : null;
      if (!sec) return;
      if (!Array.isArray(sec.items)) sec.items = [];
      sec.kind = 'entries';
      sec.lines = [];
      const item = { id: uid('citem'), title: '', org: '', role: '', start: '', end: '', bullets: [''], tags: [] };
      sec.items.push(item);
      const itemIdx = sec.items.length - 1;
      expandedCustomSections.add(`${scope}:${sec.id}`);
      rerenderCustomScope(scope, `.custom-section-card[data-index="${secIdx}"] .custom-section-item[data-item-index="${itemIdx}"] input`);
    }

    function removeCustomSectionItem(scope, secIdx, itemIdx) {
      const content = customSectionContentForScope(scope);
      const sec = content && Array.isArray(content.customSections) ? content.customSections[secIdx] : null;
      if (!sec || !Array.isArray(sec.items) || !sec.items[itemIdx]) return;
      sec.items.splice(itemIdx, 1);
      rerenderCustomScope(scope);
    }

    function mirrorCustomToCounterpart(sourceEl, scope) {
      const otherScope = scope === 'profile' ? 'draft' : 'profile';
      if (editorDraft) return;
      const host = q(otherScope === 'draft' ? '#draft-inline-editor' : '#profile-form');
      if (!host) return;
      const bind = sourceEl.dataset.bind;
      if (!bind) return;
      const idx = sourceEl.dataset.index;
      const itemIdx = sourceEl.dataset.itemIndex;
      if (bind.endsWith('.lines') || bind.endsWith('.item.bullets')) {
        const secIdx = Number(idx);
        const content = draft;
        const sec = content && Array.isArray(content.customSections) ? content.customSections[secIdx] : null;
        if (!sec) return;
        const group = bind.endsWith('.lines')
          ? `customsec:${sec.id}:line`
          : `customsec:${sec.id}:item:${Number(itemIdx)}:bullets`;
        if (otherScope === 'draft') refreshRichLinesGroup(group, draft);
        else {
          let selector = `[data-bind="${bind}"][data-index="${idx}"]`;
          if (itemIdx !== undefined) selector += `[data-item-index="${itemIdx}"]`;
          const mirror = host.querySelector(selector);
          if (mirror) {
            const lines = bind.endsWith('.lines')
              ? (sec.lines || [])
              : ((sec.items || [])[Number(itemIdx)]?.bullets || []);
            const value = lines.join('\n');
            if (mirror.value !== value) mirror.value = value;
          }
        }
        return;
      }
      let selector = `[data-bind="${bind}"][data-index="${idx}"]`;
      if (itemIdx !== undefined) selector += `[data-item-index="${itemIdx}"]`;
      const mirror = host.querySelector(selector);
      if (mirror && mirror !== sourceEl && mirror.value !== sourceEl.value) mirror.value = sourceEl.value;
    }

    function handleCustomSectionInput(t, bind, scope) {
      const content = customSectionContentForScope(scope);
      if (!content) return;
      const rest = bind.replace(/^(?:edit\.)?customsec\./, '');
      const idx = Number(t.dataset.index);
      if (rest === 'title') {
        const sec = Array.isArray(content.customSections) ? content.customSections[idx] : null;
        if (!sec) return;
        sec.title = t.value;
        updatePreview();
        updateEditorDirtyStatus();
        mirrorCustomToCounterpart(t, scope);
        if (t.dataset.editTarget) ensurePreviewTargetVisible(t.dataset.editTarget);
        return;
      }
      if (rest === 'lines') {
        const sec = Array.isArray(content.customSections) ? content.customSections[idx] : null;
        if (!sec) return;
        sec.kind = sec.kind === 'entries' && (sec.items || []).length ? 'entries' : (sec.kind === 'text' ? 'text' : 'lines');
        sec.lines = splitLines(t.value);
        if (!sec.lines.length) sec.lines = [''];
        updatePreview();
        updateEditorDirtyStatus();
        mirrorCustomToCounterpart(t, scope);
        return;
      }
      if (rest.startsWith('item.')) {
        const sec = Array.isArray(content.customSections) ? content.customSections[idx] : null;
        const itemIdx = Number(t.dataset.itemIndex);
        const item = sec && Array.isArray(sec.items) ? sec.items[itemIdx] : null;
        if (!item) return;
        const field = rest.slice(5);
        if (field === 'bullets') {
          item.bullets = splitLines(t.value);
          if (!item.bullets.length) item.bullets = [''];
          updatePreview();
          updateEditorDirtyStatus();
          mirrorCustomToCounterpart(t, scope);
          return;
        }
        if (field === 'title' || field === 'org' || field === 'role' || field === 'start' || field === 'end') {
          item[field] = t.value;
          updatePreview();
          updateEditorDirtyStatus();
          mirrorCustomToCounterpart(t, scope);
          if (t.dataset.editTarget) ensurePreviewTargetVisible(t.dataset.editTarget);
        }
      }
    }

    function appendRichLine(group, scope) {
      const content = scope === 'draft' && !editorDraft ? draft : currentPreviewContent();
      const lines = getRawLinesForGroup(group, content);
      lines.push('');
      setRawLinesForGroup(group, lines, content);
      if (scope !== 'editor') markDraftDirty();
      syncHiddenTextareaForGroup(group, content);
      if (!editorDraft) mirrorRichGroupToProfileForm(group, content);
      refreshRichLinesGroup(group, content);
      updatePreview();
      const newTarget = `${group}:${lines.length - 1}`;
      focusEditorTarget(newTarget);
      setFormatStatus('已添加一行，直接输入文字即可；选中文字后可用 B / U 设置格式');
      updateFormatToolbar();
    }

    function handleRichLineInput(lineEl) {
      const targetId = lineEl.dataset.editTarget || '';
      if (!targetId) return;
      if (!editorDraft) markDraftDirty();
      const content = currentPreviewContent();
      const raw = serializeRichLineDom(lineEl);
      if (!setRawLineByTarget(targetId, raw, content)) return;
      commitManualLineEdit(targetId, raw, '手改正文');
      const group = targetId.replace(/:\d+$/, '');
      syncHiddenTextareaForGroup(group, content);
      if (!editorDraft) mirrorRichGroupToProfileForm(group, content);
      updatePreview();
      ensurePreviewTargetVisible(targetId);
      updateFormatToolbar();
    }

    function handleRichLineKeydown(e, lineEl) {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      if (!lineEl.contains(range.startContainer)) return;
      const offset = offsetWithinElement(lineEl, range.startContainer, range.startOffset);
      const targetId = lineEl.dataset.editTarget || '';
      const group = targetId.replace(/:\d+$/, '');
      const indexMatch = /:(\d+)$/.exec(targetId);
      const index = indexMatch ? Number(indexMatch[1]) : 0;
      const content = currentPreviewContent();
      const lines = getRawLinesForGroup(group, content);
      const current = lines[index] || '';
      const [left, right] = splitFormattedLine(current, offset);
      lines.splice(index, 1, left, right);
      setRawLinesForGroup(group, lines, content);
      commitSessionContent(content, { label: '换行拆分' });
      syncHiddenTextareaForGroup(group, content);
      if (!editorDraft) mirrorRichGroupToProfileForm(group, content);
      refreshRichLinesGroup(group, content);
      updatePreview();
      const pane = q('.resume-inline-editor-pane');
      const newLine = editTargetEl(pane, `${group}:${index + 1}`);
      if (newLine) {
        try { newLine.focus({ preventScroll: true }); } catch { /* ignore */ }
        setSelectionOffsetsInElement(newLine, 0, 0);
      }
      ensurePreviewTargetVisible(`${group}:${Math.max(0, index)}`);
      updateFormatToolbar();
    }

    function measurePaperHeightForPagination({ content, layout, linkMode: mode }) {
      if (typeof document === 'undefined' || !document.body) return 0;
      const host = document.createElement('div');
      host.style.cssText = 'position:absolute;left:-10000px;top:0;width:210mm;visibility:hidden;pointer-events:none;z-index:-1;';
      document.body.appendChild(host);
      try {
        host.innerHTML = previewPaperHtml({ ...content, layout }, draft, { linkMode: mode || linkMode, linksMod: w6Links });
        const p = host.querySelector('.resume-paper');
        if (!p) return 0;
        p.style.height = 'auto';
        p.style.minHeight = '0';
        p.style.overflow = 'visible';
        p.style.transform = 'none';
        p.style.boxShadow = 'none';
        return Math.max(p.scrollHeight, p.offsetHeight, p.getBoundingClientRect().height || 0);
      } finally {
        host.remove();
      }
    }

    function updatePreviewScale() {
      const wrap = q('#resume-preview');
      if (!wrap) return;
      const stage = wrap.querySelector('.resume-preview-stage');
      const paper = wrap.querySelector('.resume-paper');
      if (!stage || !paper) return;
      const style = window.getComputedStyle(wrap);
      const paddingX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const available = Math.max(160, wrap.clientWidth - paddingX);
      const paperWidth = paper.offsetWidth || 794;
      const scale = Math.max(0.2, Math.min(1, available / paperWidth));
      paper.style.setProperty('--preview-scale', String(scale));
      stage.style.width = `${Math.round(paperWidth * scale * 100) / 100}px`;
      stage.style.height = `${Math.round(paper.offsetHeight * scale * 100) / 100}px`;
    }

    function updatePageStatus() {
      const paper = q('#resume-preview .resume-paper');
      const status = q('[data-testid="resume-page-status"]');
      const compressBtn = q('[data-testid="page-compress-trigger"]');
      if (!paper || !status) return;
      const a4Px = measureA4HeightPx();
      const height = Math.max(paper.scrollHeight, paper.offsetHeight);
      let pageCount = height > a4Px + 1.5 ? Math.max(1, Math.ceil((height - 1) / a4Px)) : 1;
      let overflow = pageCount > 1;
      let overflowLines = 0;
      if (w6Pagination && typeof w6Pagination.detectPagination === 'function') {
        const content = currentPreviewContent();
        const info = w6Pagination.detectPagination({
          content,
          layout: content.layout,
          measure: { contentHeightPx: height, pageHeightPx: a4Px },
          linkMode,
          locks: (draftSession && draftSession.locks) || [],
        });
        lastPaginationInfo = info;
        pageCount = info.pages || pageCount;
        overflow = Boolean(info.overflow);
        overflowLines = info.overflowLines || 0;
      } else {
        lastPaginationInfo = { pages: pageCount, overflow, overflowLines: 0, pageHeightPx: a4Px, contentHeightPx: height };
      }
      status.textContent = overflow
        ? `内容超出一页，将自动分页（共 ${pageCount} 页${overflowLines ? `，约超出 ${overflowLines} 行` : ''}），可调版式或执行 S06 压缩`
        : '单页范围内';
      status.classList.toggle('is-overflow', overflow);
      if (compressBtn) compressBtn.hidden = !overflow;
    }

    function schedulePreviewLayout() {
      if (layoutRaf) cancelAnimationFrame(layoutRaf);
      layoutRaf = requestAnimationFrame(() => {
        layoutRaf = 0;
        updatePreviewScale();
        updatePageStatus();
      });
    }

    function updatePreviewHint() {
      const hint = q('#preview-hint');
      if (!hint) return;
      const current = getSelectedResume();
      const job = findJob(editorJobId);
      const source = job ? jobLabel(job) : editorJobId ? '岗位已删' : current?.kind === 'master' ? '' : '未归类';
      hint.textContent = current
        ? `当前预览：${KIND_LABELS[current.kind] || '简历'}「${editorName || '未命名简历'}」${source ? ' · ' + source : ''}`
        : '当前预览：个人经历库草稿（选择下方简历版本可切换编辑）。';
      const back = q('[data-testid="resume-back-master"]');
      if (back) {
        back.hidden = !current || current.kind === 'master' || !getResumes().some((r) => r.kind === 'master');
      }
    }

    function updatePreview() {
      const wrap = q('#resume-preview');
      if (wrap) {
        wrap.innerHTML = `<div class="resume-preview-stage">${previewPaperHtml(currentPreviewContent(), draft, { linkMode, linksMod: w6Links })}</div>`;
      }
      updatePreviewHint();
      updateEditorDirtyStatus();
      updateTopDirtyStatus();
      updateOptimizeBaseHint();
      updateOrderBadge();
      renderOptimizeResult();
      refreshLockBadgesInDom();
      applyScopeHighlights();
      try { window.dispatchEvent(new Event('jobflow:prepare-print')); } catch { /* ignore */ }
      schedulePreviewLayout();
    }

    function renderOptimizeResult() {
      const wrap = q('#optimize-result');
      if (!wrap) return;
      const consBtn = q('[data-testid="btn-optimize-conservative"]');
      const aggrBtn = q('[data-testid="btn-optimize-aggressive"]');
      if (consBtn) {
        consBtn.disabled = optimizeLoading;
        consBtn.classList.toggle('is-active', optimizeActiveMode === 'conservative' && !optimizeLoading);
        consBtn.setAttribute('aria-pressed', optimizeActiveMode === 'conservative' ? 'true' : 'false');
      }
      if (aggrBtn) {
        aggrBtn.disabled = optimizeLoading;
        aggrBtn.classList.toggle('is-active', optimizeActiveMode === 'aggressive' && !optimizeLoading);
        aggrBtn.setAttribute('aria-pressed', optimizeActiveMode === 'aggressive' ? 'true' : 'false');
      }
      updateOptimizeBaseHint();
      if (optimizeLoading) {
        const modeLabel = optimizeActiveMode === 'aggressive' ? '策略优化' : '保守优化';
        const stageText = optimizeLoadingLocal
          ? `正在用本地规则优化（不联网）· ${modeLabel}…`
          : `正在生成${modeLabel}，请求在线模型…`;
        const elapsed = Math.max(0, Math.floor((Date.now() - optimizeStartedAt) / 1000));
        const progress = Math.min(92, 8 + elapsed * 8);
        wrap.innerHTML = `<div class="ai-loading optimize-loading" data-testid="optimize-loading">
          <div class="loading-top">
            <div class="loading-title"><span class="spinner" aria-hidden="true"></span><span>${escapeHtml(stageText)}</span></div>
            <button type="button" class="btn btn-ghost btn-sm" data-action="optimize-cancel" data-testid="optimize-cancel">取消</button>
          </div>
          <div class="progress" aria-hidden="true"><span id="optimize-progress" style="width:${progress}%"></span></div>
          <div class="hint">已等待 <strong id="optimize-elapsed" data-testid="optimize-elapsed">${elapsed}</strong> 秒 · ${optimizeLoadingLocal ? '本地规则优化不发送任何内容，不产生网络请求与费用。' : '当前简历文字会发送给已配置的在线模型（不含照片），可取消；也可改用本地规则优化（不联网）。'}</div>
        </div>`;
        return;
      }
      if (optimizeError) {
        wrap.innerHTML = optimizeErrorHtml(optimizeError);
        return;
      }
      const result = optimizeResults[optimizeActiveMode];
      if (!result) {
        wrap.innerHTML = `<div class="ai-empty optimize-empty" data-testid="optimize-empty">
          <div class="spark" aria-hidden="true">✦</div>
          <p>选择「保守优化」或「策略优化」开始生成修改前后对比；结果可保存为新版本或应用到未保存草稿。</p>
        </div>`;
        return;
      }
      wrap.innerHTML = optimizeResultHtml(result);
    }

    function importStatus(text, loading = false) {
      const el = q('#import-status');
      if (!el) return;
      el.innerHTML = loading ? spinner(text || '正在解析…') : escapeHtml(text || '');
    }

    function uploadStatus(text, { loading = false, error = false, success = false } = {}) {
      const el = q('[data-testid="resume-upload-status"]');
      if (!el) return;
      el.classList.toggle('is-loading', Boolean(loading));
      el.classList.toggle('is-error', Boolean(error));
      el.classList.toggle('is-success', Boolean(success));
      if (loading) el.innerHTML = spinner(text || '正在解析…');
      else el.textContent = text || '';
    }

    function syncImportBusy() {
      const busy = uploadBusy || pasteBusy;
      const uploadBtn = q('[data-testid="resume-upload-btn"]');
      const uploadInput = q('[data-testid="resume-upload-file"]');
      const zone = q('[data-testid="resume-upload-dropzone"]');
      const parseBtn = q('[data-testid="resume-import-parse"]');
      const textarea = q('[data-testid="resume-import-text"]');
      if (uploadBtn) uploadBtn.disabled = busy;
      if (uploadInput) uploadInput.disabled = busy;
      if (zone) {
        zone.classList.toggle('is-busy', busy);
        zone.setAttribute('aria-busy', busy ? 'true' : 'false');
      }
      if (parseBtn) parseBtn.disabled = busy;
      if (textarea) textarea.disabled = busy;
    }

    function autoFitSummaryText(fit) {
      if (!fit || !fit.layout) return '';
      const layout = fit.layout;
      const pageText = fit.pages > 1 ? `，约 ${fit.pages} 页` : '';
      return `字号 ${layout.fontSize}pt / 行距 ${layout.lineHeight} / 页边距 ${layout.marginMm}mm / 间距 ${layout.spacing ?? RESUME_SPACING_DEFAULT}${pageText}`;
    }

    function renderImportWarnings(warnings) {
      const list = Array.isArray(warnings) ? warnings.map((w) => String(w || '').trim()).filter(Boolean) : [];
      const nodes = container.querySelectorAll('.resume-import-warnings');
      nodes.forEach((el) => {
        el.hidden = !list.length;
        if (!list.length) {
          el.innerHTML = '';
          return;
        }
        el.innerHTML = `<strong>本机解析提示（请核对，内容已尽量保留）：</strong><ul>${list.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>`;
      });
    }

    function applyImportedProfile(profileRaw, options = {}) {
      const prevPhoto = normalizePhoto(draft.basic && draft.basic.photo);
      const prevLayout = normalizeLayout(draft.layout);
      const prevOrder = normalizeSectionOrder(draft.sectionOrder, draft.customSections || []);
      const raw = profileRaw && typeof profileRaw === 'object' ? profileRaw : {};
      const profile = normalizeClientProfile(profileRaw);
      pendingImportOrder = {
        previousOrder: prevOrder,
        originalOrder: normalizeSectionOrder(profile.sectionOrder, profile.customSections || []),
      };
      if (!profile.basic.photo && prevPhoto) profile.basic.photo = prevPhoto;
      if (!raw.layout || typeof raw.layout !== 'object' || Array.isArray(raw.layout)) profile.layout = prevLayout;
      draft = profile;
      draftDirty = true;
      resetOptimizeState();
      pendingPhotoCandidate = null;
      let photoOutcome = 'none';
      const candidate = options && options.photoCandidate && options.photoCandidate.dataUrl
        ? options.photoCandidate
        : null;
      if (candidate) {
        const existingPhoto = normalizePhoto(draft.basic.photo);
        if (!existingPhoto && (candidate.confidence === 'high' || candidate.confidence === undefined)) {
          draft.basic.photo = candidate.dataUrl;
          photoOutcome = 'applied';
        } else {
          pendingPhotoCandidate = { ...candidate };
          photoOutcome = existingPhoto ? 'kept-existing' : 'needs-confirm';
        }
      } else if (options && options.photoAttempted) {
        photoOutcome = 'none';
      }
      const fit = autoFitLayoutByMeasurement(draft);
      if (fit && fit.layout) draft.layout = fit.layout;
      lastAutoFit = fit;
      renderProfileFields();
      renderProfileItems();
      if (!editorDraft) renderDraftInlineEditor();
      syncLayoutControls();
      renderPhotoCandidate();
      updatePreview();
      updateOptimizeBaseHint();
      renderOptimizeResult();
      renderImportOrderChoice('original');
      if (options && Array.isArray(options.warnings)) renderImportWarnings(options.warnings);
      return { profile: draft, photoOutcome, fit };
    }

    function revealProfileForm() {
      if (editorDraft) {
        loadEditor(null);
        resetOptimizeState();
        renderList();
      }
      profileTab = 'basic';
      if (!splitOpen) splitOpen = true;
      saveUiPrefs();
      applySplitState();
      renderEditor();
      applyProfileTabState();
      updatePreview();
      const pane = q('.resume-inline-editor-pane');
      const nameInput = q('#profile-form [data-bind="basic.name"]');
      if (pane && pane.scrollIntoView) {
        try { pane.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch { /* ignore */ }
      }
      if (nameInput && nameInput.scrollIntoView) {
        try { nameInput.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { /* ignore */ }
      }
      if (nameInput && typeof nameInput.focus === 'function') {
        try { nameInput.focus({ preventScroll: true }); } catch {
          try { nameInput.focus(); } catch { /* ignore */ }
        }
      }
    }

    function triggerUploadPicker() {
      if (uploadBusy || pasteBusy) return;
      const input = q('[data-testid="resume-upload-file"]');
      if (input) input.click();
    }

    /* ------------------------- 业务操作 ------------------------- */
    async function saveProfile(btn) {
      if (btn && btn.disabled) return;
      const content = normalizeClientProfile(draft);
      if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
      try {
        const res = await api('PUT', '/profile', { profile: content });
        draft = normalizeClientProfile(res && res.profile ? res.profile : content);
        draftDirty = false;
        if (!selectedId) {
          if (w5Storage && typeof w5Storage.clearDraftSession === 'function') {
            if (draftAutosave) draftAutosave.cancel();
            w5Storage.clearDraftSession(null);
          }
          initDraftSession(draft, { resume: null, skipRecovery: true });
        }
        await ctx.refresh();
        renderProfileFields();
        if (!editorDraft) renderDraftInlineEditor();
        syncLayoutControls();
        updatePreview();
        renderRecoveryBanner();
        renderChangeAndDiff();
        toast('个人经历库已保存', 'success');
      } catch (err) {
        toast(err.message || '保存经历库失败', 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
      }
    }

    async function createMasterResume(btn) {
      if (btn && btn.disabled) return;
      if (!await confirmDiscardEditor()) return;
      if (btn) btn.disabled = true;
      try {
        const before = editorSnapshot();
        const content = normalizeClientProfile(draft);
        const res = await api('POST', '/resumes', { name: '主简历', kind: 'master', content });
        await ctx.refresh();
        const created = res && res.resume ? res.resume : getResumes()[getResumes().length - 1];
        if (created && before === editorSnapshot()) {
          openVersion(created);
          toast('已从经历库创建主简历，可继续编辑后保存', 'success');
        } else {
          renderList();
          toast('已创建主简历', 'success');
        }
      } catch (err) {
        toast(err.message || '创建简历失败', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    function scrollPreviewIntoView() {
      const content = typeof document !== 'undefined' ? document.getElementById('view-root') : null;
      const card = q('.preview-card');
      if (!content || !card) return;
      const top = content.scrollTop + card.getBoundingClientRect().top - content.getBoundingClientRect().top;
      if (typeof content.scrollTo === 'function') {
        content.scrollTo({ top, behavior: 'smooth' });
      } else {
        content.scrollTop = top;
      }
    }

    function openVersion(resume) {
      loadEditor(resume);
      resetOptimizeState();
      profileTab = 'items';
      splitOpen = true;
      saveUiPrefs();
      applySplitState();
      renderList();
      renderEditor();
      updatePreview();
      renderRecoveryBanner();
      renderRevisionConflict();
      renderChangeAndDiff();
      if (aiPanelOpen) refreshRecommendations();
      else renderAiPanel();
      scrollPreviewIntoView();
    }

    async function selectResume(id) {
      const r = getResumes().find((x) => x.id === id);
      if (!r) { toast('未找到该简历版本', 'error'); return false; }
      if (selectedId === id) {
        if (!splitOpen) setSplitOpen(true);
        scrollPreviewIntoView();
        return true;
      }
      if (!await confirmDiscardEditor()) return false;
      openVersion(r);
      return true;
    }

    async function closeEditor() {
      if (!await confirmDiscardEditor()) return;
      loadEditor(null);
      resetOptimizeState();
      profileTab = 'items';
      saveUiPrefs();
      renderList();
      renderEditor();
      updatePreview();
      renderRecoveryBanner();
      renderRevisionConflict();
      renderChangeAndDiff();
      if (aiPanelOpen) refreshRecommendations();
      else renderAiPanel();
    }

    // 保存请求在途时仍允许输入，后续编辑应相对于刚写入的版本标记未保存。
    function finishVersionSave(saved, before) {
      if (saved.id !== selectedId || before !== editorSnapshot()) {
        if (saved.id === selectedId) {
          editorBaseline = editorSnapshot(saved);
          if (draftSession && saved.revision) draftSession.baseRevision = Number(saved.revision) || draftSession.baseRevision;
          updateEditorDirtyStatus();
        }
        renderList();
        toast('已保存提交的版本，后续修改仍需保存', 'success');
        return false;
      }
      const keptLocks = draftSession && Array.isArray(draftSession.locks) ? clone(draftSession.locks) : [];
      loadEditor(saved);
      if (draftSession && keptLocks.length) {
        draftSession.locks = keptLocks;
      }
      pendingRecovery = null;
      renderList();
      renderEditor();
      updatePreview();
      renderRecoveryBanner();
      renderRevisionConflict();
      renderChangeAndDiff();
      return true;
    }

    /* ------------------------- V2 连续编辑 / 选区 / AI / 锁定 / 历史 / G1 链接编辑器 ------------------------- */
    function getActiveScopeAnchor() {
      const content = currentPreviewContent();
      return buildScopeAnchor({
        scopeKind: aiScopeKind,
        sectionId: aiSectionId,
        itemId: aiItemId,
        customSectionId: aiCustomSectionId,
        selectionAnchor: aiSelection && aiSelection.anchor,
      }, content);
    }

    function getActiveScopeKey(anchor = getActiveScopeAnchor()) {
      if (w5 && typeof w5.scopeKey === 'function') {
        try { return w5.scopeKey(anchor, currentPreviewContent()); } catch { /* fallback */ }
      }
      if (!anchor || anchor.kind === 'resume') return 'resume';
      if (anchor.kind === 'section') return `section:${anchor.sectionId || ''}`;
      if (anchor.kind === 'item') return `item:${anchor.itemId || ''}`;
      if (anchor.kind === 'range' && anchor.segments && anchor.segments[0]) {
        const s = anchor.segments[0];
        return `range:${s.targetId}:${s.start}-${s.end}`;
      }
      return 'resume';
    }

    function renderRecoveryBanner() {
      const slot = q('#draft-recovery-slot');
      if (!slot) return;
      slot.innerHTML = renderRecoveryBannerHtml(pendingRecovery);
      slot.hidden = !slot.innerHTML;
    }

    function renderRevisionConflict() {
      const slot = q('#revision-conflict-slot');
      if (!slot) return;
      slot.innerHTML = renderRevisionConflictHtml(revisionConflict);
      slot.hidden = !slot.innerHTML;
    }

    function renderHistorySlot() {
      const slot = q('#resume-history-slot');
      if (!slot) return;
      slot.innerHTML = renderHistoryPanelHtml(getSelectedResume(), historyPanelOpen);
    }

    function hideContextBar() {
      ctxBarState.visible = false;
      const bar = q('#resume-ctx-bar');
      if (bar) {
        bar.hidden = true;
        bar.innerHTML = '';
      }
    }

    function showContextBar(label, rect) {
      // 顶部 AI 面板已展开时，上下文浮栏让位，避免界面重复
      if (aiPanelOpen || !splitOpen) {
        hideContextBar();
        return;
      }
      const anchor = getActiveScopeAnchor();
      const lk = getLockStatusForAnchor(anchor);
      ctxBarState = {
        visible: true,
        label: String(label || formatScopeDescription(anchor, currentPreviewContent())),
        locked: lk.locked,
        hasManual: lk.manual,
      };
      const bar = q('#resume-ctx-bar');
      if (!bar) return;
      bar.innerHTML = renderContextBarHtml(ctxBarState);
      bar.hidden = false;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      const barW = Math.min(360, bar.offsetWidth || 280);
      const barH = bar.offsetHeight || 38;
      let left = rect ? rect.left + (rect.width / 2) - (barW / 2) : 40;
      let top = rect ? rect.top - barH - 10 : 120;
      if (top < 64 && rect) top = rect.bottom + 10;
      left = Math.max(12, Math.min(vw - barW - 12, left));
      top = Math.max(60, Math.min(vh - barH - 12, top));
      bar.style.left = `${Math.round(left)}px`;
      bar.style.top = `${Math.round(top)}px`;
    }

    function refreshLockBadgesInDom() {
      const content = currentPreviewContent();
      const previewWrap = q('#resume-preview');
      const editorPane = q('.resume-inline-editor-pane');
      const locks = (draftSession && draftSession.locks) || [];

      if (previewWrap) {
        previewWrap.querySelectorAll('.resume-editable-line[data-edit-target]').forEach((el) => {
          const st = getLockStatusForLegacyLine(el.dataset.editTarget);
          el.classList.toggle('is-locked', st.locked);
          el.classList.toggle('is-manual-locked', st.locked && st.manual);
          const canonical = toCanonicalTargetId(content, el.dataset.editTarget, w5);
          el.classList.toggle('ai-changed', Boolean(changedTargets.has(el.dataset.editTarget) || (canonical && changedTargets.has(canonical))));
        });
        previewWrap.querySelectorAll('.resume-entry[data-item-id]').forEach((el) => {
          const id = el.dataset.itemId;
          const st = id ? getLockStatusForAnchor({ kind: 'item', itemId: id, customSectionId: el.dataset.customSection || null }) : { locked: false, manual: false };
          el.classList.toggle('is-locked', st.locked);
        });
        previewWrap.querySelectorAll('.resume-section[data-section-id]').forEach((el) => {
          const sid = el.dataset.sectionId;
          const st = sid ? getLockStatusForAnchor({ kind: 'section', sectionId: sid }) : { locked: false, manual: false };
          el.classList.toggle('is-locked', st.locked);
        });
      }
      if (editorPane) {
        editorPane.querySelectorAll('.rich-line[data-edit-target]').forEach((el) => {
          const st = getLockStatusForLegacyLine(el.dataset.editTarget);
          el.classList.toggle('is-locked', st.locked);
          el.classList.toggle('is-manual-locked', st.locked && st.manual);
          const canonical = toCanonicalTargetId(content, el.dataset.editTarget, w5);
          el.classList.toggle('ai-changed', Boolean(changedTargets.has(el.dataset.editTarget) || (canonical && changedTargets.has(canonical))));
          const btn = el.parentElement && el.parentElement.querySelector('.line-lock');
          if (btn) {
            btn.classList.toggle('is-locked', st.locked);
            btn.classList.toggle('is-manual-locked', st.locked && st.manual);
            btn.setAttribute('aria-pressed', st.locked ? 'true' : 'false');
            btn.innerHTML = st.locked ? UI_ICONS.lock : UI_ICONS.unlock;
            btn.title = st.locked ? (st.manual ? '手改默认保护（点击解除保护）' : '已锁定（点击解除锁定）') : '锁定此行，防止 AI 改写';
          }
        });
        editorPane.querySelectorAll('.lock-btn[data-item-id]').forEach((btn) => {
          const st = getLockStatusForAnchor({ kind: 'item', itemId: btn.dataset.itemId, customSectionId: null });
          btn.classList.toggle('is-locked', st.locked);
          btn.classList.toggle('is-manual-locked', st.locked && st.manual);
          btn.setAttribute('aria-pressed', st.locked ? 'true' : 'false');
          btn.innerHTML = st.locked ? UI_ICONS.lock : UI_ICONS.unlock;
        });
        editorPane.querySelectorAll('.lock-btn[data-section-id]').forEach((btn) => {
          const st = getLockStatusForAnchor({ kind: 'section', sectionId: btn.dataset.sectionId });
          btn.classList.toggle('is-locked', st.locked);
          btn.classList.toggle('is-manual-locked', st.locked && st.manual);
          btn.setAttribute('aria-pressed', st.locked ? 'true' : 'false');
          btn.innerHTML = st.locked ? UI_ICONS.lock : UI_ICONS.unlock;
        });
      }
      void locks;
    }

    function applyScopeHighlights() {
      const previewWrap = q('#resume-preview');
      const editorPane = q('.resume-inline-editor-pane');
      const active = aiPanelOpen || ctxBarState.visible;
      if (previewWrap) {
        previewWrap.classList.toggle('scope-whole', active && aiScopeKind === 'resume');
        previewWrap.querySelectorAll('.scope-target, .is-selection-scope').forEach((el) => el.classList.remove('scope-target', 'is-selection-scope'));
      }
      if (editorPane) {
        editorPane.classList.toggle('scope-whole', active && aiScopeKind === 'resume');
        editorPane.querySelectorAll('.scope-target, .is-selection-scope').forEach((el) => el.classList.remove('scope-target', 'is-selection-scope'));
      }
      if (!active) return;
      const content = currentPreviewContent();
      if (aiScopeKind === 'section' && aiSectionId) {
        if (previewWrap) previewWrap.querySelector(`.resume-section[data-section-id="${aiSectionId}"]`)?.classList.add('scope-target');
        if (editorPane) editorPane.querySelector(`.side-edit-section[data-section-id="${aiSectionId}"]`)?.classList.add('scope-target');
      } else if (aiScopeKind === 'item' && aiItemId) {
        if (previewWrap) previewWrap.querySelector(`.resume-entry[data-item-id="${aiItemId}"]`)?.classList.add('scope-target');
        if (editorPane) editorPane.querySelector(`.side-edit-item[data-item-id="${aiItemId}"]`)?.classList.add('scope-target');
      } else if (aiScopeKind === 'range' && aiSelection && Array.isArray(aiSelection.segments)) {
        for (const seg of aiSelection.segments) {
          const legacy = seg.legacyTargetId || toLegacyTargetId(content, seg.targetId, w5);
          if (!legacy) continue;
          if (previewWrap) editTargetEl(previewWrap, legacy)?.classList.add('is-selection-scope');
          if (editorPane) editTargetEl(editorPane, legacy)?.classList.add('is-selection-scope');
        }
      }
    }

    function renderAiPanel() {
      const toggleBtn = q('[data-testid="ai-panel-toggle"]');
      if (toggleBtn) {
        toggleBtn.classList.toggle('is-active', aiPanelOpen);
        toggleBtn.setAttribute('aria-expanded', aiPanelOpen ? 'true' : 'false');
      }
      const slot = q('#ai-panel-slot');
      if (!slot) return;
      if (!aiPanelOpen || !splitOpen) {
        slot.hidden = true;
        slot.innerHTML = '';
        applyScopeHighlights();
        return;
      }
      const content = currentPreviewContent();
      const anchor = getActiveScopeAnchor();
      const sKey = getActiveScopeKey(anchor);
      const scopeLock = getLockStatusForAnchor(anchor);
      const lastRuns = (draftSession && draftSession.lastRunsByScope) || {};
      const scopeLastRun = lastRuns[sKey] || null;
      const targetLabel = aiProtectedSelection
        ? `受保护内容（${aiProtectedSelection.kind === 'links' ? '作品链接' : '身份/结构信息'} · 仅只读核对）`
        : formatScopeDescription(anchor, content);
      slot.hidden = false;
      slot.innerHTML = renderAiPanelHtml({
        open: aiPanelOpen,
        scopeKind: aiScopeKind,
        scopeKey: sKey,
        hasSelection: Boolean(aiSelection && aiSelection.anchor && aiSelection.segments && aiSelection.segments.length),
        targetLabel,
        scopeLastRun,
        scopeLockState: { locked: scopeLock.locked, hasManual: scopeLock.manual, count: scopeLock.locks.length },
        recommendations: aiRecommendations,
        primarySkillId: aiPrimarySkillId,
        upcoming: aiUpcoming,
        instruction: aiInstruction,
        running: aiRunning,
        runningSkillId: aiRunningSkillId,
        notice: aiNotice,
        preferOffline: aiPreferOffline,
        liveAvailable: isLiveAiMode(),
        lastSource: aiLastSource,
        lastModel: aiLastModel,
        content,
        sectionId: aiSectionId,
        itemId: aiItemId,
        customSectionId: aiCustomSectionId,
        suggestions: (aiLastRun && Array.isArray(aiLastRun.suggestions)) ? aiLastRun.suggestions : [],
        additionDraft: aiAdditionDraft,
      });
      applyScopeHighlights();
    }

    function renderChangeAndDiff() {
      const changeSlot = q('#draft-change-slot');
      const diffSlot = q('#draft-diff-slot');
      if (!changeSlot || !diffSlot) return;
      if (!splitOpen || !draftSession) {
        changeSlot.hidden = true;
        changeSlot.innerHTML = '';
        diffSlot.hidden = true;
        diffSlot.innerHTML = '';
        return;
      }
      const locks = Array.isArray(draftSession.locks) ? draftSession.locks : [];
      const undoCount = Array.isArray(draftSession.undoStack) ? draftSession.undoStack.length : 0;
      const redoCount = Array.isArray(draftSession.redoStack) ? draftSession.redoStack.length : 0;
      const dirty = Boolean(draftSession.dirty);
      const visible = dirty || Boolean(aiLastRun) || undoCount > 0 || redoCount > 0 || locks.length > 0;
      if (!visible) {
        changeSlot.hidden = true;
        changeSlot.innerHTML = '';
        diffSlot.hidden = true;
        diffSlot.innerHTML = '';
        return;
      }
      const cumulativeDiff = (diffOpen || dirty) && w5 && typeof w5.diffContent === 'function'
        ? w5.diffContent(draftSession.originalContent, draftSession.content, { locks })
        : { hasRealChange: dirty, changes: [], stats: {} };
      const { barHtml, diffHtml } = renderChangeAndDiffHtml({
        visible,
        dirty,
        undoCount,
        redoCount,
        lockCount: locks.length,
        manualLockCount: locks.filter((l) => l && l.origin === 'manual-edit').length,
        locks,
        lastRun: aiLastRun,
        cumulativeDiff,
        diffOpen,
        diffTab,
      });
      changeSlot.hidden = !barHtml;
      changeSlot.innerHTML = barHtml;
      diffSlot.hidden = !diffHtml;
      diffSlot.innerHTML = diffHtml;
    }

    async function refreshRecommendations() {
      const seq = ++recommendSeq;
      const content = currentPreviewContent();
      const job = findJob(editorJobId) || null;
      const anchor = getActiveScopeAnchor();
      const overflow = Boolean(lastPaginationInfo && lastPaginationInfo.overflow);
      const res = await fetchSkillRecommendations({
        api,
        w2Skills,
        content,
        resumeId: selectedId || null,
        job,
        scope: anchor,
        isWholeBullet: Boolean(aiSelection && aiSelection.isWholeBullet),
        overflow,
        locks: (draftSession && draftSession.locks) || [],
        protectedTarget: Boolean(aiProtectedSelection),
        protectedKind: aiProtectedSelection ? aiProtectedSelection.kind : '',
      });
      if (seq !== recommendSeq) return;
      aiRecommendations = Array.isArray(res && res.recommendations) ? res.recommendations : [];
      aiPrimarySkillId = (res && res.primary) || (aiRecommendations[0] && aiRecommendations[0].skillId) || 'S01';
      aiUpcoming = Array.isArray(res && res.upcoming) ? res.upcoming : [];
      renderAiPanel();
    }

    function ensureDefaultSectionAndItem() {
      const content = currentPreviewContent();
      const items = (content && content.items) || [];
      const customItems = ((content && content.customSections) || []).flatMap((sec) => (sec && Array.isArray(sec.items) ? sec.items : []));
      const allItems = [...items, ...customItems];
      if (!aiItemId || !allItems.some((it) => it && it.id === aiItemId)) {
        const first = items.find((it) => it && it.type === 'experience') || items.find((it) => it && it.type === 'project') || items[0];
        aiItemId = first && first.id ? first.id : '';
        aiCustomSectionId = null;
      }
      if (!aiSectionId) {
        if (items.some((it) => it && it.type === 'experience')) aiSectionId = 'experience';
        else if (items.some((it) => it && it.type === 'project')) aiSectionId = 'project';
        else aiSectionId = 'summary';
      }
    }

    function setAiScope(kind, opts = {}) {
      if (kind === 'range' && (!aiSelection || !aiSelection.segments || !aiSelection.segments.length)) {
        toast('请先在左侧预览或右侧编辑区划选一段正文文字', 'info');
        return;
      }
      aiProtectedSelection = null;
      aiScopeKind = kind;
      if (opts.sectionId !== undefined) aiSectionId = opts.sectionId;
      if (opts.itemId !== undefined) {
        aiItemId = opts.itemId;
        aiCustomSectionId = opts.customSectionId || null;
      }
      ensureDefaultSectionAndItem();
      // 按范围隔离上次指令与结果提示
      const sKey = getActiveScopeKey();
      const mem = draftSession && draftSession.lastRunsByScope && draftSession.lastRunsByScope[sKey];
      aiInstruction = mem && mem.instruction ? mem.instruction : '';
      aiNotice = null;
      aiPendingMismatch = null;
      aiAdditionDraft = null;
      refreshRecommendations();
      renderAiPanel();
      applyScopeHighlights();
    }

    function openAiPanel() {
      if (!splitOpen) setSplitOpen(true);
      ensureDefaultSectionAndItem();
      aiPanelOpen = true;
      hideContextBar();
      refreshRecommendations();
      renderAiPanel();
    }

    function closeAiPanel() {
      aiPanelOpen = false;
      aiNotice = null;
      aiPendingMismatch = null;
      aiAdditionDraft = null;
      renderAiPanel();
      applyScopeHighlights();
    }

    async function unlockLocksWithConfirm(locksToRemove, label = '解除锁定') {
      if (!draftSession || !locksToRemove || !locksToRemove.length) return false;
      const hasManual = locksToRemove.some((l) => l && l.origin === 'manual-edit');
      if (hasManual) {
        const ok = await confirm({
          title: '解除手改默认保护',
          message: '所选范围包含你手动修改后的内容（默认受保护以防 AI 覆盖）。确认解除保护，允许后续 AI 改写吗？',
          confirmText: '确认解除保护',
          danger: false,
        });
        if (!ok) return false;
      }
      cancelActiveSkillRun({ silent: true });
      let next = draftSession;
      for (const lk of locksToRemove) {
        if (w5 && typeof w5.removeSessionLock === 'function') {
          next = w5.removeSessionLock(next, lk.id, { label });
        } else {
          next = { ...clone(next), locks: (next.locks || []).filter((x) => x.id !== lk.id), revision: (next.revision || 0) + 1 };
        }
      }
      syncDraftFromSession(next, { rerenderEditor: false, rerenderPreview: false });
      refreshLockBadgesInDom();
      toast(hasManual ? '已解除手改保护，后续 AI 可修改该范围' : '已解除锁定', 'info');
      return true;
    }

    async function toggleLockForAnchor(anchor, label) {
      if (!draftSession || !anchor) return;
      if (anchor.kind === 'resume') {
        toast('请先选择板块、单段经历、正文行或划选文字再锁定', 'info');
        return;
      }
      const st = getLockStatusForAnchor(anchor);
      if (st.locked && st.locks.length) {
        await unlockLocksWithConfirm(st.locks, '解除锁定');
        return;
      }
      cancelActiveSkillRun({ silent: true });
      const next = w5 && typeof w5.addSessionLock === 'function'
        ? w5.addSessionLock(draftSession, anchor, { origin: 'explicit', label: label || formatScopeDescription(anchor, currentPreviewContent()) })
        : {
          ...clone(draftSession),
          locks: [...(draftSession.locks || []), { id: uid('lock'), kind: anchor.kind, anchor, origin: 'explicit', label: label || '显式锁定', createdAt: nowIsoLocal() }],
          revision: (draftSession.revision || 0) + 1,
        };
      syncDraftFromSession(next, { rerenderEditor: false, rerenderPreview: false });
      refreshLockBadgesInDom();
      toast('已锁定该范围，后续 AI 改写与压缩会自动跳过', 'success');
    }

    async function toggleLineLock(legacyTarget) {
      const content = currentPreviewContent();
      const canonical = toCanonicalTargetId(content, legacyTarget, w5);
      const desc = canonical ? describeCanonicalTarget(content, canonical) : null;
      if (!desc) return;
      await toggleLockForAnchor({
        kind: 'field',
        targetId: canonical,
        itemId: desc.itemId,
        sectionId: desc.sectionId,
        customSectionId: desc.customSectionId,
        field: desc.field,
        lineIndex: desc.lineIndex,
      }, `行锁定 · ${(desc.plain || '').slice(0, 14)}`);
    }

    async function toggleItemLock(itemId) {
      if (!itemId) return;
      const content = currentPreviewContent();
      const item = (content.items || []).find((it) => it && it.id === itemId);
      const label = item ? (item.title || item.org || '单段经历') : '单段经历';
      await toggleLockForAnchor({ kind: 'item', itemId, customSectionId: null }, `经历锁定 · ${label.slice(0, 16)}`);
    }

    async function toggleSectionLock(sectionId) {
      if (!sectionId) return;
      await toggleLockForAnchor({ kind: 'section', sectionId }, `板块锁定 · ${sectionTitleForContent(currentPreviewContent(), sectionId.replace(/^custom:/, ''))}`);
    }

    function altSkillSuggestions(excludeId) {
      return aiRecommendations
        .filter((r) => r.skillId !== excludeId)
        .slice(0, 2)
        .map((r) => ({ skillId: r.skillId, label: r.name }));
    }

    /** 统一执行 S01–S06：真实接口 /api/resumes/skill/run → W2 模块/W6 S06 本地兜底 → W5 applySessionPatch 直接进草稿 */
    async function runSkillAction(skillId, customInstruction = '', opts = {}) {
      if (!aiPanelOpen) openAiPanel();
      if (aiRunning) cancelActiveSkillRun({ silent: true });
      const skipMismatch = Boolean(opts && opts.skipMismatch);
      aiPendingMismatch = null;
      aiAdditionDraft = null;
      const sid = String(skillId || aiPrimarySkillId || 'S01').toUpperCase();
      if (sid === 'S07') {
        aiNotice = { type: 'info', text: 'S07 价值挖掘本轮先整理不启用，可改试其他推荐动作。', alternatives: altSkillSuggestions('S07') };
        renderAiPanel();
        return;
      }
      const content = currentPreviewContent();
      const anchor = getActiveScopeAnchor();
      const currentJob = findJob(editorJobId) || null;
      if (sid === 'S02' && !currentJob) {
        aiNotice = { type: 'risk', text: 'S02 岗位匹配需要先关联目标岗位；请在右侧「关联岗位」选择，或改试：', alternatives: [{ skillId: 'S01', label: '整体优化' }, { skillId: 'S05', label: '事实保护' }] };
        renderAiPanel();
        return;
      }
      if (aiProtectedSelection && ['S03', 'S04'].includes(sid)) {
        aiNotice = { type: 'locked', text: '身份、时间与作品链接属于结构保护内容，不支持改写；可使用 S05 事实核对。', alternatives: [{ skillId: 'S05', label: '事实保护' }] };
        renderAiPanel();
        return;
      }
      if (anchor.kind === 'range' && aiSelection && aiSelection.multiItem && ['S03', 'S04'].includes(sid)) {
        aiNotice = { type: 'risk', text: '跨条目选区不支持 S03/S04，请改选单段经历、板块或整份简历。', alternatives: [{ skillId: 'S01', label: '整体优化' }, { skillId: 'S05', label: '事实保护' }] };
        renderAiPanel();
        return;
      }
      // 局部范围命中锁定：提前明确提示，提供解除锁定入口
      if (anchor.kind === 'range') {
        const lockSt = getLockStatusForAnchor(anchor);
        if (lockSt.locked) {
          aiNotice = {
            type: 'locked',
            text: lockSt.manual ? '当前选区包含手改默认保护内容，未改写；可解除保护后重试或更换范围。' : '当前选区已锁定，未改写；可解锁后重试或更换范围。',
            alternatives: [{ action: 'ai-toggle-scope-lock', label: lockSt.manual ? '解除手改保护' : '解除锁定' }],
          };
          renderAiPanel();
          return;
        }
      }

      const instruction = String(customInstruction || aiInstruction || '').trim();
      aiInstruction = instruction;
      // A2：执行前确定性检测范围-指令错配（不调后端/模型）
      if (!skipMismatch) {
        const mismatch = detectInstructionScopeMismatch(instruction, anchor, content);
        if (mismatch) {
          aiPendingMismatch = { skillId: sid, instruction, mismatch };
          aiNotice = {
            type: 'risk',
            text: mismatch.text,
            alternatives: [
              { action: 'ai-mismatch-switch', label: `切到「${mismatch.targetLabel}」并执行` },
              { action: 'ai-mismatch-continue', label: '仍按当前范围执行' },
            ],
          };
          renderAiPanel();
          return;
        }
      }
      aiPendingMismatch = null;
      // A3：新增/补充类指令走“拟补充草案 → 用户确认后写入”闭环，不让模型直接改正文
      const additionMode = detectAdditionIntent(instruction);
      const confirmedClaimsPayload = clone((draftSession && draftSession.confirmedClaims) || []);
      const runContent = clone(draftSession ? draftSession.content : content);
      const baseHash = computeContentHash(runContent);
      const baseRevision = selectedId && draftSession ? draftSession.baseRevision : null;
      const requestId = uid('req');
      const guard = {
        sessionEpoch,
        sessionId: draftSession ? draftSession.sessionId : '',
        resumeId: selectedId || null,
        jobId: editorJobId || null,
        baseRevision,
        baseHash,
        sessionRevision: draftSession ? draftSession.revision : 0,
        requestId,
      };
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      aiController = controller;
      aiActiveRequestId = requestId;
      aiRunning = true;
      aiRunningSkillId = sid;
      aiNotice = null;
      renderAiPanel();

      const offline = aiPreferOffline || !isLiveAiMode();
      const filterLocked = anchor.kind !== 'range';
      let response = null;
      let s06Local = null;

      try {
        try {
          response = await api('POST', '/resumes/skill/run', {
            requestId,
            skillId: sid,
            scope: anchor,
            resumeId: selectedId || null,
            jobId: editorJobId || null,
            baseRevision,
            baseHash,
            content: runContent,
            mode: 'conservative',
            instruction,
            offline,
            locks: clone((draftSession && draftSession.locks) || []),
            claims: confirmedClaimsPayload,
            confirmedClaims: confirmedClaimsPayload,
            ...(additionMode ? { additionIntent: { active: true, mode: 'draft', instruction } } : {}),
            options: { preserveFormat: true, filterLocked },
          }, controller ? { signal: controller.signal } : undefined);
        } catch (apiErr) {
          if (apiErr && (apiErr.name === 'AbortError' || apiErr.code === 'ABORT_ERR')) return;
          const isRouteMissing = apiErr && (apiErr.status === 404 || apiErr.code === 'NOT_FOUND');
          if (!isRouteMissing) throw apiErr;

          // W2 后端路由尚未集成时，按真实模块优先级兜底（绝不掩盖真实非 404 异常）
          if (w2Skills && typeof w2Skills.runSkillLocal === 'function') {
            response = await w2Skills.runSkillLocal({
              requestId,
              skillId: sid,
              scope: anchor,
              content: runContent,
              job: currentJob,
              baseRevision,
              baseHash,
              instruction,
              locks: clone((draftSession && draftSession.locks) || []),
              claims: confirmedClaimsPayload,
              confirmedClaims: confirmedClaimsPayload,
              ...(additionMode ? { additionIntent: { active: true, mode: 'draft', instruction } } : {}),
              offline: true,
            });
          } else if (sid === 'S06' && w6Pagination) {
            s06Local = buildLocalS06Patch({
              content: runContent,
              layout: runContent.layout,
              measure: measurePaperHeightForPagination,
              linkMode,
              locks: (draftSession && draftSession.locks) || [],
              draftEngine: w5,
              paginationMod: w6Pagination,
              baseRevision,
            });
            if (!s06Local) throw apiErr;
            response = {
              requestId,
              skillId: 'S06',
              status: s06Local.status,
              source: 'local',
              offline: true,
              baseRevision,
              baseHash,
              scope: { kind: 'resume' },
              patch: s06Local.patch,
              preview: {
                hasRealChange: s06Local.status === 'ok',
                summary: s06Local.patch.summary,
                diff: [],
                risks: [],
                oneLineHint: s06Local.status === 'no_change' ? s06Local.patch.summary : null,
              },
              suggestions: s06Local.suggestions,
              warnings: s06Local.warnings,
              violations: [],
            };
          } else if (sid === 'S01' && w5 && typeof w5.buildPatch === 'function') {
            // 整份优化在无 W2 路由时可走现有 /api/resumes/optimize 并转为 W5 补丁直接进入草稿
            const optRes = await api('POST', '/resumes/optimize', {
              profile: runContent,
              mode: 'conservative',
              local: offline,
              ...(editorJobId ? { jobId: editorJobId } : {}),
            }, controller ? { signal: controller.signal } : undefined);
            const candidate = normalizeClientProfile(optRes && optRes.content ? optRes.content : runContent);
            candidate.links = clone(runContent.links || []);
            candidate.layout = clone(runContent.layout);
            const built = w5.buildPatch(runContent, candidate, {
              skillId: 'S01',
              scope: anchor,
              baseRevision,
              baseHash,
              locks: (draftSession && draftSession.locks) || [],
            });
            response = {
              requestId,
              skillId: 'S01',
              status: built.ops && built.ops.length ? 'ok' : 'no_change',
              source: optRes && optRes.source === 'live' ? 'live' : 'local',
              offline: !(optRes && optRes.source === 'live'),
              baseRevision,
              baseHash,
              scope: anchor,
              patch: built,
              preview: {
                hasRealChange: Boolean(built.ops && built.ops.length),
                summary: built.summary || '整份优化完成',
                diff: [],
                risks: [],
                oneLineHint: built.ops && built.ops.length ? null : '本次没有实际改动，可换个方向',
              },
              suggestions: [],
              warnings: [],
              violations: built.violations || [],
            };
          } else {
            throw new Error('后端 Skill 接口（/api/resumes/skill/run）尚未就绪，等待 W2 路由集成');
          }
        }

        // 过期响应 / 切岗 / 切版本 / 手改后丢弃（绝不串写）
        const staleContext = !draftSession
          || guard.sessionEpoch !== sessionEpoch
          || guard.sessionId !== draftSession.sessionId
          || guard.resumeId !== (selectedId || null)
          || guard.jobId !== (editorJobId || null)
          || guard.sessionRevision !== draftSession.revision
          || guard.requestId !== aiActiveRequestId
          || guard.baseHash !== computeContentHash(draftSession.content);
        if (staleContext) {
          toast('旧 AI 响应已过期，已自动丢弃，未覆盖当前草稿', 'info');
          return;
        }

        aiRunning = false;
        aiRunningSkillId = '';
        aiController = null;
        aiActiveRequestId = '';
        aiLastSource = response && response.source === 'live' ? 'live' : 'local';
        aiLastModel = (response && response.model) || '';

        const patch = response && response.patch ? response.patch : null;
        const warnings = Array.isArray(response && response.warnings) ? response.warnings : [];
        const suggestions = Array.isArray(response && response.suggestions) ? response.suggestions : [];
        const previewRisks = Array.isArray(response && response.preview && response.preview.risks) ? response.preview.risks : [];

        // A3：拟补充草案分支——只展示确认卡，不静默覆盖正文
        if (additionMode) {
          const rawDraft = response && response.additionDraft && typeof response.additionDraft === 'object' ? response.additionDraft : null;
          let additionDraft = rawDraft && rawDraft.text
            ? { ...rawDraft, text: String(rawDraft.text), source: rawDraft.source || (response && response.source === 'live' ? 'live' : 'local') }
            : null;
          if (!additionDraft && w2Skills && typeof w2Skills.buildAdditionDraftLocal === 'function') {
            try {
              const localAdd = w2Skills.buildAdditionDraftLocal({ content: runContent, scope: anchor, job: currentJob, instruction });
              if (localAdd && localAdd.additionDraft) additionDraft = localAdd.additionDraft;
            } catch { /* ignore */ }
          }
          if (!additionDraft) {
            aiNotice = {
              type: 'error',
              text: '未能生成拟补充草案，请修改指令后重试',
              alternatives: [{ action: 'ai-focus-instruction', label: '修改指令' }],
            };
            renderAiPanel();
            return;
          }
          aiAdditionDraft = additionDraft;
          const addSummary = (response && response.preview && response.preview.summary)
            || `已生成拟补充草案（${additionDraft.targetLabel || '当前范围'}），请确认属实后写入草稿`;
          aiNotice = null;
          if (suggestions.length || warnings.length) {
            aiLastRun = {
              skillId: sid,
              changed: false,
              changeCount: 0,
              summary: addSummary,
              diff: [],
              skippedLocked: [],
              risks: previewRisks,
              suggestions,
              warnings,
              offline: response && response.offline !== false,
              source: aiLastSource,
            };
          } else {
            aiLastRun = null;
          }
          renderChangeAndDiff();
          renderAiPanel();
          toast('已生成拟补充草案，请确认属实后写入草稿', 'info');
          return;
        }

        // S06 若需要切换链接紧凑模式
        let linkModeDidChange = false;
        if (sid === 'S06' && s06Local && s06Local.linkModeChanged && s06Local.nextLinkMode !== linkMode) {
          linkMode = s06Local.nextLinkMode;
          linkModeDidChange = true;
        }

        // 无变化分支：仅一行换方向，不弹风险提醒，不改草稿
        if (!patch || !Array.isArray(patch.ops) || !patch.ops.length || response.status === 'no_change') {
          if (linkModeDidChange) {
            updatePreview();
            aiLastRun = {
              skillId: sid,
              changed: true,
              changeCount: 1,
              summary: '已切换为更紧凑的作品链接展示',
              diff: [],
              skippedLocked: [],
              risks: [],
              suggestions,
              warnings,
              offline: response.offline !== false,
            };
            renderChangeAndDiff();
            renderAiPanel();
            toast('已切换作品链接为更紧凑展示', 'success');
            return;
          }
          const oneLine = (response && response.preview && response.preview.oneLineHint)
            || (patch && patch.summary)
            || '没有实际改动，已保留原文；可换个方向：';
          aiNotice = {
            type: 'nochange',
            text: oneLine,
            alternatives: altSkillSuggestions(sid),
          };
          if (suggestions.length) {
            aiLastRun = {
              skillId: sid,
              changed: false,
              changeCount: 0,
              summary: oneLine,
              diff: [],
              skippedLocked: [],
              risks: previewRisks,
              suggestions,
              warnings,
              offline: response && response.offline !== false,
            };
            renderChangeAndDiff();
          }
          renderAiPanel();
          return;
        }

        // 通过 W5 applySessionPatch 原子校验并直接写入当前可编辑草稿
        let applied = null;
        if (w5 && typeof w5.applySessionPatch === 'function') {
          applied = w5.applySessionPatch(draftSession, patch, {
            expected: {
              sessionId: guard.sessionId,
              resumeId: guard.resumeId,
              jobId: guard.jobId,
              baseRevision: guard.baseRevision,
              baseHash: guard.baseHash,
              sessionRevision: guard.sessionRevision,
              sessionEpoch: guard.sessionEpoch,
            },
            scope: anchor,
            scopeKey: getActiveScopeKey(anchor),
            skillId: sid,
            instruction,
            filterLocked,
            allowLayout: sid === 'S06',
            requestId,
            activeRequestId: requestId,
            claims: clone((draftSession && draftSession.confirmedClaims) || []),
          });
        } else {
          throw new Error('草稿引擎（W5）未加载，无法安全应用补丁');
        }

        if (applied.discarded || applied.stale) {
          toast((applied.error && applied.error.message) || '补丁已过期，已丢弃', 'info');
          renderAiPanel();
          return;
        }

        if (!applied.ok) {
          const code = (applied.error && applied.error.code) || 'PATCH_REJECTED';
          const msg = (applied.error && applied.error.message) || '补丁未通过事实/格式/范围校验，草稿未改动';
          const isLockErr = code === 'LOCKED_CONTENT';
          aiNotice = {
            type: isLockErr ? 'locked' : 'risk',
            text: `${msg}（${code}）`,
            alternatives: isLockErr
              ? [{ action: 'ai-toggle-scope-lock', label: '解除当前范围锁定' }]
              : altSkillSuggestions(sid),
          };
          renderAiPanel();
          return;
        }

        if (!applied.changed) {
          const skipped = applied.skippedLocked || [];
          aiNotice = skipped.length
            ? {
              type: 'locked',
              text: `命中 ${skipped.length} 处锁定/手改保护内容，已自动跳过，未产生改动。`,
              alternatives: [{ action: 'ai-toggle-scope-lock', label: '解除锁定' }],
            }
            : {
              type: 'nochange',
              text: '本次没有实际改动，已保留原文；可换个方向：',
              alternatives: altSkillSuggestions(sid),
            };
          renderAiPanel();
          return;
        }

        // 成功直接进入可编辑草稿（无需“接受整份”或先存版本），保留原版本不变
        const nextChanged = new Set();
        const diffList = (applied.diff && applied.diff.changes && applied.diff.changes.length)
          ? applied.diff.changes
          : ((response.preview && response.preview.diff) || []);
        for (const ch of diffList) {
          const tid = ch && ch.anchor && (ch.anchor.targetId || (ch.anchor.segments && ch.anchor.segments[0] && ch.anchor.segments[0].targetId));
          if (tid) nextChanged.add(tid);
        }
        changedTargets = nextChanged;

        // 若当前为范围选区，应用后自动同步新选区或退回条目以便连续调整
        if (anchor.kind === 'range') {
          aiSelection = null;
          aiScopeKind = aiItemId ? 'item' : (aiSectionId ? 'section' : 'resume');
        }

        const realRisks = [
          ...previewRisks,
          ...(warnings.includes('OVERFLOW_REMAINS') ? ['已压至可读下限但仍超出一页，建议参考精简建议手动删减'] : []),
        ];
        aiLastRun = {
          skillId: sid,
          changed: true,
          changeCount: diffList.length || (applied.appliedOps ? applied.appliedOps.length : 1),
          summary: (patch && patch.summary) || (response.preview && response.preview.summary) || `${(SKILL_META[sid] && SKILL_META[sid].name) || sid}已完成`,
          diff: diffList,
          skippedLocked: applied.skippedLocked || [],
          risks: realRisks,
          suggestions,
          warnings,
          offline: response.offline !== false,
          source: aiLastSource,
        };
        diffOpen = false; // 差异与原因默认折叠
        diffTab = 'last';
        aiNotice = realRisks.length
          ? { type: 'risk', text: realRisks[0], alternatives: [] }
          : null;

        syncDraftFromSession(applied.session, { rerenderEditor: true, rerenderPreview: true });
        syncLayoutControls();
        toast(`${(SKILL_META[sid] && SKILL_META[sid].name) || sid}已直接写入草稿（${aiLastSource === 'live' ? '在线模型' : '本地规则'}），可继续局部微调或撤销`, 'success');
      } catch (err) {
        if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) return;
        aiRunning = false;
        aiRunningSkillId = '';
        aiController = null;
        aiActiveRequestId = '';
        const code = (err && err.code) || '';
        const msg = (err && err.message) || 'AI 请求失败，草稿未改动';
        const errDetails = (err && err.details) || (err && err.data && err.data.error && err.data.error.details) || {};
        const violations = Array.isArray(errDetails.violations) ? errDetails.violations : [];
        const firstViolation = violations[0] || null;
        const detailMsg = firstViolation && firstViolation.message ? String(firstViolation.message) : '';
        const quote = firstViolation && firstViolation.quote ? String(firstViolation.quote) : '';
        const reasonParts = []
        if (detailMsg && detailMsg !== msg) reasonParts.push(detailMsg)
        else if (msg) reasonParts.push(msg)
        if (quote) reasonParts.push(`命中原句：「${quote.slice(0, 80)}」`)
        const deterministicCodes = ['FACT_VIOLATION', 'OUT_OF_SCOPE', 'FORMAT_LOST', 'PROTECTED_FIELD']
        const alts = [{ action: 'ai-focus-instruction', label: '修改指令' }];
        for (const rec of (aiRecommendations || []).filter((r) => r && r.skillId && r.skillId !== sid).slice(0, 2)) {
          alts.push({ skillId: rec.skillId, label: `改试${rec.name || rec.skillId}` });
        }
        if (!aiPreferOffline) alts.push({ action: 'ai-retry-offline', label: '改用本地规则（离线）' });
        if (!deterministicCodes.includes(code)) alts.push({ skillId: sid, label: '重试' });
        aiNotice = {
          type: 'error',
          text: `${reasonParts.join('；') || msg}${code ? `（${code}）` : ''}`,
          alternatives: alts,
        };
        renderAiPanel();
      }
    }

    async function handleAdditionConfirm() {
      if (!draftSession || !aiAdditionDraft) return;
      const ta = q('#ai-addition-text');
      const text = String((ta ? ta.value : aiAdditionDraft.text) || '').trim();
      if (!text) {
        toast('请先填写拟补充文本', 'warn');
        return;
      }
      const target = (aiAdditionDraft.target && typeof aiAdditionDraft.target === 'object') ? aiAdditionDraft.target : aiAdditionDraft;
      const kindness = target.targetKind || '';
      const targetLabel = target.targetLabel || '当前范围';
      const targetAnchor = kindness === 'summary'
        ? { kind: 'field', targetId: 'basic.summary', sectionId: 'summary', field: 'summary', lineIndex: null }
        : kindness === 'skills'
          ? { kind: 'field', targetId: 'skills', sectionId: 'skills', field: 'skills', lineIndex: null }
          : kindness === 'customLines'
            ? { kind: 'section', sectionId: `custom:${target.customSectionId}` }
            : kindness === 'customItemBullets'
              ? { kind: 'item', itemId: target.itemId, customSectionId: target.customSectionId || null }
              : kindness === 'itemBullets'
                ? { kind: 'item', itemId: target.itemId, customSectionId: null }
                : null;
      if (targetAnchor) {
        const lk = getLockStatusForAnchor(targetAnchor);
        if (lk.locked) {
          aiNotice = {
            type: 'locked',
            text: '目标范围已锁定或含手改保护，未写入；请先解除保护后再确认补充。',
            alternatives: [{ action: 'ai-toggle-scope-lock', label: lk.manual ? '解除手改保护' : '解除锁定' }],
          };
          renderAiPanel();
          return;
        }
      }
      const base = normalizeClientProfile(draftSession.content);
      const next = clone(base);
      let targetPath = target.targetPath || '';
      const addition = text.replace(/^[-•·\s]+/, '').trim();
      if (kindness === 'summary') {
        const old = String(next.basic.summary || '');
        const bare = addition.replace(/[。！？.!?]+$/, '');
        if (old.includes(addition) || (bare && old.includes(bare))) {
          toast('该内容已在个人优势中，无需重复补充', 'info');
          return;
        }
        next.basic.summary = old ? `${old}${/[。！？.!?]$/.test(old) ? ' ' : ' '}${addition}` : addition;
        targetPath = 'basic.summary';
      } else if (kindness === 'skills') {
        const parts = addition.split(/[、,，;；\n]/).map((x) => x.trim()).filter(Boolean);
        const existing = new Set((next.skills || []).map((s) => String(s).toLowerCase()));
        const fresh = parts.filter((x) => !existing.has(x.toLowerCase()));
        if (!fresh.length) {
          toast('这些技能已在专业技能中，无需重复添加', 'info');
          return;
        }
        next.skills = [...(next.skills || []), ...fresh];
        targetPath = 'skills';
      } else if (kindness === 'itemBullets' || kindness === 'customItemBullets') {
        const item = kindness === 'customItemBullets'
          ? ((next.customSections || []).find((sec) => sec && sec.id === target.customSectionId)?.items || []).find((it) => it && it.id === target.itemId)
          : (next.items || []).find((it) => it && it.id === target.itemId);
        if (!item) {
          toast('目标经历已失效，请重新选择范围', 'warn');
          return;
        }
        const bare = addition.replace(/[。！？.!?]+$/, '');
        if ((item.bullets || []).some((b) => String(b).includes(addition) || (bare && String(b).includes(bare)))) {
          toast('该内容已在目标经历中，无需重复补充', 'info');
          return;
        }
        item.bullets = [...(item.bullets || []), addition];
        targetPath = kindness === 'customItemBullets' ? `customsec:${target.customSectionId}:item:${target.itemId}:bullets` : `item:${target.itemId}:bullets`;
      } else if (kindness === 'customLines') {
        const sec = (next.customSections || []).find((x) => x && x.id === target.customSectionId);
        if (!sec) {
          toast('目标自定义章节已失效，请重新选择范围', 'warn');
          return;
        }
        const bare = addition.replace(/[。！？.!?]+$/, '');
        if ((sec.lines || []).some((l) => String(l).includes(addition) || (bare && String(l).includes(bare)))) {
          toast('该内容已在目标章节中，无需重复补充', 'info');
          return;
        }
        sec.lines = [...(sec.lines || []), addition];
        targetPath = `customsec:${sec.id}:lines`;
      } else {
        toast('当前范围暂不支持确认写入，请改选个人优势、经历要点或专业技能', 'warn');
        return;
      }
      const claim = {
        id: uid('claim'),
        verification_status: '已确认',
        candidate_wording: addition,
        source_fact: String(aiInstruction || '').slice(0, 300),
        boundary: `用户主动确认补充到${targetLabel}`,
        targetPath,
        confirmedAt: nowIsoLocal(),
      };
      const claims = [...(draftSession.confirmedClaims || []), claim];
      const factViolations = w5 && typeof w5.checkFactViolations === 'function'
        ? w5.checkFactViolations(base, next, { claims })
        : [];
      const formatViolations = w5 && typeof w5.checkFormatViolations === 'function'
        ? w5.checkFormatViolations(base, next)
        : [];
      const blockers = [...factViolations, ...formatViolations];
      if (blockers.length) {
        const first = blockers[0];
        aiNotice = {
          type: 'error',
          text: `${first.message || '补充内容未通过校验，草稿未改动'}${first.quote ? `；命中原句：「${String(first.quote).slice(0, 80)}」` : ''}${first.code ? `（${first.code}）` : ''}`,
          alternatives: [{ action: 'ai-focus-instruction', label: '修改补充文本' }],
        };
        renderAiPanel();
        toast('补充内容未通过校验，草稿未改动', 'error');
        return;
      }
      draftSession.confirmedClaims = claims;
      commitSessionContent(next, { label: '确认补充内容' });
      if (draftSession) draftSession.confirmedClaims = claims;
      syncDraftFromSession(draftSession, { rerenderEditor: true, rerenderPreview: true });
      syncLayoutControls();
      updateOptimizeBaseHint();
      aiAdditionDraft = null;
      aiNotice = null;
      aiLastRun = {
        skillId: 'addition',
        changed: true,
        changeCount: 1,
        summary: `已确认属实并补充到${targetLabel}`,
        diff: [{ anchor: { kind: 'field', targetId: targetPath }, section: target.sectionId || kindness, before: '', after: addition, reason: '用户确认补充内容', kind: 'rewrite', locked: false, risk: 'none' }],
        skippedLocked: [],
        risks: [],
        suggestions: [],
        warnings: [],
        offline: true,
        source: 'local',
      };
      renderChangeAndDiff();
      renderAiPanel();
      toast('已确认属实并写入当前草稿（可撤销；原版本与经历库未变）', 'success');
    }

    function handleAdditionCancel() {
      aiAdditionDraft = null;
      aiNotice = null;
      renderAiPanel();
      toast('已取消补充，草稿未改动', 'info');
    }

    function handleSessionUndo() {
      if (!draftSession || !draftSession.undoStack || !draftSession.undoStack.length) return;
      cancelActiveSkillRun({ silent: true });
      const next = w5 && typeof w5.undo === 'function' ? w5.undo(draftSession) : null;
      if (!next) return;
      changedTargets = new Set();
      syncDraftFromSession(next, { rerenderEditor: true, rerenderPreview: true });
      syncLayoutControls();
      toast('已撤销上一步修改', 'info');
    }

    function handleSessionRedo() {
      if (!draftSession || !draftSession.redoStack || !draftSession.redoStack.length) return;
      cancelActiveSkillRun({ silent: true });
      const next = w5 && typeof w5.redo === 'function' ? w5.redo(draftSession) : null;
      if (!next) return;
      syncDraftFromSession(next, { rerenderEditor: true, rerenderPreview: true });
      syncLayoutControls();
      toast('已重做修改', 'info');
    }

    async function handleSessionDiscard() {
      if (!draftSession || !draftSession.dirty) return;
      const ok = await confirm({
        title: '放弃未保存改动',
        message: '将把当前草稿恢复为进入编辑时的原始内容，并清空本轮撤销记录与锁定；已保存版本不受影响。',
        confirmText: '放弃改动',
        danger: true,
      });
      if (!ok) return;
      cancelActiveSkillRun({ silent: true });
      const next = w5 && typeof w5.discard === 'function' ? w5.discard(draftSession) : null;
      if (!next) return;
      aiLastRun = null;
      aiNotice = null;
      aiPendingMismatch = null;
      aiAdditionDraft = null;
      diffOpen = false;
      changedTargets = new Set();
      if (w5Storage && typeof w5Storage.clearDraftSession === 'function') {
        if (draftAutosave) draftAutosave.cancel();
        w5Storage.clearDraftSession(draftSession.resumeId);
      }
      syncDraftFromSession(next, { rerenderEditor: true, rerenderPreview: true, scheduleSave: false });
      syncLayoutControls();
      toast('已放弃未保存改动，草稿已恢复基线', 'info');
    }

    function handleRecoveryRestore() {
      if (!pendingRecovery || !pendingRecovery.session) return;
      const restored = clone(pendingRecovery.session);
      restored.sessionEpoch = sessionEpoch;
      pendingRecovery = null;
      renderRecoveryBanner();
      syncDraftFromSession(restored, { rerenderEditor: true, rerenderPreview: true });
      syncLayoutControls();
      toast('已恢复上次未保存草稿', 'success');
    }

    function handleRecoveryInspect() {
      if (!pendingRecovery || !pendingRecovery.session) return;
      const oldSession = pendingRecovery.session;
      const current = currentPreviewContent();
      const diff = w5 && typeof w5.diffContent === 'function'
        ? w5.diffContent(current, oldSession.content, { locks: oldSession.locks || [] })
        : { changes: [] };
      const count = diff.changes ? diff.changes.length : 0;
      toast(count ? `旧草稿与当前最新版本存在 ${count} 处差异（已自动保护不覆盖，可点击放弃旧草稿）` : '旧草稿内容与当前版本一致，可直接放弃', 'info');
    }

    function handleRecoveryDiscard() {
      if (w5Storage && typeof w5Storage.discardStoredDraft === 'function') {
        w5Storage.discardStoredDraft(selectedId || null);
      }
      pendingRecovery = null;
      renderRecoveryBanner();
      toast('已清除旧草稿', 'info');
    }

    async function restoreHistorySnapshot(snapIndex) {
      const resume = getSelectedResume();
      const snap = resume && Array.isArray(resume.history) ? resume.history[snapIndex] : null;
      if (!snap || !snap.content) {
        toast('未找到该历史快照', 'error');
        return;
      }
      const ok = await confirm({
        title: '恢复历史快照到草稿',
        message: `将「${snap.label || '保存前快照'}」载入当前可编辑草稿，不会直接覆盖服务端版本；载入后可对比差异再决定是否保存。`,
        confirmText: '载入到草稿',
      });
      if (!ok) return;
      commitSessionContent(snap.content, { label: `恢复历史快照（${snap.label || '快照'}）` });
      historyPanelOpen = false;
      refreshRightEditor();
      syncLayoutControls();
      updatePreview();
      toast('历史快照已载入草稿（未保存，可通过撤销退回）', 'success');
    }

    /** 打开 G1 独占作品链接编辑器（独立空弹层容器 + 会话/修订防串 + 历史记录 + 自动保存） */
    async function openLinkEditorModal(itemId) {
      destroyLinkEditor();
      const openGuard = {
        sessionEpoch,
        sessionId: draftSession ? draftSession.sessionId : '',
        resumeId: selectedId || null,
        baseRevision: draftSession ? draftSession.baseRevision : null,
      };
      const snapshotContent = clone(currentPreviewContent());
      const overlay = document.createElement('div');
      overlay.className = 'overlay link-editor-overlay';
      overlay.setAttribute('data-testid', 'link-editor-overlay');
      overlay.innerHTML = `<div class="modal link-editor-dialog" role="dialog" aria-modal="true" aria-label="作品链接管理">
        <div class="link-editor-host" data-testid="link-editor-host"></div>
      </div>`;
      container.appendChild(overlay);
      activeLinkEditorOverlay = overlay;
      const host = overlay.querySelector('.link-editor-host');

      overlay.addEventListener('mousedown', (ev) => {
        if (ev.target === overlay) destroyLinkEditor();
      });

      const onClose = () => {
        destroyLinkEditor();
      };

      const onChange = (nextLinks) => {
        // 防串写核对：会话/修订/切岗/切版本后必须丢弃旧回调
        const stale = !draftSession
          || openGuard.sessionEpoch !== sessionEpoch
          || openGuard.sessionId !== draftSession.sessionId
          || openGuard.resumeId !== (selectedId || null)
          || openGuard.baseRevision !== draftSession.baseRevision;
        if (stale) {
          destroyLinkEditor();
          toast('当前简历会话已切换，旧作品链接变更已忽略', 'info');
          return;
        }
        const safeLinks = normalizeClientLinks(Array.isArray(nextLinks) ? nextLinks : []);
        const nextContent = {
          ...clone(currentPreviewContent()),
          links: safeLinks,
        };
        destroyLinkEditor();
        commitSessionContent(nextContent, { label: '更新作品链接' });
        refreshRightEditor();
        updatePreview();
        toast('作品链接已更新到草稿（保存简历后持久化）', 'success');
      };

      const mod = await loadLinkEditorModule();
      // 加载期间若用户已关闭或切换会话，立即中止
      if (activeLinkEditorOverlay !== overlay || openGuard.sessionEpoch !== sessionEpoch) {
        if (overlay.parentNode) overlay.remove();
        return;
      }
      if (!mod || typeof mod.mountLinkEditor !== 'function') {
        host.innerHTML = `<div class="link-editor-missing" data-testid="link-editor-missing">
          <div class="modal-head">
            <h3>作品链接编辑器</h3>
            <button type="button" class="close" data-action="close-link-editor-fallback" aria-label="关闭">✕</button>
          </div>
          <p class="modal-sub">作品链接编辑器模块（<code>web/lib/resume-ui-links.js</code>，由 G1 窗口独占交付）尚未合入当前运行环境。</p>
          <div class="modal-foot"><span></span><button type="button" class="btn btn-primary btn-sm" data-action="close-link-editor-fallback">知道了</button></div>
        </div>`;
        host.addEventListener('click', (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest('[data-action="close-link-editor-fallback"]')) destroyLinkEditor();
        });
        return;
      }
      try {
        const cleanup = mod.mountLinkEditor(host, {
          content: snapshotContent,
          itemId: itemId || null,
          onChange,
          onClose,
        });
        activeLinkEditorCleanup = typeof cleanup === 'function' ? cleanup : null;
      } catch (err) {
        destroyLinkEditor();
        toast((err && err.message) || '打开作品链接编辑器失败', 'error');
      }
    }

    /** 保存为岗位版本：当前已是同岗位定制版则带 expectedRevision 更新，否则新建 tailored 版本，绝不改动原简历/经历库/投递快照 */
    async function saveAsJobVersion(btn) {
      if (btn && btn.disabled) return;
      const content = normalizeClientProfile(currentPreviewContent());
      const currentResume = getSelectedResume();
      const jobs = getJobs();
      let targetJobId = editorJobId || '';
      if (!targetJobId && jobs.length === 1) targetJobId = jobs[0].id;
      const job = findJob(targetJobId);

      // 若当前已是同岗位的 tailored 版本，走更新当前版本（带 expectedRevision 冲突校验）
      if (currentResume && currentResume.kind === 'tailored' && targetJobId && currentResume.jobId === targetJobId) {
        await saveResume(btn);
        return;
      }

      if (btn) btn.disabled = true;
      try {
        const defaultName = job
          ? `${[job.company, job.title].filter(Boolean).join('-') || '岗位'} 定制简历`
          : `${editorName || '主简历'} 修订版`;
        const body = {
          name: defaultName,
          kind: job ? 'tailored' : 'optimized',
          jobId: job ? job.id : null,
          content,
          parentResumeId: selectedId || null,
          sourceRevision: selectedId && draftSession ? draftSession.baseRevision : null,
        };
        const res = await api('POST', '/resumes', body);
        await ctx.refresh();
        const created = res && res.resume;
        if (created) {
          if (w5Storage && typeof w5Storage.clearDraftSession === 'function') {
            if (draftAutosave) draftAutosave.cancel();
            w5Storage.clearDraftSession(selectedId || null);
          }
          loadEditor(created);
          renderList();
          renderEditor();
          updatePreview();
          renderRecoveryBanner();
          renderRevisionConflict();
          renderChangeAndDiff();
          toast(job ? `已保存为岗位版本「${created.name}」，原简历与经历库未改动` : `已另存为新版本「${created.name}」，原简历未改动`, 'success');
        }
      } catch (err) {
        toast((err && err.message) || '保存岗位版本失败', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function saveResume(btn) {
      if (!selectedId) { toast('请先选择一份简历版本', 'error'); return; }
      if (btn && btn.disabled) return;
      if (btn) btn.disabled = true;
      try {
        const id = selectedId;
        const before = editorSnapshot();
        const name = String(editorName || '').trim() || '未命名简历';
        const content = normalizeClientProfile(editorDraft);
        const expectedRevision = draftSession && draftSession.baseRevision ? Number(draftSession.baseRevision) : undefined;
        const res = await api('PUT', `/resumes/${encodeURIComponent(id)}`, {
          name,
          content,
          jobId: editorJobId || null,
          ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        });
        await ctx.refresh();
        revisionConflict = null;
        renderRevisionConflict();
        if (w5 && draftSession && typeof w5.saveSession === 'function') {
          const savedSess = w5.saveSession(draftSession, res.resume, { expectedRevision });
          if (savedSess && !savedSess.saveError) {
            draftSession = savedSess;
            draftSession.sessionEpoch = sessionEpoch;
          }
        }
        if (w5Storage && typeof w5Storage.clearDraftSession === 'function') {
          if (draftAutosave) draftAutosave.cancel();
          w5Storage.clearDraftSession(id);
        }
        if (finishVersionSave(res.resume, before)) toast('简历已保存', 'success');
      } catch (err) {
        if (err && (err.status === 409 || err.code === 'STALE_REVISION')) {
          const details = (err && err.details) || (err && err.data && err.data.error && err.data.error.details) || {};
          revisionConflict = {
            code: 'STALE_REVISION',
            message: err.message || '服务端简历版本已更新，当前草稿已保留未丢失。',
            expectedRevision: draftSession ? draftSession.baseRevision : null,
            currentRevision: details.currentRevision || null,
            currentContentHash: details.currentContentHash || null,
          };
          renderRevisionConflict();
          try { q('#revision-conflict-slot')?.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch { /* ignore */ }
          toast('保存冲突：服务端简历已有新版本，当前草稿已保留，可另存为新版本或刷新查看', 'warn');
        } else {
          toast((err && err.message) || '保存简历失败', 'error');
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function deleteResume(btn) {
      const r = getSelectedResume();
      if (!r) { toast('请先选择要删除的简历版本', 'error'); return; }
      const ok = await confirm({
        title: '删除简历版本',
        message: `确定删除「${r.name || '未命名简历'}」吗？删除后不可恢复；已锁定在投递记录里的简历快照不会受影响。`,
        confirmText: '删除',
        danger: true,
      });
      if (!ok) return;
      if (btn && btn.disabled) return;
      if (btn) btn.disabled = true;
      try {
        await api('DELETE', `/resumes/${encodeURIComponent(r.id)}`);
        await ctx.refresh();
        if (selectedId !== r.id) { renderList(); return; }
        loadEditor(null);
        resetOptimizeState();
        renderList();
        renderEditor();
        updatePreview();
        toast('简历版本已删除', 'success');
      } catch (err) {
        toast(err.message || '删除简历失败', 'error');
        if (btn) btn.disabled = false;
      }
    }

    async function importParse(btn) {
      const ta = q('#resume-import-text');
      const text = (ta && ta.value ? ta.value : '').trim();
      if (!text) {
        toast('请先粘贴简历纯文本', 'error');
        if (ta) ta.focus();
        return;
      }
      if (uploadBusy || pasteBusy) return;
      pasteBusy = true;
      syncImportBusy();
      importStatus('正在解析简历文本…', true);
      try {
        const res = await api('POST', '/resumes/structure', { text });
        if (!await confirmDiscardEditor()) { importStatus('已取消导入'); return; }
        const warnings = res && Array.isArray(res.warnings) ? res.warnings : [];
        const applied = applyImportedProfile(res && res.profile ? res.profile : res, { warnings });
        const profile = applied.profile;
        const fitText = applied.fit ? ' · 已自动适配排版' : '';
        const warnText = warnings.length ? ` · ${warnings.length} 条核对提示` : '';
        const summary = `已解析：姓名「${profile.basic.name || '未填'}」 · ${profile.skills.length} 项技能 · ${profile.items.length} 段经历${fitText}${warnText}`;
        importStatus(summary);
        toast(warnings.length ? `已解析并填入经历库，有 ${warnings.length} 条核对提示，请查看` : '已解析并填入经历库，请检查内容后点击「保存经历库」', 'success');
        revealProfileForm();
      } catch (err) {
        importStatus('');
        toast(err.message || '简历解析失败', 'error');
      } finally {
        pasteBusy = false;
        syncImportBusy();
      }
    }

    async function handleResumeUpload(file) {
      if (!file) return;
      if (uploadBusy || pasteBusy) return;
      const filename = file.name || 'resume.txt';
      const input = q('[data-testid="resume-upload-file"]');
      const resetInput = () => { if (input) input.value = ''; };
      if (file.size > 10 * 1024 * 1024) {
        const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
        const msg = `文件过大（${sizeMb}MB），请选择 10MB 以内的简历文件`;
        uploadStatus(msg, { error: true });
        toast(msg, 'error');
        resetInput();
        return;
      }
      uploadBusy = true;
      syncImportBusy();
      uploadStatus(`正在读取「${filename}」…`, { loading: true });
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const base64 = String(dataUrl).split(',')[1] || '';
        if (!base64) throw new Error('文件内容为空或无法读取，请重新选择文件');
        uploadStatus(`正在解析「${filename}」…`, { loading: true });
        const imported = await api('POST', '/resumes/import', { filename, base64 });
        let profileRaw;
        let importedWarnings = [];
        if (imported && imported.profile && typeof imported.profile === 'object') {
          // 图片简历：后端已通过图片理解模型直接返回结构化 profile
          profileRaw = imported.profile;
        } else {
          const text = imported && imported.text ? String(imported.text) : '';
          if (!text.trim()) throw new Error('文件内容为空或无法解析');
          const ta = q('#resume-import-text');
          if (ta) ta.value = imported && typeof imported.plainText === 'string' ? imported.plainText : text;
          uploadStatus(`正在解析「${filename}」…`, { loading: true });
          const structBody = { text };
          if (imported && imported.layout && typeof imported.layout === 'object') structBody.layout = imported.layout;
          const res = await api('POST', '/resumes/structure', structBody);
          profileRaw = res && res.profile ? res.profile : res;
          importedWarnings = res && Array.isArray(res.warnings) ? res.warnings : [];
        }
        const photoCandidate = imported && imported.photo
          ? {
            dataUrl: imported.photo,
            confidence: imported.photoConfidence || 'low',
            source: imported.photoSource || '',
            width: imported.photoDetails && imported.photoDetails.width,
            height: imported.photoDetails && imported.photoDetails.height,
          }
          : null;
        if (!await confirmDiscardEditor()) { uploadStatus('已取消导入'); return; }
        const applied = applyImportedProfile(profileRaw, {
          photoCandidate,
          photoAttempted: true,
          warnings: importedWarnings,
        });
        let photoSuffix = '';
        if (applied.photoOutcome === 'applied') photoSuffix = ' · 已自动提取证件照并填入';
        else if (applied.photoOutcome === 'needs-confirm') photoSuffix = ' · 检测到疑似证件照，请确认是否使用';
        else if (applied.photoOutcome === 'kept-existing') photoSuffix = ' · 检测到证件照，但保留当前头像';
        else photoSuffix = ' · 未识别到证件照，可手动上传';
        const fitSuffix = applied.fit ? ' · 已自动适配排版' : '';
        const warnSuffix = importedWarnings.length ? ` · ${importedWarnings.length} 条核对提示` : '';
        uploadStatus(`已解析『${filename}』，请核对内容后点击『保存经历库』${photoSuffix}${fitSuffix}${warnSuffix}`, { success: true });
        toast(importedWarnings.length ? `已解析『${filename}』，有 ${importedWarnings.length} 条核对提示，请查看后保存` : `已解析『${filename}』并填入经历库，请核对后保存`, 'success');
        revealProfileForm();
      } catch (err) {
        const msg = (err && err.message) || '文件解析失败，请检查文件后重试';
        uploadStatus(msg, { error: true });
        toast(msg, 'error');
      } finally {
        uploadBusy = false;
        syncImportBusy();
        resetInput();
      }
    }

    async function runOptimize(mode, opts = {}) {
      if (optimizeBusy) return;
      const targetMode = mode === 'aggressive' ? 'aggressive' : 'conservative';
      if (optimizeLoading) {
        // 新请求显式中止旧请求，旧响应由 token 丢弃
        abortOptimizeRequest();
        optimizeRunToken += 1;
      }
      const base = currentOptimizeBase();
      const hasContent = base.basic.name || base.basic.summary || base.skills.length || base.items.length;
      if (!hasContent) {
        toast('经历库内容为空，请先填写经历或导入简历后再优化', 'error');
        return;
      }
      const local = opts.local === true;
      const target = currentOptimizeTarget();
      optimizeActiveMode = targetMode;
      optimizeLoading = true;
      optimizeLoadingLocal = local;
      optimizeError = null;
      optimizeConfirmReplace = false;
      const token = ++optimizeRunToken;
      optimizeController = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const startedAt = Date.now();
      const baseSignature = optimizeTargetSignature(base);
      optimizeApplyNotice = '';
      renderOptimizeResult();
      startOptimizeTimer();
      try {
        const payload = {
          profile: base,
          mode: targetMode,
          ...(local ? { local: true } : target.jobId ? { jobId: target.jobId } : {}),
        };
        const res = await api('POST', '/resumes/optimize', payload, optimizeController ? { signal: optimizeController.signal } : undefined);
        if (token !== optimizeRunToken) return;
        const elapsedMs = Date.now() - startedAt;
        const rawContent = res && res.content && typeof res.content === 'object' ? res.content : base;
        const normalized = normalizeClientProfile(rawContent);
        const rawPhoto = rawContent.basic ? normalizePhoto(rawContent.basic.photo) : '';
        if (!rawPhoto) normalized.basic.photo = base.basic.photo;
        if (!rawContent.layout || typeof rawContent.layout !== 'object' || Array.isArray(rawContent.layout)) normalized.layout = base.layout;
        if (!Array.isArray(rawContent.customFields)) normalized.customFields = base.customFields;
        if (!Array.isArray(rawContent.customSections)) normalized.customSections = base.customSections;
        if (!Array.isArray(rawContent.sectionOrder)) normalized.sectionOrder = base.sectionOrder;
        if (!rawContent.sectionTitles || typeof rawContent.sectionTitles !== 'object' || Array.isArray(rawContent.sectionTitles)) normalized.sectionTitles = base.sectionTitles;
        if (!Array.isArray(rawContent.items)) normalized.items = base.items;
        if (!Array.isArray(rawContent.skills)) normalized.skills = base.skills;
        const source = res && res.source === 'live' ? 'live' : (res && res.source === 'local' ? 'local' : 'mock');
        const sanitized = sanitizeOptimizeContent(normalized);
        const suggestions = Array.from(new Set([...(sanitized.suggestions || []), ...collectSuggestionTexts({ rawContent: normalized, changes: [] })]));
        optimizeResults[targetMode] = {
          mode: targetMode,
          name: (res && res.name) || '',
          content: sanitized.content,
          rawContent: normalized,
          changes: Array.isArray(res && res.changes) ? res.changes : [],
          suggestions,
          source,
          local: Boolean(local || source === 'local' || source === 'mock'),
          elapsedMs,
          targetKey: target.key,
          saveJobId: target.jobId || '',
          targetLabel: target.label,
          baseSignature,
          baseRevision: draftSession && Number(draftSession.baseRevision) >= 1 ? Number(draftSession.baseRevision) : null,
          applied: false,
        };
        optimizeError = null;
        optimizeLoading = false;
        optimizeLoadingLocal = false;
        stopOptimizeTimer();
        optimizeController = null;
        renderOptimizeResult();
        toast(local ? '已用本地规则生成优化结果（未联网）' : `${targetMode === 'aggressive' ? '策略优化' : '保守优化'}已生成，请查看修改前后对比`, 'success');
      } catch (err) {
        if (token !== optimizeRunToken) return;
        if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) return;
        const elapsedMs = Date.now() - startedAt;
        optimizeLoading = false;
        optimizeLoadingLocal = false;
        stopOptimizeTimer();
        optimizeController = null;
        optimizeError = classifyOptimizeError(err, targetMode, elapsedMs, local);
        renderOptimizeResult();
      } finally {
        if (token === optimizeRunToken) {
          optimizeLoading = false;
          optimizeLoadingLocal = false;
          stopOptimizeTimer();
          optimizeController = null;
        }
      }
    }

    function cancelOptimizeRun() {
      if (!optimizeLoading) return;
      optimizeRunToken += 1;
      abortOptimizeRequest();
      stopOptimizeTimer();
      optimizeLoading = false;
      optimizeLoadingLocal = false;
      optimizeError = null;
      renderOptimizeResult();
      toast('已取消优化，简历内容未修改', 'info');
    }

    function activeOptimizeResult() {
      return optimizeResults[optimizeActiveMode] || null;
    }

    async function saveOptimizedAsNew() {
      const result = activeOptimizeResult();
      if (!result || optimizeBusy) return;
      if (isOptimizeResultStale(result)) { toast('该优化结果基于旧内容，请重新生成后再保存', 'error'); return; }
      optimizeBusy = true;
      renderOptimizeResult();
      try {
        const name = result.name || (result.mode === 'aggressive' ? '策略优化版简历' : '保守优化版简历');
        const res = await api('POST', '/resumes', {
          name,
          kind: 'optimized',
          jobId: result.saveJobId || null,
          content: result.content,
          changes: result.changes,
          note: result.mode === 'aggressive' ? 'AI 策略优化生成' : 'AI 保守优化生成',
        });
        await ctx.refresh();
        const created = res && res.resume;
        if (editorIsDirty() || isOptimizeResultStale(result)) {
          if (activeOptimizeResult() === result) resetOptimizeState();
          if (created) expandedGroup = groupKey(created);
          renderList();
          toast('已另存优化版本，当前编辑内容已保留', 'success');
          return;
        }
        if (created) loadEditor(created);
        resetOptimizeState();
        renderList();
        renderEditor();
        updatePreview();
        toast('已保存为新的优化版本，原简历未改动', 'success');
      } catch (err) {
        toast(err.message || '保存优化版本失败', 'error');
      } finally {
        optimizeBusy = false;
        renderOptimizeResult();
      }
    }

    function applyOptimizedToDraft() {
      const result = activeOptimizeResult();
      if (!result || optimizeBusy) return;
      optimizeApplyNotice = '';
      if (isOptimizeResultStale(result)) {
        toast('该优化结果基于旧内容，请重新生成后再应用', 'error');
        renderOptimizeResult();
        return;
      }
      const next = normalizeClientProfile(result.content);
      const current = currentPreviewContent();
      next.links = clone(current.links || []);
      next.layout = clone(current.layout);
      const engineReady = Boolean(w5 && draftSession && typeof w5.buildPatch === 'function' && typeof w5.applySessionPatch === 'function');
      if (engineReady) {
        const patch = w5.buildPatch(draftSession.content, next, {
          skillId: 'S01',
          scope: { kind: 'resume' },
          baseRevision: draftSession.baseRevision,
          locks: draftSession.locks || [],
          summary: result.mode === 'aggressive' ? '策略优化写入草稿' : '保守优化写入草稿',
        });
        const applied = w5.applySessionPatch(draftSession, patch, {
          filterLocked: true,
          skillId: 'S01',
          scope: { kind: 'resume' },
          label: result.mode === 'aggressive' ? '策略优化' : '保守优化',
        });
        if (applied && (applied.discarded || applied.stale)) {
          const msg = (applied.error && applied.error.message) || '优化结果已过期或已失效，已丢弃，草稿未改动';
          optimizeApplyNotice = msg;
          toast(msg, 'info');
          renderOptimizeResult();
          return;
        }
        if (!applied || !applied.ok) {
          const first = applied && Array.isArray(applied.violations) && applied.violations[0];
          const err = applied && applied.error;
          const detail = (first && (first.message || first.code))
            || (err && (err.message || err.code))
            || '优化结果未通过事实/格式/范围校验，草稿未改动';
          const code = (first && first.code) || (err && err.code) || '';
          optimizeApplyNotice = `优化结果未通过校验，已整包拒绝且草稿未改动：${detail}${code && !String(detail).includes(code) ? `（${code}）` : ''}`;
          toast(optimizeApplyNotice, 'error');
          renderOptimizeResult();
          return;
        }
        if (!applied.changed) {
          const skipped = applied.skippedLocked || [];
          optimizeApplyNotice = skipped.length
            ? '优化涉及内容均处于锁定/手改保护状态，草稿未改动'
            : '优化结果与当前草稿一致，未产生改动';
          toast(optimizeApplyNotice, 'info');
          renderOptimizeResult();
          return;
        }
        aiLastRun = {
          skillId: 'S01',
          changed: true,
          changeCount: (applied.diff && applied.diff.changes && applied.diff.changes.length) || (applied.appliedOps && applied.appliedOps.length) || 1,
          summary: patch.summary || '整份优化已进入可编辑草稿',
          diff: (applied.diff && applied.diff.changes) || [],
          skippedLocked: applied.skippedLocked || [],
          risks: [],
          suggestions: result.suggestions || [],
          warnings: [],
          offline: Boolean(result.local),
          source: result.source || 'local',
        };
        diffOpen = false;
        syncDraftFromSession(applied.session, { rerenderEditor: true, rerenderPreview: true });
        syncLayoutControls();
        updateOptimizeBaseHint();
        renderOptimizeResult();
        toast(applied.skippedLocked && applied.skippedLocked.length
          ? `已写入当前草稿（自动跳过 ${applied.skippedLocked.length} 处锁定/手改保护），可继续局部调整`
          : '已直接写入当前可编辑草稿，可继续局部微调或撤销', 'success');
        return;
      }
      // 仅 W5 引擎未加载时保留降级直写，并持续明示未经校验
      if (editorDraft) {
        editorDraft = next;
        editorName = editorName || (getSelectedResume() && getSelectedResume().name) || '';
        commitSessionContent(next, { label: '应用优化结果（W5 未加载降级）' });
        renderEditor();
        updateEditorDirtyStatus();
      } else {
        draft = next;
        draftDirty = true;
        commitSessionContent(next, { label: '应用优化结果（W5 未加载降级）' });
        renderProfileFields();
        renderProfileItems();
        renderDraftInlineEditor();
      }
      syncLayoutControls();
      updatePreview();
      updateOptimizeBaseHint();
      optimizeApplyNotice = '草稿引擎（W5）未加载：已降级为未经校验地写入内存草稿，请手动核对内容后再保存。';
      renderOptimizeResult();
      toast(optimizeApplyNotice, 'warn');
    }

    async function applyOptimizedToCurrent() {
      const result = activeOptimizeResult();
      if (!result || optimizeBusy) return;
      if (isOptimizeResultStale(result)) { toast('该优化结果基于旧内容，请重新生成后再替换', 'error'); return; }
      const r = getSelectedResume();
      if (!r) { toast('请先选择一份简历版本', 'error'); return; }
      const toPositiveInt = (value) => {
        const n = Number(value);
        return Number.isInteger(n) && n >= 1 ? n : null;
      };
      const expectedRevision = toPositiveInt(result.baseRevision)
        || toPositiveInt(draftSession && draftSession.baseRevision)
        || toPositiveInt(r.revision);
      optimizeBusy = true;
      optimizeConfirmReplace = false;
      renderOptimizeResult();
      try {
        const before = editorSnapshot();
        const res = await api('PUT', `/resumes/${encodeURIComponent(r.id)}`, {
          name: editorName || r.name,
          jobId: editorJobId || null,
          content: result.content,
          ...(expectedRevision !== null ? { expectedRevision } : {}),
        });
        await ctx.refresh();
        revisionConflict = null;
        renderRevisionConflict();
        if (activeOptimizeResult() === result) resetOptimizeState();
        if (finishVersionSave(res.resume, before)) toast('已将优化结果替换到当前简历，原经历库未改动', 'success');
      } catch (err) {
        if (err && (err.status === 409 || err.code === 'STALE_REVISION')) {
          const details = (err && err.details) || (err && err.data && err.data.error && err.data.error.details) || {};
          revisionConflict = {
            code: 'STALE_REVISION',
            message: err.message || '服务端简历版本已更新，优化结果已保留未覆盖。你可以另存为新版本、刷新查看最新版本，或继续改草稿。',
            expectedRevision: expectedRevision !== null ? expectedRevision : null,
            currentRevision: details.currentRevision || null,
            currentContentHash: details.currentContentHash || null,
          };
          renderRevisionConflict();
          try { q('#revision-conflict-slot')?.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch { /* ignore */ }
          toast('替换冲突：服务端简历已有新版本，优化结果已保留，可另存为新版本或刷新查看', 'warn');
        } else {
          toast((err && err.message) || '替换当前简历失败', 'error');
        }
      } finally {
        optimizeBusy = false;
        renderOptimizeResult();
      }
    }

    function addProfileItem(type) {
      if (editorDraft) return;
      const safeType = ['education', 'experience', 'project'].includes(type) ? type : 'experience';
      draft.items.push({ id: uid('item'), type: safeType, title: '', org: '', role: '', start: '', end: '', bullets: [], tags: [] });
      const idx = draft.items.length - 1;
      profileTab = 'items';
      saveUiPrefs();
      markDraftDirty();
      renderDraftInlineEditor();
      updatePreview();
      const pane = q('#draft-inline-editor');
      const input = pane ? pane.querySelector(`[data-bind="item.title"][data-index="${idx}"]`) : null;
      if (input) { try { input.focus({ preventScroll: false }); } catch { /* ignore */ } }
    }

    /* ------------------------- 初始渲染 ------------------------- */
    container.innerHTML = `
      <div class="view-page resume-view" data-testid="resume-view">
        <div class="page-header resume-top">
          <div>
            <h2 class="page-title">简历中心</h2>
            <p class="page-sub">导入、编辑并导出 A4 简历；内容只保存在本机</p>
            <p class="resume-target-line"><span data-testid="resume-current-target"></span><span class="resume-top-status" data-testid="resume-top-status" role="status" aria-live="polite">草稿 · 已保存</span></p>
          </div>
          <div class="page-actions">
            <button type="button" class="btn btn-ghost" data-action="export-pdf" data-testid="resume-top-export">${icons.printer} 导出 PDF</button>
            <button type="button" class="btn btn-primary" id="resume-top-save" data-action="save-profile" data-testid="profile-save">${icons.save} 保存经历库</button>
          </div>
        </div>

        <section class="card upload-card import-card" id="resume-upload-card" data-testid="resume-upload-card">
          <div class="resume-dropzone import-row" id="resume-upload-dropzone" data-testid="resume-upload-dropzone" data-action="upload-resume" tabindex="0" aria-label="拖拽简历文件到此处，或点击上传已有简历">
            <div class="import-title">
              <div class="doc-ic" aria-hidden="true">${icons.upload}</div>
              <div>
                <h3 class="section-title">导入已有简历</h3>
                <p class="muted">本机解析 PDF / Word / TXT / Markdown，不上传原文</p>
              </div>
            </div>
            <div class="import-actions">
              <button type="button" class="btn btn-primary" data-action="upload-resume" data-testid="resume-upload-btn">${icons.upload} 上传已有简历</button>
              <button type="button" class="btn btn-ghost" data-action="toggle-paste-import" data-testid="toggle-paste-import" aria-expanded="false">改用粘贴文本导入 ▾</button>
            </div>
          </div>
          <input type="file" class="resume-upload-input" accept=".pdf,.docx,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp,.gif" data-testid="resume-upload-file" aria-label="选择已有简历文件" hidden>
          <div class="import-panel paste-panel" id="paste-panel" hidden>
            <label class="field">
              <span class="label">简历纯文本</span>
              <textarea class="textarea" id="resume-import-text" data-testid="resume-import-text" rows="5" placeholder="把简历纯文本粘贴到这里，例如：&#10;姓名、联系方式、个人优势、工作经历、项目经历、教育经历、专业技能…"></textarea>
            </label>
            <div class="row import-actions">
              <button type="button" class="btn btn-primary" data-action="import-parse" data-testid="resume-import-parse">${icons.sparkles} 解析并填入经历库</button>
              <span class="import-status" id="import-status" role="status" aria-live="polite"></span>
            </div>
            <div class="resume-import-warnings no-print" role="status" aria-live="polite" hidden></div>
          </div>
          <div class="resume-upload-status" data-testid="resume-upload-status" id="resume-upload-status" role="status" aria-live="polite"></div>
          <div class="resume-import-warnings no-print" data-testid="resume-import-warnings" role="status" aria-live="polite" hidden></div>
          <div class="import-photo-candidate" data-testid="import-photo-candidate" id="import-photo-candidate" hidden></div>
          <div id="import-order-choice" hidden></div>
          <div class="import-foot">
            <span class="hint">解析结果只填入草稿，确认后点「保存经历库」保存。</span>
            <button type="button" class="link-btn" data-action="toggle-import-help" data-testid="toggle-import-help" aria-expanded="false">格式与隐私说明</button>
          </div>
          <div class="help-panel" id="import-help" hidden>支持 PDF / Word(.docx) / TXT / Markdown（单文件 ≤10MB）；配置视觉模型后支持 JPG / PNG / WebP 截图。普通简历只在本机解析，不上传原文；只有你主动使用 AI 优化/定制或图片简历识别时才会调用已配置的模型。解析结果只填入草稿，核对后点击「保存经历库」才写入本机数据。</div>
        </section>

        <section class="card preview-card">
          <div class="card-head preview-head">
            <div class="preview-head-title">
              <h3 class="section-title">简历预览</h3>
              <span class="badge" data-testid="resume-page-status" id="resume-page-status" role="status" aria-live="polite">正在检查排版…</span>
              <button type="button" class="link-btn no-print" data-action="quick-s06-compress" data-testid="page-compress-trigger" hidden>一键排版压缩 (S06)</button>
              <span class="badge" id="order-badge" data-testid="order-badge">默认顺序</span>
              <span class="layout-summary" id="layout-summary"></span>
              <div class="muted preview-owner"><span id="preview-hint"></span>
                <button type="button" class="link-btn no-print" data-action="back-master" data-testid="resume-back-master" hidden>返回主简历</button>
              </div>
            </div>
            <div class="head-tools no-print">
              <button type="button" class="btn btn-ghost btn-sm" data-action="open-order-modal" data-testid="open-order-modal">模块顺序 ⇅</button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-layout-panel" data-testid="toggle-layout-panel" aria-expanded="false" aria-controls="layout-panel">版式微调 ▾</button>
              <button type="button" class="btn btn-ghost btn-sm is-active" data-action="toggle-split-editor" data-testid="toggle-split-editor" aria-expanded="true" aria-controls="resume-inline-editor-pane">收起对照编辑</button>
              <button type="button" class="btn btn-primary btn-sm" data-action="export-pdf" data-testid="resume-export-pdf">${icons.printer} 导出 PDF / 打印</button>
            </div>
          </div>
          <div class="resume-layout-settings layout-panel no-print" id="layout-panel" data-testid="layout-settings" hidden>
            <div class="layout-setting">
              <label class="layout-label" for="layout-font-size">字号 <strong data-testid="layout-font-size-value" id="layout-font-size-value">9.5</strong> pt</label>
              <input class="layout-range" id="layout-font-size" type="range" min="9" max="13" step="0.5" value="9.5" data-layout-key="fontSize" data-testid="layout-font-size" aria-label="简历字号（pt）">
            </div>
            <div class="layout-setting">
              <label class="layout-label" for="layout-line-height">行距 <strong data-testid="layout-line-height-value" id="layout-line-height-value">1.35</strong></label>
              <input class="layout-range" id="layout-line-height" type="range" min="1" max="1.8" step="0.01" value="1.35" data-layout-key="lineHeight" data-testid="layout-line-height" aria-label="简历行距">
            </div>
            <div class="layout-setting">
              <label class="layout-label" for="layout-margin">页边距 <strong data-testid="layout-margin-value" id="layout-margin-value">10</strong> mm</label>
              <input class="layout-range" id="layout-margin" type="range" min="8" max="25" step="1" value="10" data-layout-key="marginMm" data-testid="layout-margin" aria-label="简历页边距（mm）">
            </div>
            <div class="layout-setting">
              <label class="layout-label" for="layout-spacing">间距 <strong data-testid="layout-spacing-value" id="layout-spacing-value">1</strong></label>
              <input class="layout-range" id="layout-spacing" type="range" min="0.7" max="1.3" step="0.05" value="1" data-layout-key="spacing" data-testid="layout-spacing" aria-label="简历段落与条目间距">
            </div>
            <button type="button" class="btn btn-ghost btn-sm layout-reset" data-action="layout-reset" data-testid="layout-reset">${icons.refresh} 恢复默认</button>
          </div>
          <div id="draft-recovery-slot" class="no-print" hidden></div>
          <div id="revision-conflict-slot" class="no-print" hidden></div>
          <div class="resume-format-toolbar no-print" data-testid="resume-format-toolbar" role="toolbar" aria-label="正文格式工具栏">
            <span class="format-toolbar-title">正文格式</span>
            <button type="button" class="format-btn format-btn-bold" data-action="format-bold" data-testid="format-bold" aria-label="加粗所选文字" aria-pressed="false" title="加粗所选文字（B）"><span class="format-glyph">B</span><span class="format-label">加粗</span></button>
            <button type="button" class="format-btn format-btn-underline" data-action="format-underline" data-testid="format-underline" aria-label="下划线所选文字" aria-pressed="false" title="下划线所选文字（U）"><span class="format-glyph format-glyph-u">U</span><span class="format-label">下划线</span></button>
            <button type="button" class="format-btn format-btn-role format-btn-subtitle" data-action="format-subtitle" data-cmd="lead" data-testid="format-subtitle" aria-label="设为小标题" aria-pressed="false" title="设为小标题：主题蓝加粗，自动与后文留出间隔"><span class="format-glyph">◆</span><span class="format-label">设为小标题</span></button>
            <button type="button" class="format-btn format-btn-role format-btn-focus" data-action="format-focus" data-cmd="focus" data-testid="format-focus" aria-label="设为重点" aria-pressed="false" title="设为重点：深色加粗+下划线"><span class="format-glyph">▸</span><span class="format-label">设为重点</span></button>
            <button type="button" class="format-btn format-btn-clear" data-action="format-clear" data-testid="format-clear" aria-label="清除所选文字格式" title="清除所选文字的手动加粗、下划线、小标题与重点角色"><span class="format-label">清除格式</span></button>
            <span class="format-divider" aria-hidden="true"></span>
            <button type="button" class="format-btn ai-entry-btn" data-action="ai-panel-toggle" data-testid="ai-panel-toggle" aria-expanded="false" aria-controls="ai-panel-slot" title="按需展开紧凑 AI 局部/整份编辑">${UI_ICONS.spark}<span class="format-label">AI 优化</span></button>
            <span class="format-status" data-testid="format-status" id="format-status" role="status" aria-live="polite">选中正文后可设置加粗 / 下划线 / 小标题 / 重点</span>
          </div>
          <div id="ai-panel-slot" class="no-print" hidden></div>
          <div id="draft-change-slot" class="no-print" hidden></div>
          <div id="draft-diff-slot" class="no-print" hidden></div>
          <div class="resume-split-view" data-testid="resume-split-view">
            <div class="resume-preview-pane" data-testid="resume-preview-pane">
              <div class="resume-preview-wrap" data-testid="resume-preview" id="resume-preview"><div class="resume-preview-stage">${previewPaperHtml(currentPreviewContent(), draft)}</div></div>
            </div>
            <div class="resume-inline-editor-pane" data-testid="resume-inline-editor-pane" id="resume-inline-editor-pane">
              <div id="draft-inline-editor" hidden></div>
              <section class="editor-card" id="editor-card" hidden></section>
            </div>
          </div>
        </section>

        <section class="card optimize-card ai-card">
          <div class="card-head">
            <div>
              <h3 class="section-title">AI 简历优化</h3>
              <p class="muted">只基于已有事实改写与重排，不编造经历；支持在线模型或本地规则优化（不联网）。</p>
            </div>
            <div class="row no-print ai-modes">
              <button type="button" class="btn btn-ghost" data-action="optimize" data-mode="conservative" data-testid="btn-optimize-conservative" aria-pressed="false">${icons.sparkles} 保守优化</button>
              <button type="button" class="btn btn-primary" data-action="optimize" data-mode="aggressive" data-testid="btn-optimize-aggressive" aria-pressed="false">${icons.sparkles} 策略优化</button>
            </div>
          </div>
          <p class="muted optimize-base-hint" id="optimize-base-hint">作用对象：个人经历库草稿（未保存前不改原经历库）</p>
          <div id="optimize-result" class="optimize-result"></div>
        </section>

        <section class="card versions-card">
          <div class="versions-row">
            <div>
              <h3 class="section-title">简历版本</h3>
              <span class="hint-inline">主简历置顶，点击岗位可展开各版本</span>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-action="resume-new" data-testid="resume-new">${icons.plus} 新建主简历</button>
          </div>
          <div class="resume-list" data-testid="resume-list" id="resume-list">${resumeListHtml()}</div>
        </section>

        <div class="overlay" id="order-overlay" data-testid="order-overlay" hidden>
          <div class="modal" role="dialog" aria-modal="true" aria-label="模块顺序" data-testid="module-order-modal">
            <div class="modal-head">
              <h3>模块顺序</h3>
              <button type="button" class="close" data-action="order-close" data-testid="order-close" aria-label="关闭">✕</button>
            </div>
            <p class="modal-sub">调整预览与导出 PDF 的模块顺序。不同简历版本可以有各自的顺序；右侧编辑表单保留字段顺序。导入文件时默认按原稿顺序，可在导入成功提示里选择「按原稿顺序 / 套用我的顺序 / 保存当前顺序为我的默认顺序」。</p>
            <div class="preset-row">
              <button type="button" class="chip-btn" data-action="order-preset" data-preset="default" data-testid="order-preset-default">默认顺序</button>
              <button type="button" class="chip-btn" data-action="order-preset" data-preset="edu" data-testid="order-preset-edu">教育优先</button>
              <button type="button" class="chip-btn" data-action="order-preset" data-preset="proj" data-testid="order-preset-proj">项目优先</button>
              <button type="button" class="chip-btn ghost" data-action="order-reset" data-testid="order-reset">重置默认</button>
            </div>
            <ul class="order-list" id="order-list"></ul>
            <div class="modal-foot">
              <span class="hint">空模块会保留位置并标注，预览/PDF 不显示；应用后会标记未保存并随保存经历库/简历写入。</span>
              <div>
                <button type="button" class="btn btn-ghost btn-sm" data-action="order-cancel" data-testid="order-cancel">取消</button>
                <button type="button" class="btn btn-primary btn-sm" data-action="order-apply" data-testid="order-apply">应用</button>
              </div>
            </div>
          </div>
        </div>
        <div id="resume-ctx-bar" class="ctx-bar no-print" data-testid="resume-ctx-bar" hidden></div>
      </div>`;

    applyPastePanelState();
    applyImportHelpState();
    applyLayoutPanelState();
    applyProfileTabState();
    applySplitState();
    renderEditor();
    updateTopDirtyStatus();
    updateOrderBadge();
    renderOptimizeResult();
    updateOptimizeBaseHint();
    syncLayoutControls();
    updatePreview();
    renderRecoveryBanner();
    renderRevisionConflict();
    renderChangeAndDiff();
    renderAiPanel();

    /* ------------------------- 事件绑定 ------------------------- */
    const onClick = async (e) => {
      if (e.target && e.target.closest && e.target.closest('input[type="file"]')) return;
      const target = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
      if (!target || !container.contains(target)) return;
      const action = target.dataset.action;
      const idx = target.dataset.index !== undefined ? Number(target.dataset.index) : -1;
      switch (action) {
        case 'save-profile': saveProfile(target); break;
        case 'toggle-paste-import':
          e.preventDefault();
          pastePanelOpen = !pastePanelOpen;
          saveUiPrefs();
          applyPastePanelState();
          if (pastePanelOpen) {
            const ta = q('#resume-import-text');
            if (ta) { try { ta.focus(); } catch { /* ignore */ } }
          }
          break;
        case 'toggle-import-help':
          e.preventDefault();
          importHelpOpen = !importHelpOpen;
          saveUiPrefs();
          applyImportHelpState();
          break;
        case 'toggle-layout-panel':
          e.preventDefault();
          layoutPanelOpen = !layoutPanelOpen;
          saveUiPrefs();
          applyLayoutPanelState();
          break;
        case 'profile-tab': {
          e.preventDefault();
          const tab = target.dataset.tab;
          if (!['items', 'basic', 'skills', 'custom'].includes(tab)) break;
          if (!splitOpen) { splitOpen = true; applySplitState(); }
          profileTab = tab;
          saveUiPrefs();
          refreshRightEditor();
          break;
        }
        case 'toggle-custom-section': {
          e.preventDefault();
          const scope = target.dataset.scope === 'editor' ? 'editor' : (target.dataset.scope === 'draft' ? 'draft' : 'profile');
          const content = customSectionContentForScope(scope);
          const sec = content && Array.isArray(content.customSections) ? content.customSections[idx] : null;
          if (!sec) break;
          const key = `${scope}:${sec.id}`;
          if (expandedCustomSections.has(key)) expandedCustomSections.delete(key);
          else expandedCustomSections.add(key);
          rerenderCustomScope(scope);
          break;
        }
        case 'toggle-split-editor':
          e.preventDefault();
          setSplitOpen(!splitOpen);
          break;
        case 'open-order-modal':
          e.preventDefault();
          openOrderModal();
          break;
        case 'order-close':
        case 'order-cancel':
          e.preventDefault();
          closeOrderModal();
          break;
        case 'order-move': {
          e.preventDefault();
          const dir = target.dataset.dir === 'up' ? -1 : 1;
          const j = idx + dir;
          if (idx < 0 || j < 0 || j >= orderDraft.length) break;
          [orderDraft[idx], orderDraft[j]] = [orderDraft[j], orderDraft[idx]];
          renderOrderModal();
          break;
        }
        case 'order-preset':
          e.preventDefault();
          applyOrderPreset(target.dataset.preset || 'default');
          break;
        case 'order-reset':
          e.preventDefault();
          applyOrderPreset('default');
          break;
        case 'order-apply':
          e.preventDefault();
          applyOrderDraft();
          break;
        case 'import-order-choice': {
          e.preventDefault();
          const choice = target.dataset.choice;
          if (!pendingImportOrder) break;
          if (choice === 'save-default') {
            writeJsonStorage(DEFAULT_ORDER_PREF_KEY, normalizeSectionOrder(draft.sectionOrder, draft.customSections || []));
            toast('已保存当前顺序为我的默认顺序（后续导入可选择套用）', 'success');
            renderImportOrderChoice();
            break;
          }
          if (choice === 'original') {
            draft.sectionOrder = remapOrderForContent(pendingImportOrder.originalOrder, draft);
            markDraftDirty();
            renderImportOrderChoice('original');
          } else if (choice === 'mine') {
            const base = readSavedDefaultOrder() || pendingImportOrder.previousOrder;
            draft.sectionOrder = remapOrderForContent(base, draft);
            markDraftDirty();
            renderImportOrderChoice('mine');
          }
          renderProfileFields();
          if (!editorDraft) renderDraftInlineEditor();
          updatePreview();
          break;
        }
        case 'upload-resume':
          e.preventDefault();
          triggerUploadPicker();
          break;
        case 'add-item':
          e.preventDefault();
          addProfileItem(target.dataset.type || 'experience');
          break;
        case 'remove-item':
          if (idx >= 0 && draft.items[idx]) {
            draft.items.splice(idx, 1);
            markDraftDirty();
            profileTab = 'items';
            saveUiPrefs();
            renderDraftInlineEditor();
            updatePreview();
          }
          break;
        case 'import-parse': importParse(target); break;
        case 'profile-photo-upload':
          e.preventDefault();
          {
            const input = q('[data-testid="profile-photo-file"]');
            if (input) input.click();
          }
          break;
        case 'profile-photo-remove':
          e.preventDefault();
          removePhoto('profile');
          break;
        case 'photo-candidate-accept':
          e.preventDefault();
          acceptPhotoCandidate();
          break;
        case 'photo-candidate-dismiss':
          e.preventDefault();
          dismissPhotoCandidate();
          break;
        case 'add-custom-field': {
          e.preventDefault();
          const scope = target.dataset.scope === 'editor' ? 'editor' : (target.dataset.scope === 'draft' ? 'draft' : 'profile');
          if (scope === 'draft') {
            if (!Array.isArray(draft.customFields)) draft.customFields = [];
            draft.customFields.push({ label: '', value: '' });
            renderDraftInlineEditor();
            updatePreview();
            const inputs = container.querySelectorAll('[data-testid="draft-custom-fields"] [data-bind="custom.label"]');
            const lastInput = inputs[inputs.length - 1];
            if (lastInput) lastInput.focus();
            break;
          }
          if (scope === 'editor') {
            if (!editorDraft) break;
            if (!Array.isArray(editorDraft.customFields)) editorDraft.customFields = [];
            editorDraft.customFields.push({ label: '', value: '' });
            renderEditor();
            updatePreview();
            const inputs = container.querySelectorAll('[data-testid="resume-custom-fields"] [data-bind="edit.custom.label"]');
            const lastInput = inputs[inputs.length - 1];
            if (lastInput) lastInput.focus();
          } else {
            if (!Array.isArray(draft.customFields)) draft.customFields = [];
            draft.customFields.push({ label: '', value: '' });
            renderProfileFields();
            if (!editorDraft) renderDraftInlineEditor();
            if (!editorDraft) updatePreview();
            const inputs = container.querySelectorAll('[data-testid="profile-custom-fields"] [data-bind="custom.label"]');
            const lastInput = inputs[inputs.length - 1];
            if (lastInput) lastInput.focus();
          }
          break;
        }
        case 'remove-custom-field': {
          e.preventDefault();
          const scope = target.dataset.scope === 'editor' ? 'editor' : (target.dataset.scope === 'draft' ? 'draft' : 'profile');
          if (scope === 'draft') {
            if (!Array.isArray(draft.customFields) || !draft.customFields[idx]) break;
            draft.customFields.splice(idx, 1);
            renderDraftInlineEditor();
            updatePreview();
            break;
          }
          if (scope === 'editor') {
            if (!editorDraft || !Array.isArray(editorDraft.customFields) || !editorDraft.customFields[idx]) break;
            editorDraft.customFields.splice(idx, 1);
            renderEditor();
            updatePreview();
          } else {
            if (!Array.isArray(draft.customFields) || !draft.customFields[idx]) break;
            draft.customFields.splice(idx, 1);
            renderProfileFields();
            if (!editorDraft) renderDraftInlineEditor();
            if (!editorDraft) updatePreview();
          }
          break;
        }
        case 'resume-photo-upload':
          e.preventDefault();
          {
            const input = q('[data-testid="resume-photo-file"]');
            if (input) input.click();
          }
          break;
        case 'resume-photo-remove':
          e.preventDefault();
          removePhoto('editor');
          break;
        case 'resume-emphasis-toggle':
          e.preventDefault();
          toggleEmphasis(target);
          break;
        case 'add-skill-line': {
          e.preventDefault();
          const scope = target.dataset.scope === 'editor' ? 'editor' : (target.dataset.scope === 'draft' ? 'draft' : 'profile');
          const content = scope === 'editor' ? editorDraft : draft;
          if (!content) break;
          if (!Array.isArray(content.skillLines)) content.skillLines = [];
          content.skillLines.push({ label: '', content: '' });
          const lastIdx = content.skillLines.length - 1;
          rerenderCustomScope(scope, `[data-bind="${scope === 'editor' ? 'edit.skillline' : 'skillline'}.label"][data-index="${lastIdx}"]`);
          break;
        }
        case 'remove-skill-line': {
          e.preventDefault();
          const scope = target.dataset.scope === 'editor' ? 'editor' : (target.dataset.scope === 'draft' ? 'draft' : 'profile');
          const content = scope === 'editor' ? editorDraft : draft;
          if (!content || !Array.isArray(content.skillLines) || !content.skillLines[idx]) break;
          content.skillLines.splice(idx, 1);
          content.skills = splitList(content.skillLines.map((line) => line.content || '').join('、'));
          rerenderCustomScope(scope);
          break;
        }
        case 'add-custom-section': {
          e.preventDefault();
          const scope = target.dataset.scope === 'editor' ? 'editor' : (target.dataset.scope === 'draft' ? 'draft' : 'profile');
          addCustomSection(scope);
          break;
        }
        case 'remove-custom-section': {
          e.preventDefault();
          const scope = target.dataset.scope === 'editor' ? 'editor' : (target.dataset.scope === 'draft' ? 'draft' : 'profile');
          removeCustomSection(scope, idx);
          break;
        }
        case 'add-custom-section-item': {
          e.preventDefault();
          const scope = target.dataset.scope === 'editor' ? 'editor' : (target.dataset.scope === 'draft' ? 'draft' : 'profile');
          addCustomSectionItem(scope, idx);
          break;
        }
        case 'remove-custom-section-item': {
          e.preventDefault();
          const scope = target.dataset.scope === 'editor' ? 'editor' : (target.dataset.scope === 'draft' ? 'draft' : 'profile');
          removeCustomSectionItem(scope, idx, Number(target.dataset.itemIndex));
          break;
        }
        case 'format-bold':
        case 'format-underline':
        case 'format-subtitle':
        case 'format-focus':
        case 'format-clear':
          e.preventDefault();
          applyFormatAction(action);
          break;
        case 'add-rich-line':
          e.preventDefault();
          appendRichLine(target.dataset.richGroup || 'summary', target.dataset.richScope === 'draft' ? 'draft' : 'editor');
          break;
        case 'layout-reset':
          e.preventDefault();
          resetLayout();
          break;
        case 'resume-new': createMasterResume(target); break;
        case 'toggle-resume-group': {
          expandedGroup = expandedGroup === target.dataset.group ? '' : target.dataset.group;
          renderList();
          const chips = container.querySelectorAll('[data-action="toggle-resume-group"]');
          Array.from(chips).find((chip) => chip.dataset.group === target.dataset.group)?.focus({ preventScroll: true });
          break;
        }
        case 'back-master': {
          const master = getResumes().filter((r) => r.kind === 'master').sort(newestFirst)[0];
          if (master) selectResume(master.id);
          break;
        }
        case 'select-resume': selectResume(target.dataset.id); break;
        case 'close-editor': closeEditor(); break;
        case 'resume-save': saveResume(target); break;
        case 'resume-delete': deleteResume(target); break;
        case 'editor-add-item':
          if (editorDraft) {
            const safeType = ['education', 'experience', 'project'].includes(target.dataset.type) ? target.dataset.type : 'experience';
            editorDraft.items.push({ id: uid('item'), type: safeType, title: '', org: '', role: '', start: '', end: '', bullets: [], tags: [] });
            const newIdx = editorDraft.items.length - 1;
            profileTab = 'items';
            saveUiPrefs();
            renderEditor();
            updatePreview();
            const input = q(`#editor-card [data-bind="edit.item.title"][data-index="${newIdx}"]`);
            if (input) { try { input.focus({ preventScroll: false }); } catch { /* ignore */ } }
          }
          break;
        case 'editor-remove-item':
          if (editorDraft && idx >= 0 && editorDraft.items[idx]) {
            editorDraft.items.splice(idx, 1);
            profileTab = 'items';
            saveUiPrefs();
            renderEditor();
            updatePreview();
          }
          break;
        case 'export-version':
        case 'export-pdf':
          e.preventDefault();
          if (action === 'export-version' && !await selectResume(target.dataset.id)) break;
          try {
            // 提前通知外壳把当前预览克隆到打印区域，保证 window.print() 只输出 A4 简历
            try { window.dispatchEvent(new Event('jobflow:prepare-print')); } catch { /* ignore */ }
            window.print();
          } catch { toast('当前浏览器不支持直接打印，请使用浏览器菜单打印', 'error'); }
          break;
        case 'optimize':
          runOptimize(target.dataset.mode === 'aggressive' ? 'aggressive' : 'conservative');
          break;
        case 'optimize-cancel':
          cancelOptimizeRun();
          break;
        case 'optimize-retry':
          runOptimize((optimizeError && optimizeError.mode) || optimizeActiveMode);
          break;
        case 'optimize-local-fallback':
          runOptimize((optimizeError && optimizeError.mode) || optimizeActiveMode, { local: true });
          break;
        case 'optimize-go-settings':
          if (typeof ctx.navigate === 'function') ctx.navigate('#/settings');
          else toast('请打开左侧「设置」检查模型 Key 与接口配置', 'info');
          break;
        case 'optimize-switch-mode': {
          if (optimizeLoading) break;
          const m = target.dataset.mode === 'aggressive' ? 'aggressive' : 'conservative';
          optimizeConfirmReplace = false;
          if (optimizeResults[m]) {
            optimizeActiveMode = m;
            optimizeError = null;
            renderOptimizeResult();
          } else {
            runOptimize(m);
          }
          break;
        }
        case 'optimize-regenerate':
          runOptimize(optimizeActiveMode);
          break;
        case 'optimize-discard': {
          const m = optimizeActiveMode;
          optimizeResults[m] = null;
          optimizeError = null;
          optimizeConfirmReplace = false;
          optimizeApplyNotice = '';
          const other = m === 'conservative' ? 'aggressive' : 'conservative';
          if (optimizeResults[other]) optimizeActiveMode = other;
          renderOptimizeResult();
          toast('已放弃本次优化结果', 'info');
          break;
        }
        case 'optimize-save-new': saveOptimizedAsNew(); break;
        case 'optimize-apply-draft': applyOptimizedToDraft(); break;
        case 'optimize-replace-open':
          if (!getSelectedResume()) { toast('请先选择一份简历版本', 'error'); break; }
          optimizeConfirmReplace = true;
          renderOptimizeResult();
          break;
        case 'optimize-replace-cancel':
          optimizeConfirmReplace = false;
          renderOptimizeResult();
          break;
        case 'optimize-replace-confirm': applyOptimizedToCurrent(); break;
        case 'optimize-apply': applyOptimizedToCurrent(); break;
        case 'ai-panel-toggle':
          e.preventDefault();
          if (aiPanelOpen) closeAiPanel();
          else openAiPanel();
          break;
        case 'ai-panel-close':
          e.preventDefault();
          closeAiPanel();
          break;
        case 'ai-set-scope':
          e.preventDefault();
          setAiScope(target.dataset.scopeKind || 'resume');
          break;
        case 'ai-toggle-offline':
          e.preventDefault();
          aiPreferOffline = !aiPreferOffline;
          renderAiPanel();
          toast(aiPreferOffline ? '已切换为本地规则（离线，不联网）' : '已恢复优先使用在线模型通道', 'info');
          break;
        case 'ai-toggle-scope-lock':
          e.preventDefault();
          await toggleLockForAnchor(getActiveScopeAnchor());
          break;
        case 'ai-run-skill':
          e.preventDefault();
          await runSkillAction(target.dataset.skillId, aiInstruction);
          break;
        case 'ai-run-instruction': {
          e.preventDefault();
          const inp = q('#ai-instruction-input');
          const txt = inp ? inp.value : aiInstruction;
          await runSkillAction(aiPrimarySkillId || 'S01', txt);
          break;
        }
        case 'ai-mismatch-switch': {
          e.preventDefault();
          const pending = aiPendingMismatch;
          if (!pending) break;
          aiPendingMismatch = null;
          aiNotice = null;
          if (pending.mismatch.targetKind === 'item') {
            setAiScope('item', { itemId: pending.mismatch.targetItemId, customSectionId: pending.mismatch.targetCustomSectionId || null });
          } else {
            setAiScope('section', { sectionId: pending.mismatch.targetSectionId });
          }
          await runSkillAction(pending.skillId, pending.instruction, { skipMismatch: true });
          break;
        }
        case 'ai-mismatch-continue': {
          e.preventDefault();
          const pending = aiPendingMismatch;
          if (!pending) break;
          aiPendingMismatch = null;
          aiNotice = null;
          await runSkillAction(pending.skillId, pending.instruction, { skipMismatch: true });
          break;
        }
        case 'ai-addition-confirm':
          e.preventDefault();
          await handleAdditionConfirm();
          break;
        case 'ai-addition-cancel':
          e.preventDefault();
          handleAdditionCancel();
          break;
        case 'ai-open-suggestions':
          e.preventDefault();
          diffOpen = true;
          diffTab = 'last';
          renderChangeAndDiff();
          renderAiPanel();
          try { q('#draft-diff-slot')?.scrollIntoView({ block: 'nearest', behavior: 'instant' }); } catch { /* ignore */ }
          break;
        case 'ai-focus-instruction': {
          e.preventDefault();
          const inp = q('#ai-instruction-input');
          if (inp) { try { inp.focus(); if (typeof inp.select === 'function') inp.select(); } catch { /* ignore */ } }
          break;
        }
        case 'ai-retry-offline':
          e.preventDefault();
          aiPreferOffline = true;
          await runSkillAction(aiRunningSkillId || aiPrimarySkillId || 'S01', aiInstruction);
          break;
        case 'ai-cancel-run':
          e.preventDefault();
          cancelActiveSkillRun();
          break;
        case 'quick-s06-compress':
          e.preventDefault();
          aiScopeKind = 'resume';
          openAiPanel();
          await runSkillAction('S06', '按可读下限收紧排版并保持作品链接紧凑');
          break;
        case 'ctx-open-ai':
          e.preventDefault();
          openAiPanel();
          break;
        case 'ctx-toggle-lock':
          e.preventDefault();
          await toggleLockForAnchor(getActiveScopeAnchor());
          if (ctxBarState.visible) hideContextBar();
          break;
        case 'ctx-close':
          e.preventDefault();
          hideContextBar();
          break;
        case 'toggle-line-lock':
          e.preventDefault();
          await toggleLineLock(target.dataset.editTarget);
          break;
        case 'toggle-item-lock':
          e.preventDefault();
          await toggleItemLock(target.dataset.itemId);
          break;
        case 'toggle-section-lock':
          e.preventDefault();
          await toggleSectionLock(target.dataset.sectionId);
          break;
        case 'unlock-by-id': {
          e.preventDefault();
          const lockId = target.dataset.lockId;
          const found = draftSession && (draftSession.locks || []).find((l) => l && l.id === lockId);
          if (found) await unlockLocksWithConfirm([found], '解除锁定');
          break;
        }
        case 'draft-toggle-diff':
          e.preventDefault();
          diffOpen = !diffOpen;
          if (diffOpen && !aiLastRun && diffTab === 'last') diffTab = 'cumulative';
          renderChangeAndDiff();
          break;
        case 'diff-switch-tab':
          e.preventDefault();
          diffTab = target.dataset.diffTab || 'cumulative';
          renderChangeAndDiff();
          break;
        case 'draft-undo':
          e.preventDefault();
          handleSessionUndo();
          break;
        case 'draft-redo':
          e.preventDefault();
          handleSessionRedo();
          break;
        case 'draft-discard':
          e.preventDefault();
          await handleSessionDiscard();
          break;
        case 'save-job-version':
          e.preventDefault();
          await saveAsJobVersion(target);
          break;
        case 'recovery-restore':
          e.preventDefault();
          handleRecoveryRestore();
          break;
        case 'recovery-inspect':
          e.preventDefault();
          handleRecoveryInspect();
          break;
        case 'recovery-discard':
          e.preventDefault();
          handleRecoveryDiscard();
          break;
        case 'conflict-save-new':
          e.preventDefault();
          revisionConflict = null;
          renderRevisionConflict();
          await saveAsJobVersion(target);
          break;
        case 'conflict-refresh': {
          e.preventDefault();
          await ctx.refresh();
          const latest = getSelectedResume();
          revisionConflict = null;
          renderRevisionConflict();
          if (latest) {
            openVersion(latest);
            toast('已刷新为服务端最新版本', 'info');
          }
          break;
        }
        case 'conflict-dismiss':
          e.preventDefault();
          revisionConflict = null;
          renderRevisionConflict();
          break;
        case 'toggle-history-panel':
          e.preventDefault();
          historyPanelOpen = !historyPanelOpen;
          renderHistorySlot();
          break;
        case 'restore-history-snapshot':
          e.preventDefault();
          await restoreHistorySnapshot(Number(target.dataset.snapshotIndex));
          break;
        case 'open-link-editor':
          e.preventDefault();
          await openLinkEditorModal(target.dataset.itemId || null);
          break;
        default: break;
      }
    };

    const onInput = (e) => {
      const t = e.target;
      if (!t || !t.dataset) return;
      if (t.id === 'ai-addition-text') {
        if (aiAdditionDraft) aiAdditionDraft = { ...aiAdditionDraft, text: t.value };
        return;
      }
      if (t.id === 'ai-instruction-input') {
        aiInstruction = t.value;
        if (aiNotice) { aiNotice = null; }
        return;
      }
      if (t.dataset.layoutKey) {
        applyLayoutChange(t.dataset.layoutKey, t.value);
        commitSessionContent(currentPreviewContent(), { label: '调整版式' });
        return;
      }
      if (t.dataset.richLine) {
        handleRichLineInput(t);
        return;
      }
      const bind = t.dataset.bind;
      if (!bind) return;
      if (!editorDraft && (bind.startsWith('basic.') || bind.startsWith('custom.') || bind.startsWith('item.') || bind.startsWith('customsec.') || bind.startsWith('skillline.') || bind === 'skills')) {
        markDraftDirty();
      }
      if (bind === 'edit.name') {
        editorName = t.value;
        updatePreviewHint();
        updateEditorDirtyStatus();
        return;
      }
      if (/^(?:edit\.)?customsec\./.test(bind)) {
        const scope = bind.startsWith('edit.') ? 'editor' : (t.dataset.scope === 'draft' || t.closest('#draft-inline-editor') ? 'draft' : 'profile');
        handleCustomSectionInput(t, bind, scope);
        return;
      }
      if (/^(?:edit\.)?skillline\.(label|content)$/.test(bind)) {
        const scope = bind.startsWith('edit.') ? 'editor' : (t.dataset.scope === 'draft' || t.closest('#draft-inline-editor') ? 'draft' : 'profile');
        const content = scope === 'editor' ? editorDraft : draft;
        const lineIdx = Number(t.dataset.index);
        const field = bind.endsWith('.label') ? 'label' : 'content';
        if (content && Array.isArray(content.skillLines) && content.skillLines[lineIdx]) {
          content.skillLines[lineIdx][field] = t.value;
          content.skills = splitList(content.skillLines.map((line) => line.content || '').join('、'));
          // 同步另一侧的技能文本与同行输入框
          const scopeHost = container;
          const inputs = Array.from(scopeHost.querySelectorAll(`[data-bind="${bind}"][data-index="${lineIdx}"]`));
          const counterpartBind = bind.startsWith('edit.') ? bind : bind;
          for (const input of inputs) {
            if (input !== t && input.dataset.bind === counterpartBind && input.value !== t.value) input.value = t.value;
          }
          const flat = bind.startsWith('edit.') ? q('[data-bind="edit.skills"]') : null;
          if (flat) flat.value = content.skills.join('，');
          if (!bind.startsWith('edit.')) {
            const flatInputs = Array.from(scopeHost.querySelectorAll('[data-bind="skills"]'));
            for (const input of flatInputs) if (input.value !== content.skills.join('，')) input.value = content.skills.join('，');
          }
          updatePreview();
          updateEditorDirtyStatus();
          if (t.dataset.editTarget) ensurePreviewTargetVisible(t.dataset.editTarget);
        }
        return;
      }
      if (bind === 'custom.label' || bind === 'custom.value') {
        const idx = Number(t.dataset.index);
        if (!Array.isArray(draft.customFields)) draft.customFields = [];
        const field = draft.customFields[idx];
        if (field) {
          field[bind === 'custom.label' ? 'label' : 'value'] = t.value;
          if (!editorDraft) updatePreview();
          if (t.closest('#draft-inline-editor')) mirrorToProfileForm(t, t.value);
          else syncDraftQuickFromSource(t);
          if (t.dataset.editTarget) ensurePreviewTargetVisible(t.dataset.editTarget);
        }
        return;
      }
      if (bind.startsWith('basic.')) {
        draft.basic[bind.slice(6)] = t.value;
        if (!editorDraft) updatePreview();
        if (t.closest('#draft-inline-editor')) mirrorToProfileForm(t, t.value);
        else syncDraftQuickFromSource(t);
        if (t.dataset.editTarget) ensurePreviewTargetVisible(t.dataset.editTarget);
        return;
      }
      if (bind === 'skills') {
        draft.skills = splitList(t.value);
        draft.skillLines = [];
        if (!editorDraft) updatePreview();
        if (t.closest('#draft-inline-editor')) mirrorToProfileForm(t, t.value);
        else syncDraftQuickFromSource(t);
        if (t.dataset.editTarget) ensurePreviewTargetVisible(t.dataset.editTarget);
        return;
      }
      if (bind.startsWith('item.')) {
        const field = bind.slice(5);
        const idx = Number(t.dataset.index);
        const item = draft.items[idx];
        if (!item) return;
        if (field === 'bullets') item.bullets = splitLines(t.value);
        else if (field === 'tags') item.tags = splitList(t.value);
        else if (field === 'type') return;
        else item[field] = t.value;
        if (!editorDraft) updatePreview();
        if (t.closest('#draft-inline-editor')) mirrorToProfileForm(t, t.value);
        else syncDraftQuickFromSource(t);
        if (t.dataset.editTarget) ensurePreviewTargetVisible(t.dataset.editTarget);
        return;
      }
      if (bind.startsWith('edit.')) {
        if (!editorDraft) return;
        if (bind === 'edit.custom.label' || bind === 'edit.custom.value') {
          const idx = Number(t.dataset.index);
          const field = Array.isArray(editorDraft.customFields) ? editorDraft.customFields[idx] : null;
          if (field) {
            field[bind === 'edit.custom.label' ? 'label' : 'value'] = t.value;
            updatePreview();
            if (t.dataset.editTarget) ensurePreviewTargetVisible(t.dataset.editTarget);
          }
          return;
        }
        if (bind.startsWith('edit.basic.')) {
          const field = bind.slice('edit.basic.'.length);
          if (field === 'photo') return;
          editorDraft.basic[field] = t.value;
          updatePreview();
          if (field === 'summary') {
            refreshRichLinesGroup('summary', editorDraft);
            updateFormatToolbar();
          } else if (t.dataset.editTarget) {
            ensurePreviewTargetVisible(t.dataset.editTarget);
          }
          return;
        }
        if (bind === 'edit.skills') {
          editorDraft.skills = splitList(t.value);
          editorDraft.skillLines = [];
          updatePreview();
          ensurePreviewTargetVisible('skills');
          return;
        }
        if (bind.startsWith('edit.item.')) {
          const field = bind.slice('edit.item.'.length);
          const idx = Number(t.dataset.index);
          const item = editorDraft.items[idx];
          if (!item) return;
          if (field === 'bullets') {
            item.bullets = splitLines(t.value);
            updatePreview();
            refreshRichLinesGroup(`item:${idx}:bullets`, editorDraft);
            updateFormatToolbar();
            return;
          }
          if (field === 'tags') item.tags = splitList(t.value);
          else if (field === 'type') return;
          else item[field] = t.value;
          updatePreview();
          if (t.dataset.editTarget) ensurePreviewTargetVisible(t.dataset.editTarget);
        }
      }
    };

    const onChange = (e) => {
      const t = e.target;
      if (!t) return;
      if (t.matches && t.matches('[data-testid="profile-photo-file"]')) {
        const file = t.files && t.files[0];
        if (file) handlePhotoFile(file, 'profile');
        return;
      }
      if (t.matches && t.matches('[data-testid="resume-photo-file"]')) {
        const file = t.files && t.files[0];
        if (file) handlePhotoFile(file, 'editor');
        return;
      }
      if (t.matches && t.matches('[data-testid="resume-upload-file"]')) {
        const file = t.files && t.files[0];
        if (file) handleResumeUpload(file);
        return;
      }
      if (t.dataset && t.dataset.action === 'ai-pick-section') {
        const v = String(t.value || '').trim();
        if (v) {
          aiSelection = null;
          aiProtectedSelection = null;
          setAiScope('section', { sectionId: v });
        }
        return;
      }
      if (t.dataset && t.dataset.action === 'ai-pick-item') {
        const v = String(t.value || '').trim();
        if (v) {
          let itemId = v;
          let customSectionId = null;
          if (v.startsWith('custom:')) {
            const parts = v.split(':');
            if (parts.length >= 3) { customSectionId = parts[1]; itemId = parts.slice(2).join(':'); }
          }
          if (itemId) {
            aiSelection = null;
            aiProtectedSelection = null;
            setAiScope('item', { itemId, customSectionId });
          }
        }
        return;
      }
      const bind = t.dataset ? t.dataset.bind : '';
      if (t.dataset.testid === 'resume-job-select' && editorDraft) {
        editorJobId = t.value;
        // 切岗立即推进 epoch 并中止在途 AI 请求，防旧岗位响应串写
        sessionEpoch += 1;
        if (draftSession) {
          draftSession.jobId = editorJobId || null;
          draftSession.sessionEpoch = sessionEpoch;
        }
        cancelActiveSkillRun({ silent: true });
        destroyLinkEditor();
        optimizeConfirmReplace = false;
        updatePreview();
        if (aiPanelOpen) refreshRecommendations();
        return;
      }
      if (t.dataset.testid === 'optimize-job-select') {
        const result = activeOptimizeResult();
        if (result) result.saveJobId = t.value;
        return;
      }
      if (bind === 'item.type') {
        const idx = Number(t.dataset.index);
        if (draft.items[idx]) {
          draft.items[idx].type = t.value;
          markDraftDirty();
          profileTab = 'items';
          saveUiPrefs();
          renderDraftInlineEditor();
          updatePreview();
        }
        return;
      }
      if (bind === 'edit.item.type') {
        const idx = Number(t.dataset.index);
        if (editorDraft && editorDraft.items[idx]) {
          editorDraft.items[idx].type = t.value;
          renderEditor();
          updatePreview();
        }
      }
    };

    const onSubmit = (e) => {
      if (e.target && e.target.id === 'profile-form') {
        e.preventDefault();
        saveProfile(q('[data-testid="profile-save"]'));
      }
    };

    // 文件输入框被 label 包裹，点击 label 时不要触发其他动作；change 事件统一由 delegation 处理
    container.addEventListener('click', onClick, { signal });
    container.addEventListener('input', onInput, { signal });
    container.addEventListener('change', onChange, { signal });
    container.addEventListener('submit', onSubmit, { signal });
    container.addEventListener('mousedown', (e) => {
      if (e.target && e.target.closest && (e.target.closest('[data-testid="resume-emphasis-toggle"]') || e.target.closest('[data-testid="resume-format-toolbar"] button'))) e.preventDefault();
    }, { signal });

    const onKeydown = (e) => {
      const t = e.target;
      if (t && t.id === 'ai-instruction-input' && e.key === 'Enter') {
        e.preventDefault();
        runSkillAction(aiPrimarySkillId || 'S01', t.value);
        return;
      }
      const richLine = t && t.closest ? t.closest('.rich-line[data-edit-target]') : null;
      if (richLine) {
        handleRichLineKeydown(e, richLine);
        return;
      }
      if (!t || t.getAttribute('data-testid') !== 'resume-upload-dropzone') return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        triggerUploadPicker();
      }
    };
    container.addEventListener('keydown', onKeydown, { signal });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (activeLinkEditorOverlay) { destroyLinkEditor(); return; }
        if (orderModalOpen) { closeOrderModal(); return; }
        if (ctxBarState.visible) { hideContextBar(); return; }
      }
      const meta = e.metaKey || e.ctrlKey;
      if (meta && String(e.key || '').toLowerCase() === 'z') {
        const activeEl = document.activeElement;
        if (activeEl && activeEl.closest && activeEl.closest('input, textarea, [contenteditable="true"]')) return;
        e.preventDefault();
        if (e.shiftKey) handleSessionRedo();
        else handleSessionUndo();
      }
    }, { signal });
    container.addEventListener('paste', (e) => {
      const t = e.target;
      const richLine = t && t.closest ? t.closest('.rich-line[data-edit-target]') : null;
      if (!richLine) return;
      e.preventDefault();
      const text = ((e.clipboardData && e.clipboardData.getData('text/plain')) || '').replace(/\r?\n/g, ' ');
      if (text) {
        try { document.execCommand('insertText', false, text); } catch { /* ignore */ }
      }
    }, { signal });
    container.addEventListener('click', (e) => {
      if (!e.target || !e.target.closest) return;
      if (e.target.closest('[data-action], a.resume-link')) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && String(sel).trim()) return;

      // 标题点击识别板块 / 单段经历范围（双侧均支持）
      const pickItem = e.target.closest('[data-pick-item]');
      if (pickItem && pickItem.dataset.pickItem) {
        const itemId = pickItem.dataset.pickItem;
        const customSecId = pickItem.dataset.pickCustomSection || null;
        aiSelection = null;
        aiProtectedSelection = null;
        setAiScope('item', { itemId, customSectionId: customSecId });
        if (!aiPanelOpen) showContextBar(formatScopeDescription(getActiveScopeAnchor(), currentPreviewContent()), pickItem.getBoundingClientRect());
        if (pickItem.closest('#resume-preview')) {
          const hit = e.target.closest('[data-edit-target]');
          if (hit) focusEditorTarget(hit.dataset.editTarget);
        }
        return;
      }
      const pickSection = e.target.closest('[data-pick-section]');
      if (pickSection && pickSection.dataset.pickSection) {
        aiSelection = null;
        aiProtectedSelection = null;
        setAiScope('section', { sectionId: pickSection.dataset.pickSection });
        if (!aiPanelOpen) showContextBar(formatScopeDescription(getActiveScopeAnchor(), currentPreviewContent()), pickSection.getBoundingClientRect());
        return;
      }

      const hit = e.target.closest('#resume-preview [data-edit-target]');
      if (!hit) return;
      e.preventDefault();
      focusEditorTarget(hit.dataset.editTarget);
    }, { signal });
    container.addEventListener('focusin', (e) => {
      const t = e.target;
      if (!t || !t.closest || !t.closest('.resume-inline-editor-pane')) return;
      const richLine = t.closest('.rich-line[data-edit-target]');
      const targetId = richLine ? richLine.dataset.editTarget : (t.dataset ? t.dataset.editTarget : '');
      if (!targetId) return;
      ensurePreviewTargetVisible(targetId);
      updateFormatToolbar();
    }, { signal });

    // 双侧划选识别：自动定位到词/多句，区分重复文本（itemId + targetId + start/end + occurrence）
    const captureDualSelection = (e) => {
      if (e && e.target && e.target.closest && e.target.closest('button, a, input, textarea, select, .ctx-bar, .ai-panel, .resume-format-toolbar, .change-bar, .diff-panel, .overlay')) return;
      const sel = typeof window !== 'undefined' ? window.getSelection() : null;
      if (!sel || sel.isCollapsed || !String(sel).trim()) return;
      const captured = captureSelectionAnchor(sel, {
        previewRoot: q('#resume-preview'),
        editorRoot: q('.resume-inline-editor-pane'),
        content: currentPreviewContent(),
        draftEngine: w5,
      });
      if (!captured) return;
      if (captured.protected) {
        aiProtectedSelection = captured;
        aiSelection = null;
        if (aiPanelOpen) refreshRecommendations();
        else showContextBar(`受保护内容（${captured.kind === 'links' ? '作品链接' : '身份/结构'}）`, captured.rect);
        return;
      }
      aiProtectedSelection = null;
      aiSelection = captured;
      if (captured.itemId) aiItemId = captured.itemId;
      if (captured.sectionId) aiSectionId = captured.sectionId;
      aiScopeKind = 'range';
      if (captured.error) {
        aiNotice = { type: 'risk', text: captured.error.message || '所选文本存在歧义，请扩大选区上下文后重试', alternatives: [] };
      } else {
        aiNotice = null;
      }
      if (aiPanelOpen) {
        refreshRecommendations();
        renderAiPanel();
      } else {
        showContextBar(formatScopeDescription(captured.anchor, currentPreviewContent()), captured.rect);
      }
      applyScopeHighlights();
    };

    const onSelectionMaybe = () => { updateFormatToolbar(); };
    document.addEventListener('selectionchange', onSelectionMaybe, { signal });
    container.addEventListener('mouseup', (e) => {
      onSelectionMaybe();
      captureDualSelection(e);
    }, { signal });
    container.addEventListener('keyup', (e) => {
      onSelectionMaybe();
      if (e.shiftKey || e.key === 'Shift') captureDualSelection(e);
    }, { signal });
    document.addEventListener('mousedown', (e) => {
      if (!ctxBarState.visible) return;
      if (e.target && e.target.closest && e.target.closest('#resume-ctx-bar, #resume-preview, .resume-inline-editor-pane, #ai-panel-slot, .resume-format-toolbar')) return;
      hideContextBar();
    }, { signal });

    // 上传区拖拽交互 + 阻止浏览器直接打开拖入的文件
    const dropzone = q('[data-testid="resume-upload-dropzone"]');
    if (dropzone) {
      const setDragging = (on) => dropzone.classList.toggle('is-dragover', Boolean(on));
      dropzone.addEventListener('dragenter', (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        setDragging(true);
      }, { signal });
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        setDragging(true);
      }, { signal });
      dropzone.addEventListener('dragleave', (e) => {
        e.preventDefault();
        const related = e.relatedTarget;
        if (!related || !dropzone.contains(related)) setDragging(false);
      }, { signal });
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        setDragging(false);
        const files = e.dataTransfer && e.dataTransfer.files;
        const file = files && files[0];
        if (file) handleResumeUpload(file);
      }, { signal });
    }
    window.addEventListener('dragover', (e) => { e.preventDefault(); }, { signal });
    window.addEventListener('drop', (e) => { e.preventDefault(); }, { signal });
    window.addEventListener('resize', () => { hideContextBar(); schedulePreviewLayout(); }, { signal });

    // 将清理句柄挂在本视图根节点上：即使同视图连续切换路由，也不会误伤新挂载的监听器
    const viewRoot = container.querySelector('.resume-view');
    if (viewRoot) {
      viewRoot._jobflowAbort = abort;
      viewRoot._jobflowCleanup = () => {
        cancelActiveSkillRun({ silent: true });
        destroyLinkEditor();
        if (draftAutosave) {
          try { draftAutosave.flush(); draftAutosave.dispose(); } catch { /* ignore */ }
        }
      };
    }
    return undefined;
  },

  unmount() {
    // app.js 会在切换前调用；容器上的监听器通过 AbortController 清理
    if (typeof document === 'undefined') return;
    const rootEl = document.querySelector('.resume-view');
    if (rootEl && typeof rootEl._jobflowCleanup === 'function') {
      try { rootEl._jobflowCleanup(); } catch { /* ignore */ }
      rootEl._jobflowCleanup = null;
    }
    const controller = rootEl && rootEl._jobflowAbort;
    if (controller) {
      try { controller.abort(); } catch { /* ignore */ }
      rootEl._jobflowAbort = null;
    }
  },
};

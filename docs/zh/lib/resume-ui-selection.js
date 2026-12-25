// JobFlow W1 — 双侧选区识别、规范锚点构造与重复文本精确定位
// 严格遵循 W0 契约 §4.1–§4.3：使用稳定 itemId（禁止下标身份），纯文本偏移 + quote/prefix/suffix/occurrence 区分重复文本。
import { plainFromFormatting, previewDisplayRangeToRaw } from './resume-format.js';

const CONTEXT_PADDING = 24;

function splitRawLines(value) {
  return String(value === undefined || value === null ? '' : value).split(/\r?\n/);
}

function getSummaryLines(content) {
  const b = content && content.basic && typeof content.basic === 'object' ? content.basic : {};
  return splitRawLines(b.summary || '');
}

function getItemLines(item) {
  const out = [];
  for (const bullet of (item && Array.isArray(item.bullets) ? item.bullets : [])) {
    out.push(...splitRawLines(bullet));
  }
  return out.length ? out : [''];
}

/** 计算 quote 在 plain 文本中位于 start 处的出现序号（0 起） */
export function computeOccurrence(plain, start, quote) {
  const text = String(plain || '');
  const needle = String(quote || '');
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (pos < start) {
    const found = text.indexOf(needle, pos);
    if (found === -1 || found >= start) break;
    count += 1;
    pos = found + 1;
  }
  return count;
}

/** 将旧 DOM 的 data-edit-target 映射为 W5/W0 规范 targetId（优先使用 W5 legacyTargetToCanonical） */
export function toCanonicalTargetId(content, legacyTarget, draftEngine = null) {
  const raw = String(legacyTarget || '').trim();
  if (!raw) return null;
  if (draftEngine && typeof draftEngine.legacyTargetToCanonical === 'function') {
    const mapped = draftEngine.legacyTargetToCanonical(content, raw);
    if (mapped) return mapped;
  }
  let m = /^item:(\d+):(.+)$/.exec(raw);
  if (m) {
    const item = Array.isArray(content && content.items) ? content.items[Number(m[1])] : null;
    if (item && item.id) return `item:${item.id}:${m[2]}`;
    return null;
  }
  m = /^customsec:([^:]+):item:(\d+):(.+)$/.exec(raw);
  if (m) {
    const sec = Array.isArray(content && content.customSections)
      ? content.customSections.find((s) => s && s.id === m[1])
      : null;
    const item = sec && Array.isArray(sec.items) ? sec.items[Number(m[2])] : null;
    if (item && item.id) return `customsec:${sec.id}:item:${item.id}:${m[3]}`;
    return null;
  }
  m = /^custom:(\d+)$/.exec(raw);
  if (m) return `customfield:${m[1]}:value`;
  m = /^skillline:(\d+)(?::(?:label|content))?$/.exec(raw);
  if (m) return `skillline:${m[1]}`;
  return raw;
}

/** 将规范 targetId 映射回 DOM 的 data-edit-target */
export function toLegacyTargetId(content, canonicalTarget, draftEngine = null) {
  const raw = String(canonicalTarget || '').trim();
  if (!raw) return null;
  if (draftEngine && typeof draftEngine.canonicalToLegacyTarget === 'function') {
    const mapped = draftEngine.canonicalToLegacyTarget(content, raw);
    if (mapped) return mapped;
  }
  let m = /^item:([^:]+):(.+)$/.exec(raw);
  if (m) {
    const idx = Array.isArray(content && content.items) ? content.items.findIndex((it) => it && it.id === m[1]) : -1;
    if (idx >= 0) return `item:${idx}:${m[2]}`;
    return null;
  }
  m = /^customsec:([^:]+):item:([^:]+):(.+)$/.exec(raw);
  if (m) {
    const sec = Array.isArray(content && content.customSections)
      ? content.customSections.find((s) => s && s.id === m[1])
      : null;
    const idx = sec && Array.isArray(sec.items) ? sec.items.findIndex((it) => it && it.id === m[2]) : -1;
    if (idx >= 0) return `customsec:${sec.id}:item:${idx}:${m[3]}`;
    return null;
  }
  return raw;
}

/** 根据规范 targetId 解析所属元数据与原始行文本 */
export function describeCanonicalTarget(content, canonicalTarget) {
  const targetId = String(canonicalTarget || '').trim();
  if (!targetId) return null;
  let m = /^summary:(\d+)$/.exec(targetId);
  if (m) {
    const lineIndex = Number(m[1]);
    const raw = getSummaryLines(content)[lineIndex] || '';
    return {
      targetId,
      sectionId: 'summary',
      itemId: null,
      customSectionId: null,
      field: 'summary',
      lineIndex,
      contentType: 'summary',
      protected: false,
      raw,
      plain: plainFromFormatting(raw),
    };
  }
  m = /^item:([^:]+):bullets:(\d+)$/.exec(targetId);
  if (m) {
    const itemId = m[1];
    const lineIndex = Number(m[2]);
    const item = Array.isArray(content && content.items) ? content.items.find((it) => it && it.id === itemId) : null;
    if (!item) return null;
    const raw = getItemLines(item)[lineIndex] || '';
    return {
      targetId,
      sectionId: item.type || 'experience',
      itemId: item.id,
      customSectionId: null,
      field: 'bullets',
      lineIndex,
      contentType: item.type || 'experience',
      protected: false,
      raw,
      plain: plainFromFormatting(raw),
    };
  }
  m = /^customsec:([^:]+):line:(\d+)$/.exec(targetId);
  if (m) {
    const secId = m[1];
    const lineIndex = Number(m[2]);
    const sec = Array.isArray(content && content.customSections)
      ? content.customSections.find((s) => s && s.id === secId)
      : null;
    if (!sec) return null;
    const raw = (Array.isArray(sec.lines) ? sec.lines[lineIndex] : '') || '';
    const isCampus = /校园|社团|志愿|学生|实践/.test(String(sec.title || ''));
    return {
      targetId,
      sectionId: `custom:${sec.id}`,
      itemId: null,
      customSectionId: sec.id,
      field: 'lines',
      lineIndex,
      contentType: isCampus ? 'campus' : 'custom',
      protected: false,
      raw,
      plain: plainFromFormatting(raw),
    };
  }
  m = /^customsec:([^:]+):item:([^:]+):bullets:(\d+)$/.exec(targetId);
  if (m) {
    const secId = m[1];
    const itemId = m[2];
    const lineIndex = Number(m[3]);
    const sec = Array.isArray(content && content.customSections)
      ? content.customSections.find((s) => s && s.id === secId)
      : null;
    const item = sec && Array.isArray(sec.items) ? sec.items.find((it) => it && it.id === itemId) : null;
    if (!item) return null;
    const raw = getItemLines(item)[lineIndex] || '';
    const isCampus = /校园|社团|志愿|学生|实践/.test(String(sec.title || ''));
    return {
      targetId,
      sectionId: `custom:${sec.id}`,
      itemId: item.id,
      customSectionId: sec.id,
      field: 'bullets',
      lineIndex,
      contentType: isCampus ? 'campus' : 'custom',
      protected: false,
      raw,
      plain: plainFromFormatting(raw),
    };
  }
  if (/^(?:basic\.|customfield:|skillline:|item:[^:]+:(?:title|org|role|start|end)$|customsec:[^:]+:(?:title$|item:[^:]+:(?:title|org|role|start|end)$))/.test(targetId)) {
    return {
      targetId,
      sectionId: targetId.startsWith('skillline:') ? 'skills' : 'basic',
      itemId: null,
      customSectionId: null,
      field: targetId,
      lineIndex: 0,
      contentType: targetId.startsWith('skillline:') ? 'skills' : 'identity',
      protected: true,
      raw: '',
      plain: '',
    };
  }
  if (targetId === 'skills') {
    const raw = (Array.isArray(content && content.skills) ? content.skills : []).join('、');
    return {
      targetId: 'skills',
      sectionId: 'skills',
      itemId: null,
      customSectionId: null,
      field: 'skills',
      lineIndex: 0,
      contentType: 'skills',
      protected: false,
      raw,
      plain: raw,
    };
  }
  return null;
}

function offsetWithinElement(root, node, offset) {
  if (!root || !node) return 0;
  try {
    const r = document.createRange();
    r.selectNodeContents(root);
    r.setEnd(node, offset);
    return r.toString().length;
  } catch {
    return 0;
  }
}

function closestWithin(node, selector, boundary) {
  const el = node && node.nodeType === 1 ? node : (node && node.parentElement ? node.parentElement : null);
  if (!el || !boundary || !boundary.contains(el)) return null;
  const hit = el.closest(selector);
  return hit && boundary.contains(hit) ? hit : null;
}

function collectIntersectingLines(root, selector, range) {
  const all = Array.from(root.querySelectorAll(selector));
  const hit = [];
  for (const el of all) {
    try {
      if (range.intersectsNode(el)) hit.push(el);
    } catch {
      /* ignore */
    }
  }
  return hit;
}

function rangeOffsetsInLine(lineEl, range) {
  const len = (lineEl.textContent || '').length;
  if (!len) return { start: 0, end: 0 };
  const startInside = lineEl.contains(range.startContainer);
  const endInside = lineEl.contains(range.endContainer);
  const start = startInside ? offsetWithinElement(lineEl, range.startContainer, range.startOffset) : 0;
  const end = endInside ? offsetWithinElement(lineEl, range.endContainer, range.endOffset) : len;
  return start <= end ? { start, end } : { start: end, end: start };
}

/**
 * 从左侧预览或右侧编辑器的 DOM Selection 构造 W0/W5 规范 range Anchor（支持单词、多句、跨行，防重复文本误定位）。
 * 返回：
 * - null（不在简历区域或折叠选区）
 * - { protected: true, kind: 'identity'|'links', text, rect }（命中受保护字段/链接）
 * - { ok: true, source: 'preview'|'editor', anchor, segments, quote, multiItem, multiField, isWholeBullet, contentType, sectionId, itemId, rect }
 */
export function captureSelectionAnchor(selection, { previewRoot, editorRoot, content, draftEngine = null } = {}) {
  if (!selection || !selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const text = String(selection.toString() || '');
  if (!text.trim()) return null;

  let source = '';
  let boundary = null;
  let lineSelector = '';
  if (previewRoot && previewRoot.contains(range.startContainer) && previewRoot.contains(range.endContainer)) {
    source = 'preview';
    boundary = previewRoot;
    lineSelector = '[data-edit-target][data-edit-kind="body-text"]';
  } else if (editorRoot && editorRoot.contains(range.startContainer) && editorRoot.contains(range.endContainer)) {
    source = 'editor';
    boundary = editorRoot;
    lineSelector = '.rich-line[data-edit-target]';
  } else {
    return null;
  }

  let rect = null;
  try {
    const r = range.getBoundingClientRect();
    if (r && (r.width > 0 || r.height > 0)) rect = r;
  } catch { /* ignore */ }

  // 链接/身份等受保护区域识别
  if (source === 'preview') {
    const inLinks = closestWithin(range.startContainer, '.resume-links, .resume-link', previewRoot)
      || closestWithin(range.endContainer, '.resume-links, .resume-link', previewRoot);
    if (inLinks) {
      return { protected: true, kind: 'links', contentType: 'links', text: text.trim(), source, rect };
    }
    const inHeaderOrHeading = closestWithin(range.startContainer, '.resume-header, .resume-entry-heading, .resume-skill-line', previewRoot);
    if (inHeaderOrHeading && !closestWithin(range.startContainer, lineSelector, previewRoot)) {
      return { protected: true, kind: 'identity', contentType: 'identity', text: text.trim(), source, rect };
    }
  }

  const lineEls = collectIntersectingLines(boundary, lineSelector, range);
  if (!lineEls.length) return null;

  const segments = [];
  const itemIds = new Set();
  const fieldKeys = new Set();
  let primarySectionId = '';
  let primaryItemId = null;
  let primaryContentType = 'mixed';

  for (const lineEl of lineEls) {
    const legacyTarget = lineEl.dataset.editTarget || '';
    const canonicalTarget = toCanonicalTargetId(content, legacyTarget, draftEngine);
    if (!canonicalTarget) continue;
    const desc = describeCanonicalTarget(content, canonicalTarget);
    if (!desc || desc.protected) continue;

    const offsets = rangeOffsetsInLine(lineEl, range);
    let start = offsets.start;
    let end = offsets.end;
    if (source === 'preview') {
      const mapped = previewDisplayRangeToRaw(desc.raw, start, end);
      if (mapped.empty) continue;
      start = mapped.start;
      end = mapped.end;
    } else {
      start = Math.max(0, Math.min(desc.plain.length, start));
      end = Math.max(start, Math.min(desc.plain.length, end));
    }
    if (start >= end) continue;
    const quote = desc.plain.slice(start, end);
    if (!quote.trim()) continue;
    // 裁剪首尾空白，避免选区只差一个空格导致重定位偏差
    const leadWs = quote.length - quote.trimStart().length;
    const trailWs = quote.length - quote.trimEnd().length;
    const trimmedStart = start + leadWs;
    const trimmedEnd = end - trailWs;
    if (trimmedStart >= trimmedEnd) continue;
    const cleanQuote = desc.plain.slice(trimmedStart, trimmedEnd);

    const seg = {
      targetId: canonicalTarget,
      legacyTargetId: legacyTarget,
      itemId: desc.itemId,
      sectionId: desc.sectionId,
      customSectionId: desc.customSectionId,
      field: desc.field,
      lineIndex: desc.lineIndex,
      start: trimmedStart,
      end: trimmedEnd,
      quote: cleanQuote,
      prefix: desc.plain.slice(Math.max(0, trimmedStart - CONTEXT_PADDING), trimmedStart),
      suffix: desc.plain.slice(trimmedEnd, Math.min(desc.plain.length, trimmedEnd + CONTEXT_PADDING)),
      occurrence: computeOccurrence(desc.plain, trimmedStart, cleanQuote),
      plainLength: desc.plain.length,
    };
    segments.push(seg);
    if (desc.itemId) itemIds.add(desc.itemId);
    fieldKeys.add(`${desc.sectionId}:${desc.itemId || ''}:${desc.field}`);
    if (!primarySectionId) primarySectionId = desc.sectionId;
    if (!primaryItemId && desc.itemId) primaryItemId = desc.itemId;
    if (primaryContentType === 'mixed') primaryContentType = desc.contentType;
  }

  if (!segments.length) return null;

  const multiItem = itemIds.size > 1 || (itemIds.size === 1 && segments.some((s) => !s.itemId));
  const multiField = fieldKeys.size > 1;
  const fullQuote = segments.map((s) => s.quote).join(' ');
  const isWholeBullet = segments.length === 1 && segments[0].start === 0 && segments[0].end === segments[0].plainLength;

  // W5 resolveAnchor 校验（存在时确保锚点确定无歧义）
  const anchor = {
    kind: 'range',
    segments: segments.map(({ legacyTargetId, plainLength, ...rest }) => rest),
    quote: fullQuote,
    ...(multiItem ? { multiItem: true } : {}),
    ...(multiField ? { multiField: true } : {}),
  };

  let resolved = null;
  if (draftEngine && typeof draftEngine.resolveAnchor === 'function') {
    resolved = draftEngine.resolveAnchor(content, anchor);
  }

  return {
    ok: !resolved || resolved.ok,
    error: resolved && !resolved.ok ? resolved.error : null,
    source,
    anchor,
    segments,
    quote: fullQuote,
    multiItem,
    multiField,
    isWholeBullet,
    contentType: primaryContentType,
    sectionId: primarySectionId,
    itemId: primaryItemId,
    rect,
  };
}

/** 构造整份/板块/单段经历/选区的标准 W0 Anchor */
export function buildScopeAnchor({ scopeKind, sectionId, itemId, customSectionId, selectionAnchor }, content) {
  if (scopeKind === 'range' && selectionAnchor && selectionAnchor.kind === 'range' && Array.isArray(selectionAnchor.segments) && selectionAnchor.segments.length) {
    return selectionAnchor;
  }
  if (scopeKind === 'item' && itemId) {
    return { kind: 'item', itemId: String(itemId), customSectionId: customSectionId || null };
  }
  if (scopeKind === 'section' && sectionId) {
    return { kind: 'section', sectionId: String(sectionId) };
  }
  return { kind: 'resume' };
}

/** 为 UI 展示可读的作用范围说明 */
export function formatScopeDescription(anchor, content) {
  if (!anchor || anchor.kind === 'resume') return '整份简历';
  if (anchor.kind === 'section') {
    const id = String(anchor.sectionId || '');
    const map = { summary: '个人优势', experience: '工作经历', project: '项目经历', education: '教育经历', skills: '专业技能' };
    if (map[id]) return `板块 · ${map[id]}`;
    if (id.startsWith('custom:')) {
      const secId = id.slice(7);
      const sec = (content && content.customSections || []).find((s) => s && s.id === secId);
      return `板块 · ${(sec && sec.title) || '自定义章节'}`;
    }
    return `板块 · ${id || '全部'}`;
  }
  if (anchor.kind === 'item') {
    let item = (content && content.items || []).find((it) => it && it.id === anchor.itemId);
    if (!item && anchor.customSectionId) {
      const sec = (content && content.customSections || []).find((s) => s && s.id === anchor.customSectionId);
      item = sec && (sec.items || []).find((it) => it && it.id === anchor.itemId);
    }
    const label = item ? (item.title || item.org || item.role || '单段经历') : '单段经历';
    return `单段经历 · ${label.length > 22 ? `${label.slice(0, 22)}…` : label}`;
  }
  if (anchor.kind === 'range') {
    const segs = Array.isArray(anchor.segments) ? anchor.segments : [];
    const quote = String(anchor.quote || (segs[0] && segs[0].quote) || '');
    const shortQuote = quote.length > 18 ? `${quote.slice(0, 18)}…` : quote;
    if (segs.length > 1) return `选中多句（${segs.length} 段）「${shortQuote}」`;
    const occ = segs[0] && segs[0].occurrence > 0 ? ` · 第 ${segs[0].occurrence + 1} 处` : '';
    return `选中文字「${shortQuote}」${occ}`;
  }
  return '整份简历';
}

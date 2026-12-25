// JobFlow — 简历排版工具：证件照校验、A4 排版参数与旧工作台空格规范化

export const DEFAULT_LAYOUT = Object.freeze({
  fontSize: 9.5,
  lineHeight: 1.35,
  marginMm: 10,
});

export const LAYOUT_LIMITS = Object.freeze({
  fontSize: { min: 9, max: 13, step: 0.5, defaultValue: 9.5 },
  lineHeight: { min: 1, max: 1.8, step: 0.01, defaultValue: 1.35 },
  marginMm: { min: 8, max: 25, step: 1, defaultValue: 10 },
  spacing: { min: 0.7, max: 1.3, step: 0.05, defaultValue: 1 },
});
export const CUSTOM_FIELD_LIMIT = 40;
// CJK Radicals Supplement（U+2E80–U+2EFF）常见部首形与标准汉字等效映射（NFKC 不处理该区段）
export const RADICAL_EQUIVALENTS = {
  '\u2e80': '々', '\u2e81': '厂', '\u2e82': '乙', '\u2e83': '乙', '\u2e84': '乙',
  '\u2e85': '人', '\u2e86': '冂', '\u2e87': '几', '\u2e88': '刀', '\u2e89': '刀',
  '\u2e8a': '卜', '\u2e8b': '卩', '\u2e8c': '小', '\u2e8d': '小', '\u2e8e': '尢',
  '\u2e8f': '尢', '\u2e90': '尢', '\u2e91': '尢', '\u2e92': '巳', '\u2e93': '幺',
  '\u2e94': '彐', '\u2e95': '彐', '\u2e96': '心', '\u2e97': '心', '\u2e98': '手',
  '\u2e99': '攵', '\u2e9a': '乙', '\u2e9b': '旡', '\u2e9c': '日', '\u2e9d': '月',
  '\u2e9e': '歹', '\u2e9f': '母', '\u2ea0': '民', '\u2ea1': '水', '\u2ea2': '水',
  '\u2ea3': '火', '\u2ea4': '爪', '\u2ea5': '爪', '\u2ea6': '丬', '\u2ea7': '牛',
  '\u2ea8': '犬', '\u2ea9': '王', '\u2eaa': '巿', '\u2eab': '目', '\u2eac': '示',
  '\u2ead': '示', '\u2eae': '竹', '\u2eaf': '糸', '\u2eb0': '纟', '\u2eb1': '网',
  '\u2eb2': '网', '\u2eb3': '网', '\u2eb4': '网', '\u2eb5': '网', '\u2eb6': '羊',
  '\u2eb7': '羊', '\u2eb8': '羊', '\u2eb9': '老', '\u2eba': '聿', '\u2ebb': '聿',
  '\u2ebc': '肉', '\u2ebd': '臼', '\u2ebe': '艹', '\u2ebf': '艹', '\u2ec0': '艹',
  '\u2ec1': '虎', '\u2ec2': '衣', '\u2ec3': '西', '\u2ec4': '西', '\u2ec5': '见',
  '\u2ec6': '角', '\u2ec7': '角', '\u2ec8': '讠', '\u2ec9': '贝', '\u2eca': '足',
  '\u2ecb': '车', '\u2ecc': '辶', '\u2ecd': '彳', '\u2ece': '彳', '\u2ecf': '邑',
  '\u2ed0': '钅', '\u2ed1': '长', '\u2ed2': '长', '\u2ed3': '长', '\u2ed4': '门',
  '\u2ed5': '阝', '\u2ed6': '阝', '\u2ed7': '雨', '\u2ed8': '青', '\u2ed9': '韦',
  '\u2eda': '页', '\u2edb': '风', '\u2edc': '飞', '\u2edd': '食', '\u2ede': '食',
  '\u2edf': '食', '\u2ee0': '饣', '\u2ee1': '首', '\u2ee2': '马', '\u2ee3': '骨',
  '\u2ee4': '鬼', '\u2ee5': '鱼', '\u2ee6': '鸟', '\u2ee7': '卤', '\u2ee8': '麦',
  '\u2ee9': '黄', '\u2eea': '黾', '\u2eeb': '齐', '\u2eec': '齐', '\u2eed': '齿',
  '\u2eee': '齿', '\u2eef': '龙', '\u2ef0': '龙', '\u2ef1': '龟', '\u2ef2': '龟',
  '\u2ef3': '龟', '\u2ef4': '一', '\u2ef5': '一', '\u2ef6': '一', '\u2ef7': '一',
  '\u2ef8': '一', '\u2ef9': '一', '\u2efa': '一', '\u2efb': '一', '\u2efc': '一',
  '\u2efd': '一', '\u2efe': '一', '\u2eff': '一'
}

export function normalizeRadicalText(value) {
  let out = '';
  for (const ch of String(value === null || value === undefined ? '' : value)) {
    if (Object.prototype.hasOwnProperty.call(RADICAL_EQUIVALENTS, ch)) out += RADICAL_EQUIVALENTS[ch];
    else if (ch === '\u00a0') out += ' ';
    else out += ch;
  }
  return out;
}

export function normalizeDateDash(value) {
  const s = String(value === null || value === undefined ? '' : value).trim().slice(0, 4);
  return s === '—' || s === '–' || s === '-' ? s : '';
}

export const RESUME_SPACING_DEFAULT = 1;

export const SECTION_IDS = ['summary', 'experience', 'project', 'education', 'skills'];
export const DEFAULT_SECTION_ORDER = Object.freeze([...SECTION_IDS]);
export const DEFAULT_SECTION_TITLES = Object.freeze({
  summary: '个人优势',
  experience: '工作经历',
  project: '项目经历',
  education: '教育经历',
  skills: '专业技能',
});
export const CUSTOM_SECTION_KINDS = ['entries', 'lines', 'text'];
export const CUSTOM_SECTION_LIMIT = 30;
export const CUSTOM_SECTION_ITEM_LIMIT = 100;
export const SKILL_LINE_LIMIT = 30;

export const PHOTO_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const PHOTO_MAX_DATA_URL_LENGTH = 600000;
export const DEFAULT_PROFILE_PHOTO = './assets/profile-photo.svg';

const PHOTO_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;

/** 仅接受合法 data:image/(png|jpeg|jpg|webp);base64,...，非法值返回 '' */
export function normalizePhoto(value) {
  if (typeof value !== 'string') return '';
  const s = value.trim();
  if (!s || s.length > PHOTO_MAX_DATA_URL_LENGTH) return '';
  if (!PHOTO_DATA_URL_RE.test(s)) return '';
  return s;
}

export function isValidPhoto(value) {
  return Boolean(normalizePhoto(value));
}

function clampNumber(value, { min, max, step, defaultValue }) {
  const n = Number(value);
  if (!Number.isFinite(n)) return defaultValue;
  const clamped = Math.min(max, Math.max(min, n));
  const snapped = step ? Math.round((clamped / step).toPrecision(12)) * step : clamped;
  return Math.round(snapped * 100) / 100;
}

/** 规范化版式参数：字号 9–13、行距 1–1.8、页边距 8–25，缺省使用旧工作台默认值 */
export function normalizeLayout(input) {
  const l = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {
    fontSize: clampNumber(l.fontSize, LAYOUT_LIMITS.fontSize),
    lineHeight: clampNumber(l.lineHeight, LAYOUT_LIMITS.lineHeight),
    marginMm: clampNumber(l.marginMm, LAYOUT_LIMITS.marginMm),
  };
  if (l.spacing !== undefined) out.spacing = clampNumber(l.spacing, LAYOUT_LIMITS.spacing);
  return out;
}

export function normalizeCustomFields(value) {
  const list = Array.isArray(value) ? value : [];
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const label = String(entry.label ?? entry.name ?? entry.key ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 60);
    const val = String(entry.value ?? entry.content ?? entry.text ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 300);
    if (!label && !val) continue;
    out.push({ label, value: val });
    if (out.length >= CUSTOM_FIELD_LIMIT) break;
  }
  return out;
}

function cleanSectionStr(value, max = 200) {
  return String(value === undefined || value === null ? '' : value).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function toStringArraySection(value, maxItems = 200, maxLength = 4000) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const cleaned = cleanSectionStr(entry, maxLength);
    if (!cleaned) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeCustomEntry(item = {}, index = 0) {
  const src = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
  const dateDash = normalizeDateDash(src.dateDash ?? src.dateSeparator);
  return {
    id: cleanSectionStr(src.id, 80) || `citem_${index + 1}`,
    title: cleanSectionStr(src.title ?? src.name ?? src.project ?? src.company ?? src.school, 200),
    org: cleanSectionStr(src.org ?? src.organization ?? src.company ?? src.school ?? src.university, 200),
    role: cleanSectionStr(src.role ?? src.position ?? src.degree ?? src.major, 200),
    start: cleanSectionStr(src.start ?? src.startDate, 60),
    end: cleanSectionStr(src.end ?? src.endDate, 60),
    ...(dateDash ? { dateDash } : {}),
    bullets: toStringArraySection(src.bullets ?? src.highlights ?? src.contentItems, 200, 4000),
    tags: toStringArraySection(src.tags, 40, 80),
  };
}

export function normalizeSkillLines(value) {
  const list = Array.isArray(value) ? value : [];
  const out = [];
  const seen = new Set();
  for (const entry of list) {
    if (out.length >= SKILL_LINE_LIMIT) break;
    let label = '';
    let content = '';
    if (typeof entry === 'string') {
      const raw = String(entry === null || entry === undefined ? '' : entry).replace(/\r\n?/g, '\n').trim().slice(0, 2000);
      if (!raw) continue;
      const bold = raw.match(/^\[\[(?:b:|bu:)([^\]]+)\]\]([\s\S]*)$/);
      if (bold) {
        label = bold[1].trim().slice(0, 80);
        content = bold[2].trim().slice(0, 2000).replace(/^[：:]\s*/, '');
      } else {
        const colon = raw.match(/^([^：:]{1,24})[：:]\s*([\s\S]+)$/);
        if (colon) {
          label = colon[1].trim().slice(0, 80);
          content = colon[2].trim().slice(0, 2000);
        } else {
          content = raw;
        }
      }
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      label = String(entry.label ?? entry.name ?? entry.title ?? entry.heading ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 80);
      content = String(entry.content ?? entry.value ?? entry.text ?? entry.items ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 2000);
    }
    if (!label && !content) continue;
    const key = `${label.toLowerCase()}\u0000${content.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label, content });
  }
  return out;
}

export function normalizeCustomSections(value) {
  const list = Array.isArray(value) ? value : [];
  const out = [];
  const usedIds = new Set();
  for (let index = 0; index < list.length; index += 1) {
    const src = list[index];
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
    if (out.length >= CUSTOM_SECTION_LIMIT) break;
    let id = cleanSectionStr(src.id, 80).replace(/[^\w\-]/g, '_') || `sec_${index + 1}`;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `sec_${index + 1}_${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);
    const title = cleanSectionStr(src.title ?? src.name ?? src.heading, 40);
    const items = (Array.isArray(src.items) ? src.items : [])
      .filter((it) => it && typeof it === 'object' && !Array.isArray(it))
      .slice(0, CUSTOM_SECTION_ITEM_LIMIT)
      .map((it, itemIndex) => normalizeCustomEntry(it, itemIndex))
      .filter((it) => it.title || it.org || it.role || it.start || it.end || it.bullets.length || it.tags.length);
    const lines = toStringArraySection(src.lines ?? src.paragraphs ?? src.content, 200, 4000);
    const requestedKind = cleanSectionStr(src.kind, 20);
    const kind = items.length ? 'entries' : (requestedKind === 'text' ? 'text' : 'lines');
    if (!title && !lines.length && !items.length) continue;
    out.push({ id, title, kind, lines: items.length ? [] : lines, items });
  }
  return out;
}

export function normalizeSectionOrder(value, customSections = []) {
  const customIds = new Set((Array.isArray(customSections) ? customSections : []).map((sec) => sec && sec.id).filter(Boolean));
  const known = new Set(SECTION_IDS);
  const out = [];
  const seen = new Set();
  const push = (id) => {
    if (!id || seen.has(id)) return;
    if (!known.has(id) && !customIds.has(id)) return;
    seen.add(id);
    out.push(id);
  };
  if (Array.isArray(value)) {
    for (const raw of value) push(cleanSectionStr(raw, 80));
  }
  for (const id of DEFAULT_SECTION_ORDER) push(id);
  for (const id of customIds) push(id);
  return out;
}

export function normalizeSectionTitles(value) {
  const src = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const out = {};
  for (const id of SECTION_IDS) {
    const title = cleanSectionStr(src[id], 40);
    out[id] = title || DEFAULT_SECTION_TITLES[id];
  }
  return out;
}

export function hasResumeContent(profile) {
  const p = profile && typeof profile === 'object' ? profile : {};
  const basic = p.basic && typeof p.basic === 'object' ? p.basic : {};
  return Boolean(
    String(basic.name || '').trim()
    || String(basic.title || '').trim()
    || String(basic.summary || '').trim()
    || (Array.isArray(p.skills) && p.skills.length)
    || (Array.isArray(p.items) && p.items.length)
    || (Array.isArray(p.customSections) && p.customSections.some((sec) => sec && ((Array.isArray(sec.lines) && sec.lines.length) || (Array.isArray(sec.items) && sec.items.length) || String(sec.title || '').trim())))
  );
}

export function estimateResumeLoad(profile) {
  const p = profile && typeof profile === 'object' ? profile : {};
  const basic = p.basic && typeof p.basic === 'object' ? p.basic : {};
  const lineChars = 44;
  const summaryLines = String(basic.summary || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const summary = summaryLines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / lineChars)), 0);
  const skillsList = Array.isArray(p.skills) ? p.skills : [];
  const skills = skillsList.length ? Math.max(1, Math.ceil(skillsList.join('、').length / 52)) : 0;
  const items = Array.isArray(p.items) ? p.items : [];
  const itemLines = items.reduce((sum, item) => {
    if (!item || typeof item !== 'object') return sum;
    const heading = (item.title || item.org || item.role || item.start || item.end) ? 1 : 0;
    const bullets = (Array.isArray(item.bullets) ? item.bullets : []).reduce(
      (n, bullet) => n + Math.max(1, Math.ceil(String(bullet).length / lineChars)),
      0
    );
    return sum + heading + bullets + 0.5;
  }, 0);
  const customSections = Array.isArray(p.customSections) ? p.customSections : [];
  const customSectionLines = customSections.reduce((sum, sec) => {
    if (!sec || typeof sec !== 'object') return sum;
    if (sec.kind === 'entries') {
      const items = Array.isArray(sec.items) ? sec.items : [];
      return sum + items.reduce((n, item) => {
        const heading = (item.title || item.org || item.role || item.start || item.end) ? 1 : 0;
        const bullets = (Array.isArray(item.bullets) ? item.bullets : []).reduce(
          (b, bullet) => b + Math.max(1, Math.ceil(String(bullet).length / lineChars)),
          0
        );
        return n + heading + bullets + 0.5;
      }, 0);
    }
    const lines = Array.isArray(sec.lines) ? sec.lines : [];
    return sum + lines.reduce((n, line) => n + Math.max(1, Math.ceil(String(line).length / lineChars)), 0);
  }, 0);
  const customCount = Array.isArray(p.customFields) ? p.customFields.length : 0;
  const header = (basic.name ? 1 : 0)
    + (basic.title ? 0.5 : 0)
    + ((customCount || basic.phone || basic.email || basic.location) ? 1 : 0)
    + 1.2;
  return Math.round((header + summary + skills + itemLines + customSectionLines) * 10) / 10;
}

const FIT_TIERS = [
  { max: 10, layout: { fontSize: 13, lineHeight: 1.65, marginMm: 14, spacing: 1.2 } },
  { max: 18, layout: { fontSize: 12, lineHeight: 1.55, marginMm: 13, spacing: 1.12 } },
  { max: 28, layout: { fontSize: 11, lineHeight: 1.45, marginMm: 11, spacing: 1.05 } },
  { max: 40, layout: { fontSize: 10, lineHeight: 1.38, marginMm: 10, spacing: 1 } },
  { max: 60, layout: { fontSize: 9.5, lineHeight: 1.3, marginMm: 9, spacing: 0.92 } },
  { max: 85, layout: { fontSize: 9, lineHeight: 1.24, marginMm: 8, spacing: 0.85 } },
  { max: Infinity, layout: { fontSize: 9, lineHeight: 1.2, marginMm: 8, spacing: 0.8 } },
];

export function autoFitLayoutForProfile(profile) {
  const load = estimateResumeLoad(profile);
  const tier = FIT_TIERS.find((entry) => load <= entry.max) || FIT_TIERS[FIT_TIERS.length - 1];
  return normalizeLayout({ ...tier.layout });
}

/* ---------- W6：分页/排版压缩共用的布局步进与高度估算 ---------- */
export const A4_HEIGHT_PX = (297 * 96) / 25.4;
export const A4_WIDTH_PX = (210 * 96) / 25.4;
export const LAYOUT_SHRINK_ORDER = Object.freeze(['spacing', 'lineHeight', 'marginMm', 'fontSize']);

function roundLayoutValue(value) {
  return Math.round(value * 100) / 100;
}

/** 可读下限布局（不低于 LAYOUT_LIMITS 下限）：仅在显式排版压缩时使用。 */
export function minReadableLayout() {
  return normalizeLayout({
    fontSize: LAYOUT_LIMITS.fontSize.min,
    lineHeight: LAYOUT_LIMITS.lineHeight.min,
    marginMm: LAYOUT_LIMITS.marginMm.min,
    spacing: LAYOUT_LIMITS.spacing.min,
  });
}

/**
 * 按 间距→行距→页边距→字号 的顺序收紧一档，不低于 LAYOUT_LIMITS 可读下限。
 * 返回 { layout, changed, key, from, to }；不修改入参。
 */
export function tightenLayoutOnce(input) {
  const layout = normalizeLayout(input);
  const spacing = layout.spacing === undefined ? LAYOUT_LIMITS.spacing.defaultValue : layout.spacing;
  const entries = [
    ['spacing', spacing, LAYOUT_LIMITS.spacing.min, LAYOUT_LIMITS.spacing.step],
    ['lineHeight', layout.lineHeight, LAYOUT_LIMITS.lineHeight.min, LAYOUT_LIMITS.lineHeight.step],
    ['marginMm', layout.marginMm, LAYOUT_LIMITS.marginMm.min, LAYOUT_LIMITS.marginMm.step],
    ['fontSize', layout.fontSize, LAYOUT_LIMITS.fontSize.min, LAYOUT_LIMITS.fontSize.step],
  ];
  for (const [key, current, min, step] of entries) {
    if (current > min + 1e-9) {
      const next = Math.max(min, roundLayoutValue(current - step));
      const nextLayout = normalizeLayout({ ...layout, [key]: next });
      if (nextLayout[key] === current) continue;
      return { layout: nextLayout, changed: true, key, from: current, to: nextLayout[key] };
    }
  }
  return { layout, changed: false, key: null, from: null, to: null };
}

/**
 * 无 DOM 时估算 A4 内容高度（px）：基于 estimateResumeLoad 与当前 layout 缩放。
 * options.extraHeightPx 可叠加链接行等额外高度（由 pagination 模块计算）。
 */
export function estimateResumeHeightPx(profile, layout, options = {}) {
  const p = profile && typeof profile === 'object' ? profile : {};
  const l = normalizeLayout(layout || p.layout || DEFAULT_LAYOUT);
  const spacing = l.spacing === undefined ? LAYOUT_LIMITS.spacing.defaultValue : l.spacing;
  const load = estimateResumeLoad(p);
  const fontPx = l.fontSize * (96 / 72);
  const linePx = fontPx * l.lineHeight * spacing;
  const marginPx = l.marginMm * (96 / 25.4) * 2;
  const paddingPx = 20;
  const extraHeightPx = Number.isFinite(Number(options.extraHeightPx)) ? Number(options.extraHeightPx) : 0;
  return Math.max(0, Math.round((load * linePx * 0.92 + marginPx + paddingPx + extraHeightPx) * 10) / 10);
}

/* ------------------------------------------------------------------ */
/* 旧工作台 spacing.js 逻辑移植（空格规范化 + [[重点]] 标记保留）        */
/* ------------------------------------------------------------------ */
const horizontalSpace = /[\p{Zs}\t]/u;
const numberOrSymbol = /[\d\p{P}\p{S}]/u;
const han = /\p{Script=Han}/u;
const markedText = /\[\[([^\]\n]+)\]\]/g;

function shouldDropResumeSpace(previous, next) {
  if (!previous || !next) return true;
  if (previous === '\n' || next === '\n' || previous === '\r' || next === '\r') return true;
  // English demo keeps normal Latin spacing; the default Chinese workbench keeps its typography rules.
  if (typeof globalThis !== 'undefined' && globalThis.__JOBFLOW_EN__ === true) return false;
  if (numberOrSymbol.test(previous) || numberOrSymbol.test(next)) return true;
  if (han.test(previous) && han.test(next)) return true;
  const prevLatin = /[A-Za-z0-9%]/.test(previous);
  const nextLatin = /[A-Za-z0-9%]/.test(next);
  if ((han.test(previous) && nextLatin) || (prevLatin && han.test(next))) return true;
  return false;
}

function normalizePlainWithOffsets(sourceValue) {
  const source = normalizeRadicalText(sourceValue);
  const offsets = new Array(source.length + 1);
  let output = '';
  let index = 0;
  offsets[0] = 0;

  while (index < source.length) {
    const char = source[index];
    if (!horizontalSpace.test(char)) {
      output += char;
      index += 1;
      offsets[index] = output.length;
      continue;
    }

    let nextIndex = index + 1;
    while (nextIndex < source.length && horizontalSpace.test(source[nextIndex])) nextIndex += 1;
    const previous = output.at(-1) || '';
    const next = source[nextIndex] || '';
    if (!shouldDropResumeSpace(previous, next)) output += ' ';
    for (let boundary = index + 1; boundary <= nextIndex; boundary += 1) offsets[boundary] = output.length;
    index = nextIndex;
  }

  return { output, offsets };
}

export function normalizeResumeSpacing(value) {
  return normalizePlainWithOffsets(String(value ?? '')).output;
}

export function normalizeMarkedResumeText(value) {
  const source = normalizeRadicalText(String(value ?? ''));
  const ranges = [];
  let plain = '';
  let cursor = 0;
  for (const match of source.matchAll(markedText)) {
    plain += source.slice(cursor, match.index);
    const inner = match[1];
    let prefix = '';
    let text = inner;
    const pm = inner.match(/^(bu:|b:|u:|h:)/);
    if (pm) { prefix = pm[1]; text = inner.slice(prefix.length); }
    const start = plain.length;
    plain += text;
    const end = plain.length;
    if (end > start) ranges.push({ start, end, prefix });
    cursor = match.index + match[0].length;
  }
  plain += source.slice(cursor);

  const { output, offsets } = normalizePlainWithOffsets(plain);
  let marked = output;
  for (const range of ranges.reverse()) {
    const start = offsets[range.start];
    const end = offsets[range.end];
    if (start === end) continue;
    marked = `${marked.slice(0, end)}]]${marked.slice(end)}`;
    marked = `${marked.slice(0, start)}[[${range.prefix}${marked.slice(start)}`;
  }
  return marked;
}

export default {
  DEFAULT_LAYOUT,
  LAYOUT_LIMITS,
  PHOTO_TYPES,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_DATA_URL_LENGTH,
  DEFAULT_PROFILE_PHOTO,
  CUSTOM_FIELD_LIMIT,
  RESUME_SPACING_DEFAULT,
  SECTION_IDS,
  DEFAULT_SECTION_ORDER,
  DEFAULT_SECTION_TITLES,
  CUSTOM_SECTION_KINDS,
  CUSTOM_SECTION_LIMIT,
  CUSTOM_SECTION_ITEM_LIMIT,
  SKILL_LINE_LIMIT,
  normalizePhoto,
  isValidPhoto,
  normalizeLayout,
  normalizeCustomFields,
  normalizeCustomSections,
  normalizeSkillLines,
  normalizeSectionOrder,
  normalizeSectionTitles,
  hasResumeContent,
  estimateResumeLoad,
  autoFitLayoutForProfile,
  normalizeResumeSpacing,
  normalizeMarkedResumeText,
  normalizeRadicalText,
  normalizeDateDash,
  A4_HEIGHT_PX,
  A4_WIDTH_PX,
  LAYOUT_SHRINK_ORDER,
  minReadableLayout,
  tightenLayoutOnce,
  estimateResumeHeightPx,
};

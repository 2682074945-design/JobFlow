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
});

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

function clampNumber(value, { min, max, defaultValue }) {
  const n = Number(value);
  if (!Number.isFinite(n)) return defaultValue;
  const clamped = Math.min(max, Math.max(min, n));
  return Math.round(clamped * 100) / 100;
}

/** 规范化版式参数：字号 9–13、行距 1–1.8、页边距 8–25，缺省使用旧工作台默认值 */
export function normalizeLayout(input) {
  const l = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  return {
    fontSize: clampNumber(l.fontSize, LAYOUT_LIMITS.fontSize),
    lineHeight: clampNumber(l.lineHeight, LAYOUT_LIMITS.lineHeight),
    marginMm: clampNumber(l.marginMm, LAYOUT_LIMITS.marginMm),
  };
}

/* ------------------------------------------------------------------ */
/* 旧工作台 spacing.js 逻辑移植（空格规范化 + [[重点]] 标记保留）        */
/* ------------------------------------------------------------------ */
const horizontalSpace = /[\p{Zs}\t]/u;
const numberOrSymbol = /[\d\p{P}\p{S}]/u;
const han = /\p{Script=Han}/u;
const markedText = /\[\[([^\]\n]+)\]\]/g;

function normalizePlainWithOffsets(source) {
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
    const remove = !previous || !next || previous === '\n' || next === '\n' || previous === '\r' || next === '\r' || numberOrSymbol.test(previous) || numberOrSymbol.test(next) || (han.test(previous) && han.test(next));
    if (!remove) output += ' ';
    for (let boundary = index + 1; boundary <= nextIndex; boundary += 1) offsets[boundary] = output.length;
    index = nextIndex;
  }

  return { output, offsets };
}

export function normalizeResumeSpacing(value) {
  return normalizePlainWithOffsets(String(value ?? '')).output;
}

export function normalizeMarkedResumeText(value) {
  const source = String(value ?? '');
  const ranges = [];
  let plain = '';
  let cursor = 0;
  for (const match of source.matchAll(markedText)) {
    plain += source.slice(cursor, match.index);
    const start = plain.length;
    plain += match[1];
    ranges.push({ start, end: plain.length });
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
    marked = `${marked.slice(0, start)}[[${marked.slice(start)}`;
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
  normalizePhoto,
  isValidPhoto,
  normalizeLayout,
  normalizeResumeSpacing,
  normalizeMarkedResumeText,
};

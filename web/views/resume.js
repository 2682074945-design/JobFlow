// JobFlow — 简历中心：个人经历库、导入解析、简历版本、编辑、A4 预览与 AI 优化
import { escapeHtml, fmtDate, formatRelative } from '../lib/dom.js';
import { spinner } from '../lib/ui.js';
import {
  DEFAULT_LAYOUT,
  DEFAULT_PROFILE_PHOTO,
  LAYOUT_LIMITS,
  PHOTO_MAX_DATA_URL_LENGTH,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
  normalizeLayout,
  normalizeMarkedResumeText,
  normalizePhoto,
  normalizeResumeSpacing,
} from '../lib/resume-layout.js';

const KIND_LABELS = { master: '主简历', optimized: '优化版', tailored: '定制版' };
const KIND_BADGE = { master: 'primary', optimized: 'success', tailored: 'info' };
const ITEM_TYPE_LABELS = { education: '教育', experience: '工作/实习', project: '项目' };
const ITEM_TYPE_FULL = { education: '教育背景', experience: '工作 / 实习经历', project: '项目经历' };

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
  const items = arr.filter((it) => it && typeof it === 'object').map((it) => ({
    id: String(it.id || '') || uid('item'),
    type: ['education', 'experience', 'project'].includes(it.type) ? it.type : 'experience',
    title: String(it.title === undefined || it.title === null ? '' : it.title),
    org: String(it.org === undefined || it.org === null ? '' : it.org),
    role: String(it.role === undefined || it.role === null ? '' : it.role),
    start: String(it.start === undefined || it.start === null ? '' : it.start),
    end: String(it.end === undefined || it.end === null ? '' : it.end),
    bullets: Array.isArray(it.bullets) ? it.bullets.map(String).map((s) => s.trim()).filter(Boolean) : splitLines(it.bullets),
    tags: Array.isArray(it.tags) ? it.tags.map(String).map((s) => s.trim()).filter(Boolean) : splitList(it.tags),
  }));
  return { basic, skills, items, layout: normalizeLayout(p.layout) };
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
};

function markedInlineHtml(value) {
  const source = normalizeMarkedResumeText(value);
  let html = '';
  let cursor = 0;
  const re = /\[\[([^\]\n]+)\]\]/g;
  let match;
  while ((match = re.exec(source))) {
    html += escapeHtml(source.slice(cursor, match.index));
    const inner = normalizeResumeSpacing(match[1]);
    if (inner.trim()) html += `<strong class="resume-emphasis metric">${escapeHtml(inner)}</strong>`;
    cursor = match.index + match[0].length;
  }
  html += escapeHtml(source.slice(cursor));
  return html;
}

function renderResumeLine(value) {
  const normalized = normalizeMarkedResumeText(value);
  const match = normalized.match(/^(.{1,28}?)[：:]\s*(.+)$/);
  if (match && !/^https?:\/\//i.test(normalized) && !/\[\[|\]\]/.test(match[1])) {
    return `<strong class="resume-label">${escapeHtml(normalizeResumeSpacing(match[1]))}</strong><span>${markedInlineHtml(match[2])}</span>`;
  }
  return markedInlineHtml(normalized);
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

function resumeEntryHtml(item) {
  const start = normalizeResumeSpacing(item.start || '').trim();
  const end = normalizeResumeSpacing(item.end || '').trim();
  const period = start && end ? `${start} – ${end}` : (start || end);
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
  const bullets = [];
  for (const b of item.bullets || []) {
    for (const line of String(b === undefined || b === null ? '' : b).split(/\r?\n/)) {
      const t = line.trim();
      if (t) bullets.push(t);
    }
  }
  return `<div class="resume-entry">
    <div class="resume-entry-heading">
      <span>${escapeHtml(period)}</span>
      <strong>${escapeHtml(main || ITEM_TYPE_FULL[item.type] || '经历')}${extra ? ` <small class="resume-entry-extra">${escapeHtml(extra)}</small>` : ''}</strong>
      <em>${escapeHtml(aside)}</em>
    </div>
    ${bullets.length ? `<ul>${bullets.map((line) => `<li>${renderResumeLine(line)}</li>`).join('')}</ul>` : ''}
  </div>`;
}

function resumeSectionHtml(iconKey, title, contentHtml) {
  if (!contentHtml) return '';
  return `<section class="resume-section">
    <div class="resume-section-title">
      <span class="section-icon" aria-hidden="true">${RESUME_ICONS[iconKey] || RESUME_ICONS.strengths}</span>
      <h3>${escapeHtml(title)}</h3>
      <span class="section-rule section-rule-right" aria-hidden="true"></span>
    </div>
    <div class="resume-section-content">${contentHtml}</div>
  </section>`;
}

function previewPaperHtml(content, fallbackProfile) {
  const c = normalizeClientProfileLoose(content);
  const b = c.basic;
  const contact = [b.phone, b.email, b.location].filter(Boolean);
  const skills = c.skills;
  const items = c.items;
  const empty = !b.name && !b.title && !b.summary && !skills.length && !items.length && !contact.length;
  const layout = normalizeLayout(c.layout);
  const style = `--resume-font-size:${layout.fontSize}pt;--resume-line-height:${layout.lineHeight};--resume-margin:${layout.marginMm}mm;`;

  if (empty) {
    return `<div class="resume-paper resume-paper-empty" style="${style}">
      <div class="empty">
        <p>简历预览为空</p>
        <p class="muted">填写个人经历库，或新建 / 选择一份简历版本后，这里会实时生成 A4 预览。</p>
      </div>
    </div>`;
  }

  const fallbackPhoto = normalizePhoto(fallbackProfile && fallbackProfile.basic && fallbackProfile.basic.photo);
  const photo = normalizePhoto(b.photo) || fallbackPhoto || DEFAULT_PROFILE_PHOTO;
  const contacts = [
    ['▣', '联系电话：', normalizeResumeSpacing(b.phone || '').trim()],
    ['✉', '电子邮箱：', normalizeResumeSpacing(b.email || '').trim()],
    ['⌖', '所在地：', normalizeResumeSpacing(b.location || '').trim()],
  ].filter(([, , value]) => value);
  const contactHtml = contacts.length
    ? `<div class="resume-contact">${contacts.map(([icon, label, value]) => `<span><i>${icon}</i>${escapeHtml(label)}${escapeHtml(value)}</span>`).join('')}</div>`
    : '';

  const summaryLines = [];
  for (const line of String(b.summary || '').split(/\r?\n/)) {
    const t = normalizeResumeSpacing(line).trim();
    if (t) summaryLines.push(t);
  }
  const summaryHtml = summaryLines.length
    ? resumeSectionHtml('strengths', '个人简介', summaryLines.map((line) => `<div class="resume-summary-line"><span>${markedInlineHtml(line)}</span></div>`).join(''))
    : '';

  const cleanSkills = skills.map((s) => normalizeResumeSpacing(s).trim()).filter(Boolean);
  const skillsHtml = cleanSkills.length
    ? resumeSectionHtml('skills', '专业技能', `<div class="resume-skill-line"><strong>技能清单</strong><span class="resume-skill-tags">${cleanSkills.map((s) => `<span class="resume-skill-tag">${escapeHtml(s)}</span>`).join('')}</span></div>`)
    : '';

  const groups = [
    { type: 'education', title: '教育背景', icon: 'education' },
    { type: 'experience', title: '工作 / 实习经历', icon: 'work' },
    { type: 'project', title: '项目经历', icon: 'projects' },
  ];
  const groupsHtml = groups.map((g) => {
    const list = items.filter((it) => it.type === g.type);
    if (!list.length) return '';
    return resumeSectionHtml(g.icon, g.title, list.map((it) => resumeEntryHtml(it)).join(''));
  }).join('');

  return `<div class="resume-paper" style="${style}">
    <header class="resume-header">
      <div class="name-panel">
        <h1>${escapeHtml(normalizeResumeSpacing(b.name || '你的姓名'))}</h1>
        ${b.title ? `<p>${escapeHtml(normalizeResumeSpacing(b.title))}</p>` : ''}
      </div>
      <div class="header-assets">
        <div class="resume-photo-frame"><img class="resume-photo" src="${escapeHtml(photo)}" alt="个人证件照"></div>
      </div>
    </header>
    ${contactHtml}
    ${summaryHtml}
    ${skillsHtml}
    ${groupsHtml}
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
    items: (Array.isArray(p.items) ? p.items : []).filter((it) => it && typeof it === 'object').map((it) => ({
      type: ['education', 'experience', 'project'].includes(it.type) ? it.type : 'experience',
      title: String(it.title || ''),
      org: String(it.org || ''),
      role: String(it.role || ''),
      start: String(it.start || ''),
      end: String(it.end || ''),
      bullets: Array.isArray(it.bullets) ? it.bullets.map(String).filter((s) => s.trim()) : splitLines(it.bullets),
      tags: Array.isArray(it.tags) ? it.tags.map(String) : splitList(it.tags),
    })),
    layout: normalizeLayout(p.layout),
  };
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

    const initial = ctx.getState() || {};
    let draft = normalizeClientProfile(initial.profile || {});
    let selectedId = null;
    let editorDraft = null;
    let editorName = '';
    let optimizeResult = null;
    let optimizeLoading = false;
    let optimizeBusy = false;
    let uploadBusy = false;
    let pasteBusy = false;
    let photoBusy = false;
    let layoutRaf = 0;
    let editorBaseline = null;

    // 从 ?id= 参数打开指定简历
    const paramId = ctx.params && ctx.params.get ? ctx.params.get('id') : null;
    if (paramId) {
      const target = (initial.resumes || []).find((r) => r.id === paramId);
      if (target) {
        selectedId = target.id;
        editorDraft = normalizeClientProfile(target.content);
        editorName = target.name || '未命名简历';
      }
    }

    const q = (sel) => container.querySelector(sel);

    const getResumes = () => (ctx.getState() && ctx.getState().resumes) || [];
    const getJobs = () => (ctx.getState() && ctx.getState().jobs) || [];
    const getSelectedResume = () => getResumes().find((r) => r.id === selectedId) || null;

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
          syncProfilePhotoUi();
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
        syncProfilePhotoUi();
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
      const mapping = [
        ['fontSize', '[data-testid="layout-font-size"]', '[data-testid="layout-font-size-value"]'],
        ['lineHeight', '[data-testid="layout-line-height"]', '[data-testid="layout-line-height-value"]'],
        ['marginMm', '[data-testid="layout-margin"]', '[data-testid="layout-margin-value"]'],
      ];
      for (const [key, inputSel, valueSel] of mapping) {
        const input = q(inputSel);
        const valueEl = q(valueSel);
        if (input) input.value = String(l[key]);
        if (valueEl) valueEl.textContent = String(l[key]);
      }
    }

    function applyLayoutChange(key, rawValue) {
      const limits = LAYOUT_LIMITS[key];
      if (!limits) return;
      const target = currentLayoutTarget();
      const next = normalizeLayout({ ...normalizeLayout(target.layout), [key]: Number(rawValue) });
      target.layout = next;
      const idSuffix = key === 'fontSize' ? 'font-size' : key === 'lineHeight' ? 'line-height' : 'margin';
      const valueEl = q(`[data-testid="layout-${idSuffix}-value"]`);
      if (valueEl) valueEl.textContent = String(next[key]);
      const input = q(`[data-testid="layout-${idSuffix}"]`);
      if (input) input.value = String(next[key]);
      updatePreview();
    }

    function resetLayout() {
      const target = currentLayoutTarget();
      target.layout = { ...DEFAULT_LAYOUT };
      syncLayoutControls();
      updatePreview();
    }

    /* ------------------------- 编辑器状态 / 重点强调 ------------------------- */
    function editorSnapshot() {
      if (!editorDraft) return '';
      return JSON.stringify({
        name: String(editorName || ''),
        content: normalizeClientProfile(editorDraft),
      });
    }

    function updateEditorDirtyStatus() {
      const el = q('[data-testid="resume-dirty-status"]');
      if (!el) return;
      if (!editorDraft) {
        el.textContent = '已保存';
        el.classList.remove('is-dirty');
        el.dataset.dirty = 'false';
        return;
      }
      const dirty = editorBaseline !== null && editorSnapshot() !== editorBaseline;
      el.textContent = dirty ? '有未保存修改' : '已保存';
      el.classList.toggle('is-dirty', dirty);
      el.dataset.dirty = dirty ? 'true' : 'false';
    }

    function setEditorBaseline() {
      editorBaseline = editorDraft ? editorSnapshot() : null;
      updateEditorDirtyStatus();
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
        nextValue = text.slice(0, active.fullStart) + text.slice(active.innerStart, active.innerEnd) + text.slice(active.fullEnd);
        nextStart = active.fullStart;
        nextEnd = active.fullEnd - 4;
        statusMsg = '已取消所选重点的加粗＋下划线。';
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
    function basicFieldsHtml() {
      const b = draft.basic || {};
      return `
        <div class="form-section">
          <h4 class="form-section-title">基本信息</h4>
          <div class="form-grid">
            <label class="field"><span class="label">姓名</span><input class="input" data-bind="basic.name" value="${escapeHtml(b.name)}" placeholder="如：林小满" autocomplete="off"></label>
            <label class="field"><span class="label">求职方向 / 当前职位</span><input class="input" data-bind="basic.title" value="${escapeHtml(b.title)}" placeholder="如：前端开发工程师" autocomplete="off"></label>
            <label class="field"><span class="label">邮箱</span><input class="input" type="email" data-bind="basic.email" value="${escapeHtml(b.email)}" placeholder="name@example.com" autocomplete="off"></label>
            <label class="field"><span class="label">手机</span><input class="input" data-bind="basic.phone" value="${escapeHtml(b.phone)}" placeholder="如：138-0000-0000" autocomplete="off"></label>
            <label class="field"><span class="label">所在城市</span><input class="input" data-bind="basic.location" value="${escapeHtml(b.location)}" placeholder="如：杭州" autocomplete="off"></label>
            <label class="field field-full"><span class="label">个人简介 / 摘要</span><textarea class="textarea" rows="3" data-bind="basic.summary" placeholder="用 1-3 句话概括你的经验、优势与求职方向">${escapeHtml(b.summary)}</textarea></label>
          </div>
          ${profilePhotoBlockHtml()}
        </div>
        <div class="form-section">
          <h4 class="form-section-title">专业技能</h4>
          <label class="field"><span class="label">技能（用逗号、顿号或换行分隔）</span><textarea class="textarea" rows="2" data-bind="skills" placeholder="如：JavaScript, React, TypeScript, 性能优化">${escapeHtml((draft.skills || []).join('，'))}</textarea></label>
        </div>`;
    }

    function profileItemHtml(item, idx) {
      return `<div class="profile-item" data-index="${idx}">
        <div class="profile-item-head">
          <div class="row">
            <span class="badge badge-primary">${escapeHtml(ITEM_TYPE_LABELS[item.type] || '经历')}</span>
            <select class="select select-sm" data-bind="item.type" data-index="${idx}" aria-label="条目类型">
              <option value="education" ${item.type === 'education' ? 'selected' : ''}>教育</option>
              <option value="experience" ${item.type === 'experience' ? 'selected' : ''}>工作 / 实习</option>
              <option value="project" ${item.type === 'project' ? 'selected' : ''}>项目</option>
            </select>
          </div>
          <button type="button" class="btn btn-ghost btn-sm btn-icon" data-action="remove-item" data-index="${idx}" aria-label="删除该经历条目" title="删除该条目">${icons.trash}</button>
        </div>
        <div class="form-grid">
          <label class="field"><span class="label">标题 / 岗位 / 项目名</span><input class="input" data-bind="item.title" data-index="${idx}" value="${escapeHtml(item.title)}" placeholder="如：前端开发工程师 / 星云数据看板"></label>
          <label class="field"><span class="label">公司 / 学校 / 组织</span><input class="input" data-bind="item.org" data-index="${idx}" value="${escapeHtml(item.org)}" placeholder="如：星河科技有限公司"></label>
          <label class="field"><span class="label">角色 / 专业</span><input class="input" data-bind="item.role" data-index="${idx}" value="${escapeHtml(item.role)}" placeholder="如：核心开发 / 计算机科学与技术（本科）"></label>
          <div class="field-row">
            <label class="field"><span class="label">开始时间</span><input class="input" data-bind="item.start" data-index="${idx}" value="${escapeHtml(item.start)}" placeholder="2022-07"></label>
            <label class="field"><span class="label">结束时间</span><input class="input" data-bind="item.end" data-index="${idx}" value="${escapeHtml(item.end)}" placeholder="至今"></label>
          </div>
          <label class="field field-full"><span class="label">要点（每行一条，建议写清动作、数字与结果）</span><textarea class="textarea" rows="3" data-bind="item.bullets" data-index="${idx}" placeholder="每行一条要点">${escapeHtml((item.bullets || []).join('\n'))}</textarea></label>
          <label class="field field-full"><span class="label">标签（逗号分隔）</span><input class="input" data-bind="item.tags" data-index="${idx}" value="${escapeHtml((item.tags || []).join('，'))}" placeholder="如：React，性能优化"></label>
        </div>
      </div>`;
    }

    function profileItemsHtml() {
      if (!draft.items.length) {
        return `<div class="empty">
          <p>还没有经历条目</p>
          <p class="muted">点击上方「+ 教育 / + 工作实习 / + 项目」添加，或在上方上传已有简历 / 粘贴简历文本一键解析。</p>
        </div>`;
      }
      return draft.items.map((it, idx) => profileItemHtml(it, idx)).join('');
    }

    function profileFieldsHtml() {
      return `${basicFieldsHtml()}
        <div class="form-section">
          <div class="card-head">
            <h4 class="form-section-title">经历条目（教育 / 工作实习 / 项目）</h4>
            <div class="row">
              <button type="button" class="btn btn-ghost btn-sm" data-action="add-item" data-type="education" data-testid="profile-add-item">${icons.plus} 教育</button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="add-item" data-type="experience">${icons.plus} 工作 / 实习</button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="add-item" data-type="project">${icons.plus} 项目</button>
            </div>
          </div>
          <div class="profile-items" id="profile-items">${profileItemsHtml()}</div>
        </div>`;
    }

    /* ------------------------- 简历列表 HTML ------------------------- */
    function resumeListHtml() {
      const resumes = getResumes();
      if (!resumes.length) {
        return `<div class="empty">
          <div class="empty-icon" aria-hidden="true">${icons.resume}</div>
          <p>还没有简历版本</p>
          <p class="muted">点击右上角「新建主简历」，从个人经历库生成第一份主简历；之后可以再做 AI 优化或按岗位定制。</p>
        </div>`;
      }
      const jobs = getJobs();
      return `<div class="resume-items">${resumes.map((r) => {
        const job = r.jobId ? jobs.find((j) => j.id === r.jobId) : null;
        const selected = r.id === selectedId;
        const updated = r.updatedAt || r.createdAt;
        return `<button type="button" class="resume-item ${selected ? 'selected' : ''}" data-testid="resume-item" data-action="select-resume" data-id="${escapeHtml(r.id)}" aria-pressed="${selected}">
          <span class="resume-item-main">
            <span class="resume-item-title">
              <span class="resume-item-name">${escapeHtml(r.name || '未命名简历')}</span>
              <span class="badge badge-${KIND_BADGE[r.kind] || 'muted'}">${escapeHtml(KIND_LABELS[r.kind] || r.kind || '简历')}</span>
              ${selected ? '<span class="badge badge-info">当前编辑</span>' : ''}
            </span>
            <span class="resume-item-meta">
              ${job ? `<span class="resume-job">${icons.jobs}<span>${escapeHtml(job.company || '岗位')} · ${escapeHtml(job.title || '')}</span></span>` : '<span class="muted">未关联岗位</span>'}
              <span class="resume-updated">更新于 ${escapeHtml(fmtDate(updated, true))}${updated ? `（${escapeHtml(formatRelative(updated))}）` : ''}</span>
            </span>
          </span>
          <span class="resume-item-go">${icons.edit}<span>编辑</span></span>
        </button>`;
      }).join('')}</div>`;
    }

    /* ------------------------- 编辑器 HTML ------------------------- */
    function editorItemHtml(item, idx) {
      return `<div class="editor-item" data-index="${idx}">
        <div class="editor-item-head">
          <div class="row">
            <span class="badge badge-primary">${escapeHtml(ITEM_TYPE_LABELS[item.type] || '经历')}</span>
            <select class="select select-sm" data-bind="edit.item.type" data-index="${idx}" aria-label="条目类型">
              <option value="education" ${item.type === 'education' ? 'selected' : ''}>教育</option>
              <option value="experience" ${item.type === 'experience' ? 'selected' : ''}>工作 / 实习</option>
              <option value="project" ${item.type === 'project' ? 'selected' : ''}>项目</option>
            </select>
          </div>
          <button type="button" class="btn btn-ghost btn-sm btn-icon" data-action="editor-remove-item" data-index="${idx}" aria-label="删除该条目" title="删除该条目">${icons.trash}</button>
        </div>
        <div class="form-grid">
          <label class="field"><span class="label">标题 / 岗位 / 项目名</span><input class="input" data-bind="edit.item.title" data-index="${idx}" value="${escapeHtml(item.title)}"></label>
          <label class="field"><span class="label">公司 / 学校 / 组织</span><input class="input" data-bind="edit.item.org" data-index="${idx}" value="${escapeHtml(item.org)}"></label>
          <label class="field"><span class="label">角色 / 专业</span><input class="input" data-bind="edit.item.role" data-index="${idx}" value="${escapeHtml(item.role)}"></label>
          <div class="field-row">
            <label class="field"><span class="label">开始时间</span><input class="input" data-bind="edit.item.start" data-index="${idx}" value="${escapeHtml(item.start)}"></label>
            <label class="field"><span class="label">结束时间</span><input class="input" data-bind="edit.item.end" data-index="${idx}" value="${escapeHtml(item.end)}"></label>
          </div>
          <div class="field field-full">
            <div class="field-label-row">
              <span class="label">要点（每行一条；选中文字可设为重点）</span>
              <button type="button" class="btn btn-ghost btn-sm emphasis-toggle" data-action="resume-emphasis-toggle" data-testid="resume-emphasis-toggle" data-emphasis-for="edit-bullets-${idx}">${icons.sparkles} 重点强调</button>
            </div>
            <textarea class="textarea" id="edit-bullets-${idx}" rows="3" data-bind="edit.item.bullets" data-index="${idx}" data-testid="resume-item-bullets">${escapeHtml((item.bullets || []).join('\n'))}</textarea>
          </div>
          <label class="field field-full"><span class="label">标签（逗号分隔）</span><input class="input" data-bind="edit.item.tags" data-index="${idx}" value="${escapeHtml((item.tags || []).join('，'))}"></label>
        </div>
      </div>`;
    }

    function editorHtml() {
      const resume = getSelectedResume();
      const c = editorDraft;
      const job = resume && resume.jobId ? getJobs().find((j) => j.id === resume.jobId) : null;
      return `<div class="editor-inner" data-testid="resume-editor">
        <div class="card-head">
          <div>
            <h3 class="section-title">编辑简历</h3>
            <p class="muted">${resume ? `${escapeHtml(KIND_LABELS[resume.kind] || '简历')}${job ? ` · 关联岗位：${escapeHtml(job.company || '')} ${escapeHtml(job.title || '')}` : ''}${resume.updatedAt ? ` · 上次更新 ${escapeHtml(fmtDate(resume.updatedAt, true))}` : ''}` : '编辑内容'}</p>
          </div>
          <div class="row editor-actions">
            <span class="editor-dirty-status" data-testid="resume-dirty-status" id="resume-dirty-status" role="status" aria-live="polite">已保存</span>
            <button type="button" class="btn btn-primary" data-action="resume-save" data-testid="resume-save">${icons.save} 保存简历</button>
            <button type="button" class="btn btn-danger" data-action="resume-delete" data-testid="resume-delete">${icons.trash} 删除</button>
            <button type="button" class="btn btn-ghost" data-action="close-editor">收起</button>
          </div>
        </div>
        <div class="editor-top">
          <label class="field"><span class="label">简历名称</span><input class="input" data-testid="resume-name" data-bind="edit.name" value="${escapeHtml(editorName)}" placeholder="如：主简历 / 云杉科技定制版" autocomplete="off"></label>
        </div>
        <p class="emphasis-status" data-testid="emphasis-status" id="emphasis-status" role="status" aria-live="polite">直接修改下方文字即可实时预览；在摘要或要点中选中一段文字后点击「重点强调」，可加粗＋下划线，再次点击可取消。</p>
        <div class="resume-content" data-testid="resume-content">
          ${editorPhotoBlockHtml()}
          <div class="form-section">
            <h4 class="form-section-title">基本信息</h4>
            <div class="form-grid">
              <label class="field"><span class="label">姓名</span><input class="input" data-testid="resume-basic-name" data-bind="edit.basic.name" value="${escapeHtml(c.basic.name || '')}" autocomplete="off"></label>
              <label class="field"><span class="label">求职方向 / 当前职位</span><input class="input" data-testid="resume-basic-title" data-bind="edit.basic.title" value="${escapeHtml(c.basic.title || '')}" autocomplete="off"></label>
              <label class="field"><span class="label">邮箱</span><input class="input" type="email" data-testid="resume-basic-email" data-bind="edit.basic.email" value="${escapeHtml(c.basic.email || '')}" autocomplete="off"></label>
              <label class="field"><span class="label">手机</span><input class="input" data-testid="resume-basic-phone" data-bind="edit.basic.phone" value="${escapeHtml(c.basic.phone || '')}" autocomplete="off"></label>
              <label class="field"><span class="label">所在城市</span><input class="input" data-testid="resume-basic-location" data-bind="edit.basic.location" value="${escapeHtml(c.basic.location || '')}" autocomplete="off"></label>
            </div>
          </div>
          <div class="form-section">
            <h4 class="form-section-title">个人简介</h4>
            <div class="field field-full">
              <div class="field-label-row">
                <span class="label">摘要（选中文字可设为重点）</span>
                <button type="button" class="btn btn-ghost btn-sm emphasis-toggle" data-action="resume-emphasis-toggle" data-testid="resume-emphasis-toggle" data-emphasis-for="edit-basic-summary">${icons.sparkles} 重点强调</button>
              </div>
              <textarea class="textarea" id="edit-basic-summary" rows="3" data-bind="edit.basic.summary" data-testid="resume-summary" placeholder="用 1-2 句话概括你的优势与求职方向">${escapeHtml(c.basic.summary || '')}</textarea>
            </div>
          </div>
          <div class="form-section">
            <h4 class="form-section-title">专业技能</h4>
            <label class="field"><span class="label">技能（逗号、顿号或换行分隔）</span><textarea class="textarea" rows="2" data-bind="edit.skills" data-testid="resume-skills">${escapeHtml((c.skills || []).join('，'))}</textarea></label>
          </div>
          <div class="form-section">
            <div class="card-head">
              <h4 class="form-section-title">经历条目</h4>
              <button type="button" class="btn btn-ghost btn-sm" data-action="editor-add-item">${icons.plus} 添加条目</button>
            </div>
            ${(c.items || []).length ? c.items.map((it, idx) => editorItemHtml(it, idx)).join('') : '<div class="empty"><p>该简历暂无经历条目</p><p class="muted">可点击「添加条目」，或关闭编辑器后从经历库重新新建主简历。</p></div>'}
          </div>
        </div>
      </div>`;
    }

    /* ------------------------- 渲染函数 ------------------------- */
    function renderProfileFields() {
      const wrap = q('#profile-fields');
      if (wrap) wrap.innerHTML = profileFieldsHtml();
    }

    function renderProfileItems() {
      const wrap = q('#profile-items');
      if (wrap) wrap.innerHTML = profileItemsHtml();
    }

    function renderList() {
      const wrap = q('#resume-list');
      if (wrap) wrap.innerHTML = resumeListHtml();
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
        return;
      }
      card.hidden = false;
      card.innerHTML = editorHtml();
      if (editorBaseline === null) editorBaseline = editorSnapshot();
      updateOptimizeBaseHint();
      syncLayoutControls();
      updateEditorDirtyStatus();
    }

    function updateOptimizeBaseHint() {
      const hint = q('#optimize-base-hint');
      if (!hint) return;
      if (editorDraft) {
        const r = getSelectedResume();
        hint.textContent = `当前优化对象：${r ? `简历「${editorName || r.name}」` : '编辑中的简历'}${r && r.jobId ? '（将参考关联岗位关键词）' : ''}`;
      } else {
        hint.textContent = '当前优化对象：个人经历库草稿（选择一份简历进入编辑后，可针对该简历优化并替换）';
      }
    }

    function currentPreviewContent() {
      return editorDraft || draft;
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
      if (!paper || !status) return;
      const overflow = paper.scrollHeight > paper.clientHeight + 2;
      status.textContent = overflow ? '内容超出一页，可调小字号/行距或精简内容' : '单页范围内';
      status.classList.toggle('is-overflow', overflow);
    }

    function schedulePreviewLayout() {
      if (layoutRaf) cancelAnimationFrame(layoutRaf);
      layoutRaf = requestAnimationFrame(() => {
        layoutRaf = 0;
        updatePreviewScale();
        updatePageStatus();
      });
    }

    function updatePreview() {
      const wrap = q('#resume-preview');
      if (wrap) wrap.innerHTML = `<div class="resume-preview-stage">${previewPaperHtml(currentPreviewContent(), draft)}</div>`;
      const hint = q('#preview-hint');
      if (hint) {
        hint.textContent = editorDraft
          ? `当前预览：简历「${editorName || '未命名简历'}」${getSelectedResume() ? '（编辑中的修改会实时预览，保存后生效）' : ''}`
          : '当前预览：个人经历库草稿；选择一份简历版本进入编辑后可预览该版本。';
      }
      updateEditorDirtyStatus();
      try { window.dispatchEvent(new Event('jobflow:prepare-print')); } catch { /* ignore */ }
      schedulePreviewLayout();
    }

    function changeHtml(c) {
      const before = c && c.before ? escapeHtml(c.before) : '<span class="muted">（空）</span>';
      const after = c && c.after ? escapeHtml(c.after) : '<span class="muted">（空）</span>';
      return `<div class="change-item">
        <div class="change-item-head">
          <span class="badge badge-primary">${escapeHtml(sectionLabel(c && c.section))}</span>
          ${c && c.reason ? `<span class="change-reason muted">${escapeHtml(c.reason)}</span>` : ''}
        </div>
        <div class="change-cols">
          <div class="change-col change-before">
            <span class="change-tag">优化前</span>
            <div class="change-text">${before}</div>
          </div>
          <div class="change-col change-after">
            <span class="change-tag">优化后</span>
            <div class="change-text">${after}</div>
          </div>
        </div>
      </div>`;
    }

    function renderOptimizeResult() {
      const wrap = q('#optimize-result');
      if (!wrap) return;
      const consBtn = q('[data-testid="btn-optimize-conservative"]');
      const aggrBtn = q('[data-testid="btn-optimize-aggressive"]');
      if (consBtn) consBtn.disabled = optimizeLoading;
      if (aggrBtn) aggrBtn.disabled = optimizeLoading;
      if (optimizeLoading) {
        wrap.innerHTML = `<div class="optimize-loading">${spinner('AI 正在分析简历并生成优化建议，请稍候…')}</div>`;
        return;
      }
      if (!optimizeResult) {
        wrap.innerHTML = `<div class="empty optimize-empty">
          <div class="empty-icon" aria-hidden="true">${icons.sparkles}</div>
          <p>选择「保守优化」或「策略优化」，查看修改前后对比</p>
          <p class="muted">保守优化只规范表述与格式；策略优化会按岗位优先排序、前置匹配技能，并标注需要你补充的量化信息。所有结果都不会编造经历。</p>
        </div>`;
        return;
      }
      const r = optimizeResult;
      const selected = getSelectedResume();
      const modeLabel = r.mode === 'aggressive' ? '策略优化' : '保守优化';
      const changes = Array.isArray(r.changes) ? r.changes : [];
      const content = r.content || {};
      const skills = Array.isArray(content.skills) ? content.skills : [];
      wrap.innerHTML = `
        <div class="optimize-result-head">
          <div>
            <h4 class="optimize-title">${escapeHtml(r.name || '优化结果')}</h4>
            <p class="muted">${modeLabel} · 共 ${changes.length} 处调整 · 仅基于你提供的真实经历</p>
          </div>
          <div class="row">
            <button type="button" class="btn btn-primary" data-action="optimize-save-new" data-testid="optimize-save-new" ${optimizeBusy ? 'disabled' : ''}>${icons.save} 保存为新版本</button>
            <button type="button" class="btn btn-ghost" data-action="optimize-apply" data-testid="optimize-apply" ${(!selected || optimizeBusy) ? 'disabled' : ''} title="${selected ? '用优化结果覆盖当前选中的简历内容' : '请先在上方选择一份简历版本'}">${icons.refresh} 替换当前简历</button>
          </div>
        </div>
        <div class="optimize-preview">
          <p><span class="label-inline">优化后摘要：</span>${escapeHtml((content.basic && content.basic.summary) || '（空）')}</p>
          ${skills.length ? `<p><span class="label-inline">技能顺序：</span>${skills.map((s) => `<span class="badge badge-muted">${escapeHtml(s)}</span>`).join(' ')}</p>` : ''}
        </div>
        ${changes.length
          ? `<div class="change-list">${changes.map(changeHtml).join('')}</div>`
          : '<div class="empty"><p>本次优化未产生可对比的修改，可以直接保存为新版本。</p></div>'}
        ${!selected ? '<p class="muted optimize-tip">提示：在上方「简历版本」中选择一份简历后，可将优化结果直接替换到该简历。</p>' : ''}`;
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

    function applyImportedProfile(profileRaw) {
      const prevPhoto = normalizePhoto(draft.basic && draft.basic.photo);
      const prevLayout = normalizeLayout(draft.layout);
      const raw = profileRaw && typeof profileRaw === 'object' ? profileRaw : {};
      const profile = normalizeClientProfile(profileRaw);
      if (!profile.basic.photo && prevPhoto) profile.basic.photo = prevPhoto;
      if (!raw.layout || typeof raw.layout !== 'object' || Array.isArray(raw.layout)) profile.layout = prevLayout;
      draft = profile;
      renderProfileFields();
      renderProfileItems();
      syncLayoutControls();
      updatePreview();
      updateOptimizeBaseHint();
      return profile;
    }

    function revealProfileForm() {
      const card = q('#profile-card');
      const nameInput = q('#profile-form [data-bind="basic.name"]');
      if (card && card.scrollIntoView) {
        try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* ignore */ }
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
        await ctx.refresh();
        renderProfileFields();
        syncLayoutControls();
        updatePreview();
        toast('个人经历库已保存', 'success');
      } catch (err) {
        toast(err.message || '保存经历库失败', 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
      }
    }

    async function createMasterResume(btn) {
      if (btn && btn.disabled) return;
      if (btn) btn.disabled = true;
      try {
        const content = normalizeClientProfile(draft);
        const res = await api('POST', '/resumes', { name: '主简历', kind: 'master', content });
        await ctx.refresh();
        const created = res && res.resume ? res.resume : getResumes()[getResumes().length - 1];
        if (created) {
          selectedId = created.id;
          editorDraft = normalizeClientProfile(created.content);
          editorName = created.name || '主简历';
          renderList();
          renderEditor();
          updatePreview();
          setEditorBaseline();
          const card = q('#editor-card');
          if (card && card.scrollIntoView) {
            try { card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch { /* ignore */ }
          }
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

    function selectResume(id, { scroll = false } = {}) {
      const r = getResumes().find((x) => x.id === id);
      if (!r) { toast('未找到该简历版本', 'error'); return; }
      selectedId = r.id;
      editorDraft = normalizeClientProfile(r.content);
      editorName = r.name || '未命名简历';
      renderList();
      renderEditor();
      renderOptimizeResult();
      updatePreview();
      setEditorBaseline();
      if (scroll) {
        const card = q('#editor-card');
        if (card && card.scrollIntoView) {
          try { card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch { /* ignore */ }
        }
      }
    }

    function closeEditor() {
      selectedId = null;
      editorDraft = null;
      editorName = '';
      renderList();
      renderEditor();
      renderOptimizeResult();
      updatePreview();
    }

    async function saveResume(btn) {
      if (!selectedId) { toast('请先选择一份简历版本', 'error'); return; }
      if (btn && btn.disabled) return;
      if (btn) btn.disabled = true;
      try {
        const name = String(editorName || '').trim() || '未命名简历';
        const content = normalizeClientProfile(editorDraft);
        await api('PUT', `/resumes/${encodeURIComponent(selectedId)}`, { name, content });
        await ctx.refresh();
        const updated = getSelectedResume();
        if (updated) {
          editorDraft = normalizeClientProfile(updated.content);
          editorName = updated.name || name;
        } else {
          editorDraft = content;
          editorName = name;
        }
        renderList();
        renderEditor();
        renderOptimizeResult();
        updatePreview();
        setEditorBaseline();
        toast('简历已保存', 'success');
      } catch (err) {
        toast(err.message || '保存简历失败', 'error');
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
        selectedId = null;
        editorDraft = null;
        editorName = '';
        renderList();
        renderEditor();
        renderOptimizeResult();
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
        const profile = applyImportedProfile(res && res.profile ? res.profile : res);
        const summary = `已解析：姓名「${profile.basic.name || '未填'}」 · ${profile.skills.length} 项技能 · ${profile.items.length} 段经历`;
        importStatus(summary);
        toast('已解析并填入经历库，请检查内容后点击「保存经历库」', 'success');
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
        if (imported && imported.profile && typeof imported.profile === 'object') {
          // 图片简历：后端已通过图片理解模型直接返回结构化 profile
          profileRaw = imported.profile;
        } else {
          const text = imported && imported.text ? String(imported.text) : '';
          if (!text.trim()) throw new Error('文件内容为空或无法解析');
          const ta = q('#resume-import-text');
          if (ta) ta.value = text;
          uploadStatus(`正在解析「${filename}」…`, { loading: true });
          const res = await api('POST', '/resumes/structure', { text });
          profileRaw = res && res.profile ? res.profile : res;
        }
        applyImportedProfile(profileRaw);
        uploadStatus(`已解析『${filename}』，请核对内容后点击『保存经历库』`, { success: true });
        toast(`已解析『${filename}』并填入经历库，请核对后保存`, 'success');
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

    async function runOptimize(mode) {
      if (optimizeLoading) return;
      const base = normalizeClientProfile(editorDraft || draft);
      const hasContent = base.basic.name || base.basic.summary || base.skills.length || base.items.length;
      if (!hasContent) {
        toast('经历库内容为空，请先填写经历或导入简历后再优化', 'error');
        return;
      }
      optimizeLoading = true;
      optimizeResult = null;
      renderOptimizeResult();
      try {
        const selected = getSelectedResume();
        const res = await api('POST', '/resumes/optimize', {
          profile: base,
          mode,
          ...(selected && selected.jobId ? { jobId: selected.jobId } : {}),
        });
        const rawContent = res && res.content && typeof res.content === 'object' ? res.content : base;
        const normalized = normalizeClientProfile(rawContent);
        const rawPhoto = rawContent.basic ? normalizePhoto(rawContent.basic.photo) : '';
        if (!rawPhoto) normalized.basic.photo = base.basic.photo;
        if (!rawContent.layout || typeof rawContent.layout !== 'object' || Array.isArray(rawContent.layout)) normalized.layout = base.layout;
        optimizeResult = {
          mode,
          name: (res && res.name) || '',
          content: normalized,
          changes: Array.isArray(res && res.changes) ? res.changes : [],
        };
        toast(mode === 'aggressive' ? '策略优化已生成，请查看修改对比' : '保守优化已生成，请查看修改对比', 'success');
      } catch (err) {
        optimizeResult = null;
        toast(err.message || 'AI 优化失败，请稍后重试', 'error');
      } finally {
        optimizeLoading = false;
        renderOptimizeResult();
      }
    }

    async function saveOptimizedAsNew() {
      if (!optimizeResult || optimizeBusy) return;
      optimizeBusy = true;
      renderOptimizeResult();
      try {
        const name = optimizeResult.name || (optimizeResult.mode === 'aggressive' ? '策略优化版简历' : '保守优化版简历');
        const res = await api('POST', '/resumes', {
          name,
          kind: 'optimized',
          content: optimizeResult.content,
          changes: optimizeResult.changes,
          note: optimizeResult.mode === 'aggressive' ? 'AI 策略优化生成' : 'AI 保守优化生成',
        });
        await ctx.refresh();
        const created = res && res.resume;
        if (created) {
          selectedId = created.id;
          editorDraft = normalizeClientProfile(created.content);
          editorName = created.name || name;
        }
        renderList();
        renderEditor();
        updatePreview();
        setEditorBaseline();
        toast('已保存为新的优化版本', 'success');
      } catch (err) {
        toast(err.message || '保存优化版本失败', 'error');
      } finally {
        optimizeBusy = false;
        renderOptimizeResult();
      }
    }

    async function applyOptimizedToCurrent() {
      if (!optimizeResult || optimizeBusy) return;
      const r = getSelectedResume();
      if (!r) { toast('请先在上方选择一份简历版本', 'error'); return; }
      optimizeBusy = true;
      renderOptimizeResult();
      try {
        await api('PUT', `/resumes/${encodeURIComponent(r.id)}`, {
          name: editorName || r.name,
          content: optimizeResult.content,
        });
        await ctx.refresh();
        const updated = getSelectedResume();
        editorDraft = normalizeClientProfile(updated ? updated.content : optimizeResult.content);
        editorName = (updated && updated.name) || editorName;
        renderList();
        renderEditor();
        updatePreview();
        setEditorBaseline();
        toast('已将优化结果替换到当前简历', 'success');
      } catch (err) {
        toast(err.message || '替换当前简历失败', 'error');
      } finally {
        optimizeBusy = false;
        renderOptimizeResult();
      }
    }

    function addProfileItem(type) {
      draft.items.push({ id: uid('item'), type, title: '', org: '', role: '', start: '', end: '', bullets: [], tags: [] });
      renderProfileItems();
      if (!editorDraft) updatePreview();
      const items = container.querySelectorAll('#profile-items .profile-item');
      const last = items[items.length - 1];
      const input = last ? last.querySelector('input[data-bind="item.title"]') : null;
      if (input) input.focus();
    }

    /* ------------------------- 初始渲染 ------------------------- */
    container.innerHTML = `
      <div class="view-page resume-view" data-testid="resume-view">
        <div class="page-header">
          <div>
            <h2 class="page-title">简历中心</h2>
            <p class="page-sub">维护个人经历库，生成主简历、AI 优化版与岗位定制简历；内容只保存在本机，AI 优化只重组真实经历、不编造事实。</p>
          </div>
          <div class="page-actions">
            <button type="button" class="btn btn-primary" data-action="save-profile" data-testid="profile-save">${icons.save} 保存经历库</button>
          </div>
        </div>

        <section class="card upload-card" id="resume-upload-card" data-testid="resume-upload-card">
          <div class="card-head">
            <div>
              <h3 class="section-title">上传已有简历</h3>
              <p class="muted">支持 PDF / Word(.docx) / TXT / Markdown 简历；配置图片理解模型（如 qwen-vl-plus）后支持 JPG/PNG/WebP 截图。文件只在本机解析，不会上传到外部服务器（AI 解析仅发送所需内容）。</p>
            </div>
          </div>
          <div class="resume-dropzone" id="resume-upload-dropzone" data-testid="resume-upload-dropzone" data-action="upload-resume" tabindex="0" aria-label="拖拽简历文件到此处，或点击上传已有简历">
            <div class="resume-dropzone-icon" aria-hidden="true">${icons.upload}</div>
            <div class="resume-dropzone-body">
              <p class="resume-dropzone-title">拖拽简历文件到此处，或点击选择文件</p>
              <p class="muted">支持 PDF / Word(.docx) / TXT / Markdown；配置视觉模型后支持 JPG / PNG / WebP 截图（单个文件不超过 10MB）</p>
            </div>
            <button type="button" class="btn btn-primary" data-action="upload-resume" data-testid="resume-upload-btn">${icons.upload} 上传已有简历</button>
          </div>
          <input type="file" class="resume-upload-input" accept=".pdf,.docx,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp,.gif" data-testid="resume-upload-file" aria-label="选择已有简历文件" hidden>
          <div class="resume-upload-status" data-testid="resume-upload-status" id="resume-upload-status" role="status" aria-live="polite"></div>
          <p class="field-hint muted">解析结果只会填入下方「个人经历库」草稿，请核对内容后点击「保存经历库」；不会自动保存。</p>
        </section>

        <section class="card paste-card" id="paste-import-card">
          <div class="import-panel">
            <h4 class="form-section-title">或粘贴简历文本导入</h4>
            <p class="muted">没有文件或遇到扫描件？可以直接粘贴简历纯文本，AI 会解析成经历库草稿并填入下方表单，确认内容后点击「保存经历库」。</p>
            <label class="field">
              <span class="label">简历纯文本</span>
              <textarea class="textarea" id="resume-import-text" data-testid="resume-import-text" rows="5" placeholder="例如：&#10;林小满&#10;前端开发工程师 · 杭州 · linxiaoman@example.com&#10;个人简介：3 年前端开发经验……&#10;教育背景：江州大学 计算机科学与技术 2018-09 - 2022-06&#10;工作经历：星河科技有限公司 前端开发工程师 2022-07 - 至今&#10;- 负责商家运营后台开发……"></textarea>
            </label>
            <div class="row import-actions">
              <button type="button" class="btn btn-primary" data-action="import-parse" data-testid="resume-import-parse">${icons.sparkles} 解析并填入经历库</button>
              <span class="import-status" id="import-status" role="status" aria-live="polite"></span>
            </div>
            <p class="field-hint muted">文件只在本机解析；演示模式仅支持 .txt / .md 文本上传，也可以直接粘贴文本解析。</p>
          </div>
        </section>

        <section class="card profile-card" id="profile-card">
          <div class="card-head">
            <div>
              <h3 class="section-title">个人经历库</h3>
              <p class="muted">所有简历与 AI 分析的事实来源，请只填写真实经历；带 <code>*</code> 的为建议项。</p>
            </div>
          </div>
          <form class="profile-form" data-testid="profile-form" id="profile-form" novalidate autocomplete="off">
            <div id="profile-fields">${profileFieldsHtml()}</div>
          </form>
        </section>

        <section class="card versions-card">
          <div class="card-head">
            <div>
              <h3 class="section-title">简历版本</h3>
              <p class="muted">主简历来自经历库；优化版与定制版会保留修改记录。点击任意版本即可查看、编辑与预览。</p>
            </div>
            <button type="button" class="btn btn-primary" data-action="resume-new" data-testid="resume-new">${icons.plus} 新建主简历</button>
          </div>
          <div class="resume-list" data-testid="resume-list" id="resume-list">${resumeListHtml()}</div>
        </section>

        <section class="card editor-card" id="editor-card" hidden></section>

        <section class="card preview-card">
          <div class="card-head">
            <div>
              <h3 class="section-title">简历预览</h3>
              <p class="muted" id="preview-hint">当前预览：个人经历库草稿；选择一份简历版本进入编辑后可预览该版本。</p>
            </div>
            <div class="row no-print">
              <button type="button" class="btn btn-primary" data-action="export-pdf" data-testid="resume-export-pdf">${icons.printer} 导出 PDF / 打印</button>
            </div>
          </div>
          <div class="resume-layout-settings no-print" data-testid="layout-settings">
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
            <button type="button" class="btn btn-ghost btn-sm layout-reset" data-action="layout-reset" data-testid="layout-reset">${icons.refresh} 恢复默认</button>
          </div>
          <div class="resume-page-bar no-print">
            <span class="resume-page-status" data-testid="resume-page-status" role="status" aria-live="polite">正在检查排版…</span>
          </div>
          <div class="resume-preview-wrap" data-testid="resume-preview" id="resume-preview"><div class="resume-preview-stage">${previewPaperHtml(currentPreviewContent(), draft)}</div></div>
          <p class="field-hint muted no-print">点击「导出 PDF / 打印」后在浏览器打印对话框中选择「另存为 PDF」；打印样式只输出 A4 简历纸张（单页固定 A4，超出内容会被隐藏，请通过排版设置调整）。</p>
        </section>

        <section class="card optimize-card">
          <div class="card-head">
            <div>
              <h3 class="section-title">AI 简历优化</h3>
              <p class="muted">只重组、强调、改写已有事实；缺失内容用「[建议补充]」标出，绝不编造经历。</p>
            </div>
            <div class="row no-print">
              <button type="button" class="btn btn-ghost" data-action="optimize" data-mode="conservative" data-testid="btn-optimize-conservative">${icons.sparkles} 保守优化</button>
              <button type="button" class="btn btn-primary" data-action="optimize" data-mode="aggressive" data-testid="btn-optimize-aggressive">${icons.sparkles} 策略优化</button>
            </div>
          </div>
          <p class="muted optimize-base-hint" id="optimize-base-hint">当前优化对象：个人经历库草稿</p>
          <div id="optimize-result" class="optimize-result"></div>
        </section>
      </div>`;

    renderEditor();
    renderOptimizeResult();
    updateOptimizeBaseHint();
    syncLayoutControls();
    updatePreview();

    /* ------------------------- 事件绑定 ------------------------- */
    const onClick = (e) => {
      if (e.target && e.target.closest && e.target.closest('input[type="file"]')) return;
      const target = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
      if (!target || !container.contains(target)) return;
      const action = target.dataset.action;
      const idx = target.dataset.index !== undefined ? Number(target.dataset.index) : -1;
      switch (action) {
        case 'save-profile': saveProfile(target); break;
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
            renderProfileItems();
            if (!editorDraft) updatePreview();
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
        case 'layout-reset':
          e.preventDefault();
          resetLayout();
          break;
        case 'resume-new': createMasterResume(target); break;
        case 'select-resume': selectResume(target.dataset.id, { scroll: true }); break;
        case 'close-editor': closeEditor(); break;
        case 'resume-save': saveResume(target); break;
        case 'resume-delete': deleteResume(target); break;
        case 'editor-add-item':
          if (editorDraft) {
            editorDraft.items.push({ id: uid('item'), type: 'experience', title: '', org: '', role: '', start: '', end: '', bullets: [], tags: [] });
            renderEditor();
            updatePreview();
          }
          break;
        case 'editor-remove-item':
          if (editorDraft && idx >= 0 && editorDraft.items[idx]) {
            editorDraft.items.splice(idx, 1);
            renderEditor();
            updatePreview();
          }
          break;
        case 'export-pdf':
          e.preventDefault();
          try {
            // 提前通知外壳把当前预览克隆到打印区域，保证 window.print() 只输出 A4 简历
            try { window.dispatchEvent(new Event('jobflow:prepare-print')); } catch { /* ignore */ }
            window.print();
          } catch { toast('当前浏览器不支持直接打印，请使用浏览器菜单打印', 'error'); }
          break;
        case 'optimize': runOptimize(target.dataset.mode === 'aggressive' ? 'aggressive' : 'conservative'); break;
        case 'optimize-save-new': saveOptimizedAsNew(); break;
        case 'optimize-apply': applyOptimizedToCurrent(); break;
        default: break;
      }
    };

    const onInput = (e) => {
      const t = e.target;
      if (!t || !t.dataset) return;
      if (t.dataset.layoutKey) {
        applyLayoutChange(t.dataset.layoutKey, t.value);
        return;
      }
      const bind = t.dataset.bind;
      if (!bind) return;
      if (bind === 'edit.name') {
        editorName = t.value;
        updateEditorDirtyStatus();
        return;
      }
      if (bind.startsWith('basic.')) {
        draft.basic[bind.slice(6)] = t.value;
        if (!editorDraft) updatePreview();
        return;
      }
      if (bind === 'skills') {
        draft.skills = splitList(t.value);
        if (!editorDraft) updatePreview();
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
        return;
      }
      if (bind.startsWith('edit.')) {
        if (!editorDraft) return;
        if (bind.startsWith('edit.basic.')) {
          const field = bind.slice('edit.basic.'.length);
          if (field === 'photo') return;
          editorDraft.basic[field] = t.value;
          updatePreview();
          return;
        }
        if (bind === 'edit.skills') {
          editorDraft.skills = splitList(t.value);
          updatePreview();
          return;
        }
        if (bind.startsWith('edit.item.')) {
          const field = bind.slice('edit.item.'.length);
          const idx = Number(t.dataset.index);
          const item = editorDraft.items[idx];
          if (!item) return;
          if (field === 'bullets') item.bullets = splitLines(t.value);
          else if (field === 'tags') item.tags = splitList(t.value);
          else if (field === 'type') return;
          else item[field] = t.value;
          updatePreview();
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
      const bind = t.dataset ? t.dataset.bind : '';
      if (bind === 'item.type') {
        const idx = Number(t.dataset.index);
        if (draft.items[idx]) {
          draft.items[idx].type = t.value;
          renderProfileItems();
          if (!editorDraft) updatePreview();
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
      if (e.target && e.target.closest && e.target.closest('[data-testid="resume-emphasis-toggle"]')) e.preventDefault();
    }, { signal });

    const onKeydown = (e) => {
      const t = e.target;
      if (!t || t.getAttribute('data-testid') !== 'resume-upload-dropzone') return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        triggerUploadPicker();
      }
    };
    container.addEventListener('keydown', onKeydown, { signal });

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
    window.addEventListener('resize', () => schedulePreviewLayout(), { signal });

    // 将清理句柄挂在本视图根节点上：即使同视图连续切换路由，也不会误伤新挂载的监听器
    const viewRoot = container.querySelector('.resume-view');
    if (viewRoot) viewRoot._jobflowAbort = abort;
    return undefined;
  },

  unmount() {
    // app.js 会在切换前调用；容器上的监听器通过 AbortController 清理
    if (typeof document === 'undefined') return;
    const rootEl = document.querySelector('.resume-view');
    const controller = rootEl && rootEl._jobflowAbort;
    if (controller) {
      try { controller.abort(); } catch { /* ignore */ }
      rootEl._jobflowAbort = null;
    }
  },
};

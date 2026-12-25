// JobFlow W1 — 简历连续编辑 UI 片段渲染器：按需 AI 面板、上下文浮栏、变化条/折叠差异、恢复/冲突提示、历史快照与锁定图标
import { escapeHtml, fmtDate } from './dom.js';
import { renderCharDiffHtml, SKILL_META } from './resume-ui-ai.js';

export const UI_ICONS = {
  lock: '<svg class="ui-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none"/></svg>',
  unlock: '<svg class="ui-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.6-1.6"/><circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none"/></svg>',
  shield: '<svg class="ui-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 2.5v5.8c0 4.4-2.9 7.6-7 9.2-4.1-1.6-7-4.8-7-9.2V5.5L12 3Z"/><path d="M8.8 12.2l2.1 2.1 4.4-4.5"/></svg>',
  undo: '<svg class="ui-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7L4 11l4 4"/><path d="M4 11h9a5 5 0 0 1 5 5v1"/></svg>',
  redo: '<svg class="ui-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 7l4 4-4 4"/><path d="M20 11h-9a5 5 0 0 0-5 5v1"/></svg>',
  spark: '<svg class="ui-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8l1.8 5.4 5.4 1.8-5.4 1.8L12 17.2l-1.8-5.4L4.8 10l5.4-1.8L12 2.8Z" fill="currentColor" stroke="none"/><path d="M18.5 15.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9.9-2.6Z" fill="currentColor" stroke="none" opacity=".62"/></svg>',
  link: '<svg class="ui-ic" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.3 1.3"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.3-1.3"/></svg>',
  history: '<svg class="ui-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>',
  warn: '<svg class="ui-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 17H3L12 3Z"/><path d="M12 10v4"/><circle cx="12" cy="17" r=".8" fill="currentColor"/></svg>',
};

function shortSectionName(section) {
  const s = String(section || '');
  const map = {
    summary: '个人优势',
    experience: '工作经历',
    project: '项目经历',
    education: '教育经历',
    skills: '专业技能',
    layout: '版式排版',
    links: '作品链接',
    resume: '整份简历',
  };
  return map[s] || s || '正文';
}

/** 自动保存恢复提示条（仅在检测到可恢复/过期未保存草稿时显示） */
export function renderRecoveryBannerHtml(recovery) {
  if (!recovery || recovery.status === 'none' || !recovery.session) return '';
  const isStale = recovery.status === 'stale';
  const updated = recovery.session.updatedAt ? fmtDate(recovery.session.updatedAt, true) : '';
  const lockCount = Array.isArray(recovery.session.locks) ? recovery.session.locks.length : 0;
  return `<div class="draft-recovery-banner${isStale ? ' is-stale' : ''}" data-testid="draft-recovery-banner" data-recovery-status="${escapeHtml(recovery.status)}" role="status">
    <div class="recovery-main">
      ${UI_ICONS.history}
      <span>${isStale
        ? `检测到旧版本的未保存草稿${updated ? `（${escapeHtml(updated)}）` : ''}，原简历已更新，不会自动覆盖当前内容。`
        : `检测到上次未保存草稿${updated ? `（${escapeHtml(updated)}）` : ''}${lockCount ? ` · 含 ${lockCount} 处锁定` : ''}，是否恢复继续编辑？`}</span>
    </div>
    <div class="recovery-actions">
      ${isStale
        ? '<button type="button" class="mini-btn" data-action="recovery-inspect" data-testid="recovery-inspect">查看旧草稿差异</button>'
        : '<button type="button" class="btn btn-primary btn-sm" data-action="recovery-restore" data-testid="recovery-restore">恢复未保存草稿</button>'}
      <button type="button" class="mini-btn danger" data-action="recovery-discard" data-testid="recovery-discard">放弃旧草稿</button>
    </div>
  </div>`;
}

/** 修订号冲突（409 STALE_REVISION）提示条 */
export function renderRevisionConflictHtml(conflict) {
  if (!conflict) return '';
  return `<div class="revision-conflict-banner" data-testid="revision-conflict-banner" role="alert">
    <div class="conflict-main">
      ${UI_ICONS.warn}
      <div>
        <strong>保存冲突（版本已更新）</strong>
        <p>${escapeHtml(conflict.message || '服务端简历版本已更新，当前草稿未覆盖也未丢失。你可以另存为新版本，或刷新查看最新版本。')}${conflict.currentRevision ? `（服务端当前修订 v${escapeHtml(String(conflict.currentRevision))}，本地基线 v${escapeHtml(String(conflict.expectedRevision ?? '?'))}）` : ''}</p>
      </div>
    </div>
    <div class="conflict-actions">
      <button type="button" class="btn btn-primary btn-sm" data-action="conflict-save-new" data-testid="conflict-save-new">另存为新版本</button>
      <button type="button" class="mini-btn" data-action="conflict-refresh" data-testid="conflict-refresh">刷新为最新版本</button>
      <button type="button" class="mini-btn" data-action="conflict-dismiss" data-testid="conflict-dismiss">继续改草稿</button>
    </div>
  </div>`;
}

function suggestionReadableText(s) {
  if (s === null || s === undefined) return '';
  if (typeof s === 'string') return s;
  if (typeof s !== 'object') return String(s);
  return String(s.text || s.message || [s.topic, s.placeholder].filter(Boolean).join('：') || s.why || '').trim();
}

const AI_SECTION_DEFS = [
  ['summary', '个人优势'],
  ['experience', '工作经历'],
  ['project', '项目经历'],
  ['education', '教育经历'],
  ['skills', '专业技能'],
];

function aiSectionOptionsHtml(content, currentSectionId) {
  const src = content && typeof content === 'object' ? content : {};
  const titles = src.sectionTitles && typeof src.sectionTitles === 'object' ? src.sectionTitles : {};
  const list = AI_SECTION_DEFS.map(([id, fallback]) => ({ id, label: titles[id] || fallback }));
  for (const sec of Array.isArray(src.customSections) ? src.customSections : []) {
    if (sec && sec.id) list.push({ id: `custom:${sec.id}`, label: sec.title || sec.id });
  }
  const current = String(currentSectionId || '');
  if (current && !list.some((x) => x.id === current)) list.push({ id: current, label: current.startsWith('custom:') ? current.slice(7) : current });
  return list.map((x) => `<option value="${escapeHtml(x.id)}"${x.id === current ? ' selected' : ''}>${escapeHtml(x.label)}</option>`).join('');
}

function aiItemOptionsHtml(content, currentItemId, currentCustomSectionId) {
  const src = content && typeof content === 'object' ? content : {};
  const typeLabels = { experience: '工作经历', project: '项目经历', education: '教育经历' };
  const list = [];
  for (const it of Array.isArray(src.items) ? src.items : []) {
    if (!it || !it.id) continue;
    const title = String(it.title || it.org || it.role || it.id).trim();
    list.push({ value: it.id, label: `${typeLabels[it.type] || '经历'} · ${title}` });
  }
  for (const sec of Array.isArray(src.customSections) ? src.customSections : []) {
    for (const it of Array.isArray(sec && sec.items) ? sec.items : []) {
      if (!it || !it.id) continue;
      const title = String(it.title || it.org || it.role || it.id).trim();
      list.push({ value: `custom:${sec.id}:${it.id}`, label: `${(sec && sec.title) || '自定义'} · ${title}` });
    }
  }
  const currentValue = currentItemId ? (currentCustomSectionId ? `custom:${currentCustomSectionId}:${currentItemId}` : currentItemId) : '';
  if (!list.length) return '<option value="" selected>暂无经历条目</option>';
  if (currentValue && !list.some((x) => x.value === currentValue)) list.unshift({ value: currentValue, label: currentValue });
  return list.map((x) => `<option value="${escapeHtml(x.value)}"${x.value === currentValue ? ' selected' : ''}>${escapeHtml(x.label)}</option>`).join('');
}

/** 按需展开的紧凑 AI 面板 */
export function renderAiPanelHtml(vm) {
  if (!vm || !vm.open) return '';
  const scopes = [
    ['resume', '整份简历'],
    ['section', '板块'],
    ['item', '单段经历'],
    ['range', '选中文字'],
  ];
  const scopeTabsHtml = scopes.map(([kind, label]) => {
    const active = vm.scopeKind === kind;
    const disabled = kind === 'range' && !vm.hasSelection;
    return `<button type="button" class="ai-scope-btn${active ? ' active' : ''}" data-action="ai-set-scope" data-scope-kind="${kind}" data-testid="ai-scope-${kind}" aria-pressed="${active ? 'true' : 'false'}" ${disabled ? 'disabled title="先在左侧预览或右侧编辑区划选文字"' : ''}>${label}</button>`;
  }).join('');
  const sectionPickerHtml = vm.scopeKind === 'section'
    ? `<label class="ai-scope-picker"><span class="ai-picker-label">板块</span><select class="input ai-select" data-action="ai-pick-section" data-testid="ai-section-select" aria-label="选择 AI 作用板块">${aiSectionOptionsHtml(vm.content, vm.sectionId)}</select></label>`
    : '';
  const itemPickerHtml = vm.scopeKind === 'item'
    ? `<label class="ai-scope-picker"><span class="ai-picker-label">经历</span><select class="input ai-select" data-action="ai-pick-item" data-testid="ai-item-select" aria-label="选择 AI 作用单段经历">${aiItemOptionsHtml(vm.content, vm.itemId, vm.customSectionId)}</select></label>`
    : '';

  const lockState = vm.scopeLockState || { locked: false, hasManual: false, count: 0 };
  const lockBtnLabel = lockState.locked
    ? (lockState.hasManual ? '解除手改保护' : '解除锁定')
    : '锁定当前范围';

  const recsHtml = (vm.recommendations || []).map((rec, idx) => {
    const isPrimary = rec.skillId === vm.primarySkillId || idx === 0;
    const disabled = Boolean(vm.running);
    return `<button type="button" class="ai-rec${isPrimary ? ' recommended' : ''}${rec.readOnly ? ' is-readonly' : ''}" data-action="ai-run-skill" data-skill-id="${escapeHtml(rec.skillId)}" data-testid="ai-rec-${escapeHtml(rec.skillId)}" title="${escapeHtml(rec.reason || rec.name)}" ${disabled ? 'disabled' : ''}>
      ${isPrimary ? '<span class="rec-star" aria-hidden="true">★</span>' : ''}
      <span>${escapeHtml(rec.name)}</span>
    </button>`;
  }).join('');

  const upcomingHtml = (vm.upcoming || []).map((u) => (
    `<span class="ai-upcoming-tag" data-testid="ai-upcoming-${escapeHtml(u.skillId)}" title="${escapeHtml(u.reason || '本轮先整理，暂不启用')}">${escapeHtml(u.name || '价值挖掘（整理中）')}</span>`
  )).join('');

  const memory = vm.scopeLastRun;
  const memoryHtml = memory
    ? `<span class="ai-scope-memory" data-testid="ai-scope-memory" title="当前范围上次运行记录（范围隔离）">上次：${escapeHtml((SKILL_META[memory.skillId] && SKILL_META[memory.skillId].name) || memory.skillId || 'AI')}${memory.instruction ? ` · ${escapeHtml(memory.instruction.slice(0, 14))}` : ''}</span>`
    : '';

  const sourceTag = vm.lastSource
    ? `<span class="ai-source-chip ${vm.lastSource === 'live' ? 'is-live' : 'is-local'}" data-testid="ai-panel-source">${vm.lastSource === 'live' ? `在线模型${vm.lastModel ? ` · ${escapeHtml(vm.lastModel)}` : ''}` : '本地规则（离线）'}</span>`
    : `<span class="ai-source-chip ${vm.preferOffline ? 'is-local' : 'is-live'}" data-testid="ai-panel-source">${vm.preferOffline ? '本地规则（离线）' : (vm.liveAvailable ? '在线模型通道' : '本地规则（离线）')}</span>`;

  let noticeHtml = '';
  if (vm.running) {
    noticeHtml = `<div class="ai-notice is-loading" data-testid="ai-panel-notice" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <span>正在执行 ${escapeHtml((SKILL_META[vm.runningSkillId] && SKILL_META[vm.runningSkillId].name) || vm.runningSkillId || 'AI')}（${escapeHtml(vm.targetLabel)}）…</span>
      <button type="button" class="notice-link" data-action="ai-cancel-run" data-testid="ai-cancel-run">取消</button>
    </div>`;
  } else if (vm.notice) {
    const n = vm.notice;
    const alts = Array.isArray(n.alternatives) && n.alternatives.length
      ? `<span class="notice-alts">${n.alternatives.map((a) => {
        if (a.action) return `<button type="button" class="notice-link" data-action="${escapeHtml(a.action)}" data-testid="ai-notice-action-${escapeHtml(a.action)}">${escapeHtml(a.label)}</button>`;
        return `<button type="button" class="notice-link" data-action="ai-run-skill" data-skill-id="${escapeHtml(a.skillId)}" data-testid="ai-alt-${escapeHtml(a.skillId)}">${escapeHtml(a.label)}</button>`;
      }).join('')}</span>`
      : '';
    noticeHtml = `<div class="ai-notice is-${escapeHtml(n.type || 'info')}" data-testid="ai-panel-notice" data-notice-type="${escapeHtml(n.type || 'info')}" role="${n.type === 'error' || n.type === 'risk' ? 'alert' : 'status'}">
      <span>${escapeHtml(n.text)}</span>${alts}
    </div>`;
  }
  const suggestionList = Array.isArray(vm.suggestions) ? vm.suggestions.filter((s) => suggestionReadableText(s)) : [];
  const suggestionsBarHtml = suggestionList.length
    ? `<div class="ai-suggestions-bar" data-testid="ai-suggestions-bar">
        <span class="ai-suggestions-text" data-testid="ai-suggestions-summary">有 ${suggestionList.length} 条补充建议：${escapeHtml(suggestionList.slice(0, 2).map(suggestionReadableText).join('；').slice(0, 120))}</span>
        <button type="button" class="notice-link" data-action="ai-open-suggestions" data-testid="ai-open-suggestions">查看 ${suggestionList.length} 条补充建议</button>
      </div>`
    : '';
  const addition = vm.additionDraft && typeof vm.additionDraft === 'object' ? vm.additionDraft : null;
  const additionHtml = addition
    ? `<div class="ai-addition-confirm" data-testid="ai-addition-confirm" role="region" aria-label="确认补充新信息">
        <div class="ai-addition-head">
          <strong>检测到你要向「${escapeHtml(addition.targetLabel || '当前范围')}」补充新信息</strong>
          <p>原文中原本没有，请确认属实后写入草稿；确认后仅进入本次草稿（可撤销），不会改动已保存版本与经历库。</p>
        </div>
        <label class="ai-addition-field">
          <span>拟补充文本（可微调）</span>
          <textarea class="textarea" id="ai-addition-text" data-testid="ai-addition-text" rows="3" maxlength="600">${escapeHtml(addition.text || '')}</textarea>
        </label>
        <div class="ai-addition-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="ai-addition-confirm" data-testid="ai-addition-confirm-btn">确认属实并写入草稿</button>
          <button type="button" class="mini-btn" data-action="ai-addition-cancel" data-testid="ai-addition-cancel">取消</button>
        </div>
      </div>`
    : '';

  return `<div class="ai-panel" id="ai-panel" data-testid="ai-panel" data-scope-kind="${escapeHtml(vm.scopeKind)}" data-scope-key="${escapeHtml(vm.scopeKey || '')}">
    <div class="ai-row ai-scope-row">
      <span class="ai-label">作用范围</span>
      <div class="ai-scope-tabs" role="group" aria-label="AI 改写范围">${scopeTabsHtml}</div>
      ${sectionPickerHtml}${itemPickerHtml}
      <span class="ai-target" data-testid="ai-target-label" title="${escapeHtml(vm.targetLabel)}">${escapeHtml(vm.targetLabel)}</span>
      ${memoryHtml}
      <span class="ai-spacer"></span>
      ${sourceTag}
      <button type="button" class="ai-mini-btn${vm.preferOffline ? ' is-offline-on' : ''}" data-action="ai-toggle-offline" data-testid="ai-toggle-offline" aria-pressed="${vm.preferOffline ? 'true' : 'false'}" title="切换本地离线规则或在线模型">${vm.preferOffline ? '离线模式 ✓' : '切离线规则'}</button>
      <button type="button" class="ai-mini-btn${lockState.locked ? ' is-locked' : ''}" data-action="ai-toggle-scope-lock" data-testid="ai-lock-scope" aria-pressed="${lockState.locked ? 'true' : 'false'}">${lockState.locked ? UI_ICONS.lock : UI_ICONS.unlock} ${lockBtnLabel}</button>
      <button type="button" class="ai-mini-btn ai-close-btn" data-action="ai-panel-close" data-testid="ai-panel-close" aria-label="收起 AI 面板">收起 ✕</button>
    </div>
    <div class="ai-row ai-action-row">
      <span class="ai-label">推荐动作</span>
      <div class="ai-recs" data-testid="ai-recommendations">${recsHtml}${upcomingHtml}</div>
      <div class="ai-input-wrap">
        <input type="text" class="input ai-input" id="ai-instruction-input" data-testid="ai-instruction-input" maxlength="160" value="${escapeHtml(vm.instruction || '')}" placeholder="输入指令（如：精简表达、对齐岗位关键词，不编造事实）" autocomplete="off">
        <button type="button" class="btn btn-primary btn-sm ai-generate-btn" data-action="ai-run-instruction" data-testid="ai-run-instruction" ${vm.running ? 'disabled' : ''}>${UI_ICONS.spark} 执行</button>
      </div>
    </div>
    ${noticeHtml}
    ${suggestionsBarHtml}
    ${additionHtml}
  </div>`;
}

/** 上下文浮栏（仅在顶部 AI 面板收起时显示，避免与顶部面板重复） */
export function renderContextBarHtml(ctxBar) {
  if (!ctxBar || !ctxBar.visible) return '';
  const lockLabel = ctxBar.locked ? (ctxBar.hasManual ? '解除手改保护' : '解锁') : '锁定';
  return `<span class="ctx-label" data-testid="ctx-bar-label" title="${escapeHtml(ctxBar.label)}">${escapeHtml(ctxBar.label)}</span>
    <button type="button" class="ctx-btn ctx-ai" data-action="ctx-open-ai" data-testid="ctx-open-ai">${UI_ICONS.spark} AI 优化</button>
    <button type="button" class="ctx-btn${ctxBar.locked ? ' is-locked' : ''}" data-action="ctx-toggle-lock" data-testid="ctx-toggle-lock">${ctxBar.locked ? UI_ICONS.lock : UI_ICONS.unlock} ${lockLabel}</button>
    <button type="button" class="ctx-btn ctx-close" data-action="ctx-close" aria-label="关闭浮栏">✕</button>`;
}

/** 草稿变化条 + 折叠差异面板 */
export function renderChangeAndDiffHtml(vm) {
  if (!vm || !vm.visible) return { barHtml: '', diffHtml: '' };
  const undoCount = vm.undoCount || 0;
  const redoCount = vm.redoCount || 0;
  const lockCount = vm.lockCount || 0;
  const manualLockCount = vm.manualLockCount || 0;
  const hasLast = Boolean(vm.lastRun && (vm.lastRun.changed || (vm.lastRun.diff && vm.lastRun.diff.length) || (vm.lastRun.suggestions && vm.lastRun.suggestions.length)));

  let summaryText = '';
  let iconHtml = UI_ICONS.spark;
  if (vm.lastRun && vm.lastRun.changed) {
    const sk = (SKILL_META[vm.lastRun.skillId] && SKILL_META[vm.lastRun.skillId].name) || vm.lastRun.skillId || 'AI';
    const src = vm.lastRun.offline ? '本地规则' : '在线模型';
    const skipTxt = vm.lastRun.skippedLocked && vm.lastRun.skippedLocked.length ? ` · 跳过 ${vm.lastRun.skippedLocked.length} 处锁定` : '';
    const riskTxt = vm.lastRun.risks && vm.lastRun.risks.length ? ` · ${vm.lastRun.risks.length} 条提醒` : '';
    summaryText = `${sk}（${src}）已直接进入草稿 · 改动 ${vm.lastRun.changeCount || 0} 处${skipTxt}${riskTxt}`;
  } else if (vm.dirty) {
    const changeCount = vm.cumulativeDiff && vm.cumulativeDiff.changes ? vm.cumulativeDiff.changes.length : 0;
    summaryText = `${changeCount > 0 ? `草稿已修改（累计 ${changeCount} 处未保存）` : '草稿已修改（未保存）'}${lockCount ? ` · 锁定 ${lockCount} 处` : ''}`;
    iconHtml = UI_ICONS.shield;
  } else {
    summaryText = `草稿与基线一致${lockCount ? ` · 锁定 ${lockCount} 处` : ''}`;
    iconHtml = UI_ICONS.shield;
  }

  const barHtml = `<div class="change-bar" data-testid="draft-change-bar">
    <span class="change-text" data-testid="draft-change-summary">${iconHtml} <span>${escapeHtml(summaryText)}</span></span>
    <span class="change-actions">
      ${manualLockCount ? `<span class="lock-count-pill" data-testid="manual-lock-count" title="手改内容默认受保护，后续 AI 改写将自动跳过">${UI_ICONS.shield} 手改保护 ${manualLockCount}</span>` : ''}
      <button type="button" class="mini-btn" data-action="draft-toggle-diff" data-testid="draft-toggle-diff" aria-expanded="${vm.diffOpen ? 'true' : 'false'}">${vm.diffOpen ? '收起差异' : '查看差异'}</button>
      <button type="button" class="mini-btn" data-action="draft-undo" data-testid="draft-undo" ${undoCount ? '' : 'disabled'}>${UI_ICONS.undo} 撤销${undoCount ? ` (${undoCount})` : ''}</button>
      <button type="button" class="mini-btn" data-action="draft-redo" data-testid="draft-redo" ${redoCount ? '' : 'disabled'}>${UI_ICONS.redo} 重做</button>
      ${vm.dirty ? '<button type="button" class="mini-btn danger" data-action="draft-discard" data-testid="draft-discard">放弃改动</button>' : ''}
      <button type="button" class="mini-btn primary-mini" data-action="save-job-version" data-testid="save-job-version">保存岗位版本</button>
    </span>
  </div>`;

  if (!vm.diffOpen) return { barHtml, diffHtml: '' };

  const activeTab = hasLast && vm.diffTab === 'last' ? 'last' : 'cumulative';
  const tabsHtml = `<div class="diff-tabs">
    ${hasLast ? `<button type="button" class="diff-tab${activeTab === 'last' ? ' active' : ''}" data-action="diff-switch-tab" data-diff-tab="last" data-testid="diff-tab-last">本轮改动</button>` : ''}
    <button type="button" class="diff-tab${activeTab === 'cumulative' ? ' active' : ''}" data-action="diff-switch-tab" data-diff-tab="cumulative" data-testid="diff-tab-cumulative">累计对比（相对原稿）</button>
    ${lockCount ? `<button type="button" class="diff-tab${vm.diffTab === 'locks' ? ' active' : ''}" data-action="diff-switch-tab" data-diff-tab="locks" data-testid="diff-tab-locks">锁定清单 (${lockCount})</button>` : ''}
  </div>`;

  let bodyHtml = '';
  if (vm.diffTab === 'locks' && lockCount) {
    const lockItems = (vm.locks || []).map((lk) => {
      const isManual = lk.origin === 'manual-edit';
      const anchorDesc = lk.label || (lk.anchor && lk.anchor.quote) || (lk.anchor && lk.anchor.targetId) || lk.kind;
      return `<div class="diff-lock-row" data-testid="lock-list-item" data-lock-id="${escapeHtml(lk.id)}">
        <span class="lock-origin-tag ${isManual ? 'is-manual' : 'is-explicit'}">${isManual ? '手改保护' : '显式锁定'}</span>
        <span class="lock-desc">${escapeHtml(String(anchorDesc || lk.kind))}</span>
        <button type="button" class="mini-btn" data-action="unlock-by-id" data-lock-id="${escapeHtml(lk.id)}" data-lock-origin="${escapeHtml(lk.origin || 'explicit')}" data-testid="unlock-lock-${escapeHtml(lk.id)}">解除</button>
      </div>`;
    }).join('');
    bodyHtml = `<div class="diff-summary">以下内容受保护，后续 AI 改写与压缩将自动跳过。解除手改保护前需确认。</div><div class="diff-lock-list">${lockItems}</div>`;
  } else if (activeTab === 'last' && vm.lastRun) {
    const r = vm.lastRun;
    const skipped = Array.isArray(r.skippedLocked) && r.skippedLocked.length
      ? `<div class="diff-skipped" data-testid="diff-skipped-locks">${UI_ICONS.lock} 已自动保留 ${r.skippedLocked.length} 处锁定/手改保护内容，未改动。</div>`
      : '';
    const risks = Array.isArray(r.risks) && r.risks.length
      ? `<div class="diff-risks" data-testid="diff-real-risks">${UI_ICONS.warn} <div>${r.risks.map((rk) => `<div>${escapeHtml(typeof rk === 'string' ? rk : (rk.message || JSON.stringify(rk)))}</div>`).join('')}</div></div>`
      : '';
    const suggestions = Array.isArray(r.suggestions) && r.suggestions.length
      ? `<div class="diff-suggestions" data-testid="diff-suggestions"><strong>建议与缺口（不自动写入正文）：</strong><ul>${r.suggestions.map((s) => `<li>${escapeHtml(suggestionReadableText(s))}</li>`).join('')}</ul></div>`
      : '';
    const items = (r.diff || []).map((c) => {
      const pair = renderCharDiffHtml(c.beforePlain ?? c.before, c.afterPlain ?? c.after);
      return `<div class="diff-item" data-testid="diff-item-last">
        <div class="diff-item-head">
          <strong>${escapeHtml(shortSectionName(c.section))}</strong>
          ${c.reason ? `<span class="diff-reason">${escapeHtml(c.reason)}</span>` : ''}
          ${c.risk && c.risk !== 'none' && c.risk !== 'low' ? `<span class="badge badge-warn">风险：${escapeHtml(c.risk)}</span>` : ''}
        </div>
        <div class="diff-ba">
          <div class="diff-col before"><span class="diff-tag">修改前</span>${pair.beforeHtml}</div>
          <div class="diff-col after"><span class="diff-tag">修改后</span>${pair.afterHtml}</div>
        </div>
      </div>`;
    }).join('');
    bodyHtml = `<div class="diff-summary">${escapeHtml(r.summary || '本轮改动')}${r.offline ? ' · 本地规则（离线）' : ' · 在线模型'}</div>${skipped}${risks}<div class="diff-items">${items || '<div class="diff-empty">本轮没有文本改动。</div>'}</div>${suggestions}`;
  } else {
    const cum = vm.cumulativeDiff || { hasRealChange: false, changes: [], stats: {} };
    const items = (cum.changes || []).map((c) => {
      const pair = renderCharDiffHtml(c.beforePlain ?? c.before, c.afterPlain ?? c.after);
      return `<div class="diff-item" data-testid="diff-item-cumulative">
        <div class="diff-item-head">
          <strong>${escapeHtml(shortSectionName(c.section))}</strong>
          ${c.locked ? '<span class="lock-origin-tag is-manual">受保护</span>' : ''}
          ${c.reason ? `<span class="diff-reason">${escapeHtml(c.reason)}</span>` : ''}
        </div>
        <div class="diff-ba">
          <div class="diff-col before"><span class="diff-tag">原始基线</span>${pair.beforeHtml}</div>
          <div class="diff-col after"><span class="diff-tag">当前草稿</span>${pair.afterHtml}</div>
        </div>
      </div>`;
    }).join('');
    bodyHtml = `<div class="diff-summary">累计对比：当前草稿 vs 进入会话时的原始简历（改写 ${cum.stats?.rewrite || 0} · 重排 ${cum.stats?.reorder || 0}）</div>
      <div class="diff-items">${items || '<div class="diff-empty">当前草稿与原始基线一致，没有实际改动。</div>'}</div>`;
  }

  const diffHtml = `<div class="diff-panel" data-testid="draft-diff-panel">${tabsHtml}<div class="diff-body">${bodyHtml}</div></div>`;
  return { barHtml, diffHtml };
}

/** 版本历史快照折叠面板（resume.history） */
export function renderHistoryPanelHtml(resume, open) {
  const history = resume && Array.isArray(resume.history) ? resume.history : [];
  if (!open) return '';
  if (!history.length) {
    return `<div class="history-panel" data-testid="resume-history-panel">
      <div class="history-head"><strong>历史快照</strong><button type="button" class="mini-btn" data-action="toggle-history-panel">收起</button></div>
      <p class="muted history-empty">暂无保存前历史快照；后续覆盖保存该简历时会自动保留最多 10 条快照。</p>
    </div>`;
  }
  const rows = history.slice().reverse().map((snap, revIdx) => {
    const realIdx = history.length - 1 - revIdx;
    return `<div class="history-row" data-testid="resume-history-item" data-snapshot-id="${escapeHtml(snap.id || String(realIdx))}">
      <div class="history-meta">
        <strong>${escapeHtml(snap.label || '保存前快照')}</strong>
        <span class="muted">${snap.createdAt ? escapeHtml(fmtDate(snap.createdAt, true)) : ''}${snap.reason ? ` · ${escapeHtml(snap.reason)}` : ''}</span>
      </div>
      <button type="button" class="mini-btn" data-action="restore-history-snapshot" data-snapshot-index="${realIdx}" data-testid="restore-snapshot-${realIdx}">恢复到草稿</button>
    </div>`;
  }).join('');
  return `<div class="history-panel" data-testid="resume-history-panel">
    <div class="history-head">
      <strong>历史快照（共 ${history.length} 条，恢复仅写入草稿不直接覆盖服务端）</strong>
      <button type="button" class="mini-btn" data-action="toggle-history-panel">收起</button>
    </div>
    <div class="history-list">${rows}</div>
  </div>`;
}

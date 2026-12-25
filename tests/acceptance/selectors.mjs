// W4 独立验收 UI 定位适配：优先可访问角色/可见交互，回退 data-testid；缺失时明确 PENDING_INTEGRATION（不跳过冒充通过）。
import { PendingIntegrationError } from './support.mjs';

export function byTestId(page, id) {
  return page.locator(`[data-testid="${id}"]`);
}

export function byRoleButton(page, pattern) {
  return page.getByRole('button', { name: pattern });
}

export function byRoleTab(page, pattern) {
  return page.getByRole('tab', { name: pattern });
}

export function byLabel(page, pattern) {
  return page.getByLabel(pattern);
}

export function byText(page, pattern, options = {}) {
  return page.getByText(pattern, options);
}

/**
 * 按候选顺序查找第一个可见定位器；优先 role/name 与可见交互，回退 testid。
 * candidates: [{ kind:'testid'|'role'|'text'|'css'|'label', value, name? }]
 */
export async function findVisible(page, candidates, label, { timeout = 2500 } = {}) {
  const tried = [];
  for (const c of candidates) {
    let loc;
    if (c.kind === 'testid') loc = byTestId(page, c.value);
    else if (c.kind === 'role') loc = page.getByRole(c.role || 'button', { name: c.value });
    else if (c.kind === 'label') loc = page.getByLabel(c.value);
    else if (c.kind === 'text') loc = page.getByText(c.value, { exact: c.exact === true });
    else if (c.kind === 'css') loc = page.locator(c.value);
    else continue;
    tried.push(`${c.kind}:${String(c.value)}`);
    try {
      const first = loc.first();
      await first.waitFor({ state: 'visible', timeout });
      return first;
    } catch { /* try next */ }
  }
  throw new PendingIntegrationError(`UI 未接入/不可见：${label}（尝试 ${tried.join(' | ')}）`);
}

export async function hasAnyVisible(page, candidates, { timeout = 1200 } = {}) {
  try {
    await findVisible(page, candidates, 'probe', { timeout });
    return true;
  } catch {
    return false;
  }
}

export const C = {
  resumeView: [{ kind: 'testid', value: 'resume-view' }, { kind: 'css', value: '.resume-view' }],
  resumeList: [{ kind: 'testid', value: 'resume-list' }],
  resumeItem: [{ kind: 'testid', value: 'resume-item' }],
  resumeEditor: [{ kind: 'testid', value: 'resume-editor' }],
  preview: [{ kind: 'css', value: '#resume-preview' }, { kind: 'testid', value: 'resume-preview' }],
  editorPane: [{ kind: 'css', value: '.resume-inline-editor-pane' }, { kind: 'testid', value: 'resume-inline-editor-pane' }],
  splitToggle: [{ kind: 'testid', value: 'toggle-split-editor' }, { kind: 'role', value: /收起对照编辑|展开对照编辑/ }],
  saveResume: [{ kind: 'testid', value: 'resume-save' }, { kind: 'role', value: /保存简历/ }],
  aiEntry: [
    { kind: 'testid', value: 'ai-panel-toggle' },
    { kind: 'testid', value: 'resume-ai-entry' },
    { kind: 'role', value: /整体优化|AI\s*优化|智能优化|AI\s*助手/ }
  ],
  aiScope: [
    { kind: 'testid', value: 'resume-ai-scope' },
    { kind: 'role', value: 'combobox', name: /范围|作用范围/ }
  ],
  aiInstruction: [
    { kind: 'testid', value: 'ai-instruction-input' },
    { kind: 'testid', value: 'resume-ai-instruction' },
    { kind: 'label', value: /修改要求|指令|想怎么改/ }
  ],
  aiSubmit: [
    { kind: 'testid', value: 'ai-run-instruction' },
    { kind: 'testid', value: 'resume-ai-submit' },
    { kind: 'role', value: /执行|生成|开始优化|应用 AI/ }
  ],
  aiCancel: [
    { kind: 'testid', value: 'ai-cancel-run' },
    { kind: 'testid', value: 'resume-ai-cancel' },
    { kind: 'role', value: /取消/ }
  ],
  aiResult: [
    { kind: 'testid', value: 'draft-change-bar' },
    { kind: 'testid', value: 'resume-ai-result' },
    { kind: 'css', value: '.ai-result, .optimize-result-card' }
  ],
  aiDiff: [{ kind: 'testid', value: 'draft-diff-panel' }, { kind: 'testid', value: 'resume-ai-diff' }],
  aiReason: [{ kind: 'testid', value: 'resume-ai-reason' }],
  aiNoChange: [
    { kind: 'css', value: '[data-testid="ai-panel-notice"][data-notice-type="nochange"]' },
    { kind: 'testid', value: 'resume-ai-nochange' },
    { kind: 'text', value: /没有实际改动|换个方向|改试/ }
  ],
  aiError: [
    { kind: 'css', value: '[data-testid="ai-panel-notice"][data-notice-type="error"], [data-testid="ai-panel-notice"][data-notice-type="risk"]' },
    { kind: 'testid', value: 'resume-ai-error' },
    { kind: 'role', role: 'alert', value: /./ }
  ],
  aiSource: [{ kind: 'testid', value: 'ai-panel-source' }, { kind: 'testid', value: 'resume-ai-source' }],
  lockToggle: [
    { kind: 'testid', value: 'ai-lock-scope' },
    { kind: 'testid', value: 'ctx-toggle-lock' },
    { kind: 'testid', value: 'resume-lock-toggle' },
    { kind: 'role', value: /锁定/ }
  ],
  lockBadge: [
    { kind: 'testid', value: 'manual-lock-count' },
    { kind: 'testid', value: 'resume-lock-badge' },
    { kind: 'css', value: '.line-lock.is-locked, .lock-btn.is-locked' }
  ],
  unlock: [{ kind: 'testid', value: 'resume-unlock' }, { kind: 'role', value: /解除锁定|解锁/ }],
  manualProtected: [
    { kind: 'testid', value: 'manual-lock-count' },
    { kind: 'testid', value: 'resume-manual-protected' },
    { kind: 'css', value: '.line-lock.is-manual-locked, .rich-line.is-manual-locked' }
  ],
  manualUnlock: [{ kind: 'testid', value: 'resume-manual-unlock' }, { kind: 'role', value: /解除.*保护/ }],
  draftRestore: [
    { kind: 'testid', value: 'recovery-restore' },
    { kind: 'testid', value: 'resume-draft-restore' },
    { kind: 'role', value: /恢复.*草稿|恢复未保存/ }
  ],
  draftDiscard: [
    { kind: 'testid', value: 'draft-discard' },
    { kind: 'testid', value: 'recovery-discard' },
    { kind: 'testid', value: 'resume-draft-discard' },
    { kind: 'role', value: /放弃.*草稿|放弃修改|放弃改动/ }
  ],
  undo: [{ kind: 'testid', value: 'draft-undo' }, { kind: 'testid', value: 'resume-undo' }, { kind: 'role', value: /撤销/ }],
  redo: [{ kind: 'testid', value: 'draft-redo' }, { kind: 'testid', value: 'resume-redo' }, { kind: 'role', value: /重做/ }],
  cumulativeDiff: [{ kind: 'testid', value: 'diff-tab-cumulative' }, { kind: 'testid', value: 'resume-cumulative-diff' }],
  links: [
    { kind: 'testid', value: 'manage-all-links-btn' },
    { kind: 'css', value: '[data-action="open-link-editor"]' },
    { kind: 'testid', value: 'resume-links' }
  ],
  linkAdd: [
    { kind: 'testid', value: 'manage-all-links-btn' },
    { kind: 'css', value: '[data-action="open-link-editor"]' },
    { kind: 'testid', value: 'resume-link-add' },
    { kind: 'role', value: /添加链接|新增链接|作品链接|全部链接/ }
  ],
  linkRow: [{ kind: 'testid', value: 'resume-link-row' }],
  linkDelete: [{ kind: 'testid', value: 'resume-link-delete' }, { kind: 'role', value: /删除链接/ }],
  recommendations: [
    { kind: 'testid', value: 'ai-recommendations' },
    { kind: 'testid', value: 'resume-recommendations' }
  ],
  recommendation: [
    { kind: 'css', value: '[data-testid^="ai-rec-"]' },
    { kind: 'testid', value: 'resume-recommendation' }
  ],
  compress: [
    { kind: 'testid', value: 'ai-rec-S06' },
    { kind: 'testid', value: 'page-compress-trigger' },
    { kind: 'testid', value: 'resume-compress' },
    { kind: 'role', value: /排版压缩|压缩/ }
  ],
  pageStatus: [{ kind: 'testid', value: 'resume-page-status' }],
  history: [{ kind: 'testid', value: 'resume-history-toggle' }, { kind: 'testid', value: 'resume-history' }],
  historySnapshot: [{ kind: 'testid', value: 'resume-history-item' }, { kind: 'testid', value: 'resume-history-snapshot' }],
  greetingPaste: [
    { kind: 'testid', value: 'greeting-template-ref-input' },
    { kind: 'testid', value: 'greeting-template-paste' },
    { kind: 'label', value: /粘贴参考|参考话术/ }
  ],
  greetingRecognize: [
    { kind: 'testid', value: 'greeting-template-parse' },
    { kind: 'testid', value: 'greeting-template-recognize' },
    { kind: 'role', value: /识别模板|识别固定/ }
  ],
  greetingPreview: [
    { kind: 'testid', value: 'greeting-template-preview' },
    { kind: 'testid', value: 'greeting-preview' },
    { kind: 'role', value: /预览/ }
  ],
  greetingConfirm: [
    { kind: 'testid', value: 'greeting-template-confirm' },
    { kind: 'testid', value: 'greeting-template-confirm' },
    { kind: 'role', value: /确认生成|确认预览|确认模板/ }
  ],
  greetingSaveDefault: [
    { kind: 'testid', value: 'greeting-template-set-default' },
    { kind: 'testid', value: 'greeting-template-save-default' },
    { kind: 'role', value: /设为默认|保存默认/ }
  ],
  greetingTempAdjust: [{ kind: 'testid', value: 'greeting-template-manual' }, { kind: 'testid', value: 'greeting-template-temp-adjust' }],
  greetingSaveAs: [
    { kind: 'testid', value: 'greeting-template-saveas' },
    { kind: 'testid', value: 'greeting-template-save-as' },
    { kind: 'role', value: /另存.*模板|手改另存/ }
  ],
  greetingRestore: [
    { kind: 'testid', value: 'greeting-template-restore-default' },
    { kind: 'testid', value: 'greeting-template-restore' },
    { kind: 'role', value: /恢复内置默认|恢复默认/ }
  ],
  greetingFormal: [
    { kind: 'testid', value: 'greeting-template-confirm' },
    { kind: 'testid', value: 'greeting-template-direct-generate' },
    { kind: 'testid', value: 'greeting-formal-generate' },
    { kind: 'role', value: /确认生成|正式生成|直接生成/ }
  ],
  greetingText: [{ kind: 'testid', value: 'job-greeting-text' }],
  greetingUndo: [
    { kind: 'testid', value: 'job-greeting-undo-detail' },
    { kind: 'testid', value: 'job-greeting-undo' },
    { kind: 'role', value: /撤销标记|撤销/ }
  ]
};

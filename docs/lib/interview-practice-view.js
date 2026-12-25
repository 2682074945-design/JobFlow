// 模拟面试 P0 · W3 练习/复练视图区块（浏览器 ES module，无 node 依赖）
// 仅负责渲染原题复练入口、尝试模式表单与“仅独立作答”进步对比；交互由 W4 面试页壳绑定。

const ATTEMPT_MODES = ['independent', 'hinted', 'after_example'];
const ATTEMPT_MODE_LABELS = {
  independent: '独立作答',
  hinted: '提示后作答',
  after_example: '看示范后作答'
};
const EVALUATION_STATUS_LABELS = {
  scored: '已评分',
  invalid_answer: '未有效作答',
  not_assessed: '未评估',
  skipped: '已跳过',
  scoring_failed: '评分失败（待评价）'
};

function escapeHtml(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeMode(mode) {
  return ATTEMPT_MODES.includes(mode) ? mode : 'independent';
}

function statusLabel(status) {
  return EVALUATION_STATUS_LABELS[status] || EVALUATION_STATUS_LABELS.not_assessed;
}

function formatScore(score) {
  const n = toNumberOrNull(score);
  return n === null ? '—' : String(Math.round(n * 10) / 10);
}

function formatDelta(delta) {
  const n = toNumberOrNull(delta);
  if (n === null) return '暂无独立作答对比';
  if (n > 0) return `+${formatScore(n)} 分`;
  if (n < 0) return `${formatScore(n)} 分`;
  return '持平';
}

/** 已答题才显示原题复练入口；未作答/不存在返回空串。 */
export function renderPracticeEntry({ interview, questionId } = {}) {
  const itv = isObject(interview) ? interview : {};
  const questions = toArray(itv.questions).filter((q) => q && typeof q === 'object');
  let target = null;
  if (questionId) target = questions.find((q) => q.id === questionId) || null;
  if (!target) target = questions.find((q) => q.answeredAt) || null;
  if (!target || !target.answeredAt) return '';
  const qid = String(target.id || '');
  return `<button type="button" class="btn btn-sm btn-ghost p0-practice-entry" data-testid="practice-entry" data-action="practice-entry" data-interview-id="${escapeHtml(itv.id || '')}" data-question-id="${escapeHtml(qid)}" aria-label="复练此题">复练此题</button>`;
}

/** 尝试模式选择（默认 independent）+ 可选“换一个约束”+ 提示/示范文本占位。 */
export function renderAttemptModeFields({
  questionId = '',
  attemptMode = 'independent',
  constraint = '',
  hintText = '',
  exampleText = ''
} = {}) {
  const mode = normalizeMode(attemptMode);
  const qid = String(questionId || '');
  const selectId = `p0-attempt-mode-${escapeHtml(qid || 'q')}`;
  const options = ATTEMPT_MODES.map(
    (value) =>
      `<option value="${value}" ${mode === value ? 'selected' : ''}>${escapeHtml(ATTEMPT_MODE_LABELS[value])}</option>`
  ).join('');
  const hint = String(hintText || '').trim();
  const example = String(exampleText || '').trim();
  return `<div class="p0-practice-fields" data-testid="attempt-mode" data-question-id="${escapeHtml(qid)}">
    <div class="p0-practice-field">
      <label class="label" for="${selectId}">本次复练方式</label>
      <select id="${selectId}" class="select p0-practice-select" data-testid="attempt-mode-select" data-question-id="${escapeHtml(qid)}">
        ${options}
      </select>
      <p class="p0-practice-note muted">查看提示或示范后作答会标记为“提示后作答/看示范后作答”，不计入独立进步对比。</p>
    </div>
    <div class="p0-practice-field">
      <label class="label" for="${selectId}-constraint">换一个约束（可选）</label>
      <input id="${selectId}-constraint" type="text" class="input p0-practice-input" data-testid="attempt-constraint" data-question-id="${escapeHtml(qid)}" maxlength="200" value="${escapeHtml(constraint)}" placeholder="例如：如果研发资源减半，你会怎么调整？">
    </div>
    <div class="p0-practice-hint ${hint ? '' : 'p0-hidden'}" data-testid="attempt-hint-text">${hint ? `提示：${escapeHtml(hint)}` : ''}</div>
    <div class="p0-practice-example ${example ? '' : 'p0-hidden'}" data-testid="attempt-example-text">${example ? `示范：${escapeHtml(example)}` : ''}</div>
  </div>`;
}

/** 复练会话上的原题只读对照（原题/原回答/原评分，不提前泄露参考示范）。 */
export function renderRetryQuestionPanel({ interview } = {}) {
  const itv = isObject(interview) ? interview : {};
  const rq = isObject(itv.retryQuestion) ? itv.retryQuestion : null;
  if (!rq) return '';
  const evaluation = isObject(rq.evaluation) ? rq.evaluation : null;
  let status = 'not_assessed';
  if (evaluation) {
    if (typeof evaluation.status === 'string' && EVALUATION_STATUS_LABELS[evaluation.status]) status = evaluation.status;
    else if (toNumberOrNull(evaluation.score) !== null) status = 'scored';
  }
  const score = status === 'scored' ? toNumberOrNull(evaluation && evaluation.score) : null;
  const mode = normalizeMode(itv.attemptMode);
  const modeLabel = ATTEMPT_MODE_LABELS[mode];
  const constraint = String(itv.constraint || rq.constraint || '').trim();
  return `<section class="card p0-practice-origin" data-testid="retry-question-panel">
    <div class="p0-practice-origin-head">
      <h3 class="section-title">原题对照</h3>
      <span class="badge badge-muted p0-practice-mode-badge" data-testid="attempt-mode-badge">${escapeHtml(modeLabel)}</span>
    </div>
    <p class="p0-practice-label muted">原题</p>
    <p class="p0-practice-origin-q">${escapeHtml(rq.text || '')}</p>
    ${constraint ? `<p class="p0-practice-constraint" data-testid="retry-constraint">本次约束：${escapeHtml(constraint)}</p>` : ''}
    <p class="p0-practice-label muted">原回答（只读保留，不会被本次复练覆盖）</p>
    <p class="p0-practice-origin-a">${escapeHtml(rq.answer || '（原回答为空）')}</p>
    <p class="p0-practice-origin-score">原评分：<strong>${escapeHtml(statusLabel(status))}</strong>${score !== null ? ` · ${escapeHtml(formatScore(score))} 分` : ''}</p>
  </section>`;
}

function attemptRowHtml(attempt) {
  const mode = normalizeMode(attempt && attempt.attemptMode);
  const modeLabel = ATTEMPT_MODE_LABELS[mode];
  const score = toNumberOrNull(attempt && attempt.score);
  const status = attempt && attempt.status ? String(attempt.status) : 'not_assessed';
  const delta = attempt && attempt.delta;
  const deltaHtml = delta !== undefined && delta !== null ? ` · ${escapeHtml(formatDelta(delta))}` : '';
  return `<li class="p0-practice-attempt" data-attempt-id="${escapeHtml((attempt && (attempt.attemptId || attempt.id)) || '')}" data-mode="${escapeHtml(mode)}">
    <span class="badge ${mode === 'independent' ? 'badge-success' : 'badge-warn'}">${escapeHtml(modeLabel)}</span>
    <span class="p0-practice-attempt-score">${escapeHtml(statusLabel(status))}${score !== null ? ` · ${escapeHtml(formatScore(score))} 分` : ''}${deltaHtml}</span>
  </li>`;
}

/**
 * 进步对比：只使用 independent 尝试；hinted/after_example 明确列为“不计入对比”。
 * 传入 progress（服务端 retry-summary）与 attempts（可选，用于补充展示）。
 */
export function renderAttemptComparison({ progress = null, attempts = [] } = {}) {
  const p = isObject(progress) ? progress : {};
  const baseline = isObject(p.baseline) ? p.baseline : { score: null, status: null };
  const baselineScore = toNumberOrNull(baseline.score);
  const baselineStatus = baseline.status ? String(baseline.status) : baselineScore !== null ? 'scored' : 'not_assessed';
  const independent = toArray(p.independent).filter((item) => item && typeof item === 'object');
  const excluded = toArray(p.excluded).filter((item) => item && typeof item === 'object');
  const allAttempts = toArray(attempts).filter((item) => item && typeof item === 'object');
  const delta = toNumberOrNull(p.delta);

  const independentHtml = independent.length
    ? `<ul class="p0-practice-attempt-list" data-testid="attempt-independent-list">${independent
        .map((item) =>
          attemptRowHtml({
            attemptId: item.attemptId,
            sessionId: item.sessionId,
            attemptMode: 'independent',
            status: item.status || 'scored',
            score: item.score,
            delta: item.delta
          })
        )
        .join('')}</ul>`
    : '<p class="muted p0-practice-empty" data-testid="attempt-independent-empty">暂无独立作答记录，提示后/看示范后作答不计入进步对比。</p>';

  const excludedHtml = excluded.length
    ? `<div class="p0-practice-excluded" data-testid="attempt-excluded">
        <p class="p0-practice-label muted">不计入对比</p>
        <ul class="p0-practice-attempt-list">${excluded
          .map((item) => {
            const mode = normalizeMode(item.mode);
            return `<li class="p0-practice-attempt" data-mode="${escapeHtml(mode)}">
              <span class="badge badge-muted">${escapeHtml(ATTEMPT_MODE_LABELS[mode])}</span>
              <span class="p0-practice-attempt-score">${escapeHtml(item.reason || '不计入独立进步对比')}</span>
            </li>`;
          })
          .join('')}</ul>
      </div>`
    : '';

  const attemptsDetailHtml = allAttempts.length
    ? `<details class="p0-practice-attempts-detail">
        <summary>查看全部复练尝试（${allAttempts.length} 次）</summary>
        <ul class="p0-practice-attempt-list" data-testid="attempt-all-list">${allAttempts
          .map((item) =>
            attemptRowHtml({
              attemptId: item.attemptId || item.id,
              sessionId: item.sessionId,
              attemptMode: item.attemptMode || item.mode,
              status: item.status,
              score: item.score,
              delta: undefined
            })
          )
          .join('')}</ul>
      </details>`
    : '';

  return `<section class="card p0-practice-compare" data-testid="attempt-progress" aria-label="复练进步对比">
    <div class="p0-practice-compare-head">
      <h3 class="section-title">复练进步对比</h3>
      <span class="badge badge-info" data-testid="attempt-progress-label">${escapeHtml(p.label || '仅对比独立作答（未看提示/示范）')}</span>
    </div>
    <div class="p0-practice-baseline" data-testid="attempt-baseline">
      <span class="p0-practice-label muted">原题基线</span>
      <strong>${escapeHtml(statusLabel(baselineStatus))}${baselineScore !== null ? ` · ${escapeHtml(formatScore(baselineScore))} 分` : ''}</strong>
    </div>
    <div class="p0-practice-delta" data-testid="attempt-delta">
      <span class="p0-practice-label muted">独立作答进步</span>
      <strong>${escapeHtml(formatDelta(delta))}</strong>
    </div>
    <div class="p0-practice-independent">
      <p class="p0-practice-label muted">独立作答（计入对比）</p>
      ${independentHtml}
    </div>
    ${excludedHtml}
    ${attemptsDetailHtml}
  </section>`;
}

export default {
  renderPracticeEntry,
  renderAttemptModeFields,
  renderAttemptComparison,
  renderRetryQuestionPanel
};

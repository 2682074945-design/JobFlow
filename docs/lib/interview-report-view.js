// JobFlow 模拟面试 P0 · 可核对报告视图（浏览器 ES module，无 node 依赖）
// 完成度与表现分开；每条评价带原回答引用片段与定位按钮；旧报告标“旧版评分”。
// 设计借鉴：Interview Master (MIT) 证据定位与 coverage/quality 分离；
// Light-Interview (Apache-2.0) 无评分时表现分留空、不补默认值。

const DIMENSIONS = [
  ['content', '内容相关性'],
  ['structure', '逻辑结构'],
  ['evidence', '数据与证据'],
  ['depth', '思考深度'],
  ['clarity', '表达清晰度'],
];

const STATUS_LABELS = {
  scored: '已评分',
  invalid_answer: '未有效作答',
  not_assessed: '未评估',
  skipped: '已跳过',
  scoring_failed: '评分失败（待评价）',
};

const KIND_LABELS = {
  opening: '自我介绍',
  resume: '简历深挖',
  job: '岗位理解',
  behavior: '行为面',
  technical: '专业技能',
  reverse: '反问',
};

const COVERAGE_LABELS = {
  covered: '已覆盖',
  partial: '部分覆盖',
  missing: '未覆盖',
  not_assessed: '未评估',
};

function str(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function truncate(text, max) {
  const s = String(text == null ? '' : text);
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 1))}…`;
}

function clampScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isLegacyReport(report) {
  if (!report || typeof report !== 'object') return true;
  if (report.legacy === true) return true;
  if (!report.version || report.version === 'legacy') return true;
  return false;
}

function statusOf(q) {
  if (!q || typeof q !== 'object') return null;
  if (q.skipped) return 'skipped';
  const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : null;
  if (!ev) return q.answeredAt ? 'not_assessed' : null;
  if (typeof ev.status === 'string' && STATUS_LABELS[ev.status]) return ev.status;
  if (ev.score !== null && ev.score !== undefined && ev.score !== '' && Number.isFinite(Number(ev.score))) return 'scored';
  return 'not_assessed';
}

function bulletList(items, className = '') {
  const list = Array.isArray(items) ? items.map((x) => String(x == null ? '' : x).trim()).filter(Boolean) : [];
  if (!list.length) return '<p class="report-muted">暂无</p>';
  return `<ul class="report-bullets ${className}">${list.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>`;
}

function dimBars(dims) {
  if (!dims || typeof dims !== 'object') return '<p class="report-muted">暂无五维数据</p>';
  const rows = DIMENSIONS.map(([key, label]) => {
    const v = clampScore(dims[key]);
    return `<div class="report-dim-row">
      <span class="report-dim-label">${escapeHtml(label)}</span>
      <span class="report-dim-track" role="img" aria-label="${escapeHtml(label)} ${v} 分"><span class="report-dim-fill" style="width:${v}%"></span></span>
      <span class="report-dim-num">${v}</span>
    </div>`;
  }).join('');
  return `<div class="report-dim-bars">${rows}</div>`;
}

export function renderCompletionHtml(report) {
  const c = report && report.completion;
  if (!c || typeof c !== 'object') return '';
  const cells = [
    ['已作答', `${c.answered ?? 0} / ${c.total ?? 0} 题`],
    ['有效作答', `${c.valid ?? 0} 题`],
    ['已评分（计入表现）', `${c.scored ?? 0} 题`],
    ['待评价', `${c.pending ?? 0} 题`],
    ['未有效作答', `${c.invalid ?? 0} 题`],
    ['已跳过', `${c.skipped ?? 0} 题`],
    ['未评估', `${c.notAssessed ?? 0} 题`],
    ['完成率', `${c.completionRate ?? 0}%`],
  ];
  return `<section class="report-block report-completion" data-testid="report-completion">
    <h4 class="report-block-title">完成度</h4>
    <div class="report-completion-grid">
      ${cells
        .map(
          ([label, value]) =>
            `<div class="report-completion-cell"><span class="report-completion-label">${escapeHtml(label)}</span><strong class="report-completion-value">${escapeHtml(value)}</strong></div>`
        )
        .join('')}
    </div>
  </section>`;
}

export function renderPerformanceHtml(report) {
  const r = report && typeof report === 'object' ? report : {};
  const legacyMode = isLegacyReport(r);
  const perf = r.performance && typeof r.performance === 'object' ? r.performance : {};
  const overall = perf.overallScore !== undefined ? perf.overallScore : r.overallScore;
  const dims = perf.dimensions !== undefined ? perf.dimensions : r.dimensions;
  const hasScore = overall !== null && overall !== undefined && Number.isFinite(Number(overall));
  const scoreHtml = hasScore
    ? `<div class="report-score" data-testid="report-overall-score" data-score="${clampScore(overall)}"><strong>${clampScore(overall)}</strong><span>${legacyMode ? '旧版综合得分' : '综合得分（仅有效且已评分题）'}</span></div>`
    : `<div class="report-score-empty" data-testid="report-overall-score" data-score="null">${legacyMode ? '旧版报告暂无综合得分' : '暂无已评分题目，表现分留空'}</div>`;
  return `<section class="report-block report-performance" data-testid="report-performance">
    <h4 class="report-block-title">表现${legacyMode ? '（旧版评分）' : '（仅有效且已评分题）'}</h4>
    ${scoreHtml}
    ${dimBars(dims)}
  </section>`;
}

export function renderCoverageHtml(report) {
  const coverage = report && Array.isArray(report.coverage) ? report.coverage : [];
  const body = coverage.length
    ? `<ul class="report-coverage-list">${coverage
        .map((item) => {
          const refs = Array.isArray(item.evidenceRefs) ? item.evidenceRefs : [];
          const refHtml = refs.length
            ? `<span class="report-coverage-refs">${refs
                .map((ref) => `「${escapeHtml(truncate(ref.quote, 40))}」`)
                .join(' ')}</span>`
            : '';
          return `<li class="report-coverage-item report-coverage-${escapeHtml(item.status || 'not_assessed')}">
            <span class="report-coverage-req">${escapeHtml(item.requirement)}</span>
            <span class="report-coverage-status">${escapeHtml(COVERAGE_LABELS[item.status] || '未评估')}</span>
            ${refHtml}
          </li>`;
        })
        .join('')}</ul>`
    : '<p class="report-muted">暂无岗位要求覆盖数据</p>';
  return `<section class="report-block report-coverage" data-testid="report-coverage">
    <h4 class="report-block-title">岗位要求覆盖（单列，不计入总分）</h4>
    ${body}
  </section>`;
}

export function renderLegacyNoticeHtml() {
  return `<div class="report-legacy-notice" data-testid="report-legacy-notice">旧版评分：本场使用旧版评分记录，未重新计算完成度与表现分，以下按旧布局展示。</div>`;
}

function evidenceButtons(q, ev) {
  const list = [];
  const seen = new Set();
  const push = (quote, start, end) => {
    const text = str(quote);
    if (!text) return;
    const answer = str(q.answer);
    let s = Number.isInteger(start) ? start : answer.indexOf(text);
    let e = Number.isInteger(end) ? end : s + text.length;
    if (s < 0 || e <= s || answer.slice(s, e) !== text) {
      const idx = answer.indexOf(text);
      if (idx < 0) return;
      s = idx;
      e = idx + text.length;
    }
    const key = `${s}:${e}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ text, start: s, end: e });
  };
  if (Array.isArray(ev.evidence)) {
    for (const item of ev.evidence) {
      if (typeof item === 'string') push(item);
      else if (item && typeof item === 'object') push(item.quote ?? item.text, item.start, item.end);
    }
  }
  if (!list.length) {
    if (ev.quote && typeof ev.quote === 'object') push(ev.quote.text ?? ev.quote.quote, ev.quote.start, ev.quote.end);
    else if (typeof ev.quote === 'string') push(ev.quote);
    else if (ev.quotedPhrase) push(ev.quotedPhrase);
  }
  if (!list.length) return '';
  return `<div class="report-evidence-list">${list
    .map(
      (item) =>
        `<button type="button" class="report-evidence-btn" data-action="locate-answer" data-question-id="${escapeHtml(q.id || '')}" data-start="${item.start}" data-end="${item.end}" data-testid="report-evidence">引用原话：「${escapeHtml(item.text)}」</button>`
    )
    .join('')}</div>`;
}

function coverageList(ev) {
  const coverage = Array.isArray(ev.coverage) ? ev.coverage : [];
  if (!coverage.length) return '';
  return `<div class="report-q-coverage"><span class="report-q-label">岗位要求覆盖</span><ul class="report-coverage-list">${coverage
    .map(
      (c) =>
        `<li class="report-coverage-item report-coverage-${escapeHtml(c.status || 'not_assessed')}"><span class="report-coverage-req">${escapeHtml(c.requirement || '')}</span><span class="report-coverage-status">${escapeHtml(COVERAGE_LABELS[c.status] || '未评估')}</span>${c.quote ? `<span class="report-coverage-refs">「${escapeHtml(truncate(c.quote, 40))}」</span>` : ''}</li>`
    )
    .join('')}</ul></div>`;
}

export function renderPerQuestionHtml(interview) {
  const qs = interview && Array.isArray(interview.questions) ? interview.questions : [];
  const report = interview && interview.report && typeof interview.report === 'object' ? interview.report : null;
  const legacy = isLegacyReport(report);
  const answered = qs.filter((q) => q && (q.answeredAt || (q.answer && q.evaluation)));
  if (!answered.length) {
    return '<div class="empty report-empty">还没有作答记录。提交第一题后，这里会展示你的回答、评分、点评与参考改进回答。</div>';
  }
  return answered
    .map((q) => {
      const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : {};
      const status = statusOf(q) || 'not_assessed';
      const label = STATUS_LABELS[status] || status;
      const num = Number.isInteger(q.index) ? q.index + 1 : 1;
      const answer = str(q.answer);
      const dims = ev.dimensions && typeof ev.dimensions === 'object' ? ev.dimensions : null;
      const scoreHtml =
        status === 'scored'
          ? `<span class="report-q-score">${clampScore(ev.score)} 分</span>`
          : `<span class="report-q-score report-q-score-empty">${status === 'scoring_failed' ? '已作答，未评分（待评价）' : status === 'skipped' ? '已跳过（不计分）' : status === 'invalid_answer' ? '未有效作答（不计分）' : '未评估（不计分）'}</span>`;
      const strengths = Array.isArray(ev.strengths) ? ev.strengths : [];
      const improvements = Array.isArray(ev.improvements) ? ev.improvements : [];
      return `<article class="report-question-item report-status-${escapeHtml(status)}" data-testid="report-question-item" data-question-id="${escapeHtml(q.id || '')}" data-status="${escapeHtml(status)}">
        <header class="report-q-head">
          <div class="report-q-tags">
            <span class="report-badge">第 ${num} 题</span>
            <span class="report-badge report-badge-muted">${escapeHtml(KIND_LABELS[q.kind] || '综合问题')}</span>
            ${q.isFollowUp ? '<span class="report-badge report-badge-warn">追问</span>' : ''}
            <span class="report-badge report-status-badge report-status-${escapeHtml(status)}" data-testid="report-status-${escapeHtml(status)}">${escapeHtml(label)}${legacy && status === 'scored' ? ' · 旧版评分' : ''}</span>
          </div>
          ${scoreHtml}
        </header>
        <div class="report-q-text"><span class="report-q-label">面试官：</span>${escapeHtml(q.text || '')}</div>
        <div class="report-answer-excerpt" data-testid="report-answer-excerpt"><span class="report-q-label">我的回答：</span>${escapeHtml(truncate(answer, 160) || '（未作答）')}</div>
        ${status === 'scored' ? evidenceButtons(q, ev) : ''}
        ${status === 'scored' && dims ? dimBars(dims) : ''}
        ${status === 'scored' ? coverageList(ev) : ''}
        ${ev.feedback ? `<p class="report-feedback">${escapeHtml(ev.feedback)}</p>` : ''}
        ${
          strengths.length || improvements.length
            ? `<div class="report-q-lists">
                <div><h5 class="report-mini-title">亮点</h5>${bulletList(strengths)}</div>
                <div><h5 class="report-mini-title">待改进</h5>${bulletList(improvements)}</div>
              </div>`
            : ''
        }
        ${
          ev.improvedAnswer
            ? `<details class="report-improved"><summary>查看参考改进回答</summary><div class="report-improved-body">${escapeHtml(ev.improvedAnswer)}</div></details>`
            : ''
        }
      </article>`;
    })
    .join('');
}

export function renderReportBlocks({ interview } = {}) {
  const report = interview && interview.report && typeof interview.report === 'object' ? interview.report : null;
  const legacy = isLegacyReport(report);
  return {
    legacyNoticeHtml: legacy ? renderLegacyNoticeHtml() : '',
    completionHtml: legacy ? '' : renderCompletionHtml(report),
    performanceHtml: renderPerformanceHtml(report),
    coverageHtml: legacy ? '' : renderCoverageHtml(report),
    perQuestionHtml: renderPerQuestionHtml(interview),
    legacy,
  };
}

function reportListsHtml(r) {
  return `<div class="report-lists">
    <div class="report-list-block"><h4 class="report-block-title">亮点</h4>${bulletList(r.strengths)}</div>
    <div class="report-list-block"><h4 class="report-block-title">待提升</h4>${bulletList(r.weaknesses)}</div>
    <div class="report-list-block"><h4 class="report-block-title">改进建议</h4>${bulletList(r.suggestions)}</div>
    <div class="report-list-block"><h4 class="report-block-title">推荐复练</h4>${bulletList(r.nextPractice)}</div>
  </div>`;
}

export function renderReportBodyHtml({ interview } = {}) {
  const report = interview && interview.report && typeof interview.report === 'object' ? interview.report : null;
  const legacy = isLegacyReport(report);
  const blocks = renderReportBlocks({ interview });
  const r = report || {};
  const summaryHtml = r.summary ? `<p class="report-summary" data-testid="report-summary">${escapeHtml(r.summary)}</p>` : '';
  if (legacy) {
    return `<section class="report-body report-body-legacy" data-testid="report-body">
      ${blocks.legacyNoticeHtml}
      ${blocks.performanceHtml}
      ${summaryHtml}
      ${reportListsHtml(r)}
      <div class="report-per-question" data-testid="report-per-question">${blocks.perQuestionHtml}</div>
    </section>`;
  }
  return `<section class="report-body report-body-p0" data-testid="report-body">
    ${blocks.legacyNoticeHtml}
    ${blocks.completionHtml}
    ${blocks.performanceHtml}
    ${blocks.coverageHtml}
    ${summaryHtml}
    ${reportListsHtml(r)}
    <div class="report-per-question" data-testid="report-per-question">${blocks.perQuestionHtml}</div>
  </section>`;
}

export default {
  escapeHtml,
  renderCompletionHtml,
  renderPerformanceHtml,
  renderCoverageHtml,
  renderPerQuestionHtml,
  renderLegacyNoticeHtml,
  renderReportBlocks,
  renderReportBodyHtml,
};

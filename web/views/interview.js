// JobFlow 2.0 — AI 模拟面试室（准备区 / 面试室 / 评估报告 / 历史记录）
// 原生 ES Module，不依赖 web/lib/*，使用 ctx.api / ctx.getState / ctx.refresh / ctx.toast / ctx.confirm / ctx.params。

const STYLE_OPTIONS = [
  ['gentle', '温和引导'],
  ['standard', '标准专业'],
  ['stress', '压力面试'],
];
const ROUND_OPTIONS = ['一面', '二面', 'HR面', '综合'];
const DURATION_OPTIONS = [
  [10, '10 分钟（约 5 题）'],
  [15, '15 分钟（约 5 题）'],
  [30, '30 分钟（约 6 题）'],
  [45, '45 分钟（约 8 题）'],
  [60, '60 分钟（约 9 题）'],
];
const KIND_LABELS = {
  opening: '自我介绍',
  resume: '简历深挖',
  job: '岗位理解',
  behavior: '行为面',
  technical: '专业技能',
  reverse: '反问',
};
const DIMENSIONS = [
  ['content', '内容相关性'],
  ['structure', '逻辑结构'],
  ['evidence', '数据与证据'],
  ['depth', '思考深度'],
  ['clarity', '表达清晰度'],
];

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function styleLabel(style) {
  const found = STYLE_OPTIONS.find(([v]) => v === style);
  return found ? found[1] : '标准专业';
}

function kindLabel(kind) {
  return KIND_LABELS[kind] || '综合问题';
}

function clampScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function scoreTone(score) {
  if (score >= 80) return 'good';
  if (score >= 68) return 'mid';
  return 'low';
}

function radarSvg(dims) {
  const keys = DIMENSIONS.map(([k]) => k);
  const shortLabels = ['内容', '结构', '证据', '深度', '清晰'];
  const cx = 120;
  const cy = 112;
  const r = 78;
  const angle = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / 5;
  const point = (i, ratio) => [cx + Math.cos(angle(i)) * r * ratio, cy + Math.sin(angle(i)) * r * ratio];
  const polygon = (ratio) =>
    keys
      .map((_, i) => {
        const [x, y] = point(i, ratio);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  const values = keys.map((k, i) => {
    const v = clampScore(dims && dims[k]);
    const [x, y] = point(i, v / 100);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const rings = [1, 0.75, 0.5, 0.25]
    .map((ratio) => `<polygon points="${polygon(ratio)}" class="radar-grid"></polygon>`)
    .join('');
  const axes = keys
    .map((_, i) => {
      const [x, y] = point(i, 1);
      return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="radar-axis"></line>`;
    })
    .join('');
  const labels = keys
    .map((k, i) => {
      const [x, y] = point(i, 1.19);
      return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" class="radar-label">${shortLabels[i]} ${clampScore(dims && dims[k])}</text>`;
    })
    .join('');
  return `<svg class="interview-radar" viewBox="0 0 240 230" role="img" aria-label="五维能力雷达图">${rings}${axes}<polygon points="${values.join(' ')}" class="radar-value"></polygon>${labels}</svg>`;
}

function dimBars(dims) {
  const rows = DIMENSIONS.map(([key, label]) => {
    const v = clampScore(dims && dims[key]);
    return `<div class="dim-row">
      <span class="dim-label">${esc(label)}</span>
      <span class="dim-track" role="img" aria-label="${esc(label)} ${v} 分"><span class="dim-fill dim-${scoreTone(v)}" style="width:${v}%"></span></span>
      <span class="dim-num">${v}</span>
    </div>`;
  }).join('');
  return `<div class="dim-bars">${rows}</div>`;
}

function bulletList(items, className = '') {
  const list = Array.isArray(items) ? items.map((x) => String(x || '').trim()).filter(Boolean) : [];
  if (!list.length) return '<p class="muted">暂无</p>';
  return `<ul class="interview-bullets ${className}">${list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
}

function currentQuestionOf(interview) {
  if (!interview || interview.status === 'completed') return null;
  const qs = Array.isArray(interview.questions) ? interview.questions : [];
  if (!qs.length) return null;
  const ci = Number.isInteger(interview.currentIndex) ? interview.currentIndex : 0;
  if (qs[ci] && !qs[ci].answeredAt) return qs[ci];
  const idx = qs.findIndex((q) => q && !q.answeredAt);
  return idx >= 0 ? qs[idx] : null;
}

let activeCleanup = null;

export default {
  id: 'interview',
  title: 'AI 模拟面试',
  icon: 'interview',

  async mount(container, ctx) {
    let disposed = false;
    activeCleanup = () => {
      disposed = true;
    };

    const state0 = typeof ctx.getState === 'function' ? ctx.getState() || {} : {};
    const setup = {
      jobId: '',
      resumeId: '',
      style: 'standard',
      round: '综合',
      durationMin: 15,
    };
    let mode = 'setup'; // setup | loading | room | report
    let session = null;
    let draftAnswer = '';
    let draftReverse = '';
    let reverseAnswer = '';
    const ui = {
      starting: false,
      submitting: false,
      finishing: false,
      retrying: false,
      reversing: false,
      deletingId: '',
    };
    // 页面初始数据若加载失败，仍允许渲染空状态
    void state0;

    function safeToast(message, kind = 'info') {
      try {
        if (typeof ctx.toast === 'function') ctx.toast(message, kind);
      } catch {
        // ignore toast errors
      }
    }

    function setHash(id) {
      try {
        const target = id ? `#/interview?id=${encodeURIComponent(id)}` : '#/interview';
        if (typeof location !== 'undefined' && location.hash !== target) {
          history.replaceState(null, '', target);
        }
      } catch {
        // ignore history errors
      }
    }

    function getState() {
      try {
        return (typeof ctx.getState === 'function' ? ctx.getState() : null) || {};
      } catch {
        return {};
      }
    }

    async function refreshState() {
      try {
        if (typeof ctx.refresh === 'function') await ctx.refresh();
      } catch {
        // 刷新失败不影响当前会话操作
      }
    }

    function render() {
      if (disposed) return;
      const state = getState();
      const jobs = Array.isArray(state.jobs) ? state.jobs : [];
      const resumes = Array.isArray(state.resumes) ? state.resumes : [];
      const applications = Array.isArray(state.applications) ? state.applications : [];
      const interviews = Array.isArray(state.interviews) ? state.interviews : [];

      const selectedJob = setup.jobId ? jobs.find((j) => j && j.id === setup.jobId) : null;
      const appSnapshot =
        selectedJob && Array.isArray(applications)
          ? applications.find((a) => a && a.jobId === selectedJob.id && a.resumeSnapshot && a.resumeSnapshot.content)
          : null;
      const snapshotName = appSnapshot ? appSnapshot.resumeSnapshot.name || '发送时简历快照' : '';

      let bodyHtml = '';
      if (mode === 'loading') {
        bodyHtml = `<section class="card interview-loading"><span class="muted">正在加载模拟面试会话…</span></section>`;
      } else if (mode === 'room' && session && session.status !== 'completed') {
        bodyHtml = roomHtml(session);
      } else if (mode === 'report' && session) {
        bodyHtml = reportHtml(session) + historyHtml(interviews);
      } else {
        bodyHtml = setupHtml(jobs, resumes, snapshotName) + historyHtml(interviews);
      }

      container.innerHTML = `<div class="interview-view" data-testid="interview-view">
        <div class="page-header interview-page-head">
          <div>
            <h2 class="page-title">AI 模拟面试</h2>
            <p class="page-sub">基于岗位 JD 与简历快照智能出题，逐题评估、追问并生成五维能力报告。</p>
          </div>
          ${mode === 'room' || mode === 'report' ? '<div class="page-actions"><button type="button" class="btn btn-ghost" data-action="back-setup">返回准备区</button></div>' : ''}
        </div>
        ${bodyHtml}
      </div>`;
      bind(jobs, resumes, applications, interviews);
    }

    function setupHtml(jobs, resumes, snapshotName) {
      const jobOptions = jobs.length
        ? jobs
            .map((j) => {
              const label = [j.company, j.title].filter(Boolean).join(' · ') || '未命名岗位';
              return `<option value="${esc(j.id)}" ${setup.jobId === j.id ? 'selected' : ''}>${esc(label)}</option>`;
            })
            .join('')
        : '';
      const resumeOptions = resumes.length
        ? resumes
            .map((r) => {
              const kindLabel2 = r.kind === 'tailored' ? '定制版' : r.kind === 'optimized' ? '优化版' : '主简历';
              return `<option value="${esc(r.id)}" ${setup.resumeId === r.id ? 'selected' : ''}>${esc(r.name || '未命名简历')}（${kindLabel2}）</option>`;
            })
            .join('')
        : '';
      const styleOpts = STYLE_OPTIONS.map(
        ([v, label]) => `<option value="${v}" ${setup.style === v ? 'selected' : ''}>${esc(label)}</option>`
      ).join('');
      const roundOpts = ROUND_OPTIONS.map(
        (r) => `<option value="${esc(r)}" ${setup.round === r ? 'selected' : ''}>${esc(r)}</option>`
      ).join('');
      const durationOpts = DURATION_OPTIONS.map(
        ([v, label]) => `<option value="${v}" ${Number(setup.durationMin) === v ? 'selected' : ''}>${esc(label)}</option>`
      ).join('');
      const snapshotHint = snapshotName
        ? `<p class="interview-hint" data-testid="interview-snapshot-hint">该岗位已投递，将自动使用发送时简历快照「${esc(snapshotName)}」，之后修改原简历不会影响本场面试。</p>`
        : `<p class="interview-hint muted">若该岗位已有投递记录并锁定了简历快照，将优先使用发送时的简历快照出题。</p>`;

      return `<section class="card interview-setup" data-testid="interview-setup">
        <h3 class="section-title">准备面试</h3>
        <div class="interview-setup-grid">
          <div class="field">
            <label class="label" for="interview-job">目标岗位</label>
            <select id="interview-job" class="select" data-testid="interview-job" aria-label="选择目标岗位">
              <option value="" ${setup.jobId === '' ? 'selected' : ''}>不指定岗位（综合练习）</option>
              ${jobOptions}
            </select>
          </div>
          <div class="field">
            <label class="label" for="interview-resume">简历版本</label>
            <select id="interview-resume" class="select" data-testid="interview-resume" aria-label="选择简历版本">
              <option value="" ${setup.resumeId === '' ? 'selected' : ''}>使用个人经历库</option>
              ${resumeOptions}
            </select>
          </div>
          <div class="field">
            <label class="label" for="interview-style">面试官风格</label>
            <select id="interview-style" class="select" data-testid="interview-style" aria-label="选择面试官风格">
              ${styleOpts}
            </select>
          </div>
          <div class="field">
            <label class="label" for="interview-round">面试轮次</label>
            <select id="interview-round" class="select" data-testid="interview-round" aria-label="选择面试轮次">
              ${roundOpts}
            </select>
          </div>
          <div class="field">
            <label class="label" for="interview-duration">预计时长</label>
            <select id="interview-duration" class="select" data-testid="interview-duration" aria-label="选择面试时长">
              ${durationOpts}
            </select>
          </div>
        </div>
        ${snapshotHint}
        <div class="interview-setup-actions">
          <button type="button" class="btn btn-primary btn-lg" data-testid="interview-start" ${ui.starting ? 'disabled' : ''}>
            ${ui.starting ? '正在准备题目…' : '开始模拟面试'}
          </button>
          <span class="muted">支持 10-60 分钟，至少 3 题；结束后可生成报告并复练薄弱题。</span>
        </div>
      </section>`;
    }

    function dimsForDash(dims) {
      const keys = DIMENSIONS.map(([k]) => k);
      return keys.map((k) => `${k}:${clampScore(dims && dims[k])}`).join(' ');
    }

    function questionLogHtml(interview) {
      const qs = Array.isArray(interview.questions) ? interview.questions : [];
      const answered = qs.filter((q) => q && (q.answeredAt || (q.answer && q.evaluation)));
      if (!answered.length) {
        return `<div class="empty interview-log-empty">还没有作答记录。提交第一题后，这里会展示你的回答、评分、点评与参考改进回答。</div>`;
      }
      return answered
        .map((q) => {
          const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : null;
          const score = ev ? clampScore(ev.score) : null;
          const dims = ev && ev.dimensions ? ev.dimensions : {};
          const phrase = ev && ev.quotedPhrase ? String(ev.quotedPhrase) : '';
          const feedback = ev && ev.feedback ? String(ev.feedback) : '';
          const strengths = ev && Array.isArray(ev.strengths) ? ev.strengths : [];
          const improvements = ev && Array.isArray(ev.improvements) ? ev.improvements : [];
          const improvedAnswer = ev && ev.improvedAnswer ? String(ev.improvedAnswer) : '';
          const num = Number.isInteger(q.index) ? q.index + 1 : 1;
          return `<article class="interview-log-item card" data-testid="interview-log-item">
            <header class="interview-log-head">
              <div class="interview-log-tags">
                <span class="badge">第 ${num} 题</span>
                <span class="badge badge-muted">${esc(kindLabel(q.kind))}</span>
                ${q.isFollowUp ? '<span class="badge badge-warn">追问</span>' : ''}
              </div>
              ${score !== null ? `<div class="interview-log-score score-${scoreTone(score)}" aria-label="本题得分 ${score}"><strong>${score}</strong><span>分</span></div>` : ''}
            </header>
            <div class="interview-log-question"><span class="muted">面试官：</span>${esc(q.text)}</div>
            <div class="interview-log-answer"><span class="muted">我的回答：</span>${esc(q.answer || '')}</div>
            ${phrase ? `<div class="interview-quote">引用原话：「${esc(phrase)}」</div>` : ''}
            ${ev ? `<div class="interview-log-analysis">
              ${dimBars(dims)}
              ${feedback ? `<p class="interview-feedback">${esc(feedback)}</p>` : ''}
              <div class="interview-log-lists">
                <div><h4 class="mini-title">亮点</h4>${bulletList(strengths)}</div>
                <div><h4 class="mini-title">待改进</h4>${bulletList(improvements)}</div>
              </div>
              ${improvedAnswer ? `<details class="interview-improved"><summary>查看参考改进回答</summary><div class="interview-improved-body">${esc(improvedAnswer)}</div></details>` : ''}
            </div>` : ''}
          </article>`;
        })
        .join('');
    }

    function roomHtml(interview) {
      const qs = Array.isArray(interview.questions) ? interview.questions : [];
      const current = currentQuestionOf(interview);
      const answeredCount = qs.filter((q) => q && q.answeredAt).length;
      const plannedCount = Array.isArray(interview.planned) && interview.planned.length ? interview.planned.length : 0;
      const total = Math.max(plannedCount, qs.length, 1);
      const currentPos = current ? qs.indexOf(current) + 1 : Math.max(answeredCount, total);
      const posLabel = Math.min(Math.max(currentPos, 1), total);
      const snapshotName =
        interview.resumeSnapshot && interview.resumeSnapshot.name ? interview.resumeSnapshot.name : '个人经历库';

      return `<section class="interview-room" data-testid="interview-room">
        <div class="card interview-room-head">
          <div class="interview-room-title">
            <h3 class="section-title">${esc(interview.title || '模拟面试')}</h3>
            <div class="interview-tags">
              <span class="badge badge-warn">进行中</span>
              <span class="badge badge-muted">${esc(styleLabel(interview.style))}</span>
              <span class="badge badge-muted">${esc(interview.round || '综合')}</span>
              <span class="badge badge-muted">${esc(String(interview.durationMin || 15))} 分钟</span>
              <span class="badge badge-muted">已作答 ${answeredCount} 题</span>
            </div>
            <p class="muted interview-room-meta">进度：第 ${posLabel} / ${total} 题 · 出题依据：${esc(snapshotName)}（发送时快照）</p>
          </div>
          <div class="interview-progress-pill" aria-live="polite">
            <strong>${posLabel}</strong><span>/ ${total}</span>
          </div>
        </div>

        ${current ? `<section class="card interview-question-card">
          <div class="interview-q-head">
            <span class="badge">第 ${posLabel} 题</span>
            <span class="badge badge-muted">${esc(kindLabel(current.kind))}</span>
            ${current.isFollowUp ? '<span class="badge badge-warn" data-testid="interview-followup-badge">追问</span>' : ''}
          </div>
          <div class="interview-question-text" data-testid="interview-question">${esc(current.text)}</div>
          <div class="field interview-answer-field">
            <label class="label" for="interview-answer">你的回答</label>
            <textarea id="interview-answer" class="textarea interview-answer-input" data-testid="interview-answer" rows="6" placeholder="建议用 STAR 结构回答：先给结论，再讲清背景、你个人的关键行动和可量化的结果（1-2 分钟）。" ${ui.submitting ? 'disabled' : ''}>${esc(draftAnswer)}</textarea>
            <div class="interview-answer-actions">
              <span class="muted">${current.isFollowUp ? '这是面试官针对上一题的追问，可以补充细节或数据。' : '回答越具体、越有数据支撑，评分与点评越有针对性。'}</span>
              <button type="button" class="btn btn-primary" data-testid="interview-submit" ${ui.submitting ? 'disabled' : ''}>
                ${ui.submitting ? '正在评估回答…' : '提交回答'}
              </button>
            </div>
          </div>
        </section>` : `<section class="card interview-done-card" data-testid="interview-all-done">
          <strong>全部问题已答完</strong>
          <p class="muted">点击下方「结束面试并生成报告」，查看综合得分、五维能力与复练建议。</p>
        </section>`}
        ${!current && draftAnswer ? '' : ''}

        <div class="interview-room-actions">
          <button type="button" class="btn btn-ghost" data-action="back-setup">返回准备区</button>
          <button type="button" class="btn btn-primary" data-testid="interview-finish" ${ui.finishing ? 'disabled' : ''}>
            ${ui.finishing ? '正在生成报告…' : '结束面试并生成报告'}
          </button>
        </div>

        <section class="card interview-reverse-card">
          <h3 class="section-title">反问面试官</h3>
          <p class="muted">面试尾声可以准备 1-2 个关于团队协作、岗位成长或业务方向的反问。</p>
          <div class="field">
            <textarea class="textarea interview-reverse-input" data-testid="interview-reverse-input" aria-label="你想反问面试官的问题" rows="2" placeholder="例如：这个岗位未来一年的核心目标是什么？" ${ui.reversing ? 'disabled' : ''}>${esc(draftReverse)}</textarea>
            <div class="interview-answer-actions">
              <span class="muted">回答会结合岗位与上下文给出，不编造具体薪资或内部信息。</span>
              <button type="button" class="btn btn-ghost" data-testid="interview-reverse-submit" ${ui.reversing ? 'disabled' : ''}>${ui.reversing ? '思考中…' : '获取反问建议'}</button>
            </div>
          </div>
          ${reverseAnswer ? `<div class="interview-reverse-answer" data-testid="interview-reverse-answer">${esc(reverseAnswer)}</div>` : ''}
        </section>

        <section class="interview-log-wrap">
          <div class="section-head">
            <h3 class="section-title">面试记录</h3>
            <span class="muted">已作答 ${answeredCount} 题</span>
          </div>
          <div class="interview-log" data-testid="interview-log">${questionLogHtml(interview)}</div>
        </section>
      </section>`;
    }

    function reportHtml(interview) {
      const report = interview.report && typeof interview.report === 'object' ? interview.report : null;
      const overall = report ? clampScore(report.overallScore) : 0;
      const dims = report && report.dimensions ? report.dimensions : {};
      const strengths = report && Array.isArray(report.strengths) ? report.strengths : [];
      const weaknesses = report && Array.isArray(report.weaknesses) ? report.weaknesses : [];
      const suggestions = report && Array.isArray(report.suggestions) ? report.suggestions : [];
      const nextPractice = report && Array.isArray(report.nextPractice) ? report.nextPractice : [];
      const answeredCount = (Array.isArray(interview.questions) ? interview.questions : []).filter((q) => q && q.answeredAt).length;

      return `<section class="card interview-report" data-testid="interview-report">
        <div class="interview-report-head">
          <div>
            <div class="interview-tags">
              <span class="badge badge-success">已完成</span>
              <span class="badge badge-muted">${esc(styleLabel(interview.style))}</span>
              <span class="badge badge-muted">${esc(interview.round || '综合')}</span>
            </div>
            <h3 class="section-title interview-report-title">${esc(interview.title || '模拟面试报告')}</h3>
            <p class="muted">${interview.endedAt ? `结束时间：${esc(fmtDateTime(interview.endedAt))}` : ''} · 已作答 ${answeredCount} 题 · 出题依据：${esc(interview.resumeSnapshot && interview.resumeSnapshot.name ? interview.resumeSnapshot.name : '个人经历库')}</p>
          </div>
          <div class="interview-score-ring score-${scoreTone(overall)}" aria-label="综合得分 ${overall}">
            <strong>${overall}</strong>
            <span>综合得分</span>
          </div>
        </div>
        ${report && report.summary ? `<p class="interview-report-summary">${esc(report.summary)}</p>` : ''}
        <div class="interview-report-grid">
          <div class="interview-report-dims">
            <h4 class="mini-title">五维能力</h4>
            <div class="interview-radar-wrap">${radarSvg(dims)}</div>
            ${dimBars(dims)}
          </div>
          <div class="interview-report-lists">
            <div class="report-list-block"><h4 class="mini-title">亮点</h4>${bulletList(strengths, 'good')}</div>
            <div class="report-list-block"><h4 class="mini-title">待提升</h4>${bulletList(weaknesses, 'warn')}</div>
            <div class="report-list-block"><h4 class="mini-title">改进建议</h4>${bulletList(suggestions)}</div>
            <div class="report-list-block"><h4 class="mini-title">推荐复练</h4>${bulletList(nextPractice, 'practice')}</div>
          </div>
        </div>
        <div class="interview-report-actions">
          <button type="button" class="btn btn-primary" data-testid="interview-retry" ${ui.retrying ? 'disabled' : ''}>${ui.retrying ? '正在准备复练…' : '再练一次（复练薄弱题）'}</button>
          <button type="button" class="btn btn-ghost" data-testid="interview-print" data-action="print">打印 / 导出报告</button>
          <button type="button" class="btn btn-ghost" data-action="back-setup">返回准备区</button>
        </div>
        <div class="interview-report-log">
          <h4 class="mini-title">逐题回顾</h4>
          <div class="interview-log" data-testid="interview-log">${questionLogHtml(interview)}</div>
        </div>
      </section>`;
    }

    function historyHtml(interviews) {
      const list = interviews
        .filter((it) => it && typeof it === 'object')
        .slice()
        .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));
      if (!list.length) {
        return `<section class="card interview-history" data-testid="interview-history">
          <div class="section-head"><h3 class="section-title">历史记录</h3><span class="muted">共 0 次</span></div>
          <div class="empty">还没有模拟面试记录。选择目标岗位与面试风格，点击「开始模拟面试」即可开始一次 AI 模拟面试。</div>
        </section>`;
      }
      const rows = list
        .map((it) => {
          const completed = it.status === 'completed';
          const score = it.report ? clampScore(it.report.overallScore) : null;
          const qs = Array.isArray(it.questions) ? it.questions : [];
          const answeredCount = qs.filter((q) => q && q.answeredAt).length;
          return `<article class="interview-history-item" data-testid="interview-history-item">
            <div class="history-main">
              <div class="history-title-row">
                <strong class="history-title">${esc(it.title || '模拟面试')}</strong>
                ${completed ? `<span class="badge badge-success">已完成${score !== null ? ` · ${score} 分` : ''}</span>` : '<span class="badge badge-warn">进行中</span>'}
              </div>
              <div class="history-meta muted">
                <span>${esc(styleLabel(it.style))}</span>
                <span>· ${esc(it.round || '综合')}</span>
                <span>· ${esc(String(it.durationMin || 15))} 分钟</span>
                <span>· 已作答 ${answeredCount} 题</span>
                <span>· ${esc(fmtDateTime(it.startedAt || it.createdAt))}</span>
              </div>
            </div>
            <div class="history-actions">
              <button type="button" class="btn btn-sm btn-primary" data-action="open-session" data-id="${esc(it.id)}">${completed ? '查看报告' : '继续作答'}</button>
              <button type="button" class="btn btn-sm btn-ghost btn-danger-ghost" data-testid="interview-delete" data-action="delete-session" data-id="${esc(it.id)}" ${ui.deletingId === it.id ? 'disabled' : ''}>${ui.deletingId === it.id ? '删除中…' : '删除'}</button>
            </div>
          </article>`;
        })
        .join('');
      return `<section class="card interview-history" data-testid="interview-history">
        <div class="section-head"><h3 class="section-title">历史记录</h3><span class="muted">共 ${list.length} 次</span></div>
        <div class="interview-history-list">${rows}</div>
      </section>`;
    }

    function bind() {
      const q = (sel) => container.querySelector(sel);
      const qa = (sel) => Array.from(container.querySelectorAll(sel));

      qa('[data-action="back-setup"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          session = null;
          mode = 'setup';
          draftAnswer = '';
          draftReverse = '';
          reverseAnswer = '';
          setHash('');
          render();
        });
      });

      const startBtn = q('[data-testid="interview-start"]');
      if (startBtn) startBtn.addEventListener('click', startInterview);

      const jobSel = q('[data-testid="interview-job"]');
      if (jobSel) {
        jobSel.addEventListener('change', (e) => {
          setup.jobId = e.target.value || '';
          render();
        });
      }
      const resumeSel = q('[data-testid="interview-resume"]');
      if (resumeSel) {
        resumeSel.addEventListener('change', (e) => {
          setup.resumeId = e.target.value || '';
        });
      }
      const styleSel = q('[data-testid="interview-style"]');
      if (styleSel) {
        styleSel.addEventListener('change', (e) => {
          setup.style = e.target.value || 'standard';
        });
      }
      const roundSel = q('[data-testid="interview-round"]');
      if (roundSel) {
        roundSel.addEventListener('change', (e) => {
          setup.round = e.target.value || '综合';
        });
      }
      const durationSel = q('[data-testid="interview-duration"]');
      if (durationSel) {
        durationSel.addEventListener('change', (e) => {
          setup.durationMin = Number(e.target.value) || 15;
        });
      }

      const answerEl = q('[data-testid="interview-answer"]');
      if (answerEl) {
        answerEl.addEventListener('input', (e) => {
          draftAnswer = e.target.value;
        });
      }
      const submitBtn = q('[data-testid="interview-submit"]');
      if (submitBtn) submitBtn.addEventListener('click', submitAnswer);

      const finishBtn = q('[data-testid="interview-finish"]');
      if (finishBtn) finishBtn.addEventListener('click', finishInterview);

      const reverseInput = q('[data-testid="interview-reverse-input"]');
      if (reverseInput) {
        reverseInput.addEventListener('input', (e) => {
          draftReverse = e.target.value;
        });
      }
      const reverseBtn = q('[data-testid="interview-reverse-submit"]');
      if (reverseBtn) reverseBtn.addEventListener('click', askReverse);

      const retryBtn = q('[data-testid="interview-retry"]');
      if (retryBtn) retryBtn.addEventListener('click', retryInterview);

      const printBtn = q('[data-testid="interview-print"]');
      if (printBtn) {
        printBtn.addEventListener('click', () => {
          try {
            window.print();
          } catch {
            // ignore
          }
        });
      }

      qa('[data-action="open-session"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-id');
          if (id) openSession(id);
        });
      });
      qa('[data-action="delete-session"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-id');
          if (id) deleteSession(id);
        });
      });
    }

    async function startInterview() {
      if (ui.starting) return;
      ui.starting = true;
      render();
      try {
        const body = {
          style: setup.style || 'standard',
          round: setup.round || '综合',
          durationMin: Number(setup.durationMin) || 15,
        };
        if (setup.jobId) body.jobId = setup.jobId;
        if (setup.resumeId) body.resumeId = setup.resumeId;
        const res = await ctx.api('POST', '/interviews', body);
        const interview = res && res.interview ? res.interview : null;
        if (!interview) throw new Error('创建模拟面试失败：响应缺少会话数据');
        session = interview;
        mode = interview.status === 'completed' ? 'report' : 'room';
        draftAnswer = '';
        draftReverse = '';
        reverseAnswer = '';
        setHash(interview.id);
        await refreshState();
        safeToast('模拟面试已开始，祝你好运！', 'success');
      } catch (err) {
        safeToast((err && err.message) || '创建模拟面试失败，请稍后重试', 'error');
      } finally {
        ui.starting = false;
        render();
      }
    }

    async function submitAnswer() {
      if (ui.submitting || !session) return;
      const current = currentQuestionOf(session);
      if (!current) {
        safeToast('全部问题已答完，请点击「结束面试并生成报告」', 'info');
        return;
      }
      const answer = String(draftAnswer || '').trim();
      if (!answer) {
        safeToast('请先输入你的回答，再提交', 'warn');
        const ta = container.querySelector('[data-testid="interview-answer"]');
        if (ta && typeof ta.focus === 'function') ta.focus();
        return;
      }
      ui.submitting = true;
      render();
      try {
        const res = await ctx.api('POST', `/interviews/${encodeURIComponent(session.id)}/answer`, {
          answer,
          questionId: current.id,
        });
        if (!res || !res.interview) throw new Error('提交回答失败：响应缺少会话数据');
        session = res.interview;
        draftAnswer = '';
        if (!res.nextQuestion) {
          safeToast('全部问题已答完，点击「结束面试并生成报告」查看结果', 'info');
        } else if (res.nextQuestion.isFollowUp) {
          safeToast('面试官追加了一个追问，继续加油！', 'info');
        }
        await refreshState();
      } catch (err) {
        // 提交失败：保留 draftAnswer，避免用户输入丢失
        safeToast((err && err.message) || '提交回答失败，请检查服务后重试', 'error');
      } finally {
        ui.submitting = false;
        render();
      }
    }

    async function finishInterview() {
      if (ui.finishing || !session) return;
      const qs = Array.isArray(session.questions) ? session.questions : [];
      const answeredCount = qs.filter((q) => q && q.answeredAt).length;
      if (!answeredCount) {
        safeToast('还没有作答任何题目，请至少完成 1 题后再结束面试', 'warn');
        return;
      }
      let ok = true;
      if (typeof ctx.confirm === 'function') {
        try {
          ok = await ctx.confirm({
            title: '结束面试',
            message: '结束后将根据已作答题目的评分生成评估报告，确认结束本次面试吗？',
            confirmText: '结束并生成报告',
          });
        } catch {
          ok = false;
        }
      }
      if (!ok || disposed) return;
      ui.finishing = true;
      render();
      try {
        const res = await ctx.api('POST', `/interviews/${encodeURIComponent(session.id)}/finish`, {});
        const updated = res && res.interview ? res.interview : null;
        if (!updated) throw new Error('结束面试失败：响应缺少会话数据');
        session = updated;
        mode = 'report';
        draftAnswer = '';
        draftReverse = '';
        reverseAnswer = '';
        setHash(session.id);
        await refreshState();
        safeToast('评估报告已生成', 'success');
      } catch (err) {
        safeToast((err && err.message) || '结束面试失败，请稍后重试', 'error');
      } finally {
        ui.finishing = false;
        render();
      }
    }

    async function retryInterview() {
      if (ui.retrying || !session) return;
      ui.retrying = true;
      render();
      try {
        const res = await ctx.api('POST', `/interviews/${encodeURIComponent(session.id)}/retry`, {});
        const interview = res && res.interview ? res.interview : null;
        if (!interview) throw new Error('创建复练会话失败：响应缺少会话数据');
        session = interview;
        mode = interview.status === 'completed' ? 'report' : 'room';
        draftAnswer = '';
        draftReverse = '';
        reverseAnswer = '';
        setHash(interview.id);
        await refreshState();
        safeToast('已开始新的复练会话，首题是上一场需要重点练习的题目', 'success');
      } catch (err) {
        safeToast((err && err.message) || '再练一次失败，请稍后重试', 'error');
      } finally {
        ui.retrying = false;
        render();
      }
    }

    async function askReverse() {
      if (ui.reversing || !session) return;
      const question = String(draftReverse || '').trim();
      if (!question) {
        safeToast('请先输入你想反问面试官的问题', 'warn');
        return;
      }
      ui.reversing = true;
      render();
      try {
        const res = await ctx.api('POST', `/interviews/${encodeURIComponent(session.id)}/reverse`, { question });
        reverseAnswer = res && res.answer ? String(res.answer) : '暂时没有获取到反问建议，请稍后再试。';
      } catch (err) {
        safeToast((err && err.message) || '获取反问建议失败，请稍后重试', 'error');
      } finally {
        ui.reversing = false;
        render();
      }
    }

    async function deleteSession(id) {
      if (ui.deletingId) return;
      let ok = true;
      if (typeof ctx.confirm === 'function') {
        try {
          ok = await ctx.confirm({
            title: '删除模拟面试记录',
            message: '删除后无法恢复，确认删除这条模拟面试记录吗？',
            confirmText: '删除',
            danger: true,
          });
        } catch {
          ok = false;
        }
      }
      if (!ok || disposed) return;
      ui.deletingId = id;
      render();
      try {
        await ctx.api('DELETE', `/interviews/${encodeURIComponent(id)}`);
        if (session && session.id === id) {
          session = null;
          mode = 'setup';
          setHash('');
        }
        await refreshState();
        safeToast('已删除模拟面试记录', 'success');
      } catch (err) {
        safeToast((err && err.message) || '删除失败，请稍后重试', 'error');
      } finally {
        ui.deletingId = '';
        render();
      }
    }

    async function openSession(id) {
      if (!id) return;
      mode = 'loading';
      render();
      let interview = null;
      try {
        const res = await ctx.api('GET', `/interviews/${encodeURIComponent(id)}`);
        if (res && res.interview) interview = res.interview;
      } catch (err) {
        const list = Array.isArray(getState().interviews) ? getState().interviews : [];
        interview = list.find((it) => it && it.id === id) || null;
        if (!interview) {
          safeToast((err && err.message) || '加载模拟面试失败', 'error');
        }
      }
      if (!interview) {
        session = null;
        mode = 'setup';
        setHash('');
        render();
        return;
      }
      session = interview;
      mode = interview.status === 'completed' ? 'report' : 'room';
      draftAnswer = '';
      draftReverse = '';
      reverseAnswer = '';
      setHash(interview.id);
      render();
    }

    // 初次渲染
    const initialId = (() => {
      try {
        return ctx.params && typeof ctx.params.get === 'function' ? ctx.params.get('id') : null;
      } catch {
        return null;
      }
    })();
    if (initialId) {
      await openSession(initialId);
    } else {
      render();
    }
  },

  unmount() {
    if (typeof activeCleanup === 'function') {
      try {
        activeCleanup();
      } finally {
        activeCleanup = null;
      }
    }
  },
};

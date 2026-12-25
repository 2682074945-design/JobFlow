// JobFlow — AI 模拟面试室（准备区 / 面试室 / 评估报告 / 历史记录）
// 原生 ES Module，不依赖 web/lib/*，使用 ctx.api / ctx.getState / ctx.refresh / ctx.toast / ctx.confirm / ctx.params。
import { defaultResumeIdForJob } from './jobs.js';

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

function applicationSnapshotForJob(applications, jobId) {
  if (!jobId) return null;
  const matched = (Array.isArray(applications) ? applications : [])
    .filter((app) => app && app.jobId === jobId && app.resumeSnapshot && app.resumeSnapshot.content && typeof app.resumeSnapshot.content === 'object')
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return matched.length ? matched[0].resumeSnapshot : null;
}

function interviewSourceLabel(interview) {
  const snapshot = interview && interview.resumeSnapshot && typeof interview.resumeSnapshot === 'object'
    ? interview.resumeSnapshot
    : null;
  return snapshot && snapshot.name ? String(snapshot.name) : '个人经历库';
}

// ---------------------------------------------------------------------------
// 页面外壳 / 模式 / 反问展示（纯函数导出，便于单元测试）
// ---------------------------------------------------------------------------
export const MODE_LABELS = { real: '真实模拟', practice: '专项训练' };
export const ATTEMPT_MODE_LABELS = {
  independent: '独立作答',
  hinted: '提示后作答',
  after_example: '看示范后作答',
};
export const REVERSE_INTENT_LABELS = {
  role: '岗位职责', team: '团队情况', salary: '薪资待遇', process: '面试流程',
  growth: '成长发展', business: '业务方向', feedback: '表现反馈',
  result: '面试结果', end: '结束', other: '其他',
};
export const REVERSE_BOUNDARY_LABELS = {
  ok: '常规回答',
  needs_confirmation: '需向团队确认',
  no_commitment: '不作承诺',
};
export const EVALUATION_STATUS_LABELS = {
  scored: '已评分',
  invalid_answer: '未有效作答（不计分）',
  not_assessed: '未评估',
  skipped: '已跳过',
  scoring_failed: '已作答，未评分（待评价）',
};
const VALID_REVERSE_INTENTS = Object.keys(REVERSE_INTENT_LABELS);

export function normalizeInterviewModeValue(value) {
  const v = String(value === null || value === undefined ? '' : value).trim().toLowerCase();
  if (v === 'practice' || v === 'drill') return 'practice';
  return 'real';
}

export function modeOf(interview) {
  return interview && interview.mode === 'practice' ? 'practice' : 'real';
}

export function attemptModeOf(interview) {
  const raw = interview && typeof interview.attemptMode === 'string' ? interview.attemptMode : '';
  if (raw === 'hinted' || raw === 'after_example' || raw === 'independent') return raw;
  if (interview && interview.assisted === true) return 'hinted';
  return 'independent';
}

export function parseInterviewQuery(params) {
  const get = (name) => {
    try {
      return params && typeof params.get === 'function' ? params.get(name) : null;
    } catch {
      return null;
    }
  };
  const clean = (name) => {
    const v = get(name);
    return v === null || v === undefined ? '' : String(v).trim();
  };
  const modeRaw = clean('mode');
  return {
    id: clean('id'),
    jobId: clean('jobId'),
    applicationId: clean('applicationId'),
    questionId: clean('questionId'),
    from: clean('from'),
    mode: modeRaw ? normalizeInterviewModeValue(modeRaw) : '',
  };
}

export function buildStartPayload(setup = {}, options = {}) {
  const mode = normalizeInterviewModeValue(setup.mode);
  const body = {
    style: setup.style || 'standard',
    round: setup.round || '综合',
    durationMin: Number(setup.durationMin) || 15,
    mode,
  };
  if (setup.jobId) body.jobId = setup.jobId;
  if (mode === 'practice') {
    const scope = setup.practiceScope === 'single_ability' ? 'single_ability' : 'full';
    const practice = { scope };
    if (scope === 'single_ability') practice.ability = String(setup.practiceAbility || '').trim();
    if (setup.questionId) practice.baseQuestionId = setup.questionId;
    if (setup.baseInterviewId) practice.baseInterviewId = setup.baseInterviewId;
    body.practice = practice;
    if (setup.resumeId) body.resumeId = setup.resumeId;
  } else if (setup.resumeId && !options.hasLockedSnapshot) {
    body.resumeId = setup.resumeId;
  }
  return body;
}

export function buildInterviewEntryHref({ jobId = '', applicationId = '', from = '', mode = '' } = {}) {
  const params = new URLSearchParams();
  if (jobId) params.set('jobId', String(jobId));
  if (applicationId) params.set('applicationId', String(applicationId));
  if (mode) params.set('mode', normalizeInterviewModeValue(mode));
  if (from) params.set('from', String(from));
  const query = params.toString();
  return query ? `#/interview?${query}` : '#/interview';
}

export function renderBackLinkHtml(from) {
  const map = {
    jobs: ['#/jobs', '返回岗位中心'],
    applications: ['#/applications', '返回投递看板'],
    dashboard: ['#/dashboard', '返回仪表盘'],
    review: ['#/review', '返回面试复盘'],
  };
  const hit = map[String(from || '')];
  if (!hit) return '';
  return `<a class="btn btn-ghost btn-sm interview-back-link" data-testid="interview-back-from" href="${hit[0]}">${esc(hit[1])}</a>`;
}

export function snapshotSourceText(interview) {
  const ref = interview && interview.snapshotRef && typeof interview.snapshotRef === 'object' ? interview.snapshotRef : null;
  const name = interviewSourceLabel(interview);
  if (ref && ref.source === 'application') return `本场使用：投递快照「${name}」`;
  if (ref && ref.source === 'resume') return `本场使用：简历版本「${name}」`;
  if (ref && ref.source === 'profile') return '本场使用：个人经历库';
  return `出题依据：${name}（本场锁定）`;
}

function classifyIntentForView(question) {
  const q = String(question || '');
  if (/没有别的问题|没什么想问|没有问题|谢谢|结束|问完了/.test(q)) return 'end';
  if (/offer|录用|通过|结果|多久.*通知/i.test(q)) return 'result';
  if (/薪资|工资|薪|待遇|福利|期权|年终|奖金|五险|公积金/.test(q)) return 'salary';
  if (/刚才|哪段|哪句|表现|评价|反馈|回答得|我答得|匹配度/.test(q)) return 'feedback';
  if (/成长|晋升|培养|培训|发展|学习|考核|绩效/.test(q)) return 'growth';
  if (/团队|同事|氛围|文化|汇报|领导|上级|老板|规模|人数|编制|转正|mentor/i.test(q)) return 'team';
  if (/业务|产品|项目|方向|规划|挑战|客户|市场|赛道/.test(q)) return 'business';
  if (/流程|几轮|下一轮|入职|地点|办公|加班|作息|远程|后续|安排/.test(q)) return 'process';
  if (/岗位|职责|工作内容|日常|做什么|要求|技能|jd/i.test(q)) return 'role';
  return 'other';
}

function normalizeReverseIntentForView(raw, question) {
  let intent = String(raw === null || raw === undefined ? '' : raw).trim().toLowerCase();
  if (intent === 'fit') intent = 'feedback';
  if (!VALID_REVERSE_INTENTS.includes(intent)) intent = classifyIntentForView(question);
  return intent;
}

function normalizeReverseCitationsForView(rawList) {
  const list = Array.isArray(rawList) ? rawList : [];
  const out = [];
  for (const c of list) {
    if (!c || typeof c !== 'object') continue;
    const quote = String(c.quote || '').trim();
    if (!quote) continue;
    const item = { questionId: String(c.questionId || ''), quote };
    if (Number.isInteger(c.questionIndex)) item.questionIndex = c.questionIndex;
    if (Number.isInteger(c.sentenceIndex)) item.sentenceIndex = c.sentenceIndex;
    if (typeof c.start === 'number' && Number.isFinite(c.start)) item.start = c.start;
    if (typeof c.end === 'number' && Number.isFinite(c.end)) item.end = c.end;
    out.push(item);
  }
  return out;
}

export function reverseIntentLabel(intent) {
  return REVERSE_INTENT_LABELS[intent] || REVERSE_INTENT_LABELS.other;
}

export function boundaryLabel(boundary) {
  return REVERSE_BOUNDARY_LABELS[boundary] || REVERSE_BOUNDARY_LABELS.ok;
}

export function normalizeReverseItems(interview) {
  if (!interview || typeof interview !== 'object') return [];
  const reverse = interview.reverse;
  let raw = [];
  if (Array.isArray(reverse)) raw = reverse;
  else if (reverse && typeof reverse === 'object' && Array.isArray(reverse.items)) raw = reverse.items;
  else if (reverse && typeof reverse === 'object' && (reverse.question || reverse.answer)) raw = [reverse];
  if (!raw.length && Array.isArray(interview.reverses)) raw = interview.reverses;
  const out = [];
  raw.forEach((it, idx) => {
    if (!it || typeof it !== 'object') return;
    const question = String(it.question || '').trim();
    const answer = String(it.answer || '').trim();
    if (!question && !answer) return;
    const intent = normalizeReverseIntentForView(it.intent, question);
    const boundary = ['ok', 'needs_confirmation', 'no_commitment'].includes(it.boundary) ? it.boundary : 'ok';
    out.push({
      id: String(it.id || `revq_legacy_${idx}`),
      question,
      answer,
      intent,
      intentLabel: String(it.intentLabel || reverseIntentLabel(intent)),
      boundary,
      boundaries: Array.isArray(it.boundaries) ? it.boundaries.map((x) => String(x)).filter(Boolean) : [],
      citations: normalizeReverseCitationsForView(it.citations),
      phase: it.phase === 'ending' ? 'ending' : 'during',
      at: String(it.at || ''),
    });
  });
  return out;
}

export function summarizeReversesForView({ interviews = [], jobs = [] } = {}) {
  const jobById = new Map();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (job && job.id) jobById.set(job.id, job);
  }
  const groups = new Map();
  let total = 0;
  for (const interview of Array.isArray(interviews) ? interviews : []) {
    if (!interview || typeof interview !== 'object') continue;
    const items = normalizeReverseItems(interview);
    if (!items.length) continue;
    const jobId = interview.jobId ? String(interview.jobId) : null;
    const key = jobId || '__none__';
    let group = groups.get(key);
    if (!group) {
      const job = jobId ? jobById.get(jobId) : null;
      group = {
        jobId,
        jobTitle: jobId ? (job ? String(job.title || '未命名岗位') : '岗位已删除') : '综合练习',
        company: jobId && job ? String(job.company || '') : '',
        count: 0,
        items: [],
      };
      groups.set(key, group);
    }
    for (const item of items) {
      group.items.push({
        interviewId: String(interview.id || ''),
        interviewTitle: String(interview.title || '模拟面试'),
        startedAt: String(interview.startedAt || interview.createdAt || ''),
        endedAt: String(interview.endedAt || ''),
        status: String(interview.status || ''),
        mode: modeOf(interview),
        ...item,
      });
      group.count += 1;
      total += 1;
    }
  }
  const list = Array.from(groups.values()).map((g) => ({
    ...g,
    items: g.items.slice().sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))),
  }));
  list.sort((a, b) => {
    const atA = a.items[0] ? String(a.items[0].at || '') : '';
    const atB = b.items[0] ? String(b.items[0].at || '') : '';
    return atB.localeCompare(atA) || String(a.jobTitle).localeCompare(String(b.jobTitle));
  });
  return { groups: list, total };
}

export function renderReverseListHtml(interview, { inReport = false } = {}) {
  const items = normalizeReverseItems(interview);
  if (!items.length) {
    return `<div class="empty interview-reverse-empty" data-testid="interview-reverse-empty">还没有记录反问。面试尾声可以准备 1-2 个问题，记录后会汇总到报告与复盘。</div>`;
  }
  const rows = items
    .map((it, idx) => {
      const isLast = idx === items.length - 1;
      const cites = it.citations.length
        ? `<div class="interview-reverse-cites">${it.citations
            .map((c) => {
              const label = `引用原句：「${esc(c.quote)}」`;
              if (inReport && c.questionId) {
                const startAttr = typeof c.start === 'number' ? String(c.start) : '';
                const endAttr = typeof c.end === 'number' ? String(c.end) : '';
                return `<button type="button" class="interview-cite-link" data-action="locate-answer" data-question-id="${esc(c.questionId)}" data-start="${esc(startAttr)}" data-end="${esc(endAttr)}" data-testid="interview-reverse-citation">${label}</button>`;
              }
              return `<span class="interview-cite" data-testid="interview-reverse-citation">${label}</span>`;
            })
            .join('')}</div>`
        : '';
      const boundaryTone = it.boundary === 'no_commitment' ? 'badge-warn' : it.boundary === 'needs_confirmation' ? 'badge-info' : 'badge-success';
      return `<article class="interview-reverse-item" data-testid="interview-reverse-item" data-reverse-id="${esc(it.id)}" data-intent="${esc(it.intent)}">
        <header class="interview-reverse-item-head">
          <div class="interview-log-tags">
            <span class="badge badge-muted" data-testid="interview-reverse-intent">${esc(it.intentLabel)}</span>
            <span class="badge ${boundaryTone}" data-testid="interview-reverse-boundary">${esc(boundaryLabel(it.boundary))}</span>
            ${it.phase === 'ending' ? '<span class="badge badge-muted">尾声</span>' : ''}
          </div>
          ${it.at ? `<span class="muted interview-reverse-time">${esc(fmtDateTime(it.at))}</span>` : ''}
        </header>
        <div class="interview-reverse-q"><span class="muted">我问：</span>${esc(it.question)}</div>
        <div class="interview-reverse-a" data-testid="${isLast ? 'interview-reverse-answer' : 'interview-reverse-answer-item'}"><span class="muted">面试官回答：</span>${esc(it.answer)}</div>
        ${cites}
      </article>`;
    })
    .join('');
  return `<div class="interview-reverse-list" data-testid="interview-reverse-list">${rows}</div>`;
}

function questionEvaluationStatus(q) {
  const ev = q && q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : null;
  if (!ev) return q && q.skipped ? 'skipped' : null;
  if (typeof ev.status === 'string' && ev.status) return ev.status;
  if (ev.score !== null && ev.score !== undefined && ev.score !== '' && Number.isFinite(Number(ev.score))) return 'scored';
  return q && q.skipped ? 'skipped' : 'not_assessed';
}

export function questionLogHtml(interview, { allowRescore = false, ui = {} } = {}) {
  const qs = Array.isArray(interview && interview.questions) ? interview.questions : [];
  const answered = qs.filter((q) => q && (q.answeredAt || (q.answer && q.evaluation)));
  if (!answered.length) {
    return `<div class="empty interview-log-empty">还没有作答记录。提交第一题后，这里会展示你的回答、评分、点评与参考改进回答。</div>`;
  }
  return answered
    .map((q) => {
      const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : null;
      const status = questionEvaluationStatus(q);
      const scored = status === 'scored' && ev && ev.score !== null && ev.score !== undefined && Number.isFinite(Number(ev.score));
      const score = scored ? clampScore(ev.score) : null;
      const dims = scored && ev.dimensions && typeof ev.dimensions === 'object' ? ev.dimensions : {};
      const quoteObj = ev && ev.quote && typeof ev.quote === 'object' ? ev.quote : null;
      const phrase = quoteObj && quoteObj.text ? String(quoteObj.text) : ev && ev.quotedPhrase ? String(ev.quotedPhrase) : '';
      const evidence = ev && Array.isArray(ev.evidence) ? ev.evidence : [];
      const feedback = ev && ev.feedback ? String(ev.feedback) : '';
      const strengths = ev && Array.isArray(ev.strengths) ? ev.strengths : [];
      const improvements = ev && Array.isArray(ev.improvements) ? ev.improvements : [];
      const improvedAnswer = ev && ev.improvedAnswer ? String(ev.improvedAnswer) : '';
      const num = Number.isInteger(q.index) ? q.index + 1 : 1;
      const statusBadge = status && status !== 'scored'
        ? `<span class="badge interview-status-badge status-${esc(status)}" data-testid="interview-question-status" data-status="${esc(status)}">${esc(EVALUATION_STATUS_LABELS[status] || status)}</span>`
        : '';
      const rescoreBtn = allowRescore && status === 'scoring_failed'
        ? `<button type="button" class="btn btn-sm btn-ghost" data-testid="interview-rescore" data-action="rescore" data-question-id="${esc(q.id || '')}" ${ui && ui.rescoringId === q.id ? 'disabled' : ''}>${ui && ui.rescoringId === q.id ? '重评中…' : '重新评分'}</button>`
        : '';
      const evidenceHtml = evidence.length
        ? `<div class="interview-evidence-list">${evidence.map((e) => `<span class="interview-quote">引用原话：「${esc(e && e.quote ? e.quote : '')}」</span>`).join('')}</div>`
        : phrase
          ? `<div class="interview-quote">引用原话：「${esc(phrase)}」</div>`
          : '';
      const answerHtml = q.answer
        ? `<span data-testid="interview-answer-text" data-question-id="${esc(q.id || '')}" data-start="0" data-end="${String(q.answer).length}">${esc(q.answer)}</span>`
        : '<span class="muted">（未作答）</span>';
      return `<article class="interview-log-item card" data-testid="interview-log-item" data-question-id="${esc(q.id || '')}" data-status="${esc(status || '')}">
        <header class="interview-log-head">
          <div class="interview-log-tags">
            <span class="badge">第 ${num} 题</span>
            <span class="badge badge-muted">${esc(kindLabel(q.kind))}</span>
            ${q.isFollowUp ? '<span class="badge badge-warn">追问</span>' : ''}
            ${statusBadge}
            ${rescoreBtn}
          </div>
          ${score !== null ? `<div class="interview-log-score score-${scoreTone(score)}" aria-label="本题得分 ${score}"><strong>${score}</strong><span>分</span></div>` : ''}
        </header>
        <div class="interview-log-question"><span class="muted">面试官：</span>${esc(q.text)}</div>
        <div class="interview-log-answer"><span class="muted">我的回答：</span>${answerHtml}</div>
        ${evidenceHtml}
        ${ev && scored ? `<div class="interview-log-analysis">
          ${dimBars(dims)}
          ${feedback ? `<p class="interview-feedback">${esc(feedback)}</p>` : ''}
          <div class="interview-log-lists">
            <div><h4 class="mini-title">亮点</h4>${bulletList(strengths)}</div>
            <div><h4 class="mini-title">待改进</h4>${bulletList(improvements)}</div>
          </div>
          ${improvedAnswer ? `<details class="interview-improved"><summary>查看参考改进回答</summary><div class="interview-improved-body">${esc(improvedAnswer)}</div></details>` : ''}
        </div>` : feedback ? `<div class="interview-log-analysis"><p class="interview-feedback">${esc(feedback)}</p></div>` : ''}
      </article>`;
    })
    .join('');
}

function renderRescoreBarHtml(interview, ui = {}) {
  const qs = Array.isArray(interview && interview.questions) ? interview.questions : [];
  const pending = qs.filter((q) => q && questionEvaluationStatus(q) === 'scoring_failed');
  if (!pending.length) return '';
  return `<div class="report-rescore-bar" data-testid="report-rescore-bar">
    <span class="muted">有 ${pending.length} 题已作答但未评分（待评价）</span>
    ${pending
      .map((q) => `<button type="button" class="btn btn-sm btn-ghost" data-testid="interview-rescore" data-action="rescore" data-question-id="${esc(q.id || '')}" ${ui && ui.rescoringId === q.id ? 'disabled' : ''}>${ui && ui.rescoringId === q.id ? '重评中…' : `重评第 ${Number.isInteger(q.index) ? q.index + 1 : 1} 题`}</button>`)
      .join('')}
  </div>`;
}

export function renderPracticeProgressHtml(data, practiceView) {
  if (!data || (!data.progress && !(Array.isArray(data.attempts) && data.attempts.length))) return '';
  if (practiceView && typeof practiceView.renderAttemptComparison === 'function') {
    try {
      const html = practiceView.renderAttemptComparison({ progress: data.progress, attempts: data.attempts });
      if (html) return html;
    } catch {
      // 回退到内置进度条
    }
  }
  const progress = data.progress && typeof data.progress === 'object' ? data.progress : {};
  const baseline = progress.baseline && typeof progress.baseline === 'object' ? progress.baseline : null;
  const independent = Array.isArray(progress.independent) ? progress.independent : [];
  const excluded = Array.isArray(progress.excluded) ? progress.excluded : [];
  const delta = progress.delta === null || progress.delta === undefined ? '—' : `${progress.delta > 0 ? '+' : ''}${progress.delta}`;
  const baselineText = baseline && baseline.score !== null && baseline.score !== undefined ? `${baseline.score} 分` : '暂无';
  return `<div class="practice-progress" data-testid="attempt-progress">
    <span class="badge badge-muted">基线：${esc(baselineText)}</span>
    <span class="badge badge-success">独立作答：${independent.length} 次</span>
    <span class="badge badge-info">提分：${esc(String(delta))}</span>
    ${excluded.length ? `<span class="badge badge-muted">不计入对比：${excluded.length} 次</span>` : ''}
    <span class="muted">仅对比独立作答（未看提示/示范）。</span>
  </div>`;
}

function renderPracticePanelHtml(interview, practiceView) {
  if (!practiceView || typeof practiceView.renderPracticeEntry !== 'function') return '';
  const qs = Array.isArray(interview && interview.questions) ? interview.questions : [];
  const answered = qs.filter((q) => q && (q.answeredAt || (q.answer && q.evaluation)));
  if (!answered.length) return '';
  const rows = answered
    .map((q) => {
      let entry = '';
      let fields = '';
      try {
        entry = practiceView.renderPracticeEntry({ interview, questionId: q.id }) || '';
      } catch {
        entry = '';
      }
      if (typeof practiceView.renderAttemptModeFields === 'function') {
        try {
          fields = practiceView.renderAttemptModeFields({ questionId: q.id }) || '';
        } catch {
          fields = '';
        }
      }
      if (!entry && !fields) return '';
      return `<div class="report-practice-row" data-question-id="${esc(q.id || '')}">${fields}${entry}</div>`;
    })
    .join('');
  return rows ? `<div class="report-practice-panel" data-testid="report-practice-panel">${rows}</div>` : '';
}

export function renderReportShellHtml(interview = {}, { reportView = null, practiceView = null, ui = {} } = {}) {
  const itv = interview && typeof interview === 'object' ? interview : {};
  const report = itv.report && typeof itv.report === 'object' ? itv.report : null;
  const mode = modeOf(itv);
  const questions = Array.isArray(itv.questions) ? itv.questions : [];
  const answeredCount = questions.filter((q) => q && q.answeredAt).length;
  const performance = report && report.performance && typeof report.performance === 'object' ? report.performance : null;
  const rawOverall = report
    ? report.overallScore !== undefined && report.overallScore !== null
      ? report.overallScore
      : performance && performance.overallScore !== undefined
        ? performance.overallScore
        : null
    : null;
  const overall = rawOverall !== null && rawOverall !== undefined && Number.isFinite(Number(rawOverall))
    ? clampScore(rawOverall)
    : null;
  const dims = report && report.dimensions && typeof report.dimensions === 'object' ? report.dimensions : {};
  const legacy = !report || !report.version;

  let legacyNoticeHtml = '';
  let completionHtml = '';
  let performanceHtml = '';
  let coverageHtml = '';
  let evidenceHtml = '';
  let w2Used = false;
  if (reportView && typeof reportView.renderReportBlocks === 'function') {
    try {
      const blocks = reportView.renderReportBlocks({ interview: itv }) || {};
      legacyNoticeHtml = blocks.legacyNoticeHtml || '';
      completionHtml = blocks.completionHtml || '';
      performanceHtml = blocks.performanceHtml || '';
      coverageHtml = blocks.coverageHtml || '';
      evidenceHtml = blocks.perQuestionHtml || '';
      w2Used = Boolean(legacyNoticeHtml || completionHtml || performanceHtml || coverageHtml || evidenceHtml);
    } catch {
      w2Used = false;
    }
  }
  if (!w2Used && reportView && typeof reportView.renderReportBodyHtml === 'function') {
    try {
      const body = reportView.renderReportBodyHtml({ interview: itv });
      if (body) {
        evidenceHtml = body;
        w2Used = true;
      }
    } catch {
      w2Used = false;
    }
  }
  if (!w2Used) {
    if (legacy) {
      legacyNoticeHtml = `<div class="report-legacy-notice" data-testid="report-legacy-notice">旧版评分：按旧报告字段展示，不重新计算分数。</div>`;
    }
    const completion = report && report.completion && typeof report.completion === 'object' ? report.completion : null;
    completionHtml = completion
      ? `<div class="report-slot-block" data-testid="report-completion"><h4 class="mini-title">完成度</h4><p class="muted">已作答 ${esc(String(completion.answered ?? answeredCount))} / ${esc(String(completion.total ?? questions.length))} 题${completion.scored !== undefined ? ` · 已评分 ${esc(String(completion.scored))} 题` : ''}</p></div>`
      : `<div class="report-slot-placeholder" data-testid="report-completion-placeholder">${answeredCount ? `已作答 ${answeredCount} 题` : '暂无作答'} · 完成度区块待接入</div>`;
    const strengths = report && Array.isArray(report.strengths) ? report.strengths : [];
    const weaknesses = report && Array.isArray(report.weaknesses) ? report.weaknesses : [];
    const suggestions = report && Array.isArray(report.suggestions) ? report.suggestions : [];
    performanceHtml = `${report && report.summary ? `<p class="interview-report-summary">${esc(report.summary)}</p>` : ''}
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
        </div>
      </div>`;
    const coverage = report && Array.isArray(report.coverage) ? report.coverage : [];
    coverageHtml = coverage.length
      ? `<div class="report-slot-block" data-testid="report-coverage"><h4 class="mini-title">岗位要求覆盖</h4><ul class="interview-bullets">${coverage.map((c) => `<li>${esc((c && c.requirement) || '')}：${esc((c && c.status) || '')}${c && c.note ? `（${esc(c.note)}）` : ''}</li>`).join('')}</ul></div>`
      : `<div class="report-slot-placeholder" data-testid="report-coverage-placeholder">岗位要求覆盖情况待接入</div>`;
    evidenceHtml = `<div class="interview-log" data-testid="interview-log">${questionLogHtml(itv, { allowRescore: true, ui })}</div>`;
  } else {
    const rescoreBar = renderRescoreBarHtml(itv, ui);
    const originLog = `<details class="report-answer-origin" data-testid="report-answer-origin"><summary>回答原文（可定位引用）</summary><div class="interview-log" data-testid="interview-log">${questionLogHtml(itv, { allowRescore: false, ui })}</div></details>`;
    evidenceHtml = `${evidenceHtml}${rescoreBar}${originLog}`;
  }

  const practicePanel = renderPracticePanelHtml(itv, practiceView);
  const retrySlotHtml = `${practicePanel}
    <div class="interview-report-actions interview-report-retry-actions">
      <button type="button" class="btn btn-primary" data-testid="interview-retry" ${ui.retrying ? 'disabled' : ''}>${ui.retrying ? '正在准备复练…' : '再练一次（复练薄弱题）'}</button>
    </div>`;
  const reverseSlotHtml = renderReverseListHtml(itv, { inReport: true });
  const scoreRing = overall !== null
    ? `<div class="interview-score-ring score-${scoreTone(overall)}" aria-label="综合得分 ${overall}"><strong>${overall}</strong><span>综合得分</span></div>`
    : `<div class="interview-score-ring score-empty" aria-label="综合得分暂缺"><strong>—</strong><span>综合得分</span></div>`;

  return `<section class="card interview-report" data-testid="interview-report">
    <div class="report-shell" data-testid="report-shell">
      ${legacyNoticeHtml}
      <div class="interview-report-head">
        <div>
          <div class="interview-tags">
            <span class="badge badge-success">已完成</span>
            <span class="badge badge-mode badge-mode-${esc(mode)}" data-testid="interview-mode-badge">${esc(MODE_LABELS[mode])}</span>
            <span class="badge badge-muted">${esc(styleLabel(itv.style))}</span>
            <span class="badge badge-muted">${esc(itv.round || '综合')}</span>
          </div>
          <h3 class="section-title interview-report-title">${esc(itv.title || '模拟面试报告')}</h3>
          <p class="muted interview-report-meta">${itv.endedAt ? `结束时间：${esc(fmtDateTime(itv.endedAt))}` : ''} · 已作答 ${answeredCount} 题 · ${esc(snapshotSourceText(itv))}</p>
        </div>
        ${scoreRing}
      </div>
      <div class="report-slots">
        <div class="report-slot" data-slot="report-completeness" data-testid="report-slot-completeness">${completionHtml}</div>
        <div class="report-slot" data-slot="report-performance" data-testid="report-slot-performance">${performanceHtml}</div>
        <div class="report-slot" data-slot="report-coverage" data-testid="report-slot-coverage">${coverageHtml}</div>
        <div class="report-slot" data-slot="report-evidence" data-testid="report-slot-evidence">${evidenceHtml}</div>
        <div class="report-slot" data-slot="report-retry" data-testid="report-slot-retry">${retrySlotHtml}</div>
        <div class="report-slot" data-slot="report-reverses" data-testid="report-slot-reverses">${reverseSlotHtml}</div>
      </div>
      <div class="interview-report-actions">
        <button type="button" class="btn btn-ghost" data-testid="interview-print" data-action="print">打印 / 导出报告</button>
        <button type="button" class="btn btn-ghost" data-action="back-setup">返回准备区</button>
      </div>
    </div>
  </section>`;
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
    const initialQuery = parseInterviewQuery(ctx.params);
    const context = {
      from: initialQuery.from || '',
      applicationId: initialQuery.applicationId || '',
    };
    const setup = {
      jobId: '',
      resumeId: '',
      resumeManuallyChosen: false,
      mode: initialQuery.mode || 'real',
      practiceScope: 'full',
      practiceAbility: '',
      questionId: initialQuery.questionId || '',
      style: 'standard',
      round: '综合',
      durationMin: 15,
    };
    if (initialQuery.jobId) {
      const jobs0 = Array.isArray(state0.jobs) ? state0.jobs : [];
      if (jobs0.some((j) => j && j.id === initialQuery.jobId)) setup.jobId = initialQuery.jobId;
    }
    let reportView = null;
    let practiceView = null;
    try {
      reportView = await import('../lib/interview-report-view.js');
    } catch {
      reportView = null;
    }
    try {
      practiceView = await import('../lib/interview-practice-view.js');
    } catch {
      practiceView = null;
    }
    let mode = 'setup'; // setup | loading | room | report
    let session = null;
    let draftAnswer = '';
    let draftReverse = '';
    let reverseAnswer = '';
    let practiceProgress = null;
    const ui = {
      starting: false,
      submitting: false,
      finishing: false,
      retrying: false,
      reversing: false,
      rescoringId: '',
      hinting: false,
      exampleLoading: false,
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
        const params = new URLSearchParams();
        if (id) params.set('id', id);
        if (context.from) params.set('from', context.from);
        if (!id && normalizeInterviewModeValue(setup.mode) === 'practice') params.set('mode', 'practice');
        const query = params.toString();
        const target = query ? `#/interview?${query}` : '#/interview';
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
      const appSnapshot = selectedJob ? applicationSnapshotForJob(applications, selectedJob.id) : null;
      const snapshotName = appSnapshot ? appSnapshot.name || '投递时简历快照' : '';

      let bodyHtml = '';
      if (mode === 'loading') {
        bodyHtml = `<section class="card interview-loading"><span class="muted">正在加载模拟面试会话…</span></section>`;
      } else if (mode === 'room' && session && session.status !== 'completed') {
        bodyHtml = roomHtml(session);
      } else if (mode === 'report' && session) {
        bodyHtml = reportHtml(session) + historyHtml(interviews);
      } else {
        // 只在准备区预选。用户主动选回「个人经历库」也算手动选择。
        if (!setup.resumeManuallyChosen) {
          setup.resumeId = defaultResumeIdForJob(selectedJob, resumes);
        } else if (setup.resumeId && !resumes.some((resume) => resume.id === setup.resumeId)) {
          setup.resumeId = '';
        }
        bodyHtml = setupHtml(jobs, resumes, snapshotName, appSnapshot) + historyHtml(interviews);
      }

      container.innerHTML = `<div class="interview-view" data-testid="interview-view">
        <div class="page-header interview-page-head">
          <div>
            <h2 class="page-title">AI 模拟面试</h2>
            <p class="page-sub">基于岗位 JD 与简历出题，逐题评估并生成五维能力报告。</p>
          </div>
          ${context.from ? renderBackLinkHtml(context.from) : ''}
        </div>
        ${bodyHtml}
      </div>`;
      bind(jobs, resumes, applications, interviews);
    }

    function setupHtml(jobs, resumes, snapshotName, lockedSnapshot) {
      const currentMode = normalizeInterviewModeValue(setup.mode);
      const isPractice = currentMode === 'practice';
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
      const resumeFieldHtml = !isPractice && lockedSnapshot
        ? `<div class="field">
            <label class="label" for="interview-resume">简历版本（已锁定投递快照）</label>
            <select id="interview-resume" class="select" data-testid="interview-resume" aria-label="简历版本（已由投递快照锁定）" title="${esc(snapshotName)}" disabled>
              <option value="${esc(lockedSnapshot.resumeId || '')}" selected>${esc(snapshotName)}（投递快照）</option>
            </select>
          </div>`
        : `<div class="field">
            <label class="label" for="interview-resume">简历版本</label>
            <select id="interview-resume" class="select" data-testid="interview-resume" aria-label="选择简历版本">
              <option value="" ${setup.resumeId === '' ? 'selected' : ''}>使用个人经历库</option>
              ${resumeOptions}
            </select>
          </div>`;
      const snapshotHint = !isPractice && lockedSnapshot
        ? `<p class="interview-hint" data-testid="interview-snapshot-hint">本场使用：投递快照「${esc(snapshotName)}」；之后修改原简历不会影响本场面试。</p>`
        : isPractice
          ? `<p class="interview-hint" data-testid="interview-practice-hint">专项训练可选择其他简历版本，仅影响本场练习，不改变投递进度与投递快照。</p>`
          : '';
      const practiceFieldsHtml = isPractice
        ? `<div class="interview-practice-fields">
            <div class="field">
              <label class="label" for="interview-practice-scope">训练范围</label>
              <select id="interview-practice-scope" class="select" data-testid="interview-practice-scope" aria-label="选择专项训练范围">
                <option value="full" ${setup.practiceScope === 'full' ? 'selected' : ''}>完整流程</option>
                <option value="single_ability" ${setup.practiceScope === 'single_ability' ? 'selected' : ''}>单一能力</option>
              </select>
            </div>
            ${setup.practiceScope === 'single_ability'
              ? `<div class="field">
                  <label class="label" for="interview-practice-ability">能力项</label>
                  <input id="interview-practice-ability" class="input" type="text" data-testid="interview-practice-ability" list="interview-ability-options" value="${esc(setup.practiceAbility || '')}" placeholder="如：经历复盘、数据分析、岗位理解" autocomplete="off">
                  <datalist id="interview-ability-options">
                    <option value="自我表达"></option>
                    <option value="经历复盘"></option>
                    <option value="岗位理解"></option>
                    <option value="行为面试"></option>
                    <option value="专业技能"></option>
                    <option value="数据分析"></option>
                  </datalist>
                </div>`
              : ''}
          </div>`
        : '';

      return `<section class="card interview-setup" data-testid="interview-setup">
        <h3 class="section-title">准备面试</h3>
        <div class="interview-mode-tabs" role="tablist" aria-label="面试模式" data-testid="interview-mode-tabs">
          <button type="button" role="tab" class="interview-mode-tab ${currentMode === 'real' ? 'active' : ''}" data-action="set-mode" data-mode="real" data-testid="interview-mode-tab-real" aria-selected="${currentMode === 'real' ? 'true' : 'false'}">真实模拟</button>
          <button type="button" role="tab" class="interview-mode-tab ${currentMode === 'practice' ? 'active' : ''}" data-action="set-mode" data-mode="practice" data-testid="interview-mode-tab-practice" aria-selected="${currentMode === 'practice' ? 'true' : 'false'}">专项训练</button>
        </div>
        <p class="interview-mode-desc muted" data-testid="interview-mode-desc">${currentMode === 'practice' ? '可选其他简历版本或单一能力专项训练，不改变真实投递进度。' : '按投递快照走完整流程，结果进入报告与复盘。'}</p>
        ${practiceFieldsHtml}
        <div class="interview-setup-grid">
          <div class="field">
            <label class="label" for="interview-job">目标岗位</label>
            <select id="interview-job" class="select" data-testid="interview-job" aria-label="选择目标岗位">
              <option value="" ${setup.jobId === '' ? 'selected' : ''}>不指定岗位（综合练习）</option>
              ${jobOptions}
            </select>
          </div>
          ${resumeFieldHtml}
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
          <span class="muted">结束后生成报告，可复练薄弱题。</span>
        </div>
      </section>`;
    }

    function practiceRoomHtml(interview) {
      const isPractice = modeOf(interview) === 'practice' || Boolean(interview.retryOf || interview.retryQuestion);
      if (!isPractice) return '';
      const rq = interview.retryQuestion && typeof interview.retryQuestion === 'object' ? interview.retryQuestion : null;
      const attemptMode = attemptModeOf(interview);
      const attemptLocked = (Array.isArray(interview.questions) ? interview.questions : []).some((q) => q && q.answeredAt);
      const rqEval = rq && rq.evaluation && typeof rq.evaluation === 'object' ? rq.evaluation : null;
      const rqScore =
        rqEval && rqEval.score !== null && rqEval.score !== undefined && Number.isFinite(Number(rqEval.score))
          ? clampScore(rqEval.score)
          : null;
      const hints = Array.isArray(interview.hints) ? interview.hints : [];
      const comparisonHtml = rq
        ? `<div class="practice-origin" data-testid="retry-origin">
            <div class="practice-origin-row"><span class="muted">原题：</span><strong>${esc(rq.text || '')}</strong></div>
            <div class="practice-origin-row"><span class="muted">上次回答：</span><span>${esc(rq.answer || '（未作答）')}</span></div>
            <div class="practice-origin-row"><span class="muted">上次评分：</span>${rqScore !== null ? `${rqScore} 分` : esc(rqEval && rqEval.status ? EVALUATION_STATUS_LABELS[rqEval.status] || rqEval.status : '未评分')}${rqEval && rqEval.feedback ? ` · ${esc(rqEval.feedback)}` : ''}</div>
            ${interview.constraint ? `<div class="practice-origin-row"><span class="muted">本次约束：</span>${esc(interview.constraint)}</div>` : ''}
          </div>`
        : '';
      return `<section class="card practice-banner" data-testid="interview-practice-banner">
        <div class="practice-banner-head">
          <div class="interview-tags">
            <span class="badge badge-muted" data-testid="interview-attempt-mode-badge">${esc(ATTEMPT_MODE_LABELS[attemptMode] || ATTEMPT_MODE_LABELS.independent)}</span>
            ${interview.assisted ? '<span class="badge badge-warn">已使用协助（不计入独立对比）</span>' : ''}
          </div>
          <div class="practice-banner-actions">
            <button type="button" class="btn btn-sm btn-ghost" data-testid="interview-hint" ${ui.hinting || attemptLocked ? 'disabled' : ''} ${attemptLocked ? 'title="已作答，协助等级已锁定"' : ''}>${ui.hinting ? '获取提示中…' : '获取提示'}</button>
            <button type="button" class="btn btn-sm btn-ghost" data-testid="interview-example" ${ui.exampleLoading || attemptLocked ? 'disabled' : ''} ${attemptLocked ? 'title="已作答，协助等级已锁定"' : ''}>${ui.exampleLoading ? '加载示范中…' : '查看示范'}</button>
          </div>
        </div>
        ${attemptLocked ? '<p class="muted practice-locked-note" data-testid="attempt-locked-note">本题已作答，提示/示范入口已锁定（协助等级不可再变更）。</p>' : ''}
        ${comparisonHtml}
        ${hints.length ? `<ul class="practice-hints">${hints.map((h) => `<li><span class="badge badge-muted">提示 ${esc(String((h && h.level) || 1))}</span> ${esc((h && h.text) || '')}</li>`).join('')}</ul>` : ''}
        ${interview.example && interview.example.text ? `<div class="practice-example"><strong>示范：</strong>${esc(interview.example.text)}</div>` : ''}
        ${renderPracticeProgressHtml(practiceProgress, practiceView)}
      </section>`;
    }

    function roomHtml(interview) {
      const qs = Array.isArray(interview.questions) ? interview.questions : [];
      const current = currentQuestionOf(interview);
      const answeredCount = qs.filter((q) => q && q.answeredAt).length;
      const plannedCount = Array.isArray(interview.planned) && interview.planned.length ? interview.planned.length : 0;
      const total = Math.max(plannedCount, qs.length, 1);
      const currentPos = current ? qs.indexOf(current) + 1 : Math.max(answeredCount, total);
      const posLabel = Math.min(Math.max(currentPos, 1), total);
      const mode = modeOf(interview);

      return `<section class="interview-room" data-testid="interview-room">
        <div class="card interview-room-head">
          <div class="interview-room-title">
            <h3 class="section-title">${esc(interview.title || '模拟面试')}</h3>
            <div class="interview-tags">
              <span class="badge badge-warn">进行中</span>
              <span class="badge badge-mode badge-mode-${esc(mode)}" data-testid="interview-mode-badge">${esc(MODE_LABELS[mode])}</span>
              <span class="badge badge-muted">${esc(styleLabel(interview.style))}</span>
              <span class="badge badge-muted">${esc(interview.round || '综合')}</span>
              <span class="badge badge-muted">${esc(String(interview.durationMin || 15))} 分钟</span>
              <span class="badge badge-muted">已作答 ${answeredCount} 题</span>
            </div>
            <p class="muted interview-room-meta">进度：第 ${posLabel} / ${total} 题 · ${esc(snapshotSourceText(interview))}</p>
          </div>
          <div class="interview-progress-pill" aria-live="polite">
            <strong>${posLabel}</strong><span>/ ${total}</span>
          </div>
        </div>

        ${practiceRoomHtml(interview)}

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
              <div class="interview-answer-buttons">
                <button type="button" class="btn btn-ghost" data-testid="interview-skip" ${ui.submitting ? 'disabled' : ''}>跳过本题</button>
                <button type="button" class="btn btn-primary" data-testid="interview-submit" ${ui.submitting ? 'disabled' : ''}>
                  ${ui.submitting ? '正在评估回答…' : '提交回答'}
                </button>
              </div>
            </div>
          </div>
        </section>` : `<section class="card interview-done-card" data-testid="interview-all-done">
          <strong>全部问题已答完</strong>
          <p class="muted">点击下方「结束面试并生成报告」，查看综合得分、五维能力与复练建议。</p>
        </section>`}

        <div class="interview-room-actions">
          <button type="button" class="btn btn-ghost" data-action="back-setup">返回准备区</button>
          <button type="button" class="btn btn-primary" data-testid="interview-finish" ${ui.finishing ? 'disabled' : ''}>
            ${ui.finishing ? '正在生成报告…' : '结束面试并生成报告'}
          </button>
        </div>

        <section class="card interview-reverse-card" data-testid="interview-reverse-card">
          <div class="section-head">
            <h3 class="section-title">反问面试官</h3>
            <span class="muted" data-testid="interview-reverse-phase">${current ? '可随时记录，结束后汇总到报告' : '面试尾声，可继续补充反问'}</span>
          </div>
          <p class="muted">1-2 个关于团队、岗位或业务的问题；回答结合岗位与上下文，不编造具体薪资或内部信息。</p>
          <div class="field">
            <textarea class="textarea interview-reverse-input" data-testid="interview-reverse-input" aria-label="你想反问面试官的问题" rows="2" placeholder="例如：这个岗位未来一年的核心目标是什么？" ${ui.reversing ? 'disabled' : ''}>${esc(draftReverse)}</textarea>
            <div class="interview-answer-actions">
              <span class="muted">反问回答不计入评分。</span>
              <button type="button" class="btn btn-ghost" data-testid="interview-reverse-submit" ${ui.reversing ? 'disabled' : ''}>${ui.reversing ? '思考中…' : '提交反问'}</button>
            </div>
          </div>
          ${renderReverseListHtml(interview, { inReport: false })}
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
      return renderReportShellHtml(interview, { reportView, practiceView, ui });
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
          const rawScore = it.report ? it.report.overallScore : null;
          const score = rawScore !== null && rawScore !== undefined && Number.isFinite(Number(rawScore)) ? clampScore(rawScore) : null;
          const qs = Array.isArray(it.questions) ? it.questions : [];
          const answeredCount = qs.filter((q) => q && q.answeredAt).length;
          const itMode = modeOf(it);
          const reverseCount = normalizeReverseItems(it).length;
          const isRetry = Boolean(it.retryOf || it.retryQuestion || it.attemptOf);
          return `<article class="interview-history-item" data-testid="interview-history-item">
            <div class="history-main">
              <div class="history-title-row">
                <strong class="history-title">${esc(it.title || '模拟面试')}</strong>
                ${completed ? `<span class="badge badge-success">已完成${score !== null ? ` · ${score} 分` : ''}</span>` : '<span class="badge badge-warn">进行中</span>'}
                <span class="badge badge-muted" data-testid="interview-history-mode">${esc(MODE_LABELS[itMode])}</span>
                ${isRetry ? '<span class="badge badge-warn" data-testid="interview-history-retry">复练</span>' : ''}
                ${reverseCount ? `<span class="badge badge-info" data-testid="interview-history-reverse-count">反问 ${reverseCount}</span>` : ''}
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

      qa('[data-action="set-mode"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMode = normalizeInterviewModeValue(btn.getAttribute('data-mode'));
          if (setup.mode === nextMode) return;
          setup.mode = nextMode;
          if (nextMode === 'real') setup.practiceScope = setup.practiceScope || 'full';
          render();
        });
      });
      const scopeSel = q('[data-testid="interview-practice-scope"]');
      if (scopeSel) {
        scopeSel.addEventListener('change', (e) => {
          setup.practiceScope = e.target.value === 'single_ability' ? 'single_ability' : 'full';
          render();
        });
      }
      const abilityInput = q('[data-testid="interview-practice-ability"]');
      if (abilityInput) {
        abilityInput.addEventListener('input', (e) => {
          setup.practiceAbility = e.target.value;
        });
      }

      const jobSel = q('[data-testid="interview-job"]');
      if (jobSel) {
        jobSel.addEventListener('change', (e) => {
          if (setup.jobId === e.target.value) return;
          setup.jobId = e.target.value || '';
          setup.resumeManuallyChosen = false;
          render();
        });
      }
      const resumeSel = q('[data-testid="interview-resume"]');
      if (resumeSel) {
        resumeSel.addEventListener('change', (e) => {
          setup.resumeId = e.target.value || '';
          setup.resumeManuallyChosen = true;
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

      const skipBtn = q('[data-testid="interview-skip"]');
      if (skipBtn) skipBtn.addEventListener('click', skipCurrent);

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

      qa('[data-testid="practice-entry"]').forEach((entry) => {
        entry.addEventListener('click', (e) => {
          if (e && typeof e.preventDefault === 'function') e.preventDefault();
          const row = entry.closest('.report-practice-row') || entry.closest('[data-question-id]');
          let questionId = entry.getAttribute('data-question-id') || '';
          if (!questionId && row) questionId = row.getAttribute('data-question-id') || '';
          const modeEl = row ? row.querySelector('[data-testid="attempt-mode"]') : null;
          let attemptMode = 'independent';
          if (modeEl) {
            if (typeof modeEl.value === 'string' && modeEl.value) attemptMode = modeEl.value;
            else {
              const checked = modeEl.querySelector ? modeEl.querySelector('input:checked') : null;
              const select = modeEl.querySelector ? modeEl.querySelector('select') : null;
              const inner = checked || select || (modeEl.querySelector ? modeEl.querySelector('input, textarea') : null);
              if (inner && typeof inner.value === 'string' && inner.value) attemptMode = inner.value;
            }
          }
          let constraint = '';
          const constraintEl = row ? row.querySelector('[data-testid="attempt-constraint"]') : null;
          if (constraintEl) {
            if (typeof constraintEl.value === 'string') constraint = constraintEl.value;
            else if (constraintEl.querySelector) {
              const inner = constraintEl.querySelector('input, textarea');
              if (inner && typeof inner.value === 'string') constraint = inner.value;
            }
          }
          startPracticeRetry(questionId, attemptMode, String(constraint || '').trim());
        });
      });

      qa('[data-testid="interview-rescore"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const qid = btn.getAttribute('data-question-id') || '';
          if (qid) rescoreQuestion(qid);
        });
      });

      qa('[data-action="locate-answer"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          locateAnswer(
            btn.getAttribute('data-question-id') || '',
            btn.getAttribute('data-start'),
            btn.getAttribute('data-end')
          );
        });
      });

      const hintBtn = q('[data-testid="interview-hint"]');
      if (hintBtn) hintBtn.addEventListener('click', requestHint);
      const exampleBtn = q('[data-testid="interview-example"]');
      if (exampleBtn) exampleBtn.addEventListener('click', requestExample);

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
      const currentMode = normalizeInterviewModeValue(setup.mode);
      if (currentMode === 'practice' && setup.practiceScope === 'single_ability' && !String(setup.practiceAbility || '').trim()) {
        safeToast('请填写要专项训练的能力项', 'warn');
        const el = container.querySelector('[data-testid="interview-practice-ability"]');
        if (el && typeof el.focus === 'function') el.focus();
        return;
      }
      ui.starting = true;
      render();
      try {
        const lockedSnapshot = setup.jobId ? applicationSnapshotForJob(getState().applications, setup.jobId) : null;
        const body = buildStartPayload(
          { ...setup, mode: currentMode },
          { hasLockedSnapshot: Boolean(lockedSnapshot) }
        );
        const res = await ctx.api('POST', '/interviews', body);
        const interview = res && res.interview ? res.interview : null;
        if (!interview) throw new Error('创建模拟面试失败：响应缺少会话数据');
        session = interview;
        mode = interview.status === 'completed' ? 'report' : 'room';
        draftAnswer = '';
        draftReverse = '';
        reverseAnswer = '';
        practiceProgress = null;
        setHash(interview.id);
        await refreshState();
        safeToast(currentMode === 'practice' ? '专项训练已开始' : '模拟面试已开始，祝你好运！', 'success');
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

    async function skipCurrent() {
      if (ui.submitting || !session) return;
      const current = currentQuestionOf(session);
      if (!current) {
        safeToast('全部问题已答完，请点击「结束面试并生成报告」', 'info');
        return;
      }
      ui.submitting = true;
      render();
      try {
        const res = await ctx.api('POST', `/interviews/${encodeURIComponent(session.id)}/answer`, {
          skipped: true,
          questionId: current.id,
        });
        if (!res || !res.interview) throw new Error('跳过失败：响应缺少会话数据');
        session = res.interview;
        draftAnswer = '';
        if (!res.nextQuestion) safeToast('全部问题已答完，点击「结束面试并生成报告」查看结果', 'info');
        else safeToast('已跳过本题', 'info');
        await refreshState();
      } catch (err) {
        safeToast((err && err.message) || '跳过本题失败，请稍后重试', 'error');
      } finally {
        ui.submitting = false;
        render();
      }
    }

    async function rescoreQuestion(questionId) {
      if (!questionId || ui.rescoringId || !session) return;
      ui.rescoringId = questionId;
      render();
      try {
        const res = await ctx.api(
          'POST',
          `/interviews/${encodeURIComponent(session.id)}/questions/${encodeURIComponent(questionId)}/rescore`,
          {}
        );
        if (res && res.interview) session = res.interview;
        else if (res && res.evaluation) {
          const questions = (Array.isArray(session.questions) ? session.questions : []).map((q) =>
            q && q.id === questionId ? { ...q, evaluation: res.evaluation } : q
          );
          session = { ...session, questions };
        }
        await refreshState();
        safeToast('已重新评分', 'success');
      } catch (err) {
        safeToast((err && err.message) || '重新评分失败，请稍后重试', 'error');
      } finally {
        ui.rescoringId = '';
        render();
      }
    }

    function locateAnswer(questionId, start, end) {
      const logs = Array.from(container.querySelectorAll('[data-testid="interview-log-item"]'));
      let item = questionId ? logs.find((n) => n.getAttribute('data-question-id') === questionId) || null : null;
      if (!item && questionId) {
        item =
          Array.from(container.querySelectorAll('[data-question-id]')).find(
            (n) => n.getAttribute('data-question-id') === questionId
          ) || null;
      }
      if (!item) {
        safeToast('未找到对应的回答原文', 'info');
        return;
      }
      const details = item.closest('details');
      if (details && !details.open) details.open = true;
      container.querySelectorAll('.interview-answer-highlight').forEach((el) => {
        const parent = el.parentNode;
        if (parent) {
          parent.replaceChild(document.createTextNode(el.textContent || ''), el);
          if (typeof parent.normalize === 'function') parent.normalize();
        }
      });
      const textEl =
        item.querySelector('[data-testid="interview-answer-text"]') ||
        item.querySelector('[data-testid="report-answer-excerpt"], .report-answer-excerpt');
      if (textEl) {
        const full = textEl.textContent || '';
        let s = Number(start);
        let e = Number(end);
        if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e > full.length || e <= s) {
          s = 0;
          e = full.length;
        }
        if (e > s) {
          textEl.innerHTML = `${esc(full.slice(0, s))}<mark class="interview-answer-highlight" data-testid="interview-answer-highlight">${esc(full.slice(s, e))}</mark>${esc(full.slice(e))}`;
        }
      }
      container.querySelectorAll('.interview-log-located').forEach((el) => {
        if (el !== item) el.classList.remove('interview-log-located');
      });
      item.classList.add('interview-log-located');
      try {
        if (typeof item.scrollIntoView === 'function') item.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch {
        // ignore scroll errors
      }
    }

    async function loadPracticeProgress(interview) {
      if (!practiceView || !interview || !interview.id || modeOf(interview) !== 'practice' || !interview.retryOf) {
        practiceProgress = null;
        return;
      }
      const qid =
        (interview.attemptOf && interview.attemptOf.questionId) ||
        (interview.retryQuestion && interview.retryQuestion.questionId) ||
        '';
      try {
        const res = await ctx.api(
          'GET',
          `/interviews/${encodeURIComponent(interview.id)}/retry-summary${qid ? `?questionId=${encodeURIComponent(qid)}` : ''}`
        );
        practiceProgress =
          res && typeof res === 'object'
            ? {
                progress: res.progress && typeof res.progress === 'object' ? res.progress : null,
                attempts: Array.isArray(res.attempts) ? res.attempts : [],
              }
            : null;
      } catch {
        practiceProgress = null;
      }
    }

    async function requestHint() {
      if (ui.hinting || !session) return;
      const current = currentQuestionOf(session);
      ui.hinting = true;
      render();
      try {
        const body = current ? { questionId: current.id } : {};
        const res = await ctx.api('POST', `/interviews/${encodeURIComponent(session.id)}/hint`, body);
        if (res && res.interview) {
          session = res.interview;
        } else {
          const hint =
            res && res.hint && typeof res.hint === 'object'
              ? res.hint
              : { level: 1, text: res && res.text ? String(res.text) : '先给结论，再按背景、行动、结果组织回答。' };
          const prev = Array.isArray(session.hints) ? session.hints : [];
          const nextMode = attemptModeOf(session) === 'after_example' ? 'after_example' : 'hinted';
          session = {
            ...session,
            hints: [...prev, { at: new Date().toISOString(), level: hint.level || 1, text: hint.text || '', requested: true }],
            attemptMode: res && res.attemptMode ? res.attemptMode : nextMode,
            assisted: true,
          };
        }
        await refreshState();
        safeToast('已获取提示，本次记为提示后作答', 'info');
      } catch (err) {
        safeToast((err && err.message) || '获取提示失败，请稍后重试', 'error');
      } finally {
        ui.hinting = false;
        render();
      }
    }

    async function requestExample() {
      if (ui.exampleLoading || !session) return;
      const current = currentQuestionOf(session);
      ui.exampleLoading = true;
      render();
      try {
        const body = current ? { questionId: current.id } : {};
        const res = await ctx.api('POST', `/interviews/${encodeURIComponent(session.id)}/example`, body);
        if (res && res.interview) {
          session = res.interview;
        } else {
          const example =
            res && res.example && typeof res.example === 'object'
              ? res.example
              : { text: res && res.text ? String(res.text) : '参考示范：先给结论，再用 STAR 结构与量化结果展开。', at: new Date().toISOString() };
          session = {
            ...session,
            example,
            exampleViewedAt: example.at || new Date().toISOString(),
            attemptMode: res && res.attemptMode ? res.attemptMode : 'after_example',
            assisted: true,
          };
        }
        await refreshState();
        safeToast('已查看示范，本次记为看示范后作答', 'info');
      } catch (err) {
        safeToast((err && err.message) || '加载示范失败，请稍后重试', 'error');
      } finally {
        ui.exampleLoading = false;
        render();
      }
    }

    async function startPracticeRetry(questionId = '', attemptMode = 'independent', constraint = '') {
      if (ui.retrying || !session) return;
      ui.retrying = true;
      render();
      try {
        const body = {};
        if (questionId) body.questionId = questionId;
        if (attemptMode) body.attemptMode = attemptMode;
        if (constraint) body.constraint = constraint;
        const res = await ctx.api('POST', `/interviews/${encodeURIComponent(session.id)}/retry`, body);
        const interview = res && res.interview ? res.interview : null;
        if (!interview) throw new Error('创建复练会话失败：响应缺少会话数据');
        session = interview;
        mode = interview.status === 'completed' ? 'report' : 'room';
        draftAnswer = '';
        draftReverse = '';
        reverseAnswer = '';
        practiceProgress = null;
        await loadPracticeProgress(session);
        setHash(interview.id);
        await refreshState();
        safeToast('已进入原题复练，仅独立作答计入进步对比', 'success');
      } catch (err) {
        safeToast((err && err.message) || '进入复练失败，请稍后重试', 'error');
      } finally {
        ui.retrying = false;
        render();
      }
    }

    async function retryInterview() {
      return startPracticeRetry('', '', '');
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
        const allDone = !currentQuestionOf(session);
        const phase = session.status === 'completed' || allDone ? 'ending' : 'during';
        const res = await ctx.api('POST', `/interviews/${encodeURIComponent(session.id)}/reverse`, { question, phase });
        if (res && res.interview) {
          session = res.interview;
        } else if (res && res.reverse && Array.isArray(res.reverse.items)) {
          session = { ...session, reverse: res.reverse };
        } else {
          const answer = res && res.answer ? String(res.answer) : '暂时没有获取到反问建议，请稍后再试。';
          const existing = normalizeReverseItems(session);
          const item = {
            id: `revq_local_${Date.now()}`,
            question,
            answer,
            intent: (res && res.intent) || 'other',
            intentLabel: (res && res.intentLabel) || '',
            boundary: (res && res.boundary) || 'ok',
            boundaries: (res && Array.isArray(res.boundaries) && res.boundaries) || [],
            citations: (res && Array.isArray(res.citations) && res.citations) || [],
            phase,
            at: new Date().toISOString(),
          };
          session = {
            ...session,
            reverse: { items: [...existing, item], updatedAt: new Date().toISOString() },
          };
        }
        reverseAnswer = res && res.answer ? String(res.answer) : '';
        draftReverse = '';
        await refreshState();
        safeToast('反问已记录，会汇总到报告与复盘', 'success');
      } catch (err) {
        safeToast((err && err.message) || '提交反问失败，请稍后重试', 'error');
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
      practiceProgress = null;
      await loadPracticeProgress(interview);
      setHash(interview.id);
      render();
    }

    // 初次渲染
    const initialId = initialQuery.id || null;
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

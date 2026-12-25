// JobFlow 模拟面试 P0 · 可核对报告（完成度与表现分离、只聚合 scored、旧报告兼容）
// 设计借鉴：
// - Light-Interview (xgwangdl/AI-Interview, Apache-2.0)：报告只汇总已存 evaluation，
//   无评分时综合分留空而不是补默认值（PracticeReportService 思路）。
// - Interview Master (chen3tu/interview-master-skill, MIT)：证据/引文定位、coverage 与 quality 分离、
//   未评估/证据不足与回答错误分开记录。
// 本文件为独立 JS 实现，未复制第三方源码或提示词原文。

import {
  EVALUATION_STATUSES,
  INTERVIEW_P0_VERSION,
  nowIso,
} from '../shared/model.mjs';
import { evidenceFor } from './p0-score.mjs';

const DIMENSION_KEYS = ['content', 'structure', 'evidence', 'depth', 'clarity'];
const DIMENSION_LABELS = {
  content: '内容相关性',
  structure: '逻辑结构',
  evidence: '数据与证据',
  depth: '思考深度',
  clarity: '表达清晰度',
};

function str(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function arr(v) {
  return Array.isArray(v) ? v : [];
}

function truncate(text, max) {
  const s = String(text == null ? '' : text);
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 1))}…`;
}

function normKey(text) {
  return String(text || '').replace(/\s+/g, '').toLowerCase();
}

function uniqStrings(list, limit = 5) {
  const out = [];
  const seen = new Set();
  for (const item of arr(list)) {
    const t = str(item);
    if (!t) continue;
    const key = normKey(t);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

function shortQuestion(text, max = 40) {
  return truncate(str(text).replace(/\s+/g, ' '), max);
}

function clampScore(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function finiteScore(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 按 §2.8 旧数据规则推断 evaluation 状态；无 evaluation 返回 null。 */
export function evaluationStatusOf(evaluation) {
  if (!evaluation || typeof evaluation !== 'object') return null;
  if (typeof evaluation.status === 'string' && EVALUATION_STATUSES.includes(evaluation.status)) {
    return evaluation.status;
  }
  if (finiteScore(evaluation.score) !== null) return 'scored'; // 旧版评分
  return 'not_assessed';
}

function zeroDims() {
  return Object.fromEntries(DIMENSION_KEYS.map((k) => [k, 0]));
}

/**
 * 聚合完成度与表现：
 * - 完成度统计所有已作答题目（含 invalid/skipped/pending）；
 * - 表现只聚合 status==='scored'（旧 evaluation 无 status 按 scored），显式 0 分计入；
 * - 无 scored 题时 overallScore/dimensions 为 null（不伪造 0/60）。
 */
export function aggregateQuestionsP0(questions = []) {
  const list = arr(questions).filter((q) => q && typeof q === 'object');
  const total = list.length;
  const planned = list.filter((q) => !q.isFollowUp).length;
  let answered = 0;
  let scored = 0;
  let invalid = 0;
  let skipped = 0;
  let pending = 0;
  let notAssessed = 0;
  let scoreSum = 0;
  const dimSums = zeroDims();

  for (const q of list) {
    const answeredFlag = Boolean(q.answeredAt);
    if (!answeredFlag) continue;
    answered += 1;
    const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : null;
    let status = null;
    if (q.skipped) status = 'skipped';
    else if (ev) status = evaluationStatusOf(ev);
    else status = 'not_assessed';

    if (status === 'scored') {
      scored += 1;
      const s = clampScore(ev.score, 0);
      scoreSum += s;
      for (const k of DIMENSION_KEYS) {
        const raw = ev.dimensions && typeof ev.dimensions === 'object' ? ev.dimensions[k] : undefined;
        const f = finiteScore(raw);
        dimSums[k] += f === null ? s : clampScore(f, s);
      }
    } else if (status === 'invalid_answer') {
      invalid += 1;
    } else if (status === 'skipped') {
      skipped += 1;
    } else if (status === 'scoring_failed') {
      pending += 1;
    } else {
      notAssessed += 1;
    }
  }

  const valid = scored + pending + notAssessed;
  const completion = {
    total,
    planned,
    answered,
    valid,
    scored,
    invalid,
    skipped,
    pending,
    notAssessed,
    completionRate: Math.round((answered / Math.max(1, total)) * 100),
  };

  let performance;
  if (scored > 0) {
    const dimensions = {};
    for (const k of DIMENSION_KEYS) dimensions[k] = Math.round(dimSums[k] / scored);
    performance = {
      scoredCount: scored,
      overallScore: Math.round(scoreSum / scored),
      dimensions,
      excludedCount: answered - scored,
      basis: 'scored_only',
    };
  } else {
    performance = {
      scoredCount: 0,
      overallScore: null,
      dimensions: null,
      excludedCount: answered,
      basis: 'scored_only',
    };
  }
  return { completion, performance };
}

// ---------------------------------------------------------------------------
// 本地兜底报告文字（状态感知）
// ---------------------------------------------------------------------------
export function buildLocalReportPartsP0(questions = [], { reverses } = {}) {
  void reverses;
  const list = arr(questions).filter((q) => q && typeof q === 'object');
  const answered = list.filter((q) => q.answeredAt);
  const scoredList = [];
  let invalid = 0;
  let skipped = 0;
  let pending = 0;
  let notAssessed = 0;
  for (const q of answered) {
    const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : null;
    let status = q.skipped ? 'skipped' : ev ? evaluationStatusOf(ev) : 'not_assessed';
    if (status === 'scored') {
      scoredList.push({
        q,
        text: str(q.text) || '面试题',
        score: clampScore(ev.score, 0),
        evaluation: ev,
      });
    } else if (status === 'invalid_answer') invalid += 1;
    else if (status === 'skipped') skipped += 1;
    else if (status === 'scoring_failed') pending += 1;
    else notAssessed += 1;
  }

  if (!answered.length) {
    return {
      summary: '本次面试没有已作答的题目，暂时无法生成评估报告。',
      strengths: ['暂无已作答题目的表现记录'],
      weaknesses: ['尚未完成任何题目的作答'],
      suggestions: ['先完成至少 1 道题的作答，再结束面试生成报告。'],
      nextPractice: ['从自我介绍开始完成一道模拟题。', '挑一段真实项目经历，用 STAR 结构完整讲一次。'],
    };
  }

  if (!scoredList.length) {
    const parts = [];
    if (invalid) parts.push(`未有效作答 ${invalid} 题`);
    if (skipped) parts.push(`跳过 ${skipped} 题`);
    if (pending) parts.push(`待评价 ${pending} 题`);
    if (notAssessed) parts.push(`未评估 ${notAssessed} 题`);
    const summary = `本次模拟面试共作答 ${answered.length} 题，其中${parts.join('、') || '暂无有效作答'}；暂无有效且已评分的题目，表现分留空。`;

    const strengths = [];
    if (pending) strengths.push('已作答的题目已保存，可在重评后查看表现');
    if (!strengths.length) strengths.push('已如实记录本场完成度与作答内容');

    const weaknesses = [];
    if (invalid) weaknesses.push('部分题目未有效作答，不计入表现均分');
    if (pending) weaknesses.push(`有 ${pending} 题待评价，可重评后再查看表现`);
    if (!weaknesses.length) weaknesses.push('本场暂无有效且已评分的题目');

    const suggestions = [];
    if (invalid) suggestions.push('先给出解题思路、相关经验或坦诚说明不熟悉的部分，避免只回复寒暄或“不知道”。');
    if (pending) suggestions.push('对待评价题目点击重评，或检查模型返回后再生成报告。');
    suggestions.push('完成至少 1 道有效作答后再结束面试，可获得表现分与五维反馈。');

    const nextPractice = [];
    const seen = new Set();
    for (const q of answered) {
      if (nextPractice.length >= 4) break;
      const t = truncate(str(q.text), 90);
      if (!t || seen.has(t)) continue;
      seen.add(t);
      nextPractice.push(t);
    }
    if (nextPractice.length < 2) {
      nextPractice.push('准备一段 1 分钟自我介绍，突出与目标岗位最相关的两段经历。');
    }
    if (nextPractice.length < 2) {
      nextPractice.push('挑一段真实项目经历，用 STAR 结构完整讲一次。');
    }

    return {
      summary,
      strengths: uniqStrings(strengths, 5),
      weaknesses: uniqStrings(weaknesses, 5),
      suggestions: uniqStrings(suggestions, 5),
      nextPractice: uniqStrings(nextPractice, 4),
    };
  }

  const n = scoredList.length;
  const excluded = answered.length - n;
  const scoreAvg = Math.round(scoredList.reduce((s, x) => s + x.score, 0) / n);
  const dims = {};
  for (const k of DIMENSION_KEYS) {
    dims[k] = Math.round(
      scoredList.reduce((s, x) => {
        const raw = x.evaluation.dimensions && typeof x.evaluation.dimensions === 'object' ? x.evaluation.dimensions[k] : undefined;
        const f = finiteScore(raw);
        return s + (f === null ? x.score : clampScore(f, x.score));
      }, 0) / n
    );
  }
  const desc = [...scoredList].sort((a, b) => b.score - a.score);
  const asc = [...scoredList].sort((a, b) => a.score - b.score);
  const sortedDims = DIMENSION_KEYS.slice().sort((a, b) => dims[b] - dims[a]);
  const topDim = sortedDims[0];
  const lowDim = sortedDims[sortedDims.length - 1];

  const strengths = [];
  for (const x of desc.slice(0, 2)) {
    const fb = str(x.evaluation.feedback || arr(x.evaluation.strengths).map(str).filter(Boolean).join('；'));
    if (fb) strengths.push(`「${shortQuestion(x.text)}」：${truncate(fb, 70)}`);
  }
  if (!strengths.length) strengths.push('能够完成面试作答，态度积极');

  const weaknesses = [];
  for (const x of asc.slice(0, 2)) {
    const imp = str(arr(x.evaluation.improvements).map(str).filter(Boolean)[0] || x.evaluation.feedback);
    if (imp) weaknesses.push(`「${shortQuestion(x.text)}」（${x.score} 分）：${truncate(imp, 70)}`);
  }
  if (!weaknesses.length) weaknesses.push('部分题目的证据与结构还可以更完整');

  const suggestions = [
    '用 STAR 结构组织回答：先给结论，再讲背景、你的行动和量化结果，控制在 1.5-2 分钟。',
    '为每个项目准备 1-2 个可量化的结果数据（规模、比例、耗时），并说明统计口径。',
    `重点提升${DIMENSION_LABELS[lowDim]}：对应低分题重新写出要点提纲并口头复述。`,
    '回答中明确区分团队成果与个人贡献，突出“我”的关键动作与取舍。',
  ];

  const nextPractice = [];
  const seen = new Set();
  for (const x of asc) {
    if (nextPractice.length >= 4) break;
    const t = truncate(x.text, 90);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    nextPractice.push(t);
  }
  if (nextPractice.length < 2) {
    const extra = `请再完整复述一遍「${shortQuestion(asc[0].text)}」，用 STAR 结构并补充量化结果。`;
    if (!seen.has(extra)) nextPractice.push(extra);
  }
  if (nextPractice.length < 2) {
    nextPractice.push('准备一段 1 分钟自我介绍，突出与目标岗位最相关的两段经历。');
  }

  const summary = `本次模拟面试共作答 ${answered.length} 题，其中有效且已评分 ${n} 题${excluded > 0 ? `（另有 ${excluded} 题不计入表现分）` : ''}，综合得分 ${scoreAvg} 分。${DIMENSION_LABELS[topDim]}表现相对突出（${dims[topDim]} 分），${DIMENSION_LABELS[lowDim]}还有提升空间（${dims[lowDim]} 分）。${asc[0].score < 75 ? `建议优先复练「${shortQuestion(asc[0].text)}」。` : '整体表现稳定，可以继续通过复练打磨细节。'}`;

  return {
    summary,
    strengths: uniqStrings(strengths, 5),
    weaknesses: uniqStrings(weaknesses, 5),
    suggestions: uniqStrings(suggestions, 5),
    nextPractice: uniqStrings(nextPractice, 4),
  };
}

// ---------------------------------------------------------------------------
// 逐题证据 / 覆盖聚合
// ---------------------------------------------------------------------------
function normalizeQuestionEvidence(ev, answer) {
  const list = [];
  const seen = new Set();
  const push = (candidate) => {
    const item = evidenceFor(answer, candidate);
    if (!item) return;
    const key = `${item.start}:${item.end}:${item.quote}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push(item);
  };
  for (const e of arr(ev.evidence)) {
    if (typeof e === 'string') push(e);
    else if (e && typeof e === 'object') push(e.quote ?? e.text ?? '');
  }
  if (!list.length) {
    for (const key of ['quotedPhrase', 'quote', 'quoted']) {
      const q = ev[key];
      if (typeof q === 'string') push(q);
      else if (q && typeof q === 'object' && typeof q.text === 'string') push(q.text);
    }
  }
  return list.slice(0, 8);
}

function buildPerQuestionList(questions) {
  const answered = arr(questions).filter((q) => q && q.answeredAt);
  const answers = new Map();
  const list = answered.map((q) => {
    const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : {};
    const answer = str(q.answer);
    const status = q.skipped ? 'skipped' : q.evaluation ? evaluationStatusOf(q.evaluation) : 'not_assessed';
    const evidence = status === 'scored' || ev.evidence || ev.quotedPhrase ? normalizeQuestionEvidence(ev, answer) : [];
    let quote = null;
    if (ev.quote && typeof ev.quote === 'object' && typeof ev.quote.text === 'string') {
      const found = evidenceFor(answer, ev.quote.text);
      if (found) quote = { text: found.quote, start: found.start, end: found.end };
    }
    if (!quote && evidence.length) quote = { text: evidence[0].quote, start: evidence[0].start, end: evidence[0].end };
    const coverage = arr(ev.coverage);
    const id = q.id || null;
    if (id) answers.set(id, answer);
    const scored = status === 'scored';
    return {
      questionId: id,
      rootQuestionId: q.rootId || q.id || null,
      index: Number.isInteger(q.index) ? q.index : 0,
      questionText: str(q.text),
      kind: q.kind || 'behavior',
      competency: str(q.competency),
      status,
      score: scored ? clampScore(ev.score, 0) : null,
      dimensions: scored && ev.dimensions && typeof ev.dimensions === 'object' ? ev.dimensions : null,
      answerExcerpt: truncate(answer, 120),
      evidence,
      quote,
      coverage,
      feedback: str(ev.feedback),
      strengths: arr(ev.strengths).map(str).filter(Boolean),
      improvements: arr(ev.improvements).map(str).filter(Boolean),
      improvedAnswer: str(ev.improvedAnswer),
      followUpDecision: q.followUpDecision || null,
    };
  });
  return { perQuestion: list, answers };
}

function buildReportCoverage(perQuestion, answers) {
  const map = new Map();
  for (const pq of perQuestion) {
    const answer = answers.get(pq.questionId) || '';
    for (const c of arr(pq.coverage)) {
      const req = str(c.requirement);
      if (!req) continue;
      let entry = map.get(req);
      if (!entry) {
        entry = { requirement: req, statuses: [], evidenceRefs: [], notes: [] };
        map.set(req, entry);
      }
      entry.statuses.push(c.status || 'not_assessed');
      if (c.note) entry.notes.push(str(c.note));
      const rawEvs = [];
      if (Array.isArray(c.evidence)) rawEvs.push(...c.evidence);
      if (c.quote) rawEvs.push(c.quote);
      for (const raw of rawEvs) {
        const q = typeof raw === 'string' ? raw : raw && typeof raw === 'object' ? raw.quote ?? raw.text ?? '' : '';
        const ev = evidenceFor(answer, q);
        if (!ev) continue;
        const exists = entry.evidenceRefs.some(
          (r) => r.questionId === pq.questionId && r.quote === ev.quote && r.start === ev.start && r.end === ev.end
        );
        if (!exists) {
          entry.evidenceRefs.push({ questionId: pq.questionId, quote: ev.quote, start: ev.start, end: ev.end });
        }
      }
    }
  }
  const out = [];
  for (const entry of map.values()) {
    const uniq = new Set(entry.statuses);
    let status;
    if (uniq.has('covered') && (uniq.has('missing') || uniq.has('partial'))) status = 'partial';
    else if (uniq.has('covered')) status = 'covered';
    else if (uniq.has('partial')) status = 'partial';
    else if (uniq.has('missing')) status = 'missing';
    else status = 'not_assessed';
    const item = { requirement: entry.requirement, status, evidenceRefs: entry.evidenceRefs };
    if (entry.notes.length) item.note = uniqStrings(entry.notes, 2).join('；');
    out.push(item);
  }
  return out;
}

function buildReverseSummary(reverses) {
  const list = Array.isArray(reverses)
    ? reverses
    : reverses && typeof reverses === 'object' && Array.isArray(reverses.items)
      ? reverses.items
      : [];
  const intents = {};
  for (const item of list) {
    const key = item && typeof item === 'object' && typeof item.intent === 'string' ? item.intent : 'other';
    intents[key] = (intents[key] || 0) + 1;
  }
  return { count: list.length, intents };
}

// ---------------------------------------------------------------------------
// 报告组装
// ---------------------------------------------------------------------------
function normalizeStyle(style) {
  const s = str(style).toLowerCase();
  if (s === 'gentle' || /温和|引导/.test(s)) return 'gentle';
  if (s === 'stress' || /压力/.test(s)) return 'stress';
  return 'standard';
}

function buildReportPromptsP0(payload) {
  const { job, resume, style, questions } = payload;
  const system = '你是一位中文面试复盘教练。请根据已作答题目与评分文字，总结整体表现并给出可执行的练习建议。只输出一个 JSON 对象，不要 markdown 或解释。分数由本地聚合，不要在输出里编造分数。';
  const user = [
    `岗位：${job ? `${job.company || ''} ${job.title || ''}`.trim() || '综合练习' : '综合练习'}`,
    `简历：${resume && resume.name ? resume.name : '未提供简历'}`,
    `面试官风格：${style}`,
    `已作答题目与状态：${JSON.stringify(
      arr(questions).map((q) => ({
        question: truncate(q.text, 120),
        kind: q.kind,
        status: q.evaluation?.status || null,
        score: q.evaluation?.score ?? null,
        dimensions: q.evaluation?.dimensions || null,
        feedback: truncate(q.evaluation?.feedback || '', 160),
        strengths: arr(q.evaluation?.strengths).slice(0, 3),
        improvements: arr(q.evaluation?.improvements).slice(0, 3),
      }))
    )}`,
    '请输出：summary（80-150 字中文总结）、strengths（2-4 条）、weaknesses（2-4 条）、suggestions（3-5 条可执行建议）、nextPractice（2-4 条最值得复练的原题文本或练习项，优先低分题，尽量直接使用原题文本）。',
    '只输出 JSON：{"report":{"summary":"","strengths":[""],"weaknesses":[""],"suggestions":[""],"nextPractice":[""]}}',
  ].join('\n');
  return { system, user };
}

function finalizeReport({ questions, reverses, at, aiText = {} }) {
  const list = arr(questions).filter((q) => q && typeof q === 'object');
  const agg = aggregateQuestionsP0(list);
  const local = buildLocalReportPartsP0(list, { reverses });
  const { perQuestion, answers } = buildPerQuestionList(list);
  const coverage = buildReportCoverage(perQuestion, answers);

  const aiStrengths = uniqStrings(aiText.strengths, 5);
  const aiWeaknesses = uniqStrings(aiText.weaknesses, 5);
  const aiSuggestions = uniqStrings(aiText.suggestions, 5);
  const aiNextPractice = uniqStrings(aiText.nextPractice, 4);

  const strengths = uniqStrings([...aiStrengths, ...local.strengths], 5);
  const weaknesses = uniqStrings([...aiWeaknesses, ...local.weaknesses], 5);
  const suggestions = uniqStrings([...aiSuggestions, ...local.suggestions], 5);
  // nextPractice 优先原题文本（local），再补充 AI 建议
  let nextPractice = uniqStrings([...local.nextPractice, ...aiNextPractice], 4);
  if (nextPractice.length < 2) nextPractice = uniqStrings([...nextPractice, ...local.nextPractice], 4);
  const summary = str(aiText.summary) || local.summary;

  return {
    version: INTERVIEW_P0_VERSION,
    legacy: false,
    overallScore: agg.performance.overallScore,
    dimensions: agg.performance.dimensions,
    summary,
    strengths: strengths.length ? strengths : local.strengths,
    weaknesses: weaknesses.length ? weaknesses : local.weaknesses,
    suggestions: suggestions.length ? suggestions : local.suggestions,
    nextPractice: nextPractice.length >= 2 ? nextPractice : local.nextPractice,
    completion: agg.completion,
    performance: agg.performance,
    coverage,
    perQuestion,
    reverseSummary: buildReverseSummary(reverses),
    generatedAt: at || nowIso(),
  };
}

/** 同步本地报告（mock handler 直接调用；不调用 AI）。 */
export function buildLocalReportObject({ questions = [], reverses = [], at } = {}) {
  return finalizeReport({ questions, reverses, at, aiText: {} });
}

export async function buildReportP0({
  ai,
  job = null,
  resume = null,
  style = 'standard',
  questions = [],
  reverses = [],
  mode = 'real',
  at,
} = {}) {
  void mode;
  const list = arr(questions).filter((q) => q && typeof q === 'object');
  const answered = list.filter((q) => q.answeredAt);
  let aiText = {};

  if (answered.length && ai && typeof ai.chat === 'function') {
    let summarizeJob = (j) => j;
    let summarizeResume = (r) => r;
    try {
      const engine = await import('./engine.mjs');
      if (typeof engine.summarizeJob === 'function') summarizeJob = engine.summarizeJob;
      if (typeof engine.summarizeResume === 'function') summarizeResume = engine.summarizeResume;
    } catch {
      // 回退到原对象摘要
    }
    const payload = {
      job: summarizeJob(job),
      resume: summarizeResume(resume),
      style: normalizeStyle(style),
      questions: answered.map((q) => ({
        id: q.id,
        index: q.index,
        text: str(q.text),
        kind: q.kind,
        status: q.evaluation?.status || null,
        answeredAt: q.answeredAt || null,
        answer: truncate(str(q.answer), 600),
        evaluation: q.evaluation || null,
      })),
    };
    try {
      const { system, user } = buildReportPromptsP0(payload);
      const res = await ai.chat({ task: 'interview.report', payload, system, user, json: true });
      const raw = res && typeof res === 'object' && res.report ? res.report : res && typeof res === 'object' ? res : {};
      aiText = {
        summary: raw.summary,
        strengths: raw.strengths,
        weaknesses: raw.weaknesses,
        suggestions: raw.suggestions,
        nextPractice: raw.nextPractice,
      };
    } catch {
      aiText = {};
    }
  }

  return finalizeReport({ questions: list, reverses, at, aiText });
}

/**
 * 旧报告读取视图（不写盘、不重算）：
 * 无 version / legacy:true → 标“旧版评分”，completion=null，performance 保留旧数字。
 */
export function normalizeStoredReport(report) {
  if (!report || typeof report !== 'object') return null;
  const hasVersion = typeof report.version === 'string' && report.version && report.version !== 'legacy';
  if (!hasVersion || report.legacy === true) {
    return {
      ...report,
      legacy: true,
      version: 'legacy',
      completion: null,
      performance: {
        scoredCount: null,
        overallScore: report.overallScore ?? null,
        dimensions: report.dimensions || null,
        excludedCount: null,
        basis: 'legacy',
      },
    };
  }
  const out = { ...report, legacy: Boolean(report.legacy) };
  if (!out.completion) out.completion = null;
  if (!out.performance || typeof out.performance !== 'object') {
    out.performance = {
      scoredCount: null,
      overallScore: report.overallScore ?? null,
      dimensions: report.dimensions || null,
      excludedCount: null,
      basis: 'scored_only',
    };
  }
  return out;
}

export function buildEvidenceLookup(report, questions = []) {
  const map = new Map();
  const pqById = new Map();
  for (const pq of arr(report && report.perQuestion)) {
    if (pq && pq.questionId) pqById.set(pq.questionId, pq);
  }
  for (const q of arr(questions)) {
    if (!q || typeof q !== 'object' || !q.id) continue;
    const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : {};
    const pq = pqById.get(q.id) || null;
    const answer = str(q.answer);
    const status = (pq && pq.status) || evaluationStatusOf(q.evaluation) || (q.answeredAt ? 'not_assessed' : null);
    let evidence = pq && arr(pq.evidence).length ? arr(pq.evidence) : normalizeQuestionEvidence(ev, answer);
    let quote = pq && pq.quote ? pq.quote : null;
    if (!quote && ev.quote && typeof ev.quote === 'object' && typeof ev.quote.text === 'string') {
      const found = evidenceFor(answer, ev.quote.text);
      if (found) quote = { text: found.quote, start: found.start, end: found.end };
    }
    if (!quote && evidence.length) quote = { text: evidence[0].quote, start: evidence[0].start, end: evidence[0].end };
    if (!evidence.length && quote) evidence = [{ quote: quote.text, start: quote.start, end: quote.end }];
    const coverage = pq && arr(pq.coverage).length ? arr(pq.coverage) : arr(ev.coverage);
    map.set(q.id, {
      question: q,
      answer,
      evidence,
      quote,
      coverage,
      status,
      score: status === 'scored' ? (pq && pq.score !== null && pq.score !== undefined ? pq.score : clampScore(ev.score, 0)) : null,
    });
  }
  for (const pq of arr(report && report.perQuestion)) {
    if (!pq || !pq.questionId || map.has(pq.questionId)) continue;
    map.set(pq.questionId, {
      question: null,
      answer: pq.answerExcerpt || '',
      evidence: arr(pq.evidence),
      quote: pq.quote || null,
      coverage: arr(pq.coverage),
      status: pq.status || null,
      score: pq.score ?? null,
    });
  }
  return map;
}

export function reportConsistentWithQuestions(report, questions = []) {
  if (!report || typeof report !== 'object') return false;
  if (report.legacy === true || !report.version || report.version === 'legacy') return true;
  const agg = aggregateQuestionsP0(questions);
  const perf = report.performance && typeof report.performance === 'object' ? report.performance : {};
  const reportScore = perf.overallScore !== undefined ? perf.overallScore : report.overallScore;
  const expectedScore = agg.performance.overallScore;
  if ((expectedScore ?? null) !== (reportScore ?? null)) return false;
  const reportDims = perf.dimensions !== undefined ? perf.dimensions : report.dimensions;
  const expectedDims = agg.performance.dimensions;
  if (expectedDims === null) return reportDims === null || reportDims === undefined;
  if (!reportDims || typeof reportDims !== 'object') return false;
  for (const k of DIMENSION_KEYS) {
    const v = finiteScore(reportDims[k]);
    if (v === null || Math.round(v) !== expectedDims[k]) return false;
  }
  return true;
}

export default {
  evaluationStatusOf,
  aggregateQuestionsP0,
  buildLocalReportPartsP0,
  buildLocalReportObject,
  buildReportP0,
  normalizeStoredReport,
  buildEvidenceLookup,
  reportConsistentWithQuestions,
};

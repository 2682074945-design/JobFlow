// W1「动态追问」：基于上一轮回答证据生成追问，并落实 P0 停止条件与停止原因（验收 E）。
// 停止条件优先级（契约 §3.1，W5 裁决：把 no_new_info 提到 depth_limit 之前，使默认同题 1 层深度下
// “追问回答重复/无新信息”仍能显式记为 no_new_info；回答有新信息时仍由 depth_limit 停止）：
// skipped → invalid_answer → not_scored → no_new_info → depth_limit → total_limit → max_questions → answered_enough。
// 机制借鉴：
// - Interview Master（chen3tu/interview-master-skill，MIT）：证据导向追问分支与“证据充分则换题/不无休止逼问”。
// - qi7i/product-manager-interview（CC BY 4.0，署名见报告）：一次只问一个真实追问的约束与追问阶梯思路。
// - Dream-Interviewer（Potterluo/Dream-Interviewer，MIT 新代码）：每题 1/全场 3 的追问预算与无效回答不追问思路。

import { nowIso } from '../shared/model.mjs';
import { computeFollowUpDepth, decideNext, isValidKind, inferKind } from './engine.mjs';
import { extractNewInfo } from './p0-memory.mjs';

export const FOLLOWUP_DEFAULTS = Object.freeze({
  maxDepthPerQuestion: 1,
  maxTotalFollowUps: 3,
  maxNoNewInfoStreak: 1,
  maxQuestionsOffset: 3,
});

const MAX_FOLLOWUP_TEXT = 120;
const EVALUATION_STATUSES = ['scored', 'invalid_answer', 'not_assessed', 'skipped', 'scoring_failed'];

function str(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function arr(v) {
  return Array.isArray(v) ? v : [];
}

function normKey(text) {
  return String(text || '').replace(/\s+/g, '').toLowerCase();
}

function posInt(v, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.round(n));
}

/** 追问文本清洗：≤120 字、压缩空白；空/无效返回 null。 */
export function normalizeFollowUpText(raw) {
  let text = '';
  if (typeof raw === 'string') text = raw;
  else if (raw && typeof raw === 'object') {
    text = str(raw.text || raw.question || raw.followUp || raw.fu);
  } else if (raw != null) {
    text = String(raw);
  }
  text = text.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  text = text.slice(0, MAX_FOLLOWUP_TEXT).trim();
  return text || null;
}

function normalizeOptions(options) {
  const src = options && typeof options === 'object' ? options : {};
  const pick = (key) => (Number.isFinite(Number(src[key])) ? Number(src[key]) : FOLLOWUP_DEFAULTS[key]);
  return {
    maxDepthPerQuestion: Math.max(0, pick('maxDepthPerQuestion')),
    maxTotalFollowUps: Math.max(0, pick('maxTotalFollowUps')),
    maxNoNewInfoStreak: Math.max(1, pick('maxNoNewInfoStreak')),
    maxQuestionsOffset: Math.max(0, pick('maxQuestionsOffset')),
  };
}

function statusOf(evaluation, question) {
  if (question && question.skipped) return 'skipped';
  if (!evaluation || typeof evaluation !== 'object') return 'not_assessed';
  const status = str(evaluation.status);
  if (EVALUATION_STATUSES.includes(status)) return status;
  const score = Number(evaluation.score);
  return Number.isFinite(score) ? 'scored' : 'not_assessed';
}

function historyQuestionText(h) {
  if (!h) return '';
  if (typeof h === 'string') return h;
  if (typeof h === 'object') {
    const q = h.question;
    if (q && typeof q === 'object') return str(q.text || q.question);
    return str(q ?? h.text ?? '');
  }
  return '';
}

function findParentAnswer(question, history, previousAnswer) {
  const direct = str(previousAnswer);
  if (direct) return direct;
  const q = question && typeof question === 'object' ? question : {};
  const rootId = str(q.rootId);
  if (rootId) {
    const found = arr(history).find(
      (h) =>
        h &&
        typeof h === 'object' &&
        (h.id === rootId ||
          h.questionId === rootId ||
          (!h.isFollowUp && (h.rootId === rootId || h.id === rootId)) ||
          (!h.isFollowUp && str(h.questionId) === rootId))
    );
    if (found && str(found.answer)) return str(found.answer);
  }
  const answered = arr(history).filter((h) => h && typeof h === 'object' && str(h.answer));
  if (answered.length) {
    const nonFollow = [...answered].reverse().find((h) => !h.isFollowUp);
    return str((nonFollow || answered[answered.length - 1]).answer);
  }
  return '';
}

function evidenceFromOf(evaluation, answer) {
  const ev = evaluation && typeof evaluation === 'object' ? evaluation : {};
  const evidence = arr(ev.evidence);
  for (const item of evidence) {
    const quote = str(item && item.quote);
    if (quote) return quote.slice(0, 60);
  }
  const primary = ev.quote && typeof ev.quote === 'object' ? str(ev.quote.text) : '';
  if (primary) return primary.slice(0, 60);
  const phrase = str(ev.quotedPhrase);
  if (phrase) return phrase.slice(0, 60);
  const first = (String(answer == null ? '' : answer).trim().split(/[。！？；\n]/)[0] || '').trim();
  return first.slice(0, 60);
}

function noNewInfoStreak(question, history, parentAnswer, answer, currentHasNewInfo) {
  if (currentHasNewInfo) return 0;
  let streak = 1;
  const rootId = str(question && question.rootId);
  const followUps = arr(history).filter(
    (h) =>
      h &&
      typeof h === 'object' &&
      h.isFollowUp &&
      (!rootId || str(h.rootId) === rootId) &&
      str(h.answer)
  );
  for (let i = followUps.length - 1; i >= 0; i -= 1) {
    const info = extractNewInfo(parentAnswer, followUps[i].answer);
    if (info.hasNewInfo) break;
    streak += 1;
  }
  return streak;
}

/**
 * 追问停止条件判定（纯函数）。返回契约 §3.1 约定的字段。
 */
export function evaluateFollowUpStop({
  evaluation = null,
  question = null,
  history = [],
  memory = null,
  answer = '',
  previousAnswer = '',
  followUp = null,
  askedCount = 0,
  planned = [],
  followUpCount = 0,
  options = {},
} = {}) {
  const opts = normalizeOptions(options);
  const q = question && typeof question === 'object' ? question : { text: str(question) };
  const qText = str(q.text || q.question);
  const hist = arr(history);
  const status = statusOf(evaluation, q);
  const depth = computeFollowUpDepth(hist, q);
  const totalBefore = posInt(followUpCount, 0);
  const asked = Number.isFinite(Number(askedCount))
    ? Math.max(0, Math.round(Number(askedCount)))
    : hist.length + 1;
  const plannedCount = arr(planned).length;
  const maxQuestions = Math.max(3, plannedCount) + opts.maxQuestionsOffset;
  const evidenceFrom = evidenceFromOf(evaluation, answer);

  let fu = normalizeFollowUpText(followUp);
  if (fu) {
    const fuKey = normKey(fu);
    if (fuKey === normKey(qText)) fu = null;
    else if (hist.some((h) => normKey(historyQuestionText(h)) === fuKey)) fu = null;
  }

  const result = (shouldFollowUp, stopReason, detail) => ({
    shouldFollowUp,
    stopReason,
    depth,
    totalAfter: shouldFollowUp ? totalBefore + 1 : totalBefore,
    detail,
    fu: shouldFollowUp ? fu : fu || null,
    evidenceFrom,
  });

  if (status === 'skipped') return result(false, 'skipped', 'evaluation.status=skipped');
  if (status === 'invalid_answer') return result(false, 'invalid_answer', 'evaluation.status=invalid_answer');
  if (status === 'scoring_failed' || status === 'not_assessed') {
    return result(false, 'not_scored', `evaluation.status=${status}`);
  }
  const isFollowUpQuestion = Boolean(q.isFollowUp || q.origin === 'follow_up');
  if (isFollowUpQuestion) {
    const parentAnswer = findParentAnswer(q, hist, previousAnswer);
    const info = extractNewInfo(parentAnswer, answer);
    const streak = noNewInfoStreak(q, hist, parentAnswer, answer, info.hasNewInfo);
    if (streak >= opts.maxNoNewInfoStreak) {
      return result(false, 'no_new_info', `no new info streak=${streak} >= ${opts.maxNoNewInfoStreak}`);
    }
  }
  if (depth >= opts.maxDepthPerQuestion) {
    return result(false, 'depth_limit', `depth=${depth} >= ${opts.maxDepthPerQuestion}`);
  }
  if (totalBefore >= opts.maxTotalFollowUps) {
    return result(false, 'total_limit', `followUpCount=${totalBefore} >= ${opts.maxTotalFollowUps}`);
  }
  if (asked + 1 > maxQuestions) {
    return result(false, 'max_questions', `askedCount+1=${asked + 1} > ${maxQuestions}`);
  }
  if (!fu) return result(false, 'answered_enough', 'followUp empty/invalid');
  return result(true, null, 'follow up');
}

/**
 * 决定追问或下一题：先过停止条件；追问时直接返回追问（不调 AI），否则调用基线 decideNext 取下一计划题。
 * 产出 followUpDecision（含停止原因与预算），供路由写入 question.followUpDecision。
 */
export async function decideNextP0({
  ai,
  job = null,
  resume = null,
  style = 'standard',
  question = null,
  answer = '',
  evaluation = null,
  history = [],
  memory = null,
  askedCount = 0,
  planned = [],
  followUp = null,
  followUpCount = 0,
  options = {},
  at = null,
} = {}) {
  const opts = normalizeOptions(options);
  const q = question && typeof question === 'object' ? question : { text: str(question) };
  const qText = str(q.text || q.question);
  const qKind = isValidKind(q.kind) ? q.kind : inferKind(qText, 0);
  const rootId = q.rootId || q.id || null;
  const totalBefore = posInt(followUpCount, 0);
  const stop = evaluateFollowUpStop({
    evaluation,
    question: q,
    history,
    memory,
    answer,
    followUp,
    askedCount,
    planned,
    followUpCount: totalBefore,
    options: opts,
  });
  const followUpDecision = {
    shouldFollowUp: stop.shouldFollowUp,
    stopReason: stop.stopReason,
    budget: {
      sameQuestionFollowUps: stop.depth,
      totalFollowUps: totalBefore,
      maxSameQuestion: opts.maxDepthPerQuestion,
      maxTotal: opts.maxTotalFollowUps,
    },
    at: at || nowIso(),
  };
  if (stop.evidenceFrom) followUpDecision.evidenceFrom = stop.evidenceFrom;

  if (stop.shouldFollowUp && stop.fu) {
    const followQ = {
      text: stop.fu,
      kind: qKind,
      isFollowUp: true,
    };
    if (rootId) followQ.rootId = rootId;
    if (str(q.competency)) followQ.competency = str(q.competency);
    return {
      question: followQ,
      isFollowUp: true,
      stopReason: null,
      followUpDecision,
    };
  }

  if (stop.stopReason === 'max_questions') {
    return {
      question: null,
      isFollowUp: false,
      stopReason: stop.stopReason,
      followUpDecision,
    };
  }

  const decision = await decideNext({
    ai,
    job,
    resume,
    style,
    question: q,
    answer,
    history,
    askedCount,
    planned,
    followUp: null,
  });
  const nextQuestion =
    decision && decision.question && str(decision.question.text)
      ? {
          text: str(decision.question.text),
          kind: isValidKind(decision.question.kind) ? decision.question.kind : inferKind(decision.question.text, askedCount),
          isFollowUp: false,
        }
      : null;
  return {
    question: nextQuestion,
    isFollowUp: false,
    stopReason: stop.stopReason,
    followUpDecision,
  };
}

export default {
  FOLLOWUP_DEFAULTS,
  normalizeFollowUpText,
  evaluateFollowUpStop,
  decideNextP0,
};

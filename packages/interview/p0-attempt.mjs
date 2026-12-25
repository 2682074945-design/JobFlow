// 模拟面试 P0 · 原题复练 / 提示与示范记录 / 独立作答进步对比
// 借鉴：
// - chen3tu/interview-master-skill（MIT）references/interview_retest_template.md 的复测单：
//   保留原观察/原回答、协助等级（independent / prompted / demonstrated）、原题与“只改一个约束”、
//   等待中的回答留空；以及 tests 中“协助等级不能降级、原题保留”。本文件为独立实现，未复制其文本或代码。
// - noamseg/interview-coach-skill（MIT）最弱一题一次 redo、独立重评并展示前后对比；
//   仅在独立复测时才计入独立表现。
import { ATTEMPT_MODE_LABELS, createId, isAttemptMode, nowIso } from '../shared/model.mjs';
import { buildRetryScopeKey, escalateAttemptMode, normalizeAttemptMode, resumeVersionOfSnapshot } from './p0-mode.mjs';

function cloneJson(value) {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanStr(value, max = 400) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function p0Error(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function finiteScore(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 旧数据无 status 时：有有限 score → scored（旧版评分）；跳过 → skipped；否则 not_assessed。 */
export function evaluationStatusOf(evaluation, question = null) {
  if (question && question.skipped) return 'skipped';
  if (!isPlainObject(evaluation)) return 'not_assessed';
  const raw = evaluation.status;
  if (typeof raw === 'string' && ['scored', 'invalid_answer', 'not_assessed', 'skipped', 'scoring_failed'].includes(raw)) {
    return raw;
  }
  if (evaluation.validity && evaluation.validity.invalid === true) return 'invalid_answer';
  return finiteScore(evaluation.score) !== null ? 'scored' : 'not_assessed';
}

/** 只有 scored 且有有限数字才返回分数；显式 0 保留；其他状态一律 null。 */
export function evaluationScoreOf(evaluation, question = null) {
  const status = evaluationStatusOf(evaluation, question);
  if (status !== 'scored') return null;
  return finiteScore(evaluation && evaluation.score);
}

/** 能力项兜底：优先题目已有 competency，否则按 kind/text 推断（不写回旧数据）。 */
export function competencyForQuestion(question = {}, job = null) {
  const q = isPlainObject(question) ? question : {};
  if (cleanStr(q.competency, 80)) return cleanStr(q.competency, 80);
  const kind = cleanStr(q.kind, 40);
  if (kind === 'opening') return '自我表达';
  if (kind === 'resume') return '经历复盘';
  if (kind === 'job') return '岗位理解';
  if (kind === 'behavior') return '行为面试';
  if (kind === 'technical') return '专业技能';
  if (kind === 'reverse') return '反问';
  const text = cleanStr(q.text, 400);
  if (/自我介绍|介绍一下你/.test(text)) return '自我表达';
  if (/项目经历|这段经历|简历/.test(text)) return '经历复盘';
  if (/为什么应聘|岗位理解|匹配|职业规划/.test(text)) return '岗位理解';
  if (/sql|算法|代码|指标|拆解|实验|prd|框架|原理|实现/i.test(text)) return '专业技能';
  if (job && cleanStr(job.title, 120)) return '综合能力';
  return '综合能力';
}

function isAnsweredQuestion(q) {
  return Boolean(q && typeof q === 'object' && q.answeredAt);
}

function scoreRank(q) {
  const value = evaluationScoreOf(q && q.evaluation, q);
  return value === null ? 0 : value;
}

/**
 * 只返回原题对象（绝不使用 report.nextPractice 的建议文本作为题面）。
 * 显式 questionId → 精确匹配；否则最低分已答题。
 */
export function resolveRetryQuestion(original, { questionId = null, report = null } = {}) {
  void report; // 报告只用于展示，不参与题面选择
  if (!isPlainObject(original)) {
    throw p0Error(400, 'NO_ANSWERED_QUESTION', '没有可复练的面试会话');
  }
  const questions = toArray(original.questions).filter((q) => q && typeof q === 'object');
  const wanted = cleanStr(questionId, 120);
  if (wanted) {
    const found = questions.find((q) => q.id === wanted);
    if (!found) throw p0Error(404, 'QUESTION_NOT_FOUND', '未找到对应的题目');
    if (!isAnsweredQuestion(found)) {
      throw p0Error(400, 'NO_ANSWERED_QUESTION', '该题目尚未作答，无法复练');
    }
    return { question: cloneJson(found), reason: 'explicit_question_id' };
  }
  const answered = questions.filter(isAnsweredQuestion);
  if (!answered.length) {
    throw p0Error(400, 'NO_ANSWERED_QUESTION', '还没有已作答的题目，无法复练');
  }
  const sorted = answered
    .map((q, idx) => ({ q, idx, score: scoreRank(q) }))
    .sort((a, b) => a.score - b.score || a.idx - b.idx);
  return { question: cloneJson(sorted[0].q), reason: 'lowest_score' };
}

/** 构建复练会话上的原题对象快照（只读对照，保留原回答与原评分）。 */
export function buildRetryQuestionPayload(
  originalQuestion,
  { original = null, job = null, snapshot = null, constraint = '', at = nowIso() } = {}
) {
  const q = isPlainObject(originalQuestion) ? originalQuestion : {};
  const orig = isPlainObject(original) ? original : {};
  const jobObj = isPlainObject(job) ? job : {};
  const qid = cleanStr(q.id, 120) || createId('q');
  const qText = cleanStr(q.text, 400);
  return {
    interviewId: cleanStr(orig.id, 120) || null,
    questionId: qid,
    id: qid,
    text: qText,
    kind: cleanStr(q.kind, 40) || 'behavior',
    competency: competencyForQuestion(q, jobObj),
    sourceJobId: cleanStr(q.sourceJobId, 120) || cleanStr(orig.jobId, 120) || null,
    sourceJobTitle: cleanStr(q.sourceJobTitle, 160) || cleanStr(jobObj.title, 160),
    sourceCompany: cleanStr(q.sourceCompany, 160) || cleanStr(jobObj.company, 160),
    fingerprint: cleanStr(q.fingerprint, 120) || cleanStr(orig.questionSetFingerprint, 120),
    resumeVersion: resumeVersionOfSnapshot(snapshot, at),
    answer: typeof q.answer === 'string' ? q.answer : q.answer == null ? '' : String(q.answer),
    answeredAt: q.answeredAt || null,
    evaluation: q.evaluation ? cloneJson(q.evaluation) : null,
    constraint: cleanStr(constraint, 200)
  };
}

function buildRetryFirstQuestion(retryQuestion, { at, attemptMode }) {
  const qid = createId('q');
  const rq = isPlainObject(retryQuestion) ? retryQuestion : {};
  return {
    id: qid,
    index: 0,
    text: cleanStr(rq.text, 400),
    kind: cleanStr(rq.kind, 40) || 'behavior',
    answer: '',
    askedAt: at,
    answeredAt: null,
    evaluation: null,
    isFollowUp: false,
    rootId: qid,
    sourceJobId: rq.sourceJobId || null,
    sourceJobTitle: rq.sourceJobTitle || '',
    sourceCompany: rq.sourceCompany || '',
    resumeVersion: rq.resumeVersion ? cloneJson(rq.resumeVersion) : null,
    competency: rq.competency || '综合能力',
    fingerprint: rq.fingerprint || '',
    source: 'resume',
    origin: 'retry',
    retryOfQuestionId: rq.questionId || rq.id || null,
    attemptMode,
    skipped: false
  };
}

function deriveSnapshotRef(snapshot, at, originalSession) {
  if (originalSession && isPlainObject(originalSession.snapshotRef)) {
    const ref = cloneJson(originalSession.snapshotRef);
    if (!ref.lockedAt) ref.lockedAt = snapshot && snapshot.lockedAt ? snapshot.lockedAt : at;
    if (ref.name === undefined) ref.name = snapshot && snapshot.name ? snapshot.name : '简历快照';
    return ref;
  }
  const snap = isPlainObject(snapshot) ? snapshot : {};
  return {
    source: 'interview',
    resumeId: snap.resumeId || null,
    name: snap.name || '简历快照',
    lockedAt: snap.lockedAt || at
  };
}

/**
 * 构建单题原题复练会话（mode:'practice'）。不触碰 applications/jobs，原会话不可变。
 * 首题由原题对象生成，constraint 单列不覆盖原题文本。
 */
export function buildRetrySession({
  id = null,
  originalSession = null,
  originalQuestion = null,
  retryQuestion = null,
  job = null,
  snapshot = null,
  snapshotRef = null,
  at = nowIso(),
  style = null,
  round = null,
  durationMin = null,
  source = 'mock',
  attemptMode = 'independent',
  constraint = ''
} = {}) {
  const orig = isPlainObject(originalSession) ? originalSession : {};
  const origQ = isPlainObject(originalQuestion) ? originalQuestion : {};
  const rq = isPlainObject(retryQuestion)
    ? cloneJson(retryQuestion)
    : buildRetryQuestionPayload(origQ, { original: orig, job, snapshot, constraint, at });
  const cleanAttemptMode = normalizeAttemptMode(attemptMode);
  const snap = isPlainObject(snapshot)
    ? cloneJson(snapshot)
    : { resumeId: null, name: '个人经历库', content: {}, lockedAt: at };
  const ref = snapshotRef && isPlainObject(snapshotRef)
    ? cloneJson(snapshotRef)
    : deriveSnapshotRef(snap, at, orig);
  const cleanConstraint = cleanStr(constraint, 200);
  if (!rq.constraint && cleanConstraint) rq.constraint = cleanConstraint;
  const sessionId = id || createId('itv');
  const firstQuestion = buildRetryFirstQuestion(rq, { at, attemptMode: cleanAttemptMode });
  if (isPlainObject(originalQuestion) && ['job', 'resume', 'behavior', 'knowledge'].includes(originalQuestion.source)) {
    firstQuestion.source = originalQuestion.source;
  }
  const jobObj = isPlainObject(job) ? job : {};
  const company = cleanStr(jobObj.company, 80);
  const titleLabel = [company, cleanStr(jobObj.title, 80)].filter(Boolean).join(' · ') || '综合练习';
  return {
    id: sessionId,
    jobId: orig.jobId || null,
    resumeId: snap.resumeId || null,
    resumeSnapshot: snap,
    snapshotRef: ref,
    sourceApplicationId: null,
    title: `原题复练 · ${titleLabel}`,
    style: cleanStr(style, 40) || cleanStr(orig.style, 40) || 'standard',
    round: cleanStr(round, 40) || cleanStr(orig.round, 40) || '综合',
    durationMin: Number.isFinite(Number(durationMin)) && Number(durationMin) > 0
      ? Number(durationMin)
      : Number.isFinite(Number(orig.durationMin)) && Number(orig.durationMin) > 0
        ? Number(orig.durationMin)
        : 15,
    status: 'in_progress',
    mode: 'practice',
    evaluationVersion: 2,
    questions: [firstQuestion],
    planned: [{ text: rq.text, kind: rq.kind, competency: rq.competency }],
    currentIndex: 0,
    startedAt: at,
    endedAt: null,
    report: null,
    source: source === 'model' ? 'model' : 'mock',
    questionSetFingerprint: orig.questionSetFingerprint || '',
    fingerprintInput: orig.fingerprintInput ? cloneJson(orig.fingerprintInput) : null,
    reverse: { items: [], updatedAt: at },
    attempts: [],
    followUpCount: 0,
    retryOf: orig.id || null,
    retryQuestion: rq,
    retryScopeKey: buildRetryScopeKey({ jobId: orig.jobId || null, resumeSnapshot: snap, question: origQ }),
    attemptMode: cleanAttemptMode,
    assisted: cleanAttemptMode !== 'independent',
    hints: [],
    exampleViewedAt: null,
    example: null,
    constraint: cleanConstraint || rq.constraint || '',
    attemptOf: { interviewId: orig.id || null, questionId: rq.questionId || origQ.id || null },
    practice: {
      scope: 'single_ability',
      ability: rq.competency || competencyForQuestion(origQ, jobObj),
      baseInterviewId: orig.id || null,
      baseQuestionId: rq.questionId || origQ.id || null
    },
    createdAt: at,
    updatedAt: at
  };
}

/** 原会话仅追加 attempts 索引，返回新会话对象（不原地改）。 */
export function appendAttemptIndex(
  originalSession,
  { id = null, questionId = null, sessionId = null, attemptMode = 'independent', status = 'pending', score = null, retryScopeKey = '', createdAt = null } = {}
) {
  const orig = isPlainObject(originalSession) ? originalSession : {};
  const entry = {
    id: id || createId('att'),
    questionId: questionId || null,
    sessionId: sessionId || null,
    attemptMode: isAttemptMode(attemptMode) ? attemptMode : 'independent',
    status: status || 'pending',
    score: score === undefined ? null : score,
    retryScopeKey: retryScopeKey || '',
    createdAt: createdAt || nowIso()
  };
  return {
    ...orig,
    attempts: [...toArray(orig.attempts), entry]
  };
}

function assertAttemptEditable(interview) {
  if (!isPlainObject(interview)) throw p0Error(404, 'INTERVIEW_NOT_FOUND', '复练会话不存在或已被删除');
  const isRetry = Boolean(interview.retryQuestion && (interview.retryOf || interview.attemptOf));
  if (!isRetry) throw p0Error(400, 'NOT_RETRY_SESSION', '只有原题复练会话可以获取提示或查看示范');
  return true;
}

export function isRetrySession(interview) {
  return Boolean(
    isPlainObject(interview) &&
      interview.retryQuestion &&
      (interview.retryOf || interview.attemptOf)
  );
}

function syncQuestionAttemptMode(questions, questionId, attemptMode) {
  return toArray(questions).map((q) => {
    if (!q || typeof q !== 'object') return q;
    if (questionId && q.id !== questionId) return q;
    if (questionId && q.answeredAt) return q;
    return { ...q, attemptMode };
  });
}

/** 追加提示记录：hints[] 只在请求时写入，attemptMode 只升不降。返回新会话。 */
export function applyHint(interview, { text = '', level = 'nudge', at = nowIso(), questionId = null } = {}) {
  assertAttemptEditable(interview);
  const next = cloneJson(interview);
  const cleanText = cleanStr(text, 400);
  if (!cleanText) throw p0Error(400, 'HINT_EMPTY', '未能生成有效的提示内容');
  const mode = escalateAttemptMode(next.attemptMode, 'hint');
  const entry = { at: at || nowIso(), level: cleanStr(level, 40) || 'nudge', text: cleanText, requested: true };
  next.hints = [...toArray(next.hints), entry];
  next.attemptMode = mode;
  next.assisted = mode !== 'independent';
  next.questions = syncQuestionAttemptMode(next.questions, questionId || next.questions?.[0]?.id || null, mode);
  next.updatedAt = entry.at;
  return next;
}

/** 显式记录看过示范：example/exampleViewedAt + attemptMode 升为 after_example（只升不降）。 */
export function applyExample(interview, { text = '', at = nowIso(), questionId = null } = {}) {
  assertAttemptEditable(interview);
  const next = cloneJson(interview);
  const cleanText = cleanStr(text, 1200);
  if (!cleanText) throw p0Error(400, 'EXAMPLE_EMPTY', '未能生成有效的示范内容');
  const ts = at || nowIso();
  const mode = escalateAttemptMode(next.attemptMode, 'example');
  next.example = { text: cleanText, at: ts };
  next.exampleViewedAt = ts;
  next.attemptMode = mode;
  next.assisted = mode !== 'independent';
  next.questions = syncQuestionAttemptMode(next.questions, questionId || next.questions?.[0]?.id || null, mode);
  next.updatedAt = ts;
  return next;
}

function questionOfAttemptSession(session, questionId) {
  const questions = toArray(session && session.questions).filter((q) => q && typeof q === 'object');
  if (!questions.length) return null;
  if (questionId) {
    const match = questions.find((q) => q.retryOfQuestionId === questionId || q.id === questionId);
    if (match) return match;
    const rqid = session && session.retryQuestion && session.retryQuestion.questionId;
    if (rqid === questionId) return questions[0];
  }
  return questions[0];
}

function exclusionReason(mode) {
  if (mode === 'hinted') return '使用了提示（提示后作答）';
  if (mode === 'after_example') return '查看了示范（看示范后作答）';
  return '非独立作答';
}

/**
 * 汇总原题复练尝试与进步对比。
 * progress 仅 attemptMode === 'independent' 参与 improved/delta；hinted/after_example 列入 excluded。
 * 旧数据没有 attempts 索引时，也会从 attemptSessions 补全（只读）。
 */
export function listRetryAttempts({
  originalSession = null,
  originalQuestion = null,
  attemptSessions = [],
  scopeKey = null
} = {}) {
  const orig = isPlainObject(originalSession) ? originalSession : {};
  const origQ = isPlainObject(originalQuestion) ? originalQuestion : null;
  const wantedQuestionId = cleanStr(origQ && origQ.id, 120);
  const sessions = toArray(attemptSessions).filter((s) => isPlainObject(s));
  const sessionById = new Map();
  for (const s of sessions) if (s.id) sessionById.set(s.id, s);

  const computedScope =
    cleanStr(scopeKey, 400) ||
    (origQ && orig.resumeSnapshot
      ? buildRetryScopeKey({
          jobId: orig.jobId || null,
          resumeSnapshot: orig.resumeSnapshot,
          question: origQ
        })
      : '');

  const attempts = [];
  const seenSessions = new Set();
  const index = toArray(orig.attempts).filter((a) => isPlainObject(a));
  const indexBySession = new Map();
  for (const entry of index) {
    if (entry.sessionId) indexBySession.set(entry.sessionId, entry);
  }

  const buildAttempt = (entry, session) => {
    const sessionId = (entry && entry.sessionId) || (session && session.id) || '';
    const questionId = (entry && entry.questionId) || (origQ && origQ.id) || '';
    const attemptQuestion = questionOfAttemptSession(session, questionId);
    let status = entry && entry.status ? String(entry.status) : 'pending';
    let score = entry && entry.score !== undefined && entry.score !== null ? finiteScore(entry.score) : null;
    if (session && attemptQuestion && attemptQuestion.answeredAt) {
      status = evaluationStatusOf(attemptQuestion.evaluation, attemptQuestion);
      score = evaluationScoreOf(attemptQuestion.evaluation, attemptQuestion);
    } else if (session && isPlainObject(session.retryQuestion) && !attemptQuestion) {
      status = evaluationStatusOf(session.retryQuestion.evaluation, { skipped: false });
      score = evaluationScoreOf(session.retryQuestion.evaluation, { skipped: false });
    }
    const modeRaw = (session && session.attemptMode) || (entry && entry.attemptMode) || 'independent';
    const attemptMode = isAttemptMode(modeRaw) ? modeRaw : 'independent';
    return {
      id: (entry && entry.id) || (session && session.id) || createId('att'),
      attemptId: (entry && entry.id) || (session && session.id) || '',
      questionId,
      sessionId,
      attemptMode,
      mode: attemptMode,
      assisted: attemptMode !== 'independent',
      status,
      score,
      retryScopeKey: (entry && entry.retryScopeKey) || (session && session.retryScopeKey) || '',
      createdAt: (entry && entry.createdAt) || (session && session.createdAt) || '',
      hintsCount: toArray(session && session.hints).length,
      exampleViewed: Boolean(session && (session.exampleViewedAt || session.example)),
      constraint: cleanStr((session && session.constraint) || (entry && entry.constraint), 200)
    };
  };

  for (const entry of index) {
    if (wantedQuestionId && entry.questionId !== wantedQuestionId) continue;
    if (computedScope && entry.retryScopeKey && entry.retryScopeKey !== computedScope) continue;
    const session = entry.sessionId ? sessionById.get(entry.sessionId) || null : null;
    if (session) seenSessions.add(session.id);
    attempts.push(buildAttempt(entry, session));
  }
  for (const session of sessions) {
    if (seenSessions.has(session.id)) continue;
    // 没有索引的历史/异常数据：从复练会话自身补全
    const rq = isPlainObject(session.retryQuestion) ? session.retryQuestion : {};
    const qid = cleanStr(rq.questionId || rq.id, 120);
    if (wantedQuestionId && qid && qid !== wantedQuestionId) continue;
    const scopeOfSession = cleanStr(session.retryScopeKey, 400);
    if (computedScope && scopeOfSession && scopeOfSession !== computedScope) continue;
    attempts.push(buildAttempt(indexBySession.get(session.id) || null, session));
  }
  attempts.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

  const baselineStatus = origQ ? evaluationStatusOf(origQ.evaluation, origQ) : null;
  const baselineScore = origQ ? evaluationScoreOf(origQ.evaluation, origQ) : null;
  const baseline = {
    score: baselineScore,
    status: baselineStatus
  };
  const independent = [];
  const excluded = [];
  for (const attempt of attempts) {
    if (attempt.attemptMode === 'independent') {
      const delta =
        baselineScore !== null && attempt.score !== null ? Math.round((attempt.score - baselineScore) * 10) / 10 : null;
      independent.push({
        attemptId: attempt.attemptId || attempt.id,
        sessionId: attempt.sessionId,
        score: attempt.score,
        status: attempt.status,
        delta
      });
    } else {
      excluded.push({
        id: attempt.attemptId || attempt.id,
        mode: attempt.attemptMode,
        reason: exclusionReason(attempt.attemptMode)
      });
    }
  }
  const scoredIndependent = independent.filter((a) => a.delta !== null);
  const delta = scoredIndependent.length ? scoredIndependent[scoredIndependent.length - 1].delta : null;

  return {
    attempts,
    progress: {
      baseline,
      independent,
      excluded,
      delta,
      label: '仅对比独立作答（未看提示/示范）'
    }
  };
}

export const P0_ATTEMPT_LABELS = Object.freeze({ ...ATTEMPT_MODE_LABELS });

export default {
  resolveRetryQuestion,
  buildRetryQuestionPayload,
  buildRetrySession,
  appendAttemptIndex,
  applyHint,
  applyExample,
  listRetryAttempts,
  evaluationStatusOf,
  evaluationScoreOf,
  competencyForQuestion,
  isRetrySession
};

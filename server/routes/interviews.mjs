// 模拟面试路由：创建会话（锁定简历快照）、作答评估/追问、反问、结束报告、复练、CRUD
import { HttpError, readJson, sendJson } from '../http-utils.mjs';
import { createId, nowIso } from '../../packages/shared/model.mjs';
import {
  planInterview,
  evaluateAnswer,
  decideNext,
  buildReport,
  answerReverse,
  normalizeStyle,
  normalizeRound,
  normalizeDuration,
  normalizePlanned,
  inferKind,
  questionCountForDuration,
  STYLES,
} from '../../packages/interview/engine.mjs';
import { pickQuestionsFor } from '../../packages/knowledge/question-bank.mjs';
import {
  skippedEvaluation,
  evaluateAnswerP0,
  rescoreAnswer,
} from '../../packages/interview/p0-score.mjs';
import { buildReportP0 } from '../../packages/interview/p0-report.mjs';
import {
  normalizeInterviewMode,
  normalizePracticeInput as normalizeP0PracticeInput,
  resolveModeSnapshot,
} from '../../packages/interview/p0-mode.mjs';

async function optionalImport(relPath) {
  try {
    return await import(relPath);
  } catch (err) {
    if (err && (err.code === 'ERR_MODULE_NOT_FOUND' || err.code === 'MODULE_NOT_FOUND')) return null;
    throw err;
  }
}

function normKeyText(text) {
  return String(text || '').replace(/\s+/g, '').toLowerCase();
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function cleanStr(value, max = 400) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function cloneJson(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function createLock() {
  let tail = Promise.resolve();
  return function withLock(fn) {
    const run = tail.then(fn, fn);
    tail = run.then(
      () => {},
      () => {}
    );
    return run;
  };
}

function resolveStyle(input) {
  if (input === undefined || input === null || input === '') return 'standard';
  if (typeof input !== 'string') throw new HttpError(400, 'INVALID_STYLE', '面试风格无效，可选 gentle / standard / stress');
  const raw = input.trim();
  if (STYLES.includes(raw)) return raw;
  if (/温和|引导/.test(raw)) return 'gentle';
  if (/压力/.test(raw)) return 'stress';
  if (/标准|专业/.test(raw)) return 'standard';
  throw new HttpError(400, 'INVALID_STYLE', '面试风格无效，可选 gentle / standard / stress');
}

function resolveRound(input) {
  if (input === undefined || input === null || input === '') return '综合';
  if (typeof input !== 'string') throw new HttpError(400, 'INVALID_ROUND', '面试轮次无效');
  const raw = input.trim();
  if (!raw) return '综合';
  if (raw.length > 20) throw new HttpError(400, 'INVALID_ROUND', '面试轮次名称过长');
  return normalizeRound(raw);
}

function resolveDuration(input) {
  if (input === undefined || input === null || input === '') return 15;
  const n = Number(input);
  if (!Number.isFinite(n) || n <= 0) throw new HttpError(400, 'INVALID_DURATION', '面试时长无效，请输入正数分钟（如 15、30、45）');
  if (n < 5 || n > 120) throw new HttpError(400, 'INVALID_DURATION', '面试时长需在 5 到 120 分钟之间');
  return normalizeDuration(n);
}

function interviewTitle(job, round) {
  const company = cleanStr(job && job.company, 80);
  const label = company || '综合';
  if (label === '综合' && (!round || round === '综合')) return '模拟面试 · 综合练习';
  return `模拟面试 · ${label} ${round || '综合'}`.trim();
}

function buildSnapshotFromResume(resume, at) {
  return {
    resumeId: resume.id || null,
    name: cleanStr(resume.name, 200) || '未命名简历',
    content: cloneJson(resume.content && typeof resume.content === 'object' ? resume.content : {}),
    lockedAt: at,
  };
}

function buildSnapshotFromProfile(profile, at) {
  return {
    resumeId: null,
    name: '个人经历库',
    content: cloneJson(profile && typeof profile === 'object' ? profile : {}),
    lockedAt: at,
  };
}

function normalizeStoredSnapshot(snapshot, at) {
  if (!isPlainObject(snapshot) || !isPlainObject(snapshot.content)) return null;
  return {
    resumeId: snapshot.resumeId || null,
    name: cleanStr(snapshot.name, 200) || '简历快照',
    content: cloneJson(snapshot.content),
    lockedAt: snapshot.lockedAt || at,
  };
}

function makeQuestion({ text, kind, index, isFollowUp = false, rootId = null, at, id = null }) {
  const qid = id || createId('q');
  return {
    id: qid,
    index,
    text,
    kind,
    answer: '',
    askedAt: at,
    answeredAt: null,
    evaluation: null,
    isFollowUp: Boolean(isFollowUp),
    rootId: isFollowUp ? rootId || null : qid,
  };
}

function scoreOf(q) {
  const n = Number(q && q.evaluation && q.evaluation.score);
  return Number.isFinite(n) ? n : 0;
}

function historyScoreOf(q) {
  const ev = q && q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : null;
  if (!ev) return null;
  if (ev.status && ev.status !== 'scored') return null;
  if (ev.score === null || ev.score === undefined || ev.score === '') return null;
  const n = Number(ev.score);
  return Number.isFinite(n) ? n : null;
}

function historyBefore(questions, target) {
  return questions
    .filter((q) => q && q.answeredAt && q !== target && q.id !== target.id)
    .map((q) => ({
      question: q.text,
      text: q.text,
      kind: q.kind,
      answer: q.answer || '',
      score: historyScoreOf(q),
      isFollowUp: Boolean(q.isFollowUp),
      rootId: q.rootId || null,
    }));
}

/** 下一题生成失败时的本地回退：取首个未问过的计划题，避免已作答内容丢失。 */
function nextPlannedFallback(history, target, planned) {
  const askedKeys = new Set(history.map((h) => normKeyText(h.question)));
  askedKeys.add(normKeyText(target.text));
  const nextPlanned = normalizePlanned(planned).find((q) => !askedKeys.has(normKeyText(q.text))) || null;
  return { question: nextPlanned, isFollowUp: false };
}

function answeredHistory(questions) {
  return questions
    .filter((q) => q && q.answeredAt)
    .map((q) => ({
      question: q.text,
      text: q.text,
      kind: q.kind,
      answer: q.answer || '',
      score: historyScoreOf(q),
    }));
}

export function register(router, ctx = {}) {
  const { store, ai } = ctx;
  const withLock = createLock();

  function loadInterviews() {
    const list = store.getSection('interviews');
    return Array.isArray(list) ? list : [];
  }

  function saveInterviews(list) {
    store.setSection('interviews', list);
  }

  function loadJobs() {
    const list = store.getSection('jobs');
    return Array.isArray(list) ? list : [];
  }

  function loadApplications() {
    const list = store.getSection('applications');
    return Array.isArray(list) ? list : [];
  }

  function findJob(jobId) {
    if (!jobId) return null;
    return loadJobs().find((j) => j && j.id === jobId) || null;
  }

  function findApplicationSnapshot(jobId) {
    if (!jobId) return null;
    const apps = loadApplications().filter((a) => a && a.jobId === jobId);
    // 优先取带简历快照的投递记录（若有多条，取最近更新的）
    const withSnapshot = apps
      .filter((a) => isPlainObject(a.resumeSnapshot) && isPlainObject(a.resumeSnapshot.content))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return withSnapshot.length ? withSnapshot[0].resumeSnapshot : null;
  }

  function findApplicationRecord(jobId) {
    if (!jobId) return null;
    const apps = loadApplications().filter((a) => a && a.jobId === jobId);
    const withSnapshot = apps
      .filter((a) => isPlainObject(a.resumeSnapshot) && isPlainObject(a.resumeSnapshot.content))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return withSnapshot.length ? withSnapshot[0] : null;
  }

  function findInterviewIndex(list, id) {
    const idx = list.findIndex((itv) => itv && itv.id === id);
    if (idx < 0) throw new HttpError(404, 'INTERVIEW_NOT_FOUND', '模拟面试会话不存在或已被删除');
    return idx;
  }

  async function currentSource() {
    try {
      const status = await ai.getStatus();
      return status && status.mode === 'live' ? 'model' : 'mock';
    } catch {
      return 'mock';
    }
  }

  /** 按契约解析本次会话应使用的简历快照（深拷贝）：投递快照 > 指定简历 > 当前个人经历库。 */
  function resolveSnapshot({ jobId, resumeId, at, fallbackSnapshot = null }) {
    const appSnapshot = findApplicationSnapshot(jobId);
    if (appSnapshot) return normalizeStoredSnapshot(appSnapshot, at);
    if (fallbackSnapshot) {
      const normalized = normalizeStoredSnapshot(fallbackSnapshot, at);
      if (normalized) {
        normalized.lockedAt = at;
        return normalized;
      }
    }
    if (resumeId) {
      const resumes = store.getSection('resumes');
      const list = Array.isArray(resumes) ? resumes : [];
      const resume = list.find((r) => r && r.id === resumeId);
      if (!resume) throw new HttpError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
      return buildSnapshotFromResume(resume, at);
    }
    const profile = store.getSection('profile');
    return buildSnapshotFromProfile(profile, at);
  }

  function normalizeModeInput(input) {
    // W5 集成：统一走 W3 p0-mode 的模式归一（缺省 real；非法 400 INVALID_MODE）
    return normalizeInterviewMode(input);
  }

  function normalizePracticeInput(input) {
    // W5 集成：统一走 W3 p0-mode 的专项训练参数校验
    return normalizeP0PracticeInput(input);
  }

  /** 解析快照并附带 snapshotRef / sourceApplicationId（W5 集成：走 W3 resolveModeSnapshot；不写 applications）。 */
  function resolveSnapshotWithRef({ mode, jobId, resumeId, practice, at }) {
    const resolved = resolveModeSnapshot({
      mode,
      jobId: jobId || null,
      resumeId: resumeId || null,
      practice: practice || null,
      jobs: loadJobs(),
      resumes: store.getSection('resumes'),
      applications: loadApplications(),
      interviews: loadInterviews(),
      profile: store.getSection('profile'),
      at,
    });
    return {
      snapshot: resolved.snapshot,
      snapshotRef: resolved.snapshotRef,
      sourceApplicationId: resolved.sourceApplicationId,
      practice: resolved.practice,
    };
  }

  function buildSession({
    id,
    job,
    snapshot,
    style,
    round,
    durationMin,
    planned,
    source,
    at,
    mode = 'real',
    snapshotRef = null,
    sourceApplicationId = null,
    practice = null,
    questionSetFingerprint = undefined,
    fingerprintInput = undefined,
    memory = undefined,
    firstQuestion = null,
  }) {
    const first = planned[0] || {
      text: '请先做一个 1-2 分钟的自我介绍，重点说说你与目标岗位最相关的经历和优势。',
      kind: 'opening',
    };
    const firstQ =
      firstQuestion ||
      makeQuestion({
        text: first.text,
        kind: first.kind,
        index: 0,
        isFollowUp: false,
        at,
      });
    const session = {
      id,
      jobId: job ? job.id : null,
      resumeId: snapshot.resumeId || null,
      resumeSnapshot: snapshot,
      title: interviewTitle(job, round),
      style,
      round,
      durationMin,
      status: 'in_progress',
      questions: [firstQ],
      currentIndex: 0,
      startedAt: at,
      endedAt: null,
      report: null,
      source,
      planned: planned.map((q) => ({
        text: q.text,
        kind: q.kind,
        ...(q.competency ? { competency: q.competency } : {}),
        ...(q.source ? { source: q.source } : {}),
      })),
      mode,
      evaluationVersion: 2,
      snapshotRef: snapshotRef || {
        source: snapshot && snapshot.resumeId ? 'resume' : 'profile',
        applicationId: sourceApplicationId || null,
        resumeId: snapshot?.resumeId || null,
        name: snapshot?.name || '',
        lockedAt: snapshot?.lockedAt || at,
      },
      sourceApplicationId: sourceApplicationId || null,
      reverse: { items: [], updatedAt: at },
      attempts: [],
      followUpCount: 0,
      createdAt: at,
      updatedAt: at,
    };
    if (practice) session.practice = practice;
    if (questionSetFingerprint) session.questionSetFingerprint = questionSetFingerprint;
    if (fingerprintInput) session.fingerprintInput = fingerprintInput;
    if (memory) session.memory = memory;
    return session;
  }

  function collectReverseItems(interview) {
    if (!interview || typeof interview !== 'object') return [];
    const rev = interview.reverse;
    if (rev && typeof rev === 'object' && !Array.isArray(rev) && Array.isArray(rev.items)) return rev.items;
    if (Array.isArray(rev)) return rev;
    if (rev && typeof rev === 'object' && rev.question) return [rev];
    if (Array.isArray(interview.reverses)) return interview.reverses;
    return [];
  }

  function stopReasonForEvaluation(evaluation) {
    const st = evaluation && evaluation.status;
    if (st === 'skipped') return 'skipped';
    if (st === 'invalid_answer') return 'invalid_answer';
    if (st === 'scoring_failed' || st === 'not_assessed') return 'not_scored';
    return 'answered_enough';
  }

  // 创建模拟面试会话
  router.add('POST', '/api/interviews', async (req, res) => {
    const parsed = req && req.body !== undefined ? req.body : await readJson(req);
    const body = isPlainObject(parsed) ? parsed : {};
    let jobId = null;
    if (body.jobId !== undefined && body.jobId !== null && body.jobId !== '') {
      if (typeof body.jobId !== 'string') throw new HttpError(400, 'VALIDATION_ERROR', 'jobId 必须为字符串');
      jobId = body.jobId.trim().slice(0, 120);
    }
    let resumeId = null;
    if (body.resumeId !== undefined && body.resumeId !== null && body.resumeId !== '') {
      if (typeof body.resumeId !== 'string') throw new HttpError(400, 'VALIDATION_ERROR', 'resumeId 必须为字符串');
      resumeId = body.resumeId.trim().slice(0, 120);
    }
    const style = resolveStyle(body.style);
    const round = resolveRound(body.round);
    const durationMin = resolveDuration(body.durationMin);
    const mode = normalizeModeInput(body.mode);
    const practice = mode === 'practice' ? normalizePracticeInput(body.practice) : null;

    return withLock(async () => {
      let job = null;
      if (jobId) {
        job = findJob(jobId);
        if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', '岗位不存在或已被删除');
      }
      const at = nowIso();
      const resolvedMode = resolveSnapshotWithRef({
        mode,
        jobId: jobId || null,
        resumeId,
        practice,
        at,
      });
      const { snapshot, snapshotRef, sourceApplicationId } = resolvedMode;
      const resolvedPractice = resolvedMode.practice || practice;
      const knowledge = pickQuestionsFor({ job, count: 8, round });
      const p0Plan = await optionalImport('../../packages/interview/p0-plan.mjs');
      const p0Memory = await optionalImport('../../packages/interview/p0-memory.mjs');
      let planned = [];
      let questionSetFingerprint;
      let fingerprintInput;
      if (p0Plan && typeof p0Plan.planInterviewP0 === 'function') {
        const plan = await p0Plan.planInterviewP0({
          ai,
          job,
          resume: snapshot,
          style,
          round,
          durationMin,
          knowledge,
          previousInterview: null,
          forceReplan: true,
          at,
        });
        const rawPlanned = Array.isArray(plan && plan.planned) ? plan.planned : [];
        planned = rawPlanned
          .map((q, i) => {
            const text = cleanStr(q && (q.text || q.question), 200);
            if (!text) return null;
            const kind = q && ['opening', 'resume', 'job', 'behavior', 'technical', 'reverse'].includes(q.kind)
              ? q.kind
              : inferKind(text, i);
            const out = { text, kind };
            if (q && q.competency) out.competency = cleanStr(q.competency, 80);
            if (q && q.source) out.source = cleanStr(q.source, 40);
            return out;
          })
          .filter(Boolean);
        if (!planned.length) planned = normalizePlanned(plan && plan.planned);
        questionSetFingerprint = (plan && (plan.fingerprint || plan.questionSetFingerprint)) || undefined;
        fingerprintInput = (plan && plan.fingerprintInput) || undefined;
      } else {
        const plan = await planInterview({
          ai,
          job,
          resume: snapshot,
          style,
          round,
          durationMin,
          knowledge,
        });
        planned = normalizePlanned(plan.questions);
      }
      const source = await currentSource();
      const first = planned[0] || {
        text: '请先做一个 1-2 分钟的自我介绍，重点说说你与目标岗位最相关的经历和优势。',
        kind: 'opening',
      };
      let firstQuestion = null;
      if (p0Plan && typeof p0Plan.buildQuestionObject === 'function') {
        const resumeVersion = {
          resumeId: snapshot.resumeId || null,
          name: snapshot.name || '',
          lockedAt: snapshot.lockedAt || at,
          contentHash: (fingerprintInput && fingerprintInput.resumeHash) || '',
        };
        firstQuestion = p0Plan.buildQuestionObject({
          id: createId('q'),
          index: 0,
          text: first.text,
          kind: first.kind,
          isFollowUp: false,
          rootId: null,
          at,
          origin: 'planned',
          source: first.source,
          sourceJobId: job ? job.id : null,
          sourceJobTitle: job ? job.title : '',
          sourceCompany: job ? job.company : '',
          resumeVersion,
          competency: first.competency,
          fingerprint: questionSetFingerprint,
        });
      }
      const memory = p0Memory && typeof p0Memory.emptyMemory === 'function' ? p0Memory.emptyMemory() : undefined;
      const interview = buildSession({
        id: createId('itv'),
        job,
        snapshot,
        style,
        round,
        durationMin,
        planned,
        source,
        at,
        mode,
        snapshotRef,
        sourceApplicationId,
        practice: resolvedPractice,
        questionSetFingerprint,
        fingerprintInput,
        memory,
        firstQuestion,
      });
      const list = loadInterviews();
      list.push(interview);
      saveInterviews(list);
      sendJson(res, 200, { interview });
    });
  });

  // 会话列表
  router.add('GET', '/api/interviews', async (req, res) => {
    sendJson(res, 200, { interviews: loadInterviews() });
  });

  // 会话详情
  router.add('GET', '/api/interviews/:id', async (req, res, params = {}) => {
    const id = (params && params.id) || (req && req.params && req.params.id);
    const list = loadInterviews();
    const interview = list.find((itv) => itv && itv.id === id);
    if (!interview) throw new HttpError(404, 'INTERVIEW_NOT_FOUND', '模拟面试会话不存在或已被删除');
    sendJson(res, 200, { interview });
  });

  // 提交回答：评估当前题 → 追问 / 下一题 / 无更多题
  router.add('POST', '/api/interviews/:id/answer', async (req, res, params = {}) => {
    const parsed = req && req.body !== undefined ? req.body : await readJson(req);
    const body = isPlainObject(parsed) ? parsed : {};
    const id = (params && params.id) || (req && req.params && req.params.id);
    const skipped = body.skipped === true;
    const rawAnswer = typeof body.answer === 'string' ? body.answer : '';
    const answer = rawAnswer.trim();
    if (!skipped) {
      if (!answer) throw new HttpError(400, 'EMPTY_ANSWER', '回答不能为空，请先输入你的回答再提交');
      if (answer.length > 8000) throw new HttpError(400, 'ANSWER_TOO_LONG', '回答内容过长（最多 8000 字）');
    }

    const questionId =
      typeof body.questionId === 'string' && body.questionId.trim() ? body.questionId.trim() : null;

    return withLock(async () => {
      const list = loadInterviews();
      const idx = findInterviewIndex(list, id);
      const current = list[idx];
      if (current.status === 'completed') {
        throw new HttpError(400, 'INTERVIEW_COMPLETED', '本次模拟面试已结束，无法继续作答');
      }
      const interview = cloneJson(current);
      const questions = Array.isArray(interview.questions) ? interview.questions : [];

      let target = null;
      if (questionId) {
        target = questions.find((q) => q && q.id === questionId) || null;
        if (!target) throw new HttpError(404, 'QUESTION_NOT_FOUND', '未找到对应的题目');
        if (target.answeredAt) throw new HttpError(400, 'ALREADY_ANSWERED', '该题目已经作答，不能重复提交');
      } else {
        for (let i = questions.length - 1; i >= 0; i -= 1) {
          if (questions[i] && !questions[i].answeredAt) {
            target = questions[i];
            break;
          }
        }
        if (!target) {
          const cis = Number(interview.currentIndex);
          if (Number.isInteger(cis) && cis >= 0 && cis < questions.length && questions[cis] && !questions[cis].answeredAt) {
            target = questions[cis];
          }
        }
        if (!target) {
          throw new HttpError(400, 'ALREADY_ANSWERED', '当前没有待作答的题目（所有题目均已作答）');
        }
      }

      const job = findJob(interview.jobId);
      const history = historyBefore(questions, target);
      const at = nowIso();
      const p0Memory = await optionalImport('../../packages/interview/p0-memory.mjs');
      const p0Followup = await optionalImport('../../packages/interview/p0-followup.mjs');
      const p0Plan = await optionalImport('../../packages/interview/p0-plan.mjs');

      let evaluation;
      let followUp = null;
      if (skipped) {
        evaluation = skippedEvaluation({
          at,
          meta: { source: interview.source === 'model' ? 'model' : 'mock', evaluatedAt: at },
        });
      } else {
        const result = await evaluateAnswerP0({
          ai,
          job,
          resume: interview.resumeSnapshot,
          style: interview.style,
          question: target,
          answer,
          history,
          memory:
            interview.memory ||
            (p0Memory && typeof p0Memory.emptyMemory === 'function' ? p0Memory.emptyMemory() : undefined),
          at,
        });
        evaluation = result.evaluation;
        followUp = result.followUp;
      }
      // 强制：仅有效且已评分的回答保留追问；无效/跳过/未评分不追问
      const safeFollowUp = evaluation.status === 'scored' ? followUp : null;
      target.answer = skipped ? '' : answer;
      target.answeredAt = at;
      target.evaluation = evaluation;
      if (skipped) {
        target.skipped = true;
        target.skippedAt = at;
      }

      if (p0Memory && typeof p0Memory.updateMemory === 'function') {
        try {
          const nextMemory = await p0Memory.updateMemory({
            memory: interview.memory,
            question: target,
            answer: skipped ? '' : answer,
            evaluation,
            job,
            resumeSnapshot: interview.resumeSnapshot,
            at,
          });
          if (nextMemory) interview.memory = nextMemory;
        } catch {
          // 记忆更新失败不影响作答主流程
        }
      }

      const answeredCount = questions.filter((q) => q && q.answeredAt).length;
      const plannedForDecision =
        Array.isArray(interview.planned) && interview.planned.length
          ? interview.planned
          : questions.filter((q) => !q.isFollowUp).map((q) => ({ text: q.text, kind: q.kind }));

      let decision = null;
      let followUpDecision = null;
      if (p0Followup && typeof p0Followup.decideNextP0 === 'function') {
        try {
          decision = await p0Followup.decideNextP0({
            ai,
            job,
            resume: interview.resumeSnapshot,
            style: interview.style,
            question: target,
            answer: skipped ? '' : answer,
            evaluation,
            history,
            memory: interview.memory,
            askedCount: answeredCount,
            planned: plannedForDecision,
            followUp: safeFollowUp,
            followUpCount: Number(interview.followUpCount) || 0,
            at,
          });
          followUpDecision =
            decision && decision.followUpDecision
              ? decision.followUpDecision
              : {
                  shouldFollowUp: Boolean(decision && decision.isFollowUp),
                  stopReason: decision && decision.isFollowUp ? null : stopReasonForEvaluation(evaluation),
                  budget: {
                    sameQuestionFollowUps: 0,
                    totalFollowUps: Number(interview.followUpCount) || 0,
                    maxSameQuestion: 1,
                    maxTotal: 3,
                  },
                  at,
                };
          if (decision && decision.isFollowUp) {
            interview.followUpCount = (Number(interview.followUpCount) || 0) + 1;
          }
        } catch {
          // 追问决策/下一题生成失败（如 live 模型网络异常）不阻塞作答保存：本地回退到下一计划题
          decision = nextPlannedFallback(history, target, plannedForDecision);
          followUpDecision = {
            shouldFollowUp: false,
            stopReason: stopReasonForEvaluation(evaluation),
            budget: {
              sameQuestionFollowUps: 0,
              totalFollowUps: Number(interview.followUpCount) || 0,
              maxSameQuestion: 1,
              maxTotal: 3,
            },
            at,
          };
        }
      } else {
        try {
          decision = await decideNext({
            ai,
            job,
            resume: interview.resumeSnapshot,
            style: interview.style,
            question: target,
            answer: skipped ? '' : answer,
            history,
            askedCount: answeredCount,
            planned: plannedForDecision,
            followUp: safeFollowUp,
          });
        } catch {
          // 下一题生成失败时本地回退到首个未问计划题，避免已作答内容丢失
          decision = nextPlannedFallback(history, target, plannedForDecision);
        }
        const isFu = Boolean(decision && decision.isFollowUp);
        followUpDecision = {
          shouldFollowUp: isFu,
          stopReason: isFu ? null : safeFollowUp ? 'answered_enough' : stopReasonForEvaluation(evaluation),
          budget: {
            sameQuestionFollowUps: 0,
            totalFollowUps: Number(interview.followUpCount) || 0,
            maxSameQuestion: 1,
            maxTotal: 3,
          },
          at,
        };
        if (isFu) interview.followUpCount = (Number(interview.followUpCount) || 0) + 1;
      }
      target.followUpDecision = followUpDecision;

      let nextQuestion = null;
      if (decision && decision.question && decision.question.text) {
        const isFollowUp = Boolean(decision.isFollowUp || decision.question.isFollowUp);
        const rootId = isFollowUp
          ? decision.question.rootId || target.rootId || target.id
          : null;
        const nextAt = nowIso();
        if (p0Plan && typeof p0Plan.buildQuestionObject === 'function') {
          const resumeVersion = {
            resumeId: interview.resumeSnapshot?.resumeId || null,
            name: interview.resumeSnapshot?.name || '',
            lockedAt: interview.resumeSnapshot?.lockedAt || at,
            contentHash: (interview.fingerprintInput && interview.fingerprintInput.resumeHash) || '',
          };
          nextQuestion = p0Plan.buildQuestionObject({
            id: createId('q'),
            index: questions.length,
            text: decision.question.text,
            kind: decision.question.kind || target.kind || 'behavior',
            isFollowUp,
            rootId,
            at: nextAt,
            origin: isFollowUp ? 'follow_up' : 'planned',
            source: target.source,
            sourceJobId: target.sourceJobId ?? (interview.jobId || null),
            sourceJobTitle: target.sourceJobTitle || (job ? job.title : ''),
            sourceCompany: target.sourceCompany || (job ? job.company : ''),
            resumeVersion,
            competency: decision.question.competency || target.competency,
            fingerprint: target.fingerprint || interview.questionSetFingerprint,
          });
        } else {
          nextQuestion = makeQuestion({
            text: decision.question.text,
            kind: decision.question.kind || target.kind || 'behavior',
            index: questions.length,
            isFollowUp,
            rootId,
            at: nextAt,
          });
        }
        questions.push(nextQuestion);
        interview.questions = questions;
        interview.currentIndex = nextQuestion.index;
      } else {
        interview.questions = questions;
        interview.currentIndex = questions.length;
      }
      interview.updatedAt = nowIso();
      list[idx] = interview;
      saveInterviews(list);
      sendJson(res, 200, {
        interview,
        evaluation,
        nextQuestion,
        followUpDecision: target.followUpDecision || null,
        stopReason: target.followUpDecision ? target.followUpDecision.stopReason : null,
      });
    });
  });

  // 反问：根据岗位与上下文回答用户的反问
  router.add('POST', '/api/interviews/:id/reverse', async (req, res, params = {}) => {
    const parsed = req && req.body !== undefined ? req.body : await readJson(req);
    const body = isPlainObject(parsed) ? parsed : {};
    const id = (params && params.id) || (req && req.params && req.params.id);
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) throw new HttpError(400, 'QUESTION_REQUIRED', '请输入你想反问的问题');
    if (question.length > 500) throw new HttpError(400, 'QUESTION_TOO_LONG', '反问内容过长（最多 500 字）');

    return withLock(async () => {
      const list = loadInterviews();
      const idx = findInterviewIndex(list, id);
      const interview = list[idx];
      const job = findJob(interview.jobId);
      const { answer } = await answerReverse({
        ai,
        job,
        question,
        history: answeredHistory(Array.isArray(interview.questions) ? interview.questions : []),
      });
      sendJson(res, 200, { answer });
    });
  });

  // 结束面试并生成报告（幂等）
  router.add('POST', '/api/interviews/:id/finish', async (req, res, params = {}) => {
    const id = (params && params.id) || (req && req.params && req.params.id);
    return withLock(async () => {
      const list = loadInterviews();
      const idx = findInterviewIndex(list, id);
      const current = list[idx];
      if (current.status === 'completed') {
        sendJson(res, 200, { interview: current });
        return;
      }
      const interview = cloneJson(current);
      const questions = Array.isArray(interview.questions) ? interview.questions : [];
      const answered = questions.filter((q) => q && q.answeredAt);
      if (!answered.length) {
        throw new HttpError(400, 'NO_ANSWERS', '还没有作答任何题目，请至少完成 1 道题后再结束面试');
      }
      const job = findJob(interview.jobId);
      const at = nowIso();
      const report = await buildReportP0({
        ai,
        job,
        resume: interview.resumeSnapshot,
        style: interview.style,
        questions,
        reverses: collectReverseItems(interview),
        mode: interview.mode || 'real',
        at,
      });
      interview.status = 'completed';
      interview.endedAt = at;
      interview.report = report;
      interview.currentIndex = questions.length;
      interview.updatedAt = at;
      list[idx] = interview;
      saveInterviews(list);
      sendJson(res, 200, { interview });
    });
  });

  // 重评已作答题目（scoring_failed 待评价 → 重新评分；已完成会话重算报告并保留 endedAt）
  router.add('POST', '/api/interviews/:id/questions/:qid/rescore', async (req, res, params = {}) => {
    const id = (params && params.id) || (req && req.params && req.params.id);
    const qid = (params && params.qid) || (req && req.params && req.params.qid);
    return withLock(async () => {
      const list = loadInterviews();
      const idx = findInterviewIndex(list, id);
      const current = list[idx];
      const interview = cloneJson(current);
      const questions = Array.isArray(interview.questions) ? interview.questions : [];
      const target = questions.find((q) => q && q.id === qid) || null;
      if (!target) throw new HttpError(404, 'QUESTION_NOT_FOUND', '未找到对应的题目');
      if (!target.answeredAt) throw new HttpError(400, 'QUESTION_NOT_ANSWERED', '该题目尚未作答，无法重评');
      if (target.skipped) throw new HttpError(400, 'QUESTION_SKIPPED', '已跳过的题目无需重评');

      const job = findJob(interview.jobId);
      const history = historyBefore(questions, target);
      const at = nowIso();
      const p0Memory = await optionalImport('../../packages/interview/p0-memory.mjs');
      const { evaluation } = await rescoreAnswer({
        ai,
        job,
        resume: interview.resumeSnapshot,
        style: interview.style,
        question: target,
        answer: target.answer || '',
        history,
        memory:
          interview.memory ||
          (p0Memory && typeof p0Memory.emptyMemory === 'function' ? p0Memory.emptyMemory() : undefined),
        at,
      });
      target.evaluation = evaluation;
      interview.questions = questions;
      if (interview.status === 'completed' || interview.report) {
        const reportAt = nowIso();
        interview.report = await buildReportP0({
          ai,
          job,
          resume: interview.resumeSnapshot,
          style: interview.style,
          questions,
          reverses: collectReverseItems(interview),
          mode: interview.mode || 'real',
          at: reportAt,
        });
      }
      interview.updatedAt = nowIso();
      list[idx] = interview;
      saveInterviews(list);
      sendJson(res, 200, { interview, evaluation });
    });
  });

  // 再练一次：沿用原会话配置与快照，首题优先取报告 nextPractice[0] 或最低分题原文
  router.add('POST', '/api/interviews/:id/retry', async (req, res, params = {}) => {
    const id = (params && params.id) || (req && req.params && req.params.id);
    return withLock(async () => {
      const list = loadInterviews();
      const idx = findInterviewIndex(list, id);
      const original = list[idx];
      const job = findJob(original.jobId);
      const style = resolveStyle(original.style);
      const round = resolveRound(original.round);
      const durationMin = resolveDuration(original.durationMin);
      const at = nowIso();

      // 快照规则：优先该岗位当前投递快照；否则沿用原会话的 resumeSnapshot 内容
      const appSnapshot = findApplicationSnapshot(original.jobId);
      let snapshot;
      if (appSnapshot) {
        snapshot = normalizeStoredSnapshot(appSnapshot, at);
      } else if (isPlainObject(original.resumeSnapshot) && isPlainObject(original.resumeSnapshot.content)) {
        snapshot = normalizeStoredSnapshot(original.resumeSnapshot, at);
      } else {
        snapshot = resolveSnapshot({ jobId: original.jobId, resumeId: original.resumeId, at });
      }

      const knowledge = pickQuestionsFor({ job, count: 8, round });
      const plan = await planInterview({
        ai,
        job,
        resume: snapshot,
        style,
        round,
        durationMin,
        knowledge,
      });
      const targetCount = plan.questions.length || questionCountForDuration(durationMin);

      // 找出最需要复练的题：report.nextPractice[0] 或最低分已答题原文
      const origQuestions = Array.isArray(original.questions) ? original.questions : [];
      let weakText = '';
      let weakKind = '';
      const nextPractice = original.report && Array.isArray(original.report.nextPractice)
        ? original.report.nextPractice.map((x) => cleanStr(x, 200)).filter(Boolean)
        : [];
      if (nextPractice.length) {
        weakText = nextPractice[0];
        const matched = origQuestions.find(
          (q) => q && (q.text === weakText || q.text.includes(weakText) || weakText.includes(q.text))
        );
        weakKind = matched && matched.kind ? matched.kind : inferKind(weakText, 0);
      } else {
        const answered = origQuestions
          .filter((q) => q && q.answeredAt)
          .sort((a, b) => scoreOf(a) - scoreOf(b));
        if (answered.length && cleanStr(answered[0].text)) {
          weakText = cleanStr(answered[0].text, 200);
          weakKind = answered[0].kind || inferKind(weakText, 0);
        }
      }
      if (weakText) {
        // 若 nextPractice[0] 是“再练”提示而非原题，且能匹配到最低分题原文则优先原题
        const lowQ = origQuestions.filter((q) => q && q.answeredAt).sort((a, b) => scoreOf(a) - scoreOf(b))[0];
        if (!origQuestions.some((q) => q && q.text === weakText) && lowQ && cleanStr(lowQ.text)) {
          // 保留 nextPractice 文本作为首题（契约要求优先 nextPractice[0]），类型继承最低分题
          if (!weakKind || weakKind === 'behavior') weakKind = lowQ.kind || weakKind;
        }
      }

      const planned = [];
      const seen = new Set();
      const addPlanned = (text, kind) => {
        const t = cleanStr(text, 200);
        if (!t) return;
        const key = t.replace(/\s+/g, '').toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        planned.push({ text: t, kind: kind || inferKind(t, planned.length) });
      };
      if (weakText) addPlanned(weakText, weakKind);
      for (const q of plan.questions) {
        if (planned.length >= targetCount) break;
        addPlanned(q.text, q.kind);
      }
      let pad = 1;
      while (planned.length < targetCount && pad <= 10) {
        addPlanned(`请结合一个真实案例，谈谈你在${job?.title || '目标岗位'}相关工作中的做法与思考（第 ${pad} 题）。`, 'behavior');
        pad += 1;
      }
      // 极端情况下首题缺失则回退到正常题单
      const finalPlanned = planned.length ? planned : normalizePlanned(plan.questions);

      const source = await currentSource();
      const interview = buildSession({
        id: createId('itv'),
        job,
        snapshot,
        style,
        round,
        durationMin,
        planned: finalPlanned,
        source,
        at,
      });
      interview.retryOf = original.id;
      list.push(interview);
      saveInterviews(list);
      sendJson(res, 200, { interview });
    });
  });

  // 删除会话
  router.add('DELETE', '/api/interviews/:id', async (req, res, params = {}) => {
    const id = (params && params.id) || (req && req.params && req.params.id);
    return withLock(async () => {
      const list = loadInterviews();
      const idx = findInterviewIndex(list, id);
      list.splice(idx, 1);
      saveInterviews(list);
      sendJson(res, 200, { ok: true });
    });
  });
}

export default { register };

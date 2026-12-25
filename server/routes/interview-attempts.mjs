// 模拟面试 P0 · W3 路由：原题复练 /retry（注册在 interviews 之前接管）、/hint、/example、/retry-summary
// 只写 interviews 分区，绝不写 applications/jobs；原会话只追加 attempts 索引，不覆盖原回答与原评分。
import { HttpError, readJson, sendJson } from '../http-utils.mjs';
import { createId, nowIso, ATTEMPT_MODE_LABELS } from '../../packages/shared/model.mjs';
import {
  buildRetryScopeKey,
  normalizeAttemptMode,
  resolveModeSnapshot
} from '../../packages/interview/p0-mode.mjs';
import {
  appendAttemptIndex,
  applyExample,
  applyHint,
  buildRetryQuestionPayload,
  buildRetrySession,
  competencyForQuestion,
  isRetrySession,
  listRetryAttempts,
  resolveRetryQuestion
} from '../../packages/interview/p0-attempt.mjs';

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneJson(value) {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function cleanStr(value, max = 400) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function toHttpError(err) {
  if (err instanceof HttpError) return err;
  if (err && (err.status || err.code)) {
    return new HttpError(Number(err.status) || 400, err.code || 'P0_ERROR', err.message || '请求失败');
  }
  return err;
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

function scoreOf(q) {
  const ev = q && q.evaluation;
  const value = ev && ev.score;
  const n = Number(value);
  return value === null || value === undefined || !Number.isFinite(n) ? 0 : n;
}

function pickUnansweredQuestion(interview, questionId) {
  const questions = Array.isArray(interview && interview.questions) ? interview.questions : [];
  // 复练会话一旦作答，协助等级即锁定，不能再获取提示/示范（即使存在未作答的追问）
  if (questions.some((q) => q && q.answeredAt)) {
    throw new HttpError(400, 'ATTEMPT_ALREADY_ANSWERED', '该题已作答，不能再获取提示或查看示范');
  }
  const wanted = cleanStr(questionId, 120);
  if (wanted) {
    const target = questions.find((q) => q && q.id === wanted);
    if (!target) throw new HttpError(404, 'QUESTION_NOT_FOUND', '未找到对应的题目');
    if (target.answeredAt) {
      throw new HttpError(400, 'ATTEMPT_ALREADY_ANSWERED', '该题已作答，不能再获取提示或查看示范');
    }
    return target;
  }
  const ci = Number(interview && interview.currentIndex);
  let target = null;
  if (Number.isInteger(ci) && ci >= 0 && ci < questions.length && questions[ci] && !questions[ci].answeredAt) {
    target = questions[ci];
  }
  if (!target) target = questions.find((q) => q && !q.answeredAt) || null;
  if (!target) {
    throw new HttpError(400, 'ATTEMPT_ALREADY_ANSWERED', '该复练题已作答，不能再获取提示或查看示范');
  }
  return target;
}

function hintBaseByQuestion(question, competency) {
  const kind = cleanStr(question && question.kind, 40);
  const text = cleanStr(question && question.text, 400);
  if (kind === 'opening' || competency === '自我表达') {
    return '提示：用 3 句话说明你是谁、与岗位最相关的两段经历、以及为什么匹配，控制在 1 分钟。';
  }
  if (kind === 'resume' || kind === 'behavior' || competency === '经历复盘' || competency === '行为面试') {
    return '提示：按“背景—任务—你的行动—量化结果”四步组织，至少补充一个具体数字并说明你的个人贡献。';
  }
  if (kind === 'job' || competency === '岗位理解') {
    return '提示：先拆解岗位核心职责，再用一段真实经历说明匹配点与差距，不要只复述 JD。';
  }
  if (kind === 'technical' || competency === '专业技能' || /sql|算法|指标|实验|框架|原理|实现/i.test(text)) {
    return '提示：先给结论，再分点说明判断依据、取舍和验证方式，尽量补充关键指标或基线。';
  }
  return '提示：先直接回应问题，再用一个真实案例说明你的动作、结果与代价，避免只给结论。';
}

function buildHintContent(interview, target) {
  const hints = Array.isArray(interview.hints) ? interview.hints : [];
  const level = hints.length === 0 ? 'nudge' : 'structure';
  const competency = cleanStr(target && target.competency, 80) || competencyForQuestion(target);
  let text = hintBaseByQuestion(target, competency);
  const originalEvaluation = interview.retryQuestion && isPlainObject(interview.retryQuestion.evaluation)
    ? interview.retryQuestion.evaluation
    : null;
  const improvements = originalEvaluation && Array.isArray(originalEvaluation.improvements)
    ? originalEvaluation.improvements.map((x) => cleanStr(x, 120)).filter(Boolean)
    : [];
  if (level !== 'nudge' && improvements.length) {
    text = `提示：${cleanStr(improvements[0], 100)}`;
  } else if (level !== 'nudge') {
    text = `${text} 试着再补充一个可量化的结果和你的个人贡献。`;
  }
  const constraint = cleanStr(interview.constraint, 200);
  if (constraint) text = `${text} 同时记得回应约束「${constraint}」。`;
  return { text: cleanStr(text, 400), level };
}

function fallbackExampleByQuestion(target) {
  const kind = cleanStr(target && target.kind, 40);
  if (kind === 'opening') {
    return '示范：面试官您好，我是【姓名】，有【年限】年【方向】经验，曾负责【最相关经历】并取得【真实结果】；我关注贵司岗位的【方向】，希望能把【可迁移能力】用到这里。';
  }
  if (kind === 'technical') {
    return '示范：我的结论是【结论】。我主要从【依据一】和【依据二】判断；过程中对比了【方案 A】与【方案 B】，最终选择【方案】，因为【取舍理由】，并观察到【真实指标变化】。';
  }
  if (kind === 'job') {
    return '示范：我理解这个岗位的核心是【职责一】和【职责二】。我在【真实经历】中做过【动作】，结果是【真实数据】，这与岗位要求的【能力】直接相关；我还需要在【差距】上补强。';
  }
  return '示范：在【真实项目/经历】中，我负责的是【具体模块】；我先【动作】，再【方法/取舍】，最终把【指标】从【基线】提升到【结果】；代价是【限制/护栏】，因此我保留了【补救措施】。';
}

function buildExampleContent(interview, target) {
  const originalEvaluation = interview.retryQuestion && isPlainObject(interview.retryQuestion.evaluation)
    ? interview.retryQuestion.evaluation
    : null;
  const improved = originalEvaluation ? cleanStr(originalEvaluation.improvedAnswer, 1000) : '';
  if (improved) return improved;
  return fallbackExampleByQuestion(target);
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

  function loadResumes() {
    const list = store.getSection('resumes');
    return Array.isArray(list) ? list : [];
  }

  function findInterview(list, id) {
    const idx = list.findIndex((itv) => itv && itv.id === id);
    if (idx < 0) throw new HttpError(404, 'INTERVIEW_NOT_FOUND', '模拟面试会话不存在或已被删除');
    return { idx, interview: list[idx] };
  }

  async function currentSource() {
    try {
      const status = await ai.getStatus();
      return status && status.mode === 'live' ? 'model' : 'mock';
    } catch {
      return 'mock';
    }
  }

  // POST /api/interviews/:id/retry —— 原题复练（单题、使用原题对象）
  router.add('POST', '/api/interviews/:id/retry', async (req, res, params = {}) => {
    const parsed = req && req.body !== undefined ? req.body : await readJson(req);
    const body = isPlainObject(parsed) ? parsed : {};
    const id = (params && params.id) || (req && req.params && req.params.id);
    const questionId = cleanStr(body.questionId, 120) || null;
    const resumeId = cleanStr(body.resumeId, 120) || null;
    const constraint = cleanStr(body.constraint, 200);

    return withLock(async () => {
      try {
        let attemptMode;
        try {
          attemptMode = normalizeAttemptMode(body.attemptMode);
        } catch (err) {
          throw toHttpError(err);
        }
        const list = loadInterviews();
        const { idx, interview: original } = findInterview(list, id);
        const at = nowIso();
        const { question: originalQuestion } = resolveRetryQuestion(original, {
          questionId,
          report: original.report
        });
        const job = original.jobId ? loadJobs().find((j) => j && j.id === original.jobId) || null : null;
        const ability = competencyForQuestion(originalQuestion, job);
        let snapshot;
        let snapshotRef;
        if (resumeId) {
          const resolved = resolveModeSnapshot({
            mode: 'practice',
            jobId: original.jobId || null,
            resumeId,
            practice: {
              scope: 'single_ability',
              ability,
              baseInterviewId: original.id || null,
              baseQuestionId: originalQuestion.id || null
            },
            jobs: loadJobs(),
            resumes: loadResumes(),
            applications: loadApplications(),
            interviews: list,
            profile: store.getSection('profile'),
            at
          });
          snapshot = resolved.snapshot;
          snapshotRef = resolved.snapshotRef;
        } else if (isPlainObject(original.resumeSnapshot) && isPlainObject(original.resumeSnapshot.content)) {
          const snap = original.resumeSnapshot;
          snapshot = {
            resumeId: snap.resumeId || null,
            name: cleanStr(snap.name, 200) || '简历快照',
            content: cloneJson(snap.content),
            lockedAt: snap.lockedAt || at
          };
          snapshotRef = isPlainObject(original.snapshotRef)
            ? cloneJson(original.snapshotRef)
            : { source: 'interview', resumeId: snapshot.resumeId, name: snapshot.name, lockedAt: snapshot.lockedAt };
          if (!snapshotRef.name) snapshotRef.name = snapshot.name;
          if (!snapshotRef.lockedAt) snapshotRef.lockedAt = snapshot.lockedAt;
        } else {
          const resolved = resolveModeSnapshot({
            mode: 'practice',
            jobId: original.jobId || null,
            resumeId: null,
            practice: {
              scope: 'single_ability',
              ability,
              baseInterviewId: original.id || null,
              baseQuestionId: originalQuestion.id || null
            },
            jobs: loadJobs(),
            resumes: loadResumes(),
            applications: loadApplications(),
            interviews: list,
            profile: store.getSection('profile'),
            at
          });
          snapshot = resolved.snapshot;
          snapshotRef = resolved.snapshotRef;
        }

        const retryQuestion = buildRetryQuestionPayload(originalQuestion, {
          original,
          job,
          snapshot,
          constraint,
          at
        });
        const source = await currentSource();
        const retry = buildRetrySession({
          id: createId('itv'),
          originalSession: original,
          originalQuestion,
          retryQuestion,
          job,
          snapshot,
          snapshotRef,
          at,
          style: original.style,
          round: original.round,
          durationMin: original.durationMin,
          source,
          attemptMode,
          constraint
        });
        const attemptId = createId('att');
        const updatedOriginal = appendAttemptIndex(original, {
          id: attemptId,
          questionId: originalQuestion.id,
          sessionId: retry.id,
          attemptMode: retry.attemptMode,
          status: 'pending',
          score: null,
          retryScopeKey: retry.retryScopeKey,
          createdAt: at
        });
        const attempt = updatedOriginal.attempts[updatedOriginal.attempts.length - 1];
        list[idx] = updatedOriginal;
        list.push(retry);
        saveInterviews(list);
        sendJson(res, 200, { interview: retry, retryQuestion: retry.retryQuestion, attempt });
      } catch (err) {
        throw toHttpError(err);
      }
    });
  });

  // POST /api/interviews/:id/hint —— 仅复练会话、未作答前；显式记录提示并升级协助等级
  router.add('POST', '/api/interviews/:id/hint', async (req, res, params = {}) => {
    const parsed = req && req.body !== undefined ? req.body : await readJson(req);
    const body = isPlainObject(parsed) ? parsed : {};
    const id = (params && params.id) || (req && req.params && req.params.id);
    const questionId = cleanStr(body.questionId, 120) || null;

    return withLock(async () => {
      try {
        const list = loadInterviews();
        const { idx, interview } = findInterview(list, id);
        if (!isRetrySession(interview)) {
          throw new HttpError(400, 'NOT_RETRY_SESSION', '只有原题复练会话可以获取提示');
        }
        const target = pickUnansweredQuestion(interview, questionId);
        const at = nowIso();
        const hint = buildHintContent(interview, target);
        const next = applyHint(interview, { text: hint.text, level: hint.level, at, questionId: target.id });
        list[idx] = next;
        saveInterviews(list);
        sendJson(res, 200, {
          hint: { text: hint.text, level: hint.level, at },
          attemptMode: next.attemptMode,
          attemptModeLabel: ATTEMPT_MODE_LABELS[next.attemptMode] || next.attemptMode,
          interview: next
        });
      } catch (err) {
        throw toHttpError(err);
      }
    });
  });

  // POST /api/interviews/:id/example —— 显式查看示范并记录，协助等级升为 after_example
  router.add('POST', '/api/interviews/:id/example', async (req, res, params = {}) => {
    const parsed = req && req.body !== undefined ? req.body : await readJson(req);
    const body = isPlainObject(parsed) ? parsed : {};
    const id = (params && params.id) || (req && req.params && req.params.id);
    const questionId = cleanStr(body.questionId, 120) || null;

    return withLock(async () => {
      try {
        const list = loadInterviews();
        const { idx, interview } = findInterview(list, id);
        if (!isRetrySession(interview)) {
          throw new HttpError(400, 'NOT_RETRY_SESSION', '只有原题复练会话可以查看示范');
        }
        const target = pickUnansweredQuestion(interview, questionId);
        const at = nowIso();
        const text = buildExampleContent(interview, target);
        const next = applyExample(interview, { text, at, questionId: target.id });
        list[idx] = next;
        saveInterviews(list);
        sendJson(res, 200, {
          example: next.example,
          attemptMode: next.attemptMode,
          attemptModeLabel: ATTEMPT_MODE_LABELS[next.attemptMode] || next.attemptMode,
          interview: next
        });
      } catch (err) {
        throw toHttpError(err);
      }
    });
  });

  // GET /api/interviews/:id/retry-summary?questionId= —— 复练尝试与仅独立作答的进步对比
  router.add('GET', '/api/interviews/:id/retry-summary', async (req, res, params = {}) => {
    try {
      const id = (params && params.id) || (req && req.params && req.params.id);
      const query = req && req.query && typeof req.query === 'object' ? req.query : {};
      const list = loadInterviews();
      const current = list.find((itv) => itv && itv.id === id) || null;
      if (!current) throw new HttpError(404, 'INTERVIEW_NOT_FOUND', '模拟面试会话不存在或已被删除');

      const questionId = cleanStr(query.questionId, 120) || null;
      const isRetry = isRetrySession(current);
      const originalId = isRetry
        ? current.attemptOf && current.attemptOf.interviewId
          ? current.attemptOf.interviewId
          : current.retryOf || null
        : current.id;
      let originalSession = isRetry ? list.find((itv) => itv && itv.id === originalId) || null : current;
      let scopeKey = isRetry && current.retryScopeKey ? current.retryScopeKey : '';
      let desiredQuestionId = questionId;
      if (!desiredQuestionId && isRetry) {
        desiredQuestionId =
          cleanStr(current.retryQuestion && current.retryQuestion.questionId, 120) ||
          cleanStr(current.attemptOf && current.attemptOf.questionId, 120) ||
          null;
      }

      if (!originalSession && isRetry) {
        // 原会话已被删除：仍返回本次复练会话可读的信息（只读不写）
        originalSession = {
          id: originalId,
          jobId: current.jobId || null,
          resumeSnapshot: current.resumeSnapshot || null,
          resumeId: current.resumeId || null,
          attempts: [],
          questions: []
        };
      }

      let originalQuestion = null;
      if (originalSession && Array.isArray(originalSession.questions)) {
        if (desiredQuestionId) {
          originalQuestion = originalSession.questions.find((q) => q && q.id === desiredQuestionId) || null;
        } else {
          const attemptsIndex = Array.isArray(originalSession.attempts) ? originalSession.attempts : [];
          const lastAttempt = attemptsIndex.length ? attemptsIndex[attemptsIndex.length - 1] : null;
          if (lastAttempt && lastAttempt.questionId) {
            desiredQuestionId = cleanStr(lastAttempt.questionId, 120) || null;
            originalQuestion = originalSession.questions.find((q) => q && q.id === desiredQuestionId) || null;
          }
          if (!originalQuestion) {
            const answered = originalSession.questions
              .filter((q) => q && q.answeredAt)
              .map((q, idx) => ({ q, idx, score: scoreOf(q) }))
              .sort((a, b) => a.score - b.score || a.idx - b.idx);
            if (answered.length) {
              originalQuestion = answered[0].q;
              desiredQuestionId = cleanStr(originalQuestion.id, 120) || null;
            }
          }
        }
      }
      if (!originalQuestion && isRetry && current.retryQuestion && isPlainObject(current.retryQuestion)) {
        const rq = current.retryQuestion;
        const rqid = cleanStr(rq.questionId || rq.id, 120);
        if (!desiredQuestionId || rqid === desiredQuestionId) {
          originalQuestion = {
            id: rqid,
            text: rq.text || '',
            kind: rq.kind || 'behavior',
            competency: rq.competency || '',
            answer: rq.answer || '',
            answeredAt: rq.answeredAt || null,
            evaluation: rq.evaluation ? cloneJson(rq.evaluation) : null
          };
          if (!desiredQuestionId) desiredQuestionId = rqid;
        }
      }
      if (!originalQuestion && desiredQuestionId) {
        originalQuestion = { id: desiredQuestionId, evaluation: null, answeredAt: null };
      }
      if (!scopeKey && originalSession && originalQuestion && originalSession.resumeSnapshot) {
        scopeKey = buildRetryScopeKey({
          jobId: originalSession.jobId || null,
          resumeSnapshot: originalSession.resumeSnapshot,
          question: originalQuestion
        });
      }

      const attemptSessions = list.filter((itv) => {
        if (!itv || !isRetrySession(itv)) return false;
        const oid = itv.attemptOf && itv.attemptOf.interviewId ? itv.attemptOf.interviewId : itv.retryOf;
        if (originalSession && originalSession.id && oid === originalSession.id) return true;
        return false;
      });
      if (isRetry && !attemptSessions.some((itv) => itv.id === current.id)) attemptSessions.push(current);

      const result = listRetryAttempts({
        originalSession,
        originalQuestion,
        attemptSessions,
        scopeKey: scopeKey || null
      });
      sendJson(res, 200, {
        attempts: result.attempts,
        progress: result.progress,
        questionId: desiredQuestionId || null
      });
    } catch (err) {
      throw toHttpError(err);
    }
  });
}

export default { register };

// 模拟面试 P0 · W4 反问路由：POST /api/interviews/:id/reverse（覆盖基线）+ GET /api/interviews/reverse-summary
// 必须注册在 interviews 之前（先匹配先赢）。
import { HttpError, readJson, sendJson } from '../http-utils.mjs';
import { nowIso } from '../../packages/shared/model.mjs';
import {
  answerReverseP0,
  appendReverse,
  summarizeReversesByJob,
  normalizeReverses,
} from '../../packages/interview/p0-reverse.mjs';

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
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

function cleanQuestion(value, max = 500) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max + 1);
}

function answeredHistory(questions) {
  const list = Array.isArray(questions) ? questions : [];
  const out = [];
  list.forEach((q, idx) => {
    if (!q || typeof q !== 'object' || !q.answeredAt) return;
    out.push({
      questionId: q.id || '',
      questionIndex: Number.isInteger(q.index) ? q.index : idx,
      question: q.text || '',
      text: q.text || '',
      kind: q.kind || '',
      answer: typeof q.answer === 'string' ? q.answer : '',
      isFollowUp: Boolean(q.isFollowUp),
      rootId: q.rootId || null,
    });
  });
  return out;
}

function queryJobId(req) {
  const query = req && req.query && typeof req.query === 'object' ? req.query : null;
  if (query && typeof query.jobId === 'string') return query.jobId.trim();
  try {
    const url = new URL((req && req.url) || '/', 'http://127.0.0.1');
    return String(url.searchParams.get('jobId') || '').trim();
  } catch {
    return '';
  }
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

  function findJob(jobId) {
    if (!jobId) return null;
    return loadJobs().find((j) => j && j.id === jobId) || null;
  }

  function findInterviewIndex(list, id) {
    const idx = list.findIndex((itv) => itv && itv.id === id);
    if (idx < 0) throw new HttpError(404, 'INTERVIEW_NOT_FOUND', '模拟面试会话不存在或已被删除');
    return idx;
  }

  // 反问留存：POST /api/interviews/:id/reverse
  router.add('POST', '/api/interviews/:id/reverse', async (req, res, params = {}) => {
    const parsed = req && req.body !== undefined ? req.body : await readJson(req);
    const body = isPlainObject(parsed) ? parsed : {};
    const id = (params && params.id) || (req && req.params && req.params.id);
    const question = cleanQuestion(body.question, 500);
    if (!question) throw new HttpError(400, 'QUESTION_REQUIRED', '请输入你想反问的问题');
    if (question.length > 500) throw new HttpError(400, 'QUESTION_TOO_LONG', '反问内容过长（最多 500 字）');
    const phase = body.phase === 'ending' || body.phase === 'during' ? body.phase : undefined;

    return withLock(async () => {
      const list = loadInterviews();
      const idx = findInterviewIndex(list, id);
      const interview = cloneJson(list[idx]);
      const job = findJob(interview.jobId);
      const questions = Array.isArray(interview.questions) ? interview.questions : [];
      const history = answeredHistory(questions);
      const at = nowIso();
      let result;
      try {
        result = await answerReverseP0({
          ai,
          job,
          question,
          history,
          interview,
          phase,
          at,
        });
      } catch (err) {
        throw new HttpError(err && err.status ? err.status : 400, (err && err.code) || 'REVERSE_FAILED', (err && err.message) || '生成反问回答失败');
      }
      const updated = appendReverse(interview, result.reverse);
      list[idx] = updated;
      saveInterviews(list);
      sendJson(res, 200, {
        answer: result.answer,
        reverse: updated.reverse,
        reverses: normalizeReverses(updated),
        intent: result.intent,
        intentLabel: result.intentLabel,
        boundary: result.boundary,
        boundaries: result.boundaries,
        citations: result.citations,
        interview: updated,
      });
    });
  });

  // 按岗位聚合查看反问：GET /api/interviews/reverse-summary?jobId=
  router.add('GET', '/api/interviews/reverse-summary', async (req, res) => {
    const interviews = loadInterviews();
    const jobs = loadJobs();
    const summary = summarizeReversesByJob({ interviews, jobs });
    const jobId = queryJobId(req);
    let groups = summary.groups;
    if (jobId) groups = groups.filter((g) => g && g.jobId === jobId);
    const total = groups.reduce((sum, g) => sum + (Array.isArray(g.items) ? g.items.length : 0), 0);
    sendJson(res, 200, { groups, total });
  });
}

export default { register };

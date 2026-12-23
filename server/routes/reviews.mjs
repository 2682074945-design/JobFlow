// 真实面试复盘路由：逐字稿提取问答 + 逐题分析、复盘记录 CRUD
import { HttpError, readJson, sendJson } from '../http-utils.mjs';
import { createId, nowIso } from '../../packages/shared/model.mjs';
import { extractTranscript, analyzeReview } from '../../packages/interview/engine.mjs';

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function cleanStr(value, max = 400) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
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

function todayString() {
  return new Date().toISOString().slice(0, 10);
}

export function register(router, ctx = {}) {
  const { store, ai } = ctx;
  const withLock = createLock();

  function loadReviews() {
    const list = store.getSection('reviews');
    return Array.isArray(list) ? list : [];
  }

  function saveReviews(list) {
    store.setSection('reviews', list);
  }

  function findReviewIndex(list, id) {
    const idx = list.findIndex((rev) => rev && rev.id === id);
    if (idx < 0) throw new HttpError(404, 'REVIEW_NOT_FOUND', '复盘记录不存在或已被删除');
    return idx;
  }

  // 分析逐字稿并保存复盘记录
  router.add('POST', '/api/reviews', async (req, res) => {
    const parsed = req && req.body !== undefined ? req.body : await readJson(req);
    const body = isPlainObject(parsed) ? parsed : {};
    const transcript = typeof body.transcript === 'string' ? body.transcript.trim() : '';
    if (!transcript) throw new HttpError(400, 'TRANSCRIPT_REQUIRED', '请粘贴面试逐字稿（transcript 不能为空）');
    if (transcript.length > 40000) throw new HttpError(400, 'TRANSCRIPT_TOO_LONG', '逐字稿过长（最多 40000 字）');
    const company = cleanStr(body.company, 120);
    const role = cleanStr(body.role, 120);
    const atInput = cleanStr(body.at, 80);
    const at = atInput || todayString();
    let title = cleanStr(body.title, 160);
    if (!title) title = `真实面试复盘 · ${atInput || at}`;

    return withLock(async () => {
      const { items } = await extractTranscript({ ai, transcript });
      const job = company || role ? { title: role, company, parsed: {} } : null;
      const { analysis } = await analyzeReview({ ai, items, job });
      const createdAt = nowIso();
      const review = {
        id: createId('rev'),
        title,
        company,
        role,
        at,
        transcript,
        extracted: items,
        analysis,
        createdAt,
      };
      const list = loadReviews();
      list.push(review);
      saveReviews(list);
      sendJson(res, 200, { review });
    });
  });

  // 复盘列表
  router.add('GET', '/api/reviews', async (req, res) => {
    sendJson(res, 200, { reviews: loadReviews() });
  });

  // 复盘详情
  router.add('GET', '/api/reviews/:id', async (req, res, params = {}) => {
    const id = (params && params.id) || (req && req.params && req.params.id);
    const list = loadReviews();
    const review = list.find((rev) => rev && rev.id === id);
    if (!review) throw new HttpError(404, 'REVIEW_NOT_FOUND', '复盘记录不存在或已被删除');
    sendJson(res, 200, { review });
  });

  // 删除复盘
  router.add('DELETE', '/api/reviews/:id', async (req, res, params = {}) => {
    const id = (params && params.id) || (req && req.params && req.params.id);
    return withLock(async () => {
      const list = loadReviews();
      const idx = findReviewIndex(list, id);
      list.splice(idx, 1);
      saveReviews(list);
      sendJson(res, 200, { ok: true });
    });
  });
}

export default { register };

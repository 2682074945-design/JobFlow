// JobFlow 模拟面试 P0 · 两段式评分（有效性闸门 + 严格五维校验）
// 设计借鉴：
// - Light-Interview (xgwangdl/AI-Interview, Apache-2.0, LICENSE 文件已核查)：
//   参考 EvaluationResultValidator 的“逐字段必填/范围校验、缺字段直接拒收而不是补 0 分、
//   显式全 0 仍接受、失败不落假分”思路，以及 EvaluationResultValidatorTest 的用例设计；
//   参考其 sampleAnswer 数字必须来自候选人回答的校验思路（用于 improvedAnswer 数字清洗）。
//   本文件为按思路用 JavaScript 重写的独立实现，未复制其 Java 源码或提示词原文。
// - Interview Master (chen3tu/interview-master-skill, MIT)：
//   参考 evidence/quote 定位、coverage 与 quality 分离（岗位要求覆盖单列、不进总分）、
//   未评估/证据不足与回答错误分开的记录方式。未复制其文本或提示词原文。

import {
  INTERVIEW_P0_LIMITS,
  nowIso,
} from '../shared/model.mjs';
import { stripPhotoForAI } from '../resume/rules.mjs';

export const P0_SCORING_PROMPT_VERSION = 'p0-score-1';
export const P0_FIXTURE_QUESTION =
  '请结合你做过的一个 AI 产品项目，讲清楚你发现了什么用户问题、怎么判断要不要用 AI、最后用什么指标验证效果，以及你的方案有什么代价或护栏。';

export const P0_DIMENSION_KEYS = ['content', 'structure', 'evidence', 'depth', 'clarity'];
const DIMENSION_LABELS = {
  content: '内容相关性',
  structure: '逻辑结构',
  evidence: '数据与证据',
  depth: '思考深度',
  clarity: '表达清晰度',
};

const MAX_QUOTE = INTERVIEW_P0_LIMITS.maxQuoteLength || 60;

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

// ---------------------------------------------------------------------------
// 第一段：规则前置有效性闸门（纯函数，可单测）
// ---------------------------------------------------------------------------
const GREETING_TOKENS = new Set([
  '你好', '您好', '嗨', 'hi', 'hello', '哈喽', '在吗', '嗯', '恩', '哦', '噢', '啊', '额', '呃',
  '好', '好的', '行', '可以', '谢谢', '多谢', '辛苦了', '早上好', '下午好', '晚上好',
  'ok', 'okay', '收到', '明白', '知道了', '哈', '呵呵', '在', '来了',
]);

const REFUSAL_PHRASES = [
  '不知道', '不清楚', '不太清楚', '没做过', '没有做过', '没经验', '没有经验', '不会', '不太会',
  '不了解', '不太了解', '没了解', '没准备', '没有准备', '没想过', '没想好', '没什么',
  '随便', '都行', '没考虑过', '说不好', '没有相关经验', '没接触过', '答不上来',
];

function normalizeForValidity(text) {
  return String(text == null ? '' : text)
    .replace(/\r\n?/g, '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/[.,!?;:'"“”‘’、。，！？；：…—\-_~·`@#$%^&*()（）【】\[\]{}<>《》|\\/]/g, '')
    .toLowerCase();
}

export function validityLabel(reason) {
  const map = {
    empty: '无实质内容',
    greeting: '寒暄/语气词',
    refusal: '拒答/不知道',
    off_topic: '离题',
    skipped: '已跳过',
    valid: '有效作答',
    not_assessed: '未评估',
    scoring_failed: '评分失败（待评价）',
  };
  return map[reason] || '未有效作答';
}

/**
 * 规则前置有效性判定：只拦截明显不可评估的输入，不调用模型。
 * 返回 { invalid, reason: 'empty' | 'greeting' | 'refusal' | null }。
 */
export function isInvalidAnswer(answer, { question } = {}) {
  void question;
  const raw = String(answer == null ? '' : answer);
  const norm = normalizeForValidity(raw);
  if (!norm) return { invalid: true, reason: 'empty' };

  // 纯寒暄/语气词/应答
  if (GREETING_TOKENS.has(norm)) return { invalid: true, reason: 'greeting' };
  if (/^(.)\1+$/u.test(norm)) {
    return { invalid: true, reason: GREETING_TOKENS.has(norm[0]) ? 'greeting' : 'empty' };
  }

  // 纯拒答（剥掉拒答短语与语气词后无实质内容才算拒答）
  let residual = norm;
  let hasRefusal = false;
  for (const p of REFUSAL_PHRASES) {
    if (residual.includes(p)) {
      hasRefusal = true;
      residual = residual.split(p).join('');
    }
  }
  if (hasRefusal) {
    const rest = residual.replace(/[我你呢啊吧了呀哦嗯的这那个就是都也还]/g, '');
    if (rest.length <= 2) return { invalid: true, reason: 'refusal' };
  }

  // 极短且无实质内容（“1”“？”以及 ≤4 字碎片）
  if (norm.length <= 4) return { invalid: true, reason: 'empty' };

  // 寒暄开头但后面有实质内容（如“你好，我想应聘产品经理”）应放行给模型
  return { invalid: false, reason: null };
}

// ---------------------------------------------------------------------------
// 证据引用定位
// ---------------------------------------------------------------------------
/** quote 必须是 answer 的原文子串且 ≤60 字；返回 0-based UTF-16 定位。 */
export function evidenceFor(answer, quote) {
  const ans = typeof answer === 'string' ? answer : '';
  if (!ans) return null;
  const rawQuote = typeof quote === 'string' ? quote : '';
  if (!rawQuote.trim()) return null;
  const candidates = [rawQuote.trim()];
  if (rawQuote !== rawQuote.trim()) candidates.push(rawQuote);
  for (let q of candidates) {
    if (!q) continue;
    if (q.length > MAX_QUOTE) q = q.slice(0, MAX_QUOTE);
    if (!q) continue;
    const start = ans.indexOf(q);
    if (start >= 0) return { quote: q, start, end: start + q.length };
  }
  return null;
}

// ---------------------------------------------------------------------------
// improvedAnswer 数字溯源（借鉴 Light-Interview 的数字约束思路，Apache-2.0）
// ---------------------------------------------------------------------------
function scanNumberTokens(text) {
  const s = String(text == null ? '' : text);
  const re = /\d+(?:\.\d+)?\s*[%％]?/g;
  const out = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    const raw = m[0].replace(/\s+/g, '');
    const start = m.index;
    const end = start + m[0].length;
    const prev = start > 0 ? s[start - 1] : '';
    const next = end < s.length ? s[end] : '';
    // 忽略列表序号（1. / 1、/ 1）/ （1）），避免把格式编号当成指标
    const prevIsDelim = start === 0 || /[\n。；;：:，,、\s（(]/.test(prev);
    const nextIsDelim = /[.、)）]/.test(next);
    if (prevIsDelim && nextIsDelim && !raw.includes('.') && !raw.includes('%')) continue;
    out.push({ token: raw.replace('％', '%'), start, end });
  }
  return out;
}

export function validateImprovedAnswerNumbers(improved, answer) {
  const ansTokens = new Set(scanNumberTokens(answer).map((x) => x.token));
  const unsupported = [];
  const seen = new Set();
  for (const { token } of scanNumberTokens(improved)) {
    if (!ansTokens.has(token) && !seen.has(token)) {
      seen.add(token);
      unsupported.push(token);
    }
  }
  return { ok: unsupported.length === 0, unsupported };
}

export function sanitizeImprovedAnswer(improved, answer) {
  const text = String(improved == null ? '' : improved);
  if (!text) return '';
  const ansTokens = new Set(scanNumberTokens(answer).map((x) => x.token));
  const matches = scanNumberTokens(text);
  let out = text;
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const m = matches[i];
    if (!ansTokens.has(m.token)) {
      out = `${out.slice(0, m.start)}【请补充：真实数据】${out.slice(m.end)}`;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 岗位要求覆盖（单列展示，不进五维、不进总分）
// ---------------------------------------------------------------------------
function normalizeCoverageStatus(raw, isBool) {
  if (isBool) return raw ? 'covered' : 'missing';
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!s) return 'not_assessed';
  if (/not.?assess|未考察|未评估|未测试/.test(s)) return 'not_assessed';
  if (/partial|部分/.test(s)) return 'partial';
  if (/miss|not.?cover|uncovered|未覆盖|缺失|缺少|未体现|无证据|缺/.test(s) || s === 'no' || s === 'false') return 'missing';
  if (/cover|met|已覆盖|覆盖|满足|具备|有证据/.test(s) || s === 'yes' || s === 'true') return 'covered';
  return 'not_assessed';
}

export function validateCoverage(rawCoverage, { answer = '' } = {}) {
  const list = Array.isArray(rawCoverage) ? rawCoverage : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    let requirement = '';
    let rawStatus = '';
    let isBool = false;
    let rawQuote = '';
    let note = '';
    let rawEvidence = [];
    if (typeof item === 'string') {
      requirement = item;
    } else if (item && typeof item === 'object') {
      requirement = item.requirement ?? item.name ?? item.text ?? '';
      rawStatus = item.status ?? item.result ?? '';
      isBool = typeof rawStatus === 'boolean';
      rawQuote = typeof item.quote === 'string' ? item.quote : '';
      note = str(item.note);
      rawEvidence = arr(item.evidence);
    }
    requirement = str(requirement).slice(0, 120);
    if (!requirement) continue;
    const key = requirement.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const status = normalizeCoverageStatus(rawStatus, isBool);
    const evidence = [];
    const seenEv = new Set();
    const pushEv = (rawQ) => {
      const q = typeof rawQ === 'string' ? rawQ : rawQ && typeof rawQ === 'object' ? rawQ.quote ?? rawQ.text ?? '' : '';
      const ev = evidenceFor(answer, q);
      if (!ev) return;
      const k = `${ev.start}:${ev.end}:${ev.quote}`;
      if (seenEv.has(k)) return;
      seenEv.add(k);
      evidence.push(ev);
    };
    if (rawQuote) pushEv(rawQuote);
    for (const e of rawEvidence) pushEv(e);

    const entry = { requirement, status };
    if (evidence.length) {
      entry.quote = evidence[0].quote;
      entry.evidence = evidence;
    }
    if (note) entry.note = truncate(note, 200);
    out.push(entry);
  }
  return out.slice(0, 20);
}

// ---------------------------------------------------------------------------
// 评价对象构造
// ---------------------------------------------------------------------------
function buildMeta(meta = {}, at) {
  const src = meta && typeof meta === 'object' ? meta : {};
  let evaluatedAt;
  if (Object.prototype.hasOwnProperty.call(src, 'evaluatedAt') && src.evaluatedAt !== undefined) {
    evaluatedAt = String(src.evaluatedAt);
  } else {
    evaluatedAt = at || nowIso();
  }
  const out = {
    source: ['model', 'mock', 'demo', 'legacy'].includes(src.source) ? src.source : 'model',
    model: src.model ?? null,
    promptVersion: src.promptVersion || P0_SCORING_PROMPT_VERSION,
    evaluatedAt,
    attempts: Number.isFinite(Number(src.attempts)) && Number(src.attempts) > 0 ? Math.round(Number(src.attempts)) : 1,
  };
  if (src.errorCode) out.errorCode = String(src.errorCode);
  if (Array.isArray(src.errors) && src.errors.length) out.errors = src.errors.map(String).slice(0, 20);
  if (src.rawResponse !== undefined && src.rawResponse !== null) {
    out.rawResponse = typeof src.rawResponse === 'string' ? src.rawResponse.slice(0, 4000) : safeJson(src.rawResponse).slice(0, 4000);
  }
  return out;
}

function safeJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function invalidFeedback(reason) {
  switch (reason) {
    case 'greeting':
      return '未有效作答：仅包含寒暄或语气词，没有可评估的回答内容，本题不计分。面试中可先给出思路或可迁移经验。';
    case 'refusal':
      return '未有效作答：回答为拒答或“不知道”，没有提供可评估内容，本题不计分。面试中可先给出思路或可迁移经验。';
    case 'off_topic':
      return '未有效作答：回答与题目无关或缺少实质内容，本题不计分。面试中可先给出思路或可迁移经验。';
    case 'skipped':
      return '已跳过本题，不计分。';
    case 'empty':
    default:
      return '未有效作答：回答缺少实质内容，本题不计分。面试中可先给出思路或可迁移经验。';
  }
}

export function invalidEvaluation(reason, { answer, question, at, source, meta } = {}) {
  void answer;
  void question;
  const r = str(reason) || 'empty';
  const validitySource = source || (r === 'skipped' ? 'skip' : 'rule');
  const feedback = invalidFeedback(r);
  return {
    status: 'invalid_answer',
    score: null,
    dimensions: null,
    feedback,
    summary: feedback,
    strengths: [],
    improvements: ['可以先给出解题思路、可迁移经验，或坦诚说明不熟悉的部分。'],
    improvedAnswer: '',
    quotedPhrase: '',
    evidence: [],
    quote: null,
    coverage: [],
    validity: { source: validitySource, invalid: true, reason: r, label: validityLabel(r) },
    meta: buildMeta(meta, at),
    retryable: false,
  };
}

export function skippedEvaluation({ at, meta } = {}) {
  return {
    status: 'skipped',
    score: null,
    dimensions: null,
    feedback: '已跳过本题，不计分。',
    summary: '已跳过本题，不计分。',
    strengths: [],
    improvements: [],
    improvedAnswer: '',
    quotedPhrase: '',
    evidence: [],
    quote: null,
    coverage: [],
    validity: { source: 'skip', invalid: true, reason: 'skipped', label: validityLabel('skipped') },
    meta: buildMeta({ source: 'model', ...(meta || {}) }, at),
    retryable: false,
  };
}

export function notAssessedEvaluation({ at, meta } = {}) {
  return {
    status: 'not_assessed',
    score: null,
    dimensions: null,
    feedback: '本题已作答，尚未评估。',
    summary: '本题已作答，尚未评估。',
    strengths: [],
    improvements: [],
    improvedAnswer: '',
    quotedPhrase: '',
    evidence: [],
    quote: null,
    coverage: [],
    validity: { source: 'rule', invalid: false, reason: 'not_assessed', label: validityLabel('not_assessed') },
    meta: buildMeta(meta, at),
    retryable: false,
  };
}

export function scoringFailedEvaluation({ errors = [], error, rawResponse, meta, at } = {}) {
  const errList = arr(errors).map(String);
  const errorCode =
    typeof error === 'string' && error
      ? error
      : error && typeof error === 'object' && error.code
        ? String(error.code)
        : errList[0] || 'SCORING_FAILED';
  const metaSrc = { ...(meta && typeof meta === 'object' ? meta : {}), errorCode, errors: errList };
  if (rawResponse !== undefined && rawResponse !== null) metaSrc.rawResponse = rawResponse;
  const feedback = '本题已作答，未评分（待评价），可重试评分。';
  return {
    status: 'scoring_failed',
    score: null,
    dimensions: null,
    feedback,
    summary: feedback,
    strengths: [],
    improvements: [],
    improvedAnswer: '',
    quotedPhrase: '',
    evidence: [],
    quote: null,
    coverage: [],
    validity: { source: 'model', invalid: false, reason: 'scoring_failed', label: validityLabel('scoring_failed') },
    meta: buildMeta(metaSrc, at),
    retryable: true,
  };
}

function toStringList(value, fallback) {
  const list = arr(value)
    .map((x) => (typeof x === 'string' ? x.trim() : str(x?.text || x?.content || '')))
    .filter(Boolean)
    .slice(0, 5);
  return list.length ? list : fallback;
}

/**
 * 严格校验模型评分输出（参考 Light-Interview EvaluationResultValidator 思路，Apache-2.0）。
 * 缺失/越界/非数字/坏结构 → scoring_failed，绝不补 60、绝不用总分填维度；显式 0 合法。
 * 返回 { ok, status: 'scored'|'invalid_answer'|'scoring_failed', errors, evaluation }。
 */
export function validateEvaluation(raw, { answer = '', question = null, rawResponse, meta, at } = {}) {
  void question;
  const ans = typeof answer === 'string' ? answer : '';
  const rawObj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  if (!rawObj) {
    const errors = ['EVALUATION_FORMAT_ERROR'];
    const evaluation = scoringFailedEvaluation({
      errors,
      error: 'EVALUATION_FORMAT_ERROR',
      rawResponse: rawResponse !== undefined ? rawResponse : raw,
      meta,
      at,
    });
    return { ok: false, status: 'scoring_failed', errors, evaluation };
  }

  // 模型判定层：明确判为无效回答（离题/拒答等），不要求分数
  const v = rawObj.validity && typeof rawObj.validity === 'object' ? rawObj.validity : {};
  const invalidByModel =
    v.invalid === true ||
    v.status === 'invalid_answer' ||
    rawObj.validity === 'invalid_answer' ||
    rawObj.status === 'invalid_answer';
  if (invalidByModel) {
    const reason = typeof v.reason === 'string' && v.reason ? v.reason : 'off_topic';
    const evaluation = invalidEvaluation(reason, { answer: ans, question, at, source: 'model', meta });
    return { ok: true, status: 'invalid_answer', errors: [], evaluation };
  }

  const errors = [];
  // score 必填、有限数字、0-100；显式 0 合法
  const scoreRaw = rawObj.score;
  if (!(typeof scoreRaw === 'number' && Number.isFinite(scoreRaw))) {
    errors.push(
      scoreRaw === undefined || scoreRaw === null
        ? 'EVALUATION_FIELD_MISSING:score'
        : 'EVALUATION_FIELD_NOT_NUMBER:score'
    );
  } else if (scoreRaw < 0 || scoreRaw > 100) {
    errors.push('EVALUATION_OUT_OF_RANGE:score');
  }

  // 五维全部必填、有限数字、0-100
  const dimsRaw =
    rawObj.dimensions && typeof rawObj.dimensions === 'object' && !Array.isArray(rawObj.dimensions)
      ? rawObj.dimensions
      : null;
  const dimensions = {};
  for (const k of P0_DIMENSION_KEYS) {
    const dv = dimsRaw ? dimsRaw[k] : undefined;
    if (!(typeof dv === 'number' && Number.isFinite(dv))) {
      errors.push(
        dv === undefined || dv === null
          ? `EVALUATION_FIELD_MISSING:dimensions.${k}`
          : `EVALUATION_FIELD_NOT_NUMBER:dimensions.${k}`
      );
    } else if (dv < 0 || dv > 100) {
      errors.push(`EVALUATION_OUT_OF_RANGE:dimensions.${k}`);
    } else {
      dimensions[k] = Math.round(dv);
    }
  }

  if (errors.length) {
    const evaluation = scoringFailedEvaluation({
      errors,
      error: errors[0],
      rawResponse: rawResponse !== undefined ? rawResponse : rawObj,
      meta,
      at,
    });
    return { ok: false, status: 'scoring_failed', errors, evaluation };
  }

  const score = Math.round(scoreRaw);
  let feedback = str(rawObj.feedback || rawObj.comment || rawObj.summary);
  if (!feedback) feedback = `本题得分 ${score} 分，建议结合点评继续完善回答的结构与证据。`;
  const summary = str(rawObj.summary) || feedback;
  const strengths = toStringList(rawObj.strengths || rawObj.advantages, [
    score >= 75 ? '回答整体较为完整，能够正面回应问题' : '能够正面回应问题，表达态度积极',
  ]);
  const improvements = toStringList(rawObj.improvements || rawObj.suggestions || rawObj.gaps, [
    '建议用 STAR 结构补充具体行动和可量化结果，并突出个人贡献。',
  ]);
  let improvedAnswer = str(rawObj.improvedAnswer || rawObj.betterAnswer || rawObj.improved_answer);
  if (!improvedAnswer) {
    improvedAnswer =
      '建议按 STAR 结构重新组织回答：先交代背景与目标，再分点说明你个人的关键行动与取舍，最后用可量化的结果和复盘收获收尾。';
  }
  improvedAnswer = sanitizeImprovedAnswer(improvedAnswer, ans);

  // 证据引用：优先模型给的多条 evidence，其次 quotedPhrase；必须为原文子串且 ≤60 字
  const evidence = [];
  const seenEv = new Set();
  const pushEvidence = (candidate) => {
    const ev = evidenceFor(ans, candidate);
    if (!ev) return;
    const key = `${ev.start}:${ev.end}:${ev.quote}`;
    if (seenEv.has(key)) return;
    seenEv.add(key);
    evidence.push(ev);
  };
  for (const e of arr(rawObj.evidence)) {
    if (typeof e === 'string') pushEvidence(e);
    else if (e && typeof e === 'object') pushEvidence(e.quote ?? e.text ?? '');
  }
  for (const key of ['quotedPhrase', 'quote', 'quoted']) {
    const q = rawObj[key];
    if (typeof q === 'string') pushEvidence(q);
    else if (q && typeof q === 'object' && typeof q.text === 'string') pushEvidence(q.text);
  }
  if (!evidence.length && ans.trim()) {
    const trimmed = ans.trim();
    const fallbackQuote = trimmed.slice(0, Math.min(28, trimmed.length));
    pushEvidence(fallbackQuote);
  }
  const evidenceList = evidence.slice(0, 8);
  const quote = evidenceList.length
    ? { text: evidenceList[0].quote, start: evidenceList[0].start, end: evidenceList[0].end }
    : null;

  const coverage = validateCoverage(rawObj.coverage, { answer: ans });

  return {
    ok: true,
    status: 'scored',
    errors: [],
    evaluation: {
      status: 'scored',
      score,
      dimensions,
      feedback,
      summary,
      strengths,
      improvements,
      improvedAnswer,
      quotedPhrase: quote ? quote.text : '',
      evidence: evidenceList,
      quote,
      coverage,
      validity: { source: 'model', invalid: false, reason: 'valid', label: validityLabel('valid') },
      meta: buildMeta(meta, at),
      retryable: false,
    },
  };
}

// ---------------------------------------------------------------------------
// 提示词与模型调用（两段式协议）
// ---------------------------------------------------------------------------
function normalizeStyle(style) {
  const s = str(style).toLowerCase();
  if (s === 'gentle' || /温和|引导/.test(s)) return 'gentle';
  if (s === 'stress' || /压力/.test(s)) return 'stress';
  return 'standard';
}

function isValidKind(kind) {
  return ['opening', 'resume', 'job', 'behavior', 'technical', 'reverse'].includes(kind);
}

function inferKind(text, index = 0) {
  const t = String(text || '');
  if (/自我介绍|介绍一下你|简单介绍/.test(t)) return 'opening';
  if (/反问|想问我们|还有什么问题|想了解我们/.test(t)) return 'reverse';
  if (/简历|项目经历|这段经历|你写到|你在「/.test(t)) return 'resume';
  if (/sql|索引|缓存|redis|mysql|接口|并发|算法|原理|代码|实现|性能|测试用例|自动化|指标|拆解|ab实验|ab测试|prd|需求|竞品|活动|roi|框架|前端|后端|数据库|事务|网络|安全性|怎么排查|如何排查/i.test(t)) return 'technical';
  if (/为什么应聘|岗位理解|匹配|职业规划|团队氛围|薪资期望|为什么选择|对这个岗位/.test(t)) return 'job';
  if (/star|冲突|失败|优势|劣势|短板|优先级|负面反馈|跨部门|挫折|学习一项|职责之外/.test(t.toLowerCase())) return 'behavior';
  if (index === 0) return 'opening';
  return 'behavior';
}

function summarizeJob(job) {
  if (!job || typeof job !== 'object') return null;
  const parsed = job.parsed && typeof job.parsed === 'object' ? job.parsed : {};
  return {
    id: str(job.id),
    title: str(job.title),
    company: str(job.company),
    location: str(job.location),
    salary: str(job.salary),
    parsed: {
      skills: arr(parsed.skills).map(str).filter(Boolean).slice(0, 12),
      keywords: arr(parsed.keywords).map(str).filter(Boolean).slice(0, 15),
      responsibilities: arr(parsed.responsibilities).map(str).filter(Boolean).slice(0, 8),
      requirements: arr(parsed.requirements).map(str).filter(Boolean).slice(0, 8),
    },
    jdText: truncate(str(job.jdText), 1200),
  };
}

function summarizeResume(resume) {
  if (!resume || typeof resume !== 'object') return null;
  const clean = stripPhotoForAI(resume);
  const content = clean.content && typeof clean.content === 'object' ? clean.content : clean;
  const basic = content.basic && typeof content.basic === 'object' ? content.basic : {};
  const items = arr(content.items)
    .filter((it) => it && typeof it === 'object')
    .slice(0, 10)
    .map((it) => ({
      type: str(it.type),
      title: str(it.title),
      org: str(it.org),
      role: str(it.role),
      start: str(it.start),
      end: str(it.end),
      bullets: arr(it.bullets).map((b) => truncate(str(b), 160)).filter(Boolean).slice(0, 5),
    }));
  return {
    resumeId: str(resume.resumeId || resume.id),
    name: str(resume.name),
    content: {
      basic: {
        name: str(basic.name),
        title: str(basic.title),
        location: str(basic.location),
        summary: truncate(str(basic.summary), 400),
      },
      skills: arr(content.skills).map(str).filter(Boolean).slice(0, 20),
      items,
    },
  };
}

function summarizeHistory(history = [], limit = 8) {
  const list = arr(history).slice(-limit);
  return list
    .map((h) => {
      if (typeof h === 'string') {
        const t = truncate(h, 160);
        return t ? { question: t, answer: '', kind: 'behavior', score: null } : null;
      }
      if (!h || typeof h !== 'object') return null;
      const qText = str(typeof h.question === 'object' && h.question ? h.question.text : h.question ?? h.text ?? '');
      const out = {
        question: truncate(qText, 180),
        answer: truncate(str(h.answer), 280),
        kind: isValidKind(h.kind) ? h.kind : 'behavior',
        score: Number.isFinite(Number(h.score)) && h.score !== null ? Math.round(Number(h.score)) : null,
      };
      if (h.isFollowUp) out.isFollowUp = true;
      return out;
    })
    .filter(Boolean);
}

function jobLine(job) {
  if (!job) return '未指定具体岗位（综合练习）';
  return [
    job.company ? `公司：${job.company}` : '',
    job.title ? `岗位：${job.title}` : '',
    job.parsed?.skills?.length ? `技能要求：${job.parsed.skills.join('、')}` : '',
    job.parsed?.keywords?.length ? `关键词：${job.parsed.keywords.slice(0, 8).join('、')}` : '',
    job.jdText ? `JD 摘要：${truncate(job.jdText, 700)}` : '',
  ]
    .filter(Boolean)
    .join('；');
}

function resumeLine(resume) {
  if (!resume) return '未提供简历';
  const c = resume.content || {};
  const items = arr(c.items)
    .slice(0, 6)
    .map((it) => `${[it.org, it.title, it.role].filter(Boolean).join('/')}${it.bullets?.length ? `：${truncate(it.bullets[0], 60)}` : ''}`)
    .filter(Boolean);
  return [
    resume.name ? `简历版本：${resume.name}` : '',
    c.basic?.title ? `求职方向：${c.basic.title}` : '',
    c.skills?.length ? `技能：${c.skills.slice(0, 12).join('、')}` : '',
    items.length ? `经历条目：${items.join('；')}` : '',
  ]
    .filter(Boolean)
    .join('；');
}

const STYLE_DESC = {
  gentle: '温和引导型（鼓励候选人，措辞友好）',
  standard: '标准专业型（直接、专业）',
  stress: '压力面试型（追问细节与数据，措辞直接但保持专业）',
};

function summarizeMemoryForPrompt(memory) {
  if (!memory || typeof memory !== 'object') return null;
  const out = {};
  if (Array.isArray(memory.items) && memory.items.length) out.items = memory.items.slice(0, 12);
  if (Array.isArray(memory.answeredPoints) && memory.answeredPoints.length) out.answeredPoints = memory.answeredPoints.slice(0, 12);
  if (Array.isArray(memory.weakSpots) && memory.weakSpots.length) out.weakSpots = memory.weakSpots.slice(0, 8);
  if (Array.isArray(memory.usedExperiences) && memory.usedExperiences.length) out.usedExperiences = memory.usedExperiences.slice(0, 8);
  return Object.keys(out).length ? out : null;
}

function buildEvaluatePromptsP0(payload) {
  const { job, resume, style, question, answer, history, memory } = payload;
  const system =
    '你是一位严格但公正的中文面试教练。先判断候选人是否有效作答，再对有效回答给出结构化评分、具体点评、证据引用、岗位要求覆盖、改进参考回答和至多 1 条追问。只输出一个 JSON 对象，不要 markdown 或解释。';
  const memoryLine = memory ? `结构化记忆（可能被后来回答更正，引用前请回到原文核对）：${JSON.stringify(memory)}` : '';
  const user = [
    `岗位：${jobLine(job)}`,
    `简历：${resumeLine(resume)}`,
    `面试官风格：${STYLE_DESC[style] || STYLE_DESC.standard}`,
    `当前问题（${question?.kind || 'behavior'}）：${question?.text || ''}`,
    `此前问答摘要：${JSON.stringify(arr(history).slice(-6))}`,
    ...(memoryLine ? [memoryLine] : []),
    `候选人回答：${answer}`,
    '评分与点评要求（两段式）：',
    '第一段·有效性：先判断回答是否有效。若只是寒暄/语气词、无实质内容、纯拒答（不知道/没做过）、离题或答非所问，validity.status 返回 "invalid_answer"，reason 填 greeting|refusal|off_topic|vague，此时不要给分数；有效则 validity.status 返回 "valid"。',
    '第二段·内容评分：仅对有效回答评分。score 必须是 0-100 整数；dimensions 必须包含 content（内容相关性）、structure（逻辑结构）、evidence（数据与证据）、depth（思考深度）、clarity（表达清晰度），五维均为 0-100 整数（显式 0 合法；不得缺字段、不得用 null 或字符串；不得用总分回填维度）。',
    '证据与点评：feedback 为具体中文点评（60-120 字），必须引用回答原话或指出缺失的关键证据；evidence 为回答原文子串数组（每条不超过 60 字，不要改写）；quotedPhrase 取 evidence 第一条；strengths 与 improvements 各 2-4 条；improvedAnswer 不得新增原回答没有的数字/百分比/年份，缺数据写【请补充：真实数据】。',
    '岗位要求覆盖：coverage 为数组（单列展示，不进入五维和总分），每项 {requirement, status:"covered|partial|missing|not_assessed", quote:"回答原文子串或空"}，只依据岗位要求与回答内容。',
    '追问：仅当 validity.status 为 valid 且回答存在具体缺口时给 1 条不超过 40 字的追问，一次只问一件事；回答充分或明确没做过返回 null。',
    '只输出 JSON：{"validity":{"status":"valid|invalid_answer","reason":"valid|greeting|refusal|off_topic|vague"},"evaluation":{"score":0,"dimensions":{"content":0,"structure":0,"evidence":0,"depth":0,"clarity":0},"feedback":"","strengths":[""],"improvements":[""],"improvedAnswer":"","evidence":[{"quote":""}],"quotedPhrase":"","coverage":[{"requirement":"","status":"covered|partial|missing|not_assessed","quote":""}]},"followUp":null}',
  ].join('\n');
  return { system, user };
}

function cleanFollowUpText(raw) {
  let t = str(raw && typeof raw === 'object' ? raw.text || raw.question || raw.followUp : raw);
  if (!t) return null;
  t = t.replace(/\s+/g, ' ').slice(0, 120).trim();
  return t || null;
}

function normKey(text) {
  return String(text || '').replace(/\s+/g, '').toLowerCase();
}

async function resolveMetaInfo(ai) {
  try {
    if (ai && typeof ai.getStatus === 'function') {
      const status = await ai.getStatus();
      if (status && status.mode === 'live') {
        return { source: 'model', model: status.textModel || status.model || null };
      }
      return { source: 'mock', model: null };
    }
  } catch {
    // ignore status errors
  }
  return { source: 'model', model: null };
}

/**
 * 两段式评分入口：
 * 跳过 → skippedEvaluation；规则闸门命中 → invalidEvaluation（不调用模型）；
 * 否则调用模型 → 严格校验 → scored / invalid_answer / scoring_failed；
 * 仅 scored 保留 followUp；AI 异常捕获为 scoring_failed，不回退 mock、不抛给路由。
 */
export async function evaluateAnswerP0({
  ai,
  job = null,
  resume = null,
  style = 'standard',
  question = null,
  answer = '',
  history = [],
  memory = null,
  skipped = false,
  at,
} = {}) {
  const metaInfo = await resolveMetaInfo(ai);
  const baseMeta = { source: metaInfo.source, model: metaInfo.model, promptVersion: P0_SCORING_PROMPT_VERSION, attempts: 1 };
  const metaWithAt = at ? { ...baseMeta, evaluatedAt: at } : baseMeta;

  if (skipped) {
    return { evaluation: skippedEvaluation({ at, meta: metaWithAt }), followUp: null };
  }

  const cleanAnswer = String(answer == null ? '' : answer).trim();
  const gate = isInvalidAnswer(cleanAnswer, { question });
  if (gate.invalid) {
    return {
      evaluation: invalidEvaluation(gate.reason, {
        answer: cleanAnswer,
        question,
        at,
        source: 'rule',
        meta: metaWithAt,
      }),
      followUp: null,
    };
  }

  const normalizedStyle = normalizeStyle(style);
  const qSrc = question && typeof question === 'object' ? question : { text: str(question) };
  const qText = str(qSrc.text || qSrc.question);
  const qKind = isValidKind(qSrc.kind) ? qSrc.kind : inferKind(qText, 0);
  const payload = {
    job: summarizeJob(job),
    resume: summarizeResume(resume),
    style: normalizedStyle,
    question: { text: qText, kind: qKind },
    answer: cleanAnswer,
    history: summarizeHistory(history),
  };
  const memorySummary = summarizeMemoryForPrompt(memory);
  if (memorySummary) payload.memory = memorySummary;
  const { system, user } = buildEvaluatePromptsP0(payload);

  let res;
  try {
    res = await ai.chat({ task: 'interview.evaluate', payload, system, user, json: true });
  } catch (err) {
    const code = (err && (err.code || err.name)) || 'AI_ERROR';
    const rawResponse = err && (err.rawResponse || err.raw || err.message) ? err.rawResponse || err.raw || err.message : String(err);
    return {
      evaluation: scoringFailedEvaluation({
        errors: [String(code)],
        error: String(code),
        rawResponse,
        meta: metaWithAt,
        at,
      }),
      followUp: null,
    };
  }

  let rawEv;
  if (res && typeof res === 'object' && !Array.isArray(res) && res.evaluation && typeof res.evaluation === 'object' && !Array.isArray(res.evaluation)) {
    rawEv = { ...res.evaluation };
    if (!rawEv.validity && res.validity) rawEv.validity = res.validity;
  } else if (res && typeof res === 'object' && !Array.isArray(res)) {
    rawEv = { ...res };
    if (!rawEv.validity && res.validity) rawEv.validity = res.validity;
  } else {
    rawEv = res;
  }

  let rawResponse;
  if (typeof res === 'string') rawResponse = res;
  else {
    try {
      rawResponse = JSON.stringify(res);
    } catch {
      rawResponse = String(res);
    }
  }

  const validated = validateEvaluation(rawEv, {
    answer: cleanAnswer,
    question: qSrc,
    rawResponse,
    meta: metaWithAt,
    at,
  });
  const evaluation = validated.evaluation;
  let followUp = null;
  if (evaluation.status === 'scored') {
    followUp = cleanFollowUpText(res && typeof res === 'object' ? res.followUp : null);
    if (followUp && normKey(followUp) === normKey(qText)) followUp = null;
  }
  return { evaluation, followUp };
}

/** 重评：用已存回答重新走两段式评分，忽略 skipped。 */
export async function rescoreAnswer(params = {}) {
  return evaluateAnswerP0({ ...params, skipped: false });
}

export default {
  P0_SCORING_PROMPT_VERSION,
  P0_FIXTURE_QUESTION,
  isInvalidAnswer,
  evidenceFor,
  validateImprovedAnswerNumbers,
  sanitizeImprovedAnswer,
  validateCoverage,
  validateEvaluation,
  invalidEvaluation,
  skippedEvaluation,
  notAssessedEvaluation,
  scoringFailedEvaluation,
  evaluateAnswerP0,
  rescoreAnswer,
  validityLabel,
};

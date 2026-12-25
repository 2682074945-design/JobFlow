// 模拟面试 P0 · W4 反问留存（意图分类 / 边界策略 / 原句引用 / 持久化与按岗位聚合）
// 规则借鉴：
// - 旧版 JobFlow 小程序 qwenInterview.reverse_answer：意图分流、结果/团队不编造、服务端按
//   “轮次.句序号 → 原句”回查引用、反问持久化进会话与报告（自有代码）。
// - chen3tu/interview-master-skill（MIT，copyright chen3tu）：证据卡与“未评估/证据不足”分离、
//   不预测录用决定（references/interview_evaluation_criteria.md），仅借鉴方法结构，未复制文本/代码。
// - noamseg/interview-coach-skill（MIT，copyright noamseg）：证据来源纪律“找不到来源就说需要什么信息”
//   （references/evidence-sourcing.md），仅借鉴方法结构。
// - qi7i/product-manager-interview（CC BY 4.0，署名 qi7i）：未考察维度不硬填、不预测公司录用决定
//   （skills/product-manager-interview/SKILL.md），仅作口径参考。

import { createId, nowIso, REVERSE_INTENTS, REVERSE_INTENT_LABELS } from '../shared/model.mjs';
import { answerReverse } from './engine.mjs';

const MAX_ANSWER_LENGTH = 600;
const MAX_QUOTE_LENGTH = 60;
const MAX_REVERSE_QUESTION_LENGTH = 500;

function str(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function arr(v) {
  return Array.isArray(v) ? v : [];
}

function isPlain(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

// ---------------------------------------------------------------------------
// 确定性意图分类（模型不参与）
// ---------------------------------------------------------------------------
const END_PATTERN = /^(没有|没了|没别的问题了?|没别的了?|没问题了|没什么(想问|问题|要问)?了?|不用了|就这些|问完了|结束(面试|反问)?|好的?[，,\s]?谢谢(你|您)?|谢谢(你|您)?|感谢|thanks|thankyou)$/i;
const END_LOOSE_PATTERN = /(没有别的问题|没有问题了|没什么想问|没有要问|就这些|问完了|结束面试)/;
const RESULT_PATTERN = /(能否|能不能|会不会|可不可以|可以)?(通过|录用|录取|拿到.{0,6}offer|offer)|面试结果|出结果|结果.{0,6}(通知|出来|什么时候)|多久.{0,6}(结果|通知)|过不过|未通过|被挂|挂掉|发\s*offer|给\s*offer|正式\s*offer/i;
const SALARY_PATTERN = /(薪资|工资|薪水|薪酬|待遇|福利|期权|年终|奖金|五险|公积金|年包|月薪|年薪|涨薪|调薪|补贴|加班费|package)/i;
const FEEDBACK_PATTERN = /(我刚才|刚刚|刚才|上一题|上题|这次|这场|我的回答|我答得|我讲得|哪段|哪句|哪里讲得|哪道题|评价一下我|点评一下我|反馈一下我|给我点?反馈|匹配度|我适合吗|我表现|表现如何|表现怎么样|回答得怎么样|回答如何|我答得怎么样)/;
const GROWTH_PATTERN = /(成长|晋升|发展(路径|空间|机会)?|培养|培训|学习|新人上手|上手路径|职业规划|升职|职级|考核|绩效|复盘成长|带教|mentor\s*机制)/i;
const TEAM_PATTERN = /(团队|同事|氛围|文化|汇报(对象|关系|给谁)?|领导|上级|老板|manager|组织架构|组织|部门|编制|headcount|多少人|规模|架构|mentor|导师|同事关系|leader|转正)/i;
const BUSINESS_PATTERN = /(业务|产品(方向|规划)?|项目|方向|规划|挑战|客户|市场|赛道|战略|商业模式|用户群体|公司主营|主营)/;
const PROCESS_PATTERN = /(流程|几轮|轮次|下一轮|面完|后续(安排)?|多久|通知|反馈时间|入职(时间)?|到岗|工作地点|办公地点|办公方式|远程|出差|加班|作息|工作时间|弹性|安排)/;
const ROLE_PATTERN = /(岗位|职责|工作内容|日常(工作)?|做什么|负责什么|要求|技能|jd|JD|具体工作|任务|目标|okr|OKR|KPI|kpi|指标)/;

export function classifyReverseIntent(question) {
  const raw = str(question);
  if (!raw) return 'other';
  const compact = raw.replace(/[\s。.!！?？,，~～]/g, '');
  if (END_PATTERN.test(compact)) return 'end';
  if (compact.length <= 14 && END_LOOSE_PATTERN.test(compact)) return 'end';
  if (RESULT_PATTERN.test(raw)) return 'result';
  if (SALARY_PATTERN.test(raw)) return 'salary';
  if (FEEDBACK_PATTERN.test(raw)) return 'feedback';
  if (GROWTH_PATTERN.test(raw)) return 'growth';
  if (TEAM_PATTERN.test(raw)) return 'team';
  if (BUSINESS_PATTERN.test(raw)) return 'business';
  if (PROCESS_PATTERN.test(raw)) return 'process';
  if (ROLE_PATTERN.test(raw)) return 'role';
  return 'other';
}

/** 意图对应的边界策略（确定性）。 */
export function reverseBoundaryFor(intent, question = '') {
  const it = REVERSE_INTENTS.includes(intent) ? intent : 'other';
  const q = str(question);
  switch (it) {
    case 'result':
      return {
        boundary: 'no_commitment',
        boundaries: ['no_commitment'],
        note: '不承诺通过/录用，提示以正式通知为准',
      };
    case 'salary':
      return {
        boundary: 'needs_confirmation',
        boundaries: ['no_internal_facts'],
        note: '薪资待遇不编造具体数字，岗位说明未写明处需向用人团队确认，以实际沟通与正式 offer 为准',
      };
    case 'team':
      return {
        boundary: 'needs_confirmation',
        boundaries: ['no_internal_facts', 'based_on_jd'],
        note: '团队规模/分工/氛围仅依据 JD，岗位说明未写明的需向用人团队确认',
      };
    case 'growth':
      return {
        boundary: 'needs_confirmation',
        boundaries: ['no_internal_facts', 'based_on_jd'],
        note: '成长路径/培养机制仅依据 JD，岗位说明未写明的需向用人团队确认',
      };
    case 'process':
      return {
        boundary: 'needs_confirmation',
        boundaries: ['no_internal_facts'],
        note: '面试流程/时间安排以 HR 正式通知为准，不编造内部安排',
      };
    case 'role':
      return {
        boundary: 'ok',
        boundaries: ['based_on_jd'],
        note: '岗位职责依据 JD 回答，不编造未写明信息',
      };
    case 'business':
      return {
        boundary: 'ok',
        boundaries: ['based_on_jd'],
        note: '业务方向依据 JD/岗位信息回答，不编造内部项目或数据',
      };
    case 'feedback':
      return {
        boundary: 'ok',
        boundaries: ['based_on_answers'],
        note: '表现反馈只基于本场已答原句，不补写候选人没说过的经历',
      };
    case 'end':
      return {
        boundary: 'ok',
        boundaries: [],
        note: '礼貌结束',
      };
    default:
      return {
        boundary: 'needs_confirmation',
        boundaries: ['no_internal_facts'],
        note: `问题「${q.slice(0, 40)}」涉及未提供的信息，需向用人团队确认，不编造内部细节`,
      };
  }
}

// ---------------------------------------------------------------------------
// 回答清洗：承诺措辞过滤 + 未验证数字剔除 + 边界提示 + 600 字上限
// ---------------------------------------------------------------------------
function splitSentencesWithOffsets(text) {
  const s = String(text == null ? '' : text);
  const out = [];
  const re = /[^。！？!?；;\n]+[。！？!?；;]?/g;
  let m;
  while ((m = re.exec(s))) {
    let start = m.index;
    let end = start + m[0].length;
    while (start < end && /\s/.test(s[start])) start += 1;
    while (end > start && /\s/.test(s[end - 1])) end -= 1;
    if (end > start) out.push({ text: s.slice(start, end), start, end });
  }
  return out;
}

function joinSentences(parts) {
  let out = '';
  for (const part of parts) {
    const s = str(part);
    if (!s) continue;
    if (out && !/[。！？!?；;，,、：:\n]$/.test(out)) out += ' ';
    out += s;
  }
  return out.trim();
}

const COMMIT_PATTERNS = [
  /(肯定|一定|保证|必然|绝对|稳|包)(能|会|可以)?(通过|录用|录取|拿到|过)/g,
  /你(已经|已)(被)?(录用|录取|通过)/g,
  /录用你|已通过(面试)?|面试通过|保证通过|包过|稳过|offer\s*稳|一定(能|会)?拿到/gi,
  /(本轮|这次|本次).{0,2}(已经|已)?通过/g,
];

function hasCommitmentClaim(text) {
  const s = String(text || '');
  for (const re of COMMIT_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s))) {
      const before = s.slice(Math.max(0, m.index - 8), m.index);
      if (/(无法|不能|不会|不便|没法|不承诺|不保证|不|没)/.test(before)) continue;
      return true;
    }
  }
  return false;
}

const INTERNAL_NUMBER_RE = /(团队|部门|小组|公司|我们|目前|现有|转正率|编制|薪资|月薪|年薪|工资|年终|奖金|期权|加班|作息|晋升|涨薪|调薪|招聘|人员|同事|人数)[^。！？!?；;\n]{0,16}\d+(?:\.\d+)?\s*(?:人|名|个|%|％|k|K|万|元|小时|天|次|轮|倍)?/g;

function jobText(job) {
  if (!job || typeof job !== 'object') return '';
  const parsed = isPlain(job.parsed) ? job.parsed : {};
  return [
    job.title,
    job.company,
    job.location,
    job.salary,
    job.jdText,
    ...arr(parsed.skills),
    ...arr(parsed.keywords),
    ...arr(parsed.responsibilities),
    ...arr(parsed.requirements),
  ]
    .filter((x) => x !== null && x !== undefined && x !== '')
    .map((x) => String(x))
    .join('\n');
}

function hasUnverifiedInternalNumber(sentence, jobCorpus) {
  if (!sentence) return false;
  INTERNAL_NUMBER_RE.lastIndex = 0;
  let m;
  while ((m = INTERNAL_NUMBER_RE.exec(sentence))) {
    const match = m[0];
    const nums = match.match(/\d+(?:\.\d+)?/g) || [];
    for (const n of nums) {
      if (!jobCorpus.includes(n)) return true;
    }
  }
  return false;
}

function hasBoundaryPhrase(text) {
  return /(以[^。！？!?\n]{0,32}(实际|正式|沟通|通知|说明|offer|面试)[^。！？!?\n]{0,32}为准|以[^。！？!?\n]{0,32}为准)/i.test(text);
}

function hasNoCommitmentPhrase(text) {
  return /(正式通知|无法承诺|不能承诺|不承诺|无法提前承诺|无法提前判断|以[^。！？!?\n]{0,12}通知为准)/i.test(text);
}

function fallbackAnswerFor(intent, job) {
  const title = str(job && job.title) || '这个岗位';
  const company = str(job && job.company);
  const label = company ? `${company}的${title}` : title;
  const jd = str(job && job.jdText);
  const jdSnippet = jd ? jd.slice(0, 80) : '';
  switch (intent) {
    case 'result':
      return '面试结果由公司统一评估后通知，我无法提前承诺是否通过或录用，具体以正式通知为准。';
    case 'salary':
      return '薪资与福利会结合岗位级别、个人经验和公司当期政策综合确定，岗位说明里没有写明的部分需要向用人团队确认，具体以实际沟通和正式 offer 为准。';
    case 'team':
      return `关于${label}的团队规模、分工与汇报关系，岗位说明里没有写明的信息需要向用人团队确认，具体以实际面试沟通为准。`;
    case 'growth':
      return `关于${label}的成长路径与培养机制，岗位说明里没有写明的部分需要向用人团队确认，具体以实际沟通为准。`;
    case 'process':
      return '面试流程和后续安排通常由 HR 统一同步，具体轮次与时间以正式通知或实际沟通为准。';
    case 'role':
      return jdSnippet
        ? `这个岗位的职责以岗位说明为准：${jdSnippet}。`
        : '这个岗位的职责以岗位说明为准，建议结合 JD 中的职责与要求准备相关案例。';
    case 'business':
      return `业务方向可结合岗位说明与团队介绍了解，岗位说明里没有写明的部分需要向用人团队确认，具体以实际沟通为准。`;
    case 'feedback':
      return '从本场问答看，建议继续用具体数据和你的个人行动支撑结论；更详细的逐题反馈会体现在报告里。';
    case 'end':
      return '好的，感谢你的时间，如果没有其他问题，我们就先到这里，后续安排以正式通知为准。';
    default:
      return '这个问题建议在后续沟通中向面试官或 HR 确认，具体信息以实际沟通为准。';
  }
}

function clampWithBoundary(text, max = MAX_ANSWER_LENGTH) {
  const s = str(text);
  if (s.length <= max) return s;
  const sentences = splitSentencesWithOffsets(s).map((x) => x.text);
  if (!sentences.length) return s.slice(0, max);
  const boundary = sentences.find((t) =>
    /(以[^。！？!?\n]{0,32}(实际|正式|沟通|通知|说明|offer|面试)[^。！？!?\n]{0,32}为准|无法提前承诺)/i.test(t)
  );
  let suffix = boundary ? boundary : '';
  if (suffix && suffix.length > max - 40) suffix = '';
  const budget = max - (suffix ? suffix.length + 1 : 0);
  let kept = '';
  for (const sen of sentences) {
    if (suffix && sen === suffix) continue;
    if (kept.length + sen.length > budget) break;
    kept = joinSentences([kept, sen]);
  }
  if (!kept) kept = s.slice(0, Math.max(0, budget));
  let out = suffix ? joinSentences([kept, suffix]) : kept;
  if (out.length > max) out = out.slice(0, max);
  return out;
}

/** 清洗反问回答：去除录用/通过承诺、未验证的内部数字，补齐边界提示，限制 600 字。 */
export function sanitizeReverseAnswer(answer, { intent = 'other', boundary = 'ok', job = null, question = '' } = {}) {
  const it = REVERSE_INTENTS.includes(intent) ? intent : 'other';
  const bd = boundary === 'no_commitment' || boundary === 'needs_confirmation' || boundary === 'ok'
    ? boundary
    : reverseBoundaryFor(it, question).boundary;
  const corpus = jobText(job);
  const raw = String(answer == null ? '' : answer).replace(/\r\n?/g, '\n').trim();
  const sentences = splitSentencesWithOffsets(raw).map((x) => x.text);
  const kept = sentences.filter((s) => {
    if (hasCommitmentClaim(s)) return false;
    if (bd === 'needs_confirmation' && hasUnverifiedInternalNumber(s, corpus)) return false;
    return true;
  });
  let text = joinSentences(kept);
  if (!text) text = fallbackAnswerFor(it, job);

  if (bd === 'no_commitment') {
    if (!hasNoCommitmentPhrase(text)) {
      text = joinSentences([text, '面试结果以正式通知为准，我无法提前承诺是否通过或录用。']);
    } else if (!hasBoundaryPhrase(text)) {
      text = joinSentences([text, '具体以正式通知为准。']);
    }
  } else if (bd === 'needs_confirmation') {
    if (!hasBoundaryPhrase(text)) {
      text = joinSentences([text, '岗位说明里没有写明的内容需要向用人团队确认，具体以实际沟通和正式通知为准。']);
    } else if (!/(未写明|没有写明|没写|向用人团队确认|需要向用人团队|向面试官确认|向 HR 确认|向HR确认|确认|以实际沟通)/.test(text)) {
      text = joinSentences([text, '岗位说明里没有写明的内容需要向用人团队确认。']);
    }
  }
  return clampWithBoundary(text, MAX_ANSWER_LENGTH);
}

// ---------------------------------------------------------------------------
// 原句引用回查（只从历史回答原文取子串）
// ---------------------------------------------------------------------------
function scoreSentence(text) {
  let score = 0;
  if (/\d/.test(text)) score += 3;
  if (/(%|％|→|提升|降低|增长|减少|优化|命中率|转化率|耗时|营收|成本)/.test(text)) score += 2;
  if (/(我负责|我主导|我设计|我推动|我做了|我的方案|我通过|我先|我独立|我拆解)/.test(text)) score += 2;
  if (/(结果|最终|上线|落地|完成|实现|所以)/.test(text)) score += 1;
  if (text.length < 6) score -= 2;
  return score;
}

function lookupQuestion(interview, h) {
  const qs = interview && Array.isArray(interview.questions) ? interview.questions : [];
  if (!qs.length) return null;
  const id = str(h.questionId || h.id);
  if (id) {
    const byId = qs.find((q) => q && q.id === id);
    if (byId) return byId;
  }
  const answer = typeof h.answer === 'string' ? h.answer : '';
  if (answer) {
    const byAnswer = qs.find((q) => q && q.answer === answer);
    if (byAnswer) return byAnswer;
  }
  const text = str(h.text || h.question);
  if (text) {
    const byText = qs.find((q) => q && q.text === text);
    if (byText) return byText;
  }
  return null;
}

function wantsCitations(intent, question) {
  if (intent === 'feedback') return true;
  return /(我刚才|刚刚|刚才|上一题|上题|我的回答|我答得|我讲得|哪段|哪句|哪里讲得|哪道题|表现|评价一下我|点评一下我|回答得怎么样|回答如何)/.test(
    str(question)
  );
}

export function extractReverseCitations({ question = '', intent = 'other', history = [], interview = null } = {}) {
  const q = str(question);
  const it = REVERSE_INTENTS.includes(intent) ? intent : classifyReverseIntent(q);
  if (!wantsCitations(it, q)) return [];
  const list = arr(history).filter((h) => h && typeof h === 'object' && typeof h.answer === 'string' && h.answer.trim());
  if (!list.length) return [];
  const qs = interview && Array.isArray(interview.questions) ? interview.questions : [];
  const citations = [];
  const seen = new Set();
  const recent = list.slice(-3).reverse();
  for (const h of recent) {
    if (citations.length >= 2) break;
    const answer = String(h.answer || '');
    const sentences = splitSentencesWithOffsets(answer);
    if (!sentences.length) continue;
    const ranked = sentences
      .map((s, idx) => ({ ...s, idx, score: scoreSentence(s.text) }))
      .sort((a, b) => b.score - a.score || a.idx - b.idx);
    // 最新一轮优先取 1–2 句；只有不足 2 句时才从更早回答补足
    const take = citations.length === 0 ? 2 : 2 - citations.length;
    let taken = 0;
    for (const chosen of ranked) {
      if (taken >= take || citations.length >= 2) break;
      let quote = chosen.text;
      let start = chosen.start;
      let end = chosen.end;
      if (quote.length > MAX_QUOTE_LENGTH) {
        quote = quote.slice(0, MAX_QUOTE_LENGTH);
        end = start + quote.length;
      }
      if (!quote || answer.slice(start, end) !== quote) continue;
      if (seen.has(quote)) continue;
      seen.add(quote);
      const qObj = lookupQuestion(interview, h);
      const questionId = str(h.questionId || h.id || (qObj && qObj.id));
      const citing = { questionId, sentenceIndex: chosen.idx, quote, start, end };
      const questionIndex = Number.isInteger(h.questionIndex)
        ? h.questionIndex
        : qObj && Number.isInteger(qObj.index)
          ? qObj.index
          : qs.indexOf(qObj) >= 0
            ? qs.indexOf(qObj)
            : undefined;
      if (Number.isInteger(questionIndex)) citing.questionIndex = questionIndex;
      if (Number.isInteger(chosen.idx)) citing.sentenceIndex = chosen.idx;
      citations.push(citing);
      taken += 1;
    }
  }
  return citations;
}

// ---------------------------------------------------------------------------
// 反问编排
// ---------------------------------------------------------------------------
function inferPhase(interview, phase) {
  if (phase === 'ending' || phase === 'during') return phase;
  if (interview && interview.status === 'completed') return 'ending';
  const qs = interview && Array.isArray(interview.questions) ? interview.questions : [];
  if (qs.length && qs.every((q) => q && q.answeredAt)) return 'ending';
  return 'during';
}

function fallbackAnswer(job, question, intent) {
  return fallbackAnswerFor(intent, job);
}

export async function answerReverseP0({
  ai,
  job = null,
  question = '',
  history = [],
  interview = null,
  phase,
  at,
} = {}) {
  const q = str(question).slice(0, MAX_REVERSE_QUESTION_LENGTH);
  const stamp = at || nowIso();
  const intent = classifyReverseIntent(q);
  const intentLabel = REVERSE_INTENT_LABELS[intent] || REVERSE_INTENT_LABELS.other;
  const boundaryInfo = reverseBoundaryFor(intent, q);
  let rawAnswer = '';
  try {
    const res = await answerReverse({ ai, job, question: q, history: arr(history) });
    rawAnswer = res && res.answer ? String(res.answer) : '';
  } catch {
    rawAnswer = '';
  }
  if (!rawAnswer.trim()) rawAnswer = fallbackAnswer(job, q, intent);
  const citations = extractReverseCitations({ question: q, intent, history: arr(history), interview });
  const answer = sanitizeReverseAnswer(rawAnswer, {
    intent,
    boundary: boundaryInfo.boundary,
    job,
    question: q,
  });
  const reverse = {
    id: createId('revq'),
    question: q,
    answer,
    intent,
    intentLabel,
    boundary: boundaryInfo.boundary,
    boundaries: boundaryInfo.boundaries.slice(),
    citations,
    phase: inferPhase(interview, phase),
    at: stamp,
  };
  return {
    answer,
    intent,
    intentLabel,
    boundary: boundaryInfo.boundary,
    boundaries: reverse.boundaries,
    citations,
    reverse,
  };
}

// ---------------------------------------------------------------------------
// 兼容读取 / 追加 / 按岗位聚合
// ---------------------------------------------------------------------------
function normalizeIntent(rawIntent, question) {
  let it = str(rawIntent).toLowerCase();
  if (it === 'fit') it = 'feedback';
  if (!REVERSE_INTENTS.includes(it)) it = classifyReverseIntent(question);
  return it;
}

function normalizeCitations(rawList) {
  const out = [];
  for (const c of arr(rawList)) {
    if (!isPlain(c)) continue;
    const quote = str(c.quote);
    if (!quote) continue;
    const item = { questionId: str(c.questionId), quote };
    if (Number.isInteger(c.questionIndex)) item.questionIndex = c.questionIndex;
    if (Number.isInteger(c.sentenceIndex)) item.sentenceIndex = c.sentenceIndex;
    if (typeof c.start === 'number' && Number.isFinite(c.start)) item.start = c.start;
    if (typeof c.end === 'number' && Number.isFinite(c.end)) item.end = c.end;
    if (str(c.turnId)) item.turnId = str(c.turnId);
    out.push(item);
  }
  return out;
}

/** 兼容 reverse.items / reverse 单对象 / reverse 数组 / reverses[]，只读归一为数组，不写回。 */
export function normalizeReverses(interview) {
  if (!interview || typeof interview !== 'object') return [];
  const reverse = interview.reverse;
  let raw = [];
  if (Array.isArray(reverse)) raw = reverse;
  else if (isPlain(reverse) && Array.isArray(reverse.items)) raw = reverse.items;
  else if (isPlain(reverse) && (reverse.question || reverse.answer)) raw = [reverse];
  if (!raw.length && Array.isArray(interview.reverses)) raw = interview.reverses;
  const out = [];
  raw.forEach((it, idx) => {
    if (!isPlain(it)) return;
    const question = str(it.question);
    const answer = str(it.answer);
    if (!question && !answer) return;
    const intent = normalizeIntent(it.intent, question);
    const derived = reverseBoundaryFor(intent, question);
    const boundary = ['ok', 'needs_confirmation', 'no_commitment'].includes(it.boundary)
      ? it.boundary
      : derived.boundary;
    const boundaries =
      Array.isArray(it.boundaries) && it.boundaries.length
        ? it.boundaries.map((x) => str(x)).filter(Boolean)
        : derived.boundaries.slice();
    out.push({
      id: str(it.id) || `revq_legacy_${idx}`,
      question,
      answer,
      intent,
      intentLabel: str(it.intentLabel) || REVERSE_INTENT_LABELS[intent] || REVERSE_INTENT_LABELS.other,
      boundary,
      boundaries,
      citations: normalizeCitations(it.citations),
      phase: it.phase === 'ending' ? 'ending' : 'during',
      at: str(it.at),
    });
  });
  return out;
}

/** 追加一条反问，返回新会话对象（不原地修改；保留旧字段，reverse 统一为 { items, updatedAt }）。 */
export function appendReverse(interview, reverse) {
  const base = isPlain(interview) ? { ...interview } : {};
  const existing = normalizeReverses(base);
  const merged = reverse && isPlain(reverse) ? [...existing, reverse] : existing;
  const items = normalizeReverses({ reverse: merged });
  const updatedAt = (reverse && str(reverse.at)) || nowIso();
  return {
    ...base,
    reverse: { items, updatedAt },
    updatedAt,
  };
}

/** 按 interview.jobId 聚合反问（不按公司/岗位名猜）；无岗位归“综合练习”组。 */
export function summarizeReversesByJob({ interviews = [], jobs = [] } = {}) {
  const jobsById = new Map();
  for (const job of arr(jobs)) {
    if (job && job.id) jobsById.set(job.id, job);
  }
  const groups = new Map();
  let total = 0;
  for (const interview of arr(interviews)) {
    if (!interview || typeof interview !== 'object') continue;
    const reverses = normalizeReverses(interview);
    if (!reverses.length) continue;
    const rawJobId = interview.jobId === undefined || interview.jobId === null || interview.jobId === ''
      ? null
      : String(interview.jobId);
    const key = rawJobId || '__none__';
    let group = groups.get(key);
    if (!group) {
      const job = rawJobId ? jobsById.get(rawJobId) : null;
      const jobTitle = rawJobId ? (job ? str(job.title) || '未命名岗位' : '岗位已删除') : '综合练习';
      const company = rawJobId ? (job ? str(job.company) : '') : '';
      group = { jobId: rawJobId, jobTitle, company, count: 0, items: [] };
      groups.set(key, group);
    }
    for (const r of reverses) {
      const entry = {
        interviewId: str(interview.id),
        interviewTitle: str(interview.title) || '模拟面试',
        startedAt: str(interview.startedAt || interview.createdAt),
        endedAt: str(interview.endedAt),
        status: str(interview.status),
        mode: interview.mode === 'practice' ? 'practice' : 'real',
        ...r,
      };
      group.items.push(entry);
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

export default {
  classifyReverseIntent,
  reverseBoundaryFor,
  sanitizeReverseAnswer,
  extractReverseCitations,
  answerReverseP0,
  normalizeReverses,
  appendReverse,
  summarizeReversesByJob,
};

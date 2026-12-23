// 模拟面试 + 面试复盘的核心引擎：可单测的纯逻辑 + 调 AI 的编排函数。
// 所有 AI 调用都要求只输出 JSON；返回结果统一做清洗与确定性 bounds。

import { pickQuestionsFor } from '../knowledge/question-bank.mjs';
import { stripPhotoForAI } from '../resume/rules.mjs';

export const DIMENSION_KEYS = ['content', 'structure', 'evidence', 'depth', 'clarity'];
export const DIMENSION_LABELS = {
  content: '内容相关性',
  structure: '逻辑结构',
  evidence: '数据与证据',
  depth: '思考深度',
  clarity: '表达清晰度',
};
export const QUESTION_KINDS = ['opening', 'resume', 'job', 'behavior', 'technical', 'reverse'];
export const STYLES = ['gentle', 'standard', 'stress'];
export const ROUNDS = ['一面', '二面', 'HR面', '综合'];
export const DURATIONS = [10, 15, 30, 45, 60];

export const MAX_QUESTION_TEXT = 180;
export const MAX_FOLLOWUP_TEXT = 120;

const FIXED_FALLBACK_QUESTIONS = [
  { text: '请先做一个 1-2 分钟的自我介绍，重点说说你与目标岗位最相关的经历和优势。', kind: 'opening' },
  { text: '请挑一段你最有成就感的真实项目经历，按背景、你的行动和结果讲一讲。', kind: 'resume' },
  { text: '请用 STAR 法则讲一次你解决难题或推动事情落地的经历，重点说明你个人的贡献。', kind: 'behavior' },
  { text: '谈谈你对这个岗位核心职责的理解，以及你认为自己最匹配的两点。', kind: 'job' },
  { text: '请结合一个真实案例，讲讲你在专业能力上遇到过的最有挑战的问题和解决思路。', kind: 'technical' },
  { text: '面试接近尾声，你还有什么想问我们的吗？请准备 1-2 个结合岗位的反问。', kind: 'reverse' },
];

// ---------------------------------------------------------------------------
// 基础工具（纯函数）
// ---------------------------------------------------------------------------
export function str(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function arr(v) {
  return Array.isArray(v) ? v : [];
}

export function clampNum(v, min, max, fallback = min) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function truncate(text, max) {
  const s = String(text == null ? '' : text);
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 1))}…`;
}

function normKey(text) {
  return String(text || '').replace(/\s+/g, '').toLowerCase();
}

export function isValidKind(kind) {
  return QUESTION_KINDS.includes(kind);
}

export function normalizeStyle(style) {
  const s = str(style).toLowerCase();
  if (s === 'gentle' || /温和|引导/.test(s)) return 'gentle';
  if (s === 'stress' || /压力/.test(s)) return 'stress';
  return 'standard';
}

export function normalizeRound(round) {
  const r = str(round);
  if (!r) return '综合';
  if (/^hr|人力/i.test(r)) return 'HR面';
  if (/一面|初面/.test(r)) return '一面';
  if (/二面|复试/.test(r)) return '二面';
  if (/综合/.test(r)) return '综合';
  // 其他轮次名（如“三面”“技术面”）保留原值，长度限制
  return truncate(r, 16);
}

export function normalizeDuration(durationMin) {
  const n = Number(durationMin);
  if (!Number.isFinite(n)) return 15;
  return Math.max(5, Math.min(120, Math.round(n)));
}

/** 时长 -> 题目数量：10/15 → 5；30 → 6；45 → 8；60 → 9；至少 3 题。 */
export function questionCountForDuration(durationMin) {
  const d = Number(durationMin);
  if (!Number.isFinite(d) || d <= 0) return 5;
  if (d <= 15) return 5;
  if (d <= 30) return 6;
  if (d <= 45) return 8;
  return 9;
}

export function inferKind(text, index = 0) {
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

// ---------------------------------------------------------------------------
// 上下文摘要（传给 AI 与 mock 的 payload）
// ---------------------------------------------------------------------------
export function summarizeJob(job) {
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

export function summarizeResume(resume) {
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

/** 把历史（题/答/评分）压成短摘要，供 AI 提示词与 mock 使用。 */
export function summarizeHistory(history = [], limit = 8) {
  const list = arr(history).slice(-limit);
  return list
    .map((h) => {
      if (typeof h === 'string') {
        const t = truncate(h, 160);
        return t ? { question: t, answer: '', kind: 'behavior', score: null } : null;
      }
      if (!h || typeof h !== 'object') return null;
      const qText = str(
        typeof h.question === 'object' && h.question ? h.question.text : h.question ?? h.text ?? ''
      );
      const out = {
        question: truncate(qText, 180),
        answer: truncate(str(h.answer), 280),
        kind: isValidKind(h.kind) ? h.kind : 'behavior',
        score: Number.isFinite(Number(h.score)) ? Math.round(Number(h.score)) : null,
      };
      if (h.isFollowUp) out.isFollowUp = true;
      return out;
    })
    .filter(Boolean);
}

function normalizeKnowledge(knowledge, job, round, limit = 8) {
  const raw = arr(knowledge)
    .map((k) => (typeof k === 'string' ? { text: k } : k))
    .filter((k) => k && typeof k === 'object' && str(k.text))
    .map((k, i) => ({
      id: str(k.id) || `kb_${i}`,
      topic: str(k.topic) || '综合',
      kind: isValidKind(k.kind) ? k.kind : 'behavior',
      text: truncate(str(k.text), MAX_QUESTION_TEXT),
      tags: arr(k.tags).map(str).filter(Boolean).slice(0, 8),
    }));
  if (raw.length) return raw.slice(0, limit);
  return pickQuestionsFor({ job, count: limit, round });
}

// ---------------------------------------------------------------------------
// 题目清洗（planInterview 使用）
// ---------------------------------------------------------------------------
export function sanitizeQuestionList(rawQuestions, { count = 5, job = null, round = '综合' } = {}) {
  const want = Math.max(3, Math.min(15, Math.round(Number(count) || 5)));
  const out = [];
  const seen = new Set();
  const tryPush = (text, kind, fallbackKindIndex) => {
    let t = str(text).replace(/\s+/g, ' ');
    if (!t) return false;
    t = truncate(t, MAX_QUESTION_TEXT);
    if (t.length < 4) return false;
    const key = normKey(t);
    if (seen.has(key)) return false;
    const k = isValidKind(kind) ? kind : inferKind(t, fallbackKindIndex);
    seen.add(key);
    out.push({ text: t, kind: k });
    return true;
  };

  arr(rawQuestions).forEach((item, idx) => {
    if (out.length >= want) return;
    if (typeof item === 'string') tryPush(item, '', idx);
    else if (item && typeof item === 'object') tryPush(item.text || item.question || '', item.kind || '', idx);
  });

  if (out.length < want) {
    const pool = pickQuestionsFor({ job, count: Math.max(12, want * 2), round });
    for (const q of pool) {
      if (out.length >= want) break;
      tryPush(q.text, q.kind, out.length);
    }
  }
  if (out.length < want) {
    for (const q of FIXED_FALLBACK_QUESTIONS) {
      if (out.length >= want) break;
      tryPush(q.text, q.kind, out.length);
    }
  }
  // 题库 + 固定题仍不足时（极端情况）用带序号的通用题补足
  let pad = 1;
  while (out.length < want && pad <= 20) {
    tryPush(
      `请结合一个真实案例，谈谈你在${str(job?.title) || '目标岗位'}相关工作中的做法与思考（第 ${pad} 题）。`,
      'behavior',
      out.length
    );
    pad += 1;
  }
  return out.slice(0, want);
}

// ---------------------------------------------------------------------------
// 中文提示词（live 模式）
// ---------------------------------------------------------------------------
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

function buildStartPrompts(payload) {
  const { job, resume, style, round, durationMin, count, knowledge } = payload;
  const system = '你是一位资深中文面试官，负责根据岗位 JD、候选人简历和本地知识库设计结构化模拟面试题。只输出一个 JSON 对象，不要 markdown 代码块或任何解释。禁止编造候选人简历中不存在的经历、公司或数据。';
  const user = [
    `请为下面这场模拟面试生成 ${count} 道主问题（时长约 ${durationMin} 分钟，轮次：${round}，面试官风格：${STYLE_DESC[style] || STYLE_DESC.standard}）。`,
    `岗位信息：${jobLine(job)}`,
    `候选人简历：${resumeLine(resume)}`,
    `知识库候选题目：${JSON.stringify(arr(knowledge).slice(0, 8).map((k) => ({ topic: k.topic, kind: k.kind, text: k.text })))}`,
    '出题要求：',
    '1. 题型覆盖：opening（自我介绍/开场）、resume（深挖简历中真实存在的项目或经历，必须引用简历条目名称）、job（岗位理解与匹配）、behavior（行为面）、technical（结合岗位技能与知识库的专业题）、reverse（反问建议）。',
    '2. 只能问简历里真实出现的经历，不能把简历没有的经历说成“你的经历”；需要时用“请挑一段真实项目”这类开放问法。',
    '3. 每题只问一个重点，口语自然，不超过 60 个汉字。',
    `4. 根据风格调整措辞：${STYLE_DESC[style] || STYLE_DESC.standard}。`,
    '只输出 JSON：{"questions":[{"text":"题目","kind":"opening|resume|job|behavior|technical|reverse"}]}',
  ].join('\n');
  return { system, user };
}

function buildEvaluatePrompts(payload) {
  const { job, resume, style, question, answer, history } = payload;
  const system = '你是一位严格但公正的中文面试教练。请根据候选人回答给出结构化评分、具体点评、改进后的参考回答和 1 条追问问句（或 null）。只输出一个 JSON 对象，不要 markdown 或解释。';
  const user = [
    `岗位：${jobLine(job)}`,
    `简历：${resumeLine(resume)}`,
    `面试官风格：${STYLE_DESC[style] || STYLE_DESC.standard}`,
    `当前问题（${question?.kind || 'behavior'}）：${question?.text || ''}`,
    `此前问答摘要：${JSON.stringify(arr(history).slice(-6))}`,
    `候选人回答：${answer}`,
    '评分与点评要求：',
    '1. score 为 0-100 的整数；dimensions 必须包含 content（内容相关性）、structure（逻辑结构）、evidence（数据与证据）、depth（思考深度）、clarity（表达清晰度），各为 0-100 整数，维度间应有差异。',
    '2. feedback 为具体中文点评（60-120 字）；strengths 与 improvements 为 2-4 条中文短句数组；improvedAnswer 给出不编造事实的改进示范，可保留原文要点并用占位提醒补充数据。',
    '3. quotedPhrase 必须是候选人回答原文中的一个子串（不超过 30 字）。',
    '4. followUp：回答缺少关键事实、细节或数据时给 1 条追问（不超过 40 字）；回答已经很充分或候选人明确表示没做过时返回 null。',
    '只输出 JSON：{"evaluation":{"score":0,"dimensions":{"content":0,"structure":0,"evidence":0,"depth":0,"clarity":0},"feedback":"","strengths":[""],"improvements":[""],"improvedAnswer":"","quotedPhrase":""},"followUp":null}',
  ].join('\n');
  return { system, user };
}

function buildNextPrompts(payload) {
  const { job, resume, style, question, answer, history, askedCount, planned } = payload;
  const system = '你是一位中文面试官，负责决定下一道面试题。只输出一个 JSON 对象，不要 markdown 或解释。不要重复已经问过的问题，不要编造候选人简历里没有的经历。';
  const user = [
    `岗位：${jobLine(job)}`,
    `简历：${resumeLine(resume)}`,
    `面试官风格：${STYLE_DESC[style] || STYLE_DESC.standard}`,
    `计划题单（planned）：${JSON.stringify(arr(planned).map((q) => ({ text: q.text, kind: q.kind })))}`,
    `已问过的问题：${JSON.stringify(arr(history).map((h) => h.question))}`,
    `当前问题：${question?.text || ''}`,
    `候选人回答：${truncate(answer, 800)}`,
    `已作答题数：${askedCount}`,
    '请优先从 planned 中挑选第一道尚未问过的题；如果 planned 中的题都已问过，返回 {"question":null}。',
    '只输出 JSON：{"question":{"text":"下一题","kind":"opening|resume|job|behavior|technical|reverse"}|null}',
  ].join('\n');
  return { system, user };
}

function buildReversePrompts(payload) {
  const { job, question, history } = payload;
  const system = '你是一位专业、真诚的中文面试官，正在回答候选人的反问。只输出一个 JSON 对象，不要 markdown 或解释。不要编造具体薪资数字、内部机密或未经证实的信息，遇到薪资/待遇/内部安排时提示以实际沟通和正式 offer 为准。';
  const user = [
    `岗位：${jobLine(job)}`,
    `此前问答摘要：${JSON.stringify(arr(history).slice(-4))}`,
    `候选人的反问：${question}`,
    '请给出 80-160 字的中文回答，围绕公司与岗位实际情况（可结合 JD 中的职责与技能），措辞符合面试官身份；不确定的内部信息要明确提示“以实际沟通为准”。',
    '只输出 JSON：{"answer":"..."}',
  ].join('\n');
  return { system, user };
}

function buildReportPrompts(payload) {
  const { job, resume, style, questions } = payload;
  const system = '你是一位中文面试复盘教练。请根据整场模拟面试中已作答的题目和评分，总结整体表现并给出可执行的练习建议。只输出一个 JSON 对象，不要 markdown 或解释。';
  const user = [
    `岗位：${jobLine(job)}`,
    `简历：${resumeLine(resume)}`,
    `面试官风格：${STYLE_DESC[style] || STYLE_DESC.standard}`,
    `已作答题目的评分与点评：${JSON.stringify(arr(questions).map((q) => ({
      question: q.text,
      kind: q.kind,
      score: q.evaluation?.score,
      dimensions: q.evaluation?.dimensions,
      feedback: truncate(q.evaluation?.feedback || '', 160),
      strengths: q.evaluation?.strengths,
      improvements: q.evaluation?.improvements,
    })))}`,
    '请输出：summary（80-150 字中文总结）、strengths（2-4 条）、weaknesses（2-4 条）、suggestions（3-5 条可执行建议）、nextPractice（2-4 条最值得复练的题目或练习项，优先低分题，尽量直接使用原题文本）。',
    '只输出 JSON：{"report":{"summary":"","strengths":[""],"weaknesses":[""],"suggestions":[""],"nextPractice":[""]}}',
  ].join('\n');
  return { system, user };
}

function buildExtractPrompts(transcript) {
  const system = '你是一位中文面试复盘助手，负责把真实面试逐字稿整理成结构化的问答对。只输出一个 JSON 对象，不要 markdown 或解释。不要编造逐字稿里没有的内容。';
  const user = [
    '请把下面这段面试逐字稿切分为问答对（按“面试官/候选人/问/答”标签、空行或语义轮次切分），每轮输出 question、answer、topic（如 产品/运营/数据分析/前端/后端/测试/行为面/项目经历/综合）。',
    '逐字稿：',
    transcript,
    '只输出 JSON：{"items":[{"question":"","answer":"","topic":""}]}',
  ].join('\n');
  return { system, user };
}

function buildAnalyzePrompts(items, job) {
  const system = '你是一位中文面试复盘教练，负责逐题点评真实面试的问答，并给出整体总结与改进建议。只输出一个 JSON 对象，不要 markdown 或解释。improvedAnswer 必须基于原回答改写得更完整，不能编造候选人没有的经历或数据。';
  const user = [
    `目标岗位信息：${job ? jobLine(job) : '未提供'}`,
    `逐题问答：${JSON.stringify(items.map((it) => ({ question: it.question, answer: truncate(it.answer, 1200), topic: it.topic })))}`,
    '要求：',
    '1. 每道题给 score（55-100 的整数，本题实际得分）与 feedback（具体中文点评，指出优点和不足）、improvedAnswer（基于原回答改写得更完整，保留事实边界，用占位提示补充数据）。',
    '2. dimensions 包含 content、structure、evidence、depth、clarity 五个维度（0-100 整数）。',
    '3. summary 为 80-150 字中文总结；strengths、weaknesses 各 2-4 条；suggestions 3-5 条可执行建议。',
    '只输出 JSON：{"analysis":{"overallScore":0,"dimensions":{"content":0,"structure":0,"evidence":0,"depth":0,"clarity":0},"items":[{"question":"","answer":"","score":0,"feedback":"","improvedAnswer":""}],"summary":"","strengths":[""],"weaknesses":[""],"suggestions":[""]}}',
  ].join('\n');
  return { system, user };
}

// ---------------------------------------------------------------------------
// 1. planInterview
// ---------------------------------------------------------------------------
export async function planInterview({
  ai,
  job = null,
  resume = null,
  style = 'standard',
  round = '综合',
  durationMin = 15,
  knowledge = [],
} = {}) {
  const normalizedStyle = normalizeStyle(style);
  const normalizedRound = normalizeRound(round);
  const duration = normalizeDuration(durationMin);
  const count = questionCountForDuration(duration);
  const pool = normalizeKnowledge(knowledge, job, normalizedRound, 8);
  const payload = {
    job: summarizeJob(job),
    resume: summarizeResume(resume),
    style: normalizedStyle,
    round: normalizedRound,
    durationMin: duration,
    count,
    knowledge: pool,
  };
  const { system, user } = buildStartPrompts(payload);
  const res = await ai.chat({ task: 'interview.start', payload, system, user, json: true });
  const rawQuestions =
    Array.isArray(res) ? res : res && typeof res === 'object' ? res.questions || res.items || [] : [];
  const questions = sanitizeQuestionList(rawQuestions, { count, job, round: normalizedRound });
  return { questions };
}

// ---------------------------------------------------------------------------
// 2. evaluateAnswer + 清洗
// ---------------------------------------------------------------------------
function sanitizeQuotedPhrase(rawPhrase, answer) {
  const ans = String(answer == null ? '' : answer);
  const ansTrim = ans.trim();
  if (!ansTrim) return '';
  const candidate = str(rawPhrase);
  if (candidate && ans.includes(candidate) && candidate.length <= 60) return candidate;
  return ansTrim.slice(0, Math.min(28, ansTrim.length));
}

export function normalizeEvaluation(raw, answer = '') {
  const src = raw && typeof raw === 'object' ? raw : {};
  const dimsSrc = src.dimensions && typeof src.dimensions === 'object' ? src.dimensions : src;
  const score = Math.round(clampNum(src.score, 0, 100, 60));
  const dimensions = {};
  for (const k of DIMENSION_KEYS) {
    const v = dimsSrc[k];
    dimensions[k] = Math.round(clampNum(v, 0, 100, score));
  }
  let feedback = str(src.feedback || src.comment || src.summary);
  if (!feedback) feedback = `本题回答已记录，得分 ${score} 分。建议结合点评继续完善回答的结构与证据。`;
  const summary = str(src.summary) || feedback;
  const toStringList = (value, fallback) => {
    const list = arr(value)
      .map((x) => (typeof x === 'string' ? x.trim() : str(x?.text || x?.content || '')))
      .filter(Boolean)
      .slice(0, 5);
    return list.length ? list : fallback;
  };
  const strengths = toStringList(src.strengths || src.advantages, [
    score >= 75 ? '回答整体较为完整，能够正面回应问题' : '能够正面回应问题，表达态度积极',
  ]);
  const improvements = toStringList(src.improvements || src.suggestions || src.gaps, [
    '建议用 STAR 结构补充具体行动和可量化结果，并突出个人贡献。',
  ]);
  let improvedAnswer = str(src.improvedAnswer || src.betterAnswer || src.improved_answer);
  if (!improvedAnswer) {
    improvedAnswer =
      '建议按 STAR 结构重新组织回答：先交代背景与目标，再分点说明你个人的关键行动与取舍，最后用可量化的结果和复盘收获收尾。';
  }
  const quotedPhrase = sanitizeQuotedPhrase(src.quotedPhrase || src.quote || src.quoted, answer);
  return {
    score,
    dimensions,
    feedback,
    summary,
    strengths,
    improvements,
    improvedAnswer,
    quotedPhrase,
  };
}

function cleanFollowUpText(raw) {
  let t = str(raw && typeof raw === 'object' ? raw.text || raw.question || raw.followUp : raw);
  if (!t) return null;
  t = t.replace(/\s+/g, ' ').slice(0, MAX_FOLLOWUP_TEXT).trim();
  return t || null;
}

export async function evaluateAnswer({
  ai,
  job = null,
  resume = null,
  style = 'standard',
  question = null,
  answer = '',
  history = [],
} = {}) {
  const normalizedStyle = normalizeStyle(style);
  const cleanAnswer = String(answer == null ? '' : answer).trim();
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
  const { system, user } = buildEvaluatePrompts(payload);
  const res = await ai.chat({ task: 'interview.evaluate', payload, system, user, json: true });
  const rawEv = res && typeof res === 'object' && res.evaluation ? res.evaluation : res;
  const evaluation = normalizeEvaluation(rawEv, cleanAnswer);
  let followUp = cleanFollowUpText(res && typeof res === 'object' ? res.followUp : null);
  if (followUp && normKey(followUp) === normKey(qText)) followUp = null;
  return { evaluation, followUp };
}

// ---------------------------------------------------------------------------
// 3. decideNext + 追问策略 + maxQuestions 上限
// ---------------------------------------------------------------------------
export function normalizePlanned(planned) {
  return arr(planned)
    .map((q) => {
      if (typeof q === 'string') return { text: str(q), kind: inferKind(q, 0) };
      if (q && typeof q === 'object') {
        const text = str(q.text || q.question);
        if (!text) return null;
        return { text, kind: isValidKind(q.kind) ? q.kind : inferKind(text, 0) };
      }
      return null;
    })
    .filter(Boolean);
}

/** 当前题目已经处于第几层追问（主问题=0，第一层追问=1，第二层追问=2）。 */
export function computeFollowUpDepth(history = [], question = {}) {
  const q = question && typeof question === 'object' ? question : {};
  const root = q.rootId || q.id || null;
  let depth = q.isFollowUp ? 1 : 0;
  for (const h of arr(history)) {
    if (!h || typeof h !== 'object' || !h.isFollowUp) continue;
    const hRoot = h.rootId || h.id || null;
    if (root && hRoot) {
      if (hRoot === root) depth += 1;
    } else if (h.kind && q.kind && h.kind === q.kind) {
      depth += 1;
    } else if (!root) {
      depth += 1;
    }
  }
  return depth;
}

export function maxQuestionsFor(planned) {
  const plannedCount = normalizePlanned(planned).length;
  return Math.max(3, plannedCount || 1) + 3;
}

export async function decideNext({
  ai,
  job = null,
  resume = null,
  style = 'standard',
  question = null,
  answer = '',
  history = [],
  askedCount = 0,
  planned = [],
  followUp = null,
} = {}) {
  const normalizedStyle = normalizeStyle(style);
  const qSrc = question && typeof question === 'object' ? question : { text: str(question) };
  const qText = str(qSrc.text || qSrc.question);
  const qKind = isValidKind(qSrc.kind) ? qSrc.kind : inferKind(qText, 0);
  const cleanAnswer = String(answer == null ? '' : answer).trim();
  const plannedList = normalizePlanned(planned);
  const plannedCount = plannedList.length || 1;
  const maxQuestions = Math.max(3, plannedCount) + 3;
  const answered = Number.isFinite(Number(askedCount))
    ? Math.max(0, Math.round(Number(askedCount)))
    : summarizeHistory(history).length + 1;
  const depth = computeFollowUpDepth(history, qSrc);
  const rootId = qSrc.rootId || qSrc.id || null;
  const fu = cleanFollowUpText(followUp);

  // 1) 追问优先：追问非空 + 当前题追问深度 < 2 + 总题数不超过 planned + 3
  if (fu && depth < 2 && answered <= plannedCount + 2 && answered + 1 <= maxQuestions) {
    const followQ = {
      text: fu,
      kind: qKind,
      isFollowUp: true,
    };
    if (rootId) followQ.rootId = rootId;
    return { question: followQ, isFollowUp: true };
  }

  // 2) 已达到题目上限，防止失控
  if (answered + 1 > maxQuestions) {
    return { question: null, isFollowUp: false };
  }

  // 3) 让 AI 取下一题
  const payload = {
    job: summarizeJob(job),
    resume: summarizeResume(resume),
    style: normalizedStyle,
    question: { text: qText, kind: qKind },
    answer: cleanAnswer,
    history: summarizeHistory(history),
    askedCount: answered,
    planned: plannedList,
  };
  const { system, user } = buildNextPrompts(payload);
  const res = await ai.chat({ task: 'interview.next', payload, system, user, json: true });
  const rawQ =
    res && typeof res === 'object' && 'question' in res
      ? res.question
      : res && typeof res === 'object' && 'nextQuestion' in res
        ? res.nextQuestion
        : res;
  if (!rawQ) return { question: null, isFollowUp: false };
  const rawText = typeof rawQ === 'string' ? rawQ : str(rawQ.text || rawQ.question);
  const text = rawText.replace(/\s+/g, ' ').slice(0, 200).trim();
  if (!text) return { question: null, isFollowUp: false };
  // 防御：若返回重复题目则视为无更多题
  const askedKeys = new Set(summarizeHistory(history).map((h) => normKey(h.question)));
  if (normKey(qText)) askedKeys.add(normKey(qText));
  if (askedKeys.has(normKey(text))) return { question: null, isFollowUp: false };
  const kind = isValidKind(rawQ?.kind) ? rawQ.kind : inferKind(text, answered);
  return { question: { text, kind, isFollowUp: false }, isFollowUp: false };
}

// ---------------------------------------------------------------------------
// 4. buildReport + 聚合（纯函数）
// ---------------------------------------------------------------------------
export function zeroDimensions() {
  return Object.fromEntries(DIMENSION_KEYS.map((k) => [k, 0]));
}

/** 只聚合 answeredAt 非空的题；未作答题目不计分。 */
export function aggregateQuestions(questions = []) {
  const answered = arr(questions).filter((q) => q && q.answeredAt);
  const n = answered.length;
  if (!n) return { count: 0, overallScore: 0, dimensions: zeroDimensions() };
  let scoreSum = 0;
  const dimSums = zeroDimensions();
  for (const q of answered) {
    const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : {};
    const score = clampNum(ev.score, 0, 100, 0);
    scoreSum += score;
    for (const k of DIMENSION_KEYS) {
      const raw = ev.dimensions && typeof ev.dimensions === 'object' ? ev.dimensions[k] : undefined;
      dimSums[k] += clampNum(raw, 0, 100, score);
    }
  }
  const dimensions = {};
  for (const k of DIMENSION_KEYS) dimensions[k] = Math.round(dimSums[k] / n);
  return { count: n, overallScore: Math.round(scoreSum / n), dimensions };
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

/** 本地兜底报告内容（AI 返回空时使用，也用于与 AI 结果合并去重）。 */
export function buildLocalReportParts(questions = []) {
  const answered = arr(questions).filter((q) => q && q.answeredAt);
  const scored = answered.map((q) => ({
    q,
    text: str(q.text) || '面试题',
    score: clampNum(q.evaluation?.score, 0, 100, 0),
    evaluation: q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : {},
  }));
  const n = scored.length;
  const agg = aggregateQuestions(answered);
  if (!n) {
    return {
      summary: '本次面试没有已作答的题目，暂时无法生成评估报告。',
      strengths: ['暂无已作答题目的表现记录'],
      weaknesses: ['尚未完成任何题目的作答'],
      suggestions: ['先完成至少 1 道题的作答，再结束面试生成报告。'],
      nextPractice: ['从自我介绍开始完成一道模拟题。', '挑一段真实项目经历，用 STAR 结构完整讲一次。'],
    };
  }
  const desc = [...scored].sort((a, b) => b.score - a.score);
  const asc = [...scored].sort((a, b) => a.score - b.score);
  const sortedDims = DIMENSION_KEYS.slice().sort((a, b) => agg.dimensions[b] - agg.dimensions[a]);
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

  const summary = `本次模拟面试共作答 ${n} 题，综合得分 ${agg.overallScore} 分。${DIMENSION_LABELS[topDim]}表现相对突出（${agg.dimensions[topDim]} 分），${DIMENSION_LABELS[lowDim]}还有提升空间（${agg.dimensions[lowDim]} 分）。${asc[0].score < 75 ? `建议优先复练「${shortQuestion(asc[0].text)}」。` : '整体表现稳定，可以继续通过复练打磨细节。'}`;

  return {
    summary,
    strengths: uniqStrings(strengths, 5),
    weaknesses: uniqStrings(weaknesses, 5),
    suggestions: uniqStrings(suggestions, 5),
    nextPractice: uniqStrings(nextPractice, 4),
  };
}

export async function buildReport({
  ai,
  job = null,
  resume = null,
  style = 'standard',
  questions = [],
} = {}) {
  const normalizedStyle = normalizeStyle(style);
  const answered = arr(questions).filter((q) => q && q.answeredAt);
  const agg = aggregateQuestions(answered);
  const local = buildLocalReportParts(answered);
  const payload = {
    job: summarizeJob(job),
    resume: summarizeResume(resume),
    style: normalizedStyle,
    questions: answered.map((q) => ({
      id: q.id,
      index: q.index,
      text: str(q.text),
      kind: q.kind,
      answer: truncate(str(q.answer), 600),
      evaluation: q.evaluation || null,
    })),
  };
  let rawReport = {};
  if (answered.length) {
    try {
      const { system, user } = buildReportPrompts(payload);
      const res = await ai.chat({ task: 'interview.report', payload, system, user, json: true });
      rawReport = res && typeof res === 'object' && res.report ? res.report : res && typeof res === 'object' ? res : {};
    } catch {
      rawReport = {};
    }
  }
  const aiStrengths = uniqStrings(rawReport.strengths, 5);
  const aiWeaknesses = uniqStrings(rawReport.weaknesses, 5);
  const aiSuggestions = uniqStrings(rawReport.suggestions, 5);
  const aiNextPractice = uniqStrings(rawReport.nextPractice, 4);

  const strengths = uniqStrings([...aiStrengths, ...local.strengths], 5);
  const weaknesses = uniqStrings([...aiWeaknesses, ...local.weaknesses], 5);
  const suggestions = uniqStrings([...aiSuggestions, ...local.suggestions], 5);
  let nextPractice = uniqStrings([...aiNextPractice, ...local.nextPractice], 4);
  if (nextPractice.length < 2) nextPractice = uniqStrings([...nextPractice, ...local.nextPractice], 4);
  const summary = str(rawReport.summary) || local.summary;

  return {
    overallScore: agg.overallScore,
    dimensions: agg.dimensions,
    summary,
    strengths: strengths.length ? strengths : local.strengths,
    weaknesses: weaknesses.length ? weaknesses : local.weaknesses,
    suggestions: suggestions.length ? suggestions : local.suggestions,
    nextPractice: nextPractice.length >= 2 ? nextPractice : local.nextPractice,
  };
}

// ---------------------------------------------------------------------------
// 5. answerReverse
// ---------------------------------------------------------------------------
function fallbackReverseAnswer(job, question) {
  const title = str(job?.title) || '这个岗位';
  const company = str(job?.company);
  const label = company ? `${company}的${title}` : title;
  return `关于你问的「${truncate(str(question), 80)}」，这需要结合${label}的实际情况来确认，建议在后续沟通中向面试官或 HR 了解团队分工、业务重点与成长路径；具体信息以实际沟通为准。`;
}

export async function answerReverse({ ai, job = null, question = '', history = [] } = {}) {
  const q = str(question);
  const payload = {
    job: summarizeJob(job),
    question: q,
    history: summarizeHistory(history),
  };
  const { system, user } = buildReversePrompts(payload);
  const res = await ai.chat({ task: 'interview.reverse', payload, system, user, json: true });
  let answer = '';
  if (typeof res === 'string') answer = str(res);
  else if (res && typeof res === 'object') answer = str(res.answer || res.text || res.reply);
  if (!answer) answer = fallbackReverseAnswer(job, q);
  return { answer: truncate(answer, 600) };
}

// ---------------------------------------------------------------------------
// 6. 复盘：extractTranscript / analyzeReview
// ---------------------------------------------------------------------------
export function normalizeExtractedItems(rawItems) {
  return arr(rawItems)
    .map((it) => {
      if (!it || typeof it !== 'object') return null;
      const question = truncate(str(it.question || it.q || it.ask), 320);
      const answer = truncate(str(it.answer || it.a || it.reply), 1800);
      if (!question || !answer) return null;
      let topic = str(it.topic) || '综合';
      topic = truncate(topic, 16);
      return { question, answer, topic };
    })
    .filter(Boolean)
    .slice(0, 20);
}

function fallbackExtractItems(transcript) {
  const text = str(transcript);
  if (!text) return [];
  const paras = text
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const items = [];
  if (paras.length >= 2) {
    for (let i = 0; i < paras.length; i += 2) {
      const q = truncate(paras[i], 320);
      const a = truncate(paras[i + 1] || '', 1500);
      if (q && a) items.push({ question: q, answer: a, topic: '综合' });
      else if (a && items.length) items[items.length - 1].answer = truncate(`${items[items.length - 1].answer}\n${paras[i]}`, 1800);
    }
    if (items.length) return items.slice(0, 12);
  }
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length >= 2) {
    for (let i = 0; i < lines.length; i += 2) {
      const q = truncate(lines[i], 320);
      const a = truncate(lines[i + 1] || '', 1500);
      if (q && a) items.push({ question: q, answer: a, topic: '综合' });
      else if (a && items.length) items[items.length - 1].answer = truncate(`${items[items.length - 1].answer}\n${lines[i]}`, 1800);
    }
    if (items.length) return items.slice(0, 12);
  }
  return [{ question: '面试官提问（根据逐字稿整理）', answer: truncate(text, 1500), topic: '综合' }];
}

export async function extractTranscript({ ai, transcript = '' } = {}) {
  const text = str(transcript);
  const payload = { transcript: text };
  const { system, user } = buildExtractPrompts(text);
  const res = await ai.chat({ task: 'review.extract', payload, system, user, json: true });
  const rawItems = Array.isArray(res) ? res : res && typeof res === 'object' ? res.items || [] : [];
  let items = normalizeExtractedItems(rawItems);
  if (!items.length) items = fallbackExtractItems(text);
  return { items };
}

function normalizeDimensionBag(raw, fallbackScore) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const dims = {};
  for (const k of DIMENSION_KEYS) {
    dims[k] = Math.round(clampNum(src[k], 0, 100, fallbackScore));
  }
  return dims;
}

export function normalizeAnalysis(raw, items = []) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const inputItems = arr(items)
    .filter((it) => it && typeof it === 'object')
    .map((it) => ({
      question: str(it.question),
      answer: str(it.answer),
      topic: str(it.topic) || '综合',
    }))
    .filter((it) => it.question || it.answer);
  const rawItems = arr(src.items);
  const baseItems = inputItems.length
    ? inputItems
    : rawItems.map((it) => ({
        question: str(it.question),
        answer: str(it.answer),
        topic: str(it.topic) || '综合',
      }));
  const cleanItems = baseItems.map((base, i) => {
    const r = rawItems[i] && typeof rawItems[i] === 'object' ? rawItems[i] : {};
    const question = str(r.question) || base.question || '面试问题';
    const answer = str(r.answer) || base.answer || '';
    const score = Math.round(clampNum(r.score, 0, 100, 60));
    let feedback = str(r.feedback || r.comment);
    if (!feedback) feedback = `本题回答得分 ${score} 分，建议补充 STAR 结构与可量化结果，并突出个人贡献。`;
    let improvedAnswer = str(r.improvedAnswer || r.betterAnswer || r.improved_answer);
    if (!improvedAnswer) {
      improvedAnswer = `建议按“结论—背景—行动—结果—复盘”重新组织对「${shortQuestion(question)}」的回答：先直接回应问题，再说明你个人的关键动作，并补充具体数据与收获。`;
    }
    return {
      question,
      answer,
      topic: base.topic || str(r.topic) || '综合',
      score,
      feedback,
      improvedAnswer,
    };
  });

  const n = cleanItems.length;
  const avgScore = n ? Math.round(cleanItems.reduce((s, it) => s + it.score, 0) / n) : 0;
  const overallScore = Math.round(clampNum(src.overallScore, 0, 100, avgScore));
  const dimensions = normalizeDimensionBag(src.dimensions, overallScore);
  let summary = str(src.summary);
  if (!summary) {
    summary = n
      ? `本次复盘共分析 ${n} 轮问答，整体得分 ${overallScore} 分。建议重点打磨低分题的答题结构与量化证据。`
      : '本次复盘暂未提取到有效问答内容。';
  }
  const fallbackList = (fallback) => {
    const list = arr(fallback).map(str).filter(Boolean).slice(0, 5);
    return list.length ? list : ['建议结合点评重新组织回答并补充具体案例。'];
  };
  const strengths = fallbackList(src.strengths || ['能够完整回应面试官的问题，具备基本的表达框架']);
  const weaknesses = fallbackList(src.weaknesses || ['部分回答缺少量化结果与个人贡献的清晰说明']);
  const suggestions = fallbackList(src.suggestions || [
    '用“结论 + 2-3 个要点 + 数据结果”的结构重写每道题的回答。',
    '针对低分题对照 improvedAnswer 重写答案并口头复述一次。',
    '为每个项目准备 1-2 个可量化的结果数据并说明统计口径。',
  ]);
  return {
    overallScore,
    dimensions,
    items: cleanItems.map(({ question, answer, topic, score, feedback, improvedAnswer }) => ({
      question,
      answer,
      topic,
      score,
      feedback,
      improvedAnswer,
    })),
    summary,
    strengths,
    weaknesses,
    suggestions,
  };
}

export async function analyzeReview({ ai, items = [], job = null } = {}) {
  const cleanItems = normalizeExtractedItems(items);
  const payload = {
    items: cleanItems,
    job: job ? summarizeJob(job) : null,
  };
  const { system, user } = buildAnalyzePrompts(cleanItems, payload.job);
  const res = await ai.chat({ task: 'review.analyze', payload, system, user, json: true });
  const raw = res && typeof res === 'object' && res.analysis ? res.analysis : res;
  return { analysis: normalizeAnalysis(raw, cleanItems) };
}

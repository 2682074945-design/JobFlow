// 模拟面试 / 面试复盘 的确定性 mock handlers（中文、结合输入、无外部依赖）。
// 被 packages/ai/mock/index.mjs 合并导出。

import { pickQuestionsFor } from '../../knowledge/question-bank.mjs';

const DIMENSION_KEYS = ['content', 'structure', 'evidence', 'depth', 'clarity'];
const DIMENSION_LABELS = {
  content: '内容相关性',
  structure: '逻辑结构',
  evidence: '数据与证据',
  depth: '思考深度',
  clarity: '表达清晰度',
};
const KINDS = ['opening', 'resume', 'job', 'behavior', 'technical', 'reverse'];

function str(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function arr(v) {
  return Array.isArray(v) ? v : [];
}

function clamp(n, min, max) {
  const x = Number(n);
  if (!Number.isFinite(x)) return min;
  return Math.max(min, Math.min(max, x));
}

function truncate(text, max) {
  const s = String(text == null ? '' : text);
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 1))}…`;
}

function validKind(kind, fallback = 'behavior') {
  return KINDS.includes(kind) ? kind : fallback;
}

function normText(t) {
  return String(t || '').replace(/\s+/g, '').toLowerCase();
}

function jobInfo(job) {
  const j = job && typeof job === 'object' ? job : {};
  const parsed = j.parsed && typeof j.parsed === 'object' ? j.parsed : {};
  const skills = arr(parsed.skills).map(str).filter(Boolean).slice(0, 8);
  const keywords = arr(parsed.keywords).map(str).filter(Boolean).slice(0, 10);
  const title = str(j.title) || '';
  const company = str(j.company) || '';
  const label = [company, title].filter(Boolean).join(' · ') || '目标岗位';
  return { raw: j, title, company, label, skills, keywords, parsed, jdText: str(j.jdText) };
}

function resumeItems(resume) {
  const r = resume && typeof resume === 'object' ? resume : {};
  const content = r.content && typeof r.content === 'object' ? r.content : r;
  const items = arr(content.items).filter((it) => it && typeof it === 'object');
  return items
    .map((it) => ({
      type: str(it.type),
      title: str(it.title),
      org: str(it.org),
      role: str(it.role),
      bullets: arr(it.bullets).map(str).filter(Boolean),
    }))
    .filter((it) => it.title || it.org || it.role || it.bullets.length);
}

function styleOf(style) {
  const s = str(style).toLowerCase();
  if (s === 'gentle' || s === 'stress' || s === 'standard') return s;
  if (/温和|引导/.test(s)) return 'gentle';
  if (/压力/.test(s)) return 'stress';
  return 'standard';
}

// ---------------------------------------------------------------------------
// interview.start
// ---------------------------------------------------------------------------
function handleInterviewStart(payload = {}) {
  const count = clamp(Math.round(Number(payload.count) || 5), 3, 12);
  const style = styleOf(payload.style);
  const round = str(payload.round) || '综合';
  const info = jobInfo(payload.job);
  const items = resumeItems(payload.resume);
  const knowledge = arr(payload.knowledge)
    .filter((k) => k && str(k.text))
    .map((k) => ({ text: str(k.text), kind: validKind(k.kind, 'behavior'), topic: str(k.topic) }));
  const fallbackKnowledge = pickQuestionsFor({ job: info.raw, count: 10, round });
  const pool = knowledge.length ? knowledge : fallbackKnowledge;
  const techQueue = pool.filter((k) => k.kind === 'technical');
  const behaviorQueue = pool.filter((k) => k.kind === 'behavior' || k.kind === 'job');
  const used = new Set();
  let techCursor = 0;
  let behaviorCursor = 0;

  const takeFrom = (queue, cursorName) => {
    let guard = 0;
    while (guard < queue.length) {
      const idx = cursorName === 'tech' ? techCursor : behaviorCursor;
      const item = queue[idx % queue.length];
      if (cursorName === 'tech') techCursor += 1;
      else behaviorCursor += 1;
      guard += 1;
      if (item && !used.has(normText(item.text))) {
        return item;
      }
    }
    return null;
  };

  const seq = [];
  const push = (kind, text) => {
    const t = truncate(str(text), 190);
    if (!t) return;
    if (used.has(normText(t)) && kind !== 'opening') return;
    used.add(normText(t));
    seq.push({ kind: validKind(kind), text: t });
  };

  // 1) opening
  push(
    'opening',
    `请先做一个 1-2 分钟的自我介绍，重点说说你和${info.label}这个岗位最相关的经历与优势。`
  );

  // 2) resume 项目深挖（只引用简历里真实存在的条目名）
  const resumeQuota = count >= 7 && items.length >= 2 ? 2 : 1;
  for (let i = 0; i < resumeQuota; i += 1) {
    const it = items[i];
    if (it) {
      const orgLabel = it.org || it.title || '这段经历';
      const sub = it.org && it.title ? `，负责「${it.title}」` : it.role ? `，担任「${it.role}」` : '';
      const bulletHint = it.bullets[0] ? `（你写到「${truncate(it.bullets[0], 36)}」）` : '';
      push(
        'resume',
        `简历里提到你在「${orgLabel}」${sub}${bulletHint}。能具体讲讲你个人负责的部分、遇到的最大难点以及最终结果吗？`
      );
    } else if (i === 0) {
      push(
        'resume',
        '请挑一段你简历中最能代表你能力的真实项目经历，讲讲当时的背景、你采取的行动和最终结果。'
      );
    }
  }

  // 3) job 岗位理解 / 匹配
  if (seq.length < count) {
    const skillText = info.skills.length
      ? `岗位提到${info.skills.slice(0, 3).map((s) => `「${s}」`).join('、')}，`
      : '';
    push(
      'job',
      `结合你对${info.label}的理解，你认为这个岗位最核心的职责是什么？${skillText}你觉得自己最匹配的一点是什么？`
    );
  }

  const hasReverse = count >= 6;
  const hasBehavior = count >= 5;
  const reserve = (hasBehavior ? 1 : 0) + (hasReverse ? 1 : 0);

  // 4) technical 专业技能题（来自知识库；不足时按岗位技能生成）
  let techGuard = 0;
  while (seq.length < count - reserve && techGuard < 12) {
    techGuard += 1;
    const k = takeFrom(techQueue, 'tech');
    if (k) {
      push('technical', k.text);
    } else {
      const skill = info.skills.length ? info.skills[(techGuard - 1) % info.skills.length] : '';
      const fallback = skill
        ? `请结合一个真实项目，讲讲你在「${skill}」方面的具体实践、遇到的排查难点和最终效果。`
        : `请结合你的实际经历，讲一个你解决过的最有挑战的问题，说明你的思路、关键动作和结果。`;
      const before = seq.length;
      push('technical', fallback);
      if (seq.length === before) break;
    }
  }

  // 5) behavior 行为面
  if (hasBehavior) {
    const k = takeFrom(behaviorQueue, 'behavior');
    push(
      'behavior',
      k
        ? k.text
        : '请用 STAR 法则讲一个你最有成就感的项目：当时的背景是什么，你具体做了什么，结果如何？'
    );
  }

  // 6) reverse 反问建议
  if (hasReverse) {
    push(
      'reverse',
      `面试接近尾声，你还有什么想问${info.company ? `「${info.company}」` : '我们'}的吗？建议结合${round}的考察重点，准备 1-2 个关于团队协作、岗位成长或业务方向的反问。`
    );
  }

  // 兜底：确保正好 count 道题
  let pad = 0;
  while (seq.length < count) {
    pad += 1;
    const extra = takeFrom([...behaviorQueue, ...techQueue], pad % 2 ? 'behavior' : 'tech');
    if (extra) push(pad % 2 ? 'behavior' : 'technical', extra.text);
    else {
      const poolItem = pool[(seq.length + pad) % Math.max(1, pool.length)];
      const text = poolItem
        ? poolItem.text
        : `请结合一个真实案例，谈谈你在${info.title || '目标岗位'}相关工作中的做法和思考（${pad}）。`;
      const before = seq.length;
      push('behavior', text);
      if (seq.length === before) break;
    }
    if (pad > count + 5) break;
  }

  // 按风格调整措辞严厉程度
  const styled = seq.slice(0, count).map((q, idx) => {
    let text = q.text;
    if (style === 'gentle') {
      if (idx === 0) text = `放轻松，我们像聊天一样开始。${text}`;
      else if (q.kind === 'technical') text = `想听听你的真实做法，不用追求标准答案：${text}`;
      else if (q.kind === 'behavior') text = `不用紧张，${text}`;
    } else if (style === 'stress') {
      if (idx === 0) text = `时间有限，请用 1 分钟直接说重点：${text}`;
      else if (q.kind === 'resume') text = `请只讲你本人负责的部分和可验证的结果：${text}`;
      else if (q.kind === 'job') text = `请直接说结论：${text}`;
      else if (q.kind === 'technical') text = `请直接说关键细节和数据，我会继续追问：${text}`;
      else if (q.kind === 'behavior') text = `请直接回答，不要讲空话：${text}`;
    }
    return { text: truncate(text, 220), kind: q.kind };
  });

  return { questions: styled };
}

// ---------------------------------------------------------------------------
// 回答质量信号（evaluate / review.analyze 共用）
// ---------------------------------------------------------------------------
const STRUCT_WORDS = ['首先', '其次', '最后', '第一', '第二', '第三', '背景', '任务', '行动', '结果', '因为', '所以', '然后', '接着', '总结', '一方面', '另一方面', '目标', '负责'];
const RESULT_WORDS = ['提升', '降低', '增长', '减少', '优化', '复盘', '落地', '推动', '结果', '效果', '转化', '留存', '节省', '缩短', '提高', '达成'];
const DONT_KNOW_RE = /不知道|没做过|不太清楚|没有相关|没什么|不清楚|不太了解/;

function analyzeAnswer(answer, job, questionText) {
  const clean = str(answer);
  const lower = clean.toLowerCase();
  const len = clean.length;
  const hasDigits =
    /\d/.test(clean) ||
    /[一二三四五六七八九十百千万亿]+\s*(?:个|次|人|天|周|月|年|小时|分钟|%|％|倍|万|千|条|篇|单|家)/.test(clean);
  const structCount = STRUCT_WORDS.filter((w) => lower.includes(w)).length;
  const resultCount = RESULT_WORDS.filter((w) => lower.includes(w)).length;
  const info = jobInfo(job);
  const skills = [...info.skills, ...info.keywords.filter((k) => !info.skills.includes(k))].slice(0, 6);
  const skillHits = skills.filter((s) => s && lower.includes(s.toLowerCase())).length;
  const dontKnow = DONT_KNOW_RE.test(clean) && len < 60;
  const style = 'standard';

  let score = 55;
  if (len >= 20) score += 4;
  if (len >= 60) score += 6;
  if (len >= 120) score += 7;
  if (len >= 200) score += 8;
  if (len >= 320) score += 3;
  score += Math.min(6, structCount * 2);
  score += Math.min(7, resultCount * 2);
  if (hasDigits) score += 5;
  score += Math.min(5, skillHits * 2);
  if (style === 'stress') score -= 1;
  if (dontKnow) score -= 5;
  score = clamp(Math.round(score), 55, 90);

  const dimensions = {
    content: clamp(Math.round(score + Math.min(4, skillHits * 2) - (len < 40 ? 5 : 0)), 0, 100),
    structure: clamp(Math.round(score - 6 + Math.min(10, structCount * 3)), 0, 100),
    evidence: clamp(Math.round(score - 8 + (hasDigits ? 9 : 0) + Math.min(4, resultCount)), 0, 100),
    depth: clamp(Math.round(score - 4 + (len >= 150 ? 7 : len >= 80 ? 3 : 0)), 0, 100),
    clarity: clamp(Math.round(score + 4 - (len > 300 ? 5 : 0) - (len < 30 ? 4 : 0)), 0, 100),
  };

  return {
    clean,
    len,
    hasDigits,
    structCount,
    resultCount,
    skillHits,
    skills,
    dontKnow,
    score,
    dimensions,
    phrase: clean.slice(0, 24),
  };
}

function questionShort(text, max = 34) {
  const s = str(text).replace(/\s+/g, ' ');
  return truncate(s, max);
}

function buildFeedback(m, questionText, job) {
  const info = jobInfo(job);
  const qShort = questionShort(questionText);
  const lengthDesc = m.len < 40 ? '比较简短' : m.len < 120 ? '基本完整' : '比较充分';
  const parts = [`针对「${qShort}」，你的回答${lengthDesc}（约 ${m.len} 字）`];
  parts.push(m.hasDigits ? '，包含了具体的数据或结果，有一定说服力' : '，但缺少量化的结果数据');
  if (m.structCount >= 2) parts.push('，表达有一定层次和结构');
  else parts.push('，结构感还可以更清晰，建议用 STAR 或“总-分-总”组织');
  if (m.dontKnow) parts.push('；遇到不熟悉的问题时，可以试着讲清你的思考路径或相近经验，而不是直接否定');
  parts.push('。');
  let feedback = parts.join('');
  if (info.skills.length) {
    feedback += m.skillHits > 0
      ? `回答中结合了岗位关注的${info.skills.slice(0, 2).map((s) => `「${s}」`).join('、')}，建议进一步说明你个人的关键贡献。`
      : `如果能更明确地关联岗位要求的${info.skills.slice(0, 2).map((s) => `「${s}」`).join('、')}，匹配度会更高。`;
  } else if (m.len >= 100) {
    feedback += '建议进一步突出你个人的关键动作和贡献，避免只描述团队成果。';
  }
  return feedback;
}

function buildStrengths(m, skills) {
  const list = [];
  if (m.len >= 80) list.push('围绕问题给出了较完整的回答，信息量充足');
  if (m.structCount >= 2) list.push('回答有层次和条理，便于面试官跟随');
  else if (m.structCount === 1) list.push('表达中体现出一定的条理性');
  if (m.hasDigits) list.push('能用数据或结果说明成效，增强了说服力');
  if (m.skillHits > 0 && skills.length) list.push(`能结合岗位关注的「${skills[0]}」展开`);
  if (m.resultCount >= 1) list.push('表述中体现了结果导向和复盘意识');
  if (!list.length) list.push('能够正面回应问题，态度积极，没有回避');
  return list.slice(0, 4);
}

function buildImprovements(m, skills) {
  const list = [];
  if (!m.hasDigits) list.push('补充量化结果，例如提升比例、用户规模、耗时变化或成本节省。');
  if (m.len < 80) list.push('回答偏短，建议用 STAR 结构展开背景、任务、行动和结果，控制在 1-2 分钟。');
  if (m.structCount < 2) list.push('用“情境-任务-行动-结果”或“总-分-总”组织表达，让逻辑更清晰。');
  if (skills.length && m.skillHits === 0) list.push(`更明确地关联岗位要求的「${skills.slice(0, 2).join('、')}」等能力。`);
  list.push('更突出你个人的具体动作和贡献，避免只描述团队或“我们”的成果。');
  return [...new Set(list)].slice(0, 4);
}

function buildImprovedAnswer(m, skills) {
  const phrase = m.phrase || '你提到的关键经历';
  const skillClause = skills.length ? `，并结合${skills[0]}相关做法` : '';
  const dataClause = m.hasDigits
    ? '（保留你提到的数据，并说明统计口径）'
    : '（如效率提升百分比、覆盖人数或耗时变化）';
  return [
    '可以按 STAR 结构这样优化表达：',
    `1. 背景/任务：一句话说明当时面对的问题与目标（紧扣「${phrase}」）；`,
    `2. 行动：分 2-3 点讲清你个人负责的动作和关键取舍${skillClause}；`,
    `3. 结果：补充可量化的成效${dataClause}；`,
    '4. 复盘：用一句话总结收获和可复用的方法。',
  ].join('\n');
}

function buildFollowUp(m, questionText) {
  if (m.dontKnow) return null;
  const qShort = questionShort(questionText);
  const phrase = m.phrase || truncate(m.clean, 20);
  if (m.len < 45) return `你刚才提到「${phrase}」，能再具体说说你个人在其中做了哪些关键动作吗？`;
  if (!m.hasDigits) return `关于「${qShort}」，有可以量化的结果或数据吗？比如规模、比例或耗时变化。`;
  if (m.len < 140 || m.structCount < 2) return `你提到「${phrase}」，当时遇到的最大难点或取舍是什么？你是怎么解决的？`;
  if (m.len < 240) return '如果让你重新做一次，你会保留哪一点、改进哪一点？为什么？';
  return null;
}

// ---------------------------------------------------------------------------
// interview.evaluate
// ---------------------------------------------------------------------------
function handleInterviewEvaluate(payload = {}) {
  const job = payload.job || {};
  const question = payload.question && typeof payload.question === 'object' ? payload.question : { text: str(payload.question) };
  const questionText = str(question.text || question.question) || '当前问题';
  const answer = str(payload.answer);
  const m = analyzeAnswer(answer, job, questionText);
  const evaluation = {
    score: m.score,
    dimensions: m.dimensions,
    feedback: buildFeedback(m, questionText, job),
    summary: buildFeedback(m, questionText, job),
    strengths: buildStrengths(m, m.skills),
    improvements: buildImprovements(m, m.skills),
    improvedAnswer: buildImprovedAnswer(m, m.skills),
    quotedPhrase: m.phrase,
  };
  const followUp = buildFollowUp(m, questionText);
  return { evaluation, followUp };
}

// ---------------------------------------------------------------------------
// interview.next
// ---------------------------------------------------------------------------
function handleInterviewNext(payload = {}) {
  const planned = arr(payload.planned)
    .map((q) => {
      if (typeof q === 'string') return { text: str(q), kind: 'behavior' };
      if (q && typeof q === 'object') return { text: str(q.text || q.question), kind: validKind(q.kind) };
      return null;
    })
    .filter((q) => q && q.text);

  const asked = new Set();
  const mark = (item) => {
    if (!item) return;
    let t = '';
    if (typeof item === 'string') t = item;
    else if (item && typeof item === 'object') t = item.question?.text || item.text || item.question || '';
    const n = normText(t);
    if (n) asked.add(n);
  };
  arr(payload.history).forEach(mark);
  mark(payload.question);

  if (planned.length) {
    const next = planned.find((q) => !asked.has(normText(q.text)));
    if (next) return { question: { text: next.text, kind: next.kind } };
    return { question: null };
  }

  // 无法推导计划题单时，按题库生成一道未问过的新题
  const bank = pickQuestionsFor({ job: payload.job, count: 12, round: '综合' });
  const fresh = bank.find((q) => !asked.has(normText(q.text)));
  if (fresh) return { question: { text: fresh.text, kind: validKind(fresh.kind) } };
  return { question: null };
}

// ---------------------------------------------------------------------------
// interview.reverse
// ---------------------------------------------------------------------------
function handleInterviewReverse(payload = {}) {
  const info = jobInfo(payload.job);
  const label = info.company ? `${info.company}的${info.title || '这个岗位'}` : info.title || '这个岗位';
  const q = truncate(str(payload.question), 160);
  let body;
  if (/薪资|工资|薪|待遇|福利|期权|年终|五险|公积金/.test(q)) {
    body = `薪资与福利通常根据岗位级别、个人经验和公司当期政策综合确定。我不便替公司给出具体数字，建议在后续 HR 沟通或 offer 环节直接确认薪资区间与构成（如基本工资、奖金、补贴等），以实际沟通和书面 offer 为准。`;
  } else if (/加班|作息|工作强度|时间|远程|地点|办公|出差/.test(q)) {
    body = `工作节奏和办公安排通常与团队阶段、项目排期有关。${label}的具体安排建议在后续面试或 HR 沟通中确认日常协作方式、周会节奏与弹性政策，以团队实际安排和正式说明为准。`;
  } else if (/团队|氛围|汇报|管理|同事|文化|组织|上级|leader/i.test(q)) {
    body = `${label}的团队结构和汇报关系建议在后续轮次直接向面试官确认。你可以重点了解团队规模、分工方式、跨团队协作流程以及新人培养机制，具体信息以实际面试沟通为准。`;
  } else if (/成长|培养|培训|晋升|发展|学习|考核|绩效/.test(q)) {
    body = `${label}通常关注员工在岗位上的持续成长。你可以进一步询问新人上手路径、mentor 机制、晋升周期和考核方式，具体政策以公司正式说明和实际沟通为准。`;
  } else if (/业务|产品|项目|方向|规划|挑战|客户|市场/.test(q)) {
    body = `这个问题很适合请面试官介绍${label}当前的核心业务目标、近期重点项目以及团队面临的主要挑战。你也可以结合 JD 中的职责请对方举例说明典型的工作内容；具体业务规划以实际沟通信息为准。`;
  } else if (/面试|流程|结果|反馈|多久|后续|下一轮/.test(q)) {
    body = `面试流程和后续安排通常由 HR 或招聘负责人统一同步，不同岗位的轮次和时间会有所差异。建议在面试结束时直接向面试官或 HR 确认下一轮预计时间与反馈方式，以实际通知为准。`;
  } else {
    body = `这是一个值得确认的问题。对于${label}，建议把问题再具体化（例如团队分工、业务重点或成长路径），在后续沟通中向面试官或 HR 确认。我无法替公司给出内部细节或具体承诺，请以实际沟通为准。`;
  }
  return { answer: `关于你问的「${q}」：${body}` };
}

// ---------------------------------------------------------------------------
// interview.report
// ---------------------------------------------------------------------------
function parseQuestions(payload = {}) {
  const raw = arr(payload.questions).filter((q) => q && typeof q === 'object');
  const answered = raw.filter((q) => q.answeredAt || (str(q.answer) && q.evaluation && typeof q.evaluation === 'object'));
  return answered.length ? answered : raw;
}

function handleInterviewReport(payload = {}) {
  const info = jobInfo(payload.job);
  const list = parseQuestions(payload);
  const n = list.length;
  if (!n) {
    return {
      report: {
        overallScore: 0,
        dimensions: Object.fromEntries(DIMENSION_KEYS.map((k) => [k, 0])),
        summary: '本次面试没有已作答的题目，暂时无法生成评估报告。',
        strengths: [],
        weaknesses: [],
        suggestions: ['先完成至少 1 道题的作答，再结束面试生成报告。'],
        nextPractice: ['从自我介绍开始完成一道模拟题。'],
      },
    };
  }
  const scored = list.map((q) => {
    const m = analyzeAnswer(str(q.answer), payload.job, str(q.text));
    const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : {};
    const score = clamp(Math.round(Number.isFinite(Number(ev.score)) ? Number(ev.score) : m.score), 0, 100);
    const dims = {};
    for (const k of DIMENSION_KEYS) {
      const d = ev.dimensions && typeof ev.dimensions === 'object' ? ev.dimensions[k] : undefined;
      dims[k] = clamp(Math.round(Number.isFinite(Number(d)) ? Number(d) : m.dimensions[k]), 0, 100);
    }
    return { q, ev, m, score, dims, text: str(q.text) || '面试题' };
  });
  const overallScore = Math.round(scored.reduce((s, x) => s + x.score, 0) / n);
  const dimensions = {};
  for (const k of DIMENSION_KEYS) {
    dimensions[k] = Math.round(scored.reduce((s, x) => s + x.dims[k], 0) / n);
  }
  const desc = [...scored].sort((a, b) => b.score - a.score);
  const asc = [...scored].sort((a, b) => a.score - b.score);
  const topDim = DIMENSION_KEYS.slice().sort((a, b) => dimensions[b] - dimensions[a])[0];
  const lowDim = DIMENSION_KEYS.slice().sort((a, b) => dimensions[a] - dimensions[b])[0];
  const topQ = desc[0];
  const lowQ = asc[0];

  const summary = `本次模拟面试围绕${info.label}共完成 ${n} 道题的作答，综合得分 ${overallScore} 分。${DIMENSION_LABELS[topDim]}表现相对突出（${dimensions[topDim]} 分），${DIMENSION_LABELS[lowDim]}还有提升空间（${dimensions[lowDim]} 分）。${lowQ.score < 75 ? `建议优先复练得分较低的题目（如「${questionShort(lowQ.text)}」）。` : '整体表现稳定，可以继续通过复练提升表达与证据的完整度。'}`;

  const strengths = [];
  for (const x of desc.slice(0, 3)) {
    const s = arr(x.ev.strengths).map(str).filter(Boolean)[0] || buildStrengths(x.m, x.m.skills)[0];
    strengths.push(`「${questionShort(x.text, 20)}」：${truncate(s, 36)}`);
  }
  const weaknesses = [];
  for (const x of asc.slice(0, 3)) {
    const s = arr(x.ev.improvements).map(str).filter(Boolean)[0] || buildImprovements(x.m, x.m.skills)[0];
    weaknesses.push(`「${questionShort(x.text, 20)}」（${x.score} 分）：${truncate(s, 36)}`);
  }
  const suggestions = [
    '回答时先给结论，再用 STAR（背景-任务-行动-结果）展开，控制在 1.5-2 分钟。',
    `重点补齐${DIMENSION_LABELS[lowDim]}：${lowDim === 'evidence' ? '为每个项目准备 1-2 个可量化的结果数据并说明口径。' : lowDim === 'structure' ? '用“总-分-总”或分点表达，避免想到哪说到哪。' : lowDim === 'depth' ? '多补充取舍原因、复盘反思和可迁移的方法论。' : lowDim === 'content' ? `更紧密地结合岗位 JD 中的${info.skills.slice(0, 2).join('、') || '核心要求'}作答。` : '减少口头禅和过长句子，突出每段的核心信息。'}`,
    info.skills.length
      ? `针对岗位技能「${info.skills.slice(0, 3).join('、')}」，各准备一个能体现个人贡献的真实案例。`
      : '每个回答都明确说出“我”的关键动作和个人贡献，而非只讲团队。',
    '复盘时把薄弱题重新写一遍要点提纲，再口头复述一次，形成稳定表达。',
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
    const extra = `请再完整复述一遍「${questionShort(lowQ.text)}」，用 STAR 结构并补充量化结果。`;
    if (!seen.has(extra)) nextPractice.push(extra);
  }
  if (nextPractice.length < 2) nextPractice.push('准备一段 1 分钟自我介绍，突出与目标岗位最相关的两段经历。');

  return {
    report: {
      overallScore,
      dimensions,
      summary,
      strengths: [...new Set(strengths)].slice(0, 5),
      weaknesses: [...new Set(weaknesses)].slice(0, 5),
      suggestions: [...new Set(suggestions)].slice(0, 5),
      nextPractice: nextPractice.slice(0, 4),
    },
  };
}

// ---------------------------------------------------------------------------
// review.extract
// ---------------------------------------------------------------------------
const Q_LABELS = new Set(['面试官', '考官', 'hr', '问', '问题', '提问']);
const A_LABELS = new Set(['候选人', '我', '应聘者', '求职者', '答', '回答']);

function speakerRole(label) {
  const raw = String(label || '').toLowerCase();
  const base = raw.replace(/[\d\s_-]+/g, '');
  if (Q_LABELS.has(base)) return 'q';
  if (A_LABELS.has(base)) return 'a';
  if (/^q\d*$/.test(raw)) return 'q';
  if (/^a\d*$/.test(raw)) return 'a';
  return null;
}

const MARKER_LINE_RE = /^\s*(?:[\d一二三四五六七八九十]+[.、)）]\s*)?(面试官\d*|考官\d*|HR|hr|问|问题|提问|候选人\d*|我|应聘者|求职者|回答|答|Q\d*|A\d*)\s*[:：]\s*(.*)$/;
const MARKER_INLINE_RE = /(^|\n|[\s。！？!?；;])(面试官\d*|候选人\d*|应聘者|求职者|考官\d*)(\s*[:：])/g;

function inferTopic(text) {
  const t = String(text || '');
  if (/产品|需求|prd|竞品|原型/i.test(t)) return '产品';
  if (/运营|活动|社群|拉新|留存|私域|增长/.test(t)) return '运营';
  if (/数据|指标|sql|ab测试|分析|漏斗|留存率/i.test(t)) return '数据分析';
  if (/前端|javascript|vue|react|css|html|浏览器|页面/i.test(t)) return '前端';
  if (/后端|数据库|mysql|redis|接口|服务|并发|索引|java|node/i.test(t)) return '后端';
  if (/测试|用例|缺陷|自动化|性能测试|回归/.test(t)) return '测试';
  if (/团队|冲突|失败|优势|缺点|职业规划|为什么|自我介绍/.test(t)) return '行为面';
  if (/项目|负责|经历|难点/.test(t)) return '项目经历';
  return '综合';
}

function buildItem(question, answer) {
  const q = truncate(str(question).replace(/\s+/g, ' '), 320);
  const a = truncate(str(answer), 1800);
  if (!q || !a) return null;
  return { question: q, answer: a, topic: inferTopic(`${q} ${a}`) };
}

function extractByLabels(transcript) {
  // 把同一行里连续出现的说话人标签拆到新行（如“面试官：xxx 候选人：yyy”）
  const prepared = String(transcript)
    .replace(/\r\n?/g, '\n')
    .replace(MARKER_INLINE_RE, (m, pre, label, colon) => `${pre === '\n' ? '\n' : `${pre}\n`}${label}${colon}`)
    .replace(/([ \t]+)(面试官\d*|候选人\d*|应聘者|求职者|考官\d*|问|答|回答)\s*[:：]/g, '\n$2：');

  const lines = prepared.split('\n');
  const blocks = [];
  let current = null;
  for (const line of lines) {
    const m = line.match(MARKER_LINE_RE);
    if (m) {
      const role = speakerRole(m[1]);
      if (!role) {
        if (current) current.text += `\n${line}`;
        continue;
      }
      const text = m[2] || '';
      if (current && current.role === role) {
        current.text += `\n${text}`;
      } else {
        current = { role, text };
        blocks.push(current);
      }
    } else if (current) {
      current.text += `\n${line}`;
    }
  }

  const items = [];
  let pendingQ = '';
  for (const b of blocks) {
    const text = str(b.text);
    if (b.role === 'q') {
      pendingQ = text;
    } else if (b.role === 'a') {
      if (pendingQ) {
        const item = buildItem(pendingQ, text);
        if (item) items.push(item);
        pendingQ = '';
      } else if (items.length && text) {
        items[items.length - 1].answer = truncate(`${items[items.length - 1].answer}\n${text}`, 1800);
      } else if (text) {
        const item = buildItem('面试官提问（根据逐字稿整理）', text);
        if (item) items.push(item);
      }
    }
  }
  return items;
}

function extractByStructure(transcript) {
  const text = String(transcript).replace(/\r\n?/g, '\n').trim();
  const paragraphs = text.split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);
  const items = [];
  if (paragraphs.length >= 2) {
    for (let i = 0; i < paragraphs.length; i += 2) {
      const q = paragraphs[i];
      const a = paragraphs[i + 1];
      if (a) {
        const item = buildItem(q, a);
        if (item) items.push(item);
      } else if (items.length) {
        items[items.length - 1].answer = truncate(`${items[items.length - 1].answer}\n${q}`, 1800);
      }
    }
    if (items.length) return items;
  }
  // 按行：如果多行且行数 >= 2，按行交替配对
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2 && lines.length <= 30) {
    for (let i = 0; i < lines.length; i += 2) {
      const q = lines[i];
      const a = lines[i + 1];
      if (a) {
        const item = buildItem(q, a);
        if (item) items.push(item);
      } else if (items.length) {
        items[items.length - 1].answer = truncate(`${items[items.length - 1].answer}\n${q}`, 1800);
      }
    }
    if (items.length) return items;
  }
  // 按句子交替切分
  const sentences = text
    .replace(/\n+/g, ' ')
    .split(/(?<=[。！？!?])\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
  if (sentences.length >= 2) {
    for (let i = 0; i < sentences.length; i += 2) {
      const q = sentences[i];
      const a = sentences[i + 1];
      if (a) {
        const item = buildItem(q, a);
        if (item) items.push(item);
      } else if (items.length) {
        items[items.length - 1].answer = truncate(`${items[items.length - 1].answer}\n${q}`, 1800);
      }
    }
    if (items.length) return items;
  }
  const single = buildItem('面试官提问（根据逐字稿整理）', text);
  return single ? [single] : [];
}

function handleReviewExtract(payload = {}) {
  const transcript = str(payload.transcript);
  if (!transcript) {
    return { items: [{ question: '面试官提问（根据逐字稿整理）', answer: '（逐字稿为空）', topic: '综合' }] };
  }
  let items = extractByLabels(transcript);
  if (!items.length) items = extractByStructure(transcript);
  if (!items.length) {
    const single = buildItem('面试官提问（根据逐字稿整理）', transcript);
    items = single ? [single] : [];
  }
  return { items: items.slice(0, 12) };
}

// ---------------------------------------------------------------------------
// review.analyze
// ---------------------------------------------------------------------------
function handleReviewAnalyze(payload = {}) {
  const job = payload.job || null;
  let items = arr(payload.items)
    .filter((it) => it && typeof it === 'object')
    .map((it) => ({ question: str(it.question), answer: str(it.answer), topic: str(it.topic) }))
    .filter((it) => it.question && it.answer);
  if (!items.length) {
    items = [{ question: '面试官提问（根据逐字稿整理）', answer: '（逐字稿内容较少）', topic: '综合' }];
  }
  items = items.slice(0, 12);

  const analyzed = items.map((it) => {
    const m = analyzeAnswer(it.answer, job, it.question);
    const topic = it.topic || inferTopic(`${it.question} ${it.answer}`);
    const feedback = buildFeedback(m, it.question, job);
    const improvedAnswer = m.len < 24
      ? `原回答较简短（「${m.phrase}」），建议按“结论 + 背景 + 个人行动 + 量化结果 + 复盘”五步重新组织：先直接回应「${questionShort(it.question)}」，再结合具体经历补充细节与数据，避免只给观点。`
      : `可以先给结论：${truncate(m.clean.split(/[。！？\n]/)[0].trim() || m.phrase, 48)}，再按“背景—行动—结果”展开：说明当时的目标与难点${m.hasDigits ? '（保留你提到的数据并说明口径）' : '（建议补充具体数据，如提升比例或覆盖人数）'}，讲清你个人负责的 1-2 个关键动作${m.skills.length ? `，并关联岗位关注的「${m.skills[0]}」` : ''}，最后用一句话总结结果与复盘收获。`;
    return {
      question: it.question,
      answer: it.answer,
      topic,
      score: m.score,
      feedback,
      improvedAnswer,
      _m: m,
    };
  });

  const n = analyzed.length;
  const overallScore = Math.round(analyzed.reduce((s, x) => s + x.score, 0) / n);
  const dimensions = {};
  for (const k of DIMENSION_KEYS) {
    dimensions[k] = Math.round(analyzed.reduce((s, x) => s + x._m.dimensions[k], 0) / n);
  }
  const desc = [...analyzed].sort((a, b) => b.score - a.score);
  const asc = [...analyzed].sort((a, b) => a.score - b.score);
  const lowDim = DIMENSION_KEYS.slice().sort((a, b) => dimensions[a] - dimensions[b])[0];
  const topDim = DIMENSION_KEYS.slice().sort((a, b) => dimensions[b] - dimensions[a])[0];

  const summary = `本次真实面试复盘共整理 ${n} 轮问答，整体得分 ${overallScore} 分。${DIMENSION_LABELS[topDim]}相对较好（${dimensions[topDim]} 分），${DIMENSION_LABELS[lowDim]}是下一步重点提升方向（${dimensions[lowDim]} 分）。${asc[0].score < 75 ? `其中「${questionShort(asc[0].question)}」这题失分较多，建议对照改进示例重新组织答案。` : '整体回答质量较均衡，可以继续打磨案例细节与量化结果。'}`;

  const strengths = [];
  for (const x of desc.slice(0, 3)) {
    const s = buildStrengths(x._m, x._m.skills)[0];
    strengths.push(`「${questionShort(x.question)}」：${truncate(s, 44)}`);
  }
  const weaknesses = [];
  for (const x of asc.slice(0, 3)) {
    const s = buildImprovements(x._m, x._m.skills)[0];
    weaknesses.push(`「${questionShort(x.question)}」（${x.score} 分）：${truncate(s, 44)}`);
  }
  const suggestions = [
    '把每道题的回答压缩成“结论 + 2-3 个要点 + 1 个数据结果”的结构，控制在 1.5 分钟内。',
    `重点提升${DIMENSION_LABELS[lowDim]}：${lowDim === 'evidence' ? '为项目准备可量化的结果数据（规模、比例、耗时），并说明你的个人贡献。' : lowDim === 'structure' ? '开口前先给结论，再用“背景-行动-结果”展开，避免跑题。' : lowDim === 'depth' ? '多讲取舍原因、踩过的坑和复盘后的方法论。' : lowDim === 'content' ? '紧扣问题关键词作答，先回应面试官真正想考察的点。' : '用短句表达核心观点，减少“然后、就是”等口头禅。'}`,
    '面试前针对高频题写出关键词提纲，并录音复述一次，检查是否讲清个人动作与结果。',
    '对本次得分最低的题目，对照 improvedAnswer 重新写一版自己的答案并再练一遍。',
  ];
  const dimensionsOut = dimensions;
  return {
    analysis: {
      overallScore,
      dimensions: dimensionsOut,
      items: analyzed.map(({ _m, ...rest }) => rest),
      summary,
      strengths: [...new Set(strengths)].slice(0, 5),
      weaknesses: [...new Set(weaknesses)].slice(0, 5),
      suggestions: [...new Set(suggestions)].slice(0, 4),
    },
  };
}

export const handlers = {
  'interview.start': handleInterviewStart,
  'interview.evaluate': handleInterviewEvaluate,
  'interview.next': handleInterviewNext,
  'interview.reverse': handleInterviewReverse,
  'interview.report': handleInterviewReport,
  'review.extract': handleReviewExtract,
  'review.analyze': handleReviewAnalyze,
};

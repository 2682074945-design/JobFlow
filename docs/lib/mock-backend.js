// JobFlow — 演示模式模拟后端（浏览器内运行，零网络请求）
// 实现 SPEC 第 5 节全部端点；模拟 AI 结果为确定性中文生成。
// 可单测：不在模块顶层访问 window / localStorage。
import {
  normalizeLayout,
  normalizePhoto,
  normalizeCustomFields,
  normalizeCustomSections,
  normalizeSkillLines,
  normalizeSectionOrder,
  normalizeSectionTitles,
  autoFitLayoutForProfile,
  hasResumeContent,
  tightenLayoutOnce,
  DEFAULT_SECTION_ORDER,
  DEFAULT_SECTION_TITLES,
} from './resume-layout.js';
import { parseResumeLocal } from './resume-local-parser.js';
import { contentHashWith } from './content-hash.js';
import {
  normalizeLinks,
  validateLinks,
  normalizeResumeRevision,
  normalizeResumeHistory,
  appendResumeHistory,
  presentResumeMeta
} from './resume-schema.js';
import * as draftEngine from './resume-draft.js';
import {
  SKILLS,
  SKILL_IDS,
  SKILL_ERROR_CODES,
  SkillError,
  recommendSkills,
  runSkillLocal,
  normalizeContentForSkills,
  normalizeScopeForSkills,
} from './resume-skills.js';
import {
  DEFAULT_TEMPLATE_ID,
  DEFAULT_GREETING_TEMPLATE,
  TEMPLATE_LIMITS,
  parseGreetingTemplate,
  prepareTemplateForSave,
  fromTextToTemplate,
  normalizeTemplateSegments,
  validateTemplateStructure,
  fillGreetingTemplate,
  validateFilledGreeting,
  computePreviewHash,
  cloneValue as cloneGreetingValue,
} from './greeting-template.js';

export const DEMO_STORAGE_KEY = 'jobflow-demo-v2';
const DEMO_BACKUP_KEY = 'jobflow-demo-v2-backup';
const SCHEMA_VERSION = 2;

/* ================================================================== */
/* 基础工具                                                            */
/* ================================================================== */
function clone(v) {
  if (v === undefined || v === null) return v;
  if (typeof structuredClone === 'function') {
    try { return structuredClone(v); } catch { /* fall through */ }
  }
  return JSON.parse(JSON.stringify(v));
}

function nowIso() {
  return new Date().toISOString();
}

let idCounter = 0;
function createId(prefix = 'id') {
  idCounter += 1;
  const time = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${time}${idCounter.toString(36)}${rand}`;
}

function str(v) {
  return v === null || v === undefined ? '' : String(v);
}

function uniq(arr) {
  const seen = new Set();
  const out = [];
  for (const x of arr) {
    const k = str(x).trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

function truncate(text, max = 30) {
  const s = str(text).replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max)}…`;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function splitList(value) {
  if (Array.isArray(value)) return uniq(value.map(str));
  return uniq(str(value).split(/[\n,，、;；|]+/));
}

function splitLines(value) {
  if (Array.isArray(value)) return uniq(value.map(str));
  return str(value).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function isAsciiToken(s) {
  return /^[\x20-\x7e]+$/.test(s);
}

const BOUNDARY_RE = /[a-z0-9+#._-]/i;

/** 英文按词边界匹配，中文按子串匹配 */
function containsToken(haystack, token) {
  const hay = str(haystack).toLowerCase();
  const tok = str(token).toLowerCase().trim();
  if (!tok) return false;
  if (!isAsciiToken(tok)) return hay.includes(tok);
  let from = 0;
  while (from <= hay.length) {
    const idx = hay.indexOf(tok, from);
    if (idx === -1) return false;
    const before = idx > 0 ? hay[idx - 1] : '';
    const after = idx + tok.length < hay.length ? hay[idx + tok.length] : '';
    if (!BOUNDARY_RE.test(before) && !BOUNDARY_RE.test(after)) return true;
    from = idx + 1;
  }
  return false;
}

function sameToken(a, b) {
  const x = str(a).toLowerCase().trim();
  const y = str(b).toLowerCase().trim();
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

function pushError(status, code, message, details) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  if (details !== undefined) err.details = details;
  err.isMockApiError = true;
  return err;
}

/* ================================================================== */
/* 数据规范化                                                          */
/* ================================================================== */
const ITEM_TYPES = ['education', 'experience', 'project'];
const STAGES = ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer', 'rejected'];
const JOB_STATUSES = ['new', 'greeted'];
const STAGE_LABELS = {
  todo: '待投递',
  contacted: '已联系',
  resume_sent: '已发简历',
  interviewing: '面试中',
  offer: '已获 Offer',
  rejected: '未通过',
};

export function emptyProfile() {
  return {
    basic: { name: '', title: '', email: '', phone: '', location: '', summary: '', photo: '' },
    skills: [],
    skillLines: [],
    items: [],
    layout: normalizeLayout(),
    customFields: [],
    sectionOrder: [...DEFAULT_SECTION_ORDER],
    sectionTitles: { ...DEFAULT_SECTION_TITLES },
    customSections: [],
    links: [],
  };
}

export function normalizeProfile(input) {
  const p = input && typeof input === 'object' ? input : {};
  const b = p.basic && typeof p.basic === 'object' ? p.basic : {};
  const basic = {
    name: str(b.name),
    title: str(b.title),
    email: str(b.email),
    phone: str(b.phone),
    location: str(b.location),
    summary: str(b.summary),
    photo: normalizePhoto(b.photo),
  };
  const skills = Array.isArray(p.skills) ? uniq(p.skills.map(str)) : splitList(p.skills);
  const rawItems = Array.isArray(p.items) ? p.items : [];
  const items = rawItems
    .filter((it) => it && typeof it === 'object')
    .map((it) => {
      const dash = str(it.dateDash ?? it.dateSeparator).trim();
      return {
        id: str(it.id) || createId('item'),
        type: ITEM_TYPES.includes(it.type) ? it.type : 'experience',
        title: str(it.title),
        org: str(it.org),
        role: str(it.role),
        start: str(it.start),
        end: str(it.end),
        ...(dash === '—' || dash === '–' || dash === '-' ? { dateDash: dash } : {}),
        bullets: Array.isArray(it.bullets) ? it.bullets.map(str).filter((s) => s.trim()) : splitLines(it.bullets),
        tags: Array.isArray(it.tags) ? it.tags.map(str).filter((s) => s.trim()) : splitList(it.tags),
      };
    });
  const customFields = normalizeCustomFields(p.customFields ?? p.extraFields ?? b.customFields);
  const customSections = normalizeCustomSections(p.customSections ?? p.extraSections);
  const sectionOrder = normalizeSectionOrder(p.sectionOrder, customSections);
  const sectionTitles = normalizeSectionTitles(p.sectionTitles, customSections);
  const skillLines = normalizeSkillLines(p.skillLines ?? p.skillRows);
  return { basic, skills, skillLines, items, layout: normalizeLayout(p.layout), customFields, sectionOrder, sectionTitles, customSections, links: normalizeLinks(p.links) };
}

function mergeGreetingProfile(sourceProfile, profile) {
  const source = normalizeProfile(sourceProfile || {});
  const base = normalizeProfile(profile || {});
  const basic = { ...source.basic };
  for (const field of ['name', 'phone', 'email', 'location', 'title']) {
    if (str(base.basic[field]).trim()) basic[field] = base.basic[field];
  }
  if (!str(source.basic.summary).trim() && str(base.basic.summary).trim()) {
    basic.summary = base.basic.summary;
  }
  return {
    ...source,
    basic,
    items: source.items.length ? source.items : base.items,
    skills: source.skills.length ? source.skills : base.skills,
    skillLines: source.skillLines.length ? source.skillLines : base.skillLines,
  };
}

function resumeJobId(value) {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw pushError(400, 'VALIDATION_ERROR', 'jobId 必须为字符串或 null');
  }
  return value?.trim() || null;
}

function normalizeResume(input) {
  const r = input && typeof input === 'object' ? input : {};
  const now = nowIso();
  const content = normalizeProfile(r.content);
  const history = normalizeResumeHistory(r.history, {
    normalizeContent: normalizeProfile,
    hash: hashResumeContent,
    makeId: () => createId('snap'),
  });
  return {
    id: str(r.id) || createId('res'),
    name: str(r.name) || '未命名简历',
    kind: ['master', 'tailored', 'optimized'].includes(r.kind) ? r.kind : 'master',
    jobId: r.jobId || null,
    content,
    changes: Array.isArray(r.changes) ? r.changes.map((c) => ({
      section: str(c && c.section), before: str(c && c.before), after: str(c && c.after), reason: str(c && c.reason),
    })) : [],
    note: str(r.note),
    revision: normalizeResumeRevision(r.revision),
    contentHash: hashResumeContent(content),
    history,
    ...(r.parentResumeId !== undefined ? { parentResumeId: r.parentResumeId } : {}),
    ...(r.sourceRevision !== undefined ? { sourceRevision: r.sourceRevision } : {}),
    createdAt: r.createdAt || now,
    updatedAt: r.updatedAt || r.createdAt || now,
  };
}

function hashResumeContent(content) {
  return contentHashWith(content, normalizeProfile);
}

function presentResume(resume) {
  return presentResumeMeta(resume, {
    normalizeContent: normalizeProfile,
    hash: hashResumeContent,
    makeId: () => createId('snap'),
  });
}

function parsedList(items, limit, max) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const value = item && typeof item === 'object' ? item.text ?? item.name ?? item.title : item;
    if (typeof value !== 'string' && typeof value !== 'number') continue;
    const text = String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}

function normalizeParsedInput(input) {
  const p = input && typeof input === 'object' ? input : {};
  return {
    keywords: parsedList(p.keywords, 10, 60),
    responsibilities: parsedList(p.responsibilities, 12, 400),
    requirements: parsedList(p.requirements, 12, 400),
    skills: parsedList(p.skills, 12, 60),
  };
}

// 导入或重新打开演示数据时，保留已有的长列表。写入岗位时再套用服务端限制。
function normalizeParsed(input) {
  const p = input && typeof input === 'object' ? input : {};
  return {
    keywords: Array.isArray(p.keywords) ? uniq(p.keywords.map(str)) : [],
    responsibilities: Array.isArray(p.responsibilities) ? p.responsibilities.map(str).filter(Boolean) : [],
    requirements: Array.isArray(p.requirements) ? p.requirements.map(str).filter(Boolean) : [],
    skills: Array.isArray(p.skills) ? uniq(p.skills.map(str)) : [],
  };
}

function emptyAnalysis() {
  return { score: 0, matched: [], gaps: [], suggestions: [], summary: '', updatedAt: null };
}

function hasTailoredResume(job, resumes) {
  return Boolean(job.id.trim() && typeof job.tailoredResumeId === 'string' && job.tailoredResumeId.trim()
    && resumes.find((resume) => resume.id === job.tailoredResumeId)?.jobId === job.id);
}

function validateTailoredDefault(value, available = false) {
  if (value !== undefined && typeof value !== 'boolean') {
    throw pushError(400, 'VALIDATION_ERROR', 'useTailoredResume 必须为布尔值');
  }
  if (value && !available) {
    throw pushError(400, 'VALIDATION_ERROR', '请先为该岗位生成有效的定制简历');
  }
}

function normalizeJob(input) {
  const j = input && typeof input === 'object' ? input : {};
  const now = nowIso();
  const greeting = j.greeting && typeof j.greeting === 'object' ? j.greeting : {};
  return {
    id: str(j.id) || createId('job'),
    title: str(j.title),
    company: str(j.company),
    location: str(j.location),
    salary: str(j.salary),
    jdText: str(j.jdText),
    url: str(j.url),
    source: j.source || 'demo',
    priority: ['high', 'medium', 'low'].includes(j.priority) ? j.priority : 'medium',
    parsed: normalizeParsed(j.parsed),
    analysis: j.analysis && typeof j.analysis === 'object' ? {
      score: Number(j.analysis.score) || 0,
      matched: Array.isArray(j.analysis.matched) ? j.analysis.matched.map(str) : [],
      gaps: Array.isArray(j.analysis.gaps) ? j.analysis.gaps.map(str) : [],
      suggestions: Array.isArray(j.analysis.suggestions) ? j.analysis.suggestions.map(str) : [],
      summary: str(j.analysis.summary),
      updatedAt: j.analysis.updatedAt || null,
    } : null,
    tailoredResumeId: j.tailoredResumeId || null,
    useTailoredResume: j.useTailoredResume === true,
    status: JOB_STATUSES.includes(j.status) ? j.status : 'new',
    greeting: {
      text: str(greeting.text),
      tips: Array.isArray(greeting.tips) ? greeting.tips.map(str) : [],
      updatedAt: greeting.updatedAt || '',
      ...(greeting.templateId !== undefined ? { templateId: greeting.templateId } : {}),
      ...(greeting.templateName !== undefined ? { templateName: str(greeting.templateName) } : {}),
      ...(greeting.templateVersion !== undefined ? { templateVersion: Number(greeting.templateVersion) || 1 } : {}),
      ...(greeting.source !== undefined ? { source: str(greeting.source) } : {}),
      ...(greeting.offline !== undefined ? { offline: Boolean(greeting.offline) } : {}),
      ...(greeting.previewHash !== undefined ? { previewHash: str(greeting.previewHash) } : {}),
      ...(greeting.undo && typeof greeting.undo === 'object' ? { undo: clone(greeting.undo) } : {}),
    },
    notes: str(j.notes),
    createdAt: j.createdAt || now,
    updatedAt: j.updatedAt || j.createdAt || now,
  };
}

function normalizeApplication(input) {
  const a = input && typeof input === 'object' ? input : {};
  const now = nowIso();
  return {
    id: str(a.id) || createId('app'),
    jobId: str(a.jobId),
    stage: STAGES.includes(a.stage) ? a.stage : 'todo',
    resumeId: a.resumeId || null,
    resumeSnapshot: a.resumeSnapshot && typeof a.resumeSnapshot === 'object' ? {
      resumeId: a.resumeSnapshot.resumeId || a.resumeId || '',
      name: str(a.resumeSnapshot.name),
      content: normalizeProfile(a.resumeSnapshot.content),
      lockedAt: a.resumeSnapshot.lockedAt || now,
    } : null,
    notes: str(a.notes),
    events: Array.isArray(a.events) ? a.events.map((e) => ({
      id: str(e && e.id) || createId('evt'),
      type: str(e && e.type) || 'note',
      from: str(e && e.from),
      to: str(e && e.to),
      at: (e && e.at) || now,
      note: str(e && e.note),
    })) : [],
    interviews: Array.isArray(a.interviews) ? a.interviews.map((it) => ({
      id: str(it && it.id) || createId('itv'),
      round: str(it && it.round) || '面试',
      at: str(it && it.at),
      note: str(it && it.note),
    })) : [],
    createdAt: a.createdAt || now,
    updatedAt: a.updatedAt || a.createdAt || now,
  };
}

function normalizeInterview(input) {
  const it = input && typeof input === "object" ? input : {};
  const now = nowIso();
  const snap = it.resumeSnapshot && typeof it.resumeSnapshot === "object" ? it.resumeSnapshot : null;
  const questions = Array.isArray(it.questions) ? it.questions.map((q, i) => {
    const evRaw = q && q.evaluation && typeof q.evaluation === "object" ? q.evaluation : null;
    let evaluation = null;
    if (evRaw) {
      evaluation = {
        ...clone(evRaw),
        score: evRaw.score === undefined ? null : evRaw.score,
        dimensions: evRaw.dimensions && typeof evRaw.dimensions === "object" ? clone(evRaw.dimensions) : null,
        feedback: str(evRaw.feedback),
        summary: str(evRaw.summary || evRaw.feedback),
        strengths: Array.isArray(evRaw.strengths) ? evRaw.strengths.map(str) : [],
        improvements: Array.isArray(evRaw.improvements) ? evRaw.improvements.map(str) : [],
        improvedAnswer: str(evRaw.improvedAnswer),
        quotedPhrase: str(evRaw.quotedPhrase),
      };
      if (evRaw.status === undefined) delete evaluation.status;
      for (const k of ["evidence", "quote", "coverage", "validity", "meta", "retryable"]) {
        if (evRaw[k] !== undefined) evaluation[k] = clone(evRaw[k]);
      }
    }
    const out = {
      id: str(q && q.id) || createId("q"),
      index: Number.isFinite(Number(q && q.index)) ? Number(q.index) : i,
      text: str(q && q.text),
      kind: str(q && q.kind) || "behavior",
      answer: str(q && q.answer),
      askedAt: (q && q.askedAt) || null,
      answeredAt: (q && q.answeredAt) || null,
      evaluation,
      isFollowUp: Boolean(q && q.isFollowUp),
      rootId: q && q.rootId ? str(q.rootId) : null,
    };
    for (const k of ["sourceJobId", "sourceJobTitle", "sourceCompany", "resumeVersion", "competency", "fingerprint", "source", "origin", "retryOfQuestionId", "attemptMode", "skipped", "skippedAt", "followUpDecision"]) {
      if (q && q[k] !== undefined) out[k] = clone(q[k]);
    }
    return out;
  }) : [];
  let planned = Array.isArray(it.planned) ? it.planned.map((p) => {
    if (typeof p === "string") return { text: p, kind: "behavior" };
    if (p && typeof p === "object") {
      const o = { text: str(p.text), kind: str(p.kind) || "behavior" };
      if (p.competency) o.competency = str(p.competency);
      if (p.source) o.source = str(p.source);
      return o;
    }
    return null;
  }).filter((p) => p && p.text) : [];
  if (!planned.length && questions.length) {
    planned = questions.map((q) => ({ text: q.text, kind: q.kind }));
  }
  const result = {
    id: str(it.id) || createId("itv"),
    jobId: it.jobId || null,
    resumeId: it.resumeId || null,
    resumeSnapshot: snap ? {
      resumeId: snap.resumeId || null,
      name: str(snap.name) || "",
      content: normalizeProfile(snap.content),
      lockedAt: snap.lockedAt || now,
    } : { resumeId: null, name: "个人经历库", content: emptyProfile(), lockedAt: now },
    title: str(it.title) || "模拟面试",
    style: ["gentle", "standard", "stress"].includes(it.style) ? it.style : "standard",
    round: str(it.round) || "综合",
    durationMin: Number(it.durationMin) || 15,
    status: it.status === "completed" ? "completed" : "in_progress",
    questions,
    planned,
    currentIndex: Number.isFinite(Number(it.currentIndex)) ? Number(it.currentIndex) : 0,
    startedAt: it.startedAt || now,
    endedAt: it.endedAt || null,
    report: it.report && typeof it.report === "object" ? clone(it.report) : null,
    source: it.source === "model" ? "model" : "mock",
    createdAt: it.createdAt || it.startedAt || now,
    updatedAt: it.updatedAt || it.startedAt || now,
  };
  if (it.mode !== undefined) result.mode = it.mode === "practice" ? "practice" : "real";
  if (it.evaluationVersion !== undefined) result.evaluationVersion = Number(it.evaluationVersion) || 2;
  for (const k of ["snapshotRef", "sourceApplicationId", "practice", "questionSetFingerprint", "fingerprintInput", "memory", "reverse", "attempts", "retryOf", "retryQuestion", "retryScopeKey", "attemptMode", "assisted", "hints", "exampleViewedAt", "example", "constraint", "attemptOf", "sourceReviewId", "sourceReviewItemIndex", "followUpCount"]) {
    if (it[k] !== undefined) result[k] = clone(it[k]);
  }
  return result;
}

function normalizeReview(input) {
  const r = input && typeof input === 'object' ? input : {};
  return {
    id: str(r.id) || createId('rev'),
    title: str(r.title) || '面试复盘',
    company: str(r.company),
    role: str(r.role),
    at: str(r.at),
    transcript: str(r.transcript),
    extracted: Array.isArray(r.extracted) ? r.extracted.map((x) => ({
      question: str(x && x.question), answer: str(x && x.answer), topic: str(x && x.topic),
    })) : [],
    analysis: r.analysis && typeof r.analysis === 'object' ? clone(r.analysis) : null,
    createdAt: r.createdAt || nowIso(),
  };
}

function defaultSettings() {
  return {
    provider: 'qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    textModel: 'qwen-plus',
    visionModel: 'qwen-vl-plus',
    audioModel: '',
  };
}

/* ================================================================== */
/* 通用文本分析                                                        */
/* ================================================================== */
// 技能词典：与真实后端 packages/ai/mock/jobs.mjs 的 SKILL_DICT 保持同源，按词切分、避免单字关键词
const JOB_SKILL_DICT = [
  'JavaScript', 'TypeScript', 'React Native', 'React', 'Vue.js', 'Vue', 'Angular', 'Next.js', 'Nuxt',
  'Node.js', 'Node', 'Express', 'NestJS', 'Webpack', 'Vite', 'HTML5', 'HTML', 'CSS3', 'CSS', 'Sass', 'Tailwind',
  'Python', 'Java', 'Kotlin', 'Swift', 'Objective-C', 'C++', 'C#', 'Go', 'Golang', 'Rust', 'PHP', 'Ruby',
  'SQL', 'MySQL', 'PostgreSQL', 'MongoDB', 'Redis', 'Elasticsearch', 'SQLite',
  'Docker', 'Kubernetes', 'K8s', 'AWS', 'Azure', 'Linux', 'Git', 'Nginx', 'CI/CD', 'DevOps',
  '数据分析', '数据挖掘', '数据可视化', '数据建模', '数据运营', '用户增长', '用户运营', '内容运营',
  '产品运营', '社群运营', '新媒体运营', '活动运营', '产品经理', '产品设计', '需求分析', '竞品分析',
  '市场调研', '用户研究', '原型设计', '交互设计', 'UI设计', '视觉设计', 'Figma', 'Axure', 'Sketch', 'Photoshop',
  '项目管理', '团队管理', '跨部门协作', '沟通能力', '沟通协调', '团队协作', '客户沟通', '商务谈判',
  '商务拓展', '大客户销售', '客户成功', '客户服务',
  'Excel', 'Power BI', 'Tableau', 'PPT', 'Word', 'Office', 'SPSS', 'SAS',
  '机器学习', '深度学习', '自然语言处理', 'NLP', '计算机视觉', '大模型', 'LLM', 'AIGC', 'Prompt',
  '推荐系统', '算法', '搜索',
  '自动化测试', '性能测试', '单元测试', '测试用例', '软件测试', 'Selenium', 'Playwright',
  '运维', '云计算', '微服务', '分布式', '高并发', '系统设计', '架构设计',
  '英语', '日语', '雅思', '托福',
  '招聘', '人力资源', '绩效考核', '薪酬福利', '员工关系',
  '财务分析', '会计核算', '税务', '审计', '供应链', '物流', '采购',
  '短视频', '直播', '电商', '跨境电商', 'SEO', 'SEM', '投放', '品牌营销', '市场推广', '渠道运营',
  '文案写作', '内容策划', '活动策划', '创意策划',
  '销售', '电销', '门店运营', '客服',
  '小程序', 'Flutter', '阿里云', 'TensorFlow', 'PyTorch', '性能优化', '组件化', '前端工程化', 'A/B 测试',
];

// 岗位职能/方向关键词（用于 keywords 补充，避免把岗位标题展开成单字）
const ROLE_KEYWORDS = [
  '产品经理', '产品运营', '产品助理', '前端开发', '后端开发', '全栈开发', '移动端开发', '数据分析',
  '数据运营', '用户增长', '用户运营', '内容运营', '社区运营', '新媒体运营', '活动策划', '市场推广',
  '品牌营销', '商务拓展', '客户成功', '人力资源', '招聘', '财务', '测试', '运维', '算法', 'UI设计',
  '交互设计', '视觉设计', '销售', '客服', '项目管理', '跨部门协作', '沟通能力',
];

// 简历解析使用较克制的技能词典，避免把「产品经理」等岗位名称当成技能写入经历库
const RESUME_SKILL_DICT = [
  'JavaScript', 'TypeScript', 'React Native', 'React', 'Vue.js', 'Vue', 'Angular', 'Next.js', 'Nuxt',
  'Node.js', 'Express', 'NestJS', 'Webpack', 'Vite', 'HTML5', 'HTML', 'CSS3', 'CSS', 'Sass', 'Tailwind',
  '小程序', 'Flutter', 'Python', 'Java', 'Go', 'Golang', 'C++', 'C#', 'PHP', 'Rust', 'Kotlin', 'Swift',
  'SQL', 'MySQL', 'PostgreSQL', 'MongoDB', 'Redis', 'Elasticsearch', 'Linux', 'Git', 'Docker', 'Kubernetes',
  'AWS', '阿里云', 'Nginx', 'CI/CD', 'DevOps', 'TensorFlow', 'PyTorch', '数据分析', '数据挖掘', '数据可视化',
  '数据建模', '机器学习', '深度学习', '自然语言处理', 'NLP', '计算机视觉', '大模型', 'LLM', 'AIGC', 'Prompt',
  '推荐系统', '微服务', '分布式', '高并发', '系统设计', '架构设计', '性能优化', '自动化测试', '测试用例',
  'Selenium', 'Playwright', '组件化', '前端工程化', 'Figma', 'Axure', 'Sketch', 'Photoshop', '原型设计',
  '需求分析', '竞品分析', '用户研究', '市场调研', '产品设计', '交互设计', 'UI设计', '视觉设计', '项目管理',
  '团队协作', '沟通能力', '英语', 'Excel', 'Power BI', 'Tableau', 'PPT', 'A/B 测试',
];

const TITLE_HINTS = [
  '高级前端开发工程师', '前端开发工程师', '后端开发工程师', '全栈工程师', '大模型应用工程师',
  '算法工程师', '测试工程师', '数据分析师', '数据工程师', 'AI 产品经理', '产品经理', '产品运营', 'UI 设计师',
  'UI设计师', '交互设计师', '运营经理', '项目经理', '解决方案工程师', 'Java 开发工程师', 'Java开发工程师',
  'Python 开发工程师', '前端实习生', '管培生', '新媒体运营', '内容运营',
];

const CITY_LIST = ['北京', '上海', '广州', '深圳', '杭州', '成都', '武汉', '南京', '西安', '苏州', '厦门', '长沙', '重庆', '天津', '青岛', '郑州', '合肥', '福州', '济南', '大连', '宁波', '无锡', '珠海', '香港', '远程'];

/**
 * 按词典在文本中找词：长词优先并遮蔽已匹配片段（避免 React Native 同时命中 React），
 * 结果按在文本中出现的先后排序，返回完整词条（绝不拆成单字）。
 */
function findTermsInOrder(text, dictionary) {
  let work = str(text).toLowerCase();
  const hits = [];
  const sorted = [...dictionary].sort((a, b) => b.length - a.length);
  for (const term of sorted) {
    const lower = term.toLowerCase();
    if (!lower) continue;
    if (isAsciiToken(term)) {
      let from = 0;
      while (from <= work.length) {
        const idx = work.indexOf(lower, from);
        if (idx === -1) break;
        const before = idx > 0 ? work[idx - 1] : '';
        const after = idx + lower.length < work.length ? work[idx + lower.length] : '';
        if (!BOUNDARY_RE.test(before) && !BOUNDARY_RE.test(after)) {
          hits.push({ term, index: idx });
          work = work.slice(0, idx) + ' '.repeat(lower.length) + work.slice(idx + lower.length);
          from = idx + lower.length;
        } else {
          from = idx + 1;
        }
      }
    } else {
      let from = 0;
      while (from <= work.length) {
        const idx = work.indexOf(lower, from);
        if (idx === -1) break;
        hits.push({ term, index: idx });
        work = work.slice(0, idx) + ' '.repeat(lower.length) + work.slice(idx + lower.length);
        from = idx + lower.length;
      }
    }
  }
  hits.sort((a, b) => a.index - b.index || a.term.length - b.term.length);
  return uniq(hits.map((h) => h.term));
}

function findSkillsInText(text) {
  return findTermsInOrder(text, RESUME_SKILL_DICT);
}

function findTitle(text) {
  const s = str(text);
  const explicit = s.match(/(?:岗位名称|职位名称|招聘岗位|应聘岗位|岗位|职位)\s*[:：]\s*([^\n|｜,，;；。]{2,30})/);
  if (explicit && explicit[1].trim()) return explicit[1].trim().replace(/[。.!！]+$/, '');
  for (const hint of TITLE_HINTS) {
    if (containsToken(s, hint)) return hint;
  }
  const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines.slice(0, 6)) {
    if (/^(?:公司|企业|雇主|薪资|薪酬|月薪|年薪|工作地点|工作城市|地址|地点|招聘单位|岗位职责|任职要求|岗位要求)\s*[:：]/.test(line)) continue;
    if (line.length <= 24 && /(工程师|开发|设计|运营|产品|经理|分析|实习|顾问|专员|主管)/.test(line) && !/[，。；]/.test(line)) {
      return line.replace(/^(招聘|诚聘|急聘|高薪招聘|内推)[:：\s]*/, '').trim();
    }
  }
  return '';
}

function findCompany(text) {
  const s = str(text);
  const explicit = s.match(/(?:公司名称|企业名称|公司|企业|雇主|招聘单位|所属公司|单位名称)\s*[:：]\s*([^\n|｜,，;；。]{2,30})/);
  if (explicit && explicit[1].trim()) return explicit[1].trim().replace(/[。.!！]+$/, '');
  const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines.slice(0, 8)) {
    if (/(有限公司|股份|集团|科技|网络|信息|银行|研究院|工作室|智能|数据|软件)/.test(line) && line.length <= 30 && !/[:：]/.test(line)) {
      const m = line.match(/([\u4e00-\u9fa5A-Za-z0-9·]{2,20}(?:有限公司|股份有限公司|集团|研究院|工作室|银行))/);
      if (m) return m[1];
    }
  }
  const at = lines.find((l) => /^@/.test(l));
  if (at) return at.replace(/^@/, '').trim();
  return '';
}

function findLocation(text) {
  const s = str(text);
  const explicit = s.match(/(?:工作地点|工作城市|工作地址|所在地|地点|城市|base)\s*[:：]?\s*([\u4e00-\u9fa5]{2,8})/i);
  if (explicit && explicit[1].trim()) return explicit[1].trim();
  for (const city of CITY_LIST) {
    if (s.includes(city)) return city;
  }
  return '';
}

function findSalary(text) {
  const s = str(text);
  const labeled = s.match(/(?:薪资范围|薪酬范围|薪资待遇|薪资|薪酬|月薪|年薪|日薪|工资)\s*[:：]\s*([^\n，,；;。]{1,30})/);
  if (labeled && labeled[1].trim() && !/^(?:福利|待遇)/.test(labeled[1].trim())) return labeled[1].trim();
  if (/(?:薪资|薪酬|待遇|月薪|年薪)\s*(?:面议|可议)/.test(s) || /薪资面议|薪酬面议|待遇面议/.test(s)) return '面议';
  const kRange = s.match(/(\d+(?:\.\d+)?\s*[kK千万Ww]?\s*[-~～—–至]\s*\d+(?:\.\d+)?\s*[kK千])(?:\s*[·*xX×]\s*\d+\s*薪)?/);
  if (kRange) return kRange[0].replace(/\s+/g, '');
  const yuanRange = s.match(/\d{4,6}\s*[-~～—–至]\s*\d{4,6}\s*元(?:\s*\/\s*(?:月|年|天))?/);
  if (yuanRange) return yuanRange[0].replace(/\s+/g, '');
  return '';
}

const JOB_SECTION_STOP_RE = /^(?:薪资福利|福利待遇|公司介绍|关于我们|团队介绍|职位诱惑|岗位亮点|加分项|优先条件|投递方式|联系方式|招聘流程|工作福利|公司福利|薪资|薪酬|福利|工作地点|工作城市|工作地址|base)/i;
const JOB_TITLE_LABEL_RE = /^(?:岗位名称|职位名称|招聘岗位|岗位|职位|公司名称|公司|企业|工作地点|工作城市|地点|薪资|薪酬|月薪|年薪|招聘单位|邮箱|联系方式|简历投递)\s*[:：]/;

function jobStripBullet(line) {
  return str(line)
    .replace(/^[\s]*(?:\d+\s*[、.．)）]|[①②③④⑤⑥⑦⑧⑨⑩]|[-*•·●▪▫–—])\s*/, '')
    .replace(/^【[^】]{1,10}】\s*/, '')
    .trim();
}

function expandInlineItems(text) {
  return str(text)
    .split(/[;；]+/)
    .map((part) => jobStripBullet(part))
    .filter((part) => part.length >= 2);
}

function sliceJobSection(lines, startRe, stopRe, limit) {
  const out = [];
  let collecting = false;
  for (const raw of lines) {
    const line = str(raw).replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (startRe.test(line)) {
      collecting = true;
      const rest = jobStripBullet(line.replace(startRe, '').replace(/^[:：]\s*/, '').trim());
      if (rest) out.push(...expandInlineItems(rest));
      if (out.length >= limit) break;
      continue;
    }
    if (!collecting) continue;
    if (stopRe.test(line) || JOB_SECTION_STOP_RE.test(line)) break;
    const item = jobStripBullet(line);
    if (item) out.push(...expandInlineItems(item));
    if (out.length >= limit) break;
  }
  return uniq(out.map((item) => item.slice(0, 180))).slice(0, limit);
}


/* English demo: lightweight English JD parser (only used when the English demo flag is on). */
function parseJobFieldsEn(s) {
  const lines = String(s || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const pickLabel = (re) => {
    for (const line of lines) {
      const m = line.match(re);
      if (m && m[1] && m[1].trim()) return m[1].trim();
    }
    return '';
  };
  let title = pickLabel(/^(?:job\s*title|position|role|title)\s*[:：]\s*(.+)$/i);
  if (!title) {
    title = lines.find((l) => l.length <= 70 && /(manager|engineer|designer|analyst|developer|specialist|associate|intern|director|lead|scientist|architect|consultant|coordinator|assistant|operations|marketing|sales)/i.test(l) && !/^(?:job\s*title|position|role|title|company|location|salary|requirements?|responsibilities)\b/i.test(l)) || '';
    title = title.replace(/^[-*•\d.\s]+/, '').trim();
  }
  let company = pickLabel(/^(?:company|employer|organization|organisation)\s*[:：]\s*(.+)$/i);
  let location = pickLabel(/^(?:location|city|work\s*location|based\s*in)\s*[:：]?\s*(.+)$/i);
  let salary = pickLabel(/^(?:salary|compensation|pay|salary\s*range)\s*[:：]\s*(.+)$/i);
  if (!salary) {
    const m = String(s || '').match(/\d+(?:\.\d+)?\s*[kK]\s*[-–—~]\s*\d+(?:\.\d+)?\s*[kK](?:\s*[·x*]\s*\d+\s*(?:months?|薪))?/);
    if (m) salary = m[0].trim();
  }
  const respRe = /^(?:responsibilities|key\s*responsibilities|what\s+you(?:'|’)?ll\s+do|the\s+role|duties|about\s+the\s+role)\s*[:：]?$/i;
  const reqRe = /^(?:requirements|qualifications|what\s+we(?:'|’)?re\s+looking\s+for|who\s+you\s+are|must\s*have|nice\s+to\s+have|preferred)\s*[:：]?$/i;
  const anyHeading = /^(?:responsibilities|key\s*responsibilities|what\s+you(?:'|’)?ll\s+do|the\s+role|duties|about\s+the\s+role|requirements|qualifications|what\s+we(?:'|’)?re\s+looking\s+for|who\s+you\s+are|must\s*have|nice\s+to\s+have|preferred|benefits|about\s+us|how\s+to\s+apply)\s*[:：]?$/i;
  const stripBullet = (l) => l.replace(/^(?:[-*•·●▪◦◆■□➢➤✓✔]+|\d+[.)、]|[a-zA-Z][.)])\s*/, '').trim();
  const collect = (startRe) => {
    const out = [];
    let active = false;
    for (const line of lines) {
      if (startRe.test(line)) { active = true; continue; }
      if (active && anyHeading.test(line)) break;
      if (!active) continue;
      const item = stripBullet(line);
      if (!item || item.length < 2) continue;
      out.push(item);
    }
    return out;
  };
  let responsibilities = collect(respRe);
  let requirements = collect(reqRe);
  const actionRe = /^(?:own|lead|drive|build|design|work|analy|develop|manage|collaborat|support|create|ship|plan|define|coordinate|research|write|test|maintain|improve|deliver|partner|run|track|monitor|launch|execute|conduct|review)\b/i;
  const reqWordRe = /\b(?:years?|experience|degree|bachelor|master|familiar|proficien|knowledge|skills?|ability|communication|preferred|plus|strong|understanding|background)\b/i;
  if (!responsibilities.length) {
    responsibilities = lines.filter((l) => actionRe.test(stripBullet(l)) && !/[:：]$/.test(l)).map(stripBullet).slice(0, 6);
  }
  if (!requirements.length) {
    requirements = lines.filter((l) => reqWordRe.test(l) && !anyHeading.test(l) && !/^(?:job\s*title|company|location|salary)\b/i.test(l)).map(stripBullet).slice(0, 8);
  }
  const enSkills = ['SQL', 'Python', 'Java', 'JavaScript', 'TypeScript', 'React', 'Vue', 'Node.js', 'Go', 'Excel', 'Tableau', 'Power BI', 'Figma', 'Axure', 'A/B Testing', 'Data Analysis', 'User Research', 'Prompt Engineering', 'Machine Learning', 'LLM', 'AIGC', 'NLP', 'Project Management', 'Product Design', 'Requirements Analysis', 'Stakeholder Management', 'Communication', 'English', 'Docker', 'Kubernetes', 'AWS', 'SaaS', 'B2B', 'B2C', 'Analytics', 'Roadmap', 'Metrics'];
  const low = String(s || '').toLowerCase();
  const skillsFound = [];
  for (const term of enSkills) {
    const t = term.toLowerCase();
    if (t && low.includes(t) && !skillsFound.some((x) => x.toLowerCase() === t)) skillsFound.push(term);
  }
  const titleWords = title.split(/\s+/).filter((w) => w.length > 2 && !/^(?:senior|junior|lead|associate|staff|principal|manager|product|the|and|for)$/i.test(w));
  let keywords = uniq([...skillsFound, ...titleWords]).slice(0, 10);
  if (!keywords.length && title) keywords = [title];
  if (!keywords.length) keywords = ['General skills'];
  const finalSkills = skillsFound.length ? skillsFound.slice(0, 12) : uniq([...titleWords, title].filter(Boolean)).slice(0, 4);
  if (!responsibilities.length) responsibilities = ['Own day-to-day work and project progress for the role'];
  if (!requirements.length) requirements = ['Relevant experience and clear communication skills'];
  return {
    title: title || 'Untitled role',
    company: company || 'Target company',
    location: location || '',
    salary: salary || '',
    keywords,
    responsibilities: uniq(responsibilities).slice(0, 6),
    requirements: uniq(requirements).slice(0, 8),
    skills: finalSkills,
  };
}

function parseJobFields(text) {
  const s = str(text).trim();
  if (typeof globalThis !== 'undefined' && globalThis.__JOBFLOW_EN__ === true && !/[\u4e00-\u9fff]/.test(s)) {
    return parseJobFieldsEn(s);
  }
  const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const title = findTitle(s);
  const company = findCompany(s);
  const location = findLocation(s);
  const salary = findSalary(s);

  // 关键词：按词典匹配完整技能词 + 岗位职能词（长词优先、按出现顺序），绝不把标题拆成单字
  const skillsFound = findTermsInOrder(s, JOB_SKILL_DICT).slice(0, 12);
  const roleHits = findTermsInOrder(s, ROLE_KEYWORDS).slice(0, 6);
  let keywords = uniq([...skillsFound, ...roleHits]).slice(0, 10);
  if (!keywords.length && title) keywords = uniq([title]).slice(0, 10);
  if (!keywords.length) keywords = ['通用能力'];
  const finalSkills = skillsFound.length ? skillsFound : uniq([...roleHits, title].filter(Boolean)).slice(0, 4);

  const reqHeadingRe = /^(?:任职要求|岗位要求|职位要求|任职资格|我们希望你|你需要具备|任职条件|招聘要求|能力要求|我们期待你)\s*[:：]?/;
  const respHeadingRe = /^(?:岗位职责|职位职责|工作职责|职责描述|工作内容|你将负责|岗位描述)\s*[:：]?/;
  const stopAfterResp = /^(?:任职要求|岗位要求|职位要求|任职资格|我们希望你|你需要具备|任职条件|招聘要求|能力要求|我们期待你|加分项)/;

  let responsibilities = sliceJobSection(lines, respHeadingRe, stopAfterResp, 6);
  let requirements = sliceJobSection(lines, reqHeadingRe, /^(?:岗位职责|职位职责|工作职责|职责描述|工作内容|你将负责|岗位描述)/, 8);

  if (!responsibilities.length) {
    const actionRe = /(?:负责|参与|推进|搭建|设计|优化|维护|分析|配合|完成|制定|开拓|跟进|管理|策划|撰写|开发|实现|支持|协调|推动|落地)/;
    const fallback = [];
    for (const raw of lines) {
      const item = jobStripBullet(raw);
      if (item.length < 4 || item.length > 160) continue;
      if (JOB_TITLE_LABEL_RE.test(item) || JOB_SECTION_STOP_RE.test(item)) continue;
      if (reqHeadingRe.test(item) || respHeadingRe.test(item)) continue;
      if (!actionRe.test(item)) continue;
      fallback.push(item);
      if (fallback.length >= 6) break;
    }
    responsibilities = fallback;
  }
  if (!responsibilities.length) responsibilities = [`负责${title || '目标岗位'}相关的日常工作与项目推进`];

  if (!requirements.length) {
    const reqRe = /(?:熟悉|掌握|具备|优先|经验|本科|硕士|博士|大专|学历|能力|了解|年以上|应届|沟通|团队|能独立|扎实|良好|热爱)/;
    const fallback = [];
    for (const raw of lines) {
      const item = jobStripBullet(raw);
      if (item.length < 4 || item.length > 160) continue;
      if (JOB_TITLE_LABEL_RE.test(item) || JOB_SECTION_STOP_RE.test(item)) continue;
      if (reqHeadingRe.test(item) || respHeadingRe.test(item) || /^负责/.test(item)) continue;
      if (!reqRe.test(item)) continue;
      fallback.push(item);
      if (fallback.length >= 8) break;
    }
    requirements = fallback;
  }
  if (!requirements.length) {
    const skillText = finalSkills.slice(0, 3).join('、') || keywords.slice(0, 2).join('、') || `${title || '目标岗位'}相关`;
    requirements = [`具备${skillText}相关经验或学习基础，沟通表达清晰，工作认真负责`];
  }

  return {
    title: title || '未命名岗位',
    company: company || '目标公司',
    location: location || '',
    salary: salary || '',
    keywords,
    responsibilities: uniq(responsibilities).slice(0, 6),
    requirements: uniq(requirements).slice(0, 8),
    skills: finalSkills,
  };
}

function profileHaystack(profile) {
  const p = profile || emptyProfile();
  const parts = [p.basic.name, p.basic.title, p.basic.location, p.basic.summary, ...(p.skills || [])];
  for (const field of p.customFields || []) {
    parts.push(field && field.label, field && field.value);
  }
  for (const it of p.items || []) {
    parts.push(it.type, it.title, it.org, it.role, ...(it.bullets || []), ...(it.tags || []));
  }
  return parts.map(str).join('\n');
}

function textHas(profile, keyword) {
  return containsToken(profileHaystack(profile), keyword);
}

function jobKeywordsOf(job) {
  if (!job) return [];
  const parsed = job.parsed || {};
  return uniq([...(parsed.skills || []), ...(parsed.keywords || [])]);
}

/* ================================================================== */
/* 模拟 AI：简历                                                        */
/* ================================================================== */
const SECTION_HEADERS = {
  basic: ['个人情况', '基本信息', '个人信息', '个人资料', '个人基本情况', '基本情况', '个人基本信息'],
  education: ['教育背景', '教育经历', '教育'],
  experience: ['工作经历', '工作经验', '实习经历', '实习经验', '工作/实习经历', '职业经历'],
  project: ['项目经历', '项目经验', '项目'],
  skills: ['专业技能', '技能', '技能特长', '技术栈', '个人技能'],
  summary: ['个人简介', '自我评价', '个人总结', '个人优势', '自我介绍', '个人概述', '关于我', '求职意向'],
};

const HEADER_FIELD_ALIASES = {
  name: ['姓名', '名字', 'name'],
  title: ['求职意向', '意向岗位', '目标岗位', '应聘岗位', '应聘职位', '期望岗位', '期望职位', '求职岗位', '求职方向', '目标职位', '应聘方向', '求职目标', '目标职业'],
  email: ['邮箱', '电子邮箱', '邮件', 'email', 'e-mail'],
  phone: ['电话', '手机', '手机号', '联系电话', '移动电话', 'phone', 'tel'],
  location: ['现居', '现居地', '居住地', '所在城市', '所在地', '所在地区', '城市', '地址', '当前城市'],
  summary: ['个人简介', '自我评价', '个人优势', '个人总结', '自我介绍', '个人概述', '关于我', '个人评价', 'summary'],
};

function normalizeHeaderLabel(label) {
  return String(label || '').replace(/\s+/g, '').replace(/[:：]/g, '').toLowerCase();
}

function mapHeaderField(label) {
  const n = normalizeHeaderLabel(label);
  for (const [field, aliases] of Object.entries(HEADER_FIELD_ALIASES)) {
    if (aliases.some((alias) => alias.toLowerCase() === n)) return field;
  }
  return '';
}

function parseLabelValueLine(line) {
  const cleaned = str(line).replace(/^[-*•·●▪◦◆■□➢➤✓✔]+\s*/, '').trim();
  if (!cleaned || !/[：:]/.test(cleaned)) return [];
  const re = /(?:^|[\s|｜;；·,，]+)([A-Za-z\u4e00-\u9fa5][A-Za-z0-9\u4e00-\u9fa5/（）()_\-+.]{0,15})\s*[:：]/g;
  const matches = [...cleaned.matchAll(re)];
  if (!matches.length) return [];
  const pairs = [];
  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    const label = String(m[1] || '').trim();
    if (!label || /^https?$/i.test(label)) continue;
    const start = (m.index || 0) + m[0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : cleaned.length;
    const value = cleaned.slice(start, end).trim().replace(/^[：:]\s*/, '').replace(/[；;|｜,，]+$/, '').trim();
    if (label && value) pairs.push({ label, value });
  }
  return pairs;
}

function extractHeaderFields(lines) {
  const basic = {};
  const customFields = [];
  const summaryLines = [];
  for (const rawLine of lines) {
    const line = str(rawLine).trim();
    if (!line) continue;
    const pairs = parseLabelValueLine(line);
    if (!pairs.length) continue;
    for (const pair of pairs) {
      const field = mapHeaderField(pair.label);
      if (field === 'summary') {
        if (pair.value) summaryLines.push(pair.value);
        continue;
      }
      if (field) {
        if (!basic[field]) basic[field] = pair.value;
        continue;
      }
      if (pair.label && pair.value) customFields.push({ label: pair.label, value: pair.value });
    }
  }
  return { basic, customFields, summaryLines };
}

const DATE_RANGE_RE = /((?:19|20)\d{2}\s*[.\-/年]?\s*\d{0,2}\s*月?)\s*[-–—~至]+\s*((?:19|20)\d{2}\s*[.\-/年]?\s*\d{0,2}\s*月?|至今|现在|present|Present)/;

function matchSectionHeader(line) {
  const cleaned = line.replace(/^[#*■◆●【\[]+/, '').replace(/[】\]]*[:：]?\s*$/, '').replace(/\s+/g, '');
  for (const [key, names] of Object.entries(SECTION_HEADERS)) {
    if (names.includes(cleaned)) return key;
  }
  return null;
}

function cleanDate(s) {
  return str(s).replace(/\s+/g, '').replace(/[年月]/g, '.').replace(/\.$/, '').replace(/present|Present/, '至今');
}

function cleanBullet(line) {
  return str(line).replace(/^[-•·*–—●■◆▪]+\s*/, '').replace(/^\d+[.、)）]\s*/, '').trim();
}

function structureResumeText(text, layout, extractSkills) {
  const parsed = parseResumeLocal({
    text: str(text),
    layout: layout && typeof layout === 'object' && Array.isArray(layout.lines) ? layout : undefined,
    extractSkills: typeof extractSkills === 'function' ? extractSkills : findSkillsInText,
  });
  return normalizeProfile(parsed.profile);
}

function resumeStructure(payload) {
  const text = str(payload && payload.text).trim();
  const layout = payload && payload.layout && typeof payload.layout === 'object' && Array.isArray(payload.layout.lines) ? payload.layout : undefined;
  const parsed = parseResumeLocal({ text, layout, extractSkills: findSkillsInText });
  return { profile: normalizeProfile(parsed.profile), warnings: parsed.warnings || [] };
}

function optimizeResume(payload) {
  const p = normalizeProfile(payload && payload.profile);
  const mode = payload && payload.mode === 'aggressive' ? 'aggressive' : 'conservative';
  const job = payload && payload.job ? payload.job : null;
  const aggressive = mode === 'aggressive';
  const content = clone(p);
  const changes = [];
  const jobKeywords = jobKeywordsOf(job);
  const matchedExisting = jobKeywords.filter((k) => textHas(p, k));

  // 1. 摘要
  const beforeSummary = p.basic.summary || '';
  let afterSummary = beforeSummary
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/[ \t]+/g, ' '))
    .filter(Boolean)
    .join('\n');
  const highlight = (matchedExisting.length ? matchedExisting : p.skills).slice(0, 4);
  if (!afterSummary) {
    afterSummary = `${p.basic.name || '候选人'}，${p.basic.title || '求职者'}${p.basic.location ? `，现居${p.basic.location}` : ''}。`
      + (p.skills.length ? `掌握 ${p.skills.slice(0, 4).join('、')} 等技能。` : '')
      + '[建议补充：用 1-2 句话说明核心优势与目标岗位的匹配点。]';
  } else {
    let base = afterSummary.replace(/[。.\s]+$/, '');
    if (aggressive && highlight.length) {
      base += `。核心优势：${highlight.join('、')}`;
    }
    base += aggressive
      ? '。[建议补充：补充一项与目标岗位最相关的量化成果。]'
      : '。[建议补充：核对摘要中的技能与成果是否与经历条目一致。]';
    afterSummary = base;
  }
  if (afterSummary !== beforeSummary) {
    content.basic.summary = afterSummary;
    changes.push({
      section: 'summary',
      before: beforeSummary,
      after: afterSummary,
      reason: beforeSummary
        ? (aggressive ? '在原有事实基础上突出核心优势，并提示补充量化成果（不新增虚构经历）' : '规范摘要表述并提示核对事实，保持内容真实')
        : '经历库尚无摘要，根据现有基本信息生成摘要草稿',
    });
  }

  // 2. 技能
  const beforeSkills = p.skills.slice();
  let nextSkills = beforeSkills.slice();
  if (jobKeywords.length) {
    const matched = nextSkills.filter((s) => jobKeywords.some((k) => sameToken(s, k)));
    const rest = nextSkills.filter((s) => !matched.includes(s));
    nextSkills = [...matched, ...rest];
  }
  if (aggressive && jobKeywords.length) {
    const gaps = jobKeywords.filter((k) => !textHas(p, k)).slice(0, 3);
    if (gaps.length) nextSkills.push(`[建议补充：${gaps.join(' / ')}]`);
  }
  if (nextSkills.join('|') !== beforeSkills.join('|')) {
    content.skills = nextSkills;
    changes.push({
      section: 'skills',
      before: beforeSkills.join('、'),
      after: nextSkills.join('、'),
      reason: jobKeywords.length
        ? '将与目标岗位相关的技能前置，缺失关键词仅以「建议补充」标注，不虚构技能'
        : '整理技能顺序并去重',
    });
  }

  // 3. 经历条目
  const sortItems = (items) => {
    if (aggressive && jobKeywords.length) {
      const scoreOf = (it) => jobKeywords.filter((k) => containsToken(`${it.title} ${it.org} ${it.role} ${(it.bullets || []).join(' ')} ${(it.tags || []).join(' ')}`, k)).length;
      return items.map((it, idx) => ({ it, idx, s: scoreOf(it) }))
        .sort((a, b) => (b.s - a.s) || (a.idx - b.idx))
        .map((x) => x.it);
    }
    return items;
  };
  const beforeOrder = content.items.map((it) => it.title || it.org || '未命名经历').join(' → ');
  const sortedItems = sortItems(content.items);
  const afterOrder = sortedItems.map((it) => it.title || it.org || '未命名经历').join(' → ');
  if (beforeOrder !== afterOrder) {
    content.items = sortedItems;
    changes.push({ section: 'items', before: beforeOrder, after: afterOrder, reason: '按与目标岗位的相关度调整经历顺序，突出最匹配的项目' });
  }
  for (let i = 0; i < content.items.length; i += 1) {
    const item = content.items[i];
    const beforeBullets = item.bullets.slice();
    if (!beforeBullets.length) continue;
    const afterBullets = beforeBullets.map((b) => {
      let next = b.trim().replace(/\s+/g, ' ');
      if (!/[。；;.!?！？]$/.test(next)) next += '。';
      if (aggressive && !/\d/.test(next)) next += '（[建议补充：补充量化数据，如规模、效率提升或最终结果]）';
      return next;
    });
    if (afterBullets.join('\n') !== beforeBullets.join('\n')) {
      item.bullets = afterBullets;
      changes.push({
        section: `items·${item.title || item.org || `条目${i + 1}`}`,
        before: beforeBullets.map((b, idx) => `${idx + 1}. ${b}`).join('\n'),
        after: afterBullets.map((b, idx) => `${idx + 1}. ${b}`).join('\n'),
        reason: aggressive ? '保留原有事实，规范要点格式并标注可补充的量化信息' : '规范要点格式（补全句末标点），事实不变',
      });
    }
  }
  if (!content.items.length) {
    changes.push({
      section: 'items',
      before: '',
      after: '[建议补充：在经历库添加一段工作/项目经历，写清职责与成果]',
      reason: '经历库暂无经历条目，优化只给出补充提示，不编造经历',
    });
  }

  const name = `${p.basic.name || '我的'}简历 · ${aggressive ? '策略优化版' : '保守优化版'}`;
  return { name, content, changes };
}

function tailorResume(payload) {
  const p = normalizeProfile(payload && payload.profile);
  const job = (payload && payload.job) || {};
  const jobKeywords = jobKeywordsOf(job);
  const target = [job.company, job.title].filter(Boolean).join(' · ') || '目标岗位';
  const content = clone(p);
  const changes = [];

  const matched = jobKeywords.filter((k) => textHas(p, k));
  const gaps = jobKeywords.filter((k) => !textHas(p, k)).slice(0, 3);
  const beforeSummary = p.basic.summary || '';
  const original = beforeSummary.replace(/^求职目标[:：][^。]*。?/, '').trim();
  let afterSummary = `求职目标：${target}。`;
  if (payload?.mode === 'aggressive' && job.title) {
    const highlight = matched.slice(0, 5).join('、') || p.skills.slice(0, 4).join('、') || '既有项目与实习';
    afterSummary += `围绕${job.title}岗位核心要求，重点突出${highlight}等方面的实战经验。`;
  } else if (matched.length) {
    afterSummary += `重点匹配技能：${matched.slice(0, 5).join('、')}。`;
  }
  if (original) afterSummary += /[。.!?！？]$/.test(original) ? original : `${original}。`;
  if (gaps.length) afterSummary += ` [建议补充：${gaps.join('、')}]`;
  content.basic.summary = afterSummary;
  changes.push({
    section: 'summary',
    before: beforeSummary,
    after: afterSummary,
    reason: `针对「${job.title || '目标岗位'}」调整求职摘要，仅使用已有事实并标注待补充项`,
  });

  const beforeSkills = p.skills.slice();
  const matchedSkills = beforeSkills.filter((s) => jobKeywords.some((k) => sameToken(s, k)));
  const rest = beforeSkills.filter((s) => !matchedSkills.includes(s));
  const nextSkills = [...matchedSkills, ...rest];
  if (nextSkills.join('|') !== beforeSkills.join('|')) {
    content.skills = nextSkills;
    changes.push({
      section: 'skills',
      before: beforeSkills.join('、'),
      after: nextSkills.join('、'),
      reason: '把与目标岗位直接相关的技能前置，提升筛选命中率',
    });
  }

  if (gaps.length) {
    changes.push({
      section: 'suggestions',
      before: '',
      after: `[建议补充] 岗位提到的 ${gaps.join('、')} 在经历库中未体现；如确有相关经历，请补充真实案例`,
      reason: '不编造经历，仅提示与岗位的差距项',
    });
  }

  const scoreOf = (it) => jobKeywords.filter((k) => containsToken(`${it.title} ${it.org} ${it.role} ${(it.bullets || []).join(' ')} ${(it.tags || []).join(' ')}`, k)).length;
  const beforeOrder = content.items.map((it) => it.title || it.org || '未命名经历').join(' → ');
  const sorted = content.items.map((it, idx) => ({ it, idx, s: scoreOf(it) }))
    .sort((a, b) => (b.s - a.s) || (a.idx - b.idx))
    .map((x) => x.it);
  const afterOrder = sorted.map((it) => it.title || it.org || '未命名经历').join(' → ');
  if (beforeOrder !== afterOrder) {
    content.items = sorted;
    changes.push({ section: 'items', before: beforeOrder, after: afterOrder, reason: '按与岗位关键词的相关度排列经历，把最相关的项目放在前面' });
  }

  for (let i = 0; i < content.items.length; i += 1) {
    const item = content.items[i];
    const beforeBullets = item.bullets.slice();
    if (!beforeBullets.length) continue;
    const afterBullets = beforeBullets.map((b) => {
      let next = b.trim();
      if (!/[。；;.!?！？]$/.test(next)) next += '。';
      return next;
    });
    if (afterBullets.join('\n') !== beforeBullets.join('\n')) {
      item.bullets = afterBullets;
      changes.push({
        section: `items·${item.title || item.org || `条目${i + 1}`}`,
        before: beforeBullets.map((b, idx) => `${idx + 1}. ${b}`).join('\n'),
        after: afterBullets.map((b, idx) => `${idx + 1}. ${b}`).join('\n'),
        reason: '规范要点格式，保持原有事实与数据不变',
      });
    }
  }

  const name = ['定制简历', job.title].filter(Boolean).join(' · ') + (job.company ? `（${job.company}）` : '');
  return { name: name.slice(0, 100), content, changes };
}

/* ================================================================== */
/* 模拟 AI：岗位                                                        */
/* ================================================================== */
function jobParse(payload) {
  return { fields: parseJobFields(payload && payload.text) };
}

function jobAnalyze(payload) {
  const job = (payload && payload.job) || {};
  const p = normalizeProfile(payload && payload.profile);
  const parsed = normalizeParsed(job.parsed);
  const keywords = uniq([...(parsed.skills || []), ...(parsed.keywords || [])]);
  const matched = keywords.filter((k) => textHas(p, k));
  const gaps = keywords.filter((k) => !textHas(p, k));
  const coverage = keywords.length ? matched.length / keywords.length : 0.5;
  const hasNumbers = (p.items || []).some((it) => (it.bullets || []).some((b) => /\d/.test(b)));
  let score = 60 + Math.round(coverage * 24) + (p.basic.summary ? 3 : 0) + (hasNumbers ? 3 : 0) + ((p.items || []).length >= 2 ? 2 : 0);
  score = clamp(score, 60, 90);
  const suggestions = [];
  if (gaps.length) suggestions.push(`补充或强化与「${gaps.slice(0, 3).join('、')}」相关的真实经历或技能说明`);
  if (!matchesJobTitle(p, job)) suggestions.push(`在摘要中明确写出应聘「${job.title || '目标岗位'}」的意愿与匹配点`);
  if (!hasNumbers) suggestions.push('在经历要点中补充量化成果（如效率提升比例、用户规模）');
  if ((p.items || []).length < 2) suggestions.push('补充 1-2 段项目或工作经历，让简历更有说服力');
  suggestions.push('可点击「生成定制简历」，把岗位关键词前置到技能与摘要中');
  const summary = matched.length
    ? `整体匹配度${score >= 80 ? '较高' : '中等'}：已匹配 ${matched.length}/${keywords.length || matched.length} 个关键词（${matched.slice(0, 5).join('、')}）${gaps.length ? `，差距主要在 ${gaps.slice(0, 3).join('、')}` : '，关键词覆盖较完整'}。`
    : '简历中暂未体现岗位关键词，建议先补充经历库或使用定制简历突出相关经验。';
  return {
    analysis: {
      score,
      matched,
      gaps,
      suggestions: uniq(suggestions).slice(0, 5),
      summary,
      updatedAt: nowIso(),
    },
  };
}

function matchesJobTitle(p, job) {
  const title = str(job && job.title);
  if (!title) return false;
  const hay = `${p.basic.title} ${p.basic.summary} ${p.items.map((it) => it.title + it.role).join(' ')}`;
  return containsToken(hay, title) || truncate(title, 4).split('').some((c) => /[\u4e00-\u9fa5]/.test(c) && hay.includes(c));
}

function jobGreeting(payload) {
  const job = (payload && payload.job) || {};
  const p = normalizeProfile(payload && payload.profile);
  const name = p.basic.name || '我';
  const title = job.title || '该岗位';
  const company = job.company || '贵公司';
  const matched = jobKeywordsOf(job).filter((k) => textHas(p, k)).slice(0, 3);
  const skills = matched.length ? matched : p.skills.slice(0, 3);
  const sentences = [];
  sentences.push(`您好！我是${name}，看到${company}正在招聘${title}，非常感兴趣。`);
  if (p.items.length) {
    const first = p.items.find((it) => it.type !== 'education') || p.items[0];
    const org = first.org || first.title || '过往经历';
    sentences.push(`我曾在${org}担任${first.role || first.title || '相关岗位'}，积累了一定的实操经验。`);
  }
  sentences.push(skills.length
    ? `我具备 ${skills.join('、')} 等相关能力，与岗位要求比较匹配。`
    : `我有较强的学习能力，能较快上手${title}的工作内容。`);
  sentences.push('附件是我的简历，期待有机会和您进一步沟通，谢谢！');
  const text = sentences.slice(0, 5).join('');
  const tips = [
    '开头用一句话说明姓名与应聘岗位，让对方快速知道你的来意',
    '中间用 1-2 个真实技能或项目亮点证明匹配，避免空泛形容词',
    '结尾明确表达希望进一步沟通的意愿，并提醒对方查看简历',
  ];
  return { text, tips };
}

/* ================================================================== */
/* 模拟 AI：模拟面试                                                    */
/* ================================================================== */
function interviewStart(payload) {
  const job = (payload && payload.job) || null;
  const resumeRaw = (payload && payload.resume) || {};
  const resume = normalizeProfile(resumeRaw.content || resumeRaw);
  const style = (payload && payload.style) || 'standard';
  const round = (payload && payload.round) || '综合';
  const requested = Number(payload && payload.count) || (style === 'stress' ? 6 : 5);
  const count = clamp(Math.round(requested), 4, 8);
  const questions = [];

  const company = job && job.company ? job.company : '';
  const title = job && job.title ? job.title : '';
  const opening = job
    ? `你好，欢迎参加${company || '我们公司'}「${title || '目标岗位'}」岗位的${round}模拟面试。请先用 1 分钟做个自我介绍，重点讲讲你的经历以及与这个岗位的匹配点。`
    : `你好，欢迎参加本次${round}模拟面试。请先用 1 分钟做个自我介绍，重点讲讲你的经历、优势和求职方向。`;
  questions.push({ text: opening, kind: 'opening' });

  const items = resume.items.filter((it) => it.type !== 'education');
  for (const item of items.slice(0, 2)) {
    const label = item.title || item.role || item.org || '这段经历';
    const org = item.org && item.org !== label ? `（${item.org}）` : '';
    const bulletLead = item.bullets && item.bullets[0] ? `你提到「${truncate(item.bullets[0], 26)}」，` : '';
    const q = item.type === 'project'
      ? `请具体讲讲${label}${org}这个项目：${bulletLead}你个人负责哪部分？遇到的最大困难是什么，最后结果如何？`
      : `在${label}${org}的经历中，${bulletLead}你承担了哪些核心职责？哪一项成果最能代表你的能力？`;
    questions.push({ text: q, kind: 'resume' });
  }
  if (!items.length && resume.basic.summary) {
    questions.push({ text: `你的简历摘要提到「${truncate(resume.basic.summary, 30)}」，请举一个具体例子来证明这一点。`, kind: 'resume' });
  }

  if (job) {
    const parsed = normalizeParsed(job.parsed);
    const kw = (parsed.skills.length ? parsed.skills : parsed.keywords).slice(0, 3);
    questions.push({
      text: `结合${company || '我们公司'}「${title || '该岗位'}」的要求，你认为自己在 ${kw.length ? kw.join('、') : '岗位核心能力'} 方面最匹配的地方是什么？能用一个具体例子说明吗？`,
      kind: 'job',
    });
    if (parsed.responsibilities.length) {
      questions.push({
        text: `岗位职责中提到「${truncate(parsed.responsibilities[0], 42)}」。如果入职后由你负责这部分工作，你会如何入手？`,
        kind: 'job',
      });
    }
  }

  questions.push({
    text: style === 'stress'
      ? '说一个你过去没有做好的项目或决定。当时具体出了什么问题，你承担了什么责任，后来又是怎么补救的？'
      : '请分享一次你在团队中推动事情落地的经历：当时背景是什么，你采取了哪些行动，最后结果怎样？',
    kind: 'behavior',
  });

  questions.push({
    text: job
      ? `针对「${title || '该岗位'}」日常工作中常见的一个难点，请结合你的经验讲讲你的分析思路和解决过程。`
      : '请讲一个你解决过的最具挑战的问题，说明你的分析思路、具体做法和最终结果。',
    kind: 'technical',
  });

  if (style === 'stress' && questions.length < count) {
    questions.push({
      text: `你的经历里有一些与「${title || '该岗位'}」并不直接相关的地方，我们为什么要录用你，而不是背景更匹配的候选人？`,
      kind: 'behavior',
    });
  }

  const fallbackPool = [
    { text: '你未来 3 年的职业规划是什么？为什么选择这个方向？', kind: 'behavior' },
    { text: '你如何评价自己的优势与不足？能举一个改进不足的具体例子吗？', kind: 'behavior' },
    { text: '如果同时接到多个紧急任务，你会如何排定优先级？', kind: 'behavior' },
    { text: '你平时如何学习新技能？最近学过什么，并应用到了工作中？', kind: 'behavior' },
    { text: '请分享一次你和同事或跨团队协作中出现分歧的经历，你是如何推动达成一致的？', kind: 'behavior' },
    { text: '过去一年里你最有成就感的一件事是什么？你在其中起到了什么作用？', kind: 'behavior' },
    { text: '如果入职后发现实际工作内容与预期有偏差，你会怎么处理和沟通？', kind: 'behavior' },
    { text: '你如何面对工作中的压力和截止时间？请举一个具体的例子。', kind: 'behavior' },
    { text: '关于我们公司或这个岗位，你有什么想问我的吗？可以提 1-2 个你关心的问题。', kind: 'reverse' },
  ];
  let poolIdx = 0;
  while (questions.length < count && poolIdx < fallbackPool.length) {
    questions.push(fallbackPool[poolIdx]);
    poolIdx += 1;
  }

  return { questions: questions.slice(0, count) };
}

/* ================================================================== */
/* P0 两段式评分 + 可核对报告（demo 版，与服务端 p0-score/p0-report 规则一致） */
/* 借鉴 Light-Interview (Apache-2.0) 缺分拒收/显式 0 保留、Interview Master (MIT) 证据定位 */
/* ================================================================== */
const DEMO_P0_PROMPT_VERSION = 'p0-score-1';
const DEMO_P0_DIMS = ['content', 'structure', 'evidence', 'depth', 'clarity'];
const DEMO_P0_DIM_LABELS = {
  content: '内容相关性',
  structure: '逻辑结构',
  evidence: '数据与证据',
  depth: '思考深度',
  clarity: '表达清晰度',
};
const DEMO_P0_GREETINGS = new Set([
  '你好', '您好', '嗨', 'hi', 'hello', '哈喽', '在吗', '嗯', '恩', '哦', '噢', '啊', '额', '呃',
  '好', '好的', '行', '可以', '谢谢', '多谢', '辛苦了', '早上好', '下午好', '晚上好',
  'ok', 'okay', '收到', '明白', '知道了', '哈', '呵呵', '在', '来了',
]);
const DEMO_P0_REFUSALS = [
  '不知道', '不清楚', '不太清楚', '没做过', '没有做过', '没经验', '没有经验', '不会', '不太会',
  '不了解', '不太了解', '没了解', '没准备', '没有准备', '没想过', '没想好', '没什么',
  '随便', '都行', '没考虑过', '说不好', '没有相关经验', '没接触过', '答不上来',
];
const DEMO_P0_B_ANSWER =
  '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。具体技术细节我记不太清了，反正体验提升挺明显的。';
const DEMO_P0_C_ANSWER =
  '上份实习我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%；我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底；上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%，日咨询约 2000 次；代价是长尾问题命中率降了约 3 个百分点，所以保留人工入口。';

function demoP0Normalize(text) {
  return String(text == null ? '' : text)
    .replace(/\r\n?/g, '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/[.,!?;:'"“”‘’、。，！？；：…—\-_~·`@#$%^&*()（）【】\[\]{}<>《》|\\/]/g, '')
    .toLowerCase();
}

function demoP0IsInvalidAnswer(answer) {
  const norm = demoP0Normalize(answer);
  if (!norm) return { invalid: true, reason: 'empty' };
  if (DEMO_P0_GREETINGS.has(norm)) return { invalid: true, reason: 'greeting' };
  if (/^(.)\1+$/u.test(norm)) {
    return { invalid: true, reason: DEMO_P0_GREETINGS.has(norm[0]) ? 'greeting' : 'empty' };
  }
  let residual = norm;
  let hasRefusal = false;
  for (const p of DEMO_P0_REFUSALS) {
    if (residual.includes(p)) {
      hasRefusal = true;
      residual = residual.split(p).join('');
    }
  }
  if (hasRefusal) {
    const rest = residual.replace(/[我你呢啊吧了呀哦嗯的这那个就是都也还]/g, '');
    if (rest.length <= 2) return { invalid: true, reason: 'refusal' };
  }
  if (norm.length <= 4) return { invalid: true, reason: 'empty' };
  return { invalid: false, reason: null };
}

function demoP0EvidenceFor(answer, quote) {
  const ans = typeof answer === 'string' ? answer : '';
  if (!ans) return null;
  const rawQuote = typeof quote === 'string' ? quote : '';
  if (!rawQuote.trim()) return null;
  const candidates = [rawQuote.trim()];
  if (rawQuote !== rawQuote.trim()) candidates.push(rawQuote);
  for (let q of candidates) {
    if (!q) continue;
    if (q.length > 60) q = q.slice(0, 60);
    const start = ans.indexOf(q);
    if (start >= 0) return { quote: q, start, end: start + q.length };
  }
  return null;
}

function demoP0ScanNumbers(text) {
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
    const prevIsDelim = start === 0 || /[\n。；;：:，,、\s（(]/.test(prev);
    const nextIsDelim = /[.、)）]/.test(next);
    if (prevIsDelim && nextIsDelim && !raw.includes('.') && !raw.includes('%')) continue;
    out.push({ token: raw.replace('％', '%'), start, end });
  }
  return out;
}

function demoP0SanitizeImproved(improved, answer) {
  const text = String(improved == null ? '' : improved);
  if (!text) return '';
  const ansTokens = new Set(demoP0ScanNumbers(answer).map((x) => x.token));
  const matches = demoP0ScanNumbers(text);
  let out = text;
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const m = matches[i];
    if (!ansTokens.has(m.token)) out = `${out.slice(0, m.start)}【请补充：真实数据】${out.slice(m.end)}`;
  }
  return out;
}

function demoP0CoverageStatus(raw) {
  if (typeof raw === 'boolean') return raw ? 'covered' : 'missing';
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!s) return 'not_assessed';
  if (/not.?assess|未考察|未评估|未测试/.test(s)) return 'not_assessed';
  if (/partial|部分/.test(s)) return 'partial';
  if (/miss|not.?cover|uncovered|未覆盖|缺失|缺少|未体现|无证据|缺/.test(s) || s === 'no' || s === 'false') return 'missing';
  if (/cover|met|已覆盖|覆盖|满足|具备|有证据/.test(s) || s === 'yes' || s === 'true') return 'covered';
  return 'not_assessed';
}

function demoP0ValidateCoverage(rawCoverage, answer) {
  const list = Array.isArray(rawCoverage) ? rawCoverage : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    let requirement = '';
    let rawStatus = '';
    let rawQuote = '';
    let note = '';
    let rawEvidence = [];
    if (typeof item === 'string') requirement = item;
    else if (item && typeof item === 'object') {
      requirement = item.requirement ?? item.name ?? item.text ?? '';
      rawStatus = item.status ?? item.result ?? '';
      rawQuote = typeof item.quote === 'string' ? item.quote : '';
      note = str(item.note);
      rawEvidence = Array.isArray(item.evidence) ? item.evidence : [];
    }
    requirement = str(requirement).slice(0, 120);
    if (!requirement) continue;
    const key = requirement.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const evidence = [];
    const seenEv = new Set();
    const pushEv = (rawQ) => {
      const q = typeof rawQ === 'string' ? rawQ : rawQ && typeof rawQ === 'object' ? rawQ.quote ?? rawQ.text ?? '' : '';
      const ev = demoP0EvidenceFor(answer, q);
      if (!ev) return;
      const k = `${ev.start}:${ev.end}:${ev.quote}`;
      if (seenEv.has(k)) return;
      seenEv.add(k);
      evidence.push(ev);
    };
    if (rawQuote) pushEv(rawQuote);
    for (const e of rawEvidence) pushEv(e);
    const entry = { requirement, status: demoP0CoverageStatus(rawStatus) };
    if (evidence.length) {
      entry.quote = evidence[0].quote;
      entry.evidence = evidence;
    }
    if (note) entry.note = truncate(note, 200);
    out.push(entry);
  }
  return out.slice(0, 20);
}

function demoP0ValidityLabel(reason) {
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

function demoP0Meta() {
  return {
    source: 'demo',
    model: null,
    promptVersion: DEMO_P0_PROMPT_VERSION,
    evaluatedAt: nowIso(),
    attempts: 1,
  };
}

function demoP0InvalidFeedback(reason) {
  switch (reason) {
    case 'greeting':
      return '未有效作答：仅包含寒暄或语气词，没有可评估的回答内容，本题不计分。面试中可先给出思路或可迁移经验。';
    case 'refusal':
      return '未有效作答：回答为拒答或“不知道”，没有提供可评估内容，本题不计分。面试中可先给出思路或可迁移经验。';
    case 'off_topic':
      return '未有效作答：回答与题目无关或缺少实质内容，本题不计分。面试中可先给出思路或可迁移经验。';
    case 'skipped':
      return '已跳过本题，不计分。';
    default:
      return '未有效作答：回答缺少实质内容，本题不计分。面试中可先给出思路或可迁移经验。';
  }
}

function demoP0InvalidEvaluation(reason, answer, source = 'rule') {
  const r = str(reason) || 'empty';
  const feedback = demoP0InvalidFeedback(r);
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
    validity: { source: source || (r === 'skipped' ? 'skip' : 'rule'), invalid: true, reason: r, label: demoP0ValidityLabel(r) },
    meta: demoP0Meta(),
    retryable: false,
  };
}

function demoP0SkippedEvaluation() {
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
    validity: { source: 'skip', invalid: true, reason: 'skipped', label: '已跳过' },
    meta: demoP0Meta(),
    retryable: false,
  };
}

function demoP0ScoringFailedEvaluation(errors, rawResponse) {
  const errList = Array.isArray(errors) ? errors.map(String) : [];
  let rawStr;
  if (rawResponse !== undefined && rawResponse !== null) {
    try {
      rawStr = typeof rawResponse === 'string' ? rawResponse : JSON.stringify(rawResponse);
    } catch {
      rawStr = String(rawResponse);
    }
    rawStr = rawStr.slice(0, 4000);
  }
  const meta = demoP0Meta();
  meta.errorCode = errList[0] || 'SCORING_FAILED';
  meta.errors = errList;
  if (rawStr !== undefined) meta.rawResponse = rawStr;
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
    validity: { source: 'model', invalid: false, reason: 'scoring_failed', label: '评分失败（待评价）' },
    meta,
    retryable: true,
  };
}

function demoP0ValidateEvaluation(raw, answer) {
  const ans = typeof answer === 'string' ? answer : '';
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    const errors = ['EVALUATION_FORMAT_ERROR'];
    return { ok: false, status: 'scoring_failed', errors, evaluation: demoP0ScoringFailedEvaluation(errors, raw) };
  }
  const v = raw.validity && typeof raw.validity === 'object' ? raw.validity : {};
  if (v.invalid === true || v.status === 'invalid_answer' || raw.validity === 'invalid_answer' || raw.status === 'invalid_answer') {
    const reason = typeof v.reason === 'string' && v.reason ? v.reason : 'off_topic';
    return { ok: true, status: 'invalid_answer', errors: [], evaluation: demoP0InvalidEvaluation(reason, ans, 'model') };
  }
  const errors = [];
  const scoreRaw = raw.score;
  if (!(typeof scoreRaw === 'number' && Number.isFinite(scoreRaw))) {
    errors.push(scoreRaw === undefined || scoreRaw === null ? 'EVALUATION_FIELD_MISSING:score' : 'EVALUATION_FIELD_NOT_NUMBER:score');
  } else if (scoreRaw < 0 || scoreRaw > 100) {
    errors.push('EVALUATION_OUT_OF_RANGE:score');
  }
  const dimsRaw = raw.dimensions && typeof raw.dimensions === 'object' && !Array.isArray(raw.dimensions) ? raw.dimensions : null;
  const dimensions = {};
  for (const k of DEMO_P0_DIMS) {
    const dv = dimsRaw ? dimsRaw[k] : undefined;
    if (!(typeof dv === 'number' && Number.isFinite(dv))) {
      errors.push(dv === undefined || dv === null ? `EVALUATION_FIELD_MISSING:dimensions.${k}` : `EVALUATION_FIELD_NOT_NUMBER:dimensions.${k}`);
    } else if (dv < 0 || dv > 100) {
      errors.push(`EVALUATION_OUT_OF_RANGE:dimensions.${k}`);
    } else {
      dimensions[k] = Math.round(dv);
    }
  }
  if (errors.length) {
    return { ok: false, status: 'scoring_failed', errors, evaluation: demoP0ScoringFailedEvaluation(errors, raw) };
  }
  const score = Math.round(scoreRaw);
  let feedback = str(raw.feedback || raw.comment || raw.summary);
  if (!feedback) feedback = `本题得分 ${score} 分，建议结合点评继续完善回答的结构与证据。`;
  const summary = str(raw.summary) || feedback;
  const toStringList = (value, fallback) => {
    const list = Array.isArray(value)
      ? value.map((x) => (typeof x === 'string' ? x.trim() : str(x && (x.text || x.content)))).filter(Boolean).slice(0, 5)
      : [];
    return list.length ? list : fallback;
  };
  const strengths = toStringList(raw.strengths || raw.advantages, [
    score >= 75 ? '回答整体较为完整，能够正面回应问题' : '能够正面回应问题，表达态度积极',
  ]);
  const improvements = toStringList(raw.improvements || raw.suggestions || raw.gaps, [
    '建议用 STAR 结构补充具体行动和可量化结果，并突出个人贡献。',
  ]);
  let improvedAnswer = str(raw.improvedAnswer || raw.betterAnswer || raw.improved_answer);
  if (!improvedAnswer) {
    improvedAnswer = '建议按 STAR 结构重新组织回答：先交代背景与目标，再分点说明你个人的关键行动与取舍，最后用可量化的结果和复盘收获收尾。';
  }
  improvedAnswer = demoP0SanitizeImproved(improvedAnswer, ans);
  const evidence = [];
  const seenEv = new Set();
  const pushEv = (candidate) => {
    const ev = demoP0EvidenceFor(ans, candidate);
    if (!ev) return;
    const key = `${ev.start}:${ev.end}:${ev.quote}`;
    if (seenEv.has(key)) return;
    seenEv.add(key);
    evidence.push(ev);
  };
  if (Array.isArray(raw.evidence)) {
    for (const e of raw.evidence) pushEv(typeof e === 'string' ? e : e && (e.quote ?? e.text));
  }
  for (const key of ['quotedPhrase', 'quote', 'quoted']) {
    const q = raw[key];
    if (typeof q === 'string') pushEv(q);
    else if (q && typeof q === 'object' && typeof q.text === 'string') pushEv(q.text);
  }
  if (!evidence.length && ans.trim()) {
    const trimmed = ans.trim();
    pushEv(trimmed.slice(0, Math.min(28, trimmed.length)));
  }
  const evidenceList = evidence.slice(0, 8);
  const quote = evidenceList.length
    ? { text: evidenceList[0].quote, start: evidenceList[0].start, end: evidenceList[0].end }
    : null;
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
      coverage: demoP0ValidateCoverage(raw.coverage, ans),
      validity: { source: 'model', invalid: false, reason: 'valid', label: '有效作答' },
      meta: demoP0Meta(),
      retryable: false,
    },
  };
}

function demoP0StatusOf(evaluation) {
  if (!evaluation || typeof evaluation !== 'object') return null;
  if (typeof evaluation.status === 'string' && ['scored', 'invalid_answer', 'not_assessed', 'skipped', 'scoring_failed'].includes(evaluation.status)) {
    return evaluation.status;
  }
  if (evaluation.score !== null && evaluation.score !== undefined && evaluation.score !== '' && Number.isFinite(Number(evaluation.score))) {
    return 'scored';
  }
  return 'not_assessed';
}

// ---- 演示后端：追问“无新信息”判定（与 packages/interview/p0-memory.mjs 的 extractNewInfo 同口径） ----
const DEMO_GENERIC_PHRASES = [
  '记不太清', '记不清', '不太清楚', '不太了解', '很多', '一些', '一下', '这个', '那个', '我们', '自己', '个人',
  '负责', '优化', '效果', '很好', '不错', '用户', '反馈', '领导', '认可', '项目', '做过', '做了', '具体',
  '技术', '细节', '反正', '体验', '提升', '明显', '客服', '产品', '工作', '事情', '内容', '方面', '然后',
  '就是', '比较', '非常', '参与', '帮助', '完成', '进行', '通过', '以及', '同时', '但是', '因为', '所以',
  '如果', '可以', '能够', '没有', '不是', '而是', '主要', '大概', '可能', '应该', '需要', '觉得', '认为',
  '感觉', '其实', '只是', '还是', '已经', '现在', '之前', '以后', '当时', '最后', '首先', '其次', '总之',
  '整体', '部分', '相关', '有关', '这些', '那些', '什么', '怎么', '为什么', '如何', '哪些', '多少', '是否',
  '有没有', '一个', '关于', '对于', '以及', '或者', '并且', '不过', '虽然', '而且', '的话', '来说', '方面',
];
const DEMO_GENERIC_EN = new Set([
  'ai', 'pm', 'the', 'and', 'to', 'of', 'in', 'for', 'with', 'is', 'a', 'an', 'it', 'on', 'at', 'by', 'as',
  'be', 'or', 'from', 'this', 'that', 'we', 'i', 'my', 'me', 'our', 'was', 'were', 'are', 'do', 'did', 'so',
]);
const DEMO_STOP_CHARS = new Set(
  '我你他她它的了是在过有也都就还和与及等很挺再先把被让给对从到向为以于而但或且之其这那哪谁几多大小上下中内外前后里时年月日天次个些点种样做去来说看想要会能可应该需得着吗呢吧啊呀嘛哦嗯按先'.split('')
);

function demoNormalizeForNovelty(text) {
  return String(text == null ? '' : text)
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function demoExtractNumbers(text) {
  const matches = String(text == null ? '' : text).match(/\d+(?:\.\d+)?%?/g) || [];
  return [...new Set(matches)];
}

function demoExtractTerms(text) {
  const raw = String(text == null ? '' : text).toLowerCase();
  const terms = [];
  const push = (t) => {
    const v = String(t || '').trim();
    if (v.length >= 2 && !terms.includes(v)) terms.push(v);
  };
  for (const m of raw.match(/[a-z][a-z0-9+#._-]{1,}/g) || []) {
    if (!DEMO_GENERIC_EN.has(m)) push(m);
  }
  let residual = raw.replace(/[a-z0-9+#._-]+/g, ' ');
  for (const phrase of DEMO_GENERIC_PHRASES) residual = residual.split(phrase).join(' ');
  residual = residual.replace(/[^\u4e00-\u9fa5]+/g, ' ');
  for (const chunk of residual.split(/\s+/)) {
    const c = chunk.trim();
    if (c.length < 2) continue;
    if (c.length === 2) {
      if (![...c].every((ch) => DEMO_STOP_CHARS.has(ch))) push(c);
      continue;
    }
    for (let i = 0; i < c.length - 1; i += 1) {
      const bigram = c.slice(i, i + 2);
      if ([...bigram].every((ch) => DEMO_STOP_CHARS.has(ch))) continue;
      push(bigram);
    }
  }
  return terms;
}

function demoExtractNewInfo(previousAnswer = '', answer = '') {
  const prev = str(previousAnswer);
  const cur = str(answer);
  if (!cur) return { hasNewInfo: false, newTerms: [], newNumbers: [] };
  const prevNorm = demoNormalizeForNovelty(prev);
  const curNorm = demoNormalizeForNovelty(cur);
  const prevLower = prev.toLowerCase();
  if (!curNorm) return { hasNewInfo: false, newTerms: [], newNumbers: [] };
  if (!prevNorm) return { hasNewInfo: true, newTerms: demoExtractTerms(cur).slice(0, 20), newNumbers: demoExtractNumbers(cur).slice(0, 20) };
  if (curNorm === prevNorm || (prevNorm && prevNorm.includes(curNorm))) {
    return { hasNewInfo: false, newTerms: [], newNumbers: [] };
  }
  const prevNumbers = new Set(demoExtractNumbers(prev));
  const newNumbers = demoExtractNumbers(cur).filter((n) => !prevNumbers.has(n));
  const newTerms = demoExtractTerms(cur).filter((t) => !prevLower.includes(t) && !prevNorm.includes(t));
  return { hasNewInfo: newNumbers.length > 0 || newTerms.length > 0, newTerms: newTerms.slice(0, 20), newNumbers: newNumbers.slice(0, 20) };
}

function demoCompetencyForQuestion(q) {
  const o = q && typeof q === 'object' ? q : {};
  if (str(o.competency)) return str(o.competency).slice(0, 80);
  const kind = str(o.kind);
  if (kind === 'opening') return '自我表达';
  if (kind === 'resume') return '经历复盘';
  if (kind === 'job') return '岗位理解';
  if (kind === 'behavior') return '行为面试';
  if (kind === 'technical') return '专业技能';
  if (kind === 'reverse') return '反问';
  const text = str(o.text);
  if (/自我介绍|介绍一下你/.test(text)) return '自我表达';
  if (/项目经历|这段经历|简历/.test(text)) return '经历复盘';
  if (/为什么应聘|岗位理解|匹配|职业规划/.test(text)) return '岗位理解';
  if (/sql|算法|代码|指标|拆解|实验|prd|框架|原理|实现/i.test(text)) return '专业技能';
  return '综合能力';
}

function demoP0Aggregate(questions) {
  const list = Array.isArray(questions) ? questions.filter((q) => q && typeof q === 'object') : [];
  const total = list.length;
  const planned = list.filter((q) => !q.isFollowUp).length;
  let answered = 0;
  let scored = 0;
  let invalid = 0;
  let skipped = 0;
  let pending = 0;
  let notAssessed = 0;
  let scoreSum = 0;
  const dimSums = Object.fromEntries(DEMO_P0_DIMS.map((k) => [k, 0]));
  for (const q of list) {
    if (!q.answeredAt) continue;
    answered += 1;
    const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : null;
    const status = q.skipped ? 'skipped' : ev ? demoP0StatusOf(ev) : 'not_assessed';
    if (status === 'scored') {
      scored += 1;
      const s = clamp(Math.round(Number(ev.score) || 0), 0, 100);
      scoreSum += s;
      for (const k of DEMO_P0_DIMS) {
        const raw = ev.dimensions && typeof ev.dimensions === 'object' ? ev.dimensions[k] : undefined;
        const n = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
        dimSums[k] += Number.isFinite(n) ? clamp(Math.round(n), 0, 100) : s;
      }
    } else if (status === 'invalid_answer') invalid += 1;
    else if (status === 'skipped') skipped += 1;
    else if (status === 'scoring_failed') pending += 1;
    else notAssessed += 1;
  }
  const valid = scored + pending + notAssessed;
  const completion = {
    total,
    planned,
    answered,
    valid,
    scored,
    invalid,
    skipped,
    pending,
    notAssessed,
    completionRate: Math.round((answered / Math.max(1, total)) * 100),
  };
  let performance;
  if (scored > 0) {
    const dimensions = {};
    for (const k of DEMO_P0_DIMS) dimensions[k] = Math.round(dimSums[k] / scored);
    performance = {
      scoredCount: scored,
      overallScore: Math.round(scoreSum / scored),
      dimensions,
      excludedCount: answered - scored,
      basis: 'scored_only',
    };
  } else {
    performance = {
      scoredCount: 0,
      overallScore: null,
      dimensions: null,
      excludedCount: answered,
      basis: 'scored_only',
    };
  }
  return { completion, performance };
}

function demoP0AggregateCoverage(perQuestion, answersById) {
  const map = new Map();
  for (const pq of perQuestion) {
    const answer = answersById.get(pq.questionId) || '';
    for (const c of Array.isArray(pq.coverage) ? pq.coverage : []) {
      const req = str(c && c.requirement);
      if (!req) continue;
      let entry = map.get(req);
      if (!entry) {
        entry = { requirement: req, statuses: [], evidenceRefs: [] };
        map.set(req, entry);
      }
      entry.statuses.push((c && c.status) || 'not_assessed');
      const rawEvs = [];
      if (c && Array.isArray(c.evidence)) rawEvs.push(...c.evidence);
      if (c && c.quote) rawEvs.push(c.quote);
      for (const raw of rawEvs) {
        const q = typeof raw === 'string' ? raw : raw && typeof raw === 'object' ? raw.quote ?? raw.text ?? '' : '';
        const ev = demoP0EvidenceFor(answer, q);
        if (!ev) continue;
        if (!entry.evidenceRefs.some((r) => r.questionId === pq.questionId && r.quote === ev.quote && r.start === ev.start && r.end === ev.end)) {
          entry.evidenceRefs.push({ questionId: pq.questionId, quote: ev.quote, start: ev.start, end: ev.end });
        }
      }
    }
  }
  const out = [];
  for (const entry of map.values()) {
    const uniq = new Set(entry.statuses);
    let status;
    if (uniq.has('covered') && (uniq.has('missing') || uniq.has('partial'))) status = 'partial';
    else if (uniq.has('covered')) status = 'covered';
    else if (uniq.has('partial')) status = 'partial';
    else if (uniq.has('missing')) status = 'missing';
    else status = 'not_assessed';
    out.push({ requirement: entry.requirement, status, evidenceRefs: entry.evidenceRefs });
  }
  return out;
}

function demoP0BuildReport({ questions = [], reverses = [], style = 'standard' } = {}) {
  void style;
  const list = Array.isArray(questions) ? questions.filter((q) => q && typeof q === 'object') : [];
  const answered = list.filter((q) => q.answeredAt);
  const agg = demoP0Aggregate(list);
  const answersById = new Map();
  const perQuestion = answered.map((q) => {
    const ev = q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : {};
    const answer = str(q.answer);
    if (q.id) answersById.set(q.id, answer);
    const status = q.skipped ? 'skipped' : q.evaluation ? demoP0StatusOf(q.evaluation) : 'not_assessed';
    const evidence = [];
    const seenEv = new Set();
    const pushEv = (candidate) => {
      const evItem = demoP0EvidenceFor(answer, candidate);
      if (!evItem) return;
      const key = `${evItem.start}:${evItem.end}:${evItem.quote}`;
      if (seenEv.has(key)) return;
      seenEv.add(key);
      evidence.push(evItem);
    };
    if (Array.isArray(ev.evidence)) {
      for (const e of ev.evidence) pushEv(typeof e === 'string' ? e : e && (e.quote ?? e.text));
    }
    if (!evidence.length) {
      for (const key of ['quotedPhrase', 'quote', 'quoted']) {
        const qv = ev[key];
        if (typeof qv === 'string') pushEv(qv);
        else if (qv && typeof qv === 'object' && typeof qv.text === 'string') pushEv(qv.text);
      }
    }
    const quote = evidence.length ? { text: evidence[0].quote, start: evidence[0].start, end: evidence[0].end } : null;
    const scored = status === 'scored';
    return {
      questionId: q.id || null,
      rootQuestionId: q.rootId || q.id || null,
      index: Number.isInteger(q.index) ? q.index : 0,
      questionText: str(q.text),
      kind: q.kind || 'behavior',
      competency: str(q.competency),
      status,
      score: scored ? clamp(Math.round(Number(ev.score) || 0), 0, 100) : null,
      dimensions: scored && ev.dimensions && typeof ev.dimensions === 'object' ? ev.dimensions : null,
      answerExcerpt: truncate(answer, 120),
      evidence,
      quote,
      coverage: Array.isArray(ev.coverage) ? ev.coverage : [],
      feedback: str(ev.feedback),
      strengths: Array.isArray(ev.strengths) ? ev.strengths.map(str).filter(Boolean) : [],
      improvements: Array.isArray(ev.improvements) ? ev.improvements.map(str).filter(Boolean) : [],
      improvedAnswer: str(ev.improvedAnswer),
      followUpDecision: q.followUpDecision || null,
    };
  });
  const coverage = demoP0AggregateCoverage(perQuestion, answersById);
  const reverseItems = Array.isArray(reverses) ? reverses : reverses && Array.isArray(reverses.items) ? reverses.items : [];
  const reverseSummary = {
    count: reverseItems.length,
    intents: reverseItems.reduce((m, it) => {
      const k = it && typeof it.intent === 'string' ? it.intent : 'other';
      m[k] = (m[k] || 0) + 1;
      return m;
    }, {}),
  };

  const scoredList = [];
  let invalid = 0;
  let skipped = 0;
  let pending = 0;
  let notAssessed = 0;
  for (const pq of perQuestion) {
    if (pq.status === 'scored') {
      scoredList.push({ text: pq.questionText || '面试题', score: pq.score, feedback: pq.feedback, strengths: pq.strengths, improvements: pq.improvements });
    } else if (pq.status === 'invalid_answer') invalid += 1;
    else if (pq.status === 'skipped') skipped += 1;
    else if (pq.status === 'scoring_failed') pending += 1;
    else notAssessed += 1;
  }
  const overall = agg.performance.overallScore;
  let summary = '';
  let strengths = [];
  let weaknesses = [];
  let suggestions = [];
  let nextPractice = [];
  if (!answered.length) {
    summary = '本次面试没有已作答的题目，暂时无法生成评估报告。';
    strengths = ['暂无已作答题目的表现记录'];
    weaknesses = ['尚未完成任何题目的作答'];
    suggestions = ['先完成至少 1 道题的作答，再结束面试生成报告。'];
    nextPractice = ['从自我介绍开始完成一道模拟题。', '挑一段真实项目经历，用 STAR 结构完整讲一次。'];
  } else if (!scoredList.length) {
    const parts = [];
    if (invalid) parts.push(`未有效作答 ${invalid} 题`);
    if (skipped) parts.push(`跳过 ${skipped} 题`);
    if (pending) parts.push(`待评价 ${pending} 题`);
    if (notAssessed) parts.push(`未评估 ${notAssessed} 题`);
    summary = `本次模拟面试共作答 ${answered.length} 题，其中${parts.join('、') || '暂无有效作答'}；暂无有效且已评分的题目，表现分留空。`;
    strengths = pending ? ['已作答的题目已保存，可在重评后查看表现'] : ['已如实记录本场完成度与作答内容'];
    weaknesses = invalid
      ? ['部分题目未有效作答，不计入表现均分']
      : pending
        ? [`有 ${pending} 题待评价，可重评后再查看表现`]
        : ['本场暂无有效且已评分的题目'];
    suggestions = [invalid ? '先给出解题思路、相关经验或坦诚说明不熟悉的部分，避免只回复寒暄或“不知道”。' : '完成至少 1 道有效作答后再结束面试，可获得表现分与五维反馈。'];
    if (pending) suggestions.push('对待评价题目点击重评，或检查模型返回后再生成报告。');
    nextPractice = answered.map((q) => truncate(str(q.text), 90)).filter(Boolean).slice(0, 4);
    while (nextPractice.length < 2) {
      nextPractice.push(nextPractice.length ? '挑一段真实项目经历，用 STAR 结构完整讲一次。' : '准备一段 1 分钟自我介绍，突出与目标岗位最相关的两段经历。');
    }
  } else {
    const desc = [...scoredList].sort((a, b) => b.score - a.score);
    const asc = [...scoredList].sort((a, b) => a.score - b.score);
    const dims = agg.performance.dimensions;
    const sortedDims = DEMO_P0_DIMS.slice().sort((a, b) => dims[b] - dims[a]);
    const topDim = sortedDims[0];
    const lowDim = sortedDims[sortedDims.length - 1];
    const excluded = answered.length - scoredList.length;
    summary = `本次模拟面试共作答 ${answered.length} 题，其中有效且已评分 ${scoredList.length} 题${excluded > 0 ? `（另有 ${excluded} 题不计入表现分）` : ''}，综合得分 ${overall} 分。${DEMO_P0_DIM_LABELS[topDim]}表现相对突出（${dims[topDim]} 分），${DEMO_P0_DIM_LABELS[lowDim]}还有提升空间（${dims[lowDim]} 分）。${asc[0].score < 75 ? `建议优先复练「${truncate(asc[0].text, 40)}」。` : '整体表现稳定，可以继续通过复练打磨细节。'}`;
    strengths = desc
      .slice(0, 2)
      .map((x) => `「${truncate(x.text, 40)}」：${truncate(str(x.feedback || (Array.isArray(x.strengths) ? x.strengths.join('；') : '')), 70)}`)
      .filter((x) => x.length > 3);
    if (!strengths.length) strengths = ['能够完成面试作答，态度积极'];
    weaknesses = asc
      .slice(0, 2)
      .map((x) => `「${truncate(x.text, 40)}」（${x.score} 分）：${truncate(str((Array.isArray(x.improvements) && x.improvements[0]) || x.feedback), 70)}`)
      .filter((x) => x.length > 3);
    if (!weaknesses.length) weaknesses = ['部分题目的证据与结构还可以更完整'];
    suggestions = [
      '用 STAR 结构组织回答：先给结论，再讲背景、你的行动和量化结果，控制在 1.5-2 分钟。',
      '为每个项目准备 1-2 个可量化的结果数据（规模、比例、耗时），并说明统计口径。',
      `重点提升${DEMO_P0_DIM_LABELS[lowDim]}：对应低分题重新写出要点提纲并口头复述。`,
      '回答中明确区分团队成果与个人贡献，突出“我”的关键动作与取舍。',
    ];
    nextPractice = asc.map((x) => truncate(x.text, 90)).filter(Boolean).slice(0, 4);
    if (nextPractice.length < 2) nextPractice.push('准备一段 1 分钟自我介绍，突出与目标岗位最相关的两段经历。');
  }

  return {
    version: 'p0-2',
    legacy: false,
    overallScore: overall,
    dimensions: agg.performance.dimensions,
    summary,
    strengths,
    weaknesses,
    suggestions,
    nextPractice,
    completion: agg.completion,
    performance: agg.performance,
    coverage,
    perQuestion,
    reverseSummary,
    generatedAt: nowIso(),
  };
}

function evalDimensions(score, flags) {
  const { hasNumber, structCount, hasExample, len } = flags;
  return {
    content: clamp(score + (hasExample ? 2 : -3), 55, 95),
    structure: clamp(score + (structCount > 0 ? 2 : -4), 55, 95),
    evidence: clamp(score + (hasNumber ? 3 : -5), 55, 95),
    depth: clamp(score + (len >= 100 ? 2 : -3), 55, 95),
    clarity: clamp(score + (len >= 20 && len <= 420 ? 2 : 0), 55, 95),
  };
}

function answerStats(answer) {
  const text = str(answer).trim();
  const len = text.length;
  const hasNumber = /\d/.test(text);
  const structWords = ['首先', '其次', '然后', '最后', '第一', '第二', '第三', '一方面', '另一方面', '背景', '目标', '行动', '结果', '总结', 'star'];
  const lower = text.toLowerCase();
  const structCount = structWords.filter((w) => lower.includes(w)).length;
  const hasExample = /例如|比如|项目|经历|当时|案例|具体|场景/.test(text);
  return { text, len, hasNumber, structCount, hasExample };
}

function pickQuote(answer) {
  const text = str(answer).trim();
  const sentences = text.split(/[。！？!?\n；;]/).map((s) => s.trim()).filter((s) => s.length >= 4);
  const withNum = sentences.find((s) => /\d/.test(s));
  const chosen = withNum || sentences[0] || text;
  return chosen.slice(0, 28);
}

function hashText(s) {
  let h = 0;
  const t = str(s);
  for (let i = 0; i < t.length; i += 1) {
    h = (h * 31 + t.charCodeAt(i)) >>> 0;
  }
  return h;
}

function buildEvaluation(questionText, answer, style) {
  void questionText;
  const text = str(answer);
  const triggerMatch = text.match(/【P0:(缺分|越界|非数字|超时|零分|离题)】/);
  const trigger = triggerMatch ? triggerMatch[1] : null;
  const validDims = { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 };
  if (trigger === '超时') {
    return { evaluation: demoP0ScoringFailedEvaluation(['AI_TIMEOUT'], '{"error":"AI_TIMEOUT"}'), followUp: null };
  }
  if (trigger === '缺分') {
    return {
      evaluation: demoP0ValidateEvaluation({ dimensions: validDims, feedback: '模拟缺分响应：缺少 score 字段。' }, text).evaluation,
      followUp: null,
    };
  }
  if (trigger === '越界') {
    return {
      evaluation: demoP0ValidateEvaluation({ score: 140, dimensions: validDims, feedback: '模拟越界响应：score=140。' }, text).evaluation,
      followUp: null,
    };
  }
  if (trigger === '非数字') {
    return {
      evaluation: demoP0ValidateEvaluation({ score: 'abc', dimensions: validDims, feedback: '模拟非数字响应：score="abc"。' }, text).evaluation,
      followUp: null,
    };
  }
  if (trigger === '离题') {
    return {
      evaluation: demoP0ValidateEvaluation({ validity: { source: 'model', invalid: true, reason: 'off_topic', label: '离题' } }, text).evaluation,
      followUp: null,
    };
  }
  // 第一段：规则闸门（寒暄/空泛/拒答 → invalid_answer，不评分、不追问）
  const gate = demoP0IsInvalidAnswer(text);
  if (gate.invalid) {
    return { evaluation: demoP0InvalidEvaluation(gate.reason, text, 'rule'), followUp: null };
  }
  if (trigger === '零分') {
    const res = demoP0ValidateEvaluation(
      {
        score: 0,
        dimensions: { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 },
        feedback: '显式 0 分：本题未提供可评分的内容，分数保持 0 分。',
        strengths: [],
        improvements: ['建议补充与题目相关的真实经历、行动和结果。'],
        improvedAnswer: '建议先补充与题目相关的真实经历、行动和结果，再重新作答。',
        quotedPhrase: '【P0:零分】',
        evidence: [{ quote: '【P0:零分】' }],
        coverage: [],
      },
      text
    );
    return { evaluation: res.evaluation, followUp: null };
  }
  // B：空泛回答 → 低分 + 引用原话指出缺失证据 + 1 条针对性追问
  if (
    text === DEMO_P0_B_ANSWER ||
    (/我负责过一个\s*AI\s*客服项目/.test(text) && /做了很多优化/.test(text) && !/58%|76%|31%|22%|2000/.test(text))
  ) {
    const res = demoP0ValidateEvaluation(
      {
        score: 42,
        dimensions: { content: 48, structure: 40, evidence: 25, depth: 32, clarity: 55 },
        feedback:
          '你提到「做了很多优化」「效果很好」，但没有说明具体优化了哪些环节、优化前后的基线和指标，也缺少你个人的关键动作与可验证结果。',
        strengths: ['能正面回应项目经历', '表达了结果导向的意愿'],
        improvements: [
          '补充具体动作：你具体改了哪些环节、如何取舍',
          '补充基线与结果指标，例如【请补充：真实指标】',
          '说明你个人的贡献与可验证证据',
        ],
        improvedAnswer:
          '可以按“结论—背景—行动—结果—复盘”补充：你提到「做了很多优化」，请说清具体改了哪些环节、优化前后的基线和结果指标，以及你个人的关键动作和取舍（例如【请补充：真实指标】）。',
        evidence: [{ quote: '做了很多优化' }],
        quotedPhrase: '做了很多优化',
        coverage: [
          { requirement: '具体行动与优化环节', status: 'missing', quote: '' },
          { requirement: '可量化结果与基线', status: 'missing', quote: '' },
        ],
      },
      text
    );
    return { evaluation: res.evaluation, followUp: '你提到「做了很多优化」，能具体说说你改了哪些环节，以及优化前后的指标变化吗？' };
  }
  // C：有证据回答 → 高分 + 引用具体证据 + 不强制追问
  if (text === DEMO_P0_C_ANSWER || (/AI\s*客服知识库问答改版/.test(text) && /58%/.test(text) && /76%/.test(text))) {
    const res = demoP0ValidateEvaluation(
      {
        score: 82,
        dimensions: { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 },
        feedback:
          '回答引用了「Top1 命中率 58%→76%」「人工转接率 31%→22%」等具体证据，清楚交代了动作、基线、结果与代价；建议补充 76% 的样本口径与个人贡献边界。',
        strengths: ['用基线与结果指标说明效果', '主动说明代价与人工兜底', '结构清晰、动作具体'],
        improvements: ['补充统计口径与样本量', '明确个人负责的环节与团队分工'],
        improvedAnswer:
          '可保留你已有的数字：原来全量检索 12 篇文档、Top1 命中率 58%；你按 5 类意图识别只召回 3 篇，上线两周 Top1 命中率 58%→76%、人工转接率 31%→22%，日咨询约 2000 次；代价是长尾命中率下降约 3 个百分点，因此保留人工入口。建议再补充 76% 的统计口径与个人贡献边界。',
        evidence: [{ quote: 'Top1 命中率 58%→76%' }, { quote: '人工转接率 31%→22%' }],
        quotedPhrase: 'Top1 命中率 58%→76%',
        coverage: [
          { requirement: '发现用户问题', status: 'covered', quote: 'AI 客服知识库问答改版' },
          { requirement: '判断是否用 AI / 方案动作', status: 'covered', quote: '按高频问题分 5 类做意图识别' },
          { requirement: '指标验证效果', status: 'covered', quote: 'Top1 命中率 58%→76%' },
          { requirement: '代价与护栏', status: 'covered', quote: '保留人工转接兜底' },
        ],
      },
      text
    );
    return { evaluation: res.evaluation, followUp: null };
  }

  // 其他有效回答：沿用旧启发式（60-90 确定性），输出完整新结构
  const q = answerStats(text);
  let base = 60;
  if (q.len >= 30) base += 4;
  if (q.len >= 60) base += 5;
  if (q.len >= 100) base += 5;
  if (q.len >= 160) base += 3;
  if (q.hasNumber) base += 5;
  base += Math.min(8, q.structCount * 3);
  if (q.hasExample) base += 3;
  if (q.len < 15) base = Math.min(base, 64);
  if (style === 'stress') base -= 1;
  if (style === 'gentle') base += 1;
  base += (hashText(`${questionText}|${q.text}`) % 5) - 2;
  const score = clamp(Math.round(base), 60, 90);
  const dimensions = evalDimensions(score, q);
  const quotedPhrase = pickQuote(q.text);

  const feedback = `回答共 ${q.len} 字，${q.len < 30 ? '偏简短，信息量不足' : q.len >= 100 ? '内容比较完整' : '基本完整'}；${q.hasNumber ? '包含数字/量化信息' : '缺少量化的结果数据'}；${q.structCount > 0 ? '表达有一定结构' : '结构可以更有条理'}。`;

  const strengths = [];
  if (q.len >= 60) strengths.push('回答信息量较充分，覆盖了问题的核心');
  if (q.hasNumber) strengths.push('能用数字或结果说明成果，更有说服力');
  if (q.structCount > 0) strengths.push('表达有条理，面试官容易跟随');
  if (q.hasExample) strengths.push('结合了具体经历或场景，不是空谈');
  if (!strengths.length) strengths.push('正面回应了问题，没有回避');
  if (strengths.length < 2) strengths.push('态度积极，表达自然');

  const improvements = [];
  if (!q.hasNumber) improvements.push('补充量化结果（如效率提升 30%、覆盖 3 个模块），让成果更可信');
  if (q.structCount === 0) improvements.push('用「背景—行动—结果」结构组织回答，先给结论');
  if (q.len < 40) improvements.push('回答控制在 60-120 字，补充关键细节');
  if (!q.hasExample) improvements.push('加入一个具体案例或场景，避免只讲抽象观点');
  if (/团队|我们/.test(q.text) && !/我(负责|主导|推动|设计|实现|完成|承担)/.test(q.text)) {
    improvements.push('明确区分团队成果与个人贡献，多用「我负责…」');
  }
  if (improvements.length < 2) improvements.push('结尾用一句话总结核心优势，给面试官留下记忆点');
  if (improvements.length < 2) improvements.push('结合目标岗位要求，把回答落到「所以我很适合这个岗位」');

  const improvedAnswer = `建议围绕你的原话「${quotedPhrase}」这样组织：1）结论先行：一句话直接回答问题；2）展开细节：补充你当时的角色、采取的具体做法；3）结果收尾：${q.hasNumber ? '你已提到数据，可再补充对比基线（优化前 vs 优化后）' : '[建议补充具体数字与结果，如规模、比例、耗时变化]'}；4）回扣岗位：说明这段经历如何帮助你胜任目标岗位。`;

  let followUp = null;
  if (q.len < 25) {
    followUp = '能再具体一点吗？请结合一个真实例子说明，并讲清楚你个人在其中做了什么。';
  } else if (!q.hasNumber) {
    followUp = `你提到「${quotedPhrase}」，其中有可以量化的结果吗？比如规模、效率提升或最终产出。`;
  } else if (style === 'stress' && q.len < 120) {
    followUp = '听起来比较顺利。过程中有没有遇到反对意见或失败？你当时具体是怎么处理的？';
  }

  const res = demoP0ValidateEvaluation(
    {
      score,
      dimensions,
      feedback,
      summary: feedback,
      strengths: uniq(strengths).slice(0, 3),
      improvements: uniq(improvements).slice(0, 3),
      improvedAnswer,
      quotedPhrase,
      evidence: [{ quote: quotedPhrase }],
      coverage: [],
    },
    text
  );
  return { evaluation: res.evaluation, followUp };
}

function interviewEvaluate(payload) {
  const question = (payload && payload.question) || {};
  const qText = typeof question === 'string' ? question : str(question.text);
  return buildEvaluation(qText, (payload && payload.answer) || '', (payload && payload.style) || 'standard');
}

function interviewNext(payload) {
  const planned = Array.isArray(payload && payload.planned) ? payload.planned : [];
  const history = Array.isArray(payload && payload.history) ? payload.history : [];
  const asked = new Set();
  const norm = (t) => str(t).replace(/\s+/g, '').toLowerCase();
  for (const h of history) {
    if (h && (h.question || h.text)) asked.add(norm(h.question || h.text));
  }
  const q = payload && payload.question;
  if (q) {
    const t = typeof q === 'string' ? q : (q.text || q.question);
    if (t) asked.add(norm(t));
  }
  const normalized = planned.map((item) => {
    if (typeof item === 'string') return { text: item, kind: 'behavior' };
    if (item && typeof item === 'object') return { text: str(item.text || item.question), kind: str(item.kind) || 'behavior' };
    return null;
  }).filter((item) => item && item.text);
  if (normalized.length) {
    const next = normalized.find((item) => !asked.has(norm(item.text)));
    return { question: next ? { text: next.text, kind: next.kind } : null };
  }
  const bank = [
    { text: '你未来 3 年的职业规划是什么？为什么选择这个方向？', kind: 'behavior' },
    { text: '你如何评价自己的优势与不足？能举一个改进不足的具体例子吗？', kind: 'behavior' },
    { text: '如果同时接到多个紧急任务，你会如何排定优先级？', kind: 'behavior' },
    { text: '你平时如何学习新技能？最近学过什么，并应用到了工作中？', kind: 'behavior' },
  ];
  const remaining = bank.find((item) => !asked.has(norm(item.text)));
  return { question: remaining || null };
}

function interviewReverse(payload) {
  const job = (payload && payload.job) || null;
  const question = str(payload && payload.question).trim();
  const title = (job && job.title) || '这个岗位';
  const company = (job && job.company) || '团队';
  const parsed = normalizeParsed(job && job.parsed);
  const skill = parsed.skills[0] || parsed.keywords[0] || '核心能力';
  if (/薪|待遇|工资|package|五险/i.test(question)) {
    return { answer: `关于薪资，${company}${title}通常会结合候选人经验与面试表现综合评估。建议先了解岗位薪酬区间，在 HR 环节坦诚说明你的期望，同时把成长空间、福利与工作内容一并考虑。` };
  }
  if (/团队|文化|氛围|同事/.test(question)) {
    return { answer: `${company}的团队通常围绕业务目标协作，重视${skill}等能力的沉淀与分享。你可以在反问时进一步了解团队规模、上下游协作方式和日常沟通节奏。` };
  }
  if (/加班|作息|工作强度|压力|996/.test(question)) {
    return { answer: '面试中不建议直接质问加班情况，可以换成「团队通常的项目节奏是怎样的？」或「这个岗位最忙的阶段通常是哪些时候？」，既能了解真实强度也更得体。' };
  }
  if (/发展|成长|晋升|培训|学习/.test(question)) {
    return { answer: `可以这样问：「${title}入职后 3-6 个月最希望候选人达成什么目标？」这能帮你判断岗位预期、成长空间与考核标准。` };
  }
  if (/流程|结果|通知|多久|后续|几轮/.test(question)) {
    return { answer: '可以礼貌确认后续安排：「请问接下来的面试流程和大致的反馈时间节点是怎样的？」多数团队会给出 1-2 周内的反馈周期，如果没有消息可以在约定时间后礼貌跟进。' };
  }
  if (/要求|匹配|背景|不足|差距/.test(question)) {
    return { answer: `回答时可以结合真实经历说明你与「${title}」的匹配点，不夸大不编造；如果确有差距，坦诚说明你正在如何补足，并给出已经开始的行动。` };
  }
  if (/业务|产品|方向|挑战|目标/.test(question)) {
    return { answer: `可以问：「这个岗位目前最需要解决的核心问题是什么？团队今年最看重的目标是什么？」这既体现你对${title}的思考，也方便你判断岗位是否合适。` };
  }
  return { answer: `这是个不错的反问。建议围绕「${title}」的职责与期望来提问，例如：「这个岗位目前最需要解决的核心问题是什么？」或「团队如何评估新成员前三个月的表现？」既能体现思考，也方便你判断是否合适。` };
}

const DIMENSION_LABELS = {
  content: '内容完整度',
  structure: '结构逻辑',
  evidence: '论据支撑',
  depth: '思考深度',
  clarity: '表达清晰度',
};

function interviewReport(payload) {
  const questions = Array.isArray(payload && payload.questions) ? payload.questions : [];
  const answered = questions.filter((q) => q && q.evaluation && (q.answeredAt || q.answer));
  const list = answered.length ? answered : questions;
  const report = demoP0BuildReport({ questions: list, reverses: (payload && (payload.reverses || payload.reverse)) || [], style: (payload && payload.style) || "standard" });
  return { report };
}

function detectTopic(text) {
  const s = str(text);
  if (/项目|上线|落地|重构|开发|实现|系统|架构/.test(s)) return '项目经历';
  if (/技术|算法|原理|性能|并发|框架|数据库|代码|组件/.test(s)) return '专业能力';
  if (/团队|协作|冲突|沟通|管理|带领|合作/.test(s)) return '团队协作';
  if (/为什么|职业规划|离职|优缺点|自我|抗压|动机/.test(s)) return '求职动机';
  if (/产品|业务|运营|用户|增长|数据|指标/.test(s)) return '业务理解';
  return '综合素质';
}

function cleanQuestionText(q) {
  return str(q)
    .replace(/^(?:问|面试官|Q|q|问题| interviewer)\s*[:：]\s*/i, '')
    .replace(/^\d+[.、)）]\s*/, '')
    .trim();
}

function reviewExtract(payload) {
  const transcript = str(payload && payload.transcript).replace(/\r\n?/g, '\n').trim();
  if (!transcript) return { items: [] };
  const lines = transcript.split('\n').map((l) => l.trim()).filter(Boolean);
  const qRe = /^(?:问|面试官|Q|q|问题)\s*[:：]\s*(.*)$/;
  const aRe = /^(?:答|候选人|我|A|a|回答)\s*[:：]\s*(.*)$/;
  const items = [];
  let cur = null;
  let sawMarker = false;
  for (const line of lines) {
    const qm = line.match(qRe);
    const am = line.match(aRe);
    if (qm) {
      sawMarker = true;
      if (cur && (cur.question || cur.answer)) items.push(cur);
      cur = { question: qm[1].trim(), answer: '', topic: '' };
    } else if (am) {
      sawMarker = true;
      if (!cur) cur = { question: '', answer: '', topic: '' };
      const part = am[1].trim();
      if (part) cur.answer = cur.answer ? `${cur.answer} ${part}` : part;
    } else if (cur) {
      if (cur.answer) cur.answer += ` ${line}`;
      else cur.question = cur.question ? `${cur.question} ${line}` : line;
    } else {
      cur = { question: line, answer: '', topic: '' };
    }
  }
  if (cur && (cur.question || cur.answer)) items.push(cur);

  const hasAnswers = items.some((it) => it.answer && it.question);
  if (!sawMarker || !hasAnswers) {
    items.length = 0;
    const paragraphs = transcript.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
    if (paragraphs.length >= 2 && paragraphs.length % 2 === 0) {
      for (let i = 0; i < paragraphs.length; i += 2) {
        items.push({ question: cleanQuestionText(paragraphs[i]), answer: paragraphs[i + 1], topic: '' });
      }
    } else if (lines.length >= 2) {
      for (let i = 0; i < lines.length; i += 2) {
        items.push({ question: cleanQuestionText(lines[i]), answer: lines[i + 1] || '', topic: '' });
      }
    } else {
      items.push({ question: truncate(transcript, 40), answer: transcript, topic: '' });
    }
  }

  const cleaned = items
    .map((it) => ({
      question: cleanQuestionText(it.question),
      answer: str(it.answer).trim(),
      topic: detectTopic(`${it.question} ${it.answer}`),
    }))
    .filter((it) => it.question || it.answer);
  return { items: cleaned };
}

function reviewAnalyze(payload) {
  const items = Array.isArray(payload && payload.items) ? payload.items : [];
  const dims = ['content', 'structure', 'evidence', 'depth', 'clarity'];
  const analyzedItems = [];
  const dimTotals = { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 };
  let dimCount = 0;
  for (const it of items) {
    const question = str(it && it.question);
    const answer = str(it && it.answer);
    const topic = str(it && it.topic) || detectTopic(`${question} ${answer}`);
    const stats = answerStats(answer);
    let base = 60;
    if (stats.len >= 30) base += 4;
    if (stats.len >= 60) base += 5;
    if (stats.len >= 100) base += 5;
    if (stats.hasNumber) base += 5;
    base += Math.min(8, stats.structCount * 3);
    if (stats.hasExample) base += 3;
    if (stats.len < 15) base = Math.min(base, 64);
    base += (hashText(`${question}|${answer}`) % 5) - 2;
    const score = clamp(Math.round(base), 60, 90);
    const dimensions = evalDimensions(score, stats);
    for (const d of dims) dimTotals[d] += dimensions[d];
    dimCount += 1;
    const quoted = pickQuote(answer);
    const feedback = `回答 ${stats.len} 字，${stats.len < 30 ? '内容偏短，建议展开细节' : stats.len >= 100 ? '内容比较充实' : '长度适中'}；${stats.hasNumber ? '有数据支撑' : '缺少量化数据'}；${stats.structCount > 0 ? '结构清晰' : '建议用「背景—行动—结果」组织'}。亮点：「${quoted}」。`;
    const improvedAnswer = `围绕「${quoted}」：1）先给结论，直接回答问题；2）补充背景与你个人的具体行动；3）${stats.hasNumber ? '保留已有数据，并补充优化前后的对比' : '[建议补充具体数字与结果]'}；4）最后总结收获与复盘。`;
    analyzedItems.push({ question, answer, topic, score, feedback, improvedAnswer });
  }

  const avgDims = {};
  for (const d of dims) avgDims[d] = dimCount ? Math.round(dimTotals[d] / dimCount) : 0;
  const scores = analyzedItems.map((it) => it.score);
  const overallScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;

  const sortedDims = dims.slice().sort((a, b) => (avgDims[b] || 0) - (avgDims[a] || 0));
  const strongest = sortedDims.slice(0, 2).filter((d) => avgDims[d] > 0);
  const weakest = sortedDims.slice().reverse().filter((d) => avgDims[d] > 0).slice(0, 2);

  const strengths = [];
  for (const d of strongest) {
    if (avgDims[d] >= 74) strengths.push(`${DIMENSION_LABELS[d]}表现较好（均分 ${avgDims[d]}）`);
  }
  const hasNumbers = items.some((it) => /\d/.test(str(it && it.answer)));
  if (hasNumbers) strengths.push('回答中使用了数据或结果，增强说服力');
  if (items.length >= 3) strengths.push('面试问答记录较完整，便于复盘');
  if (!strengths.length) strengths.push('已保留真实面试问答，具备复盘基础');

  const weaknesses = [];
  for (const d of weakest) {
    if (avgDims[d] > 0 && avgDims[d] < 78) weaknesses.push(`${DIMENSION_LABELS[d]}偏弱（均分 ${avgDims[d]}），是下次面试的重点改进项`);
  }
  if (!hasNumbers) weaknesses.push('回答普遍缺少量化数据，成果不够具体');
  const shortCount = analyzedItems.filter((it) => it.answer.length < 30).length;
  if (shortCount > 0) weaknesses.push(`${shortCount} 道题回答偏短，细节与个人贡献不够清楚`);
  if (!weaknesses.length) weaknesses.push('暂未发现明显短板，可继续挑战更深入的问题');

  const suggestions = [];
  if (weakest.length) {
    const w = weakest[0];
    const dimTip = {
      content: '回答前先列 2-3 个要点，确保覆盖问题的每一部分',
      structure: '统一用 STAR 结构（背景—任务—行动—结果）组织回答',
      evidence: '每个关键观点配一个数字或可验证的结果',
      depth: '多问自己一层「为什么这样做、还有没有更优方案」',
      clarity: '用「第一、第二、第三」分层表达，控制单句长度',
    }[w];
    if (dimTip) suggestions.push(dimTip);
  }
  suggestions.push('把本次得分最低的题目重新写成 60-120 字的书面答案，再口头演练一遍');
  suggestions.push('下次面试前用「模拟面试」针对同类岗位练习，并对照本页改进建议');
  suggestions.push('面试结束当天趁记忆清晰记录逐字稿，复盘效果最好');

  const lowest = analyzedItems.slice().sort((a, b) => a.score - b.score)[0];
  const summary = analyzedItems.length
    ? `本次复盘共分析 ${analyzedItems.length} 道问答，综合得分 ${overallScore} 分。${strongest.length ? `${DIMENSION_LABELS[strongest[0]]}相对突出` : ''}${weakest.length ? `，${DIMENSION_LABELS[weakest[0]]}需要重点加强` : ''}${lowest ? `；建议优先重写「${truncate(lowest.question, 24)}」的回答` : ''}。`
    : '暂无问答内容可分析。';

  return {
    analysis: {
      overallScore,
      dimensions: avgDims,
      items: analyzedItems,
      summary,
      strengths: uniq(strengths).slice(0, 4),
      weaknesses: uniq(weaknesses).slice(0, 4),
      suggestions: uniq(suggestions).slice(0, 4),
    },
  };
}

/* ================================================================== */
/* 模拟 AI：周报                                                        */
/* ================================================================== */
function analyticsWeekly(payload) {
  const stats = (payload && payload.stats) || {};
  const sample = stats.sample || {};
  const funnel = Array.isArray(stats.funnel) ? stats.funnel : [];
  const totals = stats.totals || {};
  const apps = Number(sample.applications ?? totals.applications ?? 0);
  const jobs = Number(sample.jobs ?? totals.jobs ?? 0);
  const interviews = Number(sample.interviews ?? totals.interviews ?? 0);
  const limited = stats.limited === true || apps < 3;
  const everOf = (stage) => {
    const f = funnel.find((x) => x && x.stage === stage);
    return f ? Number(f.ever ?? f.current ?? 0) : 0;
  };
  const sent = everOf('resume_sent') || Number(totals.sent) || 0;
  const invited = everOf('interviewing') || Number(totals.interviews) || 0;
  const offers = everOf('offer') || Number(totals.offers) || 0;

  let summary;
  if (apps === 0 && jobs === 0 && interviews === 0) {
    summary = '目前还没有投递、岗位或模拟面试记录。建议先录入经历库，再收藏 1-2 个目标岗位，完成一次模拟面试，之后这里会给出针对性的周报。';
  } else if (limited) {
    summary = `当前样本还比较少（${apps} 条投递、${jobs} 个岗位、${interviews} 次模拟面试），暂不做确定性结论：其中已发简历 ${sent} 次、获得面试机会 ${invited} 次、Offer ${offers} 个。建议继续记录，累计至少 3 条投递后再看转化趋势。`;
  } else {
    summary = `目前共有 ${apps} 条投递、${jobs} 个收藏岗位和 ${interviews} 次模拟面试：已发简历 ${sent} 次，进入面试 ${invited} 次，Offer ${offers} 个${sent ? `，简历到面试的转化率约 ${Math.round((invited / sent) * 100)}%` : ''}。`;
  }

  const suggestions = [];
  if (limited) suggestions.push('先把投递记录累计到 3 条以上，漏斗和转化率才更有参考价值');
  if (sent > 0 && invited / sent < 0.35) suggestions.push('简历发出后邀约率偏低：投递前用「定制简历」把岗位关键词前置，突出匹配的项目成果');
  if (jobs > 0 && apps / jobs < 0.6) suggestions.push(`收藏岗位中还有 ${Math.max(0, jobs - apps)} 个未创建投递记录，先挑选高优先级的岗位推进`);
  if (interviews === 0) suggestions.push('还没有模拟面试记录：投递后先完成 1 次 15 分钟模拟面试，提前熟悉表达');
  if (Array.isArray(stats.directions) && stats.directions.length > 1) {
    const best = stats.directions.slice().sort((a, b) => (b.interviewCount || 0) - (a.interviewCount || 0))[0];
    if (best && best.interviewCount > 0) suggestions.push(`「${best.label}」方向已有面试进展，可继续深耕并总结该方向的简历与话术`);
  }
  if (Number(stats.interview?.count || 0) > 0) suggestions.push('结合模拟面试与真实复盘中的薄弱项，每次只针对 1 个维度做专项练习');
  if (suggestions.length < 2) suggestions.push('持续记录每次沟通与面试反馈，下次复盘时对比各阶段转化率变化');
  suggestions.push('每次沟通或面试后及时更新投递阶段与事件备注，分析结果才准确');
  return { summary, suggestions: uniq(suggestions).slice(0, 4) };
}

/* ================================================================== */
/* 内置种子数据（虚构人物）                                             */
/* ================================================================== */
function buildSeedData() {
  const now = Date.now();
  const iso = (offsetDays = 0, extraMinutes = 0) => new Date(now + offsetDays * 86400000 + extraMinutes * 60000).toISOString();

  const profile = {
    basic: {
      name: '林小满',
      title: '前端开发工程师',
      email: 'linxiaoman@example.com',
      phone: '138-0000-0000',
      location: '杭州',
      summary: '3 年前端开发经验，熟悉 React / TypeScript 与数据可视化，主导过从 0 到 1 的业务看板重构，关注性能优化与用户体验。',
      photo: '',
    },
    skills: ['JavaScript', 'TypeScript', 'React', 'Vue', 'Node.js', 'Webpack', '数据可视化', '性能优化'],
    items: [
      {
        id: 'item_seed_edu',
        type: 'education',
        title: '计算机科学与技术（本科）',
        org: '江州大学',
        role: '本科',
        start: '2018-09',
        end: '2022-06',
        bullets: ['主修数据结构、计算机网络、人机交互等课程，GPA 3.6/4.0', '校级科技竞赛二等奖，负责前端界面开发'],
        tags: ['计算机', '本科'],
      },
      {
        id: 'item_seed_work',
        type: 'experience',
        title: '前端开发工程师',
        org: '星河科技有限公司',
        role: '前端开发工程师',
        start: '2022-07',
        end: '至今',
        bullets: [
          '负责商家运营后台的开发与维护，覆盖 6 个核心模块，服务 2000+ 内部用户',
          '主导数据看板重构，首屏加载时间从 3.2s 降低到 1.4s',
          '沉淀通用表单与图表组件 12 个，新页面开发效率提升约 30%',
        ],
        tags: ['React', 'TypeScript'],
      },
      {
        id: 'item_seed_proj',
        type: 'project',
        title: '星云数据看板',
        org: '星河科技有限公司',
        role: '核心开发',
        start: '2024-01',
        end: '2024-06',
        bullets: [
          '设计并实现可拖拽的图表布局，支持 15 类图表组件',
          '引入按需加载与数据缓存，页面操作响应时间缩短 40%',
        ],
        tags: ['数据可视化', '性能优化'],
      },
    ],
    layout: { fontSize: 9.5, lineHeight: 1.35, marginMm: 10 },
  };

  const masterResume = {
    id: 'res_demo_master',
    name: '主简历',
    kind: 'master',
    jobId: null,
    content: clone(profile),
    changes: [],
    note: '演示主简历（由经历库生成）',
    createdAt: iso(-12),
    updatedAt: iso(-3),
  };

  const job1 = {
    id: 'job_seed_1',
    title: '高级前端开发工程师',
    company: '云杉科技',
    location: '杭州',
    salary: '25k-35k·14薪',
    url: 'https://example.com/jobs/frontend-senior',
    source: 'demo',
    priority: 'high',
    jdText: '岗位名称：高级前端开发工程师\n公司：云杉科技\n工作地点：杭州\n薪资：25k-35k·14薪\n\n岗位职责：\n1. 负责数据产品前端架构设计与核心模块开发；\n2. 推动前端性能优化与工程化建设；\n3. 与产品、设计、后端协作交付业务需求。\n\n任职要求：\n1. 3 年以上前端开发经验，本科及以上学历；\n2. 熟练掌握 JavaScript / TypeScript 与 React；\n3. 熟悉前端性能优化，有数据可视化经验优先。',
    parsed: {
      keywords: ['前端开发', 'React', 'TypeScript', '性能优化', '数据可视化', '组件化'],
      responsibilities: ['负责数据产品前端架构设计与核心模块开发', '推动前端性能优化与工程化建设', '与产品、设计、后端协作交付业务需求'],
      requirements: ['3 年以上前端开发经验，本科及以上学历', '熟练掌握 JavaScript / TypeScript 与 React', '熟悉前端性能优化，有数据可视化经验优先'],
      skills: ['JavaScript', 'TypeScript', 'React', 'Webpack', '性能优化', '数据可视化'],
    },
    analysis: {
      score: 84,
      matched: ['JavaScript', 'TypeScript', 'React', '性能优化', '数据可视化'],
      gaps: ['组件化'],
      suggestions: ['在项目经历中补充组件化 / 设计系统相关成果', '把「星云数据看板」项目放在更靠前的位置', '补充一条可量化的性能优化前后对比数据'],
      summary: '整体匹配度较高：核心技术栈与岗位要求高度重合，建议突出数据可视化与性能优化项目成果。',
      updatedAt: iso(-2),
    },
    tailoredResumeId: null,
    greeting: {
      text: '您好！我是林小满，看到云杉科技正在招聘高级前端开发工程师，非常感兴趣。我具备 React、TypeScript 与数据可视化等相关经验，主导过数据看板重构，首屏加载时间从 3.2s 降到 1.4s。附件是我的简历，期待有机会和您进一步沟通，谢谢！',
      tips: ['开头说明姓名与应聘岗位', '用 1-2 个真实数据证明匹配', '结尾表达进一步沟通的意愿'],
      updatedAt: iso(-2),
    },
    notes: '',
    createdAt: iso(-5),
    updatedAt: iso(-2),
  };

  const job2 = {
    id: 'job_seed_2',
    title: '前端开发工程师（数据产品）',
    company: '青禾智能',
    location: '杭州',
    salary: '20k-28k',
    url: '',
    source: 'demo',
    priority: 'medium',
    jdText: '岗位名称：前端开发工程师（数据产品）\n公司：青禾智能\n工作地点：杭州\n薪资：20k-28k\n\n岗位职责：\n1. 负责数据分析平台的前端开发与体验优化；\n2. 与产品经理协作完成可视化图表与报表页面；\n3. 参与前端组件库建设。\n\n任职要求：\n1. 2 年以上前端开发经验；\n2. 熟悉 Vue 或 React，掌握 TypeScript；\n3. 有数据可视化或 Node.js 经验优先。',
    parsed: {
      keywords: ['前端开发', '数据可视化', 'Vue', 'React', 'TypeScript', 'Node.js'],
      responsibilities: ['负责数据分析平台的前端开发与体验优化', '与产品经理协作完成可视化图表与报表页面', '参与前端组件库建设'],
      requirements: ['2 年以上前端开发经验', '熟悉 Vue 或 React，掌握 TypeScript', '有数据可视化或 Node.js 经验优先'],
      skills: ['Vue', 'React', 'TypeScript', '数据可视化', 'Node.js'],
    },
    analysis: null,
    tailoredResumeId: null,
    greeting: { text: '', tips: [], updatedAt: null },
    notes: '',
    createdAt: iso(-1),
    updatedAt: iso(-1),
  };

  const app1 = {
    id: 'app_seed_1',
    jobId: 'job_seed_1',
    stage: 'interviewing',
    resumeId: 'res_demo_master',
    resumeSnapshot: {
      resumeId: 'res_demo_master',
      name: '主简历',
      content: clone(profile),
      lockedAt: iso(-2),
    },
    notes: '内推渠道，HR 反馈简历匹配度不错，一面安排在两天后。',
    events: [
      { id: 'evt_seed_1', type: 'created', from: '', to: 'todo', at: iso(-4), note: '创建投递记录' },
      { id: 'evt_seed_2', type: 'stage', from: 'todo', to: 'contacted', at: iso(-3), note: '已与 HR 沟通' },
      { id: 'evt_seed_3', type: 'stage', from: 'contacted', to: 'resume_sent', at: iso(-2), note: '已发送简历' },
      { id: 'evt_seed_4', type: 'stage', from: 'resume_sent', to: 'interviewing', at: iso(-1), note: '收到一面邀请' },
    ],
    interviews: [{ id: 'itv_round_seed_1', round: '一面', at: iso(2, 120), note: '技术面，重点准备项目与性能优化' }],
    createdAt: iso(-4),
    updatedAt: iso(-1),
  };

  // 种子：一场已完成的模拟面试
  const seedInterviewQuestions = [
    { kind: 'opening', text: '你好，欢迎参加云杉科技「高级前端开发工程师」岗位的模拟面试。请先用 1 分钟做个自我介绍，重点讲讲你的经历以及与这个岗位的匹配点。', answer: '面试官您好，我是林小满，有 3 年前端开发经验，主要使用 React 和 TypeScript 做运营后台和数据看板。我主导过数据看板重构，首屏加载时间从 3.2 秒降到 1.4 秒，也沉淀了 12 个通用组件，新页面开发效率提升了约 30%。' },
    { kind: 'resume', text: '请具体讲讲星云数据看板这个项目：你提到引入按需加载与数据缓存，页面操作响应时间缩短 40%，你个人负责哪部分？遇到的最大困难是什么，最后结果如何？', answer: '首先我负责可拖拽图表布局和性能优化两部分。最大的困难是图表数量多导致首屏卡顿，我先做了性能分析，定位到首屏一次性加载了全部 15 类图表组件；然后我引入按需加载，并对常用数据做缓存，最后首屏加载从 3.2 秒降到 1.4 秒，操作响应时间缩短 40%。' },
    { kind: 'job', text: '结合云杉科技「高级前端开发工程师」的要求，你认为自己在 React、TypeScript、性能优化方面最匹配的地方是什么？能用一个具体例子说明吗？', answer: '我最匹配的是 React 工程化和性能优化。比如在数据看板重构中，我使用 TypeScript 重构了核心数据模型，并推动团队接入 Webpack 分包和按需加载，让首屏加载时间下降了 56%，同时整理了通用图表组件供其他同学复用。' },
  ];
  const seedInterviewQ = seedInterviewQuestions.map((q, i) => {
    const ev = buildEvaluation(q.text, q.answer, "standard");
    const e = ev.evaluation || {};
    // 演示种子保留旧版评分格式（无 status/evidence/version），用于展示“旧版评分”兼容
    const legacyEvaluation = {
      score: e.score,
      dimensions: e.dimensions,
      feedback: str(e.feedback),
      summary: str(e.summary || e.feedback),
      strengths: Array.isArray(e.strengths) ? e.strengths : [],
      improvements: Array.isArray(e.improvements) ? e.improvements : [],
      improvedAnswer: str(e.improvedAnswer),
      quotedPhrase: str(e.quotedPhrase),
    };
    return {
      id: `q_seed_${i + 1}`,
      index: i,
      text: q.text,
      kind: q.kind,
      answer: q.answer,
      askedAt: iso(-1, -30 + i * 5),
      answeredAt: iso(-1, -28 + i * 5),
      evaluation: legacyEvaluation,
      isFollowUp: false,
      rootId: `q_seed_${i + 1}`,
    };
  });
  const seedNewReport = demoP0BuildReport({ questions: seedInterviewQ, style: "standard" });
  const seedReport = {
    overallScore: seedNewReport.overallScore,
    dimensions: seedNewReport.dimensions,
    summary: seedNewReport.summary,
    strengths: seedNewReport.strengths,
    weaknesses: seedNewReport.weaknesses,
    suggestions: seedNewReport.suggestions,
    nextPractice: seedNewReport.nextPractice,
  };
  const interview1 = {
    id: 'itv_seed_done',
    jobId: 'job_seed_1',
    resumeId: 'res_demo_master',
    resumeSnapshot: {
      resumeId: 'res_demo_master',
      name: '主简历',
      content: clone(profile),
      lockedAt: iso(-1),
    },
    title: '模拟面试 · 云杉科技 综合',
    style: 'standard',
    round: '综合',
    durationMin: 15,
    status: 'completed',
    questions: seedInterviewQ,
    planned: seedInterviewQuestions.map((q) => ({ text: q.text, kind: q.kind })),
    currentIndex: seedInterviewQ.length,
    startedAt: iso(-1, -32),
    endedAt: iso(-1, -8),
    report: seedReport,
    source: 'mock',
    createdAt: iso(-1, -32),
    updatedAt: iso(-1, -8),
  };

  // 种子：一条真实面试复盘
  const transcript = [
    '问：请先做一个简短的自我介绍。',
    '答：我是林小满，有 3 年前端开发经验，主要做 React 技术栈的运营后台和数据看板。我主导过数据看板重构，首屏加载从 3.2 秒降到 1.4 秒，并沉淀了 12 个通用组件。',
    '问：讲一个你负责的性能优化项目，你是怎么定位问题的？',
    '答：在星云数据看板项目中，页面图表多导致首屏很慢。我先用性能面板分析，发现首屏一次性加载了全部 15 类图表组件，于是改成按需加载并加了数据缓存，最后首屏加载从 3.2 秒降到 1.4 秒，响应时间缩短 40%。',
    '问：你和后端同学在接口设计上有过分歧吗？怎么解决的？',
    '答：有一次看板接口返回字段过多，前端渲染压力大。我整理了实际需要的字段清单，和后端同学一起对齐了分页与聚合方案，最终接口数据量减少了约一半。',
  ].join('\n');
  const extracted = reviewExtract({ transcript }).items;
  const analysis = reviewAnalyze({ items: extracted }).analysis;
  const review1 = {
    id: 'rev_seed_1',
    title: '青禾智能 · 前端开发一面复盘',
    company: '青禾智能',
    role: '前端开发工程师',
    at: iso(-6),
    transcript,
    extracted,
    analysis,
    createdAt: iso(-6),
  };

  return {
    profile: clone(profile),
    resumes: [masterResume],
    jobs: [job1, job2],
    applications: [app1],
    interviews: [interview1],
    reviews: [review1],
    settings: defaultSettings(),
  };
}

/* ================================================================== */
/* Mock Backend                                                        */
/* ================================================================== */
function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
      const probe = '__jobflow_probe__';
      localStorage.setItem(probe, '1');
      localStorage.removeItem(probe);
      return localStorage;
    }
  } catch { /* ignore */ }
  const mem = new Map();
  return {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
  };
}

function hasSections(obj) {
  if (!obj || typeof obj !== 'object') return false;
  return ['profile', 'resumes', 'jobs', 'applications', 'interviews', 'reviews'].some((k) => k in obj);
}

export function createMockBackend({ fetchDemoData, storage, extensions } = {}) {
  const store = storage || defaultStorage();
  let data = null;
  let settings = defaultSettings();
  let initPromise = null;

  function normalizeLoaded(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const s = src.settings && typeof src.settings === 'object' ? src.settings : {};
    settings = {
      provider: str(s.provider) || 'qwen',
      baseUrl: str(s.baseUrl) || defaultSettings().baseUrl,
      textModel: str(s.textModel) || defaultSettings().textModel,
      visionModel: str(s.visionModel) || defaultSettings().visionModel,
      audioModel: str(s.audioModel) || '',
    };
    return {
      profile: normalizeProfile(src.profile),
      resumes: (Array.isArray(src.resumes) ? src.resumes : []).map(normalizeResume),
      jobs: (Array.isArray(src.jobs) ? src.jobs : []).map(normalizeJob),
      applications: (Array.isArray(src.applications) ? src.applications : []).map(normalizeApplication),
      interviews: (Array.isArray(src.interviews) ? src.interviews : []).map(normalizeInterview),
      reviews: (Array.isArray(src.reviews) ? src.reviews : []).map(normalizeReview),
      greetingTemplates: Array.isArray(src.greetingTemplates) ? src.greetingTemplates.map(clone) : [],
    };
  }

  function persist() {
    if (!data) return;
    for (const job of data.jobs) {
      if (job.useTailoredResume && !hasTailoredResume(job, data.resumes)) job.useTailoredResume = false;
    }
    try {
      store.setItem(DEMO_STORAGE_KEY, JSON.stringify({ ...data, settings }));
    } catch (err) {
      // 存储空间不足等异常不应让演示崩溃
      console.warn('[mock-backend] 持久化失败', err);
    }
  }

  function readStored() {
    try {
      const raw = store.getItem(DEMO_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return hasSections(parsed) ? parsed : null;
    } catch { return null; }
  }

  async function loadInitial() {
    const stored = readStored();
    if (stored) {
      data = normalizeLoaded(stored);
      persist();
      return;
    }
    let demo = null;
    if (typeof fetchDemoData === 'function') {
      try { demo = await fetchDemoData(); } catch { demo = null; }
    }
    if (hasSections(demo)) {
      data = normalizeLoaded(demo);
    } else {
      data = normalizeLoaded(buildSeedData());
    }
    persist();
  }

  async function init() {
    if (data) return;
    if (!initPromise) initPromise = loadInitial().finally(() => { initPromise = null; });
    await initPromise;
  }

  function reset() {
    try { store.removeItem(DEMO_STORAGE_KEY); store.removeItem(DEMO_BACKUP_KEY); } catch { /* ignore */ }
    data = null;
    settings = defaultSettings();
  }

  function publicSettings() {
    // 演示模式永远没有真实 Key：与真实后端 publicSettings 形状一致（无 Key 时不带 apiKeyMask 字段）
    return {
      provider: settings.provider || 'qwen',
      baseUrl: settings.baseUrl,
      textModel: settings.textModel,
      visionModel: settings.visionModel,
      audioModel: settings.audioModel || '',
      hasKey: false,
      mode: 'mock',
    };
  }

  function aiStatus() {
    // 与真实后端 ai.getStatus() 形状一致：publicSettings + caps
    return {
      ...publicSettings(),
      caps: { text: true, vision: false, audio: false },
    };
  }

  function findJob(id) {
    return data.jobs.find((j) => j.id === id) || null;
  }
  function findResume(id) {
    return data.resumes.find((r) => r.id === id) || null;
  }
  function findApplication(id) {
    return data.applications.find((a) => a.id === id) || null;
  }
  function findInterview(id) {
    return data.interviews.find((it) => it.id === id) || null;
  }
  function findReview(id) {
    return data.reviews.find((r) => r.id === id) || null;
  }

  function makeSnapshot(resume) {
    return {
      resumeId: resume.id,
      name: resume.name,
      content: clone(resume.content),
      lockedAt: nowIso(),
    };
  }

  function resolveProfileForJob(jobId, resumeId) {
    if (resumeId) {
      const r = findResume(resumeId);
      if (!r) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
      return { profile: r.content, resume: r };
    }
    return { profile: data.profile, resume: null };
  }

  /** 推进投递阶段（与 server/routes/applications.mjs 语义保持一致） */
  function applyStage(app, nextStage, { resumeId, note = '', at } = {}) {
    if (typeof nextStage !== 'string' || !STAGES.includes(nextStage)) {
      throw pushError(400, 'INVALID_STAGE', '无效的投递阶段');
    }
    // 同阶段幂等：不新增事件、不修改 updatedAt
    if (app.stage === nextStage) return app;
    const timestamp = at || nowIso();
    let loadedResume = null;
    if (resumeId) {
      loadedResume = findResume(String(resumeId));
      if (!loadedResume) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
    }
    if (!Array.isArray(app.events)) app.events = [];
    if (!Array.isArray(app.interviews)) app.interviews = [];
    let effectiveResumeId = typeof app.resumeId === 'string' ? app.resumeId.trim() : '';
    if (loadedResume) {
      effectiveResumeId = loadedResume.id;
      app.resumeId = loadedResume.id;
    }
    if (nextStage === 'resume_sent') {
      if (!effectiveResumeId) {
        throw pushError(400, 'RESUME_REQUIRED', '进入「已发简历」前需要先绑定一份简历');
      }
      const existing = app.resumeSnapshot && typeof app.resumeSnapshot === 'object' ? app.resumeSnapshot : null;
      const canKeep = existing && existing.resumeId === effectiveResumeId && existing.content && typeof existing.content === 'object' && !Array.isArray(existing.content);
      app.resumeId = effectiveResumeId;
      if (!canKeep) {
        const resume = loadedResume || findResume(effectiveResumeId);
        if (!resume) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
        app.resumeSnapshot = makeSnapshot(resume);
      }
    }
    app.events.push({ id: createId('evt'), type: 'stage', from: app.stage || '', to: nextStage, at: timestamp, note });
    app.stage = nextStage;
    app.updatedAt = nowIso();
    return app;
  }

  /* -------------------------- 内置 W2/W3 扩展路由 -------------------------- */
  function isPlainObj(v) {
    return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  }

  function cleanText(v, max = 400) {
    if (v === null || v === undefined) return '';
    if (typeof v !== 'string' && typeof v !== 'number') return '';
    return String(v).replace(/\r\n?/g, '\n').trim().slice(0, max);
  }

  function computeDefaultTemplateId(list) {
    const found = (Array.isArray(list) ? list : []).find((t) => t && t.id !== DEFAULT_TEMPLATE_ID && t.isDefault === true);
    return found ? found.id : DEFAULT_TEMPLATE_ID;
  }

  function presentTemplate(tpl, defaultId) {
    const base = cloneGreetingValue(tpl);
    return {
      ...base,
      builtin: base.builtin === true,
      isDefault: base.id === defaultId,
      version: Number.isFinite(Number(base.version)) && Number(base.version) >= 1 ? Math.floor(Number(base.version)) : 1,
      sampleValues: [],
    };
  }

  function presentBuiltinTemplate(defaultId) {
    return presentTemplate({ ...cloneGreetingValue(DEFAULT_GREETING_TEMPLATE), builtin: true }, defaultId);
  }

  function throwTemplateResultError(result) {
    const err = result && result.error ? result.error : { code: 'INVALID_REQUEST', message: '请求处理失败' };
    throw pushError(err.status || 400, err.code || 'INVALID_REQUEST', err.message || '请求处理失败');
  }

  function validateGreetingReqTypes(body, formal) {
    if ('overrides' in body && body.overrides !== null && body.overrides !== undefined && !isPlainObj(body.overrides)) {
      throw pushError(400, 'INVALID_REQUEST', 'overrides 必须为对象');
    }
    for (const key of ['manualText', 'temporaryText', 'confirmedText', 'rawText', 'templateId', 'resumeId', 'expectedUpdatedAt', 'previewHash']) {
      if (key in body && body[key] !== null && body[key] !== undefined && typeof body[key] !== 'string') {
        throw pushError(400, 'INVALID_REQUEST', `${key} 必须为字符串`);
      }
    }
    for (const key of ['useAI', 'useProfile', 'omitLocationTitle']) {
      if (key in body && body[key] !== null && body[key] !== undefined && typeof body[key] !== 'boolean') {
        throw pushError(400, 'INVALID_REQUEST', `${key} 必须为布尔值`);
      }
    }
    if (formal && 'confirm' in body && typeof body.confirm !== 'boolean') {
      throw pushError(400, 'INVALID_REQUEST', 'confirm 必须为布尔值');
    }
  }

  function resolveMockTemplateForRequest(body) {
    if (isPlainObj(body.template)) {
      const rawSegs = Array.isArray(body.template.segments) ? body.template.segments : [];
      const segments = normalizeTemplateSegments(rawSegs);
      const check = validateTemplateStructure({ segments });
      if (!check.ok) {
        const first = check.errors[0];
        throw pushError(first.code === 'TEMPLATE_SAMPLE_LEAK' ? 422 : 400, first.code || 'INVALID_REQUEST', first.message || '模板不合法');
      }
      const samples = [];
      for (const seg of rawSegs) {
        if (seg && seg.kind === 'dynamic' && typeof seg.sample === 'string' && seg.sample.trim()) samples.push(seg.sample.trim());
      }
      if (Array.isArray(body.template.sampleValues)) {
        for (const v of body.template.sampleValues) if (typeof v === 'string' && v.trim()) samples.push(v.trim());
      }
      return {
        id: cleanText(body.template.id, 120) || null,
        name: cleanText(body.template.name, 200) || '临时模板',
        builtin: false,
        version: Number.isFinite(Number(body.template.version)) && Number(body.template.version) >= 1 ? Math.floor(Number(body.template.version)) : 1,
        segments,
        updatedAt: '',
        sampleValues: samples,
      };
    }
    if (typeof body.rawText === 'string' && body.rawText.trim()) {
      const parsed = parseGreetingTemplate(body.rawText);
      if (parsed.error) throwTemplateResultError(parsed);
      return {
        id: null,
        name: '临时模板',
        builtin: false,
        version: 1,
        segments: normalizeTemplateSegments(parsed.template.segments),
        updatedAt: '',
        sampleValues: Array.isArray(parsed.sampleValues) ? parsed.sampleValues.slice() : [],
      };
    }
    const list = Array.isArray(data.greetingTemplates) ? data.greetingTemplates : [];
    const defaultId = computeDefaultTemplateId(list);
    const templateId = cleanText(body.templateId, 120) || defaultId;
    if (templateId === DEFAULT_TEMPLATE_ID) {
      const builtin = cloneGreetingValue(DEFAULT_GREETING_TEMPLATE);
      return { ...builtin, segments: normalizeTemplateSegments(builtin.segments), sampleValues: [] };
    }
    const found = list.find((t) => t && t.id === templateId);
    if (!found) throw pushError(404, 'TEMPLATE_NOT_FOUND', '模板不存在或已被删除');
    return { ...found, segments: normalizeTemplateSegments(found.segments), sampleValues: [] };
  }

  function resolveMockTemplateContext(job, { resumeId = '', useProfile = false } = {}) {
    const profile = normalizeProfile(data.profile || {});
    if (useProfile) return { profile, resume: null, identitySource: 'profile', resumeId: '' };
    if (resumeId) {
      const resume = findResume(resumeId);
      if (!resume) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
      return { profile, resume, identitySource: 'resume', resumeId: resume.id };
    }
    const matched = (Array.isArray(data.applications) ? data.applications : []).filter(
      (a) => a && a.jobId === job.id && a.resumeSnapshot && isPlainObj(a.resumeSnapshot.content)
    );
    const app = matched[matched.length - 1];
    if (app) {
      const snapshotContent = app.resumeSnapshot.content;
      const snapId = cleanText(app.resumeId, 120) || cleanText(app.resumeSnapshot.resumeId, 120);
      const rec = snapId ? findResume(snapId) : null;
      const resume = rec
        ? { ...rec, content: snapshotContent }
        : { id: snapId, name: cleanText(app.resumeSnapshot.name, 200) || '投递快照', updatedAt: app.updatedAt || '', content: snapshotContent };
      return { profile, resume, identitySource: 'application-snapshot', resumeId: snapId };
    }
    return { profile, resume: null, identitySource: 'profile', resumeId: '' };
  }

  function buildMockTemplateFill(template, ctx, job, body) {
    const samples = [];
    const pushSample = (v) => {
      const s = cleanText(v, 200);
      if (s.length >= 2 && !samples.includes(s)) samples.push(s);
    };
    if (Array.isArray(body.sampleValues)) body.sampleValues.forEach(pushSample);
    if (isPlainObj(body.template)) {
      if (Array.isArray(body.template.sampleValues)) body.template.sampleValues.forEach(pushSample);
      if (Array.isArray(body.template.segments)) {
        for (const seg of body.template.segments) {
          if (seg && seg.kind === 'dynamic' && typeof seg.sample === 'string') pushSample(seg.sample);
        }
      }
    }
    if (template && Array.isArray(template.sampleValues)) template.sampleValues.forEach(pushSample);

    const fill = fillGreetingTemplate(template, { profile: ctx.profile, resume: ctx.resume, job }, {
      overrides: body.overrides,
      manualText: body.manualText,
      temporaryText: body.temporaryText,
      omitLocationTitle: body.omitLocationTitle !== false,
      useAI: body.useAI === true,
    });
    if (fill.error) throwTemplateResultError(fill);
    const validation = validateFilledGreeting(fill.text, {
      template,
      sampleValues: samples,
      context: { profile: ctx.profile, resume: ctx.resume, job },
    });
    if (!validation.ok) {
      const first = validation.errors[0] || { code: 'INVALID_REQUEST', message: '话术校验失败' };
      throw pushError(first.code === 'TEMPLATE_SAMPLE_LEAK' ? 422 : 400, first.code || 'INVALID_REQUEST', first.message || '话术校验失败');
    }
    const previewHash = computePreviewHash({
      job,
      profile: ctx.profile,
      resume: ctx.resume,
      template,
      templateId: template.id || '',
      overrides: body.overrides,
      omitLocationTitle: body.omitLocationTitle !== false,
      useAI: body.useAI === true,
      resumeId: ctx.resumeId,
      useProfile: body.useProfile === true,
      identitySource: ctx.identitySource,
    });
    return { fill, previewHash };
  }

  function applyMockGreetingMark(job, greetingBase, at) {
    const previousStatus = typeof job.status === 'string' && job.status ? job.status : 'new';
    const canMark = previousStatus === 'new';
    const nextStatus = canMark ? 'greeted' : previousStatus;
    const greeting = { ...greetingBase };
    delete greeting.undo;
    let undo = null;
    if (canMark) {
      const undoId = createId('gundo');
      undo = { undoId, previousStatus };
      greeting.undo = { undoId, previousStatus, markedAt: at };
    }
    return { status: nextStatus, greeting, undo, newlyMarked: canMark };
  }

  function defaultExtensionDispatch(method, seg, body) {
    const head = seg[0] || '';
    const s1 = seg[1] || '';
    const s2 = seg[2] || '';
    const s3 = seg[3] || '';

    // W2: GET /api/skills/catalog
    if (head === 'skills' && s1 === 'catalog' && seg.length === 2 && method === 'GET') {
      return { skills: clone(SKILLS) };
    }

    // W2: POST /api/resumes/skill/recommend
    if (head === 'resumes' && s1 === 'skill' && s2 === 'recommend' && seg.length === 3 && method === 'POST') {
      if (!isPlainObj(body)) throw pushError(400, 'INVALID_REQUEST', '请求体必须为对象');
      let content = null;
      if (isPlainObj(body.content)) content = normalizeProfile(body.content);
      else if (typeof body.resumeId === 'string' && body.resumeId.trim()) {
        const resume = findResume(body.resumeId.trim());
        if (!resume) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在');
        content = normalizeProfile(resume.content || {});
      }
      let job = null;
      const jobId = typeof body.jobId === 'string' && body.jobId.trim() ? body.jobId.trim() : '';
      if (jobId) {
        job = findJob(jobId);
        if (!job) throw pushError(404, 'JOB_NOT_FOUND', '岗位不存在');
      }
      return recommendSkills({
        resumeId: body.resumeId || null,
        jobId: jobId || null,
        job,
        jobCategory: body.jobCategory || null,
        scope: isPlainObj(body.scope) ? body.scope : { kind: 'resume' },
        contentType: body.contentType,
        content,
        overflow: body.overflow === true,
        locks: body.locks,
        claims: body.claims,
        hasClaims: body.hasClaims === true,
      });
    }

    // W2: POST /api/resumes/skill/run（最新草稿 content 优先，零落库，离线本地规则）
    if (head === 'resumes' && s1 === 'skill' && s2 === 'run' && seg.length === 3 && method === 'POST') {
      const started = Date.now();
      if (!isPlainObj(body)) throw pushError(400, 'INVALID_REQUEST', '请求体必须为对象');
      const skillId = typeof body.skillId === 'string' ? body.skillId.trim() : '';
      if (!skillId) throw pushError(400, 'INVALID_REQUEST', '缺少 skillId');
      if (skillId === 'S07') throw pushError(400, 'SKILL_NOT_ENABLED', 'S07 价值挖掘本轮未启用（先整理）');
      if (skillId === 'S08') throw pushError(400, 'SKILL_SCOPE_UNSUPPORTED', 'S08 个性化话术请走话术接口');
      if (!SKILL_IDS.includes(skillId)) throw pushError(400, 'INVALID_REQUEST', `未知 Skill：${skillId}`);
      if (!isPlainObj(body.scope)) throw pushError(400, 'INVALID_REQUEST', '缺少 scope');

      const hasContent = body.content !== undefined && body.content !== null;
      const resumeId = typeof body.resumeId === 'string' && body.resumeId.trim() ? body.resumeId.trim() : '';
      let baseRevision = body.baseRevision !== undefined && body.baseRevision !== null ? Number(body.baseRevision) : null;
      let base = null;
      if (hasContent) {
        if (!isPlainObj(body.content)) throw pushError(400, 'INVALID_REQUEST', 'content 必须为对象');
        // 与 server/routes/resume-skills.mjs 同构：契约 §5.2 未保存草稿必须带 baseHash
        if (body.baseHash === undefined || body.baseHash === null || !String(body.baseHash).trim()) {
          throw pushError(400, 'INVALID_REQUEST', '草稿内容必须提供 baseHash（请基于最新草稿内容计算后重试）');
        }
        base = normalizeProfile(body.content);
        if (resumeId) {
          const resume = findResume(resumeId);
          if (!resume) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在');
          const curRev = normalizeResumeRevision(resume.revision);
          if (baseRevision !== null && curRev !== baseRevision) {
            throw pushError(409, 'STALE_REVISION', '简历已被更新，请刷新后重新生成', {
              currentRevision: curRev,
              currentContentHash: hashResumeContent(resume.content || {}),
            });
          }
          if (baseRevision === null) baseRevision = curRev;
        }
        if (baseRevision === null) baseRevision = 0;
      } else {
        if (!resumeId) throw pushError(400, 'INVALID_REQUEST', '需要提供 resumeId 或 content（未保存草稿）');
        const resume = findResume(resumeId);
        if (!resume) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在');
        const curRev = normalizeResumeRevision(resume.revision);
        if (baseRevision !== null && curRev !== baseRevision) {
          throw pushError(409, 'STALE_REVISION', '简历已被更新，请刷新后重新生成', {
            currentRevision: curRev,
            currentContentHash: hashResumeContent(resume.content || {}),
          });
        }
        base = normalizeProfile(resume.content || {});
        if (baseRevision === null) baseRevision = curRev;
      }
      const computedHash = hashResumeContent(base);
      if (body.baseHash !== undefined && body.baseHash !== null && String(body.baseHash)) {
        if (String(body.baseHash).trim().toLowerCase() !== computedHash.toLowerCase()) {
          throw pushError(400, 'HASH_MISMATCH', '草稿内容与 baseHash 不一致，请刷新后重试');
        }
      }
      const jobId = typeof body.jobId === 'string' && body.jobId.trim() ? body.jobId.trim() : '';
      let job = null;
      if (jobId) {
        job = findJob(jobId);
        if (!job) throw pushError(404, 'JOB_NOT_FOUND', '岗位不存在');
      }
      if (skillId === 'S02' && !job) throw pushError(400, 'JOB_REQUIRED', 'S02 岗位匹配必须关联岗位（jobId）');

      let scope;
      try {
        scope = normalizeScopeForSkills(body.scope, normalizeContentForSkills(base));
      } catch (err) {
        if (err instanceof SkillError) {
          throw pushError(err.status || (SKILL_ERROR_CODES[err.code] && SKILL_ERROR_CODES[err.code].status) || 400, err.code, err.message, err.details);
        }
        throw pushError(400, 'INVALID_REQUEST', err && err.message ? err.message : 'scope 无效');
      }

      const overflow = body.overflow !== undefined
        ? body.overflow === true
        : (isPlainObj(body.pagination) ? Number(body.pagination.pageCount) > Number(body.pagination.targetPages || 1) : undefined);
      let result;
      try {
        result = runSkillLocal({
          ...body,
          skillId,
          content: base,
          scope,
          job,
          locks: Array.isArray(body.locks) ? body.locks : [],
          baseRevision,
          baseHash: computedHash,
          overflow,
          mode: ['conservative', 'strategy'].includes(body.mode) ? body.mode : 'conservative',
          instruction: typeof body.instruction === 'string' ? body.instruction : '',
        }, {
          draft: draftEngine,
          tightenLayout: tightenLayoutOnce,
          now: nowIso(),
        });
      } catch (err) {
        if (err instanceof SkillError) {
          throw pushError(err.status || (SKILL_ERROR_CODES[err.code] && SKILL_ERROR_CODES[err.code].status) || 422, err.code, err.message, err.details);
        }
        throw err;
      }
      return {
        requestId: body.requestId || null,
        skillId,
        status: result.status,
        source: 'local',
        offline: true,
        model: null,
        baseRevision,
        baseHash: computedHash,
        scope,
        patch: result.patch,
        preview: result.preview,
        suggestions: result.suggestions || [],
        warnings: result.warnings || [],
        violations: result.violations || [],
        timing: { elapsedMs: Math.max(0, Date.now() - started) },
        createdAt: nowIso(),
        offlineReason: body.offline === true ? 'local_requested' : 'no_key',
        ...(result.matchMatrix ? { matchMatrix: result.matchMatrix } : {}),
        ...(result.audit ? { audit: result.audit } : {}),
        ...(result.stats ? { stats: result.stats } : {}),
        ...(result.oneLineHint ? { oneLineHint: result.oneLineHint } : {}),
        ...(result.additionDraft ? { additionDraft: result.additionDraft } : {}),
      };
    }

    // W3: /api/greeting-templates/*（静态路由优先于 :id）
    if (head === 'greeting-templates') {
      const list = Array.isArray(data.greetingTemplates) ? data.greetingTemplates : [];
      if (seg.length === 1 && method === 'GET') {
        const defaultId = computeDefaultTemplateId(list);
        return {
          templates: [presentBuiltinTemplate(defaultId), ...list.map((t) => presentTemplate(t, defaultId))],
          defaultTemplateId: defaultId,
        };
      }
      if (seg.length === 1 && method === 'POST') {
        if (list.length >= TEMPLATE_LIMITS.templatesMax) throw pushError(400, 'INVALID_REQUEST', `模板数量已达上限（${TEMPLATE_LIMITS.templatesMax} 个）`);
        const at = nowIso();
        const prepared = prepareTemplateForSave({
          name: body.name,
          rawText: body.rawText !== undefined ? body.rawText : body.text,
          segments: body.segments,
          isDefault: body.isDefault === true || body.is_default === true,
          id: createId('tpl'),
          createdAt: at,
          updatedAt: at,
          version: 1,
        });
        if (prepared.error) throwTemplateResultError(prepared);
        const template = prepared.template;
        if (!Array.isArray(data.greetingTemplates)) data.greetingTemplates = [];
        if (template.isDefault) for (const item of data.greetingTemplates) item.isDefault = false;
        data.greetingTemplates.push(template);
        persist();
        const defaultId = computeDefaultTemplateId(data.greetingTemplates);
        return { template: presentTemplate(template, defaultId), defaultTemplateId: defaultId };
      }
      if (seg.length === 2 && s1 === 'parse' && method === 'POST') {
        const raw = body.rawText !== undefined ? body.rawText : body.text;
        if (typeof raw !== 'string' || !raw.trim()) throw pushError(400, 'INVALID_REQUEST', '请提供需要识别的参考话术（rawText）');
        const parsed = parseGreetingTemplate(raw);
        if (parsed.error) throwTemplateResultError(parsed);
        return {
          template: parsed.template,
          fieldsUsed: parsed.fieldsUsed,
          unknownPlaceholders: parsed.unknownPlaceholders,
          warnings: parsed.warnings,
          normalizedText: parsed.normalizedText,
          sampleValues: parsed.sampleValues,
        };
      }
      if (seg.length === 2 && s1 === 'from-text' && method === 'POST') {
        if (list.length >= TEMPLATE_LIMITS.templatesMax) throw pushError(400, 'INVALID_REQUEST', `模板数量已达上限（${TEMPLATE_LIMITS.templatesMax} 个）`);
        const text = body.text !== undefined ? body.text : body.rawText;
        if (typeof text !== 'string' || !text.trim()) throw pushError(400, 'INVALID_REQUEST', '请提供需要另存的话术文本（text）');
        let resume = null;
        let job = null;
        const resumeId = cleanText(body.resumeId, 120);
        if (resumeId) {
          resume = findResume(resumeId);
          if (!resume) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
        }
        const jobId = cleanText(body.jobId, 120);
        if (jobId) {
          job = findJob(jobId);
          if (!job) throw pushError(404, 'JOB_NOT_FOUND', '岗位不存在或已被删除');
        }
        const at = nowIso();
        const result = fromTextToTemplate(text, {
          name: body.name,
          isDefault: body.isDefault === true || body.is_default === true,
          id: createId('tpl'),
          now: at,
          context: { profile: normalizeProfile(data.profile || {}), resume, job: job || {} },
        });
        if (result.error) throwTemplateResultError(result);
        const template = result.template;
        template.version = 1;
        template.createdAt = at;
        template.updatedAt = at;
        template.sampleValues = [];
        if (!Array.isArray(data.greetingTemplates)) data.greetingTemplates = [];
        if (template.isDefault) for (const item of data.greetingTemplates) item.isDefault = false;
        data.greetingTemplates.push(template);
        persist();
        const defaultId = computeDefaultTemplateId(data.greetingTemplates);
        return {
          template: presentTemplate(template, defaultId),
          defaultTemplateId: defaultId,
          fieldsUsed: result.fieldsUsed || [],
          warnings: result.warnings || [],
        };
      }
      if (seg.length === 2 && s1 === 'restore-default' && method === 'POST') {
        if (!Array.isArray(data.greetingTemplates)) data.greetingTemplates = [];
        for (const item of data.greetingTemplates) item.isDefault = false;
        persist();
        return { defaultTemplateId: DEFAULT_TEMPLATE_ID, template: presentBuiltinTemplate(DEFAULT_TEMPLATE_ID) };
      }
      if (seg.length === 2 && s1 === 'default' && method === 'PUT') {
        const templateId = cleanText(body.templateId, 120);
        if (!templateId) throw pushError(400, 'INVALID_REQUEST', '请提供 templateId');
        if (!Array.isArray(data.greetingTemplates)) data.greetingTemplates = [];
        if (templateId === DEFAULT_TEMPLATE_ID) {
          for (const item of data.greetingTemplates) item.isDefault = false;
          persist();
          return { defaultTemplateId: DEFAULT_TEMPLATE_ID, template: presentBuiltinTemplate(DEFAULT_TEMPLATE_ID) };
        }
        const target = data.greetingTemplates.find((t) => t && t.id === templateId);
        if (!target) throw pushError(404, 'TEMPLATE_NOT_FOUND', '模板不存在或已被删除');
        for (const item of data.greetingTemplates) item.isDefault = item.id === templateId;
        target.updatedAt = nowIso();
        persist();
        return { defaultTemplateId: templateId, template: presentTemplate(target, templateId) };
      }
      if (seg.length === 2 && method === 'PUT') {
        if (s1 === DEFAULT_TEMPLATE_ID) throw pushError(403, 'BUILTIN_TEMPLATE', '内置默认模板不可修改，请另存为自定义模板');
        if (!Array.isArray(data.greetingTemplates)) data.greetingTemplates = [];
        const index = data.greetingTemplates.findIndex((t) => t && t.id === s1);
        if (index < 0) throw pushError(404, 'TEMPLATE_NOT_FOUND', '模板不存在或已被删除');
        const existing = data.greetingTemplates[index];
        if (existing.builtin === true) throw pushError(403, 'BUILTIN_TEMPLATE', '内置默认模板不可修改，请另存为自定义模板');
        const at = nowIso();
        const hasContentUpdate = body.rawText !== undefined || body.segments !== undefined;
        const prepared = prepareTemplateForSave({
          name: body.name !== undefined ? body.name : existing.name,
          rawText: hasContentUpdate ? body.rawText : undefined,
          segments: body.segments !== undefined ? body.segments : (hasContentUpdate ? undefined : existing.segments),
          isDefault: body.isDefault !== undefined ? body.isDefault === true : existing.isDefault === true,
          id: existing.id,
          createdAt: existing.createdAt || at,
          updatedAt: at,
          version: (Number(existing.version) || 1) + 1,
        });
        if (prepared.error) throwTemplateResultError(prepared);
        const next = prepared.template;
        if (body.isDefault === true) {
          for (const item of data.greetingTemplates) item.isDefault = item.id === s1;
        } else {
          next.isDefault = existing.isDefault === true && body.isDefault !== false;
        }
        data.greetingTemplates[index] = next;
        persist();
        const defaultId = computeDefaultTemplateId(data.greetingTemplates);
        return { template: presentTemplate(next, defaultId), defaultTemplateId: defaultId };
      }
      if (seg.length === 2 && method === 'DELETE') {
        if (s1 === DEFAULT_TEMPLATE_ID) throw pushError(403, 'BUILTIN_TEMPLATE', '内置默认模板不可删除');
        if (!Array.isArray(data.greetingTemplates)) data.greetingTemplates = [];
        const target = data.greetingTemplates.find((t) => t && t.id === s1);
        if (!target) throw pushError(404, 'TEMPLATE_NOT_FOUND', '模板不存在或已被删除');
        if (target.builtin === true) throw pushError(403, 'BUILTIN_TEMPLATE', '内置默认模板不可删除');
        data.greetingTemplates = data.greetingTemplates.filter((t) => t && t.id !== s1);
        if (target.isDefault === true) {
          for (const item of data.greetingTemplates) item.isDefault = false;
        }
        persist();
        return { ok: true, defaultTemplateId: computeDefaultTemplateId(data.greetingTemplates) };
      }
    }

    // W3: POST /api/jobs/:id/greeting/preview | formal | undo
    if (head === 'jobs' && seg.length === 4 && s2 === 'greeting' && method === 'POST') {
      const job = findJob(s1);
      if (!job) throw pushError(404, 'JOB_NOT_FOUND', '岗位不存在或已被删除');
      if (s3 === 'preview') {
        validateGreetingReqTypes(body, false);
        const template = resolveMockTemplateForRequest(body);
        const ctx = resolveMockTemplateContext(job, {
          resumeId: cleanText(body.resumeId, 120),
          useProfile: body.useProfile === true,
        });
        const built = buildMockTemplateFill(template, ctx, job, body);
        return {
          previewId: createId('prev'),
          previewHash: built.previewHash,
          jobId: job.id,
          jobUpdatedAt: job.updatedAt || '',
          resumeId: ctx.resumeId || '',
          identitySource: ctx.identitySource,
          templateId: template.id || null,
          templateName: template.name || '临时模板',
          text: built.fill.text,
          tips: built.fill.tips,
          segments: built.fill.segments,
          resolvedFields: built.fill.resolvedFields,
          missingFields: built.fill.missingFields,
          warnings: built.fill.warnings,
          source: 'local',
          offline: true,
          writes: 'none',
          generatedAt: nowIso(),
        };
      }
      if (s3 === 'formal') {
        validateGreetingReqTypes(body, true);
        if (body.confirm !== true) throw pushError(400, 'INVALID_REQUEST', '正式生成需要 confirm:true 确认');
        if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== null && String(body.expectedUpdatedAt) !== String(job.updatedAt || '')) {
          throw pushError(409, 'JOB_CHANGED', '岗位已更新，请重新预览后再确认', { currentUpdatedAt: job.updatedAt || '' });
        }
        const template = resolveMockTemplateForRequest(body);
        const ctx = resolveMockTemplateContext(job, {
          resumeId: cleanText(body.resumeId, 120),
          useProfile: body.useProfile === true,
        });
        const built = buildMockTemplateFill(template, ctx, job, body);
        const hasPreviewHash = typeof body.previewHash === 'string' && body.previewHash.trim() !== '';
        if (hasPreviewHash && body.previewHash.trim() !== built.previewHash) {
          throw pushError(409, 'PREVIEW_STALE', '预览后岗位、简历、身份或模板已变化，请重新预览后再确认', { currentPreviewHash: built.previewHash });
        }
        const confirmedText = typeof body.confirmedText === 'string' ? body.confirmedText : '';
        if (confirmedText && confirmedText !== built.fill.text) {
          throw pushError(409, 'PREVIEW_STALE', '确认文本与当前输入生成结果不一致，请重新预览', { currentPreviewHash: built.previewHash });
        }
        const at = nowIso();
        const greetingBase = {
          text: built.fill.text,
          tips: built.fill.tips,
          updatedAt: at,
          templateId: template.id || null,
          templateName: template.name || '临时模板',
          templateVersion: template.version || 1,
          source: 'local',
          offline: true,
          previewHash: built.previewHash,
        };
        const mark = applyMockGreetingMark(job, greetingBase, at);
        job.status = mark.status;
        job.greeting = mark.greeting;
        job.updatedAt = at;
        persist();
        return {
          greeting: clone(mark.greeting),
          job: clone(job),
          markedSent: mark.status === 'greeted',
          newlyMarked: mark.newlyMarked,
          applicationsTouched: false,
          sentExternally: false,
          undo: mark.undo,
          source: 'local',
          offline: true,
          previewHash: built.previewHash,
          generatedAt: at,
        };
      }
      if (s3 === 'undo') {
        const undoId = cleanText(body.undoId, 120);
        if (!undoId) throw pushError(400, 'INVALID_REQUEST', '缺少 undoId');
        const greeting = job.greeting && typeof job.greeting === 'object' ? job.greeting : null;
        const snap = greeting && greeting.undo && typeof greeting.undo === 'object' ? greeting.undo : null;
        if (!snap || snap.undoId !== undoId) {
          throw pushError(409, 'GREETING_UNDO_INVALID', '撤销已过期或已使用，请刷新岗位状态', { reason: 'undo_expired' });
        }
        if (job.status !== 'greeted') {
          throw pushError(409, 'GREETING_UNDO_INVALID', '岗位状态已变化，无法撤销该标记', { reason: 'status_changed', currentStatus: job.status || 'new' });
        }
        const previousStatus = typeof snap.previousStatus === 'string' && snap.previousStatus ? snap.previousStatus : 'new';
        const nextGreeting = { ...greeting };
        delete nextGreeting.undo;
        job.status = previousStatus;
        job.greeting = nextGreeting;
        persist();
        return {
          job: clone(job),
          restored: true,
          previousStatus,
          undo: null,
          markedSent: previousStatus === 'greeted',
          applicationsTouched: false,
          sentExternally: false,
        };
      }
    }

    return undefined;
  }

  /* -------------------------- 路由分发 -------------------------- */
  async function dispatch(method, seg, body, query = {}) {
    const head = seg[0] || '';
    const id = seg[1] || '';
    const sub = seg[2] || '';

    // W0 共享 mock 扩展点：调用方传入的 extensions.dispatch 优先，未命中则走内置 W2/W3 默认扩展，再继续内置路由。
    if (extensions && typeof extensions.dispatch === 'function') {
      const handled = await extensions.dispatch({
        method,
        seg,
        path: `/${seg.map((s) => encodeURIComponent(s)).join('/')}`,
        body,
        query,
        data,
        persist,
        clone,
        nowIso,
        createId,
        pushError,
        normalizeProfile,
        contentHash: hashResumeContent,
        findJob,
        findResume,
        presentResume,
      });
      if (handled !== undefined) return handled;
    }

    const defaultHandled = defaultExtensionDispatch(method, seg, body);
    if (defaultHandled !== undefined) return defaultHandled;

    /* ---- health / state ---- */
    if (method === 'GET' && head === 'health' && seg.length === 1) {
      return { ok: true, version: '2.0.0', ai: aiStatus() };
    }
    if (method === 'GET' && head === 'state' && seg.length === 1) {
      return {
        profile: clone(data.profile),
        resumes: clone(data.resumes),
        jobs: clone(data.jobs),
        applications: clone(data.applications),
        interviews: clone(data.interviews),
        reviews: clone(data.reviews),
        settings: publicSettings(),
        ai: aiStatus(),
      };
    }

    /* ---- settings ---- */
    if (head === 'settings' && seg.length === 1) {
      if (method === 'GET') return publicSettings();
      if (method === 'PUT') {
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw pushError(400, 'VALIDATION_ERROR', '设置参数必须为对象');
        }
        if (body.clearKey !== undefined && typeof body.clearKey !== 'boolean') {
          throw pushError(400, 'VALIDATION_ERROR', 'clearKey 必须为布尔值');
        }
        if (body.apiKey !== undefined) {
          if (typeof body.apiKey !== 'string') throw pushError(400, 'VALIDATION_ERROR', 'apiKey 必须为字符串');
          if (body.apiKey.trim().length > 300) throw pushError(400, 'VALIDATION_ERROR', 'apiKey 过长');
        }
        if (body.baseUrl !== undefined) {
          if (typeof body.baseUrl !== 'string') throw pushError(400, 'VALIDATION_ERROR', 'baseUrl 必须为字符串');
          const url = body.baseUrl.trim();
          if (url) {
            let parsed;
            try { parsed = new URL(url); } catch { throw pushError(400, 'VALIDATION_ERROR', 'baseUrl 必须为合法的 http(s) 地址'); }
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
              throw pushError(400, 'VALIDATION_ERROR', 'baseUrl 仅支持 http 或 https 地址');
            }
            settings.baseUrl = url;
          }
        }
        for (const field of ['textModel', 'visionModel', 'audioModel']) {
          if (body[field] !== undefined) {
            if (typeof body[field] !== 'string') throw pushError(400, 'VALIDATION_ERROR', `${field} 必须为字符串`);
            if (body[field].trim().length > 120) throw pushError(400, 'VALIDATION_ERROR', `${field} 过长`);
            if (body[field].trim()) settings[field] = body[field].trim();
          }
        }
        if (body.provider !== undefined) {
          if (typeof body.provider !== 'string') throw pushError(400, 'VALIDATION_ERROR', 'provider 必须为字符串');
          if (body.provider.trim()) settings.provider = body.provider.trim();
        }
        // 演示模式永不保存或使用真实 Key，clearKey / apiKey 仅做校验后忽略
        persist();
        return publicSettings();
      }
    }
    if (head === 'settings' && id === 'test' && method === 'POST') {
      // 与真实后端在无 Key（mock 模式）下的 testConnection 结论保持一致：不发起任何网络请求
      return {
        ok: true,
        text: { ok: true, message: '模拟模式：未配置 API Key，当前使用内置模拟 AI，无需联网' },
        vision: { ok: false, message: '未配置 Key' },
        audio: { ok: false, message: '未配置' },
      };
    }

    /* ---- profile ---- */
    if (head === 'profile' && seg.length === 1 && method === 'PUT') {
      const next = normalizeProfile(body.profile);
      if (!body.profile || typeof body.profile !== 'object' || !Object.prototype.hasOwnProperty.call(body.profile, 'links')) {
        next.links = Array.isArray(data.profile && data.profile.links) ? clone(data.profile.links) : [];
      }
      next.items = next.items.map((it) => ({ ...it, id: it.id || createId('item') }));
      data.profile = next;
      persist();
      return { profile: clone(next) };
    }

    /* ---- resumes ---- */
    if (head === 'resumes') {
      if (seg.length === 1 && method === 'GET') return { resumes: clone(data.resumes) };
      if (seg.length === 1 && method === 'POST') {
        const kindInput = body.kind === undefined || body.kind === null || body.kind === '' ? 'master' : body.kind;
        if (!['master', 'tailored', 'optimized'].includes(kindInput)) {
          throw pushError(400, 'VALIDATION_ERROR', 'kind 必须为 master、tailored 或 optimized');
        }
        if (body.content && typeof body.content === 'object' && body.content.links !== undefined) {
          const linkErrors = validateLinks(body.content.links);
          if (linkErrors.length) throw pushError(400, 'VALIDATION_ERROR', `content.${linkErrors[0]}`);
        }
        const now = nowIso();
        const resume = normalizeResume({
          name: str(body.name).trim() || '未命名简历',
          kind: kindInput,
          jobId: resumeJobId(body.jobId),
          content: body.content || data.profile,
          changes: body.changes || [],
          note: body.note || '',
          revision: 1,
          history: [],
          ...(body.parentResumeId !== undefined ? { parentResumeId: body.parentResumeId } : {}),
          ...(body.sourceRevision !== undefined ? { sourceRevision: body.sourceRevision } : {}),
          createdAt: now,
          updatedAt: now,
        });
        data.resumes.push(resume);
        persist();
        return { resume: clone(resume) };
      }
      if (id === 'import' && method === 'POST' && seg.length === 2) {
        const filename = str(body.filename) || 'resume.txt';
        const lower = filename.toLowerCase();
        const extMatch = lower.match(/(\.[a-z0-9]+)$/);
        const ext = extMatch ? extMatch[1] : '';
        const DEMO_LIMIT_MSG = '演示模式仅支持 .txt / .md 文本简历；本地部署版支持 PDF / Word / 图片简历，请到本地运行体验';
        let text = str(body.text);
        if (['.pdf', '.docx', '.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
          throw pushError(400, 'DEMO_UNSUPPORTED_FORMAT', DEMO_LIMIT_MSG);
        }
        if (ext === '.json') {
          throw pushError(400, 'DEMO_UNSUPPORTED_FORMAT', '演示模式不支持 .json 简历文件；请使用 .txt / .md 文本简历，或直接粘贴简历文本');
        }
        if (ext && !['.txt', '.md', '.markdown'].includes(ext)) {
          throw pushError(400, 'DEMO_UNSUPPORTED_FORMAT', `演示模式不支持 ${ext} 简历文件；请使用 .txt / .md 文本简历，或直接粘贴简历文本`);
        }
        if (!text && body.base64) {
          if (['.txt', '.md', '.markdown', ''].includes(ext)) {
            try {
              const bin = typeof atob === 'function' ? atob(str(body.base64)) : Buffer.from(str(body.base64), 'base64').toString('binary');
              const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
              text = new TextDecoder('utf-8').decode(bytes);
            } catch {
              throw pushError(400, 'IMPORT_FAILED', '演示模式无法解码该文本文件，请直接粘贴简历文本');
            }
          } else {
            throw pushError(400, 'DEMO_UNSUPPORTED_FORMAT', DEMO_LIMIT_MSG);
          }
        }
        if (!text.trim()) throw pushError(400, 'TEXT_REQUIRED', '简历内容为空，请粘贴文本或选择 .txt / .md 文件');
        return { filename, text, chars: text.length };
      }
      if (id === 'structure' && method === 'POST' && seg.length === 2) {
        const text = str(body.text).trim();
        if (!text) throw pushError(400, 'VALIDATION_ERROR', '请提供简历文本（text）');
        return { ...resumeStructure({ text, layout: body.layout }), source: 'mock' };
      }
      if (id === 'optimize' && method === 'POST' && seg.length === 2) {
        const mode = body.mode === undefined || body.mode === null || body.mode === '' ? 'conservative' : body.mode;
        if (mode !== 'conservative' && mode !== 'aggressive') {
          throw pushError(400, 'VALIDATION_ERROR', 'mode 必须为 conservative 或 aggressive');
        }
        if (!body.profile || typeof body.profile !== 'object' || Array.isArray(body.profile)) {
          throw pushError(400, 'VALIDATION_ERROR', '请提供 profile 对象');
        }
        const profile = normalizeProfile(body.profile);
        let job = null;
        if (body.jobId !== undefined && body.jobId !== null && body.jobId !== '') {
          if (typeof body.jobId !== 'string') throw pushError(400, 'VALIDATION_ERROR', 'jobId 必须为字符串');
          job = findJob(body.jobId);
          if (!job) throw pushError(404, 'JOB_NOT_FOUND', '关联的岗位不存在');
        }
        if (body.local !== undefined && typeof body.local !== 'boolean') {
          throw pushError(400, 'VALIDATION_ERROR', 'local 必须为布尔值');
        }
        const local = body.local === true;
        return { ...optimizeResume({ profile, mode, job }), source: local ? 'local' : 'mock', local };
      }
      if (seg.length === 2 && id && (method === 'PUT' || method === 'DELETE')) {
        const idx = data.resumes.findIndex((r) => r.id === id);
        if (idx === -1) throw pushError(404, 'RESUME_NOT_FOUND', '未找到该简历版本');
        if (method === 'DELETE') {
          data.resumes.splice(idx, 1);
          persist();
          return { ok: true };
        }
        const current = data.resumes[idx];
        if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) {
          throw pushError(400, 'VALIDATION_ERROR', '简历名称不能为空');
        }
        if (body.content && typeof body.content === 'object' && body.content.links !== undefined) {
          const linkErrors = validateLinks(body.content.links);
          if (linkErrors.length) throw pushError(400, 'VALIDATION_ERROR', `content.${linkErrors[0]}`);
        }
        const currentRevision = normalizeResumeRevision(current.revision);
        if (body.expectedRevision !== undefined && body.expectedRevision !== null) {
          if (!Number.isInteger(body.expectedRevision) || body.expectedRevision < 1) {
            throw pushError(400, 'VALIDATION_ERROR', 'expectedRevision 必须为大于等于 1 的整数');
          }
          if (body.expectedRevision !== currentRevision) {
            const err = pushError(409, 'STALE_REVISION', '简历已被更新，请刷新或另存为新版本后再保存');
            err.details = { currentRevision, currentContentHash: hashResumeContent(current.content) };
            throw err;
          }
        }
        let contentInput = body.content !== undefined ? body.content : current.content;
        if (body.content !== undefined && body.content && typeof body.content === 'object' && !Object.prototype.hasOwnProperty.call(body.content, 'links')) {
          contentInput = { ...body.content, links: Array.isArray(current.content && current.content.links) ? clone(current.content.links) : [] };
        }
        let historyNext = Array.isArray(current.history) ? current.history : [];
        if (body.content !== undefined) {
          const nextContentPreview = normalizeProfile(contentInput);
          if (hashResumeContent(nextContentPreview) !== hashResumeContent(current.content)) {
            historyNext = appendResumeHistory(current.history, {
              createdAt: nowIso(),
              label: '保存前快照',
              reason: typeof body.historyReason === 'string' && body.historyReason.trim() ? body.historyReason.trim().slice(0, 80) : 'update-current',
              content: normalizeProfile(current.content),
            }, {
              normalizeContent: normalizeProfile,
              hash: hashResumeContent,
              makeId: () => createId('snap'),
            });
          }
        }
        const updated = normalizeResume({
          ...current,
          jobId: body.jobId !== undefined ? resumeJobId(body.jobId) : current.jobId,
          name: body.name !== undefined ? body.name.trim().slice(0, 100) : current.name,
          content: contentInput,
          note: body.note !== undefined ? body.note : current.note,
          changes: body.changes !== undefined ? body.changes : current.changes,
          revision: currentRevision + 1,
          history: historyNext,
          ...(body.parentResumeId !== undefined ? { parentResumeId: body.parentResumeId } : {}),
          ...(body.sourceRevision !== undefined ? { sourceRevision: body.sourceRevision } : {}),
          updatedAt: nowIso(),
        });
        updated.id = current.id;
        updated.createdAt = current.createdAt;
        data.resumes[idx] = updated;
        persist();
        return { resume: clone(presentResume(updated)) };
      }
    }

    /* ---- jobs ---- */
    if (head === 'jobs') {
      if (seg.length === 1 && method === 'GET') return { jobs: clone(data.jobs) };
      if (seg.length === 1 && method === 'POST') {
        const jdText = str(body.jdText);
        if (!jdText.trim()) throw pushError(400, 'JD_REQUIRED', '岗位描述（jdText）不能为空');
        validateTailoredDefault(body.useTailoredResume);
        if (body.priority !== undefined && body.priority !== null && body.priority !== '' && !['high', 'medium', 'low'].includes(body.priority)) {
          throw pushError(400, 'INVALID_PRIORITY', '优先级必须为 high、medium 或 low');
        }
        const parsedFields = parseJobFields(jdText);
        const parsed = normalizeParsedInput(parsedFields);
        // 与真实后端一致：允许前端提交手工修正后的 parsed 字段覆盖解析结果
        if (body.parsed && typeof body.parsed === 'object' && !Array.isArray(body.parsed)) {
          const provided = normalizeParsedInput(body.parsed);
          for (const key of ['keywords', 'responsibilities', 'requirements', 'skills']) {
            if (provided[key].length) parsed[key] = provided[key];
          }
        }
        const now = nowIso();
        const job = normalizeJob({
          title: str(body.title).trim() || parsedFields.title,
          company: str(body.company).trim() || parsedFields.company,
          location: str(body.location).trim() || parsedFields.location,
          salary: str(body.salary).trim() || parsedFields.salary,
          jdText,
          url: str(body.url).trim(),
          source: ['manual', 'paste', 'extension', 'demo'].includes(body.source) ? body.source : 'paste',
          priority: body.priority || 'medium',
          parsed,
          analysis: null,
          tailoredResumeId: null,
          status: 'new',
          greeting: { text: '', tips: [], updatedAt: '' },
          createdAt: now,
          updatedAt: now,
        });
        data.jobs.push(job);
        persist();
        return { job: clone(job) };
      }
      if (id === 'parse' && method === 'POST' && seg.length === 2) {
        const text = str(body.text).trim();
        if (!text) throw pushError(400, 'TEXT_REQUIRED', '请先粘贴岗位 JD 文本');
        return jobParse({ text });
      }
      if (id === 'parse-image' && method === 'POST' && seg.length === 2) {
        throw pushError(
          400,
          'VISION_REQUIRED',
          '演示模式不支持岗位截图识别；本地部署并配置支持图片理解的模型（如 qwen-vl-plus）后可用。也可以直接粘贴岗位 JD 文本体验解析，或安装浏览器插件采集岗位。'
        );
      }
      if (seg.length === 2 && id && method === 'PUT') {
        const current = findJob(id);
        if (!current) throw pushError(404, 'JOB_NOT_FOUND', '未找到该岗位');
        const job = { ...current };
        if ('useTailoredResume' in body) {
          validateTailoredDefault(body.useTailoredResume, hasTailoredResume(current, data.resumes));
          job.useTailoredResume = body.useTailoredResume;
        }
        if (body.title !== undefined && str(body.title).trim()) job.title = str(body.title).trim();
        if (body.company !== undefined && str(body.company).trim()) job.company = str(body.company).trim();
        for (const key of ['location', 'salary', 'url', 'notes']) {
          if (body[key] !== undefined) job[key] = str(body[key]).trim();
        }
        if (body.jdText !== undefined) {
          if (!str(body.jdText).trim()) throw pushError(400, 'JD_REQUIRED', '岗位描述不能为空');
          job.jdText = str(body.jdText);
        }
        if (body.priority !== undefined) {
          if (!['high', 'medium', 'low'].includes(body.priority)) {
            throw pushError(400, 'INVALID_PRIORITY', '优先级必须为 high、medium 或 low');
          }
          job.priority = body.priority;
        }
        if (body.status !== undefined) {
          if (typeof body.status !== 'string' || !JOB_STATUSES.includes(body.status.trim())) {
            throw pushError(400, 'INVALID_STATUS', '岗位状态必须为 new 或 greeted');
          }
          job.status = body.status.trim();
          if (job.greeting && typeof job.greeting === 'object' && job.greeting.undo) {
            delete job.greeting.undo;
          }
        }
        if (body.parsed && typeof body.parsed === 'object' && !Array.isArray(body.parsed)) {
          const provided = normalizeParsedInput(body.parsed);
          job.parsed = normalizeParsedInput(job.parsed);
          for (const key of Object.keys(provided)) {
            if (Object.hasOwn(body.parsed, key)) job.parsed[key] = provided[key];
          }
        }
        job.updatedAt = nowIso();
        Object.assign(current, job);
        persist();
        return { job: clone(job) };
      }
      if (seg.length === 2 && id && method === 'DELETE') {
        const idx = data.jobs.findIndex((j) => j.id === id);
        if (idx === -1) throw pushError(404, 'JOB_NOT_FOUND', '未找到该岗位');
        data.jobs.splice(idx, 1);
        persist();
        return { ok: true };
      }
      if (seg.length === 3 && id && sub === 'analyze' && method === 'POST') {
        const job = findJob(id);
        if (!job) throw pushError(404, 'JOB_NOT_FOUND', '未找到该岗位');
        const { profile } = resolveProfileForJob(id, body.resumeId);
        const { analysis } = jobAnalyze({ job, profile });
        analysis.updatedAt = nowIso();
        job.analysis = analysis;
        job.updatedAt = nowIso();
        persist();
        return { analysis: clone(analysis) };
      }
      if (seg.length === 3 && id && sub === 'tailor' && method === 'POST') {
        const job = findJob(id);
        if (!job) throw pushError(404, 'JOB_NOT_FOUND', '未找到该岗位');
        const { profile } = resolveProfileForJob(id, body.resumeId);
        const mode = typeof body.mode === 'string' && body.mode.trim() ? body.mode.trim().slice(0, 30) : 'standard';
        const result = tailorResume({ profile, job, mode });
        const now = nowIso();
        const resume = normalizeResume({
          name: result.name,
          kind: 'tailored',
          jobId: job.id,
          content: result.content,
          changes: result.changes,
          note: '',
          createdAt: now,
          updatedAt: now,
        });
        data.resumes.push(resume);
        job.tailoredResumeId = resume.id;
        job.updatedAt = now;
        persist();
        return { resume: clone(resume) };
      }
      if (seg.length === 3 && id && sub === 'greeting' && method === 'POST') {
        const job = findJob(id);
        if (!job) throw pushError(404, 'JOB_NOT_FOUND', '未找到该岗位');
        let source = null;
        if (body.useProfile === true) {
          source = data.profile;
        } else if (body.resumeId) {
          source = resolveProfileForJob(id, body.resumeId).profile;
        } else {
          const matchedApps = data.applications.filter((a) => a.jobId === job.id && a.resumeSnapshot && a.resumeSnapshot.content && typeof a.resumeSnapshot.content === 'object');
          source = matchedApps.length ? matchedApps[matchedApps.length - 1].resumeSnapshot.content : data.profile;
        }
        const profile = mergeGreetingProfile(source, data.profile);
        const result = jobGreeting({ job, profile });
        job.greeting = { text: result.text, tips: result.tips, updatedAt: nowIso() };
        job.status = 'greeted';
        job.updatedAt = nowIso();
        persist();
        return { greeting: clone(job.greeting), job: clone(job) };
      }
      if (seg.length === 3 && id && sub === 'greeting' && method === 'PUT') {
        const job = findJob(id);
        if (!job) throw pushError(404, 'JOB_NOT_FOUND', '未找到该岗位');
        const text = str(body.text).replace(/\r\n?/g, '\n').trim().slice(0, 4000);
        if (!text) throw pushError(400, 'GREETING_REQUIRED', '话术内容不能为空');
        const tipsInput = Array.isArray(body.tips) ? body.tips.map((t) => str(t).trim().slice(0, 360)).filter(Boolean).slice(0, 6) : null;
        const tips = tipsInput !== null
          ? tipsInput
          : (Array.isArray(job.greeting && job.greeting.tips) ? job.greeting.tips : []);
        const at = nowIso();
        job.greeting = { text, tips, updatedAt: at };
        job.updatedAt = at;
        persist();
        return { greeting: clone(job.greeting), job: clone(job) };
      }
    }

    /* ---- applications ---- */
    if (head === 'applications') {
      if (seg.length === 1 && method === 'GET') return { applications: clone(data.applications) };
      if (seg.length === 1 && method === 'POST') {
        const jobId = str(body.jobId).trim();
        if (!jobId) throw pushError(400, 'JOB_ID_REQUIRED', '缺少岗位 ID（jobId）');
        const job = findJob(jobId);
        if (!job) throw pushError(404, 'JOB_NOT_FOUND', '岗位不存在或已被删除');
        if (data.applications.some((a) => a.jobId === jobId)) {
          throw pushError(409, 'APPLICATION_EXISTS', '该岗位已存在投递记录，请直接推进已有投递的阶段');
        }
        const stageInput = body.stage === undefined || body.stage === null || body.stage === '' ? 'todo' : body.stage;
        if (typeof stageInput !== 'string' || !STAGES.includes(stageInput)) {
          throw pushError(400, 'INVALID_STAGE', '无效的投递阶段');
        }
        let resume = null;
        if (body.resumeId) {
          resume = findResume(String(body.resumeId));
          if (!resume) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
        }
        const now = nowIso();
        let resumeSnapshot = null;
        if (stageInput === 'resume_sent') {
          if (!resume) throw pushError(400, 'RESUME_REQUIRED', '进入「已发简历」前需要先绑定一份简历');
          resumeSnapshot = makeSnapshot(resume);
        }
        const app = normalizeApplication({
          jobId,
          stage: stageInput,
          resumeId: resume ? resume.id : null,
          resumeSnapshot,
          notes: str(body.notes),
          events: [{ id: createId('evt'), type: 'created', from: '', to: stageInput, at: now, note: '' }],
          interviews: [],
          createdAt: now,
          updatedAt: now,
        });
        data.applications.push(app);
        persist();
        return { application: clone(app) };
      }
      if (seg.length === 2 && id && method === 'PUT') {
        const app = findApplication(id);
        if (!app) throw pushError(404, 'APPLICATION_NOT_FOUND', '未找到该投递记录');
        if (body.notes !== undefined) {
          app.notes = str(body.notes);
        }
        app.updatedAt = nowIso();
        persist();
        return { application: clone(app) };
      }
      if (seg.length === 2 && id && method === 'DELETE') {
        const idx = data.applications.findIndex((a) => a.id === id);
        if (idx === -1) throw pushError(404, 'APPLICATION_NOT_FOUND', '未找到该投递记录');
        data.applications.splice(idx, 1);
        persist();
        return { ok: true };
      }
      if (seg.length === 3 && id && sub === 'stage' && method === 'POST') {
        const app = findApplication(id);
        if (!app) throw pushError(404, 'APPLICATION_NOT_FOUND', '未找到该投递记录');
        if (typeof body.stage !== 'string' || !STAGES.includes(body.stage)) {
          throw pushError(400, 'INVALID_STAGE', '无效的投递阶段');
        }
        let at = null;
        if (body.at !== undefined && body.at !== null && body.at !== '') {
          if (typeof body.at !== 'string' || Number.isNaN(Date.parse(body.at))) {
            throw pushError(400, 'INVALID_TIME', '时间格式无效，请使用 ISO 时间字符串');
          }
          at = body.at.trim();
        }
        applyStage(app, body.stage, { resumeId: body.resumeId, note: str(body.note), at });
        persist();
        return { application: clone(app) };
      }
      if (seg.length === 3 && id && sub === 'interviews' && method === 'POST') {
        const app = findApplication(id);
        if (!app) throw pushError(404, 'APPLICATION_NOT_FOUND', '未找到该投递记录');
        const round = str(body.round).trim();
        if (!round) throw pushError(400, 'ROUND_REQUIRED', '请填写面试轮次（如：一面、二面、HR 面）');
        if (typeof body.at !== 'string' || !body.at.trim()) {
          throw pushError(400, 'AT_REQUIRED', '请填写面试时间（字符串）');
        }
        const interviewAt = body.at.trim().slice(0, 80);
        const note = str(body.note).trim();
        const now = nowIso();
        if (!Array.isArray(app.interviews)) app.interviews = [];
        if (!Array.isArray(app.events)) app.events = [];
        app.interviews.push({ id: createId('itv'), round, at: interviewAt, note });
        const prevStage = app.stage || 'todo';
        if (['todo', 'contacted', 'resume_sent'].includes(prevStage)) {
          app.stage = 'interviewing';
          app.events.push({ id: createId('evt'), type: 'stage', from: prevStage, to: 'interviewing', at: now, note: `添加面试轮次：${round}` });
        }
        app.events.push({ id: createId('evt'), type: 'interview', from: prevStage, to: app.stage, at: now, note: `${round} · ${interviewAt}${note ? ` · ${note}` : ''}` });
        app.updatedAt = now;
        persist();
        return { application: clone(app) };
      }
    }

    /* ---- analytics ---- */
    if (head === 'analytics' && seg.length === 1 && method === 'GET') {
      return computeAnalytics();
    }

    /* ---- interviews ---- */
    if (head === 'interviews') {
      if (seg.length === 2 && id === 'reverse-summary' && method === 'GET') {
        return demoReverseSummary(query);
      }
      if (seg.length === 1 && method === 'GET') {
        return { interviews: clone(data.interviews) };
      }
      if (seg.length === 1 && method === 'POST') {
        return { interview: clone(createInterview(body)) };
      }
      if (seg.length === 2 && id && method === 'GET') {
        const it = findInterview(id);
        if (!it) throw pushError(404, 'INTERVIEW_NOT_FOUND', '未找到该模拟面试');
        return { interview: clone(it) };
      }
      if (seg.length === 2 && id && method === 'DELETE') {
        const idx = data.interviews.findIndex((x) => x.id === id);
        if (idx === -1) throw pushError(404, 'INTERVIEW_NOT_FOUND', '未找到该模拟面试');
        data.interviews.splice(idx, 1);
        persist();
        return { ok: true };
      }
      if (seg.length === 3 && id) {
        const interview = findInterview(id);
        if (!interview) throw pushError(404, 'INTERVIEW_NOT_FOUND', '未找到该模拟面试');
        if (sub === 'answer' && method === 'POST') return answerInterview(interview, body);
        if (sub === 'reverse' && method === 'POST') return demoReversePersist(interview, body);
        if (sub === 'finish' && method === 'POST') return { interview: clone(finishInterview(interview)) };
        if (sub === 'retry' && method === 'POST') return retryInterview(interview, body);
        if (sub === 'hint' && method === 'POST') return demoHint(interview, body);
        if (sub === 'example' && method === 'POST') return demoExample(interview, body);
        if (sub === 'retry-summary' && method === 'GET') return demoRetrySummary(interview, query);
      }
      if (seg.length === 5 && id && sub === 'questions' && seg[4] === 'rescore' && method === 'POST') {
        const interview = findInterview(id);
        if (!interview) throw pushError(404, 'INTERVIEW_NOT_FOUND', '未找到该模拟面试');
        return demoRescoreInterview(interview, seg[3]);
      }
    }

    /* ---- reviews ---- */
    if (head === 'reviews') {
      if (seg.length === 1 && method === 'GET') return { reviews: clone(data.reviews) };
      if (seg.length === 1 && method === 'POST') {
        const transcript = str(body.transcript).trim();
        if (!transcript) throw pushError(400, 'TRANSCRIPT_REQUIRED', '请粘贴面试逐字稿（transcript 不能为空）');
        if (transcript.length > 40000) throw pushError(400, 'TRANSCRIPT_TOO_LONG', '逐字稿过长（最多 40000 字）');
        const { items } = reviewExtract({ transcript });
        if (!items.length) throw pushError(400, 'EXTRACT_FAILED', '未能从逐字稿中提取问答，请使用「问：/答：」格式或分段记录');
        const { analysis } = reviewAnalyze({ items });
        const company = str(body.company).trim();
        const role = str(body.role).trim();
        const today = nowIso().slice(0, 10);
        const atInput = str(body.at).trim();
        const at = atInput || today;
        const title = str(body.title).trim() || `真实面试复盘 · ${atInput || at}`;
        const now = nowIso();
        const review = normalizeReview({
          title,
          company,
          role,
          at,
          transcript,
          extracted: items,
          analysis,
          createdAt: now,
        });
        data.reviews.push(review);
        persist();
        return { review: clone(review) };
      }
      if (seg.length === 2 && id && method === 'GET') {
        const r = findReview(id);
        if (!r) throw pushError(404, 'REVIEW_NOT_FOUND', '未找到该复盘记录');
        return { review: clone(r) };
      }
      if (seg.length === 2 && id && method === 'DELETE') {
        const idx = data.reviews.findIndex((r) => r.id === id);
        if (idx === -1) throw pushError(404, 'REVIEW_NOT_FOUND', '未找到该复盘记录');
        data.reviews.splice(idx, 1);
        persist();
        return { ok: true };
      }
    }

    /* ---- data ---- */
    if (head === 'data') {
      if (id === 'export' && method === 'GET' && seg.length === 2) {
        return {
          schemaVersion: SCHEMA_VERSION,
          exportedAt: nowIso(),
          profile: clone(data.profile),
          resumes: clone(data.resumes),
          jobs: clone(data.jobs),
          applications: clone(data.applications),
          interviews: clone(data.interviews),
          reviews: clone(data.reviews),
          greetingTemplates: clone(data.greetingTemplates),
        };
      }
      if (id === 'import' && method === 'POST' && seg.length === 2) {
        const incoming = body.data !== undefined ? body.data : body;
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw pushError(400, 'VALIDATION_ERROR', '请求体必须为 JSON 对象');
        }
        if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
          throw pushError(400, 'VALIDATION_ERROR', '请求体必须包含 data 对象');
        }
        const errors = validateImportData(incoming);
        if (errors.length) throw pushError(400, 'VALIDATION_ERROR', `导入数据校验失败：${errors.join('；')}`);
        const stamp = nowIso().replace(/[:.]/g, '-');
        const backup = `${stamp}.json`;
        try {
          store.setItem(DEMO_BACKUP_KEY, JSON.stringify({
            schemaVersion: SCHEMA_VERSION,
            exportedAt: nowIso(),
            profile: data.profile,
            resumes: data.resumes,
            jobs: data.jobs,
            applications: data.applications,
            interviews: data.interviews,
            reviews: data.reviews,
            greetingTemplates: data.greetingTemplates,
            settings: clone(settings),
          }));
        } catch { /* 备份失败不阻塞演示导入 */ }
        const prevSettings = clone(settings);
        data = normalizeLoaded(incoming);
        // 与真实后端 importAll 一致：导入只替换数据区，不影响本机设置
        settings = prevSettings;
        persist();
        return {
          ok: true,
          backup,
          counts: {
            resumes: data.resumes.length,
            jobs: data.jobs.length,
            applications: data.applications.length,
            interviews: data.interviews.length,
            reviews: data.reviews.length,
          },
        };
      }
    }

    throw pushError(404, 'NOT_FOUND', `演示模式未实现该接口：${method} /${seg.join('/')}`);
  }

  function validateProfileShape(profile, errors, prefix = 'profile') {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
      errors.push(`${prefix} 必须为对象`);
      return;
    }
    if (profile.basic !== undefined) {
      if (!profile.basic || typeof profile.basic !== 'object' || Array.isArray(profile.basic)) {
        errors.push(`${prefix}.basic 必须为对象`);
      } else {
        for (const field of ['name', 'title', 'email', 'phone', 'location', 'summary', 'photo']) {
          const v = profile.basic[field];
          if (v !== undefined && v !== null && typeof v !== 'string') errors.push(`${prefix}.basic.${field} 必须为字符串`);
        }
      }
    }
    if (profile.layout !== undefined) {
      if (!profile.layout || typeof profile.layout !== 'object' || Array.isArray(profile.layout)) {
        errors.push(`${prefix}.layout 必须为对象`);
      } else {
        for (const field of ['fontSize', 'lineHeight', 'marginMm', 'spacing']) {
          const v = profile.layout[field];
          if (v !== undefined && v !== null && typeof v !== 'number') errors.push(`${prefix}.layout.${field} 必须为数字`);
        }
      }
    }
    if (profile.customFields !== undefined && profile.customFields !== null) {
      if (!Array.isArray(profile.customFields)) {
        errors.push(`${prefix}.customFields 必须为数组`);
      } else {
        profile.customFields.forEach((field, index) => {
          if (!field || typeof field !== 'object' || Array.isArray(field)) {
            errors.push(`${prefix}.customFields[${index}] 必须为对象`);
            return;
          }
          for (const key of ['label', 'value']) {
            const v = field[key];
            if (v !== undefined && v !== null && typeof v !== 'string') errors.push(`${prefix}.customFields[${index}].${key} 必须为字符串`);
          }
        });
      }
    }
    if (profile.skills !== undefined) {
      if (!Array.isArray(profile.skills)) errors.push(`${prefix}.skills 必须为数组`);
      else if (profile.skills.some((x) => typeof x !== 'string')) errors.push(`${prefix}.skills 中的每一项必须为字符串`);
    }
    if (profile.skillLines !== undefined && profile.skillLines !== null) {
      if (!Array.isArray(profile.skillLines)) errors.push(`${prefix}.skillLines 必须为数组`);
      else profile.skillLines.forEach((line, index) => {
        if (!line || typeof line !== 'object' || Array.isArray(line)) {
          errors.push(`${prefix}.skillLines[${index}] 必须为对象`);
          return;
        }
        for (const key of ['label', 'content']) {
          const v = line[key];
          if (v !== undefined && v !== null && typeof v !== 'string') errors.push(`${prefix}.skillLines[${index}].${key} 必须为字符串`);
        }
      });
    }
    if (profile.sectionOrder !== undefined && profile.sectionOrder !== null) {
      if (!Array.isArray(profile.sectionOrder) || profile.sectionOrder.some((x) => typeof x !== 'string')) errors.push(`${prefix}.sectionOrder 必须为字符串数组`);
    }
    if (profile.sectionTitles !== undefined && profile.sectionTitles !== null) {
      if (!profile.sectionTitles || typeof profile.sectionTitles !== 'object' || Array.isArray(profile.sectionTitles)) errors.push(`${prefix}.sectionTitles 必须为对象`);
      else for (const [key, val] of Object.entries(profile.sectionTitles)) {
        if (typeof val !== 'string') errors.push(`${prefix}.sectionTitles.${key} 必须为字符串`);
      }
    }
    if (profile.customSections !== undefined && profile.customSections !== null) {
      if (!Array.isArray(profile.customSections)) errors.push(`${prefix}.customSections 必须为数组`);
      else profile.customSections.forEach((sec, index) => {
        if (!sec || typeof sec !== 'object' || Array.isArray(sec)) {
          errors.push(`${prefix}.customSections[${index}] 必须为对象`);
          return;
        }
        if (sec.kind !== undefined && !['entries', 'lines', 'text'].includes(sec.kind)) errors.push(`${prefix}.customSections[${index}].kind 必须为 entries、lines 或 text`);
        if (sec.lines !== undefined && !Array.isArray(sec.lines)) errors.push(`${prefix}.customSections[${index}].lines 必须为数组`);
        if (sec.items !== undefined && !Array.isArray(sec.items)) errors.push(`${prefix}.customSections[${index}].items 必须为数组`);
        for (const field of ['id', 'title']) {
          const v = sec[field];
          if (v !== undefined && v !== null && typeof v !== 'string') errors.push(`${prefix}.customSections[${index}].${field} 必须为字符串`);
        }
      });
    }
    if (profile.items !== undefined) {
      if (!Array.isArray(profile.items)) {
        errors.push(`${prefix}.items 必须为数组`);
      } else {
        profile.items.forEach((item, index) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            errors.push(`${prefix}.items[${index}] 必须为对象`);
            return;
          }
          if (item.type !== undefined && !ITEM_TYPES.includes(item.type)) {
            errors.push(`${prefix}.items[${index}].type 必须为 education、experience 或 project`);
          }
          if (item.bullets !== undefined && !Array.isArray(item.bullets)) errors.push(`${prefix}.items[${index}].bullets 必须为数组`);
          if (item.tags !== undefined && !Array.isArray(item.tags)) errors.push(`${prefix}.items[${index}].tags 必须为数组`);
          for (const field of ['title', 'org', 'role', 'start', 'end', 'id']) {
            const v = item[field];
            if (v !== undefined && v !== null && typeof v !== 'string') errors.push(`${prefix}.items[${index}].${field} 必须为字符串`);
          }
        });
      }
    }
    if (profile.links !== undefined && profile.links !== null) {
      for (const message of validateLinks(profile.links)) errors.push(`${prefix}.${message}`);
    }
  }

  /** 与 packages/shared/model.mjs 的 validateImportData 保持一致的校验规则 */
  function validateImportData(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return ['导入数据必须为 JSON 对象'];
    const errors = [];
    if (input.schemaVersion !== undefined && input.schemaVersion !== null && input.schemaVersion !== SCHEMA_VERSION) {
      errors.push(`schemaVersion 必须为 ${SCHEMA_VERSION}（当前为 ${String(input.schemaVersion)}）`);
    }
    if (input.profile === undefined) errors.push('缺少 profile 对象');
    else validateProfileShape(input.profile, errors, 'profile');
    for (const name of ['resumes', 'jobs', 'applications', 'interviews', 'reviews']) {
      if (input[name] === undefined) {
        errors.push(`缺少 ${name} 数组`);
        continue;
      }
      if (!Array.isArray(input[name])) {
        errors.push(`${name} 必须为数组`);
        continue;
      }
      input[name].forEach((entry, index) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`${name}[${index}] 必须为对象`);
          return;
        }
        if (entry.id !== undefined && typeof entry.id !== 'string') errors.push(`${name}[${index}].id 必须为字符串`);
        if (name === 'jobs' && entry.useTailoredResume !== undefined && typeof entry.useTailoredResume !== 'boolean') {
          errors.push(`jobs[${index}].useTailoredResume 必须为布尔值`);
        }
      });
    }
    if (Array.isArray(input.resumes)) {
      input.resumes.forEach((resume, index) => {
        if (!resume || typeof resume !== 'object' || Array.isArray(resume)) return;
        if (resume.kind !== undefined && !['master', 'tailored', 'optimized'].includes(resume.kind)) {
          errors.push(`resumes[${index}].kind 必须为 master、tailored 或 optimized`);
        }
        if (resume.content !== undefined) validateProfileShape(resume.content, errors, `resumes[${index}].content`);
        if (resume.changes !== undefined && !Array.isArray(resume.changes)) errors.push(`resumes[${index}].changes 必须为数组`);
        if (resume.revision !== undefined && resume.revision !== null && (!Number.isInteger(resume.revision) || resume.revision < 1)) {
          errors.push(`resumes[${index}].revision 必须为大于等于 1 的整数`);
        }
        if (resume.history !== undefined && resume.history !== null) {
          if (!Array.isArray(resume.history)) errors.push(`resumes[${index}].history 必须为数组`);
          else resume.history.forEach((entry, hIndex) => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
              errors.push(`resumes[${index}].history[${hIndex}] 必须为对象`);
              return;
            }
            if (entry.content !== undefined) validateProfileShape(entry.content, errors, `resumes[${index}].history[${hIndex}].content`);
          });
        }
      });
    }
    if (input.greetingTemplates !== undefined && input.greetingTemplates !== null) {
      if (!Array.isArray(input.greetingTemplates)) errors.push('greetingTemplates 必须为数组');
      else input.greetingTemplates.forEach((entry, index) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`greetingTemplates[${index}] 必须为对象`);
          return;
        }
        if (entry.id !== undefined && typeof entry.id !== 'string') errors.push(`greetingTemplates[${index}].id 必须为字符串`);
        if (entry.segments !== undefined && !Array.isArray(entry.segments)) errors.push(`greetingTemplates[${index}].segments 必须为数组`);
      });
    }
    return errors;
  }

  /* -------------------------- 面试辅助 -------------------------- */
  function questionCountForDuration(durationMin) {
    const d = Number(durationMin);
    if (!Number.isFinite(d) || d <= 0) return 5;
    if (d <= 15) return 5;
    if (d <= 30) return 6;
    if (d <= 45) return 8;
    return 9;
  }

  function interviewTitle(job, round) {
    const company = job && job.company ? str(job.company).trim() : '';
    const label = company || '综合';
    if (label === '综合' && (!round || round === '综合')) return '模拟面试 · 综合练习';
    return `模拟面试 · ${label} ${round || '综合'}`;
  }

  function makeQuestion({ text, kind, index, isFollowUp = false, rootId = null, at, sourceJobId = null, sourceJobTitle = "", sourceCompany = "", competency = "", source = "", origin = "", fingerprint = "", resumeVersion = null, retryOfQuestionId = "", attemptMode = "" }) {
    const qid = createId("q");
    const q = {
      id: qid,
      index,
      text,
      kind: kind || "behavior",
      answer: "",
      askedAt: at || nowIso(),
      answeredAt: null,
      evaluation: null,
      isFollowUp: Boolean(isFollowUp),
      rootId: isFollowUp ? (rootId || null) : qid,
      origin: origin || (isFollowUp ? "follow_up" : "planned"),
    };
    if (sourceJobId) q.sourceJobId = sourceJobId;
    if (sourceJobTitle) q.sourceJobTitle = str(sourceJobTitle);
    if (sourceCompany) q.sourceCompany = str(sourceCompany);
    if (competency) q.competency = str(competency);
    if (source) q.source = str(source);
    if (fingerprint) q.fingerprint = str(fingerprint);
    if (resumeVersion) q.resumeVersion = clone(resumeVersion);
    if (retryOfQuestionId) q.retryOfQuestionId = str(retryOfQuestionId);
    if (attemptMode) q.attemptMode = str(attemptMode);
    return q;
  }

  function buildSession({ job, snapshot, style, round, durationMin, planned, at, mode = "real", snapshotRef = null, sourceApplicationId = null, practice = null, retryOf = null, retryQuestion = null, retryScopeKey = "", attemptMode = "independent", constraint = "", attemptOf = null, firstQuestion = null }) {
    const first = planned[0] || { text: "请先做一个 1-2 分钟的自我介绍，重点说说你与目标岗位最相关的经历和优势。", kind: "opening" };
    const firstQ = firstQuestion || makeQuestion({
      text: first.text,
      kind: first.kind,
      index: 0,
      isFollowUp: false,
      at,
      sourceJobId: job ? job.id : null,
      sourceJobTitle: job ? job.title : "",
      sourceCompany: job ? job.company : "",
      competency: first.competency || "",
      source: first.source || "",
      fingerprint: "",
      origin: retryOf ? "retry" : "planned",
    });
    const session = normalizeInterview({
      jobId: job ? job.id : null,
      resumeId: snapshot.resumeId || null,
      resumeSnapshot: snapshot,
      title: interviewTitle(job, round),
      style,
      round,
      durationMin,
      status: "in_progress",
      questions: [firstQ],
      planned: planned.map((q) => ({ text: q.text, kind: q.kind || "behavior", ...(q.competency ? { competency: q.competency } : {}), ...(q.source ? { source: q.source } : {}) })),
      currentIndex: 0,
      startedAt: at,
      endedAt: null,
      report: null,
      source: "mock",
      mode,
      evaluationVersion: 2,
      snapshotRef: snapshotRef || {
        source: snapshot && snapshot.resumeId ? "resume" : "profile",
        applicationId: sourceApplicationId || null,
        resumeId: snapshot?.resumeId || null,
        name: snapshot?.name || "",
        lockedAt: snapshot?.lockedAt || at,
      },
      sourceApplicationId: sourceApplicationId || null,
      reverse: { items: [], updatedAt: at },
      attempts: [],
      followUpCount: 0,
      createdAt: at,
      updatedAt: at,
      ...(practice ? { practice } : {}),
      ...(retryOf ? { retryOf } : {}),
      ...(retryQuestion ? { retryQuestion } : {}),
      ...(retryScopeKey ? { retryScopeKey } : {}),
      ...(retryOf ? { attemptMode, assisted: attemptMode !== "independent", hints: [], exampleViewedAt: null, example: null, constraint: str(constraint).slice(0, 200), attemptOf } : {}),
    });
    return session;
  }

  /** 解析本次会话应使用的简历快照：投递快照 > 指定简历 > 当前个人经历库 */
  function resolveInterviewSnapshot({ jobId, resumeId, at }) {
    if (jobId) {
      const apps = data.applications
        .filter((a) => a.jobId === jobId && a.resumeSnapshot && typeof a.resumeSnapshot.content === "object")
        .sort((a, b) => str(b.updatedAt || "").localeCompare(str(a.updatedAt || "")));
      if (apps.length) {
        const snap = apps[0].resumeSnapshot;
        return {
          resumeId: snap.resumeId || null,
          name: str(snap.name) || "简历快照",
          content: clone(snap.content),
          lockedAt: at,
        };
      }
    }
    if (resumeId) {
      const resume = findResume(String(resumeId));
      if (!resume) throw pushError(404, "RESUME_NOT_FOUND", "简历不存在或已被删除");
      return makeSnapshot(resume);
    }
    return { resumeId: null, name: "个人经历库", content: clone(data.profile), lockedAt: at };
  }

  function resolveInterviewSnapshotWithRef({ mode, jobId, resumeId, practice, at }) {
    let snapshot = null;
    let source = "profile";
    let sourceApplicationId = null;
    if (mode === "practice") {
      if (resumeId) {
        const resume = findResume(String(resumeId));
        if (!resume) throw pushError(404, "RESUME_NOT_FOUND", "简历不存在或已被删除");
        snapshot = makeSnapshot(resume);
        source = "resume";
      } else if (practice && practice.baseInterviewId) {
        const base = findInterview(practice.baseInterviewId);
        if (base && base.resumeSnapshot && typeof base.resumeSnapshot.content === "object") {
          const snap = base.resumeSnapshot;
          snapshot = { resumeId: snap.resumeId || null, name: str(snap.name) || "简历快照", content: clone(snap.content), lockedAt: at };
          source = "interview";
        }
      }
    }
    // W5 集成：专项训练不读取投递快照（仅显式简历版本 / 练习依据会话 / 当前个人经历库）
    if (!snapshot && mode !== "practice" && jobId) {
      const apps = data.applications
        .filter((a) => a.jobId === jobId && a.resumeSnapshot && typeof a.resumeSnapshot.content === "object")
        .sort((a, b) => str(b.updatedAt || "").localeCompare(str(a.updatedAt || "")));
      if (apps.length) {
        const snap = apps[0].resumeSnapshot;
        snapshot = { resumeId: snap.resumeId || null, name: str(snap.name) || "简历快照", content: clone(snap.content), lockedAt: at };
        source = "application";
        sourceApplicationId = apps[0].id || null;
      }
    }
    if (!snapshot && resumeId) {
      const resume = findResume(String(resumeId));
      if (!resume) throw pushError(404, "RESUME_NOT_FOUND", "简历不存在或已被删除");
      snapshot = makeSnapshot(resume);
      source = "resume";
    }
    if (!snapshot) {
      snapshot = { resumeId: null, name: "个人经历库", content: clone(data.profile), lockedAt: at };
      source = "profile";
    }
    const snapshotRef = {
      source,
      applicationId: sourceApplicationId,
      resumeId: snapshot.resumeId || null,
      name: snapshot.name || "",
      lockedAt: snapshot.lockedAt || at,
    };
    return { snapshot, snapshotRef, sourceApplicationId };
  }

  function createInterview(params) {
    const style = ["gentle", "standard", "stress"].includes(params.style) ? params.style : "standard";
    const round = str(params.round).trim() || "综合";
    if (round.length > 20) throw pushError(400, "INVALID_ROUND", "面试轮次名称过长");
    const durationMin = Number(params.durationMin) || 15;
    if (!Number.isFinite(durationMin) || durationMin < 5 || durationMin > 120) {
      throw pushError(400, "INVALID_DURATION", "面试时长需在 5 到 120 分钟之间");
    }
    let mode = "real";
    if (params.mode !== undefined && params.mode !== null && params.mode !== "") {
      const m = str(params.mode).trim().toLowerCase();
      if (m !== "real" && m !== "practice") throw pushError(400, "INVALID_MODE", "面试模式无效，可选 real / practice");
      mode = m;
    }
    let practice = null;
    if (mode === "practice") {
      const p = params.practice && typeof params.practice === "object" && !Array.isArray(params.practice) ? params.practice : {};
      const scope = p.scope === undefined || p.scope === null || p.scope === "" ? "full" : str(p.scope).trim();
      if (scope !== "full" && scope !== "single_ability") throw pushError(400, "INVALID_PRACTICE_SCOPE", "专项训练范围无效，可选 full / single_ability");
      const ability = str(p.ability).slice(0, 80);
      if (scope === "single_ability" && !ability) throw pushError(400, "INVALID_PRACTICE_SCOPE", "单一能力专项训练需要指定能力项");
      practice = { scope, ability, baseInterviewId: p.baseInterviewId ? str(p.baseInterviewId).slice(0, 120) : null, baseQuestionId: p.baseQuestionId ? str(p.baseQuestionId).slice(0, 120) : null };
    }
    let job = null;
    if (params.jobId) {
      job = findJob(String(params.jobId));
      if (!job) throw pushError(404, "JOB_NOT_FOUND", "岗位不存在或已被删除");
    }
    const now = nowIso();
    const { snapshot, snapshotRef, sourceApplicationId } = resolveInterviewSnapshotWithRef({ mode, jobId: job ? job.id : null, resumeId: params.resumeId || null, practice, at: now });
    const count = questionCountForDuration(durationMin);
    const { questions: plan } = interviewStart({
      job,
      resume: snapshot,
      style,
      round,
      durationMin,
      count,
      knowledge: [],
    });
    const interview = buildSession({
      job,
      snapshot,
      style,
      round,
      durationMin,
      planned: plan,
      at: now,
      mode,
      snapshotRef,
      sourceApplicationId,
      practice,
      retryOf: null,
    });
    data.interviews.push(interview);
    persist();
    return interview;
  }

  function answerInterview(interview, body) {
    if (interview.status === 'completed') {
      throw pushError(400, 'INTERVIEW_COMPLETED', '本次模拟面试已结束，无法继续作答');
    }
    const skipped = body.skipped === true;
    const rawAnswer = typeof body.answer === 'string' ? body.answer : '';
    const answer = rawAnswer.trim();
    if (!skipped) {
      if (!answer) throw pushError(400, 'EMPTY_ANSWER', '回答不能为空，请先输入你的回答再提交');
      if (answer.length > 8000) throw pushError(400, 'ANSWER_TOO_LONG', '回答内容过长（最多 8000 字）');
    }
    const now = nowIso();
    const questions = Array.isArray(interview.questions) ? interview.questions : [];
    const questionId = typeof body.questionId === 'string' && body.questionId.trim() ? body.questionId.trim() : null;

    let target = null;
    if (questionId) {
      target = questions.find((q) => q && q.id === questionId) || null;
      if (!target) throw pushError(404, 'QUESTION_NOT_FOUND', '未找到对应的题目');
      if (target.answeredAt) throw pushError(400, 'ALREADY_ANSWERED', '该题目已经作答，不能重复提交');
    } else {
      for (let i = questions.length - 1; i >= 0; i -= 1) {
        if (questions[i] && !questions[i].answeredAt) { target = questions[i]; break; }
      }
      if (!target) {
        const ci = Number(interview.currentIndex);
        if (Number.isInteger(ci) && ci >= 0 && ci < questions.length && questions[ci] && !questions[ci].answeredAt) {
          target = questions[ci];
        }
      }
      if (!target) throw pushError(400, 'ALREADY_ANSWERED', '当前没有待作答的题目（所有题目均已作答）');
    }

    const history = questions
      .filter((q) => q && q.answeredAt && q !== target && q.id !== target.id)
      .map((q) => ({
        id: q.id || null,
        question: q.text,
        text: q.text,
        kind: q.kind,
        answer: q.answer || '',
        score: q.evaluation && demoP0StatusOf(q.evaluation) === 'scored' && Number.isFinite(Number(q.evaluation.score)) ? Number(q.evaluation.score) : null,
        isFollowUp: Boolean(q.isFollowUp),
        rootId: q.rootId || null,
      }));

    let evaluation;
    let followUp = null;
    if (skipped) {
      evaluation = demoP0SkippedEvaluation();
    } else {
      const evaluated = buildEvaluation(target.text, answer, interview.style);
      evaluation = evaluated.evaluation;
      followUp = evaluated.followUp;
    }
    const safeFollowUp = evaluation.status === 'scored' ? followUp : null;
    target.answer = skipped ? '' : answer;
    if (!target.askedAt) target.askedAt = now;
    target.answeredAt = now;
    target.evaluation = evaluation;
    if (skipped) {
      target.skipped = true;
      target.skippedAt = now;
    }

    const plannedList = (Array.isArray(interview.planned) && interview.planned.length
      ? interview.planned
      : questions.filter((q) => !q.isFollowUp).map((q) => ({ text: q.text, kind: q.kind })))
      .map((q) => (typeof q === 'string' ? { text: q, kind: 'behavior' } : { text: str(q && q.text), kind: str(q && q.kind) || 'behavior', ...(q && q.competency ? { competency: q.competency } : {}) }))
      .filter((q) => q.text);
    const plannedCount = plannedList.length || 1;
    const maxQuestions = Math.max(3, plannedCount) + 3;
    const answeredCount = questions.filter((q) => q && q.answeredAt).length;
    const rootKey = target.rootId || target.id;
    let depth = target.isFollowUp ? 1 : 0;
    for (const h of history) {
      if (h.isFollowUp && (h.rootId || null) === rootKey) depth += 1;
    }
    const totalFollowUps = Number(interview.followUpCount) || 0;
    const followUpText = safeFollowUp ? str(safeFollowUp).trim() : '';
    const isFollowUpQuestion = Boolean(target.isFollowUp || target.origin === 'follow_up');
    let parentAnswer = '';
    if (isFollowUpQuestion) {
      const parent = history.find((h) => h && !h.isFollowUp && (h.id === rootKey || h.rootId === rootKey));
      if (parent && parent.answer) parentAnswer = parent.answer;
      else {
        const answeredList = history.filter((h) => h && h.answer);
        const nonFollow = [...answeredList].reverse().find((h) => !h.isFollowUp);
        parentAnswer = (nonFollow || answeredList[answeredList.length - 1] || {}).answer || '';
      }
    }
    const noNewInfo = isFollowUpQuestion && !demoExtractNewInfo(parentAnswer, answer).hasNewInfo;

    let shouldFollowUp = false;
    let stopReason = null;
    // 与 packages/interview/p0-followup.mjs（W5 裁决顺序）一致：
    // skipped → invalid_answer → not_scored → no_new_info → depth_limit → total_limit → max_questions → answered_enough
    if (evaluation.status === 'skipped') stopReason = 'skipped';
    else if (evaluation.status === 'invalid_answer') stopReason = 'invalid_answer';
    else if (evaluation.status === 'scoring_failed' || evaluation.status === 'not_assessed') stopReason = 'not_scored';
    else if (noNewInfo) stopReason = 'no_new_info';
    else if (depth >= 1) stopReason = 'depth_limit';
    else if (totalFollowUps >= 3) stopReason = 'total_limit';
    else if (answeredCount + 1 > maxQuestions) stopReason = 'max_questions';
    else if (!followUpText) stopReason = 'answered_enough';
    else shouldFollowUp = true;

    let nextQuestion = null;
    if (shouldFollowUp) {
      interview.followUpCount = totalFollowUps + 1;
      nextQuestion = makeQuestion({
        text: followUpText,
        kind: target.kind,
        index: questions.length,
        isFollowUp: true,
        rootId: rootKey,
        at: now,
        sourceJobId: target.sourceJobId || interview.jobId || null,
        sourceJobTitle: target.sourceJobTitle || '',
        sourceCompany: target.sourceCompany || '',
        competency: target.competency || '',
        origin: 'follow_up',
        fingerprint: target.fingerprint || '',
        resumeVersion: target.resumeVersion || null,
      });
      questions.push(nextQuestion);
      interview.questions = questions;
      interview.currentIndex = nextQuestion.index;
    } else if (answeredCount + 1 <= maxQuestions) {
      const norm = (t) => str(t).replace(/\s+/g, '').toLowerCase();
      const askedKeys = new Set(history.map((h) => norm(h.question)));
      askedKeys.add(norm(target.text));
      const nextPlanned = plannedList.find((p) => !askedKeys.has(norm(p.text)));
      if (nextPlanned) {
        nextQuestion = makeQuestion({
          text: nextPlanned.text,
          kind: nextPlanned.kind,
          index: questions.length,
          isFollowUp: false,
          at: now,
          sourceJobId: target.sourceJobId || interview.jobId || null,
          sourceJobTitle: target.sourceJobTitle || '',
          sourceCompany: target.sourceCompany || '',
          competency: nextPlanned.competency || '',
          origin: 'planned',
          fingerprint: target.fingerprint || '',
          resumeVersion: target.resumeVersion || null,
        });
        questions.push(nextQuestion);
        interview.questions = questions;
        interview.currentIndex = nextQuestion.index;
      } else {
        interview.questions = questions;
        interview.currentIndex = questions.length;
      }
    } else {
      interview.questions = questions;
      interview.currentIndex = questions.length;
    }

    target.followUpDecision = {
      shouldFollowUp,
      stopReason,
      budget: {
        sameQuestionFollowUps: depth,
        totalFollowUps: Number(interview.followUpCount) || 0,
        maxSameQuestion: 1,
        maxTotal: 3,
      },
      at: now,
    };
    interview.updatedAt = now;
    persist();
    return {
      interview: clone(interview),
      evaluation: clone(evaluation),
      nextQuestion: nextQuestion ? clone(nextQuestion) : null,
      followUpDecision: clone(target.followUpDecision),
      stopReason,
    };
  }

  function demoExtractReverses(interview) {
    if (!interview || typeof interview !== 'object') return [];
    const rev = interview.reverse;
    if (rev && typeof rev === 'object' && !Array.isArray(rev) && Array.isArray(rev.items)) return rev.items;
    if (Array.isArray(rev)) return rev;
    if (rev && typeof rev === 'object' && rev.question) return [rev];
    if (Array.isArray(interview.reverses)) return interview.reverses;
    return [];
  }

  const DEMO_REVERSE_LABELS = {
    role: '岗位职责', team: '团队情况', salary: '薪资待遇', process: '面试流程',
    growth: '成长发展', business: '业务方向', feedback: '表现反馈', result: '面试结果', end: '结束', other: '其他',
  };

  function demoReverseIntent(question) {
    const q = str(question);
    if (/薪资|工资|待遇|薪|福利|期权|五险|公积金/.test(q)) return 'salary';
    if (/团队|氛围|文化|同事|汇报|管理|leader|上级|组织/.test(q)) return 'team';
    if (/加班|作息|远程|办公|出差|地点/.test(q)) return 'team';
    if (/流程|轮次|多久|后续|通知|反馈时间/.test(q)) return 'process';
    if (/成长|培养|培训|晋升|发展|学习|考核|绩效/.test(q)) return 'growth';
    if (/业务|产品|项目|方向|规划|挑战|客户|市场/.test(q)) return 'business';
    if (/刚才|哪段|表现|评价|建议|不足/.test(q)) return 'feedback';
    if (/能不能|会不会|录用|通过|offer|结果/.test(q)) return 'result';
    if (/没别的问题|结束了|再见|结束/.test(q)) return 'end';
    if (/职责|做什么|工作内容|岗位/.test(q)) return 'role';
    return 'other';
  }

  function demoReverseBoundary(intent) {
    if (intent === 'salary' || intent === 'team') return { boundary: 'needs_confirmation', boundaries: ['no_internal_facts', 'based_on_jd'] };
    if (intent === 'result') return { boundary: 'no_commitment', boundaries: ['no_commitment'] };
    return { boundary: 'ok', boundaries: [] };
  }

  function demoReversePersist(interview, body = {}) {
    const question = str(body.question).trim();
    if (!question) throw pushError(400, 'QUESTION_REQUIRED', '请输入你想反问的问题');
    if (question.length > 500) throw pushError(400, 'QUESTION_TOO_LONG', '反问内容过长（最多 500 字）');
    const job = interview.jobId ? findJob(interview.jobId) : null;
    const history = (Array.isArray(interview.questions) ? interview.questions : [])
      .filter((q) => q && q.answeredAt)
      .map((q) => ({ question: q.text, answer: q.answer || '', questionId: q.id }));
    const result = interviewReverse({ job, question, history });
    const intent = demoReverseIntent(question);
    const { boundary, boundaries } = demoReverseBoundary(intent);
    let answer = str(result.answer);
    if (intent === 'result' && !/以实际.*为准|正式通知/.test(answer)) answer += '具体结果请以正式通知为准。';
    if (boundary !== 'ok' && !/以实际.*为准|以正式.*为准/.test(answer)) answer += '具体信息以实际沟通为准。';
    const citations = [];
    if (intent === 'feedback') {
      for (const h of history.slice(-2)) {
        const text = str(h.answer);
        if (!text) continue;
        const sentence = text.split(/[。！？!?\n；;]/).map((x) => x.trim()).find((x) => x.length >= 4) || text.slice(0, 40);
        const ev = demoP0EvidenceFor(text, sentence);
        if (ev) citations.push({ questionId: h.questionId || null, quote: ev.quote, start: ev.start, end: ev.end });
        if (citations.length >= 2) break;
      }
    }
    const at = nowIso();
    const item = {
      id: createId('revq'),
      question,
      answer,
      intent,
      intentLabel: DEMO_REVERSE_LABELS[intent] || '其他',
      boundary,
      boundaries,
      citations,
      phase: body.phase === 'ending' ? 'ending' : 'during',
      at,
    };
    const existing = demoExtractReverses(interview);
    interview.reverse = { items: [...existing, item], updatedAt: at };
    interview.updatedAt = at;
    persist();
    return {
      answer,
      reverse: clone(item),
      reverses: clone(interview.reverse.items),
      intent,
      intentLabel: item.intentLabel,
      boundary,
      boundaries,
      citations: clone(citations),
      interview: clone(interview),
    };
  }

  function demoReverseSummary(query = {}) {
    const jobIdFilter = query && query.jobId ? String(query.jobId) : '';
    const groupsMap = new Map();
    let total = 0;
    for (const itv of data.interviews) {
      const items = demoExtractReverses(itv);
      if (!items.length) continue;
      if (jobIdFilter && (itv.jobId || '') !== jobIdFilter) continue;
      const key = itv.jobId || '';
      let g = groupsMap.get(key);
      if (!g) {
        const job = key ? findJob(key) : null;
        g = { jobId: key || null, jobTitle: job ? job.title : '综合练习', company: job ? job.company : '', count: 0, items: [] };
        groupsMap.set(key, g);
      }
      for (const item of items) {
        g.count += 1;
        total += 1;
        g.items.push({ interviewId: itv.id, interviewTitle: itv.title || '模拟面试', startedAt: itv.startedAt || itv.createdAt || null, ...clone(item) });
      }
    }
    return { groups: [...groupsMap.values()], total };
  }

  function demoPracticeTarget(interview, body = {}) {
    const isRetry = Boolean(interview && interview.retryQuestion && (interview.retryOf || interview.attemptOf));
    if (!isRetry) throw pushError(400, 'NOT_RETRY_SESSION', '只有复练会话可以获取提示或示范');
    const questions = Array.isArray(interview.questions) ? interview.questions : [];
    if (questions.some((q) => q && q.answeredAt)) {
      throw pushError(400, 'ATTEMPT_ALREADY_ANSWERED', '该题已作答，不能再获取提示或查看示范');
    }
    const target = body.questionId ? questions.find((q) => q && q.id === body.questionId) : questions.find((q) => q && !q.answeredAt);
    if (!target) throw pushError(404, 'QUESTION_NOT_FOUND', '未找到对应的题目');
    if (target.answeredAt) throw pushError(400, 'ATTEMPT_ALREADY_ANSWERED', '该题目已作答，不能再获取提示或示范');
    return target;
  }

  function demoHint(interview, body = {}) {
    demoPracticeTarget(interview, body);
    const now = nowIso();
    const text = '提示：先直接回应问题，再按“背景—你的关键动作—结果/指标—代价或护栏”组织，结合你真实做过的项目说明。';
    interview.hints = Array.isArray(interview.hints) ? interview.hints : [];
    interview.hints.push({ at: now, level: 1, text, requested: true });
    if (interview.attemptMode !== 'after_example') interview.attemptMode = 'hinted';
    interview.assisted = interview.attemptMode !== 'independent';
    interview.questions = (Array.isArray(interview.questions) ? interview.questions : []).map((q) =>
      q && !q.answeredAt ? { ...q, attemptMode: interview.attemptMode } : q
    );
    interview.updatedAt = now;
    persist();
    return { hint: { text, level: 1 }, attemptMode: interview.attemptMode, interview: clone(interview) };
  }

  function demoExample(interview, body = {}) {
    demoPracticeTarget(interview, body);
    const now = nowIso();
    const text = '示范：可以按“结论—背景—行动—结果—复盘”组织回答：先给结论，再说明你个人负责的动作与取舍，用真实数字说明结果，并补充代价或护栏。';
    interview.example = { text, at: now };
    interview.exampleViewedAt = now;
    interview.attemptMode = 'after_example';
    interview.assisted = true;
    interview.questions = (Array.isArray(interview.questions) ? interview.questions : []).map((q) =>
      q && !q.answeredAt ? { ...q, attemptMode: 'after_example' } : q
    );
    interview.updatedAt = now;
    persist();
    return { example: clone(interview.example), attemptMode: interview.attemptMode, interview: clone(interview) };
  }

  function demoRetrySummary(original, query = {}) {
    let targetOriginal = original;
    let desiredQid = query && query.questionId ? String(query.questionId) : '';
    if (original && original.retryQuestion && (original.retryOf || original.attemptOf)) {
      const origId = (original.attemptOf && original.attemptOf.interviewId) || original.retryOf;
      targetOriginal = data.interviews.find((it) => it && it.id === origId) || original;
      if (!desiredQid) desiredQid = str(original.retryQuestion.questionId || original.retryQuestion.id);
    }
    const qid = desiredQid;
    const attempts = (Array.isArray(targetOriginal.attempts) ? targetOriginal.attempts : [])
      .filter((a) => !qid || a.questionId === qid)
      .map((a) => {
        const sess = data.interviews.find((it) => it && it.id === a.sessionId) || null;
        const firstQ = sess && Array.isArray(sess.questions) ? sess.questions[0] : null;
        const evRaw = firstQ && firstQ.evaluation && typeof firstQ.evaluation === 'object' ? firstQ.evaluation : null;
        const evStatus = evRaw ? demoP0StatusOf(evRaw) : null;
        const ev = evStatus === 'scored' ? evRaw : null;
        const mode = (sess && sess.attemptMode) || a.attemptMode || 'independent';
        const answered = Boolean(firstQ && firstQ.answeredAt);
        return {
          ...clone(a),
          attemptId: a.id,
          mode,
          status: answered ? evStatus || 'not_assessed' : (sess && sess.status === 'completed' ? 'not_assessed' : a.status || 'pending'),
          score: ev ? Number(ev.score) : null,
          attemptMode: mode,
          assisted: mode !== 'independent',
          hintsCount: Array.isArray(sess && sess.hints) ? sess.hints.length : 0,
          exampleViewed: Boolean(sess && (sess.exampleViewedAt || sess.example)),
        };
      });
    const q = qid ? (Array.isArray(targetOriginal.questions) ? targetOriginal.questions : []).find((x) => x && x.id === qid) : null;
    let baseEvRaw = q && q.evaluation && typeof q.evaluation === 'object' ? q.evaluation : null;
    if (!baseEvRaw && original && original.retryQuestion && original.retryQuestion.evaluation) {
      baseEvRaw = original.retryQuestion.evaluation;
    }
    const baseStatus = baseEvRaw ? demoP0StatusOf(baseEvRaw) : null;
    const baseEv = baseStatus === 'scored' ? baseEvRaw : null;
    const baseline = { score: baseEv ? Number(baseEv.score) : null, status: baseStatus };
    const independent = [];
    const excluded = [];
    for (const a of attempts) {
      if (a.attemptMode === 'independent') {
        if (a.score !== null) {
          independent.push({
            attemptId: a.id,
            sessionId: a.sessionId,
            score: a.score,
            status: a.status,
            delta: baseline.score === null ? null : Math.round((a.score - baseline.score) * 10) / 10,
          });
        }
      } else {
        excluded.push({
          id: a.id,
          mode: a.attemptMode,
          reason: a.attemptMode === 'hinted' ? '提示后作答，不计入独立进步比较' : '看示范后作答，不计入独立进步比较',
        });
      }
    }
    const last = independent.length ? independent[independent.length - 1] : null;
    return {
      attempts,
      progress: {
        baseline,
        independent,
        excluded,
        delta: last ? last.delta : null,
        label: '仅对比独立作答（未看提示/示范）',
      },
      questionId: qid || null,
    };
  }

  function demoRescoreInterview(interview, qid) {
    const questions = Array.isArray(interview.questions) ? interview.questions : [];
    const target = questions.find((q) => q && q.id === qid);
    if (!target) throw pushError(404, 'QUESTION_NOT_FOUND', '未找到对应的题目');
    if (!target.answeredAt) throw pushError(400, 'QUESTION_NOT_ANSWERED', '该题目尚未作答，无法重评');
    if (target.skipped) throw pushError(400, 'QUESTION_SKIPPED', '已跳过的题目无需重评');
    const evaluated = buildEvaluation(target.text, target.answer || '', interview.style);
    target.evaluation = evaluated.evaluation;
    if (interview.status === 'completed' || interview.report) {
      interview.report = demoP0BuildReport({ questions, reverses: demoExtractReverses(interview), style: interview.style });
    }
    interview.updatedAt = nowIso();
    persist();
    return { interview: clone(interview), evaluation: clone(evaluated.evaluation) };
  }

  function finishInterview(interview) {
    if (interview.status === 'completed' && interview.report) return interview;
    const questions = Array.isArray(interview.questions) ? interview.questions : [];
    const answered = questions.filter((q) => q && q.answeredAt);
    if (!answered.length) {
      throw pushError(400, 'NO_ANSWERS', '还没有作答任何题目，请至少完成 1 道题后再结束面试');
    }
    interview.report = demoP0BuildReport({ questions, reverses: demoExtractReverses(interview), style: interview.style });
    interview.status = 'completed';
    interview.endedAt = nowIso();
    interview.currentIndex = questions.length;
    interview.updatedAt = interview.endedAt;
    persist();
    return interview;
  }

  function retryInterview(old, body = {}) {
    const now = nowIso();
    const job = old.jobId ? findJob(old.jobId) : null;
    const style = old.style || 'standard';
    const round = old.round || '综合';
    const durationMin = Number(old.durationMin) || 15;
    const origQuestions = Array.isArray(old.questions) ? old.questions : [];
    let origQ = null;
    if (body.questionId) {
      origQ = origQuestions.find((q) => q && q.id === body.questionId) || null;
      if (!origQ) throw pushError(404, 'QUESTION_NOT_FOUND', '未找到对应的题目');
      if (!origQ.answeredAt) throw pushError(400, 'NO_ANSWERED_QUESTION', '该题目尚未作答，无法复练');
    } else {
      const answered = origQuestions.filter((q) => q && q.answeredAt);
      if (!answered.length) throw pushError(400, 'NO_ANSWERED_QUESTION', '还没有已作答的题目，无法复练');
      const scored = answered.filter((q) => q.evaluation && demoP0StatusOf(q.evaluation) === 'scored');
      const pool = scored.length ? scored : answered;
      pool.sort((a, b) => Number((a.evaluation && a.evaluation.score) ?? 0) - Number((b.evaluation && b.evaluation.score) ?? 0));
      origQ = pool[0];
    }
    const attemptModeInput = body.attemptMode === undefined || body.attemptMode === null || body.attemptMode === ''
      ? 'independent'
      : str(body.attemptMode);
    if (!['independent', 'hinted', 'after_example'].includes(attemptModeInput)) {
      throw pushError(400, 'INVALID_ATTEMPT_MODE', '尝试模式无效，可选 independent / hinted / after_example');
    }
    const constraint = str(body.constraint).slice(0, 200);

    let snapshot = null;
    if (body.resumeId) {
      const resume = findResume(String(body.resumeId));
      if (!resume) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
      snapshot = makeSnapshot(resume);
    }
    if (!snapshot && old.resumeSnapshot && typeof old.resumeSnapshot.content === 'object') {
      const s = old.resumeSnapshot;
      snapshot = { resumeId: s.resumeId || null, name: str(s.name) || '简历快照', content: clone(s.content), lockedAt: now };
    }
    if (!snapshot) snapshot = resolveInterviewSnapshot({ jobId: old.jobId || null, resumeId: old.resumeId || null, at: now });

    const resumeHash = hashText(JSON.stringify(snapshot.content || {}));
    const retryScopeKey = `${old.jobId || 'none'}|${resumeHash}|${origQ.id}`;
    const resumeVersion = {
      resumeId: snapshot.resumeId || null,
      name: snapshot.name || '',
      lockedAt: snapshot.lockedAt || now,
      contentHash: String(resumeHash),
    };
    const retryQuestion = {
      interviewId: old.id,
      questionId: origQ.id,
      id: origQ.id,
      text: origQ.text,
      kind: origQ.kind,
      competency: demoCompetencyForQuestion(origQ),
      sourceJobId: origQ.sourceJobId || old.jobId || null,
      sourceJobTitle: origQ.sourceJobTitle || (job ? job.title : ''),
      sourceCompany: origQ.sourceCompany || (job ? job.company : ''),
      fingerprint: origQ.fingerprint || old.questionSetFingerprint || '',
      resumeVersion,
      answer: str(origQ.answer),
      answeredAt: origQ.answeredAt || null,
      evaluation: clone(origQ.evaluation || null),
      constraint,
    };

    // W5 集成：单题原题复练——planned 仅含原题对象（与 W3 p0-attempt.buildRetrySession 一致）
    const competency = demoCompetencyForQuestion(origQ);
    const planned = [{ text: origQ.text, kind: origQ.kind || 'behavior', competency }];
    const firstSource = ['job', 'resume', 'behavior', 'knowledge'].includes(origQ.source) ? origQ.source : 'resume';

    const firstQuestion = makeQuestion({
      text: origQ.text,
      kind: origQ.kind || 'behavior',
      index: 0,
      isFollowUp: false,
      at: now,
      sourceJobId: origQ.sourceJobId || old.jobId || null,
      sourceJobTitle: origQ.sourceJobTitle || (job ? job.title : ''),
      sourceCompany: origQ.sourceCompany || (job ? job.company : ''),
      competency,
      source: firstSource,
      origin: 'retry',
      fingerprint: origQ.fingerprint || old.questionSetFingerprint || '',
      resumeVersion,
      retryOfQuestionId: origQ.id,
      attemptMode: attemptModeInput,
    });
    const interview = buildSession({
      job,
      snapshot,
      style,
      round,
      durationMin,
      planned,
      at: now,
      mode: 'practice',
      snapshotRef: {
        source: body.resumeId ? 'resume' : old.resumeSnapshot ? 'interview' : 'resume',
        applicationId: null,
        resumeId: snapshot.resumeId || null,
        name: snapshot.name || '',
        lockedAt: snapshot.lockedAt || now,
      },
      sourceApplicationId: null,
      practice: { scope: 'single_ability', ability: competency, baseInterviewId: old.id, baseQuestionId: origQ.id },
      retryOf: old.id,
      retryQuestion,
      retryScopeKey,
      attemptMode: attemptModeInput,
      constraint,
      attemptOf: { interviewId: old.id, questionId: origQ.id },
      firstQuestion,
    });
    const attempt = {
      id: createId('att'),
      questionId: origQ.id,
      sessionId: interview.id,
      attemptMode: attemptModeInput,
      status: 'in_progress',
      score: null,
      retryScopeKey,
      createdAt: now,
    };
    old.attempts = Array.isArray(old.attempts) ? old.attempts : [];
    old.attempts.push(attempt);
    old.updatedAt = now;
    data.interviews.push(interview);
    persist();
    return { interview: clone(interview), retryQuestion: clone(retryQuestion), attempt: clone(attempt) };
  }

  /* -------------------------- 分析 -------------------------- */
  const PROGRESS_STAGES = ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer'];

  /** 曾到达的最高推进阶段下标（与 packages/analytics/funnel.mjs 的 reachedIndex 一致） */
  function reachedIndex(app) {
    if (!app || typeof app !== 'object') return 0;
    let best = 0;
    if (PROGRESS_STAGES.includes(app.stage)) best = Math.max(best, PROGRESS_STAGES.indexOf(app.stage));
    for (const event of Array.isArray(app.events) ? app.events : []) {
      if (!event || event.type !== 'stage') continue;
      if (PROGRESS_STAGES.includes(event.to)) {
        best = Math.max(best, PROGRESS_STAGES.indexOf(event.to));
      }
    }
    return best;
  }

  function everReached(app, stage) {
    if (stage === 'rejected') return app && app.stage === 'rejected';
    const idx = PROGRESS_STAGES.indexOf(stage);
    if (idx < 0) return false;
    return reachedIndex(app) >= idx;
  }

  function rate100(part, total) {
    if (!total) return 0;
    return round1((part / total) * 100);
  }

  function computeAnalytics() {
    const apps = data.applications.filter((a) => a && typeof a === 'object');
    const jobs = data.jobs.filter((j) => j && typeof j === 'object');
    const funnel = STAGES.map((stage) => ({
      stage,
      label: STAGE_LABELS[stage],
      ever: apps.filter((a) => everReached(a, stage)).length,
      current: apps.filter((a) => a.stage === stage).length,
    }));
    const everOf = (stage) => (funnel.find((f) => f.stage === stage) || {}).ever || 0;
    const totals = {
      jobs: jobs.length,
      applications: apps.length,
      sent: everOf('resume_sent'),
      interviews: everOf('interviewing'),
      offers: everOf('offer'),
    };

    // 求职方向（按 job.parsed.skills[0] || keywords[0] || 其他 分组）
    const dirMap = new Map();
    for (const app of apps) {
      const job = jobs.find((j) => j.id === app.jobId);
      const parsed = (job && job.parsed) || {};
      const dir = (parsed.skills && parsed.skills[0]) || (parsed.keywords && parsed.keywords[0]) || '其他';
      if (!dirMap.has(dir)) dirMap.set(dir, { key: dir, label: dir, count: 0, interviewCount: 0 });
      const entry = dirMap.get(dir);
      entry.count += 1;
      if (everReached(app, 'interviewing')) entry.interviewCount += 1;
    }
    const directions = Array.from(dirMap.values())
      .map((d) => ({ ...d, interviewRate: rate100(d.interviewCount, d.count) }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, 'zh-CN'));

    // 简历版本效果（只统计曾到达「已发简历」及以后的投递）
    const resMap = new Map();
    for (const app of apps) {
      if (!everReached(app, 'resume_sent')) continue;
      const snap = app.resumeSnapshot && typeof app.resumeSnapshot === 'object' ? app.resumeSnapshot : null;
      const resumeId = (snap && snap.resumeId) || app.resumeId || '';
      const resume = resumeId ? data.resumes.find((r) => r.id === resumeId) : null;
      const name = (snap && snap.name) || (resume && resume.name) || '未命名简历';
      const key = resumeId || `name:${name}`;
      if (!resMap.has(key)) resMap.set(key, { resumeId, name, sentCount: 0, interviewCount: 0 });
      const entry = resMap.get(key);
      entry.sentCount += 1;
      if (everReached(app, 'interviewing')) entry.interviewCount += 1;
    }
    const resumeVersions = Array.from(resMap.values())
      .map((r) => ({ ...r, interviewRate: rate100(r.interviewCount, r.sentCount) }))
      .sort((a, b) => b.sentCount - a.sentCount || a.name.localeCompare(b.name, 'zh-CN'));

    // 打招呼话术覆盖（只列出有投递记录或已有话术的岗位）
    const greetings = [];
    for (const job of jobs) {
      const app = apps.find((a) => a.jobId === job.id) || null;
      const hasGreeting = !!(job.greeting && job.greeting.text);
      if (!app && !hasGreeting) continue;
      let replied = false;
      if (app) {
        if (['contacted', 'resume_sent', 'interviewing', 'offer'].includes(app.stage)) replied = true;
        if (!replied) replied = (app.events || []).some((e) => e && e.type === 'stage' && ['contacted', 'resume_sent', 'interviewing', 'offer'].includes(e.to));
      }
      greetings.push({
        jobId: job.id || '',
        company: job.company || '',
        title: job.title || '',
        stage: app ? app.stage || 'todo' : '',
        hasGreeting,
        replied,
      });
    }

    // 模拟面试统计：真实模拟与专项训练分开（旧数据无 mode 按 real）；练习单独返回 interview.practice
    const allInterviews = data.interviews.filter((it) => it && typeof it === 'object');
    const isCompleted = (it) => it && (it.status === 'completed' || (it.report && typeof it.report === 'object'));
    const completed = allInterviews.filter((it) => it.mode !== 'practice' && isCompleted(it));
    const completedPractice = allInterviews.filter((it) => it.mode === 'practice' && isCompleted(it));
    let practiceScoredCount = 0;
    let practiceScoreSum = 0;
    for (const it of completedPractice) {
      const raw = it.report && it.report.overallScore;
      if (raw === null || raw === undefined || raw === '') continue;
      const n = Number(raw);
      if (!Number.isFinite(n)) continue;
      practiceScoredCount += 1;
      practiceScoreSum += clamp(n, 0, 100);
    }
    const practiceStats = {
      count: completedPractice.length,
      scoredCount: practiceScoredCount,
      avgScore: practiceScoredCount ? round1(practiceScoreSum / practiceScoredCount) : 0,
    };
    const dims = ['content', 'structure', 'evidence', 'depth', 'clarity'];
    const avgByDimension = {};
    for (const d of dims) {
      const vals = completed
        .map((it) => (it.report && it.report.dimensions ? Number(it.report.dimensions[d]) : NaN))
        .filter((v) => Number.isFinite(v));
      avgByDimension[d] = vals.length ? round1(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
    }
    const trend = completed
      .map((it) => {
        const rawDate = str(it.endedAt || it.updatedAt || it.startedAt);
        const m = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
        if (!m) return null;
        return { date: m[1], score: clamp(Math.round(Number(it.report && it.report.overallScore) || 0), 0, 100) };
      })
      .filter(Boolean)
      .sort((a, b) => a.date.localeCompare(b.date));
    const topicCount = new Map();
    const topicOrder = new Map();
    let topicSeq = 0;
    for (const it of completed) {
      const weaknesses = Array.isArray(it.report && it.report.weaknesses) ? it.report.weaknesses : [];
      for (const w of weaknesses) {
        let topic = '';
        if (typeof w === 'string') topic = w.trim();
        else if (w && typeof w === 'object') topic = str(w.topic || w.text || w.title || w.name).trim();
        if (!topic) continue;
        if (!topicCount.has(topic)) { topicCount.set(topic, 0); topicOrder.set(topic, topicSeq); topicSeq += 1; }
        topicCount.set(topic, topicCount.get(topic) + 1);
      }
    }
    const weakTopics = Array.from(topicCount.entries())
      .map(([topic, count]) => ({ topic, count }))
      .sort((a, b) => b.count - a.count || (topicOrder.get(a.topic) || 0) - (topicOrder.get(b.topic) || 0))
      .slice(0, 5);

    const sample = {
      applications: apps.length,
      interviews: completed.length,
      jobs: jobs.length,
    };
    const limited = apps.length < 3;
    const statsForWeekly = {
      funnel,
      totals,
      directions,
      resumeVersions,
      interview: { count: completed.length, avgByDimension, trend, weakTopics, practice: practiceStats },
      sample,
    };
    const weeklyResult = analyticsWeekly({ stats: { ...statsForWeekly, limited } });
    const weekly = {
      summary: weeklyResult.summary,
      suggestions: weeklyResult.suggestions,
      limited,
      sampleSize: apps.length,
    };

    return {
      funnel,
      totals,
      directions,
      resumeVersions,
      greetings,
      interview: {
        count: completed.length,
        avgByDimension,
        trend,
        weakTopics,
        practice: practiceStats,
      },
      weekly,
      sample,
    };
  }

  return {
    init,
    reset,
    api,
    // 便于单测直接调用的模拟 AI 纯函数
    _internals: {
      buildSeedData,
      parseJobFields,
      structureResumeText,
      optimizeResume,
      tailorResume,
      jobAnalyze,
      jobGreeting,
      interviewStart,
      interviewEvaluate,
      interviewReport,
      reviewExtract,
      reviewAnalyze,
      analyticsWeekly,
    },
  };

  async function api(method, rawPath, body = {}) {
    await init();
    const m = String(method || 'GET').toUpperCase();
    let p = String(rawPath || '');
    p = p.replace(/^#/, '');
    if (!p.startsWith('/')) p = `/${p}`;
    p = p.replace(/^\/api(?=\/|$)/, '');
    const [pathOnly, queryOnly] = p.split('?');
    let query = {};
    try {
      query = Object.fromEntries(new URLSearchParams(queryOnly || '').entries());
    } catch {
      query = {};
    }
    let seg;
    try {
      seg = pathOnly.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      seg = pathOnly.split('/').filter(Boolean);
    }
    const b = body && typeof body === 'object' ? body : {};
    try {
      return await dispatch(m, seg, b, query);
    } catch (err) {
      if (err && err.isMockApiError) throw err;
      console.error('[mock-backend]', err);
      const wrapped = new Error(err && err.message ? err.message : '演示模式请求失败');
      wrapped.status = 500;
      wrapped.code = 'DEMO_ERROR';
      throw wrapped;
    }
  }
}

export default { createMockBackend, DEMO_STORAGE_KEY };

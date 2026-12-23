// JobFlow — 演示模式模拟后端（浏览器内运行，零网络请求）
// 实现 SPEC 第 5 节全部端点；模拟 AI 结果为确定性中文生成。
// 可单测：不在模块顶层访问 window / localStorage。
import { normalizeLayout, normalizePhoto } from './resume-layout.js';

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

function pushError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  err.isMockApiError = true;
  return err;
}

/* ================================================================== */
/* 数据规范化                                                          */
/* ================================================================== */
const ITEM_TYPES = ['education', 'experience', 'project'];
const STAGES = ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer', 'rejected'];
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
    items: [],
    layout: normalizeLayout(),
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
    .map((it) => ({
      id: str(it.id) || createId('item'),
      type: ITEM_TYPES.includes(it.type) ? it.type : 'experience',
      title: str(it.title),
      org: str(it.org),
      role: str(it.role),
      start: str(it.start),
      end: str(it.end),
      bullets: Array.isArray(it.bullets) ? it.bullets.map(str).filter((s) => s.trim()) : splitLines(it.bullets),
      tags: Array.isArray(it.tags) ? it.tags.map(str).filter((s) => s.trim()) : splitList(it.tags),
    }));
  return { basic, skills, items, layout: normalizeLayout(p.layout) };
}

function normalizeResume(input) {
  const r = input && typeof input === 'object' ? input : {};
  const now = nowIso();
  return {
    id: str(r.id) || createId('res'),
    name: str(r.name) || '未命名简历',
    kind: ['master', 'tailored', 'optimized'].includes(r.kind) ? r.kind : 'master',
    jobId: r.jobId || null,
    content: normalizeProfile(r.content),
    changes: Array.isArray(r.changes) ? r.changes.map((c) => ({
      section: str(c && c.section), before: str(c && c.before), after: str(c && c.after), reason: str(c && c.reason),
    })) : [],
    note: str(r.note),
    createdAt: r.createdAt || now,
    updatedAt: r.updatedAt || r.createdAt || now,
  };
}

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
    greeting: {
      text: str(greeting.text),
      tips: Array.isArray(greeting.tips) ? greeting.tips.map(str) : [],
      updatedAt: greeting.updatedAt || '',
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
  const it = input && typeof input === 'object' ? input : {};
  const now = nowIso();
  const snap = it.resumeSnapshot && typeof it.resumeSnapshot === 'object' ? it.resumeSnapshot : null;
  const questions = Array.isArray(it.questions) ? it.questions.map((q, i) => ({
    id: str(q && q.id) || createId('q'),
    index: Number.isFinite(Number(q && q.index)) ? Number(q.index) : i,
    text: str(q && q.text),
    kind: str(q && q.kind) || 'behavior',
    answer: str(q && q.answer),
    askedAt: (q && q.askedAt) || null,
    answeredAt: (q && q.answeredAt) || null,
    evaluation: q && q.evaluation && typeof q.evaluation === 'object' ? {
      score: Number(q.evaluation.score) || 0,
      dimensions: q.evaluation.dimensions && typeof q.evaluation.dimensions === 'object' ? q.evaluation.dimensions : {},
      feedback: str(q.evaluation.feedback),
      summary: str(q.evaluation.summary || q.evaluation.feedback),
      strengths: Array.isArray(q.evaluation.strengths) ? q.evaluation.strengths.map(str) : [],
      improvements: Array.isArray(q.evaluation.improvements) ? q.evaluation.improvements.map(str) : [],
      improvedAnswer: str(q.evaluation.improvedAnswer),
      quotedPhrase: str(q.evaluation.quotedPhrase),
    } : null,
    isFollowUp: Boolean(q && q.isFollowUp),
    rootId: q && q.rootId ? str(q.rootId) : null,
  })) : [];
  let planned = Array.isArray(it.planned) ? it.planned.map((p) => {
    if (typeof p === 'string') return { text: p, kind: 'behavior' };
    if (p && typeof p === 'object') return { text: str(p.text), kind: str(p.kind) || 'behavior' };
    return null;
  }).filter((p) => p && p.text) : [];
  if (!planned.length && questions.length) {
    planned = questions.map((q) => ({ text: q.text, kind: q.kind }));
  }
  const result = {
    id: str(it.id) || createId('itv'),
    jobId: it.jobId || null,
    resumeId: it.resumeId || null,
    resumeSnapshot: snap ? {
      resumeId: snap.resumeId || null,
      name: str(snap.name) || '',
      content: normalizeProfile(snap.content),
      lockedAt: snap.lockedAt || now,
    } : { resumeId: null, name: '个人经历库', content: emptyProfile(), lockedAt: now },
    title: str(it.title) || '模拟面试',
    style: ['gentle', 'standard', 'stress'].includes(it.style) ? it.style : 'standard',
    round: str(it.round) || '综合',
    durationMin: Number(it.durationMin) || 15,
    status: it.status === 'completed' ? 'completed' : 'in_progress',
    questions,
    planned,
    currentIndex: Number.isFinite(Number(it.currentIndex)) ? Number(it.currentIndex) : 0,
    startedAt: it.startedAt || now,
    endedAt: it.endedAt || null,
    report: it.report && typeof it.report === 'object' ? clone(it.report) : null,
    source: it.source === 'model' ? 'model' : 'mock',
    createdAt: it.createdAt || it.startedAt || now,
    updatedAt: it.updatedAt || it.startedAt || now,
  };
  if (it.retryOf) result.retryOf = str(it.retryOf);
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

function parseJobFields(text) {
  const s = str(text).trim();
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
  basic: ['基本信息', '个人信息', '基本情况'],
  education: ['教育背景', '教育经历', '教育'],
  experience: ['工作经历', '工作经验', '实习经历', '实习经验', '工作/实习经历', '职业经历'],
  project: ['项目经历', '项目经验', '项目'],
  skills: ['专业技能', '技能', '技能特长', '技术栈', '个人技能'],
  summary: ['个人简介', '自我评价', '个人总结', '个人优势', '自我介绍', '求职意向'],
};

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

function structureResumeText(text) {
  const raw = str(text).replace(/\r\n?/g, '\n');
  const lines = raw.split('\n').map((l) => l.trim());
  const profile = emptyProfile();
  const emailMatch = raw.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/);
  if (emailMatch) profile.basic.email = emailMatch[0];
  const phoneMatch = raw.match(/(?:\+?86[-\s]?)?1[3-9]\d[-\s]?\d{4}[-\s]?\d{4}/);
  if (phoneMatch) profile.basic.phone = phoneMatch[0];
  const city = CITY_LIST.find((c) => raw.includes(c));
  if (city) profile.basic.location = city;
  const titleLine = lines.find((l) => /(求职意向|求职方向|求职目标|目标岗位|意向岗位|期望职位|期望岗位|应聘岗位|应聘职位)\s*[:：]/.test(l));
  if (titleLine) profile.basic.title = titleLine.replace(/^[^:：]*[:：]\s*/, '').trim();

  const firstLine = lines.find(Boolean) || '';
  if (firstLine && firstLine.length <= 16 && !/@/.test(firstLine) && !/\d{5,}/.test(firstLine) && !matchSectionHeader(firstLine) && !/(简历|求职)/.test(firstLine)) {
    profile.basic.name = firstLine.replace(/^(姓名|Name)\s*[:：]\s*/i, '').trim();
  }
  if (!profile.basic.name) {
    const nameMatch = raw.match(/姓\s*名\s*[:：]\s*([\u4e00-\u9fa5A-Za-z·]{2,12})/);
    if (nameMatch) profile.basic.name = nameMatch[1];
  }
  if (!profile.basic.title) {
    for (const l of lines.slice(0, 8)) {
      if (l.length <= 20 && /(工程师|开发|设计师|运营|产品经理|分析师|实习生|经理|主管)/.test(l) && !/[:：]/.test(l) && l !== profile.basic.name) {
        profile.basic.title = l.trim();
        break;
      }
    }
  }

  // 按章节切分
  const buckets = { education: [], experience: [], project: [], skills: [], summary: [], other: [] };
  let current = 'other';
  let sawSection = false;
  for (const line of lines) {
    if (!line) continue;
    // 支持「个人简介：xxx」这类单行小节
    const inlineSummary = line.match(/^(个人简介|自我评价|个人优势|个人总结|自我介绍|求职意向)\s*[:：]\s*(.+)$/);
    if (inlineSummary) {
      if (inlineSummary[1] !== '求职意向') {
        buckets.summary.push(inlineSummary[2].trim());
        sawSection = true;
      }
      continue;
    }
    const header = matchSectionHeader(line);
    if (header) { current = header; sawSection = true; continue; }
    buckets[current].push(line);
  }

  if (buckets.summary.length) profile.basic.summary = buckets.summary.map(cleanBullet).filter(Boolean).join(' ');
  else if (!sawSection) {
    // 无章节标记：取开头几行非姓名/非联系方式文本作为摘要
    const rest = lines.filter((l) => l && l !== firstLine && !/@/.test(l) && !/1[3-9]\d/.test(l));
    if (rest.length) profile.basic.summary = rest.slice(0, 2).join(' ').slice(0, 160);
  }

  // 技能
  const skillTexts = buckets.skills.join(' ');
  const explicitSkills = splitList(skillTexts.replace(/技能|熟练|掌握|熟悉|了解|精通/g, ' ').replace(/[:：]/g, ' '));
  const dictSkills = findSkillsInText(raw);
  profile.skills = uniq([...dictSkills, ...explicitSkills].map((s) => s.replace(/^[-•·*\s]+/, '').trim()).filter((s) => s.length >= 2 && s.length <= 20)).slice(0, 18);

  const parseItemBlocks = (linesList, type) => {
    const items = [];
    let cur = null;
    const flush = () => { if (cur && (cur.title || cur.org || cur.role || cur.bullets.length)) items.push(cur); cur = null; };
    for (const rawLine of linesList) {
      const dateM = rawLine.match(DATE_RANGE_RE);
      const isHeaderLike = dateM || /^[-•·*]/.test(rawLine) === false && rawLine.length <= 42 && !/[。；;]/.test(rawLine) && /[|｜/@·]|大学|学院|学校|公司|科技|集团|工作室|实验室|项目/.test(rawLine);
      if (isHeaderLike) {
        if (cur && !cur.start && !cur.end && cur.bullets.length >= 1 && !dateM && /^[-•·*]/.test(rawLine)) {
          cur.bullets.push(cleanBullet(rawLine));
          continue;
        }
        flush();
        let parts = rawLine
          .replace(DATE_RANGE_RE, ' ')
          .split(/[|｜/／,，;；]+|\s{2,}|\t/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (parts.length === 1) {
          parts = parts[0].split(/\s+/).map((s) => s.trim()).filter(Boolean);
        }
        const start = dateM ? cleanDate(dateM[1]) : '';
        const end = dateM ? cleanDate(dateM[2]) : '';
        const item = { id: '', type, title: '', org: '', role: '', start, end, bullets: [], tags: [] };
        if (type === 'education') {
          const org = parts.find((s) => /(大学|学院|学校|中学)/.test(s)) || parts[0] || '';
          const degree = parts.filter((s) => s !== org).join(' ');
          item.org = org;
          item.title = degree || '';
          item.role = degree;
        } else if (type === 'project') {
          item.title = parts[0] || '';
          item.role = parts[1] || '';
          item.org = parts[2] || '';
        } else {
          item.org = parts[0] || '';
          item.role = parts[1] || '';
          item.title = parts[1] || parts[0] || '';
        }
        cur = item;
      } else if (cur) {
        cur.bullets.push(cleanBullet(rawLine));
      } else {
        cur = { id: '', type, title: cleanBullet(rawLine).slice(0, 24), org: '', role: '', start: '', end: '', bullets: [], tags: [] };
      }
    }
    flush();
    return items;
  };

  const items = [];
  if (buckets.education.length) items.push(...parseItemBlocks(buckets.education, 'education'));
  if (buckets.experience.length) items.push(...parseItemBlocks(buckets.experience, 'experience'));
  if (buckets.project.length) items.push(...parseItemBlocks(buckets.project, 'project'));

  // 未分章节但有时间线：从 other 中尝试按经历/项目解析
  if (!items.length && buckets.other.length) {
    const otherLines = buckets.other.filter((l) => l !== firstLine && !/@/.test(l) && !/1[3-9]\d{9}/.test(l));
    const hasDates = otherLines.some((l) => DATE_RANGE_RE.test(l));
    if (hasDates) {
      const hasProj = otherLines.some((l) => /项目/.test(l));
      items.push(...parseItemBlocks(otherLines, hasProj ? 'project' : 'experience'));
    } else if (otherLines.length) {
      const first = cleanBullet(otherLines[0]);
      if (sawSection) {
        const type = current === 'project' ? 'project' : current === 'education' ? 'education' : 'experience';
        items.push({ id: '', type, title: truncate(first, 24), org: '', role: '', start: '', end: '', bullets: otherLines.map(cleanBullet).filter(Boolean), tags: [] });
      }
    }
  }

  // 教育条目若 bullets 为空但有其他章节且无经历条目，不强行补充
  profile.items = items
    .filter((it) => it.title || it.org || it.role || it.bullets.length)
    .map((it, i) => ({ ...it, id: `item_${i + 1}`, bullets: it.bullets.map(cleanBullet).filter(Boolean) }));

  return profile;
}

function resumeStructure(payload) {
  const text = str(payload && payload.text).trim();
  return { profile: structureResumeText(text) };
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
  let afterSummary = beforeSummary.trim().replace(/\s+/g, ' ');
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

  const name = `${p.basic.name || '我的'}${aggressive ? ' · 策略优化版' : ' · 保守优化版'}简历`;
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
  const beforeSummary = p.basic.summary || '';
  let afterSummary;
  if (beforeSummary) {
    afterSummary = `${beforeSummary.replace(/[。.\s]+$/, '')}。应聘方向：${job.title || '目标岗位'}${job.company ? `（${job.company}）` : ''}`
      + `，已有积累：${(matched.length ? matched : p.skills).slice(0, 4).join('、') || '见经历条目'}。`
      + '[建议补充：针对该岗位补充一条直接相关的真实成果]';
  } else {
    afterSummary = `${p.basic.name || '候选人'}，${p.basic.title || '求职者'}，应聘 ${target}。`
      + (matched.length ? `匹配技能：${matched.slice(0, 5).join('、')}。` : '')
      + '[建议补充：用 1-2 句话说明与岗位相关的核心优势]';
  }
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

  const gaps = jobKeywords.filter((k) => !textHas(p, k)).slice(0, 4);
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

  return { name: `${target} · 定制简历`, content, changes };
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
  return truncate(chosen, 28);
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
  const q = answerStats(answer);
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

  return {
    evaluation: {
      score,
      dimensions,
      feedback,
      summary: feedback,
      strengths: uniq(strengths).slice(0, 3),
      improvements: uniq(improvements).slice(0, 3),
      improvedAnswer,
      quotedPhrase,
    },
    followUp,
  };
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
  const style = (payload && payload.style) || 'standard';
  const answered = questions.filter((q) => q && q.evaluation && (q.answeredAt || q.answer));
  const dims = ['content', 'structure', 'evidence', 'depth', 'clarity'];
  const avgDims = {};
  for (const d of dims) {
    const vals = answered.map((q) => Number(q.evaluation.dimensions && q.evaluation.dimensions[d]) || 0).filter((v) => v > 0);
    avgDims[d] = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
  }
  const scores = answered.map((q) => Number(q.evaluation.score) || 0);
  const overallScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;

  const sortedDims = dims.slice().sort((a, b) => (avgDims[b] || 0) - (avgDims[a] || 0));
  const strongest = sortedDims.slice(0, 2).filter((d) => avgDims[d] > 0);
  const weakest = sortedDims.slice().reverse().filter((d) => avgDims[d] > 0).slice(0, 2);

  const styles = { gentle: '温和', standard: '标准', stress: '压力' };
  const summary = answered.length
    ? `本次${styles[style] || '标准'}风格的模拟面试共完成 ${answered.length} 道题，综合得分 ${overallScore} 分。${strongest.length ? `${DIMENSION_LABELS[strongest[0]]}表现相对突出（${avgDims[strongest[0]]} 分）` : ''}${weakest.length ? `，${DIMENSION_LABELS[weakest[0]]}还有提升空间（${avgDims[weakest[0]]} 分）` : ''}。`
    : '本次模拟面试尚未作答，无法生成有效评分。';

  const strengths = [];
  for (const d of strongest) {
    if (avgDims[d] >= 72) strengths.push(`${DIMENSION_LABELS[d]}较好（均分 ${avgDims[d]}），继续保持`);
  }
  const allStrengths = answered.flatMap((q) => (q.evaluation.strengths || []));
  const strengthCount = {};
  for (const s of allStrengths) strengthCount[s] = (strengthCount[s] || 0) + 1;
  for (const [s, c] of Object.entries(strengthCount).sort((a, b) => b[1] - a[1])) {
    if (strengths.length >= 4) break;
    if (!strengths.includes(s)) strengths.push(s);
  }
  if (!strengths.length) strengths.push('完成了作答，敢于开口表达就是进步的开始');

  const weaknesses = [];
  for (const d of weakest) {
    if (avgDims[d] > 0 && avgDims[d] < 78) weaknesses.push(`${DIMENSION_LABELS[d]}偏弱（均分 ${avgDims[d]}），需要专项练习`);
  }
  const allImprovements = answered.flatMap((q) => (q.evaluation.improvements || []));
  for (const imp of uniq(allImprovements).slice(0, 2)) {
    if (weaknesses.length >= 4) break;
    weaknesses.push(imp);
  }
  if (!weaknesses.length) weaknesses.push('暂未发现明显短板，可尝试压力风格或更长时长的面试继续挑战');

  const suggestions = [];
  if (weakest.length) {
    const w = weakest[0];
    const dimTip = {
      content: '回答前先列 2-3 个要点，确保覆盖问题的每个部分',
      structure: '统一使用「背景—行动—结果」结构，先给结论再展开',
      evidence: '每个核心观点都配一个数字或可验证的结果',
      depth: '多追问自己一层「为什么这样做、还有没有别的方案」',
      clarity: '控制单句长度，用「第一、第二、第三」让表达更清晰',
    }[w];
    if (dimTip) suggestions.push(dimTip);
  }
  const lowest = answered.slice().sort((a, b) => (a.evaluation.score || 0) - (b.evaluation.score || 0))[0];
  if (lowest) suggestions.push(`重点重练得分最低的题目：「${truncate(lowest.text, 40)}」（${lowest.evaluation.score} 分）`);
  suggestions.push('把每题的回答压缩到 60-120 字，确保既有细节又不啰嗦');
  suggestions.push('录音回听自己的回答，检查口头禅与语速');

  const nextPractice = [];
  if (lowest) {
    nextPractice.push(`请重新回答：${lowest.text}`);
    if (lowest.evaluation.quotedPhrase) {
      nextPractice.push(`针对你在「${truncate(lowest.evaluation.quotedPhrase, 18)}」中的回答，补充一个带数字的完整案例`);
    }
  } else {
    nextPractice.push('请先完成一次包含 2 道题以上的模拟面试');
  }
  if (weakest.length) {
    nextPractice.push(`围绕「${DIMENSION_LABELS[weakest[0]]}」做 1 次专项练习：用 STAR 结构写出 2 个真实案例`);
  }

  return {
    report: {
      overallScore,
      dimensions: avgDims,
      summary,
      strengths: uniq(strengths).slice(0, 4),
      weaknesses: uniq(weaknesses).slice(0, 4),
      suggestions: uniq(suggestions).slice(0, 4),
      nextPractice: uniq(nextPractice).slice(0, 3),
    },
  };
}

/* ================================================================== */
/* 模拟 AI：复盘                                                        */
/* ================================================================== */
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
    const ev = buildEvaluation(q.text, q.answer, 'standard');
    return {
      id: `q_seed_${i + 1}`,
      index: i,
      text: q.text,
      kind: q.kind,
      answer: q.answer,
      askedAt: iso(-1, -30 + i * 5),
      answeredAt: iso(-1, -28 + i * 5),
      evaluation: ev.evaluation,
      isFollowUp: false,
      rootId: `q_seed_${i + 1}`,
    };
  });
  const seedReport = interviewReport({ questions: seedInterviewQ, style: 'standard' }).report;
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

export function createMockBackend({ fetchDemoData, storage } = {}) {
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
    };
  }

  function persist() {
    if (!data) return;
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

  /* -------------------------- 路由分发 -------------------------- */
  async function dispatch(method, seg, body) {
    const head = seg[0] || '';
    const id = seg[1] || '';
    const sub = seg[2] || '';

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
        const now = nowIso();
        const resume = normalizeResume({
          name: str(body.name).trim() || '未命名简历',
          kind: kindInput,
          jobId: body.jobId || null,
          content: body.content || data.profile,
          changes: body.changes || [],
          note: body.note || '',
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
        return { ...resumeStructure({ text }), source: 'mock' };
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
          job = findJob(String(body.jobId));
          if (!job) throw pushError(404, 'JOB_NOT_FOUND', '关联的岗位不存在');
        }
        return { ...optimizeResume({ profile, mode, job }), source: 'mock' };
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
        const updated = normalizeResume({
          ...current,
          name: body.name !== undefined ? body.name.trim().slice(0, 100) : current.name,
          content: body.content !== undefined ? body.content : current.content,
          note: body.note !== undefined ? body.note : current.note,
          changes: body.changes !== undefined ? body.changes : current.changes,
          updatedAt: nowIso(),
        });
        updated.id = current.id;
        updated.createdAt = current.createdAt;
        data.resumes[idx] = updated;
        persist();
        return { resume: clone(updated) };
      }
    }

    /* ---- jobs ---- */
    if (head === 'jobs') {
      if (seg.length === 1 && method === 'GET') return { jobs: clone(data.jobs) };
      if (seg.length === 1 && method === 'POST') {
        const jdText = str(body.jdText);
        if (!jdText.trim()) throw pushError(400, 'JD_REQUIRED', '岗位描述（jdText）不能为空');
        if (body.priority !== undefined && body.priority !== null && body.priority !== '' && !['high', 'medium', 'low'].includes(body.priority)) {
          throw pushError(400, 'INVALID_PRIORITY', '优先级必须为 high、medium 或 low');
        }
        const parsedFields = parseJobFields(jdText);
        const parsed = {
          keywords: parsedFields.keywords,
          responsibilities: parsedFields.responsibilities,
          requirements: parsedFields.requirements,
          skills: parsedFields.skills,
        };
        // 与真实后端一致：允许前端提交手工修正后的 parsed 字段覆盖解析结果
        if (body.parsed && typeof body.parsed === 'object' && !Array.isArray(body.parsed)) {
          const provided = normalizeParsed(body.parsed);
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
        const job = findJob(id);
        if (!job) throw pushError(404, 'JOB_NOT_FOUND', '未找到该岗位');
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
        job.updatedAt = nowIso();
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
        const mode = body.mode === 'aggressive' ? 'aggressive' : 'conservative';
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
        let profile = null;
        if (body.resumeId) {
          profile = resolveProfileForJob(id, body.resumeId).profile;
        }
        if (!profile) {
          const matchedApps = data.applications.filter((a) => a.jobId === job.id && a.resumeSnapshot && a.resumeSnapshot.content && typeof a.resumeSnapshot.content === 'object');
          if (matchedApps.length) profile = matchedApps[matchedApps.length - 1].resumeSnapshot.content;
        }
        if (!profile) profile = data.profile;
        const result = jobGreeting({ job, profile });
        job.greeting = { text: result.text, tips: result.tips, updatedAt: nowIso() };
        job.updatedAt = nowIso();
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
        if (sub === 'reverse' && method === 'POST') {
          const q = str(body.question).trim();
          if (!q) throw pushError(400, 'QUESTION_REQUIRED', '请输入你想反问面试官的问题');
          const job = interview.jobId ? findJob(interview.jobId) : null;
          const result = interviewReverse({
            job,
            question: q,
            history: interview.questions.filter((x) => x.answeredAt).map((x) => ({ question: x.text, answer: x.answer })),
          });
          return { answer: result.answer };
        }
        if (sub === 'finish' && method === 'POST') return { interview: clone(finishInterview(interview)) };
        if (sub === 'retry' && method === 'POST') return { interview: clone(retryInterview(interview)) };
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
        for (const field of ['fontSize', 'lineHeight', 'marginMm']) {
          const v = profile.layout[field];
          if (v !== undefined && v !== null && typeof v !== 'number') errors.push(`${prefix}.layout.${field} 必须为数字`);
        }
      }
    }
    if (profile.skills !== undefined) {
      if (!Array.isArray(profile.skills)) errors.push(`${prefix}.skills 必须为数组`);
      else if (profile.skills.some((x) => typeof x !== 'string')) errors.push(`${prefix}.skills 中的每一项必须为字符串`);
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

  function makeQuestion({ text, kind, index, isFollowUp = false, rootId = null, at }) {
    const qid = createId('q');
    return {
      id: qid,
      index,
      text,
      kind: kind || 'behavior',
      answer: '',
      askedAt: at || nowIso(),
      answeredAt: null,
      evaluation: null,
      isFollowUp: Boolean(isFollowUp),
      rootId: isFollowUp ? (rootId || null) : qid,
    };
  }

  function buildSession({ job, snapshot, style, round, durationMin, planned, at, retryOf = null }) {
    const first = planned[0] || { text: '请先做一个 1-2 分钟的自我介绍，重点说说你与目标岗位最相关的经历和优势。', kind: 'opening' };
    const firstQuestion = makeQuestion({ text: first.text, kind: first.kind, index: 0, isFollowUp: false, at });
    const session = normalizeInterview({
      jobId: job ? job.id : null,
      resumeId: snapshot.resumeId || null,
      resumeSnapshot: snapshot,
      title: interviewTitle(job, round),
      style,
      round,
      durationMin,
      status: 'in_progress',
      questions: [firstQuestion],
      planned: planned.map((q) => ({ text: q.text, kind: q.kind || 'behavior' })),
      currentIndex: 0,
      startedAt: at,
      endedAt: null,
      report: null,
      source: 'mock',
      createdAt: at,
      updatedAt: at,
      ...(retryOf ? { retryOf } : {}),
    });
    return session;
  }

  /** 解析本次会话应使用的简历快照：投递快照 > 指定简历 > 当前个人经历库 */
  function resolveInterviewSnapshot({ jobId, resumeId, at }) {
    if (jobId) {
      const apps = data.applications
        .filter((a) => a.jobId === jobId && a.resumeSnapshot && typeof a.resumeSnapshot.content === 'object')
        .sort((a, b) => str(b.updatedAt || '').localeCompare(str(a.updatedAt || '')));
      if (apps.length) {
        const snap = apps[0].resumeSnapshot;
        return {
          resumeId: snap.resumeId || null,
          name: str(snap.name) || '简历快照',
          content: clone(snap.content),
          lockedAt: at,
        };
      }
    }
    if (resumeId) {
      const resume = findResume(String(resumeId));
      if (!resume) throw pushError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
      return makeSnapshot(resume);
    }
    return { resumeId: null, name: '个人经历库', content: clone(data.profile), lockedAt: at };
  }

  function createInterview(params) {
    const style = ['gentle', 'standard', 'stress'].includes(params.style) ? params.style : 'standard';
    const round = str(params.round).trim() || '综合';
    if (round.length > 20) throw pushError(400, 'INVALID_ROUND', '面试轮次名称过长');
    const durationMin = Number(params.durationMin) || 15;
    if (!Number.isFinite(durationMin) || durationMin < 5 || durationMin > 120) {
      throw pushError(400, 'INVALID_DURATION', '面试时长需在 5 到 120 分钟之间');
    }
    let job = null;
    if (params.jobId) {
      job = findJob(String(params.jobId));
      if (!job) throw pushError(404, 'JOB_NOT_FOUND', '岗位不存在或已被删除');
    }
    const now = nowIso();
    const snapshot = resolveInterviewSnapshot({ jobId: job ? job.id : null, resumeId: params.resumeId || null, at: now });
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
    const interview = buildSession({ job, snapshot, style, round, durationMin, planned: plan, at: now });
    data.interviews.push(interview);
    persist();
    return interview;
  }

  function answerInterview(interview, body) {
    if (interview.status === 'completed') {
      throw pushError(400, 'INTERVIEW_COMPLETED', '本次模拟面试已结束，无法继续作答');
    }
    const rawAnswer = typeof body.answer === 'string' ? body.answer : '';
    const answer = rawAnswer.trim();
    if (!answer) throw pushError(400, 'EMPTY_ANSWER', '回答不能为空，请先输入你的回答再提交');
    if (answer.length > 8000) throw pushError(400, 'ANSWER_TOO_LONG', '回答内容过长（最多 8000 字）');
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

    const job = interview.jobId ? findJob(interview.jobId) : null;
    const history = questions
      .filter((q) => q && q.answeredAt && q !== target && q.id !== target.id)
      .map((q) => ({
        question: q.text,
        text: q.text,
        kind: q.kind,
        answer: q.answer || '',
        score: q.evaluation && Number.isFinite(Number(q.evaluation.score)) ? Number(q.evaluation.score) : null,
        isFollowUp: Boolean(q.isFollowUp),
        rootId: q.rootId || null,
      }));

    const evaluated = buildEvaluation(target.text, answer, interview.style);
    target.answer = answer;
    if (!target.askedAt) target.askedAt = now;
    target.answeredAt = now;
    target.evaluation = evaluated.evaluation;

    // 与 packages/interview/engine.mjs 的 decideNext 保持一致的决策顺序：
    // 1) 追问优先（同一主问题最多追问 2 层） 2) 继续计划题单 3) 否则结束
    const plannedList = (Array.isArray(interview.planned) && interview.planned.length
      ? interview.planned
      : questions.filter((q) => !q.isFollowUp).map((q) => ({ text: q.text, kind: q.kind })))
      .map((q) => (typeof q === 'string' ? { text: q, kind: 'behavior' } : { text: str(q && q.text), kind: str(q && q.kind) || 'behavior' }))
      .filter((q) => q.text);
    const plannedCount = plannedList.length || 1;
    const maxQuestions = Math.max(3, plannedCount) + 3;
    const answeredCount = questions.filter((q) => q && q.answeredAt).length;
    const rootKey = target.rootId || target.id;
    let depth = target.isFollowUp ? 1 : 0;
    for (const h of history) {
      if (h.isFollowUp && (h.rootId || null) === rootKey) depth += 1;
    }
    const followUpText = evaluated.followUp ? str(evaluated.followUp).trim() : '';

    let nextQuestion = null;
    if (followUpText && depth < 2 && answeredCount <= plannedCount + 2 && answeredCount + 1 <= maxQuestions) {
      nextQuestion = makeQuestion({
        text: followUpText,
        kind: target.kind,
        index: questions.length,
        isFollowUp: true,
        rootId: rootKey,
        at: now,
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
    interview.updatedAt = now;
    persist();
    return {
      interview: clone(interview),
      evaluation: clone(evaluated.evaluation),
      nextQuestion: nextQuestion ? clone(nextQuestion) : null,
    };
  }

  function finishInterview(interview) {
    if (interview.status === 'completed' && interview.report) return interview;
    const questions = Array.isArray(interview.questions) ? interview.questions : [];
    const answered = questions.filter((q) => q && q.answeredAt);
    if (!answered.length) {
      throw pushError(400, 'NO_ANSWERS', '还没有作答任何题目，请至少完成 1 道题后再结束面试');
    }
    const { report } = interviewReport({ questions, style: interview.style, job: interview.jobId ? findJob(interview.jobId) : null, resume: interview.resumeSnapshot });
    interview.status = 'completed';
    interview.endedAt = nowIso();
    interview.report = report;
    interview.currentIndex = questions.length;
    interview.updatedAt = interview.endedAt;
    persist();
    return interview;
  }

  function retryInterview(old) {
    const now = nowIso();
    const job = old.jobId ? findJob(old.jobId) : null;
    const style = old.style || 'standard';
    const round = old.round || '综合';
    const durationMin = Number(old.durationMin) || 15;

    // 快照规则：优先该岗位当前投递快照；否则沿用原会话快照内容
    let snapshot = null;
    if (old.jobId) {
      const apps = data.applications
        .filter((a) => a.jobId === old.jobId && a.resumeSnapshot && typeof a.resumeSnapshot.content === 'object')
        .sort((a, b) => str(b.updatedAt || '').localeCompare(str(a.updatedAt || '')));
      if (apps.length) {
        const snap = apps[0].resumeSnapshot;
        snapshot = { resumeId: snap.resumeId || null, name: str(snap.name) || '简历快照', content: clone(snap.content), lockedAt: now };
      }
    }
    if (!snapshot && old.resumeSnapshot && typeof old.resumeSnapshot.content === 'object') {
      snapshot = { resumeId: old.resumeSnapshot.resumeId || null, name: str(old.resumeSnapshot.name) || '简历快照', content: clone(old.resumeSnapshot.content), lockedAt: now };
    }
    if (!snapshot) snapshot = resolveInterviewSnapshot({ jobId: old.jobId || null, resumeId: old.resumeId || null, at: now });

    const targetCount = questionCountForDuration(durationMin);
    const { questions: plan } = interviewStart({ job, resume: snapshot, style, round, durationMin, count: targetCount, knowledge: [] });

    // 首题优先取 report.nextPractice[0]，否则取最低分已答题原文
    let weakText = '';
    let weakKind = '';
    const origQuestions = Array.isArray(old.questions) ? old.questions : [];
    if (old.report && Array.isArray(old.report.nextPractice) && old.report.nextPractice.length) {
      weakText = str(old.report.nextPractice[0]).slice(0, 200);
      const matched = origQuestions.find((q) => q && (q.text === weakText || q.text.includes(weakText) || weakText.includes(q.text)));
      weakKind = matched && matched.kind ? matched.kind : 'behavior';
    } else {
      const answered = origQuestions.filter((q) => q && q.answeredAt).sort((a, b) => ((a.evaluation && a.evaluation.score) || 0) - ((b.evaluation && b.evaluation.score) || 0));
      if (answered.length) {
        weakText = str(answered[0].text).slice(0, 200);
        weakKind = answered[0].kind || 'behavior';
      }
    }
    const lowQ = origQuestions.filter((q) => q && q.answeredAt).sort((a, b) => ((a.evaluation && a.evaluation.score) || 0) - ((b.evaluation && b.evaluation.score) || 0))[0];
    if (weakText && lowQ && !weakKind) weakKind = lowQ.kind || 'behavior';
    if (weakText && weakKind === 'behavior' && lowQ && lowQ.kind) weakKind = lowQ.kind;

    const planned = [];
    const seen = new Set();
    const addPlanned = (text, kind) => {
      const t = str(text).slice(0, 200).trim();
      if (!t) return;
      const key = t.replace(/\s+/g, '').toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      planned.push({ text: t, kind: kind || 'behavior' });
    };
    if (weakText) addPlanned(weakText, weakKind);
    for (const q of plan) {
      if (planned.length >= targetCount) break;
      addPlanned(q.text, q.kind);
    }
    let pad = 1;
    while (planned.length < targetCount && pad <= 10) {
      addPlanned(`请结合一个真实案例，谈谈你在${job && job.title ? job.title : '目标岗位'}相关工作中的做法与思考（第 ${pad} 题）。`, 'behavior');
      pad += 1;
    }
    const finalPlanned = planned.length ? planned : plan;
    const interview = buildSession({ job, snapshot, style, round, durationMin, planned: finalPlanned, at: now, retryOf: old.id });
    data.interviews.push(interview);
    persist();
    return interview;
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

    // 模拟面试统计
    const completed = data.interviews.filter((it) => it && (it.status === 'completed' || (it.report && typeof it.report === 'object')));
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
      interview: { count: completed.length, avgByDimension, trend, weakTopics },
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
    const [pathOnly] = p.split('?');
    let seg;
    try {
      seg = pathOnly.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      seg = pathOnly.split('/').filter(Boolean);
    }
    const b = body && typeof body === 'object' ? body : {};
    try {
      return await dispatch(m, seg, b);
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

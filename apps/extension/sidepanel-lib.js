// JobFlow 岗位助手 v3.0 — side panel 纯逻辑（零构建、无 DOM 依赖，可在 Node 中单测）

export const DEFAULT_BASE = 'http://127.0.0.1:4173';
export const BASE_KEY = 'workbenchBase';
export const DRAFT_KEY = 'jobflow-side-draft-v3';
export const RESUME_SELECTION_KEY = 'jobflow-side-resume-selection';

const ALLOWED_QUERY_KEYS = new Set([
  'id', 'jobid', 'job_id', 'positionid', 'position_id', 'postid', 'post_id',
  'requisitionid', 'requisition_id', 'vacancyid', 'vacancy_id', 'roleid', 'role_id',
  'jobrequisitionid', 'job_requisition_id'
]);

export function normalizeBase(input) {
  const raw = String(input === undefined || input === null ? '' : input).trim();
  if (!raw) return { ok: false, message: '请输入本地工作台地址，例如 http://127.0.0.1:4173 或 http://127.0.0.1:4180' };
  if (/\s/.test(raw)) return { ok: false, message: '地址不能包含空格，请输入如 http://127.0.0.1:4173 或 http://127.0.0.1:4180' };
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, message: '地址格式不正确，请输入以 http:// 或 https:// 开头的地址，例如 http://127.0.0.1:4173 或 http://127.0.0.1:4180' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, message: '仅支持 http:// 或 https:// 地址，不能使用其他协议；例如 http://127.0.0.1:4173 或 http://127.0.0.1:4180' };
  }
  if (!url.hostname) return { ok: false, message: '地址缺少主机名，请输入如 http://127.0.0.1:4173 或 http://localhost:4180' };
  if (url.username || url.password) return { ok: false, message: '工作台地址中不要包含用户名或密码，请输入如 http://127.0.0.1:4173' };
  if (url.search || url.hash) return { ok: false, message: '工作台地址中不要包含 ? 或 #，请输入如 http://127.0.0.1:4173 的纯地址' };
  const pathPart = url.pathname && url.pathname !== '/' ? url.pathname.replace(/\/+$/, '') : '';
  return { ok: true, base: `${url.protocol}//${url.host}${pathPart}` };
}

export function isLoopbackBase(base) {
  try {
    const host = new URL(base).hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

/** 连接状态胶囊的短地址：只显示端口（或主机名），完整地址保留在 title 与 04 设置中 */
export function displayBaseShort(base) {
  try {
    const u = new URL(base);
    if (u.port) return `:${u.port}`;
    return u.hostname || String(base);
  } catch {
    return String(base === undefined || base === null ? '' : base);
  }
}

/** 用于比较岗位页面身份的标准 URL（去掉查询串/哈希与末尾斜杠） */
export function normalizeContextUrl(raw) {
  const value = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!value) return '';
  try {
    const u = new URL(value);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return value.toLowerCase();
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.protocol}//${u.host.toLowerCase()}${pathname}`;
  } catch {
    return value.toLowerCase();
  }
}

/**
 * 比较读取岗位时记录的身份与当前页面的身份。
 * 只有能确认是同一标签页、同一页面地址且岗位标题/公司/页面标题至少一项吻合时才通过。
 */
export function compareJobContext(expected, observed) {
  const exp = expected && typeof expected === 'object' ? expected : null;
  if (!exp || !exp.url) {
    return { ok: false, reason: 'unconfirmed', message: '尚未确认当前岗位，请重新点击「读取当前岗位」后再操作。' };
  }
  if (!observed || typeof observed !== 'object') {
    return { ok: false, reason: 'unconfirmed', message: '无法确认当前页面仍是该岗位，请重新点击「读取当前岗位」后再操作。' };
  }
  if (exp.tabId !== undefined && exp.tabId !== null && observed.tabId !== undefined && observed.tabId !== null &&
    String(exp.tabId) !== String(observed.tabId)) {
    return { ok: false, reason: 'tab-switched', message: '当前标签页已切换，不是读取时的岗位页面；请切回原岗位并重新读取。' };
  }
  const expUrl = normalizeContextUrl(exp.url);
  const obsUrl = normalizeContextUrl(observed.url);
  if (!expUrl || !obsUrl) {
    return { ok: false, reason: 'unconfirmed', message: '无法确认当前页面地址，请重新点击「读取当前岗位」后再操作。' };
  }
  if (expUrl !== obsUrl) {
    return { ok: false, reason: 'url-changed', message: '当前页面地址已变化，可能已切换到其他岗位；请重新点击「读取当前岗位」。' };
  }
  const norm = (v) => String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase();
  const expTitle = norm(exp.title);
  const obsTitle = norm(observed.title);
  const expCompany = norm(exp.company);
  const obsCompany = norm(observed.company);
  const expPage = norm(exp.pageTitle);
  const obsPage = norm(observed.pageTitle);
  const titleConfirmed = Boolean(expTitle && obsTitle && expTitle === obsTitle);
  const companyConfirmed = Boolean(expCompany && obsCompany && expCompany === obsCompany);
  const pageConfirmed = Boolean(expPage && obsPage && expPage === obsPage);
  if (expTitle && obsTitle && expTitle !== obsTitle) {
    return { ok: false, reason: 'job-changed', message: '当前页面岗位标题与读取时不一致（可能已站内换岗）；请重新点击「读取当前岗位」。' };
  }
  if (expCompany && obsCompany && expCompany !== obsCompany) {
    return { ok: false, reason: 'job-changed', message: '当前页面公司信息与读取时不一致（可能已站内换岗）；请重新点击「读取当前岗位」。' };
  }
  if (expPage && obsPage && expPage !== obsPage && !titleConfirmed && !companyConfirmed) {
    return { ok: false, reason: 'job-changed', message: '当前页面内容与读取时不一致（可能已站内换岗）；请重新点击「读取当前岗位」。' };
  }
  if (!titleConfirmed && !companyConfirmed && !pageConfirmed) {
    return { ok: false, reason: 'unconfirmed', message: '无法确认当前页面仍是该岗位；请重新点击「读取当前岗位」后再操作。' };
  }
  return { ok: true, reason: 'ok', message: '' };
}

/**
 * 清理岗位链接中的临时/敏感查询参数：仅保留少数明确的岗位 ID 参数，去掉全部追踪/会话/签名类参数与 hash。
 */
export function sanitizeJobUrl(raw) {
  const value = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!value) return '';
  let url;
  try {
    url = new URL(value);
  } catch {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  url.username = '';
  url.password = '';
  url.hash = '';
  const kept = [];
  for (const [key, val] of url.searchParams.entries()) {
    if (ALLOWED_QUERY_KEYS.has(String(key).toLowerCase())) kept.push([key, val]);
  }
  url.search = '';
  for (const [key, val] of kept) url.searchParams.append(key, val);
  return url.toString();
}

export function normalizeJobUrl(raw) {
  const clean = sanitizeJobUrl(raw);
  if (!clean) return String(raw === undefined || raw === null ? '' : raw).trim().toLowerCase();
  try {
    const url = new URL(clean);
    url.hash = '';
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const params = [...url.searchParams.entries()]
      .map(([k, v]) => [k.toLowerCase(), v])
      .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    const query = params.map(([k, v]) => `${k}=${v}`).join('&');
    return `${url.protocol}//${url.host.toLowerCase()}${pathname}${query ? `?${query}` : ''}`.toLowerCase();
  } catch {
    return clean.toLowerCase();
  }
}

export function normText(value) {
  return String(value === undefined || value === null ? '' : value).trim().toLowerCase().replace(/\s+/g, '');
}

export function findDuplicateJob(jobs, payload) {
  const list = Array.isArray(jobs) ? jobs.filter((job) => job && job.id) : [];
  const url = normalizeJobUrl(payload && payload.url);
  if (url) {
    const byUrl = list.find((job) => normalizeJobUrl(job.url) === url);
    if (byUrl) return byUrl;
  }
  const title = normText(payload && payload.title);
  const company = normText(payload && payload.company);
  if (title && company) {
    const byName = list.find((job) => normText(job.title) === title && normText(job.company) === company);
    if (byName) return byName;
  }
  return null;
}

export function splitLines(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function splitListLines(text) {
  return splitLines(text)
    .map((line) => line.replace(/^(?:[-*•·●▪◦◆■□]+\s*|\d{1,2}\s*[、.．)）]\s*)/, '').trim())
    .filter(Boolean);
}

const RESP_HEADING_RE = /^(?:岗位职责|职位职责|工作职责|职责描述|工作内容|你将负责|岗位描述)\s*[:：]?/;
const REQ_HEADING_RE = /^(?:任职要求|岗位要求|职位要求|任职资格|任职条件|我们希望你|你需要具备|招聘要求|能力要求|我们期待你)\s*[:：]?/;
const STOP_HEADING_RE = /^(?:薪资福利|福利待遇|公司介绍|关于我们|工作地点|投递方式|联系方式|团队介绍|职位诱惑|岗位亮点|招聘流程|职位亮点|工作福利|加分项)\s*[:：]?/;

export function extractSectionsFromText(text) {
  const lines = splitLines(text);
  const responsibilities = [];
  const requirements = [];
  let mode = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (REQ_HEADING_RE.test(line)) {
      mode = 'req';
      const rest = line.replace(REQ_HEADING_RE, '').replace(/^[:：]\s*/, '').trim();
      if (rest) requirements.push(rest);
      continue;
    }
    if (RESP_HEADING_RE.test(line)) {
      mode = 'resp';
      const rest = line.replace(RESP_HEADING_RE, '').replace(/^[:：]\s*/, '').trim();
      if (rest) responsibilities.push(rest);
      continue;
    }
    if (STOP_HEADING_RE.test(line)) {
      mode = '';
      continue;
    }
    if (mode === 'req') requirements.push(line);
    else if (mode === 'resp') responsibilities.push(line);
  }
  if (!responsibilities.length) {
    const fallback = lines.filter((line) => /(负责|参与|推动|主导|搭建|设计|优化|维护|分析|开发|协同|协助|跟进|落地)/.test(line));
    if (fallback.length) responsibilities.push(...fallback.slice(0, 6));
  }
  if (!requirements.length) {
    const fallback = lines.filter((line) => !RESP_HEADING_RE.test(line) && !STOP_HEADING_RE.test(line) &&
      /(熟悉|掌握|具备|优先|经验|本科|硕士|博士|大专|学历|能力|了解|以上|应届|沟通|团队|扎实|良好)/.test(line));
    if (fallback.length) requirements.push(...fallback.slice(0, 8));
  }
  return {
    responsibilitiesText: responsibilities.map((line) => line.replace(/^(?:[-*•·●▪◦◆■□]+\s*|\d{1,2}\s*[、.．)）]\s*)/, '').trim()).filter(Boolean).join('\n'),
    requirementsText: requirements.map((line) => line.replace(/^(?:[-*•·●▪◦◆■□]+\s*|\d{1,2}\s*[、.．)）]\s*)/, '').trim()).filter(Boolean).join('\n')
  };
}

const SKILL_TERMS = [
  'JavaScript', 'TypeScript', 'React', 'Vue', 'Angular', 'Node.js', 'Express', 'Python', 'Java', 'Go', 'C++', 'SQL', 'MySQL', 'PostgreSQL', 'MongoDB', 'Redis', 'Docker', 'Kubernetes', 'Linux', 'Git', 'Webpack', 'Vite',
  '数据分析', '数据挖掘', '数据可视化', '数据建模', '用户增长', '用户运营', '内容运营', '产品运营', '活动运营', '产品经理', '产品设计', '需求分析', '竞品分析', '市场调研', '用户研究', '原型设计', '交互设计', 'UI设计', '视觉设计', 'Figma', 'Axure',
  '项目管理', '团队管理', '跨部门协作', '沟通能力', '沟通协调', '团队协作', '商务拓展', '客户成功',
  'Excel', 'Power BI', 'Tableau', 'PPT', 'Word', 'Office', 'SPSS',
  '机器学习', '深度学习', '自然语言处理', 'NLP', '计算机视觉', '大模型', 'LLM', 'AIGC', 'Prompt', '推荐系统', '算法',
  '自动化测试', '性能测试', '单元测试', '软件测试', 'Selenium', 'Playwright', '运维', '云计算', '微服务', '分布式', '系统设计', '架构设计',
  '英语', '日语', '招聘', '人力资源', '财务分析', '供应链', '电商', '短视频', '直播', 'SEO', 'SEM', '品牌营销', '市场推广', '文案写作', '内容策划', '活动策划', '销售', '客服'
];
const ROLE_TERMS = ['产品经理', '产品运营', '产品助理', '前端开发', '后端开发', '数据分析', '数据运营', '用户增长', '内容运营', '活动策划', '市场推广', '商务拓展', '项目管理', 'UI设计', '交互设计', '视觉设计', '测试', '运维', '算法'];

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findTerms(text, dictionary) {
  const hay = String(text || '');
  const lower = hay.toLowerCase();
  const hits = [];
  for (const term of dictionary) {
    const low = term.toLowerCase();
    if (!low) continue;
    if (/^[\x20-\x7e]+$/.test(term)) {
      const re = new RegExp(`(?<![a-z0-9+#.])${escapeRegExp(low)}(?![a-z0-9+#.])`, 'g');
      const idx = lower.search(re);
      if (idx >= 0) hits.push({ term, index: idx });
    } else {
      const idx = lower.indexOf(low);
      if (idx >= 0) hits.push({ term, index: idx });
    }
  }
  hits.sort((a, b) => a.index - b.index || b.term.length - a.term.length);
  const seen = new Set();
  const out = [];
  for (const hit of hits) {
    const key = hit.term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(hit.term);
  }
  return out;
}

/**
 * 根据表单文本在本地推导 parsed 字段（不调用模型），随保存请求一起提交。
 */
export function deriveParsedFromForm({ title, jdText, requirementsText, responsibilitiesText } = {}) {
  const jd = String(jdText || '');
  const reqText = String(requirementsText || '');
  const respText = String(responsibilitiesText || '');
  const sections = extractSectionsFromText(jd);
  const allText = `${jd}\n${reqText}\n${respText}`;
  const skills = findTerms(allText, SKILL_TERMS).slice(0, 12);
  const roleHits = findTerms(allText, ROLE_TERMS).slice(0, 6);
  const keywords = [...new Set([...skills, ...roleHits])].slice(0, 10);
  if (!keywords.length && String(title || '').trim()) keywords.push(String(title).trim());
  if (!keywords.length) keywords.push('通用能力');
  const requirements = splitListLines(reqText || sections.requirementsText);
  const responsibilities = splitListLines(respText || sections.responsibilitiesText);
  return {
    keywords,
    skills: skills.length ? skills : keywords.slice(0, 4),
    responsibilities,
    requirements
  };
}

/**
 * JD/岗位信息完整度检查：缺失时提示补充，不自动同步；不绕过站点登录或截断限制。
 */
export function evaluateJobQuality({ title, company, jdText, requirementsText } = {}, meta = {}, jdManuallyEdited = false) {
  const jd = String(jdText || '').trim();
  const jdLen = Array.from(jd).length;
  const t = String(title || '').trim();
  const c = String(company || '').trim();
  const req = String(requirementsText || '').trim();
  if (!jdLen) return { ok: false, state: 'error', code: 'JD_EMPTY', message: 'JD 为空：请点击「读取当前岗位」或手动粘贴岗位描述。' };
  if (!t) return { ok: false, state: 'error', code: 'TITLE_MISSING', message: '缺少岗位名称，请补充后再自动同步。' };
  if (!c) return { ok: false, state: 'error', code: 'COMPANY_MISSING', message: '缺少公司名称，请补充后再自动同步。' };
  if (jdLen < 40) return { ok: false, state: 'error', code: 'JD_TOO_SHORT', message: `JD 不完整：当前仅 ${jdLen} 字，请补充岗位职责与任职要求（至少 40 字）后再自动同步。` };
  if (!jdManuallyEdited && meta && meta.isTruncated) {
    return { ok: false, state: 'warn', code: 'JD_TRUNCATED', message: 'JD 可能被网站截断或只显示摘要：请登录后重新读取，或在下方补全 JD 与任职要求（补全后会自动同步，不绕过站点限制）。' };
  }
  if (!req) {
    return { ok: false, state: 'warn', code: 'REQUIREMENTS_MISSING', message: '缺少任职要求：请补充「任职要求」后再自动同步。' };
  }
  return { ok: true, state: 'ok', code: 'OK', message: `信息完整（JD ${jdLen} 字），已自动同步到工作台。` };
}

export function kindLabel(kind) {
  if (kind === 'master') return '主简历';
  if (kind === 'tailored') return '定制简历';
  if (kind === 'optimized') return '优化简历';
  return '简历';
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasExperience(content) {
  const c = content && typeof content === 'object' ? content : {};
  const basic = c.basic && typeof c.basic === 'object' ? c.basic : {};
  return (Array.isArray(c.items) && c.items.length > 0) ||
    (Array.isArray(c.skills) && c.skills.length > 0) ||
    (Array.isArray(c.skillLines) && c.skillLines.length > 0) ||
    hasText(basic.summary);
}

/**
 * D1 合并来源说明：身份（name/phone/email/location/title）优先来自经历库，
 * 经历（items/skills/skillLines/summary）优先来自所选简历，空则回退经历库。
 */
export function describeGreetingMerge(resolved, profile) {
  const p = profile && typeof profile === 'object' ? profile : {};
  const pBasic = p.basic && typeof p.basic === 'object' ? p.basic : {};
  const useProfile = Boolean(resolved && resolved.useProfile) || !(resolved && resolved.resume);
  const resume = resolved && resolved.resume ? resolved.resume : null;
  if (useProfile) return '身份来自经历库 · 经历来自经历库';
  const sourceLabel = kindLabel(resume.kind) || '简历';
  const profileIdentity = ['name', 'phone', 'email', 'location', 'title'].some((key) => hasText(pBasic[key]));
  const identity = profileIdentity ? '经历库' : sourceLabel;
  const experience = hasExperience(resume.content) ? sourceLabel : '经历库';
  return `身份来自${identity} · 经历来自${experience}`;
}

/**
 * 简历选择与合理回退：
 * - selection === 'auto'：优先沿用该岗位投递已绑定的简历快照；否则工作台主简历（最新更新）；否则最近更新简历；否则回退个人经历库。
 * - 明确选择某版本时使用该版本；若该版本已不存在，则自动回退到上述自动链并给出说明。
 */
export function resolveResumeChoice(state, jobId, selection) {
  const resumes = Array.isArray(state && state.resumes) ? state.resumes.filter((r) => r && r.id) : [];
  const apps = Array.isArray(state && state.applications) ? state.applications : [];
  const pickLatest = (list) => list
    .slice()
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))[0] || null;
  const chooseAuto = () => {
    if (!resumes.length) {
      return {
        selection: 'auto',
        resumeId: '',
        useProfile: true,
        resume: null,
        resumeName: '',
        source: 'profile',
        label: '回退：个人经历库（工作台暂无可用的简历版本）'
      };
    }
    const app = apps.find((item) => item && item.jobId === jobId);
    const snapshotId = app
      ? ((app.resumeSnapshot && app.resumeSnapshot.resumeId) || app.resumeId || '')
      : '';
    const snapshotResume = snapshotId ? resumes.find((r) => r.id === snapshotId) : null;
    if (snapshotResume) {
      return {
        selection: 'auto',
        resumeId: snapshotResume.id,
        useProfile: false,
        resume: snapshotResume,
        resumeName: snapshotResume.name || '未命名简历',
        source: 'application-snapshot',
        label: `沿用工作台当前简历：${snapshotResume.name || '未命名简历'}（该岗位投递已绑定）`
      };
    }
    const master = pickLatest(resumes.filter((r) => r.kind === 'master'));
    if (master) {
      return {
        selection: 'auto',
        resumeId: master.id,
        useProfile: false,
        resume: master,
        resumeName: master.name || '主简历',
        source: 'master',
        label: `沿用工作台当前简历：${master.name || '主简历'}（主简历）`
      };
    }
    const latest = pickLatest(resumes);
    return {
      selection: 'auto',
      resumeId: latest.id,
      useProfile: false,
      resume: latest,
      resumeName: latest.name || '未命名简历',
      source: 'latest',
      label: `沿用工作台最近更新的简历：${latest.name || '未命名简历'}`
    };
  };
  if (!selection || selection === 'auto') return chooseAuto();
  const selected = resumes.find((r) => r.id === selection);
  if (selected) {
    return {
      selection: selected.id,
      resumeId: selected.id,
      useProfile: false,
      resume: selected,
      resumeName: selected.name || '未命名简历',
      source: 'manual',
      label: `已选简历：${selected.name || '未命名简历'}（${kindLabel(selected.kind)}）`
    };
  }
  const fallback = chooseAuto();
  const cleanLabel = fallback.label.replace(/^沿用工作台当前简历：|^沿用工作台最近更新的简历：|^回退：/, '');
  return {
    ...fallback,
    selectedMissing: selection,
    label: `原选择简历已不可用，已回退：${cleanLabel}`
  };
}

export function normalizeProgressFromApplication(app) {
  const p = app && app.progress && typeof app.progress === 'object' ? app.progress : {};
  return {
    resumeRequested: p.resumeRequested === true,
    resumeSent: p.resumeSent === true,
    resumeReceived: p.resumeReceived === true,
    interviewInvited: p.interviewInvited === true,
    interviewAt: typeof p.interviewAt === 'string' ? p.interviewAt : ''
  };
}

export const STAGE_LABELS = {
  todo: '待投递',
  contacted: '已沟通',
  resume_sent: '已发简历',
  interviewing: '面试中',
  offer: 'Offer',
  rejected: '未通过'
};

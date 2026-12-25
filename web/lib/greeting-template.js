// JobFlow W3 · S08 个性化话术模板纯引擎（浏览器/Node 通用，零依赖、零网络、零模型调用）
// 契约：W0/契约.md §8；命名：candidate.* / job.* / custom.<label>；错误码：INVALID_REQUEST / TEMPLATE_SAMPLE_LEAK 等。
// 规则：固定段逐字保留（仅 CRLF→LF、去首尾空白）；动态段只替换占位符；不自动补删标点、不重排编号。
// 示例身份/薪资/旧公司仅用于识别与内存防泄漏校验，绝不写入模板（sampleValues 落库恒为 []）。

export const DEFAULT_TEMPLATE_ID = 'tpl_builtin_default';

export const TEMPLATE_LIMITS = Object.freeze({
  rawTextMax: 4000,
  textMax: 4000,
  templateTextMax: 4000,
  nameMax: 60,
  templatesMax: 100,
  segmentsMax: 120,
  manualTextMax: 4000,
  overrideMax: 400
});

export const CITIES = [
  '北京', '上海', '广州', '深圳', '杭州', '成都', '南京', '武汉', '西安', '苏州', '厦门', '长沙', '重庆',
  '天津', '合肥', '青岛', '郑州', '济南', '大连', '宁波', '无锡', '佛山', '东莞', '珠海', '中山', '福州',
  '昆明', '贵阳', '南昌', '太原', '石家庄', '哈尔滨', '长春', '沈阳', '兰州', '海口', '乌鲁木齐',
  '呼和浩特', '南宁', '银川', '西宁', '拉萨', '香港', '澳门', '台北', '远程', '居家'
];

export const SKILL_TERMS = [
  '需求分析', '用户研究', '数据分析', '数据挖掘', '数据可视化', '数据建模', '数据运营', '用户增长',
  '用户运营', '内容运营', '活动运营', '新媒体运营', '社群运营', '产品运营', '产品设计', '产品规划',
  '原型设计', '交互设计', '视觉设计', 'UI设计', '竞品分析', '市场调研', '项目管理', '团队管理',
  '跨部门协作', '沟通协作', '沟通能力', '沟通协调', '团队协作', '客户沟通', '商务谈判', '商务拓展',
  '客户成功', '客户服务', '品牌营销', '市场推广', '渠道运营', '内容策划', '活动策划', '创意策划',
  '文案写作', '短视频', '直播', '电商', '跨境电商', 'SEO', 'SEM', '投放', '销售', '客服', '招聘',
  '人力资源', '绩效考核', '薪酬福利', '员工关系', '财务分析', '会计核算', '税务', '审计', '供应链',
  '物流', '采购', '英语', '日语', '雅思', '托福', 'AI产品', '大模型', 'LLM', 'AIGC', 'Prompt',
  'Prompt 设计', 'Prompt 工程', 'RAG', '机器学习', '深度学习', '自然语言处理', 'NLP', '计算机视觉',
  '推荐系统', '算法', '搜索', '前端开发', '后端开发', '全栈开发', '移动端开发', '测试', '自动化测试',
  '性能测试', '软件测试', '运维', '云计算', '微服务', '分布式', '高并发', '系统设计', '架构设计',
  'JavaScript', 'TypeScript', 'React', 'Vue', 'Node.js', 'Python', 'Java', 'Go', 'SQL', 'MySQL',
  'PostgreSQL', 'MongoDB', 'Redis', 'Docker', 'Kubernetes', 'AWS', 'Linux', 'Git', 'Excel',
  'Power BI', 'Tableau', 'PPT', 'Figma', 'Axure', 'Sketch', 'Photoshop', 'PRD'
];

// 动态字段表（W0 字段 + 细分字段扩展；细分字段优先映射既有资料，其次 custom.<label> 显式值）
export const DYNAMIC_FIELDS = {
  'candidate.name': {
    id: 'candidate.name', label: '姓名', aliases: ['姓名', '名字', 'name', '候选人姓名', '我的名字'],
    fallback: '求职者', defaultWrite: true, sensitive: false, source: 'profile.basic.name'
  },
  'candidate.phone': {
    id: 'candidate.phone', label: '手机号', aliases: ['电话', '手机', '手机号', '联系电话', 'phone', 'tel', 'mobile'],
    fallback: '', defaultWrite: false, sensitive: true, source: 'profile.basic.phone'
  },
  'candidate.email': {
    id: 'candidate.email', label: '邮箱', aliases: ['邮箱', '电子邮箱', 'email', 'mail'],
    fallback: '', defaultWrite: false, sensitive: true, source: 'profile.basic.email'
  },
  'candidate.wechat': {
    id: 'candidate.wechat', label: '微信号', aliases: ['微信', '微信号', 'wechat', 'wx'],
    fallback: '', defaultWrite: false, sensitive: true, customLabels: ['微信', '微信号', 'wechat', 'WeChat'], source: 'customFields 微信'
  },
  'candidate.location': {
    id: 'candidate.location', label: '城市', aliases: ['城市', '所在地', 'location', '所在城市', '期望工作地点'],
    fallback: '', defaultWrite: false, sensitive: true, omitByDefault: true, source: 'profile.basic.location（默认不写）'
  },
  'candidate.jobIntent': {
    id: 'candidate.jobIntent', label: '求职意向', aliases: ['求职意向', '意向岗位', 'jobIntent', '期望岗位', '期望职位', '意向职位'],
    fallback: '', defaultWrite: false, sensitive: true, omitByDefault: true, source: 'profile.basic.title（默认不写）'
  },
  'candidate.skills': {
    id: 'candidate.skills', label: '技能', aliases: ['技能', '技能列表', 'skills', '匹配技能', '核心技能', '专业技能'],
    fallback: '', defaultWrite: true, sensitive: false, customLabels: ['技能', '专业技能'], source: '经历来源 skills/skillLines（与岗位最相关 1-3 项）'
  },
  'candidate.experience': {
    id: 'candidate.experience', label: '经历', aliases: ['经历', 'experience', '相关经历', '工作经历', '项目经历', '项目名称', '项目'],
    fallback: '', defaultWrite: true, sensitive: false, customLabels: ['经历', '工作经历'], source: '经历来源 items 中与岗位最相关的一段真实经历'
  },
  'candidate.highlight.1': {
    id: 'candidate.highlight.1', label: '经历亮点 1', aliases: ['亮点1', '经历亮点1', '亮点一', 'highlight1'],
    fallback: '', defaultWrite: false, sensitive: false, customLabels: ['亮点1', '经历亮点1'], source: '经历来源要点/摘要（按岗位相关度）'
  },
  'candidate.highlight.2': {
    id: 'candidate.highlight.2', label: '经历亮点 2', aliases: ['亮点2', '经历亮点2', '亮点二', 'highlight2'],
    fallback: '', defaultWrite: false, sensitive: false, customLabels: ['亮点2', '经历亮点2'], source: '经历来源要点/摘要（按岗位相关度）'
  },
  'candidate.highlight.3': {
    id: 'candidate.highlight.3', label: '经历亮点 3', aliases: ['亮点3', '经历亮点3', '亮点三', 'highlight3'],
    fallback: '', defaultWrite: false, sensitive: false, customLabels: ['亮点3', '经历亮点3'], source: '经历来源要点/摘要（按岗位相关度）'
  },
  'candidate.education': {
    id: 'candidate.education', label: '教育经历', aliases: ['教育经历', '教育背景', 'education'],
    fallback: '', defaultWrite: false, sensitive: false, customLabels: ['教育经历', '教育背景'], source: '教育条目（学校 + 专业）'
  },
  'candidate.school': {
    id: 'candidate.school', label: '学校', aliases: ['学校', '毕业院校', 'school', '院校'],
    fallback: '', defaultWrite: false, sensitive: false, customLabels: ['学校', '毕业院校'], source: '教育条目 org，其次 customFields 学校'
  },
  'candidate.major': {
    id: 'candidate.major', label: '专业', aliases: ['专业', 'major'],
    fallback: '', defaultWrite: false, sensitive: false, customLabels: ['专业'], source: '教育条目 role，其次 customFields 专业'
  },
  'candidate.referrer': {
    id: 'candidate.referrer', label: '内推人/推荐人', aliases: ['内推人', '推荐人', 'referrer', '联系人'],
    fallback: '', defaultWrite: false, sensitive: true, customLabels: ['内推人', '推荐人', '联系人'], source: 'customFields 内推人/推荐人（仅显式包含时）'
  },
  'job.title': {
    id: 'job.title', label: '岗位', aliases: ['岗位', '岗位名称', '职位', '职位名称', '应聘岗位', '目标岗位', 'jobTitle', 'position', 'title'],
    fallback: '该岗位', defaultWrite: true, sensitive: false, source: 'job.title'
  },
  'job.company': {
    id: 'job.company', label: '公司', aliases: ['公司', '公司名称', '企业', '企业名称', '公司名', '目标公司', 'company'],
    fallback: '贵公司', defaultWrite: true, sensitive: false, source: 'job.company'
  }
};

function normKey(value) {
  return String(value === null || value === undefined ? '' : value).trim().toLowerCase().replace(/\s+/g, '');
}

const ALIAS_TO_FIELD = (() => {
  const map = {};
  Object.values(DYNAMIC_FIELDS).forEach((def) => {
    map[normKey(def.id)] = def.id;
    const tail = def.id.split('.').pop();
    if (tail) map[normKey(tail)] = def.id;
    (def.aliases || []).forEach((alias) => { map[normKey(alias)] = def.id; });
  });
  return map;
})();

export function resolveDynamicField(name) {
  const raw = String(name === null || name === undefined ? '' : name).trim();
  if (!raw) return null;
  const key = normKey(raw);
  if (ALIAS_TO_FIELD[key]) return ALIAS_TO_FIELD[key];
  if (/^custom\./i.test(raw)) {
    const label = raw.slice(7).trim();
    return label ? `custom.${label}` : null;
  }
  return null;
}

export function fieldDef(field) {
  if (DYNAMIC_FIELDS[field]) return DYNAMIC_FIELDS[field];
  if (typeof field === 'string' && /^custom\./.test(field)) {
    const label = field.slice(7) || '自定义';
    return {
      id: field, label, aliases: [label], fallback: '', defaultWrite: false, sensitive: false,
      custom: true, customLabels: [label], source: 'customFields 对应标签'
    };
  }
  return { id: String(field || 'custom.自定义'), label: String(field || '自定义'), aliases: [], fallback: '', defaultWrite: false, sensitive: false, custom: true, customLabels: [] };
}

export function cloneValue(value) {
  return JSON.parse(JSON.stringify(value));
}

function cleanText(value, max) {
  if (value === null || value === undefined) return '';
  const s = typeof value === 'string' ? value : String(value);
  const out = s.replace(/\r\n?/g, '\n').trim();
  return max ? out.slice(0, max) : out;
}

function isNonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function stripFormatting(text) {
  let s = String(text === null || text === undefined ? '' : text);
  s = s.replace(/\[\[(?:b|u|bu|h):([\s\S]*?)\]\]/g, '$1');
  s = s.replace(/\[\[([^\[\]]+?)\]\]/g, '$1');
  return s;
}

function stripBullet(text) {
  let s = stripFormatting(text).replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:\d{1,2}[.、．)）]|[①②③④⑤⑥⑦⑧⑨⑩]|[-*•·●▪▫–—])\s*/, '').trim();
  return s;
}

/* ------------------------------ 稳定序列化与 SHA-256 ------------------------------ */
const SHA_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function utf8Bytes(input) {
  const s = String(input);
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
  const out = [];
  for (let i = 0; i < s.length; i += 1) {
    let code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return Uint8Array.from(out);
}

export function sha256Hex(input) {
  const bytes = typeof input === 'string' ? utf8Bytes(input) : input instanceof Uint8Array ? input : utf8Bytes(input);
  const bitLen = bytes.length * 8;
  const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
  const data = new Uint8Array(padLen);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const w = new Uint32Array(64);
  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  let out = '';
  for (let i = 0; i < 8; i += 1) out += h[i].toString(16).padStart(8, '0');
  return out;
}

export function stableStringify(value) {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return JSON.stringify(value);
  if (t === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (t === 'undefined' || t === 'function' || t === 'symbol') return undefined;
  if (Array.isArray(value)) {
    return `[${value.map((item) => {
      const s = stableStringify(item);
      return s === undefined ? 'null' : s;
    }).join(',')}]`;
  }
  const keys = Object.keys(value).filter((k) => {
    const v = value[k];
    return v !== undefined && typeof v !== 'function' && typeof v !== 'symbol';
  }).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/* ------------------------------ 默认模板 ------------------------------ */
const EN_DEMO_TEMPLATE = typeof globalThis !== 'undefined' && globalThis.__JOBFLOW_EN__ === true;

export const DEFAULT_GREETING_TEMPLATE = EN_DEMO_TEMPLATE ? {
  id: DEFAULT_TEMPLATE_ID,
  name: 'Default greeting',
  builtin: true,
  isDefault: false,
  version: 1,
  segments: [
    { id: 'seg_1', kind: 'fixed', text: 'Hello! I am ' },
    { id: 'seg_2', kind: 'dynamic', field: 'candidate.name', placeholder: '{{Name}}', fallback: 'Applicant', required: false },
    { id: 'seg_3', kind: 'fixed', text: ', and I am interested in the ' },
    { id: 'seg_4', kind: 'dynamic', field: 'job.company', placeholder: '{{Company}}', fallback: 'your company', required: false },
    { id: 'seg_5', kind: 'fixed', text: ' opening for ' },
    { id: 'seg_6', kind: 'dynamic', field: 'job.title', placeholder: '{{Role}}', fallback: 'this role', required: false },
    { id: 'seg_7', kind: 'fixed', text: '. I have hands-on experience in ' },
    { id: 'seg_8', kind: 'dynamic', field: 'candidate.skills', placeholder: '{{Skills}}', fallback: '', required: false },
    { id: 'seg_9', kind: 'fixed', text: '' },
    { id: 'seg_10', kind: 'dynamic', field: 'candidate.experience', placeholder: '{{Experience}}', fallback: '', required: false, prefix: '; ' },
    { id: 'seg_11', kind: 'fixed', text: '. I would welcome the chance to talk further. Thank you for your time!' }
  ],
  sampleValues: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
} : {
  id: DEFAULT_TEMPLATE_ID,
  name: '默认打招呼模板',
  builtin: true,
  isDefault: false,
  version: 1,
  segments: [
    { id: 'seg_1', kind: 'fixed', text: '您好！我是' },
    { id: 'seg_2', kind: 'dynamic', field: 'candidate.name', placeholder: '{{姓名}}', fallback: '求职者', required: false },
    { id: 'seg_3', kind: 'fixed', text: '，看到' },
    { id: 'seg_4', kind: 'dynamic', field: 'job.company', placeholder: '{{公司}}', fallback: '贵公司', required: false },
    { id: 'seg_5', kind: 'fixed', text: '正在招聘' },
    { id: 'seg_6', kind: 'dynamic', field: 'job.title', placeholder: '{{岗位}}', fallback: '该岗位', required: false },
    { id: 'seg_7', kind: 'fixed', text: '，我对该岗位很感兴趣。\n\n我具备' },
    { id: 'seg_8', kind: 'dynamic', field: 'candidate.skills', placeholder: '{{技能}}', fallback: '', required: false },
    { id: 'seg_9', kind: 'fixed', text: '相关经验' },
    { id: 'seg_10', kind: 'dynamic', field: 'candidate.experience', placeholder: '{{经历}}', fallback: '', required: false, prefix: '，' },
    { id: 'seg_11', kind: 'fixed', text: '，期待与您进一步沟通，感谢您的时间！' }
  ],
  sampleValues: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
};

export function defaultGreetingTemplate() {
  return cloneValue(DEFAULT_GREETING_TEMPLATE);
}

/* ------------------------------ 模板结构规范化/校验 ------------------------------ */
export function normalizeTemplateSegments(segments) {
  const list = Array.isArray(segments) ? segments : [];
  const out = [];
  const usedIds = new Set();
  let seq = 0;
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const kind = raw.kind === 'fixed' ? 'fixed' : (raw.kind === 'dynamic' ? 'dynamic' : (raw.field !== undefined ? 'dynamic' : 'fixed'));
    seq += 1;
    let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `seg_${seq}`;
    let suffix = 2;
    while (usedIds.has(id)) { id = `seg_${seq}_${suffix}`; suffix += 1; }
    usedIds.add(id);
    if (kind === 'fixed') {
      const text = typeof raw.text === 'string' ? raw.text.replace(/\r\n?/g, '\n') : (raw.text === undefined || raw.text === null ? '' : String(raw.text).replace(/\r\n?/g, '\n'));
      if (text === '') continue;
      out.push({ id, kind: 'fixed', text });
    } else {
      const rawField = String(raw.field === undefined || raw.field === null ? '' : raw.field).trim();
      if (!rawField) continue;
      let field = resolveDynamicField(rawField);
      if (!field) field = `custom.${rawField}`;
      const def = fieldDef(field);
      const placeholder = typeof raw.placeholder === 'string' && raw.placeholder.trim()
        ? raw.placeholder.trim()
        : `{{${def.label}}}`;
      const fallback = raw.fallback !== undefined && raw.fallback !== null ? String(raw.fallback) : (def.fallback || '');
      const seg = {
        id,
        kind: 'dynamic',
        field,
        placeholder,
        fallback,
        required: raw.required === true
      };
      if (raw.sampleOnly === true) seg.sampleOnly = true;
      if (typeof raw.prefix === 'string' && raw.prefix) seg.prefix = raw.prefix;
      if (typeof raw.suffix === 'string' && raw.suffix) seg.suffix = raw.suffix;
      if (typeof raw.label === 'string' && raw.label) seg.label = raw.label;
      out.push(seg);
    }
  }
  return out;
}

const FIXED_PHONE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const FIXED_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const FIXED_ID_RE = /(?<!\d)\d{17}[\dXx](?!\d)/;
const FIXED_SALARY_RE = /(?:(?:期望|目前|当前|现在|税前|税后)?\s*(?:薪资|月薪|年薪|工资|待遇|package)\s*(?:是|为|[:：])?\s*\d|\d{1,3}(?:\.\d+)?\s*[kK千]\s*[-~至到]\s*\d{1,3}(?:\.\d+)?\s*[kK千万])/;
const FIXED_OLD_COMPANY_RE = /(?:(?:之前|以前|此前|原来|过去|曾|曾经)(?:在|做|从事|担任|任职于|就职于)?[^，。；;！!\n]{0,16}(?:公司|科技|集团|有限|企业|工作室|银行|医院))/;

export function validateTemplateStructure(template) {
  const errors = [];
  const tpl = template && typeof template === 'object' ? template : {};
  const segments = Array.isArray(tpl.segments) ? tpl.segments : [];
  if (!segments.length) errors.push({ code: 'INVALID_REQUEST', message: '模板至少需要一个固定段或动态字段' });
  if (segments.length > TEMPLATE_LIMITS.segmentsMax) errors.push({ code: 'INVALID_REQUEST', message: `模板片段过多（最多 ${TEMPLATE_LIMITS.segmentsMax} 段）` });
  let fixedText = '';
  let dynamicCount = 0;
  let totalLen = 0;
  for (const seg of segments) {
    if (!seg || typeof seg !== 'object') { errors.push({ code: 'INVALID_REQUEST', message: '模板片段格式不正确' }); continue; }
    if (seg.kind === 'fixed') {
      if (typeof seg.text !== 'string' || seg.text === '') { errors.push({ code: 'INVALID_REQUEST', message: '固定段内容不能为空' }); continue; }
      fixedText += seg.text;
      totalLen += seg.text.length;
    } else if (seg.kind === 'dynamic') {
      dynamicCount += 1;
      const field = String(seg.field || '');
      if (!field || (!DYNAMIC_FIELDS[field] && !/^custom\./.test(field))) {
        errors.push({ code: 'INVALID_REQUEST', message: `动态字段不合法：${field || '(空)'}` });
      }
      totalLen += String(seg.placeholder || '{{字段}}').length;
    } else {
      errors.push({ code: 'INVALID_REQUEST', message: `未知片段类型：${String(seg.kind)}` });
    }
  }
  if (dynamicCount === 0 && fixedText.trim() === '') errors.push({ code: 'INVALID_REQUEST', message: '模板内容不能为空' });
  if (totalLen > TEMPLATE_LIMITS.templateTextMax) errors.push({ code: 'INVALID_REQUEST', message: `模板过长（最多 ${TEMPLATE_LIMITS.templateTextMax} 字）` });
  if (FIXED_PHONE_RE.test(fixedText) || FIXED_EMAIL_RE.test(fixedText) || FIXED_ID_RE.test(fixedText) || FIXED_SALARY_RE.test(fixedText) || FIXED_OLD_COMPANY_RE.test(fixedText)) {
    errors.push({ code: 'TEMPLATE_SAMPLE_LEAK', message: '固定文案中仍包含示例手机号/邮箱/证件号/薪资/旧公司，请改为动态字段后再保存' });
  }
  return { ok: errors.length === 0, errors, warnings: [] };
}

function stripSegmentForSave(seg) {
  const out = {
    id: seg.id,
    kind: seg.kind
  };
  if (seg.kind === 'fixed') {
    out.text = seg.text;
    return out;
  }
  out.field = seg.field;
  out.placeholder = seg.placeholder || `{{${fieldDef(seg.field).label}}}`;
  out.fallback = typeof seg.fallback === 'string' ? seg.fallback : (fieldDef(seg.field).fallback || '');
  out.required = seg.required === true;
  if (seg.sampleOnly === true) out.sampleOnly = true;
  if (typeof seg.prefix === 'string' && seg.prefix) out.prefix = seg.prefix;
  if (typeof seg.suffix === 'string' && seg.suffix) out.suffix = seg.suffix;
  if (typeof seg.label === 'string' && seg.label) out.label = seg.label;
  return out;
}

export function prepareTemplateForSave(input) {
  const src = input && typeof input === 'object' ? input : {};
  const name = cleanText(src.name, TEMPLATE_LIMITS.nameMax + 20);
  if (!name) return { error: { code: 'INVALID_REQUEST', status: 400, message: '请填写模板名称' } };
  if (name.length > TEMPLATE_LIMITS.nameMax) return { error: { code: 'INVALID_REQUEST', status: 400, message: `模板名称过长（最多 ${TEMPLATE_LIMITS.nameMax} 字）` } };
  let segments = [];
  if (isNonEmpty(src.rawText) || isNonEmpty(src.raw_text)) {
    const parsed = parseGreetingTemplate(isNonEmpty(src.rawText) ? src.rawText : src.raw_text);
    if (parsed.error) return { error: parsed.error };
    segments = normalizeTemplateSegments(parsed.template.segments);
  } else if (Array.isArray(src.segments)) {
    segments = normalizeTemplateSegments(src.segments);
  } else {
    return { error: { code: 'INVALID_REQUEST', status: 400, message: '请提供参考话术（rawText）或模板片段（segments）' } };
  }
  const template = {
    id: typeof src.id === 'string' ? src.id : '',
    name,
    builtin: false,
    isDefault: src.isDefault === true || src.is_default === true,
    version: Number.isFinite(Number(src.version)) && Number(src.version) >= 1 ? Math.floor(Number(src.version)) : 1,
    segments: segments.map(stripSegmentForSave),
    sampleValues: [],
    createdAt: typeof src.createdAt === 'string' && src.createdAt ? src.createdAt : '',
    updatedAt: typeof src.updatedAt === 'string' && src.updatedAt ? src.updatedAt : ''
  };
  const check = validateTemplateStructure(template);
  if (!check.ok) {
    const first = check.errors[0];
    return { error: { code: first.code, status: first.code === 'TEMPLATE_SAMPLE_LEAK' ? 422 : 400, message: first.message } };
  }
  return { template };
}

/* ------------------------------ 识别：parseGreetingTemplate ------------------------------ */
function normalizeRawText(rawText) {
  return String(rawText === null || rawText === undefined ? '' : rawText).replace(/\r\n?/g, '\n').replace(/^\s+|\s+$/g, '');
}

function isKnownPlaceholderLabel(label) {
  const raw = String(label || '').trim();
  if (!raw) return false;
  if (resolveDynamicField(raw)) return true;
  return /^[\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z0-9_ .·-]{0,23}$/.test(raw);
}

const GENERIC_COMPANY_RE = /^(贵公司|贵司|贵单位|你们公司|您公司|公司|我们公司|一家|这个|该|此|这家|那家|对方|招聘方|某)/;
const GENERIC_TITLE_RE = /^(这个|该|此|上述|本|这个岗位|该岗位|此岗位|这个职位|该职位|一|贵公司|贵司|你们公司|公司|的)/;
const NAME_STOP = [
  '应届生', '求职者', '候选人', '产品经理', '产品助理', '产品运营', '运营经理', '新媒体运营', '用户运营',
  '开发', '前端', '后端', '设计师', '一名', '一位', '一个', '这个', '那个', '做', '在', '想', '来', '从',
  '有', '负责', '希望', '对', '贵公司', '贵司', '该岗位', '这个岗位', '此岗位', '这个职位', '您', '你',
  '我们', '公司', '团队', '业务', '行业', '岗位', '职位', '人事', 'HR', 'hr', '老师', '经理'
];

function containsSkillTerm(text) {
  const n = normKey(text);
  for (const term of SKILL_TERMS) {
    if (n.includes(normKey(term))) return true;
  }
  return false;
}

export function parseGreetingTemplate(rawText) {
  const raw = rawText === null || rawText === undefined ? '' : String(rawText);
  if (!raw.trim()) return { error: { code: 'INVALID_REQUEST', status: 400, message: '请提供需要识别的参考话术' } };
  if (raw.length > TEMPLATE_LIMITS.rawTextMax) return { error: { code: 'INVALID_REQUEST', status: 400, message: `参考话术过长（最多 ${TEMPLATE_LIMITS.rawTextMax} 字）` } };
  const normalizedText = normalizeRawText(raw);
  const sampleValues = [];
  const unknownPlaceholders = [];
  const warnings = [];
  let segments = [{ type: 'fixed', text: normalizedText }];

  function pushSample(value) {
    const v = cleanText(value);
    if (!v || v.length < 2) return;
    if (!sampleValues.includes(v)) sampleValues.push(v);
  }

  function applyToFixed(regex, handler) {
    const next = [];
    for (const seg of segments) {
      if (seg.type !== 'fixed') { next.push(seg); continue; }
      const body = seg.text;
      regex.lastIndex = 0;
      let last = 0;
      let m;
      const pieces = [];
      while ((m = regex.exec(body))) {
        if (m[0] === '') { regex.lastIndex += 1; continue; }
        const res = handler(m, body);
        if (!res) continue;
        const start = m.index + (res.startOffset || 0);
        const end = m.index + (res.endOffset !== undefined ? res.endOffset : m[0].length);
        if (start < last) continue;
        if (start > last) pieces.push({ type: 'fixed', text: body.slice(last, start) });
        pieces.push({ type: 'dynamic', seg: res.seg });
        last = end;
      }
      if (!pieces.length) { next.push(seg); continue; }
      if (last < body.length) pieces.push({ type: 'fixed', text: body.slice(last) });
      for (const p of pieces) next.push(p);
    }
    segments = next;
  }

  function groupRange(m, group) {
    const rawGroup = m[group];
    const idxIn = m[0].indexOf(rawGroup);
    const base = idxIn < 0 ? 0 : idxIn;
    const lead = rawGroup.length - rawGroup.replace(/^\s+/, '').length;
    const trimmed = rawGroup.trim();
    return { startOffset: base + lead, endOffset: base + lead + trimmed.length, value: trimmed };
  }

  function makeDynamic(spec) {
    const def = fieldDef(spec.field);
    const seg = {
      kind: 'dynamic',
      field: spec.field,
      placeholder: spec.placeholder || `{{${spec.label || def.label}}}`,
      fallback: spec.fallback !== undefined ? String(spec.fallback) : (def.fallback || ''),
      required: false
    };
    if (spec.sample !== undefined) seg.sample = String(spec.sample);
    if (spec.sampleOnly === true) seg.sampleOnly = true;
    if (spec.prefix) seg.prefix = spec.prefix;
    if (spec.suffix) seg.suffix = spec.suffix;
    if (spec.label) seg.label = spec.label;
    return seg;
  }

  /* 1. 显式占位符 {{...}} ${...} 【...】 [...] {...} */
  function detectExplicit() {
    const patterns = [
      { re: /\{\{\s*([^{}\n]{1,24}?)\s*\}\}/g, bracket: false, strict: false },
      { re: /\$\{\s*([^{}\n]{1,24}?)\s*\}/g, bracket: false, strict: false },
      { re: /【\s*([^【】\n]{1,16}?)\s*】/g, bracket: true, strict: false },
      { re: /\[\s*([^\[\]\n]{1,16}?)\s*\]/g, bracket: true, strict: false },
      { re: /\{\s*([^{}\n]{1,16}?)\s*\}/g, bracket: true, strict: true }
    ];
    for (const p of patterns) {
      applyToFixed(p.re, (m) => {
        const rawLabel = m[1].trim();
        if (!rawLabel) return null;
        if (p.strict && !isKnownPlaceholderLabel(rawLabel)) return null;
        if (p.bracket && !isKnownPlaceholderLabel(rawLabel)) return null;
        let field = resolveDynamicField(rawLabel);
        let label = '';
        if (!field) {
          field = `custom.${rawLabel}`;
          label = rawLabel;
          if (!unknownPlaceholders.includes(rawLabel)) unknownPlaceholders.push(rawLabel);
          warnings.push({ code: 'UNKNOWN_PLACEHOLDER', field, message: `未知占位符「${rawLabel}」已保留为自定义字段，将尝试从自定义信息读取` });
        }
        const def = fieldDef(field);
        const seg = makeDynamic({ field, placeholder: m[0].trim(), label: label || def.label, sampleOnly: false });
        return { seg, startOffset: 0, endOffset: m[0].length };
      });
    }
  }

  /* 2. 联系方式 / 链接 / 薪资 / 推荐人 / 旧公司旧岗位 / 城市意向 / 教育 / 专业 / 技能 */
  function detectInline() {
    // 邮箱（前缀如“我的邮箱是”与尾随标点随动态段一起省略/还原，避免缺失时残留标点）
    applyToFixed(/((?:(?:我的?)?(?:电子邮箱|邮箱|E-?mail|Email)\s*(?:是|为|[:：])?\s*)?)([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})([，。；;！!]?)/g, (m) => {
      const r = groupRange(m, 2);
      if (!r.value) return null;
      const prefix = m[1] || '';
      const suffix = m[3] || '';
      pushSample(r.value);
      return { seg: makeDynamic({ field: 'candidate.email', prefix, suffix, sample: r.value }), startOffset: 0, endOffset: m[0].length };
    });
    // 手机号
    applyToFixed(/(?<!\d)((?:(?:我的?)?(?:联系电话|手机号码|手机号|电话号码|手机|电话|联系方式)\s*(?:是|为|[:：])?\s*)?)((?:\+?86[\s-]?)?1[3-9]\d(?:[\s-]?\d){8})(?!\d)([，。；;！!]?)/g, (m) => {
      const r = groupRange(m, 2);
      if (!r.value) return null;
      const prefix = m[1] || '';
      const suffix = m[3] || '';
      pushSample(r.value);
      return { seg: makeDynamic({ field: 'candidate.phone', prefix, suffix, sample: r.value }), startOffset: 0, endOffset: m[0].length };
    });
    // 微信号（“微信/微信号：”前缀随动态段）
    applyToFixed(/((?:(?:我的?)?(?:微信号|微信|WeChat|wechat|Weixin|weixin|VX|vx|v信)\s*(?:号|ID|id)?\s*(?:是|为|[:：])?\s*))([A-Za-z][A-Za-z0-9_-]{4,24})([，。；;！!]?)/g, (m) => {
      const r = groupRange(m, 2);
      if (!r.value || /^(wechat|weixin|contact|hello|admin|vxid)$/i.test(r.value)) return null;
      const prefix = m[1] || '';
      const suffix = m[3] || '';
      pushSample(r.value);
      return { seg: makeDynamic({ field: 'candidate.wechat', prefix, suffix, sample: r.value }), startOffset: 0, endOffset: m[0].length };
    });
    // URL（整段动态，示例链接不沿用）
    applyToFixed(/((?:https?:\/\/|www\.)[^\s，。；;、）)】\]]+)([，。；;！!]?)/g, (m) => {
      pushSample(m[1]);
      return { seg: makeDynamic({ field: 'custom.链接', label: '链接', sampleOnly: true, suffix: m[2] || '', sample: m[1] }) };
    });
    // 薪资/待遇（整段动态，示例薪资不入库复用）
    applyToFixed(/((?:期望|目前|当前|现在|税前|税后)?\s*(?:薪资|月薪|年薪|工资|待遇|package)\s*(?:是|为|[:：])?\s*[^\s，。；;！!\n]{1,24})([，。；;！!]?)/g, (m) => {
      pushSample(m[1]);
      return { seg: makeDynamic({ field: 'custom.薪资', label: '薪资', sampleOnly: true, suffix: m[2] || '', sample: m[1] }) };
    });
    applyToFixed(/((?<!\d)\d{1,3}(?:\.\d+)?\s*[kK千]\s*[-~至到]\s*\d{1,3}(?:\.\d+)?\s*[kK千万](?:\s*[·*×xX]\s*\d{1,2}\s*薪)?)([，。；;！!]?)/g, (m) => {
      pushSample(m[1]);
      return { seg: makeDynamic({ field: 'custom.薪资', label: '薪资', sampleOnly: true, suffix: m[2] || '', sample: m[1] }) };
    });
    applyToFixed(/((?<!\d)\d{1,3}(?:\.\d+)?\s*元\s*\/\s*月)([，。；;！!]?)/g, (m) => {
      pushSample(m[1]);
      return { seg: makeDynamic({ field: 'custom.薪资', label: '薪资', sampleOnly: true, suffix: m[2] || '', sample: m[1] }) };
    });
    // 推荐人/内推（整段动态，示例推荐人不入库复用；显式 {{内推人}} 才读取 customFields）
    applyToFixed(/((?:也)?(?:感谢|谢谢|多谢)\s*[\u4e00-\u9fa5A-Za-z]{1,2}(?:经理|老师|总监|哥|姐|先生|女士|总|主管|HR)\s*的?(?:推荐|引荐|介绍))([，。；;！!]?)/g, (m) => {
      pushSample(m[1]);
      return { seg: makeDynamic({ field: 'custom.内推人', label: '内推人', sampleOnly: true, suffix: m[2] || '', sample: m[1] }) };
    });
    applyToFixed(/((?:内推人|推荐人|联系人|引荐人)\s*(?:是|为|[:：])?\s*(?:[\u4e00-\u9fa5]{2,4}|[A-Za-z][A-Za-z.'-]{1,20}))([，。；;！!]?)/g, (m) => {
      pushSample(m[1]);
      return { seg: makeDynamic({ field: 'custom.内推人', label: '内推人', sampleOnly: true, suffix: m[2] || '', sample: m[1] }) };
    });
    // 示例旧公司/旧岗位（整段动态，sampleOnly，不入库不复用）
    applyToFixed(/((?:我)?(?:之前|以前|此前|原来|过去|曾|曾经)(?:在|做|从事|担任|任职于|就职于)?[^，。；;！!\n]{2,30})([，。；;！!]?)/g, (m) => {
      const phrase = m[1];
      const isCompany = /(公司|科技|集团|有限|企业|工作室|银行|医院|学校|大学|学院)/.test(phrase);
      const field = isCompany ? 'custom.旧公司' : 'custom.旧岗位';
      pushSample(phrase);
      return { seg: makeDynamic({ field, label: isCompany ? '旧公司' : '旧岗位', sampleOnly: true, suffix: m[2] || '', sample: phrase }) };
    });
    // 城市（整段动态，默认不写）
    const cityAlt = CITIES.slice().sort((a, b) => b.length - a.length).join('|');
    applyToFixed(new RegExp(`((?:(?:目前|现在|现居|现住|坐标|base在?|位于|生活在|居住在)(?:在)?|在)\\s*(?:${cityAlt})(?:市)?)([，。；;！!]?)`, 'g'), (m) => {
      pushSample(m[1]);
      return { seg: makeDynamic({ field: 'candidate.location', suffix: m[2] || '', sample: m[1] }) };
    });
    applyToFixed(new RegExp(`((?:期望工作地点|工作地点|城市|所在地)\\s*(?:是|为|[:：])?\\s*(?:${cityAlt})(?:市)?)([，。；;！!]?)`, 'g'), (m) => {
      pushSample(m[1]);
      return { seg: makeDynamic({ field: 'candidate.location', suffix: m[2] || '', sample: m[1] }) };
    });
    // 求职意向（整段动态，默认不写）
    applyToFixed(/((?:求职意向|期望岗位|期望职位|期望工作地点|意向岗位|意向职位)\s*(?:是|为|[:：])?\s*[^，。；;！!\n]{2,20})([，。；;！!]?)/g, (m) => {
      pushSample(m[1]);
      return { seg: makeDynamic({ field: 'candidate.jobIntent', suffix: m[2] || '', sample: m[1] }) };
    });
    // 目标公司（“看到/得知 X 正在招聘”）
    applyToFixed(/(?:看到|得知|了解到|关注到|发现|听说)\s*([^，。！!？?；;\n]{2,24}?)(?:正在|在|也|目前)?(?:招聘|招人|诚聘|招聘着)/g, (m) => {
      const r = groupRange(m, 1);
      if (!r.value || GENERIC_COMPANY_RE.test(r.value)) return null;
      pushSample(r.value);
      return { seg: makeDynamic({ field: 'job.company', sample: r.value }), startOffset: r.startOffset, endOffset: r.endOffset };
    });
    applyToFixed(/(?:公司名称?|企业名称?)\s*[:：]\s*([^\s，。；;\n]{2,24})/g, (m) => {
      const r = groupRange(m, 1);
      if (!r.value) return null;
      pushSample(r.value);
      return { seg: makeDynamic({ field: 'job.company', sample: r.value }), startOffset: r.startOffset, endOffset: r.endOffset };
    });
    // 目标岗位
    applyToFixed(/(?:招聘|诚聘|应聘|申请|投递|想找|希望担任|求职意向(?:是|为)?|面试)\s*(?:的)?\s*([A-Za-z0-9\u4e00-\u9fa5+#/·. ]{2,24}?)(?=\s*(?:岗位|职位|一职|工作|，|。|！|!|？|\?|；|;|\n|$))/g, (m) => {
      const r = groupRange(m, 1);
      const title = r.value.replace(/^的/, '');
      if (!title || title.length < 2 || GENERIC_TITLE_RE.test(title)) return null;
      if (/(公司|贵司|贵公司|招聘|岗位|职位)$/.test(title)) return null;
      pushSample(title);
      return { seg: makeDynamic({ field: 'job.title', sample: title }), startOffset: r.startOffset, endOffset: r.startOffset + title.length };
    });
    // 姓名（“我是/我叫/姓名：X”）
    applyToFixed(/(?:我是|我叫|本人是|本人叫|姓名\s*[:：]\s*)([\u4e00-\u9fa5]{2,4}|[A-Za-z][A-Za-z.'-]{1,20}(?:\s[A-Za-z.'-]{1,20})?)/g, (m, body) => {
      const r = groupRange(m, 1);
      const name = r.value;
      if (!name || NAME_STOP.includes(name)) return null;
      if (/^(一名|一位|一个|这个|那个|做|在|想|来|从|有|对|贵|该|此|负责|希望|应届|求职|候选)/.test(name)) return null;
      if (/[人的们等]$/.test(name)) return null;
      const after = body.slice(m.index + m[0].length, m.index + m[0].length + 2);
      if (/^(大学|学院|公司|专业|团队|岗位|职位|部门|项目|产品|运营|经理|老师|先生|女士|哥|姐|总|的)/.test(after)) return null;
      pushSample(name);
      return { seg: makeDynamic({ field: 'candidate.name', sample: name }), startOffset: r.startOffset, endOffset: r.endOffset };
    });
    // 教育经历（整段动态，保留“我毕业于/毕业于”前缀与尾随标点；无来源时整段省略）
    applyToFixed(/((?:我)?(?:毕业于|就读于|毕业自)\s*)([\u4e00-\u9fa5A-Za-z]{2,20}?(?:大学|学院|学校|分校))([，。；;！!]?)/g, (m) => {
      const r = groupRange(m, 2);
      if (!r.value) return null;
      const prefix = m[1] || '';
      const suffix = m[3] || '';
      pushSample(r.value);
      return { seg: makeDynamic({ field: 'candidate.school', prefix, suffix, sample: r.value }), startOffset: 0, endOffset: m[0].length };
    });
    // 专业（整段动态，保留“专业是/专业为/专业：”前缀）
    applyToFixed(/((?:专业(?:是|为|[:：])?)\s*)([\u4e00-\u9fa5A-Za-z]{2,16})([，。；;！!]?)/g, (m) => {
      const r = groupRange(m, 2);
      if (!r.value || /^(技能|能力|背景|课程|知识|方向|要求)/.test(r.value)) return null;
      const prefix = m[1] || '';
      const suffix = m[3] || '';
      pushSample(r.value);
      return { seg: makeDynamic({ field: 'candidate.major', prefix, suffix, sample: r.value }), startOffset: 0, endOffset: m[0].length };
    });
    // 技能短语（整段动态，保留“熟悉/掌握/精通/擅长/具备/拥有”前缀）
    applyToFixed(/((?:熟悉|掌握|精通|擅长|具备|拥有)\s*)([^，。；;！!\n]{2,40})([，。；;！!]?)/g, (m) => {
      const r = groupRange(m, 2);
      if (!r.value || !containsSkillTerm(r.value)) return null;
      const prefix = m[1] || '';
      const suffix = m[3] || '';
      pushSample(r.value);
      return { seg: makeDynamic({ field: 'candidate.skills', prefix, suffix, sample: r.value }), startOffset: 0, endOffset: m[0].length };
    });
  }

  detectExplicit();
  detectInline();

  // 合并相邻固定段、生成 id 与模板
  const merged = [];
  for (const seg of segments) {
    if (seg.type === 'fixed') {
      if (!seg.text) continue;
      if (merged.length && merged[merged.length - 1].type === 'fixed') merged[merged.length - 1].text += seg.text;
      else merged.push({ type: 'fixed', text: seg.text });
    } else {
      merged.push(seg);
    }
  }
  let seq = 0;
  const templateSegments = [];
  const fieldsUsed = [];
  for (const seg of merged) {
    seq += 1;
    if (seg.type === 'fixed') {
      templateSegments.push({ id: `seg_${seq}`, kind: 'fixed', text: seg.text });
    } else {
      const s = { id: `seg_${seq}`, ...seg.seg };
      templateSegments.push(s);
      if (!fieldsUsed.includes(s.field)) fieldsUsed.push(s.field);
    }
  }
  const template = { segments: templateSegments, sampleValues: sampleValues.slice() };
  return {
    template,
    fieldsUsed,
    unknownPlaceholders,
    warnings,
    normalizedText,
    sampleValues: sampleValues.slice()
  };
}

/* ------------------------------ 上下文合并 ------------------------------ */
function normalizeBasic(source) {
  const src = source && typeof source === 'object' ? source : {};
  const basicRaw = src.basic && typeof src.basic === 'object' ? src.basic : {};
  const basic = {
    name: typeof basicRaw.name === 'string' ? basicRaw.name : '',
    title: typeof basicRaw.title === 'string' ? basicRaw.title : '',
    email: typeof basicRaw.email === 'string' ? basicRaw.email : '',
    phone: typeof basicRaw.phone === 'string' ? basicRaw.phone : '',
    location: typeof basicRaw.location === 'string' ? basicRaw.location : '',
    summary: typeof basicRaw.summary === 'string' ? basicRaw.summary : ''
  };
  return {
    basic,
    customFields: Array.isArray(src.customFields) ? src.customFields.filter((x) => x && typeof x === 'object') : [],
    items: Array.isArray(src.items) ? src.items.filter((x) => x && typeof x === 'object') : [],
    skills: Array.isArray(src.skills) ? src.skills.filter((x) => typeof x === 'string') : [],
    skillLines: Array.isArray(src.skillLines) ? src.skillLines.filter((x) => x !== null && x !== undefined) : []
  };
}

export function mergeCustomFields(profile, source) {
  const p = Array.isArray(profile && profile.customFields) ? profile.customFields : [];
  const s = Array.isArray(source && source.customFields) ? source.customFields : [];
  const out = [];
  const seen = new Set();
  for (const f of [...p, ...s]) {
    if (!f || typeof f !== 'object') continue;
    const label = cleanText(f.label ?? f.name ?? f.key ?? '', 60);
    const value = cleanText(f.value ?? f.content ?? f.text ?? '', 300);
    if (!label && !value) continue;
    const k = normKey(label);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ label, value });
  }
  return out;
}

// 与 mergeGreetingProfile 同语义：身份取经历库（profile）非空覆盖；经历字段来源（简历）非空优先、空则回退经历库
export function mergeTemplateContext(profile, sourceProfile) {
  const p = normalizeBasic(profile);
  const s = normalizeBasic(sourceProfile);
  const basic = { ...s.basic };
  for (const field of ['name', 'phone', 'email', 'location', 'title']) {
    if (isNonEmpty(p.basic[field])) basic[field] = p.basic[field];
  }
  if (!isNonEmpty(s.basic.summary) && isNonEmpty(p.basic.summary)) basic.summary = p.basic.summary;
  return {
    basic,
    customFields: mergeCustomFields(p, s),
    items: s.items.length ? s.items : p.items,
    skills: s.skills.length ? s.skills : p.skills,
    skillLines: s.skillLines.length ? s.skillLines : p.skillLines
  };
}

/* ------------------------------ 填充 ------------------------------ */
function jobTermsOf(job) {
  const terms = [];
  const parsed = job && job.parsed && typeof job.parsed === 'object' ? job.parsed : {};
  for (const key of ['skills', 'keywords']) {
    const list = Array.isArray(parsed[key]) ? parsed[key] : [];
    for (const item of list) {
      const t = cleanText(item, 60);
      if (t && !terms.includes(t)) terms.push(t);
    }
  }
  if (!terms.length && job && typeof job.jdText === 'string') {
    for (const term of SKILL_TERMS) {
      if (normKey(job.jdText).includes(normKey(term))) terms.push(term);
    }
  }
  return terms;
}

function countTermHits(text, terms) {
  const n = normKey(text);
  let hits = 0;
  for (const term of terms) {
    const t = normKey(term);
    if (t.length >= 2 && n.includes(t)) hits += 1;
  }
  return hits;
}

function findCustomField(customFields, labels) {
  const wanted = (Array.isArray(labels) ? labels : [labels]).map(normKey).filter(Boolean);
  if (!wanted.length) return '';
  for (const f of customFields || []) {
    if (!f || typeof f !== 'object') continue;
    const k = normKey(f.label ?? f.name ?? f.key ?? '');
    if (wanted.includes(k) && isNonEmpty(String(f.value ?? f.content ?? f.text ?? ''))) {
      return cleanText(f.value ?? f.content ?? f.text ?? '', 300);
    }
  }
  return '';
}

function buildHighlights(merged, jobTerms) {
  const candidates = [];
  const seen = new Set();
  const items = Array.isArray(merged.items) ? merged.items : [];
  const order = { experience: 0, project: 1, education: 2 };
  const sorted = items.map((it, idx) => ({ it, idx })).sort((a, b) => {
    const oa = order[a.it.type] !== undefined ? order[a.it.type] : 9;
    const ob = order[b.it.type] !== undefined ? order[b.it.type] : 9;
    return oa - ob || a.idx - b.idx;
  });
  for (const { it } of sorted) {
    for (const b of Array.isArray(it.bullets) ? it.bullets : []) {
      const text = stripBullet(b);
      if (text.length >= 4 && !seen.has(text)) { seen.add(text); candidates.push({ text, order: candidates.length }); }
    }
  }
  for (const line of String(merged.basic.summary || '').split('\n')) {
    const text = stripBullet(line);
    if (text.length >= 4 && !seen.has(text)) { seen.add(text); candidates.push({ text, order: candidates.length }); }
  }
  for (const c of candidates) c.score = countTermHits(c.text, jobTerms);
  candidates.sort((a, b) => b.score - a.score || a.order - b.order);
  return candidates.map((c) => c.text);
}

function buildSkills(merged, jobTerms) {
  const tokens = [];
  const seen = new Set();
  const push = (raw) => {
    let t = cleanText(raw, 60);
    if (!t) return;
    t = stripFormatting(t);
    const k = normKey(t);
    if (!k || seen.has(k)) return;
    seen.add(k);
    tokens.push(t);
  };
  for (const s of merged.skills || []) push(s);
  for (const line of merged.skillLines || []) {
    if (line && typeof line === 'object') {
      for (const part of String(line.content || '').split(/[、,，;；/|]/)) push(part);
      if (line.label && String(line.label).length <= 12) push(line.label);
    } else if (typeof line === 'string') {
      for (const part of line.split(/[、,，;；/|]/)) push(part);
    }
  }
  const matched = tokens.filter((s) => {
    const ns = normKey(s);
    return jobTerms.some((t) => {
      const nt = normKey(t);
      return nt.length >= 2 && (nt.includes(ns) || ns.includes(nt));
    });
  });
  return (matched.length ? matched : tokens).slice(0, 3);
}

function pickEducationItem(items) {
  for (const it of items || []) {
    if (it && it.type === 'education' && (isNonEmpty(it.org) || isNonEmpty(it.title) || isNonEmpty(it.role))) return it;
  }
  for (const it of items || []) {
    if (it && isNonEmpty(it.org) && /(大学|学院|学校)/.test(String(it.org))) return it;
  }
  return null;
}

function pickExperienceItem(items, jobTerms) {
  const list = (items || []).filter((it) => it && it.type !== 'education' && (isNonEmpty(it.org) || isNonEmpty(it.title) || isNonEmpty(it.role) || (Array.isArray(it.bullets) && it.bullets.length)));
  if (!list.length) return null;
  let best = list[0];
  let bestScore = -1;
  for (const it of list) {
    const blob = [it.org, it.title, it.role, ...(Array.isArray(it.bullets) ? it.bullets : [])].join(' ');
    const score = countTermHits(blob, jobTerms) + (it.type === 'experience' ? 0.5 : 0);
    if (score > bestScore) { best = it; bestScore = score; }
  }
  return best;
}

function formatExperience(item) {
  if (!item) return '';
  const org = cleanText(item.org || item.title || '', 120);
  const role = cleanText(item.role || '', 120);
  const bullets = Array.isArray(item.bullets) ? item.bullets : [];
  const firstBullet = bullets.length ? stripBullet(bullets[0]).slice(0, 60) : '';
  let head = '';
  if (EN_DEMO_TEMPLATE) {
    if (org && role) head = `worked at ${org} as ${role}`;
    else if (org) head = `worked at ${org}`;
    else if (role) head = `served as ${role}`;
    if (head && firstBullet) return `${head} (${firstBullet})`;
    return head || firstBullet;
  }
  if (org && role) head = `曾在${org}担任${role}`;
  else if (org) head = `曾在${org}工作`;
  else if (role) head = `担任${role}`;
  if (head && firstBullet) return `${head}（${firstBullet}）`;
  return head || firstBullet;
}

function formatEducation(item) {
  if (!item) return '';
  const org = cleanText(item.org || item.title || '', 120);
  const role = cleanText(item.role || '', 120);
  if (org && role) return `${org} ${role}`;
  return org || role;
}

function buildResolvedContext(ctx) {
  const profile = ctx && ctx.profile && typeof ctx.profile === 'object' ? ctx.profile : {};
  const resume = ctx && ctx.resume && typeof ctx.resume === 'object' ? ctx.resume : null;
  const job = ctx && ctx.job && typeof ctx.job === 'object' ? ctx.job : {};
  const merged = mergeTemplateContext(profile, resume && resume.content ? resume.content : null);
  const terms = jobTermsOf(job);
  const highlights = buildHighlights(merged, terms);
  const skills = buildSkills(merged, terms);
  const educationItem = pickEducationItem(merged.items);
  const experienceItem = pickExperienceItem(merged.items, terms);
  return { profile, resume, job, merged, terms, highlights, skills, educationItem, experienceItem };
}

function collectContextValuesFromPrepared(prep) {
  const vals = [];
  const add = (v) => { if (typeof v === 'string' && v.trim()) vals.push(v.trim()); };
  const b = prep.merged.basic;
  add(b.name); add(b.phone); add(b.email); add(b.location); add(b.title); add(b.summary);
  for (const f of prep.merged.customFields) add(f.value);
  for (const s of prep.merged.skills) add(s);
  for (const line of prep.merged.skillLines) {
    if (line && typeof line === 'object') { add(line.label); add(line.content); } else add(line);
  }
  for (const it of prep.merged.items) {
    add(it.title); add(it.org); add(it.role); add(it.start); add(it.end);
    for (const bl of Array.isArray(it.bullets) ? it.bullets : []) add(stripFormatting(bl));
    for (const tag of Array.isArray(it.tags) ? it.tags : []) add(tag);
  }
  for (const h of prep.highlights) add(h);
  for (const s of prep.skills) add(s);
  add(prep.job.title); add(prep.job.company); add(prep.job.location); add(prep.job.salary); add(prep.job.url);
  if (prep.resume) { add(prep.resume.name); add(prep.resume.id); }
  return vals;
}

export function collectContextValues(ctx) {
  return collectContextValuesFromPrepared(buildResolvedContext(ctx));
}

function resolveBuiltInField(field, prep, segment) {
  const { merged, job, educationItem, experienceItem, highlights, skills } = prep;
  const b = merged.basic;
  const def = fieldDef(field);
  const customFallback = () => findCustomField(merged.customFields, [...(def.customLabels || []), ...(def.aliases || []), def.label]);
  switch (field) {
    case 'candidate.name': return cleanText(b.name, 120);
    case 'candidate.phone': return cleanText(b.phone, 60);
    case 'candidate.email': return cleanText(b.email, 160);
    case 'candidate.wechat': return findCustomField(merged.customFields, ['微信', '微信号', 'wechat', 'WeChat', 'weixin']) || '';
    case 'job.title': return cleanText(job.title, 120);
    case 'job.company': return cleanText(job.company, 120);
    case 'candidate.skills': return skills.length ? skills.join(EN_DEMO_TEMPLATE ? ', ' : '、') : customFallback();
    case 'candidate.experience': return formatExperience(experienceItem) || customFallback();
    case 'candidate.highlight.1': return highlights[0] || customFallback();
    case 'candidate.highlight.2': return highlights[1] || customFallback();
    case 'candidate.highlight.3': return highlights[2] || customFallback();
    case 'candidate.education': return formatEducation(educationItem) || customFallback();
    case 'candidate.school': return cleanText((educationItem && (educationItem.org || educationItem.title)) || '', 120) || findCustomField(merged.customFields, ['学校', '毕业院校']) || '';
    case 'candidate.major': return cleanText((educationItem && educationItem.role) || '', 120) || findCustomField(merged.customFields, ['专业']) || '';
    case 'candidate.referrer': return findCustomField(merged.customFields, ['内推人', '推荐人', '联系人']) || '';
    case 'candidate.location':
    case 'candidate.jobIntent':
      return '';
    default:
      break;
  }
  if (/^custom\./.test(field)) {
    const label = field.slice(7);
    if (segment && segment.sampleOnly === true) return '';
    return findCustomField(merged.customFields, [label]);
  }
  return '';
}

function normalizeOverrides(overrides) {
  const out = {};
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return out;
  const keys = Object.keys(overrides).sort();
  for (const rawKey of keys) {
    const val = overrides[rawKey];
    if (val === null || val === undefined) continue;
    if (typeof val !== 'string' && typeof val !== 'number') continue;
    const field = resolveDynamicField(rawKey) || (/^custom\./.test(rawKey) ? rawKey : `custom.${rawKey}`);
    const text = cleanText(String(val), TEMPLATE_LIMITS.overrideMax);
    if (text) out[field] = text;
  }
  return out;
}

export function fillGreetingTemplate(template, context, options = {}) {
  const tpl = template && typeof template === 'object' ? template : defaultGreetingTemplate();
  const segments = normalizeTemplateSegments(tpl.segments);
  const prep = buildResolvedContext(context || {});
  const overrides = normalizeOverrides(options.overrides);
  const omitLocationTitle = options.omitLocationTitle !== false;
  const manualRaw = typeof options.manualText === 'string' && options.manualText.trim()
    ? options.manualText
    : (typeof options.temporaryText === 'string' && options.temporaryText.trim() ? options.temporaryText : '');

  const warnings = [];
  const warnCodes = new Set();
  const warn = (code, field, message) => {
    const key = `${code}|${field || ''}`;
    if (warnCodes.has(key)) return;
    warnCodes.add(key);
    warnings.push(field ? { code, field, message } : { code, message });
  };
  const resolvedFields = {};
  const missingFields = [];
  const missingSet = new Set();
  const outSegments = [];
  let text = '';

  for (const seg of segments) {
    if (seg.kind === 'fixed') {
      outSegments.push({ id: seg.id, kind: 'fixed', text: seg.text });
      text += seg.text;
      continue;
    }
    const field = seg.field;
    const def = fieldDef(field);
    let value = '';
    let missing = false;
    let omittedByPolicy = false;
    const sampleOnly = seg.sampleOnly === true;
    const overrideVal = Object.prototype.hasOwnProperty.call(overrides, field) ? overrides[field] : '';

    if ((field === 'candidate.location' || field === 'candidate.jobIntent') && omitLocationTitle) {
      value = '';
      omittedByPolicy = true;
      warn('LOCATION_TITLE_OMITTED', field, '城市与求职意向默认不写入话术；如需提及请手动编辑确认文本');
    } else if (overrideVal) {
      value = overrideVal;
    } else {
      const built = resolveBuiltInField(field, prep, seg);
      if (built) {
        value = built;
      } else if (sampleOnly) {
        value = '';
        warn('SAMPLE_FIELD_OMITTED', field, `参考话术中的示例「${def.label}」不会复用，已省略`);
      } else {
        missing = true;
        const fallback = seg.fallback !== undefined && seg.fallback !== null ? String(seg.fallback) : (def.fallback || '');
        if (fallback) {
          value = fallback;
          warn('FALLBACK_USED', field, `${def.label}未填写，已使用通用称呼「${fallback}」`);
        } else {
          value = '';
          warn('FIELD_MISSING', field, `${def.label}未填写，请核对或补充`);
        }
      }
    }
    if (!missing && !omittedByPolicy && !sampleOnly && !value && !overrideVal) {
      // 来源为空且未命中 sampleOnly/策略：记录缺失提示
      if (!(field === 'candidate.location' || field === 'candidate.jobIntent')) {
        missing = true;
        if (!missingSet.has(field)) { missingSet.add(field); missingFields.push(field); }
        warn('FIELD_MISSING', field, `${def.label}未填写，请核对或补充`);
      }
    } else if (missing && !missingSet.has(field)) {
      missingSet.add(field);
      missingFields.push(field);
    }
    const emitted = (seg.prefix || seg.suffix) ? (value ? `${seg.prefix || ''}${value}${seg.suffix || ''}` : '') : value;
    resolvedFields[field] = value;
    outSegments.push({
      id: seg.id,
      kind: 'dynamic',
      field,
      value: emitted,
      missing: missing && !sampleOnly && !omittedByPolicy,
      ...(omittedByPolicy ? { omitted: true } : {}),
      ...(sampleOnly ? { sampleOnly: true } : {})
    });
    text += emitted;
  }

  let manualUsed = false;
  if (manualRaw) {
    if (manualRaw.length > TEMPLATE_LIMITS.manualTextMax) {
      return { error: { code: 'INVALID_REQUEST', status: 400, message: `确认文本过长（最多 ${TEMPLATE_LIMITS.manualTextMax} 字）` } };
    }
    if (/\{\{\s*[A-Za-z\u4e00-\u9fa5][^{}]{0,23}\s*\}\}/.test(manualRaw)) {
      return { error: { code: 'INVALID_REQUEST', status: 400, message: '确认文本仍包含未填写的占位符' } };
    }
    if (!manualRaw.trim()) {
      return { error: { code: 'INVALID_REQUEST', status: 400, message: '确认文本不能为空' } };
    }
    text = manualRaw;
    manualUsed = true;
    warn('MANUAL_TEXT_USED', '', '已使用临时确认全文，请核对发送前内容');
  }

  if (options.useAI === true) {
    warn('AI_POLISH_SKIPPED', '', '话术模板按本地确定性填充（未调用模型）；如需改写请使用既有 AI 改写入口');
  }

  if (text.length > TEMPLATE_LIMITS.textMax) {
    return { error: { code: 'INVALID_REQUEST', status: 400, message: `生成话术过长（最多 ${TEMPLATE_LIMITS.textMax} 字）` } };
  }
  if (!text.trim()) {
    return { error: { code: 'INVALID_REQUEST', status: 400, message: '生成话术为空，请检查模板或补充信息' } };
  }

  const tips = [];
  if (manualUsed) tips.push('已使用你的临时确认全文，发送前请核对内容');
  if (missingFields.length) {
    const labels = missingFields.map((f) => fieldDef(f).label);
    tips.push(`请核对或补充：${labels.join('、')}`);
  } else {
    tips.push('发送前核对岗位名称、公司名称与个人信息');
  }
  if (warnCodes.has('LOCATION_TITLE_OMITTED|candidate.location') || warnCodes.has('LOCATION_TITLE_OMITTED|candidate.jobIntent')) {
    tips.push('城市与求职意向默认不写入话术，如需提及请手动编辑确认文本');
  }

  return {
    text,
    segments: outSegments,
    resolvedFields,
    missingFields,
    warnings,
    tips: tips.slice(0, 4),
    manualUsed,
    templateId: tpl.id || null,
    templateName: tpl.name || '临时模板',
    templateVersion: tpl.version || 1
  };
}

/* ------------------------------ 防泄漏与校验 ------------------------------ */
export function detectSampleLeak(text, sampleValues, contextValues) {
  const content = String(text === null || text === undefined ? '' : text);
  const ctxList = Array.isArray(contextValues) ? contextValues : (contextValues && typeof contextValues === 'object' ? Object.values(contextValues).flat().filter((x) => typeof x === 'string') : []);
  const ctxBlob = ctxList.join('\u0000');
  const leaked = [];
  const list = Array.isArray(sampleValues) ? sampleValues : [];
  for (const raw of list) {
    const v = cleanText(raw);
    if (v.length < 2) continue;
    if (!content.includes(v)) continue;
    if (ctxBlob.includes(v)) continue; // 与当前上下文相同的值不算泄漏
    if (!leaked.includes(v)) leaked.push(v);
  }
  return leaked;
}

export function validateFilledGreeting(text, options = {}) {
  const errors = [];
  const warnings = [];
  const content = typeof text === 'string' ? text : '';
  if (!content.trim()) errors.push({ code: 'INVALID_REQUEST', message: '话术内容不能为空' });
  if (content.length > TEMPLATE_LIMITS.textMax) errors.push({ code: 'INVALID_REQUEST', message: `话术过长（最多 ${TEMPLATE_LIMITS.textMax} 字）` });
  if (/\{\{\s*[A-Za-z\u4e00-\u9fa5][^{}]{0,23}\s*\}\}/.test(content)) errors.push({ code: 'INVALID_REQUEST', message: '话术仍包含未填写的占位符' });
  const template = options.template && typeof options.template === 'object' ? options.template : null;
  if (template) {
    const fixed = (Array.isArray(template.segments) ? template.segments : []).filter((s) => s && s.kind === 'fixed').map((s) => s.text || '').join('');
    if (FIXED_PHONE_RE.test(fixed) || FIXED_EMAIL_RE.test(fixed) || FIXED_ID_RE.test(fixed) || FIXED_SALARY_RE.test(fixed) || FIXED_OLD_COMPANY_RE.test(fixed)) {
      errors.push({ code: 'TEMPLATE_SAMPLE_LEAK', message: '模板固定文案包含示例手机号/邮箱/证件号/薪资/旧公司，请改为动态字段' });
    }
  }
  const sampleValues = Array.isArray(options.sampleValues) ? options.sampleValues : [];
  let leaked = [];
  if (sampleValues.length) {
    const ctxValues = options.contextValues || (options.context ? collectContextValues(options.context) : []);
    leaked = detectSampleLeak(content, sampleValues, ctxValues);
    if (leaked.length) {
      errors.push({ code: 'TEMPLATE_SAMPLE_LEAK', message: `话术包含参考话术中的示例信息：${leaked.join('、')}，已拒绝写入` });
    }
  }
  return { ok: errors.length === 0, errors, warnings, leaked };
}

/* ------------------------------ 预览指纹（稳定输入指纹） ------------------------------ */
function normalizeHashOverrides(overrides) {
  const out = {};
  const src = overrides && typeof overrides === 'object' && !Array.isArray(overrides) ? overrides : {};
  for (const key of Object.keys(src).sort()) {
    const val = src[key];
    if (val === null || val === undefined) continue;
    if (typeof val !== 'string' && typeof val !== 'number') continue;
    const field = resolveDynamicField(key) || (/^custom\./.test(key) ? key : `custom.${key}`);
    const text = cleanText(String(val), TEMPLATE_LIMITS.overrideMax);
    if (text) out[field] = text;
  }
  return out;
}

// 稳定输入指纹：只覆盖原岗位/简历/身份/模板/overrides 等输入；不包含输出文本与 manualText/temporaryText
export function computePreviewHash(input) {
  const src = input && typeof input === 'object' ? input : {};
  const job = src.job && typeof src.job === 'object' ? src.job : {};
  const profile = src.profile && typeof src.profile === 'object' ? src.profile : {};
  const resume = src.resume && typeof src.resume === 'object' ? src.resume : null;
  const template = src.template && typeof src.template === 'object' ? src.template : defaultGreetingTemplate();
  const merged = mergeTemplateContext(profile, resume && resume.content ? resume.content : null);
  const segments = normalizeTemplateSegments(template.segments);
  const payload = {
    version: 1,
    job: {
      id: cleanText(job.id, 120),
      title: cleanText(job.title, 200),
      company: cleanText(job.company, 200),
      location: cleanText(job.location, 120),
      salary: cleanText(job.salary, 120),
      url: cleanText(job.url, 1000),
      source: cleanText(job.source, 40),
      priority: cleanText(job.priority, 40),
      parsed: job.parsed && typeof job.parsed === 'object' ? job.parsed : {},
      updatedAt: cleanText(job.updatedAt, 60)
    },
    resume: resume ? {
      id: cleanText(resume.id, 120),
      name: cleanText(resume.name, 200),
      updatedAt: cleanText(resume.updatedAt, 60),
      content: {
        basic: merged.basic,
        customFields: merged.customFields,
        items: merged.items,
        skills: merged.skills,
        skillLines: merged.skillLines
      }
    } : null,
    identity: {
      source: cleanText(src.identitySource, 40),
      profileBasic: normalizeBasic(profile).basic,
      customFields: normalizeBasic(profile).customFields
    },
    selection: {
      resumeId: cleanText(src.resumeId, 120),
      useProfile: src.useProfile === true,
      identitySource: cleanText(src.identitySource, 40)
    },
    template: {
      id: cleanText(template.id || src.templateId || '', 120),
      name: cleanText(template.name, 200),
      version: template.version || 1,
      updatedAt: cleanText(template.updatedAt, 60),
      segments: segments.map((s) => (s.kind === 'fixed'
        ? { k: 'f', t: s.text }
        : { k: 'd', f: s.field, p: s.placeholder || '', fb: s.fallback || '', so: s.sampleOnly === true, px: s.prefix || '', sx: s.suffix || '' }))
    },
    overrides: normalizeHashOverrides(src.overrides),
    omitLocationTitle: src.omitLocationTitle !== false,
    useAI: src.useAI === true
  };
  return sha256Hex(stableStringify(payload));
}

/* ------------------------------ 手改另存：已知值反向识别 ------------------------------ */
export function extractKnownValues(context) {
  const prep = buildResolvedContext(context || {});
  const list = [];
  const seen = new Set();
  const add = (value, field, placeholder, opts = {}) => {
    const v = cleanText(value);
    if (!v || v.length < 2) return;
    const key = `${field}|${v}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ value: v, field, placeholder: placeholder || `{{${fieldDef(field).label}}}`, phrase: opts.phrase === true });
  };
  const b = prep.merged.basic;
  add(b.name, 'candidate.name', '{{姓名}}');
  add(b.phone, 'candidate.phone', '{{手机}}');
  add(b.email, 'candidate.email', '{{邮箱}}');
  add(findCustomField(prep.merged.customFields, ['微信', '微信号', 'wechat', 'WeChat', 'weixin']), 'candidate.wechat', '{{微信}}');
  add(prep.job.company, 'job.company', '{{公司}}');
  add(prep.job.title, 'job.title', '{{岗位}}');
  const edu = prep.educationItem;
  if (edu) {
    const org = cleanText(edu.org || edu.title || '', 120);
    const role = cleanText(edu.role || '', 120);
    if (org && role) add(`${org} ${role}`, 'candidate.education', '{{教育经历}}', { phrase: true });
    add(org, 'candidate.school', '{{学校}}');
    add(role, 'candidate.major', '{{专业}}');
  }
  add(findCustomField(prep.merged.customFields, ['学校', '毕业院校']), 'candidate.school', '{{学校}}');
  add(findCustomField(prep.merged.customFields, ['专业']), 'candidate.major', '{{专业}}');
  add(findCustomField(prep.merged.customFields, ['内推人', '推荐人', '联系人']), 'candidate.referrer', '{{内推人}}');
  if (prep.skills.length) {
    add(prep.skills.join('、'), 'candidate.skills', '{{技能}}', { phrase: true });
    if (prep.skills.length >= 2) add(prep.skills.slice(0, 2).join('、'), 'candidate.skills', '{{技能}}', { phrase: true });
  }
  const exp = prep.experienceItem;
  if (exp) {
    const org = cleanText(exp.org || exp.title || '', 120);
    const role = cleanText(exp.role || '', 120);
    if (org && role) {
      for (const verb of ['担任', '负责', '任', '做']) add(`曾在${org}${verb}${role}`, 'candidate.experience', '{{经历}}', { phrase: true });
      add(`${org} ${role}`, 'candidate.experience', '{{经历}}', { phrase: true });
      add(`${org}·${role}`, 'candidate.experience', '{{经历}}', { phrase: true });
    }
    const formatted = formatExperience(exp);
    if (formatted) add(formatted, 'candidate.experience', '{{经历}}', { phrase: true });
  }
  prep.highlights.slice(0, 3).forEach((h, i) => {
    add(h, `candidate.highlight.${i + 1}`, `{{亮点${i + 1}}}`, { phrase: true });
  });
  list.sort((a, b2) => b2.value.length - a.value.length);
  return list;
}

function replaceKnownValue(text, item) {
  const { value, field, placeholder, phrase } = item;
  let out = '';
  let cursor = 0;
  while (cursor <= text.length) {
    const idx = text.indexOf(value, cursor);
    if (idx < 0) { out += text.slice(cursor); break; }
    const before = idx > 0 ? text.charAt(idx - 1) : '';
    const after = idx + value.length < text.length ? text.charAt(idx + value.length) : '';
    let okBefore = !/[A-Za-z0-9\u4e00-\u9fa5]/.test(before);
    let okAfter;
    if (phrase) okAfter = true;
    else if (field === 'candidate.name') okAfter = after === '' || /[您你，。！!：:、\s（(]/.test(after);
    else okAfter = !/[A-Za-z0-9\u4e00-\u9fa5]/.test(after);
    if (okBefore && okAfter) {
      out += text.slice(cursor, idx) + placeholder;
      cursor = idx + value.length;
    } else {
      out += text.slice(cursor, idx + 1);
      cursor = idx + 1;
    }
  }
  return out;
}

export function fromTextToTemplate(text, options = {}) {
  const raw = text === null || text === undefined ? '' : String(text);
  if (!raw.trim()) return { error: { code: 'INVALID_REQUEST', status: 400, message: '请提供需要另存的话术文本' } };
  if (raw.length > TEMPLATE_LIMITS.rawTextMax) return { error: { code: 'INVALID_REQUEST', status: 400, message: `话术文本过长（最多 ${TEMPLATE_LIMITS.rawTextMax} 字）` } };
  let replaced = normalizeRawText(raw);
  const known = Array.isArray(options.knownValues) ? options.knownValues.slice() : extractKnownValues(options.context || {});
  known.sort((a, b) => String(b.value || '').length - String(a.value || '').length);
  const replacedSamples = [];
  for (const item of known) {
    if (!item || typeof item.value !== 'string' || item.value.length < 2) continue;
    const beforeReplace = replaced;
    replaced = replaceKnownValue(replaced, {
      value: item.value,
      field: item.field,
      placeholder: item.placeholder || `{{${fieldDef(item.field).label}}}`,
      phrase: item.phrase === true
    });
    if (replaced !== beforeReplace && !replacedSamples.includes(item.value)) {
      replacedSamples.push(item.value);
    }
  }
  const parsed = parseGreetingTemplate(replaced);
  if (parsed.error) return parsed;
  const memSamples = [...replacedSamples];
  for (const s of parsed.sampleValues || []) {
    if (s && !memSamples.includes(s)) memSamples.push(s);
  }
  const segments = normalizeTemplateSegments(parsed.template.segments).map(stripSegmentForSave);
  const template = {
    id: typeof options.id === 'string' ? options.id : '',
    name: cleanText(options.name, TEMPLATE_LIMITS.nameMax + 20),
    builtin: false,
    isDefault: options.isDefault === true,
    version: 1,
    segments,
    sampleValues: [],
    createdAt: typeof options.now === 'string' ? options.now : '',
    updatedAt: typeof options.now === 'string' ? options.now : ''
  };
  if (!template.name) return { error: { code: 'INVALID_REQUEST', status: 400, message: '请填写模板名称' } };
  if (template.name.length > TEMPLATE_LIMITS.nameMax) return { error: { code: 'INVALID_REQUEST', status: 400, message: `模板名称过长（最多 ${TEMPLATE_LIMITS.nameMax} 字）` } };
  const check = validateTemplateStructure(template);
  if (!check.ok) {
    const first = check.errors[0];
    return { error: { code: first.code, status: first.code === 'TEMPLATE_SAMPLE_LEAK' ? 422 : 400, message: first.message } };
  }
  return {
    template,
    fieldsUsed: parsed.fieldsUsed,
    unknownPlaceholders: parsed.unknownPlaceholders,
    warnings: parsed.warnings,
    sampleValues: memSamples
  };
}

export default {
  DEFAULT_TEMPLATE_ID,
  TEMPLATE_LIMITS,
  DYNAMIC_FIELDS,
  DEFAULT_GREETING_TEMPLATE,
  defaultGreetingTemplate,
  resolveDynamicField,
  fieldDef,
  normalizeTemplateSegments,
  validateTemplateStructure,
  prepareTemplateForSave,
  parseGreetingTemplate,
  mergeTemplateContext,
  mergeCustomFields,
  fillGreetingTemplate,
  validateFilledGreeting,
  detectSampleLeak,
  fromTextToTemplate,
  extractKnownValues,
  computePreviewHash,
  collectContextValues,
  stableStringify,
  sha256Hex
};

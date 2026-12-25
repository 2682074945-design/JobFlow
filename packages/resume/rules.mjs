// 简历领域规则：内容规范化/合并、事实约束检查、关键词提取等
import {
  normalizeContent,
  normalizeProfile,
  normalizeLayout,
  normalizeCustomFields,
  normalizeSkillLines,
  normalizeLinks,
  emptyProfile,
  createId,
  ITEM_TYPES
} from '../shared/model.mjs'

export { normalizeContent, normalizeProfile, emptyProfile }

export function deepClone(value) {
  if (value === undefined) return undefined
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value)
    } catch {
      // fallthrough
    }
  }
  return JSON.parse(JSON.stringify(value))
}

// 简历内容（Profile 形状）深拷贝 + 规范化
export function cloneContent(profile) {
  return deepClone(normalizeContent(profile))
}

export function mergeProfiles(base, patch) {
  const a = normalizeContent(base || {})
  const b = patch && typeof patch === 'object' ? patch : {}
  const merged = {
    basic: { ...a.basic },
    layout: { ...a.layout },
    customFields: a.customFields.map((field) => ({ ...field })),
    skills: [...a.skills],
    skillLines: a.skillLines.map((line) => ({ ...line })),
    items: a.items.map((it) => ({ ...it, bullets: [...it.bullets], tags: [...it.tags] })),
    sectionOrder: [...a.sectionOrder],
    sectionTitles: { ...a.sectionTitles },
    customSections: a.customSections.map((sec) => ({
      ...sec,
      lines: [...sec.lines],
      items: sec.items.map((it) => ({ ...it, bullets: [...it.bullets], tags: [...it.tags] }))
    })),
    links: a.links.map((link) => ({ ...link }))
  }
  if (b.basic && typeof b.basic === 'object') {
    for (const key of Object.keys(merged.basic)) {
      if (typeof b.basic[key] === 'string' && b.basic[key].trim()) merged.basic[key] = b.basic[key].trim()
    }
  }
  if (b.layout && typeof b.layout === 'object' && !Array.isArray(b.layout)) {
    merged.layout = { ...merged.layout, ...b.layout }
  }
  if (Array.isArray(b.customFields)) merged.customFields = normalizeCustomFields(b.customFields)
  if (Array.isArray(b.skillLines)) merged.skillLines = normalizeSkillLines(b.skillLines)
  if (Array.isArray(b.skills)) {
    const seen = new Set(merged.skills.map((s) => s.toLowerCase()))
    for (const s of b.skills) {
      if (typeof s !== 'string') continue
      const v = s.trim()
      if (!v) continue
      const k = v.toLowerCase()
      if (seen.has(k)) continue
      seen.add(k)
      merged.skills.push(v)
    }
  }
  if (Array.isArray(b.sectionOrder)) merged.sectionOrder = b.sectionOrder
  if (b.sectionTitles && typeof b.sectionTitles === 'object' && !Array.isArray(b.sectionTitles)) merged.sectionTitles = { ...merged.sectionTitles, ...b.sectionTitles }
  if (Array.isArray(b.customSections)) merged.customSections = b.customSections
  if (Array.isArray(b.links)) merged.links = normalizeLinks(b.links)
  if (Array.isArray(b.items) && b.items.length > 0) {
    merged.items = b.items.map((item, index) => {
      const src = item && typeof item === 'object' ? item : {}
      return {
        id: typeof src.id === 'string' && src.id ? src.id : createId('item'),
        type: ITEM_TYPES.includes(src.type) ? src.type : 'experience',
        title: typeof src.title === 'string' ? src.title.trim() : '',
        org: typeof src.org === 'string' ? src.org.trim() : '',
        role: typeof src.role === 'string' ? src.role.trim() : '',
        start: typeof src.start === 'string' ? src.start.trim() : '',
        end: typeof src.end === 'string' ? src.end.trim() : '',
        bullets: Array.isArray(src.bullets) ? src.bullets.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : [],
        tags: Array.isArray(src.tags) ? src.tags.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : []
      }
    })
  }
  return normalizeContent(merged)
}

// 发送给 AI 前剥离头像 base64，同时保留其余字段与 layout
export function stripPhotoForAI(profileLike) {
  if (!profileLike || typeof profileLike !== 'object') return profileLike
  const clone = deepClone(profileLike)
  const strip = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    if (value.basic && typeof value.basic === 'object' && !Array.isArray(value.basic)) {
      value.basic.photo = ''
    }
    if (value.content && typeof value.content === 'object' && !Array.isArray(value.content)) {
      strip(value.content)
    }
  }
  strip(clone)
  return clone
}

// AI 返回的简历内容可能不含 photo/layout：从源内容恢复并补齐 basic/layout 结构
export function restoreMediaFields(targetContent, sourceContent) {
  const sourceRaw = sourceContent && typeof sourceContent === 'object'
    ? (sourceContent.content && typeof sourceContent.content === 'object' && !sourceContent.basic
      ? sourceContent.content
      : sourceContent)
    : {}
  const source = normalizeContent(sourceRaw || {})
  const target = normalizeContent(targetContent && typeof targetContent === 'object' ? targetContent : {})
  target.basic.photo = source.basic.photo
  // 页头身份字段属于用户原始资料，AI 优化/定制不得改写（与 W5 结构保护口径一致）
  for (const field of ['name', 'title', 'email', 'phone', 'location']) {
    target.basic[field] = source.basic[field]
  }
  target.layout = normalizeLayout(source.layout)
  // 页头自定义信息、章节顺序与自定义章节属于用户原始资料，AI 优化/定制不得丢失或改写
  target.customFields = source.customFields.map((field) => ({ ...field }))
  // 技能小标题行（标签+内容）属于原稿结构，AI 优化/定制不得丢失或改写
  target.skillLines = source.skillLines.map((line) => ({ ...line }))
  target.sectionOrder = [...source.sectionOrder]
  target.sectionTitles = { ...source.sectionTitles }
  // 保留条目原始日期连接线（如教育短横）与 id（AI 若省略 id 不应改变条目身份）
  const byId = new Map(source.items.map((it) => [it.id, it]))
  const bySig = new Map(source.items.map((it) => [`${it.type}|${it.org}|${it.title}`, it]))
  for (const item of target.items) {
    const orig = byId.get(item.id) || bySig.get(`${item.type}|${item.org}|${item.title}`)
    if (!orig) continue
    if (!item.id) item.id = orig.id
    if (orig.dateDash) item.dateDash = orig.dateDash
  }
  target.customSections = source.customSections.map((sec) => ({
    ...sec,
    lines: [...sec.lines],
    items: sec.items.map((it) => ({ ...it, bullets: [...it.bullets], tags: [...it.tags] }))
  }))
  // 作品链接属于用户资料，AI 优化/定制/压缩不得丢失或改写（仅用户手动增改删）
  target.links = source.links.map((link) => ({ ...link }))
  return target
}

// 行内角色标记统计：[[h:小标题]] / [[bu:重点]] / [[b:加粗]] / [[u:下划线]] / 旧 [[重点]]
const FORMAT_MARKER_RE = /\[\[([^\]\n]+)\]\]/g
const FORMAT_PREFIX_RE = /^(bu|b|u|h):/

export function collectFormatRoles(content) {
  const src = normalizeContent(content || {})
  const counts = { h: 0, bu: 0, b: 0, u: 0, legacy: 0 }
  const scan = (value) => {
    const text = String(value === undefined || value === null ? '' : value)
    for (const match of text.matchAll(FORMAT_MARKER_RE)) {
      const inner = match[1]
      const pm = inner.match(FORMAT_PREFIX_RE)
      counts[pm ? pm[1] : 'legacy'] += 1
    }
  }
  scan(src.basic.summary)
  for (const item of src.items) for (const bullet of item.bullets) scan(bullet)
  for (const sec of src.customSections) {
    for (const line of sec.lines) scan(line)
    for (const item of sec.items) for (const bullet of item.bullets) scan(bullet)
  }
  for (const line of src.skillLines) scan(line.content)
  return counts
}

export function checkFormatConstraints(before, after) {
  const a = collectFormatRoles(before)
  const b = collectFormatRoles(after)
  const labels = { h: '小标题', bu: '重点', b: '加粗', u: '下划线', legacy: '旧重点' }
  const violations = []
  for (const key of ['h', 'bu', 'b', 'u', 'legacy']) {
    if (a[key] !== b[key]) {
      violations.push(`${labels[key]}格式片段数量变化（原 ${a[key]} 处，现 ${b[key]} 处）`)
    }
  }
  return { ok: violations.length === 0, violations, before: a, after: b }
}

export function normalizeForMatch(value) {
  return String(value || '').toLowerCase().replace(/\s+/g, '')
}

export function profileToSearchText(profile) {
  const p = normalizeContent(profile || {})
  const parts = [
    p.basic.name,
    p.basic.title,
    p.basic.summary,
    ...p.customFields.flatMap((field) => [field.label, field.value]),
    ...p.skills,
    ...p.skillLines.flatMap((line) => [line.label, line.content]),
    ...p.items.flatMap((it) => [it.title, it.org, it.role, ...it.bullets, ...it.tags]),
    ...p.customSections.flatMap((sec) => [
      sec.title,
      ...sec.lines,
      ...sec.items.flatMap((it) => [it.title, it.org, it.role, ...it.bullets])
    ])
  ]
  return parts.filter(Boolean).join('\n')
}

export function textIncludesKeyword(text, keyword) {
  const t = normalizeForMatch(text)
  const k = normalizeForMatch(keyword)
  if (!k) return false
  if (t.includes(k)) return true
  // 英文关键词按词边界简单匹配（例如 "Java" 不应匹配 "JavaScript" 之外的情况由 includes 控制；
  // 这里额外处理空格分词后的核心词）
  const base = k.replace(/[()（）]/g, '')
  if (base !== k && t.includes(base)) return true
  return false
}

// 常见技能词典：用于从文本中启发式提取关键词/技能
export const SKILL_DICTIONARY = [
  'JavaScript', 'TypeScript', 'Node.js', 'Node', 'React', 'Vue', 'Vue.js', 'Angular', 'Svelte',
  'HTML', 'CSS', 'Sass', 'Less', 'Tailwind', 'Webpack', 'Vite', 'Babel', 'ESLint',
  'Python', 'Java', 'Go', 'Golang', 'Rust', 'C++', 'C#', 'PHP', 'Ruby', 'Kotlin', 'Swift',
  'SQL', 'MySQL', 'PostgreSQL', 'MongoDB', 'Redis', 'Elasticsearch', 'SQLite', 'Oracle',
  'Docker', 'Kubernetes', 'K8s', 'Linux', 'Git', 'Nginx', 'CI/CD', 'Jenkins', 'AWS', 'Azure', '阿里云',
  'Spring', 'Spring Boot', 'Django', 'Flask', 'FastAPI', 'Express', 'Koa', 'NestJS', 'MyBatis',
  'React Native', 'Flutter', '小程序', '微信小程序', 'Uni-app', 'Taro',
  '数据分析', '数据挖掘', '机器学习', '深度学习', 'NLP', '自然语言处理', '推荐系统', '大模型', 'LLM',
  'Prompt', 'RAG', 'TensorFlow', 'PyTorch', 'Pandas', 'NumPy', 'Spark', 'Hadoop',
  '产品设计', '产品经理', '需求分析', '原型设计', 'Axure', 'Figma', 'Sketch', '用户研究', '竞品分析',
  '项目管理', '敏捷开发', 'Scrum', '沟通能力', '团队协作', '英语', '运营', '市场营销', '测试', '自动化测试',
  '性能优化', '微服务', '分布式', '高并发', '架构设计', '系统设计', 'DevOps', 'Serverless', 'GraphQL', 'RESTful'
]

const TECH_KEYWORD_RE = /(?:JavaScript|TypeScript|Node\.?js|React(?:\s?Native)?|Vue(?:\.js)?|Angular|Svelte|HTML5?|CSS3?|Sass|Less|Tailwind(?:CSS)?|Webpack|Vite|Babel|ESLint|Python|Java|Golang|Go(?:语言)?|Rust|C\+\+|C#|PHP|Ruby|Kotlin|Swift|MySQL|PostgreSQL|MongoDB|Redis|Elasticsearch|SQLite|Oracle|Docker|Kubernetes|K8s|Linux|Git|Nginx|CI\/CD|Jenkins|AWS|Azure|阿里云|Spring(?:\s?Boot)?|Django|Flask|FastAPI|Express|Koa|NestJS|MyBatis|Flutter|Uni-app|Taro|机器学习|深度学习|数据分析|数据挖掘|自然语言处理|NLP|大模型|LLM|Prompt|RAG|TensorFlow|PyTorch|Pandas|NumPy|Spark|Hadoop|需求分析|原型设计|Axure|Figma|Sketch|用户研究|竞品分析|项目管理|敏捷开发|Scrum|微服务|分布式|高并发|性能优化|自动化测试|DevOps|GraphQL|RESTful|微信小程序|小程序)/gi

export function extractKeywordsFromText(text, max = 12) {
  const src = String(text || '')
  const found = []
  const seen = new Set()
  const push = (raw) => {
    const v = String(raw || '').trim()
    if (!v) return
    const key = v.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    found.push(v)
  }
  const matches = src.match(TECH_KEYWORD_RE) || []
  for (const m of matches) push(m)
  // 补充：词典中直接包含在文本里的技能
  const lower = src.toLowerCase()
  for (const skill of SKILL_DICTIONARY) {
    if (found.length >= max * 2) break
    if (lower.includes(skill.toLowerCase())) push(skill)
  }
  return found.slice(0, max)
}

export function dedupeStrings(list) {
  const out = []
  const seen = new Set()
  for (const raw of Array.isArray(list) ? list : []) {
    const v = typeof raw === 'string' ? raw.trim() : ''
    if (!v) continue
    const key = v.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(v)
  }
  return out
}

// ---------- 事实约束检查 ----------

function indexItems(items) {
  const map = new Map()
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue
    if (item.id) map.set(`id:${item.id}`, item)
    map.set(`sig:${item.type}|${item.org}|${item.title}`, item)
  }
  return map
}

export function collectFacts(profile) {
  const p = normalizeContent(profile || {})
  return {
    orgs: new Set(p.items.map((it) => it.org).filter(Boolean)),
    titles: new Set(p.items.map((it) => it.title).filter(Boolean)),
    itemCount: p.items.length,
    skills: new Set(p.skills.map((s) => s.toLowerCase()))
  }
}

const FACT_NUMBER_RE = /\d+(?:\.\d+)?%?/g

// 数字 token 统计口径与 web/lib/resume-draft.js collectNumberTokens / checkFactViolations 一致
function collectFactNumberTokens(profile) {
  const p = normalizeContent(profile || {})
  const tokens = new Set()
  const add = (text) => {
    const s = text === undefined || text === null ? '' : String(text)
    for (const m of s.matchAll(FACT_NUMBER_RE)) tokens.add(m[0])
  }
  add(p.basic.summary)
  for (const item of p.items) {
    for (const field of ['title', 'org', 'role', 'start', 'end']) add(item[field])
    for (const bullet of item.bullets) add(bullet)
  }
  for (const sec of p.customSections) {
    for (const line of sec.lines) add(line)
    for (const item of sec.items) {
      for (const field of ['title', 'org', 'role', 'start', 'end']) add(item[field])
      for (const bullet of item.bullets) add(bullet)
    }
  }
  for (const skill of p.skills) add(skill)
  for (const line of p.skillLines) add(`${line.label} ${line.content}`)
  return tokens
}

/**
 * 事实约束检查：优化/定制后的内容不得新增不存在的公司、学校、项目或技能，
 * 也不得改动原有条目的单位、标题、时间等事实字段。
 * 返回 { ok, violations: [中文说明] }
 */
export function checkFactConstraints(before, after) {
  const a = normalizeContent(before || {})
  const b = normalizeContent(after || {})
  const violations = []
  const aOrgs = new Set(a.items.map((it) => it.org).filter(Boolean))
  const aTitles = new Set(a.items.map((it) => it.title).filter(Boolean))
  const aSkills = new Set(a.skills.map((s) => s.toLowerCase()))

  for (const field of ['name', 'title', 'email', 'phone', 'location']) {
    if (String(a.basic[field] || '') !== String(b.basic[field] || '')) {
      violations.push(`页头保护字段被修改：${field}`)
    }
  }
  for (const item of b.items) {
    if (item.org && !aOrgs.has(item.org)) {
      violations.push(`新增了原文不存在的单位/学校：${item.org}`)
    }
    if (item.title && !aTitles.has(item.title) && !item.org) {
      violations.push(`新增了原文不存在的经历标题：${item.title}`)
    }
  }
  if (b.items.length > a.items.length) {
    violations.push(`经历条目数量增加（原 ${a.items.length} 条，现 ${b.items.length} 条）`)
  }
  const aByKey = indexItems(a.items)
  for (const item of b.items) {
    const original = (item.id && aByKey.get(`id:${item.id}`)) || aByKey.get(`sig:${item.type}|${item.org}|${item.title}`)
    if (!original) continue
    for (const field of ['type', 'org', 'title', 'role', 'start', 'end']) {
      if (String(original[field] || '') !== String(item[field] || '')) {
        violations.push(`条目事实字段被修改：${item.org || item.title || item.id} 的 ${field}`)
      }
    }
  }
  for (const skill of b.skills) {
    if (skill.startsWith('[建议补充')) continue
    if (!aSkills.has(skill.toLowerCase())) {
      violations.push(`新增了原文不存在的技能：${skill}`)
    }
  }
  const aNums = collectFactNumberTokens(a)
  const bNums = collectFactNumberTokens(b)
  const newNums = [...bNums].filter((token) => !aNums.has(token))
  if (newNums.length) {
    violations.push(`新增或改写了数字事实：${newNums.slice(0, 5).join('、')}`)
  }
  return { ok: violations.length === 0, violations }
}

export function ensureSentence(text) {
  const t = String(text || '').trim()
  if (!t) return ''
  return /[。！？.!?；;]$/.test(t) ? t : `${t}。`
}

export default {
  deepClone,
  cloneContent,
  mergeProfiles,
  stripPhotoForAI,
  restoreMediaFields,
  profileToSearchText,
  textIncludesKeyword,
  extractKeywordsFromText,
  dedupeStrings,
  collectFacts,
  checkFactConstraints,
  collectFormatRoles,
  checkFormatConstraints,
  normalizeForMatch,
  ensureSentence,
  SKILL_DICTIONARY
}

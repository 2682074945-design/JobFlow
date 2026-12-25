// 浏览器/演示模式本地简历解析器（与 packages/resume/local-parser.mjs 逻辑保持同步）
import {
  normalizeLayout,
  normalizeCustomFields,
  normalizeSectionOrder,
  normalizeSectionTitles,
  normalizeCustomSections,
  normalizeSkillLines,
  autoFitLayoutForProfile,
  hasResumeContent,
  DEFAULT_SECTION_ORDER,
  DEFAULT_SECTION_TITLES
} from './resume-layout.js'
import { normalizeLinks } from './resume-schema.js'

function emptyBasic() {
  return { name: '', title: '', email: '', phone: '', location: '', summary: '', photo: '' }
}

function normalizeContentLocal(content = {}) {
  const src = content && typeof content === 'object' && !Array.isArray(content) ? content : {}
  const basicSrc = src.basic && typeof src.basic === 'object' && !Array.isArray(src.basic) ? src.basic : {}
  const basic = emptyBasic()
  for (const key of ['name', 'title', 'email', 'phone', 'location', 'summary']) {
    basic[key] = String(basicSrc[key] === undefined || basicSrc[key] === null ? '' : basicSrc[key]).replace(/\r\n?/g, '\n').trim().slice(0, key === 'summary' ? 6000 : 300)
  }
  basic.photo = basicSrc.photo && typeof basicSrc.photo === 'string' ? basicSrc.photo.trim() : ''
  const layout = normalizeLayout(src.layout)
  const customFields = normalizeCustomFields(src.customFields ?? src.extraFields ?? basicSrc.customFields ?? basicSrc.extraFields)
  const skills = Array.isArray(src.skills) ? Array.from(new Set(src.skills.map((s) => String(s).trim()).filter(Boolean))) : []
  const skillLines = normalizeSkillLines(src.skillLines ?? src.skillRows)
  const items = (Array.isArray(src.items) ? src.items : []).filter((it) => it && typeof it === 'object' && !Array.isArray(it)).map((it, index) => {
    const dash = String(it.dateDash ?? it.dateSeparator ?? '').trim()
    return {
      id: String(it.id || '').trim() || `item_${index + 1}`,
      type: ['education', 'experience', 'project'].includes(it.type) ? it.type : 'experience',
      title: String(it.title === undefined || it.title === null ? '' : it.title).trim(),
      org: String(it.org === undefined || it.org === null ? '' : it.org).trim(),
      role: String(it.role === undefined || it.role === null ? '' : it.role).trim(),
      start: String(it.start === undefined || it.start === null ? '' : it.start).trim(),
      end: String(it.end === undefined || it.end === null ? '' : it.end).trim(),
      ...(dash === '—' || dash === '–' || dash === '-' ? { dateDash: dash } : {}),
      bullets: Array.isArray(it.bullets) ? it.bullets.map((b) => String(b).trim()).filter(Boolean) : [],
      tags: Array.isArray(it.tags) ? it.tags.map((t) => String(t).trim()).filter(Boolean) : []
    }
  })
  const customSections = normalizeCustomSections(src.customSections ?? src.extraSections)
  const sectionOrder = normalizeSectionOrder(src.sectionOrder, customSections)
  const sectionTitles = normalizeSectionTitles(src.sectionTitles, customSections)
  return { basic, layout, customFields, skills, skillLines, items, sectionOrder, sectionTitles, customSections, links: normalizeLinks(src.links) }
}

// 浏览器侧 restoreMediaFields 镜像（与 packages/resume/rules.mjs 同口径）
export function restoreMediaFields(targetContent, sourceContent) {
  const sourceRaw = sourceContent && typeof sourceContent === 'object'
    ? (sourceContent.content && typeof sourceContent.content === 'object' && !sourceContent.basic
      ? sourceContent.content
      : sourceContent)
    : {}
  const source = normalizeContentLocal(sourceRaw || {})
  const target = normalizeContentLocal(targetContent && typeof targetContent === 'object' ? targetContent : {})
  target.basic.photo = source.basic.photo
  for (const field of ['name', 'title', 'email', 'phone', 'location']) {
    target.basic[field] = source.basic[field]
  }
  target.layout = { ...source.layout }
  target.customFields = source.customFields.map((field) => ({ ...field }))
  target.skillLines = source.skillLines.map((line) => ({ ...line }))
  target.sectionOrder = [...source.sectionOrder]
  target.sectionTitles = { ...source.sectionTitles }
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
  target.links = source.links.map((link) => ({ ...link }))
  return target
}

function extractSkillsLite(text) {
  const dict = ['React', 'Vue', 'JavaScript', 'TypeScript', 'Node.js', 'Python', 'Java', 'SQL', '数据分析', '数据挖掘', '机器学习', '大模型', 'LLM', 'Prompt', '用户研究', '需求分析', '产品设计', '产品经理', '项目管理', '原型设计', 'Figma', 'Axure', 'Excel', 'PPT', '沟通能力', '团队协作', '英语', '运营', '测试', '自动化测试', '性能优化', '微服务', '分布式', 'Docker', 'Linux', 'Git', 'HTML', 'CSS']
  const lower = String(text || '').toLowerCase()
  return dict.filter((s) => lower.includes(s.toLowerCase())).slice(0, 20)
}

const INLINE_MARKER_RE = /\[\[([^\]\n]+)\]\]/g
const DATE_RANGE_RE = /((?:19|20)\d{2}\s*(?:[.\-/年]\s*\d{1,2}\s*月?)?)\s*(?:[-–—~～至到]+)\s*((?:19|20)\d{2}\s*(?:[.\-/年]\s*\d{1,2}\s*月?)?|至今|现在|目前|present|now|今)/i
const BULLET_MARKER_RE = /^(?:[-*•·●▪◦◆■□➢➤✓✔]+\s*|\d{1,2}\s*[、)）]\s*|\d{1,2}\.\s+)/
const TERMINAL_PUNCT_RE = /[。！？.!?]$/
const TOPIC_HEADING_RE = /(经历|经验|背景|技能|能力|优势|评价|简介|总结|证书|获奖|荣誉|奖项|语言|兴趣|爱好|校园|实践|志愿|作品|研究|论文|专利|培训|其他|活动|社团|学生工作|个人情况|基本信息)/

export const SECTION_HEADING_ALIASES = new Map([
  ['个人情况', 'basic'], ['基本信息', 'basic'], ['个人信息', 'basic'], ['个人资料', 'basic'],
  ['个人基本情况', 'basic'], ['基本情况', 'basic'], ['个人基本信息', 'basic'], ['personalinfo', 'basic'], ['personalinformation', 'basic'],
  ['教育背景', 'education'], ['教育经历', 'education'], ['教育信息', 'education'], ['学历背景', 'education'], ['教育', 'education'], ['education', 'education'],
  ['工作经历', 'experience'], ['工作经验', 'experience'], ['实习经历', 'experience'], ['实习经验', 'experience'],
  ['工作与实习经历', 'experience'], ['工作/实习经历', 'experience'], ['职业经历', 'experience'], ['工作经历与实习', 'experience'],
  ['职业经验', 'experience'], ['experience', 'experience'], ['workexperience', 'experience'],
  ['项目经历', 'project'], ['项目经验', 'project'], ['项目实践', 'project'], ['项目经验与作品', 'project'],
  ['projects', 'project'], ['project', 'project'], ['projectexperience', 'project'],
  ['专业技能', 'skills'], ['技能特长', 'skills'], ['技能清单', 'skills'], ['技能', 'skills'], ['技术栈', 'skills'], ['个人技能', 'skills'], ['skills', 'skills'],
  ['自我评价', 'summary'], ['个人简介', 'summary'], ['个人总结', 'summary'], ['个人优势', 'summary'], ['自我介绍', 'summary'],
  ['个人概述', 'summary'], ['关于我', 'summary'], ['个人评价', 'summary'], ['核心优势', 'summary'], ['summary', 'summary']
])

const HEADER_FIELD_ALIASES = {
  name: ['姓名', '名字', 'name'],
  title: ['求职意向', '意向岗位', '目标岗位', '应聘岗位', '应聘职位', '期望岗位', '期望职位', '求职岗位', '求职方向', '目标职位', '应聘方向', '求职目标', '目标职业', '当前职位', '职位', '方向', 'title'],
  email: ['邮箱', '电子邮箱', '邮件', 'email', 'e-mail', 'e-mail地址'],
  phone: ['电话', '手机', '手机号', '联系电话', '移动电话', 'phone', 'tel', '电话/微信'],
  location: ['现居', '现居地', '居住地', '所在城市', '所在地', '所在地区', '城市', '地址', '当前城市', 'location'],
  summary: ['个人简介', '自我评价', '个人优势', '个人总结', '自我介绍', '个人概述', '关于我', '个人评价', 'summary', '核心优势']
}

const SCHOOL_RE = /(大学|学院|学校|中学|University|College|Institute|School)/i
const DEGREE_RE = /(博士|硕士|研究生|本科|学士|大专|专科|MBA|Bachelor|Master|PhD)/i
const ORG_RE = /(公司|集团|银行|医院|研究院|研究所|实验室|工作室|有限|Inc\.?|Ltd\.?|LLC|科技|网络|信息|传媒|咨询|电子商务|教育科技|中心|协会|学会|委员会|基金会|社团|学生会|团委|组织|平台)/i
const ROLE_RE = /(实习生|实习|工程师|经理|助理|专员|顾问|设计师|开发|运营|总监|主管|负责人|研究员|分析师|编辑|老师|教师|销售|产品|前端|后端|算法|数据|项目|组长|队长|主席|部长|干事|志愿者|成员|本科|硕士|博士|学士|研究生)/i

// CJK Radicals Supplement（U+2E80–U+2EFF）常见部首形与标准汉字的等效映射；
// NFKC 不会规范这一区段，若 PDF 文字层把 龙/页/角/长 映射成部首，会导致复制/搜索错字。
const RADICAL_EQUIVALENTS = {
  '\u2e80': '々', '\u2e81': '厂', '\u2e82': '乙', '\u2e83': '乙', '\u2e84': '乙',
  '\u2e85': '人', '\u2e86': '冂', '\u2e87': '几', '\u2e88': '刀', '\u2e89': '刀',
  '\u2e8a': '卜', '\u2e8b': '卩', '\u2e8c': '小', '\u2e8d': '小', '\u2e8e': '尢',
  '\u2e8f': '尢', '\u2e90': '尢', '\u2e91': '尢', '\u2e92': '巳', '\u2e93': '幺',
  '\u2e94': '彐', '\u2e95': '彐', '\u2e96': '心', '\u2e97': '心', '\u2e98': '手',
  '\u2e99': '攵', '\u2e9a': '乙', '\u2e9b': '旡', '\u2e9c': '日', '\u2e9d': '月',
  '\u2e9e': '歹', '\u2e9f': '母', '\u2ea0': '民', '\u2ea1': '水', '\u2ea2': '水',
  '\u2ea3': '火', '\u2ea4': '爪', '\u2ea5': '爪', '\u2ea6': '丬', '\u2ea7': '牛',
  '\u2ea8': '犬', '\u2ea9': '王', '\u2eaa': '巿', '\u2eab': '目', '\u2eac': '示',
  '\u2ead': '示', '\u2eae': '竹', '\u2eaf': '糸', '\u2eb0': '纟', '\u2eb1': '网',
  '\u2eb2': '网', '\u2eb3': '网', '\u2eb4': '网', '\u2eb5': '网', '\u2eb6': '羊',
  '\u2eb7': '羊', '\u2eb8': '羊', '\u2eb9': '老', '\u2eba': '聿', '\u2ebb': '聿',
  '\u2ebc': '肉', '\u2ebd': '臼', '\u2ebe': '艹', '\u2ebf': '艹', '\u2ec0': '艹',
  '\u2ec1': '虎', '\u2ec2': '衣', '\u2ec3': '西', '\u2ec4': '西', '\u2ec5': '见',
  '\u2ec6': '角', '\u2ec7': '角', '\u2ec8': '讠', '\u2ec9': '贝', '\u2eca': '足',
  '\u2ecb': '车', '\u2ecc': '辶', '\u2ecd': '彳', '\u2ece': '彳', '\u2ecf': '邑',
  '\u2ed0': '钅', '\u2ed1': '长', '\u2ed2': '长', '\u2ed3': '长', '\u2ed4': '门',
  '\u2ed5': '阝', '\u2ed6': '阝', '\u2ed7': '雨', '\u2ed8': '青', '\u2ed9': '韦',
  '\u2eda': '页', '\u2edb': '风', '\u2edc': '飞', '\u2edd': '食', '\u2ede': '食',
  '\u2edf': '食', '\u2ee0': '饣', '\u2ee1': '首', '\u2ee2': '马', '\u2ee3': '骨',
  '\u2ee4': '鬼', '\u2ee5': '鱼', '\u2ee6': '鸟', '\u2ee7': '卤', '\u2ee8': '麦',
  '\u2ee9': '黄', '\u2eea': '黾', '\u2eeb': '齐', '\u2eec': '齐', '\u2eed': '齿',
  '\u2eee': '齿', '\u2eef': '龙', '\u2ef0': '龙', '\u2ef1': '龟', '\u2ef2': '龟',
  '\u2ef3': '龟', '\u2ef4': '一', '\u2ef5': '一', '\u2ef6': '一', '\u2ef7': '一',
  '\u2ef8': '一', '\u2ef9': '一', '\u2efa': '一', '\u2efb': '一', '\u2efc': '一',
  '\u2efd': '一', '\u2efe': '一', '\u2eff': '一'
}

export function normalizeCompatValue(value) {
  const source = String(value === null || value === undefined ? '' : value)
  let out = ''
  for (const ch of source) {
    if (Object.prototype.hasOwnProperty.call(RADICAL_EQUIVALENTS, ch)) {
      out += RADICAL_EQUIVALENTS[ch]
      continue
    }
    const cp = ch.codePointAt(0)
    const isCompat = (cp >= 0x2f00 && cp <= 0x2fdf)
      || (cp >= 0xf900 && cp <= 0xfaff)
      || (cp >= 0x2f800 && cp <= 0x2fa1f)
      || (cp >= 0xfb00 && cp <= 0xfb06)
    if (isCompat) out += ch.normalize('NFKC')
    else if (ch === '\u00a0') out += ' '
    else out += ch
  }
  return out
}

const HORIZONTAL_SPACE_RE = /[ \t\u3000]/u
const HAN_CHAR_RE = /\p{Script=Han}/u
const NUMBER_OR_SYMBOL_RE = /[\d\p{P}\p{S}]/u

function normalizeSpacingWithOffsets(source) {
  const offsets = new Array(source.length + 1)
  let output = ''
  let index = 0
  offsets[0] = 0
  while (index < source.length) {
    const char = source[index]
    if (!HORIZONTAL_SPACE_RE.test(char)) {
      output += char
      index += 1
      offsets[index] = output.length
      continue
    }
    let nextIndex = index + 1
    while (nextIndex < source.length && HORIZONTAL_SPACE_RE.test(source[nextIndex])) nextIndex += 1
    const previous = output.at(-1) || ''
    const next = source[nextIndex] || ''
    let remove = !previous || !next || previous === '\n' || next === '\n' || previous === '\r' || next === '\r'
    if (!remove) {
      if (NUMBER_OR_SYMBOL_RE.test(previous) || NUMBER_OR_SYMBOL_RE.test(next)) remove = true
      else if (HAN_CHAR_RE.test(previous) && HAN_CHAR_RE.test(next)) remove = true
      else if (
        (HAN_CHAR_RE.test(previous) && /[A-Za-z0-9%]/.test(next))
        || (/[A-Za-z0-9%]/.test(previous) && HAN_CHAR_RE.test(next))
      ) remove = true
    }
    if (!remove) output += ' '
    for (let boundary = index + 1; boundary <= nextIndex; boundary += 1) offsets[boundary] = output.length
    index = nextIndex
  }
  return { output, offsets }
}

function normalizeSpacingPlain(value) {
  return normalizeSpacingWithOffsets(normalizeCompatValue(value)).output
}

function normalizeSpacingFormatted(value) {
  const source = normalizeCompatValue(value)
  const ranges = []
  let plain = ''
  let cursor = 0
  for (const match of source.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
    plain += source.slice(cursor, match.index)
    const inner = match[1]
    let prefix = ''
    let text = inner
    const pm = inner.match(/^(bu:|b:|u:|h:)/)
    if (pm) {
      prefix = pm[1]
      text = inner.slice(prefix.length)
    }
    const start = plain.length
    plain += text
    const end = plain.length
    if (end > start) ranges.push({ start, end, prefix })
    cursor = match.index + match[0].length
  }
  plain += source.slice(cursor)
  const { output, offsets } = normalizeSpacingWithOffsets(plain)
  let marked = output
  for (const range of ranges.reverse()) {
    const start = offsets[range.start]
    const end = offsets[range.end]
    if (start === end) continue
    marked = `${marked.slice(0, end)}]]${marked.slice(end)}`
    marked = `${marked.slice(0, start)}[[${range.prefix}${marked.slice(start)}`
  }
  return marked
}

function cleanImportedProfileSpacing(profile) {
  if (!profile || typeof profile !== 'object') return profile
  const plain = (v) => normalizeSpacingPlain(v).trim()
  const marked = (v) => normalizeSpacingFormatted(v).trim()
  if (profile.basic) {
    profile.basic.name = plain(profile.basic.name)
    profile.basic.title = plain(profile.basic.title)
    profile.basic.location = plain(profile.basic.location)
    profile.basic.summary = String(profile.basic.summary || '').split('\n').map((line) => marked(line)).join('\n').trim()
  }
  if (Array.isArray(profile.customFields)) {
    profile.customFields = profile.customFields.map((f) => ({ ...f, label: plain(f.label), value: plain(f.value) }))
  }
  if (Array.isArray(profile.skills)) profile.skills = profile.skills.map(plain).filter(Boolean)
  if (Array.isArray(profile.skillLines)) {
    profile.skillLines = profile.skillLines.map((line) => ({ label: plain(line.label), content: marked(line.content) }))
  }
  if (Array.isArray(profile.items)) {
    profile.items = profile.items.map((it) => ({
      ...it,
      title: plain(it.title),
      org: plain(it.org),
      role: plain(it.role),
      start: plain(it.start),
      end: plain(it.end),
      bullets: (it.bullets || []).map(marked),
      tags: (it.tags || []).map(plain)
    }))
  }
  if (Array.isArray(profile.customSections)) {
    profile.customSections = profile.customSections.map((sec) => ({
      ...sec,
      title: plain(sec.title),
      lines: (sec.lines || []).map(marked),
      items: (sec.items || []).map((it) => ({
        ...it,
        title: plain(it.title),
        org: plain(it.org),
        role: plain(it.role),
        start: plain(it.start),
        end: plain(it.end),
        bullets: (it.bullets || []).map(marked)
      }))
    }))
  }
  if (profile.sectionTitles && typeof profile.sectionTitles === 'object') {
    profile.sectionTitles = Object.fromEntries(Object.entries(profile.sectionTitles).map(([k, v]) => [k, plain(v)]))
  }
  return profile
}

export function stripInlineMarkers(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(INLINE_MARKER_RE, (_, inner) => String(inner).replace(/^(?:bu|b|u|h):/, ''))
}

function normalizeKey(value) {
  return stripInlineMarkers(normalizeCompatValue(value))
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[：:]+$/g, '')
    .toLowerCase()
}

function stripHeadingDecoration(value) {
  return normalizeCompatValue(value)
    .replace(/^[#>*■◆●•·【\[（(]+\s*/, '')
    .replace(/^[一二三四五六七八九十0-9]+\s*[、.．)）]\s*/, '')
    .replace(/\s*[】\]）)]+\s*$/, '')
    .replace(/[：:]\s*$/, '')
    .trim()
}

function compactHeadingKey(value) {
  return stripHeadingDecoration(stripInlineMarkers(value)).normalize('NFKC').replace(/[\s\u3000]+/g, '').toLowerCase()
}

function parseDateRange(value) {
  const text = stripInlineMarkers(normalizeCompatValue(value))
  const m = text.match(DATE_RANGE_RE)
  if (!m) return null
  const norm = (raw) => {
    const s = String(raw || '').trim()
    if (s === '今') return '今'
    if (/^(至今|现在|目前|present|now)$/i.test(s)) return '至今'
    const ym = s.match(/((?:19|20)\d{2})\s*[.\-/年]?\s*(\d{1,2})?/)
    if (!ym) return s
    if (ym[2]) return `${ym[1]}.${String(ym[2]).padStart(2, '0')}`
    return ym[1]
  }
  const dashMatch = String(m[0] || '').match(/[—–]/)
  return { start: norm(m[1]), end: norm(m[2]), dash: dashMatch ? dashMatch[0] : '', raw: m[0], index: m.index || 0 }
}

function normalizeHeaderLabel(label) {
  return String(label || '').replace(/\s+/g, '').replace(/[:：]/g, '').toLowerCase()
}

function mapHeaderField(label) {
  const n = normalizeHeaderLabel(label)
  for (const [field, aliases] of Object.entries(HEADER_FIELD_ALIASES)) {
    if (aliases.some((alias) => alias.toLowerCase() === n)) return field
  }
  return ''
}

export function parseLabelValuePairs(line) {
  let cleaned = normalizeCompatValue(line)
    .replace(/[▣✉⌖☎✆✉📞📧📍•·●▪◦◆■□➢➤✓✔|｜]/g, ' ')
    .replace(/\t/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned || !/[：:]/.test(cleaned)) return { pairs: [], residual: cleaned }
  const re = /(?:^|[\s;；,，/]+)([A-Za-z\u4e00-\u9fa5][A-Za-z0-9\u4e00-\u9fa5/（）()_\-+.]{0,15})\s*[:：]\s*/g
  const matches = [...cleaned.matchAll(re)]
  if (!matches.length) return { pairs: [], residual: cleaned }
  const pairs = []
  const residualParts = []
  let cursor = 0
  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i]
    const start = m.index || 0
    if (start > cursor) residualParts.push(cleaned.slice(cursor, start).trim())
    const label = String(m[1] || '').trim()
    if (!label || /^https?$/i.test(label)) {
      cursor = start + m[0].length
      continue
    }
    const valueStart = start + m[0].length
    const valueEnd = i + 1 < matches.length ? matches[i + 1].index : cleaned.length
    const rawValue = cleaned.slice(valueStart, valueEnd).trim()
    const value = rawValue.replace(/^[：:]\s*/, '').replace(/[；;|｜,，、]+$/, '').trim()
    if (rawValue && /^[/,，;；:：\s]+$/.test(rawValue)) {
      cursor = valueEnd
      continue
    }
    if (value) pairs.push({ label, value, rawValue })
    cursor = valueEnd
  }
  if (cursor < cleaned.length) residualParts.push(cleaned.slice(cursor).trim())
  const residual = residualParts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
  return { pairs, residual }
}

function extractPhone(value) {
  const s = String(value || '')
  const m = s.match(/(?:\+?86[-\s]?)?1[3-9]\d[-\s]?\d{4}[-\s]?\d{4}/)
  return m ? m[0].trim() : ''
}

function extractEmail(value) {
  const m = String(value || '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
  return m ? m[0] : ''
}

function cleanFieldValue(value) {
  return stripInlineMarkers(normalizeCompatValue(value))
    .replace(/^[▣✉⌖☎✆📞📧📍•·●▪◦◆■□➢➤✓✔\s]+/, '')
    .replace(/[；;|｜,，、]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function lineColumns(line) {
  if (!line || typeof line !== 'object') return []
  const cols = Array.isArray(line.columns) ? line.columns : []
  if (cols.length > 1) return cols.map((c) => ({ plain: String(c.plain || '').trim(), formatted: String(c.formatted || c.plain || '').trim() }))
  const plain = String(line.plain || '')
  if (plain.includes('\t')) {
    return plain.split('\t').map((p) => ({ plain: p.trim(), formatted: p.trim() })).filter((c) => c.plain)
  }
  return [{ plain: stripInlineMarkers(plain).trim(), formatted: String(line.formatted || line.plain || '').trim() }]
}

function headingTitleFromPlain(plain) {
  let s = stripInlineMarkers(normalizeCompatValue(plain))
  // 只有单列/短行才作为标题；多列行不参与标题清洗的开销
  const cols = String(plain || '').split('\t').map((p) => p.trim()).filter(Boolean)
  if (cols.length > 1) s = cols.join(' ')
  return stripHeadingDecoration(s)
}

function detectSectionHeading(line, bodyFontSize, options = {}) {
  if (!line) return null
  const columns = lineColumns(line)
  const hasTabs = String(line.plain || '').includes('\t')
  if (columns.length > 1 || hasTabs) return null
  const plain = stripInlineMarkers(normalizeCompatValue(line.plain)).trim()
  if (!plain) return null
  const rawNoDeco = stripHeadingDecoration(plain)
  if (!rawNoDeco || rawNoDeco.length > 24) return null
  if (DATE_RANGE_RE.test(rawNoDeco)) return null
  if (/^[-*•·●▪◦◆■□➢➤✓✔]/.test(plain)) return null
  if (/[@]|https?:\/\//i.test(rawNoDeco)) return null
  const key = compactHeadingKey(rawNoDeco)
  if (!key) return null
  const mapped = SECTION_HEADING_ALIASES.get(key)
  if (mapped) {
    return { type: mapped, title: rawNoDeco, known: true }
  }
  if (rawNoDeco.length < 2 || rawNoDeco.length > 20) return null
  if (/[。！？!?；;，,]/.test(rawNoDeco)) return null
  if (/[：:]/.test(rawNoDeco)) return null
  if (/\d/.test(rawNoDeco) && !/[\u4e00-\u9fa5]/.test(rawNoDeco)) return null
  const hasLayoutFont = Number.isFinite(bodyFontSize) && bodyFontSize > 0 && Number.isFinite(line.maxFontSize)
  const fontLarger = hasLayoutFont && line.maxFontSize >= bodyFontSize * 1.08
  const allBold = Boolean(line.allBold)
  const boldRatio = line.boldChars && line.plain ? line.boldChars / Math.max(1, stripInlineMarkers(line.plain).replace(/\s+/g, '').length) : 0
  const topic = TOPIC_HEADING_RE.test(rawNoDeco)
  if (options.suppressCustom) return null
  if (fontLarger) return { type: 'custom', title: rawNoDeco, known: false }
  if (allBold && (topic || rawNoDeco.length <= 12)) return { type: 'custom', title: rawNoDeco, known: false }
  if (!hasLayoutFont && topic && rawNoDeco.length <= 16) return { type: 'custom', title: rawNoDeco, known: false }
  if (topic && rawNoDeco.length <= 16 && (boldRatio > 0.6 || line.firstBold)) return { type: 'custom', title: rawNoDeco, known: false }
  return null
}

function estimateBodyFontSize(lines) {
  const counts = new Map()
  for (const line of lines) {
    const fs = Number(line.maxFontSize)
    if (!Number.isFinite(fs) || fs <= 0) continue
    const key = String(Math.round(fs * 10) / 10)
    counts.set(key, (counts.get(key) || 0) + Math.max(1, stripInlineMarkers(String(line.plain || '')).length))
  }
  let best = 0
  let bestCount = -1
  for (const [key, count] of counts.entries()) {
    if (count > bestCount) {
      best = Number(key)
      bestCount = count
    }
  }
  return best || 10
}

function textToLineObjects(text) {
  return normalizeCompatValue(text).split(/\r?\n/).map((raw, idx) => {
    const trimmed = raw.trim()
    const columns = raw.includes('\t')
      ? raw.split('\t').map((p) => p.trim()).filter(Boolean)
      : []
    const plain = stripInlineMarkers(trimmed)
    const firstNonSpace = trimmed.replace(/^[\s]+/, '')
    const firstChunk = firstNonSpace.slice(0, 30)
    const boldStart = /^\[\[(?:b:|bu:)/.test(firstChunk) || /^\[\[[^\]\n]+\]\]/.test(firstChunk)
    const markerCount = (trimmed.match(INLINE_MARKER_RE) || []).length
    return {
      page: 1,
      y: -idx,
      x0: 0,
      x1: Math.max(1, plain.length),
      // 纯文本输入没有真实字号/坐标信息，不能把默认 10 当成版面字号用于标题判断
      maxFontSize: null,
      plain,
      formatted: trimmed,
      columns: columns.length > 1
        ? columns.map((c, i) => ({ index: i, plain: stripInlineMarkers(c), formatted: c, boldStart: /^\[\[(?:b:|bu:)/.test(c), allBold: false }))
        : [{ index: 0, plain, formatted: trimmed, boldStart, allBold: false }],
      boldChars: 0,
      underlineChars: 0,
      allBold: false,
      firstBold: boldStart,
      markerCount
    }
  }).filter((line) => line.plain.trim() || line.formatted.trim())
}

function stripBulletMarkerText(value) {
  const raw = String(value || '').trim()
  if (!BULLET_MARKER_RE.test(raw)) return raw
  return raw.replace(BULLET_MARKER_RE, '')
}

function removeBulletMarkerFromFormatted(formatted, plain) {
  const cleanFormatted = String(formatted || '').trim()
  const cleanPlain = String(plain || '').trim()
  if (!BULLET_MARKER_RE.test(cleanPlain)) return { formatted: cleanFormatted, plain: cleanPlain }
  const strippedPlain = cleanPlain.replace(BULLET_MARKER_RE, '')
  if (cleanFormatted === cleanPlain) return { formatted: strippedPlain, plain: strippedPlain }
  // 标记通常在正文内部，前缀符号不会在 [[...]] 内；按原文前缀移除
  const plainPrefix = cleanPlain.slice(0, cleanPlain.length - strippedPlain.length)
  let out = cleanFormatted
  if (out.startsWith(plainPrefix)) out = out.slice(plainPrefix.length)
  else out = out.replace(BULLET_MARKER_RE, '')
  return { formatted: out.trim(), plain: strippedPlain }
}

function appendFormattedText(prevFormatted, prevPlain, nextFormatted, nextPlain) {
  const aPlain = String(prevPlain || '')
  const bPlain = String(nextPlain || '')
  if (!aPlain) return { formatted: nextFormatted, plain: bPlain }
  if (!bPlain) return { formatted: prevFormatted, plain: aPlain }
  const aLast = aPlain.slice(-1)
  const bFirst = bPlain.slice(0, 1)
  const needSpace = /[A-Za-z0-9]$/.test(aLast) && /^[A-Za-z0-9]/.test(bFirst)
  return {
    formatted: `${prevFormatted}${needSpace ? ' ' : ''}${nextFormatted}`,
    plain: `${aPlain}${needSpace ? ' ' : ''}${bPlain}`
  }
}

function medianPositive(values) {
  const list = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
  if (!list.length) return 11.5
  const mid = Math.floor(list.length / 2)
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2
}

function groupBlocks(lines, options = {}) {
  const layoutMode = Boolean(options.layoutMode)
  const list = Array.isArray(lines) ? lines.filter((l) => l && String(l.formatted || l.plain || '').trim()) : []
  if (!layoutMode) {
    const blocks = []
    let current = null
    for (const line of list) {
      const rawPlain = stripInlineMarkers(line.plain).trim()
      if (!rawPlain) continue
      const cleaned = removeBulletMarkerFromFormatted(String(line.formatted || line.plain || '').trim(), rawPlain)
      const explicitBullet = BULLET_MARKER_RE.test(rawPlain)
      const prevTerminal = current ? TERMINAL_PUNCT_RE.test(current.lastPlain) : false
      const lineStartsBold = Boolean(line.firstBold || /^\[\[(?:b:|bu:)/.test(cleaned.formatted))
      const startNew = !current || explicitBullet || prevTerminal
      if (startNew) {
        current = { formatted: cleaned.formatted, plain: cleaned.plain, lastPlain: cleaned.plain, lines: [line], firstStartsBold: lineStartsBold }
        blocks.push(current)
      } else {
        const joined = appendFormattedText(current.formatted, current.plain, cleaned.formatted, cleaned.plain)
        current.formatted = joined.formatted
        current.plain = joined.plain
        current.lastPlain = cleaned.plain
        current.lines.push(line)
      }
    }
    return blocks
  }
  const typicalGap = medianPositive(list.map((line, idx) => idx > 0 ? (list[idx - 1].y || 0) - (line.y || 0) : NaN))
  const blocks = []
  let current = null
  for (let i = 0; i < list.length; i += 1) {
    const line = list[i]
    let rawFormatted = String(line.formatted || line.plain || '').trim()
    let rawPlain = stripInlineMarkers(line.plain).trim()
    if (!rawPlain) continue
    const explicitBullet = BULLET_MARKER_RE.test(rawPlain)
    const cleaned = removeBulletMarkerFromFormatted(rawFormatted, rawPlain)
    const lineFirstBold = Boolean(line.firstBold || /^\[\[(?:b:|bu:)/.test(cleaned.formatted))
    const prevLine = i > 0 ? list[i - 1] : null
    const prevBlock = current
    const prevPlainEnd = prevBlock ? prevBlock.lastPlain.slice(-1) : ''
    const gap = prevLine ? (prevLine.y || 0) - (line.y || 0) : 0
    const pageChanged = prevLine && line.page !== prevLine.page
    const prevTerminal = TERMINAL_PUNCT_RE.test(prevBlock ? prevBlock.lastPlain : '')
    const gapBreak = Boolean(prevLine) && gap > 0 && gap > typicalGap * 1.15 + 0.7
    let startNew = false
    if (!current) startNew = true
    else if (explicitBullet) startNew = true
    else if (pageChanged && prevTerminal) startNew = true
    else if (prevTerminal && lineFirstBold) startNew = true
    else if (prevTerminal && gapBreak) startNew = true
    else if (!prevTerminal && gapBreak && lineFirstBold) startNew = true
    if (startNew) {
      current = {
        formatted: cleaned.formatted,
        plain: cleaned.plain,
        lastPlain: cleaned.plain,
        firstLine: line,
        lines: [line]
      }
      blocks.push(current)
    } else if (current) {
      const joined = appendFormattedText(current.formatted, current.plain, cleaned.formatted, cleaned.plain)
      current.formatted = joined.formatted
      current.plain = joined.plain
      current.lastPlain = cleaned.plain
      current.lines.push(line)
    }
    void prevPlainEnd
  }
  return blocks
}

function lineIsEntryHeading(line, sectionType) {
  if (!line) return false
  const plain = stripInlineMarkers(normalizeCompatValue(line.plain)).trim()
  if (!plain) return false
  if (/^[-*•·●▪◦◆■□➢➤✓✔]/.test(plain)) return false
  const cols = lineColumns(line)
  const hasColumnStructure = cols.length > 1
  const date = parseDateRange(plain)
  if (hasColumnStructure) {
    const colsShort = cols.every((c) => stripInlineMarkers(c.plain).trim().length <= 60)
    const anyDateCol = cols.some((c) => Boolean(parseDateRange(c.plain)))
    if (anyDateCol && colsShort) return true
    if (colsShort && !/[。！？!?；;，,]/.test(plain) && plain.length <= 120) return true
  }
  if (/[|｜]/.test(plain)) {
    const segs = plain.split(/[|｜]/).map((x) => x.trim()).filter(Boolean)
    if (segs.length >= 2 && segs.every((x) => x.length <= 60) && !TERMINAL_PUNCT_RE.test(plain) && !/^[-*•·]/.test(plain)) {
      // 带竖线分隔的标题行（即使日期在最后，或日期与角色合并）
      const dateInSeg = segs.some((x) => Boolean(parseDateRange(x))) || Boolean(date)
      if (dateInSeg || sectionType === 'education' || sectionType === 'project') return true
    }
  }
  if (date && plain.length <= 100 && !/^[-*•·]/.test(plain)) {
    const beforeDate = plain.slice(0, date.index).trim()
    if (!beforeDate || beforeDate.length <= 40) return true
  }
  if (sectionType === 'education' && SCHOOL_RE.test(plain) && plain.length <= 70 && !TERMINAL_PUNCT_RE.test(plain)) return true
  if (sectionType === 'project' && /^项目/.test(plain) && plain.length <= 60) return true
  return false
}

function pickCell(cells, re, fallbackIndex = 0) {
  const found = cells.find((c) => re.test(c))
  if (found !== undefined) return { value: found, index: cells.indexOf(found) }
  if (cells.length > fallbackIndex) return { value: cells[fallbackIndex], index: fallbackIndex }
  return { value: '', index: -1 }
}

function parseEntryHeadingLine(line, sectionType) {
  const rawPlain = stripInlineMarkers(normalizeCompatValue(line.plain)).trim()
  let rawFormatted = String(line.formatted || rawPlain).trim()
  const date = parseDateRange(rawPlain)
  let cells = lineColumns(line)
    .map((c) => ({ ...c, plain: cleanFieldValue(c.plain), formatted: c.formatted }))
    .filter((c) => c.plain)
  // 若没有多列结构且没有竖线，用原文本做单段（含日期时先去掉日期）
  if (cells.length <= 1) {
    const raw = stripBulletMarkerText(rawPlain)
    let rest = raw
    if (date) rest = rest.replace(date.raw, ' ').replace(/\s+/g, ' ').trim()
    const pipeSegs = rest.split(/[|｜]/).map((s) => s.trim()).filter(Boolean)
    if (pipeSegs.length > 1) cells = pipeSegs.map((s) => ({ plain: s, formatted: s }))
    else if (rest) {
      const spaceSegs = rest.split(/\s+/).map((s) => s.trim()).filter(Boolean)
      if (spaceSegs.length >= 2 && spaceSegs.every((s) => s.length <= 30)) {
        cells = spaceSegs.map((s) => ({ plain: s, formatted: s }))
      } else {
        cells = [{ plain: rest, formatted: rest }]
      }
    } else cells = []
  }
  // 从各列中移除日期范围（若日期与其它内容混在同一列）
  const cleanedCells = []
  for (const cell of cells) {
    const p = cleanFieldValue(cell.plain)
    if (!p) continue
    const d = parseDateRange(p)
    if (d) {
      const rest = p.replace(d.raw, ' ').replace(/\s+/g, ' ').trim()
      if (rest) cleanedCells.push({ plain: rest, formatted: cell.formatted })
    } else if (date && p === date.raw) {
      // 纯日期列，跳过
    } else {
      cleanedCells.push({ plain: p, formatted: cell.formatted })
    }
  }
  const plains = cleanedCells.map((c) => c.plain).filter(Boolean)
  let org = ''
  let role = ''
  let title = ''
  const take = (re, fallback = 0) => {
    const res = pickCell(plains, re, Math.min(fallback, Math.max(0, plains.length - 1)))
    if (res.index >= 0) plains.splice(res.index, 1)
    return res.value
  }
  if (sectionType === 'education') {
    org = take(SCHOOL_RE, 0)
    role = take(DEGREE_RE, 0)
    const rest = plains.splice(0).join(' · ')
    title = rest
    if (!role && title && DEGREE_RE.test(title)) {
      const m = title.match(DEGREE_RE)
      role = m[0]
      title = title.replace(DEGREE_RE, '').replace(/^[·\s-]+|[·\s-]+$/g, '').trim()
    }
    if (!title && role) title = ''
  } else if (sectionType === 'project') {
    title = take(ORG_RE, 0) || ''
    if (!title) {
      // 项目名通常在最前；上面按 ORG 找失败时取剩余列表第一项
      title = plains.shift() || ''
    }
    role = pickCell(plains, ROLE_RE, 0).value || ''
    const roleIdx = plains.findIndex((p) => p === role)
    if (roleIdx >= 0) plains.splice(roleIdx, 1)
    org = plains.splice(0).join(' · ')
  } else if (sectionType === 'custom') {
    // 自定义经历型章节：按常见「日期 | 组织/学校 | 角色/活动」或「日期 | 名称 | 角色」还原
    if (plains.length) {
      const first = plains[0]
      if (SCHOOL_RE.test(first) || ORG_RE.test(first)) {
        org = plains.shift() || ''
        const rolePick = pickCell(plains, ROLE_RE, 0)
        role = rolePick.value
        if (rolePick.index >= 0) plains.splice(rolePick.index, 1)
        if (plains.length) title = plains.splice(0).join(' · ')
        if (!role && title && ROLE_RE.test(title)) {
          role = title
          title = ''
        }
      } else {
        title = plains.shift() || ''
        const rolePick = pickCell(plains, ROLE_RE, 0)
        role = rolePick.value
        if (rolePick.index >= 0) plains.splice(rolePick.index, 1)
        if (plains.length) org = plains.splice(0).join(' · ')
      }
    }
  } else {
    // experience 章节
    org = take(ORG_RE, 0)
    role = take(ROLE_RE, 0)
    const extras = plains.splice(0)
    if (extras.length) title = extras.join(' · ')
    if (org && !role && extras.length) role = extras.shift()
    if (title && extras.length) title = [title, ...extras].join(' · ')
  }
  if (!org && !role && !title) {
    // 保留原文，不静默丢弃
    title = cleanFieldValue(stripBulletMarkerText(rawPlain).replace(date ? date.raw : '', '').trim()) || cleanFieldValue(rawPlain)
  }
  if (!title && role) title = role
  return {
    org: cleanFieldValue(org),
    role: cleanFieldValue(role),
    title: cleanFieldValue(title),
    start: date ? date.start : '',
    end: date ? date.end : '',
    dateDash: date ? (date.dash || '') : '',
    rawPlain
  }
}

function parseEntriesFromSection(section, options = {}) {
  const sectionType = section.type
  const warnings = options.warnings || []
  const lines = section.lines || []
  const layoutMode = Boolean(options.layoutMode)
  if (!lines.length) return { items: [], orphans: [] }
  const entries = []
  const headingCandidates = []
  for (let i = 0; i < lines.length; i += 1) {
    if (lineIsEntryHeading(lines[i], sectionType)) headingCandidates.push(i)
  }
  if (!headingCandidates.length) return { items: [], orphans: lines.slice() }
  const orphanLines = lines.slice(0, headingCandidates[0])
  for (let h = 0; h < headingCandidates.length; h += 1) {
    const start = headingCandidates[h]
    const end = h + 1 < headingCandidates.length ? headingCandidates[h + 1] : lines.length
    const headingLine = lines[start]
    const bodyLines = lines.slice(start + 1, end)
    const parsed = parseEntryHeadingLine(headingLine, sectionType)
    const blocks = groupBlocks(bodyLines, { layoutMode })
    const bullets = blocks.map((b) => b.formatted).filter((s) => stripInlineMarkers(s).trim())
    entries.push({
      id: '',
      type: sectionType === 'custom' ? 'experience' : sectionType,
      title: parsed.title || '',
      org: parsed.org || '',
      role: parsed.role || '',
      start: parsed.start || '',
      end: parsed.end || '',
      ...(parsed.dateDash ? { dateDash: parsed.dateDash } : {}),
      bullets,
      tags: []
    })
  }
  let orphanBlocks = []
  if (orphanLines.length) {
    orphanBlocks = groupBlocks(orphanLines, { layoutMode })
    const orphanBullets = orphanBlocks.map((b) => b.formatted).filter((s) => stripInlineMarkers(s).trim())
    if (orphanBullets.length) {
      if (entries.length) entries[0].bullets = [...orphanBullets, ...entries[0].bullets]
      warnings.push(`章节「${section.title}」的条目起始行前存在未识别归属的正文，已保留在首条中，请核对。`)
    }
  }
  // 正文换行/空行兜底；确保没有任何正文行被静默丢弃
  const consumed = new Set()
  for (const entry of entries) {
    for (const b of entry.bullets) consumed.add(b)
  }
  return { items: entries, orphans: orphanBlocks.map((b) => ({ formatted: b.formatted, plain: b.plain })) }
}

function skillTokensFromContent(content) {
  const plain = stripInlineMarkers(normalizeCompatValue(content || '')).trim()
  if (!plain) return []
  const chunks = plain
    .split(/[、,，;；|｜]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  return chunks.length ? chunks : [plain]
}

function appendSkillContinuation(prev, next) {
  const a = String(prev || '').trim()
  const b = String(next || '').trim()
  if (!a) return b
  if (!b) return a
  if (/[、，,;；|｜\s]$/.test(a) || /^[、，,;；|｜]/.test(b)) return a + b
  return `${a} ${b}`
}

// 保留原稿技能小标题行（粗体小标题 + 正文），例如「[[b:AI技术与应用]] LLM、Prompt/Workflow…」
function parseSkillLinesFromSection(section) {
  const lines = section.lines || []
  const out = []
  let current = null
  for (const line of lines) {
    const rawPlain = stripInlineMarkers(normalizeCompatValue(line.plain || '')).trim()
    if (!rawPlain) continue
    let rawFormatted = normalizeCompatValue(String(line.formatted || line.plain || '')).trim().replace(/^[-*•·●▪◦◆■□➢➤✓✔]\s*/, '')
    // 1) 行首粗体/粗体下划线标记作为小标题
    const bold = rawFormatted.match(/^\[\[(?:b:|bu:)([\s\S]+?)\]\]\s*([\s\S]*)$/)
    if (bold) {
      const label = cleanFieldValue(normalizeCompatValue(bold[1]))
      let content = normalizeCompatValue(bold[2]).trim().replace(/^[：:]\s*/, '').trim()
      if (label || content) {
        current = { label, content }
        out.push(current)
        continue
      }
    }
    // 2) 普通文本里的「小标题：正文」（扁平技能如「技能：React、Vue」除外）
    const plainNoBullet = stripBulletMarkerText(rawPlain)
    const colon = plainNoBullet.match(/^([^：:]{1,24})[：:]\s*(.+)$/)
    if (colon) {
      const label = cleanFieldValue(colon[1])
      if (label && !/^(?:技能|专业技能|技能特长|技术栈|个人技能|skills?)$/i.test(label)) {
        current = { label, content: colon[2].trim() }
        out.push(current)
        continue
      }
    }
    // 3) 版面折行：上一技能行延续（纯文本项目符号行不并入上一行）
    if (current && !/^[-*•·●▪◦◆■□➢➤✓✔]/.test(rawPlain)) {
      current.content = appendSkillContinuation(current.content, stripBulletMarkerText(rawPlain))
    }
  }
  return out.filter((line) => line.label || line.content)
}

function parseSkillsFromSection(section) {
  const lines = section.lines || []
  const out = []
  for (const line of lines) {
    const plain = stripInlineMarkers(normalizeCompatValue(line.plain || '')).trim()
    if (!plain) continue
    let rest = stripBulletMarkerText(plain)
    // 去掉行内「标签：」前缀（如 专业技能：...），但保留技能内容
    const colon = rest.match(/^([^：:]{1,12})[：:]\s*(.+)$/)
    if (colon && /(技能|能力|技术|tools?|skills?)/i.test(colon[1])) rest = colon[2].trim()
    const chunks = rest
      .split(/[、,，;；|｜]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (chunks.length) out.push(...chunks)
    else if (rest) out.push(rest)
  }
  const seen = new Set()
  const unique = []
  for (const item of out) {
    const s = String(item || '').replace(/\s+/g, ' ').trim()
    if (!s) continue
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(s)
    if (unique.length >= 120) break
  }
  return unique
}

function parseHeaderFromLines(headerLines) {
  const basic = emptyBasic()
  const customFields = []
  const summaryLines = []
  const warnings = []
  const residuals = []
  const bodyResiduals = []
  const segmentsForLine = (line) => {
    const cols = lineColumns(line)
    if (cols.length > 1) return cols.map((c) => ({ plain: c.plain, formatted: c.formatted, line }))
    const plain = stripInlineMarkers(line.plain).trim()
    // 单列行里可能同时有职位和联系方式：按标签切分后做处理
    return [{ plain, formatted: String(line.formatted || line.plain || '').trim(), line }]
  }
  const addPair = (pair, line) => {
    const field = mapHeaderField(pair.label)
    const rawVal = cleanFieldValue(pair.value)
    const rawOriginal = normalizeCompatValue(pair.value).trim()
    if (!rawVal && !rawOriginal) return
    if (field === 'summary') {
      summaryLines.push(rawOriginal)
      return
    }
    if (field === 'phone') {
      let phoneVal = extractPhone(rawVal)
      let emailFromPhone = ''
      if (!phoneVal && rawVal) phoneVal = rawVal
      if (/@/.test(rawVal)) {
        emailFromPhone = extractEmail(rawVal)
        if (emailFromPhone) warnings.push('页头电话与邮箱粘连，已拆分为独立字段，请核对。')
      }
      if (phoneVal && rawVal && extractEmail(rawVal) && extractPhone(rawVal) && extractPhone(rawVal) !== rawVal) {
        warnings.push('页头电话字段包含额外文字，已保留电话并拆分关联信息，请核对。')
      }
      if (!basic.phone && phoneVal) basic.phone = phoneVal
      if (emailFromPhone && !basic.email) basic.email = emailFromPhone
      return
    }
    if (field === 'email') {
      let emailVal = extractEmail(rawVal) || rawVal
      let phoneFromEmail = ''
      if (!extractEmail(rawVal) && extractPhone(rawVal)) {
        phoneFromEmail = extractPhone(rawVal)
        warnings.push('页头邮箱与电话粘连，已拆分为独立字段，请核对。')
      }
      if (!basic.email && emailVal) basic.email = emailVal
      if (phoneFromEmail && !basic.phone) basic.phone = phoneFromEmail
      return
    }
    if (field) {
      if (!basic[field]) basic[field] = rawVal
      return
    }
    if (pair.label && rawVal) customFields.push({ label: cleanFieldValue(pair.label), value: rawVal })
    void line
  }

  for (const line of headerLines) {
    if (!line || !String(line.plain || line.formatted || '').trim()) continue
    for (const seg of segmentsForLine(line)) {
      const { pairs, residual } = parseLabelValuePairs(seg.plain)
      for (const pair of pairs) addPair(pair, line)
      if (residual) residuals.push({ text: residual, line, segment: seg })
    }
  }

  // 若整行合并了多个标签但没有被解析（例如缺少冒号分隔），从原文提取联系方式
  const allHeaderPlain = headerLines.map((l) => stripInlineMarkers(l.plain)).join('\n')
  if (!basic.phone) {
    const p = extractPhone(allHeaderPlain)
    if (p) basic.phone = p
  }
  if (!basic.email) {
    const e = extractEmail(allHeaderPlain)
    if (e) basic.email = e
  }

  // 姓名：优先标签，其次字号最大的短行；再退化为第一个短文本行
  if (!basic.name) {
    const lineList = headerLines.filter((l) => l && String(l.plain || '').trim())
    const candidates = lineList.map((l) => ({
      line: l,
      text: cleanFieldValue(l.plain),
      plainText: stripInlineMarkers(l.plain).trim()
    })).filter((c) => c.plainText && c.plainText.length <= 30
      && !/@/.test(c.plainText)
      && !/[：:]/.test(c.plainText)
      && !DATE_RANGE_RE.test(c.plainText)
      && !/^(个人情况|基本信息|个人信息|个人资料)$/.test(normalizeKey(c.plainText)))
    if (candidates.length) {
      const maxFont = Math.max(...candidates.map((c) => Number(c.line.maxFontSize) || 0))
      const best = (maxFont > 0 ? candidates.find((c) => Number(c.line.maxFontSize) === maxFont) : candidates[0])
        || candidates[0]
      if (best && /^[\u4e00-\u9fa5A-Za-z·.\- ]{2,30}$/.test(best.plainText)) {
        basic.name = best.plainText.replace(/\s+/g, ' ').trim()
      }
    }
  }

  // 职位/方向：优先标签，其次剩余的短文本（非联系方式、非姓名）
  if (!basic.title) {
    const candidates = residuals.map((r) => ({
      ...r,
      text: cleanFieldValue(r.text)
    })).filter((r) => r.text && r.text.length <= 60 && !/@/.test(r.text) && !DATE_RANGE_RE.test(r.text)
      && !extractPhone(r.text)
      && r.text !== basic.name)
    if (candidates.length) basic.title = candidates[0].text
  }
  if (!basic.title) {
    // 某些 PDF 把职位放在姓名下一行的独立列中（未被标签解析残留）
    const sorted = [...headerLines].filter((l) => l && String(l.plain || '').trim() && cleanFieldValue(l.plain) !== basic.name)
    for (const l of sorted) {
      const text = cleanFieldValue(l.plain)
      if (!text || text.length > 40 || /@/.test(text) || /[：:]/.test(text) || DATE_RANGE_RE.test(text) || extractPhone(text)) continue
      if (text === basic.name) continue
      basic.title = text
      break
    }
  }

  // 页头仍有未识别文本：短字段保留为自定义信息，较长/句段文本保留为未归类正文，不静默丢弃
  if (residuals.length) {
    for (const r of residuals) {
      const text = cleanFieldValue(r.text)
      if (!text) continue
      if (text === basic.name || text === basic.title) continue
      if (extractPhone(text) || extractEmail(text)) continue
      const key = normalizeKey(text)
      if (key && (SECTION_HEADING_ALIASES.has(key) || TOPIC_HEADING_RE.test(text) && text.length <= 16)) continue
      const rawPlain = String(r.segment && r.segment.plain ? r.segment.plain : r.text).trim()
      const looksBody = text.length >= 36 || DATE_RANGE_RE.test(text) || BULLET_MARKER_RE.test(rawPlain) || /[。！？；;]/.test(text)
      if (looksBody) {
        bodyResiduals.push({ plain: text, formatted: String(r.segment && r.segment.formatted ? r.segment.formatted : r.text).trim() || text })
        continue
      }
      const existing = customFields.find((f) => f.value === text)
      if (!existing) {
        customFields.push({ label: '页头信息', value: text })
        warnings.push('页头存在未归类文本，已保留为自定义信息，请核对。')
      }
    }
  }
  // 标题不应与姓名重复
  if (basic.title === basic.name) basic.title = ''
  return { basic, customFields, summaryLines, warnings, bodyResiduals }
}

function cleanSectionTitleForDisplay(title) {
  return stripHeadingDecoration(stripInlineMarkers(normalizeCompatValue(title))).replace(/\s+/g, ' ').trim()
}

function sanitizeSummaryLines(lines, sectionTitles, warnings) {
  const knownTitles = new Set()
  for (const t of Object.values(DEFAULT_SECTION_TITLES)) knownTitles.add(compactHeadingKey(t))
  for (const t of Object.values(sectionTitles || {})) knownTitles.add(compactHeadingKey(t))
  const out = []
  for (const raw of lines) {
    const text = String(raw || '').trim()
    if (!text) continue
    const key = compactHeadingKey(stripInlineMarkers(text))
    if (key && (SECTION_HEADING_ALIASES.has(key) || knownTitles.has(key))) {
      warnings.push(`摘要中混入章节标题「${stripInlineMarkers(text).trim()}」，已移出摘要并保留对应章节，请核对。`)
      continue
    }
    out.push(text)
  }
  return out
}

function repairContactFields(profile, warnings) {
  const basic = profile.basic
  if (basic.phone && /@/.test(basic.phone)) {
    const email = extractEmail(basic.phone)
    const phone = extractPhone(basic.phone)
    if (phone) basic.phone = phone
    if (email && !basic.email) basic.email = email
    warnings.push('电话字段中检测到邮箱，已拆分保留，请核对。')
  }
  if (basic.email && !extractEmail(basic.email)) {
    const email = extractEmail(basic.email)
    const phone = extractPhone(basic.email)
    if (email) basic.email = email
    if (phone && !basic.phone) basic.phone = phone
    if (email || phone) warnings.push('邮箱字段格式异常，已拆分其中的联系方式，请核对。')
  }
  if (basic.phone && basic.email && basic.phone === basic.email) {
    basic.phone = extractPhone(basic.phone) || ''
    warnings.push('电话与邮箱字段重复，已按号码拆分，请核对。')
  }
}

export function parseResumeLocal(input = {}) {
  const rawText = typeof input.text === 'string' ? input.text : ''
  const layout = input.layout && typeof input.layout === 'object' && Array.isArray(input.layout.lines) ? input.layout : null
  if (!rawText.trim() && !layout) return { profile: normalizeContentLocal({}), warnings: [] }
  const rawLines = layout ? layout.lines : textToLineObjects(rawText)
  const warnings = []
  const bodyFontSize = estimateBodyFontSize(rawLines)
  const allLines = []
  let current = { type: 'preamble', title: '', lines: [] }
  const sections = []
  const headerLines = []

  const pushSection = (sec) => {
    if (!sec) return
    const existing = sections.find((s) => s.type === sec.type && (sec.type !== 'custom' || normalizeKey(s.title) === normalizeKey(sec.title)))
    if (existing) {
      existing.lines.push(...sec.lines)
      return existing
    }
    sections.push(sec)
    return sec
  }

  let sawKnownHeading = false
  let sawAnyContentLine = false
  for (const line of rawLines) {
    const lineHasText = Boolean(String(line.plain || line.formatted || '').trim())
    const heading = detectSectionHeading(line, bodyFontSize, { suppressCustom: !sawKnownHeading && !sawAnyContentLine })
    if (heading) {
      if (heading.known) sawKnownHeading = true
      if (current.type === 'preamble') headerLines.push(...current.lines)
      else if (current.type === 'basic') headerLines.push(...current.lines)
      if (heading.type === 'basic') {
        current = { type: 'basic', title: heading.title, lines: [] }
      } else {
        const sec = pushSection({ type: heading.type, title: cleanSectionTitleForDisplay(heading.title), lines: [] })
        current = sec
      }
      continue
    }
    if (lineHasText) sawAnyContentLine = true
    current.lines.push(line)
    allLines.push(line)
  }
  if (current.type === 'preamble') headerLines.push(...current.lines)
  else if (current.type === 'basic') headerLines.push(...current.lines)
  // 如果自定义章节被合并进已有 section，需要确保 current 指向它；上面的 pushSection 处理常规情况

  // 处理重复标题：若 pushSection 返回已存在 section，current.lines 已指向它
  const headerInfo = parseHeaderFromLines(headerLines)
  const basic = { ...emptyBasic(), ...headerInfo.basic }
  // 如果标题/姓名为空但原始页头只有一个短行，保持为空不编造

  const profileSections = sections.filter((s) => s.type !== 'basic')
  let summaryLines = []
  let skills = []
  let skillLines = []
  let skillsFoundSection = false
  const items = []
  const customSections = []
  const sectionOrder = []
  const sectionTitles = {}
  const customCounter = { n: 0 }

  if (Array.isArray(headerInfo.bodyResiduals) && headerInfo.bodyResiduals.length) {
    const fallbackBlocks = groupBlocks(headerInfo.bodyResiduals.map((r, idx) => ({
      page: 1,
      y: -idx,
      x0: 0,
      x1: Math.max(1, r.plain.length),
      maxFontSize: 10,
      plain: r.plain,
      formatted: r.formatted,
      columns: [{ index: 0, plain: r.plain, formatted: r.formatted }],
      allBold: false,
      firstBold: false
    })), { layoutMode: false })
    const fallbackLines = fallbackBlocks.map((b) => b.formatted).filter((line) => stripInlineMarkers(line).trim())
    if (fallbackLines.length) {
      customCounter.n += 1
      const fallbackId = `sec_${customCounter.n}`
      customSections.push({ id: fallbackId, title: '未归类正文', kind: 'lines', lines: fallbackLines, items: [] })
      sectionOrder.push(fallbackId)
      warnings.push('检测到未识别章节归属的正文，已保留为自定义章节「未归类正文」，请核对后调整章节。')
    }
  }

  if (headerInfo.summaryLines.length) summaryLines.push(...headerInfo.summaryLines)

  for (const sec of profileSections) {
    if (sec.type === 'summary') {
      const blocks = groupBlocks(sec.lines, { layoutMode: Boolean(layout) })
      const lines = blocks.map((b) => b.formatted).filter((s) => stripInlineMarkers(s).trim())
      if (lines.length) summaryLines.push(...lines)
      else warnings.push(`章节「${sec.title}」未识别到正文，已跳过空模块，请核对。`)
      if (!sectionOrder.includes('summary')) sectionOrder.push('summary')
      if (sec.title) sectionTitles.summary = sec.title
    } else if (sec.type === 'skills') {
      skillsFoundSection = true
      const parsedSkillLines = parseSkillLinesFromSection(sec)
      if (parsedSkillLines.length) {
        skillLines.push(...parsedSkillLines)
        const tokens = []
        for (const line of parsedSkillLines) tokens.push(...skillTokensFromContent(line.content))
        const seen = new Set()
        for (const token of tokens) {
          const s = String(token || '').replace(/\s+/g, ' ').trim()
          if (!s) continue
          const key = s.toLowerCase()
          if (seen.has(key)) continue
          seen.add(key)
          skills.push(s)
          if (skills.length >= 120) break
        }
      } else {
        const parsedSkills = parseSkillsFromSection(sec)
        if (parsedSkills.length) skills.push(...parsedSkills)
      }
      if (!skills.length) warnings.push(`章节「${sec.title}」未识别到技能内容，已跳过空模块，请核对。`)
      if (!sectionOrder.includes('skills')) sectionOrder.push('skills')
      if (sec.title) sectionTitles.skills = sec.title
    } else if (sec.type === 'experience' || sec.type === 'project' || sec.type === 'education') {
      const parsed = parseEntriesFromSection(sec, { layoutMode: Boolean(layout), warnings })
      if (parsed.items.length) {
        items.push(...parsed.items)
      } else if (sec.lines.length) {
        const blocks = groupBlocks(sec.lines, { layoutMode: Boolean(layout) })
        const bullets = blocks.map((b) => b.formatted).filter((s) => stripInlineMarkers(s).trim())
        if (bullets.length) {
          items.push({
            id: '', type: sec.type, title: '', org: '', role: '', start: '', end: '', bullets, tags: []
          })
          warnings.push(`章节「${sec.title}」未识别到明确条目标题，已按要点保留，请核对。`)
        } else {
          warnings.push(`章节「${sec.title}」未识别到正文，已跳过空模块，请核对。`)
        }
      } else {
        warnings.push(`章节「${sec.title}」未识别到正文，已跳过空模块，请核对。`)
      }
      if (!sectionOrder.includes(sec.type)) sectionOrder.push(sec.type)
      if (sec.title) sectionTitles[sec.type] = sec.title
    } else if (sec.type === 'custom') {
      customCounter.n += 1
      const customId = `sec_${customCounter.n}`
      const headingCandidates = sec.lines.filter((l) => lineIsEntryHeading(l, 'custom'))
      if (headingCandidates.length) {
        const parsed = parseEntriesFromSection(sec, { layoutMode: Boolean(layout), warnings, custom: true })
        const customItems = parsed.items.map((it) => ({
          id: '',
          title: it.title || '',
          org: it.org || '',
          role: it.role || '',
          start: it.start || '',
          end: it.end || '',
          ...(it.dateDash ? { dateDash: it.dateDash } : {}),
          bullets: it.bullets || [],
          tags: it.tags || []
        }))
        customSections.push({ id: customId, title: sec.title || '自定义章节', kind: 'entries', lines: [], items: customItems })
        if (!customItems.length) warnings.push(`章节「${sec.title}」未识别到正文，已跳过空模块，请核对。`)
      } else {
        const blocks = groupBlocks(sec.lines, { layoutMode: Boolean(layout) })
        const lines = blocks.map((b) => b.formatted).filter((s) => stripInlineMarkers(s).trim())
        customSections.push({ id: customId, title: sec.title || '自定义章节', kind: 'lines', lines, items: [] })
        if (!lines.length) warnings.push(`章节「${sec.title}」未识别到正文，已跳过空模块，请核对。`)
      }
      sectionOrder.push(customId)
    }
  }

  if (!skillsFoundSection && !skills.length) {
    const searchText = stripInlineMarkers(normalizeCompatValue(layout ? layout.text || rawText : rawText))
    const fallback = typeof input.extractSkills === 'function' ? input.extractSkills(searchText) : extractSkillsLite(searchText)
    if (fallback.length) {
      skills = fallback
      warnings.push('未识别到专业技能章节，已从原文提取关键词作为技能，请核对。')
    }
  }
  skills = skills.map((s) => stripInlineMarkers(s).trim()).filter(Boolean)
  const dedupedSkills = []
  const seenSkills = new Set()
  for (const s of skills) {
    const key = s.toLowerCase()
    if (seenSkills.has(key)) continue
    seenSkills.add(key)
    dedupedSkills.push(s)
    if (dedupedSkills.length >= 120) break
  }
  skills = dedupedSkills

  summaryLines = sanitizeSummaryLines(summaryLines, sectionTitles, warnings)
  const dedupedSummary = []
  const seenSummary = new Set()
  for (const line of summaryLines) {
    const key = line.trim()
    if (!key || seenSummary.has(key)) continue
    seenSummary.add(key)
    dedupedSummary.push(key)
  }

  const order = normalizeSectionOrder(sectionOrder, customSections)
  const titles = normalizeSectionTitles(sectionTitles, customSections)
  const stableId = (prefix, seed, index) => {
    let hash = 2166136261
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i)
      hash = Math.imul(hash, 16777619)
    }
    return `${prefix}_${(hash >>> 0).toString(36)}`
  }
  items.forEach((item, index) => {
    const seed = `${item.type}|${item.org}|${item.title}|${item.role}|${item.start}|${item.end}|${item.bullets.join('\n')}|${index}`
    item.id = stableId('item', seed, index)
  })
  customSections.forEach((sec, secIndex) => {
    if (sec.kind === 'entries') {
      sec.items.forEach((item, index) => {
        const seed = `${sec.id}|${item.title}|${item.org}|${item.role}|${item.start}|${item.end}|${item.bullets.join('\n')}|${secIndex}|${index}`
        item.id = stableId('citem', seed, index)
      })
    }
  })
  let profile = normalizeContentLocal({
    basic: { ...basic, summary: dedupedSummary.join('\n') },
    customFields: headerInfo.customFields,
    skills,
    skillLines,
    items,
    sectionOrder: order,
    sectionTitles: titles,
    customSections: normalizeCustomSections(customSections)
  })
  cleanImportedProfileSpacing(profile)
  const postWarnings = []
  repairContactFields(profile, postWarnings)
  // 再次过滤摘要（避免 normalize 后混入标题）并保留告警
  const cleanedSummary = sanitizeSummaryLines(profile.basic.summary.split('\n'), titles, postWarnings)
  profile.basic.summary = cleanedSummary.join('\n')
  const allWarnings = Array.from(new Set([...warnings, ...headerInfo.warnings, ...postWarnings])).filter(Boolean)
  if (hasResumeContent(profile)) profile.layout = autoFitLayoutForProfile(profile)
  return { profile, warnings: allWarnings }
}

export default { parseResumeLocal, restoreMediaFields }

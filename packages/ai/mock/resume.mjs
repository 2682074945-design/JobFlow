// 简历相关 mock AI：确定性、中文、与输入相关，且严格遵守“不编造事实”
import {
  normalizeContent,
  normalizeItem,
  emptyBasic
} from '../../shared/model.mjs'
import {
  cloneContent,
  profileToSearchText,
  textIncludesKeyword,
  extractKeywordsFromText,
  dedupeStrings,
  ensureSentence
} from '../../resume/rules.mjs'

// ---------------- resume.structure ----------------

const HEADER_PATTERNS = [
  { type: 'education', re: /^(教育背景|教育经历|教育信息|学历背景|教育)$/i },
  { type: 'experience', re: /^(工作经历|工作经验|实习经历|实习经验|工作与实习经历|职业经历|工作经历与实习|experience|work\s*experience)$/i },
  { type: 'project', re: /^(项目经历|项目经验|项目实践|项目经验与作品|projects?|project\s*experience)$/i },
  { type: 'skills', re: /^(专业技能|技能特长|技能清单|技能|技术栈|个人技能|skills?)$/i },
  { type: 'summary', re: /^(自我评价|个人简介|个人总结|个人优势|自我介绍|个人概述|关于我|summary)$/i },
  { type: 'experience', re: /^(校园经历|学生工作|社团经历|实践经历|志愿经历|社会实践)$/i },
  { type: 'ignore', re: /^(获奖经历|荣誉奖项|获奖情况|证书|资格证书|语言能力|兴趣爱好|其他信息|其他)$/i }
]

function cleanLine(line) {
  return String(line || '').replace(/\r/g, '').replace(/\t/g, ' ').trim()
}

function stripDeco(line) {
  return cleanLine(line)
    .replace(/^[#>*\-+\s]+/, '')
    .replace(/^[【\[（(]\s*/, '')
    .replace(/\s*[】\]）)]$/, '')
    .replace(/[：:]\s*$/, '')
    .trim()
}

function detectHeader(line) {
  const t = stripDeco(line)
  if (!t || t.length > 16) return null
  if (DATE_RANGE_RE.test(t)) return null
  for (const { type, re } of HEADER_PATTERNS) {
    if (re.test(t)) return type
  }
  // 形如「一、教育背景」「二、工作经历」
  const noNum = t.replace(/^[一二三四五六七八九十0-9]+[、.．)）]\s*/, '')
  if (noNum !== t) {
    for (const { type, re } of HEADER_PATTERNS) {
      if (re.test(noNum)) return type
    }
  }
  return null
}

const DATE_RANGE_RE = /((?:19|20)\d{2}\s*(?:[.\-/年]\s*\d{1,2}\s*月?)?)\s*(?:[-–—~～至到]+)\s*((?:19|20)\d{2}\s*(?:[.\-/年]\s*\d{1,2}\s*月?)?|至今|现在|目前|present|now)/i

function parseDateRange(line) {
  const m = String(line || '').match(DATE_RANGE_RE)
  if (!m) return null
  const norm = (raw) => {
    const s = String(raw || '').trim()
    if (/^(至今|现在|目前|present|now)$/i.test(s)) return '至今'
    const ym = s.match(/((?:19|20)\d{2})\s*[.\-/年]?\s*(\d{1,2})?/)
    if (!ym) return s
    if (ym[2]) return `${ym[1]}.${String(ym[2]).padStart(2, '0')}`
    return ym[1]
  }
  const start = norm(m[1])
  const end = norm(m[2])
  return { start, end, raw: m[0], index: m.index }
}

function stripBulletMarker(line) {
  return cleanLine(line)
    .replace(/^(?:[-*•·●▪◦◆■□➢➤✓✔]+\s*)+/, '')
    .replace(/^\d{1,2}\s*[、)）]\s*/, '')
    .replace(/^\d{1,2}\.\s+/, '')
    .trim()
}

function extractBasic(text) {
  const basic = emptyBasic()
  const lines = text.split('\n').map(cleanLine).filter(Boolean)

  const findValue = (re) => {
    for (const line of lines) {
      const m = line.match(re)
      if (m && m[1]) {
        const v = m[1].split(/[|｜]/)[0].trim().replace(/[。；;]+$/, '')
        if (v) return v
      }
    }
    return ''
  }

  // 邮箱 / 电话
  const emailMatch = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
  if (emailMatch) basic.email = emailMatch[0]
  const phoneMatch = text.match(/(?:\+?86[-\s]?)?(1[3-9]\d)[-\s]?(\d{4})[-\s]?(\d{4})/)
  if (phoneMatch) basic.phone = `${phoneMatch[1]}${phoneMatch[2]}${phoneMatch[3]}`

  basic.name = findValue(/(?:姓\s*名|名字|Name)\s*[:：]\s*([^\n|｜]{1,30})/i)
  if (!basic.name) {
    for (const line of lines.slice(0, 4)) {
      const t = stripDeco(line)
      if (!t || t.length > 20) continue
      if (/[@\d]|简历|resume|求职|应聘|电话|邮箱|邮箱|年龄|性别/i.test(t)) continue
      if (detectHeader(line)) continue
      if (/^[\u4e00-\u9fa5]{2,6}$/.test(t) || /^[A-Za-z][A-Za-z .'-]{1,24}$/.test(t)) {
        basic.name = t
        break
      }
    }
  }
  if (!basic.name) basic.name = ''

  basic.title = findValue(/(?:求职意向|意向岗位|目标岗位|应聘岗位|应聘职位|期望岗位|期望职位|求职岗位|求职方向|目标职位)\s*[:：]\s*([^\n|｜]{1,40})/)
  if (!basic.title) {
    const m = text.match(/(?:求职意向|目标岗位|应聘岗位|期望职位|求职方向)[：:\s]+([^\n|｜]{2,30})/)
    if (m) basic.title = m[1].trim()
  }
  basic.location = findValue(/(?:现居地?|居住地|所在城市|所在地|所在地区|城市|地址)\s*[:：]\s*([^\n|｜]{1,30})/)
  if (!basic.location) basic.location = ''
  return basic
}

function parseSkillsBlock(lines) {
  const raw = []
  for (const line of lines) {
    const t = stripBulletMarker(line)
    if (!t) continue
    raw.push(t)
  }
  const joined = raw.join('；')
  const chunks = joined
    .split(/[,，、;；|｜/]+/)
    .map((s) => s.trim())
    .map((s) => {
      // 「前端：React」→ 取冒号后的内容
      const colon = s.match(/^[^：:]{1,10}[：:]\s*(.+)$/)
      return colon ? colon[1].trim() : s
    })
    .map((s) => s.replace(/^(熟练掌握|熟练使用|熟练运用|熟悉|了解|掌握|精通|会用|使用|擅长)\s*/i, '').trim())
    .filter((s) => s && s.length <= 30 && !/[。！？]/.test(s))
  return dedupeStrings(chunks).slice(0, 40)
}

function looksLikeActionLine(line) {
  const t = stripBulletMarker(line)
  return /^(负责|参与|主导|完成|推动|优化|设计|开发|实现|搭建|维护|编写|协助|独立|主导|制定|策划|运营|管理|获得|获|荣获|带领|跟进|分析|研究|测试|发布|上线|对接|配合|撰写|整理|组织|支持|提升|降低|改善)/.test(t)
}

function isEntryStart(line, sectionType) {
  const raw = cleanLine(line)
  if (!raw) return false
  const t = stripBulletMarker(raw)
  const hasBulletMarker = /^[-*•·●▪◦◆■□➢➤✓✔]/.test(raw) || /^\d{1,2}\s*[、)）]/.test(raw)
  if (hasBulletMarker) return false
  if (t.length > 80) return false
  if (DATE_RANGE_RE.test(raw) && !looksLikeActionLine(raw)) return true
  if (sectionType === 'education') {
    if (/大学|学院|学校|中学|University|College|Institute|School/i.test(t) && t.length <= 50 && !looksLikeActionLine(raw)) return true
  }
  if (sectionType === 'experience') {
    if (/公司|集团|银行|医院|研究院|研究所|实验室|工作室|有限|Inc\.?|Ltd\.?|LLC|科技|网络|信息|传媒|咨询|教育科技|电子商务|工作室/i.test(t)
      && t.length <= 50 && !looksLikeActionLine(raw)
      && (/[|｜]/.test(t) || /[:：]/.test(t) || /实习|工程师|经理|助理|专员|顾问|设计师|开发|运营|总监|主管|负责人|研究员|分析师/.test(t) || t.length <= 24)) {
      return true
    }
    if (/[|｜]/.test(t) && t.split(/[|｜]/).length >= 2 && !looksLikeActionLine(raw) && raw.match(/\|/)) return true
  }
  if (sectionType === 'project') {
    if (/^(项目名称|项目|Project)\s*[:：]/i.test(t)) return true
    if (/[|｜]/.test(t) && !looksLikeActionLine(raw)) {
      const segs = t.split(/[|｜]/).map((s) => s.trim()).filter(Boolean)
      if (segs.length >= 2 && segs[0].length <= 40) return true
    }
  }
  return false
}

function splitSegments(line) {
  const t = cleanLine(line)
    .replace(DATE_RANGE_RE, ' ')
    .replace(/^[#>*\-+\s]+/, '')
    .replace(/[【】\[\]]/g, ' ')
    .trim()
  let segs = t.split(/[|｜]/).map((s) => s.trim()).filter(Boolean)
  if (segs.length <= 1) {
    const bySpace = t.split(/\s{1,}/).map((s) => s.trim()).filter(Boolean)
    if (bySpace.length >= 2 && bySpace.every((s) => s.length <= 30)) segs = bySpace
  }
  return segs
}

function pickByKeywords(segs, re) {
  return segs.find((s) => re.test(s)) || ''
}

function parseEducationHeading(line) {
  const date = parseDateRange(line)
  const segs = splitSegments(line)
  const degreeRe = /(博士|硕士|研究生|本科|学士|大专|专科|MBA|Bachelor|Master|PhD)/i
  const schoolRe = /(大学|学院|学校|中学|University|College|Institute|School)/i
  let org = pickByKeywords(segs, schoolRe) || segs[0] || ''
  let role = pickByKeywords(segs, degreeRe)
  let title = ''
  for (const seg of segs) {
    if (seg === org || seg === role) continue
    if (!title) title = seg
  }
  // 学历与专业可能写在同一段：「计算机科学与技术 本科」
  if (title && !role) {
    const m = title.match(degreeRe)
    if (m) {
      role = m[0]
      title = title.replace(degreeRe, '').trim()
    }
  }
  if (!title && role) title = role
  return { org, title, role: role || '', start: date ? date.start : '', end: date ? date.end : '' }
}

function parseExperienceHeading(line) {
  const date = parseDateRange(line)
  const segs = splitSegments(line)
  const orgRe = /(公司|集团|银行|医院|研究院|研究所|实验室|工作室|有限|Inc\.?|Ltd\.?|LLC|科技|网络|信息|传媒|咨询|电子商务)/i
  const roleRe = /(实习生|实习|工程师|经理|助理|专员|顾问|设计师|开发|运营|总监|主管|负责人|研究员|分析师|编辑|老师|教师|销售)/i
  let org = pickByKeywords(segs, orgRe) || segs[0] || ''
  let role = pickByKeywords(segs.filter((s) => s !== org), roleRe)
  if (!role) {
    role = segs.find((s) => s !== org) || ''
  }
  return { org, title: role, role, start: date ? date.start : '', end: date ? date.end : '' }
}

function parseProjectHeading(line) {
  const date = parseDateRange(line)
  const raw = stripBulletMarker(line)
    .replace(/^(项目名称|项目)\s*[:：]\s*/i, '')
  const segs = splitSegments(raw)
  const title = segs[0] || raw.slice(0, 40)
  const role = segs[1] || ''
  return { title, org: segs[2] || '', role, start: date ? date.start : '', end: date ? date.end : '' }
}

function parseEntries(sectionType, lines) {
  const entries = []
  let current = null
  for (const rawLine of lines) {
    const line = cleanLine(rawLine)
    if (!line) continue
    if (isEntryStart(line, sectionType)) {
      current = { heading: line, body: [] }
      entries.push(current)
    } else if (current) {
      current.body.push(line)
    } else {
      // 没有识别到标题行时，把第一行作为标题（适用于无日期/无单位关键词的简洁写法）
      current = { heading: line, body: [] }
      entries.push(current)
    }
  }
  const items = []
  for (const entry of entries) {
    let heading
    if (sectionType === 'education') heading = parseEducationHeading(entry.heading)
    else if (sectionType === 'project') heading = parseProjectHeading(entry.heading)
    else heading = parseExperienceHeading(entry.heading)
    const bullets = []
    for (const bodyLine of entry.body) {
      const cleaned = stripBulletMarker(bodyLine)
      if (!cleaned) continue
      if (bullets.length > 0 && /^[，,、；;：:]/.test(cleaned)) {
        bullets[bullets.length - 1] = `${bullets[bullets.length - 1]}${cleaned}`
      } else {
        bullets.push(cleaned)
      }
    }
    const item = normalizeItem({
      id: 'item_pending',
      type: sectionType,
      title: heading.title || '',
      org: heading.org || '',
      role: heading.role || '',
      start: heading.start || '',
      end: heading.end || '',
      bullets: bullets.slice(0, 20),
      tags: []
    })
    if (item.org || item.title || item.bullets.length) items.push(item)
  }
  return items
}

function structureResume(payload = {}) {
  const rawText = typeof payload.text === 'string' ? payload.text : ''
  const text = rawText.replace(/\r\n?/g, '\n')
  if (!text.trim()) return { profile: normalizeContent({}) }

  const lines = text.split('\n').map(cleanLine)
  const basic = extractBasic(text)

  // 按标题切分 section
  const sections = []
  let current = { type: 'preamble', lines: [] }
  sections.push(current)
  for (const line of lines) {
    if (!line) continue
    const header = detectHeader(line)
    if (header) {
      current = { type: header, lines: [] }
      sections.push(current)
      continue
    }
    current.lines.push(line)
  }

  let skills = []
  let summary = ''
  const items = []
  let sawStructuredSection = false

  for (const sec of sections) {
    if (sec.type === 'skills') {
      sawStructuredSection = true
      skills = skills.concat(parseSkillsBlock(sec.lines))
    } else if (sec.type === 'summary') {
      sawStructuredSection = true
      const s = sec.lines.map(stripBulletMarker).filter(Boolean).join(' ')
      if (s) summary = summary ? `${summary} ${s}` : s
    } else if (sec.type === 'education' || sec.type === 'experience' || sec.type === 'project') {
      sawStructuredSection = true
      items.push(...parseEntries(sec.type, sec.lines))
    } else if (sec.type === 'preamble') {
      // 开头区域可能包含「个人简介：」之类未单独成行的内容
      for (const line of sec.lines) {
        const m = line.match(/^(?:个人简介|自我评价|个人总结|个人优势)\s*[:：]\s*(.+)$/)
        if (m && !summary) summary = m[1].trim()
      }
    }
  }

  // 未识别到任何结构时，做一次宽松的全文兜底
  if (!sawStructuredSection) {
    const bodyLines = lines.filter((l) => l && !detectHeader(l))
    const hasDate = bodyLines.some((l) => DATE_RANGE_RE.test(l))
    if (hasDate) {
      let type = 'experience'
      if (/大学|学院|学校|学历|本科|硕士/.test(text) && !/公司|实习|项目/.test(text)) type = 'education'
      else if (/项目经历|项目经验|项目/.test(text) && !/公司|实习/.test(text)) type = 'project'
      items.push(...parseEntries(type, bodyLines))
    } else if (bodyLines.length >= 3) {
      // 无日期但有多行：把第一条较短的行视作经历标题，其余作为要点
      const heading = bodyLines.find((l) => l.length <= 40 && !looksLikeActionLine(l))
      if (heading) {
        const rest = bodyLines.filter((l) => l !== heading).map(stripBulletMarker).filter(Boolean)
        let type = 'experience'
        if (/大学|学院|学校|学历|专业/.test(heading)) type = 'education'
        else if (/项目|系统|平台|小程序|应用|工具/.test(heading)) type = 'project'
        const headingParsed = type === 'education' ? parseEducationHeading(heading)
          : type === 'project' ? parseProjectHeading(heading)
            : parseExperienceHeading(heading)
        items.push(normalizeItem({
          id: 'item_pending',
          type,
          title: headingParsed.title || '',
          org: headingParsed.org || '',
          role: headingParsed.role || '',
          start: headingParsed.start || '',
          end: headingParsed.end || '',
          bullets: rest.slice(0, 12),
          tags: []
        }))
      }
    }
  }

  // 技能兜底：从全文提取已知技能词
  if (skills.length === 0) {
    skills = extractKeywordsFromText(text, 20)
  }
  skills = dedupeStrings(skills).slice(0, 60)

  // 为结构化结果生成确定性 ID（同输入同输出）
  items.forEach((item, index) => {
    const seed = `${item.type}|${item.org}|${item.title}|${item.role}|${item.start}|${item.end}|${index}`
    let hash = 2166136261
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i)
      hash = Math.imul(hash, 16777619)
    }
    item.id = `item_${(hash >>> 0).toString(36)}`
  })

  const profile = normalizeContent({
    basic: { ...basic, summary },
    skills,
    items
  })
  return { profile }
}

// ---------------- resume.optimize / resume.tailor ----------------

const EMPHASIS_MAP = [
  ['负责', '主导推进'],
  ['参与', '深度参与'],
  ['使用', '熟练运用'],
  ['熟悉', '熟练掌握'],
  ['了解', '掌握'],
  ['帮助', '推动'],
  ['做了', '完成']
]

const EMPHASIS_MARKER_RE = /\[\[[^\]\n]+\]\]/g

// 把文本拆成普通片段与 [[重点]] 标记片段，改写只作用于普通片段，标记原样保留
function mapOutsideEmphasisMarkers(text, fn) {
  const source = String(text === null || text === undefined ? '' : text)
  let out = ''
  let last = 0
  for (const match of source.matchAll(EMPHASIS_MARKER_RE)) {
    const index = match.index || 0
    if (index > last) out += fn(source.slice(last, index))
    out += match[0]
    last = index + match[0].length
  }
  if (last < source.length) out += fn(source.slice(last))
  return out
}

function jobKeywords(job, max = 15) {
  if (!job || typeof job !== 'object') return []
  const parsed = job.parsed && typeof job.parsed === 'object' ? job.parsed : {}
  const direct = dedupeStrings([
    ...(Array.isArray(parsed.skills) ? parsed.skills : []),
    ...(Array.isArray(parsed.keywords) ? parsed.keywords : []),
    ...(Array.isArray(parsed.requirements) ? parsed.requirements.map((r) => String(r).slice(0, 30)) : [])
  ])
  const fromText = extractKeywordsFromText(
    [job.title, job.jdText, ...(Array.isArray(parsed.skills) ? parsed.skills : []), ...(Array.isArray(parsed.keywords) ? parsed.keywords : [])].join(' '),
    max
  )
  const clean = direct
    .map((s) => s.replace(/^[^：:]{1,8}[：:]/, '').trim())
    .filter((s) => s && s.length <= 30 && !/[。！？]/.test(s))
  return dedupeStrings([...clean, ...fromText]).slice(0, max)
}

function hasNumber(text) {
  return /\d/.test(String(text || ''))
}

function hasActionVerb(text) {
  return looksLikeActionLine(text)
}

function applyEmphasis(text) {
  const appliedSet = new Set()
  const out = mapOutsideEmphasisMarkers(text, (chunk) => {
    let part = chunk
    for (const [from, to] of EMPHASIS_MAP) {
      if (part.includes(from)) {
        part = part.split(from).join(to)
        appliedSet.add(`${from}→${to}`)
      }
    }
    return part
  })
  return { text: out, applied: [...appliedSet] }
}

function transformOptimize(payload = {}) {
  const mode = payload.mode === 'aggressive' ? 'aggressive' : 'conservative'
  const src = cloneContent(payload.profile)
  const content = cloneContent(src)
  const job = payload.job && typeof payload.job === 'object' ? payload.job : null
  const keywords = jobKeywords(job)
  const changes = []

  // 1) 个人简介
  const beforeSummary = src.basic.summary || ''
  let afterSummary = beforeSummary
  if (mode === 'conservative') {
    if (beforeSummary) {
      let s = mapOutsideEmphasisMarkers(beforeSummary, (chunk) => chunk.replace(/[ \t]+/g, ' '))
        .replace(/^本人[:：，,\s]*/, '')
        .trim()
      s = ensureSentence(s)
      if (s !== beforeSummary) {
        afterSummary = s
        changes.push({
          section: 'summary',
          before: beforeSummary,
          after: afterSummary,
          reason: '精简自我介绍措辞并规范标点，未改变原有事实'
        })
      }
    } else {
      const parts = []
      if (content.basic.title) parts.push(`求职方向：${content.basic.title}`)
      if (content.skills.length) parts.push(`具备 ${content.skills.slice(0, 5).join('、')} 等技能`)
      if (content.items.length) parts.push(`拥有 ${content.items.length} 段教育/实习/项目经历`)
      afterSummary = parts.length ? ensureSentence(parts.join('；')) : '[建议补充：个人简介与求职方向]'
      changes.push({
        section: 'summary',
        before: '',
        after: afterSummary,
        reason: '原文缺少个人简介，仅依据已有的技能与经历事实生成概览，未新增任何经历'
      })
    }
  } else {
    let base = beforeSummary ? beforeSummary.replace(/^本人[:：，,\s]*/, '').trim() : ''
    if (!base) {
      const parts = []
      if (content.skills.length) parts.push(`精通 ${content.skills.slice(0, 5).join('、')} 等核心技能`)
      if (content.items.length) parts.push(`在 ${content.items.length} 段经历中积累了扎实的实战经验`)
      base = parts.length ? ensureSentence(parts.join('，')) : '[建议补充：个人简介与核心优势]'
    }
    let emphasized = applyEmphasis(base)
    let next = mapOutsideEmphasisMarkers(emphasized.text, (chunk) => chunk.replace(/[ \t]+/g, ' ')).trim()
    next = ensureSentence(next)
    if (job && job.title && !next.includes(job.title)) {
      next = `面向${job.company ? `${job.company} ` : ''}${job.title}岗位，${next}`
    }
    if (!hasNumber(next)) {
      next = `${next} [建议补充：可量化的成果与数据]`
    }
    if (next !== beforeSummary) {
      afterSummary = next
      changes.push({
        section: 'summary',
        before: beforeSummary,
        after: afterSummary,
        reason: `策略优化：${emphasized.applied.length ? `强化措辞（${emphasized.applied.join('、')}），` : ''}突出成果导向与岗位相关性，并提示补充量化数据（未虚构任何数字）`
      })
    }
  }

  // 2) 技能排序：岗位相关优先
  const beforeSkills = [...src.skills]
  let skills = [...content.skills]
  if (keywords.length) {
    const matched = skills.filter((s) => keywords.some((k) => textIncludesKeyword(s, k) || textIncludesKeyword(k, s)))
    const rest = skills.filter((s) => !matched.includes(s))
    const reordered = [...matched, ...rest]
    if (reordered.join('|') !== skills.join('|')) {
      skills = reordered
      changes.push({
        section: 'skills',
        before: beforeSkills.join('、'),
        after: skills.join('、'),
        reason: `按岗位「${job && job.title ? job.title : '目标岗位'}」相关度调整技能顺序，未增删任何技能`
      })
    }
  }
  content.skills = skills

  // 3) 经历要点
  const seenChangeKeys = new Set()
  for (let i = 0; i < content.items.length; i += 1) {
    const item = content.items[i]
    const origItem = src.items[i]
    const origBullets = origItem ? [...origItem.bullets] : []
    let bullets = [...item.bullets]

    if (mode === 'aggressive') {
      bullets = bullets.map((b) => {
        const { text: replaced, applied } = applyEmphasis(b)
        let next = replaced.trim()
        if (!/[。；;]$/.test(next)) next = next
        if (!hasNumber(next)) next = `${next} [建议补充：量化成果或影响]`
        const key = `${i}:${b}`
        if (next !== b && !seenChangeKeys.has(key)) {
          seenChangeKeys.add(key)
          changes.push({
            section: 'bullets',
            before: b,
            after: next,
            reason: `${applied.length ? `强化动作措辞（${applied.join('、')}）` : '突出成果导向'}，并提示补充可量化结果；未编造任何数据`
          })
        }
        return next
      })
    } else {
      // conservative：按“有数字 > 有动作动词 > 其他”稳定排序
      const score = (b) => (hasNumber(b) ? 2 : hasActionVerb(b) ? 1 : 0)
      const order = bullets.map((b, idx) => ({ b, idx, s: score(b) }))
      const sorted = [...order].sort((a, b) => b.s - a.s || a.idx - b.idx)
      const reordered = sorted.map((o) => o.b)
      if (reordered.join('|') !== bullets.join('|')) {
        changes.push({
          section: 'bullets',
          before: bullets.join('；'),
          after: reordered.join('；'),
          reason: '按“量化成果优先、动作明确优先”重排要点顺序，文字事实保持不变'
        })
        bullets = reordered
      }
      // 若该条经历没有任何数字，仅提示补充，不虚构
      if (bullets.length > 0 && !bullets.some(hasNumber) && !changes.some((c) => c.section === 'suggestions')) {
        const updated = `${bullets[bullets.length - 1]} [建议补充：量化成果或影响]`
        const before = bullets[bullets.length - 1]
        bullets = [...bullets.slice(0, -1), updated]
        changes.push({
          section: 'bullets',
          before,
          after: updated,
          reason: '提示补充可量化成果，未改写原句事实与数字'
        })
      }
    }
    item.bullets = bullets
  }

  // 4) 岗位关键词缺口：只做建议提示，绝不写入不存在的技能
  const searchText = profileToSearchText(src)
  const missing = keywords.filter((k) => !textIncludesKeyword(searchText, k))
  if (job && missing.length > 0) {
    const tip = `[建议补充：${missing.slice(0, 3).join('、')}]`
    if (!afterSummary.includes('[建议补充')) {
      const before = afterSummary
      afterSummary = afterSummary ? `${afterSummary} ${tip}` : tip
      changes.push({
        section: 'summary',
        before,
        after: afterSummary,
        reason: `岗位关键词「${missing.slice(0, 3).join('、')}」在当前简历中未体现，仅作补充提示，请确认确有其事后自行补充`
      })
    } else {
      changes.push({
        section: 'suggestions',
        before: '',
        after: tip,
        reason: `岗位关键词「${missing.slice(0, 3).join('、')}」在当前简历中未体现，仅作补充提示，未写入简历`
      })
    }
  }

  // 5) 保底：保证至少产生一条 changes，且内容确实有可见处理
  if (changes.length === 0) {
    const tip = '[建议补充：补充与目标岗位相关的核心优势与量化成果]'
    const before = afterSummary
    afterSummary = afterSummary ? `${afterSummary} ${tip}` : tip
    changes.push({
      section: 'summary',
      before,
      after: afterSummary,
      reason: '未发现可安全改写的措辞或顺序，仅补充提示标记，原有事实保持不变'
    })
  }

  content.basic.summary = afterSummary
  content.basic = { ...content.basic }
  // 其余字段未变，但重新走一遍规范化确保结构合法
  const normalized = normalizeContent(content)
  const who = normalized.basic.name || (mode === 'aggressive' ? '我的' : '我的')
  const name = `${who}简历 · ${mode === 'aggressive' ? '策略优化版' : '保守优化版'}`
  return { name, content: normalized, changes }
}

function transformTailor(payload = {}) {
  const src = cloneContent(payload.profile)
  const content = cloneContent(src)
  const job = payload.job && typeof payload.job === 'object' ? payload.job : {}
  const mode = payload.mode === 'aggressive' ? 'aggressive' : 'conservative'
  const title = String(job.title || '').trim()
  const company = String(job.company || '').trim()
  const keywords = jobKeywords(job, 15)
  const changes = []

  const searchText = profileToSearchText(src)
  const matched = keywords.filter((k) => textIncludesKeyword(searchText, k))
  const missing = keywords.filter((k) => !textIncludesKeyword(searchText, k))

  // 1) 简介：明确求职目标 + 匹配关键词；缺失关键词仅作 [建议补充] 提示
  const beforeSummary = src.basic.summary || ''
  const goal = `求职目标：${company ? `${company} · ` : ''}${title || '目标岗位'}`
  const originalBody = beforeSummary
    ? beforeSummary.replace(/^求职目标[:：][^。]*。?/, '').trim()
    : ''
  const matchedTop = matched.slice(0, 5)
  let summaryParts = [ensureSentence(goal)]
  if (mode === 'aggressive' && title) {
    summaryParts.push(ensureSentence(`围绕${title}岗位核心要求，重点突出${matchedTop.length ? matchedTop.join('、') : content.skills.slice(0, 4).join('、') || '既有项目与实习'}等方面的实战经验`))
  } else if (matchedTop.length) {
    summaryParts.push(ensureSentence(`重点匹配技能：${matchedTop.join('、')}`))
  }
  if (originalBody) summaryParts.push(ensureSentence(originalBody))
  let afterSummary = summaryParts.join('')
  if (missing.length > 0) afterSummary = `${afterSummary} [建议补充：${missing.slice(0, 3).join('、')}]`
  content.basic.summary = afterSummary
  changes.push({
    section: 'summary',
    before: beforeSummary,
    after: afterSummary,
    reason: `结合岗位「${title || '目标岗位'}」调整求职目标与关键词${missing.length ? '；未体现的关键词仅作 [建议补充] 提示，未编造经历或技能' : '，内容均来自原有事实'}`
  })

  // 2) 技能排序：匹配关键词优先
  const beforeSkills = [...src.skills]
  const skillMatched = content.skills.filter((s) => keywords.some((k) => textIncludesKeyword(s, k) || textIncludesKeyword(k, s)))
  const skillRest = content.skills.filter((s) => !skillMatched.includes(s))
  content.skills = [...skillMatched, ...skillRest]
  if (content.skills.join('|') !== beforeSkills.join('|')) {
    changes.push({
      section: 'skills',
      before: beforeSkills.join('、'),
      after: content.skills.join('、'),
      reason: `将岗位相关技能前置（${skillMatched.join('、') || '无直接匹配'}），未增删技能`
    })
  }

  // 3) 经历排序与要点排序：匹配关键词多的靠前
  const itemScore = (it) => {
    const text = [it.title, it.org, it.role, ...it.bullets, ...it.tags].join(' ')
    return keywords.filter((k) => textIncludesKeyword(text, k)).length
  }
  const beforeOrder = src.items.map((it) => it.org || it.title || it.id)
  const scoredItems = content.items.map((it, idx) => ({ it, idx, s: itemScore(it) }))
  const sortedItems = [...scoredItems].sort((a, b) => b.s - a.s || a.idx - b.idx).map((o) => o.it)
  if (sortedItems.map((it) => it.org || it.title || it.id).join('|') !== beforeOrder.join('|')) {
    content.items = sortedItems
    changes.push({
      section: 'items',
      before: beforeOrder.join(' → '),
      after: content.items.map((it) => it.org || it.title || it.id).join(' → '),
      reason: `按与「${title || '目标岗位'}」的关键词匹配度调整经历展示顺序，经历内容本身未变`
    })
  }

  for (let i = 0; i < content.items.length; i += 1) {
    const item = content.items[i]
    const bullets = [...item.bullets]
    if (bullets.length <= 1) continue
    const score = (b) => keywords.filter((k) => textIncludesKeyword(b, k)).length
    const sorted = bullets
      .map((b, idx) => ({ b, idx, s: score(b) }))
      .sort((a, b) => b.s - a.s || a.idx - b.idx)
    const reordered = sorted.map((o) => o.b)
    if (reordered.join('|') !== bullets.join('|')) {
      item.bullets = reordered
      changes.push({
        section: 'bullets',
        before: bullets.join('；'),
        after: reordered.join('；'),
        reason: `将更贴合「${title || '目标岗位'}」关键词的要点前置，未改写事实`
      })
    }
  }

  const normalized = normalizeContent(content)
  const nameParts = ['定制简历', title].filter(Boolean).join(' · ')
  const name = company ? `${nameParts}（${company}）` : nameParts
  return { name, content: normalized, changes }
}

export const handlers = {
  'resume.structure': (payload) => structureResume(payload),
  'resume.optimize': (payload) => transformOptimize(payload),
  'resume.tailor': (payload) => transformTailor(payload)
}

export const _internals = {
  parseDateRange,
  detectHeader,
  structureResume,
  transformOptimize,
  transformTailor,
  jobKeywords
}

export default { handlers }

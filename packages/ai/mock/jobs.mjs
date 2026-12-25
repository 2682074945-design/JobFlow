// Deterministic mock handlers for job parsing, analysis, greetings and weekly analytics.
// The mock never invents facts about the candidate: it only re-arranges and matches
// information already present in the supplied job description / profile / stats.

const SKILL_DICT = [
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
  '销售', '电销', '门店运营', '客服'
];

const ROLE_KEYWORDS = [
  '产品经理', '产品运营', '产品助理', '前端开发', '后端开发', '全栈开发', '移动端开发', '数据分析',
  '数据运营', '用户增长', '用户运营', '内容运营', '社区运营', '新媒体运营', '活动策划', '市场推广',
  '品牌营销', '商务拓展', '客户成功', '人力资源', '招聘', '财务', '测试', '运维', '算法', 'UI设计',
  '交互设计', '视觉设计', '销售', '客服', '项目管理', '跨部门协作', '沟通能力'
];

const CITIES = [
  '北京', '上海', '广州', '深圳', '杭州', '成都', '南京', '武汉', '西安', '苏州', '厦门', '长沙', '重庆',
  '天津', '合肥', '青岛', '郑州', '济南', '大连', '宁波', '无锡', '佛山', '东莞', '珠海', '中山', '福州',
  '昆明', '贵阳', '南昌', '太原', '石家庄', '哈尔滨', '长春', '沈阳', '兰州', '海口', '乌鲁木齐',
  '呼和浩特', '南宁', '银川', '西宁', '拉萨', '香港', '澳门', '台北', '远程', '居家'
];

const DIMENSION_KEYS = ['content', 'structure', 'evidence', 'depth', 'clarity'];
const DIMENSION_LABELS = {
  content: '内容完整度',
  structure: '结构逻辑',
  evidence: '论据支撑',
  depth: '思考深度',
  clarity: '表达清晰度'
};

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAsciiTerm(term) {
  return /^[\x20-\x7e]+$/.test(term);
}

function asString(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function asStringArray(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    let text = '';
    if (typeof item === 'string') text = item.trim();
    else if (item && typeof item === 'object') {
      text = asString(item.topic || item.text || item.title || item.name || item.label || item.value);
    } else text = asString(item);
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

function cleanLine(value) {
  return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim();
}

function stripBullet(line) {
  return cleanLine(line)
    .replace(/^[\s]*(?:\d+\s*[、.．)）]|[①②③④⑤⑥⑦⑧⑨⑩]|[-*•·●▪▫–—])\s*/, '')
    .replace(/^【[^】]{1,10}】\s*/, '')
    .trim();
}

// Find dictionary terms in text (case-insensitive for ASCII, boundary aware) in order of appearance.
function findTerms(text, dictionary) {
  let work = String(text || '').toLowerCase();
  const hits = [];
  const sorted = [...dictionary].sort((a, b) => b.length - a.length);
  for (const term of sorted) {
    const lower = term.toLowerCase();
    if (!lower) continue;
    if (isAsciiTerm(term)) {
      const re = new RegExp(`(?<![a-z0-9+#.])${escapeRegExp(lower)}(?![a-z0-9+#.])`, 'g');
      let match = re.exec(work);
      while (match !== null) {
        const start = match.index;
        const len = match[0].length;
        hits.push({ term, index: start });
        work = work.slice(0, start) + ' '.repeat(len) + work.slice(start + len);
        re.lastIndex = start;
        match = re.exec(work);
      }
    } else {
      let from = 0;
      while (from <= work.length) {
        const idx = work.indexOf(lower, from);
        if (idx < 0) break;
        hits.push({ term, index: idx });
        work = work.slice(0, idx) + ' '.repeat(lower.length) + work.slice(idx + lower.length);
        from = idx;
      }
    }
  }
  hits.sort((a, b) => a.index - b.index || a.term.length - b.term.length);
  const seen = new Set();
  const result = [];
  for (const hit of hits) {
    if (seen.has(hit.term)) continue;
    seen.add(hit.term);
    result.push(hit.term);
  }
  return result;
}

function uniqueList(list, limit = 8) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const item = cleanLine(raw);
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

function splitLines(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function expandInlineItems(rest) {
  const cleaned = cleanLine(rest);
  if (!cleaned) return [];
  return cleaned
    .split(/[；;]\s*|\s+(?=\d+\s*[、.．)）])/)
    .map((part) => stripBullet(part))
    .filter((part) => part.length >= 2);
}

const SECTION_HEADING_RE = /^(?:岗位职责|职位职责|工作职责|职责描述|工作内容|你将负责|岗位描述|任职要求|岗位要求|职位要求|任职资格|我们希望你|你需要具备|加分项|薪资福利|福利待遇|公司介绍|关于我们|投递方式|工作地点|联系方式|团队介绍|职位诱惑|岗位亮点|招聘流程|职位亮点|工作福利)\s*[:：]?/;

function extractTitle(lines) {
  const text = lines.join('\n');
  const explicit = text.match(/(?:岗位名称|职位名称|招聘岗位|岗位|职位)\s*[:：]\s*([^\n，,；;。]{2,40})/);
  if (explicit) return cleanLine(explicit[1]).replace(/[。.!！]+$/, '');

  const top = lines.slice(0, 5);
  for (const raw of top) {
    let candidate = stripBullet(raw);
    if (!candidate) continue;
    if (/^(?:公司|企业|雇主|薪资|薪酬|月薪|年薪|工作地点|工作城市|地址|地点|招聘单位|岗位职责|任职要求|岗位要求)\s*[:：]/.test(candidate)) continue;
    candidate = candidate.replace(/^(?:招聘|诚聘|急聘|高薪招聘|内推)\s*[:：]?\s*/, '');
    if (/[。；，,]/.test(candidate)) continue;
    if (candidate.length < 2 || candidate.length > 30) continue;
    const segments = candidate.split(/\s*[-|｜—–]\s*/).filter(Boolean);
    if (segments.length > 1) {
      const roleSeg = segments.find((seg) => /(?:工程师|经理|专员|主管|总监|设计师|运营|开发|实习生|助理|顾问|分析师|架构师|研究员|专家|编辑|策划|销售|客服|会计|行政|人事|测试)/.test(seg));
      candidate = roleSeg || segments[segments.length - 1];
    }
    candidate = cleanLine(candidate.replace(/[（(][^（）()]{0,12}[)）]\s*$/, ''));
    if (candidate.length >= 2) return candidate.slice(0, 40);
  }

  const roleRe = /(?:招聘|诚聘|急聘|寻找|招)\s*(?:一名|1名|若干名?)?\s*([\u4e00-\u9fa5A-Za-z0-9+/·]{2,24}?(?:工程师|经理|专员|主管|总监|设计师|运营|开发|实习生|助理|顾问|分析师|架构师|研究员|专家|编辑|策划|销售|客服|会计|行政|人事|测试))/;
  const roleMatch = text.match(roleRe);
  if (roleMatch) return cleanLine(roleMatch[1]).slice(0, 40);

  return '目标岗位';
}

function extractCompany(lines) {
  const text = lines.join('\n');
  const explicit = text.match(/(?:公司名称|公司|企业名称|企业|雇主|招聘单位|所属公司|单位名称)\s*[:：]\s*([^\n，,；;。]{2,40})/);
  if (explicit) return cleanLine(explicit[1]).replace(/[。.!！]+$/, '').slice(0, 40);

  const legal = text.match(/([\u4e00-\u9fa5A-Za-z0-9（）()·]{2,24}(?:股份有限公司|有限责任公司|有限公司|集团))/);
  if (legal) return cleanLine(legal[1]).slice(0, 40);

  for (const raw of lines.slice(0, 8)) {
    const line = stripBullet(raw);
    if (/^[\u4e00-\u9fa5A-Za-z0-9·]{2,20}(?:公司|工作室|研究院|事务所|中心|银行|医院|学校|大学)$/.test(line)) {
      return line.slice(0, 40);
    }
  }
  return '目标公司';
}

function extractLocation(lines) {
  const text = lines.join('\n');
  const explicit = text.match(/(?:工作地点|工作城市|工作地址|所在地|城市|地点|坐标)\s*[:：]\s*([^\n；;，,。]{2,30})/);
  if (explicit) return cleanLine(explicit[1]).slice(0, 30);

  for (const city of CITIES) {
    if (text.includes(city)) return city;
  }
  return '';
}

function extractSalary(lines) {
  const text = lines.join('\n');
  const labeled = text.match(/(?:薪资范围|薪酬范围|薪资待遇|薪资|薪酬|月薪|年薪|日薪|工资)\s*[:：]\s*([^\n，,；;。]{1,30})/);
  if (labeled) {
    const value = cleanLine(labeled[1]);
    if (value && !/^(?:福利|待遇)/.test(value)) return value.slice(0, 30);
  }
  if (/(?:薪资|薪酬|待遇|月薪|年薪)\s*(?:面议|可议)/.test(text)) return '面议';
  const kRange = text.match(/\d{1,3}(?:\.\d+)?\s*[kK千]\s*[-~～至]\s*\d{1,3}(?:\.\d+)?\s*[kK千]?(?:\s*[·x×*]\s*\d{1,2}\s*薪)?/);
  if (kRange) return cleanLine(kRange[0]);
  const yuanRange = text.match(/\d{4,6}\s*[-~～至]\s*\d{4,6}\s*元(?:\s*\/\s*(?:月|年|天))?/);
  if (yuanRange) return cleanLine(yuanRange[0]);
  if (/薪资面议|薪酬面议|待遇面议/.test(text)) return '面议';
  return '';
}

function sliceSection(lines, startRe, stopRe, limit) {
  const out = [];
  let collecting = false;
  for (const raw of lines) {
    const line = cleanLine(raw);
    if (!line) continue;
    if (startRe.test(line)) {
      collecting = true;
      const rest = line.replace(startRe, '').replace(/^[:：]\s*/, '').trim();
      if (rest) out.push(...expandInlineItems(rest));
      if (out.length >= limit) break;
      continue;
    }
    if (!collecting) continue;
    if (stopRe.test(line) || (SECTION_HEADING_RE.test(line) && !startRe.test(line))) break;
    const items = expandInlineItems(line);
    out.push(...items);
    if (out.length >= limit) break;
  }
  return uniqueList(out.map((item) => item.slice(0, 180)), limit);
}

function extractResponsibilities(lines, title) {
  const section = sliceSection(
    lines,
    /^(?:岗位职责|职位职责|工作职责|职责描述|工作内容|你将负责|岗位描述)\s*[:：]?/,
    /^(?:任职要求|岗位要求|职位要求|任职资格|我们希望你|你需要具备|加分项|薪资福利|福利待遇|公司介绍|关于我们|投递方式|联系方式|工作地点|团队介绍|职位诱惑|岗位亮点)/,
    6
  );
  if (section.length) return section;

  const actionRe = /(?:负责|参与|推进|搭建|设计|优化|维护|分析|配合|完成|制定|开拓|跟进|管理|策划|撰写|开发|实现|支持|协调|推动|落地)/;
  const fallback = [];
  for (const raw of lines) {
    if (SECTION_HEADING_RE.test(raw)) continue;
    const item = stripBullet(raw);
    if (item.length < 4 || item.length > 160) continue;
    if (!actionRe.test(item)) continue;
    if (/^(?:任职要求|岗位要求|职位要求|任职资格)/.test(item)) continue;
    fallback.push(item);
    if (fallback.length >= 6) break;
  }
  if (fallback.length) return uniqueList(fallback, 6);

  return [`负责${title}相关的日常工作与项目推进`];
}

function extractRequirements(lines, title, skills, keywords) {
  const section = sliceSection(
    lines,
    /^(?:任职要求|岗位要求|职位要求|任职资格|我们希望你|你需要具备|任职条件|招聘要求|能力要求|我们期待你)\s*[:：]?/,
    /^(?:薪资福利|福利待遇|公司介绍|关于我们|工作地点|加分项|投递方式|联系方式|团队介绍|职位诱惑|岗位亮点|招聘流程|工作福利|岗位职责|职位职责|工作职责|职责描述|工作内容)/,
    8
  );
  if (section.length) return section;

  const reqRe = /(?:熟悉|掌握|具备|优先|经验|本科|硕士|博士|大专|学历|能力|了解|年以上|应届|沟通|团队|负责|能独立|扎实|良好|热爱)/;
  const fallback = [];
  for (const raw of lines) {
    const item = stripBullet(raw);
    if (item.length < 4 || item.length > 160) continue;
    if (SECTION_HEADING_RE.test(item)) continue;
    if (!reqRe.test(item)) continue;
    fallback.push(item);
    if (fallback.length >= 8) break;
  }
  if (fallback.length) return uniqueList(fallback, 8);

  const skillText = skills.slice(0, 3).join('、') || keywords.slice(0, 2).join('、') || `${title}相关`;
  return [`具备${skillText}相关经验或学习基础，沟通表达清晰，工作认真负责`];
}

const handlers = {
  'job.parse': (payload = {}) => {
    const text = typeof payload.text === 'string' ? payload.text : '';
    const lines = splitLines(text);
    const title = extractTitle(lines);
    const company = extractCompany(lines);
    const location = extractLocation(lines);
    const salary = extractSalary(lines);

    const skills = findTerms(text, SKILL_DICT).slice(0, 12);
    const roleHits = findTerms(text, ROLE_KEYWORDS).slice(0, 6);
    let keywords = uniqueList([...skills, ...roleHits], 10);
    if (!keywords.length) keywords = uniqueList([title], 10);
    if (!keywords.length) keywords = ['通用能力'];
    const finalSkills = skills.length ? skills : uniqueList([...roleHits, title], 4);

    const responsibilities = extractResponsibilities(lines, title);
    const requirements = extractRequirements(lines, title, finalSkills, keywords);

    return {
      fields: {
        title,
        company,
        location,
        salary,
        keywords,
        responsibilities,
        requirements,
        skills: finalSkills
      }
    };
  },

  'job.analyze': (payload = {}) => {
    const job = payload.job && typeof payload.job === 'object' ? payload.job : {};
    const rawProfile = payload.profile && typeof payload.profile === 'object' ? payload.profile : {};
    const safeProfile = rawProfile.profile && typeof rawProfile.profile === 'object' ? rawProfile.profile : rawProfile;
    const basic = safeProfile.basic && typeof safeProfile.basic === 'object' ? safeProfile.basic : {};
    const title = cleanLine(job.title) || '目标岗位';
    const company = cleanLine(job.company) || '目标公司';

    const signals = collectProfileSignals(safeProfile);
    const parsed = job.parsed && typeof job.parsed === 'object' ? job.parsed : {};
    let needs = uniqueList([...asStringArray(parsed.skills)], 10);
    if (!needs.length) needs = uniqueList([...asStringArray(parsed.keywords)], 10);
    if (!needs.length) needs = findTerms(job.jdText || '', SKILL_DICT).slice(0, 10);
    if (!needs.length) needs = uniqueList([title], 1);

    const matched = [];
    const gaps = [];
    for (const need of needs) {
      if (matchesSignal(signals, need)) matched.push(need);
      else gaps.push(need);
    }

    const total = needs.length || 1;
    const score = Math.max(60, Math.min(90, 60 + Math.round((30 * matched.length) / total)));

    const suggestions = [];
    for (const gap of gaps.slice(0, 2)) {
      suggestions.push(`补充与「${gap}」相关的项目或学习经历，在简历中写明使用场景、个人职责与可量化结果。`);
    }
    if (!gaps.length) {
      suggestions.push(`在简历摘要和项目经历中突出与「${title}」最相关的 2–3 项成果，并尽量用数据量化，避免只罗列职责。`);
    }
    if (matched.length) {
      suggestions.push(`打招呼和面试时主动提及你掌握的 ${matched.slice(0, 3).join('、')}，并准备一个对应的实际案例。`);
    } else {
      suggestions.push(`从经历库中挑选与「${title}」最接近的 1–2 段经历，按岗位要求重写关键词与成果描述。`);
    }
    suggestions.push(`提前了解「${company}」的主营业务与岗位核心职责，准备 2 个 STAR 案例说明你能解决的实际问题。`);

    const summary = `本次分析对比了「${company} · ${title}」的 ${needs.length} 项关键要求，命中 ${matched.length} 项，匹配度 ${score} 分。${
      gaps.length
        ? `主要差距集中在：${gaps.slice(0, 4).join('、')}，建议优先补充可验证的经历或学习成果。`
        : '关键要求覆盖较完整，下一步可用具体数据和案例增强说服力。'
    }`;

    return {
      analysis: {
        score,
        matched: matched.slice(0, 8),
        gaps: gaps.slice(0, 8),
        suggestions: uniqueList(suggestions, 4),
        summary
      }
    };
  },

  'job.greeting': (payload = {}) => {
    const job = payload.job && typeof payload.job === 'object' ? payload.job : {};
    const profile = payload.profile && typeof payload.profile === 'object' ? payload.profile : {};
    const basic = profile.basic && typeof profile.basic === 'object' ? profile.basic : {};
    const name = cleanLine(basic.name) || '求职者';
    const title = cleanLine(job.title) || '该岗位';
    const company = cleanLine(job.company) || '贵公司';

    const signals = collectProfileSignals(profile);
    const parsed = job.parsed && typeof job.parsed === 'object' ? job.parsed : {};
    let needs = uniqueList([...asStringArray(parsed.skills)], 10);
    if (!needs.length) needs = uniqueList([...asStringArray(parsed.keywords)], 10);
    if (!needs.length) needs = findTerms(job.jdText || '', SKILL_DICT).slice(0, 10);
    const matched = needs.filter((need) => matchesSignal(signals, need)).slice(0, 3);
    const gaps = needs.filter((need) => !matchesSignal(signals, need)).slice(0, 2);
    const profileSkills = uniqueList(asStringArray(profile.skills), 4);
    const highlight = matched.length ? matched : profileSkills.slice(0, 3);
    const extraSkills = profileSkills.filter((skill) => !highlight.some((h) => h.toLowerCase() === skill.toLowerCase())).slice(0, 2);

    const items = (Array.isArray(profile.items) ? profile.items : []).filter((item) => item && typeof item === 'object');
    const exp = items.find((item) => item.type === 'experience') || items[0];
    const expOrg = exp ? cleanLine(exp.org) : '';
    const expRole = exp ? cleanLine(exp.role || exp.title) : '';

    const responsibilities = asStringArray(parsed.responsibilities);
    const respShort = responsibilities[0] ? responsibilities[0].replace(/[。；;，,]$/, '').slice(0, 36) : '';

    const sentences = [];
    sentences.push(`您好！我是${name}，看到${company}正在招聘${title}，对这个岗位很感兴趣。`);

    const parts = [];
    if (exp && expOrg && expRole) parts.push(`我曾在${expOrg}担任${expRole}`);
    else if (exp && (expOrg || expRole)) parts.push(`我曾在${expOrg || expRole}工作`);
    if (highlight.length) parts.push(`${parts.length ? '具备' : '我具备'}${highlight.join('、')}相关实践经验`);
    if (extraSkills.length) parts.push(`也熟悉${extraSkills.join('、')}`);
    if (parts.length) {
      sentences.push(`${parts.join('，')}，与岗位要求较为契合。`);
    } else {
      sentences.push(`我认真阅读了岗位要求，认为自己与${title}的方向较为契合。`);
    }

    if (respShort) {
      sentences.push(`了解到岗位需要${respShort}，我相信自己能较快上手并为团队带来实际价值。`);
    } else {
      sentences.push(`我相信自己能较快上手${title}的工作，并为团队带来实际价值。`);
    }
    sentences.push('期待有机会和您进一步沟通，感谢您的时间！');

    const tips = [
      `发送前确认姓名与联系方式准确，并结合「${title}」调整开场白中的岗位名称。`,
      matched.length
        ? `重点展开你在 ${matched.slice(0, 2).join('、')} 上的经历，准备一个可量化的成功案例。`
        : `补充一个与「${title}」最相关的项目或课程经历，说明你的具体贡献。`,
      gaps.length
        ? `对暂未覆盖的「${gaps.join('、')}」提前准备可迁移经验或学习计划。`
        : '面试前复盘简历中的量化成果，准备好被追问细节。',
      '不要在第一条消息里堆砌过长内容，可先建立联系，再根据对方回复发送简历或作品集。'
    ];

    return { text: sentences.join(''), tips };
  },

  'job.greeting.revise': (payload = {}) => {
    const job = payload.job && typeof payload.job === 'object' ? payload.job : {};
    const profile = payload.profile && typeof payload.profile === 'object' ? payload.profile : {};
    const current = String(payload.currentText === undefined || payload.currentText === null ? '' : payload.currentText)
      .replace(/\r\n?/g, '\n')
      .trim();
    const instruction = cleanLine(payload.instruction);
    let base = current;
    let baseTips = [];
    if (!base) {
      const generated = handlers['job.greeting']({ job, profile });
      base = String(generated.text || '').trim();
      baseTips = Array.isArray(generated.tips) ? generated.tips : [];
    }
    const baseTipsList = baseTips.length
      ? baseTips
      : [
        `发送前确认姓名与联系方式准确，并结合「${cleanLine(job.title) || '目标岗位'}」调整开场白。`,
        '只提及所选简历中真实存在的技能与经历，准备一个可量化的案例。',
        '控制第一条消息长度，先建立联系，再根据对方回复发送简历。'
      ];

    const splitSentences = (text) => String(text || '')
      .replace(/\r\n?/g, '\n')
      .split(/(?<=[。！？!?])/)
      .map((part) => part.trim())
      .filter(Boolean);
    let revised = base;
    const shortRequest = /(简短|精简|缩短|短一点|更短|简洁)/.test(instruction);
    const formalRequest = /(正式|书面|礼貌|客气)/.test(instruction);
    const dataRequest = /(数据|量化|成果|亮点|业绩)/.test(instruction);

    if (shortRequest) {
      const sentences = splitSentences(base);
      revised = sentences.slice(0, Math.min(2, sentences.length)).join('').trim() || base;
      if (revised && !/[。！？!?]$/.test(revised)) revised += '。';
      if (revised === base && sentences.length > 1) revised = sentences[0];
    } else if (formalRequest) {
      revised = base.replace(/^您好！/, '您好，');
      if (!/^您好/.test(revised)) revised = `您好，${revised}`;
      if (!/谢谢|感谢/.test(revised)) revised = `${revised.replace(/[。！!]?$/, '。')}感谢您的时间，期待您的回复！`;
    } else if (dataRequest) {
      const items = Array.isArray(profile.items) ? profile.items.filter((item) => item && typeof item === 'object') : [];
      const proof = items
        .flatMap((item) => (Array.isArray(item.bullets) ? item.bullets : []))
        .map((bullet) => cleanLine(bullet))
        .find((bullet) => /\d/.test(bullet));
      if (proof) {
        const trimmed = proof.length > 70 ? `${proof.slice(0, 68)}…` : proof;
        revised = `${base.replace(/[。！!]?$/, '。')}另外，我曾有「${trimmed}」的真实经历，期待与您进一步交流。`;
      } else {
        revised = base.replace(/感谢您的时间[！!]?$/, '期待有机会进一步沟通，感谢您的时间！');
        if (revised === base) revised = base.replace(/[。！!]?$/, '。') + '期待您的回复！';
      }
    } else if (instruction) {
      const original = base;
      revised = base.replace(/感谢您的时间[！!]$/, '期待有机会与您进一步沟通，感谢您的时间！');
      if (revised === original) {
        revised = /[。！？!?]$/.test(base)
          ? `${base.replace(/[。！？!?]$/, '')}，期待与您进一步沟通！`
          : `${base}，期待与您进一步沟通！`;
      }
      if (revised === original) revised = `${original}（已按您的修改要求调整）`;
    }

    if (!revised.trim()) revised = base;
    const tips = [
      '已基于当前稿改写；请核对所有经历、技能与数据是否与所选简历一致。',
      shortRequest ? '已按“更简短”方向精简，可检查是否保留了最关键的 1–2 个真实优势。' : '发送前再确认岗位名称、公司名称与称呼无误。',
      ...baseTipsList.slice(0, 2)
    ];
    return { text: revised.trim(), tips };
  },

  'analytics.weekly': (payload = {}) => {
    const stats = payload && payload.stats && typeof payload.stats === 'object' ? payload.stats : payload || {};
    const totals = stats.totals && typeof stats.totals === 'object' ? stats.totals : {};
    const sample = stats.sample && typeof stats.sample === 'object' ? stats.sample : {};
    const interview = stats.interview && typeof stats.interview === 'object' ? stats.interview : {};
    const appCount = numberOrZero(sample.applications !== undefined ? sample.applications : totals.applications);
    const jobCount = numberOrZero(sample.jobs !== undefined ? sample.jobs : totals.jobs);
    const sent = numberOrZero(totals.sent);
    const interviewing = numberOrZero(totals.interviews);
    const offers = numberOrZero(totals.offers);
    const completedInterviews = numberOrZero(interview.count);

    const funnel = Array.isArray(stats.funnel) ? stats.funnel : [];
    const rejectedEntry = funnel.find((item) => item && item.stage === 'rejected');
    const rejected = numberOrZero(rejectedEntry ? rejectedEntry.current : 0);

    const parts = [];
    if (appCount < 3) {
      parts.push(`样本不足：当前仅记录 ${appCount} 条投递，以下仅基于这 ${appCount} 条记录，不构成确定结论。`);
    }
    parts.push(`当前共管理 ${jobCount} 个岗位、${appCount} 条投递：已发简历 ${sent} 个，进入面试 ${interviewing} 个，获得 Offer ${offers} 个${rejected ? `，未通过 ${rejected} 个` : ''}。`);

    const resumeVersions = Array.isArray(stats.resumeVersions) ? stats.resumeVersions : [];
    const sentVersions = resumeVersions.filter((item) => item && numberOrZero(item.sentCount) > 0);
    if (sentVersions.length) {
      const best = [...sentVersions].sort((a, b) => {
        const rateDiff = numberOrZero(b.interviewRate) - numberOrZero(a.interviewRate);
        if (rateDiff !== 0) return rateDiff;
        return numberOrZero(b.sentCount) - numberOrZero(a.sentCount);
      })[0];
      parts.push(`简历「${best.name || '未命名简历'}」已发送 ${numberOrZero(best.sentCount)} 次，其中 ${numberOrZero(best.interviewCount)} 次进入面试（面试转化率 ${numberOrZero(best.interviewRate)}%），是当前表现最好的版本。`);
    } else if (appCount > 0) {
      parts.push('目前还没有锁定发送快照的简历记录，进入「已发简历」阶段后即可统计各简历版本的面试转化率。');
    }

    const directions = Array.isArray(stats.directions) ? stats.directions : [];
    const topDirection = [...directions].sort((a, b) => numberOrZero(b.count) - numberOrZero(a.count))[0];
    if (topDirection) {
      parts.push(`投递方向主要集中在「${topDirection.label || topDirection.key || '其他'}」（${numberOrZero(topDirection.count)} 个岗位，面试转化率 ${numberOrZero(topDirection.interviewRate)}%）。`);
    }

    if (completedInterviews > 0) {
      const dims = interview.avgByDimension && typeof interview.avgByDimension === 'object' ? interview.avgByDimension : {};
      const ranked = DIMENSION_KEYS.map((key) => ({ key, value: numberOrZero(dims[key]) })).sort((a, b) => b.value - a.value);
      const strongest = ranked[0];
      const weakest = ranked[ranked.length - 1];
      let sentence = `已完成 ${completedInterviews} 次模拟面试`;
      if (strongest && numberOrZero(strongest.value) > 0) sentence += `，表现最好的维度是${DIMENSION_LABELS[strongest.key]}（${strongest.value} 分）`;
      if (weakest && numberOrZero(weakest.value) > 0 && weakest.key !== strongest.key) sentence += `，相对薄弱的是${DIMENSION_LABELS[weakest.key]}（${weakest.value} 分）`;
      sentence += '。';
      parts.push(sentence);
    }

    const suggestions = [];
    const addSuggestion = (text) => {
      if (text && !suggestions.includes(text)) suggestions.push(text);
    };

    if (appCount === 0) {
      addSuggestion('先在岗位中心新增 1–2 个目标岗位，并创建对应的投递记录，之后再来看转化数据。');
      addSuggestion('完善个人经历库并用 AI 生成主简历，后续可以一键生成定制简历和打招呼话术。');
    } else {
      if (sent === 0) addSuggestion('已有投递尚未进入「已发简历」，建议为最匹配的岗位绑定简历并推进阶段。');
      if (sent > 0 && interviewing === 0) addSuggestion('已发简历但暂无面试进展，建议对照岗位要求补强简历关键词，并用模拟面试提前练习。');
      if (completedInterviews === 0) addSuggestion('用 AI 模拟面试完成一次完整练习，获取五维能力评估并定位薄弱项。');
      const weakTopics = Array.isArray(interview.weakTopics) ? interview.weakTopics : [];
      if (weakTopics.length && weakTopics[0] && weakTopics[0].topic) {
        addSuggestion(`模拟面试薄弱项集中在「${weakTopics[0].topic}」，建议针对该主题整理 3 个 STAR 案例并再练一轮。`);
      }
      if (offers === 0 && appCount >= 3) addSuggestion('保持稳定投递节奏，对已沟通的岗位在 2–3 天内礼貌跟进一次，避免线索沉寂。');
      if (appCount < 3) addSuggestion('当前投递记录较少，建议先积累至少 3 条记录后再解读转化率与方向结论。');
    }

    if (suggestions.length < 2) addSuggestion('持续记录每次沟通与面试反馈，下周复盘时对比各阶段转化率变化。');
    if (suggestions.length < 2) addSuggestion('根据面试反馈迭代简历和打招呼话术，优先补强差距最大的岗位要求。');

    return {
      summary: parts.join(''),
      suggestions: suggestions.slice(0, 4)
    };
  }
};

function numberOrZero(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

function normalizeKey(value) {
  return cleanLine(value).toLowerCase().replace(/\s+/g, '');
}

function collectProfileSignals(profile) {
  const list = [];
  const seen = new Set();
  const push = (value) => {
    const text = cleanLine(value);
    if (!text) return;
    const key = normalizeKey(text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    list.push(text);
  };
  for (const skill of asStringArray(profile.skills)) push(skill);
  for (const item of Array.isArray(profile.items) ? profile.items : []) {
    if (!item || typeof item !== 'object') continue;
    for (const tag of asStringArray(item.tags)) push(tag);
  }
  const textPieces = [];
  if (profile.basic && typeof profile.basic === 'object') {
    textPieces.push(asString(profile.basic.summary), asString(profile.basic.title));
  }
  for (const item of Array.isArray(profile.items) ? profile.items : []) {
    if (!item || typeof item !== 'object') continue;
    textPieces.push(asString(item.title), asString(item.role), asString(item.org));
    for (const bullet of asStringArray(item.bullets)) textPieces.push(bullet);
  }
  const text = textPieces.filter(Boolean).join('\n');
  for (const term of findTerms(text, SKILL_DICT)) push(term);
  for (const term of findTerms(text, ROLE_KEYWORDS)) push(term);
  return { list, keys: seen };
}

function matchesSignal(signals, need) {
  const key = normalizeKey(need);
  if (!key) return false;
  if (signals.keys.has(key)) return true;
  for (const candidate of signals.keys) {
    if (candidate.length >= 2 && key.length >= 2 && (candidate.includes(key) || key.includes(candidate))) {
      return true;
    }
  }
  return false;
}

export { handlers };

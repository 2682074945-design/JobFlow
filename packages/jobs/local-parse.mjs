// 本地确定性 JD 解析（不调用任何模型）。
// 用于 POST /api/jobs 的字段补全兜底，以及插件在缺少显式字段时保持工作台正常功能可用。
// 显式 AI 解析仍由 POST /api/jobs/parse 在用户主动点击时调用 `job.parse`。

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

function cleanLine(value) {
  return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim();
}

function stripBullet(line) {
  return cleanLine(line)
    .replace(/^[\s]*(?:\d+\s*[、.．)）]|[①②③④⑤⑥⑦⑧⑨⑩]|[-*•·●▪▫–—])\s*/, '')
    .replace(/^【[^】]{1,10}】\s*/, '')
    .trim();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAsciiTerm(term) {
  return /^[\x20-\x7e]+$/.test(term);
}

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

/**
 * Deterministically parse a JD without any model call.
 * @param {string} text
 * @returns {{ title:string, company:string, location:string, salary:string, keywords:string[], responsibilities:string[], requirements:string[], skills:string[] }}
 */
export function parseJobFieldsLocal(text) {
  const raw = typeof text === 'string' ? text : '';
  const lines = splitLines(raw);
  const title = extractTitle(lines);
  const company = extractCompany(lines);
  const location = extractLocation(lines);
  const salary = extractSalary(lines);

  const skills = findTerms(raw, SKILL_DICT).slice(0, 12);
  const roleHits = findTerms(raw, ROLE_KEYWORDS).slice(0, 6);
  let keywords = uniqueList([...skills, ...roleHits], 10);
  if (!keywords.length) keywords = uniqueList([title], 10);
  if (!keywords.length) keywords = ['通用能力'];
  const finalSkills = skills.length ? skills : uniqueList([...roleHits, title], 4);

  const responsibilities = extractResponsibilities(lines, title);
  const requirements = extractRequirements(lines, title, finalSkills, keywords);

  return {
    title,
    company,
    location,
    salary,
    keywords,
    responsibilities,
    requirements,
    skills: finalSkills
  };
}

export default { parseJobFieldsLocal };

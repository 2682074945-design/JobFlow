// Job description parsing: calls the `job.parse` AI task and normalizes the result
// into the Job.parsed field shape.

export const PARSE_SYSTEM_PROMPT = [
  '你是一名严谨的中文招聘信息解析助手。',
  '任务：从用户提供的岗位描述（JD）原文中提取结构化字段，只返回一个 JSON 对象，不要输出解释、Markdown 或多余文字。',
  '返回格式：{"fields":{"title":"","company":"","location":"","salary":"","keywords":[],"responsibilities":[],"requirements":[],"skills":[]}}。',
  '要求：',
  '1. 只能提取原文中明确出现或可以直接归纳的信息，严禁编造公司名、薪资、地点或岗位要求。',
  '2. 原文没有提供的字段用空字符串或空数组，不要猜测。',
  '3. keywords 是岗位核心关键词（技能、职能方向、业务领域等，最多 10 个）；skills 是明确的专业技能名词（最多 12 个）。',
  '4. responsibilities 是岗位职责条目，requirements 是任职要求条目，每条尽量简洁、保留原文关键信息。',
  '5. 全部使用简体中文（专有名词、技能名可保留英文）。'
].join('\n');

export function buildParseUserPrompt(text) {
  return ['请解析下面的岗位描述（JD），按要求只返回 JSON：', '--- JD 原文开始 ---', String(text ?? ''), '--- JD 原文结束 ---'].join('\n');
}

function cleanText(value, max = 120) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanList(value, limit, itemMax = 200) {
  const source = Array.isArray(value) ? value : typeof value === 'string' && value.trim() ? [value] : [];
  const seen = new Set();
  const out = [];
  for (const item of source) {
    let text = '';
    if (typeof item === 'string') text = item;
    else if (item && typeof item === 'object') text = item.text ?? item.name ?? item.title ?? item.label ?? '';
    else if (typeof item === 'number') text = String(item);
    const cleaned = cleanText(text, itemMax);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

export function normalizeJobFields(raw) {
  let source = raw;
  if (source && typeof source === 'object' && !Array.isArray(source)) {
    if (source.fields && typeof source.fields === 'object' && !Array.isArray(source.fields)) source = source.fields;
  } else {
    source = {};
  }
  return {
    title: cleanText(source.title),
    company: cleanText(source.company),
    location: cleanText(source.location, 80),
    salary: cleanText(source.salary, 80),
    keywords: cleanList(source.keywords, 10, 40),
    responsibilities: cleanList(source.responsibilities, 10),
    requirements: cleanList(source.requirements, 12),
    skills: cleanList(source.skills, 12, 40)
  };
}

function resolveArgs(input, maybeText) {
  if (input && typeof input === 'object' && typeof input.chat === 'function') {
    return { ai: input, text: maybeText };
  }
  const obj = input && typeof input === 'object' ? input : {};
  return { ai: obj.ai, text: obj.text !== undefined ? obj.text : obj.jdText };
}

export async function parseJobFields(input, maybeText) {
  const { ai, text } = resolveArgs(input, maybeText);
  const jdText = typeof text === 'string' ? text : String(text ?? '');
  const payload = { text: jdText };
  const system = PARSE_SYSTEM_PROMPT;
  const user = buildParseUserPrompt(jdText);
  const result = await ai.chat({ task: 'job.parse', payload, system, user });
  const fields = normalizeJobFields(result);
  return { fields };
}

export default { parseJobFields, normalizeJobFields, PARSE_SYSTEM_PROMPT, buildParseUserPrompt };

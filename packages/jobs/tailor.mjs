// Tailored resume generation: calls the `resume.tailor` AI task and guarantees a
// usable resume content object (falls back to a profile deep copy with skills
// re-ordered to match the job when the AI result is empty or malformed).

import { normalizeContent, normalizePhoto, normalizeLayout, normalizeCustomFields, normalizeCustomSections, normalizeSkillLines, normalizeSectionOrder, normalizeSectionTitles } from '../shared/model.mjs';
import { stripPhotoForAI, restoreMediaFields } from '../resume/rules.mjs';

export const TAILOR_SYSTEM_PROMPT = [
  '你是一名严谨的中文简历定制顾问，负责根据目标岗位对候选人的现有简历内容做针对性重组与表达优化。',
  '任务：根据岗位信息（job）、候选人已有经历（profile）和定制模式（mode），只返回一个 JSON 对象，不要输出解释或 Markdown。',
  '返回格式：{"name":"","content":{"basic":{},"layout":{},"customFields":[],"skills":[],"skillLines":[],"items":[]},"changes":[{"section":"","before":"","after":"","reason":""}]}。',
  '要求：',
  '1. 只能重组、强调、改写 profile 中已有的事实；严禁编造不存在的公司、职位、学历、技能、项目、数字或成果。',
  '2. basic 字段与 profile.basic 一致（姓名、联系方式等不得改动）；customFields 中的页头自定义字段必须按原顺序完整保留，不得删除、合并或改写；basic.summary 原有分条换行需保留；sectionOrder、sectionTitles、customSections、skillLines 必须原样保留（skillLines 为原稿技能小标题行，不得合并为「核心技能」或改写标签与内容）。',
  '3. skills 只能从 profile.skills 中选取并重排顺序，把与岗位最相关的技能前置，不得新增简历中不存在的技能。',
  '4. items 只能基于 profile.items 原有条目调整顺序、突出与岗位相关的要点（bullets 可在不改变事实的前提下改写措辞）；缺失但岗位需要的内容不要虚构，可在 changes 的 reason 中标注「[建议补充]」。',
  '5. changes 用中文说明每处调整的 section、修改前 before、修改后 after 与原因 reason。',
  '6. name 为简历名称，默认使用「公司-岗位 定制简历」。',
  '7. 全部使用简体中文（技能名可保留英文）。',
  '8. 若输入文本包含 [[重点]]、[[b:...]]、[[u:...]]、[[bu:...]]、[[h:...]] 等行内格式标记，请原样保留这些标记（旧 [[重点]] 兼容表示加粗+下划线；[[b:...]] 加粗；[[u:...]] 下划线；[[bu:...]] 重点（深色加粗+下划线）；[[h:...]] 小标题（主题蓝加粗并自动留空），不要改写标记文字或丢失角色，不要输出其他 markdown。'
].join('\n');

function truncateJson(value, max = 8000) {
  let json = '';
  try {
    json = JSON.stringify(value ?? {});
  } catch {
    json = String(value ?? '');
  }
  if (!json) json = '{}';
  return json.length > max ? `${json.slice(0, max)}…（内容过长已截断）` : json;
}

export function buildTailorUserPrompt(profile, job, mode, resumeName) {
  const safeProfile = stripPhotoForAI(profile);
  return [
    '请基于候选人已有经历，为该岗位生成一份定制简历（只重排与改写已有事实，禁止编造），按要求只返回 JSON。',
    `定制模式（mode）：${mode || 'standard'}`,
    `期望简历名称（resumeName）：${resumeName || '（由你生成）'}`,
    '--- 岗位信息（job）---',
    truncateJson(job, 4000),
    '--- 候选人经历（profile）---',
    truncateJson(safeProfile, 8000),
    '--- 结束 ---'
  ].join('\n');
}

function cloneJson(value) {
  if (value === null || value === undefined) return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function cleanText(value, max = 200) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanMultiline(value, max = 2000) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function cleanList(value, limit, itemMax = 240) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const cleaned = cleanText(item, itemMax);
    if (!cleaned) continue;
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

function uniqueSkills(list) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const text = cleanText(item, 60);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

export function toResumeContent(profile) {
  const src = profile && typeof profile === 'object' && !Array.isArray(profile) ? profile : {};
  const basicSrc = src.basic && typeof src.basic === 'object' && !Array.isArray(src.basic) ? src.basic : {};
  const basic = {
    name: cleanText(basicSrc.name, 80),
    title: cleanText(basicSrc.title, 120),
    email: cleanText(basicSrc.email, 120),
    phone: cleanText(basicSrc.phone, 60),
    location: cleanText(basicSrc.location, 120),
    summary: cleanMultiline(basicSrc.summary, 2000),
    photo: normalizePhoto(basicSrc.photo)
  };
  const skills = uniqueSkills(src.skills);
  const skillLines = normalizeSkillLines(src.skillLines);
  const items = Array.isArray(src.items) ? cloneJson(src.items) : [];
  const customFields = normalizeCustomFields(src.customFields);
  const customSections = normalizeCustomSections(src.customSections);
  const sectionOrder = normalizeSectionOrder(src.sectionOrder, customSections);
  const sectionTitles = normalizeSectionTitles(src.sectionTitles, customSections);
  return { basic, layout: normalizeLayout(src.layout), customFields, skills, skillLines, items, sectionOrder, sectionTitles, customSections };
}

function jobKeywords(job) {
  const parsed = job && job.parsed && typeof job.parsed === 'object' ? job.parsed : {};
  const terms = [...cleanList(parsed.skills, 12, 40), ...cleanList(parsed.keywords, 10, 40)];
  const out = [];
  const seen = new Set();
  for (const term of terms) {
    const key = term.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

export function reorderSkillsForJob(skills, job) {
  const list = uniqueSkills(skills);
  const terms = jobKeywords(job);
  if (!terms.length) return list;
  const isMatch = (skill) => {
    const key = skill.toLowerCase();
    return terms.some((term) => term && (key === term || key.includes(term) || term.includes(key)));
  };
  const matched = list.filter(isMatch);
  const rest = list.filter((skill) => !isMatch(skill));
  return [...matched, ...rest];
}

export function buildFallbackTailoredContent(profile, job) {
  const content = toResumeContent(profile);
  content.skills = reorderSkillsForJob(content.skills, job);
  return content;
}

export function normalizeTailoredContent(raw, profile) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!('basic' in raw) && !('skills' in raw) && !('items' in raw)) return null;
  const base = toResumeContent(profile);

  const rawBasic = raw.basic && typeof raw.basic === 'object' && !Array.isArray(raw.basic) ? raw.basic : null;
  const basicHasContent = Boolean(
    rawBasic &&
      Object.values(rawBasic).some((value) => typeof value === 'string' && value.trim())
  );
  const rawSkills = Array.isArray(raw.skills) ? uniqueSkills(raw.skills) : [];
  const rawItems = Array.isArray(raw.items)
    ? raw.items.filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    : [];

  if (!basicHasContent && !rawSkills.length && !rawItems.length) return null;

  const basic = { ...base.basic };
  if (basicHasContent) {
    for (const key of ['name', 'title', 'email', 'phone', 'location', 'summary']) {
      if (typeof rawBasic[key] === 'string' && rawBasic[key].trim()) {
        basic[key] = key === 'summary'
          ? cleanMultiline(rawBasic[key], 2000)
          : cleanText(rawBasic[key], 160);
      }
    }
  }
  basic.photo = base.basic.photo;

  return {
    basic,
    layout: base.layout,
    customFields: base.customFields,
    skills: rawSkills.length ? rawSkills : base.skills,
    skillLines: base.skillLines,
    items: rawItems.length ? cloneJson(rawItems) : base.items,
    sectionOrder: base.sectionOrder,
    sectionTitles: base.sectionTitles,
    customSections: base.customSections
  };
}

function normalizeChanges(raw, fallback) {
  if (!Array.isArray(raw)) return fallback;
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const section = cleanText(item.section, 40);
    const before = cleanText(item.before, 600);
    const after = cleanText(item.after, 600);
    const reason = cleanText(item.reason, 400);
    if (!section && !before && !after && !reason) continue;
    out.push({ section: section || 'content', before, after, reason });
    if (out.length >= 12) break;
  }
  return out.length ? out : fallback;
}

function fallbackChanges(baseContent, content, job) {
  const before = baseContent.skills.join('、');
  const after = content.skills.join('、');
  const title = cleanText(job && job.title, 60) || '目标岗位';
  const company = cleanText(job && job.company, 60);
  const target = company ? `${company} ${title}` : title;
  const changes = [];
  if (before !== after) {
    changes.push({
      section: 'skills',
      before,
      after,
      reason: `仅重排已有技能顺序，将更贴近「${target}」的技能前置，未新增任何不存在的技能`
    });
  } else {
    changes.push({
      section: 'summary',
      before: '',
      after: '',
      reason: `AI 定制内容为空，已基于经历库原文生成「${target}」定制简历；建议在简历页补充与岗位相关的量化成果 [建议补充]`
    });
  }
  return changes;
}

export function defaultTailoredName(job, resumeName) {
  const explicit = cleanText(resumeName, 100);
  if (explicit) return explicit;
  const company = cleanText(job && job.company, 40) || '目标公司';
  const title = cleanText(job && job.title, 40) || '目标岗位';
  return `${company}-${title} 定制简历`;
}

export async function tailorResume({ ai, profile, job, mode = 'standard', resumeName } = {}) {
  const safeProfile = profile && typeof profile === 'object' ? profile : {};
  const safeJob = job && typeof job === 'object' ? job : {};
  const sourceContent = normalizeContent(safeProfile);
  const baseContent = toResumeContent(sourceContent);
  const aiProfile = stripPhotoForAI(baseContent);
  const payload = { profile: aiProfile, job: safeJob, mode: mode || 'standard' };
  const system = TAILOR_SYSTEM_PROMPT;
  const user = buildTailorUserPrompt(aiProfile, safeJob, mode, resumeName);

  let result = null;
  try {
    result = await ai.chat({ task: 'resume.tailor', payload, system, user });
  } catch (err) {
    // Fall back to a deterministic re-ordering of the existing profile facts so
    // the user still gets a safe tailored draft when the model is unavailable.
    const fallbackContent = buildFallbackTailoredContent(sourceContent, safeJob);
    const name = defaultTailoredName(safeJob, resumeName);
    const changes = fallbackChanges(baseContent, fallbackContent, safeJob);
    changes.push({
      section: 'note',
      before: '',
      after: '',
      reason: `AI 定制失败（${cleanText(err && err.message, 120) || '未知错误'}），已使用经历库原文兜底，未编造任何内容`
    });
    return { name, content: restoreMediaFields(fallbackContent, sourceContent), changes };
  }

  const normalizedContent = normalizeTailoredContent(result && result.content, sourceContent);
  const content = normalizeContent(
    restoreMediaFields(
      normalizedContent || buildFallbackTailoredContent(sourceContent, safeJob),
      sourceContent
    )
  );
  const fallback = fallbackChanges(baseContent, content, safeJob);
  const changes = normalizedContent ? normalizeChanges(result && result.changes, fallback) : fallback;
  const name = cleanText(result && result.name, 100) || defaultTailoredName(safeJob, resumeName);
  return { name, content, changes };
}

export default {
  tailorResume,
  toResumeContent,
  normalizeTailoredContent,
  buildFallbackTailoredContent,
  reorderSkillsForJob,
  defaultTailoredName,
  TAILOR_SYSTEM_PROMPT,
  buildTailorUserPrompt
};

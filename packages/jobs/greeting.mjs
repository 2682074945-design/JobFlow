// Greeting message generation: calls the `job.greeting` AI task and normalizes
// the result into { text, tips, updatedAt }.

import { nowIso, normalizeProfile } from '../shared/model.mjs';
import { stripPhotoForAI } from '../resume/rules.mjs';

export const GREETING_SYSTEM_PROMPT = [
  '你是一名中文求职沟通顾问，负责帮候选人生成发给招聘方的打招呼话术。',
  '任务：根据岗位信息（job）与候选人经历（profile），只返回一个 JSON 对象，不要输出解释或 Markdown。',
  '返回格式：{"text":"","tips":[]}。',
  '要求：',
  '1. text 是 3–5 句自然、礼貌、简洁的中文打招呼话术，包含候选人称呼/姓名、目标岗位与公司、与岗位最匹配的 1–2 项真实技能或经历，以及期待沟通的结尾。',
  '2. 经历表述只能来自传入 profile 的 items、basic.summary、skills 与 skillLines；严禁编造 profile 中不存在的经历、技能、公司、学历或数据，也严禁把岗位 JD 中的职责、任职要求、技能或条件改写为个人已经具备的经历/能力（例如不得把 JD 的“负责…”“熟悉…”写成“我曾…”“我具备…”）。',
  '3. 如果岗位要求与简历存在差距，不要声称自己具备，可在 tips 中提示如何准备。',
  '4. tips 是 3–5 条中文发送建议，具体且可执行。',
  '5. text 中不得提及候选人的城市/所在地、求职意向/期望岗位/期望工作地点（不要写“目前在XX”“期望在XX工作”“求职意向是XX”等）；profile 的 location/title 仅用于内部理解，不得出现在话术中。',
  '6. 全部使用简体中文（技能名可保留英文）。'
].join('\n');

function nonEmptyText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function nonEmptyList(value) {
  return Array.isArray(value) && value.length > 0;
}

/**
 * D1 读时字段级合并（纯函数，不落盘、不修改入参）：
 * - 身份 name/phone/email：profile 非空值覆盖所选来源；
 * - 城市/求职意向 location/title：profile 非空优先，空则保留来源值；
 * - 经历 items/skills/skillLines/summary：所选来源非空优先，空则回退 profile。
 */
export function mergeGreetingProfile(sourceProfile, profile) {
  const source = normalizeProfile(sourceProfile || {});
  const base = normalizeProfile(profile || {});
  const basic = { ...source.basic };
  for (const field of ['name', 'phone', 'email', 'location', 'title']) {
    if (nonEmptyText(base.basic[field])) basic[field] = base.basic[field];
  }
  if (!nonEmptyText(source.basic.summary) && nonEmptyText(base.basic.summary)) {
    basic.summary = base.basic.summary;
  }
  return {
    ...source,
    basic,
    items: nonEmptyList(source.items) ? source.items : base.items,
    skills: nonEmptyList(source.skills) ? source.skills : base.skills,
    skillLines: nonEmptyList(source.skillLines) ? source.skillLines : base.skillLines
  };
}

function truncateJson(value, max = 6000) {
  let json = '';
  try {
    json = JSON.stringify(value ?? {});
  } catch {
    json = String(value ?? '');
  }
  if (!json) json = '{}';
  return json.length > max ? `${json.slice(0, max)}…（内容过长已截断）` : json;
}

export function buildGreetingUserPrompt(job, profile) {
  return [
    '请为下面这位候选人生成给该岗位招聘方的打招呼话术，按要求只返回 JSON。',
    '--- 岗位信息（job）---',
    truncateJson(job, 4000),
    '--- 候选人经历（profile）---',
    truncateJson(stripPhotoForAI(profile), 8000),
    '--- 结束 ---'
  ].join('\n');
}

function cleanText(value, max = 2000) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function cleanList(value, limit, itemMax = 240) {
  let source = value;
  if (typeof source === 'string') source = [source];
  if (!Array.isArray(source)) return [];
  const out = [];
  for (const item of source) {
    let text = '';
    if (typeof item === 'string') text = item;
    else if (item && typeof item === 'object') text = item.text ?? item.tip ?? item.title ?? item.name ?? '';
    const cleaned = cleanText(text, itemMax);
    if (!cleaned || out.includes(cleaned)) continue;
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

function buildFallbackGreeting(job, profile) {
  const basic = profile && profile.basic && typeof profile.basic === 'object' ? profile.basic : {};
  const name = cleanText(basic.name, 40) || '求职者';
  const title = cleanText(job && job.title, 60) || '该岗位';
  const company = cleanText(job && job.company, 60) || '贵公司';
  const skills = Array.isArray(profile && profile.skills) ? profile.skills.map((s) => cleanText(s, 30)).filter(Boolean).slice(0, 3) : [];
  const text = [
    `您好！我是${name}，看到${company}正在招聘${title}，对这个岗位很感兴趣。`,
    skills.length ? `我具备${skills.join('、')}相关经验，与岗位要求较为契合。` : '我认真阅读了岗位要求，愿意结合已有经历认真准备。',
    '期待有机会和您进一步沟通，感谢您的时间！'
  ].join('');
  return {
    text,
    tips: [
      `发送前确认姓名与联系方式准确，并核对岗位名称「${title}」。`,
      '结合简历中真实的技能与项目经历补充 1–2 个具体成果，不要夸大或编造。',
      '不要在第一条消息里堆砌过长内容，可先建立联系，再按对方需求发送简历或作品集。'
    ]
  };
}

export function normalizeGreeting(raw, fallbackSource = {}) {
  let source = raw;
  if (source && typeof source === 'object' && !Array.isArray(source) && source.greeting && typeof source.greeting === 'object') {
    source = source.greeting;
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) source = {};
  let text = cleanText(source.text, 2000);
  let tips = cleanList(source.tips, 6);
  if (!text) {
    const fallback = buildFallbackGreeting(fallbackSource.job || {}, fallbackSource.profile || {});
    text = fallback.text;
    if (!tips.length) tips = fallback.tips;
  }
  if (!tips.length) {
    tips = [
      '发送前确认姓名与联系方式准确，并结合岗位名称调整开场白。',
      '只提及简历中真实存在的技能和经历，准备一个可量化的案例。',
      '控制第一条消息长度，先建立联系，再根据对方回复发送简历。'
    ];
  }
  return { text, tips, updatedAt: nowIso() };
}

export async function generateGreeting({ ai, job, profile } = {}) {
  const safeJob = job && typeof job === 'object' ? job : {};
  const safeProfile = stripPhotoForAI(profile && typeof profile === 'object' ? profile : {});
  const payload = { job: safeJob, profile: safeProfile };
  const system = GREETING_SYSTEM_PROMPT;
  const user = buildGreetingUserPrompt(safeJob, safeProfile);
  const result = await ai.chat({ task: 'job.greeting', payload, system, user });
  return normalizeGreeting(result, { job: safeJob, profile: safeProfile });
}

export const REVISE_GREETING_SYSTEM_PROMPT = [
  '你是一名中文求职沟通顾问，负责在候选人当前打招呼话术草稿的基础上，按用户给出的修改要求改写。',
  '任务：根据岗位信息（job）、候选人经历（profile）、当前稿（currentText）与修改要求（instruction），只返回一个 JSON 对象，不要输出解释或 Markdown。',
  '返回格式：{"text":"","tips":[]}。',
  '要求：',
  '1. 必须基于当前稿改写，保留当前稿中已有的事实；严格按修改要求调整语气、长度或侧重点。',
  '2. 经历表述只能来自传入 profile 的 items、basic.summary、skills 与 skillLines；严禁编造 profile 中不存在的经历、技能、公司、学历或数据，严禁把岗位 JD 中的职责、任职要求、技能或条件改写为个人经历/能力。',
  '3. text 保持 2–5 句自然、礼貌、简洁的中文打招呼话术。',
  '4. tips 是 2–4 条中文建议，说明本次修改要点以及发送前需要核对的真实信息。',
  '5. text 中不得提及候选人的城市/所在地、求职意向/期望岗位/期望工作地点；profile 的 location/title 不得出现在话术中。',
  '6. 全部使用简体中文（技能名可保留英文）。'
].join('\n');

export function buildReviseGreetingUserPrompt(job, profile, currentText, instruction) {
  return [
    '请基于当前话术草稿，按修改要求改写后返回 JSON。',
    '--- 岗位信息（job）---',
    truncateJson(job, 3000),
    '--- 候选人经历（profile）---',
    truncateJson(stripPhotoForAI(profile), 6000),
    '--- 当前稿（currentText）---',
    truncateJson({ currentText: cleanText(currentText, 3000) }, 3500),
    '--- 修改要求（instruction）---',
    cleanText(instruction, 500) || '（无）',
    '--- 结束 ---'
  ].join('\n');
}

export async function reviseGreeting({ ai, job, profile, currentText, instruction } = {}) {
  const safeJob = job && typeof job === 'object' ? job : {};
  const safeProfile = stripPhotoForAI(profile && typeof profile === 'object' ? profile : {});
  const draft = cleanText(currentText, 4000);
  const instructionText = cleanText(instruction, 500);
  const payload = { job: safeJob, profile: safeProfile, currentText: draft, instruction: instructionText };
  const system = REVISE_GREETING_SYSTEM_PROMPT;
  const user = buildReviseGreetingUserPrompt(safeJob, safeProfile, draft, instructionText);
  const result = await ai.chat({ task: 'job.greeting.revise', payload, system, user });
  return normalizeGreeting(result, { job: safeJob, profile: safeProfile });
}

export default {
  generateGreeting,
  reviseGreeting,
  normalizeGreeting,
  mergeGreetingProfile,
  GREETING_SYSTEM_PROMPT,
  REVISE_GREETING_SYSTEM_PROMPT,
  buildGreetingUserPrompt,
  buildReviseGreetingUserPrompt
};

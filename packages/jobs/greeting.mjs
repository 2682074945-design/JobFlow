// Greeting message generation: calls the `job.greeting` AI task and normalizes
// the result into { text, tips, updatedAt }.

import { nowIso } from '../shared/model.mjs';
import { stripPhotoForAI } from '../resume/rules.mjs';

export const GREETING_SYSTEM_PROMPT = [
  '你是一名中文求职沟通顾问，负责帮候选人生成发给招聘方的打招呼话术。',
  '任务：根据岗位信息（job）与候选人经历（profile），只返回一个 JSON 对象，不要输出解释或 Markdown。',
  '返回格式：{"text":"","tips":[]}。',
  '要求：',
  '1. text 是 3–5 句自然、礼貌、简洁的中文打招呼话术，包含候选人称呼/姓名、目标岗位与公司、与岗位最匹配的 1–2 项真实技能或经历，以及期待沟通的结尾。',
  '2. 严禁编造简历中不存在的经历、技能、公司、学历或数据；只能使用 profile 中已有的信息。',
  '3. 如果岗位要求与简历存在差距，不要声称自己具备，可在 tips 中提示如何准备。',
  '4. tips 是 3–5 条中文发送建议，具体且可执行。',
  '5. 全部使用简体中文（技能名可保留英文）。'
].join('\n');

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

export default { generateGreeting, normalizeGreeting, GREETING_SYSTEM_PROMPT, buildGreetingUserPrompt };

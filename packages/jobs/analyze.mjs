// Job ↔ resume matching analysis: calls the `job.analyze` AI task and normalizes
// the returned analysis (score clamped to 0–100, arrays guaranteed, updatedAt set).

import { nowIso } from '../shared/model.mjs';
import { stripPhotoForAI } from '../resume/rules.mjs';

export const ANALYZE_SYSTEM_PROMPT = [
  '你是一名资深的中文求职顾问，负责评估候选人简历与目标岗位的匹配度。',
  '任务：根据提供的岗位信息（job）与候选人经历（profile），只返回一个 JSON 对象，不要输出解释或 Markdown。',
  '返回格式：{"analysis":{"score":0,"matched":[],"gaps":[],"suggestions":[],"summary":""}}。',
  '要求：',
  '1. score 为 0–100 的整数，表示简历与岗位要求的整体匹配度。',
  '2. matched 列出候选人简历中确实具备且与岗位相关的技能/经历；gaps 列出岗位要求中候选人简历尚未体现的差距。',
  '3. 严禁编造简历中不存在的经历、技能、公司、学历或数据；所有判断必须基于提供的 profile 与 job 内容。',
  '4. suggestions 是 2–4 条具体、可执行的中文建议，只能建议补充真实经历、调整表述或提前准备，不得虚构事实。',
  '5. summary 用 2–3 句中文概括匹配情况、主要差距与下一步重点。',
  '6. 全部使用简体中文（技能名可保留英文）。'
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

export function buildAnalyzeUserPrompt(job, profile) {
  return [
    '请评估下面这位候选人与目标岗位的匹配度，按要求只返回 JSON。',
    '--- 岗位信息（job）---',
    truncateJson(job, 4000),
    '--- 候选人经历（profile）---',
    truncateJson(stripPhotoForAI(profile), 8000),
    '--- 结束 ---'
  ].join('\n');
}

function cleanText(value, max = 200) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanList(value, limit, itemMax = 200) {
  let source = value;
  if (typeof source === 'string') source = [source];
  if (!Array.isArray(source)) return [];
  const seen = new Set();
  const out = [];
  for (const item of source) {
    let text = '';
    if (typeof item === 'string') text = item;
    else if (item && typeof item === 'object') text = item.topic ?? item.text ?? item.title ?? item.name ?? '';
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

function clampScore(value) {
  const num = typeof value === 'number' ? value : Number.parseFloat(value);
  if (!Number.isFinite(num)) return 60;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function normalizeAnalysis(raw) {
  let source = raw;
  if (source && typeof source === 'object' && !Array.isArray(source) && source.analysis && typeof source.analysis === 'object') {
    source = source.analysis;
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) source = {};
  return {
    score: clampScore(source.score),
    matched: cleanList(source.matched, 12, 80),
    gaps: cleanList(source.gaps, 12, 80),
    suggestions: cleanList(source.suggestions, 8, 240),
    summary: cleanText(source.summary, 1200),
    updatedAt: nowIso()
  };
}

export async function analyzeJob({ ai, job, profile } = {}) {
  const safeJob = job && typeof job === 'object' ? job : {};
  const safeProfile = stripPhotoForAI(profile && typeof profile === 'object' ? profile : {});
  const payload = { job: safeJob, profile: safeProfile };
  const system = ANALYZE_SYSTEM_PROMPT;
  const user = buildAnalyzeUserPrompt(safeJob, safeProfile);
  const result = await ai.chat({ task: 'job.analyze', payload, system, user });
  const analysis = normalizeAnalysis(result);
  return { analysis };
}

export default { analyzeJob, normalizeAnalysis, ANALYZE_SYSTEM_PROMPT, buildAnalyzeUserPrompt };

// W1「岗位出题」：题目对象、能力项、题库指纹与复用判定（P0 契约 p0-2）。
// 纯函数为主；仅 planInterviewP0 会按需调用 engine.planInterview（现有模型调用方式不变）。
// 借鉴：旧版 jobflow-kit 的 questionSetFingerprint 输入口径（本项目自有代码，MIT）；
// 题库指纹失效思路参考旧版盘点建议 4，未复制任何许可不清项目的代码或文字。

import { createId } from '../shared/model.mjs';
import { stripPhotoForAI } from '../resume/rules.mjs';
import {
  planInterview,
  normalizeStyle,
  normalizeRound,
  isValidKind,
  inferKind,
  QUESTION_KINDS,
} from './engine.mjs';

export const FINGERPRINT_VERSION = 'p0-fp-1';
export const FINGERPRINT_PREFIX = 'qf_v1_';
export const QUESTION_SOURCES = ['job', 'resume', 'behavior', 'knowledge'];
export const QUESTION_ORIGINS = ['planned', 'follow_up', 'retry', 'practice'];

function str(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function arr(v) {
  return Array.isArray(v) ? v : [];
}

function normText(v) {
  return str(v)
    .replace(/\s+/g, ' ')
    .replace(/\s*([，。；：、！？（）【】《》])\s*/g, '$1')
    .trim();
}

function normList(v) {
  return arr(v).map(normText).filter(Boolean);
}

/** 确定性字符串 hash（FNV-1a 32 位，输出 base36；纯函数、无随机/时间依赖）。 */
export function stableHash(text) {
  const source = String(text == null ? '' : text);
  let hash = 2166136261;
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // 混入长度，降低短串/长串截断碰撞概率
  hash ^= source.length;
  hash = Math.imul(hash, 16777619);
  return (hash >>> 0).toString(36);
}

function stableStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/** 归一化岗位关键内容为稳定字符串：id/标题/公司/解析字段/JD 前 5000 字。 */
export function buildJobKey(job) {
  if (!job || typeof job !== 'object') {
    return stableStringify({ id: '', title: '', company: '', parsed: { skills: [], keywords: [], responsibilities: [], requirements: [] }, jdText: '' });
  }
  const parsed = job.parsed && typeof job.parsed === 'object' ? job.parsed : {};
  return stableStringify({
    id: normText(job.id),
    title: normText(job.title),
    company: normText(job.company),
    parsed: {
      skills: normList(parsed.skills),
      keywords: normList(parsed.keywords),
      responsibilities: normList(parsed.responsibilities),
      requirements: normList(parsed.requirements),
    },
    jdText: normText(job.jdText).slice(0, 5000),
  });
}

/** 简历版本快照标识：{ resumeId, name, hash }；hash 忽略照片与 lockedAt 等非内容字段。 */
export function buildResumeVersionKey(resumeSnapshot) {
  const snap = resumeSnapshot && typeof resumeSnapshot === 'object' ? resumeSnapshot : {};
  const content =
    snap.content && typeof snap.content === 'object' && !Array.isArray(snap.content)
      ? snap.content
      : snap;
  const stripped = stripPhotoForAI(content);
  return {
    resumeId: str(snap.resumeId || snap.id),
    name: str(snap.name),
    hash: stableHash(stableStringify(stripped || {})),
  };
}

/** 指纹输入摘要（§2.1 fingerprintInput）。 */
export function fingerprintInputOf({ job = null, resumeSnapshot = null, round = '综合', style = 'standard' } = {}) {
  const jobKeyHash = stableHash(buildJobKey(job));
  const resumeKey = buildResumeVersionKey(resumeSnapshot);
  return {
    jobId: str(job && job.id),
    jobTitle: str(job && job.title),
    company: str(job && job.company),
    jobKeyHash,
    resumeId: resumeKey.resumeId,
    resumeName: resumeKey.name,
    resumeHash: resumeKey.hash,
    round: normalizeRound(round),
    style: normalizeStyle(style),
    version: FINGERPRINT_VERSION,
  };
}

/** 题库指纹 = 岗位关键内容 + 简历版本内容 + 轮次 + 风格；任一变化即失效。 */
export function questionSetFingerprint({ job = null, resumeSnapshot = null, round = '综合', style = 'standard' } = {}) {
  const input = fingerprintInputOf({ job, resumeSnapshot, round, style });
  const joined = [input.jobKeyHash, input.resumeHash, input.round, input.style].join('|');
  return `${FINGERPRINT_PREFIX}${stableHash(joined)}`;
}

function savedFingerprintOf(saved) {
  if (typeof saved === 'string') return saved.trim();
  if (saved && typeof saved === 'object') {
    return str(saved.questionSetFingerprint || saved.fingerprint || (saved.questionSet && saved.questionSet.fingerprint));
  }
  return '';
}

function currentFingerprintOf(current) {
  if (typeof current === 'string') return current.trim();
  if (current && typeof current === 'object') {
    const direct = str(current.questionSetFingerprint || current.fingerprint);
    if (direct) return direct;
    if ('job' in current || 'resumeSnapshot' in current || 'resume' in current) {
      return questionSetFingerprint({
        job: current.job || null,
        resumeSnapshot: current.resumeSnapshot || current.resume || null,
        round: current.round,
        style: current.style,
      });
    }
  }
  return '';
}

/** saved 指纹缺失或与当前不一致 → true（旧数据无指纹视为失效，可重建）。 */
export function isQuestionSetStale(saved, current) {
  const a = savedFingerprintOf(saved);
  const b = currentFingerprintOf(current);
  if (!a || !b) return true;
  return a !== b;
}

const COMPETENCY_BY_KIND = {
  opening: '自我表达',
  resume: '经历复盘',
  job: '岗位理解',
  behavior: '行为面试',
  technical: '专业技能',
  reverse: '反问',
};

/** 题目能力项（展示/复练选择用；不写回旧数据）。 */
export function competencyForQuestion({ kind, text = '', job = null } = {}) {
  const k = isValidKind(kind) ? kind : inferKind(str(text), 0);
  return COMPETENCY_BY_KIND[k] || '综合能力';
}

function inferSource(kind) {
  if (kind === 'resume') return 'resume';
  if (kind === 'job') return 'job';
  if (kind === 'technical') return 'knowledge';
  return 'behavior';
}

function normalizeResumeVersion(resumeVersion) {
  if (!resumeVersion || typeof resumeVersion !== 'object') return null;
  return {
    resumeId: str(resumeVersion.resumeId || resumeVersion.id),
    name: str(resumeVersion.name),
    lockedAt: str(resumeVersion.lockedAt),
    contentHash: str(resumeVersion.contentHash || resumeVersion.hash),
  };
}

/** 组装 §2.2 完整题目对象；非追问 rootId=id。 */
export function buildQuestionObject({
  id = null,
  index = 0,
  text = '',
  kind = '',
  isFollowUp = false,
  rootId = null,
  at = null,
  origin = null,
  source = null,
  sourceJobId = null,
  sourceJobTitle = '',
  sourceCompany = '',
  resumeVersion = null,
  competency = '',
  fingerprint = '',
  retryOfQuestionId = null,
} = {}) {
  const qid = str(id) || createId('q');
  const idx = Number.isFinite(Number(index)) ? Math.max(0, Math.round(Number(index))) : 0;
  const cleanText = str(text);
  const follow = Boolean(isFollowUp);
  const k = isValidKind(kind) ? kind : inferKind(cleanText, idx);
  const question = {
    id: qid,
    index: idx,
    text: cleanText,
    kind: k,
    answer: '',
    askedAt: at || null,
    answeredAt: null,
    evaluation: null,
    isFollowUp: follow,
    rootId: follow ? str(rootId) || null : qid,
    sourceJobId: str(sourceJobId) || null,
    sourceJobTitle: str(sourceJobTitle),
    sourceCompany: str(sourceCompany),
    resumeVersion: normalizeResumeVersion(resumeVersion),
    competency: str(competency) || competencyForQuestion({ kind: k, text: cleanText }),
    fingerprint: str(fingerprint),
    source: QUESTION_SOURCES.includes(source) ? source : inferSource(k),
    origin: QUESTION_ORIGINS.includes(origin) ? origin : follow ? 'follow_up' : 'planned',
  };
  if (str(retryOfQuestionId)) question.retryOfQuestionId = str(retryOfQuestionId);
  return question;
}

function normalizePlannedItem(item, fallbackIndex = 0) {
  if (!item) return null;
  const src = typeof item === 'string' ? { text: item } : item;
  if (!src || typeof src !== 'object') return null;
  const text = str(src.text || src.question);
  if (!text) return null;
  const kind = isValidKind(src.kind) ? src.kind : inferKind(text, fallbackIndex);
  return {
    text,
    kind,
    competency: str(src.competency) || competencyForQuestion({ kind, text }),
    source: QUESTION_SOURCES.includes(src.source) ? src.source : inferSource(kind),
  };
}

function plannedOfInterview(previousInterview) {
  if (!previousInterview || typeof previousInterview !== 'object') return [];
  const raw = Array.isArray(previousInterview.planned)
    ? previousInterview.planned
    : arr(previousInterview.questions).filter((q) => q && !q.isFollowUp);
  return arr(raw).map((item, i) => normalizePlannedItem(item, i)).filter(Boolean);
}

/**
 * 岗位出题 P0：岗位关键内容 + 简历快照生成题单；指纹一致且未强制重出时复用原 planned（不调 AI）。
 * @returns {{ planned: Array<{text:string,kind:string,competency:string,source:string}>, fingerprint: string, fingerprintInput: object, reused: boolean }}
 */
export async function planInterviewP0({
  ai,
  job = null,
  resume = null,
  style = 'standard',
  round = '综合',
  durationMin = 15,
  knowledge = [],
  previousInterview = null,
  forceReplan = false,
  at = null,
} = {}) {
  const normalizedStyle = normalizeStyle(style);
  const normalizedRound = normalizeRound(round);
  const fingerprintInput = fingerprintInputOf({
    job,
    resumeSnapshot: resume,
    round: normalizedRound,
    style: normalizedStyle,
  });
  const fingerprint = questionSetFingerprint({
    job,
    resumeSnapshot: resume,
    round: normalizedRound,
    style: normalizedStyle,
  });
  const previousPlanned = plannedOfInterview(previousInterview);
  const canReuse =
    Boolean(previousInterview) &&
    !forceReplan &&
    previousPlanned.length > 0 &&
    !isQuestionSetStale(previousInterview.questionSetFingerprint, fingerprint);

  if (canReuse) {
    return {
      planned: previousPlanned,
      fingerprint,
      fingerprintInput,
      reused: true,
    };
  }

  const plan = await planInterview({
    ai,
    job,
    resume,
    style: normalizedStyle,
    round: normalizedRound,
    durationMin,
    knowledge,
  });
  const planned = arr(plan && plan.questions)
    .map((item, i) => normalizePlannedItem(item, i))
    .filter(Boolean);
  return {
    planned,
    fingerprint,
    fingerprintInput,
    reused: false,
  };
}

export default {
  FINGERPRINT_VERSION,
  FINGERPRINT_PREFIX,
  QUESTION_SOURCES,
  QUESTION_ORIGINS,
  QUESTION_KINDS,
  stableHash,
  buildJobKey,
  buildResumeVersionKey,
  fingerprintInputOf,
  questionSetFingerprint,
  isQuestionSetStale,
  competencyForQuestion,
  buildQuestionObject,
  planInterviewP0,
};

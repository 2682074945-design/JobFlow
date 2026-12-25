// 模拟面试 P0 · 会话模式（real / practice）与快照解析
// 借鉴：
// - chen3tu/interview-master-skill（MIT）interview-practice / interview-review 将正式模拟、专项训练、
//   复盘拆成独立入口，正式模拟隐藏参考答案、练习不污染真实评估。本文件仅借鉴该结构与隔离思路，未复制文本或代码。
// - noamseg/interview-coach-skill（MIT）mock 与 practice 分离、coached 状态不混入真实表现。
import {
  ATTEMPT_MODES,
  INTERVIEW_MODES,
  PRACTICE_SCOPES,
  isAttemptMode,
  isInterviewMode,
  isPracticeScope
} from '../shared/model.mjs';
import { stripPhotoForAI } from '../resume/rules.mjs';

function cloneJson(value) {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanStr(value, max = 400) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function p0Error(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

/** 确定性字符串 hash（FNV-1a 32bit + 长度混合，输出 base36）。与 W1 p0-plan.stableHash 同算法，便于跨模块对齐。 */
export function stableHash(text) {
  const source = String(text == null ? '' : text);
  let hash = 2166136261;
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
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

/** 简历快照内容摘要（忽略照片与 lockedAt，与 W1 buildResumeVersionKey 口径一致）。 */
export function snapshotContentHash(snapshot) {
  const snap = isPlainObject(snapshot) ? snapshot : {};
  const content = isPlainObject(snap.content) ? snap.content : snap;
  const stripped = stripPhotoForAI(content);
  return stableHash(stableStringify(stripped || {}));
}

export function resumeVersionOfSnapshot(snapshot, at = null) {
  const snap = isPlainObject(snapshot) ? snapshot : {};
  return {
    resumeId: snap.resumeId || null,
    name: cleanStr(snap.name, 200) || '简历快照',
    lockedAt: snap.lockedAt || at || '',
    contentHash: snapshotContentHash(snap)
  };
}

/** 缺省/空 → 'real'；非法 → 抛 { code:'INVALID_MODE', status:400 }。 */
export function normalizeInterviewMode(input) {
  if (input === undefined || input === null) return 'real';
  if (typeof input !== 'string') {
    throw p0Error(400, 'INVALID_MODE', '面试模式无效，可选 real / practice');
  }
  const raw = input.trim().toLowerCase();
  if (!raw) return 'real';
  if (!isInterviewMode(raw)) {
    throw p0Error(400, 'INVALID_MODE', '面试模式无效，可选 real / practice');
  }
  return raw;
}

/** → { scope:'full'|'single_ability', ability, baseInterviewId, baseQuestionId } */
export function normalizePracticeInput(input) {
  if (input === undefined || input === null || input === '') {
    return { scope: 'full', ability: '', baseInterviewId: null, baseQuestionId: null };
  }
  if (!isPlainObject(input)) {
    throw p0Error(400, 'INVALID_PRACTICE_SCOPE', '专项训练参数格式无效');
  }
  const rawScope = input.scope === undefined || input.scope === null || input.scope === '' ? 'full' : input.scope;
  if (typeof rawScope !== 'string') {
    throw p0Error(400, 'INVALID_PRACTICE_SCOPE', '专项训练范围无效，可选 full / single_ability');
  }
  const scope = rawScope.trim();
  if (!isPracticeScope(scope)) {
    throw p0Error(400, 'INVALID_PRACTICE_SCOPE', '专项训练范围无效，可选 full / single_ability');
  }
  const ability = cleanStr(input.ability, 80);
  if (scope === 'single_ability' && !ability) {
    throw p0Error(400, 'INVALID_PRACTICE_SCOPE', '单一能力训练需要选择一个能力项');
  }
  return {
    scope,
    ability,
    baseInterviewId: cleanStr(input.baseInterviewId, 120) || null,
    baseQuestionId: cleanStr(input.baseQuestionId, 120) || null
  };
}

/** 缺省空 → 'independent'；非法 → 抛 { code:'INVALID_ATTEMPT_MODE', status:400 }。 */
export function normalizeAttemptMode(input) {
  if (input === undefined || input === null) return 'independent';
  if (typeof input !== 'string') {
    throw p0Error(400, 'INVALID_ATTEMPT_MODE', '复练方式无效，可选 independent / hinted / after_example');
  }
  const raw = input.trim();
  if (!raw) return 'independent';
  if (!isAttemptMode(raw)) {
    throw p0Error(400, 'INVALID_ATTEMPT_MODE', '复练方式无效，可选 independent / hinted / after_example');
  }
  return raw;
}

const ATTEMPT_RANK = { independent: 0, hinted: 1, after_example: 2 };

/**
 * 协助等级只升不降：'hint' → 'hinted'；'example' → 'after_example'。
 * 借鉴 chen3tu/interview-master-skill（MIT）tests 中“协助等级不能降级”的复测约束。
 */
export function escalateAttemptMode(current, event) {
  const base = isAttemptMode(current) ? current : 'independent';
  const ev = String(event == null ? '' : event).trim().toLowerCase();
  let target = base;
  if (ev === 'hint' || ev === 'hinted') target = 'hinted';
  else if (ev === 'example' || ev === 'after_example' || ev === 'demonstrated') target = 'after_example';
  if (target !== base && ATTEMPT_RANK[target] > ATTEMPT_RANK[base]) return target;
  return base;
}

function normalizeResumeSnapshot(resume, at) {
  return {
    resumeId: resume.id || null,
    name: cleanStr(resume.name, 200) || '未命名简历',
    content: cloneJson(isPlainObject(resume.content) ? resume.content : {}),
    lockedAt: at
  };
}

function normalizeProfileSnapshot(profile, at) {
  return {
    resumeId: null,
    name: '个人经历库',
    content: cloneJson(isPlainObject(profile) ? profile : {}),
    lockedAt: at
  };
}

function normalizeStoredSnapshot(snapshot, at) {
  if (!isPlainObject(snapshot) || !isPlainObject(snapshot.content)) return null;
  return {
    resumeId: snapshot.resumeId || null,
    name: cleanStr(snapshot.name, 200) || '简历快照',
    content: cloneJson(snapshot.content),
    lockedAt: snapshot.lockedAt || at
  };
}

function snapshotRefOf(source, snapshot, extra = {}) {
  const ref = {
    source,
    resumeId: snapshot && snapshot.resumeId ? snapshot.resumeId : null,
    name: snapshot && snapshot.name ? snapshot.name : '简历快照',
    lockedAt: snapshot && snapshot.lockedAt ? snapshot.lockedAt : ''
  };
  if (source === 'application') ref.applicationId = extra.applicationId || null;
  return ref;
}

/**
 * 解析本次会话应使用的简历快照（深拷贝，不返回投递对象的引用）。
 * real：投递快照优先（applications 中 jobId 匹配且 resumeSnapshot.content 为对象，按 updatedAt 降序），
 *       sourceApplicationId=app.id；否则指定 resumeId；否则 profile。
 * practice：显式 resumeId → 该简历快照（可选其他版本，不读投递快照）；
 *           否则 practice.baseInterviewId 的会话快照；否则原会话快照；否则 profile。
 */
export function resolveModeSnapshot({
  mode,
  jobId = null,
  resumeId = null,
  practice = null,
  jobs = [],
  resumes = [],
  applications = [],
  interviews = [],
  profile = null,
  at = new Date().toISOString()
} = {}) {
  const normalizedMode = normalizeInterviewMode(mode);
  const cleanJobId = cleanStr(jobId, 120) || null;
  const cleanResumeId = cleanStr(resumeId, 120) || null;
  const resumeList = toArray(resumes).filter((r) => r && typeof r === 'object');
  const interviewList = toArray(interviews).filter((it) => it && typeof it === 'object');
  const appList = toArray(applications).filter((a) => a && typeof a === 'object');

  const findResumeSnapshot = (id) => {
    const resume = resumeList.find((r) => r.id === id);
    if (!resume) throw p0Error(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
    return normalizeResumeSnapshot(resume, at);
  };

  if (normalizedMode === 'real') {
    if (cleanJobId) {
      const withSnapshot = appList
        .filter(
          (a) =>
            a.jobId === cleanJobId &&
            isPlainObject(a.resumeSnapshot) &&
            isPlainObject(a.resumeSnapshot.content)
        )
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      if (withSnapshot.length) {
        const app = withSnapshot[0];
        const snapshot = normalizeStoredSnapshot(app.resumeSnapshot, at);
        return {
          mode: 'real',
          snapshot,
          snapshotRef: snapshotRefOf('application', snapshot, { applicationId: app.id || null }),
          sourceApplicationId: app.id || null,
          practice: null
        };
      }
    }
    if (cleanResumeId) {
      const snapshot = findResumeSnapshot(cleanResumeId);
      return {
        mode: 'real',
        snapshot,
        snapshotRef: snapshotRefOf('resume', snapshot),
        sourceApplicationId: null,
        practice: null
      };
    }
    const snapshot = normalizeProfileSnapshot(profile, at);
    return {
      mode: 'real',
      snapshot,
      snapshotRef: snapshotRefOf('profile', snapshot),
      sourceApplicationId: null,
      practice: null
    };
  }

  const normalizedPractice = normalizePracticeInput(practice);
  if (cleanResumeId) {
    const snapshot = findResumeSnapshot(cleanResumeId);
    return {
      mode: 'practice',
      snapshot,
      snapshotRef: snapshotRefOf('resume', snapshot),
      sourceApplicationId: null,
      practice: normalizedPractice
    };
  }
  if (normalizedPractice.baseInterviewId) {
    const base = interviewList.find((it) => it.id === normalizedPractice.baseInterviewId);
    if (!base) throw p0Error(404, 'INTERVIEW_NOT_FOUND', '作为练习依据的面试会话不存在或已被删除');
    const snapshot = normalizeStoredSnapshot(base.resumeSnapshot, at);
    if (snapshot) {
      return {
        mode: 'practice',
        snapshot,
        snapshotRef: snapshotRefOf('interview', snapshot),
        sourceApplicationId: null,
        practice: normalizedPractice
      };
    }
  }
  const snapshot = normalizeProfileSnapshot(profile, at);
  return {
    mode: 'practice',
    snapshot,
    snapshotRef: snapshotRefOf('profile', snapshot),
    sourceApplicationId: null,
    practice: normalizedPractice
  };
}

/** 再练一次 / 原题复练永远进入 practice，不计入真实进度。 */
export function modeForRetry() {
  return 'practice';
}

export function isPracticeInterview(interview) {
  return Boolean(interview && typeof interview === 'object' && interview.mode === 'practice');
}

/** 旧数据无 mode 按 real 处理。 */
export function splitRealPractice(interviews = []) {
  const real = [];
  const practice = [];
  for (const item of toArray(interviews)) {
    if (!item || typeof item !== 'object') continue;
    if (isPracticeInterview(item)) practice.push(item);
    else real.push(item);
  }
  return { real, practice };
}

export function filterRealInterviews(interviews = []) {
  return splitRealPractice(interviews).real;
}

/** 隔离键 `${jobId}|${resumeHash}|${questionId}`：跨岗位同名题、不同简历版本互不串写。 */
export function buildRetryScopeKey({ jobId = null, resumeSnapshot = null, question = null, resumeVersion = null } = {}) {
  const cleanJobId = cleanStr(jobId, 120) || 'no-job';
  let resumeHash = '';
  if (isPlainObject(resumeVersion) && resumeVersion.contentHash) {
    const rid = cleanStr(resumeVersion.resumeId, 120);
    resumeHash = rid ? `${resumeVersion.contentHash}:${rid}` : String(resumeVersion.contentHash);
  } else if (isPlainObject(resumeSnapshot)) {
    const rid = cleanStr(resumeSnapshot.resumeId, 120);
    const contentHash = snapshotContentHash(resumeSnapshot);
    resumeHash = rid ? `${contentHash}:${rid}` : contentHash;
  } else {
    resumeHash = stableHash('no-resume');
  }
  const q = isPlainObject(question) ? question : {};
  const qid = cleanStr(q.id || q.questionId, 120) || 'no-question';
  return `${cleanJobId}|${resumeHash}|${qid}`;
}

export const P0_MODE_EXPORTS = Object.freeze({
  INTERVIEW_MODES,
  ATTEMPT_MODES,
  PRACTICE_SCOPES
});

export default {
  stableHash,
  normalizeInterviewMode,
  normalizePracticeInput,
  normalizeAttemptMode,
  escalateAttemptMode,
  resolveModeSnapshot,
  modeForRetry,
  isPracticeInterview,
  splitRealPractice,
  filterRealInterviews,
  buildRetryScopeKey
};

// Job search analytics: funnel / ever-current calculation, direction & resume
// version breakdowns, interview statistics and AI weekly summary.
import { STAGES, STAGE_LABELS } from '../shared/model.mjs';

export const PROGRESS_STAGES = ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer'];
export const REJECTED_STAGE = 'rejected';
export const FUNNEL_STAGES = STAGES.includes(REJECTED_STAGE)
  ? [...PROGRESS_STAGES, REJECTED_STAGE]
  : [...PROGRESS_STAGES];

const FALLBACK_LABELS = {
  todo: '待投递',
  contacted: '已联系',
  resume_sent: '已发简历',
  interviewing: '面试中',
  offer: '已获 Offer',
  rejected: '未通过'
};

export const DIMENSION_KEYS = ['content', 'structure', 'evidence', 'depth', 'clarity'];
const DIMENSION_LABELS = {
  content: '内容完整度',
  structure: '结构逻辑',
  evidence: '论据支撑',
  depth: '思考深度',
  clarity: '表达清晰度'
};

export const WEEKLY_SYSTEM_PROMPT = [
  '你是一名严谨的中文求职数据分析顾问。',
  '任务：根据用户提供的求职统计 JSON（stats），输出一份简洁的中文周报，只返回 JSON 对象，不要输出解释或 Markdown。',
  '返回格式：{"summary":"","suggestions":[]}。',
  '要求：',
  '1. summary 为 2–4 句中文总结，必须引用 stats 中真实存在的数字（岗位数、投递数、已发简历数、面试数、Offer 数、方向、简历版本表现、模拟面试得分等）。',
  '2. 只能基于 stats 中提供的数据做陈述与推断，不得编造 stats 中不存在的公司、经历、技能或数字。',
  '3. 若样本量较小（投递数少于 3），必须明确提示样本有限，不做过度确定的结论。',
  '4. suggestions 为 2–4 条具体、可执行的中文建议，结合当前漏斗转化与薄弱项。',
  '5. 全部使用简体中文。'
].join('\n');

export function buildWeeklyUserPrompt(stats) {
  let json = '';
  try {
    json = JSON.stringify(stats || {});
  } catch {
    json = '{}';
  }
  return [
    '请根据下面的求职统计数据生成周报总结与建议，按要求只返回 JSON。',
    '--- stats ---',
    json,
    '--- 结束 ---'
  ].join('\n');
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function stageLabel(stage) {
  const labels = STAGE_LABELS && typeof STAGE_LABELS === 'object' ? STAGE_LABELS : {};
  return labels[stage] || FALLBACK_LABELS[stage] || String(stage || '');
}

function clampPercent(value, total) {
  if (!total || !Number.isFinite(total) || total <= 0) return 0;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((num / total) * 100)));
}

function round1(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10) / 10;
}

function clampScore(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function cleanText(value, max = 400) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).trim().slice(0, max);
}

/**
 * Highest progress stage index this application has ever reached.
 * - `todo` (index 0) is the baseline for every application.
 * - Only `type === 'stage'` events with a forward `to` stage raise the index;
 *   `rejected` never raises it, while `offer` (index 4) counts as having
 *   reached interviewing as well.
 */
export function reachedIndex(app) {
  if (!app || typeof app !== 'object') return -1;
  let best = 0;
  if (PROGRESS_STAGES.includes(app.stage)) {
    best = Math.max(best, PROGRESS_STAGES.indexOf(app.stage));
  }
  for (const event of toArray(app.events)) {
    if (!event || typeof event !== 'object' || event.type !== 'stage') continue;
    const to = typeof event.to === 'string' ? event.to : '';
    if (PROGRESS_STAGES.includes(to)) {
      best = Math.max(best, PROGRESS_STAGES.indexOf(to));
    }
  }
  return best;
}

export function hasReached(app, stage) {
  const idx = PROGRESS_STAGES.indexOf(stage);
  if (idx < 0) return false;
  return reachedIndex(app) >= idx;
}

/**
 * Funnel: ever = applications that ever reached the stage (deduplicated),
 * current = applications whose current stage is exactly that stage.
 * `rejected` is reported separately with ever = current = current rejected count.
 */
export function computeFunnel(applications) {
  const apps = toArray(applications).filter((app) => app && typeof app === 'object');
  return FUNNEL_STAGES.map((stage) => {
    if (stage === REJECTED_STAGE) {
      const count = apps.filter((app) => app.stage === REJECTED_STAGE).length;
      return { stage, label: stageLabel(stage), ever: count, current: count };
    }
    const idx = PROGRESS_STAGES.indexOf(stage);
    const ever = apps.filter((app) => reachedIndex(app) >= idx).length;
    const current = apps.filter((app) => app.stage === stage).length;
    return { stage, label: stageLabel(stage), ever, current };
  });
}

function buildDirections(apps, jobList) {
  const jobById = new Map();
  for (const job of jobList) {
    if (job && job.id) jobById.set(job.id, job);
  }
  const interviewingIdx = PROGRESS_STAGES.indexOf('interviewing');
  const groups = new Map();
  for (const app of apps) {
    const job = jobById.get(app.jobId);
    const parsed = job && job.parsed && typeof job.parsed === 'object' ? job.parsed : {};
    const skills = toArray(parsed.skills).map((s) => cleanText(s, 40)).filter(Boolean);
    const keywords = toArray(parsed.keywords).map((s) => cleanText(s, 40)).filter(Boolean);
    const key = skills[0] || keywords[0] || '其他';
    let group = groups.get(key);
    if (!group) {
      group = { key, label: key, count: 0, interviewCount: 0 };
      groups.set(key, group);
    }
    group.count += 1;
    if (reachedIndex(app) >= interviewingIdx) group.interviewCount += 1;
  }
  return [...groups.values()]
    .map((group) => ({
      key: group.key,
      label: group.label,
      count: group.count,
      interviewCount: group.interviewCount,
      interviewRate: clampPercent(group.interviewCount, group.count)
    }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, 'zh-CN'));
}

function buildResumeVersions(apps, resumeList) {
  const sentIdx = PROGRESS_STAGES.indexOf('resume_sent');
  const interviewingIdx = PROGRESS_STAGES.indexOf('interviewing');
  const resumeById = new Map();
  for (const resume of resumeList) {
    if (resume && resume.id) resumeById.set(resume.id, resume);
  }
  const groups = new Map();
  for (const app of apps) {
    if (reachedIndex(app) < sentIdx) continue;
    const snapshot = app.resumeSnapshot && typeof app.resumeSnapshot === 'object' ? app.resumeSnapshot : null;
    const resumeId =
      (snapshot && typeof snapshot.resumeId === 'string' && snapshot.resumeId.trim()) ||
      (typeof app.resumeId === 'string' && app.resumeId.trim()) ||
      '';
    let name = snapshot && typeof snapshot.name === 'string' ? snapshot.name.trim() : '';
    if (!name && resumeId) {
      const resume = resumeById.get(resumeId);
      name = resume && typeof resume.name === 'string' ? resume.name.trim() : '';
    }
    if (!name) name = '未命名简历';
    const mapKey = resumeId || `name:${name}`;
    let group = groups.get(mapKey);
    if (!group) {
      group = { resumeId, name, sentCount: 0, interviewCount: 0 };
      groups.set(mapKey, group);
    }
    group.sentCount += 1;
    if (reachedIndex(app) >= interviewingIdx) group.interviewCount += 1;
  }
  return [...groups.values()]
    .map((group) => ({
      resumeId: group.resumeId,
      name: group.name,
      sentCount: group.sentCount,
      interviewCount: group.interviewCount,
      interviewRate: clampPercent(group.interviewCount, group.sentCount)
    }))
    .sort((a, b) => b.sentCount - a.sentCount || a.name.localeCompare(b.name, 'zh-CN'));
}

function buildGreetings(apps, jobList) {
  const appByJob = new Map();
  for (const app of apps) {
    if (!app.jobId) continue;
    const existing = appByJob.get(app.jobId);
    if (!existing) appByJob.set(app.jobId, app);
    else {
      // 唯一性以最早创建或任意一条为准；这里保留第一个，同时若已有更推进的记录则优先
      if (reachedIndex(app) > reachedIndex(existing)) appByJob.set(app.jobId, app);
    }
  }
  const out = [];
  for (const job of jobList) {
    if (!job || typeof job !== 'object') continue;
    const app = appByJob.get(job.id) || null;
    const greeting = job.greeting && typeof job.greeting === 'object' ? job.greeting : null;
    const hasGreeting = Boolean(greeting && cleanText(greeting.text, 4000));
    if (!app && !hasGreeting) continue;

    let replied = false;
    if (app) {
      const stageIdx = PROGRESS_STAGES.indexOf(app.stage);
      if (stageIdx >= 1) replied = true;
      if (!replied) {
        replied = toArray(app.events).some((event) => {
          if (!event || typeof event !== 'object' || event.type !== 'stage') return false;
          const toIdx = PROGRESS_STAGES.indexOf(event.to);
          return toIdx >= 1;
        });
      }
    }
    out.push({
      jobId: job.id || '',
      company: cleanText(job.company, 120),
      title: cleanText(job.title, 120),
      stage: app ? cleanText(app.stage, 40) || 'todo' : '',
      hasGreeting,
      replied
    });
  }
  return out;
}

function isCompletedInterview(interview) {
  if (!interview || typeof interview !== 'object') return false;
  if (interview.status === 'completed') return true;
  return Boolean(interview.report && typeof interview.report === 'object');
}

function isPracticeInterview(interview) {
  return Boolean(interview && typeof interview === 'object' && interview.mode === 'practice');
}

function numericScore(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null;
}

/** 练习（专项训练）单独统计：不计入真实模拟面试能力与成长趋势。 */
function buildPracticeStats(interviewList) {
  const completed = interviewList.filter((it) => isCompletedInterview(it) && isPracticeInterview(it));
  let scoredCount = 0;
  let sum = 0;
  for (const interview of completed) {
    const report = interview.report && typeof interview.report === 'object' ? interview.report : {};
    const overall = numericScore(report.overallScore);
    if (overall !== null) {
      scoredCount += 1;
      sum += overall;
    }
  }
  return {
    count: completed.length,
    scoredCount,
    avgScore: scoredCount ? round1(sum / scoredCount) : 0
  };
}

function buildInterviewStats(interviewList) {
  // 真实进度/模拟面试能力只统计 real（旧数据无 mode 按 real）；practice 单独返回，不混入真实统计。
  const realList = interviewList.filter((item) => !isPracticeInterview(item));
  const practiceList = interviewList.filter((item) => isPracticeInterview(item));
  const completed = realList.filter(isCompletedInterview);
  const sums = {};
  const counts = {};
  for (const key of DIMENSION_KEYS) {
    sums[key] = 0;
    counts[key] = 0;
  }
  const trend = [];
  const weaknessCounts = new Map();
  const weaknessOrder = new Map();
  let order = 0;

  for (const interview of completed) {
    const report = interview.report && typeof interview.report === 'object' ? interview.report : {};
    const dims = report.dimensions && typeof report.dimensions === 'object' ? report.dimensions : {};
    for (const key of DIMENSION_KEYS) {
      const raw = Number(dims[key]);
      if (Number.isFinite(raw)) {
        const value = Math.max(0, Math.min(100, raw));
        sums[key] += value;
        counts[key] += 1;
      }
    }

    const rawDate = cleanText(interview.endedAt || interview.updatedAt || interview.startedAt, 40);
    const dateMatch = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
    if (dateMatch) {
      trend.push({ date: dateMatch[1], score: clampScore(report.overallScore) });
    }

    const weaknesses = toArray(report.weaknesses);
    for (const entry of weaknesses) {
      let topic = '';
      if (typeof entry === 'string') topic = entry.trim();
      else if (entry && typeof entry === 'object') {
        topic = cleanText(entry.topic || entry.text || entry.title || entry.name, 120);
      }
      if (!topic) continue;
      if (!weaknessCounts.has(topic)) {
        weaknessCounts.set(topic, 0);
        weaknessOrder.set(topic, order);
        order += 1;
      }
      weaknessCounts.set(topic, weaknessCounts.get(topic) + 1);
    }
  }

  // Stable sort by date ascending, keep original order for equal dates.
  const trendSorted = trend
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.date.localeCompare(b.item.date) || a.index - b.index)
    .map(({ item }) => item);

  const avgByDimension = {};
  for (const key of DIMENSION_KEYS) {
    avgByDimension[key] = counts[key] ? round1(sums[key] / counts[key]) : 0;
  }

  const weakTopics = [...weaknessCounts.entries()]
    .map(([topic, count]) => ({ topic, count }))
    .sort((a, b) => b.count - a.count || weaknessOrder.get(a.topic) - weaknessOrder.get(b.topic))
    .slice(0, 5);

  return {
    count: completed.length,
    avgByDimension,
    trend: trendSorted,
    weakTopics,
    practice: buildPracticeStats(practiceList)
  };
}

function buildLocalSummary(stats, limited) {
  const { totals, sample, directions, resumeVersions, interview } = stats;
  const appCount = sample.applications;
  const parts = [];
  if (limited) {
    parts.push(`样本不足，以下仅基于 ${appCount} 条记录，不构成确定结论。`);
  }
  if (appCount === 0) {
    parts.push('当前还没有投递记录，先在岗位中心添加目标岗位并创建投递，之后这里会展示每周分析与建议。');
    return parts.join('');
  }
  parts.push(
    `当前共记录 ${appCount} 条投递（管理岗位 ${sample.jobs} 个）：已发简历 ${totals.sent} 个、进入面试 ${totals.interviews} 个、获得 Offer ${totals.offers} 个。`
  );
  if (directions.length && directions[0]) {
    parts.push(`投递方向最多的是「${directions[0].label}」（${directions[0].count} 个申请，面试转化率 ${directions[0].interviewRate}%）。`);
  }
  if (resumeVersions.length && resumeVersions[0]) {
    parts.push(`简历「${resumeVersions[0].name}」已发送 ${resumeVersions[0].sentCount} 次，面试转化率 ${resumeVersions[0].interviewRate}%。`);
  }
  if (interview.count > 0) {
    parts.push(`已完成 ${interview.count} 次模拟面试。`);
  }
  const practice = interview.practice && typeof interview.practice === 'object' ? interview.practice : null;
  if (practice && practice.count > 0) {
    parts.push(
      `另有 ${practice.count} 次专项训练记录${practice.scoredCount > 0 ? `（平均 ${practice.avgScore} 分）` : ''}，单独统计，不计入真实模拟与投递进度。`
    );
  }
  return parts.join('');
}

function buildLocalSuggestions(stats, limited) {
  const { totals, sample, interview } = stats;
  const suggestions = [];
  const add = (text) => {
    if (text && !suggestions.includes(text)) suggestions.push(text);
  };
  if (sample.applications === 0) {
    add('先在岗位中心新增 1–2 个目标岗位，并创建对应的投递记录，之后再来看转化数据。');
    add('完善个人经历库后用 AI 生成主简历，后续可以一键生成定制简历和打招呼话术。');
  } else {
    if (totals.sent === 0) add('已有投递尚未进入「已发简历」，建议为最匹配的岗位绑定简历并推进阶段。');
    if (totals.sent > 0 && totals.interviews === 0) add('已发简历但暂未获得面试，建议对照岗位要求补强简历关键词，并用模拟面试提前练习。');
    if (interview.count === 0) add('用 AI 模拟面试完成一次完整练习，获取五维能力评估并定位薄弱项。');
    if (interview.weakTopics && interview.weakTopics.length) {
      add(`模拟面试薄弱项集中在「${interview.weakTopics[0].topic}」，建议针对该主题整理 3 个 STAR 案例并再练一轮。`);
    }
    if (totals.offers === 0 && sample.applications >= 3) add('保持稳定投递节奏，对已沟通岗位在 2–3 天内礼貌跟进一次。');
    if (limited) add('当前记录较少，建议先积累至少 3 条投递记录后再解读转化率与方向结论。');
  }
  if (suggestions.length < 2) add('持续记录每次沟通与面试反馈，下次复盘时对比各阶段转化率变化。');
  if (suggestions.length < 2) add('根据面试反馈迭代简历与打招呼话术，优先补强差距最大的岗位要求。');
  return suggestions.slice(0, 4);
}

function normalizeWeekly(raw, stats, sampleSize, limited) {
  let source = raw;
  if (source && typeof source === 'object' && !Array.isArray(source) && source.weekly && typeof source.weekly === 'object') {
    source = source.weekly;
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) source = {};
  let summary = cleanText(source.summary, 2000);
  let suggestions = toArray(source.suggestions)
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') return cleanText(item.text || item.suggestion || item.title, 300);
      return '';
    })
    .filter(Boolean);
  if (suggestions.length > 4) suggestions = suggestions.slice(0, 4);
  if (!summary) summary = buildLocalSummary(stats, limited);
  if (!suggestions.length) suggestions = buildLocalSuggestions(stats, limited);
  return { summary, suggestions, limited, sampleSize };
}

/**
 * Build the full analytics payload defined in SPEC section 5.
 * @param {object} input
 * @param {Array} input.applications
 * @param {Array} input.jobs
 * @param {Array} input.interviews
 * @param {Array} input.reviews
 * @param {Array} input.resumes
 * @param {object} input.ai  AI client with chat({task,payload,system,user})
 */
export async function buildAnalytics(input = {}) {
  const apps = toArray(input.applications).filter((app) => app && typeof app === 'object');
  const jobList = toArray(input.jobs).filter((job) => job && typeof job === 'object');
  const interviewList = toArray(input.interviews).filter((item) => item && typeof item === 'object');
  const resumeList = toArray(input.resumes).filter((item) => item && typeof item === 'object');
  const ai = input.ai;

  const funnel = computeFunnel(apps);
  const everMap = {};
  for (const entry of funnel) everMap[entry.stage] = entry.ever;

  const totals = {
    jobs: jobList.length,
    applications: apps.length,
    sent: everMap.resume_sent || 0,
    interviews: everMap.interviewing || 0,
    offers: everMap.offer || 0
  };

  const directions = buildDirections(apps, jobList);
  const resumeVersions = buildResumeVersions(apps, resumeList);
  const greetings = buildGreetings(apps, jobList);
  const interview = buildInterviewStats(interviewList);

  const sampleSize = apps.length;
  const limited = sampleSize < 3;
  const sample = {
    applications: apps.length,
    interviews: interview.count,
    jobs: jobList.length
  };

  const stats = { totals, funnel, directions, resumeVersions, interview, sample };

  let weekly;
  if (limited) {
    weekly = {
      summary: buildLocalSummary(stats, true),
      suggestions: buildLocalSuggestions(stats, true),
      limited: true,
      sampleSize
    };
  } else if (ai && typeof ai.chat === 'function') {
    const system = WEEKLY_SYSTEM_PROMPT;
    const user = buildWeeklyUserPrompt(stats);
    const raw = await ai.chat({ task: 'analytics.weekly', payload: { stats }, system, user });
    weekly = normalizeWeekly(raw, stats, sampleSize, false);
  } else {
    weekly = normalizeWeekly(null, stats, sampleSize, false);
  }

  return {
    funnel,
    totals,
    directions,
    resumeVersions,
    greetings,
    interview,
    weekly,
    sample
  };
}

export default {
  PROGRESS_STAGES,
  REJECTED_STAGE,
  FUNNEL_STAGES,
  DIMENSION_KEYS,
  reachedIndex,
  hasReached,
  computeFunnel,
  buildAnalytics,
  buildWeeklyUserPrompt,
  WEEKLY_SYSTEM_PROMPT
};

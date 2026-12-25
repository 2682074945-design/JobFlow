// JobFlow W1 — W2 规则动态推荐接入、真实 Skill 接口调用与 S06 排版压缩辅助
// 优先调用 W2 模块 / 真实后端 /api/resumes/skill/*，缺失时严格按 W2-02 推荐矩阵确定性本地推荐，绝不伪造成功或掩盖异常。
import { escapeHtml } from './dom.js';
import { plainFromFormatting } from './resume-format.js';

export const SKILL_META = Object.freeze({
  S01: { id: 'S01', name: '整体优化', short: '整体优化', modeHint: 'both' },
  S02: { id: 'S02', name: '岗位匹配', short: '岗位匹配', modeHint: 'both', requiresJob: true },
  S03: { id: 'S03', name: '经历重构', short: '经历重构', modeHint: 'both' },
  S04: { id: 'S04', name: '局部精修', short: '局部精修', modeHint: 'both' },
  S05: { id: 'S05', name: '事实保护', short: '事实保护', modeHint: 'conservative' },
  S06: { id: 'S06', name: '排版压缩', short: '排版压缩', modeHint: 'conservative' },
  S07: { id: 'S07', name: '价值挖掘', short: '价值挖掘（整理中）', enabled: false },
});

const ROLE_KEYWORDS = {
  ai_product: ['ai产品', '大模型', 'llm', 'rag', 'prompt', '提示词', '智能体', 'agent', 'aigc', '知识库', '评测', '多模态'],
  product: ['产品经理', '产品助理', '需求分析', 'prd', '原型', 'figma', 'axure', '竞品分析', '用户研究', '迭代'],
  operations: ['运营', '增长', '拉新', '留存', '转化', '复购', '社群', '渠道', '投放', '内容运营', '用户运营', 'sop'],
  development: ['开发', '工程师', '前端', '后端', '全栈', '算法', '架构', 'java', 'python', 'node', 'react', 'vue', 'docker', 'mysql', 'redis'],
  analysis: ['数据分析', '商业分析', '经营分析', 'bi', 'sql', '看板', '指标', '口径', '漏斗', 'a/b', '归因', '建模'],
  education: ['教师', '老师', '教研', '讲师', '课程', '教案', '学生', '课堂', '培训', '教务'],
};

const ROLE_MODIFIERS = {
  ai_product: { S01: 4, S02: 18, S03: 10, S04: 0, S05: 8, S06: 2, S07: 10 },
  product: { S01: 10, S02: 15, S03: 8, S04: 0, S05: 6, S06: 2, S07: 6 },
  operations: { S01: 8, S02: 12, S03: 4, S04: 0, S05: 6, S06: 8, S07: 6 },
  development: { S01: 0, S02: 8, S03: 15, S04: 0, S05: 10, S06: 6, S07: 4 },
  analysis: { S01: 0, S02: 12, S03: 10, S04: 0, S05: 14, S06: 4, S07: 8 },
  unrelated: { S01: 8, S02: 18, S03: -6, S04: 0, S05: 10, S06: -4, S07: 16 },
  education: { S01: 10, S02: 4, S03: 8, S04: 4, S05: 8, S06: 8, S07: 2 },
  general: { S01: 0, S02: 0, S03: 0, S04: 0, S05: 0, S06: 0, S07: 0 },
};

const TIE_ORDER = { S02: 6, S03: 5, S05: 4, S06: 3, S01: 2, S04: 1 };
const STRONG_CLAIM_RE = /主导|独立负责|负责人|owner|从0到1|牵头|精通|熟练掌握|第一作者|核心作者/i;

function contentPlainText(content) {
  if (!content) return '';
  const parts = [];
  if (content.basic) parts.push(content.basic.title || '', plainFromFormatting(content.basic.summary || ''));
  for (const s of content.skills || []) parts.push(String(s || ''));
  for (const sl of content.skillLines || []) parts.push(sl.label || '', plainFromFormatting(sl.content || ''));
  for (const it of content.items || []) {
    parts.push(it.title || '', it.org || '', it.role || '');
    for (const b of it.bullets || []) parts.push(plainFromFormatting(b));
  }
  for (const sec of content.customSections || []) {
    parts.push(sec.title || '');
    for (const l of sec.lines || []) parts.push(plainFromFormatting(l));
    for (const it of sec.items || []) {
      parts.push(it.title || '', it.org || '', it.role || '');
      for (const b of it.bullets || []) parts.push(plainFromFormatting(b));
    }
  }
  return parts.join(' ').toLowerCase();
}

const DEFAULT_SECTION_LABELS = {
  summary: '个人优势',
  skills: '专业技能',
  experience: '工作经历',
  project: '项目经历',
  education: '教育经历',
};

const INSTRUCTION_SECTION_PATTERNS = [
  { sectionId: 'summary', re: /个人优势|自我评价|个人总结|个人简介|摘要|简介/g },
  { sectionId: 'skills', re: /专业技能|技能清单|技术栈|技能/g },
  { sectionId: 'experience', re: /工作经历|实习经历/g },
  { sectionId: 'project', re: /项目经历|项目经验/g },
  { sectionId: 'education', re: /教育经历|教育背景|学历/g },
];

function sectionLabelFor(content, sectionId) {
  const sid = String(sectionId || '');
  if (sid.startsWith('custom:')) {
    const sec = ((content && content.customSections) || []).find((s) => s && s.id === sid.slice(7));
    return (sec && sec.title) || sid.slice(7);
  }
  return (content && content.sectionTitles && content.sectionTitles[sid]) || DEFAULT_SECTION_LABELS[sid] || sid;
}

function itemById(content, itemId) {
  for (const it of (content && content.items) || []) {
    if (it && it.id === itemId) return { item: it, customSectionId: null, sectionId: it.type || 'experience' };
  }
  for (const sec of (content && content.customSections) || []) {
    for (const it of (sec && sec.items) || []) {
      if (it && it.id === itemId) return { item: it, customSectionId: sec.id, sectionId: `custom:${sec.id}` };
    }
  }
  return null;
}

function itemDisplayLabel(found) {
  const it = found && found.item;
  if (!it) return '未选择';
  return String(it.title || it.org || it.role || it.id || '').trim() || '未命名经历';
}

function findInstructionSectionTarget(text, content) {
  const candidates = [];
  for (const p of INSTRUCTION_SECTION_PATTERNS) {
    const re = new RegExp(p.re.source, 'g');
    let m;
    while ((m = re.exec(text))) {
      candidates.push({ index: m.index, length: m[0].length, sectionId: p.sectionId, label: sectionLabelFor(content, p.sectionId) });
    }
  }
  for (const sec of (content && content.customSections) || []) {
    if (!sec || !sec.title) continue;
    const title = String(sec.title).trim();
    if (title.length < 2) continue;
    const idx = text.indexOf(title);
    if (idx >= 0) candidates.push({ index: idx, length: title.length, sectionId: `custom:${sec.id}`, label: title });
  }
  candidates.sort((a, b) => (a.index - b.index) || (b.length - a.length));
  return candidates[0] || null;
}

function findInstructionItemTarget(text, content) {
  const candidates = [];
  const consider = (it, customSectionId, sectionId) => {
    if (!it || !it.id) return;
    const title = String(it.title || '').trim();
    if (title.length < 2) return;
    const idx = text.indexOf(title);
    if (idx < 0) return;
    candidates.push({ index: idx, length: title.length, itemId: it.id, customSectionId, sectionId, label: title });
  };
  for (const it of (content && content.items) || []) consider(it, null, it && it.type || 'experience');
  for (const sec of (content && content.customSections) || []) {
    for (const it of (sec && sec.items) || []) consider(it, sec.id, `custom:${sec.id}`);
  }
  candidates.sort((a, b) => (a.index - b.index) || (b.length - a.length));
  return candidates[0] || null;
}

/**
 * A2：确定性检测「用户指令指向的板块/经历」与「当前 AI 作用范围」是否错配。
 * 只针对 scope.kind === 'section' | 'item'；整份简历（resume）包含全部板块，不判错配。
 * 返回 { targetKind, targetSectionId, targetItemId, targetCustomSectionId, targetLabel, currentLabel, text } 或 null。
 */
export function detectInstructionScopeMismatch(instruction, scope, content) {
  const text = String(instruction || '').trim();
  if (!text || !scope || !content) return null;
  const kind = scope.kind || 'resume';
  if (kind !== 'item' && kind !== 'section') return null;
  const targetSection = findInstructionSectionTarget(text, content);
  const targetItem = findInstructionItemTarget(text, content);
  const currentItemId = kind === 'item' ? String(scope.itemId || '') : '';
  const currentCustomSectionId = kind === 'item' ? (scope.customSectionId || null) : null;
  const currentItem = kind === 'item' ? itemById(content, currentItemId) : null;
  const currentItemLabel = currentItem ? itemDisplayLabel(currentItem) : '未选择';
  if (targetItem && kind === 'item' && targetItem.itemId === currentItemId && (targetItem.customSectionId || null) === currentCustomSectionId) {
    return null;
  }
  if (targetItem) {
    if (kind === 'item') {
      const targetLabel = `单段经历 · ${targetItem.label}`;
      return {
        targetKind: 'item',
        targetSectionId: targetItem.sectionId || null,
        targetItemId: targetItem.itemId,
        targetCustomSectionId: targetItem.customSectionId || null,
        targetLabel,
        currentLabel: `单段经历 · ${currentItemLabel}`,
        text: `指令指向「${targetLabel}」，但当前作用范围是「单段经历 · ${currentItemLabel}」`,
      };
    }
    const curSection = String(scope.sectionId || '');
    const sameSection = targetItem.sectionId === curSection
      || (curSection.startsWith('custom:') && targetItem.customSectionId === curSection.slice(7));
    if (sameSection) return null;
    const targetLabel = `单段经历 · ${targetItem.label}`;
    const currentLabel = `板块 · ${sectionLabelFor(content, curSection)}`;
    return {
      targetKind: 'item',
      targetSectionId: targetItem.sectionId || null,
      targetItemId: targetItem.itemId,
      targetCustomSectionId: targetItem.customSectionId || null,
      targetLabel,
      currentLabel,
      text: `指令指向「${targetLabel}」，但当前作用范围是「${currentLabel}」`,
    };
  }
  if (targetSection) {
    if (kind === 'section') {
      const curSection = String(scope.sectionId || '');
      if (curSection === targetSection.sectionId) return null;
      const currentLabel = `板块 · ${sectionLabelFor(content, curSection)}`;
      return {
        targetKind: 'section',
        targetSectionId: targetSection.sectionId,
        targetItemId: null,
        targetCustomSectionId: null,
        targetLabel: targetSection.label,
        currentLabel,
        text: `指令指向「${targetSection.label}」，但当前作用范围是「${currentLabel}」`,
      };
    }
    const currentLabel = `单段经历 · ${currentItemLabel}`;
    return {
      targetKind: 'section',
      targetSectionId: targetSection.sectionId,
      targetItemId: null,
      targetCustomSectionId: null,
      targetLabel: targetSection.label,
      currentLabel,
      text: `指令指向「${targetSection.label}」，但当前作用范围是「${currentLabel}」`,
    };
  }
  return null;
}

/** A3：识别用户明确要求“添加/补充新信息”的指令（排除纯润色与否定式“不新增”） */
export function detectAdditionIntent(instruction) {
  const text = String(instruction || '').trim();
  if (!text) return false;
  const positive = text.replace(/(?:不|不要|别|勿|不得|不能|禁止|无需|不用|避免|严禁)(?:再)?(?:添加|加上|补充|新增|增加|写上|加入|写进)/g, '');
  const hasStrongAdd = /(添加|加上|新增|写上|加入|写进)/.test(positive);
  const hasSupplement = /补充/.test(positive);
  if (!hasStrongAdd && !hasSupplement) return false;
  if (!hasStrongAdd && /(补充说明|补充一下原句|原句|优化表达|润色|措辞|语法|表达|说明一下|解释)/.test(positive)) return false;
  if (!hasStrongAdd && /增加(?:可读性|说服力|感染力|吸引力)/.test(positive)) return false;
  return true;
}

export function classifyRoleLocal(job, content) {
  const title = String((job && job.title) || '').toLowerCase();
  const jd = String((job && (job.jdText || job.description)) || '').toLowerCase();
  const skills = Array.isArray(job && job.parsed && job.parsed.skills)
    ? job.parsed.skills.join(' ').toLowerCase()
    : '';
  let bestRole = 'general';
  let bestScore = 0;
  for (const [role, kws] of Object.entries(ROLE_KEYWORDS)) {
    let score = 0;
    for (const kw of kws) {
      if (title.includes(kw)) score += 5;
      if (jd.includes(kw)) score += 2;
      if (skills.includes(kw)) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      bestRole = role;
    }
  }
  if (bestScore < 2) return { role: 'general', targetRole: 'general' };
  const body = contentPlainText(content);
  const kws = ROLE_KEYWORDS[bestRole] || [];
  const hasItems = Array.isArray(content && content.items) && content.items.length > 0;
  if (hasItems && kws.length) {
    const hits = kws.filter((kw) => body.includes(kw)).length;
    if (hits / kws.length < 0.15) return { role: 'unrelated', targetRole: bestRole };
  }
  return { role: bestRole, targetRole: bestRole };
}

export function inferContentTypeLocal(anchor, content) {
  if (!anchor || anchor.kind === 'resume') return 'mixed';
  if (anchor.kind === 'section') {
    const id = String(anchor.sectionId || '');
    if (['summary', 'skills', 'experience', 'project', 'education'].includes(id)) return id;
    if (id === 'basic') return 'identity';
    if (id === 'links') return 'links';
    if (id.startsWith('custom:')) {
      const sec = (content && content.customSections || []).find((s) => s && s.id === id.slice(7));
      return sec && /校园|社团|志愿|学生|实践/.test(String(sec.title || '')) ? 'campus' : 'custom';
    }
    return 'custom';
  }
  if (anchor.kind === 'item') {
    const item = (content && content.items || []).find((it) => it && it.id === anchor.itemId);
    if (item && ['experience', 'project', 'education'].includes(item.type)) return item.type;
    if (anchor.customSectionId) {
      const sec = (content && content.customSections || []).find((s) => s && s.id === anchor.customSectionId);
      return sec && /校园|社团|志愿|学生|实践/.test(String(sec.title || '')) ? 'campus' : 'custom';
    }
    return 'experience';
  }
  if (anchor.kind === 'range' || anchor.kind === 'field') {
    const seg = anchor.kind === 'range' ? (anchor.segments && anchor.segments[0]) : anchor;
    const targetId = String((seg && seg.targetId) || '');
    if (targetId.startsWith('summary:')) return 'summary';
    if (targetId === 'skills' || targetId.startsWith('skillline:')) return 'skills';
    if (targetId.startsWith('basic.') || targetId.startsWith('customfield:')) return 'identity';
    if (seg && seg.itemId) {
      const item = (content && content.items || []).find((it) => it && it.id === seg.itemId);
      if (item && ['experience', 'project', 'education'].includes(item.type)) return item.type;
    }
    if (targetId.startsWith('customsec:')) {
      const m = /^customsec:([^:]+):/.exec(targetId);
      const sec = m && (content && content.customSections || []).find((s) => s && s.id === m[1]);
      return sec && /校园|社团|志愿|学生|实践/.test(String(sec.title || '')) ? 'campus' : 'custom';
    }
  }
  return 'mixed';
}

function baseScoresForScope(scopeKind, contentType, isWholeBullet) {
  if (contentType === 'identity' || contentType === 'links') return null;
  if (scopeKind === 'resume') return { S01: 100, S02: 95, S05: 85, S06: 80 };
  if (scopeKind === 'section') {
    const table = {
      summary: { S01: 95, S02: 90, S05: 82, S06: 75 },
      skills: { S02: 95, S05: 88, S01: 85, S06: 78 },
      experience: { S02: 92, S03: 90, S01: 88, S05: 85, S06: 78 },
      project: { S02: 95, S03: 92, S05: 86, S01: 85, S06: 76 },
      education: { S05: 90, S02: 82, S01: 80, S06: 78 },
      campus: { S03: 88, S02: 85, S01: 85, S05: 85, S06: 76 },
      custom: { S03: 86, S02: 85, S01: 85, S05: 85, S06: 76 },
    };
    return table[contentType] || table.custom;
  }
  if (scopeKind === 'item') {
    const table = {
      experience: { S03: 100, S02: 90, S05: 86, S06: 78 },
      project: { S03: 100, S02: 92, S05: 86, S06: 76 },
      education: { S05: 92, S02: 82, S06: 78 },
      campus: { S03: 95, S02: 85, S05: 86, S06: 76 },
      custom: { S03: 90, S02: 85, S05: 86, S06: 76 },
    };
    return table[contentType] || table.experience;
  }
  // range / field
  const table = {
    summary: { S04: 100, S02: 88, S05: 84, S06: 75, S01: 55 },
    skills: { S04: 90, S02: 90, S05: 90, S06: 72, S01: 50 },
    experience: { S04: 100, S02: 88, S05: 85, ...(isWholeBullet ? { S03: 82 } : {}), S06: 76 },
    project: { S04: 100, S02: 90, S05: 85, ...(isWholeBullet ? { S03: 82 } : {}), S06: 76 },
    education: { S04: 95, S05: 92, S02: 82, S06: 74 },
    campus: { S04: 100, S02: 85, S05: 85, ...(isWholeBullet ? { S03: 82 } : {}), S06: 76 },
    custom: { S04: 100, S02: 85, S05: 85, ...(isWholeBullet ? { S03: 82 } : {}), S06: 76 },
  };
  return table[contentType] || table.experience;
}

function reasonForSkill(id, { protectedTarget, hasJob, overflow, hasStrongClaims, scopeKind }) {
  if (protectedTarget) return '受保护内容，仅支持事实核对或整份跳过保护';
  switch (id) {
    case 'S04': return '针对选中文字做最小必要润色，不误改上下文';
    case 'S03': return '按「动作—产物—结果」重构单段经历，保留原有事实';
    case 'S02': return hasJob ? '已关联目标岗位，对齐关键词并标注缺口' : '结合求职方向对齐岗位表达';
    case 'S06': return overflow ? '当前内容超出一页，优先压缩排版且不删锁定内容和链接' : '精简冗余表达与紧凑排版，保留事实与链接';
    case 'S05': return hasStrongClaims ? '含较强成果或数字表述，先核对事实边界更稳妥' : '核对事实、格式角色与锁定边界，防止编造';
    case 'S01': return scopeKind === 'resume' ? '整份结构与措辞统一优化，直接进入可编辑草稿' : '按板块统一措辞与表达重点';
    default: return '结合当前范围的推荐动作';
  }
}

/** W2 本地推荐矩阵兜底（与 W2-02 规则对齐；优先使用真实 W2 模块或 /api/resumes/skill/recommend） */
export function recommendSkillsFallback({ content, job, scope, isWholeBullet = false, overflow = false, locks = [], protectedTarget = false, protectedKind = '' }) {
  const scopeKind = (scope && scope.kind) || 'resume';
  const contentType = protectedTarget ? (protectedKind || 'identity') : inferContentTypeLocal(scope, content);
  const { role, targetRole } = classifyRoleLocal(job, content);
  const hasJob = Boolean(job && (job.title || job.jdText || (job.parsed && job.parsed.skills && job.parsed.skills.length)));
  const hasTargetTitle = Boolean(content && content.basic && String(content.basic.title || '').trim());

  if (protectedTarget || contentType === 'identity' || contentType === 'links') {
    const fixed = ['S05', 'S02', 'S01', 'S06'].map((id, i) => ({
      skillId: id,
      name: SKILL_META[id].name,
      reason: reasonForSkill(id, { protectedTarget: true, hasJob, overflow, hasStrongClaims: false, scopeKind }),
      priority: i + 1,
      offline: true,
      readOnly: true,
      guard: 'protected',
    }));
    return {
      role,
      targetRole,
      contentType,
      recommendations: fixed,
      primary: fixed[0].skillId,
      upcoming: [],
      source: 'local-fallback',
    };
  }

  const base = { ...(baseScoresForScope(scopeKind, contentType, isWholeBullet) || { S01: 90, S05: 85, S06: 75 }) };
  const mods = ROLE_MODIFIERS[role] || ROLE_MODIFIERS.general;
  const targetText = scopeKind === 'range' && scope && scope.quote
    ? String(scope.quote)
    : contentPlainText(content);
  const hasNumbers = /\d/.test(targetText);
  const hasStrongClaims = STRONG_CLAIM_RE.test(targetText);
  const lockedCount = Array.isArray(locks) ? locks.length : 0;

  // W0 §5.1 / W2-02：S02 仅在有岗位（或非 strict 模式有求职方向）时参与；无岗位过滤 S02
  if (!hasJob) delete base.S02;

  const scored = Object.entries(base).map(([id, score]) => {
    let total = score + (mods[id] || 0);
    if (hasJob && id === 'S02') total += 12;
    if (overflow && id === 'S06') total += 25;
    if (scopeKind === 'range' && id === 'S04') total += 25;
    if (scopeKind === 'range' && isWholeBullet && id === 'S03') total += 8;
    if (lockedCount > 0) {
      if (id === 'S05') total += 12;
      if (id === 'S01' || id === 'S03' || id === 'S04') total -= 10;
      if (id === 'S06') total -= 5;
    }
    if (!hasNumbers && ['experience', 'project', 'campus', 'custom'].includes(contentType)) {
      if (id === 'S03') total += 8;
      if (id === 'S05') total += 6;
      if (id === 'S02') total += 4;
    } else if (hasNumbers) {
      if (id === 'S02' || id === 'S05') total += 4;
    }
    if (hasStrongClaims && id === 'S05') total += 15;
    if (contentType === 'education' && id === 'S05') total += 10;
    return { skillId: id, score: total };
  });

  scored.sort((a, b) => (b.score - a.score) || ((TIE_ORDER[b.skillId] || 0) - (TIE_ORDER[a.skillId] || 0)));

  // 保证 3–4 个可执行动作
  const fallbackPool = ['S05', 'S01', 'S06', 'S04'];
  for (const id of fallbackPool) {
    if (scored.length >= 3) break;
    if (id === 'S04' && scopeKind === 'resume') continue;
    if (!scored.some((x) => x.skillId === id)) scored.push({ skillId: id, score: 40 });
  }
  const picked = scored.slice(0, 4).map((entry, idx) => ({
    skillId: entry.skillId,
    name: (SKILL_META[entry.skillId] && SKILL_META[entry.skillId].name) || entry.skillId,
    reason: reasonForSkill(entry.skillId, { protectedTarget: false, hasJob, overflow, hasStrongClaims, scopeKind }),
    priority: idx + 1,
    offline: true,
    score: entry.score,
    readOnly: false,
    guard: 'none',
  }));

  const upcoming = [];
  if (role === 'unrelated' || (!hasNumbers && ['experience', 'project', 'campus', 'custom'].includes(contentType))) {
    upcoming.push({ skillId: 'S07', name: '价值挖掘（整理中）', reason: '本轮先整理不启用，后续支持深度追问补证', enabled: false });
  }

  return {
    role,
    targetRole,
    contentType,
    hasJob,
    hasTargetTitle,
    recommendations: picked,
    primary: picked[0] ? picked[0].skillId : 'S01',
    upcoming,
    source: 'local-fallback',
  };
}

/** 统一推荐入口：优先 W2 模块 → 否则调真实 API /resumes/skill/recommend → 否则 W2 矩阵本地兜底 */
export async function fetchSkillRecommendations({ api, w2Skills, content, resumeId, job, scope, isWholeBullet, overflow, locks, protectedTarget, protectedKind }) {
  const scopeKind = (scope && scope.kind) || 'resume';
  const contentType = protectedTarget ? (protectedKind || 'identity') : inferContentTypeLocal(scope, content);

  // 1) 若 W2 浏览器模块已集成，直接调用其确定性纯函数（零网络延迟）
  if (w2Skills && typeof w2Skills.recommendSkills === 'function') {
    try {
      const res = w2Skills.recommendSkills({
        content,
        job,
        jobId: job ? job.id : null,
        scope,
        contentType,
        overflow: Boolean(overflow),
        locks: Array.isArray(locks) ? locks : [],
        isWholeBullet: Boolean(isWholeBullet),
      });
      const list = (res && (res.recommendations || res.actions)) || [];
      if (list.length) {
        return {
          recommendations: list.slice(0, 4).map((item, idx) => ({
            skillId: item.skillId,
            name: item.name || item.label || (SKILL_META[item.skillId] && SKILL_META[item.skillId].name) || item.skillId,
            reason: item.reason || '',
            priority: item.priority || idx + 1,
            offline: item.offline !== false,
            score: item.score,
            readOnly: Boolean(item.readOnly),
            guard: item.guard || 'none',
          })),
          primary: res.primary || list[0].skillId,
          upcoming: Array.isArray(res.upcoming) ? res.upcoming : [],
          contentType,
          source: 'w2-module',
        };
      }
    } catch { /* fall through */ }
  }

  // 2) 尝试调用真实接口 POST /api/resumes/skill/recommend（仅在非受保护时，受保护本地即时给出只读）
  if (api && !protectedTarget) {
    try {
      const res = await api('POST', '/resumes/skill/recommend', {
        resumeId: resumeId || null,
        jobId: job ? job.id : null,
        scope,
        contentType,
        content,
        layout: content && content.layout ? content.layout : undefined,
        overflow: Boolean(overflow),
      });
      const list = (res && (res.recommendations || res.actions)) || [];
      if (list.length) {
        return {
          recommendations: list.slice(0, 4).map((item, idx) => ({
            skillId: item.skillId,
            name: item.name || item.label || (SKILL_META[item.skillId] && SKILL_META[item.skillId].name) || item.skillId,
            reason: item.reason || '',
            priority: item.priority || idx + 1,
            offline: item.offline !== false,
            score: item.score,
            readOnly: Boolean(item.readOnly),
            guard: item.guard || 'none',
          })),
          primary: res.primary || list[0].skillId,
          upcoming: Array.isArray(res.upcoming) ? res.upcoming : [],
          contentType,
          source: 'api',
        };
      }
    } catch { /* 404/未集成 W2 路由时静默回退本地 W2 矩阵 */ }
  }

  // 3) 确定性本地 W2 推荐矩阵兜底
  return recommendSkillsFallback({ content, job, scope, isWholeBullet, overflow, locks, protectedTarget, protectedKind });
}

/** 字符级高亮 diff（用于折叠差异展示） */
export function renderCharDiffHtml(before, after) {
  const a = Array.from(String(before || ''));
  const b = Array.from(String(after || ''));
  if (!a.length) return { beforeHtml: '<span class="muted">（空）</span>', afterHtml: `<ins class="diff-add">${escapeHtml(b.join(''))}</ins>` };
  if (!b.length) return { beforeHtml: `<del class="diff-del">${escapeHtml(a.join(''))}</del>`, afterHtml: '<span class="muted">（空）</span>' };
  let start = 0;
  const maxStart = Math.min(a.length, b.length);
  while (start < maxStart && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const prefix = escapeHtml(a.slice(0, start).join(''));
  const suffix = escapeHtml(a.slice(endA).join(''));
  const delPart = escapeHtml(a.slice(start, endA).join(''));
  const addPart = escapeHtml(b.slice(start, endB).join(''));
  return {
    beforeHtml: `${prefix}${delPart ? `<del class="diff-del">${delPart}</del>` : ''}${suffix}`,
    afterHtml: `${prefix}${addPart ? `<ins class="diff-add">${addPart}</ins>` : ''}${suffix}`,
  };
}

/** 生成 S06 本地排版压缩补丁（直接复用 W6 detectPagination / suggestCompression，绝不改动 links 和锁定内容） */
export function buildLocalS06Patch({ content, layout, measure, linkMode, locks, draftEngine, paginationMod, baseRevision }) {
  if (!paginationMod || typeof paginationMod.detectPagination !== 'function') {
    return null;
  }
  const pageInfo = paginationMod.detectPagination({
    content,
    layout: layout || (content && content.layout),
    measure,
    linkMode: linkMode || 'compact',
    locks: Array.isArray(locks) ? locks : [],
  });
  const plan = pageInfo.compactPlan || {};
  const nextLinkMode = plan.linkMode || linkMode || 'compact';
  const linkModeChanged = nextLinkMode !== (linkMode || 'compact');
  const nextLayout = plan.layout || null;
  const hasLayoutChange = Boolean(nextLayout && JSON.stringify(nextLayout) !== JSON.stringify(content.layout));
  const trims = Array.isArray(plan.trims) ? plan.trims : [];
  const baseHash = draftEngine && typeof draftEngine.contentHash === 'function' ? draftEngine.contentHash(content) : '';
  const ops = [];
  if (hasLayoutChange) {
    ops.push({
      id: `op_layout_${Date.now().toString(36)}`,
      op: 'replace',
      target: { kind: 'resume' },
      before: JSON.stringify(content.layout || {}),
      after: JSON.stringify(nextLayout),
      beforeValue: content.layout,
      afterValue: nextLayout,
      reason: '按间距→行距→页边距→字号收紧版式至可读下限内，不删除锁定内容与作品链接',
      risk: 'none',
    });
  }
  const stillOverflow = Boolean(pageInfo.overflow && !hasLayoutChange && !linkModeChanged);
  const warnings = [];
  if (pageInfo.overflow && trims.length) warnings.push('OVERFLOW_REMAINS');
  const suggestions = trims.map((t) => ({
    kind: 'trim',
    anchor: t.anchor,
    text: t.reason || '已接近可读下限，建议手动精简较长要点',
  }));
  const hasChange = ops.length > 0 || linkModeChanged;
  return {
    pageInfo,
    nextLinkMode,
    linkModeChanged,
    status: hasChange ? 'ok' : 'no_change',
    source: 'local',
    offline: true,
    patch: {
      patchId: `patch_s06_${Date.now().toString(36)}`,
      skillId: 'S06',
      baseRevision: baseRevision ?? null,
      baseHash,
      scope: { kind: 'resume' },
      ops,
      summary: hasLayoutChange
        ? '已按可读下限收紧版式（未删锁定内容与作品链接）'
        : (linkModeChanged ? '已切换为更紧凑的作品链接展示' : (pageInfo.overflow ? '已达可读下限，请参考下方精简建议' : '当前已在单页范围内，无需压缩')),
      source: 'local',
      offline: true,
    },
    warnings,
    suggestions,
    stillOverflow,
  };
}

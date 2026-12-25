// W4 验收：W2 专业规则纯模块（分类/内容类型/推荐矩阵/Skill 定义）契约；未实现时 [PENDING_INTEGRATION]。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFixture, requireModule, pending } from './support.mjs';

const REQUIRED = ['SKILLS', 'SKILL_IDS', 'classifyJobCategory', 'inferContentType', 'recommendSkills', 'runSkillLocal', 'validateSkillResult', 'buildSkillPrompt', 'SKILL_ERROR_CODES'];

async function loadSkills() {
  const mod = await requireModule('packages/resume/skills.mjs', 'W2 专业规则 packages/resume/skills.mjs');
  const missing = REQUIRED.filter((name) => !(name in mod));
  if (missing.length) pending(`W2 packages/resume/skills.mjs 缺少导出：${missing.join(', ')}`);
  return mod;
}

function callClassify(mod, job) {
  const tries = [
    () => mod.classifyJobCategory(job),
    () => mod.classifyJobCategory({ title: job.title, company: job.company, jdText: job.jdText, parsed: job.parsed }),
    () => mod.classifyJobCategory(`${job.title}\n${job.jdText}`)
  ];
  let last = '';
  for (const fn of tries) {
    try {
      const v = fn();
      if (typeof v === 'string' && v) return v;
      last = String(v);
    } catch (err) { last = err.message; }
  }
  throw new Error(`classifyJobCategory 调用失败：${last}`);
}

function callInfer(mod, scope, content) {
  const tries = [
    () => mod.inferContentType(scope, content),
    () => mod.inferContentType({ scope, content }),
    () => mod.inferContentType(scope, content?.items || [])
  ];
  let last = '';
  for (const fn of tries) {
    try {
      const v = fn();
      if (typeof v === 'string' && v) return v;
      last = String(v);
    } catch (err) { last = err.message; }
  }
  throw new Error(`inferContentType 调用失败：${last}`);
}

function normalizeRecs(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.recommendations)) return value.recommendations;
  return [];
}

test('W2 导出与 Skill 定义：S01–S06 启用、S07 未启用、S08 不走简历 Skill', async () => {
  const mod = await loadSkills();
  const web = await requireModule('web/lib/resume-skills.js', 'W2 浏览器镜像 web/lib/resume-skills.js');
  const missingWeb = REQUIRED.filter((name) => !(name in web));
  assert.deepEqual(missingWeb, [], `web/lib/resume-skills.js 缺少导出：${missingWeb.join(', ')}`);
  assert.ok(Array.isArray(mod.SKILLS) || typeof mod.SKILLS === 'object');
  const list = Array.isArray(mod.SKILLS) ? mod.SKILLS : Object.values(mod.SKILLS);
  const byId = new Map(list.map((s) => [s.id, s]));
  for (const id of ['S01', 'S02', 'S03', 'S04', 'S05', 'S06']) {
    assert.ok(byId.has(id), `SKILLS 缺少 ${id}`);
    assert.equal(byId.get(id).enabled !== false, true, `${id} 应启用`);
  }
  if (byId.has('S07')) assert.equal(byId.get('S07').enabled, false, 'S07 先整理不启用');
  assert.ok(Array.isArray(mod.SKILL_IDS) || typeof mod.SKILL_IDS === 'object');
  assert.ok(mod.SKILL_ERROR_CODES && typeof mod.SKILL_ERROR_CODES === 'object');
});

test('W2 岗位分类：AI产品/运营/开发/分析/教育/未关联/未知', async () => {
  const mod = await loadSkills();
  const jobs = readFixture('jobs.json').jobs;
  const expected = {
    job_ai_pm: ['ai-product', 'product'],
    job_ops: ['operations'],
    job_fe: ['engineering', 'development'],
    job_data: ['analytics', 'analysis'],
    job_edu: ['education'],
    job_unrelated: ['unrelated', 'unknown']
  };
  for (const job of jobs) {
    const cat = callClassify(mod, job);
    assert.ok(expected[job.id].includes(cat), `${job.id} 分类期望 ${expected[job.id].join('/')}，实际 ${cat}`);
  }
  const unknown = callClassify(mod, { title: '', company: '', jdText: '', parsed: {} });
  assert.ok(['unknown', 'unrelated'].includes(unknown), `空岗位应归 unknown/unrelated，实际 ${unknown}`);
});

test('W2 内容类型推断：整份/板块/单段经历/选区', async () => {
  const mod = await loadSkills();
  const content = readFixture('profile.json').profile;
  const mixed = callInfer(mod, { kind: 'resume' }, content);
  assert.ok(['mixed', 'summary', 'experience'].includes(mixed), `resume 内容类型异常：${mixed}`);
  const exp = callInfer(mod, { kind: 'section', sectionId: 'experience' }, content);
  assert.equal(exp, 'experience');
  const item = callInfer(mod, { kind: 'item', itemId: 'item_xinghe' }, content);
  assert.equal(item, 'experience');
  const proj = callInfer(mod, { kind: 'item', itemId: 'item_xiaoman' }, content);
  assert.equal(proj, 'project');
  const summary = callInfer(mod, { kind: 'range', segments: [{ targetId: 'summary:1', sectionId: 'summary', field: 'summary', lineIndex: 1, start: 0, end: 6, quote: '推动需求落地', occurrence: 0 }] }, content);
  assert.equal(summary, 'summary');
});

test('W2 推荐矩阵：各岗位/范围/溢出 3–4 个动作、S02 仅在有岗位时出现、S07/S08 永不推荐、差异明显', async () => {
  const mod = await loadSkills();
  const jobs = readFixture('jobs.json').jobs;
  const categories = ['ai-product', 'operations', 'engineering', 'analytics', 'education', 'unrelated'];
  const signatures = new Set();
  for (let i = 0; i < jobs.length; i += 1) {
    const job = jobs[i];
    const category = categories[i];
    const input = {
      jobCategory: category,
      scope: { kind: 'resume' },
      contentType: 'mixed',
      hasJob: true,
      jobId: job.id,
      overflow: false,
      hasClaims: true
    };
    let recs = normalizeRecs(mod.recommendSkills(input));
    if (!recs.length) recs = normalizeRecs(mod.recommendSkills({ ...input, job }));
    assert.ok(recs.length >= 3 && recs.length <= 4, `${category} 推荐数量应为 3-4，实际 ${recs.length}`);
    const ids = recs.map((r) => r.skillId || r.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every((id) => ['S01', 'S02', 'S03', 'S04', 'S05', 'S06'].includes(id)), `非法推荐：${ids}`);
    assert.ok(ids.includes('S02'), `${category} 有岗位应推荐 S02`);
    assert.ok(!ids.includes('S07') && !ids.includes('S08'));
    assert.ok(recs.every((r) => r.name && r.reason));
    signatures.add(ids.join(','));
  }
  assert.ok(signatures.size >= 2, '不同岗位推荐应有差异');
  // 无岗位：无 S02
  const noJob = normalizeRecs(mod.recommendSkills({
    jobCategory: 'unknown', scope: { kind: 'item', itemId: 'item_xinghe' }, contentType: 'experience',
    hasJob: false, overflow: false, hasClaims: true
  }));
  assert.ok(noJob.length >= 3 && noJob.length <= 4);
  assert.ok(!noJob.map((r) => r.skillId || r.id).includes('S02'));
  // 溢出：S06
  const overflow = normalizeRecs(mod.recommendSkills({
    jobCategory: 'ai-product', scope: { kind: 'resume' }, contentType: 'mixed',
    hasJob: true, jobId: 'job_ai_pm', overflow: true, hasClaims: true
  }));
  assert.ok(overflow.map((r) => r.skillId || r.id).includes('S06'), 'overflow 应推荐 S06');
});

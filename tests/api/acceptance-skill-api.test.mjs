// W4 验收：W2 Skill 接口（catalog/recommend/run）契约行为。
// 基线未接入时以 [PENDING_INTEGRATION] 明确失败，不跳过、不冒充通过。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startApp, importState, getSnapshot, getState, assertNoWrite, readFixture, clone,
  requireSkillRoutes, expectErrorCode, assertNoSecretLeak, contentHash, makeRangeAnchor,
  makeSegment, enableLive, modelContentResponse, FAKE_API_KEY
} from '../acceptance/support.mjs';
import { contentHash as modelContentHash } from '../../packages/shared/model.mjs';

const AI_JOBS = ['job_ai_pm', 'job_ops', 'job_fe', 'job_data', 'job_edu', 'job_unrelated'];

async function setup({ fetchImpl } = {}) {
  const ctx = await startApp({ fetchImpl });
  try {
    const imported = await importState(ctx, readFixture('state.json'));
    assert.equal(imported.status, 200, imported.text);
    await requireSkillRoutes(ctx);
    return ctx;
  } catch (err) {
    await ctx.close();
    throw err;
  }
}

function resumeOf(state, id = 'res_master') {
  return (state.resumes || []).find((r) => r.id === id);
}

function runRequest(state, overrides = {}) {
  const resume = resumeOf(state, overrides.resumeId || 'res_master');
  const base = {
    requestId: 'req_acceptance_1',
    skillId: 'S01',
    scope: { kind: 'resume' },
    resumeId: resume.id,
    baseRevision: resume.revision ?? 1,
    baseHash: resume.contentHash || contentHash(resume.content),
    mode: 'conservative',
    instruction: '保守优化，不新增事实',
    offline: true,
    locks: [],
    options: { preserveFormat: true, filterLocked: true }
  };
  return { ...base, ...overrides };
}

test('GET /api/skills/catalog：S01–S06 启用、S07 未启用、S08 不走简历 Skill', async () => {
  const ctx = await setup();
  try {
    const r = await ctx.request('GET', '/api/skills/catalog');
    assert.equal(r.status, 200, r.text);
    const skills = r.json.skills || [];
    const byId = new Map(skills.map((s) => [s.id, s]));
    for (const id of ['S01', 'S02', 'S03', 'S04', 'S05', 'S06']) {
      assert.ok(byId.has(id), `catalog 缺少 ${id}`);
      assert.equal(byId.get(id).enabled, true, `${id} 应启用`);
      assert.ok(Array.isArray(byId.get(id).scopes) && byId.get(id).scopes.length > 0);
      assert.equal(typeof byId.get(id).offline, 'boolean');
    }
    assert.ok(byId.has('S07'));
    assert.equal(byId.get('S07').enabled, false, 'S07 先整理不启用');
    assert.ok(!byId.has('S08') || (byId.get('S08').enabled === false && byId.get('S08').outputKind !== 'resume-patch'), 'S08 话术不应作为启用的简历 Skill 暴露');
    assertNoSecretLeak(r.text);
  } finally { await ctx.close(); }
});

test('POST /api/resumes/skill/recommend：6 类岗位×多范围均 3–4 个合适动作且 S02 仅在有岗位时出现', async () => {
  const ctx = await setup();
  try {
    const state = await getState(ctx);
    const content = resumeOf(state).content;
    const scopes = [
      { kind: 'resume' },
      { kind: 'section', sectionId: 'experience' },
      { kind: 'item', itemId: 'item_xinghe' },
      makeRangeAnchor(content, 'summary:1', '推动需求落地', 0),
      makeRangeAnchor(content, 'item:item_xinghe:bullets:1', '推动需求落地', 0)
    ];
    const signatures = new Set();
    for (const jobId of AI_JOBS) {
      const job = state.jobs.find((j) => j.id === jobId);
      const expected = readFixture('jobs.json').jobs.find((j) => j.id === jobId).expectedRecommendation;
      for (const scope of scopes) {
        const r = await ctx.request('POST', '/api/resumes/skill/recommend', {
          resumeId: 'res_master',
          jobId,
          scope,
          jobCategory: null,
          content: null,
          layout: content.layout,
          overflow: false
        });
        assert.equal(r.status, 200, `${jobId} ${scope.kind}: ${r.text}`);
        const recs = r.json.recommendations || [];
        assert.ok(recs.length >= 3 && recs.length <= 4, `${jobId}/${scope.kind} 推荐数量应为 3-4，实际 ${recs.length}`);
        const ids = recs.map((x) => x.skillId);
        assert.equal(new Set(ids).size, ids.length, '推荐动作不得重复');
        assert.ok(ids.every((id) => ['S01', 'S02', 'S03', 'S04', 'S05', 'S06'].includes(id)), `推荐了未启用/非简历 Skill：${ids}`);
        assert.ok(ids.includes('S02'), '有岗位时应推荐 S02 岗位匹配');
        assert.ok(!ids.includes('S07') && !ids.includes('S08'));
        assert.ok(recs.every((x) => x.name && x.reason && typeof x.priority === 'number' && x.offline === true));
        assert.equal(typeof r.json.primary, 'string');
        const haystack = recs.map((x) => `${x.name}${x.reason}`).join(' ');
        const must = expected.mustIncludeAny || [];
        assert.ok(must.some((kw) => haystack.includes(kw)), `${jobId} 推荐未体现岗位语义（${must.join('/')}）：${haystack}`);
        signatures.add(ids.join(','));
      }
    }
    assert.ok(signatures.size >= 2, '不同岗位/范围推荐应存在差异');
    // 无岗位：不出现 S02
    const noJob = await ctx.request('POST', '/api/resumes/skill/recommend', {
      resumeId: 'res_master', scope: { kind: 'item', itemId: 'item_xinghe' }, content: null, overflow: false
    });
    assert.equal(noJob.status, 200, noJob.text);
    const noJobIds = (noJob.json.recommendations || []).map((x) => x.skillId);
    assert.ok(noJobIds.length >= 3 && noJobIds.length <= 4);
    assert.ok(!noJobIds.includes('S02'), '无岗位时不应推荐 S02');
    // 溢出时 S06 排版压缩应出现
    const overflow = await ctx.request('POST', '/api/resumes/skill/recommend', {
      resumeId: 'res_master', jobId: 'job_ai_pm', scope: { kind: 'resume' }, content: null, overflow: true
    });
    assert.equal(overflow.status, 200, overflow.text);
    assert.ok((overflow.json.recommendations || []).some((x) => x.skillId === 'S06'), 'overflow=true 应推荐 S06');
  } finally { await ctx.close(); }
});

test('POST /api/resumes/skill/run：S01–S06 离线本地规则可用、零网络、不落库、不改 layout（S06 除外）', async () => {
  let fetchCalls = 0;
  const ctx = await setup({ fetchImpl: async () => { fetchCalls += 1; throw new Error('离线不应调用网络'); } });
  try {
    const state = await getState(ctx);
    const before = await getSnapshot(ctx);
    const content = resumeOf(state).content;
    const cases = [
      { skillId: 'S01', scope: { kind: 'resume' } },
      { skillId: 'S02', scope: { kind: 'resume' }, jobId: 'job_ai_pm' },
      { skillId: 'S03', scope: { kind: 'item', itemId: 'item_xinghe' } },
      { skillId: 'S04', scope: makeRangeAnchor(content, 'summary:1', '推动需求落地', 0) },
      { skillId: 'S05', scope: { kind: 'resume' } },
      { skillId: 'S06', scope: { kind: 'resume' } }
    ];
    for (const item of cases) {
      const r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, item));
      assert.equal(r.status, 200, `${item.skillId}: ${r.text}`);
      assert.equal(r.json.skillId, item.skillId);
      assert.equal(r.json.source, 'local', `${item.skillId} 离线应标注 local`);
      assert.equal(r.json.offline, true);
      assert.equal(r.json.status === 'ok' || r.json.status === 'no_change', true, `状态异常：${r.json.status}`);
      assert.ok(r.json.patch && typeof r.json.patch === 'object', '应返回 patch 对象');
      assert.ok(r.json.preview && typeof r.json.preview === 'object', '应返回 preview');
      assertNoSecretLeak(r.text);
      if (item.skillId !== 'S06') {
        assert.deepEqual(r.json.patch?.layout ?? undefined, undefined, `${item.skillId} 不应修改 layout`);
        assert.deepEqual(r.json.content?.layout ?? content.layout, content.layout, `${item.skillId} 返回内容 layout 应不变`);
      }
    }
    assert.equal(fetchCalls, 0, '离线模式不得发起网络请求');
    const after = await getSnapshot(ctx);
    assertNoWrite(before, after, 'skill/run 离线运行后业务状态');
  } finally { await ctx.close(); }
});

test('POST /api/resumes/skill/run：S07/S02/S08 边界与 scope 校验', async () => {
  const ctx = await setup();
  try {
    const state = await getState(ctx);
    const content = resumeOf(state).content;
    let r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { skillId: 'S07' }));
    expectErrorCode(r, ['SKILL_NOT_ENABLED'], 'S07');
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { skillId: 'S08' }));
    expectErrorCode(r, ['SKILL_SCOPE_UNSUPPORTED', 'INVALID_REQUEST', 'VALIDATION_ERROR'], 'S08');
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { skillId: 'S02', jobId: null }));
    expectErrorCode(r, ['JOB_REQUIRED'], 'S02 无岗位');
    // 多条目选区交给 S04 应拒绝跨范围
    const segA = makeSegment(content, 'item:item_xinghe:bullets:1', '推动需求落地', 0);
    const segB = makeSegment(content, 'item:item_xiaoman:bullets:1', '推动需求落地', 0);
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, {
      skillId: 'S04', scope: { kind: 'range', segments: [segA, segB], quote: '推动需求落地' }
    }));
    expectErrorCode(r, ['ANCHOR_CROSS_SCOPE', 'ANCHOR_INVALID', 'INVALID_REQUEST', 'VALIDATION_ERROR'], 'S04 跨条目选区');
    // 选区偏移/文本不匹配（反向偏移 + 不存在文本）
    const badSeg = { ...makeSegment(content, 'summary:1', '推动需求落地', 0), start: 7, end: 1 };
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, {
      skillId: 'S04', scope: { kind: 'range', segments: [badSeg], quote: '推动需求落地' }
    }));
    expectErrorCode(r, ['ANCHOR_INVALID', 'ANCHOR_NOT_FOUND', 'SELECTION_INVALID', 'VALIDATION_ERROR'], '选区偏移错误');
  } finally { await ctx.close(); }
});

test('POST /api/resumes/skill/run：重复文本按 occurrence/itemId 定位，同词多次无上下文歧义拒绝', async () => {
  const ctx = await setup();
  try {
    const state = await getState(ctx);
    const content = resumeOf(state).content;
    // 第 4 处“推动需求落地”（item_xinghe bullets:2）应能精确定位
    const anchor = makeRangeAnchor(content, 'item:item_xinghe:bullets:2', '推动需求落地', 0);
    assert.equal(anchor.segments[0].start, 4);
    const r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { skillId: 'S04', scope: anchor }));
    assert.equal(r.status, 200, r.text);
    assert.ok(['ok', 'no_change'].includes(r.json.status));
    // 同字段跨句（多句）应可定位
    const cross = makeRangeAnchor(content, 'summary:1', '推动需求落地，主导 3 次版本迭代并沉淀评测规则。', 0);
    const r2 = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { skillId: 'S04', scope: cross }));
    assert.equal(r2.status, 200, r2.text);
    // 构造同一行多次同词、无上下文/occurrence 消歧 -> 歧义拒绝
    const draft = clone(content);
    draft.customSections = [{ id: 'sec_amb', title: '校园经历', kind: 'lines', lines: ['参与用户研究并输出用户研究复盘。'], items: [] }];
    const raw = draft.customSections[0].lines[0];
    const start = raw.indexOf('用户研究');
    const ambiguous = {
      kind: 'range',
      segments: [{ targetId: 'customsec:sec_amb:line:0', sectionId: 'custom:sec_amb', field: 'lines', lineIndex: 0, start, end: start + 4, quote: '用户研究', prefix: '', suffix: '', occurrence: null }],
      quote: '用户研究'
    };
    const r3 = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, {
      skillId: 'S04', resumeId: undefined, content: draft, baseHash: modelContentHash(draft), baseRevision: undefined, scope: ambiguous
    }));
    expectErrorCode(r3, ['ANCHOR_AMBIGUOUS', 'ANCHOR_INVALID'], '同词多次歧义');
  } finally { await ctx.close(); }
});

test('POST /api/resumes/skill/run：baseRevision 过期与草稿 baseHash 不符不调用模型、不写库', async () => {
  let fetchCalls = 0;
  const ctx = await setup({ fetchImpl: async () => { fetchCalls += 1; throw new Error('不应调用'); } });
  try {
    enableLive(ctx);
    const state = await getState(ctx);
    const before = await getSnapshot(ctx);
    let r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { baseRevision: 999, offline: false }));
    expectErrorCode(r, ['STALE_REVISION', 'STALE_TARGET'], '过期修订号');
    assert.equal(fetchCalls, 0, '过期修订号不得调用模型');
    // resumeId 与 content 同传：以 resumeId 为准并校验 baseRevision，禁止回退旧文
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, {
      baseRevision: 999, offline: false, content: clone(resumeOf(state).content), baseHash: contentHash(resumeOf(state).content)
    }));
    expectErrorCode(r, ['STALE_REVISION', 'STALE_TARGET'], '同传 content 仍校验 baseRevision');
    assert.equal(fetchCalls, 0);
    // 未保存草稿 baseHash 不符
    const draft = clone(resumeOf(state).content);
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, {
      resumeId: undefined, baseRevision: undefined, content: draft, baseHash: '0'.repeat(64), offline: false
    }));
    expectErrorCode(r, ['HASH_MISMATCH'], '草稿哈希不符');
    assert.equal(fetchCalls, 0);
    assertNoWrite(before, await getSnapshot(ctx), '版本/哈希校验失败后业务状态');
  } finally { await ctx.close(); }
});

test('POST /api/resumes/skill/run：整份 filterLocked=true 跳过锁定并保留，其余违规（越界/事实/格式/链接）整包拒绝', async () => {
  let currentFetch = null;
  const ctx = await setup({ fetchImpl: (...args) => currentFetch(...args) });
  try {
    enableLive(ctx);
    const state = await getState(ctx);
    const base = resumeOf(state).content;
    const lockedAnchor = makeRangeAnchor(base, 'item:item_xinghe:bullets:1', '推动需求落地', 0);
    const lock = { id: 'lock_sel_bullet1', kind: 'range', anchor: lockedAnchor, origin: 'explicit', label: '锁定量化成果' };

    // 1) filterLocked=true：模型改锁定词 + 非锁定句（不触发角色升级） -> 跳过锁定，应用非锁定
    const candidate1 = clone(base);
    candidate1.items[0].bullets[1] = candidate1.items[0].bullets[1].replace('推动需求落地', '主导需求落地');
    candidate1.items[0].bullets[0] = candidate1.items[0].bullets[0].replace('负责错题本需求调研', '负责错题本用户需求调研');
    currentFetch = async () => modelContentResponse({ skillId: 'S01', content: candidate1, changes: [] });
    let r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, {
      skillId: 'S01', scope: { kind: 'resume' }, offline: false, locks: [lock], options: { preserveFormat: true, filterLocked: true }
    }));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.status, 'ok');
    assert.equal(r.json.preview?.hasRealChange, true);
    assert.ok(!String(JSON.stringify(r.json.patch?.ops || [])).includes('主导需求落地'), '锁定修改不得进入 patch');
    // 若返回 content，直接核对；否则核对 patch 不触碰锁定区间
    if (r.json.content) {
      assert.ok(r.json.content.items[0].bullets[1].includes('推动需求落地'), '锁定片段应原样保留');
      assert.ok(!r.json.content.items[0].bullets[1].includes('主导需求落地'));
      assert.ok(r.json.content.items[0].bullets[0].includes('负责错题本用户需求调研'), '非锁定改动应应用');
    } else {
      assert.ok(Array.isArray(r.json.patch?.ops) && r.json.patch.ops.length >= 1, '应返回可应用的 patch');
    }

    // 2) 局部范围命中锁且 filterLocked=false -> 拒绝
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, {
      skillId: 'S04', scope: lockedAnchor, offline: true, locks: [{ ...lock, origin: 'manual-edit' }], options: { preserveFormat: true, filterLocked: false }
    }));
    expectErrorCode(r, ['LOCKED_CONTENT', 'AI_LOCK_VIOLATION'], '局部命中锁定');

    // 3) 越界：S03 item 范围改 summary -> 整包拒绝
    const candidate2 = clone(base);
    candidate2.basic.summary = '越范围修改摘要。';
    currentFetch = async () => modelContentResponse({ skillId: 'S03', content: candidate2, changes: [] });
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, {
      skillId: 'S03', scope: { kind: 'item', itemId: 'item_xinghe' }, offline: false, options: { filterLocked: true }
    }));
    expectErrorCode(r, ['OUT_OF_SCOPE', 'AI_SCOPE_VIOLATION'], '越范围');

    // 4) 事实编造
    const candidate3 = clone(base);
    candidate3.items[0].org = '编造未来科技有限公司';
    candidate3.skills.push('不存在的量子算法');
    currentFetch = async () => modelContentResponse({ skillId: 'S01', content: candidate3, changes: [] });
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { skillId: 'S01', offline: false }));
    expectErrorCode(r, ['FACT_VIOLATION', 'AI_FACT_VIOLATION'], '事实编造');

    // 5) 格式角色丢失
    const candidate4 = clone(base);
    candidate4.basic.summary = candidate4.basic.summary.replace(/\[\[h:[^\]]+\]\]/g, '').replace(/\[\[[^\]]+\]\]/g, '');
    candidate4.items[0].bullets = candidate4.items[0].bullets.map((b) => b.replace(/\[\[[^\]]+\]\]/g, ''));
    currentFetch = async () => modelContentResponse({ skillId: 'S01', content: candidate4, changes: [] });
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { skillId: 'S01', offline: false }));
    expectErrorCode(r, ['FORMAT_LOST', 'AI_FORMAT_LOST'], '格式丢失');

    // 6) 链接被删改
    const candidate5 = clone(base);
    candidate5.links = [];
    currentFetch = async () => modelContentResponse({ skillId: 'S01', content: candidate5, changes: [] });
    r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { skillId: 'S01', offline: false }));
    expectErrorCode(r, ['PROTECTED_FIELD', 'LINK_WOULD_BE_LOST', 'AI_LINK_LOST'], '链接丢失');

    // 全程不落库
    const after = await getSnapshot(ctx);
    assertNoWrite(stateSnapshot(state), after, '违规/过滤后业务状态');
    assertNoSecretLeak(JSON.stringify(r.json || {}));
  } finally { await ctx.close(); }
});

function stateSnapshot(state) {
  return {
    profile: state.profile, resumes: state.resumes, jobs: state.jobs,
    applications: state.applications, interviews: state.interviews, reviews: state.reviews,
    greetingTemplates: state.greetingTemplates
  };
}

test('POST /api/resumes/skill/run：无变化仅一行提示，异常模型（超时/非法 JSON/空响应）不改稿不写库', async () => {
  let mode = 'same';
  const ctx = await setup({
    fetchImpl: async () => {
      if (mode === 'timeout') {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }
      if (mode === 'malformed') return modelContentResponse(null, { rawBody: 'not json {oops' });
      if (mode === 'empty') return modelContentResponse(null, { rawBody: '' });
      if (mode === 'http500') return new Response(JSON.stringify({ error: { message: '上游失败' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      const state = await getState(ctx);
      return modelContentResponse({ skillId: 'S01', content: clone(resumeOf(state).content), changes: [] });
    }
  });
  try {
    enableLive(ctx);
    const state = await getState(ctx);
    const before = await getSnapshot(ctx);
    // 无变化
    let r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { skillId: 'S01', offline: false }));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.status, 'no_change');
    assert.equal(r.json.preview?.hasRealChange, false);
    assert.deepEqual(r.json.preview?.diff || [], []);
    assert.deepEqual(r.json.preview?.risks || [], []);
    assert.ok(r.json.preview?.oneLineHint, '无变化应给一行换方向提示');
    assert.deepEqual(r.json.patch?.ops || [], []);
    assertNoWrite(before, await getSnapshot(ctx), '无变化后业务状态');

    for (const [m, codes] of [
      ['timeout', ['AI_TIMEOUT']],
      ['malformed', ['AI_BAD_JSON', 'AI_BAD_RESPONSE']],
      ['empty', ['AI_BAD_JSON', 'AI_BAD_RESPONSE']],
      ['http500', ['AI_UPSTREAM_ERROR', 'AI_NETWORK_ERROR', 'AI_HTTP_ERROR', 'AI_BAD_RESPONSE']]
    ]) {
      mode = m;
      r = await ctx.request('POST', '/api/resumes/skill/run', runRequest(state, { skillId: 'S01', offline: false }));
      expectErrorCode(r, codes, `模型异常 ${m}`);
      assertNoSecretLeak(r.text);
      assertNoWrite(before, await getSnapshot(ctx), `${m} 后业务状态`);
    }
  } finally { await ctx.close(); }
});

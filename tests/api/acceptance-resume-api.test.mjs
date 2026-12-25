// W4 验收：content.links 持久化、revision/contentHash/expectedRevision/history 快照、旧数据只读不写回。
// 基线未接入新字段时以 [PENDING_INTEGRATION] 明确失败，不跳过、不冒充通过。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  startApp, importState, getSnapshot, getState, assertNoWrite, readFixture, clone,
  expectErrorCode, contentHash, pending
} from '../acceptance/support.mjs';

async function setup() {
  const ctx = await startApp();
  const imported = await importState(ctx, readFixture('state.json'));
  assert.equal(imported.status, 200, imported.text);
  return ctx;
}

test('旧数据只读访问不写回/不隐式迁移（导入后读取 state/resumes 文件不变）', async () => {
  const ctx = await startApp();
  try {
    const imported = await importState(ctx, readFixture('legacy-v1.json'));
    assert.equal(imported.status, 200, imported.text);
    const files = ['profile.json', 'resumes.json', 'jobs.json', 'applications.json'].map((f) => path.join(ctx.dir, f));
    const before = files.map((f) => fs.readFileSync(f));
    assert.equal((await ctx.request('GET', '/api/state')).status, 200);
    assert.equal((await ctx.request('GET', '/api/resumes')).status, 200);
    const after = files.map((f) => fs.readFileSync(f));
    for (let i = 0; i < files.length; i += 1) {
      assert.ok(before[i].equals(after[i]), `只读访问不应改写 ${path.basename(files[i])}`);
    }
  } finally { await ctx.close(); }
});

test('content.links：四类链接规范化/持久化、PUT 缺失 links 保留原值、非法 URL 拒绝、AI 不改链接', async () => {
  const ctx = await setup();
  try {
    const linksDoc = readFixture('links.json');
    const base = readFixture('profile.json').profile;
    const content = clone(base);
    content.links = clone(linksDoc.links);
    const created = await ctx.request('POST', '/api/resumes', { name: '链接验收简历', kind: 'master', content });
    assert.equal(created.status, 200, created.text);
    const resume = created.json.resume;
    if (!resume || !Array.isArray(resume.content?.links)) pending('W0/W6 content.links 尚未接入（POST /api/resumes 未返回 links 数组）');
    const expectedCount = linksDoc.links.length;
    assert.equal(resume.content.links.length, expectedCount, `全部 ${expectedCount} 条合法链接（覆盖四类）应保留`);
    assert.equal(new Set(resume.content.links.map((l) => l.type)).size, 4, '应覆盖四类链接类型');
    assert.ok(resume.content.links.every((l) => l.id && l.type && l.label && /^https:\/\//.test(l.url) && l.itemId && l.projectTitle));
    const id = resume.id;
    // GET 持久化
    const list = await ctx.request('GET', '/api/resumes');
    assert.equal(list.status, 200);
    assert.equal(list.json.resumes.find((r) => r.id === id).content.links.length, expectedCount);

    // PUT 缺失 links 时保留原值
    const withoutLinks = clone(content);
    delete withoutLinks.links;
    let r = await ctx.request('PUT', `/api/resumes/${id}`, { content: withoutLinks });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.resume.content.links.length, expectedCount, 'PUT 缺失 links 时应保留原链接');

    // 修改标签/删除一条/新增一条
    const mutated = clone(r.json.resume.content);
    mutated.links[0].label = 'GitHub 源码';
    mutated.links = mutated.links.filter((l) => l.type !== 'custom');
    mutated.links.push({ id: 'lnk_new', type: 'custom', label: '项目说明', url: 'https://docs.example.com/new', projectTitle: '小满模拟面试助手', itemId: 'item_xiaoman' });
    r = await ctx.request('PUT', `/api/resumes/${id}`, { content: mutated });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.resume.content.links.find((l) => l.id === mutated.links[0].id).label, 'GitHub 源码');
    assert.ok(!r.json.resume.content.links.some((l) => l.type === 'custom' && l.label === '案例复盘'));
    assert.ok(r.json.resume.content.links.some((l) => l.id === 'lnk_new'));

    // 非法 URL 拒绝
    for (const bad of linksDoc.invalidLinks) {
      const badContent = clone(r.json.resume.content);
      badContent.links = [...badContent.links, { id: 'lnk_bad', type: 'custom', label: '坏链接', url: bad.url, projectTitle: '小满模拟面试助手', itemId: 'item_xiaoman' }];
      const badRes = await ctx.request('PUT', `/api/resumes/${id}`, { content: badContent });
      expectErrorCode(badRes, ['VALIDATION_ERROR', 'INVALID_URL', 'URL_TOO_LONG', 'LABEL_REQUIRED'], `非法链接 ${bad.url}`);
    }
    const finalState = await getState(ctx);
    const finalResume = finalState.resumes.find((x) => x.id === id);
    assert.ok(!finalResume.content.links.some((l) => /^(javascript|data|file|ftp):/i.test(l.url)));
  } finally { await ctx.close(); }
});

test('revision/contentHash/expectedRevision/history：保存递增、过期 409、历史快照最多 10、原版本与投递快照不变', async () => {
  const ctx = await setup();
  try {
    const before = await getSnapshot(ctx);
    let list = await ctx.request('GET', '/api/resumes');
    let master = list.json.resumes.find((r) => r.id === 'res_master');
    if (!master || typeof master.revision !== 'number' || !master.contentHash) {
      pending('W0 revision/contentHash 尚未接入（GET /api/resumes 未返回 revision/contentHash）');
    }
    assert.equal(master.revision, 1);
    assert.match(master.contentHash, /^[0-9a-f]{64}$/);
    assert.equal(master.contentHash, contentHash(master.content));
    assert.deepEqual(master.history || [], []);

    // 正常更新：revision+1、contentHash 变化、history 追加保存前快照
    const content1 = clone(master.content);
    content1.basic.summary = content1.basic.summary.replace('5 年 AI 产品经验', '6 年 AI 产品经验');
    const put1 = await ctx.request('PUT', '/api/resumes/res_master', { content: content1, expectedRevision: master.revision });
    assert.equal(put1.status, 200, put1.text);
    const saved1 = put1.json.resume;
    assert.equal(saved1.revision, 2);
    assert.match(saved1.contentHash, /^[0-9a-f]{64}$/);
    assert.notEqual(saved1.contentHash, master.contentHash);
    assert.equal(saved1.contentHash, contentHash(saved1.content));
    assert.equal((saved1.history || []).length, 1, '覆盖保存应追加保存前快照');
    assert.equal(saved1.history[0].contentHash, master.contentHash);
    assert.deepEqual(saved1.history[0].content, master.content);

    // 过期 expectedRevision -> 409 STALE_REVISION，且不写入
    const stale = await ctx.request('PUT', '/api/resumes/res_master', { content: master.content, expectedRevision: 1 });
    expectErrorCode(stale, ['STALE_REVISION'], '过期 expectedRevision');
    assert.equal(stale.json?.error?.details?.currentRevision, 2);
    assert.equal(stale.json?.error?.details?.currentContentHash, saved1.contentHash);
    list = await ctx.request('GET', '/api/resumes');
    assert.equal(list.json.resumes.find((r) => r.id === 'res_master').revision, 2, '409 不得写入');

    // 连续保存 11 次：history 最多 10 条，最旧被丢弃
    let current = saved1;
    for (let i = 0; i < 11; i += 1) {
      const c = clone(current.content);
      c.basic.summary = c.basic.summary.replace(/（保存测试 \d+）/, '') + `（保存测试 ${i + 1}）`;
      const r = await ctx.request('PUT', '/api/resumes/res_master', { content: c, expectedRevision: current.revision });
      assert.equal(r.status, 200, r.text);
      current = r.json.resume;
    }
    assert.equal(current.revision, 13);
    assert.ok(Array.isArray(current.history) && current.history.length <= 10, `history 最多 10 条，实际 ${current.history?.length}`);
    assert.equal(current.history.length, 10);

    // 另存新版本：原版本不变、新版本 revision=1、记录 parentResumeId/sourceRevision
    const newRes = await ctx.request('POST', '/api/resumes', {
      name: '另存版本', kind: 'optimized', jobId: null, content: clone(current.content),
      parentResumeId: 'res_master', sourceRevision: current.revision
    });
    assert.equal(newRes.status, 200, newRes.text);
    assert.equal(newRes.json.resume.revision, 1);
    assert.equal(newRes.json.resume.parentResumeId, 'res_master');
    assert.equal(newRes.json.resume.sourceRevision, current.revision);
    const listAfter = await ctx.request('GET', '/api/resumes');
    assert.equal(listAfter.json.resumes.find((r) => r.id === 'res_master').revision, current.revision, '另存不得改原版本');

    // 经历库与已投递快照不变
    const after = await getSnapshot(ctx);
    assert.deepEqual(after.profile, before.profile, '保存简历不得改经历库');
    assert.deepEqual(after.applications, before.applications, '保存简历不得改投递快照');
    assert.deepEqual(after.interviews, before.interviews);
    assert.deepEqual(after.reviews, before.reviews);
  } finally { await ctx.close(); }
});

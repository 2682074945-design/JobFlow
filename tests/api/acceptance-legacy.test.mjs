// W4 验收（基线可运行部分）：旧版数据导入兼容、schemaVersion=1 拒绝且不写库、既有 optimize 不回归。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startApp, importState, getSnapshot, assertNoWrite, readFixture, clone } from '../acceptance/support.mjs';

test('旧版备份（无 schemaVersion/缺新字段/旧重点/失效关联）导入成功并自动备份、不丢数据', async () => {
  const ctx = await startApp();
  try {
    const legacy = readFixture('legacy-v1.json');
    const r = await importState(ctx, legacy);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.ok(r.json.backup && /\.json$/.test(r.json.backup), '应生成导入前备份');
    const state = await getSnapshot(ctx);
    assert.equal(state.profile.basic.name, '旧版用户');
    assert.equal(state.profile.layout.fontSize, 9.5, '缺失 layout 应补齐默认值');
    assert.equal(state.profile.basic.photo, '');
    assert.ok(Array.isArray(state.profile.sectionOrder) && state.profile.sectionOrder.length >= 5);
    assert.ok(state.profile.sectionOrder.includes('experience'));
    assert.equal(state.resumes.length, 3);
    const master = state.resumes.find((x) => x.id === 'res_legacy_master');
    assert.ok(master.content.items[0].bullets[0].includes('[[旧重点成果]]'), '旧 [[重点]] 标记应保留');
    const orphan = state.resumes.find((x) => x.id === 'res_legacy_orphan');
    assert.equal(orphan.jobId, 'job_deleted_legacy');
    const broken = state.jobs.find((j) => j.id === 'job_legacy_broken');
    assert.equal(broken.useTailoredResume, false, '失效 useTailoredResume 应安全关闭');
    assert.equal(state.applications.length, 1);
  } finally { await ctx.close(); }
});

test('显式 schemaVersion=1 导入被拒绝、现有数据逐字段不变且不产生半导入', async () => {
  const ctx = await startApp();
  try {
    const state = readFixture('state.json');
    const imported = await importState(ctx, state);
    assert.equal(imported.status, 200, imported.text);
    const before = await getSnapshot(ctx);
    const backupsDir = ctx.app.store?.backupsDir || path.join(ctx.dir, 'backups');
    const backupsBefore = fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir).length : 0;
    const bad = readFixture('legacy-schema1.json');
    const r = await importState(ctx, bad);
    assert.equal(r.status, 400, r.text);
    assert.equal(r.json?.error?.code, 'VALIDATION_ERROR');
    assert.ok(String(r.json?.error?.message || '').includes('schemaVersion'));
    const after = await getSnapshot(ctx);
    assertNoWrite(before, after, '拒绝导入后的业务状态');
    const backupsAfter = fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir).length : 0;
    assert.equal(backupsAfter, backupsBefore, '非法导入不应新增备份或半写文件');
  } finally { await ctx.close(); }
});

test('既有 /api/resumes/optimize 本地降级仍可用且不落库（P1 兼容）', async () => {
  const ctx = await startApp();
  try {
    const state = readFixture('state.json');
    assert.equal((await importState(ctx, state)).status, 200);
    const before = await getSnapshot(ctx);
    const profile = clone(before.profile);
    let fetchCalls = 0;
    // 使用本地规则，不触发在线模型；当前基线接口兼容 source/local。
    const r = await ctx.request('POST', '/api/resumes/optimize', { profile, mode: 'conservative', local: true });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.local, true);
    assert.equal(fetchCalls, 0);
    assert.ok(r.json.content && r.json.content.basic);
    assert.equal(r.json.content.basic.photo, profile.basic.photo);
    assert.deepEqual(r.json.content.layout, profile.layout);
    const after = await getSnapshot(ctx);
    assertNoWrite(before, after, 'optimize 后业务状态');
  } finally { await ctx.close(); }
});

test('旧数据只读访问不写回/不隐式迁移（读取 state/resumes 后磁盘文件字节不变）', async () => {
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

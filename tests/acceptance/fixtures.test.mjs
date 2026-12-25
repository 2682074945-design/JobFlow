// W4 验收 fixtures 自检（基线可运行）：脱敏、引用、重复文字偏移、旧数据模型兼容。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  FIXTURE_DIR,
  ROOT,
  readFixture,
  plainFromRaw,
  findOccurrences,
  resolveTargetRaw,
  isPendingError
} from './support.mjs';
import { validateImportData, normalizeProfile } from '../../packages/shared/model.mjs';

const FILES = fs.readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json'));

test('验收 fixtures 全部为合法 JSON 且脱敏（无密钥/本机路径/非占位手机号）', () => {
  const secretRe = /(?:^|[^A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/;
  const pathRe = /\/Users\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\Users\\[^\s\\]+/i;
  const phoneRe = /(?<![0-9A-Za-z])1[3-9]\d{9}(?![0-9A-Za-z])/g;
  for (const file of FILES) {
    const text = fs.readFileSync(path.join(FIXTURE_DIR, file), 'utf8');
    assert.ok(!secretRe.test(text), `${file} 含密钥样式`);
    assert.ok(!pathRe.test(text), `${file} 含本机绝对路径`);
    let m;
    phoneRe.lastIndex = 0;
    while ((m = phoneRe.exec(text)) !== null) {
      assert.ok(['13800000000', '13900000000'].includes(m[0]), `${file} 含非占位手机号 ${m[0]}`);
    }
    assert.doesNotThrow(() => JSON.parse(text), `${file} 应为合法 JSON`);
  }
});

test('state/profile/jobs/links/long 交叉引用一致且通过当前模型校验', () => {
  const profileDoc = readFixture('profile.json');
  const jobsDoc = readFixture('jobs.json');
  const state = readFixture('state.json');
  const linksDoc = readFixture('links.json');
  const longDoc = readFixture('long-resume.json');

  assert.deepEqual(state.profile, profileDoc.profile);
  assert.deepEqual((state.jobs || []).map((j) => j.id).sort(), (jobsDoc.jobs || []).map((j) => j.id).sort());
  assert.equal(jobsDoc.jobs.length, 6);
  assert.equal((state.resumes || []).length, 4);
  assert.ok(state.resumes.every((r) => Array.isArray(r.content.links)), '每个 resume.content 应含 links 数组');
  assert.ok(Array.isArray(state.profile.links) && state.profile.links.length === 1);
  assert.ok(linksDoc.links.every((l) => l.itemId && l.projectTitle && /^https:\/\//.test(l.url)));
  assert.equal(new Set(linksDoc.links.map((l) => l.type)).size, 4);
  assert.ok(linksDoc.invalidLinks.length >= 5);
  assert.equal(validateImportData(state).ok, true, JSON.stringify(validateImportData(state).errors));
  assert.equal(validateImportData({ schemaVersion: 2, profile: longDoc.profile, resumes: [], jobs: [], applications: [], interviews: [], reviews: [] }).ok, true);
});

test('重复文字定位表与实际内容一致（5 处“推动需求落地”/3 处“用户研究”）', () => {
  const profileDoc = readFixture('profile.json');
  const content = profileDoc.profile;
  for (const dup of profileDoc.duplicates) {
    const actual = findOccurrences(content, dup.phrase);
    assert.equal(actual.length, dup.totalOccurrences, `${dup.phrase} 实际 ${actual.length} 处`);
    for (const occ of dup.occurrences || []) {
      if (occ.targetId) {
        const raw = resolveTargetRaw(content, occ.targetId);
        assert.notEqual(raw, null, `targetId 不存在：${occ.targetId}`);
        const plain = plainFromRaw(raw);
        assert.equal(plain.slice(occ.start, occ.end), dup.phrase, `${occ.targetId} 偏移 ${occ.start}-${occ.end} 不匹配`);
        assert.equal(occ.plainLine, plain, `${occ.targetId} plainLine 不匹配`);
        assert.ok(actual.some((a) => a.targetId === occ.targetId && a.start === occ.start && a.end === occ.end && a.occurrence === occ.occurrence), `实际出现位置缺少 ${occ.targetId}:${occ.start}-${occ.end}`);
      }
    }
  }
  // 跨条目同句由 itemId 区分；同一行内多次出现用 occurrence 区分
  assert.ok(profileDoc.locks.some((l) => l.kind === 'range' && l.anchor.segments[0].targetId === 'item:item_xinghe:bullets:1'));
  assert.ok(profileDoc.locks.some((l) => l.kind === 'item'));
  assert.ok(profileDoc.locks.some((l) => l.kind === 'section'));
});

test('旧版数据模型：无 schemaVersion/缺新字段兼容，schemaVersion=1 拒绝，旧标记保留', () => {
  const legacy = readFixture('legacy-v1.json');
  const schema1 = readFixture('legacy-schema1.json');
  assert.equal(validateImportData(legacy).ok, true, JSON.stringify(validateImportData(legacy).errors));
  const normalized = normalizeProfile(legacy.profile);
  assert.equal(normalized.layout.fontSize, 9.5);
  assert.equal(normalized.basic.photo, '');
  assert.ok(Array.isArray(normalized.sectionOrder) && normalized.sectionOrder.length >= 5);
  assert.ok(normalized.items[0].bullets[0].includes('[[旧重点成果]]'));
  const res1 = validateImportData(schema1);
  assert.equal(res1.ok, false);
  assert.ok(res1.errors.some((e) => /schemaVersion/.test(e)));
});

test('AI 场景 fixture 结构完整并覆盖契约错误码', () => {
  const ai = readFixture('ai-scenarios.json');
  const ids = new Set(ai.scenarios.map((s) => s.id));
  assert.equal(ids.size, ai.scenarios.length);
  for (const required of ['valid-document', 'valid-experience', 'valid-cross-sentence', 'valid-duplicate-occurrence', 'locked-skip-whole', 'locked-reject-local', 'out-of-scope-extra-section', 'fact-fabrication', 'jd-as-experience', 'format-loss', 'link-tamper', 'no-change', 'timeout', 'malformed-json', 'empty-response', 'stale-revision', 'hash-mismatch', 'offline-local-all', 's07-disabled', 's02-job-required']) {
    assert.ok(ids.has(required), `缺少场景 ${required}`);
  }
  const codes = new Set();
  for (const s of ai.scenarios) {
    const list = s.expected?.errorCode;
    if (Array.isArray(list)) list.forEach((c) => codes.add(c));
    else if (list) codes.add(list);
  }
  for (const code of ['OUT_OF_SCOPE', 'LOCKED_CONTENT', 'FACT_VIOLATION', 'FORMAT_LOST', 'AI_TIMEOUT', 'AI_BAD_JSON', 'STALE_REVISION', 'HASH_MISMATCH', 'SKILL_NOT_ENABLED', 'JOB_REQUIRED']) {
    assert.ok(codes.has(code), `场景未覆盖错误码 ${code}`);
  }
});

test('基线校验：待联调错误可被识别（不以跳过冒充通过）', () => {
  const err = new Error('[PENDING_INTEGRATION] 示例');
  assert.equal(isPendingError(err), true);
  assert.equal(isPendingError(new Error('普通失败')), false);
  assert.ok(fs.existsSync(path.join(ROOT, 'tests', 'acceptance', 'support.mjs')));
});

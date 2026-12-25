// W4 验收：W5 草稿/锚点/锁/补丁纯引擎契约（核心行为；未实现时 [PENDING_INTEGRATION]）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readFixture, clone, contentHash, stableStringify, makeRangeAnchor, makeSegment,
  resolveTargetRaw, requireModule, pending
} from './support.mjs';

const REQUIRED_EXPORTS = [
  'resolveAnchor', 'buildPatch', 'validatePatch', 'applyPatch', 'diffContent', 'contentHash',
  'stableStringify', 'createSession', 'applySessionPatch', 'undo', 'redo', 'discard',
  'saveSession', 'restoreSession', 'isLocked', 'createManualLock', 'unlock',
  'legacyTargetToCanonical', 'canonicalToLegacyTarget'
];

async function loadDraft() {
  const mod = await requireModule('packages/resume/draft.mjs', 'W5 草稿/锁定引擎 packages/resume/draft.mjs');
  const missing = REQUIRED_EXPORTS.filter((name) => typeof mod[name] !== 'function');
  if (missing.length) pending(`W5 packages/resume/draft.mjs 缺少导出：${missing.join(', ')}`);
  return mod;
}

test('W5 导出与哈希：packages/resume/draft.mjs 与 web/lib/resume-draft.js 同 API，stableStringify/contentHash 稳定', async () => {
  const draft = await loadDraft();
  const webDraft = await requireModule('web/lib/resume-draft.js', 'W5 浏览器镜像 web/lib/resume-draft.js');
  const missingWeb = REQUIRED_EXPORTS.filter((name) => typeof webDraft[name] !== 'function');
  assert.deepEqual(missingWeb, [], `web/lib/resume-draft.js 缺少导出：${missingWeb.join(', ')}`);
  const a = { b: 1, a: [2, { d: 4, c: 3 }] };
  const b = { a: [2, { c: 3, d: 4 }], b: 1 };
  assert.equal(stableStringify(a), stableStringify(b));
  assert.equal(contentHash(a), contentHash(b));
  assert.match(contentHash(a), /^[0-9a-f]{64}$/);
  assert.notEqual(contentHash(a), contentHash({ ...a, b: 2 }));
  // 独立镜像与模块一致
  const content = readFixture('profile.json').profile;
  assert.equal(draft.contentHash(content), contentHash(content));
  assert.equal(draft.contentHash(content), draft.contentHash(clone(content)));
});

test('W5 锚点：重复文本按 itemId/offset/occurrence 定位，跨句可解析，歧义拒绝且不误改其他条目', async () => {
  const draft = await loadDraft();
  const content = readFixture('profile.json').profile;
  const occurrences = [
    ['summary:1', '推动需求落地', 0, 0],
    ['summary:2', '推动需求落地', 0, 19],
    ['item:item_xinghe:bullets:1', '推动需求落地', 0, 0],
    ['item:item_xinghe:bullets:2', '推动需求落地', 0, 4],
    ['item:item_xiaoman:bullets:1', '推动需求落地', 0, 0]
  ];
  for (const [targetId, quote, occ, expectedStart] of occurrences) {
    const anchor = makeRangeAnchor(content, targetId, quote, occ);
    assert.equal(anchor.segments[0].start, expectedStart, `${targetId} 偏移`);
    const res = draft.resolveAnchor(content, anchor);
    assert.equal(res.ok, true, `${targetId} 应解析成功：${JSON.stringify(res.error || res)}`);
    const seg = res.resolved?.segments?.[0] || res.resolved?.segment || (res.resolved && typeof res.resolved.start === 'number' ? res.resolved : anchor.segments[0]);
    assert.equal(seg.targetId, targetId);
    assert.equal(seg.start, expectedStart);
  }
  // 跨句选区（同一字段内多句）
  const cross = makeRangeAnchor(content, 'summary:1', '推动需求落地，主导 3 次版本迭代并沉淀评测规则。', 0);
  assert.equal(cross.segments[0].start, 0);
  assert.equal(cross.segments[0].end, 25);
  assert.equal(draft.resolveAnchor(content, cross).ok, true);
  // 同词多次无上下文/occurrence 消歧 -> 歧义拒绝
  const ambiguousContent = clone(content);
  ambiguousContent.customSections = [{ id: 'sec_amb', title: '校园经历', kind: 'lines', lines: ['参与用户研究并输出用户研究复盘。'], items: [] }];
  const raw = ambiguousContent.customSections[0].lines[0];
  const first = raw.indexOf('用户研究');
  const ambiguousAnchor = {
    kind: 'range',
    segments: [{ targetId: 'customsec:sec_amb:line:0', sectionId: 'custom:sec_amb', field: 'lines', lineIndex: 0, start: first, end: first + 4, quote: '用户研究', prefix: '', suffix: '', occurrence: null }],
    quote: '用户研究'
  };
  const amb = draft.resolveAnchor(ambiguousContent, ambiguousAnchor);
  assert.equal(amb.ok, false, '同词多次无消歧应拒绝');
  const code = amb.error?.code || amb.code || (typeof amb.error === 'string' ? amb.error : '');
  assert.ok(['ANCHOR_AMBIGUOUS', 'ANCHOR_INVALID'].includes(code), `歧义错误码异常：${code}`);
});

test('W5 锁定偏移：锁定片段前后手改后按 quote/上下文重定位，无法可靠重定位则保守失败不误锁', async () => {
  const draft = await loadDraft();
  const content = readFixture('profile.json').profile;
  // 锁定摘要第 3 行“推动需求落地”
  const anchor = makeRangeAnchor(content, 'summary:2', '推动需求落地', 0);
  const seg = anchor.segments[0];
  assert.ok(seg.prefix.includes('熟悉 Prompt 工程与数据分析') && seg.suffix.includes('并复盘效果'));
  // 在锁定片段前手改（前缀增加文字，偏移后移）
  const edited = clone(content);
  const lines = edited.basic.summary.split('\n');
  lines[2] = `补充说明：${lines[2]}`;
  edited.basic.summary = lines.join('\n');
  const newPlain = resolveTargetRaw(edited, 'summary:2').replace(/\[\[([^\]\n]+)\]\]/g, (_, inner) => {
    const m = /^(?:bu|b|u|h):([\s\S]*)$/.exec(inner); return m ? m[1] : inner;
  });
  const expectedStart = newPlain.indexOf('推动需求落地');
  const res = draft.resolveAnchor(edited, anchor);
  assert.equal(res.ok, true, `锁定位移后应可重定位：${JSON.stringify(res.error || res)}`);
  const newSeg = res.resolved?.segments?.[0] || res.resolved?.segment || (res.resolved && typeof res.resolved.start === 'number' ? res.resolved : {});
  assert.equal(newSeg.start, expectedStart, '锁应随前缀手改后移，保持指向同一片段');
  // 锁定片段被删除 -> 不可重定位，保守失败
  const deleted = clone(content);
  deleted.basic.summary = deleted.basic.summary.replace('能推动需求落地并复盘效果', '能复盘效果');
  const gone = draft.resolveAnchor(deleted, anchor);
  assert.equal(gone.ok, false, '锁定片段不存在时应保守失败');
  // isLocked 交集判定
  const lock = { id: 'lock_1', kind: 'range', anchor, origin: 'manual-edit' };
  const hit = draft.isLocked(anchor, [lock]);
  assert.equal(hit.locked, true);
  assert.ok(Array.isArray(hit.locks) && hit.locks.some((l) => l.id === 'lock_1'));
  const other = makeRangeAnchor(content, 'item:item_xiaoman:bullets:1', '推动需求落地', 0);
  assert.equal(draft.isLocked(other, [lock]).locked, false, '不同条目的相同词不应被误锁');
});

test('W5 补丁：范围外/锁定/格式/结构/基础不匹配拒绝；整份 filterLocked 跳过锁定并保留，其余照常', async () => {
  const draft = await loadDraft();
  const content = readFixture('profile.json').profile;
  const baseHash = contentHash(content);
  const segLocked = makeSegment(content, 'item:item_xinghe:bullets:1', '推动需求落地', 0);
  const segOther = makeSegment(content, 'item:item_xinghe:bullets:0', '负责错题本需求调研', 0);
  const lock = { id: 'lock_sel_bullet1', kind: 'range', anchor: { kind: 'range', segments: [segLocked], quote: '推动需求落地' }, origin: 'explicit' };
  const opLocked = { id: 'op_locked', op: 'replace', target: { kind: 'range', segments: [segLocked] }, before: '推动需求落地', after: '主导需求落地', reason: '润色', risk: 'none' };
  const opOther = { id: 'op_other', op: 'replace', target: { kind: 'range', segments: [segOther] }, before: '负责错题本需求调研', after: '主导错题本需求调研', reason: '润色', risk: 'none' };
  const patch = { patchId: 'patch_1', skillId: 'S01', baseRevision: 1, baseHash, scope: { kind: 'resume' }, ops: [opLocked, opOther], summary: '测试' };

  // filterLocked=false：原子拒绝，不改内容
  const reject = draft.applyPatch(content, patch, { locks: [lock], filterLocked: false });
  assert.equal(reject.ok, false, '命中锁且不过滤时应拒绝');
  assert.equal(reject.changed, false);
  assert.equal(reject.content.basic.summary, content.basic.summary);
  assert.equal(reject.content.items[0].bullets[1], content.items[0].bullets[1]);

  // filterLocked=true：跳过锁定 op，应用非锁定 op
  const filtered = draft.applyPatch(content, patch, { locks: [lock], filterLocked: true });
  assert.equal(filtered.ok, true, JSON.stringify(filtered.violations || []));
  assert.equal(filtered.changed, true);
  assert.ok(Array.isArray(filtered.skippedLocked) && filtered.skippedLocked.length >= 1, '应记录 skippedLocked');
  assert.ok(filtered.content.items[0].bullets[1].includes('推动需求落地'), '锁定内容应逐字保留');
  assert.ok(!filtered.content.items[0].bullets[1].includes('主导需求落地'));
  assert.ok(filtered.content.items[0].bullets[0].includes('主导错题本需求调研'), '非锁定 op 应应用');
  assert.equal(filtered.content.links.length, content.links.length, '链接不得变化');
  assert.equal(filtered.content.basic.photo, content.basic.photo);

  // 范围外：S03 item 范围却改 summary
  const segSummary = makeSegment(content, 'summary:1', '推动需求落地', 0);
  const opSummary = { id: 'op_out', op: 'replace', target: { kind: 'range', segments: [segSummary] }, before: '推动需求落地', after: '落地需求', reason: '越界', risk: 'none' };
  const outPatch = { ...patch, scope: { kind: 'item', itemId: 'item_xinghe' }, ops: [opSummary] };
  const out = draft.validatePatch(content, outPatch, { scope: outPatch.scope, locks: [] });
  assert.equal(out.ok, false, '范围外 op 应拒绝');
  assert.ok((out.violations || []).some((v) => /OUT_OF_SCOPE|AI_SCOPE_VIOLATION/.test(String(v.code || v))), `应报告范围外：${JSON.stringify(out.violations)}`);

  // 基础不匹配：before 与当前内容不一致
  const mismatchOp = { ...opOther, before: '不存在的旧文本' };
  const mismatchPatch = { ...patch, ops: [mismatchOp] };
  const mismatch = draft.applyPatch(content, mismatchPatch, { locks: [], filterLocked: false });
  assert.equal(mismatch.ok, false, 'before 不匹配应拒绝');
  assert.ok((mismatch.violations || []).some((v) => /PATCH_BASE_MISMATCH/.test(String(v.code || v))));

  // 结构保护/事实：候选改 org/skills/links 不应生成覆盖操作
  const candidate = clone(content);
  candidate.items[0].org = '编造未来科技有限公司';
  candidate.skills.push('不存在的量子算法');
  candidate.links = [];
  const built = draft.buildPatch(content, candidate, { skillId: 'S01', scope: { kind: 'resume' }, baseRevision: 1, baseHash, locks: [] });
  assert.ok(Array.isArray(built.ops));
  assert.ok(!built.ops.some((op) => JSON.stringify(op.target || {}).includes(':org') || JSON.stringify(op).includes('编造未来科技有限公司')), '不得生成改 org 的 op');
  assert.ok(!built.ops.some((op) => JSON.stringify(op.target || {}).includes('links')), '不得生成改 links 的 op');
  const builtApply = draft.applyPatch(content, built, { locks: [], filterLocked: false });
  if (builtApply.ok) {
    assert.equal(builtApply.content.items[0].org, content.items[0].org);
    assert.deepEqual(builtApply.content.skills, content.skills);
    assert.deepEqual(builtApply.content.links, content.links);
  }

  // 格式角色丢失：候选去掉 [[h:]]/[[bu:]] -> 应拒绝
  const formatCandidate = clone(content);
  formatCandidate.basic.summary = formatCandidate.basic.summary.replace(/\[\[[^\]]+\]\]/g, '');
  formatCandidate.items[0].bullets = formatCandidate.items[0].bullets.map((b) => b.replace(/\[\[[^\]]+\]\]/g, ''));
  const fmtBuilt = draft.buildPatch(content, formatCandidate, { skillId: 'S01', scope: { kind: 'resume' }, baseRevision: 1, baseHash, locks: [] });
  const fmtApply = draft.applyPatch(content, fmtBuilt, { locks: [], filterLocked: false });
  assert.equal(fmtApply.ok, false, '格式角色丢失应拒绝');
  assert.ok((fmtApply.violations || []).some((v) => /FORMAT_LOST|AI_FORMAT_LOST/.test(String(v.code || v))));

  // 无变化：ops 为空，hasRealChange false
  const sameBuilt = draft.buildPatch(content, clone(content), { skillId: 'S01', scope: { kind: 'resume' }, baseRevision: 1, baseHash, locks: [] });
  assert.deepEqual(sameBuilt.ops, []);
  const diff = draft.diffContent(content, clone(content), { locks: [] });
  assert.equal(diff.hasRealChange, false);
  assert.deepEqual(diff.changes, []);
});

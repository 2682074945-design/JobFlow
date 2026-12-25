// W4 验收：W6 作品链接/紧凑展示/分页纯模块契约；未实现时 [PENDING_INTEGRATION]。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFixture, clone, requireModule, pending } from './support.mjs';

const REQUIRED = ['LINK_TYPES', 'normalizeLinks', 'validateLink', 'inferLinkType', 'groupLinksByProject', 'renderLinksHtml', 'compactLinkPlan'];

async function loadLinks() {
  const mod = await requireModule('packages/resume/links.mjs', 'W6 链接模块 packages/resume/links.mjs');
  const missing = REQUIRED.filter((name) => !(name in mod));
  if (missing.length) pending(`W6 packages/resume/links.mjs 缺少导出：${missing.join(', ')}`);
  return mod;
}

async function loadPagination() {
  const mod = await requireModule('web/lib/resume-pagination.js', 'W6 分页模块 web/lib/resume-pagination.js');
  const missing = ['detectPagination', 'suggestCompression', 'measurePageOverflow'].filter((name) => typeof mod[name] !== 'function');
  if (missing.length) pending(`W6 web/lib/resume-pagination.js 缺少导出：${missing.join(', ')}`);
  return mod;
}

function isValidResult(value) {
  if (typeof value === 'boolean') return value;
  if (!value || typeof value !== 'object') return false;
  if (typeof value.ok === 'boolean') return value.ok;
  if (typeof value.valid === 'boolean') return value.valid;
  return false;
}

test('W6 链接校验：四类合法 http/https 通过，javascript/data/file/ftp/空串/相对路径拒绝', async () => {
  const mod = await loadLinks();
  const doc = readFixture('links.json');
  assert.ok(Array.isArray(mod.LINK_TYPES) || typeof mod.LINK_TYPES === 'object');
  for (const link of doc.links) {
    const res = mod.validateLink(link);
    assert.equal(isValidResult(res), true, `合法链接应通过：${link.url} -> ${JSON.stringify(res)}`);
  }
  for (const bad of doc.invalidLinks) {
    const res = mod.validateLink({ id: 'bad', type: 'custom', label: '坏链接', url: bad.url, projectTitle: '示例项目' });
    assert.equal(isValidResult(res), false, `非法链接应拒绝：${bad.url} -> ${JSON.stringify(res)}`);
  }
  // 相对路径 / 非 http(s)
  for (const url of ['/relative', 'example.com/a', 'http://', 'https://', 'javascript:alert(1)']) {
    assert.equal(isValidResult(mod.validateLink({ type: 'custom', label: 'x', url })), false, `应拒绝 ${url}`);
  }
});

test('W6 normalizeLinks：四类保留、去重、裁剪、非法丢弃/报告、不产生不安全协议', async () => {
  const mod = await loadLinks();
  const doc = readFixture('links.json');
  const input = [...clone(doc.links), ...clone(doc.links), ...clone(doc.invalidLinks).map((x, i) => ({ ...x, id: `bad_${i}` }))];
  const out = mod.normalizeLinks(input);
  const list = Array.isArray(out) ? out : (out.links || out.items || []);
  assert.ok(Array.isArray(list), `normalizeLinks 应返回数组或 {links}：${typeof out}`);
  assert.equal(list.length, doc.links.length, `去重并丢弃非法后应保留 ${doc.links.length} 条，实际 ${list.length}`);
  assert.equal(new Set(list.map((l) => l.type)).size, 4, '四类合法链接均应保留');
  assert.equal(new Set(list.map((l) => `${l.itemId}|${l.url}`)).size, list.length, '同 itemId+url 应去重');
  assert.ok(list.every((l) => /^https:\/\//.test(l.url) && l.label && l.type && l.itemId && l.projectTitle));
  assert.ok(!list.some((l) => /^(javascript|data|file|ftp):/i.test(l.url)));
});

test('W6 inferLinkType/groupLinksByProject：按项目标题紧凑分组，四类链接挂同一项目', async () => {
  const mod = await loadLinks();
  const doc = readFixture('links.json');
  if (typeof mod.inferLinkType === 'function') {
    const gh = mod.inferLinkType('https://github.com/example-org/demo');
    assert.ok(String(gh).toLowerCase().includes('github'), `GitHub URL 应推断 github，实际 ${gh}`);
  }
  const grouped = mod.groupLinksByProject(doc.links);
  const groups = Array.isArray(grouped) ? grouped : (grouped.groups || grouped.items || Object.values(grouped || {}));
  assert.ok(groups.length >= 1, '应返回分组');
  const flat = groups.flatMap((g) => g.links || g.items || []);
  assert.equal(flat.length, doc.links.length);
  const projectGroup = groups.find((g) => (g.projectTitle || g.title) === '小满模拟面试助手') || groups[0];
  const projectLinks = projectGroup.links || projectGroup.items || [];
  assert.ok(projectLinks.length >= 4, '四类链接应归到同一项目');
  assert.equal(new Set(projectLinks.map((l) => l.type)).size, 4);
});

test('W6 renderLinksHtml：输出真实 <a href>，带 noopener/noreferrer，不渲染不安全协议，不展开长 URL 正文', async () => {
  const mod = await loadLinks();
  const doc = readFixture('links.json');
  const html = String(mod.renderLinksHtml(doc.links) || '');
  for (const link of doc.links) {
    const escapedUrl = link.url.replace(/&/g, '&amp;');
    assert.ok(html.includes(`href="${link.url}"`) || html.includes(`href="${escapedUrl}"`), `HTML 应包含真实 href：${link.url}`);
    assert.ok(html.includes(link.label), `HTML 应包含标签：${link.label}`);
  }
  assert.ok(/target="_blank"/.test(html));
  assert.ok(/rel="noopener noreferrer"/.test(html));
  const badHtml = String(mod.renderLinksHtml([{ id: 'bad', type: 'custom', label: '坏', url: 'javascript:alert(1)', projectTitle: '示例' }]) || '');
  assert.ok(!/javascript:/i.test(badHtml), '不得渲染 javascript: 链接');
  const longUrl = 'https://demo.example.com/interview-assistant?from=resume&scene=preview';
  const visibleText = html.replace(/<[^>]+>/g, ' ');
  assert.ok(!visibleText.includes(longUrl), '长 URL 不应作为可见正文展开');
});

test('W6 分页检测/压缩：长简历溢出可检测，压缩计划不删除链接/锁定内容，短简历不误报溢出', async () => {
  const mod = await loadPagination();
  const longDoc = readFixture('long-resume.json');
  const profileDoc = readFixture('profile.json');
  const shortRes = mod.detectPagination({ content: profileDoc.profile, layout: profileDoc.profile.layout });
  const longRes = mod.detectPagination({ content: longDoc.profile, layout: longDoc.profile.layout });
  assert.ok(shortRes && typeof shortRes === 'object');
  assert.ok(longRes && typeof longRes === 'object');
  assert.equal(typeof longRes.pages, 'number');
  assert.ok(longRes.pages >= shortRes.pages, `长简历页数 ${longRes.pages} 应不少于短简历 ${shortRes.pages}`);
  assert.ok(longRes.pages >= 2 || longRes.overflow === true, '长简历应提示多页/溢出');
  assert.equal(shortRes.overflow, false, '短简历不应误报溢出');
  assert.ok(longRes.compactPlan && typeof longRes.compactPlan === 'object');
  const suggestions = mod.suggestCompression({ content: longDoc.profile, layout: longDoc.profile.layout, pagination: longRes });
  assert.ok(suggestions && typeof suggestions === 'object');
  // 压缩建议不得删除链接或锁定内容（只允许版式/紧凑/精简建议）
  const text = JSON.stringify(suggestions);
  assert.ok(!/remove_link|delete_link/i.test(text));
  assert.equal(longDoc.profile.links.length, 5);
});

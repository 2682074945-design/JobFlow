// W6 作品链接：校验、规范化、分组、紧凑安全渲染与持久化辅助（纯脱敏夹具）
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as nodeLinks from '../../packages/resume/links.mjs'
import * as webLinks from '../../web/lib/resume-links.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')

function visibleText(html) {
  return String(html).replace(/<[^>]*>/g, '')
}

function baseContent() {
  return {
    items: [
      { id: 'p1', type: 'project', title: '小满模拟面试助手', org: '个人项目', role: '项目负责人', bullets: ['设计 6 类面试题型。'] },
      { id: 'p2', type: 'project', title: '校园活动数据看板', org: '课程实践项目', role: '数据分析', bullets: ['整理 3 个学院数据。'] },
      { id: 'p3', type: 'project', title: '个人作品集网站', org: '', role: '独立开发', bullets: ['实现响应式作品集。'] },
      { id: 'p4', type: 'project', title: '示例项目 A', org: '', role: '', bullets: ['示例 A。'] },
      { id: 'p5', type: 'project', title: '示例项目 B', org: '', role: '', bullets: ['示例 B。'] },
    ],
    customSections: [
      { id: 'sec_1', title: '课程项目', kind: 'entries', lines: [], items: [{ id: 'c1', title: '自定义课程项目', org: '', role: '', start: '', end: '', bullets: ['课程项目要点。'], tags: [] }] },
    ],
    links: [],
  }
}

test('W6 链接模块：Node 与浏览器镜像同 API，四类类型固定', () => {
  const nodeKeys = Object.keys(nodeLinks).filter((k) => k !== 'default').sort()
  const webKeys = Object.keys(webLinks).filter((k) => k !== 'default').sort()
  assert.deepEqual(nodeKeys, webKeys)
  for (const name of ['LINK_TYPES', 'normalizeLinks', 'validateLink', 'inferLinkType', 'groupLinksByProject', 'renderLinksHtml', 'compactLinkPlan']) {
    assert.ok(name in nodeLinks, `缺少必需导出 ${name}`)
    assert.ok(name in webLinks, `浏览器镜像缺少必需导出 ${name}`)
  }
  assert.deepEqual([...nodeLinks.LINK_TYPES], ['github', 'demo', 'portfolio', 'custom'])
  assert.equal(nodeLinks.LINK_TYPE_OPTIONS.length, 4)
  assert.deepEqual(nodeLinks.LINK_TYPE_OPTIONS.map((o) => o.value), ['github', 'demo', 'portfolio', 'custom'])
  const sample = { id: 'lnk_fixed', type: 'github', url: 'https://github.com/example/demo' }
  assert.deepEqual(nodeLinks.validateLink(sample), webLinks.validateLink(sample))
})

test('validateLink：四类合法链接默认标签、非法协议/超长/自定义缺标签/重复拦截', () => {
  const { validateLink, LINK_ERROR_CODES } = nodeLinks
  const github = validateLink({ type: 'github', url: '  https://github.com/example/demo-project  ', projectTitle: ' 示例项目 ', itemId: ' p1 ' })
  assert.equal(github.ok, true)
  assert.equal(github.link.label, 'GitHub')
  assert.equal(github.link.url, 'https://github.com/example/demo-project')
  assert.equal(github.link.projectTitle, '示例项目')
  assert.equal(github.link.itemId, 'p1')
  assert.ok(github.link.id.startsWith('lnk_'))

  const demo = validateLink({ type: 'demo', url: 'https://demo.example.com/demo?from=resume&scene=preview' })
  assert.equal(demo.link.label, '在线演示')
  const portfolio = validateLink({ type: 'portfolio', url: 'https://portfolio.example.com/example-user' })
  assert.equal(portfolio.link.label, '作品集')
  const custom = validateLink({ type: 'custom', label: '案例复盘', url: 'https://docs.example.com/case' })
  assert.equal(custom.ok, true)
  assert.equal(custom.link.label, '案例复盘')

  for (const bad of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'ftp://example.com/resume.pdf', '/relative/path', '请访问我的主页', '   ', 'https://example.com/a b']) {
    const res = validateLink({ type: 'github', url: bad })
    assert.equal(res.ok, false, `应拒绝 ${bad}`)
    assert.equal(res.code, LINK_ERROR_CODES.INVALID_URL, `错误码应为 INVALID_URL：${bad}`)
    assert.ok(res.errors.length > 0 && res.errors[0].length > 0, '应有中文提示')
    if (bad.trim()) assert.ok(res.errors[0].includes('http'), '非空非法地址提示应说明仅支持 http/https')
    assert.equal(res.link, null)
  }
  const tooLong = validateLink({ type: 'github', url: `https://example.com/${'a'.repeat(2048)}` })
  assert.equal(tooLong.ok, false)
  assert.equal(tooLong.code, LINK_ERROR_CODES.URL_TOO_LONG)

  const noLabel = validateLink({ type: 'custom', label: '  ', url: 'https://example.com/case' })
  assert.equal(noLabel.ok, false)
  assert.equal(noLabel.code, LINK_ERROR_CODES.LABEL_REQUIRED)

  const invalidType = validateLink({ type: 'weird', label: 'x', url: 'https://example.com' })
  assert.equal(invalidType.ok, false)
  assert.equal(invalidType.code, LINK_ERROR_CODES.INVALID_TYPE)

  const longLabel = validateLink({ type: 'github', label: '标'.repeat(90), url: 'https://github.com/example/demo' })
  assert.equal(longLabel.ok, true)
  assert.equal(longLabel.link.label.length, 60)

  const existing = [github.link]
  const dup = validateLink({ type: 'demo', label: '演示', url: github.link.url, itemId: 'p1' }, { existing })
  assert.equal(dup.ok, false)
  assert.equal(dup.code, LINK_ERROR_CODES.DUPLICATE_LINK)
  const otherProject = validateLink({ type: 'demo', label: '演示', url: github.link.url, itemId: 'p2' }, { existing })
  assert.equal(otherProject.ok, true, '同一 URL 关联不同项目允许保留')
  const editedSelf = validateLink({ ...github.link, label: 'GitHub 源码' }, { existing, index: 0, ignoreId: github.link.id })
  assert.equal(editedSelf.ok, true, '编辑自身不应误报重复')
})

test('inferLinkType：按域名/标签确定性推断四类', () => {
  const { inferLinkType } = nodeLinks
  assert.equal(inferLinkType('https://github.com/example/demo'), 'github')
  assert.equal(inferLinkType('https://example.github.io/demo'), 'github')
  assert.equal(inferLinkType('https://demo.example.com/preview'), 'demo')
  assert.equal(inferLinkType('https://example.com/x', '在线演示'), 'demo')
  assert.equal(inferLinkType('https://portfolio.example.com/me'), 'portfolio')
  assert.equal(inferLinkType('https://example.com/x', '作品集'), 'portfolio')
  assert.equal(inferLinkType('https://docs.example.com/case', '案例复盘'), 'custom')
  assert.equal(inferLinkType('javascript:alert(1)'), 'custom')
})

test('normalizeLinks / normalizeLinksReport：去空去重裁剪，非法丢弃并报告', () => {
  const { normalizeLinks, normalizeLinksReport, validateLinks } = nodeLinks
  const raw = [
    { id: 'lnk_a', type: 'github', url: 'https://github.com/example/demo', itemId: 'p1' },
    { id: 'lnk_b', type: 'demo', url: 'https://github.com/example/demo', itemId: 'p1' },
    { id: 'lnk_c', type: 'demo', url: 'https://github.com/example/demo', itemId: 'p2' },
    { id: 'lnk_bad1', type: 'custom', label: '脚本', url: 'javascript:alert(1)' },
    { id: 'lnk_bad2', type: 'custom', label: '', url: 'https://example.com/no-label' },
    null,
    { id: 'lnk_d', type: 'portfolio', url: '  https://portfolio.example.com/me  ', projectTitle: ' 示例项目 ' },
  ]
  const report = []
  const links = normalizeLinks(raw, { report })
  assert.equal(links.length, 3)
  assert.deepEqual(links.map((l) => l.id), ['lnk_a', 'lnk_c', 'lnk_d'])
  assert.equal(links[2].url, 'https://portfolio.example.com/me')
  assert.equal(links[2].projectTitle, '示例项目')
  assert.ok(report.some((r) => r.code === 'DUPLICATE_LINK'))
  assert.ok(report.some((r) => r.code === 'INVALID_URL'))
  assert.ok(report.some((r) => r.code === 'LABEL_REQUIRED'))

  const withReport = normalizeLinksReport(raw)
  assert.equal(withReport.links.length, 3)
  assert.equal(withReport.dropped.length, report.length)
  assert.equal(withReport.warnings.length, withReport.dropped.length)
  assert.ok(withReport.warnings.every((w) => typeof w.message === 'string' && w.message.length > 0))

  assert.deepEqual(normalizeLinks(undefined), [])
  assert.deepEqual(normalizeLinks('not-array'), [])

  const strictOk = validateLinks(links)
  assert.equal(strictOk.ok, true)
  assert.equal(strictOk.links.length, 3)
  const strictBad = validateLinks([...links, { type: 'custom', label: '坏', url: 'data:text/html,x' }, { ...links[0] }])
  assert.equal(strictBad.ok, false)
  assert.equal(strictBad.errors.length, 2)
  assert.ok(strictBad.errors.some((e) => e.code === 'INVALID_URL'))
  assert.ok(strictBad.errors.some((e) => e.code === 'DUPLICATE_LINK'))
})

test('增改删与持久化辅助：四类链接可编辑、不可变更新、PUT 缺省保留', () => {
  const { createLink, updateLink, removeLink, resolveLinksForUpdate, validateLinks } = nodeLinks
  let links = []
  const inputs = [
    { type: 'github', url: 'https://github.com/example/interview-assistant-demo' },
    { type: 'demo', label: '在线演示', url: 'https://demo.example.com/interview-assistant' },
    { type: 'portfolio', label: '作品集', url: 'https://portfolio.example.com/u/interview-assistant' },
    { type: 'custom', label: '案例复盘', url: 'https://docs.example.com/interview-assistant-case' },
  ]
  for (const input of inputs) {
    const created = createLink(input, links)
    assert.equal(created.ok, true)
    assert.equal(created.link.itemId, '')
    links = [...links, created.link]
  }
  assert.equal(links.length, 4)
  assert.deepEqual(links.map((l) => l.type), ['github', 'demo', 'portfolio', 'custom'])
  const snapshot = JSON.stringify(links)

  const edited = updateLink(links, links[0].id, { label: 'GitHub 源码', itemId: 'p1' })
  assert.equal(edited.ok, true)
  assert.equal(edited.link.label, 'GitHub 源码')
  assert.equal(edited.link.itemId, 'p1')
  assert.equal(JSON.stringify(links), snapshot, 'updateLink 不修改入参')
  links = edited.links

  const invalidEdit = updateLink(links, links[1].id, { url: 'javascript:alert(1)' })
  assert.equal(invalidEdit.ok, false)
  assert.equal(invalidEdit.code, 'INVALID_URL')
  assert.equal(invalidEdit.links, links, '非法编辑不改变链接列表')

  const dupEdit = updateLink(links, links[1].id, { url: links[0].url, itemId: 'p1' })
  assert.equal(dupEdit.ok, false)
  assert.equal(dupEdit.code, 'DUPLICATE_LINK')

  const removed = removeLink(links, links[3].id)
  assert.equal(removed.ok, true)
  assert.equal(removed.removed.type, 'custom')
  assert.equal(removed.links.length, 3)
  assert.equal(links.length, 4, 'removeLink 不修改入参')
  assert.equal(links.some((l) => l.id === removed.removed.id), true)
  const missing = removeLink(links, 'lnk_missing')
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'LINK_NOT_FOUND')

  assert.deepEqual(resolveLinksForUpdate(links, undefined), nodeLinks.normalizeLinks(links))
  assert.deepEqual(resolveLinksForUpdate(links, []), [])
  const incoming = resolveLinksForUpdate(links, [{ type: 'demo', url: 'https://demo.example.com/new' }])
  assert.equal(incoming.length, 1)
  assert.equal(validateLinks(incoming).ok, true)
})

test('groupLinksByProject：itemId 优先、标题精确/包含匹配、自定义 entries、无匹配归入作品链接且不重复', () => {
  const content = baseContent()
  const raw = [
    { id: 'l1', type: 'github', url: 'https://github.com/example/interview-assistant-demo', itemId: 'p1' },
    { id: 'l2', type: 'demo', url: 'https://demo.example.com/interview-assistant', projectTitle: '校园活动数据看板' },
    { id: 'l3', type: 'custom', label: '课程报告', url: 'https://docs.example.com/course', projectTitle: '课程项目' },
    { id: 'l4', type: 'custom', label: '看板演示', url: 'https://demo.example.com/campus', projectTitle: '数据看板' },
    { id: 'l5', type: 'portfolio', label: '作品集', url: 'https://portfolio.example.com/u', projectTitle: '个人作品集' },
    { id: 'l6', type: 'github', url: 'https://github.com/example/portfolio', itemId: 'missing', projectTitle: '个人作品集' },
    { id: 'l7', type: 'demo', label: '示例演示', url: 'https://demo.example.com/amb', projectTitle: '示例' },
    { id: 'l8', type: 'custom', label: '无匹配', url: 'https://example.com/unmatched', projectTitle: '不存在的项目' },
    { id: 'l9', type: 'github', label: '无效', url: 'javascript:alert(1)' },
  ]
  const grouping = nodeLinks.groupLinksByProject(raw, content)
  assert.equal(grouping.linkCount, 8)
  assert.equal(grouping.matchedCount, 7)
  assert.equal(grouping.unmatchedCount, 1)
  assert.deepEqual(grouping.groups.map((g) => g.itemId), ['p1', 'p2', 'p3', 'p4', 'c1'])
  const byKey = Object.fromEntries(grouping.groups.map((g) => [g.itemId, g]))
  assert.deepEqual(byKey.p1.links.map((l) => l.id), ['l1'])
  assert.deepEqual(byKey.p2.links.map((l) => l.id), ['l2', 'l4'])
  assert.equal(byKey.p2.matchedBy, 'title')
  assert.equal(byKey.p3.links[0].id, 'l5')
  assert.equal(byKey.p3.matchedBy, 'contains')
  assert.equal(byKey.p4.links[0].id, 'l7', '包含匹配多个时挂到第一个')
  assert.equal(byKey.c1.links[0].id, 'l3')
  assert.equal(byKey.c1.customSectionId, 'sec_1')
  assert.deepEqual(grouping.unmatched.map((l) => l.id), ['l8'])
  assert.equal(grouping.unmatchedGroup.title, '作品链接')
  assert.equal(byKey.p2.compactText, '在线演示 · 看板演示')
  assert.ok(grouping.warnings.some((w) => w.code === 'LINK_PROJECT_AMBIGUOUS'))
  assert.ok(grouping.warnings.some((w) => w.code === 'LINK_PROJECT_UNMATCHED'))
  assert.ok(grouping.warnings.some((w) => w.code === 'INVALID_URL'))

  const allIds = [...grouping.groups.flatMap((g) => g.links.map((l) => l.id)), ...grouping.unmatched.map((l) => l.id)]
  assert.equal(allIds.length, 8)
  assert.equal(new Set(allIds).size, 8, '每条合法链接只能出现在一个组里，不得重复渲染')
  assert.deepEqual(grouping.byItemId.p2.map((l) => l.id), ['l2', 'l4'])
  assert.deepEqual(grouping.byProjectTitle['校园活动数据看板'].map((l) => l.id), ['l2', 'l4'])
})

test('renderLinksHtml：真实安全 <a href>、仅 http/https、转义、紧凑模式不展开 URL', () => {
  const content = baseContent()
  content.links = [
    { id: 'l1', type: 'github', label: 'GitHub', url: 'https://github.com/example/interview-assistant-demo', itemId: 'p1' },
    { id: 'l2', type: 'demo', label: '在线演示', url: 'https://demo.example.com/interview-assistant?from=resume&scene=preview', itemId: 'p1' },
    { id: 'l3', type: 'portfolio', label: '作品集', url: 'https://portfolio.example.com/u/interview-assistant', itemId: 'p1' },
    { id: 'l4', type: 'custom', label: '案例复盘', url: 'https://docs.example.com/interview-assistant-case', itemId: 'p1' },
    { id: 'l5', type: 'github', label: 'GitHub', url: 'https://github.com/example/other', itemId: 'p2' },
    { id: 'l6', type: 'custom', label: '无匹配', url: 'https://example.com/unmatched', projectTitle: '不存在' },
  ]
  const html = nodeLinks.renderLinksHtml(content, { content })
  assert.ok(html.includes('class="resume-links resume-links-compact"'))
  assert.ok(html.includes('<a class="resume-link" href="https://github.com/example/interview-assistant-demo" target="_blank" rel="noopener noreferrer"'))
  assert.ok(html.includes('href="https://demo.example.com/interview-assistant?from=resume&amp;scene=preview"'), 'href 属性应正确转义 &')
  assert.equal((html.match(/rel="noopener noreferrer"/g) || []).length, 6)
  assert.equal((html.match(/target="_blank"/g) || []).length, 6)
  assert.ok(html.includes('data-link-type="github"'))
  assert.ok(html.includes('GitHub'))
  assert.ok(html.includes(' · '))
  assert.ok(html.includes('作品链接'))
  assert.equal((html.match(/小满模拟面试助手/g) || []).length, 1, '项目标题只输出一次')
  const visible = visibleText(html)
  for (const url of ['https://github.com/example/interview-assistant-demo', 'https://demo.example.com/interview-assistant?from=resume&scene=preview', 'https://docs.example.com/interview-assistant-case']) {
    assert.equal(visible.includes(url), false, `compact 模式可见文本不应展开 URL：${url}`)
  }
  assert.ok(visible.includes('GitHub · 在线演示 · 作品集 · 案例复盘'), '同一项目四类链接应合并为紧凑标签行')

  const fullHtml = nodeLinks.renderLinksHtml(content, { content, mode: 'full' })
  assert.ok(fullHtml.includes('resume-links-full'))
  assert.ok(fullHtml.includes('resume-link-url'))
  const fullVisible = visibleText(fullHtml)
  assert.equal(fullVisible.includes('https://demo.example.com/interview-assistant?from=resume&scene=preview'), false, 'full 模式也只展示截断短地址')
  assert.ok(fullVisible.includes('demo.example.com/interview-assistant'))

  const labelsHtml = nodeLinks.renderLinksHtml(content, { content, mode: 'labels-only' })
  assert.ok(labelsHtml.includes('resume-links-labels-only'))
  assert.equal(labelsHtml.includes('resume-link-url'), false)

  const p1Html = nodeLinks.renderProjectLinksHtml(content, 'p1', { mode: 'compact' })
  assert.ok(p1Html.includes('data-project-item-id="p1"'))
  assert.ok(p1Html.includes('https://github.com/example/interview-assistant-demo'))
  assert.equal(p1Html.includes('https://github.com/example/other'), false)
  assert.equal(visibleText(p1Html).includes('小满模拟面试助手'), false, '嵌入项目条目时不重复项目标题')

  const unmatchedHtml = nodeLinks.renderUnmatchedLinksHtml(content)
  assert.ok(unmatchedHtml.includes('作品链接'))
  assert.ok(unmatchedHtml.includes('https://example.com/unmatched'))
  assert.equal(unmatchedHtml.includes('https://github.com/example/interview-assistant-demo'), false)

  const xss = nodeLinks.renderLinksHtml([
    { id: 'x1', type: 'custom', label: '<img src=x onerror=alert(1)>', url: 'https://example.com/a?x="><script>alert(1)</script>', projectTitle: '<script>alert(2)</script>' },
    { id: 'x2', type: 'custom', label: '脚本', url: 'javascript:alert(1)' },
    { id: 'x3', type: 'custom', label: '数据', url: 'data:text/html,<script>alert(1)</script>' },
    { id: 'x4', type: 'custom', label: '文件', url: 'file:///etc/passwd' },
  ], { content: { items: [{ id: 'p', type: 'project', title: '<script>alert(2)</script>' }] } })
  assert.equal(xss.includes('<script>'), false, '脚本标签不得原样进入 HTML')
  assert.equal(xss.includes('<img'), false, '标签文本必须转义')
  assert.equal(xss.includes('javascript:'), false, '不安全协议不得渲染')
  assert.equal(xss.includes('data:text/html'), false)
  assert.equal(xss.includes('file:///'), false)
  assert.ok(xss.includes('&lt;img src=x onerror=alert(1)&gt;'))
  assert.ok(xss.includes('rel="noopener noreferrer"'))
})

test('compactLinkPlan：full/compact/labels-only 三档与分组行数估算', () => {
  const content = baseContent()
  content.links = [
    { id: 'l1', type: 'github', label: 'GitHub', url: 'https://github.com/example/demo', itemId: 'p1' },
    { id: 'l2', type: 'demo', label: '在线演示', url: 'https://demo.example.com/demo', itemId: 'p1' },
    { id: 'l3', type: 'custom', label: '无匹配', url: 'https://example.com/unmatched', projectTitle: '不存在' },
  ]
  const compact = nodeLinks.compactLinkPlan(content, { content, mode: 'compact' })
  assert.equal(compact.mode, 'compact')
  assert.equal(compact.linkCount, 3)
  assert.equal(compact.visibleUrlCount, 0)
  assert.equal(compact.groups.length, 1)
  assert.deepEqual(compact.groups[0].labels, ['GitHub', '在线演示'])
  assert.equal(compact.unmatched.length, 1)
  assert.equal(compact.allGroups.length, 2)
  assert.ok(compact.estimatedLines >= 2)
  assert.ok(compact.html.includes('GitHub'))
  assert.equal(compact.groups[0].html, undefined)

  const full = nodeLinks.compactLinkPlan(content, { content, mode: 'full' })
  assert.equal(full.visibleUrlCount, 3)
  assert.ok(full.estimatedLines >= 3)
  const labels = nodeLinks.compactLinkPlan(content, { content, mode: 'labels-only' })
  assert.equal(labels.visibleUrlCount, 0)
  assert.ok(labels.estimatedLines >= 1)
  assert.ok(labels.estimatedLines <= compact.estimatedLines)

  const fromLinks = nodeLinks.compactLinkPlan(content.links, { content, mode: 'compact' })
  assert.equal(fromLinks.linkCount, 3)
})

test('resume-print.css：包含紧凑链接、窄屏与打印保留 <a href> 的规则', () => {
  const css = fs.readFileSync(path.join(ROOT, 'web/lib/resume-print.css'), 'utf8')
  for (const token of ['.resume-links', '.resume-link-group', '.resume-link', '.resume-links-labels-only', '@media screen and (max-width: 640px)', '@media print', '#print-root .resume-link', 'display: inline !important']) {
    assert.ok(css.includes(token), `打印 CSS 应包含 ${token}`)
  }
  assert.equal(/\.resume-link\s*\{[^}]*display:\s*none/.test(css), false, '打印/屏幕不得隐藏链接本身')
  assert.ok(css.includes('overflow-wrap: anywhere'), '窄屏/长文本应允许换行')
})

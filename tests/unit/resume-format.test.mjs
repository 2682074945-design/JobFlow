import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseFormatting,
  plainFromFormatting,
  serializeFormatting,
  formatFlagsForRange,
  toggleFormatRange,
  toggleRoleFormat,
  clearFormatRange,
  splitFormattedLine,
  buildPreviewDisplay,
  buildEditorDisplay,
  buildInlineDisplay,
  formatRuns,
  previewDisplayRangeToRaw,
  rawRangeToPreviewDisplay,
} from '../../web/lib/resume-format.js';
import { normalizeResumeSpacing, normalizeRadicalText } from '../../web/lib/resume-layout.js';

test('行内格式：旧 [[重点]] 兼容且按加粗+下划线解析，不泄露标记字符', () => {
  const raw = '推动[[使用率提升 42%]]并上线';
  assert.equal(plainFromFormatting(raw), '推动使用率提升 42%并上线');
  const cells = parseFormatting(raw);
  const flagged = cells.filter((c) => c.bold && c.underline);
  assert.equal(flagged.length, 9);
  assert.ok(flagged.every((c) => c.legacy === true));
  assert.equal(serializeFormatting(cells), raw);
});

test('行内格式：独立加粗/下划线、组合、取消与同一条多处', () => {
  const raw = '根据运营反馈，梳理业务指标与分析场景；参与需求筛选';
  const s1 = raw.indexOf('梳理业务指标与分析场景');
  const e1 = s1 + '梳理业务指标与分析场景'.length;
  const bold = toggleFormatRange(raw, s1, e1, 'bold');
  assert.equal(bold.active, true);
  assert.ok(bold.raw.includes('[[b:梳理业务指标与分析场景]]'));
  assert.equal(plainFromFormatting(bold.raw), raw);
  assert.equal(formatFlagsForRange(bold.raw, s1, e1).bold, true);
  assert.equal(formatFlagsForRange(bold.raw, s1, e1).underline, false);

  const underline = toggleFormatRange(bold.raw, s1, e1, 'underline');
  assert.ok(underline.raw.includes('[[bu:梳理业务指标与分析场景]]'));
  assert.equal(formatFlagsForRange(underline.raw, s1, e1).bold, true);
  assert.equal(formatFlagsForRange(underline.raw, s1, e1).underline, true);

  const secondStart = plainFromFormatting(underline.raw).indexOf('需求筛选');
  const secondEnd = secondStart + '需求筛选'.length;
  const multi = toggleFormatRange(underline.raw, secondStart, secondEnd, 'underline');
  const markers = [...multi.raw.matchAll(/\[\[([^\]\n]+)\]\]/g)].map((m) => m[1]);
  assert.deepEqual(markers, ['bu:梳理业务指标与分析场景', 'u:需求筛选']);
  assert.equal(plainFromFormatting(multi.raw), raw);

  const boldOff = toggleFormatRange(multi.raw, s1, e1, 'bold');
  assert.ok(boldOff.raw.includes('[[u:梳理业务指标与分析场景]]'));
  assert.equal(formatFlagsForRange(boldOff.raw, s1, e1).bold, false);
  assert.equal(formatFlagsForRange(boldOff.raw, s1, e1).underline, true);

  const cleared = clearFormatRange(boldOff.raw, s1, secondEnd);
  assert.equal(cleared.raw, raw);
  assert.equal(cleared.changed, true);
  assert.equal(formatFlagsForRange(cleared.raw, s1, secondEnd).bold, false);
});

test('行内格式：旧重点标记未被编辑时保持原样，可局部取消并保护其余原文', () => {
  const raw = '第一段[[核心成果]]，第二段[[使用率提升]]';
  const plain = plainFromFormatting(raw);
  const target = plain.indexOf('使用率提升');
  const off = toggleFormatRange(raw, target, target + '使用率提升'.length, 'bold');
  assert.ok(off.raw.startsWith('第一段[[核心成果]]，第二段'));
  assert.ok(off.raw.includes('[[u:使用率提升]]'));
  assert.equal(plainFromFormatting(off.raw), plain);
  const flags = formatFlagsForRange(off.raw, target, target + 5);
  assert.equal(flags.bold, false);
  assert.equal(flags.underline, true);
});

test('行内格式：空格规范化与标签规则展示映射，不改变存储原文', () => {
  const raw = 'AI产品需求与方案：根据运营反馈，使用率提升 42%。';
  const model = buildPreviewDisplay(raw);
  assert.equal(model.hasLabel, true);
  assert.equal(model.labelText, 'AI产品需求与方案');
  assert.equal(model.displayText.includes('：'), false);
  assert.equal(model.displayText.includes('提升 42'), false);
  assert.equal(model.raw, raw);
  const phrase = '根据运营反馈';
  const displayStart = model.displayText.indexOf(phrase);
  const mapped = previewDisplayRangeToRaw(raw, displayStart, displayStart + phrase.length);
  assert.equal(raw.slice(mapped.start, mapped.end), phrase);
  assert.deepEqual(rawRangeToPreviewDisplay(raw, mapped.start, mapped.end), { start: displayStart, end: displayStart + phrase.length });
  const editor = buildEditorDisplay(raw);
  assert.equal(editor.displayText, 'AI产品需求与方案：根据运营反馈，使用率提升 42%。');
  assert.equal(plainFromFormatting(raw), editor.plain);
});

test('行内格式：编辑区展示保留原文与冒号，格式分段，回车拆分保留两侧格式', () => {
  const raw = '标签：[[bu:加粗下划线]][[b:只加粗]]普通[[u:只下划线]][[旧重点]]';
  const editor = buildEditorDisplay(raw);
  assert.equal(editor.displayText, '标签：加粗下划线只加粗普通只下划线旧重点');
  const runs = formatRuns(editor.cells);
  assert.ok(runs.some((r) => r.bold && r.underline && !r.legacy));
  assert.ok(runs.some((r) => r.bold && !r.underline));
  assert.ok(runs.some((r) => !r.bold && r.underline));
  assert.ok(runs.some((r) => r.bold && r.underline && r.legacy));
  const splitOffset = editor.displayText.indexOf('只加粗');
  const [left, right] = splitFormattedLine(raw, splitOffset);
  assert.equal(plainFromFormatting(left), '标签：加粗下划线');
  assert.equal(plainFromFormatting(right), '只加粗普通只下划线旧重点');
  assert.ok(left.includes('[[bu:加粗下划线]]'));
  assert.ok(right.includes('[[b:只加粗]]'));
});

test('行内格式：页头自定义信息使用独立行内解析，不套用标签规则', () => {
  const raw = '中共党员：[[b:优秀学生干部]]';
  const model = buildInlineDisplay(raw);
  assert.equal(model.displayText, '中共党员：优秀学生干部');
  const runs = formatRuns(model.cells);
  assert.ok(runs.some((r) => r.role === 'body' && r.bold));
  assert.equal(runs.some((r) => r.role === 'label'), false);
});


test('行内格式：中英数字空格清理、保留英文词组、小标题识别与部首归一', () => {
  const raw = '[[b:AI 产品设计与评测]] 参与壹心理AI 咨询，负责B 端与C 端，覆盖10 个目标岗位、8 轮模拟面试、PDF 导出、App 首页、CTR 由、Prompt 优化与3 万人次；输出 Bad Case 分析与 Client Portal、AI Assistant 体验，提升30 %。⻰腾出行首⻚视⻆成⻓';
  const model = buildPreviewDisplay(raw);
  const text = model.displayText;
  for (const bad of ['AI 产品', 'AI 咨询', 'B 端', 'C 端', '10 个', '8 轮', 'PDF 导出', 'App 首页', 'CTR 由', 'Prompt 优化', '3 万', 'Bad Case 分析', '30 %']) {
    assert.equal(text.includes(bad), false, `展示文本不应残留多余空格：${bad}`);
  }
  for (const keep of ['Bad Case分析', 'Client Portal', 'AI Assistant', '龙腾出行首页视角成长']) {
    assert.ok(text.includes(keep), `展示文本应保留：${keep}，实际：${text}`);
  }
  assert.equal(text.startsWith('AI产品设计与评测参与'), true, '小标题与正文间不依赖字面空格');
  assert.ok(!/[\u2E80-\u2EFF]/.test(text), '展示文本不应含 CJK 部首变体');
  const runs = formatRuns(model.cells);
  assert.equal(runs[0].role, 'subtitle');
  assert.equal(runs[0].text, 'AI产品设计与评测');
  assert.equal(runs[0].bold, true);
  assert.equal(runs[0].underline, false);
  const metric = buildPreviewDisplay('[[b:核心指标]] 提升[[bu:用户留存率 30%]]');
  const metricRuns = formatRuns(metric.cells);
  assert.equal(metricRuns[0].role, 'subtitle');
  assert.ok(metricRuns.some((r) => r.role === 'body' && r.bold && r.underline));
});

test('排版空格工具：中英数字不粘多余空格，英文词组内部保留空格，部首归一', () => {
  assert.equal(normalizeResumeSpacing('AI 咨询与B 端/C 端，10 个目标，3 万人次，PDF 导出，App 首页，Prompt 优化'), 'AI咨询与B端/C端，10个目标，3万人次，PDF导出，App首页，Prompt优化');
  assert.equal(normalizeResumeSpacing('Bad Case 分析、Client Portal 与 AI Assistant'), 'Bad Case分析、Client Portal与AI Assistant');
  assert.equal(normalizeRadicalText('⻰腾出行首⻚视⻆成⻓'), '龙腾出行首页视角成长');
});


test('行内格式：显式小标题 [[h:]] 与重点角色切换、清除、兼容旧标记', () => {
  const raw = 'AI产品设计与评测参与示例项目，推动效率提升30%。';
  const leadEnd = 'AI产品设计与评测'.length;
  const lead = toggleRoleFormat(raw, 0, leadEnd, 'lead');
  assert.ok(lead.raw.startsWith('[[h:AI产品设计与评测]]'));
  assert.equal(lead.active, true);
  const leadCells = parseFormatting(lead.raw);
  assert.ok(leadCells.slice(0, leadEnd).every((c) => c.lead && c.bold && !c.underline));
  const leadFlags = formatFlagsForRange(lead.raw, 0, leadEnd);
  assert.equal(leadFlags.lead, true);
  assert.equal(leadFlags.focus, false);
  const preview = buildPreviewDisplay(lead.raw);
  assert.equal(formatRuns(preview.cells)[0].role, 'subtitle');
  assert.equal(formatRuns(preview.cells)[0].lead, true);
  const editor = buildEditorDisplay(lead.raw);
  const editorRun = formatRuns(editor.cells)[0];
  assert.equal(editorRun.role, 'subtitle');
  assert.equal(editorRun.lead, true);
  // 再次点击同一角色取消为普通文字
  const leadOff = toggleRoleFormat(lead.raw, 0, leadEnd, 'lead');
  assert.equal(leadOff.active, false);
  assert.ok(leadOff.raw.startsWith('AI产品设计与评测'));
  // 设为重点（深色加粗+下划线），并兼容旧 [[重点]]
  const bodyStart = raw.indexOf('参与示例项目');
  const bodyEnd = bodyStart + '参与示例项目'.length;
  const focus = toggleRoleFormat(raw, bodyStart, bodyEnd, 'focus');
  assert.ok(focus.raw.includes('[[bu:参与示例项目]]'));
  const focusFlags = formatFlagsForRange(focus.raw, bodyStart, bodyEnd);
  assert.equal(focusFlags.focus, true);
  assert.equal(focusFlags.lead, false);
  const focusPreview = buildPreviewDisplay(focus.raw);
  const focusRun = formatRuns(focusPreview.cells).find((r) => r.role === 'body' && r.text.includes('参与示例项目'));
  assert.ok(focusRun && focusRun.bold && focusRun.underline && !focusRun.lead);
  // 清除格式同时清除角色
  const cleared = clearFormatRange(lead.raw, 0, leadEnd);
  assert.equal(cleared.raw, raw);
  // 行中显式 h 保持小标题角色；旧 [[b:]] 行首自动解析小标题保持兼容
  const midLead = buildPreviewDisplay('前文[[h:显式小标题]]后文');
  assert.ok(formatRuns(midLead.cells).some((r) => r.role === 'subtitle' && r.text === '显式小标题' && r.lead));
  const legacyLead = buildPreviewDisplay('[[b:兼容旧小标题]]正文');
  assert.equal(formatRuns(legacyLead.cells)[0].role, 'subtitle');
  const legacyEditor = buildEditorDisplay('[[b:兼容旧小标题]]正文');
  const legacyEditorRun = formatRuns(legacyEditor.cells)[0];
  assert.equal(legacyEditorRun.role, 'subtitle');
  assert.equal(legacyEditorRun.lead, false);
});

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  evaluationStatusOf,
  aggregateQuestionsP0,
  normalizeStoredReport,
  buildEvidenceLookup,
  reportConsistentWithQuestions,
} from '../../packages/interview/p0-report.mjs';
import {
  renderCompletionHtml,
  renderPerformanceHtml,
  renderCoverageHtml,
  renderPerQuestionHtml,
  renderLegacyNoticeHtml,
  renderReportBlocks,
  renderReportBodyHtml,
} from '../../web/lib/interview-report-view.js';

const OLD_INTERVIEW = {
  id: 'itv_old_1',
  jobId: 'job_old_1',
  title: '模拟面试 · 旧版会话',
  style: 'standard',
  round: '一面',
  durationMin: 15,
  status: 'completed',
  questions: [
    {
      id: 'oq1',
      index: 0,
      text: '请做自我介绍',
      kind: 'opening',
      answer: '我是测试候选人，有三年前端开发经验。',
      answeredAt: '2026-12-20T01:00:00.000Z',
      evaluation: {
        score: 66,
        dimensions: { content: 68, structure: 64, evidence: 62, depth: 65, clarity: 72 },
        feedback: '回答较简短，缺少量化结果。',
        strengths: ['能够正面回应问题'],
        improvements: ['补充量化结果'],
        improvedAnswer: '按 STAR 结构展开。',
        quotedPhrase: '我是测试候选人',
      },
      isFollowUp: false,
      rootId: 'oq1',
    },
    {
      id: 'oq2',
      index: 1,
      text: '请讲讲性能优化项目',
      kind: 'technical',
      answer: '我主导了首屏优化，耗时降低 40%。',
      answeredAt: '2026-12-20T01:02:00.000Z',
      evaluation: {
        score: 80,
        dimensions: { content: 80, structure: 78, evidence: 78, depth: 78, clarity: 84 },
        feedback: '能结合数据说明优化效果。',
        strengths: ['数据支撑充分'],
        improvements: ['补充个人贡献'],
        improvedAnswer: '继续保持。',
        quotedPhrase: '我主导了首屏优化',
      },
      isFollowUp: false,
      rootId: 'oq2',
    },
  ],
  report: {
    overallScore: 73,
    dimensions: { content: 74, structure: 71, evidence: 70, depth: 72, clarity: 78 },
    summary: '旧版总结：共作答 2 题，综合得分 73 分。',
    strengths: ['表达清晰'],
    weaknesses: ['缺少量化'],
    suggestions: ['用 STAR 结构'],
    nextPractice: ['请做自我介绍'],
  },
};

test('旧格式会话读取：无 status/mode/新报告字段时不报错、不重算、不改写原对象', () => {
  const snapshot = JSON.stringify(OLD_INTERVIEW);
  // 旧 evaluation 无 status → 按有限 score 视为 scored（旧版评分）
  assert.equal(evaluationStatusOf(OLD_INTERVIEW.questions[0].evaluation), 'scored');
  const agg = aggregateQuestionsP0(OLD_INTERVIEW.questions);
  assert.equal(agg.completion.answered, 2);
  assert.equal(agg.completion.scored, 2);
  assert.equal(agg.performance.overallScore, 73);
  assert.equal(agg.performance.dimensions.evidence, 70);

  // 旧报告视图：标 legacy，不补 completion，不重算
  const view = normalizeStoredReport(OLD_INTERVIEW.report);
  assert.equal(view.legacy, true);
  assert.equal(view.version, 'legacy');
  assert.equal(view.completion, null);
  assert.equal(view.performance.overallScore, 73);
  assert.equal(view.performance.basis, 'legacy');
  assert.equal(view.overallScore, 73);
  assert.equal(reportConsistentWithQuestions(view, OLD_INTERVIEW.questions), true);

  // 证据查询表可回查旧 quotedPhrase
  const lookup = buildEvidenceLookup(view, OLD_INTERVIEW.questions);
  assert.equal(lookup.get('oq1').status, 'scored');
  assert.equal(lookup.get('oq1').score, 66);
  assert.equal(lookup.get('oq1').quote.text, '我是测试候选人');
  assert.equal(lookup.get('oq2').quote.text, '我主导了首屏优化');

  // 读取不修改原对象
  assert.equal(JSON.stringify(OLD_INTERVIEW), snapshot);
});

test('旧报告视图渲染：标注“旧版评分”、按旧布局显示，不显示完成度/新版空表现文案', () => {
  const html = renderReportBodyHtml({ interview: OLD_INTERVIEW });
  assert.ok(html.includes('data-testid="report-legacy-notice"'));
  assert.ok(html.includes('旧版评分'));
  assert.ok(html.includes('旧版总结'));
  assert.ok(html.includes('旧版综合得分'));
  assert.ok(html.includes('73'));
  assert.ok(!html.includes('data-testid="report-completion"'), '旧报告不应伪造完成度区块');
  assert.ok(html.includes('data-testid="report-question-item"'));
  assert.ok(html.includes('已评分 · 旧版评分'));
  assert.ok(html.includes('data-action="locate-answer"'));
  assert.ok(html.includes('data-question-id="oq1"'));
  // 转义：恶意 HTML 不原样输出
  const xssInterview = {
    ...OLD_INTERVIEW,
    report: { ...OLD_INTERVIEW.report, summary: '<script>alert(1)</script>' },
  };
  const xssHtml = renderReportBodyHtml({ interview: xssInterview });
  assert.ok(!xssHtml.includes('<script>alert(1)</script>'));
  assert.ok(xssHtml.includes('&lt;script&gt;'));

  // renderReportBlocks 对旧报告返回 legacy 标志
  const blocks = renderReportBlocks({ interview: OLD_INTERVIEW });
  assert.equal(blocks.legacy, true);
  assert.ok(blocks.legacyNoticeHtml.includes('旧版评分'));
  assert.equal(blocks.completionHtml, '');
  assert.equal(blocks.coverageHtml, '');
  assert.ok(blocks.performanceHtml.includes('旧版综合得分'));
});

test('新版报告视图渲染：完成度与表现分开、证据定位、覆盖单列、无 scored 留空', () => {
  const answer = '上份实习我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%；上线两周，Top1 命中率 58%→76%。';
  const interview = {
    id: 'itv_new_1',
    evaluationVersion: 2,
    questions: [
      {
        id: 'nq1',
        index: 0,
        text: '请讲一个 AI 产品项目',
        kind: 'technical',
        answer,
        answeredAt: '2026-12-25T01:00:00.000Z',
        evaluation: {
          status: 'scored',
          score: 82,
          dimensions: { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 },
          feedback: '引用具体证据。',
          strengths: ['有数据'],
          improvements: ['补口径'],
          improvedAnswer: '保持。',
          evidence: [{ quote: 'Top1 命中率 58%→76%', start: answer.indexOf('Top1 命中率 58%→76%'), end: answer.indexOf('Top1 命中率 58%→76%') + 'Top1 命中率 58%→76%'.length }],
          quote: { text: 'Top1 命中率 58%→76%', start: answer.indexOf('Top1 命中率 58%→76%'), end: answer.indexOf('Top1 命中率 58%→76%') + 'Top1 命中率 58%→76%'.length },
          quotedPhrase: 'Top1 命中率 58%→76%',
          coverage: [{ requirement: '指标验证效果', status: 'covered', quote: 'Top1 命中率 58%→76%' }],
        },
      },
      {
        id: 'nq2',
        index: 1,
        text: '请再举一例',
        kind: 'behavior',
        answer: '你好',
        answeredAt: '2026-12-25T01:01:00.000Z',
        evaluation: { status: 'invalid_answer', score: null, dimensions: null, feedback: '未有效作答', evidence: [], quote: null, coverage: [] },
      },
      {
        id: 'nq3',
        index: 2,
        text: '换一个约束？',
        kind: 'behavior',
        answer: '我会分阶段灰度上线。',
        answeredAt: '2026-12-25T01:02:00.000Z',
        evaluation: { status: 'scoring_failed', score: null, dimensions: null, feedback: '本题已作答，未评分（待评价）。', evidence: [], quote: null, coverage: [], retryable: true },
      },
    ],
    report: {
      version: 'p0-2',
      legacy: false,
      overallScore: 82,
      dimensions: { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 },
      completion: { total: 4, planned: 4, answered: 3, valid: 2, scored: 1, invalid: 1, skipped: 0, pending: 1, notAssessed: 0, completionRate: 75 },
      performance: { scoredCount: 1, overallScore: 82, dimensions: { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 }, excludedCount: 2, basis: 'scored_only' },
      coverage: [{ requirement: '指标验证效果', status: 'covered', evidenceRefs: [{ questionId: 'nq1', quote: 'Top1 命中率 58%→76%', start: answer.indexOf('Top1 命中率 58%→76%'), end: answer.indexOf('Top1 命中率 58%→76%') + 'Top1 命中率 58%→76%'.length }] }],
      summary: '共作答 3 题，其中有效且已评分 1 题，综合得分 82 分。',
      strengths: ['有数据'],
      weaknesses: ['有待评价题'],
      suggestions: ['重评待评价题目'],
      nextPractice: ['请讲一个 AI 产品项目'],
    },
  };
  const html = renderReportBodyHtml({ interview });
  assert.ok(html.includes('data-testid="report-completion"'));
  assert.ok(html.includes('data-testid="report-performance"'));
  assert.ok(html.includes('data-testid="report-overall-score"'));
  assert.ok(html.includes('data-testid="report-coverage"'));
  assert.ok(html.includes('data-testid="report-question-item"'));
  assert.ok(html.includes('data-testid="report-status-scored"'));
  assert.ok(html.includes('data-testid="report-status-invalid_answer"'));
  assert.ok(html.includes('data-testid="report-status-scoring_failed"'));
  assert.ok(html.includes('未有效作答（不计分）'));
  assert.ok(html.includes('已作答，未评分（待评价）'));
  assert.ok(html.includes('data-action="locate-answer"'));
  const quote = 'Top1 命中率 58%→76%';
  const start = answer.indexOf(quote);
  assert.ok(html.includes(`data-question-id="nq1" data-start="${start}" data-end="${start + quote.length}"`));
  assert.ok(!html.includes('data-testid="report-legacy-notice"'));

  // 无 scored：表现分留空
  const emptyPerf = renderPerformanceHtml({ version: 'p0-2', performance: { overallScore: null, dimensions: null } });
  assert.ok(emptyPerf.includes('暂无已评分题目，表现分留空'));
  // 无 completion 时不渲染完成度
  assert.equal(renderCompletionHtml({ version: 'p0-2' }), '');
  assert.ok(renderCoverageHtml({ version: 'p0-2' }).includes('暂无岗位要求覆盖数据'));
  assert.ok(renderLegacyNoticeHtml().includes('旧版评分'));
  // 渲染辅助函数独立可用
  assert.ok(renderPerQuestionHtml({ questions: [] }).includes('还没有作答记录'));
});

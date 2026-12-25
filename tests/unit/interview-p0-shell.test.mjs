import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseInterviewQuery,
  normalizeInterviewModeValue,
  modeOf,
  attemptModeOf,
  buildStartPayload,
  buildInterviewEntryHref,
  renderBackLinkHtml,
  snapshotSourceText,
  normalizeReverseItems,
  summarizeReversesForView,
  renderReverseListHtml,
  questionLogHtml,
  renderPracticeProgressHtml,
  renderReportShellHtml,
} from '../../web/views/interview.js';
import { renderReverseAggregateHtml, renderDetailReverseHtml } from '../../web/views/review.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

const SAMPLE_JOB = { id: 'job_1', title: 'AI 产品经理', company: '星河科技' };

function makeInterview(over = {}) {
  return {
    id: 'itv_p0_1',
    jobId: 'job_1',
    title: '模拟面试 · 星河科技 一面',
    style: 'standard',
    round: '一面',
    durationMin: 15,
    status: 'completed',
    mode: 'real',
    startedAt: '2026-01-01T09:00:00.000Z',
    endedAt: '2026-01-01T09:20:00.000Z',
    snapshotRef: { source: 'application', applicationId: 'app_1', resumeId: 'res_1', name: '投递版 V3', lockedAt: '2026-01-01T08:00:00.000Z' },
    resumeSnapshot: { resumeId: 'res_1', name: '投递版 V3', content: {}, lockedAt: '2026-01-01T08:00:00.000Z' },
    questions: [
      {
        id: 'q_1',
        index: 0,
        text: '请介绍你的 AI 项目。',
        kind: 'resume',
        answer: '我负责 AI 客服知识库问答改版。上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%。',
        askedAt: '2026-01-01T09:01:00.000Z',
        answeredAt: '2026-01-01T09:03:00.000Z',
        evaluation: {
          status: 'scored',
          score: 82,
          dimensions: { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 },
          feedback: '引用了具体数字。',
          strengths: ['数据具体'],
          improvements: ['补样本量'],
          improvedAnswer: '示例',
          quote: { text: 'Top1 命中率 58%→76%', start: 21, end: 39 },
          evidence: [{ quote: 'Top1 命中率 58%→76%', start: 21, end: 39 }],
        },
      },
      {
        id: 'q_2',
        index: 1,
        text: '你的方案有什么代价？',
        kind: 'behavior',
        answer: '【P0:缺分】长尾命中率下降约 3 个百分点，所以保留人工入口。',
        askedAt: '2026-01-01T09:04:00.000Z',
        answeredAt: '2026-01-01T09:06:00.000Z',
        evaluation: {
          status: 'scoring_failed',
          score: null,
          dimensions: null,
          feedback: '',
          retryable: true,
          errors: ['missing score'],
        },
      },
      {
        id: 'q_3',
        index: 2,
        text: '如果不允许使用大模型你会怎么做？',
        kind: 'job',
        answer: '',
        askedAt: '2026-01-01T09:07:00.000Z',
        answeredAt: '2026-01-01T09:08:00.000Z',
        skipped: true,
        evaluation: { status: 'skipped', score: null, dimensions: null, feedback: '' },
      },
    ],
    reverse: {
      items: [
        {
          id: 'revq_1',
          question: '团队有几个人？',
          answer: '岗位说明里没有写明的内容需要向用人团队确认，具体以实际沟通和正式通知为准。',
          intent: 'team',
          intentLabel: '团队情况',
          boundary: 'needs_confirmation',
          boundaries: ['no_internal_facts', 'based_on_jd'],
          citations: [],
          phase: 'ending',
          at: '2026-01-01T09:19:00.000Z',
        },
        {
          id: 'revq_2',
          question: '我刚才哪段讲得不好？',
          answer: '你在项目中讲了命中率 58%→76%，可以补充样本量。',
          intent: 'feedback',
          intentLabel: '表现反馈',
          boundary: 'ok',
          boundaries: ['based_on_answers'],
          citations: [{ questionId: 'q_1', questionIndex: 0, sentenceIndex: 1, quote: 'Top1 命中率 58%→76%', start: 21, end: 39 }],
          phase: 'ending',
          at: '2026-01-01T09:20:00.000Z',
        },
      ],
      updatedAt: '2026-01-01T09:20:00.000Z',
    },
    report: {
      version: 'p0-2',
      legacy: false,
      overallScore: 82,
      dimensions: { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 },
      summary: '整体表现稳定。',
      strengths: ['数据具体'],
      weaknesses: ['代价说明不足'],
      suggestions: ['补充样本量'],
      nextPractice: ['请介绍你的 AI 项目。'],
      completion: { total: 3, planned: 2, answered: 3, valid: 1, scored: 1, invalid: 0, skipped: 1, pending: 1, notAssessed: 0, completionRate: 100 },
      performance: { scoredCount: 1, overallScore: 82, dimensions: { content: 85, structure: 80, evidence: 88, depth: 78, clarity: 76 }, excludedCount: 2, basis: 'scored_only' },
      coverage: [],
      perQuestion: [],
    },
    ...over,
  };
}

test('W4 外壳：模式别名、查询参数与创建 payload', () => {
  assert.equal(normalizeInterviewModeValue('mock'), 'real');
  assert.equal(normalizeInterviewModeValue('real'), 'real');
  assert.equal(normalizeInterviewModeValue('drill'), 'practice');
  assert.equal(normalizeInterviewModeValue('practice'), 'practice');
  assert.equal(normalizeInterviewModeValue(''), 'real');
  assert.equal(normalizeInterviewModeValue(null), 'real');
  assert.equal(modeOf({}), 'real');
  assert.equal(modeOf({ mode: 'practice' }), 'practice');
  assert.equal(attemptModeOf({}), 'independent');
  assert.equal(attemptModeOf({ attemptMode: 'hinted' }), 'hinted');
  assert.equal(attemptModeOf({ attemptMode: 'after_example' }), 'after_example');

  const q = parseInterviewQuery(
    new URLSearchParams('id=itv_1&jobId=job_1&applicationId=app_1&questionId=q_9&mode=drill&from=applications')
  );
  assert.deepEqual(q, {
    id: 'itv_1',
    jobId: 'job_1',
    applicationId: 'app_1',
    questionId: 'q_9',
    from: 'applications',
    mode: 'practice',
  });
  const empty = parseInterviewQuery(new URLSearchParams(''));
  assert.deepEqual(empty, { id: '', jobId: '', applicationId: '', questionId: '', from: '', mode: '' });

  // 真实模拟：有投递快照时锁定，不透传其他简历
  const realLocked = buildStartPayload(
    { mode: 'real', jobId: 'job_1', resumeId: 'res_other', style: 'stress', round: '二面', durationMin: 30 },
    { hasLockedSnapshot: true }
  );
  assert.equal(realLocked.mode, 'real');
  assert.equal(realLocked.jobId, 'job_1');
  assert.equal(realLocked.style, 'stress');
  assert.equal(realLocked.round, '二面');
  assert.equal(realLocked.durationMin, 30);
  assert.equal(realLocked.resumeId, undefined);
  assert.equal(realLocked.practice, undefined);

  // 真实模拟：无投递快照时透传指定简历
  const realResume = buildStartPayload(
    { mode: 'real', jobId: 'job_1', resumeId: 'res_2', style: 'standard', round: '综合', durationMin: 15 },
    { hasLockedSnapshot: false }
  );
  assert.equal(realResume.resumeId, 'res_2');

  // 专项训练：可选其他简历版本、单一能力、带入 questionId 作为 baseQuestionId
  const practice = buildStartPayload(
    {
      mode: 'practice',
      jobId: 'job_1',
      resumeId: 'res_v5',
      practiceScope: 'single_ability',
      practiceAbility: '经历复盘',
      questionId: 'q_9',
      style: 'gentle',
      round: '一面',
      durationMin: 10,
    },
    { hasLockedSnapshot: true }
  );
  assert.equal(practice.mode, 'practice');
  assert.equal(practice.resumeId, 'res_v5');
  assert.deepEqual(practice.practice, { scope: 'single_ability', ability: '经历复盘', baseQuestionId: 'q_9' });
  const practiceFull = buildStartPayload({ mode: 'practice', jobId: 'job_1', practiceScope: 'full' });
  assert.deepEqual(practiceFull.practice, { scope: 'full' });
  assert.equal(practiceFull.resumeId, undefined);

  // 入口链接
  assert.equal(
    buildInterviewEntryHref({ jobId: 'job_1', applicationId: 'app_1', from: 'applications' }),
    '#/interview?jobId=job_1&applicationId=app_1&from=applications'
  );
  assert.equal(buildInterviewEntryHref({ jobId: 'job_1', from: 'jobs' }), '#/interview?jobId=job_1&from=jobs');
  assert.equal(buildInterviewEntryHref({ mode: 'drill', from: 'dashboard' }), '#/interview?mode=practice&from=dashboard');
  assert.equal(buildInterviewEntryHref({}), '#/interview');
  assert.match(renderBackLinkHtml('jobs'), /href="#\/jobs"/);
  assert.match(renderBackLinkHtml('applications'), /href="#\/applications"/);
  assert.equal(renderBackLinkHtml('unknown'), '');

  // 快照展示
  assert.equal(snapshotSourceText(makeInterview()), '本场使用：投递快照「投递版 V3」');
  assert.equal(
    snapshotSourceText({ snapshotRef: { source: 'resume', name: 'V5' }, resumeSnapshot: { name: 'V5' } }),
    '本场使用：简历版本「V5」'
  );
  assert.match(snapshotSourceText({ resumeSnapshot: { name: '旧版简历' } }), /出题依据：旧版简历/);
});

test('W4 外壳：反问列表兼容旧格式并转义输出', () => {
  const fromItems = normalizeReverseItems(makeInterview());
  assert.equal(fromItems.length, 2);
  assert.equal(fromItems[0].intentLabel, '团队情况');
  assert.equal(fromItems[1].citations[0].questionId, 'q_1');

  // 旧格式兼容
  const single = normalizeReverseItems({ reverse: { question: '团队氛围如何？', answer: '以实际沟通为准。', intent: 'fit' } });
  assert.equal(single.length, 1);
  assert.equal(single[0].intent, 'feedback');
  assert.equal(single[0].intentLabel, '表现反馈');
  const reverses = normalizeReverseItems({ reverses: [{ question: '薪资多少？', answer: '面议。' }] });
  assert.equal(reverses.length, 1);
  assert.equal(reverses[0].intent, 'salary');
  assert.equal(normalizeReverseItems({}).length, 0);
  assert.equal(normalizeReverseItems(null).length, 0);

  const emptyHtml = renderReverseListHtml({ reverse: undefined });
  assert.match(emptyHtml, /data-testid="interview-reverse-empty"/);

  const html = renderReverseListHtml(makeInterview(), { inReport: true });
  assert.match(html, /data-testid="interview-reverse-list"/);
  assert.equal((html.match(/data-testid="interview-reverse-item"/g) || []).length, 2);
  assert.match(html, /data-testid="interview-reverse-answer"/);
  assert.match(html, /data-testid="interview-reverse-intent">团队情况</);
  assert.match(html, /data-testid="interview-reverse-boundary">需向团队确认</);
  assert.match(html, /data-action="locate-answer"[^>]*data-question-id="q_1"[^>]*data-start="21"[^>]*data-end="39"/);
  // XSS 转义
  const xss = renderReverseListHtml({
    reverse: { items: [{ question: '<script>alert(1)</script>', answer: '<img src=x onerror=1>', intent: 'other' }] },
  });
  assert.ok(!xss.includes('<script>'));
  assert.ok(xss.includes('&lt;script&gt;'));
  assert.ok(!xss.includes('<img src=x'));
});

test('W4 外壳：逐题记录支持状态展示、回答定位与重评按钮', () => {
  const html = questionLogHtml(makeInterview(), { allowRescore: true });
  assert.match(html, /data-testid="interview-log-item"[^>]*data-question-id="q_1"/);
  assert.match(html, /data-testid="interview-answer-text" data-question-id="q_1" data-start="0"/);
  assert.match(html, /interview-log-score/);
  // scoring_failed：显示“已作答，未评分（待评价）”和重评按钮
  assert.match(html, /data-status="scoring_failed"/);
  assert.match(html, /已作答，未评分（待评价）/);
  assert.match(html, /data-testid="interview-rescore"[^>]*data-question-id="q_2"/);
  // skipped：显示已跳过且不给分
  assert.match(html, /data-status="skipped"/);
  assert.match(html, /已跳过/);
  assert.ok(!html.includes('aria-label="本题得分 0"'));

  // invalid_answer 不给内容分
  const invalid = questionLogHtml({
    questions: [
      {
        id: 'q_invalid',
        index: 0,
        text: '请介绍项目',
        kind: 'resume',
        answer: '你好',
        answeredAt: '2026-01-01T00:00:00.000Z',
        evaluation: { status: 'invalid_answer', score: null, dimensions: null, feedback: '未有效作答，可先给思路', validity: { source: 'rule', invalid: true, reason: 'greeting' } },
      },
    ],
  });
  assert.match(invalid, /未有效作答（不计分）/);
  assert.ok(!invalid.includes('interview-log-score'));

  // 显式 0 分保留显示
  const zero = questionLogHtml({
    questions: [
      {
        id: 'q_zero',
        index: 0,
        text: '问',
        kind: 'behavior',
        answer: '【P0:零分】略',
        answeredAt: '2026-01-01T00:00:00.000Z',
        evaluation: { status: 'scored', score: 0, dimensions: { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 }, feedback: '', strengths: [], improvements: [] },
      },
    ],
  });
  assert.match(zero, /aria-label="本题得分 0"/);

  // 旧格式 evaluation（无 status，有数字分）按 scored 展示
  const legacy = questionLogHtml({
    questions: [
      {
        id: 'q_legacy',
        index: 0,
        text: '旧题',
        kind: 'opening',
        answer: '我是测试候选人。',
        answeredAt: '2026-01-01T00:00:00.000Z',
        evaluation: { score: 60, dimensions: { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 }, feedback: '旧版点评', quotedPhrase: '测试候选人' },
      },
    ],
  });
  assert.match(legacy, /aria-label="本题得分 60"/);
  assert.match(legacy, /引用原话：「测试候选人」/);
});

test('W4 外壳：报告 shell 预留全部插槽；W2/W3 未合入时回退旧布局与占位', () => {
  const html = renderReportShellHtml(makeInterview(), { reportView: null, practiceView: null });
  assert.match(html, /data-testid="report-shell"/);
  for (const slot of ['report-completeness', 'report-performance', 'report-coverage', 'report-evidence', 'report-retry', 'report-reverses']) {
    assert.match(html, new RegExp(`data-slot="${slot}"`), `缺少插槽 ${slot}`);
  }
  assert.match(html, /data-testid="report-slot-completeness"/);
  assert.match(html, /data-testid="interview-mode-badge">真实模拟</);
  assert.ok(!html.includes('data-testid="report-legacy-notice"'), '新版报告不应显示旧版评分提示');
  assert.match(html, /已作答 3 \/ 3 题/);
  assert.match(html, /已评分 1 题/);
  assert.match(html, /岗位要求覆盖情况待接入/);
  assert.match(html, /data-testid="interview-retry"/);
  assert.match(html, /data-testid="interview-reverse-list"/);
  assert.match(html, /data-testid="interview-rescore"[^>]*data-question-id="q_2"/);
  assert.match(html, /综合得分/);
  // 报告内包含可定位原句按钮
  assert.match(html, /data-action="locate-answer"[^>]*data-question-id="q_1"/);

  // 新版报告（有 version）不显示旧版提示
  assert.ok(!html.includes('data-testid="report-legacy-notice"'));

  // 缺 completion 数据时显示 W4 壳/占位
  const placeholderHtml = renderReportShellHtml({
    ...makeInterview(),
    report: { overallScore: 70, dimensions: { content: 70, structure: 70, evidence: 70, depth: 70, clarity: 70 }, summary: '', strengths: [], weaknesses: [], suggestions: [], nextPractice: [] },
  });
  assert.match(placeholderHtml, /完成度区块待接入/);
});

test('W4 外壳：报告 shell 接入 W2/W3 视图模块插槽（桩验证契约接口）', () => {
  const calls = { blocks: 0, practiceEntry: 0, attemptFields: 0, comparison: 0 };
  const reportViewStub = {
    renderReportBlocks({ interview }) {
      calls.blocks += 1;
      assert.equal(interview.id, 'itp_stub');
      return {
        legacyNoticeHtml: '<div data-testid="report-legacy-notice">legacy</div>',
        completionHtml: '<div data-testid="report-completion">completion-stub</div>',
        performanceHtml: '<div data-testid="report-performance">performance-stub</div>',
        coverageHtml: '<div data-testid="report-coverage">coverage-stub</div>',
        perQuestionHtml: '<div data-testid="report-question-item" data-question-id="q_1">per-question-stub</div>',
      };
    },
  };
  const practiceViewStub = {
    renderPracticeEntry({ interview, questionId }) {
      calls.practiceEntry += 1;
      assert.equal(interview.id, 'itp_stub');
      assert.ok(['q_1', 'q_2', 'q_3'].includes(questionId));
      return `<button type="button" data-testid="practice-entry" data-question-id="${questionId}">再练这题</button>`;
    },
    renderAttemptModeFields({ questionId }) {
      calls.attemptFields += 1;
      return `<select data-testid="attempt-mode" data-question-id="${questionId}"><option value="independent">独立作答</option></select><input data-testid="attempt-constraint" data-question-id="${questionId}" />`;
    },
    renderAttemptComparison({ progress, attempts }) {
      calls.comparison += 1;
      assert.equal(progress.baseline.score, 82);
      assert.equal(attempts.length, 1);
      return '<div data-testid="attempt-progress">comparison-stub</div>';
    },
  };
  const interview = makeInterview({ id: 'itp_stub' });
  const html = renderReportShellHtml(interview, { reportView: reportViewStub, practiceView: practiceViewStub });
  assert.equal(calls.blocks, 1);
  assert.match(html, /completion-stub/);
  assert.match(html, /performance-stub/);
  assert.match(html, /coverage-stub/);
  assert.match(html, /per-question-stub/);
  assert.match(html, /data-testid="report-rescore-bar"/);
  assert.match(html, /data-testid="report-answer-origin"/);
  assert.ok(calls.practiceEntry >= 1);
  assert.ok(calls.attemptFields >= 1);
  assert.equal((html.match(/data-testid="practice-entry"/g) || []).length, 3);
  assert.equal((html.match(/data-testid="attempt-mode"/g) || []).length, 3);
  // 重评按钮在 W2 插槽 + W4 重评条中出现
  assert.match(html, /data-testid="interview-rescore"[^>]*data-question-id="q_2"/);
  // 进度对比走 W3 视图
  const progressHtml = renderPracticeProgressHtml(
    { progress: { baseline: { score: 82 }, independent: [{ attemptId: 'a1', score: 90 }], excluded: [], delta: 8 }, attempts: [{ id: 'a1' }] },
    practiceViewStub
  );
  assert.equal(calls.comparison, 1);
  assert.match(progressHtml, /comparison-stub/);
  // W3 缺失时回退内置进度条
  const fallbackProgress = renderPracticeProgressHtml(
    { progress: { baseline: { score: 82 }, independent: [{ attemptId: 'a1', score: 90 }], excluded: [{ id: 'a2', mode: 'hinted' }], delta: 8 }, attempts: [] },
    null
  );
  assert.match(fallbackProgress, /data-testid="attempt-progress"/);
  assert.match(fallbackProgress, /仅对比独立作答/);
  assert.match(fallbackProgress, /不计入对比：1 次/);

  // 仅提供 renderReportBodyHtml 时的兼容路径
  const bodyOnly = {
    renderReportBodyHtml() {
      return '<div data-testid="report-question-item">body-only-stub</div>';
    },
  };
  const html2 = renderReportShellHtml(interview, { reportView: bodyOnly, practiceView: null });
  assert.match(html2, /body-only-stub/);
});

test('W4 外壳：报告 shell 兼容旧版本会话与空表现分', () => {
  const legacy = {
    id: 'itv_old',
    jobId: null,
    title: '旧版模拟面试',
    style: 'standard',
    round: '一面',
    status: 'completed',
    resumeSnapshot: { name: '旧简历', content: {} },
    questions: [
      {
        id: 'q_old',
        index: 0,
        text: '请自我介绍',
        kind: 'opening',
        answer: '我是候选人。',
        answeredAt: '2025-12-01T00:00:00.000Z',
        evaluation: { score: 60, dimensions: { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 }, feedback: '旧点评' },
      },
    ],
    report: { overallScore: 60, dimensions: { content: 60, structure: 60, evidence: 60, depth: 60, clarity: 60 }, summary: '旧报告', strengths: [], weaknesses: [], suggestions: [], nextPractice: [] },
  };
  const legacyHtml = renderReportShellHtml(legacy);
  assert.match(legacyHtml, /data-testid="report-legacy-notice"/);
  assert.match(legacyHtml, /data-testid="interview-mode-badge">真实模拟</);
  assert.match(legacyHtml, /旧版评分/);
  assert.match(legacyHtml, /data-testid="interview-reverse-empty"/);
  assert.match(legacyHtml, /出题依据：旧简历/);

  // 新版报告无 scored 题：表现分留空而不是 0
  const noScore = makeInterview({
    report: {
      version: 'p0-2',
      legacy: false,
      overallScore: null,
      dimensions: null,
      summary: '',
      strengths: [],
      weaknesses: [],
      suggestions: [],
      nextPractice: [],
      completion: { total: 1, planned: 1, answered: 1, valid: 1, scored: 0, invalid: 1, skipped: 0, pending: 0, notAssessed: 0, completionRate: 100 },
      performance: { scoredCount: 0, overallScore: null, dimensions: null, excludedCount: 1, basis: 'scored_only' },
      coverage: [],
      perQuestion: [],
    },
    reverse: { items: [], updatedAt: '2026-01-01T00:00:00.000Z' },
  });
  const noScoreHtml = renderReportShellHtml(noScore);
  assert.match(noScoreHtml, /score-empty/);
  assert.match(noScoreHtml, /综合得分/);
  assert.ok(!/aria-label="综合得分 0"/.test(noScoreHtml));
});

test('W4 外壳：复盘页按 jobId 聚合反问并可在详情中展示', () => {
  const state = {
    jobs: [SAMPLE_JOB, { id: 'job_2', title: '前端工程师', company: '云帆科技' }],
    interviews: [
      makeInterview({ id: 'itv_1', jobId: 'job_1' }),
      makeInterview({
        id: 'itv_2',
        jobId: 'job_2',
        title: '模拟面试 · 云帆科技',
        reverse: {
          items: [
            {
              id: 'revq_9',
              question: '还有几轮面试？',
              answer: '面试流程与后续安排由 HR 统一同步，具体以正式通知为准。',
              intent: 'process',
              intentLabel: '面试流程',
              boundary: 'needs_confirmation',
              boundaries: ['no_internal_facts'],
              citations: [],
              phase: 'ending',
              at: '2026-01-02T10:00:00.000Z',
            },
          ],
          updatedAt: '2026-01-02T10:00:00.000Z',
        },
      }),
      makeInterview({
        id: 'itv_3',
        jobId: null,
        title: '综合练习',
        reverse: {
          items: [
            { id: 'revq_10', question: '成长路径怎样？', answer: '岗位说明里没有写明的部分需要向用人团队确认，具体以实际沟通为准。', intent: 'growth', intentLabel: '成长发展', boundary: 'needs_confirmation', boundaries: [], citations: [], phase: 'ending', at: '2026-01-03T10:00:00.000Z' },
          ],
          updatedAt: '2026-01-03T10:00:00.000Z',
        },
      }),
      { id: 'itv_no_reverse', jobId: 'job_1', questions: [], status: 'completed' },
    ],
  };
  const summary = summarizeReversesForView(state);
  assert.equal(summary.total, 4);
  assert.equal(summary.groups.length, 3);
  const g1 = summary.groups.find((g) => g.jobId === 'job_1');
  assert.equal(g1.jobTitle, 'AI 产品经理');
  assert.equal(g1.company, '星河科技');
  assert.equal(g1.count, 2);
  const gNone = summary.groups.find((g) => g.jobId === null);
  assert.equal(gNone.jobTitle, '综合练习');

  const aggregate = renderReverseAggregateHtml(state);
  assert.match(aggregate, /data-testid="review-reverse-section"/);
  assert.equal((aggregate.match(/data-testid="review-reverse-group"/g) || []).length, 3);
  assert.equal((aggregate.match(/data-testid="review-reverse-item"/g) || []).length, 4);
  assert.match(aggregate, /href="#\/interview\?id=itv_1"/);
  assert.match(aggregate, /href="#\/interview\?jobId=job_1&amp;from=review"/);
  assert.match(aggregate, /团队情况/);

  // 无反问
  const emptyAgg = renderReverseAggregateHtml({ jobs: [], interviews: [] });
  assert.match(emptyAgg, /data-testid="review-reverse-section"/);
  assert.match(emptyAgg, /共 0 条/);

  // 详情匹配同岗位
  const detailMatched = renderDetailReverseHtml({ company: '星河科技', role: 'AI 产品经理' }, state);
  assert.match(detailMatched, /data-testid="review-detail-reverse"/);
  assert.match(detailMatched, /团队有几个人？/);
  assert.match(detailMatched, /data-testid="review-detail-reverse-open"/);
  const detailFallback = renderDetailReverseHtml({ company: '未知公司', role: '未知岗位' }, state);
  assert.match(detailFallback, /团队有几个人？/);
  // 无反问时显示空态
  const detailEmpty = renderDetailReverseHtml({ company: 'X' }, { jobs: [], interviews: [] });
  assert.match(detailEmpty, /还没有模拟反问记录/);
});

test('W4 外壳：跨页入口已接入岗位/投递/看板/复盘与样式引用', async () => {
  const read = (rel) => fs.readFile(path.join(ROOT, rel), 'utf8');
  const jobsSrc = await read('web/views/jobs.js');
  assert.match(jobsSrc, /data-testid="job-prepare-interview"/);
  assert.match(jobsSrc, /prepareParams\.set\('jobId'/);
  assert.match(jobsSrc, /prepareParams\.set\('applicationId'/);
  assert.match(jobsSrc, /prepareParams\.set\('from', 'jobs'\)/);

  const appsSrc = await read('web/views/applications.js');
  assert.match(appsSrc, /data-testid="app-prepare-interview"/);
  assert.match(appsSrc, /prepareParams\.set\('from', 'applications'\)/);
  // 卡片与列表两处入口
  assert.ok((appsSrc.match(/data-testid="app-prepare-interview"/g) || []).length >= 2);

  const dashboardSrc = await read('web/views/dashboard.js');
  assert.match(dashboardSrc, /data-testid="dashboard-practice-btn"/);
  assert.match(dashboardSrc, /from', 'dashboard'/);
  assert.match(dashboardSrc, /dashboard-interview-entry-interview/);
  assert.match(dashboardSrc, /dashboard-interview-entry-upcoming/);
  assert.match(dashboardSrc, /stat-practice/);
  assert.match(dashboardSrc, /mode !== 'practice'/);

  const interviewSrc = await read('web/views/interview.js');
  for (const testid of [
    'interview-mode-tabs',
    'interview-practice-scope',
    'interview-practice-ability',
    'interview-mode-badge',
    'interview-skip',
    'interview-reverse-list',
    'interview-reverse-item',
    'interview-rescore',
    'interview-hint',
    'interview-example',
    'report-shell',
    'data-slot="report-completeness"',
    'data-slot="report-performance"',
    'data-slot="report-coverage"',
    'data-slot="report-evidence"',
    'data-slot="report-retry"',
    'data-slot="report-reverses"',
    'interview-practice-view.js',
    'interview-report-view.js',
  ]) {
    assert.ok(interviewSrc.includes(testid), `interview.js 缺少 ${testid}`);
  }

  const reviewSrc = await read('web/views/review.js');
  assert.match(reviewSrc, /review-reverse-section/);
  assert.match(reviewSrc, /review-detail-reverse/);

  const html = await read('web/index.html');
  assert.match(html, /\.\/views\/interview-p0-score\.css/);
  assert.match(html, /\.\/views\/interview-p0-practice\.css/);
  // 两行 CSS 引用在 interview.css 之后
  assert.ok(html.indexOf('interview.css') < html.indexOf('interview-p0-score.css'));
  assert.ok(html.indexOf('interview-p0-score.css') < html.indexOf('interview-p0-practice.css'));

  const routesSrc = await read('server/routes/index.mjs');
  assert.ok(routesSrc.includes("import { register as registerInterviewReverses } from './interview-reverses.mjs'"));
  assert.ok(
    routesSrc.indexOf("['interview-reverses', registerInterviewReverses]") <
      routesSrc.indexOf("['interviews', registerInterviews]"),
    '反问路由必须注册在 interviews 之前'
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { handlers } from '../../packages/ai/mock/jobs.mjs';
import {
  reachedIndex,
  hasReached,
  computeFunnel,
  buildAnalytics,
  PROGRESS_STAGES,
  FUNNEL_STAGES
} from '../../packages/analytics/funnel.mjs';
import {
  normalizeJobFields,
  PARSE_SYSTEM_PROMPT,
  buildParseUserPrompt
} from '../../packages/jobs/parse.mjs';
import {
  normalizeAnalysis,
  ANALYZE_SYSTEM_PROMPT,
  buildAnalyzeUserPrompt
} from '../../packages/jobs/analyze.mjs';
import {
  normalizeGreeting,
  mergeGreetingProfile,
  GREETING_SYSTEM_PROMPT,
  REVISE_GREETING_SYSTEM_PROMPT,
  buildGreetingUserPrompt
} from '../../packages/jobs/greeting.mjs';
import {
  normalizeTailoredContent,
  buildFallbackTailoredContent,
  reorderSkillsForJob,
  TAILOR_SYSTEM_PROMPT
} from '../../packages/jobs/tailor.mjs';

const SAMPLE_JD = [
  '岗位：前端开发工程师',
  '公司：星河科技有限公司',
  '工作地点：杭州',
  '薪资：20k-35k',
  '',
  '岗位职责：',
  '1. 负责 React 前端页面开发与维护',
  '2. 参与组件库建设与性能优化',
  '',
  '任职要求：',
  '1. 熟悉 JavaScript、TypeScript 与 React',
  '2. 了解 Node.js、SQL 优先'
].join('\n');

const SAMPLE_PROFILE = {
  basic: { name: '小林', title: '前端开发工程师', email: 'lin@example.com', phone: '13800000000', location: '杭州', summary: '专注前端开发' },
  skills: ['React', 'JavaScript', 'Node.js'],
  items: [
    {
      id: 'item_1',
      type: 'experience',
      title: '前端开发实习生',
      org: '星河示例公司',
      role: '前端开发实习生',
      start: '2025-01',
      end: '2025-06',
      bullets: ['使用 React 开发后台管理页面', '优化列表渲染性能'],
      tags: ['React', 'JavaScript']
    }
  ]
};

function mockAI(callLog = []) {
  return {
    chat: async ({ task, payload, system, user }) => {
      callLog.push({ task, payload, system, user });
      const handler = handlers[task];
      if (typeof handler !== 'function') throw new Error(`missing mock handler: ${task}`);
      return handler(payload);
    }
  };
}

// ------------------------- mock: job.parse -------------------------

test('job.parse 确定性解析完整 JD 并清洗字段', () => {
  const first = handlers['job.parse']({ text: SAMPLE_JD });
  const second = handlers['job.parse']({ text: SAMPLE_JD });
  assert.deepEqual(first, second);

  const { fields } = first;
  assert.equal(fields.title, '前端开发工程师');
  assert.equal(fields.company, '星河科技有限公司');
  assert.equal(fields.location, '杭州');
  assert.match(fields.salary, /20k-35k/i);
  assert.ok(fields.skills.includes('React'));
  assert.ok(fields.skills.includes('JavaScript'));
  assert.ok(fields.skills.includes('TypeScript'));
  assert.ok(fields.skills.includes('Node.js'));
  assert.ok(fields.keywords.includes('React'));
  assert.ok(fields.keywords.includes('前端开发'));
  assert.ok(fields.responsibilities.length >= 2);
  assert.ok(fields.responsibilities.some((item) => item.includes('React')));
  assert.ok(fields.requirements.length >= 2);
  assert.ok(fields.requirements.some((item) => item.includes('TypeScript')));
  for (const key of ['keywords', 'responsibilities', 'requirements', 'skills']) {
    assert.ok(Array.isArray(fields[key]), `${key} 应为数组`);
  }
});

test('job.parse 对简短或空白 JD 也返回非空合理结果', () => {
  const short = handlers['job.parse']({ text: '招产品经理，北京，20k-30k' });
  assert.equal(short.fields.title, '产品经理');
  assert.equal(short.fields.location, '北京');
  assert.match(short.fields.salary, /20k-30k/i);
  assert.ok(short.fields.keywords.length > 0);
  assert.ok(short.fields.skills.length > 0);
  assert.ok(short.fields.responsibilities.length > 0);
  assert.ok(short.fields.requirements.length > 0);
  assert.ok(short.fields.responsibilities[0].includes('产品经理'));

  const empty = handlers['job.parse']({ text: '' });
  assert.equal(typeof empty.fields.title, 'string');
  assert.ok(empty.fields.title.length > 0);
  assert.equal(typeof empty.fields.company, 'string');
  assert.ok(empty.fields.company.length > 0);
  for (const key of ['keywords', 'responsibilities', 'requirements', 'skills']) {
    assert.ok(empty.fields[key].length > 0, `${key} 不应为空`);
  }
});

test('normalizeJobFields 缺失字段补空串/空数组并清洗类型', () => {
  const empty = normalizeJobFields(null);
  assert.deepEqual(empty, {
    title: '',
    company: '',
    location: '',
    salary: '',
    keywords: [],
    responsibilities: [],
    requirements: [],
    skills: []
  });
  const cleaned = normalizeJobFields({
    fields: {
      title: 123,
      company: '  示例公司  ',
      keywords: 'React',
      skills: [' React ', 'React', 7, '', null],
      responsibilities: [{ text: '负责开发' }],
      requirements: [1, 2]
    }
  });
  assert.equal(cleaned.title, '123');
  assert.equal(cleaned.company, '示例公司');
  assert.deepEqual(cleaned.keywords, ['React']);
  assert.deepEqual(cleaned.skills, ['React', '7']);
  assert.deepEqual(cleaned.responsibilities, ['负责开发']);
  assert.deepEqual(cleaned.requirements, ['1', '2']);
  assert.ok(PARSE_SYSTEM_PROMPT.includes('严禁编造'));
  assert.ok(buildParseUserPrompt('JD 文本').includes('JD 文本'));
});

// ------------------------- mock: job.analyze -------------------------

test('job.analyze 按技能匹配率给出 60–90 分、matched/gaps/suggestions 与中文总结', () => {
  const parsed = handlers['job.parse']({ text: SAMPLE_JD }).fields;
  const job = { title: parsed.title, company: parsed.company, parsed };
  const first = handlers['job.analyze']({ job, profile: SAMPLE_PROFILE });
  const second = handlers['job.analyze']({ job, profile: SAMPLE_PROFILE });
  assert.deepEqual(first, second);

  const { analysis } = first;
  assert.ok(Number.isInteger(analysis.score));
  assert.ok(analysis.score >= 60 && analysis.score <= 90, `score=${analysis.score}`);
  assert.ok(Array.isArray(analysis.matched));
  assert.ok(Array.isArray(analysis.gaps));
  assert.ok(Array.isArray(analysis.suggestions));
  assert.ok(analysis.matched.includes('React'));
  assert.ok(analysis.matched.includes('JavaScript'));
  assert.ok(analysis.matched.includes('Node.js'));
  assert.ok(analysis.gaps.includes('TypeScript'));
  assert.ok(analysis.suggestions.length >= 2);
  assert.ok(analysis.suggestions.length <= 4);
  assert.ok(analysis.summary.includes('星河科技有限公司'));
  assert.ok(analysis.summary.includes('前端开发工程师'));

  // 匹配更多技能时分数应更高（有区分度）
  const richerProfile = { ...SAMPLE_PROFILE, skills: [...SAMPLE_PROFILE.skills, 'TypeScript', 'SQL'] };
  const richer = handlers['job.analyze']({ job, profile: richerProfile }).analysis;
  assert.ok(richer.score > analysis.score, '更匹配的简历应得到更高分');
  assert.equal(richer.gaps.length, 0);

  // 低匹配但不低于 60
  const weak = handlers['job.analyze']({ job, profile: { basic: { name: '小周' }, skills: ['摄影'], items: [] } }).analysis;
  assert.ok(weak.score >= 60 && weak.score <= 90);
  assert.ok(weak.score < analysis.score);
  assert.ok(weak.gaps.length > 0);
  assert.ok(weak.suggestions.length >= 2);
});

test('normalizeAnalysis 将分数 clamp 到 0–100 并保证数组与 updatedAt', () => {
  const high = normalizeAnalysis({ analysis: { score: 155, matched: 'React', gaps: null, suggestions: '建议', summary: ' 总结 ' } });
  assert.equal(high.score, 100);
  assert.deepEqual(high.matched, ['React']);
  assert.deepEqual(high.gaps, []);
  assert.deepEqual(high.suggestions, ['建议']);
  assert.equal(high.summary, '总结');
  assert.ok(!Number.isNaN(Date.parse(high.updatedAt)));

  const low = normalizeAnalysis({ score: -20 });
  assert.equal(low.score, 0);
  assert.deepEqual(low.matched, []);
  assert.deepEqual(low.gaps, []);
  assert.ok(Array.isArray(low.suggestions));

  const fallback = normalizeAnalysis(null);
  assert.ok(fallback.score >= 0 && fallback.score <= 100);
  assert.ok(ANALYZE_SYSTEM_PROMPT.includes('严禁编造'));
  const prompt = buildAnalyzeUserPrompt({ title: '前端' }, SAMPLE_PROFILE);
  assert.ok(prompt.includes('前端'));
  assert.ok(prompt.includes('小林'));
});

// ------------------------- mock: job.greeting -------------------------

test('job.greeting 生成 3–5 句中文话术与 tips，且不编造简历外事实', () => {
  const parsed = handlers['job.parse']({ text: SAMPLE_JD }).fields;
  const job = { title: parsed.title, company: parsed.company, parsed };
  const first = handlers['job.greeting']({ job, profile: SAMPLE_PROFILE });
  const second = handlers['job.greeting']({ job, profile: SAMPLE_PROFILE });
  assert.deepEqual(first, second);

  assert.equal(typeof first.text, 'string');
  assert.ok(first.text.includes('小林'));
  assert.ok(first.text.includes('星河科技有限公司'));
  assert.ok(first.text.includes('前端开发工程师'));
  assert.ok(first.text.includes('React'));
  assert.ok(!first.text.includes('Python'), '不应提及简历中不存在的技能');
  const sentenceCount = (first.text.match(/[。！？]/g) || []).length;
  assert.ok(sentenceCount >= 3 && sentenceCount <= 5, `句子数=${sentenceCount}`);
  assert.ok(Array.isArray(first.tips));
  assert.ok(first.tips.length >= 3 && first.tips.length <= 5);
  assert.ok(first.tips.every((tip) => typeof tip === 'string' && tip.trim().length > 0));

  const normalized = normalizeGreeting({ text: '', tips: [] }, { job, profile: SAMPLE_PROFILE });
  assert.ok(normalized.text.includes('小林'));
  assert.ok(normalized.tips.length > 0);
  assert.ok(!Number.isNaN(Date.parse(normalized.updatedAt)));
  assert.ok(GREETING_SYSTEM_PROMPT.includes('严禁编造'));
  assert.ok(buildGreetingUserPrompt(job, SAMPLE_PROFILE).includes('小林'));
});

test('D1 mergeGreetingProfile：身份/城市意向/经历字段级合并且不修改入参', () => {
  const source = {
    basic: {
      name: '简历名',
      phone: '',
      email: 'resume@example.com',
      location: '北京',
      title: '旧求职意向',
      summary: ''
    },
    skills: ['Vue'],
    skillLines: [],
    items: []
  };
  const profile = {
    basic: {
      name: '经历库名',
      phone: '13800000000',
      email: '',
      location: '',
      title: '新求职意向',
      summary: '经历库摘要'
    },
    skills: [],
    skillLines: ['专业技能：数据分析'],
    items: [{ id: 'p1', type: 'experience', org: '经历库公司', role: '产品实习生' }]
  };
  const sourceSnapshot = JSON.stringify(source);
  const profileSnapshot = JSON.stringify(profile);
  const merged = mergeGreetingProfile(source, profile);
  assert.equal(merged.basic.name, '经历库名');
  assert.equal(merged.basic.phone, '13800000000');
  assert.equal(merged.basic.email, 'resume@example.com');
  assert.equal(merged.basic.location, '北京');
  assert.equal(merged.basic.title, '新求职意向');
  assert.equal(merged.basic.summary, '经历库摘要');
  assert.equal(merged.items[0].org, '经历库公司');
  assert.deepEqual(merged.skills, ['Vue']);
  assert.equal(merged.skillLines.length, 1);
  assert.equal(JSON.stringify(source), sourceSnapshot, '不得修改所选来源');
  assert.equal(JSON.stringify(profile), profileSnapshot, '不得修改经历库');

  const filled = mergeGreetingProfile(
    {
      basic: { name: '来源名', summary: '来源摘要', location: '上海', title: '来源意向' },
      skills: ['CSS'],
      skillLines: ['工具：Figma'],
      items: [{ id: 's1', type: 'project', org: '来源项目' }]
    },
    profile
  );
  assert.equal(filled.basic.name, '经历库名');
  assert.equal(filled.basic.location, '上海', 'profile 城市为空时保留来源值');
  assert.equal(filled.basic.title, '新求职意向', 'profile 求职意向非空时覆盖来源值');
  assert.equal(filled.basic.summary, '来源摘要');
  assert.equal(filled.items[0].org, '来源项目');
  assert.deepEqual(filled.skills, ['CSS']);
  assert.equal(filled.skillLines[0].content, 'Figma');
});

test('D3 话术提示词：禁用城市/求职意向，禁止把岗位 JD 写成个人经历', () => {
  for (const prompt of [GREETING_SYSTEM_PROMPT, REVISE_GREETING_SYSTEM_PROMPT]) {
    assert.match(prompt, /城市\/所在地/);
    assert.match(prompt, /求职意向/);
    assert.match(prompt, /期望工作地点/);
    assert.match(prompt, /不得出现在话术中/);
    assert.match(prompt, /不得提及/);
    assert.match(prompt, /岗位 JD/);
    assert.match(prompt, /个人已经具备的经历|个人经历\/能力/);
  }
});

// ------------------------- mock: analytics.weekly -------------------------

test('analytics.weekly 基于 stats 给出中文总结与 2–4 条建议，样本少时提示样本有限', () => {
  const richStats = {
    totals: { jobs: 4, applications: 5, sent: 3, interviews: 2, offers: 1 },
    sample: { applications: 5, interviews: 2, jobs: 4 },
    funnel: [],
    directions: [{ key: 'React', label: 'React', count: 3, interviewCount: 2, interviewRate: 67 }],
    resumeVersions: [{ resumeId: 'res_1', name: '主简历', sentCount: 3, interviewCount: 2, interviewRate: 67 }],
    interview: {
      count: 2,
      avgByDimension: { content: 80, structure: 70, evidence: 60, depth: 75, clarity: 85 },
      weakTopics: [{ topic: '缺少量化数据', count: 2 }]
    }
  };
  const first = handlers['analytics.weekly']({ stats: richStats });
  const second = handlers['analytics.weekly']({ stats: richStats });
  assert.deepEqual(first, second);
  assert.ok(first.summary.length > 20);
  assert.ok(first.summary.includes('主简历'));
  assert.ok(first.summary.includes('React'));
  assert.ok(first.summary.includes('2 次模拟面试'));
  assert.ok(Array.isArray(first.suggestions));
  assert.ok(first.suggestions.length >= 2 && first.suggestions.length <= 4);
  assert.ok(first.suggestions.some((item) => item.includes('缺少量化数据')));
  assert.ok(!first.summary.includes('样本不足'));

  const small = handlers['analytics.weekly']({
    stats: {
      totals: { jobs: 1, applications: 1, sent: 0, interviews: 0, offers: 0 },
      sample: { applications: 1, interviews: 0, jobs: 1 },
      funnel: [],
      directions: [],
      resumeVersions: [],
      interview: { count: 0, avgByDimension: {}, weakTopics: [] }
    }
  });
  assert.ok(small.summary.includes('样本不足'));
  assert.ok(small.summary.includes('1 条记录'));
  assert.ok(small.suggestions.length >= 2 && small.suggestions.length <= 4);

  const empty = handlers['analytics.weekly']({ stats: {} });
  assert.ok(empty.summary.length > 0);
  assert.ok(empty.suggestions.length >= 2);
});

// ------------------------- tailors (fallback helpers) -------------------------

test('tailor 兜底：内容为空时深拷贝 profile 并按岗位重排 skills', () => {
  assert.equal(normalizeTailoredContent(null, SAMPLE_PROFILE), null);
  assert.equal(normalizeTailoredContent({}, SAMPLE_PROFILE), null);

  const fallback = buildFallbackTailoredContent(SAMPLE_PROFILE, {
    parsed: { skills: ['Node.js', 'React'], keywords: [] }
  });
  assert.notEqual(fallback, SAMPLE_PROFILE);
  assert.notEqual(fallback.basic, SAMPLE_PROFILE.basic);
  assert.notEqual(fallback.items, SAMPLE_PROFILE.items);
  assert.deepEqual(fallback.skills, ['React', 'Node.js', 'JavaScript']);
  assert.deepEqual(fallback.items, SAMPLE_PROFILE.items);
  // 原 profile 不被修改
  assert.deepEqual(SAMPLE_PROFILE.skills, ['React', 'JavaScript', 'Node.js']);

  assert.deepEqual(reorderSkillsForJob(['JavaScript', 'TypeScript', 'React'], { parsed: { skills: ['React', 'TypeScript'] } }), [
    'TypeScript',
    'React',
    'JavaScript'
  ]);

  const aiContent = normalizeTailoredContent(
    { basic: { name: '小林' }, skills: ['React'], items: [] },
    SAMPLE_PROFILE
  );
  assert.ok(aiContent);
  assert.equal(aiContent.basic.name, '小林');
  assert.deepEqual(aiContent.skills, ['React']);
  assert.deepEqual(aiContent.items, SAMPLE_PROFILE.items, 'AI 未返回 items 时回退到原经历，避免经历丢失');
  assert.ok(TAILOR_SYSTEM_PROMPT.includes('严禁编造'));
});

// ------------------------- funnel / ever-current rules -------------------------

function makeApp(id, stage, stageEvents = []) {
  return {
    id,
    stage,
    events: [
      { id: `${id}_created`, type: 'created', from: '', to: 'todo', at: '2026-01-01T00:00:00.000Z' },
      ...stageEvents.map((to, index) => ({
        id: `${id}_e${index}`,
        type: 'stage',
        from: index === 0 ? 'todo' : stageEvents[index - 1],
        to,
        at: `2026-01-0${index + 2}T00:00:00.000Z`
      }))
    ]
  };
}

test('reachedIndex 表驱动规则：前进阶段取最高，rejected 不提升，offer 覆盖 interviewing', () => {
  const cases = [
    { name: 'todo 基线', app: makeApp('a', 'todo'), expected: 0 },
    { name: 'contacted', app: makeApp('a', 'contacted', ['contacted']), expected: 1 },
    { name: 'resume_sent', app: makeApp('a', 'resume_sent', ['contacted', 'resume_sent']), expected: 2 },
    { name: 'interviewing', app: makeApp('a', 'interviewing', ['contacted', 'resume_sent', 'interviewing']), expected: 3 },
    { name: 'offer', app: makeApp('a', 'offer', ['contacted', 'resume_sent', 'interviewing', 'offer']), expected: 4 },
    { name: 'rejected 不提升', app: makeApp('a', 'rejected', ['rejected']), expected: 0 },
    { name: 'rejected 前有 contacted', app: makeApp('a', 'rejected', ['contacted', 'rejected']), expected: 1 },
    { name: 'offer 后 rejected 仍保留 offer 记录', app: makeApp('a', 'rejected', ['resume_sent', 'interviewing', 'offer', 'rejected']), expected: 4 },
    { name: '当前 stage=offer 无事件也计为最高', app: { id: 'a', stage: 'offer', events: [] }, expected: 4 },
    { name: '重复 stage 事件不产生额外提升', app: makeApp('a', 'contacted', ['contacted', 'contacted']), expected: 1 },
    { name: '撤销回退后仍保留曾到达的最高阶段', app: makeApp('a', 'contacted', ['contacted', 'resume_sent', 'interviewing', 'contacted']), expected: 3 }
  ];
  for (const { name, app, expected } of cases) {
    assert.equal(reachedIndex(app), expected, name);
  }
  assert.equal(PROGRESS_STAGES.length, 5);
  assert.deepEqual(FUNNEL_STAGES, ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer', 'rejected']);
});

test('computeFunnel ever/current 表驱动：六阶段全部返回，rejected 单独统计', () => {
  const apps = [
    makeApp('a1', 'todo'),
    makeApp('a2', 'contacted', ['contacted']),
    makeApp('a3', 'resume_sent', ['contacted', 'resume_sent']),
    makeApp('a4', 'interviewing', ['contacted', 'resume_sent', 'interviewing']),
    makeApp('a5', 'offer', ['contacted', 'resume_sent', 'interviewing', 'offer']),
    makeApp('a6', 'rejected', ['contacted', 'rejected'])
  ];
  const funnel = computeFunnel(apps);
  assert.equal(funnel.length, 6);
  assert.deepEqual(
    funnel.map((item) => item.stage),
    ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer', 'rejected']
  );
  const byStage = Object.fromEntries(funnel.map((item) => [item.stage, item]));
  assert.deepEqual(
    funnel.map((item) => [item.stage, item.ever, item.current]),
    [
      ['todo', 6, 1],
      ['contacted', 5, 1],
      ['resume_sent', 3, 1],
      ['interviewing', 2, 1],
      ['offer', 1, 1],
      ['rejected', 1, 1]
    ]
  );
  assert.equal(byStage.todo.label, '待投递');
  assert.equal(byStage.offer.label, '已获 Offer');
  assert.equal(byStage.rejected.label, '未通过');
  assert.ok(hasReached(apps[4], 'interviewing'));
  assert.ok(hasReached(apps[4], 'resume_sent'));
  assert.ok(!hasReached(apps[3], 'offer'));

  const empty = computeFunnel([]);
  assert.equal(empty.length, 6);
  assert.ok(empty.every((item) => item.ever === 0 && item.current === 0));
});

test('computeFunnel 撤销再推进、rejected 后重新推进不重复累计', () => {
  // a1：todo -> contacted -> resume_sent -> interviewing -> 撤销回 contacted -> 再记录面试
  const a1 = makeApp('a1', 'interviewing', ['contacted', 'resume_sent', 'interviewing', 'contacted', 'interviewing']);
  // a2：offer -> rejected -> 重新推进到 offer
  const a2 = makeApp('a2', 'offer', ['contacted', 'resume_sent', 'interviewing', 'offer', 'rejected', 'offer']);
  const funnel = computeFunnel([a1, a2]);
  const byStage = Object.fromEntries(funnel.map((item) => [item.stage, item]));
  assert.equal(byStage.todo.ever, 2);
  assert.equal(byStage.contacted.ever, 2);
  assert.equal(byStage.resume_sent.ever, 2);
  assert.equal(byStage.interviewing.ever, 2, '同一申请重复进入 interviewing 只累计一次');
  assert.equal(byStage.interviewing.current, 1);
  assert.equal(byStage.offer.ever, 1);
  assert.equal(byStage.offer.current, 1);
  assert.equal(byStage.rejected.ever, 0);
  assert.equal(byStage.rejected.current, 0);
});

// ------------------------- buildAnalytics -------------------------

const ANALYTICS_JOBS = [
  {
    id: 'job_1',
    title: '前端开发工程师',
    company: '星河科技',
    parsed: { skills: ['React', 'TypeScript'], keywords: ['前端开发'], responsibilities: [], requirements: [] },
    greeting: { text: '您好，我是小林', tips: [], updatedAt: '2026-01-02T00:00:00.000Z' }
  },
  {
    id: 'job_2',
    title: '数据分析师',
    company: '云帆数据',
    parsed: { skills: [], keywords: ['数据分析'], responsibilities: [], requirements: [] },
    greeting: { text: '', tips: [], updatedAt: '' }
  },
  {
    id: 'job_3',
    title: '产品经理',
    company: '橘子科技',
    parsed: { skills: [], keywords: [], responsibilities: [], requirements: [] },
    greeting: { text: '', tips: [], updatedAt: '' }
  },
  {
    id: 'job_4',
    title: '运营专员',
    company: '青柠文化',
    parsed: { skills: ['内容运营'], keywords: [], responsibilities: [], requirements: [] },
    greeting: { text: '您好，想了解运营岗位', tips: [], updatedAt: '2026-01-03T00:00:00.000Z' }
  }
];

const ANALYTICS_APPS = [
  makeApp('app_1', 'interviewing', ['contacted', 'resume_sent', 'interviewing']),
  makeApp('app_2', 'offer', ['contacted', 'resume_sent', 'interviewing', 'offer']),
  makeApp('app_3', 'rejected', ['contacted', 'rejected'])
].map((app, index) => ({
  ...app,
  jobId: ['job_1', 'job_2', 'job_3'][index],
  resumeId: index < 2 ? 'res_1' : null,
  resumeSnapshot:
    index < 2
      ? {
          resumeId: 'res_1',
          name: '主简历',
          content: { basic: { name: '小林' }, skills: ['React'], items: [] },
          lockedAt: '2026-01-02T00:00:00.000Z'
        }
      : null
}));

const ANALYTICS_INTERVIEWS = [
  {
    id: 'itv_1',
    status: 'completed',
    endedAt: '2026-01-10T10:00:00.000Z',
    report: {
      overallScore: 70,
      dimensions: { content: 70, structure: 60, evidence: 50, depth: 80, clarity: 90 },
      weaknesses: ['案例缺少量化', '表达太快']
    }
  },
  {
    id: 'itv_2',
    status: 'completed',
    endedAt: '2026-01-03T09:00:00.000Z',
    report: {
      overallScore: 60,
      dimensions: { content: 60, structure: 70, evidence: 40, depth: 60, clarity: 80 },
      weaknesses: ['案例缺少量化']
    }
  },
  {
    id: 'itv_3',
    status: 'completed',
    endedAt: '2026-01-17T09:00:00.000Z',
    report: {
      overallScore: 85,
      dimensions: { content: 80, structure: 80, evidence: 70, depth: 90, clarity: 90 },
      weaknesses: ['项目背景太长', '案例缺少量化', '深度不足', '紧张', '语速偏快', '多余项']
    }
  },
  {
    id: 'itv_4',
    status: 'in_progress',
    endedAt: null,
    report: null
  }
];

test('buildAnalytics 空数据返回完整结构且 weekly 为 limited', async () => {
  let called = 0;
  const ai = {
    chat: async () => {
      called += 1;
      return { summary: 'should not be called', suggestions: [] };
    }
  };
  const result = await buildAnalytics({ applications: [], jobs: [], interviews: [], reviews: [], resumes: [], ai });
  assert.equal(called, 0, '样本不足时不应调用 AI');
  assert.equal(result.funnel.length, 6);
  assert.ok(result.funnel.every((item) => item.ever === 0 && item.current === 0));
  assert.deepEqual(result.totals, { jobs: 0, applications: 0, sent: 0, interviews: 0, offers: 0 });
  assert.deepEqual(result.directions, []);
  assert.deepEqual(result.resumeVersions, []);
  assert.deepEqual(result.greetings, []);
  assert.equal(result.interview.count, 0);
  assert.deepEqual(result.interview.avgByDimension, { content: 0, structure: 0, evidence: 0, depth: 0, clarity: 0 });
  assert.deepEqual(result.interview.trend, []);
  assert.deepEqual(result.interview.weakTopics, []);
  assert.equal(result.weekly.limited, true);
  assert.equal(result.weekly.sampleSize, 0);
  assert.ok(result.weekly.summary.includes('样本不足'));
  assert.ok(result.weekly.summary.includes('不构成确定结论'));
  assert.ok(Array.isArray(result.weekly.suggestions) && result.weekly.suggestions.length >= 2);
  assert.deepEqual(result.sample, { applications: 0, interviews: 0, jobs: 0 });
});

test('buildAnalytics 样本 <3 时 limited=true 且不调用 AI，summary 明确提示', async () => {
  let called = 0;
  const ai = {
    chat: async () => {
      called += 1;
      throw new Error('AI 不应被调用');
    }
  };
  const result = await buildAnalytics({
    applications: ANALYTICS_APPS.slice(0, 2),
    jobs: ANALYTICS_JOBS.slice(0, 2),
    interviews: [],
    reviews: [],
    resumes: [],
    ai
  });
  assert.equal(called, 0);
  assert.equal(result.weekly.limited, true);
  assert.equal(result.weekly.sampleSize, 2);
  assert.ok(result.weekly.summary.includes('样本不足'));
  assert.ok(result.weekly.summary.includes('仅基于 2 条记录'));
  assert.ok(result.weekly.summary.includes('不构成确定结论'));
  assert.ok(result.weekly.suggestions.length >= 2);
  assert.equal(result.sample.applications, 2);
});

test('buildAnalytics 完整统计：totals / directions / resumeVersions / greetings / interview / weekly', async () => {
  const calls = [];
  const ai = mockAI(calls);
  const resumes = [
    { id: 'res_1', name: '主简历', content: { basic: { name: '小林' }, skills: ['React'], items: [] } }
  ];
  const result = await buildAnalytics({
    applications: ANALYTICS_APPS,
    jobs: ANALYTICS_JOBS,
    interviews: ANALYTICS_INTERVIEWS,
    reviews: [],
    resumes,
    ai
  });

  // totals
  assert.deepEqual(result.totals, { jobs: 4, applications: 3, sent: 2, interviews: 2, offers: 1 });
  assert.deepEqual(result.sample, { applications: 3, interviews: 3, jobs: 4 });

  // funnel
  const funnelByStage = Object.fromEntries(result.funnel.map((item) => [item.stage, item]));
  assert.equal(funnelByStage.todo.ever, 3);
  assert.equal(funnelByStage.contacted.ever, 3);
  assert.equal(funnelByStage.resume_sent.ever, 2);
  assert.equal(funnelByStage.interviewing.ever, 2);
  assert.equal(funnelByStage.offer.ever, 1);
  assert.equal(funnelByStage.rejected.ever, 1);
  assert.equal(funnelByStage.rejected.current, 1);
  assert.equal(funnelByStage.interviewing.current, 1);
  assert.equal(funnelByStage.offer.current, 1);
  assert.equal(funnelByStage.todo.current, 0);

  // directions: skills[0] -> keywords[0] -> 其他
  const dirReact = result.directions.find((item) => item.key === 'React');
  assert.deepEqual(dirReact, { key: 'React', label: 'React', count: 1, interviewCount: 1, interviewRate: 100 });
  const dirData = result.directions.find((item) => item.key === '数据分析');
  assert.deepEqual(dirData, { key: '数据分析', label: '数据分析', count: 1, interviewCount: 1, interviewRate: 100 });
  const dirOther = result.directions.find((item) => item.key === '其他');
  assert.deepEqual(dirOther, { key: '其他', label: '其他', count: 1, interviewCount: 0, interviewRate: 0 });
  assert.equal(result.directions.length, 3);

  // resumeVersions
  assert.equal(result.resumeVersions.length, 1);
  assert.deepEqual(result.resumeVersions[0], {
    resumeId: 'res_1',
    name: '主简历',
    sentCount: 2,
    interviewCount: 2,
    interviewRate: 100
  });

  // greetings
  assert.equal(result.greetings.length, 4);
  const greet1 = result.greetings.find((item) => item.jobId === 'job_1');
  assert.deepEqual(greet1, {
    jobId: 'job_1',
    company: '星河科技',
    title: '前端开发工程师',
    stage: 'interviewing',
    hasGreeting: true,
    replied: true
  });
  const greet3 = result.greetings.find((item) => item.jobId === 'job_3');
  assert.equal(greet3.stage, 'rejected');
  assert.equal(greet3.replied, true, 'rejected 前有 contacted 事件应视为已回复');
  assert.equal(greet3.hasGreeting, false);
  const greet4 = result.greetings.find((item) => item.jobId === 'job_4');
  assert.equal(greet4.hasGreeting, true);
  assert.equal(greet4.replied, false, '无投递记录的岗位 replied 应为 false');
  assert.equal(greet4.stage, '');

  // interview
  assert.equal(result.interview.count, 3);
  assert.equal(result.interview.avgByDimension.content, 70);
  assert.equal(result.interview.avgByDimension.structure, 70);
  assert.equal(result.interview.avgByDimension.evidence, 53.3);
  assert.equal(result.interview.avgByDimension.depth, 76.7);
  assert.equal(result.interview.avgByDimension.clarity, 86.7);
  assert.deepEqual(result.interview.trend, [
    { date: '2026-01-03', score: 60 },
    { date: '2026-01-10', score: 70 },
    { date: '2026-01-17', score: 85 }
  ]);
  assert.equal(result.interview.weakTopics.length, 5);
  assert.deepEqual(result.interview.weakTopics[0], { topic: '案例缺少量化', count: 3 });
  assert.deepEqual(
    result.interview.weakTopics.slice(1).map((item) => item.topic),
    ['表达太快', '项目背景太长', '深度不足', '紧张']
  );

  // weekly via AI
  assert.equal(calls.length, 1);
  assert.equal(calls[0].task, 'analytics.weekly');
  assert.ok(calls[0].system.includes('不得编造'));
  assert.ok(calls[0].payload.stats.totals);
  assert.equal(result.weekly.limited, false);
  assert.equal(result.weekly.sampleSize, 3);
  assert.equal(typeof result.weekly.summary, 'string');
  assert.ok(result.weekly.summary.length > 10);
  assert.ok(Array.isArray(result.weekly.suggestions));
  assert.ok(result.weekly.suggestions.length >= 2 && result.weekly.suggestions.length <= 4);
});

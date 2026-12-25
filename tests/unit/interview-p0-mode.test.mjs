import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ATTEMPT_MODES,
  ATTEMPT_MODE_LABELS,
  INTERVIEW_MODES,
  INTERVIEW_MODE_LABELS,
  PRACTICE_SCOPES,
  isAttemptMode,
  isInterviewMode
} from '../../packages/shared/model.mjs';
import {
  normalizeInterviewMode,
  normalizePracticeInput,
  normalizeAttemptMode,
  escalateAttemptMode,
  resolveModeSnapshot,
  modeForRetry,
  isPracticeInterview,
  splitRealPractice,
  filterRealInterviews,
  buildRetryScopeKey,
  snapshotContentHash
} from '../../packages/interview/p0-mode.mjs';

const RESUME_V3 = {
  id: 'res_v3',
  name: '投递版 V3',
  content: {
    basic: { name: '测试候选人', title: '产品经理' },
    skills: ['用户研究', '数据分析'],
    items: [{ id: 'item_v3', type: 'project', title: 'V3 项目', bullets: ['V3 独有内容'] }]
  }
};

const RESUME_V5 = {
  id: 'res_v5',
  name: '练习版 V5',
  content: {
    basic: { name: '测试候选人', title: '产品经理' },
    skills: ['用户研究', '数据分析', 'AI 产品'],
    items: [{ id: 'item_v5', type: 'project', title: 'V5 新项目', bullets: ['V5 独有内容'] }]
  }
};

const APP_SNAPSHOT_V3 = {
  resumeId: 'res_v3',
  name: '投递版 V3',
  content: RESUME_V3.content,
  lockedAt: '2026-12-20T10:00:00.000Z'
};

const PROFILE = {
  basic: { name: '测试候选人', title: '产品经理' },
  skills: ['需求分析'],
  items: []
};

function baseArgs(overrides = {}) {
  return {
    jobs: [{ id: 'job_a', title: 'AI 产品经理', company: '星河科技' }],
    resumes: [RESUME_V3, RESUME_V5],
    applications: [
      {
        id: 'app_a',
        jobId: 'job_a',
        stage: 'resume_sent',
        resumeId: 'res_v3',
        resumeSnapshot: APP_SNAPSHOT_V3,
        updatedAt: '2026-12-21T10:00:00.000Z'
      }
    ],
    interviews: [
      {
        id: 'itv_base',
        jobId: 'job_a',
        resumeSnapshot: APP_SNAPSHOT_V3
      }
    ],
    profile: PROFILE,
    at: '2026-12-25T00:00:00.000Z',
    ...overrides
  };
}

test('共享契约 S0：模式/尝试模式常量与校验函数可用', () => {
  assert.deepEqual(INTERVIEW_MODES, ['real', 'practice']);
  assert.deepEqual(ATTEMPT_MODES, ['independent', 'hinted', 'after_example']);
  assert.deepEqual(PRACTICE_SCOPES, ['full', 'single_ability']);
  assert.equal(INTERVIEW_MODE_LABELS.practice, '专项训练');
  assert.equal(ATTEMPT_MODE_LABELS.after_example, '看示范后作答');
  assert.equal(isInterviewMode('practice'), true);
  assert.equal(isInterviewMode('mock'), false);
  assert.equal(isAttemptMode('hinted'), true);
  assert.equal(isAttemptMode('assisted'), false);
});

test('normalizeInterviewMode：缺省 real，非法抛 INVALID_MODE 400', () => {
  assert.equal(normalizeInterviewMode(undefined), 'real');
  assert.equal(normalizeInterviewMode(null), 'real');
  assert.equal(normalizeInterviewMode(''), 'real');
  assert.equal(normalizeInterviewMode('  '), 'real');
  assert.equal(normalizeInterviewMode('real'), 'real');
  assert.equal(normalizeInterviewMode('practice'), 'practice');
  assert.equal(normalizeInterviewMode(' PRACTICE '), 'practice');
  for (const bad of ['mock', 'drill', 'assisted', 123, {}]) {
    assert.throws(
      () => normalizeInterviewMode(bad),
      (err) => err && err.status === 400 && err.code === 'INVALID_MODE',
      `非法模式 ${String(bad)} 应被拒绝`
    );
  }
});

test('normalizePracticeInput：缺省 full；single_ability 必须提供能力项', () => {
  assert.deepEqual(normalizePracticeInput(undefined), {
    scope: 'full',
    ability: '',
    baseInterviewId: null,
    baseQuestionId: null
  });
  assert.deepEqual(normalizePracticeInput({}), {
    scope: 'full',
    ability: '',
    baseInterviewId: null,
    baseQuestionId: null
  });
  assert.deepEqual(
    normalizePracticeInput({ scope: 'single_ability', ability: ' 评估设计 ', baseInterviewId: 'itv_1', baseQuestionId: 'q_1' }),
    { scope: 'single_ability', ability: '评估设计', baseInterviewId: 'itv_1', baseQuestionId: 'q_1' }
  );
  for (const bad of [
    { scope: 'single_ability' },
    { scope: 'single_ability', ability: '   ' },
    { scope: 'weird' },
    'single_ability'
  ]) {
    assert.throws(
      () => normalizePracticeInput(bad),
      (err) => err && err.status === 400 && err.code === 'INVALID_PRACTICE_SCOPE'
    );
  }
});

test('normalizeAttemptMode / escalateAttemptMode：只升不降', () => {
  assert.equal(normalizeAttemptMode(undefined), 'independent');
  assert.equal(normalizeAttemptMode(''), 'independent');
  assert.equal(normalizeAttemptMode('independent'), 'independent');
  assert.equal(normalizeAttemptMode('hinted'), 'hinted');
  assert.equal(normalizeAttemptMode('after_example'), 'after_example');
  assert.throws(
    () => normalizeAttemptMode('coached'),
    (err) => err && err.status === 400 && err.code === 'INVALID_ATTEMPT_MODE'
  );

  assert.equal(escalateAttemptMode('independent', 'hint'), 'hinted');
  assert.equal(escalateAttemptMode('hinted', 'hint'), 'hinted');
  assert.equal(escalateAttemptMode('hinted', 'example'), 'after_example');
  assert.equal(escalateAttemptMode('after_example', 'hint'), 'after_example');
  assert.equal(escalateAttemptMode('after_example', 'example'), 'after_example');
  assert.equal(escalateAttemptMode('independent', 'example'), 'after_example');
  assert.equal(escalateAttemptMode('independent', 'unknown'), 'independent');
  assert.equal(escalateAttemptMode(undefined, 'hint'), 'hinted');
});

test('resolveModeSnapshot real：投递快照优先、深拷贝、不回写应用对象', () => {
  const applications = [
    {
      id: 'app_old',
      jobId: 'job_a',
      resumeSnapshot: { ...APP_SNAPSHOT_V3, name: '旧投递快照' },
      updatedAt: '2026-12-01T00:00:00.000Z'
    },
    {
      id: 'app_new',
      jobId: 'job_a',
      resumeSnapshot: APP_SNAPSHOT_V3,
      updatedAt: '2026-12-21T10:00:00.000Z'
    },
    {
      id: 'app_no_snap',
      jobId: 'job_a',
      resumeSnapshot: null,
      updatedAt: '2026-12-22T10:00:00.000Z'
    }
  ];
  const before = JSON.stringify(applications);
  const result = resolveModeSnapshot(
    baseArgs({
      mode: 'real',
      jobId: 'job_a',
      resumeId: 'res_v5',
      applications
    })
  );
  assert.equal(result.mode, 'real');
  assert.equal(result.snapshotRef.source, 'application');
  assert.equal(result.snapshotRef.applicationId, 'app_new');
  assert.equal(result.snapshotRef.name, '投递版 V3');
  assert.equal(result.sourceApplicationId, 'app_new');
  assert.equal(result.practice, null);
  assert.equal(result.snapshot.resumeId, 'res_v3');
  assert.equal(result.snapshot.content.items[0].title, 'V3 项目');
  // 即使显式传了别的 resumeId，real 模式仍使用投递快照
  assert.equal(result.snapshot.name, '投递版 V3');
  assert.equal(JSON.stringify(applications), before, 'resolveModeSnapshot 不得修改传入数据');
  // 返回快照必须是深拷贝
  result.snapshot.content.items[0].title = '被修改';
  assert.equal(applications[1].resumeSnapshot.content.items[0].title, 'V3 项目');
});

test('resolveModeSnapshot real：无投递快照时用指定简历，再回退 profile；简历缺失 404', () => {
  const byResume = resolveModeSnapshot(
    baseArgs({
      mode: 'real',
      jobId: 'job_b',
      resumeId: 'res_v3',
      applications: []
    })
  );
  assert.equal(byResume.snapshotRef.source, 'resume');
  assert.equal(byResume.snapshotRef.resumeId, 'res_v3');
  assert.equal(byResume.snapshot.resumeId, 'res_v3');
  assert.equal(byResume.sourceApplicationId, null);

  const byProfile = resolveModeSnapshot(
    baseArgs({
      mode: undefined,
      jobId: 'job_b',
      resumeId: null,
      applications: []
    })
  );
  assert.equal(byProfile.mode, 'real');
  assert.equal(byProfile.snapshotRef.source, 'profile');
  assert.equal(byProfile.snapshot.resumeId, null);
  assert.equal(byProfile.snapshot.name, '个人经历库');
  assert.equal(byProfile.snapshot.content.basic.name, '测试候选人');

  assert.throws(
    () =>
      resolveModeSnapshot(
        baseArgs({
          mode: 'real',
          jobId: 'job_b',
          resumeId: 'res_missing',
          applications: []
        })
      ),
    (err) => err && err.status === 404 && err.code === 'RESUME_NOT_FOUND'
  );
});

test('resolveModeSnapshot practice：可选其他简历版本且不读投递快照；支持 baseInterview 与 profile 回退', () => {
  const args = baseArgs({ mode: 'practice', jobId: 'job_a' });
  // 显式选 V5 练习：即使岗位投递快照是 V3，也使用 V5；不返回投递来源
  const explicit = resolveModeSnapshot({
    ...args,
    resumeId: 'res_v5',
    practice: { scope: 'single_ability', ability: '评估设计' }
  });
  assert.equal(explicit.mode, 'practice');
  assert.equal(explicit.snapshotRef.source, 'resume');
  assert.equal(explicit.snapshot.resumeId, 'res_v5');
  assert.equal(explicit.snapshot.content.items[0].title, 'V5 新项目');
  assert.equal(explicit.sourceApplicationId, null);
  assert.equal(explicit.practice.scope, 'single_ability');
  assert.equal(explicit.practice.ability, '评估设计');
  // 原始应用与简历对象不可被污染
  assert.equal(args.applications[0].resumeSnapshot.content.items[0].title, 'V3 项目');
  assert.equal(args.resumes[1].content.items[0].title, 'V5 新项目');

  // 未指定简历时使用 baseInterviewId 的会话快照（而非岗位投递快照）
  const baseInterview = resolveModeSnapshot({
    ...args,
    resumes: [],
    practice: { scope: 'single_ability', ability: '经历复盘', baseInterviewId: 'itv_base' }
  });
  assert.equal(baseInterview.snapshotRef.source, 'interview');
  assert.equal(baseInterview.snapshot.resumeId, 'res_v3');

  // 全都没有时回退当前 profile，不读取投递快照
  const byProfile = resolveModeSnapshot({
    ...args,
    resumes: [],
    interviews: [],
    practice: { scope: 'full' }
  });
  assert.equal(byProfile.snapshotRef.source, 'profile');
  assert.equal(byProfile.snapshot.name, '个人经历库');
  assert.equal(byProfile.snapshot.content.basic.name, '测试候选人');

  // practice 显式 resumeId 缺失 404
  assert.throws(
    () => resolveModeSnapshot({ ...args, resumeId: 'res_missing' }),
    (err) => err && err.status === 404 && err.code === 'RESUME_NOT_FOUND'
  );
  // practice 单一能力缺 ability 抛 INVALID_PRACTICE_SCOPE
  assert.throws(
    () => resolveModeSnapshot({ ...args, practice: { scope: 'single_ability' } }),
    (err) => err && err.status === 400 && err.code === 'INVALID_PRACTICE_SCOPE'
  );
});

test('模式判定与真实/练习分组：旧数据无 mode 视为 real', () => {
  assert.equal(modeForRetry(), 'practice');
  assert.equal(isPracticeInterview({ mode: 'practice' }), true);
  assert.equal(isPracticeInterview({ mode: 'real' }), false);
  assert.equal(isPracticeInterview({ id: 'itv_legacy' }), false);
  assert.equal(isPracticeInterview(null), false);

  const legacy = { id: 'itv_legacy', status: 'completed' };
  const real = { id: 'itv_real', mode: 'real', status: 'completed' };
  const practice = { id: 'itv_practice', mode: 'practice', status: 'completed' };
  const split = splitRealPractice([legacy, real, practice, null, 'bad']);
  assert.deepEqual(split.real.map((x) => x.id), ['itv_legacy', 'itv_real']);
  assert.deepEqual(split.practice.map((x) => x.id), ['itv_practice']);
  assert.deepEqual(filterRealInterviews([legacy, real, practice]).map((x) => x.id), ['itv_legacy', 'itv_real']);
});

test('buildRetryScopeKey：跨岗位同名题、不同简历版本互不串写', () => {
  const question = { id: 'q_same', text: '请做一下自我介绍' };
  const snapV3a = { resumeId: 'res_v3', name: '投递版 V3', content: RESUME_V3.content, lockedAt: '2026-12-20T10:00:00.000Z' };
  const snapV3b = { ...snapV3a, lockedAt: '2026-12-24T10:00:00.000Z' };
  const snapV5 = { resumeId: 'res_v5', name: '练习版 V5', content: RESUME_V5.content, lockedAt: '2026-12-20T10:00:00.000Z' };

  const k1 = buildRetryScopeKey({ jobId: 'job_a', resumeSnapshot: snapV3a, question });
  const k2 = buildRetryScopeKey({ jobId: 'job_a', resumeSnapshot: snapV3b, question });
  const kJobB = buildRetryScopeKey({ jobId: 'job_b', resumeSnapshot: snapV3a, question });
  const kResumeV5 = buildRetryScopeKey({ jobId: 'job_a', resumeSnapshot: snapV5, question });
  assert.equal(k1, k2, '同岗位同版本同题应共享同一隔离键（不受 lockedAt 抖动影响）');
  assert.notEqual(k1, kJobB, '跨岗位同名题必须隔离');
  assert.notEqual(k1, kResumeV5, '同岗位不同简历版本必须隔离');
  assert.ok(k1.startsWith('job_a|'));
  assert.ok(k1.endsWith('|q_same'));
  assert.equal(snapshotContentHash(snapV3a), snapshotContentHash(snapV3b));
  assert.notEqual(snapshotContentHash(snapV3a), snapshotContentHash(snapV5));
});

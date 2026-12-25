import test from 'node:test';
import assert from 'node:assert/strict';

import { handlers } from '../../packages/ai/mock/index.mjs';
import {
  emptyMemory,
  normalizeMemory,
  splitSentences,
  shouldCompressMemory,
  validateMemoryBatch,
  mergeMemory,
  updateMemory,
  summarizeMemoryForPrompt,
  historyMaterials,
  compressMemory,
  extractNewInfo,
  MEMORY_PROMPT_NOTE,
} from '../../packages/interview/p0-memory.mjs';

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function mockAI() {
  const calls = [];
  return {
    calls,
    getStatus: () => ({ mode: 'mock', hasKey: false }),
    chat: async ({ task, payload, system, user }) => {
      calls.push({ task, payload: clone(payload), system, user });
      const handler = handlers[task];
      assert.equal(typeof handler, 'function', `缺少 mock handler: ${task}`);
      return clone(handler(clone(payload)));
    },
  };
}

const ANSWER_B =
  '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。具体技术细节我记不太清了，反正体验提升挺明显的。';
const ANSWER_C =
  '上份实习我负责 AI 客服知识库问答改版。原来每次全量检索 12 篇文档，Top1 命中率 58%；我先按高频问题分 5 类做意图识别，只召回 3 篇，并保留人工转接兜底；上线两周，Top1 命中率 58%→76%，人工转接率 31%→22%，日咨询约 2000 次；代价是长尾问题命中率降了约 3 个百分点，所以保留人工入口。';
const ANSWER_E =
  '我负责过一个 AI 客服项目，做了很多优化，效果很好，用户反馈也不错，领导很认可。';

test('p0-memory：emptyMemory 与 normalizeMemory 兼容旧/缺省/坏结构与 24 条上限', () => {
  const empty = emptyMemory();
  assert.deepEqual(empty, {
    version: 1,
    through: 0,
    items: [],
    answeredPoints: [],
    weakSpots: [],
    usedExperiences: [],
    updatedAt: null,
  });
  assert.deepEqual(normalizeMemory(null), empty);
  assert.deepEqual(normalizeMemory(undefined), empty);
  assert.deepEqual(normalizeMemory('bad'), empty);
  assert.deepEqual(normalizeMemory([]), empty);

  // 旧版 jobflow-kit 记忆形态：{through, items:[{n,kind,topic,fact,note,quotes}]}
  const old = normalizeMemory({
    through: 2,
    items: [
      { n: 2, kind: '更正', topic: '数据', fact: '分母是 150 份', note: '口径', quotes: ['一致率的分母是 150 份'] },
      { n: 1, kind: '乱写', fact: '' },
      null,
    ],
  });
  assert.equal(old.through, 2);
  assert.equal(old.items.length, 1);
  assert.equal(old.items[0].kind, '更正');
  assert.equal(old.items[0].fact, '分母是 150 份');
  assert.deepEqual(old.items[0].quotes, ['一致率的分母是 150 份']);

  const many = [];
  for (let i = 1; i <= 30; i += 1) {
    many.push({ n: i, kind: '自述', topic: '项目', fact: `第 ${i} 条事实`, quotes: [`第 ${i} 句`] });
  }
  const capped = normalizeMemory({ through: 30, items: many });
  assert.equal(capped.items.length, 24);
  assert.equal(capped.items[0].n, 7, '超过上限时保留最近 24 条');
  assert.equal(capped.items[23].n, 30);

  const withDetails = normalizeMemory({
    through: 1,
    items: [{ n: 1, kind: '自述', fact: '事实', quotes: ['原句'], at: '2026-12-25T00:00:00.000Z' }],
    answeredPoints: [{ text: '要点', questionId: 'q1', quote: '原句', at: 't' }, { text: '' }],
    weakSpots: [{ text: '缺少指标', dimension: 'evidence', questionId: 'q1', evidenceQuote: '原句', at: 't' }],
    usedExperiences: [{ name: 'AI 客服改版', org: '星河科技', role: '产品', questionId: 'q1', quote: '原句', at: 't' }],
    updatedAt: '2026-12-25T00:00:00.000Z',
  });
  assert.equal(withDetails.answeredPoints.length, 1);
  assert.equal(withDetails.weakSpots[0].dimension, 'evidence');
  assert.equal(withDetails.usedExperiences[0].name, 'AI 客服改版');
  assert.equal(withDetails.updatedAt, '2026-12-25T00:00:00.000Z');
});

test('p0-memory：splitSentences 按中文标点切分并保留非空句', () => {
  const lines = splitSentences(ANSWER_C);
  assert.ok(lines.length >= 4);
  assert.ok(lines.some((l) => l.includes('Top1 命中率 58%→76%')));
  assert.deepEqual(splitSentences(''), []);
  assert.deepEqual(splitSentences('   '), []);
  assert.deepEqual(splitSentences('只有一句'), ['只有一句']);
});

test('p0-memory：shouldCompressMemory 轮数/字数阈值与 through 推进', () => {
  const longAnswer = '我负责项目并推动落地。'.repeat(100); // 1000 字
  const longRounds = Array.from({ length: 5 }, (_, i) => ({
    n: i + 1,
    question: `第 ${i + 1} 题`,
    answer: longAnswer,
  }));
  assert.equal(shouldCompressMemory({ rounds: longRounds.slice(0, 4), memory: emptyMemory() }), false, '≤4 轮不压缩');
  const shortRounds = Array.from({ length: 5 }, (_, i) => ({
    n: i + 1,
    question: `第 ${i + 1} 题`,
    answer: '回答很短。',
  }));
  assert.equal(shouldCompressMemory({ rounds: shortRounds, memory: emptyMemory() }), false, '≤4000 字不压缩');
  assert.equal(shouldCompressMemory({ rounds: longRounds, memory: emptyMemory() }), true);
  assert.equal(
    shouldCompressMemory({ rounds: longRounds, memory: { through: 1, items: [] } }),
    false,
    'compressibleEnd=1 已被 through 覆盖'
  );
  assert.equal(
    shouldCompressMemory({ rounds: longRounds, memory: { through: 0, items: [] }, options: { minRounds: 3, charThreshold: 100, keepRecent: 1 } }),
    true
  );
  // 严格大于阈值
  const exact = Array.from({ length: 5 }, (_, i) => ({ n: i + 1, question: '', answer: '一'.repeat(800) }));
  assert.equal(shouldCompressMemory({ rounds: exact, memory: emptyMemory() }), false);
  const over = Array.from({ length: 5 }, (_, i) => ({ n: i + 1, question: '', answer: '一'.repeat(801) }));
  assert.equal(shouldCompressMemory({ rounds: over, memory: emptyMemory() }), true);
  // 跳过的轮次不计入
  const withSkip = longRounds.map((r, i) => (i === 0 ? { ...r, skipped: true } : r));
  assert.equal(shouldCompressMemory({ rounds: withSkip, memory: emptyMemory() }), false);
});

test('p0-memory：validateMemoryBatch 严格校验逐轮一条/kind/refs 越界/原句映射', () => {
  const rounds = [
    { n: 1, topic: '项目', question: 'Q1', answer: ANSWER_B },
    { n: 2, topic: '项目', question: 'Q2', answer: ANSWER_C },
  ];
  const rows = [
    { n: 1, kind: '自述', fact: '负责 AI 客服项目并做了优化', note: '待补指标', refs: [1], quotes: ['模型自由写的引文应被忽略'] },
    { n: 2, kind: '自述', fact: 'Top1 命中率 58%→76%', note: '分母待核实', refs: [2, 1] },
  ];
  const ok = validateMemoryBatch({ rounds, batch: rows });
  assert.equal(ok.ok, true);
  assert.equal(ok.items.length, 2);
  assert.equal(ok.items[0].quotes[0], splitSentences(ANSWER_B)[0]);
  assert.equal(ok.items[1].quotes[0], splitSentences(ANSWER_C)[1]);
  assert.equal(ok.items[1].quotes[1], splitSentences(ANSWER_C)[0]);

  const fewer = validateMemoryBatch({ rounds, batch: rows.slice(0, 1) });
  assert.equal(fewer.ok, false);
  assert.equal(fewer.items.length, 0);
  assert.ok(fewer.errors.some((e) => /数量不一致/.test(e)));

  const badKind = validateMemoryBatch({
    rounds,
    batch: [{ ...rows[0], kind: '乱写' }, rows[1]],
  });
  assert.equal(badKind.ok, false);
  assert.ok(badKind.errors.some((e) => /kind/.test(e)));

  const outOfRange = validateMemoryBatch({
    rounds,
    batch: [{ ...rows[0], refs: [99] }, rows[1]],
  });
  assert.equal(outOfRange.ok, false);
  assert.ok(outOfRange.errors.some((e) => /refs 越界/.test(e)));

  const noRefs = validateMemoryBatch({
    rounds,
    batch: [{ ...rows[0], refs: [] }, rows[1]],
  });
  assert.equal(noRefs.ok, false);

  const missingRow = validateMemoryBatch({
    rounds,
    batch: [{ ...rows[0], n: 2 }, rows[1]],
  });
  assert.equal(missingRow.ok, false);
  assert.ok(missingRow.errors.some((e) => /重复|缺少/.test(e)));

  const emptyFact = validateMemoryBatch({
    rounds,
    batch: [{ ...rows[0], fact: '  ' }, rows[1]],
  });
  assert.equal(emptyFact.ok, false);
});

test('p0-memory：mergeMemory 去重/上限 24/按实际连续轮次推进 through 不跳轮', () => {
  const items12 = [
    { n: 1, kind: '自述', fact: '事实一', quotes: ['句一'] },
    { n: 2, kind: '自述', fact: '事实二', quotes: ['句二'] },
  ];
  const merged = mergeMemory(emptyMemory(), items12, 2, '2026-12-25T00:00:00.000Z');
  assert.equal(merged.through, 2);
  assert.equal(merged.items.length, 2);
  assert.equal(merged.updatedAt, '2026-12-25T00:00:00.000Z');

  const again = mergeMemory(merged, items12, 2, '2026-12-25T00:01:00.000Z');
  assert.equal(again.items.length, 2, '重复条目去重');

  // 返回 n=4 但缺 n=3：不得把 through 推进到 4（不跳轮）
  const gap = mergeMemory(merged, [{ n: 4, kind: '自述', fact: '事实四', quotes: ['句四'] }], 4);
  assert.equal(gap.through, 2);
  assert.equal(gap.items.length, 3);

  // 补上 n=3 后，连续覆盖到 4，即使调用方传入更大的 through=10 也只推进到实际覆盖 4
  const filled = mergeMemory(gap, [{ n: 3, kind: '自述', fact: '事实三', quotes: ['句三'] }], 10);
  assert.equal(filled.through, 4);

  const many = [];
  for (let i = 1; i <= 30; i += 1) {
    many.push({ n: i, kind: '自述', fact: `事实 ${i}`, quotes: [`句 ${i}`] });
  }
  const capped = mergeMemory(emptyMemory(), many, 30);
  assert.equal(capped.items.length, 24);
  assert.equal(capped.items[0].n, 7);
  assert.equal(capped.through, 30);
});

test('p0-memory：updateMemory 增量记录已答要点/短板/已引用经历且幂等；无效/未评分不记录', () => {
  const resumeSnapshot = {
    resumeId: 'res_ai_v3',
    name: '投递版 V3',
    content: {
      items: [
        { id: 'item_1', title: 'AI 客服知识库问答改版', org: '星河科技', role: '产品实习生' },
        { id: 'item_2', title: '另一个项目', org: '其他公司', role: '开发' },
      ],
    },
  };
  const question = { id: 'q_1', text: '讲一个 AI 产品项目', kind: 'resume' };
  const evaluation = {
    status: 'scored',
    score: 82,
    dimensions: { content: 85, structure: 80, evidence: 88, depth: 50, clarity: 76 },
    evidence: [{ quote: 'Top1 命中率 58%→76%', start: 10, end: 25 }],
    quote: { text: 'Top1 命中率 58%→76%', start: 10, end: 25 },
    quotedPhrase: 'Top1 命中率 58%→76%',
    improvements: ['补充个人贡献说明', '补充基线口径'],
  };
  const at = '2026-12-25T00:00:00.000Z';
  const first = updateMemory({
    memory: emptyMemory(),
    question,
    answer: ANSWER_C,
    evaluation,
    resumeSnapshot,
    at,
  });
  assert.equal(first.answeredPoints.length, 1);
  assert.equal(first.answeredPoints[0].questionId, 'q_1');
  assert.equal(first.answeredPoints[0].quote, 'Top1 命中率 58%→76%');
  assert.equal(first.weakSpots.length, 2);
  assert.equal(first.weakSpots[0].dimension, 'depth');
  assert.equal(first.weakSpots[0].evidenceQuote, 'Top1 命中率 58%→76%');
  assert.equal(first.usedExperiences.length, 1);
  assert.equal(first.usedExperiences[0].name, 'AI 客服知识库问答改版');
  assert.equal(first.updatedAt, at);

  const second = updateMemory({
    memory: first,
    question,
    answer: ANSWER_C,
    evaluation,
    resumeSnapshot,
    at: '2026-12-25T00:05:00.000Z',
  });
  assert.deepEqual(second, first, '同一 question.id 幂等：原样返回');

  for (const status of ['invalid_answer', 'skipped', 'scoring_failed', 'not_assessed']) {
    const res = updateMemory({
      memory: emptyMemory(),
      question: { id: `q_${status}` },
      answer: '你好',
      evaluation: { status, score: null, dimensions: null },
      resumeSnapshot,
      at,
    });
    assert.equal(res.answeredPoints.length, 0, `${status} 不写入已答要点`);
    assert.equal(res.weakSpots.length, 0);
    assert.equal(res.usedExperiences.length, 0);
  }

  // 旧 evaluation 无 status 但有有限 score → 按 scored 处理
  const legacyScored = updateMemory({
    memory: emptyMemory(),
    question: { id: 'q_legacy' },
    answer: '我负责 AI 客服知识库问答改版。',
    evaluation: { score: 70, dimensions: { content: 70, structure: 70, evidence: 70, depth: 70, clarity: 70 }, quotedPhrase: 'AI 客服知识库问答改版' },
    resumeSnapshot,
    at,
  });
  assert.equal(legacyScored.answeredPoints.length, 1);
  // 旧 evaluation 无 status 且无有限 score → not_assessed，不记录
  const legacyNoScore = updateMemory({
    memory: emptyMemory(),
    question: { id: 'q_legacy2' },
    answer: '回答',
    evaluation: { feedback: '缺少评分' },
    at,
  });
  assert.equal(legacyNoScore.answeredPoints.length, 0);
  // 跳过题即使带分数也不记录
  const skipped = updateMemory({
    memory: emptyMemory(),
    question: { id: 'q_skip', skipped: true },
    answer: '',
    evaluation: { status: 'scored', score: 80 },
    at,
  });
  assert.equal(skipped.answeredPoints.length, 0);
});

test('p0-memory：summarizeMemoryForPrompt 与 historyMaterials 早期轮降级/最近轮保留原文', () => {
  const mem = {
    through: 2,
    items: [
      { n: 1, kind: '自述', topic: '项目', fact: '负责 AI 客服改版', quotes: ['我负责 AI 客服改版。'] },
      { n: 2, kind: '更正', topic: '数据', fact: '分母是 150 份', quotes: ['分母是 150 份。'] },
    ],
  };
  const promptMem = summarizeMemoryForPrompt(mem, { maxItems: 1 });
  assert.equal(promptMem.note, MEMORY_PROMPT_NOTE);
  assert.equal(promptMem.items.length, 1);
  assert.equal(promptMem.items[0].n, 2);

  const rounds = [];
  for (let i = 1; i <= 6; i += 1) {
    rounds.push({
      id: `q_${i}`,
      n: i,
      question: `第 ${i} 题问题`,
      answer: `第 ${i} 题完整回答正文`.repeat(5),
      answeredAt: '2026-12-25T00:00:00.000Z',
    });
  }
  rounds.push({
    id: 'q_7',
    n: 7,
    question: '追问问题',
    kind: 'behavior',
    isFollowUp: true,
    rootId: 'q_6',
    answer: '追问回答正文',
    answeredAt: '2026-12-25T00:01:00.000Z',
  });
  const material = JSON.parse(historyMaterials({ rounds, memory: mem, keepRecent: 4 }));
  const structured = material.find((m) => m.kind === 'structured_memory');
  assert.ok(structured && structured.note.includes('可能被后来回答更正'));
  assert.equal(structured.memory.note, MEMORY_PROMPT_NOTE);
  const early = material.find((m) => m.kind === 'early_questions');
  assert.equal(early.rounds.length, 2);
  assert.deepEqual(Object.keys(early.rounds[0]).sort(), ['n', 'question'], '早期轮只保留题号+题目');
  const recent = material.find((m) => m.kind === 'recent_rounds');
  assert.equal(recent.rounds.length, 4);
  assert.ok(recent.rounds[0].answer.includes('第 3 题完整回答正文'));
  const last = recent.rounds[recent.rounds.length - 1];
  assert.equal(last.n, 6);
  assert.equal(last.followUps.length, 1);
  assert.equal(last.followUps[0].question, '追问问题');
  assert.equal(last.followUps[0].answer, '追问回答正文');

  // 无记忆：全部保留为最近轮原文，不降级早期轮
  const noMemory = JSON.parse(historyMaterials({ rounds: rounds.slice(0, 6), memory: emptyMemory(), keepRecent: 4 }));
  assert.equal(noMemory.some((m) => m.kind === 'early_questions'), false);
  assert.equal(noMemory.find((m) => m.kind === 'recent_rounds').rounds.length, 6);

  // 旧格式 rounds（含 followUps 数组）兼容
  const oldMaterial = JSON.parse(
    historyMaterials({
      rounds: [{ n: 1, question: '旧问题', answer: '旧回答', followUps: [{ question: '旧追问', answer: '旧追问回答' }] }],
      memory: emptyMemory(),
    })
  );
  const oldRecent = oldMaterial.find((m) => m.kind === 'recent_rounds');
  assert.equal(oldRecent.rounds[0].followUps[0].question, '旧追问');
});

test('p0-memory：compressMemory 调 interview.memory → 校验 → 合并；失败不落半成品', async () => {
  const rounds = [
    { n: 1, topic: '项目', question: '讲一个 AI 产品项目', answer: ANSWER_B },
    { n: 2, topic: '项目', question: '讲一个 AI 产品项目', answer: ANSWER_C },
  ];
  const ai = mockAI();
  const res = await compressMemory({ ai, rounds, batch: rounds, at: '2026-12-25T00:00:00.000Z' });
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 2);
  assert.equal(res.through, 2);
  assert.equal(res.memory.items.length, 2);
  assert.equal(res.memory.through, 2);
  assert.equal(res.items[0].quotes[0], splitSentences(ANSWER_B)[0], 'quotes 必须来自原句映射');
  assert.equal(ai.calls.length, 1);
  assert.equal(ai.calls[0].task, 'interview.memory');
  assert.equal(ai.calls[0].payload.rounds.length, 2);
  assert.ok(ai.calls[0].system.includes('JSON'));
  assert.ok(ai.calls[0].user.includes('refs'));

  // live 路径只用桩验证：注入 ai.chat 固定返回合法 rows，校验调用方式与落库
  const liveCalls = [];
  const liveStubAI = {
    chat: async (args) => {
      liveCalls.push(args);
      return {
        rows: [
          { n: 1, kind: '自述', fact: '负责 AI 客服项目并做了优化', note: '待补指标', refs: [1] },
          { n: 2, kind: '更正', fact: 'Top1 命中率 58%→76%', note: '分母口径', refs: [2] },
        ],
      };
    },
  };
  const liveRes = await compressMemory({ ai: liveStubAI, rounds, at: '2026-12-25T00:00:00.000Z' });
  assert.equal(liveRes.ok, true);
  assert.equal(liveRes.items.length, 2);
  assert.equal(liveRes.items[1].kind, '更正');
  assert.equal(liveCalls.length, 1);
  assert.equal(liveCalls[0].task, 'interview.memory');
  assert.equal(liveCalls[0].json, true);
  assert.equal(typeof liveCalls[0].system, 'string');
  assert.equal(typeof liveCalls[0].user, 'string');

  // 合并到已有记忆
  const existing = { through: 1, items: [{ n: 1, kind: '自述', topic: '旧', fact: '旧事实', quotes: ['旧句'] }] };
  const mergedRes = await compressMemory({
    ai: mockAI(),
    rounds: [{ n: 2, topic: '项目', question: 'Q2', answer: ANSWER_C }],
    memory: existing,
    at: '2026-12-25T00:02:00.000Z',
  });
  assert.equal(mergedRes.ok, true);
  assert.equal(mergedRes.memory.through, 2);
  assert.ok(mergedRes.memory.items.some((it) => it.fact === '旧事实'));
  assert.ok(mergedRes.memory.items.some((it) => it.n === 2));

  // 失败场景：坏引用 / 行数不符 / 抛错 / 不可用 AI → 不返回半成品
  const badRef = await compressMemory({
    ai: mockAI(),
    rounds: [{ n: 1, question: 'Q1', answer: '我负责 AI 客服项目。【P0:记忆坏引用】做了很多优化。' }],
  });
  assert.equal(badRef.ok, false);
  assert.equal(badRef.items.length, 0);
  assert.equal(badRef.memory, undefined);
  assert.ok(badRef.errors.length > 0);

  const badCount = await compressMemory({
    ai: mockAI(),
    rounds: [
      { n: 1, question: 'Q1', answer: '我负责 AI 客服项目。【P0:记忆行数不符】做了很多优化。' },
      { n: 2, question: 'Q2', answer: ANSWER_C },
    ],
  });
  assert.equal(badCount.ok, false);
  assert.equal(badCount.items.length, 0);

  const failed = await compressMemory({
    ai: mockAI(),
    rounds: [{ n: 1, question: 'Q1', answer: '我负责 AI 客服项目。【P0:记忆失败】做了很多优化。' }],
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.items.length, 0);

  const throwingAI = {
    chat: async () => {
      throw new Error('模型不可用');
    },
  };
  const thrown = await compressMemory({ ai: throwingAI, rounds });
  assert.equal(thrown.ok, false);
  assert.ok(thrown.errors.some((e) => e.includes('模型不可用')));

  const noAI = await compressMemory({ ai: null, rounds });
  assert.equal(noAI.ok, false);

  const noRounds = await compressMemory({ ai: mockAI(), rounds: [] });
  assert.equal(noRounds.ok, false);
});

test('p0-memory：extractNewInfo 识别重复/无新信息与新增数字/术语', () => {
  assert.equal(extractNewInfo(ANSWER_B, ANSWER_E).hasNewInfo, false);
  assert.deepEqual(extractNewInfo(ANSWER_B, ANSWER_E).newNumbers, []);
  assert.equal(extractNewInfo(ANSWER_B, ANSWER_B).hasNewInfo, false);
  assert.equal(extractNewInfo(ANSWER_B, '').hasNewInfo, false);
  assert.equal(extractNewInfo('', ANSWER_E).hasNewInfo, true, '首轮非空回答视为有新信息');

  const fresh = extractNewInfo(ANSWER_B, ANSWER_C);
  assert.equal(fresh.hasNewInfo, true);
  assert.ok(fresh.newNumbers.includes('58%'));
  assert.ok(fresh.newNumbers.includes('76%'));
  assert.ok(fresh.newTerms.length > 0);

  // 与上一轮相同的回答加上标点/空白仍判无新信息
  assert.equal(extractNewInfo(ANSWER_B, `${ANSWER_B}  `).hasNewInfo, false);
  // 追问里补出具体动作与数字 → 有新信息
  const followUpAnswer = '具体是我按高频问题分 5 类做意图识别，Top1 命中率从 58% 提升到 76%。';
  const followUpInfo = extractNewInfo(ANSWER_B, followUpAnswer);
  assert.equal(followUpInfo.hasNewInfo, true);
  assert.ok(followUpInfo.newNumbers.includes('76%'));
  // 已在前文出现过的数字不重复算新信息
  const repeatInfo = extractNewInfo(ANSWER_C, '我按高频问题分 5 类做意图识别。');
  assert.deepEqual(repeatInfo.newNumbers, []);
});

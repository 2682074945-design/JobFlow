// W1：interview.memory 的确定性 mock handler（无 Key 模式 / 单测用）。
// 按输入 batch 每轮一条记忆，refs 指向原句序号；支持确定性失败场景标记：
// 【P0:记忆失败】抛 AIError；【P0:记忆坏引用】refs 越界；【P0:记忆坏类型】kind 非法；
// 【P0:记忆行数不符】少返回一行。真实校验由 p0-memory.validateMemoryBatch 执行。

const MEMORY_KINDS = ['自述', '假设', '更正', '待核实'];

function str(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function truncate(text, max) {
  const s = String(text == null ? '' : text);
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 1))}…`;
}

function splitSentences(text) {
  const source = String(text == null ? '' : text).trim();
  if (!source) return [];
  const matches = source.match(/[^。！？；\n]+[。！？；]?/gu) || [source];
  return matches.map((s) => s.trim()).filter(Boolean);
}

function aiError(code, message, status = 500) {
  const err = new Error(message);
  err.name = 'AIError';
  err.isAIError = true;
  err.code = code;
  err.status = status;
  return err;
}

function kindFor(text) {
  if (/更正|其实是|说错|不是.{0,10}而是/.test(text)) return '更正';
  if (/假设|假如|如果|也许/.test(text)) return '假设';
  if (/不确定|大概|可能|左右|约/.test(text)) return '待核实';
  return '自述';
}

function handleInterviewMemory(payload = {}) {
  const rawRounds = Array.isArray(payload.rounds)
    ? payload.rounds
    : Array.isArray(payload.items)
      ? payload.items
      : [];
  const rounds = rawRounds
    .filter((r) => r && typeof r === 'object')
    .map((r, index) => {
      const lines = Array.isArray(r.lines)
        ? r.lines.map((l) => str(l)).filter(Boolean)
        : splitSentences(r.answer || r.a || '');
      return {
        n: Number.isFinite(Number(r.n)) ? Math.max(1, Math.round(Number(r.n))) : index + 1,
        topic: truncate(str(r.topic), 40),
        question: str(r.question || r.q),
        lines,
      };
    });

  const joined = rounds
    .map((r) => `${r.question}\n${r.lines.join('\n')}\n${r.topic}`)
    .join('\n');
  if (joined.includes('【P0:记忆失败】')) {
    throw aiError('AI_MOCK_ERROR', '模拟记忆压缩失败（确定性桩）', 500);
  }
  const badRefs = joined.includes('【P0:记忆坏引用】');
  const badKind = joined.includes('【P0:记忆坏类型】');
  const wrongCount = joined.includes('【P0:记忆行数不符】');

  let rows = rounds.map((r) => {
    const text = r.lines.join('；') || r.question;
    const first = r.lines[0] || r.question || '（无内容）';
    const kind = badKind ? '乱写' : MEMORY_KINDS.includes(kindFor(text)) ? kindFor(text) : '自述';
    const refs = badRefs ? [99] : r.lines.length >= 2 ? [1, 2] : [1];
    return {
      n: r.n,
      kind,
      topic: r.topic || truncate(r.question, 20),
      fact: truncate(first, 85),
      note: '确定性 mock 记忆',
      refs,
    };
  });
  if (wrongCount) rows = rows.slice(0, Math.max(0, rows.length - 1));
  return { rows };
}

export const handlers = {
  'interview.memory': handleInterviewMemory,
};

export default { handlers };

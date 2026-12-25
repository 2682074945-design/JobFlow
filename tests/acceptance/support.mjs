// W4 独立验收公共支撑：临时实例、脱敏 fixture、锚点/哈希辅助、待联调标记。
// 约束：只使用临时 JOBFLOW_DATA_DIR、随机回环端口、空 Key/本地模型桩；不触碰真实 data/、4180/4190、密钥或真实账号。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..', '..');
export const FIXTURE_DIR = path.join(ROOT, 'tests', 'fixtures', 'acceptance');
export const ACCEPTANCE_DIR = __dirname;

export class PendingIntegrationError extends Error {
  constructor(message) {
    super(`[PENDING_INTEGRATION] ${message}`);
    this.name = 'PendingIntegrationError';
    this.code = 'PENDING_INTEGRATION';
  }
}

export class BlockedError extends Error {
  constructor(message) {
    super(`[BLOCKED] ${message}`);
    this.name = 'BlockedError';
    this.code = 'BLOCKED';
  }
}

export function pending(message) {
  throw new PendingIntegrationError(message);
}

export function isPendingError(err) {
  return Boolean(err && (err.code === 'PENDING_INTEGRATION' || /\[PENDING_INTEGRATION\]/.test(String(err.message || ''))));
}

export function readFixture(name) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8'));
}

export function readTextFixture(name) {
  return fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8');
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/* ------------------------------ 哈希与稳定序列化（契约 §2） ------------------------------ */
export function stableStringify(value) {
  if (value === undefined) return undefined;
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',')}]`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

export function contentHash(content) {
  return sha256Hex(stableStringify(content));
}

/* ------------------------------ 行内格式与锚点辅助 ------------------------------ */
export function plainFromRaw(raw) {
  return String(raw === undefined || raw === null ? '' : raw).replace(/\[\[([^\]\n]+)\]\]/g, (_, inner) => {
    const m = /^(?:bu|b|u|h):([\s\S]*)$/.exec(inner);
    return m ? m[1] : inner;
  });
}

export function resolveTargetRaw(content, targetId) {
  if (!content || typeof targetId !== 'string') return null;
  let m;
  if ((m = /^summary:(\d+)$/.exec(targetId))) {
    return String(content.basic?.summary || '').split('\n')[Number(m[1])] ?? null;
  }
  if ((m = /^item:([^:]+):bullets:(\d+)$/.exec(targetId))) {
    const item = (content.items || []).find((it) => it.id === m[1]);
    return item && Array.isArray(item.bullets) ? (item.bullets[Number(m[2])] ?? null) : null;
  }
  if ((m = /^item:([^:]+):(title|org|role|start|end)$/.exec(targetId))) {
    const item = (content.items || []).find((it) => it.id === m[1]);
    return item ? (item[m[2]] ?? null) : null;
  }
  if ((m = /^customsec:([^:]+):line:(\d+)$/.exec(targetId))) {
    const sec = (content.customSections || []).find((s) => s.id === m[1]);
    return sec && Array.isArray(sec.lines) ? (sec.lines[Number(m[2])] ?? null) : null;
  }
  if ((m = /^customsec:([^:]+):item:([^:]+):bullets:(\d+)$/.exec(targetId))) {
    const sec = (content.customSections || []).find((s) => s.id === m[1]);
    const item = sec && (sec.items || []).find((it) => it.id === m[2]);
    return item && Array.isArray(item.bullets) ? (item.bullets[Number(m[3])] ?? null) : null;
  }
  return null;
}

export function targetMeta(content, targetId) {
  let m;
  if ((m = /^summary:(\d+)$/.exec(targetId))) {
    return { sectionId: 'summary', field: 'summary', lineIndex: Number(m[1]) };
  }
  if ((m = /^item:([^:]+):bullets:(\d+)$/.exec(targetId))) {
    const item = (content.items || []).find((it) => it.id === m[1]);
    return {
      itemId: m[1],
      sectionId: item ? item.type : 'experience',
      field: 'bullets',
      lineIndex: Number(m[2])
    };
  }
  if ((m = /^customsec:([^:]+):line:(\d+)$/.exec(targetId))) {
    return { sectionId: `custom:${m[1]}`, field: 'lines', lineIndex: Number(m[2]) };
  }
  if ((m = /^customsec:([^:]+):item:([^:]+):bullets:(\d+)$/.exec(targetId))) {
    return { itemId: m[2], sectionId: `custom:${m[1]}`, field: 'bullets', lineIndex: Number(m[3]) };
  }
  return {};
}

export function makeSegment(content, targetId, quote, occurrence = 0, opts = {}) {
  const raw = resolveTargetRaw(content, targetId);
  if (raw === null) throw new Error(`目标不存在：${targetId}`);
  const plain = plainFromRaw(raw);
  const positions = [];
  let from = 0;
  while (true) {
    const hit = plain.indexOf(quote, from);
    if (hit < 0) break;
    positions.push(hit);
    from = hit + 1;
  }
  if (!positions.length) throw new Error(`在 ${targetId} 未找到 "${quote}"`);
  if (occurrence < 0 || occurrence >= positions.length) throw new Error(`occurrence ${occurrence} 超出 ${targetId} 中 "${quote}" 的出现次数 ${positions.length}`);
  const start = positions[occurrence];
  const end = start + quote.length;
  const prefixLen = opts.prefixLen === undefined ? 24 : opts.prefixLen;
  const suffixLen = opts.suffixLen === undefined ? 24 : opts.suffixLen;
  const meta = targetMeta(content, targetId);
  return {
    targetId,
    ...meta,
    start,
    end,
    quote,
    prefix: plain.slice(Math.max(0, start - prefixLen), start),
    suffix: plain.slice(end, Math.min(plain.length, end + suffixLen)),
    occurrence
  };
}

export function makeRangeAnchor(content, targetId, quote, occurrence = 0, opts = {}) {
  return { kind: 'range', segments: [makeSegment(content, targetId, quote, occurrence, opts)], quote };
}

export function makeFieldAnchor(targetId) {
  return { kind: 'field', targetId };
}

export function findOccurrences(content, phrase) {
  const out = [];
  const scan = (targetId, raw) => {
    const plain = plainFromRaw(raw);
    let from = 0;
    let occurrence = 0;
    while (true) {
      const hit = plain.indexOf(phrase, from);
      if (hit < 0) break;
      out.push({ targetId, quote: phrase, start: hit, end: hit + phrase.length, occurrence, plainLine: plain });
      from = hit + 1;
      occurrence += 1;
    }
  };
  String(content.basic?.summary || '').split('\n').forEach((line, idx) => scan(`summary:${idx}`, line));
  (content.skills || []).forEach((skill, idx) => scan(`skills:${idx}`, skill));
  (content.skillLines || []).forEach((line, idx) => scan(`skillline:${idx}`, line.content || ''));
  for (const item of content.items || []) {
    for (const field of ['title', 'org', 'role', 'start', 'end']) {
      if (item[field]) scan(`item:${item.id}:${field}`, item[field]);
    }
    for (const [idx, bullet] of (item.bullets || []).entries()) scan(`item:${item.id}:bullets:${idx}`, bullet);
  }
  for (const sec of content.customSections || []) {
    for (const [idx, line] of (sec.lines || []).entries()) scan(`customsec:${sec.id}:line:${idx}`, line);
    for (const item of sec.items || []) {
      for (const [idx, bullet] of (item.bullets || []).entries()) scan(`customsec:${sec.id}:item:${item.id}:bullets:${idx}`, bullet);
    }
  }
  return out;
}

/* ------------------------------ 临时服务 ------------------------------ */
export function makeTempDir(prefix = 'jobflow-acceptance-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeTempDir(dir) {
  if (!dir) return;
  const resolved = path.resolve(dir);
  const tmp = path.resolve(os.tmpdir());
  if (!resolved.startsWith(`${tmp}${path.sep}`) || !path.basename(resolved).startsWith('jobflow-acceptance-')) return;
  try { fs.rmSync(resolved, { recursive: true, force: true }); } catch { /* ignore */ }
}

export async function startApp({ env = {}, fetchImpl, dataDir } = {}) {
  const { createApp } = await import('../../server/index.mjs');
  const dir = dataDir || makeTempDir();
  const app = await createApp({
    dataDir: dir,
    fetchImpl,
    env: { JOBFLOW_DATA_DIR: dir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', ...env }
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  return {
    app,
    dir,
    port,
    base,
    request: (method, pathname, body) => req(base, method, pathname, body),
    close: async () => {
      await new Promise((resolve) => app.server.close(resolve));
      if (!dataDir) removeTempDir(dir);
    }
  };
}

export async function req(base, method, pathname, body, extraHeaders = {}) {
  const headers = { Accept: 'application/json', ...extraHeaders };
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${base}${pathname}`, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, ok: res.ok, text, json, headers: res.headers };
}

export async function importState(ctx, data) {
  return ctx.request('POST', '/api/data/import', { data });
}

export async function getSnapshot(ctx) {
  const r = await ctx.request('GET', '/api/state');
  if (r.status !== 200) throw new Error(`读取 /api/state 失败：${r.status} ${r.text}`);
  const j = r.json || {};
  return {
    profile: j.profile,
    resumes: j.resumes,
    jobs: j.jobs,
    applications: j.applications,
    interviews: j.interviews,
    reviews: j.reviews,
    greetingTemplates: j.greetingTemplates
  };
}

export async function getState(ctx) {
  const r = await ctx.request('GET', '/api/state');
  if (r.status !== 200) throw new Error(`读取 /api/state 失败：${r.status} ${r.text}`);
  return r.json;
}

export function assertNoWrite(before, after, label = '业务状态') {
  const a = JSON.stringify(before);
  const b = JSON.stringify(after);
  if (a !== b) throw new Error(`${label}发生了写入/变化：\nbefore=${a.slice(0, 600)}\nafter=${b.slice(0, 600)}`);
}

export async function probeCapability(ctx, pathname, label) {
  const r = await ctx.request('GET', pathname);
  if (r.status === 404 && r.json?.error?.code === 'NOT_FOUND') {
    pending(`${label || pathname} 尚未接入（GET ${pathname} 返回 404 NOT_FOUND）`);
  }
  return r;
}

export async function requireSkillRoutes(ctx) {
  const r = await probeCapability(ctx, '/api/skills/catalog', 'W2 简历 Skill 路由');
  if (r.status !== 200) throw new Error(`GET /api/skills/catalog 异常：${r.status} ${r.text}`);
  return r;
}

export async function requireGreetingRoutes(ctx) {
  const r = await probeCapability(ctx, '/api/greeting-templates', 'W3 话术模板路由');
  if (r.status !== 200) throw new Error(`GET /api/greeting-templates 异常：${r.status} ${r.text}`);
  return r;
}

export async function requireModule(relPath, label) {
  const abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs)) pending(`${label || relPath} 尚未实现（缺少 ${relPath}）`);
  try {
    return await import(pathToFileURL(abs).href);
  } catch (err) {
    if (err && err.code === 'ERR_MODULE_NOT_FOUND' && String(err.message || '').includes(relPath)) {
      pending(`${label || relPath} 尚未实现（${relPath} 无法加载）`);
    }
    throw err;
  }
}

export function expectErrorCode(res, allowed, label = '错误响应') {
  const list = Array.isArray(allowed) ? allowed : [allowed];
  if (!res || res.status < 400) {
    throw new Error(`${label} 期望错误状态，实际 ${res && res.status}：${res && res.text}`);
  }
  const code = res.json?.error?.code || '';
  if (!list.includes(code)) {
    throw new Error(`${label} 错误码不符：期望 ${list.join('/')}，实际 ${code || '(空)'}；响应=${String(res.text).slice(0, 400)}`);
  }
  return code;
}

export function assertNoSecretLeak(text, secret = 'test-fake-key-local-stub-not-real') {
  const s = String(text || '');
  for (const needle of [secret, 'apiKey', 'Authorization', 'QWEN_API_KEY']) {
    if (s.includes(needle)) throw new Error(`响应泄露敏感字段/值：${needle}`);
  }
}

export function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

export async function startLocalServer({ env = {} } = {}) {
  const dataDir = makeTempDir();
  const port = await getFreePort();
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      JOBFLOW_DATA_DIR: dataDir,
      PORT: String(port),
      QWEN_API_KEY: '',
      DASHSCOPE_API_KEY: '',
      NO_OPEN: '1',
      ...env
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', (chunk) => { logs += chunk.toString(); });
  child.stderr.on('data', (chunk) => { logs += chunk.toString(); });
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 20000;
  let health = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) {
        const j = await r.json();
        if (j && j.ok) { health = j; break; }
      }
    } catch { /* not ready */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!health) {
    try { child.kill(); } catch { /* ignore */ }
    removeTempDir(dataDir);
    throw new Error(`临时服务未就绪：${baseUrl}\n${logs.slice(-2000)}`);
  }
  return {
    baseUrl,
    port,
    dataDir,
    health,
    logs: () => logs,
    async close() {
      try { child.kill(); } catch { /* ignore */ }
      await new Promise((resolve) => setTimeout(resolve, 120));
      removeTempDir(dataDir);
    }
  };
}

export function readBodyFixture(name) {
  return readFixture(name);
}

/* ------------------------------ 模型桩 ------------------------------ */
export const FAKE_API_KEY = 'test-fake-key-local-stub-not-real';

export function enableLive(ctx) {
  ctx.app.store.saveSettings({
    apiKey: FAKE_API_KEY,
    baseUrl: 'https://ai.example.invalid/v1',
    textModel: 'stub-model',
    visionModel: ''
  });
}

export function modelContentResponse(content, { status = 200, rawBody } = {}) {
  if (rawBody !== undefined) {
    return new Response(JSON.stringify({ choices: [{ message: { content: rawBody } }] }), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

export function normalizeContentCopy(content) {
  const c = clone(content);
  c.links = Array.isArray(c.links) ? c.links : [];
  return c;
}

// 岗位截图（视觉模型）单元测试：图片识别、提示词、字段清洗、错误脱敏与 AI 客户端多模态请求
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../../server/store.mjs';
import { createAI, AIError } from '../../packages/ai/client.mjs';
import { createRouter } from '../../server/http-utils.mjs';
import { register as registerJobRoutes } from '../../server/routes/jobs.mjs';
import {
  JOB_IMAGE_EXT_MIME,
  JOB_VISION_REQUIRED_MESSAGE,
  JOB_VISION_SYSTEM_PROMPT,
  JOB_VISION_USER_PROMPT,
  UNSUPPORTED_IMAGE_MESSAGE,
  buildJobVisionMessages,
  detectJobImage,
  normalizeJobVisionFields,
  hasJobVisionFields,
  summarizeJobVisionError,
  jobVisionUnavailableMessage
} from '../../packages/jobs/vision.mjs';

function tmpDir(prefix = 'jobflow-jobvision-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('job.vision 提示词：中文要求只输出 JSON，含 fields 全部字段与禁止编造规则', () => {
  assert.ok(JOB_VISION_REQUIRED_MESSAGE.includes('岗位截图'));
  assert.ok(JOB_VISION_REQUIRED_MESSAGE.includes('qwen-vl-plus'));
  assert.ok(JOB_VISION_REQUIRED_MESSAGE.includes('模拟模式'));
  assert.ok(JOB_VISION_REQUIRED_MESSAGE.includes('直接粘贴岗位 JD 文本'));
  assert.ok(JOB_VISION_REQUIRED_MESSAGE.includes('浏览器插件采集'));
  assert.ok(/[\u4e00-\u9fa5]/.test(JOB_VISION_SYSTEM_PROMPT));
  assert.ok(JOB_VISION_SYSTEM_PROMPT.includes('JSON'));
  assert.ok(JOB_VISION_SYSTEM_PROMPT.includes('严禁编造'));

  for (const key of ['title', 'company', 'location', 'salary', 'jdText', 'keywords', 'responsibilities', 'requirements', 'skills']) {
    assert.ok(JOB_VISION_USER_PROMPT.includes(key), `提示词应包含 ${key}`);
  }
  assert.ok(JOB_VISION_USER_PROMPT.includes('不得猜测或编造'));
  assert.ok(/[\u4e00-\u9fa5]/.test(JOB_VISION_USER_PROMPT));

  const dataUrl = `data:image/png;base64,${PNG_BASE64}`;
  const { system, user } = buildJobVisionMessages({ dataUrl });
  assert.equal(system, JOB_VISION_SYSTEM_PROMPT);
  assert.ok(Array.isArray(user));
  assert.equal(user.length, 2);
  assert.equal(user[0].type, 'text');
  assert.equal(user[0].text, JOB_VISION_USER_PROMPT);
  assert.equal(user[1].type, 'image_url');
  assert.equal(user[1].image_url.url, dataUrl);
});

test('detectJobImage：按扩展名或 data URL MIME 识别受支持图片，其余返回 null', () => {
  assert.deepEqual(Object.keys(JOB_IMAGE_EXT_MIME).sort(), ['.gif', '.jpeg', '.jpg', '.png', '.webp']);

  for (const [filename, mime] of [
    ['job.png', 'image/png'],
    ['job.PNG', 'image/png'],
    ['job.jpg', 'image/jpeg'],
    ['job.jpeg', 'image/jpeg'],
    ['job.webp', 'image/webp'],
    ['job.gif', 'image/gif'],
    ['C:\\fakepath\\岗位截图.jpg', 'image/jpeg']
  ]) {
    const img = detectJobImage({ filename, base64: PNG_BASE64 });
    assert.ok(img, filename);
    assert.equal(img.mime, mime, filename);
    assert.equal(img.dataUrl, `data:${mime};base64,${PNG_BASE64}`, filename);
    assert.ok(img.bytes > 0);
    assert.ok(!img.filename.includes('\\') && !img.filename.includes('/'));
  }

  // data URL 的 MIME 优先于扩展名（filename 为 txt 也按图片识别）
  const fromDataUrl = detectJobImage({ filename: 'note.txt', base64: `data:image/jpeg;base64,${PNG_BASE64}` });
  assert.ok(fromDataUrl);
  assert.equal(fromDataUrl.mime, 'image/jpeg');
  assert.equal(fromDataUrl.filename, 'note.txt');
  assert.equal(fromDataUrl.dataUrl, `data:image/jpeg;base64,${PNG_BASE64}`);

  // 无 filename 时按 data URL 生成兜底文件名
  const noName = detectJobImage({ base64: `data:image/webp;base64,${PNG_BASE64}` });
  assert.ok(noName);
  assert.equal(noName.mime, 'image/webp');
  assert.ok(noName.filename.endsWith('.webp'));

  // 换行/空格的 base64 仍可解析
  const spaced = detectJobImage({ filename: 'job.png', base64: `  ${PNG_BASE64.slice(0, 20)}\n${PNG_BASE64.slice(20)}  ` });
  assert.ok(spaced);

  // 不支持的格式 / 非法内容
  assert.equal(detectJobImage({ filename: 'jd.txt', base64: PNG_BASE64 }), null);
  assert.equal(detectJobImage({ filename: 'jd.pdf', base64: Buffer.from('pdf').toString('base64') }), null);
  assert.equal(detectJobImage({ filename: 'jd.bmp', base64: PNG_BASE64 }), null);
  assert.equal(detectJobImage({ filename: 'jd.svg', base64: `data:image/svg+xml;base64,${PNG_BASE64}` }), null);
  assert.equal(detectJobImage({ filename: 'jd.png', base64: `data:image/svg+xml;base64,${PNG_BASE64}` }), null);
  assert.equal(detectJobImage({ filename: 'jd.png', base64: 'data:text/plain;base64,aGVsbG8=' }), null);
  assert.equal(detectJobImage({ filename: 'jd.png', base64: '' }), null);
  assert.equal(detectJobImage({ filename: 'jd.png' }), null);
  assert.equal(detectJobImage({ filename: 'jd.png', base64: 'not base64 !!' }), null);
  assert.equal(detectJobImage({ base64: PNG_BASE64 }), null);
  assert.equal(detectJobImage({}), null);

  assert.ok(UNSUPPORTED_IMAGE_MESSAGE.includes('.png/.jpg/.jpeg/.webp/.gif'));
  assert.ok(/[\u4e00-\u9fa5]/.test(UNSUPPORTED_IMAGE_MESSAGE));
});

test('normalizeJobVisionFields：补全缺省字段、去空白、数组去重截断，jdText 始终为字符串', () => {
  const empty = normalizeJobVisionFields(null);
  assert.deepEqual(empty, {
    title: '',
    company: '',
    location: '',
    salary: '',
    jdText: '',
    keywords: [],
    responsibilities: [],
    requirements: [],
    skills: []
  });
  for (const key of ['keywords', 'responsibilities', 'requirements', 'skills']) {
    assert.ok(Array.isArray(empty[key]));
  }
  assert.equal(typeof empty.jdText, 'string');

  const normalized = normalizeJobVisionFields({
    fields: {
      title: '  前端开发工程师  ',
      company: '  星河科技 ',
      location: '杭州 ',
      salary: ' 20k-35k ',
      jdText: '  岗位职责：\r\n1. 负责 React 页面开发  \r\n\r\n\r\n2. 参与组件库建设  ',
      keywords: [' React ', 'React', '前端开发', '', null, 7],
      responsibilities: [{ text: '负责 React 页面开发' }, '负责 React 页面开发', '参与组件库建设'],
      requirements: [1, 1, '熟悉 TypeScript'],
      skills: undefined
    }
  });
  assert.equal(normalized.title, '前端开发工程师');
  assert.equal(normalized.company, '星河科技');
  assert.equal(normalized.location, '杭州');
  assert.equal(normalized.salary, '20k-35k');
  assert.equal(normalized.jdText, '岗位职责：\n1. 负责 React 页面开发\n\n2. 参与组件库建设');
  assert.deepEqual(normalized.keywords, ['React', '前端开发', '7']);
  assert.deepEqual(normalized.responsibilities, ['负责 React 页面开发', '参与组件库建设']);
  assert.deepEqual(normalized.requirements, ['1', '熟悉 TypeScript']);
  assert.deepEqual(normalized.skills, []);

  // 支持顶层直接返回字段对象
  const direct = normalizeJobVisionFields({ title: '产品经理', jdText: '负责产品规划', skills: ['Axure'] });
  assert.equal(direct.title, '产品经理');
  assert.equal(direct.jdText, '负责产品规划');
  assert.deepEqual(direct.skills, ['Axure']);

  // 非法 jdText 类型归一为空字符串；超长截断
  assert.equal(normalizeJobVisionFields({ fields: { jdText: { a: 1 } } }).jdText, '');
  assert.equal(normalizeJobVisionFields({ fields: { jdText: ['第一条', '第二条'] } }).jdText, '第一条\n第二条');
  assert.equal(normalizeJobVisionFields({ fields: { jdText: 'x'.repeat(60000) } }).jdText.length, 50000);

  // 数组截断：keywords 最多 10 个（与 /api/jobs/parse 清洗规则一致）
  const many = normalizeJobVisionFields({
    fields: { keywords: Array.from({ length: 20 }, (_, i) => `k${i}`), skills: Array.from({ length: 20 }, (_, i) => `s${i}`) }
  });
  assert.equal(many.keywords.length, 10);
  assert.equal(many.skills.length, 12);

  assert.equal(hasJobVisionFields({ fields: {} }), true);
  assert.equal(hasJobVisionFields({ title: 'x' }), true);
  assert.equal(hasJobVisionFields({ foo: 'bar' }), false);
  assert.equal(hasJobVisionFields(null), false);
  assert.equal(hasJobVisionFields([]), false);
});

test('summarizeJobVisionError / jobVisionUnavailableMessage：中文原因、脱敏且不泄露 Key', () => {
  const fakeKey = ['sk', 'local', 'secret', 'job', 'key', '12345'].join('-');

  const reason401 = summarizeJobVisionError(
    { code: 'AI_HTTP_ERROR', status: 401, message: `Invalid API key ${fakeKey}` },
    fakeKey
  );
  assert.ok(reason401.includes('HTTP 401'));
  assert.ok(reason401.includes('拒绝访问'));
  assert.equal(reason401.includes(fakeKey), false);
  const msg401 = jobVisionUnavailableMessage(reason401, fakeKey);
  assert.ok(msg401.startsWith('岗位截图识别失败：'));
  assert.ok(msg401.endsWith('。请确认 Key 有图片理解模型（如 qwen-vl-plus）权限，或直接粘贴岗位 JD 文本。'));
  assert.equal(msg401.includes(fakeKey), false);
  assert.equal(msg401.includes('。。'), false);

  const reason403 = summarizeJobVisionError({ code: 'AI_HTTP_ERROR', status: 403, message: 'forbidden' }, fakeKey);
  assert.ok(reason403.includes('HTTP 403'));
  const reason400 = summarizeJobVisionError({ code: 'AI_HTTP_ERROR', status: 400, message: 'bad request' }, fakeKey);
  assert.ok(reason400.includes('HTTP 400'));
  assert.ok(/[\u4e00-\u9fa5]/.test(reason400));
  const reason404 = summarizeJobVisionError({ code: 'AI_HTTP_ERROR', status: 404, message: 'not found' }, fakeKey);
  assert.ok(reason404.includes('HTTP 404'));
  assert.ok(summarizeJobVisionError({ code: 'AI_TIMEOUT', message: 'timeout' }).includes('超时'));
  assert.ok(summarizeJobVisionError({ code: 'AI_BAD_JSON', message: 'bad' }).includes('JSON'));
  assert.ok(summarizeJobVisionError({ code: 'AI_BAD_RESPONSE', message: 'x' }).includes('格式异常'));
  assert.ok(summarizeJobVisionError({ code: 'AI_NETWORK_ERROR', message: 'x' }).includes('无法连接'));
  assert.ok(summarizeJobVisionError({ code: 'AI_HTTP_ERROR', status: 500, message: 'x' }).includes('HTTP 500'));

  // 未知异常里的密钥（即使未显式传入 secret）也应脱敏
  const rawReason = summarizeJobVisionError({ message: `oops Bearer ${fakeKey} failed` }, '');
  assert.equal(rawReason.includes(fakeKey), false);
  assert.ok(rawReason.includes('***'));
  assert.ok(/[\u4e00-\u9fa5]/.test(rawReason));

  // 纯英文原因补齐中文
  const english = summarizeJobVisionError({ message: 'boom' }, '');
  assert.ok(/[\u4e00-\u9fa5]/.test(english));
  const unknown = summarizeJobVisionError(null, '');
  assert.ok(/[\u4e00-\u9fa5]/.test(unknown));
});

test('AI client：job.vision 多模态请求使用 visionModel、不带 response_format；mock 模式拒绝且不联网', async () => {
  const dir = tmpDir();
  try {
    const store = createStore({ dataDir: dir, env: {} });
    store.init();
    let fetched = false;
    const mockAi = createAI({
      store,
      env: {},
      fetchImpl: () => {
        fetched = true;
        throw new Error('mock 模式不应发起网络请求');
      }
    });
    const { system, user } = buildJobVisionMessages({ dataUrl: `data:image/png;base64,${PNG_BASE64}` });
    await assert.rejects(
      mockAi.chat({ task: 'job.vision', payload: { filename: 'job.png' }, system, user }),
      (err) => err instanceof AIError && err.code === 'VISION_REQUIRED' && err.status === 400
    );
    assert.equal(fetched, false);

    const fakeKey = ['sk', 'local', 'fake', 'job', 'vision', 'key'].join('-');
    store.saveSettings({
      apiKey: fakeKey,
      baseUrl: 'https://ai.example.com/v1',
      textModel: 'qwen-plus',
      visionModel: 'qwen-vl-plus'
    });
    let captured = null;
    const liveAi = createAI({
      store,
      env: {},
      fetchImpl: async (url, options) => {
        captured = { url, options, body: JSON.parse(options.body) };
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: '```json\n{"fields":{"title":"前端开发工程师","jdText":"负责 React 开发","skills":["React"]}}\n```'
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    });
    const result = await liveAi.chat({ task: 'job.vision', payload: { filename: 'job.png' }, system, user });
    assert.equal(result.fields.title, '前端开发工程师');
    assert.deepEqual(result.fields.skills, ['React']);

    assert.ok(captured);
    assert.equal(captured.url, 'https://ai.example.com/v1/chat/completions');
    assert.equal(captured.options.headers.Authorization, `Bearer ${fakeKey}`);
    assert.equal(captured.body.model, 'qwen-vl-plus');
    assert.equal(captured.body.messages.length, 2);
    assert.equal(captured.body.messages[0].role, 'system');
    assert.equal(captured.body.messages[0].content, system);
    assert.equal(captured.body.messages[1].role, 'user');
    assert.deepEqual(captured.body.messages[1].content, user);
    assert.equal('response_format' in captured.body, false);
  } finally {
    rmDir(dir);
  }
});

async function callParseImage(ai, body) {
  const router = createRouter();
  registerJobRoutes(router, {
    store: { getSettings: () => ({ apiKey: ['sk', 'local', 'fake', 'job', 'vision', 'key'].join('-') }) },
    ai
  });
  const server = http.createServer(async (req, res) => {
    const hit = await router.dispatch(req, res);
    if (!hit) {
      res.statusCode = 404;
      res.end('Not Found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/jobs/parse-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('路由 /api/jobs/parse-image：无视觉能力 / visionModel 为空 / mock 模式均返回 400 VISION_REQUIRED 且不调用模型', async () => {
  const cases = [
    { name: 'caps.vision=false', status: { mode: 'live', caps: { vision: false }, visionModel: 'qwen-vl-plus' } },
    { name: 'visionModel 为空', status: { mode: 'live', caps: { vision: true }, visionModel: '  ' } },
    { name: 'mock 模式', status: { mode: 'mock', caps: { vision: true }, visionModel: 'qwen-vl-plus' } },
    { name: '缺少 caps', status: { mode: 'live', visionModel: 'qwen-vl-plus' } }
  ];
  for (const c of cases) {
    let called = false;
    const ai = {
      getStatus: async () => c.status,
      chat: async () => {
        called = true;
        return { fields: {} };
      }
    };
    const r = await callParseImage(ai, { filename: 'jd.png', base64: PNG_BASE64 });
    assert.equal(r.status, 400, c.name);
    assert.equal(r.json.error.code, 'VISION_REQUIRED', c.name);
    assert.equal(r.json.error.message, JOB_VISION_REQUIRED_MESSAGE, c.name);
    assert.equal(called, false, `${c.name} 不应调用 ai.chat`);
  }
});

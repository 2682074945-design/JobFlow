// 岗位截图识别 API 测试：POST /api/jobs/parse-image
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../server/index.mjs';

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const FAKE_KEY = ['sk', 'local', 'fake', 'job', 'vision', 'key'].join('-');
const FAKE_BASE_URL = 'https://ai.example.com/v1';

const VISION_REQUIRED_MESSAGE =
  '岗位截图需要配置支持图片理解的模型（如 qwen-vl-plus）后才能识别；当前为模拟模式（未配置 API Key）。也可以直接粘贴岗位 JD 文本，或使用浏览器插件采集。';

const VISION_UNAVAILABLE_SUFFIX = '。请确认 Key 有图片理解模型（如 qwen-vl-plus）权限，或直接粘贴岗位 JD 文本。';

async function startApp({ env = {}, fetchImpl } = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobflow-jobs-image-'));
  const app = await createApp({
    dataDir,
    fetchImpl,
    env: { JOBFLOW_DATA_DIR: dataDir, QWEN_API_KEY: '', DASHSCOPE_API_KEY: '', ...env }
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  async function req(method, urlPath, body) {
    const res = await fetch(base + urlPath, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  }
  async function close() {
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
  return { app, dataDir, base, req, close };
}

async function withLiveApp(fetchImpl, fn, settingsPatch = {}, env = {}) {
  const ctx = await startApp({ fetchImpl, env });
  try {
    ctx.app.store.saveSettings({
      apiKey: FAKE_KEY,
      baseUrl: FAKE_BASE_URL,
      textModel: 'qwen-plus',
      visionModel: 'qwen-vl-plus',
      ...settingsPatch
    });
    return await fn(ctx);
  } finally {
    await ctx.close();
  }
}

function makeFetchReturning(fieldsPayload) {
  let captured = null;
  const fetchImpl = async (url, options) => {
    captured = { url, options, body: JSON.parse(options.body) };
    return new Response(
      JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(fieldsPayload) } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  return { fetchImpl, getCaptured: () => captured };
}

test('岗位截图：mock 模式（无 Key）返回 400 VISION_REQUIRED 中文提示且不改数据', async () => {
  const ctx = await startApp();
  try {
    const before = await ctx.req('GET', '/api/state');
    assert.deepEqual(before.json.jobs, []);
    const beforeFiles = (await fs.readdir(ctx.dataDir)).sort();

    // 支持的各扩展名纯 base64
    for (const filename of ['jd.png', 'jd.jpg', 'jd.jpeg', 'jd.webp', 'jd.gif', 'JD.PNG']) {
      const r = await ctx.req('POST', '/api/jobs/parse-image', { filename, base64: PNG_BASE64 });
      assert.equal(r.status, 400, filename);
      assert.equal(r.json.error.code, 'VISION_REQUIRED', filename);
      assert.equal(r.json.error.message, VISION_REQUIRED_MESSAGE, filename);
    }

    // data URL 形式同样识别为图片（即使 filename 不是图片扩展名）
    const dataUrlRes = await ctx.req('POST', '/api/jobs/parse-image', {
      filename: 'jd.txt',
      base64: `data:image/png;base64,${PNG_BASE64}`
    });
    assert.equal(dataUrlRes.status, 400);
    assert.equal(dataUrlRes.json.error.code, 'VISION_REQUIRED');
    assert.equal(dataUrlRes.json.error.message, VISION_REQUIRED_MESSAGE);

    const after = await ctx.req('GET', '/api/state');
    assert.deepEqual(after.json.jobs, before.json.jobs, 'mock 拒绝时不应改动 jobs');
    assert.deepEqual((await fs.readdir(ctx.dataDir)).sort(), beforeFiles, '不应落盘临时文件');
  } finally {
    await ctx.close();
  }
});

test('岗位截图：不支持扩展名 / 非图片 / 非法 base64 返回 400 UNSUPPORTED_FILE', async () => {
  const ctx = await startApp();
  try {
    const cases = [
      { name: 'txt 纯 base64', body: { filename: 'jd.txt', base64: PNG_BASE64 } },
      { name: 'pdf data URL', body: { filename: 'jd.pdf', base64: `data:application/pdf;base64,${Buffer.from('%PDF-1.4').toString('base64')}` } },
      { name: 'svg data URL', body: { filename: 'jd.svg', base64: `data:image/svg+xml;base64,${PNG_BASE64}` } },
      { name: 'png 文件名但 svg data URL', body: { filename: 'jd.png', base64: `data:image/svg+xml;base64,${PNG_BASE64}` } },
      { name: 'bmp 扩展名', body: { filename: 'jd.bmp', base64: PNG_BASE64 } },
      { name: '无扩展名纯 base64', body: { filename: 'jdscreenshot', base64: PNG_BASE64 } },
      { name: '缺少 base64', body: { filename: 'jd.png' } },
      { name: '空 base64', body: { filename: 'jd.png', base64: '   ' } },
      { name: '非法 base64', body: { filename: 'jd.png', base64: 'not base64 !!' } },
      { name: '缺少文件名与 data URL', body: { base64: PNG_BASE64 } },
      { name: '空请求体', body: {} }
    ];
    for (const c of cases) {
      const r = await ctx.req('POST', '/api/jobs/parse-image', c.body);
      assert.equal(r.status, 400, c.name);
      assert.equal(r.json.error.code, 'UNSUPPORTED_FILE', c.name);
      assert.ok(r.json.error.message.includes('.png/.jpg/.jpeg/.webp/.gif'), `${c.name}: ${r.json.error.message}`);
      assert.ok(r.json.error.message.includes('.webp'), c.name);
      assert.ok(/[\u4e00-\u9fa5]/.test(r.json.error.message), c.name);
    }
  } finally {
    await ctx.close();
  }
});

test('岗位截图：live 视觉模型成功识别，字段清洗正确且请求格式符合多模态视觉任务', async () => {
  const payload = {
    fields: {
      title: '  前端开发工程师  ',
      company: ' 星河科技有限公司 ',
      location: ' 杭州 ',
      salary: ' 20k-35k ',
      jdText: '岗位职责：\r\n1. 负责 React 页面开发\r\n\r\n\r\n任职要求：\r\n1. 熟悉 TypeScript',
      keywords: ['React', ' React ', '前端开发', '', null],
      responsibilities: ['负责 React 页面开发', { text: '参与组件库建设' }, '负责 React 页面开发'],
      requirements: ['熟悉 TypeScript', '熟悉 TypeScript', '了解 Node.js'],
      skills: ['React', 'TypeScript', 'React']
    }
  };
  const { fetchImpl, getCaptured } = makeFetchReturning(payload);
  await withLiveApp(
    fetchImpl,
    async (ctx) => {
      const before = await ctx.req('GET', '/api/state');
      const r = await ctx.req('POST', '/api/jobs/parse-image', {
        filename: '岗位截图.png',
        base64: PNG_BASE64
      });
      assert.equal(r.status, 200);
      const { fields } = r.json;
      assert.deepEqual(Object.keys(fields).sort(), [
        'company',
        'jdText',
        'keywords',
        'location',
        'requirements',
        'responsibilities',
        'salary',
        'skills',
        'title'
      ]);
      assert.equal(fields.title, '前端开发工程师');
      assert.equal(fields.company, '星河科技有限公司');
      assert.equal(fields.location, '杭州');
      assert.equal(fields.salary, '20k-35k');
      assert.equal(
        fields.jdText,
        '岗位职责：\n1. 负责 React 页面开发\n\n任职要求：\n1. 熟悉 TypeScript'
      );
      assert.equal(typeof fields.jdText, 'string');
      assert.deepEqual(fields.keywords, ['React', '前端开发']);
      assert.deepEqual(fields.responsibilities, ['负责 React 页面开发', '参与组件库建设']);
      assert.deepEqual(fields.requirements, ['熟悉 TypeScript', '了解 Node.js']);
      assert.deepEqual(fields.skills, ['React', 'TypeScript']);
      for (const key of ['keywords', 'responsibilities', 'requirements', 'skills']) {
        assert.ok(Array.isArray(fields[key]), `${key} 应为数组`);
        assert.ok(fields[key].every((item) => typeof item === 'string'), `${key} 应为字符串数组`);
      }

      const captured = getCaptured();
      assert.ok(captured, '应调用注入的 fetchImpl');
      assert.equal(captured.url, `${FAKE_BASE_URL}/chat/completions`);
      assert.equal(captured.options.method, 'POST');
      assert.equal(captured.options.headers.Authorization, `Bearer ${FAKE_KEY}`);
      assert.equal(captured.body.model, 'qwen-vl-plus');
      assert.equal('response_format' in captured.body, false, '视觉任务不应传 response_format');
      assert.equal(captured.body.messages.length, 2);
      assert.equal(captured.body.messages[0].role, 'system');
      assert.ok(/[\u4e00-\u9fa5]/.test(captured.body.messages[0].content));
      assert.ok(captured.body.messages[0].content.includes('JSON'));
      assert.equal(captured.body.messages[1].role, 'user');
      const userParts = captured.body.messages[1].content;
      assert.ok(Array.isArray(userParts));
      const textPart = userParts.find((p) => p && p.type === 'text');
      const imagePart = userParts.find((p) => p && p.type === 'image_url');
      assert.ok(textPart && typeof textPart.text === 'string');
      assert.ok(textPart.text.includes('jdText'));
      assert.ok(textPart.text.includes('fields'));
      assert.ok(/[\u4e00-\u9fa5]/.test(textPart.text));
      assert.ok(imagePart && imagePart.image_url && typeof imagePart.image_url.url === 'string');
      assert.equal(imagePart.image_url.url, `data:image/png;base64,${PNG_BASE64}`);

      // 解析截图不落库
      const after = await ctx.req('GET', '/api/state');
      assert.deepEqual(after.json.jobs, before.json.jobs);
    },
    { visionModel: 'qwen-vl-plus' }
  );
});

test('岗位截图：data URL 带前缀也能解析，模型使用 settings.visionModel，缺省字段补空数组', async () => {
  const payload = {
    fields: {
      title: '产品经理',
      company: '示例公司',
      jdText: '',
      skills: ['Axure']
    }
  };
  const { fetchImpl, getCaptured } = makeFetchReturning(payload);
  await withLiveApp(
    fetchImpl,
    async (ctx) => {
      const r = await ctx.req('POST', '/api/jobs/parse-image', {
        filename: '截图.txt',
        base64: `data:image/jpeg;base64,${PNG_BASE64}`
      });
      assert.equal(r.status, 200);
      assert.deepEqual(r.json.fields, {
        title: '产品经理',
        company: '示例公司',
        location: '',
        salary: '',
        jdText: '',
        keywords: [],
        responsibilities: [],
        requirements: [],
        skills: ['Axure']
      });
      const captured = getCaptured();
      assert.ok(captured);
      assert.equal(captured.body.model, 'qwen-vl-max');
      const imagePart = captured.body.messages[1].content.find((p) => p && p.type === 'image_url');
      assert.equal(imagePart.image_url.url, `data:image/jpeg;base64,${PNG_BASE64}`);
    },
    { visionModel: 'qwen-vl-max' }
  );
});

test('岗位截图：视觉调用失败（401/403/400/坏 JSON/超时/结构无效）返回 400 VISION_UNAVAILABLE 且不泄露 Key', async () => {
  const cases = [
    {
      name: '401',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: `Invalid API key ${FAKE_KEY}` } }), { status: 401 }),
      expect: ['HTTP 401', '拒绝访问']
    },
    {
      name: '403',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: `Forbidden ${FAKE_KEY}` } }), { status: 403 }),
      expect: ['HTTP 403', '拒绝访问']
    },
    {
      name: '400 权限不足/模型不可用',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: `Model denied for ${FAKE_KEY}` } }), { status: 400 }),
      expect: ['HTTP 400']
    },
    {
      name: '坏 JSON',
      fetchImpl: async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: '这不是 JSON 内容' } }] }), { status: 200 }),
      expect: ['JSON']
    },
    {
      name: '超时',
      fetchImpl: async () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      },
      expect: ['超时']
    }
  ];

  for (const c of cases) {
    await withLiveApp(c.fetchImpl, async (ctx) => {
      const r = await ctx.req('POST', '/api/jobs/parse-image', { filename: 'jd.png', base64: PNG_BASE64 });
      assert.equal(r.status, 400, c.name);
      assert.equal(r.json.error.code, 'VISION_UNAVAILABLE', c.name);
      assert.ok(r.json.error.message.startsWith('岗位截图识别失败：'), c.name);
      assert.ok(r.json.error.message.endsWith(VISION_UNAVAILABLE_SUFFIX), `${c.name}: ${r.json.error.message}`);
      assert.ok(/[\u4e00-\u9fa5]/.test(r.json.error.message), c.name);
      for (const word of c.expect) {
        assert.ok(r.json.error.message.includes(word), `${c.name} 应包含 ${word}: ${r.json.error.message}`);
      }
      assert.equal(r.json.error.message.includes(FAKE_KEY), false, `${c.name} 不应泄露完整 Key`);
      assert.equal(r.text.includes(FAKE_KEY), false, `${c.name} 响应不应泄露完整 Key`);
    });
  }

  // 视觉模型返回合法 JSON 但缺少 fields 结构
  const { fetchImpl } = makeFetchReturning({ foo: 'bar' });
  await withLiveApp(fetchImpl, async (ctx) => {
    const r = await ctx.req('POST', '/api/jobs/parse-image', { filename: 'jd.png', base64: PNG_BASE64 });
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'VISION_UNAVAILABLE');
    assert.ok(r.json.error.message.includes('缺少 fields'));
    assert.ok(r.json.error.message.endsWith(VISION_UNAVAILABLE_SUFFIX));
  });
});

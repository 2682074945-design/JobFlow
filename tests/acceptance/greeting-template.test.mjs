// W4 验收：W3 话术模板纯模块（识别/填充/样本防泄漏/手改另存）；未实现时 [PENDING_INTEGRATION]。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFixture, readTextFixture, requireModule, pending, clone } from './support.mjs';

const REQUIRED = ['DYNAMIC_FIELDS', 'DEFAULT_GREETING_TEMPLATE', 'parseGreetingTemplate', 'fillGreetingTemplate', 'validateFilledGreeting', 'detectSampleLeak', 'fromTextToTemplate', 'mergeTemplateContext'];

async function loadGreeting() {
  const mod = await requireModule('packages/jobs/greeting-template.mjs', 'W3 话术模板 packages/jobs/greeting-template.mjs');
  const missing = REQUIRED.filter((name) => !(name in mod));
  if (missing.length) pending(`W3 packages/jobs/greeting-template.mjs 缺少导出：${missing.join(', ')}`);
  return mod;
}

function templateContext() {
  const profile = readFixture('profile.json').profile;
  const job = readFixture('jobs.json').jobs.find((j) => j.id === 'job_ai_pm');
  return {
    profile,
    resume: { id: 'res_master', content: profile },
    job,
    identitySource: 'resume',
    omitLocationTitle: true,
    overrides: {}
  };
}

function filledText(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value.text === 'string') return value.text;
  if (value && value.preview && typeof value.preview.text === 'string') return value.preview.text;
  return '';
}

test('W3 解析：固定/动态段识别、保留标点换行编号、样例值记录、确定性一致', async () => {
  const mod = await loadGreeting();
  assert.ok(mod.DYNAMIC_FIELDS && typeof mod.DYNAMIC_FIELDS === 'object');
  assert.ok(mod.DEFAULT_GREETING_TEMPLATE && Array.isArray(mod.DEFAULT_GREETING_TEMPLATE.segments));
  const raw = readTextFixture('greeting-reference.txt');
  const a = mod.parseGreetingTemplate(raw);
  const b = mod.parseGreetingTemplate(raw);
  assert.deepEqual(a, b, '同一输入应确定性一致');
  const tpl = a.template || a;
  const segments = tpl.segments || [];
  assert.ok(segments.some((s) => s.kind === 'fixed'));
  assert.ok(segments.some((s) => s.kind === 'dynamic'));
  const fixedText = segments.filter((s) => s.kind === 'fixed').map((s) => s.text || '').join('');
  assert.ok(fixedText.includes('1.') && fixedText.includes('2.'), '编号应保留');
  assert.ok(fixedText.includes('\n') || segments.some((s) => String(s.text || '').includes('\n')), '换行应保留');
  assert.ok(/[，。！]/.test(fixedText), '标点应保留');
  const samples = tpl.sampleValues || a.sampleValues || [];
  assert.ok(Array.isArray(samples) && samples.length >= 1, '应记录样例值');
  assert.ok(samples.some((x) => String(x).includes('张三') || String(x).includes('某某旧公司') || String(x).includes('13900000000')), `样例值应包含旧示例：${samples.join(',')}`);
});

test('W3 填充：身份取经历库、经历优先、默认不写城市/求职意向、不照搬样例个人信息/公司/旧岗位', async () => {
  const mod = await loadGreeting();
  const parsed = mod.parseGreetingTemplate(readTextFixture('greeting-reference.txt'));
  const template = parsed.template || parsed;
  const ctx = templateContext();
  const tries = [
    () => mod.fillGreetingTemplate(template, ctx),
    () => mod.fillGreetingTemplate({ ...ctx, template }),
    () => mod.fillGreetingTemplate(template, ctx.job, ctx.profile, ctx.resume)
  ];
  let value = null;
  let lastErr = '';
  for (const fn of tries) {
    try {
      const v = fn();
      if (filledText(v)) { value = v; break; }
    } catch (err) { lastErr = err.message; }
  }
  if (!value) throw new Error(`fillGreetingTemplate 调用失败：${lastErr}`);
  const text = filledText(value);
  assert.ok(text.includes('林知夏'), `应填入经历库姓名：${text}`);
  assert.ok(text.includes('AI 产品经理') || text.includes('AI产品经理'), '应填入岗位');
  for (const forbidden of ['杭州', '求职意向', '期望在杭州', '目前在杭州', '张三', '某某旧公司', '旧岗位', '13900000000', '北京']) {
    assert.ok(!text.includes(forbidden), `不应出现 ${forbidden}：${text}`);
  }
  assert.ok(text.includes('1.') && text.includes('2.'), '输出应保留编号');
  assert.ok(text.includes('\n'), '输出应保留换行');
});

test('W3 防泄漏与手改另存：detectSampleLeak 命中样例值；fromTextToTemplate 将当前值转动态占位', async () => {
  const mod = await loadGreeting();
  const leak = mod.detectSampleLeak('您好，我是张三，曾在某某旧公司任职。', ['张三', '某某旧公司']);
  const leakHit = Array.isArray(leak) ? leak.length > 0 : (typeof leak === 'object' && leak !== null ? Boolean(leak.leaked || leak.hit || leak.ok === false || (leak.matches && leak.matches.length)) : Boolean(leak));
  assert.equal(leakHit, true, `应检测到样例泄漏：${JSON.stringify(leak)}`);
  const clean = mod.detectSampleLeak('您好，我是林知夏，看到示例未来科技正在招聘AI产品经理。', ['张三', '某某旧公司']);
  const cleanHit = Array.isArray(clean) ? clean.length > 0 : (typeof clean === 'object' && clean !== null ? Boolean(clean.leaked || clean.hit || clean.ok === false || (clean.matches && clean.matches.length)) : Boolean(clean));
  assert.equal(cleanHit, false, `干净文本不应误报：${JSON.stringify(clean)}`);

  const ctx = templateContext();
  const tries = [
    () => mod.fromTextToTemplate('您好，我是林知夏，看到示例未来科技正在招聘AI产品经理。\n1. 期待沟通！', { name: '手改模板', context: ctx }),
    () => mod.fromTextToTemplate({ name: '手改模板', text: '您好，我是林知夏，看到示例未来科技正在招聘AI产品经理。\n1. 期待沟通！', ...ctx }),
    () => mod.fromTextToTemplate('您好，我是林知夏，看到示例未来科技正在招聘AI产品经理。\n1. 期待沟通！', ctx)
  ];
  let rawRes = null;
  let tpl = null;
  let lastErr = '';
  for (const fn of tries) {
    try {
      const v = fn();
      if (v && (v.template || v.segments)) { rawRes = v; tpl = v.template || v; break; }
    } catch (err) { lastErr = err.message; }
  }
  if (!tpl) throw new Error(`fromTextToTemplate 调用失败：${lastErr}`);
  assert.ok(Array.isArray(tpl.segments));
  assert.ok(tpl.segments.some((s) => s.kind === 'dynamic'), '当前值应转为动态占位');
  const samples = (Array.isArray(tpl.sampleValues) && tpl.sampleValues.length) ? tpl.sampleValues : (rawRes?.sampleValues || []);
  assert.ok(Array.isArray(samples) && samples.length >= 1, '应记录内存 sampleValues 防泄漏（且不落库）');
});

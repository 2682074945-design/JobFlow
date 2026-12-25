#!/usr/bin/env node
// W4 独立验收 E2E 调度器：临时服务 + 本地模型桩 + 本机 Chrome；输出 passed / pending / failed（pending 不计为通过）。
// 用法：node tests/e2e/acceptance-run.mjs [--only resume,greeting,visual]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser, attachErrorCollectors } from './lib.mjs';
import { startLocalServer, importState, readFixture, isPendingError, req } from '../acceptance/support.mjs';

const ONLY = (() => {
  const args = process.argv.slice(2);
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--only' && args[i + 1]) { out.push(...args[i + 1].split(',').map((s) => s.trim()).filter(Boolean)); i += 1; }
  }
  if (!out.length && process.env.ACCEPTANCE_ONLY) out.push(...process.env.ACCEPTANCE_ONLY.split(',').map((s) => s.trim()).filter(Boolean));
  return out;
})();

const MODULES = [
  ['resume', './acceptance-resume.mjs'],
  ['greeting', './acceptance-greeting.mjs'],
  ['visual', './acceptance-visual.mjs']
];

async function main() {
  const results = [];
  const shotsDir = process.env.ACCEPTANCE_SHOTS_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-acceptance-shots-'));
  let server = null;
  let browser = null;
  let context = null;
  try {
    server = await startLocalServer();
    const imported = await req(server.baseUrl, 'POST', '/api/data/import', { data: readFixture('state.json') });
    if (imported.status !== 200) throw new Error(`导入验收状态失败：${imported.status} ${imported.text}`);
    const launched = await launchBrowser();
    browser = launched.browser;
    context = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'zh-CN' });
    const errors = [];
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    attachErrorCollectors(page, errors);
    const reporter = {
      shotsDir,
      async step(name, fn) {
        try {
          await fn();
          results.push({ name, status: 'passed' });
          console.log(`✓ ${name}`);
        } catch (err) {
          if (isPendingError(err)) {
            const message = err.message || String(err);
            results.push({ name, status: 'pending', message });
            console.log(`- 待联调 ${name} — ${message}`);
          } else {
            const message = err && err.message ? err.message : String(err);
            results.push({ name, status: 'failed', message });
            console.log(`✗ ${name} — ${message}`);
            try {
              const safe = name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 60);
              const file = path.join(shotsDir, `${Date.now()}-${safe}.png`);
              await page.screenshot({ path: file, fullPage: true });
              console.log(`  截图：${file}`);
            } catch { /* ignore */ }
          }
        }
      },
      page,
      errors
    };
    for (const [key, rel] of MODULES) {
      if (ONLY.length && !ONLY.includes(key)) continue;
      const mod = await import(rel);
      if (typeof mod.run !== 'function') throw new Error(`${rel} 缺少 run 导出`);
      await mod.run({ browser, context, page, baseUrl: server.baseUrl, server, reporter });
    }
    if (errors.length) {
      results.push({ name: '[E2E] console/page 错误', status: 'failed', message: errors.join(' | ') });
      console.log(`✗ console/page 错误：${errors.join(' | ')}`);
    }
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    results.push({ name: '[E2E 启动/调度]', status: 'failed', message });
    console.log(`✗ 调度失败：${message}`);
  } finally {
    try { if (context) await context.close(); } catch { /* ignore */ }
    try { if (browser) await browser.close(); } catch { /* ignore */ }
    try { if (server) await server.close(); } catch { /* ignore */ }
  }
  const passed = results.filter((r) => r.status === 'passed').length;
  const pending = results.filter((r) => r.status === 'pending').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  console.log(`\n—— 验收 E2E 总结 ——\n通过 ${passed}，待联调 ${pending}，失败 ${failed}（待联调不计为通过）`);
  if (pending) {
    console.log('待联调项：');
    for (const r of results.filter((x) => x.status === 'pending')) console.log(`  - ${r.name}: ${r.message}`);
  }
  if (failed) {
    console.log('失败项：');
    for (const r of results.filter((x) => x.status === 'failed')) console.log(`  - ${r.name}: ${r.message}`);
    process.exit(1);
  }
  process.exit(pending > 0 ? 2 : 0);
}

main().catch((err) => {
  console.error('验收 E2E 异常：', err);
  process.exit(1);
});

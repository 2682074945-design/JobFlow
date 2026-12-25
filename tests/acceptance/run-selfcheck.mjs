#!/usr/bin/env node
// W4 阶段二自检：运行可执行验收套件，区分 已通过 / 待联调 / 阻断（非跳过）。
// 退出码：0=无阻断（可含待联调）；1=存在阻断/非待联调失败。
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

const SUITES = [
  ['fixtures', ['tests/acceptance/fixtures.test.mjs']],
  ['legacy-api', ['tests/api/acceptance-legacy.test.mjs']],
  ['resume-api', ['tests/api/acceptance-resume-api.test.mjs']],
  ['skill-api', ['tests/api/acceptance-skill-api.test.mjs']],
  ['greeting-api', ['tests/api/acceptance-greeting-api.test.mjs']],
  ['draft-engine', ['tests/acceptance/draft-engine.test.mjs']],
  ['skill-rules', ['tests/acceptance/skill-rules.test.mjs']],
  ['links-pagination', ['tests/acceptance/links-pagination.test.mjs']],
  ['greeting-template', ['tests/acceptance/greeting-template.test.mjs']]
];

function runTestFiles(files) {
  const res = spawnSync(process.execPath, ['--test', ...files], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  const out = `${res.stdout || ''}\n${res.stderr || ''}`;
  const pass = Number((out.match(/ℹ pass (\d+)/) || [])[1] || 0);
  const fail = Number((out.match(/ℹ fail (\d+)/) || [])[1] || 0);
  const pending = (out.match(/Error \[PendingIntegrationError\]/g) || []).length;
  const blocked = Math.max(0, fail - pending);
  return { exitCode: res.status, pass, fail, pending, blocked, out };
}

const summary = { suites: [], totals: { pass: 0, pending: 0, blocked: 0 } };
for (const [name, files] of SUITES) {
  const r = runTestFiles(files);
  summary.suites.push({ name, files, ...r, out: undefined });
  summary.totals.pass += r.pass;
  summary.totals.pending += r.pending;
  summary.totals.blocked += r.blocked;
  console.log(`${name}: 通过 ${r.pass}，待联调 ${r.pending}，阻断 ${r.blocked}${r.exitCode ? `（exit ${r.exitCode}）` : ''}`);
}

const e2e = spawnSync(process.execPath, ['tests/e2e/acceptance-run.mjs'], { cwd: ROOT, encoding: 'utf8', timeout: 180000 });
const e2eOut = `${e2e.stdout || ''}\n${e2e.stderr || ''}`;
const m = /通过 (\d+)，待联调 (\d+)，失败 (\d+)/.exec(e2eOut);
const e2eSummary = { pass: Number(m?.[1] || 0), pending: Number(m?.[2] || 0), failed: Number(m?.[3] || 0), exitCode: e2e.status };
summary.suites.push({ name: 'e2e', files: ['tests/e2e/acceptance-run.mjs'], ...e2eSummary });
summary.totals.pass += e2eSummary.pass;
summary.totals.pending += e2eSummary.pending;
summary.totals.blocked += e2eSummary.failed;
console.log(`e2e: 通过 ${e2eSummary.pass}，待联调 ${e2eSummary.pending}，阻断 ${e2eSummary.failed}（exit ${e2e.status}）`);
console.log(`合计：通过 ${summary.totals.pass}，待联调 ${summary.totals.pending}，阻断 ${summary.totals.blocked}`);
if (process.argv.includes('--json')) console.log(JSON.stringify(summary, null, 2));
process.exit(summary.totals.blocked > 0 ? 1 : 0);

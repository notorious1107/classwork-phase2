import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectTests } from './discover.mjs';

const root = process.cwd();
const scripts = fileURLToPath(new URL('.', import.meta.url));
const catalog = JSON.parse(readFileSync(resolve(root, 'tests/scenarios.json'), 'utf8'));
const [mode = 'node', ...args] = process.argv.slice(2);
const value = args.length === 1 && !args[0].startsWith('-') ? args[0]
  : args.length === 2 && args[0] === '--file' ? args[1] : undefined;
if (args.length && !value) throw new Error('用法：<层名> [--file tests/…]');
const file = value?.replaceAll('\\', '/');

function node(args, env = {}) {
  const child = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  if (child.error) throw child.error;
  return child.status === 0;
}

function reconcile(expected, actual) {
  const remaining = new Map(expected.map(c => [c.id, c.file]));
  if (remaining.size !== expected.length) throw new Error('登记表包含重复 ID');
  for (const row of actual) {
    if (!row.id || remaining.get(row.id) !== row.file || row.status !== 'pass') {
      throw new Error([row.file, row.id || row.title, row.status, '未通过或未正确登记'].join(' '));
    }
    remaining.delete(row.id);
  }
  if (remaining.size) throw new Error('漏跑 ' + [...remaining].map(([id, path]) => path + ' [' + id + ']').join(', '));
}

function runLayer(layer, tz) {
  const files = selectTests(root, { layer, file });
  const expected = catalog.cases.filter(c => c.layer !== 'browser' && (!file || c.file === file) && (!layer || c.layer === layer));
  const registered = new Set(expected.map(c => c.file));
  for (const path of files) if (!registered.has(path)) throw new Error('未登记的文件 ' + path);
  for (const path of registered) if (!files.includes(path)) throw new Error('未发现的文件 ' + path);
  mkdirSync('test-results', { recursive: true });
  const report = resolve('test-results', [layer || 'node', (tz || 'local').replaceAll('/', '-'), randomUUID()].join('-') + '.json');
  const ok = node(['--experimental-sqlite', '--test', '--test-concurrency=3', '--test-reporter', new URL('./case-reporter.mjs', import.meta.url).href, ...files],
    { CLASSWORK_CASE_RESULTS: report, ...(tz ? { TZ: tz } : {}) });
  reconcile(expected, JSON.parse(readFileSync(report, 'utf8')));
  if (!ok) throw new Error('测试进程失败 ' + report);
  console.log(files.length + ' 个文件，' + expected.length + ' 项通过。' + report);
}

function runBrowser() {
  const expected = catalog.cases.filter(c => c.layer === 'browser' && (!file || c.file === file));
  const files = selectTests(root, { layer: 'browser', file });
  const registered = [...new Set(expected.map(c => c.file))].sort();
  if (JSON.stringify(registered) !== JSON.stringify(files)) throw new Error('浏览器登记文件不一致 ' + registered + ' / ' + files);
  mkdirSync('test-results', { recursive: true });
  const report = resolve('test-results', 'chromium-' + randomUUID() + '.json');
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const ok = node([cli, 'test', '--config=playwright.config.mjs', ...files], { CLASSWORK_BROWSER_RESULTS: report });
  const actual = [];
  function visit(suite) {
    for (const spec of suite.specs || []) {
      for (const t of spec.tests) {
        actual.push({ file: 'tests/browser/' + spec.file, title: spec.title, id: /^\[([^\]]+)\]/.exec(spec.title)?.[1],
          status: t.results.at(-1)?.status === 'passed' ? 'pass' : t.status });
      }
    }
    for (const child of suite.suites || []) visit(child);
  }
  visit(JSON.parse(readFileSync(report, 'utf8')));
  reconcile(expected, actual);
  if (!ok) throw new Error('Chromium 测试失败 ' + report);
}

if (mode === 'browser') {
  runBrowser();
} else if (mode === 'all' || mode === 'tz') {
  if (mode === 'all' && !node([resolve(scripts, 'check.mjs')])) process.exit(1);
  for (const tz of ['Asia/Shanghai', 'America/Los_Angeles']) runLayer(undefined, tz);
  if (mode === 'all') runBrowser();
} else {
  runLayer(mode === 'node' ? undefined : mode);
}

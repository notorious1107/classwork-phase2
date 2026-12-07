import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('[runner-discovery] 递归执行并报告漏跑、跳过、重复、失败与语法错误', () => {
  const root = mkdtempSync(join(tmpdir(), 'classwork-runner-'));
  const file = 'tests/unit/nested/case.test.mjs';
  const entry = { id: 'probe', layer: 'unit', file };
  const register = cases => writeFileSync(join(root, 'tests/scenarios.json'), JSON.stringify({ cases }));
  const source = statement => writeFileSync(join(root, file), "import {test} from 'node:test';\n" + statement);
  function run(name, args = [], error) {
    const script = fileURLToPath(new URL('../../scripts/' + name + '.mjs', import.meta.url));
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const child = spawnSync(process.execPath, [script, ...args], { cwd: root, env, encoding: 'utf8' });
    const output = child.stdout + child.stderr;
    assert.equal(child.status === 0, !error, output);
    if (error) assert.match(output, error);
  }
  try {
    for (const dir of ['backend/deep', 'frontend', 'scripts', 'tests/unit/nested']) mkdirSync(join(root, dir), { recursive: true });
    register([entry]);
    source("test('[probe] nested', () => {});");
    run('run-tests', ['node']);
    run('run-tests', ['unit', file]);
    run('run-tests', ['node', '--file', 'missing'], /missing/);
    register([entry, { ...entry, id: 'missing', file: 'tests/lost.test.mjs' }]);
    run('run-tests', ['node'], /lost\.test/);
    register([entry, entry]);
    run('run-tests', ['node'], /重复/);
    register([entry]);
    source("test.skip('[probe] nested', () => {});");
    run('run-tests', ['node'], /probe.*skip/);
    source("test('[probe] nested', () => { throw Error('failed probe') });");
    run('run-tests', ['node'], /failed probe/);
    writeFileSync(join(root, 'backend/deep/bad.mjs'), 'const = ;');
    run('check', [], /bad\.mjs/);
    writeFileSync(join(root, 'backend/deep/bad.mjs'), 'export const ok = true;');
    for (const dir of ['backend/controllers','backend/dao','frontend/modules/pages']) mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, 'backend/dao/probe.mjs'), 'export const value = 1;');
    const controller = join(root, 'backend/controllers/probe.mjs');
    writeFileSync(controller, "import { value } from '../dao/probe.mjs';");
    run('check', [], /controllers\/probe.*依赖方向错误.*dao\/probe/);
    writeFileSync(controller, "export const read = db => db.prepare('SELECT 1');");
    run('check', [], /跨层 SQL/);
    writeFileSync(controller, 'export const value = 1;');
    writeFileSync(join(root, 'frontend/modules/pages/a.mjs'), "import './b.mjs';");
    writeFileSync(join(root, 'frontend/modules/pages/b.mjs'), 'export const value = 1;');
    run('check', [], /pages\/a.*依赖方向错误.*pages\/b/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

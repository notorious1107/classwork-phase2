import { posix } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { walkFiles } from './discover.mjs';

const files = ['backend', 'frontend', 'scripts', 'tests'].flatMap(dir => walkFiles(process.cwd(), dir))
  .filter(file => file.endsWith('.mjs'));
if (existsSync('playwright.config.mjs')) files.push('playwright.config.mjs');
const layers = {
  controllers: ['http/transport','domain/validation','adapters/roster-file'],
  services: ['domain','adapters'],
  dao: ['domain','dao/assignments','db/preview-schema'],
  db: ['db','adapters/passwords'],
  adapters: ['domain/validation'],
  domain: ['domain'],
  http: ['controllers','domain/validation','http']
};

function checkFrontend(file, target) {
  const entry = 'frontend/app.mjs', base = 'frontend/modules/';
  if (!target.startsWith(base)) throw new Error(file + ' 跨出浏览器模块 ' + target);
  const name = target.slice(base.length, -4);
  if (file === entry && name === 'mount-app') return;
  if (file === base + 'mount-app.mjs' && (name.startsWith('pages/') ||
      ['api-client','navigation','ui','deadline','recovery'].includes(name))) return;
  if (file === base + 'paper-summary.mjs' && name === 'ui') return;
  if (file.startsWith(base + 'pages/') && ['ui','navigation','paper-summary','deadline'].includes(name)) return;
  if (file === base + 'pages/student-work.mjs' && name === 'draft-session') return;
  throw new Error(file + ' 依赖方向错误 ' + target);
}

function checkDependencies(file) {
  const source = readFileSync(file,'utf8');
  const layer = file.startsWith('backend/') && file.split('/')[1];
  const allowed = layers[layer];
  const browser = file.startsWith('frontend/') && file !== 'frontend/server.mjs';
  if (allowed && !['dao','db'].includes(layer) && /\bdb\.(prepare|exec)\s*\(/.test(source)) {
    throw new Error(file + ' 包含跨层 SQL');
  }
  const imports = /^[ \t]*(?:import\s*(?:[\w$*,{} \t\r\n]+?\s+from\s*)?|export\s+(?:\*|\{[^}]*\})\s+from\s*)['"]([^'"]+)['"]/gm;
  for (const match of source.matchAll(imports)) {
    const specifier = match[1];
    if (!specifier.startsWith('.')) {
      if (browser) throw new Error(file + ' 浏览器脚本不能导入 ' + specifier);
      if (allowed && !['dao','db'].includes(layer) && specifier === 'node:sqlite') throw new Error(file + ' 直接依赖 SQLite');
      continue;
    }
    const target = posix.normalize(posix.join(posix.dirname(file),specifier));
    if (!existsSync(target)) throw new Error(file + ' 导入不存在的 ' + target);
    const module = target.replace(/^backend\//,'').replace(/\.mjs$/,'');
    if (allowed && !allowed.some(prefix => module === prefix || module.startsWith(prefix + '/'))) {
      throw new Error(file + ' 依赖方向错误 ' + target);
    }
    if (file.startsWith('frontend/')) checkFrontend(file, target);
  }
}

for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(1);
  checkDependencies(file);
}
console.log(files.length + ' 个 JavaScript 文件通过语法与依赖方向检查');

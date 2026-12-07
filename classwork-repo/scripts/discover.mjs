import { readdirSync } from 'node:fs';
import { join } from 'node:path';

export function walkFiles(root, directory = '') {
  const files = [];
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const path = [directory, entry.name].filter(Boolean).join('/');
    if (entry.isDirectory()) files.push(...walkFiles(root, path));
    else if (entry.isFile()) files.push(path);
  }
  return files.sort();
}

export function selectTests(root, { layer, file } = {}) {
  const browser = layer === 'browser';
  const suffix = browser ? '.spec.mjs' : '.test.mjs';
  const files = walkFiles(root, 'tests').filter(path => path.endsWith(suffix) &&
    (!layer || path.startsWith('tests/' + layer + '/')) && (!file || path === file));
  if (!files.length) throw new Error('找不到测试文件 ' + (file || layer || 'tests'));
  return files;
}

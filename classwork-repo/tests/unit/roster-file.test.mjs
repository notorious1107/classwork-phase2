import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { parseRoster } from '../../backend/roster.mjs';

const sample = await readFile(new URL('../../frontend/student-roster-template.xlsx', import.meta.url));

test('[roster-36] CSV 物理行号、BOM、换行、引号及重复行校验，学号不转数字', async () => {
  const rows = await parseRoster('csv', Buffer.from('\uFEFF姓名,学号\r\n张宁,00123\r\n\r\n"张,宁",00124\r\n"跨\r\n行",00125\r\n空学号,\r\n同号甲,77\r\n同号乙,77\r\n'));
  assert.deepEqual(rows.map(r => r.row), [2, 4, 5, 7, 8, 9]);
  assert.equal(rows[0].username, '00123'); assert.deepEqual(rows[0].errors, []); assert.equal(rows[1].name, '张,宁');
  assert.match(rows[2].errors[0], /普通文字/); assert.deepEqual(rows[3].errors, ['学号为空']);
  for (const r of rows.slice(4)) assert.match(r.errors[0], /第 8、9 行重复/);
  for (const value of ['学号,姓名\n"未结束', '学号,姓名\n12,坏"引号', '账号,姓名\n00123,张宁', '学号,学号\n00123,张宁', '学号,姓名\n', '学号,姓名\n' + Array.from({ length: 501 }, (_, i) => `${i},学生`).join('\n')]) {
    await assert.rejects(parseRoster('csv', Buffer.from(value)), e => e.status === 400);
  }
  await assert.rejects(parseRoster('csv', Buffer.from([0xff, 0xfe])), /UTF-8/);
});

test('[roster-48] Excel 样例以文本保存前导零，数字学号和异常范围有明确错误', async () => {
  const entries = await parseRoster('xlsx', sample);
  assert.deepEqual(entries.map(r => [r.username, r.name, r.errors]), [['00123', '张宁', []], ['00124', '张宁', []], ['00125', '李雪', []]]);
  const files = unzipSync(sample), key = 'xl/worksheets/sheet1.xml';
  files[key] = strToU8(strFromU8(files[key]).replace(/(r="A2"[^>]*t=)"str"/, '$1"n"').replace('>00123<', '>123<'));
  const numeric = await parseRoster('xlsx', Buffer.from(zipSync(files)));
  assert.match(numeric[0].errors[0], /学号须为文本/);
  files[key] = strToU8(strFromU8(files[key]).replace('r="A2"', 'r="XFD1048576"'));
  await assert.rejects(parseRoster('xlsx', Buffer.from(zipSync(files))), /行列范围过大/);
  await assert.rejects(parseRoster('xlsx', Buffer.from('不是 Excel')), /有效的 .xlsx/);
});

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const [baseline, candidate] = process.argv.slice(2);
if (!baseline || !candidate) throw new Error('请依次传入基线应用目录和候选应用目录');
const moduleAt = (dir, path) => import(pathToFileURL(resolve(dir, path)));
const { createApp: oldApp } = await moduleAt(baseline, 'backend/app.mjs');
const { createApp: newApp } = await moduleAt(candidate, 'backend/app.mjs');
const { legacyPreviewClass, legacyPreviewSchemas } = await moduleAt(candidate, 'tests/fixtures/previews.mjs');
const { teacherPassword, studentPassword, historyAssignments } = await moduleAt(candidate, 'tests/fixtures/history.mjs');
const { readSheet } = createRequire(resolve(candidate, 'package.json'))('read-excel-file/node');

async function withApp(factory, dbPath, run) {
  const clock = () => Date.parse('2026-11-24T10:00:00Z');
  const { server, db } = await factory({ dbPath, clock });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    function send(path, cookie, method = 'GET', data) {
      return fetch(base + path, { method, headers: {
        ...(cookie && { Cookie: cookie }), ...(data !== undefined && { 'Content-Type': 'application/json' })
      }, body: data === undefined ? undefined : JSON.stringify(data) });
    }
    async function login(username, password) {
      const response = await send('/login', undefined, 'POST', { username, password });
      assert.equal(response.status, 200, username);
      await response.json();
      return response.headers.get('set-cookie').split(';')[0];
    }
    async function api(status, path, cookie, method, data) {
      const response = await send(path, cookie, method, data);
      const value = await response.json();
      assert.equal(response.status, status, path + ' ' + JSON.stringify(value));
      return value;
    }
    return await run({ api, login, send });
  } finally {
    if (server.listening) {
      const stopped = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await stopped;
    }
    db.close();
  }
}

function snapshot(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    const quote = name => '"' + name.replaceAll('"', '""') + '"';
    return Object.fromEntries(tables.map(({ name }) => {
      const columns = db.prepare('PRAGMA table_info(' + quote(name) + ')').all();
      const keys = columns.filter(col => col.pk).sort((a, b) => a.pk - b.pk).map(col => quote(col.name));
      const rows = db.prepare('SELECT * FROM ' + quote(name) + ' ORDER BY ' + (keys.join(',') || 'rowid')).all();
      return [name, rows];
    }));
  } finally { db.close(); }
}

async function exercise({ api, login, send }, remedialToken) {
  const teacher = await login('teacher', teacherPassword), pupil = await login('pupil4', studentPassword);
  const responses = [];
  const work = await api(200, '/assignments/33', pupil);
  const answers = historyAssignments[2].key.slice();
  answers[0] = null;
  const draft = await api(200, '/assignments/33/draft', pupil, 'PUT', { answers, draftRevision: work.draftRevision });
  const conflict = await api(409, '/assignments/33/draft', pupil, 'PUT', { answers: work.answers, draftRevision: work.draftRevision });
  const graded = await api(200, '/assignments/33/submit', pupil, 'POST', { answers, draftRevision: work.draftRevision, allowIncomplete: true });
  assert.equal(graded.score, 90);
  responses.push(work, draft, conflict, graded, await api(200, '/assignments/33/report?classId=1', teacher));

  const file = await send('/assignments/33/report.xlsx?classId=1', teacher);
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.equal(file.status, 200);
  assert.equal(Number(file.headers.get('content-length')), bytes.length);
  responses.push([file.headers.get('content-type'), file.headers.get('content-disposition'), await readSheet(bytes)]);

  const { preview } = await api(200, '/assignment-previews/current', teacher);
  const publish = '/assignment-previews/' + preview.previewId + '/publish';
  const paper = await api(201, publish, teacher, 'POST', {});
  const replay = await api(200, publish, teacher, 'POST', {});
  const original = await api(200, '/assignments/' + paper.id, pupil);
  assert.deepEqual(original.expressions, preview.expressions);
  const openAnswers = original.answers.slice();
  openAnswers[0] = 0;
  const open = await api(200, '/assignments/' + paper.id + '/draft', pupil, 'PUT', { answers: openAnswers, draftRevision: 0 });
  responses.push(preview, paper, replay, original, open);

  const target = '/analytics/remedial-previews/' + remedialToken + '/publish';
  const shortPaper = await api(201, target, teacher, 'POST', {});
  const targetReplay = await api(200, target, teacher, 'POST', {});
  const report = await api(200, '/assignments/' + shortPaper.id + '/report?classId=1', teacher);
  assert.equal(report.questionCount, 5);
  assert.deepEqual(report.students.map(s => s.id), [3]);
  responses.push(shortPaper, targetReplay, report, await api(404, '/assignments/' + shortPaper.id, pupil));
  for (const cookie of [teacher, pupil]) {
    await api(200, '/logout', cookie, 'POST', {});
    await api(401, '/me', cookie);
  }
  return { responses, openId: paper.id };
}

const dir = await mkdtemp(join(tmpdir(), 'classwork-version-check-'));
try {
  const seed = join(dir, 'seed.sqlite'), oldDb = join(dir, 'old.sqlite'), newDb = join(dir, 'new.sqlite');
  await legacyPreviewClass(seed, legacyPreviewSchemas[1]);
  const token = await withApp(oldApp, seed, async ({ api, login }) => {
    const teacher = await login('teacher', teacherPassword);
    const preview = await api(201, '/analytics/remedial-previews', teacher, 'POST', {
      classId: 1, assignmentId: 11, questionNumber: 1, studentIds: [3]
    });
    await api(200, '/logout', teacher, 'POST', {});
    return preview.previewId;
  });
  await Promise.all([copyFile(seed, oldDb), copyFile(seed, newDb)]);
  const expected = await withApp(oldApp, oldDb, http => exercise(http, token));
  const actual = await withApp(newApp, newDb, http => exercise(http, token));
  assert.deepEqual(actual, expected);
  const reference = snapshot(oldDb);
  assert.equal(Object.keys(reference).length, 14);
  assert.deepEqual(snapshot(newDb), reference);
  console.log(actual.responses.length + ' 组 HTTP 与工作簿结果一致，14 张表逐行逐列一致。');

  const path = '/assignments/' + actual.openId;
  await withApp(oldApp, newDb, async ({ api, login }) => {
    const pupil = await login('pupil4', studentPassword);
    assert.equal((await api(200, '/assignments/33', pupil)).score, 90);
    const work = await api(200, path, pupil);
    assert.equal(work.answers[0], 0);
    assert.equal(work.draftRevision, 1);
    work.answers[1] = 7;
    const saved = await api(200, path + '/draft', pupil, 'PUT', { answers: work.answers, draftRevision: 1 });
    assert.equal(saved.draftRevision, 2);
    await api(200, '/logout', pupil, 'POST', {});
  });
  await withApp(newApp, newDb, async ({ api, login }) => {
    const pupil = await login('pupil4', studentPassword);
    const work = await api(200, path, pupil);
    assert.deepEqual(work.answers.slice(0, 2), [0, 7]);
    assert.equal(work.draftRevision, 2);
    await api(200, '/logout', pupil, 'POST', {});
  });
  snapshot(newDb);
  console.log('旧版读回 90 分及新版草稿，新版读回旧版续写的 [0,7]、版本 2。快检与外键检查通过。');
} finally { await rm(dir, { recursive: true, force: true }); }

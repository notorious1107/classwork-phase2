import { test } from 'node:test';
import assert from 'node:assert/strict';
import { practiceCategories } from '../../backend/domain/papers.mjs';
import { createHistoryClass, teacherPassword, snapshot, studentPassword } from '../fixtures/history.mjs';
import { DatabaseSync } from 'node:sqlite';
import { withBook } from '../fixtures/corrections.mjs';
import { legacyPreviewClass, legacyPreviewSchemas, withPreview } from '../fixtures/previews.mjs';


test('[corrections-30] 沿用旧订正表，逐题接续编号并保留原答案、时间和请求记录', async () => {
  const requests = '/mistakes/33/1/attempts';
  await withBook(async ({ request, login, restart }) => {
    const pupil = await login('pupil3', studentPassword);
    const history = await request(requests, pupil);
    assert.equal(history.status, 200);
    assert.deepEqual(history.body.map(a => [a.attemptNumber, a.answer, a.submittedAt]), [
      [1, 0, '2026-10-01T08:00:00Z'], [2, 27, '2026-10-02T08:00:00Z']
    ]);
    const again = await request(requests, pupil, 'POST', { answer: 27, requestId: 'legacy-request-002' });
    assert.equal(again.status, 200);
    assert.equal(again.body.attempt.attemptNumber, 2);
    const next = await request(requests, pupil, 'POST', { answer: 27, requestId: 'review-attempt-003' });
    assert.equal(next.status, 201);
    assert.equal(next.body.attempt.attemptNumber, 3);
    const reopened = await restart();
    assert.equal((await request(requests, pupil)).body.length, 3);
    assert.deepEqual(reopened.prepare('PRAGMA foreign_key_check').all(), []);
  }, async path => {
    await createHistoryClass(path);
    const db = new DatabaseSync(path);
    try {
      db.exec(`CREATE TABLE correction_attempts (
        id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES users(id),
        assignment_id INTEGER NOT NULL REFERENCES assignments(id), question_number INTEGER NOT NULL CHECK(question_number > 0),
        answer INTEGER NOT NULL, correct INTEGER NOT NULL CHECK(correct IN (0,1)), created_at TEXT NOT NULL,
        request_key TEXT NOT NULL, UNIQUE(student_id,request_key),
        FOREIGN KEY(assignment_id,student_id) REFERENCES submissions(assignment_id,student_id)
      );`);
      const add = db.prepare('INSERT INTO correction_attempts VALUES (NULL,3,33,1,?,?,?,?)');
      add.run(0, 0, '2026-10-01T08:00:00Z', 'legacy-request-001');
      add.run(27, 1, '2026-10-02T08:00:00Z', 'legacy-request-002');
    } finally { db.close(); }
  });
});

test('[previews-104] 接续每位老师一行的旧预览表，保留已有发布关联和旧原题草稿成绩', async t => {
  for (const [index, schema] of legacyPreviewSchemas.entries()) await t.test(`[previews-105-${index + 1}] 旧表形态 ${index + 1}`, async () => {
    await withPreview(async ({ db, request, login, restart }) => {
      const originals = snapshot(db()), oldQuestions = db().prepare('SELECT questions FROM assignments WHERE id=33').get().questions;
      const teacher = await login('teacher', teacherPassword), teacher2 = await login('teacher2', teacherPassword);
      const old = (await request('/assignment-previews/current', teacher)).body.preview;
      assert.equal(old.previewId, 'legacy-preview-1'); assert.equal(old.usesCurrentRules, false); assert.deepEqual(old.questions, JSON.parse(oldQuestions));
      const oldPublished = await request('/assignment-previews/legacy-preview-9/publish', teacher2, 'POST', {});
      assert.equal(oldPublished.status, 200); assert.equal(oldPublished.body.id, 22);
      const continued = await request(`/assignment-previews/${old.previewId}/publish`, teacher, 'POST', {});
      assert.equal(continued.status, 201); assert.deepEqual(continued.body.questions, old.questions);
      const first = (await request('/assignment-previews', teacher, 'POST', { title: '升级后预览', category: 'composite', selectedCategories: practiceCategories, questionCount: 20, difficulty: 'advanced' })).body;
      const changed = (await request('/assignment-previews', teacher, 'POST', first.settings)).body;
      assert.notEqual(first.previewId, changed.previewId); await restart();
      assert.deepEqual((await request('/assignment-previews/current', teacher)).body.preview.questions, changed.questions);
      const result = await request(`/assignment-previews/${changed.previewId}/publish`, teacher, 'POST', {});
      assert.equal(result.status, 201); assert.deepEqual(result.body.questions, changed.questions);
      assert.equal((await request('/assignment-previews/current', teacher2)).body.preview.publishedAssignmentId, 22);
      const after = snapshot(db()); assert.deepEqual(after.users, originals.users); assert.deepEqual(after.submissions, originals.submissions);
      assert.deepEqual(after.assignments.filter(a => [11, 22, 33].includes(a.id)), originals.assignments);
      assert.equal((await request('/assignments/22', teacher)).body.difficulty, 'advanced');
    }, path => legacyPreviewClass(path, schema));
  });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReportsDao } from '../../backend/dao/reports.mjs';
import { withDatabase } from '../support/database.mjs';
import { seedAnalytics } from '../fixtures/analytics.mjs';

test('[dao-report-roster] 转班后全卷名单唯一、原班保留草稿', async () => {
  await withDatabase(null, db => {
    const {a,ids} = seedAnalytics(db), dao = createReportsDao(db);
    db.prepare('UPDATE users SET class_id=2 WHERE id=?').run(ids.draft);
    const all = dao.listReportStudents(a,null,true), first = dao.listReportStudents(a,1,true);
    assert.deepEqual(all.map(s=>s.id),Object.values(ids));
    const draft = first.find(s=>s.id===ids.draft);
    assert.equal(draft.answers[0],0);
    assert.equal(draft.submittedAt,null);
  });
});

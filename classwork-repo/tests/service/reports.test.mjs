import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServices } from '../../backend/services.mjs';
import { withDatabase } from '../support/database.mjs';
import { seedAnalytics } from '../fixtures/analytics.mjs';

test('[service-reports] 分班及全卷报告使用同一卷的原名单', async () => {
  await withDatabase(null, db => {
    const {a,ids} = seedAnalytics(db), {reports} = createServices({db});
    const teacher = { user:{id:1,role:'teacher'} };
    db.prepare('UPDATE users SET class_id=2 WHERE id=?').run(ids.lin);
    assert.equal(reports.getReport(teacher,a,{classId:'1'}).average,90);
    assert.equal(reports.getReport(teacher,a,{}).total,5);
    assert.throws(()=>reports.getReport({user:{role:'student'}},a,{}),/无权/);
  });
});

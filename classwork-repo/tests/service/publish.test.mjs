import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDatabase } from '../support/database.mjs';
import { createServices } from '../../backend/services.mjs';

test('[service-publish] 预览按教师隔离，重复确认沿用题序和作业号', async () => {
  await withDatabase(null, db => {
    const {assignments} = createServices({db}), session = {user:{id:1,role:'teacher'}};
    const before = assignments.createPreview(session,{title:'试卷'});
    assert.throws(()=>assignments.publishPreview({user:{id:2,role:'teacher'}},before.previewId),/预览/);
    const first = assignments.publishPreview(session,before.previewId);
    assert.deepEqual(first.report.questions,before.questions);
    assert.equal(first.created,true);
    const replay = assignments.publishPreview(session,before.previewId);
    assert.equal(replay.created,false); assert.equal(replay.report.id,first.report.id);
  });
});

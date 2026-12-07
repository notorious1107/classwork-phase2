import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withSite } from '../support/site.mjs';
import { client } from '../support/http.mjs';
import { seedAnalytics } from '../fixtures/analytics.mjs';

for (const kind of ['ordinary','remedial']) {
  test('[' + kind + '-rollback] 发布中断后保留预览，重试只生成一份完整作业', async () => {
    await withSite({ logger: { error() {} } }, async site => {
      const db = site.db(), { request, login } = client(site);
      const { a, ids } = seedAnalytics(db), cookie = await login('teacher');
      const targeted = kind === 'remedial';
      const base = targeted ? '/analytics/remedial-previews' : '/assignment-previews';
      const input = targeted ? {assignmentId:a,classId:1,questionNumber:1,studentIds:[ids.lin]} : {title:'回滚校验',classIds:[1,2]};
      const preview = await request(base,cookie,'POST',input);
      assert.equal(preview.status,201);
      const publish = () => request(base + '/' + preview.body.previewId + '/publish',cookie,'POST',{});
      const table = targeted ? 'remedial_previews' : 'assignment_previews';
      const column = targeted ? 'published_id' : 'published_assignment_id';
      const tables = ['assignments','assignment_classes','assignment_roster','remedial_assignments',table];
      const snapshot = () => tables.map(name => db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all());
      const before = snapshot();
      db.exec('CREATE TEMP TRIGGER stop_receipt BEFORE UPDATE OF ' + column + ' ON ' + table +
        " BEGIN SELECT RAISE(ABORT,'test receipt failure'); END");
      try {
        assert.equal((await publish()).status,500);
        assert.deepEqual(snapshot(),before);
      } finally { db.exec('DROP TRIGGER stop_receipt'); }
      const first = await publish(), replay = await publish();
      assert.equal(first.status,201); assert.equal(replay.status,200);
      assert.equal(first.body.id,replay.body.id);
      const roster = db.prepare('SELECT student_id FROM assignment_roster WHERE assignment_id=? ORDER BY student_id').all(first.body.id);
      assert.deepEqual(roster.map(row=>row.student_id),targeted ? [ids.lin] : Object.values(ids));
      assert.equal(db.prepare('SELECT count(*) n FROM assignments').get().n,before[0].length+1);
    });
  });
}

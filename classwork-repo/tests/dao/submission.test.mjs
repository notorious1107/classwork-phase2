import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../../backend/db/open.mjs';
import { createSubmissionsDao } from '../../backend/dao/submissions.mjs';
import { createSandbox } from '../support/database.mjs';
import { insertFixturePaper } from '../fixtures/papers.mjs';

test('[dao-submission] 同版本只写一次，交卷后条件更新失败且重开保留', async () => {
  const box = await createSandbox(); let db;
  try {
    db = await openStore(box.dbPath);
    db.exec("INSERT INTO users(username,name,password_hash,role,class_id) SELECT 'test','小林',password_hash,'student',1 FROM users WHERE id=1");
    const id = insertFixturePaper(db,{title:'卷'}), dao = createSubmissionsDao(db);
    const write = {assignmentId:id,studentId:2,answers:[0],savedAt:'2026-12-01T00:00:00Z',submittedAt:null,score:null,expectedRevision:0};
    assert.equal(dao.saveIfCurrentRevision(write),1);
    assert.equal(dao.saveIfCurrentRevision({...write,answers:[1]}),0);
    assert.equal(dao.saveIfCurrentRevision({...write,expectedRevision:1,submittedAt:write.savedAt,score:0}),1);
    assert.equal(dao.saveIfCurrentRevision({...write,expectedRevision:null}),0);
    db.close(); db = null; db = await openStore(box.dbPath);
    assert.deepEqual(createSubmissionsDao(db).get(id, 2), {
      assignmentId: id, studentId: 2, answers: [0], savedAt: write.savedAt,
      submittedAt: write.savedAt, score: 0, draftRevision: 2
    });
  } finally { db?.close(); await box.dispose(); }
});

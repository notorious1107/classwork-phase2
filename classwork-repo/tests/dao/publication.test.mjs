import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDatabase } from '../support/database.mjs';
import { createAssignmentsDao } from '../../backend/dao/assignments.mjs';
import { runInTransaction } from '../../backend/db/transaction.mjs';
import { samplePaper } from '../fixtures/papers.mjs';

test('[dao-publication] 班级关联失败回滚整卷，下次发布可用', async () => {
  await withDatabase(null, db => {
    const dao = createAssignmentsDao(db), settings = {title:'卷',category:'add-sub-20',knowledgePoints:[],selectedCategories:['add-sub-20'],difficulty:'basic',grade:null};
    const {questions} = samplePaper(), paper = {questions,questionCategories:questions.map(()=>settings.category)};
    const publish = classIds => runInTransaction(db,()=>dao.insertPaper({...settings,classIds},paper,'2026-11-01T12:00:00Z'));
    assert.throws(()=>publish([1,999]),/FOREIGN KEY/);
    assert.equal(dao.hasAny(),false);
    const id = publish([1]); assert.deepEqual(dao.get(id).questions,questions);
    assert.deepEqual(dao.classesOf(id).map(c=>c.id),[1]);
  });
});

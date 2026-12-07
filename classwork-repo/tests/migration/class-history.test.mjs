import { startSite } from '../support/site.mjs';
import { snapshotColumns } from '../fixtures/history.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../backend/app.mjs';
import { solution } from '../../backend/store.mjs';
import { withAnalytics } from '../fixtures/analytics.mjs';
import { createHistoryClass, teacherPassword, snapshot, historyAssignments, historyDraft, studentPassword, createRevisionClass } from '../fixtures/history.mjs';
import { withBook } from '../fixtures/corrections.mjs';
import { withClasswork, withParallelClasses } from '../support/site.mjs';
import { apiClient } from '../support/http.mjs';


test('[analytics-175] 迁入旧班的难度、题量、草稿、原成绩保持不变，转班后历史名单与旧报告一致',async()=>{
  await withAnalytics(async({db,request,login})=>{
    db.prepare("INSERT INTO classes(name) VALUES('二班')").run();db.prepare('UPDATE users SET class_id=2 WHERE id=2').run();
    db.prepare('UPDATE assignments SET question_count=50 WHERE id=33').run();
    const teacher=await login(), before=snapshot(db), analytics=(await request('/analytics?classId=1&from=&to=',teacher)).body;
    assert.equal(analytics.summary.assignmentCount,3);assert.equal(analytics.questions.length,30);
    for(const a of analytics.assignments){
      const report=(await request(`/assignments/${a.assignmentId}?classId=1`,teacher)).body;
      assert.deepEqual([a.total,a.submitted,a.pending,a.average],[report.total,report.submitted,report.pending,report.average]);
    }
    const detail=(await request('/analytics?classId=1&from=&to=&assignmentId=33&questionNumber=2',teacher)).body.selectedQuestion;
    assert.equal(detail.students.find(s=>s.id===4).answer,13);assert.equal(detail.students.find(s=>s.id===4).status,'unsubmitted');
    assert.equal((await request('/analytics?classId=2&from=&to=',teacher)).body.summary.assignmentCount,0);
    assert.deepEqual(snapshot(db),before);
  },true);
});

test('[api-354] INC-001 已有班级在合成迁移库副本上继续使用', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'classwork-import-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const backup = join(dir, 'backup.sqlite'), dbPath = join(dir, 'class.sqlite');
  const before = await createHistoryClass(backup);
  await copyFile(backup, dbPath);
  const { db, server } = await createApp({ dbPath });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { request, login } = apiClient(`http://127.0.0.1:${server.address().port}`);
  try {
    const teacher = await login('teacher', teacherPassword);
    const students = [];
    for (const id of [2, 3, 4]) students.push(await login(`pupil${id}`, studentPassword));
    await t.test('[api-367] 原密码可登录，三份原题、六条成绩与一份草稿按原值读取', async () => {
      const roster = await request('/api/students', { cookie: teacher });
      assert.deepEqual(roster.body.map(s => s.username), ['pupil2', 'pupil3', 'pupil4']);
      const list = await request('/api/assignments', { cookie: teacher });
      assert.equal(list.body.length, 3);
      for (const a of historyAssignments) {
        const report = (await request(`/api/assignments/${a.id}/report`, { cookie: teacher })).body;
        assert.deepEqual(list.body.find(row => row.id === a.id), report);
        assert.equal(report.category, a.category);
        assert.deepEqual(report.questions, a.questions);
        assert.equal(report.submitted, 2); assert.equal(report.pending, 1);
        const stored = before.submissions.filter(s => s.assignment_id === a.id && s.submitted_at);
        assert.equal(report.average, (stored[0].score + stored[1].score) / 2);
        for (const [i, row] of stored.entries()) {
          const cookie = students[i];
          const path = `/api/assignments/${a.id}`;
          const view = (await request(path, { cookie })).body;
          assert.deepEqual(view.answers, JSON.parse(row.answers));
          assert.equal(view.savedAt, row.saved_at); assert.equal(view.submittedAt, row.submitted_at);
          assert.deepEqual(view.results, a.key.map((correctAnswer, j) => ({ correctAnswer, correct: correctAnswer === view.answers[j], missing: false })));
          assert.equal(view.results.filter(r => r.correct).length * 10, row.score);
          assert.equal(view.score, row.score); assert.equal(report.students[i].score, row.score);
          const retry = await request(path + '/submit', { method: 'POST', cookie, data: { answers: a.key } });
          assert.equal(retry.status, 200); assert.deepEqual(retry.body, view);
          assert.equal((await request(path + '/draft', { method: 'PUT', cookie, data: { answers: a.key } })).status, 409);
        }
      }
      assert.deepEqual(snapshot(db), before);
      assert.deepEqual(db.prepare('SELECT difficulty,question_count FROM assignments ORDER BY id').all().map(a => [a.difficulty, a.question_count]), [['basic', 10], ['advanced', 10], [null, 10]]);
    });
    const cookie = students[2];
    await t.test('[api-398] 混合题草稿续答、范围校验、提交与教师汇总', async () => {
      const path = '/api/assignments/33';
      const get = async () => (await request(path, { cookie })).body;
      const put = answers => request(path + '/draft', { method: 'PUT', cookie, data: { answers } });
      const submit = answers => request(path + '/submit', { method: 'POST', cookie, data: { answers } });
      const draft = await get();
      assert.deepEqual(draft.answers, historyDraft); assert.equal(draft.results, undefined);
      assert.equal(draft.answerMax, 100);
      for (const value of [-1, 101, 1.5, '27']) {
        assert.equal((await put([value, ...historyDraft.slice(1)])).status, 400);
      }
      const partial = [27, ...historyDraft.slice(1)];
      assert.equal((await put(partial)).status, 200);
      assert.deepEqual((await get()).answers, partial);
      assert.equal((await submit(partial)).status, 400);
      const answers = [...historyAssignments[2].key]; answers[1] = 17;
      const marked = await submit(answers);
      assert.equal(marked.status, 200); assert.equal(marked.body.score, 90);
      assert.deepEqual(marked.body.results[1], { correct: false, correctAnswer: 13, missing: false });
      assert.equal((await put(partial)).status, 409);
      const report = (await request(path + '/report', { cookie: teacher })).body;
      assert.deepEqual(report.students.map(s => s.score), [80, 70, 90]);
      assert.equal(report.average, 80);
    });
    await t.test('[api-422] 未开始的乘除题仍校验 0–20，新发布仍是十道加减', async () => {
      const path = '/api/assignments/22';
      const blank = (await request(path, { cookie })).body;
      assert.deepEqual(blank.answers, Array(10).fill(null)); assert.equal(blank.answerMax, 20);
      assert.equal((await request(path + '/draft', { method: 'PUT', cookie, data: { answers: Array(10).fill(21) } })).status, 400);
      const marked = await request(path + '/submit', { method: 'POST', cookie, data: { answers: historyAssignments[1].key } });
      assert.equal(marked.status, 200); assert.equal(marked.body.score, 100);
      const published = await request('/api/assignments', { method: 'POST', cookie: teacher, data: { title: '迁移后的第一份新作业' } });
      assert.equal(published.status, 201);
      assert.equal(published.body.category, 'add-sub-20'); assert.equal(published.body.answerMax, 20);
      for (const op of ['+', '-']) assert.equal(published.body.questions.filter(q => q.op === op).length, 5);
      const freshPath = `/api/assignments/${published.body.id}/submit`;
      assert.equal((await request(freshPath, { method: 'POST', cookie, data: { answers: Array(10).fill(27) } })).status, 400);
      const after = snapshot(db);
      assert.deepEqual(after.users, before.users);
      assert.deepEqual(after.assignments.slice(0, 3), before.assignments);
      assert.deepEqual(after.submissions.filter(s => s.student_id !== 4), before.submissions.filter(s => s.submitted_at));
    });
    await t.test('[api-440] 旧班分班后原账号仍能回看历史成绩，旧题与原难度字段保持', async () => {
      const assignmentsBefore = snapshot(db).assignments;
      const second = await request('/api/classes', { method: 'POST', cookie: teacher, data: { name: '二班' } });
      assert.equal(second.status, 201);
      assert.equal((await request('/api/students/4', { method: 'PUT', cookie: teacher, data: { classId: second.body.id } })).status, 200);
      const restored = (await request('/api/assignments/33', { cookie: students[2] })).body;
      assert.equal(restored.score, 90); assert.equal(restored.difficulty, null); assert.deepEqual(restored.questions, historyAssignments[2].questions);
      assert.equal((await request('/api/assignments/22', { cookie: students[2] })).body.difficulty, 'advanced');
      const report = (await request('/api/assignments/33/report?classId=1', { cookie: teacher })).body;
      assert.equal(report.total, 3); assert.deepEqual(report.students.map(s => s.score), [80, 70, 90]);
      assert.deepEqual(snapshot(db).assignments, assignmentsBefore);
    });
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); db.close();
  }
});

test('[corrections-205] 升级前 basic、advanced、空难度的原题草稿成绩不变，旧错题可独立订正', async () => {
  await withBook(async ({ db, request, login, restart }) => {
    const before = snapshot(db), pupil = await login('pupil3', studentPassword);
    const items = (await request('/mistakes', pupil)).body;
    assert.deepEqual([...new Set(items.map(i => i.assignmentId))].sort((a, b) => a - b), [11, 22, 33]);
    const result = await request('/mistakes/33/1/attempts', pupil, 'POST', { answer: 27, requestId: 'legacy-attempt-001' });
    assert.equal(result.status, 201); assert.equal(result.body.attempt.correct, true); assert.equal(result.body.steps[0].calculation, '3 × 8 ＝ 24');
    assert.deepEqual(snapshot(db), before);
    const reopened = await restart(); assert.deepEqual(snapshot(reopened), before);
    const teacher = await login('teacher', teacherPassword);
    assert.equal((await request('/assignments/33/report?classId=1', teacher)).body.students.find(s => s.id === 3).score, 70);
    assert.equal((await request('/mistakes/33/1/attempts', pupil)).body.length, 1);
  }, createHistoryClass);
});

test('[drafts-36] 旧库已有draft_revision保留版本和原草稿，可继续保存并重启；无版本旧草稿默认从零接续',async()=>{
  for(const seed of [createRevisionClass,createHistoryClass])await withClasswork(async({request,login,db,restart})=>{
    const teacher=await login('teacher',teacherPassword), pupil=await login('pupil4',studentPassword),before=snapshot(db());
    const original=(await request('/assignments/33',pupil)).body,revision=seed===createRevisionClass?17:0;
    assert.deepEqual(original.answers,historyDraft);assert.equal(original.draftRevision,revision);assert.deepEqual(snapshot(db()),before);
    const updated=[0,13,...Array(8).fill(null)];const save=await request('/assignments/33/draft',pupil,'PUT',{answers:updated,draftRevision:revision});assert.equal(save.status,200);assert.equal(save.body.draftRevision,revision+1);
    await restart();const restored=(await request('/assignments/33',pupil)).body;assert.deepEqual(restored.answers,updated);assert.equal(restored.draftRevision,revision+1);
    const after=snapshot(db());assert.deepEqual(after.assignments,before.assignments);assert.deepEqual(after.users,before.users);assert.deepEqual(after.submissions.filter(s=>s.assignment_id!==33||s.student_id!==4),before.submissions.filter(s=>s.assignment_id!==33||s.student_id!==4));
    assert.equal((await request('/assignments/33/report?classId=1',teacher)).body.pending,1);
  },seed);
});

test('[phase3-82] 旧多班库升级恢复单班原卷，无法归班的同卷保留个人记录，重复启动不改归属', async () => {
  await withParallelClasses(async ({ db, request, teacher, student, restart }) => {
    const second = (await request('/classes', teacher, 'POST', { name: '二班' })).body.id;
    const third = (await request('/classes', teacher, 'POST', { name: '三班' })).body.id;
    const rain = await student('xiaoyu', second);
    const ids = [];
    for (const classIds of [[second], [1, second]]) {
      const work = (await request('/assignments', teacher, 'POST', { title: '旧库作业', classIds })).body;
      ids.push(work.id);
      assert.equal((await request(`/assignments/${work.id}/submit`, rain.cookie, 'POST', { answers: work.questions.map(solution) })).body.score, 100);
    }
    // Recreate the previous schema, which stored submissions and targets but no per-paper class.
    db().exec('DROP TRIGGER roster_on_publication; DROP TRIGGER roster_on_enrollment; DROP TRIGGER roster_on_transfer; DROP TABLE assignment_roster');
    db().prepare('UPDATE users SET class_id=? WHERE id=?').run(third, rain.id);
    const original = db().prepare('SELECT * FROM submissions ORDER BY assignment_id').all();
    await restart(); await restart();
    const records = (await request(`/students/${rain.id}/history?classId=${third}`, teacher)).body.assignments;
    assert.deepEqual(records.map(a => [a.id, a.reviewClassId]), [[ids[1], null], [ids[0], second]]);
    assert.equal((await request(`/assignments/${ids[0]}/students/${rain.id}?classId=${second}`, teacher)).body.score, 100);
    const personal = (await request(`/students/${rain.id}/history/${ids[1]}?classId=${third}`, teacher)).body;
    assert.deepEqual(personal.answers, JSON.parse(original[1].answers)); assert.equal(personal.reviewClassId, null);
    for (const classId of [1, second]) assert.equal((await request(`/assignments/${ids[1]}/report?classId=${classId}`, teacher)).body.total, 0);
    assert.deepEqual(db().prepare('SELECT * FROM submissions ORDER BY assignment_id').all(), original);
  });
});

test('[migration-reopen] 旧库升级后二次打开十四张表逐列一致', async () => {
  const site = await startSite({seedOld:createHistoryClass});
  try {
    const specs = site.db().prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({name}) => {
      const fields = site.db().prepare('SELECT name,pk FROM pragma_table_info(?)').all(name);
      return {table:name,columns:fields.map(f=>f.name),key:fields.filter(f=>f.pk).sort((a,b)=>a.pk-b.pk).map(f=>f.name)};
    });
    assert.equal(specs.length,14);
    const before = snapshotColumns(site.db(),specs);
    await site.restart();
    assert.deepEqual(snapshotColumns(site.db(),specs),before);
    assert.deepEqual(site.db().prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(site.db().prepare('PRAGMA quick_check').get().quick_check,'ok');
  } finally { await site.close(); }
});

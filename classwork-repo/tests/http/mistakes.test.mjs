import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishAssignment, solution } from '../../backend/store.mjs';
import { seedAnalytics, withAnalytics } from '../fixtures/analytics.mjs';
import { snapshot } from '../fixtures/history.mjs';
import { seedCorrections, withBook } from '../fixtures/corrections.mjs';

const range = '/analytics?classId=1&from=2026-11-17&to=2026-11-19';

test('[analytics-49] 从常错题点名预览再发布，原卷与普通预览独立，定向权限覆盖列表、读写与后来入班学生', async () => {
  await withAnalytics(async ({ db, request, login }) => {
    const {ids,a} = seedAnalytics(db), teacher = await login(), lin = await login('lin'), nan = await login('nan');
    const draftPupil = await login('draft'), outsider = await login('zhou');
    const original = db.prepare('SELECT * FROM submissions ORDER BY assignment_id,student_id').all();
    const path = '/analytics/remedial-previews', settings = { assignmentId:a, questionNumber:1, classId:1, studentIds:[ids.lin] };
    const regular = (await request('/assignment-previews',teacher,{ title:'尚未发布的全班卷' })).body;
    assert.equal((await request(path,lin,settings)).status,403);
    for (const studentIds of [[],[ids.lin,ids.lin],[ids.nan],[ids.draft],[ids.blank],[ids.zhou],[ids.lin,ids.nan]]) {
      assert.equal((await request(path,teacher,{...settings,studentIds})).status,400);
    }
    const selected = (await request(path,teacher,settings)).body;
    const publish = preview => `${path}/${preview.previewId}/publish`;
    assert.equal(selected.expressions.length,5);
    assert.deepEqual(selected.studentIds,[ids.lin]);
    assert.equal(new Set(selected.expressions).size,5);
    assert.ok(selected.expressions.every(e => e.includes('−') && e !== '8 − 8'));
    const detail = (await request(range + `&assignmentId=${a}&questionNumber=1`,teacher)).body.selectedQuestion;
    assert.deepEqual(detail.remedialPreview,selected);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM assignments').get().n,2);
    const replacement = (await request(path,teacher,settings)).body;
    assert.equal((await request(publish(selected),teacher,{})).status,409);
    assert.equal((await request(publish(replacement),lin,{})).status,403);
    const responses = await Promise.all([request(publish(replacement),teacher,{}),request(publish(replacement),teacher,{})]);
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,201]); assert.equal(responses[0].body.id,responses[1].body.id);
    const id = responses[0].body.id, work = `/assignments/${id}`, view = (await request(work,lin)).body;
    assert.deepEqual(view.expressions,replacement.expressions);
    assert.deepEqual(view.remediationSource,{assignmentId:a,questionNumber:1});
    assert.equal((await request('/assignment-previews/current',teacher)).body.preview.previewId,regular.previewId);
    assert.deepEqual(db.prepare('SELECT * FROM submissions ORDER BY assignment_id,student_id').all(),original);
    for (const cookie of [nan,draftPupil,outsider]) {
      assert.ok(!(await request('/assignments',cookie)).body.some(row=>row.id===id));
      for (const [suffix,data,method] of [['',undefined,'GET'],['/start',{},'POST'],['/draft',{answers:[1,2,3,4,5]},'PUT'],['/submit',{answers:[1,2,3,4,5]},'POST']])
        assert.equal((await request(work+suffix,cookie,data,method)).status,404);
    }
    const newcomer = await request('/students',teacher,{username:'late01',name:'后来入班',classId:1,password:'Teacher123!'});
    assert.equal(newcomer.status,201); assert.equal((await request(work,await login('late01'))).status,404);
    await request(`/students/${ids.zhou}`,teacher,{classId:1},'PUT');
    assert.equal((await request(work,outsider)).status,404);
    const answers = view.questions.map(solution);
    assert.equal((await request(work+'/draft',lin,{answers},'PUT')).status,200);
    assert.equal((await request(work+'/submit',lin,{answers})).body.score,100);
    const report = (await request(work+'/report?classId=1',teacher)).body;
    assert.deepEqual(report.students.map(s=>s.id),[ids.lin]); assert.equal(report.average,100);
    assert.equal((await request(`/students/${ids.nan}/history?classId=1`,teacher)).body.assignments.some(row=>row.id===id),false);
    // A submitted blank counts among the source question's errors, but an unsubmitted draft does not.
    assert.equal((await request(path,teacher,{...settings,questionNumber:2})).status,201);
    assert.equal((await request(path,teacher,{...settings,questionNumber:2,studentIds:[ids.draft]})).status,400);
  });
});

test('[corrections-85] 订正正确后独立生成并批改同类新题，重试、重启和换账号均保留题目归属', async () => {
  await withBook(async ({ db, request, login, restart }) => {
    const { students, shared } = seedCorrections(db);
    const id = publishAssignment(db, '再练测试卷');
    const original = { a: 18, op: '−', b: 5 };
    db.prepare('UPDATE assignments SET questions=? WHERE id=?').run(JSON.stringify(Array(10).fill(original)), id);
    const answers = [0, ...Array(9).fill(13)];
    const add = db.prepare('INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score) VALUES(?,?,?,?,?,90)');
    for (const student of [students.learner, students.other]) add.run(id, student, JSON.stringify(answers), '2026-11-20T10:00:00Z', '2026-11-20T10:00:00Z');
    const before = snapshot(db), pupil = await login('learner'), other = await login('other'), teacher = await login('teacher');
    const base = `/mistakes/${id}/1`, path = base + '/practice', input = { requestId: 'new-practice-first' };
    assert.equal((await request(path, pupil, 'POST', input)).status, 409);
    await request(base + '/attempts', pupil, 'POST', { answer: 13, requestId: 'correct-original-001' });
    assert.equal((await request(path, teacher, 'POST', input)).status, 403);
    assert.equal((await request(path, other, 'POST', input)).status, 409);
    assert.equal((await request(path, null, 'POST', input)).status, 401);
    assert.equal((await request(`/mistakes/${shared}/1/practice`, pupil, 'POST', input)).status, 400);
    const first = await Promise.all([request(path, pupil, 'POST', input), request(path, pupil, 'POST', input)]);
    assert.deepEqual(first.map(r => r.status).sort(), [200, 201]);
    assert.deepEqual(first[0].body, first[1].body);
    const practice = path + '/' + first[0].body.practiceId;
    const view = (await request(practice, pupil)).body;
    assert.equal(view.practiceKind, '不退位减法'); assert.notEqual(view.expression, '18 − 5');
    assert.equal(view.feedback, undefined); assert.equal(view.correctAnswer, undefined);
    const [a, b] = view.expression.split(' − ').map(Number), answer = a - b;
    assert.equal((await request(practice, other)).status, 404);
    assert.equal((await request(practice, other, 'POST', { answer, studentId: students.learner })).status, 404);
    assert.equal((await request(practice, pupil, 'POST', { answer: null })).status, 400);
    const marked = await request(practice, pupil, 'POST', { answer: 13, correctAnswer: 13 });
    assert.equal(marked.status, 200); assert.equal(marked.body.feedback.attempt.correct, false);
    assert.equal(marked.body.feedback.correctAnswer, answer);
    assert.deepEqual((await request(practice, pupil, 'POST', { answer: 13 })).body, marked.body);
    assert.equal((await request(practice, pupil, 'POST', { answer })).status, 409);
    const next = await request(path, pupil, 'POST', { requestId: 'new-practice-second' });
    const second = path + '/' + next.body.practiceId, secondView = (await request(second, pupil)).body;
    assert.notEqual(secondView.expression, view.expression); assert.equal(secondView.feedback, undefined);
    const [left, right] = secondView.expression.split(' − ').map(Number);
    const correct = (await request(second, pupil, 'POST', { answer: left - right })).body.feedback;
    assert.equal(correct.attempt.correct, true); assert.ok(correct.steps[0].calculation.startsWith(secondView.expression));
    const reopened = await restart();
    assert.deepEqual((await request(practice, pupil)).body, marked.body);
    assert.equal((await request(base + '/attempts', pupil)).body.length, 1);
    assert.deepEqual(snapshot(reopened), before);
  });
});

test('[corrections-146] 错题本只收首次已交错题，订正独立计次、幂等、隔离并在重启后保留', async () => {
  await withBook(async ({ db, request, login, restart }) => {
    const ids = seedCorrections(db), learner = await login('learner'), other = await login('other'), teacher = await login('teacher');
    const originals = snapshot(db);
    const book = (await request('/mistakes', learner)).body;
    assert.equal(book.length, 6);
    assert.deepEqual(book.map(i => [i.assignmentId, i.questionNumber]), [[ids.second, 1], [ids.shared, 1], [ids.shared, 2], [ids.shared, 3], [ids.shared, 5], [ids.fifty, 50]]);
    assert.ok(book.every(i => i.attemptCount === 0 && i.firstCorrectAttempt === null));
    assert.equal(book[0].expression, book[1].expression); assert.notEqual(book[0].assignmentId, book[1].assignmentId);
    assert.equal((await request('/mistakes', await login('draft'))).body.length, 0);
    assert.equal((await request('/mistakes', await login('perfect'))).body.length, 0);
    assert.equal((await request('/mistakes', other)).body.length, 1);
    assert.ok(!JSON.stringify(book).includes('correctAnswer'));
    const base = `/mistakes/${ids.shared}/1`, attempts = base + '/attempts';
    const question = (await request(base, learner)).body;
    assert.equal(question.expression, '(36 − 12) ÷ 4 ＋ 7'); assert.equal(question.answerMax, 100);
    for (const field of ['correctAnswer', 'steps', 'originalAnswer', 'answers', 'results', 'attempts']) assert.equal(question[field], undefined);
    assert.equal((await request(base, other)).status, 404);
    assert.equal((await request(base + '/original', other)).status, 404);
    assert.equal((await request(attempts, other)).status, 404);
    assert.equal((await request(attempts, other, 'POST', { answer: 13, requestId: 'other-forged-0001', studentId: ids.students.learner })).status, 404);
    for (const path of ['/mistakes', base, attempts, base + '/original']) {
      assert.equal((await request(path, teacher)).status, 403); assert.equal((await request(path)).status, 401);
    }
    for (const n of [0, 4, 11, '999999999999999999999999999999']) assert.equal((await request(`/mistakes/${ids.shared}/${n}`, learner)).status, 404);
    assert.equal((await request(`/mistakes/${ids.fifty}/50`, learner)).status, 200);
    for (const answer of [null, '', '13', -1, 101, 1.5]) assert.equal((await request(attempts, learner, 'POST', { answer, requestId: 'invalid-answer-001' })).status, 400);
    assert.equal((await request(attempts, learner, 'POST', { answer: 13 })).status, 400);
    const firstInput = { answer: 0, requestId: 'first-attempt-0001', studentId: ids.students.other };
    const first = await Promise.all([request(attempts, learner, 'POST', firstInput), request(attempts, learner, 'POST', firstInput)]);
    assert.deepEqual(first.map(r => r.status).sort(), [200, 201]);
    assert.equal(first[0].body.attempt.attemptNumber, 1); assert.equal(first[0].body.attempt.answer, 0); assert.equal(first[0].body.attempt.correct, false);
    assert.equal(first[0].body.correctAnswer, 13); assert.equal(first[0].body.steps.length, 3);
    assert.equal((await request(attempts, learner, 'POST', { ...firstInput, answer: 13 })).status, 409);
    const second = (await request(attempts, learner, 'POST', { answer: 13, requestId: 'second-attempt-002' })).body;
    assert.equal(second.attempt.correct, true); assert.equal(second.attempt.attemptNumber, 2);
    const third = (await request(attempts, learner, 'POST', { answer: 12, requestId: 'third-attempt-0003' })).body;
    assert.equal(third.attempt.attemptNumber, 3); assert.equal(third.attempt.correct, false);
    const fresh = (await request(base, learner)).body;
    assert.equal(fresh.attemptCount, 3); assert.equal(fresh.correctAnswer, undefined); assert.equal(fresh.steps, undefined);
    assert.deepEqual((await request(attempts, learner)).body.map(a => a.correct), [false, true, false]);
    assert.equal((await request(attempts, learner, 'POST', firstInput)).body.attempt.attemptNumber, 1);
    const progress = (await request('/mistakes', learner)).body.find(i => i.assignmentId === ids.shared && i.questionNumber === 1);
    assert.equal(progress.attemptCount, 3); assert.equal(progress.firstCorrectAttempt, 2); assert.equal(progress.lastAttemptCorrect, false);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM correction_attempts WHERE student_id=?').get(ids.students.other).n, 0);
    assert.deepEqual(snapshot(db), originals);
    // Moving class does not erase the student's already submitted mistake sources.
    db.prepare('UPDATE users SET class_id=2 WHERE id=?').run(ids.students.learner);
    assert.deepEqual((await request(`/assignments/${ids.shared}`, learner)).body.answers, ids.firstAnswers);
    assert.deepEqual((await request(base + '/original', learner)).body.answers, ids.firstAnswers);
    const afterMove = snapshot(db);
    const reopened = await restart();
    assert.equal((await request(base, learner)).body.attemptCount, 3);
    assert.deepEqual((await request(attempts, learner)).body.map(a => a.correct), [false, true, false]);
    assert.equal(reopened.prepare('SELECT COUNT(*) AS n FROM correction_attempts').get().n, 3);
    assert.deepEqual(snapshot(reopened), afterMove);
  });
});

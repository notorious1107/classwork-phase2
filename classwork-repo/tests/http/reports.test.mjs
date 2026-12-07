import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../backend/app.mjs';
import { publishAssignment, solution } from '../../backend/store.mjs';
import { seedAnalytics, withAnalytics } from '../fixtures/analytics.mjs';
import { createHistoryClass, teacherPassword, snapshot, historyAssignments, historyDraft, withRecords } from '../fixtures/history.mjs';
import { withParallelClasses } from '../support/site.mjs';

const range = '/analytics?classId=1&from=2026-11-17&to=2026-11-19';

test('[analytics-100] 班级学情按原分数逐份加权，逐题区分答错、漏答、未交和数字零；订正不改变首次统计', async()=> {
  await withAnalytics(async({db,request,login})=>{
    const {ids,a,b} = seedAnalytics(db), teacher = await login(), student = await login('lin');
    const before = snapshot(db);
    const r = await request(range,teacher); assert.equal(r.status,200);
    assert.deepEqual(r.body.summary,{assignmentCount:2,total:8,submitted:3,pending:5,average:80});
    assert.equal(r.body.timeZone,'Asia/Shanghai'); assert.equal(r.body.questions.length,20);
    assert.deepEqual(r.body.assignments.map(a=>a.average),[60,90]);
    const first = r.body.questions.find(q=>q.assignmentId===a&&q.questionNumber===1);
    assert.deepEqual([first.correctCount,first.wrongCount,first.missingCount,first.unsubmittedCount],[1,1,0,2]);
    const second = r.body.questions.find(q=>q.assignmentId===a&&q.questionNumber===2);
    assert.deepEqual([second.correctCount,second.wrongCount,second.missingCount,second.unsubmittedCount],[1,0,1,2]);
    assert.ok(r.body.questions.every(q=>q.correctCount+q.wrongCount+q.missingCount+q.unsubmittedCount===q.total));
    assert.ok(r.body.questions.every(q=>q.students===undefined&&q.correctAnswer===undefined));
    for(let i=1;i<r.body.questions.length;i++) assert.ok(r.body.questions[i-1].errorCount>=r.body.questions[i].errorCount);
    const detail = (await request(`${range}&assignmentId=${a}&questionNumber=1`,teacher)).body.selectedQuestion;
    assert.equal(detail.correctAnswer,0); assert.deepEqual(detail.students.map(s=>s.id),[ids.lin,ids.nan,ids.draft,ids.blank]);
    assert.deepEqual(detail.students.map(s=>[s.status,s.answer]),[['wrong',1],['correct',0],['unsubmitted',0],['unsubmitted',null]]);
    const other = (await request(`/analytics?classId=2&from=&to=&assignmentId=${a}&questionNumber=1`,teacher)).body;
    assert.deepEqual(other.summary,{assignmentCount:1,total:1,submitted:1,pending:0,average:40});
    assert.deepEqual(other.selectedQuestion.students.map(s=>s.id),[ids.zhou]);
    assert.deepEqual(snapshot(db),before);
    for(const answer of [2,0]) assert.equal((await request(`/mistakes/${a}/1/attempts`,student,{answer,requestId:`analytics-attempt-${answer}`})).status,201);
    assert.deepEqual((await request(range,teacher)).body,r.body);
    assert.deepEqual(snapshot(db),before);
    for(const suffix of [`&assignmentId=${b}&questionNumber=11`,'&assignmentId=999&questionNumber=1']) assert.equal((await request(range+suffix,teacher)).status,404);
    assert.equal((await request(`/analytics?classId=2&from=&to=&assignmentId=${b}&questionNumber=1`,teacher)).status,404);
    assert.equal((await request(`${range}&assignmentId=${a}&questionNumber=1`,student)).status,403);
    assert.equal((await request(range)).status,401);
  });
});

test('[analytics-132] 学情按北京时间发布日期包含起止日，默认最近七日；空均分和零分不同，筛选严格校验',async()=>{
  await withAnalytics(async({db,request,login})=>{
    const {a,b,ids}=seedAnalytics(db), teacher=await login();
    for(const [stamp,title] of [['2026-11-16T15:59:59.999Z','范围前'],['2026-11-19T16:00:00Z','范围后']]){
      const id=publishAssignment(db,title,{classIds:[1]});db.prepare('UPDATE assignments SET created_at=?,due_at=? WHERE id=?').run(stamp,'2026-11-18T12:00:00Z',id);
    }
    const results=(await request(range,teacher)).body; assert.deepEqual(results.assignments.map(a=>a.assignmentId),[b,a]);
    const defaults=(await request('/analytics?classId=1',teacher)).body;assert.deepEqual(defaults.filters,{from:'2026-11-18',to:'2026-11-24'});
    const empty=(await request('/analytics?classId=1&from=2026-12-01&to=2026-12-01',teacher)).body;
    assert.deepEqual(empty.summary,{assignmentCount:0,total:0,submitted:0,pending:0,average:null});assert.deepEqual(empty.questions,[]);
    const pending=publishAssignment(db,'无人提交',{classIds:[1]}); db.prepare('UPDATE assignments SET created_at=? WHERE id=?').run('2026-12-01T00:00:00Z',pending);
    assert.equal((await request('/analytics?classId=1&from=2026-12-01',teacher)).body.summary.average,null);
    db.prepare('INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score) VALUES(?,?,?,?,?,?)').run(pending,ids.lin,JSON.stringify(Array(10).fill(0)),'2026-12-02T00:00:00Z','2026-12-02T00:00:00Z',0);
    assert.equal((await request('/analytics?classId=1&from=2026-12-01',teacher)).body.summary.average,0);
    assert.equal((await request('/analytics?classId=1&from=&to=',teacher)).body.summary.assignmentCount,5);
    for(const query of ['classId=999','classId=','from=2026-02-30','from=0000-01-01','to=bad','from=2026-11-20&to=2026-11-19','assignmentId=1','questionNumber=1','assignmentId=1&questionNumber=0','assignmentId=1&questionNumber=9007199254740992']){
      assert.equal((await request('/analytics?'+(query.startsWith('classId=')?'':'classId=1&')+query,teacher)).status,400,query);
    }
    assert.equal((await request('/analytics',teacher)).status,400);
    assert.equal((await request(`/analytics?classId=1&from=2026-12-01&assignmentId=${a}&questionNumber=1`,teacher)).status,404);
  });
});

test('[analytics-155] 20题综合卷与50题括号卷按实际题量统计，第50题订正不影响首次答案',async()=>{
  await withAnalytics(async({db,request,login})=>{
    seedAnalytics(db);const teacher=await login(), pupil=await login('lin'), papers=[];
    for(const options of [{category:'composite',selectedCategories:['add-sub-20','mul-div-20','mixed-100'],questionCount:20},{category:'mixed-100',questionCount:50,grade:3,knowledgePoints:['parentheses'],difficulty:'advanced'}]){
      const id=publishAssignment(db,`${options.questionCount}题卷`,{...options,classIds:[1]});
      db.prepare('UPDATE assignments SET created_at=? WHERE id=?').run('2026-12-03T00:00:00Z',id);
      const questions=JSON.parse(db.prepare('SELECT questions FROM assignments WHERE id=?').get(id).questions),answers=questions.map(solution);
      answers[answers.length-1]=answers.at(-1)===0?1:0;
      const submission=await request(`/assignments/${id}/submit`,pupil,{answers});assert.equal(submission.status,200);assert.equal(submission.body.score,options.questionCount===20?95:98);
      papers.push({id,questions,answers});
    }
    const query='/analytics?classId=1&from=2026-12-03&to=2026-12-03', original=(await request(query,teacher)).body;
    assert.equal(original.questions.length,70);assert.equal(original.summary.average,96.5);
    const {id,questions}=papers[1], detail=(await request(`${query}&assignmentId=${id}&questionNumber=50`,teacher)).body.selectedQuestion;
    assert.deepEqual([detail.correctCount,detail.wrongCount,detail.missingCount,detail.unsubmittedCount],[0,1,0,3]);assert.equal(detail.correctAnswer,solution(questions[49]));
    assert.equal((await request(`/mistakes/${id}/50/attempts`,pupil,{answer:detail.correctAnswer,requestId:'analytics-question-50'})).status,201);
    assert.deepEqual((await request(query,teacher)).body,original);
  });
});

test('[calendar-9] 教师月历按北京时间发布日期归类、分班统计、月界和闰年，读取不改原数据', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'classwork-calendar-'));
  const app = await createApp({ dbPath: join(dir, 'test.sqlite'), clock: () => Date.parse('2026-11-24T04:00:00Z') });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const request = async (path, cookie, method = 'GET', data) => {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api${path}`, { method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  };
  const login = async username => (await request('/login', null, 'POST', { username, password: 'Teacher123!' })).cookie;
  try {
    const teacher = await login('teacher');
    app.db.prepare("INSERT INTO classes(name) VALUES('二班')").run();
    for (const [username, classId] of [['lin', 1], ['pending', 1], ['zhou', 2]]) app.db.prepare("INSERT INTO users(username,name,password_hash,role,class_id) SELECT ?,?,password_hash,'student',? FROM users WHERE role='teacher'").run(username, username, classId);
    const lin = await login('lin'), zhou = await login('zhou');
    const publish = async (title, stamp, classIds = [1], dueAt = null) => {
      const result = await request('/assignments', teacher, 'POST', { title, classIds, dueAt }); assert.equal(result.status, 201);
      app.db.prepare('UPDATE assignments SET created_at=? WHERE id=?').run(stamp, result.body.id); return result.body;
    };
    const shared = await publish('周二两班同卷，周四截止', '2026-11-24T00:05:00+08:00', [1, 2], '2026-11-26T20:00+08:00');
    const pending = await publish('周二第二份', '2026-11-24T11:00:00Z');
    const onlySecond = await publish('二班专属', '2026-11-24T09:00:00Z', [2]);
    const zero = await publish('有人提交但得零分', '2026-11-25T04:00:00Z');
    await publish('十月最后一刻', '2026-10-31T15:59:59.999Z');
    const first = await publish('十一月第一刻', '2026-10-31T16:00:00.000Z');
    const last = await publish('十一月最后一刻', '2026-11-30T15:59:59.999Z');
    const december = await publish('十二月第一刻', '2026-11-30T16:00:00.000Z');
    const january = await publish('新年第一刻', '2026-12-31T16:00:00Z');
    const leap = await publish('闰日', '2024-02-28T16:00:00Z');
    const correct = shared.questions.map(solution), wrong = correct.map((v, i) => i === 0 ? (v + 1) % 21 : v);
    assert.equal((await request(`/assignments/${shared.id}/submit`, lin, 'POST', { answers: wrong })).body.score, 90);
    assert.equal((await request(`/assignments/${shared.id}/submit`, zhou, 'POST', { answers: correct })).body.score, 100);
    assert.equal((await request(`/assignments/${zero.id}/submit`, lin, 'POST', { answers: zero.questions.map(q => (solution(q) + 1) % 21) })).body.score, 0);
    const snapshot = () => ['assignments', 'users', 'submissions'].map(table => app.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
    const before = snapshot();
    const result = await request('/calendar?classId=1&month=2026-11', teacher), month = result.body;
    assert.equal(result.status, 200); assert.equal(month.month, '2026-11'); assert.equal(month.timeZone, 'Asia/Shanghai'); assert.equal(month.today, '2026-11-24');
    assert.equal(month.days.length, 30); assert.equal(month.total, 5);
    const day = month.days.find(d => d.date === '2026-11-24');
    assert.deepEqual(day.assignments.map(a => a.id), [pending.id, shared.id]);
    const paper = day.assignments.find(a => a.id === shared.id);
    assert.equal(paper.dueAt, '2026-11-26T12:00:00.000Z'); assert.equal(paper.submitted, 1); assert.equal(paper.pending, 1); assert.equal(paper.average, 90);
    assert.equal(paper.questions, undefined); assert.equal(paper.students, undefined);
    assert.equal(day.assignments.find(a => a.id === pending.id).average, null);
    assert.equal(month.days.find(d => d.date === '2026-11-25').assignments[0].average, 0);
    assert.equal(month.days[0].assignments[0].id, first.id); assert.equal(month.days[29].assignments[0].id, last.id);
    assert.equal(month.days.find(d => d.date === '2026-11-26').assignments.length, 0);
    const second = (await request('/calendar?classId=2&month=2026-11', teacher)).body;
    assert.equal(second.className, '二班'); assert.equal(second.total, 2);
    const secondDay = second.days.find(d => d.date === '2026-11-24');
    assert.deepEqual(secondDay.assignments.map(a => a.id), [onlySecond.id, shared.id]);
    assert.equal(secondDay.assignments.find(a => a.id === shared.id).average, 100);
    assert.equal(secondDay.assignments.find(a => a.id === shared.id).pending, 0);
    assert.equal((await request('/calendar?classId=1&month=2026-12', teacher)).body.days[0].assignments[0].id, december.id);
    assert.equal((await request('/calendar?classId=1&month=2027-01', teacher)).body.days[0].assignments[0].id, january.id);
    const february = (await request('/calendar?classId=1&month=2024-02', teacher)).body;
    assert.equal(february.days.length, 29); assert.equal(february.days[28].assignments[0].id, leap.id);
    const empty = (await request('/calendar?classId=2&month=2025-02', teacher)).body;
    assert.equal(empty.days.length, 28); assert.equal(empty.total, 0);
    assert.equal((await request('/calendar?classId=1', teacher)).body.month, '2026-11');
    for (const query of ['', '?month=2026-11', '?classId=999', '?classId=1&month=', '?classId=1&month=2026-13', '?classId=1&month=2026-2', '?classId=1&month=0000-01']) assert.equal((await request('/calendar' + query, teacher)).status, 400, query);
    assert.equal((await request('/calendar?classId=1', lin)).status, 403);
    assert.equal((await request('/calendar?classId=1')).status, 401);
    assert.deepEqual(snapshot(), before);
  } finally {
    app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); app.db.close(); await rm(dir, { recursive: true, force: true });
  }
});

test('[phase3-40] 转班后按发布时班级查原卷和成绩，多班同卷只计一次，新班的个人记录保留老卷', async () => {
  await withParallelClasses(async ({ request, teacher, student, restart }) => {
    const other = (await request('/classes', teacher, 'POST', { name: '二班' })).body.id;
    const rain = await student('xiaoyu', 1), classmate = await student('classmate', other);
    const publish = async (title, classIds) => (await request('/assignments', teacher, 'POST', { title, classIds })).body;
    const solo = await publish('一班加减法', [1]), shared = await publish('两班同卷', [1, other]);
    const answers = solo.questions.map(solution);
    const submit = (work, values) => request(`/assignments/${work.id}/submit`, rain.cookie, 'POST', { answers: values });
    const original = (await submit(solo, answers)).body;
    assert.equal(original.score, 100);
    assert.equal((await request(`/students/${rain.id}`, teacher, 'PUT', { classId: other })).status, 200);
    // Submission after transfer must still use the class at publication, even for a zero score.
    assert.equal((await submit(shared, shared.questions.map(q => solution(q) === 0 ? 1 : 0))).body.score, 0);
    const later = await publish('转班后的二班练习', [other]);
    const unrelated = await publish('转班后的一班新卷', [1]);
    await restart();
    for (const work of [solo, shared]) {
      const score = work.id === solo.id ? 100 : 0;
      const path = `/assignments/${work.id}`;
      const report = (await request(path + '/report?classId=1', teacher)).body;
      assert.deepEqual(report.students.map(s => s.id), [rain.id]);
      assert.equal(report.submitted, 1); assert.equal(report.average, score);
      const review = (await request(`${path}/students/${rain.id}?classId=1`, teacher)).body;
      assert.equal(review.reviewClassId, 1); assert.equal(review.student.classId, other); assert.equal(review.score, score);
      assert.equal((await request(`${path}/students/${rain.id}?classId=${other}`, teacher)).status, 404);
    }
    const secondReport = (await request(`/assignments/${shared.id}/report?classId=${other}`, teacher)).body;
    assert.deepEqual(secondReport.students.map(s => s.id), [classmate.id]);
    assert.equal(secondReport.average, null); assert.equal(secondReport.pending, 1);
    const history = (await request(`/students/${rain.id}/history?classId=${other}`, teacher)).body.assignments;
    assert.deepEqual(history.map(a => [a.id, a.reviewClassId]), [[later.id, other], [shared.id, 1], [solo.id, 1]]);
    const personal = (await request(`/students/${rain.id}/history/${solo.id}?classId=${other}`, teacher)).body;
    assert.deepEqual(personal.answers, answers); assert.equal(personal.submittedAt, original.submittedAt);
    assert.equal((await request(`/students/${rain.id}/history/${unrelated.id}?classId=${other}`, teacher)).status, 404);
    assert.equal((await request(`/students/${rain.id}/history/${solo.id}?classId=${other}`, classmate.cookie)).status, 403);
    assert.deepEqual((await request('/assignments', rain.cookie)).body.map(a => a.id), [later.id, shared.id, solo.id]);
    assert.deepEqual((await request(`/assignments/${solo.id}`, rain.cookie)).body.answers, answers);
    assert.equal((await request(`/assignments/${solo.id}/draft`, rain.cookie, 'PUT', { answers })).status, 404);
    assert.equal((await request(`/assignments/${solo.id}`, classmate.cookie)).status, 404);
  });
});

test('[records-27] 教师按成绩名单读取原卷、已交逐题对错和未评分草稿，学生不能读取教师接口', async () => {
  await withRecords(async ({ db, request, login }) => {
    db.prepare("INSERT INTO classes(name) VALUES('二班')").run();
    for (const [username, classId] of [['lin', 1], ['draft', 1], ['blank', 1], ['zhou', 2]]) db.prepare("INSERT INTO users(username,name,password_hash,role,class_id) SELECT ?,?,password_hash,'student',? FROM users WHERE role='teacher'").run(username, username, classId);
    const teacher = await login('teacher'), pupil = await login('lin');
    const idOf = username => db.prepare('SELECT id FROM users WHERE username=?').get(username).id;
    const id = publishAssignment(db, '原卷 <b>80 分', { classIds: [1, 2] });
    const original = historyAssignments[1], answers = [...original.key]; answers[0]++; answers[1]++;
    db.prepare('UPDATE assignments SET questions=?,category=?,due_at=? WHERE id=?').run(JSON.stringify(original.questions), original.category, '2020-01-01T00:00:00Z', id);
    const savedAt = '2026-11-17T04:00:00Z';
    const write = db.prepare('INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score) VALUES(?,?,?,?,?,?)');
    write.run(id, idOf('lin'), JSON.stringify(answers), savedAt, savedAt, 80);
    const draft = [0, null, 16, ...Array(7).fill(null)]; write.run(id, idOf('draft'), JSON.stringify(draft), savedAt, null, null);
    write.run(id, idOf('zhou'), JSON.stringify(original.key), savedAt, savedAt, 100);
    const before = snapshot(db);
    const detailPath = (student, classId = 1) => `/assignments/${id}/students/${idOf(student)}?classId=${classId}`;
    const submitted = await request(detailPath('lin'), teacher);
    assert.equal(submitted.status, 200); assert.equal(submitted.body.score, 80); assert.equal(submitted.body.status, 'submitted');
    assert.deepEqual(submitted.body.questions, original.questions); assert.deepEqual(submitted.body.answers, answers);
    assert.deepEqual(submitted.body.results.map(r => r.correctAnswer), original.key);
    assert.deepEqual(submitted.body.results.map(r => r.correct), [false, false, ...Array(8).fill(true)]);
    assert.ok(submitted.body.expressions[1].includes('÷')); assert.equal(submitted.body.student.username, 'lin');
    assert.equal(submitted.body.student.password_hash, undefined);
    const partial = (await request(detailPath('draft'), teacher)).body;
    assert.equal(partial.status, 'draft'); assert.equal(partial.submittedAt, null); assert.equal(partial.score, null); assert.equal(partial.savedAt, savedAt);
    assert.deepEqual(partial.answers, draft); assert.ok(partial.results.every(r => r.correct === null));
    assert.deepEqual(partial.results.map(r => r.correctAnswer), original.key);
    const blank = (await request(detailPath('blank'), teacher)).body;
    assert.equal(blank.status, 'unstarted'); assert.deepEqual(blank.answers, Array(10).fill(null)); assert.equal(blank.score, null);
    assert.equal((await request(detailPath('zhou'), teacher)).status, 404);
    assert.equal((await request(detailPath('zhou', 2), teacher)).body.score, 100);
    const onlySecond = publishAssignment(db, '二班专属', { classIds: [2] });
    assert.equal((await request(`/assignments/${onlySecond}/students/${idOf('lin')}?classId=1`, teacher)).status, 404);
    assert.equal((await request(detailPath('lin'), pupil)).status, 403);
    assert.equal((await request(detailPath('lin'))).status, 401);
    assert.equal((await request(`/assignments/${id}/students/${idOf('lin')}`, teacher)).status, 400);
    assert.equal((await request(detailPath('lin', 999), teacher)).status, 400);
    assert.equal((await request(`/assignments/${id}/students/999?classId=1`, teacher)).status, 404);
    assert.equal((await request(`/assignments/999/students/${idOf('lin')}?classId=1`, teacher)).status, 404);
    // Exclude the independently created second assignment when comparing the read-only results.
    assert.deepEqual(snapshot(db).submissions, before.submissions); assert.deepEqual(snapshot(db).users, before.users);
    assert.deepEqual(snapshot(db).assignments.filter(a => a.id === id), before.assignments);
  });
});

test('[records-72] 学生记录以北京时间发布日期筛选日期及知识点，兼容旧班级和已有难度题量字段', async () => {
  await withRecords(async ({ db, request, login }) => {
    const teacher = await login('teacher', teacherPassword);
    db.prepare("INSERT INTO classes(name) VALUES('二班')").run();
    db.prepare('UPDATE users SET class_id=2 WHERE id=2').run();
    const before = snapshot(db);
    const old = (await request('/students/2/history?classId=2&from=2026-10-01&to=2026-10-01', teacher)).body;
    assert.equal(old.assignments.length, 3); assert.ok(old.assignments.every(a => a.reviewClassId === 1));
    assert.equal(old.assignments.find(a => a.id === 22).score, 90);
    const detail = (await request('/assignments/33/students/2?classId=1', teacher)).body;
    assert.deepEqual(detail.questions, historyAssignments[2].questions); assert.equal(detail.difficulty, null);
    const draft = (await request('/assignments/33/students/4?classId=1', teacher)).body;
    assert.deepEqual(draft.answers, historyDraft); assert.equal(draft.status, 'draft'); assert.equal(draft.score, null);
    assert.equal((await request('/students/2/history?classId=1', teacher)).status, 404);
    assert.deepEqual(snapshot(db), before);
    const publish = (title, stamp, category = 'mul-div-20', options = {}) => {
      const id = publishAssignment(db, title, { classIds: [2], category, ...options });
      db.prepare('UPDATE assignments SET created_at=? WHERE id=?').run(stamp, id); return id;
    };
    publish('范围前一刻', '2026-11-15T15:59:59.999Z');
    const lower = publish('上周第一刻', '2026-11-15T16:00:00.000Z', 'mul-div-20', { questionCount: 20 });
    const upper = publish('上周最后一刻', '2026-11-22T15:59:59.999Z');
    publish('范围后一刻', '2026-11-22T16:00:00.000Z');
    publish('周外布置周内截止', '2026-11-14T08:00:00Z', 'mul-div-20', { dueAt: '2026-11-18T12:00:00Z' });
    const mixed = publish('先乘除后加减提高', '2026-11-18T08:00:00Z', 'mixed-100', { questionCount: 50, grade: 3, difficulty: 'advanced', knowledgePoints: ['precedence'] });
    publish('小括号', '2026-11-18T08:00:00Z', 'mixed-100', { knowledgePoints: ['parentheses'] });
    publishAssignment(db, '只属于原班的新作业', { classIds: [1] });
    const answer50 = [0, ...Array(49).fill(null)]; db.prepare('INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score) VALUES(?,?,?,?,?,?)').run(mixed, 2, JSON.stringify(answer50), '2026-11-19T04:00:00Z', null, null);
    const unchanged = snapshot(db);
    const base = '/students/2/history?classId=2';
    const week = await request(base + '&from=2026-11-16&to=2026-11-22&topic=mul-div-20', teacher);
    assert.equal(week.status, 200); assert.deepEqual(week.body.assignments.map(a => a.id), [upper, lower]);
    assert.equal(week.body.assignments[1].questionCount, 20); assert.equal(week.body.timeZone, 'Asia/Shanghai');
    assert.equal(week.body.assignments[0].questions, undefined); assert.equal(week.body.assignments[0].answers, undefined);
    const topic = (await request(base + '&topic=precedence', teacher)).body;
    assert.deepEqual(topic.assignments.map(a => a.id), [mixed]); assert.equal(topic.assignments[0].status, 'draft'); assert.equal(topic.assignments[0].score, null);
    assert.equal((await request(base + '&from=2026-12-01', teacher)).body.assignments.length, 0);
    const full = (await request(`/assignments/${mixed}/students/2?classId=2`, teacher)).body;
    assert.equal(full.questions.length, 50); assert.equal(full.results.length, 50); assert.deepEqual(full.answers, answer50);
    for (const query of ['&from=2026-02-30', '&to=not-a-date', '&from=0000-01-01', '&from=2026-11-22&to=2026-11-16', '&topic=unknown']) assert.equal((await request(base + query, teacher)).status, 400, query);
    assert.equal((await request('/students/999/history?classId=2', teacher)).status, 404);
    assert.equal((await request('/students/2/history', teacher)).status, 400);
    assert.equal((await request('/students/1/history?classId=1', teacher)).status, 404);
    assert.equal((await request(base)).status, 401);
    const pupil = await login('pupil2', 'FixtureStudent42'); assert.equal((await request(base, pupil)).status, 403);
    assert.deepEqual(snapshot(db), unchanged);
  }, createHistoryClass);
});

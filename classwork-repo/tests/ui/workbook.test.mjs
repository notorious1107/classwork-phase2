import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishAssignment, solution } from '../../backend/store.mjs';
import { seedAnalytics } from '../fixtures/analytics.mjs';
import { createHistoryClass, teacherPassword, historyAssignments, studentPassword } from '../fixtures/history.mjs';
import { withPages, waitFor } from '../support/dom.mjs';


test('[ui-217] 北京时间发布、页面到点保留答案、逾期存草稿和已交回看', async () => {
  const boundary = Date.parse('2026-11-24T12:00:00Z');
  let currentTime = boundary - 60_000;
  await withPages(async ({ app, page, login }) => {
    const teacher = await page({ cookie: '', now: () => currentTime }); await login(teacher, 'teacher', 'Teacher123!');
    assert.equal(teacher.d.querySelector('[name="dueAt"]').type, 'datetime-local');
    for (const username of ['early', 'late', 'stale']) app.db.prepare("INSERT INTO users(username,name,password_hash,role) SELECT ?,?,password_hash,'student' FROM users WHERE role='teacher'").run(username, username);
    teacher.fill('title', '明晚八点前交'); teacher.fill('questionCount', 20);
    teacher.fill('dueAt', '2026-11-23T20:00'); teacher.submit('publish-form');
    await waitFor(() => teacher.d.querySelector('#publish-error').textContent.includes('晚于当前时间'), '拒绝过去截止时间');
    teacher.fill('dueAt', '2026-11-24T20:00'); await teacher.publish();
    await waitFor(() => teacher.d.querySelector('.report-stats'), '发布带截止时间作业');
    assert.ok(teacher.d.querySelector('.page-title p').textContent.includes('20:00（北京时间）'));
    const id = Number(teacher.w.location.hash.split('/').at(-1));
    assert.equal(app.db.prepare('SELECT due_at FROM assignments WHERE id=?').get(id).due_at, '2026-11-24T12:00:00.000Z');
    const questions = JSON.parse(app.db.prepare('SELECT questions FROM assignments WHERE id=?').get(id).questions);
    const early = await page({ cookie: '', now: () => currentTime }); await login(early, 'early', 'Teacher123!'); early.click('.student-card');
    await waitFor(() => early.d.querySelector('#answer-form'), '截止前打开作业');
    questions.forEach((q, i) => early.fill(`answer-${i}`, solution(q)));
    early.submit('answer-form'); early.click('#confirm-submit');
    await waitFor(() => early.d.querySelector('.score-stamp'), '提前提交');
    const late = await page({ cookie: '', now: () => currentTime }); await login(late, 'late', 'Teacher123!'); late.click('.student-card');
    await waitFor(() => late.d.querySelector('#answer-form'), '未交学生打开作业');
    questions.slice(0, 12).forEach((q, i) => late.fill(`answer-${i}`, solution(q)));
    late.submit('answer-form'); assert.equal(late.d.querySelector('dialog').open, true);
    const stale = await page({ cookie: '', now: () => boundary - 60_000 }); await login(stale, 'stale', 'Teacher123!'); stale.click('.student-card');
    await waitFor(() => stale.d.querySelector('#answer-form'), '时钟慢的学生打开作业');
    questions.forEach((q, i) => stale.fill(`answer-${i}`, solution(q)));
    currentTime = boundary;
    stale.submit('answer-form'); stale.click('#confirm-submit');
    await waitFor(() => stale.d.querySelector('#answer-error').textContent.includes('已截止'), '服务器拒绝逾期提交');
    assert.equal(stale.d.querySelector('[data-submit]').disabled, true);
    assert.equal(stale.d.querySelector('#answer-19').value, String(solution(questions[19])));
    await waitFor(() => late.d.querySelector('[data-submit]').disabled, '页面到点禁用提交');
    assert.equal(late.d.querySelector('dialog').open, false);
    assert.equal(late.d.querySelector('#deadline-state').hidden, false);
    assert.equal(late.d.querySelector('#answer-11').value, String(solution(questions[11])));
    assert.equal(late.d.querySelector('#answer-12').disabled, false);
    late.session.failPath = '/draft'; late.click('[data-action="save"]');
    await waitFor(() => late.d.querySelector('#answer-error').textContent.includes('连接失败'), '逾期断网草稿重试');
    assert.equal(late.d.querySelector('[data-submit]').disabled, true);
    late.session.failPath = ''; late.click('[data-action="save"]');
    await waitFor(() => late.d.querySelector('#save-state').textContent.includes('草稿保存于'), '逾期保存草稿');
    const session = late.session; late.close();
    const resumed = await page(session, `#/assignment/${id}`);
    assert.equal(resumed.d.querySelector('#answer-11').value, String(solution(questions[11])));
    assert.equal(resumed.d.querySelector('[data-submit]').disabled, true);
    assert.ok(resumed.d.querySelector('#deadline-state').textContent.includes('老师处计为未交'));
    teacher.click('[data-action="refresh"]');
    await waitFor(() => teacher.d.querySelector('.badge.overdue'), '教师刷新逾期状态');
    assert.deepEqual([...teacher.d.querySelectorAll('.report-stats strong')].map(n => n.firstChild.textContent), ['1', '2', '100']);
    const earlySession = early.session; early.close();
    const graded = await page(earlySession, `#/assignment/${id}`);
    assert.equal(graded.d.querySelector('.score-stamp strong').textContent, '100');
    assert.equal(graded.d.querySelectorAll('.correct').length, 20);
    assert.equal(graded.d.querySelector('[data-action="save"]'), null);
    resumed.click('.back-link'); await waitFor(() => resumed.d.querySelector('.student-card'), '回列表查看截止状态');
    assert.ok(resumed.d.querySelector('.badge').textContent.includes('已截止'));
    assert.ok(resumed.d.querySelector('.page-title p').textContent.includes('已截止未交'));
  }, undefined, { clock: () => currentTime });
});

test('[ui-1174] 50 题交卷确认按顺序列出漏题，点击题号可直接补答，填 0 后更新清单', async () => {
  await withPages(async ({ app, page, login }) => {
    seedAnalytics(app.db);
    const id = publishAssignment(app.db, '查找漏题', { questionCount: 50 });
    const pupil = await page();
    await login(pupil, 'lin', 'Teacher123!');
    pupil.click(`a[href="#/assignment/${id}"]`);
    await waitFor(() => pupil.d.querySelector('#answer-49'), '打开 50 题作业');
    const buttons = () => [...pupil.d.querySelectorAll('#missing-questions button')];
    const labels = () => buttons().map(button => button.textContent);
    const dialog = pupil.d.querySelector('#submit-dialog');

    pupil.click('[data-submit]');
    assert.deepEqual(labels(), Array.from({ length: 50 }, (_, i) => `第 ${i + 1} 题`));
    buttons()[49].click();
    assert.equal(dialog.open, false);
    assert.equal(pupil.d.activeElement.id, 'answer-49');
    for (let n = 1; n <= 50; n++) {
      if (n !== 2 && n !== 31) pupil.fill(`answer-${n - 1}`, 0);
    }
    pupil.click('[data-submit]');
    assert.match(pupil.d.querySelector('#missing-summary').textContent, /还有 2 题没答/);
    assert.deepEqual(labels(), ['第 2 题', '第 31 题']);
    buttons()[1].click();
    assert.equal(pupil.d.activeElement.id, 'answer-30');
    pupil.fill('answer-30', 3);
    pupil.click('[data-submit]');
    assert.deepEqual(labels(), ['第 2 题']);
    buttons()[0].click();
    assert.equal(pupil.d.activeElement.id, 'answer-1');
    pupil.fill('answer-1', 0);
    pupil.click('[data-submit]');
    assert.equal(dialog.open, true);
    assert.equal(pupil.d.querySelector('#submit-missing').hidden, true);
    assert.deepEqual(labels(), []);
    assert.equal(pupil.d.querySelector('#confirm-submit').textContent, '确认提交');
    pupil.click('#cancel-submit');
    assert.equal(pupil.d.querySelector('#answer-30').value, '3');
    assert.equal(pupil.d.querySelector('#answer-49').value, '0');
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE assignment_id=? AND submitted_at IS NOT NULL').get(id).n, 0);
  });
});

test('[ui-1217] 漏题确认可返回补答，自动保存期间交卷顺序正确，80分原卷与错题本明确标注漏答',async()=>{
  await withPages(async({app,page,login})=>{
    const ids=seedAnalytics(app.db),id=publishAssignment(app.db,'先交会做的题'),questions=JSON.parse(app.db.prepare('SELECT questions FROM assignments WHERE id=?').get(id).questions),pupil=await page();await login(pupil,'lin','Teacher123!');
    pupil.click(`a[href="#/assignment/${id}"]`);await waitFor(()=>pupil.d.querySelector('#answer-form'),'打开练习');questions.slice(0,8).forEach((q,i)=>pupil.fill(`answer-${i}`,solution(q)));
    pupil.submit('answer-form');assert.ok(pupil.d.querySelector('#submit-missing').textContent.includes('2 题没答'));assert.equal(pupil.d.querySelector('#confirm-submit').textContent,'确认按现有答案交卷');pupil.click('#cancel-submit');assert.equal(pupil.d.querySelector('dialog').open,false);assert.equal(pupil.d.querySelector('.score-stamp'),null);
    let release,received;const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{received=r;});const original=pupil.w.fetch;
    pupil.w.fetch=async(path,options)=>{const response=await original(path,options);if(!String(path).endsWith('/draft'))return response;received();await gate;return response;};
    await started;pupil.submit('answer-form');pupil.click('#confirm-submit');assert.equal(pupil.d.querySelector('#answer-form fieldset').disabled,true);release();
    await waitFor(()=>pupil.d.querySelector('.score-stamp strong')?.textContent==='80','80分交卷');assert.equal([...pupil.d.querySelectorAll('.question-feedback')].filter(n=>n.textContent.includes('漏答')).length,2);
    const submitted=app.db.prepare('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?').get(id,ids.ids.lin);assert.equal(submitted.draft_revision,2);assert.equal(JSON.parse(submitted.answers).filter(a=>a===null).length,2);
    pupil.click('nav a[href="#/mistakes"]');await waitFor(()=>pupil.d.querySelector(`[data-mistake="${id}:9"]`),'漏答进入错题本');assert.ok(pupil.d.querySelector(`[data-mistake="${id}:9"]`).textContent.includes('漏答（未填）'));
    pupil.click(`[data-mistake="${id}:9"] .mistake-origin`);await waitFor(()=>pupil.d.querySelector('.source-question'),'漏答回原卷');assert.ok(pupil.d.querySelector('.source-question').textContent.includes('漏答'));
    const teacher=await page();await login(teacher,'teacher','Teacher123!');teacher.w.location.hash=`#/assignment/${id}/student/${ids.ids.lin}?classId=1`;await waitFor(()=>teacher.d.querySelector('.review-summary'),'教师原卷');assert.equal(teacher.d.querySelector('[data-review-question="8"] .review-verdict').textContent,'漏答');
    teacher.w.location.hash=`#/analytics?classId=1&from=&to=&assignmentId=${id}&questionNumber=9`;await waitFor(()=>teacher.d.querySelector('#analytics-detail'),'漏答统计');assert.equal(teacher.d.querySelector('#analytics-detail .analytics-counts>div:nth-child(3) dd').textContent,'1 人');assert.equal(teacher.d.querySelector(`[data-analytics-student="${ids.ids.lin}"] .analytics-status`).textContent,'漏答');
  });
});

test('[ui-1387] 我的作业分组并按本人实际截止排序，已交优先于到期状态，打开首页时到点自动移组', async () => {
  const start = Date.parse('2026-11-24T11:00:00Z');
  let now = start;
  const stamp = minutes => new Date(start + minutes * 60_000).toISOString();
  await withPages(async ({ app, page, login }) => {
    const db = app.db;
    const student = Number(db.prepare("INSERT INTO users(username,name,password_hash,role) SELECT 'sorter','小雨',password_hash,'student' FROM users WHERE role='teacher'").run().lastInsertRowid);
    const paper = (title, options = {}) => publishAssignment(db, title, options);
    const personal = paper('本人时间最少', { timeLimitMinutes: 10, dueAt: stamp(60) });
    const classFirst = paper('以全班截止为准', { timeLimitMinutes: 60, dueAt: stamp(2) });
    const regular = paper('全班三分钟后交', { dueAt: stamp(3) });
    const notStarted = paper('未开始也有全班截止', { timeLimitMinutes: 1, dueAt: stamp(4) });
    const untimed = paper('没有期限');
    const waiting = paper('开始后才限时', { timeLimitMinutes: 1 });
    const expired = paper('之前已到期', { dueAt: stamp(-5) });
    const done = paper('已交零分', { timeLimitMinutes: 1 });
    const begin = db.prepare('INSERT INTO assignment_starts(assignment_id,student_id,started_at) VALUES(?,?,?)');
    begin.run(personal, student, stamp(-9)); begin.run(classFirst, student, stamp(0)); begin.run(done, student, stamp(-15));
    db.prepare('INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score) VALUES(?,?,?,?,?,?)')
      .run(done, student, JSON.stringify(Array(10).fill(null)), stamp(-15), stamp(-15), 0);
    const pupil = await page({ cookie: '', now: () => start + 86400000, monotonic: () => now - start });
    await login(pupil, 'sorter', 'Teacher123!');
    const ids = label => [...pupil.d.querySelectorAll(`.work-group[aria-label="${label}"] .student-card`)].map(card => Number(card.hash.split('/').pop()));
    assert.deepEqual(ids('可提交'), [personal, classFirst, regular, notStarted, waiting, untimed]);
    assert.deepEqual(ids('已截止未交'), [expired]);
    assert.deepEqual(ids('已提交'), [done]);
    const card = id => pupil.d.querySelector(`.student-card[href="#/assignment/${id}"]`);
    assert.match(card(personal).textContent, /个人截止.*19:01/);
    assert.match(card(waiting).textContent, /开始作答后计时/);
    assert.equal(card(done).querySelector('.result-score').textContent.trim(), '0 分');
    now += 60000;
    await waitFor(() => ids('已截止未交').includes(personal), '个人到时自动移出可交组');
    assert.match(card(personal).textContent, /个人限时已到.*不能提交/);
    assert.deepEqual(ids('可提交'), [classFirst, regular, notStarted, waiting, untimed]);
    assert.deepEqual(ids('已提交'), [done]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM assignment_starts').get().n, 3);
    now += 60000;
    await waitFor(() => ids('已截止未交').includes(classFirst), '全班截止早于个人限时');
    assert.doesNotMatch(card(classFirst).textContent, /个人限时已到/);
  }, undefined, { clock: () => now });
});

test('[ui-1459] 个人限时页面：开始后倒计时、刷新续计、到时保留答案与保存草稿', async () => {
  let current = Date.parse('2026-11-24T11:00:00Z');
  await withPages(async ({ app, page, login }) => {
    const teacher = await page(); await login(teacher, 'teacher', 'Teacher123!');
    app.db.prepare("INSERT INTO users(username,name,password_hash,role) SELECT 'timed','计时学生',password_hash,'student' FROM users WHERE role='teacher'").run();
    teacher.fill('title', '20分钟练习'); teacher.fill('timeLimitMinutes', 20); await teacher.publish();
    await waitFor(() => teacher.d.querySelector('.report-stats'), '发布限时作业');
    let pupil = await page({ cookie: '', monotonic: () => current }); await login(pupil, 'timed', 'Teacher123!'); pupil.click('.student-card');
    await waitFor(() => pupil.d.querySelector('[data-action="start"]'), '打开开始说明');
    assert.equal(pupil.d.querySelector('#answer-form'), null);
    pupil.click('[data-action="start"]');
    await waitFor(() => pupil.d.querySelector('#countdown'), '开始倒计时');
    assert.ok(pupil.d.querySelector('#countdown').textContent.includes('20 分 00 秒'));
    pupil.fill('answer-0', 7); pupil.click('[data-action="save"]');
    await waitFor(() => pupil.d.querySelector('#save-state').textContent.includes('草稿保存于'), '保存限时草稿');
    const session = pupil.session, hash = pupil.w.location.hash; pupil.close();
    current += 5 * 60_000; pupil = await page(session, hash);
    assert.ok(pupil.d.querySelector('#countdown').textContent.includes('15 分 00 秒'));
    assert.equal(pupil.d.querySelector('#answer-0').value, '7');
    pupil.fill('answer-1', 9); current += 15 * 60_000;
    await waitFor(() => pupil.d.querySelector('[data-submit]').disabled, '个人到时禁交');
    assert.equal(pupil.d.querySelector('#answer-1').value, '9');
    pupil.click('[data-action="save"]');
    await waitFor(() => pupil.d.querySelector('#save-state').textContent.includes('草稿保存于'), '个人到时仍可存草稿');
    assert.equal(pupil.d.querySelector('.score-stamp'), null);
  }, undefined, { clock: () => current });
});

test('[ui-1487] INC-001 师生页面显示历史算式、续做混合草稿并回看批改', async () => {
  await withPages(async ({ page, login }) => {
    const teacher = await page(), pupil = await page();
    await login(teacher, 'teacher', teacherPassword);
    await login(pupil, 'pupil4', studentPassword);
    const card = id => `.assignment-card[href="#/assignment/${id}"]`;
    for (const p of [teacher, pupil]) {
      for (const [id, label] of [[11, '20 以内加减'], [22, '20 以内乘除'], [33, '100 以内混合运算']]) {
        assert.ok(p.d.querySelector(card(id)).textContent.includes(label));
      }
    }
    teacher.click(card(22));
    await waitFor(() => teacher.d.querySelector('.question-preview'), '教师查看乘除题');
    const productPreview = teacher.d.querySelectorAll('.question-preview span');
    assert.ok(productPreview[0].textContent.includes('2 × 1')); assert.ok(productPreview[1].textContent.includes('18 ÷ 3'));
    const graded = await page(); await login(graded, 'pupil3', studentPassword);
    graded.click(card(22));
    await waitFor(() => graded.d.querySelector('.score-stamp'), '学生回看已批乘除题');
    assert.ok(graded.d.querySelector('.equation label').textContent.includes('2 × 1'));
    assert.ok(graded.d.querySelector('.question-feedback').textContent.includes('正确答案：2'));
    assert.equal(graded.d.querySelector('.score-stamp strong').textContent, '80');
    assert.equal(graded.d.querySelector('fieldset').disabled, true);

    teacher.click('.back-link'); await waitFor(() => teacher.d.querySelector(card(33)), '返回教师列表');
    teacher.click(card(33)); pupil.click(card(33));
    await waitFor(() => teacher.d.querySelector('.question-preview') && pupil.d.querySelector('#answer-form'), '师生打开混合题');
    assert.ok(teacher.d.querySelector('.page-title p').textContent.includes('100 以内混合运算'));
    assert.ok(pupil.d.querySelector('.page-title p').textContent.includes('答案是 0–100 的整数'));
    const preview = teacher.d.querySelectorAll('.question-preview span');
    const labels = pupil.d.querySelectorAll('.equation label');
    for (const [i, expected] of [[1, '18 − (7 − 2)'], [2, '24 ÷ (12 ÷ 3)'], [4, '(6 ＋ 3) × 4'], [8, '60 ÷ (5 − 2)']]) {
      assert.ok(preview[i].textContent.includes(expected)); assert.ok(labels[i].textContent.includes(expected));
    }
    assert.equal(pupil.d.querySelector('#answer-1').value, '13');
    assert.equal(pupil.d.querySelector('#answer-0').value, '');
    pupil.fill('answer-0', 101); assert.equal(pupil.d.querySelector('#answer-form').checkValidity(), false);
    pupil.fill('answer-0', 27); assert.equal(pupil.d.querySelector('#answer-form').checkValidity(), true);
    pupil.click('[data-action="save"]');
    await waitFor(() => pupil.d.querySelector('#save-state').textContent.includes('草稿保存于'), '保存 27');
    pupil.close();
    const resumed = await page(pupil.session, '#/assignment/33');
    assert.equal(resumed.d.querySelector('#answer-0').value, '27');
    assert.equal(resumed.d.querySelector('#answer-1').value, '13');
    assert.equal(resumed.d.querySelector('#answer-2').value, '');
    historyAssignments[2].key.forEach((value, i) => resumed.fill(`answer-${i}`, i === 1 ? 17 : value));
    resumed.submit('answer-form'); resumed.click('#confirm-submit');
    await waitFor(() => resumed.d.querySelector('.score-stamp'), '混合运算批改');
    assert.equal(resumed.d.querySelector('.score-stamp strong').textContent, '90');
    assert.equal(resumed.d.querySelectorAll('.question.correct').length, 9);
    assert.ok(resumed.d.querySelector('.incorrect .question-feedback').textContent.includes('正确答案：13'));
    assert.equal(resumed.d.querySelector('[data-action="save"]'), null);
    teacher.click('[data-action="refresh"]');
    await waitFor(() => teacher.d.querySelectorAll('.score-cell')[2]?.textContent === '90', '教师查看新增成绩');
    assert.deepEqual([...teacher.d.querySelectorAll('.score-cell')].map(el => el.textContent), ['80', '70', '90']);
    assert.ok(teacher.d.querySelector('.report-stats div:last-child strong').textContent.startsWith('80'));
  }, createHistoryClass);
});

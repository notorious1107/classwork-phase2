import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishAssignment, solution } from '../../backend/store.mjs';
import { seedAnalytics } from '../fixtures/analytics.mjs';
import { historyAssignments } from '../fixtures/history.mjs';
import { readSheet } from 'read-excel-file/node';
import { withPages, waitFor } from '../support/dom.mjs';

function seedCalendar(app) {
  const db = app.db;
  db.prepare("INSERT INTO classes(name) VALUES('二班')").run();
  for (const [username, name, classId] of [['lin', '小林', 1], ['pending', '未交同学', 1], ['zhou', '小周', 2]]) db.prepare("INSERT INTO users(username,name,password_hash,role,class_id) SELECT ?,?,password_hash,'student',? FROM users WHERE role='teacher'").run(username, name, classId);
  const make = (title, createdAt, classIds = [1], dueAt = null) => {
    const id = publishAssignment(db, title, { classIds, dueAt }); db.prepare('UPDATE assignments SET created_at=? WHERE id=?').run(createdAt, id); return id;
  };
  const shared = make('周二同卷 <b>，周四截止', '2026-11-23T16:30:00Z', [1, 2], '2026-11-26T12:00:00Z');
  const pending = make('周二第二份', '2026-11-24T05:00:00Z');
  const other = make('二班专属', '2026-11-24T08:00:00Z', [2]);
  const december = make('十二月第一份', '2026-11-30T16:00:00Z', [1, 2]);
  make('闰日练习', '2024-02-28T16:00:00Z');
  const questions = JSON.parse(db.prepare('SELECT questions FROM assignments WHERE id=?').get(shared).questions);
  for (const [username, score] of [['lin', 90], ['zhou', 100]]) {
    const answers = questions.map((q, i) => score === 90 && i === 0 ? (solution(q) + 1) % 21 : solution(q));
    const student = db.prepare('SELECT id FROM users WHERE username=?').get(username);
    db.prepare('INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score) VALUES(?,?,?,?,?,?)')
      .run(shared, student.id, JSON.stringify(answers), '2026-11-24T06:00:00Z', '2026-11-24T06:00:00Z', score);
  }
  return { shared, pending, other, december };
}


function seedRecords(app) {
  const ids = seedCalendar(app), db = app.db;
  const pupil = username => db.prepare('SELECT id FROM users WHERE username=?').get(username).id;
  const original = historyAssignments[1], wrong = [...original.key]; wrong[0]++; wrong[1]++;
  db.prepare('UPDATE assignments SET questions=?,category=? WHERE id=?').run(JSON.stringify(original.questions), original.category, ids.shared);
  db.prepare('UPDATE submissions SET answers=?,score=80 WHERE assignment_id=? AND student_id=?').run(JSON.stringify(wrong), ids.shared, pupil('lin'));
  db.prepare('UPDATE submissions SET answers=? WHERE assignment_id=? AND student_id=?').run(JSON.stringify(original.key), ids.shared, pupil('zhou'));
  db.prepare('INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score) VALUES(?,?,?,?,?,?)').run(ids.shared, pupil('pending'), JSON.stringify([0, null, 16, ...Array(7).fill(null)]), '2026-11-24T04:00:00Z', null, null);
  const mixed = publishAssignment(db, '上周先乘除后加减', { category: 'mixed-100', questionCount: 50, grade: 3, knowledgePoints: ['precedence'] });
  db.prepare('UPDATE assignments SET created_at=? WHERE id=?').run('2026-11-17T01:00:00Z', mixed);
  db.prepare('INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score) VALUES(?,?,?,?,?,?)').run(mixed, pupil('lin'), JSON.stringify([0, ...Array(49).fill(null)]), '2026-11-18T01:00:00Z', null, null);
  db.prepare("INSERT INTO users(username,name,password_hash,role,class_id) SELECT 'blank','小林',password_hash,'student',1 FROM users WHERE role='teacher'").run();
  db.prepare("INSERT INTO classes(name) VALUES('空班')").run();
  return { ...ids, mixed, lin: pupil('lin'), pendingStudent: pupil('pending'), zhou: pupil('zhou'), blank: pupil('blank') };
}


test('[ui-553] 教师转班后能从原班成绩表和新班个人记录打开同一原卷，学生可自行回看', async () => {
  await withPages(async ({ app, page, login }) => {
    const ids = seedRecords(app), teacher = await page();
    await login(teacher, 'teacher', 'Teacher123!');
    teacher.click('nav a[href="#/students"]');
    const transferSelect = `[data-student-class="${ids.lin}"]`;
    await waitFor(() => teacher.d.querySelector(transferSelect), '找到原班学生');
    const select = teacher.d.querySelector(transferSelect);
    select.value = '2'; select.dispatchEvent(new teacher.w.Event('change', { bubbles: true }));
    await waitFor(() => teacher.d.querySelector('#student-list') && !teacher.d.querySelector(transferSelect), '学生名单已转班');
    teacher.w.location.hash = `#/assignment/${ids.shared}?classId=1`;
    const rowLink = `.student-review-link[href*="student/${ids.lin}?"]`;
    await waitFor(() => teacher.d.querySelector(rowLink), '原班仍有该生成绩');
    teacher.click(rowLink);
    await waitFor(() => teacher.d.querySelector('.review-total strong')?.textContent === '80', '查看原班的 80 分卷');
    const answers = () => [...teacher.d.querySelectorAll('.review-student-answer')].map(el => el.textContent);
    const original = answers();
    teacher.click('.review-links a[href*="/history"]');
    const entry = `[data-history-assignment="${ids.shared}"]`;
    await waitFor(() => teacher.d.querySelector(entry), '转入班个人记录');
    assert.equal(teacher.d.querySelector('[name="currentClass"]').value, '2');
    assert.match(teacher.d.querySelector(entry).textContent, /原班级历史作业/);
    teacher.click(entry);
    await waitFor(() => teacher.d.querySelector('.review-total'), '从个人记录打开原卷');
    assert.deepEqual(answers(), original);
    assert.match(teacher.d.querySelector('.review-links a').getAttribute('href'), /classId=1/);
    teacher.click('.back-link');
    await waitFor(() => teacher.d.querySelector(entry), '返回新班个人记录');
    const pupil = await page(); await login(pupil, 'lin', 'Teacher123!');
    pupil.click(`.student-card[href="#/assignment/${ids.shared}"]`);
    await waitFor(() => pupil.d.querySelector('.score-stamp strong')?.textContent === '80', '学生自己的已交原卷');
    assert.equal(pupil.d.querySelector('#answer-0').value, original[0]);
    assert.equal(pupil.d.querySelector('#answer-0').matches(':disabled'), true);
  });
});

test('[ui-589] 教师在成绩页切班导出对应 Excel，下载失败可在原页重试', async () => {
  await withPages(async ({ app, page, login }) => {
    const {a} = seedAnalytics(app.db), teacher = await page();
    await login(teacher,'teacher','Teacher123!');
    teacher.w.location.hash = `#/assignment/${a}?classId=1`;
    const button = '[data-action="export-grades"]', downloads = [];
    let blob;
    teacher.w.URL.createObjectURL = file => { blob = file; return 'blob:grade-export'; };
    teacher.w.URL.revokeObjectURL = () => {};
    teacher.d.addEventListener('click', event => {
      const link = event.target.closest('a[download]');
      if (link) { event.preventDefault(); downloads.push({filename:link.download, blob}); }
    });
    await waitFor(()=>teacher.d.querySelector(button), '成绩导出入口');
    teacher.session.failPath = '/report.xlsx'; teacher.click(button);
    await waitFor(()=>teacher.d.querySelector('#notice').textContent.includes('连接失败') && !teacher.d.querySelector(button).disabled, '导出重试');
    assert.equal(downloads.length,0); teacher.session.failPath = '';
    teacher.click(button); await waitFor(()=>downloads.length === 1, '一班下载');
    const picker = teacher.d.querySelector('[name="currentClass"]');
    picker.value = '2'; picker.dispatchEvent(new teacher.w.Event('change',{bubbles:true}));
    await waitFor(()=>teacher.d.querySelector('.score-cell')?.textContent === '40', '切换二班成绩');
    teacher.click(button); await waitFor(()=>downloads.length === 2, '二班下载');
    for (const [index,name,students] of [[0,'一班',['lin','nan','draft','blank']],[1,'二班',['zhou']]]) {
      assert.ok(downloads[index].filename.startsWith(name+'-'));
      const rows = await readSheet(Buffer.from(await downloads[index].blob.arrayBuffer()));
      assert.deepEqual(rows.slice(1).map(r=>r[0]),students);
    }
    const pupil = await page(); await login(pupil,'lin','Teacher123!');
    pupil.w.location.hash = `#/assignment/${a}`;
    await waitFor(()=>pupil.d.querySelector('.score-stamp'), '学生原卷');
    assert.equal(pupil.d.querySelector(button),null);
  });
});

test('[ui-623] 教师从成绩姓名查看原卷和未评分草稿，刷新、成绩表与月历往返保持上下文', async () => {
  await withPages(async ({ app, page, login }) => {
    const ids = seedRecords(app), teacher = await page(); await login(teacher, 'teacher', 'Teacher123!');
    const before = app.db.prepare('SELECT * FROM submissions ORDER BY assignment_id,student_id').all();
    const report = `#/assignment/${ids.shared}?classId=1&calendar=2026-11-24`;
    teacher.w.location.hash = report; await waitFor(() => teacher.d.querySelector('.report-stats'), '原班成绩表');
    teacher.click(`.student-review-link[href*="student/${ids.lin}?"]`);
    await waitFor(() => teacher.d.querySelectorAll('.review-question').length === 10, '已交原卷');
    assert.equal(teacher.d.querySelector('.review-total strong').textContent, '80');
    assert.equal(teacher.d.querySelectorAll('.review-question.incorrect').length, 2);
    assert.equal(teacher.d.querySelectorAll('.review-question.correct').length, 8);
    assert.equal(teacher.d.querySelector('[data-review-question="0"] .review-student-answer').textContent, '3');
    assert.equal(teacher.d.querySelector('[data-review-question="0"] .review-correct-answer').textContent, '2');
    assert.equal(teacher.d.querySelector('[data-review-question="4"] .review-student-answer').textContent, '0');
    assert.equal(teacher.d.querySelector('.review-summary h2 b'), null);
    assert.equal(teacher.d.querySelector('#answer-form'), null); assert.equal(teacher.d.querySelector('[data-action="save"]'), null);
    assert.equal(teacher.d.querySelector('.back-link').getAttribute('href'), report);
    const refreshed = await page(teacher.session, teacher.w.location.hash);
    assert.equal(refreshed.d.querySelector('.review-total strong').textContent, '80'); refreshed.close();
    teacher.click('.back-link'); await waitFor(() => teacher.d.querySelector('.report-stats'), '回成绩表');
    teacher.click(`.student-review-link[href*="student/${ids.pendingStudent}?"]`);
    await waitFor(() => teacher.d.querySelector('.review-status.ungraded'), '已保存草稿');
    assert.ok(teacher.d.querySelector('.review-status').textContent.includes('未交、未评分'));
    assert.ok(teacher.d.querySelector('.review-status').textContent.includes('2026/11/24 12:00'));
    assert.equal(teacher.d.querySelector('.review-total'), null);
    assert.equal(teacher.d.querySelectorAll('.review-question.incorrect,.review-question.correct').length, 0);
    assert.equal(teacher.d.querySelector('[data-review-question="0"] .review-student-answer').textContent, '0');
    assert.equal(teacher.d.querySelector('[data-review-question="1"] .review-student-answer').textContent, '未填');
    assert.equal(teacher.d.querySelector('[data-review-question="1"] .review-correct-answer').textContent, '6');
    teacher.click('.back-link'); await waitFor(() => teacher.d.querySelector('.report-stats'), '再回成绩表');
    teacher.click(`.student-review-link[href*="student/${ids.blank}?"]`);
    await waitFor(() => teacher.d.querySelector('.review-status')?.textContent.includes('暂无已保存答案'), '未保存原卷');
    assert.equal([...teacher.d.querySelectorAll('.review-student-answer')].filter(el => el.textContent === '未填').length, 10);
    teacher.click('.back-link'); await waitFor(() => teacher.d.querySelector('.report-stats'), '回成绩');
    teacher.click('.back-link'); await waitFor(() => teacher.d.querySelector('.month-calendar'), '回月历');
    assert.equal(teacher.d.querySelector('.calendar-day[aria-current="date"] time').getAttribute('datetime'), '2026-11-24');
    assert.deepEqual(app.db.prepare('SELECT * FROM submissions ORDER BY assignment_id,student_id').all(), before);
  }, undefined, { clock: () => Date.parse('2026-11-24T08:00:00Z') });
});

test('[ui-663] 个人练习记录按日期知识点查询、原卷返回保留筛选，同名学生和切班不混入', async () => {
  await withPages(async ({ app, page, login }) => {
    const ids = seedRecords(app), teacher = await page(); await login(teacher, 'teacher', 'Teacher123!');
    teacher.click('nav a[href="#/students"]'); await waitFor(() => teacher.d.querySelector('.student-record-link'), '名单记录入口');
    teacher.click(`.student-record-link[href*="students/${ids.lin}/history"]`);
    await waitFor(() => teacher.d.querySelector('#history-filter-form'), '小林练习记录');
    assert.ok(teacher.d.querySelector('[name="historyStudent"]').textContent.includes('小林 · lin'));
    assert.ok(teacher.d.querySelector('[name="historyStudent"]').textContent.includes('小林 · blank'));
    teacher.fill('from', '2026-11-24'); teacher.fill('to', '2026-11-24'); teacher.fill('topic', 'mul-div-20'); teacher.submit('history-filter-form');
    await waitFor(() => teacher.d.querySelectorAll('.history-item').length === 1 && teacher.d.querySelector('[name="topic"]')?.value === 'mul-div-20', '按发布日期查乘除');
    assert.ok(teacher.d.querySelector('.history-item').textContent.includes('80'));
    assert.ok(teacher.d.querySelector('.history-item').textContent.includes('2026/11/24 00:30'));
    const filteredHash = teacher.w.location.hash;
    teacher.click('.history-item'); await waitFor(() => teacher.d.querySelector('.review-total'), '记录打开原卷');
    assert.equal(teacher.d.querySelector('.back-link').getAttribute('href'), filteredHash);
    const refreshed = await page(teacher.session, teacher.w.location.hash);
    refreshed.click('.back-link'); await waitFor(() => refreshed.d.querySelector('#history-filter-form'), '刷新原卷后返回筛选');
    assert.equal(refreshed.d.querySelector('[name="from"]').value, '2026-11-24'); assert.equal(refreshed.d.querySelector('[name="topic"]').value, 'mul-div-20'); refreshed.close();
    teacher.click('.back-link'); await waitFor(() => teacher.d.querySelector('#history-filter-form'), '回记录');
    teacher.fill('from', '2026-11-16'); teacher.fill('to', '2026-11-22'); teacher.fill('topic', 'precedence'); teacher.submit('history-filter-form');
    await waitFor(() => teacher.d.querySelector(`[data-history-assignment="${ids.mixed}"]`), '上周知识点筛选');
    assert.ok(teacher.d.querySelector('.history-item').textContent.includes('未交、未评分'));
    teacher.click('.history-item'); await waitFor(() => teacher.d.querySelectorAll('.review-question').length === 50, '50题草稿原卷');
    teacher.click('.back-link'); await waitFor(() => teacher.d.querySelector('#history-filter-form'), '返回上周筛选');
    teacher.fill('from', '2026-11-25'); teacher.submit('history-filter-form');
    assert.ok(teacher.d.querySelector('#history-error').textContent.includes('开始日期不能晚于结束日期'));
    teacher.click('.history-filters a.button'); await waitFor(() => teacher.d.querySelector('[name="from"]')?.value === '', '清空筛选');
    const select = teacher.d.querySelector('[name="historyStudent"]'); select.value = String(ids.blank); select.dispatchEvent(new teacher.w.Event('change', { bubbles: true }));
    await waitFor(() => teacher.d.querySelector('.page-title p')?.textContent.includes('blank'), '切换同名学生');
    assert.equal(teacher.d.querySelector('.history-score strong'), null);
    const changeClass = async id => { const field = teacher.d.querySelector('[name="currentClass"]'); field.value = String(id); field.dispatchEvent(new teacher.w.Event('change', { bubbles: true })); await waitFor(() => teacher.d.querySelector('[name="currentClass"]')?.value === String(id) && !teacher.d.querySelector('.loading'), '记录切班'); };
    await changeClass(2); assert.ok(teacher.d.querySelector('.page-title p').textContent.includes('zhou'));
    assert.equal(teacher.d.querySelectorAll('[name="historyStudent"] option').length, 1);
    assert.ok(!teacher.d.querySelector(`[data-history-assignment="${ids.pending}"]`));
    assert.equal(teacher.d.querySelector(`[data-history-assignment="${ids.shared}"] .history-score strong`).textContent, '100');
    await changeClass(3); assert.ok(teacher.d.querySelector('.empty').textContent.includes('本班还没有学生'));
    await changeClass(1); await waitFor(() => teacher.d.querySelector('#history-filter-form'), '返回一班');
    teacher.fill('from', '2027-01-01'); teacher.submit('history-filter-form');
    await waitFor(() => teacher.d.querySelector('.history-list .empty'), '空筛选');
    teacher.click('.back-link'); await waitFor(() => teacher.d.querySelector('#student-form'), '回原班名单');
    await changeClass(2); assert.equal(teacher.d.querySelector('tbody').textContent.includes('小周'), true);
  }, undefined, { clock: () => Date.parse('2026-11-24T08:00:00Z') });
});

test('[ui-707] 学生原卷与记录断网可重试，跨班或学生账号不能查看教师记录', async () => {
  await withPages(async ({ app, page, login }) => {
    const ids = seedRecords(app), teacher = await page(); await login(teacher, 'teacher', 'Teacher123!');
    teacher.session.failPath = `/assignments/${ids.shared}/students/`;
    teacher.w.location.hash = `#/assignment/${ids.shared}/student/${ids.lin}?classId=1`;
    await waitFor(() => teacher.d.querySelector('.empty p')?.textContent.includes('连接失败'), '原卷断网');
    teacher.session.failPath = ''; teacher.click('[data-action="refresh"]'); await waitFor(() => teacher.d.querySelector('.review-total'), '原卷重试');
    teacher.w.location.hash = `#/assignment/${ids.shared}/student/${ids.zhou}?classId=1`;
    await waitFor(() => teacher.d.querySelector('.empty p')?.textContent.includes('成绩名单'), '跨班原卷拦截');
    assert.equal(teacher.d.querySelector('.review-question'), null);
    teacher.session.failPath = '/history?'; teacher.w.location.hash = `#/students/${ids.lin}/history?classId=1`;
    await waitFor(() => teacher.d.querySelector('.empty p')?.textContent.includes('连接失败'), '记录断网');
    teacher.session.failPath = ''; teacher.click('[data-action="refresh"]'); await waitFor(() => teacher.d.querySelector('#history-filter-form'), '记录重试');
    const pupil = await page(); await login(pupil, 'lin', 'Teacher123!');
    pupil.w.location.hash = `#/assignment/${ids.shared}/student/${ids.pendingStudent}?classId=1`;
    await waitFor(() => pupil.d.querySelector('.student-grid') && !pupil.d.querySelector('.loading'), '学生不能访问教师原卷');
    assert.equal(pupil.d.querySelector('.review-question'), null); assert.equal(pupil.d.querySelector('#history-filter-form'), null);
  }, undefined, { clock: () => Date.parse('2026-11-24T08:00:00Z') });
});

test('[ui-782] 教师月历翻月、日期归类、分班统计与成绩往返保留班级日期', async () => {
  await withPages(async ({ app, page, login }) => {
    const ids = seedCalendar(app), teacher = await page(); await login(teacher, 'teacher', 'Teacher123!');
    teacher.click('nav a[href="#/calendar"]');
    await waitFor(() => teacher.d.querySelector('.month-calendar'), '练习月历');
    assert.equal(teacher.d.querySelector('[name="calendarMonth"]').value, '2026-11');
    assert.equal(teacher.d.querySelectorAll('.calendar-day').length, 30);
    assert.equal(teacher.d.querySelector('nav a[href="#/calendar"]').getAttribute('aria-current'), 'page');
    const card = id => teacher.d.querySelector(`[data-calendar-assignment="${id}"]`);
    const scores = id => [...card(id).querySelectorAll('.card-stats strong')].map(n => n.firstChild.textContent);
    assert.equal(teacher.d.querySelectorAll('.calendar-paper').length, 2);
    assert.deepEqual(scores(ids.shared), ['1', '1', '90']);
    assert.ok(card(ids.shared).textContent.includes('2026/11/24 00:30'));
    assert.ok(card(ids.shared).textContent.includes('截止：2026/11/26 20:00'));
    assert.equal(card(ids.shared).querySelector('h3 b'), null);
    assert.equal(card(ids.pending).querySelector('.calendar-no-average').textContent, '暂无均分');
    teacher.click('.calendar-day[href*="day=2026-11-26"]');
    await waitFor(() => teacher.d.querySelector('.calendar-day[aria-current="date"] time')?.getAttribute('datetime') === '2026-11-26', '截止日期不代替发布日期');
    assert.equal(teacher.d.querySelectorAll('.calendar-paper').length, 0);
    assert.ok(teacher.d.querySelector('.calendar-daily').textContent.includes('这一天没有发布练习'));
    teacher.click('.calendar-day[href*="day=2026-11-24"]');
    await waitFor(() => card(ids.shared), '回到周二');
    teacher.click(`[data-calendar-assignment="${ids.shared}"]`);
    await waitFor(() => teacher.d.querySelector('.report-stats'), '进入现有成绩明细');
    assert.ok(teacher.w.location.hash.includes('classId=1')); assert.ok(teacher.w.location.hash.includes('calendar=2026-11-24'));
    assert.ok(teacher.d.querySelector('tbody').textContent.includes('小林')); assert.ok(!teacher.d.querySelector('tbody').textContent.includes('小周'));
    assert.equal(teacher.d.querySelector('.back-link').textContent, '← 返回练习月历');
    teacher.click('.back-link'); await waitFor(() => teacher.d.querySelector('.month-calendar'), '从明细返回月历');
    assert.equal(teacher.d.querySelector('.calendar-day[aria-current="date"] time').getAttribute('datetime'), '2026-11-24');
    const classSelect = teacher.d.querySelector('[name="currentClass"]'); classSelect.value = '2'; classSelect.dispatchEvent(new teacher.w.Event('change', { bubbles: true }));
    await waitFor(() => teacher.d.querySelector('#calendar-daily-title')?.textContent.startsWith('二班'), '月历切二班');
    assert.deepEqual(scores(ids.shared), ['1', '0', '100']); assert.equal(card(ids.pending), null); assert.ok(card(ids.other));
    const session = teacher.session, hash = teacher.w.location.hash;
    const refreshed = await page(session, hash);
    assert.equal(refreshed.d.querySelector('[name="currentClass"]').value, '2');
    assert.equal(refreshed.d.querySelector(`[data-calendar-assignment="${ids.shared}"] .card-stats div:last-child strong`).textContent, '100');
    refreshed.close();
    teacher.click('[aria-label="下个月"]');
    await waitFor(() => teacher.d.querySelector('.month-calendar')?.getAttribute('aria-label') === '2026-12 练习月历', '翻到十二月');
    assert.equal(teacher.d.querySelectorAll('.calendar-day').length, 31); assert.ok(card(ids.december));
    teacher.click('[aria-label="下个月"]');
    await waitFor(() => teacher.d.querySelector('.month-calendar')?.getAttribute('aria-label') === '2027-01 练习月历', '跨年翻月');
    teacher.click('[aria-label="上个月"]');
    await waitFor(() => teacher.d.querySelector('.month-calendar')?.getAttribute('aria-label') === '2026-12 练习月历', '上一月');
    teacher.fill('calendarMonth', '2024-02'); teacher.d.querySelector('[name="calendarMonth"]').dispatchEvent(new teacher.w.Event('change', { bubbles: true }));
    await waitFor(() => teacher.d.querySelector('.month-calendar')?.getAttribute('aria-label') === '2024-02 练习月历', '直接选闰年月份');
    assert.equal(teacher.d.querySelectorAll('.calendar-day').length, 29);
    assert.ok(teacher.d.querySelector('.calendar-month-total').textContent.includes('共 0 份练习'));
    teacher.click('.calendar-toolbar .text-button');
    await waitFor(() => teacher.d.querySelector('.month-calendar')?.getAttribute('aria-label') === '2026-11 练习月历', '回到北京时间本月');
    teacher.click(`[data-calendar-assignment="${ids.shared}"]`); await waitFor(() => teacher.d.querySelector('.report-stats'), '二班进入成绩');
    const detail = await page(session, teacher.w.location.hash);
    assert.equal(detail.d.querySelector('[name="currentClass"]').value, '2');
    assert.ok(detail.d.querySelector('tbody').textContent.includes('小周')); assert.ok(!detail.d.querySelector('tbody').textContent.includes('小林'));
    detail.click('.back-link'); await waitFor(() => detail.d.querySelector('#calendar-daily-title')?.textContent.startsWith('二班'), '明细刷新后返回原班日期');
  }, undefined, { clock: () => Date.parse('2026-11-24T08:00:00Z') });
});

test('[ui-840] 月历断网重试、错误月份和日期、延迟响应不会串班', async () => {
  await withPages(async ({ app, page, login }) => {
    const ids = seedCalendar(app), teacher = await page(); await login(teacher, 'teacher', 'Teacher123!');
    const route = id => `#/calendar?classId=${id}&month=2026-11&day=2026-11-24`;
    teacher.w.location.hash = route(1); await waitFor(() => teacher.d.querySelector('.month-calendar'), '打开固定日期');
    teacher.session.failPath = '/calendar?'; teacher.click('[data-action="refresh"]');
    await waitFor(() => teacher.d.querySelector('.empty h2')?.textContent.includes('暂时没有打开'), '月历断网错误');
    assert.equal(teacher.d.querySelector('.calendar-paper'), null);
    teacher.session.failPath = ''; teacher.click('[data-action="refresh"]');
    await waitFor(() => teacher.d.querySelector('.month-calendar'), '重试月历');
    teacher.w.location.hash = '#/calendar?classId=1&month=2026-13';
    await waitFor(() => teacher.d.querySelector('.empty p')?.textContent.includes('YYYY-MM'), '月份校验');
    teacher.w.location.hash = '#/calendar?classId=1&month=2024-02&day=2024-02-30';
    await waitFor(() => teacher.d.querySelector('.empty p')?.textContent.includes('日期不在当前月份'), '日期校验');
    teacher.w.location.hash = route(2); await waitFor(() => teacher.d.querySelector('#calendar-daily-title')?.textContent.startsWith('二班'), '进入二班');
    let release, received, parsed;
    const gate = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { received = resolve; }), completed = new Promise(resolve => { parsed = resolve; });
    const original = teacher.w.fetch;
    teacher.w.fetch = async (path, options) => {
      const response = await original(path, options);
      if (!String(path).includes('/calendar?classId=1&')) return response;
      received(); await gate;
      return { ok: response.ok, status: response.status, json: async () => { const value = await response.json(); parsed(); return value; } };
    };
    teacher.w.location.hash = route(1); await started;
    teacher.w.location.hash = route(2); await waitFor(() => teacher.d.querySelector('#calendar-daily-title')?.textContent.startsWith('二班'), '等待新班级响应');
    release(); await completed; await new Promise(resolve => setImmediate(resolve));
    assert.equal(teacher.d.querySelector('[name="currentClass"]').value, '2');
    assert.equal(teacher.d.querySelector(`[data-calendar-assignment="${ids.shared}"] .card-stats div:last-child strong`).textContent, '100');
    assert.equal(teacher.d.querySelector(`[data-calendar-assignment="${ids.pending}"]`), null);
  }, undefined, { clock: () => Date.parse('2026-11-24T08:00:00Z') });
});

test('[ui-873] 教师班级学情的加权均分、常错题、逐人原答案、原卷往返和换班范围', async () => {
  await withPages(async ({ app, page, login }) => {
    const {a,ids} = seedAnalytics(app.db); let teacher = await page(); await login(teacher,'teacher','Teacher123!');
    teacher.click('nav a[href="#/analytics"]'); await waitFor(()=>teacher.d.querySelector('#analytics-filter-form'),'学情入口');
    assert.equal(teacher.d.querySelector('[name="from"]').value,'2026-11-18');
    assert.equal(teacher.d.querySelector('[name="to"]').value,'2026-11-24');
    teacher.fill('from','2026-11-17'); teacher.fill('to','2026-11-19'); teacher.submit('analytics-filter-form');
    const metrics = () => [...teacher.d.querySelectorAll('.analytics-summary strong')].map(n=>n.textContent);
    await waitFor(()=>metrics().join(',')==='2,3,5,80','80/100/60 逐份均分');
    assert.equal(teacher.d.querySelector('nav [aria-current="page"]').textContent,'班级学情');
    assert.equal(teacher.d.querySelectorAll('.analytics-question').length,6);
    assert.ok(teacher.d.querySelector(`[data-analytics-question="${a}:1"]`).textContent.includes('周二练习 <A>'));
    assert.equal(teacher.d.querySelector('.analytics-question A'),null);
    teacher.click(`[data-analytics-question="${a}:1"]`); await waitFor(()=>teacher.d.querySelector('#analytics-detail'),'逐人原答案');
    assert.equal(teacher.d.querySelector('#analytics-detail .analytics-expression').textContent,'8 − 8 ＝ 0');
    const row = id => teacher.d.querySelector(`[data-analytics-student="${id}"]`);
    assert.equal(row(ids.nan).children[2].textContent,'0');
    assert.ok(row(ids.draft).textContent.includes('未交、未评分'));assert.equal(row(ids.draft).children[2].textContent,'草稿：0');
    assert.equal(row(ids.blank).children[2].textContent,'未保存答案');assert.equal(row(ids.zhou),null);
    teacher.click('[name="analyticsAll"]');assert.equal(teacher.d.querySelectorAll('.analytics-question').length,20);
    const detailHash=teacher.w.location.hash;
    teacher.close();teacher=await page(teacher.session,detailHash);
    assert.equal(teacher.d.querySelectorAll('.analytics-question').length,20);assert.ok(teacher.d.querySelector('[name="analyticsAll"]').checked);
    teacher.click(`[data-analytics-student="${ids.lin}"] .student-name`); await waitFor(()=>teacher.d.querySelector('.review-summary'),'学情到原卷');
    assert.equal(teacher.d.querySelector('.review-total strong').textContent,'80');assert.equal(teacher.d.querySelector('.back-link').textContent,'← 返回班级学情');
    teacher.click('.back-link');await waitFor(()=>teacher.d.querySelector('#analytics-detail'),'返回保留范围及题号');
    assert.equal(teacher.w.location.hash,detailHash);
    teacher.click(`[data-analytics-question="${a}:2"]`);await waitFor(()=>teacher.d.querySelector('#analytics-detail h2')?.textContent.startsWith('第 2 题'),'已交漏答');
    assert.equal(row(ids.lin).children[1].textContent,'漏答');assert.equal(row(ids.lin).children[2].textContent,'未填');
    const chooser=teacher.d.querySelector('[name="currentClass"]');chooser.value='2';chooser.dispatchEvent(new teacher.w.Event('change',{bubbles:true}));
    await waitFor(()=>metrics().join(',')==='1,1,0,40','切班独立均分');
    assert.equal(teacher.d.querySelector('#analytics-detail'),null);assert.equal(teacher.d.querySelector('[name="from"]').value,'2026-11-17');
    assert.ok(!teacher.w.location.hash.includes('assignmentId='));
    teacher.click(`[data-analytics-question="${a}:1"]`);await waitFor(()=>teacher.d.querySelector('#analytics-detail'),'二班原答案');
    assert.deepEqual([...teacher.d.querySelectorAll('[data-analytics-student]')].map(n=>n.dataset.analyticsStudent),[String(ids.zhou)]);
    teacher.fill('from','2026-11-20');teacher.fill('to','2026-11-19');teacher.submit('analytics-filter-form');
    assert.ok(teacher.d.querySelector('#analytics-error').textContent.includes('开始日期不能晚于结束日期'));
    teacher.fill('from','2026-12-01');teacher.fill('to','2026-12-01');teacher.submit('analytics-filter-form');
    await waitFor(()=>metrics().join(',')==='0,0,0,暂无均分','无练习范围');
    assert.ok(teacher.d.querySelector('#analytics-question-list').textContent.includes('当前范围没有练习'));
    teacher.click('#analytics-filter-form a');await waitFor(()=>metrics().join(',')==='1,1,0,40','清空日期全部历史');
    assert.equal(teacher.d.querySelector('[name="from"]').value,'');assert.equal(teacher.d.querySelector('[name="to"]').value,'');
    const student=await page();await login(student,'lin','Teacher123!');assert.equal(student.d.querySelector('nav a[href="#/analytics"]'),null);
  },undefined,{clock:()=>Date.parse('2026-11-23T16:05:00Z')});
});

test('[ui-919] 学情无人提交与零分展示、断网重试、无效题号和延迟响应不串班',async()=>{
  await withPages(async({app,page,login})=>{
    const {a,ids}=seedAnalytics(app.db), pending=publishAssignment(app.db,'无人交',{classIds:[1]});
    app.db.prepare('UPDATE assignments SET created_at=? WHERE id=?').run('2026-12-01T00:00:00Z',pending);
    const teacher=await page();await login(teacher,'teacher','Teacher123!');
    const route = id => `#/analytics?classId=${id}&from=2026-11-17&to=2026-11-19`;
    teacher.w.location.hash='#/analytics?classId=1&from=2026-12-01&to=2026-12-01';
    await waitFor(()=>teacher.d.querySelector('.analytics-summary'),'无人提交范围');
    assert.equal(teacher.d.querySelector('.analytics-summary>div:last-child strong').textContent,'暂无均分');
    teacher.click('[name="analyticsAll"]');assert.equal(teacher.d.querySelectorAll('.analytics-question').length,10);
    assert.ok(teacher.d.querySelector('.analytics-counts>div:last-child').textContent.includes('4 人'));
    app.db.prepare('INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score) VALUES(?,?,?,?,?,?)').run(pending,ids.lin,JSON.stringify(Array(10).fill(0)),'2026-12-02T00:00:00Z','2026-12-02T00:00:00Z',0);
    teacher.click('[data-action="refresh"]');await waitFor(()=>teacher.d.querySelector('.analytics-summary>div:last-child strong')?.textContent==='0','实际均分零');
    teacher.session.failPath='/analytics?';teacher.click('[data-action="refresh"]');await waitFor(()=>teacher.d.querySelector('.empty h2')?.textContent.includes('暂时没有打开'),'断网');
    assert.equal(teacher.d.querySelector('.analytics-summary'),null);
    teacher.session.failPath='';teacher.click('[data-action="refresh"]');await waitFor(()=>teacher.d.querySelector('.analytics-summary'),'重试');
    teacher.w.location.hash=route(1)+`&assignmentId=${a}&questionNumber=11`;
    await waitFor(()=>teacher.d.querySelector('.empty p')?.textContent.includes('没有这道题'),'无效题号');
    teacher.w.location.hash=route(2);await waitFor(()=>teacher.d.querySelector('.analytics-heading h2')?.textContent.startsWith('二班'),'进入二班');
    let release,received,parsed;
    const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{received=r;}),completed=new Promise(r=>{parsed=r;});
    const original=teacher.w.fetch;
    teacher.w.fetch=async(path,options)=>{
      const response=await original(path,options);if(!String(path).includes('/analytics?classId=1&'))return response;
      received();await gate;return{ok:response.ok,status:response.status,json:async()=>{const value=await response.json();parsed();return value;}};
    };
    teacher.w.location.hash=route(1);await started;teacher.w.location.hash=route(2);
    await waitFor(()=>teacher.d.querySelector('.analytics-heading h2')?.textContent.startsWith('二班'),'新班先完成');release();await completed;await new Promise(r=>setImmediate(r));
    assert.equal(teacher.d.querySelector('[name="currentClass"]').value,'2');
    assert.equal(teacher.d.querySelector('.analytics-summary>div:last-child strong').textContent,'40');
  });
});

test('[ui-1429] 教师打开限时成绩表后能获知新开始的计时，每名学生到点单独标明不能提交', async () => {
  let now = Date.parse('2026-11-24T11:00:00Z');
  await withPages(async ({ app, page, login }) => {
    const { ids } = seedAnalytics(app.db);
    const id = publishAssignment(app.db, '各自计时', { timeLimitMinutes: 2, classIds: [1, 2] });
    const teacher = await page({ cookie: '', now: () => now - 86400000, monotonic: () => now });
    await login(teacher, 'teacher', 'Teacher123!');
    teacher.click(`a[href="#/assignment/${id}"]`);
    await waitFor(() => teacher.d.querySelector('#report-progress'), '打开限时成绩表');
    const row = username => [...teacher.d.querySelectorAll('#report-progress tbody tr')].find(tr => tr.children[1].textContent === username);
    assert.equal(row('lin').querySelector('.badge').textContent, '待完成');
    const begin = app.db.prepare('INSERT INTO assignment_starts(assignment_id,student_id,started_at) VALUES(?,?,?)');
    begin.run(id, ids.lin, new Date(now).toISOString());
    now += 60000;
    begin.run(id, ids.nan, new Date(now).toISOString());
    teacher.w.dispatchEvent(new teacher.w.Event('focus'));
    await waitFor(() => row('lin').querySelector('.badge').textContent === '作答中', '已打开的成绩表同步个人起点');
    now += 60000;
    await waitFor(() => row('lin').querySelector('.badge.overdue'), '到点自动更新个人状态');
    assert.match(row('lin').textContent, /个人限时已到.*未交.*不能提交/);
    assert.equal(row('nan').querySelector('.badge').textContent, '作答中');
    assert.equal(row('blank').querySelector('.badge').textContent, '待完成');
    assert.equal(row('zhou'), undefined);
    assert.equal(row('lin').querySelector('.score-cell').textContent, '—');
    assert.deepEqual([...teacher.d.querySelectorAll('.report-stats strong')].map(n => n.firstChild.textContent), ['0', '4', '—']);
    teacher.click('[data-action="refresh"]');
    await waitFor(() => row('lin')?.querySelector('.overdue'), '刷新仍显示个人限时已到');
  }, undefined, { clock: () => now });
});

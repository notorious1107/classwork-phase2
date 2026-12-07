import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { solution } from '../../backend/store.mjs';
import { seedAnalytics } from '../fixtures/analytics.mjs';
import { withPages, waitFor } from '../support/dom.mjs';


test('[ui-1234] 学生自行改密与教师按学号重设同名学生，提示、权限、重新登录和草稿保留', async () => {
  await withPages(async ({ app, page, login }) => {
    const ids = seedAnalytics(app.db), pupil = await page(); await login(pupil,'lin','Teacher123!');
    pupil.click('nav a[href="#/password"]');await waitFor(()=>pupil.d.querySelector('#password-form'),'学生改密');
    pupil.fill('currentPassword','wrong');pupil.fill('newPassword','MyStudent123!');pupil.fill('confirmPassword','Mismatch123!');pupil.submit('password-form');
    await waitFor(()=>pupil.d.querySelector('#password-error').textContent.includes('不一致'),'重复密码校验');
    pupil.fill('confirmPassword','MyStudent123!');pupil.submit('password-form');await waitFor(()=>pupil.d.querySelector('#password-error').textContent.includes('原密码不正确'),'原密码校验');
    pupil.fill('currentPassword','Teacher123!');pupil.submit('password-form');await waitFor(()=>pupil.d.querySelector('#password-success').textContent.includes('密码已修改'),'改密成功');
    assert.equal(pupil.d.querySelector('[name="newPassword"]').value,'');
    pupil.click('[data-action="logout"]');await waitFor(()=>pupil.d.querySelector('#login-form'),'退出');await login(pupil,'lin','MyStudent123!');
    const teacher=await page();await login(teacher,'teacher','Teacher123!');teacher.click('nav a[href="#/students"]');await waitFor(()=>teacher.d.querySelector('#student-form'),'教师名单');
    teacher.fill('studentSearch','draft');teacher.click('.reset-password-link');await waitFor(()=>teacher.d.querySelector('#password-form'),'指定学号重设');
    assert.ok(teacher.d.querySelector('.password-target').textContent.includes('张宁'));assert.ok(teacher.d.querySelector('.password-target').textContent.includes('draft'));
    teacher.fill('newPassword','ResetStudent123!');teacher.fill('confirmPassword','ResetStudent123!');teacher.submit('password-form');await waitFor(()=>teacher.d.querySelector('#password-success').textContent.includes('draft'),'重设反馈');
    const selected=await page();await login(selected,'draft','ResetStudent123!');selected.click(`a[href="#/assignment/${ids.a}"]`);await waitFor(()=>selected.d.querySelector('#answer-form'),'原草稿可续做');assert.equal(selected.d.querySelector('#answer-0').value,'0');
    const sameName=await page();await login(sameName,'nan','Teacher123!');
    teacher.w.location.hash=`#/students/${ids.ids.zhou}/password?classId=1`;await waitFor(()=>teacher.d.querySelector('.empty p')?.textContent.includes('不在当前班级'),'跨班拦截');
  });
});

test('[ui-1254] 名单文件上传、逐行反馈、刷新名单与前导零账号登录', async () => {
  await withPages(async ({ app, base, page, login }) => {
    app.db.prepare("INSERT INTO classes(name) VALUES('二班')").run();
    app.db.prepare("INSERT INTO users(username,name,password_hash,role,class_id) SELECT 'old01','原学生',password_hash,'student',2 FROM users WHERE role='teacher'").run();
    const teacher = await page(); await login(teacher, 'teacher', 'Teacher123!'); teacher.click('a[href="#/students"]');
    await waitFor(() => teacher.d.querySelector('#import-form'), '导入入口');
    const downloaded = await fetch(base + teacher.d.querySelector('a[download]').getAttribute('href'));
    assert.equal(downloaded.status, 200); assert.ok(downloaded.headers.get('content-type').includes('spreadsheetml'));
    const xlsx = await readFile(new URL('../../frontend/student-roster-template.xlsx', import.meta.url));
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), xlsx);
    const attach = (name, data) => {
      Object.defineProperty(teacher.d.querySelector('[name="rosterFile"]'), 'files', { configurable: true, value: [new teacher.w.File([data], name)] });
    };
    attach('不支持.txt', '学号,姓名'); teacher.submit('import-form');
    await waitFor(() => teacher.d.querySelector('#import-error').textContent.includes('.xlsx'), '格式提示');
    const csv = '学号,姓名\n00123,张宁\n,没有学号\n00777,甲\n00777,乙\nold01,换名\n00124,张宁\n';
    attach('一班.csv', csv); teacher.session.failPath = '/students/import'; teacher.submit('import-form');
    await waitFor(() => teacher.d.querySelector('#import-error').textContent.includes('连接失败'), '导入断网提示');
    assert.equal(teacher.d.querySelector('[name="rosterFile"]').files[0].name, '一班.csv');
    teacher.session.failPath = ''; teacher.submit('import-form');
    await waitFor(() => teacher.d.querySelector('#import-result'), '显示导入结果');
    assert.match(teacher.d.querySelector('#import-result strong').textContent, /已导入 2 名，跳过 4 行/);
    assert.deepEqual([...teacher.d.querySelectorAll('#import-result tbody td:first-child')].map(n => n.textContent), ['第 3 行', '第 4 行', '第 5 行', '第 6 行']);
    const rows = teacher.d.querySelectorAll('#student-form'); assert.equal(rows.length, 1);
    assert.equal(app.db.prepare("SELECT class_id FROM users WHERE username='old01'").get().class_id, 2);
    assert.ok(teacher.d.querySelector('.teacher-layout tbody').textContent.includes('00123'));
    assert.ok(teacher.d.querySelector('.teacher-layout tbody').textContent.includes('00124'));
    const pupil = await page(); await login(pupil, '00123', '00123');
    assert.ok(pupil.d.querySelector('.user').textContent.includes('00123'));
    const chooser = teacher.d.querySelector('[name="currentClass"]'); chooser.value = '2'; chooser.dispatchEvent(new teacher.w.Event('change', { bubbles: true }));
    await waitFor(() => teacher.d.querySelector('h2')?.textContent === '批量导入到 二班', '导入切班');
    assert.equal(teacher.d.querySelector('#import-result'), null);
    attach('样例.xlsx', xlsx); teacher.submit('import-form');
    await waitFor(() => teacher.d.querySelector('#import-result'), '真实 Excel 上传');
    assert.match(teacher.d.querySelector('#import-result strong').textContent, /已导入 1 名，跳过 2 行/);
    assert.ok(teacher.d.querySelector('.teacher-layout tbody').textContent.includes('00125'));
    assert.ok(!teacher.d.querySelector('.teacher-layout tbody').textContent.includes('00123'));
  });
});

test('[ui-1294] 导入后按姓名和学号搜索当前班，换班不混入同名学生，清空恢复全班', async () => {
  await withPages(async ({ app, page, login }) => {
    app.db.prepare("INSERT INTO classes(name) VALUES('二班')").run();
    for (const [username, name] of [['10223', '张宁'], ['10224', '小林']]) app.db.prepare("INSERT INTO users(username,name,password_hash,role,class_id) SELECT ?,?,password_hash,'student',2 FROM users WHERE role='teacher'").run(username, name);
    const teacher = await page(); await login(teacher, 'teacher', 'Teacher123!'); teacher.click('a[href="#/students"]');
    await waitFor(() => teacher.d.querySelector('#import-form'), '名单与搜索入口');
    const attach = data => Object.defineProperty(teacher.d.querySelector('[name="rosterFile"]'), 'files', { configurable: true, value: [new teacher.w.File([data], '名单.csv')] });
    attach('学号,姓名\n00123,张宁\n00124,张宁\n00125,李雪'); teacher.submit('import-form');
    await waitFor(() => teacher.d.querySelector('#import-result'), '导入核对名单');
    const ids = () => [...teacher.d.querySelectorAll('#student-list tbody tr td:nth-child(2)')].map(n => n.textContent);
    assert.deepEqual(ids(), ['00123', '00124', '00125']);
    attach('学号,姓名\n00999,王明');
    teacher.fill('studentSearch', '张宁'); assert.deepEqual(ids(), ['00123', '00124']);
    assert.equal(teacher.d.querySelector('#student-count').textContent, '2 / 3 人');
    assert.equal(teacher.d.querySelector('[name="rosterFile"]').files[0].name, '名单.csv');
    teacher.fill('studentSearch', '00123'); assert.deepEqual(ids(), ['00123']);
    teacher.fill('studentSearch', '  张宁  '); assert.deepEqual(ids(), ['00123', '00124']);
    teacher.fill('studentSearch', '<b>张宁</b>'); assert.equal(teacher.d.querySelector('#student-list b'), null);
    assert.ok(teacher.d.querySelector('#student-list').textContent.includes('没有找到匹配'));
    teacher.click('[data-action="clear-search"]'); assert.deepEqual(ids(), ['00123', '00124', '00125']);
    teacher.fill('studentSearch', '没有这个人'); teacher.submit('import-form');
    await waitFor(() => teacher.d.querySelector('#student-count')?.textContent === '4 / 4 人', '导入后显示全班便于核对');
    assert.equal(teacher.d.querySelector('[name="studentSearch"]').value, ''); assert.deepEqual(ids(), ['00123', '00124', '00125', '00999']);
    teacher.fill('studentSearch', '张宁');
    const select = teacher.d.querySelector('[name="currentClass"]'); select.value = '2'; select.dispatchEvent(new teacher.w.Event('change', { bubbles: true }));
    await waitFor(() => teacher.d.querySelector('[name="currentClass"]')?.value === '2' && !teacher.d.querySelector('.loading'), '搜索时换班');
    assert.equal(teacher.d.querySelector('[name="studentSearch"]').value, '张宁'); assert.deepEqual(ids(), ['10223']);
    assert.equal(teacher.d.querySelector('#student-count').textContent, '1 / 2 人');
    teacher.click('[data-action="clear-search"]'); assert.deepEqual(ids(), ['10223', '10224']);
    assert.equal(teacher.d.querySelector('#student-count').textContent, '2 / 2 人');
  });
});

test('[ui-1327] 班级页面建班分配学生、同卷发布和切班成绩互不混入', async () => {
  await withPages(async ({ app, page, login }) => {
    const teacher = await page(); await login(teacher, 'teacher', 'Teacher123!'); teacher.click('a[href="#/students"]');
    await waitFor(() => teacher.d.querySelector('#class-form'), '班级管理');
    const changeClass = async id => {
      const select = teacher.d.querySelector('[name="currentClass"]'); select.value = String(id);
      select.dispatchEvent(new teacher.w.Event('change', { bubbles: true }));
      await waitFor(() => teacher.d.querySelector('[name="currentClass"]')?.value === String(id) && !teacher.d.querySelector('.loading'), '切换班级');
    };
    teacher.fill('renameClassName', '一班'); teacher.submit('rename-class-form');
    await waitFor(() => teacher.d.querySelector('[name="currentClass"]')?.textContent.includes('一班'), '原班级改名');
    teacher.fill('className', '二班'); teacher.submit('class-form');
    await waitFor(() => teacher.d.querySelector('[name="currentClass"]')?.value === '2', '创建二班');
    const createStudent = async (username, name) => {
      teacher.fill('name', name); teacher.fill('username', username); teacher.fill('password', 'Student123!'); teacher.submit('student-form');
      await waitFor(() => teacher.d.querySelector('tbody')?.textContent.includes(username), '建立本班学生');
    };
    await createStudent('zhou', '小周'); await changeClass(1); await createStudent('lin', '小林');
    teacher.click('nav a[href="#/"]'); await waitFor(() => teacher.d.querySelector('#publish-form'), '回发布页');
    teacher.fill('title', '只发一班'); await teacher.publish(); await waitFor(() => teacher.d.querySelector('.report-stats'), '单班发布');
    teacher.click('.back-link'); await waitFor(() => teacher.d.querySelector('#publish-form'), '再次发布');
    teacher.fill('title', '两个班同一套题'); teacher.fill('questionCount', 20); teacher.d.querySelector('[name="classIds"][value="2"]').checked = true; await teacher.publish();
    await waitFor(() => teacher.d.querySelector('.report-stats'), '双班发布');
    const id = Number(teacher.w.location.hash.split('/').at(-1));
    const questions = JSON.parse(app.db.prepare('SELECT questions FROM assignments WHERE id=?').get(id).questions);
    const pupils = [];
    for (const [username, expectedCount] of [['lin', 2], ['zhou', 1]]) {
      const p = await page(); await login(p, username, 'Student123!'); assert.equal(p.d.querySelectorAll('.student-card').length, expectedCount);
      p.click(`a[href="#/assignment/${id}"]`); await waitFor(() => p.d.querySelector('#answer-form'), '学生答同卷');
      questions.forEach((q, i) => p.fill(`answer-${i}`, username === 'lin' && i === 0 ? (solution(q) + 1) % 21 : solution(q)));
      p.submit('answer-form'); p.click('#confirm-submit'); await waitFor(() => p.d.querySelector('.score-stamp'), '学生提交同卷'); pupils.push(p);
    }
    teacher.click('[data-action="refresh"]'); await waitFor(() => teacher.d.querySelector('.score-cell')?.textContent === '95', '一班成绩');
    assert.ok(teacher.d.querySelector('tbody').textContent.includes('小林')); assert.ok(!teacher.d.querySelector('tbody').textContent.includes('小周'));
    await changeClass(2);
    assert.equal(teacher.d.querySelector('.score-cell').textContent, '100');
    assert.ok(teacher.d.querySelector('tbody').textContent.includes('小周')); assert.ok(!teacher.d.querySelector('tbody').textContent.includes('小林'));
    assert.deepEqual([...teacher.d.querySelectorAll('.report-stats strong')].map(n => n.firstChild.textContent), ['1', '0', '100']);
  });
});

test('[ui-navigation-race] 后返回的旧班级名单不覆盖新班', async () => {
  await withPages(async ({app, page, login}) => {
    app.db.prepare("INSERT INTO classes(name) VALUES('二班')").run();
    for (const [student, classId] of [['onlyone', 1], ['onlytwo', 2]]) {
      app.db.prepare("INSERT INTO users(username,name,password_hash,role,class_id) SELECT ?,?,password_hash,'student',? FROM users WHERE role='teacher'").run(student, student, classId);
    }
    const teacher = await page();
    await login(teacher, 'teacher', 'Teacher123!');
    const held = Promise.withResolvers(), release = Promise.withResolvers();
    teacher.session.fetchHook = async ({path}, send) => {
      const response = await send();
      if (path.endsWith('/students?classId=1')) { held.resolve(); await release.promise; }
      return response;
    };
    try {
      teacher.w.location.hash = '#/students?classId=1';
      await held.promise;
      teacher.w.location.hash = '#/students?classId=2';
      await waitFor(() => teacher.d.querySelector('tbody')?.textContent.includes('onlytwo'), '第二个班级先到');
      release.resolve();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(teacher.d.querySelector('[name=currentClass]').value, '2');
      assert.doesNotMatch(teacher.d.querySelector('tbody').textContent, /onlyone/);
    } finally { release.resolve(); }
  });
});

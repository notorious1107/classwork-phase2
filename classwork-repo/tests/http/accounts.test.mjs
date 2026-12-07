import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { publishAssignment, solution } from '../../backend/store.mjs';
import { withClasswork } from '../support/site.mjs';

const sample = await readFile(new URL('../../frontend/student-roster-template.xlsx', import.meta.url));

async function withClass(run) {
  return withClasswork(async ctx => {
    const login = (username, password) => ctx.request('/login', null, 'POST', { username, password });
    const teacher = (await login('teacher','Teacher123!')).cookie;
    const second = (await ctx.request('/classes', teacher, 'POST', {name:'二班'})).body.id;
    const upload = (data, classId = 1, format = 'csv', cookie = teacher) =>
      ctx.request('/students/import', cookie, 'POST', {classId, format, content:Buffer.from(data).toString('base64')});
    return run({ ...ctx, login, teacher, second, upload });
  });
}
test('[passwords-6] 学生用原密码改密，仅保留当前会话，初始短密码、错误参数与并发改密均安全处理', async () => {
  await withClasswork(async ({ request, login, db, restart }) => {
    const teacher = await login('teacher');
    await request('/students/import', teacher, 'POST', { classId: 1, format: 'csv', content: Buffer.from('学号,姓名\n00123,张宁\n00124,张宁').toString('base64') });
    const pupil = await login('00123', '00123'), otherSession = await login('00123', '00123'), otherPupil = await login('00124', '00124');
    const change = (currentPassword, newPassword, cookie = pupil) => request('/me/password', cookie, 'PUT', { currentPassword, newPassword, studentId: 3 });
    for (const [current, next] of [['wrong', 'NewStudent123!'], ['00123', 'short'], ['00123', null]]) assert.equal((await change(current, next)).status, 400);
    assert.equal((await change('00123', 'NewStudent123!')).status, 200);
    assert.equal((await request('/me', pupil)).status, 200); assert.equal((await request('/me', otherSession)).status, 401); assert.equal((await request('/me', otherPupil)).status, 200);
    assert.equal((await request('/login', null, 'POST', { username: '00123', password: '00123' })).status, 401);
    assert.equal((await change('Teacher123!', 'NewTeacher123!', teacher)).status, 403);
    assert.equal((await change('a', 'NewStudent123!', null)).status, 401);
    const races = await Promise.all([change('NewStudent123!', 'FirstStudent123!'), change('NewStudent123!', 'SecondStudent123!')]);
    assert.equal(races.filter(r => r.status === 200).length, 1);
    const current = races[0].status === 200 ? 'FirstStudent123!' : 'SecondStudent123!';
    await restart(); await login('00123', current); await login('00124', '00124');
    assert.ok(!JSON.stringify(races).includes('scrypt'));
    assert.equal(db().prepare("SELECT username FROM users WHERE id=2").get().username, '00123');
  });
});

test('[passwords-27] 教师按班级和学生编号重设同名学生，其他账号及原题草稿分数不变', async () => {
  await withClasswork(async ({ request, login, db, restart }) => {
    const teacher = await login('teacher');
    await request('/classes', teacher, 'POST', { name: '二班' });
    for (const [username, classId] of [['same01', 1], ['same02', 1], ['same03', 2]]) await request('/students', teacher, 'POST', { username, name: '张宁', classId, password: 'Student123!' });
    const first = await login('same01', 'Student123!'), second = await login('same02', 'Student123!');
    const paper = publishAssignment(db(), '保留原卷', { classIds: [1,2] });
    const answers = [0, ...Array(9).fill(null)]; await request(`/assignments/${paper}/draft`, first, 'PUT', { answers });
    const originals = db().prepare('SELECT * FROM submissions').all(), oldUsers = db().prepare('SELECT * FROM users WHERE id<>2 ORDER BY id').all();
    const reset = (id, classId, newPassword = 'ResetStudent123!', cookie = teacher) => request(`/students/${id}/password`, cookie, 'PUT', { classId, newPassword });
    assert.equal((await reset(4, 1)).status, 404); assert.equal((await reset(1, 1)).status, 404); assert.equal((await reset(999,1)).status,404);
    assert.equal((await reset(2, 999)).status,400); assert.equal((await reset(2, 1, 'short')).status,400); assert.equal((await reset(2,1,'ResetStudent123!',second)).status,403);
    const done = await reset(2, 1); assert.equal(done.status,200); assert.equal(done.body.student.username,'same01'); assert.equal(done.body.student.password_hash,undefined);
    assert.equal((await request('/me',first)).status,401); assert.equal((await request('/me',second)).status,200); assert.equal((await request('/me',teacher)).status,200);
    assert.deepEqual(db().prepare('SELECT * FROM users WHERE id<>2 ORDER BY id').all(), oldUsers); assert.deepEqual(db().prepare('SELECT * FROM submissions').all(), originals);
    await restart(); const fresh = await login('same01','ResetStudent123!'); assert.deepEqual((await request(`/assignments/${paper}`,fresh)).body.answers,answers);
    await login('same02','Student123!'); await login('same03','Student123!');
    assert.equal((await request('/login',null,'POST',{username:'same01',password:'Student123!'})).status,401);
  });
});

test('[roster-60] 逐行导入、同名不同学号、全局账号冲突与历史数据保护', async () => {
  await withClass(async ({ request, login, teacher, second, upload, db, restart }) => {
    const old = (await request('/students', teacher, 'POST', { username: '99888', name: '原姓名', password: 'Original123!', classId: second })).body;
    const pupil = (await login('99888', 'Original123!')).cookie;
    const work = (await request('/assignments', teacher, 'POST', { title: '旧成绩', classIds: [second] })).body;
    await request(`/assignments/${work.id}/submit`, pupil, 'POST', { answers: work.questions.map(solution) });
    const oldRow = db().prepare('SELECT * FROM users WHERE id=?').get(old.id), oldAnswers = db().prepare('SELECT * FROM submissions').all();
    const result = await upload('学号,姓名\n00123,张宁\n,无学号\n00777,甲\n00777,乙\n99888,替换姓名\n00124,张宁\nteacher,替换教师\n');
    assert.equal(result.status, 200); assert.equal(result.body.total, 7); assert.equal(result.body.created, 2); assert.equal(result.body.skipped, 5);
    assert.deepEqual(result.body.issues.map(e => e.row), [3, 4, 5, 6, 8]);
    assert.deepEqual(db().prepare('SELECT * FROM users WHERE id=?').get(old.id), oldRow);
    assert.deepEqual(db().prepare('SELECT * FROM submissions').all(), oldAnswers);
    assert.equal((await login('00123', '00123')).status, 200); assert.equal((await login('00124', '00124')).status, 200);
    assert.equal((await login('00123', '123')).status, 401); assert.equal((await login('123', '123')).status, 401);
    assert.equal((await login('99888', 'Original123!')).status, 200);
    assert.equal((await request('/students?classId=1', teacher)).body.filter(s => s.name === '张宁').length, 2);
    assert.deepEqual((await request(`/students?classId=${second}`, teacher)).body.map(s => s.username), ['99888']);
    assert.equal((await upload('学号,姓名\n00123,重试\n', second)).body.created, 0);
    await restart();
    assert.equal((await login('00123', '00123')).status, 200);
    assert.equal((await request('/students?classId=1', teacher)).body.length, 2);
    assert.deepEqual(db().prepare('SELECT * FROM users WHERE id=?').get(old.id), oldRow);
  });
});

test('[roster-85] Excel 真实HTTP导入及权限、空文件、大小与错误格式保护', async () => {
  await withClass(async ({ request, login, teacher, second, upload, db }) => {
    assert.equal((await upload(sample, second, 'xlsx')).body.created, 3);
    const pupil = (await login('00123', '00123')).cookie;
    assert.equal((await upload(sample, 1, 'xlsx', pupil)).status, 403);
    assert.equal((await upload(sample, 1, 'xlsx', '')).status, 401);
    assert.equal((await upload(sample, 999, 'xlsx')).status, 400);
    assert.equal((await upload(sample, 1, 'xls')).status, 400);
    assert.equal((await upload('', 1)).status, 400);
    assert.equal((await upload(Buffer.alloc(512 * 1024 + 1), 1)).status, 400);
    assert.equal((await request('/students/import', teacher, 'POST', { classId: 1, format: 'csv', content: '@@@' })).status, 400);
    const before = db().prepare('SELECT * FROM users ORDER BY id').all();
    assert.equal((await upload('错误表头\n00123,学生', 1)).status, 400);
    assert.deepEqual(db().prepare('SELECT * FROM users ORDER BY id').all(), before);
  });
});

test('[roster-102] 并发导入同一学号只创建一次，不覆盖先创建的账号', async () => {
  await withClass(async ({ upload, second, db, login }) => {
    const result = await Promise.all([upload('学号,姓名\n00001,一班学生', 1), upload('学号,姓名\n00001,二班学生', second)]);
    assert.deepEqual(result.map(r => r.body.created).sort(), [0, 1]);
    const winner = result.find(r => r.body.created === 1).body.students[0];
    const stored = db().prepare("SELECT * FROM users WHERE username='00001'").get();
    assert.equal(stored.class_id, winner.classId); assert.equal(stored.name, winner.name);
    assert.equal((await login('00001', '00001')).status, 200);
  });
});

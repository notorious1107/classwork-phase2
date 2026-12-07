import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../backend/app.mjs';
import { solution } from '../../backend/store.mjs';
import { practiceCategories } from '../../backend/domain/papers.mjs';
import { snapshot } from '../fixtures/history.mjs';
import { request as httpRequest } from 'node:http';
import { withPreview } from '../fixtures/previews.mjs';
import { withParallelClasses } from '../support/site.mjs';
import { apiClient } from '../support/http.mjs';


test('[api-107] 北京时间截止：精确边界、逾期草稿、已交回看及持久化', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'classwork-deadline-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dueAt = '2026-11-24T12:00:00.000Z', boundary = Date.parse(dueAt);
  let currentTime = boundary - 86400_000, app, request, login;
  const start = async () => {
    app = await createApp({ dbPath: join(dir, 'test.sqlite'), clock: () => currentTime });
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    ({ request, login } = apiClient(`http://127.0.0.1:${app.server.address().port}`));
  };
  const stop = async () => { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); app.db.close(); };
  await start();
  try {
    const teacher = await login('teacher', 'Teacher123!');
    const pupils = [];
    for (const username of ['early', 'late', 'blank']) {
      await request('/api/students', { method: 'POST', cookie: teacher, data: { username, name: username, password: 'Student123!' } });
      pupils.push(await login(username, 'Student123!'));
    }
    const publish = data => request('/api/assignments', { method: 'POST', cookie: teacher, data: { title: '限时作业', ...data } });
    await t.test('[api-127] 显式时区转换，空值和错误日期校验', async () => {
      for (const value of [true, 123, [], 'tomorrow', '2026-11-24T20:00', '2026-02-30T20:00+08:00', '2026-11-24T24:00+08:00', '2026-11-24T20:60+08:00', '2026-11-24T20:00+24:00', '2026-11-23T20:00+08:00']) {
        assert.equal((await publish({ dueAt: value })).status, 400, String(value));
      }
      for (const value of [undefined, null, '']) {
        const published = await publish({ dueAt: value });
        assert.equal(published.status, 201); assert.equal(published.body.dueAt, null); assert.equal(published.body.isClosed, false);
      }
      for (const value of ['2026-11-24T20:00+08:00', '2026-11-24T12:00Z', '2026-11-24T07:00-05:00']) {
        const published = await publish({ dueAt: value });
        assert.equal(published.status, 201); assert.equal(published.body.dueAt, dueAt);
      }
    });
    const published = await publish({ category: 'mixed-100', questionCount: 20, dueAt: '2026-11-24T20:00+08:00' });
    const path = `/api/assignments/${published.body.id}`, answers = published.body.questions.map(solution);
    const partial = answers.map((v, i) => i < 12 ? v : null);
    await t.test('[api-143] 截止前 1 毫秒可提交，正好到点未交者被拦截', async () => {
      currentTime = boundary - 1;
      const wrong = answers.map((v, i) => i === 0 ? (v + 1) % 101 : v);
      const early = await request(path + '/submit', { method: 'POST', cookie: pupils[0], data: { answers: wrong } });
      assert.equal(early.status, 200); assert.equal(early.body.score, 95);
      assert.equal(early.body.submittedAt, '2026-11-24T11:59:59.999Z');
      assert.equal((await request(path + '/draft', { method: 'PUT', cookie: pupils[1], data: { answers: partial } })).status, 200);
      const before = snapshot(app.db).submissions;
      currentTime = boundary;
      for (const cookie of pupils.slice(1)) {
        const rejected = await request(path + '/submit', { method: 'POST', cookie, data: { answers, dueAt: null } });
        assert.equal(rejected.status, 409); assert.match(rejected.body.error, /已截止/);
      }
      assert.deepEqual(snapshot(app.db).submissions, before);
      const late = (await request(path, { cookie: pupils[1] })).body;
      assert.equal(late.isClosed, true); assert.equal(late.submittedAt, null); assert.equal(late.score, null); assert.equal(late.results, undefined);
      assert.deepEqual(late.answers, partial);
    });
    await t.test('[api-161] 逾期草稿仍可保存，重启后未交计数和原成绩保持', async () => {
      currentTime = boundary + 1;
      const saved = await request(path + '/draft', { method: 'PUT', cookie: pupils[1], data: { answers } });
      assert.equal(saved.status, 200); assert.equal(saved.body.score, null); assert.equal(saved.body.submittedAt, null);
      assert.equal(saved.body.results, undefined);
      await stop(); await start();
      const late = (await request(path, { cookie: pupils[1] })).body;
      assert.deepEqual(late.answers, answers); assert.equal(late.dueAt, dueAt); assert.equal(late.isClosed, true);
      const early = (await request(path, { cookie: pupils[0] })).body;
      assert.equal(early.score, 95); assert.equal(early.results.filter(r => r.correct).length, 19);
      assert.deepEqual((await request(path + '/submit', { method: 'POST', cookie: pupils[0], data: { answers } })).body, early);
      assert.equal((await request(path + '/draft', { method: 'PUT', cookie: pupils[0], data: { answers } })).status, 409);
      const report = (await request(path + '/report', { cookie: teacher })).body;
      assert.equal(report.submitted, 1); assert.equal(report.pending, 2); assert.equal(report.average, 95);
      assert.deepEqual(report.students.map(s => s.score), [95, null, null]);
      assert.ok((await request('/api/assignments', { cookie: pupils[1] })).body.find(a => a.id === published.body.id).isClosed);
      const unlimited = (await request('/api/assignments', { cookie: pupils[2] })).body.find(a => a.dueAt === null);
      assert.equal((await request(`/api/assignments/${unlimited.id}/submit`, { method: 'POST', cookie: pupils[2], data: { answers: unlimited.questions.map(solution) } })).status, 200);
      await request('/api/students', { method: 'POST', cookie: teacher, data: { username: 'newcomer', name: '后来加入', password: 'Student123!' } });
      const newcomer = await login('newcomer', 'Student123!');
      assert.equal((await request(path + '/submit', { method: 'POST', cookie: newcomer, data: { answers } })).status, 409);
      assert.equal((await request(path + '/report', { cookie: teacher })).body.pending, 3);
    });
    await t.test('[api-184] 慢请求跨过截止时刻，提交被拒但草稿仍可写入', async () => {
      currentTime = boundary - 1000;
      const work = (await publish({ dueAt })).body, payload = JSON.stringify({ answers: work.questions.map(solution) });
      for (const [action, method, expected] of [['submit', 'POST', 409], ['draft', 'PUT', 200]]) {
        currentTime = boundary - 1;
        const received = new Promise(resolve => app.server.once('request', resolve));
        let slow;
        const response = new Promise((resolve, reject) => {
          slow = httpRequest(`http://127.0.0.1:${app.server.address().port}/api/assignments/${work.id}/${action}`, { method,
            headers: { Cookie: pupils[1], 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, res => {
            let data = ''; res.on('data', chunk => { data += chunk; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
          });
          slow.on('error', reject); slow.write(payload.slice(0, 12));
        });
        try {
          await received; currentTime = boundary; slow.end(payload.slice(12));
          const result = await response; assert.equal(result.status, expected);
          const view = (await request(`/api/assignments/${work.id}`, { cookie: pupils[1] })).body;
          assert.equal(view.submittedAt, null); assert.equal(view.score, null); assert.equal(view.isClosed, true);
        } finally { slow.destroy(); }
      }
    });
  } finally { await stop(); }
});

test('[phase3-108] 个人限时：独立起点、幂等开始、全班截止取较早者及重启恢复', async () => {
  await withParallelClasses(async ({ request, teacher, student, time, restart }) => {
    const lin = await student('lin'), zhou = await student('zhou');
    for (const value of [0, -1, 1.5, 1441, '20', true]) assert.equal((await request('/assignments', teacher, 'POST', { title: '非法限时', timeLimitMinutes: value })).status, 400);
    const work = (await request('/assignments', teacher, 'POST', { title: '20 分钟', timeLimitMinutes: 20 })).body;
    const path = `/assignments/${work.id}`, answers = work.questions.map(solution);
    const before = (await request(path, lin.cookie)).body;
    assert.equal(before.startedAt, null); assert.deepEqual(before.questions, []); assert.deepEqual(before.expressions, []);
    const unstarted = (await request(path + '/report?classId=1', teacher)).body.students[0];
    assert.equal(unstarted.startedAt, null); assert.equal(unstarted.effectiveDueAt, null); assert.equal(unstarted.isClosed, false);
    assert.equal((await request(path + '/draft', lin.cookie, 'PUT', { answers })).status, 400);
    assert.equal((await request(path + '/start', teacher, 'POST', {})).status, 403);
    const starts = await Promise.all([request(path + '/start', lin.cookie, 'POST', {}), request(path + '/start', lin.cookie, 'POST', {})]);
    for (const result of starts) { assert.equal(result.status, 200); assert.equal(result.body.startedAt, '2026-11-24T11:00:00.000Z'); assert.equal(result.body.effectiveDueAt, '2026-11-24T11:20:00.000Z'); }
    time('2026-11-24T11:10:00Z');
    const later = (await request(path + '/start', zhou.cookie, 'POST', {})).body;
    assert.equal(later.effectiveDueAt, '2026-11-24T11:30:00.000Z');
    assert.equal((await request(path + '/start', lin.cookie, 'POST', {})).body.effectiveDueAt, '2026-11-24T11:20:00.000Z');
    const partial = answers.map((v, i) => i < 4 ? v : null);
    assert.equal((await request(path + '/draft', lin.cookie, 'PUT', { answers: partial })).status, 200);
    await restart();
    assert.deepEqual((await request(path, lin.cookie)).body.answers, partial);
    time('2026-11-24T11:19:59.999Z');
    assert.equal((await request(path + '/report', teacher)).body.students.find(s => s.id === lin.id).isClosed, false);
    time('2026-11-24T11:20:00Z');
    const rows = (await request(path + '/report?classId=1', teacher)).body.students;
    for (const [pupil, end, expired] of [[lin, '11:20', true], [zhou, '11:30', false]]) {
      const row = rows.find(s => s.id === pupil.id);
      const home = (await request('/assignments', pupil.cookie)).body.find(a => a.id === work.id);
      for (const view of [row, home]) {
        assert.equal(view.effectiveDueAt, `2026-11-24T${end}:00.000Z`);
        assert.equal(view.deadlineSource, 'personal');
        assert.equal(view.isClosed, expired);
      }
    }
    assert.equal((await request(path + '/submit', lin.cookie, 'POST', { answers, startedAt: '2099-01-01' })).status, 409);
    assert.equal((await request(path + '/draft', lin.cookie, 'PUT', { answers })).status, 200);
    assert.equal((await request(path, lin.cookie)).body.submittedAt, null);
    assert.equal((await request(path + '/submit', zhou.cookie, 'POST', { answers })).body.score, 100);
    const report = (await request(path + '/report', teacher)).body;
    assert.equal(report.pending, 1); assert.equal(report.average, 100);
    time('2026-11-24T11:00:00Z');
    const limited = (await request('/assignments', teacher, 'POST', { title: '全班19:25', timeLimitMinutes: 20, dueAt: '2026-11-24T19:25+08:00' })).body;
    time('2026-11-24T11:10:00Z');
    const limitedPath = `/assignments/${limited.id}`;
    assert.equal((await request(limitedPath + '/start', zhou.cookie, 'POST', {})).body.effectiveDueAt, '2026-11-24T11:25:00.000Z');
    time('2026-11-24T11:25:00Z');
    const limitedRows = (await request(limitedPath + '/report', teacher)).body.students;
    assert.ok(limitedRows.every(s => s.deadlineSource === 'class' && s.isClosed));
    assert.equal(limitedRows.find(s => s.id === lin.id).startedAt, null);
    assert.equal((await request(limitedPath + '/submit', zhou.cookie, 'POST', { answers: limited.questions.map(solution) })).status, 409);
    assert.equal((await request(limitedPath + '/start', lin.cookie, 'POST', {})).status, 409);
    assert.equal((await request(path + '/submit', zhou.cookie, 'POST', { answers })).body.score, 100);
  });
});

test('[phase3-191] 混合题配置经API校验并持久保存，年级知识点与难度可回看', async () => {
  await withParallelClasses(async ({ request, teacher, restart }) => {
    const catalog = await request('/practice-options', teacher); assert.equal(catalog.status, 200);
    for (const input of [{ grade: 0 }, { grade: '3' }, { knowledgePoints: [] }, { knowledgePoints: ['unknown'] }, { grade: 1, knowledgePoints: ['parentheses'] }, { knowledgePoints: ['precedence', 'precedence'] }, { difficulty: null }, { difficulty: 'hard' }]) {
      assert.equal((await request('/assignments', teacher, 'POST', { title: '无效配置', category: 'mixed-100', ...input })).status, 400);
    }
    const created = await request('/assignments', teacher, 'POST', { title: '提高括号', category: 'mixed-100', grade: 3, knowledgePoints: ['parentheses'], difficulty: 'advanced', questionCount: 50 });
    assert.equal(created.status, 201); const a = created.body;
    assert.equal(a.grade, 3); assert.equal(a.difficulty, 'advanced'); assert.deepEqual(a.knowledgePoints, ['parentheses']);
    await restart();
    const restored = (await request(`/assignments/${a.id}`, teacher)).body;
    assert.deepEqual(restored, a);
  });
});

test('[phase3-206] 多班作业权限、同卷发布、分班统计与重启隔离', async () => {
  await withParallelClasses(async ({ request, teacher, student, restart }) => {
    assert.equal((await request('/classes/1', teacher, 'PUT', { name: '一班' })).status, 200);
    const second = (await request('/classes', teacher, 'POST', { name: '二班' })).body;
    const third = (await request('/classes', teacher, 'POST', { name: '三班' })).body;
    assert.equal((await request('/classes', teacher, 'POST', { name: '二班' })).status, 409);
    assert.equal((await request('/classes/1', teacher, 'PUT', { name: '二班' })).status, 409);
    const lin = await student('lin', 1), pending1 = await student('pending1', 1);
    const zhou = await student('zhou', second.id), pending2 = await student('pending2', second.id), outsider = await student('outside', third.id);
    for (const path of ['/classes', '/students']) assert.equal((await request(path, zhou.cookie)).status, 403);
    assert.equal((await request(`/students/${lin.id}`, zhou.cookie, 'PUT', { classId: second.id })).status, 403);
    assert.equal((await request('/classes', zhou.cookie, 'POST', { name: '越权' })).status, 403);
    for (const classIds of [[], [1, 1], ['1'], [999], null]) assert.equal((await request('/assignments', teacher, 'POST', { title: '错误班级', classIds })).status, 400);
    const solo = (await request('/assignments', teacher, 'POST', { title: '只给一班', classIds: [1] })).body;
    assert.deepEqual((await request('/assignments', zhou.cookie)).body, []);
    for (const [suffix, method, data] of [['?classId=1', 'GET', undefined], ['/start', 'POST', {}], ['/draft', 'PUT', { answers: solo.questions.map(solution) }], ['/submit', 'POST', { answers: solo.questions.map(solution) }]]) {
      assert.equal((await request(`/assignments/${solo.id}${suffix}`, zhou.cookie, method, data)).status, 404);
    }
    const published = await request('/assignments', teacher, 'POST', { title: '两班同卷限时提高题', classIds: [1, second.id], category: 'mixed-100', questionCount: 20,
      grade: 3, knowledgePoints: ['parentheses'], difficulty: 'advanced', timeLimitMinutes: 20 });
    assert.equal(published.status, 201); const both = published.body, path = `/assignments/${both.id}`;
    const linView = (await request(path + '/start', lin.cookie, 'POST', {})).body;
    const zhouView = (await request(path + '/start', zhou.cookie, 'POST', {})).body;
    assert.deepEqual(linView.questions, zhouView.questions); assert.deepEqual(linView.expressions, zhouView.expressions);
    assert.equal((await request(path, outsider.cookie)).status, 404);
    const answers = both.questions.map(solution), wrong = (n) => answers.map((v, i) => i < n ? (v + 1) % 101 : v);
    assert.equal((await request(path + '/submit', lin.cookie, 'POST', { answers: wrong(1) })).body.score, 95);
    assert.equal((await request(path + '/submit', zhou.cookie, 'POST', { answers: wrong(2) })).body.score, 90);
    for (const [classId, score, names] of [[1, 95, ['lin', 'pending1']], [second.id, 90, ['zhou', 'pending2']]]) {
      const report = (await request(`${path}/report?classId=${classId}`, teacher)).body;
      assert.equal(report.total, 2); assert.equal(report.submitted, 1); assert.equal(report.pending, 1); assert.equal(report.average, score);
      assert.deepEqual(report.students.map(s => s.username), names);
      assert.equal((await request(`/students?classId=${classId}`, teacher)).body.length, 2);
    }
    assert.equal((await request(path + '/report', teacher)).body.average, 92.5);
    assert.equal((await request(`${path}/report?classId=${third.id}`, teacher)).status, 404);
    await restart();
    assert.deepEqual((await request(path, teacher)).body.classIds, [1, second.id]);
    assert.equal((await request(`/assignments/${solo.id}`, zhou.cookie)).status, 404);
    assert.equal((await request(`${path}/report?classId=${second.id}`, teacher)).body.average, 90);
    // A new student's class is the source of visibility; a query parameter cannot select another class.
    const newcomer = await student('newcomer', second.id);
    assert.deepEqual((await request('/assignments?classId=1', newcomer.cookie)).body.map(a => a.id), [both.id]);
    assert.equal((await request(`/students/${pending1.id}`, teacher, 'PUT', { classId: second.id })).status, 200);
    assert.equal((await request(`/assignments/${solo.id}`, pending1.cookie)).status, 404);
    assert.equal((await request(`/students/${pending2.id}`, teacher, 'PUT', { classId: 999 })).status, 400);
  });
});

test('[previews-60] 预览换卷不对学生可见，最终原样发布、并发重试幂等、教师隔离、过期重设及综合评分', async () => {
  await withPreview(async ({ db, request, login, restart, time }) => {
    db().prepare("INSERT INTO classes(name) VALUES('二班')").run();
    for (const [name, role, classId] of [['teacher2', 'teacher', null], ['lin', 'student', 1], ['zhou', 'student', 2]]) db().prepare('INSERT INTO users(username,name,password_hash,role,class_id) SELECT ?,?,password_hash,?,? FROM users WHERE username=\'teacher\'').run(name, name, role, classId);
    const teacher = await login('teacher'), secondTeacher = await login('teacher2'), lin = await login('lin'), zhou = await login('zhou');
    const config = { title: '三类综合练习', category: 'composite', selectedCategories: [...practiceCategories].reverse(), questionCount: 20, difficulty: 'advanced', grade: 3, knowledgePoints: ['parentheses'], classIds: [1, 2], dueAt: '2026-11-24T12:00:00Z' };
    assert.equal((await request('/assignment-previews/current', teacher)).body.preview, null);
    const first = await request('/assignment-previews', teacher, 'POST', config); assert.equal(first.status, 201);
    assert.equal(db().prepare('SELECT COUNT(*) AS n FROM assignments').get().n, 0);
    assert.deepEqual((await request('/assignments', lin)).body, []); assert.deepEqual((await request('/assignments', zhou)).body, []);
    const final = (await request('/assignment-previews', teacher, 'POST', config)).body;
    assert.equal(final.usesCurrentRules, true);
    assert.notEqual(final.previewId, first.body.previewId); assert.notDeepEqual(final.questions, first.body.questions);
    assert.equal((await request(`/assignment-previews/${first.body.previewId}/publish`, teacher, 'POST', {})).status, 409);
    const other = (await request('/assignment-previews', secondTeacher, 'POST', { title: '其他老师的预览' })).body;
    assert.equal((await request(`/assignment-previews/${other.previewId}/publish`, teacher, 'POST', {})).status, 409);
    for (const path of ['/assignment-previews/current', '/assignment-previews']) assert.equal((await request(path, lin, path.endsWith('current') ? 'GET' : 'POST', path.endsWith('current') ? undefined : config)).status, 403);
    await restart();
    assert.deepEqual((await request('/assignment-previews/current', teacher)).body.preview, final);
    const published = await Promise.all([request(`/assignment-previews/${final.previewId}/publish`, teacher, 'POST', { questions: [], title: '伪造设置' }), request(`/assignment-previews/${final.previewId}/publish`, teacher, 'POST', {})]);
    assert.deepEqual(published.map(p => p.status).sort(), [200, 201]);
    const assignment = published[0].body;
    assert.equal(assignment.title, config.title); assert.deepEqual(assignment.questions, final.questions); assert.deepEqual(assignment.expressions, final.expressions); assert.deepEqual(assignment.components.map(c => c.count), [7, 7, 6]);
    assert.equal(db().prepare('SELECT COUNT(*) AS n FROM assignments').get().n, 1);
    assert.deepEqual((await request(`/assignments/${assignment.id}`, lin)).body.questions, final.questions);
    assert.deepEqual((await request(`/assignments/${assignment.id}`, zhou)).body.questions, final.questions);
    const answers = final.questions.map(solution), partial = answers.map((v, i) => i < 12 ? v : null);
    assert.equal((await request(`/assignments/${assignment.id}/draft`, lin, 'PUT', { answers: partial })).status, 200);
    const invalid = [...partial]; invalid[0] = 21;
    assert.equal((await request(`/assignments/${assignment.id}/draft`, lin, 'PUT', { answers: invalid })).status, 400);
    const wrong = [...answers]; wrong[19] = (wrong[19] + 1) % 101;
    assert.equal((await request(`/assignments/${assignment.id}/submit`, lin, 'POST', { answers: wrong })).body.score, 95);
    assert.equal((await request(`/assignments/${assignment.id}/report?classId=1`, teacher)).body.average, 95);
    assert.equal((await request(`/assignments/${assignment.id}/report?classId=2`, teacher)).body.average, null);
    time('2026-11-24T12:00:00Z');
    assert.equal((await request(`/assignment-previews/${final.previewId}/publish`, teacher, 'POST', {})).body.id, assignment.id);
    const pending = (await request('/assignment-previews', teacher, 'POST', { title: '很快截止', dueAt: '2026-11-24T12:01:00Z' })).body;
    time('2026-11-24T12:01:00Z');
    assert.equal((await request(`/assignment-previews/${pending.previewId}/publish`, teacher, 'POST', {})).status, 400);
    const refreshed = (await request('/assignment-previews', teacher, 'POST', { title: '更新设置', category: 'mul-div-20', difficulty: 'advanced' })).body;
    assert.equal((await request(`/assignment-previews/${refreshed.previewId}/publish`, teacher, 'POST', {})).status, 201);
  });
});

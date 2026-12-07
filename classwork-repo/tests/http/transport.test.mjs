import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withSite } from '../support/site.mjs';
import { createHistoryClass, teacherPassword, studentPassword } from '../fixtures/history.mjs';
import { client, request } from '../support/http.mjs';

test('[transport] 代理保留会话、静态资源策略与公共拒绝顺序', async () => {
  await withSite({ web: true }, async site => {
    const send = input => request(site.webUrl(), input);
    for (const path of ['/app.mjs', '/modules/draft-session.mjs', '/modules/pages/student-work.mjs']) {
      for (const method of ['GET', 'HEAD']) {
        const result = await send({ method, path });
        assert.equal(result.status, 200);
        assert.match(result.headers.get('content-type'), /javascript/);
        assert.match(result.headers.get('content-security-policy'), /script-src 'self'/);
        assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(result.bytes.length > 0, method === 'GET');
      }
      assert.equal((await send({ method:'POST', path })).status, 404);
    }
    for (const path of ['/modules/pages/private.mjs', '/modules/server.mjs']) {
      assert.equal((await send({path})).status, 404);
    }
    assert.deepEqual((await send({path:'/api/health'})).json(), {ok:true});
    assert.equal((await send({path:'/backend/app.mjs'})).status, 404);
    const session = await send({path:'/api/login',method:'POST',json:{username:'teacher',password:'Teacher123!'}});
    assert.equal(session.status, 200);
    assert.match(session.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Path=\//);
    const cookie = session.headers.get('set-cookie').split(';')[0];
    const me = await send({path:'/api/me',cookie});
    assert.equal(me.json().role, 'teacher');
    assert.equal(me.headers.get('cache-control'), 'no-store');
    for (const [input, status] of [
      [{path:'/api/me',method:'DELETE'},405], [{path:'/api/unknown'},401], [{path:'/api/unknown',cookie},404],
      [{path:'/api/me',cookie,headers:{'X-Classwork-User':'999'}},401],
      [{path:'/api/classes',method:'POST',headers:{Origin:'https://other.invalid'}},403],
      [{path:'/api/classes/999',method:'PUT',cookie,raw:'x'},400]
    ]) assert.equal((await send(input)).status,status,input.path);
    const api = client(site);
    const roster = await api.request('/classes',cookie);
    const renamed = await api.request('/classes/' + roster.body[0].id,cookie,'PUT',{name:'新班名'});
    assert.deepEqual(renamed.body,{id:roster.body[0].id,name:'新班名'});
    assert.ok((await api.request('/practice-options',cookie)).body.grades.length);
    await site.stopApi();
    assert.equal((await send({path:'/api/health'})).status,502);
  });
});

test('[operation-denials] 逐项核对公开入口和受保护操作的拒绝响应', async () => {
  const { cases, operations } = JSON.parse(readFileSync(new URL('../scenarios.json', import.meta.url)));
  assert.equal(new Set(operations.map(op => op.method + ' ' + op.pathTemplate)).size, 40);
  const ids = new Set(cases.map(c => c.id));
  for (const {successCaseIds, rejectionCaseIds} of operations) {
    for (const refs of [successCaseIds, rejectionCaseIds]) assert.ok(refs.length && refs.every(id => ids.has(id)));
  }
  await withSite({}, async site => {
    for (const op of operations) {
      const path = op.pathTemplate.replace(/:\w+/g,'1');
      const health = path === '/health';
      const response = await request(site.apiUrl(), { path: '/api' + path, method: health ? 'DELETE' : op.method,
        ...(op.method === 'POST' || op.method === 'PUT' ? {json:{}} : {}) });
      assert.equal(response.status, health ? 405 : path === '/login' ? 400 : 401, op.method + ' ' + path);
      assert.equal(typeof response.json().error, 'string');
    }
  });
});

test('[http-precedence] 同一路径遇到角色、资源与请求体错误时保留原响应顺序', async () => {
  await withSite({seedOld:createHistoryClass}, async site => {
    const api = client(site), teacher = await api.login('teacher', teacherPassword), pupil = await api.login('pupil4', studentPassword);
    const forbidden = '当前账号无权执行此操作';
    const cases = [
      ['/assignments/999/report', 'GET', pupil, 404, '作业不存在'],
      ['/assignments/33/report', 'GET', pupil, 403, forbidden],
      ['/assignments/999/report.xlsx', 'GET', pupil, 403, forbidden],
      ['/classes/999', 'PUT', teacher, 400, '请选择有效班级'],
      ['/classes/1', 'PUT', teacher, 415, '请使用 JSON 请求'],
      ['/classes', 'PUT', pupil, 403, forbidden],
      ['/mistakes/11/1/attempts', 'PUT', teacher, 403, forbidden],
      ['/mistakes/11/1/attempts', 'PUT', pupil, 404, '错题不存在'],
      ['/assignments/33/submit', 'POST', teacher, 403, forbidden],
      ['/practice-options', 'GET', pupil, 403, forbidden],
      ['/assignments/33', 'PUT', teacher, 404, '接口不存在']
    ];
    for (const [path, method, cookie, status, error] of cases) {
      const res = await request(site.apiUrl(), {path: '/api' + path, method, cookie,
        ...(method === 'GET' ? {} : {raw:'bad'})});
      assert.deepEqual([res.status, res.json().error], [status, error], method + ' ' + path);
    }
  });
});

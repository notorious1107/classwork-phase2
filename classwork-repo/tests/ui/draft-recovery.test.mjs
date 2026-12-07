import { mountApp } from '../../frontend/modules/mount-app.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishAssignment } from '../../backend/store.mjs';
import { seedAnalytics } from '../fixtures/analytics.mjs';
import { teacherPassword, studentPassword, createRevisionClass } from '../fixtures/history.mjs';
import { withPages, waitFor } from '../support/dom.mjs';


test('[ui-952] 停笔自动保存零答案，保存中继续输入不丢失，旧版草稿版本接续并刷新恢复',async()=>{
  await withPages(async({app,page,login})=>{
    let pupil=await page();await login(pupil,'pupil4',studentPassword);pupil.click('a[href="#/assignment/33"]');await waitFor(()=>pupil.d.querySelector('#answer-form'),'打开旧草稿');
    assert.equal(pupil.d.querySelector('#answer-1').value,'13');assert.equal(app.db.prepare('SELECT draft_revision FROM submissions WHERE assignment_id=33 AND student_id=4').get().draft_revision,17);
    let release,received;const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{received=r;});const original=pupil.w.fetch;
    pupil.w.fetch=async(path,options)=>{const response=await original(path,options);if(!String(path).endsWith('/draft'))return response;received();await gate;return response;};
    pupil.fill('answer-2',0);pupil.d.querySelector('#answer-2').focus();await started;
    assert.ok(pupil.d.querySelector('#save-state').textContent.includes('正在保存'));assert.equal(pupil.d.querySelector('#answer-2').disabled,false);
    const input=pupil.d.querySelector('#answer-3');pupil.fill('answer-3',9);input.focus();release();
    await waitFor(()=>pupil.d.querySelector('#save-state').textContent.startsWith('已保存')&&app.db.prepare('SELECT draft_revision FROM submissions WHERE assignment_id=33 AND student_id=4').get().draft_revision===19,'后续输入再次自动保存');
    assert.equal(pupil.d.activeElement,input);assert.equal(input.value,'9');assert.equal(pupil.d.querySelector('#answer-2').value,'0');
    const session=pupil.session;pupil.close();pupil=await page(session,'#/assignment/33');assert.equal(pupil.d.querySelector('#answer-2').value,'0');assert.equal(pupil.d.querySelector('#answer-3').value,'9');
    const teacher=await page();await login(teacher,'teacher',teacherPassword);teacher.w.location.hash='#/assignment/33?classId=1';await waitFor(()=>teacher.d.querySelector('.report-stats'),'草稿仍未交');assert.ok(teacher.d.querySelector('.report-stats').textContent.includes('未交'));
  },createRevisionClass);
});

test('[ui-968] 单题超范围时自动保存其他题，保存并离开可选择修正或保留原值', async () => {
  await withPages(async ({ app, page, login }) => {
    const { ids } = seedAnalytics(app.db);
    const id = publishAssignment(app.db, '先保存会做的题');
    const pupil = await page();
    await login(pupil, 'lin', 'Teacher123!');
    const open = async () => {
      pupil.click(`a[href="#/assignment/${id}"]`);
      await waitFor(() => pupil.d.querySelector('#answer-form'), '打开草稿');
    };
    const saved = () => app.db.prepare('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?').get(id, ids.lin);
    await open();
    pupil.fill('answer-0', 8);
    pupil.fill('answer-2', 3);
    pupil.click('[data-action="save"]');
    await waitFor(() => pupil.d.querySelector('#save-state').textContent.startsWith('已保存'), '保存原答案');
    pupil.fill('answer-0', 200);
    pupil.fill('answer-1', 0);
    pupil.fill('answer-2', '');
    await waitFor(() => pupil.d.querySelector('#save-state').textContent.includes('第 1 题需修改'), '提示具体题号');
    assert.equal(pupil.d.querySelector('#answer-0').value, '200');
    assert.deepEqual(JSON.parse(saved().answers).slice(0, 3), [8, 0, null]);
    pupil.click('[data-submit]');
    assert.equal(pupil.d.querySelector('dialog').open, false);
    let confirmation;
    pupil.w.confirm = message => { confirmation = message; return false; };
    pupil.click('[data-action="save-leave"]');
    await waitFor(() => confirmation, '留页修改');
    assert.match(confirmation, /第 1 题/);
    assert.equal(pupil.d.querySelector('#answer-0').value, '200');
    pupil.w.confirm = () => true;
    pupil.click('[data-action="save-leave"]');
    await waitFor(() => pupil.d.querySelector('.student-card'), '确认跳过无效输入后离开');
    await open();
    assert.deepEqual([0, 1, 2].map(i => pupil.d.querySelector(`#answer-${i}`).value), ['8', '0', '']);
    assert.equal(saved().submitted_at, null);
    assert.equal(saved().score, null);
  });
});

test('[ui-1008] 保存并离开等待进行中的写入和最新修改，断网时留在作业页', async () => {
  await withPages(async ({ app, page, login }) => {
    const { ids } = seedAnalytics(app.db);
    const id = publishAssignment(app.db, '保存最新修改');
    const pupil = await page();
    await login(pupil, 'lin', 'Teacher123!');
    pupil.click(`a[href="#/assignment/${id}"]`);
    await waitFor(() => pupil.d.querySelector('#answer-form'), '打开作业');
    pupil.session.failPath = '/draft';
    pupil.fill('answer-0', 1);
    pupil.click('[data-action="save-leave"]');
    await waitFor(() => pupil.d.querySelector('#answer-error')?.textContent.includes('连接失败'), '断网留页');
    assert.equal(pupil.d.querySelector('#answer-0').value, '1');
    pupil.session.failPath = '';
    const original = pupil.w.fetch;
    let release;
    pupil.w.fetch = async (path, options) => {
      const response = await original(path, options);
      if (path.endsWith('/draft') && !release) await new Promise(resolve => { release = resolve; });
      return response;
    };
    pupil.click('[data-action="save"]');
    await waitFor(() => release, '服务器已写入，回包尚未返回');
    pupil.fill('answer-1', 0);
    pupil.click('[data-action="save-leave"]');
    pupil.click('[data-action="save-leave"]');
    assert.ok(pupil.d.querySelector('#answer-form'));
    release();
    await waitFor(() => pupil.d.querySelector('.student-card'), '最新修改写入后离开');
    const stored = app.db.prepare('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?').get(id, ids.lin);
    assert.deepEqual(JSON.parse(stored.answers).slice(0, 2), [1, 0]);
    assert.equal(stored.draft_revision, 2);
    assert.equal(stored.submitted_at, null);
  });
});

test('[ui-1044] 自动保存遇到登录过期，重开浏览器后只有原账号可恢复最新输入', async () => {
  await withPages(async ({ app, page, login }) => {
    const { ids } = seedAnalytics(app.db);
    const id = publishAssignment(app.db, '重新登录续写');
    const route = `#/assignment/${id}`;
    let pupil = await page();
    await login(pupil, 'lin', 'Teacher123!');
    pupil.click(`a[href="${route}"]`);
    await waitFor(() => pupil.d.querySelector('#answer-form'), '打开作业');
    app.db.prepare('UPDATE sessions SET expires=0 WHERE user_id=?').run(ids.lin);
    pupil.fill('answer-0', 0);
    pupil.fill('answer-1', 999);
    await waitFor(() => pupil.d.querySelector('#login-form'), '自动保存要求重新登录');
    assert.equal(pupil.d.querySelector('#answer-form'), null);
    const storage = { ...pupil.w.localStorage };
    pupil.close();
    pupil = await page({ cookie: '' }, route, storage);
    await login(pupil, 'nan', 'Teacher123!');
    assert.ok(pupil.d.querySelector('.student-card'));
    pupil.click(`a[href="${route}"]`);
    await waitFor(() => pupil.d.querySelector('#answer-form'), '同班另一账号打开相同作业');
    assert.equal(pupil.d.querySelector('#answer-0').value, '');
    assert.equal(pupil.d.querySelector('#answer-1').value, '');
    pupil.click('[data-action="logout"]');
    await waitFor(() => pupil.d.querySelector('#login-form'), '换回原账号');
    await login(pupil, 'lin', 'Teacher123!');
    pupil.click(`a[href="${route}"]`);
    await waitFor(() => pupil.d.querySelector('#answer-0')?.value === '0', '原账号恢复答案');
    assert.equal(pupil.d.querySelector('#answer-1').value, '999');
    assert.equal(pupil.d.querySelector('#progress').value, 2);
    const stored = () => app.db.prepare('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?').get(id, ids.lin);
    await waitFor(() => pupil.d.querySelector('#save-state').textContent.includes('其他答案已保存'), '恢复后自动同步');
    assert.deepEqual(JSON.parse(stored().answers).slice(0, 2), [0, null]);
    pupil.fill('answer-1', 7);
    pupil.click('[data-action="save-leave"]');
    await waitFor(() => pupil.d.querySelector('.student-card'), '修正后离开');
    assert.deepEqual(JSON.parse(stored().answers).slice(0, 2), [0, 7]);
    assert.equal(stored().submitted_at, null);
    assert.equal(pupil.w.localStorage.length, 0);
  });
});

test('[ui-1086] 共享会话切换账号后旧页面的保存被拦截，原账号登录回原卷并处理较新版本', async () => {
  await withPages(async ({ app, page, login }) => {
    const { ids } = seedAnalytics(app.db);
    const id = publishAssignment(app.db, '切换共享会话'), route = `#/assignment/${id}`;
    const pupil = await page(), other = await page();
    await login(pupil, 'lin', 'Teacher123!');
    pupil.click(`a[href="${route}"]`);
    await waitFor(() => pupil.d.querySelector('#answer-form'), '打开原卷');
    const sameAccount = await page({ ...pupil.session }, route);
    await login(other, 'nan', 'Teacher123!');
    pupil.session.cookie = other.session.cookie;
    pupil.fill('answer-0', 6);
    pupil.click('[data-action="save-leave"]');
    await waitFor(() => pupil.d.querySelector('#login-form'), '旧页面重新核对身份');
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE assignment_id=?').get(id).n, 0);
    sameAccount.fill('answer-0', 9);
    sameAccount.click('[data-action="save"]');
    await waitFor(() => sameAccount.d.querySelector('#save-state').textContent.startsWith('已保存'), '另一窗口先写入');
    await login(pupil, 'lin', 'Teacher123!');
    assert.equal(pupil.w.location.hash, route);
    assert.equal(pupil.d.querySelector('#answer-0').value, '6');
    assert.equal(pupil.d.querySelector('#draft-conflict').hidden, false);
    pupil.click('[data-action="save-leave"]');
    assert.equal(pupil.w.location.hash, route);
    const saved = app.db.prepare('SELECT answers FROM submissions WHERE assignment_id=? AND student_id=?').get(id, ids.lin);
    assert.equal(JSON.parse(saved.answers)[0], 9);
    pupil.click('[data-action="load-saved-draft"]');
    await waitFor(() => pupil.d.querySelector('#answer-0')?.value === '9', '明确载入账号中草稿');
    assert.equal(pupil.w.localStorage.length, 0);
  });
});

test('[ui-1118] 登录中断后原卷已提交，恢复时显示批改结果并移除待恢复的答案', async () => {
  await withPages(async ({ app, page, login }) => {
    const { ids, key } = seedAnalytics(app.db);
    const id = publishAssignment(app.db, '已提交草稿锁定'), route = `#/assignment/${id}`;
    const pupil = await page();
    await login(pupil, 'lin', 'Teacher123!');
    pupil.click(`a[href="${route}"]`);
    await waitFor(() => pupil.d.querySelector('#answer-form'), '打开原卷');
    pupil.fill('answer-0', 19);
    pupil.session.cookie = '';
    pupil.submit('answer-form');
    pupil.click('#confirm-submit');
    await waitFor(() => pupil.d.querySelector('#login-form'), '提交时登录已失效');
    const other = await page();
    await login(other, 'lin', 'Teacher123!');
    const response = await other.w.fetch(`/api/assignments/${id}/submit`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers: key })
    });
    assert.ok(response.ok);
    await login(pupil, 'lin', 'Teacher123!');
    assert.ok(pupil.d.querySelector('.score-stamp'));
    assert.equal(pupil.d.querySelector('#answer-0').value, String(key[0]));
    assert.equal(pupil.d.querySelector('[data-action="save-leave"]'), null);
    assert.equal(pupil.w.localStorage.length, 0);
    assert.equal(app.db.prepare('SELECT draft_revision FROM submissions WHERE assignment_id=? AND student_id=?').get(id, ids.lin).draft_revision, 1);
  });
});

test('[ui-1146] 自动草稿断网和响应丢失保留输入可重试，到截止后仍自动保存且保持未交',async()=>{
  await withPages(async({app,page,login})=>{
    const ids=seedAnalytics(app.db), id=publishAssignment(app.db,'逾期仍自动保存',{dueAt:'2020-01-01T00:00:00Z'}),pupil=await page();await login(pupil,'lin','Teacher123!');
    pupil.click(`a[href="#/assignment/${id}"]`);await waitFor(()=>pupil.d.querySelector('#answer-form'),'打开逾期作业');assert.equal(pupil.d.querySelector('[data-submit]').disabled,true);
    pupil.session.failPath='/draft';pupil.fill('answer-2',0);await waitFor(()=>pupil.d.querySelector('#save-state').textContent.includes('保存失败'),'自动保存失败');assert.equal(pupil.d.querySelector('#answer-2').value,'0');
    pupil.session.failPath='';const original=pupil.w.fetch;let lose=true;
    pupil.w.fetch=async(path,options)=>{const response=await original(path,options);if(lose&&String(path).endsWith('/draft')){lose=false;throw new Error('响应丢失');}return response;};
    pupil.w.dispatchEvent(new pupil.w.Event('online'));await waitFor(()=>app.db.prepare('SELECT draft_revision FROM submissions WHERE assignment_id=? AND student_id=?').get(id,ids.ids.lin)?.draft_revision===1,'服务器已保存但响应丢失');
    await waitFor(()=>pupil.d.querySelector('#save-state').textContent.includes('保存失败'),'回包丢失提示');pupil.click('[data-action="save"]');
    await waitFor(()=>pupil.d.querySelector('#save-state').textContent.startsWith('已保存'),'同版本重试');
    const stored=app.db.prepare('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?').get(id,ids.ids.lin);assert.equal(stored.draft_revision,1);assert.equal(stored.submitted_at,null);assert.equal(stored.score,null);assert.equal(JSON.parse(stored.answers)[2],0);
    const refreshed=await page(pupil.session,`#/assignment/${id}`);assert.equal(refreshed.d.querySelector('#answer-2').value,'0');assert.equal(refreshed.d.querySelector('[data-submit]').disabled,true);
  });
});

test('[ui-1161] 两个窗口的自动草稿冲突暂停保存，保留本页答案或载入新草稿须明确选择',async()=>{
  await withPages(async({app,page,login})=>{
    const ids=seedAnalytics(app.db),id=publishAssignment(app.db,'两窗口草稿'),first=await page();await login(first,'lin','Teacher123!');first.click(`a[href="#/assignment/${id}"]`);await waitFor(()=>first.d.querySelector('#answer-form'),'第一窗口');
    const second=await page(first.session,`#/assignment/${id}`);first.fill('answer-0',0);await waitFor(()=>first.d.querySelector('#save-state').textContent.startsWith('已保存'),'先保存');
    second.fill('answer-0',9);await waitFor(()=>second.d.querySelector('#draft-conflict')&&!second.d.querySelector('#draft-conflict').hidden,'旧窗口冲突');
    assert.equal(second.d.querySelector('#answer-0').value,'9');assert.ok(second.d.querySelector('#save-state').textContent.includes('已暂停'));assert.equal(second.d.querySelector('[data-submit]').disabled,false);
    const stored=()=>app.db.prepare('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?').get(id,ids.ids.lin);
    assert.equal(JSON.parse(stored().answers)[0],0);second.w.confirm=()=>false;second.click('[data-action="keep-local-draft"]');assert.equal(stored().draft_revision,1);
    second.w.confirm=()=>true;second.click('[data-action="keep-local-draft"]');await waitFor(()=>second.d.querySelector('#save-state').textContent.startsWith('已保存'),'明确保留本页答案');assert.equal(stored().draft_revision,2);assert.equal(JSON.parse(stored().answers)[0],9);
    first.fill('answer-1',8);await waitFor(()=>!first.d.querySelector('#draft-conflict').hidden,'第一窗口变为旧版本');first.click('[data-action="load-saved-draft"]');await waitFor(()=>first.d.querySelector('#answer-0')?.value==='9','载入较新草稿');assert.equal(first.d.querySelector('#answer-1').value,'');
  });
});

test('[ui-dispose-flight] 双窗口独立，旧作答页卸载后迟到回包不会更新新挂载', async () => {
  await withPages(async ({page, login}) => {
    const [pupil, teacher] = await Promise.all([page(), page()]);
    await Promise.all([login(pupil, 'pupil4', studentPassword), login(teacher, 'teacher', teacherPassword)]);
    pupil.click('a[href="#/assignment/33"]');
    await waitFor(() => pupil.d.querySelector('#answer-form'), '打开历史作答');
    const held = Promise.withResolvers(), release = Promise.withResolvers();
    pupil.session.fetchHook = async ({path}, send) => {
      const response = await send();
      if (path.endsWith('/draft')) { held.resolve(); await release.promise; }
      return response;
    };
    pupil.fill('answer-0', 0);
    pupil.click('[data-action="save"]');
    await held.promise;
    pupil.app.dispose();
    pupil.w.history.replaceState(null, '', '#/');
    const next = mountApp(pupil.w);
    try {
      await next.ready;
      const heading = pupil.d.querySelector('.page-title').textContent;
      release.resolve();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(pupil.d.querySelector('.page-title').textContent, heading);
      assert.doesNotMatch(pupil.d.querySelector('#notice').textContent, /草稿已保存/);
      assert.ok(teacher.d.querySelector('#publish-form'));
      let requests = 0;
      pupil.session.fetchHook = ({path}, send) => { if (path.endsWith('/assignments/33')) requests++; return send(); };
      pupil.click('a[href="#/assignment/33"]');
      await waitFor(() => pupil.d.querySelector('#answer-form'), '新挂载读取已保存答案');
      assert.equal(pupil.d.querySelector('#answer-0').value, '0');
      assert.equal(requests, 1);
    } finally { release.resolve(); next.dispose(); }
  }, createRevisionClass);
});

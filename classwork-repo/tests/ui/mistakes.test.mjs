import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishAssignment, solution } from '../../backend/store.mjs';
import { seedAnalytics } from '../fixtures/analytics.mjs';
import { createHistoryClass, studentPassword } from '../fixtures/history.mjs';
import { seedCorrections } from '../fixtures/corrections.mjs';
import { withPages, waitFor } from '../support/dom.mjs';


test('[ui-376] 学生错题本跨作业归集，独立订正先隐答案、逐步反馈、重复练习并回看原卷', async () => {
  await withPages(async ({ app, page, login }) => {
    const ids = seedCorrections(app.db), pupil = await page(); await login(pupil, 'learner', 'Teacher123!');
    const before = app.db.prepare('SELECT * FROM submissions ORDER BY assignment_id,student_id').all();
    pupil.click('nav a[href="#/mistakes"]'); await waitFor(() => pupil.d.querySelectorAll('.mistake-card').length === 6, '六道首次交卷错题');
    assert.equal(pupil.d.querySelector('nav a[href="#/mistakes"]').getAttribute('aria-current'), 'page');
    assert.equal(pupil.d.querySelector('.mistake-card').dataset.mistake, `${ids.second}:1`);
    assert.equal(pupil.d.querySelector('.mistake-origin b'), null);
    assert.equal(pupil.d.querySelector(`[data-mistake="${ids.shared}:4"]`), null);
    pupil.click(`[data-mistake="${ids.shared}:2"] .mistake-origin`);
    await waitFor(() => pupil.d.querySelector('.source-question'), '回原卷并标出第2题');
    assert.equal(pupil.d.querySelector('.source-question').dataset.originalQuestion, '2');
    assert.equal(pupil.d.querySelector('#answer-1').value, '5'); assert.equal(pupil.d.querySelector('#answer-1').matches(':disabled'), true);
    assert.equal(pupil.d.querySelector('.score-stamp strong').textContent, '60');
    pupil.click('.back-link'); await waitFor(() => pupil.d.querySelector('.mistake-card'), '回错题本');
    pupil.click(`[data-mistake="${ids.shared}:1"] a.button`); await waitFor(() => pupil.d.querySelector('#correction-form'), '独立订正');
    assert.equal(pupil.d.querySelector('[name="correctionAnswer"]').value, '');
    assert.equal(pupil.d.querySelector('.correction-explanation,.correction-result,.attempts-table'), null);
    assert.ok(pupil.d.querySelector('.correction-expression').textContent.includes('(36 − 12) ÷ 4 ＋ 7'));
    pupil.fill('correctionAnswer', 0); pupil.submit('correction-form');
    await waitFor(() => pupil.d.querySelector('.correction-result.wrong'), '第一次订正答错');
    assert.equal(pupil.d.querySelectorAll('.correction-explanation li').length, 3);
    assert.deepEqual([...pupil.d.querySelectorAll('.correction-explanation li small')].map(el => el.textContent), ['36 − 12 ＝ 24', '24 ÷ 4 ＝ 6', '6 ＋ 7 ＝ 13']);
    assert.ok(pupil.d.querySelector('.attempts-table tbody').textContent.includes('第 1 次0'));
    pupil.click('[data-action="retry-correction"]');
    assert.equal(pupil.d.querySelector('[name="correctionAnswer"]').value, ''); assert.equal(pupil.d.querySelector('.correction-explanation,.correction-result,.attempts-table'), null);
    pupil.fill('correctionAnswer', 13); pupil.submit('correction-form'); await waitFor(() => pupil.d.querySelector('.correction-result.right'), '第二次做对');
    assert.ok(pupil.d.querySelector('.correction-result').textContent.includes('第 2 次'));
    pupil.click('[data-action="retry-correction"]'); pupil.fill('correctionAnswer', 12); pupil.submit('correction-form');
    await waitFor(() => pupil.d.querySelector('.correction-result.wrong')?.textContent.includes('第 3 次'), '第三次再练');
    pupil.click('.back-link'); await waitFor(() => pupil.d.querySelector(`[data-mistake="${ids.shared}:1"]`), '带订正进度回错题本');
    const card = () => pupil.d.querySelector(`[data-mistake="${ids.shared}:1"]`);
    assert.ok(card().textContent.includes('已订正 3 次 · 第 2 次首次做对')); assert.ok(card().textContent.includes('继续订正'));
    pupil.click(`[data-mistake="${ids.shared}:1"] [data-action="correction-history"]`);
    await waitFor(() => card().querySelector('.attempts-table'), '查看订正历史');
    assert.equal(card().querySelectorAll('tbody tr').length, 3); assert.equal(card().querySelectorAll('.attempt-right').length, 1);
    assert.ok(pupil.d.querySelector(`[data-mistake="${ids.second}:1"]`).textContent.includes('已订正 0 次'));
    const refreshed = await page(pupil.session, '#/mistakes'); assert.ok(refreshed.d.querySelector(`[data-mistake="${ids.shared}:1"]`).textContent.includes('已订正 3 次')); refreshed.close();
    assert.deepEqual(app.db.prepare('SELECT * FROM submissions ORDER BY assignment_id,student_id').all(), before);
  }, undefined, { clock: () => Date.parse('2026-11-24T08:00:00Z') });
});

test('[ui-418] 学生订正 18 − 5 后直接换一道不退位减法，新题独立作答，领取与交答案都可重试', async () => {
  await withPages(async ({ app, page, login }) => {
    seedCorrections(app.db);
    const id = publishAssignment(app.db, '减法再练'), original = { a: 18, op: '-', b: 5 };
    const questions = JSON.parse(app.db.prepare('SELECT questions FROM assignments WHERE id=?').get(id).questions);
    questions[0] = original;
    app.db.prepare('UPDATE assignments SET questions=? WHERE id=?').run(JSON.stringify(questions), id);
    const pupil = await page(); await login(pupil, 'learner', 'Teacher123!');
    const answers = questions.map(solution); answers[0] = 0;
    const submission = await pupil.w.fetch(`/api/assignments/${id}/submit`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers })
    });
    assert.equal((await submission.json()).score, 90);
    const card = `[data-mistake="${id}:1"]`;
    pupil.click('nav a[href="#/mistakes"]');
    await waitFor(() => pupil.d.querySelector(card), '错题出现在错题本');
    assert.equal(pupil.d.querySelector(card + ' [data-action="start-practice"]'), null);
    pupil.click(card + ' a.button');
    await waitFor(() => pupil.d.querySelector('#correction-form'), '打开原题');
    pupil.fill('correctionAnswer', 1); pupil.submit('correction-form');
    await waitFor(() => pupil.d.querySelector('.correction-result.wrong'), '原题尚未改对');
    assert.equal(pupil.d.querySelector('[data-action="start-practice"]'), null);
    pupil.click('[data-action="retry-correction"]');
    assert.match(pupil.d.querySelector('.correction-expression').textContent, /18 − 5/);
    pupil.fill('correctionAnswer', 13); pupil.submit('correction-form');
    await waitFor(() => pupil.d.querySelector('.correction-result.right'), '原题订正成功');
    const fetch = pupil.w.fetch;
    let dropStart = true, dropAnswer = true;
    pupil.w.fetch = async (path, options) => {
      const response = await fetch(path, options);
      if (options.method === 'POST') {
        if (dropStart && path.endsWith('/practice')) { dropStart = false; throw new Error('领取回包丢失'); }
        if (dropAnswer && /\/practice\/\d+$/.test(path)) { dropAnswer = false; throw new Error('提交回包丢失'); }
      }
      return response;
    };
    pupil.click('[data-action="start-practice"]');
    await waitFor(() => !dropStart && !pupil.d.querySelector('[data-action="start-practice"]').disabled, '领取后可重试');
    pupil.click('[data-action="start-practice"]');
    await waitFor(() => pupil.d.querySelector('h1')?.textContent === '同类再练', '换到同类题');
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM mistake_practice').get().n, 1);
    const expression = pupil.d.querySelector('.correction-expression').textContent;
    const [, left, right] = expression.match(/^(\d+) − (\d+) ＝ \?$/);
    assert.notEqual(Number(left), 18); assert.notEqual(Number(right), 5);
    assert.ok(Number(left) % 10 >= Number(right) % 10);
    assert.equal(pupil.d.querySelector('[name="correctionAnswer"]').value, '');
    assert.equal(pupil.d.querySelector('.correction-result,.correction-explanation,.attempts-table'), null);
    const refreshed = await page(pupil.session, pupil.w.location.hash);
    assert.equal(refreshed.d.querySelector('.correction-expression').textContent, expression); refreshed.close();
    pupil.fill('correctionAnswer', 13); pupil.submit('correction-form');
    await waitFor(() => !dropAnswer && pupil.d.querySelector('#correction-error').textContent.includes('连接失败'), '新题答卷重试');
    assert.equal(pupil.d.querySelector('[name="correctionAnswer"]').value, '13');
    pupil.submit('correction-form');
    await waitFor(() => pupil.d.querySelector('.correction-result.wrong'), '用原答案答新题判错');
    assert.match(pupil.d.querySelector('.correction-explanation li small').textContent, new RegExp(`＝ ${left - right}$`));
    pupil.click('[data-action="start-practice"]');
    await waitFor(() => pupil.d.querySelector('#correction-form'), '再换一道');
    const next = pupil.d.querySelector('.correction-expression').textContent;
    assert.notEqual(next, expression);
    const [, a, b] = next.match(/^(\d+) − (\d+)/);
    pupil.fill('correctionAnswer', a - b); pupil.submit('correction-form');
    await waitFor(() => pupil.d.querySelector('.correction-result.right'), '按第二道新题的答案判对');
    pupil.click('.back-link');
    await waitFor(() => pupil.d.querySelector(card + ' [data-action="start-practice"]'), '回错题本可直接同类再练');
    assert.match(pupil.d.querySelector(card + ' .mistake-progress').textContent, /已订正 2 次 · 第 2 次首次做对/);
    pupil.click(card + ' .mistake-origin');
    await waitFor(() => pupil.d.querySelector('.score-stamp'), '回看原卷');
    assert.equal(pupil.d.querySelector('.score-stamp strong').textContent, '90');
    assert.equal(pupil.d.querySelector('#answer-0').value, '0');
  });
});

test('[ui-490] 订正断网保留输入、响应丢失重试不重复计次，刷新隐答案且账号之间不串题', async () => {
  await withPages(async ({ app, page, login }) => {
    const ids = seedCorrections(app.db), pupil = await page(); await login(pupil, 'learner', 'Teacher123!');
    const path = `#/mistakes/${ids.shared}/1`;
    pupil.w.location.hash = path; await waitFor(() => pupil.d.querySelector('#correction-form'), '打开订正');
    pupil.fill('correctionAnswer', 12); pupil.session.failPath = '/attempts'; pupil.submit('correction-form');
    await waitFor(() => pupil.d.querySelector('#correction-error')?.textContent.includes('连接失败'), '离线提示');
    assert.equal(pupil.d.querySelector('[name="correctionAnswer"]').value, '12');
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM correction_attempts').get().n, 0);
    pupil.session.failPath = '';
    const original = pupil.w.fetch; let lost = true;
    pupil.w.fetch = async (path, options) => { const response = await original(path, options); if (lost && String(path).endsWith('/attempts') && options.method === 'POST') { lost = false; throw new Error('模拟回包丢失'); } return response; };
    pupil.submit('correction-form'); await waitFor(() => !lost && pupil.d.querySelector('#correction-error')?.textContent.includes('连接失败'), '保存成功但回包丢失');
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM correction_attempts').get().n, 1);
    pupil.submit('correction-form'); await waitFor(() => pupil.d.querySelector('.correction-result'), '同一次提交重试');
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM correction_attempts').get().n, 1);
    const fresh = await page(pupil.session, path);
    assert.equal(fresh.d.querySelector('.correction-result,.correction-explanation,.attempts-table'), null);
    assert.equal(fresh.d.querySelector('[name="correctionAnswer"]').value, '');
    assert.ok(fresh.d.querySelector('.page-title p').textContent.includes('已订正 1 次'));
    fresh.fill('correctionAnswer', 13); fresh.w.confirm = () => false; fresh.click('nav a[href="#/mistakes"]');
    await waitFor(() => fresh.w.location.hash === path, '取消离开订正'); assert.equal(fresh.d.querySelector('[name="correctionAnswer"]').value, '13');
    fresh.w.confirm = () => true; fresh.click('[data-action="logout"]'); await waitFor(() => fresh.d.querySelector('#login-form'), '退出订正');
    await login(fresh, 'other', 'Teacher123!'); fresh.click('nav a[href="#/mistakes"]');
    await waitFor(() => fresh.d.querySelectorAll('.mistake-card').length === 1, '另一学生只有自己的错题');
    assert.equal(fresh.d.querySelector('.mistake-card').dataset.mistake, `${ids.shared}:2`);
    fresh.w.location.hash = path; await waitFor(() => fresh.d.querySelector('.empty p')?.textContent.includes('错题不存在'), '拦截其他学生的错题');
    assert.equal(fresh.d.querySelector('#correction-form,.correction-result'), null);
    for (const username of ['perfect', 'draft']) { const empty = await page(); await login(empty, username, 'Teacher123!'); empty.click('nav a[href="#/mistakes"]'); await waitFor(() => empty.d.querySelector('.empty h2')?.textContent === '暂时没有错题', '没有已交错题'); empty.close(); }
    const teacher = await page(); await login(teacher, 'teacher', 'Teacher123!'); assert.equal(teacher.d.querySelector('nav a[href="#/mistakes"]'), null);
  }, undefined, { clock: () => Date.parse('2026-11-24T08:00:00Z') });
});

test('[ui-523] 旧班级学生从错题本订正历史混合题，原分数和答案仍可回看', async () => {
  await withPages(async ({ app, page, login }) => {
    const before = app.db.prepare('SELECT * FROM submissions ORDER BY assignment_id,student_id').all();
    const pupil = await page(); await login(pupil, 'pupil3', studentPassword); pupil.click('nav a[href="#/mistakes"]');
    await waitFor(() => pupil.d.querySelector('[data-mistake="33:1"]'), '历史错题自动收录');
    pupil.click('[data-mistake="33:1"] a.button'); await waitFor(() => pupil.d.querySelector('#correction-form'), '历史混合题订正');
    pupil.fill('correctionAnswer', 27); pupil.submit('correction-form'); await waitFor(() => pupil.d.querySelector('.correction-result.right'), '旧题订正正确');
    assert.equal(pupil.d.querySelectorAll('.correction-explanation li').length, 2);
    pupil.click('.correction-original a'); await waitFor(() => pupil.d.querySelector('.source-question'), '回历史原卷');
    assert.equal(pupil.d.querySelector('.score-stamp strong').textContent, '70'); assert.equal(pupil.d.querySelector('#answer-0').value, '0');
    assert.deepEqual(app.db.prepare('SELECT * FROM submissions ORDER BY assignment_id,student_id').all(), before);
  }, createHistoryClass);
});

test('[ui-727] 在错题明细勾选部分学生，修改名单后重新预览，补练只在所选学生首页出现', async () => {
  await withPages(async ({ app, page, login }) => {
    const {a,ids,key} = seedAnalytics(app.db);
    app.db.prepare('UPDATE submissions SET answers=?,score=90 WHERE assignment_id=? AND student_id=?')
      .run(JSON.stringify([null,...key.slice(1)]),a,ids.nan);
    const teacher = await page(); await login(teacher,'teacher','Teacher123!');
    teacher.w.location.hash = `#/analytics?classId=1&from=&to=&assignmentId=${a}&questionNumber=1`;
    await waitFor(() => teacher.d.querySelector('#remedial-form'), '错题下的补练表单');
    assert.deepEqual([...teacher.d.querySelectorAll('[name="recipient"]')].map(el=>Number(el.value)),[ids.lin,ids.nan]);
    const select = id => teacher.click(`[name="recipient"][value="${id}"]`);
    const generate = '#remedial-form button[value="preview"]', confirm = '#remedial-form button[value="publish"]';
    assert.equal(teacher.d.querySelector(generate).disabled,true);
    select(ids.lin); teacher.click(generate);
    await waitFor(() => teacher.d.querySelector(confirm), '预览新卷');
    select(ids.nan); assert.equal(teacher.d.querySelector(confirm).disabled,true);
    select(ids.lin); teacher.click(generate);
    await waitFor(() => teacher.d.querySelector('#remedial-preview p')?.textContent.includes('（nan）'), '重新预览选定名单');
    const questions = [...teacher.d.querySelectorAll('#remedial-preview li strong')].map(el=>el.textContent);
    assert.equal(questions.length,5);
    const restored = await page(teacher.session,teacher.w.location.hash);
    assert.equal(restored.d.querySelector(`[name="recipient"][value="${ids.nan}"]`).checked,true);
    assert.deepEqual([...restored.d.querySelectorAll('#remedial-preview li strong')].map(el=>el.textContent),questions);
    restored.click(confirm); await waitFor(() => restored.d.querySelector('.report-stats'), '已发补练成绩表');
    assert.deepEqual([...restored.d.querySelectorAll('tbody tr .mono')].map(el=>el.textContent),['nan']);
    const chosen = await page(), skipped = await page();
    await login(chosen,'nan','Teacher123!'); await login(skipped,'lin','Teacher123!');
    const cards = p => [...p.d.querySelectorAll('.student-card')].filter(el=>el.textContent.includes('第1题补练'));
    assert.equal(cards(skipped).length,0); assert.equal(cards(chosen).length,1);
    cards(chosen)[0].click(); await waitFor(()=>chosen.d.querySelector('#answer-4'), '学生收到五题同类补练');
    assert.equal(chosen.d.querySelector('#answer-5'),null);
  });
});

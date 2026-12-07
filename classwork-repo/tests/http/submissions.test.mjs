import { splitRequest } from '../support/http.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../backend/app.mjs';
import { publishAssignment, solution } from '../../backend/store.mjs';
import { request as httpRequest } from 'node:http';
import { withClasswork } from '../support/site.mjs';
import { apiClient } from '../support/http.mjs';

async function newClass({request,login,db}) {
  const teacher=await login('teacher'); await request('/students',teacher,'POST',{username:'pupil',name:'小林',password:'Student123!'});
  return {teacher,pupil:await login('pupil','Student123!'),id:publishAssignment(db(),'自动存草稿')};
}

test('[api-46] 可选题型题量：12/20 草稿重启恢复、比例评分及错误参数', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'classwork-options-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let app, request, login;
  const start = async () => {
    app = await createApp({ dbPath: join(dir, 'test.sqlite') });
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    ({ request, login } = apiClient(`http://127.0.0.1:${app.server.address().port}`));
  };
  const stop = async () => { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); app.db.close(); };
  await start();
  try {
    const teacher = await login('teacher', 'Teacher123!');
    await request('/api/students', { method: 'POST', cookie: teacher, data: { username: 'pupil', name: '学生', password: 'Student123!' } });
    const pupil = await login('pupil', 'Student123!');
    for (const input of [{ category: 'other' }, { category: ['add-sub-20'] }, { category: null }, { questionCount: 12 }, { questionCount: '20' }, { questionCount: null }]) {
      assert.equal((await request('/api/assignments', { method: 'POST', cookie: teacher, data: { title: '无效', ...input } })).status, 400);
    }
    for (const category of ['add-sub-20', 'mul-div-20', 'mixed-100']) for (const questionCount of [10, 20, 50]) {
      const published = await request('/api/assignments', { method: 'POST', cookie: teacher, data: { title: '自选练习', category, questionCount } });
      assert.equal(published.status, 201);
      assert.equal(published.body.category, category); assert.equal(published.body.questionCount, questionCount);
      const path = `/api/assignments/${published.body.id}`;
      const view = (await request(path, { cookie: pupil })).body;
      assert.equal(view.answers.length, questionCount); assert.equal(view.results, undefined);
      assert.deepEqual(view.expressions, published.body.expressions);
      const answers = published.body.questions.map(solution);
      if (questionCount === 20) {
        const partial = answers.map((value, i) => i < 12 ? value : null);
        assert.equal((await request(path + '/draft', { method: 'PUT', cookie: pupil, data: { answers: partial } })).status, 200);
        await stop(); await start();
        assert.deepEqual((await request(path, { cookie: pupil })).body.answers, partial);
        assert.equal((await request(path + '/submit', { method: 'POST', cookie: pupil, data: { answers: partial } })).status, 400);
      }
      assert.equal((await request(path + '/draft', { method: 'PUT', cookie: pupil, data: { answers: Array(questionCount === 10 ? 20 : 10).fill(null) } })).status, 400);
      answers[0] = (answers[0] + 1) % (view.answerMax + 1);
      const marked = await request(path + '/submit', { method: 'POST', cookie: pupil, data: { answers, score: 100 } });
      assert.equal(marked.status, 200); assert.equal(marked.body.score, { 10: 90, 20: 95, 50: 98 }[questionCount]);
      assert.equal(marked.body.results.filter(r => r.correct).length, questionCount - 1);
      const report = (await request(path + '/report', { cookie: teacher })).body;
      assert.equal(report.average, marked.body.score); assert.equal(report.submitted, 1);
    }
  } finally { await stop(); }
});

test('[drafts-12] 草稿版本防止旧窗口覆盖，响应丢失可重试，交卷锁定和会话重设后慢请求不再写入',async()=>{
  await withClasswork(async ctx=>{
    const {request,db}=ctx,{teacher,pupil,id}=await newClass(ctx), path=`/assignments/${id}`, answers=[0,...Array(9).fill(null)];
    const save=(values,revision)=>request(path+'/draft',pupil,'PUT',{answers:values,draftRevision:revision});
    assert.equal((await request(path,pupil)).body.draftRevision,0);
    const first=await save(answers,0);assert.equal(first.status,200);assert.equal(first.body.draftRevision,1);assert.equal(first.body.answers[0],0);
    assert.equal((await save(answers,0)).body.draftRevision,1);
    const other=[0,3,...Array(8).fill(null)];assert.equal((await save(other,1)).body.draftRevision,2);
    const conflict=await save([1,...Array(9).fill(null)],1);assert.equal(conflict.status,409);assert.equal(conflict.body.code,'DRAFT_CONFLICT');assert.equal(conflict.body.draftRevision,2);
    assert.deepEqual((await request(path,pupil)).body.answers,other);
    for(const revision of [-1,1.5,'2',null])assert.equal((await save(other,revision)).status,400);
    const staleSubmit=await request(path+'/submit',pupil,'POST',{answers,draftRevision:1,allowIncomplete:true});assert.equal(staleSubmit.body.code,'DRAFT_CONFLICT');
    const complete=JSON.parse(db().prepare('SELECT questions FROM assignments WHERE id=?').get(id).questions).map(solution);
    const submitted=await request(path+'/submit',pupil,'POST',{answers:complete,draftRevision:2});assert.equal(submitted.status,200);assert.equal(submitted.body.score,100);
    assert.equal((await save(other,2)).status,409);assert.deepEqual((await request(path,pupil)).body.answers,complete);
    const fresh=publishAssignment(db(),'慢草稿');
    const slow = splitRequest(ctx,{path:'/api/assignments/'+fresh+'/draft',method:'PUT',cookie:pupil,json:{answers,draftRevision:0}});
    await slow.received;
    assert.equal((await request('/students/2/password',teacher,'PUT',{classId:1,newPassword:'ResetStudent123!'})).status,200);
    assert.equal((await slow.finish()).status,401);assert.equal(db().prepare('SELECT 1 FROM submissions WHERE assignment_id=?').get(fresh),undefined);
  });
});

test('[drafts-48] 晚到的旧版本草稿不能覆盖另一窗口刚保存的新答案',async()=>{
  await withClasswork(async ctx=>{
    const {request,port}=ctx,{pupil,id}=await newClass(ctx),older=[0,...Array(9).fill(null)],newer=[5,...Array(9).fill(null)],input=JSON.stringify({answers:older,draftRevision:0});
    let finish;const slow=new Promise((resolve,reject)=>{
      const req=httpRequest({host:'127.0.0.1',port:port(),path:`/api/assignments/${id}/draft`,method:'PUT',headers:{Cookie:pupil,'Content-Type':'application/json','Content-Length':Buffer.byteLength(input)}},res=>{let data='';res.on('data',c=>data+=c);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(data)}));});req.on('error',reject);req.write(input.slice(0,-1));finish=()=>req.end(input.slice(-1));
    });
    await new Promise(r=>setTimeout(r,30));const saved=await request(`/assignments/${id}/draft`,pupil,'PUT',{answers:newer,draftRevision:0});assert.equal(saved.status,200);finish();
    const rejected=await slow;assert.equal(rejected.status,409);assert.equal(rejected.body.code,'DRAFT_CONFLICT');assert.deepEqual((await request(`/assignments/${id}`,pupil)).body.answers,newer);
  });
});

test('[drafts-59] 确认漏题交卷按总题数评分，原卷、错题本、班级分析识别漏答，截止后仍可存草稿',async()=>{
  await withClasswork(async ctx=>{
    const {request,db,now,restart}=ctx,{teacher,pupil,id}=await newClass(ctx),path=`/assignments/${id}`;
    const key=JSON.parse(db().prepare('SELECT questions FROM assignments WHERE id=?').get(id).questions).map(solution),answers=[...key.slice(0,8),null,null];
    const rejected=await request(path+'/submit',pupil,'POST',{answers});assert.equal(rejected.status,400);assert.match(rejected.body.error,/2 题未作答/);
    for(const allowIncomplete of ['true',1,false])assert.equal((await request(path+'/submit',pupil,'POST',{answers,allowIncomplete})).status,400);
    const marked=await request(path+'/submit',pupil,'POST',{answers,allowIncomplete:true,draftRevision:0});assert.equal(marked.status,200);assert.equal(marked.body.score,80);assert.equal(marked.body.results.filter(r=>r.missing).length,2);
    const review=(await request(`/assignments/${id}/students/2?classId=1`,teacher)).body;assert.equal(review.results[8].missing,true);assert.equal(review.results[8].correct,false);assert.equal(review.answers[8],null);
    const mistakes=(await request('/mistakes',pupil)).body;assert.deepEqual(mistakes.map(m=>[m.questionNumber,m.originalStatus,m.originalAnswer]),[[9,'missing',null],[10,'missing',null]]);
    const summary=(await request(`/analytics?classId=1&from=&to=&assignmentId=${id}&questionNumber=9`,teacher)).body;assert.equal(summary.summary.average,80);assert.equal(summary.selectedQuestion.missingCount,1);assert.equal(summary.selectedQuestion.wrongCount,0);assert.equal(summary.selectedQuestion.students[0].status,'missing');
    await request(`/mistakes/${id}/9/attempts`,pupil,'POST',{answer:key[8],requestId:'missing-question-correction'});assert.deepEqual((await request(path,pupil)).body.answers,answers);assert.equal((await request(path,pupil)).body.score,80);
    await restart();assert.equal((await request(path,pupil)).body.score,80);
    const due=Date.parse('2026-11-24T12:00:00Z'),closed=publishAssignment(db(),'到时漏题',{dueAt:new Date(due).toISOString(),timeLimitMinutes:20}),closedPath=`/assignments/${closed}`;
    now(due-1);await request(closedPath+'/start',pupil,'POST',{});now(due);
    assert.equal((await request(closedPath+'/submit',pupil,'POST',{answers,allowIncomplete:true,draftRevision:0})).status,409);
    const saved=await request(closedPath+'/draft',pupil,'PUT',{answers:[0,...Array(9).fill(null)],draftRevision:0});assert.equal(saved.status,200);assert.equal(saved.body.submittedAt,null);assert.equal(saved.body.score,null);
    assert.equal((await request(closedPath+'/report?classId=1',teacher)).body.pending,1);
    for(const input of [{answers:Array(10).fill(null),allowIncomplete:true},{answers:Array(10).fill(1000),allowIncomplete:true}]){
      const blank=publishAssignment(db(),'空卷');const result=await request(`/assignments/${blank}/submit`,pupil,'POST',input);assert.equal(result.status,input.answers[0]===null?200:400);if(result.status===200)assert.equal(result.body.score,0);
    }
  });
});

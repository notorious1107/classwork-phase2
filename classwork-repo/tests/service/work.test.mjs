import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDatabase } from '../support/database.mjs';
import { createServices } from '../../backend/services.mjs';

test('[service-work] 开始幂等、到点可存稿，首次交卷锁定', async () => {
  await withDatabase(null, async db => {
    let now = Date.parse('2026-12-01T00:00:00Z');
    const {auth,work,assignments,roster} = createServices({db,clock:()=>now});
    const t = {user:{id:1,role:'teacher'}};
    await roster.createStudent(t,{username:'lin',password:'Student123!',name:'小林'});
    const s = auth.resolveSession((await auth.login({username:'lin',password:'Student123!'},'local')).rawToken);
    const {id} = assignments.publishDirect(t,{title:'限时',timeLimitMinutes:1});
    const start = work.start(s,id).startedAt;
    now += 60_000;
    assert.equal(work.start(s,id).startedAt,start);
    const input = {answers:Array(10).fill(null),allowIncomplete:true};
    assert.equal(work.saveDraft(s,id,input).draftRevision,1);
    assert.throws(()=>work.submit(s,id,input),/时间已用完/);
    const second = assignments.publishDirect(t,{title:'另一卷'});
    assert.equal(work.submit(s,second.id,input).score,0);
    assert.equal(work.preflight(s,second.id,'submit').kind,'completed');
    assert.throws(()=>work.saveDraft(s,second.id,input),/已提交/);
  });
});

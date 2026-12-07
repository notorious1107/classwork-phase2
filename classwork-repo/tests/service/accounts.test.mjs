import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDatabase } from '../support/database.mjs';
import { createServices } from '../../backend/services.mjs';

test('[service-accounts] 作业时钟独立于身份，重设后旧会话失效', async () => {
  await withDatabase(null, async db => {
    let now = 1000;
    const {auth,roster} = createServices({db,clock:()=>0,authClock:()=>now});
    const session = async (name,password) => auth.resolveSession((await auth.login({username:name,password},'local')).rawToken);
    const teacher = await session('teacher','Teacher123!');
    const pupil = await roster.createStudent(teacher,{name:'小林',username:'lin',password:'Student123!'});
    const student = await session('lin','Student123!');
    assert.throws(()=>roster.listClasses(student),/无权/);
    await auth.resetPassword(teacher,pupil.id,{classId:1,newPassword:'Changed123!'});
    assert.throws(()=>auth.recheck(student),/失效/);
    assert.equal((await session('lin','Changed123!')).user.id,pupil.id);
    now += 7*86400_000;
    assert.throws(()=>auth.recheck(teacher),/失效/);
  });
});

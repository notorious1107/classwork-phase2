import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDatabase } from '../support/database.mjs';
import { seedAnalytics } from '../fixtures/analytics.mjs';
import { createServices } from '../../backend/services.mjs';

test('[service-mistakes] 订正、同类练习及点名补练各自保存，首次成绩可复查', async () => {
  await withDatabase(null, async db => {
    const {a,ids} = seedAnalytics(db), {auth,mistakes,remediation,reports} = createServices({db});
    const session = async username => auth.resolveSession((await auth.login({username,password:'Teacher123!'},'local')).rawToken);
    const teacher = await session('teacher'), lin = await session('lin'), key = {assignmentId:a,questionNumber:1};
    const before = reports.getReport(teacher,a,{classId:'1'});
    const corrected = mistakes.submitCorrection(lin,key,{answer:0,requestId:'correction-service-01'});
    assert.equal(corrected.result.attempt.correct,true);
    const practice = mistakes.startPractice(lin,key,'practice-service-01');
    const question = mistakes.getPractice(lin,key,practice.practiceId);
    assert.equal(question.feedback,undefined);
    const view = mistakes.answerPractice(lin,key,practice.practiceId,0);
    assert.equal(view.feedback.attempt.answer,0);
    const preview = remediation.createPreview(teacher,{...key,classId:1,studentIds:[ids.lin]});
    const first = remediation.publishPreview(teacher,preview.previewId);
    assert.equal(first.created,true);
    assert.equal(remediation.publishPreview(teacher,preview.previewId).id,first.id);
    assert.deepEqual(reports.getReport(teacher,first.id,{classId:'1'}).students.map(s=>s.id),[ids.lin]);
    assert.deepEqual(reports.getReport(teacher,a,{classId:'1'}).students,before.students);
  });
});

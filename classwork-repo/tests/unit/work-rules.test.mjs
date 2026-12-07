import { test } from 'node:test';
import assert from 'node:assert/strict';
import { submissionWindow, scoreAnswers, validateAnswers } from '../../backend/domain/work.mjs';
import { samplePaper } from '../fixtures/papers.mjs';

test('[unit-work] 毫秒截止、零答案和百分制漏答计分', () => {
  const paper = {dueAt:'2026-12-01T00:03:00Z',timeLimitMinutes:1,questionCount:20,answerMax:20};
  const start = '2026-12-01T00:00:00Z', end = Date.parse(start)+60000;
  assert.equal(submissionWindow(paper,start,end-1).isClosed,false);
  assert.equal(submissionWindow(paper,start,end).isClosed,true);
  const {questions,answers} = samplePaper(20);
  answers[0] = null;
  assert.equal(scoreAnswers(questions,answers),95);
  assert.throws(()=>validateAnswers(answers,paper,'submit'),/未作答/);
  answers[0] = 0;
  assert.equal(validateAnswers(answers,paper,'draft')[0],0);
});

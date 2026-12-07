import { fail } from './validation.mjs';
import { solution } from './expressions.mjs';

export function submissionWindow(assignment, startedAt, now) {
  const classEnd = assignment.dueAt ? Date.parse(assignment.dueAt) : Infinity;
  const personalEnd = assignment.timeLimitMinutes && startedAt
    ? Date.parse(startedAt) + assignment.timeLimitMinutes * 60_000 : Infinity;
  const end = Math.min(classEnd, personalEnd);
  return {
    startedAt, effectiveDueAt: Number.isFinite(end) ? new Date(end).toISOString() : null,
    deadlineSource: personalEnd < classEnd ? 'personal' : assignment.dueAt ? 'class' : null,
    isClosed: now >= end
  };
}


export function validateAnswers(answers, assignment, action, allowIncomplete = false) {
  const {answerMax,questionCount,answerMaxes} = assignment;
  const complete = action === 'submit';
  if (!Array.isArray(answers) || answers.length !== questionCount ||
      answers.some((a, i) => a !== null && (!Number.isInteger(a) || a < 0 || a > (answerMaxes?.[i] ?? answerMax)))) {
    fail('invalid', `请填写 0–${answerMax} 的整数，本份作业共 ${questionCount} 题`);
  }
  if (complete && answers.includes(null) && !allowIncomplete) fail('invalid', `还有 ${answers.filter(a => a === null).length} 题未作答，请返回补答，或确认按现有答案交卷`);
  return answers;
}

export function scoreAnswers(questions,answers) {
  return questions.filter((q,i) => solution(q) === answers[i]).length * 100 / questions.length;
}

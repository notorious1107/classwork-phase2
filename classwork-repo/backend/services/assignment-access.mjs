import { solution } from '../domain/expressions.mjs';
import { submissionWindow } from '../domain/work.mjs';
import { fail } from '../domain/validation.mjs';

export function createAssignmentAccess({ assignments, submissions, clock }) {
  function withClasses(paper) {
    const classes = assignments.classesOf(paper.id), source = assignments.sourceOf(paper.id);
    return { ...paper, classes, classIds: classes.map(c => c.id), ...(source ? { remediationSource:source } : {}) };
  }
  function load(id) {
    const paper = assignments.get(id);
    if (!paper) fail('missing','作业不存在');
    return withClasses(paper);
  }
  function canWork(user,a) {
    return a.remediationSource ? !!assignments.rosterEntry(a.id,user.id) :
      a.classIds.includes(user.classId ?? 1) || assignments.isLegacyRecipient(a.id,user.id);
  }
  function canRead(user,a) { return canWork(user,a) || !!submissions.get(a.id,user.id)?.submittedAt; }
  function studentView(a, studentId, now = clock()) {
    const s = submissions.get(a.id,studentId);
    const start = submissions.startOf(a.id,studentId);
    const result = { ...a, ...submissionWindow(a, start, now),
      answers: s?.answers ?? Array(a.questionCount).fill(null), savedAt: s?.savedAt ?? null,
      submittedAt: s?.submittedAt ?? null, score: s?.score ?? null, draftRevision: s?.draftRevision ?? 0 };
    if (a.timeLimitMinutes) result.serverNow = new Date(now).toISOString();
    if (a.timeLimitMinutes && !start && !s?.submittedAt) {
      result.questions = []; result.expressions = []; result.answers = [];
    }
    if (s?.submittedAt) result.results = a.questions.map((q, i) => {
      const correctAnswer = solution(q);
      return { correctAnswer, correct: result.answers[i] === correctAnswer, missing: result.answers[i] == null || result.answers[i] === '' };
    });
    return result;
  }
  return { withClasses, load, canWork, canRead, studentView };
}

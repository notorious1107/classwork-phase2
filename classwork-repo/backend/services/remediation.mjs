import { randomUUID } from 'node:crypto';
import { fail, requireRole } from '../domain/validation.mjs';
import { binaryVariants } from '../domain/papers.mjs';
import { mixedVariants } from '../domain/questions.mjs';
import { formatExpression, solution } from '../domain/expressions.mjs';
import { questionResponses } from '../domain/analytics.mjs';

const count = 5;
const positiveId = value => Number.isSafeInteger(value) && value > 0;

export function createRemediationService({ auth, access, reports, assignments, remediation, tx, clock }) {
  function checkRecipients(assignment, classId, questionNumber, studentIds) {
    if (!positiveId(classId) || !positiveId(questionNumber) || questionNumber > assignment.questionCount)
      fail('invalid', '请选择有效的来源班级和题号');
    if (!Array.isArray(studentIds) || !studentIds.length || !studentIds.every(positiveId) || new Set(studentIds).size !== studentIds.length)
      fail('invalid', '请选择接收补练的学生，每人只能选一次');
    if (!assignment.classIds.includes(classId)) fail('missing','这份作业未发布给该班级');
    const index = questionNumber - 1, students = reports.listReportStudents(assignment.id,classId,true);
    const eligible = new Set(questionResponses(students, index, solution(assignment.questions[index]))
      .filter(s => s.status === 'wrong' || s.status === 'missing').map(s => s.id));
    if (studentIds.some(id => !eligible.has(id))) fail('invalid', '名单中有学生不属于本班这道题的已交错漏名单，请重新选择');
  }
  function createPreview(session,input) {
    requireRole(session.user,'teacher');
    auth.recheck(session);
    if (!Number.isSafeInteger(input.assignmentId) || input.assignmentId < 1) fail('invalid','请选择来源作业');
    const assignment = access.load(input.assignmentId), {classId,questionNumber,studentIds} = input;
    checkRecipients(assignment, classId, questionNumber, studentIds);
    const index = questionNumber - 1, source = assignment.questions[index], category = assignment.questionCategories[index];
    const questions = category === 'mixed-100' ? mixedVariants(source, count, formatExpression) : binaryVariants(source, assignment.difficulty ?? 'basic', count);
    if (questions.length !== count) fail('ungeneratable', '这道题暂时无法生成五道不同的同类题');
    return remediation.replacePending({token:randomUUID(),teacherId:session.user.id,assignmentId:assignment.id,classId,questionNumber,studentIds,questions});
  }
  function mixedTopic(expression) {
    if (expression.includes('(')) return 'parentheses';
    if (!/[×÷]/.test(expression)) return 'add-sub-chain';
    return /[＋−]/.test(expression) ? 'precedence' : 'mul-div-chain';
  }
  function publishPreview(session,token) {
    requireRole(session.user,'teacher'); auth.recheck(session);
    const now = clock();
    return tx(() => {
      const row = remediation.byToken(session.user.id,token);
      if (!row) fail('conflict', '这份补练预览已替换或不存在，请重新生成');
      if (row.publishedId !== null) return {id:row.publishedId,created:false};
      const source = access.load(row.sourceAssignmentId), index = row.questionNumber - 1;
      const {studentIds, questions} = row;
      checkRecipients(source, row.classId, row.questionNumber, studentIds);
      const category = source.questionCategories[index], mixed = category === 'mixed-100';
      const suffix = ` · 第${row.questionNumber}题补练`;
      const options = { title: source.title.slice(0, 60 - suffix.length) + suffix, classIds: [row.classId],
        category, selectedCategories: [category], difficulty: source.difficulty, grade: mixed ? source.grade : null,
        knowledgePoints: mixed ? [mixedTopic(source.expressions[index])] : [] };
      const id = assignments.insertPaper(options, { questions, questionCategories: questions.map(() => category) }, new Date(now).toISOString(),
        { assignmentId: source.id, questionNumber: row.questionNumber, classId: row.classId, studentIds });
      remediation.markPublished(token,id);
      return {id,created:true};
    });
  }
  return { createPreview, publishPreview };
}

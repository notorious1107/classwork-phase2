import { fail, requireRole } from '../domain/validation.mjs';
import { explainQuestion, solution, formatExpression, questionCategoriesFor } from '../domain/expressions.mjs';
import { addSubPracticeKind, similarAddSubQuestion } from '../domain/papers.mjs';

export function createMistakesService({ auth, access, mistakes, tx, clock }) {
  function mistakeSource(studentId, assignmentId, questionNumber) {
    if (!Number.isSafeInteger(assignmentId) || !Number.isSafeInteger(questionNumber)) fail('missing', '错题不存在');
    const row = mistakes.originalFor(studentId,assignmentId);
    if (!row) fail('missing', '错题不存在');
    const {questions, answers} = row, index = questionNumber - 1;
    if (!Number.isSafeInteger(questionNumber) || index < 0 || index >= questions.length || answers[index] === solution(questions[index])) fail('missing', '错题不存在');
    return { title:row.title, assignmentId, questionNumber, question: questions[index], originalAnswer: answers[index], category: (row.questionCategories ?? questionCategoriesFor(row, questions))[index] };
  }
  function correctionHistory(studentId, assignmentId, questionNumber) {
    return mistakes.attempts({studentId,assignmentId,questionNumber});
  }
  function correctionQuestion(studentId, assignmentId, questionNumber) {
    const source = mistakeSource(studentId, assignmentId, questionNumber);
    return { assignmentId, questionNumber, title: source.title, expression: formatExpression(source.question),
      answerMax: source.category === 'mixed-100' ? 100 : 20, practiceKind: addSubPracticeKind(source.question),
      attemptCount: correctionHistory(studentId, assignmentId, questionNumber).length };
  }
  function mistakeBook(studentId) {
    const progress = new Map();
    for (const r of mistakes.progressByStudent(studentId)) {
      const key = `${r.assignmentId}:${r.questionNumber}`, previous = progress.get(key);
      progress.set(key, { attemptCount: r.attemptNumber, firstCorrectAttempt: previous?.firstCorrectAttempt ?? (r.correct ? r.attemptNumber : null), lastAttemptCorrect: !!r.correct });
    }
    const items = [];
    const rows = mistakes.submittedBy(studentId);
    for (const row of rows) {
      const {questions, answers} = row;
      questions.forEach((q, i) => {
        if (answers[i] === solution(q)) return;
        items.push({ assignmentId: row.id, questionNumber: i + 1, title: row.title, createdAt: row.createdAt, submittedAt: row.submittedAt,
          expression: formatExpression(q), practiceKind: addSubPracticeKind(q), originalAnswer: answers[i] ?? null, originalStatus: answers[i] == null || answers[i] === '' ? 'missing' : 'wrong',
          ...(progress.get(`${row.id}:${i + 1}`) ?? { attemptCount: 0, firstCorrectAttempt: null, lastAttemptCorrect: null }) });
      });
    }
    return items;
  }
  function submitCorrection(studentId, assignmentId, questionNumber, input, now = clock()) {
    const source = mistakeSource(studentId, assignmentId, questionNumber), max = source.category === 'mixed-100' ? 100 : 20;
    if (!Number.isInteger(input.answer) || input.answer < 0 || input.answer > max) fail('invalid', `订正答案请填写 0–${max} 的整数`);
    if (typeof input.requestId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(input.requestId)) fail('invalid', '订正请求标识无效，请重新打开订正');
    const explanation = explainQuestion(source.question);
    let created = false, attemptNumber;
    tx(() => {
      const existing = mistakes.attemptByRequest(studentId,input.requestId);
      if (existing) {
        if (existing.assignmentId !== assignmentId || existing.questionNumber !== questionNumber || existing.answer !== input.answer) fail('conflict', '这次订正已记录，请开始新一次订正');
        attemptNumber = existing.attemptNumber;
      } else {
        attemptNumber = mistakes.nextAttemptNumber({studentId,assignmentId,questionNumber});
        mistakes.insertAttempt({studentId,assignmentId,questionNumber,attemptNumber,requestId:input.requestId,answer:input.answer,correct:input.answer===explanation.correctAnswer,createdAt:new Date(now).toISOString()});
        created = true;
      }
    });
    const attempts = correctionHistory(studentId, assignmentId, questionNumber);
    return { created, result: { ...correctionQuestion(studentId, assignmentId, questionNumber), ...explanation, attempt: attempts.find(a => a.attemptNumber === attemptNumber), attempts } };
  }

  function startPractice(studentId, assignmentId, questionNumber, requestId) {
    const source = mistakeSource(studentId, assignmentId, questionNumber);
    if (!addSubPracticeKind(source.question)) fail('invalid', '同类再练目前支持 20 以内的一步加减法');
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(requestId)) fail('invalid', '再练请求标识无效');
    const key = {studentId, assignmentId, questionNumber};
    if (!mistakes.hasCorrectAttempt(key)) {
      fail('conflict', '请先把原题订正正确，再练同类题');
    }
    return tx(() => {
      const existing = mistakes.practiceByRequest(studentId,requestId);
      let id = existing?.id;
      if (existing) {
        if (existing.assignmentId !== assignmentId || existing.questionNumber !== questionNumber) fail('conflict', '该请求已用于另一道练习');
      } else {
        const history = mistakes.priorPracticeQuestions(key);
        const question = similarAddSubQuestion(source.question, history);
        id = mistakes.insertPractice({...key,requestId,question});
      }
      return { practiceId: id, created: !existing };
    });
  }

  function practiceQuestion(studentId, assignmentId, questionNumber, practiceId, input) {
    const row = mistakes.practiceFor({studentId,assignmentId,questionNumber},practiceId);
    if (!row) fail('missing', '同类练习不存在');
    const {question} = row;
    if (input !== undefined) {
      if (!Number.isInteger(input.answer) || input.answer < 0 || input.answer > 20) fail('invalid', '练习答案请填写 0–20 的整数');
      const written = mistakes.writePracticeAnswer(practiceId,input.answer);
      if (!written) fail('conflict', '这道练习已作答，请刷新查看结果');
      row.answer = input.answer;
    }
    const view = { assignmentId, questionNumber, practiceId, title: row.title, practiceKind: addSubPracticeKind(question), expression: formatExpression(question), answerMax: 20 };
    if (row.answer !== null) view.feedback = { attempt: { answer: row.answer, correct: row.answer === solution(question) }, ...explainQuestion(question) };
    return view;
  }
  function requireSource(session,{assignmentId,questionNumber}) {
    requireRole(session.user,'student');
    return mistakeSource(session.user.id,assignmentId,questionNumber);
  }
  function list(session) { requireRole(session.user,'student'); return mistakeBook(session.user.id); }
  function forSource(fn, checkSession = false) {
    return (session,key,...args) => {
      requireSource(session,key);
      if (checkSession) auth.recheck(session);
      return fn(session.user.id,key.assignmentId,key.questionNumber,...args);
    };
  }
  return { requireSource, list, question:forSource(correctionQuestion), attempts:forSource(correctionHistory),
    original:forSource((sid,id) => access.studentView(access.load(id),sid)),
    submitCorrection:forSource(submitCorrection,true), startPractice:forSource(startPractice,true),
    getPractice:forSource(practiceQuestion,true), answerPractice:forSource((sid,id,n,pid,answer)=>practiceQuestion(sid,id,n,pid,{answer}),true) };
}

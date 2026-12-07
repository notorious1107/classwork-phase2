import { safeUser, requireStudent } from '../domain/validation.mjs';
import { solution } from '../domain/expressions.mjs';
import { historyFilters, matchesTopic, submissionStatus } from '../domain/records.mjs';
import { analyticsFilters, analyticsSelection, aggregatePractice } from '../domain/analytics.mjs';
import { calendarMonth, beijingDateKey } from '../domain/calendar.mjs';
import { fail, requireRole, classFilter } from '../domain/validation.mjs';
import { submissionWindow } from '../domain/work.mjs';
import { gradeWorkbook } from '../adapters/grade-workbook.mjs';

export function createReportsService({ reports, classes, access, clock, auth, accounts, assignments, submissions, remediation }) {
  function reportForPaper(a, classId = null) {
    if (classId !== null && !a.classIds.includes(classId)) fail('missing', '这份作业未发布给该班级');
    const now = clock();
    const students = reports.listReportStudents(a.id, classId).map(s => ({ ...s, ...submissionWindow(a, s.startedAt, now) }));
    const submitted = students.filter(s => s.submittedAt);
    return { ...a, reportClassId: classId, isClosed: a.dueAt !== null && now >= Date.parse(a.dueAt),
      ...(a.timeLimitMinutes || a.dueAt ? { serverNow: new Date(now).toISOString() } : {}),
      students, total: students.length, submitted: submitted.length,
      pending: students.length - submitted.length,
      average: submitted.length ? Math.round(submitted.reduce((sum, s) => sum + s.score, 0) / submitted.length * 10) / 10 : null };
  }

  function getReport(session, id, query = {}) {
    const paper = access.load(id);
    requireRole(session.user, 'teacher');
    return reportForPaper(paper, classFilter(classes, query));
  }
  async function exportGrades(session, id, query = {}) {
    requireRole(session.user, 'teacher');
    const classId = classFilter(classes, query);
    if (classId === null) fail('invalid', '请选择要导出的班级');
    const file = await gradeWorkbook(reportForPaper(access.load(id), classId));
    auth.recheck(session);
    return file;
  }
  function reviewFor(a, pupil, classId) {
    const s = submissions.get(a.id,pupil.id);
    const answers = s?.answers ?? Array(a.questionCount).fill(null);
    return { ...a, reviewClassId: classId, student: safeUser(pupil), status: submissionStatus(s),
      savedAt: s?.savedAt ?? null, submittedAt: s?.submittedAt ?? null, score: s?.submittedAt ? s.score : null,
      answers, results: a.questions.map((q, i) => {
        const correctAnswer = solution(q);
        return { correctAnswer, correct: s?.submittedAt ? answers[i] === correctAnswer : null, missing: s?.submittedAt ? answers[i] == null || answers[i] === '' : null };
      }) };
  }
  function selectedClass(session,query) {
    requireRole(session.user,'teacher');
    const cid = classFilter(classes,query);
    if (cid === null) fail('invalid','请先选择班级');
    return cid;
  }
  function review(session,id,sid,query) {
    const cid = selectedClass(session,query), a = access.load(id), pupil = requireStudent(accounts,sid);
    if (assignments.rosterEntry(id,sid)?.classId !== cid) fail('missing','该学生不在本班这份作业的成绩名单中');
    return reviewFor(a,pupil,cid);
  }
  function currentPupil(sid,cid) {
    const pupil = requireStudent(accounts,sid);
    if ((pupil.classId ?? 1) !== cid) fail('missing','该学生不在当前班级');
    return pupil;
  }
  function historyReview(session,sid,id,query) {
    const cid = selectedClass(session,query), pupil = currentPupil(sid,cid), paper = access.load(id);
    const entry = assignments.rosterEntry(id,sid);
    if (!entry) fail('missing','该学生没有这份作业的练习记录');
    return reviewFor(paper,pupil,entry.classId);
  }
  function history(session,sid,query) {
    const classId = selectedClass(session,query), pupil = currentPupil(sid,classId);
    const filters = historyFilters(query), rows = reports.historyRows(sid,filters.from,filters.to);
    const assignments = [];
    for (const a of rows) {
      if (!matchesTopic(a, filters.topic)) continue;
      assignments.push({ id: a.id, title: a.title, createdAt: a.createdAt, dueAt: a.dueAt, category: a.category,
        questionCount: a.questionCount, knowledgePoints: a.knowledgePoints, knowledgePointNames: a.knowledgePointNames, components: a.components,
        savedAt: a.savedAt, submittedAt: a.submittedAt, score: a.submittedAt ? a.score : null,
        status: submissionStatus(a), reviewClassId: a.reviewClassId, reviewClassName: a.reviewClassName });
    }
    return { classId, student: safeUser(pupil), filters, timeZone: 'Asia/Shanghai', assignments };
  }
  function analytics(session,query) {
    const classId = selectedClass(session,query), filters = analyticsFilters(query,clock()), selection = analyticsSelection(query);
    const papers = reports.papersInRange(classId,filters.from,filters.to).map(paper => ({
      assignment:access.withClasses(paper), students:reports.listReportStudents(paper.id,classId,true)
    }));
    const data = aggregatePractice(papers,selection);
    if (selection) data.selectedQuestion.remedialPreview = remediation.pending(session.user.id,classId,selection.assignmentId,selection.questionNumber);
    return {classId,className:classes.get(classId).name,filters,timeZone:'Asia/Shanghai',...data};
  }
  function calendar(session,query) {
    const classId = selectedClass(session,query), today = beijingDateKey(new Date(clock()).toISOString());
    const month = query.month ?? today.slice(0,7), {days} = calendarMonth(month);
    const grouped = new Map(days.map(date => [date,{date,assignments:[]}]));
    const rows = reports.papersInRange(classId,days[0],days.at(-1));
    for (const row of rows) {
      const a = access.withClasses(row), summary = reportForPaper(a, classId);
      grouped.get(beijingDateKey(a.createdAt)).assignments.push({
        id: a.id, title: a.title, createdAt: a.createdAt, dueAt: a.dueAt,
        category: a.category, questionCount: a.questionCount, components: a.components, difficulty: a.difficulty,
        submitted: summary.submitted, pending: summary.pending, total: summary.total, average: summary.average
      });
    }
    return {classId,className:classes.get(classId).name,month,today,timeZone:'Asia/Shanghai',total:rows.length,days:[...grouped.values()]};
  }
  return { reportForPaper, getReport, exportGrades, review, history, historyReview, calendar, analytics };
}

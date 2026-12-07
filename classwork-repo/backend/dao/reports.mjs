import { decodeAssignment } from './assignments.mjs';

export function createReportsDao(db) {
  return {
    historyRows(sid,from,to) {
      return db.prepare(`SELECT a.*,r.class_id AS reviewClassId,c.name AS reviewClassName,s.saved_at,s.submitted_at,s.score
        FROM assignment_roster r JOIN assignments a ON a.id=r.assignment_id
        LEFT JOIN classes c ON c.id=r.class_id LEFT JOIN submissions s USING(assignment_id,student_id)
        WHERE r.student_id=? AND (?='' OR julianday(a.created_at)>=julianday(?)) AND (?='' OR julianday(a.created_at)<julianday(?)+1)
        ORDER BY julianday(a.created_at) DESC,a.id DESC`).all(sid, from, `${from}T00:00:00+08:00`, to, `${to}T00:00:00+08:00`).map(row => ({ ...decodeAssignment(row),
          reviewClassId: row.reviewClassId, reviewClassName: row.reviewClassName,
          savedAt: row.saved_at, submittedAt: row.submitted_at, score: row.score }));
    },
    papersInRange(classId,from,to) {
      return db.prepare(`SELECT a.* FROM assignments a JOIN assignment_classes ac ON ac.assignment_id=a.id
        WHERE ac.class_id=? AND (?='' OR julianday(a.created_at)>=julianday(?))
        AND (?='' OR julianday(a.created_at)<julianday(?)+1)
        ORDER BY julianday(a.created_at) DESC,a.id DESC`).all(classId, from, `${from}T00:00:00+08:00`, to, `${to}T00:00:00+08:00`).map(decodeAssignment);
    },
    listReportStudents(assignmentId, classId = null, includeAnswers = false) {
      return db.prepare(`SELECT u.id,u.username,u.name,s.submitted_at,s.saved_at,s.score,s.answers,t.started_at
        FROM assignment_roster r JOIN users u ON u.id=r.student_id
        LEFT JOIN submissions s USING(assignment_id,student_id)
        LEFT JOIN assignment_starts t USING(assignment_id,student_id)
        WHERE r.assignment_id=? AND (? IS NULL OR r.class_id=?) ORDER BY u.id`)
        .all(assignmentId, classId, classId).map(s => ({
          id: s.id, username: s.username, name: s.name, startedAt: s.started_at,
          submittedAt: s.submitted_at ?? null, savedAt: s.saved_at ?? null, score: s.score ?? null,
          ...(includeAnswers ? { answers: s.answers ? JSON.parse(s.answers) : [] } : {})
        }));
    }
  };
}

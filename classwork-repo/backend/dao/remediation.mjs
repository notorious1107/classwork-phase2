import { formatExpression } from '../domain/expressions.mjs';

function previewView(row) {
  return { previewId: row.token, studentIds: JSON.parse(row.student_ids), expressions: JSON.parse(row.questions).map(q => formatExpression(q)) };
}

export function createRemediationDao(db) {
  function pending(teacherId, classId, assignmentId, questionNumber) {
    const row = db.prepare(`SELECT * FROM remedial_previews WHERE teacher_id=? AND class_id=? AND source_assignment_id=?
      AND question_number=? AND published_id IS NULL`).get(teacherId, classId, assignmentId, questionNumber);
    return row ? previewView(row) : null;
  }
  function replacePending({token,teacherId,classId,assignmentId,questionNumber,studentIds,questions}) {
    const row = db.prepare(`INSERT INTO remedial_previews(token,teacher_id,class_id,source_assignment_id,question_number,student_ids,questions)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(teacher_id,class_id,source_assignment_id,question_number) WHERE published_id IS NULL
      DO UPDATE SET token=excluded.token,student_ids=excluded.student_ids,questions=excluded.questions RETURNING *`)
      .get(token, teacherId, classId, assignmentId, questionNumber, JSON.stringify(studentIds), JSON.stringify(questions));
    return previewView(row);
  }
  function byToken(teacherId,token) {
    const row = db.prepare('SELECT * FROM remedial_previews WHERE token=? AND teacher_id=?').get(token, teacherId);
    if (!row) return null;
    return { token: row.token, teacherId: row.teacher_id, classId: row.class_id, sourceAssignmentId: row.source_assignment_id,
      questionNumber: row.question_number, studentIds: JSON.parse(row.student_ids), questions: JSON.parse(row.questions), publishedId: row.published_id };
  }
  function markPublished(token,id) { db.prepare('UPDATE remedial_previews SET published_id=? WHERE token=?').run(id,token); }
  return { pending, replacePending, byToken, markPublished };
}

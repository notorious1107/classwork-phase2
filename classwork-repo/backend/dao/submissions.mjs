export function createSubmissionsDao(db) {
  return {
    startOnce(id,sid,stamp) {
      return db.prepare('INSERT OR IGNORE INTO assignment_starts(assignment_id,student_id,started_at) VALUES(?,?,?)').run(id,sid,stamp).changes;
    },
    saveIfCurrentRevision({assignmentId,studentId,answers,savedAt,submittedAt,score,expectedRevision}) {
      return db.prepare(`INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score,draft_revision)
  VALUES(?,?,?,?,?,?,1) ON CONFLICT(assignment_id,student_id) DO UPDATE SET
  answers=excluded.answers,saved_at=excluded.saved_at,submitted_at=excluded.submitted_at,score=excluded.score,draft_revision=COALESCE(submissions.draft_revision,0)+1
  WHERE submissions.submitted_at IS NULL AND (? IS NULL OR COALESCE(submissions.draft_revision,0)=?)`)
        .run(assignmentId,studentId,JSON.stringify(answers),savedAt,submittedAt,score,expectedRevision,expectedRevision).changes;
    },
    get(id, sid) {
      const row = db.prepare('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?').get(id, sid);
      if (!row) return null;
      return { assignmentId: row.assignment_id, studentId: row.student_id, answers: JSON.parse(row.answers),
        savedAt: row.saved_at, submittedAt: row.submitted_at, score: row.score, draftRevision: row.draft_revision ?? 0 };
    },
    startOf(id,sid) { return db.prepare('SELECT started_at FROM assignment_starts WHERE assignment_id=? AND student_id=?').get(id,sid)?.started_at ?? null; }
  };
}

export function samplePaper(count = 10) {
  const questions = Array.from({ length: count }, (_, i) => ({ a: i % 10, op: '+', b: 1 }));
  const answers = Array.from({ length: count }, (_, i) => i % 10 + 1);
  return { questions, answers };
}

export function insertFixturePaper(db, { title, classIds = [1], questions = samplePaper().questions,
  category = 'add-sub-20', difficulty = 'basic', grade = null, knowledgePoints = [], dueAt = null,
  timeLimitMinutes = null, createdAt = '2026-11-18T04:00:00Z', questionCategories = questions.map(() => category) }) {
  const row = db.prepare(`INSERT INTO assignments(title,questions,created_at,category,due_at,time_limit_minutes,
    question_count,difficulty,mixed_grade,knowledge_points,selected_categories,question_categories) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(title, JSON.stringify(questions), createdAt, category, dueAt, timeLimitMinutes, questions.length,
      difficulty, grade, JSON.stringify(knowledgePoints), JSON.stringify([...new Set(questionCategories)]), JSON.stringify(questionCategories));
  const id = Number(row.lastInsertRowid);
  for (const classId of classIds) db.prepare('INSERT INTO assignment_classes VALUES (?,?)').run(id, classId);
  return id;
}

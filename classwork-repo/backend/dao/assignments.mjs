import { formatExpression, inferCategory, questionCategoriesFor } from '../domain/expressions.mjs';
import { practiceOptions } from '../domain/questions.mjs';

export function decodeAssignment(row) {
  const questions = JSON.parse(row.questions);
  const category = row.category ?? inferCategory(questions);
  const questionCategories = questionCategoriesFor(row, questions), selectedCategories = row.selected_categories ? JSON.parse(row.selected_categories) : category === 'composite' ? [...new Set(questionCategories)] : [category];
  const answerMaxes = questionCategories.map(c => c === 'mixed-100' ? 100 : 20);
  return {
    id: row.id, title: row.title, createdAt: row.created_at, category, questionCount: questions.length, dueAt: row.due_at ?? null,
    timeLimitMinutes: row.time_limit_minutes ?? null,
    difficulty: row.difficulty ?? null, grade: row.mixed_grade ?? null, knowledgePoints: row.knowledge_points ? JSON.parse(row.knowledge_points) : [],
    knowledgePointNames: row.knowledge_points ? JSON.parse(row.knowledge_points).map(id => practiceOptions.topics.find(t => t.id === id)?.name ?? id) : [],
    selectedCategories, questionCategories, components: selectedCategories.map(category => ({ category, count: questionCategories.filter(c => c === category).length })),
    answerMax: Math.max(...answerMaxes), answerMaxes,
    questions, expressions: questions.map(q => formatExpression(q))
  };
}

export function createAssignmentsDao(db) {
  return {
    listNewest() { return db.prepare('SELECT * FROM assignments ORDER BY id DESC').all().map(decodeAssignment); },
    rosterEntry(id,sid) { return db.prepare('SELECT class_id AS classId FROM assignment_roster WHERE assignment_id=? AND student_id=?').get(id,sid) ?? null; },
    isLegacyRecipient(id,sid) { return !!db.prepare('SELECT 1 FROM legacy_assignment_students WHERE assignment_id=? AND student_id=?').get(id,sid); },
    insertPaper(options, paper, createdAt, remediation = null) {
      const result = db.prepare(`INSERT INTO assignments(title,questions,created_at,category,due_at,time_limit_minutes,question_count,difficulty,mixed_grade,knowledge_points,selected_categories,question_categories)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(options.title, JSON.stringify(paper.questions), createdAt, options.category, options.dueAt ?? null, options.timeLimitMinutes ?? null,
          paper.questions.length, options.difficulty, options.grade, options.knowledgePoints.length ? JSON.stringify(options.knowledgePoints) : null,
          JSON.stringify(options.selectedCategories), JSON.stringify(paper.questionCategories));
      const id = Number(result.lastInsertRowid);
      if (remediation) db.prepare('INSERT INTO remedial_assignments VALUES(?,?,?)').run(id, remediation.assignmentId, remediation.questionNumber);
      for (const classId of options.classIds) db.prepare('INSERT INTO assignment_classes(assignment_id,class_id) VALUES(?,?)').run(id, classId);
      if (remediation) {
        const enroll = db.prepare('INSERT INTO assignment_roster(assignment_id,student_id,class_id) VALUES(?,?,?)');
        for (const studentId of remediation.studentIds) enroll.run(id, studentId, remediation.classId);
      }
      return id;
    },
    hasAny() { return !!db.prepare('SELECT id FROM assignments LIMIT 1').get(); },
    get(id) { const row = db.prepare('SELECT * FROM assignments WHERE id=?').get(id); return row ? decodeAssignment(row) : null; },
    classesOf(id) {
      return db.prepare('SELECT c.id,c.name FROM classes c JOIN assignment_classes ac ON ac.class_id=c.id WHERE ac.assignment_id=? ORDER BY c.id').all(id);
    },
    sourceOf(id) {
      return db.prepare('SELECT source_assignment_id AS assignmentId,question_number AS questionNumber FROM remedial_assignments WHERE assignment_id=?').get(id) ?? null;
    }
  };
}

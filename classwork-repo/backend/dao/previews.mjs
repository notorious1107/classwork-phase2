import { ident, columns } from '../db/preview-schema.mjs';

export function createPreviewsDao(db) {
  const parse = value => value ? JSON.parse(value) : null;
  function get(teacherId) {
    const c = columns(db);
    const row = db.prepare(`SELECT * FROM assignment_previews WHERE ${ident(c.teacher)}=?`).get(teacherId);
    if (!row) return null;
    return {
      previewId: String(row[c.id] ?? row.id ?? `legacy-${teacherId}`),
      config: parse(row[c.config]), questions: parse(row[c.questions]),
      createdAt: row[c.created] ?? null, publishedAssignmentId: row[c.published] ?? null,
      legacy: {
        title: row.title, category: row.category, difficulty: row.difficulty, grade: row.mixed_grade,
        selectedCategories: parse(row.selected_categories), questionCategories: parse(row.question_categories),
        knowledgePoints: parse(row.knowledge_points), classIds: parse(row.class_ids),
        dueAt: row.due_at, timeLimitMinutes: row.time_limit_minutes
      }
    };
  }
  function put(teacherId, previewId, settings, paper, createdAt) {
    const c = columns(db), names = new Set(c.fields.map(f => f.name));
    const config = JSON.stringify({ ...settings, questionCategories: paper.questionCategories, generationVersion: 1 });
    const values = { [c.teacher]: teacherId, [c.id]: previewId, [c.config]: config, [c.questions]: JSON.stringify(paper.questions), [c.created]: createdAt, [c.published]: null };
    const compatible = { title: settings.title, category: settings.category, difficulty: settings.difficulty, question_count: settings.questionCount,
      mixed_grade: settings.grade, knowledge_points: settings.knowledgePoints.length ? JSON.stringify(settings.knowledgePoints) : null,
      class_ids: JSON.stringify(settings.classIds), selected_categories: JSON.stringify(settings.selectedCategories), question_categories: JSON.stringify(paper.questionCategories),
      due_at: settings.dueAt, time_limit_minutes: settings.timeLimitMinutes, updated_at: createdAt };
    for (const [key, value] of Object.entries(compatible)) if (names.has(key)) values[key] = value;
    // Some old schemas have a text primary key as well as a separate preview token.
    if (names.has('id') && !/INT/i.test(c.fields.find(f => f.name === 'id').type)) values.id = previewId;
    const keys = Object.keys(values);
    if (get(teacherId)) {
      const updated = keys.filter(k => k !== c.teacher);
      db.prepare(`UPDATE assignment_previews SET ${updated.map(k => `${ident(k)}=?`).join(',')} WHERE ${ident(c.teacher)}=?`).run(...updated.map(k => values[k]), teacherId);
    } else db.prepare(`INSERT INTO assignment_previews(${keys.map(ident).join(',')}) VALUES(${keys.map(() => '?').join(',')})`).run(...keys.map(k => values[k]));
  }
  function markPublished(teacherId, assignmentId) {
    const c = columns(db);
    db.prepare(`UPDATE assignment_previews SET ${ident(c.published)}=? WHERE ${ident(c.teacher)}=?`).run(assignmentId, teacherId);
  }
  return { get, put, markPublished };
}

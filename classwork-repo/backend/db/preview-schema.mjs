import { runInTransaction } from './transaction.mjs';

export const ident = value => `"${value.replaceAll('"', '""')}"`;
const info = db => db.prepare('PRAGMA table_info(assignment_previews)').all();
export function columns(db) {
  const fields = info(db), names = new Set(fields.map(f => f.name));
  const pick = candidates => candidates.find(c => names.has(c));
  return { fields, teacher: pick(['teacher_id', 'user_id']), id: pick(['preview_id', 'preview_token', 'token', 'preview_key']) ?? fields.find(f => f.name === 'id' && !/INT/i.test(f.type))?.name,
    config: pick(['config', 'settings', 'payload', 'settings_json', 'config_json']), questions: pick(['questions', 'questions_json']),
    created: pick(['created_at', 'generated_at']), published: pick(['published_assignment_id', 'assignment_id', 'last_published_assignment_id']) };
}
export function initializePreviews(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS assignment_previews (
    teacher_id INTEGER PRIMARY KEY REFERENCES users(id), preview_id TEXT NOT NULL UNIQUE, config TEXT NOT NULL,
    questions TEXT NOT NULL, created_at TEXT NOT NULL, published_assignment_id INTEGER REFERENCES assignments(id)
  )`);
  runInTransaction(db, () => {
    const c = columns(db);
    for (const [key, name, type] of [['id', 'preview_id', 'TEXT'], ['config', 'config', 'TEXT'], ['created', 'created_at', 'TEXT'], ['published', 'published_assignment_id', 'INTEGER']]) {
      if (!c[key]) db.exec(`ALTER TABLE assignment_previews ADD COLUMN ${name} ${type}`);
    }
    if (!c.teacher || !c.questions) throw new Error('旧预览表缺少教师或题目字段');
  });
}

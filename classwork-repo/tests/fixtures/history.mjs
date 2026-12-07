import { withClasswork } from '../support/site.mjs';
import { DatabaseSync } from 'node:sqlite';

const q = (a, op, b) => ({ a, op, b });
export const historyAssignments = [
  {
    id: 11, category: 'add-sub-20', title: '练习甲',
    questions: [q(2, '+', 3), q(7, '-', 5), q(4, '+', 9), q(8, '-', 8), q(1, '+', 19),
      q(19, '-', 4), q(0, '+', 5), q(10, '-', 3), q(9, '+', 7), q(14, '-', 8)],
    key: [5, 2, 13, 0, 20, 15, 5, 7, 16, 6]
  },
  {
    id: 22, category: 'mul-div-20', title: '练习乙',
    questions: [q(2, '×', 1), q(18, '÷', 3), q(4, '*', 4), q(20, '/', 5), q(0, '×', 8),
      q(12, '÷', 2), q(3, '*', 5), q(9, '/', 9), q(5, '×', 4), q(0, '÷', 6)],
    key: [2, 6, 16, 4, 0, 6, 15, 1, 20, 0]
  },
  {
    id: 33, category: 'mixed-100', title: '练习丙',
    questions: [q(q(3, '*', 8), '+', 3), q(18, '-', q(7, '-', 2)), q(24, '/', q(12, '/', 3)),
      q(q(q(3, '×', 2), '+', 5), '-', 2), q(q(6, '+', 3), '×', 4), q(10, '*', 10),
      q(8, '-', q(5, '+', 3)), q(8, '÷', q(4, '*', 2)), q(60, '/', q(5, '-', 2)), q(2, '+', 2)],
    key: [27, 13, 6, 9, 36, 100, 0, 1, 20, 4]
  }
];
export const historyDraft = [null, 13, ...Array(8).fill(null)];
export const teacherPassword = 'FixtureTeacher42';
export const studentPassword = 'FixtureStudent42';

export function snapshot(db) {
  return {
    users: db.prepare('SELECT * FROM users ORDER BY id').all().map(u => { u.class_id ??= u.role === 'student' ? 1 : null; return u; }),
    assignments: db.prepare('SELECT * FROM assignments ORDER BY id').all().map(a => {
      for (const name of ['time_limit_minutes', 'question_count', 'difficulty', 'mixed_grade', 'knowledge_points', 'selected_categories', 'question_categories']) a[name] ??= null;
      return a;
    }),
    submissions: db.prepare('SELECT * FROM submissions ORDER BY assignment_id, student_id').all().map(s => ({ ...s, draft_revision: s.draft_revision ?? 0 }))
  };
}

// Build and close a synthetic class before the application opens it.
export async function createHistoryClass(path) {
  // Keep the historical schema independent of the current application's migrations.
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE users (
        id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL, password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('teacher','student'))
      );
      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
      );
      CREATE TABLE assignments (
        id INTEGER PRIMARY KEY, title TEXT NOT NULL, questions TEXT NOT NULL, created_at TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'add-sub-20', due_at TEXT, difficulty TEXT, question_count INTEGER
      );
      CREATE TABLE submissions (
        assignment_id INTEGER NOT NULL REFERENCES assignments(id), student_id INTEGER NOT NULL REFERENCES users(id),
        answers TEXT NOT NULL, saved_at TEXT NOT NULL, submitted_at TEXT, score INTEGER,
        PRIMARY KEY(assignment_id, student_id)
      );
    `);
    db.prepare("INSERT INTO users(username,name,password_hash,role) VALUES('teacher','数学老师',?,'teacher')")
      .run('0123456789abcdef0123456789abcdef:e80fc394a837e5a5b6f9e1141fb34a9f73d618e14bf65e9e32a6e9e4b3d913877bf733fba01eff8f0d4179a67571b6ec78027edd4fabc80d68391572757fe7d0');
    const insertUser = db.prepare("INSERT INTO users(id, username, name, password_hash, role) VALUES(?,?,?,?, 'student')");
    for (const id of [2, 3, 4]) {
      insertUser.run(id, `pupil${id}`, `同学${id}`, '0123456789abcdef0123456789abcdef:b05f7b73318c02690861813f8627c70337380642377e01d1e5fd826161d20f15ecfa82d254bb1cb359172552c3ce5bb92e3abf81c2d57b63a8d8839df8edd364');
    }
    const insertAssignment = db.prepare('INSERT INTO assignments(id,title,questions,created_at,category,difficulty,question_count) VALUES(?,?,?,?,?,?,?)');
    const insertAnswers = db.prepare('INSERT INTO submissions(assignment_id,student_id,answers,saved_at,submitted_at,score) VALUES(?,?,?,?,?,?)');
    const stamp = '2026-10-01T04:00:00.000Z';
    for (const [index, a] of historyAssignments.entries()) {
      insertAssignment.run(a.id, a.title, JSON.stringify(a.questions), stamp, a.category, ['basic', 'advanced', null][index], 10);
      for (const id of [2, 3]) {
        const missed = index + id - 2;
        const answers = a.key.map((v, i) => i < missed ? 0 : v);
        insertAnswers.run(a.id, id, JSON.stringify(answers), stamp, stamp, 100 - 10 * missed);
      }
    }
    insertAnswers.run(33, 4, JSON.stringify(historyDraft), stamp, null, null);
    return snapshot(db);
  } finally { db.close(); }
}

export async function createRevisionClass(path) {
  await createHistoryClass(path); const db = new DatabaseSync(path);
  try { db.exec('ALTER TABLE submissions ADD COLUMN draft_revision INTEGER DEFAULT 0'); db.prepare('UPDATE submissions SET draft_revision=17 WHERE assignment_id=33 AND student_id=4').run(); }
  finally { db.close(); }
}

export const withRecords = (run, seed) => withClasswork(ctx => run({ ...ctx, db: ctx.db() }), seed);

export function snapshotColumns(db, tableSpecs) {
  const ident = name => '"' + name.replaceAll('"','""') + '"';
  return Object.fromEntries(tableSpecs.map(({table,columns,key}) => [
    table, db.prepare('SELECT '+columns.map(ident).join(',')+' FROM '+ident(table)+' ORDER BY '+key.map(ident).join(',')).all()
  ]));
}

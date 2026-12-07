import { initializeAssignmentRoster } from './roster-schema.mjs';
import { initializePreviews } from './preview-schema.mjs';
import { runInTransaction } from './transaction.mjs';

function upgradeCorrectionAttempts(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(correction_attempts)').all().map(row => row.name));
  if (columns.has('request_id')) {
    db.exec(`ALTER TABLE correction_attempts RENAME COLUMN request_id TO request_key;
      ALTER TABLE correction_attempts RENAME COLUMN submitted_at TO created_at;`);
  }
  if (!columns.has('attempt_number')) {
    db.exec(`ALTER TABLE correction_attempts ADD COLUMN attempt_number INTEGER NOT NULL DEFAULT 1 CHECK(attempt_number >= 1);
      WITH numbered AS (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY student_id, assignment_id, question_number ORDER BY id) AS n
        FROM correction_attempts
      )
      UPDATE correction_attempts SET attempt_number = numbered.n FROM numbered WHERE correction_attempts.id = numbered.id;
      CREATE UNIQUE INDEX correction_attempts_by_question ON correction_attempts(student_id, assignment_id, question_number, attempt_number);`);
  }
}

export function initializeSchema(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('teacher','student'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS assignments (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL,
      questions TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS submissions (
      assignment_id INTEGER NOT NULL REFERENCES assignments(id),
      student_id INTEGER NOT NULL REFERENCES users(id), answers TEXT NOT NULL,
      saved_at TEXT NOT NULL, submitted_at TEXT, score INTEGER,
      PRIMARY KEY(assignment_id, student_id)
    );
  `);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('submissions') WHERE name='draft_revision'").get()) {
    db.exec('ALTER TABLE submissions ADD COLUMN draft_revision INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('assignments') WHERE name='category'").get()) {
    db.exec('ALTER TABLE assignments ADD COLUMN category TEXT');
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('assignments') WHERE name='due_at'").get()) {
    db.exec('ALTER TABLE assignments ADD COLUMN due_at TEXT');
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('assignments') WHERE name='time_limit_minutes'").get()) {
    db.exec('ALTER TABLE assignments ADD COLUMN time_limit_minutes INTEGER');
  }
  for (const [name, type] of [['question_count', 'INTEGER'], ['difficulty', 'TEXT'], ['mixed_grade', 'INTEGER'], ['knowledge_points', 'TEXT'], ['selected_categories', 'TEXT'], ['question_categories', 'TEXT']]) {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('assignments') WHERE name=?").get(name)) db.exec(`ALTER TABLE assignments ADD COLUMN ${name} ${type}`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS assignment_starts (
    assignment_id INTEGER NOT NULL REFERENCES assignments(id), student_id INTEGER NOT NULL REFERENCES users(id),
    started_at TEXT NOT NULL, PRIMARY KEY(assignment_id,student_id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS correction_attempts (
    id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES users(id), assignment_id INTEGER NOT NULL REFERENCES assignments(id),
    question_number INTEGER NOT NULL CHECK(question_number>=1), attempt_number INTEGER NOT NULL CHECK(attempt_number>=1),
    request_key TEXT NOT NULL, answer INTEGER NOT NULL CHECK(answer>=0), correct INTEGER NOT NULL CHECK(correct IN (0,1)), created_at TEXT NOT NULL,
    UNIQUE(student_id,assignment_id,question_number,attempt_number), UNIQUE(student_id,request_key)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS mistake_practice (
    id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL, assignment_id INTEGER NOT NULL,
    question_number INTEGER NOT NULL, request_key TEXT NOT NULL, question TEXT NOT NULL,
    answer INTEGER CHECK(answer BETWEEN 0 AND 20), UNIQUE(student_id, request_key),
    FOREIGN KEY(assignment_id,student_id) REFERENCES submissions(assignment_id,student_id)
  );
  CREATE INDEX IF NOT EXISTS mistake_practice_source ON mistake_practice(student_id,assignment_id,question_number,id)`);
  runInTransaction(db, () => {
    upgradeCorrectionAttempts(db);
    const migratingClass = !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='assignment_classes'").get();
    db.exec(`CREATE TABLE IF NOT EXISTS classes(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
      INSERT OR IGNORE INTO classes(id,name) VALUES(1,'原班级');`);
    if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='class_id'").get()) db.exec('ALTER TABLE users ADD COLUMN class_id INTEGER REFERENCES classes(id)');
    db.exec(`UPDATE users SET class_id=1 WHERE role='student' AND class_id IS NULL;
      CREATE TABLE IF NOT EXISTS assignment_classes(
        assignment_id INTEGER NOT NULL REFERENCES assignments(id), class_id INTEGER NOT NULL REFERENCES classes(id), PRIMARY KEY(assignment_id,class_id)
      );
      CREATE TABLE IF NOT EXISTS legacy_assignment_students(
        assignment_id INTEGER NOT NULL REFERENCES assignments(id), student_id INTEGER NOT NULL REFERENCES users(id), PRIMARY KEY(assignment_id,student_id)
      );`);
    if (migratingClass) db.exec(`INSERT INTO assignment_classes SELECT id,1 FROM assignments;
      INSERT INTO legacy_assignment_students SELECT a.id,u.id FROM assignments a CROSS JOIN users u WHERE u.role='student';`);
    initializeAssignmentRoster(db);
  });
  initializePreviews(db);
}

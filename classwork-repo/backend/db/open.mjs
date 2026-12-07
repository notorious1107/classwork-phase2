import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { hashPassword } from '../adapters/passwords.mjs';
import { initializeSchema } from './schema.mjs';

export async function openStore(path, teacherPassword = 'Teacher123!') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    initializeSchema(db);
    if (!db.prepare("SELECT id FROM users WHERE role='teacher'").get()) {
      db.prepare('INSERT INTO users(username,name,password_hash,role) VALUES(?,?,?,?)')
        .run('teacher', '数学老师', await hashPassword(teacherPassword), 'teacher');
    }
    return db;
  } catch (error) { db.close(); throw error; }
}

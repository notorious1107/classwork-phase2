export function createClassesDao(db) {
  return {
    get(id) { return db.prepare('SELECT id,name FROM classes WHERE id=?').get(id) ?? null; },
    list() { return db.prepare('SELECT id,name FROM classes ORDER BY id').all(); },
    insert(name) { return Number(db.prepare('INSERT INTO classes(name) VALUES(?)').run(name).lastInsertRowid); },
    rename(id,name) { return db.prepare('UPDATE classes SET name=? WHERE id=?').run(name,id).changes; }
  };
}

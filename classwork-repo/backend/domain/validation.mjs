export function fault(kind, message, details) {
  return Object.assign(new Error(message), { kind, details });
}

export function fail(kind, message, details) {
  throw fault(kind, message, details);
}

export function textField(value, label, min, max) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
    fail('invalid', `${label}需为 ${min}–${max} 个字符`);
  }
  return value.trim();
}

export function requireRole(user, role) {
  if (user.role !== role) fail('forbidden', '当前账号无权执行此操作');
}

export function validClassId(classes, value) {
  if (!Number.isInteger(value) || !classes.get(value)) fail('invalid', '请选择有效班级');
  return value;
}
export function classFilter(classes, query) {
  return query.classId === undefined ? null : validClassId(classes, Number(query.classId));
}

export const safeUser = u => ({ id: u.id, username: u.username, name: u.name, role: u.role, classId: u.role === 'student' ? u.classId ?? 1 : null });

export function requireStudent(accounts, id) {
  const pupil = accounts.byId(id);
  if (pupil?.role !== 'student') fail('missing','学生不存在');
  return pupil;
}

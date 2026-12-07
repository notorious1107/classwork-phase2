import { fail, textField, requireRole, validClassId, classFilter } from '../domain/validation.mjs';
import { hashPassword } from '../adapters/passwords.mjs';
import { parseRoster } from '../adapters/roster-file.mjs';

export function createRosterService({ accounts, classes, tx }) {
  const teacher = session => requireRole(session.user,'teacher');
  function requireClass(session,id) { teacher(session); return validClassId(classes,id); }
  function writeClass(session,id,value) {
    teacher(session);
    const name = textField(value,'班级名称',1,30);
    try {
      if (id === null) id = classes.insert(name);
      else classes.rename(requireClass(session,id),name);
      return {id,name};
    } catch (e) { if (e.message.includes('UNIQUE')) fail('conflict','班级名称已存在'); throw e; }
  }
  async function createStudent(session,input) {
    teacher(session);
    const username = textField(input.username, '账号', 3, 32);
    if (!/^[a-zA-Z0-9_-]+$/.test(username)) fail('invalid', '账号仅支持字母、数字、下划线和短横线');
    const name = textField(input.name, '姓名', 1, 30);
    const password = textField(input.password, '密码', 8, 128);
    const classId = validClassId(classes,input.classId === undefined ? 1 : input.classId);
    const hash = await hashPassword(password);
    try { return {id:accounts.insertStudent({username,name,passwordHash:hash,classId}),username,name,classId}; }
    catch (e) { if (e.message.includes('UNIQUE')) fail('conflict','账号已存在，请更换账号'); throw e; }
  }
  async function importStudents(session,input) {
    const classId = requireClass(session,input.classId);
    if (typeof input.content !== 'string' || !input.content.length) fail('invalid', '文件内容无效，请重新选择名单文件');
    const content = Buffer.from(input.content, 'base64');
    if (content.toString('base64') !== input.content) fail('invalid', '文件内容无效，请重新选择名单文件');
    const entries = await parseRoster(input.format, content);
    const candidates = [];
    const duplicate = '账号已存在，保留原姓名、密码和班级';
    for (const row of entries) {
      if (row.username && accounts.byUsername(row.username)) row.errors.push(duplicate);
      if (!row.errors.length) candidates.push({row,hash:await hashPassword(row.username)});
    }
    const students = tx(() => {
      const added = [];
      for (const {row,hash} of candidates) {
        const {username,name} = row, id = accounts.insertStudent({username,name,passwordHash:hash,classId},'skip');
        if (id === null) row.errors.push(duplicate);
        else added.push({id,username,name,classId});
      }
      return added;
    });
    const issues = entries.filter(row=>row.errors.length);
    return {classId,total:entries.length,created:students.length,skipped:issues.length,students,issues};
  }
  return {
    requireClass, createStudent, importStudents,
    listClasses(session) { teacher(session); return classes.list(); },
    createClass: (session,name) => writeClass(session,null,name), renameClass: writeClass,
    listStudents(session,query) { teacher(session); return accounts.listStudents(classFilter(classes,query)); },
    transferStudent(session,sid,classId) {
      if (!accounts.moveStudent(sid,requireClass(session,classId))) fail('missing','学生不存在');
      return {ok:true};
    }
  };
}

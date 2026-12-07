import { createAccountsDao } from '../backend/dao/accounts.mjs';
import { createAssignmentsDao } from '../backend/dao/assignments.mjs';
import { openStore, hashPassword, publishAssignment } from '../backend/store.mjs';
const db = await openStore(process.env.DB_PATH || 'data/classwork.sqlite', process.env.TEACHER_PASSWORD);
const accounts = createAccountsDao(db), assignments = createAssignmentsDao(db);
try {
  for (const [username, name] of [['student01', '小雨'], ['student02', '小明']]) {
    if (!accounts.byUsername(username)) {
      accounts.insertStudent({username,name,passwordHash:await hashPassword('Student123!'),classId:1});
      console.log(`已创建 ${name}：${username} / Student123!`);
    } else console.log(`${username} 已存在，保留原数据与密码。`);
  }
  if (!assignments.hasAny()) {
    publishAssignment(db, '第一份练习 · 20 以内加减');
    console.log('已发布第一份十题练习。');
  }
  console.log('演示数据准备完成，不会覆盖已有账号、作业或成绩。');
} finally { db.close(); }

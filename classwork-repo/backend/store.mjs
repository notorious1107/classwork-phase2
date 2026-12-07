import { createAssignmentsDao } from './dao/assignments.mjs';
import { runInTransaction } from './db/transaction.mjs';
import { paperOptions, generatePaper } from './domain/papers.mjs';

export { hashPassword, verifyPassword } from './adapters/passwords.mjs';

export { openStore } from './db/open.mjs';
export { categories, questionCounts } from './domain/papers.mjs';

export function generateQuestions(category = 'add-sub-20', questionCount = 10, options) {
  return generatePaper(paperOptions({ ...options, category, questionCount })).questions;
}

export function publishAssignment(db, title, {category='add-sub-20', questionCount=10, dueAt=null, timeLimitMinutes=null, classIds=[1], ...input} = {}) {
  const settings = {...paperOptions({...input,category,questionCount}),title,dueAt,timeLimitMinutes,classIds};
  const paper = generatePaper(settings);
  return runInTransaction(db,() => insertAssignment(db,settings,paper));
}
export function insertAssignment(db,settings,paper,createdAt = new Date().toISOString(),remediation = null) {
  return createAssignmentsDao(db).insertPaper(settings,paper,createdAt,remediation);
}
export { solution, formatExpression, questionCategoriesFor, inferCategory } from './domain/expressions.mjs';

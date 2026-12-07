import { randomBytes } from 'node:crypto';
import { textField, fail, requireRole, validClassId, classFilter } from '../domain/validation.mjs';
import { paperOptions, generatePaper } from '../domain/papers.mjs';
import { practiceOptions } from '../domain/questions.mjs';
import { formatExpression, inferCategory } from '../domain/expressions.mjs';
import { validateDueAt } from '../domain/calendar.mjs';

export function createAssignmentsService({ assignments, access, classes, previews, reports, tx, clock }) {
  function validateSettings(input, now = clock()) {
    const title = textField(input.title, '作业名称', 1, 60);
    const classIds = input.classIds === undefined ? [1] : input.classIds;
    if (!Array.isArray(classIds) || !classIds.length || new Set(classIds).size !== classIds.length) fail('invalid', '请选择至少一个班级，不能重复');
    classIds.forEach(id => validClassId(classes,id));
    const dueAt = validateDueAt(input.dueAt, now), timeLimitMinutes = input.timeLimitMinutes ?? null;
    if (timeLimitMinutes !== null && (!Number.isInteger(timeLimitMinutes) || timeLimitMinutes < 1 || timeLimitMinutes > 1440)) fail('invalid', '个人限时请填写 1–1440 的整数分钟，或留空');
    return { ...paperOptions(input), title, classIds, dueAt, timeLimitMinutes };
  }
  function readPreview(teacherId) {
    const stored = previews.get(teacherId);
    if (!stored) return null;
    const {legacy, questions} = stored, payload = stored.config ?? {};
    const raw = payload.settings ?? payload.config ?? payload;
    const settings = { ...paperOptions({ ...raw, category: raw.category ?? legacy.category ?? inferCategory(questions), questionCount: questions.length,
      selectedCategories: raw.selectedCategories ?? legacy.selectedCategories, difficulty: raw.difficulty ?? legacy.difficulty ?? 'basic',
      grade: raw.grade ?? legacy.grade ?? undefined, knowledgePoints: raw.knowledgePoints ?? legacy.knowledgePoints ?? undefined }),
      title: raw.title ?? legacy.title ?? '历史预览练习', classIds: raw.classIds ?? legacy.classIds ?? [1],
      dueAt: raw.dueAt ?? legacy.dueAt ?? null, timeLimitMinutes: raw.timeLimitMinutes ?? legacy.timeLimitMinutes ?? null };
    const questionCategories = raw.questionCategories ?? legacy.questionCategories ?? questions.map(q => settings.category === 'composite' ? inferCategory([q]) : settings.category);
    const components = settings.selectedCategories.map(category => ({ category, count: questionCategories.filter(c => c === category).length }));
    return { previewId: stored.previewId, createdAt: stored.createdAt, publishedAssignmentId: stored.publishedAssignmentId, usesCurrentRules: raw.generationVersion === 1, settings,
      questions, questionCategories, components, expressions: questions.map(q => formatExpression(q)) };
  }
  function createPreview(session,input) {
    requireRole(session.user,'teacher');
    const teacherId = session.user.id, settings = validateSettings(input), now = clock();
    let paper = generatePaper(settings);
    const previous = previews.get(teacherId), oldQuestions = previous ? JSON.stringify(previous.questions) : '';
    for (let retry = 0; JSON.stringify(paper.questions) === oldQuestions && retry < 5; retry++) paper = generatePaper(settings);
    if (JSON.stringify(paper.questions) === oldQuestions) throw new Error('暂时无法换出新卷，请重试');
    const previewId = randomBytes(18).toString('hex');
    tx(() => previews.put(teacherId,previewId,settings,paper,new Date(now).toISOString()));
    return readPreview(teacherId);
  }
  function publishPreview(session,previewId) {
    requireRole(session.user,'teacher');
    const teacherId = session.user.id, now = clock();
    const result = tx(() => {
      const stored = previews.get(teacherId);
      if (!stored || stored.previewId !== previewId) fail('conflict','预览已更新或不存在，请重新预览后发布');
      if (stored.publishedAssignmentId !== null) return {id:stored.publishedAssignmentId,created:false};
      const preview = readPreview(teacherId), settings = validateSettings(preview.settings,now);
      const id = assignments.insertPaper(settings,preview,new Date(now).toISOString());
      previews.markPublished(teacherId,id);
      return {id,created:true};
    });
    return {created:result.created,report:reports.reportForPaper(access.load(result.id))};
  }
  function publishDirect(session,input) {
    requireRole(session.user,'teacher');
    const settings = validateSettings(input), paper = generatePaper(settings);
    const id = tx(()=>assignments.insertPaper(settings,paper,new Date().toISOString()));
    return reports.reportForPaper(access.load(id));
  }
  function list(session, query = {}) {
    const user = session.user, all = assignments.listNewest().map(access.withClasses);
    if (user.role === 'teacher') {
      const cid = classFilter(classes,query);
      return all.filter(a => cid === null || a.classIds.includes(cid)).map(a => reports.reportForPaper(a,cid));
    }
    const now = clock(), serverNow = new Date(now).toISOString();
    return all.filter(a=>access.canRead(user,a)).map(a=>({...access.studentView(a,user.id,now),serverNow}));
  }
  function get(session,id,query = {}) {
    const a = access.load(id), user = session.user;
    if (user.role === 'teacher') return reports.reportForPaper(a,classFilter(classes,query));
    if (!access.canRead(user,a)) fail('missing','作业不存在');
    return access.studentView(a,user.id);
  }
  function options(session) { requireRole(session.user,'teacher'); return practiceOptions; }
  function currentPreview(session) { requireRole(session.user,'teacher'); return readPreview(session.user.id); }
  function requireFamilyAccess(session,id) {
    const paper = access.load(id);
    if (session.user.role === 'student' && !access.canWork(session.user,paper)) fail('missing','作业不存在');
  }
  return { requireFamilyAccess, options, currentPreview, createPreview, publishPreview, publishDirect, list, get };
}

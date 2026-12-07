import { requireRole, safeUser, fail } from '../domain/validation.mjs';
import { validateAnswers, scoreAnswers } from '../domain/work.mjs';

export function createWorkService({ auth, accounts, access, submissions, clock }) {
  function requireAccess(user,paper) {
    if (user.role === 'student' && !access.canWork(user,paper)) fail('missing','作业不存在');
  }
  function preflight(session,id,action) {
    const a = access.load(id), user = session.user;
    requireAccess(user,a);
    requireRole(user,'student');
    if (action !== 'start') {
      const view = access.studentView(a,user.id);
      if (view.submittedAt) {
        if (action === 'submit') return {kind:'completed',view};
        fail('conflict','作业已提交，不能再修改答案');
      }
    }
    return {kind:'continue'};
  }
  function current(session,id) {
    auth.recheck(session);
    const a = access.load(id), user = safeUser(accounts.byId(session.user.id));
    requireAccess(user,a);
    requireRole(user,'student');
    return a;
  }
  function start(session,id) {
    const a = current(session,id), sid = session.user.id, view = access.studentView(a,sid);
    if (view.startedAt || view.submittedAt) return view;
    const now = clock();
    if (a.dueAt !== null && now >= Date.parse(a.dueAt)) fail('conflict','作业已截止，不能开始作答');
    submissions.startOnce(id,sid,new Date(now).toISOString());
    return access.studentView(a,sid);
  }
  function write(session,id,input,action) {
    const a = current(session,id), user = session.user;
    const latest = access.studentView(a, user.id);
    if (latest.submittedAt) {
      if (action === 'submit') return latest;
      fail('conflict', '作业已提交，不能再修改答案');
    }
    if (a.timeLimitMinutes && !latest.startedAt) fail('invalid', '请先点击开始作答');
    const answers = validateAnswers(input.answers, a, action, input.allowIncomplete === true);
    if (input.draftRevision !== undefined && (!Number.isSafeInteger(input.draftRevision) || input.draftRevision < 0)) fail('invalid', '草稿版本无效，请重新打开作业');
    const conflict = () => {
      const current = access.studentView(a,user.id);
      fail('conflict','草稿已在其他窗口更新。已保留本页答案，请选择载入已保存草稿，或确认保留本页答案后再保存。',
        {code:'DRAFT_CONFLICT',draftRevision:current.draftRevision,answers:current.answers});
    };
    let revision = input.draftRevision ?? null;
    if (revision !== null && revision !== latest.draftRevision) {
      // A lost save response can safely be retried when the stored answers are identical.
      if (JSON.stringify(answers) !== JSON.stringify(latest.answers)) return conflict();
      if (action === 'draft') return latest;
      revision = latest.draftRevision;
    }
    const score = action === 'submit' ? scoreAnswers(a.questions,answers) : null;
    const stamp = clock();
    if (action === 'submit' && latest.effectiveDueAt !== null && stamp >= Date.parse(latest.effectiveDueAt)) {
      fail('conflict', '作业已截止或个人时间已用完，不能再提交；仍可保存草稿，老师处计为未交');
    }
    const savedAt = new Date(stamp).toISOString();
    const changed = submissions.saveIfCurrentRevision({assignmentId:id,studentId:user.id,answers,savedAt,
      submittedAt:action === 'submit' ? savedAt : null, score, expectedRevision:revision});
    if (!changed) {
      const current = access.studentView(a,user.id);
      if (!current.submittedAt) conflict();
      if (action === 'draft') fail('conflict','作业已提交，不能再修改答案');
    }
    return access.studentView(a,user.id);
  }
  const saveDraft = (session,id,input) => write(session,id,input,'draft');
  const submit = (session,id,input) => write(session,id,input,'submit');
  return { preflight, start, saveDraft, submit };
}

import { esc, pageTitle } from '../ui.mjs';
import { paperSummary } from '../paper-summary.mjs';
import { beijingDate as date, effectiveTime as dueTime, deadlineText as deadline, createOverview } from '../deadline.mjs';

export function createStudentHomePage(ctx, route) {
  const {state, session, api:{json:api}} = ctx;
  const {Date} = ctx.win;
  const {closed, assignmentNow, badge} = ctx.time;

  const overview = createOverview(ctx,studentHome);
  function studentCard(a, now) {
    const personal = a.deadlineSource === 'personal';
    const cutoff = personal ? `个人截止：${date(a.effectiveDueAt)}（北京时间）` : deadline(a);
    let action = a.savedAt || a.startedAt ? '继续作答' : '开始作答';
    if (closed(a, now)) action = a.timeLimitMinutes && !a.startedAt ? '查看作业' : '查看草稿';
    const progress = a.savedAt ? `已保存 ${a.answers.filter(v => v !== null).length}/${a.questionCount} 题` : a.timeLimitMinutes && !a.startedAt && !closed(a, now) ? '开始作答后计时' : '';
    return `<a class="assignment-card student-card" href="#/assignment/${a.id}">
      <div class="card-top">${badge(a, now)}<span class="muted small">${date(a.createdAt)}</span></div>
      <h3>${esc(a.title)}</h3><p class="muted">${paperSummary(a)} · 满分 100 分<br>${cutoff}</p>
      <div class="student-card-bottom">${a.submittedAt
        ? `<strong class="result-score">${a.score}<small> 分</small></strong><span>查看批改 →</span>`
        : `<span>${progress}</span><strong>${action} →</strong>`}</div></a>`;
  }
  function studentHome() {
    const assignments = state.assignments, now = assignmentNow(assignments[0] ?? {});
    const open = [], overdue = [], submitted = [];
    for (const a of assignments) {
      if (a.submittedAt) submitted.push(a);
      else if (closed(a, now)) overdue.push(a);
      else open.push(a);
    }
    open.sort((a, b) => dueTime(a) - dueTime(b) || Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id);
    overview.setExpiry(open.length ? dueTime(open[0]) : Infinity);
    const groups = [['可提交', open], ['已截止未交', overdue], ['已提交', submitted]];
    const summary = assignments.length ? `${open.length} 份可提交 · ${overdue.length} 份已截止未交 · ${submitted.length} 份已提交` : '老师发布作业后，就会出现在这里。';
    const title = pageTitle('我的作业本', `${esc(session.user.name)}，今天也加油！`, summary);
    if (!assignments.length) return title + '<section class="student-grid"><div class="empty panel"><span class="empty-symbol">＋ −</span><h2>作业本还是空的</h2><p>稍后再来看看吧。</p><button class="button secondary" data-action="refresh">刷新作业</button></div></section>';
    return title + groups.filter(([, papers]) => papers.length).map(([label, papers]) => `
      <section class="work-group" aria-label="${label}"><h2>${label} <small>${papers.length} 份</small></h2>
      <div class="student-grid">${papers.map(a => studentCard(a, now)).join('')}</div></section>`).join('');
  }
  async function loadPage() {
    const assignments = await api('/assignments');
    state.assignments = assignments;
  }
  return {
    load: loadPage,
    render: () => '<div id="student-home">'+studentHome()+'</div>',
    tick: overview.tick,
    poll: overview.refresh,
  };
}

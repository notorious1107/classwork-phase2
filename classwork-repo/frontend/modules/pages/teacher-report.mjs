import { esc, pageTitle } from '../ui.mjs';
import { paperSummary } from '../paper-summary.mjs';
import { beijingDate as date, effectiveTime as dueTime, deadlineText as deadline, createOverview } from '../deadline.mjs';

export function createReportPage(ctx, route) {
  const {state, teacher, toast, api:{json:api, raw:apiResponse}} = ctx;
  const {document, Date, URL} = ctx.win;
  const {classPicker} = ctx.ui;
  const {routeParams, reviewHref, calendarHref} = ctx.navigation;
  const {closed, assignmentNow, badge} = ctx.time;
  const {assignmentId, params} = route;
  const setTimeout = (fn,delay) => ctx.win.setTimeout(fn,delay);

  const downloads = new Map();
  const overview = createOverview(ctx,() => reportProgress(state.assignment));
  function reportView(a) {
    const actions = '<div class="actions report-actions"><button type="button" class="button" data-action="export-grades">导出 Excel 成绩表</button><button class="button secondary" data-action="refresh">刷新成绩 ↻</button></div>';
    return `<a class="back-link" href="${state.calendarBack ?? '#/'}">← ${state.calendarBack ? '返回练习月历' : '返回班级作业'}</a>${classPicker(a.classes)}${pageTitle('作业成绩', esc(a.title), `${paperSummary(a)} · 满分 100 分 · ${date(a.createdAt)} 发布 · ${deadline(a)}`, actions)}
      <div id="report-progress">${reportProgress(a)}</div><details class="panel questions-details"><summary>查看本次题目（${a.questionCount} 题）</summary><div class="question-preview">${a.expressions.map((expression, i) => `<span>${i + 1}.　${esc(expression)} = ?</span>`).join('')}</div></details>`;
  }
  async function exportGrades(button) {
    const { id, reportClassId } = state.assignment;
    button.disabled = true;
    try {
      const response = await apiResponse(`/assignments/${id}/report.xlsx?classId=${reportClassId}`);
      const blob = await response.blob();
      if (!ctx.isCurrent() || !button.isConnected) return;
      const filename = response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const link = document.createElement('a');
      link.download = filename ? decodeURIComponent(filename) : '作业成绩.xlsx';
      link.href = URL.createObjectURL(blob);
      document.body.append(link);
      link.click(); link.remove();
      const url = link.href;
      const timer = setTimeout(() => { URL.revokeObjectURL(url); downloads.delete(url); },1000);
      downloads.set(url,timer);
    } catch (e) { if (button.isConnected) toast(e.message, true); }
    finally { button.disabled = false; }
  }
  function reportProgress(a) {
    const now = assignmentNow(a);
    overview.setExpiry(a.students.reduce((next, student) =>
      student.submittedAt || closed(student, now) ? next : Math.min(next, dueTime(student)), Infinity));
    return `<div class="report-stats"><div><span>已交人数</span><strong>${a.submitted}<small> / ${a.total} 人</small></strong></div><div><span>未交人数</span><strong>${a.pending}<small> 人</small></strong></div><div><span>班级平均分</span><strong>${a.average ?? '—'}<small>${a.average === null ? ' 暂无提交' : ' 分'}</small></strong></div></div>
      <section class="panel"><div class="section-heading"><h2>每位同学的进度</h2><span class="muted small">平均分仅计算已提交学生</span></div><div class="table-wrap"><table><thead><tr><th scope="col">学生</th><th scope="col">账号</th><th scope="col">作业状态</th><th scope="col">提交时间</th><th scope="col">成绩 / 100</th></tr></thead><tbody>${a.students.map(s => `<tr><td><a class="student-review-link" href="${esc(reviewHref(a.id, s.id, routeParams().has('calendar') ? { calendar: routeParams().get('calendar') } : {}))}"><span class="avatar">${esc(s.name.slice(0, 1))}</span>${esc(s.name)}<small>查看作答 →</small></a></td><td class="mono">${esc(s.username)}</td><td>${badge(s, now)}</td><td>${date(s.submittedAt)}</td><td class="score-cell">${s.score ?? '—'}</td></tr>`).join('') || '<tr><td colspan="5">还没有学生，请前往学生名单创建账号。</td></tr>'}</tbody></table></div></section>`;
  }
  async function onClick(event, action) {
    if (action === 'export-grades') await exportGrades(event.target.closest('button'));
  }
  async function loadPage() {
    let a = await api(`/assignments/${assignmentId}`);

    if (params.has('classId') && !a.classIds.includes(teacher.classId)) throw new Error('这份作业未发布给该班级');
    if (!a.classIds.includes(teacher.classId)) teacher.classId = a.classIds[0];
    a = await api(`/assignments/${assignmentId}/report?classId=${teacher.classId}`);
    state.assignment = a;
    const from = params.get('calendar');
    if (/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') && Number.isFinite(Date.parse(`${from}T00:00:00Z`)) && new Date(`${from}T00:00:00Z`).toISOString().slice(0, 10) === from) state.calendarBack = calendarHref(from.slice(0, 7), from);
  }
  return {
    load: loadPage,
    render: () => reportView(state.assignment),
    tick: overview.tick,
    poll: overview.refresh,
    dispose: () => { for (const [url,timer] of downloads) { ctx.win.clearTimeout(timer); URL.revokeObjectURL(url); } },
    onClick,
  };
}

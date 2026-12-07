export const beijingDate = value => value ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)) : '—';
export const effectiveTime = a => a.effectiveDueAt || a.dueAt ? Date.parse(a.effectiveDueAt || a.dueAt) : Infinity;
export const deadlineText = a => a.dueAt ? `截止：${beijingDate(a.dueAt)}（北京时间）` : '不限截止时间';
export const closedMessage = '已截止，不能提交。仍可保存草稿，老师处计为未交。';

export const assignmentNow = (work, win) => work.serverNow && work.receivedAt !== undefined
  ? win.Date.parse(work.serverNow) + Math.max(0, win.performance.now() - work.receivedAt)
  : win.Date.now();
export const isClosed = (work, now) => work.isClosed || now >= effectiveTime(work);
export function statusBadge(a, now) {
  if (a.submittedAt) return '<span class="badge done">已批改</span>';
  if (isClosed(a, now)) {
    const reason = a.deadlineSource === 'personal' ? '个人限时已到' : '已截止';
    return `<span class="badge overdue">${reason} · 未交，不能提交</span>`;
  }
  return a.savedAt ? '<span class="badge draft">草稿</span>' : a.startedAt ? '<span class="badge">作答中</span>' : '<span class="badge">待完成</span>';
}

export function createDeadlines(win) {
  const now = work => assignmentNow(work, win);
  return {
    assignmentNow: now,
    closed: (work, stamp = now(work)) => isClosed(work, stamp),
    badge: (work, stamp = now(work)) => statusBadge(work, stamp)
  };
}

export function createOverview({win,state,teacher,api:{json:api},time}, draw) {
  const {document} = win;
  let nextExpiry = Infinity;
  function updateOverviewPanel(panel) {
    const focusedLink = panel.contains(document.activeElement) && document.activeElement.closest('a')?.getAttribute('href');
    panel.innerHTML = draw();
    if (focusedLink) [...panel.querySelectorAll('a')].find(link => link.getAttribute('href') === focusedLink)?.focus({ preventScroll: true });
  }
  function tick() {
    const panel = document.querySelector('#student-home, #report-progress');
    if (panel && time.assignmentNow(state.assignment ?? state.assignments?.[0] ?? {}) >= nextExpiry) updateOverviewPanel(panel);
  }
  async function refreshTimedOverview() {
    const panel = document.querySelector('#student-home, #report-progress');
    if (!panel || document.visibilityState === 'hidden' || panel.dataset.refreshing) return;
    const report = state.assignment, rows = report ? report.students : state.assignments;
    if (!rows.some(row => (report ?? row).timeLimitMinutes && !row.submittedAt && !row.isClosed)) return;
    panel.dataset.refreshing = 'true';
    try {
      const latest = await api(report ? `/assignments/${report.id}/report?classId=${teacher.classId}` : '/assignments');
      if (!panel.isConnected) return;
      const next = report ? latest.students : latest;
      const changed = rows.length !== next.length || next.some((row, i) =>
        ['id', 'startedAt', 'submittedAt', 'savedAt', 'isClosed', 'name'].some(key => row[key] !== rows[i][key]));
      if (report) state.assignment = latest;
      else state.assignments = latest;
      if (changed) updateOverviewPanel(panel);
      else tick();
    } catch {
      // Continue from the last known deadlines until the next successful refresh.
    } finally { delete panel.dataset.refreshing; }
  }
  return {tick,refresh:refreshTimedOverview,setExpiry(value) { nextExpiry = value; }};
}

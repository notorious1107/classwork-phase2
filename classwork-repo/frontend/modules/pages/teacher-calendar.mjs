import { esc, pageTitle } from '../ui.mjs';
import { paperSummary } from '../paper-summary.mjs';
import { beijingDate as date, deadlineText as deadline } from '../deadline.mjs';

export function createCalendarPage(ctx, route) {
  const {state, teacher, load, api:{json:api}} = ctx;
  const {document, location, history, Date, URLSearchParams} = ctx.win;
  const {classPicker} = ctx.ui;
  const {calendarHref} = ctx.navigation;
  const {params} = route;

  function adjacentMonth(month, offset) {
    const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + offset);
    if (d.getUTCFullYear() < 1 || d.getUTCFullYear() > 9999) return null;
    return d.toISOString().slice(0, 7);
  }
  const dayLabel = day => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'long' }).format(new Date(`${day}T12:00:00+08:00`));
  function calendarView(c) {
    const previous = adjacentMonth(c.month, -1), next = adjacentMonth(c.month, 1);
    const offset = (new Date(`${c.month}-01T00:00:00Z`).getUTCDay() + 6) % 7;
    const cells = [...Array(offset).fill(null), ...c.days];
    while (cells.length % 7) cells.push(null);
    const selected = c.days.find(d => d.date === state.calendarDay);
    const rows = Array.from({ length: cells.length / 7 }, (_, week) => `<tr>${cells.slice(week * 7, week * 7 + 7).map(d => d ? `<td><a class="calendar-day ${d.date === state.calendarDay ? 'selected' : ''}" href="${calendarHref(c.month, d.date)}" aria-label="${dayLabel(d.date)}，${d.assignments.length} 份练习${d.date === state.calendarDay ? '，已选' : ''}" ${d.date === state.calendarDay ? 'aria-current="date"' : ''}><span class="calendar-day-top"><time datetime="${d.date}">${Number(d.date.slice(-2))}</time>${d.date === c.today ? '<span class="calendar-today">今</span>' : ''}</span><span class="calendar-day-count">${d.assignments.length ? `${d.assignments.length} 份` : '—'}</span><span class="calendar-titles">${d.assignments.slice(0, 2).map(a => `<span>${esc(a.title)}</span>`).join('')}${d.assignments.length > 2 ? `<span>另 ${d.assignments.length - 2} 份</span>` : ''}</span></a></td>` : '<td class="calendar-blank"></td>').join('')}</tr>`).join('');
    return `${classPicker()}${pageTitle('班级练习簿', '练习月历', '按北京时间的发布日期查看，截止时间单独标注。', '<button class="button secondary" data-action="refresh">刷新月历 ↻</button>')}
      <section class="panel calendar-panel"><div class="calendar-toolbar"><div class="calendar-month-control">${previous ? `<a class="button secondary" aria-label="上个月" href="${calendarHref(previous)}">‹ 上月</a>` : '<span class="button secondary" aria-disabled="true">‹ 上月</span>'}<label><span class="sr-only">查看月份</span><input type="month" name="calendarMonth" min="0001-01" max="9999-12" value="${c.month}" required></label>${next ? `<a class="button secondary" aria-label="下个月" href="${calendarHref(next)}">下月 ›</a>` : '<span class="button secondary" aria-disabled="true">下月 ›</span>'}</div><a class="text-button" href="${calendarHref()}">回到本月</a><span class="calendar-month-total">${Number(c.month.slice(0, 4))} 年 ${Number(c.month.slice(5))} 月 · 共 ${c.total} 份练习</span></div><p class="small muted calendar-hint">点击日期查看当天练习；日期下方是发布份数。</p>
      <table class="month-calendar" aria-label="${c.month} 练习月历"><thead><tr>${['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map(day => `<th scope="col">${day}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></section>
      <section class="calendar-daily" aria-labelledby="calendar-daily-title"><div class="section-heading"><h2 id="calendar-daily-title">${esc(c.className)} · ${dayLabel(selected.date)}</h2><div class="actions"><span class="badge">${selected.assignments.length} 份练习</span><button class="text-button" data-action="calendar-grid">返回月历</button></div></div><div class="calendar-papers">${selected.assignments.map(a => `<a class="assignment-card calendar-paper" data-calendar-assignment="${a.id}" href="#/assignment/${a.id}?classId=${c.classId}&calendar=${selected.date}"><div class="card-top"><span class="eyebrow">${paperSummary(a)}</span><span class="arrow">↗</span></div><h3>${esc(a.title)}</h3><p class="muted">${date(a.createdAt)} 发布（北京时间）<br><span class="calendar-deadline">${deadline(a)}</span></p><div class="card-stats"><div><strong>${a.submitted}<small> / ${a.total}</small></strong><span>本班已交人数</span></div><div><strong>${a.pending}</strong><span>本班未交人数</span></div><div><strong ${a.average === null ? 'class="calendar-no-average"' : ''}>${a.average === null ? '暂无均分' : a.average}</strong><span>本班平均分</span></div></div><span class="calendar-detail-link">查看成绩明细 →</span></a>`).join('') || '<div class="empty panel"><h3>这一天没有发布练习</h3><p>可点击其他日期，或翻月查看。</p></div>'}</div></section>`;
  }
  async function onClick(event, action) {
    if (action === 'calendar-grid') document.querySelector('.calendar-panel')?.scrollIntoView?.({ block: 'start' });
    if (event.target.closest('.calendar-day')?.getAttribute('href') === location.hash) {
      event.preventDefault(); document.querySelector('.calendar-daily')?.scrollIntoView?.({ block: 'start' });
    }
  }
  async function onChange(event) {
    if (event.target.name === 'calendarMonth' && event.target.value) { history.pushState(null, '', calendarHref(event.target.value)); await load(); }
  }
  async function loadPage() {
    const query = new URLSearchParams({ classId: String(teacher.classId) });
    if (params.has('month')) query.set('month', params.get('month'));
    const data = await api(`/calendar?${query}`);

    const day = params.get('day');
    if (day && !data.days.some(d => d.date === day)) throw new Error('所选日期不在当前月份，请重新选择');
    state.calendarData = data;
    state.calendarDay = day || (data.today.startsWith(data.month) ? data.today : data.days.find(d => d.assignments.length)?.date || data.days[0].date);
  }
  return {
    load: loadPage,
    render: () => calendarView(state.calendarData),
    onClick,
    onChange,
  };
}

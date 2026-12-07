import { esc, pageTitle } from '../ui.mjs';
import { recordFilters } from '../navigation.mjs';
import { categoryNames, paperSummary } from '../paper-summary.mjs';
import { beijingDate as date, deadlineText as deadline } from '../deadline.mjs';

export function createRecordsPage(ctx, route) {
  const {state, teacher, load, api:{json:api}} = ctx;
  const {location, history, FormData, URLSearchParams} = ctx.win;
  const {errorAt, classPicker} = ctx.ui;
  const {routeParams, historyHref, reviewHref, reportHref, analyticsHref} = ctx.navigation;
  const {kind, assignmentId, studentId: selectedStudentId, params} = route;

  const recordBadge = a => a.submittedAt ? '<span class="badge done">已交 · 已评分</span>' : `<span class="badge draft">未交、未评分${a.savedAt ? ' · 草稿' : ''}</span>`;
  function historyView(h) {
    const heading = `${classPicker()}<a class="back-link" href="#/students?classId=${teacher.classId}">← 返回学生名单</a>${pageTitle('学生练习记录', h.student ? `${esc(h.student.name)}的练习` : '学生练习记录', h.student ? `学号 / 账号：${esc(h.student.username)} · 按北京时间的发布日期查询。` : '先在当前班级加入学生。', '<button class="button secondary" data-action="refresh">刷新记录 ↻</button>')}`;
    if (!h.student) return `${heading}<section class="empty panel"><h2>本班还没有学生</h2><p>可返回学生名单导入或创建账号，也可切换班级。</p></section>`;
    const f = h.filters;
    return `${heading}<section class="panel history-filters"><label class="history-student">当前学生<select name="historyStudent">${state.students.map(s => `<option value="${s.id}" ${s.id === h.student.id ? 'selected' : ''}>${esc(s.name)} · ${esc(s.username)}</option>`).join('')}</select></label><form id="history-filter-form"><label>开始日期（北京时间）<input type="date" name="from" value="${esc(f.from)}"></label><label>结束日期（北京时间）<input type="date" name="to" value="${esc(f.to)}"></label><label>知识点 / 练习内容<select name="topic"><option value="">全部练习</option><optgroup label="练习题型">${Object.entries(categoryNames).map(([id, name]) => `<option value="${id}" ${f.topic === id ? 'selected' : ''}>${name}</option>`).join('')}</optgroup><optgroup label="混合知识点">${teacher.practiceOptions.topics.map(t => `<option value="${t.id}" ${f.topic === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup></select></label><div class="actions"><button class="button" type="submit">查询记录</button><a class="button secondary" href="${historyHref(h.student.id)}">清空筛选</a></div><p id="history-error" class="form-error" role="alert"></p></form><p class="small muted">起止日期均包含，可留空。旧作业未记录细分知识点时，可按练习题型查询。</p></section><div class="section-heading"><h2>练习记录</h2><span class="badge">共 ${h.assignments.length} 份</span></div><section class="history-list">${h.assignments.map(a => `<a class="history-item" data-history-assignment="${a.id}" href="${esc(reviewHref(a.id, h.student.id, { classId: String(a.reviewClassId ?? h.classId), historyClassId: String(h.classId), ...f }))}"><div><h3>${esc(a.title)}</h3><p>${date(a.createdAt)} 发布（北京时间）</p><span class="small muted">${categoryNames[a.category]} · ${a.questionCount} 题${a.knowledgePointNames.length ? ` · ${esc(a.knowledgePointNames.join('、'))}` : a.category === 'mixed-100' ? ' · 未记录细分知识点' : ''}${a.reviewClassId === null ? ' · 原班级未记录' : a.reviewClassId !== h.classId ? ` · ${esc(a.reviewClassName)}历史作业` : ''}</span></div><div class="history-status">${recordBadge(a)}<small>${a.submittedAt ? `${date(a.submittedAt)} 提交` : a.savedAt ? `${date(a.savedAt)} 保存草稿` : '暂无已保存答案'}</small></div><div class="history-score">${a.score === null ? '<span>未评分</span>' : `<strong>${a.score}</strong><small>/ 100 分</small>`}</div><span class="history-open">查看原卷 →</span></a>`).join('') || '<div class="empty panel"><h3>没有符合条件的练习</h3><p>可调整日期、知识点，或清空筛选查看全部记录。</p></div>'}</section>`;
  }
  function reviewView(a) {
    const params = routeParams(), fromHistory = params.has('historyClassId'), done = !!a.submittedAt;
    const fromAnalytics = params.has('analytics');
    const reviewClassName = teacher.classes.find(c => c.id === a.reviewClassId)?.name ?? '原班级未记录';
    const classReportLink = a.reviewClassId === null ? '' : `<a class="text-button" href="${esc(reportHref(a.id, a.reviewClassId))}">班级成绩表 →</a>`;
    const back = fromAnalytics ? analyticsHref({ filters: recordFilters(params), classId: a.reviewClassId, selection: { assignmentId: a.id, questionNumber: params.get('questionNumber') }, all: params.get('all') === '1' }) : fromHistory ? historyHref(a.student.id, recordFilters(params), Number(params.get('historyClassId'))) : reportHref(a.id, a.reviewClassId);
    return `<a class="back-link" href="${esc(back)}">← 返回${fromAnalytics ? '班级学情' : fromHistory ? '学生练习记录' : '班级成绩表'}</a>${pageTitle('学生原卷', `${esc(a.student.name)}的作答`, `${esc(reviewClassName)} · 学号 / 账号：${esc(a.student.username)}`, '<button class="button secondary" data-action="refresh">刷新原卷 ↻</button>')}<section class="panel review-summary"><h2>${esc(a.title)}</h2><p class="muted">${paperSummary(a)}<br>${date(a.createdAt)} 发布（北京时间） · ${deadline(a)}</p><div class="review-status ${done ? 'graded' : 'ungraded'}"><div><strong>${done ? '已交 · 已评分' : '未交、未评分'}</strong><p>${done ? `${date(a.submittedAt)} 提交 · 答对 ${a.results.filter(r => r.correct).length} / ${a.questionCount} 题` : a.savedAt ? `上次保存于 ${date(a.savedAt)}（北京时间）。以下为已保存的草稿，不含尚未保存的修改。` : '暂无已保存答案。该学生尚未提交，未评分。'}</p></div>${done ? `<div class="review-total"><strong>${a.score}</strong><span>/ 100 分</span></div>` : ''}</div><div class="actions review-links">${classReportLink}<a class="text-button" href="${esc(historyHref(a.student.id, fromHistory ? recordFilters(params) : {}, a.student.classId))}">该生练习记录 →</a></div></section><section class="review-questions" aria-label="逐题作答详情">${a.expressions.map((expression, i) => `<article class="review-question ${done ? a.results[i].correct ? 'correct' : 'incorrect' : 'ungraded'}" data-review-question="${i}"><div class="section-heading"><span class="question-number">第 ${i + 1} 题</span><span class="review-verdict">${done ? a.results[i].missing ? '漏答' : a.results[i].correct ? '✓ 正确' : '✕ 错误' : '未评分'}</span></div><p class="review-expression">${esc(expression)} ＝ ?</p><dl class="review-answers"><div><dt>学生答案</dt><dd class="review-student-answer">${a.answers[i] == null ? `<span class="muted">${done ? '漏答（未填）' : '未填'}</span>` : esc(a.answers[i])}</dd></div><div><dt>正确答案</dt><dd class="review-correct-answer">${a.results[i].correctAnswer}</dd></div></dl></article>`).join('')}</section>`;
  }
  async function onSubmit(event, form) {
    if (form.id === 'history-filter-form' && !state.busy) {
      const filters = Object.fromEntries(new FormData(form));
      if (filters.from && filters.to && filters.from > filters.to) { errorAt('history-error', '开始日期不能晚于结束日期'); return; }
      const href = historyHref(state.historyData.student.id, filters);
      if (location.hash === href) await load(); else location.hash = href;
    }
  }
  async function onChange(event) {
    if (event.target.name === 'historyStudent') location.hash = historyHref(Number(event.target.value), state.historyData.filters);
  }
  async function loadPage() {
    if (kind === 'history') {
      const students = await api(`/students?classId=${teacher.classId}`);

      state.students = students;
      const studentId = selectedStudentId || students[0]?.id;
      const filters = recordFilters(params);
      const data = studentId ? await api(`/students/${studentId}/history?${new URLSearchParams({ classId: String(teacher.classId), ...filters })}`) : { classId: teacher.classId, student: null, filters, assignments: [] };

      state.historyData = data;
      if (!selectedStudentId && studentId) history.replaceState(null, '', historyHref(studentId, data.filters));
    } else {
      if (params.has('historyClassId') && !teacher.classes.some(c => c.id === Number(params.get('historyClassId')))) throw new Error('请选择有效班级');
      const data = params.has('historyClassId')
        ? await api(`/students/${selectedStudentId}/history/${assignmentId}?classId=${Number(params.get('historyClassId'))}`)
        : await api(`/assignments/${assignmentId}/students/${selectedStudentId}?classId=${teacher.classId}`);

      state.reviewData = data;
      if (params.has('calendar')) state.calendarBack = reportHref(data.id);
    }
  }
  return {
    load: loadPage,
    render: () => state.reviewData ? reviewView(state.reviewData) : historyView(state.historyData),
    onSubmit,
    onChange,
  };
}

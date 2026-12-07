import { esc, pageTitle } from '../ui.mjs';
import { beijingDate as date } from '../deadline.mjs';

export function createAnalyticsPage(ctx, route) {
  const {state, teacher, load, toast, api:{json:api}} = ctx;
  const {document, location, history, FormData, URL, URLSearchParams} = ctx.win;
  const {errorAt, classPicker} = ctx.ui;
  const {reviewHref, reportHref, analyticsHref} = ctx.navigation;
  const {params} = route;

  const analyticsCounts = q => `<dl class="analytics-counts"><div><dt>答对</dt><dd>${q.correctCount} 人</dd></div><div><dt>答错</dt><dd>${q.wrongCount} 人</dd></div><div><dt>漏答</dt><dd>${q.missingCount} 人</dd></div><div><dt>未交</dt><dd>${q.unsubmittedCount} 人</dd></div></dl>`;
  const analyticsQuestions = () => state.analyticsData.questions.filter(q => state.analyticsAll || q.errorCount > 0);
  function analyticsQuestionList() {
    const data = state.analyticsData, questions = analyticsQuestions();
    if (!questions.length) return `<div class="empty"><h3>${data.summary.assignmentCount ? '当前范围暂无常错题' : '当前范围没有练习'}</h3><p>${data.summary.submitted ? '已交原答案中没有答错或漏答，可勾选包含全部题目查看。' : '暂无学生提交，可勾选包含全部题目查看未交人数。'}</p></div>`;
    return `<div class="analytics-questions">${questions.map(q => `<a class="analytics-question" href="${esc(analyticsHref({ filters: data.filters, selection: q }))}" data-analytics-question="${q.assignmentId}:${q.questionNumber}"><div class="section-heading"><span class="question-number">第 ${q.questionNumber} 题</span><span class="analytics-error">${q.errorCount ? `${q.errorCount} 人需讲评` : '暂无错漏'}</span></div><p class="analytics-expression">${esc(q.expression)} ＝ ?</p><p class="analytics-source">${esc(q.title)}<br>${date(q.createdAt)} 发布</p>${analyticsCounts(q)}<span class="analytics-open">查看逐人原答案 →</span></a>`).join('')}</div>`;
  }
  function remedialPreviewView(q) {
    const p = q.remedialPreview;
    if (!p) return '';
    const recipients = q.students.filter(s => p.studentIds.includes(s.id)).map(s => `${s.name}（${s.username}）`);
    return `<section class="remedial-preview"><h3>补练预览 · ${p.expressions.length} 题</h3>
      <p>接收学生（${recipients.length} 人）：${esc(recipients.join('、'))}</p>
      <ol class="preview-questions">${p.expressions.map((expr,i) => `<li><span>${i+1}.</span><strong>${esc(expr)} ＝ ?</strong></li>`).join('')}</ol>
      <p id="remedial-stale" class="small" hidden>接收名单已变更，请重新生成预览。</p>
      <button class="button" type="submit" value="publish">确认发布补练</button></section>`;
  }
  function remedialForm(q) {
    const students = q.students.filter(s => s.status === 'wrong' || s.status === 'missing');
    if (!students.length) return '';
    return `<form id="remedial-form"><fieldset><legend>布置同类补练</legend>
      <p>选择接收学生，预览 5 道同类题。</p><div class="remedial-students">${students.map(s =>
        `<label><input type="checkbox" name="recipient" value="${s.id}" ${q.remedialPreview?.studentIds.includes(s.id) ? 'checked' : ''}>
        <span>${esc(s.name)}（${esc(s.username)}） · ${s.status === 'missing' ? '漏答' : '答错'}</span></label>`).join('')}</div>
      <button type="submit" class="button secondary" value="preview" ${q.remedialPreview ? '' : 'disabled'}>生成补练预览</button>
      <div id="remedial-preview">${remedialPreviewView(q)}</div></fieldset><p id="remedial-error" class="form-error" role="alert"></p></form>`;
  }
  const selectedRecipients = form => [...form.querySelectorAll('[name="recipient"]:checked')].map(input => Number(input.value));
  function updateRemedialControls(form) {
    const ids = selectedRecipients(form), preview = state.analyticsData.selectedQuestion.remedialPreview;
    form.querySelector('[value="preview"]').disabled = !ids.length;
    if (preview) {
      const stale = ids.length !== preview.studentIds.length || ids.some(id => !preview.studentIds.includes(id));
      form.querySelector('[value="publish"]').disabled = stale;
      form.querySelector('#remedial-stale').hidden = !stale;
    }
  }
  async function remedialAction(form, publish) {
    if (state.busy) return;
    const q = state.analyticsData.selectedQuestion, classId = teacher.classId, studentIds = selectedRecipients(form);
    updateRemedialControls(form);
    if (!studentIds.length || (publish && !form.querySelector('[value="publish"]:enabled'))) return;
    state.busy = true; form.querySelector('fieldset').disabled = true; errorAt('remedial-error', '');
    try {
      if (publish) {
        const result = await api(`/analytics/remedial-previews/${q.remedialPreview.previewId}/publish`, 'POST', {});
        if (form.isConnected) { toast(`补练已发给 ${studentIds.length} 名学生`); location.hash = reportHref(result.id, classId); }
      } else {
        const preview = await api('/analytics/remedial-previews', 'POST', { classId, assignmentId: q.assignmentId, questionNumber: q.questionNumber, studentIds });
        if (form.isConnected) {
          q.remedialPreview = preview; form.querySelector('#remedial-preview').innerHTML = remedialPreviewView(q);
          form.querySelector('#remedial-preview').scrollIntoView?.({ block: 'nearest' });
        }
      }
    } catch (e) {
      if (form.isConnected) {
        if (publish && [400,409].includes(e.status)) { q.remedialPreview = null; form.querySelector('#remedial-preview').replaceChildren(); }
        errorAt('remedial-error', e.message);
      }
    } finally {
      state.busy = false;
      if (form.isConnected) { form.querySelector('fieldset').disabled = false; updateRemedialControls(form); }
    }
  }
  function analyticsDetail(data) {
    const q = data.selectedQuestion;
    if (!q) return '';
    const statuses = { correct: '答对', wrong: '答错', missing: '漏答', unsubmitted: '未交、未评分' };
    return `<section id="analytics-detail" class="panel analytics-detail" aria-label="逐人原答案"><div class="section-heading"><h2>第 ${q.questionNumber} 题 · 逐人原答案</h2><button class="text-button" data-action="analytics-list">返回题目列表 ↓</button></div><p class="analytics-source">${esc(q.title)} · ${date(q.createdAt)} 发布（北京时间）</p><p class="analytics-expression">${esc(q.expression)} ＝ ${q.correctAnswer}</p>${analyticsCounts(q)}<p class="muted">已交显示首次交卷答案；未交只展示最后保存的草稿，不评对错。</p><div class="table-wrap"><table><thead><tr><th>学生 / 学号</th><th>状态</th><th>当时填写的答案</th><th>时间（北京时间）</th></tr></thead><tbody>${q.students.map(s => `<tr data-analytics-student="${s.id}"><td><a class="student-name" href="${esc(reviewHref(q.assignmentId, s.id, { analytics: '1', ...data.filters, questionNumber: String(q.questionNumber), all: state.analyticsAll ? '1' : '0' }))}">${esc(s.name)}</a><small class="analytics-account">${esc(s.username)}</small></td><td><span class="analytics-status ${s.status}">${statuses[s.status]}</span></td><td>${s.status === 'unsubmitted' ? s.savedAt ? `<span class="small muted">草稿：</span>${s.answer == null || s.answer === '' ? '未填' : esc(s.answer)}` : '未保存答案' : s.status === 'missing' ? '未填' : esc(s.answer)}</td><td>${date(s.submittedAt || s.savedAt)}${!s.submittedAt && s.savedAt ? '<small class="analytics-account">草稿保存</small>' : ''}</td></tr>`).join('')}</tbody></table></div>${remedialForm(q)}</section>`;
  }
  function analyticsView(data) {
    const s = data.summary, range = data.filters;
    return `${pageTitle('备课与讲评', '班级学情', '按北京时间的发布日期查看练习，统计首次交卷情况。', '<button class="button secondary" data-action="refresh">刷新学情 ↻</button>')}<section class="panel analytics-filters">${classPicker()}<form id="analytics-filter-form"><label>发布日期 · 开始<input type="date" name="from" value="${esc(range.from)}"></label><label>发布日期 · 结束<input type="date" name="to" value="${esc(range.to)}"></label><div class="actions"><button class="button" type="submit">查询学情</button><a class="text-button" href="${esc(analyticsHref({ filters: { from: '', to: '' } }))}">清空日期</a></div><p id="analytics-error" class="form-error" role="alert"></p></form></section><div class="analytics-heading"><h2>${esc(data.className)} · 练习概况</h2><span class="muted">${range.from || '最早'} 至 ${range.to || '最新'} · 含起止日</span></div><section class="analytics-summary" aria-label="班级练习概况">${[['练习份数', s.assignmentCount, '份练习'], ['已交份数', s.submitted, '份学生作业'], ['未交份数', s.pending, '份学生作业'], ['整体均分', s.average ?? '暂无均分', s.average === null ? '等待首次提交' : '/ 100 分']].map(([label, value, unit]) => `<div><span>${label}</span><strong>${value}</strong><small>${unit}</small></div>`).join('')}</section><p class="small muted analytics-note">同一学生交两份作业计为两份；整体均分按所有已交原分数逐份计算，草稿不计分。订正不改变这里的统计。</p>${data.assignments.length ? `<details class="panel analytics-assignments"><summary>核对这 ${data.assignments.length} 份练习</summary><div class="table-wrap"><table><thead><tr><th>来源作业</th><th>发布日期（北京时间）</th><th>已交 / 未交</th><th>本班均分</th></tr></thead><tbody>${data.assignments.map(a => `<tr><td><a href="${esc(reportHref(a.assignmentId))}">${esc(a.title)}</a></td><td>${date(a.createdAt)}</td><td>${a.submitted} / ${a.pending}</td><td>${a.average ?? '暂无均分'}</td></tr>`).join('')}</tbody></table></div></details>` : ''}${analyticsDetail(data)}<section id="analytics-list" class="panel analytics-list"><div class="section-heading"><div><h2>常错题 <span id="analytics-question-count" class="badge">${analyticsQuestions().length} 题</span></h2><p class="small muted">按答错与漏答总人数从多到少排列；人数相同时优先错漏率高的题。</p></div><label class="analytics-all"><input name="analyticsAll" type="checkbox" ${state.analyticsAll ? 'checked' : ''}>包含全部题目</label></div><p class="small muted">漏答：已交但该题为空。未交：含草稿与未开始，不算答错或漏答。</p><div id="analytics-question-list">${analyticsQuestionList()}</div></section>`;
  }
  async function onSubmit(event, form) {
    if (form.id === 'remedial-form') await remedialAction(form, event.submitter?.value === 'publish');
    if (form.id === 'analytics-filter-form' && !state.busy) {
      const filters = Object.fromEntries(new FormData(form));
      if (filters.from && filters.to && filters.from > filters.to) { errorAt('analytics-error', '开始日期不能晚于结束日期'); return; }
      const href = analyticsHref({ filters });
      if (location.hash === href) await load(); else location.hash = href;
    }
  }
  async function onClick(event, action) {
    if (action === 'analytics-list') document.querySelector('#analytics-list')?.scrollIntoView?.({ block: 'start' });
    if (event.target.closest('[data-analytics-question]')?.getAttribute('href') === location.hash) { event.preventDefault(); document.querySelector('#analytics-detail')?.scrollIntoView?.({ block: 'start' }); }
  }
  async function onChange(event) {
    if (event.target.name === 'recipient') updateRemedialControls(event.target.form);
    if (event.target.name === 'analyticsAll' && state.analyticsData) {
      state.analyticsAll = event.target.checked;
      history.replaceState(null, '', analyticsHref({ filters: state.analyticsData.filters, selection: state.analyticsData.selectedQuestion }));
      document.querySelector('#analytics-question-count').textContent = `${analyticsQuestions().length} 题`;
      document.querySelector('#analytics-question-list').innerHTML = analyticsQuestionList();
      // Keep original-review links in the selected detail consistent with this display choice.
      document.querySelectorAll('#analytics-detail .student-name').forEach(link => { const url = new URL(link.href); const params = new URLSearchParams(url.hash.split('?')[1]); params.set('all', state.analyticsAll ? '1' : '0'); link.href = `${url.hash.split('?')[0]}?${params}`; });
    }
  }
  async function loadPage() {
    const query = new URLSearchParams({ classId: String(teacher.classId) });
    for (const key of ['from', 'to', 'assignmentId', 'questionNumber']) if (params.has(key)) query.set(key, params.get(key));
    const data = await api(`/analytics?${query}`);

    state.analyticsData = data; state.analyticsAll = params.get('all') === '1';
    history.replaceState(null, '', analyticsHref({ filters: data.filters, selection: data.selectedQuestion }));
  }
  return {
    load: loadPage,
    render: () => analyticsView(state.analyticsData),
    onSubmit,
    onClick,
    onChange,
  };
}

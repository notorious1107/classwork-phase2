import { esc, pageTitle } from '../ui.mjs';
import { categoryNames, practiceCategories, difficultyHint, paperSummary } from '../paper-summary.mjs';
import { beijingDate as date, deadlineText as deadline } from '../deadline.mjs';

export function createPublishPage(ctx, route) {
  const {state, teacher, cache, render, toast, resetPublish, api:{json:api}} = ctx;
  const {document, location, Date} = ctx.win;
  const {errorAt, formAction, classPicker} = ctx.ui;

  const targetFields = () => `<fieldset class="target-fields"><legend>发布给哪些班级</legend>${teacher.classes.map(c => `<label><input type="checkbox" name="classIds" value="${c.id}" ${c.id === teacher.classId ? 'checked' : ''}>${esc(c.name)}</label>`).join('')}</fieldset>`;
  function publishFormState() {
    const form = document.querySelector('#publish-form');
    const value = name => form.elements[name].value;
    const checked = name => [...form.querySelectorAll(`[name="${name}"]:checked`)].map(n => n.value);
    return { title: value('title'), category: value('category'), questionCount: Number(value('questionCount')), difficulty: value('difficulty'),
      selectedCategories: checked('selectedCategories'), classIds: checked('classIds').map(Number), grade: Number(value('grade')),
      knowledgePoints: checked('knowledgePoints'), timeLimitMinutes: value('timeLimitMinutes'), dueAt: value('dueAt') };
  }
  function draftFromPreview(settings) {
    return { title: settings.title, category: settings.category, questionCount: settings.questionCount, difficulty: settings.difficulty,
      selectedCategories: settings.category === 'composite' ? settings.selectedCategories : practiceCategories, classIds: settings.classIds, grade: settings.grade || 3,
      knowledgePoints: settings.knowledgePoints.length ? settings.knowledgePoints : ['precedence', 'parentheses'], timeLimitMinutes: settings.timeLimitMinutes === null ? '' : String(settings.timeLimitMinutes),
      dueAt: settings.dueAt ? new Date(Date.parse(settings.dueAt) + 8 * 60 * 60_000).toISOString().slice(0, 16) : '' };
  }
  function restorePublishForm() {
    const form = document.querySelector('#publish-form'), draft = cache.publishDraft;
    if (!form || !draft) return;
    for (const [name, value] of Object.entries(draft)) {
      if (Array.isArray(value)) { for (const field of form.querySelectorAll(`[name="${name}"]`)) field.checked = value.map(String).includes(field.value); }
      else if (form.elements[name]) form.elements[name].value = String(value);
    }
  }
  function updatePreviewControls() {
    if (!ctx.isCurrent()) return;
    const button = document.querySelector('[data-action="confirm-preview"]'), warning = document.querySelector('#preview-stale');
    if (button) button.disabled = cache.previewStale;
    if (warning) warning.hidden = !cache.previewStale;
  }
  function publishChanged() {
    cache.publishDraft = publishFormState();
    cache.previewStale = !!cache.preview && JSON.stringify(cache.publishDraft) !== cache.previewFingerprint;
    updatePreviewControls();
  }
  async function requestPreview(form) {
    await formAction(form, 'publish-error', async () => {
      const draft = publishFormState(), fingerprint = JSON.stringify(draft); cache.publishDraft = draft;
      const preview = await api('/assignment-previews', 'POST', { ...draft, timeLimitMinutes: draft.timeLimitMinutes ? Number(draft.timeLimitMinutes) : null, dueAt: draft.dueAt ? `${draft.dueAt}+08:00` : null });
      cache.preview = preview; cache.previewFingerprint = fingerprint; cache.previewStale = JSON.stringify(cache.publishDraft) !== fingerprint;
      render(); document.querySelector('#assignment-preview')?.scrollIntoView?.({ block: 'start' });
    });
  }
  async function confirmPreview() {
    if (state.busy || !cache.preview || cache.previewStale) return;
    if (JSON.stringify(publishFormState()) !== cache.previewFingerprint) { cache.previewStale = true; updatePreviewControls(); return; }
    const button = document.querySelector('[data-action="confirm-preview"]');
    const controls = [...document.querySelectorAll('#publish-form input,#publish-form select,#publish-form button')].map(field => [field, field.disabled]);
    state.busy = true; button.disabled = true; controls.forEach(([field]) => { field.disabled = true; }); errorAt('preview-error', '');
    try {
      const a = await api(`/assignment-previews/${encodeURIComponent(cache.preview.previewId)}/publish`, 'POST', {});
      resetPublish(); toast('作业已发布，题目和顺序与最后预览一致。'); location.hash = `#/assignment/${a.id}`;
    } catch (e) { if ([400, 409].includes(e.status)) cache.previewStale = true; errorAt('preview-error', e.message); }
    finally { state.busy = false; controls.forEach(([field, disabled]) => { field.disabled = disabled; }); updatePreviewControls(); }
  }
  function previewView(p) {
    const a = p.settings;
    return `<section class="panel assignment-preview" id="assignment-preview" aria-labelledby="preview-title" data-preview-id="${esc(p.previewId)}"><div class="section-heading"><div><span class="eyebrow">仅教师可见 · 尚未发布</span><h2 id="preview-title">${esc(a.title)} · 整卷预览</h2></div><button class="text-button" data-action="edit-preview">修改设置 ↓</button></div><p class="muted">${paperSummary({ ...a, components: p.components, knowledgePointNames: a.knowledgePoints.map(id => teacher.practiceOptions.topics.find(t => t.id === id)?.name ?? id) })}<br>发布给：${a.classIds.map(id => esc(teacher.classes.find(c => c.id === id)?.name ?? '班级已变更')).join('、')} · ${deadline(a)}</p><div class="preview-counts">${p.components.map(c => `<span class="badge" data-preview-category="${c.category}">${categoryNames[c.category]} ${c.count} 题</span>`).join('')}</div><p class="preview-difficulty">${p.usesCurrentRules ? p.components.map(c => `${categoryNames[c.category]}：${difficultyHint(c.category, a.difficulty)}`).join(' ') : '沿用历史预览原题；新生成卷按当前难度规则出题。'}</p><p id="preview-stale" class="preview-stale" ${cache.previewStale ? '' : 'hidden'}>设置已修改，请更新预览后再确认发布。</p><ol class="preview-questions">${p.expressions.map((expression, i) => `<li><span class="preview-question-number">${i + 1}.</span><span>${esc(expression)} ＝ ?</span><small>${categoryNames[p.questionCategories[i]]}</small></li>`).join('')}</ol><div class="actions preview-actions"><button class="button secondary" data-action="replace-preview">换一套</button><button class="button" data-action="confirm-preview" ${cache.previewStale ? 'disabled' : ''}>确认发布 →</button></div><p id="preview-error" class="form-error" role="alert"></p></section>`;
  }
  function practiceFields() {
    const p = teacher.practiceOptions;
    if (!p) return '';
    return `<fieldset id="practice-fields" class="practice-fields" hidden disabled><legend>混合练习内容</legend><label>年级<select name="grade">${p.grades.map(g => `<option value="${g}" ${g === 3 ? 'selected' : ''}>${g} 年级</option>`).join('')}</select></label><div class="topic-options"><span>勾选本班已学知识点</span>${p.topics.map(t => `<label data-min-grade="${t.minGrade}"><input type="checkbox" name="knowledgePoints" value="${t.id}" ${['precedence', 'parentheses'].includes(t.id) ? 'checked' : ''}>${esc(t.name)}</label>`).join('')}</div><small>年级用于筛选，按本班实际学习进度勾选。混合题基础 2 步、提高 3 步，数字仍在 100 以内。</small></fieldset>`;
  }
  function syncPracticeFields() {
    const fields = document.querySelector('#practice-fields');
    if (!fields) return;
    const category = document.querySelector('[name="category"]').value, composite = document.querySelector('#composite-fields');
    composite.hidden = composite.disabled = category !== 'composite';
    const mixed = category === 'mixed-100' || category === 'composite' && !!composite.querySelector('[value="mixed-100"]:checked');
    document.querySelector('#difficulty-hint').textContent = difficultyHint(category, document.querySelector('[name="difficulty"]').value);
    fields.hidden = fields.disabled = !mixed;
    if (fields.disabled) return;
    const grade = Number(fields.querySelector('[name="grade"]').value);
    for (const label of fields.querySelectorAll('[data-min-grade]')) {
      const unavailable = Number(label.dataset.minGrade) > grade;
      label.hidden = unavailable; label.querySelector('input').disabled = unavailable;
      if (unavailable) label.querySelector('input').checked = false;
    }
    if (!fields.querySelector('input:checked:not(:disabled)')) fields.querySelector('input:not(:disabled)').checked = true;
  }
  function teacherHome() {
    return `${classPicker()}${pageTitle('教师工作台', '每一份练习，都看得见', `${esc(teacher.classes.find(c => c.id === teacher.classId)?.name)} · ${state.students.length} 名学生 · 已发布 ${state.assignments.length} 份作业`, '<button class="button secondary" data-action="refresh">刷新成绩 ↻</button>')}
      ${cache.preview ? previewView(cache.preview) : ''}<div class="teacher-layout"><section><div class="section-heading"><h2>班级作业</h2><span class="muted">最新发布在前</span></div>
      ${state.assignments.length ? `<div class="assignment-list">${state.assignments.map(a => `<a class="assignment-card" href="#/assignment/${a.id}"><div class="card-top"><span class="eyebrow">${paperSummary(a)}</span><span class="arrow">↗</span></div><h3>${esc(a.title)}</h3><p class="muted">发布于 ${date(a.createdAt)}<br>${deadline(a)}</p><div class="card-stats"><div><strong>${a.submitted}<small> / ${a.total}</small></strong><span>已交人数</span></div><div><strong>${a.pending}</strong><span>未交人数</span></div><div><strong>${a.average ?? '—'}</strong><span>平均分</span></div></div></a>`).join('')}</div>` : '<div class="empty"><span class="empty-symbol">＋ −</span><h3>从第一份练习开始</h3><p>选择题型和题量，发布全班的计算练习。</p></div>'}</section>
      <aside class="panel publish-panel"><span class="eyebrow">一份小练习</span><h2>发布新作业</h2><p class="muted">选择题型和接收班级，所选班级完成同一套题，满分 100 分。</p><form id="publish-form"><label>作业名称<input name="title" required maxlength="60" placeholder="例如：周三计算小练习"></label><label>练习题型<select name="category">${Object.entries(categoryNames).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label><fieldset id="composite-fields" class="practice-fields" hidden disabled><legend>综合练习包含</legend>${practiceCategories.map(c => `<label><input type="checkbox" name="selectedCategories" value="${c}" checked>${categoryNames[c]}</label>`).join('')}<small>勾选两类或三类，题量尽量均分；余题按加减、乘除、混合顺序分配。</small></fieldset><label>练习难度<select name="difficulty"><option value="basic">基础</option><option value="advanced">提高</option></select><small id="difficulty-hint"></small></label>${practiceFields()}${targetFields()}<label>题目数量<select name="questionCount">${[10, 20, 50].map(n => `<option value="${n}">${n} 道</option>`).join('')}</select></label><label>每人作答时间（分钟，可选）<input type="number" name="timeLimitMinutes" min="1" max="1440" step="1" placeholder="例如：20"><small>留空则不限制个人时长，点击开始后连续计时。</small></label><label>截止时间（北京时间，可选）<input type="datetime-local" name="dueAt" step="60"><small>留空则不限时；到点停止提交，仍可保存草稿。</small></label><div class="paper-spec"><span>总分<strong>100 分，按答对比例计分</strong></span><span>面向学生<strong>所选班级学生</strong></span></div><p class="form-error" id="publish-error" role="alert"></p><button type="submit" class="button full">生成 / 更新预览</button></form><p class="small muted">发布后，所选班级学生可以开始作答；其他班级看不到这份新作业。</p></aside></div>`;
  }
  async function onSubmit(event, form) {
    if (form.id === 'publish-form') await requestPreview(form);
  }
  async function onClick(event, action) {
    if (action === 'confirm-preview') await confirmPreview();
    if (action === 'replace-preview') { const form = document.querySelector('#publish-form'); if (form.reportValidity()) await requestPreview(form); }
    if (action === 'edit-preview') { document.querySelector('#publish-form')?.scrollIntoView?.({ block: 'start' }); document.querySelector('#publish-form [name="title"]')?.focus(); }
  }
  async function onInput(event) {
    if (event.target.closest('#publish-form')) { syncPracticeFields(); publishChanged(); }
  }
  async function onChange(event) {
    if (event.target.closest('#publish-form')) { syncPracticeFields(); publishChanged(); }
  }
  async function loadPage() {
    const [assignments, students, currentPreview] = await Promise.all([api(`/assignments?classId=${teacher.classId}`), api(`/students?classId=${teacher.classId}`), api('/assignment-previews/current')]);
    state.assignments = assignments; state.students = students;
    const preview = currentPreview?.preview;
    if (preview && preview.publishedAssignmentId === null) {
      const restored = draftFromPreview(preview.settings);
      if (cache.preview?.previewId !== preview.previewId) cache.previewFingerprint = JSON.stringify(restored);
      cache.preview = preview; cache.publishDraft ??= restored; cache.previewStale = JSON.stringify(cache.publishDraft) !== cache.previewFingerprint;
    } else cache.preview = null;
  }
  return {
    load: loadPage,
    render: teacherHome,
    afterRender: () => { restorePublishForm(); syncPracticeFields(); updatePreviewControls(); },
    onSubmit,
    onClick,
    onInput,
    onChange,
  };
}

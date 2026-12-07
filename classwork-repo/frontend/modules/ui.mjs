export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function pageTitle(eyebrow, title, detail, extra = '') {
  return `<div class="page-title"><div><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p class="muted">${detail}</p></div>${extra}</div>`;
}

export function createNotices(win,node) {
  let timer;
  function show(message,error = false) {
    win.clearTimeout(timer); node.textContent = message; node.classList.toggle('error',error); node.hidden = false;
    timer = win.setTimeout(()=>{ node.hidden = true; },error ? 8000 : 4000);
  }
  return {show,dispose:()=>win.clearTimeout(timer)};
}

export function shell(user, route, bodyHtml) {
  const {path, params} = route;
  const inAnalytics = path === '#/analytics' || (route.kind === 'review' && params.has('analytics'));
  const inCalendar = path === '#/calendar' || params.has('calendar');
  const inStudents = path.startsWith('#/students') || (route.kind === 'review' && params.has('historyClassId'));
  const inMistakes = path.startsWith('#/mistakes');
  const inPassword = path === '#/password';
  const header = `<header class="header"><a href="#/" class="brand"><span class="brand-mark">＋</span><span>小小算术<small>班级作业本</small></span></a>
    ${user ? `<nav aria-label="主导航"><a href="#/" ${!inStudents && !inCalendar && !inMistakes && !inAnalytics && !inPassword ? 'aria-current="page"' : ''}>${user.role === 'teacher' ? '作业与成绩' : '我的作业'}</a>${user.role === 'teacher' ? `<a href="#/calendar" ${inCalendar ? 'aria-current="page"' : ''}>练习月历</a><a href="#/analytics" ${inAnalytics ? 'aria-current="page"' : ''}>班级学情</a><a href="#/students" ${inStudents ? 'aria-current="page"' : ''}>学生名单</a>` : `<a href="#/mistakes" ${inMistakes ? 'aria-current="page"' : ''}>我的错题本</a><a href="#/password" ${inPassword ? 'aria-current="page"' : ''}>修改密码</a>`}</nav>
    <div class="user"><span>${esc(user.name)}<small>${user.role === 'teacher' ? '教师' : '学生'} · ${esc(user.username)}</small></span><button class="text-button" data-action="logout">退出</button></div>` : '<span class="header-note">每天练一练，一点点进步。</span>'}</header>`;
  return header + (user ? '<main class="main">' + bodyHtml + '</main>' : bodyHtml) +
    '<footer>小小算术 <span>·</span> 每天进步一点点</footer>';
}

export function classOptions(classes, id) {
  return classes.map(c => `<option value="${c.id}" ${c.id === id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}
export function classPicker(classes, id) {
  return `<label class="class-picker">当前班级<select name="currentClass">${classOptions(classes, id)}</select></label>`;
}
export function errorAt(root, id, message) {
  const node = root.querySelector('#' + id);
  if (node) node.textContent = message;
  return !!node;
}
export async function runForm(form, onData, onError) {
  const buttons = [...form.querySelectorAll('button')];
  buttons.forEach(button => { button.disabled = true; });
  try {
    const data = new form.ownerDocument.defaultView.FormData(form);
    await onData(Object.fromEntries(data));
  } catch (error) { onError(error.message); }
  finally { buttons.forEach(button => { button.disabled = false; }); }
}

export function createUi(win, {state, teacher}, toast, isCurrent) {
  function showError(id, message) {
    if (isCurrent() && !errorAt(win.document, id, message)) toast(message, true);
  }
  async function formAction(form, errorId, action) {
    if (state.busy) return;
    state.busy = true;
    showError(errorId, '');
    try { await runForm(form, action, message => showError(errorId, message)); }
    finally { state.busy = false; }
  }
  return {
    classOptions: (selected = teacher.classId, classes = teacher.classes) => classOptions(classes, selected),
    classPicker: (classes = teacher.classes) => classPicker(classes, teacher.classId),
    errorAt: showError, formAction
  };
}

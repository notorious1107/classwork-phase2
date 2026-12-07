import { esc, pageTitle } from '../ui.mjs';

export function createRosterPage(ctx, route) {
  const {state, teacher, cache, load, toast, api:{json:api}} = ctx;
  const {document, FileReader} = ctx.win;
  const {formAction, classOptions, classPicker} = ctx.ui;
  const {historyHref} = ctx.navigation;

  function studentsView() {
    const currentClass = teacher.classes.find(c => c.id === teacher.classId);
    return `${classPicker()}${pageTitle('班级管理', '把同学们加进来', '创建账号并选择对应班级，将账号密码告知学生。')}
      <div class="class-management panel"><form id="class-form"><label>新班级名称<input name="className" required maxlength="30" placeholder="例如：二班"></label><button class="button" type="submit">创建班级</button></form><form id="rename-class-form"><label>当前班级名称<input name="renameClassName" required maxlength="30" value="${esc(currentClass.name)}"></label><button class="button secondary" type="submit">修改名称</button></form><p id="class-error" class="form-error" role="alert"></p></div>
      ${importPanel()}<p class="small muted">学生转班后，可在原班的作业成绩表查看原卷，也可从新班学生名单打开该生的练习记录。</p><div class="teacher-layout"><section class="panel"><div class="section-heading"><h2>${esc(currentClass.name)} · 学生名单</h2><span id="student-count" class="badge" aria-live="polite">${matchingStudents().length} / ${state.students.length} 人</span></div><div class="roster-search"><label>按姓名或学号搜索<input name="studentSearch" type="search" maxlength="64" autocomplete="off" placeholder="例如：张宁 或 00123" value="${esc(cache.studentQuery)}" aria-controls="student-list"></label><button type="button" class="button secondary" data-action="clear-search">清空搜索</button></div><div id="student-list">${studentsTable(matchingStudents())}</div></section>
      <aside class="panel"><span class="eyebrow">加入班级</span><h2>创建学生账号</h2><form id="student-form"><label>学生姓名<input name="name" required maxlength="30" autocomplete="off" placeholder="例如：小雨"></label><label>所在班级<select name="classId">${classOptions()}</select></label><label>登录账号<input name="username" required minlength="3" maxlength="32" pattern="[a-zA-Z0-9_-]+" autocomplete="off" placeholder="例如：student03"><small>3–32 位字母、数字、下划线或短横线</small></label><label>初始密码<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="至少 8 个字符"><small>请自行记录并告知学生。</small></label><p class="form-error" id="student-error" role="alert"></p><button type="submit" class="button full">创建学生账号</button></form></aside></div>`;
  }
  function matchingStudents() {
    const query = cache.studentQuery.trim().toLowerCase();
    return state.students.filter(s => s.name.toLowerCase().includes(query) || s.username.toLowerCase().includes(query));
  }
  function studentsTable(students) {
    return students.length ? `<div class="table-wrap"><table><thead><tr><th scope="col">姓名</th><th scope="col">学号 / 登录账号</th><th scope="col">所在班级</th><th scope="col">账号操作</th></tr></thead><tbody>${students.map(s => `<tr><td><a class="student-record-link" href="${historyHref(s.id)}"><span class="avatar">${esc(s.name.slice(0, 1))}</span>${esc(s.name)}<small>练习记录 →</small></a></td><td class="mono">${esc(s.username)}</td><td><select data-student-class="${s.id}" aria-label="${esc(s.name)}（${esc(s.username)}）的班级">${classOptions(s.classId)}</select></td><td><a class="reset-password-link" href="#/students/${s.id}/password?classId=${teacher.classId}" aria-label="重设 ${esc(s.name)}（${esc(s.username)}）的密码">重设密码</a></td></tr>`).join('')}</tbody></table></div>` : state.students.length ? '<div class="empty"><h3>没有找到匹配的学生</h3><p>可更换姓名或学号，或清空搜索查看整班名单。</p></div>' : '<div class="empty"><h3>本班还没有学生</h3><p>导入名单、创建账号，或切换班级调整已有学生的归属。</p></div>';
  }
  function updateStudentSearch() {
    const list = document.querySelector('#student-list');
    if (!list) return;
    const students = matchingStudents();
    list.innerHTML = studentsTable(students);
    document.querySelector('#student-count').textContent = `${students.length} / ${state.students.length} 人`;
  }
  function importPanel() {
    const result = cache.importResult;
    return `<section class="panel roster-import"><div class="section-heading"><h2>批量导入到 ${esc(teacher.classes.find(c => c.id === teacher.classId)?.name)}</h2><a class="text-button" href="/student-roster-template.xlsx" download="学生名单样例.xlsx">下载 Excel 样例</a></div><p>上传 .xlsx 或 UTF-8 CSV，第一行是“学号、姓名”两列。Excel 只读取第一个工作表，学号请设为文本，例如 00123。每次最多 500 名学生，文件不超过 512 KB。</p><p>新学生用学号作为账号和初始密码。有问题的行会跳过；文件内重复学号的各行均跳过，已有账号的姓名、密码和班级保持原样。</p><form id="import-form"><label>名单文件<input type="file" name="rosterFile" required accept=".xlsx,.csv"></label><button class="button" type="submit">导入当前班级</button><p id="import-error" class="form-error" role="alert"></p></form>${result ? `<div id="import-result" role="status"><p><strong>已导入 ${result.created} 名，跳过 ${result.skipped} 行。</strong>可在下方当前班级名单核对。</p>${result.issues.length ? `<div class="table-wrap"><table><thead><tr><th>文件行号</th><th>学号</th><th>姓名</th><th>未导入原因</th></tr></thead><tbody>${result.issues.map(issue => `<tr><td>第 ${issue.row} 行</td><td class="mono">${esc(issue.username) || '（空）'}</td><td>${esc(issue.name) || '（空）'}</td><td class="import-reason">${esc(issue.errors.join('；'))}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>` : ''}</section>`;
  }
  function fileBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(new Error('无法读取文件，请重新选择名单'));
      reader.readAsDataURL(file);
    });
  }
  async function onSubmit(event, form) {
    if (form.id === 'student-form') await formAction(form, 'student-error', async data => {
      const student = await api('/students', 'POST', { ...data, classId: Number(data.classId) }); toast(`已创建 ${student.name} 的账号：${student.username}`); await load();
    });
    if (form.id === 'import-form') await formAction(form, 'import-error', async () => {
      const file = form.querySelector('[name="rosterFile"]').files[0];
      if (!file) throw new Error('请先选择名单文件');
      const format = file.name.split('.').at(-1).toLowerCase();
      if (!['xlsx', 'csv'].includes(format)) throw new Error('请上传 .xlsx 或 UTF-8 .csv 文件');
      if (!file.size || file.size > 512 * 1024) throw new Error('名单文件不能为空，且不能超过 512 KB');
      const classId = teacher.classId;
      cache.importResult = await api('/students/import', 'POST', { classId, format, content: await fileBase64(file) });
      cache.studentQuery = '';
      await load();
    });
    if (form.id === 'class-form') await formAction(form, 'class-error', async data => {
      const classroom = await api('/classes', 'POST', { name: data.className }); teacher.classId = classroom.id; cache.importResult = null; toast('班级已创建'); await load();
    });
    if (form.id === 'rename-class-form') await formAction(form, 'class-error', async data => {
      await api(`/classes/${teacher.classId}`, 'PUT', { name: data.renameClassName }); toast('班级名称已更新'); await load();
    });
  }
  async function onClick(event, action) {
    if (action === 'clear-search') {
      cache.studentQuery = ''; document.querySelector('[name="studentSearch"]').value = ''; updateStudentSearch();
    }
  }
  async function onInput(event) {
    if (event.target.name === 'studentSearch') { cache.studentQuery = event.target.value; updateStudentSearch(); }
  }
  async function onChange(event) {
    if (event.target.dataset.studentClass) {
      state.busy = true;
      try { await api(`/students/${event.target.dataset.studentClass}`, 'PUT', { classId: Number(event.target.value) }); toast('学生班级已更新'); await load(); }
      catch (e) { toast(e.message, true); await load(); }
      finally { state.busy = false; }
    }
  }
  async function loadPage() {
    state.students = await api(`/students?classId=${teacher.classId}`);
  }
  return {
    load: loadPage,
    render: studentsView,
    onSubmit,
    onClick,
    onInput,
    onChange,
  };
}

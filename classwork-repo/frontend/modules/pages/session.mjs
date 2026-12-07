import { esc, pageTitle } from '../ui.mjs';

export function createSessionPage(ctx, route) {
  const {state, teacher, session, signedIn, api:{json:api}} = ctx;
  const {document} = ctx.win;
  const {formAction} = ctx.ui;
  const {studentId} = route;

  function passwordView() {
    const pupil = state.passwordStudent, reset = !!pupil, target = pupil ?? session.user;
    return `<a class="back-link" href="${reset ? `#/students?classId=${teacher.classId}` : '#/'}">← 返回${reset ? '本班名单' : '我的作业'}</a>${pageTitle('账号管理', reset ? '重设学生密码' : '修改我的密码', reset ? '请按学号核对学生，再填写新密码。' : '填写原密码，将初始密码换成自己记得住的新密码。')}<section class="panel password-panel"><div class="password-target"><strong>${esc(target.name)}</strong><p>学号 / 账号：<b>${esc(target.username)}</b>${reset ? `<br>班级：${esc(teacher.classes.find(c => c.id === teacher.classId)?.name)}` : ''}</p></div><form id="password-form">${reset ? '' : '<label>原密码<input type="password" name="currentPassword" autocomplete="current-password" required maxlength="128"></label>'}<label>新密码<input type="password" name="newPassword" autocomplete="new-password" minlength="8" maxlength="128" required><small>8–128 个字符，请自行记录。</small></label><label>再输入一次新密码<input type="password" name="confirmPassword" autocomplete="new-password" minlength="8" maxlength="128" required></label><p class="small muted">${reset ? '只重设上述账号的密码。该学生需要用新密码重新登录，请把新密码告知本人。' : '修改成功后本窗口可继续使用，其他窗口需要用新密码重新登录。'}</p><p id="password-error" class="form-error" role="alert"></p><p id="password-success" class="password-success" role="status"></p><button class="button" type="submit">${reset ? '确认重设此人密码' : '确认修改密码'}</button></form></section>`;
  }
  function loginView() {
    return `<main class="login-layout"><section class="login-story"><span class="eyebrow">把计算，练成小本领</span><h1>今天也来<br>算一算<span class="blue">。</span></h1><p>打开自己的作业本，<br>认真思考，再写下答案。</p>
      <div class="math-note" aria-hidden="true"><span>今日小练习</span><div>8 <b>＋</b> 7 <i>＝</i> <strong>?</strong></div><small>加一点思考，多一点收获</small></div></section>
      <section class="login-card"><span class="eyebrow">欢迎回到班级</span><h2>登录作业本</h2><p class="muted">教师和学生使用各自的账号登录。</p><form id="login-form"><label>账号<input name="username" autocomplete="username" required maxlength="32" placeholder="请输入账号"></label><label>密码<input name="password" type="password" autocomplete="current-password" required maxlength="128" placeholder="请输入密码"></label><p class="form-error" id="login-error" role="alert"></p><button class="button full" type="submit">登录 →</button></form><p class="login-help">学生账号由老师创建。<br>如果忘记密码，请联系老师。</p></section></main>`;
  }
  async function onSubmit(event, form) {
    if (form.id === 'password-form') await formAction(form, 'password-error', async data => {
      document.querySelector('#password-success').textContent = '';
      if (data.newPassword !== data.confirmPassword) throw new Error('两次输入的新密码不一致');
      const pupil = state.passwordStudent;
      await api(pupil ? `/students/${pupil.id}/password` : '/me/password', 'PUT', pupil ? { classId: teacher.classId, newPassword: data.newPassword } : { currentPassword: data.currentPassword, newPassword: data.newPassword });
      form.reset();
      document.querySelector('#password-success').textContent = pupil ? `已重设 ${pupil.name}（${pupil.username}）的密码，请告知该学生。` : '密码已修改，请在下次登录时使用新密码。';
    });
    if (form.id === 'login-form') await formAction(form,'login-error',async data => {
      await signedIn(await api('/login','POST',data));
    });
  }
  async function loadPage() {
    if (session.user?.role !== 'teacher') return;
    const students = await api(`/students?classId=${teacher.classId}`);

    const pupil = students.find(s => s.id === studentId);
    if (!pupil) throw new Error('该学生不在当前班级，请返回名单重新选择');
    state.passwordStudent = pupil;
  }
  return {
    load: loadPage,
    render: () => session.user ? passwordView() : loginView(),
    onSubmit,
  };
}

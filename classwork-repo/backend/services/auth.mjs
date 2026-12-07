import { createHash, randomBytes } from 'node:crypto';
import { fail, safeUser, requireRole, textField, validClassId, requireStudent } from '../domain/validation.mjs';
import { hashPassword, verifyPassword } from '../adapters/passwords.mjs';

const digest = token => createHash('sha256').update(token).digest('hex');

export function createAuthService({ accounts, classes, authClock, tx }) {
  const attempts = new Map(), credentialAtLogin = new WeakMap();
  function resolveSession(rawToken, expectedUser) {
    const tokenHash = rawToken && digest(rawToken);
    const account = tokenHash && accounts.userForSession(tokenHash, authClock());
    if (!account) fail('unauthenticated','请先登录');
    if (expectedUser !== undefined && expectedUser !== String(account.id)) fail('unauthenticated','浏览器已切换账号，请重新登录');
    const session = {user:safeUser(account),tokenHash};
    credentialAtLogin.set(session,account.passwordHash);
    return session;
  }
  function recheck(session) {
    if (!accounts.activeSession(session.tokenHash,session.user.id,authClock())) fail('unauthenticated','登录已失效，请重新登录');
  }
  async function login(input, remoteAddress) {
    const username = textField(input.username, '账号', 1, 32);
    const password = textField(input.password, '密码', 1, 128);
    const key = `${remoteAddress}:${username}`;
    const cutoff = authClock();
    for (const [k, value] of attempts) if (value.until <= cutoff) attempts.delete(k);
    const entry = attempts.get(key) ?? { count: 0, until: cutoff + 60_000 };
    if (entry.count >= 10) fail('rateLimited', '尝试次数过多，请 1 分钟后重试');
    const u = accounts.byUsername(username);
    // Use a real hash even for unknown users to avoid a fast username probe.
    const fallback = accounts.teacherHash();
    const valid = await verifyPassword(password, u?.passwordHash ?? fallback);
    if (!u || !valid || accounts.byId(u.id)?.passwordHash !== u.passwordHash) {
      entry.count++; attempts.set(key, entry);
      fail('unauthenticated', '账号或密码不正确');
    }
    attempts.delete(key);
    const rawToken = randomBytes(32).toString('hex');
    tx(() => {
      accounts.pruneExpired(authClock());
      accounts.addSession(digest(rawToken), u.id, authClock()+7*86400_000);
    });
    return { user:safeUser(u), rawToken };
  }
  async function changePassword(session,input) {
    requireRole(session.user,'student');
    const current = textField(input.currentPassword,'原密码',1,128), password = textField(input.newPassword,'新密码',8,128);
    const oldHash = credentialAtLogin.get(session);
    if (!await verifyPassword(current,oldHash)) fail('invalid','原密码不正确');
    const hash = await hashPassword(password);
    return tx(() => {
      recheck(session);
      if (!accounts.changeHashIfMatch(session.user.id,oldHash,hash)) fail('conflict','密码已在其他窗口改变，请重新登录后重试');
      accounts.revokeForUser(session.user.id,session.tokenHash);
      return {ok:true};
    });
  }
  async function resetPassword(session, sid, input) {
    requireRole(session.user,'teacher');
    const cid = validClassId(classes,input.classId), pupil = requireStudent(accounts,sid);
    if ((pupil.classId ?? 1) !== cid) fail('missing','该学生不在当前班级');
    const hash = await hashPassword(textField(input.newPassword,'新密码',8,128));
    return tx(() => {
      recheck(session);
      if (!accounts.resetHashIfClass(sid,cid,hash)) fail('conflict','学生已转班，请刷新当前名单后重试');
      accounts.revokeForUser(sid);
      return {ok:true, student:safeUser(pupil)};
    });
  }
  function logout(session) { accounts.deleteSession(session.tokenHash); return {ok:true}; }
  return { login, resolveSession, recheck, me: session => session.user, changePassword, resetPassword, logout };
}

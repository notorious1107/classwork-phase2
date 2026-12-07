import { readJson, json, cookie } from '../http/transport.mjs';
import { requireRole } from '../domain/validation.mjs';

export function createAuthController(auth) {
  return {
    async login({req}) {
      const {user,rawToken} = await auth.login(await readJson(req), req.socket.remoteAddress);
      return json(user,200,{'Set-Cookie':cookie(rawToken,7*86400)});
    },
    me: ({session}) => json(auth.me(session)),
    logout: ({session}) => json(auth.logout(session),200,{'Set-Cookie':cookie('',0)}),
    async changePassword({session,req}) {
      requireRole(session.user,'student');
      return json(await auth.changePassword(session,await readJson(req)));
    },
    async resetPassword({session,params,req}) {
      requireRole(session.user,'teacher');
      return json(await auth.resetPassword(session,Number(params.sid),await readJson(req)));
    }
  };
}

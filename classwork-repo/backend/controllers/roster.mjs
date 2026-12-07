import { json, readJson } from '../http/transport.mjs';
import { requireRole } from '../domain/validation.mjs';
import { rosterMaxBytes } from '../adapters/roster-file.mjs';

export function createRosterController(service) {
  function input(ctx, limit) {
    requireRole(ctx.session.user,'teacher');
    return readJson(ctx.req,limit);
  }
  return {
    listClasses: ({session}) => json(service.listClasses(session)),
    createClass: async ctx => json(service.createClass(ctx.session,(await input(ctx)).name),201),
    async renameClass(ctx) {
      const id = service.requireClass(ctx.session,Number(ctx.params.cid));
      return json(service.renameClass(ctx.session,id,(await input(ctx)).name));
    },
    listStudents: ({session,query}) => json(service.listStudents(session,query)),
    createStudent: async ctx => json(await service.createStudent(ctx.session,await input(ctx)),201),
    transferStudent: async ctx => json(service.transferStudent(ctx.session,Number(ctx.params.sid),(await input(ctx)).classId)),
    importStudents: async ctx => json(await service.importStudents(ctx.session,await input(ctx,Math.ceil(rosterMaxBytes*4/3)+1024)))
  };
}

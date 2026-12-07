import { readJson, json } from '../http/transport.mjs';
import { requireRole } from '../domain/validation.mjs';

export function createAssignmentsController(service) {
  function input({session,req}) { requireRole(session.user,'teacher'); return readJson(req); }
  return {
    options: ({session}) => json(service.options(session)),
    currentPreview: ({session}) => json({preview:service.currentPreview(session)}),
    createPreview: async ctx => json(service.createPreview(ctx.session,await input(ctx)),201),
    async publishPreview(ctx) {
      await input(ctx);
      const result = service.publishPreview(ctx.session,decodeURIComponent(ctx.params.token));
      return json(result.report,result.created ? 201 : 200);
    },
    publishDirect: async ctx => json(service.publishDirect(ctx.session,await input(ctx)),201),
    list: ({session,query}) => json(service.list(session,query)),
    get: ({session,params,query}) => json(service.get(session,Number(params.id),query))
  };
}

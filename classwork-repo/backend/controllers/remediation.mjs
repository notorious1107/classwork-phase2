import { json, readJson } from '../http/transport.mjs';
import { requireRole } from '../domain/validation.mjs';

export function createRemediationController(service) {
  return {
    async createPreview({session,req}) {
      requireRole(session.user,'teacher');
      return json(service.createPreview(session,await readJson(req)),201);
    },
    async publishPreview({session,req,params}) {
      requireRole(session.user,'teacher'); await readJson(req);
      const result = service.publishPreview(session,params.token);
      return json({id:result.id},result.created ? 201 : 200);
    }
  };
}

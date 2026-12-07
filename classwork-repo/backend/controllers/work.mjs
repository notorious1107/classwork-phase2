import { json, readJson } from '../http/transport.mjs';

export function createWorkController(service) {
  function command(action, apply) {
    return async ({req,session,params}) => {
      const id = Number(params.id), result = service.preflight(session,id,action);
      if (result.kind === 'completed') return json(result.view);
      return json(apply(session,id,await readJson(req)));
    };
  }
  return {start:command('start',service.start),saveDraft:command('draft',service.saveDraft),submit:command('submit',service.submit)};
}

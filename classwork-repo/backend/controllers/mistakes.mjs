import { readJson, json } from '../http/transport.mjs';

export function createMistakesController(service) {
  const key = params => ({assignmentId:Number(params.id),questionNumber:Number(params.n)});
  async function input(ctx) {
    service.requireSource(ctx.session,key(ctx.params));
    return readJson(ctx.req);
  }
  return {
    list: ({session}) => json(service.list(session)),
    question: ({session,params}) => json(service.question(session,key(params))),
    original: ({session,params}) => json(service.original(session,key(params))),
    attempts: ({session,params}) => json(service.attempts(session,key(params))),
    async submitCorrection(ctx) {
      const result = service.submitCorrection(ctx.session,key(ctx.params),await input(ctx));
      return json(result.result,result.created ? 201 : 200);
    },
    async startPractice(ctx) {
      const result = service.startPractice(ctx.session,key(ctx.params),(await input(ctx)).requestId);
      return json({practiceId:result.practiceId},result.created ? 201 : 200);
    },
    getPractice: ({session,params}) => json(service.getPractice(session,key(params),Number(params.pid))),
    answerPractice: async ctx => json(service.answerPractice(ctx.session,key(ctx.params),Number(ctx.params.pid),(await input(ctx)).answer))
  };
}

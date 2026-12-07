import { json } from '../http/transport.mjs';

export function createReportsController(service) {
  return {
    review: ({session, params, query}) => json(service.review(session, Number(params.id), Number(params.sid), query)),
    history: ({session, params, query}) => json(service.history(session, Number(params.sid), query)),
    historyReview: ({session, params, query}) => json(service.historyReview(session, Number(params.sid), Number(params.id), query)),
    calendar: ({session, query}) => json(service.calendar(session, query)),
    analytics: ({session, query}) => json(service.analytics(session, query)),
    getReport: ({session, params, query}) => json(service.getReport(session, Number(params.id), query)),
    async exportGrades({session, params, query}) {
      const {buffer, disposition} = await service.exportGrades(session, Number(params.id), query);
      return {kind:'file',status:200,bytes:buffer,headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition':disposition,'Content-Length':buffer.length}};
    }
  };
}

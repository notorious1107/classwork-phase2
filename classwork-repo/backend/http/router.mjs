import { readCookie, json, writeReply, errorReply } from './transport.mjs';
import { fail, requireRole } from '../domain/validation.mjs';
import { createRemediationController } from '../controllers/remediation.mjs';
import { createMistakesController } from '../controllers/mistakes.mjs';
import { createWorkController } from '../controllers/work.mjs';
import { createAssignmentsController } from '../controllers/assignments.mjs';
import { createRosterController } from '../controllers/roster.mjs';
import { createAuthController } from '../controllers/auth.mjs';
import { createReportsController } from '../controllers/reports.mjs';
function compile(template) {
  const pattern = template.split('/').map(part => {
    if (part === ':token') return template.startsWith('/analytics/') ? '(?<token>[a-zA-Z0-9-]+)' : '(?<token>[^/]+)';
    if (part.startsWith(':')) return '(?<' + part.slice(1) + '>[1-9]\\d*)';
    return part.replaceAll('.', '\\.');
  }).join('/');
  return new RegExp('^/api' + pattern + '$');
}

function createDispatcher(services) {
  const reports = createReportsController(services.reports);
  const auth = createAuthController(services.auth);
  const roster = createRosterController(services.roster);
  const assignments = createAssignmentsController(services.assignments);
  const work = createWorkController(services.work);
  const mistakes = createMistakesController(services.mistakes);
  const remediation = createRemediationController(services.remediation);
  const routes = [
    ['POST', '/analytics/remedial-previews', remediation.createPreview],
    ['POST', '/analytics/remedial-previews/:token/publish', remediation.publishPreview],
    ['GET', '/mistakes', mistakes.list],
    ['GET', '/mistakes/:id/:n', mistakes.question],
    ['GET', '/mistakes/:id/:n/original', mistakes.original],
    ['GET', '/mistakes/:id/:n/attempts', mistakes.attempts],
    ['POST', '/mistakes/:id/:n/attempts', mistakes.submitCorrection],
    ['POST', '/mistakes/:id/:n/practice', mistakes.startPractice],
    ['GET', '/mistakes/:id/:n/practice/:pid', mistakes.getPractice],
    ['POST', '/mistakes/:id/:n/practice/:pid', mistakes.answerPractice],
    ['GET', '/assignments/:id/students/:sid', reports.review],
    ['GET', '/students/:sid/history', reports.history],
    ['GET', '/students/:sid/history/:id', reports.historyReview],
    ['GET', '/calendar', reports.calendar],
    ['GET', '/analytics', reports.analytics],
    ['POST', '/assignments/:id/start', work.start],
    ['PUT', '/assignments/:id/draft', work.saveDraft],
    ['POST', '/assignments/:id/submit', work.submit],
    ['GET', '/practice-options', assignments.options],
    ['GET', '/assignment-previews/current', assignments.currentPreview],
    ['POST', '/assignment-previews', assignments.createPreview],
    ['POST', '/assignment-previews/:token/publish', assignments.publishPreview],
    ['POST', '/assignments', assignments.publishDirect],
    ['GET', '/assignments', assignments.list],
    ['GET', '/assignments/:id', assignments.get],
    ['GET', '/classes', roster.listClasses],
    ['POST', '/classes', roster.createClass],
    ['PUT', '/classes/:cid', roster.renameClass],
    ['GET', '/students', roster.listStudents],
    ['POST', '/students', roster.createStudent],
    ['PUT', '/students/:sid', roster.transferStudent],
    ['POST', '/students/import', roster.importStudents],
    ['POST', '/login', auth.login],
    ['GET', '/me', auth.me],
    ['GET', '/health', () => json({ok:true})],
    ['POST', '/logout', auth.logout],
    ['PUT', '/me/password', auth.changePassword],
    ['PUT', '/students/:sid/password', auth.resetPassword],
    ['GET', '/assignments/:id/report', reports.getReport],
    ['GET', '/assignments/:id/report.xlsx', reports.exportGrades],
  ].map(([method, path, handler]) => ({method, pattern:compile(path), handler}));
  return async function dispatch(ctx) {
    for (const { method, pattern, handler } of routes) {
      if (method !== ctx.req.method) continue;
      const match = pattern.exec(ctx.url.pathname);
      if (match) return handler({ ...ctx, params: match.groups ?? {} });
    }
  };
}

export function createHandler(services,logger) {
  const dispatch = createDispatcher(services);
  return async (req,res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      if (!['GET', 'POST', 'PUT'].includes(req.method)) fail('method', '不支持此请求方法');
      if (req.method !== 'GET' && req.headers.origin) {
        let origin;
        try { origin = new URL(req.headers.origin); } catch { fail('forbidden', '请求来源无效'); }
        if (origin.host !== req.headers.host || !['http:', 'https:'].includes(origin.protocol)) fail('forbidden', '请求来源不受信任');
      }
      const isPublic = (req.method === 'GET' && path === '/api/health') || (req.method === 'POST' && path === '/api/login');
      const session = isPublic ? null : services.auth.resolveSession(readCookie(req),req.headers['x-classwork-user']);
      const query = Object.fromEntries([...new Set(url.searchParams.keys())].map(k=>[k,url.searchParams.get(k)]));
      const reply = await dispatch({req,url,query,session});
      if (reply) return writeReply(res,reply);
      if (path === '/api/classes' || path === '/api/students') requireRole(session.user,'teacher');
      const mistakeMatch = path.match(/^\/api\/mistakes\/([1-9]\d*)\/([1-9]\d*)(?:\/(attempts|original|practice(?:\/([1-9]\d*))?))?$/);
      if (mistakeMatch) services.mistakes.requireSource(session,{assignmentId:Number(mistakeMatch[1]),questionNumber:Number(mistakeMatch[2])});
      const match = path.match(/^\/api\/assignments\/([1-9]\d*)(?:\/(draft|submit|report|start))?$/);
      if (match) services.assignments.requireFamilyAccess(session,Number(match[1]));
      fail('missing','接口不存在');
    } catch (error) { writeReply(res,errorReply(error,logger)); }
  };
}

const queryNumbers = ['classId', 'historyClassId', 'assignmentId', 'questionNumber'];
const queryText = ['from', 'to', 'topic', 'calendar', 'month', 'day'];
const queryFlags = ['analytics', 'all'];

export function parseHash(hash, role) {
  const [path, search = ''] = hash.split('?');
  const params = new URLSearchParams(search), query = {};
  for (const key of queryNumbers) if (params.has(key)) query[key] = Number(params.get(key));
  for (const key of queryText) if (params.has(key)) query[key] = params.get(key);
  for (const key of queryFlags) if (params.get(key) === '1') query[key] = true;
  const route = (kind, fields = {}) => ({kind, path, params, ...query, ...fields});
  const assignment = path.match(/^#\/assignment\/([1-9]\d*)$/);
  if (role === 'teacher') {
    if (assignment) return route('report', {assignmentId:Number(assignment[1])});
    const review = path.match(/^#\/assignment\/([1-9]\d*)\/student\/([1-9]\d*)$/);
    if (review) return route('review', {assignmentId:Number(review[1]), studentId:Number(review[2])});
    const records = path.match(/^#\/students(?:\/([1-9]\d*))?\/history$/);
    if (records) return route('history', records[1] ? {studentId:Number(records[1])} : {});
    const reset = path.match(/^#\/students\/([1-9]\d*)\/password$/);
    if (reset) return route('resetPassword', {studentId:Number(reset[1])});
    return route(({'#/students':'roster', '#/calendar':'calendar', '#/analytics':'analytics'})[path] ?? 'publish');
  }
  if (role === 'student') {
    if (assignment) return route('work', {assignmentId:Number(assignment[1])});
    const mistake = path.match(/^#\/mistakes\/([1-9]\d*)\/([1-9]\d*)(?:\/(original)|\/practice\/([1-9]\d*))?$/);
    if (mistake) {
      const source = {assignmentId:Number(mistake[1]), questionNumber:Number(mistake[2])};
      if (mistake[4]) return route('practice', {...source, practiceId:Number(mistake[4])});
      return route(mistake[3] ? 'original' : 'correction', source);
    }
    return route(path === '#/password' ? 'selfPassword' : path === '#/mistakes' ? 'mistakes' : 'studentHome');
  }
  return route('login', {requestedHash:hash});
}

function pathFor(route) {
  switch (route.kind) {
    case 'login': return route.requestedHash || '#/';
    case 'resetPassword': return `#/students/${route.studentId}/password`;
    case 'selfPassword': return '#/password';
    case 'roster': return '#/students';
    case 'analytics': return '#/analytics';
    case 'calendar': return '#/calendar';
    case 'history': return '#/students' + (route.studentId ? '/' + route.studentId : '') + '/history';
    case 'review': return `#/assignment/${route.assignmentId}/student/${route.studentId}`;
    case 'report':
    case 'work': return '#/assignment/' + route.assignmentId;
    case 'mistakes': return '#/mistakes';
    case 'original':
    case 'correction':
    case 'practice': {
      const source = `#/mistakes/${route.assignmentId}/${route.questionNumber}`;
      return source + (route.kind === 'original' ? '/original' : route.kind === 'practice' ? '/practice/' + route.practiceId : '');
    }
    default: return '#/';
  }
}

export function href(route) {
  if (route.kind === 'login') return pathFor(route);
  const path = route.path ?? pathFor(route);
  const params = route.params ?? new URLSearchParams();
  if (!route.params) {
    const fields = ['classId', 'historyClassId', ...queryText, ...queryFlags];
    if (route.kind === 'analytics') fields.push('assignmentId');
    if (route.kind === 'analytics' || route.kind === 'review') fields.push('questionNumber');
    for (const key of fields) {
      if (route[key] != null && route[key] !== false) params.set(key, route[key] === true ? '1' : String(route[key]));
    }
  }
  const query = params.toString();
  return path + (query ? '?' + query : '');
}

export const recordFilters = params => Object.fromEntries(['from', 'to', 'topic'].map(key => [key, params.get(key) || '']));

export function createNavigation(win,{state,teacher}) {
  const routePath = () => win.location.hash.split('?')[0];
  const routeParams = () => new URLSearchParams(win.location.hash.split('?')[1] ?? '');
  function historyHref(studentId, filters = {}, classId = teacher.classId) {
    const params = new URLSearchParams({ classId: String(classId) });
    for (const key of ['from', 'to', 'topic']) if (filters[key]) params.set(key, filters[key]);
    return `#/students${studentId ? `/${studentId}` : ''}/history?${params}`;
  }
  function reviewHref(assignmentId, studentId, context = {}) {
    return `#/assignment/${assignmentId}/student/${studentId}?${new URLSearchParams({ classId: String(teacher.classId), ...context })}`;
  }
  function reportHref(assignmentId, classId = teacher.classId) {
    const params = new URLSearchParams({ classId: String(classId) });
    if (routeParams().has('calendar')) params.set('calendar', routeParams().get('calendar'));
    return href({path:`#/assignment/${assignmentId}`,params});
  }
  function analyticsHref({ filters = {}, classId = teacher.classId, selection = null, all = state.analyticsAll } = {}) {
    const params = new URLSearchParams({ classId: String(classId) });
    for (const key of ['from', 'to']) if (Object.hasOwn(filters, key)) params.set(key, filters[key]);
    if (selection) { params.set('assignmentId', selection.assignmentId); params.set('questionNumber', selection.questionNumber); }
    if (all) params.set('all', '1');
    return `#/analytics?${params}`;
  }
  function calendarHref(month, day, classId = teacher.classId) {
    const params = new URLSearchParams({ classId: String(classId) });
    if (month) params.set('month', month);
    if (day) params.set('day', day);
    return `#/calendar?${params}`;
  }
  return {routePath,routeParams,historyHref,reviewHref,reportHref,analyticsHref,calendarHref};
}

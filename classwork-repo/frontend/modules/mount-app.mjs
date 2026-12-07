import { createNavigation, parseHash, recordFilters, href } from './navigation.mjs';
import { createApiClient } from './api-client.mjs';
import { esc, shell, createUi, createNotices } from './ui.mjs';
import { createDeadlines } from './deadline.mjs';
import { createRecoveryStore } from './recovery.mjs';
import { createSessionPage } from './pages/session.mjs';
import { createPublishPage } from './pages/teacher-publish.mjs';
import { createRosterPage } from './pages/teacher-roster.mjs';
import { createRecordsPage } from './pages/teacher-records.mjs';
import { createCalendarPage } from './pages/teacher-calendar.mjs';
import { createAnalyticsPage } from './pages/teacher-analytics.mjs';
import { createReportPage } from './pages/teacher-report.mjs';
import { createStudentHomePage } from './pages/student-home.mjs';
import { createMistakesPage } from './pages/student-mistakes.mjs';
import { createWorkPage } from './pages/student-work.mjs';

const pages = {
  login: createSessionPage, selfPassword: createSessionPage, resetPassword: createSessionPage,
  publish: createPublishPage, roster: createRosterPage, calendar: createCalendarPage, analytics: createAnalyticsPage,
  history: createRecordsPage, review: createRecordsPage, report: createReportPage, studentHome: createStudentHomePage,
  mistakes: createMistakesPage, correction: createMistakesPage, practice: createMistakesPage,
  work: createWorkPage, original: createWorkPage
};

function sessionCache() {
  return {preview:null,publishDraft:null,previewFingerprint:'',previewStale:false,studentQuery:'',importResult:null};
}

export function mountApp(win) {
  const {document,location,history} = win;
  const root = document.querySelector('#app'), dialog = document.querySelector('#submit-dialog');
  const notices = createNotices(win,document.querySelector('#notice'));
  const recovery = createRecoveryStore(win), time = createDeadlines(win);
  const listeners = new win.AbortController();
  const listen = (target,type,fn) => target.addEventListener(type,fn,{signal:listeners.signal});
  const session = {user:null, generation:0};
  let teacher = {classes:[],classId:null,practiceOptions:null}, cache = sessionCache();
  let epoch = 0, active, disposed = false, lastHash = location.hash, reverting = false;
  const client = createApiClient(win,()=>session.user,() => {
    if (disposed) return;
    active?.page.remember?.();
    replaceSession(null);
    void load();
    notices.show('登录已失效，请用原账号登录后继续。');
  });

  function release() {
    epoch++;
    active?.page.dispose?.();
    active = undefined;
    if (dialog.open) dialog.close();
  }
  function replaceSession(user) {
    release();
    session.user = user;
    session.generation++;
    cache = sessionCache();
    teacher = {classes:[],classId:null,practiceOptions:null};
  }
  async function signedIn(user) {
    replaceSession(user);
    const {kind, assignmentId} = parseHash(location.hash,user.role);
    const resume = kind === 'work' && recovery.read(recovery.key(user,assignmentId));
    history.replaceState(null,'',resume ? href({kind:'work', assignmentId}) : '#/');
    await load();
  }
  function render() {
    if (!active || disposed) return;
    const {page,state,route} = active;
    let content;
    if (state.loading) content = '<p class="loading">正在打开作业本…</p>';
    else if (state.loadError) content = '<section class="empty panel"><h2>作业本暂时没有打开</h2><p>'+esc(state.loadError)+'</p><button class="button" data-action="refresh">重新加载</button><p><a href="#/">返回作业列表</a></p></section>';
    else content = page.render();
    root.innerHTML = shell(session.user, route, content);
    if (!state.loading && !state.loadError) page.afterRender?.();
  }

  async function load() {
    if (disposed) return;
    release();
    const token = epoch, generation = session.generation;
    const isCurrent = () => !disposed && epoch === token && generation === session.generation;
    const route = parseHash(location.hash,session.user?.role);
    const state = {dirty:false,busy:false,loading:!!session.user,loadError:'',mistakeHistories:{}};
    const navigation = createNavigation(win,{state,teacher});
    const toast = (message,error) => { if (isCurrent()) notices.show(message,error); };
    const ui = createUi(win,{state,teacher},toast,isCurrent);
    function guarded(request) {
      return async (...args) => {
        if (!isCurrent()) throw new Error('页面已切换');
        let result;
        try { result = await request(...args); }
        catch (error) {
          if (!isCurrent()) throw new Error('页面已切换');
          throw error;
        }
        if (!isCurrent()) throw new Error('页面已切换');
        return result;
      };
    }
    function resetPublish() { cache.preview = null; cache.publishDraft = null; cache.previewFingerprint = ''; cache.previewStale = false; }
    const ctx = {win,root,dialog,session,teacher,cache,state,ui,navigation,time,recovery,toast,isCurrent,
      api:{json:guarded(client.json),raw:guarded(client.raw)},resetPublish,signedIn,
      render:()=>{ if (isCurrent()) render(); }, load:()=>{ if (isCurrent()) return load(); }};
    const page = pages[route.kind](ctx,route);
    active = {page,state,navigation,route};
    if (!session.user) { render(); return; }
    render();
    try {
      if (session.user.role === 'teacher') {
        const [classes,options] = await Promise.all([ctx.api.json('/classes'), ctx.api.json('/practice-options')]);
        if (!isCurrent()) return;
        teacher.classes = classes; teacher.practiceOptions = options;
        if (route.params.has('classId')) {
          const id = Number(route.params.get('classId'));
          if (!classes.some(c=>c.id===id)) throw new Error('请选择有效班级');
          teacher.classId = id;
        }
        if (!classes.some(c=>c.id===teacher.classId)) teacher.classId = classes[0].id;
      }
      await page.load();
      if (isCurrent()) lastHash = location.hash;
    } catch (e) {
      if (isCurrent()) { state.loadError = e.message; toast(e.message,true); }
    } finally {
      if (isCurrent()) {
        state.loading = false;
        render();
        if (!state.loadError) page.loaded?.();
      }
    }
  }

  listen(root,'submit',event => {
    event.preventDefault();
    return active?.page.onSubmit?.(event,event.target);
  });
  listen(root,'input',event=>active?.page.onInput?.(event));
  listen(root,'change',async event => {
    if (!active || active.state.busy) return;
    if (event.target.name !== 'currentClass') return active.page.onChange?.(event);
    const {state,route,navigation} = active, {params,path} = route;
    teacher.classId = Number(event.target.value); cache.importResult = null;
    if (route.kind === 'analytics') history.replaceState(null,'',navigation.analyticsHref({filters:state.analyticsData?.filters ?? recordFilters(params)}));
    else if (route.kind === 'history') history.replaceState(null,'',navigation.historyHref(null,recordFilters(params)));
    else if (route.kind === 'calendar' || path.startsWith('#/assignment/') || params.has('classId')) {
      params.set('classId',String(teacher.classId));
      if (state.calendarData) { params.set('month',state.calendarData.month); params.set('day',state.calendarDay); }
      history.replaceState(null,'',href(route));
    }
    await load();
  });
  listen(root,'click',async event => {
    if (!active) return;
    const {page,state} = active, action = event.target.closest('[data-action]')?.dataset.action;
    if (state.busy && (event.target.closest('a') || action)) { event.preventDefault(); return; }
    if (action === 'refresh') {
      if (!state.dirty || win.confirm('还有未保存的答案。确定重新加载并放弃这些修改吗？')) { page.discard?.(); await load(); }
    } else if (action === 'logout') {
      if (state.dirty && !win.confirm('还有未保存的答案。确定退出并放弃这些修改吗？')) return;
      state.busy = true;
      try {
        await client.json('/logout','POST',{});
        if (active?.page !== page || disposed) return;
        page.discard?.(); replaceSession(null); history.replaceState(null,'','#/'); await load();
      } catch (e) { if (active?.page === page) notices.show(e.message,true); }
      finally { state.busy = false; }
    } else await page.onClick?.(event,action);
  });
  listen(document.querySelector('#cancel-submit'),'click',()=>dialog.close());
  listen(document.querySelector('#missing-questions'),'click',event=>active?.page.focusMissing?.(event));
  listen(document.querySelector('#confirm-submit'),'click',()=>{ dialog.close(); return active?.page.submitAnswers?.(); });
  listen(win,'hashchange',async () => {
    if (reverting) { reverting = false; return; }
    if (active?.state.busy || (active?.state.dirty && !win.confirm('还有未保存的答案。确定离开并放弃这些修改吗？'))) {
      reverting = true; location.hash = lastHash || '#/'; return;
    }
    active?.page.discard?.();
    await load();
    if (disposed || !active) return;
    const source = document.querySelector('.source-question');
    if (source) source.scrollIntoView?.({block:'center'});
    else if (active.state.analyticsData?.selectedQuestion) document.querySelector('#analytics-detail')?.scrollIntoView?.({block:'start'});
    else if (active.route.kind === 'calendar' && active.route.params.has('day')) document.querySelector('.calendar-daily')?.scrollIntoView?.({block:'start'});
    else win.scrollTo(0,0);
  });
  listen(win,'beforeunload',event=>{ if (active?.state.dirty || active?.state.busy) { event.preventDefault(); event.returnValue = ''; } });
  const remember = () => active?.page.remember?.();
  const schedule = () => active?.page.online?.();
  const tick = () => active?.page.tick?.();
  const refresh = () => active?.page.poll?.();
  listen(win,'pagehide',remember); listen(win,'online',schedule);
  listen(win,'focus',()=>{ tick(); refresh(); schedule(); });
  listen(document,'visibilitychange',()=>{ if (document.hidden) remember(); else { tick(); refresh(); } });
  const timer = win.setInterval(tick,1000), poll = win.setInterval(refresh,15000);
  const ready = (async () => {
    try { const user = await client.json('/me'); if (!disposed) session.user = user; }
    catch (e) { if (!disposed && !e.message.includes('请先登录')) notices.show(e.message,true); }
    if (!disposed) await load();
  })();
  function dispose() {
    if (disposed) return;
    disposed = true; release(); listeners.abort();
    win.clearInterval(timer); win.clearInterval(poll); notices.dispose();
  }
  return {ready,dispose};
}

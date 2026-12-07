export const sameAnswers = (left,right) => left.length === right.length && left.every((value,i)=>value===right[i]);

export function createDraftSession({win, work, readInput, write, isCurrent, isBusy, isDirty, onState, reload}) {
  let timer, flight, conflict, disposed = false, retryDelay = 1000;
  const current = () => !disposed && isCurrent();

  function schedule(delay = 1000) {
    win.clearTimeout(timer);
    if (current() && !work.submittedAt && isDirty() && !conflict) timer = win.setTimeout(()=>save(),delay);
  }
  function showConflict(error) {
    win.clearTimeout(timer);
    conflict = {revision:error.draftRevision,answers:error.answers,locked:error.code !== 'DRAFT_CONFLICT'};
    onState({phase:'conflict',conflict,message:error.message});
  }
  async function persist(manual) {
    const {answers} = readInput();
    let retry = false;
    onState({phase:'saving'});
    try {
      const saved = await write(answers,work.draftRevision);
      if (!current()) return false;
      work.answers = saved.answers; work.savedAt = saved.savedAt; work.draftRevision = saved.draftRevision;
      const latest = readInput();
      retry = !sameAnswers(latest.answers,saved.answers);
      retryDelay = 1000;
      onState({phase:'saved',dirty:retry || !!latest.invalid.length,invalid:latest.invalid,retry,manual});
      return true;
    } catch (error) {
      if (!current()) return false;
      if (error.status === 409) showConflict(error);
      else {
        retry = true; retryDelay = Math.min(30000,Math.max(3000,retryDelay*2));
        onState({phase:'failed',message:error.message});
      }
      return false;
    } finally {
      if (current()) { onState({phase:'idle'}); if (retry) schedule(retryDelay); }
    }
  }
  async function save(manual = false) {
    if (!current() || work.submittedAt || (isBusy() && !manual) || conflict) return false;
    win.clearTimeout(timer);
    if (flight) return flight;
    flight = persist(manual);
    try { return await flight; } finally { flight = null; }
  }
  function restore(record) {
    const {answers,invalid} = readInput(), changed = !sameAnswers(answers,work.answers);
    onState({phase:'restored',dirty:changed || !!invalid.length});
    if (!isDirty()) return;
    if (changed && record.revision !== work.draftRevision) {
      const revision = work.draftRevision;
      work.draftRevision = record.revision;
      showConflict({code:'DRAFT_CONFLICT',draftRevision:revision,answers:work.answers,message:'已恢复上次输入。账号中的草稿已更新，请选择要继续使用的答案。'});
    } else schedule();
  }
  return {
    save, schedule, restore, showConflict, hasConflict:()=>!!conflict,
    async settle() { win.clearTimeout(timer); if (flight) await flight; },
    acceptServer:reload,
    keepLocal() {
      if (!conflict || conflict.locked) return false;
      work.draftRevision = conflict.revision; work.answers = conflict.answers ?? work.answers;
      conflict = null; onState({phase:'resolved'});
      return save(true);
    },
    dispose() { disposed = true; win.clearTimeout(timer); }
  };
}

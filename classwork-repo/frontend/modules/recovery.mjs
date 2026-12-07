export function createRecoveryStore(win) {
  const memory = new Map();
  const key = (user,id) => `classwork:unfinished:${user.id}:${encodeURIComponent(user.username)}:${id}`;
  function read(key) {
    if (memory.has(key)) return memory.get(key);
    try { return win.localStorage.getItem(key); } catch { return null; }
  }
  function write(key,record) {
    const text = JSON.stringify(record);
    try { win.localStorage.setItem(key,text); memory.delete(key); } catch { memory.set(key,text); }
    return text;
  }
  function removeIfEqual(key,text) {
    if (read(key) !== text) return;
    memory.delete(key);
    try { if (win.localStorage.getItem(key) === text) win.localStorage.removeItem(key); } catch { /* storage unavailable */ }
  }
  return {key,read,write,removeIfEqual};
}

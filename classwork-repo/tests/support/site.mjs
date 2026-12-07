import assert from 'node:assert/strict';
import { client } from './http.mjs';
import { once } from 'node:events';
import { createSandbox } from './database.mjs';
import { createApp } from '../../backend/app.mjs';
import { createWebServer } from '../../frontend/server.mjs';

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
}

async function stop(server) {
  if (!server?.listening) return;
  const closed = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await closed;
}

export async function startSite({ seedOld, web = false, workNow, ...options } = {}) {
  const sandbox = await createSandbox(seedOld);
  let app, proxy, now = workNow;
  const clock = () => now ?? Date.now();
  async function start() {
    app = await createApp({ dbPath: sandbox.dbPath, clock, ...options });
    await listen(app.server);
    if (web) {
      proxy = createWebServer({ apiPort: app.server.address().port });
      await listen(proxy);
    }
  }
  async function stopApi() {
    if (!app) return;
    await stop(app.server);
    app.db.close();
    app = undefined;
  }
  async function close() {
    try { await stop(proxy); await stopApi(); } finally { await sandbox.dispose(); }
  }
  try { await start(); } catch (error) { await close(); throw error; }
  return {
    db: () => app.db, server: () => app.server,
    apiUrl: () => 'http://127.0.0.1:' + app.server.address().port,
    webUrl: () => 'http://127.0.0.1:' + proxy.address().port,
    setWorkTime(value) { now = value; },
    async restart() { await stop(proxy); await stopApi(); await start(); return app.db; },
    stopApi, close
  };
}

export async function withSite(options, fn) {
  const site = await startSite(options);
  try { return await fn(site); } finally { await site.close(); }
}


export async function withClasswork(run, seedOld, workNow = Date.parse('2026-11-24T10:00:00Z')) {
  return withSite({ seedOld, workNow }, site => run({ ...client(site), ...site,
    now: site.setWorkTime, time: stamp => site.setWorkTime(Date.parse(stamp)),
    port: () => site.server().address().port }));
}

export async function withParallelClasses(run) {
  return withClasswork(async ctx => {
    const login = username => ctx.login(username, username === 'teacher' ? 'Teacher123!' : 'Student123!');
    const teacher = await login('teacher');
    const student = async (username, classId) => {
      const made = await ctx.request('/students', teacher, 'POST', { username, name: username, password: 'Student123!', classId });
      assert.equal(made.status, 201);
      return { ...made.body, cookie: await login(username) };
    };
    return run({ ...ctx, login, teacher, student });
  }, undefined, Date.parse('2026-11-24T11:00:00Z'));
}

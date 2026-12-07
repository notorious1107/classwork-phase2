import { mountApp } from '../../frontend/modules/mount-app.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { withSite } from './site.mjs';

const html = await readFile(new URL('../../frontend/index.html', import.meta.url), 'utf8');
export const waitFor = async (predicate, label) => {
  const deadline = Date.now() + 4000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`等待超时：${label}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
};

export async function openPage(site, { session = { cookie: '' }, hash = '#/', storage = {} } = {}) {
  const base = site.webUrl();
  const dom = new JSDOM(html, { url: base + '/' + hash, runScripts: 'outside-only' });
  const w = dom.window;
  for (const [key, value] of Object.entries(storage)) w.localStorage.setItem(key, value);
  if (session.now) w.Date.now = session.now;
  if (session.monotonic) w.performance.now = session.monotonic;
  w.scrollTo = () => {};
  w.confirm = () => true;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.fetch = async (path, options = {}) => {
    if (session.failPath && String(path).includes(session.failPath)) throw new Error('模拟断网');
    const send = () => fetch(new URL(path, base), { ...options, headers: {
      ...options.headers, Origin: base, ...(session.cookie ? { Cookie: session.cookie } : {})
    } });
    const input = { path: String(path), method: options.method ?? 'GET', headers: options.headers, cookie: session.cookie,
      ...(options.body === undefined ? {} : { raw: options.body }) };
    const response = session.fetchHook ? await session.fetchHook(input, send) : await send();
    const cookie = response.headers.get('set-cookie');
    if (cookie) session.cookie = cookie.split(';')[0];
    return response;
  };
  const app = mountApp(w);
  await app.ready;
  return { w, d: w.document, window: w, document: w.document, session, app, close: () => { app.dispose(); w.close(); },
    fill(name, value) { const input = w.document.querySelector(`[name="${name}"]`); assert.ok(input, name); input.value = String(value); input.dispatchEvent(new w.Event('input', { bubbles: true })); },
    submit(id) { w.document.getElementById(id).dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); },
    async publish() {
      w.document.getElementById('publish-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
      await waitFor(() => w.document.querySelector('#assignment-preview [data-action="confirm-preview"]:not(:disabled)'), '生成预览');
      w.document.querySelector('[data-action="confirm-preview"]').click();
      await waitFor(() => w.document.querySelector('.report-stats'), '确认发布');
    },
    click(selector) { const node = w.document.querySelector(selector); assert.ok(node, selector); node.click(); },
    async route(hash) { w.location.hash = hash; await waitFor(() => !w.document.querySelector('.loading'), '切换页面'); }
  };
}

export async function loginPage(p, username, password) {
  if (typeof username === 'object') ({ username, password } = username);
  p.fill('username', username); p.fill('password', password); p.submit('login-form');
  await waitFor(() => p.d.querySelector('[data-action="logout"]') && !p.d.querySelector('.loading'), '登录');
}

export async function withPages(run, seedOld, options = {}) {
  return withSite({ seedOld, web: true, ...options }, async site => {
    const pages = [];
    async function page(session, hash, storage) {
      const p = await openPage(site, { session, hash, storage });
      pages.push(p);
      return p;
    }
    try { return await run({ app: { db: site.db(), server: site.server() }, base: site.webUrl(), page, login: loginPage }); }
    finally { for (const p of pages) p.close(); }
  });
}

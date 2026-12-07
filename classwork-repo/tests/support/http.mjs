import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';

export async function request(base, { method = 'GET', path, cookie, headers, json, raw }) {
  const response = await fetch(new URL(path, base), { method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(json === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: json === undefined ? raw : JSON.stringify(json) });
  const bytes = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, bytes, json: () => JSON.parse(bytes.toString()) };
}

export async function login(base, username, password = 'Teacher123!') {
  const response = await request(base, { path: '/api/login', method: 'POST', json: { username, password } });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}

export function client(site) {
  return {
    login: (username, password) => login(site.apiUrl(), username, password),
    async request(path, cookie, method = 'GET', json) {
      const result = await request(site.apiUrl(), { path: '/api' + path, method, cookie, json });
      return { status: result.status, body: result.json(), cookie: result.headers.get('set-cookie')?.split(';')[0] };
    }
  };
}

export function splitRequest(site, { path, method, cookie, json }, cut) {
  const body = Buffer.from(JSON.stringify(json));
  const received = once(site.server(), 'request');
  const req = httpRequest(new URL(path, site.apiUrl()), { method, headers: {
    Cookie: cookie, 'Content-Type': 'application/json', 'Content-Length': body.length
  } });
  const result = once(req, 'response').then(async ([response]) => {
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    return { status: response.statusCode, headers: new Headers(response.headers), bytes, json: () => JSON.parse(bytes.toString()) };
  });
  result.catch(() => {});
  const position = cut ?? body.length - 1;
  req.write(body.subarray(0, position));
  return { received, finish() { req.end(body.subarray(position)); return result; }, abort() { req.destroy(); } };
}

export function apiClient(base) {
  async function request(path, { method = 'GET', data, cookie, headers = {} } = {}) {
    const res = await fetch(base + path, { method, headers: {
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}), ...headers
    }, body: data !== undefined ? JSON.stringify(data) : undefined });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
  }
  async function login(username, password) {
    const result = await request('/api/login', { method: 'POST', data: { username, password } });
    assert.equal(result.status, 200);
    return result.cookie;
  }
  return { request, login };
}

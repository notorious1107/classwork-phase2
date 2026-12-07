import { fail } from '../domain/validation.mjs';

export const cookie = (value, age) => `classwork_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}`;

export async function readJson(req, maxBytes = 16_384) {
  if (!req.headers['content-type']?.startsWith('application/json')) fail('media', '请使用 JSON 请求');
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (Buffer.byteLength(data) > maxBytes) fail('oversize', '请求内容过大');
  }
  try {
    const parsed = JSON.parse(data);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error();
    return parsed;
  } catch { fail('invalid', '请求内容不是有效 JSON'); }
}

export const readCookie = req => req.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith('classwork_session='))?.slice(18);
export const json = (body, status = 200, headers) => ({ kind: 'json', body, status, headers });

export function writeReply(res, reply) {
  res.writeHead(reply.status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    ...(reply.kind === 'json' ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), ...reply.headers });
  res.end(reply.kind === 'file' ? reply.bytes : JSON.stringify(reply.body));
}

const statuses = { invalid:400, unauthenticated:401, forbidden:403, missing:404, method:405,
  conflict:409, oversize:413, media:415, ungeneratable:422, rateLimited:429 };
export function errorReply(error, logger) {
  const status = Object.hasOwn(statuses, error.kind) ? statuses[error.kind] : undefined;
  if (status) return json({error:error.message,...error.details}, status);
  logger.error(error);
  return json({error:'服务暂时不可用，请稍后重试'},500);
}

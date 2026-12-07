import { createServer } from 'node:http';
import { openStore } from './db/open.mjs';
import { createHandler } from './http/router.mjs';
import { createServices } from './services.mjs';

export async function createApp({ dbPath = 'data/classwork.sqlite', teacherPassword, logger = console, clock = Date.now } = {}) {
  const db = await openStore(dbPath, teacherPassword);
  const services = createServices({db,clock});
  return {server:createServer(createHandler(services,logger)),db};
}

import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openStore } from '../../backend/db/open.mjs';

export async function createSandbox(seedOld) {
  const dir = await mkdtemp(join(tmpdir(), 'classwork-'));
  const dbPath = join(dir, 'class.sqlite');
  const dispose = () => rm(dir, { recursive: true, force: true });
  try {
    await seedOld?.(dbPath);
    return { dir, dbPath, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

export async function withDatabase(seedOld, fn) {
  const sandbox = await createSandbox(seedOld);
  try {
    const db = await openStore(sandbox.dbPath);
    try { return await fn(db, sandbox); } finally { db.close(); }
  } finally { await sandbox.dispose(); }
}

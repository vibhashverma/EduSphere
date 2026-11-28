import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { createPool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';

let py: ChildProcess | undefined;

/** Migrates the TEST database and starts the REAL FastAPI service so API tests are genuine integration tests. */
export default async function setup() {
  const url = process.env.DATABASE_URL!;
  if (!url || !/test/i.test(url)) throw new Error('Refusing to run tests: DATABASE_URL must point at a *test* database');
  const db = createPool(url);
  await migrate(db);
  await db.end();

  const cwd = path.resolve(__dirname, '../../analytics');
  py = spawn('python', ['-m', 'uvicorn', 'app.main:app', '--port', '8765', '--log-level', 'warning'], {
    cwd, stdio: 'ignore',
    env: { ...process.env, PYTHON_SERVICE_TOKEN: 'test-service-token', PYTHONPATH: `${cwd}${path.delimiter}${path.resolve(cwd, '../grading/src')}` },
  });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch('http://127.0.0.1:8765/health'); if (r.ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('FastAPI service did not start');
}

export async function teardown() { py?.kill(); }

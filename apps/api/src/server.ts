import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { httpGradingClient } from './integrations/python.js';
import { localStorageAdapter } from './integrations/storage.js';
import { logger } from './logger.js';
import { handlers } from './worker.js';
import { runOne } from './modules/jobs.js';

const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
const ctx = {
  db, cfg,
  grader: httpGradingClient(cfg.PYTHON_SERVICE_URL, cfg.PYTHON_SERVICE_TOKEN, cfg.PYTHON_TIMEOUT_MS),
  storage: localStorageAdapter(cfg.STORAGE_DIR),
};
const server = createApp(ctx).listen(cfg.PORT, () => logger.info({ port: cfg.PORT }, 'api listening'));

// Optional in-process worker (RUN_WORKER=1): lets a single App Service app run both API and job loop.
let workerStop = false;
if (process.env.RUN_WORKER === '1') {
  logger.info('in-process worker enabled');
  (async () => {
    while (!workerStop) {
      try { if (!(await runOne(ctx, handlers))) await new Promise((r) => setTimeout(r, 1000)); }
      catch (e) { logger.error({ err: String(e) }, 'worker loop error'); await new Promise((r) => setTimeout(r, 2000)); }
    }
  })();
}

// Graceful shutdown: stop accepting connections, drain, close the pool.
let closing = false;
async function shutdown(sig: string) {
  if (closing) return; closing = true; workerStop = true;
  logger.info({ sig }, 'shutting down');
  server.close(async () => { await db.end().catch(() => undefined); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

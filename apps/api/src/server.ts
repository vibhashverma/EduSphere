import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { httpGradingClient } from './integrations/python.js';
import { localStorageAdapter } from './integrations/storage.js';
import { logger } from './logger.js';

const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
const ctx = {
  db, cfg,
  grader: httpGradingClient(cfg.PYTHON_SERVICE_URL, cfg.PYTHON_SERVICE_TOKEN, cfg.PYTHON_TIMEOUT_MS),
  storage: localStorageAdapter(cfg.STORAGE_DIR),
};
const server = createApp(ctx).listen(cfg.PORT, () => logger.info({ port: cfg.PORT }, 'api listening'));

// Graceful shutdown: stop accepting connections, drain, close the pool.
let closing = false;
async function shutdown(sig: string) {
  if (closing) return; closing = true;
  logger.info({ sig }, 'shutting down');
  server.close(async () => { await db.end().catch(() => undefined); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

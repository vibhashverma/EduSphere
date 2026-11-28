import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { httpGradingClient } from './integrations/python.js';
import { localStorageAdapter } from './integrations/storage.js';
import { logger } from './logger.js';
import { gradeAttempt } from './modules/assessments.js';
import { runOne, type Handler } from './modules/jobs.js';

export const handlers: Record<string, Handler> = {
  // Idempotent: grading skips attempts that are no longer awaiting grading.
  grade_attempt: async (ctx, p) => { await gradeAttempt(ctx, String(p.attemptId)); },
  // SANDBOX email: written to email_outbox (never leaves the system). Dedupe is guaranteed by the job idempotency key.
  send_email: async (ctx, p) => {
    const u = (await ctx.db.query(
      `SELECT u.email, COALESCE(np.email_enabled, true) AS enabled FROM users u LEFT JOIN notification_preferences np ON np.user_id=u.id WHERE u.id=$1`, [p.userId])).rows[0];
    if (!u || !u.enabled) return;
    await ctx.db.query('INSERT INTO email_outbox(to_email, subject, body) VALUES ($1,$2,$3)', [u.email, String(p.subject), String(p.body)]);
  },
  // MOCK video provider "transcoding": marks asset ready.
  process_video: async (ctx, p) => { await ctx.db.query(`UPDATE videos SET status='ready' WHERE id=$1 AND status='processing'`, [p.videoId]); },
};

async function main() {
  const cfg = loadConfig();
  const db = createPool(cfg.DATABASE_URL);
  const ctx = { db, cfg, grader: httpGradingClient(cfg.PYTHON_SERVICE_URL, cfg.PYTHON_SERVICE_TOKEN, cfg.PYTHON_TIMEOUT_MS), storage: localStorageAdapter(cfg.STORAGE_DIR) };
  let stop = false;
  const halt = () => { stop = true; };
  process.on('SIGINT', halt); process.on('SIGTERM', halt);
  logger.info('worker started');
  while (!stop) {
    try {
      const worked = await runOne(ctx, handlers);
      if (!worked) await new Promise((r) => setTimeout(r, 1000));
    } catch (e) {
      logger.error({ err: String(e) }, 'worker loop error');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  await db.end();
  logger.info('worker stopped');
}

if (process.argv[1]?.endsWith('worker.ts')) void main();

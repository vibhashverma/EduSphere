import type { Ctx } from '../context.js';
import type { Q } from '../db/pool.js';
import { withTx } from '../db/pool.js';
import { logger } from '../logger.js';

/**
 * Postgres-backed job queue (FOR UPDATE SKIP LOCKED). Chosen over BullMQ because Redis is not available in the
 * dev environment and transactional enqueue (job + business row commit together) removes a dual-write failure mode.
 */
export type JobType = 'grade_attempt' | 'send_email' | 'process_video';

export async function enqueue(q: Q, type: JobType, payload: object, opts: { key?: string; delaySec?: number; maxAttempts?: number } = {}) {
  await q.query(
    `INSERT INTO jobs(type, payload, idempotency_key, run_at, max_attempts)
     VALUES ($1,$2,$3, now() + ($4 || ' seconds')::interval, $5) ON CONFLICT (idempotency_key) DO NOTHING`,
    [type, JSON.stringify(payload), opts.key ?? null, String(opts.delaySec ?? 0), opts.maxAttempts ?? 5]);
}

export type Handler = (ctx: Ctx, payload: Record<string, unknown>) => Promise<void>;

/** Claims one due job. Returns false if the queue is empty. Handlers MUST be idempotent. */
export async function runOne(ctx: Ctx, handlers: Record<string, Handler>): Promise<boolean> {
  const job = await withTx(ctx.db, async (tx) => {
    const r = await tx.query(
      `SELECT id, type, payload, attempts, max_attempts FROM jobs
        WHERE (status='queued' AND run_at <= now()) OR (status='running' AND locked_at < now() - interval '5 minutes')
        ORDER BY run_at FOR UPDATE SKIP LOCKED LIMIT 1`);
    if (!r.rows[0]) return null;
    await tx.query(`UPDATE jobs SET status='running', locked_at=now(), attempts=attempts+1, updated_at=now() WHERE id=$1`, [r.rows[0].id]);
    return r.rows[0] as { id: string; type: string; payload: Record<string, unknown>; attempts: number; max_attempts: number };
  });
  if (!job) return false;
  try {
    const h = handlers[job.type];
    if (!h) throw new Error(`no handler for ${job.type}`);
    await h(ctx, job.payload);
    await ctx.db.query(`UPDATE jobs SET status='done', locked_at=NULL, last_error=NULL, updated_at=now() WHERE id=$1`, [job.id]);
  } catch (e) {
    const attempts = job.attempts + 1;
    const dead = attempts >= job.max_attempts;
    const backoff = Math.min(300, 2 ** attempts * 5); // exponential, capped
    logger.warn({ jobId: job.id, type: job.type, attempts, dead, err: (e as Error).message }, 'job failed');
    await ctx.db.query(
      `UPDATE jobs SET status=$2, locked_at=NULL, last_error=$3, run_at = now() + ($4 || ' seconds')::interval, updated_at=now() WHERE id=$1`,
      [job.id, dead ? 'dead' : 'queued', (e as Error).message.slice(0, 500), String(backoff)]);
  }
  return true;
}

/** Controlled recovery path for dead jobs (admin endpoint). */
export async function requeueDead(q: Q, jobId: string): Promise<boolean> {
  const r = await q.query(`UPDATE jobs SET status='queued', attempts=0, run_at=now(), last_error=NULL, updated_at=now() WHERE id=$1 AND status='dead'`, [jobId]);
  return r.rowCount === 1;
}

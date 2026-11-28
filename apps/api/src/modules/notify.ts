import type { Q } from '../db/pool.js';
import { enqueue } from './jobs.js';

/** Creates an in-app notification (deduplicated by key) and queues a sandbox email, within the caller's transaction. */
export async function notify(q: Q, userId: string, type: string, title: string, body: string, dedupeKey?: string) {
  const r = await q.query(
    `INSERT INTO notifications(user_id, type, title, body, dedupe_key) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [userId, type, title, body, dedupeKey ?? null]);
  if (r.rowCount) {
    await enqueue(q, 'send_email', { userId, subject: title, body }, { key: `email:${r.rows[0].id}` });
  }
}

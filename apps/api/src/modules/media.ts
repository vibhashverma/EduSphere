import { createHash, randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { withTx } from '../db/pool.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../errors.js';
import { authenticate, requireRole } from '../http/auth.js';
import { asyncH, idParam, ok, parse } from '../http/common.js';
import { assertCourseRole, audit, courseOf, editRoles, hasCourseRole, viewStaffRoles } from '../http/policy.js';
import { signWebhook, verifyPlayback, verifyWebhook } from '../integrations/signing.js';
import { activateEnrollment, lessonAccess } from './learning.js';
import { enqueue } from './jobs.js';

const ALLOWED_TYPES = new Set(['application/pdf', 'text/plain', 'image/png', 'image/jpeg', 'application/zip', 'text/markdown']);
const MAX_FILE = 5 * 1024 * 1024;

/**
 * Media + payments. ALL providers here are SANDBOX/MOCK adapters:
 *  - video:   "mock-stream" provider (signed, expiring playback URLs; no real video bytes)
 *  - storage: local filesystem adapter behind the Storage port
 *  - payment: "sandbox" provider with HMAC-signed webhooks (no real money)
 */
export function mediaRouter(ctx: Ctx) {
  const r = Router();
  const auth = authenticate(ctx);
  const { db } = ctx;

  // Video ---------------------------------------------------------------------------------------
  r.post('/courses/:id/videos', auth, asyncH(async (req, res) => {
    const courseId = idParam(req);
    await assertCourseRole(db, req.user!, courseId, ...editRoles);
    const b = parse(z.object({ title: z.string().trim().min(1).max(200), durationSec: z.number().int().min(1).max(36_000) }), req.body);
    const id = await withTx(db, async (tx) => {
      const v = (await tx.query(`INSERT INTO videos(course_id, provider, provider_asset_id, title, duration_sec) VALUES ($1,'mock-stream',$2,$3,$4) RETURNING id`,
        [courseId, `mock_${randomUUID()}`, b.title, b.durationSec])).rows[0];
      await enqueue(tx, 'process_video', { videoId: v.id }, { key: `video:${v.id}` });
      await audit(tx, req.user!.id, 'video.create', 'video', v.id, { courseId }, req.id);
      return v.id as string;
    });
    ok(res, { id, status: 'processing' }, 201);
  }));
  r.get('/courses/:id/videos', auth, asyncH(async (req, res) => {
    const courseId = idParam(req);
    await assertCourseRole(db, req.user!, courseId, ...viewStaffRoles);
    ok(res, (await db.query(`SELECT id, title, provider, status, duration_sec AS "durationSec" FROM videos WHERE course_id=$1 ORDER BY created_at`, [courseId])).rows);
  }));

  // MOCK streaming endpoint: validates the short-lived signed token; returns a manifest, not media bytes.
  r.get('/stream/:assetId', asyncH(async (req, res) => {
    const assetId = String(req.params.assetId);
    const uid = String(req.query.uid ?? ''); const token = String(req.query.token ?? '');
    if (!verifyPlayback(ctx.cfg.VIDEO_SIGNING_SECRET, assetId, uid, token)) throw new AppError(403, 'PLAYBACK_DENIED', 'Playback link is invalid or expired');
    const v = (await db.query(`SELECT title, duration_sec, status FROM videos WHERE provider_asset_id=$1`, [assetId])).rows[0];
    if (!v || v.status !== 'ready') throw notFound('Video');
    res.json({ provider: 'mock-stream', mock: true, title: v.title, durationSec: v.duration_sec, manifest: [`seg-0001.ts`, `seg-0002.ts`] });
  }));

  // Files (object storage port) ---------------------------------------------------------------------
  r.post('/files', auth, express.raw({ type: () => true, limit: MAX_FILE }), asyncH(async (req, res) => {
    const filename = String(req.header('x-filename') ?? '').replace(/[^\w.\- ]/g, '_').slice(0, 120);
    const contentType = String(req.header('x-content-type') ?? '');
    const purpose = String(req.header('x-purpose') ?? 'submission');
    const courseId = req.header('x-course-id') ?? null;
    if (!filename) throw badRequest('x-filename header is required');
    if (!ALLOWED_TYPES.has(contentType)) throw badRequest('File type not allowed');
    if (!['submission', 'lesson_material'].includes(purpose)) throw badRequest('Invalid purpose');
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Empty file');
    if (purpose === 'lesson_material') {
      if (!courseId) throw badRequest('x-course-id required for lesson material');
      await assertCourseRole(db, req.user!, courseId, ...editRoles);
    }
    const stored = await ctx.storage.put(req.body as Buffer);
    const row = (await db.query(
      `INSERT INTO files(owner_id, course_id, purpose, storage_key, filename, content_type, size_bytes, sha256) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [req.user!.id, purpose === 'lesson_material' ? courseId : null, purpose, stored.key, filename, contentType, stored.size, stored.sha256])).rows[0];
    ok(res, { id: row.id, filename, size: stored.size }, 201);
  }));

  r.get('/files/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const f = (await db.query('SELECT * FROM files WHERE id=$1', [id])).rows[0];
    if (!f) throw notFound('File');
    let allowed = f.owner_id === req.user!.id;
    if (!allowed && f.purpose === 'lesson_material' && f.course_id) {
      if (await hasCourseRole(db, req.user!, f.course_id, ...viewStaffRoles)) allowed = true;
      else {
        // a learner may download only if a lesson referencing this file is currently unlocked for them
        const ls = (await db.query('SELECT id FROM lessons WHERE file_id=$1', [id])).rows;
        for (const l of ls) {
          try { const a = await lessonAccess(ctx, req.user!, l.id); if (a.state !== 'locked') { allowed = true; break; } } catch { /* not enrolled */ }
        }
      }
    }
    if (!allowed && f.purpose === 'submission') {
      const s = (await db.query(`SELECT a.course_id FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE s.file_id=$1 LIMIT 1`, [id])).rows[0];
      if (s && (await hasCourseRole(db, req.user!, s.course_id, 'assessor', 'instructor'))) allowed = true;
    }
    if (!allowed) throw notFound('File'); // do not reveal existence
    const data = await ctx.storage.get(f.storage_key);
    res.setHeader('content-type', f.content_type);
    res.setHeader('content-disposition', `attachment; filename="${f.filename}"`);
    res.setHeader('x-content-type-options', 'nosniff');
    res.send(data);
  }));

  // Payments (SANDBOX) ----------------------------------------------------------------------------------
  r.post('/courses/:id/checkout', auth, asyncH(async (req, res) => {
    const courseId = idParam(req);
    const c = await courseOf(db, courseId);
    if (c.status !== 'published') throw notFound('Course');
    if (c.price_cents === 0) throw badRequest('This course is free; enroll directly');
    const already = await db.query(`SELECT 1 FROM enrollments WHERE user_id=$1 AND course_id=$2 AND status<>'cancelled'`, [req.user!.id, courseId]);
    if (already.rowCount) throw conflict('Already enrolled', 'ALREADY_ENROLLED');
    const row = await withTx(db, async (tx) => {
      const open = (await tx.query(`SELECT id, provider_ref FROM payments WHERE user_id=$1 AND course_id=$2 AND status='pending'`, [req.user!.id, courseId])).rows[0];
      if (open) return open;
      return (await tx.query(
        `INSERT INTO payments(user_id, course_id, provider_ref, amount_cents, currency) VALUES ($1,$2,$3,$4,'USD') RETURNING id, provider_ref`, [req.user!.id, courseId, `sbx_${randomUUID()}`, c.price_cents])).rows[0];
    });
    ok(res, { paymentId: row.id, providerRef: row.provider_ref, amountCents: c.price_cents, sandbox: true }, 201);
  }));

  /** Sandbox-only: plays the role of the payment provider and calls our webhook with a correctly signed event. Disabled in production. */
  r.post('/sandbox/payments/:ref/pay', auth, asyncH(async (req, res) => {
    if (ctx.cfg.NODE_ENV === 'production') throw notFound('Route');
    const p = (await db.query('SELECT * FROM payments WHERE provider_ref=$1 AND user_id=$2', [String(req.params.ref), req.user!.id])).rows[0];
    if (!p) throw notFound('Payment');
    const outcome = req.body?.outcome === 'fail' ? 'payment.failed' : 'payment.succeeded';
    const raw = JSON.stringify({ id: `evt_${randomUUID()}`, type: outcome, data: { providerRef: p.provider_ref, amountCents: p.amount_cents } });
    const result = await handleWebhook(raw, signWebhook(ctx.cfg.PAYMENT_WEBHOOK_SECRET, raw));
    ok(res, result);
  }));

  async function handleWebhook(raw: string, signature: string | undefined) {
    if (!verifyWebhook(ctx.cfg.PAYMENT_WEBHOOK_SECRET, signature, raw)) throw new AppError(400, 'INVALID_SIGNATURE', 'Webhook signature verification failed');
    const evt = z.object({ id: z.string().min(1).max(100), type: z.enum(['payment.succeeded', 'payment.failed']), data: z.object({ providerRef: z.string(), amountCents: z.number().int() }) }).safeParse(JSON.parse(raw));
    if (!evt.success) throw badRequest('Malformed event');
    const e = evt.data;
    return withTx(db, async (tx) => {
      const ins = await tx.query(`INSERT INTO webhook_events(provider, event_id, event_type, payload) VALUES ('sandbox',$1,$2,$3) ON CONFLICT DO NOTHING RETURNING event_id`, [e.id, e.type, raw]);
      if (!ins.rowCount) return { duplicate: true }; // idempotent: redelivery is a no-op
      const p = (await tx.query(`SELECT * FROM payments WHERE provider_ref=$1 FOR UPDATE`, [e.data.providerRef])).rows[0];
      if (!p) throw notFound('Payment');
      if (e.type === 'payment.succeeded') {
        if (e.data.amountCents !== p.amount_cents) throw new AppError(400, 'AMOUNT_MISMATCH', 'Paid amount does not match the order');
        if (p.status === 'pending') {
          await tx.query(`UPDATE payments SET status='succeeded', updated_at=now() WHERE id=$1`, [p.id]);
          await activateEnrollment(tx, p.user_id, p.course_id, p.id);
          await audit(tx, p.user_id, 'payment.succeeded', 'payment', p.id, { courseId: p.course_id }, undefined);
        }
      } else if (p.status === 'pending') {
        await tx.query(`UPDATE payments SET status='failed', updated_at=now() WHERE id=$1`, [p.id]);
      }
      await tx.query(`UPDATE webhook_events SET processed_at=now() WHERE provider='sandbox' AND event_id=$1`, [e.id]);
      return { duplicate: false, status: e.type };
    });
  }

  // Real webhook endpoint (raw body is required for signature verification).
  r.post('/webhooks/payments', express.text({ type: '*/*', limit: '100kb' }), asyncH(async (req, res) => {
    ok(res, await handleWebhook(typeof req.body === 'string' ? req.body : '', req.header('x-signature') ?? undefined));
  }));

  void createHash; void forbidden; void requireRole;
  return r;
}

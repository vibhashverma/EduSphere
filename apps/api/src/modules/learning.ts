import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AuthUser, Ctx } from '../context.js';
import { withTx, type Q } from '../db/pool.js';
import { AppError, conflict, forbidden, notFound } from '../errors.js';
import { authenticate } from '../http/auth.js';
import { asyncH, idParam, ok, parse } from '../http/common.js';
import { activeEnrollment, activity, audit, courseOf, hasCourseRole, viewStaffRoles } from '../http/policy.js';
import { signPlayback } from '../integrations/signing.js';
import { notify } from './notify.js';
import { findLesson, loadOutline } from './progression.js';

export async function activateEnrollment(q: Q, userId: string, courseId: string, paymentId: string | null) {
  const r = await q.query(
    `INSERT INTO enrollments(user_id, course_id, payment_id) VALUES ($1,$2,$3)
     ON CONFLICT (user_id, course_id) DO UPDATE SET status = CASE WHEN enrollments.status='cancelled' THEN 'active' ELSE enrollments.status END,
        payment_id = COALESCE(enrollments.payment_id, EXCLUDED.payment_id)
     RETURNING id, status, (xmax = 0) AS created`, [userId, courseId, paymentId]);
  const c = await courseOf(q, courseId);
  await activity(q, userId, courseId, 'enrolled');
  await notify(q, userId, 'enrollment', 'Enrollment confirmed', `You are enrolled in "${c.title}".`, `enroll:${userId}:${courseId}`);
  return r.rows[0] as { id: string; status: string; created: boolean };
}

/** Resolves what the caller may see of a lesson. Staff see everything; learners need an enrollment AND an unlocked lesson. */
export async function lessonAccess(ctx: Ctx, user: AuthUser, lessonId: string) {
  const l = (await ctx.db.query('SELECT * FROM lessons WHERE id=$1', [lessonId])).rows[0];
  if (!l) throw notFound('Lesson');
  if (await hasCourseRole(ctx.db, user, l.course_id, ...viewStaffRoles)) return { lesson: l, staff: true as const, state: 'unlocked' as const, reasons: [] as string[], enrollmentId: null };
  const course = await courseOf(ctx.db, l.course_id);
  const enr = await activeEnrollment(ctx.db, user.id, l.course_id);
  const outline = await loadOutline(ctx.db, enr.id, l.course_id, course.sequential);
  const node = findLesson(outline, lessonId)!;
  return { lesson: l, staff: false as const, state: node.state, reasons: node.reasons as string[], enrollmentId: enr.id };
}

export function learningRouter(ctx: Ctx) {
  const r = Router();
  const auth = authenticate(ctx);
  const { db } = ctx;

  r.post('/courses/:id/enroll', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const c = await courseOf(db, id);
    if (c.status !== 'published') throw notFound('Course');
    if (c.price_cents > 0) {
      // Paid enrollment is activated ONLY by a verified payment webhook, never by this endpoint.
      const paid = await db.query(`SELECT 1 FROM enrollments WHERE user_id=$1 AND course_id=$2 AND status<>'cancelled'`, [req.user!.id, id]);
      if (!paid.rowCount) throw new AppError(402, 'PAYMENT_REQUIRED', 'This course requires payment. Start a checkout first.');
    }
    const e = await withTx(db, async (tx) => {
      const out = await activateEnrollment(tx, req.user!.id, id, null);
      if (out.created) await audit(tx, req.user!.id, 'enrollment.create', 'enrollment', out.id, { courseId: id }, req.id);
      return out;
    });
    ok(res, { enrollmentId: e.id, status: e.status }, e.created ? 201 : 200);
  }));

  r.delete('/courses/:id/enroll', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    await withTx(db, async (tx) => {
      const e = await activeEnrollment(tx, req.user!.id, id, true);
      const cert = await tx.query('SELECT 1 FROM certificates WHERE enrollment_id=$1', [e.id]);
      if (cert.rowCount) throw conflict('Cannot cancel an enrollment that has a certificate', 'INVALID_STATE');
      await tx.query(`UPDATE enrollments SET status='cancelled' WHERE id=$1`, [e.id]);
      await audit(tx, req.user!.id, 'enrollment.cancel', 'enrollment', e.id, { courseId: id }, req.id);
    });
    ok(res, { cancelled: true });
  }));

  r.get('/me/enrollments', auth, asyncH(async (req, res) => {
    const rows = (await db.query(
      `SELECT e.id AS "enrollmentId", e.status, e.enrolled_at AS "enrolledAt", c.id AS "courseId", c.title, c.slug,
              (SELECT count(*)::int FROM lessons l WHERE l.course_id=c.id) AS "totalLessons",
              (SELECT count(*)::int FROM lesson_progress p WHERE p.enrollment_id=e.id AND p.status='completed') AS "completedLessons",
              EXISTS (SELECT 1 FROM certificates ce WHERE ce.enrollment_id=e.id) AS "hasCertificate"
         FROM enrollments e JOIN courses c ON c.id=e.course_id WHERE e.user_id=$1 AND e.status<>'cancelled' ORDER BY e.enrolled_at DESC`, [req.user!.id])).rows;
    ok(res, rows.map((x) => ({ ...x, progressPct: x.totalLessons ? Math.floor((x.completedLessons * 100) / x.totalLessons) : 0 })));
  }));

  // Lesson-player outline (server computed unlock state).
  r.get('/courses/:id/learn', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const c = await courseOf(db, id);
    const e = await activeEnrollment(db, req.user!.id, id);
    const outline = await loadOutline(db, e.id, id, c.sequential);
    const next = outline.topics.flatMap((t) => t.lessons).find((l) => l.state === 'unlocked');
    ok(res, { course: { id, title: c.title, sequential: c.sequential }, ...outline, nextLessonId: next?.id ?? null });
  }));

  r.get('/lessons/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const a = await lessonAccess(ctx, req.user!, id);
    if (a.state === 'locked') throw new AppError(403, 'LESSON_LOCKED', 'This lesson is locked', { reasons: a.reasons });
    const l = a.lesson;
    let playback: unknown = null;
    if (l.video_id) {
      const v = (await db.query('SELECT provider, provider_asset_id, status, duration_sec FROM videos WHERE id=$1', [l.video_id])).rows[0];
      if (v) {
        const { token, exp } = signPlayback(ctx.cfg.VIDEO_SIGNING_SECRET, v.provider_asset_id, req.user!.id);
        playback = { provider: v.provider, status: v.status, durationSec: v.duration_sec, expiresAt: exp,
          url: v.status === 'ready' ? `${ctx.cfg.PUBLIC_API_URL}/v1/stream/${v.provider_asset_id}?uid=${req.user!.id}&token=${token}` : null };
      }
    }
    if (!a.staff) await activity(db, req.user!.id, l.course_id, 'lesson_view', { lessonId: id });
    ok(res, { id: l.id, courseId: l.course_id, topicId: l.topic_id, title: l.title, contentType: l.content_type, body: l.body, durationMin: l.duration_min,
      fileUrl: l.file_id ? `/v1/files/${l.file_id}` : null, playback, state: a.state });
  }));

  r.put('/lessons/:id/position', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const b = parse(z.object({ seconds: z.number().int().min(0).max(86_400) }), req.body);
    const a = await lessonAccess(ctx, req.user!, id);
    if (a.staff) return ok(res, { saved: false });
    if (a.state === 'locked') throw new AppError(403, 'LESSON_LOCKED', 'This lesson is locked', { reasons: a.reasons });
    await db.query(
      `INSERT INTO lesson_progress(enrollment_id, lesson_id, last_position_sec) VALUES ($1,$2,$3)
       ON CONFLICT (enrollment_id, lesson_id) DO UPDATE SET last_position_sec=EXCLUDED.last_position_sec`, [a.enrollmentId, id, b.seconds]);
    ok(res, { saved: true });
  }));

  // Completing a lesson: unlock evaluated server-side inside a transaction serialised per enrollment. Idempotent.
  r.post('/lessons/:id/complete', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const l = (await db.query('SELECT course_id FROM lessons WHERE id=$1', [id])).rows[0];
    if (!l) throw notFound('Lesson');
    const out = await withTx(db, async (tx) => {
      const c = await courseOf(tx, l.course_id);
      const e = await activeEnrollment(tx, req.user!.id, l.course_id, true); // row lock serialises concurrent completions
      const before = await loadOutline(tx, e.id, l.course_id, c.sequential);
      const node = findLesson(before, id)!;
      if (node.state === 'locked') throw new AppError(403, 'LESSON_LOCKED', 'This lesson is locked', { reasons: node.reasons });
      if (node.state === 'unlocked') {
        await tx.query(
          `INSERT INTO lesson_progress(enrollment_id, lesson_id, status, completed_at) VALUES ($1,$2,'completed', now())
           ON CONFLICT (enrollment_id, lesson_id) DO UPDATE SET status='completed', completed_at=COALESCE(lesson_progress.completed_at, now())`, [e.id, id]);
        await activity(tx, req.user!.id, l.course_id, 'lesson_complete', { lessonId: id });
        await audit(tx, req.user!.id, 'lesson.complete', 'lesson', id, { courseId: l.course_id }, req.id);
      }
      return loadOutline(tx, e.id, l.course_id, c.sequential);
    });
    ok(res, { completedLessons: out.completedLessons, totalLessons: out.totalLessons, progressPct: out.progressPct });
  }));

  void randomUUID;
  void forbidden;
  return r;
}

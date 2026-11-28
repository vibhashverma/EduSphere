import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Ctx } from '../context.js';
import { withTx, type Q } from '../db/pool.js';
import { AppError, conflict, notFound } from '../errors.js';
import { authenticate, requireRole } from '../http/auth.js';
import { asyncH, idParam, ok } from '../http/common.js';
import { activeEnrollment, activity, audit, courseOf } from '../http/policy.js';
import { notify } from './notify.js';

export interface Eligibility {
  eligible: boolean;
  lessons: { done: number; total: number };
  assessments: { id: string; title: string; passed: boolean }[];
  assignments: { id: string; title: string; passed: boolean }[];
}

/** Single source of truth for certificate eligibility (used by the eligibility endpoint AND by issuance). */
export async function computeEligibility(q: Q, userId: string, courseId: string, enrollmentId: string): Promise<Eligibility> {
  const l = (await q.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE p.status='completed')::int AS done FROM lessons l
       LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.enrollment_id=$1 WHERE l.course_id=$2`, [enrollmentId, courseId])).rows[0];
  const assessments = (await q.query(
    `SELECT a.id, a.title, EXISTS (SELECT 1 FROM attempts x WHERE x.assessment_id=a.id AND x.user_id=$1 AND x.status='graded' AND x.passed) AS passed
       FROM assessments a WHERE a.course_id=$2 AND a.required AND a.published_version IS NOT NULL ORDER BY a.created_at`, [userId, courseId])).rows;
  const assignments = (await q.query(
    `SELECT a.id, a.title, EXISTS (SELECT 1 FROM submissions s JOIN grades g ON g.submission_id=s.id WHERE s.assignment_id=a.id AND s.user_id=$1 AND g.passed) AS passed
       FROM assignments a WHERE a.course_id=$2 AND a.required ORDER BY a.created_at`, [userId, courseId])).rows;
  const eligible = l.total > 0 && l.done === l.total && assessments.every((x) => x.passed) && assignments.every((x) => x.passed);
  return { eligible, lessons: { done: l.done, total: l.total }, assessments, assignments };
}

export function certificatesRouter(ctx: Ctx) {
  const r = Router();
  const auth = authenticate(ctx);
  const { db } = ctx;

  r.get('/courses/:id/certificate/eligibility', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const e = await activeEnrollment(db, req.user!.id, id);
    const existing = (await db.query('SELECT verification_code AS "verificationCode", serial FROM certificates WHERE enrollment_id=$1', [e.id])).rows[0] ?? null;
    ok(res, { ...(await computeEligibility(db, req.user!.id, id, e.id)), certificate: existing });
  }));

  // Issuance is decided ONLY here, from database state. Nothing in the request body influences eligibility.
  r.post('/courses/:id/certificate', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const c = await courseOf(db, id);
    const enr = await activeEnrollment(db, req.user!.id, id);
    const have = (await db.query('SELECT id, serial, verification_code, issued_at FROM certificates WHERE enrollment_id=$1', [enr.id])).rows[0];
    if (have) return ok(res, { id: have.id, serial: have.serial, verificationCode: have.verification_code, issuedAt: have.issued_at, alreadyIssued: true });
    const pre = await computeEligibility(db, req.user!.id, id, enr.id);
    if (!pre.eligible) throw new AppError(403, 'CERTIFICATE_NOT_ELIGIBLE', 'Course requirements are not yet met', pre);

    const serial = `EDU-${new Date().getUTCFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
    const code = randomBytes(10).toString('hex').toUpperCase();
    const avg = (await db.query(
      `SELECT round(avg(score),2)::text AS avg FROM (
         SELECT max(at.score_pct) AS score FROM attempts at JOIN assessments a ON a.id=at.assessment_id WHERE at.user_id=$1 AND a.course_id=$2 AND at.status='graded' GROUP BY at.assessment_id) t`, [req.user!.id, id])).rows[0].avg ?? '0';
    // Pure processing call (safe to retry; failure leaves no state behind).
    const prepared = await ctx.grader.prepareCertificate({
      recipient: req.user!.fullName, course_title: c.title, issued_on: new Date().toISOString().slice(0, 10), serial, verification_code: code,
      average_score_pct: avg, lessons_completed: pre.lessons.done, assessments_passed: pre.assessments.length, assignments_passed: pre.assignments.length,
    });
    const out = await withTx(db, async (tx) => {
      const e = await activeEnrollment(tx, req.user!.id, id, true);
      const again = (await tx.query('SELECT id, serial, verification_code, issued_at FROM certificates WHERE enrollment_id=$1', [e.id])).rows[0];
      if (again) return { ...again, already: true };
      const post = await computeEligibility(tx, req.user!.id, id, e.id); // re-verify under lock
      if (!post.eligible) throw new AppError(403, 'CERTIFICATE_NOT_ELIGIBLE', 'Course requirements are not yet met', post);
      const row = (await tx.query(
        `INSERT INTO certificates(user_id, course_id, enrollment_id, serial, verification_code, data) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, serial, verification_code, issued_at`,
        [req.user!.id, id, e.id, serial, code, JSON.stringify(prepared)])).rows[0];
      await tx.query(`UPDATE enrollments SET status='completed', completed_at=now() WHERE id=$1`, [e.id]);
      await audit(tx, req.user!.id, 'certificate.issue', 'certificate', row.id, { courseId: id, serial }, req.id);
      await activity(tx, req.user!.id, id, 'certificate_issued', { serial });
      await notify(tx, req.user!.id, 'certificate.issued', 'Certificate issued', `Your certificate for "${c.title}" is ready (serial ${serial}).`, `cert:${e.id}`);
      return { ...row, already: false };
    });
    ok(res, { id: out.id, serial: out.serial, verificationCode: out.verification_code, issuedAt: out.issued_at, alreadyIssued: out.already }, out.already ? 200 : 201);
  }));

  r.get('/me/certificates', auth, asyncH(async (req, res) => {
    ok(res, (await db.query(
      `SELECT ce.id, ce.serial, ce.verification_code AS "verificationCode", ce.issued_at AS "issuedAt", ce.revoked_at AS "revokedAt", ce.data, c.title AS "courseTitle"
         FROM certificates ce JOIN courses c ON c.id=ce.course_id WHERE ce.user_id=$1 ORDER BY ce.issued_at DESC`, [req.user!.id])).rows);
  }));

  // Public verification (no auth): minimal data only.
  r.get('/certificates/verify/:code', asyncH(async (req, res) => {
    const code = String(req.params.code).toUpperCase();
    if (!/^[A-F0-9]{20}$/.test(code)) throw notFound('Certificate');
    const row = (await db.query(
      `SELECT ce.serial, ce.issued_at AS "issuedAt", ce.revoked_at AS "revokedAt", u.full_name AS recipient, c.title AS "courseTitle"
         FROM certificates ce JOIN users u ON u.id=ce.user_id JOIN courses c ON c.id=ce.course_id WHERE ce.verification_code=$1`, [code])).rows[0];
    if (!row) throw notFound('Certificate');
    ok(res, { valid: !row.revokedAt, ...row });
  }));

  r.post('/certificates/:id/revoke', auth, requireRole('admin'), asyncH(async (req, res) => {
    const id = idParam(req);
    await withTx(db, async (tx) => {
      const u = await tx.query('UPDATE certificates SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING id', [id]);
      if (!u.rowCount) throw conflict('Certificate not found or already revoked', 'INVALID_STATE');
      await audit(tx, req.user!.id, 'certificate.revoke', 'certificate', id, {}, req.id);
    });
    ok(res, { revoked: true });
  }));

  return r;
}

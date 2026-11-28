import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx, Role } from '../context.js';
import { withTx } from '../db/pool.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { authenticate, requireRole } from '../http/auth.js';
import { asyncH, idParam, ok, pageMeta, pageQuery, parse } from '../http/common.js';
import { assertCourseRole, audit, viewStaffRoles } from '../http/policy.js';
import { reconcile } from '../ops/reconcile.js';
import { requeueDead } from './jobs.js';

const ROLES = ['learner', 'instructor', 'author', 'assessor', 'admin'] as const;

export function adminRouter(ctx: Ctx) {
  const r = Router();
  const auth = authenticate(ctx);
  const admin = [auth, requireRole('admin')];
  const { db } = ctx;

  // Notifications ----------------------------------------------------------------------------
  r.get('/me/notifications', auth, asyncH(async (req, res) => {
    const rows = (await db.query(`SELECT id, type, title, body, read_at AS "readAt", created_at AS "createdAt" FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`, [req.user!.id])).rows;
    ok(res, { items: rows, unread: rows.filter((x) => !x.readAt).length });
  }));
  r.post('/me/notifications/read-all', auth, asyncH(async (req, res) => {
    await db.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [req.user!.id]);
    ok(res, { done: true });
  }));
  r.post('/me/notifications/:id/read', auth, asyncH(async (req, res) => {
    const u = await db.query('UPDATE notifications SET read_at=COALESCE(read_at, now()) WHERE id=$1 AND user_id=$2', [idParam(req), req.user!.id]);
    if (!u.rowCount) throw notFound('Notification');
    ok(res, { read: true });
  }));

  // Learning analytics: data assembled here (system of record), computed by the stateless FastAPI service. -------------------
  r.get('/courses/:id/analytics', auth, asyncH(async (req, res) => {
    const courseId = idParam(req);
    await assertCourseRole(db, req.user!, courseId, ...viewStaffRoles);
    const total = (await db.query('SELECT count(*)::int AS n FROM lessons WHERE course_id=$1', [courseId])).rows[0].n;
    const rows = (await db.query(
      `SELECT e.user_id AS "learnerId", u.full_name AS name,
              (SELECT count(*)::int FROM lesson_progress p WHERE p.enrollment_id=e.id AND p.status='completed') AS lessons_completed,
              (SELECT round(avg(best),2)::text FROM (SELECT max(at.score_pct) AS best FROM attempts at JOIN assessments a ON a.id=at.assessment_id WHERE at.user_id=e.user_id AND a.course_id=e.course_id AND at.status='graded' GROUP BY at.assessment_id) b) AS avg_score_pct,
              COALESCE(EXTRACT(day FROM now() - (SELECT max(created_at) FROM activity_events ev WHERE ev.user_id=e.user_id AND ev.course_id=e.course_id))::int, 999) AS days_since_activity,
              (SELECT count(*)::int FROM assignments a WHERE a.course_id=e.course_id AND a.due_at < now() AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.assignment_id=a.id AND s.user_id=e.user_id)) AS overdue_assignments,
              (SELECT count(*)::int FROM attempts at JOIN assessments a ON a.id=at.assessment_id WHERE at.user_id=e.user_id AND a.course_id=e.course_id AND at.status='graded' AND NOT at.passed) AS failed_attempts
         FROM enrollments e JOIN users u ON u.id=e.user_id WHERE e.course_id=$1 AND e.status<>'cancelled'`, [courseId])).rows;
    const names = new Map(rows.map((x) => [x.learnerId, x.name]));
    const result = await ctx.grader.call<{ completion_rate_pct: string; average_progress_pct: string; distribution: Record<string, number>; at_risk: { learner_id: string; reasons: string[]; risk_score: number }[]; learners: unknown[] }>(
      '/v1/analytics/course',
      { total_lessons: total, learners: rows.map((x) => ({ learner_id: x.learnerId, lessons_completed: x.lessons_completed, avg_score_pct: x.avg_score_pct, days_since_activity: x.days_since_activity, overdue_assignments: x.overdue_assignments, failed_attempts: x.failed_attempts })) });
    ok(res, { ...result, at_risk: result.at_risk.map((a) => ({ ...a, name: names.get(a.learner_id) })), totalLessons: total, enrolled: rows.length });
  }));

  // Admin ------------------------------------------------------------------------------------------
  r.get('/admin/reports/overview', ...admin, asyncH(async (_req, res) => {
    const one = async (sql: string) => (await db.query(sql)).rows;
    const [users, courses, enr, attempts, certs, jobs, subs] = await Promise.all([
      one(`SELECT role, count(*)::int AS n FROM user_roles GROUP BY role ORDER BY role`),
      one(`SELECT status, count(*)::int AS n FROM courses GROUP BY status ORDER BY status`),
      one(`SELECT status, count(*)::int AS n FROM enrollments GROUP BY status ORDER BY status`),
      one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status='graded' AND passed)::int AS passed, count(*) FILTER (WHERE status='graded' AND NOT passed)::int AS failed FROM attempts`),
      one(`SELECT count(*)::int AS issued, count(*) FILTER (WHERE revoked_at IS NOT NULL)::int AS revoked FROM certificates`),
      one(`SELECT status, count(*)::int AS n FROM jobs GROUP BY status`),
      one(`SELECT status, count(*)::int AS n FROM submissions GROUP BY status`),
    ]);
    const top = await one(`SELECT c.title, count(e.id)::int AS enrolled FROM courses c LEFT JOIN enrollments e ON e.course_id=c.id AND e.status<>'cancelled' GROUP BY c.id ORDER BY enrolled DESC LIMIT 5`);
    ok(res, { usersByRole: users, coursesByStatus: courses, enrollmentsByStatus: enr, attempts: attempts[0], certificates: certs[0], jobs, submissions: subs, topCourses: top });
  }));

  r.get('/admin/users', ...admin, asyncH(async (req, res) => {
    const q = parse(pageQuery.extend({ q: z.string().max(100).optional() }), req.query);
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, '\\$&')}%` : null;
    const total = (await db.query(`SELECT count(*)::int AS n FROM users WHERE $1::text IS NULL OR email ILIKE $1 OR full_name ILIKE $1`, [like])).rows[0].n;
    const rows = (await db.query(
      `SELECT u.id, u.email, u.full_name AS "fullName", u.status, u.created_at AS "createdAt", COALESCE(array_agg(ur.role) FILTER (WHERE ur.role IS NOT NULL), ARRAY[]::text[]) AS roles
         FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.id WHERE $1::text IS NULL OR u.email ILIKE $1 OR u.full_name ILIKE $1
        GROUP BY u.id ORDER BY u.created_at DESC LIMIT $2 OFFSET $3`, [like, q.pageSize, (q.page - 1) * q.pageSize])).rows;
    ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
  }));

  r.post('/admin/users', ...admin, asyncH(async (req, res) => {
    const b = parse(z.object({ email: z.string().email(), password: z.string().min(8).max(128), fullName: z.string().trim().min(1).max(200), roles: z.array(z.enum(ROLES)).min(1) }), req.body);
    const hash = await bcrypt.hash(b.password, 10);
    const id = await withTx(db, async (tx) => {
      const ins = await tx.query('INSERT INTO users(email,password_hash,full_name) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id', [b.email, hash, b.fullName]);
      if (!ins.rows[0]) throw conflict('Email already in use', 'EMAIL_TAKEN');
      for (const role of new Set(b.roles)) await tx.query('INSERT INTO user_roles(user_id, role) VALUES ($1,$2)', [ins.rows[0].id, role]);
      await audit(tx, req.user!.id, 'user.create', 'user', ins.rows[0].id, { roles: b.roles }, req.id);
      return ins.rows[0].id as string;
    });
    ok(res, { id }, 201);
  }));

  r.put('/admin/users/:id/roles', ...admin, asyncH(async (req, res) => {
    const id = idParam(req);
    const b = parse(z.object({ roles: z.array(z.enum(ROLES)).min(1) }), req.body);
    if (id === req.user!.id && !b.roles.includes('admin')) throw badRequest('You cannot remove your own admin role');
    await withTx(db, async (tx) => {
      const u = await tx.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [id]);
      if (!u.rowCount) throw notFound('User');
      await tx.query('DELETE FROM user_roles WHERE user_id=$1', [id]);
      for (const role of new Set<Role>(b.roles)) await tx.query('INSERT INTO user_roles(user_id, role) VALUES ($1,$2)', [id, role]);
      await tx.query('DELETE FROM course_staff WHERE user_id=$1 AND NOT (role = ANY($2))', [id, b.roles]); // drop staff rows for removed roles
      await audit(tx, req.user!.id, 'user.roles_changed', 'user', id, { roles: b.roles }, req.id);
    });
    ok(res, { id, roles: b.roles });
  }));

  r.put('/admin/users/:id/status', ...admin, asyncH(async (req, res) => {
    const id = idParam(req);
    const b = parse(z.object({ status: z.enum(['active', 'disabled']) }), req.body);
    if (id === req.user!.id) throw badRequest('You cannot change your own status');
    await withTx(db, async (tx) => {
      const u = await tx.query('UPDATE users SET status=$2, updated_at=now() WHERE id=$1 RETURNING id', [id, b.status]);
      if (!u.rowCount) throw notFound('User');
      if (b.status === 'disabled') await tx.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id]); // revoke sessions
      await audit(tx, req.user!.id, 'user.status_changed', 'user', id, { status: b.status }, req.id);
    });
    ok(res, { id, status: b.status });
  }));

  r.get('/admin/audit-logs', ...admin, asyncH(async (req, res) => {
    const q = parse(pageQuery.extend({ action: z.string().max(60).optional(), entityType: z.string().max(40).optional() }), req.query);
    const params = [q.action ?? null, q.entityType ?? null];
    const total = (await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE ($1::text IS NULL OR action=$1) AND ($2::text IS NULL OR entity_type=$2)`, params)).rows[0].n;
    const rows = (await db.query(
      `SELECT a.id, a.action, a.entity_type AS "entityType", a.entity_id AS "entityId", a.details, a.request_id AS "requestId", a.created_at AS "createdAt", u.full_name AS actor
         FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id WHERE ($1::text IS NULL OR a.action=$1) AND ($2::text IS NULL OR a.entity_type=$2)
        ORDER BY a.id DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, params)).rows;
    ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
  }));

  r.get('/admin/enrollments', ...admin, asyncH(async (req, res) => {
    const q = parse(pageQuery, req.query);
    const total = (await db.query('SELECT count(*)::int AS n FROM enrollments')).rows[0].n;
    const rows = (await db.query(
      `SELECT e.id, e.status, e.enrolled_at AS "enrolledAt", u.full_name AS "learnerName", c.title AS "courseTitle" FROM enrollments e JOIN users u ON u.id=e.user_id JOIN courses c ON c.id=e.course_id
        ORDER BY e.enrolled_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`)).rows;
    ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
  }));

  r.get('/admin/jobs', ...admin, asyncH(async (req, res) => {
    const status = z.enum(['queued', 'running', 'done', 'dead']).optional().parse(req.query.status);
    ok(res, (await db.query(`SELECT id, type, status, attempts, max_attempts AS "maxAttempts", last_error AS "lastError", run_at AS "runAt" FROM jobs WHERE $1::text IS NULL OR status=$1 ORDER BY updated_at DESC LIMIT 100`, [status ?? null])).rows);
  }));
  r.post('/admin/jobs/:id/retry', ...admin, asyncH(async (req, res) => {
    const id = idParam(req);
    if (!(await requeueDead(db, id))) throw conflict('Only dead jobs can be requeued', 'INVALID_STATE');
    await audit(db, req.user!.id, 'job.requeue', 'job', id, {}, req.id);
    ok(res, { requeued: true });
  }));
  r.get('/admin/integrity', ...admin, asyncH(async (_req, res) => { ok(res, { checkedAt: new Date().toISOString(), findings: await reconcile(db) }); }));
  r.get('/admin/email-outbox', ...admin, asyncH(async (_req, res) => {
    ok(res, (await db.query(`SELECT id, to_email AS "to", subject, created_at AS "createdAt" FROM email_outbox ORDER BY created_at DESC LIMIT 50`)).rows);
  }));

  return r;
}

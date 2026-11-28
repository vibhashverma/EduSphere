import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { withTx } from '../db/pool.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../errors.js';
import { authenticate, requireRole } from '../http/auth.js';
import { asyncH, idParam, ok, pageMeta, pageQuery, parse } from '../http/common.js';
import { activeEnrollment, activity, assertCourseRole, audit, editRoles, gradeRoles, hasCourseRole, viewStaffRoles } from '../http/policy.js';
import { notify } from './notify.js';

const rubricBody = z.object({
  title: z.string().trim().min(1).max(200),
  criteria: z.array(z.object({ title: z.string().trim().min(1).max(200), maxPoints: z.number().positive().max(1000).multipleOf(0.01) })).min(1).max(20),
});
const assignmentBody = z.object({
  title: z.string().trim().min(1).max(200),
  instructions: z.string().max(20_000).default(''),
  rubricId: z.string().uuid(),
  topicId: z.string().uuid().nullable().optional(),
  dueAt: z.string().datetime().nullable().optional(),
  allowLate: z.boolean().default(false),
  required: z.boolean().default(true),
  maxSubmissions: z.number().int().min(1).max(20).default(3),
  passingPct: z.number().min(0).max(100).default(60),
});
const submitBody = z.object({ body: z.string().max(50_000).default(''), fileId: z.string().uuid().nullable().optional() })
  .refine((v) => v.body.trim().length > 0 || v.fileId, { message: 'Provide text and/or a file' });
const gradeBody = z.object({
  scores: z.array(z.object({ criterionId: z.string().uuid(), points: z.number().min(0).multipleOf(0.01), comment: z.string().max(2000).default('') })).min(1).max(20),
  feedback: z.string().max(10_000).default(''),
  reason: z.string().trim().max(500).optional(),
});

export function assignmentsRouter(ctx: Ctx) {
  const r = Router();
  const auth = authenticate(ctx);
  const { db } = ctx;

  async function assignmentRow(id: string) {
    const a = (await db.query('SELECT * FROM assignments WHERE id=$1', [id])).rows[0];
    if (!a) throw notFound('Assignment');
    return a as Record<string, any>;
  }

  r.post('/courses/:id/rubrics', auth, asyncH(async (req, res) => {
    const courseId = idParam(req);
    await assertCourseRole(db, req.user!, courseId, ...editRoles);
    const b = parse(rubricBody, req.body);
    const id = await withTx(db, async (tx) => {
      const rb = (await tx.query('INSERT INTO rubrics(course_id,title,created_by) VALUES ($1,$2,$3) RETURNING id', [courseId, b.title, req.user!.id])).rows[0];
      for (const [i, c] of b.criteria.entries()) await tx.query('INSERT INTO rubric_criteria(rubric_id, position, title, max_points) VALUES ($1,$2,$3,$4)', [rb.id, i, c.title, c.maxPoints]);
      await audit(tx, req.user!.id, 'rubric.create', 'rubric', rb.id, { courseId }, req.id);
      return rb.id as string;
    });
    ok(res, { id }, 201);
  }));
  r.get('/courses/:id/rubrics', auth, asyncH(async (req, res) => {
    const courseId = idParam(req);
    await assertCourseRole(db, req.user!, courseId, ...viewStaffRoles);
    ok(res, (await db.query(
      `SELECT r.id, r.title, (SELECT json_agg(json_build_object('id',c.id,'title',c.title,'maxPoints',c.max_points) ORDER BY c.position) FROM rubric_criteria c WHERE c.rubric_id=r.id) AS criteria
         FROM rubrics r WHERE r.course_id=$1 ORDER BY r.created_at`, [courseId])).rows);
  }));

  r.post('/courses/:id/assignments', auth, asyncH(async (req, res) => {
    const courseId = idParam(req);
    await assertCourseRole(db, req.user!, courseId, ...editRoles);
    const b = parse(assignmentBody, req.body);
    const rb = await db.query('SELECT 1 FROM rubrics WHERE id=$1 AND course_id=$2', [b.rubricId, courseId]);
    if (!rb.rowCount) throw badRequest('Rubric does not belong to this course');
    const id = await withTx(db, async (tx) => {
      const a = (await tx.query(
        `INSERT INTO assignments(course_id, topic_id, rubric_id, title, instructions, due_at, allow_late, required, max_submissions, passing_pct, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [courseId, b.topicId ?? null, b.rubricId, b.title, b.instructions, b.dueAt ?? null, b.allowLate, b.required, b.maxSubmissions, b.passingPct, req.user!.id])).rows[0];
      await audit(tx, req.user!.id, 'assignment.create', 'assignment', a.id, { courseId, title: b.title }, req.id);
      return a.id as string;
    });
    ok(res, { id }, 201);
  }));

  r.get('/courses/:id/assignments', auth, asyncH(async (req, res) => {
    const courseId = idParam(req);
    const staff = await hasCourseRole(db, req.user!, courseId, ...viewStaffRoles);
    if (!staff) await activeEnrollment(db, req.user!.id, courseId);
    ok(res, (await db.query(
      `SELECT a.id, a.title, a.due_at AS "dueAt", a.allow_late AS "allowLate", a.required, a.max_submissions AS "maxSubmissions", a.passing_pct AS "passingPct",
              (SELECT count(*)::int FROM submissions s WHERE s.assignment_id=a.id AND s.user_id=$2) AS "submissionsUsed",
              (SELECT g.score_pct FROM submissions s JOIN grades g ON g.submission_id=s.id WHERE s.assignment_id=a.id AND s.user_id=$2 ORDER BY s.version_no DESC LIMIT 1) AS "latestScorePct",
              (SELECT count(*)::int FROM submissions s WHERE s.assignment_id=a.id AND s.status='submitted') AS "ungraded"
         FROM assignments a WHERE a.course_id=$1 ORDER BY a.created_at`, [courseId, req.user!.id])).rows);
  }));

  r.get('/assignments/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req); const a = await assignmentRow(id);
    const staff = await hasCourseRole(db, req.user!, a.course_id, ...viewStaffRoles);
    if (!staff) await activeEnrollment(db, req.user!.id, a.course_id);
    const criteria = (await db.query('SELECT id, title, max_points AS "maxPoints" FROM rubric_criteria WHERE rubric_id=$1 ORDER BY position', [a.rubric_id])).rows;
    const mine = (await db.query(
      `SELECT s.id, s.version_no AS "versionNo", s.body, s.is_late AS "isLate", s.status, s.submitted_at AS "submittedAt", g.score_pct AS "scorePct", g.passed, g.feedback, g.points, g.max_points AS "maxPoints"
         FROM submissions s LEFT JOIN grades g ON g.submission_id=s.id WHERE s.assignment_id=$1 AND s.user_id=$2 ORDER BY s.version_no DESC`, [id, req.user!.id])).rows;
    ok(res, { id: a.id, courseId: a.course_id, title: a.title, instructions: a.instructions, dueAt: a.due_at, allowLate: a.allow_late, required: a.required,
      maxSubmissions: a.max_submissions, passingPct: a.passing_pct, criteria, mySubmissions: mine });
  }));

  // Calendar sandbox: RFC 5545 file for the deadline. Nothing is pushed to any external calendar service.
  r.get('/assignments/:id/calendar.ics', auth, asyncH(async (req, res) => {
    const id = idParam(req); const a = await assignmentRow(id);
    const staff = await hasCourseRole(db, req.user!, a.course_id, ...viewStaffRoles);
    if (!staff) await activeEnrollment(db, req.user!.id, a.course_id);
    if (!a.due_at) throw notFound('Deadline');
    const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const due = new Date(a.due_at);
    const esc = (t: string) => t.replace(/[\\;,]/g, (m) => `\\${m}`).replace(/\r?\n/g, '\\n'); // RFC 5545 text escaping
    const CRLF = '\r\n';
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//EduSphere//Sandbox Calendar//EN', 'BEGIN:VEVENT', `UID:assignment-${a.id}@edusphere.local`, `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(due)}`, `DTEND:${fmt(new Date(due.getTime() + 3600_000))}`, `SUMMARY:${esc('Due: ' + a.title)}`, `DESCRIPTION:${esc('EduSphere assignment deadline (sandbox calendar file)')}`, 'END:VEVENT', 'END:VCALENDAR'].join(CRLF) + CRLF;
    res.setHeader('content-type', 'text/calendar; charset=utf-8');
    res.setHeader('content-disposition', 'attachment; filename="deadline.ics"');
    res.send(ics);
  }));

  // Submission: server enforces deadline, limits, dedupe. Duplicate content is a no-op that returns the existing version.
  r.post('/assignments/:id/submissions', auth, asyncH(async (req, res) => {
    const id = idParam(req); const a = await assignmentRow(id);
    const b = parse(submitBody, req.body);
    if (b.fileId) {
      const f = await db.query(`SELECT 1 FROM files WHERE id=$1 AND owner_id=$2 AND purpose='submission'`, [b.fileId, req.user!.id]);
      if (!f.rowCount) throw badRequest('File not found or not yours');
    }
    const hash = createHash('sha256').update(JSON.stringify([b.body.trim(), b.fileId ?? null])).digest('hex');
    const out = await withTx(db, async (tx) => {
      const e = await activeEnrollment(tx, req.user!.id, a.course_id, true);
      void e;
      const now = new Date();
      const late = !!a.due_at && new Date(a.due_at) < now;
      if (late && !a.allow_late) throw new AppError(403, 'DEADLINE_PASSED', 'The deadline for this assignment has passed');
      const subs = (await tx.query(
        `SELECT s.id, s.version_no, s.content_hash, s.status, g.passed FROM submissions s LEFT JOIN grades g ON g.submission_id=s.id
          WHERE s.assignment_id=$1 AND s.user_id=$2 ORDER BY s.version_no DESC`, [id, req.user!.id])).rows;
      const latest = subs[0];
      if (latest && latest.content_hash === hash) return { id: latest.id, versionNo: latest.version_no, duplicate: true };
      if (latest?.status === 'graded' && latest.passed) throw conflict('Your graded submission already passed; no further submissions accepted', 'ALREADY_GRADED');
      if (subs.length >= a.max_submissions) throw new AppError(403, 'SUBMISSION_LIMIT_REACHED', `Submission limit of ${a.max_submissions} reached`);
      const s = (await tx.query(
        `INSERT INTO submissions(assignment_id, user_id, version_no, body, file_id, content_hash, is_late) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, version_no`,
        [id, req.user!.id, subs.length + 1, b.body, b.fileId ?? null, hash, late])).rows[0];
      await audit(tx, req.user!.id, 'submission.create', 'submission', s.id, { courseId: a.course_id, assignmentId: id, late }, req.id);
      await activity(tx, req.user!.id, a.course_id, 'submission_create', { assignmentId: id });
      const graders = (await tx.query(`SELECT DISTINCT user_id FROM course_staff WHERE course_id=$1 AND role IN ('assessor','instructor')`, [a.course_id])).rows;
      for (const g of graders) await notify(tx, g.user_id, 'submission.new', 'New submission to grade', `${req.user!.fullName} submitted "${a.title}".`, `sub-new:${s.id}:${g.user_id}`);
      return { id: s.id, versionNo: s.version_no, duplicate: false };
    });
    ok(res, out, out.duplicate ? 200 : 201);
  }));

  r.get('/assignments/:id/submissions', auth, asyncH(async (req, res) => {
    const id = idParam(req); const a = await assignmentRow(id);
    await assertCourseRole(db, req.user!, a.course_id, ...gradeRoles);
    const q = parse(pageQuery.extend({ status: z.enum(['submitted', 'graded']).optional() }), req.query);
    const total = (await db.query(`SELECT count(*)::int AS n FROM submissions WHERE assignment_id=$1 AND ($2::text IS NULL OR status=$2)`, [id, q.status ?? null])).rows[0].n;
    const rows = (await db.query(
      `SELECT s.id, s.version_no AS "versionNo", s.status, s.is_late AS "isLate", s.submitted_at AS "submittedAt", u.full_name AS "learnerName", g.score_pct AS "scorePct", g.passed
         FROM submissions s JOIN users u ON u.id=s.user_id LEFT JOIN grades g ON g.submission_id=s.id
        WHERE s.assignment_id=$1 AND ($2::text IS NULL OR s.status=$2) ORDER BY s.submitted_at DESC LIMIT $3 OFFSET $4`, [id, q.status ?? null, q.pageSize, (q.page - 1) * q.pageSize])).rows;
    ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
  }));

  // Assessor queue across the courses the caller may grade.
  r.get('/grading/queue', auth, requireRole('assessor', 'instructor', 'admin'), asyncH(async (req, res) => {
    const q = parse(pageQuery, req.query);
    const u = req.user!; const admin = u.roles.includes('admin');
    const where = `s.status='submitted' AND s.version_no = (SELECT max(version_no) FROM submissions x WHERE x.assignment_id=s.assignment_id AND x.user_id=s.user_id)
       AND s.user_id <> $1 AND ($2::boolean OR EXISTS (SELECT 1 FROM course_staff cs WHERE cs.course_id=a.course_id AND cs.user_id=$1 AND cs.role IN ('assessor','instructor')) OR (c.owner_id=$1 AND $3::boolean))`;
    const params = [u.id, admin, u.roles.includes('instructor')];
    const total = (await db.query(`SELECT count(*)::int AS n FROM submissions s JOIN assignments a ON a.id=s.assignment_id JOIN courses c ON c.id=a.course_id WHERE ${where}`, params)).rows[0].n;
    const rows = (await db.query(
      `SELECT s.id, s.submitted_at AS "submittedAt", s.is_late AS "isLate", a.title AS "assignmentTitle", c.title AS "courseTitle", usr.full_name AS "learnerName"
         FROM submissions s JOIN assignments a ON a.id=s.assignment_id JOIN courses c ON c.id=a.course_id JOIN users usr ON usr.id=s.user_id
        WHERE ${where} ORDER BY s.submitted_at LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, params)).rows;
    ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
  }));

  async function submissionCtx(id: string) {
    const s = (await db.query(
      `SELECT s.*, a.course_id, a.title AS assignment_title, a.rubric_id, a.passing_pct, u.full_name AS learner_name
         FROM submissions s JOIN assignments a ON a.id=s.assignment_id JOIN users u ON u.id=s.user_id WHERE s.id=$1`, [id])).rows[0];
    if (!s) throw notFound('Submission');
    return s as Record<string, any>;
  }

  r.get('/submissions/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req); const s = await submissionCtx(id);
    const own = s.user_id === req.user!.id;
    if (!own && !(await hasCourseRole(db, req.user!, s.course_id, ...gradeRoles))) throw notFound('Submission');
    const criteria = (await db.query('SELECT id, title, max_points AS "maxPoints" FROM rubric_criteria WHERE rubric_id=$1 ORDER BY position', [s.rubric_id])).rows;
    const grade = (await db.query(`SELECT id, points, max_points AS "maxPoints", score_pct AS "scorePct", passed, feedback, revision, graded_at AS "gradedAt" FROM grades WHERE submission_id=$1`, [id])).rows[0] ?? null;
    const scores = grade ? (await db.query('SELECT criterion_id AS "criterionId", points, comment FROM rubric_scores WHERE grade_id=$1', [grade.id])).rows : [];
    ok(res, { id, assignmentId: s.assignment_id, assignmentTitle: s.assignment_title, learnerName: s.learner_name, versionNo: s.version_no, body: s.body, fileUrl: s.file_id ? `/v1/files/${s.file_id}` : null,
      isLate: s.is_late, status: s.status, submittedAt: s.submitted_at, criteria, grade, scores });
  }));

  // Grading: assessor of THIS course only, never your own work, only the latest version, rubric totals aggregated by Python.
  r.post('/submissions/:id/grade', auth, asyncH(async (req, res) => {
    const id = idParam(req); const s = await submissionCtx(id);
    if (!(await hasCourseRole(db, req.user!, s.course_id, ...gradeRoles))) throw forbidden('Only assessors/instructors of this course can grade');
    if (s.user_id === req.user!.id) throw forbidden('You cannot grade your own submission', 'SELF_GRADING');
    const b = parse(gradeBody, req.body);
    const criteria = (await db.query('SELECT id, max_points FROM rubric_criteria WHERE rubric_id=$1', [s.rubric_id])).rows;
    const byId = new Map(criteria.map((c) => [c.id, c]));
    if (b.scores.length !== criteria.length || new Set(b.scores.map((x) => x.criterionId)).size !== criteria.length || b.scores.some((x) => !byId.has(x.criterionId))) {
      throw badRequest('Provide exactly one score for every rubric criterion');
    }
    for (const sc of b.scores) if (sc.points > Number(byId.get(sc.criterionId).max_points)) throw badRequest('Score exceeds criterion maximum');
    const agg = await ctx.grader.call<{ points: string; max_points: string; score_pct: string; passed: boolean }>('/v1/grading/rubric', {
      passing_pct: s.passing_pct,
      criteria: b.scores.map((x) => ({ id: x.criterionId, max_points: byId.get(x.criterionId).max_points, points: x.points.toFixed(2) })),
    });
    const out = await withTx(db, async (tx) => {
      const sub = (await tx.query('SELECT version_no FROM submissions WHERE id=$1 FOR UPDATE', [id])).rows[0];
      const newest = (await tx.query('SELECT max(version_no)::int AS m FROM submissions WHERE assignment_id=$1 AND user_id=$2', [s.assignment_id, s.user_id])).rows[0].m;
      if (sub.version_no !== newest) throw conflict('A newer submission exists; grade the latest version', 'STALE_SUBMISSION');
      const existing = (await tx.query('SELECT id, revision FROM grades WHERE submission_id=$1', [id])).rows[0];
      if (existing && !(b.reason && b.reason.length >= 3)) throw conflict('Submission is already graded; provide a reason to revise the grade', 'ALREADY_GRADED');
      let gradeId: string, revision: number;
      if (existing) {
        revision = existing.revision + 1; gradeId = existing.id;
        await tx.query(`UPDATE grades SET assessor_id=$2, points=$3, max_points=$4, score_pct=$5, passed=$6, feedback=$7, revision=$8, graded_at=now() WHERE id=$1`,
          [gradeId, req.user!.id, agg.points, agg.max_points, agg.score_pct, agg.passed, b.feedback, revision]);
        await tx.query('DELETE FROM rubric_scores WHERE grade_id=$1', [gradeId]);
      } else {
        revision = 1;
        gradeId = (await tx.query(`INSERT INTO grades(submission_id, assessor_id, points, max_points, score_pct, passed, feedback) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [id, req.user!.id, agg.points, agg.max_points, agg.score_pct, agg.passed, b.feedback])).rows[0].id;
      }
      for (const sc of b.scores) await tx.query('INSERT INTO rubric_scores(grade_id, criterion_id, points, comment) VALUES ($1,$2,$3,$4)', [gradeId, sc.criterionId, sc.points.toFixed(2), sc.comment]);
      await tx.query(`UPDATE submissions SET status='graded' WHERE id=$1`, [id]);
      await tx.query('INSERT INTO grade_history(submission_id, revision, assessor_id, points, max_points, reason) VALUES ($1,$2,$3,$4,$5,$6)', [id, revision, req.user!.id, agg.points, agg.max_points, b.reason ?? 'initial grade']);
      await audit(tx, req.user!.id, existing ? 'grade.revise' : 'grade.create', 'submission', id, { courseId: s.course_id, scorePct: agg.score_pct, revision, reason: b.reason }, req.id);
      await activity(tx, s.user_id, s.course_id, 'submission_graded', { submissionId: id });
      if (existing && !agg.passed) {
        // Incident 5 prevention: a revision must not silently leave an issued certificate in place.
        const cert = (await tx.query('SELECT id, serial FROM certificates WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL', [s.user_id, s.course_id])).rows[0];
        if (cert) {
          await audit(tx, req.user!.id, 'grade.revision_invalidates_certificate', 'certificate', cert.id, { courseId: s.course_id, serial: cert.serial, submissionId: id }, req.id);
          for (const a of (await tx.query(`SELECT user_id FROM user_roles WHERE role='admin'`)).rows) {
            await notify(tx, a.user_id, 'certificate.review', 'Certificate needs review', `A grade revision means certificate ${cert.serial} no longer meets requirements.`, `cert-review:${cert.id}:${revision}`);
          }
        }
      }
      await notify(tx, s.user_id, 'submission.graded', `Graded: ${s.assignment_title}`, `Score ${agg.score_pct}% (${agg.passed ? 'passed' : 'not passed'}).`, `sub-graded:${id}:${revision}`);
      return { gradeId, revision, ...agg, scorePct: agg.score_pct };
    });
    ok(res, out, 200);
  }));

  r.get('/submissions/:id/history', auth, asyncH(async (req, res) => {
    const id = idParam(req); const s = await submissionCtx(id);
    await assertCourseRole(db, req.user!, s.course_id, ...gradeRoles);
    ok(res, (await db.query(`SELECT h.revision, h.points, h.max_points AS "maxPoints", h.reason, h.created_at AS "createdAt", u.full_name AS assessor FROM grade_history h JOIN users u ON u.id=h.assessor_id WHERE h.submission_id=$1 ORDER BY h.id`, [id])).rows);
  }));

  r.get('/me/submissions', auth, asyncH(async (req, res) => {
    ok(res, (await db.query(
      `SELECT s.id, s.version_no AS "versionNo", s.status, s.submitted_at AS "submittedAt", a.title AS "assignmentTitle", c.title AS "courseTitle", g.score_pct AS "scorePct", g.passed, g.feedback
         FROM submissions s JOIN assignments a ON a.id=s.assignment_id JOIN courses c ON c.id=a.course_id LEFT JOIN grades g ON g.submission_id=s.id
        WHERE s.user_id=$1 ORDER BY s.submitted_at DESC LIMIT 100`, [req.user!.id])).rows);
  }));

  return r;
}

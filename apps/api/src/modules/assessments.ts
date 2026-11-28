import { Router } from 'express';
import { z } from 'zod';
import type { AuthUser, Ctx } from '../context.js';
import { withTx, type Q } from '../db/pool.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../errors.js';
import { authenticate } from '../http/auth.js';
import { asyncH, idParam, ok, parse } from '../http/common.js';
import { activeEnrollment, activity, assertCourseRole, audit, courseOf, editRoles, gradeRoles, hasCourseRole, viewStaffRoles } from '../http/policy.js';
import { logger } from '../logger.js';
import { enqueue } from './jobs.js';
import { notify } from './notify.js';

const settings = z.object({
  title: z.string().trim().min(1).max(200),
  topicId: z.string().uuid().nullable().optional(),
  required: z.boolean().default(true),
  maxAttempts: z.number().int().min(1).max(20).default(3),
  passingPct: z.number().min(0).max(100).default(70),
  timeLimitMin: z.number().int().min(1).max(600).nullable().optional(),
  dueAt: z.string().datetime().nullable().optional(),
});

const questionsBody = z.object({
  questions: z.array(z.object({
    prompt: z.string().trim().min(1).max(2000),
    kind: z.enum(['single', 'multi']),
    points: z.number().int().min(1).max(100).default(1),
    options: z.array(z.object({ label: z.string().trim().min(1).max(500), isCorrect: z.boolean() })).min(2).max(10),
  })).min(1).max(100),
}).superRefine((v, c) => v.questions.forEach((q, i) => {
  const n = q.options.filter((o) => o.isCorrect).length;
  if (q.kind === 'single' && n !== 1) c.addIssue({ code: 'custom', path: ['questions', i], message: 'single-choice needs exactly one correct option' });
  if (q.kind === 'multi' && n < 1) c.addIssue({ code: 'custom', path: ['questions', i], message: 'multi-choice needs at least one correct option' });
}));

const submitBody = z.object({
  answers: z.array(z.object({ questionId: z.string().uuid(), selectedOptionIds: z.array(z.string().uuid()).max(10) })).max(100),
});

const GRACE_MS = 30_000;

async function loadQuestions(q: Q, versionId: string, withKey: boolean) {
  const qs = (await q.query('SELECT id, position, prompt, kind, points FROM assessment_questions WHERE version_id=$1 ORDER BY position, id', [versionId])).rows;
  const os = (await q.query(
    `SELECT o.id, o.question_id, o.position, o.label, o.is_correct FROM question_options o JOIN assessment_questions x ON x.id=o.question_id
      WHERE x.version_id=$1 ORDER BY o.position, o.id`, [versionId])).rows;
  return qs.map((x) => ({ id: x.id, position: x.position, prompt: x.prompt, kind: x.kind, points: x.points,
    options: os.filter((o) => o.question_id === x.id).map((o) => ({ id: o.id, label: o.label, ...(withKey ? { isCorrect: o.is_correct } : {}) })) }));
}

/** Server-side eligibility (Assessment 04/07). Throws a coded 403/409 explaining why the learner cannot start. */
async function assertEligible(tx: Q, user: AuthUser, a: Record<string, any>, enrollmentId: string) {
  if (a.published_version == null) throw new AppError(403, 'ASSESSMENT_UNAVAILABLE', 'This assessment is not published');
  if (a.due_at && new Date(a.due_at) < new Date()) throw new AppError(403, 'DEADLINE_PASSED', 'The deadline for this assessment has passed');
  const lessons = await tx.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE p.status='completed')::int AS done
       FROM lessons l LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.enrollment_id=$1
      WHERE l.course_id=$2 AND ($3::uuid IS NULL OR l.topic_id=$3)`, [enrollmentId, a.course_id, a.topic_id]);
  if (lessons.rows[0].done < lessons.rows[0].total) throw new AppError(403, 'LESSONS_INCOMPLETE', 'Complete the required lessons before attempting this assessment');
  const used = (await tx.query('SELECT count(*)::int AS n FROM attempts WHERE assessment_id=$1 AND user_id=$2', [a.id, user.id])).rows[0].n;
  if (used >= a.max_attempts) throw new AppError(403, 'ATTEMPT_LIMIT_REACHED', `Attempt limit of ${a.max_attempts} reached`);
  return used;
}

/**
 * Defence against a faulty/compromised grading dependency (Incident 1 prevention): the API never trusts the grader blindly.
 * It re-checks structural invariants with exact integer arithmetic before anything is persisted.
 */
export function assertGradeConsistent(questions: { id: string; points: number }[], r: { items: { question_id: string; points_awarded: string; max_points: string }[]; points: string; max_points: string; score_pct: string }) {
  const fail = (m: string): never => { throw new Error(`grader response failed integrity check: ${m}`); };
  if (r.items.length !== questions.length) fail('item count');
  const byId = new Map(questions.map((q) => [q.id, q.points]));
  let sum = 0, max = 0;
  for (const it of r.items) {
    const qp = byId.get(it.question_id);
    if (qp === undefined) fail('unknown question');
    const awarded = Math.round(Number(it.points_awarded) * 100);
    if (awarded !== 0 && awarded !== qp! * 100) fail('points not 0 or full'); // exact-match grading rule
    sum += awarded; max += qp! * 100;
  }
  if (Math.round(Number(r.points) * 100) !== sum || Math.round(Number(r.max_points) * 100) !== max) fail('totals');
  const pct = max === 0 ? 0 : Math.floor((sum * 10000 * 2 + max) / (2 * max)); // half-up, in hundredths of a percent
  if (Math.round(Number(r.score_pct) * 100) !== pct) fail('percentage');
}

/**
 * Grades a submitted attempt via the Python service. Safe to call repeatedly (idempotent): the write only happens if
 * the attempt is still awaiting grading at the same revision. HTTP call happens OUTSIDE any DB lock.
 */
export async function gradeAttempt(ctx: Ctx, attemptId: string): Promise<'graded' | 'skipped'> {
  const at = (await ctx.db.query(
    `SELECT at.*, a.passing_pct, a.title AS assessment_title, a.course_id FROM attempts at JOIN assessments a ON a.id=at.assessment_id WHERE at.id=$1`, [attemptId])).rows[0];
  if (!at || !['submitted', 'regrade_pending'].includes(at.status)) return 'skipped';
  const questions = await loadQuestions(ctx.db, at.version_id, true);
  const answers = (await ctx.db.query('SELECT question_id, selected_option_ids FROM attempt_answers WHERE attempt_id=$1', [attemptId])).rows;
  const result = await ctx.grader.gradeMcq({
    passing_pct: at.passing_pct,
    questions: questions.map((q) => ({ id: q.id, points: q.points, kind: q.kind as 'single' | 'multi', correct_option_ids: q.options.filter((o) => (o as any).isCorrect).map((o) => o.id) })),
    answers: answers.map((x) => ({ question_id: x.question_id, selected_option_ids: x.selected_option_ids })),
  });
  assertGradeConsistent(questions, result);
  return withTx(ctx.db, async (tx) => {
    const cur = (await tx.query('SELECT status, grading_revision FROM attempts WHERE id=$1 FOR UPDATE', [attemptId])).rows[0];
    if (!cur || !['submitted', 'regrade_pending'].includes(cur.status) || cur.grading_revision !== at.grading_revision) return 'skipped' as const;
    for (const it of result.items) {
      await tx.query('UPDATE attempt_answers SET points_awarded=$3 WHERE attempt_id=$1 AND question_id=$2', [attemptId, it.question_id, it.points_awarded]);
    }
    await tx.query(
      `UPDATE attempts SET status='graded', points=$2, max_points=$3, score_pct=$4, passed=$5, graded_at=now(), grading_revision=grading_revision+1 WHERE id=$1`,
      [attemptId, result.points, result.max_points, result.score_pct, result.passed]);
    await audit(tx, null, 'attempt.graded', 'attempt', attemptId, { courseId: at.course_id, scorePct: result.score_pct, passed: result.passed, revision: at.grading_revision + 1 });
    await activity(tx, at.user_id, at.course_id, 'attempt_graded', { attemptId, passed: result.passed });
    await notify(tx, at.user_id, 'attempt.graded', `Result: ${at.assessment_title}`,
      `You scored ${result.score_pct}% (${result.passed ? 'passed' : 'not passed'}).`, `attempt-graded:${attemptId}:${at.grading_revision + 1}`);
    return 'graded' as const;
  });
}

export function assessmentsRouter(ctx: Ctx) {
  const r = Router();
  const auth = authenticate(ctx);
  const { db } = ctx;

  async function assessmentRow(id: string) {
    const a = (await db.query('SELECT * FROM assessments WHERE id=$1', [id])).rows[0];
    if (!a) throw notFound('Assessment');
    return a as Record<string, any>;
  }
  async function versionRow(id: string) {
    const v = (await db.query(`SELECT v.*, a.course_id FROM assessment_versions v JOIN assessments a ON a.id=v.assessment_id WHERE v.id=$1`, [id])).rows[0];
    if (!v) throw notFound('Assessment version');
    return v as Record<string, any>;
  }

  r.post('/courses/:id/assessments', auth, asyncH(async (req, res) => {
    const courseId = idParam(req);
    await assertCourseRole(db, req.user!, courseId, ...editRoles);
    const b = parse(settings, req.body);
    if (b.topicId) {
      const t = await db.query('SELECT 1 FROM topics WHERE id=$1 AND course_id=$2', [b.topicId, courseId]);
      if (!t.rowCount) throw badRequest('Topic does not belong to this course');
    }
    const out = await withTx(db, async (tx) => {
      const a = (await tx.query(
        `INSERT INTO assessments(course_id, topic_id, title, required, max_attempts, passing_pct, time_limit_min, due_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [courseId, b.topicId ?? null, b.title, b.required, b.maxAttempts, b.passingPct, b.timeLimitMin ?? null, b.dueAt ?? null, req.user!.id])).rows[0];
      const v = (await tx.query(`INSERT INTO assessment_versions(assessment_id, version, created_by) VALUES ($1,1,$2) RETURNING id`, [a.id, req.user!.id])).rows[0];
      await audit(tx, req.user!.id, 'assessment.create', 'assessment', a.id, { courseId, title: b.title }, req.id);
      return { id: a.id, draftVersionId: v.id };
    });
    ok(res, out, 201);
  }));

  r.get('/courses/:id/assessments', auth, asyncH(async (req, res) => {
    const courseId = idParam(req);
    const staff = await hasCourseRole(db, req.user!, courseId, ...viewStaffRoles);
    if (!staff) await activeEnrollment(db, req.user!.id, courseId);
    const rows = (await db.query(
      `SELECT a.id, a.title, a.topic_id AS "topicId", a.required, a.max_attempts AS "maxAttempts", a.passing_pct AS "passingPct", a.time_limit_min AS "timeLimitMin",
              a.due_at AS "dueAt", a.published_version AS "publishedVersion",
              (SELECT count(*)::int FROM attempts x WHERE x.assessment_id=a.id AND x.user_id=$2) AS "attemptsUsed",
              EXISTS (SELECT 1 FROM attempts x WHERE x.assessment_id=a.id AND x.user_id=$2 AND x.status='graded' AND x.passed) AS "passed",
              (SELECT json_agg(json_build_object('id', v.id, 'version', v.version, 'status', v.status) ORDER BY v.version) FROM assessment_versions v WHERE v.assessment_id=a.id) AS versions
         FROM assessments a WHERE a.course_id=$1 ${staff ? '' : 'AND a.published_version IS NOT NULL'} ORDER BY a.created_at`, [courseId, req.user!.id])).rows;
    ok(res, staff ? rows : rows.map(({ versions: _v, ...x }) => x));
  }));

  r.patch('/assessments/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req); const a = await assessmentRow(id);
    await assertCourseRole(db, req.user!, a.course_id, ...editRoles);
    const b = parse(settings.partial(), req.body);
    await withTx(db, async (tx) => {
      await tx.query(
        `UPDATE assessments SET title=COALESCE($2,title), required=COALESCE($3,required), max_attempts=COALESCE($4,max_attempts), passing_pct=COALESCE($5,passing_pct),
                time_limit_min=CASE WHEN $6::boolean THEN $7 ELSE time_limit_min END, due_at=CASE WHEN $8::boolean THEN $9 ELSE due_at END WHERE id=$1`,
        [id, b.title ?? null, b.required ?? null, b.maxAttempts ?? null, b.passingPct ?? null, b.timeLimitMin !== undefined, b.timeLimitMin ?? null, b.dueAt !== undefined, b.dueAt ?? null]);
      await audit(tx, req.user!.id, 'assessment.update', 'assessment', id, { courseId: a.course_id, ...b }, req.id);
    });
    ok(res, { id });
  }));

  r.get('/assessments/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req); const a = await assessmentRow(id);
    const staff = await hasCourseRole(db, req.user!, a.course_id, ...viewStaffRoles);
    const meta = { id: a.id, courseId: a.course_id, title: a.title, topicId: a.topic_id, required: a.required, maxAttempts: a.max_attempts, passingPct: a.passing_pct,
      timeLimitMin: a.time_limit_min, dueAt: a.due_at, publishedVersion: a.published_version };
    if (staff) {
      const versions = (await db.query('SELECT id, version, status, published_at AS "publishedAt" FROM assessment_versions WHERE assessment_id=$1 ORDER BY version', [id])).rows;
      const want = Number(req.query.version) || versions[versions.length - 1]?.version;
      const v = versions.find((x) => x.version === want);
      return ok(res, { ...meta, versions, questions: v ? await loadQuestions(db, v.id, true) : [], currentVersionId: v?.id });
    }
    await activeEnrollment(db, req.user!.id, a.course_id);
    if (a.published_version == null) throw notFound('Assessment');
    const used = (await db.query('SELECT count(*)::int AS n FROM attempts WHERE assessment_id=$1 AND user_id=$2', [id, req.user!.id])).rows[0].n;
    ok(res, { ...meta, attemptsUsed: used });
  }));

  // CSV question import: parsed/validated by the Python utility; returns a PREVIEW (nothing is saved until the author saves the draft).
  r.post('/assessments/:id/import-csv', auth, asyncH(async (req, res) => {
    const id = idParam(req); const a = await assessmentRow(id);
    await assertCourseRole(db, req.user!, a.course_id, ...editRoles);
    const b = parse(z.object({ csv: z.string().min(1).max(1_000_000) }), req.body);
    const out = await ctx.grader.call<{ questions: unknown[]; errors: { line: number; error: string }[]; imported: number; rejected: number }>('/v1/imports/csv', { csv_text: b.csv });
    await audit(db, req.user!.id, 'assessment.import_csv_preview', 'assessment', id, { courseId: a.course_id, imported: out.imported, rejected: out.rejected }, req.id);
    ok(res, out);
  }));

  // Versioned authoring ------------------------------------------------------------------
  r.post('/assessments/:id/versions', auth, asyncH(async (req, res) => {
    const id = idParam(req); const a = await assessmentRow(id);
    await assertCourseRole(db, req.user!, a.course_id, ...editRoles);
    const out = await withTx(db, async (tx) => {
      await tx.query('SELECT 1 FROM assessments WHERE id=$1 FOR UPDATE', [id]);
      const draft = await tx.query(`SELECT 1 FROM assessment_versions WHERE assessment_id=$1 AND status='draft'`, [id]);
      if (draft.rowCount) throw conflict('A draft version already exists', 'DRAFT_EXISTS');
      const last = (await tx.query('SELECT id, version FROM assessment_versions WHERE assessment_id=$1 ORDER BY version DESC LIMIT 1', [id])).rows[0];
      const nv = (await tx.query('INSERT INTO assessment_versions(assessment_id, version, created_by) VALUES ($1,$2,$3) RETURNING id', [id, last.version + 1, req.user!.id])).rows[0];
      for (const q of await loadQuestions(tx, last.id, true)) {
        const nq = (await tx.query('INSERT INTO assessment_questions(version_id, position, prompt, kind, points) VALUES ($1,$2,$3,$4,$5) RETURNING id', [nv.id, q.position, q.prompt, q.kind, q.points])).rows[0];
        for (const [i, o] of q.options.entries()) await tx.query('INSERT INTO question_options(question_id, position, label, is_correct) VALUES ($1,$2,$3,$4)', [nq.id, i, o.label, (o as any).isCorrect]);
      }
      await audit(tx, req.user!.id, 'assessment.new_version', 'assessment', id, { courseId: a.course_id, version: last.version + 1 }, req.id);
      return { versionId: nv.id, version: last.version + 1 };
    });
    ok(res, out, 201);
  }));

  r.put('/assessment-versions/:id/questions', auth, asyncH(async (req, res) => {
    const vid = idParam(req); const v = await versionRow(vid);
    await assertCourseRole(db, req.user!, v.course_id, ...editRoles);
    if (v.status !== 'draft') throw conflict('Only draft versions can be edited; create a new version instead', 'VERSION_IMMUTABLE');
    const b = parse(questionsBody, req.body);
    await withTx(db, async (tx) => {
      const lock = await tx.query('SELECT status FROM assessment_versions WHERE id=$1 FOR UPDATE', [vid]);
      if (lock.rows[0].status !== 'draft') throw conflict('Version was published concurrently', 'VERSION_IMMUTABLE');
      await tx.query('DELETE FROM assessment_questions WHERE version_id=$1', [vid]);
      for (const [qi, q] of b.questions.entries()) {
        const nq = (await tx.query('INSERT INTO assessment_questions(version_id, position, prompt, kind, points) VALUES ($1,$2,$3,$4,$5) RETURNING id', [vid, qi, q.prompt, q.kind, q.points])).rows[0];
        for (const [oi, o] of q.options.entries()) await tx.query('INSERT INTO question_options(question_id, position, label, is_correct) VALUES ($1,$2,$3,$4)', [nq.id, oi, o.label, o.isCorrect]);
      }
      await audit(tx, req.user!.id, 'assessment.questions_saved', 'assessment', v.assessment_id, { courseId: v.course_id, version: v.version, count: b.questions.length }, req.id);
    });
    ok(res, { saved: b.questions.length });
  }));

  r.post('/assessment-versions/:id/publish', auth, asyncH(async (req, res) => {
    const vid = idParam(req); const v = await versionRow(vid);
    await assertCourseRole(db, req.user!, v.course_id, ...editRoles);
    await withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT status FROM assessment_versions WHERE id=$1 FOR UPDATE', [vid])).rows[0];
      if (cur.status !== 'draft') throw conflict('Version is not a draft', 'INVALID_STATE');
      const n = (await tx.query('SELECT count(*)::int AS n FROM assessment_questions WHERE version_id=$1', [vid])).rows[0].n;
      if (n === 0) throw badRequest('Add at least one question before publishing');
      await tx.query(`UPDATE assessment_versions SET status='retired' WHERE assessment_id=$1 AND status='published'`, [v.assessment_id]);
      await tx.query(`UPDATE assessment_versions SET status='published', published_at=now() WHERE id=$1`, [vid]);
      await tx.query('UPDATE assessments SET published_version=$2 WHERE id=$1', [v.assessment_id, v.version]);
      await audit(tx, req.user!.id, 'assessment.publish', 'assessment', v.assessment_id, { courseId: v.course_id, version: v.version }, req.id);
    });
    ok(res, { published: true, version: v.version });
  }));

  // Attempts -------------------------------------------------------------------------------
  r.post('/assessments/:id/attempts', auth, asyncH(async (req, res) => {
    const id = idParam(req); const a = await assessmentRow(id);
    const out = await withTx(db, async (tx) => {
      const e = await activeEnrollment(tx, req.user!.id, a.course_id, true); // serialises concurrent starts for this learner+course
      const open = (await tx.query(`SELECT * FROM attempts WHERE assessment_id=$1 AND user_id=$2 AND status='in_progress'`, [id, req.user!.id])).rows[0];
      if (open) {
        if (open.expires_at && new Date(open.expires_at).getTime() + GRACE_MS < Date.now()) {
          await tx.query(`UPDATE attempts SET status='expired' WHERE id=$1`, [open.id]);
        } else {
          return { attempt: open, created: false };
        }
      }
      const used = await assertEligible(tx, req.user!, a, e.id);
      const vid = (await tx.query('SELECT id FROM assessment_versions WHERE assessment_id=$1 AND version=$2', [id, a.published_version])).rows[0].id;
      const att = (await tx.query(
        `INSERT INTO attempts(assessment_id, version_id, user_id, enrollment_id, attempt_no, expires_at)
         VALUES ($1,$2,$3,$4,$5, CASE WHEN $6::int IS NULL THEN NULL ELSE now() + ($6 || ' minutes')::interval END) RETURNING *`,
        [id, vid, req.user!.id, e.id, used + 1, a.time_limit_min])).rows[0];
      await audit(tx, req.user!.id, 'attempt.start', 'attempt', att.id, { courseId: a.course_id, attemptNo: att.attempt_no }, req.id);
      await activity(tx, req.user!.id, a.course_id, 'attempt_start', { attemptId: att.id });
      return { attempt: att, created: true };
    });
    const questions = await loadQuestions(db, out.attempt.version_id, false);
    ok(res, { attemptId: out.attempt.id, attemptNo: out.attempt.attempt_no, status: out.attempt.status, expiresAt: out.attempt.expires_at, maxAttempts: a.max_attempts, questions }, out.created ? 201 : 200);
  }));

  r.post('/attempts/:id/submit', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const b = parse(submitBody, req.body);
    const outcome = await withTx(db, async (tx) => {
      const at = (await tx.query('SELECT * FROM attempts WHERE id=$1 AND user_id=$2 FOR UPDATE', [id, req.user!.id])).rows[0];
      if (!at) throw notFound('Attempt'); // also hides other users' attempts
      if (at.status !== 'in_progress') return { duplicate: true as const };
      if (at.expires_at && new Date(at.expires_at).getTime() + GRACE_MS < Date.now()) {
        await tx.query(`UPDATE attempts SET status='expired' WHERE id=$1`, [id]);
        return { expired: true as const };
      }
      const qs = await loadQuestions(tx, at.version_id, false);
      const byId = new Map(qs.map((q) => [q.id, q]));
      const seen = new Set<string>();
      for (const ans of b.answers) {
        const q = byId.get(ans.questionId);
        if (!q) throw badRequest('Answer refers to a question that is not part of this attempt');
        if (seen.has(ans.questionId)) throw badRequest('Duplicate answer for a question');
        seen.add(ans.questionId);
        const valid = new Set(q.options.map((o) => o.id));
        if (ans.selectedOptionIds.some((o) => !valid.has(o))) throw badRequest('Selected option does not belong to the question');
        if (q.kind === 'single' && ans.selectedOptionIds.length > 1) throw badRequest('Single-choice question accepts one option');
      }
      const given = new Map(b.answers.map((x) => [x.questionId, [...new Set(x.selectedOptionIds)]]));
      for (const q of qs) {
        await tx.query('INSERT INTO attempt_answers(attempt_id, question_id, selected_option_ids) VALUES ($1,$2,$3)', [id, q.id, given.get(q.id) ?? []]);
      }
      await tx.query(`UPDATE attempts SET status='submitted', submitted_at=now() WHERE id=$1`, [id]);
      await enqueue(tx, 'grade_attempt', { attemptId: id }, { key: `grade:${id}:${at.grading_revision}` });
      await audit(tx, req.user!.id, 'attempt.submit', 'attempt', id, { answered: b.answers.length }, req.id);
      return { submitted: true as const };
    });
    if ('expired' in outcome) throw conflict('The time limit for this attempt has passed', 'ATTEMPT_EXPIRED');
    if ('submitted' in outcome) {
      try { await gradeAttempt(ctx, id); } catch (e) { logger.warn({ attemptId: id, err: String(e) }, 'inline grading failed; job will retry'); }
    }
    ok(res, await attemptView(id, req.user!, false));
  }));

  async function attemptView(id: string, user: AuthUser, staff: boolean) {
    const at = (await db.query(
      `SELECT at.id, at.assessment_id AS "assessmentId", at.attempt_no AS "attemptNo", at.status, at.started_at AS "startedAt", at.submitted_at AS "submittedAt",
              at.points, at.max_points AS "maxPoints", at.score_pct AS "scorePct", at.passed, at.user_id AS "userId", a.title, a.course_id AS "courseId"
         FROM attempts at JOIN assessments a ON a.id=at.assessment_id WHERE at.id=$1`, [id])).rows[0];
    if (!at) throw notFound('Attempt');
    if (at.userId !== user.id && !staff) throw notFound('Attempt');
    return at;
  }

  r.get('/attempts/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const row = (await db.query('SELECT a.course_id, at.user_id FROM attempts at JOIN assessments a ON a.id=at.assessment_id WHERE at.id=$1', [id])).rows[0];
    if (!row) throw notFound('Attempt');
    const staff = row.user_id !== req.user!.id && await hasCourseRole(db, req.user!, row.course_id, ...gradeRoles);
    ok(res, await attemptView(id, req.user!, staff));
  }));

  r.get('/assessments/:id/attempts', auth, asyncH(async (req, res) => {
    const id = idParam(req); const a = await assessmentRow(id);
    const all = req.query.scope === 'all';
    if (all) await assertCourseRole(db, req.user!, a.course_id, ...gradeRoles);
    else await activeEnrollment(db, req.user!.id, a.course_id);
    const rows = (await db.query(
      `SELECT at.id, at.attempt_no AS "attemptNo", at.status, at.submitted_at AS "submittedAt", at.score_pct AS "scorePct", at.passed, u.full_name AS "learnerName", at.user_id AS "userId"
         FROM attempts at JOIN users u ON u.id=at.user_id WHERE at.assessment_id=$1 AND ($2::boolean OR at.user_id=$3) ORDER BY at.started_at DESC LIMIT 200`, [id, all, req.user!.id])).rows;
    ok(res, rows);
  }));

  // Re-evaluation: re-runs deterministic grading for an attempt; never accepts a client-supplied score.
  r.post('/attempts/:id/regrade', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
    const at = (await db.query('SELECT at.status, at.grading_revision, a.course_id FROM attempts at JOIN assessments a ON a.id=at.assessment_id WHERE at.id=$1', [id])).rows[0];
    if (!at) throw notFound('Attempt');
    if (!(await hasCourseRole(db, req.user!, at.course_id, ...gradeRoles))) throw forbidden('Only assessors/instructors of this course can re-evaluate');
    await withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT status, grading_revision FROM attempts WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (cur.status !== 'graded') throw conflict('Only graded attempts can be re-evaluated', 'INVALID_STATE');
      await tx.query(`UPDATE attempts SET status='regrade_pending' WHERE id=$1`, [id]);
      await enqueue(tx, 'grade_attempt', { attemptId: id }, { key: `grade:${id}:${cur.grading_revision}` });
      await audit(tx, req.user!.id, 'attempt.regrade_requested', 'attempt', id, { courseId: at.course_id, reason: b.reason }, req.id);
    });
    try { await gradeAttempt(ctx, id); } catch (e) { logger.warn({ attemptId: id, err: String(e) }, 'inline regrade failed; job will retry'); }
    ok(res, await attemptView(id, req.user!, true));
  }));

  return r;
}

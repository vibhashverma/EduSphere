import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { withTx } from '../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { authenticate, isAdmin, requireRole } from '../http/auth.js';
import { asyncH, idParam, ok, pageMeta, pageQuery, parse } from '../http/common.js';
import { assertCourseRole, audit, courseOf, editRoles, hasCourseRole, viewStaffRoles } from '../http/policy.js';
import { notify } from './notify.js';

const slugify = (t: string) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'course';

const courseBody = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10_000).default(''),
  sequential: z.boolean().default(true),
  priceCents: z.number().int().min(0).max(1_000_000).default(0),
});
const topicBody = z.object({ title: z.string().trim().min(1).max(200), position: z.number().int().min(0).optional() });
const lessonBody = z.object({
  title: z.string().trim().min(1).max(200),
  position: z.number().int().min(0).optional(),
  contentType: z.enum(['text', 'video', 'file']).default('text'),
  body: z.string().max(100_000).default(''),
  videoId: z.string().uuid().nullable().optional(),
  fileId: z.string().uuid().nullable().optional(),
  durationMin: z.number().int().min(0).max(1000).default(5),
});

export function coursesRouter(ctx: Ctx) {
  const r = Router();
  const auth = authenticate(ctx);
  const { db } = ctx;

  // Public catalog: published courses only, paginated, searchable, filterable.
  r.get('/courses', asyncH(async (req, res) => {
    const q = parse(pageQuery.extend({ q: z.string().max(100).optional(), free: z.enum(['true', 'false']).optional() }), req.query);
    const where = [`c.status='published'`]; const params: unknown[] = [];
    if (q.q) { params.push(`%${q.q.replace(/[%_\\]/g, '\\$&')}%`); where.push(`(c.title ILIKE $${params.length} OR c.description ILIKE $${params.length})`); }
    if (q.free) where.push(q.free === 'true' ? 'c.price_cents = 0' : 'c.price_cents > 0');
    const total = (await db.query(`SELECT count(*)::int AS n FROM courses c WHERE ${where.join(' AND ')}`, params)).rows[0].n;
    const rows = (await db.query(
      `SELECT c.id, c.slug, c.title, c.description, c.price_cents AS "priceCents", c.currency, u.full_name AS "ownerName",
              (SELECT count(*)::int FROM lessons l WHERE l.course_id=c.id) AS "lessonCount",
              (SELECT count(*)::int FROM enrollments e WHERE e.course_id=c.id AND e.status<>'cancelled') AS "enrolledCount"
         FROM courses c JOIN users u ON u.id=c.owner_id WHERE ${where.join(' AND ')}
        ORDER BY c.published_at DESC NULLS LAST, c.id LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, params)).rows;
    ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
  }));

  // Courses I can edit/assess (staff view).
  r.get('/manage/courses', auth, requireRole('instructor', 'author', 'assessor', 'admin'), asyncH(async (req, res) => {
    const u = req.user!;
    const rows = (await db.query(
      `SELECT DISTINCT c.id, c.title, c.status, c.slug, c.current_version AS "currentVersion", c.price_cents AS "priceCents", c.updated_at AS "updatedAt",
              (SELECT count(*)::int FROM enrollments e WHERE e.course_id=c.id AND e.status<>'cancelled') AS "enrolledCount"
         FROM courses c LEFT JOIN course_staff s ON s.course_id=c.id AND s.user_id=$1
        WHERE $2::boolean OR c.owner_id=$1 OR s.user_id IS NOT NULL ORDER BY c.updated_at DESC`, [u.id, isAdmin(u)])).rows;
    ok(res, rows);
  }));

  r.post('/courses', auth, requireRole('instructor', 'author', 'admin'), asyncH(async (req, res) => {
    const b = parse(courseBody, req.body);
    const id = await withTx(db, async (tx) => {
      const base = slugify(b.title);
      const row = (await tx.query(
        `INSERT INTO courses(slug, title, description, owner_id, sequential, price_cents) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [`${base}-${randomBytes(3).toString('hex')}`, b.title, b.description, req.user!.id, b.sequential, b.priceCents])).rows[0];
      await audit(tx, req.user!.id, 'course.create', 'course', row.id, { title: b.title }, req.id);
      return row.id as string;
    });
    ok(res, { id }, 201);
  }));

  r.get('/courses/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    const c = (await db.query(
      `SELECT c.id, c.slug, c.title, c.description, c.status, c.sequential, c.price_cents AS "priceCents", c.currency, c.current_version AS "currentVersion",
              c.owner_id AS "ownerId", u.full_name AS "ownerName"
         FROM courses c JOIN users u ON u.id=c.owner_id WHERE c.id=$1`, [id])).rows[0];
    if (!c) throw notFound('Course');
    const staff = await hasCourseRole(db, req.user!, id, ...viewStaffRoles);
    if (c.status !== 'published' && !staff) throw notFound('Course'); // hide unpublished courses
    const outline = (await db.query(
      `SELECT t.id AS "topicId", t.title AS "topicTitle", t.position AS "topicPosition", l.id AS "lessonId", l.title, l.position, l.content_type AS "contentType", l.duration_min AS "durationMin"
         FROM topics t LEFT JOIN lessons l ON l.topic_id=t.id WHERE t.course_id=$1 ORDER BY t.position, t.id, l.position, l.id`, [id])).rows;
    const topics: { id: string; title: string; position: number; lessons: unknown[] }[] = [];
    for (const row of outline) {
      let t = topics.find((x) => x.id === row.topicId);
      if (!t) { t = { id: row.topicId, title: row.topicTitle, position: row.topicPosition, lessons: [] }; topics.push(t); }
      if (row.lessonId) t.lessons.push({ id: row.lessonId, title: row.title, position: row.position, contentType: row.contentType, durationMin: row.durationMin });
    }
    const enr = (await db.query(`SELECT id, status FROM enrollments WHERE user_id=$1 AND course_id=$2`, [req.user!.id, id])).rows[0];
    ok(res, { ...c, topics, isStaff: staff, enrollment: enr ?? null });
  }));

  r.patch('/courses/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    await assertCourseRole(db, req.user!, id, ...editRoles);
    const b = parse(courseBody.partial(), req.body);
    await withTx(db, async (tx) => {
      await tx.query(
        `UPDATE courses SET title=COALESCE($2,title), description=COALESCE($3,description), sequential=COALESCE($4,sequential),
                price_cents=COALESCE($5,price_cents), updated_at=now() WHERE id=$1`, [id, b.title ?? null, b.description ?? null, b.sequential ?? null, b.priceCents ?? null]);
      await audit(tx, req.user!.id, 'course.update', 'course', id, b, req.id);
    });
    ok(res, { id });
  }));

  // Workflow: draft -> in_review (author) -> published (instructor/admin) -> archived
  r.post('/courses/:id/submit-review', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    await assertCourseRole(db, req.user!, id, ...editRoles);
    const c = await courseOf(db, id);
    if (c.status !== 'draft') throw conflict(`Course is ${c.status}; only drafts can be submitted for review`, 'INVALID_STATE');
    await withTx(db, async (tx) => {
      await tx.query(`UPDATE courses SET status='in_review', updated_at=now() WHERE id=$1`, [id]);
      await audit(tx, req.user!.id, 'course.submit_review', 'course', id, {}, req.id);
      const reviewers = await tx.query(`SELECT user_id FROM course_staff WHERE course_id=$1 AND role='instructor'`, [id]);
      for (const rv of [...reviewers.rows.map((x) => x.user_id), c.owner_id]) {
        if (rv !== req.user!.id) await notify(tx, rv, 'course.review', 'Course ready for review', `"${c.title}" was submitted for review.`, `review:${id}:${Date.now()}`);
      }
    });
    ok(res, { status: 'in_review' });
  }));

  r.post('/courses/:id/publish', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    if (!(await hasCourseRole(db, req.user!, id, 'instructor'))) throw forbidden('Only an instructor of this course (or an admin) can publish');
    const result = await withTx(db, async (tx) => {
      const c = (await tx.query('SELECT status, current_version FROM courses WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!c) throw notFound('Course');
      if (c.status === 'archived') throw conflict('Archived courses cannot be published', 'INVALID_STATE');
      const lessons = (await tx.query('SELECT count(*)::int AS n FROM lessons WHERE course_id=$1', [id])).rows[0].n;
      if (lessons === 0) throw badRequest('Add at least one lesson before publishing');
      const version = c.current_version + 1;
      const snap = (await tx.query(
        `SELECT jsonb_build_object(
           'topics', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'position',t.position,
               'lessons', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',l.id,'title',l.title,'position',l.position,'contentType',l.content_type) ORDER BY l.position) FROM lessons l WHERE l.topic_id=t.id),'[]'::jsonb)) ORDER BY t.position) FROM topics t WHERE t.course_id=$1),'[]'::jsonb),
           'assessments', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'publishedVersion',a.published_version)) FROM assessments a WHERE a.course_id=$1),'[]'::jsonb)) AS s`, [id])).rows[0].s;
      await tx.query('INSERT INTO course_versions(course_id, version, snapshot, note, created_by) VALUES ($1,$2,$3,$4,$5)',
        [id, version, JSON.stringify(snap), typeof req.body?.note === 'string' ? req.body.note.slice(0, 500) : '', req.user!.id]);
      await tx.query(`UPDATE courses SET status='published', current_version=$2, published_at=COALESCE(published_at, now()), updated_at=now() WHERE id=$1`, [id, version]);
      await audit(tx, req.user!.id, 'course.publish', 'course', id, { version }, req.id);
      return { status: 'published', version };
    });
    ok(res, result);
  }));

  r.post('/courses/:id/archive', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    if (!(await hasCourseRole(db, req.user!, id, 'instructor'))) throw forbidden();
    await withTx(db, async (tx) => {
      await tx.query(`UPDATE courses SET status='archived', updated_at=now() WHERE id=$1`, [id]);
      await audit(tx, req.user!.id, 'course.archive', 'course', id, {}, req.id);
    });
    ok(res, { status: 'archived' });
  }));

  // Course change history (versions + audited changes).
  r.get('/courses/:id/history', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    await assertCourseRole(db, req.user!, id, ...viewStaffRoles);
    const versions = (await db.query(`SELECT v.version, v.note, v.created_at AS "createdAt", u.full_name AS "createdBy" FROM course_versions v JOIN users u ON u.id=v.created_by WHERE v.course_id=$1 ORDER BY v.version DESC`, [id])).rows;
    const changes = (await db.query(
      `SELECT a.action, a.entity_type AS "entityType", a.details, a.created_at AS "createdAt", u.full_name AS actor FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id
        WHERE (a.entity_type='course' AND a.entity_id=$1) OR (a.details->>'courseId')=$1 ORDER BY a.id DESC LIMIT 100`, [id])).rows;
    ok(res, { versions, changes });
  }));

  r.get('/courses/:id/version/:version', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    await assertCourseRole(db, req.user!, id, ...viewStaffRoles);
    const v = (await db.query('SELECT version, snapshot, note, created_at AS "createdAt" FROM course_versions WHERE course_id=$1 AND version=$2', [id, Number(req.params.version)])).rows[0];
    if (!v) throw notFound('Version');
    ok(res, v);
  }));

  // Staff management (admin or owning instructor).
  r.put('/courses/:id/staff', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    if (!(await hasCourseRole(db, req.user!, id, 'instructor'))) throw forbidden();
    const b = parse(z.object({ staff: z.array(z.object({ userId: z.string().uuid(), role: z.enum(['instructor', 'author', 'assessor']) })).max(50) }), req.body);
    await withTx(db, async (tx) => {
      await tx.query('DELETE FROM course_staff WHERE course_id=$1', [id]);
      for (const s of b.staff) {
        const has = await tx.query('SELECT 1 FROM user_roles WHERE user_id=$1 AND role=$2', [s.userId, s.role]);
        if (!has.rowCount) throw badRequest(`User ${s.userId} does not hold the global role ${s.role}`);
        await tx.query('INSERT INTO course_staff(course_id,user_id,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, s.userId, s.role]);
      }
      await audit(tx, req.user!.id, 'course.staff_update', 'course', id, { count: b.staff.length, courseId: id }, req.id);
    });
    ok(res, { updated: true });
  }));
  r.get('/courses/:id/staff', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    await assertCourseRole(db, req.user!, id, ...viewStaffRoles);
    ok(res, (await db.query(`SELECT s.user_id AS "userId", s.role, u.full_name AS "fullName", u.email FROM course_staff s JOIN users u ON u.id=s.user_id WHERE s.course_id=$1`, [id])).rows);
  }));

  // Topics ---------------------------------------------------------------------------
  r.post('/courses/:id/topics', auth, asyncH(async (req, res) => {
    const id = idParam(req);
    await assertCourseRole(db, req.user!, id, ...editRoles);
    const b = parse(topicBody, req.body);
    const row = await withTx(db, async (tx) => {
      const pos = b.position ?? (await tx.query('SELECT COALESCE(max(position)+1,0)::int AS p FROM topics WHERE course_id=$1', [id])).rows[0].p;
      const t = (await tx.query('INSERT INTO topics(course_id,title,position) VALUES ($1,$2,$3) RETURNING id', [id, b.title, pos])).rows[0];
      await audit(tx, req.user!.id, 'topic.create', 'topic', t.id, { courseId: id, title: b.title }, req.id);
      return t;
    });
    ok(res, row, 201);
  }));

  async function topicCourse(topicId: string): Promise<string> {
    const t = (await db.query('SELECT course_id FROM topics WHERE id=$1', [topicId])).rows[0];
    if (!t) throw notFound('Topic');
    return t.course_id;
  }

  r.patch('/topics/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req); const courseId = await topicCourse(id);
    await assertCourseRole(db, req.user!, courseId, ...editRoles);
    const b = parse(topicBody.partial(), req.body);
    await db.query('UPDATE topics SET title=COALESCE($2,title), position=COALESCE($3,position) WHERE id=$1', [id, b.title ?? null, b.position ?? null]);
    await audit(db, req.user!.id, 'topic.update', 'topic', id, { ...b, courseId }, req.id);
    ok(res, { id });
  }));
  r.delete('/topics/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req); const courseId = await topicCourse(id);
    await assertCourseRole(db, req.user!, courseId, ...editRoles);
    await db.query('DELETE FROM topics WHERE id=$1', [id]);
    await audit(db, req.user!.id, 'topic.delete', 'topic', id, { courseId }, req.id);
    ok(res, { deleted: true });
  }));

  // Lessons ----------------------------------------------------------------------------
  r.post('/topics/:id/lessons', auth, asyncH(async (req, res) => {
    const topicId = idParam(req); const courseId = await topicCourse(topicId);
    await assertCourseRole(db, req.user!, courseId, ...editRoles);
    const b = parse(lessonBody, req.body);
    if (b.contentType === 'video' && b.videoId) {
      const v = await db.query('SELECT 1 FROM videos WHERE id=$1 AND course_id=$2', [b.videoId, courseId]);
      if (!v.rowCount) throw badRequest('Video does not belong to this course');
    }
    const row = await withTx(db, async (tx) => {
      const pos = b.position ?? (await tx.query('SELECT COALESCE(max(position)+1,0)::int AS p FROM lessons WHERE topic_id=$1', [topicId])).rows[0].p;
      const l = (await tx.query(
        `INSERT INTO lessons(topic_id, course_id, title, position, content_type, body, video_id, file_id, duration_min) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [topicId, courseId, b.title, pos, b.contentType, b.body, b.videoId ?? null, b.fileId ?? null, b.durationMin])).rows[0];
      await audit(tx, req.user!.id, 'lesson.create', 'lesson', l.id, { courseId, title: b.title }, req.id);
      return l;
    });
    ok(res, row, 201);
  }));

  async function lessonRow(id: string) {
    const l = (await db.query('SELECT * FROM lessons WHERE id=$1', [id])).rows[0];
    if (!l) throw notFound('Lesson');
    return l as { id: string; course_id: string; topic_id: string };
  }

  r.patch('/lessons/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req); const l = await lessonRow(id);
    await assertCourseRole(db, req.user!, l.course_id, ...editRoles);
    const b = parse(lessonBody.partial(), req.body);
    await db.query(
      `UPDATE lessons SET title=COALESCE($2,title), position=COALESCE($3,position), content_type=COALESCE($4,content_type), body=COALESCE($5,body),
              video_id=CASE WHEN $6::boolean THEN $7 ELSE video_id END, duration_min=COALESCE($8,duration_min), updated_at=now() WHERE id=$1`,
      [id, b.title ?? null, b.position ?? null, b.contentType ?? null, b.body ?? null, b.videoId !== undefined, b.videoId ?? null, b.durationMin ?? null]);
    await audit(db, req.user!.id, 'lesson.update', 'lesson', id, { courseId: l.course_id, fields: Object.keys(b) }, req.id);
    ok(res, { id });
  }));
  r.delete('/lessons/:id', auth, asyncH(async (req, res) => {
    const id = idParam(req); const l = await lessonRow(id);
    await assertCourseRole(db, req.user!, l.course_id, ...editRoles);
    await db.query('DELETE FROM lessons WHERE id=$1', [id]);
    await audit(db, req.user!.id, 'lesson.delete', 'lesson', id, { courseId: l.course_id }, req.id);
    ok(res, { deleted: true });
  }));

  r.put('/lessons/:id/prerequisites', auth, asyncH(async (req, res) => {
    const id = idParam(req); const l = await lessonRow(id);
    await assertCourseRole(db, req.user!, l.course_id, ...editRoles);
    const b = parse(z.object({ prerequisiteIds: z.array(z.string().uuid()).max(20) }), req.body);
    await withTx(db, async (tx) => {
      const valid = await tx.query('SELECT id FROM lessons WHERE course_id=$1 AND id = ANY($2)', [l.course_id, b.prerequisiteIds]);
      if (valid.rowCount !== new Set(b.prerequisiteIds).size) throw badRequest('Prerequisites must be lessons of the same course');
      // cycle detection: would any prerequisite (transitively) depend on this lesson?
      const edges = (await tx.query(`SELECT lp.lesson_id, lp.prerequisite_lesson_id FROM lesson_prerequisites lp JOIN lessons x ON x.id=lp.lesson_id WHERE x.course_id=$1 AND lp.lesson_id<>$2`, [l.course_id, id])).rows;
      const g = new Map<string, string[]>();
      for (const e of edges) g.set(e.lesson_id, [...(g.get(e.lesson_id) ?? []), e.prerequisite_lesson_id]);
      const seen = new Set<string>(); const stack = [...b.prerequisiteIds];
      while (stack.length) {
        const n = stack.pop()!;
        if (n === id) throw badRequest('Prerequisite cycle detected');
        if (seen.has(n)) continue; seen.add(n); stack.push(...(g.get(n) ?? []));
      }
      await tx.query('DELETE FROM lesson_prerequisites WHERE lesson_id=$1', [id]);
      for (const p of new Set(b.prerequisiteIds)) await tx.query('INSERT INTO lesson_prerequisites(lesson_id, prerequisite_lesson_id) VALUES ($1,$2)', [id, p]);
      await audit(tx, req.user!.id, 'lesson.prerequisites', 'lesson', id, { courseId: l.course_id, prerequisiteIds: b.prerequisiteIds }, req.id);
    });
    ok(res, { updated: true });
  }));
  r.get('/lessons/:id/prerequisites', auth, asyncH(async (req, res) => {
    const id = idParam(req); const l = await lessonRow(id);
    await assertCourseRole(db, req.user!, l.course_id, ...viewStaffRoles);
    ok(res, (await db.query('SELECT prerequisite_lesson_id AS id FROM lesson_prerequisites WHERE lesson_id=$1', [id])).rows.map((x) => x.id));
  }));

  return r;
}

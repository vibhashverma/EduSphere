import type { AuthUser } from '../context.js';
import type { Q } from '../db/pool.js';
import { forbidden, notFound } from '../errors.js';
import { isAdmin } from './auth.js';

export type StaffRole = 'instructor' | 'author' | 'assessor';

export async function courseOf(q: Q, courseId: string) {
  const r = await q.query('SELECT id, owner_id, status, sequential, price_cents, current_version, title FROM courses WHERE id=$1', [courseId]);
  if (!r.rows[0]) throw notFound('Course');
  return r.rows[0] as { id: string; owner_id: string; status: string; sequential: boolean; price_cents: number; current_version: number; title: string };
}

/** Resource-level check: admin, or holds the global role AND is owner / assigned staff of THIS course. */
export async function hasCourseRole(q: Q, user: AuthUser, courseId: string, ...roles: StaffRole[]): Promise<boolean> {
  if (isAdmin(user)) return true;
  const course = await courseOf(q, courseId);
  const globalOk = roles.filter((r) => user.roles.includes(r));
  if (!globalOk.length) return false;
  if (course.owner_id === user.id && (globalOk.includes('instructor') || globalOk.includes('author'))) return true;
  const r = await q.query('SELECT 1 FROM course_staff WHERE course_id=$1 AND user_id=$2 AND role = ANY($3)', [courseId, user.id, globalOk]);
  return r.rowCount! > 0;
}

export async function assertCourseRole(q: Q, user: AuthUser, courseId: string, ...roles: StaffRole[]) {
  if (!(await hasCourseRole(q, user, courseId, ...roles))) throw forbidden('You are not assigned to this course');
}

export const editRoles: StaffRole[] = ['instructor', 'author'];
export const gradeRoles: StaffRole[] = ['assessor', 'instructor'];
export const viewStaffRoles: StaffRole[] = ['instructor', 'author', 'assessor'];

export async function activeEnrollment(q: Q, userId: string, courseId: string, lock = false) {
  const r = await q.query(
    `SELECT id, status FROM enrollments WHERE user_id=$1 AND course_id=$2 ${lock ? 'FOR UPDATE' : ''}`, [userId, courseId]);
  const e = r.rows[0] as { id: string; status: string } | undefined;
  if (!e || e.status === 'cancelled') throw forbidden('You are not enrolled in this course', 'NOT_ENROLLED');
  return e;
}

export async function audit(q: Q, actorId: string | null, action: string, entityType: string, entityId: string | null, details: object = {}, requestId?: string) {
  await q.query('INSERT INTO audit_logs(actor_id, action, entity_type, entity_id, details, request_id) VALUES ($1,$2,$3,$4,$5,$6)',
    [actorId, action, entityType, entityId, JSON.stringify(details), requestId ?? null]);
}

export async function activity(q: Q, userId: string, courseId: string | null, type: string, meta: object = {}) {
  await q.query('INSERT INTO activity_events(user_id, course_id, type, meta) VALUES ($1,$2,$3,$4)', [userId, courseId, type, JSON.stringify(meta)]);
}

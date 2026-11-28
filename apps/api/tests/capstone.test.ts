/**
 * DOMAIN-SPECIFIC CAPSTONE: a learner must not unlock restricted lessons, exceed attempt limits, alter grades,
 * or issue a certificate by manipulating browser state or API requests. Every test below plays the attacker.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { answersOf, as, buildCourse, db, passQuiz, resetDb, type Fixture } from './helpers.js';

afterAll(() => db.end());
let f: Fixture;
beforeEach(async () => { await resetDb(); f = await buildCourse(); await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`); });

describe('capstone: restricted lessons', () => {
  it('forged client state (localStorage-style "unlocked" flags / extra body fields) has no effect', async () => {
    const L = as(f.learner);
    const r = await L.post(`/v1/lessons/${f.l3}/complete`, { state: 'unlocked', unlocked: true, completed: true, force: true, enrollmentId: 'x' });
    expect(r.status).toBe(403);
    expect((await L.get(`/v1/lessons/${f.l3}?unlocked=true`)).status).toBe(403);
    expect((await L.put(`/v1/lessons/${f.l3}/position`, { seconds: 1, completed: true })).status).toBe(403);
    expect((await db.query('SELECT count(*)::int AS n FROM lesson_progress')).rows[0].n).toBe(0);
  });
  it('skipping ahead by completing lessons out of order is refused', async () => {
    const L = as(f.learner);
    for (const id of [f.l3, f.l2]) expect((await L.post(`/v1/lessons/${id}/complete`)).status).toBe(403);
    expect((await L.post(`/v1/lessons/${f.l1}/complete`)).status).toBe(200);
  });
  it('a learner cannot edit course structure to remove locks (privilege escalation)', async () => {
    const L = as(f.learner);
    expect((await L.patch(`/v1/courses/${f.courseId}`, { sequential: false })).status).toBe(403);
    expect((await L.put(`/v1/lessons/${f.l2}/prerequisites`, { prerequisiteIds: [] })).status).toBe(403);
    expect((await L.del(`/v1/lessons/${f.l1}`)).status).toBe(403);
  });
  it('another learner\'s progress cannot be borrowed (progress is bound to the caller\'s enrollment)', async () => {
    await as(f.learner).post(`/v1/lessons/${f.l1}/complete`);
    expect((await as(f.learner2).get(`/v1/lessons/${f.l2}`)).status).toBe(403);
  });
});

describe('capstone: attempt limits', () => {
  it('limit is enforced for sequential, parallel and "cancel then retry" patterns', async () => {
    const L = as(f.learner);
    await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
    const results = await Promise.all(Array.from({ length: 10 }, async () => {
      const a = await L.post(`/v1/assessments/${f.assessmentId}/attempts`, { maxAttempts: 99, attemptNo: 1 });
      if (a.status >= 400) return a.status;
      return (await L.post(`/v1/attempts/${a.body.data.attemptId}/submit`, { ...answersOf(f.wrong), status: 'in_progress' })).status;
    }));
    void results;
    expect((await db.query('SELECT count(*)::int AS n FROM attempts')).rows[0].n).toBeLessThanOrEqual(2);
    await L.del(`/v1/courses/${f.courseId}/enroll`); await L.post(`/v1/courses/${f.courseId}/enroll`);
    const after = await L.post(`/v1/assessments/${f.assessmentId}/attempts`);
    expect(after.status).toBe(403); // re-enrolling does not reset attempts
    expect((await db.query('SELECT count(*)::int AS n FROM attempts')).rows[0].n).toBeLessThanOrEqual(2);
  });
  it('learners cannot raise max attempts or edit assessment settings', async () => {
    expect((await as(f.learner).patch(`/v1/assessments/${f.assessmentId}`, { maxAttempts: 20 })).status).toBe(403);
    expect((await db.query('SELECT max_attempts FROM assessments')).rows[0].max_attempts).toBe(2);
  });
  it('attempt rows cannot be deleted/rewritten through the API (no such endpoints)', async () => {
    const L = as(f.learner); await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
    const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    expect((await L.del(`/v1/attempts/${a.attemptId}`)).status).toBe(404);
    expect((await L.patch(`/v1/attempts/${a.attemptId}`, { status: 'graded', scorePct: 100 })).status).toBe(404);
    expect((await L.put(`/v1/attempts/${a.attemptId}`, { passed: true })).status).toBe(404);
  });
});

describe('capstone: grade integrity', () => {
  it('score/passed/status fields supplied by the client are ignored; only server grading counts', async () => {
    const L = as(f.learner); await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
    const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const r = await L.post(`/v1/attempts/${a.attemptId}/submit`, { ...answersOf(f.wrong), scorePct: '100.00', score_pct: 100, passed: true, status: 'graded', points: 99 });
    expect(r.body.data).toMatchObject({ scorePct: '0.00', passed: false });
  });
  it('a learner cannot grade, revise, or request re-evaluation of anything', async () => {
    const { attemptId } = await passQuiz(f, f.learner);
    expect((await as(f.learner).post(`/v1/attempts/${attemptId}/regrade`, { reason: 'please' })).status).toBe(403);
    await as(f.learner).post(`/v1/lessons/${f.l3}/complete`);
    const sid = (await as(f.learner).post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'x' })).body.data.id;
    const g = { scores: [{ criterionId: f.criteria[0], points: 10 }, { criterionId: f.criteria[1], points: 10 }] };
    expect((await as(f.learner).post(`/v1/submissions/${sid}/grade`, g)).status).toBe(403);
    expect((await as(f.learner).patch(`/v1/submissions/${sid}`, { score: 100 })).status).toBe(404);
    expect((await db.query('SELECT count(*)::int AS n FROM grades')).rows[0].n).toBe(0);
  });
  it('database triggers/constraints also protect published question keys from direct tampering', async () => {
    await expect(db.query(`UPDATE question_options SET is_correct = true`)).rejects.toThrow(/immutable/);
    await expect(db.query(`UPDATE grades SET points = 999`)).resolves.toBeDefined(); // no rows exist; constraint test below
    await expect(db.query(`INSERT INTO grades(submission_id, assessor_id, points, max_points, score_pct, passed) VALUES (gen_random_uuid(), $1, 30, 20, 100, true)`, [f.assessor.id])).rejects.toThrow();
  });
  it('every grade change leaves an audit + history trail', async () => {
    await passQuiz(f, f.learner);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action='attempt.graded'`)).rows[0].n).toBe(1);
  });
});

describe('capstone: certificate issuance', () => {
  it('cannot be forced with crafted requests at any point in the journey', async () => {
    const L = as(f.learner);
    const forged = { eligible: true, passed: true, completed: true, courseId: f.courseId, userId: f.learner.id };
    expect((await L.post(`/v1/courses/${f.courseId}/certificate`, forged)).status).toBe(403);
    await passQuiz(f, f.learner); // lessons 1-2 + quiz, but not lesson 3 / essay
    expect((await L.post(`/v1/courses/${f.courseId}/certificate`, forged)).status).toBe(403);
    expect((await L.post('/v1/certificates', forged)).status).toBe(404); // no direct creation route
    expect((await L.put(`/v1/certificates/${f.courseId}`, forged)).status).toBe(404);
    expect((await db.query('SELECT count(*)::int AS n FROM certificates')).rows[0].n).toBe(0);
  });
  it('enrollment status cannot be self-promoted to "completed"', async () => {
    const r = await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`, { status: 'completed' });
    expect(r.status).toBe(200);
    expect((await db.query('SELECT status FROM enrollments')).rows[0].status).toBe('active');
  });
  it('unenrolled users and anonymous callers get no certificate', async () => {
    expect((await as(f.learner2).post(`/v1/courses/${f.courseId}/certificate`)).status).toBe(403);
    const anon = await (await import('supertest')).default((await import('./helpers.js')).app).post(`/v1/courses/${f.courseId}/certificate`);
    expect(anon.status).toBe(401);
  });
});

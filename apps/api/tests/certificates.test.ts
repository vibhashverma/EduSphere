import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appWith, as, buildCourse, db, deadGrader, makeUser, passQuiz, resetDb, type Fixture } from './helpers.js';

afterAll(() => db.end());
let f: Fixture;
beforeEach(async () => { await resetDb(); f = await buildCourse(); });

/** Completes everything required: quiz passed, L3 done, essay graded with `pts` per criterion. */
async function finishCourse(pts = 9) {
  await passQuiz(f, f.learner);
  const L = as(f.learner);
  await L.post(`/v1/lessons/${f.l3}/complete`);
  const sid = (await L.post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'essay' })).body.data.id;
  await as(f.assessor).post(`/v1/submissions/${sid}/grade`, { scores: [{ criterionId: f.criteria[0], points: pts }, { criterionId: f.criteria[1], points: pts }], feedback: 'ok' });
}

describe('certificate eligibility & issuance (server-side)', () => {
  it('is refused with a per-requirement breakdown when requirements are unmet', async () => {
    await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`);
    const r = await as(f.learner).post(`/v1/courses/${f.courseId}/certificate`);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('CERTIFICATE_NOT_ELIGIBLE');
    expect(r.body.error.details).toMatchObject({ eligible: false, lessons: { done: 0, total: 3 } });
    expect((await db.query('SELECT count(*)::int AS n FROM certificates')).rows[0].n).toBe(0);
  });
  it('is refused when only lessons are done but the quiz/assignment is outstanding', async () => {
    const { } = await passQuiz(f, f.learner);
    await as(f.learner).post(`/v1/lessons/${f.l3}/complete`);
    const e = (await as(f.learner).get(`/v1/courses/${f.courseId}/certificate/eligibility`)).body.data;
    expect(e.eligible).toBe(false); expect(e.assessments[0].passed).toBe(true); expect(e.assignments[0].passed).toBe(false);
  });
  it('a failing assignment grade keeps the learner ineligible', async () => {
    await finishCourse(2);
    expect((await as(f.learner).post(`/v1/courses/${f.courseId}/certificate`)).status).toBe(403);
  });
  it('issues once when everything is met; Python prepares data; later calls are idempotent', async () => {
    await finishCourse();
    const L = as(f.learner);
    const a = await L.post(`/v1/courses/${f.courseId}/certificate`);
    expect(a.status).toBe(201); expect(a.body.data.serial).toMatch(/^EDU-\d{4}-[0-9A-F]{8}$/);
    const b = await L.post(`/v1/courses/${f.courseId}/certificate`);
    expect(b.status).toBe(200); expect(b.body.data).toMatchObject({ alreadyIssued: true, serial: a.body.data.serial });
    const row = (await db.query('SELECT data FROM certificates')).rows[0].data;
    expect(row.recipient).toBe('Lena Learner'); expect(row.checksum).toHaveLength(64); expect(row.grade_summary).toMatch(/3 lessons completed/);
    expect((await db.query(`SELECT status FROM enrollments`)).rows[0].status).toBe('completed');
  });
  it('concurrent issuance requests create exactly one certificate', async () => {
    await finishCourse();
    const L = as(f.learner);
    const rs = await Promise.all(Array.from({ length: 6 }, () => L.post(`/v1/courses/${f.courseId}/certificate`)));
    expect(rs.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect(new Set(rs.map((r) => r.body.data.serial)).size).toBe(1);
    expect((await db.query('SELECT count(*)::int AS n FROM certificates')).rows[0].n).toBe(1);
  });
  it('request body cannot influence eligibility or content', async () => {
    await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`);
    const r = await as(f.learner).post(`/v1/courses/${f.courseId}/certificate`, { eligible: true, passed: true, userId: f.learner2.id, recipient: 'Forged' });
    expect(r.status).toBe(403);
  });
  it('requires an enrollment; other learners cannot obtain someone else\'s certificate', async () => {
    await finishCourse();
    await as(f.learner).post(`/v1/courses/${f.courseId}/certificate`);
    expect((await as(f.learner2).post(`/v1/courses/${f.courseId}/certificate`)).body.error.code).toBe('NOT_ENROLLED');
    expect((await as(f.learner2).get('/v1/me/certificates')).body.data).toEqual([]);
    expect((await as(f.learner).get('/v1/me/certificates')).body.data).toHaveLength(1);
  });
  it('fails safely (503) without side effects if the certificate service is down; retry then succeeds', async () => {
    await finishCourse();
    const r = await request(appWith(deadGrader)).post(`/v1/courses/${f.courseId}/certificate`).set('Authorization', `Bearer ${f.learner.token}`);
    expect(r.status).toBe(503);
    expect((await db.query('SELECT count(*)::int AS n FROM certificates')).rows[0].n).toBe(0);
    expect((await as(f.learner).post(`/v1/courses/${f.courseId}/certificate`)).status).toBe(201);
  });
  it('public verification returns minimal data; revocation invalidates; only admins can revoke', async () => {
    await finishCourse();
    const issued = (await as(f.learner).post(`/v1/courses/${f.courseId}/certificate`)).body.data;
    const v = await request((await import('./helpers.js')).app).get(`/v1/certificates/verify/${issued.verificationCode}`);
    expect(v.status).toBe(200); expect(v.body.data).toMatchObject({ valid: true, recipient: 'Lena Learner', courseTitle: 'Test Course' });
    expect(Object.keys(v.body.data).sort()).toEqual(['courseTitle', 'issuedAt', 'recipient', 'revokedAt', 'serial', 'valid']);
    expect((await request((await import('./helpers.js')).app).get('/v1/certificates/verify/NOTACODE')).status).toBe(404);
    expect((await request((await import('./helpers.js')).app).get(`/v1/certificates/verify/${'0'.repeat(20)}`)).status).toBe(404);
    expect((await as(f.learner).post(`/v1/certificates/${issued.id}/revoke`)).status).toBe(403);
    expect((await as(f.admin).post(`/v1/certificates/${issued.id}/revoke`)).status).toBe(200);
    expect((await request((await import('./helpers.js')).app).get(`/v1/certificates/verify/${issued.verificationCode}`)).body.data.valid).toBe(false);
  });
  it('an enrollment that has a certificate cannot be cancelled', async () => {
    await finishCourse();
    await as(f.learner).post(`/v1/courses/${f.courseId}/certificate`);
    expect((await as(f.learner).del(`/v1/courses/${f.courseId}/enroll`)).status).toBe(409);
  });
  void makeUser;
});

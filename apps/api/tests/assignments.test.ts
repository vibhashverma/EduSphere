import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appWith, as, buildCourse, db, deadGrader, makeUser, resetDb, passQuiz, type Fixture } from './helpers.js';
import request from 'supertest';

afterAll(() => db.end());
let f: Fixture;
const scores = (a: number, b: number) => ({ scores: [{ criterionId: f.criteria[0], points: a }, { criterionId: f.criteria[1], points: b }], feedback: 'Good work' });

async function ready() {
  await resetDb(); f = await buildCourse();
  await passQuiz(f, f.learner); // unlocks topic 2
}
beforeEach(ready);

describe('assignment submission', () => {
  it('learner submits; duplicate identical content is a no-op; new content creates version 2; limit enforced', async () => {
    const L = as(f.learner);
    const a = await L.post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'draft one' });
    expect(a.status).toBe(201); expect(a.body.data.versionNo).toBe(1);
    const dup = await L.post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'draft one' });
    expect(dup.status).toBe(200); expect(dup.body.data).toMatchObject({ duplicate: true, id: a.body.data.id });
    const v2 = await L.post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'draft two' });
    expect(v2.body.data.versionNo).toBe(2);
    const v3 = await L.post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'draft three' });
    expect(v3.status).toBe(403); expect(v3.body.error.code).toBe('SUBMISSION_LIMIT_REACHED');
  });
  it('concurrent identical submissions create one row', async () => {
    const L = as(f.learner);
    const rs = await Promise.all(Array.from({ length: 6 }, () => L.post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'same' })));
    expect(rs.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect((await db.query('SELECT count(*)::int AS n FROM submissions')).rows[0].n).toBe(1);
  });
  it('validation: empty submission, unknown file, others\' file', async () => {
    const L = as(f.learner);
    expect((await L.post(`/v1/assignments/${f.assignmentId}/submissions`, { body: '   ' })).status).toBe(400);
    expect((await L.post(`/v1/assignments/${f.assignmentId}/submissions`, { fileId: '11111111-1111-4111-8111-111111111111' })).status).toBe(400);
    const up = await request((await import('./helpers.js')).app).post('/v1/files').set('Authorization', `Bearer ${f.learner2.token}`)
      .set('x-filename', 'a.txt').set('x-content-type', 'text/plain').set('content-type', 'application/octet-stream').send(Buffer.from('hello'));
    expect(up.status).toBe(201);
    expect((await L.post(`/v1/assignments/${f.assignmentId}/submissions`, { fileId: up.body.data.id })).status).toBe(400); // belongs to learner2
  });
  it('non-enrolled users cannot submit; deadline enforced unless late is allowed', async () => {
    const o = await makeUser(['learner']);
    expect((await as(o).post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'x' })).body.error.code).toBe('NOT_ENROLLED');
    await db.query(`UPDATE assignments SET due_at = now() - interval '1 day'`);
    const late = await as(f.learner).post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'late' });
    expect(late.status).toBe(403); expect(late.body.error.code).toBe('DEADLINE_PASSED');
    await db.query(`UPDATE assignments SET allow_late = true`);
    const ok = await as(f.learner).post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'late but ok' });
    expect(ok.status).toBe(201);
    expect((await db.query('SELECT is_late FROM submissions')).rows[0].is_late).toBe(true);
  });
});

describe('grading authorization & integrity', () => {
  async function submit(body = 'my essay') {
    return (await as(f.learner).post(`/v1/assignments/${f.assignmentId}/submissions`, { body })).body.data.id as string;
  }
  it('assessor grades with rubric; totals aggregated exactly; learner sees grade + feedback', async () => {
    const s = await submit();
    const g = await as(f.assessor).post(`/v1/submissions/${s}/grade`, scores(8.5, 7.25));
    expect(g.status).toBe(200); expect(g.body.data).toMatchObject({ points: '15.75', max_points: '20.00', scorePct: '78.75', passed: true, revision: 1 });
    const view = (await as(f.learner).get(`/v1/assignments/${f.assignmentId}`)).body.data.mySubmissions[0];
    expect(view).toMatchObject({ status: 'graded', scorePct: '78.75', feedback: 'Good work', passed: true });
    expect((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE type='submission.graded'`)).rows[0].n).toBe(1);
  });
  it('learners (incl. the author of the work) cannot grade or alter grades', async () => {
    const s = await submit();
    expect((await as(f.learner).post(`/v1/submissions/${s}/grade`, scores(20, 20))).status).toBe(403);
    expect((await as(f.learner2).post(`/v1/submissions/${s}/grade`, scores(20, 20))).status).toBe(403);
    expect((await db.query('SELECT count(*)::int AS n FROM grades')).rows[0].n).toBe(0);
  });
  it('an assessor not assigned to this course cannot grade (resource-level)', async () => {
    const s = await submit(); const other = await makeUser(['assessor']);
    expect((await as(other).post(`/v1/submissions/${s}/grade`, scores(10, 10))).status).toBe(403);
    expect((await as(other).get(`/v1/submissions/${s}`)).status).toBe(404);
  });
  it('self-grading is blocked even for staff who are also learners', async () => {
    const dual = await makeUser(['learner', 'assessor']);
    await db.query(`INSERT INTO course_staff(course_id,user_id,role) VALUES ($1,$2,'assessor')`, [f.courseId, dual.id]);
    await as(dual).post(`/v1/courses/${f.courseId}/enroll`);
    await db.query(`INSERT INTO submissions(assignment_id,user_id,version_no,body,content_hash) VALUES ($1,$2,1,'x','h')`, [f.assignmentId, dual.id]);
    const sid = (await db.query('SELECT id FROM submissions WHERE user_id=$1', [dual.id])).rows[0].id;
    const r = await as(dual).post(`/v1/submissions/${sid}/grade`, scores(10, 10));
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('SELF_GRADING');
  });
  it('validates rubric: every criterion once, no over-max, no negatives, no foreign criteria', async () => {
    const s = await submit(); const A = as(f.assessor);
    expect((await A.post(`/v1/submissions/${s}/grade`, { scores: [{ criterionId: f.criteria[0], points: 5 }] })).status).toBe(400);
    expect((await A.post(`/v1/submissions/${s}/grade`, scores(11, 5))).status).toBe(400);
    expect((await A.post(`/v1/submissions/${s}/grade`, scores(-1, 5))).status).toBe(400);
    expect((await A.post(`/v1/submissions/${s}/grade`, { scores: [{ criterionId: f.criteria[0], points: 1 }, { criterionId: '11111111-1111-4111-8111-111111111111', points: 1 }] })).status).toBe(400);
    expect((await A.post(`/v1/submissions/${s}/grade`, { scores: [{ criterionId: f.criteria[0], points: 1 }, { criterionId: f.criteria[0], points: 1 }] })).status).toBe(400);
    expect((await A.post(`/v1/submissions/${s}/grade`, { scores: [{ criterionId: f.criteria[0], points: 1.005 }, { criterionId: f.criteria[1], points: 1 }] })).status).toBe(400);
  });
  it('a grade can only be revised with a reason and every revision is preserved in history', async () => {
    const s = await submit(); const A = as(f.assessor);
    await A.post(`/v1/submissions/${s}/grade`, scores(5, 5));
    const noReason = await A.post(`/v1/submissions/${s}/grade`, scores(10, 10));
    expect(noReason.status).toBe(409); expect(noReason.body.error.code).toBe('ALREADY_GRADED');
    const rev = await A.post(`/v1/submissions/${s}/grade`, { ...scores(9, 9), reason: 'Re-marked after appeal' });
    expect(rev.body.data.revision).toBe(2);
    const hist = (await A.get(`/v1/submissions/${s}/history`)).body.data;
    expect(hist.map((h: any) => [h.revision, h.points])).toEqual([[1, '10.00'], [2, '18.00']]);
    expect((await as(f.learner).get(`/v1/submissions/${s}/history`)).status).toBe(403);
  });
  it('concurrent first-time grading by two assessors: exactly one wins, the other is told it is already graded', async () => {
    const s = await submit();
    const second = await makeUser(['assessor']);
    await db.query(`INSERT INTO course_staff(course_id,user_id,role) VALUES ($1,$2,'assessor')`, [f.courseId, second.id]);
    const rs = await Promise.all([as(f.assessor).post(`/v1/submissions/${s}/grade`, scores(5, 5)), as(second).post(`/v1/submissions/${s}/grade`, scores(9, 9))]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await db.query('SELECT count(*)::int AS n FROM grades')).rows[0].n).toBe(1);
  });
  it('stale submissions cannot be graded once a newer version exists', async () => {
    const s1 = await submit('v1');
    await submit('v2');
    const r = await as(f.assessor).post(`/v1/submissions/${s1}/grade`, scores(10, 10));
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('STALE_SUBMISSION');
  });
  it('after a passing grade no further submissions are accepted; after a failing grade resubmission is allowed', async () => {
    const s = await submit('first');
    await as(f.assessor).post(`/v1/submissions/${s}/grade`, scores(2, 2)); // 20% fail
    const re = await as(f.learner).post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'second try' });
    expect(re.status).toBe(201);
    await as(f.assessor).post(`/v1/submissions/${re.body.data.id}/grade`, scores(9, 9));
    const again = await as(f.learner).post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'third' });
    expect(again.status).toBe(409);
  });
  it('grading queue is limited to the assessor\'s courses and excludes graded work', async () => {
    const s = await submit();
    const q1 = (await as(f.assessor).get('/v1/grading/queue')).body;
    expect(q1.data.map((x: any) => x.id)).toEqual([s]); expect(q1.meta.total).toBe(1);
    const outsider = await makeUser(['assessor']);
    expect((await as(outsider).get('/v1/grading/queue')).body.meta.total).toBe(0);
    await as(f.assessor).post(`/v1/submissions/${s}/grade`, scores(8, 8));
    expect((await as(f.assessor).get('/v1/grading/queue')).body.meta.total).toBe(0);
    expect((await as(f.learner).get('/v1/grading/queue')).status).toBe(403);
  });
  it('grading fails safely (503) when the rubric service is down and writes nothing', async () => {
    const s = await submit();
    const r = await request(appWith(deadGrader)).post(`/v1/submissions/${s}/grade`).set('Authorization', `Bearer ${f.assessor.token}`).send(scores(8, 8));
    expect(r.status).toBe(503); expect(r.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect((await db.query('SELECT count(*)::int AS n FROM grades')).rows[0].n).toBe(0);
    expect((await as(f.assessor).post(`/v1/submissions/${s}/grade`, scores(8, 8))).status).toBe(200); // safe to retry
  });
});

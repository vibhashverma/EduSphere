import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { runOne } from '../src/modules/jobs.js';
import { handlers } from '../src/worker.js';
import { answersOf, appWith, as, buildCourse, ctx, db, deadGrader, makeUser, resetDb, type Fixture } from './helpers.js';
import request from 'supertest';

afterAll(() => db.end());
let f: Fixture;
const prep = async () => {
  await resetDb(); f = await buildCourse();
  const L = as(f.learner);
  await L.post(`/v1/courses/${f.courseId}/enroll`);
  await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
};
beforeEach(prep);

describe('assessment attempts, grading correctness', () => {
  it('learner view never exposes correct answers; staff view does', async () => {
    const att = (await as(f.learner).post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    expect(JSON.stringify(att.questions)).not.toMatch(/isCorrect|is_correct/);
    const staff = (await as(f.instructor).get(`/v1/assessments/${f.assessmentId}`)).body.data;
    expect(JSON.stringify(staff.questions)).toMatch(/isCorrect/);
    const learnerView = (await as(f.learner).get(`/v1/assessments/${f.assessmentId}`)).body.data;
    expect(learnerView.questions).toBeUndefined();
  });

  it('grades a perfect attempt (via Python service) and records exact scores', async () => {
    const att = (await as(f.learner).post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const r = await as(f.learner).post(`/v1/attempts/${att.attemptId}/submit`, answersOf(f.correct));
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ status: 'graded', scorePct: '100.00', passed: true, points: '2.00', maxPoints: '2.00' });
  });

  it('partial credit rules: wrong multi-select scores zero for that question; failing result recorded', async () => {
    const att = (await as(f.learner).post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const [q1, q2] = f.qIds;
    const r = await as(f.learner).post(`/v1/attempts/${att.attemptId}/submit`, answersOf({ [q1]: f.correct[q1], [q2]: [f.correct[q2][0]] }));
    expect(r.body.data).toMatchObject({ scorePct: '50.00', passed: false, status: 'graded' });
  });

  it('unanswered questions are scored zero', async () => {
    const att = (await as(f.learner).post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const r = await as(f.learner).post(`/v1/attempts/${att.attemptId}/submit`, { answers: [] });
    expect(r.body.data).toMatchObject({ scorePct: '0.00', passed: false });
  });

  it('rejects malformed answers: foreign question/option ids, duplicates, over-selection', async () => {
    const att = (await as(f.learner).post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const L = as(f.learner); const [q1, q2] = f.qIds;
    const bogus = '11111111-1111-4111-8111-111111111111';
    expect((await L.post(`/v1/attempts/${att.attemptId}/submit`, { answers: [{ questionId: bogus, selectedOptionIds: [] }] })).status).toBe(400);
    expect((await L.post(`/v1/attempts/${att.attemptId}/submit`, { answers: [{ questionId: q1, selectedOptionIds: [bogus] }] })).status).toBe(400);
    expect((await L.post(`/v1/attempts/${att.attemptId}/submit`, { answers: [{ questionId: q1, selectedOptionIds: [] }, { questionId: q1, selectedOptionIds: [] }] })).status).toBe(400);
    const two = [...f.correct[q1], ...f.wrong[q1]];
    expect((await L.post(`/v1/attempts/${att.attemptId}/submit`, { answers: [{ questionId: q1, selectedOptionIds: two }] })).status).toBe(400);
    expect((await L.post(`/v1/attempts/${att.attemptId}/submit`, { answers: 'nope' })).status).toBe(400);
    // the attempt is still open and usable after the rejected submissions
    expect((await L.post(`/v1/attempts/${att.attemptId}/submit`, answersOf({ [q2]: f.correct[q2] }))).status).toBe(200);
  });

  it('option ids from a different question cannot be smuggled in', async () => {
    const att = (await as(f.learner).post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const [q1, q2] = f.qIds;
    const r = await as(f.learner).post(`/v1/attempts/${att.attemptId}/submit`, { answers: [{ questionId: q1, selectedOptionIds: [f.correct[q2][0]] }] });
    expect(r.status).toBe(400);
  });
});

describe('attempt limits & duplicate protection', () => {
  it('enforces the attempt limit server-side (max 2)', async () => {
    const L = as(f.learner);
    for (let i = 0; i < 2; i++) {
      const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
      await L.post(`/v1/attempts/${a.attemptId}/submit`, answersOf(f.wrong));
    }
    const third = await L.post(`/v1/assessments/${f.assessmentId}/attempts`);
    expect(third.status).toBe(403); expect(third.body.error.code).toBe('ATTEMPT_LIMIT_REACHED');
    expect((await db.query('SELECT count(*)::int AS n FROM attempts')).rows[0].n).toBe(2);
  });

  it('duplicate start requests return the same open attempt and do not consume extra attempts', async () => {
    const L = as(f.learner);
    const a = await L.post(`/v1/assessments/${f.assessmentId}/attempts`);
    const b = await L.post(`/v1/assessments/${f.assessmentId}/attempts`);
    expect(a.status).toBe(201); expect(b.status).toBe(200);
    expect(b.body.data.attemptId).toBe(a.body.data.attemptId);
  });

  it('concurrent start requests (race) cannot exceed the limit or create duplicate open attempts', async () => {
    const L = as(f.learner);
    const rs = await Promise.all(Array.from({ length: 8 }, () => L.post(`/v1/assessments/${f.assessmentId}/attempts`)));
    expect(rs.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect(new Set(rs.map((r) => r.body.data.attemptId)).size).toBe(1);
    expect((await db.query('SELECT count(*)::int AS n FROM attempts')).rows[0].n).toBe(1);
  });

  it('concurrent start+submit cycles never exceed max attempts', async () => {
    const L = as(f.learner);
    const cycle = async () => {
      const a = await L.post(`/v1/assessments/${f.assessmentId}/attempts`);
      if (a.status >= 400) return a.status;
      return (await L.post(`/v1/attempts/${a.body.data.attemptId}/submit`, answersOf(f.wrong))).status;
    };
    await Promise.all(Array.from({ length: 6 }, cycle));
    expect((await db.query('SELECT count(*)::int AS n FROM attempts')).rows[0].n).toBeLessThanOrEqual(2);
  });

  it('resubmitting a graded attempt is idempotent and cannot change the score', async () => {
    const L = as(f.learner);
    const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const first = await L.post(`/v1/attempts/${a.attemptId}/submit`, answersOf(f.wrong));
    expect(first.body.data.passed).toBe(false);
    const second = await L.post(`/v1/attempts/${a.attemptId}/submit`, answersOf(f.correct)); // try to overwrite with right answers
    expect(second.body.data).toMatchObject({ status: 'graded', passed: false, scorePct: '0.00' });
    expect((await db.query('SELECT count(*)::int AS n FROM attempt_answers WHERE attempt_id=$1', [a.attemptId])).rows[0].n).toBe(2);
  });

  it('concurrent duplicate submissions grade exactly once', async () => {
    const L = as(f.learner);
    const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const rs = await Promise.all(Array.from({ length: 5 }, () => L.post(`/v1/attempts/${a.attemptId}/submit`, answersOf(f.correct))));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    const row = (await db.query('SELECT grading_revision, status FROM attempts WHERE id=$1', [a.attemptId])).rows[0];
    expect(row).toMatchObject({ grading_revision: 1, status: 'graded' });
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action='attempt.graded'`)).rows[0].n).toBe(1);
  });
});

describe('eligibility, deadlines, time limits', () => {
  it('cannot start before required lessons are complete', async () => {
    await as(f.learner2).post(`/v1/courses/${f.courseId}/enroll`);
    const r = await as(f.learner2).post(`/v1/assessments/${f.assessmentId}/attempts`);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('LESSONS_INCOMPLETE');
  });
  it('non-enrolled learners cannot attempt or even see the assessment', async () => {
    const o = await makeUser(['learner']);
    expect((await as(o).post(`/v1/assessments/${f.assessmentId}/attempts`)).body.error.code).toBe('NOT_ENROLLED');
    expect((await as(o).get(`/v1/assessments/${f.assessmentId}`)).status).toBe(403);
  });
  it('rejects attempts after the deadline', async () => {
    await db.query(`UPDATE assessments SET due_at = now() - interval '1 hour'`);
    const r = await as(f.learner).post(`/v1/assessments/${f.assessmentId}/attempts`);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('DEADLINE_PASSED');
  });
  it('expired attempts cannot be submitted and still count toward the limit', async () => {
    await db.query(`UPDATE assessments SET time_limit_min = 5`);
    const L = as(f.learner);
    const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    await db.query(`UPDATE attempts SET expires_at = now() - interval '10 minutes' WHERE id=$1`, [a.attemptId]);
    const r = await L.post(`/v1/attempts/${a.attemptId}/submit`, answersOf(f.correct));
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('ATTEMPT_EXPIRED');
    expect((await db.query('SELECT status FROM attempts WHERE id=$1', [a.attemptId])).rows[0].status).toBe('expired');
    const next = await L.post(`/v1/assessments/${f.assessmentId}/attempts`);
    expect(next.body.data.attemptNo).toBe(2);
  });
  it('other users cannot read or submit someone else\'s attempt (IDOR)', async () => {
    const a = (await as(f.learner).post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    expect((await as(f.learner2).get(`/v1/attempts/${a.attemptId}`)).status).toBe(404);
    expect((await as(f.learner2).post(`/v1/attempts/${a.attemptId}/submit`, answersOf(f.correct))).status).toBe(404);
  });
});

describe('versioned content governance', () => {
  it('published versions are immutable (API and database trigger)', async () => {
    const r = await as(f.instructor).put(`/v1/assessment-versions/${f.versionId}/questions`, { questions: [{ prompt: 'new', kind: 'single', options: [{ label: 'a', isCorrect: true }, { label: 'b', isCorrect: false }] }] });
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('VERSION_IMMUTABLE');
    await expect(db.query(`UPDATE assessment_questions SET prompt='tampered' WHERE version_id=$1`, [f.versionId])).rejects.toThrow(/immutable/);
    await expect(db.query(`UPDATE question_options SET is_correct = NOT is_correct WHERE question_id=$1`, [f.qIds[0]])).rejects.toThrow(/immutable/);
  });
  it('a new draft version can be authored and published; in-flight attempts keep their version', async () => {
    const L = as(f.learner);
    const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const I = as(f.instructor);
    const nv = (await I.post(`/v1/assessments/${f.assessmentId}/versions`)).body.data;
    expect(nv.version).toBe(2);
    expect((await I.post(`/v1/assessments/${f.assessmentId}/versions`)).status).toBe(409);
    await I.put(`/v1/assessment-versions/${nv.versionId}/questions`, { questions: [{ prompt: 'Only', kind: 'single', options: [{ label: 'a', isCorrect: true }, { label: 'b', isCorrect: false }] }] });
    await I.post(`/v1/assessment-versions/${nv.versionId}/publish`);
    const r = await L.post(`/v1/attempts/${a.attemptId}/submit`, answersOf(f.correct)); // graded against v1
    expect(r.body.data).toMatchObject({ status: 'graded', maxPoints: '2.00' });
    const statuses = (await db.query('SELECT version, status FROM assessment_versions ORDER BY version')).rows;
    expect(statuses).toEqual([{ version: 1, status: 'retired' }, { version: 2, status: 'published' }]);
  });
  it('questions are validated (single needs exactly one correct option)', async () => {
    const nv = (await as(f.instructor).post(`/v1/assessments/${f.assessmentId}/versions`)).body.data;
    const bad = await as(f.instructor).put(`/v1/assessment-versions/${nv.versionId}/questions`, { questions: [{ prompt: 'x', kind: 'single', options: [{ label: 'a', isCorrect: true }, { label: 'b', isCorrect: true }] }] });
    expect(bad.status).toBe(400);
    // new drafts start as a clone of the previous version, so authors always begin from valid content
    expect((await as(f.instructor).get(`/v1/assessments/${f.assessmentId}`)).body.data.questions).toHaveLength(2);
  });
  it('learners cannot author or publish assessments', async () => {
    expect((await as(f.learner).post(`/v1/courses/${f.courseId}/assessments`, { title: 'x' })).status).toBe(403);
    expect((await as(f.learner).post(`/v1/assessments/${f.assessmentId}/versions`)).status).toBe(403);
  });
});

describe('failure path: grading dependency outage, retries, re-evaluation', () => {
  it('when the Python service is down the attempt stays "submitted"; the worker grades it after recovery (retry-safe)', async () => {
    const downApp = appWith(deadGrader);
    const L = as(f.learner);
    const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const r = await request(downApp).post(`/v1/attempts/${a.attemptId}/submit`).set('Authorization', `Bearer ${f.learner.token}`).send(answersOf(f.correct));
    expect(r.status).toBe(200); expect(r.body.data.status).toBe('submitted'); // pending, not lost, not mis-graded
    expect(r.body.data.scorePct).toBeNull();
    // worker with the dead grader fails and records the error
    while (await runOne({ ...ctx, grader: deadGrader }, handlers)) { /* drain due jobs (emails succeed, grading fails + backs off) */ }
    const job = (await db.query(`SELECT status, attempts, last_error FROM jobs WHERE type='grade_attempt'`)).rows[0];
    expect(job.status).toBe('queued'); expect(job.attempts).toBe(1); expect(job.last_error).toBeTruthy();
    // service recovers; make the job due and run with the real grader
    await db.query(`UPDATE jobs SET run_at = now() WHERE type='grade_attempt'`);
    while (await runOne(ctx, handlers)) { /* drain */ }
    const final = (await as(f.learner).get(`/v1/attempts/${a.attemptId}`)).body.data;
    expect(final).toMatchObject({ status: 'graded', scorePct: '100.00', passed: true });
    expect((await db.query(`SELECT status FROM jobs WHERE type='grade_attempt'`)).rows[0].status).toBe('done');
  });
  it('jobs that keep failing become dead, are visible to admins and can be requeued', async () => {
    const L = as(f.learner);
    const a = (await request(appWith(deadGrader)).post(`/v1/assessments/${f.assessmentId}/attempts`).set('Authorization', `Bearer ${f.learner.token}`)).body.data;
    await request(appWith(deadGrader)).post(`/v1/attempts/${a.attemptId}/submit`).set('Authorization', `Bearer ${f.learner.token}`).send(answersOf(f.correct));
    await db.query(`UPDATE jobs SET max_attempts = 2 WHERE type='grade_attempt'`);
    for (let i = 0; i < 2; i++) {
      await db.query(`UPDATE jobs SET run_at=now() WHERE type='grade_attempt' AND status='queued'`);
      while (await runOne({ ...ctx, grader: deadGrader }, handlers)) { /* drain */ }
    }
    const dead = (await as(f.admin).get('/v1/admin/jobs?status=dead')).body.data;
    expect(dead).toHaveLength(1);
    expect((await as(f.learner).post(`/v1/admin/jobs/${dead[0].id}/retry`)).status).toBe(403);
    expect((await as(f.admin).post(`/v1/admin/jobs/${dead[0].id}/retry`)).status).toBe(200);
    while (await runOne(ctx, handlers)) { /* drain */ }
    expect((await L.get(`/v1/attempts/${a.attemptId}`)).body.data.status).toBe('graded');
  });
  it('re-evaluation is restricted to assessors/instructors of the course and is deterministic', async () => {
    const L = as(f.learner);
    const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    await L.post(`/v1/attempts/${a.attemptId}/submit`, answersOf(f.correct));
    expect((await L.post(`/v1/attempts/${a.attemptId}/regrade`, { reason: 'please' })).status).toBe(403);
    const outsider = await makeUser(['assessor']);
    expect((await as(outsider).post(`/v1/attempts/${a.attemptId}/regrade`, { reason: 'not mine' })).status).toBe(403);
    const ok = await as(f.assessor).post(`/v1/attempts/${a.attemptId}/regrade`, { reason: 'verify key' });
    expect(ok.status).toBe(200); expect(ok.body.data).toMatchObject({ status: 'graded', scorePct: '100.00' });
    expect((await db.query('SELECT grading_revision FROM attempts WHERE id=$1', [a.attemptId])).rows[0].grading_revision).toBe(2);
    expect((await as(f.assessor).post(`/v1/attempts/${a.attemptId}/regrade`, {})).status).toBe(400); // reason required
  });
});

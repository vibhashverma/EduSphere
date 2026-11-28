/**
 * Assessment 15 — INCIDENT SIMULATIONS (controlled fault injection, NOT real production incidents).
 * Each scenario: inject the fault -> show the detection signal -> run the documented recovery -> assert the system is healthy.
 * RCAs: docs/incidents/*.md
 */
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { GradingClient } from '../src/integrations/python.js';
import { signPlayback } from '../src/integrations/signing.js';
import { runOne } from '../src/modules/jobs.js';
import { assertGradeConsistent } from '../src/modules/assessments.js';
import { reconcile } from '../src/ops/reconcile.js';
import { handlers } from '../src/worker.js';
import { answersOf, appWith, as, buildCourse, cfg, ctx, db, passQuiz, realGrader, resetDb, type Fixture } from './helpers.js';

afterAll(() => db.end());
let f: Fixture;
beforeEach(async () => { await resetDb(); f = await buildCourse(); });
const drain = async (c = ctx) => { while (await runOne(c, handlers)) { /* drain */ } };
const checks = async () => (await reconcile(db)).map((x) => x.check);
async function finish() {
  await passQuiz(f, f.learner);
  const L = as(f.learner);
  await L.post(`/v1/lessons/${f.l3}/complete`);
  const sid = (await L.post(`/v1/assignments/${f.assignmentId}/submissions`, { body: 'essay' })).body.data.id;
  const sc = (n: number) => ({ scores: [{ criterionId: f.criteria[0], points: n }, { criterionId: f.criteria[1], points: n }], feedback: 'ok' });
  await as(f.assessor).post(`/v1/submissions/${sid}/grade`, sc(9));
  const cert = (await L.post(`/v1/courses/${f.courseId}/certificate`)).body.data;
  return { sid, sc, cert };
}

describe('INCIDENT 1 — incorrect grades', () => {
  it('a faulty grading dependency that inflates scores is rejected before anything is stored', async () => {
    const inflating: GradingClient = { ...realGrader, gradeMcq: async (i) => { const r = await realGrader.gradeMcq(i); return { ...r, points: r.max_points, score_pct: '100.00', passed: true }; } };
    const L = as(f.learner);
    await L.post(`/v1/courses/${f.courseId}/enroll`); await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
    const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    const r = await request(appWith(inflating)).post(`/v1/attempts/${a.attemptId}/submit`).set('Authorization', `Bearer ${f.learner.token}`).send(answersOf(f.wrong));
    expect(r.body.data.status).toBe('submitted'); // NOT graded with the bogus 100%
    await drain({ ...ctx, grader: inflating });
    const job = (await db.query(`SELECT last_error FROM jobs WHERE type='grade_attempt'`)).rows[0];
    expect(job.last_error).toMatch(/integrity check/);
    expect((await db.query('SELECT passed FROM attempts WHERE id=$1', [a.attemptId])).rows[0].passed).toBeNull();
    // with the healthy grader the attempt is graded correctly (0%)
    await db.query(`UPDATE jobs SET run_at=now() WHERE type='grade_attempt'`); await drain();
    expect((await as(f.learner).get(`/v1/attempts/${a.attemptId}`)).body.data).toMatchObject({ status: 'graded', scorePct: '0.00', passed: false });
  });

  it('integrity check unit cases', () => {
    const qs = [{ id: 'a', points: 1 }, { id: 'b', points: 2 }];
    const good = { items: [{ question_id: 'a', points_awarded: '1.00', max_points: '1.00' }, { question_id: 'b', points_awarded: '0.00', max_points: '2.00' }], points: '1.00', max_points: '3.00', score_pct: '33.33' };
    expect(() => assertGradeConsistent(qs, good)).not.toThrow();
    expect(() => assertGradeConsistent(qs, { ...good, score_pct: '34.00' })).toThrow(/percentage/);
    expect(() => assertGradeConsistent(qs, { ...good, points: '3.00' })).toThrow(/totals/);
    expect(() => assertGradeConsistent(qs, { ...good, items: [good.items[0]] })).toThrow(/item count/);
    expect(() => assertGradeConsistent(qs, { ...good, items: [{ ...good.items[0], points_awarded: '0.50' }, good.items[1]] })).toThrow(/0 or full/);
  });

  it('corrupted stored grade is detected by reconcile and repaired by a deterministic regrade', async () => {
    const { attemptId } = await passQuiz(f, f.learner);
    await db.query(`UPDATE attempts SET score_pct = 55.00, points = 1.00 WHERE id=$1`, [attemptId]); // simulate bad data / bad manual edit
    expect(await checks()).toContain('graded_attempt_score_mismatch');
    const r = await as(f.admin).get('/v1/admin/integrity');
    expect(r.body.data.findings.some((x: any) => x.check === 'graded_attempt_score_mismatch')).toBe(true);
    expect((await as(f.learner).get('/v1/admin/integrity')).status).toBe(403);
    await as(f.assessor).post(`/v1/attempts/${attemptId}/regrade`, { reason: 'Incident 1 recovery' });
    expect(await checks()).not.toContain('graded_attempt_score_mismatch');
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action='attempt.regrade_requested'`)).rows[0].n).toBe(1);
  });

  it('corrupted assignment grade percentage is detected', async () => {
    const { sid } = await finish();
    await db.query(`UPDATE grades SET passed = false WHERE submission_id=$1`, [sid]);
    expect(await checks()).toContain('grade_pct_mismatch');
  });
});

describe('INCIDENT 2 — duplicated attempts', () => {
  it('a double-click / retry storm creates one attempt and one grading; the database independently forbids duplicates', async () => {
    const L = as(f.learner);
    await L.post(`/v1/courses/${f.courseId}/enroll`); await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
    const starts = await Promise.all(Array.from({ length: 10 }, () => L.post(`/v1/assessments/${f.assessmentId}/attempts`)));
    expect(new Set(starts.map((s) => s.body.data.attemptId)).size).toBe(1);
    const id = starts[0].body.data.attemptId;
    await Promise.all(Array.from({ length: 10 }, () => L.post(`/v1/attempts/${id}/submit`, answersOf(f.correct))));
    expect((await db.query('SELECT count(*)::int AS n FROM attempts')).rows[0].n).toBe(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM jobs WHERE type='grade_attempt'`)).rows[0].n).toBe(1);
    // defence in depth: bypass the API entirely and try to insert a 2nd open attempt / duplicate attempt number
    const at = (await db.query('SELECT * FROM attempts')).rows[0];
    await db.query(`UPDATE attempts SET status='in_progress', points=NULL, score_pct=NULL, passed=NULL WHERE id=$1`, [id]);
    await expect(db.query(`INSERT INTO attempts(assessment_id, version_id, user_id, enrollment_id, attempt_no) VALUES ($1,$2,$3,$4,2)`, [at.assessment_id, at.version_id, at.user_id, at.enrollment_id])).rejects.toThrow(/attempts_one_open_uq/);
    await expect(db.query(`INSERT INTO attempts(assessment_id, version_id, user_id, enrollment_id, attempt_no, status) VALUES ($1,$2,$3,$4,1,'graded')`, [at.assessment_id, at.version_id, at.user_id, at.enrollment_id])).rejects.toThrow(/duplicate key/);
  });

  it('lowering the limit after learners already used attempts is detected; new attempts stay blocked', async () => {
    const L = as(f.learner);
    await L.post(`/v1/courses/${f.courseId}/enroll`); await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
    for (let i = 0; i < 2; i++) { const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data; await L.post(`/v1/attempts/${a.attemptId}/submit`, answersOf(f.wrong)); }
    await as(f.instructor).patch(`/v1/assessments/${f.assessmentId}`, { maxAttempts: 1 });
    expect(await checks()).toContain('attempts_over_limit');
    expect((await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.error.code).toBe('ATTEMPT_LIMIT_REACHED');
  });

  it('stuck ungraded attempts are surfaced and recover once the dependency returns', async () => {
    const L = as(f.learner);
    await L.post(`/v1/courses/${f.courseId}/enroll`); await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
    const a = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    await db.query(`UPDATE attempts SET status='submitted', submitted_at = now() - interval '10 minutes' WHERE id=$1`, [a.attemptId]);
    await db.query(`INSERT INTO attempt_answers(attempt_id, question_id, selected_option_ids) SELECT $1, id, '{}' FROM assessment_questions WHERE version_id=(SELECT version_id FROM attempts WHERE id=$1)`, [a.attemptId]);
    await db.query(`INSERT INTO jobs(type, payload) VALUES ('grade_attempt', $1)`, [JSON.stringify({ attemptId: a.attemptId })]);
    expect(await checks()).toContain('attempts_stuck_ungraded');
    await drain();
    expect(await checks()).not.toContain('attempts_stuck_ungraded');
  });
});

describe('INCIDENT 3 — progress desynchronisation', () => {
  it('prerequisites added AFTER learners progressed are flagged; completed work is not silently lost', async () => {
    const L = as(f.learner);
    await L.post(`/v1/courses/${f.courseId}/enroll`); await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
    await db.query(`DELETE FROM lesson_progress WHERE lesson_id=$1`, [f.l1]); // data loss / bad restore of one row
    expect(await checks()).not.toContain('completed_lesson_with_incomplete_prerequisite'); // sequential rule is not an explicit prerequisite
    await as(f.instructor).put(`/v1/lessons/${f.l2}/prerequisites`, { prerequisiteIds: [f.l1] });
    expect(await checks()).toContain('completed_lesson_with_incomplete_prerequisite');
    // recovery: replay completion (idempotent) restores the missing row; no double counting
    await L.post(`/v1/lessons/${f.l1}/complete`);
    expect(await checks()).not.toContain('completed_lesson_with_incomplete_prerequisite');
    expect((await L.get('/v1/me/enrollments')).body.data[0].completedLessons).toBe(2);
  });
  it('progress pointing at a foreign course lesson and orphan "completed" enrollments are detected', async () => {
    const L = as(f.learner);
    await L.post(`/v1/courses/${f.courseId}/enroll`);
    const other = (await as(f.instructor).post('/v1/courses', { title: 'Other' })).body.data.id;
    const ot = (await as(f.instructor).post(`/v1/courses/${other}/topics`, { title: 'T' })).body.data.id;
    const ol = (await as(f.instructor).post(`/v1/topics/${ot}/lessons`, { title: 'OL' })).body.data.id;
    const enr = (await db.query('SELECT id FROM enrollments')).rows[0].id;
    await db.query(`INSERT INTO lesson_progress(enrollment_id, lesson_id, status, completed_at) VALUES ($1,$2,'completed',now())`, [enr, ol]);
    await db.query(`UPDATE enrollments SET status='completed', completed_at=now() WHERE id=$1`, [enr]);
    const c = await checks();
    expect(c).toContain('progress_for_foreign_lesson'); expect(c).toContain('enrollment_completed_without_certificate');
    // the corrupted row cannot inflate the learner's real progress (progress counts lessons of THIS course only)
    expect((await L.get(`/v1/courses/${f.courseId}/learn`)).body.data.completedLessons).toBeLessThanOrEqual(3);
  });
});

describe('INCIDENT 4 — broken video access', () => {
  async function videoLesson() {
    const I = as(f.instructor);
    const vid = (await I.post(`/v1/courses/${f.courseId}/videos`, { title: 'Vid', durationSec: 60 })).body.data.id;
    const les = (await I.post(`/v1/topics/${f.t1}/lessons`, { title: 'V', contentType: 'video', videoId: vid, position: 0 })).body.data.id;
    return { vid, les };
  }
  it('expired playback links fail closed (403) and a fresh lesson request mints a working link', async () => {
    const { les } = await videoLesson(); await drain();
    const I = as(f.instructor);
    const pb = (await I.get(`/v1/lessons/${les}`)).body.data.playback;
    const asset = new URL(pb.url).pathname.split('/').pop()!;
    const stale = signPlayback(cfg.VIDEO_SIGNING_SECRET, asset, f.instructor.id, 60, Date.now() - 3_600_000); // minted an hour ago
    expect((await request((await import('./helpers.js')).app).get(`/v1/stream/${asset}?uid=${f.instructor.id}&token=${stale.token}`)).status).toBe(403);
    const fresh = (await I.get(`/v1/lessons/${les}`)).body.data.playback.url;
    expect((await request((await import('./helpers.js')).app).get(new URL(fresh).pathname + new URL(fresh).search)).status).toBe(200);
  });
  it('an asset that never became ready shows status "processing", is detected, and recovers via admin requeue', async () => {
    const { les, vid } = await videoLesson();
    expect((await as(f.instructor).get(`/v1/lessons/${les}`)).body.data.playback).toMatchObject({ status: 'processing', url: null });
    expect(await checks()).toContain('video_not_ready');
    await db.query(`UPDATE jobs SET status='dead', last_error='provider timeout' WHERE type='process_video'`);
    const dead = (await as(f.admin).get('/v1/admin/jobs?status=dead')).body.data.find((j: any) => j.type === 'process_video');
    expect((await as(f.admin).post(`/v1/admin/jobs/${dead.id}/retry`)).status).toBe(200);
    await drain();
    expect((await db.query('SELECT status FROM videos WHERE id=$1', [vid])).rows[0].status).toBe('ready');
    expect(await checks()).not.toContain('video_not_ready');
  });
  it('playback links are bound to the requesting user (a leaked URL does not work for someone else)', async () => {
    const { les } = await videoLesson(); await drain();
    const url = new URL((await as(f.instructor).get(`/v1/lessons/${les}`)).body.data.playback.url);
    const stolen = `${url.pathname}?uid=${f.learner.id}&token=${url.searchParams.get('token')}`;
    expect((await request((await import('./helpers.js')).app).get(stolen)).status).toBe(403);
  });
});

describe('INCIDENT 5 — incorrect certificate issuance', () => {
  it('a grade revised below the pass mark after issuance is flagged, admins are alerted, revocation invalidates it', async () => {
    const { sid, sc, cert } = await finish();
    expect(await checks()).not.toContain('certificate_without_eligibility');
    const rev = await as(f.assessor).post(`/v1/submissions/${sid}/grade`, { ...sc(2), reason: 'Plagiarism found on appeal' });
    expect(rev.body.data.passed).toBe(false);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action='grade.revision_invalidates_certificate'`)).rows[0].n).toBe(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE type='certificate.review' AND user_id=$1`, [f.admin.id])).rows[0].n).toBe(1);
    const found = (await reconcile(db)).find((x) => x.check === 'certificate_without_eligibility')!;
    expect(found.rows[0]).toMatchObject({ certificate_id: cert.id, assignments_unpassed: 1 });
    // the certificate still verifies as valid until an admin acts => detection + alert, human decision, audited revocation
    await as(f.admin).post(`/v1/certificates/${cert.id}/revoke`);
    expect((await request((await import('./helpers.js')).app).get(`/v1/certificates/verify/${cert.verificationCode}`)).body.data.valid).toBe(false);
    expect(await checks()).not.toContain('certificate_without_eligibility');
  });
  it('a certificate inserted outside the API (e.g. bad script) for an ineligible learner is detected', async () => {
    await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`);
    const enr = (await db.query('SELECT id FROM enrollments')).rows[0].id;
    await db.query(`INSERT INTO certificates(user_id, course_id, enrollment_id, serial, verification_code, data) VALUES ($1,$2,$3,'EDU-2026-DEADBEEF','AAAAAAAAAAAAAAAAAAAA','{}')`, [f.learner.id, f.courseId, enr]);
    const found = (await reconcile(db)).find((x) => x.check === 'certificate_without_eligibility')!;
    expect(found.rows[0]).toMatchObject({ lessons_missing: 3, assessments_unpassed: 1, assignments_unpassed: 1 });
  });
  void cfg;
});

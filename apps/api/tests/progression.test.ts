import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { evaluateUnlocks } from '../src/modules/progression.js';
import { answersOf, as, buildCourse, db, passQuiz, resetDb, type Fixture } from './helpers.js';

afterAll(() => db.end());

describe('unlock rules (pure)', () => {
  const lessons = [{ id: 'a', topicId: 't1', topicIndex: 0 }, { id: 'b', topicId: 't1', topicIndex: 0 }, { id: 'c', topicId: 't2', topicIndex: 1 }];
  it('sequential: only first lesson unlocked initially', () => {
    const r = evaluateUnlocks({ lessons, completed: new Set(), prereqs: new Map(), sequential: true, topicGatePassed: new Map() });
    expect([r.get('a')!.state, r.get('b')!.state, r.get('c')!.state]).toEqual(['unlocked', 'locked', 'locked']);
  });
  it('non-sequential: everything is unlocked unless prerequisites say otherwise', () => {
    const r = evaluateUnlocks({ lessons, completed: new Set(), prereqs: new Map([['c', ['a']]]), sequential: false, topicGatePassed: new Map() });
    expect([r.get('a')!.state, r.get('b')!.state, r.get('c')!.state]).toEqual(['unlocked', 'unlocked', 'locked']);
    expect(r.get('c')!.reasons).toEqual(['PREREQUISITE_INCOMPLETE']);
  });
  it('topic gate blocks the next topic until required assessments pass', () => {
    const r = evaluateUnlocks({ lessons, completed: new Set(['a', 'b']), prereqs: new Map(), sequential: true, topicGatePassed: new Map([[1, false]]) });
    expect(r.get('c')).toMatchObject({ state: 'locked', reasons: ['PREVIOUS_TOPIC_ASSESSMENT_NOT_PASSED'] });
  });
  it('completed lessons stay completed', () => {
    const r = evaluateUnlocks({ lessons, completed: new Set(['b']), prereqs: new Map(), sequential: true, topicGatePassed: new Map() });
    expect(r.get('b')!.state).toBe('completed');
  });
});

describe('progress & sequential unlocking (server-enforced)', () => {
  let f: Fixture;
  beforeEach(async () => { await resetDb(); f = await buildCourse(); await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`); });

  it('outline reflects server-side lock state', async () => {
    const r = (await as(f.learner).get(`/v1/courses/${f.courseId}/learn`)).body.data;
    const states = r.topics.flatMap((t: any) => t.lessons.map((l: any) => l.state));
    expect(states).toEqual(['unlocked', 'locked', 'locked']);
    expect(r.nextLessonId).toBe(f.l1);
  });

  it('cannot read or complete a locked lesson by calling the API directly', async () => {
    const L = as(f.learner);
    const read = await L.get(`/v1/lessons/${f.l2}`);
    expect(read.status).toBe(403); expect(read.body.error.code).toBe('LESSON_LOCKED');
    expect(read.body.error.details.reasons).toContain('PREVIOUS_LESSON_INCOMPLETE');
    expect(JSON.stringify(read.body)).not.toContain('two'); // content not leaked
    expect((await L.post(`/v1/lessons/${f.l2}/complete`)).status).toBe(403);
    expect((await L.post(`/v1/lessons/${f.l3}/complete`)).status).toBe(403);
    expect((await L.put(`/v1/lessons/${f.l3}/position`, { seconds: 10 })).status).toBe(403);
    const n = await db.query(`SELECT count(*)::int AS n FROM lesson_progress WHERE status='completed'`);
    expect(n.rows[0].n).toBe(0);
  });

  it('completing in order unlocks the next lesson; completion is idempotent', async () => {
    const L = as(f.learner);
    expect((await L.get(`/v1/lessons/${f.l1}`)).body.data.body).toBe('one');
    const c1 = await L.post(`/v1/lessons/${f.l1}/complete`);
    expect(c1.body.data).toMatchObject({ completedLessons: 1, totalLessons: 3, progressPct: 33 });
    expect((await L.post(`/v1/lessons/${f.l1}/complete`)).body.data.completedLessons).toBe(1);
    expect((await L.get(`/v1/lessons/${f.l2}`)).status).toBe(200);
  });

  it('concurrent duplicate completion requests produce one progress row', async () => {
    const L = as(f.learner);
    const rs = await Promise.all(Array.from({ length: 6 }, () => L.post(`/v1/lessons/${f.l1}/complete`)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect((await db.query(`SELECT count(*)::int AS n FROM lesson_progress WHERE lesson_id=$1`, [f.l1])).rows[0].n).toBe(1);
  });

  it('progress persists across sessions (new login) and saves playback position', async () => {
    const L = as(f.learner);
    await L.post(`/v1/lessons/${f.l1}/complete`);
    await L.put(`/v1/lessons/${f.l2}/position`, { seconds: 42 });
    const again = (await as(f.learner).get('/v1/me/enrollments')).body.data[0];
    expect(again.completedLessons).toBe(1); expect(again.progressPct).toBe(33);
    expect((await db.query('SELECT last_position_sec FROM lesson_progress WHERE lesson_id=$1', [f.l2])).rows[0].last_position_sec).toBe(42);
  });

  it('explicit prerequisite blocks even in non-sequential courses', async () => {
    const I = as(f.instructor);
    await I.patch(`/v1/courses/${f.courseId}`, { sequential: false });
    await I.put(`/v1/lessons/${f.l2}/prerequisites`, { prerequisiteIds: [f.l1] });
    const L = as(f.learner);
    expect((await L.get(`/v1/lessons/${f.l3}`)).status).toBe(200); // not sequential, no prereqs
    const blocked = await L.post(`/v1/lessons/${f.l2}/complete`);
    expect(blocked.status).toBe(403); expect(blocked.body.error.details.reasons).toEqual(['PREREQUISITE_INCOMPLETE']);
  });

  it('next topic stays locked until the required assessment is passed', async () => {
    const L = as(f.learner);
    await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
    const locked = await L.get(`/v1/lessons/${f.l3}`);
    expect(locked.status).toBe(403); expect(locked.body.error.details.reasons).toContain('PREVIOUS_TOPIC_ASSESSMENT_NOT_PASSED');
    const att = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    await L.post(`/v1/attempts/${att.attemptId}/submit`, answersOf(f.wrong)); // fail
    expect((await L.get(`/v1/lessons/${f.l3}`)).status).toBe(403);
    const att2 = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
    await L.post(`/v1/attempts/${att2.attemptId}/submit`, answersOf(f.correct)); // pass
    expect((await L.get(`/v1/lessons/${f.l3}`)).status).toBe(200);
  });

  it('unenrolled learners and staff-only lookups: access rules', async () => {
    expect((await as(f.learner2).get(`/v1/lessons/${f.l1}`)).status).toBe(403);
    expect((await as(f.learner2).get(`/v1/courses/${f.courseId}/learn`)).body.error.code).toBe('NOT_ENROLLED');
    expect((await as(f.instructor).get(`/v1/lessons/${f.l3}`)).status).toBe(200); // staff preview
  });
});

describe('enrollment conflicts', () => {
  let f: Fixture;
  beforeEach(async () => { await resetDb(); f = await buildCourse(); });
  it('concurrent enroll requests create exactly one enrollment', async () => {
    const L = as(f.learner);
    const rs = await Promise.all(Array.from({ length: 5 }, () => L.post(`/v1/courses/${f.courseId}/enroll`)));
    expect(rs.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    expect((await db.query('SELECT count(*)::int AS n FROM enrollments')).rows[0].n).toBe(1);
  });
  it('cancel then re-enroll reactivates the same enrollment and keeps progress', async () => {
    const L = as(f.learner);
    await L.post(`/v1/courses/${f.courseId}/enroll`); await L.post(`/v1/lessons/${f.l1}/complete`);
    expect((await L.del(`/v1/courses/${f.courseId}/enroll`)).status).toBe(200);
    expect((await L.get(`/v1/lessons/${f.l1}`)).status).toBe(403);
    await L.post(`/v1/courses/${f.courseId}/enroll`);
    expect((await L.get('/v1/me/enrollments')).body.data[0].completedLessons).toBe(1);
  });
  it('cannot enroll in an unpublished or unknown course', async () => {
    const id = (await as(f.instructor).post('/v1/courses', { title: 'Draft' })).body.data.id;
    expect((await as(f.learner).post(`/v1/courses/${id}/enroll`)).status).toBe(404);
  });
  void passQuiz;
});

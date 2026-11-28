import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildCourse, db, makeUser, resetDb, type Fixture } from './helpers.js';

let f: Fixture;
beforeAll(async () => { await resetDb(); f = await buildCourse(); });
afterAll(() => db.end());

describe('course management & resource-level authorization', () => {
  it('catalog is paginated, searchable and only lists published courses', async () => {
    const I = as(f.instructor);
    await I.post('/v1/courses', { title: 'Hidden Draft Course' });
    const r = await as(f.learner).get('/v1/courses?pageSize=5&q=Test');
    expect(r.status).toBe(200); expect(r.body.meta).toMatchObject({ page: 1, pageSize: 5, total: 1 });
    expect(r.body.data[0].title).toBe('Test Course');
    expect((await as(f.learner).get('/v1/courses?q=Hidden')).body.meta.total).toBe(0);
    expect((await as(f.learner).get('/v1/courses?page=0')).status).toBe(400);
    expect((await as(f.learner).get('/v1/courses?pageSize=1000')).status).toBe(400);
  });

  it('search input with SQL wildcards/injection is treated as literal text', async () => {
    const r = await as(f.learner).get(`/v1/courses?q=${encodeURIComponent("'; DROP TABLE courses;--")}`);
    expect(r.status).toBe(200); expect(r.body.data).toEqual([]);
    expect((await as(f.learner).get('/v1/courses?q=%25')).body.meta.total).toBe(0);
  });

  it('unpublished courses are invisible (404) to non-staff and visible to staff', async () => {
    const id = (await as(f.instructor).post('/v1/courses', { title: 'Secret' })).body.data.id;
    expect((await as(f.learner).get(`/v1/courses/${id}`)).status).toBe(404);
    expect((await as(f.instructor).get(`/v1/courses/${id}`)).status).toBe(200);
  });

  it('learners cannot create or edit courses; non-owner instructors cannot edit others\' courses', async () => {
    expect((await as(f.learner).post('/v1/courses', { title: 'x' })).status).toBe(403);
    expect((await as(f.learner).patch(`/v1/courses/${f.courseId}`, { title: 'hacked' })).status).toBe(403);
    const other = await makeUser(['instructor']);
    expect((await as(other).patch(`/v1/courses/${f.courseId}`, { title: 'hacked' })).status).toBe(403);
    expect((await as(other).post(`/v1/courses/${f.courseId}/topics`, { title: 'hax' })).status).toBe(403);
    expect((await as(other).del(`/v1/topics/${f.t1}`)).status).toBe(403);
    expect((await as(other).post(`/v1/courses/${f.courseId}/publish`)).status).toBe(403);
  });

  it('an author can edit but cannot publish; publish requires instructor/admin and at least one lesson', async () => {
    const author = await makeUser(['author']);
    const cid = (await as(author).post('/v1/courses', { title: 'Authored' })).body.data.id;
    const t = (await as(author).post(`/v1/courses/${cid}/topics`, { title: 'T' })).body.data.id;
    expect((await as(author).post(`/v1/courses/${cid}/submit-review`)).status).toBe(200);
    expect((await as(author).post(`/v1/courses/${cid}/publish`)).status).toBe(403);
    const adm = await makeUser(['admin']);
    expect((await as(adm).post(`/v1/courses/${cid}/publish`)).status).toBe(400); // no lessons
    await as(author).post(`/v1/topics/${t}/lessons`, { title: 'L' });
    const ok = await as(adm).post(`/v1/courses/${cid}/publish`, { note: 'v1' });
    expect(ok.body.data).toEqual({ status: 'published', version: 1 });
  });

  it('publishing creates versions and change history is recorded', async () => {
    const r = await as(f.instructor).post(`/v1/courses/${f.courseId}/publish`, { note: 'second' });
    expect(r.body.data.version).toBe(2);
    const h = (await as(f.instructor).get(`/v1/courses/${f.courseId}/history`)).body.data;
    expect(h.versions.map((v: any) => v.version)).toEqual([2, 1]);
    expect(h.changes.length).toBeGreaterThan(3);
    expect((await as(f.learner).get(`/v1/courses/${f.courseId}/history`)).status).toBe(403);
  });

  it('validates input and returns 404 for malformed ids without leaking details', async () => {
    expect((await as(f.instructor).post(`/v1/courses/${f.courseId}/topics`, { title: '' })).status).toBe(400);
    expect((await as(f.instructor).post('/v1/courses', { title: 'x', priceCents: -5 })).status).toBe(400);
    const r = await as(f.instructor).get('/v1/courses/not-a-uuid');
    expect(r.status).toBe(404); expect(JSON.stringify(r.body)).not.toMatch(/uuid|syntax/i);
    expect((await as(f.instructor).get('/v1/courses/00000000-0000-0000-0000-000000000000')).status).toBe(404);
  });

  it('prerequisites: must be same-course lessons and cycles are rejected', async () => {
    const I = as(f.instructor);
    expect((await I.put(`/v1/lessons/${f.l3}/prerequisites`, { prerequisiteIds: [f.l1] })).status).toBe(200);
    const cycle = await I.put(`/v1/lessons/${f.l1}/prerequisites`, { prerequisiteIds: [f.l3] });
    expect(cycle.status).toBe(400); expect(cycle.body.error.message).toMatch(/cycle/i);
    expect((await I.put(`/v1/lessons/${f.l1}/prerequisites`, { prerequisiteIds: [f.l1] })).status).toBe(400);
    const otherCourse = (await I.post('/v1/courses', { title: 'Other' })).body.data.id;
    const ot = (await I.post(`/v1/courses/${otherCourse}/topics`, { title: 'T' })).body.data.id;
    const ol = (await I.post(`/v1/topics/${ot}/lessons`, { title: 'OL' })).body.data.id;
    expect((await I.put(`/v1/lessons/${f.l2}/prerequisites`, { prerequisiteIds: [ol] })).status).toBe(400);
    await I.put(`/v1/lessons/${f.l3}/prerequisites`, { prerequisiteIds: [] });
  });

  it('staff assignment requires the user to hold the matching global role', async () => {
    const learner = await makeUser(['learner']);
    const r = await as(f.instructor).put(`/v1/courses/${f.courseId}/staff`, { staff: [{ userId: learner.id, role: 'assessor' }] });
    expect(r.status).toBe(400);
  });

  it('admin audit log contains course mutations with request ids', async () => {
    const r = await as(f.admin).get('/v1/admin/audit-logs?entityType=course&pageSize=50');
    expect(r.body.data.some((x: any) => x.action === 'course.publish' && x.requestId)).toBe(true);
  });
});

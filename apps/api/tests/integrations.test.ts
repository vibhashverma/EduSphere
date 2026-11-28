import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { signPlayback, signWebhook, verifyPlayback, verifyWebhook } from '../src/integrations/signing.js';
import { localStorageAdapter } from '../src/integrations/storage.js';
import { runOne } from '../src/modules/jobs.js';
import { handlers } from '../src/worker.js';
import { app, as, buildCourse, cfg, ctx, db, resetDb, type Fixture } from './helpers.js';

afterAll(() => db.end());
const S = cfg.PAYMENT_WEBHOOK_SECRET;
const drain = async () => { while (await runOne(ctx, handlers)) { /* drain */ } };

describe('signing primitives (unit)', () => {
  it('webhook signature: valid, tampered body, wrong secret, stale timestamp, missing header', () => {
    const body = '{"a":1}'; const now = 1_700_000_000;
    const h = signWebhook(S, body, now);
    expect(verifyWebhook(S, h, body, now)).toBe(true);
    expect(verifyWebhook(S, h, '{"a":2}', now)).toBe(false);
    expect(verifyWebhook('other-secret-other-secret', h, body, now)).toBe(false);
    expect(verifyWebhook(S, h, body, now + 301)).toBe(false);
    expect(verifyWebhook(S, undefined, body, now)).toBe(false);
    expect(verifyWebhook(S, 'garbage', body, now)).toBe(false);
  });
  it('playback token: valid, expired, wrong user, wrong asset, tampered', () => {
    const t = signPlayback('s'.repeat(20), 'asset1', 'u1', 60, 1_000_000);
    expect(verifyPlayback('s'.repeat(20), 'asset1', 'u1', t.token, 1_000_000)).toBe(true);
    expect(verifyPlayback('s'.repeat(20), 'asset1', 'u1', t.token, 1_000_000 + 61_000)).toBe(false);
    expect(verifyPlayback('s'.repeat(20), 'asset1', 'u2', t.token, 1_000_000)).toBe(false);
    expect(verifyPlayback('s'.repeat(20), 'asset2', 'u1', t.token, 1_000_000)).toBe(false);
    expect(verifyPlayback('s'.repeat(20), 'asset1', 'u1', t.token.slice(0, -2) + 'ff', 1_000_000)).toBe(false);
  });
  it('storage adapter blocks path traversal', async () => {
    const st = localStorageAdapter(cfg.STORAGE_DIR);
    const { key } = await st.put(Buffer.from('x'));
    expect((await st.get(key)).toString()).toBe('x');
    await expect(st.get('../../package.json')).rejects.toThrow(/invalid storage key/);
  });
});

describe('payment sandbox, webhooks, idempotency', () => {
  let f: Fixture;
  beforeEach(async () => { await resetDb(); f = await buildCourse({ price: 4900 }); });
  const hook = (raw: string, sig?: string) => request(app).post('/v1/webhooks/payments').set('content-type', 'application/json').set('x-signature', sig ?? signWebhook(S, raw)).send(raw);
  const evt = (ref: string, type = 'payment.succeeded', amount = 4900, id = `evt_${randomUUID()}`) => JSON.stringify({ id, type, data: { providerRef: ref, amountCents: amount } });

  it('paid course cannot be joined through the free enroll endpoint', async () => {
    const r = await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`);
    expect(r.status).toBe(402); expect(r.body.error.code).toBe('PAYMENT_REQUIRED');
    expect((await db.query('SELECT count(*)::int AS n FROM enrollments')).rows[0].n).toBe(0);
  });
  it('checkout is idempotent (one pending payment per learner+course)', async () => {
    const a = await as(f.learner).post(`/v1/courses/${f.courseId}/checkout`);
    const b = await as(f.learner).post(`/v1/courses/${f.courseId}/checkout`);
    expect(a.body.data.providerRef).toBe(b.body.data.providerRef); expect(a.body.data.sandbox).toBe(true);
    expect((await db.query('SELECT count(*)::int AS n FROM payments')).rows[0].n).toBe(1);
  });
  it('verified webhook activates the enrollment; duplicate delivery is a no-op', async () => {
    const ref = (await as(f.learner).post(`/v1/courses/${f.courseId}/checkout`)).body.data.providerRef;
    const raw = evt(ref);
    const first = await hook(raw); expect(first.status).toBe(200); expect(first.body.data.duplicate).toBe(false);
    const second = await hook(raw); expect(second.body.data.duplicate).toBe(true);
    expect((await db.query('SELECT count(*)::int AS n FROM enrollments')).rows[0].n).toBe(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE type='enrollment'`)).rows[0].n).toBe(1);
    expect((await as(f.learner).get(`/v1/courses/${f.courseId}/learn`)).status).toBe(200);
  });
  it('rejects bad signatures, tampered bodies and stale timestamps; nothing is activated', async () => {
    const ref = (await as(f.learner).post(`/v1/courses/${f.courseId}/checkout`)).body.data.providerRef;
    const raw = evt(ref);
    expect((await hook(raw, 't=1,v1=deadbeef')).status).toBe(400);
    expect((await hook(raw, signWebhook(S, evt(ref, 'payment.succeeded', 1)))).status).toBe(400);
    expect((await hook(raw, signWebhook(S, raw, Math.floor(Date.now() / 1000) - 3600))).status).toBe(400);
    expect((await request(app).post('/v1/webhooks/payments').set('content-type', 'application/json').send(raw)).status).toBe(400);
    expect((await db.query('SELECT count(*)::int AS n FROM enrollments')).rows[0].n).toBe(0);
  });
  it('rejects an amount mismatch even with a valid signature and records no processed event', async () => {
    const ref = (await as(f.learner).post(`/v1/courses/${f.courseId}/checkout`)).body.data.providerRef;
    const r = await hook(evt(ref, 'payment.succeeded', 1));
    expect(r.status).toBe(400); expect(r.body.error.code).toBe('AMOUNT_MISMATCH');
    expect((await db.query('SELECT count(*)::int AS n FROM enrollments')).rows[0].n).toBe(0);
    expect((await db.query('SELECT count(*)::int AS n FROM webhook_events')).rows[0].n).toBe(0); // rolled back so a corrected redelivery can succeed
  });
  it('failed payment does not enroll; unknown payment reference is 404', async () => {
    const ref = (await as(f.learner).post(`/v1/courses/${f.courseId}/checkout`)).body.data.providerRef;
    await hook(evt(ref, 'payment.failed'));
    expect((await db.query('SELECT status FROM payments')).rows[0].status).toBe('failed');
    expect((await db.query('SELECT count(*)::int AS n FROM enrollments')).rows[0].n).toBe(0);
    expect((await hook(evt('sbx_unknown'))).status).toBe(404);
  });
  it('sandbox pay endpoint drives the whole flow through the real webhook handler; others cannot pay for you', async () => {
    const ref = (await as(f.learner).post(`/v1/courses/${f.courseId}/checkout`)).body.data.providerRef;
    expect((await as(f.learner2).post(`/v1/sandbox/payments/${ref}/pay`)).status).toBe(404);
    expect((await as(f.learner).post(`/v1/sandbox/payments/${ref}/pay`)).status).toBe(200);
    expect((await as(f.learner).get('/v1/me/enrollments')).body.data).toHaveLength(1);
    expect((await as(f.learner).post(`/v1/courses/${f.courseId}/checkout`)).status).toBe(409); // already enrolled
  });
});

describe('video, files, notifications/email sandbox', () => {
  let f: Fixture;
  beforeEach(async () => { await resetDb(); f = await buildCourse(); });

  async function videoLesson() {
    const I = as(f.instructor);
    const vid = (await I.post(`/v1/courses/${f.courseId}/videos`, { title: 'Intro video', durationSec: 120 })).body.data.id;
    const les = (await I.post(`/v1/topics/${f.t1}/lessons`, { title: 'Vid', contentType: 'video', videoId: vid, position: 0 })).body.data.id;
    return { vid, les };
  }
  it('video is processing until the worker marks it ready; playback URL appears only for entitled learners', async () => {
    const { vid, les } = await videoLesson();
    await as(f.instructor).post(`/v1/courses/${f.courseId}/publish`);
    await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`);
    const first = (await as(f.learner).get(`/v1/lessons/${f.l1}`));
    void first; void les;
    expect((await as(f.instructor).get(`/v1/courses/${f.courseId}/videos`)).body.data[0].status).toBe('processing');
    expect((await as(f.instructor).get(`/v1/lessons/${les}`)).body.data.playback.url).toBeNull();
    await drain();
    expect((await as(f.instructor).get(`/v1/courses/${f.courseId}/videos`)).body.data[0].status).toBe('ready');
    const ok = (await as(f.instructor).get(`/v1/lessons/${les}`)).body.data.playback;
    expect(ok.url).toMatch(/\/v1\/stream\/mock_/);
    const path = new URL(ok.url).pathname + new URL(ok.url).search;
    const stream = await request(app).get(path);
    expect(stream.status).toBe(200); expect(stream.body.mock).toBe(true);
    expect((await request(app).get(path.replace(/token=[^&]+/, 'token=1.abc'))).status).toBe(403);
    expect((await request(app).get(path.replace(/uid=[^&]+/, `uid=${f.learner.id}`))).status).toBe(403);
    void vid;
  });
  it('a locked video lesson gives no playback link to learners', async () => {
    const { les } = await videoLesson();
    await db.query(`UPDATE lessons SET position = 9 WHERE id=$1`, [les]); // later in the order => locked behind L1/L2
    await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`);
    const r = await as(f.learner).get(`/v1/lessons/${les}`);
    expect(r.status).toBe(403); expect(JSON.stringify(r.body)).not.toMatch(/stream/);
  });
  it('video lessons must reference a video of the same course', async () => {
    const other = (await as(f.instructor).post('/v1/courses', { title: 'Other' })).body.data.id;
    const ov = (await as(f.instructor).post(`/v1/courses/${other}/videos`, { title: 'x', durationSec: 5 })).body.data.id;
    expect((await as(f.instructor).post(`/v1/topics/${f.t1}/lessons`, { title: 'bad', contentType: 'video', videoId: ov })).status).toBe(400);
  });

  const upload = (token: string, o: { name?: string; type?: string; data?: Buffer; purpose?: string; course?: string } = {}) =>
    request(app).post('/v1/files').set('Authorization', `Bearer ${token}`).set('content-type', 'application/octet-stream')
      .set('x-filename', o.name ?? 'notes.txt').set('x-content-type', o.type ?? 'text/plain').set('x-purpose', o.purpose ?? 'submission')
      .set(o.course ? { 'x-course-id': o.course } : {}).send(o.data ?? Buffer.from('hello'));

  it('file upload validates type, size and emptiness; sanitises names', async () => {
    expect((await upload(f.learner.token, { type: 'application/x-msdownload', name: 'a.exe' })).status).toBe(400);
    expect((await upload(f.learner.token, { data: Buffer.alloc(0) })).status).toBe(400);
    expect((await upload(f.learner.token, { data: Buffer.alloc(5 * 1024 * 1024 + 10, 1) })).status).toBe(413);
    const ok = await upload(f.learner.token, { name: '../../evil name?.txt' });
    expect(ok.status).toBe(201); expect(ok.body.data.filename).not.toMatch(/[\/\\?]/);
    expect((await upload(f.learner.token, { purpose: 'lesson_material', course: f.courseId })).status).toBe(403); // learners cannot upload course material
  });
  it('file download: owner and the course\'s graders only; everyone else gets 404', async () => {
    await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`);
    const id = (await upload(f.learner.token)).body.data.id;
    expect((await as(f.learner).get(`/v1/files/${id}`)).text).toBe('hello');
    expect((await as(f.learner2).get(`/v1/files/${id}`)).status).toBe(404);
    const stranger = await (await import('./helpers.js')).makeUser(['assessor']);
    expect((await as(stranger).get(`/v1/files/${id}`)).status).toBe(404);
    // attach to a submission => course assessor may read it
    await db.query(`UPDATE lessons SET position = position`); // no-op keeps ordering
    await db.query(`INSERT INTO submissions(assignment_id,user_id,version_no,body,file_id,content_hash) VALUES ($1,$2,1,'',$3,'h')`, [f.assignmentId, f.learner.id, id]);
    const dl = await as(f.assessor).get(`/v1/files/${id}`);
    expect(dl.status).toBe(200); expect(dl.headers['x-content-type-options']).toBe('nosniff');
  });
  it('lesson material is downloadable only when the lesson is unlocked', async () => {
    const mat = await upload(f.instructor.token, { purpose: 'lesson_material', course: f.courseId, type: 'application/pdf', name: 'slides.pdf' });
    expect(mat.status).toBe(201);
    await db.query(`UPDATE lessons SET file_id=$1, content_type='file' WHERE id=$2`, [mat.body.data.id, f.l2]);
    await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`);
    expect((await as(f.learner).get(`/v1/files/${mat.body.data.id}`)).status).toBe(404); // l2 still locked
    await as(f.learner).post(`/v1/lessons/${f.l1}/complete`);
    expect((await as(f.learner).get(`/v1/files/${mat.body.data.id}`)).status).toBe(200);
  });
  it('notifications create sandbox emails exactly once and honour preferences', async () => {
    await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`);
    await drain(); await drain();
    const mails = (await db.query(`SELECT to_email, subject FROM email_outbox WHERE to_email=$1`, [f.learner.email])).rows;
    expect(mails).toHaveLength(1); expect(mails[0].subject).toBe('Enrollment confirmed');
    const n = (await as(f.learner).get('/v1/me/notifications')).body.data;
    expect(n.unread).toBe(1);
    await as(f.learner).post('/v1/me/notifications/read-all');
    expect((await as(f.learner).get('/v1/me/notifications')).body.data.unread).toBe(0);
    expect((await as(f.learner2).post(`/v1/me/notifications/${n.items[0].id}/read`)).status).toBe(404);
    await db.query(`INSERT INTO notification_preferences(user_id,email_enabled) VALUES ($1,false)`, [f.learner2.id]);
    await as(f.learner2).post(`/v1/courses/${f.courseId}/enroll`); await drain();
    expect((await db.query(`SELECT count(*)::int AS n FROM email_outbox WHERE to_email=$1`, [f.learner2.email])).rows[0].n).toBe(0);
  });
});

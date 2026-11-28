import request from 'supertest';
import jwt from 'jsonwebtoken';
import { beforeAll, beforeEach, describe, expect, it, afterAll } from 'vitest';
import { api, app, as, db, makeUser, resetDb } from './helpers.js';

beforeAll(resetDb);
beforeEach(resetDb);
afterAll(() => db.end());

describe('authentication', () => {
  it('registers a learner, issues access token + httpOnly refresh cookie', async () => {
    const r = await api().post('/v1/auth/register').send({ email: 'a@example.test', password: 'Passw0rd!', fullName: 'Ann' });
    expect(r.status).toBe(201);
    expect(r.body.data.user.roles).toEqual(['learner']);
    const cookie = (r.headers['set-cookie'] as unknown as string[])[0];
    expect(cookie).toMatch(/edu_refresh=/); expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/(;|$)/); // must be sent via the /api proxy prefix too (regression: was /v1/auth)
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(r.headers['x-request-id']).toBeTruthy();
  });

  it('ignores attempts to self-assign privileged roles at registration', async () => {
    const r = await api().post('/v1/auth/register').send({ email: 'b@example.test', password: 'Passw0rd!', fullName: 'Bob', roles: ['admin'], role: 'admin' });
    expect(r.body.data.user.roles).toEqual(['learner']);
  });

  it('rejects invalid input with a safe, consistent error shape', async () => {
    const r = await api().post('/v1/auth/register').send({ email: 'nope', password: '1', fullName: '' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(r.body.error.requestId).toBeTruthy();
    expect(JSON.stringify(r.body)).not.toMatch(/stack|at .*\.ts/i);
  });

  it('rejects malformed JSON without leaking internals', async () => {
    const r = await request(app).post('/v1/auth/login').set('content-type', 'application/json').send('{bad');
    expect(r.status).toBe(400); expect(r.body.error.code).toBe('INVALID_JSON');
  });

  it('prevents duplicate registration (case-insensitive email)', async () => {
    await api().post('/v1/auth/register').send({ email: 'dup@example.test', password: 'Passw0rd!', fullName: 'D' });
    const r = await api().post('/v1/auth/register').send({ email: 'DUP@example.test', password: 'Passw0rd!', fullName: 'D2' });
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('login failure is identical for unknown user and wrong password', async () => {
    const u = await makeUser(['learner']);
    const wrong = await api().post('/v1/auth/login').send({ email: u.email, password: 'wrong-password' });
    const unknown = await api().post('/v1/auth/login').send({ email: 'ghost@example.test', password: 'wrong-password' });
    expect(wrong.status).toBe(401); expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('requires a valid bearer token; rejects forged and expired tokens', async () => {
    expect((await api().get('/v1/auth/me')).status).toBe(401);
    expect((await api().get('/v1/auth/me').set('Authorization', 'Bearer garbage')).status).toBe(401);
    const u = await makeUser(['learner']);
    const forged = jwt.sign({ sub: u.id }, 'attacker-secret-attacker-secret-0000');
    expect((await api().get('/v1/auth/me').set('Authorization', `Bearer ${forged}`)).status).toBe(401);
    const expired = jwt.sign({ sub: u.id }, process.env.JWT_ACCESS_SECRET!, { expiresIn: -10 });
    expect((await api().get('/v1/auth/me').set('Authorization', `Bearer ${expired}`)).status).toBe(401);
    // alg=none token
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ sub: u.id })).toString('base64url') + '.';
    expect((await api().get('/v1/auth/me').set('Authorization', `Bearer ${none}`)).status).toBe(401);
  });

  it('rotates refresh tokens and revokes the whole family on reuse', async () => {
    const agent = request.agent(app);
    const reg = await agent.post('/v1/auth/register').send({ email: 'r@example.test', password: 'Passw0rd!', fullName: 'R' });
    const firstCookie = (reg.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    const r1 = await request(app).post('/v1/auth/refresh').set('Cookie', firstCookie);
    expect(r1.status).toBe(200);
    const secondCookie = (r1.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    expect(secondCookie).not.toBe(firstCookie);
    // replaying the OLD token = theft signal -> 401 and family revoked
    expect((await request(app).post('/v1/auth/refresh').set('Cookie', firstCookie)).status).toBe(401);
    expect((await request(app).post('/v1/auth/refresh').set('Cookie', secondCookie)).status).toBe(401);
    const log = await db.query(`SELECT 1 FROM audit_logs WHERE action='auth.refresh_reuse_detected'`);
    expect(log.rowCount).toBeGreaterThanOrEqual(1); // every replay of a revoked token is logged
  });

  it('logout revokes the refresh token', async () => {
    const reg = await api().post('/v1/auth/register').send({ email: 'lo@example.test', password: 'Passw0rd!', fullName: 'L' });
    const c = (reg.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    await request(app).post('/v1/auth/logout').set('Cookie', c);
    expect((await request(app).post('/v1/auth/refresh').set('Cookie', c)).status).toBe(401);
  });

  it('disabled accounts lose access immediately, even with a valid token', async () => {
    const admin = await makeUser(['admin']); const u = await makeUser(['learner']);
    expect((await as(u).get('/v1/auth/me')).status).toBe(200);
    expect((await as(admin).put(`/v1/admin/users/${u.id}/status`, { status: 'disabled' })).status).toBe(200);
    expect((await as(u).get('/v1/auth/me')).status).toBe(401);
  });

  it('role changes apply immediately (token carries no roles)', async () => {
    const admin = await makeUser(['admin']); const u = await makeUser(['learner']);
    expect((await as(u).post('/v1/courses', { title: 'X' })).status).toBe(403);
    await as(admin).put(`/v1/admin/users/${u.id}/roles`, { roles: ['learner', 'instructor'] });
    expect((await as(u).post('/v1/courses', { title: 'X' })).status).toBe(201);
  });

  it('non-admins cannot use admin endpoints', async () => {
    const u = await makeUser(['instructor']);
    for (const p of ['/v1/admin/users', '/v1/admin/audit-logs', '/v1/admin/jobs', '/v1/admin/reports/overview']) {
      expect((await as(u).get(p)).status).toBe(403);
    }
  });
});

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { withTx } from '../db/pool.js';
import { unauthorized, conflict } from '../errors.js';
import { authenticate, signAccess } from '../http/auth.js';
import { asyncH, ok, parse } from '../http/common.js';
import { audit } from '../http/policy.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const COOKIE = 'edu_refresh';

const registerSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(1).max(200),
});
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(128) });

// Path is '/' because the browser reaches the API through a same-origin proxy prefix (/api). The cookie is httpOnly +
// SameSite=Lax and is only ever read by the refresh/logout handlers.
function setRefreshCookie(ctx: Ctx, res: Response, token: string) {
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: ctx.cfg.NODE_ENV === 'production',
    path: '/', maxAge: ctx.cfg.REFRESH_TOKEN_TTL_DAYS * 86400_000,
  });
}

async function issueRefresh(ctx: Ctx, userId: string, familyId: string = randomUUID()) {
  const token = randomBytes(32).toString('base64url');
  await ctx.db.query(
    `INSERT INTO refresh_tokens(user_id, family_id, token_hash, expires_at) VALUES ($1,$2,$3, now() + ($4 || ' days')::interval)`,
    [userId, familyId, sha(token), String(ctx.cfg.REFRESH_TOKEN_TTL_DAYS)]);
  return token;
}

async function userView(ctx: Ctx, userId: string) {
  const r = await ctx.db.query(
    `SELECT u.id, u.email, u.full_name AS "fullName", COALESCE(array_agg(ur.role) FILTER (WHERE ur.role IS NOT NULL), ARRAY[]::text[]) AS roles
       FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.id WHERE u.id=$1 GROUP BY u.id`, [userId]);
  return r.rows[0];
}

export function authRouter(ctx: Ctx) {
  const r = Router();

  r.post('/register', asyncH(async (req, res) => {
    const b = parse(registerSchema, req.body);
    const hash = await bcrypt.hash(b.password, 10);
    const id = await withTx(ctx.db, async (tx) => {
      const ins = await tx.query(
        `INSERT INTO users(email, password_hash, full_name) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, [b.email, hash, b.fullName]);
      if (!ins.rows[0]) throw conflict('An account with this email already exists', 'EMAIL_TAKEN');
      // Self-registration only ever yields the learner role. Privileged roles are admin-assigned.
      await tx.query(`INSERT INTO user_roles(user_id, role) VALUES ($1,'learner')`, [ins.rows[0].id]);
      await audit(tx, ins.rows[0].id, 'user.register', 'user', ins.rows[0].id, {}, req.id);
      return ins.rows[0].id as string;
    });
    const refresh = await issueRefresh(ctx, id);
    setRefreshCookie(ctx, res, refresh);
    ok(res, { accessToken: signAccess(ctx, id), user: await userView(ctx, id) }, 201);
  }));

  r.post('/login', asyncH(async (req, res) => {
    const b = parse(loginSchema, req.body);
    const u = await ctx.db.query('SELECT id, password_hash, status FROM users WHERE lower(email)=lower($1)', [b.email]);
    const row = u.rows[0];
    // constant-ish work whether or not the user exists; identical error for both cases
    const good = await bcrypt.compare(b.password, row?.password_hash ?? '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali');
    if (!row || !good || row.status !== 'active') {
      await audit(ctx.db, null, 'auth.login_failed', 'user', null, { email: b.email.slice(0, 3) + '***' }, req.id);
      throw unauthorized('Invalid email or password');
    }
    const refresh = await issueRefresh(ctx, row.id);
    setRefreshCookie(ctx, res, refresh);
    ok(res, { accessToken: signAccess(ctx, row.id), user: await userView(ctx, row.id) });
  }));

  // Refresh-token rotation with reuse detection: replaying a revoked token revokes the whole family.
  r.post('/refresh', asyncH(async (req, res) => {
    const token = (req.cookies?.[COOKIE] as string | undefined) ?? (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);
    if (!token) throw unauthorized('No refresh token');
    const result = await withTx(ctx.db, async (tx) => {
      const f = await tx.query('SELECT id, user_id, family_id, revoked_at, expires_at FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE', [sha(token)]);
      const t = f.rows[0];
      if (!t) return { error: true as const };
      if (t.revoked_at) {
        await tx.query('UPDATE refresh_tokens SET revoked_at=now() WHERE family_id=$1 AND revoked_at IS NULL', [t.family_id]);
        await audit(tx, t.user_id, 'auth.refresh_reuse_detected', 'user', t.user_id, {}, req.id);
        return { error: true as const };
      }
      if (new Date(t.expires_at) < new Date()) return { error: true as const };
      await tx.query('UPDATE refresh_tokens SET revoked_at=now() WHERE id=$1', [t.id]);
      return { userId: t.user_id as string, familyId: t.family_id as string };
    });
    if ('error' in result) throw unauthorized('Session expired, please sign in again');
    const st = await ctx.db.query(`SELECT status FROM users WHERE id=$1`, [result.userId]);
    if (st.rows[0]?.status !== 'active') throw unauthorized('Account unavailable');
    setRefreshCookie(ctx, res, await issueRefresh(ctx, result.userId, result.familyId));
    ok(res, { accessToken: signAccess(ctx, result.userId), user: await userView(ctx, result.userId) });
  }));

  r.post('/logout', asyncH(async (req, res) => {
    const token = req.cookies?.[COOKIE] as string | undefined;
    if (token) await ctx.db.query('UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL', [sha(token)]);
    res.clearCookie(COOKIE, { path: '/' });
    ok(res, { loggedOut: true });
  }));

  r.get('/me', authenticate(ctx), asyncH(async (req, res) => { ok(res, await userView(ctx, req.user!.id)); }));

  return r;
}

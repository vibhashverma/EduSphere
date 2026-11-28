import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import type { AuthUser, Ctx, Role } from '../context.js';
import { forbidden, unauthorized } from '../errors.js';

export function signAccess(ctx: Ctx, userId: string): string {
  return jwt.sign({ sub: userId }, ctx.cfg.JWT_ACCESS_SECRET, { expiresIn: ctx.cfg.ACCESS_TOKEN_TTL_SEC, algorithm: 'HS256' });
}

/** Authenticates the bearer token, then loads CURRENT roles/status from the DB so role changes and disabling apply immediately. */
export const authenticate = (ctx: Ctx): RequestHandler => async (req, _res, next) => {
  try {
    const h = req.header('authorization');
    if (!h?.startsWith('Bearer ')) throw unauthorized();
    let sub: string;
    try {
      const p = jwt.verify(h.slice(7), ctx.cfg.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
      sub = (p as { sub: string }).sub;
    } catch { throw unauthorized('Invalid or expired token'); }
    const r = await ctx.db.query(
      `SELECT u.id, u.email, u.full_name, u.status,
              COALESCE(array_agg(ur.role) FILTER (WHERE ur.role IS NOT NULL), ARRAY[]::text[]) AS roles
         FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id WHERE u.id = $1 GROUP BY u.id`, [sub]);
    const row = r.rows[0];
    if (!row || row.status !== 'active') throw unauthorized('Account unavailable');
    req.user = { id: row.id, email: row.email, fullName: row.full_name, roles: row.roles as Role[] };
    next();
  } catch (e) { next(e); }
};

export const requireRole = (...roles: Role[]): RequestHandler => (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (!req.user.roles.some((r) => roles.includes(r))) return next(forbidden());
  next();
};

export const isAdmin = (u: AuthUser) => u.roles.includes('admin');

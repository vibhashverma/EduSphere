import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z, ZodError, type ZodType } from 'zod';
import { AppError, badRequest } from '../errors.js';
import { logger } from '../logger.js';

export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.header('x-request-id');
  req.id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader('x-request-id', req.id);
  next();
};

export const metrics = { requests: 0, errors5xx: 0, byStatus: {} as Record<string, number> };

export const accessLog: RequestHandler = (req, res, next) => {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    metrics.requests++;
    metrics.byStatus[res.statusCode] = (metrics.byStatus[res.statusCode] ?? 0) + 1;
    if (res.statusCode >= 500) metrics.errors5xx++;
    logger.info({
      requestId: req.id, method: req.method, path: req.path, status: res.statusCode,
      ms: Number(process.hrtime.bigint() - start) / 1e6, userId: req.user?.id,
    }, 'request');
  });
  next();
};

export const asyncH = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { fn(req, res).catch(next); };

export function parse<T extends ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw badRequest('Invalid input', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

export const ok = (res: Response, data: unknown, status = 200, meta?: unknown) =>
  res.status(status).json(meta ? { data, meta } : { data });

export const uuidParam = z.string().uuid();
export function idParam(req: Request, name = 'id'): string {
  const r = uuidParam.safeParse(req.params[name]);
  if (!r.success) throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  return r.data;
}

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export const pageMeta = (page: number, pageSize: number, total: number) =>
  ({ page, pageSize, total, totalPages: Math.ceil(total / pageSize) });

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  let status = 500, code = 'INTERNAL_ERROR', message = 'Something went wrong', details: unknown;
  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err instanceof ZodError) {
    status = 400; code = 'VALIDATION_ERROR'; message = 'Invalid input';
  } else if ((err as { type?: string }).type === 'entity.parse.failed') {
    status = 400; code = 'INVALID_JSON'; message = 'Request body is not valid JSON';
  } else if ((err as { type?: string }).type === 'entity.too.large') {
    status = 413; code = 'PAYLOAD_TOO_LARGE'; message = 'Request body too large';
  } else {
    const pgCode = (err as { code?: string }).code;
    if (pgCode === '23505') { status = 409; code = 'DUPLICATE'; message = 'A record with these values already exists'; }
    else if (pgCode === '23503') { status = 409; code = 'REFERENCE_ERROR'; message = 'Referenced record is missing or still in use'; }
    else if (pgCode === '23514') { status = 400; code = 'CONSTRAINT_VIOLATION'; message = 'Value violates a data rule'; }
    else if (pgCode === '22P02') { status = 400; code = 'VALIDATION_ERROR'; message = 'Malformed value'; }
  }
  if (status >= 500) {
    logger.error({ requestId: req.id, err: err instanceof Error ? { message: err.message, stack: err.stack } : String(err) }, 'unhandled error');
  }
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}), requestId: req.id } });
}

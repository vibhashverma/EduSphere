import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { Ctx } from './context.js';
import { accessLog, errorHandler, metrics, requestId } from './http/common.js';
import { adminRouter } from './modules/admin.js';
import { assessmentsRouter } from './modules/assessments.js';
import { assignmentsRouter } from './modules/assignments.js';
import { authRouter } from './modules/auth.js';
import { certificatesRouter } from './modules/certificates.js';
import { coursesRouter } from './modules/courses.js';
import { learningRouter } from './modules/learning.js';
import { mediaRouter } from './modules/media.js';

export function createApp(ctx: Ctx) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestId);
  app.use(accessLog);
  app.use(helmet());
  app.use(cors({ origin: ctx.cfg.CORS_ORIGIN.split(','), credentials: true }));
  app.use(cookieParser());
  // raw-body routes (webhook signature, file upload) must bypass the JSON parser
  const json = express.json({ limit: '1mb' });
  app.use((req, res, next) => (req.path.startsWith('/v1/webhooks') || req.path === '/v1/files' ? next() : json(req, res, next)));

  // Ops endpoints
  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.get('/ready', async (_req, res) => {
    try { await ctx.db.query('SELECT 1'); res.json({ status: 'ready', db: 'up' }); }
    catch { res.status(503).json({ status: 'not_ready', db: 'down' }); }
  });
  app.get('/metrics', (_req, res) => {
    res.type('text/plain').send(
      `# TYPE edusphere_http_requests_total counter\nedusphere_http_requests_total ${metrics.requests}\n` +
      `# TYPE edusphere_http_5xx_total counter\nedusphere_http_5xx_total ${metrics.errors5xx}\n` +
      Object.entries(metrics.byStatus).map(([s, n]) => `edusphere_http_responses_total{status="${s}"} ${n}`).join('\n') + '\n');
  });

  const v1 = express.Router();
  v1.use('/auth', authRouter(ctx));
  v1.use(coursesRouter(ctx));
  v1.use(learningRouter(ctx));
  v1.use(assessmentsRouter(ctx));
  v1.use(assignmentsRouter(ctx));
  v1.use(certificatesRouter(ctx));
  v1.use(mediaRouter(ctx));
  v1.use(adminRouter(ctx));
  app.use('/v1', v1);

  app.use((req, res) => { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found', requestId: req.id } }); });
  app.use(errorHandler);
  return app;
}

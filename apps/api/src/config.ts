import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be >= 32 chars'),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(7),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  PYTHON_SERVICE_URL: z.string().default('http://localhost:8010'),
  PYTHON_SERVICE_TOKEN: z.string().default('dev-service-token'),
  PYTHON_TIMEOUT_MS: z.coerce.number().default(3000),
  STORAGE_DIR: z.string().default('./storage'),
  STORAGE_SIGNING_SECRET: z.string().min(16).default('dev-storage-secret-change-me'),
  VIDEO_SIGNING_SECRET: z.string().min(16).default('dev-video-secret-change-me'),
  PAYMENT_WEBHOOK_SECRET: z.string().min(16).default('dev-webhook-secret-change'),
  PUBLIC_API_URL: z.string().default('http://localhost:4000'),
  LOG_LEVEL: z.string().default('info'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Print variable names only, never values.
    const names = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${names}`);
  }
  return parsed.data;
}

import type { Config } from './config.js';
import type { Db } from './db/pool.js';
import type { GradingClient } from './integrations/python.js';
import type { Storage } from './integrations/storage.js';

export interface Ctx {
  db: Db;
  cfg: Config;
  grader: GradingClient;
  storage: Storage;
}

export type Role = 'learner' | 'instructor' | 'author' | 'assessor' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  roles: Role[];
}

declare module 'express-serve-static-core' {
  interface Request {
    id: string;
    user?: AuthUser;
  }
}

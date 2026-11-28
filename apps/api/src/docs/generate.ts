/** Generates docs/api/openapi.json, openapi.yaml and postman_collection.json from the live Express route table. */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createPool } from '../db/pool.js';
import { httpGradingClient } from '../integrations/python.js';
import { localStorageAdapter } from '../integrations/storage.js';
import { listRoutes } from './routes.js';
import { buildOpenApi, buildPostman } from './spec.js';

const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
const app = createApp({ db, cfg, grader: httpGradingClient(cfg.PYTHON_SERVICE_URL, cfg.PYTHON_SERVICE_TOKEN, cfg.PYTHON_TIMEOUT_MS), storage: localStorageAdapter(cfg.STORAGE_DIR) });
const spec = buildOpenApi(listRoutes(app));
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../docs/api');
mkdirSync(dir, { recursive: true });
writeFileSync(path.join(dir, 'openapi.json'), JSON.stringify(spec, null, 2) + '\n');
writeFileSync(path.join(dir, 'openapi.yaml'), stringify(spec));
writeFileSync(path.join(dir, 'EduSphere.postman_collection.json'), JSON.stringify(buildPostman(spec), null, 2) + '\n');
console.log(`wrote OpenAPI (${Object.keys(spec.paths).length} paths, ${listRoutes(app).length} operations) + Postman collection to docs/api`);
await db.end();

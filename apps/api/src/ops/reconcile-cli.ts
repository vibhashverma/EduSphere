/** npm run reconcile -w apps/api   -> prints integrity findings as JSON; exit code 1 if any HIGH finding. */
import { loadConfig } from '../config.js';
import { createPool } from '../db/pool.js';
import { reconcile } from './reconcile.js';

const db = createPool(loadConfig().DATABASE_URL);
const findings = await reconcile(db);
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), findings }, null, 2));
await db.end();
process.exit(findings.some((f) => f.severity === 'high') ? 1 : 0);

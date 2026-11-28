import { afterAll, describe, expect, it } from 'vitest';
import { listRoutes } from '../src/docs/routes.js';
import { buildOpenApi, buildPostman, ROWS } from '../src/docs/spec.js';
import { app, db } from './helpers.js';

afterAll(() => db.end());

describe('API documentation stays in sync with the implementation', () => {
  const routes = listRoutes(app);
  const documented = new Set(ROWS.map((r) => r[0]));
  it('every implemented route is documented', () => {
    const missing = routes.map((r) => `${r.method} ${r.path}`).filter((k) => !documented.has(k));
    expect(missing).toEqual([]);
  });
  it('every documented route is implemented (no stale docs)', () => {
    const implemented = new Set(routes.map((r) => `${r.method} ${r.path}`));
    expect([...documented].filter((k) => !implemented.has(k))).toEqual([]);
  });
  it('OpenAPI + Postman are well-formed and cover all operations', () => {
    const spec = buildOpenApi(routes);
    const ops = Object.values(spec.paths).flatMap((p) => Object.keys(p));
    expect(ops).toHaveLength(routes.length);
    expect(spec.openapi).toBe('3.0.3');
    const pm = buildPostman(spec);
    expect(pm.item.flatMap((f) => f.item)).toHaveLength(routes.length);
    const login = pm.item.flatMap((f) => f.item as any[]).find((i) => i.name === 'POST /v1/auth/login');
    expect(login.event[0].script.exec.join('')).toContain('accessToken');
  });
  it('the Assessment-13 core endpoints carry examples', () => {
    const spec: any = buildOpenApi(routes);
    for (const [p, m] of [['/v1/courses/{id}/enroll', 'post'], ['/v1/lessons/{id}/complete', 'post'], ['/v1/attempts/{id}/submit', 'post'], ['/v1/submissions/{id}/grade', 'post'], ['/v1/courses/{id}/certificate', 'post']]) {
      const op = spec.paths[p][m];
      expect(op.responses['200'] ?? op.responses['201']).toBeDefined();
      expect(JSON.stringify(op)).toContain('example');
    }
  });
});

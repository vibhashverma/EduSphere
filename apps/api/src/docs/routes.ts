import type { Express } from 'express';

export interface RouteInfo { method: string; path: string }

/** Enumerates every route registered on the Express app (Express 5 router stack) as OpenAPI-style paths. */
export function listRoutes(app: Express): RouteInfo[] {
  const out: RouteInfo[] = [];
  const walk = (stack: any[], prefix: string) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const m of Object.keys(layer.route.methods)) {
          out.push({ method: m.toUpperCase(), path: (prefix + layer.route.path).replace(/:([A-Za-z]+)/g, '{$1}') });
        }
      } else if (layer.handle?.stack) {
        walk(layer.handle.stack, prefix + (typeof layer.rawPath === 'string' && layer.rawPath !== '/' ? layer.rawPath : ''));
      }
    }
  };
  walk((app as any).router.stack, '');
  return out.sort((a, b) => (a.path + a.method).localeCompare(b.path + b.method));
}

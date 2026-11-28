/** Typed API client. The access token lives in memory only; the refresh token is an httpOnly cookie (same-origin via Next rewrite). */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown, public requestId?: string) { super(message); }
}

export interface User { id: string; email: string; fullName: string; roles: Role[] }
export type Role = 'learner' | 'instructor' | 'author' | 'assessor' | 'admin';
export interface Page<T> { data: T[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
export const setAccessToken = (t: string | null) => { accessToken = t; };
export const getAccessToken = () => accessToken;

async function parseError(res: Response): Promise<ApiError> {
  try {
    const b = await res.json();
    return new ApiError(res.status, b.error?.code ?? 'ERROR', b.error?.message ?? 'Request failed', b.error?.details, b.error?.requestId);
  } catch { return new ApiError(res.status, 'ERROR', 'Request failed'); }
}

export async function refreshSession(): Promise<User | null> {
  const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' });
  if (!res.ok) { accessToken = null; return null; }
  const b = await res.json();
  accessToken = b.data.accessToken;
  return b.data.user as User;
}

async function silentRefresh(): Promise<boolean> {
  refreshing ??= refreshSession().then((u) => !!u).finally(() => { refreshing = null; });
  return refreshing;
}

export async function request<T = unknown>(method: string, path: string, body?: unknown, raw?: { headers: Record<string, string>; data: BodyInit }, retry = true): Promise<{ data: T; meta?: Page<unknown>['meta'] }> {
  const headers: Record<string, string> = { ...(raw?.headers ?? {}) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  const res = await fetch(`/api${path}`, { method, headers, body: raw ? raw.data : body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  if (res.status === 401 && retry && !path.startsWith('/auth/') && (await silentRefresh())) return request<T>(method, path, body, raw, false);
  if (!res.ok) throw await parseError(res);
  return res.json();
}

export const api = {
  get: <T>(p: string) => request<T>('GET', p).then((r) => r.data),
  page: <T>(p: string) => request<T[]>('GET', p) as Promise<Page<T>>,
  post: <T>(p: string, b: unknown = {}) => request<T>('POST', p, b).then((r) => r.data),
  put: <T>(p: string, b: unknown = {}) => request<T>('PUT', p, b).then((r) => r.data),
  patch: <T>(p: string, b: unknown = {}) => request<T>('PATCH', p, b).then((r) => r.data),
  del: <T>(p: string) => request<T>('DELETE', p).then((r) => r.data),
  upload: <T>(p: string, file: File, headers: Record<string, string>) =>
    request<T>('POST', p, undefined, { headers: { 'x-filename': file.name, 'x-content-type': file.type, 'content-type': 'application/octet-stream', ...headers }, data: file }).then((r) => r.data),
};

export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

export const staffRoles: Role[] = ['instructor', 'author', 'assessor', 'admin'];
export const hasRole = (u: User | null | undefined, ...r: Role[]) => !!u && u.roles.some((x) => r.includes(x));

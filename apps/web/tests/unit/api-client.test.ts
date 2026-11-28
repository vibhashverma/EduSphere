import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, errMsg, hasRole, setAccessToken } from '@/lib/api';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('api client', () => {
  const fetchMock = vi.fn();
  beforeEach(() => { vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset(); setAccessToken('tok-1'); });
  afterEach(() => vi.unstubAllGlobals());

  it('sends the bearer token and unwraps { data }', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { data: { ok: true } }));
    expect(await api.get('/me/enrollments')).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/me/enrollments'); expect(init.headers.authorization).toBe('Bearer tok-1');
  });

  it('turns API errors into ApiError with code, message and request id (no stack/internal data)', async () => {
    fetchMock.mockResolvedValueOnce(json(403, { error: { code: 'LESSON_LOCKED', message: 'This lesson is locked', requestId: 'r-1', details: { reasons: ['X'] } } }));
    const e = await api.post('/lessons/1/complete').catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 403, code: 'LESSON_LOCKED', requestId: 'r-1' });
    expect(errMsg(e)).toBe('This lesson is locked');
  });

  it('shows a generic message for unknown failures', () => { expect(errMsg(new Error('secret stack info'))).toBe('Something went wrong. Please try again.'); });

  it('on 401 refreshes the session once and retries the request with the new token', async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' } }))
      .mockResolvedValueOnce(json(200, { data: { accessToken: 'tok-2', user: { id: 'u' } } }))
      .mockResolvedValueOnce(json(200, { data: [1, 2] }));
    expect(await api.get('/courses')).toEqual([1, 2]);
    expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/refresh');
    expect(fetchMock.mock.calls[2][1].headers.authorization).toBe('Bearer tok-2');
  });

  it('does not loop forever when refresh fails', async () => {
    fetchMock.mockResolvedValue(json(401, { error: { code: 'UNAUTHENTICATED', message: 'nope' } }));
    await expect(api.get('/courses')).rejects.toMatchObject({ status: 401 });
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('role helper', () => {
    expect(hasRole({ id: '1', email: 'a', fullName: 'a', roles: ['learner'] }, 'admin')).toBe(false);
    expect(hasRole({ id: '1', email: 'a', fullName: 'a', roles: ['learner', 'admin'] }, 'admin')).toBe(true);
    expect(hasRole(null, 'admin')).toBe(false);
  });
});

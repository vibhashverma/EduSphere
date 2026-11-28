import { AppError, unavailable } from '../errors.js';
import { logger } from '../logger.js';

export interface McqQuestion { id: string; points: number; kind: 'single' | 'multi'; correct_option_ids: string[] }
export interface McqAnswer { question_id: string; selected_option_ids: string[] }
export interface McqResult {
  items: { question_id: string; points_awarded: string; max_points: string; correct: boolean }[];
  points: string; max_points: string; score_pct: string; passed: boolean;
}
export interface CertificateData {
  recipient: string; course_title: string; issued_on: string; serial: string; verification_code: string;
  grade_summary: string; checksum: string;
}

export interface GradingClient {
  gradeMcq(input: { questions: McqQuestion[]; answers: McqAnswer[]; passing_pct: string }): Promise<McqResult>;
  prepareCertificate(input: Record<string, unknown>): Promise<CertificateData>;
  call<T>(path: string, body: unknown): Promise<T>;
}

/**
 * HTTP client for the FastAPI service. All endpoints are pure functions (no side effects), so a single retry
 * on network errors / 5xx is safe. 4xx responses are never retried. Timeouts are enforced.
 */
export function httpGradingClient(baseUrl: string, token: string, timeoutMs: number): GradingClient {
  async function call<T>(path: string, body: unknown): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.status >= 500) { lastErr = new Error(`python ${res.status}`); continue; }
        if (!res.ok) {
          // 4xx = the input was rejected by the processing service's validation; surface its safe message as a 400
          const detail = await res.json().catch(() => null) as { error?: { message?: string } } | null;
          throw new AppError(400, 'VALIDATION_ERROR', detail?.error?.message ?? 'Input rejected by the processing service');
        }
        return (await res.json()) as T;
      } catch (e) {
        if (e instanceof AppError) throw e;
        lastErr = e;
      }
    }
    logger.warn({ path, err: String(lastErr) }, 'python service call failed');
    throw unavailable('Grading/analytics service is temporarily unavailable');
  }
  return {
    call,
    gradeMcq: (input) => call('/v1/grading/mcq', input),
    prepareCertificate: (input) => call('/v1/certificates/prepare', input),
  };
}

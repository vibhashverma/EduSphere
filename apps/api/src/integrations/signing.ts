import { createHmac, timingSafeEqual } from 'node:crypto';

export const hmac = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('hex');

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8'), y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Short-lived signed playback token for the MOCK streaming provider. */
export function signPlayback(secret: string, assetId: string, userId: string, ttlSec = 300, now = Date.now()) {
  const exp = Math.floor(now / 1000) + ttlSec;
  const sig = hmac(secret, `${assetId}.${userId}.${exp}`);
  return { exp, token: `${exp}.${sig}` };
}

export function verifyPlayback(secret: string, assetId: string, userId: string, token: string, now = Date.now()): boolean {
  const [expStr, sig] = token.split('.');
  const exp = Number(expStr);
  if (!sig || !Number.isInteger(exp) || exp * 1000 < now) return false;
  return safeEqualHex(sig, hmac(secret, `${assetId}.${userId}.${exp}`));
}

/** Webhook signature: header `t=<unix>,v1=<hmac(secret, "<t>.<rawBody>")>`; 5 minute replay window. */
export function signWebhook(secret: string, rawBody: string, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${hmac(secret, `${t}.${rawBody}`)}`;
}

export function verifyWebhook(secret: string, header: string | undefined, rawBody: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1 || Math.abs(nowSec - t) > toleranceSec) return false;
  return safeEqualHex(parts.v1, hmac(secret, `${t}.${rawBody}`));
}

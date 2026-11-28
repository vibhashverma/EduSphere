import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().min(1, 'Email is required').email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});
export const registerSchema = z.object({
  fullName: z.string().trim().min(1, 'Name is required').max(200),
  email: z.string().min(1, 'Email is required').email('Enter a valid email address'),
  password: z.string().min(8, 'Use at least 8 characters').max(128),
});
export const courseSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200),
  description: z.string().max(10_000),
  priceCents: z.number().int().min(0, 'Price cannot be negative'),
});
export const submissionSchema = z.object({ body: z.string().trim().min(1, 'Write your answer or attach a file') });

/** Returns { field: message } or null. Used for visible, accessible inline validation (server re-validates everything). */
export function fieldErrors<T extends z.ZodType>(schema: T, data: unknown): Record<string, string> | null {
  const r = schema.safeParse(data);
  if (r.success) return null;
  const out: Record<string, string> = {};
  for (const i of r.error.issues) out[String(i.path[0] ?? '_')] ??= i.message;
  return out;
}

export const money = (cents: number) => (cents === 0 ? 'Free' : `$${(cents / 100).toFixed(2)}`);
export const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

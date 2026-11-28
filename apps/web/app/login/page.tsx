'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Input } from '@/components/ui';
import { errMsg } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fieldErrors, loginSchema } from '@/lib/schemas';

export default function LoginPage() {
  const { login, user } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (user) router.replace('/dashboard'); }, [user, router]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = fieldErrors(loginSchema, form);
    setErrors(v ?? {}); setServerError('');
    if (v) return;
    setBusy(true);
    try { await login(form.email, form.password); router.push('/dashboard'); }
    catch (err) { setServerError(errMsg(err)); }
    finally { setBusy(false); }
  }

  return (
    <div className="mx-auto max-w-md">
      <Card>
        <h1 className="mb-4 text-2xl font-bold">Sign in</h1>
        <form onSubmit={submit} noValidate className="space-y-4">
          {serverError && <Alert>{serverError}</Alert>}
          <Input label="Email" type="email" autoComplete="email" value={form.email} error={errors.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Input label="Password" type="password" autoComplete="current-password" value={form.password} error={errors.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <Button type="submit" loading={busy} className="w-full">Sign in</Button>
        </form>
        <p className="mt-4 text-sm text-slate-600">New here? <Link className="font-medium text-brand-700 underline" href="/register">Create an account</Link></p>
        <details className="mt-4 text-xs text-slate-500"><summary className="cursor-pointer">Demo accounts (synthetic)</summary>
          <p className="mt-1">learner1@edusphere.test · instructor@edusphere.test · assessor@edusphere.test · admin@edusphere.test<br />Password: Passw0rd!</p>
        </details>
      </Card>
    </div>
  );
}

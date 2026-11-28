'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Card, Input } from '@/components/ui';
import { errMsg } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fieldErrors, registerSchema } from '@/lib/schemas';

export default function RegisterPage() {
  const { register } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState({ fullName: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = fieldErrors(registerSchema, form);
    setErrors(v ?? {}); setServerError('');
    if (v) return;
    setBusy(true);
    try { await register(form.email, form.password, form.fullName); router.push('/dashboard'); }
    catch (err) { setServerError(errMsg(err)); }
    finally { setBusy(false); }
  }
  return (
    <div className="mx-auto max-w-md">
      <Card>
        <h1 className="mb-4 text-2xl font-bold">Create your account</h1>
        <form onSubmit={submit} noValidate className="space-y-4">
          {serverError && <Alert>{serverError}</Alert>}
          <Input label="Full name" autoComplete="name" value={form.fullName} error={errors.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
          <Input label="Email" type="email" autoComplete="email" value={form.email} error={errors.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Input label="Password" type="password" autoComplete="new-password" hint="At least 8 characters" value={form.password} error={errors.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <Button type="submit" loading={busy} className="w-full">Create account</Button>
        </form>
        <p className="mt-4 text-sm text-slate-600">Already registered? <Link className="font-medium text-brand-700 underline" href="/login">Sign in</Link></p>
      </Card>
    </div>
  );
}

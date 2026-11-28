'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Button, Card, Empty, Input, Loading, PageHeader, Table, Textarea, statusTone } from '@/components/ui';
import { api, errMsg } from '@/lib/api';
import { courseSchema, fieldErrors, fmtDate, money } from '@/lib/schemas';

interface Row { id: string; title: string; status: string; currentVersion: number; priceCents: number; enrolledCount: number; updatedAt: string }

function Manage() {
  const qc = useQueryClient(); const router = useRouter();
  const q = useQuery({ queryKey: ['manage-courses'], queryFn: () => api.get<Row[]>('/manage/courses') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: '', description: '', price: '0' });
  const [errors, setErrors] = useState<Record<string, string>>({}); const [err, setErr] = useState('');
  const create = useMutation({
    mutationFn: () => api.post<{ id: string }>('/courses', { title: f.title, description: f.description, priceCents: Math.round(Number(f.price) * 100) }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['manage-courses'] }); router.push(`/manage/courses/${r.id}`); },
    onError: (e) => setErr(errMsg(e)),
  });
  return (
    <>
      <PageHeader title="Course builder" subtitle="Courses you own or are assigned to." actions={<Button onClick={() => setOpen(!open)} aria-expanded={open}>New course</Button>} />
      {open && (
        <Card className="mb-6">
          <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); const v = fieldErrors(courseSchema, { title: f.title, description: f.description, priceCents: Math.round(Number(f.price) * 100) || 0 }); setErrors(v ?? {}); setErr(''); if (!v) create.mutate(); }}>
            {err && <Alert>{err}</Alert>}
            <Input label="Title" value={f.title} error={errors.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            <Textarea label="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
            <Input label="Price (USD, 0 = free)" type="number" min="0" step="0.01" value={f.price} error={errors.priceCents} onChange={(e) => setF({ ...f, price: e.target.value })} />
            <Button type="submit" loading={create.isPending}>Create draft</Button>
          </form>
        </Card>
      )}
      {q.isLoading ? <Loading /> : q.isError ? <Alert>{errMsg(q.error)}</Alert> : !q.data?.length ? <Empty title="No courses yet">Create your first course above.</Empty> : (
        <Table caption="Courses you manage" head={['Title', 'Status', 'Version', 'Price', 'Learners', 'Updated']}>
          {q.data.map((c) => (
            <tr key={c.id}><td className="px-4 py-2"><Link className="font-medium text-brand-700 hover:underline" href={`/manage/courses/${c.id}`}>{c.title}</Link></td>
              <td className="px-4 py-2"><Badge tone={statusTone(c.status)}>{c.status}</Badge></td><td className="px-4 py-2">v{c.currentVersion}</td><td className="px-4 py-2">{money(c.priceCents)}</td><td className="px-4 py-2">{c.enrolledCount}</td><td className="px-4 py-2">{fmtDate(c.updatedAt)}</td></tr>
          ))}
        </Table>
      )}
    </>
  );
}
export default function Page() { return <RequireAuth roles={['instructor', 'author', 'admin']}><Manage /></RequireAuth>; }

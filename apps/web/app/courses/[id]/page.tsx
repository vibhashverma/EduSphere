'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Button, Card, Loading, PageHeader, statusTone } from '@/components/ui';
import { api, errMsg } from '@/lib/api';
import { money } from '@/lib/schemas';

interface Detail { id: string; title: string; description: string; status: string; priceCents: number; ownerName: string; isStaff: boolean; sequential: boolean;
  topics: { id: string; title: string; lessons: { id: string; title: string; contentType: string; durationMin: number }[] }[]; enrollment: { id: string; status: string } | null }

function CourseDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter(); const qc = useQueryClient();
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const q = useQuery({ queryKey: ['course', id], queryFn: () => api.get<Detail>(`/courses/${id}`) });

  const enroll = useMutation({
    mutationFn: () => api.post(`/courses/${id}/enroll`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['course', id] }); qc.invalidateQueries({ queryKey: ['my-enrollments'] }); router.push(`/learn/${id}`); },
    onError: (e) => setMsg({ kind: 'error', text: errMsg(e) }),
  });
  // Paid course: SANDBOX checkout (no real money). The "pay" call simulates the provider sending a signed webhook.
  const pay = useMutation({
    mutationFn: async () => {
      const co = await api.post<{ providerRef: string }>(`/courses/${id}/checkout`);
      return api.post(`/sandbox/payments/${co.providerRef}/pay`, { outcome: 'success' });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['course', id] }); setMsg({ kind: 'success', text: 'Sandbox payment confirmed. You are enrolled.' }); router.push(`/learn/${id}`); },
    onError: (e) => setMsg({ kind: 'error', text: errMsg(e) }),
  });

  if (q.isLoading) return <Loading />;
  if (q.isError) return <Alert>{errMsg(q.error)}</Alert>;
  const c = q.data!;
  const enrolled = c.enrollment && c.enrollment.status !== 'cancelled';
  return (
    <>
      <PageHeader title={c.title} subtitle={`By ${c.ownerName} · ${c.sequential ? 'Lessons unlock in order' : 'Open order'}`}
        actions={<Badge tone={statusTone(c.status)}>{c.status}</Badge>} />
      <div className="grid gap-6 md:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <Card><h2 className="mb-2 font-semibold">About this course</h2><p className="whitespace-pre-wrap text-sm text-slate-700">{c.description || 'No description provided.'}</p></Card>
          <Card><h2 className="mb-3 font-semibold">Syllabus</h2>
            <ol className="space-y-3">
              {c.topics.map((t, i) => (
                <li key={t.id}><p className="font-medium">{i + 1}. {t.title}</p>
                  <ul className="ml-5 mt-1 list-disc text-sm text-slate-600">{t.lessons.map((l) => <li key={l.id}>{l.title} <span className="text-xs text-slate-400">({l.contentType}, {l.durationMin} min)</span></li>)}</ul>
                </li>
              ))}
            </ol>
          </Card>
        </div>
        <aside><Card>
          <p className="text-2xl font-bold">{money(c.priceCents)}</p>
          {msg && <div className="my-3"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
          {enrolled ? <Link href={`/learn/${c.id}`} className="mt-3 block rounded-md bg-brand-600 px-4 py-2 text-center text-sm font-semibold text-white">Go to course</Link>
            : c.isStaff ? <Link href={`/manage/courses/${c.id}`} className="mt-3 block rounded-md bg-brand-600 px-4 py-2 text-center text-sm font-semibold text-white">Edit in course builder</Link>
            : c.priceCents > 0 ? (<><Button className="mt-3 w-full" loading={pay.isPending} onClick={() => pay.mutate()}>Buy (sandbox payment)</Button><p className="mt-2 text-xs text-slate-500">SANDBOX: no real money is charged.</p></>)
            : <Button className="mt-3 w-full" loading={enroll.isPending} onClick={() => enroll.mutate()}>Enroll for free</Button>}
        </Card></aside>
      </div>
    </>
  );
}

export default function Page() { return <RequireAuth><CourseDetail /></RequireAuth>; }

'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Button, Card, Loading, PageHeader, Textarea, statusTone } from '@/components/ui';
import { api, errMsg } from '@/lib/api';
import { fieldErrors, fmtDate, submissionSchema } from '@/lib/schemas';

interface Detail { id: string; courseId: string; title: string; instructions: string; dueAt: string | null; allowLate: boolean; maxSubmissions: number; passingPct: string;
  criteria: { id: string; title: string; maxPoints: string }[];
  mySubmissions: { id: string; versionNo: number; body: string; isLate: boolean; status: string; submittedAt: string; scorePct: string | null; passed: boolean | null; feedback: string | null; points: string | null; maxPoints: string | null }[] }

function AssignmentPage() {
  const { id } = useParams<{ id: string }>(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['assignment', id], queryFn: () => api.get<Detail>(`/assignments/${id}`) });
  const [body, setBody] = useState(''); const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({}); const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const submit = useMutation({
    mutationFn: async () => {
      let fileId: string | null = null;
      if (file) fileId = (await api.upload<{ id: string }>('/files', file, { 'x-purpose': 'submission' })).id;
      return api.post<{ duplicate: boolean; versionNo: number }>(`/assignments/${id}/submissions`, { body, fileId });
    },
    onSuccess: (r) => { setMsg({ kind: 'success', text: r.duplicate ? 'This is identical to your latest submission; nothing new was created.' : `Submitted as version ${r.versionNo}.` }); setBody(''); setFile(null); qc.invalidateQueries({ queryKey: ['assignment', id] }); qc.invalidateQueries({ queryKey: ['assignments'] }); },
    onError: (e) => setMsg({ kind: 'error', text: errMsg(e) }),
  });

  if (q.isLoading) return <Loading />;
  if (q.isError) return <Alert>{errMsg(q.error)}</Alert>;
  const a = q.data!; const used = a.mySubmissions.length;
  return (
    <>
      <PageHeader title={a.title} subtitle={`Due ${fmtDate(a.dueAt)}${a.allowLate ? ' (late work allowed)' : ''} · pass mark ${a.passingPct}% · ${used}/${a.maxSubmissions} submissions`}
        actions={<>{a.dueAt && <a href={`/api/assignments/${a.id}/calendar.ics`} className="text-sm font-medium text-brand-700 underline">Add deadline to calendar (.ics, sandbox)</a>}<Link href={`/learn/${a.courseId}`} className="text-sm font-medium text-brand-700 underline">Back to course</Link></>} />
      <div className="grid gap-6 md:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card><h2 className="mb-2 font-semibold">Instructions</h2><p className="whitespace-pre-wrap text-sm">{a.instructions || 'No instructions.'}</p></Card>
          <Card>
            <h2 className="mb-3 font-semibold">Your submission</h2>
            <form onSubmit={(e) => { e.preventDefault(); const v = !file ? fieldErrors(submissionSchema, { body }) : null; setErrors(v ?? {}); setMsg(null); if (!v) submit.mutate(); }} noValidate className="space-y-3">
              {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
              <Textarea label="Answer" value={body} error={errors.body} onChange={(e) => setBody(e.target.value)} />
              <div><label className="block text-sm font-medium" htmlFor="file">Attach a file (optional: pdf, txt, md, png, jpg, zip — max 5 MB)</label>
                <input id="file" type="file" accept=".pdf,.txt,.md,.png,.jpg,.jpeg,.zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="mt-1 text-sm" /></div>
              <Button type="submit" loading={submit.isPending} disabled={used >= a.maxSubmissions}>Submit</Button>
              {used >= a.maxSubmissions && <p className="text-sm text-slate-600">Submission limit reached.</p>}
            </form>
          </Card>
          <section aria-labelledby="hist"><h2 id="hist" className="mb-2 text-lg font-bold">Submission history &amp; feedback</h2>
            {!used ? <p className="text-sm text-slate-600">Nothing submitted yet.</p> : (
              <ul className="space-y-3">{a.mySubmissions.map((s) => (
                <li key={s.id}><Card as="article">
                  <div className="mb-1 flex flex-wrap items-center gap-2"><strong>Version {s.versionNo}</strong><Badge tone={statusTone(s.status)}>{s.status}</Badge>{s.isLate && <Badge tone="amber">late</Badge>}<span className="text-xs text-slate-500">{fmtDate(s.submittedAt)}</span></div>
                  <p className="line-clamp-3 text-sm text-slate-700">{s.body}</p>
                  {s.scorePct && <div className="mt-2 rounded-md bg-slate-50 p-3 text-sm"><p>Grade: <strong>{s.scorePct}%</strong> ({s.points}/{s.maxPoints}) — {s.passed ? 'Passed' : 'Not passed'}</p>{s.feedback && <p className="mt-1 italic">“{s.feedback}”</p>}</div>}
                </Card></li>))}</ul>)}
          </section>
        </div>
        <aside><Card><h2 className="mb-2 font-semibold">Grading rubric</h2>
          <ul className="space-y-1 text-sm">{a.criteria.map((c) => <li key={c.id} className="flex justify-between"><span>{c.title}</span><span className="text-slate-500">{c.maxPoints} pts</span></li>)}</ul></Card></aside>
      </div>
    </>
  );
}
export default function Page() { return <RequireAuth><AssignmentPage /></RequireAuth>; }

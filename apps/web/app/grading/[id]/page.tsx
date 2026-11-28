'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Button, Card, Input, Loading, PageHeader, Textarea } from '@/components/ui';
import { api, errMsg } from '@/lib/api';
import { fmtDate } from '@/lib/schemas';

interface Sub { id: string; assignmentTitle: string; learnerName: string; versionNo: number; body: string; fileUrl: string | null; isLate: boolean; status: string; submittedAt: string;
  criteria: { id: string; title: string; maxPoints: string }[]; grade: { scorePct: string; passed: boolean; feedback: string; revision: number } | null; scores: { criterionId: string; points: string; comment: string }[] }

function Grade() {
  const { id } = useParams<{ id: string }>(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['submission', id], queryFn: () => api.get<Sub>(`/submissions/${id}`) });
  const hist = useQuery({ queryKey: ['sub-history', id], queryFn: () => api.get<{ revision: number; points: string; maxPoints: string; reason: string; assessor: string; createdAt: string }[]>(`/submissions/${id}/history`), enabled: !!q.data?.grade });
  const [pts, setPts] = useState<Record<string, string>>({}); const [cm, setCm] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState(''); const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({}); const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  useEffect(() => { if (q.data) { setPts(Object.fromEntries(q.data.scores.map((s) => [s.criterionId, s.points]))); setCm(Object.fromEntries(q.data.scores.map((s) => [s.criterionId, s.comment]))); setFeedback(q.data.grade?.feedback ?? ''); } }, [q.data]);

  const grade = useMutation({
    mutationFn: () => api.post<{ scorePct: string; revision: number }>(`/submissions/${id}/grade`, { scores: q.data!.criteria.map((c) => ({ criterionId: c.id, points: Number(pts[c.id]), comment: cm[c.id] ?? '' })), feedback, ...(q.data!.grade ? { reason } : {}) }),
    onSuccess: (r) => { setMsg({ kind: 'success', text: `Grade saved (revision ${r.revision}): ${r.scorePct}%` }); qc.invalidateQueries(); },
    onError: (e) => setMsg({ kind: 'error', text: errMsg(e) }),
  });
  function validate() {
    const e: Record<string, string> = {};
    for (const c of q.data!.criteria) {
      const v = pts[c.id];
      if (v === undefined || v === '' || Number.isNaN(Number(v))) e[c.id] = 'Enter a score';
      else if (Number(v) < 0 || Number(v) > Number(c.maxPoints)) e[c.id] = `Must be between 0 and ${c.maxPoints}`;
    }
    if (q.data!.grade && reason.trim().length < 3) e.reason = 'A reason is required to revise a grade';
    setErrors(e); return Object.keys(e).length === 0;
  }
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Alert>{errMsg(q.error)}</Alert>;
  const s = q.data!;
  return (
    <>
      <PageHeader title={s.assignmentTitle} subtitle={`${s.learnerName} · version ${s.versionNo} · ${fmtDate(s.submittedAt)}`} actions={<Link className="text-sm font-medium text-brand-700 underline" href="/grading">Back to queue</Link>} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card><h2 className="mb-2 font-semibold">Submission {s.isLate && <Badge tone="amber">late</Badge>}</h2><p className="whitespace-pre-wrap text-sm">{s.body || <em>No text.</em>}</p>
          {s.fileUrl && <a className="mt-3 inline-block text-sm font-medium text-brand-700 underline" href={`/api${s.fileUrl.replace('/v1', '')}`}>Download attached file</a>}</Card>
        <Card>
          <h2 className="mb-3 font-semibold">Rubric {s.grade && <Badge tone={s.grade.passed ? 'green' : 'red'}>{s.grade.scorePct}% (rev {s.grade.revision})</Badge>}</h2>
          <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); setMsg(null); if (validate()) grade.mutate(); }}>
            {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
            {s.criteria.map((c) => (
              <div key={c.id} className="grid grid-cols-[1fr_110px] gap-2"><Input label={`${c.title} comment`} value={cm[c.id] ?? ''} onChange={(e) => setCm({ ...cm, [c.id]: e.target.value })} />
                <Input label={`Score / ${c.maxPoints}`} inputMode="decimal" value={pts[c.id] ?? ''} error={errors[c.id]} onChange={(e) => setPts({ ...pts, [c.id]: e.target.value })} /></div>
            ))}
            <Textarea label="Feedback for the learner" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
            {s.grade && <Input label="Reason for revising this grade" value={reason} error={errors.reason} onChange={(e) => setReason(e.target.value)} hint="Every revision is kept in the audit history." />}
            <Button type="submit" loading={grade.isPending}>{s.grade ? 'Revise grade' : 'Save grade'}</Button>
          </form>
        </Card>
      </div>
      {!!hist.data?.length && <Card className="mt-6"><h2 className="mb-2 font-semibold">Grade history</h2><ul className="space-y-1 text-sm">{hist.data.map((h) => <li key={h.revision}>Rev {h.revision}: {h.points}/{h.maxPoints} by {h.assessor} — {h.reason} <span className="text-xs text-slate-500">({fmtDate(h.createdAt)})</span></li>)}</ul></Card>}
    </>
  );
}
export default function Page() { return <RequireAuth roles={['assessor', 'instructor', 'admin']}><Grade /></RequireAuth>; }

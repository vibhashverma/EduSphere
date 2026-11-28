'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Button, Card, Input, Loading, PageHeader, Select, Textarea, statusTone } from '@/components/ui';
import { api, errMsg } from '@/lib/api';

interface Q { prompt: string; kind: 'single' | 'multi'; points: number; options: { label: string; isCorrect: boolean }[] }
interface Detail { id: string; courseId: string; title: string; publishedVersion: number | null; currentVersionId: string; versions: { id: string; version: number; status: string }[]; questions: (Q & { id: string; options: { id: string; label: string; isCorrect: boolean }[] })[] }

const blank = (): Q => ({ prompt: '', kind: 'single', points: 1, options: [{ label: '', isCorrect: true }, { label: '', isCorrect: false }] });

function Editor() {
  const { id } = useParams<{ id: string }>(); const qc = useQueryClient();
  const [version, setVersion] = useState<number | null>(null);
  const q = useQuery({ queryKey: ['assessment-edit', id, version], queryFn: () => api.get<Detail>(`/assessments/${id}${version ? `?version=${version}` : ''}`) });
  const [qs, setQs] = useState<Q[]>([]); const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  useEffect(() => { if (q.data) setQs(q.data.questions.map((x) => ({ prompt: x.prompt, kind: x.kind, points: x.points, options: x.options.map((o) => ({ label: o.label, isCorrect: o.isCorrect })) }))); }, [q.data]);
  const done = (text: string) => { setMsg({ kind: 'success', text }); qc.invalidateQueries({ queryKey: ['assessment-edit', id] }); };
  const save = useMutation({ mutationFn: () => api.put(`/assessment-versions/${q.data!.currentVersionId}/questions`, { questions: qs }), onSuccess: () => done('Draft saved'), onError: (e) => setMsg({ kind: 'error', text: errMsg(e) }) });
  const publish = useMutation({ mutationFn: async () => { await api.put(`/assessment-versions/${q.data!.currentVersionId}/questions`, { questions: qs }); return api.post(`/assessment-versions/${q.data!.currentVersionId}/publish`); }, onSuccess: () => { setVersion(null); done('Published. This version is now immutable; learners see it for new attempts.'); }, onError: (e) => setMsg({ kind: 'error', text: errMsg(e) }) });
  const [csv, setCsv] = useState('');
  const importCsv = useMutation({
    mutationFn: () => api.post<{ questions: Q[]; errors: { line: number; error: string }[]; imported: number; rejected: number }>(`/assessments/${id}/import-csv`, { csv }),
    onSuccess: (r) => { setQs((cur) => [...cur, ...r.questions]); setMsg({ kind: r.rejected ? 'error' : 'success', text: `Imported ${r.imported} question(s) into the draft (not saved yet).${r.rejected ? ` Rejected ${r.rejected}: ${r.errors.map((e) => `line ${e.line}: ${e.error}`).join('; ')}` : ''}` }); setCsv(''); },
    onError: (e) => setMsg({ kind: 'error', text: errMsg(e) }),
  });
  const newVer = useMutation({ mutationFn: () => api.post(`/assessments/${id}/versions`), onSuccess: () => { setVersion(null); done('New draft version created from the latest content'); }, onError: (e) => setMsg({ kind: 'error', text: errMsg(e) }) });

  if (q.isLoading) return <Loading />;
  if (q.isError) return <Alert>{errMsg(q.error)}</Alert>;
  const d = q.data!; const cur = d.versions.find((v) => v.id === d.currentVersionId); const editable = cur?.status === 'draft';
  const upd = (i: number, f: Partial<Q>) => setQs(qs.map((x, j) => (j === i ? { ...x, ...f } : x)));
  return (
    <>
      <PageHeader title={d.title} subtitle="Versioned assessment content — published versions are immutable (database-enforced)." actions={<Link className="text-sm font-medium text-brand-700 underline" href={`/manage/courses/${d.courseId}`}>Back to course</Link>} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Select label="Version" value={String(cur?.version)} onChange={(e) => setVersion(Number(e.target.value))}>{d.versions.map((v) => <option key={v.id} value={v.version}>v{v.version} — {v.status}</option>)}</Select>
        {cur && <Badge tone={statusTone(cur.status)}>{cur.status}</Badge>}
        {!editable && <Button variant="secondary" loading={newVer.isPending} onClick={() => newVer.mutate()}>Create new draft version</Button>}
      </div>
      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      <div className="space-y-4">
        {qs.map((x, i) => (
          <Card key={i}>
            <fieldset disabled={!editable} className="space-y-3"><legend className="font-semibold">Question {i + 1}</legend>
              <Input label="Prompt" value={x.prompt} onChange={(e) => upd(i, { prompt: e.target.value })} />
              <div className="grid grid-cols-2 gap-3"><Select label="Type" value={x.kind} onChange={(e) => upd(i, { kind: e.target.value as Q['kind'], options: x.options.map((o, k) => ({ ...o, isCorrect: e.target.value === 'single' ? k === 0 : o.isCorrect })) })}><option value="single">Single choice</option><option value="multi">Multiple choice</option></Select>
                <Input label="Points" type="number" min={1} value={x.points} onChange={(e) => upd(i, { points: Number(e.target.value) })} /></div>
              {x.options.map((o, k) => (
                <div key={k} className="flex items-end gap-2"><div className="flex-1"><Input label={`Option ${k + 1}`} value={o.label} onChange={(e) => upd(i, { options: x.options.map((y, m) => (m === k ? { ...y, label: e.target.value } : y)) })} /></div>
                  <label className="flex items-center gap-1 pb-2 text-sm"><input type={x.kind === 'single' ? 'radio' : 'checkbox'} name={`c${i}`} checked={o.isCorrect} onChange={(e) => upd(i, { options: x.options.map((y, m) => ({ ...y, isCorrect: x.kind === 'single' ? m === k : m === k ? e.target.checked : y.isCorrect })) })} />Correct</label>
                  <Button type="button" variant="ghost" disabled={x.options.length <= 2} onClick={() => upd(i, { options: x.options.filter((_, m) => m !== k) })}>Remove</Button></div>
              ))}
              <div className="flex gap-2"><Button type="button" variant="secondary" disabled={x.options.length >= 10} onClick={() => upd(i, { options: [...x.options, { label: '', isCorrect: false }] })}>Add option</Button><Button type="button" variant="danger" onClick={() => setQs(qs.filter((_, j) => j !== i))}>Remove question</Button></div>
            </fieldset>
          </Card>
        ))}
      </div>
      {editable && (
        <details className="mt-4 rounded-md border border-slate-200 bg-white p-3">
          <summary className="cursor-pointer text-sm font-semibold">Import questions from CSV (validated by the Python utility)</summary>
          <p className="mt-2 text-xs text-slate-600">Header: <code>prompt,kind,points,option_1,option_2,…,correct</code> — <code>correct</code> uses 1-based option numbers joined by <code>|</code> (e.g. <code>1|3</code>).</p>
          <Textarea label="CSV content" value={csv} onChange={(e) => setCsv(e.target.value)} />
          <Button className="mt-2" variant="secondary" disabled={!csv.trim()} loading={importCsv.isPending} onClick={() => importCsv.mutate()}>Preview &amp; add to draft</Button>
        </details>
      )}
      {editable && <div className="mt-4 flex flex-wrap gap-3"><Button variant="secondary" onClick={() => setQs([...qs, blank()])}>Add question</Button><Button variant="secondary" loading={save.isPending} onClick={() => save.mutate()}>Save draft</Button><Button loading={publish.isPending} onClick={() => confirm('Publish this version? It becomes immutable.') && publish.mutate()}>Publish version</Button></div>}
    </>
  );
}
export default function Page() { return <RequireAuth roles={['instructor', 'author', 'admin']}><Editor /></RequireAuth>; }

'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Button, Card, Loading, PageHeader, Table, statusTone } from '@/components/ui';
import { api, errMsg } from '@/lib/api';
import { fmtDate } from '@/lib/schemas';

interface Meta { id: string; courseId: string; title: string; maxAttempts: number; passingPct: string; timeLimitMin: number | null; dueAt: string | null; attemptsUsed: number }
interface Attempt { attemptId: string; attemptNo: number; expiresAt: string | null; questions: { id: string; prompt: string; kind: 'single' | 'multi'; points: number; options: { id: string; label: string }[] }[] }
interface Result { id: string; status: string; scorePct: string | null; points: string | null; maxPoints: string | null; passed: boolean | null }

function AssessmentPage() {
  const { id } = useParams<{ id: string }>(); const qc = useQueryClient();
  const meta = useQuery({ queryKey: ['assessment', id], queryFn: () => api.get<Meta>(`/assessments/${id}`) });
  const history = useQuery({ queryKey: ['attempts', id], queryFn: () => api.get<{ id: string; attemptNo: number; status: string; scorePct: string | null; passed: boolean | null; submittedAt: string | null }[]>(`/assessments/${id}/attempts`) });
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');

  const refresh = () => { qc.invalidateQueries({ queryKey: ['attempts', id] }); qc.invalidateQueries({ queryKey: ['assessment', id] }); qc.invalidateQueries({ queryKey: ['assessments'] }); qc.invalidateQueries({ queryKey: ['outline'] }); };
  const start = useMutation({
    mutationFn: () => api.post<Attempt>(`/assessments/${id}/attempts`),
    onSuccess: (a) => { setAttempt(a); setPicked({}); setResult(null); setError(''); refresh(); },
    onError: (e) => setError(errMsg(e)),
  });
  const submit = useMutation({
    mutationFn: () => api.post<Result>(`/attempts/${attempt!.attemptId}/submit`, { answers: Object.entries(picked).map(([questionId, selectedOptionIds]) => ({ questionId, selectedOptionIds })) }),
    onSuccess: (r) => { setResult(r); setAttempt(null); refresh(); },
    onError: (e) => setError(errMsg(e)),
  });

  function toggle(qid: string, oid: string, kind: 'single' | 'multi') {
    setPicked((p) => {
      const cur = p[qid] ?? [];
      return { ...p, [qid]: kind === 'single' ? [oid] : cur.includes(oid) ? cur.filter((x) => x !== oid) : [...cur, oid] };
    });
  }

  if (meta.isLoading) return <Loading />;
  if (meta.isError) return <Alert>{errMsg(meta.error)}</Alert>;
  const m = meta.data!;
  const unanswered = attempt ? attempt.questions.filter((q) => !(picked[q.id]?.length)).length : 0;
  return (
    <>
      <PageHeader title={m.title} subtitle={`Pass mark ${m.passingPct}% · ${m.attemptsUsed}/${m.maxAttempts} attempts used${m.timeLimitMin ? ` · ${m.timeLimitMin} min limit` : ''}${m.dueAt ? ` · due ${fmtDate(m.dueAt)}` : ''}`}
        actions={<Link href={`/learn/${m.courseId}`} className="text-sm font-medium text-brand-700 underline">Back to course</Link>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      {result && (
        <Card className="mb-6" >
          <div role="status" aria-live="polite">
            {result.status === 'graded' ? (<><h2 className="text-lg font-bold">{result.passed ? '🎉 You passed!' : 'Not passed this time'}</h2>
              <p className="mt-1">Score: <strong>{result.scorePct}%</strong> ({result.points}/{result.maxPoints} points)</p></>)
              : <Alert kind="info">Your answers are saved. Grading is in progress and the result will appear in your attempt history shortly.</Alert>}
          </div>
        </Card>
      )}

      {attempt ? (
        <form onSubmit={(e) => { e.preventDefault(); submit.mutate(); }} className="space-y-4">
          <p className="text-sm text-slate-600">Attempt {attempt.attemptNo} of {m.maxAttempts}{attempt.expiresAt && <> · must be submitted by {fmtDate(attempt.expiresAt)}</>}</p>
          {attempt.questions.map((q, i) => (
            <Card key={q.id}>
              <fieldset><legend className="mb-3 font-medium">{i + 1}. {q.prompt} <span className="text-xs font-normal text-slate-500">({q.points} pt{q.points > 1 ? 's' : ''}{q.kind === 'multi' ? ' · select all that apply' : ''})</span></legend>
                <div className="space-y-2">{q.options.map((o) => (
                  <label key={o.id} className="flex cursor-pointer items-center gap-3 rounded-md border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50">
                    <input type={q.kind === 'single' ? 'radio' : 'checkbox'} name={q.id} checked={(picked[q.id] ?? []).includes(o.id)} onChange={() => toggle(q.id, o.id, q.kind)} />{o.label}
                  </label>))}</div>
              </fieldset>
            </Card>
          ))}
          {unanswered > 0 && <Alert kind="warning">{unanswered} question{unanswered > 1 ? 's are' : ' is'} unanswered and will score zero.</Alert>}
          <Button type="submit" loading={submit.isPending}>Submit attempt</Button>
        </form>
      ) : (
        <Card className="mb-6">
          <Button loading={start.isPending} disabled={m.attemptsUsed >= m.maxAttempts} onClick={() => start.mutate()}>{m.attemptsUsed === 0 ? 'Start assessment' : 'Start / resume attempt'}</Button>
          {m.attemptsUsed >= m.maxAttempts && <p className="mt-2 text-sm text-slate-600">You have used all attempts. This limit is enforced by the server.</p>}
        </Card>
      )}

      <h2 className="mb-2 mt-8 text-lg font-bold">Attempt history</h2>
      {history.isLoading ? <Loading /> : !history.data?.length ? <p className="text-sm text-slate-600">No attempts yet.</p> : (
        <Table caption="Attempt history" head={['Attempt', 'Status', 'Score', 'Result', 'Submitted']}>
          {history.data.map((a) => (<tr key={a.id}><td className="px-4 py-2">#{a.attemptNo}</td><td className="px-4 py-2"><Badge tone={statusTone(a.status)}>{a.status}</Badge></td>
            <td className="px-4 py-2">{a.scorePct ? `${a.scorePct}%` : '—'}</td><td className="px-4 py-2">{a.passed == null ? '—' : a.passed ? 'Passed' : 'Not passed'}</td><td className="px-4 py-2">{fmtDate(a.submittedAt)}</td></tr>))}
        </Table>
      )}
    </>
  );
}
export default function Page() { return <RequireAuth><AssessmentPage /></RequireAuth>; }

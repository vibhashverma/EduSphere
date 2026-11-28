'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Button, Card, Empty, Input, Loading, PageHeader, Select, Table, Tabs, Textarea, statusTone } from '@/components/ui';
import { api, errMsg } from '@/lib/api';
import { fmtDate } from '@/lib/schemas';

interface Course { id: string; title: string; description: string; status: string; sequential: boolean; priceCents: number; currentVersion: number;
  topics: { id: string; title: string; lessons: { id: string; title: string; contentType: string; durationMin: number }[] }[] }
type Notice = { kind: 'error' | 'success'; text: string } | null;

function useCourse(id: string) { return useQuery({ queryKey: ['course', id], queryFn: () => api.get<Course>(`/courses/${id}`) }); }

function ContentTab({ course, say }: { course: Course; say: (n: Notice) => void }) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['course', course.id] });
  const [topic, setTopic] = useState(''); const [lt, setLt] = useState<Record<string, string>>({}); const [edit, setEdit] = useState<string | null>(null);
  const [body, setBody] = useState(''); const [prereq, setPrereq] = useState<string | null>(null); const [sel, setSel] = useState<string[]>([]);
  const videos = useQuery({ queryKey: ['videos', course.id], queryFn: () => api.get<{ id: string; title: string; status: string }[]>(`/courses/${course.id}/videos`) });
  const [videoFor, setVideoFor] = useState<Record<string, string>>({});
  const run = (fn: () => Promise<unknown>, ok: string) => fn().then(() => { say({ kind: 'success', text: ok }); refresh(); }).catch((e) => say({ kind: 'error', text: errMsg(e) }));
  const all = course.topics.flatMap((t) => t.lessons);
  return (
    <div className="space-y-5">
      {course.topics.map((t) => (
        <Card key={t.id}>
          <div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">{t.title}</h3><Button variant="danger" onClick={() => confirm(`Delete topic "${t.title}" and its lessons?`) && run(() => api.del(`/topics/${t.id}`), 'Topic deleted')}>Delete topic</Button></div>
          <ul className="space-y-2">
            {t.lessons.map((l) => (
              <li key={l.id} className="rounded-md border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">{l.title} <Badge>{l.contentType}</Badge></span>
                  <span className="flex gap-2"><Button variant="ghost" onClick={async () => { setEdit(edit === l.id ? null : l.id); setBody((await api.get<{ body: string }>(`/lessons/${l.id}`)).body); }}>Edit</Button>
                    <Button variant="ghost" onClick={async () => { setPrereq(prereq === l.id ? null : l.id); setSel(await api.get<string[]>(`/lessons/${l.id}/prerequisites`)); }}>Prerequisites</Button>
                    <Button variant="ghost" onClick={() => confirm('Delete lesson?') && run(() => api.del(`/lessons/${l.id}`), 'Lesson deleted')}>Delete</Button></span></div>
                {edit === l.id && (<form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); run(() => api.patch(`/lessons/${l.id}`, { body }), 'Lesson saved'); }}>
                  <Textarea label="Lesson content" value={body} onChange={(e) => setBody(e.target.value)} /><Button type="submit">Save lesson</Button></form>)}
                {prereq === l.id && (<form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); run(() => api.put(`/lessons/${l.id}/prerequisites`, { prerequisiteIds: sel }), 'Prerequisites saved'); }}>
                  <fieldset><legend className="text-sm font-medium">Must be completed first:</legend>
                    {all.filter((x) => x.id !== l.id).map((x) => <label key={x.id} className="mr-4 inline-flex items-center gap-1 text-sm"><input type="checkbox" checked={sel.includes(x.id)} onChange={(e) => setSel(e.target.checked ? [...sel, x.id] : sel.filter((s) => s !== x.id))} />{x.title}</label>)}</fieldset>
                  <Button type="submit">Save prerequisites</Button></form>)}
              </li>
            ))}
          </ul>
          <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!lt[t.id]?.trim()) return; const v = videoFor[t.id]; run(() => api.post(`/topics/${t.id}/lessons`, { title: lt[t.id], body: 'New lesson — add content.', ...(v ? { contentType: 'video', videoId: v } : {}) }), 'Lesson added').then(() => setLt({ ...lt, [t.id]: '' })); }}>
            <div className="min-w-56 flex-1"><Input label="New lesson title" value={lt[t.id] ?? ''} onChange={(e) => setLt({ ...lt, [t.id]: e.target.value })} /></div>
            <Select label="Video (optional)" value={videoFor[t.id] ?? ''} onChange={(e) => setVideoFor({ ...videoFor, [t.id]: e.target.value })}><option value="">None</option>{videos.data?.map((v) => <option key={v.id} value={v.id}>{v.title} ({v.status})</option>)}</Select>
            <Button type="submit">Add lesson</Button>
          </form>
        </Card>
      ))}
      <Card><form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!topic.trim()) return; run(() => api.post(`/courses/${course.id}/topics`, { title: topic }), 'Topic added').then(() => setTopic('')); }}>
        <div className="flex-1"><Input label="New topic title" value={topic} onChange={(e) => setTopic(e.target.value)} /></div><Button type="submit">Add topic</Button></form></Card>
    </div>
  );
}

function AssessTab({ course, say }: { course: Course; say: (n: Notice) => void }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['assessments', course.id], queryFn: () => api.get<{ id: string; title: string; publishedVersion: number | null; maxAttempts: number; passingPct: string; versions: { version: number; status: string }[] }[]>(`/courses/${course.id}/assessments`) });
  const assigns = useQuery({ queryKey: ['assignments', course.id], queryFn: () => api.get<{ id: string; title: string; ungraded: number; dueAt: string | null }[]>(`/courses/${course.id}/assignments`) });
  const rubrics = useQuery({ queryKey: ['rubrics', course.id], queryFn: () => api.get<{ id: string; title: string; criteria: { title: string; maxPoints: string }[] }[]>(`/courses/${course.id}/rubrics`) });
  const [a, setA] = useState({ title: '', topicId: '', maxAttempts: '3', passingPct: '70' });
  const [r, setR] = useState({ title: '', c1: 'Accuracy', c2: 'Clarity' });
  const [asg, setAsg] = useState({ title: '', instructions: '', rubricId: '', topicId: '', due: '' });
  const run = (fn: () => Promise<unknown>, ok: string, keys: string[]) => fn().then(() => { say({ kind: 'success', text: ok }); keys.forEach((k) => qc.invalidateQueries({ queryKey: [k, course.id] })); }).catch((e) => say({ kind: 'error', text: errMsg(e) }));
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card><h3 className="mb-2 font-semibold">Assessments</h3>
        {!list.data?.length ? <p className="mb-3 text-sm text-slate-600">No assessments yet.</p> : <ul className="mb-4 space-y-2">{list.data.map((x) => (
          <li key={x.id} className="flex items-center justify-between rounded border border-slate-200 p-2 text-sm"><span>{x.title} <span className="text-xs text-slate-500">{x.maxAttempts} attempts · pass {x.passingPct}% · {x.publishedVersion ? `live v${x.publishedVersion}` : 'unpublished'}</span></span><Link className="font-medium text-brand-700 underline" href={`/manage/assessments/${x.id}`}>Edit questions</Link></li>))}</ul>}
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (!a.title.trim()) return; run(() => api.post('/courses/' + course.id + '/assessments', { title: a.title, topicId: a.topicId || null, maxAttempts: Number(a.maxAttempts), passingPct: Number(a.passingPct) }), 'Assessment created (add questions, then publish)', ['assessments']); }}>
          <Input label="New assessment title" value={a.title} onChange={(e) => setA({ ...a, title: e.target.value })} />
          <Select label="Gates topic (learners must finish its lessons first)" value={a.topicId} onChange={(e) => setA({ ...a, topicId: e.target.value })}><option value="">Whole course (final exam)</option>{course.topics.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</Select>
          <div className="grid grid-cols-2 gap-2"><Input label="Max attempts" type="number" min={1} max={20} value={a.maxAttempts} onChange={(e) => setA({ ...a, maxAttempts: e.target.value })} /><Input label="Pass mark %" type="number" min={0} max={100} value={a.passingPct} onChange={(e) => setA({ ...a, passingPct: e.target.value })} /></div>
          <Button type="submit">Create assessment</Button></form>
      </Card>
      <Card><h3 className="mb-2 font-semibold">Assignments &amp; rubrics</h3>
        {!!assigns.data?.length && <ul className="mb-3 space-y-1 text-sm">{assigns.data.map((x) => <li key={x.id} className="flex justify-between"><span>{x.title}</span><span className="text-xs text-slate-500">{x.ungraded} to grade · due {fmtDate(x.dueAt)}</span></li>)}</ul>}
        <form className="mb-4 space-y-2 border-t pt-3" onSubmit={(e) => { e.preventDefault(); if (!r.title.trim()) return; run(() => api.post(`/courses/${course.id}/rubrics`, { title: r.title, criteria: [{ title: r.c1, maxPoints: 10 }, { title: r.c2, maxPoints: 10 }] }), 'Rubric created', ['rubrics']); }}>
          <p className="text-sm font-medium">New rubric (2 criteria × 10 pts)</p><Input label="Rubric title" value={r.title} onChange={(e) => setR({ ...r, title: e.target.value })} />
          <div className="grid grid-cols-2 gap-2"><Input label="Criterion 1" value={r.c1} onChange={(e) => setR({ ...r, c1: e.target.value })} /><Input label="Criterion 2" value={r.c2} onChange={(e) => setR({ ...r, c2: e.target.value })} /></div><Button type="submit" variant="secondary">Create rubric</Button></form>
        <form className="space-y-2 border-t pt-3" onSubmit={(e) => { e.preventDefault(); if (!asg.title.trim() || !asg.rubricId) { say({ kind: 'error', text: 'Title and rubric are required' }); return; } run(() => api.post(`/courses/${course.id}/assignments`, { title: asg.title, instructions: asg.instructions, rubricId: asg.rubricId, topicId: asg.topicId || null, dueAt: asg.due ? new Date(asg.due).toISOString() : null }), 'Assignment created', ['assignments']); }}>
          <p className="text-sm font-medium">New assignment</p><Input label="Title" value={asg.title} onChange={(e) => setAsg({ ...asg, title: e.target.value })} />
          <Textarea label="Instructions" value={asg.instructions} onChange={(e) => setAsg({ ...asg, instructions: e.target.value })} />
          <Select label="Rubric" value={asg.rubricId} onChange={(e) => setAsg({ ...asg, rubricId: e.target.value })}><option value="">Choose…</option>{rubrics.data?.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</Select>
          <Input label="Due date (optional)" type="datetime-local" value={asg.due} onChange={(e) => setAsg({ ...asg, due: e.target.value })} /><Button type="submit">Create assignment</Button></form>
      </Card>
    </div>
  );
}

function MediaTab({ course, say }: { course: Course; say: (n: Notice) => void }) {
  const qc = useQueryClient();
  const videos = useQuery({ queryKey: ['videos', course.id], queryFn: () => api.get<{ id: string; title: string; status: string; provider: string; durationSec: number }[]>(`/courses/${course.id}/videos`), refetchInterval: 5000 });
  const [v, setV] = useState({ title: '', dur: '300' });
  return (
    <div className="space-y-5">
      <Alert kind="info">Video uses a <strong>MOCK streaming provider</strong> (signed, expiring playback links; no real media). Files use a <strong>local storage adapter</strong> behind the object-storage port.</Alert>
      <Card><h3 className="mb-2 font-semibold">Videos</h3>
        {!videos.data?.length ? <p className="text-sm text-slate-600">No videos yet.</p> : <ul className="mb-3 space-y-1 text-sm">{videos.data.map((x) => <li key={x.id} className="flex justify-between"><span>{x.title} <span className="text-xs text-slate-500">({x.provider}, {x.durationSec}s)</span></span><Badge tone={statusTone(x.status)}>{x.status}</Badge></li>)}</ul>}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!v.title.trim()) return; api.post(`/courses/${course.id}/videos`, { title: v.title, durationSec: Number(v.dur) }).then(() => { say({ kind: 'success', text: 'Video registered; the worker will mark it ready.' }); qc.invalidateQueries({ queryKey: ['videos', course.id] }); setV({ ...v, title: '' }); }).catch((er) => say({ kind: 'error', text: errMsg(er) })); }}>
          <div className="min-w-56 flex-1"><Input label="Video title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></div><Input label="Duration (s)" type="number" min={1} value={v.dur} onChange={(e) => setV({ ...v, dur: e.target.value })} /><Button type="submit">Register video</Button></form></Card>
    </div>
  );
}

function HistoryTab({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['history', id], queryFn: () => api.get<{ versions: { version: number; note: string; createdAt: string; createdBy: string }[]; changes: { action: string; actor: string | null; createdAt: string }[] }>(`/courses/${id}/history`) });
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Alert>{errMsg(q.error)}</Alert>;
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card><h3 className="mb-2 font-semibold">Published versions</h3>{!q.data!.versions.length ? <p className="text-sm text-slate-600">Not published yet.</p> : <ul className="space-y-1 text-sm">{q.data!.versions.map((v) => <li key={v.version}><strong>v{v.version}</strong> — {v.createdBy}, {fmtDate(v.createdAt)} {v.note && <em>“{v.note}”</em>}</li>)}</ul>}</Card>
      <Card><h3 className="mb-2 font-semibold">Change history</h3><ul className="max-h-96 space-y-1 overflow-auto text-sm">{q.data!.changes.map((c, i) => <li key={i}><code className="text-xs">{c.action}</code> · {c.actor ?? 'system'} · <span className="text-xs text-slate-500">{fmtDate(c.createdAt)}</span></li>)}</ul></Card>
    </div>
  );
}

function AnalyticsTab({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['analytics', id], queryFn: () => api.get<{ enrolled: number; completion_rate_pct: string; average_progress_pct: string; distribution: Record<string, number>; at_risk: { learner_id: string; name?: string; risk_score: number; reasons: string[] }[]; rules_version: string }>(`/courses/${id}/analytics`), retry: false });
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Alert>{errMsg(q.error)}</Alert>;
  const d = q.data!; const max = Math.max(1, ...Object.values(d.distribution));
  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-3"><Card><p className="text-sm text-slate-600">Enrolled</p><p className="text-3xl font-bold">{d.enrolled}</p></Card><Card><p className="text-sm text-slate-600">Completion rate</p><p className="text-3xl font-bold">{d.completion_rate_pct}%</p></Card><Card><p className="text-sm text-slate-600">Average progress</p><p className="text-3xl font-bold">{d.average_progress_pct}%</p></Card></div>
      <Card><h3 className="mb-3 font-semibold">Progress distribution</h3>
        <ul className="space-y-2">{Object.entries(d.distribution).map(([k, n]) => <li key={k} className="flex items-center gap-3 text-sm"><span className="w-16 text-slate-600">{k}%</span><div className="h-4 flex-1 rounded bg-slate-100"><div className="h-4 rounded bg-brand-500" style={{ width: `${(n / max) * 100}%` }} /></div><span className="w-6 text-right tabular-nums">{n}</span></li>)}</ul></Card>
      <Card><h3 className="mb-1 font-semibold">At-risk learners</h3><p className="mb-3 text-xs text-slate-500">Transparent rules v{d.rules_version} (no machine learning): inactivity, low scores, overdue work, repeated failures.</p>
        {!d.at_risk.length ? <p className="text-sm text-slate-600">No learners currently at risk.</p> : <ul className="space-y-2">{d.at_risk.map((a) => <li key={a.learner_id} className="rounded border border-amber-200 bg-amber-50 p-3 text-sm"><strong>{a.name}</strong> — risk score {a.risk_score}<ul className="ml-4 list-disc text-xs">{a.reasons.map((r) => <li key={r}>{r}</li>)}</ul></li>)}</ul>}</Card>
    </div>
  );
}

function Builder() {
  const { id } = useParams<{ id: string }>(); const qc = useQueryClient();
  const q = useCourse(id);
  const [tab, setTab] = useState('content'); const [notice, setNotice] = useState<Notice>(null);
  const [meta, setMeta] = useState<{ title: string; description: string; price: string } | null>(null);
  const act = (path: string, ok: string, body: object = {}) => api.post(path, body).then(() => { setNotice({ kind: 'success', text: ok }); qc.invalidateQueries({ queryKey: ['course', id] }); qc.invalidateQueries({ queryKey: ['history', id] }); }).catch((e) => setNotice({ kind: 'error', text: errMsg(e) }));
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Alert>{errMsg(q.error)}</Alert>;
  const c = q.data!;
  return (
    <>
      <PageHeader title={c.title} subtitle={`Version ${c.currentVersion || '—'} · ${c.sequential ? 'sequential unlock' : 'open order'}`}
        actions={<><Badge tone={statusTone(c.status)}>{c.status}</Badge>
          {c.status === 'draft' && <Button variant="secondary" onClick={() => act(`/courses/${id}/submit-review`, 'Submitted for review')}>Submit for review</Button>}
          {c.status !== 'archived' && <Button onClick={() => act(`/courses/${id}/publish`, 'Published a new version', { note: 'Published from builder' })}>{c.status === 'published' ? 'Publish new version' : 'Publish'}</Button>}</>} />
      <div aria-live="polite" className="mb-4">{notice && <Alert kind={notice.kind}>{notice.text}</Alert>}</div>
      <Tabs active={tab} onChange={setTab} tabs={[{ id: 'content', label: 'Content' }, { id: 'assess', label: 'Assessments & assignments' }, { id: 'media', label: 'Media' }, { id: 'settings', label: 'Settings' }, { id: 'history', label: 'Versions & history' }, { id: 'analytics', label: 'Analytics' }]} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'content' && <ContentTab course={c} say={setNotice} />}
        {tab === 'assess' && <AssessTab course={c} say={setNotice} />}
        {tab === 'media' && <MediaTab course={c} say={setNotice} />}
        {tab === 'history' && <HistoryTab id={id} />}
        {tab === 'analytics' && <AnalyticsTab id={id} />}
        {tab === 'settings' && (
          <Card><form className="max-w-xl space-y-3" onSubmit={(e) => { e.preventDefault(); const m = meta ?? { title: c.title, description: c.description, price: String(c.priceCents / 100) }; api.patch(`/courses/${id}`, { title: m.title, description: m.description, priceCents: Math.round(Number(m.price) * 100) }).then(() => { setNotice({ kind: 'success', text: 'Settings saved' }); qc.invalidateQueries({ queryKey: ['course', id] }); }).catch((er) => setNotice({ kind: 'error', text: errMsg(er) })); }}>
            <Input label="Title" value={(meta ?? { title: c.title }).title} onChange={(e) => setMeta({ title: e.target.value, description: meta?.description ?? c.description, price: meta?.price ?? String(c.priceCents / 100) })} />
            <Textarea label="Description" value={meta?.description ?? c.description} onChange={(e) => setMeta({ title: meta?.title ?? c.title, description: e.target.value, price: meta?.price ?? String(c.priceCents / 100) })} />
            <Input label="Price (USD)" type="number" min="0" step="0.01" value={meta?.price ?? String(c.priceCents / 100)} onChange={(e) => setMeta({ title: meta?.title ?? c.title, description: meta?.description ?? c.description, price: e.target.value })} />
            <div className="flex items-center gap-3"><Button type="submit">Save settings</Button>
              <Button type="button" variant="secondary" onClick={() => api.patch(`/courses/${id}`, { sequential: !c.sequential }).then(() => qc.invalidateQueries({ queryKey: ['course', id] }))}>Switch to {c.sequential ? 'open order' : 'sequential unlock'}</Button></div></form></Card>
        )}
      </div>
      <p className="mt-6 text-sm"><Link className="text-brand-700 underline" href={`/courses/${id}`}>Public course page</Link></p>
    </>
  );
}
export default function Page() { return <RequireAuth roles={['instructor', 'author', 'admin']}><Builder /></RequireAuth>; }
void Empty; void Table;

'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Button, Card, Loading, PageHeader, ProgressBar, statusTone } from '@/components/ui';
import { ApiError, api, errMsg } from '@/lib/api';
import { fmtDate } from '@/lib/schemas';

interface Outline { course: { id: string; title: string }; topics: { id: string; title: string; lessons: { id: string; title: string; state: 'completed' | 'unlocked' | 'locked'; reasons: string[]; contentType: string }[] }[]; progressPct: number; completedLessons: number; totalLessons: number; nextLessonId: string | null }
interface Lesson { id: string; title: string; body: string; contentType: string; fileUrl: string | null; playback: { provider: string; status: string; durationSec: number; url: string | null } | null; state: string }
interface Eligibility { eligible: boolean; lessons: { done: number; total: number }; assessments: { id: string; title: string; passed: boolean }[]; assignments: { id: string; title: string; passed: boolean }[]; certificate: { serial: string; verificationCode: string } | null }

const REASON: Record<string, string> = {
  PREVIOUS_LESSON_INCOMPLETE: 'Finish the previous lesson first',
  PREREQUISITE_INCOMPLETE: 'A prerequisite lesson is not complete',
  PREVIOUS_TOPIC_ASSESSMENT_NOT_PASSED: 'Pass the previous topic’s assessment first',
};

/** MOCK streaming player: validates the signed playback URL against the mock provider and simulates playback. */
function MockPlayer({ pb }: { pb: NonNullable<Lesson['playback']> }) {
  const [t, setT] = useState(0); const [playing, setPlaying] = useState(false);
  const manifest = useQuery({ queryKey: ['manifest', pb.url], queryFn: async () => { const r = await fetch(pb.url!.replace(/^https?:\/\/[^/]+\/v1/, '/api')); if (!r.ok) throw new Error('denied'); return r.json(); }, enabled: !!pb.url, retry: false });
  useEffect(() => { if (!playing) return; const i = setInterval(() => setT((x) => Math.min(pb.durationSec, x + 1)), 1000); return () => clearInterval(i); }, [playing, pb.durationSec]);
  if (!pb.url) return <Alert kind="info">The video is still processing. Please check back shortly.</Alert>;
  if (manifest.isError) return <Alert>Playback link was rejected or has expired. Reload the lesson to get a new one.</Alert>;
  return (
    <div className="rounded-lg bg-slate-900 p-4 text-white" aria-label="Video player (mock streaming provider)">
      <div className="flex h-40 items-center justify-center rounded bg-slate-800 text-sm text-slate-300">{manifest.isLoading ? 'Connecting…' : `▶ ${manifest.data?.title ?? 'Video'} — MOCK stream (no real media)`}</div>
      <div className="mt-3 flex items-center gap-3">
        <Button variant="secondary" onClick={() => setPlaying(!playing)} aria-pressed={playing}>{playing ? 'Pause' : 'Play'}</Button>
        <input type="range" min={0} max={pb.durationSec} value={t} onChange={(e) => setT(Number(e.target.value))} aria-label="Seek" className="flex-1" />
        <span className="text-xs tabular-nums">{Math.floor(t / 60)}:{String(t % 60).padStart(2, '0')} / {Math.floor(pb.durationSec / 60)}:{String(pb.durationSec % 60).padStart(2, '0')}</span>
      </div>
    </div>
  );
}

function Player() {
  const { courseId } = useParams<{ courseId: string }>();
  const sp = useSearchParams(); const router = useRouter(); const qc = useQueryClient();
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const outline = useQuery({ queryKey: ['outline', courseId], queryFn: () => api.get<Outline>(`/courses/${courseId}/learn`) });
  const lessonId = sp.get('lesson') ?? outline.data?.nextLessonId ?? outline.data?.topics[0]?.lessons[0]?.id ?? null;
  const lesson = useQuery({ queryKey: ['lesson', lessonId], queryFn: () => api.get<Lesson>(`/lessons/${lessonId}`), enabled: !!lessonId, retry: false });
  const assessments = useQuery({ queryKey: ['assessments', courseId], queryFn: () => api.get<{ id: string; title: string; maxAttempts: number; attemptsUsed: number; passed: boolean; dueAt: string | null }[]>(`/courses/${courseId}/assessments`) });
  const assignments = useQuery({ queryKey: ['assignments', courseId], queryFn: () => api.get<{ id: string; title: string; dueAt: string | null; latestScorePct: string | null; submissionsUsed: number }[]>(`/courses/${courseId}/assignments`) });
  const elig = useQuery({ queryKey: ['eligibility', courseId], queryFn: () => api.get<Eligibility>(`/courses/${courseId}/certificate/eligibility`) });

  const complete = useMutation({
    mutationFn: () => api.post<{ progressPct: number }>(`/lessons/${lessonId}/complete`),
    onSuccess: () => { ['outline', 'lesson', 'my-enrollments', 'eligibility', 'assessments'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); setNotice({ kind: 'success', text: 'Lesson marked complete.' }); },
    onError: (e) => setNotice({ kind: 'error', text: errMsg(e) }),
  });
  const issue = useMutation({
    mutationFn: () => api.post(`/courses/${courseId}/certificate`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['eligibility'] }); router.push('/certificates'); },
    onError: (e) => setNotice({ kind: 'error', text: errMsg(e) }),
  });

  if (outline.isLoading) return <Loading />;
  if (outline.isError) return <Alert>{errMsg(outline.error)} {outline.error instanceof ApiError && outline.error.code === 'NOT_ENROLLED' && <Link className="underline" href={`/courses/${courseId}`}>Enroll first</Link>}</Alert>;
  const o = outline.data!;
  const current = o.topics.flatMap((t) => t.lessons).find((l) => l.id === lessonId);
  const lockedErr = lesson.error instanceof ApiError && lesson.error.code === 'LESSON_LOCKED' ? lesson.error : null;

  return (
    <>
      <PageHeader title={o.course.title} subtitle={`${o.completedLessons} of ${o.totalLessons} lessons complete`} />
      <div className="mb-6"><ProgressBar value={o.progressPct} label="Course progress" /></div>
      <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
        <nav aria-label="Course outline" className="space-y-4">
          {o.topics.map((t) => (
            <Card key={t.id} className="p-4"><h2 className="mb-2 text-sm font-bold">{t.title}</h2>
              <ul className="space-y-1">
                {t.lessons.map((l) => (
                  <li key={l.id}>
                    {l.state === 'locked' ? (
                      <span className="flex items-start gap-2 rounded px-2 py-1.5 text-sm text-slate-500" aria-disabled="true" title={l.reasons.map((r) => REASON[r]).join('; ')}>
                        <span aria-hidden>🔒</span><span>{l.title}<span className="sr-only"> (locked: {l.reasons.map((r) => REASON[r]).join('; ')})</span></span>
                      </span>
                    ) : (
                      <Link href={`/learn/${courseId}?lesson=${l.id}`} aria-current={l.id === lessonId ? 'page' : undefined}
                        className={`flex items-start gap-2 rounded px-2 py-1.5 text-sm hover:bg-slate-100 ${l.id === lessonId ? 'bg-brand-50 font-semibold text-brand-700' : ''}`}>
                        <span aria-hidden>{l.state === 'completed' ? '✅' : '▶️'}</span><span>{l.title}{l.state === 'completed' && <span className="sr-only"> (completed)</span>}</span>
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </nav>
        <div className="space-y-6">
          <Card as="article">
            {lesson.isLoading ? <Loading /> : lockedErr ? (
              <Alert kind="warning"><strong>This lesson is locked.</strong> {(lockedErr.details as { reasons?: string[] })?.reasons?.map((r) => REASON[r]).join('. ')}.</Alert>
            ) : lesson.isError ? <Alert>{errMsg(lesson.error)}</Alert> : lesson.data && (
              <>
                <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-xl font-bold">{lesson.data.title}</h2><Badge tone={statusTone(current?.state ?? 'unlocked')}>{current?.state}</Badge></div>
                {lesson.data.playback && <div className="mb-4"><MockPlayer pb={lesson.data.playback} /></div>}
                <p className="whitespace-pre-wrap text-slate-800">{lesson.data.body}</p>
                {lesson.data.fileUrl && <a className="mt-3 inline-block text-sm font-medium text-brand-700 underline" href={`/api${lesson.data.fileUrl.replace('/v1', '')}`}>Download lesson material</a>}
                {notice && <div className="mt-4"><Alert kind={notice.kind}>{notice.text}</Alert></div>}
                <div className="mt-5">{current?.state === 'completed' ? <Badge tone="green">Completed</Badge> : <Button loading={complete.isPending} onClick={() => complete.mutate()}>Mark as complete</Button>}</div>
              </>
            )}
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card><h2 className="mb-2 font-semibold">Assessments</h2>
              {!assessments.data?.length ? <p className="text-sm text-slate-600">None yet.</p> : (
                <ul className="space-y-2">{assessments.data.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 text-sm"><span>{a.title} <span className="text-xs text-slate-500">({a.attemptsUsed}/{a.maxAttempts} attempts)</span></span>
                    <span className="flex items-center gap-2">{a.passed && <Badge tone="green">Passed</Badge>}<Link href={`/assessments/${a.id}`} className="font-medium text-brand-700 underline">{a.passed ? 'History' : 'Open'}</Link></span></li>))}</ul>)}
            </Card>
            <Card><h2 className="mb-2 font-semibold">Assignments</h2>
              {!assignments.data?.length ? <p className="text-sm text-slate-600">None yet.</p> : (
                <ul className="space-y-2">{assignments.data.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 text-sm"><span>{a.title}<span className="block text-xs text-slate-500">Due {fmtDate(a.dueAt)}</span></span>
                    <span className="flex items-center gap-2">{a.latestScorePct && <Badge tone="green">{a.latestScorePct}%</Badge>}<Link href={`/assignments/${a.id}`} className="font-medium text-brand-700 underline">Open</Link></span></li>))}</ul>)}
            </Card>
          </div>

          <Card><h2 className="mb-2 font-semibold">Certificate</h2>
            {elig.data && (
              <>
                <ul className="mb-3 space-y-1 text-sm">
                  <li>{elig.data.lessons.done === elig.data.lessons.total ? '✅' : '⬜'} Lessons {elig.data.lessons.done}/{elig.data.lessons.total}</li>
                  {elig.data.assessments.map((a) => <li key={a.id}>{a.passed ? '✅' : '⬜'} Pass “{a.title}”</li>)}
                  {elig.data.assignments.map((a) => <li key={a.id}>{a.passed ? '✅' : '⬜'} Pass “{a.title}”</li>)}
                </ul>
                {elig.data.certificate ? <Link href="/certificates" className="font-medium text-brand-700 underline">View your certificate ({elig.data.certificate.serial})</Link>
                  : <Button disabled={!elig.data.eligible} loading={issue.isPending} onClick={() => issue.mutate()}>Claim certificate</Button>}
                {!elig.data.eligible && !elig.data.certificate && <p className="mt-2 text-xs text-slate-500">The server checks every requirement when you claim.</p>}
              </>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

export default function Page() { return <RequireAuth><Player /></RequireAuth>; }

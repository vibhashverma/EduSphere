'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Card, Empty, Loading, PageHeader, ProgressBar } from '@/components/ui';
import { api, errMsg, hasRole } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface Enrollment { enrollmentId: string; courseId: string; title: string; progressPct: number; completedLessons: number; totalLessons: number; hasCertificate: boolean; status: string }
interface Overview { usersByRole: { role: string; n: number }[]; coursesByStatus: { status: string; n: number }[]; attempts: { total: number; passed: number; failed: number }; certificates: { issued: number }; jobs: { status: string; n: number }[] }

function LearnerSection() {
  const q = useQuery({ queryKey: ['my-enrollments'], queryFn: () => api.get<Enrollment[]>('/me/enrollments') });
  return (
    <section aria-labelledby="my-courses">
      <h2 id="my-courses" className="mb-3 text-lg font-bold">My courses</h2>
      {q.isLoading ? <Loading /> : q.isError ? <Alert>{errMsg(q.error)}</Alert> : !q.data?.length ? (
        <Empty title="You are not enrolled in any course yet"><Link className="font-medium text-brand-700 underline" href="/courses">Browse the catalog</Link></Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {q.data.map((e) => (
            <li key={e.enrollmentId}><Card as="article">
              <div className="mb-2 flex items-start justify-between gap-2">
                <h3 className="font-semibold">{e.title}</h3>{e.hasCertificate ? <Badge tone="green">Certified</Badge> : <Badge tone="blue">{e.status}</Badge>}
              </div>
              <ProgressBar value={e.progressPct} label={`${e.title} progress`} />
              <p className="mt-1 text-xs text-slate-600">{e.completedLessons} of {e.totalLessons} lessons · {e.progressPct}%</p>
              <Link href={`/learn/${e.courseId}`} className="mt-3 inline-block rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white">{e.progressPct === 0 ? 'Start learning' : 'Continue'}</Link>
            </Card></li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StaffSection() {
  const courses = useQuery({ queryKey: ['manage-courses'], queryFn: () => api.get<{ id: string; title: string; status: string; enrolledCount: number }[]>('/manage/courses') });
  const queue = useQuery({ queryKey: ['grading-queue-count'], queryFn: () => api.page<unknown>('/grading/queue?pageSize=1'), retry: false });
  return (
    <section aria-labelledby="staff">
      <h2 id="staff" className="mb-3 text-lg font-bold">Teaching &amp; authoring</h2>
      <div className="grid gap-4 md:grid-cols-3">
        <Card><p className="text-sm text-slate-600">Courses you manage</p><p className="text-3xl font-bold">{courses.data?.length ?? '–'}</p><Link href="/manage" className="text-sm font-medium text-brand-700 underline">Open course builder</Link></Card>
        <Card><p className="text-sm text-slate-600">Total learners</p><p className="text-3xl font-bold">{courses.data?.reduce((n, c) => n + c.enrolledCount, 0) ?? '–'}</p></Card>
        {queue.data && <Card><p className="text-sm text-slate-600">Submissions awaiting grading</p><p className="text-3xl font-bold">{queue.data.meta.total}</p><Link href="/grading" className="text-sm font-medium text-brand-700 underline">Open grading queue</Link></Card>}
      </div>
    </section>
  );
}

function AdminSection() {
  const q = useQuery({ queryKey: ['overview'], queryFn: () => api.get<Overview>('/admin/reports/overview') });
  if (q.isLoading) return <Loading />;
  if (!q.data) return null;
  const o = q.data;
  const passRate = o.attempts.total ? Math.round((o.attempts.passed * 100) / Math.max(1, o.attempts.passed + o.attempts.failed)) : 0;
  return (
    <section aria-labelledby="platform">
      <h2 id="platform" className="mb-3 text-lg font-bold">Platform overview</h2>
      <div className="grid gap-4 md:grid-cols-4">
        <Card><p className="text-sm text-slate-600">Users</p><p className="text-3xl font-bold">{o.usersByRole.find((r) => r.role === 'learner')?.n ?? 0}<span className="text-sm font-normal text-slate-500"> learners</span></p></Card>
        <Card><p className="text-sm text-slate-600">Published courses</p><p className="text-3xl font-bold">{o.coursesByStatus.find((r) => r.status === 'published')?.n ?? 0}</p></Card>
        <Card><p className="text-sm text-slate-600">Assessment pass rate</p><p className="text-3xl font-bold">{passRate}%</p></Card>
        <Card><p className="text-sm text-slate-600">Certificates issued</p><p className="text-3xl font-bold">{o.certificates.issued}</p></Card>
      </div>
      <Link href="/admin" className="mt-2 inline-block text-sm font-medium text-brand-700 underline">Full reports &amp; administration</Link>
    </section>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  return (
    <RequireAuth>
      <PageHeader title={`Welcome, ${user?.fullName.split(' ')[0] ?? ''}`} subtitle={`Signed in as ${user?.roles.join(', ')}`} />
      <div className="space-y-8">
        {hasRole(user, 'admin') && <AdminSection />}
        {hasRole(user, 'instructor', 'author', 'assessor', 'admin') && <StaffSection />}
        {hasRole(user, 'learner') && <LearnerSection />}
      </div>
    </RequireAuth>
  );
}

'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Button, Card, Input, Loading, PageHeader, Pagination, Table, Tabs, statusTone } from '@/components/ui';
import { api, errMsg, type Role } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate } from '@/lib/schemas';

const ROLES: Role[] = ['learner', 'instructor', 'author', 'assessor', 'admin'];

function Overview() {
  const q = useQuery({ queryKey: ['overview'], queryFn: () => api.get<{ usersByRole: { role: string; n: number }[]; coursesByStatus: { status: string; n: number }[]; enrollmentsByStatus: { status: string; n: number }[]; attempts: { total: number; passed: number; failed: number }; certificates: { issued: number; revoked: number }; jobs: { status: string; n: number }[]; submissions: { status: string; n: number }[]; topCourses: { title: string; enrolled: number }[] }>('/admin/reports/overview') });
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Alert>{errMsg(q.error)}</Alert>;
  const o = q.data!;
  const List = ({ title, rows }: { title: string; rows: { k: string; n: number }[] }) => <Card><h3 className="mb-2 font-semibold">{title}</h3><ul className="space-y-1 text-sm">{rows.map((r) => <li key={r.k} className="flex justify-between"><span>{r.k}</span><strong>{r.n}</strong></li>)}</ul></Card>;
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <List title="Users by role" rows={o.usersByRole.map((r) => ({ k: r.role, n: r.n }))} />
      <List title="Courses" rows={o.coursesByStatus.map((r) => ({ k: r.status, n: r.n }))} />
      <List title="Enrollments" rows={o.enrollmentsByStatus.map((r) => ({ k: r.status, n: r.n }))} />
      <List title="Assessment attempts" rows={[{ k: 'total', n: o.attempts.total }, { k: 'passed', n: o.attempts.passed }, { k: 'not passed', n: o.attempts.failed }]} />
      <List title="Assignment submissions" rows={o.submissions.map((r) => ({ k: r.status, n: r.n }))} />
      <List title="Certificates" rows={[{ k: 'issued', n: o.certificates.issued }, { k: 'revoked', n: o.certificates.revoked }]} />
      <List title="Top courses (enrolled)" rows={o.topCourses.map((r) => ({ k: r.title, n: r.enrolled }))} />
      <List title="Background jobs" rows={o.jobs.map((r) => ({ k: r.status, n: r.n }))} />
    </div>
  );
}

function Users() {
  const qc = useQueryClient(); const { user } = useAuth();
  const [page, setPage] = useState(1); const [search, setSearch] = useState(''); const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const q = useQuery({ queryKey: ['admin-users', page, search], queryFn: () => api.page<{ id: string; email: string; fullName: string; status: string; roles: Role[] }>(`/admin/users?page=${page}&pageSize=10${search ? `&q=${encodeURIComponent(search)}` : ''}`) });
  const setRoles = useMutation({ mutationFn: (v: { id: string; roles: Role[] }) => api.put(`/admin/users/${v.id}/roles`, { roles: v.roles }), onSuccess: () => { setMsg({ kind: 'success', text: 'Roles updated (effective immediately)' }); qc.invalidateQueries({ queryKey: ['admin-users'] }); }, onError: (e) => setMsg({ kind: 'error', text: errMsg(e) }) });
  const setStatus = useMutation({ mutationFn: (v: { id: string; status: string }) => api.put(`/admin/users/${v.id}/status`, { status: v.status }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-users'] }), onError: (e) => setMsg({ kind: 'error', text: errMsg(e) }) });
  return (
    <div className="space-y-4">
      <Input label="Search users" type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {q.isLoading ? <Loading /> : q.isError ? <Alert>{errMsg(q.error)}</Alert> : (<>
        <Table caption="Users" head={['Name', 'Email', 'Roles', 'Status']}>
          {q.data!.data.map((u) => (
            <tr key={u.id}><td className="px-4 py-2">{u.fullName}</td><td className="px-4 py-2">{u.email}</td>
              <td className="px-4 py-2"><fieldset className="flex flex-wrap gap-2"><legend className="sr-only">Roles for {u.fullName}</legend>
                {ROLES.map((r) => <label key={r} className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={u.roles.includes(r)} disabled={u.id === user?.id && r === 'admin'}
                  onChange={(e) => { const next = e.target.checked ? [...u.roles, r] : u.roles.filter((x) => x !== r); if (!next.length) { setMsg({ kind: 'error', text: 'A user needs at least one role' }); return; } setRoles.mutate({ id: u.id, roles: next }); }} />{r}</label>)}</fieldset></td>
              <td className="px-4 py-2"><Badge tone={statusTone(u.status)}>{u.status}</Badge>{u.id !== user?.id && <button className="ml-2 text-xs text-brand-700 underline" onClick={() => setStatus.mutate({ id: u.id, status: u.status === 'active' ? 'disabled' : 'active' })}>{u.status === 'active' ? 'Disable' : 'Enable'}</button>}</td></tr>
          ))}
        </Table>
        <Pagination page={q.data!.meta.page} totalPages={q.data!.meta.totalPages} onChange={setPage} /></>)}
    </div>
  );
}

function Audit() {
  const [page, setPage] = useState(1); const [action, setAction] = useState('');
  const q = useQuery({ queryKey: ['audit', page, action], queryFn: () => api.page<{ id: number; action: string; entityType: string; actor: string | null; requestId: string | null; createdAt: string; details: unknown }>(`/admin/audit-logs?page=${page}&pageSize=15${action ? `&action=${encodeURIComponent(action)}` : ''}`) });
  return (
    <div className="space-y-4">
      <Input label="Filter by exact action (e.g. grade.create, certificate.issue, attempt.start)" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} />
      {q.isLoading ? <Loading /> : q.isError ? <Alert>{errMsg(q.error)}</Alert> : (<>
        <Table caption="Audit log" head={['When', 'Actor', 'Action', 'Entity', 'Request ID']}>
          {q.data!.data.map((a) => <tr key={a.id}><td className="px-4 py-2 whitespace-nowrap">{fmtDate(a.createdAt)}</td><td className="px-4 py-2">{a.actor ?? 'system'}</td><td className="px-4 py-2"><code className="text-xs">{a.action}</code></td><td className="px-4 py-2">{a.entityType}</td><td className="px-4 py-2 font-mono text-xs">{a.requestId?.slice(0, 8) ?? '—'}</td></tr>)}
        </Table><Pagination page={q.data!.meta.page} totalPages={q.data!.meta.totalPages} onChange={setPage} /></>)}
    </div>
  );
}

function Jobs() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['jobs'], queryFn: () => api.get<{ id: string; type: string; status: string; attempts: number; maxAttempts: number; lastError: string | null }[]>('/admin/jobs'), refetchInterval: 10_000 });
  const outbox = useQuery({ queryKey: ['outbox'], queryFn: () => api.get<{ id: string; to: string; subject: string; createdAt: string }[]>('/admin/email-outbox') });
  const retry = useMutation({ mutationFn: (id: string) => api.post(`/admin/jobs/${id}/retry`), onSuccess: () => qc.invalidateQueries({ queryKey: ['jobs'] }) });
  return (
    <div className="space-y-6">
      <div><h3 className="mb-2 font-semibold">Background jobs</h3>
        {q.isLoading ? <Loading /> : <Table caption="Jobs" head={['Type', 'Status', 'Attempts', 'Last error', '']}>
          {q.data?.map((j) => <tr key={j.id}><td className="px-4 py-2">{j.type}</td><td className="px-4 py-2"><Badge tone={statusTone(j.status)}>{j.status}</Badge></td><td className="px-4 py-2">{j.attempts}/{j.maxAttempts}</td><td className="px-4 py-2 text-xs text-red-700">{j.lastError ?? ''}</td><td className="px-4 py-2">{j.status === 'dead' && <Button variant="secondary" onClick={() => retry.mutate(j.id)}>Requeue</Button>}</td></tr>)}</Table>}</div>
      <div><h3 className="mb-1 font-semibold">Email outbox <Badge tone="amber">SANDBOX — nothing is delivered</Badge></h3>
        <Table caption="Email outbox" head={['To', 'Subject', 'Created']}>{outbox.data?.map((m) => <tr key={m.id}><td className="px-4 py-2">{m.to}</td><td className="px-4 py-2">{m.subject}</td><td className="px-4 py-2">{fmtDate(m.createdAt)}</td></tr>)}</Table></div>
    </div>
  );
}

function Enrollments() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['admin-enr', page], queryFn: () => api.page<{ id: string; status: string; learnerName: string; courseTitle: string; enrolledAt: string }>(`/admin/enrollments?page=${page}&pageSize=15`) });
  if (q.isLoading) return <Loading />;
  return (<><Table caption="Enrollments" head={['Learner', 'Course', 'Status', 'Enrolled']}>{q.data?.data.map((e) => <tr key={e.id}><td className="px-4 py-2">{e.learnerName}</td><td className="px-4 py-2">{e.courseTitle}</td><td className="px-4 py-2"><Badge tone={statusTone(e.status)}>{e.status}</Badge></td><td className="px-4 py-2">{fmtDate(e.enrolledAt)}</td></tr>)}</Table>
    {q.data && <Pagination page={q.data.meta.page} totalPages={q.data.meta.totalPages} onChange={setPage} />}</>);
}

function Admin() {
  const [tab, setTab] = useState('overview');
  return (
    <>
      <PageHeader title="Administration" subtitle="Reports, users, audit trail and system health." />
      <Tabs active={tab} onChange={setTab} tabs={[{ id: 'overview', label: 'Reports' }, { id: 'users', label: 'Users & roles' }, { id: 'enrollments', label: 'Enrollments' }, { id: 'audit', label: 'Audit log' }, { id: 'jobs', label: 'Jobs & email' }]} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'overview' && <Overview />}{tab === 'users' && <Users />}{tab === 'enrollments' && <Enrollments />}{tab === 'audit' && <Audit />}{tab === 'jobs' && <Jobs />}
      </div>
    </>
  );
}
export default function Page() { return <RequireAuth roles={['admin']}><Admin /></RequireAuth>; }

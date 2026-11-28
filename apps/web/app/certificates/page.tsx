'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Card, Empty, Loading, PageHeader } from '@/components/ui';
import { api, errMsg } from '@/lib/api';
import { fmtDate } from '@/lib/schemas';

interface Cert { id: string; serial: string; verificationCode: string; issuedAt: string; revokedAt: string | null; courseTitle: string; data: { recipient: string; grade_summary: string; checksum: string } }

function Certificates() {
  const q = useQuery({ queryKey: ['certs'], queryFn: () => api.get<Cert[]>('/me/certificates') });
  return (
    <>
      <PageHeader title="My certificates" subtitle="Issued by the server only after every course requirement is verified." />
      {q.isLoading ? <Loading /> : q.isError ? <Alert>{errMsg(q.error)}</Alert> : !q.data?.length ? <Empty title="No certificates yet">Complete a course to earn one.</Empty> : (
        <ul className="grid gap-5 md:grid-cols-2">
          {q.data.map((c) => (
            <li key={c.id}><Card as="article" className="border-2 border-brand-100">
              <p className="text-xs uppercase tracking-widest text-brand-700">Certificate of completion</p>
              <h2 className="mt-1 text-xl font-bold">{c.courseTitle}</h2>
              <p className="mt-3 text-sm">Awarded to <strong>{c.data.recipient}</strong></p>
              <p className="mt-1 text-xs text-slate-600">{c.data.grade_summary}</p>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs"><div><dt className="text-slate-500">Serial</dt><dd className="font-mono">{c.serial}</dd></div><div><dt className="text-slate-500">Issued</dt><dd>{fmtDate(c.issuedAt)}</dd></div></dl>
              <div className="mt-3 flex items-center justify-between">{c.revokedAt ? <Badge tone="red">Revoked</Badge> : <Badge tone="green">Valid</Badge>}
                <Link className="text-sm font-medium text-brand-700 underline" href={`/verify/${c.verificationCode}`}>Public verification page</Link></div>
            </Card></li>
          ))}
        </ul>
      )}
    </>
  );
}
export default function Page() { return <RequireAuth><Certificates /></RequireAuth>; }

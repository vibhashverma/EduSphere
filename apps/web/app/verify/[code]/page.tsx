'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { Alert, Badge, Card, Loading, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/schemas';

export default function Verify() {
  const { code } = useParams<{ code: string }>();
  const q = useQuery({ queryKey: ['verify', code], queryFn: () => api.get<{ valid: boolean; recipient: string; courseTitle: string; serial: string; issuedAt: string }>(`/certificates/verify/${code}`), retry: false });
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Certificate verification" />
      {q.isLoading ? <Loading /> : q.isError ? <Alert>No certificate matches this code.</Alert> : (
        <Card>
          <div className="mb-3">{q.data!.valid ? <Badge tone="green">Valid certificate</Badge> : <Badge tone="red">Revoked</Badge>}</div>
          <p><strong>{q.data!.recipient}</strong> completed <strong>{q.data!.courseTitle}</strong>.</p>
          <p className="mt-2 text-sm text-slate-600">Serial {q.data!.serial} · issued {fmtDate(q.data!.issuedAt)}</p>
        </Card>
      )}
    </div>
  );
}

'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RequireAuth } from '@/components/Shell';
import { Alert, Button, Card, Empty, Loading, PageHeader } from '@/components/ui';
import { api, errMsg } from '@/lib/api';
import { fmtDate } from '@/lib/schemas';

function Notifications() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<{ unread: number; items: { id: string; title: string; body: string; readAt: string | null; createdAt: string }[] }>('/me/notifications') });
  const readAll = useMutation({ mutationFn: () => api.post('/me/notifications/read-all'), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  return (
    <>
      <PageHeader title="Notifications" actions={<Button variant="secondary" disabled={!q.data?.unread} loading={readAll.isPending} onClick={() => readAll.mutate()}>Mark all as read</Button>} />
      {q.isLoading ? <Loading /> : q.isError ? <Alert>{errMsg(q.error)}</Alert> : !q.data?.items.length ? <Empty title="You're all caught up" /> : (
        <ul className="space-y-3">{q.data.items.map((n) => (
          <li key={n.id}><Card as="article" className={n.readAt ? '' : 'border-brand-500'}>
            <div className="flex justify-between gap-3"><h2 className="font-semibold">{!n.readAt && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-brand-600" aria-label="unread" />}{n.title}</h2><time className="text-xs text-slate-500">{fmtDate(n.createdAt)}</time></div>
            <p className="mt-1 text-sm text-slate-700">{n.body}</p>
          </Card></li>))}</ul>
      )}
    </>
  );
}
export default function Page() { return <RequireAuth><Notifications /></RequireAuth>; }

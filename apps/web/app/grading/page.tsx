'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { RequireAuth } from '@/components/Shell';
import { Alert, Badge, Empty, Loading, PageHeader, Pagination, Table } from '@/components/ui';
import { api, errMsg } from '@/lib/api';
import { fmtDate } from '@/lib/schemas';

interface Row { id: string; submittedAt: string; isLate: boolean; assignmentTitle: string; courseTitle: string; learnerName: string }

function Queue() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['grading-queue', page], queryFn: () => api.page<Row>(`/grading/queue?page=${page}&pageSize=15`) });
  return (
    <>
      <PageHeader title="Grading queue" subtitle="Latest ungraded submissions in courses you are assigned to." />
      {q.isLoading ? <Loading /> : q.isError ? <Alert>{errMsg(q.error)}</Alert> : !q.data?.data.length ? <Empty title="Nothing to grade right now" /> : (
        <>
          <Table caption="Submissions awaiting grading" head={['Learner', 'Assignment', 'Course', 'Submitted', '']}>
            {q.data.data.map((r) => (
              <tr key={r.id}><td className="px-4 py-2">{r.learnerName}</td><td className="px-4 py-2">{r.assignmentTitle}</td><td className="px-4 py-2">{r.courseTitle}</td>
                <td className="px-4 py-2">{fmtDate(r.submittedAt)} {r.isLate && <Badge tone="amber">late</Badge>}</td><td className="px-4 py-2"><Link className="font-medium text-brand-700 underline" href={`/grading/${r.id}`}>Grade</Link></td></tr>
            ))}
          </Table>
          <Pagination page={q.data.meta.page} totalPages={q.data.meta.totalPages} onChange={setPage} />
        </>
      )}
    </>
  );
}
export default function Page() { return <RequireAuth roles={['assessor', 'instructor', 'admin']}><Queue /></RequireAuth>; }

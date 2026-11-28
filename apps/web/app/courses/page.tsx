'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, Badge, Card, Empty, Loading, PageHeader, Pagination, Input, Select } from '@/components/ui';
import { api, errMsg } from '@/lib/api';
import { money } from '@/lib/schemas';

interface CourseCard { id: string; title: string; description: string; priceCents: number; lessonCount: number; enrolledCount: number; ownerName: string }

export default function Catalog() {
  const [q, setQ] = useState(''); const [debounced, setDebounced] = useState('');
  const [price, setPrice] = useState(''); const [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setDebounced(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  const query = useQuery({
    queryKey: ['catalog', debounced, price, page],
    queryFn: () => api.page<CourseCard>(`/courses?page=${page}&pageSize=9${debounced ? `&q=${encodeURIComponent(debounced)}` : ''}${price ? `&free=${price}` : ''}`),
  });
  return (
    <div>
      <PageHeader title="Course catalog" subtitle="Find a course and start learning." />
      <form role="search" onSubmit={(e) => e.preventDefault()} className="mb-6 grid gap-3 sm:grid-cols-[1fr_200px]">
        <Input label="Search courses" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. web, data" />
        <Select label="Price" value={price} onChange={(e) => { setPrice(e.target.value); setPage(1); }}>
          <option value="">All</option><option value="true">Free</option><option value="false">Paid</option>
        </Select>
      </form>
      {query.isLoading ? <Loading /> : query.isError ? <Alert>{errMsg(query.error)}</Alert> : !query.data?.data.length ? (
        <Empty title="No courses match your search">Try a different keyword or filter.</Empty>
      ) : (
        <>
          <ul className="grid gap-4 md:grid-cols-3" aria-label="Courses">
            {query.data.data.map((c) => (
              <li key={c.id}><Card as="article" className="flex h-full flex-col">
                <div className="mb-2 flex items-center justify-between"><Badge tone="blue">{c.lessonCount} lessons</Badge><span className="text-sm font-semibold">{money(c.priceCents)}</span></div>
                <h2 className="font-semibold"><Link className="hover:underline" href={`/courses/${c.id}`}>{c.title}</Link></h2>
                <p className="mt-1 line-clamp-3 flex-1 text-sm text-slate-600">{c.description}</p>
                <p className="mt-3 text-xs text-slate-500">By {c.ownerName} · {c.enrolledCount} learners</p>
              </Card></li>
            ))}
          </ul>
          <Pagination page={query.data.meta.page} totalPages={query.data.meta.totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}

'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Badge, Card, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { money } from '@/lib/schemas';

interface CourseCard { id: string; title: string; description: string; priceCents: number; lessonCount: number; ownerName: string }

export default function Home() {
  const q = useQuery({ queryKey: ['catalog-preview'], queryFn: () => api.get<CourseCard[]>('/courses?pageSize=3') });
  return (
    <div className="space-y-10">
      <section className="rounded-2xl bg-gradient-to-br from-brand-600 to-brand-700 px-8 py-14 text-white">
        <h1 className="max-w-2xl text-4xl font-extrabold tracking-tight">Learn at your pace. Prove it with a certificate.</h1>
        <p className="mt-3 max-w-xl text-brand-100">EduSphere is a learning platform for authoring courses, taking assessments, submitting assignments and earning verifiable certificates.</p>
        <div className="mt-6 flex gap-3">
          <Link href="/courses" className="rounded-md bg-white px-5 py-2.5 font-semibold text-brand-700">Browse courses</Link>
          <Link href="/login" className="rounded-md border border-white/60 px-5 py-2.5 font-semibold">Sign in</Link>
        </div>
      </section>
      <section aria-labelledby="featured">
        <h2 id="featured" className="mb-4 text-xl font-bold">Featured courses</h2>
        {q.isLoading ? <Loading /> : q.isError ? <p role="alert">Could not load courses right now.</p> : (
          <ul className="grid gap-4 md:grid-cols-3">
            {q.data?.map((c) => (
              <li key={c.id}><Card as="article" className="h-full">
                <div className="mb-2 flex items-center justify-between"><Badge tone="blue">{c.lessonCount} lessons</Badge><span className="text-sm font-semibold">{money(c.priceCents)}</span></div>
                <h3 className="font-semibold"><Link href={`/courses/${c.id}`} className="hover:underline">{c.title}</Link></h3>
                <p className="mt-1 line-clamp-3 text-sm text-slate-600">{c.description}</p>
              </Card></li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { api, hasRole, type Role } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Loading } from './ui';

const link = (href: string, label: string, roles?: Role[]) => ({ href, label, roles });
const NAV = [
  link('/dashboard', 'Dashboard'),
  link('/courses', 'Catalog'),
  link('/certificates', 'Certificates', ['learner']),
  link('/manage', 'Manage courses', ['instructor', 'author', 'admin']),
  link('/grading', 'Grading', ['assessor', 'instructor', 'admin']),
  link('/admin', 'Admin', ['admin']),
];

export function Shell({ children }: { children: ReactNode }) {
  const { user, logout, loading } = useAuth();
  const path = usePathname();
  const notes = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<{ unread: number }>('/me/notifications'), enabled: !!user, refetchInterval: 30_000 });
  const items = NAV.filter((n) => !n.roles || hasRole(user, ...n.roles));
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <Link href={user ? '/dashboard' : '/'} className="text-lg font-extrabold tracking-tight text-brand-700">EduSphere</Link>
          <nav aria-label="Main" className="flex flex-wrap items-center gap-1">
            {user && items.map((n) => (
              <Link key={n.href} href={n.href} aria-current={path.startsWith(n.href) ? 'page' : undefined}
                className={`rounded-md px-3 py-1.5 text-sm font-medium ${path.startsWith(n.href) ? 'bg-brand-100 text-brand-700' : 'text-slate-700 hover:bg-slate-100'}`}>{n.label}</Link>
            ))}
            {!user && !loading && (<><Link className="rounded-md px-3 py-1.5 text-sm font-medium hover:bg-slate-100" href="/courses">Catalog</Link><Link className="rounded-md px-3 py-1.5 text-sm font-medium hover:bg-slate-100" href="/login">Sign in</Link><Link className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white" href="/register">Join free</Link></>)}
          </nav>
          {user && (
            <div className="flex items-center gap-3 text-sm">
              <Link href="/notifications" className="relative rounded-md px-2 py-1 hover:bg-slate-100" aria-label={`Notifications, ${notes.data?.unread ?? 0} unread`}>
                🔔{!!notes.data?.unread && <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">{notes.data.unread}</span>}
              </Link>
              <span className="hidden text-slate-600 sm:inline">{user.fullName} <span className="text-xs text-slate-400">({user.roles.join(', ')})</span></span>
              <button onClick={logout} className="rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50">Sign out</button>
            </div>
          )}
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 py-8">{children}</main>
      <footer className="mx-auto max-w-6xl px-4 pb-8 text-xs text-slate-500">EduSphere — educational project. Synthetic data and sandbox integrations only.</footer>
    </>
  );
}

/** Client-side convenience guard. NOT a security boundary: every API call is authorised server-side. */
export function RequireAuth({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!loading && !user) router.replace('/login'); }, [loading, user, router]);
  if (loading || !user) return <Loading />;
  if (roles && !hasRole(user, ...roles)) return <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm">Your account does not have access to this area.</div>;
  return <>{children}</>;
}

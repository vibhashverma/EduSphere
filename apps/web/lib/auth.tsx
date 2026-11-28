'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, refreshSession, setAccessToken, type User } from './api';

interface AuthState { user: User | null; loading: boolean; login: (email: string, password: string) => Promise<void>; register: (email: string, password: string, fullName: string) => Promise<void>; logout: () => Promise<void> }
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();
  const router = useRouter();

  useEffect(() => { refreshSession().then(setUser).catch(() => setUser(null)).finally(() => setLoading(false)); }, []);

  const finish = useCallback((d: { accessToken: string; user: User }) => { setAccessToken(d.accessToken); setUser(d.user); qc.clear(); }, [qc]);
  const login = useCallback(async (email: string, password: string) => { finish(await api.post('/auth/login', { email, password })); }, [finish]);
  const register = useCallback(async (email: string, password: string, fullName: string) => { finish(await api.post('/auth/register', { email, password, fullName })); }, [finish]);
  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => undefined);
    setAccessToken(null); setUser(null); qc.clear(); router.push('/login');
  }, [qc, router]);

  return <Ctx.Provider value={{ user, loading, login, register, logout }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}

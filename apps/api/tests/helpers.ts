import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { Ctx, Role } from '../src/context.js';
import { createPool } from '../src/db/pool.js';
import { httpGradingClient, type GradingClient } from '../src/integrations/python.js';
import { localStorageAdapter } from '../src/integrations/storage.js';

export const cfg = loadConfig();
export const db = createPool(cfg.DATABASE_URL);
export const realGrader = httpGradingClient(cfg.PYTHON_SERVICE_URL, cfg.PYTHON_SERVICE_TOKEN, cfg.PYTHON_TIMEOUT_MS);
export const ctx: Ctx = { db, cfg, grader: realGrader, storage: localStorageAdapter(cfg.STORAGE_DIR) };

/** A grader pointing at a dead port: simulates a dependency outage. */
export const deadGrader: GradingClient = httpGradingClient('http://127.0.0.1:9', 'x', 300);

export function appWith(grader: GradingClient = realGrader) { return createApp({ ...ctx, grader }); }
export const app = appWith();
export const api = () => request(app);

export async function resetDb() {
  const t = (await db.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('roles','schema_migrations')`)).rows.map((r) => `"${r.tablename}"`);
  await db.query(`TRUNCATE ${t.join(',')} RESTART IDENTITY CASCADE`);
}

let n = 0;
export interface TestUser { id: string; email: string; token: string; name: string }
export async function makeUser(roles: Role[], name = `User ${++n}`): Promise<TestUser> {
  const email = `u${++n}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  const hash = await bcrypt.hash('Passw0rd!', 4);
  const u = (await db.query('INSERT INTO users(email,password_hash,full_name) VALUES ($1,$2,$3) RETURNING id', [email, hash, name])).rows[0];
  for (const r of roles) await db.query('INSERT INTO user_roles(user_id, role) VALUES ($1,$2)', [u.id, r]);
  const res = await request(app).post('/v1/auth/login').send({ email, password: 'Passw0rd!' });
  return { id: u.id, email, token: res.body.data.accessToken, name };
}
export const as = (u: TestUser) => ({
  get: (p: string) => request(app).get(p).set('Authorization', `Bearer ${u.token}`),
  post: (p: string, b: object = {}) => request(app).post(p).set('Authorization', `Bearer ${u.token}`).send(b),
  put: (p: string, b: object = {}) => request(app).put(p).set('Authorization', `Bearer ${u.token}`).send(b),
  patch: (p: string, b: object = {}) => request(app).patch(p).set('Authorization', `Bearer ${u.token}`).send(b),
  del: (p: string) => request(app).delete(p).set('Authorization', `Bearer ${u.token}`),
});

export interface Fixture {
  instructor: TestUser; assessor: TestUser; admin: TestUser; learner: TestUser; learner2: TestUser;
  courseId: string; t1: string; t2: string; l1: string; l2: string; l3: string;
  assessmentId: string; versionId: string; qIds: string[]; correct: Record<string, string[]>; wrong: Record<string, string[]>;
  rubricId: string; criteria: string[]; assignmentId: string;
}

/**
 * Course: T1[L1,L2] -> assessment A1 (2 questions, 2 attempts, pass 70) ; T2[L3] -> assignment (2 criteria, pass 60). Sequential. Published.
 */
export async function buildCourse(opts: { price?: number; due?: string | null; assignmentDue?: string | null } = {}): Promise<Fixture> {
  const instructor = await makeUser(['instructor'], 'Ines Instructor');
  const assessor = await makeUser(['assessor'], 'Asha Assessor');
  const admin = await makeUser(['admin'], 'Adam Admin');
  const learner = await makeUser(['learner'], 'Lena Learner');
  const learner2 = await makeUser(['learner'], 'Leo Learner');
  const I = as(instructor);
  const courseId = (await I.post('/v1/courses', { title: 'Test Course', description: 'd', priceCents: opts.price ?? 0 })).body.data.id;
  await I.put(`/v1/courses/${courseId}/staff`, { staff: [{ userId: instructor.id, role: 'instructor' }, { userId: assessor.id, role: 'assessor' }] });
  const t1 = (await I.post(`/v1/courses/${courseId}/topics`, { title: 'Topic 1' })).body.data.id;
  const t2 = (await I.post(`/v1/courses/${courseId}/topics`, { title: 'Topic 2' })).body.data.id;
  const l1 = (await I.post(`/v1/topics/${t1}/lessons`, { title: 'L1', body: 'one' })).body.data.id;
  const l2 = (await I.post(`/v1/topics/${t1}/lessons`, { title: 'L2', body: 'two' })).body.data.id;
  const l3 = (await I.post(`/v1/topics/${t2}/lessons`, { title: 'L3', body: 'three' })).body.data.id;
  const a = (await I.post(`/v1/courses/${courseId}/assessments`, { title: 'Quiz 1', topicId: t1, maxAttempts: 2, passingPct: 70, dueAt: opts.due ?? null })).body.data;
  const put = await I.put(`/v1/assessment-versions/${a.draftVersionId}/questions`, { questions: [
    { prompt: 'Q1', kind: 'single', points: 1, options: [{ label: 'a', isCorrect: true }, { label: 'b', isCorrect: false }] },
    { prompt: 'Q2', kind: 'multi', points: 1, options: [{ label: 'x', isCorrect: true }, { label: 'y', isCorrect: true }, { label: 'z', isCorrect: false }] },
  ] });
  if (put.status !== 200) throw new Error('fixture questions failed ' + JSON.stringify(put.body));
  await I.post(`/v1/assessment-versions/${a.draftVersionId}/publish`);
  const detail = (await I.get(`/v1/assessments/${a.id}`)).body.data;
  const correct: Record<string, string[]> = {}, wrong: Record<string, string[]> = {};
  for (const q of detail.questions) {
    correct[q.id] = q.options.filter((o: any) => o.isCorrect).map((o: any) => o.id);
    wrong[q.id] = q.options.filter((o: any) => !o.isCorrect).map((o: any) => o.id).slice(0, 1);
  }
  const rubricId = (await I.post(`/v1/courses/${courseId}/rubrics`, { title: 'R', criteria: [{ title: 'Clarity', maxPoints: 10 }, { title: 'Depth', maxPoints: 10 }] })).body.data.id;
  const criteria = (await I.get(`/v1/courses/${courseId}/rubrics`)).body.data[0].criteria.map((c: any) => c.id);
  const assignmentId = (await I.post(`/v1/courses/${courseId}/assignments`, { title: 'Essay', rubricId, topicId: t2, passingPct: 60, maxSubmissions: 2, dueAt: opts.assignmentDue ?? null, allowLate: false })).body.data.id;
  const pub = await I.post(`/v1/courses/${courseId}/publish`);
  if (pub.status !== 200) throw new Error('publish failed ' + JSON.stringify(pub.body));
  return { instructor, assessor, admin, learner, learner2, courseId, t1, t2, l1, l2, l3, assessmentId: a.id, versionId: a.draftVersionId, qIds: detail.questions.map((q: any) => q.id), correct, wrong, rubricId, criteria, assignmentId };
}

export const answersOf = (map: Record<string, string[]>) => ({ answers: Object.entries(map).map(([questionId, selectedOptionIds]) => ({ questionId, selectedOptionIds })) });

/** Completes lessons then passes Quiz 1 for a learner. */
export async function passQuiz(f: Fixture, u: TestUser) {
  const L = as(u);
  await L.post(`/v1/courses/${f.courseId}/enroll`);
  await L.post(`/v1/lessons/${f.l1}/complete`); await L.post(`/v1/lessons/${f.l2}/complete`);
  const att = (await L.post(`/v1/assessments/${f.assessmentId}/attempts`)).body.data;
  const sub = await L.post(`/v1/attempts/${att.attemptId}/submit`, answersOf(f.correct));
  return { attemptId: att.attemptId as string, sub };
}

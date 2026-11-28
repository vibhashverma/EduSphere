/**
 * Synthetic demo data (NO real personal data). Built through the real API so all business rules apply.
 * Requires: migrated DB + the Python service running (grading/rubric/certificate calls).
 * Usage: npm run seed            (skips if already seeded)
 *        npm run seed -- --reset (TRUNCATES all data first)
 */
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { Role } from '../context.js';
import { createPool } from './pool.js';
import { migrate } from './migrate.js';
import { httpGradingClient } from '../integrations/python.js';
import { localStorageAdapter } from '../integrations/storage.js';
import { runOne } from '../modules/jobs.js';
import { handlers } from '../worker.js';

const PASSWORD = 'Passw0rd!';
const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
const grader = httpGradingClient(cfg.PYTHON_SERVICE_URL, cfg.PYTHON_SERVICE_TOKEN, cfg.PYTHON_TIMEOUT_MS);
const ctx = { db, cfg, grader, storage: localStorageAdapter(cfg.STORAGE_DIR) };
const app = createApp(ctx);

type U = { id: string; token: string };
const call = (u: U) => ({
  get: (p: string) => request(app).get(p).set('Authorization', `Bearer ${u.token}`),
  post: (p: string, b: object = {}) => request(app).post(p).set('Authorization', `Bearer ${u.token}`).send(b),
  put: (p: string, b: object = {}) => request(app).put(p).set('Authorization', `Bearer ${u.token}`).send(b),
});
function must<T extends { status: number; body: any }>(r: T, label: string): T {
  if (r.status >= 400) throw new Error(`${label} failed: ${r.status} ${JSON.stringify(r.body)}`);
  return r;
}

async function user(email: string, name: string, roles: Role[]): Promise<U> {
  const hash = await bcrypt.hash(PASSWORD, 10);
  const id = (await db.query('INSERT INTO users(email,password_hash,full_name) VALUES ($1,$2,$3) RETURNING id', [email, hash, name])).rows[0].id;
  for (const r of roles) await db.query('INSERT INTO user_roles(user_id, role) VALUES ($1,$2)', [id, r]);
  const res = must(await request(app).post('/v1/auth/login').send({ email, password: PASSWORD }), 'login');
  return { id, token: res.body.data.accessToken };
}

async function main() {
  await migrate(db);
  if (process.argv.includes('--reset')) {
    const t = (await db.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('roles','schema_migrations')`)).rows.map((r) => `"${r.tablename}"`);
    await db.query(`TRUNCATE ${t.join(',')} RESTART IDENTITY CASCADE`);
  }
  if ((await db.query(`SELECT 1 FROM users WHERE email='admin@edusphere.test'`)).rowCount) { console.log('already seeded (use -- --reset to rebuild)'); return; }
  try { await fetch(`${cfg.PYTHON_SERVICE_URL}/health`, { signal: AbortSignal.timeout(2000) }); } catch { throw new Error(`Python service not reachable at ${cfg.PYTHON_SERVICE_URL}. Start it first (see README).`); }

  const admin = await user('admin@edusphere.test', 'Alex Admin', ['admin']);
  const instr = await user('instructor@edusphere.test', 'Ines Instructor', ['instructor', 'author']);
  const author = await user('author@edusphere.test', 'Aria Author', ['author']);
  const assessor = await user('assessor@edusphere.test', 'Asha Assessor', ['assessor']);
  const l1 = await user('learner1@edusphere.test', 'Lena Learner', ['learner']);
  const l2 = await user('learner2@edusphere.test', 'Leo Learner', ['learner']);
  const l3 = await user('learner3@edusphere.test', 'Lia Learner', ['learner']);
  void admin;

  const I = call(instr);
  // ---- Course 1: free, full structure ---------------------------------------------------------
  const c1 = must(await I.post('/v1/courses', { title: 'Introduction to Web Development', description: 'HTML, CSS and JavaScript fundamentals with a graded quiz and a capstone essay.' }), 'course').body.data.id as string;
  must(await I.put(`/v1/courses/${c1}/staff`, { staff: [{ userId: instr.id, role: 'instructor' }, { userId: assessor.id, role: 'assessor' }] }), 'staff');
  const topic = async (title: string) => must(await I.post(`/v1/courses/${c1}/topics`, { title }), 'topic').body.data.id as string;
  const lesson = async (t: string, title: string, body: string, extra: object = {}) => must(await I.post(`/v1/topics/${t}/lessons`, { title, body, durationMin: 8, ...extra }), 'lesson').body.data.id as string;
  const t1 = await topic('Foundations'); const t2 = await topic('Applying What You Learned');
  const vid = must(await I.post(`/v1/courses/${c1}/videos`, { title: 'How the web works (MOCK video)', durationSec: 480 }), 'video').body.data.id;
  const a1 = await lesson(t1, 'How the Web Works', 'Browsers request pages from servers over HTTP. This lesson explains the request/response cycle.', { contentType: 'video', videoId: vid });
  const a2 = await lesson(t1, 'HTML Structure', 'HTML describes the structure of a page using elements such as headings, paragraphs and lists.');
  const a3 = await lesson(t1, 'Styling with CSS', 'CSS controls presentation: color, spacing and layout.');
  const b1 = await lesson(t2, 'JavaScript Basics', 'JavaScript adds behaviour: variables, functions and events.');
  const b2 = await lesson(t2, 'Putting It Together', 'Combine HTML, CSS and JavaScript into a small interactive page.');
  void a1; void a2; void a3; void b1; void b2;
  const quiz = must(await I.post(`/v1/courses/${c1}/assessments`, { title: 'Foundations Quiz', topicId: t1, maxAttempts: 3, passingPct: 70 }), 'assessment').body.data;
  must(await I.put(`/v1/assessment-versions/${quiz.draftVersionId}/questions`, { questions: [
    { prompt: 'Which HTTP status means "Not Found"?', kind: 'single', points: 1, options: [{ label: '200', isCorrect: false }, { label: '404', isCorrect: true }, { label: '500', isCorrect: false }] },
    { prompt: 'Which of these are CSS properties? (select all)', kind: 'multi', points: 2, options: [{ label: 'color', isCorrect: true }, { label: 'margin', isCorrect: true }, { label: 'href', isCorrect: false }] },
    { prompt: 'HTML stands for HyperText Markup Language.', kind: 'single', points: 1, options: [{ label: 'True', isCorrect: true }, { label: 'False', isCorrect: false }] },
  ] }), 'questions');
  must(await I.post(`/v1/assessment-versions/${quiz.draftVersionId}/publish`), 'publish quiz');
  const rubric = must(await I.post(`/v1/courses/${c1}/rubrics`, { title: 'Essay rubric', criteria: [{ title: 'Accuracy', maxPoints: 10 }, { title: 'Clarity', maxPoints: 10 }] }), 'rubric').body.data.id;
  const crit = (must(await I.get(`/v1/courses/${c1}/rubrics`), 'rubrics').body.data[0].criteria as { id: string }[]).map((c) => c.id);
  const assignment = must(await I.post(`/v1/courses/${c1}/assignments`, { title: 'Reflection Essay', instructions: 'In 200 words, explain how a browser displays a web page.', rubricId: rubric, topicId: t2, passingPct: 60, dueAt: new Date(Date.now() + 30 * 86400_000).toISOString() }), 'assignment').body.data.id;
  must(await I.post(`/v1/courses/${c1}/publish`, { note: 'Initial release' }), 'publish course');

  // ---- Course 2: paid (sandbox payments) ---------------------------------------------------------
  const c2 = must(await I.post('/v1/courses', { title: 'Data Literacy Essentials', description: 'Read charts, question statistics, avoid common traps. Paid course (sandbox payment).', priceCents: 4900 }), 'course2').body.data.id as string;
  const c2t = must(await I.post(`/v1/courses/${c2}/topics`, { title: 'Reading Data' }), 't').body.data.id;
  must(await I.post(`/v1/topics/${c2t}/lessons`, { title: 'What is a distribution?', body: 'A distribution shows how values are spread.' }), 'l');
  must(await I.post(`/v1/courses/${c2}/publish`), 'publish c2');
  // ---- Course 3: author draft in review -------------------------------------------------------------
  const A = call(author);
  const c3 = must(await A.post('/v1/courses', { title: 'Advanced REST API Design', description: 'Draft authored by Aria; awaiting instructor review.' }), 'course3').body.data.id as string;
  const c3t = must(await A.post(`/v1/courses/${c3}/topics`, { title: 'Resources & Verbs' }), 't3').body.data.id;
  must(await A.post(`/v1/topics/${c3t}/lessons`, { title: 'Modelling resources', body: 'Nouns, not verbs.' }), 'l3');
  must(await A.post(`/v1/courses/${c3}/submit-review`), 'review');

  // ---- Learner journeys ---------------------------------------------------------------------------------
  const L1 = call(l1), L2 = call(l2), L3 = call(l3), S = call(assessor);
  const answers = (qs: any[], good: boolean) => ({ answers: qs.map((q) => ({ questionId: q.id, selectedOptionIds: (good ? q.options.filter((o: any) => o.isCorrect) : q.options.filter((o: any) => !o.isCorrect).slice(0, 1)).map((o: any) => o.id) })) });
  const detail = must(await I.get(`/v1/assessments/${quiz.id}`), 'quiz detail').body.data;
  const lessonsOf = (must(await I.get(`/v1/courses/${c1}`), 'c1').body.data.topics as any[]).flatMap((t) => t.lessons.map((l: any) => l.id as string));

  // Lia: complete journey -> certificate
  must(await L3.post(`/v1/courses/${c1}/enroll`), 'enroll');
  for (const id of lessonsOf.slice(0, 3)) must(await L3.post(`/v1/lessons/${id}/complete`), 'complete');
  const at = must(await L3.post(`/v1/assessments/${quiz.id}/attempts`), 'attempt').body.data;
  must(await L3.post(`/v1/attempts/${at.attemptId}/submit`, answers(detail.questions, true)), 'submit');
  for (const id of lessonsOf.slice(3)) must(await L3.post(`/v1/lessons/${id}/complete`), 'complete2');
  const sub3 = must(await L3.post(`/v1/assignments/${assignment}/submissions`, { body: 'A browser sends an HTTP request, receives HTML, then parses it and paints the page.' }), 'submission').body.data.id;
  must(await S.post(`/v1/submissions/${sub3}/grade`, { scores: [{ criterionId: crit[0], points: 9 }, { criterionId: crit[1], points: 8.5 }], feedback: 'Clear and accurate. Nicely done.' }), 'grade');
  must(await L3.post(`/v1/courses/${c1}/certificate`), 'certificate');

  // Lena: in progress, one failed attempt, one submission awaiting grading
  must(await L1.post(`/v1/courses/${c1}/enroll`), 'enroll');
  for (const id of lessonsOf.slice(0, 3)) must(await L1.post(`/v1/lessons/${id}/complete`), 'c');
  const at1 = must(await L1.post(`/v1/assessments/${quiz.id}/attempts`), 'attempt').body.data;
  must(await L1.post(`/v1/attempts/${at1.attemptId}/submit`, answers(detail.questions, false)), 'submit fail');
  const at1b = must(await L1.post(`/v1/assessments/${quiz.id}/attempts`), 'attempt2').body.data;
  must(await L1.post(`/v1/attempts/${at1b.attemptId}/submit`, answers(detail.questions, true)), 'submit pass');
  must(await L1.post(`/v1/lessons/${lessonsOf[3]}/complete`), 'c4');
  must(await L1.post(`/v1/assignments/${assignment}/submissions`, { body: 'HTTP request, server response, rendering.' }), 'submission');

  // Leo: enrolled, inactive and struggling (at-risk demo): backdate activity
  must(await L2.post(`/v1/courses/${c1}/enroll`), 'enroll');
  must(await L2.post(`/v1/lessons/${lessonsOf[0]}/complete`), 'c');
  await db.query(`UPDATE activity_events SET created_at = now() - interval '21 days' WHERE user_id=$1`, [l2.id]);
  const at2 = must(await L2.post(`/v1/lessons/${lessonsOf[1]}/complete`), 'c2'); void at2;
  await db.query(`UPDATE activity_events SET created_at = now() - interval '21 days' WHERE user_id=$1`, [l2.id]);

  while (await runOne(ctx, handlers)) { /* process queued emails / video */ }
  console.log('Seed complete. Demo accounts (password for all: ' + PASSWORD + '):');
  for (const e of ['admin', 'instructor', 'author', 'assessor', 'learner1', 'learner2', 'learner3']) console.log(`  ${e}@edusphere.test`);
}

main().then(() => db.end()).catch(async (e) => { console.error(e.message); await db.end(); process.exit(1); });

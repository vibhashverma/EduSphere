// Saves REAL responses from the running API (synthetic seed accounts) as evidence files. node scripts/capture-api-examples.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = process.env.API_URL ?? 'http://localhost:4010';
const save = (dir, name, data) => { const d = path.join(ROOT, 'evidence', dir); mkdirSync(d, { recursive: true }); writeFileSync(path.join(d, name), typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'); console.log('saved', dir + '/' + name); };
const call = async (method, p, token, body) => {
  const r = await fetch(`${API}${p}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { request: `${method} ${p}`, status: r.status, requestId: r.headers.get('x-request-id'), body: json };
};
const login = async (email) => (await call('POST', '/v1/auth/login', null, { email, password: 'Passw0rd!' })).body.data.accessToken;

const [admin, assessor, instructor, l1, l2, l3] = await Promise.all(['admin', 'assessor', 'instructor', 'learner1', 'learner2', 'learner3'].map((n) => login(`${n}@edusphere.test`)));

// Health / readiness / metrics
save('assessment-14-deployment', 'health-ready-metrics.json', { health: await call('GET', '/health'), ready: await call('GET', '/ready'), metrics: (await (await fetch(`${API}/metrics`)).text()) });

// Course hierarchy + learner view with server-side lock state
const courses = await call('GET', '/v1/courses?pageSize=5&q=Web');
save('assessment-02-backend-api', 'catalog-pagination-example.json', courses);
const courseId = courses.body.data.find((c) => /Web Development/.test(c.title)).id;
const outline = await call('GET', `/v1/courses/${courseId}/learn`, l2);
save('assessment-07-progression-engine', 'outline-with-lock-state-learner2.json', outline);
const locked = outline.body.data.topics.flatMap((t) => t.lessons).find((l) => l.state === 'locked');
save('assessment-04-authorization', 'lesson-locked-403-example.json', await call('GET', `/v1/lessons/${locked.id}`, l2));
save('assessment-04-authorization', 'complete-locked-lesson-with-forged-body.json', await call('POST', `/v1/lessons/${locked.id}/complete`, l2, { unlocked: true, completed: true }));
save('assessment-04-authorization', 'learner-calls-admin-endpoint-403.json', await call('GET', '/v1/admin/users', l1));
save('assessment-04-authorization', 'anonymous-401.json', await call('GET', '/v1/me/enrollments'));
save('assessment-04-authorization', 'forged-certificate-claim-403.json', await call('POST', `/v1/courses/${courseId}/certificate`, l1, { eligible: true, passed: true }));

// Attempts, grading, feedback, certificate
const quizList = await call('GET', `/v1/courses/${courseId}/assessments`, l3);
const quizId = quizList.body.data[0].id;
save('assessment-02-backend-api', 'assessment-attempt-history-learner3.json', await call('GET', `/v1/assessments/${quizId}/attempts`, l3));
const subs = await call('GET', '/v1/me/submissions', l3);
const subId = subs.body.data[0].id;
save('assessment-02-backend-api', 'grading-api-example.json', { learnerView: subs, assessorView: await call('GET', `/v1/submissions/${subId}`, assessor), revisionHistory: await call('GET', `/v1/submissions/${subId}/history`, assessor) });
save('assessment-02-backend-api', 'learner-cannot-grade-403.json', await call('POST', `/v1/submissions/${subId}/grade`, l3, { scores: [], feedback: 'x' }));
const elig = await call('GET', `/v1/courses/${courseId}/certificate/eligibility`, l3);
save('assessment-02-backend-api', 'certificate-eligibility-learner3.json', elig);
save('assessment-02-backend-api', 'certificate-public-verification.json', await call('GET', `/v1/certificates/verify/${elig.body.data.certificate.verificationCode}`));
save('assessment-06-fastapi-analytics', 'course-analytics-api-response.json', await call('GET', `/v1/courses/${courseId}/analytics`, instructor));

// Integrity audit (real output against the dev database) + audit log sample
save('assessment-15-incidents', 'integrity-report-live.json', await call('GET', '/v1/admin/integrity', admin));
const audit = await call('GET', '/v1/admin/audit-logs?pageSize=15', admin);
save('assessment-03-data-model', 'audit-log-sample.json', audit);

// Structured log sample (pino redacts authorization/cookies/passwords)
try {
  const lines = readFileSync(path.join(ROOT, '.localdb/api.out.log'), 'utf8').trim().split('\n').slice(-40);
  save('assessment-02-backend-api', 'api-structured-log-sample.jsonl', lines.join('\n') + '\n');
} catch { console.log('no log file'); }

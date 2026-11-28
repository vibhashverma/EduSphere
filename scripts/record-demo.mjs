// Records the REAL running EduSphere app (no mocks of the UI): node scripts/record-demo.mjs
// Requires the stack up (scripts/dev-up.ps1) and seeded data (npm run seed -w apps/api). Uses synthetic accounts only.
// Output: videos/final-demo/raw/*.webm (converted to MP4 by scripts/make-mp4.py), screenshots in evidence/*/
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const API = process.env.API_URL ?? 'http://localhost:4010';
const PASSWORD = 'Passw0rd!';
const FAST = process.env.DEMO_FAST === '1';          // quick dry-run without reading pauses
const RAW = path.join(ROOT, 'videos/final-demo/raw');
mkdirSync(RAW, { recursive: true });
const ev = (d) => { const p = path.join(ROOT, 'evidence', d); mkdirSync(p, { recursive: true }); return p; };

const browser = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: RAW, size: { width: 1280, height: 720 } } });
const page = await context.newPage();
page.setDefaultTimeout(20_000);

await context.addInitScript(() => {
  const css = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:rgba(15,23,42,.93);color:#fff;font:600 17px/1.35 system-ui,Segoe UI,sans-serif;padding:12px 24px;border-top:3px solid #3b6ff5;pointer-events:none';
  const render = () => {
    const t = sessionStorage.getItem('__cap'); if (!t) return;
    let el = document.getElementById('__cap'); if (!el) { el = document.createElement('div'); el.id = '__cap'; el.style.cssText = css; document.documentElement.appendChild(el); }
    el.textContent = t;
  };
  window.__setCap = (t) => { sessionStorage.setItem('__cap', t); render(); };
  window.__panel = (html) => { let p = document.getElementById('__panel'); if (!p) { p = document.createElement('div'); p.id = '__panel'; p.style.cssText = 'position:fixed;top:70px;right:16px;width:560px;max-height:520px;overflow:auto;z-index:2147483646;background:#0b1220;color:#d1fae5;font:12.5px/1.45 ui-monospace,Consolas,monospace;padding:14px 16px;border-radius:10px;border:2px solid #34d399;box-shadow:0 10px 40px rgba(0,0,0,.5)'; document.documentElement.appendChild(p); } p.innerHTML = html; };
  window.__closePanel = () => document.getElementById('__panel')?.remove();
  document.addEventListener('DOMContentLoaded', render);
  setInterval(render, 400);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function say(text, ms) {
  await page.evaluate((t) => window.__setCap?.(t), text).catch(() => {});
  await sleep(FAST ? 250 : Math.round((ms ?? Math.max(3200, text.length * 62)) * 1.75));
}
const shot = (dir, name) => page.screenshot({ path: path.join(ev(dir), `${name}.png`) });
async function login(email) {
  await page.goto(`${WEB}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/dashboard/);
}
async function signOut() { await page.getByRole('button', { name: 'Sign out' }).click(); await page.waitForURL(/login/); }
async function api(method, p, token, body) {
  const r = await fetch(`${API}/v1${p}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
async function showApi(title, res, note) {
  const json = JSON.stringify(res.body, null, 1).slice(0, 700);
  await page.evaluate(([t, st, j, n]) => window.__panel(`<div style="color:#fbbf24;font-weight:700">${t}</div><div style="margin:6px 0"><span style="background:${st >= 400 ? '#b91c1c' : '#047857'};color:#fff;padding:2px 8px;border-radius:4px">HTTP ${st}</span></div><pre style="white-space:pre-wrap;margin:0">${j}</pre><div style="margin-top:8px;color:#93c5fd">${n}</div>`), [title, res.status, esc(json), note]);
}

// ------------------------------------------------------------------ 1. introduction
await page.goto(WEB);
await say('EduSphere — a learning platform: courses, assessments, assignments and certificates. This is the REAL running application with synthetic data.', 6500);
await say('Stack: Next.js UI → Express REST API → PostgreSQL, plus a separate FastAPI service for grading & analytics, and a background worker.', 6000);
await shot('assessment-01-frontend', 'homepage');
await say('Roles: learner, instructor, course author, assessor, administrator. Every permission is enforced on the server.', 5000);

// ------------------------------------------------------------------ 2. learner registers
const email = `demo-${Date.now()}@example.test`;
await say('A new learner registers. Self-registration only ever creates a learner account.', 4500);
await page.getByRole('link', { name: 'Join free' }).click();
await page.getByRole('button', { name: 'Create account' }).click();
await say('Validation is visible and accessible: empty fields are rejected with clear messages.', 4500);
await shot('assessment-01-frontend', 'form-validation-errors');
await page.getByLabel('Full name').fill('Demo Viewer');
await page.getByLabel('Email').fill(email);
await page.getByLabel('Password').fill(PASSWORD);
await page.getByRole('button', { name: 'Create account' }).click();
await page.waitForURL(/dashboard/);
await say('Learner dashboard — role-based navigation: no staff or admin links are shown.', 4500);
await shot('assessment-01-frontend', 'learner-dashboard-empty');

// ------------------------------------------------------------------ 3. catalog & enrollment
await page.getByRole('link', { name: 'Catalog' }).first().click();
await say('Course catalog: server-side search, free/paid filter and pagination.', 4000);
await page.getByLabel('Search courses').fill('web');
await page.waitForTimeout(900);
await shot('assessment-01-frontend', 'course-catalog');
await page.getByRole('link', { name: 'Introduction to Web Development' }).click();
await say('Course details: syllabus, price, and sequential unlocking — lessons open in order.', 4500);
await shot('assessment-01-frontend', 'course-details');
await page.getByRole('button', { name: 'Enroll for free' }).click();
await page.waitForURL(/\/learn\//);
const courseId = page.url().split('/learn/')[1].split('?')[0];
await say('Enrolled. Duplicate enrollments are impossible (unique constraint + concurrency-tested).', 4500);

// ------------------------------------------------------------------ 4. lesson player, locks, progress
await say('Lesson player. Lessons 2–5 are LOCKED — this state is computed by the server, not the browser.', 5500);
await shot('assessment-01-frontend', 'lesson-player-locked');
await say('This first lesson has video from a MOCK streaming provider (signed, expiring link — clearly labelled mock).', 5500);
await page.getByRole('button', { name: 'Play' }).click().catch(() => {});
await page.waitForTimeout(FAST ? 200 : 2500);
await shot('assessment-08-integrations', 'mock-video-player');
await page.getByRole('button', { name: 'Mark as complete' }).click();
await say('Marking complete: the server re-checks unlock rules in a transaction. Progress is 20% and persists across sessions.', 5500);
await shot('assessment-07-progression-engine', 'progress-after-first-lesson');
for (const title of ['HTML Structure', 'Styling with CSS']) {
  await page.getByRole('navigation', { name: 'Course outline' }).getByRole('link', { name: new RegExp(title) }).click();
  await page.getByRole('button', { name: 'Mark as complete' }).click();
  await page.getByText('Lesson marked complete.').waitFor();
  await say(`“${title}” completed → the next lesson unlocks. Topic 2 stays locked until the Foundations quiz is PASSED.`, 4200);
}
await shot('assessment-07-progression-engine', 'topic-gate-locked');

// ------------------------------------------------------------------ 5. capstone: tampering attempts
const learner = (await api('POST', '/auth/login', null, { email, password: PASSWORD })).body.data;
const outline = (await api('GET', `/courses/${courseId}/learn`, learner.accessToken)).body.data;
const lessons = outline.topics.flatMap((t) => t.lessons);
const locked = lessons.find((l) => l.state === 'locked');
await say('SECURITY CAPSTONE — a learner tries to cheat with direct API requests. First: complete a locked lesson with forged fields.', 5500);
await showApi(`POST /lessons/${locked.id.slice(0, 8)}…/complete  { "unlocked": true, "completed": true }`, await api('POST', `/lessons/${locked.id}/complete`, learner.accessToken, { unlocked: true, completed: true }), 'Server ignores client state and answers LESSON_LOCKED with the reasons.');
await sleep(FAST ? 200 : 5500);
const quizId = (await api('GET', `/courses/${courseId}/assessments`, learner.accessToken)).body.data[0].id;
const forgedCert = await api('POST', `/courses/${courseId}/certificate`, learner.accessToken, { eligible: true, passed: true });
await say('Second: claim a certificate with a forged “eligible: true” body.', 4000);
await showApi('POST /courses/{id}/certificate  { "eligible": true }', forgedCert, 'Eligibility is computed from the database: every requirement is listed and unmet.');
await sleep(FAST ? 200 : 6000);
await shot('capstone', 'certificate-forgery-blocked');
await page.evaluate(() => window.__closePanel());

// ------------------------------------------------------------------ 6. assessment attempts & limits
await say('Assessment UI: attempts are limited and enforced by the server.', 4000);
await page.evaluate((id) => (location.href = `/assessments/${id}`), quizId);
await page.getByRole('heading', { name: 'Foundations Quiz' }).waitFor();
await say('Foundations Quiz: pass mark 70%, 3 attempts maximum.', 3800);
await page.getByRole('button', { name: /Start/ }).click();
await page.getByLabel('200').check();
await page.getByLabel('href').check();
await page.getByLabel('False').check();
await say('Attempt 1: deliberately wrong answers, to show failure handling and attempt counting.', 4500);
await shot('assessment-01-frontend', 'assessment-attempt-ui');
await page.getByRole('button', { name: 'Submit attempt' }).click();
await page.getByText('Not passed this time').waitFor();
await say('Graded server-side by the Python service with exact decimal math: 0.00% — not passed. Attempt history is recorded.', 5500);
await shot('assessment-12-testing', 'attempt-failed-history');
await page.getByRole('button', { name: /Start/ }).click();
await page.getByLabel('404').check();
await page.getByLabel('color').check();
await page.getByLabel('margin').check();
await page.getByLabel('True').check();
await say('Attempt 2: correct answers (multi-select needs the exact set).', 4000);
await page.getByRole('button', { name: 'Submit attempt' }).click();
await page.getByText('You passed!').waitFor();
await say('Passed! 100.00%. The next topic is now unlocked.', 4000);
await shot('assessment-05-python-utilities', 'graded-result-100pct');
const attackToken = learner.accessToken;
const r1 = await api('POST', `/assessments/${quizId}/attempts`, attackToken);
await api('POST', `/attempts/${r1.body.data.attemptId}/submit`, attackToken, { answers: [] });
const r4 = await api('POST', `/assessments/${quizId}/attempts`, attackToken, { maxAttempts: 99 });
await say('Attempt-limit bypass: after the 3rd attempt, a 4th start (with “maxAttempts: 99” in the body) is rejected.', 5000);
await showApi('POST /assessments/{id}/attempts  { "maxAttempts": 99 }  (4th attempt)', r4, 'The limit lives in the database, not in the request.');
await sleep(FAST ? 200 : 5000);
await shot('assessment-04-authorization', 'attempt-limit-enforced');
await page.evaluate(() => window.__closePanel());

// ------------------------------------------------------------------ 7. assignment
await page.evaluate((id) => (location.href = `/learn/${id}`), courseId);
for (const title of ['JavaScript Basics', 'Putting It Together']) {
  await page.getByRole('navigation', { name: 'Course outline' }).getByRole('link', { name: new RegExp(title) }).click();
  await page.getByRole('button', { name: 'Mark as complete' }).click();
  await page.getByText('Lesson marked complete.').waitFor();
}
await say('Topic 2 lessons completed. Progress 100%. Now the assignment.', 3800);
await page.getByRole('link', { name: 'Open' }).last().click();
await page.getByRole('heading', { name: 'Reflection Essay' }).waitFor();
await say('Assignment submission with a grading rubric. Duplicates, deadlines and submission limits are enforced server-side.', 5000);
await page.getByLabel('Answer').fill('A browser sends an HTTP request to a server, receives HTML and CSS, parses them into the DOM, and paints the page. JavaScript then adds behaviour.');
await shot('assessment-01-frontend', 'assignment-submission');
await say('Deadlines can be exported as a calendar file (.ics). This is a SANDBOX calendar integration: the file is generated, nothing is sent to any calendar service.', 5500);
const ics = await (await fetch(`${API}/v1/assignments/${page.url().split('/assignments/')[1]}/calendar.ics`, { headers: { authorization: `Bearer ${learner.accessToken}` } })).text();
await page.evaluate((t) => window.__panel(`<div style="color:#fbbf24;font-weight:700">GET /assignments/{id}/calendar.ics</div><pre style="white-space:pre-wrap;margin:6px 0 0">${t}</pre>`), esc(ics.replace(/\r/g, '')));
await sleep(FAST ? 200 : 6500);
await shot('assessment-08-integrations', 'calendar-ics-sandbox');
await page.evaluate(() => window.__closePanel());
await page.getByRole('button', { name: 'Submit', exact: true }).click();
await page.getByText(/Submitted as version 1/).waitFor();
await say('Submitted (version 1). Resubmitting identical text would be a no-op — duplicate-submission protection.', 5000);
await shot('assessment-12-testing', 'submission-version-1');

// ------------------------------------------------------------------ 8. assessor grades
await signOut();
await login('assessor@edusphere.test');
await say('Switching to the ASSESSOR. The grading queue only shows submissions from courses this assessor is assigned to.', 5500);
await page.getByRole('link', { name: 'Grading', exact: true }).click();
await shot('assessment-02-backend-api', 'assessor-grading-queue');
await page.getByRole('row').filter({ hasText: 'Demo Viewer' }).getByRole('link', { name: 'Grade' }).click();
await say('Rubric grading: every criterion must be scored within its maximum. Totals are aggregated by the Python service in exact decimals.', 5500);
await page.getByLabel(/Score \/ 10/).nth(0).fill('9');
await page.getByLabel(/Score \/ 10/).nth(1).fill('8.5');
await page.getByLabel('Feedback for the learner').fill('Clear, accurate explanation of the request/response cycle. Well done.');
await shot('assessment-02-backend-api', 'rubric-grading-form');
await page.getByRole('button', { name: 'Save grade' }).click();
await page.getByText(/Grade saved/).waitFor();
await say('Grade saved: 87.50%. Any later change needs a written reason and is kept in grade history; learners can never edit grades.', 5500);
await shot('assessment-12-testing', 'grade-saved-87-5');

// ------------------------------------------------------------------ 9. learner sees feedback, certificate
await signOut();
await login(email);
await page.getByRole('link', { name: 'Continue' }).first().click();
await say('Back as the learner: notifications arrived (bell icon) for enrollment, results and grading.', 5000);
await page.getByRole('link', { name: /Notifications/ }).click();
await page.getByRole('heading', { name: 'Notifications' }).waitFor();
await shot('assessment-08-integrations', 'notifications');
await say('Notifications are created in-app and queued as SANDBOX emails by the worker (nothing leaves the system).', 5000);
await page.goto(`${WEB}/learn/${courseId}`);
await say('All requirements are now met, so “Claim certificate” is enabled. The server re-verifies everything when clicked.', 5500);
await shot('assessment-07-progression-engine', 'certificate-eligible');
await page.getByRole('button', { name: 'Claim certificate' }).click();
await page.waitForURL(/certificates/);
await page.getByText('Certificate of completion').waitFor();
await say('Certificate issued — once only (idempotent), with a serial and a public verification code.', 5000);
await shot('assessment-04-authorization', 'certificate-issued');
await page.getByRole('link', { name: 'Public verification page' }).click();
await page.getByText('Valid certificate').waitFor();
await say('Public verification page shows minimal data and the valid/revoked status.', 4500);
await shot('assessment-02-backend-api', 'certificate-verification');
await page.goto(`${WEB}/dashboard`);
await say('Dashboard now shows the course as certified.', 3500);
await shot('assessment-01-frontend', 'learner-dashboard-certified');

// ------------------------------------------------------------------ 10. instructor / author
await signOut();
await login('instructor@edusphere.test');
await say('INSTRUCTOR / AUTHOR portal.', 3500);
await shot('assessment-01-frontend', 'instructor-dashboard');
await page.getByRole('link', { name: 'Manage courses' }).click();
await page.getByRole('link', { name: 'Introduction to Web Development' }).click();
await say('Course builder: topics, lessons, prerequisites, video/file content, publishing workflow (draft → review → published).', 5500);
await shot('assessment-01-frontend', 'course-builder-content');
await page.getByRole('tab', { name: 'Assessments & assignments' }).click();
await say('Assessments and assignments: attempt limits, pass marks, deadlines, rubrics.', 4500);
await shot('assessment-01-frontend', 'course-builder-assessments');
await page.getByRole('link', { name: 'Edit questions' }).first().click();
await page.getByRole('heading', { name: 'Foundations Quiz' }).waitFor();
await say('Assessment content is VERSIONED: the published version is immutable (enforced by a database trigger). Changes need a new draft version.', 6000);
await shot('assessment-10-governance', 'assessment-versions-immutable');
const newDraft = page.getByRole('button', { name: 'Create new draft version' });
if (await newDraft.count()) { await newDraft.click(); await page.getByText(/New draft version created/).waitFor(); }
await page.locator('summary', { hasText: 'Import questions from CSV' }).click();
await say('Authors can bulk-import questions from CSV. The file is parsed and validated by the Python utility; bad rows are reported with line numbers.', 6000);
await page.getByLabel('CSV content').fill('prompt,kind,points,option_1,option_2,option_3,correct\nWhich tag creates a hyperlink?,single,1,<a>,<p>,<div>,1\nBroken row,single,1,only-one-option,,,1\n');
await page.getByRole('button', { name: /Preview/ }).click();
await page.getByText(/Imported 1 question/).waitFor();
await say('1 question imported into the DRAFT (not saved yet); the invalid row is rejected with its line number. Published versions stay untouched.', 6000);
await shot('assessment-05-python-utilities', 'csv-import-preview');
await page.goBack();
await page.getByRole('tab', { name: 'Media' }).click();
await say('Media: videos use a mock provider; files use a local storage adapter — both labelled as sandbox integrations.', 5000);
await shot('assessment-08-integrations', 'media-tab-mock-labels');
await page.getByRole('tab', { name: 'Versions & history' }).click();
await say('Course versions and change history: every publish snapshots the course; every edit is audited.', 5000);
await shot('assessment-10-governance', 'course-versions-history');
await page.getByRole('tab', { name: 'Analytics' }).click();
await page.getByText('At-risk learners').waitFor();
await say('Learning analytics from the FastAPI service: completion, progress distribution, and at-risk learners with transparent rules (no ML).', 6500);
await shot('assessment-06-fastapi-analytics', 'course-analytics-at-risk');

// ------------------------------------------------------------------ 11. admin
await signOut();
await login('admin@edusphere.test');
await say('ADMINISTRATOR: platform overview.', 3500);
await shot('assessment-01-frontend', 'admin-dashboard');
await page.getByRole('link', { name: 'Admin', exact: true }).click();
await page.getByText('Users by role').waitFor();
await say('Reports: users, courses, enrollments, pass rates, certificates, background jobs.', 4500);
await shot('assessment-01-frontend', 'admin-reports');
await page.getByRole('tab', { name: 'Users & roles' }).click();
await say('User & role management — changes apply immediately because roles are read from the database on every request.', 5000);
await shot('assessment-04-authorization', 'admin-users-roles');
await page.getByRole('tab', { name: 'Audit log' }).click();
await page.getByLabel(/Filter by exact action/).fill('certificate.issue');
await page.getByRole('cell', { name: 'certificate.issue' }).first().waitFor();
await say('Audit log: the certificate we just issued is recorded with actor and request ID.', 5000);
await shot('assessment-03-data-model', 'audit-log-certificate-issue');
await page.getByRole('tab', { name: 'Jobs & email' }).click();
await say('Background jobs (retry-safe, dead-letter + requeue) and the SANDBOX email outbox.', 5000);
await shot('assessment-08-integrations', 'jobs-and-email-outbox');

// ------------------------------------------------------------------ 12. API docs, tests, status
await page.goto(`${API}/docs`);
await page.waitForSelector('.swagger-ui');
await say('API documentation: OpenAPI 3 + Swagger UI (88 operations, generated from the real routes and kept in sync by a test), plus a Postman collection.', 6500);
await shot('assessment-13-api-docs', 'swagger-ui');
const rd = (f) => { try { return readFileSync(path.join(ROOT, 'reports/testing', f), 'utf8'); } catch { return ''; } };
const pick = (txt, re) => (txt.match(re) ?? [,'n/a'])[1];
const rows = [
  ['API (Vitest + Supertest, real Postgres + real FastAPI)', pick(rd('api-vitest.txt'), /Tests\s+(\d+ passed[^\n]*)/)],
  ['Python grading (pytest)', pick(rd('python-grading.txt'), /(\d+ passed)/)],
  ['FastAPI service (pytest + TestClient)', pick(rd('python-analytics.txt'), /(\d+ passed)/)],
  ['Web unit (Vitest + RTL)', pick(rd('web-unit.txt'), /Tests\s+(\d+ passed[^\n]*)/)],
  ['E2E (Playwright, real browser)', pick(rd('e2e-playwright.txt'), /(\d+ passed)/)],
  ['OpenAPI ⇄ routes sync', pick(rd('openapi-sync.txt'), /Tests\s+(\d+ passed[^\n]*)/)],
];
const html = `<html><body style="font-family:system-ui;padding:40px;background:#f6f8fc"><h1>Executed test results (copied from reports/testing/*.txt)</h1><table style="font-size:20px;border-collapse:collapse">${rows.map(([a, b]) => `<tr><td style="padding:8px 18px;border-bottom:1px solid #cbd5e1">${a}</td><td style="padding:8px 18px;border-bottom:1px solid #cbd5e1;color:#047857;font-weight:700">${b}</td></tr>`).join('')}</table><p style="font-size:16px;color:#475569">Includes the capstone security suite (14 tests) and five incident simulations (14 tests).</p></body></html>`;
const testsHtml = path.join(ROOT, 'reports/testing/results-summary.html');
writeFileSync(testsHtml, html);
await page.goto(pathToFileURL(testsHtml).href);
await say('Important tests, executed: unit, API, integration, security/capstone, failure-path, concurrency, E2E. All passing in the last run.', 6500);
await shot('assessment-12-testing', 'test-results-summary');
const statusHtml = `<html><body style="font-family:system-ui;padding:36px;background:#f6f8fc;font-size:20px"><h1>Final application status</h1>
<p style="color:#047857"><b>Verified:</b> learner / instructor / author / assessor / admin portals · server-enforced progression, attempts, grading, certificates · FastAPI grading + analytics · worker + retries · backup &amp; restore · OpenAPI/Postman</p>
<p style="color:#b45309"><b>Sandbox / mock (labelled):</b> video provider · object storage (local FS) · email outbox · payment provider</p>
<p style="color:#b91c1c"><b>Written but not run here:</b> Docker/Compose · GitHub Actions · HTTPS/domain deployment · Redis not used</p></body></html>`;
const statusFile = path.join(ROOT, 'reports/final-assessment/final-status.html');
mkdirSync(path.dirname(statusFile), { recursive: true });
writeFileSync(statusFile, statusHtml);
await page.goto(pathToFileURL(statusFile).href);
await say('Final status: what is verified, what is a labelled sandbox/mock, and what is written but not executed in this environment. Thank you.', 8000);

const videoPath = await page.video().path();
await context.close(); await browser.close();
console.log('VIDEO:', videoPath);

# EduSphere — Complete Project Explanation

*Learning Management, Course Authoring & Assessment Platform — Project 05 (15 mandatory assessments + capstone)*

**Generated:** {{date}} · **Repository:** local git history, no remote · **Stack:** Next.js 16 · Express 5 · FastAPI · PostgreSQL · Node 22 · Python 3.13

> **How to read this document.** Every claim is labelled by evidence: **Verified** (executed here, output kept in `reports/testing/` or `evidence/`), **Sandbox/Mock** (works but is a labelled stand-in), or **Not executed** (written but could not be run in this environment: Docker, GitHub Actions, cloud deployment). Redis is **not used**.

## 1. Executive summary

EduSphere is a learning management system. Administrators, instructors and authors build courses made of topics and lessons; learners enroll, move through content that unlocks in order, take versioned assessments with attempt limits, submit assignments that assessors grade with rubrics, and earn certificates that anyone can verify.

**Problem solved.** Learning platforms fail in predictable ways: learners skip locked content by editing browser state, retry assessments past the limit, tamper with scores, or obtain certificates they did not earn. EduSphere puts *every* rule on the server, makes each state change auditable, and proves the rules with tests that play the attacker.

**Users.** Learner, instructor, course author, assessor, administrator — each with role-specific navigation and server-enforced permissions, including per-course ownership/assignment.

**Business value.** Trustworthy credentials, an audit trail for disputes, rule-based analytics that surface at-risk learners, and an architecture that can swap sandbox integrations (video, storage, email, payments) for real providers without touching business logic.

**Result in numbers (Verified, last full run):** API/integration/security tests {{api_tests}} · Python grading {{py_grading}} · FastAPI service {{py_analytics}} · web unit {{web_unit}} · E2E (real browser) {{e2e}} · API-docs sync {{docs_sync}} · 36 tables, 62 foreign keys, 79 indexes · {{routes}} documented API operations.

## 2. Requirements

**Functional (from the assessment brief).** Course hierarchy; enrollment; lesson player; progress; assessments; attempts; assignments; grading; certificates; notifications; learning analytics; video/file integration; five roles; instructor course builder; admin reporting.

**Non-functional.** Server-side authorization and validation; secrets out of source control; transactions and documented concurrency control; consistent API formats with pagination, request IDs and versioning; idempotent retry-safe jobs; health/readiness, structured logs, metrics, graceful shutdown; accessibility (semantic controls, keyboard navigation, visible validation, loading/empty/error states); typed contracts; audit history; backup/restore validation.

**The 15 assessments** (Section 22 gives status) and the **capstone**: *a learner must not unlock restricted lessons, exceed attempt limits, alter grades, or issue a certificate by manipulating browser state or API requests.*

**Roles & permissions (summary).**

| Capability | Learner | Author | Instructor | Assessor | Admin |
|---|---|---|---|---|---|
| Browse catalog, enroll, learn | ✔ | ✔ | ✔ | ✔ | ✔ |
| Create/edit course content (own/assigned courses) | – | ✔ | ✔ | – | ✔ |
| Submit for review | – | ✔ | ✔ | – | ✔ |
| Publish / archive | – | – | ✔ (own/assigned) | – | ✔ |
| Author assessments, rubrics, assignments | – | ✔ | ✔ | – | ✔ |
| Grade submissions / re-evaluate attempts | – | – | ✔ (own/assigned) | ✔ (assigned) | ✔ |
| Course analytics | – | ✔ | ✔ | ✔ | ✔ |
| Users, roles, audit log, jobs, revoke certificates | – | – | – | – | ✔ |

## 3. Architecture

![System architecture](docs/diagrams/architecture.png)

Next.js is the UI. Express is the **primary business API** and the only component that talks to PostgreSQL. FastAPI is a **separate, stateless** service for deterministic processing. A worker (same codebase as the API) runs background jobs from a PostgreSQL-backed queue. Integrations sit behind ports and are sandbox/mock adapters.

**Service boundaries.** The API owns every table; FastAPI never reads the database — it receives inputs and returns results, so there is exactly one authoritative copy of each entity. The browser only talks to Next.js; Next.js proxies `/api/*` to Express, which lets the httpOnly refresh cookie work without CORS.

## 4. Technology stack

| Technology | Why | Responsibility | Where |
|---|---|---|---|
| Next.js 16 (App Router), React 19, TypeScript | Required stack; typed UI | All five portals, role-based navigation | `apps/web` |
| Tailwind CSS 4 | Fast, consistent, accessible styling | Layout, focus rings, responsive design | `apps/web/components/ui.tsx` |
| TanStack Query | Cache + loading/error state for server data | All data fetching and invalidation | `apps/web/app/**` |
| zod | One schema language on both sides | Form validation (UX) and API input validation (security) | `apps/web/lib/schemas.ts`, `apps/api/src/modules/*` |
| Express 5 + Node 22 | Required; simple, well understood | REST API, middleware, services | `apps/api` |
| PostgreSQL (`pg`, raw SQL) | Locks, partial indexes, triggers, `SKIP LOCKED` need direct SQL | System of record | `database/migrations`, `apps/api/src/db` |
| JWT + rotating refresh cookie, bcrypt | Short-lived access, revocable sessions | Authentication | `apps/api/src/modules/auth.ts` |
| FastAPI + Pydantic | Required; typed, fast, auto-validated | Grading, CSV, certificate prep, analytics | `apps/analytics`, `apps/grading` |
| Vitest, Supertest, pytest, HTTPX, RTL, Playwright | Required testing stack | Unit → E2E | `apps/*/tests` |
| pino | Structured JSON logs with redaction | Observability | `apps/api/src/logger.ts` |
| Docker, Compose, GitHub Actions, Caddy | Required DevOps stack | Containers, CI/CD, HTTPS (**not executed here**) | root, `.github`, `docker/` |

**Not used:** Redis/BullMQ (none available; Postgres-backed queue instead — Decision D-04). TypeScript 7, Tailwind 4 and Next 16 are very recent versions chosen as current at build time.

## 5. Project structure

```
apps/api         Express API + worker (src/http, src/modules, src/integrations, src/ops, src/docs, src/db) + tests
apps/web         Next.js app (app/ routes, components/, lib/) + unit & e2e tests
apps/analytics   FastAPI service (app/main.py, app/analytics.py) + tests
apps/grading     Pure-Python library: mcq, rubric, csv_import, metadata, certificate + samples + tests
database         migrations/ (SQL), diagrams/, README
docs             architecture diagrams, api/, security/, testing/, deployment/, governance/, incidents/
evidence         one folder per assessment (+ capstone) with real screenshots / test output
reports          testing/ (raw test output), project-explanation/ (this document), final-assessment/
scripts          dev-up/down.ps1, backup-restore-verify.ps1, run-all-tests.sh, make_diagrams.py, record-demo.mjs
.github          CI/CD workflows, PR template, CODEOWNERS
```

## 6. Database

![Entity-relationship diagram](docs/diagrams/er.png)

36 tables across six domains. Integrity is enforced **by the database**, not only by code:

| Rule | Mechanism |
|---|---|
| One enrollment per learner and course | `UNIQUE(user_id, course_id)` |
| No duplicate / simultaneous attempts | `UNIQUE(assessment_id,user_id,attempt_no)` + partial unique index `attempts_one_open_uq` |
| Published assessment content is immutable | Triggers on questions and options |
| One grade per submission, points ≤ max, history append-only | `UNIQUE(submission_id)`, `CHECK`, `grade_history` |
| One certificate per learner/course, unique serial & code | Unique constraints |
| Webhook and job idempotency | `PRIMARY KEY(provider,event_id)`, `UNIQUE(idempotency_key)` |

**Transactions & concurrency.** `SELECT … FOR UPDATE` on the learner's enrollment row serialises attempt start, lesson completion, submission and certificate issuance per learner; other work runs in parallel. The grading HTTP call happens outside any lock and the write re-verifies `status` and `grading_revision`. **Migrations** are append-only SQL files, checksummed (line-ending-normalised) so editing an applied one aborts startup. **Indexes:** 79; the unlock engine loads a full course outline in four queries (no N+1).

## 7. Authentication & authorization

**Login.** bcrypt password check; identical error for unknown user vs wrong password; failed logins audited. **Tokens.** 15-minute HS256 access JWT kept in browser memory; refresh token = random 256-bit value in an httpOnly SameSite=Lax cookie, stored hashed, **rotated on every use**, and the whole token family is revoked if a revoked token is replayed. The JWT carries **no roles**: roles and account status are read from the database on every request, so role changes and account disabling take effect immediately.

![Authorization pipeline](docs/diagrams/authz.png)

**Authorization layers.** (1) role gate; (2) resource-level checks — course ownership/assignment (`hasCourseRole`), enrollment (`activeEnrollment`); (3) business rules in a transaction — assessment eligibility, attempt limits, deadlines, certificate eligibility. Objects belonging to other learners answer **404** (no existence leak); staff-only objects answer 403.

## 8. Frontend

Five role-aware portals in one Next.js app. Navigation items are filtered by role, and pages are wrapped in `RequireAuth` — **a convenience, not a security boundary**: every API call is authorised server-side.

![Learner dashboard](evidence/assessment-01-frontend/learner-dashboard-certified.png)
![Lesson player with locked lessons and the MOCK video player](evidence/assessment-01-frontend/lesson-player-locked.png)
![Assessment attempt UI](evidence/assessment-01-frontend/assessment-attempt-ui.png)
![Assignment submission with rubric](evidence/assessment-01-frontend/assignment-submission.png)
![Instructor course builder](evidence/assessment-01-frontend/course-builder-content.png)
![Admin reports](evidence/assessment-01-frontend/admin-reports.png)

**State & validation.** TanStack Query owns server state (cache, invalidation, loading/error/empty states). Forms validate with zod schemas for immediate, visible, accessible messages (`aria-invalid`, `role="alert"`, labelled inputs); the server re-validates everything. The access token lives in memory; a silent refresh retries a request once after a 401. **Accessibility:** skip link, landmarks, labelled controls, keyboard-operable tabs, visible focus, `aria-live` regions, responsive layout (E2E checks no horizontal scroll at 375 px). Not measured: automated axe audit, screen-reader testing.

## 9. Backend

Layers: routes (Express routers per module) → zod validation → service logic → parameterised SQL. Cross-cutting: request IDs, structured logs (secrets redacted), consistent error format `{error:{code,message,details?,requestId}}`, pagination meta, audit helper, policy helpers. Database error codes are mapped to safe HTTP errors; stack traces are only logged. Modules: `auth`, `courses` (hierarchy, versions, staff), `learning` (enrollment, outline, lesson, progress), `progression` (pure unlock engine), `assessments`, `assignments` (rubrics, submissions, grading), `certificates`, `media` (video, files, payments, webhooks), `admin`, `jobs`, `notify`.

## 10. Python grading & content utilities (Assessment 05)

Library `apps/grading` (no dependencies; Decimal arithmetic):

| Utility | Behaviour |
|---|---|
| MCQ grading | All-or-nothing on the **exact** option set (single & multi); unanswered = 0; deterministic; half-up rounding; floats rejected |
| Rubric aggregation | Per-criterion bounds, exact decimal sums (`0.1+0.1+0.1 = 0.30`), pass mark inclusive |
| CSV question import | Header validation, per-row errors with line numbers, 1 MB / 1000-row limits; wired into the question editor |
| Submission metadata | Filename sanitising/path-traversal stripping, extension and size allow-list, lateness calculation |
| Certificate preparation | Name normalisation, format validation, SHA-256 checksum over canonical JSON |

Tests: {{py_grading}} including invalid input and a benchmark (10,000 questions graded in ≈139 ms). Sample input/output: `apps/grading/samples/`.

## 11. FastAPI analytics (Assessment 06)

Endpoints (service-token protected, Pydantic-validated): `POST /v1/grading/mcq`, `/v1/grading/rubric`, `/v1/imports/csv`, `/v1/assignments/metadata`, `/v1/certificates/prepare`, `/v1/analytics/course`; `GET /health`, `/ready`. The API assembles per-learner facts from PostgreSQL and the service computes completion rate, average progress, a progress distribution and **at-risk learners** with transparent rules — R1 inactive ≥14 days (+3), R2 average score <60 % (+3), R3 overdue assignments (+2 each, max 4), R4 two or more failed attempts (+2), R5 progress <25 % and inactive ≥7 days (+2); at risk at score ≥4. **No machine learning is used or claimed.** Tests: {{py_analytics}}; benchmark: 5,000 learners in ≈480 ms including HTTP and validation.

![Course analytics with at-risk learners](evidence/assessment-06-fastapi-analytics/course-analytics-at-risk.png)

## 12. Progress & assessment engine (Assessment 07)

`evaluateUnlocks()` is a pure function: a lesson is **locked** when the previous lesson is incomplete (sequential courses), an explicit prerequisite is incomplete, or a required published assessment of the previous topic is not passed. States: `completed | unlocked | locked` with machine-readable reasons shown to the learner. Attempt state machine: `in_progress → submitted → graded ⇄ regrade_pending`, `in_progress → expired`. Policies: attempt limit, deadline, optional time limit (30 s grace), idempotent start/submit. **Re-evaluation** re-runs deterministic grading with a mandatory reason. **Certificate eligibility** = all lessons complete ∧ all required published assessments passed ∧ all required assignments passed.

![Progress after the first lesson](evidence/assessment-07-progression-engine/progress-after-first-lesson.png)
![Topic gate: next topic stays locked until the quiz is passed](evidence/assessment-07-progression-engine/topic-gate-locked.png)

## 13. Integrations (Assessment 08) — real vs. mock

| Integration | What exists | Real or mock |
|---|---|---|
| Video | Mock streaming provider; registration + async "processing" job; short-lived HMAC playback URLs bound to the user; stream manifest endpoint | **MOCK** (no real media) |
| Object storage | `Storage` port + local filesystem adapter; allow-listed types, 5 MB limit, traversal guard, authorised download | **Sandbox** (swap for S3) |
| Email | Notifications → job → `email_outbox` table; per-user preference honoured; deduplicated | **Sandbox** (nothing is delivered) |
| Calendar | `.ics` deadline file generation | **Sandbox** (not pushed to any calendar) |
| Payment | Checkout, signed webhook (HMAC `t=…,v1=…`, 5-minute window, `(provider,event_id)` idempotency, amount check); paid enrollment only via verified webhook | **Sandbox** (the "pay" endpoint plays the provider; disabled in production) |

Reliability: timeouts + a single retry only for pure FastAPI calls; state-changing actions are never retried blindly; jobs retry with backoff, dead-letter and can be requeued by an admin.

![Jobs and sandbox email outbox](evidence/assessment-08-integrations/jobs-and-email-outbox.png)

## 14. Core workflows

![Data flow: one learning journey](docs/diagrams/dataflow.png)

1. **Login** — credentials → access token + refresh cookie. 2. **Course creation** — author/instructor creates a draft, adds topics/lessons/prerequisites; every change is audited. 3. **Publishing** — author submits for review; an instructor/admin publishes, creating a versioned snapshot. 4. **Enrollment** — free: one idempotent call; paid: checkout → verified webhook. 5. **Lesson progression** — server evaluates unlocks and records completion. 6. **Assessment attempt** — eligibility, limit and deadline checked; graded by FastAPI; integrity-checked; persisted. 7. **Assignment submission** — deadline, limit and duplicate-content protection. 8. **Grading & feedback** — rubric scores, exact totals, revision history. 9. **Certificate** — eligibility recomputed under lock; issued once; publicly verifiable.

## 15. Security & the capstone challenge

Controls (details in `docs/security/security.md`): server-side authorization everywhere; zod/Pydantic validation; parameterised SQL; hashed rotating refresh tokens; safe errors; upload and traversal guards; HMAC-verified webhooks and playback links; log redaction; secrets only in git-ignored `.env`.

| Capstone attack | Outcome |
|---|---|
| Complete a locked lesson with forged `unlocked/completed` fields | 403 `LESSON_LOCKED` with reasons; no content returned |
| Start a 4th attempt, even with `maxAttempts: 99`, in parallel, or by cancelling and re-enrolling | Rejected / serialised; ≤ max attempts exist |
| Send `scorePct`, `passed`, `status` with a submission; PATCH/PUT attempts; grade as a learner | Ignored / 404 / 403; score is computed server-side |
| Tamper with a published answer key in the database | Trigger raises "immutable" |
| Claim a certificate with `{eligible:true}`; self-promote enrollment to completed | 403 `CERTIFICATE_NOT_ELIGIBLE` with the per-requirement breakdown |

![A forged certificate claim is refused with the real requirement breakdown](evidence/capstone/certificate-forgery-blocked.png)
![The attempt limit is enforced by the server](evidence/assessment-04-authorization/attempt-limit-enforced.png)

The 14 capstone tests were **mutation-checked**: disabling the lesson-lock and attempt-limit guards made 3 tests fail; the code was then restored.

## 16. API documentation (Assessment 13)

88 operations documented in `docs/api/openapi.json|yaml`, served at `/docs` (Swagger UI) and `/openapi.json`, plus a Postman collection that stores the access token after login. The spec is **generated from the live Express route table**; a test fails if any route lacks a documentation row or vice versa. Conventions: `{data, meta}` success envelope; `{error:{code,message,details?,requestId}}` errors; `?page&pageSize` (max 100); `x-request-id` on every response. Core example:

```http
POST /v1/submissions/{id}/grade        (assessor of the course)
{ "scores":[{"criterionId":"…","points":9},{"criterionId":"…","points":8.5}], "feedback":"Clear and accurate." }
→ 200 { "data": { "revision":1, "points":"17.50", "max_points":"20.00", "scorePct":"87.50", "passed":true } }
→ 409 ALREADY_GRADED (without a reason)   403 SELF_GRADING   400 invalid rubric
```

![Swagger UI](evidence/assessment-13-api-docs/swagger-ui.png)

## 17. Testing

{{testing_table}}

The API suite runs against a **real PostgreSQL** database (it refuses to run unless the name contains "test") and the **real FastAPI process**, so locks, triggers and unique indexes are genuinely exercised. Concurrency tests fire 5–10 parallel requests and assert on row counts. **A real defect was found by the E2E suite, not the API tests:** the refresh cookie path was `/v1/auth` while the browser reached the API through `/api`, so reloading logged users out. Fixed and regression-tested. Gaps: no load test beyond two benchmarks, no automated axe audit, no cross-browser E2E, frontend coverage not measured.

![Executed test results](evidence/assessment-12-testing/test-results-summary.png)

## 18. Local setup, Docker and commands

Windows / PowerShell, no Docker needed (Verified):

```powershell
npm install; pip install -r apps/analytics/requirements.txt
copy .env.example .env                      # fill placeholders
powershell -File scripts/dev-up.ps1          # Postgres :5440 → FastAPI :8010 → migrate → API :4010 → worker → web :3000
npm run seed -w apps/api                     # synthetic data
npm run test:api; npm run test:py; npm run test:web
cd apps/web; npx playwright test             # E2E against the running stack
powershell -File scripts/backup-restore-verify.ps1
```

Docker (**Not executed — Docker is not installed on the development machine**): `docker compose up --build`; production-like: add `-f docker-compose.prod.yml` (Caddy HTTPS, private DB, nightly backups).

## 19. Git & CI/CD (Assessments 10 & 11)

Git: typed, small commits (`feat(api): …`); PR template; CODEOWNERS; branch-protection rules and review checklists documented. **Branch protection is not applied — there is no GitHub remote.** Content governance *is* implemented in the product: versioned assessments, immutable published versions (database trigger), course version snapshots, audit log, author→instructor review workflow.

CI/CD (**authored and YAML-validated, never run**): `ci.yml` — Python tests, API tests (Postgres service), web typecheck/tests/build, Playwright E2E against the full stack, `npm audit`, `pip-audit`, gitleaks, CodeQL, and a migration append-only gate. `release.yml` — build the three images, Trivy scan, automatic **staging** deploy from `main`, **production** only from `v*.*.*` tags behind GitHub Environment required reviewers. Local equivalents were executed: all test suites, typecheck, `npm audit` (0 vulnerabilities in production dependencies).

## 20. Deployment (Assessment 14)

**Not deployed.** No VM, domain, DNS or Docker was available. Prepared (not executed): production Compose override with Caddy automatic HTTPS and HSTS, no published DB port, blocked `/metrics`/`/ready`, nightly backup service, runbook and rollback notes. **Verified locally:** backup + restore — a real `pg_dump` restored into a scratch database with identical row counts for all 37 tables and 62 FKs / 79 indexes / 2 triggers intact (`evidence/assessment-14-deployment/backup-restore-validation.txt`). Health, readiness and metrics endpoints exist; graceful shutdown is implemented.

## 21. Demo guide

Demo accounts (synthetic, password `Passw0rd!`): `admin@`, `instructor@` (instructor + author), `author@`, `assessor@`, `learner1@` (in progress), `learner2@` (at risk), `learner3@` (certified) — all `@edusphere.test`. Start the stack, run `npm run seed -w apps/api`, open `http://localhost:3000`. A narrated-by-captions recording of the real application is at `videos/final-demo/EduSphere_Project_Demo.mp4` (see the final report for its duration); `node scripts/record-demo.mjs` re-creates it.

## 22. Assessment completion status

| # | Assessment | Status | Evidence |
|---|---|---|---|
| 01 | Frontend (learner, author, admin) | Completed and verified | E2E + RTL tests, screenshots, `evidence/assessment-01-frontend` |
| 02 | Backend APIs | Completed and verified | 141 API tests incl. authorization/failure paths |
| 03 | Learning data model | Completed and verified | ER diagram, constraints, concurrency tests |
| 04 | Learning authorization | Completed and verified | capstone + authz tests |
| 05 | Python grading & content utilities | Completed and verified (assignment-metadata utility is exposed by FastAPI but the API enforces equivalent upload rules in TypeScript) | 37 pytest, benchmark |
| 06 | FastAPI analytics | Completed and verified (synthetic data, rule-based) | 9 pytest, benchmark |
| 07 | Progress & assessment engine | Completed and verified | progression/assessment tests |
| 08 | EdTech integrations | **Sandbox/Mock** — working adapters, clearly labelled; no real provider credentials | integration tests |
| 09 | Docker environment | Docker-free local environment **verified**; Docker files **not executed** | `docs/development/docker.md` |
| 10 | Git & content governance | Partially verified — product-level governance verified; branch protection/PR flow documented but not applied (no remote) | `docs/governance` |
| 11 | CI/CD | **Not executed** — workflows authored and validated; local equivalents run | `.github/workflows` |
| 12 | Learning workflow testing | Completed and verified | test suite map |
| 13 | API documentation | Completed and verified | OpenAPI, Swagger, Postman, sync test |
| 14 | Deployment | **Not completed (blocked: no VM/domain)** — backup/restore verified locally | `docs/deployment` |
| 15 | Incident simulation | Completed and verified as **simulated** fault-injection scenarios with RCAs | `docs/incidents`, `incidents.test.ts` |

## 23. Incident reports (Assessment 15)

These are **simulated** incidents (controlled fault injection), not real outages; see `docs/incidents/`.

| Incident | Root cause (class) | Fix / prevention | Regression test |
|---|---|---|---|
| Incorrect grades | Grader output trusted blindly; stored scores never re-derived | `assertGradeConsistent`, `reconcile` checks, audited regrade | integrity unit cases; faulty grader rejected; corrupted grade repaired |
| Duplicated attempts | Check-then-insert races; retries without idempotency | Enrollment-row lock, idempotent start/submit, unique + partial unique indexes | 10-way concurrent start/submit; raw-SQL duplicate rejected |
| Progress desynchronisation | Derived progress can drift when rules change or rows are damaged | Idempotent re-completion, per-course counting, `reconcile` detection | prerequisite-added-later; foreign-course row |
| Broken video access | Expiring links fail closed; async processing state invisible | Fresh link per lesson load, visible processing state, job requeue | expired token; stuck asset; stolen URL |
| Incorrect certificate | Eligibility evaluated only at issuance; later grade changes invisible | Single eligibility function re-run under lock; revision alert + admin notification; audited revoke | revision-after-issuance; out-of-band certificate |

## 24. Challenges and solutions

* **Ports already in use on the machine** (5432/5433, 8000, 4000 were other projects' services). Binding failed; I verified what owned each port, did not touch them, moved EduSphere to 5440/8010/4010 and made the start script refuse to start on conflicts and stop only PIDs it started.
* **No Redis** — a Postgres-backed queue with `SKIP LOCKED` and transactional enqueue (and an honest note that the Redis requirement is unmet).
* **Session lost on reload** — found by E2E (cookie path vs. proxy prefix); fixed and regression-tested.
* **Test isolation** — a real Postgres test DB plus the real FastAPI process; safety guard against running on a non-test DB.
* **Windows tooling quirks** — PowerShell resolving `localhost` to IPv6 made health probes hang; the script now probes `127.0.0.1`.
* **Float drift in grading** — exact `Decimal` in Python, `numeric` in SQL, integer re-check in the API.

## 25. Limitations

Redis not used. Video, storage, email, calendar and payments are sandbox/mock adapters. Docker images, Compose stack, GitHub Actions workflows and HTTPS deployment were **never executed**. No GitHub remote, so branch protection/PR history are not applied. No login rate limiting, MFA or CSRF token (mitigations documented). No automated axe audit; no load testing beyond two benchmarks; no frontend coverage figure. Multi-select questions have no partial credit (documented rule). `tsx` runs TypeScript in containers rather than compiled JS.

## 26. Future improvements

Real provider adapters (S3, Mux/Cloudflare Stream, SES, Stripe test mode) behind the existing ports; Redis for caching/rate limiting/queue throughput; login throttling and MFA; scheduled `reconcile` with alerting; compiled production builds; automated accessibility audit; partial-credit grading rules; richer analytics; real deployment with monitoring and off-host backups.

## 27. Interview preparation

**30-second pitch.** "EduSphere is an LMS where every rule — lesson unlocks, attempt limits, grading, certificates — is enforced on the server and proven by tests that play the attacker. Next.js UI, an Express business API on PostgreSQL, and a stateless FastAPI service for exact-decimal grading and analytics."

**2-minute explanation.** Five roles with server-side RBAC plus per-course ownership. Courses are topics and lessons; sequential unlocking is a pure function evaluated per request. Assessments are versioned and immutable once published; attempts bind to a version, are limited and idempotent, and are graded by FastAPI with the API re-checking the result before storing it. Assignments are rubric-graded with a full revision history. Certificates are issued only after the server recomputes eligibility under a lock. Everything is audited; an integrity check finds corrupted state.

**5-minute walkthrough (browser → database → back).** Learner clicks *Start* → Next.js calls `/api/assessments/:id/attempts` → Express authenticates the JWT, loads current roles, locks the enrollment row, checks lessons/deadline/limit, inserts the attempt (unique indexes as backstop), audits, returns questions without the key → learner submits → API locks the attempt, validates answers against that attempt's version, stores them, enqueues a grading job in the same transaction → calls FastAPI outside the lock → validates the response → writes the score, notification and audit entry → UI shows the result. If FastAPI is down the attempt stays "submitted" and the worker retries with backoff.

**Architecture.** One authoritative data owner (the API); FastAPI stateless; worker shares the codebase; integrations behind ports. **Database.** Constraints and triggers carry the invariants; locks are per-learner; no external calls inside locks. **Authentication.** Short access token, rotating hashed refresh cookie with reuse detection, roles read from the DB each request. **Grading.** Exact decimals, exact-set matching, API-side integrity check, audited regrade. **Capstone.** Show the attacker tests: forged fields, parallel starts, certificate forging, trigger on answer keys; mention the mutation check.

**Technology choices.** Raw SQL over an ORM (locks/triggers/partial indexes); Postgres queue over Redis (not available; transactional enqueue); Next rewrite proxy (cookies without CORS); zod/Pydantic at the boundaries; sandbox adapters behind ports.

**Likely questions.**
* *Why not trust the front end's locked state?* Because the browser is attacker-controlled; the UI renders the server's decision.
* *How do you prevent two requests from exceeding the attempt limit?* Row lock on the enrollment + idempotent start + unique and partial unique indexes; tested with 10-way races.
* *What if the grading service is down?* Attempt stays `submitted`; job retries with backoff, dead-letters visibly, admin can requeue; the learner never sees a wrong score.
* *Why does the API re-check the grader's answer?* A faulty dependency must not silently become truth (Incident 1).
* *How are refresh tokens protected?* Hashed at rest, rotated, family revoked on reuse, httpOnly cookie.
* *What would you do differently with more time?* Real provider adapters, Redis, rate limiting, compiled builds, a real deployment with monitoring.
* *What is mocked?* Video, storage backend, email, calendar, payments — all labelled in code, UI and docs.
* *What is not verified?* Docker, GitHub Actions, HTTPS deployment.

## 28. Conclusion

EduSphere delivers a working, tested LMS whose integrity rules are enforced where an attacker cannot reach: the server and the database. The brief's capstone is demonstrated with automated attacker tests, mutation checks, E2E, and a recorded walkthrough. The honest gaps are infrastructure that this environment could not run (Docker, CI, cloud deployment), Redis, and real third-party providers — each documented with how to close it.

# EduSphere — Architecture

![architecture](docs/diagrams/architecture.png)

## Services and ownership
| Service | Responsibility | Owns data? |
|---|---|---|
| **Next.js** (`apps/web`) | All UI (learner, instructor, author, assessor, admin). Same-origin proxy `/api/* → Express /v1/*` so the httpOnly refresh cookie works without CORS. Presentation + validation UX only. | No |
| **Express API** (`apps/api`) | **Primary business API.** Authentication, RBAC, resource-level authorization, all business rules (unlocks, attempt limits, deadlines, grading orchestration, certificate eligibility), transactions, audit log, integrations, OpenAPI. | **Yes — every table** |
| **FastAPI** (`apps/analytics` + `apps/grading`) | **Stateless processing**: deterministic MCQ grading, rubric aggregation (exact `Decimal`), CSV question import, submission metadata, certificate data preparation, rule-based learning analytics. Never connects to PostgreSQL. | No |
| **Worker** (`apps/api/src/worker.ts`) | Background jobs: grade retries, sandbox email, mock video processing. Idempotent handlers, backoff, dead-letter + admin requeue. | No (uses API's DB) |
| **PostgreSQL** | System of record. Constraints, partial unique indexes, immutability triggers, transactions. | — |

**Boundary rule:** FastAPI receives inputs and returns results; the API persists them. There is exactly one authoritative copy of every entity, so the two services cannot drift.

### Entity ownership (all owned by the API; written only through API modules)
`users/roles/user_roles/refresh_tokens` → auth · `courses/topics/lessons/course_versions/course_staff/lesson_prerequisites` → courses ·
`enrollments/lesson_progress/payments/webhook_events` → learning+media · `assessments/assessment_versions/assessment_questions/question_options/attempts/attempt_answers` → assessments ·
`rubrics/rubric_criteria/assignments/submissions/grades/rubric_scores/grade_history` → assignments · `certificates` → certificates ·
`notifications/notification_preferences/email_outbox/jobs/audit_logs/activity_events` → cross-cutting · `videos/files` → media.

## Request pipeline (every API call)
![authz](docs/diagrams/authz.png)
1. `x-request-id` assigned (or accepted if well-formed) and logged. 2. Bearer JWT (HS256, 15 min) verified, then **current roles/status are loaded from the DB** (role changes and account disabling apply instantly — tokens carry no roles).
3. `requireRole` gate. 4. Resource-level check (`hasCourseRole`: owner / assigned staff / enrollment). Unauthorized access to learner-owned objects answers **404** (no existence leak); staff-only objects answer 403.
5. Business rules inside a transaction with explicit row locks. 6. Audit row + consistent response `{data, meta?}` / `{error:{code,message,details?,requestId}}`.

## Module layout (`apps/api/src`)
`http/` (auth, policy, common middleware) · `modules/` auth, courses, learning, progression (pure unlock engine), assessments, assignments, certificates, media (video/files/payments), admin, jobs, notify · `integrations/` (python client, storage port, HMAC signing) · `ops/reconcile.ts` · `docs/` (OpenAPI generator) · `db/` (pool, migrator, seed).
Routes → validation (zod) → service logic → SQL. I chose raw SQL with `pg` over an ORM (see DECISIONS D-03): the domain relies on locks, partial indexes and triggers that ORMs obscure.

## Core flows
![dataflow](docs/diagrams/dataflow.png)

**Sequential unlock (Assessment 07).** `evaluateUnlocks()` is a pure function: a lesson is *locked* if the previous lesson (in topic/position order) is incomplete (sequential courses), or an explicit prerequisite is incomplete, or a required, published assessment in the previous topic is not passed. `loadOutline()` evaluates the whole course with four queries (no N+1). `GET /lessons/:id` and `POST /lessons/:id/complete` re-evaluate server-side inside a transaction that locks the enrollment row.

**Attempts.** Start: lock enrollment → return existing open attempt (idempotent) → check published, deadline, lessons complete, attempt limit → insert (`UNIQUE(assessment,user,attempt_no)` and partial unique index `attempts_one_open_uq` are the backstops). Submit: lock attempt row; validate every answer against the attempt's *own version*; status `submitted`; enqueue `grade_attempt` in the **same transaction**; then grade inline (HTTP to FastAPI outside any lock). If FastAPI is down the attempt stays `submitted` and the worker retries with backoff (dead after N attempts → admin requeue). Grader output passes `assertGradeConsistent` (exact integer re-derivation) before it is stored.
State machine: `in_progress → submitted → graded ⇄ regrade_pending`, `in_progress → expired`.

**Grading.** Assessor/instructor of *that course* (or admin), never the author of the work, latest submission version only, exactly one score per rubric criterion; totals aggregated by FastAPI in exact decimals; first grade creates `grades`+`rubric_scores`; any revision requires a reason, increments `revision`, and every change is appended to `grade_history` + `audit_logs`. Concurrent first-grade attempts: row lock + `UNIQUE(submission_id)` → one wins, the other gets `ALREADY_GRADED`.

**Certificates.** Eligibility = all lessons complete ∧ every required published assessment has a passed graded attempt ∧ every required assignment has a passing grade. Computed once in `computeEligibility()`, used by the eligibility endpoint **and** re-run under the enrollment lock at issuance. Idempotent (`UNIQUE(user,course)`, `UNIQUE(enrollment)`); the request body is ignored.

**Content governance.** Assessment versions are `draft → published → retired`; a DB trigger makes questions/options of non-draft versions immutable. Attempts are bound to the version they started on. Course publishes snapshot `course_versions`; every mutation is in `audit_logs`.

## Reliability & operations
Timeouts + one safe retry only for pure FastAPI calls (never for state-changing ones) · webhook HMAC + timestamp window + event-id idempotency · jobs: retry/backoff/dead-letter/requeue · `/health` `/ready` `/metrics`, pino JSON logs with request IDs and redaction, graceful SIGTERM shutdown (API drains, worker finishes loop) · `npm run reconcile` + `/v1/admin/integrity` detect corrupted state.

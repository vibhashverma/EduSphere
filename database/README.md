# Database (Assessment 03)

PostgreSQL is the system of record; **only the Express API connects to it**. Schema: [`migrations/001_core_schema.sql`](migrations/001_core_schema.sql) — **36 tables, 62 foreign keys, 79 indexes, 2 triggers**.
ER diagram: [`../docs/diagrams/er.png`](../docs/diagrams/er.png) (generated from the live schema by `python scripts/make_diagrams.py`); full-column Mermaid: [`diagrams/er.mmd`](diagrams/er.mmd).

## Migration strategy
Plain SQL, append-only, applied in filename order by `apps/api/src/db/migrate.ts`; each file runs in a transaction, its SHA-256 (line-ending-normalised) is stored in `schema_migrations`, and a changed applied file aborts startup. New schema = new file (`002_…`). Review rules: [`docs/governance/migration-review.md`](../docs/governance/migration-review.md). Seed data: `apps/api/src/db/seed.ts` (synthetic, built through the real API).

## Domain → tables
| Domain | Tables |
|---|---|
| Identity & access | `users`, `roles`, `user_roles`, `refresh_tokens`, `course_staff` |
| Course hierarchy | `courses`, `course_versions`, `topics`, `lessons`, `lesson_prerequisites`, `videos`, `files` |
| Enrollment & progress | `enrollments`, `lesson_progress`, `payments`, `webhook_events` |
| Assessments (versioned) | `assessments`, `assessment_versions`, `assessment_questions`, `question_options`, `attempts`, `attempt_answers` |
| Assignments & grading | `rubrics`, `rubric_criteria`, `assignments`, `submissions`, `grades`, `rubric_scores`, `grade_history` |
| Outcomes & ops | `certificates`, `notifications`, `notification_preferences`, `email_outbox`, `audit_logs`, `activity_events`, `jobs` |

## Integrity rules enforced **in the database**
| Rule | Mechanism |
|---|---|
| One enrollment per learner+course | `UNIQUE(user_id, course_id)` |
| One progress row per lesson per enrollment; completed ⇔ has timestamp | `UNIQUE(enrollment_id, lesson_id)`, `CHECK ((status='completed') = (completed_at IS NOT NULL))` |
| No duplicate attempts / at most one open attempt | `UNIQUE(assessment_id, user_id, attempt_no)`, partial unique `attempts_one_open_uq … WHERE status='in_progress'` |
| Attempt states valid | `CHECK status IN ('in_progress','submitted','graded','regrade_pending','expired')` |
| Published assessment content immutable | `guard_published_version()` triggers on `assessment_questions`, `question_options` |
| One grade per submission; points ≤ max | `UNIQUE(submission_id)`, `CHECK (points <= max_points)`; all revisions appended to `grade_history` |
| One certificate per learner+course/enrollment; unique serial & verification code | `UNIQUE(user_id,course_id)`, `UNIQUE(enrollment_id)`, `UNIQUE(serial)`, `UNIQUE(verification_code)` |
| No self-referencing prerequisites | `CHECK (lesson_id <> prerequisite_lesson_id)` (cycles rejected in the API with DFS) |
| One pending payment per learner+course; webhook idempotency | partial unique `payments_one_pending_uq`, PK `(provider, event_id)` |
| Valid ranges / enums | `CHECK`s on prices, points, percentages, statuses, lengths |
| Idempotent jobs / notifications | `UNIQUE(idempotency_key)`, `UNIQUE(dedupe_key)` |

## Concurrency decisions (also in DECISIONS D-08/D-09)
- **Per-learner serialisation** via `SELECT … FOR UPDATE` on the `enrollments` row for attempt start, lesson completion, submissions and certificate issuance. Cross-learner operations do not contend.
- **Row locks on the object being mutated** for submit (`attempts`), grade (`submissions`), version publish (`assessment_versions`), refresh rotation (`refresh_tokens`).
- **No external calls inside locks** (grading HTTP happens before the short write transaction, which re-verifies `status` + `grading_revision`).
- `READ COMMITTED` everywhere; correctness comes from locks + constraints rather than serializable retries.
- Jobs are claimed with `FOR UPDATE SKIP LOCKED`; stale `running` jobs (>5 min) are reclaimed.

## Indexes
Every FK used in a join/filter has an index (79 total): e.g. `lessons(topic_id, position)`, `attempts(user_id)`, `attempts(status)`, `submissions(status, submitted_at)` (grading queue), `activity_events(user_id, course_id, created_at DESC)` (analytics recency), `audit_logs(created_at DESC)`, partial `jobs(run_at) WHERE status='queued'`. The unlock engine loads a whole course outline with **four queries** (no N+1). I have **not** claimed performance numbers beyond the two benchmarks in `docs/testing`; no large-volume load test was run.

## Audit & history
`audit_logs(actor_id, action, entity_type, entity_id, details jsonb, request_id)` for every state-changing action; `course_versions` snapshots; `grade_history`; assessment versions; `activity_events` for analytics.

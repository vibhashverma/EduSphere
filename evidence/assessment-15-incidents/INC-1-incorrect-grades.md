# INC-1 — Incorrect grades (simulated)

**Scenario.** (a) The grading dependency starts returning inflated scores (100 % regardless of answers). (b) A stored attempt score is corrupted (55 % shown for a 100 % attempt). (c) An assignment grade's `passed` flag disagrees with its points.

**Impact if unchecked.** Learners pass/fail wrongly → wrong unlocks (next topic gated on a passed assessment) and wrong certificates.

**Reproduction.** `incidents.test.ts › INCIDENT 1 …` — (a) a stub grader wraps the real one and rewrites its answer to `100.00/passed`; (b)/(c) direct `UPDATE`s simulate corruption.

**Evidence captured (test output).** (a) submit returns `status:"submitted"` (not graded); `jobs.last_error` = `grader response failed integrity check: …`; `attempts.passed IS NULL`. (b) `reconcile` returns `graded_attempt_score_mismatch` with the offending `attempt_id`, stored vs. recomputed `sum_points`. (c) `grade_pct_mismatch`.

**Root cause (of the simulated class).** The API originally trusted whatever the processing service returned, and nothing periodically re-derived stored scores — so one faulty component (or a manual DB edit) silently became truth.

**Fix.**
1. `assertGradeConsistent()` (`apps/api/src/modules/assessments.ts`) re-derives per-question points (0 or full), totals and the half-up percentage with integer arithmetic and rejects mismatches **before** any write; the job fails → retries → dead-letters visibly.
2. `reconcile` checks (`apps/api/src/ops/reconcile.ts`) re-compute stored attempt/assignment scores from first principles.
3. Recovery: `POST /v1/attempts/{id}/regrade {reason}` (assessor/instructor/admin) re-runs the deterministic grading; the request is audited.

**Regression tests.** `integrity check unit cases`, `faulty grading dependency … rejected`, `corrupted stored grade … repaired by regrade`, `corrupted assignment grade percentage is detected`.

**Prevention / recurrence.** Exact `Decimal` + integer re-check (no float drift; floats are rejected at the Python boundary); published answer keys immutable by DB trigger; every grade event in `audit_logs`/`grade_history`; run `reconcile` in a scheduled job/alert (recommended in the deployment guide).

**Limits.** The integrity check detects *inconsistent* grader output, not a grader that is consistently wrong for the right structure (e.g. marks correct answers as incorrect with consistent totals). That class is covered by the Python unit tests (37) and the key being immutable and reviewable.

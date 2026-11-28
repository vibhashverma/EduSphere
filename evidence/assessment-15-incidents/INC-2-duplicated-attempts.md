# INC-2 — Duplicated attempts (simulated)

**Scenario.** A flaky network makes the browser retry; a double-click fires `start` and `submit` ten times concurrently; separately an admin lowers an assessment's attempt limit after learners already used attempts; separately the Python service is down so submitted attempts are never graded.

**Impact if unchecked.** Extra attempts consumed or granted, double notifications, double grading, "stuck" attempts that learners can't see a result for.

**Reproduction.** `incidents.test.ts › INCIDENT 2 …` — 10 parallel `POST /attempts` and 10 parallel `POST /submit`; raw SQL attempts to insert a second open attempt / duplicate attempt number; `PATCH maxAttempts=1` after two attempts; an attempt forced to `submitted` 10 minutes ago.

**Evidence.** Parallel starts all return the **same** `attemptId`; exactly 1 `attempts` row and 1 `grade_attempt` job; raw inserts fail with `attempts_one_open_uq` / `duplicate key`; `reconcile` reports `attempts_over_limit` after the limit change and `attempts_stuck_ungraded` for the stuck attempt, and clears it after the worker drains the queue.

**Root cause (class).** Check-then-insert races: two requests both read "0 attempts used" before either inserts. Retries without idempotency turn into duplicate side effects.

**Fix / controls (defence in depth).**
1. `SELECT … FOR UPDATE` on the learner's enrollment row serialises start/submit/lesson-complete per learner+course.
2. Start is idempotent: an open attempt is returned instead of creating another (no attempt burned by retries).
3. Submit is idempotent: a non-`in_progress` attempt returns its current state and **cannot be overwritten**; the grading job has idempotency key `grade:{attempt}:{revision}`; the write re-checks `status` + `grading_revision`.
4. Database backstops: `UNIQUE(assessment_id,user_id,attempt_no)` and the partial unique index `attempts_one_open_uq`.

**Regression tests.** `duplicate start requests…`, `concurrent start requests (race)…`, `concurrent duplicate submissions grade exactly once`, `capstone › limit is enforced for sequential, parallel and cancel-then-retry patterns`, INC-2 tests above.

**Recovery.** Limit lowered after use → no data change needed (new attempts blocked; existing history kept) and the finding is informational. Stuck grading → fix the dependency, `POST /v1/admin/jobs/{id}/retry` for dead jobs; the learner sees "grading in progress", never a wrong score.

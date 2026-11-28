# INC-3 — Progress desynchronisation (simulated)

**Scenario.** (a) A restore/bug loses one `lesson_progress` row while a later lesson stays completed; an instructor then adds an explicit prerequisite on a lesson learners already completed. (b) A progress row points at a lesson of a *different* course and an enrollment is marked `completed` with no certificate.

**Impact if unchecked.** Dashboard % and unlock state disagree; learners can appear to have skipped required content; "completed" enrollments without certificates confuse support.

**Reproduction.** `incidents.test.ts › INCIDENT 3 …` (row deleted with SQL; prerequisite added via API; corrupt rows inserted with SQL).

**Evidence.** `reconcile` returns `completed_lesson_with_incomplete_prerequisite` (with `enrollment_id`, `lesson_id`, missing prerequisite), `progress_for_foreign_lesson`, `enrollment_completed_without_certificate`. After replaying `POST /lessons/{id}/complete` the first finding clears and the learner's `completedLessons` is exactly 2 (no double counting).

**Root cause (class).** Progress is derived state stored in one table; rules can change after the fact (new prerequisites) and rows can be damaged outside the API. Without detection, the two views (stored vs. rule-implied) drift silently.

**Fix / controls.**
1. Completion is **server-evaluated** (`evaluateUnlocks` over fresh DB state) inside a transaction that locks the enrollment row, and is idempotent (`UNIQUE(enrollment_id, lesson_id)`, `ON CONFLICT DO UPDATE … COALESCE(completed_at, now())`).
2. Progress counts only lessons of the enrolled course (the outline query joins on `course_id`), so a foreign row cannot inflate a learner's percentage.
3. `reconcile` detects the three drift classes; recovery is replaying the idempotent API call or deleting the specific bad row after reviewing the `lesson.complete` audit events.
4. Existing completions are never revoked automatically when rules tighten (decision: do not take away earned progress; flag for human review).

**Regression tests.** `prerequisites added AFTER learners progressed are flagged…`, `progress pointing at a foreign course lesson…`, `concurrent duplicate completion requests produce one progress row`, `progress persists across sessions`.

**Prevention.** Run `reconcile` on a schedule; migrations that change progression rules must include a data check (migration-review checklist).

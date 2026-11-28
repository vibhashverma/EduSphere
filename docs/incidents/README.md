# Assessment 15 — Incident simulation & RCA

**Important: these are *simulated* incidents.** There was no production traffic. Each scenario injects a controlled fault
(a faulty dependency, corrupted rows, a changed configuration, a stale token) and the tests in
[`apps/api/tests/incidents.test.ts`](../../apps/api/tests/incidents.test.ts) prove the detection signal, the recovery path and the
prevention. The RCAs describe what the shipped system does about each class of failure — they are not fabricated post-mortems of real outages.

| # | Incident | Detection | Recovery | Prevention shipped | RCA |
|---|---|---|---|---|---|
| 1 | Incorrect grades | `reconcile`: `graded_attempt_score_mismatch`, `grade_pct_mismatch`; job `last_error` | `POST /attempts/{id}/regrade` (deterministic, audited) | `assertGradeConsistent` rejects bad grader output before storing; exact decimals; float inputs rejected | [INC-1](INC-1-incorrect-grades.md) |
| 2 | Duplicated attempts | `reconcile`: `attempts_over_limit`, `multiple_open_attempts`, `attempts_stuck_ungraded` | close surplus attempt; requeue dead grading jobs | enrollment-row lock + idempotent start + `UNIQUE(assessment,user,attempt_no)` + partial unique `attempts_one_open_uq` + idempotent grading | [INC-2](INC-2-duplicated-attempts.md) |
| 3 | Progress desynchronisation | `reconcile`: `completed_lesson_with_incomplete_prerequisite`, `progress_for_foreign_lesson`, `enrollment_completed_without_certificate` | replay `POST /lessons/{id}/complete` (idempotent) / remove bad row | server-evaluated unlocks in a locked transaction; unique `(enrollment,lesson)`; progress derived per course | [INC-3](INC-3-progress-desync.md) |
| 4 | Broken video access | 403 `PLAYBACK_DENIED`; `reconcile`: `video_not_ready`; admin jobs view | reload lesson (fresh token); requeue `process_video` job | short-lived user-bound HMAC links; processing state shown to the user; retryable job | [INC-4](INC-4-broken-video-access.md) |
| 5 | Incorrect certificate issuance | `reconcile`: `certificate_without_eligibility`; audit `grade.revision_invalidates_certificate`; admin notification | `POST /certificates/{id}/revoke` (admin) | single eligibility function, re-verified under lock; body ignored; unique constraints; **revision alert** | [INC-5](INC-5-incorrect-certificate.md) |

## Tooling
```powershell
npm run reconcile -w apps/api         # JSON findings; exit 1 on HIGH
# or as an admin:  GET /v1/admin/integrity
npx vitest run --root apps/api tests/incidents.test.ts    # replays all five simulations
```
Investigation recipe used in every RCA: take the `requestId` from the user's error → find it in `audit_logs.request_id` and the API JSON log (`requestId`) →
inspect the rows named by `reconcile` → check `jobs.last_error` → fix via the documented *API* action (never ad-hoc SQL) so the audit trail stays complete.

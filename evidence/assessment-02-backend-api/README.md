# Assessment evidence — 02 — LMS backend APIs

**Status: Completed and verified**

**Objective.** Course/topic/lesson management, enrollment, progress, attempts, submissions, grading, feedback, certificates over versioned REST (`/v1`).

## Implementation
- apps/api/src/modules/*.ts
- apps/api/tests/*.test.ts (141 tests)

## Checklist
- [x] Validation (zod), safe errors, pagination, filtering, request IDs, consistent envelopes
- [x] Authorization on every route; failure paths (503 outage, 409 states)

## Evidence inventory (files in this folder — all real, none fabricated)
- `api-structured-log-sample.jsonl`
- `api-vitest.txt`
- `assessment-attempt-history-learner3.json`
- `assessor-grading-queue.png`
- `catalog-pagination-example.json`
- `certificate-eligibility-learner3.json`
- `certificate-public-verification.json`
- `certificate-verification.png`
- `grading-api-example.json`
- `learner-cannot-grade-403.json`
- `rubric-grading-form.png`
- `typecheck-api.txt`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
Raw SQL (no ORM) — justified in DECISIONS D-03.

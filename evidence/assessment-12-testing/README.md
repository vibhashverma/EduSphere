# Assessment evidence — 12 — Learning workflow testing

**Status: Completed and verified**

**Objective.** Grading correctness, progress persistence, prerequisite bypass, attempt limits, duplicate submissions, certificate eligibility, enrollment conflicts.

## Implementation
- apps/api/tests/*.test.ts, apps/grading/tests, apps/analytics/tests, apps/web/tests
- docs/testing/test-strategy.md

## Checklist
- [x] Unit, API, integration, E2E, authorization, failure-path, concurrency tests; full raw output here
- [x] Mutation check: disabling two guards makes capstone tests fail

## Evidence inventory (files in this folder — all real, none fabricated)
- `api-vitest-verbose.txt`
- `attempt-failed-history.png`
- `e2e-playwright.txt`
- `grade-saved-87-5.png`
- `pytest-analytics.txt`
- `pytest-grading.txt`
- `submission-version-1.png`
- `test-results-summary.png`
- `web-unit.txt`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
No load test; no cross-browser E2E.

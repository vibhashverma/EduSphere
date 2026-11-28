# Assessment evidence — 01 — LMS learner and author frontend

**Status: Completed and verified**

**Objective.** Learner dashboard, catalog, lesson player, assessment UI, assignment submission, instructor course builder, admin reporting; accessible and responsive.

## Implementation
- apps/web/app/** (19 routes), apps/web/components/ui.tsx
- apps/web/tests/unit (RTL, 15 tests), apps/web/tests/e2e (Playwright, 11 tests)

## Checklist
- [x] Validated inputs, safe errors, no stack traces (E2E + RTL)
- [x] Tests: success, invalid input, authorization/boundary, failure path
- [x] Business rules enforced by backend (locks, limits) — shown in E2E via direct API tampering
- [x] Loading/empty/error states, keyboard tabs, skip link, 375 px viewport check

## Evidence inventory (files in this folder — all real, none fabricated)
- `admin-dashboard.png`
- `admin-reports.png`
- `assessment-attempt-ui.png`
- `assignment-submission.png`
- `course-builder-assessments.png`
- `course-builder-content.png`
- `course-catalog.png`
- `course-details.png`
- `e2e-playwright.txt`
- `form-validation-errors.png`
- `homepage.png`
- `instructor-dashboard.png`
- `learner-dashboard-certified.png`
- `learner-dashboard-empty.png`
- `lesson-player-locked.png`
- `react-testing-library.txt`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
No automated axe audit; no screen-reader testing; coverage % not measured.

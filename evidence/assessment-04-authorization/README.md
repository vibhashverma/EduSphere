# Assessment evidence — 04 — Learning authorization

**Status: Completed and verified**

**Objective.** Five roles, course ownership/assignment, enrollment checks, assessment eligibility, attempt limits, server-side certificate authorization.

## Implementation
- apps/api/src/http/{auth,policy}.ts
- apps/api/tests/{auth,courses,capstone}.test.ts

## Checklist
- [x] Unauthorized access, ownership violation, non-enrolled learners, eligibility and attempt-limit bypass, certificate bypass, manipulated requests — all tested

## Evidence inventory (files in this folder — all real, none fabricated)
- `admin-users-roles.png`
- `anonymous-401.json`
- `attempt-limit-enforced.png`
- `authz.png`
- `certificate-issued.png`
- `complete-locked-lesson-with-forged-body.json`
- `forged-certificate-claim-403.json`
- `full-api-test-run.txt`
- `learner-calls-admin-endpoint-403.json`
- `lesson-locked-403-example.json`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
No rate limiting / MFA (documented).

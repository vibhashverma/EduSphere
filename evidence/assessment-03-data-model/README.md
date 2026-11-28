# Assessment evidence — 03 — Learning data model

**Status: Completed and verified**

**Objective.** 36 tables, 62 FKs, 79 indexes: courses, topics, lessons, prerequisites, enrollments, progress, assessment versions, attempts, submissions, rubric scores, certificates.

## Implementation
- database/migrations/001_core_schema.sql
- database/README.md (constraints, concurrency, indexes)
- ER diagram generated from the live schema

## Checklist
- [x] Constraints/triggers/partial unique indexes verified by tests that bypass the API
- [x] Concurrency + duplicate-request tests
- [x] Backup/restore keeps all objects (see assessment-14)

## Evidence inventory (files in this folder — all real, none fabricated)
- `001_core_schema.sql`
- `audit-log-certificate-issue.png`
- `audit-log-sample.json`
- `er.mmd`
- `er.png`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
No large-volume performance testing; index choices justified by query shape, not by measured load.

# Assessment evidence — 15 — LMS incident simulation

**Status: Completed and verified — as SIMULATED fault-injection scenarios**

**Objective.** Incorrect grades, duplicated attempts, progress desynchronisation, broken video access, incorrect certificate issuance; RCAs.

## Implementation
- apps/api/tests/incidents.test.ts (14 tests)
- apps/api/src/ops/reconcile.ts + /v1/admin/integrity
- RCAs INC-1..5 (copies here)

## Checklist
- [x] Each scenario: reproduce → detect → recover → regression test → prevention; **not real production incidents**

## Evidence inventory (files in this folder — all real, none fabricated)
- `INC-1-incorrect-grades.md`
- `INC-2-duplicated-attempts.md`
- `INC-3-progress-desync.md`
- `INC-4-broken-video-access.md`
- `INC-5-incorrect-certificate.md`
- `api-test-run-includes-incidents.txt`
- `integrity-report-live.json`
- `reconcile.ts`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
Real-provider failure modes are not exercised.

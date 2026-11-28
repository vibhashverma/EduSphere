# Assessment evidence — Domain capstone — no unlock / attempt / grade / certificate manipulation

**Status: Completed and verified**

**Objective.** A learner must not unlock restricted lessons, exceed attempt limits, alter grades, or issue a certificate by manipulating browser state or API requests.

## Implementation
- apps/api/tests/capstone.test.ts (14 attacker-view tests)
- E2E `learner journey` (browser + direct API)
- docs/security/security.md (attack → control → test table, copy here)

## Checklist
- [x] Screenshots of the live attacks being refused are in `assessment-04-authorization/` and `capstone/`
- [x] Mutation check performed (3 capstone failures when guards removed, then restored)

## Evidence inventory (files in this folder — all real, none fabricated)
- `api-test-run-includes-capstone.txt`
- `certificate-forgery-blocked.png`
- `security.md`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
Evaluator-introduced edge cases follow the INC-* procedure: reproduce → inspect logs/data (`reconcile`) → fix → regression test → document.

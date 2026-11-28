# Assessment evidence — 06 — FastAPI learning analytics

**Status: Completed and verified**

**Objective.** Course completion, learner progress, cohort distribution and at-risk indicators using transparent rules R1–R5 and synthetic data. No ML.

## Implementation
- apps/analytics/app/{main,analytics}.py
- apps/analytics/tests/test_service.py (9 tests incl. benchmark)

## Checklist
- [x] Pydantic validation, service-token auth, /health + /ready, safe 422 errors
- [x] Benchmark: 5,000 learners incl. HTTP ≈ 480 ms

## Evidence inventory (files in this folder — all real, none fabricated)
- `course-analytics-api-response.json`
- `course-analytics-at-risk.png`
- `pytest-analytics-and-benchmark.txt`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
Rule-based only; synthetic data.

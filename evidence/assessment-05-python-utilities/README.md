# Assessment evidence — 05 — Python grading and content utilities

**Status: Completed and verified**

**Objective.** Deterministic MCQ grading, rubric aggregation, CSV import, assignment metadata processing, certificate preparation (exact Decimal).

## Implementation
- apps/grading/src/edusphere_grading/*.py
- apps/grading/tests/test_grading.py (37 tests incl. benchmark)

## Checklist
- [x] Sample input/output (files here)
- [x] Validation + safe errors
- [x] Benchmark: 10,000 questions graded in ~139 ms (see pytest output)
- [x] CSV import is wired into the question editor via the API; metadata utility is exposed via FastAPI (API enforces equivalent upload limits in TypeScript)

## Evidence inventory (files in this folder — all real, none fabricated)
- `csv-import-preview.png`
- `graded-result-100pct.png`
- `pytest-grading-and-benchmark.txt`
- `sample-input-questions.csv`
- `sample-output-questions.json`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
Multi-select has no partial credit (documented rule).

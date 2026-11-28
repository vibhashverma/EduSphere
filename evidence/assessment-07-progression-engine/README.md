# Assessment evidence — 07 — Progress and assessment engine

**Status: Completed and verified**

**Objective.** Sequential unlocks, prerequisites, topic gating on passed assessments, deadlines, attempt policies, grading states, re-evaluation, certificate eligibility.

## Implementation
- apps/api/src/modules/progression.ts (pure engine, copied here)
- apps/api/src/modules/{learning,assessments,certificates}.ts
- apps/api/tests/{progression,assessments,certificates}.test.ts

## Checklist
- [x] Explicit state transitions, transaction safety, duplicate-request protection, persistence across sessions, edge cases and failure scenarios tested

## Evidence inventory (files in this folder — all real, none fabricated)
- `certificate-eligible.png`
- `dataflow.png`
- `outline-with-lock-state-learner2.json`
- `progress-after-first-lesson.png`
- `progression.ts`
- `topic-gate-locked.png`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
Rules are course-level (sequential flag); per-learner exceptions are not modelled.

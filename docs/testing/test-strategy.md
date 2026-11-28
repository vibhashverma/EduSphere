# Testing strategy & results

Real output of every run is stored in [`reports/testing/`](../../reports/testing/) (produced by `bash scripts/run-all-tests.sh`). Nothing here is hand-written; numbers below were copied from those files.

| Layer | Tooling | What it proves | Count (last run) |
|---|---|---|---|
| Python unit + benchmark | pytest | grading rules, exact decimals, CSV/metadata/certificate validation, invalid input, **benchmark** (10 000 questions graded in ~139 ms) | 37 |
| FastAPI service | pytest + FastAPI TestClient (HTTPX) | auth, request IDs, safe 422 errors, rules R1–R5, ordering, **benchmark** (5 000 learners incl. HTTP ≈ 480 ms) | 9 |
| API: unit/API/integration/security/failure/concurrency | Vitest + Supertest on a real PostgreSQL test DB **and the real FastAPI process** | see table below | 135 in 10 files |
| Web unit/component | Vitest + React Testing Library | validation schemas, ARIA wiring, keyboard tabs, pagination, API client refresh/error handling | 15 |
| E2E | Playwright (Chromium) against the running stack | real browser journeys, role gating, sequential locks, direct-API tampering, a11y basics, mobile viewport | 11 |
| Docs sync | Vitest | every Express route ⇄ OpenAPI row, Postman coverage, examples on core endpoints | 4 |
| Static | `tsc --noEmit` (api, web) | typed contracts | 2 projects |

## API suite map (Assessment 12 coverage)
| File | Focus |
|---|---|
| `auth.test.ts` (12) | registration/login, role-escalation attempts, forged/expired/`alg=none` tokens, refresh rotation + reuse detection, cookie flags, disabled users, immediate role changes |
| `courses.test.ts` (10) | catalog pagination/search/injection, hidden drafts, authz (non-owner, learner, author≠publisher), versions/history, prerequisite cycles, staff assignment |
| `progression.test.ts` (15) | **grading-independent unlock rules** (pure), server-locked lessons, idempotent completion, 6-way concurrent completion, persistence across sessions, prerequisites, topic gate on passed assessment, **enrollment conflicts** (concurrent enroll, cancel/re-enroll) |
| `assessments.test.ts` (24) | **grading correctness**, partial multi-select = 0, malformed/foreign option ids, **attempt limits**, duplicate/concurrent start+submit, deadlines, expiry, IDOR, immutable versions + DB trigger, **dependency outage → pending → worker retry**, dead jobs + requeue, regrade authz |
| `assignments.test.ts` (15) | **duplicate submissions**, deadlines/late, limits, rubric grading with exact decimals, grader authz (learner/other assessor/self), revisions need reasons + history, concurrent graders, stale versions, queue scoping, 503 safe failure |
| `certificates.test.ts` (10) | **certificate eligibility**, idempotent + concurrent issuance, body ignored, outage safe, public verification, revoke |
| `integrations.test.ts` (17) | HMAC webhooks (valid/tampered/stale/duplicate/amount mismatch), paid-enroll bypass, checkout idempotency, playback tokens, file authz/limits/traversal, email outbox idempotency |
| `capstone.test.ts` (14) | the attacker's view: lock bypass, attempt-limit bypass, grade tampering, certificate forcing |
| `incidents.test.ts` (14) | five fault-injection scenarios (Assessment 15) |
| `api-docs.test.ts` (4) | docs ⇄ routes sync |

## Test design notes
- Tests hit a **real PostgreSQL** (refuses to run unless the DB name contains `test`) and the **real FastAPI** (spawned in global setup), so locks, triggers and unique indexes are genuinely exercised. Fault injection swaps only the grading *client* (dead port / inflating wrapper).
- Concurrency tests fire 5–10 parallel requests and assert on row counts, not timing.
- **Mutation check:** disabling the lesson-lock guard and the attempt-limit guard caused 3 capstone failures (guard restored afterwards) — the suite detects the regressions it claims to.
- A real defect was found by E2E, not by the API tests: the refresh cookie `Path=/v1/auth` was invisible behind the `/api` proxy, so reloading the page logged users out. Fixed (`Path=/`) and a cookie-attribute regression test added.
- Known gaps: no load test beyond the two benchmarks; no cross-browser/mobile-device E2E; no automated axe-core audit (only structural a11y assertions); frontend coverage percentage not measured.

## Run
`npm run test:api` · `npm run test:py` · `npm run test:web` · `cd apps/web && npx playwright test` · `bash scripts/run-all-tests.sh`

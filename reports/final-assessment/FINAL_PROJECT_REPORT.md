# EduSphere — Final Project Report

Generated: see git log / `reports/testing/summary.txt`. Honest statuses: *Completed and verified · Implemented but not verified · Mocked · Partially completed · Not completed · Blocked*.

## 1. Overview, architecture, technologies
LMS with five roles (learner, instructor, author, assessor, admin). Next.js 16 UI → Express 5 API (sole owner of PostgreSQL) + stateless FastAPI (grading/analytics) + Postgres-backed worker. See `ARCHITECTURE.md`, `DECISIONS.md`, `docs/diagrams/`.
Stack: Next.js/React 19/TypeScript/Tailwind 4/TanStack Query/zod · Node 22/Express 5/pg · Python/FastAPI/Pydantic · PostgreSQL · Vitest/Supertest/pytest/HTTPX/RTL/Playwright · Docker/Compose/GitHub Actions (not executed). **Redis not used.**

## 2. Assessment statuses
| # | Assessment | Status |
|---|---|---|
| 01 | Frontend | Completed and verified |
| 02 | Backend APIs | Completed and verified |
| 03 | Data model | Completed and verified |
| 04 | Authorization | Completed and verified |
| 05 | Python grading & content utilities | Completed and verified |
| 06 | FastAPI analytics | Completed and verified |
| 07 | Progress & assessment engine | Completed and verified |
| 08 | EdTech integrations | **Mocked** (labelled sandbox adapters) |
| 09 | Docker environment | **Partially completed** — Docker-free local env verified; containers never built |
| 10 | Git & content governance | **Partially completed** — product governance verified; branch protection not applied (no remote) |
| 11 | CI/CD | **Implemented but not verified** — never ran |
| 12 | Workflow testing | Completed and verified |
| 13 | API documentation | Completed and verified |
| 14 | Deployment | **Blocked / not completed** — backup/restore verified locally only |
| 15 | Incident simulation | Completed and verified as **simulated** incidents |
| – | Capstone | Completed and verified |

## 3. Test results (real output in `reports/testing/`)
| Suite | Tool | Result |
|---|---|---|
| API (auth, courses, progression, assessments, assignments, certificates, integrations, authoring, capstone, incidents, docs-sync) | Vitest + Supertest, real PostgreSQL + real FastAPI | 141 passed (11 files) |
| Grading utilities + benchmark | pytest | 37 passed |
| FastAPI service + benchmark | pytest + TestClient | 9 passed |
| Web components / API client | Vitest + RTL | 15 passed |
| End-to-end | Playwright (Chromium) | 11 passed |
Typecheck (api, web): clean. `npm audit --omit=dev`: 0 vulnerabilities. Mutation check: disabling the lesson-lock and attempt-limit guards failed 3 capstone tests; guards restored.

## 4. Security verification
Capstone attacks (forged unlock/complete, parallel/over-limit attempts, grade tampering, certificate forging, answer-key tampering) are refused and tested — `docs/security/security.md`. A session-loss bug (refresh cookie path vs. proxy) was found by E2E and fixed with a regression test.

## 5. Run it
```powershell
npm install; pip install -r apps/analytics/requirements.txt; copy .env.example .env
powershell -File scripts/dev-up.ps1; npm run seed -w apps/api
```
Docker (unverified): `docker compose up --build`. Tests: `bash scripts/run-all-tests.sh`.

## 6. Demo accounts & URLs
`admin@ instructor@ author@ assessor@ learner1@ learner2@ learner3@edusphere.test`, password `Passw0rd!` (synthetic, dev only). Web http://localhost:3000 · API http://localhost:4010 (Swagger `/docs`) · FastAPI http://localhost:8010. **No live/public URL and no GitHub URL exist.**

## 7. Deliverable paths
- Demo video: `videos/final-demo/EduSphere_Project_Demo.mp4` (real recording of the running app, ~8.5 min, captions, no audio)
- PDF: `reports/project-explanation/EduSphere_Complete_Project_Explanation.pdf` (+ `.md` source)
- Evidence: `evidence/<assessment>/` (screenshots, test output, API JSON, specs, RCAs)
- API docs: `docs/api/` · Diagrams: `docs/diagrams/` · Incidents: `docs/incidents/`

## 8. Mocks and limitations
Mock/sandbox: video provider, object storage (local FS), email outbox, `.ics` calendar, payments. Not executed: Dockerfiles/Compose, GitHub Actions, Trivy/CodeQL/gitleaks/pip-audit, HTTPS deployment. Not present: Redis, rate limiting, MFA, axe audit, load test. Multi-select has no partial credit.

## 9. Deployment status & remaining blockers
**Not deployed.** Blockers needing the user: GitHub remote (CI + branch protection), Docker install, VM + domain, real provider credentials. Ordered list in `TODO.md`.

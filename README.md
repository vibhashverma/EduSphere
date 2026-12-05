# EduSphere — Learning Management, Course Authoring & Assessment Platform

Learners enroll, progress through server-enforced sequential content, take versioned assessments with attempt limits,
submit assignments, receive rubric grades and earn verifiable certificates. Instructors, authors and assessors build and
grade; administrators oversee. Built for the **EduSphere Project 05 assessment** (15 assessments + capstone).

> **Honesty box.** Verified here: backend, Python services, frontend, E2E (real browser), backup/restore, OpenAPI sync.
> **Written but NOT executed on this machine:** Docker/Compose files, GitHub Actions workflows, custom-domain deployment
> (no Docker; Azure App Service deployment IS live, see below). **Sandbox/mock integrations:** video provider, object storage
> (local filesystem), email (outbox table), payments. **Not used:** Redis (none available; Postgres-backed queue instead).
> Details: [PROJECT_STATUS.md](PROJECT_STATUS.md), [DECISIONS.md](DECISIONS.md).

## 🌐 Live demo (Azure)

- **Web app:** https://edusphere-web-4hwag.azurewebsites.net
- **API + Swagger docs:** https://edusphere-api-4hwag.azurewebsites.net/docs
- **Python service health:** https://edusphere-py-4hwag.azurewebsites.net/health

Hosted on Azure App Service (B1 Linux, 3 apps; the worker runs inside the API process) with Azure Database for PostgreSQL
Flexible Server, seeded with demo data (see seed accounts below). Deploy scripts: `scripts/azure-*.ps1`.
Limitations: first request after idle can be slow (cold start); DB uses a public endpoint with firewall rules, not a private VNet;
the sandbox pay endpoint is disabled in production; demo passwords are public, so do not enter real data. No custom domain/HTTPS cert of our own (Azure's default `*.azurewebsites.net` TLS only).


| Layer | Tech | Port |
|---|---|---|
| Web UI | Next.js 16 App Router · React 19 · TypeScript · Tailwind 4 · TanStack Query · zod | 3000 |
| Business API | Node 22 · Express 5 · pg (raw SQL) · zod · JWT + rotating refresh cookie · pino | 4010 |
| Processing service | Python 3 · FastAPI · Pydantic · pytest · HTTPX (stateless) | 8010 |
| Worker | same codebase as the API, Postgres `SKIP LOCKED` job queue | – |
| Database | PostgreSQL 16–18 (36 tables, 62 FKs, 79 indexes) | 5440 (local) |

Diagrams: [architecture](docs/diagrams/architecture.png) · [ER](docs/diagrams/er.png) · [data flow](docs/diagrams/dataflow.png) · [authorization](docs/diagrams/authz.png).
Docs: [ARCHITECTURE](ARCHITECTURE.md) · [DECISIONS](DECISIONS.md) · [API](docs/api/README.md) · [Security](docs/security/security.md) · [Testing](docs/testing/test-strategy.md) · [Deployment](docs/deployment/deployment.md) · [Incidents / RCA](docs/incidents/README.md) · [Governance](docs/governance/).

## 1. Prerequisites (Windows 11 / PowerShell, no Docker needed)
Node.js 22+, npm 10+, Python 3.10+ (`pip install -r apps/analytics/requirements.txt`), PostgreSQL 16+ binaries
(`C:\Program Files\PostgreSQL\18\bin`). The scripts create a **project-local** PostgreSQL cluster on port **5440**, so they
never touch an existing server. Ports used: 3000, 4010, 8010, 5440 (the dev script refuses to start if one is taken).

## 2. First-time setup
```powershell
git clone <repo-url> edusphere; cd edusphere
npm install                                         # all JS workspaces
pip install -r apps/analytics/requirements.txt      # FastAPI, pydantic, pytest, httpx
copy .env.example .env                              # then replace the CHANGE_ME placeholders (never commit .env)
```
`.env` needs: `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_ACCESS_SECRET` (≥32 chars), `PYTHON_SERVICE_TOKEN`, signing secrets. For the
project-local cluster the password is whatever you set in `scripts/dev-up.ps1` (`edusphere_dev` by default) — local-only.

## 3. Run everything (one command)
```powershell
powershell -File scripts/dev-up.ps1            # Postgres :5440 -> FastAPI :8010 -> migrate -> API :4010 -> worker -> web :3000
npm run seed -w apps/api                       # synthetic demo data (add  -- --reset  to rebuild)
powershell -File scripts/dev-down.ps1          # stop only what dev-up started (-Db also stops Postgres)
```
Manual start (separate terminals): `npm run dev:api` · `npm run dev:worker` · `npm run dev:web` · `cd apps/analytics; $env:PYTHONPATH="$PWD;$PWD\..\grading\src"; uvicorn app.main:app --port 8010`.

Open **http://localhost:3000**. API docs (Swagger UI): **http://localhost:4010/docs**. Health: `/health`, `/ready`, `/metrics`.

**Demo accounts** (synthetic, password `Passw0rd!`): `admin@` · `instructor@` (instructor+author) · `author@` · `assessor@` · `learner1@` (in progress) · `learner2@` (at-risk) · `learner3@` (certified) — all `@edusphere.test`.

## 4. Database
```powershell
npm run db:migrate          # applies database/migrations/*.sql in order (checksummed, append-only)
npm run seed -w apps/api    # demo data through the real API (needs the Python service running)
npm run reconcile -w apps/api   # data-integrity audit (exit 1 on HIGH findings)
powershell -File scripts/backup-restore-verify.ps1   # backup + restore into scratch DB + row-count comparison
```

## 5. Tests
```powershell
npm run test:api            # Vitest + Supertest, real Postgres + REAL FastAPI (spawned) — needs TEST_DATABASE_URL
npm run test:py             # pytest: grading utilities + FastAPI (HTTPX TestClient) incl. benchmarks
npm run test:web            # Vitest + React Testing Library
cd apps/web; npx playwright install chromium; npx playwright test    # E2E against the RUNNING stack (+ seed)
bash scripts/run-all-tests.sh   # everything; stores real output in reports/testing/
npm run typecheck           # tsc for api + web
npm run openapi -w apps/api # regenerate docs/api/openapi.{json,yaml} + Postman collection
```

## 6. Docker (authored, not executed here)
```powershell
copy .env.example .env      # add POSTGRES_PASSWORD etc. (see docs/development/docker.md)
docker compose up --build                       # dev: web :3000, api :4010; DB/FastAPI stay on the private network
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build   # prod-like: Caddy HTTPS + backups
```

## 7. Repository map
`apps/api` Express API + worker · `apps/web` Next.js · `apps/analytics` FastAPI · `apps/grading` pure-Python grading/CSV/certificate library ·
`database/migrations` SQL · `docs/` · `evidence/` (per-assessment proof) · `reports/` (test output, PDF, final report) · `scripts/` · `.github/` (CI/CD, PR template, CODEOWNERS).

## 8. Where to look for each assessment
See [TODO.md](TODO.md) (status + evidence path per assessment) and [reports/final-assessment/FINAL_PROJECT_REPORT.md](reports/final-assessment/FINAL_PROJECT_REPORT.md).

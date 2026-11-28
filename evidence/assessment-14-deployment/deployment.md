# Deployment (Assessment 14) — what exists vs. what was verified

> **Status: NOT DEPLOYED.** No cloud VM, domain, DNS, or Docker daemon was available. Everything below the "verified locally" line is
> *prepared and statically validated*, not executed. Do not treat any URL here as live.

## Verified locally (evidence in `evidence/assessment-14-deployment/`)
- **Backup + restore validation**: `scripts/backup-restore-verify.ps1` dumped the real database, restored it into a scratch DB and compared every table — *37 tables identical, 62 FKs, 79 indexes, 2 triggers restored*.
- Health/readiness/metrics endpoints: `/health`, `/ready` (checks the DB), `/metrics`; FastAPI `/health`, `/ready`.
- Private-database networking *by construction locally*: the project-local Postgres listens on localhost only.
- Graceful shutdown handlers (SIGTERM/SIGINT) in API and worker.

## Prepared, not executed
| Concern | Artifact |
|---|---|
| Containers | `apps/*/Dockerfile` (non-root users, HEALTHCHECKs, multi-stage), `docker-compose.yml` (+ `docker-compose.override.yml` dev ports) |
| HTTPS + reverse proxy | `docker-compose.prod.yml` + `docker/Caddyfile` (automatic Let's Encrypt; HSTS; `/metrics` and `/ready` blocked externally) |
| Private DB | Postgres has **no published port**; only Caddy publishes 80/443; FastAPI/DB/API reachable on the internal network only |
| Backups | `backup` service (nightly `pg_dump -Fc`, 14-day retention) in the prod override; restore procedure below |
| Secrets | required via `${VAR:?}` in Compose; never in git; GitHub Environments secrets for CI/CD |
| CI/CD | `.github/workflows/ci.yml` (tests/security/migration gate) and `release.yml` (build+Trivy → staging auto → production behind required reviewers) |
| Object storage / video | `Storage` port (local FS adapter now) and mock video provider; swap adapters for S3/Mux without changing callers |
| Monitoring | JSON logs with request IDs (ship to any log stack), `/metrics` counters; recommended: uptime check on `/api/courses?pageSize=1`, alert on 5xx counter and on `npm run reconcile` exit code |

## Deploy runbook (to execute when a VM + domain exist)
1. VM (Ubuntu 22.04), install Docker; create user `deploy`; open 80/443 only. DNS `A` record `DOMAIN → VM IP`.
2. `/opt/edusphere/.env` with real secrets (`POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`≥32 chars, `PYTHON_SERVICE_TOKEN`, signing secrets, `DOMAIN`, `ACME_EMAIL`).
3. `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build` (migrations run as the one-shot `migrate` service).
4. Verify: `https://DOMAIN/login` (200, valid certificate), `https://DOMAIN/api/courses?pageSize=1`, `docker compose ps` all healthy, `nmap` shows only 80/443 open, `https://DOMAIN/metrics` → 404.
5. Seed demo data only on staging: `docker compose run --rm api node node_modules/tsx/dist/cli.mjs apps/api/src/db/seed.ts`.

## Restore procedure
```bash
docker compose stop api worker web
docker compose exec -T postgres pg_restore -U edusphere -d edusphere --clean --if-exists < backups/edusphere-YYYY-MM-DD.dump
docker compose start api worker web && curl -f https://DOMAIN/api/courses?pageSize=1
```
Validate any backup first with `scripts/backup-restore-verify.ps1` (local) or restore into a scratch database and compare counts.

## Environments
`local` (scripts/dev-up.ps1, `.env`) → `staging` (GitHub Environment `staging`, auto from `main`) → `production` (tags `v*.*.*`, **required reviewers**). Same images, different env vars; no environment-specific code branches. `NODE_ENV=production` disables the sandbox payment endpoint and enables `Secure` cookies.

## Known limitations
Single VM, no HA/auto-scaling; backups on the same host unless copied off-host; no managed secret store (GitHub Environments + `.env`); no WAF/rate limiting; the sandbox/mocked integrations must be replaced for real use.

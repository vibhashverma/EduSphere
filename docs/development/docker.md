# Docker (Assessment 09)

> **Status:** `Dockerfile`s and Compose files are written and YAML-validated, but **Docker is not installed on the development machine, so no image was built and no container was run.** The *verified* reproducible environment is the Docker-free local workflow in the README (`scripts/dev-up.ps1`).

## Files
| File | Purpose |
|---|---|
| `apps/api/Dockerfile` | API **and** worker image (worker overrides `command`). Multi-stage, non-root `node` user, HEALTHCHECK on `/health` |
| `apps/web/Dockerfile` | Next.js build + runtime, non-root, `API_URL` build arg baked into the rewrite |
| `apps/analytics/Dockerfile` | FastAPI + the pure-Python grading library, non-root uid 10001 |
| `docker-compose.yml` | postgres (volume, healthcheck, **not published**), one-shot `migrate`, analytics (internal only), api, worker, web |
| `docker-compose.override.yml` | auto-loaded in dev: publishes `3000` and `4010` only |
| `docker-compose.prod.yml` | adds Caddy (80/443, automatic HTTPS) and a nightly `pg_dump` backup service |

## Run
```powershell
copy .env.example .env     # additionally set: POSTGRES_PASSWORD, JWT_ACCESS_SECRET (>=32), PYTHON_SERVICE_TOKEN, STORAGE_SIGNING_SECRET, VIDEO_SIGNING_SECRET, PAYMENT_WEBHOOK_SECRET
docker compose up --build
docker compose run --rm api node node_modules/tsx/dist/cli.mjs apps/api/src/db/seed.ts   # demo data
```
Compose refuses to start with missing secrets (`${VAR:?…}`); nothing sensitive is committed. Graceful shutdown: `stop_grace_period: 15s` lets the API drain and the worker finish its loop. Reproducible configuration across local / staging / production-like = same images + different environment variables (see `docs/deployment/deployment.md`).

## What to verify when Docker is available
`docker compose config` (syntax), `docker compose build`, `docker compose up`, `docker compose ps` (all healthy), `curl localhost:3000/login`, `docker compose exec postgres pg_isready`, confirm `5432` is **not** reachable from the host, run the Playwright E2E against the stack.

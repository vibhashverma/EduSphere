# Project status

**Phase:** build, verification, evidence, demo recording and explanation PDF are done. Remaining work needs resources outside this machine (GitHub remote, Docker, VM/domain, real provider credentials).

## Completed and verified (executed here — see `reports/testing/`)
- PostgreSQL schema (36 tables, 62 FKs, 79 indexes, 2 triggers) + append-only checksummed migrations + synthetic seed
- Express API: auth (rotating refresh), RBAC + resource-level authorization, courses/topics/lessons/versions, enrollment, server-enforced progression, versioned assessments, attempts with limits/deadlines/expiry, assignments, rubric grading with history, certificates, notifications, analytics proxy, admin, audit, job queue + worker, integrity `reconcile`
- FastAPI service + pure-Python grading library (exact decimals), benchmarks
- Next.js portals for learner / instructor / author / assessor / admin, accessible, E2E-tested in a real browser
- OpenAPI (generated + sync-tested), Swagger UI, Postman collection
- Capstone attacker tests (mutation-checked) and five simulated incidents with RCAs
- Local backup + restore validation (37 tables identical)
- Docker-free reproducible local environment (`scripts/dev-up.ps1`)
- Demo video recorded from the real running app; explanation PDF generated and visually checked (25 pages)

## Mocked / sandbox (labelled in code, UI and docs)
Video provider · object storage (local FS adapter) · email (outbox table) · calendar (.ics file) · payments (sandbox provider + signed webhooks)

## Written but NOT executed in this environment
Dockerfiles/Compose · GitHub Actions workflows · HTTPS/domain deployment · Trivy/CodeQL/gitleaks/pip-audit · branch protection. **Redis is not used.**

## Known issues / limitations
No login rate limiting, MFA or CSRF token (mitigations in docs/security) · no automated axe audit · no load test · tsx runs TypeScript in containers · multi-select has no partial credit · assignment-metadata utility not wired into the upload path · vitest prints a harmless "2 Vite servers" shutdown notice.

## Environment notes
Ports 3000 (web), 4010 (API), 8010 (FastAPI), 5440 (PostgreSQL). This machine runs unrelated projects on 5432/5433/8000/4000, so EduSphere deliberately avoids them and the start script refuses to start on a conflict.

## Next task
Create the GitHub remote and let CI run; install Docker and verify the containers; deploy to a VM with a domain.

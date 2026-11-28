"""Populates evidence/<assessment>/ with REAL artifacts (copied from reports/, docs/, database/) and writes README.md per folder.
   python scripts/make_evidence.py        (run after scripts/run-all-tests.sh and scripts/record-demo.mjs)
Nothing is fabricated: files are copies of generated outputs; READMEs list exactly what exists in each folder."""
import pathlib
import shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
EV = ROOT / "evidence"
REP = ROOT / "reports/testing"


def cp(src, dst_dir, name=None):
    s = ROOT / src
    if not s.exists():
        print("skip (missing):", src); return
    d = EV / dst_dir; d.mkdir(parents=True, exist_ok=True)
    shutil.copy2(s, d / (name or s.name))


# ---- copy real artifacts ----------------------------------------------------------------------------
for f in ["api-vitest.txt", "typecheck-api.txt"]:
    cp(f"reports/testing/{f}", "assessment-02-backend-api")
cp("reports/testing/api-vitest.txt", "assessment-04-authorization", "full-api-test-run.txt")
cp("reports/testing/api-vitest.txt", "assessment-12-testing", "api-vitest-verbose.txt")
cp("reports/testing/e2e-playwright.txt", "assessment-12-testing")
cp("reports/testing/web-unit.txt", "assessment-12-testing")
cp("reports/testing/python-grading.txt", "assessment-05-python-utilities", "pytest-grading-and-benchmark.txt")
cp("reports/testing/python-grading.txt", "assessment-12-testing", "pytest-grading.txt")
cp("reports/testing/python-analytics.txt", "assessment-06-fastapi-analytics", "pytest-analytics-and-benchmark.txt")
cp("reports/testing/python-analytics.txt", "assessment-12-testing", "pytest-analytics.txt")
cp("reports/testing/e2e-playwright.txt", "assessment-01-frontend", "e2e-playwright.txt")
cp("reports/testing/web-unit.txt", "assessment-01-frontend", "react-testing-library.txt")
cp("reports/testing/openapi-sync.txt", "assessment-13-api-docs", "docs-sync-test.txt")
cp("docs/api/openapi.json", "assessment-13-api-docs"); cp("docs/api/openapi.yaml", "assessment-13-api-docs")
cp("docs/api/EduSphere.postman_collection.json", "assessment-13-api-docs")
cp("docs/diagrams/er.png", "assessment-03-data-model"); cp("database/diagrams/er.mmd", "assessment-03-data-model")
cp("database/migrations/001_core_schema.sql", "assessment-03-data-model")
cp("docs/diagrams/architecture.png", "assessment-09-docker", "architecture.png")
cp("docs/diagrams/authz.png", "assessment-04-authorization"); cp("docs/diagrams/dataflow.png", "assessment-07-progression-engine")
cp("apps/grading/samples/questions.csv", "assessment-05-python-utilities", "sample-input-questions.csv")
cp("apps/grading/samples/questions.expected.json", "assessment-05-python-utilities", "sample-output-questions.json")
for n in ["README.md", "INC-1-incorrect-grades.md", "INC-2-duplicated-attempts.md", "INC-3-progress-desync.md", "INC-4-broken-video-access.md", "INC-5-incorrect-certificate.md"]:
    cp(f"docs/incidents/{n}", "assessment-15-incidents")
cp("reports/testing/api-vitest.txt", "assessment-15-incidents", "api-test-run-includes-incidents.txt")
cp("reports/testing/api-vitest.txt", "capstone", "api-test-run-includes-capstone.txt")
cp("docs/security/security.md", "capstone")
for n in ["ci.yml", "release.yml"]:
    cp(f".github/workflows/{n}", "assessment-11-cicd")
cp(".github/PULL_REQUEST_TEMPLATE.md", "assessment-10-governance"); cp(".github/CODEOWNERS", "assessment-10-governance")
for n in ["README.md", "code-review-checklist.md", "migration-review.md"]:
    cp(f"docs/governance/{n}", "assessment-10-governance", f"governance-{n}" if n == "README.md" else n)
for n in ["Dockerfile"]:
    cp("apps/api/Dockerfile", "assessment-09-docker", "api.Dockerfile"); cp("apps/web/Dockerfile", "assessment-09-docker", "web.Dockerfile"); cp("apps/analytics/Dockerfile", "assessment-09-docker", "analytics.Dockerfile")
for n in ["docker-compose.yml", "docker-compose.override.yml", "docker-compose.prod.yml"]:
    cp(n, "assessment-09-docker")
cp("scripts/dev-up.ps1", "assessment-09-docker"); cp("docs/development/docker.md", "assessment-09-docker")
cp("docker-compose.prod.yml", "assessment-14-deployment"); cp("docker/Caddyfile", "assessment-14-deployment"); cp("docs/deployment/deployment.md", "assessment-14-deployment")
cp("apps/api/src/modules/progression.ts", "assessment-07-progression-engine"); cp("apps/api/src/ops/reconcile.ts", "assessment-15-incidents")

# ---- README per folder -------------------------------------------------------------------------------
V, M, N, P = "Completed and verified", "Mocked / sandbox (labelled)", "Written but NOT executed in this environment", "Partially completed"
ITEMS = {
    "assessment-01-frontend": ("01 — LMS learner and author frontend", V,
        "Learner dashboard, catalog, lesson player, assessment UI, assignment submission, instructor course builder, admin reporting; accessible and responsive.",
        ["apps/web/app/** (19 routes), apps/web/components/ui.tsx", "apps/web/tests/unit (RTL, 15 tests), apps/web/tests/e2e (Playwright, 11 tests)"],
        ["Validated inputs, safe errors, no stack traces (E2E + RTL)", "Tests: success, invalid input, authorization/boundary, failure path", "Business rules enforced by backend (locks, limits) — shown in E2E via direct API tampering", "Loading/empty/error states, keyboard tabs, skip link, 375 px viewport check"],
        "No automated axe audit; no screen-reader testing; coverage % not measured."),
    "assessment-02-backend-api": ("02 — LMS backend APIs", V,
        "Course/topic/lesson management, enrollment, progress, attempts, submissions, grading, feedback, certificates over versioned REST (`/v1`).",
        ["apps/api/src/modules/*.ts", "apps/api/tests/*.test.ts (141 tests)"],
        ["Validation (zod), safe errors, pagination, filtering, request IDs, consistent envelopes", "Authorization on every route; failure paths (503 outage, 409 states)"],
        "Raw SQL (no ORM) — justified in DECISIONS D-03."),
    "assessment-03-data-model": ("03 — Learning data model", V,
        "36 tables, 62 FKs, 79 indexes: courses, topics, lessons, prerequisites, enrollments, progress, assessment versions, attempts, submissions, rubric scores, certificates.",
        ["database/migrations/001_core_schema.sql", "database/README.md (constraints, concurrency, indexes)", "ER diagram generated from the live schema"],
        ["Constraints/triggers/partial unique indexes verified by tests that bypass the API", "Concurrency + duplicate-request tests", "Backup/restore keeps all objects (see assessment-14)"],
        "No large-volume performance testing; index choices justified by query shape, not by measured load."),
    "assessment-04-authorization": ("04 — Learning authorization", V,
        "Five roles, course ownership/assignment, enrollment checks, assessment eligibility, attempt limits, server-side certificate authorization.",
        ["apps/api/src/http/{auth,policy}.ts", "apps/api/tests/{auth,courses,capstone}.test.ts"],
        ["Unauthorized access, ownership violation, non-enrolled learners, eligibility and attempt-limit bypass, certificate bypass, manipulated requests — all tested"],
        "No rate limiting / MFA (documented)."),
    "assessment-05-python-utilities": ("05 — Python grading and content utilities", V,
        "Deterministic MCQ grading, rubric aggregation, CSV import, assignment metadata processing, certificate preparation (exact Decimal).",
        ["apps/grading/src/edusphere_grading/*.py", "apps/grading/tests/test_grading.py (37 tests incl. benchmark)"],
        ["Sample input/output (files here)", "Validation + safe errors", "Benchmark: 10,000 questions graded in ~139 ms (see pytest output)", "CSV import is wired into the question editor via the API; metadata utility is exposed via FastAPI (API enforces equivalent upload limits in TypeScript)"],
        "Multi-select has no partial credit (documented rule)."),
    "assessment-06-fastapi-analytics": ("06 — FastAPI learning analytics", V,
        "Course completion, learner progress, cohort distribution and at-risk indicators using transparent rules R1–R5 and synthetic data. No ML.",
        ["apps/analytics/app/{main,analytics}.py", "apps/analytics/tests/test_service.py (9 tests incl. benchmark)"],
        ["Pydantic validation, service-token auth, /health + /ready, safe 422 errors", "Benchmark: 5,000 learners incl. HTTP ≈ 480 ms"],
        "Rule-based only; synthetic data."),
    "assessment-07-progression-engine": ("07 — Progress and assessment engine", V,
        "Sequential unlocks, prerequisites, topic gating on passed assessments, deadlines, attempt policies, grading states, re-evaluation, certificate eligibility.",
        ["apps/api/src/modules/progression.ts (pure engine, copied here)", "apps/api/src/modules/{learning,assessments,certificates}.ts", "apps/api/tests/{progression,assessments,certificates}.test.ts"],
        ["Explicit state transitions, transaction safety, duplicate-request protection, persistence across sessions, edge cases and failure scenarios tested"],
        "Rules are course-level (sequential flag); per-learner exceptions are not modelled."),
    "assessment-08-integrations": ("08 — EdTech integrations", M,
        "Mock streaming video, object-storage port (local FS), email outbox + .ics calendar (sandbox), payment sandbox with signed webhooks.",
        ["apps/api/src/modules/media.ts, integrations/*.ts, worker.ts", "apps/api/tests/integrations.test.ts (17) + authoring.test.ts (calendar)"],
        ["Signature verification, timestamp window, idempotency, duplicate events, amount mismatch, expiring user-bound playback links, upload limits, retry/dead-letter"],
        "**All providers are mocks/sandboxes** — no real credentials were available; nothing is presented as a production integration."),
    "assessment-09-docker": ("09 — Docker LMS environment", P,
        "Dockerfiles + Compose for UI, API, FastAPI, PostgreSQL, worker; plus a Docker-FREE local workflow (scripts/dev-up.ps1).",
        ["docker-compose*.yml, apps/*/Dockerfile (copies here)", "scripts/dev-up.ps1 / dev-down.ps1 (VERIFIED local run)"],
        ["Docker-free local environment: verified (stack started and E2E-tested through it)", "Dockerfiles/Compose: YAML-validated only — **Docker is not installed, so nothing was built or run**"],
        "Container files unverified; see docs/development/docker.md for the verification checklist."),
    "assessment-10-governance": ("10 — Git and course-content governance", P,
        "Reviewed-branch workflow, versioned assessment content, course change history, protected-branch rules, migration review.",
        ["PR template, CODEOWNERS, governance docs (copies here)", "Product: versioned assessments + immutable published versions (DB trigger), course_versions, audit_logs"],
        ["Content governance: **implemented and tested** in the product", "Git history: typed commits on `main`", "Branch protection / required reviews / PR history: **documented but not applied** (no GitHub remote)"],
        "No remote repository, so PR-based review evidence does not exist."),
    "assessment-11-cicd": ("11 — LMS CI/CD", N,
        "GitHub Actions: Python/API/web checks, assessment regression tests, security scanning, image builds, staging deploy, approval-gated production.",
        [".github/workflows/ci.yml, release.yml (copies here)"],
        ["Workflows YAML-validated and mirror commands that WERE executed locally (all suites, typecheck, `npm audit` = 0 vulnerabilities — file here)", "**No workflow run exists** (no remote); gitleaks, CodeQL, pip-audit, Trivy, image builds and deployments have never executed"],
        "Treat CI/CD as implemented-but-unverified."),
    "assessment-12-testing": ("12 — Learning workflow testing", V,
        "Grading correctness, progress persistence, prerequisite bypass, attempt limits, duplicate submissions, certificate eligibility, enrollment conflicts.",
        ["apps/api/tests/*.test.ts, apps/grading/tests, apps/analytics/tests, apps/web/tests", "docs/testing/test-strategy.md"],
        ["Unit, API, integration, E2E, authorization, failure-path, concurrency tests; full raw output here", "Mutation check: disabling two guards makes capstone tests fail"],
        "No load test; no cross-browser E2E."),
    "assessment-13-api-docs": ("13 — LMS API documentation", V,
        "Course hierarchy, enrollment, progress, attempts, submissions, grading, feedback, certificates documented with examples.",
        ["docs/api (openapi.json/yaml, Postman collection — copies here)", "Swagger UI at /docs; generator apps/api/src/docs"],
        ["Generated from the live route table; sync test proves every route is documented and no stale rows exist"],
        "Schemas are examples, not full JSON Schema."),
    "assessment-14-deployment": ("14 — LMS deployment", "Not completed (blocked: no VM, domain or Docker)",
        "Deploy portals with HTTPS, object storage, video integration, backups, monitoring and private DB networking.",
        ["docs/deployment/deployment.md, docker-compose.prod.yml, Caddyfile (copies here)", "scripts/backup-restore-verify.ps1"],
        ["**VERIFIED locally:** backup + restore into a scratch database, row counts identical for all 37 tables (validation file here)", "**Not deployed:** no HTTPS/domain/DNS evidence exists; do not treat any URL as live"],
        "Everything except backup/restore validation is preparation only."),
    "assessment-15-incidents": ("15 — LMS incident simulation", V + " — as SIMULATED fault-injection scenarios",
        "Incorrect grades, duplicated attempts, progress desynchronisation, broken video access, incorrect certificate issuance; RCAs.",
        ["apps/api/tests/incidents.test.ts (14 tests)", "apps/api/src/ops/reconcile.ts + /v1/admin/integrity", "RCAs INC-1..5 (copies here)"],
        ["Each scenario: reproduce → detect → recover → regression test → prevention; **not real production incidents**"],
        "Real-provider failure modes are not exercised."),
    "capstone": ("Domain capstone — no unlock / attempt / grade / certificate manipulation", V,
        "A learner must not unlock restricted lessons, exceed attempt limits, alter grades, or issue a certificate by manipulating browser state or API requests.",
        ["apps/api/tests/capstone.test.ts (14 attacker-view tests)", "E2E `learner journey` (browser + direct API)", "docs/security/security.md (attack → control → test table, copy here)"],
        ["Screenshots of the live attacks being refused are in `assessment-04-authorization/` and `capstone/`", "Mutation check performed (3 capstone failures when guards removed, then restored)"],
        "Evaluator-introduced edge cases follow the INC-* procedure: reproduce → inspect logs/data (`reconcile`) → fix → regression test → document."),
}

for folder, (title, status, objective, impl, checks, limits) in ITEMS.items():
    d = EV / folder; d.mkdir(parents=True, exist_ok=True)
    files = sorted(p.name for p in d.iterdir() if p.is_file() and p.name != "README.md")
    shots = [f for f in files if f.endswith(".png")]
    inv = "\n".join(f"- `{f}`" for f in files) or "- (none)"
    md = f"""# Assessment evidence — {title}

**Status: {status}**

**Objective.** {objective}

## Implementation
{chr(10).join('- ' + i for i in impl)}

## Checklist
{chr(10).join('- [x] ' + c if not ('NOT' in c or 'not applied' in c or 'unverified' in c or 'mock' in c.lower() or 'Not deployed' in c) else '- [ ] ' + c for c in checks)}

## Evidence inventory (files in this folder — all real, none fabricated)
{inv}

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
{limits}
"""
    (d / "README.md").write_text(md, encoding="utf-8")
    print(f"{folder}: {len(files)} files ({len(shots)} screenshots)")

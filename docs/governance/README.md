# Git & course-content governance (Assessment 10)

## Workflow
`main` is always releasable. Work happens on short-lived branches (`feat/…`, `fix/…`, `docs/…`, `db/…`), merged by **pull request only** using [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md).
Commits are small, imperative and typed (Conventional Commits: `feat(api): …`, `fix(db): …`). The repository history in this project follows that style (see `git log`).

## Branch protection (to configure on GitHub — documented, **not applied**: no remote exists yet)
Settings → Branches → rule for `main`:
- Require a pull request, **1+ approving review**, dismiss stale approvals, **require review from Code Owners** (`.github/CODEOWNERS`).
- Require status checks (strict / up to date): `Python`, `API`, `Web`, `E2E`, `Security`, `Migration review gate`.
- Require conversation resolution, linear history, signed commits (recommended), **no force pushes, no deletions**, include administrators.
- Environments: `staging` (no reviewers), `production` (**required reviewers**, deployment branches = tags `v*.*.*`).

## Course-content governance — implemented in the product (not only process)
| Need | Mechanism | Where |
|---|---|---|
| Versioned assessment content | `assessment_versions` (`draft → published → retired`); attempts bind to the version they started on | `modules/assessments.ts` |
| Published content immutable | DB trigger `guard_published_version` on questions/options; API returns `VERSION_IMMUTABLE` | `001_core_schema.sql` |
| Course change history | `course_versions` snapshots on each publish + `audit_logs` for every create/update/delete (actor, request ID, details) | `modules/courses.ts`, UI *Versions & history* |
| Review workflow | author `submit-review` → instructor/admin `publish`; authors cannot publish | tests: `an author can edit but cannot publish` |
| Who may change what | role + per-course staff assignment | `http/policy.ts` |

## Migration review
Migrations are append-only SQL (`database/migrations/NNN_*.sql`), checksummed by the runner (editing an applied file fails startup). CI job *Migration review gate* rejects PRs that modify/delete existing migrations. Reviewer checklist: [migration-review.md](migration-review.md). Code review: [code-review-checklist.md](code-review-checklist.md).

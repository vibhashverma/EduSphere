# Assessment evidence — 10 — Git and course-content governance

**Status: Partially completed**

**Objective.** Reviewed-branch workflow, versioned assessment content, course change history, protected-branch rules, migration review.

## Implementation
- PR template, CODEOWNERS, governance docs (copies here)
- Product: versioned assessments + immutable published versions (DB trigger), course_versions, audit_logs

## Checklist
- [x] Content governance: **implemented and tested** in the product
- [x] Git history: typed commits on `main`
- [ ] Branch protection / required reviews / PR history: **documented but not applied** (no GitHub remote)

## Evidence inventory (files in this folder — all real, none fabricated)
- `CODEOWNERS`
- `PULL_REQUEST_TEMPLATE.md`
- `assessment-versions-immutable.png`
- `code-review-checklist.md`
- `course-versions-history.png`
- `governance-README.md`
- `migration-review.md`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
No remote repository, so PR-based review evidence does not exist.

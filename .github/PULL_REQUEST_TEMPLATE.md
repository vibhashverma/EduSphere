## What & why
<!-- One or two sentences. Link the issue / assessment number. -->

## Type
- [ ] Feature  - [ ] Fix  - [ ] Refactor  - [ ] Docs  - [ ] Migration  - [ ] Course/assessment content rules

## Checklist (see docs/governance/code-review-checklist.md)
- [ ] Business rules are enforced **server-side** (no UI-only checks)
- [ ] New/changed endpoints validate input and are covered by authorization tests (incl. other-user / unenrolled cases)
- [ ] Tests added: success path, invalid input, authorization/boundary, at least one failure path
- [ ] If concurrency/duplicates matter: transaction/lock/unique-constraint reasoning documented
- [ ] `docs/api` regenerated (`npm run openapi -w apps/api`) — the docs-sync test passes
- [ ] No secrets, tokens or real personal data committed; `.env.example` updated if config changed
- [ ] **Migration** (if any): new file only (never edit an applied one), reviewed against docs/governance/migration-review.md, backward compatible with the running version
- [ ] Assessment content: published versions are immutable — a new version was created instead of editing

## Evidence
<!-- Paste test output / screenshots / request IDs from logs. -->

## Risk & rollback
<!-- What could break? How do we roll back? -->

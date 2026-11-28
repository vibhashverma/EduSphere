# Code review checklist

**Correctness & rules**
- [ ] Every business rule (unlock, limit, deadline, eligibility, grading permission) is enforced in the API/service, not only the UI
- [ ] State changes use explicit transitions; illegal transitions return 409 `INVALID_STATE`
- [ ] Money/score math is exact (Decimal / integer cents); no float comparisons for grades

**Security**
- [ ] Authorization: role gate **and** resource-level check; other users' objects → 404; no IDOR via ids in body/query
- [ ] All input validated with zod/Pydantic; SQL parameterised; no string-built SQL from input
- [ ] No secrets/PII in code, logs, errors or fixtures; error responses carry no stack/SQL
- [ ] New endpoints have authz tests for: anonymous, wrong role, wrong owner, unenrolled

**Data integrity & concurrency**
- [ ] Multi-step writes share one transaction; locks/unique indexes documented for races and retries
- [ ] Idempotent where clients/jobs may retry; external calls are *outside* locks; non-idempotent calls are never blindly retried
- [ ] New queries have supporting indexes; no N+1 (use joins/aggregates); lists are paginated

**Quality**
- [ ] Tests: success, invalid input, authorization/boundary, failure path (+ concurrency if relevant); `tsc`/lint clean
- [ ] OpenAPI row + example added; docs-sync test green; README/DECISIONS updated for non-obvious choices
- [ ] Accessibility: labels, keyboard path, visible errors, loading/empty/error states

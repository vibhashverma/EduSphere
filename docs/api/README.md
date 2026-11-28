# API documentation (Assessment 13)

| Artifact | Path / URL |
|---|---|
| OpenAPI 3 (JSON) | [`openapi.json`](openapi.json) — served live at `GET http://localhost:4010/openapi.json` |
| OpenAPI 3 (YAML) | [`openapi.yaml`](openapi.yaml) |
| Swagger UI | `http://localhost:4010/docs` |
| Postman collection | [`EduSphere.postman_collection.json`](EduSphere.postman_collection.json) — run **POST /v1/auth/login** first; it stores `{{accessToken}}` |

**88 operations** (86 + `/openapi.json` + `/docs`) are generated from the live Express route table (`npm run openapi -w apps/api`). `tests/api-docs.test.ts` fails if a route is added/removed without a doc row, so the spec cannot drift.

## Conventions
- Base path `/v1`. Auth: `Authorization: Bearer <accessToken>`; refresh via httpOnly cookie (`POST /v1/auth/refresh`).
- Success: `{ "data": …, "meta": { "page", "pageSize", "total", "totalPages" } }` (meta only for lists). Errors: `{ "error": { "code", "message", "details?", "requestId" } }`; every response has `x-request-id`.
- Pagination: `?page=1&pageSize=20` (max 100). Filtering: `?q=` search, `?free=true|false` (catalog), `?status=` (jobs/submissions), `?scope=all` (attempt history for graders).
- Status codes: 400 validation · 401 unauthenticated · 402 payment required · 403 forbidden (with machine codes below) · 404 not found/hidden · 409 conflict/state · 413 too large · 503 processing service unavailable (safe to retry).
- Machine codes you will meet: `LESSON_LOCKED` (+`details.reasons`), `NOT_ENROLLED`, `ATTEMPT_LIMIT_REACHED`, `DEADLINE_PASSED`, `LESSONS_INCOMPLETE`, `ATTEMPT_EXPIRED`, `VERSION_IMMUTABLE`, `ALREADY_GRADED`, `STALE_SUBMISSION`, `SELF_GRADING`, `SUBMISSION_LIMIT_REACHED`, `CERTIFICATE_NOT_ELIGIBLE` (+per-requirement `details`), `PAYMENT_REQUIRED`, `INVALID_SIGNATURE`, `AMOUNT_MISMATCH`, `PLAYBACK_DENIED`.

## Example: the core learning loop (curl)
```bash
B=http://localhost:4010
TOKEN=$(curl -s $B/v1/auth/login -H 'content-type: application/json' -d '{"email":"learner1@edusphere.test","password":"Passw0rd!"}' | jq -r .data.accessToken)
curl -s $B/v1/courses?pageSize=2 | jq .meta                                   # public catalog
curl -s -H "Authorization: Bearer $TOKEN" $B/v1/me/enrollments | jq '.data[0]'
curl -s -H "Authorization: Bearer $TOKEN" $B/v1/courses/$COURSE/learn | jq '.data.topics[].lessons[] | {title,state,reasons}'
curl -s -X POST -H "Authorization: Bearer $TOKEN" $B/v1/lessons/$LOCKED_LESSON/complete   # -> 403 LESSON_LOCKED
curl -s -X POST -H "Authorization: Bearer $TOKEN" $B/v1/assessments/$A/attempts            # eligibility, deadline, attempt limit
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' $B/v1/attempts/$ATT/submit -d '{"answers":[{"questionId":"…","selectedOptionIds":["…"]}]}'
curl -s -X POST -H "Authorization: Bearer $TOKEN" $B/v1/courses/$COURSE/certificate       # only if the server verifies all requirements
```

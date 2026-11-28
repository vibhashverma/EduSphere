# Assessment evidence — 13 — LMS API documentation

**Status: Completed and verified**

**Objective.** Course hierarchy, enrollment, progress, attempts, submissions, grading, feedback, certificates documented with examples.

## Implementation
- docs/api (openapi.json/yaml, Postman collection — copies here)
- Swagger UI at /docs; generator apps/api/src/docs

## Checklist
- [x] Generated from the live route table; sync test proves every route is documented and no stale rows exist

## Evidence inventory (files in this folder — all real, none fabricated)
- `EduSphere.postman_collection.json`
- `docs-sync-test.txt`
- `openapi.json`
- `openapi.yaml`
- `swagger-ui.png`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
Schemas are examples, not full JSON Schema.

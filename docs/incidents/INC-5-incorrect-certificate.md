# INC-5 — Incorrect certificate issuance (simulated)

**Scenario.** (a) A learner earns a certificate; later an assessor revises their assignment grade below the pass mark after an academic-integrity appeal. (b) A certificate row is inserted outside the API (bad script) for a learner who completed nothing.

**Impact if unchecked.** A valid-looking, publicly verifiable credential exists for someone who no longer (or never) met the requirements.

**Reproduction.** `incidents.test.ts › INCIDENT 5 …` (full journey → revise grade with a reason; raw `INSERT INTO certificates`).

**Evidence.** After the revision: audit action `grade.revision_invalidates_certificate` is written, **every admin receives a `certificate.review` notification**, and `reconcile` returns `certificate_without_eligibility` with `lessons_missing / assessments_unpassed / assignments_unpassed` counts (e.g. `assignments_unpassed: 1`). The certificate still verifies as valid until an admin decides; `POST /certificates/{id}/revoke` flips `GET /certificates/verify/{code}` to `valid:false` and clears the finding. For (b): `lessons_missing:3, assessments_unpassed:1, assignments_unpassed:1`.

**Root cause (class).** Eligibility is evaluated *at issuance time*; later changes to its inputs (grade revisions, rule changes) or out-of-band writes can invalidate it with no signal. A product decision is required about what should happen automatically.

**Decision & fix.** Do **not** auto-revoke (a human must weigh an appeal outcome); instead make the situation impossible to miss: audit + admin notification on any revision that fails a learner holding a certificate, a read-only integrity check for the invariant, and an audited revoke action. Issuance itself is hardened: one `computeEligibility()` used by the endpoint and re-run under the enrollment row lock; `UNIQUE(user_id, course_id)` and `UNIQUE(enrollment_id)`; request body ignored (capstone tests); Python service failure ⇒ 503 with no state change.

**Regression tests.** `a grade revised below the pass mark after issuance is flagged…`, `a certificate inserted outside the API…is detected`, `certificate eligibility & issuance (server-side)` (9 tests), `capstone: certificate issuance`.

**Prevention.** Scheduled `reconcile`; CODEOWNERS review required on `certificates.ts` and `assessments.ts`; revocation and issuance are in `audit_logs` with request IDs.

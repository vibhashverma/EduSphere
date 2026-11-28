# Security design & capstone verification

## Capstone requirement
> A learner must not unlock restricted lessons, exceed attempt limits, alter grades, or issue a certificate by manipulating browser state or API requests.

Enforced entirely on the server; the UI only renders server decisions. Proof: [`apps/api/tests/capstone.test.ts`](../../apps/api/tests/capstone.test.ts) (14 tests, the attacker's view), plus E2E `learner journey` (browser + direct API), and mutation checks (see "How the tests were validated").

| Attack | Control | Test |
|---|---|---|
| Call `POST /lessons/{locked}/complete` with `{unlocked:true}`; open a locked lesson URL; `PUT position` on locked lesson | Unlock state recomputed from DB per request; extra fields ignored; 403 `LESSON_LOCKED` + reasons; content never returned | `capstone: restricted lessons`, E2E `locked out of later lessons` |
| Skip ahead / out-of-order completion | Sequential rule + prerequisites + topic gate (`PREVIOUS_TOPIC_ASSESSMENT_NOT_PASSED`) | `skipping ahead…`, `progression.test.ts` |
| Edit course structure to remove locks | Course editing needs role + course ownership/assignment | `a learner cannot edit course structure…` |
| Exceed attempts: parallel starts, retry storms, cancel/re-enroll, `maxAttempts` in body | Enrollment row lock, idempotent start, unique + partial unique indexes, limit read from DB; re-enrolling keeps history | `limit is enforced for sequential, parallel and cancel-then-retry patterns`, `learners cannot raise max attempts` |
| Alter grades: `scorePct/passed/status/points` in submit body; PATCH/PUT attempts; grade or regrade as learner/other assessor/self | Score is computed server-side from stored answers; no write routes for attempts; grading requires course assessor/instructor, not self, latest version, rubric-complete | `score/passed/status fields supplied by the client are ignored`, `a learner cannot grade…`, `self-grading is blocked`, `an assessor not assigned to this course cannot grade` |
| Overwrite answers after seeing the result | Submit is idempotent; status machine | `resubmitting a graded attempt…cannot change the score` |
| Tamper with the answer key in the DB | Trigger makes published versions immutable | `database triggers/constraints also protect…` |
| Force a certificate: forged body, direct create/PUT routes, self-promote enrollment to `completed`, unenrolled/anon caller | Only `POST /courses/{id}/certificate`; eligibility from DB under lock; body ignored; enrollment status only changes inside issuance | `capstone: certificate issuance` (3), `certificates.test.ts` (10) |
| IDOR on attempts/submissions/files/notifications | Ownership in the WHERE clause; 404 for others | `other users cannot read or submit someone else's attempt`, file/notification tests |

## Authentication & sessions
HS256 JWT (15 min), `alg=none`/forged/expired tokens rejected (tested). Passwords: bcrypt (cost 10). Login errors are identical for unknown user and bad password; failed logins audited (email masked). Refresh tokens: random 256-bit, stored **hashed**, rotated on every use, **family revoked on reuse**, httpOnly + SameSite=Lax (+Secure in production). Disabling a user revokes sessions; roles/status are re-read each request so changes are immediate. Self-registration yields only `learner` even if roles are sent.

## Input & output safety
zod validation on every body/query; malformed ids → 404 (no format leak); parameterised SQL everywhere (search wildcards escaped; tested with `'; DROP TABLE`); JSON body limit 1 MB; uploads: allow-listed types, 5 MB, sanitised names, `x-content-type-options: nosniff`, `attachment` disposition, storage-key traversal guard; errors never include stack traces or SQL (tested). `helmet` headers; CORS restricted to the configured origin with credentials.

## Secrets & data
`.env` is git-ignored; only `.env.example` (placeholders) is committed; config validated at start (names only in error messages); logs redact authorization/cookies/passwords/tokens; audit `details` carry ids and metadata, not credentials. All data in the repo is synthetic (`@edusphere.test`).

## Integrations
Webhooks: HMAC-SHA256 over `t.rawBody`, 5-minute tolerance, `timingSafeEqual`, `(provider,event_id)` idempotency, amount verification, rolled back on mismatch so a corrected redelivery works. Video: HMAC, 5-min expiry, bound to asset + user. Sandbox pay endpoint disabled when `NODE_ENV=production`.

## Known limitations (honest)
No rate limiting / lockout on login (recommended: reverse-proxy limits; not implemented). No CSRF token (mitigated by Bearer header for APIs and SameSite=Lax cookie only valid at refresh). No MFA. HTTPS/HSTS exist only in the (unexecuted) Caddy config. Redis-based revocation lists not used (refresh families are in Postgres). Dependency scanning (`npm audit`, `pip-audit`, gitleaks, CodeQL, Trivy) is configured in CI but **has not run** (no GitHub remote); local `npm audit` result is in `evidence/assessment-11-cicd/`.

## How the tests were validated
Beyond passing, the suite was **mutation-checked**: temporarily disabling the lesson-lock guard and the attempt-limit guard made the capstone tests fail (3 failures), then the code was restored.

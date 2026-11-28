# INC-4 — Broken video access (simulated; MOCK provider)

**Scenario.** (a) A page left open for an hour tries to stream with a stale playback link. (b) A newly registered video never leaves `processing` because the provider job failed. (c) A playback URL is copied to another account.

**Impact if unchecked.** Learners see an unexplained blank player; support cannot tell a permission problem from a processing problem; leaked links grant access.

**Reproduction.** `incidents.test.ts › INCIDENT 4 …` — token minted with `now = 1 h ago`; job forced to `dead`; the instructor's URL replayed with the learner's `uid`.

**Evidence.** (a) `GET /v1/stream/{asset}` → **403 PLAYBACK_DENIED**; re-fetching the lesson mints a new URL that returns 200. (b) lesson payload shows `playback:{status:"processing", url:null}`; `reconcile` → `video_not_ready`; `/admin/jobs?status=dead` shows the failing `process_video` with `last_error`; requeue → `ready`. (c) 403 (token is HMAC over `asset.user.exp`).

**Root cause (class).** Signed, expiring links fail closed by design, but a client that caches the URL has no recovery path; and asynchronous processing creates an intermediate state that must be visible rather than looking like an error.

**Fix / controls.** Short-lived (5 min) user-bound HMAC links verified with `timingSafeEqual`; the player (`MockPlayer`) shows distinct messages for *processing* vs *expired link* and tells the user to reload (which re-issues); lessons are only returned (with a link) after enrollment + unlock checks; the job is retry-safe and dead jobs have a controlled requeue path (`POST /admin/jobs/{id}/retry`).

**Regression tests.** `expired playback links fail closed…`, `an asset that never became ready…recovers via admin requeue`, `playback links are bound to the requesting user`, `a locked video lesson gives no playback link`, signing unit tests.

**Honesty note.** The provider is a mock; the *contract* (signed, expiring, user-bound URLs; async processing state) is what a real CDN would require, but real-provider failure modes (DRM, regional blocks, manifest errors) are not exercised.

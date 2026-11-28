# Assessment evidence — 08 — EdTech integrations

**Status: Mocked / sandbox (labelled)**

**Objective.** Mock streaming video, object-storage port (local FS), email outbox + .ics calendar (sandbox), payment sandbox with signed webhooks.

## Implementation
- apps/api/src/modules/media.ts, integrations/*.ts, worker.ts
- apps/api/tests/integrations.test.ts (17) + authoring.test.ts (calendar)

## Checklist
- [x] Signature verification, timestamp window, idempotency, duplicate events, amount mismatch, expiring user-bound playback links, upload limits, retry/dead-letter

## Evidence inventory (files in this folder — all real, none fabricated)
- `calendar-ics-sandbox.png`
- `jobs-and-email-outbox.png`
- `media-tab-mock-labels.png`
- `mock-video-player.png`
- `notifications.png`

## Verify yourself
`bash scripts/run-all-tests.sh` · `powershell -File scripts/dev-up.ps1` · see the repository README. Raw outputs: `reports/testing/`.

## Limitations
**All providers are mocks/sandboxes** — no real credentials were available; nothing is presented as a production integration.

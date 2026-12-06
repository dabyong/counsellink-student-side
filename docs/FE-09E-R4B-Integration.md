# FE-09E Student integration candidate

Main baseline 8420ade49ed6990eb391007576477d3ff4c7d555. Replayed exactly six verified notification file blobs from 978c8a7c98de6c9b3b2078f777f20752aebdbd03; all six previous blob IDs match the accepted base. Student consent PR #6 is merged. No package, lockfile, authentication, proxy or API changes.

## Acceptance gate

Source/tree checks only; full builds and browser integration not executed. Run pinned Node/npm/TypeScript 3.5.3, npx tsc --noEmit -p tsconfig.app.json, npm run build and configured Jasmine transfer specs locally. Preserve logs.

Existing proxy forwards /api and /health only; legacy login uses a bearer token, while R4B requires a matching same-origin Guidance browser session and CSRF. Do not weaken authorization or invent a dual-session workaround. Verify supported adapter routing, login/session integration and actor isolation before authenticated acceptance.

Exercise fictional proposals: AwaitingCounselor view only, AwaitingStudent accept/decline, committed/expired/invalidated receipt distinction, stale version, wrong actor, session changes, ambiguous outcome refresh, same booking/schedule after commitment, paginated historical notices and current proposal refresh. Preserve existing ordinary booking, acceptance, drafts, rescheduling and follow-up behavior.

API baseline 9a0ab2d58129c868a4a7e99c21e1e9d4ca6ebd39. R4B stays off. Receipts 008–011, approved restricted serving profile and flags, positive two-identity runtime verification, outstanding near-start/concurrency coverage and institutional clearance remain activation gates. R1B T03 and T19 remain unresolved.

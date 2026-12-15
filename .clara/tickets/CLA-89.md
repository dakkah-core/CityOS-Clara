---
id: CLA-89
title: Keep Program assistant and saved-view browser bundle within budget
type: task
status: in_progress
priority: p1
assignee: qahtani1979
labels: [program-tracker, web, performance]
rank: i0jl
created: 2026-12-15T02:28:42Z
updated: 2026-12-15T03:38:01Z
started: 2026-12-15T02:28:51Z
---

The web bundle acceptance check currently fails: `node scripts/build-web.mjs --check` reports a 124.2 KB gzip first load against the existing 100 KB budget and reports Zod bundled in the browser. Current browser imports reach Zod through assistant status/SSE validation (`web/client/http.ts` -> `library/assistant/types.ts`) and saved-view diagnostic filename validation (`web/views/program/saved-views.tsx` -> `library/model/schemas.ts`). Keep server-side Zod schemas authoritative. Add a browser-safe validation boundary for assistant status/events and use the existing pure slug pattern for the diagnostic delete guard, with parity tests proving strict keys, limits and malformed payload rejection do not weaken. Bring `node scripts/build-web.mjs --check` back within its existing budgets.

## Acceptance criteria
- [x] The browser does not bundle Zod; `node scripts/build-web.mjs --check` passes the 100 KB first-load and 60 KB lazy-chunk limits.
- [x] Browser assistant status/event validation remains strict and bounded, with focused tests cross-checking valid and invalid wire fixtures against server schemas.
- [x] Saved Program view diagnostic deletion still refuses unsafe names, using a browser-safe shared name predicate.
- [x] Program, assistant and static browser journeys pass on a fresh build; generated docs and tracker record final bundle sizes and verification.

## Handoff

Browser Zod removal and strict wire-parity tests pass; fresh build is 94.1 KB first-load, and static plus Program/assistant browser journeys pass. The dispatch log records the interrupted broad checks and their unrelated Windows/formatting blockers.

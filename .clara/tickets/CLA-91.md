---
id: CLA-91
title: "CT-12: Integrate selected-board Program membership in Clara work views"
type: task
status: in_progress
priority: p1
assignee: qahtani1979
labels: [program-tracker, web]
rank: i0k1
created: 2026-12-15T06:13:07Z
updated: 2026-12-15T06:38:39Z
started: 2026-12-15T06:13:16Z
---

Add explicit current Program membership navigation and filtering to Clara work views using bounded selected-board reads. Preserve native board ranking and ticket operations; disclose unknown, omitted and stale results. Do not infer historical membership or cross-board identity.

## Acceptance criteria

- [x] Provide a bounded selected-board membership adapter with explicit unknown and omission states and no per-card requests.
- [x] Integrate accessible membership and navigation in Board, Backlog and Sprint without changing native ordering or ticket writes.
- [x] Verify route behavior, refresh, permissions, partial results and static limitations using isolated tests and browser journeys.
- [x] Record evidence and remaining Review, Activity, Insights and Brain scope in the tracker.

## Handoff

Implemented opt-in bounded current membership for Board, Backlog and Sprint; selected Review, Activity and live Brain ticket notes use a current-only lookup. Insights preserves historical metrics. Static inline membership is explicitly unavailable. Three unit tests and four isolated browser journeys pass, including refresh, missing data, replay exclusion and no writes. Typecheck, build and scoped Biome pass. Historical membership, release scope, archived Brain and target accessibility remain open.

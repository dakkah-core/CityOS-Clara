---
id: CLA-97
title: "CT-14: Refresh bounded Program context on resumed work"
type: task
status: in_progress
priority: p2
assignee: qahtani1979
labels: [program-tracker, context]
rank: i0ld
created: 2026-12-15T07:41:40Z
updated: 2026-12-15T08:09:34Z
started: 2026-12-15T07:41:46Z
---

## Acceptance criteria

- [x] Refresh only exact linked ticket context and supersede stale observations
- [x] Withhold source metadata and verify changed or unavailable context

## Handoff

Resume and planner use bounded exact-ticket context; source metadata withheld and missing or unavailable observations supersede prior context. Focused tests pass.

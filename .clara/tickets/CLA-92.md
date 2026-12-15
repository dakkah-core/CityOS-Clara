---
id: CLA-92
title: "CT-04/08: Validate isolated scoped membership and baseline candidate"
type: task
status: in_progress
priority: p1
assignee: qahtani1979
labels: [program-tracker, model]
rank: i0k9
created: 2026-12-15T06:40:06Z
updated: 2026-12-15T08:09:37Z
started: 2026-12-15T06:40:24Z
---

Implement a pure selected-board candidate contract for scoped membership, immutable baseline transitions, relationships and weighted progress. Keep it separate from the v1 portfolio and storage; no migration or authority switch.

## Acceptance criteria

- [x] Validate selected-board references, unique scoped memberships, hierarchy and directed associations.
- [x] Compute scope progress with explicit unknowns, dispositions and full-scope weighted semantics.
- [x] Reject baseline changes/deletion and unsafe transitions; test multiple scopes, races in meaning, deep hierarchies and numeric boundaries.
- [x] Record isolated evidence and remaining identity, authority and persistence gates.

## Handoff

Scoped candidate validates transitions, equal initial units, denominator changes and immutable baselines. No runtime activation or CityOS mapping.

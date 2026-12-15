---
id: CLA-96
title: "CT-10/11: Rehearse isolated source exchange and rollback"
type: task
status: in_progress
priority: p1
assignee: qahtani1979
labels: [program-tracker, exchange]
rank: i0l5
created: 2026-12-15T07:41:31Z
updated: 2026-12-15T08:09:31Z
started: 2026-12-15T07:41:39Z
---

## Acceptance criteria

- [x] Preserve exact source and target bytes and require reviewed mappings
- [x] Reject stale or tampered plans and rollback conflicts

## Handoff

Scalar-only pure plan and disposable disk rehearsal verify exact bytes, conditional apply, readback and rollback conflicts. No live exchange or durable multi-file recovery.

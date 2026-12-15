---
id: CLA-95
title: "CT-03/06: Validate isolated board identity and registry proposals"
type: task
status: in_progress
priority: p1
assignee: qahtani1979
labels: [program-tracker, identity]
rank: i0kx
created: 2026-12-15T07:41:23Z
updated: 2026-12-15T08:17:41Z
started: 2026-12-15T07:41:29Z
---

## Acceptance criteria

- [x] Bind initialization and fork proposals to exact config bytes and revision
- [x] Reject ambiguous or unauthorized selected replicas without live identity writes

## Handoff

Fixture-only identity and selected snapshot join cover authorized locators, matching UUID/version, same-key boards, missing/archive/duplicate and stale inventories. Real path authority remains open.

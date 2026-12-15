---
id: CLA-93
title: "CT-07: Guard owner-routed ticket edits by observed file tag"
type: task
status: in_progress
priority: p1
assignee: qahtani1979
labels: [program-tracker, ownership]
rank: i0kh
created: 2026-12-15T06:48:09Z
updated: 2026-12-15T08:09:39Z
started: 2026-12-15T06:48:20Z
---

Implement a person-only selected-board guarded ticket edit using existing title, move and assign policies. Preserve original expected file tag across retries; no portfolio writes or cross-file atomicity claim.

## Acceptance criteria

- [x] Check normalized live ticket identity and exact observed tag inside each transaction attempt.
- [x] Reuse existing update, move and assign policy and event logic; reject archive and malformed states.
- [x] Test stale/no-op, concurrent edits, policy refusal and preservation of unrelated files.
- [x] Record scoped evidence and remaining adapter/ownership limitations.

## Handoff

Guarded ticket policy, stale and no-op checks and review recovery verified. Post-commit bookkeeping failures now warn without repeating a saved operation.

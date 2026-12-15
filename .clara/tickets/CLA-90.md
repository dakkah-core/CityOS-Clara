---
id: CLA-90
title: Batch selected-board ticket details for static export
type: task
status: in_progress
priority: p1
assignee: qahtani1979
labels: [program-tracker, performance, static-export]
rank: i0jt
created: 2026-12-15T03:39:13Z
updated: 2026-12-15T05:09:08Z
started: 2026-12-15T03:41:50Z
---

Add a bounded person-only selected-board multi-ticket detail read for static export. Reuse the existing ticket.get projection and share board/history work once per batch of at most 200 normalized IDs. Keep ticket.get caller and door behavior unchanged. Do not add path input, agent or MCP access, cross-board search, or a broad multi-section snapshot API. Return one exact Clara result or error per ID; common revision or tag changes must fail closed. Have export map results to its existing ticket.get answer keys. Benchmark Program, ticket detail and remaining snapshot phases separately with synthetic linked items and realistic ticket bodies, events and knowledge pages; record artifact bytes and browser load/parse time. The design-side local p95 suggestions (5 seconds for 100 tickets, 10 seconds for 400 after warmup and at least 10 runs) are provisional proposals, not accepted budgets. Do not claim performance for GitHub or remote adapters.

## Acceptance criteria

- [x] Document the operation contract, caller/door policy, deterministic ordering and duplicate-ID behavior; cap each request at 200 selected-board IDs and keep it person-only REST/SDK.
- [x] Reuse the single-ticket projection semantics and one board/history load; prove live, archived, dependency, epic and error results match ticket.get for the same selected board.
- [x] Fence common board revision and required file/path tags; a changed or unverifiable common state returns no mixed successful batch, while stable per-ticket errors remain attributable to their IDs.
- [x] Static export chunks requests and maps results to existing ticket.get answer keys, preserves the 2,000,000-byte Program-answer budget, and does not expose unrelated records, source URIs or document text.
- [x] Focused parity, race, actor/door, no-write and compatibility tests pass; legacy ticket.get behavior remains unchanged.
- [ ] Run at least 10 warmed local-disk benchmarks with representative links, ticket bodies, events and knowledge pages; report phase timings, serialized/HTML size and browser load/parse, and obtain owner acceptance for any timing target before calling performance complete.

## Handoff

Implemented and verified ticket.get_many plus shared ticket-source receipt and static-export byte-bounded splitting; criteria 1-5 are met. Criterion 6 remains open because proposed p95 budgets are unaccepted, current totals exceed them, and remote-adapter performance is unmeasured.

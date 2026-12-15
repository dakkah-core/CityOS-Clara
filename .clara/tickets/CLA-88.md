---
id: CLA-88
title: Integrate bounded OpenCodex proposals for Program schedule work
type: task
status: in_progress
priority: p1
assignee: qahtani1979
labels: [program-tracker, ai, provider]
rank: i0jd
created: 2026-12-14T19:34:52Z
updated: 2026-12-15T01:13:47Z
started: 2026-12-14T19:35:00Z
---

Implement the Clara-local CT-15 provider-backed assistant slice as a separate server-side Responses provider, not an AgentAdapter change. Keep it optional and local-server-only, select provider/model in machine-local nonsecret settings, and use one checked selected-board Program projection. Use only bounded, fenced context for one selected Program item, disclose exact scope/provenance and upstream transmission, and return a typed schedule-only proposal. Never execute model tools or write automatically; show a human-reviewed diff and apply only through program.save against the exact observed portfolio revision, with conflicts requiring reload and re-review. Keep direct-provider support, broader CLI/planning/agent surfaces, and CityOS authority mappings out unless separately evidenced.

## Acceptance criteria

- [ ] Local served UI can list currently available OpenCodex models, select one, stream a text/proposal response and cancel; the browser never sees provider credentials or talks directly to the gateway.
- [x] The server verifies model availability immediately before sending, enforces loopback-only/no-redirect routing, request/output bounds, SSE terminal/error semantics and safe redacted failures; static/hosted/agent access is refused.
- [x] Program context is built from one selected-board program.project observation for one exact item; source URI/document text and unrelated Program items are excluded, and disclosure shows provider/model, selected item, revisions/time, data categories and external routing.
- [x] Proposal output is validated as inert schedule_state/start_date/due_date for that exact item; no generic tool executes, and no board files change before explicit human Apply.
- [x] Apply rechecks the same item and portfolio revision and writes only those three Program schedule fields through program.save; stale/conflicting state refuses without auto-rebase, and ticket fields, relationships, parent/weight and snapshots remain unchanged.
- [x] Focused provider, preference path-security, local route, cancellation, proposal-validation, no-write and UI integration tests pass; docs distinguish the verified OpenCodex route from direct-provider support and retain unresolved CT-03/04 authority limits.

## Handoff

The final combined Program and assistant browser run now passes 14/14 on the built UI, including a coarse-pointer 390x844 assistant cancellation journey that checks disclosure, 16px question input, 40px touch reach and no proposal or write. This is a mocked SSE journey, not a successful live OpenCodex turn. Criterion 1 remains open: the local Clara-to-OpenCodex synthetic request refuses on response.metadata moderation data. Keep fail-closed behavior until the gateway semantics and Clara policy are documented and reviewed; do not discard the object to force success. Broader provider surfaces, retention/privacy and CT-03/04 authority remain open.

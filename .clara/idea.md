# CityOS Program Tracker inside Clara

## Purpose
Build the integrated CityOS Program Tracker experience inside Clara so program managers and engineering teams can plan, track, and review portfolio work using Clara's existing workflows.

## What it must do
- Continue using Clara's existing Node, TypeScript, and Preact framework. Keep file-based integration for this phase; consider a Rust bridge only if implementation evidence shows it is needed.
- Reconcile the applicable Program Tracker and Clara capabilities before claiming feature parity. Preserve existing Clara board, backlog, sprint, release, review, history, insight, Brain, notes, and agent workflows.
- Establish stable project, board, ticket, membership, source, and relationship ownership contracts. Keep each field authoritative in one place and make cross-board, stale, missing, and partial information explicit.
- Provide connected Program map, hierarchy, table, and schedule views with shared search and filtering, bounded results, keyboard access, and consistent selection. Keep progress rollups based on the full recorded scope, and distinguish progress, status, health, and unknown values.
- Resolve links against explicitly selected Clara boards, show canonical ticket values read-only where appropriate, and route edits through Clara's authorized operations with conflict handling.
- Support reviewed file-based exchange with isolated fixtures, provenance, unknown-field preservation, reconciliation, and rollback rehearsal. Do not migrate live data or change authority until separately reviewed.
- Integrate bounded, authorized Program context with Clara planning and agent workflows. Keep AI suggestions as proposals, disclose what context is sent, and require review for effects.
- Preserve the existing portfolio candidate, preview data, Program map, and Clara graph views while evaluating alternatives. Keep work local and web-based; do not connect to tracker master or production credentials, deploy, publish, or commit as part of planning.

## Acceptance direction
Produce an actionable plan with work areas, dependencies, acceptance evidence, risks, and open decisions. The plan remains a draft for a person to inspect and revise before any tickets are created.

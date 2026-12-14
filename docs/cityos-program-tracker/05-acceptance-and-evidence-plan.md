# Acceptance, evidence and parity plan

**Status:** proposed plan, 14 December 2026. Nothing here is a passed test, selected owner, approval, graph admission or deployed capability. Read alongside the [delivery plan](03-delivery-and-verification-plan.md) and [feature register](04-feature-integration-register.md).

## 1. Complete scope and evidence

The release must cover the agreed Clara and CityOS feature union in Clara's existing TypeScript/Node/Preact framework and file-based storage, not just an initial journey. This supersedes the earlier Rust-rewrite/SQLite assumption. Every required feature and contract needs an exact source, accountable owner, target, implementation and actual result. A candidate, scripted demo, fake agent, previous release or successful compile proves only what it exercised.

Version an acceptance ledger containing requirement/source/revision; identity and classification; owner and consumer; target, configuration and locale; baseline; preconditions; test and negative cases; expected/actual outcome; artifact/time; graph, source, build and toolchain hashes; failures, skips and unresolved gaps; reviewer and decision. Do not silently exclude required functionality or put secrets in evidence.

1. Freeze a Clara revision and enumerate actual operations, CLI commands/flags, MCP tools/resources/prompts/transports, SDK exports, HTTP routes, configuration, formats, transitions, views, adapters and tests. Resolve documentation/code drift; do not rely on a reported count.
2. Reconcile owner-selected CityOS requirements, source populations, task records, shell/Canvas contracts, rights and target profiles. Preserve source revisions and classifications. Full scope and task inventory remain open until owners establish them.
3. Map occurrences to stable requirements or retain distinct identities; record overlap, changed meaning, conflicts and compatibility. This folder's grouped register is not exhaustive coverage.
4. Pin Clara source, Node toolchain, dependencies, file format, target and tests for standalone acceptance. If a future Rust/Graph integration is selected, separately pin its infrastructure and graph/source closure, follow authorized admission and independently read back receipts; this is not a standalone prerequisite.
5. Before migration, inventory the selected tracker master and `.clara` boards read-only, preserve originals and lineage, coordinate owners and verify recovery. No production credential, master write or Graph operation is authorized by this plan.

## 2. Contract and parity checks

Run selected existing Clara tests on the pinned original implementation, recording environment, stand-ins, skips and results. Derive differential/golden vectors from observed behavior and contracts; do not weaken tests to pass a port. Compare outputs, validation, caller rights, errors and hints, events, ordering, side effects, cancellation and recovery for each applicable interface.

| Surface | Minimum coverage |
| --- | --- |
| Operations and rules | Valid/invalid transitions, claims, ranking, dependencies, sprint/release, conflicts, duplicates, events and no-op. |
| CLI | Applicable commands, flags, actor, JSON/human output, exits, help, completion and interrupted/error paths on selected OS. |
| REST and events | Authentication, permission, schemas, errors, versions, paging, live updates, reconnect and consistent owner reads. |
| MCP | Tools/resources/prompts and applicable transports; actor, disclosure, permissions and denial; actual selected clients plus doubles. |
| SDK and plugins | Public contracts, compatibility, setup; owner decision and migration for deliberate breaking changes. |
| Files and adapters | Selected `.clara` compatibility, unknown fields, attachments, event order, concurrent writes, locks and recovery. |
| Web | Applicable Clara and CityOS views, shared identity, selection, filters, errors, drafts and keyboard behavior in the selected shell. |
| Git, agents and checks | Real worktrees and commits, trust, process exit, review, stale reviewed commit, failed checks and selected real agent/OS. |
| Import/export and hosted/static | Selected formats and fields, duplicates, malformed inputs, authorization and partial failures; qualify modes separately. |

Required features left unresolved, deferred or excluded prevent full-parity claims. Record explicit compatibility decisions and migration instead of presenting unverified behavior as equivalent.

## 3. Data integrity and progress

Use isolated fixtures first, then an owner-selected authorized source. Independently read back successful transactions and preserve originals. Direct SQL does not replace the registered write owner.

| Case | Expected result |
| --- | --- |
| Complete siblings 100%, 50%, 0%, weights 1/1/1 | Parent = 50%, with basis and denominator. |
| Add fourth known 0% sibling, weight 1 | Existing weights stay 1; parent = 37.5%; scope change is visible. |
| Missing leaf progress or incomplete child inventory | Parent = unknown; a partial subtotal is labeled and not presented as complete. |
| Explicit 0% | Known zero, not unknown. A partial page is not a complete child set. |
| Shared task linked to two products | One stable identity and one primary rollup contribution. |
| Duplicate ID, hierarchy cycle, self-link or missing endpoint | Explicit rejection/conflict; no partial commit or source loss. |
| Dependency cycle or partial blocker list | Visible conflict or incomplete set, not an assumed empty set. |
| Two source records share name/code | Retain identities and show possible match; no unapproved merge. |
| Stale revision, concurrent writes, lost response and retry | No lost update or duplicate effect; return conflict or inquire after the same operation. |
| Interrupted migration, restart, backup and restore | Consistent recoverable state and independent readback; uncertain effects are not shown as confirmed. |
| Stale, superseded, unavailable or excluded source | Retain classification and lineage; do not fabricate facts or overwrite newer owner data. |

Also test reparenting, cancellation, scope change, unknown weights, numeric bounds/rounding, filtering, depth and paging. Capacity tests do not establish complete CityOS inventory.

## 4. AI and agents

Pin selected gateway/direct provider, model, adapter, configuration, permissions, context assembly, budget and source revision. Qualify OpenCodex and each direct provider only when actually available. Exercise real selected agents for sourced explanations, contradictory/missing evidence, proposed breakdowns, authorized application, disclosure, worktrees, run visibility, questions, cancellation/resume, checks, review and outcomes.

Include provider unavailability, refusal, quota, timeout, untrusted prompt injection, partial context and lost response. AI suggestions remain separate from facts, deterministic calculations and committed effects. A model's text, synthetic response or planned call is not evidence of an effect. Safeguards and review modes must match the selected actual agent and policy.

## 5. Exact-target journeys

1. Enter the Clara tracker and preserve selection, filters, camera, draft and exact return across map, table, board, details and Assistant. Qualify any later Engineering entry separately.
2. Navigate from program to nested task, dependency and source; distinguish observation, candidate, synthetic result, admitted graph and released behavior.
3. Update an eligible tracker item through Clara's file-backed operation layer, independently read its files and restart. Verify denied, stale, pending, rejected and uncertain states.
4. Plan, execute and review an authorized non-production task with an actual selected provider/agent; capture real checks without unauthorized publishing, pushing, deployment or master changes.
5. Qualify keyboard, screen reader, Arabic/RTL, text scaling, touch, reduced motion and named desktop/mobile targets. Automated checks and actual assistive/device observations are separate evidence.
6. Measure capacity against agreed budgets using representative authorized data. Partial reads, paging and unavailable sources must not silently change totals.

## 6. Release and retention

Record exact Clara source revision, file schema, toolchain, dependencies, locks, SBOM, rights and actual test/reviewer results. Reproduce the selected build where applicable. If a future CityOS graph-generated consumer is selected, separately record its graph admission, closure, source maps and reproducibility evidence. Verify migration, compatibility, backup, rollback and retention before any cutover. Do not retire existing viewer, data, boards, Graph, code or sources before replacement parity, consumers, lineage and recovery are established.

Deployment and publication remain separately user-reviewed. A candidate, fixture, passing isolated test or plan is not a release. List unresolved, unavailable, unsupported, failed and unrun requirements; each blocks a complete-coverage claim to the extent required.

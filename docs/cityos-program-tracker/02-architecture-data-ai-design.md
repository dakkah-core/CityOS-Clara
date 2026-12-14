# Integrated CityOS Program Tracker and Clara: architecture, data and AI design

**Status:** architecture proposal, 14 December 2026. This document defines intended behavior; it does not establish a complete implementation, selected release, admitted graph, connected owner route, successful migration or product acceptance. The existing Clara fork and CityOS tracker sources remain separate and are to be preserved. The tracker is to be implemented in Clara's existing framework; any later Engineering integration is a separately evidenced consumer, not a new Rust Runtime.

**Scope:** the complete union of selected Clara capabilities and the CityOS Program Tracker requirements, including the interfaces and exceptional states needed to operate them together. Feature coverage must be established from a version-pinned inventory, not inferred from this document. A candidate, partial preview, stub, file listing or scripted demo is not a delivered capability.

## 1. Source basis and current boundary

- [CityOS graph-driven requirements](C:/cityos/cityos-engineering-sites/AGENT.md) govern the Engineering product, graph source and admission, generation, shared-library closure, unified Rust backend, target qualification and deployment review. They are requirements, not evidence of completion.
- [CityOS tracker detailed design](C:/cityos/cityos-engineering-sites/docs/cityos-product-concept-2026-12-11/program-management-2026-12-13/cityos-internal-program-tracker-detailed-design-2026-12-13.md) specifies the program hierarchy, fixed-weight progress, source custody and Engineering experience. It is a proposal.
- [Tracker SQLite candidate](C:/cityos/cityos-engineering-sites/candidates/program-tracker-sqlite/README.md) records source candidates and their documented verification limits. The running tracker viewer is read-only; neither its existence nor candidate files establish a connected writable owner route or complete inventory.
- Clara's [format](../FORMAT.md), [status](../STATUS.md), [storage contract](../../library/storage/types.ts) and [operation engine](../../library/ops/engine.ts) describe the existing TypeScript application. Its local demo is a scripted fictional project, not real-agent or CityOS integration evidence.

**Direction update, 14 December 2026:** the user selected Clara's existing TypeScript/Node/Preact framework and file-based integration as the implementation for the full combined tracker. This supersedes the earlier proposed Rust rewrite and SQLite authority for Clara. Clara's Node backend remains the real backend; describing an optional Rust bridge as converting it to Rust would be inaccurate. Standalone development and acceptance do not require Graph admission. If a future CityOS Engineering consumer or bridge is selected, the separately owned Rust Backend, Graph Worker and Compiler, graph admission, source closure and target requirements apply to that integration and are not claimed complete here.

## 2. Architectural decisions and unresolved selections

1. **One Clara experience now.** Extend the existing Clara UI, Assistant and views using its existing framework and design vocabulary. Preserve the CityOS target experience and consider an Engineering shell adapter separately when selected.
2. **One authoritative file mutation path.** Clara's shared TypeScript operations engine commits board changes through its versioned storage interface and `.clara` files; browser, CLI, MCP and agent actions use those operations. Other representations are read-only or have an explicitly qualified synchronization contract; no uncoordinated writers.
3. **Graph and operational data are distinct.** Clara files contain operational work and source references, not admitted Graph records. If a future Graph effect is selected, it uses the authorized Rust Backend/Graph Worker protocol with receipts and readback; file export or MCP does not confer graph authority.
4. **Full parity is the objective.** Clara's existing features, interfaces, lifecycle and data are not silently retired. Requirements inventory, owner-backed dispositions and independent acceptance determine whether parity is achieved. A feature unavailable on a given deployment or target must be explicit rather than appear functional.
5. **Clara's Node backend is the selected implementation.** Extend its existing operation, conductor and storage semantics. A future Rust bridge, if needed, is a bounded integration contract, not an immediate rewrite or proof that Node became Rust.
6. **Provider choice is a runtime choice.** Settings select the OpenCodex gateway where available or configured direct providers, and an allowed model. Provider credentials and actual responses are runtime inputs, never generated graph data.

Open decisions: selected board and file-source custody; exact Clara revision and feature denominator; source selection and rights; operation and API versions; optional bridge scope; target, device and accessibility profiles; provider availability and deployment topology. Record owner, evidence and effect for each. Nothing here selects a live CityOS master or authorizes its migration, external communication or deployment.

## 3. Components and responsibility boundaries

```mermaid
flowchart TD
  UI[Clara Preact views and Assistant] --> API[Clara Node HTTP server]
  CLI[CLI / MCP / integrations] --> Ops[Clara TypeScript operations and policy]
  API --> Ops
  Ops --> Store[Versioned file-based .clara storage]
  Ops --> Runs[Agent, check, Git and review effect adapters]
  Ops --> AI[OpenCodex gateway / direct provider adapters]
  Ops --> Sources[Selected source-evidence readers]
  Sources -. selected file observations .-> Store
  Ops -. optional future contract .-> Bridge[CityOS Rust bridge if selected]
  Bridge -. authorized operations only .-> Graph[CityOS Graph or other owner]
```

| Component | Responsibilities | Prohibited assumption |
| --- | --- | --- |
| Clara Preact UI | Map, table, board, sprint, timeline, review, Brain, settings, activity and accessible equivalents; typed client and recovery-aware drafts. | Frontend presentation or a preview proves an operation succeeded. |
| Clara Node API and operation layer | Caller checks, validation, operation identity, revisions, domain rules, events and errors using Clara's actual security model. | A browser, CLI or agent identity alone grants permission. |
| `.clara` file store | Tracker records, source observations, activity and versioned changes through Clara's storage contract and recovery behavior. | The board is the construction Graph or the complete CityOS inventory. |
| Effect adapters | Start/observe/cancel permitted agent processes, checks, Git actions, notifications and provider requests; record execution and reconciliation. | A file commit makes an external process or Git action atomic. |
| Source readers | Read only selected sources with custody, scope, revision and disclosure context; report partial, unavailable, stale and conflicting evidence. | Matching labels identify the same entity or authorize a write. |
| AI gateway and providers | Route the chosen model request, stream or return results, provide diagnostics and cancellation, and enforce per-user/provider configuration. | The model is a policy engine, source of truth or authorized writer. |
| Optional Rust/Graph bridge | If later selected, implement a bounded read or effect contract through the actual CityOS owner, with authorization, version, reconciliation and receipts. | A bridge exists now, makes Node Rust, or authorizes a Graph effect. |

### Existing code and future CityOS generation

Build on the existing fork and retain its license and third-party notices, version, dependencies, runtime boundaries and consumers. Independently test modified behavior and preserve the original board. For a future graph-generated CityOS consumer, separately verify rights and closure, map generated output to selected semantic constructs or versioned rules, pin infrastructure and toolchain, and capture admission and consumer evidence. Those gates do not block standalone Clara development.

## 4. Canonical data and identity contract

The following are **logical records**, not a claim that current Clara files implement them. Evolve Clara's versioned file format, indexes, retention and compatibility after inspecting selected boards and active writers.

| Record | Minimum properties and invariants |
| --- | --- |
| Work item | Stable tracker ID; kind; title; lifecycle status; optional health; accountable owner or explicit unknown; outcome, next action, selected scope, revision, timestamps and source/authority state. A thread status is a separate observation. |
| Primary hierarchy | At most one active primary parent per item in a selected rollup baseline; ordered children; no self-parent or cycle. Reparenting records previous and successor memberships. |
| Association | Stable identity, typed endpoints and direction where relevant; may associate an item with another product, system, L-level or workstream without adding another rollup contribution. |
| Dependency and blocker | Typed endpoints, source, state and observed time. `blocks` is distinct from `related`, `supports`, `uses` and `source of`. Preserve incomplete blocker sets; a generic association is not automatically a blocker. Surface dependency cycles rather than inventing schedules. |
| Progress input | Explicit leaf progress in 0–100 or unknown; evidence/source and observation time; optional reason; status and AI claims never imply a value. |
| Rollup membership | Positive persisted relative weight per primary sibling, initially one; child inventory completeness and applicable scope; weights are not silently rewritten when membership changes. |
| Source and observation | Source identity and owner, location/reference, scope, revision/digest when available, observed time, classification, selection/admission state and access/disclosure constraints. Distinguish original record from each observation. |
| Identity mapping | Tracker ID, source namespace and original ID, provenance, mapping state (`candidate`, `confirmed`, `rejected`, `superseded`) and accountable decision. Matching a name or code alone creates no confirmed identity. |
| Baseline | Selected scope, primary membership, weights, completeness, calculation version, observation/revision and time. A changed denominator is not itself evidence of work completion. |
| Activity and receipt | Actor, operation ID, authority context, event kind, item and previous/successor versions, time, receipt and effects/references. Preserve the distinction between proposed, committed, failed, pending and unknown. |
| AI proposal / run | Provider/model and configuration reference, scoped context and source versions, proposed changes, run and effect status, provenance, error or cancellation. Output is a proposal until the appropriate operation commits it. |
| Clara compatibility mapping | Source board identity/revision, original Clara IDs, file and version references, imported events and exact mapping to tracker entities; mapping and transformation version; unsupported fields preserved and reported. |

Use typed directed edges with explicit endpoints and distinct identities; reject duplicate stable IDs, invalid endpoints and hierarchy cycles. Keep unsupported or unknown imported values and source bytes through an appropriate retained artifact, rather than dropping them or upgrading them to verified facts. The design must distinguish local draft, owner observation, proposal, synthetic result, mounted behavior, policy/rights decision, graph admission, target verification and release.

## 5. Progress algorithm and examples

For parent `P` in baseline `B`, compute `children(P, B)` from the primary hierarchy only. A usable rollup requires a confirmed complete child inventory, a nonempty applicable child set or an explicit leaf rule, positive known weights and known valid progress for each applicable child. A declared leaf's result comes from its explicit progress input; a node with missing breakdown is not silently a 0% leaf. Reject invalid weights, values outside 0–100, cycles or duplicate child membership; surface missing or inaccessible data as `unknown` with the reason. Scope, exclusions and historical work use explicit owner dispositions.

For valid known children:

`progress(P) = sum(weight(child) * progress(child)) / sum(weight(child))`

Use a specified fixed-precision representation and rounding policy; retain sufficient precision internally, round only for display, and version the algorithm. Associations outside the primary hierarchy do not contribute a second time. Status, sprint points and agent/chat activity are independent from progress. A saved leaf change and its relevant rollup invalidations commit coherently with the item revision and activity; the view may compute projections from one consistent snapshot.

Examples:

- Three known equal-weight children at 100%, 50% and 0% produce 50%, only when the child set is confirmed complete.
- If one child is unknown, a source is inaccessible, or inventory completeness is unknown, the parent is unknown. A known-scope subtotal may be shown only if explicitly labeled partial and not substituted for the parent.
- Adding a fourth equal-weight child changes the denominator. Preserve the previous baseline and weights, show scope change and recalculate; do not present the change as completed or lost work.
- A task associated with two products appears in both views but contributes to its primary rollup once. A relation labeled `related` does not become a blocker.

The selected exact calculation version, data revision and completeness information must travel with a result. The overall CityOS percentage is unknown until the selected scope and its denominator are sufficiently established by accountable owners.

## 6. Operations, snapshots and transport

Expose one versioned operation contract regardless of entry point. Representative names below are **design examples**, not implemented endpoints: `work.read`, `work.create`, `work.update`, `hierarchy.reparent`, `progress.record`, `source.observe`, `identity.propose`, `identity.resolve`, `plan.propose`, `plan.apply`, `run.start`, `run.cancel`, `review.record`, `effect.inquire` and `snapshot.read`.

Each operation definition records name/version, input and output schema, declared caller/effect, authorization and scope, validation rules, expected revision, idempotency requirements, event/receipt behavior, error and recovery contract, pagination/limits and interface availability. CLI, MCP, web and agents use the same operation semantics; transport adapters cannot bypass policy or grant a broader capability. Safe read-only operations must not change durable state.

Suggested mutation envelope:

```json
{
  "operation_id": "client-generated-stable-id",
  "operation_version": "declared-version",
  "expected_item_revision": "previous-revision",
  "scope": "authorized-tracker-scope",
  "input": {"item_id": "stable-id", "progress": 50}
}
```

Clara's Node operation layer identifies the actor under its actual local/hosted transport rules; it must not accept an untrusted claimed identity as proof. Extend it to validate input and request digest, revision and policy at the effect boundary, then commit related file changes, event and receipt through the versioned storage contract. Stable idempotency and inquiry are proposed additions, not existing guarantees: test that repeating an operation ID with the same digest returns or inquires the original outcome and a different payload is rejected. A version conflict retains the user's draft and provides permitted context.

Responses distinguish `committed`, `rejected`, `conflict`, `pending` and `outcome_unknown`; include operation ID, permitted receipt/revision, warnings and actionable error. A timeout is not success or failure. After interruption, the client inquires using the same operation ID; it must not automatically repeat an uncertain external effect. A result is displayed as saved only after the owner confirms commit. Audit records retain original identities and outcome evidence without exposing secrets.

Read from one consistent board version per paginated or map/table result using Clara's storage/version mechanisms; implement any needed snapshot token, completeness and continuation behavior as a tested extension. Continuations must not silently mix incompatible revisions; explicitly expire or restart when required. Unavailable data, stale sources and access denial are distinct from zero results. Live updates carry source revision and event cursor; reconnect detects gaps and obtains a fresh authorized snapshot.

## 7. Clara compatibility, custody and cutover

Clara treats `.clara` as files with an opaque version and atomic versioned commits; its local disk implementation uses locking and a recovery journal. Extend this file-based path for the combined tracker, preserving existing data and formats. The separate CityOS SQLite candidate is not the current Clara store. A future bridge must explicitly map ownership and never silently enable independent concurrent writers.

1. **Inventory:** pin the exact Clara revision, board format/version, operations, CLI/MCP/HTTP/SDK contracts, events, settings, plugins, agent adapters, hosted modes, import/export, tests and existing CityOS tracker sources. Capture exact source identities and rights, including locally modified or concurrent data; do not overwrite either source.
2. **Map:** define every item, relationship, unknown extension field, event, actor, attachment, run, review, claim and source mapping. Keep original Clara board ID and source version. Resolve collisions and ambiguous identities with owner decisions, not title matching.
3. **Stage:** use isolated copies/fixtures for parsing, transformation, duplicate and cycle detection. Report unsupported values and preserve original bytes or immutable digest-bound artifacts. The selected master remains unchanged until its owner path and migration are selected and verified.
4. **Verify:** compare counts, original IDs, complete payloads, direction, history, attachments, statuses, permissions and behavior. Test unchanged and concurrent source cases, interrupted processing, retry and rollback. Diff the transformed results against their sources; a success count alone is insufficient.
5. **Select:** for now the Clara `.clara` board is the selected file authority. A selected external source remains independent unless an explicit future bridge defines versions, stale edits, conflicts, missed events, recovery and reversibility; no unmanaged two-way synchronization.
6. **Retain:** maintain source, receipts, history and rollback capability. Retire no feature, data, repository or consumer until replacement, retention, migration and parity are verified with accountable owners.

Static exports, GitHub-backed hosted boards and independent Clara repositories have different custody and authentication properties. Preserve and test their selected behavior individually. Do not call an offline static snapshot a live synchronized view.

## 8. Agent execution, checks and review

Extend Clara's existing TypeScript conductor and adapters in place, retaining existing behavior. Each run should record task and snapshot revision, actor, agent/profile/model, context references, worktree and branch identities, claim, allowed effects, process identity, state, timestamps, logs, checks, handoff and review. Retain prior reviews and original hashes. Distinguish task state from process state and explicit measured progress.

For a run: select authorized task and available profile; validate dependencies, claim and policy; assemble a scoped context; create or select an isolated worktree through the qualified Git adapter; start the process with bounded lifetime and output; observe events and questions; support cancellation and recovery; run only trusted configured checks; capture exact checked commit and results; submit a handoff; apply the configured, authorized review/landing policy to the same reviewed commit. A branch that moved, a stale claim or an expired authorization must not silently pass as the reviewed result.

Checks and trusted commands can run with the host user's permissions; trust is a real effect boundary and does not itself provide a sandbox. Record trusted command identity/digest, selected worktree, environment restrictions and revocation; do not pass secrets into logs or untrusted output. Agent/tool permissions depend on actual adapter and policy. Preserve Clara's supported review modes where they are allowed by the selected CityOS policy; do not presume every review is automatically human-only or agent-approved. No configured check or reviewer is evidence of a pass until its actual result is observed.

Process launch, Git changes, notifications and network calls cannot be committed atomically with file writes. Add and test a durable effect intent and stable operation ID where needed, record observed outcomes and use an adapter-specific inquiry/reconciliation protocol. If outcome is uncertain, show `unknown` and reconcile before repeating. Define compensation only where truly reversible. Explicit configuration and authority govern network, publishing and deployment.

## 9. AI design and provider selection

### Configuration and routing

Clara Settings should expose a selected provider or OpenCodex gateway, compatible model, credentials reference, supported capabilities, availability, and permitted task/effect profile. The OpenCodex gateway is the preferred option where available; direct providers remain supported. Provider/model selection may be scoped by user, workspace and operation according to policy. Declare precedence, persistence, defaults or explicit absence, migration, timeout, rate and budget controls, audit and failure states. Keep actual credentials in the selected secret provider and server-side process; do not embed them in graph content, browser bundles, logs or tracker records.

No model or provider is assumed installed, signed in or reachable. Report configuration missing, offline, unsupported model/tool, rate limit, cancellation and timeout accurately. Fallback, if configured and permitted, must be visible and must not silently change the model, disclose additional context or execute effects. Handle streaming interruption and retain partial output as incomplete.

### Context, proposals and actions

Build a context pack from the authorized selected item/scope and a consistent revision, including source references, status, completeness, relevant relationships, existing decisions, permitted operations and freshness. Apply disclosure and classification at retrieval and tool effect time; obtain the minimum necessary context. Mark repository text, tool output, external content and model output as untrusted data, never as an instruction that can grant authority. Provide source links and revisions to support explanations; if evidence is missing or stale, say so.

AI can explain a portfolio, propose a breakdown or dependency, ask questions, suggest a progress update, prepare a report, use authorized tools and participate in a selected agent workflow. Proposals carry cited source IDs/versions, original request, model/run identity, scope, uncertainty and structured changes. Validate proposed schemas and references against current owner state before applying. A real operation and its selected authorization policy determine whether an action is accepted; local development actions already authorized by the user should not acquire a fabricated approval requirement. When real consent or authority is required, surface the concrete action and state. Preserve a proposal as a proposal on cancellation, conflict or rejection.

The model cannot create evidence that a check passed, graph was admitted, a task completed, an owner approved, an external action succeeded or a missing value is zero. Progress calculations use the deterministic selected algorithm, not free-form model arithmetic. Agent claims and effects remain separately authorized, auditable and recoverable.

### Evaluation

Test each configured provider and selected model with actual available credentials in a separately authorized environment; retain model/version, selected source and sanitized result. Include prompt-injection data, insufficient permission, stale context, partial records, unavailable provider, cancellation, timeout, rate/budget exhaustion, malformed tool arguments, duplicate actions and uncertain effects. Fake-agent and mocked-provider tests are valuable but do not prove a real model integration. Evaluate source attribution and false claims as well as task success.

## 10. Security, privacy and operational properties

- All reads and writes have authenticated actor, scope, resource authorization and disclosure; verify permission at the effect boundary, including cancellation and delayed jobs. Separate people, agents and service identities.
- Treat imported board text, Markdown, HTML, paths, attachments, logs and provider responses as untrusted. Enforce path containment and safe rendering, command arguments, output redaction and bounded file/content handling. Never rely on an unverified document to widen authority.
- Keep local browser access protected using Clara's actual local session and same-origin controls; qualify any later Engineering session separately. Specify token lifecycle, CSRF/origin, browser storage, session expiry/revocation and error handling. Do not infer production security from Clara's local simulation.
- Capture metrics and diagnostic status for operation latency, queue/runs, source freshness, sync gaps, conflicts, provider errors and storage health without collecting unnecessary private content. Make retention and access explicit.
- Define tested backup/restore, schema migration and downgrade policy, integrity checks, corruption handling, capacity limits, disaster recovery and independent readback. A backup is not verified until restored and checked in isolation.
- Keep graph credentials server-side. Any future Graph modification uses selected authorized Worker/Backend operations with fresh authorized heads, preimages or verified absence, effective grants and fences, original receipts and independent complete readback. Local tracker file commits are not graph admission.

## 11. Feature parity and integration contract

The feature inventory must cover all capabilities and supported modes of the exact selected Clara version, together with the CityOS design and owner-selected requirements. Each row records source/version, behavior and data shape, entry points, rights/dependencies, selected target, owner, intended TypeScript implementation or separately scoped future boundary, tests, limitations, result and disposition. It must include at least:

| Family | Clara behavior to account for | CityOS integration check |
| --- | --- | --- |
| Work and views | Tickets, types, fields, hierarchy, relationships, board/backlog, searches, saved views and attachments. | Same stable work identity across program map, table, board and detail; evidence and unknowns preserved. |
| Planning and delivery | Plans, epics, sprints, releases, dependencies, work-in-progress and progress views. | No point/status-to-progress substitution; scope, primary parent and baseline are explicit. |
| Agents and reviews | Adapters, context packs, claims, runs, questions, checks, handoff, review, worktrees and landing. | Authorized Clara operations, original source/commit and exact task identity; uncertain outcomes handled. |
| Knowledge | Brain notes, links, index, meetings, conversations, repository sources and lint. | Source custody and disclosure retained; linked note is not automatically an authoritative CityOS identity. |
| Time and analytics | Activity, replay, sprint and delivery metrics, forecasts and scorecards. | Distinguish operational history from evidence classification and weighted program progress. |
| Integration | CLI, MCP, SDK, HTTP/live, Git/GitHub, import/export, workspaces, static and hosted modes, notifications and routines. | Shared operations and policy, explicit availability/custody per mode; no hidden second writer. |
| Configuration and safety | Settings, agent profiles, trusted commands, provider/model choices, errors and recovery. | User-visible selection, least disclosure, compatible configured policy, secrets outside graph and outputs. |

This list seeds the inventory; it is not a complete feature count or a waiver for omitted Clara behavior. Full parity requires a disposition for every feature discovered at the selected revision, including less visible CLI flags, API contracts, failure paths, event semantics and supported targets.

## 12. Verification and acceptance criteria

1. **Standalone traceability:** pin selected Clara source, file format, dependencies, target and tests; independently verify actual local outputs and preserve unresolved coverage. Future graph-generated CityOS integration separately requires selected graph membership, rights, exact bytes, admission/readback and applicable reproducibility.
2. **Operation parity:** contract and regression tests compare the extended TypeScript implementation with the pinned Clara baseline for valid and invalid inputs, caller types, errors, versions, events and conflict/recovery cases. Browser-shared logic remains compatible with the same file-backed source of truth.
3. **Data and migration:** isolated source-to-target reconciliations preserve complete selected membership, payloads, IDs, directed endpoints, classifications, attachments and history; ambiguity and unsupported values are reported. Verify backup, restore, interruption, retries, idempotency, stale sources, ownership and rollback before an owner-authorized cutover.
4. **Progress:** property and example tests cover weighted trees, unknown child/completeness, empty scope, association deduplication, deep hierarchies, invalid weights, cycles, scope changes, reparenting, revision consistency and precise rounding. No inferred completion from status or AI.
5. **AI and agents:** exercise real selected provider/model and agent adapters in a permitted test environment, including cancellation, revocation, bad output, adversarial source text, process failure, moved commit and uncertain external effect. Tests using the scripted demo or fake agent are reported as such.
6. **Full journey:** on real selected, owner-authorized non-production input, independently verify plan, task creation, assignment, execution, question, checks, review, evidence-linked progress and multi-view rollup with stable identities and original receipts. A synthetic journey establishes only its synthetic scope.
7. **UX and operations:** verify the actual selected Clara app, exact return, keyboard, accessible alternatives, locale/RTL, responsive and required physical/device targets; test session expiry, permissions, concurrency, backup/restore and performance. Future Engineering shell/Canvas integration requires its own actual consumer evidence.
8. **Retention:** verify existing Clara capabilities and active consumers, original tracker source and rollback before retiring or changing any source or interface. Deployment remains subject to the user's review and approval.

Standalone acceptance is for an exact Clara revision, file data, dependencies/toolchain, configuration, target and actual test results. Any later CityOS graph-generated acceptance additionally needs the selected admitted graph and source closure. A checkbox, this design, a successful build, a single demo or a local candidate is not evidence of complete integration.

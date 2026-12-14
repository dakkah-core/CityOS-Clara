# Delivery and verification plan: Clara + CityOS Program Tracker

**Status: proposed plan, 14 December 2026.** This is a delivery and evidence plan, not an implementation, source-selection decision, graph admission, estimate, test result, or release approval. The objective is an integrated Clara-based capability covering the Clara feature inventory and CityOS Program Tracker requirements, with an AI-enabled experience. A later CityOS Engineering bridge remains optional and separate. Requirements remain prospective until independently observed.

Companion documents: [product and experience design](01-product-experience-design.md) and [architecture, data and AI design](02-architecture-data-ai-design.md). Governing direction: [CityOS AGENT.md](../../../cityos-engineering-sites/AGENT.md); previous [tracker detailed design](../../../cityos-engineering-sites/docs/cityos-product-concept-2026-12-11/program-management-2026-12-13/cityos-internal-program-tracker-detailed-design-2026-12-13.md); Clara's [status](../STATUS.md), [format](../FORMAT.md), and [security model](../SECURITY-MODEL.md). These relative links assume the repositories remain siblings under `C:/cityos`.

## 1. Delivery contract and starting point

**Updated user direction, 14 December 2026:** implement the full combined tracker in Clara's existing TypeScript/Node/Preact framework, with `.clara` file-based integration for now. This supersedes the former plan to port Clara to a Rust backend and use SQLite as its primary store. Preserve its existing operations, CLI, MCP, UI, file formats, agents and capabilities while implementing CityOS requirements. A Rust bridge is optional future work if needed; it is not a prerequisite for standalone implementation. Future CityOS Engineering/Graph integration remains subject to its selected Rust owner, graph-generation and authority requirements; neither bridge nor admission is claimed today.

The Clara 1.1.0 fork inspected for this plan has TypeScript/Node core, conductor, CLI, MCP and HTTP layers, a Preact browser app, and `.clara` file-based boards. Its observed checkout was `main` at `06f8293`; locally stored `origin/main` and `upstream/main` pointed to that commit, without a fresh fetch. A lockfile-pinned install with lifecycle scripts disabled and a local build succeeded during exploration; the full test suite was not run. The Ledger demo uses a temporary fictional Git project and scripted agents; it does not call a model or establish a CityOS, Codex, production or multi-user integration.

The CityOS tracker observed for this planning discussion is a read-only Python/Tkinter SQLite viewer. The [tracker SQLite candidate](../../../cityos-engineering-sites/candidates/program-tracker-sqlite/README.md) and [temporary tracker preview](../../../cityos-engineering-sites/apps/engineering-web/tracker-preview/README.md) describe proposed or unverified source cuts, not a qualified Rust route, writer or browser journey. Recheck their current owners, source and evidence before reuse. Viewer counts are dated observations, not proof of a complete inventory. The user excluded Tryton from current intended CityOS scope; retain historical observations without promoting them into current scope.

### Non-negotiable outcomes

1. Preserve the complete retained Clara feature set, CityOS requirements, existing functionality, identities, source records and history. Report unsupported items instead of silently removing them. A scoped milestone is permitted; it is not full parity or final acceptance.
2. The same stable tracker identity and selected version are used by map, table, board, detail, timeline, history, CLI, MCP and agent workflows where applicable. One accountable writer owns each effect; projections are versioned and do not become competing sources of truth.
3. Preserve Clara's license notices, original source identity and dependencies; verify real consumer bindings and target compatibility. Before claiming a future CityOS generated integration, separately qualify rights, graph membership and generation evidence.
4. Do not overwrite, import, migrate, sync, admit or retire a live source merely because a candidate exists. Use isolated fixtures and owner-provided copies first; actual effects require the applicable owner route and authority. Routine local work proceeds within the user's authorization; this plan adds no blanket approval gate for development. Deployment requires the user's review and approval under AGENT.md.
5. AI outputs, model availability, source observations and human decisions are runtime inputs, not generated facts. Suggestions and completed effects remain distinct. Honor the selected provider/model, permissions and decision policies; do not invent success, status, sources or percentages.

## 2. Accountability and coordination

These are accountable **roles**, not assertions that named teams or people have already been assigned:

| Role | Responsibility and retained artifact |
| --- | --- |
| Product/requirements owner | Confirms the complete capability denominator, workflows and dispositions for uncertain equivalence. |
| Clara compatibility owner | Pins fork/upstream revision, feature and operation catalog, fixture corpus, license and parity baseline. |
| Tracker data owner | Selects tracker-only source and owner path; owns custody, identities, scope and migration/readback decisions. |
| Future Engineering Backend/Graph Worker owners | If a bridge or Graph effect is selected later, qualify Rust interfaces, effect authority, graph protocol and receipts. Not a prerequisite for standalone Clara. |
| Design/Engineering shell owner | Selects theme, shared components and Canvas bindings; reviews actual integrated behavior. |
| AI and agent owner | Selects gateway/adapters, model settings, context/effects policy, credentials boundaries and evaluation set. |
| Verification/target owner | Independently runs exact-revision tests, device/locale/accessibility checks, traceability and release evidence. |
| Integration coordinator | Resolves cross-workstream dependencies, preserves source lineage and records exact integration status. |

Before edits or runs inspect active owners, worktrees, existing changes, capacity and relevant instructions. Use `cargo gc` for Cargo commands when available, as the Engineering repository instructs. No unrelated cleanup, reset, deletion, merge, push or deployment follows from this plan.

## 3. Traceability and measurement

Maintain a machine-readable **capability ledger** for the exact selected Clara and CityOS baselines. Each row has a stable requirement ID; original source path/revision and precise feature/operation; owner; entry points; expected semantics; actor, target and permissions; data/source identity; selected graph or maintained infrastructure owner; design mapping; implementation and real consumer; migration compatibility; test IDs; independent observed evidence; and state (`unreconciled`, `designed`, `source candidate`, `built`, `mounted`, `verified`, `accepted`, `unsupported` or `blocked`). Record drift and supersession without erasing previous evidence. A feature is retained only when it has a real consumer and evidenced behavior; a checkbox, type, source file or fixture alone is insufficient.

Seed the ledger by enumerating the actual Clara operation registry, CLI commands/flags, MCP tools/actions, REST doors, SDK exports/schemas, storage adapters, web routes/views, agent adapters, security controls, import/export formats, configuration keys/defaults, tests, workflows and documentation. Reconcile against selected CityOS product design, Engineering requirements, owner ledgers and target profiles. Count enumerated, mapped, built, mounted, passed, accepted, unsupported and unresolved separately. Do not publish a percentage for an incomplete denominator. Preserve an immutable reference baseline for differential checks, license review and source/dependency closure.

The following is an initial **scope map**, not an exhaustive inventory:

| ID | Capability family | Behavior to trace | Principal validation |
| --- | --- | --- | --- |
| U01 | Board and work model | Ticket create/update/move, ranks, views, filters, templates, comments, attachments, undo and live events; CityOS typed work, hierarchy and associations. | Schema/operation parity, identity and browser journeys. |
| U02 | Planning and coordination | Backlog, sprints, releases, dependencies, blockers, claims, WIP and readiness; CityOS source-backed breakdown and progress. | Transitions, concurrency, rollup/unknown tests and navigation. |
| U03 | Agent conductor | Profiles/adapters, dispatch, claims, worktrees, setup/checks, logs, cancellation, questions, review, retries and landing. | Stand-in tests plus authorized real-agent journey and failure tests. |
| U04 | AI and Assistant | Clara planning/context/handoffs and Brain; gateway and direct providers; source-aware proposals, streaming and effect control. | Provider/model routing, disclosure/authorization and unavailable/fallback cases. |
| U05 | Knowledge and context | Notes, decision/playbook workflow, index/lint, links, code/document sources, chat/sprint/meeting notes. | Source classification, link preservation, access and shared identity. |
| U06 | Insights and history | Throughput, cycle/lead time, sprint metrics, forecast, scorecards, agent/model/token reporting, activity and replay; CityOS progress. | Golden calculations, temporal and scope baselines. |
| U07 | Integration surfaces | Applicable CLI, MCP, REST, SDK/schema and live-event contracts; local session; hosted, GitHub and Action behavior. | Versioned contracts, conformance, permissions and actual consumers. |
| U08 | Files and interoperability | `.clara` round trip, versions, unknown fields, locking/journal/recovery, Git merge and doctor, documented importers, export/static snapshot, workspaces and templates. | No-loss corpus differential, crash, import/export and restoration. |
| U09 | Program experience | Clara shell, map, table, board, actual-date timeline, detail, Assistant, drafts and exact return; future Engineering consumer separately. | Design review and actual target/accessibility/RTL checks. |
| U10 | Data and evidence | Clara file-backed board, source observations, ambiguity, freshness, primary parent, associations, weighted known/unknown progress. | Exact reconciliation, readback and failures. |
| U11 | Optional CityOS integration | Future bridge, Graph admission, source closure, Rust owner and generated consumer when actually selected. | Separately scoped contracts, receipts and readback; not a standalone prerequisite. |
| U12 | Operations and delivery | Trust, auth, audit, secrets, notifications/routines, capacity, packaging, CI, backup/restore, upgrade and release. | Security/failure/restore tests and user-reviewed deployment. |

## 4. Work packages and dependencies

Packages can be developed in parallel when contracts and ownership are explicit. Dependencies below are prerequisites for **integration acceptance**, not a prohibition on isolated research or prototypes.

| ID | Work package and concrete output | Integration dependencies | Exit evidence |
| --- | --- | --- | --- |
| WP0 | Inventory current worktrees, active owners, versions and observed systems; preserve evidence and establish fixture-only workspace. | None. | Dated source/owner manifest, unresolved conflicts, reproducible baseline. |
| WP1 | Enumerate U01–U12 into a requirements and operation ledger with feature, target, interface, data and current evidence. | WP0 baseline. | Independent reconciliation of registry, CLI/MCP/API/SDK, UI, schemas, source and tests. |
| WP2 | Review licenses and source custody; select prospective shared implementations and dependency closure. | WP0–WP1 inputs. | Rights/source/target disposition per selected member and unresolved register. |
| WP3 | Specify identities, typed records and edges, authoritative ownership, operation/effect schemas, progress, completeness, versions and authorization. | WP1, owner inputs. | Reviewed contracts, independent examples and negative cases; explicit unknowns. |
| WP4 | Define optional future Rust bridge and graph-generation mapping only if a CityOS consumer requires it. | WP2–WP3 and relevant owners when selected. | A separately qualified bridge contract and, for graph effects, admission receipts and independent readback. |
| WP5 | Extend Clara's TypeScript operations, file storage, query and history on disposable `.clara` boards; preserve all existing interfaces. | WP3. | Unit/property/concurrency/crash/contract tests and independent file readback. |
| WP6 | Implement map/table/detail and adapt Clara board/backlog/sprint/Brain/review/insights within the existing Preact app. | WP3 contracts and Clara components. | Actual view integration, consistent identities, preserved selection and visual/accessibility review. |
| WP7 | Port/integrate conductor, agent adapters, worktrees, checks, review and landing with shared task identities and configured policies. | WP3, WP5, agent execution owner. | Differential lifecycle/security tests, selected OS process behavior and authorized real-agent evidence. |
| WP8 | Integrate Assistant, OpenCodex gateway and direct-provider options, settings, context, tool/effect policies, streaming and observability. | WP3, WP5, provider and identity owners; WP7 for agent effects. | Provider/model selection, source-aware context, errors, cancellation, permissions and evaluation evidence. |
| WP9 | Add CLI/MCP/REST/SDK, file interoperability, import/export, hosted/GitHub/Action and operations parity per complete ledger. | WP1, WP3, WP5–WP8 as applicable. | Operation-by-operation compatibility and conformance matrix; adapters exercised by real consumers. |
| WP10 | Reconcile explicitly selected source files; exercise import on copies; prepare exact change, inquiry and readback evidence without modifying the CityOS master. | WP0–WP5 and source custody. | Membership/field/relationship comparison; no silent identity merge; restore verified. |
| WP11 | Qualify Clara build, interfaces, file storage, agent integration, targets and acceptance for a pinned release candidate; qualify any future CityOS bridge separately. | WP1–WP3 and WP5–WP10, selected targets; WP4 only if bridge selected. | CI, end-to-end, file recovery and target evidence; unresolved requirements reported. |
| WP12 | Prepare deployment/transition/rollback and any retirement proposal. | WP11, operational ownership and consumer inventory. | Concrete release artifacts, restore drill, preservation/rollback and user's deployment review. |

## 5. Staged milestones and measurable gates

Milestones order evidence, **not calendar promises**. Record each run's source revisions, toolchain, fixture or real inputs, target, operation IDs, outputs and result. Record graph head only for a future selected Graph integration. A failure blocks the affected claim; independent work may continue.

### M0 — baseline and complete scope

- Execute WP0–WP2. Snapshot source and feature versions without touching the live tracker master. Capture Clara `.clara` fixture data, reference tests and workflows, including unknown front matter and historical activity.
- Produce the U01–U12 ledger with explicit source counts and unmatched/ambiguous items. Independently compare enumeration with Clara's registry, exported API, docs and tests, and the selected CityOS requirements.
- **Exit:** baseline sources, revision and scope pinned; every enumerated item classified; unresolved owner, rights and identity decisions visible. An incomplete CityOS population remains labeled incomplete.

### M1 — contracts, source selection and isolated read-only slice

- Execute WP3 and read-only portions of WP5–WP6: selected data owner, stable identity, provenance, paging/snapshot semantics, hierarchy and relationships, API errors and view selection.
- Use labeled synthetic fixtures and an owner-provided isolated copy; demonstrate map and table reading the same revision without requiring the live master or exposing credentials.
- **Exit:** compare counts, IDs, fields and endpoints to the chosen fixture/copy, including empty, paginated, stale, incomplete and unavailable cases. Source files alone establish neither mounting nor acceptance.

### M2 — progress, permitted edits and recovery

- Implement WP5 in Clara's TypeScript operations and file storage: explicit leaf progress, fixed weights and multilevel rollups; authorized create/update, validation, history, concurrency, idempotency and inquiry. Preserve existing operation/event behavior.
- Verify equal-weight 100/50/0 children = 50%; missing progress and incomplete child set = unknown; explicit 0 differs from unknown; adding a sibling changes denominator without rewriting weights; a multi-associated task counts once; conflicts, cycles and malformed source fail visibly.
- Exercise uncertain saves: retain the draft and operation ID, inquire after an interrupted response, show pending/committed/rejected/unknown, and do not repeat the effect or assume success. Independently read back after close/reopen of the **selected disposable `.clara` board**.
- **Exit:** exact file readback, rollback, duplicate request, crash/restart, unauthorized write, lost response and backup/restore cases pass on the selected build. Any future external database effect requires its own owner path and authority.

### M3 — Clara interaction and compatibility parity

- Complete WP6 and relevant WP9: board/backlog, editing, comments, attachments, saved views, filters, sprints/releases, review, activity/replay, Brain and insights. All views share identity, revision and policy.
- For every selected Clara API, CLI, MCP and SDK feature, compare representative and negative scenarios to the pinned original, including return shapes, errors, access policy, events and file round trips. Record any compatibility difference and consumer migration plan.
- **Exit:** in-scope U01/U02/U05/U06/U07/U08 rows have passing behavior/consumer evidence or an explicit blocked disposition. Full parity remains open until the complete inventory passes.

### M4 — real agent, review and AI integration

- Complete WP7–WP8 using isolated repositories and non-production data. Preserve configurable review semantics under applicable CityOS authority; do not assume all Clara installations share one policy. Checks use the selected trust/effect model and review remains bound to the intended commit.
- Prove OpenCodex and direct-provider routes where implemented, user-selected provider/model, context scope/freshness and disclosure, proposal labeling, effect authorization, redaction, cancellation, timeouts and provider-unavailable states. An agent report does not automatically become measured progress or a source observation.
- Run at least one explicitly authorized real-agent journey in an isolated project: plan proposal → selected work → claim → worktree → question/answer → checks → review → event/readback. Distinguish stand-ins, scripted demo and real-provider evidence. Expand to each selected adapter, platform and effect type before claiming full support.
- **Exit:** adapter-by-adapter/provider-by-provider ledger, selected real journey and negative cases pass. One adapter's proof does not prove the others.

### M5 — selected file-source qualification; optional future CityOS bridge

- Reconcile selected file sources against accountable owners and source revisions; classify historical/excluded items without deletion or identity guessing. Import only explicitly selected inputs through a tested Clara file path; preserve originals and do not write the CityOS master.
- Independently compare source and destination membership, payloads, directed endpoints, classifications and unaffected records, including failure/recovery. A local fixture does not prove a live source connection.
- **Standalone exit:** actual file-backed bindings and exact build/test evidence; incomplete source inventory remains incomplete. A future bridge or Graph effect is a separate scoped milestone requiring its Rust owner, applicable admission, receipts and independent readback; it does not gate the standalone app.

### M6 — complete union acceptance and user-reviewed deployment

- Exercise every retained Clara and CityOS capability across selected doors, target profiles and authenticated consumer journeys; run source parity, regression, performance, failure/recovery, accessibility, localization and operations checks. Verify actual Clara component and file-store bindings. A future CityOS-generated consumer requires separate evidence.
- Publish a dated matrix: selected requirements; passing/failed/unrun/unsupported counts; unresolved/excluded items; source/build identity, and graph identity if applicable to a future integration; owner and target observations; real versus synthetic evidence. A missing selected capability means full union remains incomplete.
- Prepare release, migration, backup, rollback, operating and support artifacts. Propose retirement only after replacement parity, consumer migration, history preservation and recovery are independently established. **Deployment requires user review and approval.**

## 6. Test and evidence strategy

| Layer | Required cases | Evidence boundary |
| --- | --- | --- |
| Model/property | Unique IDs, closure, edge kinds, hierarchy/dependency cycles, classification, serialization, weights, precision and known/unknown propagation. | Synthetic correctness for exact code; not source completeness. |
| Differential/parity | Replay reference inputs through pinned Clara and the extended TypeScript implementation; compare effects, events, errors, flags, formats and actors. Preserve the original corpus. | Selected behavior only; not every external service or historical dataset. |
| Storage/concurrency | Transactions, competing claims, stale versions, journal/recovery where compatible, disk full, invalid paths, interruption, retry/inquiry, backup and restore. | Exact platform/storage/build only; not assumed for other OS or live master. |
| Contract/security | Declared CLI/MCP/REST/SDK doors, schemas, versioning, identity, authorization/expiry/revocation, trust, secrets, command output, paths, events and audit. | An endpoint or schema alone does not prove a real consumer is connected. |
| Integration | Clara Node host, `.clara` file board, session and Preact UI through consistent reads and observed effects; a future bridge has separate qualification. | Mounted behavior on exact source/target; separate synthetic and real evidence. |
| Agent/provider | Fake agents for repeatability; authorized real provider/agent and Git/test process in isolation; timeout, stopped child, untrusted content, stale reviewed commit and denied effect. | Report each adapter/provider/OS; do not infer one from another or a demo. |
| UI/target | Keyboard and non-drag alternatives, screen reader, focus/return, responsive layout, English and Arabic/RTL, text scale, touch, reduced motion, visual comparison and recovery. | Name target and observed assistive technology; axe/DOM alone is not target acceptance. |
| Future CityOS generation | If selected later: source bytes, digest, graph admission, grant, target, mapping, readback and repeat build. | Not a prerequisite for standalone Clara acceptance; preview/build is not admission. |
| Operations | Capacity limits, diagnostics, secret custody, backup/restore, migration rollback, upgrade and inquiry after uncertain effect. | Show exact configuration, artifact and drill result; document residual risk. |

Run Clara's existing test suite on the pinned reference when resources allow and retain it as a regression oracle. New behavior requires independent contract, negative and end-to-end cases, not only tests mirroring implementation internals. Test counts alone do not prove integration.

## 7. Data migration and interoperability

1. **Discover and preserve:** identify exact Clara board(s), tracker master/copies, graph scopes, source owners, formats, revision/digest, target, metadata, counts and directed endpoints. Record unknowns and competing sources; obtain an isolated copy without modifying the original.
2. **Design a reversible mapping:** preserve source IDs, original bytes or immutable referenced artifact, unknown front matter, history, actor, timestamps, selection and classification. Map primary parent separately from associations and dependencies. Establish source-key-to-target-ID mapping, deterministic duplicate detection and manual dispositions for ambiguous identities; never infer equivalence from names.
3. **Dry-run in isolation:** produce an exact proposed change set, member/field/edge counts, conflicts, warnings and reports. Disposition historical records, excluded Tryton entries, attachments, agent runs, activities and unknown metadata. A fixture result is not a live import.
4. **Test failure and recovery:** rollback, interrupted import, retries, lost response/inquiry, duplicate source, stale version, missing file, partial source and restoration. Independently verify before/after membership and unaffected records.
5. **Qualify actual effect separately:** select accountable tracker-only owner, exact source and preimage, access and effect path. Follow applicable authorization, session, idempotency and audit contracts; do not write directly to construction Graph or run a migration against an unselected master. Preserve receipts and independently read back affected records.
6. **Keep compatibility explicit:** decide the `.clara` board's owner, serialization, Git collaboration and synchronization semantics. Use one writer per logical record; a read-only projection or controlled adapter needs explicit revision, conflict and recovery rules. Do not run two independent writers and assume convergence.
7. **Retain and roll back:** verify restore on a copy, retain originals and history, record irreversibility and reconcile downstream consumers before cutover. No source deletion or retirement follows from a successful dry run.

## 8. Risks and decisions

| Risk or open decision | Consequence | Required disposition |
| --- | --- | --- |
| Extending Clara without regressions | Changes to the shared model can break existing views, operations and formats. | Pin complete behavior inventory and run regression/compatibility tests. Node is the user's selected backend for this work. |
| File board versus any external source | Uncoordinated writers can lose changes, events or audit. | Keep one authoritative file path now; define any future bridge and its versioned projection, conflicts and recovery explicitly. |
| CityOS scope and identities incomplete | A neat map or percentage could mislead. | Record classification, ambiguity, missing owners and unknown rollups; reconcile with owners. |
| Reused source and shared UI rights/closure | Reuse may fail license, dependency or target requirements. | Review exact bytes, rights, dependency closure, target and consumer; retain notices. Review graph membership separately for any future graph-generated integration. |
| Agents and providers differ | Fake or demo runs can overstate integration. | Test each selected provider/adapter/OS and control policy; label evidence precisely. |
| Agent execution and model output | Commands use selected OS permissions; proposals may be wrong or stale. | Enforce selected trust, isolated worktrees, context/secret disclosure, effect permissions, review and audit. |
| Candidate mistaken for a live service | A plan can claim a backend, permission or UI that is not mounted. | Track design, candidate, build, mount, execution and independent acceptance separately. |
| Concurrent work and test resources | Shared edits or builds may interfere with other owners. | Discover lane owners, isolate outputs, reserve capacity and record source heads. |
| Hosted/multi-user mode | Local assumptions may not provide remote identity, concurrency or custody guarantees. | Design/test selected hosted/GitHub behavior separately; fake-service tests do not prove deployment. |
| Timeline, cost and team size | A line count cannot predict parity effort. | Estimate after WP1 decomposition, technical spikes, capacity and target selection; update from measurements. |

## 9. Immediate next steps

1. Identify the integration coordinator and current Clara, Engineering, tracker-data, design, AI, graph and verification owners; inspect latest worktrees and evidence.
2. Pin actual Clara source and enumerate operations, routes, adapters, config, schemas, tests and external integrations into the capability ledger; establish source rights and dependency closure.
3. Reconcile selected CityOS requirements, source custody and unknowns against the ledger; retain the current viewer and source copies without mutating them.
4. Specify shared identity, operation, progress, source and view contracts; select a bounded **read-only synthetic** cross-view slice without changing the master.
5. Implement a TypeScript operation/file-format slice against pinned Clara, including a source-compatible round trip, conflict case and independent test. Define a Rust bridge only if an actual later integration requires one.
6. Use the findings to size and sequence remaining capabilities, assign owners and identify target prerequisites. Any future Graph prerequisites apply only to that integration. Do not silently narrow final scope or equate the first slice with completion.


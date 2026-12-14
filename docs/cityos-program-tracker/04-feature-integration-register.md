# Clara + CityOS feature integration register

**Status:** proposal and work inventory, 14 December 2026. Every row is a requirement to reconcile and verify, not a claim that the integrated feature exists. The Clara baseline is the checked-out fork at `06f8293bada8c3a19249d870629a4e8b6d444e5e`; its [status](../STATUS.md) is the upstream project's dated evidence, not evidence that every feature passed on this machine. The local Ledger demo is scripted. The running CityOS tracker viewer is read-only; the richer [CityOS design](C:/cityos/cityos-engineering-sites/docs/cityos-product-concept-2026-12-11/program-management-2026-12-13/cityos-internal-program-tracker-detailed-design-2026-12-13.md) and candidate source are not integrated acceptance.

## How to use this register

The user requests the **union** of Clara and CityOS tracker behavior, integrated across the product. No row here authorizes dropping a Clara capability because it is inconvenient. Rows group capabilities; they are not yet an exhaustive operation-by-operation denominator. Before implementation completion, derive a versioned ledger from Clara's operation registry, schemas, CLI, MCP tools, REST routes, SDK exports, web views, configuration, formats, workflows, tests and documented limitations, plus all selected CityOS requirements. Map every item to an owner, contract, source revision, implementation, tests, evidence and disposition. Include negative/error states, platform variations, user-visible compatibility and existing data. Reconcile changes to either baseline; leave unresolved entries visible. A proposal, fake agent, test fixture, artifact or source file is not live acceptance.

**Updated direction:** implement this full feature union in Clara's existing TypeScript/Node/Preact framework, using its file-based `.clara` storage and shared operation path. This supersedes the earlier Rust rewrite/SQLite authority proposal. Any Rust bridge is future work only if needed. All applicable interfaces use the same stable identity, authorized board state and revision; no view or agent creates an independent writer. This does not select an external source or authorize writes to the current CityOS master.

## Portfolio and program management

| ID | Capability to preserve or add | Integrated behavior and minimum evidence |
| --- | --- | --- |
| PM-01 | CityOS portfolio and work identity | Program, product, system, Runtime model, capability, workstream and delivery work have typed stable identities and explicit source/owner/selection. Inspect same identity from all surfaces. |
| PM-02 | Hierarchy and depth | Primary rollup parent, nested packages/tasks/subtasks; validate closure, duplicate IDs and cycles. Preserve existing Clara parent/epic semantics and test mapping rather than conflating them. |
| PM-03 | Associations and dependencies | Secondary product/model/L-level links do not double-count; directed dependencies and blockers have labeled endpoints and distinct semantics. Inspect and navigate both ends. |
| PM-04 | Identity and provenance reconciliation | Preserve original source ID, revision/digest where available, observation time, classification, owner and ambiguity. Matching names are candidates, not identity proof. Retain exclusion and unresolved decisions. |
| PM-05 | Status and progress | Status, health, thread/run state and explicit leaf percentage are independent. Zero, unknown, blocked and stale remain distinct. |
| PM-06 | Fixed-weight rollups | Persist initial equal sibling units; derive multilevel progress only from complete child sets and known values. Explain denominator, scope change and unknown; prevent duplicate counting. |
| PM-07 | Blockers and next action | Distinguish an incomplete blocker set from a confirmed empty set; preserve source and time; link to actual dependency. |
| PM-08 | Scope, baseline and freshness | Record source scopes and calculation context; show incomplete, stale, missing and changed scope. No whole-program percentage without a qualified denominator. |
| PM-09 | Current/historical/candidate data | Preserve source classifications, excluded scope, current owner decisions and historical evidence. Do not promote historical snapshots or synthetic data to live facts. |

## Experience and collaboration

| ID | Capability to preserve or add | Integrated behavior and minimum evidence |
| --- | --- | --- |
| UX-01 | Clara shell and Assistant | Integrate the views in the existing Preact app with theme, context and exact return. Any future Engineering shell/Canvas consumer requires separately selected bindings and evidence. |
| UX-02 | Map and nested detail graph | Pan, zoom, fit, expand/collapse, browse directed relationships; safe bounded loading; accessible tree/table equivalent. Selection and filters survive view changes. |
| UX-03 | Hierarchical table | Search, filter, sort, columns, expansion and source/owner/progress detail; edits target the same identity and revision as every other view. |
| UX-04 | Board and backlog | Preserve Clara lanes, ranking, filtering, cards and ticket operations; add CityOS scope and progress without moving status implying completion. |
| UX-05 | Timeline and milestones | Preserve existing ticket history/replay; add program schedule with actual known dates, dependencies and unscheduled work, without invented dates. |
| UX-06 | Ticket/detail and editing | Preserve description, criteria, labels, attachments, comments, related work, source details and task controls; retained drafts, pending, conflict, uncertain outcome and recovery. |
| UX-07 | Sprint and release | Preserve sprint lifecycle, planning, burndown/burnup, release and associated CLI/API behavior; do not substitute velocity for program progress. |
| UX-08 | Review and needs-you | Preserve questions, replies, checks, diff, handoff, request-changes, rejection, reviewer configuration and authorized landing; show exact run and commit evidence. |
| UX-09 | Activity, replay and undo | Preserve applicable events, timeline, scoped replay and undo behavior; identify actor, source and version, and prevent undo overwriting later changes. |
| UX-10 | Brain and notes | Preserve wiki, backlinks, graph, context packs, decisions, playbooks, meeting, sprint and conversation notes; distinguish notes and source observations from accepted facts. |
| UX-11 | Search and saved views | Preserve Clara query language, filters, sorting, grouping, command palette, saved views and CLI queries; extend to portfolio identities and source/unknown fields. |
| UX-12 | Localization and access | Qualify selected English/Arabic RTL, keyboard, screen reader, non-drag controls, touch, zoom, motion and mobile/desktop targets; component fixtures alone do not establish real target acceptance. |
| UX-13 | Performance and partial results | Bounded reads, virtualized views, explicit partial result counts and stable selection; measure agreed budgets on pinned targets and representative qualified data. |

## Agents, AI and software delivery

| ID | Capability to preserve or add | Integrated behavior and minimum evidence |
| --- | --- | --- |
| AI-01 | Provider/model selection | Clara Settings selects model and provider; support OpenCodex as the preferred gateway and direct providers through selected, verified integrations. Do not claim a gateway is already available. |
| AI-02 | Grounded assistance | Explain authorized selected records with source, freshness, scope and unknowns. AI output and proposals remain distinguishable from source facts and committed effects. |
| AI-03 | Planning | Preserve Clara ideas, plan/split/estimate, review/edit/discard/apply and undo semantics; propose CityOS hierarchy, dependencies and criteria with provenance. |
| AI-04 | Agent interfaces and context | Preserve MCP tools/resources/prompts, CLI/SDK context, stable actor identity, budgets, bounded context packs, resume and handoff; permissions derive from the actual owner path. |
| AI-05 | Dispatch and adapters | Preserve ready-work selection, routing, limits, agent adapters, custom commands and worktrees. Qualify each selected actual agent, provider, platform and failure mode separately. |
| AI-06 | Run lifecycle | Start, stream, stop, cancel, resume, retry, inspect logs/cost/token data where supplied, and reconcile uncertain outcomes. Do not infer completion from a running chat. |
| AI-07 | Questions and permissions | Preserve blocked questions, replies and the configured approval bridge. Enforce the selected actual agent and user permissions; don't treat text in a ticket as authority. |
| AI-08 | Gates and reviews | Preserve trusted-command gate results pinned to the reviewed work, reviewer modes and second opinions subject to CityOS policy. Capture actual check and commit evidence. |
| AI-09 | Git and landing | Preserve branches, worktree isolation, commit/PR links, approved local or configured PR landing, sync and error handling; test stale reviewed commits and external hooks. No production action is authorized by this document. |
| AI-10 | Project memory | Preserve context relevance, scoped access, note lineage, conversation summaries and source references. Never put credentials in prompts, graph data or client artifacts. |
| AI-11 | AI failures | Provider unavailable, offline, quota, context truncation, refusal, cancellation, stale source and permission denial are visible; no fabricated answer, effect or success. |

## Infrastructure and interoperability

| ID | Capability to preserve or add | Integrated behavior and minimum evidence |
| --- | --- | --- |
| IO-01 | Operations and interfaces | Inventory and map every Clara operation and its callers/doors, validation, error codes, output, CLI flags, REST, MCP, SDK and generated docs. Explicitly prove compatibility or disposition each difference. |
| IO-02 | Storage and format | Preserve source files, unknown fields, deterministic formatting, schema versions and migrations; prove atomicity, locks, version conflicts, journal/crash recovery or a qualified equivalent for each selected storage owner. |
| IO-03 | Clara board compatibility | Preserve file formats and reversible import/export, identity/version mapping, event and note custody, loss reports and recovery. Any later CityOS owner bridge must not introduce an unmanaged dual writer. |
| IO-04 | Project/workspace support | Preserve multi-project boards, selection, read-only scope, configuration and real cross-project navigation without duplicating program work or inventing owners. |
| IO-05 | Import/export | Inventory all existing Clara formats and static/JSON/CSV/Markdown export behavior, round-trip limits, duplicate prevention and provenance. Test every supported format, malformed inputs and partial failures. |
| IO-06 | Routines and notifications | Preserve configuration, scheduled routines, idempotency, stale handling, browser notifications and explicitly configured webhooks, subject to owner-authorized execution. |
| IO-07 | Insights and forecasts | Preserve cycle/lead time, velocity, throughput, agent scorecards and forecast basis; separately calculate CityOS measured progress and label estimates and incomplete populations. |
| IO-08 | Local, hosted and static modes | Preserve local CLI/server, static export, optional GitHub-hosted board and transports under Clara's implementation; verify modes individually rather than assuming parity. |
| IO-09 | Permissions and security | Preserve and verify scoped actors, command trust, path controls, authenticated local access, secret custody, prompt-injection boundaries, logging and review policies. Trusted processes run under their actual OS permissions. |
| IO-10 | Offline, recovery and backup | Define offline behavior, consistent reads, retry/idempotency and inquiry for uncertain effects, transaction recovery, backup/restore, migration rollback and compatibility. |
| IO-11 | Optional CityOS bridge and generation | If a future CityOS consumer requires it, separately reconcile source/graph closure and the Rust-owner contract; verify required admission, generated behavior and readback. Not a standalone Clara implementation gate. |
| IO-12 | Packaging and lifecycle | Preserve supported CLI distribution, SDK, plugin, MCP transports, dependency/license notices, CI, docs, upgrade and rollback contracts. Decide compatibility per surface with owner evidence, not by assuming all can be carried unchanged. |

## Cross-feature acceptance scenarios

1. Create a tracker work item with a source reference through Clara's authorized file-backed operation. Select it in map, table and board; query it through CLI/MCP; confirm the same ID, revision, source and permissions.
2. Three known equal-weight tasks at 100%, 50% and 0% roll up to 50% when the child inventory is complete. An unknown child or incomplete inventory makes the parent unknown. A secondary association never adds the task twice.
3. From the same task, request a sourced AI plan; review it as a proposal, apply only through an authorized operation, start an eligible real selected agent, answer its question, examine the exact work and checks, and record the verified outcome without conflating a completed run with accepted progress.
4. Import a representative `.clara` board into an isolated test store and export it under a defined compatibility contract. Reconcile every source ID, unknown field, attachment, event, relationship and unsupported feature; exercise interrupted import and rollback without touching the master.
5. On the exact selected release candidate, exercise provider failure, a stale edit, a concurrent update, a lost response, inquiry, restart and backup/restore. Verify visible states and independent readback rather than assuming success from a request.
6. Qualify keyboard, assistive technology, Arabic/RTL and selected real targets against the owner-selected design. Keep synthetic/automated checks distinct from real-target observations.

## Source anchors

- Clara: [status](../STATUS.md), [format](../FORMAT.md), [conductor](../CONDUCTOR.md), [security model](../SECURITY-MODEL.md), [operations engine](../../library/ops/engine.ts), [MCP tools](../../mcp/tools.ts), and [web HTTP client](../../web/client/http.ts).
- CityOS: [repository requirements](C:/cityos/cityos-engineering-sites/AGENT.md), [tracker design](C:/cityos/cityos-engineering-sites/docs/cityos-product-concept-2026-12-11/program-management-2026-12-13/cityos-internal-program-tracker-detailed-design-2026-12-13.md), [SQLite candidate](C:/cityos/cityos-engineering-sites/candidates/program-tracker-sqlite/README.md), and [temporary preview status](C:/cityos/cityos-engineering-sites/apps/engineering-web/tracker-preview/README.md). These references identify source material; they do not pin live heads or establish owner selection, admission, implementation or acceptance.

## First source-evidence crosswalk

**Observed:** 14 December 2026, from the Clara working tree at `06f8293bada8c3a19249d870629a4e8b6d444e5e` plus its uncommitted Program candidate, and a read-only review of CityOS documentation. **This is a scoped first pass, not the exhaustive parity denominator required by CT-02.** “Partial” means some related Clara behavior exists; it does not mean the CityOS requirement is satisfied.

The CityOS detailed design is a proposal. Its §§1, 4, 7.3 and 10–11 do not establish a complete selected work population or accepted source. The coordination record at `task-directory.md` § “Tracker input withdrawal and Q03a handoff baseline” says the earlier 0431Z Node packet was withdrawn after reader/UI changes invalidated prior verification, and reports no accepted successor; § “Tracker generation 406 import verified” concerns a data overlay receipt, not an authorized Clara reader or an accepted integration. Do not treat either as a current master, live source, or complete feature denominator. No tracker master or credentialed service was accessed for this review.

| Requirement group | CityOS proposal evidence | Clara working-tree evidence | First-pass status | Remaining acceptance |
| --- | --- | --- | --- | --- |
| PM-01–04: stable work identity, hierarchy depth, cross-cutting associations, dependencies and source provenance | Detailed design §§4, 6 | `library/program/model.ts` has per-portfolio IDs, `parent_id`, typed relationships, sources and optional bare `ticket_id`; no immutable board identity or cross-board resolver. `library/program/tickets.ts` only plans from a caller-supplied snapshot. | Partial | Select the authoritative requirements and scope; add board-scoped identity, ambiguity handling, complete L0–L9 mappings only where required, and real selected-source provenance. |
| PM-05–09: status, health, explicit progress, weighted rollups, blockers, baseline, scope and freshness | Detailed design §§4, 6–7 | `library/program/progress.ts` calculates unknown-aware weighted hierarchy rollups; model stores status/health/progress/weight/child completeness. No reconciled CityOS baseline, live freshness resolver, complete blocker inventory or accepted denominator. | Partial | Define field ownership and scope; prove complete-child semantics, freshness and source revisions against selected data; retain unknown, zero and stale distinctly. |
| UX-01–03: Clara shell, map, hierarchy and table | Detailed design §§5, 8 | `web/views/program/` registers map, hierarchy, table and candidate editing; `web/views/index.ts`, `web/state/router.ts`. Map has explicit bounds and keyboard affordances. | Partial | Compare map with existing Dependencies and Brain graphs; qualify search, filters, navigation, responsive/accessibility behavior and representative data limits. |
| UX-04–09: board/backlog, schedule, ticket detail, sprint/release, review, activity/replay/undo | Detailed design §§5–6, 8 | Clara already has these adjacent native surfaces and workflows; Program currently supplies map/hierarchy/table/schedule and limited same-board ticket context. `program_saved` is not per-item replay/history. | Partial | Map each existing operation and journey to Program identity; preserve ticket lifecycle; implement cross-view consistency, detailed history/undo and conflict/recovery where selected. |
| UX-10–13: Brain/notes, search/saved views, localization/accessibility and performance | Detailed design §§5, 9 | Clara has native Brain and query/saved-view features; the candidate map is bounded. No end-to-end Program acceptance for Arabic/RTL, assistive technology, mobile/touch, large portfolios or preserved query semantics. | Partial / unverified | Verify each selected real target and task; show total versus loaded counts, partial state and budgets. |
| AI-01–11: provider/model choice, sourced assistance, planning, dispatch, runs, questions, gates and failures | Detailed design §§5.7, 9 | Clara has existing agent adapters, conductor routing and planning. Program context is limited to exact same-board ticket links. Settings describe availability as unchecked; no real provider-backed Program flow is verified. | Partial / unverified | Inventory existing providers and doors, consult owners as applicable, then verify an actual selected provider/model, bounded source scope, privacy, reviewed effects and failure states. |
| IO-01–05: shared operations, formats, board compatibility, workspace and exchange | Detailed design §§7–8 | Clara has operation registry, file-backed adapters, board-local version/tags, workspace links and normalized Program JSON import/export. The importer does not convert CityOS tracker files or reconcile IDs. | Partial; CityOS exchange missing | Enumerate every operation/door and supported adapter; specify versioned CityOS mapping only from an accepted source; dry-run and round-trip isolated copies with loss/conflict reports. |
| IO-08–10: local/hosted/static modes, permissions, concurrency, recovery and backup | Detailed design §§7–9 | Clara has disk, memory and GitHub storage adapters plus existing security/workflow tests. The Program slice has whole-file version/tag checks. Cross-board consistency, real target compatibility, backup/restore and external-writer race limits are not accepted for this feature. | Partial / unverified | Test each selected adapter and supported mode; document exact guarantees, stale/conflict behavior, partial results, recovery and restore. |
| IO-11–12: optional Rust owner bridge, graph generation, packaging and lifecycle | Detailed design §2 and §10 | The user selected Clara Node/TypeScript and file-based integration first. No Rust bridge is needed or implemented for the current Clara slice; normal Clara packaging interfaces remain part of baseline inventory. | Conditional / not applicable now | Reopen a bridge only on demonstrated requirement and an accepted owner contract; preserve all applicable package, plugin, CLI, MCP and upgrade behaviors. |

### Latest Clara surface inventory

**Observed:** 14 December 2026, against the current uncommitted Clara working tree, including the read-only Program projection. This is an inventory of implemented entrypoints and source declarations, not evidence that every operation or interface has passed its full behavior suite. It is not the complete parity denominator.

| Surface | Current count and source | Program-specific finding |
| --- | --- | --- |
| Operations | 106 registered names in `library/ops/registry.ts`; 88 CLI, 37 MCP, 94 REST and 96 SDK door entries; caller totals overlap (105 person, 99 agent, 0 system). Door/caller declarations are not independent user journeys. | `program.get` is person+agent on all four doors. `program.project` is person-only on CLI/REST/SDK. `program.preview_import` and `program.save` are person-only on REST/SDK. |
| CLI | 122 command entries in `cli/commands.ts`, grouped into 10 command groups. | `clara program` remains `program.get`; the additive `clara program project` reads the selected-board projection and refuses agent callers. |
| MCP | 19 regular tools plus the separate `clara_permission` run tool in `mcp/tools.ts`; 3 resources and 4 prompts in `mcp/resources.ts` and `mcp/prompts.ts`. | `clara_project section=program` calls `program.get`; there is no dedicated `program.project` MCP tool/resource. |
| REST | Generic `POST /api/ops/:name` for operations declaring the REST door, plus session/home/projects/open, attachments and optional events routes in `server/app.ts`; hosted authentication routes are in `server/hosted.ts`. | `test/integration/server.test.ts` posts `program.project` as a person, verifies the canonical selected-board ticket result and unchanged portfolio/ticket files, then confirms an agent caller receives `PERSON_ONLY`; the Program browser journeys also exercise the route. |
| SDK | 276 exported symbols in the default API fixture `test/fixtures/api/clara.txt`; package `./node` and `./server` subpaths are separate and are not included in that count. | `program.project`, its schema/types and limit are exported from `library/index.ts`; `test/unit/program/projection.test.ts` exercises the public `execute` API for person success, selected-board resolution and no-write behavior, and verifies agent refusal. |
| Web | 18 URL views in `web/state/router.ts` and 18 built views in `web/views/index.ts`. Snapshot/export mode lists 7 views. | Program is a registered route with map, hierarchy, table, schedule, editing, sources/relationships and JSON transfer. Its new projection remains selected-board and bounded at 200. |
| Storage | Three board `Storage` adapters under `library/storage` (memory, filesystem and GitHub API); `LocalStore` is a separate machine-local interface. | The projection samples ticket tags and checks board/config/portfolio versions; external-writer races and adapter guarantees must remain individually qualified. |
| Program test inventory | Program-specific tests include projection/model/merge/schedule/context, operations, web drafts/edit/facts/map/schedule/transfer, CLI/context/preview integrations, REST/SDK entrypoints and isolated browser journeys. | Focused CLI/MCP/REST/SDK checks and Program E2E outcomes are recorded in CT-05/13 below. Presence of other tests is not a claim they ran in this pass. |

**Field-mapping caveat:** the current selected-board display compares Program `owner` snapshots with Clara ticket `assignee` and renders the ticket assignee as the live value. This is a Clara-local candidate mapping, not a settled CityOS equivalence. CT-04 must keep Program owner and Clara assignee distinct until the selected CityOS requirement source confirms whether they share semantics, and must preserve provenance for both.

### Interpretation and next evidence

This inventory makes the Clara baseline more traceable, but grouped rows still do **not** constitute complete parity: each applicable operation, schema, CLI behavior, MCP surface, REST/SDK contract, web workflow, adapter and selected CityOS requirement needs an explicit status and evidence. CityOS-specific live records, selected owner, current accepted source and full requirement denominator remain unresolved in the reviewed source material. Continue CT-02 by decomposing selected requirements and mapping each exact Clara surface to them; do not treat operation counts as behavior coverage. The withdrawn Node packet or an import receipt cannot satisfy the CityOS-source gap.

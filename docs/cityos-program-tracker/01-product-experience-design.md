# Integrated CityOS Program Tracker and Clara: product and experience design

**Status:** design proposal, 14 December 2026. This document defines intended behavior; it is not evidence of implementation, graph admission, source selection, accessibility, security, deployment or product acceptance. Clara 1.1.0 is a TypeScript application with a scripted demo. The currently observed CityOS tracker is a separate, read-only Python viewer of a partial SQLite source. Neither is the integrated product described here.

**Intent:** implement the full AI-first program-management capability in Clara's existing TypeScript/Node/Preact framework, retaining its file-based board and combining Clara and CityOS requirements. The user's 14 December direction supersedes the earlier Rust-backend/SQLite implementation proposal. An optional future bridge and Engineering integration require separate contracts and evidence; no live source or bridge is selected by this document. The Main Designer remains the design review point for any CityOS Engineering consumer.

**Basis:** [CityOS graph-driven requirements](../../../cityos-engineering-sites/AGENT.md); [CityOS tracker design](../../../cityos-engineering-sites/docs/cityos-product-concept-2026-12-11/program-management-2026-12-13/cityos-internal-program-tracker-detailed-design-2026-12-13.md); Clara [feature status](../STATUS.md), [file format](../FORMAT.md), [security model](../SECURITY-MODEL.md) and [conductor](../CONDUCTOR.md). Clara claims in its status are dated and some are backed by stand-ins; preserve those qualifications. This is not authorization to copy or deploy source or migrate or write a live database.

## 1. Product outcomes and principles

1. The owner sees the available CityOS portfolio and can follow evidence to the smallest tracked item. Unknown scope and unknown progress remain unknown, with reasons.
2. A program manager can locate, create and update permitted work, understand blockers and run the next action without duplicate ledgers or mandatory meetings.
3. Workstream owners, contributors and agents share stable identities, relationships and a consistent authorized read/write contract across map, table, board, sprint, CLI, API, MCP, review and AI.
4. People retain manual navigation and editing; conversation and AI assist anywhere in the experience rather than replacing direct control.
5. Preserve Clara functionality and behavior, including less-visible commands, compatibility and integrations, unless an accountable owner explicitly dispositions a conflict after parity and consumer analysis. Complete scope is the inventoried union, not only the examples below.
6. Use Clara's Node operation engine, Preact interface and `.clara` file storage as the initial implementation, with one authoritative file write path and existing manual and AI workflows. The construction Graph and Clara board records are distinct. A future Engineering integration should respect its one shell, selected Canvas, Rust ownership and design system.
7. Implement and test the standalone file-based experience without waiting for Graph admission. If the app is later selected as a CityOS Engineering consumer or generates graph-owned behavior, separately satisfy the applicable graph-driven generation, rights, source closure and target requirements; a Clara path or screenshot is not proof of that integration.

## 2. Roles, contexts and permission-aware experience

| User | Primary jobs | Interface responsibilities |
| --- | --- | --- |
| Platform or program owner | See selected scope and health; review priorities and source uncertainty | Scope, freshness, coverage and unresolved decisions visible; values link to underlying evidence |
| Program manager | Plan, assign, update and review work | Bulk and single-item actions identify effective permission, save state and affected records |
| Workstream owner | Break down work, set progress, resolve blockers | Partial breakdown and missing owner explicitly visible; unchanged source-owned fields protected |
| Contributor | Find assigned work and provide progress or evidence | Explain source, dependency and expected outcome; navigate directly to related task |
| Coding agent | Discover allowed work, request context, report result or question | Agent identity, assigned scope, action permissions and all proposals/effects visible and audited |
| Reviewer | Inspect handoff, checks, changes and decision | Distinguish factual checks from AI summary; show exact revision and decision history |
| Designer/integrator | Explore relationships and source lineage | Explain which source, classification and selected revision support each link |

Rights and actual identity come from the registered owner/session, not the selected role label or model. Unsupported or unauthorized actions are unavailable with a reason; offline and stale views do not claim writes succeeded. Agent execution, checks, policy, configured human/agent review and landing are subject to the approved owner path; do not assume Clara's every review mode requires a human or silently relax CityOS policy.

## 3. Canonical product model and vocabulary

### 3.1 Work structure

Support a flexible primary hierarchy such as `CityOS > program area > system/product > workstream > initiative/project > work package > task > subtask`, with further task depth where necessary. Labels are examples, not a statement of complete current CityOS membership. Runtime model, application, product, workstream, L-level, task and source identities are distinct. L0–L9, LX, LY and LZ are cross-cutting lenses, not a forced parent tree. Historical sources and excluded scope remain classified as such; do not promote historical Tryton material into the selected current CityOS scope.

Each item has a stable tracker identity, kind, title/outcome, optional primary rollup parent, source references and lifecycle state. Secondary associations can point to other products, systems, L-levels and workstreams; they do not add the work to a second branch's rollup. Typed, directed dependencies (`blocks`, `blocked by`) differ from `related to`, `supports`, `uses`, `source of` and `duplicates`. A possible match or duplicate is not a confirmed identity. Show and route to the accountable owner for resolution.

Provide the expected Clara ticket concepts—epic, story, task, bug, chore, spike, priority, points, assignee, labels, parent, sprint, release, dependencies, due date, rank, branch, PR, repository, model/effort, blocker, acceptance criteria and attachments—without turning estimate points into CityOS progress weights. Record source-specific fields without falsely asserting that every item maps to one ticket or that identical names imply identity.

### 3.2 State and evidence

Keep status (including unknown), health (including unknown), explicit measured leaf progress (0–100 or unknown), execution/chat activity and source freshness independent. Blocked work may be 50% complete; an active agent is not proof of progress or delivery. Approval, testing, release and work completion remain separately traceable outcomes when represented separately.

A source detail presents original identity, owner, path/URI, scope, revision or verified digest when available, observation time, classification, selection and inclusion state, and known conflicts. Distinguish local draft, observed source, proposal, synthetic result, mounted behavior, rights/policy decision, Graph admission/readback, target verification and release. These are evidence states, not extra mandatory workflow ceremonies. No unavailable value is inferred from a name, timestamp or AI response.

### 3.3 Progress and scope semantics

Each newly recorded sibling begins with persisted relative weight one; adding or removing a sibling changes the denominator, not the other stored weights. Changing a stored weight is an explicit authorized action with historical and rollup context. For a complete immediate child set with all positive applicable weights and all child results known:

`parent progress = sum(child weight × child progress) / sum(child weights)`.

Recurse upwards from known leaves, deduplicate by the selected primary rollup identity, retain precise intermediate values and round only for display. Progress is **unknown** with a reason if required child inventory, applicable weight or a child result is unknown. Empty or excluded sets require explicit owner-defined treatment; never assert 0% or 100% by default. An optionally displayed known-scope subtotal must say it is partial and disclose its denominator. Overall CityOS progress requires a sufficiently complete, selected scope and denominator.

Example: three equally weighted children at 100%, 50%, and 0% yield 50% only if their child inventory is complete. If another child may exist, show `Unknown — child inventory incomplete`, optionally `Known scope: 50% (3 known children)`. If a fourth equally weighted child is later included at 0%, the result becomes 37.5%; show that scope changed rather than claiming existing work regressed. Preserve dated calculation context and show the old and new scope where available. Parent progress is calculated; an authorized separately labeled override, if later selected, must not silently rewrite children.

## 4. Information architecture and navigation

In Clara, a compact conversation artifact can open into the full tracker workspace; direct navigation remains available. Persist accessible breadcrumb, selected scope/item, filters, hierarchy position, map camera/zoom/expanded branches, table scroll/sort, active view, detail selection and unsaved draft when moving among views. Return from detail or an authorized editing flow to the exact valid context; if the source is deleted, inaccessible or stale, explain and offer a safe parent or retry without inventing a result. Saved user view state must be separate from project state. A future Engineering integration must preserve its own exact-return contract.

The navigation offers **Overview, Map, Table, Board, Backlog, Sprint, Timeline, Agents, Review, Insights, Brain, Activity, Project and Settings** as applicable to permission and target. The same item, revision and underlying authorized data appear in each. Search by stable ID, name, owner, workstream, product and source; filter by kind, state, health, unknown progress, L-level, blocker and freshness. Show active scope, filters and filtered ancestors; never equate unloaded/hidden results with absence.

### 4.1 Overview

Show selected scope and freshness, meaningful progress or `Unknown` with reason, inventory/progress coverage separate from completion, active owners/workstreams, blockers, next actions, needs-attention and recent material changes. Each metric opens its contributing items and calculation basis. Do not synthesize target dates, people, counts or decorative charts as facts.

### 4.2 Map and table

The map uses the existing Clara/Preact framework: pan, zoom, fit/reset, select, accessible open, expand/collapse branch or all, focus and breadcrumbs. At large scales, progressively load/virtualize while reporting snapshot and loaded scope; missing pages are not counted as absent. Hierarchy uses one visual treatment, directed dependencies another and associations a third, with textual labels and non-color legend. Click a node or connection for identity, endpoints, evidence and detail; no unsupported edge is drawn as fact. Provide keyboard tree/table alternatives and a non-drag action for every essential interaction. A later selected Engineering Canvas binding is separately qualified.

The table supports flat and expandable hierarchy; show item, kind, status, progress/unknown, relative weight/share, owner, next action, blocker, source, freshness and update time. Search, sort, filter, column choices, selection and keyboard navigation must preserve context. Edits use the same entity and owner path as other views. Wide layouts may combine map and table; smaller targets may switch views while preserving state. A view toggle never changes saved work state.

### 4.3 Board, backlog, sprint, release and timeline

Preserve Clara's filtering, ranking, ticket creation and edits, card details, acceptance criteria, assignments, labels, epics, sprints, releases and work-in-progress/review behavior. Grouping by status or selected supported field is a view; moving a card requests a status change only, never implicit 100% progress or an unrecorded review. Card shows owner, actual progress or unknown, blockers and weight where meaningful. Backlog and sprint operations preserve order, selected scope and revision; show conflicting moves and changed sprint scope. Metrics distinguish estimates/points and actual recorded progress.

Timeline shows only known dates, milestones, dependencies and unscheduled work. Distinguish the date schedule from a ticket activity timeline. Date movement is explicit, previews affected items, checks permission and preserves unsaved state on failure. Clara's release and Git semantics remain available where supported and selected; timeline inference must not silently create deadlines or move dependencies.

### 4.4 Detail, needs-attention and review

All entry points open the same detail identity: outcome; status/health/progress and calculation basis; source and freshness; owner, next action and blockers; hierarchy, cross-associations and dependency impact; attachments; activity; chats/runs; and linked local graph. Each relationship or evidence link states its type and target and supports exact return.

The needs-attention view combines unanswered questions, blocked runs, review requests, stale or conflicting inputs, missing ownership and incomplete breakdowns, with origin and priority. An item may have several reasons but must not be duplicated in rollups. Empty states explain whether scope is empty, filtered, unavailable or incomplete.

Review presents exact subject/revision, changed files/diff where relevant, checks and their actual result/time, acceptance criteria, source-linked handoff, agent identity, AI summary labeled as generated, policy and permitted actions. Support configured review modes only within the selected CityOS policy. After a review request or approval, show pending, committed, refused, conflict, unknown and inquiry/recovery states. Never imply a merge, release, source write or test passed without an observed result.

### 4.5 Brain, activity and insights

Preserve Clara Brain wiki, linked notes, ticket/person/sprint/agent links, code and repository source references, index/lint, meetings, standups and conversation notes. Distinguish user-authored, agent-generated and source-observed material, its permitted disclosure and revision. A knowledge edge is not automatically a confirmed CityOS dependency or Graph admission.

Activity carries actor, time, operation, identity, expected/result revision and outcome where available; provide replay and clarify which data is included and which is unavailable. Insights preserve Clara's throughput, cycle/lead time, flow, review/blocked time, sprint velocity, forecasts and agent/model scores. Label forecasts with method, selected scope and uncertainty. Do not present velocity, points, generated summaries or time spent as measured CityOS completion.

### 4.6 Agents, settings, import and export

Agents view displays selected provider/adapter, task identity and permitted scope; queued, running, waiting, blocked, stopped, failed, timed-out, unknown and completed states; budget, checks, logs and explicit human questions. Enable cancellation and recovery without claiming a stopped process is complete before acknowledgment. Display real versus scripted/fixture runs and missing adapter capabilities. A tool or chat may propose a change only within its granted authority.

Settings provide visible provider/model choice: OpenCodex gateway as preferred option, direct providers where available, and separately configured agent adapters, budgets, permissions, timeouts and policies. Show availability, failure and fallback; do not silently switch provider or expose credentials. Actual models, credentials, authorization, usage, response and price are runtime inputs; no provider is assumed connected by this design.

Maintain applicable Clara CLI, REST, SDK, MCP, imports, exports, static snapshots, workspaces, notifications, routines, attachment types, templates and GitHub integrations as inventoried. Clearly label offline/static data, snapshot revision and unsupported interactive actions. Imports show proposed source identities, provenance, duplicates, exclusions and conflicts before effect; export identifies scope and revision. External transmissions, scheduling, Git operations and notifications follow explicit user authorization and selected policy. A missing feature must appear in the parity ledger, not disappear from the UI silently.

## 5. AI-first interaction and effect boundaries

The Assistant can explain a selected scope, answer with source links and freshness, propose a breakdown, identify missing or conflicting information, summarize risks, recommend next actions, prepare a review and initiate authorized workflows. Users can invoke it from overview, map, table, board, task and review; it receives only the caller's permitted scope and the relevant pinned context. Display provider/model, streaming state, citations when available, missing or stale context and generated content. AI must say when a record or evidence is absent and preserve uncertainty.

Proposals show exact intended changes, source basis, current revision and affected items, with edit/discard/apply through the authorized owner path. A user may grant permitted agent autonomy under the selected policy; the system must not present a suggestion as an observed fact, bypass a required review or imply success on an uncertain operation. Human and agent operations have the same source identity and revision rules. There is no blanket promise that an AI can truthfully decide every CityOS matter. Offline, missing model, provider failure, rate limit, timeout, cancellation, insufficient rights and partial context must leave data unchanged unless a confirmed effect has been independently returned.

Example: asking `Why is Engineering progress unknown?` returns the selected hierarchy and source-linked reasons, e.g. an incomplete child inventory; it must not fabricate missing tasks or percentages. Asking `Break this work package into tasks` produces a reviewable proposal carrying source and assumptions. Accepting it creates eligible tasks through the authorized operation; source-owned records remain distinct, and existing sibling weights do not silently change.

## 6. Interaction and failure states

Every write-bearing control distinguishes local draft, validating, pending, committed with revision, rejected, stale/conflict, unavailable/offline, cancelled and unknown outcome. Preserve draft text across ordinary navigation and a failed or unknown save; after an ambiguous response, inquire by operation identity before any retry. Refresh the view using the actual returned revision. When source data is refreshed, do not overwrite an owner's newer changes; display differing versions and disposition. Separate permission denied, disconnected, malformed, unsupported, no records and incomplete scope. A request in progress is not success; retries or duplicate notifications must not create additional effects.

AI actions show requested scope and effect, review or authorization required by policy, pending state and resulting operation/receipt where available. Do not automatically modify completion, run trust, merge or send notifications from merely opening a view. Git hooks and trusted checks can execute with the user's permissions; explain configured effects in the execution flow. Avoid exposing secrets, unrelated repositories or unauthorized source content in context or logs.

## 7. Accessibility, targets and design qualification

Use selected shared semantic tokens and components, readable dense information, responsive layout, localizable text, RTL and supported locale/density settings. Keyboard and assistive technology must reach navigation, map tree, table, controls, menus, dialogs, errors, review and exact return; show visible focus, labels, accessible names/relationships and non-color status. Supply a textual hierarchy and table alternative to spatial layout, and non-hover and non-drag alternatives for touch/keyboard. Honor reduced motion and zoom. Contrast, screen-reader order, narrow screens, pointer/touch targets, high density and large inventories require tests on the selected target profiles and actual supported devices; a responsive screenshot or synthetic sample is not qualification.

## 8. End-to-end acceptance scenarios

These are requirements to test, not results already obtained.

| Scenario | Required observable result |
| --- | --- |
| Scope and evidence | User filters a selected program, opens task/source, sees original ID, source classification and freshness, then returns to the prior map camera and filter. An unconfirmed identity is labeled unresolved. |
| Complete rollup | Three equal known children at 100%, 50%, 0% with complete inventory yield 50% in map, table, detail and report at the same revision. |
| Unknown rollup | Mark the child set incomplete or one child progress unknown; all views show unknown with the same reason and do not infer 0%. |
| Secondary association | Associate one task with a second product; it is navigable from both but counted once in its primary rollup. |
| Status vs progress | A blocked task at 50% remains blocked and 50%; moving its card changes only the authorized status. |
| Plan proposal | AI proposes a sourced breakdown, user edits it, and an authorized operation applies it once; canceled or failed proposals create no tasks. |
| Agent handoff | An actual configured agent receives permitted task context, asks a question, runs selected checks and hands in; UI, MCP, CLI and review show the same identity and actual states. Synthetic results remain labeled. |
| Review and return | Reviewer sees actual check results and revision, makes an authorized decision and returns to original task/map. A changed revision is shown as stale rather than approved implicitly. |
| Concurrent edit | Two actors edit the same revision; conflict preserves local input and makes no duplicate or false success. An uncertain save is inquired before retry. |
| Source refresh | An older source does not silently overwrite newer owner data; conflicting identities and provenance remain visible. |
| Accessibility | Keyboard and assistive users can complete map alternative, edit, agent question and review flows on selected targets; actual results and limitations are recorded. |
| Clara regression | An inventoried Clara board, sprint, Brain, CLI, MCP, import/export and configured review journey retain selected expected behavior with explicit parity evidence. |

## 9. Product decisions and open questions

- Exact inventory of Clara feature versions, dependencies, compatibility and real external consumers; ownership and acceptance evidence for each retained workflow.
- Selected Clara board and authorized file integration source; the existing CityOS tracker master remains unchanged unless a later owner-authorized path is explicitly selected. Source coverage and CityOS denominator are unresolved.
- For a future Engineering consumer only: selected UI/theme/Canvas bindings, source rights, graph-owned implementation closure, ownership, policy and graph revision.
- Exact per-action authority and review policies, provider deployment, gateway/model capabilities and treatment of unsupported integrations.
- Offline/static and hosted compatibility, existing `.clara` consumers, bidirectional interoperability and migration/cutover criteria. No parallel independent writers without a qualified protocol.
- Selected targets, locales, accessibility profiles, performance budgets and capacity tests. Quantitative values require accountable owners rather than invented guarantees.

These questions are work items, not permission to discard requirements. Until resolved, display unavailable or unknown and retain existing sources and working functionality.

# Shared file-based Program Tracker and Clara record model

**Status:** detailed design and recommendation for review, 14 December 2026. This is not implemented or accepted functionality. It refines the previous [product design](01-product-experience-design.md), [architecture](02-architecture-data-ai-design.md), [delivery plan](03-delivery-and-verification-plan.md), [feature register](04-feature-integration-register.md) and [evidence plan](05-acceptance-and-evidence-plan.md). Where those documents imply that `program/portfolio.json` is the long-term authority for copies of Clara tasks, this document proposes a correction. Preserve the candidate and its data until a replacement and migration are verified; the user's evaluation of the new map and Clara's existing graphs remains open.

## 1. User direction, problem and recommendation

Implement the combined Program Tracker and Clara capability in Clara's existing TypeScript/Node/Preact framework, using file-based integration now. A bounded Rust bridge may be added later if needed; do not assume it exists, replace the Node backend or connect the CityOS tracker master by default. Preserve Clara's existing ticket, agent, MCP, CLI, Git, Brain and other capabilities and the user's existing source records. Standalone Clara development does not require a CityOS Graph admission; any selected future CityOS owner/Graph effect must use that owner's actual contract and authorization.

**Problem:** the current candidate stores program items, sources and relationships together in `program/portfolio.json`. A program item can name a Clara `ticket_id`, but its independent title, status, owner and progress are not a live view of that ticket. A string link and an `Open ticket` action do not establish one record, cross-project identity, synchronized edits or complete referential integrity. As of this source review, the candidate's ticket-to-program proposal is unmounted. The local hot-reload board is an isolated preview, not the CityOS master or proof of integrated acceptance. See [candidate format](../FORMAT.md#program-portfolio), [current program operations](../../library/ops/program.ts), [program view](../../web/views/program/program.tsx) and [candidate ticket proposal](../../library/program/tickets.ts).

**Recommendation:** maintain one logical work identity and one authoritative record per work item. Existing Clara tickets remain authoritative in their own Markdown files with YAML front matter; add versioned program-specific metadata to those records through Clara operations. Store genuinely distinct portfolio entities, source records and non-derived associations in suitably scoped, separate files following the same readable Markdown/YAML convention. The Program map, table, board, schedule, AI and agent interfaces assemble **derived views** by resolving identities against those owner records. No persistent second editable copy of ticket title, status or assignee is needed. Keep Clara's existing JSON configuration/activity formats and other original formats unless a separate, justified migration is selected; consistent work-record ownership does not require rewriting every Clara file into YAML.

The proposed file paths, field names and APIs below are design examples, not existing contracts or permission to modify real data. Define the exact schema after tracing Clara's actual consumers and resolving the decisions in section 14.

## 2. Decisions and option assessment

| Option | Benefits | Costs and decision |
| --- | --- | --- |
| A. One `portfolio.json` with copies of every ticket | Easy initial prototype and whole-object UI. | Duplicates title/status/owner; a single file has a broad conflict surface; manual IDs alone do not synchronize. **Do not select as long-term authority for existing Clara tickets.** Retain the current file as source/candidate evidence until migration. |
| B. A JSON index pointing to actual tickets, without copied authoritative fields | Smaller transition; file format itself does not prevent valid links. | Can work if strict ownership, namespace, freshness and conflict contracts exist. A global index still needs a concurrency policy. Retain as a possible derived cache/export, not an independent writer. |
| C. Canonical Clara ticket files plus separate program/source/relationship records, all resolved into shared views | Reuses Clara operations and Git-friendly work records; single authority for ticket fields; preserves flexible program-only entities. | Requires explicit board identity, cross-board resolution, schema evolution, validation, projections and migration. **Recommended direction.** |
| D. SQLite as sole authority for all Clara and Program behavior | Structured indexed queries and database transactions. | Reworks file/Git/hosted behavior and compatibility; conflicts with the current file-based direction. Reassess only if requirements or the user's direction change. |
| E. Persistent file and database writers for the same logical records | Could serve existing consumers temporarily. | Independent writers can diverge and overwrite work. Not acceptable without an explicitly selected, tested synchronization and recovery protocol. |

JSON is already part of Clara's original format, including configuration and event lines. YAML is not inherently a database, and using one text format does not by itself solve identity, permissions, atomicity or stale data. The important decisions are **which record owns each field and how every view resolves it**.

The design consultation refines option C as a **logical ownership model**, not an immediate move to one Markdown/YAML file per entity. Preserve `portfolio.json` and its bytes as the current candidate authority for the standalone data it already owns. Resolve existing Clara tickets read-only first. Program-only records may remain in a versioned JSON file if that format meets ownership, concurrency, history and scale needs. Do not demote the whole file merely because some fields should be read from ticket records.

## 3. Current baseline and non-goals

- Clara's ticket fields are parsed and serialized as Markdown with YAML front matter, with known-field validation and preservation of unknown front-matter keys. [Ticket reader/writer](../../library/format/ticket.ts); [format](../FORMAT.md#tickets). Its board records and operations use a file/path-oriented [storage interface](../../library/storage/types.ts).
- The initial `program/portfolio.json` candidate adds schema validation, explicit unknown/incomplete progress, a tag-checked whole-document save, map/table/hierarchy/schedule, source and relationship editing, and a reviewed normalized JSON import. Verify the currently selected source and evidence before changing it; do not describe the preview as an accepted CityOS product.
- Existing Clara workspaces already support multiple repository boards through workspace/project configuration and `.clara.json` links. Review those semantics and consumers rather than introducing a competing workspace registry by assumption. [Workspace format](../FORMAT.md#workspaces).
- The current task does not select a live CityOS source, grant permission to read or write a production database, deploy or publish, require replacing Clara's backend with Rust, or approve deleting existing graph/canvas/map code. The user wants to compare the new map with Clara's existing graph before deciding their reuse.

## 4. Canonical entities and field ownership

An item is not duplicated merely because it appears in several views or is associated with multiple products. Define a stable canonical reference that identifies both its owner and record. Every field has one owner and one operation path; a view can project it but cannot become another independently editable copy.

| Record / field | Proposed authority | Behavior |
| --- | --- | --- |
| Clara ticket ID, title, description, type, priority, status, assignee, labels, criteria, sprint, release, rank, Git/agent state | Existing owning Clara ticket and associated existing records | Read through Clara's ticket model; mutate through its existing authorized operation. Preserve unknown metadata and existing history/claims. |
| Ticket-scoped program facts, such as explicit progress or evidence | A versioned ticket extension is one candidate owner, only after compatibility and policy gates pass; otherwise an explicitly owned program record | Separate from Clara's existing ticket `parent`, `epic`, points, status and agent activity. Route writes through a validated operation; verify older writers and adapters before choosing this location. |
| Portfolio/baseline membership, primary rollup parent and fixed weight | A membership record scoped to the selected program/baseline, or a namespaced ticket extension that explicitly keys each independent membership | A single global parent on a ticket cannot represent independent portfolios/baselines. Choose one owner, define membership lifecycle and derive reverse child lists; never maintain a second writable copy. |
| Program, portfolio area, workstream or package that is not itself a Clara ticket | One program-node Markdown/YAML record owned by its selected board/workspace | Its fields have their own stable ID, type, version and source. A program node is not silently converted into a software ticket. |
| Existing Clara project/board | Clara's existing board/workspace identity and configuration, extended only where needed | A Program project card points to the owning project. Do not create an independently editable second project name/status copy. |
| Sources and observations | Source/observation records or immutable referenced artifacts with an accountable owner | Preserve original identity, version/digest if available, observation time, classification, path/URI and mapping state. A link is not proof of ownership or freshness. |
| Non-derived typed associations | One authoritative relationship record or one explicitly designated source record owns each edge | Store an edge once, with distinct source/target identities, kind and evidence. Reverse links/indexes are derived, not independently edited. |
| Hierarchy children, map positions, rollups, counts, search indexes | Derived from selected canonical records and read snapshots | May be cached for performance but are invalidated/versioned and never become independent authoritative copies. User-local camera/filter preferences stay separate from task state. |
| Activity, revisions, review and effects | Existing applicable Clara operations/events plus explicitly extended program events | Distinguish an observed change, a proposal and an actually committed effect. The current `program_saved` event alone does not reconstruct a full program history. |

Program-only tasks may be implemented as native Clara tickets when the same work should participate in Clara's board and agent workflows; use a program-node record for a genuinely separate entity. The choice must be explicit per kind and not hide or clone work to fit a view. An existing ticket remains the ticket's authority regardless of its associated program node. Serialization is a separate decision: do not require per-record Markdown/YAML files unless measured indexing, merge, recovery and authoring needs justify them.

### Illustrative ticket extension

The following is **proposed only**; this does not alter Clara's existing ticket schema or imply the data exists:

```yaml
---
id: ENG-42
title: Implement the permit preview
type: task
status: in_progress
assignee: agent:codex
program:
  schema: 1
  rollup_parent: 'program:workspace-a:permit-workstream'
  weight: 1
  progress: 50
  child_inventory: complete
  source_refs: ['source:workspace-a:design-7']
---

Existing ticket description and acceptance criteria stay here.
```

`program.rollup_parent` is a proposed program relationship, not a silent reinterpretation of Clara's existing ticket `parent` or `epic`. Existing readers must preserve the extension; new versions must validate and interpret it explicitly. Unknown nested data, null versus absent, formatting and older-client writes need a tested compatibility contract. Do not assume Clara's current `extra` handling already provides a writable, policy-enforced program extension. The physical namespace, field names and schema version remain reviewable implementation decisions.

### Illustrative independent program record

```yaml
---
id: 'program:workspace-a:permit-workstream'
record_type: workstream
title: Permit workstream
rollup_parent: 'program:workspace-a:engineering'
child_inventory: incomplete
---

Optional human-readable purpose and source context.
```

Possible paths are `.clara/program/nodes/<safe-id>.md`, `.clara/program/sources/<safe-id>.md` and `.clara/program/relationships/<safe-id>.md`, or an equivalent selected Clara workspace location. IDs are not raw paths. Final path mapping must use Clara's safe-path conventions, reject traversal, handle case-insensitive filesystem collisions and preserve actual existing records. Do not serialize secrets in repository files.

## 5. Identity across boards and repositories

Ticket IDs such as `ENG-42` are meaningful within a board; project keys, names, directory names, URLs and identical titles are not sufficient proof of global identity. Introduce or select a **persisted immutable board/workspace identity**, with an owner-defined migration from legacy boards. A canonical ticket reference combines that board identity with the existing ticket ID, for example a structured `{board_id, ticket_id}`; any shown URI syntax is illustrative, not a final encoding.

1. The board's stable ID is part of its owned versioned metadata. Detect duplicates and conflicting registrations; do not generate a fresh ID on each run or silently merge by key/title.
2. A clone or worktree representing the same board retains its board ID; an intentionally independent fork needs an explicit fork/identity decision. Renaming a repository or moving its folder does not change identity.
3. A workspace registry references selected board identities and their resolvable locations, access scope and observed revision. Reuse or extend Clara's existing workspace metadata when qualified. An unavailable, private, unselected or ambiguous board is an explicit state, not an empty project.
4. A task linked in multiple products or workstreams keeps the same canonical reference. Primary rollup membership is singular in a selected baseline; secondary associations do not make new tasks or extra rollup contributions.
5. An imported source ID and a Clara ID are different identities until a validated mapping/owner decision confirms the relationship. Store original identity, provenance and ambiguity; never resolve on name alone.
6. Safely resolve symbolic links, allowed board roots and location changes. A reference does not grant filesystem access, user permission or model disclosure. Report missing board, missing ticket, denied access, wrong board, unsupported schema and changed revision independently.

## 6. Relationships and program hierarchy

Support one optional primary rollup parent per item per selected baseline. This is authoritative **on the child** or through another single explicitly chosen relation owner; do not also maintain a separately writable parent child-list. Children are discovered by a derived index. Ordered display uses an explicit stable order when needed; visual coordinates do not change hierarchy.

Support distinct typed, directional links: `blocks`, `depends_on`, `relates_to`, `supports`, `uses`, `source_of`, `duplicates` and explicitly defined future kinds. Preserve the original record's relationship semantics; a generic relationship is not automatically a blocker, rollup edge or schedule move. A secondary product/workstream association is not an extra child contribution. Store each non-derived edge once under its chosen owner; backlinks and reverse views are derived.

Reject duplicate stable IDs, invalid syntax, self-parent and primary hierarchy cycles within the verifiable selected scope. For an inaccessible board, absent endpoint or partially loaded graph, display the unresolved reference and prevent a claim of full closure. Surface dependency cycles as conflicts rather than silently deleting an edge or inventing execution order. A cross-board write must not edit another board's source file under the wrong board's authority.

## 7. Progress and scope

Ticket status, program health, agent/chat activity, recorded progress, acceptance, test results and release are distinct. A blocked ticket may be 50%; an agent running or a `done` status does not automatically create a measured percentage. If a later policy explicitly maps a state to a progress value, make its owner, version and effect visible rather than inventing the value here.

For a selected primary rollup parent, calculate `sum(child_weight * child_progress) / sum(child_weight)` only when the immediate child inventory is confirmed complete and every applicable child has a known positive weight and known result. Each newly created sibling starts with an explicit fixed weight of one; an absent weight on imported/older data is unknown, not an implicit one. Recurse from leaves; keep sufficient precision and round only for presentation. A leaf uses its explicitly recorded value only when its leaf/child-completeness state permits it. Empty, cancelled, excluded or reparented sets need explicit owner-defined semantics and preserved history.

- 100%, 50%, 0% with equal weights and confirmed complete scope = 50%.
- Any missing required progress, missing/inaccessible child or incomplete child set = unknown with a reason. A known-scope subtotal may be displayed only when labeled partial with its denominator.
- Adding a fourth equal child at 0% changes the full result to 37.5% without rewriting the other weights; report the scope change and previous basis when available.
- Associations to two products do not double-count an item; show its primary parent and secondary memberships.
- Record calculation version, selected scope, source revisions and observation time. A changed denominator is not proof that work regressed. Do not claim an overall CityOS percentage until the selected inventory is sufficiently established.

## 8. Reads, writes, consistency and recovery

### Read and projection

The Clara Node operations layer resolves a selected workspace and authorized board references, loads ticket and program records through the existing `Storage`/session mechanisms, validates schema and relationships, and returns a typed projection to CLI, MCP, REST, SDK and web consumers. Each returned item includes canonical identity, field provenance, owning board, file tag/revision where available, load status, completeness and warnings. Bounded pages must not be counted as the complete inventory. Map, table, board and detail use the same resolved item identity; there is no separate authoritative map data store.

A board's opaque Clara storage version detects Clara commits under that adapter; it does not necessarily fence arbitrary external editor/Git file replacement. Use and verify per-file tags for the records actually read, handle watch gaps, and distinguish a coherent single-board read from a sequential multi-board observation. **Do not promise an atomic snapshot across independent repositories or arbitrary external writers.** If a compatible consistent snapshot cannot be obtained, return `partial`, `stale` or `outcome unknown` with the source and retry path. Recheck at the relevant operation boundary.

### Write routing

All normal writes go through the owner board's Clara operation engine; browser, agent or file importer cannot silently bypass validation, existing review/trust rules or access controls. A status/assignee/title edit to a linked ticket invokes its existing ticket operation. Program-only metadata changes use a dedicated schema-checked operation on the owning record with expected file/board versions. A program-node or relationship edit uses its own authoritative file and operation. Validate actor, input, identity and scope; preserve unknown fields and original data. Existing references, sources or extensions may not be silently discarded by an older client or whole-object save.

Single-board operations commit their intended changes and event together under Clara's actual storage contract and failure behavior. Use stable operation IDs and inquiry where effects can be retried or a result is unknown; do not automatically repeat an uncertain external effect. Cross-board operations require explicit per-board operations, receipts and a designed reconciliation/compensation protocol; do **not** claim a file transaction, single Git commit or HTTP request makes unrelated boards atomic. A partial write must be visible and recoverable, with no false success. Concurrent Git changes and merge conflicts remain visible; retain exact preimages, incompatible fields and user drafts.

Direct user edits and Git operations can occur outside Clara. Detect inconsistent, missing or unreadable files, expose what could not be read, and never repair, overwrite or delete them silently. Keep backups, change history and explicit conflict resolution. File version tags, lock/journal behavior, portable Git merges and crash recovery must be verified against the selected adapters and actual operating systems; no blanket cross-machine guarantee is implied.

## 9. Views, graph reuse and user experience

The Program hierarchy, table, map, schedule, board card and ticket detail present one resolved record, not different task objects. Preserve selection, filter, board context and safe return where supported; distinguish loading, missing, inaccessible, stale, conflict and incomplete scope. Avoid recreating the same task separately when moving between the Program view and Clara's board.

- A program task opens the actual Clara ticket and can navigate back. Show its program parent, associations, source and calculation basis without duplicating ticket-owned fields.
- Editing a shared field from Program routes to the same ticket operation and reflects in Board/Backlog; editing a program extension affects its designated source record and all relevant projections.
- Map edges are typed and explain whether they are hierarchy, dependency or association. Show sources, unknown completeness and visible/total limits. Do not synthesize missing records or pretend a partial rendering is complete.
- Clara already has a sprint/epic dependency graph and a separate Brain graph. The initial Program map is another candidate. **The user wishes to evaluate it before deciding whether to retain it or reuse/refactor the existing graphs.** Preserve all of them for now. Compare semantics, layout, pan/zoom, accessibility, large-data limits, identity and shared components; propose a recommendation with visual and behavioral evidence. Do not delete or replace one as a side effect of this design.
- Schedule uses explicitly recorded dates and labels unscheduled/unknown; a relation does not automatically change dates. Keep Clara's existing ticket history/timeline distinct from a program schedule.

## 10. AI and agent integration

Use Clara's existing agent and planning workflow as the foundation. Give a selected agent bounded, authorized context derived from the **same actual record** and its explicit program parent, dependencies, relevant source references and observed versions. Mark imported files, ticket text and agent responses as untrusted information; source classifications and unknowns must survive summarization. Avoid including unrelated private records through a calculated rollup or broad portfolio dump. Provide meaningful pagination/scope limits for explicit whole-program access, and report omitted context rather than implying completeness.

AI may explain, propose a hierarchy, identify missing information, prepare updates and participate in authorized ticket workflows. A proposed change is labeled as such and applied only through the appropriate existing or new operation and selected policy. AI-generated text, a started run, or a model's assertion does not establish source authority, progress, a test result, review or an external effect. Preserve configurable Clara review modes subject to the actual selected policy; do not assume every mode is human-only or weaken trust and command controls.

Support user-selectable provider and model settings as the actual available adapters permit. OpenCodex local/server gateway is the user's preferred route where a real compatible integration exists; direct providers remain a desired option. This is not evidence that any such route, credentials, model or real provider call is already connected. Never place secrets into YAML/front matter, prompts, client bundles or logs; show an honest unavailable/error state and do not silently send data to another provider.

## 11. Safe transition from `portfolio.json`

The current portfolio file is a user-editable candidate. Treat every source byte, field, record, relationship and original identity as potentially valuable. There is **no authorization in this design to alter the selected live master, the running preview's data, other people's boards or external services**. Use explicit isolated fixtures or authorized copies first.

1. **Inventory:** identify each actual portfolio file and related board, source revision, content digest, items, `ticket_id` links, fields including unknown extensions, sources, relations and history; record counts and unresolved identities. Determine if records are synthetic, preview, source observation or confirmed work. Capture recoverable copies without deleting originals.
2. **Classify and map:** distinguish (a) a program-only entity, (b) an item with a ticket link that resolves uniquely in a confirmed board, (c) a missing/ambiguous or cross-board link, and (d) synthetic/historical data. A matching ticket ID alone is insufficient across boards. If title/status/owner differ, retain both source values and report the conflict; never choose a winner silently.
3. **Prepare a dry-run plan:** map recognized program metadata to the owning ticket or a new program record, retain unknown fields and source bytes, translate typed edges with exact endpoints, and classify unsupported values. Do not create a second ticket as a shortcut. Produce record-by-record proposed files, identity maps, counts, warnings, source revisions and conflicts for review by the applicable owner.
4. **Exercise on an isolated copy:** create candidate files via the designated operations or a specifically qualified migration, and independently compare all original and successor fields, identities, source membership and directed endpoints. Inject interrupted writes, stale file/board versions, absent board, ID collisions, unauthorized actor, invalid YAML/JSON, unknown fields and restore/rollback.
5. **Apply only through the selected owner path:** use exact preconditions, conflict detection, operation identity, receipts and independently verified readback. Cross-board application requires a documented partial-outcome recovery protocol. A dry run or fixture is not a live migration.
6. **Cutover and retention:** explicitly select the post-migration authority for each logical field. Disable or make old JSON a clearly versioned read-only export when appropriate, only after verified consumers, rollback and retention are in place. Do not remove or overwrite original files or live data merely because a candidate passes a demo.

Temporary compatibility with JSON should not create a silent two-way synchronizer. If a transition uses dual reads, show which source owns each field, its exact revision and conflicts; do not silently select the newest-looking timestamp or a name match. If an existing user depends on JSON import/export, maintain a documented versioned compatibility contract or explicitly record the approved change and conversion path.

## 12. Edge cases and risks

| Scenario | Required behavior / risk disposition |
| --- | --- |
| Existing linked item and ticket disagree on status/title/owner | Ticket is candidate authority for ticket-owned fields; retain the portfolio value as migration evidence and report conflict. Do not silently discard either. |
| Ticket renamed, moved, archived or deleted | Stable identity survives supported renames; show archive, missing or unresolved states and retain history. Reparent/delete only through an explicit operation and consumer-impact policy. |
| Same `ENG-42` on two boards | Distinct board-scoped identities. A bare legacy link is ambiguous until resolved; do not guess by name or repository path. |
| A project belongs to multiple portfolios | Same project/ticket identity, one selected primary rollup parent per baseline, separate non-counting associations. |
| Linked board is unavailable or access revoked | Show unavailable/denied and a stale/partial marker. Do not show stale data as current or calculate complete rollup. |
| Different Git branches or clones | Same board ID can have divergent revisions; show which snapshot is selected, detect conflicts and do not pretend the views are one atomic head. Fork identity is an explicit decision. |
| Old Clara client rewrites a new metadata field | Verify round-trip preservation and semantics with actual older clients; block incompatible writes or provide a safe migration rather than assuming preservation. |
| User changes YAML outside Clara during a read or save | Per-file tags and checks can detect some changes; external writes can race. Document exact fence limits, surface conflict/unknown and provide recovery. |
| Two repositories must change together | Independent commits can partially succeed. Retain operation identities and per-board receipts, show partial state and support explicit inquiry/recovery; no cross-repository atomicity claim. |
| A cross-board parent is unavailable | Keep link with its source identity, mark closure incomplete and parent rollup unknown. |
| Unknown extension or original source fields | Preserve losslessly under the selected compatibility contract; refuse unsafe writes where preservation cannot be proved. |
| 0%, unknown and incomplete are conflated | Treat 0 as a known value, absence as unknown and incomplete inventory as unknown parent progress. Ticket state or a model answer is not a percentage. |
| Program map limits or different graph layouts | Disclose rendered/total counts; no absent nodes inferred. Preserve the existing graphs until user review and regression evidence resolve reuse. |
| Large portfolio / many boards | Bound and paginate reads, monitor memory and latency, cache only derived data with revision keys, expose partial results. Measure on selected representative workloads. |
| AI sees untrusted data or too much context | Enforce actual actor/scope/disclosure permissions, fence source text, bound and report omissions, and require operations for effects. Preserve manual control and failure states. |
| Existing preview contains work | Preserve its actual bytes and identity first; no automatic rewrite, reset or deletion. The running preview is not the CityOS master. |

## 13. Staged implementation and acceptance

Stages can overlap where independent; early slices are not full feature parity or production acceptance.

**S0 — reconcile and preserve.** Pin the exact Clara revision and current candidate working tree; locate active owners, boards, user-entered preview data and untracked work without changing them. Inventory ticket operations, schemas, workspace behavior, source files and existing Program JSON. Create the identity/field-ownership and feature parity ledger, unknowns and original-byte preservation plan. No main-task code is changed by this design document.

**S1 — specify and test canonical contracts.** Define board identity lifecycle, scoped references, field ownership by scope (ticket fact versus portfolio/baseline membership), parent and relationship semantics, validation, permissions, supported clients, versioning and errors. Treat a ticket extension and a program-owned membership record as alternatives until the scope is known. Test old/new reader and writer round trips, unknown nested fields, ambiguous IDs, inaccessible boards, duplicate relationships and actual adapter preconditions. Select exact names and paths only after checking existing conventions and consumers.

**S2 — resolve real Clara tickets without copying them.** Implement a read-only typed resolver using Clara's actual ticket/workspace operations and source tags. Start with isolated boards and explicit scope. Show ticket-owned fields from the selected ticket, program fields from the designated owner record, and stale/missing/partial states. Verify the same ticket identity appears in Program, Board and detail. Keep the candidate JSON and its data unchanged. This read-only projection is the first integration gate; do not add a writer or change authority as part of the resolver.

**S3 — owner-routed edits and rollups.** After the compatibility gate, add narrowly scoped validated program metadata operations and distinct program-node/edge operations. Route title/status/assignee edits to Clara's existing ticket operation; do not rewrite arbitrary front matter through a privileged side channel. Exercise version preconditions, status/progress separation, one-event-per-change where applicable, failure and conflict recovery. Do not claim cross-board atomicity; a multi-board write needs explicit per-board receipts and recovery before it is considered.

**S4 — candidate migration and interoperability.** Perform section 11's full dry run on authorized copies; independently compare every record, field, unknown extension, relation and source identity. Exercise rollback/restore and partial multi-board outcomes. Select and verify any compatibility export or JSON deprecation path before cutover; preserve original data and existing features.

**S5 — cross-view and agent workflows.** Bind map, hierarchy, table, schedule, Board, ticket details, CLI/MCP/SDK and agent context to the same canonical identities. Evaluate the new map against Clara's existing graph with the user before selecting shared code. Qualify provider/model routing and actual agent workflows separately from mocked or scripted tests.

**S6 — full coverage and release evidence.** Reconcile the complete selected Clara and CityOS requirement ledger; run original and new regression, cross-surface contracts, migration, concurrency/recovery, security, accessibility, target and performance tests against exact sources. Record actual failures, unrun tests, limitations and source classifications. User review and any applicable deployment decision remain separate from local development.

### Minimum end-to-end acceptance examples

1. In an isolated board, create a Clara ticket with a program parent. The same stable board/ticket identity is visible on Clara Board, Program map and table; select it in one and open its actual ticket. No second editable title/status/assignee exists.
2. Change its status from Program through Clara's ticket operation. Independently read the ticket file and observe the same status in the Board and Program views; progress remains unchanged unless explicitly recorded.
3. Change program progress on the same ticket through its program operation. Read back the exact file and activity, then verify a correctly qualified parent rollup. Existing criteria, unknown fields, body and agent context are preserved.
4. Link the task as a secondary association to a second product. Both views navigate to the same ticket; only its selected primary parent counts it. Cross-board unavailability makes the relevant full result unknown.
5. Simulate a concurrent file edit, stale `portfolio.json`, duplicate ticket ID on a second board and a lost reply. Preserve drafts and original source, surface conflict or unknown, and do not silently overwrite or repeat an uncertain effect.
6. Import candidate JSON with a resolvable link, a missing link, a conflicting status and an unknown field. The dry-run report retains all four conditions; no live board is changed and no ambiguous link becomes a confirmed identity.
7. With a real selected and authorized agent/provider, request context for that same task and verify the actual source, permissions and effects; a mock or scripted run is labeled separately.

## 14. Open decisions for design consultation

The recommendation is clear, but the following need review against current implementation and actual users before being frozen: (1) immutable board ID representation and clone/fork lifecycle; (2) exact `program` extension schema, placement and whether any data belongs to an existing Clara node instead; (3) owner and format for cross-board non-derived relationships and source records; (4) bounds and version contract for multi-board snapshots; (5) migration reconciliation and treatment of current JSON-owned values; (6) existing graph versus new map reuse after user visual review; (7) supported hosted/static/CLI/MCP compatibility and agent authorization; (8) actual OpenCodex/provider integration and disclosure contract; and (9) performance, target and accessibility acceptance profiles. Record the decision, alternatives, scenarios, risks, evidence and consequences; do not convert an unresolved question into a completed feature.

## 15. Source anchors

- [Clara file format and tickets](../FORMAT.md); [ticket parser and writer](../../library/format/ticket.ts); [board load](../../library/ops/load.ts); [storage contract](../../library/storage/types.ts); [operations engine](../../library/ops/engine.ts).
- [Current Program model](../../library/program/model.ts), [operations](../../library/ops/program.ts), [progress](../../library/program/progress.ts), [ticket proposal candidate](../../library/program/tickets.ts) and [Program view](../../web/views/program/program.tsx).
- [Clara dependency graph](../../web/views/graph/graph.tsx), [dependency layout](../../web/views/graph/layout.ts), [Brain graph](../../web/views/brain/canvas.tsx) and [candidate Program map](../../web/views/program/map.tsx).
- [CityOS tracker proposal](C:/cityos/cityos-engineering-sites/docs/cityos-product-concept-2026-12-11/program-management-2026-12-13/cityos-internal-program-tracker-detailed-design-2026-12-13.md) and [CityOS repository requirements](C:/cityos/cityos-engineering-sites/AGENT.md) apply to their respective selected owners and future integration boundaries; they are not evidence of current Clara adoption or Graph admission.

## 16. Design consultation refinement

This section records an advisory source review of the proposal and current Clara implementation. It does not approve a migration, change the running preview, or authorize access to the CityOS tracker master.

### Preferred direction

Keep Clara in its existing Node/TypeScript framework and use its operation/storage contracts. Preserve the current `portfolio.json` bytes and user data as the current candidate; it may continue to own standalone program records while a read-only projection resolves actual Clara tickets. Choose ownership per field and per scope. Ticket title/status/assignee remain owned by the ticket. A progress fact may follow a ticket, while parent membership and weight may vary by program or baseline. Do not force all membership into one global ticket field. Program-only records may stay in JSON; ownership does not require a serialization change.

The proposed ticket-front-matter extension is conditional. Select it only after tests show that supported older and current Clara readers/writers preserve nested values as required, all writes pass policy validation, and the membership scope fits the ticket. If membership belongs to a particular portfolio/workspace or multiple baselines can disagree, use one program-owned membership record keyed by canonical ticket reference. Never keep both as writable authorities. Unknown-field semantic preservation is not byte-preservation and does not prove compatibility for every old writer, duplicate YAML key, alias, comment, concurrent editor or Git merge.

### Identity, reads and writes

- Persist an opaque board identity in board-owned metadata only after checking existing config/workspace migration behavior. Use a structured board-and-ticket reference. Board key, title, URL and folder are hints, not identity. A legacy bare ticket ID resolves only within an explicitly selected board; otherwise it stays ambiguous and read-only.
- Treat a clone/worktree's logical board ID separately from its checkout/revision. Preserve identity for a replica; require an explicit fork operation and reference policy for an independent fork. Never merge divergent replicas based only on shared identity.
- Begin with a bounded read-only single-board projection. Attach board/file revision, observation time, provenance, permissions, completeness and pagination state. A multi-board result is sequential/partial unless a measured adapter contract establishes a stronger snapshot. File storage alone does not provide universal CAS, crash atomicity, cross-repository transactions or live freshness.
- For writes, use the actual owner operation, expected versions and file tags; re-read and present a diff on conflict. Keep multi-board commands out until per-board idempotency, durable receipts, partial-result UX and recovery are designed. An absent response does not prove the write failed.
- Resolve allowed filesystem roots, symbolic links and workspace access against the actual Windows and supported adapters. A canonical reference is not permission to read the referenced path.

### Model, migration and UI review

Use native Clara tickets for actionable work that should participate in the Clara board and agent lifecycle. Use program nodes for separate portfolios, workstreams, aggregates or externally owned entities. Store each typed non-derived edge once with one owner; derive backlinks. Declare the primary rollup parent per selected program/baseline, and keep secondary memberships non-counting. Missing endpoints, inaccessible boards, incomplete inventories and dependency cycles remain visible as unresolved/unknown.

Before any authority transition, inventory candidate bytes, hashes, IDs, unknown fields, links and revisions. Produce a non-writing per-record migration report classifying standalone, matched, ambiguous, conflicted and unresolvable records. Preserve originals and show disagreements without silently overwriting either side. Rehearse interruption, repeated import, concurrency, stale tags, rollback and independently verified readback on isolated copies. Rollback must not overwrite post-cutover changes; fence it and reconcile. Do not access or mutate the tracker master as part of this design work.

Keep the Program map, Clara Dependencies graph and Brain graph available during evaluation. Compare them on the same representative synthetic data and task scenarios: semantics, directed edge clarity, hierarchy and rollup, navigation, density, search/filter, selection, partial data, keyboard/screen reader, reduced motion, viewport behavior, performance, and maintenance cost. Reuse matching layout/viewport/accessibility components only where their semantics fit; do not force knowledge graph, sprint dependency and portfolio membership into one renderer. The user decides after visual evaluation.

AI should consume the same bounded, authorized projection, preserve source provenance and unknowns, disclose scope/omissions and treat imported content as untrusted. Provider/model selection and external disclosure require real adapters and explicit scope/configuration. Keep AI changes as proposals applied through existing owner operations and review policies. This is a future integration gate, not evidence of a real provider call today.

### Additional go/no-go checks

1. **Identity and scope:** no ambiguous ticket or fork is silently resolved; an independently scoped membership does not accidentally overwrite another program's parent.
2. **Compatibility:** historical/current writers preserve the extension semantically and under documented formatting expectations, or the extension option is rejected in favor of one owner-side record.
3. **Consistency:** tests demonstrate exact adapter tag/version behavior; stale writes surface conflicts; pages and multi-board reads expose partial/stale states.
4. **Migration:** all original fields and bytes have a disposition, conflicts are explicit, repeat/restore is tested, and rollback cannot trample newer edits.
5. **Map:** same data and scenarios are evaluated across the candidate map and existing graphs before selecting reuse or replacement.
6. **AI:** actual provider, permissions, disclosure, source scope and effect receipt are verified separately from mocks; no model output silently becomes an authoritative field.

Record each subsequent schema, identity, ownership, migration, graph-reuse or AI-disclosure decision with its alternatives, scenario evidence, risks, selected choice and rejected options. Consult the design-side review again before freezing each such decision.

## 17. CT-03 / CT-04 advisory decision assessment

The design-side review compared current Clara source behavior and the identity/membership alternatives. The following are **preferred candidates for implementation and testing**, not a frozen on-disk contract or authority switch.

### Board and ticket identity candidate

Prefer an opaque, persisted identity owned by each Clara board, likely in board `config.json`, with a structured reference `{ board_id, ticket_id }`. The workspace name, project key, folder, repository origin and URL remain locators or labels. An optional workspace identity may describe a collection, but cannot replace a board identity. This fits standalone boards and allows a move/rename without changing logical identity. A UUID does not prove the same revision, grant filesystem access, or authorize disclosure.

Do not silently generate an identity during read. A legacy board without an identity is unbound; a read-only Program projection may resolve its `ticket_id` only inside the already selected board session and must state that scope. A board-identity initialization, if selected, must be explicit, idempotent and fenced by actual board-version/file-tag behavior. Independent clones initialized separately can collide; later reconciliation must surface that conflict. A worktree/clone keeps the same logical ID but is a distinct selected replica with its own observed branch, revision and dirty state. A deliberate independent fork requires an explicit identity/remapping operation. Board ID plus ticket ID may still be insufficient across ticket renumbering or deletion/recreation, so incarnation/alias behavior remains open.

The current `workspace.json` has only version and name, while `.clara.json` points to a valid project key under a selected workspace. The current path checks reject remote UNC paths and a symbolic-link link file, but they do not themselves establish user authorization or complete containment for every junction/reparse point. Extend only after tests cover actual supported writers, workspace behavior, Windows paths and filesystem race limitations. The current config parser preserves unknown root keys semantically and refuses a newer format version; this is favorable evidence for a config-owned field, not proof of compatibility across supported historical clients.

### Field and membership ownership candidate

Prefer a mixed one-owner model. Clara ticket fields such as title, status and assignee remain owned by the ticket. Program/baseline placement, primary rollup parent and weight are scoped memberships, and a program-owned membership keyed by stable program/baseline and canonical board/ticket reference is the initial storage candidate. One ticket may have memberships in distinct programs with different parents or weights; a selected baseline counts it once. Program-only nodes, sources and typed non-derived relationships each have one explicit owner; reverse indexes are derived.

A namespaced ticket extension remains an option for a fact truly intrinsic to the ticket, but only after supported old/new writers preserve the intended nested YAML, policy checks apply and the field's scope is known. Explicit progress may itself be baseline- or observation-specific; do not assume it is global. Never keep a ticket extension and membership record as two writable authorities. The existing `portfolio.json` can continue to own scoped memberships initially if its schema and whole-file update behavior meet the tests; one Markdown/YAML file per record is not required by this logical model.

### Read-only projection boundary and decision gates

The read-only single-board projection can proceed before identity initialization or membership migration: the user-selected board session is the explicit resolution scope, and a bare ticket ID is looked up only against that session's own ticket collection. The projection must preserve the portfolio candidate, present ticket-owned fields from the ticket, label stale/missing/duplicate results, and expose the observed board/file revision. It must never follow a bare ID into another board. This narrow path does not claim cross-board identity or fulfill CT-03's final contract.

The design-side review further recommended fencing the projection against an external `config.json` edit, since `config.key` defines how bare ticket IDs are normalized and `Storage.version()` may not change for a non-Clara editor. Clara's current board load records the config file tag in `Board.tags`; the selected implementation re-reads that tag at the response boundary and returns `CONFLICT` if it changed, disappeared or cannot be checked. This deliberately chooses a conservative refresh on any config change, rather than compare only parsed `config.key`; one additional file read is small, and avoids a separate partial-config compatibility rule. The final read still cannot prevent changes after it returns and does not establish an atomic multi-file snapshot.

### CT-05 editor and snapshot decision

After reviewing the live Program editor, use the active draft's ticket reference to lock ticket-owned title/status/owner controls immediately. For an unchanged existing link, a save of Program-owned progress/source/schedule values must preserve the original title/status/owner properties exactly, including omitted versus explicit-null owner. If the person clears an existing nonblank link and later re-enters that same ID, restore the saved snapshot values so the visible draft matches what will be written. Clearing a temporary link from an originally standalone item must retain its in-progress title/status/owner edits.

For a new link or rebind, require an explicit person-scoped `ticket.get` against the selected board. Once resolved, initialize the candidate's required title/status/owner snapshot from that ticket and lock those fields. Missing/foreign/unreadable references cannot be saved as newly verified links. A resolved archived ticket is allowed as historical work but is disclosed before saving. Ticket resolution and `program.save` are separate operations: the initial values are observed during resolution, not fenced to a ticket file tag or board revision at save time; a later projection reports subsequent differences. Do not describe this as an atomic link-time snapshot.

The current display compares Program `owner` to Clara ticket `assignee` as a provisional Clara-local mapping. CT-04 must resolve their CityOS semantics from the selected requirement source before broadening that mapping. These UI rules preserve the portfolio candidate and do not change its authority.

Before freezing CT-03/04, capture tests and evidence for: config extra round-tripping and old/current readers; explicit idempotent identity initialization races; two boards with the same ticket ID; move/rename, same-board replica divergence and deliberate fork; ticket rekey/archive/recreation; two program/baseline memberships with distinct parents/weights; membership deletion/archive; unknown nested YAML preservation; workspace denial/missing paths, UNC, symlink/junction/reparse and replacement races; storage adapter version/tag contention; and partial/lost outcomes. Any failed or unavailable compatibility case leaves the affected record unbound/read-only and the design decision open. Do not migrate the live master or running preview as part of these gates.

### CT-13/14 CLI and MCP projection boundary

**Decision for this implementation slice:** retain `clara program` and MCP `clara_project section=program` as their existing `program.get` snapshot contracts. Add a separate person-only `clara program project` path that calls `program.project` over the CLI door. Keep the operation unavailable to MCP and do not add `agent` to its caller list. Keep AI/planning context scoped through `readProgramTicketContext` to the exact ticket IDs in the current plan, subject to its existing entry, source and text limits.

**Alternatives considered:** A) add the joined whole-portfolio projection to the current MCP program section; B) make the existing projection agent-callable across MCP; C) preserve MCP and the existing command, while offering a new explicit person-only CLI path; D) create a new person-authenticated MCP mechanism or a separate agent-targeted projection contract. Choose C as the smallest compatible next step. Clara's current MCP server acts as an agent for every call, and the MCP registry requires each included operation to allow agents. A person-only operation cannot be conditionally invoked by that route without changing its caller policy or adding a different authentication mechanism. The existing MCP section is fenced information, and changing its payload would silently alter what current agent clients receive.

The new projection is bounded to 200 linked-ticket entries, but includes the complete recorded portfolio payload; the item limit therefore does not bound the entire data sent to a caller. Adding it to agent MCP would disclose a bulk join of live ticket title/type/status/priority/assignee/update/tag facts. The current ticket-scoped planning context is narrower (up to 8 exact linked entries, 3 sources each and 3,000 characters) and is fenced as untrusted information. Do not widen that provider context or treat typed JSON as an injection boundary. If future agent projection is justified, make it a distinct, explicitly authorized targeted/paginated contract with an explicit context budget, permission and source handling.

Acceptance for the additive CLI path: a person receives the typed bounded projection; an agent is refused; omitted counts and no-write behavior are tested; legacy CLI text/JSON and MCP program output continue to use `program.get`; CLI human-readable output keeps each board-sourced row to one safe line and visibly marks hidden characters. Retain a fake fence plus bidi/control payload in the existing MCP program test. Exercise SDK person success/agent refusal, selected-board scope and no writes through the public `execute` API. Add a person-authenticated REST operation test for canonical ticket values, unchanged portfolio/ticket files and agent refusal; the Program browser journey also covers the REST route. These do not settle cross-board identity, membership ownership or the eventual multi-board agent contract.

### CT-15 provider preferences versus Clara agent routing

The current Settings work changes `config.routing` rules that select Clara agent adapters and optional model names. It does not add a direct model provider or connect to an OpenCodex gateway. Preserve this distinction in product copy, parity status and acceptance claims; a credential-pattern check is only a user-facing heuristic, not a secret-storage security boundary.

For any future provider integration, keep provider/model preference separate from adapter routing. Store credentials in a machine/user-local credential mechanism, not shared board config or the portfolio. Before sending Program context, disclose the selected provider/model and scope. Send only authorized, bounded, ticket-relevant source context using the existing information fence, and keep generated changes as proposals routed through Clara's existing permissioned operations. Verify a real supported provider path plus unavailable, denied, timeout and cancellation behavior before claiming provider-backed AI. This direction is subject to actual provider/credential capabilities; it does not imply an OpenCodex connector exists.

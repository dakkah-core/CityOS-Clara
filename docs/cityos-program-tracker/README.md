# CityOS Program Tracker + Clara: design and delivery package

**Status:** design and implementation plan for review, 14 December 2026. This package proposes a single, fully integrated, AI-enabled feature union. It does not claim that the product, Rust backend, graph admission, source population, Clara parity, actual provider/agent integration or target acceptance exists. No deployment, data migration, production credential use or external write is authorized by these documents.

## Documents

1. [Product and experience design](01-product-experience-design.md) — users, program model, views, workflows, AI experience, accessibility and outcome scenarios.
2. [Architecture, data and AI design](02-architecture-data-ai-design.md) — Clara's TypeScript/Node file-based owner, operations, compatibility, AI, recovery and the optional future Rust/Graph boundary.
3. [Delivery and verification plan](03-delivery-and-verification-plan.md) — ordered work packages, dependencies, gates, migration and qualification.
4. [Feature integration register](04-feature-integration-register.md) — grouped Clara and CityOS feature union, cross-surface behavior and traceability work.
5. [Acceptance and evidence plan](05-acceptance-and-evidence-plan.md) — exact-source parity, migration, progress, real AI, target journeys and release evidence.

## Direction and boundaries

- **Updated direction, 14 December 2026:** implement the combined capabilities in Clara's existing TypeScript/Node/Preact framework and file-based architecture. This supersedes the earlier proposal to port Clara's backend to Rust and use SQLite as its primary store. Continue preserving Clara behavior, CityOS requirements, source identity and history.
- Clara's existing shared operation engine and `.clara` file storage are the initial authority for tracker changes; browser, CLI, MCP and agents use that same path. File-based integration does not by itself select a CityOS source, authorize a master database write or establish synchronization.
- A Rust bridge is optional future work if required to connect a selected CityOS owner. It must have an explicit source, contract, permissions, identity/version mapping, conflict/retry and readback behavior; Node remains a Node backend. Do not create the bridge or a second writer by assumption.
- The [CityOS graph-driven generation requirements](C:/cityos/cityos-engineering-sites/AGENT.md) remain applicable to a future CityOS Engineering product integration, graph admission and Rust-owned effects. Standalone Clara development and its local file-based acceptance do not require graph admission or a Rust rewrite, and they do not prove CityOS integration.
- Enable AI across workflows with the user's provider/model selection, preferred OpenCodex gateway and direct-provider options where actually available. AI output, source facts, proposals, owner-approved operations and observed results remain distinguishable.
- Full scope means **all applicable Clara and CityOS features**, not just a minimum slice. The grouped register is an initial inventory; the delivery plan requires exact operation-by-operation and requirement-by-requirement reconciliation. Preserve existing functionality until equivalent behavior, consumers, lineage and recovery are established.

## Current baseline and uncertainty

The Clara fork was inspected at `06f8293bada8c3a19249d870629a4e8b6d444e5e` (version 1.1.0). Its Node dependencies were installed with scripts disabled and its build succeeded for local evaluation. The Ledger browser demo is a scripted fictional project; it is not a real provider or CityOS end-to-end integration. Clara's [status](../STATUS.md) reports upstream tests and limitations as of its own date; the full suite was not run for this design exercise.

The existing CityOS desktop viewer is read-only and labels its inventory incomplete. The CityOS tracker [detailed design](C:/cityos/cityos-engineering-sites/docs/cityos-product-concept-2026-12-11/program-management-2026-12-13/cityos-internal-program-tracker-detailed-design-2026-12-13.md), [SQLite candidate](C:/cityos/cityos-engineering-sites/candidates/program-tracker-sqlite/README.md) and [temporary preview candidate](C:/cityos/cityos-engineering-sites/apps/engineering-web/tracker-preview/README.md) contain proposals/source-level evidence, not proof of a completed or accepted integration. Recheck live state and active ownership before implementation.

## Open decisions and first work

1. Confirm the relevant product, design, tracker data, AI, security and Clara-compatibility owners; reconcile concurrent work and reserve any required build/test lane. Coordinate Engineering Backend and Graph owners if a later integration is selected.
2. Pin the exact selected source and feature denominator, shell/design, rights, consumer, target and toolchain; inventory existing Clara operations and CityOS requirements with explicit unresolved items. Select a graph-admission route only for a future integration that requires it.
3. Define `.clara` file format evolution and compatibility for CLI/MCP/SDK, hosted/static modes and existing boards; document any future optional CityOS bridge separately.
4. Implement the combined app using an isolated file-based board first; qualify any later source import or bridge without writing the existing CityOS master or modifying shared infrastructure by assumption.
5. Keep all unverified claims and decisions visible; obtain the user's review before deployment.

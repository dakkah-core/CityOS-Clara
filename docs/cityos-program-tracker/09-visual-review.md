# Program visual review

The Program views and Clara's existing graphs remain available. This comparison uses the synthetic `test/fixtures/program-demo` portfolio on a disposable browser board. The review test explicitly maps its three demo links to `PAY-3`, `PAY-4` and `PAY-5`, keeps a missing `PAY-999` link, adds a synthetic ticket dependency chain and adds links to a synthetic Brain note. The ticket titles in the seeded board are the live ticket facts; the copied portfolio titles are snapshots. This is a test correspondence, not an identity mapping for CityOS.

| Surface | What the review can establish | Task to evaluate |
| --- | --- | --- |
| Program Map | Primary parent paths, directed recorded associations, branch collapse/focus, search paths, fit/pan/zoom and exact item selection. Limits and unknown progress are disclosed. | Find a workstream, follow its parent and a directed association, zoom to a selected item, return to all roots. |
| Program Hierarchy | Expandable primary tree with the same selected item and search. Associations do not become parents. | Find a deeply nested item using keyboard navigation and compare with Map. |
| Program Table | Flat matching records, sortable columns and exact ticket links. Progress uses the full recorded scope, including when a query hides children. | Sort by progress, inspect unknowns, open a linked ticket and return. |
| Program Schedule | Recorded dates and unscheduled work; no dates are inferred. Relationships are shown only for the displayed scope. | Find scheduled and unscheduled work, then inspect a dependency. |
| Ticket Dependencies | Sprint/epic ticket dependencies, with cycle reporting and ticket/run progress. It does not represent Program membership or weight. | Trace the synthetic ticket chain in dependency order and open its ticket. |
| Brain | Note paths and wikilinks, including possible virtual or ghost nodes. A wikilink does not establish a blocker or a Program parent. | Follow the synthetic note links using the accessible tree and compare navigation. |

Run `node scripts/e2e.mjs program-review.spec.ts --workers=1 --retries=0` to capture the six surfaces and the full Map viewport in the isolated test output. The browser journey checks that the map begins within the viewport and each surface opens; the separate `program-branches.spec.ts` covers keyboard controls, search, focus, zoom and axe. The screenshots are review aids, not screenshot baseline assertions or a human preference decision.

The Hierarchy capture expands the recorded branches. The Table capture uses a 2560 × 1080 review viewport so the horizontally scrollable columns can be inspected together; the Map viewport capture uses the normal desktop size. The browser returns to its original size for the remaining surfaces.

Map ordering follows file order for roots and siblings; parents are placed at the midpoint of their child rows. A missing or omitted parent becomes a visible root for layout only, with no invented edge. The drawing is limited to 200 nodes and 400 recorded links. Fit on a large forest can make labels small; use focus or Zoom to selected item, or use Hierarchy/Table. Selection remains available in the inspector when a branch is hidden. Search temporarily opens its ancestor paths and preserves the user's collapse state when cleared.

The user still needs to compare readability, navigation and task completion on representative devices and choose a preferred default. No existing graph is removed or repurposed. CityOS scope and identity remain unapproved.

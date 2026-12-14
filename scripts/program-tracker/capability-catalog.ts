/**
 * Build a source-linked Clara capability catalog from the live operation registry and its
 * CLI/MCP declarations. This is an inventory aid, not proof that every feature passed runtime
 * acceptance or that the CityOS requirements denominator is complete.
 *
 * Run from the repository root with:
 *   npx tsx scripts/program-tracker/capability-catalog.ts
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { COMMANDS } from '../../cli/commands.js';
import { OPERATIONS } from '../../library/ops/registry.js';
import { TOOLS } from '../../mcp/tools.js';

const root = process.cwd();
const output = resolve(root, 'docs/cityos-program-tracker/08-clara-capability-catalog.md');

function filesUnder(path: string): string[] {
  return readdirSync(resolve(root, path), { withFileTypes: true }).flatMap((entry) => {
    const child = `${path}/${entry.name}`;
    if (entry.isDirectory()) return filesUnder(child);
    return /\.(?:ts|tsx|mts)$/.test(entry.name) ? [child] : [];
  });
}

function markdown(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll('\r', '').replaceAll('\n', ' ');
}

function sourceLink(path: string, line?: number): string {
  const fromDoc = relative(resolve(root, 'docs/cityos-program-tracker'), resolve(root, path))
    .split(sep)
    .join('/');
  return `[${path}${line === undefined ? '' : `:${line}`}](${fromDoc}${line === undefined ? '' : `#L${line}`})`;
}

const operationSource = new Map<string, { path: string; symbol: string; line: number }>();
for (const path of filesUnder('library/ops')) {
  const source = readFileSync(resolve(root, path), 'utf8');
  const declarations = [...source.matchAll(/export const (\w+)\s*=\s*defineOperation\(\s*\{/g)];
  for (let index = 0; index < declarations.length; index += 1) {
    const declaration = declarations[index];
    if (declaration === undefined || declaration.index === undefined) continue;
    const end = declarations[index + 1]?.index ?? source.length;
    const body = source.slice(declaration.index, end);
    const name = body.match(/\bname:\s*['"]([^'"]+)['"]/u)?.[1];
    if (name === undefined) continue;
    const line = source.slice(0, declaration.index).split(/\r?\n/u).length;
    operationSource.set(name, { path, symbol: declaration[1] as string, line });
  }
}

const webFiles = filesUnder('web').map((path) => ({
  path,
  source: readFileSync(resolve(root, path), 'utf8'),
}));
const testFiles = filesUnder('test').map((path) => ({
  path,
  source: readFileSync(resolve(root, path), 'utf8'),
}));
const publicApi = readFileSync(resolve(root, 'library/index.ts'), 'utf8');
const routerSource = readFileSync(resolve(root, 'web/state/router.ts'), 'utf8');
const viewsSource = readFileSync(resolve(root, 'web/views/index.ts'), 'utf8');
const pathFiles = filesUnder('library');
const pathValues = new Map<string, string>();
for (const path of pathFiles) {
  const source = readFileSync(resolve(root, path), 'utf8');
  for (const match of source.matchAll(
    /export const ([A-Z][A-Z0-9_]*(?:PATH|DIR))\s*=\s*['"]([^'"]+)['"]/g,
  )) {
    if (match[1] !== undefined && match[2] !== undefined) pathValues.set(match[1], match[2]);
  }
}

const routeBlock = routerSource.match(/export const VIEWS = \[([\s\S]*?)\] as const/u)?.[1];
const viewBlock = viewsSource.match(/export const BUILT_VIEWS:[\s\S]*?= \[([\s\S]*?)\n\];/u)?.[1];
const snapshotBlock = viewsSource.match(
  /export const SNAPSHOT_VIEWS[\s\S]*?\[([\s\S]*?)\]\.includes\(view\.name\)/u,
)?.[1];
if (routeBlock === undefined || viewBlock === undefined || snapshotBlock === undefined) {
  throw new Error(
    'Could not parse Clara route/view registry; update the capability catalog generator.',
  );
}
const routeNames = [...routeBlock.matchAll(/'([^']+)'/gu)].map((match) => match[1] as string);
const snapshotNames = new Set(
  [...snapshotBlock.matchAll(/'([^']+)'/gu)].map((match) => match[1] as string),
);
const componentImports = new Map<string, string>();
for (const match of viewsSource.matchAll(/const (\w+) = lazy\(\(\) => import\('([^']+)'\)/gu)) {
  if (match[1] !== undefined && match[2] !== undefined) componentImports.set(match[1], match[2]);
}
for (const match of viewsSource.matchAll(/import \{\s*(\w+)\s*\} from '([^']+)'/gu)) {
  if (match[1] !== undefined && match[2] !== undefined) componentImports.set(match[1], match[2]);
}
const viewRecords = [...viewBlock.matchAll(/\{\s*name: '([^']+)',([\s\S]*?)\n {2}\},/gu)].map(
  (match) => {
    const name = match[1] as string;
    const body = match[2] as string;
    const title = body.match(/\btitle: '([^']+)'/u)?.[1] ?? name;
    const component = body.match(/\bcomponent: (\w+)/u)?.[1] ?? 'unknown';
    const specifier = componentImports.get(component);
    const basePath =
      specifier === undefined
        ? undefined
        : `web/views/${specifier.replace(/^\.\//u, '').replace(/\.js$/u, '')}`;
    const componentPath =
      basePath === undefined
        ? undefined
        : ['.tsx', '.ts', '.js']
            .map((extension) => `${basePath}${extension}`)
            .find((path) => existsSync(resolve(root, path)));
    const declarationOffset = viewsSource.indexOf(`name: '${name}'`);
    const indexLine = viewsSource.slice(0, declarationOffset).split(/\r?\n/u).length;
    return {
      name,
      title,
      component,
      componentPath,
      indexLine,
      listed: /\blisted: true\b/u.test(body),
      snapshotComponent: snapshotNames.has(name)
        ? name === 'docs'
          ? 'DocsView'
          : component
        : undefined,
    };
  },
);
const viewNames = new Set(viewRecords.map((view) => view.name));
if (routeNames.length !== viewRecords.length || routeNames.some((name) => !viewNames.has(name))) {
  throw new Error(
    `Route/view registry mismatch: ${routeNames.length} routes, ${viewRecords.length} built view entries.`,
  );
}
const viewRows = routeNames.map((name) => {
  const view = viewRecords.find((candidate) => candidate.name === name);
  if (view === undefined) throw new Error(`Missing view registry entry for route ${name}.`);
  const component =
    view.componentPath === undefined
      ? `unresolved component \`${view.component}\``
      : sourceLink(view.componentPath);
  const snapshot =
    view.snapshotComponent === undefined ? 'not included' : `yes; \`${view.snapshotComponent}\``;
  return `| \`#/${view.name}\` — ${markdown(view.title)} | ${component} (\`${view.component}\`) | ${sourceLink('web/views/index.ts', view.indexLine)} | ${view.listed ? 'sidebar' : 'hidden/machine'} | ${snapshot} |`;
});
const ticketOverlayLine = routerSource
  .slice(0, routerSource.indexOf("if (first === 'ticket'"))
  .split(/\r?\n/u).length;
const legacyRunsLine = routerSource
  .slice(0, routerSource.indexOf("if (first === 'runs'"))
  .split(/\r?\n/u).length;

const rows = OPERATIONS.map((operation) => {
  const source = operationSource.get(operation.name);
  const sourceText = source === undefined ? '' : readFileSync(resolve(root, source.path), 'utf8');
  const pathSymbols = [...new Set(sourceText.match(/\b[A-Z][A-Z0-9_]*(?:PATH|DIR)\b/g) ?? [])]
    .filter((symbol) => pathValues.has(symbol))
    .map((symbol) => `${symbol}=${pathValues.get(symbol)}`);
  const commands = COMMANDS.filter(
    (command) => command.op === operation.name || command.uses?.includes(operation.name),
  ).map((command) => ({
    name: command.name,
    kind: command.op === operation.name ? 'direct' : 'composed',
  }));
  const tools = TOOLS.filter((tool) =>
    tool.operations.some((candidate) => candidate.name === operation.name),
  ).map((tool) => tool.name);
  const web = webFiles
    .filter(({ source: text }) => text.includes(operation.name))
    .map(({ path }) => path);
  const testNames = new Set(
    [operation.name, source?.symbol].filter((name): name is string => name !== undefined),
  );
  const tests = testFiles
    .filter(({ source: text }) =>
      [...testNames].some((name) =>
        name.includes('.') ? text.includes(name) : new RegExp(`\\b${name}\\b`, 'u').test(text),
      ),
    )
    .map(({ path }) => path);
  const sdk = operation.doors.includes('sdk')
    ? source !== undefined && new RegExp(`\\b${source.symbol}\\b`, 'u').test(publicApi)
      ? `declared; public symbol \`${source.symbol}\``
      : 'declared; operation symbol not found in public index scan'
    : 'not declared';
  const webEvidence =
    web.length > 0
      ? web.map((path) => sourceLink(path)).join(', ')
      : 'no direct operation-name reference found';
  const testEvidence =
    tests.length > 0
      ? `${tests.length} lexical path reference${tests.length === 1 ? '' : 's'}: ${tests.map((path) => sourceLink(path)).join(', ')}`
      : 'no direct test-name reference found';
  const boundary =
    pathSymbols.length > 0
      ? pathSymbols.join(', ')
      : 'selected operation/transaction source; no direct path constant in module';
  const sourceEvidence =
    source === undefined ? 'operation source not resolved' : sourceLink(source.path, source.line);
  return [
    `| \`${operation.name}\` — ${markdown(operation.title)} | ${operation.callers.join(', ')} | ${operation.readOnly ? 'read-only' : 'writes'} | ${operation.doors.length > 0 ? operation.doors.join(', ') : 'internal library'} | ${commands.length > 0 ? commands.map(({ name, kind }) => `\`clara ${name}\` (${kind})`).join(', ') : 'no direct CLI command found'} | ${tools.length > 0 ? tools.map((name) => `\`${name}\``).join(', ') : 'no MCP tool mapping'} | ${operation.doors.includes('rest') ? `\`POST /api/ops/${operation.name}\`` : 'not declared'} | ${sdk} | ${webEvidence} | ${boundary}; ${sourceEvidence} | ${testEvidence} |`,
  ].join('');
});

if (
  operationSource.size !== OPERATIONS.length ||
  OPERATIONS.some((operation) => !operationSource.has(operation.name))
) {
  const missing = OPERATIONS.filter((operation) => !operationSource.has(operation.name)).map(
    (operation) => operation.name,
  );
  throw new Error(
    `Operation implementation scan is incomplete (${operationSource.size}/${OPERATIONS.length}); missing: ${missing.join(', ')}`,
  );
}

const content = `# Clara capability catalog (operation registry)

**Observed:** 14 December 2026. **Source:** current dirty worktree based on HEAD \`6f0260df34473aae8f8b611ad22c1c725c1368de\`; this is a source snapshot, not a release revision. **Generated:** \`npx tsx scripts/program-tracker/capability-catalog.ts\`.

This catalog enumerates all **${OPERATIONS.length} operations currently present in \`library/ops/registry.ts\`** and joins their declared caller/door/read-write contracts to CLI command specs, MCP tools, generic REST routing, SDK public symbols, direct web source references and lexical test references. It is the Clara operation inventory portion of CT-02, not an exhaustive product feature list or CityOS parity denominator.

## Reading the evidence

- Caller and door columns are source declarations. They do not prove runtime permissions, adapter availability, or successful user journeys.
- REST exposure is the generic \`POST /api/ops/:name\` route for operations that declare the REST door. SDK records the declared door and whether its operation symbol appears in \`library/index.ts\`.
- CLI commands are joined from \`cli/commands.ts\`; each mapping is marked direct or composed through a command's \`uses\` list. MCP names are joined from \`mcp/tools.ts\`, whose tools may combine multiple operations.
- Web and test links are lexical references to the operation name/export symbol. All matching test paths are listed (the count is lexical, not a behavior count). An absent match means “no direct text reference found,” not proof that a route or behavior is absent. Tests still need scope review before being accepted as behavior evidence.
- File boundary lists path constants referenced in the operation's implementation module where detectable. Other effects may be indirect through transaction helpers; inspect the linked module and its callees before asserting the exact read/write set.
- Every row has CityOS mapping **unresolved** until an accepted CityOS requirements source and complete denominator are selected. Clara capability presence does not imply parity or acceptance.

## Operation-by-operation source map

| Operation and declared purpose | Callers | Declared effect | Declared doors | CLI command specs (direct/composed) | MCP tools | REST route | SDK surface | Direct web source references | File boundary and implementation source | Lexical test path references (all) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${rows.join('\n')}

## Web route and built-view map

This table maps the **${routeNames.length} named view routes** in \`web/state/router.ts\` to the built entries in \`web/views/index.ts\` and marks static-snapshot inclusion. It does **not** claim that every view's behavior, permission branches, responsive states or acceptance tests have been reviewed; those remain unverified unless 04/07 link specific evidence. The special ticket overlay and legacy runs alias are listed separately below.

| Route and title | Built component source | View registry declaration | Sidebar state | Static snapshot |
| --- | --- | --- | --- | --- |
${viewRows.join('\n')}

### Special route patterns

| Pattern | Current routing behavior | Source and mode boundary |
| --- | --- | --- |
| \`#/ticket/:id\` | Opens the shared TicketPanel over the originating view. Program links use the targeted selected-board operation in the live app; static export reads only captured answers and intentionally omits Program-item navigation. | ${sourceLink('web/state/router.ts', ticketOverlayLine)}, ${sourceLink('web/shell/app.tsx')}, ${sourceLink('web/views/ticket/panel.tsx')}; static availability follows the underlying snapshot view, not a global ticket-route flag. See [CT-20](07-implementation-tracker.md#ct-20). |
| \`#/runs\` | Legacy alias; parses to \`agents?show=runs\`. | ${sourceLink('web/state/router.ts', legacyRunsLine)}; Agents is not included in static snapshots. |

## Non-operation product surfaces and workflow crosswalk

| Clara capability | Current source surface | Current evidence / classification | CityOS integration status |
| --- | --- | --- | --- |
| Program map, hierarchy, table, schedule and shared query | \`web/views/program/program.tsx\`, \`query.ts\`, \`map.tsx\`, \`schedule.tsx\`, \`table-sort.ts\` | Isolated Program browser journey and focused query/sort tests are recorded in [implementation tracker](07-implementation-tracker.md); partial for broader parity, large-list and target accessibility work. | Partial; CityOS denominator, field mapping and selected-board identity remain open. |
| Program item/source/relationship editing and transfer | Program web editor; \`program.save\`, \`program.preview_import\`, \`program.get\`; CLI adds \`clara program project\` | Existing portfolio candidate remains; preservation/stale-write unit evidence is in \`test/unit/ops/program.test.ts\`; JSON round-trip/import UI is not a CityOS file adapter. | Partial; no CityOS file exchange authority or migration. |
| Linked ticket projection | \`program.project\`, exact selected-board ticket lookup and Program inspector | Person-only CLI/REST/SDK contract; exact bounds, no-write and door evidence in Program tests and E2E. | Partial; no cross-board resolution or stable global board ID. |
| TicketPanel Program links | \`web/views/ticket/panel.tsx\`, \`program.links_for_ticket\`, \`programItem\` route parameter | Shared panel is reached from Board, Backlog, Sprint and ReviewRoom; close/return and exact item navigation journeys are recorded in 07. This is ticket detail context, not inline membership views. | Partial; broader cross-view Program operations and Insights drilldown are not established. |
| Static export Program summaries | \`library/export/snapshot.ts\`, \`web/client/snapshot.ts\`, TicketPanel static branch | Bounded offline ticket summaries, explicit empty/missing/stale states and E2E are recorded in 07; large real-adapter performance and a full static Program page remain open. | Partial; no static full portfolio or CityOS authority. |
| Synthetic local preview seed | \`scripts/program-tracker/seed-preview.ts\`, \`preview-path.ts\` | Optional \`--dry-run\` / \`--seed\` helper invokes Clara operations only, accepts an empty DEV Development preview under the OS temp directory, rejects populated boards, and performs a selected-board projection readback. The six-item live storyboard is intentionally smaller than the eight-item manual fixture at ${sourceLink('test/fixtures/program-demo/README.md')}; \`test/unit/program/demo-fixture.test.ts\` validates its portfolio, DEM config and bundled ticket links, while browser E2E uses separate disposable boards. These are synthetic examples, not parity evidence. | Not applicable; synthetic preview only. |
| Agent, chat and planner Program context | \`library/context/program.ts\`, \`ticket.context\`, \`library/conductor/dispatch.ts\`, \`cli/chat.ts\`, \`library/conductor/planner.ts\`, MCP \`clara_context\`; legacy bulk \`program.get\` via CLI/MCP/REST/SDK | Automatically injected context is bounded to selected-board exact-ticket links and fenced. Separately, \`program.get\` remains person+agent on all four doors; \`clara_project section=program\` returns the complete recorded portfolio, including stored source URIs and unknown fields. That legacy explicit bulk-read path is preserved, so overall agent-visible Program data is not limited to the bounded automatic context and is not generally URI-free. No real provider-backed Program journey, provider/model disclosure or reviewed-effect acceptance is established. | Partial; provider path and external data policy open. |
| Clara file formats and workspace layout | [\`docs/FORMAT.md\`](../../docs/FORMAT.md), \`library/format/\`, \`library/program/model.ts\` | Source-described contracts include Markdown tickets with YAML front matter, live/archive folders, JSON config, optional JSON Program portfolio, JSONL activity, sprint/release records, JSON saved views, Markdown docs/profiles/templates, attachments, workspace.json plus .clara.json locators, and machine-local .local/.cache. The operation boundary cells above identify detectable path constants; this source map does not assert every read/write path or adapter guarantee. | Partial inventory; compatibility and actual adapter guarantees remain under CT-16/17. |
| Brain and Dependencies graph alternatives | \`web/views/brain\`, \`web/views/dependencies\`, Program Map | All are retained; no comparative user task study or selection to reuse/remove one is recorded. | Evaluation pending; no graph is retired. |
| CityOS tracker file exchange | No selected adapter or accepted source in this fork | No CityOS master is connected; no import/export round-trip or independent CityOS readback is claimed. | Missing / source selection unresolved. |

This catalog should be refreshed whenever the operation registry, door declarations, CLI commands, MCP tool composition or source paths change. It does not replace per-capability acceptance evidence in the feature register.
`;

mkdirSync(resolve(root, 'docs/cityos-program-tracker'), { recursive: true });
writeFileSync(output, content, 'utf8');
console.log(
  `Wrote ${OPERATIONS.length} operation rows to ${relative(root, output).split(sep).join('/')}`,
);

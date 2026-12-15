/**
 * A repeatable local-disk scaling sample for CT-20's static snapshot path. It creates an
 * isolated synthetic Clara boards through registered operations plus temp-only knowledge-page
 * fixtures through the storage adapter. It measures ticket detail, Program links and the
 * remainder separately, renders the final static page in headless Chromium, then removes only
 * each realpath-verified temporary root.
 *
 * Run with: npx tsx scripts/program-tracker/bench-static-snapshot.ts
 * Diagnostic only: it is not an agreed export-time budget or a remote-adapter benchmark.
 */
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fixedEnv } from '../../library/env.js';
import { takeSnapshot } from '../../library/export/snapshot.js';
import { staticPage } from '../../library/export/static.js';
import { pagePath } from '../../library/format/paths.js';
import { loadLog } from '../../library/log/log.js';
import { execute, type Session } from '../../library/ops/engine.js';
import { createBoardCache } from '../../library/ops/load.js';
import { programSave } from '../../library/ops/program.js';
import { projectInit } from '../../library/ops/project.js';
import { OPERATIONS } from '../../library/ops/registry.js';
import { ticketCreate } from '../../library/ops/tickets.js';
import { diskStorage } from '../../library/storage/fs.js';
import { memoryLocalStore } from '../../library/storage/memory.js';

const PERSON = 'benchmark';
const TICKET_COUNTS = [100, 400] as const;
const PROGRAM_ITEM_COUNT = 4_000;
const WARMUP_RUNS = 2;
const MEASURED_RUNS = 10;
const KNOWLEDGE_PAGE_COUNT = 12;
const KNOWLEDGE_PAGE_BODY = 'bounded example content for a static knowledge page. '.repeat(145);
const TICKET_DESCRIPTION = [
  'Synthetic static snapshot benchmark ticket body.',
  ...Array.from(
    { length: 100 },
    (_, index) => `Acceptance note ${index + 1}: representative synthetic detail.`,
  ),
].join('\n');
const TEMP_PREFIX = 'clara-program-static-bench-';
const tempBase = realpathSync(tmpdir());
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(process.cwd(), '.playwright-browsers');
const { chromium } = await import('@playwright/test');

function makeRoot(): string {
  const root = mkdtempSync(join(tempBase, TEMP_PREFIX));
  const resolvedRoot = realpathSync(root);
  if (dirname(resolvedRoot) !== tempBase || !basename(resolvedRoot).startsWith(TEMP_PREFIX)) {
    throw new Error('Refusing to use a benchmark directory outside its direct temporary root.');
  }
  return resolvedRoot;
}

function cleanBenchmarkRoot(path: string): void {
  try {
    const latestRoot = realpathSync(path);
    if (
      latestRoot !== path ||
      dirname(latestRoot) !== tempBase ||
      !basename(latestRoot).startsWith(TEMP_PREFIX)
    ) {
      process.stderr.write('Refusing to clean a benchmark directory whose final path changed.\n');
      process.exitCode = 1;
      return;
    }
    rmSync(latestRoot, { recursive: true, force: true });
  } catch {
    process.stderr.write('Unable to verify or clean the isolated benchmark directory.\n');
    process.exitCode = 1;
  }
}

function percentile(values: number[], quantile: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(quantile * sorted.length) - 1)] ?? 0;
}

async function measureStaticBrowser(
  root: string,
  snapshot: Awaited<ReturnType<typeof takeSnapshot>>,
): Promise<Record<string, number | null>> {
  const webRoot = join(root, 'site');
  cpSync(join(process.cwd(), 'dist', 'web'), webRoot, { recursive: true });
  const indexPath = join(webRoot, 'index.html');
  const index = readFileSync(indexPath, 'utf8');
  const html = staticPage(index, snapshot, 'Synthetic static snapshot benchmark · Clara');
  writeFileSync(indexPath, html, 'utf8');

  const contentTypes: Record<string, string> = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.js': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
  };
  const server = createServer((request, response) => {
    const relative = decodeURIComponent(
      new URL(request.url ?? '/', 'http://benchmark').pathname,
    ).replace(/^\/+/, '');
    const file = resolve(webRoot, relative || 'index.html');
    if (!file.startsWith(`${webRoot}${sep}`)) {
      response.writeHead(404).end();
      return;
    }
    void readFile(file).then(
      (body) => {
        response.writeHead(200, {
          'content-type': contentTypes[extname(file)] ?? 'application/octet-stream',
        });
        response.end(body);
      },
      () => response.writeHead(404).end(),
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ headless: true, channel: 'chromium' });
  try {
    const page = await browser.newPage();
    const externalRequests: string[] = [];
    page.on('request', (request) => {
      if (!request.url().startsWith(origin) && !request.url().startsWith('data:')) {
        externalRequests.push(request.url());
      }
    });
    const started = performance.now();
    const response = await page.goto(`${origin}/`, { waitUntil: 'load' });
    await page.locator('.connection-snapshot').waitFor();
    const appReadyMs = Math.round(performance.now() - started);
    const navigation = await page.evaluate(() => {
      const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      return {
        dom_interactive_ms: Math.round(entry.domInteractive),
        dom_content_loaded_ms: Math.round(entry.domContentLoadedEventEnd),
        load_event_ms: Math.round(entry.loadEventEnd),
      };
    });
    return {
      status: response?.status() ?? null,
      html_utf8_bytes: new TextEncoder().encode(html).byteLength,
      app_ready_ms: appReadyMs,
      ...navigation,
      external_request_count: externalRequests.length,
    };
  } finally {
    await browser.close();
    await new Promise<void>((done) => server.close(() => done()));
  }
}

async function benchmarkBoard(ticketCount: number): Promise<Record<string, unknown>> {
  const root = makeRoot();
  try {
    const storage = diskStorage(join(root, '.clara'), { fsync: false });
    const session: Session = {
      storage,
      env: fixedEnv({ start: '2026-12-15T00:00:00Z', stepMs: 1 }),
      local: memoryLocalStore(),
      checkOutput: true,
    };

    await execute(projectInit, session, PERSON, {
      key: 'BEN',
      name: 'Synthetic static snapshot benchmark',
    });
    // There is no page-create operation; seed docs only under this verified disposable board
    // through Clara's storage adapter so the real knowledge.pages read has representative input.
    await storage.commit(
      Array.from({ length: KNOWLEDGE_PAGE_COUNT }, (_, index) => {
        const pageName = `bench-page-${String(index + 1).padStart(2, '0')}`;
        const body = [
          `# Synthetic benchmark knowledge page ${index + 1}`,
          '',
          `Synthetic page body: ${KNOWLEDGE_PAGE_BODY}`,
        ].join('\n');
        return { type: 'write' as const, path: pagePath(pageName), content: body };
      }),
      'isolated synthetic benchmark knowledge pages',
    );
    const ticketIds: string[] = [];
    for (let index = 1; index <= ticketCount; index += 1) {
      const created = await execute(ticketCreate, session, PERSON, {
        title: `Synthetic benchmark ticket ${String(index).padStart(3, '0')}`,
        type: 'task',
        description: `${TICKET_DESCRIPTION}\nSynthetic ticket number ${index}.`,
      });
      ticketIds.push(created.value.ticket.id);
    }

    await execute(programSave, session, PERSON, {
      program: {
        version: 1,
        items: Array.from({ length: PROGRAM_ITEM_COUNT }, (_, index) => ({
          id: `bench-item-${String(index + 1).padStart(5, '0')}`,
          title: `Synthetic benchmark work item ${String(index + 1).padStart(5, '0')}`,
          kind: 'task',
          child_inventory: 'complete',
          ...(index < ticketIds.length ? { ticket_id: ticketIds[index] } : {}),
        })),
        sources: [],
        relationships: [],
      },
    });

    const operationByName = new Map(OPERATIONS.map((operation) => [operation.name, operation]));

    const portfolio = await storage.read('program/portfolio.json');
    const history = await loadLog(storage);
    const snapshotParts = {
      at: '2026-12-15T00:00:00Z',
      clara: 'local-disk-benchmark',
      events: history.events,
    };
    const measureMode = async (useSharedBoardCache: boolean) => {
      const calls = new Map<string, number>();
      const operationMs = new Map<string, number>();
      const snapshotSamples: number[] = [];
      const snapshotByteSamples: number[] = [];
      const callSamples = new Map<string, number[]>();
      const timeSamples = new Map<string, number[]>();
      let lastCalls: Record<string, number> = {};
      let lastSnapshot: Awaited<ReturnType<typeof takeSnapshot>> | undefined;

      const capture = async (recordSample: boolean) => {
        calls.clear();
        operationMs.clear();
        const captureSession: Session = useSharedBoardCache
          ? { ...session, cache: createBoardCache() }
          : session;
        const ask = async (name: string, input: Record<string, unknown>): Promise<unknown> => {
          const operation = operationByName.get(name);
          if (operation === undefined) throw new Error(`Snapshot asked for unregistered ${name}.`);
          calls.set(name, (calls.get(name) ?? 0) + 1);
          const started = performance.now();
          try {
            return (await execute(operation, captureSession, PERSON, input)).value;
          } finally {
            operationMs.set(name, (operationMs.get(name) ?? 0) + performance.now() - started);
          }
        };

        const started = performance.now();
        const snapshot = await takeSnapshot(ask, snapshotParts);
        const elapsed = performance.now() - started;
        lastSnapshot = snapshot;
        if (!recordSample) return;

        snapshotSamples.push(elapsed);
        snapshotByteSamples.push(new TextEncoder().encode(JSON.stringify(snapshot)).byteLength);
        const operationNames = new Set([...calls.keys(), ...operationMs.keys()]);
        for (const name of operationNames) {
          const callSeries = callSamples.get(name) ?? [];
          const timeSeries = timeSamples.get(name) ?? [];
          callSeries.push(calls.get(name) ?? 0);
          timeSeries.push(operationMs.get(name) ?? 0);
          callSamples.set(name, callSeries);
          timeSamples.set(name, timeSeries);
        }
        lastCalls = Object.fromEntries(calls);
      };

      for (let index = 0; index < WARMUP_RUNS; index += 1) await capture(false);
      for (let index = 0; index < MEASURED_RUNS; index += 1) await capture(true);
      if (lastSnapshot === undefined) throw new Error('The benchmark did not produce a snapshot.');
      const pageAnswerCount = Object.keys(lastSnapshot.answers).filter((key) =>
        key.startsWith('knowledge.page '),
      ).length;
      if (pageAnswerCount !== KNOWLEDGE_PAGE_COUNT) {
        throw new Error(
          `Expected ${KNOWLEDGE_PAGE_COUNT} page answers, received ${pageAnswerCount}.`,
        );
      }
      const operationProfile = [...timeSamples.entries()]
        .map(([name, times]) => {
          const callCounts = callSamples.get(name) ?? [];
          return {
            operation: name,
            calls_p50: Math.round(percentile(callCounts, 0.5)),
            calls_p95: Math.round(percentile(callCounts, 0.95)),
            total_ms_p50: Math.round(percentile(times, 0.5)),
            total_ms_p95: Math.round(percentile(times, 0.95)),
          };
        })
        .sort((left, right) => right.total_ms_p50 - left.total_ms_p50);

      return {
        mode: useSharedBoardCache ? 'shared-board-cache-per-export' : 'uncached',
        runs: MEASURED_RUNS,
        warmup_runs: WARMUP_RUNS,
        elapsed_ms_samples: snapshotSamples.map(Math.round),
        elapsed_ms_p50: Math.round(percentile(snapshotSamples, 0.5)),
        elapsed_ms_p95: Math.round(percentile(snapshotSamples, 0.95)),
        snapshot_json_bytes: snapshotByteSamples.map(Math.round),
        operation_profile: operationProfile,
        last_run_operation_calls: lastCalls,
        snapshot: lastSnapshot,
      };
    };

    const uncached = await measureMode(false);
    const cached = await measureMode(true);
    const staticBrowser = await measureStaticBrowser(root, cached.snapshot);
    const { snapshot: _uncachedSnapshot, ...uncachedMetrics } = uncached;
    const { snapshot: _cachedSnapshot, ...cachedMetrics } = cached;

    return {
      tickets: ticketCount,
      program_items: PROGRAM_ITEM_COUNT,
      linked_program_items: ticketIds.length,
      history_events: history.events.length,
      ticket_body_chars_each: TICKET_DESCRIPTION.length,
      knowledge_pages_read: KNOWLEDGE_PAGE_COUNT,
      knowledge_page_body_chars_each: KNOWLEDGE_PAGE_BODY.length,
      knowledge_page_bodies_in_snapshot: true,
      portfolio_bytes: new TextEncoder().encode(portfolio?.content ?? '').byteLength,
      uncached: uncachedMetrics,
      shared_board_cache: cachedMetrics,
      static_browser: staticBrowser,
    };
  } finally {
    cleanBenchmarkRoot(root);
  }
}

const results: Record<string, unknown>[] = [];
for (const ticketCount of TICKET_COUNTS) {
  results.push(await benchmarkBoard(ticketCount));
}

console.log(
  JSON.stringify(
    {
      adapter: 'diskStorage; fsync disabled for this isolated local diagnostic sample',
      dataset:
        'Synthetic linked Program items, ticket bodies, Clara activity events and knowledge-page records on disposable boards; takeSnapshot captures each knowledge page body.',
      ticket_count_summaries: results,
      note: 'This sample measures the final HTML artifact and one headless Chromium load after ten timing runs. It does not establish remote-adapter behavior or a product export budget.',
    },
    null,
    2,
  ),
);

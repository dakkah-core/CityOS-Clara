/**
 * The static board (D12, D-132): `clara export --static` with the real build, the folder it
 * writes served as GitHub Pages serves one, and the page read as a stranger reads it. It shows
 * the board and what the views work out from it, asks nothing of any server but the one it came
 * from, breaks none of its own policy, and offers nothing that would change the board.
 *
 * Browsers do not run a page's module scripts from a file, so the folder is served over HTTP, by
 * a server that only hands out files, as a static host does.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import type { Page } from '@playwright/test';
import { type Board, card, expect, seriousViolations, test } from './clara.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/** Serves the files in `folder` and nothing else, as a static host does. */
async function host(folder: string): Promise<{ url: string; close(): Promise<void> }> {
  const server: Server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://host').pathname);
    const file = normalize(join(folder, path.endsWith('/') ? `${path}index.html` : path));
    if (!file.startsWith(folder + sep)) {
      response.writeHead(404).end();
      return;
    }
    readFile(file).then(
      (body) => {
        response.writeHead(200, {
          'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        });
        response.end(body);
      },
      () => response.writeHead(404).end(),
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

/** What the page did that a public board must not: break its policy, or reach elsewhere. */
interface Watch {
  violations: string[];
  elsewhere: string[];
  errors: string[];
}

function watch(page: Page, origin: string): Watch {
  const seen: Watch = { violations: [], elsewhere: [], errors: [] };
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) seen.violations.push(message.text());
  });
  page.on('pageerror', (error) => seen.errors.push(error.message));
  page.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(origin) && !url.startsWith('data:')) seen.elsewhere.push(url);
  });
  return seen;
}

/** Exports the board with the real build and serves the folder; returns where it is served. */
async function exported(board: Board, out = 'site') {
  const printed = board.clara(['export', '--static', '--out', out]);
  expect(printed).toContain(`Wrote the board to ${out}:`);
  return host(join(board.dir, out));
}

test('a stranger reads the exported board, and nothing on it changes it', async ({
  page,
  board,
}) => {
  const site = await exported(board);
  const seen = watch(page, site.url);
  try {
    await page.goto(site.url);
    await expect(page.locator('.connection-snapshot')).toBeAttached();
    await expect(page.locator('.banner-snapshot')).toContainText(
      /^A snapshot of the board as it stood on \d{1,2} \w{3} \d{4}, \d\d:\d\d UTC, at commit [0-9a-f]{7}\./u,
    );
    await expect(page).toHaveTitle(/· Clara$/u);
    await expect(card(page, 'PAY-3')).toBeVisible();
    await expect(
      page.getByText(/Inline Program membership is not included in this static view/),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show Program membership' })).toHaveCount(0);

    // Nothing here adds, edits, drags or claims.
    await expect(page.getByRole('button', { name: /^Add/u })).toHaveCount(0);
    await expect(page.locator('[draggable="true"]')).toHaveCount(0);
    await expect(page.locator('[contenteditable="true"]')).toHaveCount(0);
    await page.keyboard.press('c');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);

    // A ticket opens with what it says, and nothing to do to it.
    await card(page, 'PAY-3').click();
    const detail = page.getByRole('complementary', { name: /PAY-3/u });
    await expect(detail).toContainText('Tokenise card numbers before they reach the API');
    await expect(detail).toContainText('No card number is stored');
    const programLinks = detail.getByRole('region', { name: 'Program links' });
    await expect(programLinks).toContainText(
      'At export time, this board has no Program portfolio file',
    );
    await expect(programLinks).toContainText('this is not a live lookup');
    for (const name of [/^Claim/u, /^Edit/u, /^Archive/u, /^Approve/u, /^Comment/u]) {
      await expect(detail.getByRole('button', { name })).toHaveCount(0);
    }
    // The criteria show whether each is met, and cannot be ticked.
    await expect(detail.getByRole('checkbox', { name: 'No card number is stored' })).toBeChecked();
    await expect(detail.getByRole('checkbox', { name: 'No card number is stored' })).toBeDisabled();
    await expect(
      detail.locator(
        'textarea, input:not([type="search"]):not([disabled]), select:not([disabled])',
      ),
    ).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(detail).toHaveCount(0);

    // The views a reader is offered work from the snapshot alone.
    for (const [route, shows] of [
      ['backlog', 'Document the payments API'],
      ['activity', 'PAY-'],
      ['insights', 'Done each week'],
    ] as const) {
      await page.evaluate((hash) => {
        location.hash = hash;
      }, `#/${route}`);
      await expect(page.locator('main')).toContainText(shows);
    }
    expect(await seriousViolations(page)).toEqual([]);
    expect(seen).toEqual({ violations: [], elsewhere: [], errors: [] });
  } finally {
    await site.close();
  }
});

test('a static ticket shows its bounded Program links without live navigation or source locations', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  mkdirSync(join(board.dir, '.clara', 'program'), { recursive: true });
  const sourceUri = 'https://private.example/source?token=must-not-export';
  const portfolio = {
    version: 1,
    items: [
      {
        id: 'payments & card',
        title: 'Tokenise card numbers before they reach the API',
        kind: 'workstream',
        ticket_id: 'PAY-3',
        progress: 73,
        child_inventory: 'complete',
        source_ids: ['brief'],
      },
      {
        id: 'payments follow-up',
        title: 'Validate payment token expiry',
        kind: 'milestone',
        ticket_id: 'PAY-3',
        source_ids: ['brief'],
      },
    ],
    sources: [
      {
        id: 'brief',
        title: 'Payments implementation brief',
        uri: sourceUri,
        revision: 'rev-12',
        classification: 'internal',
      },
    ],
    relationships: [],
  };
  const serialized = `${JSON.stringify(portfolio, null, 2)}\n`;
  writeFileSync(portfolioPath, serialized);
  const ticketPath = join(board.dir, '.clara', 'tickets', 'PAY-3.md');
  const ticketBefore = readFileSync(ticketPath, 'utf8');
  const site = await exported(board, 'program-site');
  const seen = watch(page, site.url);
  try {
    await page.goto(site.url);
    await card(page, 'PAY-3').click();
    const detail = page.getByRole('complementary', { name: /PAY-3/u });
    const links = detail.getByRole('region', { name: 'Program links' });
    await expect(links).toContainText('Showing 2 of 2 recorded links');
    await expect(links).toContainText('Program item: payments & card');
    await expect(links).toContainText('Program item: payments follow-up');
    await expect(links).toContainText('payments & card');
    await expect(links).toContainText('payments follow-up');
    await expect(links).toContainText('Payments implementation brief');
    await expect(links).toContainText('73%');
    await expect(links).toContainText(
      'Program item navigation is not included in this static export',
    );
    await expect(links.getByRole('button', { name: /Open Program item/u })).toHaveCount(0);
    await expect(links.getByRole('button', { name: /Refresh Program links/u })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(sourceUri);
    expect(await readFile(join(board.dir, 'program-site', 'index.html'), 'utf8')).not.toContain(
      sourceUri,
    );
    expect(seen).toEqual({ violations: [], elsewhere: [], errors: [] });
    expect(readFileSync(portfolioPath, 'utf8')).toBe(serialized);
    expect(readFileSync(ticketPath, 'utf8')).toBe(ticketBefore);
    expect(await seriousViolations(page)).toEqual([]);
  } finally {
    await site.close();
  }
});

test('a static empty portfolio remains distinct from a missing portfolio at export time', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  mkdirSync(join(board.dir, '.clara', 'program'), { recursive: true });
  const emptyPortfolio = JSON.stringify({ version: 1, items: [], sources: [], relationships: [] });
  writeFileSync(portfolioPath, emptyPortfolio);
  const site = await exported(board, 'empty-program-site');
  try {
    await page.goto(site.url);
    await card(page, 'PAY-3').click();
    const links = page
      .getByRole('complementary', { name: /PAY-3/u })
      .getByRole('region', { name: 'Program links' });
    await expect(links).toContainText('No recorded Program items link to this ticket');
    await expect(links).toContainText('export time, not a live lookup');
    expect(await seriousViolations(page)).toEqual([]);
  } finally {
    await site.close();
  }
});

/** The cards a board shows, by id, in order. */
function faces(page: Page): Promise<string[]> {
  return page
    .locator('[data-card-face]')
    .evaluateAll((all) => all.map((face) => face.getAttribute('data-card-face') ?? ''));
}

test('a filter on the exported board shows what it shows on the served board', async ({
  page,
  board,
}) => {
  const filter = `?q=${encodeURIComponent('label:webhooks -is:blocked')}`;
  await board.open(page, `board${filter}`);
  const all = (JSON.parse(board.clara(['list', '--json'])) as { tickets: unknown[] }).tickets
    .length;
  // The page may draw every card before the filter from its address applies; wait for it.
  await expect.poll(async () => (await faces(page)).length).toBeLessThan(all);
  const served = await faces(page);
  expect(served.length).toBeGreaterThan(1);

  const site = await exported(board);
  try {
    await page.goto(`${site.url}#/board${filter}`);
    await expect(page.locator('.connection-snapshot')).toBeAttached();
    await expect(page.locator('[data-card-face]')).toHaveCount(served.length);
    expect(await faces(page)).toEqual(served);
  } finally {
    await site.close();
  }
});

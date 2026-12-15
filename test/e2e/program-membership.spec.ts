import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, seriousViolations, test } from './clara.js';

test('current Program membership filters work lists without changing their tickets', async ({
  page,
  board,
}) => {
  const path = join(board.dir, '.clara', 'program', 'portfolio.json');
  const portfolio = JSON.stringify({
    version: 1,
    items: [{ id: 'token-work', title: 'Token work', kind: 'task', ticket_id: 'PAY-3' }],
    sources: [],
    relationships: [],
  });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, portfolio);
  const ticketPath = join(board.dir, '.clara', 'tickets', 'PAY-3.md');
  const ticket = readFileSync(ticketPath, 'utf8');
  let batchCalls = 0;
  page.on('request', (request) => {
    if (request.url().includes('/api/ops/program.links_for_tickets')) batchCalls++;
  });

  for (const route of ['board', 'backlog', 'sprint/S1']) {
    await board.open(page, route);
    const before = batchCalls;
    await page.getByRole('button', { name: 'Show Program membership' }).click();
    await expect(page.getByText('Program: token-work', { exact: true }).first()).toBeVisible();
    await expect.poll(() => batchCalls).toBe(before + 1);
    if (route === 'board') {
      await page.locator('[data-card-face="PAY-3"]').click();
      await expect(
        page.getByRole('button', { name: 'Open Program item token-work' }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Close the ticket' }).click();
      await expect(page).toHaveURL(/#\/board$/);
    }
    await page
      .getByRole('combobox', { name: 'Program membership', exact: true })
      .selectOption('linked');
    await expect(page.getByText('Program: token-work', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('No recorded Program link', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Refresh membership' }).click();
    await expect.poll(() => batchCalls).toBe(before + 2);
    await page.getByRole('button', { name: 'Hide Program membership' }).click();
    await expect(page.getByText('Program: token-work', { exact: true })).toHaveCount(0);
  }
  expect(readFileSync(path, 'utf8')).toBe(portfolio);
  expect(readFileSync(ticketPath, 'utf8')).toBe(ticket);
  expect(await seriousViolations(page)).toEqual([]);
});

test('reopening membership waits for a fresh observation after an external edit', async ({
  page,
  board,
}) => {
  const path = join(board.dir, '.clara', 'program', 'portfolio.json');
  const portfolio = {
    version: 1,
    items: [{ id: 'old-work', title: 'Old work', kind: 'task', ticket_id: 'PAY-3' }],
    sources: [],
    relationships: [],
  };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(portfolio));
  await board.open(page, 'board');
  await page.getByRole('button', { name: 'Show Program membership' }).click();
  await expect(page.getByText('Program: old-work', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Hide Program membership' }).click();
  portfolio.items[0] = { id: 'new-work', title: 'New work', kind: 'task', ticket_id: 'PAY-3' };
  writeFileSync(path, JSON.stringify(portfolio));
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/ops/program.links_for_tickets', async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.getByRole('button', { name: 'Show Program membership' }).click();
    await expect(page.getByText('Program: old-work', { exact: true })).toHaveCount(0);
    await expect(
      page.getByText('Reading selected-board membership…', { exact: false }),
    ).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByText('Program: new-work', { exact: true })).toBeVisible();
});

test('review, activity and Brain show only current selected-ticket membership', async ({
  page,
  board,
}) => {
  const path = join(board.dir, '.clara', 'program', 'portfolio.json');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({
      version: 1,
      items: [
        { id: 'review-work', title: 'Review work', kind: 'task', ticket_id: 'PAY-8' },
        { id: 'token-work', title: 'Token work', kind: 'task', ticket_id: 'PAY-3' },
      ],
      sources: [],
      relationships: [],
    }),
  );
  for (const [route, item] of [
    ['review?ticket=PAY-8', 'review-work'],
    ['activity?ticket=PAY-3', 'token-work'],
    ['brain?note=tickets/PAY-3.md', 'token-work'],
  ] as const) {
    await board.open(page, route);
    const section = page.getByRole('region', { name: 'Current selected-board Program membership' });
    await expect(section).toContainText('does not describe membership at an earlier event');
    await section.getByRole('button', { name: 'Show Program membership' }).click();
    await expect(section.getByText(`Program: ${item}`, { exact: true })).toBeVisible();
    if (route.startsWith('activity')) {
      await page.getByRole('button', { name: 'Replay', exact: true }).click();
      await expect(section).toHaveCount(0);
    }
  }
  await board.open(page, 'insights');
  await expect(page.getByText(/Current Program links do not establish membership/)).toBeVisible();
  await page.getByRole('link', { name: 'Open the current Program view' }).click();
  await expect(page.getByRole('heading', { name: 'Program tracker' })).toBeVisible();
});

test('a missing portfolio remains unknown under the membership filter', async ({ page, board }) => {
  await board.open(page, 'board');
  await page.getByRole('button', { name: 'Show Program membership' }).click();
  await expect(page.getByText('Program unknown', { exact: true }).first()).toBeVisible();
  await page.getByRole('combobox', { name: 'Program membership' }).selectOption('linked');
  await expect(page.locator('[data-card-face="PAY-3"]')).toBeVisible();
  await expect(page.getByText('No recorded Program link', { exact: true })).toHaveCount(0);
});

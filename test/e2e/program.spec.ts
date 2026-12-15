import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { card, expect, seriousViolations, test } from './clara.js';

test('an empty portfolio is explicit about unknown scope', async ({ page, board }) => {
  await board.open(page, 'program');

  await expect(page.getByRole('heading', { name: 'Program tracker' })).toBeVisible();
  await expect(page.getByText('No portfolio has been initialized.')).toBeVisible();
  await expect(page.getByText(/scope and its completeness are not yet known/)).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test('one Program search finds later items in every view and labels unknown ticket fields', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  const items = [
    {
      id: 'portfolio-root',
      title: 'Operations portfolio',
      kind: 'program',
      child_inventory: 'complete',
    },
    ...Array.from({ length: 204 }, (_, index) => ({
      id: `work-${index + 1}`,
      title:
        index === 203
          ? 'Rare marker after the map prefix'
          : index === 202
            ? 'Unverified ticket link'
            : `Work item ${index + 1}`,
      kind: 'task',
      parent_id: 'portfolio-root',
      child_inventory: 'complete',
      progress: index === 203 ? 73 : 0,
      weight: 1,
      ...(index === 202 ? { ticket_id: 'PAY-3', status: 'old_status', owner: 'Old owner' } : {}),
      ...(index === 203
        ? {
            schedule_state: 'scheduled',
            start_date: '2026-12-01',
            due_date: '2026-12-20',
          }
        : {}),
    })),
  ];
  const original = `${JSON.stringify({ version: 1, items, sources: [], relationships: [] }, null, 2)}\n`;
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(portfolioPath, original, 'utf8');

  await board.open(page, 'program');
  const search = page.getByRole('searchbox', {
    name: 'Search Program records and checked tickets',
  });
  await expect(
    page.getByRole('button', { name: /Operations portfolio.*program.*0\.36%/ }),
  ).toBeVisible();
  await search.fill('rare');
  await expect(page).toHaveURL(/#\/program\?q=rare$/);
  await expect(
    page.getByText(/Showing 1 of 1 matching items and 1 ancestor context items/),
  ).toBeVisible();
  const rareMapItem = page.getByRole('button', { name: /work-204/ });
  await expect(rareMapItem).toBeVisible();
  await expect(rareMapItem).toHaveAccessibleName(/Full title: Rare marker after the map prefix/);
  await rareMapItem.focus();
  await expect(rareMapItem).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rareMapItem).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('button', { name: /Operations portfolio.*program.*0\.36%/ }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Table', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: 'Rare marker after the map prefix' });
  await expect(row).toBeVisible();
  await row.getByRole('button').click();
  const detail = page.getByRole('complementary', { name: 'Work item details' });
  await expect(detail.getByText('73%', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Hierarchy', exact: true }).click();
  await expect(page.getByText('Search path open')).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Ancestor context · Operations portfolio/ }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Rare marker after the map prefix/ }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(
    page.getByRole('button', {
      name: /Rare marker after t…; full title Rare marker after the map prefix; schedule scheduled/,
    }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(
    page.getByText(/Showing 1 of 1 matching items and 1 ancestor context items/),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole('searchbox', { name: 'Search Program records and checked tickets' }),
  ).toHaveValue('rare');
  await expect(page.getByRole('button', { name: /work-204/ })).toBeVisible();
  await page.getByRole('button', { name: /work-204/ }).click();
  await expect(detail.getByText('73%', { exact: true })).toBeVisible();

  const restoredSearch = page.getByRole('searchbox', {
    name: 'Search Program records and checked tickets',
  });
  await restoredSearch.fill('ticket.status:in_progress');
  await expect(page.locator('#program-search-result')).toContainText(
    '1 item could not be evaluated for requested ticket text, ticket fields or Program progress and is not counted as a match.',
  );
  await expect(page.getByText(/No confirmed matches\./)).toBeVisible();
  await expect(detail.getByText(/outside the current search/)).toBeVisible();
  await expect(detail.getByText('73%', { exact: true })).toBeVisible();
  await page.getByText('1 item could not be evaluated', { exact: true }).click();
  await page.getByRole('button', { name: 'work-203 · PAY-3' }).click();
  await expect(
    page
      .getByRole('complementary', { name: 'Work item details' })
      .getByText(
        'This selected item could not be evaluated for the current Program search; requested ticket text, ticket fields or Program progress are unknown.',
      ),
  ).toBeVisible();
  const clearSearch = page.getByRole('button', { name: 'Clear search' }).first();
  await clearSearch.focus();
  await page.keyboard.press('Enter');
  await expect(restoredSearch).toHaveValue('');
  const rootMapItem = page.getByRole('button', { name: /portfolio-root/ });
  await rootMapItem.focus();
  await page.keyboard.press('Space');
  await expect(rootMapItem).toHaveAttribute('aria-pressed', 'true');
  expect(readFileSync(portfolioPath, 'utf8')).toBe(original);
  expect(await seriousViolations(page)).toEqual([]);
});

test('Program progress unknowns do not imply a missing ticket link', async ({ page, board }) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  const portfolio = {
    version: 1,
    items: [
      {
        id: 'unknown-progress',
        title: 'Progress awaits inventory review',
        kind: 'task',
        child_inventory: 'unknown',
      },
    ],
    sources: [],
    relationships: [],
  };
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(portfolioPath, `${JSON.stringify(portfolio, null, 2)}\n`, 'utf8');

  await board.open(page, 'program');
  await page
    .getByRole('searchbox', { name: 'Search Program records and checked tickets' })
    .fill('program.progress:50');
  await expect(page.locator('#program-search-result')).toContainText(
    '1 item could not be evaluated for requested ticket text, ticket fields or Program progress and is not counted as a match.',
  );
  await page.getByText('1 item could not be evaluated', { exact: true }).click();
  const unknownItem = page.getByRole('button', { name: 'unknown-progress', exact: true });
  await expect(unknownItem).toBeVisible();
  await expect(page.getByText('Child inventory is unknown')).toBeVisible();
  await expect(page.getByText('ticket link unavailable')).toHaveCount(0);
  await unknownItem.click();
  await expect(
    page
      .getByRole('complementary', { name: 'Work item details' })
      .getByText(
        'This selected item could not be evaluated for the current Program search; requested ticket text, ticket fields or Program progress are unknown.',
      ),
  ).toBeVisible();
});

test('Program table sorting is keyboard accessible, route-backed and stable by item identity', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  const ticketPath = join(board.dir, '.clara', 'tickets', 'PAY-3.md');
  const items = [
    {
      id: 'portfolio-root',
      title: 'Program root',
      kind: 'program',
      child_inventory: 'complete',
    },
    {
      id: 'zebra',
      title: 'Zebra item',
      kind: 'task',
      parent_id: 'portfolio-root',
      child_inventory: 'complete',
      progress: 80,
      weight: 1,
      status: 'active',
      owner: 'Zed',
    },
    {
      id: 'alpha',
      title: 'Alpha item',
      kind: 'task',
      parent_id: 'portfolio-root',
      child_inventory: 'complete',
      progress: 20,
      weight: 1,
      status: 'backlog',
      owner: 'Ava',
    },
    {
      id: 'linked',
      title: 'Stale copied title',
      kind: 'task',
      parent_id: 'portfolio-root',
      child_inventory: 'complete',
      progress: 40,
      weight: 1,
      status: 'old_status',
      owner: 'Old owner',
      ticket_id: 'PAY-3',
    },
    {
      id: 'missing',
      title: 'Missing link',
      kind: 'task',
      parent_id: 'portfolio-root',
      child_inventory: 'complete',
      progress: 60,
      weight: 1,
      status: 'legacy-status',
      owner: 'Old owner',
      ticket_id: 'PAY-99',
    },
    {
      id: 'unmeasured',
      title: 'Unmeasured item',
      kind: 'task',
      child_inventory: 'complete',
    },
  ];
  const original = `${JSON.stringify({ version: 1, items, sources: [], relationships: [] }, null, 2)}\n`;
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(portfolioPath, original, 'utf8');
  const ticketBefore = readFileSync(ticketPath, 'utf8');
  const canonical = JSON.parse(board.clara(['show', 'PAY-3', '--json'])) as {
    ticket: { title: string };
  };
  const expectedAscending = [
    'Alpha item',
    'Missing link',
    canonical.ticket.title,
    'Unmeasured item',
    'Zebra item',
  ].sort(new Intl.Collator('en', { sensitivity: 'base', numeric: true }).compare);

  await board.open(page, 'program');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  const detail = page.getByRole('complementary', { name: 'Work item details' });
  await page.getByRole('button', { name: 'Program root', exact: true }).click();
  await expect(detail.getByText('50%', { exact: true })).toBeVisible();

  const search = page.getByRole('searchbox', {
    name: 'Search Program records and checked tickets',
  });
  await search.fill('program.kind:task');
  const itemHeader = page.getByRole('columnheader', { name: /Item/ });
  const sortItem = page.getByRole('button', { name: /Sort by Item/ });
  await sortItem.focus();
  await page.keyboard.press('Enter');
  await expect(itemHeader).toHaveAttribute('aria-sort', 'ascending');
  await expect(page.getByRole('columnheader', { name: /Kind/ })).not.toHaveAttribute('aria-sort');
  const rowTitles = () =>
    page
      .locator('tbody tr')
      .evaluateAll((rows) =>
        rows.map((row) => row.querySelector('td button')?.textContent?.trim() ?? ''),
      );
  await expect.poll(rowTitles).toEqual(expectedAscending);
  const missingRow = page.getByRole('row').filter({ hasText: 'Missing link' });
  await expect(missingRow.getByText('Recorded snapshot: legacy-status')).toBeVisible();
  await expect(missingRow.getByText('Recorded snapshot: Old owner')).toBeVisible();
  await expect(missingRow.getByText('Ticket not found in selected board')).toBeVisible();
  await expect(detail.getByText(/outside the current search/)).toBeVisible();
  await expect(detail.getByText('50%', { exact: true })).toBeVisible();

  await page.keyboard.press('Space');
  await expect(itemHeader).toHaveAttribute('aria-sort', 'descending');
  await expect.poll(rowTitles).toEqual([...expectedAscending].reverse());
  await expect(detail.getByRole('heading', { name: 'Program root' })).toBeVisible();
  await expect(page).toHaveURL(
    /#\/program\?programItem=portfolio-root&q=program.kind:task&programSort=title&programSortDir=desc$/,
  );

  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: /Item/ })).toHaveAttribute(
    'aria-sort',
    'descending',
  );
  await page.reload();
  await expect(search).toHaveValue('program.kind:task');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: /Item/ })).toHaveAttribute(
    'aria-sort',
    'descending',
  );
  await expect.poll(rowTitles).toEqual([...expectedAscending].reverse());
  await page.evaluate(() => {
    window.location.hash =
      '/program?q=program.kind:task&programSort=unknown&programSortDir=sideways';
  });
  await expect(page).toHaveURL(/#\/program\?q=program.kind:task$/);
  await expect(page.locator('th[aria-sort]')).toHaveCount(0);
  expect(readFileSync(portfolioPath, 'utf8')).toBe(original);
  expect(readFileSync(ticketPath, 'utf8')).toBe(ticketBefore);
  expect(await seriousViolations(page)).toEqual([]);
});

test('the selected-board projection shows the ticket, preserves the portfolio and opens its ID', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  const original = `${JSON.stringify(
    {
      version: 1,
      items: [
        {
          id: 'payments-program',
          title: 'Payments program',
          kind: 'program',
          child_inventory: 'complete',
        },
        {
          id: 'card-tokenization',
          title: 'Older copied title',
          kind: 'task',
          parent_id: 'payments-program',
          status: 'backlog',
          owner: null,
          ticket_id: 'PAY-3',
          progress: 65,
        },
      ],
      sources: [],
      relationships: [],
    },
    null,
    2,
  )}\n`;
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(portfolioPath, original, 'utf8');

  const canonical = JSON.parse(board.clara(['show', 'PAY-3', '--json'])) as {
    ticket: { title: string; status: string; assignee?: string };
  };
  const ticketPath = join(board.dir, '.clara', 'tickets', 'PAY-3.md');
  const ticketBefore = readFileSync(ticketPath, 'utf8');
  expect(readFileSync(portfolioPath, 'utf8')).toBe(original);
  await board.open(page, 'program');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: canonical.ticket.title, exact: true }).click();

  const detail = page.getByRole('complementary', { name: 'Work item details' });
  await expect(detail.getByRole('heading', { name: canonical.ticket.title })).toBeVisible();
  await expect(detail.getByText(canonical.ticket.status, { exact: true })).toBeVisible();
  await expect(
    detail.getByText(canonical.ticket.assignee ?? 'Unknown', { exact: true }),
  ).toBeVisible();
  await expect(
    detail.getByText(/Stored title\/status\/owner differ from the ticket/),
  ).toBeVisible();
  await expect(detail.getByRole('link', { name: 'Open ticket PAY-3' })).toBeVisible();
  expect(readFileSync(portfolioPath, 'utf8')).toBe(original);

  await detail.getByRole('link', { name: 'Open ticket PAY-3' }).click();
  await expect(page).toHaveURL(/#\/ticket\/PAY-3$/);
  const programLinks = page.getByRole('region', { name: 'Program links' });
  await expect(programLinks).toContainText('Showing 1 of 1 recorded links');
  await programLinks.getByRole('button', { name: 'Open Program item card-tokenization' }).click();
  await expect(page).toHaveURL(/#\/program\?programItem=card-tokenization$/);
  const programDetail = page.getByRole('complementary', { name: 'Work item details' });
  await expect(programDetail.getByText('card-tokenization', { exact: true })).toBeVisible();
  const programSearch = page.getByRole('searchbox', {
    name: 'Search Program records and checked tickets',
  });
  await programSearch.fill('program.id:payments-program');
  await expect(programDetail.getByText(/outside the current search/)).toBeVisible();
  await page.reload();
  await expect(programSearch).toHaveValue('program.id:payments-program');
  await expect(programDetail.getByText('card-tokenization', { exact: true })).toBeVisible();
  await expect(programDetail.getByText(/outside the current search/)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#\/ticket\/PAY-3$/);
  await expect(page.getByRole('region', { name: 'Program links' })).toContainText(
    'Showing 1 of 1 recorded links',
  );
  await page
    .getByRole('region', { name: 'Program links' })
    .getByRole('button', { name: 'Open Program item card-tokenization' })
    .click();
  await expect(page).toHaveURL(/#\/program\?programItem=card-tokenization$/);
  const reopenedProgramDetail = page.getByRole('complementary', { name: 'Work item details' });

  await reopenedProgramDetail.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Status' })).toBeDisabled();
  await expect(page.getByLabel('Owner', { exact: true })).toBeDisabled();
  const ticketId = page.getByLabel('Clara ticket ID');
  await ticketId.fill('');
  await expect(page.getByLabel('Title', { exact: true })).toBeEnabled();
  await page.getByLabel('Title', { exact: true }).fill('Edited while standalone');
  await page.getByRole('textbox', { name: 'Status' }).fill('changed');
  await page.getByLabel('Owner', { exact: true }).fill('changed');
  await ticketId.fill('PAY-3');
  await expect(page.getByLabel('Title', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Older copied title');
  await expect(page.getByRole('textbox', { name: 'Status' })).toHaveValue('backlog');
  await expect(page.getByLabel('Owner', { exact: true })).toHaveValue('');
  await page.getByLabel('Leaf progress (%)').fill('66');
  await page.getByRole('button', { name: 'Save item', exact: true }).click();
  await expect
    .poll(() => {
      const saved = JSON.parse(readFileSync(portfolioPath, 'utf8')) as {
        items: Array<Record<string, unknown>>;
      };
      return saved.items.find((entry) => entry.id === 'card-tokenization');
    })
    .toMatchObject({
      title: 'Older copied title',
      status: 'backlog',
      owner: null,
      progress: 66,
    });
  expect(readFileSync(ticketPath, 'utf8')).toBe(ticketBefore);

  expect(await seriousViolations(page)).toEqual([]);

  await page.getByRole('button', { name: /card-tokenization/ }).click();
  const ticketLink = page
    .getByRole('complementary', { name: 'Work item details' })
    .getByRole('link', { name: 'Open ticket PAY-3' });
  await ticketLink.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/ticket\/PAY-3$/);
  await expect(page.getByRole('heading', { name: /PAY-3/ })).toBeVisible();
});

test('ticket detail shows multiple scoped Program links and preserves exact item identity', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  const ticketPath = join(board.dir, '.clara', 'tickets', 'PAY-3.md');
  const program = {
    version: 1,
    items: [
      {
        id: 'payments-program',
        title: 'Payments program',
        kind: 'program',
        child_inventory: 'complete',
      },
      {
        id: 'payments & tokenization',
        title: 'Tokenization',
        kind: 'workstream',
        parent_id: 'payments-program',
        child_inventory: 'complete',
        progress: 70,
        weight: 2,
        schedule_state: 'scheduled',
        due_date: '2026-12-31',
        status: 'active',
        health: 'good',
        owner: 'portfolio-owner',
        ticket_id: 'PAY-3',
        source_ids: ['payments-spec'],
      },
      {
        id: 'reconciliation',
        title: 'Reconciliation',
        kind: 'task',
        parent_id: 'payments-program',
        child_inventory: 'complete',
        progress: 90,
        weight: 1,
        ticket_id: 'PAY-3',
      },
    ],
    sources: [
      {
        id: 'payments-spec',
        title: 'Approved payment specification',
        classification: 'approved',
        revision: 'rev-3',
        observed_at: '2026-12-10T10:00:00Z',
        uri: 'file://private-source-document.md',
      },
    ],
    relationships: [],
  };
  const original = `${JSON.stringify(program, null, 2)}\n`;
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(portfolioPath, original, 'utf8');
  const ticketBefore = readFileSync(ticketPath, 'utf8');

  await board.open(page, 'board');
  await card(page, 'PAY-3').click();
  await expect(page).toHaveURL(/#\/ticket\/PAY-3$/);
  const links = page.getByRole('region', { name: 'Program links' });
  await expect(links).toContainText('Showing 2 of 2 recorded links');
  await expect(links).toContainText('Recorded Program owner');
  await expect(links).toContainText('70% (rollup for recorded portfolio scope)');
  await expect(links).toContainText('child inventory complete');
  await expect(links).toContainText('Approved payment specification');
  await expect(links).toContainText('revision rev-3');
  await expect(links).not.toContainText('file://private-source-document.md');
  await page.getByRole('button', { name: 'Close the ticket' }).click();
  await expect(page).toHaveURL(/#\/board$/);
  await card(page, 'PAY-3').click();
  await expect(page.getByRole('region', { name: 'Program links' })).toContainText(
    'Showing 2 of 2 recorded links',
  );
  await links.getByRole('button', { name: 'Open Program item payments & tokenization' }).click();
  await expect(page).toHaveURL(/#\/program\?programItem=payments\+%26\+tokenization$/);
  const detail = page.getByRole('complementary', { name: 'Work item details' });
  await expect(detail.getByText('payments & tokenization', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/#\/program\?programItem=payments\+%26\+tokenization$/);
  await expect(detail.getByText('payments & tokenization', { exact: true })).toBeVisible();
  expect(readFileSync(portfolioPath, 'utf8')).toBe(original);
  expect(readFileSync(ticketPath, 'utf8')).toBe(ticketBefore);
  expect(await seriousViolations(page)).toEqual([]);

  await page.goBack();
  await expect(page).toHaveURL(/#\/ticket\/PAY-3$/);
  await expect(page.getByRole('region', { name: 'Program links' })).toContainText(
    'Showing 2 of 2 recorded links',
  );
  await page.getByRole('button', { name: 'Close the ticket' }).click();
  await expect(page).toHaveURL(/#\/program\?programItem=payments\+%26\+tokenization$/);

  board.clara(['move', 'PAY-3', 'backlog', '--quiet']);
  await board.open(page, 'backlog');
  await page.locator('[data-row-face="PAY-3"]').click();
  await expect(page.getByRole('region', { name: 'Program links' })).toContainText(
    'Showing 2 of 2 recorded links',
  );
  await page.getByRole('button', { name: 'Close the ticket' }).click();
  await expect(page).toHaveURL(/#\/backlog$/);

  board.clara(['move', 'PAY-3', 'todo', '--quiet']);
  await board.open(page, 'sprint/S1');
  await page.locator('.sprint-ticket').filter({ hasText: 'PAY-3' }).click();
  await expect(page.getByRole('region', { name: 'Program links' })).toContainText(
    'Showing 2 of 2 recorded links',
  );
  await page.getByRole('button', { name: 'Close the ticket' }).click();
  await expect(page).toHaveURL(/#\/sprint\/S1$/);

  board.clara(['move', 'PAY-3', 'in_review', '--quiet']);
  await board.open(page, 'review');
  await page.getByRole('link', { name: /PAY-3/ }).click();
  await expect(page).toHaveURL(/#\/review\?ticket=PAY-3$/);
  await page
    .getByRole('region', { name: 'PAY-3 Tokenise card numbers before they reach the API' })
    .getByRole('link', { name: 'PAY-3 Tokenise card numbers before they reach the API' })
    .click();
  await expect(page).toHaveURL(/#\/ticket\/PAY-3$/);
  await expect(page.getByRole('region', { name: 'Program links' })).toContainText(
    'Showing 2 of 2 recorded links',
  );
  await page.getByRole('button', { name: 'Close the ticket' }).click();
  await expect(page).toHaveURL(/#\/review\?ticket=PAY-3$/);

  board.clara(['archive', 'PAY-3']);
  await board.open(page, 'ticket/PAY-3');
  await expect(page.getByRole('region', { name: 'Program links' })).toContainText(
    'This ticket is archived.',
  );
  expect(readFileSync(portfolioPath, 'utf8')).toBe(original);
  expect(await seriousViolations(page)).toEqual([]);
});

test('saving a linked item preserves absent ticket snapshots', async ({ page, board }) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  const ticketPath = join(board.dir, '.clara', 'tickets', 'PAY-4.md');
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(
    portfolioPath,
    `${JSON.stringify(
      {
        version: 1,
        items: [
          {
            id: 'webhook-retries',
            title: 'Older webhook snapshot',
            kind: 'task',
            ticket_id: 'PAY-4',
            progress: 25,
            extension: { kept: true },
          },
        ],
        sources: [],
        relationships: [],
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  const ticketBefore = readFileSync(ticketPath, 'utf8');
  const canonical = JSON.parse(board.clara(['show', 'PAY-4', '--json'])) as {
    ticket: { title: string };
  };

  await board.open(page, 'program');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: canonical.ticket.title, exact: true }).click();
  const detail = page.getByRole('complementary', { name: 'Work item details' });
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Status' })).toBeDisabled();
  await expect(page.getByLabel('Owner', { exact: true })).toBeDisabled();
  await page.getByLabel('Leaf progress (%)').fill('44');
  await page.getByRole('button', { name: 'Save item', exact: true }).click();

  await expect
    .poll(() => {
      const saved = JSON.parse(readFileSync(portfolioPath, 'utf8')) as {
        items: Array<Record<string, unknown>>;
      };
      return saved.items.find((entry) => entry.id === 'webhook-retries');
    })
    .toMatchObject({
      title: 'Older webhook snapshot',
      progress: 44,
      extension: { kept: true },
    });
  const saved = JSON.parse(readFileSync(portfolioPath, 'utf8')) as {
    items: Array<Record<string, unknown>>;
  };
  const item = saved.items.find((entry) => entry.id === 'webhook-retries');
  expect(Object.hasOwn(item ?? {}, 'status')).toBe(false);
  expect(Object.hasOwn(item ?? {}, 'owner')).toBe(false);
  expect(readFileSync(ticketPath, 'utf8')).toBe(ticketBefore);
  expect(await seriousViolations(page)).toEqual([]);
});

test('linking a standalone item locks ticket fields until selected-board resolution', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(
    portfolioPath,
    `${JSON.stringify(
      {
        version: 1,
        items: [
          {
            id: 'standalone-task',
            title: 'Standalone task',
            kind: 'task',
            status: 'backlog',
            owner: 'bharat',
            progress: 10,
          },
        ],
        sources: [],
        relationships: [],
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  const standaloneOriginal = readFileSync(portfolioPath, 'utf8');
  const canonical = JSON.parse(board.clara(['show', 'PAY-3', '--json'])) as {
    ticket: { id: string; title: string; status: string; assignee?: string };
  };

  await board.open(page, 'program');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: 'Standalone task', exact: true }).click();
  const detail = page.getByRole('complementary', { name: 'Work item details' });
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  const title = page.getByLabel('Title', { exact: true });
  const status = page.getByRole('textbox', { name: 'Status' });
  const owner = page.getByLabel('Owner', { exact: true });
  const ticketId = page.getByLabel('Clara ticket ID');
  await expect(title).toBeEnabled();
  await title.fill('Standalone edited');
  await status.fill('ready');
  await owner.fill('ada');
  await ticketId.fill('PAY-999');
  await expect(title).toBeDisabled();
  await page.getByRole('button', { name: 'Resolve selected-board ticket' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Could not resolve PAY-999 in the selected board',
  );
  await page.getByRole('button', { name: 'Save item', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Resolve this ticket in the selected board');
  expect(readFileSync(portfolioPath, 'utf8')).toBe(standaloneOriginal);

  await ticketId.fill('');
  await expect(title).toBeEnabled();
  await expect(title).toHaveValue('Standalone edited');
  await expect(status).toHaveValue('ready');
  await expect(owner).toHaveValue('ada');
  await page.getByRole('button', { name: 'Save item', exact: true }).click();
  await expect
    .poll(() => {
      const saved = JSON.parse(readFileSync(portfolioPath, 'utf8')) as {
        items: Array<Record<string, unknown>>;
      };
      return saved.items.find((entry) => entry.id === 'standalone-task');
    })
    .toMatchObject({
      title: 'Standalone edited',
      status: 'ready',
      owner: 'ada',
      ticket_id: null,
      progress: 10,
    });
  await expect(detail.getByRole('button', { name: 'Edit', exact: true })).toBeEnabled();
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(title).toHaveValue('Standalone edited');
  await expect(title).toBeFocused();
  await expect(ticketId).toHaveValue('');
  await ticketId.fill(canonical.ticket.id);
  await expect(ticketId).toHaveValue(canonical.ticket.id);
  await expect(title).toBeDisabled();
  await expect(status).toBeDisabled();
  await expect(owner).toBeDisabled();
  await page.getByRole('button', { name: 'Resolve selected-board ticket' }).click();
  await expect(page.getByRole('button', { name: 'Resolve selected-board ticket' })).toHaveCount(0);
  await expect(title).toHaveValue(canonical.ticket.title);
  await expect(status).toHaveValue(canonical.ticket.status);
  await expect(owner).toHaveValue(canonical.ticket.assignee ?? '');
  await page.getByLabel('Leaf progress (%)').fill('30');
  await page.getByRole('button', { name: 'Save item', exact: true }).click();

  await expect
    .poll(() => {
      const saved = JSON.parse(readFileSync(portfolioPath, 'utf8')) as {
        items: Array<Record<string, unknown>>;
      };
      return saved.items.find((entry) => entry.id === 'standalone-task');
    })
    .toMatchObject({
      title: canonical.ticket.title,
      status: canonical.ticket.status,
      owner: canonical.ticket.assignee ?? null,
      ticket_id: canonical.ticket.id,
      progress: 30,
    });
  expect(await seriousViolations(page)).toEqual([]);
});

test('the same board remains usable across successive Program saves', async ({ page, board }) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(
    portfolioPath,
    `${JSON.stringify(
      {
        version: 1,
        items: [
          {
            id: 'first-item',
            title: 'Old first snapshot',
            kind: 'task',
            ticket_id: 'PAY-3',
            progress: 10,
          },
          {
            id: 'second-item',
            title: 'Old second snapshot',
            kind: 'task',
            ticket_id: 'PAY-4',
            progress: 20,
          },
        ],
        sources: [],
        relationships: [],
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  const first = JSON.parse(board.clara(['show', 'PAY-3', '--json'])) as {
    ticket: { title: string };
  };
  const second = JSON.parse(board.clara(['show', 'PAY-4', '--json'])) as {
    ticket: { title: string };
  };

  await board.open(page, 'program');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  const detail = page.getByRole('complementary', { name: 'Work item details' });
  await page.getByRole('button', { name: first.ticket.title, exact: true }).click();
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Leaf progress (%)').fill('11');
  await page.getByRole('button', { name: 'Save item', exact: true }).click();
  await expect
    .poll(() => {
      const saved = JSON.parse(readFileSync(portfolioPath, 'utf8')) as {
        items: Array<{ id: string; progress?: number | null }>;
      };
      return saved.items.find((entry) => entry.id === 'first-item')?.progress;
    })
    .toBe(11);
  await expect(detail.getByRole('button', { name: 'Edit', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: second.ticket.title, exact: true }).click();
  await expect(detail.getByRole('heading', { name: second.ticket.title })).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Edit', exact: true })).toBeEnabled();
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Leaf progress (%)').fill('21');
  await page.getByRole('button', { name: 'Save item', exact: true }).click();
  await expect
    .poll(() => {
      const saved = JSON.parse(readFileSync(portfolioPath, 'utf8')) as {
        items: Array<{ id: string; progress?: number | null }>;
      };
      return saved.items.find((entry) => entry.id === 'second-item')?.progress;
    })
    .toBe(21);
  await expect(detail.getByRole('button', { name: 'Edit', exact: true })).toBeEnabled();
  expect(await seriousViolations(page)).toEqual([]);
});

test('resolving an archived ticket is disclosed before saving the link', async ({
  page,
  board,
}) => {
  board.clara(['archive', 'PAY-3']);
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(
    portfolioPath,
    `${JSON.stringify(
      {
        version: 1,
        items: [
          {
            id: 'historical-work',
            title: 'Historical program work',
            kind: 'task',
            progress: 100,
          },
        ],
        sources: [],
        relationships: [],
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  const canonical = JSON.parse(board.clara(['show', 'PAY-3', '--json'])) as {
    ticket: { id: string; title: string; status: string; assignee?: string };
    archived: boolean;
  };
  expect(canonical.archived).toBe(true);

  await board.open(page, 'program');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: 'Historical program work', exact: true }).click();
  const detail = page.getByRole('complementary', { name: 'Work item details' });
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Clara ticket ID').fill(canonical.ticket.id);
  await page.getByRole('button', { name: 'Resolve selected-board ticket' }).click();
  await expect(page.getByText(/This is an archived ticket/)).toBeVisible();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(canonical.ticket.title);
  await page.getByLabel('Leaf progress (%)').fill('100');
  await page.getByRole('button', { name: 'Save item', exact: true }).click();

  await expect
    .poll(() => {
      const saved = JSON.parse(readFileSync(portfolioPath, 'utf8')) as {
        items: Array<Record<string, unknown>>;
      };
      return saved.items.find((entry) => entry.id === 'historical-work');
    })
    .toMatchObject({
      ticket_id: canonical.ticket.id,
      title: canonical.ticket.title,
      status: canonical.ticket.status,
      owner: canonical.ticket.assignee ?? null,
      progress: 100,
    });
  expect(await seriousViolations(page)).toEqual([]);
});

test('saved Program views reapply current route state and expose invalid files without a dead delete action', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  const legacyViewPath = join(board.dir, '.clara', 'views', 'tickets.json');
  const viewsDir = join(board.dir, '.clara', 'program', 'views');
  mkdirSync(dirname(portfolioPath), { recursive: true });
  mkdirSync(dirname(legacyViewPath), { recursive: true });
  mkdirSync(viewsDir, { recursive: true });
  const portfolioText = `${JSON.stringify(
    {
      version: 1,
      items: [
        {
          id: 'needle-work',
          title: 'Needle work',
          kind: 'task',
          child_inventory: 'complete',
          progress: 25,
        },
        {
          id: 'other-work',
          title: 'Other work',
          kind: 'task',
          child_inventory: 'complete',
          progress: 75,
        },
      ],
      sources: [],
      relationships: [],
    },
    null,
    2,
  )}\n`;
  const legacyViewText = '{"name":"tickets","query":"status:todo","layout":"list"}\n';
  writeFileSync(portfolioPath, portfolioText, 'utf8');
  writeFileSync(legacyViewPath, legacyViewText, 'utf8');
  writeFileSync(join(viewsDir, 'not a slug.json'), '{broken', 'utf8');
  writeFileSync(
    join(viewsDir, 'query-only.json'),
    `${JSON.stringify({ v: 1, name: 'query-only', query: 'program.title:Other' }, null, 2)}\n`,
    'utf8',
  );

  await board.open(page, 'program');
  const savedViews = page.getByText('Saved Program views', { exact: true });
  await savedViews.click();
  await expect(page.getByText(/shared with anyone who can read this board/)).toBeVisible();
  await expect(page.getByText(/reads the current Program projection separately/)).toBeVisible();
  const diagnostics = page.getByRole('list', { name: 'Saved Program view diagnostics' });
  await expect(diagnostics).toContainText('not a slug.json');
  await expect(
    diagnostics.getByRole('button', { name: 'Delete unreadable Program view not a slug.json' }),
  ).toHaveCount(0);
  await expect(diagnostics.getByRole('button', { name: 'Delete file' })).toHaveCount(0);
  const presets = page.getByRole('list', { name: 'Saved Program view presets' });

  await page.evaluate(() => {
    window.location.hash =
      '#/program?q=program.title%3ANeedle&programSort=invalid&programSortDir=sideways';
  });
  await expect(page).toHaveURL(/#\/program\?q=program.title:Needle$/);

  const search = page.getByRole('searchbox', {
    name: 'Search Program records and checked tickets',
  });
  await expect(search).toHaveValue('program.title:Needle');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  const table = page.getByRole('table', { name: /Flat list of matching Program items/ });
  await table.getByRole('button', { name: 'Sort by Item' }).click();
  await expect(page).toHaveURL(/programSort=title&programSortDir=asc/);
  await page.getByLabel('Save current query and Table sort as').fill('needle-work');
  await page.getByRole('button', { name: 'Save Program view' }).click();
  await expect(page.getByText('Saved Program view needle-work.', { exact: true })).toBeVisible();
  const savedPath = join(viewsDir, 'needle-work.json');
  await expect
    .poll(() => readFileSync(savedPath, 'utf8'))
    .toContain('"query": "program.title:Needle"');
  const savedText = readFileSync(savedPath, 'utf8');
  expect(JSON.parse(savedText)).toEqual({
    v: 1,
    name: 'needle-work',
    query: 'program.title:Needle',
    sort: { key: 'title', direction: 'asc' },
  });
  expect(readFileSync(portfolioPath, 'utf8')).toBe(portfolioText);
  expect(readFileSync(legacyViewPath, 'utf8')).toBe(legacyViewText);

  await search.fill('program.title:Other');
  await expect(search).toHaveValue('program.title:Other');
  await presets
    .getByRole('listitem')
    .filter({ hasText: 'needle-work' })
    .getByRole('button', { name: 'Apply' })
    .click();
  await expect(search).toHaveValue('program.title:Needle');
  await expect(page).toHaveURL(/programSort=title&programSortDir=asc/);
  const itemHeader = table.getByRole('columnheader', { name: /Sort by Item/ });
  await expect(itemHeader).toHaveAttribute('aria-sort', 'ascending');

  await presets
    .getByRole('listitem')
    .filter({ hasText: 'query-only' })
    .getByRole('button', { name: 'Apply' })
    .click();
  await expect(search).toHaveValue('program.title:Other');
  await expect(page).not.toHaveURL(/programSort(?:Dir)?=/);
  await expect(table.getByRole('columnheader', { name: /Sort by Item/ })).not.toHaveAttribute(
    'aria-sort',
    /.+/,
  );
  await presets
    .getByRole('listitem')
    .filter({ hasText: 'needle-work' })
    .getByRole('button', { name: 'Apply' })
    .click();
  await expect(search).toHaveValue('program.title:Needle');
  await expect(page).toHaveURL(/programSort=title&programSortDir=asc/);

  await page.reload();
  await expect(search).toHaveValue('program.title:Needle');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: /Sort by Item/ })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
  await expect(page.getByRole('row').filter({ hasText: 'Needle work' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Other work' })).toHaveCount(0);

  await page.getByText('Saved Program views', { exact: true }).click();
  await page
    .getByRole('list', { name: 'Saved Program view presets' })
    .getByRole('listitem')
    .filter({ hasText: 'needle-work' })
    .getByRole('button', { name: 'Delete Program view needle-work' })
    .click();
  await expect(page.getByText('Deleted Program view needle-work.')).toBeVisible();
  await expect(page.getByText('needle-work', { exact: true })).toHaveCount(0);
  expect(readFileSync(portfolioPath, 'utf8')).toBe(portfolioText);
  expect(readFileSync(legacyViewPath, 'utf8')).toBe(legacyViewText);
  expect(await seriousViolations(page)).toEqual([]);
});

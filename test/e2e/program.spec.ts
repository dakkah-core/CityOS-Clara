import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, seriousViolations, test } from './clara.js';

test('an empty portfolio is explicit about unknown scope', async ({ page, board }) => {
  await board.open(page, 'program');

  await expect(page.getByRole('heading', { name: 'Program tracker' })).toBeVisible();
  await expect(page.getByText('No portfolio has been initialized.')).toBeVisible();
  await expect(page.getByText(/scope and its completeness are not yet known/)).toBeVisible();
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

  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Title')).toBeDisabled();
  await expect(page.getByLabel('Status')).toBeDisabled();
  await expect(page.getByLabel('Owner')).toBeDisabled();
  const ticketId = page.getByLabel('Clara ticket ID');
  await ticketId.fill('');
  await expect(page.getByLabel('Title')).toBeEnabled();
  await page.getByLabel('Title').fill('Edited while standalone');
  await page.getByLabel('Status').fill('changed');
  await page.getByLabel('Owner').fill('changed');
  await ticketId.fill('PAY-3');
  await expect(page.getByLabel('Title')).toBeDisabled();
  await expect(page.getByLabel('Title')).toHaveValue('Older copied title');
  await expect(page.getByLabel('Status')).toHaveValue('backlog');
  await expect(page.getByLabel('Owner')).toHaveValue('');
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

  await page.getByRole('button', { name: canonical.ticket.title, exact: true }).click();
  const ticketLink = page
    .getByRole('complementary', { name: 'Work item details' })
    .getByRole('link', { name: 'Open ticket PAY-3' });
  await ticketLink.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/ticket\/PAY-3$/);
  await expect(page.getByRole('heading', { name: /PAY-3/ })).toBeVisible();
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
  await expect(page.getByLabel('Title')).toBeDisabled();
  await expect(page.getByLabel('Status')).toBeDisabled();
  await expect(page.getByLabel('Owner')).toBeDisabled();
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
  const title = page.getByLabel('Title');
  const status = page.getByLabel('Status');
  const owner = page.getByLabel('Owner');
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
  await ticketId.fill(canonical.ticket.id);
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
  await expect(page.getByLabel('Title')).toHaveValue(canonical.ticket.title);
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

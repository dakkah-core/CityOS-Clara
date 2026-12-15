import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from './clara.js';

test('reviewed linked ticket edits recover after a refusal without rebasing', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  const portfolio = JSON.stringify(
    {
      version: 1,
      items: [
        {
          id: 'linked',
          title: 'Recorded title',
          kind: 'task',
          child_inventory: 'complete',
          ticket_id: 'PAY-3',
        },
      ],
      sources: [],
      relationships: [],
    },
    null,
    2,
  );
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(portfolioPath, portfolio);
  const before = JSON.parse(board.clara(['show', 'PAY-3', '--json'])) as {
    ticket: { title: string };
  };
  await board.open(page, 'program');
  await page.getByRole('button', { name: /linked\. Full title:/ }).click();
  const editor = page.getByRole('region', { name: 'Edit linked Clara ticket' });
  await expect(editor).toBeVisible();
  await editor.getByLabel('New value').fill('Reviewed title');
  await editor.getByRole('button', { name: 'Review ticket change' }).click();
  await expect(editor.getByText(/Review title:/)).toBeVisible();
  let attempts = 0;
  await page.route('**/api/ops/ticket.edit_guarded', async (route) => {
    attempts += 1;
    if (attempts === 1) {
      await route.fulfill({
        status: 409,
        json: {
          ok: false,
          error: {
            code: 'STALE_EDIT',
            message: 'Synthetic conflict.',
            hint: 'Reload and review.',
          },
        },
      });
    } else await route.continue();
  });
  await editor.getByRole('button', { name: 'Apply ticket change' }).click();
  await expect(editor.getByText(/Ticket context refreshed/)).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Apply ticket change' })).toHaveCount(0);
  expect(attempts).toBe(1);
  expect((JSON.parse(board.clara(['show', 'PAY-3', '--json'])) as typeof before).ticket.title).toBe(
    before.ticket.title,
  );
  await editor.getByRole('button', { name: 'Review ticket change' }).click();
  await editor.getByRole('button', { name: 'Apply ticket change' }).click();
  await expect(
    page
      .getByRole('region', { name: 'Notifications' })
      .getByText('Ticket change saved. Review activity for associated changes.'),
  ).toBeVisible();
  expect(attempts).toBe(2);
  expect((JSON.parse(board.clara(['show', 'PAY-3', '--json'])) as typeof before).ticket.title).toBe(
    'Reviewed title',
  );
  expect(readFileSync(portfolioPath, 'utf8')).toBe(portfolio);
});

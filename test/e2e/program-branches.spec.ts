import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, seriousViolations, test } from './clara.js';

test('map branches preserve selection, search paths and focus across views', async ({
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
        { id: 'root', title: 'Root work', kind: 'program', child_inventory: 'complete' },
        {
          id: 'child',
          title: 'Needle work',
          kind: 'task',
          parent_id: 'root',
          child_inventory: 'complete',
        },
        { id: 'other', title: 'Other work', kind: 'program', child_inventory: 'complete' },
      ],
      sources: [],
      relationships: [{ id: 'edge', from_id: 'child', to_id: 'other', kind: 'supports' }],
    }),
  );
  await board.open(page, 'program');
  const map = page.getByRole('group', { name: /Program map/ });
  const branches = page.getByRole('navigation', { name: 'Program map branches' });
  const details = page.getByText('Board and projection details', { exact: true });
  await details.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('details').filter({ has: details })).toHaveJSProperty('open', true);
  await page.keyboard.press('Enter');
  await map.getByRole('button', { name: /Root work/ }).click();
  await page.getByRole('button', { name: 'Zoom to selected item' }).click();
  await expect(map).toHaveAttribute('viewBox', /./);
  await page.getByRole('button', { name: 'Fit map' }).click();
  const collapse = branches.getByRole('button', { name: 'Collapse selected branch' });
  await collapse.focus();
  await page.keyboard.press('Enter');
  await expect(map.getByRole('button', { name: /Needle work/ })).toHaveCount(0);
  await expect(page.getByText(/1 items hidden by collapsed branches/)).toBeVisible();
  const search = page.getByRole('searchbox', {
    name: 'Search Program records and checked tickets',
  });
  await search.fill('Needle');
  await expect(map.getByRole('button', { name: /Needle work/ })).toBeVisible();
  await map.getByRole('button', { name: /Needle work/ }).click();
  await branches.getByRole('button', { name: 'Focus selected branch' }).click();
  await expect(page.getByRole('navigation', { name: 'Program map focus path' })).toBeVisible();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Program map focus path' })).toBeVisible();
  await search.fill('program.id:other');
  await expect(
    page.getByText('No search matches in this branch. Choose All roots to see matches elsewhere.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'All roots' }).click();
  await expect(map.getByRole('button', { name: /Other work/ })).toBeVisible();
  await search.fill('');
  await expect(map.getByRole('button', { name: /Needle work/ })).toHaveCount(0);
  await branches.getByRole('button', { name: 'Expand all branches' }).click();
  await expect(map.getByRole('button', { name: /Needle work/ })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

/**
 * Opt-in local OpenCodex smoke. The real served UI uses a disposable synthetic board.
 * No provider configuration or real board is opened.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from './clara.js';

test.skip(process.env.CLARA_LIVE_OPENCODEX_SMOKE !== '1', 'Explicit local synthetic smoke only.');

test('local OpenCodex completes a synthetic reviewed Program proposal', async ({ page, board }) => {
  test.setTimeout(180_000);
  const path = join(board.dir, '.clara', 'program', 'portfolio.json');
  mkdirSync(dirname(path), { recursive: true });
  const content = JSON.stringify(
    {
      version: 1,
      items: [
        {
          id: 'synthetic-work',
          title: 'Synthetic work item',
          kind: 'task',
          child_inventory: 'complete',
          schedule_state: 'unscheduled',
        },
      ],
      sources: [],
      relationships: [],
    },
    null,
    2,
  );
  writeFileSync(path, `${content}\n`, 'utf8');
  const before = readFileSync(path, 'utf8');

  await board.open(page, 'settings?section=settings-model-provider');
  await page.getByLabel('Provider', { exact: true }).selectOption('opencodex');
  await page.getByLabel('OpenCodex model').selectOption('gpt-6-luna');
  await page.getByRole('button', { name: 'Save model choice' }).click();
  await expect(
    page.getByText('Selected gpt-6-luna for this machine’s OpenCodex assistant.'),
  ).toBeVisible();
  await page.evaluate(() => {
    location.hash = '#/program';
  });
  await expect(page.getByRole('heading', { name: 'Program tracker' })).toBeVisible();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('table').getByRole('button', { name: 'Synthetic work item' }).click();
  const assistant = page.getByRole('region', { name: 'Program assistant' });
  await expect(assistant.getByText('Before you ask')).toBeVisible();
  await assistant
    .getByRole('textbox', { name: 'Ask about this Program item' })
    .fill(
      'Synthetic test only. Suggest a schedule starting 2027-01-10 and explain the assumption.',
    );
  await assistant.getByRole('checkbox').check();
  await assistant.getByRole('button', { name: 'Ask OpenCodex' }).click();
  await expect(
    assistant.getByRole('heading', { name: 'Review proposed schedule change' }),
  ).toBeVisible({ timeout: 120_000 });
  await expect(
    assistant.getByRole('button', { name: 'Apply schedule to recorded portfolio' }),
  ).toBeDisabled();
  expect(readFileSync(path, 'utf8')).toBe(before);
});

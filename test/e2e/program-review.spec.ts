/** Capture an isolated synthetic comparison for the user's visual review. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from './clara.js';

test('capture the Program and existing graph views on one disposable board', async ({
  page,
  board,
}, info) => {
  const fixture = JSON.parse(
    readFileSync('test/fixtures/program-demo/clara/program/portfolio.json', 'utf8'),
  ) as {
    items: Array<{ ticket_id?: string }>;
  };
  // Explicit synthetic correspondence to the existing PAY ticket fixture; the missing link stays missing.
  const ids: Record<string, string> = {
    'DEM-1': 'PAY-3',
    'DEM-2': 'PAY-4',
    'DEM-3': 'PAY-5',
    'DEM-99': 'PAY-999',
  };
  for (const item of fixture.items)
    if (item.ticket_id !== undefined) item.ticket_id = ids[item.ticket_id] ?? item.ticket_id;
  const path = join(board.dir, '.clara', 'program', 'portfolio.json');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(fixture));
  board.clara(['link', 'PAY-4', 'depends_on', 'PAY-3']);
  board.clara(['link', 'PAY-5', 'depends_on', 'PAY-4']);
  const note = join(board.dir, '.clara', 'docs', 'conventions.md');
  writeFileSync(
    note,
    `${readFileSync(note, 'utf8')}\n\nSynthetic review links: [[PAY-3]], [[PAY-4]], [[PAY-5]].\n`,
  );
  await board.open(page, 'program');
  await expect(page.getByRole('heading', { name: 'Program tracker' })).toBeVisible();
  const capture = async (name: string, selector: string) =>
    page.locator(selector).screenshot({ path: info.outputPath(`${name}.png`) });
  const mapBounds = await page.getByRole('group', { name: /Program map. Nodes/ }).boundingBox();
  const viewport = page.viewportSize();
  expect(mapBounds).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(mapBounds?.y ?? Infinity).toBeLessThan(viewport?.height ?? 0);
  await page.screenshot({ path: info.outputPath('00-program-map-viewport.png') });
  await capture('01-program-map', '[aria-label="Program map"]');
  for (const [index, view] of ['Hierarchy', 'Table', 'Schedule'].entries()) {
    await page.getByRole('button', { name: view, exact: true }).click();
    const region = page.getByRole('region', { name: `Program ${view.toLowerCase()}` });
    if (view === 'Hierarchy') {
      const expand = region.getByRole('button', { name: /^Expand / });
      for (let n = 0; n < 20 && (await expand.count()) > 0; n += 1) await expand.first().click();
    }
    const originalViewport = page.viewportSize();
    // The table has horizontal scrolling at desktop width. Capture its full columns at a wider
    // review viewport, then restore the original size for the remaining comparisons.
    if (view === 'Table') await page.setViewportSize({ width: 2560, height: 1080 });
    await capture(
      `0${index + 2}-program-${view.toLowerCase()}`,
      `[aria-label="Program ${view.toLowerCase()}"]`,
    );
    if (view === 'Table' && originalViewport !== null) await page.setViewportSize(originalViewport);
  }
  await board.open(page, 'graph?epic=PAY-1');
  await expect(page.locator('#clara-main')).toHaveAccessibleName('Graph');
  await capture('05-ticket-dependencies', '.graph');
  await board.open(page, 'brain');
  await expect(page.locator('#clara-main')).toHaveAccessibleName('Brain');
  await expect(page.getByRole('img', { name: /The second brain of Payments/ })).toBeVisible();
  await capture('06-brain', '#clara-main');
});

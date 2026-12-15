/**
 * Every view, the ticket panel and every dialog, checked with axe in the light theme and the
 * dark one. A serious or critical violation fails the journey and names the rule and where.
 * With reduced motion asked for, nothing on the page moves.
 */
import type { Page } from '@playwright/test';
import { expect, seriousViolations, test, toasts } from './clara.js';

const VIEWS = [
  ['home', 'Home'],
  ['board', 'Board'],
  ['backlog', 'Backlog'],
  ['sprint', 'Sprint'],
  ['graph', 'Graph'],
  ['brain', 'Brain'],
  ['brain?note=docs/conventions.md', 'Brain'],
  ['activity', 'Activity'],
  ['activity?at=2099-12-31', 'Activity'],
  ['project', 'Project'],
  ['idea', 'Edit the brief'],
  ['plan', 'Plan'],
  ['docs', 'Notes'],
  ['docs?doc=playbook/round-money-with-roundhalfeven', 'Notes'],
  ['docs?doc=page/conventions', 'Notes'],
  ['insights', 'Insights'],
  ['settings', 'Settings'],
  ['projects', 'All projects'],
  ['program', 'Program'],
  ['needs', /needs you/i],
  ['review?ticket=PAY-8', 'Review'],
  ['agents', 'Agents'],
  ['agents?show=runs', 'Agents'],
] as const;

/** Opens something over the board, then says what to wait for. */
const OVERLAYS: readonly [string, (page: Page) => Promise<void>][] = [
  [
    'the ticket panel',
    async (page) => {
      await page.evaluate(() => {
        location.hash = '#/ticket/PAY-6';
      });
      await expect(page.getByRole('complementary', { name: /PAY-6/ })).toContainText(
        'Can a refund be larger',
      );
    },
  ],
  [
    'the new-ticket dialog',
    async (page) => {
      await page.keyboard.press('c');
      await expect(page.getByRole('dialog', { name: 'New ticket' })).toBeVisible();
    },
  ],
  [
    'the palette',
    async (page) => {
      await page.keyboard.press('ControlOrMeta+k');
      await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeFocused();
      await page.keyboard.type('pay');
    },
  ],
  [
    'the shortcuts',
    async (page) => {
      await page.keyboard.press('Shift+?');
      await expect(page.getByRole('dialog', { name: /shortcuts/i })).toBeVisible();
    },
  ],
  [
    'closing a sprint',
    async (page) => {
      await page.evaluate(() => {
        location.hash = '#/sprint';
      });
      await page.getByRole('button', { name: 'Close sprint' }).click();
      await expect(page.getByRole('dialog', { name: 'Close S1, Checkout' })).toBeVisible();
    },
  ],
  [
    'rejecting a draft',
    async (page) => {
      await page.evaluate(() => {
        location.hash = '#/docs?doc=playbook/round-money-with-roundhalfeven';
      });
      await page.getByRole('button', { name: 'Reject' }).click();
      await expect(page.getByRole('dialog', { name: 'Reject this draft playbook?' })).toBeVisible();
    },
  ],
];

test('with reduced motion, the panel, a dialog and a toast do not move', async ({
  page,
  board,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await board.open(page, 'ticket/PAY-6');
  await expect(page.getByRole('complementary', { name: /PAY-6/ })).toBeVisible();
  await page.keyboard.press('c');
  await expect(page.getByRole('dialog', { name: 'New ticket' })).toBeVisible();
  await page.keyboard.type('Refund in the original currency');
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Added PAY-13.');
  const running = await page.evaluate(() =>
    document
      .getAnimations()
      .map((animation) =>
        animation instanceof CSSAnimation ? animation.animationName : 'a scripted animation',
      ),
  );
  // A card that changed column still fades an outline, which does not move (flip.ts).
  expect(running.filter((name) => name !== 'clara-arrived')).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`in the ${scheme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    });

    test('every view has no serious axe violation', async ({ page, board }) => {
      // One axe pass per view, in one test: 13 seconds alone, but over 30 when the machine is
      // loaded, as it is after the coverage gate, so it has its own limit, as demo.spec has.
      test.setTimeout(90_000);
      await board.open(page);
      for (const [route, title] of VIEWS) {
        await page.evaluate((hash) => {
          location.hash = hash;
        }, `#/${route}`);
        await expect(page.locator('#clara-main')).toHaveAccessibleName(title);
        await expect(page.locator('#clara-main [aria-busy="true"]')).toHaveCount(0);
        expect(await seriousViolations(page), `the ${route} view`).toEqual([]);
      }
    });

    for (const [name, open] of OVERLAYS) {
      test(`${name} has no serious axe violation`, async ({ page, board }) => {
        await board.open(page, 'board');
        await open(page);
        expect(await seriousViolations(page), name).toEqual([]);
      });
    }
  });
}

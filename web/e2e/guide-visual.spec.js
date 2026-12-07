/**
 * The designed guide, looked at: every main view at a phone width and a desktop
 * width, in both themes, attached to the report for the visual review. The
 * content is the made-up household in `config/guide.example/`, so these
 * pictures are safe to keep with a pull request.
 *
 * Alongside the pictures it checks what a picture cannot: nothing overflows
 * sideways on a phone, the map's camera goes in and comes back out, and with
 * reduced motion no View Transition is ever started.
 */

import { test, expect } from './fixtures.js';

const VIEWS = [
  ['landing', '/guide'],
  ['section', '/guide/house'],
  ['item', '/guide/house/bills/water'],
  ['map', '/guide/map'],
  ['map-zoomed', '/guide/map/nas'],
  ['emergency', '/guide/emergency'],
];

const SIZES = [
  ['phone', { width: 390, height: 844 }],
  ['desktop', { width: 1440, height: 900 }],
];

for (const [size, viewport] of SIZES) {
  for (const scheme of ['dark', 'light']) {
    test.describe(`the guide at ${size} width, ${scheme}`, () => {
      test.use({ viewport, colorScheme: scheme });

      for (const [name, path] of VIEWS) {
        test(`${name} draws without sideways overflow`, async ({ page }, testInfo) => {
          await page.goto(path);
          await expect(page.locator('.guide--d h1')).toBeVisible();
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth
          );
          expect(overflow).toBeLessThanOrEqual(0);
          await testInfo.attach(`${name}-${size}-${scheme}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          });
        });
      }
    });
  }
}

test.describe('guide motion', () => {
  test('the map camera goes in on a machine and comes back out', async ({ page }) => {
    await page.goto('/guide/map');
    await page.locator('.guide-map__node', { hasText: 'The NAS' }).click();
    await expect(page).toHaveURL(/\/guide\/map\/nas$/);
    await expect(page.getByRole('heading', { level: 2, name: 'The NAS' })).toBeVisible();
    await expect(page.locator('.guide-map__stage')).toBeHidden();

    await page.goBack();
    await expect(page).toHaveURL(/\/guide\/map$/);
    await expect(page.locator('.guide-map__stage')).toBeVisible();
    await expect(page.locator('.guide-machine')).toHaveCount(0);
    await expect(page.locator('.guide-map__spot.is-away')).toHaveCount(0);
  });

  test.describe('with reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });

    test('moving through the guide never starts a View Transition', async ({ page }) => {
      await page.goto('/guide');
      await page.evaluate(() => {
        window.__transitions = 0;
        if (document.startViewTransition) {
          const real = document.startViewTransition.bind(document);
          document.startViewTransition = (cb) => {
            window.__transitions += 1;
            return real(cb);
          };
        }
      });
      await page.getByRole('link', { name: 'The house' }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'The house' })).toBeVisible();
      await page.getByRole('link', { name: 'Bills' }).first().click();
      await expect(page.getByRole('heading', { level: 1, name: 'Bills' })).toBeVisible();
      await page.goBack();
      await expect(page.getByRole('heading', { level: 1, name: 'The house' })).toBeVisible();
      expect(await page.evaluate(() => window.__transitions)).toBe(0);
    });
  });
});

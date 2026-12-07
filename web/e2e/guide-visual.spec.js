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

test.describe('the house area', () => {
  test('shows the cut-away whatever icon the note chose', async ({ page }) => {
    // The example House note uses `icon: apartment`: the view follows the section, not the icon.
    await page.goto('/guide/house');
    await expect(page.locator('.guide--d h1')).toBeVisible();
    await expect(page.locator('.guide-house')).toBeVisible();
    await expect(page.locator('.guide-pin').first()).toBeVisible();
  });
});

test.describe('the guide on paper', () => {
  for (const path of ['/guide/emergency', '/guide/house/bills/water']) {
    test(`${path} prints as the guide alone, in full width`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('.guide--d h1')).toBeVisible();
      await page.emulateMedia({ media: 'print' });

      // The dashboard is only hidden on screen by an attribute; print must not bring it back.
      const display = (selector) =>
        page.locator(selector).evaluate((node) => getComputedStyle(node).display);
      expect(await display('.grid-stack')).toBe('none');
      expect(await display('.haven-header')).toBe('none');
      expect(await display('.haven-sidebar')).toBe('none');

      // Black on white, whichever theme is on screen, and as wide as the page.
      const ink = await page
        .locator('.guide--d h1')
        .evaluate((node) => getComputedStyle(node).color);
      expect(ink).toBe('rgb(0, 0, 0)');
      const box = await page.locator('.guide--d').boundingBox();
      expect(box.width).toBeGreaterThan(600);
    });
  }

  test('the emergency page prints every first step, with nothing cut short', async ({ page }) => {
    await page.goto('/guide/emergency');
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByText('Take the dimmer cover off the wall switch').first()).toBeVisible();
    // The column that scrolls on screen must not cut the printout to one screen.
    const cut = await page
      .locator('#haven-chrome')
      .evaluate((node) => getComputedStyle(node).overflowY);
    expect(cut).toBe('visible');
  });

  test('the emergency page prints the number to ring, not only the button label', async ({
    page,
  }) => {
    await page.goto('/guide/emergency');
    await page.emulateMedia({ media: 'print' });
    const call = page.locator('.guide-call', { hasText: 'Call the electrician' });
    await expect(call).toBeVisible();
    // The label alone rings nothing on paper: the digits are the button's own text.
    expect(await call.innerText()).toContain('020 7946 0123');
  });
});

test.describe('finding and reading on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a question finds the page, and a word opens its meaning in view', async ({ page }) => {
    await page.goto('/guide');
    await page.getByRole('searchbox').fill('how do I pay the water bill');
    await expect(page.locator('.guide-search__results .guide-row').first()).toContainText('Water');

    await page.getByRole('searchbox').fill('what is the NAS');
    await expect(page.locator('.guide-term-result').first()).toBeVisible();

    await page.getByRole('searchbox').fill('');
    const chip = page.locator('.guide-term').first();
    await chip.click();
    const panel = page.locator('.guide-terms__panel');
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
  });

  test('Back returns to where the reader was on a long page', async ({ page }) => {
    await page.goto('/guide');
    await expect(page.locator('.guide-hero')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 260));
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(100);

    await page.locator('.guide-card--area').first().click();
    await expect(page).not.toHaveURL(/\/guide$/);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await page.goBack();
    await expect(page.locator('.guide-hero')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);
  });

  test('the header says Guide in words', async ({ page }) => {
    await page.goto('/');
    const link = page.getByRole('link', { name: 'Haven guide' });
    await expect(link).toContainText('Guide');
    const box = await link.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  });
});

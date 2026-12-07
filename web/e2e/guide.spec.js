/**
 * The Haven guide, in a real browser: clean paths, refresh, Back, search.
 *
 * The server for this suite reads `config/guide.example/` (see `server.js`), a
 * made-up household, so nothing here depends on anyone's real content.
 */

import { test, expect, waitForDashboard, tileFor } from './fixtures.js';

const LANDING_TITLE = 'How the Example household runs';

test.describe('the Haven guide', () => {
  test('opens directly at /guide with the sidebar out of the way', async ({ page }) => {
    await page.goto('/guide');

    await expect(page.getByRole('heading', { level: 1, name: LANDING_TITLE })).toBeVisible();
    await expect(page.locator('.haven-sidebar')).toBeHidden();
    await expect(page).toHaveTitle(`${LANDING_TITLE} · Haven`);
  });

  test('clicking down to an item changes the path without a reload', async ({ page }) => {
    await page.goto('/guide');
    await page.evaluate(() => {
      window.__stayedPut = true;
    });

    await page.getByRole('link', { name: 'The house' }).click();
    await expect(page).toHaveURL(/\/guide\/house$/);
    await page.getByRole('link', { name: 'Bills' }).first().click();
    await expect(page).toHaveURL(/\/guide\/house\/bills$/);
    await page.getByRole('link', { name: 'Water' }).first().click();
    await expect(page).toHaveURL(/\/guide\/house\/bills\/water$/);

    await expect(page.getByRole('heading', { level: 1, name: 'Water' })).toBeVisible();
    await expect(page.getByText('Example Water Co').first()).toBeVisible();
    await expect(page.getByText('Still to fill in').first()).toBeVisible();
    // The page document was never replaced: this was a route change, not a load.
    expect(await page.evaluate(() => window.__stayedPut)).toBe(true);
  });

  test('refreshing on a deep link lands on the same page', async ({ page }) => {
    await page.goto('/guide/house/bills/water');
    await expect(page.getByRole('heading', { level: 1, name: 'Water' })).toBeVisible();

    await page.reload();

    await expect(page).toHaveURL(/\/guide\/house\/bills\/water$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Water' })).toBeVisible();
  });

  test('Back returns to the previous level', async ({ page }) => {
    await page.goto('/guide/house');
    await page.getByRole('link', { name: 'Bills' }).first().click();
    await expect(page).toHaveURL(/\/guide\/house\/bills$/);

    await page.goBack();

    await expect(page).toHaveURL(/\/guide\/house$/);
    await expect(page.getByRole('heading', { level: 1, name: 'The house' })).toBeVisible();
  });

  // The browser logs a failed request as a console error, and this one is the
  // point of the test: the server answers 404 for a page that does not exist.
  test.describe('a missing page', () => {
    test.use({
      allowedConsoleErrors: [/Failed to load resource: the server responded with a status of 404/],
    });

    test('is a friendly page, not a blank one', async ({ page }) => {
      const response = await page.goto('/guide/not/a/page');
      // The shell is served (the client decides), and the client says so kindly.
      expect(response?.status()).toBe(200);
      await expect(page.getByText("That page isn't in the guide")).toBeVisible();
    });
  });

  test('the live map and the special views open', async ({ page }) => {
    await page.goto('/guide/map');
    await expect(page.getByRole('heading', { level: 1, name: "How it's built" })).toBeVisible();

    await page.goto('/guide/emergency');
    await expect(page.locator('#haven-page h1')).toContainText('Something wrong');

    await page.goto('/guide/gaps');
    await expect(page.getByRole('heading', { level: 1, name: 'Still to fill in' })).toBeVisible();
  });

  test('the legacy #/page/ link is rewritten to a clean path', async ({ page }) => {
    await page.goto('/#/page/library-analytics');

    await expect(page).toHaveURL(/\/page\/library-analytics$/);
    await expect(page.locator('.page__title')).toHaveText('Library Analytics');
  });

  test('a #widget-id link on the dashboard still focuses the widget', async ({ page }) => {
    await page.goto('/#calendar');
    await waitForDashboard(page);

    await expect(tileFor(page, 'calendar')).toHaveClass(/haven-widget--deep-linked/);
    expect(new URL(page.url()).pathname).toBe('/');
  });

  test('the header link opens the guide in place', async ({ page }) => {
    await page.goto('/');
    await waitForDashboard(page);
    await page.evaluate(() => {
      window.__stayedPut = true;
    });

    await page.getByRole('link', { name: 'Haven guide' }).click();

    await expect(page).toHaveURL(/\/guide$/);
    await expect(page.getByRole('heading', { level: 1, name: LANDING_TITLE })).toBeVisible();
    expect(await page.evaluate(() => window.__stayedPut)).toBe(true);
  });

  test('Ctrl-K finds a guide item and opens it in the same tab', async ({ page, context }) => {
    await page.goto('/');
    await waitForDashboard(page);
    // Guide entries join the index once the dashboard idles.
    await expect.poll(() => page.evaluate(() => window.__haven.searchUI !== undefined)).toBe(true);

    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Search the dashboard' }).fill('Example Broker');
    await expect(page.getByRole('option').first()).toContainText('Example Broker');
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/guide\/money\/stocks-and-shares\/example-broker$/);
    expect(context.pages()).toHaveLength(1);
    await expect(page.getByText('Company shares: come here')).toBeVisible();
  });
});

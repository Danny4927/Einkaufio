import type { Page } from '@playwright/test';
import { API_ORIGIN, CURRENT_USER } from '../support/mock-api';
import { expect, signIn, test } from '../support/fixtures';

const OWNER_KEY = 'einkaufio.cacheOwner';
const DATA_CACHE = 'ngsw:/:1:data:list-reads:cache';
const ASSET_CACHE = 'ngsw:/:1:assets:app-shell:cache';

/**
 * Stands in for the production service worker (the dev server used by E2E runs without it):
 * stores a list read the way the ngsw data group does, keyed by URL only.
 */
async function cacheListRead(page: Page, listName: string): Promise<void> {
  await page.evaluate(
    async ({ url, dataCache, assetCache, name }) => {
      const cache = await caches.open(dataCache);
      await cache.put(url, new Response(JSON.stringify({ lists: [{ name }] }), { headers: { 'content-type': 'application/json' } }));
      await caches.open(assetCache);
    },
    { url: `${API_ORIGIN}/api/lists`, dataCache: DATA_CACHE, assetCache: ASSET_CACHE, name: listName },
  );
}

function cacheNames(page: Page): Promise<string[]> {
  return page.evaluate(() => caches.keys());
}

function owner(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), OWNER_KEY);
}

test.describe('cached reads on a shared device (D1, ADR 023)', () => {
  test('the next user never inherits the previous user\'s cached reads', async ({ page, backend }) => {
    await signIn(page);
    await expect(page.getByRole('heading', { name: 'Meine Listen' })).toBeVisible();
    const annasMarker = await owner(page);
    expect(annasMarker).toMatch(/^[0-9a-f]{64}$/);
    const local = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(local).not.toContain(CURRENT_USER);
    expect(local).not.toContain(backend.idp.accessToken);
    await cacheListRead(page, 'Annas Geheimliste');

    // Anna closes the tab without signing out: sessionStorage goes, Cache Storage stays.
    await page.evaluate(() => sessionStorage.clear());
    await page.goto('/');
    await expect(page.getByRole('navigation').getByRole('button', { name: 'Anmelden' })).toBeVisible();
    await expect.poll(() => cacheNames(page)).toEqual([ASSET_CACHE]);
    expect(await owner(page)).toBeNull();

    // Even if Anna's reads are cached again (e.g. by another open tab), Ben's sign-in purges them.
    await cacheListRead(page, 'Annas Geheimliste');
    backend.idp.subject = 'e2e-user-ben';
    await signIn(page);
    await expect(page.getByRole('heading', { name: 'Meine Listen' })).toBeVisible();
    expect(await cacheNames(page)).toEqual([ASSET_CACHE]);
    const bensMarker = await owner(page);
    expect(bensMarker).toMatch(/^[0-9a-f]{64}$/);
    expect(bensMarker).not.toBe(annasMarker);
    await expect(page.getByText('Annas Geheimliste')).toHaveCount(0);
  });

  test('a restored session keeps its own cached reads and purges another owner\'s', async ({ page }) => {
    await signIn(page);
    await expect(page.getByRole('heading', { name: 'Meine Listen' })).toBeVisible();
    const marker = await owner(page);

    await cacheListRead(page, 'Wocheneinkauf');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Meine Listen' })).toBeVisible();
    expect(await cacheNames(page)).toContain(DATA_CACHE);
    expect(await owner(page)).toBe(marker);

    await page.evaluate((key) => localStorage.setItem(key, 'f'.repeat(64)), OWNER_KEY);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Meine Listen' })).toBeVisible();
    expect(await cacheNames(page)).toEqual([ASSET_CACHE]);
    expect(await owner(page)).toBe(marker);
  });

  test('sign-out purges cached reads and forgets the owner', async ({ page }) => {
    await signIn(page);
    await expect(page.getByRole('heading', { name: 'Meine Listen' })).toBeVisible();
    await cacheListRead(page, 'Wocheneinkauf');
    await page.getByRole('button', { name: 'Abmelden' }).click();
    await page.waitForURL('/');
    await expect.poll(() => cacheNames(page)).toEqual([ASSET_CACHE]);
    expect(await owner(page)).toBeNull();
  });
});

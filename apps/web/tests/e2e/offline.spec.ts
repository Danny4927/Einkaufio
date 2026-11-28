import { expect, signIn, test } from '../support/fixtures';

test.describe('offline semantics (D1)', () => {
  test('shows a banner, disables mutations and sends no writes while offline', async ({ page, backend, context }) => {
    const listId = backend.api.seedList('Wocheneinkauf', ['Milch']);
    await signIn(page);
    await page.getByRole('link', { name: /Wocheneinkauf/ }).click();
    await expect(page).toHaveURL(`/listen/${listId}`);
    await expect(page.getByRole('checkbox', { name: /Milch/ })).toBeEnabled();
    await context.setOffline(true);
    await expect(page.getByText('Du bist offline.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hinzufügen' })).toBeDisabled();
    await expect(page.getByRole('checkbox', { name: /Milch/ })).toBeDisabled();
    const writes = backend.api.requests.filter((request) => request.method !== 'GET').length;
    await page.getByRole('link', { name: 'Alle Listen' }).click();
    await expect(page.getByRole('button', { name: 'Anlegen' })).toBeDisabled();
    expect(backend.api.requests.filter((request) => request.method !== 'GET')).toHaveLength(writes);

    await context.setOffline(false);
    await expect(page.getByText('Du bist offline.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Anlegen' })).toBeEnabled();
  });

  test('ships an installable manifest and keeps config.json out of the service worker cache', async ({ page }) => {
    await page.goto('/');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBe('manifest.webmanifest');
    const manifest = await (await page.request.get(`/${href}`)).json();
    expect(manifest).toMatchObject({ lang: 'de', display: 'standalone', start_url: '/listen' });
    expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    for (const icon of manifest.icons as { src: string }[]) {
      expect((await page.request.get(`/${icon.src}`)).ok()).toBe(true);
    }
  });
});

test('the service worker caches only list/household reads, never config, auth or account routes', async () => {
  const { readFile } = await import('node:fs/promises');
  const config = JSON.parse(await readFile(`${process.cwd()}/ngsw-config.json`, 'utf8')) as {
    assetGroups: { resources: { files: string[] } }[];
    dataGroups: { urls: string[]; cacheConfig: { strategy: string } }[];
  };
  const assetFiles = config.assetGroups.flatMap((group) => group.resources.files);
  expect(assetFiles).toContain('!/config.json');
  expect(assetFiles.some((file) => file === '/*.json' || file === '/**')).toBe(false);
  const urls = config.dataGroups.flatMap((group) => group.urls);
  expect(urls.every((url) => /\/api\/(lists|households)/.test(url))).toBe(true);
  expect(urls.some((url) => /auth|token|oauth|config|\/me|invites/.test(url))).toBe(false);
  expect(config.dataGroups.every((group) => group.cacheConfig.strategy === 'freshness')).toBe(true);
});

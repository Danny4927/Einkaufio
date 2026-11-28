import type { Page } from '@playwright/test';
import { CURRENT_USER } from '../support/mock-api';
import { expect, test } from '../support/fixtures';

async function storageDump(page: Page): Promise<{ local: string; session: string }> {
  return page.evaluate(() => ({ local: JSON.stringify({ ...localStorage }), session: JSON.stringify({ ...sessionStorage }) }));
}

test.describe('invitation links', () => {
  test('signed-out user keeps the token through sign-in without exposing it, then accepts', async ({ page, backend }) => {
    const id = backend.api.seedHousehold('WG Gartenstraße', 'MEMBER');
    const household = backend.api.households.get(id);
    if (household) {
      household.members = household.members.filter((member) => member.userId !== CURRENT_USER);
    }
    const token = backend.api.seedInvite(id);

    await page.goto(`/invite#token=${token}`);
    await expect(page.getByRole('heading', { name: 'Du wurdest in einen Haushalt eingeladen' })).toBeVisible();
    // The fragment is gone from the address bar and from the current history entry.
    expect(page.url()).toBe('http://127.0.0.1:4200/invite');
    expect(await page.evaluate(() => location.hash)).toBe('');
    const before = await storageDump(page);
    expect(before.local).not.toContain(token);
    expect(before.session).toContain(token);

    await page.getByRole('button', { name: 'Anmelden und fortfahren' }).click();
    await page.waitForURL((url) => url.pathname === '/invite');
    for (const authorize of backend.idp.authorizeRequests) {
      expect(authorize.toString()).not.toContain(token);
    }
    expect(backend.api.requests.some((request) => request.path.includes(token) || request.search.toString().includes(token))).toBe(false);

    await page.getByRole('button', { name: 'Einladung annehmen' }).click();
    await expect(page.getByRole('heading', { name: 'WG Gartenstraße' })).toBeVisible();
    const accept = backend.api.requests.filter((request) => request.path === '/api/invites/accept');
    expect(accept).toHaveLength(1);
    expect(accept[0].search.toString()).toBe('');
    const after = await storageDump(page);
    expect(after.session).not.toContain(token);
    expect(after.local).not.toContain(token);

    await page.goBack();
    expect(page.url()).not.toContain(token);
  });

  test('an unavailable invitation shows a neutral message', async ({ page, backend }) => {
    const token = backend.api.seedInvite(backend.api.seedHousehold('WG', 'MEMBER'), 'REVOKED');
    await page.goto(`/invite#token=${token}`);
    await page.getByRole('button', { name: 'Anmelden und fortfahren' }).click();
    await page.getByRole('button', { name: 'Einladung annehmen' }).click();
    await expect(page.getByRole('heading', { name: 'Einladung nicht mehr gültig' })).toBeVisible();
    expect((await storageDump(page)).session).not.toContain(token);
  });

  test('an existing member is told so', async ({ page, backend }) => {
    const token = backend.api.seedInvite(backend.api.seedHousehold('WG', 'MEMBER'));
    await page.goto(`/invite#token=${token}`);
    await page.getByRole('button', { name: 'Anmelden und fortfahren' }).click();
    await page.getByRole('button', { name: 'Einladung annehmen' }).click();
    await expect(page.getByRole('heading', { name: 'Du bist schon dabei' })).toBeVisible();
  });

  test('a link without a valid token is rejected without calling the API', async ({ page, backend }) => {
    await page.goto('/invite#token=zu-kurz');
    await expect(page.getByRole('heading', { name: 'Kein Einladungslink' })).toBeVisible();
    expect(page.url()).toBe('http://127.0.0.1:4200/invite');
    expect(backend.api.requests).toHaveLength(0);
  });
});

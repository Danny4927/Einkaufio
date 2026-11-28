import { CURRENT_USER } from '../support/mock-api';
import { expect, signIn, test } from '../support/fixtures';

test.describe('households', () => {
  test('creates a household, invites with a one-time link and revokes it', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await signIn(page, '/haushalte');
    await expect(page.getByRole('heading', { name: 'Noch kein Haushalt' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Neuer Haushalt' }).fill('WG Gartenstraße');
    await page.getByRole('button', { name: 'Anlegen' }).click();
    await expect(page.getByRole('heading', { name: 'WG Gartenstraße' })).toBeVisible();

    await page.getByRole('button', { name: 'Einladungslink erstellen' }).click();
    const link = page.getByRole('textbox', { name: 'Einladungslink (nur jetzt sichtbar)' });
    await expect(link).toHaveValue(/\/invite#token=[A-Za-z0-9_-]{43,}$/);
    await page.getByRole('button', { name: 'Link kopieren' }).click();
    await expect(page.getByText('Link wurde kopiert.')).toBeVisible();
    const url = await link.inputValue();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
    const token = new URL(url).hash.slice('#token='.length);
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    expect(stored).not.toContain(token);

    const invites = page.getByRole('list', { name: 'Einladungen' });
    await expect(invites).toContainText('Gültig · 0 von 5 genutzt');
    await invites.getByRole('button', { name: 'Widerrufen' }).click();
    await expect(invites).toContainText('Widerrufen · 0 von 5 genutzt');
    await expect(page.getByRole('textbox', { name: 'Einladungslink (nur jetzt sichtbar)' })).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'WG Gartenstraße' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(token);
  });

  test('owner renames, removes a member, transfers ownership and creates a household list', async ({ page, backend }) => {
    const id = backend.api.seedHousehold('WG', 'OWNER', ['e2e-user-ben', 'e2e-user-cem']);
    await signIn(page, `/haushalte/${id}`);
    await page.getByRole('textbox', { name: 'Name des Haushalts' }).fill('WG Gartenstraße');
    await page.getByRole('button', { name: 'Umbenennen' }).click();
    await expect(page.getByRole('heading', { name: 'WG Gartenstraße' })).toBeVisible();

    await page.getByRole('button', { name: 'e2e-user-cem entfernen' }).click();
    await page.getByRole('button', { name: 'Mitglied entfernen' }).click();
    await expect(page.getByRole('heading', { name: 'Mitglieder (2)' })).toBeVisible();

    await page.getByRole('button', { name: 'Besitz übertragen an e2e-user-ben' }).click();
    await page.getByRole('button', { name: 'Jetzt übertragen' }).click();
    await expect(page.getByText('Du bist jetzt Mitglied.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Einladungen' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Haushalt verlassen' })).toBeVisible();

    await page.getByRole('textbox', { name: 'Neue Haushaltsliste' }).fill('Wocheneinkauf');
    await page.getByRole('button', { name: 'Liste anlegen' }).click();
    await expect(page.getByText('HAUSHALTSLISTE')).toBeVisible();
    await page.getByRole('link', { name: 'Alle Listen' }).click();
    await expect(page.getByRole('list', { name: 'Haushaltslisten' })).toContainText('Wocheneinkauf');
  });

  test('a stale version is reported and the view refreshed', async ({ page, backend }) => {
    const id = backend.api.seedHousehold('WG', 'OWNER');
    await signIn(page, `/haushalte/${id}`);
    await expect(page.getByRole('heading', { name: 'WG', exact: true })).toBeVisible();
    const household = backend.api.households.get(id);
    if (household) {
      household.version += 1;
      household.name = 'WG (geändert)';
    }
    await page.getByRole('button', { name: 'Haushalt löschen' }).click();
    await page.getByRole('button', { name: 'Endgültig löschen' }).click();
    await expect(page.getByRole('alert')).toContainText('zwischenzeitlich geändert');
    await expect(page.getByRole('heading', { name: 'WG (geändert)' })).toBeVisible();
    await page.getByRole('button', { name: 'Haushalt löschen' }).click();
    await page.getByRole('button', { name: 'Endgültig löschen' }).click();
    await expect(page).toHaveURL('/haushalte');
    expect(backend.api.households.has(id)).toBe(false);
  });

  test('a member leaves the household', async ({ page, backend }) => {
    const id = backend.api.seedHousehold('Familie Berg', 'MEMBER');
    await signIn(page, `/haushalte/${id}`);
    await expect(page.getByRole('button', { name: 'Haushalt löschen' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Haushalt verlassen' }).click();
    await page.getByRole('button', { name: 'Jetzt verlassen' }).click();
    await expect(page.getByRole('heading', { name: 'Noch kein Haushalt' })).toBeVisible();
    expect(backend.api.households.get(id)?.members.some((member) => member.userId === CURRENT_USER)).toBe(false);
  });

  test('a household the user does not belong to is reported as not found', async ({ page, backend }) => {
    const id = backend.api.seedHousehold('Fremd', 'MEMBER');
    const household = backend.api.households.get(id);
    if (household) {
      household.members = household.members.filter((member) => member.userId !== CURRENT_USER);
    }
    await signIn(page, `/haushalte/${id}`);
    await expect(page.getByRole('heading', { name: 'Haushalt nicht gefunden' })).toBeVisible();
  });
});

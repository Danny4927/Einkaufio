import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, signIn, test } from '../support/fixtures';

/** WCAG 2.1 A/AA rules on the critical screens (D6). */
async function expectNoViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
}

test.describe('accessibility', () => {
  test('signed-out home, privacy notice and imprint', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('navigation').getByRole('button', { name: 'Anmelden' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expectNoViolations(page);
    await page.goto('/datenschutz');
    await expect(page.getByRole('heading', { name: 'Datenschutzerklärung' })).toBeVisible();
    await expectNoViolations(page);
    await page.goto('/impressum');
    await expect(page.getByRole('heading', { name: 'Impressum' })).toBeVisible();
    await expectNoViolations(page);
  });

  test('list overview and editor', async ({ page, backend }) => {
    const listId = backend.api.seedList('Wocheneinkauf', [{ name: 'Milch', checked: true }, 'Brot']);
    backend.api.seedList('WG-Küche', [], 'HOUSEHOLD');
    await signIn(page);
    await expect(page.getByRole('list', { name: 'Haushaltslisten' })).toBeVisible();
    await expectNoViolations(page);
    await page.goto(`/listen/${listId}`);
    await expect(page.getByText('1 von 2 erledigt')).toBeVisible();
    await expectNoViolations(page);
  });

  test('households, invitation and account', async ({ page, backend }) => {
    const id = backend.api.seedHousehold('WG', 'OWNER', ['e2e-user-ben']);
    backend.api.seedInvite(id);
    await signIn(page, '/haushalte');
    await expect(page.getByRole('list', { name: 'Deine Haushalte' })).toBeVisible();
    await expectNoViolations(page);
    await page.goto(`/haushalte/${id}`);
    await page.getByRole('button', { name: 'Einladungslink erstellen' }).click();
    await expect(page.getByRole('textbox', { name: 'Einladungslink (nur jetzt sichtbar)' })).toBeVisible();
    await expectNoViolations(page);
    await page.goto('/konto');
    await page.getByRole('button', { name: 'Konto löschen' }).click();
    await expect(page.getByRole('button', { name: 'Konto endgültig löschen' })).toBeVisible();
    await expectNoViolations(page);
  });

  test('offline banner', async ({ page, context }) => {
    await signIn(page);
    await context.setOffline(true);
    await expect(page.getByText('Du bist offline.')).toBeVisible();
    await expectNoViolations(page);
  });
});

test.describe('keyboard navigation', () => {
  test('creates a list and checks an item using only the keyboard', async ({ page, backend, isMobile }) => {
    test.skip(isMobile, 'keyboard navigation is checked on desktop');
    await signIn(page);
    await expect(page.getByRole('heading', { name: 'Noch keine Listen' })).toBeVisible();
    const input = page.getByRole('textbox', { name: 'Neue persönliche Liste' });
    for (let step = 0; step < 15 && !(await input.evaluate((element) => element === document.activeElement)); step += 1) {
      await page.keyboard.press('Tab');
    }
    await expect(input).toBeFocused();
    await page.keyboard.type('Tastatur');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Tastatur' })).toBeVisible();

    const item = page.getByRole('textbox', { name: 'Artikel' });
    await item.focus();
    await page.keyboard.type('Milch');
    await page.keyboard.press('Enter');
    const checkbox = page.getByRole('checkbox', { name: 'Milch' });
    await expect(checkbox).toBeVisible();
    await checkbox.focus();
    await page.keyboard.press('Space');
    await expect(checkbox).toBeChecked();
    expect(backend.api.listNames()).toEqual(['Tastatur']);
  });

  test('destructive household actions are reachable and cancellable by keyboard', async ({ page, backend, isMobile }) => {
    test.skip(isMobile, 'keyboard navigation is checked on desktop');
    const id = backend.api.seedHousehold('WG', 'OWNER');
    await signIn(page, `/haushalte/${id}`);
    const remove = page.getByRole('button', { name: 'Haushalt löschen' });
    await remove.focus();
    await page.keyboard.press('Enter');
    const cancel = page.getByRole('button', { name: 'Abbrechen' });
    await cancel.focus();
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Haushalt löschen' })).toBeVisible();
    expect(backend.api.households.has(id)).toBe(true);
  });

  test('focus is visible on interactive elements', async ({ page, isMobile }) => {
    test.skip(isMobile, 'keyboard navigation is checked on desktop');
    await page.goto('/');
    await page.keyboard.press('Tab');
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle);
    expect(outline).not.toBe('none');
  });
});

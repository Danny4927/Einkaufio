import { readFile } from 'node:fs/promises';
import { expect, signIn, test } from '../support/fixtures';

test.describe('account and legal pages', () => {
  test('downloads the data export', async ({ page }) => {
    await signIn(page, '/konto');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Daten herunterladen' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('einkaufio-datenexport.json');
    const path = await file.path();
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ formatVersion: 1, userId: 'e2e-user-anna' });
    await expect(page.getByText('Der Export wurde heruntergeladen.')).toBeVisible();
  });

  test('blocks deletion while the user owns a shared household', async ({ page, backend }) => {
    backend.api.ownsSharedHousehold = true;
    await signIn(page, '/konto');
    await page.getByRole('button', { name: 'Konto löschen' }).click();
    await page.getByRole('button', { name: 'Konto endgültig löschen' }).click();
    await expect(page.getByRole('alert')).toContainText('Übertrage ihn zuerst');
    await expect(page.getByRole('link', { name: 'Zu deinen Haushalten' })).toBeVisible();
    expect(backend.api.accountDeleted).toBe(false);
  });

  test('deletes the account and signs out locally', async ({ page, backend }) => {
    await signIn(page, '/konto');
    await page.getByRole('button', { name: 'Konto löschen' }).click();
    await page.getByRole('button', { name: 'Konto endgültig löschen' }).click();
    // The API deletes the Cognito user (ADR 024); the app ends the session without a
    // hosted-UI logout redirect and stays on its own origin.
    await page.waitForURL((url) => url.origin === 'http://127.0.0.1:4200' && url.pathname === '/');
    expect(backend.api.accountDeleted).toBe(true);
    const session = await page.evaluate(() => JSON.stringify({ ...sessionStorage })).catch(() => '');
    expect(session).not.toContain(backend.idp.accessToken);
  });

  test('privacy notice and imprint are reachable from the footer and marked as placeholders', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Rechtliches' }).getByRole('link', { name: 'Datenschutz' }).click();
    await expect(page.getByRole('heading', { name: 'Datenschutzerklärung' })).toBeVisible();
    await expect(page.getByRole('note')).toContainText('TODO');
    await page.getByRole('navigation', { name: 'Rechtliches' }).getByRole('link', { name: 'Impressum' }).click();
    await expect(page.getByRole('heading', { name: 'Impressum' })).toBeVisible();
    await expect(page.getByRole('note')).toContainText('TODO');
  });
});

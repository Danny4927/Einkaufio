import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { AccountApiService } from '../../core/api/account-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { NetworkStatusService } from '../../core/network/network-status.service';
import { AccountPage } from './account-page';

describe('AccountPage', () => {
  let api: { exportData: ReturnType<typeof vi.fn>; deleteAccount: ReturnType<typeof vi.fn> };
  let auth: { signOut: ReturnType<typeof vi.fn>; signOutLocally: ReturnType<typeof vi.fn> };
  let fixture: ComponentFixture<AccountPage>;

  async function render() {
    api = { exportData: vi.fn(async () => new Blob(['{}'])), deleteAccount: vi.fn(async () => undefined) };
    auth = { signOut: vi.fn(async () => undefined), signOutLocally: vi.fn(async () => undefined) };
    TestBed.configureTestingModule({
      imports: [AccountPage],
      providers: [
        provideRouter([]),
        { provide: AccountApiService, useValue: api },
        { provide: AuthService, useValue: auth },
        { provide: NetworkStatusService, useValue: { online: signal(true) } },
      ],
    });
    fixture = TestBed.createComponent(AccountPage);
    await fixture.whenStable();
  }

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const click = async (label: string) => {
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent?.trim() === label)?.click();
    await fixture.whenStable();
  };

  it('downloads the export', async () => {
    await render();
    const createObjectURL = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await click('Daten herunterladen');
    expect(api.exportData).toHaveBeenCalled();
    expect(anchorClick).toHaveBeenCalled();
    expect(text()).toContain('Der Export wurde heruntergeladen.');
    anchorClick.mockRestore();
  });

  it('reports a failed export', async () => {
    await render();
    api.exportData.mockRejectedValueOnce(new ApiError('unavailable', 503));
    await click('Daten herunterladen');
    expect(text()).toContain('Der Export konnte nicht erstellt werden');
  });

  it('deletes the account after confirmation and signs out locally', async () => {
    await render();
    await click('Konto löschen');
    expect(api.deleteAccount).not.toHaveBeenCalled();
    await click('Konto endgültig löschen');
    expect(api.deleteAccount).toHaveBeenCalled();
    // The Cognito user is deleted by the API; no hosted-UI logout round trip (ADR 024).
    expect(auth.signOutLocally).toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it('keeps the session when the deletion fails so it can be retried', async () => {
    await render();
    api.deleteAccount.mockRejectedValueOnce(new ApiError('unavailable', 503));
    await click('Konto löschen');
    await click('Konto endgültig löschen');
    expect(text()).toContain('Das Konto konnte nicht gelöscht werden');
    expect(auth.signOutLocally).not.toHaveBeenCalled();
    await click('Konto endgültig löschen');
    expect(api.deleteAccount).toHaveBeenCalledTimes(2);
    expect(auth.signOutLocally).toHaveBeenCalled();
  });

  it('explains that owned shared households must be transferred first', async () => {
    await render();
    api.deleteAccount.mockRejectedValueOnce(new ApiError('conflict', 409, 'owner_must_transfer_ownership'));
    await click('Konto löschen');
    await click('Konto endgültig löschen');
    expect(text()).toContain('Übertrage ihn zuerst');
    expect(auth.signOutLocally).not.toHaveBeenCalled();
  });
});

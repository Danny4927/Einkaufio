import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { HouseholdsApiService } from '../../core/api/households-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { NetworkStatusService } from '../../core/network/network-status.service';
import { InvitePage } from './invite-page';

const TOKEN = 'k'.repeat(43);
const KEY = 'einkaufio.pendingInvite';

describe('InvitePage', () => {
  let auth: { initialize: ReturnType<typeof vi.fn>; signIn: ReturnType<typeof vi.fn> };
  let api: { acceptInvite: ReturnType<typeof vi.fn> };
  let fixture: ComponentFixture<InvitePage>;
  let router: Router;

  async function render(signedIn: boolean, token: string | null = TOKEN) {
    sessionStorage.clear();
    if (token !== null) {
      sessionStorage.setItem(KEY, token);
    }
    auth = { initialize: vi.fn(async () => signedIn), signIn: vi.fn(async () => undefined) };
    api = { acceptInvite: vi.fn(async () => ({ id: 'h1', name: 'WG', role: 'MEMBER', version: 2 })) };
    TestBed.configureTestingModule({
      imports: [InvitePage],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: auth },
        { provide: HouseholdsApiService, useValue: api },
        { provide: NetworkStatusService, useValue: { online: signal(true) } },
      ],
    });
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    fixture = TestBed.createComponent(InvitePage);
    await fixture.whenStable();
  }

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const click = async (label: string) => {
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent?.trim() === label)?.click();
    await fixture.whenStable();
  };

  it('asks signed-out users to sign in and returns to /invite without the token', async () => {
    await render(false);
    expect(text()).toContain('Melde dich an');
    await click('Anmelden und fortfahren');
    expect(auth.signIn).toHaveBeenCalledWith('/invite');
    expect(sessionStorage.getItem(KEY)).toBe(TOKEN);
  });

  it('accepts after confirmation, clears the stored token and opens the household', async () => {
    await render(true);
    expect(api.acceptInvite).not.toHaveBeenCalled();
    await click('Einladung annehmen');
    expect(api.acceptInvite).toHaveBeenCalledWith(TOKEN);
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/haushalte', 'h1'], { replaceUrl: true });
  });

  it('shows the same message for every unavailable invitation', async () => {
    await render(true);
    api.acceptInvite.mockRejectedValueOnce(new ApiError('unexpected', 410, 'invitation_unavailable'));
    await click('Einladung annehmen');
    expect(text()).toContain('Einladung nicht mehr gültig');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('reports an existing membership', async () => {
    await render(true);
    api.acceptInvite.mockRejectedValueOnce(new ApiError('conflict', 409, 'already_member'));
    await click('Einladung annehmen');
    expect(text()).toContain('bereits Mitglied');
  });

  it('allows a retry after a transient failure', async () => {
    await render(true);
    api.acceptInvite.mockRejectedValueOnce(new ApiError('unavailable', 503));
    await click('Einladung annehmen');
    expect(text()).toContain('konnte nicht angenommen werden');
    await click('Einladung annehmen');
    expect(api.acceptInvite).toHaveBeenCalledTimes(2);
  });

  it('explains a missing token', async () => {
    await render(true, null);
    expect(text()).toContain('Kein Einladungslink');
    expect(auth.initialize).not.toHaveBeenCalled();
  });

  it('declining forgets the token', async () => {
    await render(true);
    await click('Ablehnen');
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(api.acceptInvite).not.toHaveBeenCalled();
  });
});

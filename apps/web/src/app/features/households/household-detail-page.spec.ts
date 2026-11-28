import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { Household } from '../../core/api/api.models';
import { HouseholdsApiService } from '../../core/api/households-api.service';
import { NetworkStatusService } from '../../core/network/network-status.service';
import { HouseholdDetailPage } from './household-detail-page';

const TOKEN = 'S'.repeat(43);
const owned: Household = {
  id: 'h1',
  name: 'WG',
  role: 'OWNER',
  version: 3,
  members: [
    { userId: 'anna', role: 'OWNER' },
    { userId: 'ben', role: 'MEMBER' },
  ],
};

describe('HouseholdDetailPage', () => {
  const online = signal(true);
  let api: Record<string, ReturnType<typeof vi.fn>>;
  let fixture: ComponentFixture<HouseholdDetailPage>;
  let router: Router;

  async function render(household: Household | ApiError) {
    online.set(true);
    api = {
      getHousehold: vi.fn(async () => {
        if (household instanceof ApiError) {
          throw household;
        }
        return household;
      }),
      listInvites: vi.fn(async () => [
        { inviteId: 'i1', createdBy: 'anna', expiresAt: '2026-12-05T10:00:00Z', maxUses: 5, usedCount: 1, status: 'ACTIVE' },
        { inviteId: 'i2', createdBy: 'anna', expiresAt: '2026-11-01T10:00:00Z', maxUses: 5, usedCount: 0, status: 'REVOKED' },
      ]),
      rename: vi.fn(async () => undefined),
      deleteHousehold: vi.fn(async () => undefined),
      leave: vi.fn(async () => undefined),
      removeMember: vi.fn(async () => undefined),
      transferOwnership: vi.fn(async () => undefined),
      createInvite: vi.fn(async () => ({ inviteId: 'i3', token: TOKEN, inviteUrl: `https://app.test/invite#token=${TOKEN}`, expiresAt: '2026-12-05T10:00:00Z', maxUses: 5 })),
      revokeInvite: vi.fn(async () => undefined),
      createList: vi.fn(async () => ({ id: 'l9', name: 'Einkauf', type: 'HOUSEHOLD', householdId: 'h1', version: 1 })),
    };
    TestBed.configureTestingModule({
      imports: [HouseholdDetailPage],
      providers: [
        provideRouter([]),
        { provide: HouseholdsApiService, useValue: api },
        { provide: NetworkStatusService, useValue: { online } },
      ],
    });
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(HouseholdDetailPage);
    fixture.componentRef.setInput('householdId', 'h1');
    await fixture.whenStable();
  }

  const element = () => fixture.nativeElement as HTMLElement;
  const text = () => element().textContent ?? '';
  const button = (label: string) => {
    const found = [...element().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === label);
    if (found === undefined) {
      throw new Error(`button ${label} missing`);
    }
    return found;
  };
  const click = async (label: string) => {
    button(label).click();
    await fixture.whenStable();
  };

  it('shows members and invitations to the owner', async () => {
    await render(owned);
    expect(text()).toContain('Mitglieder (2)');
    expect(text()).toContain('ben');
    expect(text()).toContain('Gültig · 1 von 5 genutzt');
    expect(text()).toContain('Widerrufen');
    expect(api['listInvites']).toHaveBeenCalledWith('h1');
  });

  it('hides owner actions from members and lets them leave after confirmation', async () => {
    await render({ ...owned, role: 'MEMBER' });
    expect(text()).not.toContain('Einladungen');
    expect(api['listInvites']).not.toHaveBeenCalled();
    await click('Haushalt verlassen');
    expect(api['leave']).not.toHaveBeenCalled();
    await click('Jetzt verlassen');
    expect(api['leave']).toHaveBeenCalledWith('h1');
    expect(router.navigate).toHaveBeenCalledWith(['/haushalte']);
  });

  it('shows a created invitation link once and copies it', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await render(owned);
    await click('Einladungslink erstellen');
    const input = element().querySelector<HTMLInputElement>('.invite-link input');
    expect(input?.value).toBe(`https://app.test/invite#token=${TOKEN}`);
    await click('Link kopieren');
    expect(writeText).toHaveBeenCalledWith(`https://app.test/invite#token=${TOKEN}`);
    expect(text()).toContain('Link wurde kopiert.');
    await click('Link ausblenden');
    expect(text()).not.toContain(TOKEN);
  });

  it('revokes an active invitation', async () => {
    await render(owned);
    await click('Widerrufen');
    expect(api['revokeInvite']).toHaveBeenCalledWith('h1', 'i1');
  });

  it('removes a member and transfers ownership with the household version', async () => {
    await render(owned);
    await click('Entfernen');
    await click('Mitglied entfernen');
    expect(api['removeMember']).toHaveBeenCalledWith('h1', 'ben', 3);
    await click('Besitz übertragen');
    await click('Jetzt übertragen');
    expect(api['transferOwnership']).toHaveBeenCalledWith('h1', 'ben', 3);
  });

  it('reloads and explains a version conflict', async () => {
    await render(owned);
    api['deleteHousehold'].mockRejectedValueOnce(new ApiError('conflict', 409, 'version_conflict'));
    await click('Haushalt löschen');
    await click('Endgültig löschen');
    expect(api['deleteHousehold']).toHaveBeenCalledWith('h1', 3);
    expect(text()).toContain('zwischenzeitlich geändert');
    expect(api['getHousehold']).toHaveBeenCalledTimes(2);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('renames and creates a household list', async () => {
    await render(owned);
    const rename = element().querySelector<HTMLFormElement>('form[aria-label="Haushalt umbenennen"]');
    const nameInput = rename?.querySelector<HTMLInputElement>('input');
    if (rename === null || rename === undefined || nameInput === null || nameInput === undefined) {
      throw new Error('rename form missing');
    }
    nameInput.value = ' Neue WG ';
    rename.dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
    await fixture.whenStable();
    expect(api['rename']).toHaveBeenCalledWith('h1', 3, 'Neue WG');

    const listForm = element().querySelector<HTMLFormElement>('form[aria-label="Neue Haushaltsliste anlegen"]');
    const listInput = listForm?.querySelector<HTMLInputElement>('input');
    if (listForm === null || listForm === undefined || listInput === null || listInput === undefined) {
      throw new Error('list form missing');
    }
    listInput.value = 'Einkauf';
    listForm.dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
    await fixture.whenStable();
    expect(api['createList']).toHaveBeenCalledWith('h1', 'Einkauf');
    expect(router.navigate).toHaveBeenCalledWith(['/listen', 'l9']);
  });

  it('disables mutations while offline', async () => {
    await render(owned);
    online.set(false);
    await fixture.whenStable();
    expect(button('Einladungslink erstellen').disabled).toBe(true);
    expect(button('Haushalt löschen').disabled).toBe(true);
    expect(button('Liste anlegen').disabled).toBe(true);
  });

  it('does not reveal whether a foreign household exists', async () => {
    await render(new ApiError('not-found', 404));
    expect(text()).toContain('Haushalt nicht gefunden');
  });
});

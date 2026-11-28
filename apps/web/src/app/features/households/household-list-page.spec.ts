import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { HouseholdsApiService } from '../../core/api/households-api.service';
import { NetworkStatusService } from '../../core/network/network-status.service';
import { HouseholdListPage } from './household-list-page';

describe('HouseholdListPage', () => {
  let api: { listHouseholds: ReturnType<typeof vi.fn>; createHousehold: ReturnType<typeof vi.fn> };
  let fixture: ComponentFixture<HouseholdListPage>;
  let router: Router;

  async function render() {
    api = {
      listHouseholds: vi.fn(async () => [{ id: 'h1', name: 'WG', role: 'MEMBER', version: 1 }]),
      createHousehold: vi.fn(async () => ({ id: 'h2', name: 'Familie', role: 'OWNER', version: 1 })),
    };
    TestBed.configureTestingModule({
      imports: [HouseholdListPage],
      providers: [provideRouter([]), { provide: HouseholdsApiService, useValue: api }, { provide: NetworkStatusService, useValue: { online: signal(true) } }],
    });
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(HouseholdListPage);
    await fixture.whenStable();
  }

  const element = () => fixture.nativeElement as HTMLElement;

  async function submit(name: string) {
    const input = element().querySelector<HTMLInputElement>('input[name="name"]');
    if (input === null) {
      throw new Error('input missing');
    }
    input.value = name;
    element().querySelector('form')?.dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
    await fixture.whenStable();
  }

  it('lists households with the caller role', async () => {
    await render();
    expect(element().querySelector('a.card-link')?.getAttribute('href')).toBe('/haushalte/h1');
    expect(element().textContent).toContain('Mitglied');
  });

  it('creates a household and opens it', async () => {
    await render();
    await submit(' Familie ');
    expect(api.createHousehold).toHaveBeenCalledWith('Familie');
    expect(router.navigate).toHaveBeenCalledWith(['/haushalte', 'h2']);
  });

  it('explains the household limit', async () => {
    await render();
    api.createHousehold.mockRejectedValueOnce(new ApiError('conflict', 409, 'household_limit_reached'));
    await submit('Sechs');
    expect(element().textContent).toContain('höchstens 5 Haushalten');
  });

  it('validates the name', async () => {
    await render();
    await submit('x'.repeat(81));
    expect(api.createHousehold).not.toHaveBeenCalled();
  });
});

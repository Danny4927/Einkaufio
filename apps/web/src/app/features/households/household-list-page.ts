import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { toApiError } from '../../core/api/api-error';
import { HOUSEHOLD_NAME_MAX_LENGTH, HouseholdSummary } from '../../core/api/api.models';
import { HouseholdsApiService } from '../../core/api/households-api.service';
import { NetworkStatusService } from '../../core/network/network-status.service';
import { householdFailureText, roleLabel } from './household-errors';

type PageState = 'loading' | 'ready' | 'error';

@Component({
  selector: 'einkaufio-household-list-page',
  imports: [RouterLink],
  templateUrl: './household-list-page.html',
  styleUrl: './households.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HouseholdListPage {
  private readonly api = inject(HouseholdsApiService);
  private readonly router = inject(Router);
  protected readonly online = inject(NetworkStatusService).online;

  protected readonly maxNameLength = HOUSEHOLD_NAME_MAX_LENGTH;
  protected readonly roleLabel = roleLabel;
  protected readonly state = signal<PageState>('loading');
  protected readonly households = signal<readonly HouseholdSummary[]>([]);
  protected readonly creating = signal(false);
  protected readonly createError = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      this.households.set(await this.api.listHouseholds());
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  protected async create(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    if (this.creating()) {
      return;
    }
    const name = String(new FormData(form).get('name') ?? '').trim();
    if (name.length === 0 || name.length > HOUSEHOLD_NAME_MAX_LENGTH) {
      this.createError.set(`Bitte gib einen Namen mit 1 bis ${HOUSEHOLD_NAME_MAX_LENGTH} Zeichen ein.`);
      return;
    }
    this.creating.set(true);
    this.createError.set(null);
    try {
      const household = await this.api.createHousehold(name);
      form.reset();
      await this.router.navigate(['/haushalte', household.id]);
    } catch (error) {
      this.createError.set(householdFailureText(toApiError(error)));
    } finally {
      this.creating.set(false);
    }
  }
}

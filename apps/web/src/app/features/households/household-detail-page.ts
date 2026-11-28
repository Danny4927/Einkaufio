import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { toApiError } from '../../core/api/api-error';
import {
  CreatedInvite,
  Household,
  HOUSEHOLD_NAME_MAX_LENGTH,
  HouseholdMember,
  Invite,
  InviteStatus,
  LIST_NAME_MAX_LENGTH,
} from '../../core/api/api.models';
import { HouseholdsApiService } from '../../core/api/households-api.service';
import { NetworkStatusService } from '../../core/network/network-status.service';
import { householdFailureText, roleLabel } from './household-errors';

type PageState = 'loading' | 'ready' | 'not-found' | 'error';

/** Two-step confirmation for destructive actions; the key names the action and its target. */
type PendingConfirmation =
  | { readonly kind: 'delete' }
  | { readonly kind: 'leave' }
  | { readonly kind: 'remove'; readonly userId: string }
  | { readonly kind: 'transfer'; readonly userId: string };

const STATUS_LABELS: Record<InviteStatus, string> = {
  ACTIVE: 'Gültig',
  REVOKED: 'Widerrufen',
  EXPIRED: 'Abgelaufen',
  USED_UP: 'Aufgebraucht',
};

@Component({
  selector: 'einkaufio-household-detail-page',
  imports: [RouterLink],
  templateUrl: './household-detail-page.html',
  styleUrl: './households.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HouseholdDetailPage {
  private readonly api = inject(HouseholdsApiService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  protected readonly online = inject(NetworkStatusService).online;

  readonly householdId = input.required<string>();

  protected readonly maxHouseholdName = HOUSEHOLD_NAME_MAX_LENGTH;
  protected readonly maxListName = LIST_NAME_MAX_LENGTH;
  protected readonly roleLabel = roleLabel;
  protected readonly state = signal<PageState>('loading');
  protected readonly household = signal<Household | null>(null);
  protected readonly invites = signal<readonly Invite[]>([]);
  protected readonly invitesFailed = signal(false);
  /** Shown once after creation and never persisted; gone when the page is left. */
  protected readonly createdInvite = signal<CreatedInvite | null>(null);
  protected readonly copied = signal<'idle' | 'copied' | 'failed'>('idle');
  protected readonly confirmation = signal<PendingConfirmation | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly isOwner = computed(() => this.household()?.role === 'OWNER');
  protected readonly canMutate = computed(() => this.online() && !this.busy());

  constructor() {
    effect(() => {
      const id = this.householdId();
      untracked(() => void this.load(id));
    });
  }

  protected statusLabel(status: InviteStatus): string {
    return STATUS_LABELS[status];
  }

  protected formatDate(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  protected isConfirming(kind: PendingConfirmation['kind'], member?: HouseholdMember): boolean {
    const pending = this.confirmation();
    if (pending === null || pending.kind !== kind) {
      return false;
    }
    return !('userId' in pending) || pending.userId === member?.userId;
  }

  protected ask(confirmation: PendingConfirmation): void {
    this.error.set(null);
    this.confirmation.set(confirmation);
  }

  protected cancel(): void {
    this.confirmation.set(null);
  }

  protected retry(): void {
    void this.load(this.householdId());
  }

  protected async rename(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    const household = this.household();
    const name = String(new FormData(form).get('name') ?? '').trim();
    if (household === null) {
      return;
    }
    if (name.length === 0 || name.length > HOUSEHOLD_NAME_MAX_LENGTH) {
      this.error.set(`Bitte gib einen Namen mit 1 bis ${HOUSEHOLD_NAME_MAX_LENGTH} Zeichen ein.`);
      return;
    }
    await this.run(async () => {
      await this.api.rename(household.id, household.version, name);
      this.notice.set('Der Haushalt wurde umbenannt.');
    });
  }

  protected async createList(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    const household = this.household();
    const name = String(new FormData(form).get('listName') ?? '').trim();
    if (household === null) {
      return;
    }
    if (name.length === 0 || name.length > LIST_NAME_MAX_LENGTH) {
      this.error.set(`Bitte gib einen Listennamen mit 1 bis ${LIST_NAME_MAX_LENGTH} Zeichen ein.`);
      return;
    }
    await this.run(async () => {
      const list = await this.api.createList(household.id, name);
      await this.router.navigate(['/listen', list.id]);
    }, false);
  }

  protected async confirm(): Promise<void> {
    const household = this.household();
    const pending = this.confirmation();
    if (household === null || pending === null) {
      return;
    }
    switch (pending.kind) {
      case 'delete':
        return this.run(async () => {
          await this.api.deleteHousehold(household.id, household.version);
          await this.router.navigate(['/haushalte']);
        }, false);
      case 'leave':
        return this.run(async () => {
          await this.api.leave(household.id);
          await this.router.navigate(['/haushalte']);
        }, false);
      case 'remove':
        return this.run(async () => {
          await this.api.removeMember(household.id, pending.userId, household.version);
          this.notice.set('Das Mitglied wurde entfernt.');
        });
      case 'transfer':
        return this.run(async () => {
          await this.api.transferOwnership(household.id, pending.userId, household.version);
          this.createdInvite.set(null);
          this.notice.set('Der Haushalt wurde übertragen. Du bist jetzt Mitglied.');
        });
    }
  }

  protected async createInvite(): Promise<void> {
    const household = this.household();
    if (household === null) {
      return;
    }
    await this.run(async () => {
      this.copied.set('idle');
      this.createdInvite.set(await this.api.createInvite(household.id));
      await this.loadInvites(household.id);
    }, false);
  }

  protected async revokeInvite(invite: Invite): Promise<void> {
    const household = this.household();
    if (household === null) {
      return;
    }
    await this.run(async () => {
      await this.api.revokeInvite(household.id, invite.inviteId);
      if (this.createdInvite()?.inviteId === invite.inviteId) {
        this.createdInvite.set(null);
      }
      await this.loadInvites(household.id);
    }, false);
  }

  protected async copyInvite(): Promise<void> {
    const invite = this.createdInvite();
    const clipboard = this.document.defaultView?.navigator.clipboard;
    if (invite === null) {
      return;
    }
    try {
      if (clipboard === undefined) {
        throw new Error('clipboard unavailable');
      }
      await clipboard.writeText(invite.inviteUrl);
      this.copied.set('copied');
    } catch {
      this.copied.set('failed');
    }
  }

  protected hideInvite(): void {
    this.createdInvite.set(null);
    this.copied.set('idle');
  }

  /** Runs a mutation; afterwards (and after a failure such as a version conflict) reloads. */
  private async run(action: () => Promise<void>, reload = true): Promise<void> {
    if (!this.canMutate()) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    let failed = false;
    try {
      await action();
    } catch (error) {
      failed = true;
      this.error.set(householdFailureText(toApiError(error)));
    } finally {
      // Also after a failure: a stale confirmation must be given again on the refreshed state.
      this.confirmation.set(null);
      this.busy.set(false);
    }
    if (reload || failed) {
      await this.load(this.householdId(), false);
    }
  }

  private async load(id: string, showSpinner = true): Promise<void> {
    if (showSpinner) {
      this.state.set('loading');
    }
    try {
      const household = await this.api.getHousehold(id);
      this.household.set(household);
      this.state.set('ready');
      if (household.role === 'OWNER') {
        await this.loadInvites(id);
      } else {
        this.invites.set([]);
      }
    } catch (error) {
      const apiError = toApiError(error);
      this.state.set(apiError.kind === 'not-found' ? 'not-found' : 'error');
    }
  }

  private async loadInvites(id: string): Promise<void> {
    try {
      this.invites.set(await this.api.listInvites(id));
      this.invitesFailed.set(false);
    } catch {
      this.invitesFailed.set(true);
    }
  }
}

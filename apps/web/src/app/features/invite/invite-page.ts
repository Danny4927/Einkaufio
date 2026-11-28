import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { toApiError } from '../../core/api/api-error';
import { HouseholdsApiService } from '../../core/api/households-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { clearPendingInvite, INVITE_PATH, peekPendingInvite } from '../../core/invite/pending-invite';
import { NetworkStatusService } from '../../core/network/network-status.service';

type InviteState = 'checking' | 'missing' | 'sign-in' | 'ready' | 'accepting' | 'unavailable' | 'already-member' | 'failed';

/**
 * Target of `/invite#token=…`. The fragment was already moved to sessionStorage and removed
 * from the address bar before Angular started (captureInviteFragment); this page asks for
 * sign-in if needed and accepts only after an explicit confirmation.
 */
@Component({
  selector: 'einkaufio-invite-page',
  imports: [RouterLink],
  templateUrl: './invite-page.html',
  styleUrl: './invite-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvitePage {
  private readonly auth = inject(AuthService);
  private readonly api = inject(HouseholdsApiService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  protected readonly online = inject(NetworkStatusService).online;

  protected readonly state = signal<InviteState>('checking');
  protected readonly failure = signal<string | null>(null);
  /** Kept in memory only after the stored copy was cleared, so a transient failure can be retried. */
  private token: string | null = peekPendingInvite(this.document);

  constructor() {
    void this.start();
  }

  protected signIn(): void {
    void this.auth.signIn(INVITE_PATH);
  }

  protected async accept(): Promise<void> {
    const token = this.token;
    if (token === null || this.state() === 'accepting' || !this.online()) {
      return;
    }
    this.state.set('accepting');
    this.failure.set(null);
    clearPendingInvite(this.document);
    try {
      const household = await this.api.acceptInvite(token);
      this.token = null;
      await this.router.navigate(['/haushalte', household.id], { replaceUrl: true });
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'already_member') {
        this.token = null;
        this.state.set('already-member');
      } else if (apiError.status === 410) {
        this.token = null;
        this.state.set('unavailable');
      } else {
        this.failure.set(failureText(apiError.code, apiError.kind));
        this.state.set('failed');
      }
    }
  }

  protected decline(): void {
    clearPendingInvite(this.document);
    this.token = null;
    void this.router.navigateByUrl('/');
  }

  private async start(): Promise<void> {
    if (this.token === null) {
      this.state.set('missing');
      return;
    }
    const signedIn = await this.auth.initialize();
    this.state.set(signedIn ? 'ready' : 'sign-in');
  }
}

function failureText(code: string | null, kind: string): string {
  if (code === 'household_limit_reached') {
    return 'Du gehörst bereits 5 Haushalten an. Verlasse zuerst einen Haushalt.';
  }
  if (code === 'member_limit_reached') {
    return 'Dieser Haushalt hat bereits die maximale Anzahl an Mitgliedern.';
  }
  if (kind === 'rate-limited') {
    return 'Zu viele Anfragen. Bitte warte einen Moment.';
  }
  if (kind === 'network') {
    return 'Keine Verbindung. Bitte versuche es erneut, sobald du online bist.';
  }
  return 'Die Einladung konnte nicht angenommen werden. Bitte versuche es erneut.';
}

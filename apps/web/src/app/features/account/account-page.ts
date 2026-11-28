import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toApiError } from '../../core/api/api-error';
import { AccountApiService } from '../../core/api/account-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { NetworkStatusService } from '../../core/network/network-status.service';

type DeleteState = 'idle' | 'confirming' | 'deleting' | 'must-transfer' | 'failed';

export const EXPORT_FILE_NAME = 'einkaufio-datenexport.json';

/** GDPR self-service: data export download and account deletion (ADR 018, roadmap D2). */
@Component({
  selector: 'einkaufio-account-page',
  imports: [RouterLink],
  templateUrl: './account-page.html',
  styleUrl: './account-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountPage {
  private readonly api = inject(AccountApiService);
  private readonly auth = inject(AuthService);
  private readonly document = inject(DOCUMENT);
  protected readonly online = inject(NetworkStatusService).online;

  protected readonly exporting = signal(false);
  protected readonly exportError = signal<string | null>(null);
  protected readonly exportDone = signal(false);
  protected readonly deleteState = signal<DeleteState>('idle');

  protected async exportData(): Promise<void> {
    if (this.exporting()) {
      return;
    }
    this.exporting.set(true);
    this.exportError.set(null);
    this.exportDone.set(false);
    try {
      this.download(await this.api.exportData());
      this.exportDone.set(true);
    } catch (error) {
      this.exportError.set(
        toApiError(error).kind === 'rate-limited'
          ? 'Zu viele Anfragen. Bitte warte einen Moment.'
          : 'Der Export konnte nicht erstellt werden. Bitte versuche es erneut.',
      );
    } finally {
      this.exporting.set(false);
    }
  }

  protected askDelete(): void {
    this.deleteState.set('confirming');
  }

  protected cancelDelete(): void {
    this.deleteState.set('idle');
  }

  protected async deleteAccount(): Promise<void> {
    if (this.deleteState() === 'deleting' || !this.online()) {
      return;
    }
    this.deleteState.set('deleting');
    try {
      await this.api.deleteAccount();
      // The Cognito user is gone with the account (ADR 024); only the local session remains.
      await this.auth.signOutLocally();
    } catch (error) {
      const apiError = toApiError(error);
      this.deleteState.set(apiError.code === 'owner_must_transfer_ownership' ? 'must-transfer' : 'failed');
    }
  }

  private download(blob: Blob): void {
    const window = this.document.defaultView;
    if (window === null) {
      throw new Error('no window');
    }
    const url = window.URL.createObjectURL(blob);
    try {
      const anchor = this.document.createElement('a');
      anchor.href = url;
      anchor.download = EXPORT_FILE_NAME;
      anchor.rel = 'noopener';
      this.document.body.append(anchor);
      anchor.click();
      anchor.remove();
    } finally {
      window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
    }
  }
}

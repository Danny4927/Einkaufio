import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import { RUNTIME_CONFIG } from '../config/runtime-config';
import { toApiError } from './api-error';

/** GDPR routes of the caller's own account (ADR 018). */
@Injectable({ providedIn: 'root' })
export class AccountApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${inject(RUNTIME_CONFIG).apiBaseUrl}/api/me`;

  /** The export document as a downloadable JSON blob. */
  exportData(): Promise<Blob> {
    return this.send(this.http.get(`${this.baseUrl}/export`, { responseType: 'blob' }));
  }

  /** Rejects with `conflict` / `owner_must_transfer_ownership` while the caller owns a shared household. */
  deleteAccount(): Promise<void> {
    return this.send(this.http.delete<void>(this.baseUrl));
  }

  private async send<T>(request: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(request, { defaultValue: undefined as T });
    } catch (error) {
      throw toApiError(error);
    }
  }
}

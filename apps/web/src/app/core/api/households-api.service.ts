import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom, map, Observable } from 'rxjs';
import { RUNTIME_CONFIG } from '../config/runtime-config';
import { toApiError } from './api-error';
import {
  CreatedInvite,
  CreateInviteOptions,
  Household,
  HouseholdSummary,
  Invite,
  ShoppingListSummary,
} from './api.models';

/**
 * Typed client for household, membership and invitation routes (ADR 015/018). Every method
 * rejects with an {@link ApiError}. Invitation tokens travel only in JSON bodies.
 */
@Injectable({ providedIn: 'root' })
export class HouseholdsApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${inject(RUNTIME_CONFIG).apiBaseUrl}/api`;

  listHouseholds(): Promise<readonly HouseholdSummary[]> {
    return this.send(
      this.http.get<{ items: HouseholdSummary[] }>(`${this.baseUrl}/households`).pipe(map((page) => page.items)),
    );
  }

  createHousehold(name: string): Promise<HouseholdSummary> {
    return this.send(this.http.post<HouseholdSummary>(`${this.baseUrl}/households`, { name }));
  }

  getHousehold(householdId: string): Promise<Household> {
    return this.send(this.http.get<Household>(this.householdUrl(householdId)));
  }

  rename(householdId: string, expectedVersion: number, name: string): Promise<HouseholdSummary> {
    return this.send(this.http.patch<HouseholdSummary>(this.householdUrl(householdId), { name, expectedVersion }));
  }

  deleteHousehold(householdId: string, expectedVersion: number): Promise<void> {
    const params = new HttpParams().set('expectedVersion', expectedVersion);
    return this.send(this.http.delete<void>(this.householdUrl(householdId), { params }));
  }

  createList(householdId: string, name: string): Promise<ShoppingListSummary> {
    return this.send(this.http.post<ShoppingListSummary>(`${this.householdUrl(householdId)}/lists`, { name }));
  }

  removeMember(householdId: string, userId: string, expectedVersion: number): Promise<HouseholdSummary> {
    const params = new HttpParams().set('expectedVersion', expectedVersion);
    const url = `${this.householdUrl(householdId)}/members/${encodeURIComponent(userId)}`;
    return this.send(this.http.delete<HouseholdSummary>(url, { params }));
  }

  leave(householdId: string): Promise<void> {
    return this.send(this.http.post<void>(`${this.householdUrl(householdId)}/leave`, null));
  }

  transferOwnership(householdId: string, newOwnerId: string, expectedVersion: number): Promise<HouseholdSummary> {
    return this.send(
      this.http.post<HouseholdSummary>(`${this.householdUrl(householdId)}/transfer-ownership`, { newOwnerId, expectedVersion }),
    );
  }

  listInvites(householdId: string): Promise<readonly Invite[]> {
    return this.send(
      this.http.get<{ items: Invite[] }>(`${this.householdUrl(householdId)}/invites`).pipe(map((page) => page.items)),
    );
  }

  createInvite(householdId: string, options: CreateInviteOptions = {}): Promise<CreatedInvite> {
    return this.send(this.http.post<CreatedInvite>(`${this.householdUrl(householdId)}/invites`, options));
  }

  revokeInvite(householdId: string, inviteId: string): Promise<void> {
    return this.send(this.http.delete<void>(`${this.householdUrl(householdId)}/invites/${encodeURIComponent(inviteId)}`));
  }

  /** The token goes in the body only, never in a path or query string (ADR 018). */
  acceptInvite(token: string): Promise<HouseholdSummary> {
    return this.send(this.http.post<HouseholdSummary>(`${this.baseUrl}/invites/accept`, { token }));
  }

  private householdUrl(householdId: string): string {
    return `${this.baseUrl}/households/${encodeURIComponent(householdId)}`;
  }

  private async send<T>(request: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(request, { defaultValue: undefined as T });
    } catch (error) {
      throw toApiError(error);
    }
  }
}

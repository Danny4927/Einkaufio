/** Transport types mirroring contracts/openapi/openapi.yaml (v1.0.0). */

export type ListType = 'PERSONAL' | 'HOUSEHOLD';

export interface ShoppingListSummary {
  readonly id: string;
  readonly name: string;
  readonly type: ListType;
  /** Present exactly for household lists. */
  readonly householdId?: string;
  readonly version: number;
}

export interface ListPage {
  readonly items: readonly ShoppingListSummary[];
  readonly nextCursor?: string;
}

export interface ShoppingItem {
  readonly id: string;
  readonly name: string;
  readonly quantity?: string;
  readonly unit?: string;
  readonly note?: string;
  readonly checked: boolean;
  readonly position: number;
  readonly itemVersion: number;
}

/** Editable item details; a missing optional field clears the stored value (full replacement). */
export interface ItemDetails {
  readonly name: string;
  readonly quantity?: string;
  readonly unit?: string;
  readonly note?: string;
}

export interface ItemMutationResult {
  readonly item: ShoppingItem;
  readonly listVersion: number;
}

export interface ListVersionResult {
  readonly listVersion: number;
}

export interface ReorderResult {
  readonly items: readonly ShoppingItem[];
  readonly listVersion: number;
}

export interface SyncSnapshot {
  readonly kind: 'snapshot';
  readonly version: number;
  readonly list: ShoppingListSummary;
  readonly items: readonly ShoppingItem[];
}

export interface SyncChanges {
  readonly kind: 'changes';
  readonly version: number;
  readonly since: number;
  readonly list: ShoppingListSummary;
  readonly changed: readonly ShoppingItem[];
  readonly removed: readonly string[];
}

export type SyncResponse = SyncSnapshot | SyncChanges;

export const LIST_NAME_MAX_LENGTH = 120;
export const ITEM_NAME_MAX_LENGTH = 120;
export const ITEM_QUANTITY_MAX_LENGTH = 40;
export const ITEM_UNIT_MAX_LENGTH = 40;
export const ITEM_NOTE_MAX_LENGTH = 500;

export type HouseholdRole = 'OWNER' | 'MEMBER';

export interface HouseholdSummary {
  readonly id: string;
  readonly name: string;
  /** The caller's role. */
  readonly role: HouseholdRole;
  readonly version: number;
}

export interface HouseholdMember {
  readonly userId: string;
  readonly role: HouseholdRole;
}

export interface Household extends HouseholdSummary {
  readonly members: readonly HouseholdMember[];
}

export type InviteStatus = 'ACTIVE' | 'REVOKED' | 'EXPIRED' | 'USED_UP';

export interface Invite {
  readonly inviteId: string;
  readonly createdBy: string;
  readonly expiresAt: string;
  readonly maxUses: number;
  readonly usedCount: number;
  readonly status: InviteStatus;
}

/** Returned once on creation; `token` and `inviteUrl` are secrets and must never be stored or logged. */
export interface CreatedInvite {
  readonly inviteId: string;
  readonly token: string;
  readonly inviteUrl: string;
  readonly expiresAt: string;
  readonly maxUses: number;
}

export interface CreateInviteOptions {
  readonly maxUses?: number;
  readonly expiresInDays?: number;
}

export const HOUSEHOLD_NAME_MAX_LENGTH = 80;

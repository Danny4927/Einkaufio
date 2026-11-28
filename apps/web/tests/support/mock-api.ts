import type { Page, Route } from '@playwright/test';
import { APP_ORIGIN } from './mock-idp';

export const API_ORIGIN = 'https://api.einkaufio.test';

export interface MockItem {
  id: string;
  name: string;
  quantity?: string;
  unit?: string;
  note?: string;
  checked: boolean;
  position: number;
  itemVersion: number;
}

interface MockList {
  id: string;
  name: string;
  type: 'PERSONAL' | 'HOUSEHOLD';
  householdId?: string;
  version: number;
  items: Map<string, { item: MockItem; changedAt: number }>;
  removed: Map<string, number>;
}

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly search: URLSearchParams;
  readonly authorization: string | null;
}

export const CURRENT_USER = 'e2e-user-anna';
export const INVITE_TOKEN_PREFIX = 'e2eInviteToken';

interface MockHousehold {
  id: string;
  name: string;
  version: number;
  members: { userId: string; role: 'OWNER' | 'MEMBER' }[];
}

interface MockInvite {
  inviteId: string;
  householdId: string;
  token: string;
  createdBy: string;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED' | 'USED_UP';
}

interface Failure {
  readonly method: string;
  readonly pathSuffix: string;
  readonly status: number;
}

const CORS = {
  'access-control-allow-origin': APP_ORIGIN,
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
};

/**
 * In-memory API following contracts/openapi/openapi.yaml for list, item, sync, household,
 * invitation and account routes,
 * including optimistic-concurrency 409s and `sync?since=` change sets.
 */
export class MockApi {
  readonly requests: RecordedRequest[] = [];
  private readonly lists = new Map<string, MockList>();
  private readonly failures: Failure[] = [];
  private nextList = 1;
  private nextItem = 1;
  private nextHousehold = 1;
  readonly households = new Map<string, MockHousehold>();
  readonly invites: MockInvite[] = [];
  /** When true, `DELETE /api/me` answers 409 owner_must_transfer_ownership. */
  ownsSharedHousehold = false;
  accountDeleted = false;

  constructor(private readonly accessToken: string) {}

  async install(page: Page): Promise<void> {
    await page.route(`${API_ORIGIN}/**`, (route) => this.handle(route));
  }

  /** Seeds a list as if created earlier; items are created in order. */
  seedList(name: string, items: (string | Partial<MockItem>)[] = [], type: MockList['type'] = 'PERSONAL'): string {
    const id = `00000000-0000-4000-8000-${String(this.nextList++).padStart(12, '0')}`;
    const list: MockList = {
      id,
      name,
      type,
      ...(type === 'HOUSEHOLD' ? { householdId: '10000000-0000-4000-8000-000000000001' } : {}),
      version: 1,
      items: new Map(),
      removed: new Map(),
    };
    this.lists.set(id, list);
    for (const entry of items) {
      this.otherClientAdds(id, typeof entry === 'string' ? { name: entry } : entry);
    }
    return id;
  }

  /** Seeds a household; the signed-in user has `role`, `others` are further members. */
  seedHousehold(name: string, role: 'OWNER' | 'MEMBER' = 'OWNER', others: string[] = []): string {
    const id = `10000000-0000-4000-8000-${String(this.nextHousehold++).padStart(12, '0')}`;
    const owner = role === 'OWNER' ? CURRENT_USER : (others[0] ?? 'e2e-user-owner');
    const userIds = [...new Set([CURRENT_USER, owner, ...others])];
    const members = userIds.map((userId) => ({ userId, role: userId === owner ? ('OWNER' as const) : ('MEMBER' as const) }));
    this.households.set(id, { id, name, version: 1, members });
    return id;
  }

  /** Seeds an invitation created by another member and returns its raw token. */
  seedInvite(householdId: string, status: MockInvite['status'] = 'ACTIVE'): string {
    const token = `${INVITE_TOKEN_PREFIX}${String(this.invites.length).padStart(4, '0')}${'x'.repeat(30)}`;
    this.invites.push({
      inviteId: `20000000-0000-4000-8000-${String(this.invites.length + 1).padStart(12, '0')}`,
      householdId,
      token,
      createdBy: 'e2e-user-owner',
      expiresAt: '2030-01-08T12:00:00Z',
      maxUses: 5,
      usedCount: 0,
      status,
    });
    return token;
  }

  otherClientAdds(listId: string, details: Partial<MockItem>): MockItem {
    const list = this.require(listId);
    list.version += 1;
    const item: MockItem = {
      id: `item-${this.nextItem++}`,
      name: details.name ?? 'Artikel',
      ...(details.quantity ? { quantity: details.quantity } : {}),
      ...(details.unit ? { unit: details.unit } : {}),
      ...(details.note ? { note: details.note } : {}),
      checked: details.checked ?? false,
      position: list.items.size,
      itemVersion: 1,
    };
    list.items.set(item.id, { item, changedAt: list.version });
    return item;
  }

  otherClientChecks(listId: string, itemId: string): void {
    const list = this.require(listId);
    const stored = list.items.get(itemId);
    if (!stored) {
      throw new Error(`unknown item ${itemId}`);
    }
    list.version += 1;
    list.items.set(itemId, { item: { ...stored.item, checked: !stored.item.checked, itemVersion: stored.item.itemVersion + 1 }, changedAt: list.version });
  }

  /** The next request with this method whose path ends with `pathSuffix` fails with `status`. */
  failNext(method: string, pathSuffix: string, status: number): void {
    this.failures.push({ method, pathSuffix, status });
  }

  items(listId: string): MockItem[] {
    return [...this.require(listId).items.values()].map((stored) => stored.item).sort((a, b) => a.position - b.position);
  }

  listNames(): string[] {
    return [...this.lists.values()].map((list) => list.name);
  }

  syncRequests(listId: string): RecordedRequest[] {
    return this.requests.filter((request) => request.method === 'GET' && request.path === `/api/lists/${listId}/sync`);
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS });
    }
    const authorization = request.headers()['authorization'] ?? null;
    this.requests.push({ method: request.method(), path: url.pathname, search: url.searchParams, authorization });
    if (authorization !== `Bearer ${this.accessToken}`) {
      return this.error(route, 401, 'unauthorized');
    }
    const failureIndex = this.failures.findIndex((f) => f.method === request.method() && url.pathname.endsWith(f.pathSuffix));
    if (failureIndex !== -1) {
      const [failure] = this.failures.splice(failureIndex, 1);
      return this.error(route, failure.status, 'injected_failure');
    }
    const body = request.postDataJSON() as Record<string, unknown> | null;
    const segments = url.pathname.split('/').filter(Boolean);
    const [, resource, listId, sub, itemId] = segments;
    if (segments[0] === 'api' && resource !== 'lists') {
      return this.handleOther(route, request.method(), segments.slice(1), url, body);
    }
    if (segments[0] !== 'api' || resource !== 'lists') {
      return this.error(route, 404, 'not_found');
    }
    if (listId === undefined) {
      if (request.method() === 'GET') {
        return route.fulfill({ headers: CORS, json: { items: [...this.lists.values()].map(summary) } });
      }
      if (request.method() === 'POST') {
        const name = String(body?.['name'] ?? '').trim();
        if (name.length === 0 || name.length > 120) {
          return this.error(route, 400, 'invalid_input');
        }
        const id = this.seedList(name);
        return route.fulfill({ status: 201, headers: CORS, json: summary(this.require(id)) });
      }
    }
    const list = listId === undefined ? undefined : this.lists.get(listId);
    if (list === undefined) {
      return this.error(route, 404, 'not_found');
    }
    if (sub === 'sync' && request.method() === 'GET') {
      return route.fulfill({ headers: CORS, json: this.sync(list, url.searchParams.get('since')) });
    }
    if (sub === 'items' && itemId === undefined && request.method() === 'POST') {
      if (body?.['expectedListVersion'] !== list.version) {
        return this.error(route, 409, 'version_conflict');
      }
      const item = this.otherClientAdds(list.id, body as Partial<MockItem>);
      return route.fulfill({ status: 201, headers: CORS, json: { item, listVersion: list.version } });
    }
    if (sub === 'items' && itemId !== undefined) {
      const stored = list.items.get(itemId);
      if (stored === undefined) {
        return this.error(route, 404, 'not_found');
      }
      const expected = request.method() === 'DELETE' ? Number(url.searchParams.get('expectedVersion')) : body?.['expectedVersion'];
      if (expected !== stored.item.itemVersion) {
        return this.error(route, 409, 'version_conflict');
      }
      list.version += 1;
      if (request.method() === 'DELETE') {
        list.items.delete(itemId);
        list.removed.set(itemId, list.version);
        return route.fulfill({ headers: CORS, json: { listVersion: list.version } });
      }
      const { id, checked, position, itemVersion } = stored.item;
      const item: MockItem =
        typeof body?.['checked'] === 'boolean'
          ? { ...stored.item, checked: body['checked'], itemVersion: itemVersion + 1 }
          : {
              id,
              checked,
              position,
              itemVersion: itemVersion + 1,
              name: String(body?.['name']),
              ...(body?.['quantity'] ? { quantity: String(body['quantity']) } : {}),
              ...(body?.['unit'] ? { unit: String(body['unit']) } : {}),
              ...(body?.['note'] ? { note: String(body['note']) } : {}),
            };
      list.items.set(itemId, { item, changedAt: list.version });
      return route.fulfill({ headers: CORS, json: { item, listVersion: list.version } });
    }
    if (sub === 'item-order' && request.method() === 'PUT') {
      const ids = (body?.['itemIds'] ?? []) as string[];
      if (body?.['expectedListVersion'] !== list.version) {
        return this.error(route, 409, 'version_conflict');
      }
      if (ids.length !== list.items.size || ids.some((id) => !list.items.has(id))) {
        return this.error(route, 400, 'invalid_input');
      }
      list.version += 1;
      ids.forEach((id, position) => {
        const stored = list.items.get(id);
        if (stored && stored.item.position !== position) {
          list.items.set(id, { item: { ...stored.item, position, itemVersion: stored.item.itemVersion + 1 }, changedAt: list.version });
        }
      });
      return route.fulfill({ headers: CORS, json: { items: this.items(list.id), listVersion: list.version } });
    }
    return this.error(route, 404, 'not_found');
  }

  private handleOther(route: Route, method: string, path: string[], url: URL, body: Record<string, unknown> | null): Promise<void> {
    const [resource, id, sub, subId] = path;
    if (resource === 'me') {
      if (id === 'export' && method === 'GET') {
        return route.fulfill({
          headers: { ...CORS, 'content-type': 'application/json', 'content-disposition': 'attachment; filename="einkaufio-export.json"', 'cache-control': 'no-store' },
          body: JSON.stringify({ formatVersion: 1, exportedAt: '2026-11-28T10:00:00Z', userId: CURRENT_USER, profile: null, households: [], lists: [] }),
        });
      }
      if (id === undefined && method === 'DELETE') {
        if (this.ownsSharedHousehold) {
          return this.error(route, 409, 'owner_must_transfer_ownership');
        }
        this.accountDeleted = true;
        return route.fulfill({ status: 204, headers: CORS });
      }
      return this.error(route, 404, 'not_found');
    }
    if (resource === 'invites' && id === 'accept' && method === 'POST') {
      const invite = this.invites.find((candidate) => candidate.token === body?.['token'] && candidate.status === 'ACTIVE');
      const household = invite && this.households.get(invite.householdId);
      if (!invite || !household) {
        return this.error(route, 410, 'invitation_unavailable');
      }
      if (household.members.some((member) => member.userId === CURRENT_USER)) {
        return this.error(route, 409, 'already_member');
      }
      invite.usedCount += 1;
      household.members.push({ userId: CURRENT_USER, role: 'MEMBER' });
      household.version += 1;
      return route.fulfill({ headers: CORS, json: this.householdSummary(household) });
    }
    if (resource !== 'households') {
      return this.error(route, 404, 'not_found');
    }
    if (id === undefined) {
      if (method === 'GET') {
        const mine = [...this.households.values()].filter((household) => this.roleOf(household) !== null);
        return route.fulfill({ headers: CORS, json: { items: mine.map((household) => this.householdSummary(household)) } });
      }
      const name = String(body?.['name'] ?? '').trim();
      if (name.length === 0 || name.length > 80) {
        return this.error(route, 400, 'invalid_input');
      }
      const created = this.households.get(this.seedHousehold(name));
      return route.fulfill({ status: 201, headers: CORS, json: created && this.householdSummary(created) });
    }
    const household = this.households.get(id);
    const role = household ? this.roleOf(household) : null;
    if (!household || role === null) {
      return this.error(route, 404, 'not_found');
    }
    const expected = method === 'DELETE' ? Number(url.searchParams.get('expectedVersion')) : body?.['expectedVersion'];
    const ownerOnly = (sub === undefined && method !== 'GET') || sub === 'invites' || sub === 'transfer-ownership' || (sub === 'members' && method === 'DELETE');
    if (ownerOnly && role !== 'OWNER') {
      return this.error(route, 403, 'forbidden');
    }
    if (sub === undefined) {
      if (method === 'GET') {
        return route.fulfill({ headers: CORS, json: { ...this.householdSummary(household), members: household.members } });
      }
      if (expected !== household.version) {
        return this.error(route, 409, 'version_conflict');
      }
      if (method === 'PATCH') {
        household.name = String(body?.['name'] ?? household.name);
        household.version += 1;
        return route.fulfill({ headers: CORS, json: this.householdSummary(household) });
      }
      this.households.delete(id);
      return route.fulfill({ status: 204, headers: CORS });
    }
    if (sub === 'lists' && method === 'POST') {
      const listId = this.seedList(String(body?.['name'] ?? ''), [], 'HOUSEHOLD');
      const list = this.require(listId);
      list.householdId = id;
      return route.fulfill({ status: 201, headers: CORS, json: summary(list) });
    }
    if (sub === 'leave' && method === 'POST') {
      if (role === 'OWNER') {
        return this.error(route, 409, 'owner_must_transfer_ownership');
      }
      household.members = household.members.filter((member) => member.userId !== CURRENT_USER);
      household.version += 1;
      return route.fulfill({ status: 204, headers: CORS });
    }
    if (sub === 'members' && method === 'DELETE' && subId !== undefined) {
      if (expected !== household.version) {
        return this.error(route, 409, 'version_conflict');
      }
      household.members = household.members.filter((member) => member.userId !== subId);
      household.version += 1;
      return route.fulfill({ headers: CORS, json: this.householdSummary(household) });
    }
    if (sub === 'transfer-ownership' && method === 'POST') {
      if (expected !== household.version) {
        return this.error(route, 409, 'version_conflict');
      }
      const newOwner = String(body?.['newOwnerId']);
      household.members = household.members.map((member) => ({ userId: member.userId, role: member.userId === newOwner ? 'OWNER' : 'MEMBER' }));
      household.version += 1;
      return route.fulfill({ headers: CORS, json: this.householdSummary(household) });
    }
    if (sub === 'invites') {
      if (method === 'GET') {
        const items = this.invites.filter((invite) => invite.householdId === id).map(({ inviteId, createdBy, expiresAt, maxUses, usedCount, status }) => ({ inviteId, createdBy, expiresAt, maxUses, usedCount, status }));
        return route.fulfill({ headers: CORS, json: { items } });
      }
      if (method === 'POST') {
        const token = this.seedInvite(id);
        const invite = this.invites[this.invites.length - 1];
        invite.createdBy = CURRENT_USER;
        return route.fulfill({
          status: 201,
          headers: { ...CORS, 'cache-control': 'no-store' },
          json: { inviteId: invite.inviteId, token, inviteUrl: `${APP_ORIGIN}/invite#token=${token}`, expiresAt: invite.expiresAt, maxUses: invite.maxUses },
        });
      }
      if (method === 'DELETE' && subId !== undefined) {
        const invite = this.invites.find((candidate) => candidate.inviteId === subId && candidate.householdId === id);
        if (invite) {
          invite.status = 'REVOKED';
        }
        return route.fulfill({ status: 204, headers: CORS });
      }
    }
    return this.error(route, 404, 'not_found');
  }

  private roleOf(household: MockHousehold): 'OWNER' | 'MEMBER' | null {
    return household.members.find((member) => member.userId === CURRENT_USER)?.role ?? null;
  }

  private householdSummary(household: MockHousehold) {
    const role = this.roleOf(household) ?? 'MEMBER';
    return { id: household.id, name: household.name, role, version: household.version };
  }

  private sync(list: MockList, since: string | null) {
    const base = { version: list.version, list: summary(list) };
    if (since === null) {
      return { kind: 'snapshot', ...base, items: this.items(list.id) };
    }
    const after = Number(since);
    return {
      kind: 'changes',
      ...base,
      since: after,
      changed: [...list.items.values()].filter((stored) => stored.changedAt > after).map((stored) => stored.item),
      removed: [...list.removed.entries()].filter(([, at]) => at > after).map(([id]) => id),
    };
  }

  private require(listId: string): MockList {
    const list = this.lists.get(listId);
    if (!list) {
      throw new Error(`unknown list ${listId}`);
    }
    return list;
  }

  private error(route: Route, status: number, code: string): Promise<void> {
    return route.fulfill({ status, headers: CORS, json: { error: { code, message: code } } });
  }
}

function summary(list: MockList) {
  return {
    id: list.id,
    name: list.name,
    type: list.type,
    ...(list.householdId ? { householdId: list.householdId } : {}),
    version: list.version,
  };
}

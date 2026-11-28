import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RUNTIME_CONFIG } from '../config/runtime-config';
import { TEST_RUNTIME_CONFIG } from '../testing/test-config';
import { ApiError } from './api-error';
import { HouseholdsApiService } from './households-api.service';

const API = 'https://api.example.test/api';
const summary = { id: 'h1', name: 'WG', role: 'OWNER', version: 2 };
const TOKEN = 'T'.repeat(43);

describe('HouseholdsApiService', () => {
  let api: HouseholdsApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: RUNTIME_CONFIG, useValue: TEST_RUNTIME_CONFIG }],
    });
    api = TestBed.inject(HouseholdsApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists and creates households without an owner id', async () => {
    const list = api.listHouseholds();
    http.expectOne(`${API}/households`).flush({ items: [summary] });
    await expect(list).resolves.toEqual([summary]);

    const created = api.createHousehold('WG');
    const request = http.expectOne(`${API}/households`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ name: 'WG' });
    request.flush(summary);
    await expect(created).resolves.toEqual(summary);
  });

  it('sends expected versions for rename, delete, member removal and transfer', async () => {
    const rename = api.rename('h1', 2, 'Neu');
    const patch = http.expectOne(`${API}/households/h1`);
    expect(patch.request.body).toEqual({ name: 'Neu', expectedVersion: 2 });
    patch.flush(summary);
    await rename;

    const removal = api.deleteHousehold('h1', 2);
    const del = http.expectOne((r) => r.url === `${API}/households/h1` && r.method === 'DELETE');
    expect(del.request.params.get('expectedVersion')).toBe('2');
    del.flush(null, { status: 204, statusText: 'No Content' });
    await expect(removal).resolves.toBeNull();

    const remove = api.removeMember('h1', 'user/b', 3);
    const member = http.expectOne((r) => r.url === `${API}/households/h1/members/user%2Fb`);
    expect(member.request.params.get('expectedVersion')).toBe('3');
    member.flush(summary);
    await remove;

    const transfer = api.transferOwnership('h1', 'b', 4);
    const post = http.expectOne(`${API}/households/h1/transfer-ownership`);
    expect(post.request.body).toEqual({ newOwnerId: 'b', expectedVersion: 4 });
    post.flush({ ...summary, role: 'MEMBER' });
    await transfer;
  });

  it('leaves, creates household lists and manages invitations', async () => {
    const leave = api.leave('h1');
    http.expectOne(`${API}/households/h1/leave`).flush(null, { status: 204, statusText: 'No Content' });
    await leave;

    const list = api.createList('h1', 'Einkauf');
    const listRequest = http.expectOne(`${API}/households/h1/lists`);
    expect(listRequest.request.body).toEqual({ name: 'Einkauf' });
    listRequest.flush({ id: 'l1', name: 'Einkauf', type: 'HOUSEHOLD', householdId: 'h1', version: 1 });
    await list;

    const invites = api.listInvites('h1');
    http.expectOne(`${API}/households/h1/invites`).flush({ items: [] });
    await expect(invites).resolves.toEqual([]);

    const created = api.createInvite('h1');
    const create = http.expectOne((r) => r.url === `${API}/households/h1/invites` && r.method === 'POST');
    expect(create.request.body).toEqual({});
    create.flush({ inviteId: 'i1', token: TOKEN, inviteUrl: `https://app/invite#token=${TOKEN}`, expiresAt: '2026-12-01T00:00:00Z', maxUses: 5 });
    await created;

    const revoke = api.revokeInvite('h1', 'i1');
    http.expectOne(`${API}/households/h1/invites/i1`).flush(null, { status: 204, statusText: 'No Content' });
    await revoke;
  });

  it('accepts an invitation with the token in the body only', async () => {
    const accepted = api.acceptInvite(TOKEN);
    const request = http.expectOne(`${API}/invites/accept`);
    expect(request.request.urlWithParams).not.toContain(TOKEN);
    expect(request.request.body).toEqual({ token: TOKEN });
    request.flush(summary);
    await expect(accepted).resolves.toEqual(summary);
  });

  it('maps failures including rule codes', async () => {
    const accepted = api.acceptInvite(TOKEN);
    http.expectOne(`${API}/invites/accept`).flush({ error: { code: 'invitation_unavailable', message: 'x' } }, { status: 410, statusText: 'Gone' });
    await expect(accepted).rejects.toMatchObject({ status: 410, code: 'invitation_unavailable' });

    const household = api.getHousehold('h9');
    http.expectOne(`${API}/households/h9`).flush({ error: { code: 'not_found', message: 'x' } }, { status: 404, statusText: 'Not Found' });
    await expect(household).rejects.toBeInstanceOf(ApiError);
  });
});

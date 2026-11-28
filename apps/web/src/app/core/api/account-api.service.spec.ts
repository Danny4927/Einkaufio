import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RUNTIME_CONFIG } from '../config/runtime-config';
import { TEST_RUNTIME_CONFIG } from '../testing/test-config';
import { AccountApiService } from './account-api.service';

const API = 'https://api.example.test/api/me';

describe('AccountApiService', () => {
  let api: AccountApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: RUNTIME_CONFIG, useValue: TEST_RUNTIME_CONFIG }],
    });
    api = TestBed.inject(AccountApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('downloads the export as a blob', async () => {
    const exported = api.exportData();
    const request = http.expectOne(`${API}/export`);
    expect(request.request.responseType).toBe('blob');
    request.flush(new Blob(['{"formatVersion":1}'], { type: 'application/json' }));
    await expect(exported).resolves.toBeInstanceOf(Blob);
  });

  it('deletes the account and reports owner_must_transfer_ownership', async () => {
    const ok = api.deleteAccount();
    http.expectOne((r) => r.url === API && r.method === 'DELETE').flush(null, { status: 204, statusText: 'No Content' });
    await ok;

    const blocked = api.deleteAccount();
    http
      .expectOne(API)
      .flush({ error: { code: 'owner_must_transfer_ownership', message: 'x' } }, { status: 409, statusText: 'Conflict' });
    await expect(blocked).rejects.toMatchObject({ kind: 'conflict', code: 'owner_must_transfer_ownership' });
  });
});

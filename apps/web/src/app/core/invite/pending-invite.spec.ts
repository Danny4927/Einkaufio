import { captureInviteFragment, clearPendingInvite, isInviteToken, peekPendingInvite } from './pending-invite';

const TOKEN = 'A'.repeat(43);

describe('pending invite', () => {
  beforeEach(() => {
    sessionStorage.clear();
    history.replaceState(null, '', '/');
  });

  it('moves the token from the fragment into sessionStorage and clears the address bar', () => {
    history.replaceState(null, '', `/invite#token=${TOKEN}`);
    captureInviteFragment(document);
    expect(location.pathname).toBe('/invite');
    expect(location.hash).toBe('');
    expect(location.href).not.toContain(TOKEN);
    expect(peekPendingInvite(document)).toBe(TOKEN);
    expect(JSON.stringify({ ...localStorage })).not.toContain(TOKEN);
  });

  it('ignores other paths', () => {
    history.replaceState(null, '', `/listen#token=${TOKEN}`);
    captureInviteFragment(document);
    expect(location.hash).toBe(`#token=${TOKEN}`);
    expect(peekPendingInvite(document)).toBeNull();
  });

  it('drops malformed tokens but still clears the fragment', () => {
    sessionStorage.setItem('einkaufio.pendingInvite', TOKEN);
    history.replaceState(null, '', '/invite#token=kurz');
    captureInviteFragment(document);
    expect(location.hash).toBe('');
    expect(peekPendingInvite(document)).toBeNull();
  });

  it('keeps a token captured earlier when returning without a fragment', () => {
    sessionStorage.setItem('einkaufio.pendingInvite', TOKEN);
    history.replaceState(null, '', '/invite');
    captureInviteFragment(document);
    expect(peekPendingInvite(document)).toBe(TOKEN);
    clearPendingInvite(document);
    expect(peekPendingInvite(document)).toBeNull();
  });

  it('validates the token format', () => {
    expect(isInviteToken(TOKEN)).toBe(true);
    expect(isInviteToken(`${TOKEN}/`)).toBe(false);
    expect(isInviteToken('x'.repeat(129))).toBe(false);
    expect(isInviteToken(null)).toBe(false);
  });
});

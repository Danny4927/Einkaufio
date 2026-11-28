export const INVITE_PATH = '/invite';
const PENDING_INVITE_KEY = 'einkaufio.pendingInvite';
/** Matches the contract: base64url, 43 to 128 characters. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;

export function isInviteToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

/**
 * Runs before Angular starts: takes `#token=…` from an `/invite` URL, removes the fragment from
 * the address bar and history entry at once (ADR 018) and keeps the token in sessionStorage
 * (tab-scoped) so it survives the sign-in redirect. Never puts it into a query or localStorage.
 */
export function captureInviteFragment(document: Document): void {
  const location = document.location;
  if (location.pathname !== INVITE_PATH || location.hash.length <= 1) {
    return;
  }
  const token = new URLSearchParams(location.hash.slice(1)).get('token');
  document.defaultView?.history.replaceState(null, '', INVITE_PATH);
  const storage = sessionStorageOf(document);
  if (isInviteToken(token)) {
    storage?.setItem(PENDING_INVITE_KEY, token);
  } else {
    storage?.removeItem(PENDING_INVITE_KEY);
  }
}

/** The captured token, if any, without removing it (sign-in may still be needed). */
export function peekPendingInvite(document: Document): string | null {
  const token = sessionStorageOf(document)?.getItem(PENDING_INVITE_KEY) ?? null;
  return isInviteToken(token) ? token : null;
}

export function clearPendingInvite(document: Document): void {
  sessionStorageOf(document)?.removeItem(PENDING_INVITE_KEY);
}

function sessionStorageOf(document: Document): Storage | null {
  try {
    return document.defaultView?.sessionStorage ?? null;
  } catch {
    return null;
  }
}

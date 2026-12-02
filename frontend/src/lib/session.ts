import { readKey, writeKey } from './storage';

const SESSION_KEY = 'piitrade_session_id';
const ADMIN_TOKEN_KEY = 'piitrade_admin_token';
const ACCOUNT_EMAIL_KEY = 'piitrade_account_email';

/** The signed-up email for this session, if any — purely a local UI flag ("Signed in as …" vs "Sign up / Log in"
 *  in Settings); the server never reads this back, only X-Session-Id. */
export function getAccountEmail(): string | null {
  return readKey(ACCOUNT_EMAIL_KEY);
}

export function setAccountEmail(email: string | null) {
  writeKey(ACCOUNT_EMAIL_KEY, email || null);
}

export function isSignedIn(): boolean {
  return !!getAccountEmail();
}

/**
 * `crypto.randomUUID()` is only available in secure contexts (HTTPS) on fairly recent browsers — older engines, and
 * plain-HTTP local/LAN testing, don't have it. This falls back to `crypto.getRandomValues` and finally to
 * `Math.random` so the app still works end-to-end everywhere rather than throwing on session creation.
 */
function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** This browser's X-Session-Id, created on first use. */
export function getSessionId(): string {
  let id = readKey(SESSION_KEY);
  if (!id) {
    id = generateUUID();
    writeKey(SESSION_KEY, id);
  }
  return id;
}

/**
 * Adopts `id` as this browser's X-Session-Id from now on — used after a successful login, where the server returns
 * the CANONICAL sessionId for that account (the one its videos/handle are attached to), which is usually not the id
 * this browser had been using. Every other request just reads whatever is stored, so nothing else needs to change.
 */
export function setSessionId(id: string) {
  writeKey(SESSION_KEY, id);
}

/**
 * Starts a brand-new, unlinked anonymous session — used by sign-out so a signed-out browser genuinely stops being the
 * previous account's identity. Without it, X-Session-Id would keep pointing at the account's already-linked profile,
 * and signing up again from this browser would silently re-point that same profile (with its handle and videos) onto
 * the new account. A fresh id is what severs that link.
 */
export function resetSessionId(): string {
  const id = generateUUID();
  writeKey(SESSION_KEY, id);
  return id;
}

export function getAdminToken(): string | null {
  return readKey(ADMIN_TOKEN_KEY);
}

export function setAdminToken(token: string | null) {
  writeKey(ADMIN_TOKEN_KEY, token || null);
}

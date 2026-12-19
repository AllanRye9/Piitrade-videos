import crypto from 'crypto';

/**
 * Server secrets (the admin-token signing key, the click-hash salt, the payment-callback key).
 *
 * A secret that is missing, a copied placeholder ("change-me") or too short is NOT used outside development: anyone
 * can read the placeholder in this repository, and a token signed with it could be forged. Instead the process makes
 * up a random one for itself and says so loudly. The service keeps working; the cost is that whatever the secret
 * signs (admin sessions) stops being valid when the process restarts, which is the signal to set the real value.
 * In development and tests (NODE_ENV=development|test) the old readable defaults still apply, so local setups
 * and docker-compose keep working without configuration.
 */

const MIN_LENGTH = 16;
const PLACEHOLDERS = new Set(['change-me', 'changeme', 'secret', 'password', 'dev-only-insecure-secret-change-me', 'dev-only-callback-secret', 'dev-attribution-salt']);

const generated = new Map<string, string>();
const warned = new Set<string>();

export const isDevelopment = (): boolean => ['development', 'test'].includes(process.env.NODE_ENV ?? '');

/** True for a value that is safe to sign things with: set, long enough, and not a known placeholder. */
export function isStrongSecret(value: string | undefined | null): boolean {
  const v = (value ?? '').trim();
  return v.length >= MIN_LENGTH && !PLACEHOLDERS.has(v.toLowerCase());
}

/** The secret named `name`: the environment value when it is strong, else a dev default or a per-process random one. */
export function resolveSecret(name: string, value: string | undefined | null, devDefault: string): string {
  if (isStrongSecret(value)) return (value as string).trim();
  if (isDevelopment()) return (value ?? '').trim() || devDefault;
  let secret = generated.get(name);
  if (!secret) {
    secret = crypto.randomBytes(32).toString('hex');
    generated.set(name, secret);
  }
  if (!warned.has(name)) {
    warned.add(name);
    console.warn(
      `WARNING: ${name} is ${value?.trim() ? 'too weak (a placeholder or under 16 characters)' : 'not set'}. ` +
        `Using a random value for this process only, so anything it signs stops working on restart. Set ${name} to a long random string.`
    );
  }
  return secret;
}

/** Equality that does not leak, through timing, how much of a guess was right. */
export function safeEqual(a: string, b: string): boolean {
  const x = crypto.createHash('sha256').update(a).digest();
  const y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y);
}

/** Signing key for admin tokens. */
export const jwtSecret = (): string => resolveSecret('JWT_SECRET', process.env.JWT_SECRET, 'dev-only-insecure-secret-change-me');

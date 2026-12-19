import crypto from 'crypto';
import { resolveSecret } from '../core/secrets';
import { airtelProvider } from './airtel';
import { mockProvider } from './mock';
import { mtnProvider } from './mtn';
import type { MomoProvider, ProviderName } from './types';

const registry: Record<ProviderName, MomoProvider> = { mtn: mtnProvider, airtel: airtelProvider, mock: mockProvider };

/** Tests (and nothing else) can swap a provider. */
export function _setProvider(p: MomoProvider) {
  registry[p.name] = p;
}

export const getProvider = (name: string): MomoProvider | null => (name in registry ? registry[name as ProviderName] : null);

/** What the app may offer: real providers that have credentials, or the mock in development. */
export function availableProviders(): Array<'mtn' | 'airtel'> {
  const mock = mockProvider.isConfigured();
  return (['mtn', 'airtel'] as const).filter((n) => registry[n].isConfigured() || mock);
}

/** The provider that really handles a request for `name` — the mock stands in for both networks in development. */
export function resolveProvider(name: 'mtn' | 'airtel'): MomoProvider | null {
  if (registry[name].isConfigured()) return registry[name];
  if (mockProvider.isConfigured()) return mockProvider;
  return null;
}

const secret = () => resolveSecret('MOMO_CALLBACK_SECRET', process.env.MOMO_CALLBACK_SECRET || process.env.JWT_SECRET, 'dev-only-callback-secret');

/** Unguessable token in the callback URL. A forged callback can only make us re-ask the provider, so this just limits noise. */
export const callbackToken = (subject: string): string => crypto.createHmac('sha256', secret()).update(`momo-callback:${subject}`).digest('hex').slice(0, 32);

export function verifyCallbackToken(subject: string, token: string): boolean {
  const a = Buffer.from(callbackToken(subject));
  const b = Buffer.from(String(token));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function callbackUrlFor(provider: 'mtn' | 'airtel', paymentId: string): string | undefined {
  const base = (process.env.PUBLIC_API_URL || '').replace(/\/+$/, '');
  if (!/^https:\/\//.test(base)) return undefined; // providers require a public https URL; polling covers the rest
  return provider === 'mtn' ? `${base}/api/payments/callback/mtn/${paymentId}/${callbackToken(paymentId)}` : undefined;
}

export type { MomoProvider, ProviderName };
export { normalizeUgMsisdn, maskMsisdn, guessNetwork } from './msisdn';

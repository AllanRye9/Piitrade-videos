import { MomoProvider, PaymentRequest, ProviderError, ProviderStatus, httpJson } from './types';
import { localPart } from './msisdn';

/**
 * Airtel Money Open API "Collection → USSD push" (https://developers.airtel.africa).
 *   POST /auth/oauth2/token                { client_id, client_secret, grant_type } → bearer token (cached)
 *   POST /merchant/v2/payments/            headers X-Country / X-Currency → payer gets a USSD prompt
 *   GET  /standard/v1/payments/{id}        → data.transaction.status: TS success, TF failed, TA ambiguous, TIP in progress
 * Configure with AIRTEL_* (see .env.example). The callback URL is registered on the Airtel developer portal, not per request.
 */
const env = () => ({
  base: (process.env.AIRTEL_BASE_URL || 'https://openapiuat.airtel.africa').replace(/\/+$/, ''),
  id: process.env.AIRTEL_CLIENT_ID || '',
  secret: process.env.AIRTEL_CLIENT_SECRET || '',
  country: process.env.AIRTEL_COUNTRY || 'UG',
  currency: process.env.AIRTEL_CURRENCY || 'UGX',
});

let token: { value: string; exp: number } | null = null;

async function bearer(): Promise<string> {
  if (token && token.exp > Date.now() + 30_000) return token.value;
  const c = env();
  const r = await httpJson(`${c.base}/auth/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: '*/*' },
    body: JSON.stringify({ client_id: c.id, client_secret: c.secret, grant_type: 'client_credentials' }),
  });
  if (r.status !== 200 || !r.body?.access_token) throw new ProviderError(r.status >= 500 ? 'unavailable' : 'rejected', 'AUTH', `Airtel authentication failed (${r.status})`);
  token = { value: r.body.access_token, exp: Date.now() + (Number(r.body.expires_in) || 3600) * 1000 };
  return token.value;
}

export function mapAirtelStatus(code: unknown, message?: string, airtelMoneyId?: string): ProviderStatus {
  const s = String(code || '').toUpperCase();
  if (s === 'TS') return { status: 'successful', providerRef: airtelMoneyId };
  if (s === 'TF') return { status: 'failed', code: 'TF', reason: message || 'The payment failed', providerRef: airtelMoneyId };
  return { status: 'pending' }; // TIP (in progress), TA (ambiguous) and anything unknown: keep waiting
}

export const airtelProvider: MomoProvider = {
  name: 'airtel',
  isConfigured: () => {
    const c = env();
    return !!(c.id && c.secret);
  },
  async requestPayment(req: PaymentRequest) {
    const c = env();
    const r = await httpJson(`${c.base}/merchant/v2/payments/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: '*/*', Authorization: `Bearer ${await bearer()}`, 'X-Country': c.country, 'X-Currency': c.currency },
      body: JSON.stringify({
        reference: req.ref,
        subscriber: { country: c.country, currency: c.currency, msisdn: localPart(req.msisdn) },
        transaction: { amount: req.amountUgx, country: c.country, currency: c.currency, id: req.id },
      }),
    });
    const ok = r.status === 200 && (r.body?.status?.success === true || String(r.body?.status?.code) === '200');
    if (ok) return { providerRef: r.body?.data?.transaction?.id ? String(r.body.data.transaction.id) : undefined };
    if (r.status === 401) token = null;
    const msg = r.body?.status?.message || r.body?.error_description || `Airtel refused the request (${r.status})`;
    throw new ProviderError(r.status >= 500 || r.status === 401 || r.status === 429 ? 'unavailable' : 'rejected', String(r.body?.status?.response_code || `HTTP_${r.status}`), msg);
  },
  async getStatus(p) {
    const c = env();
    const r = await httpJson(`${c.base}/standard/v1/payments/${encodeURIComponent(p.id)}`, {
      headers: { Accept: '*/*', Authorization: `Bearer ${await bearer()}`, 'X-Country': c.country, 'X-Currency': c.currency },
    });
    if (r.status === 401) { token = null; throw new ProviderError('unavailable', 'AUTH', 'Airtel token expired'); }
    if (r.status === 404) return { status: 'pending', code: 'NOT_FOUND' };
    if (r.status !== 200) throw new ProviderError('unavailable', `HTTP_${r.status}`, `Airtel status check failed (${r.status})`);
    const t = r.body?.data?.transaction;
    return { ...mapAirtelStatus(t?.status ?? t?.status_code, t?.message, t?.airtel_money_id), raw: r.text.slice(0, 500) };
  },
};

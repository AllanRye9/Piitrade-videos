import { MomoProvider, PaymentRequest, ProviderError, ProviderStatus, httpJson } from './types';

/**
 * MTN MoMo "Collection → RequestToPay" (https://momodeveloper.mtn.com). The payer gets a prompt on their phone and enters their PIN.
 *   POST /collection/token/                       Basic apiUser:apiKey  → bearer token (cached)
 *   POST /collection/v1_0/requesttopay            X-Reference-Id (our payment id), X-Target-Environment, optional X-Callback-Url → 202
 *   GET  /collection/v1_0/requesttopay/{id}       → { status: PENDING | SUCCESSFUL | FAILED, reason, financialTransactionId }
 * Configure with MTN_MOMO_* (see .env.example). Sandbox only accepts the EUR currency; production Uganda uses UGX.
 */
const env = () => ({
  base: (process.env.MTN_MOMO_BASE_URL || 'https://sandbox.momodeveloper.mtn.com').replace(/\/+$/, ''),
  target: process.env.MTN_MOMO_TARGET_ENV || 'sandbox',
  key: process.env.MTN_MOMO_SUBSCRIPTION_KEY || '',
  user: process.env.MTN_MOMO_API_USER || '',
  secret: process.env.MTN_MOMO_API_KEY || '',
  currency: process.env.MTN_MOMO_CURRENCY || 'UGX',
});

let token: { value: string; exp: number } | null = null;

async function bearer(): Promise<string> {
  if (token && token.exp > Date.now() + 30_000) return token.value;
  const c = env();
  const r = await httpJson(`${c.base}/collection/token/`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${c.user}:${c.secret}`).toString('base64')}`, 'Ocp-Apim-Subscription-Key': c.key },
  });
  if (r.status !== 200 || !r.body?.access_token) {
    throw new ProviderError(r.status >= 500 ? 'unavailable' : 'rejected', 'AUTH', `MTN authentication failed (${r.status})`);
  }
  token = { value: r.body.access_token, exp: Date.now() + (Number(r.body.expires_in) || 3600) * 1000 };
  return token.value;
}

export function mapMtnStatus(body: any): ProviderStatus {
  const s = String(body?.status || '').toUpperCase();
  const reason = typeof body?.reason === 'string' ? body.reason : body?.reason?.code || '';
  const message = body?.reason?.message || '';
  const providerRef = body?.financialTransactionId != null ? String(body.financialTransactionId) : undefined;
  if (s === 'SUCCESSFUL') return { status: 'successful', providerRef };
  if (s === 'FAILED') return { status: 'failed', code: String(reason || 'FAILED'), reason: message || String(reason || 'The payment failed'), providerRef };
  return { status: 'pending' };
}

export const mtnProvider: MomoProvider = {
  name: 'mtn',
  isConfigured: () => {
    const c = env();
    return !!(c.key && c.user && c.secret);
  },
  async requestPayment(req: PaymentRequest) {
    const c = env();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${await bearer()}`,
      'X-Reference-Id': req.id,
      'X-Target-Environment': c.target,
      'Ocp-Apim-Subscription-Key': c.key,
      'Content-Type': 'application/json',
    };
    if (req.callbackUrl) headers['X-Callback-Url'] = req.callbackUrl;
    const r = await httpJson(`${c.base}/collection/v1_0/requesttopay`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        amount: String(req.amountUgx),
        currency: c.currency,
        externalId: req.ref,
        payer: { partyIdType: 'MSISDN', partyId: req.msisdn },
        payerMessage: req.message.slice(0, 160),
        payeeNote: req.ref,
      }),
    });
    if (r.status === 202 || r.status === 200) return {};
    if (r.status === 401) token = null;
    const code = r.body?.code || `HTTP_${r.status}`;
    throw new ProviderError(r.status >= 500 || r.status === 401 || r.status === 429 ? 'unavailable' : 'rejected', String(code), r.body?.message || `MTN refused the request (${r.status})`);
  },
  async getStatus(p) {
    const c = env();
    const r = await httpJson(`${c.base}/collection/v1_0/requesttopay/${encodeURIComponent(p.id)}`, {
      headers: { Authorization: `Bearer ${await bearer()}`, 'X-Target-Environment': c.target, 'Ocp-Apim-Subscription-Key': c.key },
    });
    if (r.status === 404) return { status: 'pending', code: 'NOT_FOUND' }; // not visible yet; expiry handles one that never arrives
    if (r.status === 401) { token = null; throw new ProviderError('unavailable', 'AUTH', 'MTN token expired'); }
    if (r.status !== 200) throw new ProviderError('unavailable', `HTTP_${r.status}`, `MTN status check failed (${r.status})`);
    return { ...mapMtnStatus(r.body), raw: r.text.slice(0, 500) };
  },
};

import { MomoProvider, ProviderError, ProviderStatus } from './types';

/**
 * Development stand-in so the whole flow can be tried without provider credentials (MOMO_MODE=mock; never in production).
 * What happens depends on the LAST digit of the phone number:  0 → payer has insufficient funds,  1 → never answers (expires),
 * 2 → provider refuses the number,  anything else → approved after MOCK_MOMO_DELAY_MS (default 4 s).
 */
const seen = new Map<string, { last: string; at: number }>();
const delay = () => Number(process.env.MOCK_MOMO_DELAY_MS ?? 4000);

export const mockProvider: MomoProvider = {
  name: 'mock',
  isConfigured: () => process.env.NODE_ENV !== 'production' && process.env.MOMO_MODE === 'mock',
  async requestPayment(req) {
    const last = req.msisdn.slice(-1);
    if (last === '2') throw new ProviderError('rejected', 'PAYER_NOT_FOUND', 'That number is not registered for mobile money');
    seen.set(req.id, { last, at: Date.now() });
    return {};
  },
  async getStatus(p): Promise<ProviderStatus> {
    const s = seen.get(p.id);
    if (!s) return { status: 'pending' };
    if (s.last === '1') return { status: 'pending' };
    if (Date.now() - s.at < delay()) return { status: 'pending' };
    if (s.last === '0') return { status: 'failed', code: 'NOT_ENOUGH_FUNDS', reason: 'Insufficient funds' };
    return { status: 'successful', providerRef: `MOCK-${p.id.slice(0, 8)}` };
  },
};
export const _resetMock = () => seen.clear();

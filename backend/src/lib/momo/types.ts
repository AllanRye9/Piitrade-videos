export type ProviderName = 'mtn' | 'airtel' | 'mock';
export type ProviderState = 'pending' | 'successful' | 'failed';

export interface PaymentRequest {
  /** UUID — also the provider's transaction reference. */
  id: string;
  /** Short human reference (PV-XXXXXXXX), shown on statements where the provider allows it. */
  ref: string;
  msisdn: string;
  amountUgx: number;
  message: string;
  callbackUrl?: string;
}

export interface ProviderStatus {
  status: ProviderState;
  providerRef?: string;
  code?: string;
  reason?: string;
  raw?: string;
}

/** `rejected`: the provider definitively refused (bad number, not allowed…). `unavailable`: we can't tell whether it arrived. */
export class ProviderError extends Error {
  kind: 'rejected' | 'unavailable';
  code: string;
  constructor(kind: 'rejected' | 'unavailable', code: string, message: string) {
    super(message);
    this.kind = kind;
    this.code = code;
  }
}

export interface MomoProvider {
  name: ProviderName;
  isConfigured(): boolean;
  requestPayment(req: PaymentRequest): Promise<{ providerRef?: string }>;
  getStatus(payment: { id: string; providerRef?: string | null }): Promise<ProviderStatus>;
}

/** fetch with a hard timeout; network failures become ProviderError('unavailable'). */
export async function httpJson(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<{ status: number; body: any; text: string }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 15_000);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }
    return { status: res.status, body, text };
  } catch (err: any) {
    throw new ProviderError('unavailable', 'NETWORK', err?.name === 'AbortError' ? 'The payment provider took too long to answer' : 'Could not reach the payment provider');
  } finally {
    clearTimeout(t);
  }
}

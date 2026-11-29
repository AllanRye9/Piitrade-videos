/** Uganda mobile numbers: +256 7XX XXXXXX. Accepts 0772123456, 772123456, 256772123456, +256 772 123 456. */
export function normalizeUgMsisdn(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let d = input.replace(/[\s\-().]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (!/^\d+$/.test(d)) return null;
  if (d.startsWith('256')) d = d.slice(3);
  else if (d.startsWith('0')) d = d.slice(1);
  return /^7\d{8}$/.test(d) ? `256${d}` : null;
}

/** +256 7** *** 456 — enough for support to recognise, not enough to misuse. */
export function maskMsisdn(msisdn: string): string {
  const d = msisdn.replace(/\D/g, '');
  if (d.length < 12) return '••••';
  return `+256 ${d[3]}** *** ${d.slice(-3)}`;
}

/** A hint for the form only (the person still chooses the network): 77/78/76 are MTN, 70/75 are Airtel. */
export function guessNetwork(msisdn: string): 'mtn' | 'airtel' | null {
  const p = msisdn.slice(3, 5);
  if (p === '77' || p === '78' || p === '76') return 'mtn';
  if (p === '70' || p === '75') return 'airtel';
  return null;
}

/** Airtel wants the number without the country code. */
export const localPart = (msisdn: string): string => msisdn.replace(/^256/, '');

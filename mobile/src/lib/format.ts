/** Number and date formatting shared by the sheets. Dates and numbers follow the device's locale. */

export const formatNumber = (n: number): string => n.toLocaleString();

/** "UGX 5,000" */
export const ugx = (n: number): string => `UGX ${n.toLocaleString()}`;

/** "13 Sep"; empty when there is no date. */
export const shortDay = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');

/** "13 Sep, 2:30 PM"; empty when there is no date. */
export const dayTime = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

/** "5m", "3h", "2d": how long ago, in the shortest unit; empty for an unreadable date. */
export function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(1, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

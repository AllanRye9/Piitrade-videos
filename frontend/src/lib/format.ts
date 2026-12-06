/** Number and date formatting shared by the pages. */

/** 1234 -> "1.2K", 2500000 -> "2.5M". */
export function compactCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(n));
}

/** "9-13" for this year, "2025-9-13" for an older one. Empty for an unreadable date. */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const md = `${d.getMonth() + 1}-${d.getDate()}`;
  return d.getFullYear() === new Date().getFullYear() ? md : `${d.getFullYear()}-${md}`;
}

/**
 * "just now", "5m", "3h", "2d". Empty for an unreadable date. With `showDateAfterDays`, anything older than that
 * many days is shown as a date (see shortDate) instead of a day count.
 */
export function timeAgo(iso: string, showDateAfterDays = Infinity): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * showDateAfterDays) return `${Math.floor(s / 86400)}d`;
  return showDateAfterDays === Infinity ? `${Math.floor(s / 86400)}d` : shortDate(iso);
}

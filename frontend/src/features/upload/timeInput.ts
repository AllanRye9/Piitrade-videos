/**
 * Reads a time typed by the person: "90", "90.5", "1:30", "1:30.5" or "1:02:03" → seconds.
 * Returns null for anything else (so the box can keep showing the last good value).
 */
export function parseTimeInput(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  const parts = text.split(':');
  if (parts.length > 3) return null;
  let total = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    // Only the last part may have a fraction; the others are whole numbers.
    const ok = i === parts.length - 1 ? /^\d+(\.\d+)?$/.test(part) : /^\d+$/.test(part);
    if (!ok) return null;
    total = total * 60 + Number(part);
  }
  if (!Number.isFinite(total)) return null;
  // Minutes and seconds past 59 are only allowed in the leading part ("90" or "90:00" is fine, "1:75" is not).
  if (parts.length > 1) {
    for (let i = 1; i < parts.length; i++) if (Number(parts[i]) >= 60) return null;
  }
  return total;
}

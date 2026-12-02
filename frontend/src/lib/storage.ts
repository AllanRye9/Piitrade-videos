/**
 * Browser storage can throw (Safari private mode, storage blocked by a setting, quota full). These helpers fall back to
 * memory for the life of the page, so a request or a render never fails just because storage is unavailable.
 */
const memoryStore = new Map<string, string>();

export function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return memoryStore.get(key) ?? null;
  }
}

export function writeKey(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    if (value === null) memoryStore.delete(key);
    else memoryStore.set(key, value);
  }
}

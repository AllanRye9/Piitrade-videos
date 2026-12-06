/**
 * Keeps the answer to an expensive lookup for a short time and makes sure only one lookup runs at once.
 *
 *  - Within `ttlMs` of a successful lookup, the saved answer is returned without asking again.
 *  - While a lookup is running, everyone who asks for the same key waits for that one lookup (so a burst of requests
 *    costs the database one query, not hundreds).
 *  - If a lookup fails and an older answer exists, the older answer is returned (and the next request tries again);
 *    with no older answer the failure is passed on.
 */
export class TtlCache<T> {
  private readonly values = new Map<string, { value: T; storedAt: number }>();
  private readonly running = new Map<string, Promise<T>>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 100
  ) {}

  async get(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const saved = this.values.get(key);
    if (saved && this.now() - saved.storedAt < ttlMs) return saved.value;

    const inFlight = this.running.get(key);
    if (inFlight) return inFlight;

    const lookup = (async () => {
      try {
        const value = await load();
        this.store(key, value);
        return value;
      } catch (error) {
        if (saved) return saved.value; // serve the older answer rather than fail
        throw error;
      } finally {
        this.running.delete(key);
      }
    })();
    this.running.set(key, lookup);
    return lookup;
  }

  /** Forgets everything (tests, or after an admin change). */
  clear(): void {
    this.values.clear();
  }

  private store(key: string, value: T): void {
    this.values.delete(key); // re-insert so the oldest entry is always first
    this.values.set(key, { value, storedAt: this.now() });
    while (this.values.size > this.maxEntries) {
      const oldest = this.values.keys().next().value;
      if (oldest === undefined) break;
      this.values.delete(oldest);
    }
  }
}

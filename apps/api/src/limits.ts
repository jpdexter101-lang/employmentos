/**
 * A small per-person rate limit, kept in memory. Enough for one server; a
 * shared store replaces it if the API ever runs as more than one process.
 * Limits that protect money (AI calls) are counted from the database instead.
 */
export function createLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return {
    /** True if this person may go ahead (and counts it); false if they are over the limit. */
    take(key: string): boolean {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(t);
      hits.set(key, recent);
      if (hits.size > 10_000) for (const [k, v] of hits) if (!v.some((x) => t - x < windowMs)) hits.delete(k);
      return true;
    },
  };
}

export const HOUR = 60 * 60 * 1000;
export const TOO_MANY = "You have done that a lot in the last hour. Wait a while, then try again.";

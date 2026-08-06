export interface TimedRange {
  id: string;
}

/**
 * Immutable bucket index for timeline visibility queries. Long objects are
 * stored separately so a malformed multi-hour Hold cannot populate millions
 * of buckets.
 */
export class TimeBucketIndex<T extends TimedRange> {
  private readonly buckets = new Map<number, T[]>();
  private readonly longItems: T[] = [];

  constructor(
    items: readonly T[],
    private readonly startOf: (item: T) => number,
    private readonly endOf: (item: T) => number,
    private readonly bucketUs = 5_000_000,
    private readonly maxBucketsPerItem = 512,
  ) {
    if (!Number.isSafeInteger(bucketUs) || bucketUs <= 0) throw new Error("bucketUs must be positive");
    for (const item of items) {
      const first = Math.floor(startOf(item) / bucketUs);
      const last = Math.floor(endOf(item) / bucketUs);
      if (last - first + 1 > maxBucketsPerItem) {
        this.longItems.push(item);
        continue;
      }
      for (let bucket = first; bucket <= last; bucket += 1) {
        const entries = this.buckets.get(bucket);
        if (entries) entries.push(item);
        else this.buckets.set(bucket, [item]);
      }
    }
  }

  query(startUs: number, endUs: number): T[] {
    if (endUs < startUs) return [];
    const first = Math.floor(startUs / this.bucketUs);
    const last = Math.floor(endUs / this.bucketUs);
    const seen = new Set<string>();
    const result: T[] = [];
    const include = (item: T) => {
      if (seen.has(item.id) || this.endOf(item) < startUs || this.startOf(item) > endUs) return;
      seen.add(item.id);
      result.push(item);
    };
    for (let bucket = first; bucket <= last; bucket += 1) {
      for (const item of this.buckets.get(bucket) ?? []) include(item);
    }
    for (const item of this.longItems) include(item);
    return result;
  }
}

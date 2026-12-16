const EPHEMERAL_KEY_FIELDS: ReadonlySet<string> = new Set([
  "timestamp",
  "time",
  "frame",
  "frameIndex",
  "nonce",
  "debugId",
  "instanceId",
  "ephemeralId",
  "renderPassId",
  "commandId"
]);

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return String(value);
    if (Object.is(value, -0) || Math.abs(value) < 1e-12) return 0;
    return Number(value.toPrecision(10));
  }
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (ArrayBuffer.isView(value)) {
    const view = value as unknown as ArrayLike<number>;
    const out: number[] = [];
    for (let i = 0; i < view.length; i += 1) out.push(canonicalizeValue(view[i]) as number);
    return out;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      if (EPHEMERAL_KEY_FIELDS.has(key)) continue;
      const entry = record[key];
      if (entry === undefined) continue;
      out[key] = canonicalizeValue(entry);
    }
    return out;
  }
  return String(value);
}

/**
 * Produces a deterministic cache key for WebGPU shader modules and render
 * pipelines, stripping ephemeral per-frame fields and float-precision jitter
 * so equivalent material/state descriptors always hit the same cache entry.
 */
export function canonicalizeWebGPUPipelineKey(input: string | Record<string, unknown>): string {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try {
        return JSON.stringify(canonicalizeValue(JSON.parse(trimmed)));
      } catch {
        // Non-JSON string key: normalize whitespace below.
      }
    }
    return trimmed.replace(/\s+/g, " ");
  }
  return JSON.stringify(canonicalizeValue(input));
}

export interface WebGPUPipelineCacheOptions<T = unknown> {
  /** Optional upper bound on retained entries; LRU entry is evicted when exceeded. */
  readonly maxEntries?: number;
  /** Optional hook invoked when an entry is evicted, deleted, or cleared. */
  readonly onEvict?: (value: T, key: string) => void;
}

/**
 * Canonicalizing, optionally bounded WebGPU pipeline/shader-module cache.
 * Eliminates cache-key drift from unsorted object keys, float jitter, or
 * ephemeral per-frame annotations.
 */
export class WebGPUPipelineCache<T = unknown> {
  private readonly cache = new Map<string, T>();
  private readonly maxEntries: number;
  private readonly onEvict?: (value: T, key: string) => void;
  private hitCount = 0;
  private missCount = 0;

  constructor(options: WebGPUPipelineCacheOptions<T> = {}) {
    const limit = options.maxEntries;
    this.maxEntries = typeof limit === "number" && Number.isFinite(limit) && limit > 0
      ? Math.floor(limit)
      : Number.POSITIVE_INFINITY;
    this.onEvict = options.onEvict;
  }

  get size(): number {
    return this.cache.size;
  }

  get hits(): number {
    return this.hitCount;
  }

  get misses(): number {
    return this.missCount;
  }

  has(key: string | Record<string, unknown>): boolean {
    return this.cache.has(canonicalizeWebGPUPipelineKey(key));
  }

  get(key: string | Record<string, unknown>): T | undefined {
    const canonical = canonicalizeWebGPUPipelineKey(key);
    const existing = this.cache.get(canonical);
    if (existing !== undefined) {
      this.cache.delete(canonical);
      this.cache.set(canonical, existing);
    }
    return existing;
  }

  getOrCreate(key: string, create: () => T): T {
    return this.getOrCreateCanonical(key, create);
  }

  getOrCreateCanonical(descriptor: string | Record<string, unknown>, create: () => T): T {
    const canonical = canonicalizeWebGPUPipelineKey(descriptor);
    const existing = this.cache.get(canonical);
    if (existing !== undefined) {
      this.hitCount += 1;
      // Refresh LRU recency.
      this.cache.delete(canonical);
      this.cache.set(canonical, existing);
      return existing;
    }
    this.missCount += 1;
    const value = create();
    this.cache.set(canonical, value);
    this.evictIfNeeded();
    return value;
  }

  delete(key: string | Record<string, unknown>): boolean {
    const canonical = canonicalizeWebGPUPipelineKey(key);
    const existing = this.cache.get(canonical);
    if (existing === undefined) return false;
    this.cache.delete(canonical);
    this.onEvict?.(existing, canonical);
    return true;
  }

  clear(): void {
    if (this.onEvict) {
      for (const [key, value] of this.cache) this.onEvict(value, key);
    }
    this.cache.clear();
  }

  dispose(): void {
    this.clear();
    this.hitCount = 0;
    this.missCount = 0;
  }

  private evictIfNeeded(): void {
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestValue = this.cache.get(oldestKey)!;
      this.cache.delete(oldestKey);
      this.onEvict?.(oldestValue, oldestKey);
    }
  }
}

export interface DestroyableGPUResource {
  destroy?(): void;
  dispose?(): void;
  readonly disposed?: boolean;
}

export interface WebGPURingResourcePoolOptions {
  /** Maximum idle resources retained per canonical bucket key (default 4). */
  readonly capacityPerBucket?: number;
  /** Maximum distinct bucket keys retained before LRU bucket eviction (default 32). */
  readonly maxBuckets?: number;
}

function destroyPoolResource(resource: DestroyableGPUResource): void {
  if (typeof resource.destroy === "function") resource.destroy();
  else if (typeof resource.dispose === "function" && !resource.disposed) resource.dispose();
}

/**
 * Deterministic fixed-capacity ring pool for transient WebGPU buffers and
 * textures. Reuses idle slots within each canonical bucket and immediately
 * destroys overflow or superseded buckets on resize / quality step-down so live
 * GPU buffer/texture counts remain strictly bounded.
 */
export class WebGPURingResourcePool<T extends DestroyableGPUResource = DestroyableGPUResource> {
  private readonly buckets = new Map<string, T[]>();
  private readonly capacityPerBucket: number;
  private readonly maxBuckets: number;
  private allocated = 0;
  private recycled = 0;
  private destroyed = 0;

  constructor(options: WebGPURingResourcePoolOptions = {}) {
    this.capacityPerBucket = Math.max(1, Math.floor(options.capacityPerBucket ?? 4));
    this.maxBuckets = Math.max(1, Math.floor(options.maxBuckets ?? 32));
  }

  get pooledCount(): number {
    let total = 0;
    for (const ring of this.buckets.values()) total += ring.length;
    return total;
  }

  get bucketCount(): number {
    return this.buckets.size;
  }

  get allocatedCount(): number {
    return this.allocated;
  }

  get recycledCount(): number {
    return this.recycled;
  }

  get destroyedCount(): number {
    return this.destroyed;
  }

  acquire(bucketKey: string | Record<string, unknown>, create: () => T): T {
    const key = canonicalizeWebGPUPipelineKey(bucketKey);
    const ring = this.buckets.get(key);
    if (ring && ring.length > 0) {
      // Touch bucket recency.
      this.buckets.delete(key);
      this.buckets.set(key, ring);
      const resource = ring.shift()!;
      if (!resource.disposed) {
        this.recycled += 1;
        return resource;
      }
    }
    this.allocated += 1;
    return create();
  }

  release(bucketKey: string | Record<string, unknown>, resource: T): void {
    if (resource.disposed) return;
    const key = canonicalizeWebGPUPipelineKey(bucketKey);
    let ring = this.buckets.get(key);
    if (!ring) {
      ring = [];
      this.buckets.set(key, ring);
      this.evictExcessBuckets();
    } else {
      this.buckets.delete(key);
      this.buckets.set(key, ring);
    }
    if (ring.length >= this.capacityPerBucket) {
      // Fixed-capacity ring: destroy overflow immediately so live residency never drifts.
      destroyPoolResource(resource);
      this.destroyed += 1;
      return;
    }
    ring.push(resource);
  }

  retireBucket(bucketKey: string | Record<string, unknown>): number {
    const key = canonicalizeWebGPUPipelineKey(bucketKey);
    const ring = this.buckets.get(key);
    if (!ring) return 0;
    this.buckets.delete(key);
    let removed = 0;
    for (const resource of ring) {
      destroyPoolResource(resource);
      this.destroyed += 1;
      removed += 1;
    }
    return removed;
  }

  dispose(): void {
    for (const ring of this.buckets.values()) {
      for (const resource of ring) {
        destroyPoolResource(resource);
        this.destroyed += 1;
      }
    }
    this.buckets.clear();
  }

  private evictExcessBuckets(): void {
    while (this.buckets.size > this.maxBuckets) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.retireBucket(oldestKey);
    }
  }
}

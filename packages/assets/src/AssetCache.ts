import { AssetHandle } from "./AssetHandle";
import { redactAssetMessage, requestIdentityDetails, type AssetRequestOptions } from "./AssetLoader";

/**
 * Module-private issuer used by AssetManager, whose keys are already derived
 * from the effective request identity. Not exported from the package entry.
 * @internal
 */
export const issueAssetCacheKey: unique symbol = Symbol("AssetCache.issueKey");
/** @internal Retire an owner-issued key once the owner has no entry or flight for it. */
export const retireAssetCacheKey: unique symbol = Symbol("AssetCache.retireKey");

/**
 * Thrown when a raw cache operation uses a key the cache did not issue.
 *
 * @example
 * import { AssetCache, AssetCacheKeyError } from "@aura3d/engine/assets";
 *
 * const cache = new AssetCache();
 * try {
 *   cache.get("https://cdn.example.com/models/robot.glb"); // a raw URL is not an issued key
 * } catch (error) {
 *   if (error instanceof AssetCacheKeyError) console.warn(error.code); // "ASSET_CACHE_KEY_UNISSUED"
 * }
 */
export class AssetCacheKeyError extends TypeError {
  readonly code = "ASSET_CACHE_KEY_UNISSUED" as const;
  constructor() {
    // Never echo the caller key: raw keys are frequently URLs with credentials.
    super("ASSET_CACHE_KEY_UNISSUED: AssetCache keys must come from AssetCache.keyFor(url, requestOptions)");
    this.name = "AssetCacheKeyError";
  }
}

interface CacheEntry<T> {
  readonly handle: AssetHandle<T>;
}

/**
 * A point-in-time count of an {@link AssetCache}: settled entries, loads still in flight, and the distinct
 * keys across both. The keys are opaque identities with any URL-like text redacted, so the snapshot is safe to log.
 */
export interface AssetCacheSnapshot {
  readonly cachedEntries: number;
  readonly inFlightEntries: number;
  readonly totalEntries: number;
  readonly keys: readonly string[];
}

/**
 * Handle cache partitioned by effective request context. Keys are opaque and
 * must be issued by {@link AssetCache.keyFor}, which hashes the resolved URL
 * together with credentials, headers, security context, integrity and limits;
 * arbitrary caller strings (for example a bare URL shared by two
 * authentication contexts) are rejected so two contexts cannot alias.
 *
 * @example
 * import { AssetCache, AssetHandle } from "@aura3d/engine/assets";
 *
 * const cache = new AssetCache();
 * const url = "https://cdn.example.com/shaders/water.wgsl";
 * const key = await cache.keyFor(url, { credentials: "omit" });
 * cache.set(key, new AssetHandle({ id: "water", url, type: "shader", value: "// wgsl source" }));
 * console.log(cache.get<string>(key)?.value, cache.snapshot().cachedEntries); // "// wgsl source" 1
 */
export class AssetCache {
  private readonly entries = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<AssetHandle<unknown>>>();
  private readonly issued = new Set<string>();
  /** Keys that never permit sharing; forgotten once their entry is gone. */
  private readonly unshared = new Set<string>();

  /**
   * Issue the cache key for an effective request context. Requests whose
   * context cannot be shared safely (ambient credentials without an explicit
   * `securityContext`, or no secure hashing) receive a unique key, so they never
   * reuse another caller's entry.
   */
  async keyFor(url: string, options: AssetRequestOptions = {}): Promise<string> {
    if (typeof url !== "string" || !url) throw new TypeError("AssetCache.keyFor requires a resolved asset URL");
    const identity = await requestIdentityDetails(options, url);
    this.issued.add(identity.key);
    if (!identity.reusable) this.unshared.add(identity.key);
    return identity.key;
  }

  /** @internal Admit a key already derived from an effective request identity. */
  [issueAssetCacheKey](key: string): string {
    this.issued.add(key);
    return key;
  }

  /** @internal */
  [retireAssetCacheKey](key: string): void {
    if (this.entries.has(key) || this.inFlight.has(key)) return;
    this.issued.delete(key);
    this.unshared.delete(key);
  }

  private checked(key: string): string {
    if (typeof key !== "string" || !this.issued.has(key)) throw new AssetCacheKeyError();
    return key;
  }

  private forgetIfUnused(key: string): void {
    if (this.entries.has(key) || this.inFlight.has(key)) return;
    if (this.unshared.delete(key)) this.issued.delete(key);
  }

  /** True when `key` was issued by this cache and has a settled entry or a load in flight. Never throws. */
  has(key: string): boolean {
    if (!this.issued.has(key)) return false;
    return this.entries.has(key) || this.inFlight.has(key);
  }

  /**
   * The settled handle for an issued key, or `undefined`. A handle that was disposed is dropped from the cache
   * and reported as missing. Throws {@link AssetCacheKeyError} for a key this cache did not issue.
   */
  get<T>(key: string): AssetHandle<T> | undefined {
    this.checked(key);
    const entry = this.entries.get(key);
    if (!entry || entry.handle.disposed) {
      if (entry) {
        this.entries.delete(key);
        this.forgetIfUnused(key);
      }
      return undefined;
    }

    return entry.handle as AssetHandle<T>;
  }

  /** The pending load registered for an issued key, if any. Throws {@link AssetCacheKeyError} for other keys. */
  getInFlight<T>(key: string): Promise<AssetHandle<T>> | undefined {
    this.checked(key);
    return this.inFlight.get(key) as Promise<AssetHandle<T>> | undefined;
  }

  /** Store a settled handle under an issued key, replacing any earlier entry. The cache does not retain or release the handle. */
  set<T>(key: string, handle: AssetHandle<T>): void {
    this.checked(key);
    this.entries.set(key, { handle: handle as unknown as AssetHandle<unknown> });
  }

  /**
   * Register a pending load. When it resolves, the handle becomes the settled entry unless `cacheResolved` is
   * `false`, the handle is already disposed, or the pending entry was cleared or replaced meanwhile. A rejection removes it.
   */
  setInFlight<T>(key: string, promise: Promise<AssetHandle<T>>, options: { readonly cacheResolved?: boolean } = {}): void {
    this.checked(key);
    this.inFlight.set(key, promise as Promise<AssetHandle<unknown>>);
    promise
      .then((handle) => {
        // A cleared or replaced generation must never repopulate the cache.
        if (this.inFlight.get(key) !== promise) return;
        if (options.cacheResolved === false) return;
        this.inFlight.delete(key);
        if (!handle.disposed && this.issued.has(key)) this.set(key, handle);
        this.forgetIfUnused(key);
      }, () => {
        if (this.inFlight.get(key) === promise) this.inFlight.delete(key);
        this.forgetIfUnused(key);
      });
  }

  /** Remove a pending load. With `expected`, removes it only if that exact promise is still registered. Returns whether one was removed. */
  deleteInFlight<T>(key: string, expected?: Promise<AssetHandle<T>>): boolean {
    if (!this.issued.has(key)) return false;
    if (expected && this.inFlight.get(key) !== expected) return false;
    const deleted = this.inFlight.delete(key);
    this.forgetIfUnused(key);
    return deleted;
  }

  /** Remove the settled entry only if it still holds `expected`. Returns whether it was removed. */
  deleteHandle<T>(key: string, expected: AssetHandle<T>): boolean {
    if (this.entries.get(key)?.handle !== expected) return false;
    const deleted = this.entries.delete(key);
    this.forgetIfUnused(key);
    return deleted;
  }

  /** Remove the settled entry for `key` without releasing its handle. Returns whether one existed. */
  delete(key: string): boolean {
    const deleted = this.entries.delete(key);
    this.forgetIfUnused(key);
    return deleted;
  }

  /** Drop every settled and pending entry without releasing any handle. Loads already running keep their subscribers but no longer populate the cache. */
  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
    for (const key of this.unshared) this.issued.delete(key);
    this.unshared.clear();
  }

  /** Operational keys are opaque issued identities; use the redacted snapshot for diagnostics. */
  keys(): readonly string[] {
    return [...new Set([...this.entries.keys(), ...this.inFlight.keys()])];
  }

  /** Entry counts and redacted keys for diagnostics. */
  snapshot(): AssetCacheSnapshot {
    const keys = this.keys();
    return {
      cachedEntries: this.entries.size,
      inFlightEntries: this.inFlight.size,
      totalEntries: keys.length,
      keys: keys.map((key) => redactAssetMessage(key, key))
    };
  }
}

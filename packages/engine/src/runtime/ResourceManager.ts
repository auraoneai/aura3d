import { redactAssetUrl } from "@aura3d/assets/browser";
import { sanitizeDiagnosticText } from "../agent-api/sanitizeDiagnostics.js";

/**
 * What a resource is, recorded on its descriptor and record. Only `"json"` changes behaviour: the built-in loader
 * parses the response as JSON, and returns an `ArrayBuffer` for every other kind.
 */
export type AuraResourceKind = "gltf" | "glb" | "texture" | "audio" | "json" | "binary" | "other";

/**
 * Life-cycle state of one resource record: `"idle"` before its first load, `"loading"` while the loader runs,
 * `"ready"` once it resolved, `"error"` once it rejected, `"disposed"` after `dispose` or the last `release`.
 */
export type AuraResourceStatus = "idle" | "loading" | "ready" | "error" | "disposed";

/**
 * Describes one resource for `AuraResourceManager`: a unique `id`, its kind, and either a `url` for the built-in
 * `fetch` loader or a custom `load` function. Pass the same descriptor (or one with the same `id`) to share the
 * cached resource.
 */
export interface AuraResourceDescriptor<TResource = unknown> {
  /** Cache key. Two descriptors with the same id are the same resource. */
  readonly id: string;
  /**
   * Fetched by the built-in loader when `load` is absent. Query strings and credentials are removed from it in error
   * text.
   */
  readonly url?: string;
  readonly kind: AuraResourceKind;
  /** Free-form data copied to the record, for example a byte budget or a label. */
  readonly metadata?: Readonly<Record<string, unknown>>;
  /** Custom loader, sync or async. `signal` aborts when the resource is disposed while loading. */
  load?(descriptor: AuraResourceDescriptor<TResource>, signal: AbortSignal): Promise<TResource> | TResource;
  /** Called once with the loaded resource when it is disposed, to free GPU or audio objects. */
  dispose?(resource: TResource, descriptor: AuraResourceDescriptor<TResource>): void | Promise<void>;
}

/**
 * A read-only snapshot of one resource in the manager: its status, counters, timestamps and, while ready, the
 * resource itself. Snapshots are copies; read `manager.record(id)` again to see a later state.
 */
export interface AuraResourceRecord<TResource = unknown> {
  readonly id: string;
  readonly kind: AuraResourceKind;
  readonly url?: string;
  readonly status: AuraResourceStatus;
  /** Outstanding `acquire` calls not yet matched by `release`. */
  readonly refCount: number;
  /** How many times the loader ran for this record, including failed attempts. */
  readonly loadCount: number;
  /** `preload`/`acquire` calls answered from the ready resource or from a load already in flight. */
  readonly cacheHits: number;
  /**
   * Size in bytes when the resource is an `ArrayBuffer`, a typed array, a `Blob` or a string (UTF-8); otherwise
   * absent.
   */
  readonly byteSize?: number;
  /** `Date.now()` (milliseconds since the epoch) when the last load resolved. */
  readonly loadedAt?: number;
  /** `Date.now()` (milliseconds since the epoch) when the resource was disposed. */
  readonly disposedAt?: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly resource?: TResource;
  /** Message of the last failed load, with URL query strings and credentials removed. */
  readonly error?: string;
}

/**
 * A countable summary of a resource manager at one moment: how many records exist, how many are ready, loading,
 * failed and disposed, the total cache hits, and the records themselves. Serializable as long as the resources are.
 */
export interface AuraResourceManagerEvidence {
  readonly kind: "aura-resource-manager-evidence";
  readonly total: number;
  readonly ready: number;
  readonly loading: number;
  readonly errors: number;
  readonly disposed: number;
  readonly cacheHits: number;
  readonly records: readonly AuraResourceRecord[];
}

interface MutableResourceRecord<TResource = unknown> {
  descriptor: AuraResourceDescriptor<TResource>;
  status: AuraResourceStatus;
  refCount: number;
  loadCount: number;
  cacheHits: number;
  byteSize?: number;
  loadedAt?: number;
  disposedAt?: number;
  resource?: TResource;
  error?: string;
  pending?: Promise<TResource>;
  abortController?: AbortController;
}

/**
 * A reference-counted cache of loaded resources keyed by descriptor `id`. `preload` loads without taking a reference,
 * `acquire` loads and takes one, and `release` gives one back and disposes the resource when none is left. Made by
 * `createResourceManager`.
 */
export interface AuraResourceManager {
  /** A fresh summary of every record, rebuilt on each read. */
  readonly evidence: AuraResourceManagerEvidence;
  /**
   * Loads the resource once and caches it. Concurrent and later calls for the same id share the first load. Rejects
   * with the loader's error and marks the record `"error"`; calling again retries.
   */
  preload<TResource>(descriptor: AuraResourceDescriptor<TResource>): Promise<TResource>;
  /** `preload` plus one reference. Pair every `acquire` with a `release`. */
  acquire<TResource>(descriptor: AuraResourceDescriptor<TResource>): Promise<TResource>;
  /**
   * Gives back one reference. When the count is 0 afterwards and the resource is ready, it is disposed, which also
   * applies to a resource that was only preloaded. Resolves with the record, or `undefined` for an unknown id.
   */
  release(id: string): Promise<AuraResourceRecord | undefined>;
  /** The loaded resource, or `undefined` when the id is unknown, still loading, failed or disposed. */
  get<TResource = unknown>(id: string): TResource | undefined;
  /** A snapshot of one record, or `undefined` for an unknown id. */
  record(id: string): AuraResourceRecord | undefined;
  /** Snapshots of every record, including disposed ones, in first-use order. */
  records(): readonly AuraResourceRecord[];
  /**
   * Disposes one resource now, whatever its reference count: calls the descriptor's `dispose` with the loaded
   * resource and aborts the signal of a load in progress. A load still in flight is only signalled, so wait for it to
   * settle first when the loader ignores the signal.
   */
  dispose(id: string): Promise<AuraResourceRecord | undefined>;
  /** Disposes every resource one after another and resolves with the final summary. */
  disposeAll(): Promise<AuraResourceManagerEvidence>;
}

/**
 * Creates an empty resource cache with reference counting. Nothing is loaded until `preload` or `acquire` is called.
 * The built-in loader uses `fetch` and returns parsed JSON for kind `"json"` and an `ArrayBuffer` otherwise; it
 * rejects when the descriptor has neither `url` nor `load`, or on a non-2xx response. The caller owns the manager and
 * should call `disposeAll()` when done.
 *
 * @example
 * import { createResourceManager } from "@aura3d/engine/devtools";
 *
 * const resources = createResourceManager();
 * const level = await resources.acquire<{ name: string }>({ id: "level-1", kind: "json", url: "/levels/level-1.json" });
 * console.log(level.name, resources.record("level-1")?.status); // "ready"
 * await resources.release("level-1"); // last reference: the resource is disposed
 * console.log(resources.evidence.disposed); // 1
 */
export function createResourceManager(): AuraResourceManager {
  const records = new Map<string, MutableResourceRecord>();

  const publicRecord = (record: MutableResourceRecord): AuraResourceRecord => ({
    id: record.descriptor.id,
    kind: record.descriptor.kind,
    ...(record.descriptor.url ? { url: record.descriptor.url } : {}),
    status: record.status,
    refCount: record.refCount,
    loadCount: record.loadCount,
    cacheHits: record.cacheHits,
    ...(record.byteSize !== undefined ? { byteSize: record.byteSize } : {}),
    ...(record.loadedAt !== undefined ? { loadedAt: record.loadedAt } : {}),
    ...(record.disposedAt !== undefined ? { disposedAt: record.disposedAt } : {}),
    ...(record.descriptor.metadata ? { metadata: record.descriptor.metadata } : {}),
    ...(record.resource !== undefined ? { resource: record.resource } : {}),
    ...(record.error ? { error: record.error } : {})
  });

  const evidence = (): AuraResourceManagerEvidence => {
    const publicRecords = [...records.values()].map(publicRecord);
    return {
      kind: "aura-resource-manager-evidence",
      total: publicRecords.length,
      ready: publicRecords.filter((record) => record.status === "ready").length,
      loading: publicRecords.filter((record) => record.status === "loading").length,
      errors: publicRecords.filter((record) => record.status === "error").length,
      disposed: publicRecords.filter((record) => record.status === "disposed").length,
      cacheHits: publicRecords.reduce((sum, record) => sum + record.cacheHits, 0),
      records: publicRecords
    };
  };

  const loadDefault = async <TResource>(descriptor: AuraResourceDescriptor<TResource>, signal: AbortSignal): Promise<TResource> => {
    const safeId = redactAssetUrl(descriptor.id);
    if (!descriptor.url) throw new Error(`Resource "${safeId}" requires either a url or custom load() function.`);
    if (typeof fetch !== "function") throw new Error(`Resource "${safeId}" cannot load because fetch is unavailable.`);
    const response = await fetch(descriptor.url, { signal });
    if (!response.ok) throw new Error(`Resource "${safeId}" failed to load ${redactAssetUrl(descriptor.url)}: HTTP ${response.status}.`);
    if (descriptor.kind === "json") return await response.json() as TResource;
    return await response.arrayBuffer() as TResource;
  };

  const ensureRecord = <TResource>(descriptor: AuraResourceDescriptor<TResource>): MutableResourceRecord<TResource> => {
    const existing = records.get(descriptor.id) as MutableResourceRecord<TResource> | undefined;
    if (existing && existing.status !== "disposed") return existing;
    const next: MutableResourceRecord<TResource> = {
      descriptor,
      status: "idle",
      refCount: 0,
      loadCount: 0,
      cacheHits: 0
    };
    records.set(descriptor.id, next as MutableResourceRecord);
    return next;
  };

  const disposeRecord = async (record: MutableResourceRecord): Promise<AuraResourceRecord> => {
    if (record.status === "disposed") return publicRecord(record);
    record.abortController?.abort();
    if (record.resource !== undefined && record.descriptor.dispose) {
      await record.descriptor.dispose(record.resource, record.descriptor);
    }
    record.pending = undefined;
    record.resource = undefined;
    record.error = undefined;
    record.refCount = 0;
    record.status = "disposed";
    record.disposedAt = Date.now();
    return publicRecord(record);
  };

  const manager: AuraResourceManager = {
    get evidence() {
      return evidence();
    },
    async preload<TResource>(descriptor: AuraResourceDescriptor<TResource>): Promise<TResource> {
      const record = ensureRecord(descriptor);
      if (record.status === "ready" && record.resource !== undefined) {
        record.cacheHits += 1;
        return record.resource;
      }
      if (record.pending) {
        record.cacheHits += 1;
        return await record.pending;
      }
      record.abortController = new AbortController();
      record.status = "loading";
      record.error = undefined;
      record.loadCount += 1;
      record.pending = Promise.resolve()
        .then(() => descriptor.load ? descriptor.load(descriptor, record.abortController!.signal) : loadDefault(descriptor, record.abortController!.signal))
        .then((resource) => {
          record.resource = resource;
          record.byteSize = inferByteSize(resource);
          record.loadedAt = Date.now();
          record.status = "ready";
          record.pending = undefined;
          return resource;
        })
        .catch((error: unknown) => {
          record.status = "error";
          const message = error instanceof Error ? error.message : String(error);
          record.error = sanitizeDiagnosticText(descriptor.url
            ? message.split(descriptor.url).join(redactAssetUrl(descriptor.url))
            : message);
          record.pending = undefined;
          throw error;
        });
      return await record.pending;
    },
    async acquire<TResource>(descriptor: AuraResourceDescriptor<TResource>): Promise<TResource> {
      const resource = await manager.preload(descriptor);
      const record = ensureRecord(descriptor);
      record.refCount += 1;
      return resource;
    },
    async release(id: string): Promise<AuraResourceRecord | undefined> {
      const record = records.get(id);
      if (!record) return undefined;
      record.refCount = Math.max(0, record.refCount - 1);
      if (record.refCount === 0 && record.status === "ready") return await disposeRecord(record);
      return publicRecord(record);
    },
    get<TResource = unknown>(id: string): TResource | undefined {
      return records.get(id)?.resource as TResource | undefined;
    },
    record(id: string): AuraResourceRecord | undefined {
      const record = records.get(id);
      return record ? publicRecord(record) : undefined;
    },
    records(): readonly AuraResourceRecord[] {
      return [...records.values()].map(publicRecord);
    },
    async dispose(id: string): Promise<AuraResourceRecord | undefined> {
      const record = records.get(id);
      return record ? await disposeRecord(record) : undefined;
    },
    async disposeAll(): Promise<AuraResourceManagerEvidence> {
      for (const record of records.values()) await disposeRecord(record);
      return evidence();
    }
  };

  return manager;
}

function inferByteSize(resource: unknown): number | undefined {
  if (resource instanceof ArrayBuffer) return resource.byteLength;
  if (ArrayBuffer.isView(resource)) return resource.byteLength;
  if (typeof Blob !== "undefined" && resource instanceof Blob) return resource.size;
  if (typeof resource === "string") return new TextEncoder().encode(resource).byteLength;
  return undefined;
}

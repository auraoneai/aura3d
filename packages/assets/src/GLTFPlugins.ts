import type { GLTFAsset, GLTFJson } from "./GLTFLoader";
import { getGLTFExtensionSupport } from "./GLTFExtensionSupport";

export interface GLTFExtensionParser {
  readonly json: GLTFJson;
  readonly signal?: AbortSignal;
  /** Previously parsed dependencies, in execution order. */
  readonly results: ReadonlyMap<string, unknown>;
  /** Share one pending or completed dependency per key within this plugin and document. */
  resolve<T>(key: string, load: () => T | Promise<T>): Promise<T>;
}

export interface GLTFExtensionPlugin {
  /** Called once per document. Node/primitive references remain available on parser.json. */
  parse(payload: unknown): unknown | Promise<unknown>;
  afterLoad?(asset: GLTFAsset): void | Promise<void>;
  /** Runs in reverse initialization order on disposal, failure, or cancellation. */
  dispose?(): void;
}

export type GLTFExtensionFactory = (parser: GLTFExtensionParser) => GLTFExtensionPlugin;

export interface GLTFExtensionOptions {
  /** Lower values run first among ready plugins, ties follow registration order. */
  readonly order?: number;
  readonly dependencies?: readonly string[];
}

interface Registration {
  readonly name: string;
  readonly factory: GLTFExtensionFactory;
  readonly order: number;
  readonly dependencies: readonly string[];
}

export class GLTFPluginRegistry {
  private readonly entries = new Map<string, Registration>();

  register(name: string, factory: GLTFExtensionFactory, options: GLTFExtensionOptions): () => void {
    if (!name.trim() || !Number.isFinite(options.order ?? 0)) throw new Error("Invalid glTF extension registration");
    if (this.entries.has(name) || getGLTFExtensionSupport(name).status !== "unsupported") {
      throw new Error(`glTF extension already registered: ${name}`);
    }
    const entry = { name, factory, order: options.order ?? 0, dependencies: [...(options.dependencies ?? [])] };
    this.entries.set(name, entry);
    return () => { if (this.entries.get(name) === entry) this.entries.delete(name); };
  }

  snapshot(): readonly Registration[] {
    return [...this.entries.values()].sort((a, b) => a.order - b.order);
  }
}

export class GLTFPluginSession {
  readonly results = new Map<string, unknown>();
  private readonly plugins: GLTFExtensionPlugin[] = [];

  async parse(entries: readonly Registration[], json: GLTFJson, signal?: AbortSignal): Promise<void> {
    const needed = new Set([...(json.extensionsUsed ?? []), ...(json.extensionsRequired ?? [])]);
    const registry = new Map(entries.map((entry) => [entry.name, entry]));
    for (const name of needed) {
      for (const dependency of registry.get(name)?.dependencies ?? []) {
        if (!registry.has(dependency)) throw new Error(`Missing glTF plugin dependency ${dependency} for ${name}`);
        needed.add(dependency);
      }
    }
    const pending = entries.filter((entry) => needed.has(entry.name));
    while (pending.length) {
      signal?.throwIfAborted();
      const index = pending.findIndex((entry) => entry.dependencies.every((name) => this.results.has(name)));
      if (index < 0) throw new Error(`Circular glTF plugin dependencies: ${pending.map((entry) => entry.name).join(", ")}`);
      const entry = pending.splice(index, 1)[0]!;
      const cache = new Map<string, Promise<unknown>>();
      const plugin = entry.factory({
        json, signal, results: this.results,
        resolve<T>(key: string, load: () => T | Promise<T>): Promise<T> {
          signal?.throwIfAborted();
          if (!cache.has(key)) cache.set(key, Promise.resolve().then(load));
          return cache.get(key)! as Promise<T>;
        }
      });
      this.plugins.push(plugin);
      const payload = (json.extensions as Record<string, unknown> | undefined)?.[entry.name];
      this.results.set(entry.name, await cancellable(plugin.parse(payload), signal));
    }
  }

  async afterLoad(asset: GLTFAsset, signal?: AbortSignal): Promise<void> {
    for (const plugin of this.plugins) {
      signal?.throwIfAborted();
      if (plugin.afterLoad) await cancellable(plugin.afterLoad(asset), signal);
    }
  }

  dispose(): void {
    const failures: unknown[] = [];
    for (const plugin of this.plugins.splice(0).reverse()) {
      try { plugin.dispose?.(); } catch (error) { failures.push(error); }
    }
    this.results.clear();
    if (failures.length) throw new AggregateError(failures, "glTF plugin disposal failed");
  }
}

async function cancellable<T>(result: T | Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return result;
  let abort!: () => void;
  const cancellation = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
  try { return await Promise.race([result, cancellation]); }
  finally { signal.removeEventListener("abort", abort); }
}

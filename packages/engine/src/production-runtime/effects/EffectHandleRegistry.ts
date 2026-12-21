// Live-object registry for effect nodes whose state lives outside the scene description.
//
// Several public builders (`effects.gpuParticles`, `decals.gpuPool().toNode()`, `effects.audioReactive`,
// `effects.underwater`) return a scene node plus a live object the caller keeps driving (a particle system, a decal
// pool, an audio analyser, a water-height sampler). Scene nodes are plain data: they are shallow-copied by builder
// chaining, compared by the compiler and structured-cloned for worker apps, so the live object cannot ride inside the
// node. The builder registers the object here and stores only the string id in `userData`; the effect system resolves
// the id when the node is mounted. The object stays alive exactly as long as the node's `userData` record (which
// survives builder chaining because chaining copies the node shallowly), so a node passed straight into a scene keeps
// its simulation while a dropped one never pins it.

type Entry = { deref(): object | undefined };

const entries = new Map<string, Entry>();
/** Strong edge owner (the node's userData record) -> live object. */
const keepAlive = new WeakMap<object, object>();
let sequence = 0;

const hasWeakRef = typeof (globalThis as { WeakRef?: unknown }).WeakRef === "function";

function makeEntry(value: object): Entry {
  if (hasWeakRef) {
    const WeakRefCtor = (globalThis as unknown as { WeakRef: new (v: object) => Entry }).WeakRef;
    return new WeakRefCtor(value);
  }
  return { deref: () => value };
}

/**
 * Register a live effect object and return the id a scene node stores in `userData`. `kind` prefixes the id
 * (`gpu-particles:3`) so diagnostics name the object type. `owner` (the node's `userData` record) keeps the object
 * alive for as long as the node exists.
 */
export function registerEffectHandle(kind: string, value: object, owner?: object): string {
  sequence += 1;
  if (owner) keepAlive.set(owner, value);
  const id = `${kind}:${sequence}`;
  entries.set(id, makeEntry(value));
  // Opportunistic sweep of collected entries so the map stays bounded in long sessions.
  if (sequence % 64 === 0) {
    for (const [key, entry] of entries) if (entry.deref() === undefined) entries.delete(key);
  }
  return id;
}

/** The live object registered under `id`, or `undefined` when the id is unknown or the object was collected. */
export function resolveEffectHandle<T extends object>(id: unknown): T | undefined {
  if (typeof id !== "string") return undefined;
  const entry = entries.get(id);
  const value = entry?.deref();
  if (entry && value === undefined) entries.delete(id);
  return value as T | undefined;
}

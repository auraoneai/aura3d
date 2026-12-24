/**
 * Dependency snapshots of a pure uniform-map reader (internal to the WebGPU device).
 *
 * `recordUniformReads` runs a reader (such as the generated-PBR packer) against a map that records every name it
 * reads with `get` or tests with `has`. The snapshot then holds, per name, what the reader saw: the presence for a
 * `has`-only name; otherwise a copy of the number or of the numeric array / typed array contents (so in-place edits of
 * a reused array are seen), or the value itself by reference for anything else. A reader that only depends on what it
 * read produces the same result for any map that `matchUniformSnapshot` accepts.
 *
 * Equality is exact: -0 differs from 0 (their f32 bytes differ) and NaN never matches, so an invalid value always
 * reaches the validating reader again. A reader that iterates the map, or a value that cannot be copied this way (a
 * DataView, a BigInt array, a non-numeric array element), gives no snapshot.
 */
export interface UniformSnapshot {
  readonly names: readonly string[];
  /** Per name: HAS_ONLY, REFERENCE, NUMBER, or the length of a copied numeric sequence. */
  readonly kinds: Int32Array;
  /** Start of the name's copied values in `numbers`. */
  readonly starts: Int32Array;
  readonly numbers: Float64Array;
  /** Float32 representation and raw 32-bit words of `numbers` for fast exact `Float32Array` comparison. */
  readonly f32: Float32Array;
  readonly f32Bits: Uint32Array;
  /** 1 when every value in entry `index` is finite and exact in float32 (`Math.fround(x) === x`). */
  readonly exactF32: Uint8Array;
  /** Presence for HAS_ONLY names; the value for REFERENCE names. */
  readonly refs: unknown[];
  /** Names of the last compared map in its order, and the entry each one is (-1: never read). */
  order: { readonly names: readonly string[]; readonly entries: Int32Array } | null;
}

const HAS_ONLY = -3;
const REFERENCE = -2;
const NUMBER = -1;

function sameNumber(a: number, b: number): boolean {
  return a === b && (a !== 0 || Object.is(a, b));
}

/** The value as a numeric sequence when it is an array or a non-BigInt typed array; otherwise null. */
export function numericSequence(value: unknown): ArrayLike<number> | null {
  if (value instanceof Float32Array || Array.isArray(value)) return value as ArrayLike<number>;
  if (ArrayBuffer.isView(value) && !(value instanceof DataView) && !(value instanceof BigInt64Array) && !(value instanceof BigUint64Array)) {
    return value as unknown as ArrayLike<number>;
  }
  return null;
}

class RecordingUniformMap<V> implements ReadonlyMap<string, V> {
  readonly reads = new Map<string, boolean>();
  iterated = false;
  constructor(private readonly source: ReadonlyMap<string, V>) {}
  get(name: string): V | undefined { this.reads.set(name, true); return this.source.get(name); }
  has(name: string): boolean { if (!this.reads.has(name)) this.reads.set(name, false); return this.source.has(name); }
  get size(): number { this.iterated = true; return this.source.size; }
  forEach(callback: (value: V, key: string, map: ReadonlyMap<string, V>) => void, thisArg?: unknown): void {
    this.iterated = true; this.source.forEach((value, key) => callback.call(thisArg, value, key, this));
  }
  entries(): MapIterator<[string, V]> { this.iterated = true; return this.source.entries(); }
  keys(): MapIterator<string> { this.iterated = true; return this.source.keys(); }
  values(): MapIterator<V> { this.iterated = true; return this.source.values(); }
  [Symbol.iterator](): MapIterator<[string, V]> { return this.entries(); }
}

/** Run `read` on a recording view of `uniforms`; returns its result and a snapshot of what it read (null when none can be taken). */
export function recordUniformReads<V, R>(uniforms: ReadonlyMap<string, V>, read: (uniforms: ReadonlyMap<string, V>) => R): { readonly result: R; readonly snapshot: UniformSnapshot | null } {
  const recorder = new RecordingUniformMap(uniforms);
  const result = read(recorder);
  if (recorder.iterated) return { result, snapshot: null };
  return { result, snapshot: snapshotUniforms(uniforms, [...recorder.reads.keys()], (name) => !recorder.reads.get(name)) };
}

/**
 * A snapshot of `names` in `uniforms`; `presenceOnly` marks names of which only the presence matters. Null when a value
 * cannot be copied.
 */
export function snapshotUniforms(uniforms: ReadonlyMap<string, unknown>, names: readonly string[], presenceOnly: (name: string) => boolean = () => false): UniformSnapshot | null {
  const kinds = new Int32Array(names.length), starts = new Int32Array(names.length);
  const refs: unknown[] = new Array(names.length);
  let total = 0;
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index]!;
    if (presenceOnly(name)) { kinds[index] = HAS_ONLY; refs[index] = uniforms.has(name); continue; }
    const value = uniforms.get(name);
    if (typeof value === "number") { kinds[index] = NUMBER; starts[index] = total; total += 1; continue; }
    const sequence = numericSequence(value);
    if (sequence) {
      for (let i = 0; i < sequence.length; i += 1) if (typeof sequence[i] !== "number") return null;
      kinds[index] = sequence.length; starts[index] = total; total += sequence.length;
      continue;
    }
    if (ArrayBuffer.isView(value)) return null;
    kinds[index] = REFERENCE; refs[index] = value;
  }
  const numbers = new Float64Array(total);
  const f32Buffer = new ArrayBuffer(total * 4);
  const f32 = new Float32Array(f32Buffer);
  const f32Bits = new Uint32Array(f32Buffer);
  const exactF32 = new Uint8Array(names.length);
  for (let index = 0; index < names.length; index += 1) {
    const kind = kinds[index]!, start = starts[index]!;
    if (kind === NUMBER) {
      const v = uniforms.get(names[index]!) as number;
      numbers[start] = v;
      f32[start] = v;
      exactF32[index] = Number.isFinite(v) && Object.is(f32[start]!, v) ? 1 : 0;
    } else if (kind >= 0) {
      const sequence = numericSequence(uniforms.get(names[index]!))!;
      let allExact = 1;
      for (let i = 0; i < kind; i += 1) {
        const v = sequence[i]!;
        numbers[start + i] = v;
        f32[start + i] = v;
        if (allExact && (!Number.isFinite(v) || !Object.is(f32[start + i]!, v))) allExact = 0;
      }
      exactF32[index] = allExact;
    }
  }
  return { names, kinds, starts, numbers, f32, f32Bits, exactF32, refs, order: null };
}

/** True when `value` equals what the snapshot holds for entry `index`. */
function entryMatches(snapshot: UniformSnapshot, index: number, uniforms: ReadonlyMap<string, unknown>): boolean {
  const name = snapshot.names[index]!, kind = snapshot.kinds[index]!;
  if (kind === HAS_ONLY) return uniforms.has(name) === snapshot.refs[index];
  const value = uniforms.get(name);
  if (kind === REFERENCE) return value === snapshot.refs[index] && (value !== undefined || !uniforms.has(name));
  return valueMatches(snapshot, index, kind, value);
}

/** Longer sequences are compared as 32-bit words; making that view costs more than it saves on a short one. */
const WORD_COMPARE_LENGTH = 24;

/** `entryMatches` for a copied number or numeric sequence. */
function valueMatches(snapshot: UniformSnapshot, index: number, kind: number, value: unknown): boolean {
  if (kind === NUMBER) return typeof value === "number" && sameNumber(value, snapshot.numbers[snapshot.starts[index]!]!);
  const numbers = snapshot.numbers, start = snapshot.starts[index]!;
  if (value instanceof Float32Array) {
    if (value.length !== kind) return false;
    if (kind >= WORD_COMPARE_LENGTH && snapshot.exactF32[index] === 1 && (value.byteOffset & 3) === 0) {
      const vu = new Uint32Array(value.buffer, value.byteOffset, kind);
      const su = snapshot.f32Bits;
      for (let i = 0; i < kind; i += 1) {
        if (vu[i] !== su[start + i]) return false;
      }
      return true;
    }
    for (let i = 0; i < kind; i += 1) {
      const item = value[i]!, expected = numbers[start + i]!;
      if (item !== expected || (item === 0 && !Object.is(item, expected))) return false;
    }
    return true;
  }
  const sequence = numericSequence(value);
  if (!sequence || sequence.length !== kind) return false;
  for (let i = 0; i < kind; i += 1) {
    const item = sequence[i];
    if (typeof item !== "number" || !sameNumber(item, numbers[start + i]!)) return false;
  }
  return true;
}

/**
 * Compare `uniforms` with the snapshot. Returns null when every read name matches; otherwise the indices of the
 * differing names, or `false` once more than `limit` names differ.
 */
export function diffUniformSnapshot(snapshot: UniformSnapshot, uniforms: ReadonlyMap<string, unknown>, limit: number): number[] | null | false {
  let differing: number[] | null = null;
  const order = snapshot.order;
  if (order !== null && order.names.length === uniforms.size) {
    // A draw's uniforms are set in the same order every frame: walk the map once instead of looking up each name.
    const { names, entries } = order, { kinds, refs } = snapshot;
    let at = 0, sameOrder = true;
    for (const [name, value] of uniforms) {
      if (name !== names[at]) { sameOrder = false; break; }
      const index = entries[at]!;
      at += 1;
      if (index < 0) continue;
      const kind = kinds[index]!;
      // A name that is present in the order was present when it was read (`rememberOrder`).
      if (kind === HAS_ONLY || (kind === REFERENCE ? value === refs[index] : valueMatches(snapshot, index, kind, value))) continue;
      (differing ??= []).push(index);
      if (differing.length > limit) return false;
    }
    // Exactly the names of the remembered order: a name that was absent then still is.
    if (sameOrder) return differing === null ? null : differing.sort(ascending);
    differing = null;
  }
  for (let index = 0; index < snapshot.names.length; index += 1) {
    if (entryMatches(snapshot, index, uniforms)) continue;
    (differing ??= []).push(index);
    if (differing.length > limit) return false;
  }
  rememberOrder(snapshot, uniforms, differing);
  return differing;
}

/** True when every read name of `uniforms` has the value the snapshot holds. */
export function matchesUniformSnapshot(snapshot: UniformSnapshot, uniforms: ReadonlyMap<string, unknown>): boolean {
  for (let index = 0; index < snapshot.names.length; index += 1) if (!entryMatches(snapshot, index, uniforms)) return false;
  return true;
}

const ascending = (a: number, b: number): number => a - b;

/** Keep the map's name order when every read name has the presence it was read with, so only values can differ later. */
function rememberOrder(snapshot: UniformSnapshot, uniforms: ReadonlyMap<string, unknown>, differing: readonly number[] | null): void {
  for (const index of differing ?? []) {
    const kind = snapshot.kinds[index]!;
    if (kind === HAS_ONLY || kind === REFERENCE || !uniforms.has(snapshot.names[index]!)) return;
  }
  const entryOf = new Map<string, number>();
  for (let index = 0; index < snapshot.names.length; index += 1) entryOf.set(snapshot.names[index]!, index);
  const names = [...uniforms.keys()], entries = new Int32Array(names.length);
  for (let at = 0; at < names.length; at += 1) entries[at] = entryOf.get(names[at]!) ?? -1;
  snapshot.order = { names, entries };
}

/** The snapshot name at `index`, and the copied-sequence length (or -1 for a number, -2 for any other kind). */
export function uniformSnapshotEntry(snapshot: UniformSnapshot, index: number): { readonly name: string; readonly length: number } {
  const kind = snapshot.kinds[index]!;
  return { name: snapshot.names[index]!, length: kind >= 0 ? kind : kind === NUMBER ? -1 : -2 };
}

/**
 * Store the current value of entry `index` (a number, or a numeric sequence of the snapshot's length) in the snapshot.
 * Returns false, leaving the entry unchanged, when the value does not have that shape.
 */
export function updateUniformSnapshotEntry(snapshot: UniformSnapshot, index: number, value: unknown): boolean {
  const kind = snapshot.kinds[index]!, start = snapshot.starts[index]!;
  if (kind === NUMBER) {
    if (typeof value !== "number") return false;
    snapshot.numbers[start] = value;
    snapshot.f32[start] = value;
    snapshot.exactF32[index] = Number.isFinite(value) && Object.is(snapshot.f32[start]!, value) ? 1 : 0;
    return true;
  }
  if (kind < 0) return false;
  if (value instanceof Float32Array) {
    if (value.length !== kind) return false;
    snapshot.numbers.set(value, start);
    snapshot.f32.set(value, start);
    let finite = 1;
    for (let i = 0; i < kind; i += 1) if (!Number.isFinite(value[i]!)) { finite = 0; break; }
    snapshot.exactF32[index] = finite;
    return true;
  }
  const sequence = numericSequence(value);
  if (!sequence || sequence.length !== kind) return false;
  for (let i = 0; i < kind; i += 1) if (typeof sequence[i] !== "number") return false;
  let allExact = 1;
  for (let i = 0; i < kind; i += 1) {
    const v = sequence[i]!;
    snapshot.numbers[start + i] = v;
    snapshot.f32[start + i] = v;
    if (allExact && (!Number.isFinite(v) || !Object.is(snapshot.f32[start + i]!, v))) allExact = 0;
  }
  snapshot.exactF32[index] = allExact;
  return true;
}

/** A copy of `snapshot` that can be updated on its own. */
export function cloneUniformSnapshot(snapshot: UniformSnapshot): UniformSnapshot {
  const f32 = snapshot.f32.slice();
  return { names: snapshot.names, kinds: snapshot.kinds, starts: snapshot.starts, numbers: snapshot.numbers.slice(), f32,
    f32Bits: new Uint32Array(f32.buffer), exactF32: snapshot.exactF32.slice(), refs: snapshot.refs.slice(), order: null };
}

/** The part of `snapshot` whose names pass `keep`. */
export function filterUniformSnapshot(snapshot: UniformSnapshot, keep: (name: string) => boolean): UniformSnapshot {
  const at = snapshot.names.flatMap((name, index) => keep(name) ? [index] : []);
  return { ...snapshot, names: at.map((index) => snapshot.names[index]!), kinds: Int32Array.from(at, (index) => snapshot.kinds[index]!),
    starts: Int32Array.from(at, (index) => snapshot.starts[index]!), exactF32: Uint8Array.from(at, (index) => snapshot.exactF32[index]!),
    refs: at.map((index) => snapshot.refs[index]), order: null };
}

/** Which entry of two snapshots each name of a draw's uniform map is, in the map's order (-1: neither reads it). */
export interface UniformPairOrder { readonly names: readonly string[]; readonly own: Int32Array; readonly shared: Int32Array }

/**
 * The order of `uniforms` for a pair of snapshots, or null while some name has another presence than the snapshot read:
 * with an order, a map of exactly these names can differ from either snapshot in values only.
 */
export function uniformPairOrder(own: UniformSnapshot, shared: UniformSnapshot, uniforms: ReadonlyMap<string, unknown>): UniformPairOrder | null {
  const entries = [own, shared].map((snapshot) => {
    const at = new Map<string, number>();
    for (const [index, name] of snapshot.names.entries()) {
      const read = snapshot.kinds[index] === HAS_ONLY ? snapshot.refs[index] === true : snapshot.kinds[index] !== REFERENCE || snapshot.refs[index] !== undefined;
      if (read !== uniforms.has(name)) return null;
      at.set(name, index);
    }
    return at;
  });
  const [a, b] = entries;
  if (!a || !b) return null;
  const names = [...uniforms.keys()];
  return { names, own: Int32Array.from(names, (name) => a.get(name) ?? -1), shared: Int32Array.from(names, (name) => b.get(name) ?? -1) };
}

/** Result of `diffUniformPair`: the differing entries of the draw's own snapshot (null: none, false: too many), and whether every shared value matches. */
export interface UniformPairDiff { own: number[] | null | false; sharedMatches: boolean }

/** Compare a map with two snapshots in one walk; false when the map does not have exactly the names of `order`. */
export function diffUniformPair(order: UniformPairOrder, own: UniformSnapshot, shared: UniformSnapshot, uniforms: ReadonlyMap<string, unknown>, limit: number, out: UniformPairDiff): boolean {
  const names = order.names, ownAt = order.own, sharedAt = order.shared, kinds = own.kinds, refs = own.refs, sharedKinds = shared.kinds, sharedRefs = shared.refs;
  if (names.length !== uniforms.size) return false;
  let differing: number[] | null = null, sharedMatches = true, at = 0;
  for (const [name, value] of uniforms) {
    if (name !== names[at]) return false;
    const index = ownAt[at]!;
    if (index >= 0) {
      const kind = kinds[index]!;
      if (kind !== HAS_ONLY && !(kind === REFERENCE ? value === refs[index] : valueMatches(own, index, kind, value))) (differing ??= []).push(index);
    } else if (sharedMatches) {
      const entry = sharedAt[at]!;
      if (entry >= 0) {
        const kind = sharedKinds[entry]!;
        if (!(kind === REFERENCE ? value === sharedRefs[entry] : valueMatches(shared, entry, kind, value))) sharedMatches = false;
      }
    }
    at += 1;
  }
  out.own = differing !== null && differing.length > limit ? false : differing;
  out.sharedMatches = sharedMatches;
  return true;
}

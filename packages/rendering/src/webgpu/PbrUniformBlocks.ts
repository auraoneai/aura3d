import type { UniformValue } from "../RenderDevice";
import {
  GENERATED_PBR_OBJECT_BLOCK, GENERATED_PBR_SHARED_BLOCK, generatedPbrBlockBytes, generatedPbrPatchByteRange, generatedPbrSharedUniforms,
  isGeneratedPbrSharedUniform, packGeneratedPbrMaterialUniforms, patchGeneratedPbrMaterialUniform, type GeneratedPbrBlock
} from "./GeneratedPbrProgram";
import type { UniformArenaRegion } from "./UniformArena";
import {
  cloneUniformSnapshot, diffUniformPair, diffUniformSnapshot, filterUniformSnapshot, matchesUniformSnapshot, numericSequence, recordUniformReads, snapshotUniforms, uniformPairOrder,
  uniformSnapshotEntry, updateUniformSnapshotEntry, type UniformPairDiff, type UniformPairOrder, type UniformSnapshot
} from "./UniformMapSnapshot";

/** The device's record of which image a buffer range holds. */
export interface UniformImageLog {
  /** `image` was rewritten. */
  bump(image: Uint8Array): void;
  /** `image`, just bumped, is `base` with only `[start, end)` rewritten. */
  patched(image: Uint8Array, base: Uint8Array, start: number, end: number): void;
}

/** A shared block's bytes and the uniform values they were packed from. Draws of one frame with equal values get the same object. */
export class PbrSharedBlock {
  /** The frame that last used the block: its bytes stay as they are until the next one. */
  frame: object | null = null;
  /** Set when a rewrite failed halfway: neither the bytes nor the values can be used again. */
  broken = false;
  /** The arena range that holds the bytes in `frame` (the device's). */
  range: { readonly arena: object; readonly frame: object; readonly region: UniformArenaRegion<object> } | null = null;
  constructor(readonly snapshot: UniformSnapshot, readonly bytes: Uint8Array) {}
}

interface Slot {
  own: UniformSnapshot;
  bytes: Uint8Array;
  /** The previous image, reused for the next rewrite, and the byte range in which it differs. */
  spare: Uint8Array | null;
  start: number;
  end: number;
  shared: PbrSharedBlock;
  order: UniformPairOrder | null;
}

const EVERY = Number.MAX_SAFE_INTEGER;
/** More differing uniforms than this pack the draw's own block again. */
const PATCH_LIMIT = 24;
/** Blocks other than the slot's last one that a draw is compared with before it gets a block of its own. */
const CANDIDATES = 4;
const MAX_SHARED_BLOCKS = 64;

/**
 * Uniform images of generated PBR draws in the two-block layout (`splitGeneratedPbrBlocks`): per draw slot its own block,
 * and the few shared blocks of the frame. A draw is compared once with what its slot held last frame; only values that
 * changed are rewritten, and a shared value that changed for every draw is rewritten once.
 */
export class PbrUniformBlocks {
  readonly #log: UniformImageLog;
  /** Most recently used last. */
  #shared: PbrSharedBlock[] = [];
  readonly #diff: UniformPairDiff = { own: null, sharedMatches: true };

  constructor(log: UniformImageLog) { this.#log = log; }

  /** Shared blocks kept for coming draws (tests). */
  get sharedBlocks(): number { return this.#shared.length; }

  /** The two images of the draw that owns `slots[ordinal]`. */
  pack(slots: (object | undefined)[], ordinal: number, frame: object, uniforms: ReadonlyMap<string, UniformValue>, packedLoopColor: boolean): { readonly bytes: Uint8Array; readonly shared: PbrSharedBlock } {
    const slot = slots[ordinal] as Slot | undefined;
    if (slot && !slot.shared.broken) {
      let { order } = slot;
      if (!order || !diffUniformPair(order, slot.own, slot.shared.snapshot, uniforms, PATCH_LIMIT, this.#diff)) {
        order = slot.order = uniformPairOrder(slot.own, slot.shared.snapshot, uniforms);
        if (order) diffUniformPair(order, slot.own, slot.shared.snapshot, uniforms, PATCH_LIMIT, this.#diff);
      }
      if (order) {
        const { own, sharedMatches } = this.#diff;
        if (own === null || (own && this.#patchOwn(slot, own, uniforms))) {
          const shared = sharedMatches ? this.#use(slot.shared, frame) : this.#changedShared(slot.shared, frame, uniforms);
          if (shared) {
            // Blocks of one set of names share the order; another block never has another presence here.
            slot.shared = shared;
            return slot;
          }
        }
      }
    }
    // Every check of the packer runs here; the paths above only accept values it would accept.
    const { result: packed, snapshot } = recordUniformReads(uniforms, (recorded) => packGeneratedPbrMaterialUniforms(recorded, packedLoopColor));
    const bytes = generatedPbrBlockBytes(packed, GENERATED_PBR_OBJECT_BLOCK);
    const shared = this.#findShared(frame, uniforms) ?? this.#addShared(snapshotUniforms(uniforms, generatedPbrSharedUniforms(uniforms)), generatedPbrBlockBytes(packed, GENERATED_PBR_SHARED_BLOCK), frame);
    if (!snapshot || shared.snapshot === EMPTY) { slots[ordinal] = undefined; return { bytes, shared }; }
    this.#log.bump(bytes);
    const next: Slot = { own: filterUniformSnapshot(snapshot, (name) => !isGeneratedPbrSharedUniform(name)), bytes, spare: null, start: 0, end: 0, shared, order: null };
    slots[ordinal] = next;
    return next;
  }

  /** Rewrite the slot's own block in its other image, so the bytes handed out last time stay as they were. */
  #patchOwn(slot: Slot, differing: readonly number[], uniforms: ReadonlyMap<string, UniformValue>): boolean {
    const base = slot.bytes;
    const bytes = slot.spare ?? new Uint8Array(base.byteLength);
    if (slot.spare) bytes.set(base.subarray(slot.start, slot.end), slot.start);
    else bytes.set(base);
    const range = patchBlock(bytes, GENERATED_PBR_OBJECT_BLOCK, slot.own, differing, uniforms);
    this.#log.bump(bytes);
    if (!range) return false;
    this.#log.patched(bytes, base, range[0], range[1]);
    slot.spare = base; slot.bytes = bytes;
    [slot.start, slot.end] = range;
    return true;
  }

  /** The block for a draw whose shared values are not those of `last`: one of this frame's, or `last` rewritten (a copy of it when this frame already used it). */
  #changedShared(last: PbrSharedBlock, frame: object, uniforms: ReadonlyMap<string, UniformValue>): PbrSharedBlock | null {
    const found = this.#findShared(frame, uniforms);
    if (found) return found;
    const block = last.frame === frame ? new PbrSharedBlock(cloneUniformSnapshot(last.snapshot), last.bytes.slice()) : last;
    const differing = diffUniformSnapshot(block.snapshot, uniforms, EVERY);
    if (differing && !patchBlock(block.bytes, GENERATED_PBR_SHARED_BLOCK, block.snapshot, differing, uniforms)) {
      block.broken = true;
      this.#shared = this.#shared.filter((entry) => entry !== block);
      return null;
    }
    this.#log.bump(block.bytes);
    return block === last ? this.#use(block, frame) : this.#keep(block, frame);
  }

  #findShared(frame: object, uniforms: ReadonlyMap<string, UniformValue>): PbrSharedBlock | undefined {
    const names = generatedPbrSharedUniforms(uniforms);
    let tried = 0;
    for (let index = this.#shared.length - 1; index >= 0 && tried < CANDIDATES; index -= 1) {
      const block = this.#shared[index]!;
      if (block.frame !== frame) break;
      tried += 1;
      if (block.snapshot.names === names && matchesUniformSnapshot(block.snapshot, uniforms)) return block;
    }
    return undefined;
  }

  #addShared(snapshot: UniformSnapshot | null, bytes: Uint8Array, frame: object): PbrSharedBlock {
    this.#log.bump(bytes);
    // Values that cannot be compared later: a block for this draw only.
    if (!snapshot) return new PbrSharedBlock(EMPTY, bytes);
    return this.#keep(new PbrSharedBlock(snapshot, bytes), frame);
  }

  #keep(block: PbrSharedBlock, frame: object): PbrSharedBlock {
    if (this.#shared.length >= MAX_SHARED_BLOCKS) this.#shared.shift();
    this.#shared.push(block);
    block.frame = frame;
    return block;
  }

  /** Mark the block as used by this frame, keeping the blocks of the frame at the end of the list. */
  #use(block: PbrSharedBlock, frame: object): PbrSharedBlock {
    if (block.frame !== frame) {
      const at = this.#shared.indexOf(block);
      if (at >= 0) this.#shared.splice(at, 1);
      return this.#keep(block, frame);
    }
    return block;
  }
}

const EMPTY: UniformSnapshot = snapshotUniforms(new Map(), [])!;

/** Rewrite the differing uniforms in `bytes` and in the snapshot; the rewritten byte range, or null when one cannot be rewritten in place. */
function patchBlock(bytes: Uint8Array, block: GeneratedPbrBlock, snapshot: UniformSnapshot, differing: readonly number[], uniforms: ReadonlyMap<string, UniformValue>): readonly [number, number] | null {
  let start = bytes.byteLength, end = 0;
  for (const index of differing) {
    const { name, length } = uniformSnapshotEntry(snapshot, index);
    if (!patchGeneratedPbrMaterialUniform(bytes, name, uniforms.get(name), length, false, name === "u_lightCount" ? numericSequence(uniforms.get("u_lightData"))?.length : 0, block)) return null;
    const range = generatedPbrPatchByteRange(name, length, block);
    start = Math.min(start, range ? range[0] : 0);
    end = Math.max(end, range ? range[1] : bytes.byteLength);
  }
  for (const index of differing) if (!updateUniformSnapshotEntry(snapshot, index, uniforms.get(snapshot.names[index]!))) return null;
  return start < end ? [start, end] : [0, 0];
}

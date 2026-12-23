/**
 * What `cloneSkinned` made each actor from. A worker app cannot send an actor (its GPU geometry and materials stay on the
 * page), so its worker clones the same asset again and takes the pose, place and material overrides from here.
 */
import type { TypedGLBActor, TypedGLBActorAsset } from "../../production-runtime/TypedGLBActor";

export interface SkinnedCloneRecord {
  readonly actor: TypedGLBActor;
  readonly asset: TypedGLBActorAsset;
  readonly width: number;
  readonly height: number;
  /** The last arguments of each material call, and how many calls there were. */
  readonly materialCalls: Map<string, readonly unknown[]>;
  revision: number;
}

const live = new Set<SkinnedCloneRecord>();
export const liveSkinnedClones = (): Iterable<SkinnedCloneRecord> => live;

const MATERIAL_CALLS = ["setMaterialOverrides", "setMaterialVariant", "setTint"] as const;

export function recordSkinnedClone(actor: TypedGLBActor, asset: TypedGLBActorAsset, width: number, height: number): void {
  const record: SkinnedCloneRecord = { actor, asset, width, height, materialCalls: new Map(), revision: 0 };
  const members = actor as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const name of MATERIAL_CALLS) {
    const run = members[name]!;
    members[name] = (...args) => {
      record.materialCalls.set(name, args);
      record.revision += 1;
      return run.apply(actor, args);
    };
  }
  const dispose = members.dispose!;
  members.dispose = () => { live.delete(record); return dispose.call(actor); };
  live.add(record);
}

/**
 * `attachRootRenderSource` on a worker app. The source runs on the page and returns render items; items of `cloneSkinned`
 * actors are sent as "this draw of this actor, here, in this pose", and the worker draws its own clone of the asset.
 * Items built from other geometry or materials live in page GPU objects and cannot cross.
 */
import type { RenderItem } from "@aura3d/rendering";
import type { TypedGLBActor, TypedGLBActorAsset } from "../../production-runtime/TypedGLBActor";
import { liveSkinnedClones, type SkinnedCloneRecord } from "../characters/cloneRecord.js";
import { attachRootRenderSource, getRootRenderSource } from "../RootRuntimeSupport.js";
import { workerSceneModules } from "./workerSceneRegistry.js";

interface SentActor { readonly id: string; readonly asset: TypedGLBActorAsset; readonly width: number; readonly height: number }
interface SentDraw {
  readonly actor: string;
  readonly item: number;
  readonly modelMatrix?: Float32Array;
  readonly matrices?: Float32Array;
  readonly morphWeights?: readonly number[];
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}
export interface WorkerRenderSourceOp {
  readonly actors?: readonly SentActor[];
  readonly materials?: readonly { readonly actor: string; readonly calls: readonly (readonly [string, readonly unknown[]])[] }[];
  readonly draws: readonly SentDraw[];
}

/** Page side: read the attached source once per host frame. `undefined` when there is none, or nothing changed to nothing. */
export function createWorkerRenderSourceReader(canvas: HTMLCanvasElement, onUnsupported: (message: string) => void) {
  type Known = { readonly record: SkinnedCloneRecord; readonly id: string; revision: number };
  const known = new Map<SkinnedCloneRecord, Known>();
  const draws = new Map<unknown, { readonly owner: Known; readonly item: number }>();
  let sequence = 0;
  let hadDraws = false;
  let warned = false;
  const lookup = (item: RenderItem) => {
    if (item.temporalObjectKey === undefined) return undefined;
    let found = draws.get(item.temporalObjectKey);
    if (found) return found;
    for (const record of liveSkinnedClones()) {
      if (known.has(record)) continue;
      const owner: Known = { record, id: `${record.actor.id}#${++sequence}`, revision: 0 };
      known.set(record, owner);
      record.actor.collectRenderItems().forEach((entry, index) => {
        if (entry.temporalObjectKey !== undefined) draws.set(entry.temporalObjectKey, { owner, item: index });
      });
    }
    found = draws.get(item.temporalObjectKey);
    return found;
  };
  const sent = new Set<string>();
  return (): WorkerRenderSourceOp | undefined => {
    const source = getRootRenderSource(canvas)?.source;
    const items = source ? [...(source.collectRenderItems?.() ?? source.renderItems ?? [])] : [];
    if (items.length === 0 && !hadDraws) return undefined;
    const actors: SentActor[] = [];
    const materials: { actor: string; calls: (readonly [string, readonly unknown[]])[] }[] = [];
    const out: SentDraw[] = [];
    const matrices = new Map<Float32Array, Float32Array>();
    for (const item of items) {
      const draw = lookup(item);
      if (!draw) {
        if (!warned) {
          warned = true;
          onUnsupported(`WORKER_RENDER_SOURCE_UNSUPPORTED: "${item.label ?? "a render item"}" of attachRootRenderSource uses page geometry or materials, which cannot be sent to the render worker. Items of cloneSkinned actors are drawn there; use scene nodes for the rest.`);
        }
        continue;
      }
      const { owner } = draw;
      if (!sent.has(owner.id)) {
        sent.add(owner.id);
        const { request: _request, ...asset } = owner.record.asset;
        actors.push({ id: owner.id, asset: asset as TypedGLBActorAsset, width: owner.record.width, height: owner.record.height });
      }
      if (owner.revision !== owner.record.revision) {
        owner.revision = owner.record.revision;
        materials.push({ actor: owner.id, calls: [...owner.record.materialCalls] });
      }
      const palette = (item.skinning as { readonly matrices?: Float32Array } | undefined)?.matrices;
      let copy = palette && matrices.get(palette);
      if (palette && !copy) matrices.set(palette, copy = palette.slice());
      out.push({
        actor: owner.id, item: draw.item,
        ...(item.modelMatrix ? { modelMatrix: Float32Array.from(item.modelMatrix) } : {}),
        ...(copy ? { matrices: copy } : {}),
        ...(item.morphWeights ? { morphWeights: [...item.morphWeights] } : {}),
        ...(item.castShadow !== undefined ? { castShadow: item.castShadow } : {}),
        ...(item.receiveShadow !== undefined ? { receiveShadow: item.receiveShadow } : {})
      });
    }
    for (const record of [...known.keys()]) if (![...liveSkinnedClones()].includes(record)) known.delete(record);
    hadDraws = out.length > 0;
    return { ...(actors.length ? { actors } : {}), ...(materials.length ? { materials } : {}), draws: out };
  };
}

/** Worker side: draw the page's source with this worker's own clones. */
export function createWorkerRenderSource(canvas: OffscreenCanvas, onError: (error: unknown) => void) {
  const actors = new Map<string, { actor?: TypedGLBActor; calls: readonly (readonly [string, readonly unknown[]])[] }>();
  const batches: { dispose(): void }[] = [];
  let draws: readonly SentDraw[] = [];
  let disposed = false;
  const applyCalls = (entry: { actor?: TypedGLBActor; calls: readonly (readonly [string, readonly unknown[]])[] }): void => {
    if (!entry.actor) return;
    for (const [name, args] of entry.calls) void (entry.actor as unknown as Record<string, (...values: unknown[]) => unknown>)[name]?.(...args);
    entry.calls = [];
  };
  const detach = attachRootRenderSource(canvas as unknown as HTMLCanvasElement, {
    source: {
      collectRenderItems() {
        const collected = new Map<TypedGLBActor, RenderItem[]>();
        const out: RenderItem[] = [];
        for (const draw of draws) {
          const actor = actors.get(draw.actor)?.actor;
          if (!actor) continue; // still loading
          let items = collected.get(actor);
          if (!items) collected.set(actor, items = actor.collectRenderItems());
          const item = items[draw.item];
          if (!item) continue;
          out.push({
            ...item,
            ...(draw.modelMatrix ? { modelMatrix: draw.modelMatrix } : {}),
            ...(draw.matrices && item.skinning ? { skinning: { ...item.skinning, matrices: draw.matrices } } : {}),
            ...(draw.morphWeights ? { morphWeights: draw.morphWeights } : {}),
            ...(draw.castShadow !== undefined ? { castShadow: draw.castShadow } : {}),
            ...(draw.receiveShadow !== undefined ? { receiveShadow: draw.receiveShadow } : {})
          });
        }
        return out;
      }
    }
  });
  return {
    apply(op: WorkerRenderSourceOp): void {
      draws = op.draws;
      for (const { id, asset, width, height } of op.actors ?? []) {
        if (actors.has(id)) continue;
        const entry: { actor?: TypedGLBActor; calls: readonly (readonly [string, readonly unknown[]])[] } = { calls: [] };
        actors.set(id, entry);
        void Promise.resolve().then(() => workerSceneModules("A cloneSkinned actor").cloneSkinned()).then((cloneSkinned) => cloneSkinned(asset, 1, { width, height, cloneId: () => id })).then((batch) => {
          if (disposed) { batch.dispose(); return; }
          batches.push(batch);
          entry.actor = batch.actors[0];
          applyCalls(entry);
        }, onError);
      }
      for (const { actor, calls } of op.materials ?? []) {
        const entry = actors.get(actor);
        if (entry) { entry.calls = calls; applyCalls(entry); }
      }
    },
    dispose(): void {
      disposed = true;
      detach();
      for (const batch of batches.splice(0)) batch.dispose();
      actors.clear();
      draws = [];
    }
  };
}

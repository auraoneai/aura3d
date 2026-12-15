import { MaterialInstance, type RenderItem } from "@aura3d/rendering";
import { Bounds3, type Mat4 } from "@aura3d/scene";
import { intersectRenderItem } from "../SceneQueries.js";
import { withSceneQueryBatch } from "../SceneQueryBVH.js";
import type { AuraVec3 } from "../nodes/types.js";
import type { LensFlareBasis } from "../nodes/lensFlare.js";

interface Occluder {
  /** The draw to ray-test; for one instance of an instanced draw, built on first use (most boxes miss every ray). */
  readonly item: RenderItem;
  readonly bounds: Bounds3 | undefined;
}

function instanceOccluder(source: RenderItem, transforms: ArrayLike<number>, index: number, bounds: Bounds3 | undefined): Occluder {
  let single: RenderItem | undefined;
  return {
    bounds,
    get item(): RenderItem {
      single ??= {
        ...source,
        instanceTransforms: Float32Array.from({ length: 16 }, (_, i) => transforms[index * 16 + i]!),
        ...(source.instanceCount !== undefined ? { instanceCount: 1 } : {})
      };
      return single;
    }
  };
}

/**
 * Build a broad phase once per frame. Skinned and morphed draws use the mesh query's live pose instead of a possibly
 * undersized rest-pose box. An instanced draw becomes one occluder per instance, each with its own world box: as a single
 * unbounded occluder every ray tested every triangle of every instance (Apex Overdrive's pooled towers, traffic and
 * gantries: ~1.4 s of CPU per frame for its headlight flares, 0.7 fps).
 */
export function flareOccluders(items: readonly RenderItem[], layers?: number): Occluder[] {
  const result: Occluder[] = [];
  for (const item of items) {
    if (item.geometry?.topology !== "triangles" || (layers !== undefined && ((item.layerMask ?? 1) & layers) === 0)) continue;
    const material = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
    const state = material?.renderState;
    if (state?.blend || state?.depthWrite === false || state?.depthTest === false) continue;
    if (item.skinning || item.morphTargets?.length) {
      // 6.0: a posed box instead of none. Unbounded, every ray re-skinned every vertex of every skinned draw on the CPU
      // (Gridlock Courier's sixteen rigged walkers: about 56 s of program warm-up before Start, then 20-30 fps).
      result.push({ item, bounds: item.instanceTransforms === undefined && item.instanceCount === undefined ? posedBounds(item) : undefined });
      continue;
    }
    const transforms = item.instanceTransforms;
    if (transforms !== undefined) {
      const count = transforms.length / 16;
      // Malformed instance data: leave it to the mesh query, which rejects it.
      if (!Number.isSafeInteger(count) || (item.instanceCount !== undefined && item.instanceCount !== count)) {
        result.push({ item, bounds: undefined });
        continue;
      }
      const local = itemBounds(item);
      const model = item.modelMatrix ? Array.from(item.modelMatrix) as Mat4 : undefined;
      for (let index = 0; index < count; index += 1) {
        // A view of the instance matrix (Bounds3.transform reads any indexed list); no per-instance copy.
        const instance = (ArrayBuffer.isView(transforms)
          ? (transforms as Float32Array).subarray(index * 16, index * 16 + 16)
          : Array.from((transforms as ArrayLike<number> as number[]).slice(index * 16, index * 16 + 16))) as unknown as Mat4;
        result.push(instanceOccluder(item, transforms, index, local && worldBounds(local, model, instance)));
      }
      continue;
    }
    result.push({ item, bounds: item.instanceCount !== undefined ? undefined : itemBounds(item) });
  }
  return result;
}

/** The item's geometry box in model space (geometry matrix applied); undefined when it is not finite. */
function itemBounds(item: RenderItem): Bounds3 | undefined {
  const local = item.geometry.bounds;
  let bounds = new Bounds3([...local.min], [...local.max]);
  if (item.geometryMatrix) bounds = bounds.transform(Array.from(item.geometryMatrix) as Mat4);
  if (item.instanceTransforms === undefined && item.modelMatrix) bounds = bounds.transform(Array.from(item.modelMatrix) as Mat4);
  return [...bounds.min, ...bounds.max].every(Number.isFinite) ? bounds : undefined;
}

/** Largest absolute displacement per axis of one morph target, per positions array (targets are immutable once bound). */
const morphExtents = new WeakMap<object, readonly [number, number, number]>();

function morphExtent(positions: readonly (readonly [number, number, number])[] | ArrayLike<number>): readonly [number, number, number] | undefined {
  const cached = morphExtents.get(positions);
  if (cached) return cached;
  const extent: [number, number, number] = [0, 0, 0];
  const length = positions.length;
  for (let i = 0; i < length; i += 1) {
    const entry = (positions as ArrayLike<unknown>)[i];
    if (Array.isArray(entry)) {
      for (let axis = 0; axis < 3; axis += 1) extent[axis] = Math.max(extent[axis]!, Math.abs(Number(entry[axis] ?? 0)));
    } else {
      const axis = i % 3;
      extent[axis] = Math.max(extent[axis]!, Math.abs(Number(entry ?? 0)));
    }
  }
  if (!extent.every(Number.isFinite)) return undefined;
  morphExtents.set(positions, extent);
  return extent;
}

/**
 * A conservative world box of a skinned and/or morphed draw in its current pose: the rest box grown by each weighted
 * morph target's largest displacement, then (skinned) the union of that box under every joint matrix. A skinned vertex is
 * a convex combination of its joints' transforms of the morphed rest position, so it lies inside that union. Undefined
 * (test every triangle) when any input is not finite.
 */
function posedBounds(item: RenderItem): Bounds3 | undefined {
  const local = item.geometry.bounds;
  const min = [...local.min], max = [...local.max];
  const targets = item.morphTargets ?? [];
  for (let index = 0; index < targets.length; index += 1) {
    const weight = Math.abs(item.morphWeights?.[index] ?? 0);
    const positions = targets[index]?.positions;
    if (!weight || !positions) continue;
    const extent = morphExtent(positions);
    if (!extent || !Number.isFinite(weight)) return undefined;
    for (let axis = 0; axis < 3; axis += 1) { min[axis] = min[axis]! - weight * extent[axis]!; max[axis] = max[axis]! + weight * extent[axis]!; }
  }
  let bounds = new Bounds3(min as [number, number, number], max as [number, number, number]);
  const skinning = item.skinning;
  if (skinning) {
    const joints = Math.min(skinning.jointCount, Math.floor(skinning.matrices.length / 16));
    if (!(joints > 0)) return undefined;
    const low: [number, number, number] = [Infinity, Infinity, Infinity], high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let joint = 0; joint < joints; joint += 1) {
      const box = bounds.transform(skinning.matrices.subarray(joint * 16, joint * 16 + 16) as unknown as Mat4);
      for (let axis = 0; axis < 3; axis += 1) { low[axis] = Math.min(low[axis]!, box.min[axis]!); high[axis] = Math.max(high[axis]!, box.max[axis]!); }
    }
    bounds = new Bounds3(low, high);
  }
  if (item.geometryMatrix) bounds = bounds.transform(Array.from(item.geometryMatrix) as Mat4);
  if (item.modelMatrix) bounds = bounds.transform(Array.from(item.modelMatrix) as Mat4);
  return !bounds.isEmpty() && [...bounds.min, ...bounds.max].every(Number.isFinite) ? bounds : undefined;
}

/** World box of one instance: model x instance x (geometry-matrix box), the order the mesh query and the GPU apply. */
function worldBounds(local: Bounds3, model: Mat4 | undefined, instance: Mat4): Bounds3 | undefined {
  let bounds = local.transform(instance);
  if (model) bounds = bounds.transform(model);
  return [...bounds.min, ...bounds.max].every(Number.isFinite) ? bounds : undefined;
}

function crosses(bounds: Bounds3, start: AuraVec3, direction: AuraVec3, end: number): boolean {
  let entry = 0;
  for (let i = 0; i < 3; i++) {
    const offset = start[i]!, step = direction[i]!;
    const low = bounds.min[i]! - offset, high = bounds.max[i]! - offset;
    if (step === 0) {
      if (low > 0 || high < 0) return false;
      continue;
    }
    entry = Math.max(entry, (step > 0 ? low : high) / step);
    end = Math.min(end, (step > 0 ? high : low) / step);
    if (entry > end) return false;
  }
  return true;
}

/** The segment start + t * direction, t in [0, end], meets the box grown by grow on every side. */
function crossesGrown(bounds: Bounds3, grow: number, start: AuraVec3, direction: AuraVec3, end: number): boolean {
  let entry = 0;
  for (let i = 0; i < 3; i++) {
    const offset = start[i]!, step = direction[i]!;
    const low = bounds.min[i]! - grow - offset, high = bounds.max[i]! + grow - offset;
    if (step === 0) {
      if (low > 0 || high < 0) return false;
      continue;
    }
    entry = Math.max(entry, (step > 0 ? low : high) / step);
    end = Math.min(end, (step > 0 ? high : low) / step);
    if (entry > end) return false;
  }
  return true;
}

// Fixed centre + ring avoids temporal noise and bounds the work per source.
const taps = [[0, 0], ...Array.from({ length: 8 }, (_, i) => {
  const angle = (i + 0.5) * Math.PI / 4;
  return [0.8 * Math.cos(angle), 0.8 * Math.sin(angle)];
})];

/**
 * Per-flare tap results carried between frames. 6.0: a frame casts `FLARE_TAPS_PER_FRAME` of the nine rays (round robin)
 * and reuses the others' last results, so a steady flare costs a third of the rays (Apex Overdrive's headlight flares cost
 * about 1.5 ms per frame on a CPU-bound route). When a cast tap changed, the rest are cast too (same-frame response), and
 * a camera cut or a new flare casts all nine.
 */
export interface FlareTapState {
  readonly visible: boolean[];
  next: number;
}

export const FLARE_TAPS_PER_FRAME = 3;

export function flareDepthVisibility(
  occluders: readonly Occluder[], basis: LensFlareBasis, eye: AuraVec3,
  world: AuraVec3, depth: number, near: number, radius: number, orthographic: boolean,
  state?: FlareTapState
): number {
  if (!occluders.length) {
    if (state) { state.visible.fill(true); }
    return 1;
  }
  // One byte comparison per cached mesh tree for all cast taps (no geometry is written while the rays are cast).
  return withSceneQueryBatch(() => tapVisibility(occluders, basis, eye, world, depth, near, radius, orthographic, state));
}

/** A fresh tap state: every tap is cast on its first frame. */
export function createFlareTapState(): FlareTapState {
  return { visible: [], next: 0 };
}

function tapVisibility(
  occluders: readonly Occluder[], basis: LensFlareBasis, eye: AuraVec3,
  world: AuraVec3, depth: number, near: number, radius: number, orthographic: boolean,
  state?: FlareTapState
): number {
  const castTap = (index: number): boolean => {
    const tap = taps[index]!;
    const start: [number, number, number] = [0, 0, 0];
    const direction: [number, number, number] = [0, 0, 0];
    // Begin at the near plane. A perspective ray diverges from the eye,
    // while orthographic rays translate in parallel with the sample.
    for (let i = 0; i < 3; i++) {
      const point = world[i]! + radius * (tap[0]! * basis.right[i]! + tap[1]! * basis.up[i]!);
      const slope = orthographic ? basis.forward[i]! : (point - eye[i]!) / depth;
      start[i] = point - (depth - near) * slope;
      direction[i] = slope;
    }
    const length = Math.hypot(...direction);
    for (let i = 0; i < 3; i++) direction[i] = direction[i]! / length;
    const end = (depth - near) * length * (1 - 1e-6);
    return !occluders.some(({ item, bounds }) =>
      (!bounds || crosses(bounds, start, direction, end)) &&
      intersectRenderItem(item, item.label, item.diagnosticNodeId, start, direction, 0, end).length > 0
    );
  };
  // Every tap ray lies within radius of the central ray (perspective rays converge toward the eye), so one capsule test
  // per occluder drops the boxes no ray can cross before any per-ray work.
  const near0: [number, number, number] = [0, 0, 0], axis: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const slope = orthographic ? basis.forward[i]! : (world[i]! - eye[i]!) / depth;
    near0[i] = world[i]! - (depth - near) * slope;
    axis[i] = slope;
  }
  const axisLength = Math.hypot(...axis);
  for (let i = 0; i < 3; i++) axis[i] = axis[i]! / axisLength;
  const axisEnd = (depth - near) * axisLength;
  const reach = radius * 1.001 + 1e-6;
  occluders = occluders.filter(({ bounds }) => !bounds || crossesGrown(bounds, reach, near0, axis, axisEnd));
  if (!occluders.length) {
    // Nothing can cross a ray: every tap is open, and the round robin continues from here.
    if (state) { state.visible.length = taps.length; state.visible.fill(true); }
    return 1;
  }
  const results = new Array<boolean | undefined>(taps.length);
  if (state && state.visible.length === taps.length) {
    // Round robin: a few taps per frame. If any of them changed, the occlusion is moving: cast the rest now as well,
    // so a light that gets covered or uncovered responds on the same frame as with all nine.
    let changed = false;
    for (let i = 0; i < FLARE_TAPS_PER_FRAME; i++) {
      const index = (state.next + i) % taps.length;
      results[index] = castTap(index);
      if (results[index] !== state.visible[index]) changed = true;
    }
    state.next = (state.next + FLARE_TAPS_PER_FRAME) % taps.length;
    for (let index = 0; index < taps.length; index++) {
      if (results[index] === undefined) results[index] = changed ? castTap(index) : state.visible[index];
    }
  } else {
    for (let index = 0; index < taps.length; index++) results[index] = castTap(index);
  }
  let visible = 0;
  for (let index = 0; index < taps.length; index++) {
    if (state) state.visible[index] = results[index]!;
    if (results[index]) visible++;
  }
  return visible / taps.length;
}

export interface FlareCameraSample {
  readonly eye: AuraVec3;
  readonly basis: LensFlareBasis;
  readonly projection: string;
  readonly time: number;
}

export function flareCameraCut(previous: FlareCameraSample | undefined, current: FlareCameraSample): boolean {
  if (!previous || previous.projection !== current.projection || current.time < previous.time ||
      current.time - previous.time > 250) return true;
  const distance = (a: AuraVec3, b: AuraVec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // Match the renderer's five-unit translation cut and catch large rotations.
  return distance(previous.eye, current.eye) > 5 ||
    distance(previous.basis.forward, current.basis.forward) > 0.5 ||
    distance(previous.basis.up, current.basis.up) > 0.5;
}

// PR 0b-2 carve-out (CONTRACTS.md §3.3) — verbatim move from Renderer.ts; 0 changed logic lines.
// File: packages/rendering/src/renderer/SkinnedBounds.ts — owner lane 06.

import type { SkinningPaletteBinding } from "../ForwardPass";
import type { RenderItem } from "../contracts/renderItem.js";
import type { SkinnedBoundsProvider } from "../contracts/shadows.js";
import { type Bounds3, Geometry } from "../Geometry";
import type { VertexBuffer } from "../VertexBuffer";
import type { VertexAttributeSemantic, VertexFormat } from "../VertexFormat";
import { computeSkinnedGeometryBounds, computeSkinnedGeometryBoundsFromJointBoxes } from "../SkinningBounds";
import { paletteKeyOf } from "../SkinningUniforms";
import { rendererQrFlags } from "./FrameGraph";
import type { QrFlags } from "../contracts/core";
import { toMat4 } from "./RenderShared";
import { Bounds3 as SceneBounds3, identityMat4 } from "@aura3d/scene";

/**
 * `flags` are the drawing renderer's (`rendererQrFlags(device)`). 6.0: without them the module-level default flags
 * decided, which carry no `A3D_QR_ANIMATION` in an app, so frame culling fell to the exact per-vertex CPU skinning of
 * every skinned draw on every frame (Iron Crown with a reflection probe, whose WebGPU frames are asynchronous: 60 to 30 fps).
 */
export function skinnedItemLocalBounds(geometry: Geometry, skinning: SkinningPaletteBinding, flags: QrFlags = rendererQrFlags()): Bounds3 {
  if (flags.on("A3D_QR_ANIMATION")) {
    // T2.6 — per-joint AABBs keyed on `paletteKey`: two actors sharing one
    // geometry keep independent caches (E26); actors without a stamped
    // palette key fall back to their own geometry-keyed bucket — kept separate
    // from the legacy map so a joint-box bound never answers a legacy lookup.
    const key = (paletteKeyOf(skinning) as object | null) ?? geometry;
    const cached = skinnedJointBoxBoundsCache.get(key);
    if (cached && matchesBoundsCache(cached, geometry, skinning)) return cached.bounds;
    const bounds = computeSkinnedGeometryBoundsFromJointBoxes(geometry, skinning);
    skinnedJointBoxBoundsCache.set(key, snapshotBoundsCache(geometry, skinning, bounds));
    return bounds;
  }
  const cached = skinnedCullingBoundsCache.get(geometry);
  if (cached && matchesBoundsCache(cached, geometry, skinning)) {
    return cached.bounds;
  }
  const bounds = computeSkinnedGeometryBounds(geometry, skinning);
  skinnedCullingBoundsCache.set(geometry, snapshotBoundsCache(geometry, skinning, bounds));
  return bounds;
}

interface SkinnedBoundsCacheEntry {
  readonly geometry: Geometry;
  readonly format: VertexFormat;
  readonly sourceBounds: Bounds3;
  readonly jointCount: number;
  readonly extraInfluences: boolean;
  readonly streams: readonly { readonly semantic: VertexAttributeSemantic; readonly buffer: VertexBuffer; readonly revision: number }[];
  readonly matrices: Float32Array;
  readonly bounds: Bounds3;
}

const skinnedCullingBoundsCache = new WeakMap<object, SkinnedBoundsCacheEntry>();
const skinnedJointBoxBoundsCache = new WeakMap<object, SkinnedBoundsCacheEntry>();

function snapshotBoundsCache(geometry: Geometry, skinning: SkinningPaletteBinding, bounds: Bounds3): SkinnedBoundsCacheEntry {
  const format = geometry.vertexBuffer.format;
  const streams = (["position", "joints", "weights", "joints1", "weights1"] as const)
    .filter((semantic) => format.hasAttribute(semantic))
    .map((semantic) => {
      const buffer = geometry.getAttributeBuffer(semantic);
      return { semantic, buffer, revision: buffer.revision };
    });
  return {
    geometry, format, sourceBounds: geometry.bounds, jointCount: skinning.jointCount,
    extraInfluences: skinning.extraInfluences === true, streams,
    matrices: new Float32Array(skinning.matrices), bounds
  };
}

function matchesBoundsCache(cached: SkinnedBoundsCacheEntry, geometry: Geometry, skinning: SkinningPaletteBinding): boolean {
  return cached.geometry === geometry && cached.format === geometry.vertexBuffer.format && cached.sourceBounds === geometry.bounds
    && cached.jointCount === skinning.jointCount && cached.extraInfluences === (skinning.extraInfluences === true)
    && float32ArraysEqual(cached.matrices, skinning.matrices)
    && cached.streams.every(({ semantic, buffer, revision }) =>
      geometry.getAttributeBuffer(semantic) === buffer && buffer.revision === revision);
}

function float32ArraysEqual(left: Float32Array, right: Float32Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * T0.13 — C-11 `SkinnedBoundsProvider` for PRD-06. Answers the skinned
 * world-space AABB for a render item: the same computation the legacy culling
 * path performs (`skinnedItemLocalBounds`, which already keys its cache on the
 * palette contents), transformed to world by the item's `modelMatrix`. Returns
 * null for items without a skinning palette so other providers/lane-02
 * fallbacks keep their say.
 *
 * T2.6 replaces `skinnedItemLocalBounds` with per-joint AABBs keyed on
 * `paletteKey`; the provider signature is stable across that swap.
 */
// The C-11 provider contract returns a fresh Float32Array per call; callers
// consume it immediately (grow a bounds accumulator), so one scratch per
// provider is safe and keeps the per-frame allocation at zero.
const worldBoundsScratch = new Float32Array(6);

export const prd06SkinnedBounds: SkinnedBoundsProvider = {
  worldBounds(item: RenderItem): Float32Array | null {
    const skinning = item.skinning;
    if (!skinning) return null;
    const local = skinnedItemLocalBounds(item.geometry, skinning);
    const modelMatrix = toMat4(item.modelMatrix ?? identityMat4(), "modelMatrix", item.label);
    const world = new SceneBounds3(
      [local.min[0], local.min[1], local.min[2]],
      [local.max[0], local.max[1], local.max[2]]
    ).transform(modelMatrix);
    worldBoundsScratch[0] = world.min[0];
    worldBoundsScratch[1] = world.min[1];
    worldBoundsScratch[2] = world.min[2];
    worldBoundsScratch[3] = world.max[0];
    worldBoundsScratch[4] = world.max[1];
    worldBoundsScratch[5] = world.max[2];
    return worldBoundsScratch;
  }
};

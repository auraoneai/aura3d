// Scene-snapshot queries of the compiler and camera helpers: split from scene.ts, which every app loads at startup.
import type { AuraCameraFrameAssetOptions, AuraSceneNode, AuraSceneSnapshot } from "./types.js";
import type { AuraClipGroup, AuraClipGroupSnapshot } from "./clipping.js";
import { AURA_NORMALIZED_MODEL_MAX_DIMENSION, boundsFromAsset, boundsHeight, boundsMaxDimension, boundsSize } from "../SceneGroundingUtils.js";
import { isPositiveFinite } from "../sceneMathCore.js";
import { scanStudioMaterials, liveClipping, LIVE_SCENE_CLIPPING } from "./scene.js";
import type { SceneWithLiveClipping } from "./scene.js";

/** True when some node's material came from `material.studioGlass` (used to opt that scene into physical transmission). */
export function sceneUsesStudioGlass(nodes: readonly AuraSceneNode[]): boolean {
  return scanStudioMaterials(nodes).glass;
}

/** Internal rendering seam: JSON-loaded snapshots naturally fall back to their copied state. */
export function getSceneClipping(snapshot: AuraSceneSnapshot): AuraClipGroup | AuraClipGroupSnapshot | undefined {
  return liveClipping((snapshot as SceneWithLiveClipping)[LIVE_SCENE_CLIPPING], snapshot.clipping);
}

/**
 * Re-resolve a snapshot's look backdrop against an app's resolved `A3D_QR_LOOKS` value (`snapshot.lookBackground`).
 * Returns the same snapshot when nothing changes or the scene has no look backdrop.
 */
export function applyLookBackground<T extends AuraSceneSnapshot>(snapshot: T, looksOn: boolean): T {
  const choice = snapshot.lookBackground;
  if (!choice) return snapshot;
  const background = looksOn ? choice.look : choice.base;
  return background === snapshot.background ? snapshot : { ...snapshot, background };
}

export function resolveFrameAssetRenderScale(bounds: ReturnType<typeof boundsFromAsset>, options: AuraCameraFrameAssetOptions): number {
  const size = boundsSize(bounds);
  const height = Math.max(0.001, boundsHeight(bounds));
  const horizontalLength = Math.max(0.001, size[0], size[2]);
  const maxDimension = Math.max(0.001, boundsMaxDimension(bounds));
  if (isPositiveFinite(options.targetHeight)) return options.targetHeight / height;
  if (isPositiveFinite(options.targetLength)) return options.targetLength / horizontalLength;
  if (isPositiveFinite(options.targetMaxDimension)) return options.targetMaxDimension / maxDimension;
  return AURA_NORMALIZED_MODEL_MAX_DIMENSION / maxDimension;
}

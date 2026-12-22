// Asset bounds from typed-asset metadata: the part of SceneGroundingUtils.ts automatic camera framing needs at startup.
import type { Vec3 as CanonicalVec3 } from "@aura3d/scene/math";

export type Vec3 = Readonly<CanonicalVec3>;

/** Axis-aligned bounding box, matching `boundsMetadata` min/max corners. */
export interface SceneBounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface SceneAssetBoundsMetadata {
  readonly min?: readonly number[] | undefined;
  readonly max?: readonly number[] | undefined;
  readonly size?: readonly number[] | undefined;
  readonly center?: readonly number[] | undefined;
}

export interface SceneAssetLike {
  readonly bounds?: readonly number[] | undefined;
  readonly metadata?: {
    readonly boundsMetadata?: SceneAssetBoundsMetadata | undefined;
  } | undefined;
}

export const AURA_NORMALIZED_MODEL_MAX_DIMENSION = 1.55;

/**
 * Build bounds from a generated typed asset record.
 *
 * Prefer `metadata.boundsMetadata.min/max` because it preserves the real pivot
 * and grounding offset from inspection. Fall back to the legacy `bounds` size
 * array when only extents are available.
 */
export function boundsFromAsset(asset: SceneAssetLike): SceneBounds {
  const metadata = asset.metadata?.boundsMetadata;
  const min = toVec3(metadata?.min);
  const max = toVec3(metadata?.max);
  if (min && max) return { min, max };

  const size = toVec3(metadata?.size) ?? toVec3(asset.bounds);
  const center = toVec3(metadata?.center);
  if (size) return boundsFromSize(size, center ?? [0, 0, 0]);

  return boundsFromSize([1, 1, 1]);
}

/**
 * Convenience adapter: build {@link SceneBounds} from a `size` extent and an
 * optional `center`, matching the shape stored in `boundsMetadata`. When no
 * center is given the asset is treated as origin-centered.
 */
export function boundsFromSize(size: Vec3, center: Vec3 = [0, 0, 0]): SceneBounds {
  return {
    min: [center[0] - size[0] / 2, center[1] - size[1] / 2, center[2] - size[2] / 2],
    max: [center[0] + size[0] / 2, center[1] + size[1] / 2, center[2] + size[2] / 2]
  };
}

function toVec3(value: readonly number[] | undefined): Vec3 | undefined {
  if (!value || value.length < 3) return undefined;
  const vec: Vec3 = [Number(value[0]), Number(value[1]), Number(value[2])];
  return vec.every((component) => Number.isFinite(component)) ? vec : undefined;
}

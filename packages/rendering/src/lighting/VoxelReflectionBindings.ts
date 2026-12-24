/**
 * Per-draw voxel reflection binding (`a3d.voxelReflections` program feature). Independent of the single advanced
 * diffuse source (`AdvancedLightingBindings`), so a draw can combine DDGI, a lightmap or a radiance cache with
 * voxel reflections. The volume texture is borrowed, never disposed here.
 */
import { RenderDeviceError, type UniformValue } from "../RenderDevice";
import { Sampler } from "../Sampler";
import { TextureBinding } from "../TextureBinding";
import type { RenderItem } from "../contracts/renderItem";
import type { AdvancedLightingFrame } from "./AdvancedLightingBindings";
import type { VoxelIndirectRenderData } from "./VoxelIndirectLighting";

export { VOXEL_REFLECTIONS_FEATURE } from "../program/ProgramFeatures";
export const VOXEL_REFLECTION_BINDING = Symbol.for("@aura3d/rendering/voxel-reflection-binding");

export interface VoxelReflectionSource {
  readonly data: VoxelIndirectRenderData;
  readonly intensity: number;
  /** Roughness below which reflections walk base cells (mirror DDA); cones above it. */
  readonly mirrorRoughness: number;
  /** Maximum ray length in world units. */
  readonly maxDistance: number;
  /** Throws when the volume changed after the frame was prepared. */
  readonly assertCurrent: () => void;
}

interface Packet {
  readonly device: AdvancedLightingFrame["device"];
  readonly frameIndex: number;
  readonly source: VoxelReflectionSource;
  readonly uniforms: Readonly<Record<string, UniformValue>>;
}

type Tagged = RenderItem & { readonly [VOXEL_REFLECTION_BINDING]?: Packet };

function fail(message: string, code = "VOXEL_REFLECTIONS_BINDING_INVALID"): never {
  throw new RenderDeviceError(message, code, {});
}

const NEAREST = new Sampler({ minFilter: "nearest", magFilter: "nearest" });

/** The uniform values of a voxel reflection source (validated). */
export function voxelReflectionUniforms(source: VoxelReflectionSource): Readonly<Record<string, UniformValue>> {
  const { data } = source;
  const texture = data.texture;
  if (!texture || texture.disposed || texture.format !== "rgba32f" || texture.colorSpace !== "linear" || texture.mipLevelCount !== 1) {
    return fail("Voxel reflections require a live linear rgba32f volume texture");
  }
  if (data.levels.length < 1 || data.levels.length > 7) return fail("Invalid voxel reflection pyramid");
  if (!(source.intensity >= 0) || !Number.isFinite(source.intensity)) return fail("Invalid voxel reflection intensity");
  if (!(source.maxDistance > 0) || !Number.isFinite(source.maxDistance)) return fail("Invalid voxel reflection distance");
  if (!(source.mirrorRoughness >= 0 && source.mirrorRoughness <= 1)) return fail("Invalid voxel reflection mirror threshold");
  for (let axis = 0; axis < 3; axis += 1) {
    if (!(data.bounds.max[axis]! > data.bounds.min[axis]!)) return fail("Invalid voxel reflection bounds");
    if (!Number.isInteger(data.resolution[axis]) || data.resolution[axis]! < 1 || data.resolution[axis]! > 64) return fail("Invalid voxel reflection resolution");
  }
  const levels = new Float32Array(28);
  data.levels.forEach((level, i) => levels.set([...level.dimensions, level.offset], i * 4));
  // Steps: enough base-cell steps to cross the volume diagonally, capped for the shader loop.
  const steps = Math.min(256, Math.ceil(Math.hypot(...data.resolution) * 1.2));
  return {
    u_a3dVoxelReflTexture: new TextureBinding({ name: "u_a3dVoxelReflTexture", texture, sampler: NEAREST, required: true, expectedColorSpace: "linear", expectedDimension: "2d" }),
    u_a3dVoxelReflMin: new Float32Array([...data.bounds.min, source.mirrorRoughness]),
    u_a3dVoxelReflMax: new Float32Array([...data.bounds.max, source.maxDistance]),
    u_a3dVoxelReflResolution: new Float32Array([...data.resolution, data.levels.length]),
    u_a3dVoxelReflLevels: levels,
    u_a3dVoxelReflConfig: new Float32Array([steps, 0, 0, 0]),
    u_a3dVoxelReflIntensity: source.intensity
  };
}

/** Attach voxel reflections to a draw for one frame (returns a copy). */
export function stampVoxelReflection(item: RenderItem, frame: AdvancedLightingFrame, source: VoxelReflectionSource): RenderItem {
  if (!frame?.device || !Number.isSafeInteger(frame.frameIndex)) return fail("Voxel reflections need a live frame", "VOXEL_REFLECTIONS_FRAME_UNAVAILABLE");
  source.assertCurrent();
  const packet: Packet = Object.freeze({ device: frame.device, frameIndex: frame.frameIndex, source, uniforms: voxelReflectionUniforms(source) });
  return { ...item, [VOXEL_REFLECTION_BINDING]: packet } as Tagged;
}

/** True when the item carries a voxel reflection packet, current or not. @internal */
export function hasVoxelReflectionBinding(item: RenderItem): boolean { return (item as Tagged)[VOXEL_REFLECTION_BINDING] !== undefined; }

/** The draw's voxel reflection uniforms for this frame, or null. */
export function voxelReflectionItemBinding(item: RenderItem, frame?: Pick<AdvancedLightingFrame, "device" | "frameIndex">): Readonly<Record<string, UniformValue>> | null {
  const packet = (item as Tagged)[VOXEL_REFLECTION_BINDING];
  if (!packet) return null;
  if (!frame || frame.device !== packet.device || frame.frameIndex !== packet.frameIndex) {
    return fail("Voxel reflection binding does not belong to this frame", "VOXEL_REFLECTIONS_FRAME_MISMATCH");
  }
  packet.source.assertCurrent();
  return packet.uniforms;
}

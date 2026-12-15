import { assertAuraCustomMaterialSpec } from "../materials/customSpec.js";
import type { AuraCustomMaterialSpec, AuraMaterialSpec, AuraTextureRef } from "./types.js";
import { velocityShaders } from "./shaders/velocity.js";

export interface VelocityOptions {
  /** Column-major previous projection * view * model. Omission resets history. */
  readonly previousMvp?: ArrayLike<number>;
  readonly cameraCut?: boolean;
  /** Signed UV displacement per frame. Capped mode matches the temporal MRT. */
  readonly mode?: "raw" | "capped";
  /** Equal-size linear floating point RGB(A) textures of object-space positions,
   * indexed row-major by vertex ID, after morphing and skinning. */
  readonly deformation?: { readonly current: AuraTextureRef; readonly previous: AuraTextureRef };
}

/** Draw into a signed floating point target. The caller advances previousMvp
 * and the optional pose pair each frame. Instance transforms are held fixed. */
export function velocityMaterial(options: VelocityOptions = {}): AuraMaterialSpec {
  if (options.mode !== undefined && options.mode !== "raw" && options.mode !== "capped") throw new TypeError("material.velocity: expected raw or capped mode");
  if (options.cameraCut !== undefined && typeof options.cameraCut !== "boolean") throw new TypeError("material.velocity: cameraCut must be boolean");
  const matrix = options.previousMvp ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  if (matrix.length !== 16 || Array.from(matrix).some(v => !Number.isFinite(v) || !Number.isFinite(Math.fround(v)))) {
    throw new RangeError("material.velocity: previousMvp needs 16 finite elements");
  }
  const pose = options.deformation;
  if (pose !== undefined && (!pose?.current || !pose.previous)) throw new TypeError("material.velocity: both deformation textures are required");
  const custom: AuraCustomMaterialSpec = {
    ...velocityShaders(!!pose),
    uniforms: {
      cameraCut: { type: "f32", value: options.cameraCut || options.previousMvp === undefined ? 1 : 0 },
      previousMvp: { type: "mat4", value: Array.from(matrix) },
      velocityCap: { type: "f32", value: options.mode === "capped" ? 0.25 : 0 },
      ...(pose ? {
        currentPositions: { type: "texture2d" as const, value: pose.current },
        previousPositions: { type: "texture2d" as const, value: pose.previous }
      } : {})
    },
    fog: false
  };
  assertAuraCustomMaterialSpec(custom, "material.velocity");
  return { kind: "custom", custom, toneMapped: false, fog: false };
}

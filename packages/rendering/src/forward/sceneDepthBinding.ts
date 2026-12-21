/**
 * `a3d_scene_depth` binding for `material.custom` / node materials (`material.custom({ sceneDepth: true })`).
 *
 * Blended draws run in the transparent phase, after `SceneDepthCopyPass` has snapshotted the opaque depth into
 * `aura.scene.depth.copy`; they sample that copy. Opaque draws (which run while the copy is still
 * being produced) and frames without a copy get `u_a3dSceneDepthSize.z = 0`, so the helpers report "no occluder".
 * Both backends require a real same-device depth texture in a depth slot, so the unavailable case binds a 1x1 depth
 * target (its contents are never read: the helpers check `u_a3dSceneDepthSize.z` first).
 */
import { DEPTH_TEXTURE_SAMPLER, ensureSceneDepthCopyTarget } from "../renderer/SceneDepthCopyPass";
import { FRAME_RESOURCES, type FrameContributorContext } from "../contracts/frameGraph";
import { sceneDepthCopyTexture } from "../vfx/SceneDepthAdapter";
import { depthModeId } from "../DepthConvention";
import { TextureBinding } from "../TextureBinding";
import type { RenderDevice, RenderShaderProgram, RenderTarget, UniformValue } from "../RenderDevice";
import type { RenderState } from "../Material";

export const SCENE_DEPTH_UNIFORM = "u_a3dSceneDepth";
export const SCENE_DEPTH_INFO_UNIFORM = "u_a3dSceneDepthInfo";
export const SCENE_DEPTH_SIZE_UNIFORM = "u_a3dSceneDepthSize";

const fallbackTargets = new WeakMap<RenderDevice, RenderTarget>();

function fallbackDepthBinding(device: RenderDevice): TextureBinding {
  const current = fallbackTargets.get(device) ?? null;
  const target = ensureSceneDepthCopyTarget(device, current, 1, 1);
  if (target !== current) fallbackTargets.set(device, target);
  return new TextureBinding({ name: SCENE_DEPTH_UNIFORM, texture: target.depthTexture!, sampler: DEPTH_TEXTURE_SAMPLER, required: false, expectedDimension: "2d" });
}

/** True when a draw with `state` runs in the transparent phase, after the opaque depth snapshot (blended draws). */
export function drawsAfterSceneDepthCopy(state: Pick<RenderState, "blend">): boolean {
  return state.blend === true;
}

/**
 * Bind `u_a3dSceneDepth` / `_Info` / `_Size` when `shader` reflects them. `afterCopy` is true for transparent-phase
 * draws; `zeroToOne` is the frame's projection clip range.
 */
export function applySceneDepthUniforms(
  device: RenderDevice,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  frameContext: FrameContributorContext | undefined,
  afterCopy: boolean,
  zeroToOne: boolean
): void {
  const reflected = shader.reflection.uniforms;
  if (!reflected.has(SCENE_DEPTH_UNIFORM) && !reflected.has(SCENE_DEPTH_SIZE_UNIFORM)) return;
  const copy = afterCopy && frameContext ? sceneDepthCopyTexture(frameContext.blackboard.get(FRAME_RESOURCES.sceneDepthCopy)) : null;
  const linearize = frameContext?.sceneDepth?.linearize;
  const available = copy !== null && linearize !== undefined;
  if (reflected.has(SCENE_DEPTH_UNIFORM)) {
    uniforms.set(SCENE_DEPTH_UNIFORM, available
      ? new TextureBinding({ name: SCENE_DEPTH_UNIFORM, texture: copy, sampler: DEPTH_TEXTURE_SAMPLER, required: false, expectedDimension: "2d" })
      : fallbackDepthBinding(device));
  }
  uniforms.set(SCENE_DEPTH_INFO_UNIFORM, new Float32Array([
    linearize?.near ?? 0.1,
    linearize?.far ?? 1000,
    linearize?.orthographic ? 1 : 0,
    depthModeId(linearize?.depth)
  ]));
  uniforms.set(SCENE_DEPTH_SIZE_UNIFORM, new Float32Array([
    available ? copy.width : 1,
    available ? copy.height : 1,
    available ? 1 : 0,
    zeroToOne ? 1 : 0
  ]));
}

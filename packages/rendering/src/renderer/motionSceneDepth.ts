import type { RenderDevice, RenderTarget } from "../RenderDevice";
import { SceneDepthCopyPass, sceneDepthCopied } from "./SceneDepthCopyPass";

/**
 * One depth per pixel of the drawn scene for the motion pass. Without it the pass repeats every opaque draw, so a
 * multisampled scene is resolved: WebGL2 blits its depth texture when the target changes, WebGPU takes the nearest sample.
 * A function, not a private method: private members of `Renderer` are part of the public declarations.
 */
export function motionSceneDepth(
  device: RenderDevice,
  scene: RenderTarget,
  velocity: RenderTarget,
  depthCopy: (width: number, height: number, storage: NonNullable<RenderTarget["depthStorage"]>) => RenderTarget
): RenderTarget["depthTexture"] {
  if ((scene.sampleCount ?? 1) === 1 || device.kind === "webgl2") return scene.depthTexture;
  if (device.kind !== "webgpu" || scene.sampleCount !== 4 || !scene.multisampledDepthTexture || !device.drawChecked
    || scene.width !== velocity.width || scene.height !== velocity.height || device.getDepthConvention?.()?.mode === "logarithmic") return undefined;
  const copy = depthCopy(scene.width, scene.height, scene.depthStorage ?? "fixed");
  // The transparent draws often took this copy already.
  if (!sceneDepthCopied(scene, copy)) new SceneDepthCopyPass(scene, copy, []).execute({ device, width: scene.width, height: scene.height });
  return copy.depthTexture;
}

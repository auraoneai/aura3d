import type { Mat4 } from "@aura3d/scene";

/**
 * View and projection of `material.custom` shaders for this raster pass. A shader that multiplies `u_projectionMatrix` by
 * `u_viewMatrix` itself has to land on the same samples as the generated programs, so it gets the jittered (TAA) or offset
 * (SSAA) projection; with the plain one its surface sat up to half a pixel off and fought coplanar neighbours. A camera
 * whose shader projection differs from the frame projection keeps the one it authored.
 */
export function rasterCustomCamera(camera: { readonly shaderViewMatrix?: Mat4; readonly shaderProjectionMatrix?: Mat4 } | undefined,
  frame: Float32Array | readonly number[] | undefined, raster: Float32Array | readonly number[] | undefined
): { readonly viewMatrix?: Mat4; readonly projectionMatrix?: Float32Array | readonly number[] } | undefined {
  const authored = camera?.shaderProjectionMatrix;
  if (!camera || (!camera.shaderViewMatrix && !authored)) return undefined;
  const projection = raster && raster !== frame && frame && authored && authored.every((value, index) => value === frame[index]) ? raster : authored;
  return { viewMatrix: camera.shaderViewMatrix, projectionMatrix: projection };
}

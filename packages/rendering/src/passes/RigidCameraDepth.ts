import { multiplyMat4, type Mat4 } from "@aura3d/scene";
import { resolveDepthDrawState, type DepthConvention } from "../DepthConvention";
import { customDepthShaderKeyOf } from "../DepthPass";
import { hasForwardDrawHooks, renderItemHasNegativeHandedness, type RenderItem } from "../ForwardPass";
import { MaterialInstance } from "../MaterialInstance";
import type { RenderCommandState, RenderDevice, RenderTarget } from "../RenderDevice";
import { directRigidDrawsAvailable, directRigidGeometry, encodeRigidDraws, RIGID_DEPTH_PROGRAM, RIGID_DRAW_FLOATS, RIGID_DRAW_LAYOUT, type DirectRigidDraw } from "../webgpu/RigidDraws";

/** Larger instance sets keep the resident buffers of `DepthPass`; smaller ones are cheaper to send with the list. */
const MAX_INSTANCES = 512;

/** An opaque surface whose depth is its positions under its matrices, with nothing cut out, deformed or streamed. Instance colours cannot change it: only a masked surface reads their alpha. */
export function plainDepth(item: RenderItem): boolean {
  const material = item.material, state = (material instanceof MaterialInstance ? material.baseMaterial : material)?.renderState;
  const cutoff = material?.getParameter("u_alphaCutoff"), instances = item.instanceTransforms;
  return item.geometry.topology === "triangles" && directRigidGeometry(item.geometry) && !item.geometry.drawRange && !item.drawRange && !item.shadowGeometry
    && !item.skinning && !item.morphTargets && !item.morphWeights && !item.instanceAttributes?.length && item.instanceCount === undefined && !item.gpuStreams
    && (!instances || (instances.length >= 16 && instances.length <= MAX_INSTANCES * 16))
    && !(typeof cutoff === "number" && cutoff > 0) && !state?.alphaHash && !state?.alphaToCoverage && !state?.blend && (state?.blendMode ?? "opaque") === "opaque"
    && !item.onBeforeShadow && !item.onAfterShadow && !item.globalClipping && !item.materialClipping && !item.inheritedClipping?.length
    && (item as { readonly multiDraw?: unknown }).multiDraw === undefined && (item as { readonly gpuInstances?: unknown }).gpuInstances === undefined
    && !(material instanceof MaterialInstance ? material.baseMaterial as { readonly clipping?: unknown } : material as { readonly clipping?: unknown } | undefined)?.clipping
    && customDepthShaderKeyOf(material) === undefined;
}

/**
 * Draw the plain opaque casters' camera depth into the active target with one WebGPU render pass, with the depth values
 * and face culling of `DepthPass`. Returns the casters that still need `DepthPass`: all of them on WebGL2 or when a
 * frame setting is in use that the direct encoder does not carry.
 */
export function drawRigidCameraDepth(device: RenderDevice, target: RenderTarget, casters: readonly RenderItem[], viewProjection: Mat4, convention: DepthConvention | undefined): readonly RenderItem[] {
  if (convention?.mode === "logarithmic" || hasForwardDrawHooks() || !directRigidDrawsAvailable(device, target)) return casters;
  const rest: RenderItem[] = [], draws: DirectRigidDraw[] = [], states: RenderCommandState[] = [];
  const blocks = new Float32Array(casters.length * RIGID_DRAW_FLOATS), current = device.getDepthConvention?.();
  for (const item of casters) {
    if (!plainDepth(item)) { rest.push(item); continue; }
    const { geometry, geometryMatrix, modelMatrix, instanceTransforms } = item;
    const count = geometry.indexBuffer?.count ?? geometry.vertexBuffer.vertexCount;
    if (count === 0) continue;
    const at = draws.length * RIGID_DRAW_FLOATS;
    let raster = modelMatrix ? multiplyMat4(viewProjection, modelMatrix as unknown as Mat4) : viewProjection;
    if (instanceTransforms) {
      for (let i = 0; i < 16; i += 5) blocks[at + RIGID_DRAW_LAYOUT.geometry + i] = 1;
      if (geometryMatrix) blocks.set(geometryMatrix, at + RIGID_DRAW_LAYOUT.geometry);
    } else if (geometryMatrix && !isIdentity(geometryMatrix)) raster = multiplyMat4(raster, geometryMatrix as unknown as Mat4);
    blocks.set(raster, at + RIGID_DRAW_LAYOUT.raster);
    draws.push({ geometry, range: { start: 0, count }, instances: instanceTransforms ? "still" : "none", instanceCount: instanceTransforms ? instanceTransforms.length / 16 : 1,
      ...(instanceTransforms ? { moving: [instanceTransforms, NONE] as const } : {}) });
    states.push(resolveDepthDrawState(cameraDepthState(item, convention), current));
  }
  if (draws.length > 0) encodeRigidDraws(device, target, RIGID_DEPTH_PROGRAM, draws, blocks, states, convention?.clipRange === "zero-to-one");
  return rest;
}
const NONE: readonly number[] = [];

function isIdentity(m: ArrayLike<number>): boolean {
  for (let i = 0; i < 16; i += 1) if (m[i] !== (i % 5 === 0 ? 1 : 0)) return false;
  return true;
}

function cameraDepthState(item: RenderItem, convention: DepthConvention | undefined): RenderCommandState {
  const state = (item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material)?.renderState;
  const side = state?.cullMode ?? "back", mirrored = side !== "none" && renderItemHasNegativeHandedness(item, true) !== (state?.frontFace === "cw");
  return {
    depthTest: true, depthWrite: true, blend: false, depthCompare: "less-equal",
    cullMode: !mirrored ? side : side === "back" ? "front" : "back",
    ...(convention?.mode === "reversed" ? { depthCompareV2: "greater-equal" as const, depthConventionApplied: true } : {})
  };
}

import type { AuraAssetRef, AuraMaterialSpec, AuraTextureRef } from "./types.js";
import { materialNode, tsl, type TslInput, type TslMaterialNodeOptions, type TslNode } from "./tsl/index.js";
import { toNode } from "./tsl/ir.js";

export type NormalNodeOptions = Omit<TslMaterialNodeOptions, "roughnessNode" | "metalnessNode" | "colorNode" | "emissiveNode">;

export interface MatcapNodeOptions extends NormalNodeOptions {
  readonly map: AuraTextureRef | AuraAssetRef<"texture">;
  /** Linear RGB multiplier. */
  readonly colorNode?: TslInput;
  /** Replace the lookup with a vec2, or transform the projected UV derived from normalNode. */
  readonly uvNode?: TslInput | ((projected: TslNode) => TslInput);
}

const commonKeys = new Set([
  "normalNode", "opacityNode", "positionNode", "alphaTest", "backend", "transparent", "depthWrite",
  "depthTest", "side", "blending", "fog", "depthFunc", "polygonOffset", "colorWrite", "stencil",
  "blendEquation", "shadowSide", "defines", "castShadow"
]);

function checkOptions(options: NormalNodeOptions, family: "normalNode" | "matcapNode"): void {
  for (const key of Object.keys(options)) {
    if (commonKeys.has(key) || (family === "matcapNode" && ["map", "uvNode", "colorNode"].includes(key))) continue;
    throw new TypeError(`material.${family}: unsupported option '${key}'`);
  }
}

function unitOr(value: TslNode, fallback: TslNode): TslNode {
  return tsl.select(value.dot(value).greaterThan(1e-12), value, fallback).normalize();
}

function viewNormal(normal: TslInput = tsl.normalWorld): TslNode {
  const n = toNode(normal);
  if (n.type !== "vec3") throw new TypeError("normalNode requires a world-space vec3");
  return unitOr(tsl.cameraNormalMatrix.mul(n), tsl.vec3(0, 0, 1)).mul(tsl.faceDirection);
}

export function normalPreviewColor(normal?: TslInput): TslNode {
  return viewNormal(normal).mul(0.5).add(0.5);
}

function projectedUV(normal?: TslInput): TslNode {
  const n = viewNormal(normal);
  const forward = tsl.vec3(0, 0, 1);
  // Projecting the origin distinguishes perspective (w=0) from orthographic (w=1).
  const perspective = tsl.cameraProjectionMatrix.mul(tsl.vec4(0, 0, 0, 1)).w.equal(0);
  const eye = tsl.select(perspective, unitOr(tsl.positionView.negate(), forward), forward);
  const right = unitOr(tsl.vec3(eye.z, 0, eye.x.negate()), tsl.vec3(1, 0, 0));
  const up = eye.cross(right);
  // Inset the rim to keep silhouette samples inside the matcap disk.
  return tsl.vec2(right.dot(n), up.dot(n)).mul(0.495).add(0.5);
}

export function matcapNodeColor({ map, normalNode, uvNode, colorNode }: MatcapNodeOptions): TslNode {
  if (!map) throw new TypeError("material.matcapNode requires a texture map");
  if (normalNode !== undefined && uvNode !== undefined && typeof uvNode !== "function") {
    throw new TypeError("Use a uvNode callback to transform the lookup derived from normalNode");
  }
  const uv = typeof uvNode === "function" ? uvNode(projectedUV(normalNode)) : uvNode ?? projectedUV(normalNode);
  const sample = tsl.texture(map, uv, { name: "matcapMap" });
  const rgb = map.kind === "aura-asset-ref" ? tsl.sRGBTransferEOTF(sample.rgb) : sample.rgb;
  if (colorNode === undefined) return tsl.vec4(rgb, sample.a);
  const tint = toNode(colorNode);
  if (tint.type !== "vec3") throw new TypeError("material.matcapNode colorNode requires vec3");
  return tsl.vec4(rgb.mul(tint), sample.a);
}

/** Unlit view-space RGB encoding of a world-space procedural normal, paired GLSL and WGSL. */
export function normalNodeMaterial(options: NormalNodeOptions = {}): AuraMaterialSpec {
  checkOptions(options, "normalNode");
  const { normalNode, ...rest } = options;
  return materialNode({ ...rest, colorNode: normalPreviewColor(normalNode) });
}

/** Unlit view-relative matcap graph with optional UV transform and linear tint. */
export function matcapNodeMaterial(options: MatcapNodeOptions): AuraMaterialSpec {
  checkOptions(options, "matcapNode");
  const { normalNode, map, uvNode, colorNode, ...rest } = options;
  return materialNode({ ...rest, colorNode: matcapNodeColor({ normalNode, map, uvNode, colorNode }) });
}

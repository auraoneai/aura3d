import type { RenderTargetDepthFormat, RenderTargetDescriptor } from "./RenderDevice";
import type { TextureBinding } from "./TextureBinding";

/** The sampled view retains the legacy depth24 format family. This describes its actual backing. */
export interface DepthAttachmentDescriptor {
  readonly format: RenderTargetDepthFormat;
  readonly precision: "fixed" | "float";
  readonly stencil: boolean;
  readonly aspect: "depth-only";
  readonly comparison: boolean;
}

export function describeDepthAttachment(target: RenderTargetDescriptor, floating: boolean, stencil: boolean): DepthAttachmentDescriptor {
  const format = target.depthFormat ?? (floating
    ? stencil ? "depth32f-stencil8" : "depth32f"
    : stencil ? "depth24-stencil8" : "depth24");
  return Object.freeze({ format, precision: format.startsWith("depth32f") ? "float" : "fixed",
    stencil: format.endsWith("-stencil8"), aspect: "depth-only", comparison: target.depthCompare === true });
}

// depth2d remains load-only in WGSL for compatibility with existing layouts.
export const depthBindings = {
  depth2d: { dimension: "2d", glsl: "sampler2D", sampler: null },
  "depth2d-array": { dimension: "2d-array", glsl: "sampler2DArray", sampler: "non-filtering" },
  "depth-cube": { dimension: "cube", glsl: "samplerCube", sampler: "non-filtering" },
  "depth2d-compare": { dimension: "2d", glsl: "sampler2DShadow", sampler: "comparison" },
  "depth2d-array-compare": { dimension: "2d-array", glsl: "sampler2DArrayShadow", sampler: "comparison" },
  "depth-cube-compare": { dimension: "cube", glsl: "samplerCubeShadow", sampler: "comparison" }
} as const;
export type DepthBindingKind = keyof typeof depthBindings;

export function isDepthBindingKind(kind: string): kind is DepthBindingKind {
  return Object.prototype.hasOwnProperty.call(depthBindings, kind);
}

export function depthBindingError(kind: DepthBindingKind, binding: TextureBinding): string | null {
  const { dimension, sampler } = depthBindings[kind];
  if (binding.texture?.dimension !== dimension || binding.texture.format !== "depth24") return `requires a ${dimension} depth texture`;
  if ((sampler === "comparison") !== ((binding.sampler.compareFunction ?? binding.sampler.compare) !== undefined)) {
    return sampler === "comparison" ? "requires a comparison depth binding" : "requires a non-comparison depth binding";
  }
  return null;
}

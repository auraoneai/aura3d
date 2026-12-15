import { outlineCutoutShaders } from "@aura3d/rendering/contracts";
import { PortableShaderMaterial, VertexFormat, type ShaderLibrary, type TextureBinding } from "@aura3d/rendering";

export interface OutlineMask {
  readonly library: ShaderLibrary;
  readonly texture?: TextureBinding;
  readonly uv?: "uv" | "uv1";
  readonly vertexAlpha: boolean;
  readonly alpha: number;
  readonly cutoff: number;
}

export const maskFormat = new VertexFormat([
  { semantic: "position", components: 3, offset: 0 },
  { semantic: "uv", components: 2, offset: 12 },
  { semantic: "color", components: 4, offset: 20 }
], 36);

let nextId = 0;

// Test the source alpha independently from the shell's RGB and opacity.
// Interpolation commutes with the affine texture transform baked into the UVs.
export function cutoutMaterial(mask: OutlineMask, color: readonly [number, number, number, number]): PortableShaderMaterial {
  const mapped = !!mask.texture;
  return new PortableShaderMaterial({
    name: `outline-mask-${nextId++}`,
    shaderLibrary: mask.library,
    requiredAttributes: ["a_position", "a_color", ...(mapped ? ["a_uv"] : [])],
    renderState: { cullMode: "front", depthTest: true, depthWrite: color[3] >= 1, blend: color[3] < 1 },
    uniforms: [
      { name: "u_outlineColor", kind: "vec4", value: color },
      { name: "u_mask", kind: "vec2", value: [mask.alpha, mask.cutoff] },
      ...(mask.texture ? [{ name: "u_cutout", kind: "texture2d" as const, value: mask.texture }] : [])
    ],
    sources: outlineCutoutShaders(mapped)
  });
}

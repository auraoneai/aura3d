import { uvSetShaderAttribute } from "./VertexFormat";
import { Material, type RenderState } from "./Material";
import { DEFAULT_TEXTURED_UNLIT_SHADER_NAME } from "./ShaderLibraryCore";
import { Sampler } from "./Sampler";
import { Texture } from "./Texture";
import { TextureBinding } from "./TextureBinding";
import { isDisplayColor } from "./wideGamutColor";

export interface TexturedUnlitMaterialOptions {
  readonly fog?: boolean;
  readonly name?: string;
  readonly texture: Texture;
  readonly texCoord?: number;
  readonly sampler?: Sampler;
  readonly textureTransform?: {
    readonly offset?: readonly [number, number];
    readonly scale?: readonly [number, number];
    readonly rotation?: number;
  };
  readonly color?: readonly [number, number, number, number];
  readonly renderState?: Partial<RenderState>;
}

/**
 * An unlit material that multiplies one texture by `color` (white by default). The geometry must have
 * `position` and `uv` attributes. `sampler` defaults to linear filtering clamped at the edges, and
 * `textureTransform` offsets, scales and rotates the UVs. The material does not own the texture: dispose
 * it yourself.
 *
 * @example
 * ```ts
 * import { createRenderTarget, Geometry, TexturedUnlitMaterial } from "@aura3d/engine/renderer";
 * import type { Renderer } from "@aura3d/engine/renderer";
 *
 * function createScreen(renderer: Renderer) {
 *   const feed = createRenderTarget(renderer, { width: 512, height: 512 });
 *   const material = new TexturedUnlitMaterial({ texture: feed.colorTexture, textureTransform: { scale: [1, -1] } });
 *   return { feed, item: { geometry: Geometry.box(), material } };
 * }
 * ```
 */
export class TexturedUnlitMaterial extends Material {
  constructor(options: TexturedUnlitMaterialOptions) {
    const color = options.color ?? [1, 1, 1, 1];
    validateColor(color);
    const coord = options.texCoord ?? 0;
    if (!Number.isInteger(coord) || coord < 0 || coord > 7) throw new RangeError("Unlit texture texCoord must be in [0, 7]");
    super({
      fog: options.fog,
      name: options.name ?? "textured-unlit",
      shaderKey: DEFAULT_TEXTURED_UNLIT_SHADER_NAME,
      renderState: options.renderState,
      parameters: {
        u_baseColor: color,
        u_baseColorTextureTexCoord: coord,
        u_baseColorMapping: [0, 0, 0, 0],
        u_baseColorLinear: [0, 0, 0, 0],
        u_baseColorTexture: new TextureBinding({
          name: "u_baseColorTexture",
          texture: options.texture,
          sampler: options.sampler,
          transform: options.textureTransform
        }),
        u_baseColorTextureOffset: options.textureTransform?.offset ?? [0, 0],
        u_baseColorTextureScale: options.textureTransform?.scale ?? [1, 1],
        u_baseColorTextureRotation: options.textureTransform?.rotation ?? 0,
        u_modelViewProjection: identityMatrix(),
        // P2 instanced-GLB path (muse3jsparity-PRD): zero instances by
        // default so non-instanced draws keep the legacy shader branch
        // bit-exact; applyInstanceBinding stamps real counts per item.
        u_instanceMatrices: defaultTexturedUnlitInstanceMatrices(),
        u_instanceCount: 0,
        u_instanceAttributeMode: 0
      },
      requiredAttributes: ["a_position", uvSetShaderAttribute(coord)],
      uniformSchema: [
        { name: "u_baseColor", kind: "vec4" },
        { name: "u_baseColorTextureTexCoord", kind: "float", required: false },
        { name: "u_baseColorMapping", kind: "vec4", required: false },
        { name: "u_baseColorLinear", kind: "vec4", required: false },
        { name: "u_baseColorTexture", kind: "texture2d" },
        { name: "u_baseColorTextureOffset", kind: "vec2" },
        { name: "u_baseColorTextureScale", kind: "vec2" },
        { name: "u_baseColorTextureRotation", kind: "float" },
        { name: "u_modelViewProjection", kind: "mat4" },
        { name: "u_instanceMatrices", kind: "any" },
        { name: "u_instanceCount", kind: "float" },
        { name: "u_instanceAttributeMode", kind: "float" }
      ]
    });
  }
}

/** 64 identity matrices: the uniform-path instance ceiling (mirrors ForwardPass MAX_GPU_INSTANCES). */
function defaultTexturedUnlitInstanceMatrices(): Float32Array {
  const matrices = new Float32Array(64 * 16);
  matrices[0] = 1;
  matrices[5] = 1;
  matrices[10] = 1;
  matrices[15] = 1;
  return matrices;
}

function validateColor(color: readonly [number, number, number, number]): void {
  if (color.length !== 4 || !isDisplayColor(color)) {
    throw new Error("TexturedUnlitMaterial color must contain four finite values in the Rec. 2020 gamut");
  }
}

function identityMatrix(): Float32Array {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1
  ]);
}

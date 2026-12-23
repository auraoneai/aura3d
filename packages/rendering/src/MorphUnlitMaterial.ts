import { TextureBinding } from "./TextureBinding";
import { Material } from "./Material";
import { DEFAULT_MORPH_UNLIT_SHADER_NAME } from "./ShaderLibraryCore";
import { isDisplayColor } from "./wideGamutColor";

export interface MorphUnlitMaterialOptions {
  readonly fog?: boolean;
  readonly name?: string;
  readonly color?: readonly [number, number, number, number];
}

export class MorphUnlitMaterial extends Material {
  constructor(options: MorphUnlitMaterialOptions = {}) {
    const color = options.color ?? [1, 1, 1, 1];
    validateColor(color);
    super({
      fog: options.fog,
      name: options.name ?? "morph-unlit",
      shaderKey: DEFAULT_MORPH_UNLIT_SHADER_NAME,
      parameters: {
        u_baseColor: color,
        // WebGL validates active samplers even on the non-texture branch. A
        // default sampler on unit zero could alias the last composited eye.
        u_morphDeltaTexture: new TextureBinding({ name: "u_morphDeltaTexture", required: false }),
        u_morphUsesTexture: 0,
        u_morphTargetCount: 0,
        u_modelViewProjection: identityMatrix()
      },
      requiredAttributes: ["a_position"],
      uniformSchema: [
        { name: "u_baseColor", kind: "vec4" },
        { name: "u_modelViewProjection", kind: "mat4" },
        { name: "u_morphPositionDeltas", kind: "any", required: false },
        { name: "u_morphNormalDeltas", kind: "any", required: false },
        { name: "u_morphWeights", kind: "vec4", required: false },
        { name: "u_morphTargetCount", kind: "float", required: false },
        { name: "u_morphDeltaTexture", kind: "any", required: false },
        { name: "u_morphUsesTexture", kind: "float", required: false },
        { name: "u_morphTextureWidth", kind: "float", required: false },
        { name: "u_morphRowsPerTarget", kind: "float", required: false },
        { name: "u_morphWeightArray", kind: "any", required: false }
      ]
    });
  }

  set color(value: readonly [number, number, number, number]) {
    validateColor(value);
    this.setParameter("u_baseColor", value);
  }

  get color(): readonly [number, number, number, number] {
    return this.getParameter("u_baseColor") as readonly [number, number, number, number];
  }
}

function validateColor(color: readonly [number, number, number, number]): void {
  if (color.length !== 4 || !isDisplayColor(color)) {
    throw new Error("MorphUnlitMaterial color must contain four finite values in the Rec. 2020 gamut");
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

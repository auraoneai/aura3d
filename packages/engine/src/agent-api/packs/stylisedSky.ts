import {
  buildStylisedSkyUniforms,
  STYLISED_SKY_SHADER_SOURCES,
  type StylisedSkyOptions,
  type StylisedSkyWeather
} from "@aura3d/rendering";
import type { AuraCustomMaterialSpec, AuraMaterialSpec, AuraPrimitiveNode } from "../nodes/types.js";
import type { AuraNodeBuilder } from "../nodes/builder.js";
import { primitives } from "../nodes/primitives.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";

export type AuraStylisedSkyWeather = StylisedSkyWeather;

export interface AuraStylisedSkyOptions extends StylisedSkyOptions {
  /** Optional sky dome node name (default `"stylised sky"`). */
  readonly name?: string;
}

/**
 * Builds the dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) procedural 24-hour painted cumulus
 * sky dome material adapted from MIT `patch/stylised-sky` & Eanpa Sky (zero external textures).
 */
export function createStylisedSkyMaterial(options: AuraStylisedSkyOptions = {}): {
  readonly material: AuraMaterialSpec;
  readonly state: ReturnType<typeof buildStylisedSkyUniforms>;
} {
  const owner = "sky.stylised";
  const state = buildStylisedSkyUniforms(options);
  const u = state.uniforms;

  const custom: AuraCustomMaterialSpec = {
    glsl: {
      vertex: STYLISED_SKY_SHADER_SOURCES.glsl.vertex,
      fragment: STYLISED_SKY_SHADER_SOURCES.glsl.fragment
    },
    wgsl: {
      vertex: STYLISED_SKY_SHADER_SOURCES.wgsl.vertex,
      fragment: STYLISED_SKY_SHADER_SOURCES.wgsl.fragment
    },
    uniforms: {
      skyZenith: { type: "vec4", value: [...u.skyZenith] },
      skyHorizon: { type: "vec4", value: [...u.skyHorizon] },
      skySunDir: { type: "vec4", value: [...u.skySunDir] },
      skyMoonDir: { type: "vec4", value: [...u.skyMoonDir] },
      skySunColor: { type: "vec4", value: [...u.skySunColor] },
      skyLightDir: { type: "vec4", value: [...u.skyLightDir] },
      skyLightColor: { type: "vec4", value: [...u.skyLightColor] },
      skyAmbSky: { type: "vec4", value: [...u.skyAmbSky] },
      skyAmbGround: { type: "vec4", value: [...u.skyAmbGround] },
      skyCloudA: { type: "vec4", value: [...u.skyCloudA] },
      skyCloudB: { type: "vec4", value: [...u.skyCloudB] },
      skyWind: { type: "vec4", value: [...u.skyWind] },
      skyWispA: { type: "vec4", value: [...u.skyWispA] },
      skyWispB: { type: "vec4", value: [...u.skyWispB] }
    },
    side: "back",
    depthWrite: false,
    depthTest: true,
    fog: false,
    castShadow: false
  };
  assertPureCustomMaterialSpec(custom, owner);
  return { material: { kind: "custom", custom }, state };
}

/**
 * `sky.stylised(options)`: zero-asset procedural 24-hour painted cumulus sky dome
 * (MIT `patch/stylised-sky` & Eanpa Sky), running natively on both WebGL2 (GLSL ES 3.00)
 * and WebGPU (WGSL) with smooth weather morphing (`clear | fair | overcast | rain | storm`),
 * drifting cumulus & cirrus wisps, sun/moon arcs, and night stars.
 */
export function createStylisedSkyNode(options: AuraStylisedSkyOptions = {}): AuraNodeBuilder<AuraPrimitiveNode> {
  const { material, state } = createStylisedSkyMaterial(options);
  return primitives.sphere({
    name: options.name ?? "stylised sky",
    size: 2,
    params: { widthSegments: 32, heightSegments: 16 },
    castShadow: false,
    receiveShadow: false,
    frustumCulled: false,
    renderOrder: -100,
    material,
    userData: {
      auraStylisedSky: {
        hour: state.celestial.hour,
        weather: state.weather,
        coverage: state.coverage,
        rain: state.rain,
        sunElevationDeg: state.celestial.sunElevationDeg,
        sunDir: [...state.celestial.sunDir],
        moonDir: [...state.celestial.moonDir],
        fogColor: [...state.fogColor]
      }
    }
  });
}

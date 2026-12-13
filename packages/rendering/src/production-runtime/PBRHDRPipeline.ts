import {
  createEnvironmentMapResourceSet,
  decodeRgbeEnvironmentMap,
  generateRgba16fSpecularPrefilterMipLevels,
  type EnvironmentMapResourceSet,
  type EnvironmentToneMappingOperator,
  type LinearHdrEnvironmentMapSource,
  type RgbeEnvironmentMapSource
} from "../EnvironmentMapResources";
import type { EnvironmentLightingOptions } from "../ForwardPass";
import { Sampler } from "../Sampler";
import { Texture, type TextureCubeFace } from "../Texture";
import { TextureBinding } from "../TextureBinding";
import {
  createCubemapPMREMShaderContract,
  generateCubemapPMREMResources,
  type CubemapPMREMResources,
  type CubemapPMREMShaderContract
} from "./environment/PMREMGenerator";
import { rendererQrFlags } from "../renderer/FrameGraph";

// PRD-02 §phase-3: under A3D_QR_LIGHTING the C-09 probe supplies the IBL — the
// legacy 0.08 fill-lighting fudge is disabled (ambient intensity 0) and the
// 1.1× three-parity specular gain is skipped.
// E3 step 4 verdict: no further deletion here. The LIGHTING gate is a
// superset of the E3 conjunction, so both fudges are already gone on the
// conjunction path; narrowing the gate to the conjunction would resurrect
// them on the shipped LIGHTING-only path and break flag-off identity.
function prd02LightingOn(): boolean {
  return rendererQrFlags().on("A3D_QR_LIGHTING");
}

export type ProductionToneMappingOperator = "aces" | "filmic" | "linear" | "reinhard";

export interface ProductionToneMappingPolicy {
  readonly operator: ProductionToneMappingOperator;
  readonly exposure: number;
  readonly whitePoint: number;
  readonly outputColorSpace: "srgb" | "linear";
}

export interface ProductionPbrHdrPipelineOptions {
  readonly id: string;
  readonly label: string;
  readonly intensity?: number;
  readonly backgroundIntensity?: number;
  readonly rotation?: number;
  readonly toneMapping?: Partial<ProductionToneMappingPolicy>;
  readonly specularLevels?: number;
  readonly cubemapFaceSize?: number;
  readonly cubemapMipCount?: number;
  readonly irradianceWidth?: number;
  readonly irradianceHeight?: number;
  readonly brdfLutSize?: number;
  readonly brdfLutSampleCount?: number;
  readonly specularSampleCount?: number;
  readonly cubemapSampleCount?: number;
}

export interface ProductionRadianceHDR {
  readonly width: number;
  readonly height: number;
  readonly rgbe: Uint8Array;
  readonly header: string;
  readonly format: "32-bit_rle_rgbe";
  readonly exposure: number;
}

export interface ProductionPbrHdrPipeline {
  readonly id: string;
  readonly label: string;
  readonly radiance: ProductionRadianceHDR;
  readonly linear: LinearHdrEnvironmentMapSource;
  readonly resources: EnvironmentMapResourceSet;
  readonly environmentMipLevels: ReturnType<typeof generateRgba16fSpecularPrefilterMipLevels>;
  readonly cubemapPMREM: CubemapPMREMResources;
  readonly cubemapPMREMShaderContract: CubemapPMREMShaderContract;
  readonly toneMapping: ProductionToneMappingPolicy;
  readonly intensity: number;
  readonly backgroundIntensity: number;
  readonly rotation: number;
  readonly diagnostics: {
    readonly realRadianceHdr: boolean;
    readonly environmentTextureEncoding: "rgba8-linear" | "rgba8-srgb" | "rgbe" | "rgba16f-linear";
    readonly environmentTextureFormat: "rgba8" | "rgba16f";
    readonly hdrPixelCount: number;
    readonly maxLinearValue: number;
    readonly diffuseIrradiance: boolean;
    readonly diffuseIrradianceModel: "cosine-weighted-hemisphere";
    readonly specularPrefilter: boolean;
    readonly specularPrefilterModel: "ggx-importance-sampled";
    readonly cubemapPMREM: boolean;
    readonly cubemapPMREMModel: "equirectangular-to-cubemap-ggx-importance-sampled-prefilter";
    readonly cubemapPMREMShaderSampling: "webgl2-sampler-cube";
    readonly cubemapPMREMShaderContract: "webgl2-sampler-cube-split-sum";
    readonly cubemapFaceSize: number;
    readonly cubemapMipCount: number;
    readonly brdfLut: boolean;
    readonly specularMipCount: number;
    readonly textureBytes: number;
  };
}

/** A pipeline built from already decoded linear pixels has no Radiance header. */
export type ProductionLinearPbrHdrPipeline = Omit<ProductionPbrHdrPipeline, "radiance">;

export interface ProductionEnvironmentLightingResources {
  readonly lighting: EnvironmentLightingOptions;
  readonly environmentTexture: Texture;
  readonly environmentCubeTexture: Texture;
  readonly brdfLutTexture: Texture;
  dispose(): void;
}

const DEFAULT_TONE_MAPPING: ProductionToneMappingPolicy = {
  operator: "filmic",
  exposure: 1,
  whitePoint: 11.2,
  outputColorSpace: "srgb"
};

const CUBE_TEXTURE_FACES: readonly TextureCubeFace[] = ["px", "nx", "py", "ny", "pz", "nz"];

export function parseProductionRadianceHDR(buffer: ArrayBuffer | Uint8Array): ProductionRadianceHDR {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const headerProbe = new TextDecoder("ascii").decode(bytes.subarray(0, 65536));
  const resolutionMatch = /(?:^|\n)\r?\n([+-])Y[ \t]+(\d+)[ \t]+([+-])X[ \t]+(\d+)[ \t]*\r?\n/.exec(headerProbe);
  if (!/^#\?RADIANCE/m.test(headerProbe) && !/^#\?RGBE/m.test(headerProbe)) {
    throw new Error("Production HDR parser requires a Radiance/RGBE header.");
  }
  if (!resolutionMatch) {
    throw new Error("Production HDR parser could not find Y/X resolution in the header.");
  }
  const height = Number(resolutionMatch[2]);
  const width = Number(resolutionMatch[4]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 ||
      width * height > 16_777_216) {
    throw new Error("Production HDR parser found invalid or over-limit dimensions.");
  }
  const dataOffset = resolutionMatch.index + resolutionMatch[0].length;
  const header = headerProbe.slice(0, dataOffset);
  if (!/^FORMAT=32-bit_rle_rgbe\r?$/m.test(header)) {
    throw new Error("Production HDR parser requires FORMAT=32-bit_rle_rgbe.");
  }
  let exposure = 1;
  for (const match of header.matchAll(/^EXPOSURE\s*=\s*(\S+)[ \t]*\r?$/gm)) {
    const value = Number(match[1]);
    if (Number.isFinite(value) && value > 0) exposure = value;
  }
  const rgbe = decodeRadianceRle(bytes.subarray(dataOffset), width, height, resolutionMatch[3] === "-", resolutionMatch[1] === "+");
  return {
    width,
    height,
    rgbe,
    header,
    format: "32-bit_rle_rgbe",
    exposure
  };
}

export function createProductionPbrHdrPipelineFromRadiance(
  buffer: ArrayBuffer | Uint8Array,
  options: ProductionPbrHdrPipelineOptions
): ProductionPbrHdrPipeline {
  const radiance = parseProductionRadianceHDR(buffer);
  const rgbeSource: RgbeEnvironmentMapSource = {
    width: radiance.width,
    height: radiance.height,
    data: radiance.rgbe,
    exposure: radiance.exposure
  };
  const linear = decodeRgbeEnvironmentMap(rgbeSource);
  return {
    ...createProductionPbrHdrPipeline(linear, { ...rgbeSource, encoding: "rgbe" }, options, true),
    radiance
  };
}

/** Build the same lighting chain from top-down, decoded linear RGBA pixels. */
export function createProductionPbrHdrPipelineFromLinear(
  linear: LinearHdrEnvironmentMapSource,
  options: ProductionPbrHdrPipelineOptions
): ProductionLinearPbrHdrPipeline {
  return createProductionPbrHdrPipeline(linear, { ...linear, encoding: "linear-hdr" }, options, false);
}

function createProductionPbrHdrPipeline(
  linear: LinearHdrEnvironmentMapSource,
  input: Parameters<typeof createEnvironmentMapResourceSet>[0],
  options: ProductionPbrHdrPipelineOptions,
  realRadianceHdr: boolean
): ProductionLinearPbrHdrPipeline {
  const toneMapping = createProductionToneMappingPolicy(options.toneMapping);
  const resources = createEnvironmentMapResourceSet(input, {
    textureEncoding: realRadianceHdr ? "rgbe" : "rgba16f",
    outputColorSpace: toneMapping.outputColorSpace,
    exposure: toneMapping.exposure,
    toneMapping: environmentToneMappingOperator(toneMapping.operator),
    specularLevels: options.specularLevels ?? 9,
    specularBlurRadius: 3,
    ...(options.specularSampleCount === undefined
      ? {}
      : { specularSampleCount: options.specularSampleCount }),
    irradianceWidth: options.irradianceWidth ?? 32,
    irradianceHeight: options.irradianceHeight ?? 16,
    irradianceBlurRadius: 12,
    brdfLutSize: options.brdfLutSize ?? 64,
    brdfLutSampleCount: options.brdfLutSampleCount
  });
  const environmentMipLevels = generateRgba16fSpecularPrefilterMipLevels(linear, {
    levels: resources.specularMipLevels.length,
    sampleCount: options.specularSampleCount ?? 16
  });
  const cubemapPMREM = generateCubemapPMREMResources(linear, {
    faceSize: options.cubemapFaceSize ?? 128,
    mipCount: options.cubemapMipCount,
    sampleCount: options.cubemapSampleCount ?? 32
  });
  const cubemapPMREMShaderContract = createCubemapPMREMShaderContract(cubemapPMREM);
  const textureBytes = environmentMipLevels.reduce((total, level) => total + level.data.byteLength, 0)
    + cubemapPMREM.diagnostics.totalByteLength
    + resources.brdfLut.data.byteLength
    + resources.diffuseIrradiance.data.byteLength;
  return {
    id: options.id,
    label: options.label,
    linear,
    resources,
    environmentMipLevels,
    cubemapPMREM,
    cubemapPMREMShaderContract,
    toneMapping,
    intensity: options.intensity ?? 1,
    backgroundIntensity: options.backgroundIntensity ?? 0.8,
    rotation: options.rotation ?? 0,
    diagnostics: {
      realRadianceHdr,
      environmentTextureEncoding: "rgba16f-linear",
      environmentTextureFormat: "rgba16f",
      hdrPixelCount: linear.width * linear.height,
      maxLinearValue: resources.diagnostics.maxLinearValue,
      diffuseIrradiance: resources.diffuseIrradiance.width > 0 && resources.diffuseIrradiance.height > 0,
      diffuseIrradianceModel: "cosine-weighted-hemisphere",
      specularPrefilter: resources.specularMipLevels.length >= 4,
      specularPrefilterModel: "ggx-importance-sampled",
      cubemapPMREM: cubemapPMREM.levels.length > 0 && cubemapPMREM.levels.every((level) => level.faces.length === 6),
      cubemapPMREMModel: "equirectangular-to-cubemap-ggx-importance-sampled-prefilter",
      cubemapPMREMShaderSampling: "webgl2-sampler-cube",
      cubemapPMREMShaderContract: "webgl2-sampler-cube-split-sum",
      cubemapFaceSize: cubemapPMREM.faceSize,
      cubemapMipCount: cubemapPMREM.mipCount,
      brdfLut: resources.brdfLut.width > 0 && resources.brdfLut.height > 0,
      specularMipCount: resources.specularMipLevels.length,
      textureBytes
    }
  };
}

export function createProductionEnvironmentLightingResources(
  pipeline: ProductionLinearPbrHdrPipeline
): ProductionEnvironmentLightingResources {
  const environmentTexture = new Texture({
    width: pipeline.resources.base.width,
    height: pipeline.resources.base.height,
    format: "rgba16f",
    colorSpace: "linear",
    label: `production-runtime-${pipeline.id}-pmrem`,
    mipLevels: pipeline.environmentMipLevels
  });
  const brdfLutTexture = new Texture({
    width: pipeline.resources.brdfLut.width,
    height: pipeline.resources.brdfLut.height,
    colorSpace: "linear",
    label: `production-runtime-${pipeline.id}-brdf-lut`,
    data: pipeline.resources.brdfLut.data
  });
  const environmentCubeTexture = new Texture({
    width: pipeline.cubemapPMREM.faceSize,
    height: pipeline.cubemapPMREM.faceSize,
    dimension: "cube",
    format: "rgba16f",
    colorSpace: "linear",
    label: `production-runtime-${pipeline.id}-cubemap-pmrem`,
    cubeFaces: CUBE_TEXTURE_FACES.map((face) => ({
      face,
      mipLevels: pipeline.cubemapPMREM.levels.map((level) => {
        const faceLevel = level.faces.find((candidate) => candidate.face === face);
        if (!faceLevel) {
          throw new Error(`Missing cubemap PMREM face ${face} at mip ${level.mip}`);
        }
        return {
          width: faceLevel.width,
          height: faceLevel.height,
          data: faceLevel.data
        };
      })
    }))
  });
  const flagOn = prd02LightingOn();
  return {
    environmentTexture,
    environmentCubeTexture,
    brdfLutTexture,
    lighting: {
      color: [1, 1, 1],
      intensity: flagOn ? 0 : 0.08,
      proceduralMap: {
        skyColor: [0.2, 0.24, 0.32],
        horizonColor: [0.22, 0.2, 0.18],
        groundColor: [0.03, 0.035, 0.045],
        specularColor: [1, 1, 1],
        intensity: flagOn ? 0 : 0.06,
        specularIntensity: flagOn ? 0 : 0.1
      },
      environmentMapTexture: new TextureBinding({
        name: "u_environmentMapTexture",
        texture: environmentTexture,
        sampler: new Sampler({ minFilter: "linear-mipmap-linear", magFilter: "linear", addressU: "repeat", addressV: "clamp-to-edge" }),
        expectedColorSpace: "linear"
      }),
      environmentCubeMapTexture: new TextureBinding({
        name: "u_environmentCubeMapTexture",
        texture: environmentCubeTexture,
        sampler: new Sampler({ minFilter: "linear-mipmap-linear", magFilter: "linear", addressU: "clamp-to-edge", addressV: "clamp-to-edge" }),
        expectedColorSpace: "linear"
      }),
      environmentMapIntensity: pipeline.intensity,
      // The public environment intensity is the IBL contract for both diffuse and
      // specular response. Multiplying the specular lobe by 0.38 made metals and
      // clearcoat systematically darker than the same HDR/exposure in current
      // Three.js, even though callers supplied intensity 1 to both engines.
      // (Skipped under A3D_QR_LIGHTING — the C-09 probe is already physical.)
      environmentMapSpecularIntensity: flagOn ? pipeline.intensity : pipeline.intensity * 1.1,
      environmentMapRotation: pipeline.rotation,
      environmentMapMipCount: pipeline.cubemapPMREM.mipCount,
      environmentMapEncoding: "linear",
      environmentBrdfLutTexture: new TextureBinding({
        name: "u_environmentBrdfLutTexture",
        texture: brdfLutTexture,
        sampler: new Sampler({ minFilter: "linear", magFilter: "linear", addressU: "clamp-to-edge", addressV: "clamp-to-edge" }),
        expectedColorSpace: "linear"
      })
    },
    dispose: () => {
      environmentTexture.dispose();
      environmentCubeTexture.dispose();
      brdfLutTexture.dispose();
    }
  };
}

export interface DualProbeEnvironmentLightingOptions {
  /** Diffuse/illumination source: owns the roughest cubemap mip the diffuse term samples. */
  readonly illumination: ProductionLinearPbrHdrPipeline;
  /** Reflection source: owns the sharper mips the roughness-scaled specular term samples. */
  readonly reflection: ProductionLinearPbrHdrPipeline;
  /** Diffuse probe gain; defaults to the illumination pipeline intensity. */
  readonly illuminationIntensity?: number;
  /** Specular probe gain; defaults to the reflection pipeline intensity. */
  readonly reflectionIntensity?: number;
  readonly id?: string;
}

/**
 * B3 dual-probe composition (muse3jsparity-PRD). The shader exposes a single
 * cube sampler whose diffuse term reads the roughest mip and whose specular
 * term reads roughness-scaled sharper mips — so reflection≠illumination is
 * composed at the resource level: the roughest level comes from the
 * illumination probe, every sharper level from the reflection probe. Both
 * pyramids must share face size and mip count; mismatches throw instead of
 * silently resampling. The BRDF LUT is material-side and probe-independent
 * (reflection pipeline's copy is bound and documented as such).
 */
export function createDualProbeEnvironmentLightingResources(
  options: DualProbeEnvironmentLightingOptions
): ProductionEnvironmentLightingResources {
  const illuminationPmrem = options.illumination.cubemapPMREM;
  const reflectionPmrem = options.reflection.cubemapPMREM;
  if (illuminationPmrem.faceSize !== reflectionPmrem.faceSize) {
    throw new Error(`Dual-probe cubemap face sizes differ (illumination ${illuminationPmrem.faceSize}, reflection ${reflectionPmrem.faceSize}); build both pipelines with the same cubemapFaceSize.`);
  }
  if (illuminationPmrem.mipCount !== reflectionPmrem.mipCount) {
    throw new Error(`Dual-probe cubemap mip counts differ (illumination ${illuminationPmrem.mipCount}, reflection ${reflectionPmrem.mipCount}); build both pipelines with the same cubemapMipCount.`);
  }
  if (illuminationPmrem.levels.length !== reflectionPmrem.levels.length) {
    throw new Error(`Dual-probe cubemap level counts differ (illumination ${illuminationPmrem.levels.length}, reflection ${reflectionPmrem.levels.length}).`);
  }
  const roughestMip = reflectionPmrem.mipCount - 1;
  const composedLevels = reflectionPmrem.levels.map((level) =>
    level.mip === roughestMip
      ? { ...illuminationPmrem.levels[level.mip]!, mip: level.mip, roughness: level.roughness, faceSize: level.faceSize }
      : level
  );
  const composedPmrem: CubemapPMREMResources = {
    faceSize: reflectionPmrem.faceSize,
    mipCount: reflectionPmrem.mipCount,
    levels: composedLevels,
    diagnostics: {
      ...reflectionPmrem.diagnostics,
      maxLinearValue: Math.max(illuminationPmrem.diagnostics.maxLinearValue, reflectionPmrem.diagnostics.maxLinearValue)
    }
  };
  const id = options.id ?? `dual-probe-${options.illumination.id}-illumination-${options.reflection.id}-reflection`;
  const illuminationIntensity = options.illuminationIntensity ?? options.illumination.intensity;
  const reflectionIntensity = options.reflectionIntensity ?? options.reflection.intensity;
  const reflectionResources = options.reflection.resources;
  const environmentTexture = new Texture({
    width: reflectionResources.base.width,
    height: reflectionResources.base.height,
    format: "rgba16f",
    colorSpace: "linear",
    label: `production-runtime-${id}-pmrem`,
    mipLevels: options.reflection.environmentMipLevels
  });
  const brdfLutTexture = new Texture({
    width: reflectionResources.brdfLut.width,
    height: reflectionResources.brdfLut.height,
    colorSpace: "linear",
    label: `production-runtime-${id}-brdf-lut`,
    data: reflectionResources.brdfLut.data
  });
  const environmentCubeTexture = new Texture({
    width: composedPmrem.faceSize,
    height: composedPmrem.faceSize,
    dimension: "cube",
    format: "rgba16f",
    colorSpace: "linear",
    label: `production-runtime-${id}-cubemap-pmrem`,
    cubeFaces: CUBE_TEXTURE_FACES.map((face) => ({
      face,
      mipLevels: composedPmrem.levels.map((level) => {
        const faceLevel = level.faces.find((candidate) => candidate.face === face);
        if (!faceLevel) {
          throw new Error(`Missing dual-probe cubemap PMREM face ${face} at mip ${level.mip}`);
        }
        return {
          width: faceLevel.width,
          height: faceLevel.height,
          data: faceLevel.data
        };
      })
    }))
  });
  const flagOnDual = prd02LightingOn();
  return {
    environmentTexture,
    environmentCubeTexture,
    brdfLutTexture,
    lighting: {
      color: [1, 1, 1],
      intensity: flagOnDual ? 0 : 0.08,
      proceduralMap: {
        skyColor: [0.2, 0.24, 0.32],
        horizonColor: [0.22, 0.2, 0.18],
        groundColor: [0.03, 0.035, 0.045],
        specularColor: [1, 1, 1],
        intensity: flagOnDual ? 0 : 0.06,
        specularIntensity: flagOnDual ? 0 : 0.1
      },
      environmentMapTexture: new TextureBinding({
        name: "u_environmentMapTexture",
        texture: environmentTexture,
        sampler: new Sampler({ minFilter: "linear-mipmap-linear", magFilter: "linear", addressU: "repeat", addressV: "clamp-to-edge" }),
        expectedColorSpace: "linear"
      }),
      environmentCubeMapTexture: new TextureBinding({
        name: "u_environmentCubeMapTexture",
        texture: environmentCubeTexture,
        sampler: new Sampler({ minFilter: "linear-mipmap-linear", magFilter: "linear", addressU: "clamp-to-edge", addressV: "clamp-to-edge" }),
        expectedColorSpace: "linear"
      }),
      // The public environment intensity is the IBL contract split per probe:
      // diffuse follows illumination, specular follows reflection (same 1.1
      // three.js parity factor as the single-probe path — skipped under the flag).
      environmentMapIntensity: illuminationIntensity,
      environmentMapSpecularIntensity: prd02LightingOn() ? reflectionIntensity : reflectionIntensity * 1.1,
      environmentMapRotation: options.reflection.rotation,
      environmentMapMipCount: composedPmrem.mipCount,
      environmentMapEncoding: "linear",
      environmentBrdfLutTexture: new TextureBinding({
        name: "u_environmentBrdfLutTexture",
        texture: brdfLutTexture,
        sampler: new Sampler({ minFilter: "linear", magFilter: "linear", addressU: "clamp-to-edge", addressV: "clamp-to-edge" }),
        expectedColorSpace: "linear"
      })
    },
    dispose: () => {
      environmentTexture.dispose();
      environmentCubeTexture.dispose();
      brdfLutTexture.dispose();
    }
  };
}

export function createProductionToneMappingPolicy(overrides: Partial<ProductionToneMappingPolicy> = {}): ProductionToneMappingPolicy {
  const policy = { ...DEFAULT_TONE_MAPPING, ...overrides };
  if (!Number.isFinite(policy.exposure) || policy.exposure < 0) {
    throw new RangeError("Production tone mapping exposure must be finite and non-negative.");
  }
  if (!Number.isFinite(policy.whitePoint) || policy.whitePoint <= 0) {
    throw new RangeError("Production tone mapping whitePoint must be finite and positive.");
  }
  return policy;
}

function environmentToneMappingOperator(operator: ProductionToneMappingOperator): EnvironmentToneMappingOperator {
  return operator === "linear" ? "linear" : "reinhard";
}

function decodeRadianceRle(data: Uint8Array, width: number, height: number, flipX: boolean, flipY: boolean): Uint8Array {
  const output = new Uint8Array(width * height * 4);
  const write = (scanline: Uint8Array, y: number): void => {
    const row = (flipY ? height - 1 - y : y) * width * 4;
    if (!flipX) output.set(scanline, row);
    else for (let x = 0; x < width; x++) {
      const start = (width - 1 - x) * 4;
      output.set(scanline.subarray(start, start + 4), row + x * 4);
    }
  };
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    if (offset + 4 > data.length) {
      throw new Error(`Production HDR scanline ${y} is truncated.`);
    }
    const b0 = data[offset] ?? 0;
    const b1 = data[offset + 1] ?? 0;
    const b2 = data[offset + 2] ?? 0;
    const b3 = data[offset + 3] ?? 0;
    if (width >= 8 && width < 32768 && b0 === 2 && b1 === 2 && (b2 & 0x80) === 0) {
      const scanlineWidth = (b2 << 8) | b3;
      if (scanlineWidth !== width) {
        throw new Error(`Production HDR scanline ${y} width ${scanlineWidth} does not match ${width}.`);
      }
      offset += 4;
      const scanline = new Uint8Array(width * 4);
      for (let channel = 0; channel < 4; channel += 1) {
        let x = 0;
        while (x < width) {
          const count = data[offset++];
          if (count === undefined) {
            throw new Error(`Production HDR scanline ${y} channel ${channel} is truncated.`);
          }
          if (count === 0) {
            throw new Error(`Production HDR scanline ${y} channel ${channel} has invalid zero run length.`);
          }
          if (count > 128) {
            const runLength = count - 128;
            if (x + runLength > width) {
              throw new Error(`Production HDR scanline ${y} channel ${channel} run exceeds width ${width}.`);
            }
            const value = data[offset++];
            if (value === undefined) {
              throw new Error(`Production HDR scanline ${y} channel ${channel} run is truncated.`);
            }
            for (let index = 0; index < runLength; index += 1) {
              scanline[(x + index) * 4 + channel] = value;
            }
            x += runLength;
          } else {
            if (x + count > width) {
              throw new Error(`Production HDR scanline ${y} channel ${channel} literal exceeds width ${width}.`);
            }
            for (let index = 0; index < count; index += 1) {
              const value = data[offset++];
              if (value === undefined) {
                throw new Error(`Production HDR scanline ${y} channel ${channel} literal is truncated.`);
              }
              scanline[(x + index) * 4 + channel] = value;
            }
            x += count;
          }
        }
      }
      write(scanline, y);
    } else {
      const byteLength = width * 4;
      if (offset + byteLength > data.length) {
        throw new Error(`Production HDR scanline ${y} is truncated.`);
      }
      write(data.subarray(offset, offset + byteLength), y);
      offset += byteLength;
    }
  }
  return output;
}

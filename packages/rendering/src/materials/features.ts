import { trackStockFeature } from "./stockRecord";
/**
 * materials/features.ts — PRD-04 C-02 ShaderFeatures (P3-3):
 *   prd04.uvTransform   (fragment:pars, per-slot mat3, KHR_texture_transform)
 *   prd04.tangentFrame  (vertex:world + fragment:normal)
 *   prd04.debugView     (fragment:end, A3D_PRD04_DEBUG_VIEW_<NAME>)
 * plus `uvTransformMatrix`, the spec-faithful CPU matrix builder.
 *
 * Registered from the rendering lane barrel; registry state only until the
 * C-02 generator splices feature chunks.
 */
import {
  registerShaderFeature,
  type ShaderFeature,
  type ShaderFeatureSelectInput
} from "../contracts/program";
import { Material, type RenderState } from "../Material.js";
import { MaterialInstance } from "../MaterialInstance.js";
import { RenderDeviceError, type UniformValue } from "../RenderDevice";
import { isTextureBinding, TextureBinding } from "../TextureBinding.js";
import { Sampler } from "../Sampler.js";
import { Texture } from "../Texture.js";
import { capturedTransmissionTarget } from "../forward/transmissionTargetStore.js";
import { makeShaderFeatureReplayGuard, stockFeatureVerifier } from "../program/FeatureSelect.js";
import { STANDARD_SLOT_FEATURES, registerStandardSlotChunks } from "./standardSlots.js";

/**
 * KHR_texture_transform matrix per PRD-04 §8.9: `T · R · S` with
 * `R = [[c, -s], [s, c]]`, matching TextureBinding.transformUV and the
 * generated shaders. Returned column-major for a GLSL `mat3` uniform.
 */
export function uvTransformMatrix(
  offset: readonly [number, number],
  rotation: number,
  scale: readonly [number, number]
): Float32Array {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const [sx, sy] = scale;
  // Matrix rows (column-vector apply M · uv):
  //   [ c*sx, -s*sy, ox ]
  //   [ s*sx,  c*sy, oy ]
  //   [ 0,     0,    1  ]
  return new Float32Array([
    c * sx, s * sx, 0,
    -s * sy, c * sy, 0,
    offset[0], offset[1], 1
  ]);
}

const FLAG = "A3D_QR_MATERIALS";
const OWNER = "prd04" as const;

/** Slots that may carry u_<slot>UvTransform (PRD-04 §8.9). */
const UV_TRANSFORM_SLOTS = [
  "baseColor", "normal", "metallicRoughness", "occlusion", "emissive",
  "clearcoat", "clearcoatRoughness", "clearcoatNormal",
  "transmission", "diffuseTransmission", "diffuseTransmissionColor",
  "volumeThickness", "specular", "specularColor",
  "sheenColor", "sheenRoughness", "anisotropy",
  "iridescence", "iridescenceThickness"
] as const;

type ParameterSource = { getParameter(name: string): UniformValue | undefined };

/**
 * Resolve the base material's render state across `Material`/`MaterialInstance`. The return
 * type admits C-04's `alphaToCoverage`, which `renderStateForGLTFMaterial` sets at runtime
 * even though the material `RenderState` type predates it (see P5-5).
 */
function renderStateOf(material: ParameterSource | undefined): (RenderState & { alphaToCoverage?: boolean }) | undefined {
  if (material instanceof MaterialInstance) return material.baseMaterial.renderState;
  if (material instanceof Material) return material.renderState;
  return undefined;
}

/** Parameter names, built once: select and bind run for every draw and warmup item. */
const UV_TRANSFORM_PARAMS: readonly string[] = UV_TRANSFORM_SLOTS.map((slot) => `u_${slot}UvTransform`);

/** u_<slot>UvTransform mat3 (Float32Array, 9) stored on the material, if any. */
function transformParam(material: ParameterSource | undefined, name: string): Float32Array | undefined {
  const v = material?.getParameter(name);
  return v instanceof Float32Array && v.length === 9 ? v : undefined;
}

const uvTransformFeature: ShaderFeature = trackStockFeature({
  id: "prd04.uvTransform",
  owner: OWNER,
  flag: FLAG,
  hooks: ["fragment:pars"],
  chunks: ["a3d_prd04_uv_transform"],
  select(input: ShaderFeatureSelectInput) {
    const material = input.item.material as ParameterSource | undefined;
    let mask = 0;
    for (let i = 0; i < UV_TRANSFORM_PARAMS.length; i += 1) {
      if (transformParam(material, UV_TRANSFORM_PARAMS[i]!) !== undefined) mask |= 1 << i;
    }
    return mask === 0 ? undefined : mask;
  },
  defines(value) {
    return { A3D_PRD04_UV_TRANSFORM_MASK: typeof value === "number" ? value : 0 };
  },
  bindUniforms(_value, item, set) {
    const material = item.material as ParameterSource | undefined;
    for (const name of UV_TRANSFORM_PARAMS) {
      const mat = transformParam(material, name);
      if (mat) set(name, mat);
    }
  }
});

/** Materials needing the tangent frame carry at least one of these params. */
const TANGENT_FRAME_PARAMS = [
  "u_normalTextureEnabled",
  "u_anisotropyStrength",
  "u_anisotropyTextureEnabled",
  "u_clearcoatNormalTextureEnabled",
  "u_prd04TangentFrame"
] as const;

const tangentFrameFeature: ShaderFeature = trackStockFeature({
  id: "prd04.tangentFrame",
  owner: OWNER,
  flag: FLAG,
  hooks: ["vertex:world", "fragment:normal"],
  // T0-05 pars/call split: one call chunk per hook (index-mapped); both
  // require a3d_prd04_tangent_frame_state → a3d_prd04_tangent_frame.
  chunks: ["a3d_prd04_tangent_frame_vertex_call", "a3d_prd04_tangent_frame_call"],
  select(input: ShaderFeatureSelectInput) {
    const material = input.item.material as ParameterSource | undefined;
    if (!material) return undefined;
    for (const name of TANGENT_FRAME_PARAMS) {
      const v = material.getParameter(name);
      if (typeof v === "number" && v !== 0) return true;
    }
    return undefined;
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    // Chunk guards are `#ifdef`: emit the define only when active (a `0`
    // value would still satisfy `#ifdef`).
    return value === true ? { A3D_PRD04_TANGENT_FRAME: 1 } : {};
  }
});

/**
 * `u_prd04DebugView` numeric channel selector (UniformValue has no string
 * type): ids 1..15 emit `A3D_PRD04_DEBUG_VIEW_<NAME>`; ids 101..115 emit the
 * `<NAME>EFFECTIVE` variant (the value the lobe receives, PRD-04 §8.10/P3-3).
 */
export const PRD04_DEBUG_VIEW_CHANNELS = [
  "BASECOLOR", "NORMAL", "METALLIC", "ROUGHNESS", "EMISSIVE", "OCCLUSION",
  "ALPHA", "CLEARCOAT", "SHEENCOLOR", "IRIDESCENCE", "ANISOTROPY",
  "TRANSMISSION", "TANGENT", "UV0", "UV1"
] as const;

export function prd04DebugViewDefineName(value: number): string | undefined {
  if (!Number.isInteger(value) || value <= 0) return undefined;
  const effective = value > 100;
  const index = (effective ? value - 100 : value) - 1;
  const name = PRD04_DEBUG_VIEW_CHANNELS[index];
  return name === undefined ? undefined : `A3D_PRD04_DEBUG_VIEW_${name}${effective ? "EFFECTIVE" : ""}`;
}

const debugViewFeature: ShaderFeature = trackStockFeature({
  id: "prd04.debugView",
  owner: OWNER,
  flag: FLAG,
  hooks: ["fragment:end"],
  chunks: ["a3d_prd04_debug_view_call"],
  select(input: ShaderFeatureSelectInput) {
    const material = input.item.material as ParameterSource | undefined;
    const v = material?.getParameter("u_prd04DebugView");
    return typeof v === "number" && prd04DebugViewDefineName(v) !== undefined ? v : undefined;
  },
  defines(value) {
    const name = typeof value === "number" ? prd04DebugViewDefineName(value) : undefined;
    return name === undefined ? {} : { [name]: true };
  }
});

/**
 * `prd04.transmissionTarget` (P4-2): generated programs sample the lane
 * capture for KHR_materials_transmission/volume. The texture itself is a
 * frame resource — the C-01 path rebinds `a3d_prd04_transmissionSampler` per
 * frame from the `prd04.transmissionTarget` blackboard entry; `bindUniforms`
 * additionally forwards `u_prd04TransmissionTarget(Size)` material params so
 * a captured target can be pinned on the material for tests. The legacy
 * per-material `transmissionBackdropTexture` option is never read here.
 */
let transmissionFallback: Texture | undefined;
/** 1x1 linear backdrop for a transmissive draw on a frame without a transmission capture (dim neutral grey). */
function transmissionFallbackTexture(): Texture {
  if (!transmissionFallback || transmissionFallback.disposed) {
    transmissionFallback = new Texture({ width: 1, height: 1, data: new Uint8Array([24, 24, 24, 255]), colorSpace: "linear", label: "prd04-transmission-fallback" });
  }
  return transmissionFallback;
}

const transmissionTargetFeature: ShaderFeature = trackStockFeature({
  id: "prd04.transmissionTarget",
  owner: OWNER,
  flag: "A3D_QR_MATERIALS_TRANSMISSION",
  // T0-05: declaration only — the refraction itself is the transmission
  // lobe's `ibl` call (lobe_calls.glsl.ts). Previously `a3d_prd04_volume` was
  // index-mapped to `fragment:indirect`, splicing function definitions into
  // `main()` and replacing the default indirect body.
  hooks: ["fragment:pars"],
  chunks: ["a3d_prd04_transmission"],
  select(input: ShaderFeatureSelectInput) {
    const material = input.item.material as ParameterSource | undefined;
    if (!material) return undefined;
    // 6.0: a frame that captures no transmission (reflection-probe and irradiance faces) draws transmissive materials
    // as their opaque lobe instead of binding a capture that does not exist (Vault Breakers: black frame every frame).
    if (input.frameContext?.blackboard.get("prd01.transmissionCapturePlanned") === false) return undefined;
    const base = material instanceof MaterialInstance ? material.baseMaterial : material;
    if (!(base instanceof Material) || base.programFeatures({ flags: input.flags, tier: input.tier }).lighting !== "lit") return undefined;
    // Keep selection consistent with the forward bucket. The texture only
    // scales a supplied factor, so it cannot revive a zero override.
    const factor = material.getParameter("u_transmissionFactor");
    if (factor !== undefined) return typeof factor === "number" && Number.isFinite(factor) && factor > 0 ? true : undefined;
    const name = "u_transmissionTexture";
    const value = material.getParameter(name);
    if (isTextureBinding(value) && value.texture && !value.texture.disposed && material.getParameter(`${name}Enabled`) !== 0) return true;
    return undefined;
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    // `a3d_prd04_transmission` / `a3d_prd04_volume` guard on A3D_TRANSMISSION.
    return value === true ? { A3D_TRANSMISSION: 1 } : {};
  },
  bindUniforms(value, item, set, frame) {
    if (value !== true) return;
    // A pinned, fully supplied texture wins; otherwise use only the capture
    // published by the current renderer/device/view/frame.
    const material = item.material as ParameterSource | undefined;
    const target = material?.getParameter("u_prd04TransmissionTarget");
    let texture: TextureBinding["texture"];
    let width: number;
    let height: number;
    if (target !== undefined) {
      if (!isTextureBinding(target) || !target.texture || !target.validate().ok || target.texture.dimension !== "2d"
        || !target.texture.usage.includes("sampled")) {
        throw new RenderDeviceError("Pinned transmission texture is unavailable", "TRANSMISSION_CAPTURE_UNAVAILABLE", { label: item.label });
      }
      texture = target.texture;
      width = texture.width;
      height = texture.height;
      const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
      const supplied = levels === 1 ? texture.data !== null || texture.source !== null || texture.mipLevels.length === 1
        : texture.mipLevels.length === levels;
      const size = material?.getParameter("u_prd04TransmissionTargetSize");
      if (texture.mipLevelCount !== levels || !supplied || (size !== undefined
        && ((!Array.isArray(size) && !(size instanceof Float32Array)) || size.length !== 2 || size[0] !== width || size[1] !== height))) {
        throw new RenderDeviceError("Pinned transmission texture requires a complete, correctly sized mip chain", "TRANSMISSION_CAPTURE_UNAVAILABLE", { label: item.label });
      }
    } else {
      const captured = capturedTransmissionTarget(frame);
      if (captured) {
        texture = captured.texture;
        width = captured.width;
        height = captured.height;
      } else {
        // 6.0: a draw that selected transmission on a frame without its capture (a view or capture pass that plans none)
        // refracts a neutral backdrop instead of throwing, which failed the whole frame (black) every frame.
        texture = transmissionFallbackTexture();
        width = 1;
        height = 1;
      }
    }
    set("a3d_prd04_transmissionSampler", new TextureBinding({ name: "a3d_prd04_transmissionSampler", texture,
      sampler: Sampler.trilinear({ wrap: "clamp" }), required: true, expectedDimension: "2d" }));
    set("a3d_prd04_transmissionSamplerSize", new Float32Array([width, height]));
  }
});

/**
 * `prd04.alphaToCoverage` (P5-5): `a3d_prd04_alpha_a2c` splices at `fragment:alpha` for MASK
 * materials that requested alpha-to-coverage (`renderState.alphaToCoverage`, set by
 * `renderStateForGLTFMaterial` under the lane flag) and only when the tier's framebuffer
 * carries MSAA samples — on a 0-sample tier the smoothing has nothing to write into and the
 * plain MASK discard path keeps running.
 */
export const alphaToCoverageFeature: ShaderFeature = trackStockFeature({
  id: "prd04.alphaToCoverage",
  owner: OWNER,
  flag: FLAG,
  hooks: ["fragment:alpha"],
  chunks: ["a3d_prd04_alpha_a2c_call"],
  select(input: ShaderFeatureSelectInput) {
    const material = input.item.material as ParameterSource | undefined;
    if (!material) return undefined;
    const cutoff = material.getParameter("u_alphaCutoff");
    const maskMode = typeof cutoff === "number" && cutoff > 0;
    return maskMode
      && renderStateOf(material)?.alphaToCoverage === true
      && (input.tier.msaaSamples ?? 0) > 0 ? true : undefined;
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    // ALPHA_TO_COVERAGE also stops the generator's alpha chunk from applying a
    // second hard cutoff after the smoothstep.
    return value === true ? { A3D_PRD04_ALPHA_TO_COVERAGE: 1, ALPHA_TO_COVERAGE: 1 } : {};
  }
});

/**
 * `prd04.rim` (#88, R-14-14 §8.10): view-dependent rim emission on lit generated
 * programs. Selected iff the material carries `u_prd04RimStrength > 0`; the rim
 * colour defaults to white and the falloff power to 3 when the material omits them.
 */
export const rimFeature: ShaderFeature = trackStockFeature({
  id: "prd04.rim",
  owner: OWNER,
  flag: FLAG,
  hooks: ["fragment:emissive"],
  chunks: ["a3d_prd04_rim_call"],
  select(input: ShaderFeatureSelectInput) {
    const material = input.item.material as ParameterSource | undefined;
    const strength = material?.getParameter("u_prd04RimStrength");
    return typeof strength === "number" && strength > 0 ? true : undefined;
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    return value === true ? { A3D_PRD04_RIM: 1 } : {};
  },
  bindUniforms(_value, item, set) {
    const material = item.material as ParameterSource | undefined;
    set("u_prd04RimStrength", material?.getParameter("u_prd04RimStrength") ?? 0);
    set("u_prd04RimColor", material?.getParameter("u_prd04RimColor") ?? new Float32Array([1, 1, 1]));
    set("u_prd04RimPower", material?.getParameter("u_prd04RimPower") ?? 3);
  }
});

/** Stable built-in identities, used when a draw must be safe to replay. */
export const PRD04_SHADER_FEATURES: readonly ShaderFeature[] = [uvTransformFeature, tangentFrameFeature, debugViewFeature, transmissionTargetFeature, alphaToCoverageFeature, rimFeature, ...STANDARD_SLOT_FEATURES];
export const isPrd04ReplaySafeFeature = makeShaderFeatureReplayGuard(PRD04_SHADER_FEATURES);

/** Used only to decline unauthenticated producers during selective preflight. */
export const isStockPrd04ShaderFeature = stockFeatureVerifier(PRD04_SHADER_FEATURES);

let registered = false;

/** Registers the PRD-04 ShaderFeatures; idempotent. */
export function registerPrd04ShaderFeatures(): void {
  if (registered) return;
  registerStandardSlotChunks(); // r187 parity (s08): displacementMap, alphaMap, lightMap
  for (const feature of PRD04_SHADER_FEATURES) registerShaderFeature(feature);
  registered = true;
}

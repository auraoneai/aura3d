/**
 * Lobe texture packing: keeps a material with many physical-extension textures inside the 16 fragment texture
 * units WebGL2 guarantees (Chrome on Apple GPUs exposes exactly 16) and WebGPU's default 16 sampled textures.
 *
 * When a material's distinct extension textures (after slots that bind one texture share a sampler, `mapShares`),
 * its core maps and the samplers the renderer adds would exceed 16, every extension slot is moved into a GPU
 * texture array instead: one 2D array per colour space (sRGB colour maps, linear data maps) and sampler state. Each
 * slot becomes one layer, written by a fullscreen copy of its source texture (scaled to the array's size, the largest
 * source of its group, with the slot's magnification filter), and the array gets a full mip chain. The program samples
 * `layer` of the array with the slot's own UV set and transform, so every slot keeps its channels and its UV mapping.
 *
 * Bound: a lit generated program declares at most 7 core maps (base colour, normal, metallic-roughness, occlusion,
 * emissive, diffuse roughness, bump). Packed, the 14 extension slots take one array per colour space and sampler
 * state. When the slots use so many sampler states that those arrays would still exceed 16 units, the slots merge
 * into one array per colour space under one repeat / trilinear sampler, and each slot whose own sampler differs
 * reproduces it in the shader (address mode per axis, nearest or linear magnification, every minification and
 * mip mode, from the screen-space UV derivatives). That is at most 2 arrays, so 7 + 2 + the renderer's 4
 * (environment, DFG lookup, shadow, transmission capture) = 13 <= 16 for every material.
 *
 * Packs are built once per device and material texture set, before the frame's passes run
 * (`prepareLobeTexturePacks`), and rebuilt when a source texture's revision changes or the device is replaced.
 */
import { RenderDeviceError, type DrawCommand, type RenderBuffer, type RenderDevice, type RenderShaderProgram, type RenderTarget } from "../RenderDevice";
import { Sampler } from "../Sampler";
import type { Texture } from "../Texture";
import { TextureBinding, isTextureBinding } from "../TextureBinding";
import {
  TRANSMISSION_COPY_FRAGMENT,
  TRANSMISSION_COPY_MARKER,
  TRANSMISSION_COPY_VERTEX
} from "../shaders/physical/transmission_copy.glsl";
import { TRANSMISSION_COPY_WGSL_FRAGMENT, TRANSMISSION_COPY_WGSL_VERTEX } from "../shaders/physical/transmission_copy.wgsl";

/** Fragment texture units WebGL2 guarantees and WebGPU's default sampled-texture limit per stage. */
export const LOBE_PACK_TEXTURE_UNIT_LIMIT = 16;
/** Samplers a lit generated program adds beside the material's maps: environment, DFG lookup, shadow, transmission capture. */
export const LOBE_PACK_RENDERER_RESERVED_UNITS = 4;
/** Largest array layer edge; larger sources are resampled down to it. */
export const LOBE_PACK_MAX_SIZE = 4096;
/** sRGB colour slots; every other extension slot holds linear data. */
const SRGB_SLOTS: ReadonlySet<string> = new Set(["sheenColor", "specularColor", "diffuseTransmissionColor"]);

/** One packed array: its colour space, the sampler its slots shared, its size and the slots in layer order. */
export interface LobeTexturePackGroup {
  readonly srgb: boolean;
  readonly sampler: Sampler;
  readonly width: number;
  readonly height: number;
  /** Layer order; `sampler` is the slot's own sampler (its copy into the layer uses its magnification filter). */
  readonly slots: readonly { readonly slot: string; readonly texture: Texture; readonly sampler: Sampler }[];
}
/**
 * A slot's own sampler, reproduced in the shader when its array is sampled through a different one (merged packs).
 * wrap: 0 repeat, 1 clamp-to-edge, 2 mirror-repeat, 3 mirror-once. minMode: 0 nearest, 1 linear,
 * 2 nearest-mipmap-nearest, 3 linear-mipmap-nearest, 4 nearest-mipmap-linear, 5 linear-mipmap-linear.
 */
export interface LobePackEmulation {
  readonly wrapU: 0 | 1 | 2 | 3;
  readonly wrapV: 0 | 1 | 2 | 3;
  readonly magNearest: boolean;
  readonly minMode: 0 | 1 | 2 | 3 | 4 | 5;
  /** The slot's own texture size and mip count: the level of detail and nearest texel grid are the source's. */
  readonly width: number;
  readonly height: number;
  readonly levels: number;
  /** Array mip level of source level 0: log2(array edge / source edge), 0 when the source sets the array size. */
  readonly levelBias: number;
}
/** Where a slot lives: array index, layer, and (merged packs only) the sampler the shader reproduces. */
export interface LobePackSlot {
  readonly pack: number;
  readonly layer: number;
  readonly emulate?: LobePackEmulation;
}
/** The packing of one material texture set. Identity is stable while the set is unchanged (cache key). */
export interface LobeTexturePackPlan {
  readonly groups: readonly LobeTexturePackGroup[];
  /** slot -> { array index, layer index, emulated sampler } */
  readonly slots: Readonly<Record<string, LobePackSlot>>;
}

/** Shader uniform name of packed array `index`. */
export const lobePackUniform = (index: number): string => `u_a3dLobePack${index}`;

type ParameterSource = { getParameter(name: string): unknown; textureBindingsSnapshot?(): readonly unknown[] };

function samplerKey(sampler: Sampler): string {
  return `${sampler.minFilter}|${sampler.magFilter}|${sampler.addressU}|${sampler.addressV}|${sampler.maxAnisotropy}|${sampler.mirror}`;
}

const textureIds = new WeakMap<Texture, number>();
let nextTextureId = 1;
const textureId = (texture: Texture): number => {
  let id = textureIds.get(texture);
  if (id === undefined) { id = nextTextureId++; textureIds.set(texture, id); }
  return id;
};

const planCache = new WeakMap<object, { readonly signature: string; readonly plan: LobeTexturePackPlan }>();

const WRAP_CODE = { "repeat": 0, "clamp-to-edge": 1, "mirror-repeat": 2 } as const;
const MIN_CODE = { "nearest": 0, "linear": 1, "nearest-mipmap-nearest": 2, "linear-mipmap-nearest": 3, "nearest-mipmap-linear": 4, "linear-mipmap-linear": 5 } as const;

/** The emulation record of `sampler` on an array of `size`, or undefined when the merged sampler already matches. */
function emulationOf(sampler: Sampler, texture: Texture, array: { width: number; height: number }): LobePackEmulation | undefined {
  const width = Math.min(LOBE_PACK_MAX_SIZE, texture.width);
  const height = Math.min(LOBE_PACK_MAX_SIZE, texture.height);
  const size = {
    width, height, levels: Math.floor(Math.log2(Math.max(width, height))) + 1,
    levelBias: Math.log2(Math.max(array.width, array.height) / Math.max(width, height))
  };
  const wrap = (mode: keyof typeof WRAP_CODE): 0 | 1 | 2 | 3 => (sampler.mirror && mode === "clamp-to-edge" ? 3 : WRAP_CODE[mode]);
  const emulate: LobePackEmulation = {
    wrapU: wrap(sampler.addressU), wrapV: wrap(sampler.addressV), magNearest: sampler.magFilter === "nearest",
    minMode: MIN_CODE[sampler.minFilter as keyof typeof MIN_CODE] ?? 5, ...size
  };
  return emulate.wrapU === 0 && emulate.wrapV === 0 && !emulate.magNearest && emulate.minMode === 5 ? undefined : emulate;
}

/**
 * Sampler emulation for merged packs, GLSL ES 3.00. `a3dLobePackEmu` samples `layer` of `pack` (bound with a
 * repeat / trilinear sampler) as the slot's own sampler would: the level of detail comes from the UV derivatives
 * in texels (computed before any branch), each level is read with `textureLod` at a wrapped coordinate, nearest
 * filtering wraps the texel index as the hardware does and reads that texel's centre, and clamp / mirror axes keep linear taps inside the edge texel.
 */
export const LOBE_PACK_EMULATION_GLSL = `float a3dLobeWrap(float x, int mode) {
  if (mode == 1) return clamp(x, 0.0, 1.0);
  if (mode == 2) { float m = mod(x, 2.0); return m > 1.0 ? 2.0 - m : m; }
  if (mode == 3) return clamp(abs(x), 0.0, 1.0);
  return x;
}
float a3dLobeWrapIndex(float i, float n, int mode) {
  if (mode == 0) return i - n * floor(i / n);
  if (mode == 1) return clamp(i, 0.0, n - 1.0);
  if (mode == 3) return min(i < 0.0 ? -1.0 - i : i, n - 1.0);
  float m = i - 2.0 * n * floor(i / (2.0 * n));
  return m < n ? m : 2.0 * n - 1.0 - m;
}
vec4 a3dLobePackLevel(highp sampler2DArray packArray, vec2 uv, float layer, float level, float bias, vec2 size, ivec2 wrap, bool nearest) {
  vec2 texels = max(floor(size / exp2(level)), vec2(1.0));
  vec2 w = vec2(a3dLobeWrap(uv.x, wrap.x), a3dLobeWrap(uv.y, wrap.y));
  if (nearest) {
    vec2 texel = floor(uv * texels);
    w = (vec2(a3dLobeWrapIndex(texel.x, texels.x, wrap.x), a3dLobeWrapIndex(texel.y, texels.y, wrap.y)) + 0.5) / texels;
  } else {
    vec2 edge = 0.5 / texels;
    if (wrap.x != 0) w.x = clamp(w.x, edge.x, 1.0 - edge.x);
    if (wrap.y != 0) w.y = clamp(w.y, edge.y, 1.0 - edge.y);
  }
  return textureLod(packArray, vec3(w, layer), level + bias);
}
vec4 a3dLobePackEmu(highp sampler2DArray packArray, vec2 uv, float layer, vec2 size, float levels, float bias, ivec2 wrap, bool magNearest, int minMode) {
  vec2 dx = dFdx(uv) * size;
  vec2 dy = dFdy(uv) * size;
  float lod = 0.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-20));
  if (lod <= 0.0) return a3dLobePackLevel(packArray, uv, layer, 0.0, bias, size, wrap, magNearest);
  bool nearest = minMode == 0 || minMode == 2 || minMode == 4;
  if (minMode < 2) return a3dLobePackLevel(packArray, uv, layer, 0.0, bias, size, wrap, nearest);
  float level = clamp(lod, 0.0, levels - 1.0);
  if (minMode < 4) return a3dLobePackLevel(packArray, uv, layer, floor(level + 0.5), bias, size, wrap, nearest);
  float low = floor(level);
  return mix(a3dLobePackLevel(packArray, uv, layer, low, bias, size, wrap, nearest), a3dLobePackLevel(packArray, uv, layer, min(low + 1.0, levels - 1.0), bias, size, wrap, nearest), level - low);
}`;

/** The WGSL twin of {@link LOBE_PACK_EMULATION_GLSL}. */
export const LOBE_PACK_EMULATION_WGSL = `fn a3dLobeWrap(x: f32, mode: i32) -> f32 {
  if (mode == 1) { return clamp(x, 0.0, 1.0); }
  if (mode == 2) { let m = x - 2.0 * floor(x * 0.5); return select(m, 2.0 - m, m > 1.0); }
  if (mode == 3) { return clamp(abs(x), 0.0, 1.0); }
  return x;
}
fn a3dLobeWrapIndex(i: f32, n: f32, mode: i32) -> f32 {
  if (mode == 0) { return i - n * floor(i / n); }
  if (mode == 1) { return clamp(i, 0.0, n - 1.0); }
  if (mode == 3) { return min(select(i, -1.0 - i, i < 0.0), n - 1.0); }
  let m = i - 2.0 * n * floor(i / (2.0 * n));
  return select(2.0 * n - 1.0 - m, m, m < n);
}
fn a3dLobePackLevel(packArray: texture_2d_array<f32>, packSampler: sampler, uv: vec2f, layer: i32, level: f32, bias: f32, size: vec2f, wrap: vec2i, nearest: bool) -> vec4f {
  let texels = max(floor(size / exp2(level)), vec2f(1.0));
  var w = vec2f(a3dLobeWrap(uv.x, wrap.x), a3dLobeWrap(uv.y, wrap.y));
  if (nearest) {
    let texel = floor(uv * texels);
    w = (vec2f(a3dLobeWrapIndex(texel.x, texels.x, wrap.x), a3dLobeWrapIndex(texel.y, texels.y, wrap.y)) + 0.5) / texels;
  } else {
    let edge = 0.5 / texels;
    if (wrap.x != 0) { w.x = clamp(w.x, edge.x, 1.0 - edge.x); }
    if (wrap.y != 0) { w.y = clamp(w.y, edge.y, 1.0 - edge.y); }
  }
  return textureSampleLevel(packArray, packSampler, w, layer, level + bias);
}
fn a3dLobePackEmu(packArray: texture_2d_array<f32>, packSampler: sampler, uv: vec2f, layer: i32, size: vec2f, levels: f32, bias: f32, wrap: vec2i, magNearest: bool, minMode: i32) -> vec4f {
  let dx = dpdx(uv) * size;
  let dy = dpdy(uv) * size;
  let lod = 0.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-20));
  if (lod <= 0.0) { return a3dLobePackLevel(packArray, packSampler, uv, layer, 0.0, bias, size, wrap, magNearest); }
  let nearest = minMode == 0 || minMode == 2 || minMode == 4;
  if (minMode < 2) { return a3dLobePackLevel(packArray, packSampler, uv, layer, 0.0, bias, size, wrap, nearest); }
  let level = clamp(lod, 0.0, levels - 1.0);
  if (minMode < 4) { return a3dLobePackLevel(packArray, packSampler, uv, layer, floor(level + 0.5), bias, size, wrap, nearest); }
  let low = floor(level);
  return mix(a3dLobePackLevel(packArray, packSampler, uv, layer, low, bias, size, wrap, nearest), a3dLobePackLevel(packArray, packSampler, uv, layer, min(low + 1.0, levels - 1.0), bias, size, wrap, nearest), level - low);
}`;

const float = (value: number): string => (Number.isInteger(value) ? `${value}.0` : `${value}`);

/** GLSL body of `a3dLobePackSample_<slot>(vec2 uv)` for a packed slot. */
export function lobePackSampleGlsl(slot: string, entry: LobePackSlot): string {
  const array = lobePackUniform(entry.pack);
  const e = entry.emulate;
  const body = e
    ? `a3dLobePackEmu(${array}, uv, ${float(entry.layer)}, vec2(${float(e.width)}, ${float(e.height)}), ${float(e.levels)}, ${float(e.levelBias)}, ivec2(${e.wrapU}, ${e.wrapV}), ${e.magNearest}, ${e.minMode})`
    : `texture(${array}, vec3(uv, ${float(entry.layer)}))`;
  return `vec4 a3dLobePackSample_${slot}(vec2 uv) { return ${body}; }`;
}

/** WGSL `fn a3dLobePackSample_<slot>(uv: vec2f) -> vec4f` for a packed slot. */
export function lobePackSampleWgsl(slot: string, entry: LobePackSlot): string {
  const array = lobePackUniform(entry.pack);
  const e = entry.emulate;
  const body = e
    ? `a3dLobePackEmu(${array}Texture, ${array}Sampler, uv, ${entry.layer}, vec2f(${float(e.width)}, ${float(e.height)}), ${float(e.levels)}, ${float(e.levelBias)}, vec2i(${e.wrapU}, ${e.wrapV}), ${e.magNearest}, ${e.minMode})`
    : `textureSample(${array}Texture, ${array}Sampler, uv, ${entry.layer})`;
  return `fn a3dLobePackSample_${slot}(uv: vec2f) -> vec4f { return ${body}; }`;
}

/** Extension map slots, in lobe order, that a pack can hold. */
export const LOBE_PACK_SLOTS = ["specular", "specularColor", "clearcoat", "clearcoatRoughness", "clearcoatNormal", "sheenColor", "sheenRoughness",
  "iridescence", "iridescenceThickness", "anisotropy", "diffuseTransmission", "diffuseTransmissionColor", "transmission", "volumeThickness"] as const;
const CORE_SLOTS = ["baseColor", "normal", "metallicRoughness", "occlusion", "emissive", "diffuseRoughness", "bump"] as const;

const slotParameters = new Map([...LOBE_PACK_SLOTS, ...CORE_SLOTS].map((slot) => [slot as string, { texture: `u_${slot}Texture`, enabled: `u_${slot}TextureEnabled` }]));

function boundTexture(source: ParameterSource, slot: string): TextureBinding | undefined {
  const names = slotParameters.get(slot)!;
  // Textured materials bind a stand-in texture to every slot and switch it off here, so most slots end at this read.
  if (source.getParameter(names.enabled) === 0) return undefined;
  const binding = source.getParameter(names.texture);
  return isTextureBinding(binding) && binding.texture && !binding.texture.disposed ? binding : undefined;
}

/**
 * The pack plan of `source` (a material or material instance), derived from its bound textures alone: distinct
 * extension texture/sampler pairs plus bound core maps plus the renderer's reserved samplers above 16 packs every
 * bound extension slot. Returns `undefined` when the material fits without packing. The plan object is stable
 * while the texture set is unchanged, so device-side packs are cached on it.
 */
export function lobeTexturePackPlan(source: ParameterSource): LobeTexturePackPlan | undefined {
  // Every counted map is one of the material's texture bindings, so a material whose whole (cached) list fits the budget
  // never packs. This runs for each material each frame; the per-slot parameter reads below are only for the few over it.
  const bound = source.textureBindingsSnapshot?.();
  if (bound && bound.length + LOBE_PACK_RENDERER_RESERVED_UNITS <= LOBE_PACK_TEXTURE_UNIT_LIMIT) return undefined;
  const entries: { slot: string; binding: TextureBinding }[] = [];
  const pairs = new Set<string>();
  for (const slot of LOBE_PACK_SLOTS) {
    const binding = boundTexture(source, slot);
    if (!binding) continue;
    entries.push({ slot, binding });
    pairs.add(`${textureId(binding.texture!)}|${samplerKey(binding.sampler)}`);
  }
  const coreMaps = CORE_SLOTS.filter((slot) => boundTexture(source, slot) !== undefined).length;
  if (entries.length === 0 || pairs.size + coreMaps + LOBE_PACK_RENDERER_RESERVED_UNITS <= LOBE_PACK_TEXTURE_UNIT_LIMIT) return undefined;
  const signature = entries.map(({ slot, binding }) => `${slot}:${textureId(binding.texture!)}:${binding.texture!.width}x${binding.texture!.height}:${samplerKey(binding.sampler)}`).join(",");
  const cached = planCache.get(source);
  if (cached?.signature === signature) return cached.plan;
  type Group = { srgb: boolean; sampler: Sampler; key: string; slots: { slot: string; texture: Texture; sampler: Sampler }[] };
  const group = (keyOf: (srgb: boolean, sampler: Sampler) => string): Group[] => {
    const groups: Group[] = [];
    for (const { slot, binding } of entries) {
      const srgb = SRGB_SLOTS.has(slot);
      const key = keyOf(srgb, binding.sampler);
      let found = groups.find((candidate) => candidate.key === key);
      if (!found) groups.push(found = { srgb, sampler: binding.sampler, key, slots: [] });
      found.slots.push({ slot, texture: binding.texture!, sampler: binding.sampler });
    }
    return groups;
  };
  let groups = group((srgb, sampler) => `${srgb}|${samplerKey(sampler)}`);
  // Too many sampler states for one array each: one array per colour space, every differing sampler emulated.
  const merged = groups.length + coreMaps + LOBE_PACK_RENDERER_RESERVED_UNITS > LOBE_PACK_TEXTURE_UNIT_LIMIT;
  if (merged) {
    groups = group((srgb) => `${srgb}`);
    for (const entry of groups) {
      entry.sampler = new Sampler({
        minFilter: "linear-mipmap-linear", magFilter: "linear", addressU: "repeat", addressV: "repeat",
        maxAnisotropy: Math.max(...entry.slots.map((slot) => slot.sampler.maxAnisotropy))
      });
    }
  }
  const sizes = groups.map((entry) => ({
    width: Math.min(LOBE_PACK_MAX_SIZE, Math.max(...entry.slots.map((slot) => slot.texture.width))),
    height: Math.min(LOBE_PACK_MAX_SIZE, Math.max(...entry.slots.map((slot) => slot.texture.height)))
  }));
  const assignment: Record<string, LobePackSlot> = {};
  groups.forEach((entry, pack) => entry.slots.forEach(({ slot, sampler, texture }, layer) => {
    const emulate = merged ? emulationOf(sampler, texture, sizes[pack]!) : undefined;
    assignment[slot] = Object.freeze(emulate ? { pack, layer, emulate } : { pack, layer });
  }));
  const plan: LobeTexturePackPlan = Object.freeze({
    groups: Object.freeze(groups.map((entry, pack) => Object.freeze({
      srgb: entry.srgb, sampler: entry.sampler, width: sizes[pack]!.width, height: sizes[pack]!.height,
      slots: Object.freeze(entry.slots.map((slot) => Object.freeze(slot)))
    }))),
    slots: Object.freeze(assignment)
  });
  planCache.set(source, { signature, plan });
  return plan;
}

interface BuiltPack { readonly generation: number; readonly revisions: string; readonly targets: readonly RenderTarget[]; readonly bindings: readonly TextureBinding[] }
interface DeviceState { program?: RenderShaderProgram; buffer?: RenderBuffer; readonly packs: WeakMap<LobeTexturePackPlan, BuiltPack>; readonly owned: Set<BuiltPack> }
const devices = new WeakMap<RenderDevice, DeviceState>();

const COPY_SHADER = {
  label: "a3d-lobe-texture-pack",
  marker: TRANSMISSION_COPY_MARKER,
  vertex: TRANSMISSION_COPY_VERTEX,
  fragment: TRANSMISSION_COPY_FRAGMENT,
  webgpu: { vertex: TRANSMISSION_COPY_WGSL_VERTEX, fragment: TRANSMISSION_COPY_WGSL_FRAGMENT },
  portableBindings: [{ name: "u_source", kind: "texture2d", required: true }] as const
};
const RESAMPLE = new Sampler({ minFilter: "linear", magFilter: "linear", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });
/** Nearest-filtered slots keep their texels when the copy scales them up to the array size. */
const RESAMPLE_NEAREST = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

const revisionsOf = (plan: LobeTexturePackPlan): string =>
  plan.groups.map((group) => group.slots.map((entry) => `${textureId(entry.texture)}@${entry.texture.revision}`).join(",")).join("|");

function deviceState(device: RenderDevice): DeviceState {
  let state = devices.get(device);
  if (!state) {
    state = { packs: new WeakMap(), owned: new Set() };
    devices.set(device, state);
    device.onDeviceLost?.(() => {
      for (const pack of state!.owned) for (const target of pack.targets) { try { target.dispose(); } catch { /* lost */ } }
      devices.delete(device);
    });
  }
  return state;
}

function buildPack(device: RenderDevice, state: DeviceState, plan: LobeTexturePackPlan): BuiltPack {
  if (!device.getRenderTarget) throw new RenderDeviceError("Lobe texture packing requires a restorable render target", "LOBE_TEXTURE_PACK_UNAVAILABLE", { backend: device.kind });
  state.program ??= device.createShaderProgram(COPY_SHADER);
  state.buffer ??= device.createBuffer("vertex", 3 * 2 * 4, new Float32Array(6));
  const previous = device.getRenderTarget();
  const targets: RenderTarget[] = [];
  try {
    plan.groups.forEach((group, index) => {
      // The mock device keeps no mip storage; every real back end gets the full chain.
      const mipLevelCount = device.kind === "mock" ? 1 : Math.floor(Math.log2(Math.max(group.width, group.height))) + 1;
      const target = device.createRenderTarget({
        width: group.width, height: group.height, label: `a3d-lobe-pack-${index}`,
        format: group.srgb ? "rgba8-srgb" : "rgba8", depth: false, sampleCount: 1,
        dimension: "2d-array", layers: group.slots.length, mipLevelCount
      });
      targets.push(target);
      group.slots.forEach((entry, layer) => {
        const layerTarget = target.layerTargets?.[layer] ?? (group.slots.length === 1 ? target : undefined);
        if (!layerTarget) throw new RenderDeviceError("Lobe texture pack target has no layer attachment", "LOBE_TEXTURE_PACK_UNAVAILABLE", { layer });
        device.setRenderTarget(layerTarget);
        const command: DrawCommand = {
          label: `a3d-lobe-pack-${index}-${entry.slot}`,
          topology: "triangles",
          vertexBuffer: state.buffer!,
          vertexCount: 3,
          shader: state.program!,
          renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" },
          uniforms: new Map([["u_source", new TextureBinding({ name: "u_source", texture: entry.texture, sampler: entry.sampler.magFilter === "nearest" ? RESAMPLE_NEAREST : RESAMPLE, required: true })]])
        };
        device.draw(command);
      });
      if (mipLevelCount > 1) {
        device.setRenderTarget(previous ?? null);
        device.generateRenderTargetMipmaps?.(target);
      }
    });
  } catch (error) {
    for (const target of targets) target.dispose();
    throw error;
  } finally {
    device.setRenderTarget(previous ?? null);
  }
  const bindings = plan.groups.map((group, index) => new TextureBinding({
    name: lobePackUniform(index), texture: targets[index]!.colorTexture, sampler: group.sampler, required: true, expectedDimension: "2d-array"
  }));
  return { generation: device.generation ?? 0, revisions: revisionsOf(plan), targets, bindings };
}

/** Build (or reuse) `plan`'s arrays on `device`. Call while no draw is being encoded (between passes). */
export function ensureLobeTexturePack(device: RenderDevice, plan: LobeTexturePackPlan): readonly TextureBinding[] {
  const state = deviceState(device);
  const existing = state.packs.get(plan);
  const revisions = revisionsOf(plan);
  if (existing && existing.generation === (device.generation ?? 0) && existing.revisions === revisions && existing.targets.every((target) => !target.disposed)) {
    return existing.bindings;
  }
  if (existing) {
    state.owned.delete(existing);
    for (const target of existing.targets) target.dispose();
  }
  const built = buildPack(device, state, plan);
  state.packs.set(plan, built);
  state.owned.add(built);
  return built.bindings;
}

/** Build every pack the frame's items need before any pass encodes a draw. */
export function prepareLobeTexturePacks(device: RenderDevice, items: Iterable<{ readonly material?: unknown }>): void {
  const seen = new Set<LobeTexturePackPlan>();
  for (const item of items) {
    const material = item.material as { readonly baseMaterial?: object } | undefined;
    if (!material) continue;
    const plan = lobeTexturePackPlan(material as unknown as ParameterSource);
    if (!plan || seen.has(plan)) continue;
    seen.add(plan);
    ensureLobeTexturePack(device, plan);
  }
}

/** The bound array for uniform `name` (`u_a3dLobePack<n>`) of `material`'s plan on `device`. */
export function lobeTexturePackBinding(device: RenderDevice, material: ParameterSource, name: string): TextureBinding | undefined {
  const match = /^u_a3dLobePack(\d+)$/.exec(name);
  if (!match) return undefined;
  const plan = lobeTexturePackPlan(material);
  if (!plan) return undefined;
  return ensureLobeTexturePack(device, plan)[Number(match[1])];
}

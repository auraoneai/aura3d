/**
 * Lobe texture packing: keeps a material with many physical-extension textures inside the 16 fragment texture
 * units WebGL2 guarantees (Chrome on Apple GPUs exposes exactly 16) and WebGPU's default 16 sampled textures.
 *
 * When a material's distinct extension textures (after slots that bind one texture share a sampler, `mapShares`),
 * its core maps and the samplers the renderer adds would exceed 16, every extension slot is moved into a GPU
 * texture array instead: one 2D array per colour space (sRGB colour maps, linear data maps) and sampler state. Each
 * slot becomes one layer, written by a fullscreen copy of its source texture (sampled with linear filtering into the
 * array's size, the largest source of its group), and the array gets a full mip chain. The program samples
 * `layer` of the array with the slot's own UV set and transform, so every slot keeps its channels and its UV mapping.
 *
 * Bound: a lit generated program declares at most 7 core maps (base colour, normal, metallic-roughness, occlusion,
 * emissive, diffuse roughness, bump). Packed, the 14 extension slots take one array per colour space and sampler
 * state: 2 when the material uses one sampler (glTF's default), so 7 + 2 + the renderer's 4 (environment, DFG
 * lookup, shadow, transmission capture) = 13 <= 16.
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
  readonly slots: readonly { readonly slot: string; readonly texture: Texture }[];
}
/** The packing of one material texture set. Identity is stable while the set is unchanged (cache key). */
export interface LobeTexturePackPlan {
  readonly groups: readonly LobeTexturePackGroup[];
  /** slot -> { array index, layer index } */
  readonly slots: Readonly<Record<string, { readonly pack: number; readonly layer: number }>>;
}

/** Shader uniform name of packed array `index`. */
export const lobePackUniform = (index: number): string => `u_a3dLobePack${index}`;

type ParameterSource = { getParameter(name: string): unknown };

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

/** Extension map slots, in lobe order, that a pack can hold. */
export const LOBE_PACK_SLOTS = ["specular", "specularColor", "clearcoat", "clearcoatRoughness", "clearcoatNormal", "sheenColor", "sheenRoughness",
  "iridescence", "iridescenceThickness", "anisotropy", "diffuseTransmission", "diffuseTransmissionColor", "transmission", "volumeThickness"] as const;
const CORE_SLOTS = ["baseColor", "normal", "metallicRoughness", "occlusion", "emissive", "diffuseRoughness", "bump"] as const;

function boundTexture(source: ParameterSource, slot: string): TextureBinding | undefined {
  const binding = source.getParameter(`u_${slot}Texture`);
  if (!isTextureBinding(binding) || !binding.texture || binding.texture.disposed || source.getParameter(`u_${slot}TextureEnabled`) === 0) return undefined;
  return binding;
}

/**
 * The pack plan of `source` (a material or material instance), derived from its bound textures alone: distinct
 * extension texture/sampler pairs plus bound core maps plus the renderer's reserved samplers above 16 packs every
 * bound extension slot. Returns `undefined` when the material fits without packing. The plan object is stable
 * while the texture set is unchanged, so device-side packs are cached on it.
 */
export function lobeTexturePackPlan(source: ParameterSource): LobeTexturePackPlan | undefined {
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
  const groups: { srgb: boolean; sampler: Sampler; key: string; slots: { slot: string; texture: Texture }[] }[] = [];
  const assignment: Record<string, { pack: number; layer: number }> = {};
  for (const { slot, binding } of entries) {
    const srgb = SRGB_SLOTS.has(slot);
    const key = `${srgb}|${samplerKey(binding.sampler)}`;
    let index = groups.findIndex((group) => group.key === key);
    if (index < 0) index = groups.push({ srgb, sampler: binding.sampler, key, slots: [] }) - 1;
    const group = groups[index]!;
    assignment[slot] = { pack: index, layer: group.slots.length };
    group.slots.push({ slot, texture: binding.texture! });
  }
  const plan: LobeTexturePackPlan = Object.freeze({
    groups: Object.freeze(groups.map((group) => Object.freeze({
      srgb: group.srgb, sampler: group.sampler,
      width: Math.min(LOBE_PACK_MAX_SIZE, Math.max(...group.slots.map((entry) => entry.texture.width))),
      height: Math.min(LOBE_PACK_MAX_SIZE, Math.max(...group.slots.map((entry) => entry.texture.height))),
      slots: Object.freeze(group.slots.map((entry) => Object.freeze(entry)))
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
          uniforms: new Map([["u_source", new TextureBinding({ name: "u_source", texture: entry.texture, sampler: RESAMPLE, required: true })]])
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

import { trackStockRecord, unchangedStockRecord } from "./stockRecord";
import { coatScale } from "./coatScale";
/**
 * materials/lobes.ts — C-03 `registerMaterialLobe` calls for the eleven PRD-04
 * lobes (P3-2). Registration is registry state only (owner "prd04", flag
 * `A3D_QR_MATERIALS`); lobes take render effect once the C-02 generator is
 * real. `bind()` writes the same `u_*` uniform names the production runtime
 * already uses (`GLTFRenderResources`), so the overrides/inspect seam reads
 * generated-path values identically.
 *
 * `MaterialLobeInput.parameters` keys are glTF factor names
 * (`clearcoatFactor`, `iridescenceIor`, …) as produced by
 * `physicalMaterialLobeInput()`; `textures` keys are `PhysicalMapSlot` names.
 */
import {
  registerMaterialLobe,
  type MaterialLobe,
  type MaterialLobeInput
} from "../contracts/materialLobes";
import type { Texture } from "../Texture";
import { TextureBinding } from "../TextureBinding";
import { stockArrayMatches } from "../program/FeatureSelect";
import {
  registerStockPrd04LobeVerifier,
  registerStockPrd04ReplaySafeLobeVerifier
} from "../program/StockRegistries";
import { registerPrd04ShaderChunks } from "../shaders/physical/index.js";

const FLAG = "A3D_QR_MATERIALS";
/** Generator-owned map slots (u_*Map samplers), never rebound by a lobe. */
const CORE_SLOTS: ReadonlySet<string> = new Set(["baseColor", "normal", "metallicRoughness", "occlusion", "emissive"]);
const OWNER = "prd04";

type Params = MaterialLobeInput["parameters"];
type Textures = MaterialLobeInput["textures"];

const num = (p: Params, key: string, fallback = 0): number =>
  typeof p[key] === "number" ? (p[key] as number) : fallback;

const vec3 = (p: Params, key: string, fallback: readonly number[]): readonly number[] =>
  Array.isArray(p[key]) ? (p[key] as readonly number[]) : fallback;

const tex = (t: Textures, slot: string): Texture | undefined => t[slot];

const transmissionActive = (p: Params, t: Textures): boolean =>
  p.transmissionFactor === undefined ? tex(t, "transmission") !== undefined : num(p, "transmissionFactor") > 0;

const diffuseTransmissionActive = (p: Params, t: Textures): boolean =>
  num(p, "diffuseTransmissionFactor") > 0 || tex(t, "diffuseTransmission") !== undefined || tex(t, "diffuseTransmissionColor") !== undefined;

/** Slots actually bound, intersected with the lobe's sampler slots. */
const boundSlots = (t: Textures, slots: readonly string[]): readonly string[] =>
  slots.filter((slot) => t[slot] !== undefined);

/**
 * T0-05 pars/call split (shaders/physical/lobe_calls.glsl.ts): `pars` is a
 * global-scope declaration chunk, `fragment` a call chunk spliced at
 * `fragment:material`, `ibl` a call chunk appended to `fragment:indirect`.
 * Previously `fragment` named the function chunk itself, which the generator
 * spliced inside `main()` (function definitions there do not compile).
 */
function lobe(entry: {
  readonly id: MaterialLobe["id"];
  readonly glTFExtension: string;
  readonly chunks: MaterialLobe["chunks"];
  readonly samplerSlots: readonly string[];
  readonly active: (p: Params, t: Textures) => boolean;
  readonly bits?: (p: Params, t: Textures) => Record<string, string | number | boolean>;
  readonly bind: (p: Params, set: (u: string, v: number | readonly number[]) => void) => void;
  /** Splice order (C-02 (order, id)): r185 composes transmission → sheen → clearcoat. */
  readonly order?: number;
}): MaterialLobe {
  return trackStockRecord<MaterialLobe>({
    id: entry.id,
    owner: OWNER,
    flag: FLAG,
    ...(entry.order !== undefined ? { order: entry.order } : {}),
    glTFExtension: entry.glTFExtension,
    chunks: entry.chunks,
    samplerSlots: entry.samplerSlots,
    feature(material) {
      return entry.active(material.parameters, material.textures)
        ? {
            lobe: entry.id,
            maps: boundSlots(material.textures, entry.samplerSlots),
            bits: entry.bits?.(material.parameters, material.textures) ?? {}
          }
        : undefined;
    },
    bind(material, set) {
      entry.bind(material.parameters, (u, v) => set(u, v as never));
      // 04-LOBES: bound lobe textures go to the sampler the pars chunk declares
      // (`u_<slot>Texture`, the glTF parameter name). Core map slots are the
      // generator's own samplers and are never rebound here.
      for (const slot of entry.samplerSlots) {
        const texture = tex(material.textures, slot);
        if (!texture || CORE_SLOTS.has(slot)) continue;
        const name = `u_${slot}Texture`;
        set(name, new TextureBinding({ name, texture, required: false }));
      }
    }
  }, ["chunks", "samplerSlots"]);
}

export const PRD04_MATERIAL_LOBES: readonly MaterialLobe[] = [
  lobe({
    id: "ior",
    glTFExtension: "KHR_materials_ior",
    chunks: { pars: "a3d_prd04_specular_ior_pars", fragment: "a3d_prd04_specular_ior_call" },
    samplerSlots: [],
    active: (p) =>
      num(p, "ior", 1.5) !== 1.5 ||
      num(p, "specularFactor") > 0 ||
      num(p, "transmissionFactor") > 0 ||
      num(p, "clearcoatFactor") > 0,
    bits: (p) => ({ ior: num(p, "ior", 1.5) }),
    bind: (p, set) => set("u_ior", num(p, "ior", 1.5))
  }),
  lobe({
    id: "specular",
    glTFExtension: "KHR_materials_specular",
    chunks: { pars: "a3d_prd04_specular_ior_pars", fragment: "a3d_prd04_specular_ior_call" },
    samplerSlots: ["specular", "specularColor"],
    active: (p, t) =>
      p.specularFactor !== undefined ||
      tex(t, "specular") !== undefined ||
      tex(t, "specularColor") !== undefined,
    bits: (p, t) => ({
      specularMap: tex(t, "specular") !== undefined,
      specularColorMap: tex(t, "specularColor") !== undefined
    }),
    bind: (p, set) => {
      set("u_specularFactor", num(p, "specularFactor", 1));
      set("u_specularColorFactor", vec3(p, "specularColorFactor", [1, 1, 1]));
    }
  }),
  lobe({
    id: "clearcoat",
    order: 30,
    glTFExtension: "KHR_materials_clearcoat",
    chunks: { pars: "a3d_prd04_clearcoat_pars", fragment: "a3d_prd04_clearcoat_call", ibl: "a3d_prd04_clearcoat_ibl_call", direct: "a3d_prd04_clearcoat_direct_call" },
    samplerSlots: ["clearcoat", "clearcoatRoughness", "clearcoatNormal"],
    active: (p, t) =>
      num(p, "clearcoatFactor") > 0 ||
      tex(t, "clearcoat") !== undefined ||
      tex(t, "clearcoatRoughness") !== undefined ||
      tex(t, "clearcoatNormal") !== undefined,
    bits: (p, t) => ({
      map: tex(t, "clearcoat") !== undefined,
      roughnessMap: tex(t, "clearcoatRoughness") !== undefined,
      normalMap: tex(t, "clearcoatNormal") !== undefined
    }),
    bind: (p, set) => {
      set("u_clearcoatFactor", num(p, "clearcoatFactor"));
      set("u_clearcoatRoughnessFactor", num(p, "clearcoatRoughnessFactor"));
      const [scale, delta] = coatScale(p.clearcoatNormalScale);
      set("u_clearcoatNormalScale", scale);
      set("u_clearcoatNormalYDelta", delta);
    }
  }),
  lobe({
    id: "sheen",
    order: 20,
    glTFExtension: "KHR_materials_sheen",
    chunks: { pars: "a3d_prd04_sheen_pars", fragment: "a3d_prd04_sheen_call", ibl: "a3d_prd04_sheen_ibl_call", direct: "a3d_prd04_sheen_direct_call" },
    samplerSlots: ["sheenColor", "sheenRoughness"],
    active: (p, t) =>
      p.sheenColorFactor !== undefined ||
      tex(t, "sheenColor") !== undefined ||
      tex(t, "sheenRoughness") !== undefined,
    bits: (p, t) => ({
      colorMap: tex(t, "sheenColor") !== undefined,
      roughnessMap: tex(t, "sheenRoughness") !== undefined
    }),
    bind: (p, set) => {
      set("u_sheenColorFactor", vec3(p, "sheenColorFactor", [0, 0, 0]));
      set("u_sheenRoughnessFactor", num(p, "sheenRoughnessFactor"));
    }
  }),
  lobe({
    id: "iridescence",
    order: 5,
    glTFExtension: "KHR_materials_iridescence",
    chunks: { pars: "a3d_prd04_iridescence_pars", fragment: "a3d_prd04_iridescence_call", ibl: "a3d_prd04_iridescence_ibl_call", direct: "a3d_prd04_iridescence_direct_call" },
    samplerSlots: ["iridescence", "iridescenceThickness"],
    active: (p, t) =>
      num(p, "iridescenceFactor") > 0 ||
      tex(t, "iridescence") !== undefined,
    bits: (p, t) => ({
      map: tex(t, "iridescence") !== undefined,
      thicknessMap: tex(t, "iridescenceThickness") !== undefined
      // `film` is seeded by physicalFeatureSet from ctx.tier (Low → Schlick).
    }),
    bind: (p, set) => {
      set("u_iridescenceFactor", num(p, "iridescenceFactor"));
      set("u_iridescenceIor", num(p, "iridescenceIor", 1.3));
      set("u_iridescenceThicknessMinimum", num(p, "iridescenceThicknessMinimum", 100));
      set("u_iridescenceThicknessMaximum", num(p, "iridescenceThicknessMaximum", 400));
    }
  }),
  lobe({
    id: "anisotropy",
    order: 5,
    glTFExtension: "KHR_materials_anisotropy",
    chunks: { pars: "a3d_prd04_anisotropy_pars", fragment: "a3d_prd04_anisotropy_call", ibl: "a3d_prd04_anisotropy_ibl_call", direct: "a3d_prd04_anisotropy_direct_call" },
    samplerSlots: ["anisotropy"],
    active: (p, t) => num(p, "anisotropyStrength") > 0 || tex(t, "anisotropy") !== undefined,
    bits: (p, t) => ({ map: tex(t, "anisotropy") !== undefined }),
    bind: (p, set) => {
      set("u_anisotropyStrength", num(p, "anisotropyStrength"));
      set("u_anisotropyRotation", num(p, "anisotropyRotation"));
    }
  }),
  lobe({
    id: "diffuse-transmission",
    order: 9,
    glTFExtension: "KHR_materials_diffuse_transmission",
    chunks: { pars: "a3d_prd04_diffuse_transmission_pars", fragment: "a3d_prd04_diffuse_transmission_call",
      direct: "a3d_prd04_diffuse_transmission_direct_call", ibl: "a3d_prd04_diffuse_transmission_ibl_call" },
    samplerSlots: ["diffuseTransmission", "diffuseTransmissionColor"],
    active: (p, t) => diffuseTransmissionActive(p, t),
    bits: (p, t) => ({ map: tex(t, "diffuseTransmission") !== undefined, colorMap: tex(t, "diffuseTransmissionColor") !== undefined }),
    bind: (p, set) => {
      set("u_diffuseTransmissionFactor", num(p, "diffuseTransmissionFactor"));
      set("u_diffuseTransmissionColorFactor", vec3(p, "diffuseTransmissionColorFactor", [1, 1, 1]));
    }
  }),
  lobe({
    id: "transmission",
    order: 10,
    glTFExtension: "KHR_materials_transmission",
    chunks: { pars: "a3d_prd04_transmission_pars", fragment: "a3d_prd04_transmission_call", ibl: "a3d_prd04_transmission_ibl_call" },
    samplerSlots: ["transmission"],
    active: transmissionActive,
    bits: (p, t) => ({ map: tex(t, "transmission") !== undefined }),
    bind: (p, set) => set("u_transmissionFactor", num(p, "transmissionFactor"))
  }),
  lobe({
    id: "volume",
    glTFExtension: "KHR_materials_volume",
    chunks: { pars: "a3d_prd04_volume_pars", fragment: "a3d_prd04_volume_call" },
    samplerSlots: ["volumeThickness"],
    // KHR_materials_volume needs a transmission extension: specular (KHR_materials_transmission) or diffuse
    // (KHR_materials_diffuse_transmission). Either one makes the volume's thickness and Beer-Lambert attenuation apply.
    active: (p, t) => (transmissionActive(p, t) || diffuseTransmissionActive(p, t)) && num(p, "volumeThicknessFactor") > 0,
    bits: (p, t) => ({ thicknessMap: tex(t, "volumeThickness") !== undefined }),
    bind: (p, set) => {
      set("u_volumeThicknessFactor", num(p, "volumeThicknessFactor"));
      set("u_volumeAttenuationDistance", num(p, "volumeAttenuationDistance", Number.POSITIVE_INFINITY));
      set("u_volumeAttenuationColor", vec3(p, "volumeAttenuationColor", [1, 1, 1]));
    }
  }),
  lobe({
    id: "dispersion",
    glTFExtension: "KHR_materials_dispersion",
    chunks: { pars: "a3d_prd04_dispersion_pars", fragment: "a3d_prd04_dispersion_call" },
    samplerSlots: [],
    active: (p, t) => transmissionActive(p, t) && num(p, "dispersion") > 0,
    bind: (p, set) => set("u_dispersion", num(p, "dispersion"))
  }),
  lobe({
    id: "emissive-strength",
    glTFExtension: "KHR_materials_emissive_strength",
    chunks: { pars: "a3d_prd04_emissive_strength", fragment: "a3d_prd04_emissive_strength_call" },
    samplerSlots: ["emissive"],
    active: (p) =>
      num(p, "emissiveStrength", 1) !== 1 ||
      vec3(p, "emissiveFactor", [0, 0, 0]).some((v) => v !== 0),
    bits: (p, t) => ({ map: tex(t, "emissive") !== undefined }),
    bind: (p, set) => set("u_emissiveStrength", num(p, "emissiveStrength", 1))
  }),
  lobe({
    id: "unlit",
    glTFExtension: "KHR_materials_unlit",
    chunks: { pars: "a3d_prd04_unlit", fragment: "a3d_prd04_unlit_call" },
    samplerSlots: ["baseColor", "emissive"],
    active: (p) => p.unlit === true,
    bind: () => {}
  })
];

type ReplayDataProof = {
  readonly target: object;
  readonly prototype: object | null;
  readonly descriptors: readonly (readonly [PropertyKey, PropertyDescriptor])[];
};

function replayDataProof(target: object): ReplayDataProof {
  return {
    target,
    prototype: Object.getPrototypeOf(target),
    descriptors: Reflect.ownKeys(target).map(key => [key, Object.getOwnPropertyDescriptor(target, key)!] as const)
  };
}

function replayDataUnchanged(proof: ReplayDataProof): boolean {
  if (Object.getPrototypeOf(proof.target) !== proof.prototype || Reflect.ownKeys(proof.target).length !== proof.descriptors.length) return false;
  return proof.descriptors.every(([key, expected]) => {
    const current = Object.getOwnPropertyDescriptor(proof.target, key);
    return current !== undefined && "value" in expected && "value" in current &&
      Object.is(current.value, expected.value) && current.writable === expected.writable &&
      current.enumerable === expected.enumerable && current.configurable === expected.configurable;
  });
}

const replayLobeProofs = new Map(PRD04_MATERIAL_LOBES.map(entry => [entry, [
  replayDataProof(entry), replayDataProof(entry.chunks), replayDataProof(entry.samplerSlots)
]] as const));

/** Replay is safe only for the original built-in lobe and unchanged callbacks/metadata. */
export function isReplaySafePrd04Lobe(entry: MaterialLobe): boolean {
  const proof = replayLobeProofs.get(entry);
  if (proof === undefined) return false;
  if (unchangedStockRecord(entry)) return true;
  return proof.every(replayDataUnchanged);
}

// The lobe registry exposes mutable objects. Capture the stock producer
// identities and their complete relevant shape before anything registers them.
// Selective bloom uses this only for authentication; it never calls feature
// or bind to discover whether a lobe will be selected.
const lobeKeys = ["id", "owner", "flag", "order", "feature", "bind", "glTFExtension", "chunks", "samplerSlots"] as const;
const lobeChunkKeys = ["pars", "fragment", "ibl", "direct"] as const;
const stockLobeSnapshots = new Map(PRD04_MATERIAL_LOBES.map((entry) => [entry, {
  descriptors: lobeKeys.map((key) => Object.getOwnPropertyDescriptor(entry, key)),
  chunks: lobeChunkKeys.map((key) => Object.getOwnPropertyDescriptor(entry.chunks, key)),
  slots: [...entry.samplerSlots]
}] as const));

/** True only for an unmodified PRD-04 lobe object created by this module. */
export function isStockPrd04Lobe(entry: MaterialLobe): boolean {
  const snapshot = stockLobeSnapshots.get(entry);
  if (!snapshot) return false;
  if (unchangedStockRecord(entry)) return true;
  for (let i = 0; i < lobeKeys.length; i++) {
    const before = snapshot.descriptors[i];
    const now = Object.getOwnPropertyDescriptor(entry, lobeKeys[i]!);
    if (before === undefined ? now !== undefined : !now || !("value" in now) || now.value !== before.value) return false;
  }
  for (let i = 0; i < lobeChunkKeys.length; i++) {
    const before = snapshot.chunks[i];
    const now = Object.getOwnPropertyDescriptor(entry.chunks, lobeChunkKeys[i]!);
    if (before === undefined ? now !== undefined : !now || !("value" in now) || now.value !== before.value) return false;
  }
  return stockArrayMatches(entry.samplerSlots, snapshot.slots);
}

let registered = false;

/** Registers all PRD-04 lobes and their backing shader chunks; idempotent. */
export function registerPrd04MaterialLobes(): void {
  if (registered) return;
  registerPrd04ShaderChunks();
  for (const entry of PRD04_MATERIAL_LOBES) registerMaterialLobe(entry);
  registered = true;
}

registerStockPrd04LobeVerifier(isStockPrd04Lobe);
registerStockPrd04ReplaySafeLobeVerifier(isReplaySafePrd04Lobe);

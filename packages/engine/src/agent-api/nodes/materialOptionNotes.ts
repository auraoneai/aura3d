// OPTION_IGNORED notes of the lit material builders and the compiler's reader: split from optionDiagnostics.ts, which every app loads at startup.
import type { AuraMaterialSpec, AuraSceneNode } from "./types.js";
import { unrenderedMaterialOptions } from "./optionDiagnostics.js";

/** Every `OPTION_IGNORED` note carried by `nodes`, with the node that carries it. */
export function ignoredOptionMessages(nodes: readonly AuraSceneNode[]): readonly { readonly node: AuraSceneNode; readonly message: string }[] {
  const found: { node: AuraSceneNode; message: string }[] = [];
  for (const node of nodes) {
    const notes = (node as { readonly ignoredOptions?: readonly string[] }).ignoredOptions;
    if (notes) for (const message of notes) found.push({ node, message });
    // S5-WP19-04: options a builder records but the runtime does not apply (`instances.model`).
    const unapplied = (node as { readonly unappliedOptions?: readonly string[] }).unappliedOptions;
    if (unapplied) for (const message of unapplied) found.push({ node, message });
  }
  return found;
}

/**
 * The solar shader fields (`coreColor`, `rimColor`, `noiseStrength`, `falloff`): consumed by the solar program
 * (`material.solar.ts`) when the spec carries `shader: "solar-sun" | "solar-corona"`; without a tag the PBR surface
 * has no use for them, so they are reported as OPTION_IGNORED (never a silent no-op).
 */
export const SOLAR_SHADER_FIELDS: readonly string[] = ["coreColor", "rimColor", "noiseStrength", "falloff"];

/**
 * Row 26: `material.pbr` / `material.metal` fields no surface renders. Empty since the solar shader tags and
 * practical-light scaling were implemented; kept as the export older callers import. The conditional checks live in
 * `noteUnrenderedOptions` (solar fields without a tag, texture maps or `unlit` under a solar tag, `practical` on an
 * unlit surface with no emission).
 */
export const PBR_UNRENDERED_OPTIONS: readonly string[] = [];

/** Texture slots a solar-tagged surface does not sample (the solar program is procedural). */
const SOLAR_IGNORED_MAPS: readonly string[] = ["texture", "normal", "roughnessMap", "metalnessMap", "occlusionMap", "emissiveMap"];

export function noteUnrenderedOptions(builder: string, options: AuraMaterialSpec, spec: AuraMaterialSpec): AuraMaterialSpec {
  const set = (key: string): boolean => (options as Record<string, unknown>)[key] !== undefined;
  const solar = spec.shader === "solar-sun" || spec.shader === "solar-corona";
  const notes: string[] = [];
  const orphanSolar = solar ? [] : SOLAR_SHADER_FIELDS.filter(set);
  if (orphanSolar.length > 0) {
    notes.push(`OPTION_IGNORED ${builder}: option${orphanSolar.length === 1 ? "" : "s"} ${orphanSolar.map((key) => `"${key}"`).join(", ")} ` +
      `${orphanSolar.length === 1 ? "is" : "are"} read only by the solar shader, so without shader: "solar-sun" or "solar-corona" ` +
      `${orphanSolar.length === 1 ? "it has" : "they have"} no effect. Add the shader tag, or use rim: { color, power } for a fresnel rim and emissive / emissiveIntensity for glow`);
  }
  const solarMaps = solar ? [...SOLAR_IGNORED_MAPS, "unlit"].filter(set) : [];
  if (solarMaps.length > 0) {
    notes.push(`OPTION_IGNORED ${builder}: option${solarMaps.length === 1 ? "" : "s"} ${solarMaps.map((key) => `"${key}"`).join(", ")} ` +
      `${solarMaps.length === 1 ? "is" : "are"} not used by the procedural ${String(spec.shader)} shader. Remove ${solarMaps.length === 1 ? "it" : "them"} or drop the shader tag`);
  }
  if (spec.practical === true && spec.unlit === true && !solar) {
    notes.push(`OPTION_IGNORED ${builder}: option "practical" scales emission, and an unlit surface has none. Use emissive / emissiveIntensity on a lit material`);
  }
  if (notes.length > 0) unrenderedMaterialOptions.set(spec, notes);
  return spec;
}

/**
 * E3-06: three.js material options Aura3D does not render. `material.pbr` records a note per key; a primitive carrying
 * the material reports it as an `option-ignored` degradation (never a silent no-op), with the Aura3D spelling to use.
 */
const THREE_MATERIAL_UNSUPPORTED: Readonly<Record<string, string>> = {
  map: "use texture: assets.<key> (a typed texture asset)",
  normalMap: "use normal: assets.<key>",
  aoMap: "use occlusionMap: assets.<key>",
  vertexColors: "use geometry colors or instances colors"
};

/**
 * Normalises the three.js aliases on `options` (`side: "double"` to `doubleSided`) and records
 * OPTION_IGNORED notes for guessed names Aura3D does not render. Returns the options the canonical builder reads.
 */
export function normalizeThreeMaterialAliases(builder: string, options: AuraMaterialSpec): { readonly options: AuraMaterialSpec; readonly notes: readonly string[] } {
  const raw = options as Record<string, unknown>;
  const notes: string[] = [];
  const rest: Record<string, unknown> = { ...raw };
  if ("side" in raw) {
    delete rest.side;
    const side = raw.side;
    if ((side === "double" || side === 2) && rest.doubleSided === undefined) rest.doubleSided = true;
    else if ((side === "front" || side === 0) && rest.doubleSided === undefined) rest.doubleSided = false;
    else if (side === "back" || side === 1) rest.side = "back"; // r187 parity (s04): back faces only, lowered by compiler/materialRenderState.ts
  }
  for (const key of Object.keys(THREE_MATERIAL_UNSUPPORTED)) {
    // The legacy boolean alias is unsupported. Aura's native three-state selector is consumed.
    if (key === "vertexColors" && (raw[key] === "auto" || raw[key] === "on" || raw[key] === "off")) continue;
    if (raw[key] !== undefined) {
      delete rest[key];
      notes.push(`OPTION_IGNORED ${builder}: option "${key}" is a three.js name with no effect here: ${THREE_MATERIAL_UNSUPPORTED[key]}`);
    }
  }
  return { options: rest as AuraMaterialSpec, notes };
}

/** Attach extra OPTION_IGNORED notes to a material spec (same channel as `noteUnrenderedOptions`). */
export function noteMaterialGuesses(spec: AuraMaterialSpec, notes: readonly string[]): AuraMaterialSpec {
  if (notes.length > 0) unrenderedMaterialOptions.set(spec, [...(unrenderedMaterialOptions.get(spec) ?? []), ...notes]);
  return spec;
}

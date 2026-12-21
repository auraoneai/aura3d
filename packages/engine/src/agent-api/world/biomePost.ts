/**
 * PRD-10 §6.3 / C-13 — the post half of a biome rig, and how a `world.biome(...)` node applies it.
 *
 * Kept apart from `biomes.ts` (the full rig table) so the post pipeline (`compiler/postprocess.ts`,
 * `postBridge.ts`) can read it without pulling the sky/fog/shadow rig data into the boot path.
 * `BIOME_RIGS` takes its `post` and `postOverrides` from {@link BIOME_POST_RIGS}, so there is one table.
 *
 * A biome with scope `"all"` (what `world.biome(id)` emits) applies, at the lowest precedence:
 * - its C-13 post preset (`rig.post`) as the scene's output preset when neither the app (`output.preset`) nor a look
 *   names one;
 * - its `postOverrides` as look-sourced effect nodes: a `color-grade` carrying `exposure: 2^exposureEv` plus the
 *   named `grade` (contrast / saturation / white balance / shadow and highlight tints), and a `bloom` carrying
 *   `bloomThreshold` / `bloomStrength`. They merge over the preset's same-effect node field by field.
 *
 * An app-authored effect or `output` field always wins (authored > look > default), and a look in the same scene
 * keeps every stage it drives (its grade, bloom, output preset). A biome with scope `"environment"`
 * (`environments.outdoor/room/space/underwater`) only resolves the environment source and contributes no post.
 * Both backends consume the same post pipeline options, so WebGL2 and WebGPU apply the same values.
 */
import type { AuraBiomeId } from "../../contracts/world.js";
import type { AuraPostPresetId } from "../../contracts/post.js";
import type { AuraEffectNode, AuraSceneNode, AuraSceneSnapshot } from "../nodes/types.js";

export interface AuraBiomePostOverrides {
  readonly exposureEv?: number;
  readonly bloomThreshold?: number;
  readonly bloomStrength?: number;
  readonly grade?: "neutral" | "warm" | "cool" | "teal-orange" | "low-contrast";
}

export interface AuraBiomePostRig {
  readonly post: AuraPostPresetId;
  readonly postOverrides: AuraBiomePostOverrides;
}

/** §6.3 post columns: C-13 preset + EV/bloom/grade overrides per biome. */
export const BIOME_POST_RIGS: Readonly<Record<AuraBiomeId, AuraBiomePostRig>> = Object.freeze({
  "outdoor-day": { post: "daylight-outdoor", postOverrides: { bloomThreshold: 1.2, bloomStrength: 0.04, grade: "neutral" } },
  "golden-hour": { post: "daylight-outdoor", postOverrides: { exposureEv: 0.3, bloomThreshold: 1.0, bloomStrength: 0.06, grade: "warm" } },
  overcast: { post: "daylight-outdoor", postOverrides: { exposureEv: 0.2, grade: "low-contrast" } },
  "night-city": { post: "neon-night", postOverrides: { exposureEv: 0.8, bloomThreshold: 0.9, bloomStrength: 0.12, grade: "teal-orange" } },
  "polar-night": { post: "neon-night", postOverrides: { exposureEv: 0.6, bloomThreshold: 0.9 } },
  "alpine-snow": { post: "daylight-outdoor", postOverrides: { exposureEv: -0.2, bloomThreshold: 1.3 } }, // snow albedo
  "interior-warm": { post: "cinematic-film", postOverrides: { exposureEv: 0.4, bloomThreshold: 1.0 } },
  "interior-neutral": { post: "product-studio", postOverrides: { exposureEv: 0 } },
  "interior-industrial": { post: "cinematic-film", postOverrides: { exposureEv: 0.2, grade: "cool" } },
  space: { post: "space", postOverrides: { exposureEv: 0.5, bloomThreshold: 1.0, bloomStrength: 0.08 } },
  underwater: { post: "underwater", postOverrides: { exposureEv: 0.3, bloomThreshold: 1.1 } }
});

/**
 * `color-grade` fields each named biome grade writes (allowlisted §7.1 fields; white balance in [-1, 1]).
 * `neutral` writes nothing, so the preset's grade stays as declared.
 */
export const BIOME_GRADE_FIELDS: Readonly<Record<NonNullable<AuraBiomePostOverrides["grade"]>, Readonly<Record<string, unknown>>>> = Object.freeze({
  neutral: {},
  warm: { temperature: 0.2, saturation: 1.05 },
  cool: { temperature: -0.15, saturation: 0.97 },
  "teal-orange": {
    temperature: 0.05,
    contrast: 1.08,
    saturation: 1.08,
    shadows: { r: 0.94, g: 1.0, b: 1.06 },
    highlights: { r: 1.05, g: 1.0, b: 0.94 }
  },
  "low-contrast": { contrast: 0.9, saturation: 0.95 }
});

/** Name of the group {@link withBiomePost} prepends; its presence makes the transform idempotent. */
export const BIOME_POST_GROUP_PREFIX = "aura-look:biome-post:";

interface BiomeNodeLike {
  readonly kind: "biome";
  readonly id?: string;
  readonly biome: AuraBiomeId;
  readonly scope?: "all" | "environment";
  readonly overrides?: { readonly post?: AuraBiomePostOverrides & { readonly preset?: AuraPostPresetId } };
}

/** The biome's post rig with the node's `overrides.post` merged on (same rule as `applyBiomeOverrides`). */
export function resolveBiomePost(id: AuraBiomeId, overrides?: BiomeNodeLike["overrides"]): AuraBiomePostRig {
  const rig = BIOME_POST_RIGS[id];
  if (!rig) throw new Error(`BIOME_UNKNOWN:${id}`);
  const post = overrides?.post;
  if (!post) return rig;
  const { preset, ...rest } = post;
  return { post: preset ?? rig.post, postOverrides: { ...rig.postOverrides, ...rest } };
}

function effectNode(effect: string, name: string, fields: Record<string, unknown>, marker: "lookGrade" | "lookEffect"): AuraEffectNode {
  return { kind: "effect", effect, name, ...fields, postAuthored: Object.keys(fields), [marker]: true } as unknown as AuraEffectNode;
}

/** The effect nodes a biome's `postOverrides` lower to (grade + bloom), without the preset. */
export function biomePostEffectNodes(biome: AuraBiomeId, postOverrides: AuraBiomePostOverrides): AuraEffectNode[] {
  const out: AuraEffectNode[] = [];
  const grade: Record<string, unknown> = { ...(postOverrides.grade ? BIOME_GRADE_FIELDS[postOverrides.grade] : {}) };
  if (typeof postOverrides.exposureEv === "number" && Number.isFinite(postOverrides.exposureEv) && postOverrides.exposureEv !== 0) {
    grade.exposure = Math.pow(2, Math.max(-4, Math.min(4, postOverrides.exposureEv)));
  }
  if (Object.keys(grade).length > 0) out.push(effectNode("color-grade", `biome ${biome} color grade`, grade, "lookGrade"));
  const bloom: Record<string, unknown> = {};
  if (typeof postOverrides.bloomThreshold === "number" && Number.isFinite(postOverrides.bloomThreshold)) bloom.threshold = Math.max(0, postOverrides.bloomThreshold);
  if (typeof postOverrides.bloomStrength === "number" && Number.isFinite(postOverrides.bloomStrength)) bloom.intensity = Math.max(0, Math.min(4, postOverrides.bloomStrength));
  if (Object.keys(bloom).length > 0) out.push(effectNode("bloom", `biome ${biome} bloom`, bloom, "lookEffect"));
  return out;
}

interface SceneScan {
  biome: BiomeNodeLike | undefined;
  applied: boolean;
  lookPreset: boolean;
  lookGrade: boolean;
  lookBloom: boolean;
}

function scan(nodes: readonly AuraSceneNode[], state: SceneScan, inLook: boolean): void {
  for (const node of nodes) {
    const raw = node as unknown as {
      readonly kind?: string; readonly name?: unknown; readonly children?: readonly AuraSceneNode[]; readonly effect?: string;
      readonly lookOutput?: boolean; readonly output?: { readonly preset?: unknown }; readonly lookGrade?: unknown; readonly lookEffect?: unknown;
      readonly scope?: string; readonly look?: unknown;
    };
    if (raw.kind === "biome") {
      // The last scope-"all" biome in scene order is the world's biome.
      if ((raw.scope ?? "all") === "all") state.biome = node as unknown as BiomeNodeLike;
      continue;
    }
    if (raw.kind === "look") {
      state.lookPreset = true;
      state.lookGrade = true;
      state.lookBloom = true;
      continue;
    }
    if (raw.kind === "group") {
      const name = typeof raw.name === "string" ? raw.name : "";
      if (name.startsWith(BIOME_POST_GROUP_PREFIX)) { state.applied = true; continue; }
      if (raw.lookOutput === true && raw.output?.preset !== undefined) state.lookPreset = true;
      scan(raw.children ?? [], state, inLook || name.startsWith("aura-look:"));
      continue;
    }
    if (raw.kind === "effect") {
      const look = inLook || raw.lookGrade === true || raw.lookEffect === true;
      if (look && raw.effect === "color-grade") state.lookGrade = true;
      if (look && raw.effect === "bloom") state.lookBloom = true;
    }
  }
}

/** True when the snapshot holds a scope-"all" biome whose post the pipeline applies (used by route reports). */
export function hasBiomePost(nodes: readonly AuraSceneNode[]): boolean {
  const state: SceneScan = { biome: undefined, applied: false, lookPreset: false, lookGrade: false, lookBloom: false };
  scan(nodes, state, false);
  return state.applied || state.biome !== undefined;
}

/**
 * Prepend the scope-"all" biome's post contributions to the snapshot as a look-sourced group (output preset +
 * grade/bloom nodes), skipping every stage a look in the scene already drives. Idempotent; returns the same
 * snapshot when there is no such biome or nothing to add.
 */
export function withBiomePost(snapshot: AuraSceneSnapshot): AuraSceneSnapshot {
  const state: SceneScan = { biome: undefined, applied: false, lookPreset: false, lookGrade: false, lookBloom: false };
  scan(snapshot.nodes, state, false);
  const biome = state.biome;
  if (state.applied || !biome || !Object.prototype.hasOwnProperty.call(BIOME_POST_RIGS, biome.biome)) return snapshot;
  const rig = resolveBiomePost(biome.biome, biome.overrides);
  const children: AuraSceneNode[] = [];
  if (!state.lookPreset) {
    children.push({ kind: "group", name: `biome ${biome.biome} output preset`, children: [], output: { preset: rig.post }, lookOutput: true } as unknown as AuraSceneNode);
  }
  for (const node of biomePostEffectNodes(biome.biome, rig.postOverrides)) {
    if (node.effect === "color-grade" && state.lookGrade) continue;
    if (node.effect === "bloom" && state.lookBloom) continue;
    children.push(node as AuraSceneNode);
  }
  if (children.length === 0) return snapshot;
  const group = { kind: "group", name: `${BIOME_POST_GROUP_PREFIX}${biome.id ?? biome.biome}`, children } as unknown as AuraSceneNode;
  // First in scene order: `lookOutputPreset` takes the last declared preset, so a later look's preset still wins.
  return { ...snapshot, nodes: [group, ...snapshot.nodes] };
}

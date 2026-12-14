/**
 * C-35 — `auditArtDirection`: compares the mounted scene (a
 * `snapshotForAudit` result) with the art direction contract. Every rule maps
 * to a §7.1 validator rule; violations carry the offending node/asset keys in
 * `nodes` so `scripts/check-art-direction.mjs` can print actionable output.
 */

import type { ArtDirectionSnapshot } from "./snapshot";
import type { GameArtDirection } from "./define";
import { MAX_LOCAL_SHADOW_LIGHTS, QUALITY_TIERS, type AuraQualityTier } from "@aura3d/rendering/contracts";

/**
 * The name of an art-direction rule a scene can break, used as `ArtDirectionViolation.rule`. `auditArtDirection`
 * reports all of them except `"capture-branch"`.
 */
export type ArtDirectionRule =
  | "ambient-light" | "missing-environment" | "no-shadowed-key" | "too-many-practicals"
  | "asset-under-min-triangles" | "asset-unlit-card" | "asset-texture-override" | "asset-not-in-contract"
  | "draws-over-tier-budget" | "emissive-fill" | "capture-branch";

/** Structural subtype of the frozen C-35 `ArtDirectionViolation`
 * (`{ rule: string; message: string; nodes?: readonly string[] }`) with the
 * rule narrowed to the §7.1 union. */
export interface ArtDirectionViolation {
  readonly rule: ArtDirectionRule;
  readonly message: string;
  readonly nodes?: readonly string[];
}

/** Options for {@link auditArtDirection}. */
export interface AuditArtDirectionOptions {
  /** Measured draw-call ceiling for the tier being audited (from
   *  `games.json` `budgets.drawCalls[tier]`). When provided, enables the
   *  `draws-over-tier-budget` rule. */
  readonly drawCallsBudget?: number;
  /** Quality tier used by the renderer's shadow pass. Omit for an audit against the renderer ceiling. */
  readonly shadowTier?: AuraQualityTier;
  /** The route's explicit `lighting.maxShadowedLights` setting, if any. */
  readonly maxShadowedLights?: number;
}

const SHADOWED_SPOT_GENRES: readonly string[] = ["stealth", "underwater-salvage"];

/**
 * Compares the art direction with the mounted-scene snapshot.
 * Returns a violation for each failed check, or an empty list when the scene complies.
 * @example
 * ```ts
 * import { createAuraApp, primitives, scene } from "@aura3d/engine";
 * import { auditArtDirection, snapshotForAudit, type GameArtDirection } from "@aura3d/engine/game/art";
 *
 * export function auditScene(direction: GameArtDirection, manifest: unknown): boolean {
 *   const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box({ name: "crate" })) });
 *   const violations = auditArtDirection(direction, snapshotForAudit(app, manifest as never), { drawCallsBudget: 420 });
 *   for (const violation of violations) console.warn(violation.rule, violation.message);
 *   return violations.length === 0;
 * }
 * ```
 */
export function auditArtDirection(
  direction: GameArtDirection,
  snapshot: ArtDirectionSnapshot,
  options: AuditArtDirectionOptions = {}
): readonly ArtDirectionViolation[] {
  const violations: ArtDirectionViolation[] = [];
  const fail = (rule: ArtDirectionRule, message: string, nodes?: readonly string[]): void => {
    violations.push({ rule, message, ...(nodes !== undefined ? { nodes } : {}) });
  };

  // Lighting rules.
  if (snapshot.hasAmbient) {
    fail("ambient-light", "scene mounts an ambient light; art direction requires IBL fill");
  }
  if (snapshot.environment.kind === "none") {
    fail("missing-environment", "scene mounts no environment node (hdri or preset required)");
  }
  const shadowed = snapshot.lights.filter((light) => light.shadow);
  const keyType = direction.lighting.key.type;
  const key = shadowed.find((light) => light.type === keyType);
  if (!key) {
    fail("no-shadowed-key", `scene mounts no shadowed ${keyType} light for the art direction key`);
  }
  const nonLocalPracticals = shadowed.filter((light) => light !== key && light.type !== "spot" && light.type !== "point");
  if (nonLocalPracticals.length > 0) {
    fail(
      "too-many-practicals",
      "only point and spot practicals can cast shadows alongside the key",
      nonLocalPracticals.map((light) => light.type)
    );
  }
  const local = shadowed.filter((light) => light.type === "spot" || light.type === "point");
  const tierBudget = options.shadowTier === undefined ? MAX_LOCAL_SHADOW_LIGHTS : QUALITY_TIERS[options.shadowTier].shadow.localShadowLights;
  const localSlots = Math.min(options.maxShadowedLights ?? tierBudget, MAX_LOCAL_SHADOW_LIGHTS);
  // The renderer keeps one primary caster even when the tier has no local slots.
  const localBudget = Math.max(keyType === "spot" && key ? 1 : 0, localSlots);
  if (local.length > localBudget) {
    fail("too-many-practicals", `scene requests ${local.length} local shadow casters; the renderer budget is ${localBudget}`, local.map((light) => light.type));
  }
  const usesBlockAtlas = options.maxShadowedLights !== undefined || local.some((light) => light.shadowCamera);
  if (!usesBlockAtlas) {
    const faces = local.reduce((count, light) => count + (light.type === "point" ? 6 : 1), 0);
    if (faces > MAX_LOCAL_SHADOW_LIGHTS) {
      fail("too-many-practicals", `scene requests ${faces} local shadow faces; the tile atlas can sample ${MAX_LOCAL_SHADOW_LIGHTS}`, local.map((light) => light.type));
    }
  }
  if (keyType === "spot" && SHADOWED_SPOT_GENRES.includes(direction.genre) && local.length > 3) {
    fail("too-many-practicals", `genre "${direction.genre}" allows up to three local shadow casters with a spot key`, local.map((light) => light.type));
  }
  if (snapshot.droppedLocalShadows?.length) {
    fail("too-many-practicals", "the renderer dropped local shadow allocations", snapshot.droppedLocalShadows);
  }
  const practicals = snapshot.lights.filter((light) => light !== key);
  if (practicals.length > direction.lighting.practicals) {
    fail(
      "too-many-practicals",
      `scene mounts ${practicals.length} non-key lights; the art direction allows ${direction.lighting.practicals} practicals`,
      practicals.map((light) => light.type)
    );
  }

  // Asset rules.
  const contracted = new Map(direction.assets.map((asset) => [asset.assetKey, asset]));
  const underMin: string[] = [];
  const unlitCards: string[] = [];
  const textureOverrides: string[] = [];
  const notInContract: string[] = [];
  for (const model of snapshot.models) {
    const contract = contracted.get(model.assetKey);
    if (contract === undefined) {
      notInContract.push(model.assetKey);
      continue;
    }
    if (contract.minTriangles !== undefined && model.triangles > 0 && model.triangles < contract.minTriangles) {
      underMin.push(`${model.assetKey} (${model.triangles} < ${contract.minTriangles})`);
    }
    if (model.unlit && model.triangles <= 4) unlitCards.push(model.assetKey);
    if (model.overridesTextures) textureOverrides.push(model.assetKey);
  }
  if (underMin.length > 0) fail("asset-under-min-triangles", `assets below their contracted triangle floor: ${underMin.join(", ")}`, underMin);
  if (unlitCards.length > 0) fail("asset-unlit-card", `unlit 4-triangle card assets mounted as visible roles: ${unlitCards.join(", ")}`, unlitCards);
  if (textureOverrides.length > 0) fail("asset-texture-override", `texture overrides wipe authored maps: ${textureOverrides.join(", ")}`, textureOverrides);
  if (notInContract.length > 0) fail("asset-not-in-contract", `mounted assets missing from the art direction: ${notInContract.join(", ")}`, notInContract);

  // Emissive-as-fill: non-practical materials glowing above the authored
  // threshold are fill light smuggled into materials.
  const emissiveFill = (snapshot.materials ?? [])
    .filter((material) => (material.emissiveIntensity ?? 0) > 0.1 && material.practical !== true && material.lightSource !== true)
    .map((material) => material.node ?? material.name ?? "unnamed");
  if (emissiveFill.length > 0) {
    fail("emissive-fill", `non-practical materials with emissiveIntensity > 0.1: ${emissiveFill.join(", ")}`, emissiveFill);
  }

  // Draw budget (when the caller supplies the tier's ceiling).
  if (options.drawCallsBudget !== undefined && snapshot.drawCalls > options.drawCallsBudget) {
    fail("draws-over-tier-budget", `drawCalls ${snapshot.drawCalls} exceeds the tier budget ${options.drawCallsBudget}`);
  }

  return violations;
}

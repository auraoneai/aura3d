/**
 * C-35 — art direction and game acceptance schema (CONTRACTS.md). Provider: PRD 14.
 * Moves to `packages/game/src/art/contracts.ts` when PRD 09 creates packages/game;
 * `@aura3d/game/art` re-exports this file.
 */

import type { AuraQualityTier } from "@aura3d/rendering/contracts";

/**
 * The game genres the art-direction and acceptance tooling knows. A direction's genre selects genre-specific audit
 * rules (for example how many shadowed lights a stealth game may mount).
 */
export type GameGenre = "fighting" | "falling-blocks" | "platformer" | "racing" | "golf-physics" | "lander" | "twin-stick" | "orbital-puzzle" | "vehicle-delivery" | "rhythm-runner" | "mech-fighting" | "pinball" | "basketball" | "stealth" | "underwater-salvage" | "flight" | "billiards" | "arena-shooter" | "maze-arcade";
/**
 * The rebuild-scope label a game entry carries in the quality tooling's game list: `"S-presentation"`, `"S-world"` or
 * `"F"`. Nothing in the engine or game kit branches on it.
 */
export type RebuildTier = "S-presentation" | "S-world" | "F";
/**
 * The scores a game must reach to pass review, on the review rubric's 0 to 10 scale: an overall minimum, a floor for
 * every visual category, higher floors for the game's `critical` categories (keyed by category name), and minimums for
 * sound, controls, game feel, loading and (optionally) physics feel.
 */
export interface GameAcceptance { readonly minOverall: 7; readonly minVisualCategory: 5; readonly critical: Readonly<Record<string, number>>; readonly minNonVisual: { readonly sound_audio: 6; readonly controls: 7; readonly game_feel: 6.5; readonly loading_transitions: 6; readonly physics_feel?: 6 }; }
/**
 * A game's performance budgets: megabytes transferred before it is playable, gzipped route JavaScript in kilobytes,
 * draw calls per quality tier, and game-logic CPU time per frame in milliseconds.
 */
export interface GameBudgets { readonly transferToPlayableMB: number; readonly routeJsGzipKB: number; readonly drawCalls: Readonly<Record<AuraQualityTier, number>>; readonly gameLogicCpuMs: number; }
/**
 * The acceptance fields of one game in the quality tooling's game list: its wave number (0 to 4) and rebuild tier, a
 * reference to its art direction, conditions that must hold for named screenshots (`expr` is evaluated by
 * `evaluateRequiredCondition` within `deadlineMs`), the limits of its blank-canvas check, and its acceptance scores
 * and budgets.
 */
export interface GameEntryV2 { readonly wave: 0 | 1 | 2 | 3 | 4; readonly rebuildTier: RebuildTier; readonly artDirection: string; readonly requiredConditions: readonly { readonly shot: string; readonly expr: string; readonly deadlineMs: number }[]; readonly canvasBlankCheck: { readonly maxDarkFraction: number /* <= 0.97 */; readonly minDistinctColors: number; readonly reason?: string }; readonly acceptance: GameAcceptance; readonly budgets: GameBudgets; }
/**
 * A game's review status as recorded in its `route-health.json`: `unreviewed`, `in-rebuild`, `rejected`, `accepted` or
 * `withdrawn`, with the scorecard path, the acceptance time and the reviewers once accepted.
 */
export interface RouteHealthQualityGate { readonly status: "unreviewed" | "in-rebuild" | "rejected" | "accepted" | "withdrawn"; readonly scorecard?: string; readonly acceptedAt?: string; readonly acceptedBy?: readonly string[]; }
// GameArtDirection, defineArtDirection, ArtDirectionSnapshot and the real auditArtDirection live in @aura3d/engine/game/art.

export interface ArtDirectionViolation { readonly rule: string; readonly message: string; readonly nodes?: readonly string[]; }
/**
 * Root C-35 contract slot, kept for source compatibility. The art-direction audit lives in
 * `@aura3d/engine/game/art`, which consumes these engine contracts, so the root cannot import it without a
 * dependency cycle. Rather than return a result that is not an audit, this throws an `AuraGameMigrationError`
 * (`code: "AUDIT_ART_DIRECTION_ROOT_MOVED"`, `version: 1`) before reading its arguments.
 *
 * @deprecated Import `auditArtDirection` (with `snapshotForAudit`) from `@aura3d/engine/game/art`.
 */
export function auditArtDirection(_direction: unknown, _snapshot: unknown): readonly (ArtDirectionViolation | "PENDING")[] {
  const error = new Error(
    "AUDIT_ART_DIRECTION_ROOT_MOVED_V1: The root auditArtDirection contract does not audit scenes. " +
      "Import { auditArtDirection, snapshotForAudit } from '@aura3d/engine/game/art'."
  ) as Error & { code: string; version: number };
  error.name = "AuraGameMigrationError";
  error.code = "AUDIT_ART_DIRECTION_ROOT_MOVED";
  error.version = 1;
  throw error;
}

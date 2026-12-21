/**
 * animation-episode-validator.ts — the scene-coherence gate.
 *
 * Proves a generated/edited EpisodeDocument is VALID + COHERENT before it is rendered or
 * shipped: characters + props stay on the walkable set, cameras frame near the action,
 * every scheduled clip exists on the asset, every shot is covered, plus the structural
 * checks from `validateEpisodeDocumentShape`.
 *
 * HONEST CAVEAT (design doc): this proves a scene is *valid/coherent*, NOT that it is
 * *well-directed or watchable*. "Good" needs the human-review rubric — automation can
 * only keep a scene from being broken, not make it good.
 */

import { validateExplainer3DBeats } from "./explainer3d/validate";
import { resolveTimeline } from "./timing";
import {
  EXPLAINER_OVERLAY_KINDS,
  validateEpisodeDocumentShape,
  type CosmicStagePreset,
  type DemAutoBiome,
  type DioramaArchetype,
  type DynamicPlanetPreset,
  type EditorialCompositionId,
  type EpisodeDocument,
  type SetLookPostPassId,
  type SetRenderHost,
  type SetTemplate641Id,
  type ContactMaterial,
  type ShotCameraRailSpec,
  type Vec3
} from "./episode-document";

export interface EpisodeDocumentValidation {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export interface ValidateOptions {
  /** GLB clip lists per character, so scheduled clips can be checked to exist. */
  readonly availableClipsByCharacter?: Record<string, readonly string[]>;
}

const VALID_SET_TEMPLATE_641_IDS = new Set<SetTemplate641Id>([
  "studio",
  "garage",
  "office",
  "kitchen",
  "moon-garden",
  "space-station",
  "meadow",
  "cosmic-stage",
  "history-diorama",
  "broadcast-desk"
]);

const VALID_COSMIC_PRESETS = new Set<CosmicStagePreset>([
  "earth-saturn-rings",
  "kerr-black-hole",
  "mars-orbit",
  "nebula-deep"
]);

const VALID_DIORAMA_ARCHETYPES = new Set<DioramaArchetype>([
  "tactical-map",
  "artifact-pedestal",
  "architectural-relief",
  "naval-coast",
  "timeline-zoom"
]);

const VALID_POST_PASS_IDS = new Set<SetLookPostPassId>([
  "none",
  "kodak-2383",
  "tungsten-500t",
  "edinburgh-35mm",
  "engraving-hatch",
  "painted-valley",
  "oil-paint",
  "watercolour",
  "moebius-ink"
]);

const VALID_COMPOSITIONS = new Set<EditorialCompositionId>([
  "EpisodeCut",
  "ShortsVertical",
  "DocMaster16x9",
  "Demo30",
  "Trailer15",
  "Hero3D12",
  "Data15",
  "Portrait12",
  "Voice20"
]);

const VALID_OVERLAY_KINDS = new Set<string>([
  "title",
  "chapter",
  "lower-third",
  "date-stamp",
  "callout",
  "metric",
  "end-card",
  ...EXPLAINER_OVERLAY_KINDS
]);

const VALID_CUTAWAY_LAYOUTS = new Set(["pip", "split", "full-frame"]);
const VALID_TRANSITIONS = new Set(["cut", "fade", "onetake-carry"]);
const VALID_RAIL_EASES = new Set([
  "linear", "smoothstep", "ease-in-out",
  // Named eases (engine `timeline.ease`, P3-WP-5).
  "power1.in", "power1.out", "power1.inOut", "power2.in", "power2.out", "power2.inOut",
  "power3.in", "power3.out", "power3.inOut", "power4.in", "power4.out", "power4.inOut",
  "back.out", "back.inOut", "elastic.out", "expo.out", "expo.inOut", "sine.inOut"
]);
const RAIL_STEPS_RE = /^steps\(\s*([1-9]\d*)\s*\)$/;
const RAIL_BEZIER_RE = /^cubic-bezier\(\s*([-\d.e+]+)\s*,\s*([-\d.e+]+)\s*,\s*([-\d.e+]+)\s*,\s*([-\d.e+]+)\s*\)$/i;

function isValidRailEase(ease: string): boolean {
  if (VALID_RAIL_EASES.has(ease) || RAIL_STEPS_RE.test(ease)) return true;
  const m = RAIL_BEZIER_RE.exec(ease);
  if (!m) return false;
  const [x1, y1, x2, y2] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  return [x1, y1, x2, y2].every(Number.isFinite) && x1 >= 0 && x1 <= 1 && x2 >= 0 && x2 <= 1;
}
const VALID_EDITORIAL_TRANSITIONS = new Set<string>([
  "onetake-carry", "cut", "cross-dissolve",
  "flash", "whip-pan", "paper-tear", "ink-wipe", "glitch", "iris", "push-slide"
]);
const VALID_RENDER_HOSTS = new Set<SetRenderHost>(["auto", "aura-app", "low-level"]);
const VALID_DEM_BIOMES = new Set<DemAutoBiome>(["temperate", "alpine", "desert", "volcanic", "mars", "lunar"]);
const VALID_PLANET_PRESETS = new Set<DynamicPlanetPreset>(["earth", "mars", "saturn", "titan", "exoplanet"]);

const VALID_CONTACT_MATERIALS = new Set<ContactMaterial>([
  "wood",
  "metal",
  "glass",
  "cloth",
  "paper",
  "skin",
  "stone",
  "water",
  "snow",
  "grass"
]);

/**
 * `blocking[].shots[].contacts` checks: unique ids, a non-empty effector, a finite window with
 * 0 ≤ start < end ≤ duration, targets that name a real prop / character (not the contact's own
 * character), and a known material.
 */
export function validateContactSpecs(doc: EpisodeDocument): string[] {
  const errors: string[] = [];
  const charIds = new Set(doc.assets.characters.map((c) => c.id));
  const propIds = new Set(doc.assets.props.map((p) => p.id));
  const seen = new Set<string>();
  for (const b of doc.blocking) {
    for (const s of b.shots) {
      for (const c of s.contacts ?? []) {
        const label = `contact "${c.id}" (${b.characterId} in ${s.shotId})`;
        if (!c.id || !c.id.trim()) errors.push(`${b.characterId} in ${s.shotId}: contact is missing id`);
        else if (seen.has(c.id)) errors.push(`duplicate contact id "${c.id}"`);
        else seen.add(c.id);
        if (typeof c.effector !== "string" || !c.effector.trim()) errors.push(`${label} must name an effector`);
        const w = c.window;
        if (!Array.isArray(w) || w.length !== 2 || !Number.isFinite(w[0]) || !Number.isFinite(w[1])) {
          errors.push(`${label} window must be [start, end] seconds`);
        } else if (!(w[0] >= 0 && w[0] < w[1] && w[1] <= doc.duration + 1e-6)) {
          errors.push(`${label} window [${w[0]}, ${w[1]}] must satisfy 0 <= start < end <= duration (${doc.duration}s)`);
        }
        const t = c.target as { kind?: unknown; propId?: unknown; characterId?: unknown; bone?: unknown } | undefined;
        if (!t || (t.kind !== "ground" && t.kind !== "prop" && t.kind !== "character")) {
          errors.push(`${label} target.kind must be "ground", "prop" or "character"`);
        } else if (t.kind === "prop" && (typeof t.propId !== "string" || !propIds.has(t.propId))) {
          errors.push(`${label} targets unknown prop "${String(t.propId)}"`);
        } else if (t.kind === "character") {
          if (typeof t.characterId !== "string" || !charIds.has(t.characterId)) {
            errors.push(`${label} targets unknown character "${String(t.characterId)}"`);
          } else if (t.characterId === b.characterId) {
            errors.push(`${label} targets its own character; self-contact is not a supported target`);
          }
          if (typeof t.bone !== "string" || !t.bone.trim()) errors.push(`${label} character target must name a bone`);
        }
        if (c.material !== undefined && !VALID_CONTACT_MATERIALS.has(c.material)) {
          errors.push(`${label} has invalid material "${String(c.material)}"`);
        }
        if (c.wet !== undefined && typeof c.wet !== "boolean") errors.push(`${label} wet must be a boolean`);
      }
    }
  }
  return errors;
}

function isFiniteVec3(v: Vec3 | undefined): boolean {
  return Boolean(v && v.length === 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]));
}

function validateCameraRail(label: string, rail: ShotCameraRailSpec, errors: string[]): void {
  if (!isFiniteVec3(rail.from)) errors.push(`${label}.from must be a finite Vec3`);
  if (!isFiniteVec3(rail.to)) errors.push(`${label}.to must be a finite Vec3`);
  if (rail.lookAtFrom !== undefined && !isFiniteVec3(rail.lookAtFrom)) errors.push(`${label}.lookAtFrom must be a finite Vec3`);
  if (rail.lookAtTo !== undefined && !isFiniteVec3(rail.lookAtTo)) errors.push(`${label}.lookAtTo must be a finite Vec3`);
  if (rail.fovFrom !== undefined && (!Number.isFinite(rail.fovFrom) || rail.fovFrom <= 10 || rail.fovFrom >= 140)) {
    errors.push(`${label}.fovFrom must be in (10, 140)`);
  }
  if (rail.fovTo !== undefined && (!Number.isFinite(rail.fovTo) || rail.fovTo <= 10 || rail.fovTo >= 140)) {
    errors.push(`${label}.fovTo must be in (10, 140)`);
  }
  if (rail.ease !== undefined && !isValidRailEase(rail.ease)) {
    errors.push(`${label}.ease "${String(rail.ease)}" is invalid`);
  }
}

export function validateEpisodeDocument(input: EpisodeDocument, opts: ValidateOptions = {}): EpisodeDocumentValidation {
  // Relative timing (P3-WP-4): coherence checks run on resolved times; shape surfaces resolver errors.
  const doc = resolveTimeline(input).doc;
  const shape = validateEpisodeDocumentShape(doc);
  // Per-kind 3D explainer parameter checks (the same ones the stage host enforces at mount),
  // so `scene validate` rejects a beat before a real-GPU render does.
  const errors: string[] = [...shape.errors, ...validateExplainer3DBeats(doc.explainer3d ?? [])];
  const warnings: string[] = [];

  // 0. An empty cast is a valid skeleton (fresh prompt-built scene) — warn so the agent knows
  //    to resolve real characters with `animation-scene cast add`, but don't break the scene.
  if (doc.assets.characters.length === 0) {
    warnings.push("no characters yet — add real cast with `animation-scene cast add --id <id> --query \"<look>\"`");
  }

  const bounds = doc.walkableBounds;
  const margin = 0.6;
  const inBounds = (p: Vec3): boolean =>
    !bounds ||
    (p[0] >= bounds.min[0] - margin &&
      p[0] <= bounds.max[0] + margin &&
      p[2] >= bounds.min[2] - margin &&
      p[2] <= bounds.max[2] + margin);

  // 1. Blocking stays on the walkable set (hard error — a character off the set is broken).
  for (const b of doc.blocking) {
    for (const s of b.shots) {
      for (const w of s.waypoints) {
        if (!inBounds(w.position)) {
          errors.push(`${b.characterId} blocking in ${s.shotId} leaves the walkable set at [${w.position.map((n) => n.toFixed(2)).join(",")}]`);
        }
      }
    }
  }

  // 2. Props on the walkable set (warning — off-set props are ugly, not fatal).
  for (const d of doc.setDressing) {
    if (!inBounds(d.position)) warnings.push(`prop ${d.propId} placed off the walkable set`);
  }

  // 3. Camera frames near the action + validate optional cameraRail / cameraPortrait / transitionIn.
  for (const shot of doc.shots) {
    if (!inBounds([shot.cameraSubject[0], 0, shot.cameraSubject[2]])) {
      warnings.push(`shot ${shot.shotId} camera subject is far from the walkable set`);
    }
    if (shot.cameraRail) {
      validateCameraRail(`shot ${shot.shotId} cameraRail`, shot.cameraRail, errors);
    }
    if (shot.cameraPortrait) {
      const cp = shot.cameraPortrait;
      if (cp.cameraSubject !== undefined && !isFiniteVec3(cp.cameraSubject)) {
        errors.push(`shot ${shot.shotId} cameraPortrait.cameraSubject must be a finite Vec3`);
      }
      if (cp.fov !== undefined && (!Number.isFinite(cp.fov) || cp.fov <= 10 || cp.fov >= 140)) {
        errors.push(`shot ${shot.shotId} cameraPortrait.fov must be in (10, 140)`);
      }
      if (cp.rail) {
        validateCameraRail(`shot ${shot.shotId} cameraPortrait.rail`, cp.rail, errors);
      }
    }
    if (shot.transitionIn !== undefined && !VALID_TRANSITIONS.has(shot.transitionIn)) {
      errors.push(`shot ${shot.shotId} has invalid transitionIn "${String(shot.transitionIn)}"`);
    }
  }

  // 4. Every scheduled clip exists on the asset (fuzzy match; warn + note fallback).
  if (opts.availableClipsByCharacter) {
    for (const b of doc.blocking) {
      const clips = opts.availableClipsByCharacter[b.characterId];
      if (!clips || clips.length === 0) continue;
      for (const s of b.shots) {
        const want = s.clip.toLowerCase();
        const has = clips.some((c) => {
          const lc = c.toLowerCase();
          return lc === want || lc.includes(want) || want.includes(lc);
        });
        if (!has) warnings.push(`${b.characterId} clip "${s.clip}" in ${s.shotId} not found; falls back to "${clips[0]}"`);
      }
    }
  }

  // 5. Every character has blocking for every shot.
  for (const c of doc.assets.characters) {
    const cb = doc.blocking.find((b) => b.characterId === c.id);
    for (const shot of doc.shots) {
      if (!cb?.shots.find((s) => s.shotId === shot.shotId)) {
        warnings.push(`${c.id} has no blocking for ${shot.shotId} (will hold a fallback mark)`);
      }
    }
  }

  // 6. Validate optional 6.4.1 set enhancement spec.
  const enh = doc.set.enhancement641;
  if (enh) {
    if (!VALID_SET_TEMPLATE_641_IDS.has(enh.templateId)) {
      errors.push(`set.enhancement641.templateId "${String(enh.templateId)}" is not a supported 6.4.1 set template`);
    }
    if (enh.cosmicPreset !== undefined && !VALID_COSMIC_PRESETS.has(enh.cosmicPreset)) {
      errors.push(`set.enhancement641.cosmicPreset "${String(enh.cosmicPreset)}" is invalid`);
    }
    if (enh.dioramaArchetype !== undefined && !VALID_DIORAMA_ARCHETYPES.has(enh.dioramaArchetype)) {
      errors.push(`set.enhancement641.dioramaArchetype "${String(enh.dioramaArchetype)}" is invalid`);
    }
    if (enh.lookPostPass !== undefined && !VALID_POST_PASS_IDS.has(enh.lookPostPass)) {
      errors.push(`set.enhancement641.lookPostPass "${String(enh.lookPostPass)}" is invalid`);
    }
    if (enh.renderHost !== undefined && !VALID_RENDER_HOSTS.has(enh.renderHost)) {
      errors.push(`set.enhancement641.renderHost "${String(enh.renderHost)}" must be "auto", "aura-app", or "low-level"`);
    }
    if (enh.seed !== undefined && !Number.isFinite(enh.seed)) {
      errors.push("set.enhancement641.seed must be a finite number");
    }
    if (enh.dynamicInputs) {
      const dyn = enh.dynamicInputs;
      if (dyn.demTile) {
        if (!dyn.demTile.source || !dyn.demTile.source.trim()) {
          errors.push("set.enhancement641.dynamicInputs.demTile.source must be a non-empty string");
        }
        if (dyn.demTile.boundsMeters !== undefined) {
          const [w, h] = dyn.demTile.boundsMeters;
          if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
            errors.push("set.enhancement641.dynamicInputs.demTile.boundsMeters must be two positive finite numbers");
          }
        }
        if (
          dyn.demTile.verticalExaggeration !== undefined &&
          (!Number.isFinite(dyn.demTile.verticalExaggeration) || dyn.demTile.verticalExaggeration <= 0)
        ) {
          errors.push("set.enhancement641.dynamicInputs.demTile.verticalExaggeration must be a positive finite number");
        }
        if (dyn.demTile.autoBiome !== undefined && !VALID_DEM_BIOMES.has(dyn.demTile.autoBiome)) {
          errors.push(`set.enhancement641.dynamicInputs.demTile.autoBiome "${String(dyn.demTile.autoBiome)}" is invalid`);
        }
      }
      if (dyn.osmCity) {
        if (!dyn.osmCity.source || !dyn.osmCity.source.trim()) {
          errors.push("set.enhancement641.dynamicInputs.osmCity.source must be a non-empty string");
        }
        if (
          dyn.osmCity.buildingHeightScale !== undefined &&
          (!Number.isFinite(dyn.osmCity.buildingHeightScale) || dyn.osmCity.buildingHeightScale <= 0)
        ) {
          errors.push("set.enhancement641.dynamicInputs.osmCity.buildingHeightScale must be a positive finite number");
        }
      }
      if (dyn.planetParams) {
        if (dyn.planetParams.preset !== undefined && !VALID_PLANET_PRESETS.has(dyn.planetParams.preset)) {
          errors.push(`set.enhancement641.dynamicInputs.planetParams.preset "${String(dyn.planetParams.preset)}" is invalid`);
        }
        if (
          dyn.planetParams.cloudCoverage !== undefined &&
          (!Number.isFinite(dyn.planetParams.cloudCoverage) || dyn.planetParams.cloudCoverage < 0 || dyn.planetParams.cloudCoverage > 1)
        ) {
          errors.push("set.enhancement641.dynamicInputs.planetParams.cloudCoverage must be in [0, 1]");
        }
        if (
          dyn.planetParams.axialTiltDeg !== undefined &&
          (!Number.isFinite(dyn.planetParams.axialTiltDeg) || Math.abs(dyn.planetParams.axialTiltDeg) > 180)
        ) {
          errors.push("set.enhancement641.dynamicInputs.planetParams.axialTiltDeg must be in [-180, 180]");
        }
      }
      if (dyn.blackHoleParams) {
        if (
          dyn.blackHoleParams.spin !== undefined &&
          (!Number.isFinite(dyn.blackHoleParams.spin) || Math.abs(dyn.blackHoleParams.spin) > 1)
        ) {
          errors.push("set.enhancement641.dynamicInputs.blackHoleParams.spin must be in [-1, 1]");
        }
        if (
          dyn.blackHoleParams.inclinationDeg !== undefined &&
          (!Number.isFinite(dyn.blackHoleParams.inclinationDeg) || Math.abs(dyn.blackHoleParams.inclinationDeg) > 180)
        ) {
          errors.push("set.enhancement641.dynamicInputs.blackHoleParams.inclinationDeg must be in [-180, 180]");
        }
        if (
          dyn.blackHoleParams.diskTempK !== undefined &&
          (!Number.isFinite(dyn.blackHoleParams.diskTempK) || dyn.blackHoleParams.diskTempK <= 0)
        ) {
          errors.push("set.enhancement641.dynamicInputs.blackHoleParams.diskTempK must be a positive finite number");
        }
      }
      if (dyn.heroAssets) {
        const assetIds = new Set<string>();
        for (const hero of dyn.heroAssets) {
          if (!hero.id || !hero.id.trim()) errors.push("set.enhancement641.dynamicInputs.heroAssets entry missing id");
          else if (assetIds.has(hero.id)) errors.push(`duplicate dynamicInputs.heroAssets id "${hero.id}"`);
          assetIds.add(hero.id);
          if (!hero.url || !hero.url.trim()) errors.push(`dynamicInputs.heroAssets "${hero.id}" must specify url`);
          if (hero.position !== undefined && !isFiniteVec3(hero.position)) {
            errors.push(`dynamicInputs.heroAssets "${hero.id}" position must be a finite Vec3`);
          }
          if (hero.scale !== undefined && (!Number.isFinite(hero.scale) || hero.scale <= 0)) {
            errors.push(`dynamicInputs.heroAssets "${hero.id}" scale must be a positive finite number`);
          }
        }
      }
    }
  }

  // 7. Validate optional word-level dialogue timestamps.
  if (doc.dialogue) {
    for (const line of doc.dialogue.lines) {
      if (!line.words) continue;
      for (let i = 0; i < line.words.length; i += 1) {
        const w = line.words[i]!;
        if (!w.word || !w.word.trim()) {
          errors.push(`dialogue ${line.lineId} words[${i}] must have non-empty word text`);
        }
        if (!Number.isFinite(w.startTime) || !Number.isFinite(w.endTime) || w.endTime < w.startTime) {
          errors.push(`dialogue ${line.lineId} words[${i}] has invalid timing [${w.startTime}, ${w.endTime}]`);
        }
      }
    }
  }

  // 8. Validate optional Remotion editorial spec (overlays, archival cutaways, thumbnail).
  const ed = doc.editorial;
  if (ed) {
    if (!VALID_COMPOSITIONS.has(ed.composition)) {
      errors.push(`editorial.composition "${String(ed.composition)}" is not a supported Remotion composition`);
    }
    if (ed.fps !== 24 && ed.fps !== 30 && ed.fps !== 60) {
      errors.push(`editorial.fps must be 24, 30, or 60 (got ${String(ed.fps)})`);
    }
    if (!Array.isArray(ed.aspectRatios) || ed.aspectRatios.length === 0) {
      errors.push("editorial.aspectRatios must contain at least one aspect ratio (16:9 or 9:16)");
    } else {
      for (const ratio of ed.aspectRatios) {
        if (ratio !== "16:9" && ratio !== "9:16") {
          errors.push(`editorial.aspectRatios contains unsupported ratio "${String(ratio)}"`);
        }
      }
    }
    if (ed.transitionStyle !== undefined && !VALID_EDITORIAL_TRANSITIONS.has(ed.transitionStyle)) {
      errors.push(`editorial.transitionStyle "${String(ed.transitionStyle)}" is invalid`);
    }
    const overlayIds = new Set<string>();
    for (const ov of ed.overlays) {
      if (!ov.id || !ov.id.trim()) errors.push("editorial overlay is missing id");
      else if (overlayIds.has(ov.id)) errors.push(`duplicate editorial overlay id "${ov.id}"`);
      overlayIds.add(ov.id);
      if (!ov.headline || !ov.headline.trim()) errors.push(`editorial overlay "${ov.id}" must have a non-empty headline`);
      if (!VALID_OVERLAY_KINDS.has(ov.kind)) errors.push(`editorial overlay "${ov.id}" has invalid kind "${String(ov.kind)}"`);
      if (!Number.isFinite(ov.startSec) || !Number.isFinite(ov.endSec) || ov.startSec < 0 || ov.endSec <= ov.startSec) {
        errors.push(`editorial overlay "${ov.id}" must satisfy 0 <= startSec < endSec (got ${ov.startSec}..${ov.endSec})`);
      } else if (ov.endSec > doc.duration + 0.5) {
        warnings.push(`editorial overlay "${ov.id}" ends at ${ov.endSec}s past episode duration ${doc.duration}s`);
      }
    }
    if (ed.cutaways) {
      const cutawayIds = new Set<string>();
      for (const cw of ed.cutaways) {
        if (!cw.id || !cw.id.trim()) errors.push("editorial cutaway is missing id");
        else if (cutawayIds.has(cw.id)) errors.push(`duplicate editorial cutaway id "${cw.id}"`);
        cutawayIds.add(cw.id);
        if (!cw.imagePath || !cw.imagePath.trim()) errors.push(`editorial cutaway "${cw.id}" must specify imagePath`);
        if (!VALID_CUTAWAY_LAYOUTS.has(cw.layout)) {
          errors.push(`editorial cutaway "${cw.id}" has invalid layout "${String(cw.layout)}"`);
        }
        if (!Number.isFinite(cw.startSec) || !Number.isFinite(cw.endSec) || cw.startSec < 0 || cw.endSec <= cw.startSec) {
          errors.push(`editorial cutaway "${cw.id}" must satisfy 0 <= startSec < endSec (got ${cw.startSec}..${cw.endSec})`);
        } else if (cw.endSec > doc.duration + 0.5) {
          warnings.push(`editorial cutaway "${cw.id}" ends at ${cw.endSec}s past episode duration ${doc.duration}s`);
        }
      }
    }
    if (ed.thumbnail) {
      if (!ed.thumbnail.title || !ed.thumbnail.title.trim()) {
        errors.push("editorial.thumbnail.title must be non-empty");
      }
      if (ed.thumbnail.atSec !== undefined) {
        if (!Number.isFinite(ed.thumbnail.atSec) || ed.thumbnail.atSec < 0) {
          errors.push("editorial.thumbnail.atSec must be a finite non-negative number");
        } else if (ed.thumbnail.atSec > doc.duration) {
          warnings.push(`editorial.thumbnail.atSec (${ed.thumbnail.atSec}s) exceeds episode duration (${doc.duration}s)`);
        }
      }
    }
    if (ed.aspectRatios.includes("9:16") && doc.shots.length > 0 && !doc.shots.some((s) => Boolean(s.cameraPortrait))) {
      warnings.push("9:16 editorial aspect requested without per-shot cameraPortrait specs; vertical renders will auto-frame");
    }
  }

  // 9. Validate optional broadcast audio master spec.
  const audio = doc.audioMaster;
  if (audio) {
    if (audio.voiceProvider !== "elevenlabs" && audio.voiceProvider !== "cartesia") {
      errors.push(`audioMaster.voiceProvider "${String(audio.voiceProvider)}" must be "elevenlabs" or "cartesia"`);
    }
    if (!audio.voiceId || !audio.voiceId.trim()) {
      errors.push("audioMaster.voiceId must be a non-empty string");
    }
    if (audio.targetLufs !== undefined && (!Number.isFinite(audio.targetLufs) || audio.targetLufs < -30 || audio.targetLufs > -6)) {
      errors.push(`audioMaster.targetLufs (${audio.targetLufs}) must be in [-30, -6]`);
    }
    if (audio.truePeakDbtp !== undefined && (!Number.isFinite(audio.truePeakDbtp) || audio.truePeakDbtp < -6 || audio.truePeakDbtp > 0)) {
      errors.push(`audioMaster.truePeakDbtp (${audio.truePeakDbtp}) must be in [-6, 0]`);
    }
    if (audio.duckAttackMs !== undefined && (!Number.isFinite(audio.duckAttackMs) || audio.duckAttackMs < 0)) {
      errors.push("audioMaster.duckAttackMs must be a finite non-negative number");
    }
    if (audio.duckReleaseMs !== undefined && (!Number.isFinite(audio.duckReleaseMs) || audio.duckReleaseMs < 0)) {
      errors.push("audioMaster.duckReleaseMs must be a finite non-negative number");
    }
  }

  // 9b. Declared contacts (Part II §II.2.3): window inside the episode, known character/prop targets.
  errors.push(...validateContactSpecs(doc));

  // 10. Validate optional YouTube release metadata.
  const yt = doc.youtube;
  if (yt) {
    if (yt.format !== "short" && yt.format !== "long-form") {
      errors.push(`youtube.format "${String(yt.format)}" must be "short" or "long-form"`);
    }
    if (!yt.title || !yt.title.trim()) {
      errors.push("youtube.title must be non-empty");
    } else if (yt.title.length > 100) {
      warnings.push(`youtube.title is ${yt.title.length} chars (YouTube limit is 100)`);
    }
    if (typeof yt.description !== "string") {
      errors.push("youtube.description must be a string");
    }
    if (!Array.isArray(yt.tags)) {
      errors.push("youtube.tags must be an array of strings");
    }
    if (yt.privacyStatus !== undefined && yt.privacyStatus !== "unlisted" && yt.privacyStatus !== "private" && yt.privacyStatus !== "public") {
      errors.push(`youtube.privacyStatus "${String(yt.privacyStatus)}" must be unlisted, private, or public`);
    }
    if (yt.publishAt !== undefined && Number.isNaN(Date.parse(yt.publishAt))) {
      errors.push(`youtube.publishAt "${yt.publishAt}" is not a valid ISO-8601 timestamp`);
    }
    if (yt.format === "short" && doc.duration > 60) {
      warnings.push(`youtube.format is "short" but duration is ${doc.duration}s (> 60s target pacing)`);
    }
  }

  // 11. Non-breaking anti-inauthentic-content shot-variety diagnostics (warnings only).
  if (doc.duration >= 15 && doc.shots.length < 3) {
    warnings.push(
      `shot variety: ${doc.duration}s episode has only ${doc.shots.length} shot(s) — add camera cuts or rails to avoid static repetition`
    );
  }
  if (doc.shots.length >= 3) {
    const distinctPresets = new Set(doc.shots.map((s) => s.presetId));
    const distinctSubjects = new Set(
      doc.shots.map((s) => `${s.cameraSubject[0].toFixed(2)},${s.cameraSubject[1].toFixed(2)},${s.cameraSubject[2].toFixed(2)}`)
    );
    const hasAnyRail = doc.shots.some((s) => Boolean(s.cameraRail || s.cameraPortrait?.rail));
    if (distinctPresets.size === 1 && distinctSubjects.size === 1 && !hasAnyRail) {
      warnings.push(
        "shot variety: all shots share identical camera preset and subject with no cameraRail motion"
      );
    }
  }
  if (doc.duration >= 20) {
    const longestStatic = doc.shots.find((s) => !s.cameraRail && s.endTime - s.startTime > doc.duration * 0.65);
    if (longestStatic) {
      warnings.push(
        `shot variety: static shot "${longestStatic.shotId}" spans ${(longestStatic.endTime - longestStatic.startTime).toFixed(1)}s (>65% of episode) without a cameraRail`
      );
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

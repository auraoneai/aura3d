/**
 * look-control.ts — ExplainerMotion Part II LR-WP-3: matched control takes.
 *
 * A control take renders the same document with the look recipe's `control.overrides` applied and
 * everything else locked: seed, camera rails, lens, lights, blocking, dressing and duration. The
 * comparison then answers "what does the look add, and does it survive motion?".
 *
 * `applyControlOverrides(doc, recipe)` is pure. It maps each override onto the document fields the
 * animation-studio hosts actually read:
 *  - `lookPostPass`            → `set.enhancement641.lookPostPass`
 *  - `filmStock: null`         → `lookPostPass: "none"` when the mounted pass is a film-stock pass
 *  - `npr: null`               → `lookPostPass: "none"` when the mounted pass is an NPR/painterly pass
 *  - `materialFamily {a: b}`   → every set piece with family `a` becomes `b`, plus
 *                                `set.enhancement641.materialFamilyRemap` for the 6.4.1 set builder
 *  - `shadows: null`           → `set.realShadows: false` and `set.enhancement641.vsmShadows: false`
 *  - `weather: null`           → `set.enhancement641.atmosphericVfx: false`
 *  - `motionBlur: null`        → render setting (no temporal subframes); see `controlRenderSettings`
 *  - `lookPreset`              → scene projects only (`aura.look.json`); the episode hosts mount no
 *                                `looks.preset`, so the override is reported, not silently ignored
 */
import type { EpisodeDocument, SetLookPostPassId, SetMaterialFamily, SetSpec } from "./episode-document.js";
import { STAGE_TEMPLATE_FAMILIES } from "./stage-materials.js";
import type { LookControlOverrides, LookRecipe } from "./style-pack.js";

/** Post passes that are `effects.filmStock` stocks (scene-director-runtime `resolveLookPostPassSpec`). */
export const FILM_STOCK_POST_PASSES: ReadonlySet<SetLookPostPassId> = new Set(["kodak-2383", "tungsten-500t", "edinburgh-35mm"]);
/** Post passes that are NPR / painterly passes (`looks.npr` / `looks.stylized`). */
export const NPR_POST_PASSES: ReadonlySet<SetLookPostPassId> = new Set(["engraving-hatch", "painted-valley", "oil-paint", "watercolour", "moebius-ink"]);

export interface ControlTakePlan {
  readonly doc: EpisodeDocument;
  /** Human-readable `path: before -> after` lines. */
  readonly changes: readonly string[];
  /** Overrides that had nothing to act on in this document, or act outside it. */
  readonly notes: readonly string[];
  /** Render-time settings the control take needs (render-live flags). */
  readonly render: ControlRenderSettings;
}

export interface ControlRenderSettings {
  /** True when the control removes motion blur: render-live must not sample temporal subframes. */
  readonly disableMotionBlur: boolean;
}

export class ControlInvariantError extends Error {
  constructor(readonly field: string) {
    super(`control take changed a locked field: ${field} (only the recipe's control.overrides may differ)`);
    this.name = "ControlInvariantError";
  }
}

/** Everything a control take must keep identical, as stable JSON per field. */
export function lockedControlFields(doc: EpisodeDocument): Record<string, string> {
  const set: SetSpec = doc.set;
  return {
    duration: JSON.stringify(doc.duration),
    seed: JSON.stringify(set.enhancement641?.seed ?? null),
    "camera rails": JSON.stringify(doc.shots.map((s) => ({
      shotId: s.shotId, presetId: s.presetId, startTime: s.startTime, endTime: s.endTime,
      cameraSubject: s.cameraSubject, cameraRail: s.cameraRail ?? null, cameraPortrait: s.cameraPortrait ?? null,
      transitionIn: s.transitionIn ?? null
    }))),
    lens: JSON.stringify(doc.shots.map((s) => [s.cameraRail?.fovFrom ?? null, s.cameraRail?.fovTo ?? null, s.cameraPortrait?.fov ?? null, s.cameraPortrait?.rail?.fovFrom ?? null, s.cameraPortrait?.rail?.fovTo ?? null])),
    lights: JSON.stringify({ lights: set.lights, studioLightingScale: set.studioLightingScale, environment: set.environment, clearColor: set.clearColor }),
    blocking: JSON.stringify(doc.blocking),
    dressing: JSON.stringify({ setDressing: doc.setDressing, pieces: set.pieces.map((p) => ({ ...p, materialFamily: undefined })) }),
    cast: JSON.stringify(doc.assets),
    "world state": JSON.stringify(doc.worldState),
    "set template": JSON.stringify(set.enhancement641?.templateId ?? null),
    explainer3d: JSON.stringify(doc.explainer3d ?? null),
    dialogue: JSON.stringify(doc.dialogue ?? null)
  };
}

/** Throw `ControlInvariantError` when any locked field differs between the take and its control. */
export function assertControlInvariants(before: EpisodeDocument, after: EpisodeDocument): void {
  const a = lockedControlFields(before);
  const b = lockedControlFields(after);
  for (const key of Object.keys(a)) if (a[key] !== b[key]) throw new ControlInvariantError(key);
}

/** Pure: plan the control take for `doc` under `recipe` (document + render settings + change log). */
export function planControlTake(doc: EpisodeDocument, recipe: Pick<LookRecipe, "id" | "control">): ControlTakePlan {
  const ov: LookControlOverrides = recipe.control.overrides;
  const changes: string[] = [];
  const notes: string[] = [];
  let set: SetSpec = doc.set;
  const setEnh = (patch: Record<string, unknown>, label: string): void => {
    if (!set.enhancement641) {
      notes.push(`${label}: the document has no set.enhancement641; nothing to change`);
      return;
    }
    const prev = set.enhancement641 as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) {
      if (JSON.stringify(prev[k]) !== JSON.stringify(v)) changes.push(`set.enhancement641.${k}: ${JSON.stringify(prev[k]) ?? "(unset)"} -> ${JSON.stringify(v)}`);
    }
    set = { ...set, enhancement641: { ...set.enhancement641, ...patch } };
  };
  const currentPass = (): SetLookPostPassId => set.enhancement641?.lookPostPass ?? "none";

  if (ov.lookPostPass !== undefined) setEnh({ lookPostPass: ov.lookPostPass }, "lookPostPass");
  if ("filmStock" in ov) {
    if (ov.filmStock !== null) notes.push(`filmStock ${JSON.stringify(ov.filmStock)}: episode hosts mount film stocks only through lookPostPass; swap is a scene-project override`);
    else if (FILM_STOCK_POST_PASSES.has(currentPass())) setEnh({ lookPostPass: "none" }, "filmStock");
    else notes.push(`filmStock: null: mounted pass "${currentPass()}" is not a film stock; nothing to remove`);
  }
  if ("npr" in ov) {
    if (ov.npr !== null) notes.push(`npr ${JSON.stringify(ov.npr)}: episode hosts mount NPR only through lookPostPass; swap is a scene-project override`);
    else if (NPR_POST_PASSES.has(currentPass())) setEnh({ lookPostPass: "none" }, "npr");
    else notes.push(`npr: null: mounted pass "${currentPass()}" is not an NPR pass; nothing to remove`);
  }
  if (ov.materialFamily) {
    for (const [from, to] of Object.entries(ov.materialFamily)) {
      if (!to) continue;
      let swapped = 0;
      const pieces = set.pieces.map((p) => {
        if (p.materialFamily !== from) return p;
        swapped += 1;
        return { ...p, materialFamily: to as SetMaterialFamily };
      });
      if (swapped > 0) changes.push(`set.pieces[*].materialFamily ${from} -> ${to} (${swapped} piece(s))`);
      set = { ...set, pieces };
      const stageFamilies = STAGE_TEMPLATE_FAMILIES[set.enhancement641?.templateId ?? ""];
      if (stageFamilies && swapped === 0 && !stageFamilies.includes(from as SetMaterialFamily)) {
        notes.push(`materialFamily ${from} -> ${to}: the ${set.enhancement641!.templateId} stage has no ${from} surface`);
      } else if (set.enhancement641) {
        const remap = { ...(set.enhancement641.materialFamilyRemap ?? {}), [from]: to } as Partial<Record<SetMaterialFamily, SetMaterialFamily>>;
        setEnh({ materialFamilyRemap: remap }, "materialFamily");
      } else if (swapped === 0) notes.push(`materialFamily ${from} -> ${to}: no set piece uses ${from}`);
    }
  }
  if ("shadows" in ov) {
    if (set.realShadows !== false) changes.push(`set.realShadows: ${JSON.stringify(set.realShadows) ?? "(unset)"} -> false`);
    set = { ...set, realShadows: false };
    if (set.enhancement641) setEnh({ vsmShadows: false }, "shadows");
  }
  if ("weather" in ov) {
    if (set.enhancement641) setEnh({ atmosphericVfx: false }, "weather");
    else notes.push("weather: null: the document has no set.enhancement641 weather to remove");
  }
  if ("lookPreset" in ov) {
    notes.push(`lookPreset ${JSON.stringify(ov.lookPreset)}: episode hosts mount no looks.preset; use \`aura3d look control\` on scene projects (aura.look.json)`);
  }
  const disableMotionBlur = "motionBlur" in ov;
  if (disableMotionBlur) changes.push("render: temporal shutter off (motionBlur removed)");

  const next: EpisodeDocument = { ...doc, set };
  assertControlInvariants(doc, next);
  return { doc: next, changes, notes, render: { disableMotionBlur } };
}

/**
 * Pure: the control document for `doc` under `recipe` — only `recipe.control.overrides` applied.
 * Throws `ControlInvariantError` if seed, camera rails, lens, lights, blocking or duration changed.
 */
export function applyControlOverrides(doc: EpisodeDocument, recipe: Pick<LookRecipe, "id" | "control">): EpisodeDocument {
  return planControlTake(doc, recipe).doc;
}

/** Judge prompt stored in `compare.json` (LR-WP-3 §3). */
export const CONTROL_JUDGE_PROMPT =
  "Two matched takes of the same shots: LOOK (the recipe applied) and CONTROL (the recipe's one defining mechanism removed; seed, camera, lens, lights, blocking and frames locked). What does the look add, and does it survive motion? Name the frames where the difference is clearest and any frame where the look breaks (swimming patterns, flicker, detached reflections, crawling shadow edges).";

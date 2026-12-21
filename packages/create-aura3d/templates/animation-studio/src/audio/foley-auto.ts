/**
 * foley-auto.ts — deterministic automatic Foley placement on the episode clock.
 *
 * Triggers: shot cuts (first shot skipped), chapter boundaries (`ShotSpec.chapterTitle`),
 * editorial overlay starts by kind, `explainer3d` beat starts, and existing (non-auto) punch
 * events. Collisions resolve by SFX priority (stamp > pop > whoosh > data_tick, full table
 * below); accepted events keep ≥ 0.25 s spacing and ≤ 1 event per 0.6 s on average inside any
 * 3 s window. Anticipatory SFX (riser, swell_reverse) are placed so the clip ENDS at the trigger
 * (risers land exactly on the chapter boundary).
 *
 * Returns only the new `source: "auto"` events; existing non-auto events are treated as
 * reserved slots (they win every collision) and are never modified.
 */
import type { EpisodeDocument, FoleySfxId, FoleyTrigger, SoundEvent } from "../episode-document.js";
import { ANTICIPATORY_SFX, SFX_DURATION_SEC } from "./foley-synth.js";
import { hashSeed } from "./prng.js";

export type FoleyMap = Partial<Record<FoleyTrigger, { readonly sfx: FoleySfxId; readonly gain: number }>>;

export const FOLEY_MIN_SPACING_SEC = 0.25;
/** Average density ceiling: 1 event per 0.6 s, enforced over any `FOLEY_DENSITY_WINDOW_SEC` window. */
export const FOLEY_DENSITY_SEC_PER_EVENT = 0.6;
export const FOLEY_DENSITY_WINDOW_SEC = 3;
export const FOLEY_MAX_EVENTS_PER_WINDOW = Math.floor(FOLEY_DENSITY_WINDOW_SEC / FOLEY_DENSITY_SEC_PER_EVENT);

export const DEFAULT_FOLEY_MAP: Readonly<Record<FoleyTrigger, { readonly sfx: FoleySfxId; readonly gain: number }>> = {
  "shot-cut": { sfx: "whoosh", gain: 0.3 },
  chapter: { sfx: "swell_reverse", gain: 0.24 },
  "overlay:title": { sfx: "swell_reverse", gain: 0.28 },
  "overlay:metric": { sfx: "pop", gain: 0.4 },
  "overlay:counter": { sfx: "data_tick", gain: 0.22 },
  "overlay:stamp": { sfx: "stamp", gain: 0.42 },
  "overlay:highlighter": { sfx: "marker", gain: 0.22 },
  "overlay:map-route": { sfx: "whoosh", gain: 0.26 },
  "overlay:map-pin": { sfx: "radar_ping", gain: 0.26 },
  "overlay:window-terminal": { sfx: "keystroke", gain: 0.3 },
  "overlay:bar-chart": { sfx: "pop", gain: 0.36 },
  "overlay:line-chart": { sfx: "data_tick", gain: 0.22 },
  "overlay:strike": { sfx: "marker", gain: 0.24 },
  "explainer3d:enter": { sfx: "impact_thud", gain: 0.4 },
  punch: { sfx: "sub_drop", gain: 0.42 }
};

/** Collision priority (higher wins). Binding order: stamp > pop > whoosh > data_tick. */
export const FOLEY_SFX_PRIORITY: Readonly<Record<FoleySfxId, number>> = {
  stamp: 100,
  impact_thud: 95,
  sub_drop: 90,
  pop: 80,
  riser: 75,
  swell_reverse: 74,
  chime: 70,
  whoosh: 60,
  shutter: 55,
  paper_flip: 50,
  glitch: 48,
  radar_ping: 45,
  marker: 40,
  click: 35,
  keystroke: 30,
  data_tick: 20,
  // Contact SFX are placed by `foley contact` (never by auto triggers); listed for completeness.
  footstep: 58,
  grip_take: 57,
  scuff: 36,
  cloth_brush: 34,
  grip_release: 33,
  toe_off: 25
};

/** Minimum spacing between two `source: "contact"` events (footsteps can land 80 ms apart). */
export const CONTACT_MIN_SPACING_SEC = 0.08;

/**
 * Merge contact events into `existing` under the `foley auto` spacing rules: a contact event keeps
 * ≥ {@link FOLEY_MIN_SPACING_SEC} from every non-contact event (non-contact events always win —
 * contact Foley augments, never replaces) and ≥ {@link CONTACT_MIN_SPACING_SEC} from other contact
 * events (earlier-listed / higher-gain wins). The density ceiling does not apply to contact events:
 * they are diegetic and tied to picture. Returns the accepted contact events and the dropped ones.
 */
export function mergeContactEvents(
  existing: readonly SoundEvent[],
  contact: readonly SoundEvent[]
): { readonly accepted: SoundEvent[]; readonly dropped: SoundEvent[] } {
  const fixed = existing.filter((e) => e.source !== "contact");
  const ranked = [...contact].sort((a, b) => (b.gain ?? 0) - (a.gain ?? 0) || a.t - b.t || a.id.localeCompare(b.id));
  const accepted: SoundEvent[] = [];
  const dropped: SoundEvent[] = [];
  const usedIds = new Set(fixed.map((e) => e.id));
  for (const ev of ranked) {
    const clash =
      usedIds.has(ev.id) ||
      fixed.some((f) => Math.abs(f.t - ev.t) < FOLEY_MIN_SPACING_SEC - 1e-9) ||
      accepted.some((a) => Math.abs(a.t - ev.t) < CONTACT_MIN_SPACING_SEC - 1e-9);
    if (clash) dropped.push(ev);
    else {
      accepted.push(ev);
      usedIds.add(ev.id);
    }
  }
  const byTime = (a: SoundEvent, b: SoundEvent): number => a.t - b.t || a.id.localeCompare(b.id);
  return { accepted: accepted.sort(byTime), dropped: dropped.sort(byTime) };
}

interface Candidate {
  readonly t: number;
  readonly trigger: FoleyTrigger;
  readonly sfx: FoleySfxId;
  readonly gain: number;
  readonly pan: number;
  readonly priority: number;
  readonly order: number;
  /** Companion layer of a fixed punch event at the same `t` (exempt vs. that anchor only). */
  readonly anchorId?: string;
}

interface Slot {
  readonly t: number;
  readonly id: string;
}

/** A shot-cut whoosh needs at least this much silence between the surrounding dialogue lines. */
export const SHOT_CUT_MIN_PAUSE_SEC = 0.35;
/** Minimum time between two shot-cut whooshes. */
export const SHOT_CUT_MIN_GAP_SEC = 6;

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

function panForPosition(position: string | undefined): number {
  if (!position) return 0;
  if (position.endsWith("left")) return -0.35;
  if (position.endsWith("right")) return 0.35;
  return 0;
}

/**
 * Place `source: "auto"` Foley events for `doc`. Pure and deterministic: identical inputs
 * produce identical ids, times, seeds, gains, and pans.
 */
export function autoPlaceFoley(doc: EpisodeDocument, foleyMap: FoleyMap = DEFAULT_FOLEY_MAP): SoundEvent[] {
  const duration = Math.max(0, doc.duration);
  const candidates: Candidate[] = [];
  let order = 0;

  const push = (trigger: FoleyTrigger, triggerT: number, pan = 0, anchorId?: string): void => {
    const entry = foleyMap[trigger];
    if (!entry) return;
    const lead = ANTICIPATORY_SFX.has(entry.sfx) ? SFX_DURATION_SEC[entry.sfx] : 0;
    const t = round3(triggerT - lead);
    if (!(t >= 0 && t <= duration) || !Number.isFinite(t)) return;
    candidates.push({
      t,
      trigger,
      sfx: entry.sfx,
      gain: entry.gain,
      pan,
      priority: FOLEY_SFX_PRIORITY[entry.sfx],
      order: order++,
      ...(anchorId ? { anchorId } : {})
    });
  };

  // Shot cuts + chapter boundaries. A cut whoosh only lands in a real speech pause and at most
  // once per SHOT_CUT_MIN_GAP_SEC — a whoosh on every cut over continuous narration reads as noise.
  const lines = doc.dialogue?.lines ?? [];
  const inContinuousSpeech = (t: number): boolean => {
    if (lines.some((l) => l.startTime + 0.05 < t && t < l.endTime - 0.05)) return true;
    const endsJustBefore = lines.some((l) => l.endTime <= t + 0.05 && t - l.endTime < SHOT_CUT_MIN_PAUSE_SEC);
    const startsJustAfter = lines.some((l) => l.startTime >= t - 0.05 && l.startTime - t < SHOT_CUT_MIN_PAUSE_SEC);
    return endsJustBefore && startsJustAfter;
  };
  const shots = [...doc.shots].sort((a, b) => a.startTime - b.startTime || a.shotId.localeCompare(b.shotId));
  let lastCutWhoosh = Number.NEGATIVE_INFINITY;
  shots.forEach((shot, idx) => {
    if (idx > 0 && !inContinuousSpeech(shot.startTime) && shot.startTime - lastCutWhoosh >= SHOT_CUT_MIN_GAP_SEC) {
      push("shot-cut", shot.startTime, idx % 2 === 0 ? 0.2 : -0.2);
      lastCutWhoosh = shot.startTime;
    }
    if (shot.chapterTitle && shot.chapterTitle.trim().length > 0) push("chapter", shot.startTime);
  });

  // Editorial overlay starts by kind.
  const overlays = [...(doc.editorial?.overlays ?? [])].sort((a, b) => a.startSec - b.startSec || a.id.localeCompare(b.id));
  for (const card of overlays) {
    push(`overlay:${card.kind}` as FoleyTrigger, card.startSec, panForPosition(card.position));
  }

  // 3D explainer beats.
  const beats = [...(doc.explainer3d ?? [])].sort((a, b) => a.startSec - b.startSec || a.id.localeCompare(b.id));
  for (const beat of beats) push("explainer3d:enter", beat.startSec);

  // Existing fixed (non-auto) events reserve their slots; punch events get a low-end companion.
  // Contact events do not reserve slots: auto triggers win and `foley contact` re-merges around them.
  const fixed = (doc.soundEvents ?? []).filter((e) => e.source !== "auto" && e.source !== "contact");
  const punchSfx = foleyMap.punch?.sfx;
  for (const ev of [...fixed].sort((a, b) => a.t - b.t || a.id.localeCompare(b.id))) {
    if (ev.punch && punchSfx && ev.sfx !== punchSfx) push("punch", ev.t, ev.pan ?? 0, ev.id);
  }

  // Greedy resolution: highest priority first, then earliest, then discovery order.
  candidates.sort((a, b) => b.priority - a.priority || a.t - b.t || a.order - b.order);

  const accepted: Slot[] = fixed.map((e) => ({ t: e.t, id: e.id }));
  const placed: Array<Candidate & { readonly id: string }> = [];
  const usedIds = new Set<string>([...(doc.soundEvents ?? []).filter((e) => e.source !== "auto").map((e) => e.id)]);

  for (const c of candidates) {
    const others = accepted.filter((s) => s.id !== c.anchorId);
    if (others.some((s) => Math.abs(s.t - c.t) < FOLEY_MIN_SPACING_SEC - 1e-9)) continue;
    // Density: no window [s, s + 3 s) that contains c may hold more than 5 events (c included).
    const times = others.map((s) => s.t).concat(c.t);
    const dense = times.some((s) => {
      if (!(s <= c.t && c.t < s + FOLEY_DENSITY_WINDOW_SEC)) return false;
      const count = times.filter((x) => x >= s && x < s + FOLEY_DENSITY_WINDOW_SEC).length;
      return count > FOLEY_MAX_EVENTS_PER_WINDOW;
    });
    if (dense) continue;

    const base = `foley-auto-${c.trigger.replace(/[^a-z0-9]+/gi, "-")}-${Math.round(c.t * 1000)}`;
    let id = base;
    for (let k = 2; usedIds.has(id); k += 1) id = `${base}-${k}`;
    usedIds.add(id);
    // Companions share the anchor's slot, so they don't block further candidates twice.
    accepted.push({ t: c.t, id: c.anchorId ?? id });
    placed.push({ ...c, id });
  }

  return placed
    .sort((a, b) => a.t - b.t || a.id.localeCompare(b.id))
    .map((c) => ({
      id: c.id,
      t: c.t,
      sfx: c.sfx,
      gain: c.gain,
      ...(c.pan !== 0 ? { pan: c.pan } : {}),
      seed: hashSeed(c.id),
      source: "auto" as const
    }));
}

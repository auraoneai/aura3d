/**
 * proof-beat.ts — deterministic "hardest beat" selection (ExplainerMotion Part II, LR-WP-4).
 *
 * `selectProofBeat(doc)` scores every shot and returns the hardest one; the storyboard marks it
 * `proofBeat: true` and `scene proof` renders it (plus 1 s either side) at final quality before the
 * full render is allowed. Score per shot:
 *
 *   explainer3d beat overlapping the shot          +3  (chain-reaction / exploded-view: +2 more)
 *   each declared character contact in the shot    +2
 *   camera speed percentile among moving shots     +0 … +3
 *   overlay density (≥ 2 overlays overlap the shot) +1
 *   dialogue overlaps the shot                     +1
 *
 * Highest score wins; ties go to the earliest shot (then shot id). Pure: no I/O, no clock.
 */
import type { EpisodeDocument, Explainer3DKind, ShotSpec, Vec3 } from "./episode-document.js";

export const PROOF_PAD_SEC = 1;
export const PROOF_HARD_3D_KINDS: ReadonlySet<Explainer3DKind> = new Set<Explainer3DKind>(["chain-reaction", "exploded-view"]);
/** Overlays overlapping one shot at or above this count earn the density point. */
export const PROOF_OVERLAY_DENSITY_MIN = 2;

export interface ProofBeatScore {
  readonly shotId: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly score: number;
  readonly breakdown: {
    readonly explainer3d: number;
    readonly contacts: number;
    readonly cameraSpeed: number;
    readonly overlayDensity: number;
    readonly dialogue: number;
  };
  /** Camera travel speed (world units / s, position + look-at) used for the percentile. */
  readonly cameraSpeedUnitsPerSec: number;
}

export interface ProofBeatSelection extends ProofBeatScore {
  /** `[start − 1, end + 1]` clamped to `[0, duration]`. */
  readonly window: readonly [number, number];
  readonly scores: readonly ProofBeatScore[];
}

const EPS = 1e-6;

function overlaps(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 < b1 - EPS && b0 < a1 - EPS;
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Camera rail travel per second: position distance + look-at distance over the shot length. */
export function shotCameraSpeed(shot: ShotSpec): number {
  const rail = shot.cameraRail;
  const len = shot.endTime - shot.startTime;
  if (!rail || !(len > EPS)) return 0;
  const travel = dist(rail.from, rail.to) + (rail.lookAtFrom && rail.lookAtTo ? dist(rail.lookAtFrom, rail.lookAtTo) : 0);
  return travel / len;
}

/** Proof render window for a shot: one second either side, clamped to the episode. */
export function proofWindow(doc: Pick<EpisodeDocument, "duration">, shot: Pick<ShotSpec, "startTime" | "endTime">): readonly [number, number] {
  const start = Math.max(0, shot.startTime - PROOF_PAD_SEC);
  const end = Math.min(Math.max(doc.duration, shot.endTime), shot.endTime + PROOF_PAD_SEC);
  return [Number(start.toFixed(3)), Number(end.toFixed(3))];
}

/** Score every shot (document order). */
export function scoreProofBeats(doc: EpisodeDocument): ProofBeatScore[] {
  const shots = doc.shots;
  const speeds = shots.map(shotCameraSpeed);
  const moving = speeds.filter((s) => s > EPS);
  return shots.map((shot, i) => {
    const s0 = shot.startTime;
    const s1 = shot.endTime;
    let explainer3d = 0;
    for (const beat of doc.explainer3d ?? []) {
      if (!overlaps(beat.startSec, beat.endSec, s0, s1)) continue;
      explainer3d = Math.max(explainer3d, 3 + (PROOF_HARD_3D_KINDS.has(beat.kind) ? 2 : 0));
    }
    let contactCount = 0;
    for (const b of doc.blocking) {
      for (const sb of b.shots) if (sb.shotId === shot.shotId) contactCount += sb.contacts?.length ?? 0;
    }
    const speed = speeds[i]!;
    // Percentile among moving shots (a static camera scores 0; the fastest scores 3).
    const cameraSpeed = speed > EPS && moving.length > 0 ? Math.round((3 * moving.filter((m) => m <= speed + EPS).length) / moving.length) : 0;
    const overlayCount = (doc.editorial?.overlays ?? []).filter((o) => overlaps(o.startSec, o.endSec, s0, s1)).length;
    const overlayDensity = overlayCount >= PROOF_OVERLAY_DENSITY_MIN ? 1 : 0;
    const dialogue = (doc.dialogue?.lines ?? []).some((l) => overlaps(l.startTime, l.endTime, s0, s1)) ? 1 : 0;
    const contacts = 2 * contactCount;
    return {
      shotId: shot.shotId,
      startTime: s0,
      endTime: s1,
      score: explainer3d + contacts + cameraSpeed + overlayDensity + dialogue,
      breakdown: { explainer3d, contacts, cameraSpeed, overlayDensity, dialogue },
      cameraSpeedUnitsPerSec: Number(speed.toFixed(4))
    };
  });
}

/** The hardest shot, or null when the document has no shots. */
export function selectProofBeat(doc: EpisodeDocument): ProofBeatSelection | null {
  const scores = scoreProofBeats(doc);
  if (scores.length === 0) return null;
  const best = [...scores].sort((a, b) => b.score - a.score || a.startTime - b.startTime || a.shotId.localeCompare(b.shotId))[0]!;
  return { ...best, window: proofWindow(doc, best), scores };
}

/** `doc` with exactly one shot marked `proofBeat: true` (the selected one); other marks removed. */
export function markProofBeat(doc: EpisodeDocument, shotId?: string): EpisodeDocument {
  const target = shotId ?? selectProofBeat(doc)?.shotId;
  if (!target) return doc;
  return {
    ...doc,
    shots: doc.shots.map((s) => {
      if (s.shotId === target) return s.proofBeat === true ? s : { ...s, proofBeat: true };
      if (s.proofBeat === undefined) return s;
      const { proofBeat: _drop, ...rest } = s;
      return rest as ShotSpec;
    })
  };
}

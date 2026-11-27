// Courier Rush dock runner beat: pure choice of where the dock courier stands
// and which canonical clip plays, from the dispatch state. Clips are picked
// by pose (M19), from src/art/courier-motion.generated.ts:
//   idle      waiting at the dock for the van
//   run       jogging from the storefront door to the curb as the van
//             closes in (clip time follows the metres jogged)
//   pickup    bending to lift the parcel into the bed (just after a pickup)
//   dropoff   receiving the parcel at the drop dock (just after a drop)
//   wave      waving the van off: the 0.45-1.05 s window of `dropoff` (its
//             raised hand-over arm) looped; the paid set has no wave clip,
//             so this window is a labelled stand-in
//   celebrate shift clear (reused paid skyline-runner celebrate dict)
import type { DispatchState } from "./dispatch";
import { targetSite } from "./dispatch";
import { DOCK_CANOPIES, STREET_SEGMENTS, ZONE_SITES, distanceToSegment, type ZoneSite } from "./zones";

export type RunnerClip = "idle" | "run" | "pickup" | "dropoff" | "celebrate";

export interface RunnerBeat {
  readonly siteId: string | null;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly clip: RunnerClip;
  readonly loop: boolean;
  /** Label for evidence: the beat name (wave shows as "wave" even though it plays a dropoff window). */
  readonly beat: "wait" | "jog" | "load" | "receive" | "wave" | "celebrate" | "hidden";
  /** Metres jogged so far on a jog beat; the app turns it into clip time with humanoidLocomotionTime (no foot slide). */
  readonly jogMetres?: number;
  /** Clip window [start, end] seconds to loop (the wave stand-in). */
  readonly window?: readonly [number, number];
}

/** Jog along the shopfront from the door to the hand-over spot: 1.75 m at 2.2 m/s, starting when the van is 14 m out. */
export const JOG_METRES = 1.75;
export const JOG_SPEED = 2.2;
export const JOG_TRIGGER_DISTANCE = 14;
/** The raised-arm hand-over window of the dropoff clip, looped as the wave-off. */
export const WAVE_WINDOW: readonly [number, number] = [0.45, 1.05];

/** Seconds a pickup/drop reaction holds before the runner waves the van off. */
export const REACTION_SECONDS = 1.6;

/**
 * Runner spots in the dock canopy's local frame (src/scene.ts dockNodes:
 * local +X is the shopfront wall at 0.78, local Z runs along the street).
 * The runner stands on the pavement under the canopy, 0.3 m in from its
 * centre line, at the canopy end away from the city centre: every leg
 * approaches a dock from the centre side and the van pulls in short of
 * that end, so the runner never stands on the drive line beside the van
 * (tests/unit/retired17/courier-rush.test.ts measures the clearance).
 */
export const RUNNER_LOCAL_X = 0.3;
const KERB_ALONG = 1.3;
/** Least gap between a runner spot and any asphalt edge (west market's far end meets the west avenue). */
const ROAD_GAP = 0.6;

/** Canopy-local Z of the hand-over spot (fraction 1) or the shop door (fraction 0) for a dock. */
export function runnerLocalZ(siteId: string, curbFraction = 1): number {
  const site = ZONE_SITES.find((s) => s.id === siteId)!;
  const canopy = DOCK_CANOPIES.find((c) => c.siteId === siteId)!;
  const awayAlong = Math.sign(site.road === "ns" ? site.z : site.x) || 1;
  // World along-street offset = lz * cos(yaw) on north-south docks, lz * sin(yaw) on east-west ones.
  const axis = site.road === "ns" ? Math.cos(canopy.yaw) : Math.sin(canopy.yaw);
  // Pull the kerb end back toward the canopy centre until it and the door clear every road edge by ROAD_GAP.
  let along = KERB_ALONG;
  const clearOfRoads = (lz: number) => {
    const c = Math.cos(canopy.yaw), s = Math.sin(canopy.yaw);
    const x = canopy.x + RUNNER_LOCAL_X * c + lz * s, z = canopy.z - RUNNER_LOCAL_X * s + lz * c;
    return STREET_SEGMENTS.every((seg) => distanceToSegment(seg, x, z) - seg.halfWidth > ROAD_GAP);
  };
  while (along > -0.4 && !clearOfRoads((awayAlong * along) / axis)) along -= 0.05;
  const kerb = (awayAlong * along) / axis;
  const door = kerb - (awayAlong / axis) * JOG_METRES;
  return door + (kerb - door) * curbFraction;
}

/** Hand-over spot under a dock's canopy (fraction 1) or the shop door (fraction 0), on the pavement. */
export function runnerSpot(site: ZoneSite, curbFraction = 1): { x: number; z: number } {
  const canopy = DOCK_CANOPIES.find((c) => c.siteId === site.id)!;
  const lz = runnerLocalZ(site.id, curbFraction);
  const c = Math.cos(canopy.yaw), s = Math.sin(canopy.yaw);
  // Rotation about Y: local (x, z) maps to world (x cos + z sin, -x sin + z cos).
  return { x: canopy.x + RUNNER_LOCAL_X * c + lz * s, z: canopy.z - RUNNER_LOCAL_X * s + lz * c };
}

/**
 * @param sinceEventSeconds sim seconds since `lastZoneEvent` fired
 * @param sinceApproachSeconds sim seconds since the van first came within JOG_TRIGGER_DISTANCE of the target dock (Infinity if not yet)
 */
export function courierRunnerBeat(
  dispatch: DispatchState,
  lastZoneEvent: { readonly type: "pickup" | "drop"; readonly zoneId: string } | null,
  van: { readonly x: number; readonly z: number },
  sinceEventSeconds = Infinity,
  sinceApproachSeconds = Infinity
): RunnerBeat {
  const hidden: RunnerBeat = { siteId: null, x: 0, z: -50, yaw: 0, clip: "idle", loop: true, beat: "hidden" };
  const face = (from: { x: number; z: number }, to: { x: number; z: number }) => Math.atan2(to.x - from.x, to.z - from.z);
  if (dispatch.phase === "shiftClear" && lastZoneEvent) {
    const site = ZONE_SITES.find((s) => s.id === lastZoneEvent.zoneId);
    if (!site) return hidden;
    const spot = runnerSpot(site);
    return { siteId: site.id, ...spot, yaw: face(spot, van), clip: "celebrate", loop: false, beat: "celebrate" };
  }
  if (dispatch.phase === "shiftOver") return hidden;
  // Just after a pickup or drop the runner stays at that dock and reacts.
  if (lastZoneEvent && sinceEventSeconds < REACTION_SECONDS * 2.5) {
    const site = ZONE_SITES.find((s) => s.id === lastZoneEvent.zoneId);
    if (site) {
      const spot = runnerSpot(site);
      const yaw = face(spot, van);
      if (sinceEventSeconds < REACTION_SECONDS) {
        return lastZoneEvent.type === "pickup"
          ? { siteId: site.id, ...spot, yaw, clip: "pickup", loop: false, beat: "load" }
          : { siteId: site.id, ...spot, yaw, clip: "dropoff", loop: false, beat: "receive" };
      }
      return { siteId: site.id, ...spot, yaw, clip: "dropoff", loop: true, beat: "wave", window: WAVE_WINDOW };
    }
  }
  const site = targetSite(dispatch);
  if (!site) return hidden;
  // Waiting at the door until the van closes in, then a short jog to the curb.
  const jogged = Number.isFinite(sinceApproachSeconds) ? Math.min(JOG_METRES, sinceApproachSeconds * JOG_SPEED) : 0;
  const spot = runnerSpot(site, jogged / JOG_METRES);
  const door = runnerSpot(site, 0);
  const curb = runnerSpot(site, 1);
  if (jogged > 0 && jogged < JOG_METRES) {
    return { siteId: site.id, ...spot, yaw: face(door, curb), clip: "run", loop: true, beat: "jog", jogMetres: jogged };
  }
  return { siteId: site.id, ...spot, yaw: face(spot, van), clip: "idle", loop: true, beat: "wait" };
}

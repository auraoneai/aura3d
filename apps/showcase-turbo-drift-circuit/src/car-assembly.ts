// Measured facts about the paid idol cars, in route-local metres.
//
// Every idol car is one merged mesh delivered with a small yaw, pitch and
// roll skew (the generator posed it, it is not level in its own GLB space).
// The correction below was measured from the GLB vertices: yaw from the line
// between the two front-wing endplates, pitch and roll from the lowest tyre
// contact patches front/rear and left/right, iterated to convergence. After
// the correction the car sits with its nose on +Z, its lowest contact at
// y = 0 and its bounds centred on x/z. The matrix is decomposed as
// Ry(y) * Rx(x) * Rz(z), the "YXZ" order of the engine's Euler rotate.
//
// Yaw sign (2026-11-26 audit): the earlier yaw terms (-0.17506 hero,
// +0.28315 rival) had the wrong sign. Under the engine's YXZ (checked against
// eulerToQuaternion) they doubled each body's source skew to about 20 and 32
// degrees instead of removing it, so the true tyre centres landed at
// "frontRight" z = -0.02 and "rearRight" x = -0.25. Clustering the labelled
// rubber faces of <car>.materials.glb gives exactly four tyres per car, each
// containing one `.wheels[]` centre; with the yaw negated the front-wing
// endplates and the front axle square to within 3 degrees and the four tyres
// fall front/rear and left/right by geometry with the labels unchanged.
// Pitch and roll are untouched (Ry is applied last, so y is unchanged) and the
// offset is re-derived from the corrected bounds (offset y reproduces exactly).
//
// Hubs are the TRUE per-tyre centres from the materials partition
// (assets/idol/<car>.materials.json `.wheels[]`: tread circle fitted on the
// rubber faces, rim bounded by the metalness drop), which are in source-GLB
// space. Each centre p and spin axis a was carried into the levelled frame
// with this car's own correction, exactly as scene.ts applies it to the body
// group: hub = R * p + correctionOffset, axis = R * a, with
// R = Ry(e.y) * Rx(e.x) * Rz(e.z) ("YXZ"). A wheel group placed at the
// converted hub therefore lands where that tyre was in the body.
// Measured layout (levelled, unscaled): hero wheelbase 2.51 / 2.12 m (L/R),
// track 3.16 / 2.13 m (F/R); rival wheelbase 2.10 / 2.38 m, track 2.68 /
// 1.91 m. Front pairs mirror within 0.06 m; the rear pairs do not (hero
// rearRight sits 0.54 m further inboard than a mirror of rearLeft, rival rear
// tyres are staggered 0.43 m in z). That is the generated mesh: the body-only
// cut has its holes there, so the wheels stay on the real tyres.
import { createMeshSurfaceQuery, type VehicleSurface } from "@aura3d/engine";

export type Vec3 = readonly [number, number, number];

export interface TurboWheelHub {
  readonly id: "frontLeft" | "frontRight" | "rearLeft" | "rearRight";
  /** Hub centre in the levelled, unscaled car frame (+Z nose, y = 0 contact). */
  readonly hub: Vec3;
  /** Unit spin axis in the levelled frame, pointing toward +x. */
  readonly axis: Vec3;
  /** Tread radius and tread width (2 * halfWidth) of this tyre. */
  readonly radius: number;
  readonly width: number;
  readonly steers: boolean;
  /** "measured": fitted on this tyre in the materials partition. */
  readonly source: "measured";
}

/**
 * One cut wheel GLB per car (tools/retired17/cut-wheels-labelled.mts), cut
 * from that car's frontLeft tyre and recentred: hub at the origin, spin axis
 * +X, outer face on +X, so hubY = 0. `diameter` and `width` are the GLB's
 * bounds; `treadRadius` and `treadWidth` are the same fit the hubs use, so a
 * hub of equal tread size draws the wheel at scale 1 (like-for-like).
 * Measured in assets/idol/<car>Wheel.cut.json `.wheelAsset`.
 */
export interface TurboWheelAsset {
  readonly hubY: 0;
  readonly diameter: number;
  readonly width: number;
  readonly treadRadius: number;
  readonly treadWidth: number;
}

export interface TurboCarAssembly {
  readonly assetKey: "turboHeroCarC" | "turboRivalCarA";
  /** Body-only re-export key (wheels cut out); present only once infra admits it. */
  readonly bodyOnlyKey: "turboHeroCarCBody" | "turboRivalCarABody";
  /** Euler [x, y, z] radians, order "YXZ": levels the delivered GLB. */
  readonly correctionEuler: Vec3;
  /** Translation applied after the correction rotation (unscaled metres). */
  readonly correctionOffset: Vec3;
  /** Levelled, unscaled bounds size [width, height, length]. */
  readonly levelledSize: Vec3;
  /** This car's own cut wheel. */
  readonly wheelAssetKey: "turboHeroCarCWheel" | "turboRivalCarAWheel";
  readonly wheelAsset: TurboWheelAsset;
  readonly hubs: readonly TurboWheelHub[];
}

/** Player car: turboHeroCarC (vermilion, halo, low nose), chosen on its four-view and top-down raster. */
export const HERO_CAR: TurboCarAssembly = {
  assetKey: "turboHeroCarC",
  bodyOnlyKey: "turboHeroCarCBody",
  correctionEuler: [-0.19494, 0.17506, -0.04737],
  correctionOffset: [-0.0907, -0.1234, 0.2755],
  levelledSize: [3.775, 1.715, 4.668],
  wheelAssetKey: "turboHeroCarCWheel",
  wheelAsset: { hubY: 0, diameter: 1.2272, width: 0.5843, treadRadius: 0.5619, treadWidth: 0.4764 },
  hubs: [
    { id: "frontLeft", hub: [1.5595, 0.6271, 0.8005], axis: [0.9868, -0.0209, -0.1603], radius: 0.5619, width: 0.4764, steers: true, source: "measured" },
    { id: "frontRight", hub: [-1.6023, 0.5501, 0.7461], axis: [0.9998, -0.0012, -0.0176], radius: 0.5086, width: 0.4404, steers: true, source: "measured" },
    { id: "rearLeft", hub: [1.3344, 0.4729, -1.7091], axis: [0.9824, -0.0756, -0.1708], radius: 0.4565, width: 0.377, steers: false, source: "measured" },
    { id: "rearRight", hub: [-0.7938, 0.5381, -1.3725], axis: [0.9941, -0.0312, -0.1044], radius: 0.4381, width: 0.3646, steers: false, source: "measured" }
  ]
};

/** Rival car: turboRivalCarA (cobalt). All four hubs fitted on its own tyres. */
export const RIVAL_CAR: TurboCarAssembly = {
  assetKey: "turboRivalCarA",
  bodyOnlyKey: "turboRivalCarABody",
  correctionEuler: [-0.12988, -0.28315, 0.05059],
  correctionOffset: [0.0678, -0.0734, 0.2325],
  levelledSize: [3.207, 2.049, 4.694],
  wheelAssetKey: "turboRivalCarAWheel",
  wheelAsset: { hubY: 0, diameter: 1.0755, width: 0.6658, treadRadius: 0.4963, treadWidth: 0.5031 },
  hubs: [
    { id: "frontLeft", hub: [1.368, 0.5661, 0.8935], axis: [0.9762, -0.0021, 0.2169], radius: 0.4963, width: 0.5031, steers: true, source: "measured" },
    { id: "frontRight", hub: [-1.311, 0.5992, 0.753], axis: [0.991, 0.0168, 0.1329], radius: 0.5293, width: 0.3954, steers: true, source: "measured" },
    { id: "rearLeft", hub: [1.0121, 0.4756, -1.204], axis: [0.9716, 0.0157, 0.2363], radius: 0.4725, width: 0.5383, steers: false, source: "measured" },
    { id: "rearRight", hub: [-0.8952, 0.5082, -1.6304], axis: [0.9504, 0.0513, 0.3067], radius: 0.4486, width: 0.6813, steers: false, source: "measured" }
  ]
};

/**
 * One uniform scale for both cars (non-uniform scale is not allowed, R7).
 * 0.62 puts the player at 2.34 m wide by 2.89 m long by 1.06 m tall: the
 * generated bodies are wide for their length, and this keeps two cars inside
 * the 7.7 m road while the body reads larger than the 1.64 m stand-in it replaces.
 */
export const CAR_SCALE = 0.62;

export function scaledSize(car: TurboCarAssembly, scale = CAR_SCALE): [number, number, number] {
  return [car.levelledSize[0] * scale, car.levelledSize[1] * scale, car.levelledSize[2] * scale];
}

/** Drawn wheel radius and axle geometry of the player car at CAR_SCALE. */
export function carChassisGeometry(car: TurboCarAssembly, scale = CAR_SCALE): {
  readonly wheelbase: number;
  readonly trackWidth: number;
  readonly wheelRadius: number;
} {
  const front = car.hubs.filter((h) => h.steers);
  const rear = car.hubs.filter((h) => !h.steers);
  const avg = (list: readonly TurboWheelHub[], pick: (h: TurboWheelHub) => number) => list.reduce((s, h) => s + pick(h), 0) / list.length;
  return {
    wheelbase: (avg(front, (h) => h.hub[2]) - avg(rear, (h) => h.hub[2])) * scale,
    trackWidth: avg(car.hubs, (h) => Math.abs(h.hub[0])) * 2 * scale,
    wheelRadius: avg(car.hubs, (h) => h.radius) * scale
  };
}

/** Which side of the car a hub is on: +1 left (+x), -1 right (-x). */
export function wheelSide(hub: TurboWheelHub): 1 | -1 {
  return hub.hub[0] >= 0 ? 1 : -1;
}

/**
 * Static orientation of a hub: Euler [0, yaw, roll] in "YXZ" order that turns
 * the wheel GLB's +X (its outer face) onto the hub's outward spin axis
 * (side * axis), so the wheel sits at the angle its tyre had. Right-side
 * wheels face -x, which is a half turn in yaw; spin about the GLB's local X
 * then runs backwards relative to the car, hence `wheelSide` in the spin.
 */
export function wheelAlignment(hub: TurboWheelHub): Vec3 {
  const side = wheelSide(hub);
  const [x, y, z] = [hub.axis[0] * side, hub.axis[1] * side, hub.axis[2] * side];
  return [0, Math.atan2(-z, x), Math.asin(Math.max(-1, Math.min(1, y)))];
}

/** Per-axis scale of a car's wheel GLB to one hub: [tread width, radius, radius]. */
export function wheelScale(car: TurboCarAssembly, hub: TurboWheelHub): Vec3 {
  const radiusScale = hub.radius / car.wheelAsset.treadRadius;
  return [hub.width / car.wheelAsset.treadWidth, radiusScale, radiusScale];
}

/**
 * Separate spinning wheels are ON for both cars (PRD §4.2.3, M20). The parts
 * were cut from each car's materials partition by
 * tools/retired17/cut-wheels-labelled.mts: turboHeroCarCBody /
 * turboRivalCarABody are the bodies with all four tyres removed, and
 * turboHeroCarCWheel / turboRivalCarAWheel are one wheel per car (its
 * frontLeft tyre, recentred on the hub, spin axis +X). This supersedes the
 * earlier "NOT CUT" finding, which came from a vertex-count re-fit and not
 * from the labelled rubber/alloy faces. Each car draws its body-only asset
 * plus four copies of its own wheel, one at each measured hub above,
 * spinning about that hub and capped below strobe.
 */
export const SEPARATE_WHEELS = { player: true, rival: true } as const;

/**
 * Drawn wheel spin rate cap (rad/s). 4 rev/s is 24 degrees per frame at
 * 60 Hz, well under the half-spoke angle where a five-spoke rim starts to
 * strobe backwards (M20).
 */
export const MAX_DRAWN_WHEEL_SPIN = Math.PI * 2 * 4;

/** Front-wheel steer angle at full lock (rad). */
export const MAX_WHEEL_STEER = 0.42;

/**
 * Local Euler of a hub group for the scene's "YZX" order (Ry * Rz * Rx):
 * spin about the axle (local X) first, then the tyre's measured roll, then
 * its measured toe plus steer about the upright. Rear wheels never steer. A
 * right wheel's local X faces -x, so its spin is negated to roll forward.
 */
export function wheelRotation(hub: TurboWheelHub, angle: number, steer: number): Vec3 {
  const [, yaw, roll] = wheelAlignment(hub);
  return [angle * wheelSide(hub), yaw + (hub.steers ? -steer * MAX_WHEEL_STEER : 0), roll];
}

/** Advance a wheel's drawn angle from ground speed, capped below strobe. */
export function advanceWheelAngle(angle: number, speed: number, radius: number, dt: number): number {
  const rate = Math.max(-MAX_DRAWN_WHEEL_SPIN, Math.min(MAX_DRAWN_WHEEL_SPIN, speed / Math.max(1e-3, radius)));
  const next = angle + rate * dt;
  return next % (Math.PI * 2);
}

type MeshSurfaceQuery = ReturnType<typeof createMeshSurfaceQuery>;

/**
 * Vehicle surface over the circuit mesh (src/track-surface.ts). Replaces the root
 * `meshVehicleSurface` helper removed in 5.0 (docs/migration/4-to-5.md
 * section 7) with the same contract: when the centre ray misses a sparse
 * triangle seam, the tyre's contact patch is probed in rings and the highest
 * hit supports it; a full miss is slippery off-road.
 */
export function trackVehicleSurface(
  query: Pick<MeshSurfaceQuery, "sample">,
  options: { readonly offRoadGrip?: number; readonly contactPatchRadius?: number } = {}
): VehicleSurface {
  const offRoadGrip = options.offRoadGrip ?? 0.45;
  const patch = Math.max(0, options.contactPatchRadius ?? 0);
  return {
    sample: (x, z) => {
      let sample = query.sample(x, z);
      if (!sample.hit && patch > 0) {
        for (const fraction of [0.25, 0.5, 0.75, 1]) {
          const radius = patch * fraction;
          let best: typeof sample | undefined;
          for (let index = 0; index < 16; index += 1) {
            const angle = (index * Math.PI) / 8;
            const candidate = query.sample(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius);
            if (candidate.hit && (best === undefined || candidate.height > best.height)) best = candidate;
          }
          if (best !== undefined) {
            sample = best;
            break;
          }
        }
      }
      return {
        height: sample.height,
        normal: sample.normal as [number, number, number],
        grip: sample.hit ? sample.grip : offRoadGrip,
        hit: sample.hit
      };
    }
  };
}

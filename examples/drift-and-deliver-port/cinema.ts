/**
 * Gridlock Courier (GU47 WP-28 GC-C1): the 6 s intro after Start and the blue-hour results orbit. Camera only: the
 * sim does not step during the intro (the shift clock starts when it ends or is skipped), so jobs, score and replays
 * are untouched (PRD D8). Pure pose math; `main.ts` applies the poses with `camera.setPose`.
 *
 * Intro shots: 0-2 s over the harbour water looking back at the town, 2-4.5 s a rail down the courier's own avenue
 * toward the car (the street is clear of buildings along the heading), 4.5-6 s an ease into the chase eye. Reduced
 * motion skips the intro and holds the results camera still.
 */
export const INTRO = { seconds: 6, harbour: 2, rail: 4.5 } as const;
export const ORBIT = { radius: 15, height: 6.5, speed: 0.16, fov: 50 } as const;

type V3 = [number, number, number];
export interface CamPose { position: V3; target: V3; fov: number }
export interface CarPose { x: number; z: number; heading: number }

const ease = (t: number): number => t * t * (3 - 2 * t);
const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Harbour water line (the quay), metres: the first shot hangs over the water beyond it. */
const HARBOUR_Z = 600;

/** Intro pose at `t` seconds; `chase` is the chase rig's eye and look target for the hand-off. */
export function introPose(t: number, car: CarPose, chase: CamPose): CamPose {
  const s = Math.sin(car.heading), c = Math.cos(car.heading);
  const focus: V3 = [car.x, 1.4, car.z];
  if (t < INTRO.harbour) {
    const k = ease(Math.max(0, t) / INTRO.harbour);
    const from: V3 = [car.x - 120, 70, HARBOUR_Z];
    const to: V3 = [car.x - 40, 55, HARBOUR_Z - 30];
    return { position: mix(from, to, k), target: [car.x, 6, car.z], fov: 48 };
  }
  if (t < INTRO.rail) {
    const k = ease((t - INTRO.harbour) / (INTRO.rail - INTRO.harbour));
    const from: V3 = [car.x + s * 90, 16, car.z + c * 90];
    const to: V3 = [car.x + s * 18, 4.5, car.z + c * 18];
    return { position: mix(from, to, k), target: focus, fov: 54 };
  }
  const k = ease(Math.min(1, (t - INTRO.rail) / (INTRO.seconds - INTRO.rail)));
  const from: V3 = [car.x + s * 18, 4.5, car.z + c * 18];
  return { position: mix(from, chase.position, k), target: mix(focus, chase.target, k), fov: 54 + (chase.fov - 54) * k };
}

/** The first harbour cut and the reverse rail expose buildings and walkers
 * outside the splash frustum. Draw these views behind the loading panel
 * with the real street actors placed, without ticking the driving simulation. */
export function warmIntroViews(
  car: CarPose,
  chase: CamPose,
  setPose: (pose: CamPose) => void,
  draw: () => void
): void {
  try {
    for (const time of [0, INTRO.harbour, (INTRO.harbour + INTRO.rail) / 2, INTRO.rail]) {
      setPose(introPose(time, car, chase));
      draw();
    }
  } finally {
    setPose(chase);
  }
}

/** True when the intro should play: shift look, a player start (not manual or autostart QA), motion allowed. */
export const introWanted = (shiftLook: boolean, manual: boolean, autostart: boolean, reducedMotion: boolean): boolean => shiftLook && !manual && !autostart && !reducedMotion;

/**
 * Results orbit around the parked courier at `t` seconds (still under reduced motion). The radius shrinks (15, 10,
 * 6 m) while `blocked` says the eye would sit inside a building.
 */
export function orbitPose(t: number, car: CarPose, reducedMotion: boolean, blocked: (x: number, y: number, z: number) => boolean = () => false): CamPose {
  const a = car.heading + Math.PI * 0.75 + (reducedMotion ? 0 : t * ORBIT.speed);
  let position: V3 = [car.x, ORBIT.height, car.z];
  for (const r of [ORBIT.radius, 10, 6]) {
    position = [car.x + Math.sin(a) * r, ORBIT.height, car.z + Math.cos(a) * r];
    if (!blocked(...position)) break;
  }
  return { position, target: [car.x, 1.1, car.z], fov: ORBIT.fov };
}

/**
 * GC-L5: the courier's headlight lens flare in the results orbit. The source sits between the two lamps; the flare
 * shows only while the beams are on and the eye is in front of the car (`lights.lensFlare` does not test depth, so
 * the facing test stands in for the body hiding the lamps from behind).
 */
export const FLARE = { ahead: 2.25, height: 0.72, minBeams: 0.2, minFacing: 0.25 } as const;
export function headlightFlare(car: CarPose, eye: V3, beams: number): { position: V3; visible: boolean } {
  const s = Math.sin(car.heading), c = Math.cos(car.heading);
  const position: V3 = [car.x + s * FLARE.ahead, FLARE.height, car.z + c * FLARE.ahead];
  const dx = eye[0] - position[0], dz = eye[2] - position[2];
  const len = Math.hypot(dx, dz) || 1;
  const facing = (s * dx + c * dz) / len;
  return { position, visible: beams >= FLARE.minBeams && facing >= FLARE.minFacing };
}

/**
 * GC-C1: the first-delivery side shot, 1.2 s beside the courier tracking forward with it (camera only; the sim keeps
 * stepping). Tries the right side, then the left; returns null when both eyes are blocked (the chase pose stays).
 */
export const SIDE_SHOT = { seconds: 1.2, side: 7, height: 1.6, lead: 3, fov: 52, portraitFov: 62, carHalfLength: 2.15, maxWidthShare: 0.62, portraitHeight: 2.6 } as const;

/**
 * Owner QA (Nov 18, 390 x 844): the side shot framed the courier far too close on a portrait phone (the vertical FOV is
 * fixed, so the horizontal view is about a quarter as wide as on 16:9 and the 4.3 m car overflowed it). Aspect-aware: a
 * wider FOV on portrait and the eye backs off until the car spans at most `maxWidthShare` of the frame width.
 */
export function sideShotFraming(aspect: number): { distance: number; fov: number; height: number } {
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 16 / 9;
  const fov = a < 1 ? SIDE_SHOT.portraitFov : SIDE_SHOT.fov;
  const halfWidthPerMetre = Math.tan(((fov * Math.PI) / 180) / 2) * a;
  const distance = Math.max(SIDE_SHOT.side, SIDE_SHOT.carHalfLength / (SIDE_SHOT.maxWidthShare * halfWidthPerMetre));
  return { distance, fov, height: a < 1 ? SIDE_SHOT.portraitHeight : SIDE_SHOT.height };
}

/** Share of the frame width the courier spans in the side shot (car length over the visible width at the eye distance). */
export function sideShotWidthShare(aspect: number, distance: number, fov: number): number {
  return SIDE_SHOT.carHalfLength / (distance * Math.tan(((fov * Math.PI) / 180) / 2) * aspect);
}

export function sideShotPose(t: number, car: CarPose, blocked: (x: number, y: number, z: number) => boolean = () => false, aspect = 16 / 9): CamPose | null {
  const s = Math.sin(car.heading), c = Math.cos(car.heading);
  const k = Math.max(0, Math.min(1, t / SIDE_SHOT.seconds));
  const along = SIDE_SHOT.lead * (1 - 2 * k);
  const f = sideShotFraming(aspect);
  // a narrow street can put the far eye inside a facade: step in (and up a little, so the car still fits) before giving up
  for (const [scale, rise] of [[1, 0], [0.8, 1.5], [0.65, 3]] as const) {
    const distance = Math.max(SIDE_SHOT.side, f.distance * scale);
    for (const side of [1, -1]) {
      const position: V3 = [car.x + s * along + c * distance * side, f.height + rise, car.z + c * along - s * distance * side];
      if (!blocked(...position)) return { position, target: [car.x, 1, car.z], fov: f.fov };
    }
  }
  return null;
}

/** True when the side shot should play: shift look, the first delivery, a player run, motion allowed. */
export const sideShotWanted = (shiftLook: boolean, deliveries: number, manual: boolean, autostart: boolean, reducedMotion: boolean): boolean =>
  shiftLook && deliveries === 1 && !manual && !autostart && !reducedMotion;

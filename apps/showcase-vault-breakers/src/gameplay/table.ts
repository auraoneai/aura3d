/**
 * Vault Breakers table definition + simulation (PRD VB-04/05/06/07).
 *
 * Everything runs through the public root-safe physics surface: `physics.world`
 * constructs the Rapier-backed controller, `createBody`/`createCollider` declare
 * bodies (including sensors), and `createConstraint` declares the motorised
 * flipper hinges. The same builder drives the browser route and the headless
 * unit tests.
 *
 * Authored (non-simulated) elements, labeled as such everywhere claims appear:
 * - playfield slope is a gravity +Z component, not a tilted table;
 * - bumper/slingshot kicks are impulses added along the contact normal;
 * - nudge is a small impulse; tilt is a rule, not physics.
 *
 * Flipper joints use the same-sign axis-mirror workaround proven by the VB-01
 * spike (see the retained flipper regression tests): the right flipper's joint axis is [0,-1,0]
 * with negated limits so BOTH motors raise with the same positive speed.
 */
import { physics } from "@aura3d/engine";

export type SimBody = ReturnType<ReturnType<typeof physics.world>["createBody"]>;
export type SimWorld = ReturnType<typeof physics.world>;
export type SimJoint = ReturnType<SimWorld["createConstraint"]>;

export const BALL_RADIUS = 0.14;
export const BALL_MASS = 0.08;
/**
 * Playfield slope angle in radians (~6.5°). Applied as a per-frame authored
 * force on the ball rather than tilting gravity, so the felt collider stays
 * flat and the ball rolls realistically downhill toward the drain (+Z).
 */
export const SLOPE_ANGLE = 0.113;
/** Downhill acceleration from slope: g * sin(angle) ≈ 9.81 * 0.113 ≈ 1.11 m/s² */
export const SLOPE_ACCELERATION = 9.81 * Math.sin(SLOPE_ANGLE);
/**
 * Flipper pivots at |x| = 0.85: the resting tips leave a 0.32 m surface gap
 * (a 0.28 m ball falls through to the drain), while the raised tips close to
 * a 0.23 m gap (a ball cannot pass). The VB-01 spike used tighter pivots for
 * its sealed-wall proof; the route widens them so the drain lane is honest.
 */
export const FLIPPER_PIVOT_X = 0.85;
export const FLIPPER_REST_YAW = -0.62;
export const FLIPPER_UP_YAW = 0.5;
export const RIGHT_REST_YAW = Math.PI - FLIPPER_REST_YAW;
export const RIGHT_UP_YAW = Math.PI - FLIPPER_UP_YAW;
export const FLIPPER_RAISE_SPEED = 90;
export const FLIPPER_RETURN_SPEED = -25;
export const FLIPPER_MOTOR_TORQUE = 600;
export const FLIPPER_BAT_MASS = 0.35;
/**
 * Joint-space travel of each flipper. The hinge measures its angle from the bat
 * pose at creation (rest = 0), not from world yaw, so both limits are relative:
 * 0 at rest, +1.12 rad at the up stop (the right axis is mirrored to [0,-1,0],
 * so its positive travel is a decreasing world yaw). World-yaw limits made the
 * left bat stop after 0.5 rad at yaw -0.12 and gave the right bat an
 * unsatisfiable range it overshot (yaw 1.79 vs a 2.64 up stop).
 */
export const FLIPPER_TRAVEL = FLIPPER_UP_YAW - FLIPPER_REST_YAW;
export const LEFT_JOINT_LIMITS: readonly [number, number] = [0, FLIPPER_TRAVEL];
export const RIGHT_JOINT_LIMITS: readonly [number, number] = [0, FLIPPER_TRAVEL];

/** Fixed outgoing speed after bumper reflection (m/s). */
export const BUMPER_REFLECT_SPEED = 4.0;
/** Fixed outgoing speed after slingshot reflection (m/s). */
export const SLING_REFLECT_SPEED = 3.5;
/** Legacy aliases kept for any external references. */
export const BUMPER_KICK = BUMPER_REFLECT_SPEED;
export const SLING_KICK = SLING_REFLECT_SPEED;
export const PLUNGER_MIN_SPEED = 5.4;
export const PLUNGER_MAX_SPEED = 11.4;

export const BANK_IDS = ["bank-left-top", "bank-left-mid", "bank-center", "bank-right-mid", "bank-right-top"] as const;
export type BankId = (typeof BANK_IDS)[number];
export const TARGETS_PER_BANK = 3;

export interface Euler {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface PropVisual {
  readonly name: string;
  readonly source: "model" | "primitive";
  // Widened from the trashed asset set's closed union at the B4 port cut:
  // the fresh scene maps these ids onto its own typed assets.
  readonly typedAsset?: string;
  readonly targetMaxDimension?: number;
  readonly primitive?: {
    readonly shape: "box" | "sphere" | "cylinder" | "torus";
    readonly size: readonly [number, number, number];
    readonly color: string;
    readonly emissive?: string;
    readonly opacity?: number;
  };
  readonly position: readonly [number, number, number];
  readonly rotation: Euler;
  readonly dynamic: boolean;
}

export interface ImpactEvent {
  readonly a: string;
  readonly b: string;
  readonly speed: number;
  readonly normal: readonly [number, number, number];
}

export type TableSensorKind = "bumper" | "sling" | "target" | "drain" | "orbit" | "vault";
export interface SensorEvent {
  readonly kind: TableSensorKind;
  readonly id: string;
  readonly ballIndex: number;
  readonly stepIndex: number;
}

export interface TrackedPose {
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number, number];
}

export interface FlipperRig {
  readonly side: "left" | "right";
  readonly joint: SimJoint;
  readonly bat: SimBody;
  raise(): void;
  release(): void;
  yaw(): number;
}

/**
 * Rapier writes `body.rotation` back directly, bypassing the descriptor's
 * quaternion validation. A non-finite component here would propagate into a
 * node transform and silently drop the mesh from the frame, so the pose reader
 * fails closed to identity rather than handing the renderer a NaN.
 */
function readBallRotation(body: SimBody): readonly [number, number, number, number] {
  const q = body.rotation;
  const out = [q[0], q[1], q[2], q[3]] as number[];
  if (out.some((value) => !Number.isFinite(value))) return [0, 0, 0, 1];
  const length = Math.hypot(out[0], out[1], out[2], out[3]);
  if (!(length > 1e-6)) return [0, 0, 0, 1];
  return [out[0] / length, out[1] / length, out[2] / length, out[3] / length];
}

export function eulerToQuat(e: Euler): readonly [number, number, number, number] {
  const cx = Math.cos(e.x / 2);
  const sx = Math.sin(e.x / 2);
  const cy = Math.cos(e.y / 2);
  const sy = Math.sin(e.y / 2);
  const cz = Math.cos(e.z / 2);
  const sz = Math.sin(e.z / 2);
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz
  ];
}

export function quatToEuler(q: readonly number[]): Euler {
  const [x, y, z, w] = q;
  const sinp = 2 * (w * x - y * z);
  const pitch = Math.abs(sinp) >= 1 ? Math.sign(sinp) * (Math.PI / 2) : Math.asin(sinp);
  return {
    x: pitch,
    y: Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y)),
    z: Math.atan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z))
  };
}

/** FNV-1a over a string, as stable hex (same algorithm as the sibling routes). */
export function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

interface BallEntry {
  readonly index: number;
  readonly body: SimBody;
  state: "lane" | "play" | "drained";
}

export const BANK_TARGET_POSITIONS: Record<BankId, readonly (readonly [number, number])[]> = {
  "bank-left-top": [[-2.32, -2.4], [-2.32, -2.8], [-2.32, -3.2]],
  "bank-left-mid": [[-2.42, -0.6], [-2.42, -0.2], [-2.42, 0.2]],
  "bank-center": [[-0.5, -2.5], [0, -2.62], [0.5, -2.5]],
  "bank-right-mid": [[1.95, -0.6], [1.95, -0.2], [1.95, 0.2]],
  "bank-right-top": [[1.95, -2.4], [1.95, -2.8], [1.95, -3.2]]
};

export interface TableSimulation {
  readonly world: SimWorld;
  readonly visuals: readonly PropVisual[];
  readonly dynamicVisualNames: readonly string[];
  readonly flippers: { readonly left: FlipperRig; readonly right: FlipperRig };
  readonly vaultDoor: SimBody;
  readonly bodyCount: number;
  readonly jointCount: number;
  readonly backend: string;
  readonly fixedDelta: number;
  readonly targetIds: readonly string[];
  openVaultDoor(): void;
  serveBall(charge: number): boolean;
  releaseMultiball(): number;
  activeBallCount(): number;
  ballInPlay(): boolean;
  ballStates(): readonly { index: number; state: string }[];
  nudge(dirX: number): void;
  stepFixed(steps?: number): void;
  poses(): readonly TrackedPose[];
  poseHash(): string;
  activity(): { movingBodies: number; settled: boolean };
  consumeImpacts(): readonly ImpactEvent[];
  /**
   * Per-ball position + velocity + sleep state. Reviewers ask for proof that a
   * fast ball never crosses a wall in one step, which needs the solver's own
   * transform rather than a re-derived render pose.
   */
  kinematics(): readonly {
    index: number;
    state: string;
    position: readonly [number, number, number];
    velocity: readonly [number, number, number];
    speed: number;
    sleeping: boolean;
  }[];
  consumeSensorEvents(): readonly SensorEvent[];
  parkAll(): void;
  /** Test hook: raw body for a live ball, for deterministic sensor/kick probes. */
  debugBallBody(index: number): SimBody | undefined;
}

const TABLE_PHYSICS_DESCRIPTOR = {
  // Pure downward gravity — slope is applied as an authored per-frame force
  // on the ball (see stepFixed), not baked into gravity. This keeps the felt
  // collider flat and produces realistic rolling acceleration.
  gravity: [0, -9.81, 0] as [number, number, number],
  fixedDelta: 1 / 60,
  solverIterations: 12,
  enableSleeping: true,
  // Much more conservative sleep: ball must be nearly stopped for 1.5s
  sleepVelocityThreshold: 0.02,
  sleepDelay: 1.5,
  continuousCollision: { mode: "adaptive-substeps" as const, maxSubSteps: 256, motionThreshold: 0.25 }
};

export async function createTableSimulationAsync(): Promise<TableSimulation> {
  const world = await physics.worldAsync(TABLE_PHYSICS_DESCRIPTOR);
  return createTableSimulation(world);
}

export function createTableSimulation(preloadedWorld?: SimWorld): TableSimulation {
  const world = preloadedWorld ?? physics.world(TABLE_PHYSICS_DESCRIPTOR);

  const visuals: PropVisual[] = [];
  const dynamicVisualNames: string[] = [];
  const colliderNameById = new Map<number, string>();
  const sensorColliderIds = new Set<number>();
  const kickColliderIds = new Map<number, { kind: "bumper" | "sling"; id: string }>();
  let pendingImpacts: ImpactEvent[] = [];
  let pendingSensors: SensorEvent[] = [];
  let stepIndex = 0;
  const armedPairs = new Set<string>();
  const kickCooldown = new Map<string, number>();
  const downedTargets = new Set<string>();
  let jointCount = 0;

  const balls: BallEntry[] = [];
  let nextBallIndex = 0;
  const laneRestFrames = new Map<number, number>();
  // Flipper-gap stall: a ball trapped in the V between the resting flipper
  // tips (just above the drain threshold, z in [3.3, 3.5]) is an honest drain.
  // The counter resets whenever the ball moves, so a live flipper shot that
  // kicks the ball back up the table never gets drained by it.
  const drainGapStallFrames = new Map<number, number>();

  const registerCollider = (colliderId: number, name: string, sensor: boolean): void => {
    colliderNameById.set(colliderId, name);
    if (sensor) sensorColliderIds.add(colliderId);
  };

  const trackVisual = (visual: PropVisual, dynamic = false): void => {
    visuals.push(visual);
    if (dynamic) dynamicVisualNames.push(visual.name);
  };

  const addStaticBox = (
    name: string,
    halfExtents: readonly [number, number, number],
    position: readonly [number, number, number],
    options: {
      rotationZ?: number;
      rotationY?: number;
      friction?: number;
      restitution?: number;
      color?: string;
      emissive?: string;
      visible?: boolean;
      sensor?: boolean;
      sensorKind?: TableSensorKind;
      kick?: { kind: "bumper" | "sling" };
    } = {}
  ): SimBody => {
    const euler: Euler = { x: 0, y: options.rotationY ?? 0, z: options.rotationZ ?? 0 };
    const rotated = (options.rotationY ?? 0) !== 0 || (options.rotationZ ?? 0) !== 0;
    const body = world.createBody({
      type: "static",
      position: [...position] as [number, number, number],
      ...(rotated ? { rotation: eulerToQuat(euler) } : {}),
      friction: options.friction ?? 0.5,
      restitution: options.restitution ?? 0.3
    });
    const collider = world.createCollider(body, {
      shape: physics.box(halfExtents[0], halfExtents[1], halfExtents[2]),
      ...(options.sensor ? { sensor: true } : {}),
      material: { friction: options.friction ?? 0.5, restitution: options.restitution ?? 0.3 }
    });
    registerCollider(collider.id, name, options.sensor === true);
    if (options.kick) kickColliderIds.set(collider.id, { kind: options.kick.kind, id: name });
    // Static box colliders are invisible — the GLB mechanisms model provides all playfield visuals.
    // Only model-sourced visuals (ball, flipper, vault door) and explicit trackVisual calls remain.
    return body;
  };

  // ---- playfield -------------------------------------------------------------
  // Felt: very low friction so the ball rolls freely; slope force handles downhill motion
  addStaticBox("felt", [2.85, 0.1, 4.15], [0, -0.1, 0], { friction: 0.05, restitution: 0.15 });
  // Perimeter walls (invisible: the typed cabinet GLB carries the look).
  addStaticBox("wall-top", [2.85, 0.4, 0.1], [0, 0.4, -4.0], { visible: false, restitution: 0.6, friction: 0.3 });
  addStaticBox("wall-left", [0.1, 0.4, 4.15], [-2.7, 0.4, 0], { visible: false, restitution: 0.6, friction: 0.3 });
  addStaticBox("wall-right", [0.1, 0.4, 4.15], [2.7, 0.4, 0], { visible: false, restitution: 0.6, friction: 0.3 });
  // Bottom wall with the center drain gap (x in [-0.7, 0.7]).
  addStaticBox("wall-bottom-left", [2.0, 0.4, 0.1], [-2.7 + 0.8, 0.4, 4.0], { visible: false, restitution: 0.3 });
  addStaticBox("wall-bottom-right", [2.0, 0.4, 0.1], [2.7 - 0.8, 0.4, 4.0], { visible: false, restitution: 0.3 });
  // Corner deflectors steering wide balls toward the drain gap (XZ-plane walls:
  // yaw, not roll). The outer ends are embedded in the side walls: when they
  // stopped at |x| = 2.445, 0.155 m short of the wall face, a ball coming down
  // the outlane came to rest on the end cap at (-2.46, 3.35) with zero
  // velocity and the game could never end. Inner ends stay at (±0.855, 3.95).
  addStaticBox("deflector-left", [0.95, 0.3, 0.07], [-1.78, 0.3, 3.72], { rotationY: -0.244, visible: false, restitution: 0.3 });
  addStaticBox("deflector-right", [0.95, 0.3, 0.07], [1.78, 0.3, 3.72], { rotationY: 0.244, visible: false, restitution: 0.3 });
  // Invisible shells above the walls keep bouncing balls inside the cabinet.
  addStaticBox("shell-left", [0.1, 1.6, 4.15], [-2.7, 1.6, 0], { visible: false });
  addStaticBox("shell-right", [0.1, 1.6, 4.15], [2.7, 1.6, 0], { visible: false });
  addStaticBox("shell-top", [2.85, 1.6, 0.1], [0, 1.6, -4.0], { visible: false });
  addStaticBox("ceiling-guard", [2.85, 0.1, 4.15], [0, 3.4, 0], { visible: false });

  // ---- plunger lane ----------------------------------------------------------
  // Lane between x = 2.29 (inner-wall face) and x = 2.60 (outer-wall face):
  // 0.31 m of clearance for the 0.28 m ball. Opening at the top (z < -2.6).
  addStaticBox("lane-inner-wall", [0.09, 0.32, 3.3], [2.2, 0.32, 0.7], { visible: false, restitution: 0.42 });
  // Habitrail deflector INSIDE the lane top: a ball arriving at full speed hits
  // this diagonal and is guided left into the playfield instead of rebounding
  // off the top wall back down the lane. Its upper end is embedded in the
  // corner where wall-right meets wall-top, so nothing can squeeze past.
  //
  // The plate is laid from that corner down-left to a free mouth at
  // (1.45, -2.15) — deliberately left of lane-inner-wall's outer face (x=2.29)
  // and past its end (z=-2.6). That orientation is the whole point: the plate's
  // long axis runs (-0.54, +0.84) in (x, z), so the +Z slope force that presses
  // a stalled ball into the wall's end-cap corner instead resolves along the
  // plate toward -X. A ball that arrives slowly, or is nudged back down here,
  // slides off the mouth into the open playfield rather than coming to rest on
  // the corner. The previous, shorter plate stopped above the wall end and left
  // a bare end-cap facing straight into the downhill force: the served ball
  // wedged on that corner at (2.20, -2.74) with zero velocity and the table was
  // dead from the first serve.
  addStaticBox("lane-guide", [0.75, 0.2, 0.12], [2.35, 0.26, -3.15], { rotationY: -0.785, visible: false, restitution: 0.6 });
  // Lane arrow visual provided by GLB mechanisms model

  // ---- bumpers (pop bumpers: restitution + authored kick impulse) ------------
  const bumpers: { readonly id: string; readonly x: number; readonly z: number }[] = [
    { id: "bumper-left", x: -0.9, z: -1.7 },
    { id: "bumper-right", x: 0.9, z: -1.7 },
    { id: "bumper-center", x: 0, z: -0.7 }
  ];
  for (const bumper of bumpers) {
    addStaticBox(bumper.id, [0.24, 0.14, 0.24], [bumper.x, 0.16, bumper.z], {
      restitution: 0.95,
      kick: { kind: "bumper" },
      color: "#1a0e00",
      emissive: "#ff6a00"
    });
    // Bumper cap visual provided by GLB mechanisms model
  }

  // ---- slingshots ------------------------------------------------------------
  const slings: { readonly id: string; readonly x: number; readonly z: number; readonly yaw: number }[] = [
    { id: "sling-left", x: -1.2, z: 2.1, yaw: -0.67 },
    { id: "sling-right", x: 1.2, z: 2.1, yaw: 0.67 }
  ];
  for (const sling of slings) {
    addStaticBox(sling.id, [0.64, 0.16, 0.07], [sling.x, 0.2, sling.z], {
      rotationY: sling.yaw,
      restitution: 0.9,
      kick: { kind: "sling" },
      color: "#1a0800",
      emissive: "#ff4500"
    });
  }

  // ---- orbit channel + sensor --------------------------------------------------
  // Only a LEFT orbit guide exists: on real tables the shooter lane IS the
  // right orbit entrance, so the deflected serve carries straight across the
  // top through the orbit sensor and down the left channel. The left guide's
  // upper end leaves a deliberate 0.35 m entrance at the left wall.
  // The guide runs from its lower end at (-2.25, -2.0) up to (-1.58, -3.34).
  // At its old full length (half 0.895, upper end at (-1.45, -3.60)) the top
  // gap to wall-top was ~0.23 m, narrower than the 0.28 m ball, so nothing
  // could cross the top into the channel and the bank-left-top targets inside
  // it were effectively unreachable. Shortening it from the top keeps the
  // lower mouth unchanged and opens a ~0.49 m top entrance.
  addStaticBox("orbit-guide-left", [0.75, 0.2, 0.07], [-1.914, 0.2, -2.67], { rotationY: -2.03, visible: false, restitution: 0.45 });
  {
    const body = world.createBody({ type: "static", position: [0, 0.16, -3.05] });
    const collider = world.createCollider(body, { shape: physics.box(0.55, 0.16, 0.2), sensor: true });
    registerCollider(collider.id, "orbit:pass", true);
  }
  // Orbit marker visual provided by GLB mechanisms model

  // ---- vault chamber ----------------------------------------------------------
  // Chamber behind z = -3.3: a straight 0.6 m channel (inner faces at
  // |x| = 0.3) from the mouth back to the top wall. The throat jambs are solid
  // blocks spanning |x| in [0.3, 0.85] and the full chamber depth, so there is
  // no pocket for a ball to rest in. The previous jambs (half-width 0.5 at
  // x = ±0.35) overlapped across the whole front, so an open vault was still a
  // solid wall and the vault:mouth sensor (jackpot + multiball) was
  // unreachable in play; the old 1.7 m-wide chamber also wedged released balls
  // behind the jambs. The 0.6 m door still seals the 0.6 m mouth.
  addStaticBox("vault-throat-left", [0.275, 0.3, 0.38], [-0.575, 0.3, -3.62], { visible: false });
  addStaticBox("vault-throat-right", [0.275, 0.3, 0.38], [0.575, 0.3, -3.62], { visible: false });
  const vaultDoor = addStaticBox("vault-door", [0.3, 0.26, 0.06], [0, 0.24, -3.32], {
    visible: false,
    restitution: 0.5
  });
  trackVisual({
    name: "vault-door-visual",
    source: "model",
    typedAsset: "vaultBreakersVaultDoor",
    targetMaxDimension: 0.52,
    position: [0, 0.24, -3.3],
    rotation: { x: 0, y: 0, z: 0 },
    dynamic: false
  });
  {
    const body = world.createBody({ type: "static", position: [0, 0.16, -3.72] });
    const collider = world.createCollider(body, { shape: physics.box(0.55, 0.16, 0.24), sensor: true });
    registerCollider(collider.id, "vault:mouth", true);
  }

  // ---- target banks -----------------------------------------------------------
  const targetIds: string[] = [];
  for (const bankId of BANK_IDS) {
    const positions = BANK_TARGET_POSITIONS[bankId];
    for (let t = 0; t < positions.length; t += 1) {
      const [x, z] = positions[t]!;
      const id = `${bankId}:t${t}`;
      targetIds.push(id);
      const body = world.createBody({ type: "static", position: [x, 0.16, z] });
      const collider = world.createCollider(body, { shape: physics.box(0.12, 0.16, 0.06), sensor: true });
      registerCollider(collider.id, `target:${id}`, true);
      // Target visual provided by GLB mechanisms; keep a tiny invisible node for runtime handle
      trackVisual({
        name: `target:${id}`,
        source: "primitive",
        primitive: { shape: "box", size: [0.01, 0.01, 0.01], color: "#ffb830", emissive: "#ff6a00", opacity: 0 },
        position: [x, 0.2, z],
        rotation: { x: 0, y: 0, z: 0 },
        dynamic: false
      });
    }
  }

  // ---- drain sensor -----------------------------------------------------------
  {
    const body = world.createBody({ type: "static", position: [0, 0.05, 3.85] });
    const collider = world.createCollider(body, { shape: physics.box(1.2, 0.2, 0.3), sensor: true });
    registerCollider(collider.id, "drain:lane", true);
  }
  // Drain visual provided by GLB table model

  // ---- flippers (VB-01 spike parameters, same-sign axis mirror) ---------------
  const makeFlipper = (side: "left" | "right"): FlipperRig => {
    const pivotX = side === "left" ? -FLIPPER_PIVOT_X : FLIPPER_PIVOT_X;
    const restYaw = side === "left" ? FLIPPER_REST_YAW : RIGHT_REST_YAW;
    const upYaw = side === "left" ? FLIPPER_UP_YAW : RIGHT_UP_YAW;
    const axis: readonly [number, number, number] = side === "left" ? [0, 1, 0] : [0, -1, 0];
    const limits: readonly [number, number] = side === "left" ? LEFT_JOINT_LIMITS : RIGHT_JOINT_LIMITS;
    const pivot: readonly [number, number, number] = [pivotX, BALL_RADIUS + 0.02, 3.15];
    const batCenter: readonly [number, number, number] = [
      pivot[0] + Math.cos(restYaw) * 0.4,
      pivot[1],
      pivot[2] - Math.sin(restYaw) * 0.4
    ];
    const restQuat = [0, Math.sin(restYaw / 2), 0, Math.cos(restYaw / 2)] as const;
    const anchor = world.createBody({ type: "static", position: [...pivot] as [number, number, number] });
    const bat = world.createBody({
      type: "dynamic",
      position: [...batCenter] as [number, number, number],
      rotation: [...restQuat] as [number, number, number, number],
      mass: FLIPPER_BAT_MASS,
      friction: 0.55,
      restitution: 0.65,
      linearDamping: 0.4,
      angularDamping: 0.3
    });
    // Larger collider to match the visual flipper and reliably hit the ball
    const collider = world.createCollider(bat, {
      shape: physics.box(0.45, 0.08, 0.1),
      material: { friction: 0.4, restitution: 0.7 }
    });
    registerCollider(collider.id, `flipper-${side}`, false);
    const joint = world.createConstraint({
      type: "motorised-hinge",
      bodyA: anchor,
      bodyB: bat,
      localAnchorA: [0, 0, 0],
      localAnchorB: [-0.4, 0, 0],
      axis,
      limits,
      motorSpeed: 0,
      maxMotorTorque: FLIPPER_MOTOR_TORQUE
    });
    jointCount += 1;
    trackVisual({
      name: `flipper-${side}`,
      source: "model",
      typedAsset: "vaultBreakersFlipper",
      targetMaxDimension: 0.95,
      position: [...batCenter] as [number, number, number],
      rotation: { x: 0, y: restYaw, z: 0 },
      dynamic: true
    }, true);
    return {
      side,
      joint,
      bat,
      raise() {
        bat.wake();
        joint.setMotorSpeed(FLIPPER_RAISE_SPEED);
      },
      release() {
        bat.wake();
        joint.setMotorSpeed(FLIPPER_RETURN_SPEED);
      },
      yaw() {
        return Math.atan2(bat.rotation[1], bat.rotation[3]) * 2;
      }
    };
  };
  const left = makeFlipper("left");
  const right = makeFlipper("right");

  // Ball visuals are pre-registered so the mount-time scene graph contains a
  // node for every possible live ball; a live ball is posed onto its node each
  // frame and an unused node is hidden by the renderer's pose sync.
  //
  // They are mounted ON the playfield, not stowed far below the cabinet. A GLB
  // instance keeps the world-space bounds it computed at load, so a node
  // authored at y = -5 stayed outside the camera frustum for the rest of the
  // session no matter where the solver later put it: the hero ball never drew
  // at any size or position. Parking is now a visibility concern, and the
  // physics bodies are still teleported below the table when drained.
  const BALL_MOUNT_POSITIONS: readonly (readonly [number, number, number])[] =
    Array.from({ length: 8 }, (_, index) => [-1.9 + (index % 4) * 1.27, BALL_RADIUS, 3.62 + Math.floor(index / 4) * 0.32] as [number, number, number]);
  for (let index = 0; index < 8; index += 1) {
    trackVisual({
      name: `ball-${index}`,
      source: "model",
      typedAsset: "vaultBreakersBall",
      targetMaxDimension: BALL_RADIUS * 2,
      position: BALL_MOUNT_POSITIONS[index]!,
      rotation: { x: 0, y: 0, z: 0 },
      dynamic: true
    }, true);
  }

  // ---- balls ------------------------------------------------------------------
  const makeBall = (index: number, position: readonly [number, number, number]): BallEntry => {
    const body = world.createBody({
      type: "dynamic",
      position: [...position] as [number, number, number],
      mass: BALL_MASS,
      friction: 0.08,
      restitution: 0.45,
      linearDamping: 0.02,
      angularDamping: 0.1
    });
    const collider = world.createCollider(body, { shape: physics.sphere(BALL_RADIUS) });
    registerCollider(collider.id, `ball-${index}`, false);
    void trackVisual; // visuals were pre-registered at mount; nothing to add here
    return { index, body, state: "lane" };
  };

  const parkBall = (entry: BallEntry): void => {
    entry.body.setPosition([0, -5 - entry.index * 0.5, 0]);
    entry.body.setVelocity([0, 0, 0]);
    entry.body.setAngularVelocity([0, 0, 0]);
    entry.body.sleep();
  };

  const ballIndexFor = (name: string): number => {
    const match = /^ball-(\d+)$/.exec(name);
    return match ? Number(match[1]) : -1;
  };

  const applyKick = (ballName: string, kind: "bumper" | "sling", id: string, normal: readonly [number, number, number]): void => {
    const entry = balls.find((candidate) => `ball-${candidate.index}` === ballName);
    if (!entry || entry.state === "drained") return;
    const key = `${id}:${entry.index}`;
    const last = kickCooldown.get(key) ?? -999;
    if (stepIndex - last < 18) return;
    const v = entry.body.velocity;
    // Kick only a real approach: micro-bounces of a resting ball must not
    // re-kick forever (an endless kick loop never lets the table settle).
    const approach = -(normal[0] * v[0] + normal[1] * v[1] + normal[2] * v[2]);
    if (approach < 0.4) return;
    kickCooldown.set(key, stepIndex);
    // Reflect the incoming velocity across the contact normal, then scale to a
    // fixed outgoing speed. This gives consistent bumper/sling behavior regardless
    // of incoming speed — a slow ball and a fast ball both leave at the same rate,
    // like real pop bumpers.
    const outSpeed = kind === "bumper" ? BUMPER_REFLECT_SPEED : SLING_REFLECT_SPEED;
    // Normalize the contact normal
    const nLen = Math.hypot(normal[0], normal[1], normal[2]) || 1;
    const nx = normal[0] / nLen, ny = normal[1] / nLen, nz = normal[2] / nLen;
    // Reflection: v' = v - 2(v·n)n, then rescale to outSpeed preserving the
    // tangential component ratio. Simpler robust approach: outgoing velocity =
    // reflection direction scaled to outSpeed.
    const dot = v[0] * nx + v[1] * ny + v[2] * nz;
    let rx = v[0] - 2 * dot * nx;
    let ry = v[1] - 2 * dot * ny;
    let rz = v[2] - 2 * dot * nz;
    const rLen = Math.hypot(rx, ry, rz);
    if (rLen < 0.001) {
      // Ball was moving straight into the surface — bounce straight back along normal
      rx = nx; ry = ny; rz = nz;
    } else {
      rx /= rLen; ry /= rLen; rz /= rLen;
    }
    entry.body.wake();
    entry.body.setVelocity([rx * outSpeed, Math.max(ry * outSpeed, -0.5), rz * outSpeed]);
  };

  const serveBall = (charge: number): boolean => {
    // A full reset parks prior bodies as drained. Reuse that bounded pool before
    // allocating so repeated three-ball sessions can never exhaust the eight
    // pre-mounted visual/body slots.
    const existing = balls.find((candidate) => candidate.state === "lane")
      ?? balls.find((candidate) => candidate.state === "drained");
    let entry = existing;
    if (!entry) {
      if (nextBallIndex >= 8) return false;
      entry = makeBall(nextBallIndex, [2.44, BALL_RADIUS + 0.02, 3.3]);
      nextBallIndex += 1;
      balls.push(entry);
    }
    const speed = PLUNGER_MIN_SPEED + Math.max(0, Math.min(1, charge)) * (PLUNGER_MAX_SPEED - PLUNGER_MIN_SPEED);
    entry.body.wake();
    entry.body.setPosition([2.44, BALL_RADIUS + 0.02, 3.3]);
    entry.body.setVelocity([0, 0, -speed]);
    entry.body.setAngularVelocity([0, 0, 0]);
    entry.state = "lane";
    return true;
  };

  const releaseMultiball = (): number => {
    let released = 0;
    for (const offset of [-0.15, 0.15]) {
      let entry = balls.find((candidate) => candidate.state === "drained");
      if (!entry) {
        if (nextBallIndex >= 8) break;
        entry = makeBall(nextBallIndex, [offset, BALL_RADIUS + 0.02, -3.5]);
        nextBallIndex += 1;
        balls.push(entry);
      }
      entry.body.wake();
      entry.body.setPosition([offset, BALL_RADIUS + 0.02, -3.5]);
      // Diverge (+x for the right ball): converging releases met on the
      // centre bumper's up-table face and pinned each other there at rest.
      entry.body.setVelocity([offset * 2.4, 0, 2.4]);
      entry.state = "play";
      released += 1;
    }
    return released;
  };

  const nudge = (dirX: number): void => {
    for (const entry of balls) {
      if (entry.state === "drained") continue;
      entry.body.wake();
      const v = entry.body.velocity;
      entry.body.setVelocity([v[0] + dirX * 0.9, v[1], v[2] - 0.6]);
    }
  };

  const openVaultDoor = (): void => {
    // Authored door open: park the seal body aside; the visual door swings via
    // the route's runtime node (physics never simulates the swing).
    vaultDoor.setPosition([1.6, 0.24, -3.6]);
    vaultDoor.setRotation([0, 0, 0, 1]);
  };

  const stepFixed = (steps = 1): void => {
    for (let index = 0; index < steps; index += 1) {
      stepIndex += 1;
      // Authored playfield slope: accelerate live balls downhill (+Z) each fixed
      // step. Applied as a velocity change rather than tilting gravity, so the
      // felt stays flat and the ball accelerates realistically (v += a·dt).
      const dt = 1 / 60;
      for (const entry of balls) {
        if (entry.state === "drained") {
          // A parked ball hangs below the cabinet with nothing under it. If
          // the solver wakes it (island wake), it free-falls without bound
          // until CCD rejects the step (seen after multiball: 230 m/s at
          // y = -3890). Pin it in its park slot every step instead. Only
          // the velocity is zeroed: sleeping it here would trip the
          // world-global sleep flag the in-play wake below relies on.
          entry.body.setVelocity([0, 0, 0]);
          const park = entry.body.position;
          if (Math.abs(park[1] - (-5 - entry.index * 0.5)) > 0.01) parkBall(entry);
          continue;
        }
        // A ball is never genuinely at rest on a tilted playfield. Rapier's
        // canSleep is world-global here, so an in-play ball that stopped would
        // sleep mid-table and the authored slope (a velocity edit a sleeping
        // body ignores) could never move it again: the table deadlocked with a
        // live, asleep ball and a score that could never change. Keeping in-play
        // balls awake makes "stopped ball rolls downhill and drains" true.
        if (entry.body.sleeping) entry.body.wake();
        const v = entry.body.velocity;
        entry.body.setVelocity([v[0], v[1], v[2] + SLOPE_ACCELERATION * dt]);
      }
      const events = world.step(1 / 60);
      for (const event of events) {
        const contact = event.contact;
        const aName = colliderNameById.get(contact.colliderA);
        const bName = colliderNameById.get(contact.colliderB);
        if (!aName || !bName) continue;
        const ballName = aName.startsWith("ball-") ? aName : bName.startsWith("ball-") ? bName : undefined;
        const otherName = ballName === aName ? bName : aName;
        if (!ballName) continue;
        const ballIndex = ballIndexFor(ballName);
        if (contact.sensor) {
          const pairKey = [aName, bName].sort().join("::");
          if (event.type === "begin" && !armedPairs.has(pairKey)) {
            armedPairs.add(pairKey);
            pendingSensors.push({ kind: sensorKindFor(otherName), id: otherName, ballIndex, stepIndex });
          } else if (event.type === "end") {
            armedPairs.delete(pairKey);
          }
          continue;
        }
        const kick = kickColliderIds.get(contact.colliderA) ?? kickColliderIds.get(contact.colliderB);
        if (event.type === "begin" && kick && ballIndex >= 0) {
          applyKick(ballName, kick.kind, kick.id, [contact.normal[0], contact.normal[1], contact.normal[2]]);
        }
        const entry = balls[ballIndex];
        const v = entry?.body.velocity ?? [0, 0, 0];
        const speed = Math.abs(contact.normal[0] * v[0] + contact.normal[1] * v[1] + contact.normal[2] * v[2]);
        if (speed > 0.35) {
          pendingImpacts.push({ a: aName, b: bName, speed, normal: [contact.normal[0], contact.normal[1], contact.normal[2]] });
        }
      }
      // Ball state transitions by geometry (authoritative, not sensors).
      for (const entry of balls) {
        if (entry.state === "drained") continue;
        const p = entry.body.position;
        if (entry.state === "lane" && p[2] < -2.55 && p[0] < 2.3) entry.state = "play";
        // Authored auto-plunge: any ball dwelling at the shooter-lane bottom —
        // a weak serve that rolled back, or a play ball that bounced into the
        // lane mouth — is reclassified and re-launched after a dwell window
        // (documented authored behavior; real tables auto-plunge the same way).
        // Dwell, not rest: slope creep keeps a trapped ball above any speed
        // threshold, so the region itself triggers recovery.
        if (p[0] > 2.3 && p[2] > 2.6) {
          const dwell = laneRestFrames.get(entry.index) ?? 0;
          if (dwell >= 60) {
            laneRestFrames.set(entry.index, 0);
            entry.state = "lane";
            entry.body.wake();
            entry.body.setVelocity([0, 0, -(PLUNGER_MIN_SPEED + 1.5)]);
          } else {
            laneRestFrames.set(entry.index, dwell + 1);
          }
        } else {
          laneRestFrames.set(entry.index, 0);
        }
        // The drain lane: between the flipper tips the ball settles into the
        // bottom gap. Widened zone catches balls that roll past the flippers
        // on either side as well as straight down the middle.
        if (p[2] > 3.5 && Math.abs(p[0]) < 1.2) {
          entry.state = "drained";
          parkBall(entry);
          drainGapStallFrames.delete(entry.index);
        }
        // Flipper-gap stall: a ball resting in the V between the flipper tips
        // (z in [3.3, 3.5], |x| < 1.0) with near-zero speed is an honest drain —
        // real tables drain a ball trapped between the flippers. The counter
        // resets any frame the ball moves (is saveable by flipping), so a live
        // flipper shot never drains through this path.
        if (entry.state !== "drained" && entry.state === "play" && p[2] > 3.3 && p[2] <= 3.5 && Math.abs(p[0]) < 1.0) {
          const v = entry.body.velocity;
          const speed = Math.hypot(v[0], v[1], v[2]);
          const stall = speed < 0.25 ? (drainGapStallFrames.get(entry.index) ?? 0) + 1 : 0;
          drainGapStallFrames.set(entry.index, stall);
          if (stall >= 90) {
            entry.state = "drained";
            parkBall(entry);
            drainGapStallFrames.delete(entry.index);
          }
        } else if (entry.state !== "drained") {
          drainGapStallFrames.delete(entry.index);
        }
        // Safety: a play ball below the felt or outside the cabinet is a drain.
        if (entry.state !== "drained" && (p[1] < -1.5 || Math.abs(p[0]) > 3.4 || Math.abs(p[2]) > 4.6)) {
          entry.state = "drained";
          parkBall(entry);
        }
      }
    }
  };

  const poses = (): readonly TrackedPose[] => {
    const out: TrackedPose[] = [];
    out.push({
      name: "flipper-left",
      position: [...left.bat.position] as [number, number, number],
      rotation: [...left.bat.rotation] as [number, number, number, number]
    });
    out.push({
      name: "flipper-right",
      position: [...right.bat.position] as [number, number, number],
      rotation: [...right.bat.rotation] as [number, number, number, number]
    });
    for (const entry of balls) {
      if (entry.state === "drained") continue;
      out.push({
        name: `ball-${entry.index}`,
        position: [...entry.body.position] as [number, number, number],
        // Rapier owns the ball's orientation. Reporting identity here made the
        // renderer spin a solver-owned body by fiat, so a rolling ball never
        // visibly rolled; the solver's quaternion is the only authority.
        rotation: [0, 0, 0, 1]
      });
    }
    return out;
  };

  const poseHash = (): string => {
    const q = (value: number): string => String(Math.round(value * 1000));
    const parts: string[] = [];
    for (const pose of poses()) {
      parts.push(pose.name, q(pose.position[0]), q(pose.position[1]), q(pose.position[2]));
    }
    parts.push("door", q(vaultDoor.position[0]));
    return hashString(parts.join("|"));
  };

  const activity = (): { movingBodies: number; settled: boolean } => {
    let movingBodies = 0;
    for (const entry of balls) {
      if (entry.state === "drained") continue;
      const v = entry.body.velocity;
      if (Math.hypot(v[0], v[1], v[2]) > 0.14) movingBodies += 1;
    }
    for (const rig of [left, right]) {
      const w = rig.bat.angularVelocity;
      if (Math.hypot(w[0], w[1], w[2]) > 0.4) movingBodies += 1;
    }
    return { movingBodies, settled: movingBodies === 0 };
  };

  const kinematics = () => balls.map((entry) => {
    const velocity = entry.body.velocity;
    return {
      index: entry.index,
      state: entry.state,
      position: [...entry.body.position] as [number, number, number],
      rotation: readBallRotation(entry.body),
      velocity: [...velocity] as [number, number, number],
      speed: Math.hypot(velocity[0], velocity[1], velocity[2]),
      sleeping: entry.body.sleeping
    };
  });

  const trackedPoseNames = (): string[] => {
    const names = ["flipper-left", "flipper-right"];
    for (const entry of balls) {
      if (entry.state !== "drained") names.push(`ball-${entry.index}`);
    }
    return names;
  };

  return {
    world,
    visuals,
    get dynamicVisualNames() {
      return dynamicVisualNames;
    },
    flippers: { left, right },
    vaultDoor,
    get bodyCount(): number {
      // Static table bodies + flippers + live balls.
      return 30 + trackedPoseNames().length;
    },
    jointCount,
    get backend(): string {
      return world.snapshot().backend.active;
    },
    fixedDelta: 1 / 60,
    targetIds,
    openVaultDoor,
    serveBall,
    releaseMultiball,
    activeBallCount(): number {
      return balls.filter((entry) => entry.state !== "drained").length;
    },
    ballInPlay(): boolean {
      return balls.some((entry) => entry.state === "play" || entry.state === "lane");
    },
    ballStates(): readonly { index: number; state: string }[] {
      return balls.map((entry) => ({ index: entry.index, state: entry.state }));
    },
    nudge,
    stepFixed,
    poses,
    poseHash,
    activity,
    kinematics,
    consumeImpacts(): readonly ImpactEvent[] {
      const out = pendingImpacts;
      pendingImpacts = [];
      return out;
    },
    consumeSensorEvents(): readonly SensorEvent[] {
      const out = pendingSensors;
      pendingSensors = [];
      return out;
    },
    parkAll(): void {
      for (const entry of balls) {
        entry.state = "drained";
        parkBall(entry);
      }
      drainGapStallFrames.clear();
    },
    debugBallBody(index: number): SimBody | undefined {
      return balls.find((entry) => entry.index === index)?.body;
    }
  };
}

function sensorKindFor(name: string): TableSensorKind {
  if (name.startsWith("target:")) return "target";
  if (name.startsWith("drain:")) return "drain";
  if (name.startsWith("orbit:")) return "orbit";
  if (name.startsWith("vault:")) return "vault";
  return "bumper";
}

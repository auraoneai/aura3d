// Courier Rush procedural traffic (§7.8: multi-part, multi-material).
//
// The generated traffic GLBs drew as shards with holes (a geometry defect,
// not a texture one), so traffic is built from Aura3D primitives instead:
// three body styles (hatchback, sedan, delivery box van), each a painted
// lower shell and roof, dark glass cabin, chrome bumpers and rims, rubber
// tyres with a hub cross, mirrors, and emissive head and tail lamps.
//
// Every part of every car shares one instanced node per (material,
// primitive), so all traffic costs TRAFFIC_PARTS.length draws however many
// cars run. Car frame: origin on the road under the body centre, +Z nose
// (the sim heading maps to yaw = PI/2 - heading, as for the van).
// Matrices are column-major T * Rz * Ry * Rx * S (the engine's node order),
// without the node size, which the compiler folds in.

export type TrafficStyle = "hatchback" | "sedan" | "boxVan";
export type TrafficPartKey = "paint" | "glass" | "chrome" | "tyre" | "rim" | "trim" | "lamp";
/** Authored part kinds; panel draws in the paint node and head/tail lamps share the lamp node, coloured per instance. */
type PartKind = TrafficPartKey | "panel" | "headLamp" | "tailLamp";

/** Which primitive each instanced part node draws. */
export const TRAFFIC_PARTS: readonly { readonly key: TrafficPartKey; readonly primitive: "box" | "cylinder" }[] = [
  { key: "paint", primitive: "box" },
  { key: "glass", primitive: "box" },
  { key: "chrome", primitive: "box" },
  { key: "tyre", primitive: "cylinder" },
  { key: "rim", primitive: "cylinder" },
  { key: "trim", primitive: "box" },
  { key: "lamp", primitive: "box" }
];

type V3 = readonly [number, number, number];
interface Part { readonly key: PartKind; readonly at: V3; readonly size: V3 }

export interface TrafficBody {
  readonly style: TrafficStyle;
  readonly length: number;
  readonly width: number;
  readonly height: number;
  readonly wheelRadius: number;
  readonly wheelWidth: number;
  /** Hub centres in the car frame, front pair first. */
  readonly hubs: readonly V3[];
  /** Static (non-wheel) parts. */
  readonly parts: readonly Part[];
}

function body(style: TrafficStyle, o: {
  length: number; width: number; sillY: number; beltY: number;
  cabin: { z: number; length: number; top: number }; cargo?: { z: number; length: number; top: number };
  wheelRadius: number; wheelbase: number; overhangShift?: number;
}): TrafficBody {
  const { length: L, width: W, sillY, beltY, cabin, wheelRadius: r } = o;
  const half = L / 2;
  const parts: Part[] = [
    // Lower shell: the painted body from the sills to the belt line.
    { key: "paint", at: [0, (sillY + beltY) / 2, 0], size: [W, beltY - sillY, L] },
    // Dark rocker strip under the doors, so the shell does not read as a floating slab.
    { key: "trim", at: [0, sillY + 0.04, 0], size: [W + 0.02, 0.06, L * 0.62] },
    // Glass cabin, a little narrower than the shell, and its painted roof and pillars.
    { key: "glass", at: [0, (beltY + cabin.top) / 2 - 0.02, cabin.z], size: [W - 0.12, cabin.top - beltY - 0.04, cabin.length] },
    { key: "paint", at: [0, cabin.top - 0.04, cabin.z], size: [W - 0.08, 0.08, cabin.length * 0.92] },
    { key: "paint", at: [0, (beltY + cabin.top) / 2, cabin.z + cabin.length / 2 - 0.05], size: [W - 0.06, cabin.top - beltY, 0.08] },
    { key: "paint", at: [0, (beltY + cabin.top) / 2, cabin.z], size: [W - 0.06, cabin.top - beltY, 0.1] },
    { key: "paint", at: [0, (beltY + cabin.top) / 2, cabin.z - cabin.length / 2 + 0.05], size: [W - 0.06, cabin.top - beltY, 0.1] },
    // Bumpers, front and rear.
    { key: "chrome", at: [0, sillY + 0.12, half + 0.04], size: [W + 0.04, 0.16, 0.12] },
    { key: "chrome", at: [0, sillY + 0.12, -half - 0.04], size: [W + 0.04, 0.16, 0.12] },
    // Mirrors on short arms at the front of the cabin.
    ...[-1, 1].map((side): Part => ({ key: "paint", at: [side * (W / 2 + 0.08), beltY + 0.1, cabin.z + cabin.length / 2 - 0.15], size: [0.16, 0.12, 0.08] })),
    // Head lamps and a lit grille strip; tail lamps wrap the rear corners.
    ...[-1, 1].flatMap((side): Part[] => [
      { key: "headLamp", at: [side * (W / 2 - 0.26), beltY - 0.14, half + 0.01], size: [0.34, 0.12, 0.04] },
      { key: "tailLamp", at: [side * (W / 2 - 0.16), beltY - 0.12, -half - 0.01], size: [0.26, 0.16, 0.04] },
      { key: "tailLamp", at: [side * (W / 2 + 0.01), beltY - 0.12, -half + 0.12], size: [0.03, 0.16, 0.22] }
    ]),
    { key: "chrome", at: [0, beltY - 0.14, half + 0.015], size: [W * 0.32, 0.08, 0.03] }
  ];
  if (o.cargo) {
    const c = o.cargo;
    // Box van: a pale cargo body on the chassis behind the cab, with a dark roll-up door seam and corner rails.
    parts.push(
      { key: "panel", at: [0, (beltY - 0.1 + c.top) / 2, c.z], size: [W + 0.04, c.top - beltY + 0.1, c.length] },
      { key: "trim", at: [0, (beltY + c.top) / 2, c.z - c.length / 2 - 0.02], size: [W * 0.86, c.top - beltY - 0.2, 0.03] },
      ...[-1, 1].map((side): Part => ({ key: "chrome", at: [side * (W / 2 + 0.03), c.top - 0.05, c.z], size: [0.04, 0.06, c.length] }))
    );
  }
  const shift = o.overhangShift ?? 0;
  const track = W / 2 - 0.12;
  const hubs: V3[] = [
    [-track, r, o.wheelbase / 2 + shift], [track, r, o.wheelbase / 2 + shift],
    [-track, r, -o.wheelbase / 2 + shift], [track, r, -o.wheelbase / 2 + shift]
  ];
  return { style, length: L, width: W, height: o.cargo ? o.cargo.top : cabin.top, wheelRadius: r, wheelWidth: 0.22, hubs, parts };
}

/** The three body styles, all within the sim's 0.95 m traffic radius across and the 4.3-5 m traffic length. */
export const TRAFFIC_BODIES: Readonly<Record<TrafficStyle, TrafficBody>> = {
  hatchback: body("hatchback", { length: 3.8, width: 1.74, sillY: 0.24, beltY: 0.86, cabin: { z: -0.3, length: 2.1, top: 1.46 }, wheelRadius: 0.31, wheelbase: 2.45 }),
  sedan: body("sedan", { length: 4.5, width: 1.8, sillY: 0.24, beltY: 0.84, cabin: { z: -0.15, length: 2.15, top: 1.42 }, wheelRadius: 0.32, wheelbase: 2.7 }),
  boxVan: body("boxVan", { length: 5.0, width: 1.96, sillY: 0.3, beltY: 1.0, cabin: { z: 1.55, length: 1.25, top: 1.72 }, cargo: { z: -0.72, length: 3.4, top: 2.45 }, wheelRadius: 0.36, wheelbase: 3.1, overhangShift: 0.1 })
};

/** Style and paint per traffic car index (cycled). Paint from the neon-night palette; box vans get a pale cargo body. */
export const TRAFFIC_STYLE_CYCLE: readonly TrafficStyle[] = ["sedan", "hatchback", "boxVan"];
export const TRAFFIC_PAINT: readonly string[] = ["#8a2234", "#1f6f86", "#d08a1e", "#3a3f8f", "#b23a7a", "#2c7a5a"];
export const TRAFFIC_PANEL = "#c9ccd2";

/** Lamp colours (sRGB, tinting the emissive too). */
export const HEAD_LAMP_COLOR = "#fff1c4";
export const TAIL_LAMP_COLOR = "#ff2a2a";

function nodeOf(kind: PartKind): TrafficPartKey {
  return kind === "panel" ? "paint" : kind === "headLamp" || kind === "tailLamp" ? "lamp" : kind;
}

export function trafficStyle(index: number): TrafficStyle {
  return TRAFFIC_STYLE_CYCLE[index % TRAFFIC_STYLE_CYCLE.length]!;
}

/** Instance count of each part node for `carCount` cars. */
export function trafficPartCounts(carCount: number): Record<TrafficPartKey, number> {
  const counts = Object.fromEntries(TRAFFIC_PARTS.map((p) => [p.key, 0])) as Record<TrafficPartKey, number>;
  for (let i = 0; i < carCount; i += 1) {
    const b = TRAFFIC_BODIES[trafficStyle(i)];
    for (const part of b.parts) counts[nodeOf(part.key)] += 1;
    counts.tyre += 4;
    counts.rim += 4;
    counts.trim += 8;
  }
  return counts;
}

/** Per-instance colours of a part node (paint per car, the cargo panel for box vans, head or tail lamp); undefined for single-colour parts. */
export function trafficPartColors(key: TrafficPartKey, carCount: number): string[] | undefined {
  if (key !== "paint" && key !== "lamp") return undefined;
  const colors: string[] = [];
  for (let i = 0; i < carCount; i += 1) {
    const b = TRAFFIC_BODIES[trafficStyle(i)];
    for (const part of b.parts) {
      if (nodeOf(part.key) !== key) continue;
      colors.push(
        part.key === "panel" ? TRAFFIC_PANEL
          : part.key === "headLamp" ? HEAD_LAMP_COLOR
          : part.key === "tailLamp" ? TAIL_LAMP_COLOR
          : TRAFFIC_PAINT[i % TRAFFIC_PAINT.length]!
      );
    }
  }
  return colors;
}

/** Drawn spin cap: a 4-spoke hub aliases at PI/2 per frame (94 rad/s at 60 fps); hold it well under that. */
export const WHEEL_SPIN_CAP = 24;

export interface TrafficCarPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Node yaw: PI/2 - sim heading. */
  readonly yaw: number;
  /** Wheel roll angle about the axle, radians (distance rolled / wheel radius). */
  readonly spin: number;
}

/** Column-major T * Ry(yaw) * T(local) * Rx(roll) * Rz(roll90) * S written at `o`. */
function writeMatrix(out: Float32Array, o: number, car: TrafficCarPose, local: V3, spin: number, axleX: boolean, size: V3, spokeTurn = 0): void {
  // Part-local basis before the car yaw: columns of Rx(spin) * Rz(axle) * Rx(spoke) * S.
  // Wheel parts: the unit cylinder (axis +Y) is turned onto the axle (+X) by Rz(-PI/2); spin and spoke angle roll about X.
  let c0: V3, c1: V3, c2: V3;
  if (axleX) {
    const a = spin + spokeTurn;
    const ca = Math.cos(a), sa = Math.sin(a);
    // Rz(-PI/2) maps +Y to +X, +X to -Y. Then Rx(a) rolls Y/Z.
    // Column for local X (scaled size[0]): Rz(-90) X = (0,-1,0) -> Rx(a): (0, -ca, -sa)
    c0 = [0, -ca * size[0], -sa * size[0]];
    // Local Y (axis, width size[1]) -> (1,0,0), unchanged by Rx.
    c1 = [size[1], 0, 0];
    // Local Z -> (0,0,1) -> Rx(a): (0, -sa, ca)
    c2 = [0, -sa * size[2], ca * size[2]];
  } else {
    c0 = [size[0], 0, 0];
    c1 = [0, size[1], 0];
    c2 = [0, 0, size[2]];
  }
  const cy = Math.cos(car.yaw), sy = Math.sin(car.yaw);
  // Ry(yaw): (x, y, z) -> (x cy + z sy, y, -x sy + z cy).
  const ry = (v: V3): V3 => [v[0] * cy + v[2] * sy, v[1], -v[0] * sy + v[2] * cy];
  const r0 = ry(c0), r1 = ry(c1), r2 = ry(c2), t = ry(local);
  out[o] = r0[0]; out[o + 1] = r0[1]; out[o + 2] = r0[2]; out[o + 3] = 0;
  out[o + 4] = r1[0]; out[o + 5] = r1[1]; out[o + 6] = r1[2]; out[o + 7] = 0;
  out[o + 8] = r2[0]; out[o + 9] = r2[1]; out[o + 10] = r2[2]; out[o + 11] = 0;
  out[o + 12] = car.x + t[0]; out[o + 13] = car.y + t[1]; out[o + 14] = car.z + t[2]; out[o + 15] = 1;
}

/** Dense matrix buffers, one per part node, sized for `carCount` cars. */
export function createTrafficMatrixBuffers(carCount: number): Record<TrafficPartKey, Float32Array> {
  const counts = trafficPartCounts(carCount);
  return Object.fromEntries(TRAFFIC_PARTS.map((p) => [p.key, new Float32Array(counts[p.key] * 16)])) as Record<TrafficPartKey, Float32Array>;
}

/**
 * Fill every part node's matrices for the cars' poses. Instance order per
 * node is car by car, parts in authored order, so it matches
 * trafficPartColors. Wheels roll about their hub on the axle (M20).
 */
export function writeTrafficMatrices(cars: readonly TrafficCarPose[], out: Record<TrafficPartKey, Float32Array>): void {
  const cursor = Object.fromEntries(TRAFFIC_PARTS.map((p) => [p.key, 0])) as Record<TrafficPartKey, number>;
  cars.forEach((car, i) => {
    const b = TRAFFIC_BODIES[trafficStyle(i)];
    for (const part of b.parts) {
      const key = nodeOf(part.key);
      writeMatrix(out[key], cursor[key] * 16, car, part.at, 0, false, part.size);
      cursor[key] += 1;
    }
    const d = b.wheelRadius * 2;
    for (const hub of b.hubs) {
      // Outer faces sit outboard of the hub: rim and spokes 2 cm proud of the tyre wall.
      const out1 = Math.sign(hub[0]);
      writeMatrix(out.tyre, cursor.tyre++ * 16, car, hub, car.spin, true, [d, b.wheelWidth, d]);
      writeMatrix(out.rim, cursor.rim++ * 16, car, [hub[0] + out1 * 0.012, hub[1], hub[2]], car.spin, true, [d * 0.62, b.wheelWidth + 0.02, d * 0.62]);
      for (const turn of [0, Math.PI / 2]) {
        // A hub cross on the rim face: two dark bars that roll with the wheel, so the spin reads.
        writeMatrix(out.trim, cursor.trim++ * 16, car, [hub[0] + out1 * 0.03, hub[1], hub[2]], car.spin, true, [d * 0.56, b.wheelWidth + 0.04, 0.06], turn);
      }
    }
  });
}

/**
 * Advance a wheel roll angle by the distance the car moved along its nose
 * (negative when it backs), with the drawn rate capped at WHEEL_SPIN_CAP.
 */
export function advanceWheelSpin(spin: number, dx: number, dz: number, yaw: number, wheelRadius: number, dt: number): number {
  const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  let delta = forward / wheelRadius;
  const cap = WHEEL_SPIN_CAP * Math.max(dt, 1e-6);
  if (delta > cap) delta = cap;
  if (delta < -cap) delta = -cap;
  return (spin + delta) % (Math.PI * 2);
}

/**
 * The shared motion smear (examples/shared/motion-comfort.ts), with a sharp area that really covers the player's drone.
 *
 * The shared version keeps a fixed box sharp, seen through the camera of the frame before and without its roll. Here the
 * hull, the lift fans and the flames are projected through this frame's camera, so the area follows boost, turns and barrel
 * rolls. Flames write no depth: a pixel of flame has the depth of the deck behind it, so the area reaches that far back.
 */
import { MotionComfort, type ComfortHost, type ComfortStatus } from "../../../examples/shared/motion-comfort";
import { IDOL_FANS, IDOL_NOZZLES } from "./art/idolModels";
import type { DroneId } from "./data";
import { placeLocalOffset } from "./view";

type V3 = readonly [number, number, number];
export interface ComfortCamera { readonly position: V3; readonly target: V3; readonly up: V3; readonly roll: number; readonly fov: number }
export interface DronePose { readonly id: DroneId; readonly at: V3; readonly pitch: number; readonly yaw: number; readonly roll: number }

/** Half width, bottom, top and half length (m) of each hull around the hover centre, from the bounds of the models. */
export const HULLS: Readonly<Record<DroneId, readonly [number, number, number, number]>> = {
  orion: [1.08, -0.28, 0.45, 1.9],
  volt: [1.79, -0.3, 1.13, 1.8],
  bastion: [2.05, -0.3, 2.24, 2.05],
  spectre: [1.88, -0.3, 0.42, 1.81],
  razor: [1.52, -0.3, 0.6, 1.93],
  nighthawk: [1.92, -0.3, 0.83, 1.93],
  wraith: [1.61, -0.3, 0.55, 1.85]
};
/** Metres of flame behind the nozzles, and how far behind the drone the deck lies that shows through it. */
const FLAME = 0.8, DECK_BEHIND = 9;
/** The shared pass is fully sharp inside these shares of the ellipse and of the depth range. */
const SHARP = 0.74, SHARP_DEPTH = 0.68;

/** Points on the outline of a drone, drone-local (x right, y up, z back). */
export function outline(id: DroneId): readonly V3[] {
  const [w, low, high, l] = HULLS[id], fan = IDOL_FANS[id], nozzle = IDOL_NOZZLES[id], tip = fan.lateral + fan.radius, points: V3[] = [];
  for (const side of [-1, 1]) {
    points.push([side * w, 0, 0], [side * w * 0.7, low, 0], [side * w * 0.6, high, 0], [side * w * 0.45, 0, -l], [side * w * 0.6, low, l], [side * w * 0.6, high * 0.8, l]);
    points.push([side * tip, fan.y, -fan.fore], [side * tip, fan.y, fan.aft], [side * (nozzle.lateral + 0.15), nozzle.y + 0.15, nozzle.back + FLAME], [side * (nozzle.lateral + 0.15), nozzle.y - 0.15, nozzle.back + FLAME]);
  }
  return points;
}
const OUTLINES = Object.fromEntries((Object.keys(HULLS) as DroneId[]).map((id) => [id, outline(id)])) as unknown as Readonly<Record<DroneId, readonly V3[]>>;

/** Centre and radii on the image plane (tangents of the view angles), and the depth range, of the ellipse round a drone. */
export interface SharpArea { x: number; y: number; rx: number; ry: number; near: number; far: number }

export class DroneComfort {
  readonly area: SharpArea = { x: 0, y: 0, rx: 0, ry: 0, near: 0, far: 0 };
  private readonly inner: MotionComfort;
  private camera: ComfortCamera = { position: [0, 3, 8], target: [0, 1, 0], up: [0, 1, 0], roll: 0, fov: 60 };
  private readonly f = [0, 0, -1];
  /** Level right and up, as the shared pass takes them, then the rolled ones of the picture. */
  private readonly r0 = [1, 0, 0];
  private readonly u0 = [0, 1, 0];
  private readonly r = [1, 0, 0];
  private readonly u = [0, 1, 0];
  private cos = 1;
  private sin = 0;
  private readonly move = [0, 0, 0];
  private readonly turn = [0, 0];
  private readonly point: [number, number, number] = [0, 0, 0];
  private readonly subject = { x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 0 };

  constructor(host: ComfortHost) {
    const post = host.post;
    this.inner = new MotionComfort({
      camera: { presented: () => this.camera },
      ...(host.diagnostics ? { diagnostics: () => host.diagnostics!() } : {}),
      ...(post ? {
        post: {
          ...(post.addPostPass ? { addPostPass: (pass) => post.addPostPass!(pass) } : {}),
          ...(post.setPassUniform ? { setPassUniform: (pass, key, value) => post.setPassUniform!(pass, key, this.rolled(key, value)) } : {})
        }
      } : {})
    });
  }

  /** Once per drawn frame, after the camera of this frame is known. `drone` null while the player has none. */
  update(dt: number, aspect: number, camera: ComfortCamera, drone: DronePose | null, travel: V3): void {
    this.camera = camera;
    this.readCamera();
    if (!drone) { this.inner.update(dt, aspect, null, travel); return; }
    this.measure(drone);
    const { area, subject, f, r0, u0 } = this, e = camera.position, depth = (area.near + area.far) / 2;
    const right = area.x * depth, up = area.y * depth;
    subject.x = e[0] + r0[0]! * right + u0[0]! * up + f[0]! * depth;
    subject.y = e[1] + r0[1]! * right + u0[1]! * up + f[1]! * depth;
    subject.z = e[2] + r0[2]! * right + u0[2]! * up + f[2]! * depth;
    subject.halfWidth = area.rx * depth; subject.halfHeight = area.ry * depth;
    subject.halfDepth = (area.far - area.near) / 2 / SHARP_DEPTH;
    this.inner.update(dt, aspect, subject, travel);
  }

  status(): ComfortStatus { return this.inner.status(); }
  dispose(): void { this.inner.dispose(); }

  private readCamera(): void {
    const { f, r0, u0, r, u } = this, { position: p, target: t, up: hint, roll } = this.camera;
    const x = t[0] - p[0], y = t[1] - p[1], z = t[2] - p[2], l = Math.hypot(x, y, z) || 1;
    f[0] = x / l; f[1] = y / l; f[2] = z / l;
    const flat = Math.hypot(f[0], f[2]) || 1e-6;
    r0[0] = -f[2] / flat; r0[2] = f[0] / flat;
    u0[0] = -f[1] * r0[2]; u0[1] = flat; u0[2] = f[1] * r0[0];
    // the engine turns the given up by the roll once more
    const angle = Math.atan2(hint[0] * r0[0] + hint[2] * r0[2], hint[0] * u0[0] + hint[1] * u0[1] + hint[2] * u0[2]) + roll;
    const c = this.cos = Math.cos(angle), s = this.sin = Math.sin(angle);
    for (let i = 0; i < 3; i++) { r[i] = r0[i]! * c - u0[i]! * s; u[i] = u0[i]! * c + r0[i]! * s; }
  }

  private measure({ id, at, pitch, yaw, roll }: DronePose): void {
    const { area, f, r, u, point: q } = this, e = this.camera.position, points = OUTLINES[id];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, near = Infinity;
    const project = (p: V3): number => {
      placeLocalOffset(at[0], at[1], at[2], pitch, yaw, roll, p[0], p[1], p[2], q);
      const dx = q[0] - e[0], dy = q[1] - e[1], dz = q[2] - e[2], depth = Math.max(0.5, dx * f[0]! + dy * f[1]! + dz * f[2]!);
      q[0] = (dx * r[0]! + dy * r[1]! + dz * r[2]!) / depth; q[1] = (dx * u[0]! + dy * u[1]! + dz * u[2]!) / depth;
      return depth;
    };
    for (const p of points) { near = Math.min(near, project(p)); x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    const w = Math.max(1e-3, (x1 - x0) / 2), h = Math.max(1e-3, (y1 - y0) / 2);
    area.x = (x0 + x1) / 2; area.y = (y0 + y1) / 2;
    let reach = 0;
    for (const p of points) { project(p); reach = Math.max(reach, Math.hypot((q[0] - area.x) / w, (q[1] - area.y) / h)); }
    area.rx = (w * reach) / SHARP; area.ry = (h * reach) / SHARP;
    area.near = Math.max(0.3, near - 0.4);
    area.far = (at[0] - e[0]) * f[0]! + (at[1] - e[1]) * f[1]! + (at[2] - e[2]) * f[2]! + DECK_BEHIND;
  }

  /** Motion along the level axes, in the axes of the rolled picture. */
  private rolled(key: string, value: number | readonly number[]): number | readonly number[] {
    const out = key === "u_move" ? this.move : key === "u_turn" ? this.turn : null;
    if (!out || typeof value === "number") return value;
    out[0] = value[0]! * this.cos - value[1]! * this.sin;
    out[1] = value[1]! * this.cos + value[0]! * this.sin;
    if (out.length > 2) out[2] = value[2]!;
    return out;
  }
}

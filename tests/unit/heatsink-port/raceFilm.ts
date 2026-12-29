import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { AUTOPLAY } from "../../../examples/heatsink-port/autoplay";
import { createBot } from "../../../examples/heatsink-port/bot";
import { HudModel } from "../../../examples/heatsink-port/hud";
import { FRAME, Race } from "../../../examples/heatsink-port/race";
import { Track } from "../../../examples/heatsink-port/track";
import { buildWorld, type WorldRuntime } from "../../../apps/showcase-heatsink-port/src/world";
import { GameFilm } from "../shape-shift-sprint/roadGameFilm";

/**
 * Films the hands-free race without a GPU: the meshes, instances and camera the world really writes, in flat colours sampled
 * from GPU pictures (build 844bc3819b), with a z-buffer, then checked by the scanner of "aura3d film qa". No GLB models, sky,
 * rock texture, road lines, post effects or smear: it shows what is where, and whether plain shapes flash as they pass.
 */
type Rgb = readonly [number, number, number];
/** Displayed colour of a face from its instance colour and how far it faces up (0..1). */
export type Skin = (tone: Rgb, up: number) => Rgb;
const flat = (r: number, g: number, b: number): Skin => () => [r, g, b];
const solid = (r: number, g: number, b: number): Skin => (_t, up) => { const k = 0.7 + 0.5 * up; return [r * k, g * k, b * k]; };
const lit: Skin = (t, up) => { const k = 0.7 + 0.5 * up; return [t[0] * k, t[1] * k, t[2] * k]; };
export const SKINS: Readonly<Record<string, Skin>> = {
  road: flat(0.08, 0.085, 0.16), "median-cliff": solid(0.5, 0.21, 0.12), rocks: solid(0.5, 0.2, 0.11), plains: solid(0.22, 0.12, 0.1), rails: flat(0.55, 0.3, 0.14),
  dividers: flat(0.08, 0.1, 0.16), arches: solid(0.12, 0.14, 0.22), "gantry-paint": solid(0.72, 0.27, 0.06), "wreck-pieces": lit, "wreck-splinters": flat(0.9, 0.5, 0.2)
};
const SKY = [0.16, 0.13, 0.3] as const, NEAR = 0.4, CHUNK = 48;

interface Mesh { readonly positions: Float32Array; readonly indices: ArrayLike<number>; readonly tones: Float32Array | null; readonly toneStride: number }
/** Bounding spheres of runs of triangles: the course is kilometres long and only a little of it is in view. */
function spheres(mesh: Mesh): Float32Array {
  const n = Math.ceil(mesh.indices.length / (CHUNK * 3)), out = new Float32Array(n * 4);
  for (let c = 0; c < n; c++) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let t = c * CHUNK * 3; t < Math.min(mesh.indices.length, (c + 1) * CHUNK * 3); t++) for (let a = 0; a < 3; a++) { const v = mesh.positions[mesh.indices[t]! * 3 + a]!; lo[a] = Math.min(lo[a]!, v); hi[a] = Math.max(hi[a]!, v); }
    for (let a = 0; a < 3; a++) out[c * 4 + a] = (lo[a]! + hi[a]!) / 2;
    out[c * 4 + 3] = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2;
  }
  return out;
}

export class RaceFilm {
  readonly width = 320;
  readonly height = 180;
  readonly bytes = new Uint8Array(this.width * this.height * 3);
  readonly scanner = new FilmScanner(this.width, this.height, 60);
  private readonly depth = new Float32Array(this.width * this.height);
  private readonly bounds = new Map<string, Float32Array>();
  private readonly poly = new Float32Array(16);

  constructor(private readonly nodes: GameFilm["nodes"], private readonly skins: Readonly<Record<string, Skin>>) {}

  /** Share of the picture that shows each node, by id. */
  readonly seen = new Map<string, number>();

  shoot(pose: ReturnType<WorldRuntime["cameraPose"]>): void {
    const { width: W, height: H, bytes, depth, seen } = this;
    for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) bytes[i * 3 + c] = encode(SKY[c]!);
    depth.fill(1e9); seen.clear();
    const owner = new Uint8Array(W * H), ids = Object.keys(this.skins);
    const f = unit([pose.look[0]! - pose.eye[0]!, pose.look[1]! - pose.eye[1]!, pose.look[2]! - pose.eye[2]!]), r = unit(cross(f, pose.up as unknown as Rgb)), u = cross(r, f), focal = H / 2 / Math.tan((pose.fovDeg * Math.PI) / 360);
    const corner = Math.atan(Math.hypot(W, H) / 2 / focal), cos = Math.cos(corner), sin = Math.sin(corner);
    ids.forEach((id, k) => {
      const node = this.nodes.get(id), raw = node?.mesh as Mesh | null | undefined;
      if (!node || !raw || !node.visible) return;
      const mesh = raw.indices.length > 0 ? raw : { ...raw, indices: Array.from({ length: raw.positions.length / 3 }, (_, i) => i) };
      const skin = this.skins[id]!;
      if (node.matrices) {
        for (let i = 0; i < node.count; i++) {
          const m = node.matrices.subarray(i * 16, i * 16 + 16);
          if (Math.hypot(m[0]!, m[1]!, m[2]!) < 0.05) continue;
          this.triangles(mesh, 0, mesh.indices.length, m, node.rgba ? [node.rgba[i * 4]!, node.rgba[i * 4 + 1]!, node.rgba[i * 4 + 2]!] : [1, 1, 1], skin, pose.eye, f, r, u, focal, owner, k + 1);
        }
        return;
      }
      let balls = this.bounds.get(id);
      if (!balls) this.bounds.set(id, balls = spheres(mesh));
      for (let c = 0; c < balls.length / 4; c++) {
        const x = balls[c * 4]! - pose.eye[0]!, y = balls[c * 4 + 1]! - pose.eye[1]!, z = balls[c * 4 + 2]! - pose.eye[2]!, ball = balls[c * 4 + 3]!, along = x * f[0] + y * f[1] + z * f[2];
        if (along < -ball || along > 900 + ball || Math.sqrt(Math.max(0, x * x + y * y + z * z - along * along)) * cos - along * sin > ball) continue;
        this.triangles(mesh, c * CHUNK * 3, Math.min(mesh.indices.length, (c + 1) * CHUNK * 3), null, [1, 1, 1], skin, pose.eye, f, r, u, focal, owner, k + 1);
      }
    });
    const count = new Uint32Array(ids.length + 1);
    for (const o of owner) count[o]!++;
    ids.forEach((id, k) => seen.set(id, count[k + 1]! / (W * H)));
    this.scanner.push(bytes);
  }

  private triangles(mesh: Mesh, from: number, to: number, m: Float32Array | null, tone: Rgb, skin: Skin, eye: readonly number[], f: Rgb, r: Rgb, u: Rgb, focal: number, owner: Uint8Array, id: number): void {
    const { width: W, height: H, bytes, depth, poly } = this, w = [0, 0, 0, 0, 0, 0, 0, 0, 0], v = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let t = from; t < to; t += 3) {
      for (let k = 0; k < 3; k++) {
        const i = mesh.indices[t + k]! * 3, x = mesh.positions[i]!, y = mesh.positions[i + 1]!, z = mesh.positions[i + 2]!;
        const a = m ? m[0]! * x + m[4]! * y + m[8]! * z + m[12]! : x, b = m ? m[1]! * x + m[5]! * y + m[9]! * z + m[13]! : y, c = m ? m[2]! * x + m[6]! * y + m[10]! * z + m[14]! : z;
        w[k * 3] = a; w[k * 3 + 1] = b; w[k * 3 + 2] = c;
        const dx = a - eye[0]!, dy = b - eye[1]!, dz = c - eye[2]!;
        v[k * 3] = dx * r[0] + dy * r[1] + dz * r[2]; v[k * 3 + 1] = dx * u[0] + dy * u[1] + dz * u[2]; v[k * 3 + 2] = dx * f[0] + dy * f[1] + dz * f[2];
      }
      if (v[2]! < NEAR && v[5]! < NEAR && v[8]! < NEAR) continue;
      // Clip against the near plane: 3 or 4 corners as (screen x, screen y, 1 / depth).
      let n = 0;
      for (let k = 0; k < 3; k++) {
        const a = k * 3, b = ((k + 1) % 3) * 3, za = v[a + 2]!, zb = v[b + 2]!;
        if (za >= NEAR) { poly[n * 3] = W / 2 + (focal * v[a]!) / za; poly[n * 3 + 1] = H / 2 - (focal * v[a + 1]!) / za; poly[n * 3 + 2] = 1 / za; n++; }
        if ((za >= NEAR) !== (zb >= NEAR)) { const q = (NEAR - za) / (zb - za); poly[n * 3] = W / 2 + (focal * (v[a]! + (v[b]! - v[a]!) * q)) / NEAR; poly[n * 3 + 1] = H / 2 - (focal * (v[a + 1]! + (v[b + 1]! - v[a + 1]!) * q)) / NEAR; poly[n * 3 + 2] = 1 / NEAR; n++; }
      }
      const normal = unit(cross([w[3]! - w[0]!, w[4]! - w[1]!, w[5]! - w[2]!], [w[6]! - w[0]!, w[7]! - w[1]!, w[8]! - w[2]!])), T = mesh.tones, q = mesh.indices[t]! * mesh.toneStride;
      const colour = skin(T ? [T[q]! * tone[0], T[q + 1]! * tone[1], T[q + 2]! * tone[2]] : tone, Math.abs(normal[1])).map(encode);
      for (let k = 1; k + 1 < n; k++) {
        const [ax, ay, az] = [poly[0]!, poly[1]!, poly[2]!], [bx, by, bz] = [poly[k * 3]!, poly[k * 3 + 1]!, poly[k * 3 + 2]!], [cx, cy, cz] = [poly[k * 3 + 3]!, poly[k * 3 + 4]!, poly[k * 3 + 5]!];
        const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if (Math.abs(area) < 1e-6) continue;
        const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(W - 1, Math.floor(Math.max(ax, bx, cx) - 0.5)), y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(H - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const px = x + 0.5 - ax, py = y + 0.5 - ay, s = (px * (cy - ay) - (cx - ax) * py) / area, e = ((bx - ax) * py - px * (by - ay)) / area;
          if (s < 0 || e < 0 || s + e > 1) continue;
          const z = 1 / (az + (bz - az) * s + (cz - az) * e), i = y * W + x;
          if (z >= depth[i]!) continue;
          depth[i] = z; owner[i] = id;
          bytes[i * 3] = colour[0]!; bytes[i * 3 + 1] = colour[1]!; bytes[i * 3 + 2] = colour[2]!;
        }
      }
    }
  }
}

const cross = (a: Rgb, b: Rgb): Rgb => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Rgb): Rgb => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const encode = (v: number): number => { const c = Math.min(1, Math.max(0, v)); return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)); };

/** `from` and `to` are race seconds since the first frame (the 3.2 s countdown included). */
export function raceFilm(options: { readonly from: number; readonly to: number; readonly skins?: Readonly<Record<string, Skin>>; readonly each?: (film: RaceFilm, second: number, runtime: WorldRuntime, race: Race) => void }) {
  const track = new Track(), race = new Race(track), bot = createBot({ speed: AUTOPLAY.speed }), hud = new HudModel();
  const world = buildWorld(track, "high", "?look=twilight"), mount = new GameFilm(world.scene.toJSON() as never, { paints: [], background: () => [0, 0, 0] });
  const runtime = world.bind(mount.app), film = new RaceFilm(mount.nodes, options.skins ?? SKINS);
  for (let f = 0; f < options.to * 60; f++) {
    race.frame(FRAME, bot(race));
    // The world only has to follow for the last seconds before the film starts.
    if (f < (options.from - 8) * 60) continue;
    runtime.update(race, hud.update(FRAME, race), FRAME, f / 60, 16 / 9);
    if (f < options.from * 60) continue;
    film.shoot(runtime.cameraPose());
    options.each?.(film, f / 60, runtime, race);
  }
  const report = film.scanner.finish("race"), bad = report.flash.spans.filter((s) => s.violation);
  return { spans: bad, seconds: bad.reduce((n, s) => n + s.endFrame - s.startFrame + 1, 0) / 60, peak: report.flash.peakGeneral, area: Math.max(0, ...report.flash.spans.map((s) => s.peakAreaFraction)) };
}

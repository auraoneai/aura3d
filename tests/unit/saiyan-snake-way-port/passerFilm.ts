import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { createAutoplay } from "../../../examples/saiyan-snake-way-port/autoplay";
import { STEP, createRun, stepRun } from "../../../examples/saiyan-snake-way-port/sim";
import { buildWorld } from "../../../examples/saiyan-snake-way-port/world";

/**
 * Runs the real world runtime with the real autopilot and draws what comes towards the runner on the road (spirits, orbs,
 * ogres, barriers, carts) as plain shapes, at brightness measured in GPU frames, over a still road and sky. The picture goes
 * through the scanner of "aura3d film qa". Scenery, shadows, clouds, rubble and effects are left out.
 */
const W = 160, H = 90, FPS = 60;
const code = (v: number): number => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
/** Half width, height and brightness of the shapes drawn for one entity type. */
const SHAPES: Readonly<Record<string, readonly [number, number, number]>> = { oni: [1.6, 3.2, 0.06], barrier: [1.5, 2.2, 0.08], arch: [1.1, 4, 0.08], sweeper: [1.5, 2, 0.08], feast: [1, 1.5, 0.12] };
const GLOWS: Readonly<Record<string, readonly [number, number, number]>> = { "inst-soul-0": [0.74, 0.9, 0.42], "inst-orb-0": [0.6, 0.55, 0.6] };

interface Camera { position: number[]; target: number[]; up: number[]; fov: number }
export interface PasserFilm { readonly area: number; readonly seconds: number; readonly at: readonly string[] }

/** Centre, half width and height (m) of a gate's posts, and their brightness. */
const POST = [6.4, 0.9, 14, 0.05] as const;

/** `gates`: also draw the posts of the torii gates, the ogre's club beside his body and the pale panel of a barrier. */
export function passerFilm(from: number, to: number, only: RegExp = /./, gates = false): PasserFilm {
  const at = new Map<string, number[]>(), turned = new Map<string, number[]>(), shown = new Map<string, boolean>(), size = new Map<string, number>(), many = new Map<string, { data: Float32Array; count: number }>(), handles = new Map<string, unknown>();
  let camera: Camera = { position: [0, 0, 0], target: [0, 0, -1], up: [0, 1, 0], fov: 62 };
  const handle = (id: string): unknown => {
    let h = handles.get(id);
    if (h) return h;
    h = new Proxy({}, { get: (_t, key) => key === "setPosition" ? (x: number, y: number, z: number) => { at.set(id, [x, y, z]); return h; }
      : key === "setRotation" ? (x: number, y: number, z: number) => { turned.set(id, [x, y, z]); return h; }
      : key === "setVisible" ? (on: boolean) => { shown.set(id, on); return h; }
        : key === "setScale" ? (s: number | number[]) => { size.set(id, typeof s === "number" ? s : s[0]!); return h; }
          : key === "setInstanceMatrices" ? (data: Float32Array, count: number) => { many.set(id, { data, count }); return h; }
            : key === "position" || key === "rotation" ? [0, 0, 0] : key === "visible" ? true : () => h });
    handles.set(id, h);
    return h;
  };
  const app = { scene: {}, camera: { setPose: (pose: Camera) => { camera = pose; } }, diagnostics: () => ({ backend: "webgpu" }), nodes: { require: handle, get: handle, has: () => false, remove: () => undefined, add: (n: { toJSON(): { runtime?: { id?: string } } }) => handle(n.toJSON().runtime!.id!) } };
  const runtime = buildWorld({ look: { mode: "script", pinnedStage: null } }).bind(app as never), run = createRun(), pilot = createAutoplay();
  const scanner = new FilmScanner(W, H, FPS), rgb = new Uint8Array(W * H * 3), light = new Float32Array(W * H);
  for (let i = 0; i < to * FPS; i++) {
    stepRun(run, pilot.next(run), STEP);
    runtime.update(run, STEP, i / FPS, 16 / 9);
    if (i < from * FPS) continue;
    const f = camera.target.map((v, k) => v - camera.position[k]!), l = Math.hypot(...f), z = f.map((v) => v / l), cross = (a: number[], b: number[]): number[] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
    const r0 = cross(z, camera.up), rl = Math.hypot(...r0), r = r0.map((v) => v / rl), u = cross(r, z), focal = H / 2 / Math.tan((camera.fov * Math.PI) / 360);
    for (let y = 0; y < H; y++) light.fill(y < H * 0.45 ? 0.3 : 0.2, y * W, (y + 1) * W);
    const shapes: { depth: number; x: number; y: number; w: number; h: number; light: number; round: boolean }[] = [];
    const put = (p: ArrayLike<number>, w: number, h: number, v: number, round: boolean): void => {
      const q = [0, 1, 2].map((k) => p[k]! - camera.position[k]!), along = (a: number[]): number => q[0]! * a[0]! + q[1]! * a[1]! + q[2]! * a[2]!, depth = along(z);
      if (depth > 0.5 && depth < 80) shapes.push({ depth, x: W / 2 + (focal * along(r)) / depth, y: H / 2 - (focal * along(u)) / depth, w: (focal * w) / depth, h: (focal * h) / depth, light: v, round });
    };
    for (const [id, [w, h, v]] of Object.entries(GLOWS)) {
      if (!only.test(id)) continue;
      const buf = many.get(id);
      for (let k = 0; buf && k < buf.count; k++) { const s = Math.hypot(buf.data[k * 16]!, buf.data[k * 16 + 1]!, buf.data[k * 16 + 2]!); if (s > 0.01) put(buf.data.subarray(k * 16 + 12, k * 16 + 15), w * s, h * s, v, true); }
    }
    for (const [id, p] of at) {
      const shape = /^ent-(\w+)-\d+-0$/.exec(id), s = size.get(id) ?? 1;
      if (shape && only.test(id) && shown.get(id) !== false && SHAPES[shape[1]!]) put(p, SHAPES[shape[1]!]![0] * s * (gates && shape[1] === "oni" ? 0.6 : 1), (SHAPES[shape[1]!]![1] * s) / 2, SHAPES[shape[1]!]![2], false);
      if (gates && shape && shown.get(id) !== false && (shape[1] === "oni" || shape[1] === "barrier")) {
        const club = shape[1] === "oni", dx = club ? -1.55 * s : 0;
        put(p.map((v, k) => v + r[k]! * dx + u[k]! * (club ? 0.6 * s : 0) - z[k]! * 0.05), club ? 0.32 * s : 1.05, club ? 1.5 * s : 0.5, club ? 0.05 : 0.2, false);
      }
    }
    if (gates) for (const [id, p] of at) if (/^torii-\d+$/.test(id) && shown.get(id) !== false) {
      const [rx, ry, rz] = (turned.get(id) ?? [0, 0, 0]) as [number, number, number], cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
      const right = [cz * cy, sz * cy, -sy], above = [cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx];
      for (const side of [-1, 1]) put(p.map((v, k) => v + right[k]! * side * POST[0] + above[k]! * (POST[2] / 2)), POST[1], POST[2] / 2, POST[3], false);
    }
    for (const s of shapes.sort((a, b) => b.depth - a.depth)) for (let y = Math.max(0, Math.round(s.y - s.h)); y < Math.min(H, s.y + s.h); y++) for (let x = Math.max(0, Math.round(s.x - s.w)); x < Math.min(W, s.x + s.w); x++) {
      if (!s.round || ((x + 0.5 - s.x) / s.w) ** 2 + ((y + 0.5 - s.y) / s.h) ** 2 <= 1) light[y * W + x] = s.light;
    }
    for (let k = 0; k < W * H; k++) rgb[k * 3] = rgb[k * 3 + 1] = rgb[k * 3 + 2] = code(light[k]!);
    scanner.push(rgb);
  }
  const spans = scanner.finish("passers").flash.spans.filter((s) => s.kind === "general"), bad = spans.filter((s) => s.violation);
  return { area: Math.max(0, ...spans.map((s) => s.peakAreaFraction)), seconds: bad.reduce((sum, s) => sum + (s.endFrame - s.startFrame + 1) / FPS, 0), at: bad.map((s) => (from + s.startFrame / FPS).toFixed(1)) };
}

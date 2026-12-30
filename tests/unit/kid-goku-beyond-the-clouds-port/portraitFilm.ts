import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { createAutopilot } from "../../../examples/kid-goku-beyond-the-clouds-port/autopilot";
import { CUMULUS_RIDGE } from "../../../examples/kid-goku-beyond-the-clouds-port/chapter";
import { Game } from "../../../examples/kid-goku-beyond-the-clouds-port/game";
import { buildWorld } from "../../../examples/kid-goku-beyond-the-clouds-port/world";

/**
 * A phone-shaped film of what flashed on a GPU: the ride log, the marks on the track and the wyverns, as the real world runtime
 * places them in the autopilot's run, drawn as flat shapes at brightness measured in GPU frames over a still road, cliff and
 * sky. Coins, dust, effects and textures are left out, so it compares versions; it is not the finished picture.
 */
const W = 120, H = 260, FPS = 60, ROAD = 0.35, SKY = 0.42, LOG = 0.09, WYVERN = 0.1;
type V = readonly number[];
const dot = (a: V, b: V): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!, unit = (v: V): number[] => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };
const cross = (a: V, b: V): number[] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const turn = ([x, y, z]: V, v: V): number[] => {
  const cx = Math.cos(x!), sx = Math.sin(x!), cy = Math.cos(y!), sy = Math.sin(y!), cz = Math.cos(z!), sz = Math.sin(z!), [a, b, c] = v as [number, number, number];
  return [cz * cy * a + (cz * sy * sx - sz * cx) * b + (cz * sy * cx + sz * sx) * c, sz * cy * a + (sz * sy * sx + cz * cx) * b + (sz * sy * cx - cz * sx) * c, -sy * a + cy * sx * b + cy * cx * c];
};
const code = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
/** One wing: root, two joints and the trailing points, per unit of scale; the flyer's span is 3.9 (art/flyerPath.ts FLYER_BOX). */
const WING: readonly V[] = [[0, 0.5, 0.35], [1.1, 0.95, 0.4], [1.94, 0.6, 0], [1.2, 0.35, -0.45], [0, 0.35, -0.4]];

export interface PhoneFilm { readonly area: number; readonly seconds: number }

/** Films the run from `from` to `to` seconds; `only` picks what is drawn. */
export function phoneFilm(from: number, to: number, only: RegExp = /./): PhoneFilm {
  const at = new Map<string, V>(), spin = new Map<string, V>(), size = new Map<string, V>(), hidden = new Set<string>(), marks = new Map<string, { position: Float32Array; color: Float32Array; indices: ArrayLike<number> }>(), handles = new Map<string, unknown>();
  let camera = { position: [0, 0, 0] as V, target: [0, 0, -1] as V, fov: 62 };
  const handle = (id: string): unknown => {
    let h = handles.get(id);
    if (h) return h;
    h = new Proxy({}, { get: (_t, key) => key === "setPosition" ? (...p: number[]) => { at.set(id, p); return h; }
      : key === "setRotation" ? (...p: number[]) => { spin.set(id, p); return h; }
        : key === "setScale" ? (s: number | V) => { size.set(id, typeof s === "number" ? [s, s, s] : s); return h; }
          : key === "setVisible" ? (on: boolean) => { if (on) hidden.delete(id); else hidden.add(id); return h; }
            : key === "updateAttribute" ? (name: string, u: { array: Float32Array; offset: number }) => { const m = marks.get(id); if (m && name === "position") m.position.set(u.array, u.offset * 3); if (m && name === "color") m.color.set(u.array, u.offset * 4); return h; }
              : key === "position" || key === "rotation" ? [0, 0, 0] : key === "visible" ? true : key === "then" ? undefined : () => h });
    handles.set(id, h);
    return h;
  };
  const app = {
    scene: {}, camera: { setPose: (p: typeof camera) => { camera = p; } }, diagnostics: () => ({ backend: "webgpu" }), quality: { tier: "high" },
    nodes: { require: handle, get: handle, has: () => false, remove: () => undefined, add: (n: { toJSON(): { runtime?: { id?: string }; geometry?: { positions: ArrayLike<number>; colors?: ArrayLike<number>; indices: ArrayLike<number> } } }) => {
      const json = n.toJSON(), id = json.runtime?.id ?? "added", g = json.geometry;
      if (/^track-(grooves|prints|craters)$/.test(id) && g) marks.set(id, { position: Float32Array.from(g.positions), color: Float32Array.from(g.colors ?? []), indices: g.indices });
      return handle(id);
    } }
  };
  const runtime = buildWorld(CUMULUS_RIDGE, undefined, undefined).bind(app as never), game = new Game(CUMULUS_RIDGE, 0, 0), pilot = createAutopilot(true);
  const scanner = new FilmScanner(W, H, FPS), rgb = new Uint8Array(W * H * 3), light = new Float32Array(W * H);
  for (let i = 0; i < to * FPS; i++) {
    pilot.tick(game, 1 / FPS);
    runtime.update(game, 1 / FPS, W / H, game.frame(1 / FPS, pilot.input(game)));
    if (i < from * FPS) continue;
    const f = unit(camera.target.map((v, k) => v - camera.position[k]!)), r = unit(cross(f, [0, 1, 0])), u = cross(r, f), focal = H / 2 / Math.tan((camera.fov * Math.PI) / 360);
    const see = (p: V): V => { const q = p.map((v, k) => v - camera.position[k]!), z = dot(q, f); return [W / 2 + (focal * dot(q, r)) / Math.max(z, 0.3), H / 2 - (focal * dot(q, u)) / Math.max(z, 0.3), z]; };
    const horizon = H / 2 + focal * (f[1]! / Math.hypot(f[0]!, f[2]!));
    for (let y = 0; y < H; y++) light.fill(y < horizon ? SKY : ROAD, y * W, (y + 1) * W);
    const fill = (a: V, b: V, c: V, value: (w0: number, w1: number, w2: number) => readonly [number, number]): void => {
      if (a[2]! < 0.3 || b[2]! < 0.3 || c[2]! < 0.3) return;
      const area = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
      if (Math.abs(area) < 1e-6) return;
      for (let y = Math.max(0, Math.floor(Math.min(a[1]!, b[1]!, c[1]!))); y < Math.min(H, Math.max(a[1]!, b[1]!, c[1]!) + 1); y++) for (let x = Math.max(0, Math.floor(Math.min(a[0]!, b[0]!, c[0]!))); x < Math.min(W, Math.max(a[0]!, b[0]!, c[0]!) + 1); x++) {
        const px = x + 0.5, py = y + 0.5, w1 = ((px - a[0]!) * (c[1]! - a[1]!) - (py - a[1]!) * (c[0]! - a[0]!)) / area, w2 = ((b[0]! - a[0]!) * (py - a[1]!) - (b[1]! - a[1]!) * (px - a[0]!)) / area, w0 = 1 - w1 - w2;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const [v, cover] = value(w0, w1, w2);
        light[y * W + x] = light[y * W + x]! * (1 - cover) + v * cover;
      }
    };
    for (const [id, m] of marks) if (only.test(id)) for (let k = 0; k < m.indices.length; k += 3) {
      const [a, b, c] = [m.indices[k]!, m.indices[k + 1]!, m.indices[k + 2]!];
      if (m.position[a * 3 + 1]! < -800 || m.color[a * 4 + 3]! + m.color[b * 4 + 3]! + m.color[c * 4 + 3]! === 0) continue;
      const [p, q, s] = [a, b, c].map((v) => see(m.position.subarray(v * 3, v * 3 + 3) as unknown as V)) as [V, V, V];
      if (Math.min(p[2]!, q[2]!, s[2]!) > 40) continue;
      // prints and craters had 0.2 to 0.35 of the road's light in GPU frames, whatever their shade
      fill(p, q, s, (w0, w1, w2) => [id === "track-grooves" ? Math.min(0.6, ROAD * Math.max(0.05, w0 * m.color[a * 4]! + w1 * m.color[b * 4]! + w2 * m.color[c * 4]!) ** 1.75) : ROAD * 0.27, w0 * m.color[a * 4 + 3]! + w1 * m.color[b * 4 + 3]! + w2 * m.color[c * 4 + 3]!]);
    }
    const solid = (points: readonly V[], v: number): void => { const p = points.map(see); for (let k = 1; k + 1 < p.length; k++) fill(p[0]!, p[k]!, p[k + 1]!, () => [v, 1]); };
    const log = at.get("ride-log");
    if (log && !hidden.has("ride-log") && only.test("ride-log")) {
      const [sx, sy] = size.get("ride-log") ?? [1, 1], ring = (x: number): number[][] => Array.from({ length: 10 }, (_, k) => [log[0]! + x * sx!, log[1]! + Math.sin((k / 10) * Math.PI * 2) * sy!, log[2]! + Math.cos((k / 10) * Math.PI * 2) * sy!]);
      const a = ring(-3.1), b = ring(3.1);
      for (let k = 0; k < 10; k++) { const n = (k + 1) % 10; if (Math.max(a[k]![1]!, a[n]![1]!) > log[1]! - 0.99) solid([a[k]!, a[n]!, b[n]!, b[k]!], LOG); }
      solid(a, LOG); solid(b, LOG);
    }
    for (const [id, p] of at) if (/^ptera-body-/.test(id) && !hidden.has(id) && only.test(id)) {
      const [k] = size.get(id) ?? [1], e = spin.get(id) ?? [0, 0, 0];
      for (const side of [-1, 1]) solid(WING.map(([x, y, z]) => turn(e, [side * x! * k!, y! * k!, z! * k!]).map((c, n) => c + p[n]!)), WYVERN);
      solid([[-0.25, 0, -0.7], [0.25, 0, -0.7], [0.3, 1.2, 0.4], [0.15, 1.7, 1.8], [-0.15, 1.7, 1.8], [-0.3, 1.2, 0.4]].map((v) => turn(e, v.map((c) => c * k!)).map((c, n) => c + p[n]!)), WYVERN);
    }
    for (let k = 0; k < W * H; k++) rgb[k * 3] = rgb[k * 3 + 1] = rgb[k * 3 + 2] = code(light[k]!);
    scanner.push(rgb);
  }
  const spans = scanner.finish("phone").flash.spans.filter((s) => s.kind === "general");
  return { area: Math.max(0, ...spans.map((s) => s.peakAreaFraction)), seconds: spans.filter((s) => s.violation).reduce((n, s) => n + s.endFrame - s.startFrame + 1, 0) / FPS };
}

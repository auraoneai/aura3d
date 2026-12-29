import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";

/**
 * Films a mounted road game without a GPU: the geometry, transforms and camera that `world.update` really writes, drawn with
 * flat colours by a small z-buffer rasteriser, then checked by the scanner of "aura3d film qa".
 *
 * It has no GLB models, post effects or reflections, and the colours are samples of real GPU frames, so a pass here is not a
 * pass of the game. It is for finding which part flashes, and for keeping a part that was calmed from flashing again.
 */
export type Rgb = readonly [number, number, number];
type Mat = Float64Array;

/** Colour of a point in displayed linear light; `null` draws nothing. Alpha 0..1. */
export type Paint = (at: { x: number; y: number; z: number; localZ: number; tone: Rgb; up: number }) => readonly [number, number, number, number] | null;

interface Mesh { positions: Float32Array; indices: ArrayLike<number>; tones: Float32Array | null; toneStride: number }
interface Item { id: string; parents: Handle[]; own: Handle; mesh: Mesh; base: Rgb; casts: boolean }

const HALF = 0.5;
const CUBE = (() => {
  const p: number[] = [], i: number[] = [];
  for (const [a, s] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]] as const) {
    const b = p.length / 3, u = (a + 1) % 3, v = (a + 2) % 3;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) { const q = [0, 0, 0]; q[a] = s * HALF; q[u] = x * HALF; q[v] = y * HALF; p.push(...q); }
    i.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  return { positions: Float32Array.from(p), indices: i };
})();

const identity = (): Mat => Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function multiply(a: Mat, b: ArrayLike<number>): Mat {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
}
const vec3 = (v: unknown, fallback: number): number[] => (typeof v === "number" ? [v, v, v] : Array.isArray(v) ? (v as number[]).slice() : [fallback, fallback, fallback]);

class Handle {
  position: number[]; rotation: number[]; scale: number[]; visible = true;
  matrices: Float32Array | null = null; rgba: Float32Array | null = null; count = 0;
  readonly uniforms: Record<string, unknown> = {};
  mesh: Mesh | null = null;
  constructor(node: Record<string, any>) {
    this.position = vec3(node.position, 0); this.rotation = vec3(node.rotation, 0); this.scale = vec3(node.scale, 1);
    if (node.primitive && node.primitive !== "custom") { const size = vec3(node.size, 1); this.scale = this.scale.map((s, i) => s * size[i]!); }
  }
  matrix(): Mat {
    const [x, y, z] = this.rotation as [number, number, number], cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z), s = this.scale;
    return Float64Array.from([
      cz * cy * s[0]!, sz * cy * s[0]!, -sy * s[0]!, 0,
      (cz * sy * sx - sz * cx) * s[1]!, (sz * sy * sx + cz * cx) * s[1]!, cy * sx * s[1]!, 0,
      (cz * sy * cx + sz * sx) * s[2]!, (sz * sy * cx - cz * sx) * s[2]!, cy * cx * s[2]!, 0,
      this.position[0]!, this.position[1]!, this.position[2]!, 1]);
  }
}

export interface FilmOptions {
  /** Pixels of a frame, 320 x 180 unless given. */
  readonly size?: readonly [number, number];
  /** Colour by node id; the first matching prefix wins. Nodes without one are left out. */
  readonly paints: readonly (readonly [string, Paint])[];
  readonly background: (v: number) => Rgb;
  /** Ids (prefixes) to leave out, to see what they add. */
  readonly without?: readonly string[];
  /** Id of blocks that may cast a shadow, its length along x and z per metre of height, and its darkness. */
  readonly blockShadow?: readonly [string, number, number, number];
}

export class GameFilm {
  readonly width: number;
  readonly height: number;
  readonly nodes = new Map<string, Handle>();
  readonly app: any;
  private readonly items: Item[] = [];
  private readonly rgb: Float32Array;
  private readonly depth: Float32Array;
  private readonly bytes: Uint8Array;
  private readonly scanner: FilmScanner;
  private pose = { position: [0, 5, 9], target: [0, 0, -10], up: [0, 1, 0], fov: 55 };
  private screen = new Float32Array(0);
  private readonly codes = new Uint8Array(4097);

  constructor(scene: { readonly nodes: readonly unknown[] }, private readonly options: FilmOptions) {
    [this.width, this.height] = options.size ?? [320, 180];
    this.rgb = new Float32Array(this.width * this.height * 3); this.depth = new Float32Array(this.width * this.height); this.bytes = new Uint8Array(this.width * this.height * 3);
    this.scanner = new FilmScanner(this.width, this.height, 60);
    for (let i = 0; i <= 4096; i++) { const v = i / 4096; this.codes[i] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); }
    for (const node of scene.nodes) this.add(node as Record<string, any>, []);
    const missing = (): any => new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : missing()), apply: () => missing() });
    const wrap = (id: string): any => {
      const h = this.nodes.get(id);
      if (!h) return missing();
      const self: any = {
        setPosition: (x: number, y: number, z: number) => { h.position = [x, y, z]; return self; },
        setRotation: (x: number, y: number, z: number) => { h.rotation = [x, y, z]; return self; },
        setScale: (s: unknown) => { h.scale = vec3(s, 1); return self; },
        setVisible: (v: boolean) => { h.visible = v; return self; },
        setUniform: (n: string, v: unknown) => { h.uniforms[n] = v; return self; },
        setInstanceMatrices: (m: Float32Array, n: number, c?: Float32Array) => { h.matrices = m.slice(0, n * 16); h.rgba = c ? c.slice(0, n * 4) : null; h.count = n; return self; },
        setInstances: () => self, setText: () => self, setAnimation: () => self, setAnimationPose: () => self,
        updateAttribute: (n: string, u: { array: Float32Array; offset?: number }) => {
          if (h.mesh && n === "position") h.mesh.positions.set(u.array, (u.offset ?? 0) * 3);
          if (h.mesh?.tones && (n === "tone" || n === "color")) h.mesh.tones.set(u.array, (u.offset ?? 0) * h.mesh.toneStride);
          return self;
        }
      };
      return new Proxy(self, { get: (t, k) => (k in t ? t[k] : missing()) });
    };
    this.app = { nodes: { require: wrap, get: (id: string) => (this.nodes.has(id) ? wrap(id) : undefined) }, camera: { setPose: (p: any) => { this.pose = { ...this.pose, ...p }; } }, post: undefined };
  }

  private add(node: Record<string, any>, parents: Handle[]): void {
    const own = new Handle(node), id: string = node.runtime?.id ?? node.name ?? "";
    if (node.runtime?.id) this.nodes.set(node.runtime.id, own);
    if (node.kind === "group") { for (const child of node.children ?? []) this.add(child, [...parents, own]); return; }
    if (node.kind !== "primitive") return;
    const g = node.primitive === "custom" ? node.geometry : CUBE;
    if (!g?.positions) return;
    const tone = g.attributes?.tone?.data ?? g.colors ?? null;
    const mesh: Mesh = { positions: Float32Array.from(g.positions), indices: g.indices ?? Array.from({ length: g.positions.length / 3 }, (_, i) => i), tones: tone ? Float32Array.from(tone) : null, toneStride: g.attributes?.tone ? 3 : 4 };
    own.mesh = mesh;
    if (node.instances?.length) { own.matrices = new Float32Array(0); own.count = 0; }
    const hex = /^#([0-9a-f]{6})$/i.exec(String(node.material?.color ?? "")), v = hex ? parseInt(hex[1]!, 16) : 0xffffff;
    const lin = (c: number): number => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
    this.items.push({ id: [...parents.map((p) => this.idOf(p)), id].filter(Boolean).join("/"), parents, own, mesh, casts: node.castShadow !== false, base: [lin(v >> 16), lin((v >> 8) & 255), lin(v & 255)] });
  }
  private idOf(h: Handle): string { for (const [id, n] of this.nodes) if (n === h) return id; return ""; }

  /** Draws the present state and hands it to the scanner. */
  shoot(): void {
    const { width: W, height: H, rgb, depth, pose, options } = this;
    for (let y = 0; y < H; y++) { const c = options.background(y / H); for (let x = 0; x < W; x++) { const o = (y * W + x) * 3; rgb[o] = c[0]; rgb[o + 1] = c[1]; rgb[o + 2] = c[2]; } }
    depth.fill(Infinity);
    const f = pose.target.map((t, i) => t - pose.position[i]!), fl = Math.hypot(...f) || 1; for (let i = 0; i < 3; i++) f[i]! /= fl;
    const r = [f[1]! * pose.up[2]! - f[2]! * pose.up[1]!, f[2]! * pose.up[0]! - f[0]! * pose.up[2]!, f[0]! * pose.up[1]! - f[1]! * pose.up[0]!], rl = Math.hypot(...r) || 1; for (let i = 0; i < 3; i++) r[i]! /= rl;
    const u = [r[1]! * f[2]! - r[2]! * f[1]!, r[2]! * f[0]! - r[0]! * f[2]!, r[0]! * f[1]! - r[1]! * f[0]!];
    const view = { f, r, u, focal: H / 2 / Math.tan((pose.fov * Math.PI) / 360) };
    const late: (() => void)[] = [];
    for (const item of this.items) {
      if (!item.own.visible || item.parents.some((p) => !p.visible)) continue;
      if (options.without?.some((p) => item.id.startsWith(p))) continue;
      const paint = options.paints.find(([p]) => item.id.startsWith(p))?.[1];
      if (!paint) continue;
      let m = identity();
      for (const p of item.parents) m = multiply(m, p.matrix());
      m = multiply(m, item.own.matrix());
      if (!item.own.matrices) { this.draw(item.mesh, m, paint, item.base, null, view); continue; }
      const { matrices, rgba, count } = item.own, shadow = options.blockShadow;
      for (let i = 0; i < count; i++) {
        const o = i * 16, size = Math.hypot(matrices[o]!, matrices[o + 1]!, matrices[o + 2]!);
        if (size < 0.01 || matrices[o + 13]! < -20) continue;
        const own = matrices.subarray(o, o + 16), tone: Rgb = rgba ? [rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!] : [1, 1, 1];
        this.draw(item.mesh, own, paint, item.base, tone, view);
        if (shadow && item.casts && item.id.startsWith(shadow[0])) late.push(() => {
          const y = matrices[o + 13]!, flat = Float64Array.from([size, 0, 0, 0, 0, 0.001, 0, 0, 0, 0, size, 0, matrices[o + 12]! + shadow[1] * y, 0.03, matrices[o + 14]! + shadow[2] * y, 1]);
          if (y > 0 && Math.abs(flat[12]!) < 3.7) this.draw(CUBE as unknown as Mesh, flat, () => [0, 0, 0, shadow[3]], [0, 0, 0], null, view);
        });
      }
    }
    for (const run of late) run();
    for (let i = 0; i < rgb.length; i++) this.bytes[i] = this.codes[Math.min(4096, Math.max(0, Math.round(rgb[i]! * 4096)))]!;
    this.scanner.push(this.bytes);
  }

  frame(): Uint8Array { return this.bytes; }
  finish() { return this.scanner.finish("game"); }

  private draw(mesh: Mesh, m: ArrayLike<number>, paint: Paint, base: Rgb, instance: Rgb | null, view: { f: number[]; r: number[]; u: number[]; focal: number }): void {
    const { width: W, height: H, rgb, depth, pose } = this, p = mesh.positions, n = p.length / 3, { f, r, u, focal } = view;
    if (this.screen.length < n * 6) this.screen = new Float32Array(n * 6);
    const s = this.screen;
    for (let i = 0; i < n; i++) {
      const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!;
      const wx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, wy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, wz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
      const dx = wx - pose.position[0]!, dy = wy - pose.position[1]!, dz = wz - pose.position[2]!, d = dx * f[0]! + dy * f[1]! + dz * f[2]!;
      s[i * 6] = W / 2 + (focal * (dx * r[0]! + dy * r[1]! + dz * r[2]!)) / Math.max(d, 0.05); s[i * 6 + 1] = H / 2 - (focal * (dx * u[0]! + dy * u[1]! + dz * u[2]!)) / Math.max(d, 0.05);
      s[i * 6 + 2] = d; s[i * 6 + 3] = wx; s[i * 6 + 4] = wy; s[i * 6 + 5] = wz;
    }
    const at = { x: 0, y: 0, z: 0, localZ: 0, tone: [1, 1, 1] as [number, number, number], up: 0 };
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const A = mesh.indices[t]!, a = A * 6, b = mesh.indices[t + 1]! * 6, c = mesh.indices[t + 2]! * 6;
      if (s[a + 2]! < 0.4 && s[b + 2]! < 0.4 && s[c + 2]! < 0.4) continue;
      if (s[a + 2]! < 0.4 || s[b + 2]! < 0.4 || s[c + 2]! < 0.4) { this.split(mesh, t, m, paint, base, instance, view); continue; }
      const ax = s[a]!, ay = s[a + 1]!, bx = s[b]!, by = s[b + 1]!, cx = s[c]!, cy = s[c + 1]!, area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-6) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(W - 1, Math.floor(Math.max(ax, bx, cx) - 0.5)), y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(H - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
      if (x0 > x1 || y0 > y1) continue;
      const e1 = [s[b + 3]! - s[a + 3]!, s[b + 4]! - s[a + 4]!, s[b + 5]! - s[a + 5]!], e2 = [s[c + 3]! - s[a + 3]!, s[c + 4]! - s[a + 4]!, s[c + 5]! - s[a + 5]!];
      const ny = e1[2]! * e2[0]! - e1[0]! * e2[2]!, nl = Math.hypot(e1[1]! * e2[2]! - e1[2]! * e2[1]!, ny, e1[0]! * e2[1]! - e1[1]! * e2[0]!) || 1;
      at.up = Math.abs(ny / nl);
      const q = mesh.toneStride, T = mesh.tones;
      for (let k = 0; k < 3; k++) at.tone[k] = base[k]! * (T ? T[A * q + k]! : 1) * (instance ? instance[k]! : 1);
      const ia = 1 / s[a + 2]!, ib = 1 / s[b + 2]!, ic = 1 / s[c + 2]!;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5, wb = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / area, wc = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / area, wa = 1 - wb - wc;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const inv = wa * ia + wb * ib + wc * ic, d = 1 / inv, i = y * W + x;
        if (d >= depth[i]! - 1e-4) continue;
        at.x = (wa * s[a + 3]! * ia + wb * s[b + 3]! * ib + wc * s[c + 3]! * ic) * d; at.y = (wa * s[a + 4]! * ia + wb * s[b + 4]! * ib + wc * s[c + 4]! * ic) * d; at.z = (wa * s[a + 5]! * ia + wb * s[b + 5]! * ib + wc * s[c + 5]! * ic) * d;
        at.localZ = at.z - m[14]!;
        const col = paint(at);
        if (!col || col[3] <= 0) continue;
        const o = i * 3, k = Math.min(1, col[3]);
        rgb[o] = rgb[o]! + (col[0] - rgb[o]!) * k; rgb[o + 1] = rgb[o + 1]! + (col[1] - rgb[o + 1]!) * k; rgb[o + 2] = rgb[o + 2]! + (col[2] - rgb[o + 2]!) * k;
        if (k > 0.6) depth[i] = d;
      }
    }
  }

  /** Cuts a triangle that reaches behind the camera into four until its parts are clear of it (long road strips). */
  private split(mesh: Mesh, t: number, m: ArrayLike<number>, paint: Paint, base: Rgb, instance: Rgb | null, view: { f: number[]; r: number[]; u: number[]; focal: number }, level = 0): void {
    if (level > 6) return;
    const at = (k: number): number[] => { const i = mesh.indices[t + k]! * 3; return [mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!]; };
    const [a, b, c] = [at(0), at(1), at(2)], mid = (p: number[], q: number[]): number[] => p.map((v, i) => (v + q[i]!) / 2);
    const { f } = view, pos = this.pose.position;
    const deep = (p: number[]): number => { let d = 0; for (let i = 0; i < 3; i++) d += (m[i]! * p[0]! + m[4 + i]! * p[1]! + m[8 + i]! * p[2]! + m[12 + i]! - pos[i]!) * f[i]!; return d; };
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a), tone = mesh.tones, q = mesh.toneStride, first = mesh.indices[t]!;
    const tint: Rgb = [0, 1, 2].map((k) => base[k]! * (tone ? tone[first * q + k]! : 1)) as unknown as Rgb;
    const saved = this.screen; this.screen = new Float32Array(18);
    for (const tri of [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]) {
      if (tri.every((p) => deep(p!) < 0.4)) continue;
      const part: Mesh = { positions: Float32Array.from(tri.flat() as number[]), indices: [0, 1, 2], tones: null, toneStride: 3 };
      if (tri.some((p) => deep(p!) < 0.4)) this.split(part, 0, m, paint, tint, instance, view, level + 1); else this.draw(part, m, paint, tint, instance, view);
    }
    this.screen = saved;
  }
}

/** What the scanner found: seconds inside a violation, the highest rate in one and its area. */
export function verdict(report: ReturnType<FilmScanner["finish"]>) {
  const bad = report.flash.spans.filter((s) => s.violation);
  return {
    seconds: +(bad.reduce((n, s) => n + s.endFrame - s.startFrame + 1, 0) / 60).toFixed(1),
    peak: Math.max(0, ...bad.map((s) => s.peakFlashesPerSecond)), area: Math.max(0, ...report.flash.spans.map((s) => s.peakAreaFraction)), spans: bad
  };
}

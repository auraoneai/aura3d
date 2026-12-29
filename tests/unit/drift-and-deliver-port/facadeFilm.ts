/**
 * A street of the game's own painted facades on the CPU, for the flash scanner: `paintFacade` rasterised through a small
 * 2D context, then lit and calmed with the maths of the facade shader. Used by facade-flash.test.ts.
 */
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { STREAKS } from "../../../examples/drift-and-deliver-port/speedStreaks";
import { SHIFT_WALLS } from "../../../examples/drift-and-deliver-port/look";
import { CELLS, paintFacade, paintShopfront, type Ctx2D, type FacadeKind } from "../../../examples/drift-and-deliver-port/textures";

export type Rgb = [number, number, number];
const PX = 256;
export const decode = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const encode = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? Math.max(0, v) * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
export const smooth = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const luma = (c: Rgb): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

type Paint = (x: number, y: number) => readonly [number, number, number, number];
function parse(css: string): readonly [number, number, number, number] {
  if (css.startsWith("#")) { const n = parseInt(css.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1]; }
  const [r, g, b, a = 1] = css.match(/[\d.]+/g)!.map(Number) as [number, number, number, number?];
  return [r / 255, g / 255, b / 255, a];
}
/** The parts of a 2D context the painters use, in sRGB: rectangles, ellipses, paths, strokes, gradients, alpha and "multiply". */
export function raster(width = PX, height = PX): { readonly data: Float32Array; readonly ctx: Ctx2D } {
  const data = new Float32Array(width * height * 3), saved: number[][] = [];
  let at = [1, 0, 0, 1, 0, 0], path: [number, number][] = [];
  const put = (i: number, j: number, c: readonly [number, number, number, number]): void => {
    const a = c[3] * g.globalAlpha, o = (j * width + i) * 3;
    for (let k = 0; k < 3; k++) data[o + k] = mix(data[o + k]!, g.globalCompositeOperation === "multiply" ? data[o + k]! * c[k]! : g.globalCompositeOperation === "darken" ? Math.min(data[o + k]!, c[k]!) : c[k]!, a);
  };
  const paint = (style: string | { paint: Paint }): Paint => { if (typeof style !== "string") return style.paint; const c = parse(style); return () => c; };
  const each = (x0: number, y0: number, x1: number, y1: number, hit: (x: number, y: number) => boolean, p: Paint): void => {
    for (let j = Math.max(0, Math.floor(y0)); j < Math.min(height, Math.ceil(y1)); j++) for (let i = Math.max(0, Math.floor(x0)); i < Math.min(width, Math.ceil(x1)); i++) if (hit(i + 0.5, j + 0.5)) put(i, j, p(i, j));
  };
  const point = (x: number, y: number): [number, number] => [at[0]! * x + at[2]! * y + at[4]!, at[1]! * x + at[3]! * y + at[5]!];
  let oval: ((x: number, y: number) => boolean) | null = null, ovalBox = [0, 0, 0, 0];
  const g = {
    fillStyle: "#000000" as string | { paint: Paint }, strokeStyle: "#000000" as string | { paint: Paint }, globalAlpha: 1, globalCompositeOperation: "source-over", lineWidth: 1,
    createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
      const stops: [number, readonly [number, number, number, number]][] = [], len = (x1 - x0) ** 2 + (y1 - y0) ** 2 || 1;
      return { addColorStop: (s: number, css: string) => { stops.push([s, parse(css)]); }, paint: (x: number, y: number) => {
        const s = Math.min(1, Math.max(0, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / len));
        const k = Math.max(1, stops.findIndex(([q]) => q >= s)), [a, ca] = stops[k - 1]!, [b, cb] = stops[k]!, u = (s - a) / (b - a || 1);
        return [0, 1, 2, 3].map((i) => mix(ca[i]!, cb[i]!, Math.min(1, Math.max(0, u)))) as unknown as readonly [number, number, number, number];
      } };
    },
    fillRect(x: number, y: number, w: number, h: number) {
      const p = paint(g.fillStyle);
      for (let j = Math.max(0, Math.round(y)); j < Math.min(height, Math.round(y + h)); j++) for (let i = Math.max(0, Math.round(x)); i < Math.min(width, Math.round(x + w)); i++) put(i, j, p(i, j));
    },
    save() { saved.push(at); }, restore() { at = saved.pop() ?? at; },
    translate(x: number, y: number) { const [e, f] = point(x, y); at = [at[0]!, at[1]!, at[2]!, at[3]!, e, f]; },
    rotate(r: number) { const c = Math.cos(r), s = Math.sin(r), [m0, m1, m2, m3, e, f] = at as [number, number, number, number, number, number]; at = [m0 * c + m2 * s, m1 * c + m3 * s, m2 * c - m0 * s, m3 * c - m1 * s, e, f]; },
    setLineDash() { /* solid is brighter, so stricter */ },
    beginPath() { path = []; oval = null; },
    moveTo(x: number, y: number) { path.push(point(x, y)); }, lineTo(x: number, y: number) { path.push(point(x, y)); }, closePath() { /* fills close by themselves */ },
    ellipse(x: number, y: number, rx: number, ry: number, r: number) {
      const c = Math.cos(r), s = Math.sin(r), m = Math.max(rx, ry);
      oval = (px, py) => (((px - x) * c + (py - y) * s) / rx) ** 2 + (((py - y) * c - (px - x) * s) / ry) ** 2 < 1;
      ovalBox = [x - m, y - m, x + m, y + m];
    },
    fill() {
      if (oval) { each(ovalBox[0]!, ovalBox[1]!, ovalBox[2]!, ovalBox[3]!, oval, paint(g.fillStyle)); return; }
      const xs = path.map((p) => p[0]), ys = path.map((p) => p[1]);
      each(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), (x, y) => path.reduce((inside, [ax, ay], k) => { const [bx, by] = path[(k + 1) % path.length]!; return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !inside : inside; }, false), paint(g.fillStyle));
    },
    stroke() {
      for (let k = 0; k + 1 < path.length; k += 2) {
        const [ax, ay] = path[k]!, [bx, by] = path[k + 1]!, w = g.lineWidth / 2, len = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
        each(Math.min(ax, bx) - w, Math.min(ay, by) - w, Math.max(ax, bx) + w, Math.max(ay, by) + w, (x, y) => { const s = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len)); return Math.hypot(x - ax - s * (bx - ax), y - ay - s * (by - ay)) < w; }, paint(g.strokeStyle));
      }
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      const fill = g.fillStyle, l = g.lineWidth;
      g.fillStyle = g.strokeStyle;
      for (const [a, b, c, d] of [[x - l / 2, y - l / 2, w + l, l], [x - l / 2, y + h - l / 2, w + l, l], [x - l / 2, y, l, h], [x + w - l / 2, y, l, h]] as const) g.fillRect(a, b, c, d);
      g.fillStyle = fill;
    }
  };
  return { data, ctx: g as unknown as Ctx2D };
}

export interface FacadeCalm { readonly near: number; readonly far: number; readonly average: number; readonly desaturate: number }
export interface FilmOptions {
  readonly kind: FacadeKind;
  readonly variant: number;
  /** sRGB decodes after the GPU's own: 1 is the old shader, 0 the right one. */
  readonly extraDecode: 0 | 1;
  readonly calm: FacadeCalm | null;
  /** The game's streak pass on top, or the bare picture. */
  readonly passes?: "none" | "streaks";
}

const W = 128, H = 72, FPS = 40;
export const FILM = { width: W, height: H, fps: FPS, speed: 33, tan: Math.tan((62 * Math.PI) / 360) } as const;

/** Average linear colour of a painted facade, and what is window in it. */
export function facadeAverage(kind: FacadeKind, wallHex: string): Rgb {
  const a = raster(), e = raster(), mean: Rgb = [0, 0, 0];
  for (const seed of [1, 2, 3, 8, 9, 15]) {
    paintFacade(kind, a.ctx, e.ctx, PX, seed, wallHex);
    for (let i = 0; i < PX * PX; i++) for (let k = 0; k < 3; k++) mean[k]! += decode(a.data[i * 3 + k]!) / (PX * PX * 6);
  }
  return mean;
}

export function facadeFilm(o: FilmOptions): { readonly general: number; readonly red: number; readonly area: number; readonly peak: number } {
  const albedo = raster(), emissive = raster(), shop = raster(512, 128), shopGlow = raster(512, 128);
  paintFacade(o.kind, albedo.ctx, emissive.ctx, PX, 5, SHIFT_WALLS[o.kind][o.variant]!);
  // without the near-wall calm the shopfronts are the uncalmed ones too, as they were then
  paintShopfront(shop.ctx, shopGlow.ctx, 512, 128, 3, o.calm ? undefined : 0);
  const texel = (d: Float32Array, w: number, h: number, u: number, v: number, twice: boolean): Rgb => {
    const at = (Math.floor((v - Math.floor(v)) * h) * w + Math.floor((u - Math.floor(u)) * w)) * 3;
    return [0, 1, 2].map((k) => { const once = decode(d[at + k]!); return twice ? decode(once) : once; }) as Rgb;
  };
  const twice = o.extraDecode === 1, mean = facadeAverage(o.kind, SHIFT_WALLS[o.kind][o.variant]!), light: Rgb = [0.72, 0.75, 0.78];
  const wall = (along: number, up: number, distance: number, facing: number): Rgb => {
    const u = along / (3.2 * CELLS), v = 1 - up / (3.1 * CELLS), a = texel(albedo.data, PX, PX, u, v, twice), e = texel(emissive.data, PX, PX, u, v, twice);
    const gx = u * 4, gy = v * 4, fx = gx - Math.floor(gx), fy = gy - Math.floor(gy), em = Math.max(...e);
    const box = smooth(0.14, 0.2, fx) * (1 - smooth(0.8, 0.86, fx)) * smooth(0.16, 0.22, fy) * (1 - smooth(0.82, 0.88, fy));
    const pane = Math.min(1, Math.max(smooth(0.04, 0.16, em), box * (1 - smooth(0.14, 0.34, luma(a)))));
    const seed = Math.abs(Math.sin(Math.floor(gx) * 12.9898 + Math.floor(gy) * 78.233) * 43758.5453) % 1, lit = Math.max(smooth(0.05, 0.18, em), seed > 0.62 ? 1 : 0);
    const fres = (0.1 + 0.68 * (1 - facing) ** 4) * mix(0.68, 0.36, lit);
    const out = [0, 1, 2].map((k) => mix(a[k]! * light[k]!, mix(mix([0.03, 0.045, 0.07][k]!, [0.45, 0.36, 0.23][k]!, lit), [0.34, 0.48, 0.66][k]!, fres), pane)) as Rgb;
    if (!o.calm) return out;
    const share = 1 - smooth(o.calm.near, o.calm.far, distance), base = mean.map((m, k) => m * light[k]!) as Rgb, grey = luma(base);
    return out.map((c, k) => mix(c, mix(base[k]!, grey, o.calm!.desaturate), o.calm!.average * share)) as Rgb;
  };
  const front = (along: number, up: number): Rgb => {
    const u = along / 12.8, v = 1 - up / 4, a = texel(shop.data, 512, 128, u, v, false), e = texel(shopGlow.data, 512, 128, u, v, false);
    return a.map((c, k) => c * light[k]! + 0.7 * e[k]!) as Rgb;
  };
  const scanner = new FilmScanner(W, H, FPS), bytes = new Uint8Array(W * H * 3), step = (2 * FILM.tan) / H, wide = W / H;
  const base = new Float32Array(W * H * 3), streaked = new Float32Array(W * H * 3), passes = o.passes ?? "none";
  const xOf = (x: number): number => (((x + 0.5) / W) * 2 - 1) * FILM.tan * wide, yOf = (y: number): number => (1 - ((y + 0.5) / H) * 2) * FILM.tan;
  for (let f = 0; f < FPS * 1.6; f++) {
    const z = (f * FILM.speed) / FPS;
    for (let i = 0; i < W * H; i++) {
      const x = i % W, y = (i - x) / W, sum: Rgb = [0, 0, 0];
      for (let j = 0; j < 9; j++) {
        const px = xOf(x) + ((j % 3) - 1) * step * 0.33, py = yOf(y) + (Math.floor(j / 3) - 1) * step * 0.33, t = 8.5 / Math.max(1e-4, Math.abs(px)), up = 3.45 + py * t;
        const c: Rgb = up < 0 ? [0.02, 0.025, 0.035] : up > 22 || t > 260 ? [0.05, 0.12, 0.42] : up < 4 ? front(z + t, up) : wall(z + t, up, Math.hypot(8.5, py * t, t), 8.5 / Math.hypot(8.5, py * t, t));
        for (let k = 0; k < 3; k++) sum[k]! += c[k]! / 9;
      }
      base.set(sum, i * 3);
    }
    streaked.set(base);
    if (passes !== "none") for (let i = 0; i < W * H; i++) {
      const x = i % W, y = (i - x) / W, amount = STREAKS.mix * smooth(STREAKS.inner, STREAKS.outer, Math.hypot(xOf(x), yOf(y)) / (2 * FILM.tan));
      if (amount <= 0) continue;
      const sum: Rgb = [0, 0, 0], grain = (52.9829189 * ((x * 0.06711056 + y * 0.00583715) % 1)) % 1;
      for (let n = 0; n < 12; n++) {
        const s = 1 + ((n + grain) / 12 - 0.5) * STREAKS.length, sx = Math.min(W - 1, Math.max(0, Math.round((x + 0.5 - W / 2) * s + W / 2 - 0.5))), sy = Math.min(H - 1, Math.max(0, Math.round((y + 0.5 - H / 2) * s + H / 2 - 0.5)));
        for (let k = 0; k < 3; k++) sum[k]! += base[(sy * W + sx) * 3 + k]! / 12;
      }
      const out = sum.map((c, k) => mix(base[i * 3 + k]!, c, amount)) as Rgb, grey = luma(out), excess = Math.max(0, out[0] - STREAKS.redShare * (out[0] + out[1] + out[2]));
      const cap = (excess / (excess + (3 * STREAKS.redShare - 1) * grey + 1e-5)) * Math.min(1, amount * 3);
      streaked.set(out.map((c) => mix(c, grey, cap)), i * 3);
    }
    for (let i = 0; i < bytes.length; i++) bytes[i] = encode(streaked[i]!);
    scanner.push(bytes);
  }
  const { spans, peakGeneral } = scanner.finish("facades").flash, bad = spans.filter((s) => s.violation);
  return { general: bad.filter((s) => s.kind === "general").length, red: bad.filter((s) => s.kind === "saturated-red").length, area: Math.max(0, ...bad.map((s) => s.peakAreaFraction)), peak: peakGeneral };
}

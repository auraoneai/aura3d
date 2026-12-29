/**
 * Effects for games that keep the player at z = 0 and scroll the road past: everything here lives in road coordinates (view
 * z minus the distance travelled), so what has landed rides the road.
 *
 * - `createRoadPaint` (Splat Rush, Splat Turf): a crown of paint round the player, heavy drops that fly ahead, and the
 *   raised blobs they leave where they land.
 * - `RoadDebris` (Number Surge, Polarity Orbs, Shape Shift Sprint): `SettlingDebris` pieces that ride the road.
 *
 * Not a fluid solver: the crown is the free-fall sheet of `examples/shared/liquid-splash.ts` and every drop follows a
 * ballistic arc, then flattens into a dome. Both read the game's state, draw from their own seed and allocate their pools
 * once.
 *
 * Flash safety (WCAG 2.3.1): contrasting spots that stream past the camera flash. So what is thrown flies at about the player's
 * speed and stands still on screen, blobs land on the player's own trail, pieces are few and close to the road's
 * brightness, and both shrink away before the last metres in front of the camera. `road-flicker.test.ts` measures this.
 */
import { geometry, instances, material, type AuraApp, type AuraMaterialSpec, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { bakeBevelledBoxes } from "../../apps/showcase-port-shared/bevelledBoxes";
import { SettlingDebris, type DebrisBurst, type DebrisHandle } from "../../apps/showcase-port-shared/settlingDebris";
import { SPLASH_BUDGETS, SplashField, WATER_STYLE, type SplashTier } from "./liquid-splash";

type Rgb = readonly [number, number, number];
type Nodes = Pick<AuraApp["nodes"], "get">;

/** Blobs alive at once, and drops per hit. */
export const PAINT_BUDGETS: Readonly<Record<SplashTier, { readonly blobs: number; readonly perHit: number }>> = {
  full: { blobs: 72, perHit: 20 }, small: { blobs: 32, perHit: 10 }, minimal: { blobs: 9, perHit: 3 }
};

const GRAVITY = 17, LIFE = 4, SETTLE = 0.14, PARKED_Y = -999;
/** View z over which a blob shrinks away on its way to the camera. */
export const BLOB_GONE = [2.5, 6] as const;
const smooth = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export interface PaintHit {
  readonly x: number;
  readonly y: number;
  /** Road coordinate of the hit. */
  readonly road: number;
  readonly rgb: Rgb;
  /** Road speed of the player, m/s. */
  readonly speed: number;
  readonly strength?: number;
}

export class PaintBlobs {
  readonly matrices: Float32Array;
  readonly rgba: Float32Array;
  /** x y road vx vy vz size age landedAt (negative while it flies). */
  private readonly s: Float32Array;
  private readonly random: () => number;
  private next = 0;
  private alive = 0;

  constructor(readonly capacity: number, private readonly halfRoad: number, private readonly floor: number, seed = 0x5a17) {
    this.matrices = new Float32Array(capacity * 16);
    this.rgba = new Float32Array(capacity * 4).fill(1);
    this.s = new Float32Array(capacity * 9);
    this.random = seededRandom(seed);
    this.clear();
  }

  get live(): number { return this.alive; }

  clear(): void {
    for (let i = 0; i < this.capacity; i++) { this.s[i * 9 + 7] = LIFE; this.hide(i); }
    this.alive = 0;
  }

  /** `still` (reduced motion, low quality) puts the blobs straight on the road. */
  hit(hit: PaintHit, count: number, still: boolean, reachOut = true): void {
    const { s, random } = this, strength = hit.strength ?? 1;
    for (let k = 0; k < Math.min(count, this.capacity); k++) {
      const i = this.next, o = i * 9;
      this.next = (i + 1) % this.capacity;
      if (s[o + 7]! >= LIFE) this.alive++;
      // Most stay within the trail's width; every fourth may reach out over the road.
      const side = random() * 2 - 1, wide = reachOut && k % 4 === 3, reach = side * (wide ? 2.5 : 0.7);
      const lift = (3.2 + 3.4 * random()) * Math.sqrt(strength), air = (2 * lift) / GRAVITY;
      s[o] = hit.x + side * 0.4;
      s[o + 1] = still ? this.floor : hit.y + 0.2 * random();
      s[o + 2] = hit.road - 0.4 - 0.8 * random() - (still ? 1.5 + 5 * random() : 0);
      s[o + 3] = still ? 0 : (reach - side * 0.4) / air;
      s[o + 4] = still ? 0 : lift;
      // About the player's speed: in the air a drop stands still on screen, and it lands on the player's own trail.
      s[o + 5] = still ? 0 : -hit.speed * (0.95 + 0.1 * random());
      s[o + 6] = (wide ? 0.22 + 0.2 * random() : 0.3 + 0.26 * random()) * (0.7 + 0.3 * strength);
      s[o + 7] = 0;
      s[o + 8] = still ? 0 : -1;
      const shade = 0.88 + 0.2 * random();
      for (let c = 0; c < 3; c++) this.rgba[i * 4 + c] = Math.min(1, hit.rgb[c]! * shade);
    }
  }

  /** Moves every blob on and writes its matrix for the road position `travelled`. */
  step(dt: number, travelled: number): void {
    if (this.alive === 0) return;
    const { s, floor } = this, h = Math.min(0.05, Math.max(0, dt));
    for (let i = 0; i < this.capacity; i++) {
      const o = i * 9;
      if (s[o + 7]! >= LIFE) continue;
      const age = s[o + 7] = s[o + 7]! + h;
      if (s[o + 8]! < 0) {
        s[o + 4] = s[o + 4]! - GRAVITY * h;
        for (let a = 0; a < 3; a++) s[o + a] = s[o + a]! + s[o + 3 + a]! * h;
        if (s[o + 1]! <= floor && Math.abs(s[o]!) <= this.halfRoad) { s[o + 1] = floor; s[o + 8] = age; }
      }
      const z = s[o + 2]! + travelled, near = 1 - smooth(BLOB_GONE[0], BLOB_GONE[1], z);
      if (age >= LIFE || near <= 0 || s[o + 1]! < -8) { s[o + 7] = LIFE; this.alive--; this.hide(i); continue; }
      this.write(i, z, near * Math.min(1, (LIFE - age) * 2));
    }
  }

  private write(i: number, z: number, scale: number): void {
    const { s, matrices: m } = this, o = i * 9, q = i * 16, size = s[o + 6]! * scale;
    // A flying drop is drawn out along its fall; a landed one spreads into a dome about a third as high as it is wide.
    const flat = s[o + 8]! < 0 ? 0 : smooth(0, SETTLE, s[o + 7]! - s[o + 8]!), pull = Math.min(0.5, Math.abs(s[o + 4]!) * 0.06);
    const wide = size * (0.92 - pull * 0.3) * (1 - flat) + size * 1.75 * flat, high = size * (1 + pull) * (1 - flat) + size * 0.95 * flat;
    const long = wide * (1 + 0.25 * flat * ((i % 5) / 5)), turn = i * 2.4, c = Math.cos(turn), n = Math.sin(turn);
    m[q] = c * wide; m[q + 1] = 0; m[q + 2] = -n * wide; m[q + 3] = 0;
    m[q + 4] = 0; m[q + 5] = high; m[q + 6] = 0; m[q + 7] = 0;
    m[q + 8] = n * long; m[q + 9] = 0; m[q + 10] = c * long; m[q + 11] = 0;
    m[q + 12] = s[o]!; m[q + 13] = s[o + 1]!; m[q + 14] = z; m[q + 15] = 1;
  }

  private hide(i: number): void {
    const q = i * 16, m = this.matrices;
    m.fill(0, q, q + 16);
    m[q] = m[q + 5] = m[q + 10] = 1e-4;
    m[q + 13] = PARKED_Y; m[q + 15] = 1;
  }
}

/** Shortest time between two crowns, and between two hits that throw paint beside the trail. */
export const CROWN_SECONDS = 1.5;

export interface RoadPaint {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  readonly blobs: PaintBlobs;
  readonly crown: SplashField;
  /** The crown's node, or null on a tier that throws none. */
  readonly crownId: string | null;
  hit(at: PaintHit, still: boolean): void;
  /** Moves the paint on for the road position `travelled` and writes it to the mounted nodes. */
  frame(nodes: Nodes, dt: number, travelled: number): void;
  clear(): void;
  warm(nodes: Nodes, on: boolean): void;
}

export interface RoadPaintOptions {
  readonly id: string;
  readonly tier: SplashTier;
  readonly halfRoad: number;
  readonly floor: number;
  readonly seed?: number;
  /** Material of the crown, to match the game's own paint. It gets the hit's colour in a per-vertex `tone`. Default: satin paint. */
  readonly crownMaterial?: AuraMaterialSpec;
}

/** One crown of paint: a single opaque sheet, so nothing pale shows through it while the road rushes past behind. */
function crownNode(id: string, field: SplashField, paint: Float32Array, custom: AuraMaterialSpec | undefined): AuraNodeBuilder<AuraSceneNode> {
  const { columns, rows } = field.budget, mesh = field.meshes[0]!, indices: number[] = [];
  for (let c = 0; c < columns; c++) for (let r = 0; r + 1 < rows; r++) {
    const a = c * rows + r, b = a + rows;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  return geometry.custom(geometry.dynamic({
    positions: mesh.positions, normals: mesh.normals, uvs: new Float32Array((mesh.positions.length / 3) * 2), indices: Uint16Array.from(indices),
    ...(custom ? { attributes: { tone: { itemSize: 3, data: paint } } } : { colors: paint })
  }), {
    name: id, castShadow: false, receiveShadow: false, frustumCulled: false,
    material: custom ?? material.pbr({ name: `${id} paint`, color: "#ffffff", vertexColors: "on", roughness: 0.5, metalness: 0, doubleSided: true })
  }).position(0, PARKED_Y, 0).runtime({ id, mutable: true });
}

export function createRoadPaint(options: RoadPaintOptions): RoadPaint {
  const { id, tier } = options, budget = PAINT_BUDGETS[tier], blobId = `${id}-blobs`;
  const blobs = new PaintBlobs(budget.blobs, options.halfRoad, options.floor, options.seed);
  const { columns, rows, sheets } = SPLASH_BUDGETS[tier], stride = options.crownMaterial ? 3 : 4;
  const crown = new SplashField({ sheets: Math.min(1, sheets), columns, rows, drops: 0, rings: 0, foam: 0 }, { ...WATER_STYLE, gravity: GRAVITY });
  const crownId = sheets > 0 ? `${id}-crown` : null, crownPaint = new Float32Array((columns + 1) * rows * stride).fill(1);
  const node = instances.sphere({
    name: `${id} blobs`, size: 1, params: { widthSegments: 16, heightSegments: 10 }, castShadow: tier === "full", receiveShadow: true, frustumCulled: false,
    material: material.pbr({ name: `${id} wet paint`, color: "#ffffff", roughness: 0.14, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 }),
    transforms: Array.from({ length: budget.blobs }, () => ({ position: [0, PARKED_Y, 0] as [number, number, number], scale: 1e-4 })),
    colors: Array.from({ length: budget.blobs }, () => "#ffffff")
  }).runtime({ id: blobId, mutable: true });
  let shown = true, crownShown = true, recolour = false, sinceCrown = CROWN_SECONDS;
  const drawCrown = (nodes: Nodes, dt: number): void => {
    if (!crownId) return;
    crown.step(dt);
    const on = crown.active;
    if (!on && !crownShown) return;
    const handle = nodes.get(crownId);
    if (!handle) return;
    if (on !== crownShown) handle.setVisible(crownShown = on);
    if (!on) return;
    const mesh = crown.meshes[0]!, at = crown.sheets;
    handle.setPosition(at[0]!, at[1]!, at[2]!);
    handle.updateAttribute?.("position", { array: mesh.positions, skipBoundsRefresh: true });
    handle.updateAttribute?.("normal", { array: mesh.normals, skipBoundsRefresh: true });
    if (recolour) handle.updateAttribute?.(stride === 3 ? "tone" : "color", { array: crownPaint, skipBoundsRefresh: true });
    recolour = false;
  };
  return {
    nodes: crownId ? [node, crownNode(crownId, crown, crownPaint, options.crownMaterial)] : [node], blobs, crown, crownId,
    hit(at, still) {
      const rested = sinceCrown >= CROWN_SECONDS;
      blobs.hit(at, budget.perHit, still || tier === "minimal", rested);
      if (still || !rested || !crownId) return;
      sinceCrown = 0;
      recolour = true;
      for (let v = 0; v < crownPaint.length; v += stride) for (let c = 0; c < 3; c++) crownPaint[v + c] = at.rgb[c]!;
      // Low and round the player, travelling with it: pushed back towards the camera it streamed over the road.
      crown.throwUp({ x: at.x, y: options.floor, z: -0.6, strength: 0.45 * (at.strength ?? 1), radius: 0.8, surface: false });
      // The field counts its live parts while it steps, and steps only while something is alive: a sheet alone never started.
      crown.liveSheets = 1;
    },
    frame(nodes, dt, travelled) {
      sinceCrown += dt;
      drawCrown(nodes, dt);
      blobs.step(dt, travelled);
      const live = blobs.live > 0;
      if (!live && !shown) return;
      const handle = nodes.get(blobId);
      if (!handle) return;
      handle.setInstanceMatrices(blobs.matrices, blobs.capacity, blobs.rgba);
      if (live !== shown) handle.setVisible(shown = live);
    },
    clear() { blobs.clear(); crown.clear(); sinceCrown = CROWN_SECONDS; },
    warm(nodes, on) {
      nodes.get(blobId)?.setVisible(shown = on || blobs.live > 0);
      if (crownId) nodes.get(crownId)?.setVisible(crownShown = on || crown.active);
    }
  };
}

/** Most broken pieces alive per tier: 44 triangles each, one draw. */
export const DEBRIS_LIMIT: Readonly<Record<SplashTier, number>> = { full: 132, small: 60, minimal: 0 };

/** Bevelled blocks for a `RoadDebris`. `glow` is the emissive share of each piece's own colour. */
export function roadDebrisNode(id: string, tier: SplashTier, look: { readonly roughness: number; readonly glow: number }) {
  const capacity = Math.max(1, DEBRIS_LIMIT[tier]);
  return instances.custom(bakeBevelledBoxes([{ size: [1, 1, 1] }], { width: 0.14 }), {
    name: id, castShadow: tier === "full", receiveShadow: true, frustumCulled: false, instanceColorTarget: "both",
    material: material.pbr({ name: `${id} block`, color: "#ffffff", emissive: "#ffffff", emissiveIntensity: look.glow, roughness: look.roughness, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2, practical: true }),
    transforms: Array.from({ length: capacity }, () => ({ scale: 1e-4 })), colors: Array.from({ length: capacity }, () => "#ffffff")
  }).runtime({ id, mutable: true });
}

export interface PanelBreak {
  /** Centre of the panel in view space, and its width and height. */
  readonly at: readonly [number, number, number];
  readonly width: number;
  readonly height: number;
  readonly count: number;
  readonly color: Rgb;
  /** Every third piece takes this colour. */
  readonly accent?: Rgb;
  /** Road speed, m/s: pieces outrun it at first, so they land where the camera looks. */
  readonly speed: number;
  readonly size: readonly [number, number];
  /** No pieces within this distance of the centre (the opening a runner goes through). */
  readonly hole?: number;
}

export interface RoadDebrisOptions {
  readonly tier: SplashTier;
  readonly resolve: () => DebrisHandle | null | undefined;
  readonly halfRoad: number;
  readonly floor?: number;
  readonly seed: number;
  readonly reducedMotion: () => boolean;
}

/** `SettlingDebris` in road coordinates. Its upload is moved by the distance travelled, so resting pieces ride the road. */
export class RoadDebris {
  readonly debris: SettlingDebris;
  private readonly capacity: number;
  private readonly view: Float32Array;
  private latest: Float32Array | null = null;
  private latestRgba: Float32Array | undefined;
  private travelled = 0;
  private drawn = Number.NaN;

  constructor(private readonly options: RoadDebrisOptions) {
    this.capacity = Math.max(1, DEBRIS_LIMIT[options.tier]);
    this.view = new Float32Array(this.capacity * 16);
    const relay: DebrisHandle = {
      setInstanceMatrices: (matrices, _count, rgba) => { this.latest = matrices; this.latestRgba = rgba; this.drawn = Number.NaN; },
      setVisible: (visible) => options.resolve()?.setVisible(visible)
    };
    this.debris = new SettlingDebris({
      capacity: this.capacity, limit: () => DEBRIS_LIMIT[options.tier], seed: options.seed, reducedMotion: options.reducedMotion,
      resolve: () => (options.resolve() ? relay : null),
      groundAt: (x) => (Math.abs(x) <= options.halfRoad ? options.floor ?? 0 : null), lostBelow: -8
    });
    this.debris.gravity = 16;
  }

  /** `burst.at` is a view position; the piece keeps its place on the road from here on. */
  burst(burst: DebrisBurst): number {
    return this.debris.burst({ ...burst, at: [burst.at[0], burst.at[1], burst.at[2] - this.travelled] });
  }

  /** Breaks an upright panel into blocks where it stood. Returns how many were thrown. */
  breakPanel(panel: PanelBreak): number {
    const columns = Math.max(1, Math.round(Math.sqrt((panel.count * panel.width) / panel.height))), rows = Math.max(1, Math.round(panel.count / columns));
    let thrown = 0;
    for (let i = 0; i < columns * rows; i++) {
      const u = ((i % columns) + 0.5) / columns - 0.5, v = (Math.floor(i / columns) + 0.5) / rows - 0.5;
      const x = u * panel.width, y = v * panel.height;
      if (panel.hole !== undefined && Math.hypot(x, y) < panel.hole) continue;
      thrown += this.burst({
        at: [panel.at[0] + x, panel.at[1] + y, panel.at[2]], count: 1, direction: [u * 0.3, 0.16 + 0.12 * v, -1], spread: 0.09,
        speed: [panel.speed * 1.0, panel.speed * 1.2], size: panel.size, shape: [1, 0.7, 0.8], color: panel.accent && i % 3 === 0 ? panel.accent : panel.color, seconds: 3.5
      });
    }
    return thrown;
  }

  step(dt: number, travelled: number): void {
    if (travelled < this.travelled - 5) this.debris.clear();
    this.travelled = travelled;
    this.debris.step(dt);
    if (!this.latest || (this.debris.live === 0 && !Number.isNaN(this.drawn)) || this.drawn === travelled) return;
    const node = this.options.resolve();
    if (!node) return;
    this.view.set(this.latest);
    for (let o = 0; o < this.view.length; o += 16) {
      const z = this.view[o + 14] = this.view[o + 14]! + travelled, near = 1 - smooth(BLOB_GONE[0], BLOB_GONE[1], z);
      if (near < 1) for (let k = 0; k < 11; k++) this.view[o + k] = this.view[o + k]! * Math.max(1e-4, near);
    }
    node.setInstanceMatrices(this.view, this.capacity, this.latestRgba);
    this.drawn = travelled;
  }

  /** Keeps the empty node drawn behind the loading screen, so its program is compiled before the first break. */
  warm(on: boolean): void { this.options.resolve()?.setVisible(on || this.debris.live > 0); }
  clear(): void { this.debris.clear(); }
  dispose(): void { this.debris.dispose(); this.latest = null; }
}

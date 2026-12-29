/**
 * Gridlock Courier (GU47 WP-28 GC-M1): the streets just after rain. `wetRoad(g, px)` darkens the asphalt bands of an
 * already painted road tile toward wet charcoal (#2b2f36) and `paintWetRoughness(g, px)` paints the matching
 * roughness map: damp asphalt 0.42, standing puddles 0.04 along the gutters and in seeded dips, dry pavements 0.85.
 * Both follow the road tile layout of `textures.ts` (streets on the tile borders, `ASPHALT_HALF` either side).
 */
import { ASPHALT_HALF, KERB_HALF, TILE_M, rng, type LanePaint } from "./textures";

export interface WetCtx {
  fillStyle: string | CanvasGradient | CanvasPattern;
  globalAlpha: number;
  globalCompositeOperation: GlobalCompositeOperation;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number): void;
  fill(): void;
}

/** Roughness values (0..1) the map encodes: richer wet tarmac drift sheen + glossy puddles. */
export const WET = { asphalt: 0.34, puddle: 0.04, pavement: 0.85, block: 0.8 } as const;

/**
 * Flash safety (WCAG 2.3.1): in a turn the crosswalks, lines and kerbs sweep past the camera against near black asphalt. Wet
 * paving and worn, wet paint stay under 0.36 relative luminance, so what is left of that step after the motion fade is safe.
 * The asphalt itself is dark slate, not black: on black the crossing's stripes flashed 7 times a second behind the car.
 */
export const WET_ASPHALT = "#b8c0cc";
export const WET_PAVING = "#bebfc1";
const WET_KERB = "#e6e6e6";
/** Width of the light kerb lip `paintRoadTile` paints, metres. */
const KERB_LIP = 0.28;
export const WET_PAINT: LanePaint = { white: "#6b6d6f", yellow: "#7f621e" };
/** Nothing on the asphalt is brighter than this per channel, whatever was painted under the wet look. */
const WET_CAP = "#7d7b7c";

const grey = (v: number): string => {
  const b = Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${b},${b},${b})`;
};

/** Puddles in tile metres: centre, radii, rotation. Deterministic (seeded). */
export function puddles(seed = 0x7e7): readonly { x: number; z: number; rx: number; rz: number; rot: number }[] {
  const r = rng(seed);
  const out: { x: number; z: number; rx: number; rz: number; rot: number }[] = [];
  for (const c of [0, TILE_M]) {
    for (let k = 0; k < 7; k++) {
      const along = 4 + r() * (TILE_M - 8);
      const side = r() < 0.5 ? -1 : 1;
      // gutters: just inside the kerb line
      const across = c + side * (ASPHALT_HALF - 0.6 - r() * 0.5);
      const rx = 0.8 + r() * 1.8;
      const rz = 0.35 + r() * 0.5;
      out.push(r() < 0.5 ? { x: along, z: across, rx, rz, rot: 0 } : { x: across, z: along, rx: rz, rz: rx, rot: 0 });
    }
    // a few dips mid-lane
    for (let k = 0; k < 3; k++) {
      const along = 6 + r() * (TILE_M - 12);
      const across = c + (r() - 0.5) * 5;
      const rx = 0.6 + r() * 1.2;
      out.push(r() < 0.5 ? { x: along, z: across, rx, rz: rx * 0.6, rot: r() } : { x: across, z: along, rx: rx * 0.6, rz: rx, rot: r() });
    }
  }
  return out;
}

const TILE_PUDDLES = puddles();

/**
 * True where a point of the street (world metres) lies in a painted puddle. The tile repeats every 60 m with its corner at
 * world -30; puddles that the painter clips at the tile border are clipped here as well.
 */
export function puddleAt(x: number, z: number): boolean {
  const tx = x + 30 - TILE_M * Math.floor((x + 30) / TILE_M), tz = z + 30 - TILE_M * Math.floor((z + 30) / TILE_M);
  for (const p of TILE_PUDDLES) {
    const dx = tx - p.x, dz = tz - p.z, c = Math.cos(p.rot), s = Math.sin(p.rot);
    if (((dx * c + dz * s) / p.rx) ** 2 + ((dz * c - dx * s) / p.rz) ** 2 < 1) return true;
  }
  return false;
}

function asphaltBands(g: WetCtx, m: (v: number) => number): void {
  for (const c of [0, TILE_M]) {
    g.fillRect(0, m(c - ASPHALT_HALF), m(TILE_M), m(2 * ASPHALT_HALF));
    // between the crossings only: painted twice, they came out black
    g.fillRect(m(c - ASPHALT_HALF), m(ASPHALT_HALF), m(2 * ASPHALT_HALF), m(TILE_M - 2 * ASPHALT_HALF));
  }
}

/** Darkens the painted asphalt toward wet charcoal and deepens the puddles (multiply pass over the albedo). */
export function wetRoad(g: WetCtx, px: number, asphalt: string = WET_ASPHALT): void {
  const S = px / TILE_M;
  const m = (v: number): number => v * S;
  g.globalCompositeOperation = "multiply";
  g.globalAlpha = 1;
  g.fillStyle = asphalt;
  asphaltBands(g, m);
  g.globalCompositeOperation = "darken";
  g.fillStyle = WET_CAP;
  asphaltBands(g, m);
  g.globalCompositeOperation = "multiply";
  // everything inside the kerbs: sidewalks and the paved block
  g.fillStyle = WET_PAVING;
  g.fillRect(m(ASPHALT_HALF), m(ASPHALT_HALF), m(TILE_M - 2 * ASPHALT_HALF), m(TILE_M - 2 * ASPHALT_HALF));
  // the kerb lip was painted lighter than the paving: down to the same level
  g.fillStyle = WET_KERB;
  for (const edge of [ASPHALT_HALF, TILE_M - ASPHALT_HALF - KERB_LIP]) {
    g.fillRect(m(ASPHALT_HALF), m(edge), m(TILE_M - 2 * ASPHALT_HALF), m(KERB_LIP));
    g.fillRect(m(edge), m(ASPHALT_HALF + KERB_LIP), m(KERB_LIP), m(TILE_M - 2 * (ASPHALT_HALF + KERB_LIP)));
  }
  g.globalAlpha = 0.7;
  g.fillStyle = "#4b525e";
  for (const p of puddles()) {
    g.beginPath();
    g.ellipse(m(p.x), m(p.z), m(p.rx * 1.14), m(p.rz * 1.14), p.rot, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  g.fillStyle = "#323844";
  for (const p of puddles()) {
    g.beginPath();
    g.ellipse(m(p.x), m(p.z), m(p.rx), m(p.rz), p.rot, 0, Math.PI * 2);
    g.fill();
  }
  // damp kerb edges
  g.globalAlpha = 0.5;
  g.fillStyle = "#b9b4aa";
  for (const c of [0, TILE_M]) {
    for (const s of [-1, 1]) {
      g.fillRect(0, m(c + s * ASPHALT_HALF - (s < 0 ? 0 : 0.4)), m(TILE_M), m(0.4));
      g.fillRect(m(c + s * ASPHALT_HALF - (s < 0 ? 0 : 0.4)), 0, m(0.4), m(TILE_M));
    }
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = "source-over";
}

/** The roughness map for the wet road tile (sampled in every channel; glTF reads green). */
export function paintWetRoughness(g: WetCtx, px: number): void {
  const S = px / TILE_M;
  const m = (v: number): number => v * S;
  g.globalCompositeOperation = "source-over";
  g.globalAlpha = 1;
  g.fillStyle = grey(WET.block);
  g.fillRect(0, 0, px, px);
  g.fillStyle = grey(WET.pavement);
  for (const c of [0, TILE_M]) {
    g.fillRect(0, m(c - KERB_HALF), m(TILE_M), m(2 * KERB_HALF));
    g.fillRect(m(c - KERB_HALF), 0, m(2 * KERB_HALF), m(TILE_M));
  }
  g.fillStyle = grey(WET.asphalt);
  asphaltBands(g, m);
  g.fillStyle = grey(WET.puddle);
  for (const p of puddles()) {
    g.beginPath();
    g.ellipse(m(p.x), m(p.z), m(p.rx), m(p.rz), p.rot, 0, Math.PI * 2);
    g.fill();
  }
}

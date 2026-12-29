/**
 * The wet paint the ball leaves behind: one unbroken raised ribbon on the deck, drawn under the splatters.
 *
 * The simulation keeps at most 20 splatters, so at speed they cover about 10 m of road and then leave 5 m bare. Bare
 * deck and saturated paint then took turns in front of the camera several times a second, a flashing hazard (WCAG 2.3.1).
 * The ribbon has no gaps and only long, soft waves in its edge. It reads the ball's position and uses no random numbers.
 */
import type { MeshData } from "./meshes";

type Rgb = readonly [number, number, number];

/** Rows along the road, columns across, and the metres between two rows. */
export const TRAIL_ROWS = 36;
export const TRAIL_COLUMNS = 9;
export const TRAIL_STEP = 0.5;
/** Mean half width and crest height in metres. */
export const TRAIL_HALF_WIDTH = 1.42;
export const TRAIL_HEIGHT = 0.1;
const TRAIL_Y = 0.02;

/** Height (0..1) and slope across the ribbon: a flat body with a thicker rolled lip, like poured paint. */
const PROFILE = Array.from({ length: TRAIL_COLUMNS }, (_, c) => {
  const u = (c / (TRAIL_COLUMNS - 1)) * 2 - 1, a = Math.abs(u);
  return { u, height: a >= 1 ? 0 : 0.62 + 0.38 * Math.exp(-(((a - 0.75) / 0.18) ** 2)), lean: a > 0.6 ? Math.sign(u) * (a - 0.6) * 1.6 : 0 };
});

/** Half width at a place on the road. The waves are 12 m and longer, so an edge never passes more than 3 times a second. */
export const trailHalfWidth = (road: number): number => TRAIL_HALF_WIDTH + 0.13 * Math.sin(road * 0.5) + 0.07 * Math.sin(road * 0.31 + 1.7);

export class PaintTrail {
  readonly positions = new Float32Array(TRAIL_ROWS * TRAIL_COLUMNS * 3);
  readonly normals = new Float32Array(TRAIL_ROWS * TRAIL_COLUMNS * 3);
  readonly tones = new Float32Array(TRAIL_ROWS * TRAIL_COLUMNS * 3);
  /** Ring of samples: road coordinate, x, r, g, b. */
  private readonly samples = new Float64Array(TRAIL_ROWS * 5);
  private head = 0;
  private count = 0;

  get active(): boolean { return this.count > 1; }

  clear(): void { this.count = 0; }

  /** `road` grows with the distance travelled; `x` is the ball's position across the road. */
  step(road: number, x: number, rgb: Rgb): void {
    const last = this.count > 0 ? this.samples[this.at(1) + 0]! : -Infinity;
    if (this.count > 0 && road < last - 1) this.count = 0;
    // The newest sample rides with the ball; the one behind it is laid down for good.
    if (this.count < 2 || road - last >= TRAIL_STEP) {
      this.head = (this.head + 1) % TRAIL_ROWS;
      this.count = Math.min(TRAIL_ROWS, this.count + 1);
    }
    const o = this.at(0);
    this.samples[o] = road; this.samples[o + 1] = x;
    this.samples[o + 2] = rgb[0]; this.samples[o + 3] = rgb[1]; this.samples[o + 4] = rgb[2];
  }

  /** Writes the mesh in the scrolling road frame, where a point's z is minus its road coordinate. */
  write(): void {
    const front = this.samples[this.at(0)]!;
    for (let row = 0; row < TRAIL_ROWS; row++) {
      const o = this.at(Math.min(row, Math.max(0, this.count - 1)));
      const road = this.samples[o]!, x = this.samples[o + 1]!, behind = front - road;
      const taper = Math.min(1, 0.45 + behind * 0.5), half = trailHalfWidth(road) * taper;
      for (let c = 0; c < TRAIL_COLUMNS; c++) {
        const { u, height, lean } = PROFILE[c]!, k = (row * TRAIL_COLUMNS + c) * 3, inv = 1 / Math.hypot(lean, 1);
        this.positions[k] = x + u * half;
        this.positions[k + 1] = TRAIL_Y + TRAIL_HEIGHT * height * taper;
        this.positions[k + 2] = -road;
        this.normals[k] = lean * inv; this.normals[k + 1] = inv; this.normals[k + 2] = 0;
        this.tones[k] = this.samples[o + 2]!; this.tones[k + 1] = this.samples[o + 3]!; this.tones[k + 2] = this.samples[o + 4]!;
      }
    }
  }

  /** Offset of the sample `back` places behind the newest. */
  private at(back: number): number { return ((this.head - back + TRAIL_ROWS * 2) % TRAIL_ROWS) * 5; }
}

/** The strip's topology with every vertex folded to a point; `PaintTrail` fills it in. */
export function paintTrailMesh(): MeshData {
  const mesh: MeshData = { positions: [], normals: [], uvs: [], indices: [] };
  for (let row = 0; row < TRAIL_ROWS; row++) for (let c = 0; c < TRAIL_COLUMNS; c++) {
    mesh.positions.push(0, 0, 0); mesh.normals.push(0, 1, 0); mesh.uvs.push(c / (TRAIL_COLUMNS - 1), row / (TRAIL_ROWS - 1));
    if (row === 0 || c === 0) continue;
    const d = row * TRAIL_COLUMNS + c, b = d - TRAIL_COLUMNS;
    mesh.indices.push(b - 1, d - 1, b, b, d - 1, d);
  }
  return mesh;
}

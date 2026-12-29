// Cleared cells break into bevelled pieces (presentation only). Every cell of a discharged row splits into chunks in its
// own colour that burst out of the well, fall onto the plinth and the deck, bounce, lie there for a few seconds and
// shrink away. They are ballistic pieces (SettlingDebris) in one instanced draw: they read the rules, never change them,
// and draw randomness from their own seed.
//
// Flash safety: the pieces are darker than the lit cells and never blink.
import { instances, material, type AuraVec3 } from "@aura3d/engine";
import { bakeBevelledBoxes } from "../../showcase-port-shared/bevelledBoxes";
import { SettlingDebris, linearRgb, type DebrisHandle } from "../../showcase-port-shared/settlingDebris";
import { cellPosition, floorY, pieceColors, subjectWidth } from "./scene";
import { BOARD_WIDTH, HIDDEN_ROWS, type Board, type Piece } from "./sim";

export const RUBBLE_NODE = "cell-rubble";
/** Most pieces at once per tier: 44 triangles each. */
export const RUBBLE_LIMIT = { full: 160, mobile: 72, low: 0 } as const;
export type RubbleTier = keyof typeof RUBBLE_LIMIT;

export function rubbleTier(o: { readonly webgpu: boolean; readonly coarse: boolean; readonly low: boolean }): RubbleTier {
  if (o.low) return "low";
  return o.webgpu && !o.coarse ? "full" : "mobile";
}

/** Pieces per cell: five for one row, fewer for more rows, so one discharge never overwrites its own pieces. */
export function piecesPerCell(cells: number, limit: number): number {
  return limit <= 0 || cells <= 0 ? 0 : Math.max(1, Math.min(5, Math.floor((limit * 0.75) / cells)));
}

/** Well plinth (scene.ts): pieces that drop short lie on its top instead of inside it. */
const PLINTH = { halfWidth: (subjectWidth + 0.5) / 2, front: 0.35, top: floorY + 0.3 } as const;
export function rubbleFloor(x: number, z: number): number {
  return z < PLINTH.front && Math.abs(x) < PLINTH.halfWidth ? PLINTH.top : floorY;
}
/** The control consoles either side of the well: a piece bounces off them. */
const onConsole = (x: number, z: number): boolean => Math.abs(Math.abs(x) - 2.6) < 0.68 && Math.abs(z - 1.25) < 0.5;

/** Piece colour: the settled cell's hue, darker than the lit cell. */
const COLORS = Object.fromEntries((Object.keys(pieceColors) as Piece[]).map((kind) => {
  const [r, g, b] = linearRgb(String(pieceColors[kind]));
  return [kind, [r * 0.6, g * 0.6, b * 0.6]];
})) as unknown as Readonly<Record<Piece, AuraVec3>>;

export function rubbleNode() {
  const capacity = RUBBLE_LIMIT.full;
  return instances.custom(bakeBevelledBoxes([{ size: [1, 1, 1] }], { width: 0.16 }), {
    name: "cell rubble",
    material: material.pbr({ name: "broken cell lacquer", color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 0.22, roughness: 0.26, metalness: 0, practical: true }),
    castShadow: true, receiveShadow: true, frustumCulled: false, instanceColorTarget: "both",
    transforms: Array.from({ length: capacity }, () => ({ scale: 1e-4 })),
    colors: Array.from({ length: capacity }, () => "#ffffff")
  }).runtime({ id: RUBBLE_NODE, tags: ["rubble", "runtime"] });
}

export interface CellRubbleOptions {
  readonly resolve: () => DebrisHandle | null | undefined;
  readonly tier: () => RubbleTier;
  readonly reducedMotion: () => boolean;
}

export class CellRubble {
  readonly debris: SettlingDebris;

  constructor(private readonly options: CellRubbleOptions) {
    this.debris = new SettlingDebris({
      capacity: RUBBLE_LIMIT.full,
      limit: () => RUBBLE_LIMIT[options.tier()],
      resolve: options.resolve,
      groundAt: rubbleFloor,
      blocked: onConsole,
      lostBelow: floorY - 1,
      reducedMotion: options.reducedMotion,
      seed: 0x2b1f
    });
  }

  /** Breaks the full rows of `board` (the board with the locked piece in it, before the rows are removed). */
  shatter(board: Board, rows: readonly number[]): number {
    const visible = rows.filter((row) => row >= HIDDEN_ROWS);
    const count = piecesPerCell(visible.length * BOARD_WIDTH, RUBBLE_LIMIT[this.options.tier()]);
    let thrown = 0;
    if (count === 0) return thrown;
    for (const row of visible) {
      for (let x = 0; x < BOARD_WIDTH; x += 1) {
        const kind = board[row]?.[x];
        if (!kind) continue;
        const [px, py] = cellPosition(x, row);
        // Forward out of the well and a little outwards; z speed is always positive, so nothing flies back into it.
        thrown += this.debris.burst({
          at: [px, py, 0.26], count, direction: [px * 0.25, 0.55, 1], speed: [0.9, 2.6], spread: 0.45,
          size: [0.1, 0.17], shape: [1, 0.75, 0.85], color: COLORS[kind], seconds: 6
        });
      }
    }
    return thrown;
  }

  step(dt: number): void { this.debris.step(dt); }
  clear(): void { this.debris.clear(); }
  dispose(): void { this.debris.dispose(); }
}

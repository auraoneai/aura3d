import type { ShaderGraphNode, ShaderGraphResource } from "../program/ShaderGraphCompiler";
import type { AtlasTile } from "./ShadowAtlas";

/** A view's atlas can come from either the per-face or cube-block planner. */
export interface TileShadowAtlas {
  readonly atlasSize: number;
  readonly tiles: readonly Pick<AtlasTile, "lightIndex" | "face" | "allocation">[];
}

export interface TileShadowKey {
  readonly view: string;
  readonly lightIndex: number;
  readonly face: number;
}

export interface TileShadowGraph {
  readonly tileId: string;
  readonly nodes: readonly ShaderGraphNode[];
  readonly resource: ShaderGraphResource;
  /** f32 visibility, 1 when lit. */
  readonly output: string;
  /** Rebuild the fragment if the referenced view or light was replaced. */
  readonly isCurrent: () => boolean;
}

type Tile = TileShadowAtlas["tiles"][number];
type UV = readonly [number, number];

function overlaps(a: Tile["allocation"], b: Tile["allocation"]): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Mip-zero, lower-left depth atlas. UVs are local to one face, including any filter offset. */
export class TileShadowNode {
  private readonly views = new Map<string, TileShadowAtlas>();

  /** Replace an entire view atomically. Never retain a planner's mutable allocation objects. */
  setView(view: string, atlas: TileShadowAtlas): void {
    const { atlasSize } = atlas;
    if (!view || !Number.isSafeInteger(atlasSize) || atlasSize <= 0 || atlasSize > 2 ** 24) {
      throw new RangeError("Invalid shadow view or atlas size");
    }
    const tiles: Tile[] = [];
    for (const { lightIndex, face, allocation } of atlas.tiles) {
      const { id, x, y, width, height } = allocation;
      if (![lightIndex, face, x, y, width, height].every(Number.isSafeInteger) || lightIndex < 0 ||
          face < 0 || face > 5 || !id || x < 0 || y < 0 || width < 1 || height < 1 ||
          x + width > atlasSize || y + height > atlasSize) {
        throw new RangeError("Invalid shadow tile");
      }
      if (tiles.some(t => t.allocation.id === id || (t.lightIndex === lightIndex && t.face === face) ||
          overlaps(t.allocation, allocation))) {
        throw new RangeError("Duplicate or overlapping shadow tile");
      }
      tiles.push(Object.freeze({ lightIndex, face, allocation: Object.freeze({ ...allocation }) }));
    }
    this.views.set(view, Object.freeze({ atlasSize, tiles: Object.freeze(tiles) }));
  }

  invalidateLight(lightIndex: number, view?: string): void {
    for (const [name, atlas] of this.views) {
      if (view !== undefined && name !== view) continue;
      const tiles = atlas.tiles.filter(t => t.lightIndex !== lightIndex);
      if (tiles.length !== atlas.tiles.length) {
        this.views.set(name, Object.freeze({ atlasSize: atlas.atlasSize, tiles: Object.freeze(tiles) }));
      }
    }
  }

  invalidateView(view: string): void { this.views.delete(view); }

  atlas(view: string): TileShadowAtlas | undefined { return this.views.get(view); }

  /** Half-open atlas coordinates; gaps and coordinates outside the atlas return no key. */
  locate(view: string, uv: UV): TileShadowKey | undefined {
    const atlas = this.views.get(view);
    if (!atlas) return undefined;
    const x = uv[0] * atlas.atlasSize;
    const y = uv[1] * atlas.atlasSize;
    const tile = atlas.tiles.find(({ allocation: a }) =>
      x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height);
    return tile && { view, lightIndex: tile.lightIndex, face: tile.face };
  }

  private tile(key: TileShadowKey): Tile | undefined {
    return this.views.get(key.view)?.tiles.find(t => t.lightIndex === key.lightIndex && t.face === key.face);
  }

  /** CPU reference. Supply projected depth after bias, in the same space as the stored depth. */
  sample(key: TileShadowKey, uv: UV, depth: number, read: (x: number, y: number) => number) {
    const a = this.tile(key)?.allocation;
    if (!a) throw new RangeError("Unbound shadow tile");
    if (![...uv, depth].every(Number.isFinite)) throw new RangeError("Invalid shadow coordinates");
    const x = a.x + Math.min(a.width - 1, Math.max(0, Math.floor(uv[0] * a.width)));
    const y = a.y + Math.min(a.height - 1, Math.max(0, Math.floor(uv[1] * a.height)));
    return { tileId: a.id, x, y, visibility: depth <= read(x, y) ? 1 : 0 };
  }

  /** Compose into a material graph with existing vec2 local UV and f32 biased receiver depth node IDs.
   * Declare the returned depth2d resource once per atlas, even when composing multiple taps. */
  graph(key: TileShadowKey, prefix: string, resource: string, uv: string, depth: string): TileShadowGraph {
    const binding = { ...key };
    const tile = this.tile(binding);
    if (!tile) throw new RangeError("Unbound shadow tile");
    const { id, x, y, width, height } = tile.allocation;
    const name = (suffix: string) => prefix + "_" + suffix;
    const output = name("visibility");
    return {
      tileId: id, output, resource: { name: resource, kind: "depth2d" },
      isCurrent: () => this.tile(binding) === tile,
      nodes: [
        { id: name("size"), op: "constant", type: "vec2", value: [width, height] },
        { id: name("first"), op: "constant", type: "vec2", value: [x, y] },
        { id: name("last"), op: "constant", type: "vec2", value: [x + width - 1, y + height - 1] },
        { id: name("scaled"), op: "mul", type: "vec2", inputs: [uv, name("size")] },
        { id: name("local"), op: "floor", type: "vec2", inputs: [name("scaled")] },
        { id: name("pixel"), op: "add", type: "vec2", inputs: [name("first"), name("local")] },
        { id: name("safe"), op: "clamp", type: "vec2", inputs: [name("pixel"), name("first"), name("last")] },
        { id: name("stored"), op: "textureLoad", type: "f32", resource, inputs: [name("safe")] },
        { id: output, op: "step", type: "f32", inputs: [depth, name("stored")] }
      ]
    };
  }
}

/** Draw over a lower-left-origin atlas preview displayed on a top-left-origin canvas. */
export class TileShadowNodeHelper {
  constructor(private readonly node: TileShadowNode) {}

  draw(ctx: Pick<CanvasRenderingContext2D, "strokeRect" | "fillText">, view: string, width: number, height: number): void {
    const atlas = this.node.atlas(view);
    if (!atlas) return;
    const sx = width / atlas.atlasSize;
    const sy = height / atlas.atlasSize;
    for (const { allocation: a } of atlas.tiles) {
      const x = a.x * sx;
      const y = (atlas.atlasSize - a.y - a.height) * sy;
      ctx.strokeRect(x, y, a.width * sx, a.height * sy);
      ctx.fillText(a.id, x + 2, y + 12, a.width * sx);
    }
  }
}

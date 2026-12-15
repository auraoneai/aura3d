import type { AuraCustomGeometrySpec } from "../RootGeometry.js";
import { computeAuraCreasedNormals } from "./GeometryUtilities.js";

export interface TileCreasedNormalsOptions {
  /** Radians, default PI/3. Tile positions must be in a common coordinate space. */
  readonly creaseAngle?: number;
  /** Least recently processed tile is evicted first. Default 16. */
  readonly maxTiles?: number;
  /** Request a normal buffer refresh on an already loaded tile. */
  readonly onNormalsChanged?: (id: string) => void;
}

type Mesh = AuraCustomGeometrySpec & { readonly positions: Float32Array; readonly normals: Float32Array };
type Tile = { source: readonly AuraCustomGeometrySpec[]; output: readonly AuraCustomGeometrySpec[]; meshes: Mesh[] };

/**
 * Load hook for static tile primitives. Keep the returned specs while resident.
 * Shared edges are matched by exact endpoints and opposite winding. Adding or
 * removing a neighbor updates existing normal buffers in place. Reload a changed
 * tile with a fresh primitive list. The cache owns no GPU resources.
 */
export class TileCreasedNormalsPlugin {
  private readonly tiles = new Map<string, Tile>();
  private readonly limit: number;
  private readonly angle: number;
  constructor(private readonly options: TileCreasedNormalsOptions = {}) {
    this.limit = options.maxTiles ?? 16;
    this.angle = options.creaseAngle ?? Math.PI / 3;
    if (!Number.isSafeInteger(this.limit) || this.limit < 1) throw new Error("maxTiles must be a positive integer.");
    if (!Number.isFinite(this.angle) || this.angle < 0 || this.angle > Math.PI) throw new Error("Invalid crease angle.");
  }

  get size(): number { return this.tiles.size; }
  has(id: string): boolean { return this.tiles.has(id); }

  processTileModel(id: string, primitives: readonly AuraCustomGeometrySpec[]): readonly AuraCustomGeometrySpec[] {
    const cached = this.tiles.get(id);
    if (cached && cached.source === primitives) {
      this.tiles.delete(id);
      this.tiles.set(id, cached);
      return cached.output;
    }
    const meshes: Mesh[] = [];
    const output = primitives.map((spec) => {
      if ((spec.topology && spec.topology !== "triangles") || spec.dynamic || spec.morphTargets?.length) return spec;
      const mesh = computeAuraCreasedNormals(spec, this.angle) as Mesh;
      meshes.push(mesh);
      return mesh;
    });
    this.tiles.delete(id);
    this.tiles.set(id, { source: primitives, output, meshes });
    if (this.size > this.limit) this.tiles.delete(this.tiles.keys().next().value!);
    this.refresh(id);
    return output;
  }

  disposeTile(id: string): void {
    if (this.tiles.delete(id)) this.refresh();
  }

  dispose(): void { this.tiles.clear(); }

  private refresh(loading?: string): void {
    const meshes = Array.from(this.tiles.values()).flatMap(tile => tile.meshes);
    if (!meshes.length || (meshes.length === 1 && loading !== undefined && this.size === 1)) return;
    // The remapped meshes are in corner order. Only positions are merged so
    // different UVs, vertex formats and material groups can share a seam.
    const positions = new Float32Array(meshes.reduce((n, mesh) => n + mesh.positions.length, 0));
    let offset = 0;
    for (const mesh of meshes) {
      positions.set(mesh.positions, offset);
      offset += mesh.positions.length;
    }
    const normals = computeAuraCreasedNormals({ kind: "aura-custom-geometry", positions, indices: [] }, this.angle).normals as Float32Array;
    offset = 0;
    const changed: string[] = [];
    for (const [id, tile] of this.tiles) {
      let dirty = false;
      for (const mesh of tile.meshes) {
        const next = normals.subarray(offset, offset + mesh.normals.length);
        if (next.some((v, i) => v !== mesh.normals[i])) {
          mesh.normals.set(next);
          dirty = true;
        }
        offset += next.length;
      }
      if (dirty && id !== loading) changed.push(id);
    }
    for (const id of changed) this.options.onNormalsChanged?.(id);
  }
}

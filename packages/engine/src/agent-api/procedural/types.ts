import type { AuraCustomGeometrySpec } from "../RootGeometry.js";

/**
 * Read-only `[x, y]` pair. Lathe profiles use it as `[radius, y]`; sweep profiles and `path2d` points use it as
 * a 2D point.
 */
export type ProceduralVec2 = readonly [number, number];
/** Read-only `[x, y, z]` triple: a point, an offset, a per-axis scale or Euler angles in radians. */
export type ProceduralVec3 = readonly [number, number, number];
/**
 * Read-only `[r, g, b, a]` colour with each channel in `0..1`. It is written to the vertex colour attribute as
 * given, with no sRGB conversion, and multiplies the material colour when the mesh is drawn.
 */
export type ProceduralColor = readonly [number, number, number, number];
/**
 * The custom geometry spec every procedural builder returns: `Float32Array` positions, normals and UVs,
 * `Uint32Array` indices and tight bounds. Pass it to `geometry.custom(spec, { material })` or to
 * `composeGeometry`.
 */
export type ProceduralGeometry = AuraCustomGeometrySpec;

/** Plain-array buffers every helper fills before they are wrapped into a custom geometry spec. */
export interface GeometryBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

export function newBuffers(): GeometryBuffers {
  return { positions: [], normals: [], uvs: [], indices: [] };
}

export function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`procedural: ${name} must be a finite number`);
}

export function assertInt(value: number, name: string, min: number): void {
  if (!Number.isInteger(value) || value < min) throw new RangeError(`procedural: ${name} must be an integer >= ${min}`);
}

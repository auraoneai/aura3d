// The drivable surface of the procedural circuit (src/circuit.ts). The query
// is a createMeshSurfaceQuery BVH over the exact station-grid triangles the
// scene draws as asphalt, kerbs and verge (src/circuit-scene.ts), plus the pit
// apron, so a car's wheels sample the visible road and never float or sink.
// It replaces the grid formerly extracted from the retired third-party track
// GLB (assets/retired/trackModel-2026-11-26/extract-track-surface.mjs, history only).
import { createMeshSurfaceQuery, type MeshSurfaceQuery } from "@aura3d/engine";
import { drivableSurfaceGeometry } from "./circuit";

/** The one mesh surface query every vehicle Y in this route derives from. */
export const trackMeshQuery: MeshSurfaceQuery = createMeshSurfaceQuery(drivableSurfaceGeometry(), undefined, { fallbackHeight: 0 });

export interface TrackSample {
  readonly height: number;
  readonly hit: boolean;
}

/** Ground sample at a world point: a downward raycast over the circuit mesh. */
export function sampleTrackAt(x: number, z: number): TrackSample {
  const s = trackMeshQuery.sample(x, z);
  return { height: s.height, hit: s.hit };
}

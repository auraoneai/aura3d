import { composeGeometry } from "./compose.js";
import type { ProceduralCurve3 } from "./curves.js";
import { finishGeometry } from "./finish.js";
import { heightfieldGeometry } from "./surfaces.js";
import { sampleSweepFrames, sweepFrames, sweepGeometry } from "./sweep.js";
import { assertFinite, assertInt, newBuffers, type ProceduralGeometry, type ProceduralVec2, type ProceduralVec3 } from "./types.js";

export interface AuraCoasterOptions {
  readonly path: ProceduralCurve3;
  /** Number of equally spaced intervals between ties. */
  readonly steps?: number;
  /** Rail center separation in metres. */
  readonly gauge?: number;
  readonly railRadius?: number;
  /** Place a column at every nth tie. */
  readonly supportEvery?: number;
  /** Generate a landscape and projected strip for use with a translucent shadow material. */
  readonly scenery?: { readonly margin?: number; readonly segments?: number };
  /** World-space ground elevation, default zero. */
  readonly terrainHeight?: (x: number, z: number) => number;
}

export interface AuraCoasterTrack {
  readonly rails: readonly [ProceduralGeometry, ProceduralGeometry];
  readonly ties: ProceduralGeometry;
  readonly supports: ProceduralGeometry;
  readonly feet: readonly ProceduralVec3[];
  readonly length: number;
  readonly scenery?: { readonly ground: ProceduralGeometry; readonly shadow: ProceduralGeometry };
}

const offset = (p: ProceduralVec3, axis: ProceduralVec3, d: number): ProceduralVec3 =>
  [p[0] + d * axis[0], p[1] + d * axis[1], p[2] + d * axis[2]];

/** Four renderable meshes. Rail rings and ties share a transported frame, including the loop seam. */
export function createAuraCoasterTrack(options: AuraCoasterOptions): AuraCoasterTrack {
  const { path, steps = 128, gauge = 1.4, railRadius = 0.055, supportEvery = 6, terrainHeight = () => 0 } = options;
  assertInt(steps, "coaster steps", path.closed ? 3 : 1);
  assertInt(supportEvery, "supportEvery", 1);
  assertFinite(gauge, "gauge");
  assertFinite(railRadius, "railRadius");
  if (railRadius <= 0 || gauge <= 2 * railRadius) throw new RangeError("coaster rails need a positive radius and clear separation");
  const frames = sampleSweepFrames(path, steps);
  const { B, N, samples } = frames;
  const ties: ProceduralGeometry[] = [], supports: ProceduralGeometry[] = [], feet: ProceduralVec3[] = [];
  for (let i = 0; i < (path.closed ? steps : steps + 1); i++) {
    const side = B[i]!;
    if (Math.hypot(...side) < 0.999) throw new RangeError("coaster frame is singular, check path or increase steps");
    const center = offset(samples.points[i]!, N[i]!, -1.6 * railRadius);
    const half = gauge / 2 + 3 * railRadius;
    ties.push(sweepGeometry({
      path: [offset(center, side, -half), offset(center, side, half)],
      steps: 1, radius: railRadius, profile: [[-1, -1], [1, -1], [1, 1], [-1, 1]]
    }));
    if (i % supportEvery !== 0 && (path.closed || i !== steps)) continue;
    const y = terrainHeight(center[0], center[2]);
    assertFinite(y, "terrain height");
    if (y >= center[1]) throw new RangeError("coaster support must start above terrain");
    const foot: ProceduralVec3 = [center[0], y, center[2]];
    feet.push(foot);
    supports.push(sweepGeometry({ path: [foot, center], steps: 1, radius: railRadius * 2, radialSegments: 8 }));
  }
  function rail(distance: number): ProceduralGeometry {
    const profile = Array.from({ length: 12 }, (_, k): ProceduralVec2 => {
      const angle = k * Math.PI / 6;
      return [railRadius * Math.cos(angle), distance + railRadius * Math.sin(angle)];
    });
    return sweepFrames(frames, profile, () => 1);
  }
  const merge = (parts: ProceduralGeometry[]) => composeGeometry(parts.map(geometry => ({ geometry })));
  function scenery() {
    const { margin = 8, segments = 64 } = options.scenery!;
    assertFinite(margin, "scenery margin");
    if (margin < 0) throw new RangeError("scenery margin must be nonnegative");
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const strip = newBuffers();
    for (let i = 0; i <= steps; i++) {
      for (const sign of [-1, 1]) {
        const [x, , z] = offset(samples.points[i]!, B[i]!, sign * (gauge / 2 + 3 * railRadius));
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        z0 = Math.min(z0, z); z1 = Math.max(z1, z);
        strip.positions.push(x, terrainHeight(x, z) + 0.005, z);
        strip.normals.push(0, 1, 0);
        strip.uvs.push(sign === -1 ? 0 : 1, i / steps);
      }
      if (i === 0) continue;
      // Projection reverses winding on inverted sections. Skip edge-on triangles.
      const a = 2 * i - 2;
      for (const [u, v, w] of [[a, a + 1, a + 2], [a + 1, a + 3, a + 2]] as const) {
        const delta = (j: number, k: number) => strip.positions[3 * j + k]! - strip.positions[3 * u + k]!;
        const area = delta(v, 2) * delta(w, 0) - delta(v, 0) * delta(w, 2);
        if (Math.abs(area) > 1e-10) strip.indices.push(u, area > 0 ? v : w, area > 0 ? w : v);
      }
    }
    if (!strip.indices.length) throw new RangeError("coaster has no projected shadow area");
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const terrain = heightfieldGeometry({
      size: [x1 - x0 + 2 * margin, z1 - z0 + 2 * margin], segments,
      heightAt: (x, z) => terrainHeight(x + cx, z + cz),
      colorAt: (_x, _z, _height, slope) => [0.2 + slope * 0.2, 0.45 - slope * 0.25, 0.15, 1]
    });
    return {
      ground: composeGeometry([{ geometry: terrain, position: [cx, 0, cz] }]),
      shadow: finishGeometry(strip)
    };
  }
  return { ...(options.scenery ? { scenery: scenery() } : {}), rails: [rail(-gauge / 2), rail(gauge / 2)], ties: merge(ties), supports: merge(supports), feet, length: samples.totalLength };
}

import type { WebXRPlaneSample } from "@aura3d/input";
import { earcut } from "@aura3d/math";
import { quaternionToEulerZYX } from "../compiler/sceneGraph.js";
import { geometry } from "../nodes/geometry.js";
import type { AuraMaterialSpec, AuraRuntimeNodeHandle, AuraRuntimeNodeRegistry, AuraVec3 } from "../nodes/types.js";
import { decomposeMatrix } from "../sceneGraph.js";
import type { AuraXRRuntime } from "./types.js";

interface PlaneEntry {
  readonly handle: AuraRuntimeNodeHandle;
  readonly polygon: WebXRPlaneSample["polygon"];
}

export function createXRPlanes(options: {
  readonly runtime: AuraXRRuntime;
  readonly nodes: AuraRuntimeNodeRegistry;
  readonly id?: string;
  readonly mode?: "bounds" | "polygon";
  readonly material?: AuraMaterialSpec;
}): { dispose(): void } {
  const { runtime, nodes } = options;
  const add = nodes.add?.bind(nodes);
  const remove = nodes.remove?.bind(nodes);
  if (!add || !remove) throw new Error("XR planes require a mutable node registry.");
  const entries = new Map<number, PlaneEntry>();
  const clear = () => {
    for (const { handle } of entries.values()) remove(handle);
    entries.clear();
  };
  const offPose = runtime.on("pose", ({ sample }) => {
    const present = new Set(sample.planes.map(({ id }) => id));
    for (const [id, entry] of entries) if (!present.has(id)) {
      entries.delete(id);
      remove(entry.handle);
    }
    for (const plane of sample.planes) {
      let entry = entries.get(plane.id);
      const pose = plane.matrix ? decomposeMatrix(Float32Array.from(plane.matrix)) : null;
      if (!pose || !pose.quaternion.every(Number.isFinite)) {
        entry?.handle.setVisible(false);
        continue;
      }
      const position = pose.position;
      const rotation = quaternionToEulerZYX(pose.quaternion);
      if (entry && (nodes.get(entry.handle.id) !== entry.handle || !samePolygon(entry.polygon, plane.polygon))) {
        entries.delete(plane.id);
        remove(entry.handle);
        entry = undefined;
      }
      if (!entry) {
        const mesh = planeGeometry(plane.polygon, options.mode ?? "bounds");
        if (!mesh) continue;
        const id = `${options.id ?? "xr-planes"}/${plane.id}`;
        const handle = add(geometry.custom(mesh, {
          position, rotation, material: options.material ?? { color: "#60a5fa", doubleSided: true }
        }).runtime({ id }).toJSON());
        entries.set(plane.id, { handle, polygon: plane.polygon });
      } else {
        entry.handle.setTransform({ position, rotation });
        entry.handle.setVisible(true);
      }
    }
  });
  const offEnd = runtime.on("sessionend", clear);
  const offReset = runtime.on("reset", clear);
  return { dispose() { offPose(); offEnd(); offReset(); clear(); } };
}

function samePolygon(a: WebXRPlaneSample["polygon"], b: WebXRPlaneSample["polygon"]): boolean {
  return a.length === b.length && a.every((point, index) => point.every((value, axis) => value === b[index][axis]));
}

function planeGeometry(polygon: WebXRPlaneSample["polygon"], mode: "bounds" | "polygon") {
  if (polygon.length < 3) return undefined;
  let positions: readonly AuraVec3[] = polygon;
  if (mode === "bounds") {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const [x, , z] of polygon) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    if (minX === maxX || minZ === maxZ) return undefined;
    positions = [[minX, 0, minZ], [minX, 0, maxZ], [maxX, 0, maxZ], [maxX, 0, minZ]];
  }
  let indices: number[];
  try { indices = earcut(positions.flatMap(([x, , z]) => [x, -z]), null); }
  catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
  return indices.length ? geometry.define({ positions, indices }) : undefined;
}

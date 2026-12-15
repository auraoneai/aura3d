import type { WebXRPlaneSample } from "@aura3d/input";
import { triangulateShape } from "@aura3d/math";
import { geometry } from "../nodes/geometry.js";
import type { AuraMaterialSpec } from "../nodes/types.js";
import type { AuraXRNodeRegistryLike } from "./XRInputRig.js";
import { attachXRSceneHelpers, quaternionFromMatrix, quaternionToEuler, type AuraXRSceneHelpers } from "./XRSceneHelpers.js";
import type { AuraXRRuntime } from "./types.js";

export interface AuraXRPlaneMeshOptions {
  readonly nodes: AuraXRNodeRegistryLike;
  readonly id?: string;
  readonly mode?: "polygon" | "bounds";
  readonly material?: AuraMaterialSpec;
}

export function attachXRPlaneMeshes(runtime: AuraXRRuntime, options: AuraXRPlaneMeshOptions): AuraXRSceneHelpers {
  const { nodes, id = "xr-plane" } = options;
  if (!nodes.add || !nodes.get || !nodes.remove) throw new TypeError("XR plane meshes need a mutable node registry");
  const tracked = new Map<number, WebXRPlaneSample>();
  const nodeId = (planeId: number) => `${id}/${planeId}`;
  return attachXRSceneHelpers(runtime, {
    onPlanes(planes) {
      const present = new Set(planes.map((plane) => plane.id));
      for (const planeId of tracked.keys()) if (!present.has(planeId)) {
        nodes.remove!(nodeId(planeId));
        tracked.delete(planeId);
      }
      for (const plane of planes) {
        const name = nodeId(plane.id);
        const previous = tracked.get(plane.id);
        let handle = previous ? nodes.get!(name) : undefined;
        const changed = !previous || (plane.lastChangedTime !== null
          ? plane.lastChangedTime !== previous.lastChangedTime
          : !samePolygon(plane.polygon, previous.polygon));
        if (!handle || changed) {
          const spec = planeGeometry(plane, options.mode);
          if (!spec) {
            handle?.setVisible(false);
            if (previous) tracked.set(plane.id, plane);
            continue;
          }
          if (handle) handle.setGeometry?.(spec);
          else {
            nodes.add!(geometry.custom(geometry.dynamic(spec), {
              name, material: options.material ?? { color: "#60a5fa", doubleSided: true }, castShadow: false
            }).runtime({ id: name }));
            handle = nodes.get!(name);
          }
          tracked.set(plane.id, plane);
        }
        if (plane.matrix) {
          handle?.setPosition(plane.matrix[12]!, plane.matrix[13]!, plane.matrix[14]!);
          handle?.setRotation(...quaternionToEuler(quaternionFromMatrix(plane.matrix)));
        }
        handle?.setVisible(plane.matrix !== null);
      }
    }
  });
}

function samePolygon(a: WebXRPlaneSample["polygon"], b: WebXRPlaneSample["polygon"]): boolean {
  return a.length === b.length && a.every((p, i) => p.every((v, axis) => v === b[i]![axis]));
}

function planeGeometry(plane: WebXRPlaneSample, mode: "polygon" | "bounds" = "polygon") {
  let points = plane.polygon;
  if (points.length >= 4) {
    const first = points[0]!, last = points[points.length - 1]!;
    if (first[0] === last[0] && first[1] === last[1] && first[2] === last[2]) points = points.slice(0, -1);
  }
  if (points.length < 3) return undefined;
  if (mode === "bounds") {
    const xs = points.map(point => point[0]);
    const zs = points.map(point => point[2]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    if (!(x1 > x0 && z1 > z0)) return undefined;
    points = [[x0, 0, z0], [x0, 0, z1], [x1, 0, z1], [x1, 0, z0]];
  }
  const outline = points.map(([x, , z]) => ({ x, y: -z }));
  try {
    const indices = triangulateShape(outline, []).flat();
    if (indices.length === 0) return undefined;
    return {
      positions: Float32Array.from(points.flat()),
      normals: Float32Array.from(points.flatMap(() => [0, 1, 0])),
      indices: Uint32Array.from(indices)
    };
  } catch {
    return undefined;
  }
}

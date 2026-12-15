import { frustumMat4, lookAtMat4, multiplyMat4 } from "@aura3d/scene/math";
import type { AuraGlassSurfaceNode, AuraMirrorSurfaceNode } from "../nodes/surfaces.js";

type V = readonly [number, number, number];
const dot = (a: V, b: V) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a: V, b: V): V => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const scale = (v: V, k: number): V => [v[0]*k, v[1]*k, v[2]*k];
const add = (a: V, b: V): V => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
function unit(v: V): V {
  const length = Math.hypot(...v);
  if (!(length > 1e-8 && Number.isFinite(length))) throw new RangeError("Degenerate pane basis");
  return scale(v, 1 / length);
}

/** Fit an asymmetric frustum with its near plane exactly at the glass. */
export function glassPaneViewProjection(eye: V, centre: V, size: readonly [number, number],
  far = 1000, normal: V = [0, 0, 1], up: V = [0, 1, 0]) {
  const n = unit(normal);
  const delta = add(centre, scale(eye, -1));
  const offset = -dot(n, delta);
  if (!Number.isFinite(offset) || Math.abs(offset) < 1e-4) return undefined;
  const facing = offset > 0 ? 1 : -1;
  const toward = scale(n, facing);
  const right = unit(cross(up, toward));
  const vertical = cross(toward, right);
  const dx = dot(delta, right), dy = dot(delta, vertical);
  const near = Math.abs(offset);
  const projectionMatrix = frustumMat4(dx-size[0]/2, dx+size[0]/2, dy-size[1]/2, dy+size[1]/2, near, Math.max(far, near+1));
  const viewMatrix = lookAtMat4([...eye], [...add(eye, scale(toward, -1))], [...vertical]);
  return { facing, viewMatrix, projectionMatrix, viewProjection: Float32Array.from(multiplyMat4(projectionMatrix, viewMatrix)) };
}

export function surfaceFrame(node: AuraMirrorSurfaceNode | AuraGlassSurfaceNode, matrix: ArrayLike<number>, eye: V) {
  const mirror = node.surface === "mirror";
  const n = unit(node.plane?.normal ?? (mirror ? [0, 1, 0] : [0, 0, 1]));
  const up = node.plane?.up ?? (Math.abs(n[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0]);
  const right = unit(cross(up, n));
  const transform = (v: V): V => {
    const row = (i: number) => dot(v, [matrix[i]!, matrix[i+4]!, matrix[i+8]!]);
    return [row(0), row(1), row(2)];
  };
  const x = scale(transform(right), node.size[0]);
  const y = scale(transform(cross(n, right)), node.size[1]);
  // cross(Mx, My) = det(M) M^-T cross(x, y), including nonuniform scale.
  const normal = unit(cross(x, y));
  const centre: V = [matrix[12]!, matrix[13]!, matrix[14]!];
  const horizontal = unit(x);
  const vertical = cross(normal, horizontal);
  const skew = dot(horizontal, y);
  const width = Math.hypot(...x);
  const captureEye = mirror ? add(eye, scale(normal, 2 * dot(add(centre, scale(eye, -1)), normal))) : eye;
  const pane = glassPaneViewProjection(captureEye, centre, [width + Math.abs(skew), dot(vertical, y)], 1000, normal, vertical);
  if (!pane) return undefined;
  const modelMatrix = new Float32Array([...x, 0, ...y, 0, ...scale(normal, 0.02), 0, ...centre, 1]);
  const uv = (u: number, v: number) => [
    0.5 + pane.facing * ((u-0.5)*width + (v-0.5)*skew) / (width + Math.abs(skew)), v
  ] as const;
  return { ...pane, modelMatrix, centre, normal, vertical, uv, target: add(eye, scale(normal, pane.facing)) };
}

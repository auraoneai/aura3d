/**
 * Ray intersection for lines, points and sprites, used by `raycast` in mesh
 * mode. A line or a point has no surface, so a hit is a ray that passes within
 * a threshold distance of it. A sprite is a camera-facing quad, so it needs the
 * camera the picture was drawn with.
 */

import type { AuraLineNode, AuraPointsNode, AuraSpriteNode, AuraVec3 } from "./nodes/types.js";
import { expandedLineWidth } from "./nodes/lines.js";
import { lineSegmentPairs } from "./LineSegmentPairs.js";

/** One line, point or sprite hit, before the node identity is attached. */
export interface GraphPrimitiveHit {
  /** World point on the ray at the hit depth. */
  readonly point: AuraVec3;
  /** Distance along the ray to `point`. */
  readonly distance: number;
  /** Unit direction from the hit back toward the ray origin side. */
  readonly normal: AuraVec3;
  /** Segment index for a line, point index for points; absent for a sprite. */
  readonly index?: number;
  /** World distance from the ray hit to the sampled point on the primitive. */
  readonly distanceToRay: number;
  /** Sampled point on the line itself, or the point itself. */
  readonly pointOnPrimitive?: AuraVec3;
  /** Position on the sprite quad, (0, 0) bottom-left to (1, 1) top-right. */
  readonly uv?: readonly [number, number];
}

const sub = (a: AuraVec3, b: AuraVec3): AuraVec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: AuraVec3, b: AuraVec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: AuraVec3, b: AuraVec3): AuraVec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (origin: AuraVec3, direction: AuraVec3, t: number): AuraVec3 => [origin[0] + direction[0] * t, origin[1] + direction[1] * t, origin[2] + direction[2] * t];
const length = (a: AuraVec3): number => Math.hypot(a[0], a[1], a[2]);

function transformPoint(matrix: ArrayLike<number>, point: AuraVec3): AuraVec3 {
  return [
    matrix[0]! * point[0] + matrix[4]! * point[1] + matrix[8]! * point[2] + matrix[12]!,
    matrix[1]! * point[0] + matrix[5]! * point[1] + matrix[9]! * point[2] + matrix[13]!,
    matrix[2]! * point[0] + matrix[6]! * point[1] + matrix[10]! * point[2] + matrix[14]!
  ];
}

/** Positions as a flat xyz array, whichever of the three accepted shapes the node holds. */
export function flatXyz(positions: readonly AuraVec3[] | readonly number[] | Float32Array): ArrayLike<number> {
  if (positions instanceof Float32Array) return positions;
  if (positions.length > 0 && typeof positions[0] !== "number") {
    const list = positions as readonly AuraVec3[];
    const out = new Float32Array(list.length * 3);
    for (let i = 0; i < list.length; i += 1) out.set(list[i]!, i * 3);
    return out;
  }
  return positions as readonly number[];
}

/**
 * Closest approach between a ray (unit `direction`, parameter `t >= 0`) and a
 * segment `a`-`b`. Returns the ray parameter, the point on the segment and the
 * distance between the two closest points.
 *
 * With P(t) = origin + t d and Q(s) = a + s e (e = b - a), the squared distance
 * is minimised where its two partial derivatives vanish. Writing r = origin - a,
 * A = d.d = 1, B = d.e, C = e.e, D = d.r and E = e.r, the unconstrained minimum
 * is s = (E - B D) / (C - B^2) and t = B s - D. Each parameter is then clamped
 * to its range and the other is re-solved for the clamped value.
 */
export function closestRaySegment(origin: AuraVec3, direction: AuraVec3, a: AuraVec3, b: AuraVec3): { readonly t: number; readonly onSegment: AuraVec3; readonly distance: number } {
  const e = sub(b, a);
  const r = sub(origin, a);
  const C = dot(e, e);
  const D = dot(direction, r);
  // A zero-length segment is a point: project it onto the ray.
  if (!(C > 1e-24)) {
    const t = Math.max(0, -D);
    return { t, onSegment: a, distance: length(sub(along(origin, direction, t), a)) };
  }
  const B = dot(direction, e);
  const E = dot(e, r);
  const denominator = C - B * B;
  // Parallel (or nearly): the distance does not depend on s, so any s is a minimum; take the start.
  let s = denominator > 1e-10 * C ? (E - B * D) / denominator : 0;
  s = Math.min(1, Math.max(0, s));
  // Best ray parameter for that point on the segment.
  let t = B * s - D;
  if (t < 0) {
    // The closest approach would be behind the origin: stay at the origin and take the segment point nearest it.
    t = 0;
    s = Math.min(1, Math.max(0, E / C));
  } else if (!(denominator > 1e-10 * C)) {
    // Parallel and in front: the nearest segment point to P(t) is the same distance for every s; keep s = 0.
  }
  const onSegment = along(a, e, s);
  return { t, onSegment, distance: length(sub(along(origin, direction, t), onSegment)) };
}

function backward(direction: AuraVec3): AuraVec3 {
  return [-direction[0], -direction[1], -direction[2]];
}

export interface LineQueryProjection {
  readonly viewProjection: Float32Array;
  readonly viewport: readonly [width: number, height: number];
  readonly ndc: readonly [number, number];
}

function clipPosition(matrix: Float32Array, [x, y, z]: AuraVec3) {
  return {
    x: matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!,
    y: matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!,
    z: matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!,
    w: matrix[3]! * x + matrix[7]! * y + matrix[11]! * z + matrix[15]!
  };
}

function pickPixelStroke(
  start: AuraVec3, end: AuraVec3, width: number, origin: AuraVec3, direction: AuraVec3,
  { viewProjection, viewport: [w, h], ndc }: LineQueryProjection
): ReturnType<typeof closestRaySegment> | undefined {
  const a = clipPosition(viewProjection, start);
  const b = clipPosition(viewProjection, end);
  let from = 0;
  let to = 1;
  // Clip the centerline to the camera's depth range before the perspective divide.
  for (const [first, last] of [[a.w + a.z, b.w + b.z], [a.w - a.z, b.w - b.z]] as const) {
    if (first < 0 && last < 0) return undefined;
    if (first < 0) from = Math.max(from, first / (first - last));
    if (last < 0) to = Math.min(to, first / (first - last));
  }
  if (from >= to) return undefined;
  const pixel = (t: number) => {
    const invW = 1 / Math.max(a.w + (b.w - a.w) * t, 1e-6);
    return {
      x: (a.x + (b.x - a.x) * t) * invW * w * 0.5,
      y: (a.y + (b.y - a.y) * t) * invW * h * 0.5,
      depth: (a.z + (b.z - a.z) * t) * invW,
      invW
    };
  };
  const p0 = pixel(from), p1 = pixel(to);
  const dx = p1.x - p0.x, dy = p1.y - p0.y;
  const pixelLength = Math.hypot(dx, dy);
  if (!(pixelLength > 1e-5)) return undefined;
  const x = ndc[0] * w * 0.5 - p0.x, y = ndc[1] * h * 0.5 - p0.y;
  const fraction = (x * dx + y * dy) / (pixelLength * pixelLength);
  const acrossPixels = (x * dy - y * dx) / pixelLength;
  if (fraction < 0 || fraction > 1 || Math.abs(acrossPixels) > width / 2) return undefined;

  // The rasterizer interpolates NDC depth in screen space. Recover the
  // corresponding 3D point using perspective-correct segment weights.
  const startWeight = (1 - fraction) * p0.invW;
  const endWeight = fraction * p1.invW;
  const s = (from * startWeight + to * endWeight) / (startWeight + endWeight);
  const onSegment = along(start, sub(end, start), s);
  const depth = p0.depth + (p1.depth - p0.depth) * fraction;
  // Intersect the pointer ray with the plane clip.z = depth * clip.w.
  const normal: AuraVec3 = [
    viewProjection[2]! - depth * viewProjection[3]!,
    viewProjection[6]! - depth * viewProjection[7]!,
    viewProjection[10]! - depth * viewProjection[11]!
  ];
  const t = dot(normal, sub(onSegment, origin)) / dot(normal, direction);
  if (!Number.isFinite(t)) return undefined;
  return { t, onSegment, distance: length(sub(along(origin, direction, t), onSegment)) };
}

/**
 * One hit per segment within the world-space threshold plus any world-space
 * stroke radius, or inside the projected CSS-pixel stroke.
 */
export function intersectLineNode(
  node: Pick<AuraLineNode, "line" | "positions" | "width" | "worldUnits" | "dashed" | "dashSize">,
  world: ArrayLike<number>, origin: AuraVec3, direction: AuraVec3,
  near: number, far: number, threshold: number | undefined, indices?: ArrayLike<number>, projection?: LineQueryProjection
): GraphPrimitiveHit[] {
  const positions = flatXyz(node.positions);
  const count = Math.floor(positions.length / 3);
  const width = expandedLineWidth(node) ?? (node.dashed === true || (node.dashSize ?? 0) > 0 ? 1 : 0);
  const strokeRadius = node.worldUnits === true ? width / 2 : 0;
  const pixelWidth = node.worldUnits === true ? 0 : width;
  const at = (index: number): AuraVec3 => transformPoint(world, [positions[index * 3]!, positions[index * 3 + 1]!, positions[index * 3 + 2]!]);
  const hits: GraphPrimitiveHit[] = [];
  const pairs = lineSegmentPairs(node.line, indices?.length ?? count);
  for (let index = 0; index < pairs.length; index += 1) {
    const [i, j] = pairs[index]!;
    const start = indices ? indices[i]! : i;
    const end = indices ? indices[j]! : j;
    if (!Number.isInteger(start) || start < 0 || start >= count || !Number.isInteger(end) || end < 0 || end >= count) continue;
    const a = at(start), b = at(end);
    let hit = projection && pixelWidth > 0 ? pickPixelStroke(a, b, pixelWidth, origin, direction, projection) : undefined;
    if (!hit || hit.t < near || hit.t > far) {
      if (threshold === undefined && strokeRadius === 0) continue;
      hit = closestRaySegment(origin, direction, a, b);
      if (hit.distance > (threshold ?? 0) + strokeRadius || hit.t < near || hit.t > far) continue;
    }
    hits.push({
      point: along(origin, direction, hit.t), distance: hit.t, normal: backward(direction),
      index, distanceToRay: hit.distance, pointOnPrimitive: hit.onSegment
    });
  }
  return hits;
}

/** Every point of a points node the ray passes within `threshold` world units of. */
export function intersectPointsNode(
  node: Pick<AuraPointsNode, "positions">, world: ArrayLike<number>, origin: AuraVec3, direction: AuraVec3,
  near: number, far: number, threshold: number, drawCount?: number
): GraphPrimitiveHit[] {
  const positions = flatXyz(node.positions);
  const count = Math.min(Math.floor(positions.length / 3), drawCount ?? Number.POSITIVE_INFINITY);
  const hits: GraphPrimitiveHit[] = [];
  for (let index = 0; index < count; index += 1) {
    const point = transformPoint(world, [positions[index * 3]!, positions[index * 3 + 1]!, positions[index * 3 + 2]!]);
    const t = dot(sub(point, origin), direction);
    if (t < near || t > far) continue;
    const onRay = along(origin, direction, t);
    const distanceToRay = length(sub(onRay, point));
    if (distanceToRay > threshold) continue;
    hits.push({ point: onRay, distance: t, normal: backward(direction), index, distanceToRay, pointOnPrimitive: point });
  }
  return hits;
}

/** The camera a sprite faces: its position and its right and up axes in world space. */
export interface SpriteQueryCamera {
  readonly position: AuraVec3;
  readonly right: AuraVec3;
  readonly up: AuraVec3;
  /** True for a perspective camera; a sprite with `sizeAttenuation: false` then scales with view depth. */
  readonly perspective: boolean;
}

/**
 * The sprite's quad as the renderer draws it: centred on the node's world
 * position, facing the camera, sized by the node's world scale, offset by its
 * anchor and turned by its screen-plane rotation. Returns at most one hit.
 */
export function intersectSpriteNode(
  node: Pick<AuraSpriteNode, "center" | "spriteRotation" | "sizeAttenuation">, world: ArrayLike<number>,
  origin: AuraVec3, direction: AuraVec3, near: number, far: number, camera: SpriteQueryCamera
): GraphPrimitiveHit[] {
  const center: AuraVec3 = [world[12]!, world[13]!, world[14]!];
  let scaleX = Math.hypot(world[0]!, world[1]!, world[2]!);
  let scaleY = Math.hypot(world[4]!, world[5]!, world[6]!);
  const forward = cross(camera.right, camera.up); // points from the scene toward the camera
  if (node.sizeAttenuation === false && camera.perspective) {
    // A fixed-size sprite is scaled by its view depth, so it keeps the same share of the screen.
    const depth = dot(sub(camera.position, center), forward);
    scaleX *= depth;
    scaleY *= depth;
  }
  // The quad's plane passes through the sprite centre and faces the camera.
  const denominator = dot(direction, forward);
  if (Math.abs(denominator) < 1e-12) return [];
  const t = dot(sub(center, origin), forward) / denominator;
  if (!(t >= near) || t > far) return [];
  const hit = along(origin, direction, t);
  const offset = sub(hit, center);
  // Position in the camera's screen plane, then undo the sprite's rotation.
  const sx = dot(offset, camera.right);
  const sy = dot(offset, camera.up);
  const angle = node.spriteRotation ?? 0;
  const c = Math.cos(angle), s = Math.sin(angle);
  const ax = c * sx + s * sy;
  const ay = -s * sx + c * sy;
  // The unit quad spans -0.5..0.5; the anchor moves it by (anchor - 0.5).
  const anchor = node.center ?? [0.5, 0.5];
  if (!(scaleX > 0) || !(scaleY > 0)) return [];
  const u = ax / scaleX + anchor[0];
  const v = ay / scaleY + anchor[1];
  if (u < 0 || u > 1 || v < 0 || v > 1) return [];
  return [{ point: hit, distance: t, normal: denominator < 0 ? forward : [-forward[0], -forward[1], -forward[2]], distanceToRay: 0, uv: [u, v] }];
}

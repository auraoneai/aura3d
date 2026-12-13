// Segment generators shared by the static `helpers.*` builders and the live helpers
// (three.js r187 parity, helpers). Each one appends world-space segment pairs to a sink and is
// generic over the colour type, so the static builders pass CSS colours and the live helpers pass
// linear RGBA without a second copy of the geometry.

import { invertMat4, type Mat4 } from "@aura3d/scene/math";
import { rectBasisFromDirection } from "../sceneMath.js";
import type { AuraVec3 } from "./types.js";

/** Segment pairs with one colour per vertex. */
export interface GlyphSink<C> {
  readonly positions: AuraVec3[];
  readonly colors: C[];
}

export function createGlyphSink<C>(): GlyphSink<C> {
  return { positions: [], colors: [] };
}

function seg<C>(sink: GlyphSink<C>, a: AuraVec3, b: AuraVec3, colorA: C, colorB: C = colorA): void {
  sink.positions.push(a, b);
  sink.colors.push(colorA, colorB);
}

const add = (a: AuraVec3, b: AuraVec3): AuraVec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: AuraVec3, s: number): AuraVec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: AuraVec3, b: AuraVec3): AuraVec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Unit vector, or null for a zero or non-finite input. */
export function glyphNormalize(a: AuraVec3): AuraVec3 | null {
  const length = Math.hypot(a[0], a[1], a[2]);
  if (!Number.isFinite(length) || length <= 1e-12) return null;
  return [a[0] / length, a[1] / length, a[2] / length];
}

/** Two unit vectors perpendicular to `direction` and to each other (`right`, `up`); `hint` picks the roll. */
export function glyphBasis(direction: AuraVec3, hint?: AuraVec3): { readonly right: AuraVec3; readonly up: AuraVec3 } {
  const preferred = hint && glyphNormalize(cross(direction, hint));
  const right = preferred ?? glyphNormalize(cross(direction, Math.abs(direction[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0]))!;
  return { right, up: glyphNormalize(cross(right, direction))! };
}

const onPlane = (origin: AuraVec3, right: AuraVec3, up: AuraVec3, x: number, y: number): AuraVec3 =>
  [origin[0] + right[0] * x + up[0] * y, origin[1] + right[1] * x + up[1] * y, origin[2] + right[2] * x + up[2] * y];

function ring<C>(sink: GlyphSink<C>, center: AuraVec3, u: AuraVec3, v: AuraVec3, radius: number, segments: number, color: C): void {
  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    seg(sink, onPlane(center, u, v, Math.cos(a0) * radius, Math.sin(a0) * radius), onPlane(center, u, v, Math.cos(a1) * radius, Math.sin(a1) * radius), color);
  }
}

/** The 12 edges of an axis-aligned box. */
export function boxGlyph<C>(sink: GlyphSink<C>, min: AuraVec3, max: AuraVec3, color: C): void {
  const c: AuraVec3[] = [
    [min[0], min[1], min[2]], [max[0], min[1], min[2]], [max[0], min[1], max[2]], [min[0], min[1], max[2]],
    [min[0], max[1], min[2]], [max[0], max[1], min[2]], [max[0], max[1], max[2]], [min[0], max[1], max[2]]
  ];
  for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]] as const) seg(sink, c[a]!, c[b]!, color);
}

/** Bone lines, each from a joint to its parent. `childColor` is drawn at the joint and `parentColor` at its parent. */
export function skeletonGlyph<C>(sink: GlyphSink<C>, joints: readonly AuraVec3[], parents: readonly number[], childColor: C, parentColor: C = childColor): void {
  for (let i = 0; i < joints.length; i += 1) {
    const parent = parents[i]!;
    if (parent < 0 || parent === i) continue;
    seg(sink, joints[i]!, joints[parent]!, childColor, parentColor);
  }
}

/** A square facing `direction` at `position`, with a line to the aim point (three's `DirectionalLightHelper`). */
export function directionalLightGlyph<C>(sink: GlyphSink<C>, position: AuraVec3, direction: AuraVec3, size: number, aimDistance: number, color: C): void {
  const { right, up } = glyphBasis(direction);
  const h = size / 2;
  const quad = [onPlane(position, right, up, -h, h), onPlane(position, right, up, h, h), onPlane(position, right, up, h, -h), onPlane(position, right, up, -h, -h)];
  for (let i = 0; i < 4; i += 1) seg(sink, quad[i]!, quad[(i + 1) % 4]!, color);
  seg(sink, position, add(position, scale(direction, aimDistance)), color);
}

/** Three perpendicular rings of radius `radius` around `position` (three's `PointLightHelper` wire sphere). */
export function pointLightGlyph<C>(sink: GlyphSink<C>, position: AuraVec3, radius: number, color: C, segments = 24): void {
  ring(sink, position, [1, 0, 0], [0, 1, 0], radius, segments, color);
  ring(sink, position, [1, 0, 0], [0, 0, 1], radius, segments, color);
  ring(sink, position, [0, 1, 0], [0, 0, 1], radius, segments, color);
}

/** Four equatorial edges and four spokes from each pole. */
export function pointLightWireSphere<C>(sink: GlyphSink<C>, position: AuraVec3, radius: number, color: C): void {
  const equator: AuraVec3[] = [[-radius, 0, 0], [0, 0, radius], [radius, 0, 0], [0, 0, -radius]];
  const top = add(position, [0, radius, 0]), bottom = add(position, [0, -radius, 0]);
  for (let i = 0; i < equator.length; i += 1) {
    const point = add(position, equator[i]!);
    seg(sink, point, add(position, equator[(i + 1) % equator.length]!), color);
    seg(sink, top, point, color);
    seg(sink, point, bottom, color);
  }
}

/** A cone from `position` along `direction`: four edges and the end circle (three's `SpotLightHelper`). */
export function spotLightGlyph<C>(sink: GlyphSink<C>, position: AuraVec3, direction: AuraVec3, angle: number, distance: number, color: C, segments = 32): void {
  const { right, up } = glyphBasis(direction);
  const radius = Math.tan(angle) * distance;
  const end = add(position, scale(direction, distance));
  ring(sink, end, right, up, radius, segments, color);
  for (const a of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) seg(sink, position, onPlane(end, right, up, Math.cos(a) * radius, Math.sin(a) * radius), color);
  seg(sink, position, end, color);
}

/**
 * A wire octahedron at `position` whose upper half is the sky colour and lower half the ground colour
 * (three's `HemisphereLightHelper`). `axis` is the direction the sky half points to.
 */
export function hemisphereLightGlyph<C>(sink: GlyphSink<C>, position: AuraVec3, axis: AuraVec3, size: number, skyColor: C, groundColor: C): void {
  const { right, up } = glyphBasis(axis);
  const top = add(position, scale(axis, size));
  const bottom = add(position, scale(axis, -size));
  const equator = [onPlane(position, right, up, size, 0), onPlane(position, right, up, 0, size), onPlane(position, right, up, -size, 0), onPlane(position, right, up, 0, -size)];
  for (let i = 0; i < 4; i += 1) {
    seg(sink, top, equator[i]!, skyColor);
    seg(sink, bottom, equator[i]!, groundColor);
    seg(sink, equator[i]!, equator[(i + 1) % 4]!, skyColor, groundColor);
  }
}

/** The outline and diagonals of a rectangle light, with a line along its emission direction (three's `RectAreaLightHelper`). */
export function rectLightGlyph<C>(sink: GlyphSink<C>, position: AuraVec3, direction: AuraVec3, width: number, height: number, color: C, basis = rectBasisFromDirection(direction)): void {
  const { right, up } = basis;
  const w = width / 2, h = height / 2;
  const quad = [onPlane(position, right, up, -w, h), onPlane(position, right, up, w, h), onPlane(position, right, up, w, -h), onPlane(position, right, up, -w, -h)];
  for (let i = 0; i < 4; i += 1) seg(sink, quad[i]!, quad[(i + 1) % 4]!, color);
  seg(sink, quad[0]!, quad[2]!, color);
  seg(sink, quad[1]!, quad[3]!, color);
  seg(sink, position, add(position, scale(direction, Math.max(width, height) / 2)), color);
}

/** A square of side `size` on the plane `normal · p + constant = 0`, its diagonals and a normal tick (three's `PlaneHelper`). */
export function planeGlyph<C>(sink: GlyphSink<C>, normal: AuraVec3, constant: number, size: number, color: C): void {
  const { right, up } = glyphBasis(normal);
  const center = scale(normal, -constant);
  const h = size / 2;
  const quad = [onPlane(center, right, up, -h, h), onPlane(center, right, up, h, h), onPlane(center, right, up, h, -h), onPlane(center, right, up, -h, -h)];
  for (let i = 0; i < 4; i += 1) seg(sink, quad[i]!, quad[(i + 1) % 4]!, color);
  seg(sink, quad[0]!, quad[2]!, color);
  seg(sink, quad[1]!, quad[3]!, color);
  seg(sink, center, add(center, scale(normal, h)), color);
}

/**
 * Inner and outer emission cones of a positional sound as flat fans of radius `range` (three's
 * `PositionalAudioHelper`). Angles are full cone angles in degrees, the Web Audio `PannerNode` convention.
 */
export function audioConeGlyph<C>(
  sink: GlyphSink<C>, origin: AuraVec3, direction: AuraVec3, up: AuraVec3 | undefined, range: number,
  innerAngle: number, outerAngle: number, divisionsInner: number, divisionsOuter: number, innerColor: C, outerColor: C
): void {
  const { right } = glyphBasis(direction, up);
  const inner = (Math.min(360, Math.max(0, innerAngle)) * Math.PI) / 180 / 2;
  const outer = Math.max(inner, (Math.min(360, Math.max(0, outerAngle)) * Math.PI) / 180 / 2);
  const point = (angle: number): AuraVec3 => [
    origin[0] + (direction[0] * Math.cos(angle) + right[0] * Math.sin(angle)) * range,
    origin[1] + (direction[1] * Math.cos(angle) + right[1] * Math.sin(angle)) * range,
    origin[2] + (direction[2] * Math.cos(angle) + right[2] * Math.sin(angle)) * range
  ];
  const arc = (from: number, to: number, divisions: number, color: C): void => {
    for (let i = 0; i < divisions; i += 1) seg(sink, point(from + ((to - from) * i) / divisions), point(from + ((to - from) * (i + 1)) / divisions), color);
  };
  arc(-inner, inner, Math.max(1, Math.floor(divisionsInner)), innerColor);
  seg(sink, origin, point(-inner), innerColor);
  seg(sink, origin, point(inner), innerColor);
  if (outer > inner + 1e-9) {
    const divisions = Math.max(1, Math.floor(divisionsOuter));
    arc(inner, outer, divisions, outerColor);
    arc(-outer, -inner, divisions, outerColor);
    seg(sink, origin, point(-outer), outerColor);
    seg(sink, origin, point(outer), outerColor);
  }
}

/** A camera as the frustum glyph reads it. `fov` is the vertical field of view in degrees. */
export interface CameraGlyphPose {
  readonly position: AuraVec3;
  readonly target: AuraVec3;
  readonly up?: AuraVec3;
  readonly roll?: number;
  readonly fov?: number;
  readonly aspect?: number;
  readonly near?: number;
  readonly far?: number;
  /** Vertical half-height of an orthographic view; when set the frustum is a box. */
  readonly orthographicSize?: number;
}

/** Colours of the camera glyph parts (three's `CameraHelper.setColors` order). */
export interface CameraGlyphColors<C> {
  readonly frustum: C;
  readonly cone: C;
  readonly up: C;
  readonly target: C;
  readonly cross: C;
}

/**
 * A camera frustum: near and far rectangles, the four side edges, the eye cone, the up triangle,
 * the view axis and the centre crosses on both planes (three's `CameraHelper`).
 */
export function cameraGlyph<C>(sink: GlyphSink<C>, pose: CameraGlyphPose, colors: CameraGlyphColors<C>): void {
  const forward = glyphNormalize([pose.target[0] - pose.position[0], pose.target[1] - pose.position[1], pose.target[2] - pose.position[2]]);
  if (!forward) throw new RangeError("camera helper requires a target that differs from the position");
  const near = pose.near ?? 0.1;
  const far = pose.far ?? 1000;
  const aspect = pose.aspect ?? 1;
  const fov = pose.fov ?? 50;
  if (![near, far, aspect, fov].every(Number.isFinite) || !(near > 0) || !(far > near) || !(aspect > 0) || !(fov > 0 && fov < 180)) {
    throw new RangeError("camera helper requires finite 0 < near < far, positive aspect and fov in (0, 180)");
  }
  let { right, up } = glyphBasis(forward, pose.up ?? [0, 1, 0]);
  const roll = pose.roll ?? 0;
  if (roll !== 0) {
    const c = Math.cos(roll), s = Math.sin(roll);
    const r: AuraVec3 = [right[0] * c + up[0] * s, right[1] * c + up[1] * s, right[2] * c + up[2] * s];
    up = [up[0] * c - right[0] * s, up[1] * c - right[1] * s, up[2] * c - right[2] * s];
    right = r;
  }
  const ortho = pose.orthographicSize;
  const tan = Math.tan((fov * Math.PI) / 360);
  const halfHeight = (depth: number): number => ortho !== undefined ? ortho : tan * depth;
  const rect = (depth: number): AuraVec3[] => {
    const center = add(pose.position, scale(forward, depth));
    const h = halfHeight(depth), w = h * aspect;
    return [onPlane(center, right, up, -w, -h), onPlane(center, right, up, w, -h), onPlane(center, right, up, w, h), onPlane(center, right, up, -w, h)];
  };
  const n = rect(near), f = rect(far);
  for (let i = 0; i < 4; i += 1) {
    seg(sink, n[i]!, n[(i + 1) % 4]!, colors.frustum);
    seg(sink, f[i]!, f[(i + 1) % 4]!, colors.frustum);
    seg(sink, n[i]!, f[i]!, colors.frustum);
    seg(sink, pose.position, n[i]!, colors.cone);
  }
  // Up triangle above the near plane's top edge.
  const nearCenter = add(pose.position, scale(forward, near));
  const nh = halfHeight(near), nw = nh * aspect;
  const u1 = onPlane(nearCenter, right, up, nw * 0.7, nh * 1.1);
  const u2 = onPlane(nearCenter, right, up, -nw * 0.7, nh * 1.1);
  const u3 = onPlane(nearCenter, right, up, 0, nh * 2);
  seg(sink, u1, u2, colors.up);
  seg(sink, u2, u3, colors.up);
  seg(sink, u3, u1, colors.up);
  // View axis and centre crosses.
  const farCenter = add(pose.position, scale(forward, far));
  seg(sink, pose.position, farCenter, colors.target);
  const fh = halfHeight(far), fw = fh * aspect;
  seg(sink, onPlane(nearCenter, right, up, -nw, 0), onPlane(nearCenter, right, up, nw, 0), colors.cross);
  seg(sink, onPlane(nearCenter, right, up, 0, -nh), onPlane(nearCenter, right, up, 0, nh), colors.cross);
  seg(sink, onPlane(farCenter, right, up, -fw, 0), onPlane(farCenter, right, up, fw, 0), colors.cross);
  seg(sink, onPlane(farCenter, right, up, 0, -fh), onPlane(farCenter, right, up, 0, fh), colors.cross);
}

/**
 * A camera frustum drawn from a view-projection matrix (column-major, clip z from -1 at the near plane to
 * 1 at the far plane) by unprojecting the corners of the clip cube, as three's `CameraHelper` does. It
 * shows exactly what the matrix projects: off-axis, sheared and orthographic frusta included. The lines
 * from the near plane's centre to its corners stand in for the eye cone, since a matrix has no eye point.
 */
export function cameraMatrixGlyph<C>(sink: GlyphSink<C>, viewProjection: ArrayLike<number>, colors: CameraGlyphColors<C>): void {
  if (!viewProjection || viewProjection.length !== 16) throw new RangeError("camera helper viewProjection must hold 16 numbers");
  for (let i = 0; i < 16; i += 1) if (!Number.isFinite(viewProjection[i])) throw new RangeError("camera helper viewProjection must be finite");
  let inverse: ArrayLike<number> | undefined;
  try { inverse = invertMat4(Array.from(viewProjection) as unknown as Mat4); } catch { inverse = undefined; }
  if (!inverse || inverse.length !== 16 || !Array.from(inverse).every(Number.isFinite)) throw new RangeError("camera helper viewProjection is singular");
  const m = inverse;
  const at = (x: number, y: number, z: number): AuraVec3 => {
    const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    if (!Number.isFinite(w) || Math.abs(w) < 1e-12) throw new RangeError("camera helper viewProjection has a clip-cube corner at infinity");
    return [
      (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w,
      (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w,
      (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / w
    ];
  };
  const corners: readonly (readonly [number, number])[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const n = corners.map(([x, y]) => at(x, y, -1)), f = corners.map(([x, y]) => at(x, y, 1));
  const nearCentre = at(0, 0, -1), farCentre = at(0, 0, 1);
  for (let i = 0; i < 4; i += 1) {
    seg(sink, n[i]!, n[(i + 1) % 4]!, colors.frustum);
    seg(sink, f[i]!, f[(i + 1) % 4]!, colors.frustum);
    seg(sink, n[i]!, f[i]!, colors.frustum);
    seg(sink, nearCentre, n[i]!, colors.cone);
  }
  const u1 = at(0.7, 1.1, -1), u2 = at(-0.7, 1.1, -1), u3 = at(0, 2, -1);
  seg(sink, u1, u2, colors.up);
  seg(sink, u2, u3, colors.up);
  seg(sink, u3, u1, colors.up);
  seg(sink, nearCentre, farCentre, colors.target);
  seg(sink, at(-1, 0, -1), at(1, 0, -1), colors.cross);
  seg(sink, at(0, -1, -1), at(0, 1, -1), colors.cross);
  seg(sink, at(-1, 0, 1), at(1, 0, 1), colors.cross);
  seg(sink, at(0, -1, 1), at(0, 1, 1), colors.cross);
}

/** A camera given by its view-projection matrix instead of a pose. */
export interface CameraGlyphMatrix {
  /** Column-major view-projection matrix, clip z from -1 (near) to 1 (far). */
  readonly viewProjection: ArrayLike<number>;
}

/** Draw a camera from a pose or from a view-projection matrix. */
export function cameraGlyphOf<C>(sink: GlyphSink<C>, camera: CameraGlyphPose | CameraGlyphMatrix, colors: CameraGlyphColors<C>): void {
  if ("viewProjection" in camera) cameraMatrixGlyph(sink, camera.viewProjection, colors);
  else cameraGlyph(sink, camera, colors);
}

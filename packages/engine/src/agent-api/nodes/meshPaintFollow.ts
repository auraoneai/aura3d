/**
 * `effects.meshPaint(...).toNode()` overlay follow link.
 *
 * The overlay mesh is baked in "paint space": the target's authored placement (its own position, rotation, scale and
 * size, composed through any group the target was given as). Each frame the renderer input maps that space onto the
 * target's live world matrix, so the overlay stays glued when the target moves, rotates, scales, animates or sits
 * under a moving parent:
 *
 *   overlayWorld = anchorWorld(now) · inverse(anchorBase) · overlayOwnMatrix
 *
 * `anchor` is the target primitive (or, for a group target, its first primitive). `anchorBase` is the anchor's model
 * matrix in paint space. The overlay node stores only plain data (`userData.auraMeshPaintFollow`): an anchor key and
 * the inverted base. The anchor node object is linked to its key in a module WeakMap; a runtime id (when the anchor
 * has one) is a second key that also survives structured cloning.
 */

/** `userData` key of the overlay follow spec. */
export const MESH_PAINT_FOLLOW_KEY = "auraMeshPaintFollow";

export interface MeshPaintFollowSpec {
  /** Identity key of the anchor node (see `meshPaintAnchorKeys`). */
  readonly anchorKey: string;
  /** Runtime id of the anchor, when it has one: matches even after the scene was rebuilt or cloned. */
  readonly anchorRuntimeId?: string;
  /** Column-major inverse of the anchor's paint-space model matrix. */
  readonly inverseBase: readonly number[];
}

const anchorKeys = new WeakMap<object, string>();
let sequence = 0;

/** Key of an anchor node object, created on first use. */
export function meshPaintAnchorKey(node: object): string {
  let key = anchorKeys.get(node);
  if (!key) {
    sequence += 1;
    key = `mesh-paint-anchor-${sequence}`;
    anchorKeys.set(node, key);
  }
  return key;
}

/** Keys a rendered node answers to: its object key (if any node registered it) and `rt:<runtime id>`. */
export function meshPaintAnchorKeys(node: object | undefined, runtimeId: string | undefined): readonly string[] {
  const keys: string[] = [];
  const objectKey = node ? anchorKeys.get(node) : undefined;
  if (objectKey) keys.push(objectKey);
  if (runtimeId) keys.push(`rt:${runtimeId}`);
  return keys;
}

/** The follow spec on a node's `userData`, if it is a mesh-paint overlay. */
export function meshPaintFollowOf(node: { readonly userData?: Record<string, unknown> } | undefined): MeshPaintFollowSpec | undefined {
  const spec = node?.userData?.[MESH_PAINT_FOLLOW_KEY] as MeshPaintFollowSpec | undefined;
  return spec && typeof spec.anchorKey === "string" && Array.isArray(spec.inverseBase) && spec.inverseBase.length === 16 ? spec : undefined;
}

/** `anchorWorld · inverseBase · own` (column-major 4×4). */
export function meshPaintOverlayMatrix(anchorWorld: ArrayLike<number>, inverseBase: ArrayLike<number>, own: ArrayLike<number>): Float32Array {
  return mul4(mul4(anchorWorld, inverseBase), own);
}

function mul4(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

/** Inverse of an affine column-major 4×4 (bottom row 0 0 0 1); null when singular. */
export function invertAffine4(m: ArrayLike<number>): Float32Array | null {
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!;
  const a10 = m[4]!, a11 = m[5]!, a12 = m[6]!;
  const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!;
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  const det = a00 * b01 + a01 * b11 + a02 * b21;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-20) return null;
  const id = 1 / det;
  const out = new Float32Array(16);
  out[0] = b01 * id;
  out[1] = (-a22 * a01 + a02 * a21) * id;
  out[2] = (a12 * a01 - a02 * a11) * id;
  out[4] = b11 * id;
  out[5] = (a22 * a00 - a02 * a20) * id;
  out[6] = (-a12 * a00 + a02 * a10) * id;
  out[8] = b21 * id;
  out[9] = (-a21 * a00 + a01 * a20) * id;
  out[10] = (a11 * a00 - a01 * a10) * id;
  const tx = m[12]!, ty = m[13]!, tz = m[14]!;
  out[12] = -(out[0]! * tx + out[4]! * ty + out[8]! * tz);
  out[13] = -(out[1]! * tx + out[5]! * ty + out[9]! * tz);
  out[14] = -(out[2]! * tx + out[6]! * ty + out[10]! * tz);
  out[15] = 1;
  return out;
}

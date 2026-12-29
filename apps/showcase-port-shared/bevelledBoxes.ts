/**
 * Boxes whose edges catch light. Scaling one bevelled unit box would stretch its bevels, so every box is bevelled at
 * its real size with `bevelAuraMesh` and the boxes of one material are baked into one mesh: one draw per material.
 *
 * A bevel only cuts material away from the edges. Outer sizes, face UVs (0..1 per face, as `primitives.box`), tangents
 * and shadow flags stay as they were, so anything that measures the box still agrees with the picture.
 */
import { geometry, type AuraCustomGeometrySpec, type AuraMaterialSpec, type AuraNodeInput, type AuraPrimitiveNode, type AuraSceneNode, type AuraVec3 } from "@aura3d/engine";
import { bevelAuraMesh } from "@aura3d/engine/geometry-tools";

export interface BevelOptions {
  /** How far the bevel reaches into each face, in metres. Thin boxes get less, see `bevelWidth`. */
  readonly width: number;
  /** 1 is a flat chamfer (44 triangles a box), 2 a rounded edge. Default 1. */
  readonly segments?: number;
  /** A box too thin for a bevel this wide keeps its 12 triangles. Default 0.002. */
  readonly minWidth?: number;
}

export interface BevelledBox {
  /** Full outer size. */
  readonly size: AuraVec3;
  readonly position?: AuraVec3;
  /** Euler radians in the scene's default order (X, then Y, then Z). */
  readonly rotation?: AuraVec3;
  /** Linear RGBA, written as vertex colours when any box of the bake has one. */
  readonly color?: readonly [number, number, number, number];
  /** Overrides the bake's bevel width; 0 keeps this box plain. */
  readonly bevel?: number;
}

/** Most of a box's thinnest side one bevel may take, so opposite bevels always leave a face between them. */
const MAX_SHARE = 0.3;
const FACE = "boxFace";

/** Per face, in `primitives.box` order (+z, -z, +y, -y, +x, -x): the axis and sign that u and v run along. */
const FACES: readonly { readonly normal: AuraVec3; readonly u: readonly [number, 1 | -1]; readonly v: readonly [number, 1 | -1] }[] = [
  { normal: [0, 0, 1], u: [0, 1], v: [1, 1] }, { normal: [0, 0, -1], u: [0, -1], v: [1, 1] },
  { normal: [0, 1, 0], u: [0, 1], v: [2, -1] }, { normal: [0, -1, 0], u: [0, 1], v: [2, 1] },
  { normal: [1, 0, 0], u: [2, -1], v: [1, 1] }, { normal: [-1, 0, 0], u: [2, 1], v: [1, 1] }
];

interface BoxMesh { readonly positions: Float32Array; readonly normals: Float32Array; readonly uvs: Float32Array; readonly tangents: Float32Array; readonly indices: ArrayLike<number> }

/** The bevel a box of this size gets: the asked width, less on thin boxes, 0 when that would be too small to see. */
export function bevelWidth(size: AuraVec3, options: BevelOptions): number {
  const width = Math.min(options.width, Math.min(...size) * MAX_SHARE);
  return width >= (options.minWidth ?? 0.002) ? width : 0;
}

function plainBox(size: AuraVec3): AuraCustomGeometrySpec {
  const positions: number[] = [], normals: number[] = [], faces: number[] = [], indices: number[] = [];
  FACES.forEach(({ normal, u, v }, face) => {
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const p = [normal[0], normal[1], normal[2]];
      p[u[0]] = su * u[1];
      p[v[0]] = sv * v[1];
      positions.push(p[0]! * size[0] / 2, p[1]! * size[1] / 2, p[2]! * size[2] / 2);
      normals.push(...normal);
      faces.push(face);
    }
    const base = face * 4;
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return {
    kind: "aura-custom-geometry", positions: Float32Array.from(positions), normals: Float32Array.from(normals), indices: Uint16Array.from(indices),
    attributes: { [FACE]: { itemSize: 1, data: Float32Array.from(faces) } }
  };
}

function boxMesh(size: AuraVec3, width: number, segments: number): BoxMesh {
  const plain = plainBox(size);
  const spec = width > 0 ? bevelAuraMesh(plain, { width, segments }).geometry : plain;
  const positions = spec.positions as Float32Array, normals = spec.normals as Float32Array;
  const faces = spec.attributes![FACE]!.data;
  const count = positions.length / 3, uvs = new Float32Array(count * 2), tangents = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    // Projecting onto the original face keeps a texture exactly where it was and carries it over the bevel.
    const { u, v } = FACES[faces[i]!]!;
    uvs[i * 2] = 0.5 + u[1] * positions[i * 3 + u[0]]! / size[u[0]]!;
    uvs[i * 2 + 1] = 0.5 + v[1] * positions[i * 3 + v[0]]! / size[v[0]]!;
    const along = normals[i * 3 + u[0]]! * u[1], t = [0, 0, 0];
    t[u[0]] = u[1];
    for (let a = 0; a < 3; a++) t[a] = t[a]! - normals[i * 3 + a]! * along;
    const length = Math.hypot(t[0]!, t[1]!, t[2]!) || 1;
    tangents.set([t[0]! / length, t[1]! / length, t[2]! / length, 1], i * 4);
  }
  return { positions, normals, uvs, tangents, indices: spec.indices as ArrayLike<number> };
}

/** Rz * Ry * Rx, row by row: the engine's default Euler order. */
function basis([x, y, z]: AuraVec3): readonly number[] {
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  return [
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx
  ];
}

/** Bevels every box at its real size and joins them into one mesh. Boxes of the same size share the bevel work. */
export function bakeBevelledBoxes(boxes: readonly BevelledBox[], options: BevelOptions): AuraCustomGeometrySpec {
  if (boxes.length === 0) throw new RangeError("bakeBevelledBoxes: needs at least one box");
  const segments = options.segments ?? 1, shapes = new Map<string, BoxMesh>();
  const parts = boxes.map((box) => {
    const width = box.bevel === 0 ? 0 : bevelWidth(box.size, { ...options, width: box.bevel ?? options.width });
    const key = [...box.size, width].join();
    let mesh = shapes.get(key);
    if (!mesh) shapes.set(key, mesh = boxMesh(box.size, width, segments));
    return { box, mesh };
  });
  const vertices = parts.reduce((sum, { mesh }) => sum + mesh.positions.length / 3, 0);
  const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3), uvs = new Float32Array(vertices * 2), tangents = new Float32Array(vertices * 4);
  const colors = boxes.some(({ color }) => color) ? new Float32Array(vertices * 4).fill(1) : undefined;
  const indexCount = parts.reduce((sum, { mesh }) => sum + mesh.indices.length, 0);
  const indices = vertices > 65536 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  let base = 0, cursor = 0;
  for (const { box, mesh } of parts) {
    const m = basis(box.rotation ?? [0, 0, 0]), at = box.position ?? [0, 0, 0], count = mesh.positions.length / 3;
    const turn = (from: Float32Array, i: number, stride: number, to: Float32Array, move: boolean): void => {
      const x = from[i * stride]!, y = from[i * stride + 1]!, z = from[i * stride + 2]!;
      for (let a = 0; a < 3; a++) to[(base + i) * stride + a] = m[a * 3]! * x + m[a * 3 + 1]! * y + m[a * 3 + 2]! * z + (move ? at[a]! : 0);
    };
    for (let i = 0; i < count; i++) {
      turn(mesh.positions, i, 3, positions, true);
      turn(mesh.normals, i, 3, normals, false);
      turn(mesh.tangents, i, 4, tangents, false);
      tangents[(base + i) * 4 + 3] = 1;
      if (colors && box.color) colors.set(box.color, (base + i) * 4);
    }
    uvs.set(mesh.uvs, base * 2);
    for (let i = 0; i < mesh.indices.length; i++) indices[cursor++] = base + mesh.indices[i]!;
    base += count;
  }
  return { kind: "aura-custom-geometry", positions, normals, uvs, tangents, ...(colors ? { colors } : {}), indices };
}

export const triangleCount = (spec: AuraCustomGeometrySpec): number => (spec.indices?.length ?? spec.positions.length / 3) / 3;

type PlainBoxNode = AuraPrimitiveNode & { readonly material: AuraMaterialSpec };
const BOX_FIELDS = new Set(["kind", "primitive", "name", "position", "rotation", "scale", "size", "material", "castShadow", "receiveShadow"]);
const asVec3 = (value: number | AuraVec3 | undefined): AuraVec3 => (typeof value === "number" ? [value, value, value] : value ?? [1, 1, 1]);

/** A box nothing else addresses: no runtime id, physics, instances or any other field that baking would lose. */
function isPlainBox(node: AuraSceneNode): node is PlainBoxNode {
  return node.kind === "primitive" && node.primitive === "box" && node.material !== undefined
    && Object.entries(node).every(([key, value]) => value === undefined || BOX_FIELDS.has(key));
}

/**
 * Replaces the plain static boxes `select` accepts with one bevelled mesh per material and shadow setting, in place of
 * the first box of each. Every other node is passed through untouched, so the number of draws can only fall.
 */
export function mergeBevelledBoxes(nodes: readonly AuraNodeInput[], options: BevelOptions & { readonly select?: (node: PlainBoxNode) => boolean }): AuraNodeInput[] {
  const out: (AuraNodeInput | { readonly first: PlainBoxNode; readonly boxes: BevelledBox[] })[] = [];
  const batches = new Map<AuraMaterialSpec, Map<string, BevelledBox[]>>();
  for (const input of nodes) {
    const node = (typeof (input as { toJSON?: unknown }).toJSON === "function" ? (input as { toJSON(): unknown }).toJSON() : input) as AuraSceneNode;
    if (!isPlainBox(node) || options.select?.(node) === false) { out.push(input); continue; }
    const size = asVec3(node.size), scale = asVec3(node.scale), shadows = `${node.castShadow}|${node.receiveShadow}`;
    const byShadow = batches.get(node.material) ?? new Map<string, BevelledBox[]>();
    batches.set(node.material, byShadow);
    let boxes = byShadow.get(shadows);
    if (!boxes) {
      byShadow.set(shadows, boxes = []);
      out.push({ first: node, boxes });
    }
    boxes.push({ size: [size[0] * scale[0], size[1] * scale[1], size[2] * scale[2]], position: node.position, rotation: node.rotation });
  }
  return out.map((entry) => {
    if (!("boxes" in entry)) return entry;
    const { first, boxes } = entry;
    return geometry.custom(bakeBevelledBoxes(boxes, options), {
      name: first.name ?? "Bevelled boxes", material: first.material, castShadow: first.castShadow, receiveShadow: first.receiveShadow
    });
  });
}

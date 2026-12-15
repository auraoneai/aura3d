/** Editable triangle geometry with bounded, reversible local-space brush strokes. */
export type SculptVec3 = readonly [number, number, number];
export interface SculptMeshInput {
  readonly positions: Float32Array | readonly number[];
  /** Empty or omitted indices mean a triangle list. */
  readonly indices?: Uint16Array | Uint32Array | readonly number[];
  /** Accepted for validation; normals are regenerated after every edit. */
  readonly normals?: Float32Array | readonly number[];
  readonly uvs?: Float32Array | readonly number[];
  readonly groups?: readonly { readonly start: number; readonly count: number; readonly materialIndex?: number }[];
  readonly topology?: "triangles" | "lines" | "points";
  /** Explicitly rejected until these streams can be preserved through an edit. */
  readonly colors?: unknown;
  readonly attributes?: unknown;
  readonly morphTargets?: unknown;
  readonly drawRange?: unknown;
}
export interface SculptorOptions {
  /** Maximum distance a vertex can move from its initial position. */
  readonly maxDisplacement?: number;
  readonly maxVertices?: number;
  readonly maxTriangles?: number;
}
export interface SculptRay { readonly origin: SculptVec3; readonly direction: SculptVec3 }
export interface SculptSplit {
  readonly face: number;
  readonly vertexCount: number;
  readonly triangle: Uint32Array;
}
export interface SculptBrush {
  /** Optional seed triangle for connected editing. */
  readonly face?: number;
  readonly tool?: "inflate" | "smooth" | "pinch";
  readonly center: SculptVec3;
  readonly radius: number;
  /** Distance along the direction for a vertex at the brush center. Can be negative. */
  readonly strength: number;
  /** If omitted, each vertex moves along its current normal. */
  readonly direction?: SculptVec3;
  readonly falloff?: "linear" | "smooth";
}
/** Plain typed-array patch: save it in the caller's undo stack; `before`/`after` are local positions. */
export interface SculptEdit {
  readonly vertexCount: number;
  readonly indices: Uint32Array;
  readonly before: Float32Array;
  readonly after: Float32Array;
}
export interface SculptGeometry {
  readonly kind: "aura-custom-geometry";
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly uvs?: Float32Array;
  readonly groups?: readonly { readonly start: number; readonly count: number; readonly materialIndex?: number }[];
  readonly bounds: { readonly min: SculptVec3; readonly max: SculptVec3 };
  readonly dynamic: true;
}

const HARD_MAX_VERTICES = 250_000;
const HARD_MAX_TRIANGLES = 500_000;
const COORDINATE_LIMIT = 1e12;

/**
 * Owns CPU copies, never the caller's buffers. `geometry()` returns a fresh
 * custom-geometry snapshot for `geometry.custom(...)` or `handle.setGeometry(...)`.
 * The caller owns any GPU resources compiled from a snapshot. Disposal releases
 * this editor's buffers and does not invalidate previously returned snapshots.
 */
export class Sculptor {
  private positions: Float32Array;
  private original: Float32Array;
  private normals: Float32Array;
  private indices: Uint32Array;
  private uvs?: Float32Array;
  private groups?: SculptMeshInput["groups"];
  private readonly maxDisplacement: number;
  private disposed = false;
  private readonly maxVertices: number;
  private readonly maxTriangles: number;
  private revision = 0;
  private incident: number[][] = [];
  private readonly dirtyPositions = new Set<number>();
  private readonly dirtyNormals = new Set<number>();
  private readonly dirtyUVs = new Set<number>();
  private indexStart = Infinity;
  private readonly controllers = new Set<SculptController>();

  constructor(input: SculptMeshInput, options: SculptorOptions = {}) {
    const maxVertices = budget(options.maxVertices ?? HARD_MAX_VERTICES, HARD_MAX_VERTICES, "maxVertices");
    const maxTriangles = budget(options.maxTriangles ?? HARD_MAX_TRIANGLES, HARD_MAX_TRIANGLES, "maxTriangles");
    this.maxVertices = maxVertices;
    this.maxTriangles = maxTriangles;
    this.maxDisplacement = positive(options.maxDisplacement ?? 1, "maxDisplacement");
    if (this.maxDisplacement > COORDINATE_LIMIT) throw new RangeError("maxDisplacement exceeds the supported coordinate limit");
    if (!input || !input.positions || input.positions.length < 9 || input.positions.length % 3 !== 0) throw new Error("Sculptor positions must contain at least one complete triangle");
    if (input.topology !== undefined && input.topology !== "triangles") throw new Error("Sculptor supports triangle topology only");
    for (const key of ["colors", "attributes", "morphTargets", "drawRange"] as const) {
      if (input[key] !== undefined) throw new Error(`Sculptor does not support ${key}; remove it explicitly before editing`);
    }
    const count = input.positions.length / 3;
    if (count > maxVertices) throw new RangeError("Sculptor vertex budget exceeded");
    this.positions = finiteArray(input.positions, "positions");
    if (input.normals !== undefined) {
      if (input.normals.length !== this.positions.length) throw new Error("Sculptor normals must contain one vec3 per vertex");
      finiteArray(input.normals, "normals");
    }
    this.original = this.positions.slice();
    const indexCount = input.indices?.length || count;
    if (indexCount % 3 !== 0 || indexCount / 3 > maxTriangles) throw new RangeError("Sculptor requires complete triangles within the triangle budget");
    const rawIndices = input.indices?.length ? Array.from(input.indices) : Array.from({ length: count }, (_, i) => i);
    if (rawIndices.some((index) => !Number.isInteger(index) || index < 0 || index >= count)) throw new RangeError("Sculptor index is outside the vertex array");
    this.indices = Uint32Array.from(rawIndices);
    this.rebuildIndex();
    if (input.uvs !== undefined) {
      if (input.uvs.length !== count * 2) throw new Error("Sculptor UVs must contain one pair per vertex");
      this.uvs = finiteArray(input.uvs, "uvs");
    }
    this.groups = input.groups?.map((group) => {
      if (!Number.isInteger(group.start) || !Number.isInteger(group.count) || group.start < 0 || group.count < 0 || group.start + group.count > this.indices.length || group.start % 3 !== 0 || group.count % 3 !== 0 || (group.materialIndex !== undefined && (!Number.isInteger(group.materialIndex) || group.materialIndex < 0))) {
        throw new RangeError("Sculptor groups must describe complete triangles within the index array");
      }
      return { ...group };
    });
    this.normals = calculateNormals(this.positions, this.indices);
  }

  get topologyRevision(): number { return this.revision; }

  private rebuildIndex(): void {
    this.incident = Array.from({ length: this.positions.length / 3 }, () => []);
    for (let i = 0; i < this.indices.length; i++) this.incident[this.indices[i]!]!.push(i - i % 3);
  }

  private neighbors(id: number): Set<number> {
    const result = new Set<number>();
    for (const face of this.incident[id]!) {
      for (let j = 0; j < 3; j++) result.add(this.indices[face + j]!);
    }
    result.delete(id);
    return result;
  }

  /** Restrict the footprint to the picked component, even for overlapping shells. */
  private neighborhood(face: number, center: SculptVec3, radius: number): Set<number> {
    if (!Number.isInteger(face) || face < 0 || face * 3 >= this.indices.length) throw new RangeError("Invalid sculpt face");
    const vertices = new Set(this.indices.subarray(face * 3, face * 3 + 3));
    for (const id of vertices) {
      if (Math.hypot(...minus(this.vertex(id), center)) >= radius) continue;
      for (const neighbor of this.neighbors(id)) vertices.add(neighbor);
    }
    return vertices;
  }

  private vertex(id: number): SculptVec3 {
    return [this.positions[id * 3]!, this.positions[id * 3 + 1]!, this.positions[id * 3 + 2]!];
  }

  /** Nearest two-sided intersection of a local-space camera ray. */
  pick(ray: SculptRay): { face: number; center: SculptVec3 } | null {
    this.assertAlive();
    vector(ray.origin, "ray origin");
    const d = normalized(ray.direction, "ray direction");
    let best = Infinity, face = -1;
    for (let i = 0; i < this.indices.length; i += 3) {
      const a = this.vertex(this.indices[i]!);
      const e = minus(this.vertex(this.indices[i + 1]!), a), f = minus(this.vertex(this.indices[i + 2]!), a);
      const p = cross(d, f), det = dot(e, p);
      if (!det) continue;
      const t = minus(ray.origin, a), u = dot(t, p) / det;
      if (u < 0 || u > 1) continue;
      const q = cross(t, e), v = dot(d, q) / det;
      if (v < 0 || u + v > 1) continue;
      const distance = dot(f, q) / det;
      if (distance >= 0 && distance < best) { best = distance; face = i / 3; }
    }
    return face < 0 ? null : { face, center: [
      ray.origin[0] + d[0] * best, ray.origin[1] + d[1] * best, ray.origin[2] + d[2] * best
    ] };
  }

  /** Insert one centroid vertex. Splitting only the interior avoids edge cracks. */
  subdivide(face: number): SculptSplit {
    this.assertAlive();
    const vertexCount = this.positions.length / 3;
    if (vertexCount >= this.maxVertices || this.indices.length / 3 + 2 > this.maxTriangles) throw new RangeError("Sculpt topology budget exceeded");
    if (!Number.isInteger(face) || face < 0 || face * 3 >= this.indices.length) throw new RangeError("Invalid sculpt face");
    const split: SculptSplit = { face, vertexCount, triangle: this.indices.slice(face * 3, face * 3 + 3) };
    this.applySplit(split, "redo");
    return split;
  }

  applySplit(split: SculptSplit, direction: "undo" | "redo"): void {
    this.assertAlive();
    const { face, triangle, vertexCount: n } = split;
    const undo = direction === "undo", at = face * 3;
    if ((!undo && direction !== "redo") || !Number.isInteger(face) || face < 0 || triangle.length !== 3 ||
        n !== this.positions.length / 3 - Number(undo) || n >= this.maxVertices ||
        this.indices.length / 3 + (undo ? 0 : 2) > this.maxTriangles) throw new Error("Invalid sculpt split");
    const [a, b, c] = triangle;
    const children = [a, b, n, b, c, n, c, a, n];
    const expected = undo ? children : triangle;
    if (expected.some((v, i) => v !== this.indices[at + i])) throw new Error("Sculpt topology conflict");
    const resize = (data: Float32Array, stride: number): Float32Array => {
      const result = new Float32Array((n + Number(!undo)) * stride);
      result.set(data.subarray(0, n * stride));
      for (let j = 0; j < stride; j++) {
        const value = Math.fround((data[a * stride + j]! + data[b * stride + j]! + data[c * stride + j]!) / 3);
        if (undo && data[n * stride + j] !== value) throw new Error("Sculpt split conflicts with later edits");
        if (!undo) result[n * stride + j] = value;
      }
      return result;
    };
    const positions = resize(this.positions, 3), original = resize(this.original, 3);
    const uvs = this.uvs && resize(this.uvs, 2);
    const delta = undo ? -6 : 6;
    const indices = new Uint32Array(this.indices.length + delta);
    indices.set(this.indices.subarray(0, at));
    indices.set(undo ? triangle : children, at);
    indices.set(this.indices.subarray(at + expected.length), at + expected.length + delta);
    if (undo && indices.includes(n)) throw new Error("Sculpt split still referenced");
    this.groups = this.groups?.map(group => ({
      ...group,
      start: group.start > at ? group.start + delta : group.start,
      count: group.count + (group.start <= at && group.start + group.count > at ? delta : 0)
    }));
    this.original = original;
    this.positions = positions;
    this.indices = indices;
    this.uvs = uvs;
    this.revision++;
    this.rebuildIndex();
    this.normals = calculateNormals(positions, indices);
    this.indexStart = Math.min(this.indexStart, at);
    this.dirtyPositions.add(n);
    this.dirtyNormals.add(n);
    for (const id of triangle) this.dirtyNormals.add(id);
    if (uvs) this.dirtyUVs.add(n);
  }

  /** Flush to caller-owned buffers after provisioning capacity for the current counts.
   * Each offset is in bytes. The callback receives only contiguous changed payloads. */
  uploadChanges(write: (stream: "positions" | "normals" | "uvs" | "indices", byteOffset: number, data: Float32Array | Uint32Array) => void): void {
    this.assertAlive();
    const flush = (stream: "positions" | "normals" | "uvs", data: Float32Array, dirty: Set<number>, stride: number) => {
      const ids = Array.from(dirty).filter(id => id * stride < data.length).sort((a, b) => a - b);
      for (let i = 0; i < ids.length;) {
        const start = ids[i++]!;
        while (i < ids.length && ids[i] === ids[i - 1]! + 1) i++;
        write(stream, start * stride * 4, data.slice(start * stride, (ids[i - 1]! + 1) * stride));
      }
    };
    flush("positions", this.positions, this.dirtyPositions, 3);
    flush("normals", this.normals, this.dirtyNormals, 3);
    if (this.uvs) flush("uvs", this.uvs, this.dirtyUVs, 2);
    if (this.indexStart < this.indices.length) write("indices", this.indexStart * 4, this.indices.slice(this.indexStart));
    this.indexStart = Infinity;
    this.dirtyPositions.clear();
    this.dirtyNormals.clear();
    this.dirtyUVs.clear();
  }

  get vertexCount(): number { return this.positions.length / 3; }
  get indexCount(): number { return this.indices.length; }

  bindPointer(element: HTMLElement, options: SculptPointerOptions): SculptController {
    this.assertAlive();
    const controller = new SculptController(this, element, options, () => this.controllers.delete(controller));
    this.controllers.add(controller);
    return controller;
  }

  geometry(): SculptGeometry {
    this.assertAlive();
    return {
      kind: "aura-custom-geometry", positions: this.positions.slice(), normals: this.normals.slice(), indices: this.indices.slice(),
      ...(this.uvs ? { uvs: this.uvs.slice() } : {}), ...(this.groups ? { groups: this.groups.map((group) => ({ ...group })) } : {}),
      bounds: bounds(this.positions), dynamic: true
    };
  }

  applyBrush(brush: SculptBrush): SculptEdit {
    this.assertAlive();
    vector(brush.center, "brush center");
    positive(brush.radius, "brush radius");
    if (!Number.isFinite(brush.strength) || Math.abs(brush.strength) > COORDINATE_LIMIT) throw new RangeError("brush strength must be finite and within the coordinate limit");
    if (brush.falloff !== undefined && brush.falloff !== "linear" && brush.falloff !== "smooth") throw new Error("Unsupported brush falloff");
    if (brush.tool !== undefined && !["inflate", "smooth", "pinch"].includes(brush.tool)) throw new Error("Unsupported sculpt tool");
    const direction = brush.direction === undefined ? undefined : normalized(brush.direction, "brush direction");
    const changed: number[] = [], before: number[] = [], after: number[] = [];
    const ids = brush.face === undefined ? this.incident.keys() : this.neighborhood(brush.face, brush.center, brush.radius);
    for (const id of ids) {
      const i = id * 3;
      const x = this.positions[i]!, y = this.positions[i + 1]!, z = this.positions[i + 2]!;
      const distance = Math.hypot(x - brush.center[0], y - brush.center[1], z - brush.center[2]);
      if (distance >= brush.radius) continue;
      const t = 1 - distance / brush.radius;
      const weight = brush.falloff === "linear" ? t : t * t * (3 - 2 * t);
      let d: SculptVec3 = direction ?? [this.normals[i]!, this.normals[i + 1]!, this.normals[i + 2]!];
      if (brush.tool === "pinch") d = minus(brush.center, [x, y, z]);
      if (brush.tool === "smooth") {
        const neighbors = this.neighbors(id);
        if (!neighbors.size) continue;
        const avg = [0, 0, 0];
        for (const adjacent of neighbors) for (let j = 0; j < 3; j++) avg[j] += this.positions[adjacent * 3 + j]! / neighbors.size;
        d = [avg[0]! - x, avg[1]! - y, avg[2]! - z];
      }
      const p = [x + d[0] * brush.strength * weight, y + d[1] * brush.strength * weight, z + d[2] * brush.strength * weight];
      const delta = [p[0]! - this.original[i]!, p[1]! - this.original[i + 1]!, p[2]! - this.original[i + 2]!];
      const length = Math.hypot(...delta);
      const scale = length > this.maxDisplacement ? this.maxDisplacement / length : 1;
      const next = [this.original[i]! + delta[0]! * scale, this.original[i + 1]! + delta[1]! * scale, this.original[i + 2]! + delta[2]! * scale].map(Math.fround);
      if (next.some((value) => !Number.isFinite(value) || Math.abs(value) > COORDINATE_LIMIT)) throw new RangeError("Sculpt stroke exceeds the supported coordinate limit");
      if (next[0] === x && next[1] === y && next[2] === z) continue;
      changed.push(i / 3); before.push(x, y, z); after.push(...next);
    }
    const edit = { vertexCount: this.positions.length / 3, indices: Uint32Array.from(changed), before: Float32Array.from(before), after: Float32Array.from(after) };
    this.applyEdit(edit, "redo");
    return edit;
  }

  /** Apply an earlier patch in either direction; malformed patches fail before any mutation. */
  applyEdit(edit: SculptEdit, direction: "undo" | "redo"): void {
    this.assertAlive();
    if (direction !== "undo" && direction !== "redo") throw new Error("Sculpt edit direction must be undo or redo");
    if (edit.vertexCount !== this.positions.length / 3 || edit.before.length !== edit.indices.length * 3 || edit.after.length !== edit.indices.length * 3) throw new Error("Sculpt edit does not match this geometry");
    const seen = new Set<number>();
    const expected = direction === "undo" ? edit.after : edit.before;
    for (let k = 0; k < edit.indices.length; k += 1) {
      const index = edit.indices[k]!;
      if (index >= edit.vertexCount || seen.has(index)) throw new RangeError("Sculpt edit contains an invalid or duplicate vertex");
      seen.add(index);
      for (let axis = 0; axis < 3; axis += 1) {
        const before = edit.before[k * 3 + axis]!, after = edit.after[k * 3 + axis]!;
        if (!Number.isFinite(before) || !Number.isFinite(after) || Math.abs(before) > COORDINATE_LIMIT || Math.abs(after) > COORDINATE_LIMIT) throw new RangeError("Sculpt edit contains an invalid coordinate");
        if (this.positions[index * 3 + axis] !== expected[k * 3 + axis]) throw new Error("Sculpt edit conflicts with the current geometry; apply edits in undo/redo order");
      }
      for (const values of [edit.before, edit.after]) {
        if (Math.hypot(values[k * 3]! - this.original[index * 3]!, values[k * 3 + 1]! - this.original[index * 3 + 1]!, values[k * 3 + 2]! - this.original[index * 3 + 2]!) > this.maxDisplacement + 1e-5 * Math.max(1, this.maxDisplacement)) throw new RangeError("Sculpt edit exceeds maxDisplacement");
      }
    }
    const values = direction === "undo" ? edit.before : edit.after;
    for (let k = 0; k < edit.indices.length; k += 1) this.positions.set(values.subarray(k * 3, k * 3 + 3), edit.indices[k]! * 3);
    const affected = new Set<number>();
    for (const id of edit.indices) {
      this.dirtyPositions.add(id);
      affected.add(id);
      for (const adjacent of this.neighbors(id)) affected.add(adjacent);
    }
    for (const id of affected) {
      this.dirtyNormals.add(id);
      const sum = [0, 0, 0];
      for (const face of this.incident[id]!) {
        const a = this.vertex(this.indices[face]!);
        const normal = cross(minus(this.vertex(this.indices[face + 1]!), a), minus(this.vertex(this.indices[face + 2]!), a));
        for (let j = 0; j < 3; j++) sum[j] += normal[j]!;
      }
      const length = Math.hypot(...sum);
      this.normals.set(length ? sum.map(value => value / length) : [0, 1, 0], id * 3);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    for (const controller of this.controllers) controller.dispose();
    this.incident = [];
    this.dirtyPositions.clear();
    this.dirtyNormals.clear();
    this.dirtyUVs.clear();
    this.disposed = true;
    // Previously returned snapshots and edits are independently owned by the caller.
    this.positions = new Float32Array(0);
    this.original = new Float32Array(0);
    this.normals = new Float32Array(0);
    this.indices = new Uint32Array(0);
    this.uvs = undefined;
    this.groups = undefined;
  }
  private assertAlive(): void { if (this.disposed) throw new Error("Sculptor is disposed"); }
}

function calculateNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  // Accumulate in double precision so tiny, representable float32 triangles
  // do not lose their face area before normalization.
  const sums = new Float64Array(positions.length);
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3;
    const x1 = positions[b]! - positions[a]!, y1 = positions[b + 1]! - positions[a + 1]!, z1 = positions[b + 2]! - positions[a + 2]!;
    const x2 = positions[c]! - positions[a]!, y2 = positions[c + 1]! - positions[a + 1]!, z2 = positions[c + 2]! - positions[a + 2]!;
    const nx = y1 * z2 - z1 * y2, ny = z1 * x2 - x1 * z2, nz = x1 * y2 - y1 * x2;
    for (const at of [a, b, c]) { sums[at] += nx; sums[at + 1] += ny; sums[at + 2] += nz; }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(sums[i]!, sums[i + 1]!, sums[i + 2]!);
    if (length > 0 && Number.isFinite(length)) { normals[i] = sums[i]! / length; normals[i + 1] = sums[i + 1]! / length; normals[i + 2] = sums[i + 2]! / length; }
    else { normals[i] = 0; normals[i + 1] = 1; normals[i + 2] = 0; }
  }
  return normals;
}
function bounds(data: Float32Array): { min: SculptVec3; max: SculptVec3 } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < data.length; i += 3) for (let axis = 0; axis < 3; axis += 1) { min[axis] = Math.min(min[axis]!, data[i + axis]!); max[axis] = Math.max(max[axis]!, data[i + axis]!); }
  return { min, max };
}
function finiteArray(values: ArrayLike<number>, label: string): Float32Array {
  const result = Float32Array.from(values);
  if (result.some((v) => !Number.isFinite(v) || Math.abs(v) > COORDINATE_LIMIT)) throw new RangeError(`${label} must contain finite values within the coordinate limit`);
  return result;
}
function budget(value: number, max: number, name: string): number { if (!Number.isInteger(value) || value < 1 || value > max) throw new RangeError(`${name} must be an integer from 1 to ${max}`); return value; }
function positive(value: number, name: string): number { if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be finite and positive`); return value; }
function vector(value: SculptVec3, name: string): void { if (!value || value.length !== 3 || value.some((v) => !Number.isFinite(v) || Math.abs(v) > COORDINATE_LIMIT)) throw new RangeError(`${name} must be a finite vec3 within the coordinate limit`); }
function normalized(value: SculptVec3, name: string): SculptVec3 { vector(value, name); const length = Math.hypot(...value); if (length < 1e-12) throw new RangeError(`${name} must be non-zero`); return [value[0] / length, value[1] / length, value[2] / length]; }

function minus(a: SculptVec3, b: SculptVec3): SculptVec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a: SculptVec3, b: SculptVec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a: SculptVec3, b: SculptVec3): SculptVec3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

export interface SculptPointerOptions extends Omit<SculptBrush, "center" | "face"> {
  /** Supply a live camera projection, transformed to the editable mesh's local space. */
  readonly cameraRay: (ndc: readonly [number, number]) => SculptRay | undefined;
  readonly subdivide?: boolean;
  /** Receives one undoable unit per completed drag. */
  readonly onStroke?: (edits: readonly (SculptSplit | SculptEdit)[]) => void;
}

export function applySculptStroke(mesh: Sculptor, edits: readonly (SculptSplit | SculptEdit)[], direction: "undo" | "redo"): void {
  const sequence = direction === "undo" ? [...edits].reverse() : edits;
  const apply = (edit: SculptSplit | SculptEdit, mode: "undo" | "redo") => {
    if ("triangle" in edit) mesh.applySplit(edit, mode);
    else mesh.applyEdit(edit, mode);
  };
  let count = 0;
  try {
    for (const edit of sequence) { apply(edit, direction); count++; }
  } catch (error) {
    while (count) apply(sequence[--count]!, direction === "undo" ? "redo" : "undo");
    throw error;
  }
}

export class SculptController {
  private pointer?: number;
  private edits: (SculptSplit | SculptEdit)[] = [];
  tool: SculptBrush["tool"];

  constructor(private readonly mesh: Sculptor, private readonly element: HTMLElement, private readonly options: SculptPointerOptions, private readonly detach?: () => void) {
    this.tool = options.tool ?? "inflate";
    for (const [name, handler] of this.events) element.addEventListener(name, handler);
  }

  private sample(event: PointerEvent): void {
    const rect = this.element.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ray = this.options.cameraRay([(event.clientX - rect.left) * 2 / rect.width - 1, 1 - (event.clientY - rect.top) * 2 / rect.height]);
    const hit = ray && this.mesh.pick(ray);
    if (!hit) return;
    if (this.options.subdivide) this.edits.push(this.mesh.subdivide(hit.face));
    const edit = this.mesh.applyBrush({ ...this.options, ...hit, tool: this.tool });
    if (edit.indices.length) this.edits.push(edit);
  }

  private down = (event: PointerEvent): void => {
    if (this.pointer !== undefined || event.button !== 0) return;
    this.element.setPointerCapture?.(event.pointerId);
    this.pointer = event.pointerId;
    this.move(event);
  };
  private move = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointer) return;
    try { this.sample(event); }
    catch (error) { this.finish(true); throw error; }
  };
  private up = (event: PointerEvent): void => { if (event.pointerId === this.pointer) this.finish(false); };
  private cancel = (event: PointerEvent): void => { if (event.pointerId === this.pointer) this.finish(true); };
  private readonly events = [
    ["pointerdown", this.down], ["pointermove", this.move], ["pointerup", this.up],
    ["pointercancel", this.cancel], ["lostpointercapture", this.cancel]
  ] as const;
  private finish(cancel: boolean): void {
    const id = this.pointer, edits = this.edits;
    this.pointer = undefined;
    this.edits = [];
    if (id !== undefined && this.element.hasPointerCapture?.(id)) this.element.releasePointerCapture(id);
    if (cancel) applySculptStroke(this.mesh, edits, "undo");
    else if (edits.length) this.options.onStroke?.(edits);
  }

  dispose(): void {
    for (const [name, handler] of this.events) this.element.removeEventListener(name, handler);
    this.finish(true);
    this.detach?.();
  }
}

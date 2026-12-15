/** A bounded editable tube built from a local-space polyline. */
export type TubePoint = readonly [number, number, number];
export interface TubeRingStyle {
  readonly radius?: number;
  /** Linear RGB or RGBA. */
  readonly color?: TubePoint | readonly [number, number, number, number];
}
export interface TubePainterOptions extends TubeRingStyle {
  readonly radialSegments?: number;
  readonly capped?: boolean;
  readonly maxPoints?: number;
  readonly maxTriangles?: number;
}
export interface PaintedTubeGeometry {
  readonly kind: "aura-custom-geometry";
  readonly positions: Float32Array;
  readonly colors: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly bounds: { readonly min: TubePoint; readonly max: TubePoint };
  readonly dynamic: true;
}

type Vec = [number, number, number];
const HARD_MAX_POINTS = 8192;
const HARD_MAX_TRIANGLES = 1_000_000;
const COORDINATE_LIMIT = 1e9;

interface Sample {
  point: Vec;
  radius: number;
  color: readonly number[];
  start: number;
  length: number;
  triangles: number;
  tangent?: Vec;
  frame?: Vec;
  vertex?: number;
  index?: number;
}

/**
 * Local-space strokes with parallel-transported frames. Snapshots own all
 * arrays. Only the last tangent, new rings and active caps require tessellation
 * when appending. Longitudinal UVs are normalized per stroke at snapshot time.
 */
export class TubePainter {
  private points: Sample[] = [];
  private readonly radius: number;
  private readonly color: readonly number[];
  private readonly radialSegments: number;
  private readonly capped: boolean;
  private readonly maxPoints: number;
  private readonly maxTriangles: number;
  private disposed = false;
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private uvs: number[] = [];
  private indices: number[] = [];
  private dirty = 0;

  constructor(options: TubePainterOptions = {}) {
    this.radius = checkRadius(options.radius ?? 0.05);
    this.color = rgba(options.color ?? [1, 1, 1]);
    this.radialSegments = integer(options.radialSegments ?? 8, 3, 128, "radialSegments");
    this.maxPoints = integer(options.maxPoints ?? 2048, 2, HARD_MAX_POINTS, "maxPoints");
    this.maxTriangles = integer(options.maxTriangles ?? 100_000, 1, HARD_MAX_TRIANGLES, "maxTriangles");
    this.capped = options.capped ?? true;
    if (typeof this.capped !== "boolean") throw new Error("capped must be a boolean");
  }

  get pointCount(): number { this.assertAlive(); return this.points.length; }
  addPoint(point: TubePoint, style?: TubeRingStyle): void { this.stroke(point, style); }
  /** Start a disconnected path. A single sample produces no geometry. */
  moveTo(point: TubePoint, style: TubeRingStyle = {}): void { this.append(point, style, true); }
  /** Continue a path, inheriting the previous sample's style by default. */
  stroke(point: TubePoint, style: TubeRingStyle = {}): void { this.append(point, style, false); }
  lineTo(point: TubePoint, style?: TubeRingStyle): void { this.stroke(point, style); }

  private append(point: TubePoint, style: TubeRingStyle, move: boolean): void {
    this.assertAlive();
    validatePoint(point);
    const i = this.points.length;
    if (i >= this.maxPoints) throw new RangeError("TubePainter point budget exceeded");
    const last = this.points[i - 1], previous = move ? undefined : last;
    let triangles = last?.triangles ?? 0;
    if (previous) {
      triangles += 2 * this.radialSegments * (this.capped && previous.start === i - 1 ? 2 : 1);
      if (triangles > this.maxTriangles) throw new RangeError("TubePainter triangle budget exceeded");
      const direction = normalize(subtract(point, previous.point), "Consecutive tube points must differ");
      if (previous.start < i - 1) {
        const prior = normalize(subtract(previous.point, this.points[i - 2]!.point), "Consecutive tube points must differ");
        if (dot(prior, direction) < -0.999999) throw new RangeError("A tube path cannot immediately reverse direction");
      }
    }
    this.points.push({
      point: [...point], start: previous?.start ?? i, triangles,
      length: previous ? previous.length + distance(previous.point, point) : 0,
      radius: checkRadius(style.radius ?? previous?.radius ?? this.radius),
      color: style.color ? rgba(style.color) : previous?.color ?? this.color
    });
    this.dirty = Math.min(this.dirty, previous ? i - 1 : i);
  }

  removeLastPoint(): TubePoint | null {
    this.assertAlive();
    const sample = this.points.pop();
    if (!sample) return null;
    const i = this.points.length;
    this.dirty = Math.min(this.dirty, sample.start === i ? i : i - 1);
    if (sample.vertex !== undefined) this.truncate(sample.vertex, sample.index!);
    return sample.point;
  }

  clear(): void {
    this.assertAlive();
    this.points = [];
    this.dirty = 0;
    this.truncate(0, 0);
  }

  private truncate(vertex: number, index: number): void {
    this.positions.length = this.normals.length = vertex * 3;
    this.colors.length = vertex * 4;
    this.uvs.length = vertex * 2;
    this.indices.length = index;
  }

  private put(point: Vec, normal: Vec, color: readonly number[], u: number, v: number): number {
    const index = this.positions.length / 3;
    this.positions.push(...point.map(Math.fround));
    this.normals.push(...normal.map(Math.fround));
    this.colors.push(...color);
    this.uvs.push(u, v);
    return index;
  }

  private ring(sample: Sample, cap: -1 | 0 | 1): void {
    const u = sample.frame!, v = cross(sample.tangent!, u), sides = this.radialSegments;
    const normal = scale(sample.tangent!, cap);
    const center = cap ? this.put(sample.point, normal, sample.color, 0.5, 0.5) : 0;
    for (let j = 0; j <= sides; ++j) {
      const angle = j * 2 * Math.PI / sides, c = Math.cos(angle), s = Math.sin(angle);
      const outward = add(scale(u, c), scale(v, s));
      this.put(add(sample.point, scale(outward, sample.radius)), cap ? normal : outward, sample.color,
        cap ? 0.5 + c * 0.5 : sample.length, cap ? 0.5 + s * 0.5 : j / sides);
      if (cap && j) {
        if (cap < 0) this.indices.push(center, center + j + 1, center + j);
        else this.indices.push(center, center + j, center + j + 1);
      }
    }
  }

  private tessellate(): void {
    if (this.dirty === this.points.length) return;
    let first = this.points[this.dirty]!;
    const nextSample = this.points[this.dirty + 1];
    // On straight extensions even the previous end ring is unchanged.
    // Retain its triangles and trim only the two caps from the cached tail.
    if (first.tangent && first.vertex !== undefined && first.start < this.dirty &&
        nextSample?.start === first.start && nextSample.vertex === undefined) {
      const incoming = normalize(subtract(first.point, this.points[this.dirty - 1]!.point), "invalid tube segment");
      const outgoing = normalize(subtract(nextSample.point, first.point), "invalid tube segment");
      if (incoming.every((v, i) => v === outgoing[i] && v === first.tangent![i])) {
        this.truncate(first.vertex + this.radialSegments + 1, first.index! + 6 * this.radialSegments);
        this.dirty++;
        first = nextSample;
      }
    }
    if (first.vertex !== undefined) this.truncate(first.vertex, first.index!);
    const validateFrom = this.indices.length;
    for (let i = this.dirty; i < this.points.length; i++) {
      const sample = this.points[i]!;
      sample.vertex = this.positions.length / 3;
      sample.index = this.indices.length;
      const previous = sample.start < i ? this.points[i - 1] : undefined;
      const next = this.points[i + 1];
      const incoming = previous && normalize(subtract(sample.point, previous.point), "invalid tube segment");
      const outgoing = next?.start === sample.start ? normalize(subtract(next.point, sample.point), "invalid tube segment") : undefined;
      if (!incoming && !outgoing) continue;
      sample.tangent = incoming && outgoing ? normalize(add(incoming, outgoing), "tube path cannot reverse direction") : incoming ?? outgoing;
      sample.frame = transport(sample.tangent!, previous);
      this.ring(sample, 0);
      if (previous) {
        for (let j = 0; j < this.radialSegments; j++) {
          const a = previous.vertex! + j, b = sample.vertex + j;
          this.indices.push(a, a + 1, b, a + 1, b + 1, b);
        }
        if (!outgoing && this.capped) {
          this.ring(this.points[sample.start]!, -1);
          this.ring(sample, 1);
        }
      }
    }
    const vertices = this.positions, indices = this.indices, vertexNormals = this.normals;
    for (let i = validateFrom; i < indices.length; i += 3) {
      const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3;
      const ab: Vec = [vertices[b]! - vertices[a]!, vertices[b + 1]! - vertices[a + 1]!, vertices[b + 2]! - vertices[a + 2]!];
      const ac: Vec = [vertices[c]! - vertices[a]!, vertices[c + 1]! - vertices[a + 1]!, vertices[c + 2]! - vertices[a + 2]!];
      const face = cross(ab, ac);
      const outward = face[0] * vertexNormals[a]! + face[1] * vertexNormals[a + 1]! + face[2] * vertexNormals[a + 2]!;
      if (!(outward > 0)) throw new RangeError("Tube contains a collapsed or inverted triangle; increase point spacing, use a smaller radius, or move closer to the origin");
    }
    this.dirty = this.points.length;
  }

  geometry(): PaintedTubeGeometry | null {
    this.assertAlive();
    this.tessellate();
    if (!this.indices.length) return null;
    const positions = Float32Array.from(this.positions), uvs = Float32Array.from(this.uvs);
    for (let end = this.points.length - 1; end >= 0;) {
      const last = this.points[end]!;
      if (end > last.start) {
        for (let i = last.start; i <= end; i++) {
          const sample = this.points[i]!;
          for (let j = 0; j <= this.radialSegments; j++) uvs[(sample.vertex! + j) * 2] = sample.length / last.length;
        }
      }
      end = last.start - 1;
    }
    return { kind: "aura-custom-geometry", positions, normals: Float32Array.from(this.normals),
      colors: Float32Array.from(this.colors), uvs, indices: Uint32Array.from(this.indices), bounds: bounds(positions), dynamic: true };
  }

  dispose(): void { if (!this.disposed) { this.clear(); this.disposed = true; } }
  private assertAlive(): void { if (this.disposed) throw new Error("TubePainter is disposed"); }
}

function transport(current: Vec, previous?: Sample): Vec {
  if (!previous) {
    const [x, y, z] = current.map(Math.abs);
    const axis: Vec = x <= y && x <= z ? [1, 0, 0] : y <= z ? [0, 1, 0] : [0, 0, 1];
    return normalize(cross(current, axis), "tube frame is degenerate");
  }
  const prior = previous.tangent!, f = previous.frame!;
  const rotation = cross(prior, current), sine = Math.hypot(...rotation), cosine = Math.max(-1, Math.min(1, dot(prior, current)));
  if (sine < 1e-12) {
    if (cosine < 0) throw new RangeError("Tube frame cannot rotate through 180 degrees");
    return [...f];
  }
  const axis = scale(rotation, 1 / sine);
  const rotated = add(add(scale(f, cosine), scale(cross(axis, f), sine)), scale(axis, dot(axis, f) * (1 - cosine)));
  return normalize(subtract(rotated, scale(current, dot(rotated, current))), "tube frame is degenerate");
}

function checkRadius(value: number): number {
  if (value > COORDINATE_LIMIT) throw new RangeError("radius exceeds the supported coordinate limit");
  return positive(value, "radius");
}

function rgba(color: NonNullable<TubeRingStyle["color"]>): readonly number[] {
  if ((color.length !== 3 && color.length !== 4) || color.some(v => !Number.isFinite(Math.fround(v)))) throw new RangeError("Expected a finite RGB or RGBA color");
  return [color[0], color[1], color[2], color[3] ?? 1];
}

function bounds(data: Float32Array): { min: TubePoint; max: TubePoint } {
  const min: Vec = [Infinity, Infinity, Infinity], max: Vec = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < data.length; i += 3) for (let axis = 0; axis < 3; axis += 1) { min[axis] = Math.min(min[axis]!, data[i + axis]!); max[axis] = Math.max(max[axis]!, data[i + axis]!); }
  return { min, max };
}
function positive(value: number, label: string): number { if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${label} must be finite and positive`); return value; }
function integer(value: number, min: number, max: number, label: string): number { if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`${label} must be an integer from ${min} to ${max}`); return value; }
function validatePoint(p: TubePoint): void { if (!p || p.length !== 3 || p.some((value) => !Number.isFinite(value) || Math.abs(value) > COORDINATE_LIMIT)) throw new RangeError("Tube point must be a finite vec3 within the coordinate limit"); }
function subtract(a: TubePoint, b: TubePoint): Vec { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a: TubePoint, b: TubePoint): Vec { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a: TubePoint, n: number): Vec { return [a[0] * n, a[1] * n, a[2] * n]; }
function dot(a: TubePoint, b: TubePoint): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a: TubePoint, b: TubePoint): Vec { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function distance(a: TubePoint, b: TubePoint): number { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
function normalize(a: TubePoint, error: string): Vec { const length = Math.hypot(...a); if (length < 1e-10 || !Number.isFinite(length)) throw new RangeError(error); return scale(a, 1 / length); }

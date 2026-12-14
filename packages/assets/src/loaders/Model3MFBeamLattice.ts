type Vec3 = readonly [number, number, number];
type Beam = { readonly vertices: readonly [number, number]; readonly radii: readonly [number, number] };
type Ball = { readonly vertex: number; readonly radius: number };

export interface Model3MFBeamLattice {
  readonly cap: "butt" | "sphere" | "hemisphere";
  readonly minLength: number;
  readonly beams: readonly Beam[];
  readonly balls: readonly Ball[];
  readonly allBallRadius?: number;
}

const SIDES = 8;
const LATITUDES = 6;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vec3, length: number): Vec3 => [v[0] / length, v[1] / length, v[2] / length];

export function emit3MFBeamLattice(
  lattice: Model3MFBeamLattice,
  vertices: readonly Vec3[],
  emit: (a: Vec3, b: Vec3, c: Vec3) => void
): void {
  const balls = new Map<number, number>();
  const addBall = (vertex: number, radius: number) => balls.set(vertex, Math.max(balls.get(vertex) ?? 0, radius));
  for (const { vertices: [i, j], radii: [r1, r2] } of lattice.beams) {
    const a = vertices[i]!, b = vertices[j]!;
    const delta: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const length = Math.hypot(...delta);
    if (!Number.isFinite(length)) throw new RangeError("3MF_MODEL_LIMIT: non-finite beam length");
    if (length === 0 || length < lattice.minLength) continue;
    const axis = unit(delta, length);
    const perpendicular = cross(Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0], axis);
    const u = unit(perpendicular, Math.hypot(...perpendicular)), v = cross(axis, u);
    const ring = (p: Vec3, r: number, side: number): Vec3 => {
      const angle = side * 2 * Math.PI / SIDES;
      const x = Math.cos(angle) * r, y = Math.sin(angle) * r;
      return [p[0] + x * u[0] + y * v[0], p[1] + x * u[1] + y * v[1], p[2] + x * u[2] + y * v[2]];
    };
    for (let side = 0; side < SIDES; side++) {
      const a0 = ring(a, r1, side), a1 = ring(a, r1, side + 1);
      const b0 = ring(b, r2, side), b1 = ring(b, r2, side + 1);
      emit(a0, a1, b0); emit(a1, b1, b0);
      if (lattice.cap === "butt") { emit(a, a1, a0); emit(b, b0, b1); }
    }
    if (lattice.cap !== "butt") { addBall(i, r1); addBall(j, r2); }
    if (lattice.allBallRadius !== undefined) { addBall(i, lattice.allBallRadius); addBall(j, lattice.allBallRadius); }
  }
  for (const { vertex, radius } of lattice.balls) addBall(vertex, radius);
  for (const [vertex, radius] of balls) {
    const [x, y, z] = vertices[vertex]!;
    const sample = (lat: number, side: number): Vec3 => {
      const theta = lat * Math.PI / LATITUDES, phi = side * 2 * Math.PI / SIDES;
      return [x + radius * Math.sin(theta) * Math.cos(phi), y + radius * Math.sin(theta) * Math.sin(phi), z + radius * Math.cos(theta)];
    };
    for (let lat = 0; lat < LATITUDES; lat++) for (let side = 0; side < SIDES; side++) {
      const a = sample(lat, side), b = sample(lat + 1, side);
      const c = sample(lat + 1, side + 1), d = sample(lat, side + 1);
      if (lat < LATITUDES - 1) emit(a, b, c);
      if (lat > 0) emit(a, c, d);
    }
  }
}

import type { ParityMesh } from "./Support";

export interface CapsuleParityParams {
  readonly radius?: number;
  /** Total height including both caps. */
  readonly height?: number;
  readonly radialSegments?: number;
  /** Rings per hemispherical cap. */
  readonly capSegments?: number;
  /** Spans along the straight body between the two cap equators. */
  readonly heightSegments?: number;
  /** X stretch of the cross-section (folded `size` ratio). */
  readonly ellipticity?: number;
}

/**
 * Y-axis capsule with the same ring order, seam and winding as
 * `Geometry.capsule`, plus `heightSegments - 1` interior body rings between
 * the cap equators. Body-ring normals equal the equator normals.
 */
export function capsuleParityMesh(params: CapsuleParityParams = {}): ParityMesh {
  const radius = params.radius ?? 0.5;
  const height = params.height ?? 1.8;
  const ellipticity = params.ellipticity ?? 1;
  const values = [radius, height, ellipticity, params.radialSegments ?? 32, params.capSegments ?? 8, params.heightSegments ?? 1];
  if (!values.every(Number.isFinite) || radius <= 0 || ellipticity <= 0 || height < radius * 2) {
    throw new RangeError("capsuleParityMesh requires finite parameters, a positive radius and height of at least the diameter");
  }
  const around = Math.max(3, Math.floor(params.radialSegments ?? 32));
  const capRings = Math.max(2, Math.floor(params.capSegments ?? 8));
  const bodySpans = Math.max(1, Math.floor(params.heightSegments ?? 1));
  const bodyHalf = height / 2 - radius;
  const rings: { readonly theta: number; readonly y: number }[] = [];
  for (let ring = 0; ring <= capRings; ring += 1) {
    const theta = (ring / capRings) * (Math.PI / 2);
    rings.push({ theta, y: bodyHalf + Math.cos(theta) * radius });
  }
  for (let span = 1; span < bodySpans; span += 1) {
    rings.push({ theta: Math.PI / 2, y: bodyHalf - (2 * bodyHalf * span) / bodySpans });
  }
  for (let ring = 0; ring <= capRings; ring += 1) {
    const theta = Math.PI / 2 + (ring / capRings) * (Math.PI / 2);
    rings.push({ theta, y: -bodyHalf + Math.cos(theta) * radius });
  }
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  rings.forEach((ring, ringIndex) => {
    const radial = Math.sin(ring.theta);
    const axial = Math.cos(ring.theta);
    const v = ringIndex / (rings.length - 1);
    for (let segment = 0; segment <= around; segment += 1) {
      const u = segment / around;
      const angle = u * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const nx = (cos * radial) / ellipticity;
      const nz = sin * radial;
      const length = Math.hypot(nx, axial, nz) || 1;
      positions.push(cos * radial * radius * ellipticity, ring.y, sin * radial * radius);
      normals.push(nx / length, axial / length, nz / length);
      uvs.push(u, v);
    }
  });
  const stride = around + 1;
  for (let ring = 0; ring < rings.length - 1; ring += 1) {
    for (let segment = 0; segment < around; segment += 1) {
      const a = ring * stride + segment;
      const b = a + stride;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  return { positions, normals, uvs, indices };
}

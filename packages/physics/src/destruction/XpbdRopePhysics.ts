/**
 * Aura3D 6.4.1 — Framerate-Independent Extended Position-Based Dynamics (XPBD)
 * Rope / Cable / Chain / Hose / Vine Solver with Distance + Bending Compliance,
 * Physical Tension `breakForce` Snapping & Twist-Free Parallel-Transport Bishop
 * Frame Tube Skinning.
 *
 * Pure deterministic tier-0 TypeScript with zero external dependencies and zero
 * top-level side effects.
 */

import type { Vec3 } from "./AvbdDestruction.js";

export type XpbdRopeStyle = "cable" | "chain" | "hose" | "vine";

export const XPBD_ROPE_STYLES: readonly XpbdRopeStyle[] = [
  "cable",
  "chain",
  "hose",
  "vine"
] as const;

export interface XpbdRopeStylePreset {
  readonly style: XpbdRopeStyle;
  readonly radius: number;
  readonly massPerMeter: number;
  readonly compliance: number;
  readonly bendCompliance: number;
  readonly damping: number;
  readonly breakForce: number;
  readonly defaultColor: string;
  readonly roughness: number;
  readonly metallic: number;
}

export const XPBD_ROPE_STYLE_PRESETS: Readonly<Record<XpbdRopeStyle, XpbdRopeStylePreset>> = Object.freeze({
  cable: Object.freeze({
    style: "cable",
    radius: 0.024,
    massPerMeter: 0.85,
    compliance: 1e-6,
    bendCompliance: 2e-3,
    damping: 0.994,
    breakForce: 1800,
    defaultColor: "#2e3440",
    roughness: 0.45,
    metallic: 0.65
  }),
  chain: Object.freeze({
    style: "chain",
    radius: 0.036,
    massPerMeter: 2.6,
    compliance: 0,
    bendCompliance: 0.15,
    damping: 0.991,
    breakForce: 6500,
    defaultColor: "#586069",
    roughness: 0.38,
    metallic: 0.88
  }),
  hose: Object.freeze({
    style: "hose",
    radius: 0.042,
    massPerMeter: 1.15,
    compliance: 4e-5,
    bendCompliance: 6e-4,
    damping: 0.990,
    breakForce: 950,
    defaultColor: "#c9382b",
    roughness: 0.52,
    metallic: 0.05
  }),
  vine: Object.freeze({
    style: "vine",
    radius: 0.030,
    massPerMeter: 0.48,
    compliance: 1.2e-4,
    bendCompliance: 4e-3,
    damping: 0.986,
    breakForce: 260,
    defaultColor: "#3f7d3a",
    roughness: 0.82,
    metallic: 0.0
  })
});

export interface XpbdRopeOptions {
  /** World start point of rope. */
  readonly from: Vec3;
  /** World end point of rope. */
  readonly to: Vec3;
  /** Number of distance segments (`>= 2`, default `16`). Node count is `segments + 1`. */
  readonly segments?: number;
  /** XPBD stretch compliance `α` (m/N; `0` = inextensible, default from style preset). */
  readonly compliance?: number;
  /** XPBD bending compliance across triplets `(i-1, i, i+1)` (default from style preset). */
  readonly bendCompliance?: number;
  /** Tube cross-section radius in meters (`> 0`, default from style preset). */
  readonly radius?: number;
  /** Visual/physical rope style preset (`"cable" | "chain" | "hose" | "vine"`). */
  readonly style?: XpbdRopeStyle;
  /** Maximum segment tension in Newtons before snapping (`> 0` or `Infinity`, default from style preset). */
  readonly breakForce?: number;
  /** Pin start node `0` (default `true`). */
  readonly pinStart?: boolean;
  /** Pin end node `segments` (default `true`). */
  readonly pinEnd?: boolean;
  /** Explicit total rest length in meters (defaults to `|to - from|`, allowing slack if larger). */
  readonly restLength?: number;
  /** Mass per meter in kg/m (`> 0`, default from style preset). */
  readonly massPerMeter?: number;
  /** Gravity vector m/s^2 (default `[0, -9.81, 0]`). */
  readonly gravity?: Vec3;
  /** Optional world wind acceleration m/s^2 (default `[0, 0, 0]`). */
  readonly wind?: Vec3;
  /** Optional ground floor Y collision plane (omit for no floor). */
  readonly groundY?: number;
  /** Per-step velocity damping factor `[0, 1]` (default from style preset). */
  readonly damping?: number;
  /** XPBD substeps per frame (`>= 1`, default `8`). */
  readonly substeps?: number;
  /** Gauss-Seidel constraint iterations per substep (`>= 1`, default `4`). */
  readonly iterations?: number;
  /** Circumferential tube skinning sides (`>= 3`, default `8`). */
  readonly radialSegments?: number;
}

export interface XpbdRopeSphereCollider {
  readonly center: readonly [number, number, number];
  readonly radius: number;
}

export interface XpbdRopeBreakEvent {
  readonly segmentIndex: number;
  readonly time: number;
  readonly position: readonly [number, number, number];
  readonly tension: number;
  readonly breakForce: number;
}

export interface XpbdRopeStepStats {
  readonly step: number;
  readonly time: number;
  readonly intactSegments: number;
  readonly brokenSegments: number;
  readonly maxTension: number;
  readonly totalLength: number;
  readonly maxStretchRatio: number;
  readonly brokeThisStep: number;
}

export interface BishopFrame {
  readonly tangent: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
  readonly binormal: readonly [number, number, number];
}

export interface XpbdRopeTubeGeometry {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly chainCount: number;
  readonly frames: readonly BishopFrame[];
}

/* ========================================================================= */
/* Validation & parallel-transport Bishop frame helpers                      */
/* ========================================================================= */

function assertFiniteVec3(v: Vec3, label: string): void {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite [x, y, z] tuple.`);
  }
}

function normalize3(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z);
  if (len > 1e-10) return [x / len, y / len, z / len];
  return [0, 1, 0];
}

function cross3(a: readonly [number, number, number], b: readonly [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function dot3(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Compute twist-free parallel-transport (Bishop / minimum-rotation) frames along
 * a 3D polyline. Avoids 180° Frenet-Serret flips at inflection points or vertical loops.
 */
export function computeParallelTransportFrames(points: readonly (readonly [number, number, number])[]): BishopFrame[] {
  const n = points.length;
  if (n < 2) return [];

  const tangents: [number, number, number][] = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = points[Math.max(0, i - 1)]!;
    const next = points[Math.min(n - 1, i + 1)]!;
    tangents[i] = normalize3(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]);
  }

  // Pick initial normal perpendicular to T_0
  const t0 = tangents[0]!;
  const ref: [number, number, number] = Math.abs(t0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const d0 = dot3(ref, t0);
  let curN = normalize3(ref[0] - d0 * t0[0], ref[1] - d0 * t0[1], ref[2] - d0 * t0[2]);
  let curB = normalize3(...cross3(t0, curN));

  const frames: BishopFrame[] = [{ tangent: t0, normal: curN, binormal: curB }];

  for (let i = 1; i < n; i++) {
    const tPrev = tangents[i - 1]!;
    const tCurr = tangents[i]!;
    const axis = cross3(tPrev, tCurr);
    const sinTheta = Math.hypot(axis[0], axis[1], axis[2]);
    const cosTheta = Math.max(-1, Math.min(1, dot3(tPrev, tCurr)));

    let nextN: [number, number, number];
    if (sinTheta > 1e-6) {
      const ax = axis[0] / sinTheta;
      const ay = axis[1] / sinTheta;
      const az = axis[2] / sinTheta;
      // Rodrigues rotation of `curN` by angle `theta = atan2(sinTheta, cosTheta)` around `a`
      const aDotN = ax * curN[0] + ay * curN[1] + az * curN[2];
      const aCrossNx = ay * curN[2] - az * curN[1];
      const aCrossNy = az * curN[0] - ax * curN[2];
      const aCrossNz = ax * curN[1] - ay * curN[0];
      const oneMinusCos = 1 - cosTheta;
      nextN = [
        curN[0] * cosTheta + aCrossNx * sinTheta + ax * aDotN * oneMinusCos,
        curN[1] * cosTheta + aCrossNy * sinTheta + ay * aDotN * oneMinusCos,
        curN[2] * cosTheta + aCrossNz * sinTheta + az * aDotN * oneMinusCos
      ];
    } else if (cosTheta < -0.999) {
      // Exact 180° reversal: reflect normal
      nextN = [-curN[0], -curN[1], -curN[2]];
    } else {
      nextN = [curN[0], curN[1], curN[2]];
    }

    // Re-orthogonalize against `tCurr` to prevent cumulative numerical drift
    const proj = dot3(nextN, tCurr);
    curN = normalize3(nextN[0] - proj * tCurr[0], nextN[1] - proj * tCurr[1], nextN[2] - proj * tCurr[2]);
    curB = normalize3(...cross3(tCurr, curN));
    frames.push({ tangent: tCurr, normal: curN, binormal: curB });
  }

  return frames;
}

/* ========================================================================= */
/* XpbdRopeSystem                                                            */
/* ========================================================================= */

/**
 * Framerate-independent XPBD rope/cable/chain/hose/vine simulation with
 * distance & bending compliance, live endpoint pinning, physical tension
 * `breakForce` snapping, and twist-free Bishop-frame tube skinning.
 */
export class XpbdRopeSystem {
  readonly style: XpbdRopeStyle;
  readonly segments: number;
  readonly nodeCount: number;
  readonly radius: number;
  readonly compliance: number;
  readonly bendCompliance: number;
  readonly breakForce: number;
  readonly restLength: number;
  readonly segmentRestLength: number;
  readonly radialSegments: number;

  readonly positions: Float32Array;
  readonly prevPositions: Float32Array;
  readonly velocities: Float32Array;
  readonly invMasses: Float32Array;
  readonly baseInvMasses: Float32Array;
  readonly segmentIntact: Uint8Array;
  readonly segmentTensions: Float32Array;
  readonly breakEvents: XpbdRopeBreakEvent[] = [];

  private readonly segmentLambdas: Float32Array;
  private readonly bendLambdas: Float32Array;
  private readonly externalForces: Float32Array;
  private readonly gravity: [number, number, number];
  private readonly wind: [number, number, number];
  private readonly groundY: number | undefined;
  private readonly damping: number;
  private readonly substeps: number;
  private readonly iterations: number;
  private readonly colliders: XpbdRopeSphereCollider[] = [];
  private stepCount = 0;
  private elapsed = 0;

  constructor(options: XpbdRopeOptions) {
    assertFiniteVec3(options.from, "XpbdRopeSystem.from");
    assertFiniteVec3(options.to, "XpbdRopeSystem.to");

    const style: XpbdRopeStyle = options.style ?? "cable";
    const preset = XPBD_ROPE_STYLE_PRESETS[style];
    if (!preset) {
      throw new RangeError(`Unsupported XPBD rope style "${String(style)}".`);
    }
    this.style = style;

    const segments = options.segments ?? 16;
    if (!Number.isFinite(segments) || !Number.isInteger(segments) || segments < 2 || segments > 1024) {
      throw new RangeError(`XpbdRopeSystem segments must be an integer in [2, 1024], got ${String(segments)}.`);
    }
    this.segments = segments;
    this.nodeCount = segments + 1;

    const compliance = options.compliance ?? preset.compliance;
    if (!Number.isFinite(compliance) || compliance < 0) {
      throw new RangeError(`XpbdRopeSystem compliance must be finite and >= 0, got ${String(compliance)}.`);
    }
    this.compliance = compliance;

    const bendCompliance = options.bendCompliance ?? preset.bendCompliance;
    if (!Number.isFinite(bendCompliance) || bendCompliance < 0) {
      throw new RangeError(`XpbdRopeSystem bendCompliance must be finite and >= 0, got ${String(bendCompliance)}.`);
    }
    this.bendCompliance = bendCompliance;

    const radius = options.radius ?? preset.radius;
    if (!Number.isFinite(radius) || radius <= 0) {
      throw new RangeError(`XpbdRopeSystem radius must be positive and finite, got ${String(radius)}.`);
    }
    this.radius = radius;

    const breakForce = options.breakForce ?? preset.breakForce;
    if (Number.isNaN(breakForce) || breakForce <= 0) {
      throw new RangeError(`XpbdRopeSystem breakForce must be > 0 (or Infinity), got ${String(breakForce)}.`);
    }
    this.breakForce = breakForce;

    const massPerMeter = options.massPerMeter ?? preset.massPerMeter;
    if (!Number.isFinite(massPerMeter) || massPerMeter <= 0) {
      throw new RangeError(`XpbdRopeSystem massPerMeter must be positive and finite, got ${String(massPerMeter)}.`);
    }

    const radialSegments = options.radialSegments ?? 8;
    if (!Number.isFinite(radialSegments) || !Number.isInteger(radialSegments) || radialSegments < 3 || radialSegments > 64) {
      throw new RangeError(`XpbdRopeSystem radialSegments must be an integer in [3, 64], got ${String(radialSegments)}.`);
    }
    this.radialSegments = radialSegments;

    const substeps = options.substeps ?? 8;
    if (!Number.isFinite(substeps) || !Number.isInteger(substeps) || substeps < 1 || substeps > 64) {
      throw new RangeError(`XpbdRopeSystem substeps must be an integer in [1, 64], got ${String(substeps)}.`);
    }
    this.substeps = substeps;

    const iterations = options.iterations ?? 4;
    if (!Number.isFinite(iterations) || !Number.isInteger(iterations) || iterations < 1 || iterations > 64) {
      throw new RangeError(`XpbdRopeSystem iterations must be an integer in [1, 64], got ${String(iterations)}.`);
    }
    this.iterations = iterations;

    const damping = options.damping ?? preset.damping;
    if (!Number.isFinite(damping) || damping < 0 || damping > 1) {
      throw new RangeError(`XpbdRopeSystem damping must be in [0, 1], got ${String(damping)}.`);
    }
    this.damping = damping;

    const gravity = options.gravity ?? [0, -9.81, 0];
    assertFiniteVec3(gravity, "XpbdRopeSystem.gravity");
    this.gravity = [gravity[0], gravity[1], gravity[2]];

    const wind = options.wind ?? [0, 0, 0];
    assertFiniteVec3(wind, "XpbdRopeSystem.wind");
    this.wind = [wind[0], wind[1], wind[2]];

    if (options.groundY !== undefined && !Number.isFinite(options.groundY)) {
      throw new RangeError(`XpbdRopeSystem groundY must be finite.`);
    }
    this.groundY = options.groundY;

    const spanDist = Math.hypot(
      options.to[0] - options.from[0],
      options.to[1] - options.from[1],
      options.to[2] - options.from[2]
    );
    const restLength = options.restLength ?? spanDist;
    if (!Number.isFinite(restLength) || restLength <= 1e-6) {
      throw new RangeError(`XpbdRopeSystem requires positive rest length (distinct from/to or explicit restLength > 0).`);
    }
    this.restLength = restLength;
    this.segmentRestLength = restLength / segments;

    this.positions = new Float32Array(this.nodeCount * 3);
    this.prevPositions = new Float32Array(this.nodeCount * 3);
    this.velocities = new Float32Array(this.nodeCount * 3);
    this.invMasses = new Float32Array(this.nodeCount);
    this.baseInvMasses = new Float32Array(this.nodeCount);
    this.externalForces = new Float32Array(this.nodeCount * 3);
    this.segmentIntact = new Uint8Array(segments).fill(1);
    this.segmentTensions = new Float32Array(segments);
    this.segmentLambdas = new Float32Array(segments);
    this.bendLambdas = new Float32Array(Math.max(0, segments - 1));

    const segMass = massPerMeter * this.segmentRestLength;

    // When restLength > spanDist, initialize along an exact uniform-arc-length catenary curve
    // dipping along gravity so every segment begins at exact rest length with zero compression shock.
    const initPoints: [number, number, number][] = [];
    if (restLength > spanDist + 1e-4) {
      const chordX = options.to[0] - options.from[0];
      const chordY = options.to[1] - options.from[1];
      const chordZ = options.to[2] - options.from[2];
      const chordLen = Math.max(spanDist, 1e-6);
      const chX = chordX / chordLen, chY = chordY / chordLen, chZ = chordZ / chordLen;

      const gLen = Math.hypot(this.gravity[0], this.gravity[1], this.gravity[2]);
      const gX = gLen > 1e-6 ? this.gravity[0] / gLen : 0;
      const gY = gLen > 1e-6 ? this.gravity[1] / gLen : -1;
      const gZ = gLen > 1e-6 ? this.gravity[2] / gLen : 0;

      // Orthogonalize sag direction against chord so endpoints remain fixed
      const proj = gX * chX + gY * chY + gZ * chZ;
      let sX = gX - proj * chX;
      let sY = gY - proj * chY;
      let sZ = gZ - proj * chZ;
      const sLen = Math.hypot(sX, sY, sZ);
      if (sLen > 1e-5) {
        sX /= sLen; sY /= sLen; sZ /= sLen;
      } else {
        sX = Math.abs(chY) < 0.9 ? 0 : 1;
        sY = Math.abs(chY) < 0.9 ? -1 : 0;
        sZ = 0;
      }

      const samples = Math.max(64, segments * 8);
      const curveLenForSag = (amp: number): number => {
        let total = 0;
        let px = options.from[0], py = options.from[1], pz = options.from[2];
        for (let k = 1; k <= samples; k++) {
          const t = k / samples;
          const dip = 4 * amp * t * (1 - t);
          const nx = options.from[0] + chordX * t + sX * dip;
          const ny = options.from[1] + chordY * t + sY * dip;
          const nz = options.from[2] + chordZ * t + sZ * dip;
          total += Math.hypot(nx - px, ny - py, nz - pz);
          px = nx; py = ny; pz = nz;
        }
        return total;
      };

      let lo = 0;
      let hi = restLength;
      for (let it = 0; it < 28; it++) {
        const mid = 0.5 * (lo + hi);
        if (curveLenForSag(mid) < restLength) lo = mid;
        else hi = mid;
      }
      const sagAmp = 0.5 * (lo + hi);

      // Build dense arc-length table and sample uniformly
      const densePts: [number, number, number][] = [];
      const cumLen = new Float64Array(samples + 1);
      for (let k = 0; k <= samples; k++) {
        const t = k / samples;
        const dip = 4 * sagAmp * t * (1 - t);
        const pt: [number, number, number] = [
          options.from[0] + chordX * t + sX * dip,
          options.from[1] + chordY * t + sY * dip,
          options.from[2] + chordZ * t + sZ * dip
        ];
        densePts.push(pt);
        if (k > 0) {
          const prev = densePts[k - 1]!;
          cumLen[k] = cumLen[k - 1]! + Math.hypot(pt[0] - prev[0], pt[1] - prev[1], pt[2] - prev[2]);
        }
      }
      const totalCurveLen = cumLen[samples]!;
      let cursor = 0;
      for (let i = 0; i < this.nodeCount; i++) {
        const targetS = (i / segments) * totalCurveLen;
        while (cursor < samples - 1 && cumLen[cursor + 1]! < targetS) cursor++;
        const s0 = cumLen[cursor]!;
        const s1 = cumLen[cursor + 1]!;
        const alpha = s1 > s0 ? (targetS - s0) / (s1 - s0) : 0;
        const a = densePts[cursor]!;
        const b = densePts[cursor + 1]!;
        initPoints.push([
          a[0] + (b[0] - a[0]) * alpha,
          a[1] + (b[1] - a[1]) * alpha,
          a[2] + (b[2] - a[2]) * alpha
        ]);
      }
    } else {
      for (let i = 0; i < this.nodeCount; i++) {
        const t = i / segments;
        initPoints.push([
          options.from[0] + (options.to[0] - options.from[0]) * t,
          options.from[1] + (options.to[1] - options.from[1]) * t,
          options.from[2] + (options.to[2] - options.from[2]) * t
        ]);
      }
    }

    for (let i = 0; i < this.nodeCount; i++) {
      const [x, y, z] = initPoints[i]!;
      this.positions[i * 3] = x;
      this.positions[i * 3 + 1] = y;
      this.positions[i * 3 + 2] = z;
      this.prevPositions[i * 3] = x;
      this.prevPositions[i * 3 + 1] = y;
      this.prevPositions[i * 3 + 2] = z;

      const nodeMass = (i === 0 || i === segments) ? segMass * 0.5 : segMass;
      const invM = 1 / Math.max(1e-4, nodeMass);
      this.baseInvMasses[i] = invM;
      this.invMasses[i] = invM;
    }

    if (options.pinStart ?? true) this.pinNode(0);
    if (options.pinEnd ?? true) this.pinNode(segments);
  }

  get intactSegmentCount(): number {
    let n = 0;
    for (let i = 0; i < this.segments; i++) if (this.segmentIntact[i] === 1) n++;
    return n;
  }

  get isBroken(): boolean {
    return this.intactSegmentCount < this.segments;
  }

  isPinned(nodeIndex: number): boolean {
    if (nodeIndex < 0 || nodeIndex >= this.nodeCount) {
      throw new RangeError(`Rope nodeIndex ${nodeIndex} out of range [0, ${this.nodeCount - 1}].`);
    }
    return this.invMasses[nodeIndex] === 0;
  }

  pinNode(nodeIndex: number, position?: Vec3): void {
    if (nodeIndex < 0 || nodeIndex >= this.nodeCount) {
      throw new RangeError(`Rope nodeIndex ${nodeIndex} out of range [0, ${this.nodeCount - 1}].`);
    }
    this.invMasses[nodeIndex] = 0;
    this.velocities[nodeIndex * 3] = 0;
    this.velocities[nodeIndex * 3 + 1] = 0;
    this.velocities[nodeIndex * 3 + 2] = 0;
    if (position) this.setPinPosition(nodeIndex, position);
  }

  unpinNode(nodeIndex: number): void {
    if (nodeIndex < 0 || nodeIndex >= this.nodeCount) {
      throw new RangeError(`Rope nodeIndex ${nodeIndex} out of range [0, ${this.nodeCount - 1}].`);
    }
    this.invMasses[nodeIndex] = this.baseInvMasses[nodeIndex]!;
  }

  setPinPosition(nodeIndex: number, position: Vec3): void {
    if (nodeIndex < 0 || nodeIndex >= this.nodeCount) {
      throw new RangeError(`Rope nodeIndex ${nodeIndex} out of range [0, ${this.nodeCount - 1}].`);
    }
    assertFiniteVec3(position, "setPinPosition");
    this.positions[nodeIndex * 3] = position[0];
    this.positions[nodeIndex * 3 + 1] = position[1];
    this.positions[nodeIndex * 3 + 2] = position[2];
    this.prevPositions[nodeIndex * 3] = position[0];
    this.prevPositions[nodeIndex * 3 + 1] = position[1];
    this.prevPositions[nodeIndex * 3 + 2] = position[2];
  }

  getNodePosition(nodeIndex: number): [number, number, number] {
    if (nodeIndex < 0 || nodeIndex >= this.nodeCount) {
      throw new RangeError(`Rope nodeIndex ${nodeIndex} out of range [0, ${this.nodeCount - 1}].`);
    }
    return [
      this.positions[nodeIndex * 3]!,
      this.positions[nodeIndex * 3 + 1]!,
      this.positions[nodeIndex * 3 + 2]!
    ];
  }

  setExternalForce(nodeIndex: number, force: Vec3): void {
    if (nodeIndex < 0 || nodeIndex >= this.nodeCount) {
      throw new RangeError(`Rope nodeIndex ${nodeIndex} out of range [0, ${this.nodeCount - 1}].`);
    }
    assertFiniteVec3(force, "setExternalForce");
    this.externalForces[nodeIndex * 3] = force[0];
    this.externalForces[nodeIndex * 3 + 1] = force[1];
    this.externalForces[nodeIndex * 3 + 2] = force[2];
  }

  setWind(wind: Vec3): void {
    assertFiniteVec3(wind, "setWind");
    this.wind[0] = wind[0];
    this.wind[1] = wind[1];
    this.wind[2] = wind[2];
  }

  addSphereCollider(center: Vec3, radius: number): void {
    assertFiniteVec3(center, "addSphereCollider.center");
    if (!Number.isFinite(radius) || radius <= 0) {
      throw new RangeError(`Sphere collider radius must be positive and finite.`);
    }
    this.colliders.push({ center: [center[0], center[1], center[2]], radius });
  }

  clearColliders(): void {
    this.colliders.length = 0;
  }

  /** Advance the framerate-independent XPBD rope solver by `dt` seconds. */
  step(dt: number): XpbdRopeStepStats {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`XpbdRopeSystem.step(dt) requires finite dt >= 0, got ${String(dt)}.`);
    }
    if (dt === 0) {
      return this.computeStats(0, 0);
    }

    const clampedDt = Math.min(dt, 0.05);
    const h = clampedDt / this.substeps;
    const invH = 1 / h;
    const invH2 = invH * invH;
    const alphaDist = this.compliance * invH2;
    const alphaBend = this.bendCompliance * invH2;
    const damp = Math.pow(this.damping, 1 / this.substeps);
    const L0 = this.segmentRestLength;
    const bendRest = L0 * 2.0;

    let maxTension = 0;
    let brokeThisStep = 0;

    for (let sub = 0; sub < this.substeps; sub++) {
      this.elapsed += h;
      this.segmentLambdas.fill(0);
      this.bendLambdas.fill(0);

      // 1. Predict unconstrained positions
      for (let i = 0; i < this.nodeCount; i++) {
        const w = this.invMasses[i]!;
        const idx = i * 3;
        this.prevPositions[idx] = this.positions[idx]!;
        this.prevPositions[idx + 1] = this.positions[idx + 1]!;
        this.prevPositions[idx + 2] = this.positions[idx + 2]!;
        if (w === 0) continue;

        const ax = this.gravity[0] + this.wind[0] + this.externalForces[idx]! * w;
        const ay = this.gravity[1] + this.wind[1] + this.externalForces[idx + 1]! * w;
        const az = this.gravity[2] + this.wind[2] + this.externalForces[idx + 2]! * w;

        this.velocities[idx] = (this.velocities[idx]! + ax * h) * damp;
        this.velocities[idx + 1] = (this.velocities[idx + 1]! + ay * h) * damp;
        this.velocities[idx + 2] = (this.velocities[idx + 2]! + az * h) * damp;

        this.positions[idx] = this.positions[idx]! + this.velocities[idx]! * h;
        this.positions[idx + 1] = this.positions[idx + 1]! + this.velocities[idx + 1]! * h;
        this.positions[idx + 2] = this.positions[idx + 2]! + this.velocities[idx + 2]! * h;
      }

      // 2. XPBD Gauss-Seidel distance + bending constraint projection
      for (let iter = 0; iter < this.iterations; iter++) {
        // Alternate sweep order each iteration for symmetric convergence
        const forward = (iter & 1) === 0;
        for (let stepIdx = 0; stepIdx < this.segments; stepIdx++) {
          const e = forward ? stepIdx : this.segments - 1 - stepIdx;
          if (this.segmentIntact[e] === 0) continue;

          const iA = e;
          const iB = e + 1;
          const wA = this.invMasses[iA]!;
          const wB = this.invMasses[iB]!;
          const wSum = wA + wB;
          if (wSum === 0) continue;

          const ax = this.positions[iA * 3]!, ay = this.positions[iA * 3 + 1]!, az = this.positions[iA * 3 + 2]!;
          const bx = this.positions[iB * 3]!, by = this.positions[iB * 3 + 1]!, bz = this.positions[iB * 3 + 2]!;
          const dx = bx - ax, dy = by - ay, dz = bz - az;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 1e-9) continue;

          const C = dist - L0;
          const deltaLambda = (-C - alphaDist * this.segmentLambdas[e]!) / (wSum + alphaDist);
          this.segmentLambdas[e] = this.segmentLambdas[e]! + deltaLambda;

          const invDist = 1 / dist;
          const nx = dx * invDist, ny = dy * invDist, nz = dz * invDist;
          if (wA > 0) {
            const cA = -wA * deltaLambda;
            this.positions[iA * 3] = ax + cA * nx;
            this.positions[iA * 3 + 1] = ay + cA * ny;
            this.positions[iA * 3 + 2] = az + cA * nz;
          }
          if (wB > 0) {
            const cB = wB * deltaLambda;
            this.positions[iB * 3] = bx + cB * nx;
            this.positions[iB * 3 + 1] = by + cB * ny;
            this.positions[iB * 3 + 2] = bz + cB * nz;
          }
        }

        // Bending compliance across intact consecutive segment pairs (i-1, i, i+1)
        if (this.bendCompliance < 1e3) {
          for (let bIdx = 0; bIdx < this.segments - 1; bIdx++) {
            if (this.segmentIntact[bIdx] === 0 || this.segmentIntact[bIdx + 1] === 0) continue;
            const iA = bIdx;
            const iC = bIdx + 2;
            const wA = this.invMasses[iA]!;
            const wC = this.invMasses[iC]!;
            const wSum = wA + wC;
            if (wSum === 0) continue;

            const ax = this.positions[iA * 3]!, ay = this.positions[iA * 3 + 1]!, az = this.positions[iA * 3 + 2]!;
            const cx = this.positions[iC * 3]!, cy = this.positions[iC * 3 + 1]!, cz = this.positions[iC * 3 + 2]!;
            const dx = cx - ax, dy = cy - ay, dz = cz - az;
            const dist = Math.hypot(dx, dy, dz);
            if (dist < 1e-9 || dist >= bendRest) continue; // Only resist bending folds

            const C = dist - bendRest;
            const deltaLambda = (-C - alphaBend * this.bendLambdas[bIdx]!) / (wSum + alphaBend);
            this.bendLambdas[bIdx] = this.bendLambdas[bIdx]! + deltaLambda;

            const invDist = 1 / dist;
            const nx = dx * invDist, ny = dy * invDist, nz = dz * invDist;
            if (wA > 0) {
              const cA = -wA * deltaLambda;
              this.positions[iA * 3] = ax + cA * nx;
              this.positions[iA * 3 + 1] = ay + cA * ny;
              this.positions[iA * 3 + 2] = az + cA * nz;
            }
            if (wC > 0) {
              const cC = wC * deltaLambda;
              this.positions[iC * 3] = cx + cC * nx;
              this.positions[iC * 3 + 1] = cy + cC * ny;
              this.positions[iC * 3 + 2] = cz + cC * nz;
            }
          }
        }

        // Floor & sphere collider projection
        for (let i = 0; i < this.nodeCount; i++) {
          if (this.invMasses[i] === 0) continue;
          const idx = i * 3;
          if (this.groundY !== undefined) {
            const minY = this.groundY + this.radius;
            if (this.positions[idx + 1]! < minY) {
              this.positions[idx + 1] = minY;
            }
          }
          for (let c = 0; c < this.colliders.length; c++) {
            const col = this.colliders[c]!;
            const dx = this.positions[idx]! - col.center[0];
            const dy = this.positions[idx + 1]! - col.center[1];
            const dz = this.positions[idx + 2]! - col.center[2];
            const minDist = col.radius + this.radius;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < minDist * minDist) {
              const d = Math.sqrt(d2);
              const invD = d > 1e-8 ? 1 / d : 0;
              this.positions[idx] = col.center[0] + (d > 1e-8 ? dx * invD * minDist : 0);
              this.positions[idx + 1] = col.center[1] + (d > 1e-8 ? dy * invD * minDist : minDist);
              this.positions[idx + 2] = col.center[2] + (d > 1e-8 ? dz * invD * minDist : 0);
            }
          }
        }
      }

      // 3. Derive velocities from XPBD position updates
      for (let i = 0; i < this.nodeCount; i++) {
        if (this.invMasses[i] === 0) continue;
        const idx = i * 3;
        this.velocities[idx] = (this.positions[idx]! - this.prevPositions[idx]!) * invH;
        this.velocities[idx + 1] = (this.positions[idx + 1]! - this.prevPositions[idx + 1]!) * invH;
        this.velocities[idx + 2] = (this.positions[idx + 2]! - this.prevPositions[idx + 2]!) * invH;
      }

      // 4. Physical tension evaluation (`F = -lambda / h^2`) & `breakForce` snapping
      for (let e = 0; e < this.segments; e++) {
        if (this.segmentIntact[e] === 0) {
          this.segmentTensions[e] = 0;
          continue;
        }
        const iA = e;
        const iB = e + 1;
        let tension: number;
        if (this.invMasses[iA] === 0 && this.invMasses[iB] === 0) {
          const dist = Math.hypot(
            this.positions[iB * 3]! - this.positions[iA * 3]!,
            this.positions[iB * 3 + 1]! - this.positions[iA * 3 + 1]!,
            this.positions[iB * 3 + 2]! - this.positions[iA * 3 + 2]!
          );
          tension = dist > L0 ? (dist - L0) / Math.max(this.compliance, 1e-6) : 0;
        } else {
          // Negative Lagrange multiplier corresponds to tensile restoring force (C > 0)
          tension = this.segmentLambdas[e]! < 0 ? (-this.segmentLambdas[e]!) * invH2 : 0;
        }
        this.segmentTensions[e] = tension;
        if (tension > maxTension) maxTension = tension;

        if (Number.isFinite(this.breakForce) && tension > this.breakForce) {
          this.segmentIntact[e] = 0;
          brokeThisStep++;
          this.breakEvents.push({
            segmentIndex: e,
            time: this.elapsed,
            position: [
              (this.positions[iA * 3]! + this.positions[iB * 3]!) * 0.5,
              (this.positions[iA * 3 + 1]! + this.positions[iB * 3 + 1]!) * 0.5,
              (this.positions[iA * 3 + 2]! + this.positions[iB * 3 + 2]!) * 0.5
            ],
            tension,
            breakForce: this.breakForce
          });
        }
      }
    }

    this.stepCount++;
    return this.computeStats(maxTension, brokeThisStep);
  }

  private computeStats(maxTension: number, brokeThisStep: number): XpbdRopeStepStats {
    let intactSegments = 0;
    let totalLength = 0;
    let maxStretchRatio = 1.0;
    for (let e = 0; e < this.segments; e++) {
      if (this.segmentIntact[e] === 0) continue;
      intactSegments++;
      const a = e * 3;
      const b = (e + 1) * 3;
      const dist = Math.hypot(
        this.positions[b]! - this.positions[a]!,
        this.positions[b + 1]! - this.positions[a + 1]!,
        this.positions[b + 2]! - this.positions[a + 2]!
      );
      totalLength += dist;
      const ratio = dist / this.segmentRestLength;
      if (ratio > maxStretchRatio) maxStretchRatio = ratio;
    }
    return {
      step: this.stepCount,
      time: this.elapsed,
      intactSegments,
      brokenSegments: this.segments - intactSegments,
      maxTension,
      totalLength,
      maxStretchRatio,
      brokeThisStep
    };
  }

  /**
   * Emit render-ready CCW outward-wound tube geometry skinned with twist-free
   * parallel-transport Bishop frames. Automatically emits independent capped
   * sub-tubes across any snapped segments.
   */
  buildTubeGeometry(radialSegmentsOverride?: number): XpbdRopeTubeGeometry {
    const sides = radialSegmentsOverride ?? this.radialSegments;
    if (!Number.isFinite(sides) || !Number.isInteger(sides) || sides < 3 || sides > 64) {
      throw new RangeError(`buildTubeGeometry radialSegments must be an integer in [3, 64], got ${String(sides)}.`);
    }

    // Partition rope into contiguous intact sub-chains
    const chains: [number, number][] = [];
    let start = 0;
    while (start < this.segments) {
      if (this.segmentIntact[start] === 0) {
        start++;
        continue;
      }
      let end = start + 1;
      while (end < this.segments && this.segmentIntact[end] === 1) {
        end++;
      }
      chains.push([start, end]);
      start = end + 1;
    }

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const allFrames: BishopFrame[] = [];
    const r = this.radius;
    const invCirc = 1 / (2 * Math.PI * r);

    const ringCols = sides + 1; // Seam vertex duplicated for clean UV wrap [0..1]

    for (let c = 0; c < chains.length; c++) {
      const [sIdx, eIdx] = chains[c]!;
      const pts: [number, number, number][] = [];
      for (let i = sIdx; i <= eIdx; i++) {
        pts.push([this.positions[i * 3]!, this.positions[i * 3 + 1]!, this.positions[i * 3 + 2]!]);
      }
      const frames = computeParallelTransportFrames(pts);
      for (let f = 0; f < frames.length; f++) allFrames.push(frames[f]!);

      const baseVert = positions.length / 3;
      let arcLen = 0;

      for (let i = 0; i < pts.length; i++) {
        const p = pts[i]!;
        if (i > 0) {
          const prev = pts[i - 1]!;
          arcLen += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
        }
        const frame = frames[i]!;
        const N = frame.normal;
        const B = frame.binormal;
        const vCoord = arcLen * invCirc;

        for (let s = 0; s < ringCols; s++) {
          const uCoord = s / sides;
          const phi = uCoord * Math.PI * 2;
          const cosP = Math.cos(phi);
          const sinP = Math.sin(phi);
          const nx = cosP * N[0] + sinP * B[0];
          const ny = cosP * N[1] + sinP * B[1];
          const nz = cosP * N[2] + sinP * B[2];
          positions.push(p[0] + r * nx, p[1] + r * ny, p[2] + r * nz);
          normals.push(nx, ny, nz);
          uvs.push(uCoord, vCoord);
        }
      }

      // Connect adjacent rings with CCW outward-facing quads (`(p01 - p00) x (p10 - p00) = +N`)
      for (let i = 0; i < pts.length - 1; i++) {
        const row0 = baseVert + i * ringCols;
        const row1 = baseVert + (i + 1) * ringCols;
        for (let s = 0; s < sides; s++) {
          const a = row0 + s;
          const b = row0 + s + 1;
          const c0 = row1 + s;
          const d = row1 + s + 1;
          indices.push(a, b, c0, b, d, c0);
        }
      }

      // Start cap (normal `-T_0`)
      const startPt = pts[0]!;
      const t0 = frames[0]!.tangent;
      const n0 = frames[0]!.normal;
      const b0 = frames[0]!.binormal;
      const startCapCenter = positions.length / 3;
      positions.push(startPt[0], startPt[1], startPt[2]);
      normals.push(-t0[0], -t0[1], -t0[2]);
      uvs.push(0.5, 0.5);
      for (let s = 0; s < sides; s++) {
        const phi = (s / sides) * Math.PI * 2;
        const cosP = Math.cos(phi), sinP = Math.sin(phi);
        positions.push(
          startPt[0] + r * (cosP * n0[0] + sinP * b0[0]),
          startPt[1] + r * (cosP * n0[1] + sinP * b0[1]),
          startPt[2] + r * (cosP * n0[2] + sinP * b0[2])
        );
        normals.push(-t0[0], -t0[1], -t0[2]);
        uvs.push(0.5 + 0.5 * cosP, 0.5 + 0.5 * sinP);
      }
      for (let s = 0; s < sides; s++) {
        const curr = startCapCenter + 1 + s;
        const next = startCapCenter + 1 + ((s + 1) % sides);
        indices.push(startCapCenter, next, curr);
      }

      // End cap (normal `+T_last`)
      const lastIdx = pts.length - 1;
      const endPt = pts[lastIdx]!;
      const t1 = frames[lastIdx]!.tangent;
      const n1 = frames[lastIdx]!.normal;
      const b1 = frames[lastIdx]!.binormal;
      const endCapCenter = positions.length / 3;
      positions.push(endPt[0], endPt[1], endPt[2]);
      normals.push(t1[0], t1[1], t1[2]);
      uvs.push(0.5, 0.5);
      for (let s = 0; s < sides; s++) {
        const phi = (s / sides) * Math.PI * 2;
        const cosP = Math.cos(phi), sinP = Math.sin(phi);
        positions.push(
          endPt[0] + r * (cosP * n1[0] + sinP * b1[0]),
          endPt[1] + r * (cosP * n1[1] + sinP * b1[1]),
          endPt[2] + r * (cosP * n1[2] + sinP * b1[2])
        );
        normals.push(t1[0], t1[1], t1[2]);
        uvs.push(0.5 + 0.5 * cosP, 0.5 + 0.5 * sinP);
      }
      for (let s = 0; s < sides; s++) {
        const curr = endCapCenter + 1 + s;
        const next = endCapCenter + 1 + ((s + 1) % sides);
        indices.push(endCapCenter, curr, next);
      }
    }

    return {
      positions: Float32Array.from(positions),
      normals: Float32Array.from(normals),
      uvs: Float32Array.from(uvs),
      indices: Uint32Array.from(indices),
      vertexCount: positions.length / 3,
      triangleCount: indices.length / 3,
      chainCount: chains.length,
      frames: allFrames
    };
  }
}

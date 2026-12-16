/**
 * Aura3D 6.3.0 — GPU Cloth Simulation, 3D Blade Slash Ribbons, Depth-Soft Particles & Elemental Spell VFX.
 *
 * Adapted from MIT-licensed open-source systems into native dual WebGPU (WGSL) + WebGL2 (GLSL 300 es)
 * with zero per-frame allocations in hot loops and 0 B minimal WebGL2 cube startup impact:
 *  - `ClothSimulation`: adapted from `bandinopla/three-simplecloth` (MIT License)
 *  - `BladeSlashRibbon` + dual shaders: adapted from `sparklecatta-lang/XSXB-Slash` (MIT License)
 *  - `DepthSoftVfxShaders` + elemental spell shaders: adapted from `majidmanzarpour/threejs-game-skills`
 *    (MIT License) and `patch/elements` / `IanCadle/ultra-elements` (MIT License)
 */

export type Vec3Tuple = readonly [number, number, number];

/* ========================================================================= */
/* 1. ClothSimulation — Deterministic Verlet / XPBD Cloth Grid Solver        */
/* ========================================================================= */

export type ClothPreset = "net" | "cape" | "flag" | "sail";

export const CLOTH_PRESET_NAMES: readonly ClothPreset[] = ["net", "cape", "flag", "sail"] as const;

export type ClothPinMode = "top" | "left" | "corners" | "ring" | "custom";

export interface ClothSphereCollider {
  readonly kind: "sphere";
  readonly center: Vec3Tuple;
  readonly radius: number;
  readonly friction?: number;
}

export interface ClothCapsuleCollider {
  readonly kind: "capsule";
  readonly start: Vec3Tuple;
  readonly end: Vec3Tuple;
  readonly radius: number;
  readonly friction?: number;
}

export type ClothCollider = ClothSphereCollider | ClothCapsuleCollider;

export interface ClothPresetConfig {
  readonly width: number;
  readonly height: number;
  readonly segmentsX: number;
  readonly segmentsY: number;
  readonly pinMode: ClothPinMode;
  readonly gravity: Vec3Tuple;
  readonly wind: Vec3Tuple;
  readonly gustStrength: number;
  readonly gustFrequency: number;
  readonly drag: number;
  readonly damping: number;
  readonly structuralCompliance: number;
  readonly shearCompliance: number;
  readonly bendCompliance: number;
  readonly iterations: number;
  readonly substeps: number;
  readonly defaultColor: string;
}

export const CLOTH_PRESETS: Readonly<Record<ClothPreset, ClothPresetConfig>> = Object.freeze({
  net: Object.freeze({
    width: 3.2,
    height: 1.1,
    segmentsX: 16,
    segmentsY: 8,
    pinMode: "top",
    gravity: [0, -9.81, 0] as const,
    wind: [0.35, 0, 0.2] as const,
    gustStrength: 0.18,
    gustFrequency: 1.8,
    drag: 0.45,
    damping: 0.985,
    structuralCompliance: 0.00008,
    shearCompliance: 0.00025,
    bendCompliance: 0.002,
    iterations: 8,
    substeps: 2,
    defaultColor: "#eef2f6"
  }),
  cape: Object.freeze({
    width: 1.15,
    height: 1.75,
    segmentsX: 12,
    segmentsY: 16,
    pinMode: "top",
    gravity: [0, -9.81, 0] as const,
    wind: [0.6, -0.2, -3.2] as const,
    gustStrength: 0.35,
    gustFrequency: 2.3,
    drag: 0.72,
    damping: 0.988,
    structuralCompliance: 0.00015,
    shearCompliance: 0.0008,
    bendCompliance: 0.008,
    iterations: 6,
    substeps: 2,
    defaultColor: "#b81d38"
  }),
  flag: Object.freeze({
    width: 2.4,
    height: 1.4,
    segmentsX: 18,
    segmentsY: 10,
    pinMode: "left",
    gravity: [0, -6.4, 0] as const,
    wind: [9.5, 0.4, 1.8] as const,
    gustStrength: 0.55,
    gustFrequency: 3.4,
    drag: 0.95,
    damping: 0.986,
    structuralCompliance: 0.00012,
    shearCompliance: 0.0006,
    bendCompliance: 0.006,
    iterations: 7,
    substeps: 2,
    defaultColor: "#1d6fe8"
  }),
  sail: Object.freeze({
    width: 3.0,
    height: 3.6,
    segmentsX: 14,
    segmentsY: 16,
    pinMode: "corners",
    gravity: [0, -3.2, 0] as const,
    wind: [0.4, 0.2, 7.2] as const,
    gustStrength: 0.28,
    gustFrequency: 1.6,
    drag: 0.85,
    damping: 0.988,
    structuralCompliance: 0.00006,
    shearCompliance: 0.00025,
    bendCompliance: 0.003,
    iterations: 8,
    substeps: 2,
    defaultColor: "#f5efe0"
  })
});

export interface ClothSimulationOptions {
  readonly preset?: ClothPreset;
  readonly width?: number;
  readonly height?: number;
  readonly segmentsX?: number;
  readonly segmentsY?: number;
  readonly pinMode?: ClothPinMode;
  readonly pinnedIndices?: readonly number[];
  readonly gravity?: Vec3Tuple;
  readonly wind?: Vec3Tuple;
  readonly gustStrength?: number;
  readonly gustFrequency?: number;
  readonly drag?: number;
  readonly damping?: number;
  readonly structuralCompliance?: number;
  readonly shearCompliance?: number;
  readonly bendCompliance?: number;
  readonly iterations?: number;
  readonly substeps?: number;
  readonly ringRadius?: number;
  readonly colliders?: readonly ClothCollider[];
}

export interface ClothGeometryData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * Deterministic Verlet / XPBD cloth grid solver supporting pinned edges/rings,
 * multi-harmonic wind gusts, gravity, sphere/capsule body colliders, and smooth normal recomputation.
 * Zero heap allocations inside `step(dt)`.
 */
export class ClothSimulation {
  readonly preset: ClothPreset;
  readonly width: number;
  readonly height: number;
  readonly segmentsX: number;
  readonly segmentsY: number;
  readonly cols: number;
  readonly rows: number;
  readonly vertexCount: number;
  readonly pinMode: ClothPinMode;

  readonly positions: Float32Array;
  readonly previousPositions: Float32Array;
  readonly restPositions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly invMass: Float32Array;

  private readonly constraintA: Uint32Array;
  private readonly constraintB: Uint32Array;
  private readonly constraintRest: Float32Array;
  private readonly constraintCompliance: Float32Array;
  private readonly constraintLambda: Float32Array;
  readonly constraintCount: number;

  private readonly windForces: Float32Array;
  private readonly gravity: [number, number, number];
  private readonly wind: [number, number, number];
  private readonly gustStrength: number;
  private readonly gustFrequency: number;
  private readonly drag: number;
  private readonly damping: number;
  private readonly iterations: number;
  private readonly substeps: number;
  private colliders: readonly ClothCollider[];
  private elapsed = 0;

  constructor(options: ClothSimulationOptions = {}) {
    const presetName: ClothPreset = options.preset ?? "flag";
    const presetCfg = CLOTH_PRESETS[presetName];
    if (!presetCfg) {
      throw new RangeError(`Unsupported cloth preset "${String(presetName)}"; expected one of ${CLOTH_PRESET_NAMES.join(", ")}.`);
    }

    this.preset = presetName;
    this.width = options.width ?? presetCfg.width;
    this.height = options.height ?? presetCfg.height;
    this.segmentsX = Math.max(2, Math.floor(options.segmentsX ?? presetCfg.segmentsX));
    this.segmentsY = Math.max(2, Math.floor(options.segmentsY ?? presetCfg.segmentsY));
    if (!Number.isFinite(this.width) || this.width <= 0) throw new RangeError("Cloth width must be positive and finite.");
    if (!Number.isFinite(this.height) || this.height <= 0) throw new RangeError("Cloth height must be positive and finite.");

    this.cols = this.segmentsX + 1;
    this.rows = this.segmentsY + 1;
    this.vertexCount = this.cols * this.rows;
    this.pinMode = options.pinMode ?? presetCfg.pinMode;

    this.gravity = [...(options.gravity ?? presetCfg.gravity)] as [number, number, number];
    this.wind = [...(options.wind ?? presetCfg.wind)] as [number, number, number];
    this.gustStrength = Math.max(0, options.gustStrength ?? presetCfg.gustStrength);
    this.gustFrequency = Math.max(0, options.gustFrequency ?? presetCfg.gustFrequency);
    this.drag = clamp(options.drag ?? presetCfg.drag, 0, 4);
    this.damping = clamp(options.damping ?? presetCfg.damping, 0.8, 0.9995);
    this.iterations = Math.max(1, Math.floor(options.iterations ?? presetCfg.iterations));
    this.substeps = Math.max(1, Math.floor(options.substeps ?? presetCfg.substeps));
    this.colliders = options.colliders ? [...options.colliders] : [];

    this.positions = new Float32Array(this.vertexCount * 3);
    this.previousPositions = new Float32Array(this.vertexCount * 3);
    this.restPositions = new Float32Array(this.vertexCount * 3);
    this.normals = new Float32Array(this.vertexCount * 3);
    this.uvs = new Float32Array(this.vertexCount * 2);
    this.invMass = new Float32Array(this.vertexCount);
    this.windForces = new Float32Array(this.vertexCount * 3);

    const ringRadius = options.ringRadius ?? this.width / (Math.PI * 2);
    const isRing = this.pinMode === "ring";

    // Build initial rest vertex grid (top row y = height/2 down to bottom row y = -height/2)
    for (let r = 0; r < this.rows; r++) {
      const v = r / this.segmentsY;
      const y = (0.5 - v) * this.height;
      for (let c = 0; c < this.cols; c++) {
        const u = c / this.segmentsX;
        const idx = r * this.cols + c;
        let x: number;
        let z: number;
        if (isRing) {
          const angle = u * Math.PI * 2;
          const taper = 1 - v * 0.28;
          x = Math.cos(angle) * ringRadius * taper;
          z = Math.sin(angle) * ringRadius * taper;
        } else {
          x = (u - 0.5) * this.width;
          z = 0;
        }
        this.restPositions[idx * 3] = x;
        this.restPositions[idx * 3 + 1] = y;
        this.restPositions[idx * 3 + 2] = z;
        this.uvs[idx * 2] = u;
        this.uvs[idx * 2 + 1] = 1 - v;
        this.invMass[idx] = 1;
      }
    }

    this.positions.set(this.restPositions);
    this.previousPositions.set(this.restPositions);

    // Apply pin configuration
    if (options.pinnedIndices && options.pinnedIndices.length > 0) {
      for (const pIdx of options.pinnedIndices) {
        if (pIdx >= 0 && pIdx < this.vertexCount) this.invMass[pIdx] = 0;
      }
    } else if (this.pinMode === "top" || this.pinMode === "ring") {
      for (let c = 0; c < this.cols; c++) this.invMass[c] = 0;
    } else if (this.pinMode === "left") {
      for (let r = 0; r < this.rows; r++) this.invMass[r * this.cols] = 0;
    } else if (this.pinMode === "corners") {
      this.invMass[0] = 0;
      this.invMass[this.cols - 1] = 0;
      this.invMass[(this.rows - 1) * this.cols] = 0;
      this.invMass[this.rows * this.cols - 1] = 0;
    }

    // Build triangle indices (CCW front-facing)
    const triCount = this.segmentsX * this.segmentsY * 2;
    this.indices = new Uint32Array(triCount * 3);
    let ptr = 0;
    for (let r = 0; r < this.segmentsY; r++) {
      for (let c = 0; c < this.segmentsX; c++) {
        const a = r * this.cols + c;
        const b = a + 1;
        const d = (r + 1) * this.cols + c;
        const e = d + 1;
        this.indices[ptr++] = a;
        this.indices[ptr++] = d;
        this.indices[ptr++] = b;
        this.indices[ptr++] = b;
        this.indices[ptr++] = d;
        this.indices[ptr++] = e;
      }
    }

    // Assemble structural, shear, and bend XPBD distance constraints into flat typed arrays
    const cA: number[] = [];
    const cB: number[] = [];
    const cRest: number[] = [];
    const cComp: number[] = [];

    const structComp = options.structuralCompliance ?? presetCfg.structuralCompliance;
    const shearComp = options.shearCompliance ?? presetCfg.shearCompliance;
    const bendComp = options.bendCompliance ?? presetCfg.bendCompliance;

    const pushConstraint = (i: number, j: number, compliance: number): void => {
      if (this.invMass[i] === 0 && this.invMass[j] === 0) return;
      const dx = this.restPositions[j * 3]! - this.restPositions[i * 3]!;
      const dy = this.restPositions[j * 3 + 1]! - this.restPositions[i * 3 + 1]!;
      const dz = this.restPositions[j * 3 + 2]! - this.restPositions[i * 3 + 2]!;
      const rest = Math.hypot(dx, dy, dz);
      if (rest < 1e-6) return;
      cA.push(i);
      cB.push(j);
      cRest.push(rest);
      cComp.push(Math.max(0, compliance));
    };

    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const i = r * this.cols + c;
        // Structural
        if (c + 1 < this.cols) pushConstraint(i, i + 1, structComp);
        if (r + 1 < this.rows) pushConstraint(i, i + this.cols, structComp);
        // Seam closure for ring nets
        if (isRing && c === this.cols - 1) pushConstraint(i, r * this.cols, structComp);
        // Shear
        if (c + 1 < this.cols && r + 1 < this.rows) {
          pushConstraint(i, i + this.cols + 1, shearComp);
          pushConstraint(i + 1, i + this.cols, shearComp);
        }
        // Bend (skip-2)
        if (c + 2 < this.cols) pushConstraint(i, i + 2, bendComp);
        if (r + 2 < this.rows) pushConstraint(i, i + this.cols * 2, bendComp);
      }
    }

    this.constraintCount = cA.length;
    this.constraintA = Uint32Array.from(cA);
    this.constraintB = Uint32Array.from(cB);
    this.constraintRest = Float32Array.from(cRest);
    this.constraintCompliance = Float32Array.from(cComp);
    this.constraintLambda = new Float32Array(this.constraintCount);

    this.recomputeNormals();
  }

  get time(): number {
    return this.elapsed;
  }

  isPinned(vertexIndex: number): boolean {
    return vertexIndex >= 0 && vertexIndex < this.vertexCount && this.invMass[vertexIndex] === 0;
  }

  pinVertex(vertexIndex: number): void {
    if (vertexIndex >= 0 && vertexIndex < this.vertexCount) {
      this.invMass[vertexIndex] = 0;
      const o = vertexIndex * 3;
      this.previousPositions[o] = this.positions[o]!;
      this.previousPositions[o + 1] = this.positions[o + 1]!;
      this.previousPositions[o + 2] = this.positions[o + 2]!;
    }
  }

  unpinVertex(vertexIndex: number, mass = 1): void {
    if (vertexIndex >= 0 && vertexIndex < this.vertexCount) {
      this.invMass[vertexIndex] = mass > 0 && Number.isFinite(mass) ? 1 / mass : 1;
    }
  }

  setPinPosition(vertexIndex: number, x: number, y: number, z: number): void {
    if (vertexIndex < 0 || vertexIndex >= this.vertexCount) return;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    const o = vertexIndex * 3;
    this.positions[o] = x;
    this.positions[o + 1] = y;
    this.positions[o + 2] = z;
    this.previousPositions[o] = x;
    this.previousPositions[o + 1] = y;
    this.previousPositions[o + 2] = z;
    this.invMass[vertexIndex] = 0;
  }

  setWind(wx: number, wy: number, wz: number): void {
    if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return;
    this.wind[0] = wx;
    this.wind[1] = wy;
    this.wind[2] = wz;
  }

  setColliders(colliders: readonly ClothCollider[]): void {
    this.colliders = [...colliders];
  }

  applyImpulse(vertexIndex: number, ix: number, iy: number, iz: number): void {
    if (vertexIndex < 0 || vertexIndex >= this.vertexCount || this.invMass[vertexIndex] === 0) return;
    const o = vertexIndex * 3;
    const w = this.invMass[vertexIndex]!;
    this.previousPositions[o] = this.previousPositions[o]! - ix * w;
    this.previousPositions[o + 1] = this.previousPositions[o + 1]! - iy * w;
    this.previousPositions[o + 2] = this.previousPositions[o + 2]! - iz * w;
  }

  applySphereImpulse(center: Vec3Tuple, radius: number, impulse: Vec3Tuple): void {
    if (!Number.isFinite(radius) || radius <= 0) return;
    const r2 = radius * radius;
    const pos = this.positions;
    const prev = this.previousPositions;
    const invM = this.invMass;
    for (let i = 0; i < this.vertexCount; i++) {
      const w = invM[i]!;
      if (w === 0) continue;
      const o = i * 3;
      const dx = pos[o]! - center[0];
      const dy = pos[o + 1]! - center[1];
      const dz = pos[o + 2]! - center[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      const falloff = (1 - Math.sqrt(d2) / radius) * w;
      prev[o] = prev[o]! - impulse[0] * falloff;
      prev[o + 1] = prev[o + 1]! - impulse[1] * falloff;
      prev[o + 2] = prev[o + 2]! - impulse[2] * falloff;
    }
  }

  reset(): void {
    this.positions.set(this.restPositions);
    this.previousPositions.set(this.restPositions);
    this.constraintLambda.fill(0);
    this.elapsed = 0;
    this.recomputeNormals();
  }

  /** Advance cloth simulation by `dt` seconds (clamped & substepped for unconditional stability). */
  step(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const clampedDt = Math.min(dt, 0.05);
    const subDt = clampedDt / this.substeps;
    const subDt2 = subDt * subDt;
    const invSubDt2 = 1 / Math.max(subDt2, 1e-10);

    const pos = this.positions;
    const prev = this.previousPositions;
    const invM = this.invMass;
    const wForces = this.windForces;
    const gx = this.gravity[0];
    const gy = this.gravity[1];
    const gz = this.gravity[2];
    const baseWx = this.wind[0];
    const baseWy = this.wind[1];
    const baseWz = this.wind[2];
    const damp = Math.pow(this.damping, 1 / this.substeps);

    for (let s = 0; s < this.substeps; s++) {
      this.elapsed += subDt;
      const t = this.elapsed;

      // 1. Compute aerodynamic wind forces per triangle (zero allocations)
      wForces.fill(0);
      if (this.drag > 0 && (baseWx !== 0 || baseWy !== 0 || baseWz !== 0)) {
        const idx = this.indices;
        const triIndices = idx.length;
        const gustFreq = this.gustFrequency;
        const gustAmp = this.gustStrength;
        const dragCoeff = this.drag * 0.33333334;

        for (let k = 0; k < triIndices; k += 3) {
          const ia = idx[k]! * 3;
          const ib = idx[k + 1]! * 3;
          const ic = idx[k + 2]! * 3;

          const ax = pos[ia]!, ay = pos[ia + 1]!, az = pos[ia + 2]!;
          const bx = pos[ib]!, by = pos[ib + 1]!, bz = pos[ib + 2]!;
          const cx = pos[ic]!, cy = pos[ic + 1]!, cz = pos[ic + 2]!;

          const abx = bx - ax, aby = by - ay, abz = bz - az;
          const acx = cx - ax, acy = cy - ay, acz = cz - az;
          let nx = aby * acz - abz * acy;
          let ny = abz * acx - abx * acz;
          let nz = abx * acy - aby * acx;
          const area2 = Math.hypot(nx, ny, nz);
          if (area2 < 1e-8) continue;
          const invA = 1 / area2;
          nx *= invA;
          ny *= invA;
          nz *= invA;

          const mx = (ax + bx + cx) * 0.33333334;
          const my = (ay + by + cy) * 0.33333334;
          const mz = (az + bz + cz) * 0.33333334;
          const gust =
            1 +
            gustAmp *
              (0.6 * Math.sin(t * gustFreq + mx * 1.45 - my * 0.85) +
                0.4 * Math.sin(t * gustFreq * 2.13 + mz * 1.7 + mx * 0.9));

          const wx = baseWx * gust;
          const wy = baseWy * gust;
          const wz = baseWz * gust;

          // Combine direct wind drag + normal-projected pressure so flat cloth initially catches wind smoothly
          const ndotw = nx * wx + ny * wy + nz * wz;
          const normalScale = (ndotw * 0.65 + Math.sign(ndotw || 1) * Math.hypot(wx, wy, wz) * 0.08) * dragCoeff;
          const fx = (nx * normalScale + wx * dragCoeff * 0.35);
          const fy = (ny * normalScale + wy * dragCoeff * 0.35);
          const fz = (nz * normalScale + wz * dragCoeff * 0.35);

          wForces[ia] = wForces[ia]! + fx;
          wForces[ia + 1] = wForces[ia + 1]! + fy;
          wForces[ia + 2] = wForces[ia + 2]! + fz;
          wForces[ib] = wForces[ib]! + fx;
          wForces[ib + 1] = wForces[ib + 1]! + fy;
          wForces[ib + 2] = wForces[ib + 2]! + fz;
          wForces[ic] = wForces[ic]! + fx;
          wForces[ic + 1] = wForces[ic + 1]! + fy;
          wForces[ic + 2] = wForces[ic + 2]! + fz;
        }
      }

      // 2. Verlet integration
      for (let i = 0; i < this.vertexCount; i++) {
        const w = invM[i]!;
        if (w === 0) continue;
        const o = i * 3;
        const px = pos[o]!, py = pos[o + 1]!, pz = pos[o + 2]!;
        const vx = (px - prev[o]!) * damp;
        const vy = (py - prev[o + 1]!) * damp;
        const vz = (pz - prev[o + 2]!) * damp;

        prev[o] = px;
        prev[o + 1] = py;
        prev[o + 2] = pz;

        pos[o] = px + vx + (gx + wForces[o]! * w) * subDt2;
        pos[o + 1] = py + vy + (gy + wForces[o + 1]! * w) * subDt2;
        pos[o + 2] = pz + vz + (gz + wForces[o + 2]! * w) * subDt2;
      }

      // 3. XPBD Distance Constraint Relaxation
      this.constraintLambda.fill(0);
      const cA = this.constraintA;
      const cB = this.constraintB;
      const cRest = this.constraintRest;
      const cComp = this.constraintCompliance;
      const cLam = this.constraintLambda;
      const cCount = this.constraintCount;

      for (let iter = 0; iter < this.iterations; iter++) {
        for (let k = 0; k < cCount; k++) {
          const iA = cA[k]!;
          const iB = cB[k]!;
          const wA = invM[iA]!;
          const wB = invM[iB]!;
          const wSum = wA + wB;
          if (wSum <= 0) continue;

          const oA = iA * 3;
          const oB = iB * 3;
          const dx = pos[oB]! - pos[oA]!;
          const dy = pos[oB + 1]! - pos[oA + 1]!;
          const dz = pos[oB + 2]! - pos[oA + 2]!;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 1e-8) continue;

          const C = dist - cRest[k]!;
          const alphaTilde = cComp[k]! * invSubDt2;
          const dLambda = (-C - alphaTilde * cLam[k]!) / (wSum + alphaTilde);
          cLam[k] = cLam[k]! + dLambda;

          const invDist = 1 / dist;
          const nx = dx * invDist;
          const ny = dy * invDist;
          const nz = dz * invDist;

          if (wA > 0) {
            const corrA = dLambda * wA;
            pos[oA] = pos[oA]! - nx * corrA;
            pos[oA + 1] = pos[oA + 1]! - ny * corrA;
            pos[oA + 2] = pos[oA + 2]! - nz * corrA;
          }
          if (wB > 0) {
            const corrB = dLambda * wB;
            pos[oB] = pos[oB]! + nx * corrB;
            pos[oB + 1] = pos[oB + 1]! + ny * corrB;
            pos[oB + 2] = pos[oB + 2]! + nz * corrB;
          }
        }

        // 4. Sphere & Capsule body colliders inside iteration loop so constraints respect solid obstacles
        if (this.colliders.length > 0) {
          this.resolveColliders();
        }
      }
    }

    this.recomputeNormals();
  }

  private resolveColliders(): void {
    const pos = this.positions;
    const prev = this.previousPositions;
    const invM = this.invMass;
    const margin = 0.015;

    for (let cIdx = 0; cIdx < this.colliders.length; cIdx++) {
      const col = this.colliders[cIdx]!;
      const friction = clamp(col.friction ?? 0.25, 0, 1);

      if (col.kind === "sphere") {
        const cx = col.center[0];
        const cy = col.center[1];
        const cz = col.center[2];
        const minR = Math.max(0.01, col.radius) + margin;
        const minR2 = minR * minR;

        for (let i = 0; i < this.vertexCount; i++) {
          if (invM[i] === 0) continue;
          const o = i * 3;
          const dx = pos[o]! - cx;
          const dy = pos[o + 1]! - cy;
          const dz = pos[o + 2]! - cz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= minR2) continue;
          const d = Math.sqrt(d2);
          const nx = d > 1e-7 ? dx / d : 0;
          const ny = d > 1e-7 ? dy / d : 1;
          const nz = d > 1e-7 ? dz / d : 0;
          const px = cx + nx * minR;
          const py = cy + ny * minR;
          const pz = cz + nz * minR;
          pos[o] = px;
          pos[o + 1] = py;
          pos[o + 2] = pz;
          if (friction > 0) {
            prev[o] = prev[o]! + (px - prev[o]!) * friction;
            prev[o + 1] = prev[o + 1]! + (py - prev[o + 1]!) * friction;
            prev[o + 2] = prev[o + 2]! + (pz - prev[o + 2]!) * friction;
          }
        }
      } else {
        const ax = col.start[0], ay = col.start[1], az = col.start[2];
        const abx = col.end[0] - ax;
        const aby = col.end[1] - ay;
        const abz = col.end[2] - az;
        const abLen2 = Math.max(abx * abx + aby * aby + abz * abz, 1e-8);
        const minR = Math.max(0.01, col.radius) + margin;
        const minR2 = minR * minR;

        for (let i = 0; i < this.vertexCount; i++) {
          if (invM[i] === 0) continue;
          const o = i * 3;
          const px0 = pos[o]!, py0 = pos[o + 1]!, pz0 = pos[o + 2]!;
          const t = clamp(((px0 - ax) * abx + (py0 - ay) * aby + (pz0 - az) * abz) / abLen2, 0, 1);
          const qx = ax + abx * t;
          const qy = ay + aby * t;
          const qz = az + abz * t;
          const dx = px0 - qx;
          const dy = py0 - qy;
          const dz = pz0 - qz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= minR2) continue;
          const d = Math.sqrt(d2);
          const nx = d > 1e-7 ? dx / d : 0;
          const ny = d > 1e-7 ? dy / d : 1;
          const nz = d > 1e-7 ? dz / d : 0;
          const px = qx + nx * minR;
          const py = qy + ny * minR;
          const pz = qz + nz * minR;
          pos[o] = px;
          pos[o + 1] = py;
          pos[o + 2] = pz;
          if (friction > 0) {
            prev[o] = prev[o]! + (px - prev[o]!) * friction;
            prev[o + 1] = prev[o + 1]! + (py - prev[o + 1]!) * friction;
            prev[o + 2] = prev[o + 2]! + (pz - prev[o + 2]!) * friction;
          }
        }
      }
    }
  }

  /** Recompute area-weighted smooth vertex normals into `this.normals` (zero allocations). */
  recomputeNormals(): void {
    const pos = this.positions;
    const norm = this.normals;
    const idx = this.indices;
    norm.fill(0);

    for (let k = 0; k < idx.length; k += 3) {
      const ia = idx[k]! * 3;
      const ib = idx[k + 1]! * 3;
      const ic = idx[k + 2]! * 3;

      const ax = pos[ia]!, ay = pos[ia + 1]!, az = pos[ia + 2]!;
      const abx = pos[ib]! - ax, aby = pos[ib + 1]! - ay, abz = pos[ib + 2]! - az;
      const acx = pos[ic]! - ax, acy = pos[ic + 1]! - ay, acz = pos[ic + 2]! - az;

      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;

      norm[ia] = norm[ia]! + nx;
      norm[ia + 1] = norm[ia + 1]! + ny;
      norm[ia + 2] = norm[ia + 2]! + nz;
      norm[ib] = norm[ib]! + nx;
      norm[ib + 1] = norm[ib + 1]! + ny;
      norm[ib + 2] = norm[ib + 2]! + nz;
      norm[ic] = norm[ic]! + nx;
      norm[ic + 1] = norm[ic + 1]! + ny;
      norm[ic + 2] = norm[ic + 2]! + nz;
    }

    for (let i = 0; i < this.vertexCount; i++) {
      const o = i * 3;
      const len = Math.hypot(norm[o]!, norm[o + 1]!, norm[o + 2]!);
      if (len > 1e-8) {
        const inv = 1 / len;
        norm[o] = norm[o]! * inv;
        norm[o + 1] = norm[o + 1]! * inv;
        norm[o + 2] = norm[o + 2]! * inv;
      } else {
        norm[o] = 0;
        norm[o + 1] = 0;
        norm[o + 2] = 1;
      }
    }
  }

  toGeometryData(): ClothGeometryData {
    return {
      positions: this.positions,
      normals: this.normals,
      uvs: this.uvs,
      indices: this.indices
    };
  }
}

/* ========================================================================= */
/* 2. BladeSlashRibbon — Swept Arc Ribbon + Hit-Sparks + Dual GLSL/WGSL      */
/* ========================================================================= */

export interface BladeSlashRibbonOptions {
  readonly arcDeg?: number;
  readonly startAngleDeg?: number;
  readonly radius?: number;
  readonly width?: number;
  readonly segments?: number;
  readonly tiltDeg?: number;
  readonly twistDeg?: number;
  readonly verticalArc?: number;
  readonly duration?: number;
  readonly maxSparks?: number;
}

export interface BladeSlashGeometry {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

export interface BladeHitSpark {
  readonly position: [number, number, number];
  readonly velocity: [number, number, number];
  readonly life: number;
  readonly maxLife: number;
  readonly size: number;
}

export interface DualShaderStageSources {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
}

/** Generate swept 3D curved blade slash arc ribbon mesh (u = arc tail->tip, v = inner->outer razor edge). */
export function buildBladeSlashGeometry(options: BladeSlashRibbonOptions = {}): BladeSlashGeometry {
  const arcDeg = clamp(options.arcDeg ?? 150, 15, 360);
  const startAngleDeg = options.startAngleDeg ?? -arcDeg * 0.5;
  const radius = options.radius ?? 2.2;
  const width = options.width ?? Math.min(radius * 0.36, 0.72);
  const segments = Math.max(4, Math.floor(options.segments ?? 36));
  const tiltRad = ((options.tiltDeg ?? 12) * Math.PI) / 180;
  const twistRad = ((options.twistDeg ?? 18) * Math.PI) / 180;
  const verticalArc = options.verticalArc ?? 0.22;

  if (!Number.isFinite(radius) || radius <= 0) throw new RangeError("Blade slash radius must be positive and finite.");
  if (!Number.isFinite(width) || width <= 0) throw new RangeError("Blade slash width must be positive and finite.");

  const innerBase = Math.max(0.05, radius - width);
  const vertexCount = (segments + 1) * 2;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(segments * 6);

  const cosTilt = Math.cos(tiltRad);
  const sinTilt = Math.sin(tiltRad);

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const angle = ((startAngleDeg + u * arcDeg) * Math.PI) / 180;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    // Taper width sharply at tail and tip for razor-clean crescent silhouette
    const envelope = Math.sin(Math.pow(u, 0.78) * Math.PI);
    const localWidth = width * (0.14 + 0.86 * envelope);
    const rOut = radius;
    const rIn = Math.max(0.04, rOut - localWidth);

    const twist = (u - 0.5) * twistRad;
    const yArc = Math.sin(u * Math.PI) * verticalArc;

    // Inner (v=0) and Outer (v=1) vertices along swept arc
    for (let side = 0; side < 2; side++) {
      const r = side === 0 ? rIn : rOut;
      const radialOff = side === 0 ? -0.5 * localWidth : 0.5 * localWidth;
      const yTwisted = yArc + Math.sin(twist) * radialOff * 0.45;
      const rx = cosA * r;
      const rz = sinA * r;

      // Apply slash plane tilt around X axis
      const x = rx;
      const y = yTwisted * cosTilt - rz * sinTilt;
      const z = yTwisted * sinTilt + rz * cosTilt;

      const vIdx = i * 2 + side;
      positions[vIdx * 3] = x;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = z;

      // Analytic ribbon normal tilted along the slash arc
      const nx = -sinA * Math.sin(twist) * 0.35;
      const ny = cosTilt * Math.cos(twist);
      const nz = sinTilt * Math.cos(twist) + cosA * Math.sin(twist) * 0.35;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      normals[vIdx * 3] = nx / nLen;
      normals[vIdx * 3 + 1] = ny / nLen;
      normals[vIdx * 3 + 2] = nz / nLen;

      uvs[vIdx * 2] = u;
      uvs[vIdx * 2 + 1] = side;
    }
  }

  let ptr = 0;
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices[ptr++] = a;
    indices[ptr++] = b;
    indices[ptr++] = c;
    indices[ptr++] = b;
    indices[ptr++] = d;
    indices[ptr++] = c;
  }

  return {
    positions,
    normals,
    uvs,
    indices,
    vertexCount,
    triangleCount: segments * 2
  };
}

/** Deterministic xorshift32 PRNG for reproducible hit-spark bursts. */
function nextRand(state: { s: number }): number {
  let x = state.s | 0;
  if (x === 0) x = 0x6d2b79f5;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.s = x;
  return (x >>> 0) / 4294967296;
}

/**
 * Runtime swept 3D blade slash controller with progression envelope and deterministic hit-spark emitter.
 */
export class BladeSlashRibbon {
  readonly geometry: BladeSlashGeometry;
  readonly duration: number;
  readonly arcDeg: number;
  readonly radius: number;
  readonly maxSparks: number;

  private elapsed = 0;
  private active = true;
  private readonly sparkPool: BladeHitSpark[] = [];
  private activeSparkCount = 0;

  constructor(options: BladeSlashRibbonOptions = {}) {
    this.arcDeg = clamp(options.arcDeg ?? 150, 15, 360);
    this.radius = options.radius ?? 2.2;
    this.duration = Math.max(0.05, options.duration ?? 0.35);
    this.maxSparks = Math.max(8, Math.floor(options.maxSparks ?? 64));
    this.geometry = buildBladeSlashGeometry(options);

    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkPool.push({
        position: [0, 0, 0],
        velocity: [0, 0, 0],
        life: 0,
        maxLife: 0.25,
        size: 0.06
      });
    }
  }

  get progress(): number {
    return clamp(this.elapsed / this.duration, 0, 1);
  }

  get isActive(): boolean {
    return this.active;
  }

  get sparkCount(): number {
    return this.activeSparkCount;
  }

  trigger(): void {
    this.elapsed = 0;
    this.active = true;
  }

  update(dt: number): number {
    if (!Number.isFinite(dt) || dt <= 0) return this.progress;
    const stepDt = Math.min(dt, 0.05);
    if (this.active) {
      this.elapsed += stepDt;
      if (this.elapsed >= this.duration) {
        this.elapsed = this.duration;
        this.active = false;
      }
    }
    this.stepSparks(stepDt);
    return this.progress;
  }

  /** Emit deterministic impact hit-sparks spraying around `normal` from `impactPoint`. */
  emitHitSparks(impactPoint: Vec3Tuple, normal: Vec3Tuple = [0, 1, 0], count = 16, seed = 1337): number {
    const nLen = Math.hypot(normal[0], normal[1], normal[2]) || 1;
    const nx = normal[0] / nLen;
    const ny = normal[1] / nLen;
    const nz = normal[2] / nLen;

    const upX = Math.abs(ny) < 0.9 ? 0 : 1;
    const upY = Math.abs(ny) < 0.9 ? 1 : 0;
    const upZ = 0;
    // Tangent basis (tx,ty,tz) & (bx,by,bz)
    let tx = upY * nz - upZ * ny;
    let ty = upZ * nx - upX * nz;
    let tz = upX * ny - upY * nx;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;
    const bx = ny * tz - nz * ty;
    const by = nz * tx - nx * tz;
    const bz = nx * ty - ny * tx;

    const rng = { s: seed | 0 };
    const spawnCount = Math.min(Math.max(1, Math.floor(count)), this.maxSparks);
    let spawned = 0;

    for (let k = 0; k < spawnCount; k++) {
      const slot = this.sparkPool[this.activeSparkCount < this.maxSparks ? this.activeSparkCount++ : k % this.maxSparks]!;
      const phi = nextRand(rng) * Math.PI * 2;
      const spread = 0.25 + nextRand(rng) * 0.85;
      const speed = 3.5 + nextRand(rng) * 7.5;
      const dirX = nx * (1 - spread * 0.45) + (tx * Math.cos(phi) + bx * Math.sin(phi)) * spread;
      const dirY = ny * (1 - spread * 0.45) + (ty * Math.cos(phi) + by * Math.sin(phi)) * spread;
      const dirZ = nz * (1 - spread * 0.45) + (tz * Math.cos(phi) + bz * Math.sin(phi)) * spread;
      const dLen = Math.hypot(dirX, dirY, dirZ) || 1;

      const mutable = slot as {
        position: [number, number, number];
        velocity: [number, number, number];
        life: number;
        maxLife: number;
        size: number;
      };
      mutable.position[0] = impactPoint[0];
      mutable.position[1] = impactPoint[1];
      mutable.position[2] = impactPoint[2];
      mutable.velocity[0] = (dirX / dLen) * speed;
      mutable.velocity[1] = (dirY / dLen) * speed;
      mutable.velocity[2] = (dirZ / dLen) * speed;
      mutable.maxLife = 0.16 + nextRand(rng) * 0.28;
      mutable.life = mutable.maxLife;
      mutable.size = 0.04 + nextRand(rng) * 0.07;
      spawned++;
    }
    return spawned;
  }

  stepSparks(dt: number): number {
    if (!Number.isFinite(dt) || dt <= 0) return this.activeSparkCount;
    const gravity = -12.5;
    const drag = Math.exp(-3.2 * dt);
    let alive = 0;

    for (let i = 0; i < this.activeSparkCount; i++) {
      const s = this.sparkPool[i] as {
        position: [number, number, number];
        velocity: [number, number, number];
        life: number;
        maxLife: number;
        size: number;
      };
      s.life -= dt;
      if (s.life <= 0) continue;

      s.velocity[1] += gravity * dt;
      s.velocity[0] *= drag;
      s.velocity[1] *= drag;
      s.velocity[2] *= drag;
      s.position[0] += s.velocity[0] * dt;
      s.position[1] += s.velocity[1] * dt;
      s.position[2] += s.velocity[2] * dt;

      if (alive !== i) {
        const dst = this.sparkPool[alive] as typeof s;
        dst.position[0] = s.position[0];
        dst.position[1] = s.position[1];
        dst.position[2] = s.position[2];
        dst.velocity[0] = s.velocity[0];
        dst.velocity[1] = s.velocity[1];
        dst.velocity[2] = s.velocity[2];
        dst.life = s.life;
        dst.maxLife = s.maxLife;
        dst.size = s.size;
      }
      alive++;
    }
    this.activeSparkCount = alive;
    return alive;
  }

  getActiveSparks(): readonly BladeHitSpark[] {
    return this.sparkPool.slice(0, this.activeSparkCount);
  }
}

/* --- Dual GLSL 300 es + WGSL Blade Slash Shaders (MIT XSXB-Slash) --- */

const WGSL_CLIP_PRELUDE = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPos(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
fn a3dMat3Vec(m: mat4x4<f32>, v: vec3<f32>) -> vec3<f32> {
  return (m * vec4<f32>(v, 0.0)).xyz;
}
`;

const GLSL_NOISE_HELPERS = /* glsl */ `
float vfxHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vfxNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(vfxHash21(i), vfxHash21(i + vec2(1.0, 0.0)), u.x),
    mix(vfxHash21(i + vec2(0.0, 1.0)), vfxHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float vfxFbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vfxNoise2(p);
    p = p * 2.04 + vec2(13.7, 7.3);
    a *= 0.5;
  }
  return v;
}
`;

const WGSL_NOISE_HELPERS = /* wgsl */ `
fn vfxPow(x: f32, y: f32) -> f32 {
  return pow(max(x, 1e-6), y);
}
fn vfxHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}
fn vfxNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(vfxHash21(i), vfxHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(vfxHash21(i + vec2<f32>(0.0, 1.0)), vfxHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}
fn vfxFbm2(p0: vec2<f32>) -> f32 {
  var v = 0.0;
  var a = 0.5;
  var p = p0;
  for (var i = 0; i < 4; i = i + 1) {
    v = v + a * vfxNoise2(p);
    p = p * 2.04 + vec2<f32>(13.7, 7.3);
    a = a * 0.5;
  }
  return v;
}
`;

/** GLSL ES 3.00 vertex stage for BladeSlashRibbon (Aura3D `material.custom` compatible). */
export const BLADE_SLASH_VERTEX_GLSL = /* glsl */ `
out vec2 vSlashUv;
out vec3 vSlashNormal;
out vec3 vSlashWorld;

void main() {
  vSlashUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vSlashWorld = world.xyz;
  vSlashNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/** GLSL ES 3.00 fragment stage: UV-driven core energy glow, Fresnel edge erosion & FBM noise dissolution tail. */
export const BLADE_SLASH_FRAGMENT_GLSL = /* glsl */ `
in vec2 vSlashUv;
in vec3 vSlashNormal;
in vec3 vSlashWorld;
out vec4 outColor;
${GLSL_NOISE_HELPERS}

void main() {
  vec2 uv = vSlashUv;
  float prog = clamp(u_progress, 0.0, 1.0);

  // Leading sweep window (whips rapidly from u=0 to u=1 while tail dissolves behind)
  float headEdge = smoothstep(min(prog * 1.45 + 0.12, 1.05), max(prog * 1.45 - 0.04, 0.0), uv.x);
  float tailCut = max(0.0, prog * 1.35 - 0.28);

  // Directional FBM noise scrolling along arc for wispy tail dissolution
  vec2 noiseUv = vec2(uv.x * u_noiseScale - u_time * 3.8, uv.y * u_noiseScale * 1.6);
  float n = vfxFbm2(noiseUv);
  float streak = vfxFbm2(vec2(uv.x * 4.0 - u_time * 6.5, uv.y * 12.0));

  float dissolveMask = smoothstep(tailCut - 0.18, tailCut + 0.24, uv.x + (n - 0.45) * u_dissolveNoise);
  float arcMask = headEdge * dissolveMask * smoothstep(0.0, 0.08, uv.x) * (1.0 - smoothstep(0.92, 1.0, uv.x));

  // Radial razor edge profile (v = 0 inner trail, v = 0.78..0.95 hot cutting edge)
  float bladeCore = exp(-pow((uv.y - 0.80) / 0.14, 2.0));
  float bladeBody = smoothstep(0.02, 0.45, uv.y) * (1.0 - smoothstep(0.92, 1.0, uv.y));
  float energyRibbons = bladeBody * (0.45 + 0.55 * streak);

  // Grazing-angle Fresnel edge erosion (prevents flat card silhouette edge-on)
  vec3 N = normalize(vSlashNormal);
  vec3 V = normalize(cameraPosition - vSlashWorld);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnelRim = pow(1.0 - ndotv, max(u_fresnelPower, 0.5));
  float fresnelErode = smoothstep(0.04, 0.42, ndotv + n * 0.25);

  float alpha = clamp((energyRibbons * 0.72 + bladeCore * 0.95) * arcMask * fresnelErode, 0.0, 1.0);
  if (alpha <= 0.004) discard;

  // Hot core-to-edge HDR energy gradient
  vec3 col = mix(u_color, u_coreColor, clamp(bladeCore * 0.85 + streak * 0.28, 0.0, 1.0));
  col += u_coreColor * (bladeCore * 1.45 + fresnelRim * 0.65);
  col *= u_intensity * (1.0 - prog * 0.35);

  outColor = vec4(col * alpha, alpha);
}
`;

/** WebGPU WGSL vertex stage twin of `BLADE_SLASH_VERTEX_GLSL`. */
export const BLADE_SLASH_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_CLIP_PRELUDE}
struct SlashVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vSlashUv: vec2<f32>,
  @location(1) vSlashNormal: vec3<f32>,
  @location(2) vSlashWorld: vec3<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SlashVarying {
  var out: SlashVarying;
  out.vSlashUv = a_uv;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.vSlashWorld = world.xyz;
  out.vSlashNormal = normalize(a3dMat3Vec(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPos(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

/** WebGPU WGSL fragment stage twin of `BLADE_SLASH_FRAGMENT_GLSL`. */
export const BLADE_SLASH_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_NOISE_HELPERS}

@fragment fn fs_main(
  @location(0) vSlashUv: vec2<f32>,
  @location(1) vSlashNormal: vec3<f32>,
  @location(2) vSlashWorld: vec3<f32>
) -> @location(0) vec4<f32> {
  let uv = vSlashUv;
  let prog = clamp(aura.u_progress, 0.0, 1.0);

  let headEdge = smoothstep(min(prog * 1.45 + 0.12, 1.05), max(prog * 1.45 - 0.04, 0.0), uv.x);
  let tailCut = max(0.0, prog * 1.35 - 0.28);

  let noiseUv = vec2<f32>(uv.x * aura.u_noiseScale - aura.u_time * 3.8, uv.y * aura.u_noiseScale * 1.6);
  let n = vfxFbm2(noiseUv);
  let streak = vfxFbm2(vec2<f32>(uv.x * 4.0 - aura.u_time * 6.5, uv.y * 12.0));

  let dissolveMask = smoothstep(tailCut - 0.18, tailCut + 0.24, uv.x + (n - 0.45) * aura.u_dissolveNoise);
  let arcMask = headEdge * dissolveMask * smoothstep(0.0, 0.08, uv.x) * (1.0 - smoothstep(0.92, 1.0, uv.x));

  let coreDelta = (uv.y - 0.80) / 0.14;
  let bladeCore = exp(-(coreDelta * coreDelta));
  let bladeBody = smoothstep(0.02, 0.45, uv.y) * (1.0 - smoothstep(0.92, 1.0, uv.y));
  let energyRibbons = bladeBody * (0.45 + 0.55 * streak);

  let N = normalize(vSlashNormal);
  let diff = aura.u_cameraPosition - vSlashWorld;
  let V = diff * inverseSqrt(max(dot(diff, diff), 1e-12));
  let ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  let fresnelRim = vfxPow(1.0 - ndotv, max(aura.u_fresnelPower, 0.5));
  let fresnelErode = smoothstep(0.04, 0.42, ndotv + n * 0.25);

  let alpha = clamp((energyRibbons * 0.72 + bladeCore * 0.95) * arcMask * fresnelErode, 0.0, 1.0);
  if (alpha <= 0.004) { discard; }

  var col = mix(aura.u_color, aura.u_coreColor, vec3<f32>(clamp(bladeCore * 0.85 + streak * 0.28, 0.0, 1.0)));
  col = col + aura.u_coreColor * (bladeCore * 1.45 + fresnelRim * 0.65);
  col = col * aura.u_intensity * (1.0 - prog * 0.35);

  return vec4<f32>(col * alpha, alpha);
}
`;

export const BLADE_SLASH_SHADER_SOURCES: DualShaderStageSources = Object.freeze({
  glsl: Object.freeze({
    vertex: BLADE_SLASH_VERTEX_GLSL,
    fragment: BLADE_SLASH_FRAGMENT_GLSL
  }),
  wgsl: Object.freeze({
    vertex: BLADE_SLASH_VERTEX_WGSL,
    fragment: BLADE_SLASH_FRAGMENT_WGSL
  })
});

export interface BladeSlashShaderOptions {
  readonly color?: Vec3Tuple;
  readonly coreColor?: Vec3Tuple;
  readonly progress?: number;
  readonly intensity?: number;
  readonly fresnelPower?: number;
  readonly noiseScale?: number;
  readonly dissolveNoise?: number;
}

export interface CustomMaterialShaderDescriptor {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Record<string, { readonly type: string; readonly value: number | readonly number[] | null }>;
  readonly transparent: boolean;
  readonly depthWrite: boolean;
  readonly blending: "normal" | "additive";
  readonly side: "front" | "back" | "double";
}

export function createBladeSlashShaderSpec(options: BladeSlashShaderOptions = {}): CustomMaterialShaderDescriptor {
  return {
    glsl: BLADE_SLASH_SHADER_SOURCES.glsl,
    wgsl: BLADE_SLASH_SHADER_SOURCES.wgsl,
    uniforms: {
      u_color: { type: "color3", value: [...(options.color ?? [0.16, 0.72, 1.0])] },
      u_coreColor: { type: "color3", value: [...(options.coreColor ?? [1.4, 1.6, 2.0])] },
      u_progress: { type: "f32", value: clamp(options.progress ?? 0.35, 0, 1) },
      u_intensity: { type: "f32", value: Math.max(0.1, options.intensity ?? 2.1) },
      u_fresnelPower: { type: "f32", value: Math.max(0.5, options.fresnelPower ?? 2.4) },
      u_noiseScale: { type: "f32", value: Math.max(0.5, options.noiseScale ?? 6.5) },
      u_dissolveNoise: { type: "f32", value: clamp(options.dissolveNoise ?? 0.55, 0, 1.5) }
    },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double"
  };
}

/* ========================================================================= */
/* 3. DepthSoftVfxShaders — Depth-Soft Particles + 8 Elemental Spell Shaders */
/* ========================================================================= */

export type ElementalSpellKind =
  | "lightning-arc"
  | "meteor"
  | "ice-shard"
  | "void-singularity"
  | "plasma-burst"
  | "energy-ring"
  | "water-geyser"
  | "wind-cyclone";

export const ELEMENTAL_SPELL_KINDS: readonly ElementalSpellKind[] = [
  "lightning-arc",
  "meteor",
  "ice-shard",
  "void-singularity",
  "plasma-burst",
  "energy-ring",
  "water-geyser",
  "wind-cyclone"
] as const;

export interface ElementalSpellPreset {
  readonly kind: ElementalSpellKind;
  readonly primaryColor: Vec3Tuple;
  readonly coreColor: Vec3Tuple;
  readonly speed: number;
  readonly intensity: number;
  readonly distortion: number;
  readonly scale: number;
  readonly blending: "normal" | "additive";
  readonly geometryHint: "ribbon" | "sphere" | "crystal" | "ring" | "cylinder";
}

export const ELEMENTAL_SPELL_PRESETS: Readonly<Record<ElementalSpellKind, ElementalSpellPreset>> = Object.freeze({
  "lightning-arc": Object.freeze({
    kind: "lightning-arc",
    primaryColor: [0.35, 0.58, 1.6] as const,
    coreColor: [1.8, 2.0, 2.5] as const,
    speed: 4.5,
    intensity: 2.6,
    distortion: 0.42,
    scale: 1.0,
    blending: "additive",
    geometryHint: "ribbon"
  }),
  meteor: Object.freeze({
    kind: "meteor",
    primaryColor: [1.45, 0.34, 0.06] as const,
    coreColor: [2.4, 1.65, 0.48] as const,
    speed: 2.4,
    intensity: 2.3,
    distortion: 0.28,
    scale: 1.2,
    blending: "normal",
    geometryHint: "sphere"
  }),
  "ice-shard": Object.freeze({
    kind: "ice-shard",
    primaryColor: [0.22, 0.78, 1.15] as const,
    coreColor: [1.35, 1.9, 2.2] as const,
    speed: 1.2,
    intensity: 1.85,
    distortion: 0.14,
    scale: 1.0,
    blending: "normal",
    geometryHint: "crystal"
  }),
  "void-singularity": Object.freeze({
    kind: "void-singularity",
    primaryColor: [0.58, 0.12, 1.45] as const,
    coreColor: [1.65, 0.42, 2.1] as const,
    speed: 1.9,
    intensity: 2.4,
    distortion: 0.5,
    scale: 1.4,
    blending: "normal",
    geometryHint: "sphere"
  }),
  "plasma-burst": Object.freeze({
    kind: "plasma-burst",
    primaryColor: [0.18, 0.96, 1.35] as const,
    coreColor: [1.9, 1.2, 2.3] as const,
    speed: 3.2,
    intensity: 2.5,
    distortion: 0.38,
    scale: 1.3,
    blending: "additive",
    geometryHint: "sphere"
  }),
  "energy-ring": Object.freeze({
    kind: "energy-ring",
    primaryColor: [0.12, 0.92, 1.25] as const,
    coreColor: [1.85, 1.55, 0.62] as const,
    speed: 2.8,
    intensity: 2.2,
    distortion: 0.22,
    scale: 1.8,
    blending: "additive",
    geometryHint: "ring"
  }),
  "water-geyser": Object.freeze({
    kind: "water-geyser",
    primaryColor: [0.14, 0.68, 1.05] as const,
    coreColor: [1.25, 1.55, 1.75] as const,
    speed: 3.4,
    intensity: 1.75,
    distortion: 0.34,
    scale: 1.2,
    blending: "normal",
    geometryHint: "cylinder"
  }),
  "wind-cyclone": Object.freeze({
    kind: "wind-cyclone",
    primaryColor: [0.68, 0.94, 0.88] as const,
    coreColor: [1.35, 1.55, 1.65] as const,
    speed: 3.8,
    intensity: 1.65,
    distortion: 0.45,
    scale: 1.5,
    blending: "normal",
    geometryHint: "cylinder"
  })
});

/* --- Depth-Soft Particle / Billboard Fade Shaders (GLSL 300 es + WGSL) --- */

export const DEPTH_SOFT_PARTICLE_VERTEX_GLSL = /* glsl */ `
out vec2 vSoftUv;
out float vViewZ;
out vec3 vWorldPos;

void main() {
  vSoftUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vec4 viewPos = viewMatrix * world;
  vViewZ = -viewPos.z;
  gl_Position = projectionMatrix * viewPos;
}
`;

export const DEPTH_SOFT_PARTICLE_FRAGMENT_GLSL = /* glsl */ `
in vec2 vSoftUv;
in float vViewZ;
in vec3 vWorldPos;
out vec4 outColor;
${GLSL_NOISE_HELPERS}

float vfxLinearizeDepth(float dRaw) {
  if (u_depthLinearize.w > 1.5) {
    return u_depthLinearize.x * pow(u_depthLinearize.y / max(u_depthLinearize.x, 1e-4), dRaw);
  }
  float d = u_depthLinearize.w > 0.5 ? (1.0 - dRaw) : dRaw;
  if (u_depthLinearize.z > 0.5) {
    return mix(u_depthLinearize.x, u_depthLinearize.y, d);
  }
  return (u_depthLinearize.x * u_depthLinearize.y) /
    max(u_depthLinearize.y - d * (u_depthLinearize.y - u_depthLinearize.x), 1e-4);
}

void main() {
  vec2 centered = vSoftUv * 2.0 - 1.0;
  float r = length(centered);
  if (r >= 1.0) discard;

  // Soft procedural volumetric puff silhouette with animated curl wisps
  float wisp = vfxFbm2(vSoftUv * 4.5 + vec2(u_time * 0.45, -u_time * 0.6));
  float radial = smoothstep(1.0, 0.12, r) * (0.72 + 0.38 * wisp);

  // Depth-soft ground/wall intersection fade (zero hard seams)
  float depthFade = 1.0;
  if (u_depthEnabled > 0.5) {
    vec2 screenUv = clamp(gl_FragCoord.xy / max(u_resolution, vec2(1.0)), vec2(0.0), vec2(1.0));
    float sceneRaw = texture(u_sceneDepth, screenUv).r;
    float sceneZ = vfxLinearizeDepth(sceneRaw);
    float deltaZ = sceneZ - vViewZ;
    depthFade = smoothstep(0.0, max(u_softFadeDistance, 1e-3), deltaZ);
  }

  float nearFade = smoothstep(0.05, 0.35, vViewZ);
  float alpha = clamp(radial * u_opacity * depthFade * nearFade, 0.0, 1.0);
  if (alpha <= 0.003) discard;

  vec3 col = u_color * (0.85 + 0.45 * (1.0 - r)) * u_intensity;
  outColor = vec4(col * alpha, alpha);
}
`;

export const DEPTH_SOFT_PARTICLE_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_CLIP_PRELUDE}
struct SoftParticleVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vSoftUv: vec2<f32>,
  @location(1) vViewZ: f32,
  @location(2) vWorldPos: vec3<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SoftParticleVarying {
  var out: SoftParticleVarying;
  out.vSoftUv = a_uv;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.vWorldPos = world.xyz;
  let viewPos = aura.u_viewMatrix * world;
  out.vViewZ = -viewPos.z;
  out.position = a3dRasterPos(aura.u_projectionMatrix * viewPos);
  return out;
}
`;

export const DEPTH_SOFT_PARTICLE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_NOISE_HELPERS}

fn vfxLinearizeDepth(dRaw: f32) -> f32 {
  if (aura.u_depthLinearize.w > 1.5) {
    return aura.u_depthLinearize.x * vfxPow(aura.u_depthLinearize.y / max(aura.u_depthLinearize.x, 1e-4), dRaw);
  }
  let d = select(dRaw, 1.0 - dRaw, aura.u_depthLinearize.w > 0.5);
  if (aura.u_depthLinearize.z > 0.5) {
    return mix(aura.u_depthLinearize.x, aura.u_depthLinearize.y, d);
  }
  return (aura.u_depthLinearize.x * aura.u_depthLinearize.y) /
    max(aura.u_depthLinearize.y - d * (aura.u_depthLinearize.y - aura.u_depthLinearize.x), 1e-4);
}

@fragment fn fs_main(
  @builtin(position) fragCoord: vec4<f32>,
  @location(0) vSoftUv: vec2<f32>,
  @location(1) vViewZ: f32,
  @location(2) vWorldPos: vec3<f32>
) -> @location(0) vec4<f32> {
  let _wp = vWorldPos;
  let centered = vSoftUv * 2.0 - vec2<f32>(1.0);
  let r = length(centered);
  if (r >= 1.0) { discard; }

  let wisp = vfxFbm2(vSoftUv * 4.5 + vec2<f32>(aura.u_time * 0.45, -aura.u_time * 0.6));
  let radial = smoothstep(1.0, 0.12, r) * (0.72 + 0.38 * wisp);

  let screenUv = clamp(fragCoord.xy / max(aura.u_resolution, vec2<f32>(1.0)), vec2<f32>(0.0), vec2<f32>(1.0));
  let sceneRaw = textureSampleLevel(u_sceneDepthTexture, u_sceneDepthSampler, screenUv, 0.0).r;
  var depthFade = 1.0;
  if (aura.u_depthEnabled > 0.5) {
    let sceneZ = vfxLinearizeDepth(sceneRaw);
    let deltaZ = sceneZ - vViewZ;
    depthFade = smoothstep(0.0, max(aura.u_softFadeDistance, 1e-3), deltaZ);
  }

  let nearFade = smoothstep(0.05, 0.35, vViewZ);
  let alpha = clamp(radial * aura.u_opacity * depthFade * nearFade, 0.0, 1.0);
  if (alpha <= 0.003) { discard; }

  let col = aura.u_color * (0.85 + 0.45 * (1.0 - r)) * aura.u_intensity;
  return vec4<f32>(col * alpha, alpha);
}
`;

export const DEPTH_SOFT_PARTICLE_SHADER_SOURCES: DualShaderStageSources = Object.freeze({
  glsl: Object.freeze({
    vertex: DEPTH_SOFT_PARTICLE_VERTEX_GLSL,
    fragment: DEPTH_SOFT_PARTICLE_FRAGMENT_GLSL
  }),
  wgsl: Object.freeze({
    vertex: DEPTH_SOFT_PARTICLE_VERTEX_WGSL,
    fragment: DEPTH_SOFT_PARTICLE_FRAGMENT_WGSL
  })
});

export interface DepthSoftParticleShaderOptions {
  readonly color?: Vec3Tuple;
  readonly opacity?: number;
  readonly intensity?: number;
  readonly softFadeDistance?: number;
  readonly depthEnabled?: boolean;
  readonly blend?: "normal" | "additive";
  readonly near?: number;
  readonly far?: number;
}

export function createDepthSoftParticleShaderSpec(
  options: DepthSoftParticleShaderOptions = {}
): CustomMaterialShaderDescriptor {
  return {
    glsl: DEPTH_SOFT_PARTICLE_SHADER_SOURCES.glsl,
    wgsl: DEPTH_SOFT_PARTICLE_SHADER_SOURCES.wgsl,
    uniforms: {
      u_color: { type: "color3", value: [...(options.color ?? [0.78, 0.9, 1.0])] },
      u_opacity: { type: "f32", value: clamp(options.opacity ?? 0.85, 0, 1) },
      u_intensity: { type: "f32", value: Math.max(0.05, options.intensity ?? 1.25) },
      u_softFadeDistance: { type: "f32", value: Math.max(0.01, options.softFadeDistance ?? 0.75) },
      u_depthEnabled: { type: "f32", value: options.depthEnabled ? 1 : 0 },
      u_depthLinearize: { type: "vec4", value: [options.near ?? 0.1, options.far ?? 250, 0, 0] },
      u_sceneDepth: { type: "texture2d", value: null }
    },
    transparent: true,
    depthWrite: false,
    blending: options.blend ?? "normal",
    side: "double"
  };
}

/* --- 8 Procedural GPU Elemental Spell Shaders (100% GLSL 300 es + WGSL Parity) --- */

const SPELL_COMMON_VERTEX_GLSL = /* glsl */ `
out vec2 vSpellUv;
out vec3 vSpellNormal;
out vec3 vSpellWorld;
out vec3 vSpellLocal;
out float vSpellViewZ;

void main() {
  vSpellUv = uv;
  vSpellLocal = position;
  vec3 displaced = position;
  float t = u_time * u_speed;
  if (u_distortion > 0.001) {
    float wave = sin(position.y * 5.0 - t * 4.2 + position.x * 3.7) * cos(position.z * 4.3 + t * 3.1);
    displaced += normal * (wave * u_distortion * 0.14);
  }
  vec4 world = modelMatrix * vec4(displaced, 1.0);
  vSpellWorld = world.xyz;
  vSpellNormal = normalize(normalMatrix * normal);
  vec4 viewPos = viewMatrix * world;
  vSpellViewZ = -viewPos.z;
  gl_Position = projectionMatrix * viewPos;
}
`;

const SPELL_COMMON_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_CLIP_PRELUDE}
struct SpellVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vSpellUv: vec2<f32>,
  @location(1) vSpellNormal: vec3<f32>,
  @location(2) vSpellWorld: vec3<f32>,
  @location(3) vSpellLocal: vec3<f32>,
  @location(4) vSpellViewZ: f32,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SpellVarying {
  var out: SpellVarying;
  out.vSpellUv = a_uv;
  out.vSpellLocal = a_position;
  var displaced = a_position;
  let t = aura.u_time * aura.u_speed;
  if (aura.u_distortion > 0.001) {
    let wave = sin(a_position.y * 5.0 - t * 4.2 + a_position.x * 3.7) * cos(a_position.z * 4.3 + t * 3.1);
    displaced = displaced + a_normal * (wave * aura.u_distortion * 0.14);
  }
  let world = aura.u_modelMatrix * vec4<f32>(displaced, 1.0);
  out.vSpellWorld = world.xyz;
  out.vSpellNormal = normalize(a3dMat3Vec(aura.u_normalMatrix, a_normal));
  let viewPos = aura.u_viewMatrix * world;
  out.vSpellViewZ = -viewPos.z;
  out.position = a3dRasterPos(aura.u_projectionMatrix * viewPos);
  return out;
}
`;

function wrapSpellFragmentGlsl(body: string): string {
  return /* glsl */ `
in vec2 vSpellUv;
in vec3 vSpellNormal;
in vec3 vSpellWorld;
in vec3 vSpellLocal;
in float vSpellViewZ;
out vec4 outColor;
${GLSL_NOISE_HELPERS}

void main() {
  vec3 N = normalize(vSpellNormal);
  vec3 V = normalize(cameraPosition - vSpellWorld);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 2.6);
  float t = u_time * u_speed;
  vec2 uv = vSpellUv;
  float softNear = smoothstep(0.05, max(u_softFadeDistance, 0.08), vSpellViewZ);
${body}
  outColor = vec4(spellColor * u_intensity * spellAlpha, spellAlpha);
}
`;
}

function wrapSpellFragmentWgsl(body: string): string {
  return /* wgsl */ `/* @aura3d-bindings */
${WGSL_NOISE_HELPERS}

@fragment fn fs_main(
  @location(0) vSpellUv: vec2<f32>,
  @location(1) vSpellNormal: vec3<f32>,
  @location(2) vSpellWorld: vec3<f32>,
  @location(3) vSpellLocal: vec3<f32>,
  @location(4) vSpellViewZ: f32
) -> @location(0) vec4<f32> {
  let N = normalize(vSpellNormal);
  let viewVec = aura.u_cameraPosition - vSpellWorld;
  let V = viewVec * inverseSqrt(max(dot(viewVec, viewVec), 1e-12));
  let ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  let fresnel = vfxPow(1.0 - ndotv, 2.6);
  let t = aura.u_time * aura.u_speed;
  let uv = vSpellUv;
  let _loc = vSpellLocal;
  let softNear = smoothstep(0.05, max(aura.u_softFadeDistance, 0.08), vSpellViewZ);
${body}
  return vec4<f32>(spellColor * aura.u_intensity * spellAlpha, spellAlpha);
}
`;
}

const ELEMENTAL_SPELL_SHADER_MAP: Readonly<Record<ElementalSpellKind, DualShaderStageSources>> = Object.freeze({
  "lightning-arc": Object.freeze({
    glsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_GLSL,
      fragment: wrapSpellFragmentGlsl(/* glsl */ `
  float jitter = (vfxFbm2(vec2(uv.x * 7.5 - t * 5.2, floor(t * 14.0) * 0.37)) - 0.5) * (0.68 * u_distortion + 0.15);
  float distMain = abs((uv.y - 0.5) + jitter);
  float branch = abs((uv.y - 0.5) - jitter * 1.45 + 0.14 * sin(uv.x * 19.0 + t * 11.0));
  float boltCore = exp(-distMain * 26.0) + 0.45 * exp(-branch * 34.0);
  float corona = exp(-distMain * 6.5) * (0.6 + 0.4 * sin(t * 28.0 + uv.x * 16.0));
  float endTaper = smoothstep(0.0, 0.08, uv.x) * (1.0 - smoothstep(0.92, 1.0, uv.x));
  vec3 spellColor = mix(u_primaryColor, u_coreColor, clamp(boltCore, 0.0, 1.0)) * (boltCore * 1.8 + corona * 0.9);
  float spellAlpha = clamp((boltCore + corona * 0.7) * endTaper * softNear, 0.0, 1.0);
  if (spellAlpha <= 0.005) discard;
`)
    }),
    wgsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_WGSL,
      fragment: wrapSpellFragmentWgsl(/* wgsl */ `
  let jitter = (vfxFbm2(vec2<f32>(uv.x * 7.5 - t * 5.2, floor(t * 14.0) * 0.37)) - 0.5) * (0.68 * aura.u_distortion + 0.15);
  let distMain = abs((uv.y - 0.5) + jitter);
  let branch = abs((uv.y - 0.5) - jitter * 1.45 + 0.14 * sin(uv.x * 19.0 + t * 11.0));
  let boltCore = exp(-distMain * 26.0) + 0.45 * exp(-branch * 34.0);
  let corona = exp(-distMain * 6.5) * (0.6 + 0.4 * sin(t * 28.0 + uv.x * 16.0));
  let endTaper = smoothstep(0.0, 0.08, uv.x) * (1.0 - smoothstep(0.92, 1.0, uv.x));
  let spellColor = mix(aura.u_primaryColor, aura.u_coreColor, vec3<f32>(clamp(boltCore, 0.0, 1.0))) * (boltCore * 1.8 + corona * 0.9);
  let spellAlpha = clamp((boltCore + corona * 0.7) * endTaper * softNear, 0.0, 1.0);
  if (spellAlpha <= 0.005) { discard; }
`)
    })
  }),

  meteor: Object.freeze({
    glsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_GLSL,
      fragment: wrapSpellFragmentGlsl(/* glsl */ `
  float cracks = vfxFbm2(uv * 8.0 + vec2(t * 0.45, -t * 0.7));
  float magma = smoothstep(0.36, 0.72, cracks);
  float crust = 1.0 - magma;
  float bowShock = fresnel * (0.85 + 0.35 * vfxNoise2(uv * 14.0 - vec2(0.0, t * 5.0)));
  vec3 rock = vec3(0.07, 0.05, 0.045) * (0.45 + 0.55 * max(N.y, 0.0));
  vec3 lava = mix(u_primaryColor, u_coreColor, smoothstep(0.45, 0.95, cracks));
  vec3 spellColor = rock * crust + lava * (magma * 1.35 + bowShock * 1.45);
  float spellAlpha = clamp((0.88 + bowShock * 0.12) * softNear, 0.0, 1.0);
`)
    }),
    wgsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_WGSL,
      fragment: wrapSpellFragmentWgsl(/* wgsl */ `
  let cracks = vfxFbm2(uv * 8.0 + vec2<f32>(t * 0.45, -t * 0.7));
  let magma = smoothstep(0.36, 0.72, cracks);
  let crust = 1.0 - magma;
  let bowShock = fresnel * (0.85 + 0.35 * vfxNoise2(uv * 14.0 - vec2<f32>(0.0, t * 5.0)));
  let rock = vec3<f32>(0.07, 0.05, 0.045) * (0.45 + 0.55 * max(N.y, 0.0));
  let lava = mix(aura.u_primaryColor, aura.u_coreColor, vec3<f32>(smoothstep(0.45, 0.95, cracks)));
  let spellColor = rock * crust + lava * (magma * 1.35 + bowShock * 1.45);
  let spellAlpha = clamp((0.88 + bowShock * 0.12) * softNear, 0.0, 1.0);
`)
    })
  }),

  "ice-shard": Object.freeze({
    glsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_GLSL,
      fragment: wrapSpellFragmentGlsl(/* glsl */ `
  vec2 facetGrid = floor(uv * 10.0);
  float facetSparkle = vfxHash21(facetGrid);
  float frost = vfxFbm2(uv * 6.5 + vec2(0.0, t * 0.25));
  float sss = pow(ndotv, 1.6) * (0.55 + 0.45 * frost);
  float glint = pow(max(dot(reflect(-V, N), normalize(vec3(0.4, 0.8, 0.3))), 0.0), 24.0) * (0.5 + 0.5 * facetSparkle);
  vec3 spellColor = mix(u_primaryColor, u_coreColor, clamp(fresnel * 0.8 + glint, 0.0, 1.0)) * (0.55 + sss * 0.75 + glint * 1.6);
  float spellAlpha = clamp((0.62 + fresnel * 0.36) * softNear, 0.0, 0.96);
`)
    }),
    wgsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_WGSL,
      fragment: wrapSpellFragmentWgsl(/* wgsl */ `
  let facetGrid = floor(uv * 10.0);
  let facetSparkle = vfxHash21(facetGrid);
  let frost = vfxFbm2(uv * 6.5 + vec2<f32>(0.0, t * 0.25));
  let sss = vfxPow(ndotv, 1.6) * (0.55 + 0.45 * frost);
  let lightDir = normalize(vec3<f32>(0.4, 0.8, 0.3));
  let glint = vfxPow(max(dot(reflect(-V, N), lightDir), 0.0), 24.0) * (0.5 + 0.5 * facetSparkle);
  let spellColor = mix(aura.u_primaryColor, aura.u_coreColor, vec3<f32>(clamp(fresnel * 0.8 + glint, 0.0, 1.0))) * (0.55 + sss * 0.75 + glint * 1.6);
  let spellAlpha = clamp((0.62 + fresnel * 0.36) * softNear, 0.0, 0.96);
`)
    })
  }),

  "void-singularity": Object.freeze({
    glsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_GLSL,
      fragment: wrapSpellFragmentGlsl(/* glsl */ `
  float horizon = smoothstep(0.28, 0.52, ndotv);
  float ang = atan(vSpellLocal.z, vSpellLocal.x);
  float swirl = vfxFbm2(vec2(ang * 2.2 - t * 2.6, vSpellLocal.y * 4.5 + t * 1.4));
  float photonRing = exp(-pow((ndotv - 0.36) / 0.14, 2.0)) * (0.7 + 0.6 * swirl);
  vec3 accretion = mix(u_primaryColor, u_coreColor, clamp(photonRing + fresnel * 0.6, 0.0, 1.0));
  vec3 spellColor = mix(accretion * (photonRing * 2.2 + fresnel * 1.15), vec3(0.01, 0.004, 0.02), horizon);
  float spellAlpha = clamp((horizon * 0.96 + photonRing * 0.9 + fresnel * 0.7) * softNear, 0.0, 1.0);
`)
    }),
    wgsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_WGSL,
      fragment: wrapSpellFragmentWgsl(/* wgsl */ `
  let horizon = smoothstep(0.28, 0.52, ndotv);
  let ang = atan2(vSpellLocal.z, vSpellLocal.x);
  let swirl = vfxFbm2(vec2<f32>(ang * 2.2 - t * 2.6, vSpellLocal.y * 4.5 + t * 1.4));
  let ringDelta = (ndotv - 0.36) / 0.14;
  let photonRing = exp(-(ringDelta * ringDelta)) * (0.7 + 0.6 * swirl);
  let accretion = mix(aura.u_primaryColor, aura.u_coreColor, vec3<f32>(clamp(photonRing + fresnel * 0.6, 0.0, 1.0)));
  let spellColor = mix(accretion * (photonRing * 2.2 + fresnel * 1.15), vec3<f32>(0.01, 0.004, 0.02), vec3<f32>(horizon));
  let spellAlpha = clamp((horizon * 0.96 + photonRing * 0.9 + fresnel * 0.7) * softNear, 0.0, 1.0);
`)
    })
  }),

  "plasma-burst": Object.freeze({
    glsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_GLSL,
      fragment: wrapSpellFragmentGlsl(/* glsl */ `
  float pulse = 0.5 + 0.5 * sin(t * 5.0 - length(vSpellLocal) * 6.0);
  float filaments = vfxFbm2(uv * 9.0 + vec2(t * 1.8, -t * 2.4));
  float ridge = 1.0 - abs(filaments * 2.0 - 1.0);
  float hotArc = pow(clamp(ridge, 0.0, 1.0), 3.0);
  vec3 spellColor = mix(u_primaryColor, u_coreColor, clamp(hotArc + fresnel * 0.75, 0.0, 1.0)) * (0.55 + hotArc * 1.9 + fresnel * 1.2) * (0.8 + 0.3 * pulse);
  float spellAlpha = clamp((hotArc * 0.75 + fresnel * 0.85 + 0.18) * softNear, 0.0, 1.0);
  if (spellAlpha <= 0.004) discard;
`)
    }),
    wgsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_WGSL,
      fragment: wrapSpellFragmentWgsl(/* wgsl */ `
  let pulse = 0.5 + 0.5 * sin(t * 5.0 - length(vSpellLocal) * 6.0);
  let filaments = vfxFbm2(uv * 9.0 + vec2<f32>(t * 1.8, -t * 2.4));
  let ridge = 1.0 - abs(filaments * 2.0 - 1.0);
  let hotArc = vfxPow(clamp(ridge, 0.0, 1.0), 3.0);
  let spellColor = mix(aura.u_primaryColor, aura.u_coreColor, vec3<f32>(clamp(hotArc + fresnel * 0.75, 0.0, 1.0))) * (0.55 + hotArc * 1.9 + fresnel * 1.2) * (0.8 + 0.3 * pulse);
  let spellAlpha = clamp((hotArc * 0.75 + fresnel * 0.85 + 0.18) * softNear, 0.0, 1.0);
  if (spellAlpha <= 0.004) { discard; }
`)
    })
  }),

  "energy-ring": Object.freeze({
    glsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_GLSL,
      fragment: wrapSpellFragmentGlsl(/* glsl */ `
  vec2 p = uv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float waveA = exp(-pow((r - 0.74) / 0.11, 2.0));
  float waveB = exp(-pow((r - 0.46) / 0.08, 2.0)) * 0.65;
  float harmonic = 0.65 + 0.35 * sin(ang * 12.0 - t * 6.0) * cos(r * 18.0 - t * 8.0);
  float rings = (waveA + waveB) * harmonic;
  vec3 spellColor = mix(u_primaryColor, u_coreColor, clamp(waveA * 1.1, 0.0, 1.0)) * (rings * 1.65 + fresnel * 0.5);
  float spellAlpha = clamp(rings * smoothstep(1.0, 0.82, r) * softNear, 0.0, 1.0);
  if (spellAlpha <= 0.004) discard;
`)
    }),
    wgsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_WGSL,
      fragment: wrapSpellFragmentWgsl(/* wgsl */ `
  let p = uv * 2.0 - vec2<f32>(1.0);
  let r = length(p);
  let ang = atan2(p.y, p.x);
  let dA = (r - 0.74) / 0.11;
  let dB = (r - 0.46) / 0.08;
  let waveA = exp(-(dA * dA));
  let waveB = exp(-(dB * dB)) * 0.65;
  let harmonic = 0.65 + 0.35 * sin(ang * 12.0 - t * 6.0) * cos(r * 18.0 - t * 8.0);
  let rings = (waveA + waveB) * harmonic;
  let spellColor = mix(aura.u_primaryColor, aura.u_coreColor, vec3<f32>(clamp(waveA * 1.1, 0.0, 1.0))) * (rings * 1.65 + fresnel * 0.5);
  let spellAlpha = clamp(rings * smoothstep(1.0, 0.82, r) * softNear, 0.0, 1.0);
  if (spellAlpha <= 0.004) { discard; }
`)
    })
  }),

  "water-geyser": Object.freeze({
    glsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_GLSL,
      fragment: wrapSpellFragmentGlsl(/* glsl */ `
  float jet = vfxFbm2(vec2(uv.x * 6.0, uv.y * 5.0 - t * 3.8));
  float foam = smoothstep(0.46, 0.82, jet + uv.y * 0.32);
  float verticalEnv = smoothstep(0.0, 0.12, uv.y) * (1.0 - smoothstep(0.78, 1.0, uv.y));
  vec3 spellColor = mix(u_primaryColor * (0.65 + 0.45 * ndotv), u_coreColor, clamp(foam * 0.85 + fresnel * 0.55, 0.0, 1.0));
  float spellAlpha = clamp((0.35 + foam * 0.58 + fresnel * 0.3) * verticalEnv * softNear, 0.0, 0.95);
  if (spellAlpha <= 0.005) discard;
`)
    }),
    wgsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_WGSL,
      fragment: wrapSpellFragmentWgsl(/* wgsl */ `
  let jet = vfxFbm2(vec2<f32>(uv.x * 6.0, uv.y * 5.0 - t * 3.8));
  let foam = smoothstep(0.46, 0.82, jet + uv.y * 0.32);
  let verticalEnv = smoothstep(0.0, 0.12, uv.y) * (1.0 - smoothstep(0.78, 1.0, uv.y));
  let spellColor = mix(aura.u_primaryColor * (0.65 + 0.45 * ndotv), aura.u_coreColor, vec3<f32>(clamp(foam * 0.85 + fresnel * 0.55, 0.0, 1.0)));
  let spellAlpha = clamp((0.35 + foam * 0.58 + fresnel * 0.3) * verticalEnv * softNear, 0.0, 0.95);
  if (spellAlpha <= 0.005) { discard; }
`)
    })
  }),

  "wind-cyclone": Object.freeze({
    glsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_GLSL,
      fragment: wrapSpellFragmentGlsl(/* glsl */ `
  vec2 spiralUv = vec2(uv.x * 4.0 + uv.y * 2.6 - t * 2.2, uv.y * 5.0 - t * 1.4);
  float bands = vfxFbm2(spiralUv);
  float ribbon = smoothstep(0.38, 0.78, bands) * (0.5 + 0.5 * sin((uv.x + uv.y * 1.8) * 18.8495 - t * 9.0));
  float funnelFade = smoothstep(0.0, 0.14, uv.y) * (1.0 - smoothstep(0.84, 1.0, uv.y));
  vec3 spellColor = mix(u_primaryColor, u_coreColor, clamp(ribbon * 0.7 + fresnel * 0.5, 0.0, 1.0));
  float spellAlpha = clamp((ribbon * 0.75 + fresnel * 0.35) * funnelFade * softNear, 0.0, 0.88);
  if (spellAlpha <= 0.005) discard;
`)
    }),
    wgsl: Object.freeze({
      vertex: SPELL_COMMON_VERTEX_WGSL,
      fragment: wrapSpellFragmentWgsl(/* wgsl */ `
  let spiralUv = vec2<f32>(uv.x * 4.0 + uv.y * 2.6 - t * 2.2, uv.y * 5.0 - t * 1.4);
  let bands = vfxFbm2(spiralUv);
  let ribbon = smoothstep(0.38, 0.78, bands) * (0.5 + 0.5 * sin((uv.x + uv.y * 1.8) * 18.8495 - t * 9.0));
  let funnelFade = smoothstep(0.0, 0.14, uv.y) * (1.0 - smoothstep(0.84, 1.0, uv.y));
  let spellColor = mix(aura.u_primaryColor, aura.u_coreColor, vec3<f32>(clamp(ribbon * 0.7 + fresnel * 0.5, 0.0, 1.0)));
  let spellAlpha = clamp((ribbon * 0.75 + fresnel * 0.35) * funnelFade * softNear, 0.0, 0.88);
  if (spellAlpha <= 0.005) { discard; }
`)
    })
  })
});

export function getElementalSpellShaders(kind: ElementalSpellKind): DualShaderStageSources {
  const sources = ELEMENTAL_SPELL_SHADER_MAP[kind];
  if (!sources) {
    throw new RangeError(`Unsupported elemental spell "${String(kind)}"; expected one of ${ELEMENTAL_SPELL_KINDS.join(", ")}.`);
  }
  return sources;
}

export interface ElementalSpellShaderOptions {
  readonly primaryColor?: Vec3Tuple;
  readonly coreColor?: Vec3Tuple;
  readonly speed?: number;
  readonly intensity?: number;
  readonly distortion?: number;
  readonly softFadeDistance?: number;
  readonly blending?: "normal" | "additive";
}

export function createElementalSpellShaderSpec(
  kind: ElementalSpellKind,
  options: ElementalSpellShaderOptions = {}
): CustomMaterialShaderDescriptor {
  const preset = ELEMENTAL_SPELL_PRESETS[kind];
  if (!preset) {
    throw new RangeError(`Unsupported elemental spell "${String(kind)}"; expected one of ${ELEMENTAL_SPELL_KINDS.join(", ")}.`);
  }
  const sources = getElementalSpellShaders(kind);
  return {
    glsl: sources.glsl,
    wgsl: sources.wgsl,
    uniforms: {
      u_primaryColor: { type: "color3", value: [...(options.primaryColor ?? preset.primaryColor)] },
      u_coreColor: { type: "color3", value: [...(options.coreColor ?? preset.coreColor)] },
      u_speed: { type: "f32", value: Math.max(0, options.speed ?? preset.speed) },
      u_intensity: { type: "f32", value: Math.max(0.05, options.intensity ?? preset.intensity) },
      u_distortion: { type: "f32", value: clamp(options.distortion ?? preset.distortion, 0, 2) },
      u_softFadeDistance: { type: "f32", value: Math.max(0.01, options.softFadeDistance ?? 0.5) }
    },
    transparent: true,
    depthWrite: false,
    blending: options.blending ?? preset.blending,
    side: "double"
  };
}

/** Unified dual GLSL 300 es + WGSL Depth-Soft & Elemental Spell shader catalog. */
export const DepthSoftVfxShaders = Object.freeze({
  softParticle: DEPTH_SOFT_PARTICLE_SHADER_SOURCES,
  bladeSlash: BLADE_SLASH_SHADER_SOURCES,
  spells: ELEMENTAL_SPELL_SHADER_MAP,
  spellKinds: ELEMENTAL_SPELL_KINDS,
  spellPresets: ELEMENTAL_SPELL_PRESETS,
  getSpellShaders: getElementalSpellShaders,
  createSoftParticleSpec: createDepthSoftParticleShaderSpec,
  createBladeSlashSpec: createBladeSlashShaderSpec,
  createSpellSpec: createElementalSpellShaderSpec
});

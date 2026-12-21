/** Procedural meshes (spheres, leaves, shrubs, posts, discs) the 6.4.2 world handlers instance. */
import { Geometry } from "@aura3d/rendering";
import { buildIndexedPbrGeometry } from "./shared.js";

/* -------------------------------------------------------------------------- */
/* Procedural Sculpted Low-Poly Botanical, Crystal & Prop Meshes              */
/* -------------------------------------------------------------------------- */

export function createUvSphereGeometry(radius: number, segU: number, segV: number): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  for (let v = 0; v <= segV; v += 1) {
    const theta = (v / segV) * Math.PI;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    for (let u = 0; u <= segU; u += 1) {
      const phi = (u / segU) * Math.PI * 2;
      const nx = Math.cos(phi) * sinT;
      const ny = cosT;
      const nz = Math.sin(phi) * sinT;
      pos.push(nx * radius, ny * radius, nz * radius);
      norm.push(nx, ny, nz);
    }
  }
  const stride = segU + 1;
  for (let v = 0; v < segV; v += 1) {
    for (let u = 0; u < segU; u += 1) {
      const a = v * stride + u;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Sculpted curved V-cambered leaf / sakura petal card (6 verts, 4 tris). */
export function createCurvedLeafGeometry(): Geometry {
  const positions = new Float32Array([
     0.0,   0.0,  -0.55, // 0: stem base
     0.0,   0.07, -0.05, // 1: midrib ridge
     0.0,  -0.02,  0.58, // 2: leaf tip (gently recurved)
    -0.36,  0.02, -0.08, // 3: left lobe
     0.36,  0.02, -0.08, // 4: right lobe
     0.0,   0.04,  0.24  // 5: upper midrib
  ]);
  const normals = new Float32Array([
     0.0,  0.96, -0.26,
     0.0,  1.0,   0.0,
     0.0,  0.92,  0.38,
    -0.28, 0.96,  0.0,
     0.28, 0.96,  0.0,
     0.0,  0.99,  0.14
  ]);
  const indices = new Uint16Array([
    0, 3, 1,  0, 1, 4,
    1, 3, 5,  1, 5, 4,
    5, 3, 2,  5, 2, 4
  ]);
  return buildIndexedPbrGeometry(positions, normals, indices);
}

/** Sculpted 6-frond arched woodland fern rosette grounded at y = 0. */
export function createFernRosetteGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const fronds = 6;
  for (let f = 0; f < fronds; f += 1) {
    const angle = (f / fronds) * Math.PI * 2 + (f % 2) * 0.22;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const tx = -sa, tz = ca;
    const len = 0.58 + (f % 3) * 0.09;
    const archH = 0.34 + (f % 2) * 0.08;
    const base = pos.length / 3;

    // 4 spine stations with left/right leaflet pairs forming a tapering arched frond.
    const stations: readonly (readonly [number, number, number])[] = [
      [0.02, 0.01, 0.04],
      [len * 0.38, archH * 0.78, 0.14],
      [len * 0.74, archH * 0.92, 0.11],
      [len, archH * 0.42, 0.01]
    ];
    for (let s = 0; s < stations.length; s += 1) {
      const [r, y, halfW] = stations[s]!;
      const cx = ca * r, cz = sa * r;
      pos.push(cx - tx * halfW, y, cz - tz * halfW);
      norm.push(ca * 0.25 - tx * 0.2, 0.92, sa * 0.25 - tz * 0.2);
      pos.push(cx + tx * halfW, y, cz + tz * halfW);
      norm.push(ca * 0.25 + tx * 0.2, 0.92, sa * 0.25 + tz * 0.2);
    }
    for (let s = 0; s < stations.length - 1; s += 1) {
      const v0 = base + s * 2;
      idx.push(v0, v0 + 2, v0 + 1, v0 + 1, v0 + 2, v0 + 3);
    }
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Organic 3-lobe faceted shrub / woodland bush seated at y = 0. */
export function createShrubClusterGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const lobes: readonly (readonly [number, number, number, number, number])[] = [
    [0, 0.36, 0, 0.50, 0.38],
    [-0.28, 0.26, 0.18, 0.34, 0.28],
    [0.26, 0.28, -0.16, 0.36, 0.30]
  ];
  const segU = 7, segV = 5;
  for (let l = 0; l < lobes.length; l += 1) {
    const [ox, oy, oz, rx, ry] = lobes[l]!;
    const base = pos.length / 3;
    for (let v = 0; v <= segV; v += 1) {
      const theta = (v / segV) * Math.PI;
      const sinT = Math.sin(theta), cosT = Math.cos(theta);
      for (let u = 0; u <= segU; u += 1) {
        const phi = (u / segU) * Math.PI * 2;
        const wobble = 1 + 0.14 * Math.sin(phi * 3 + l * 1.9) * Math.cos(theta * 2 + l);
        const nx = Math.cos(phi) * sinT;
        const ny = cosT;
        const nz = Math.sin(phi) * sinT;
        pos.push(ox + nx * rx * wobble, Math.max(0, oy + ny * ry * wobble), oz + nz * rx * wobble);
        norm.push(nx, ny, nz);
      }
    }
    const stride = segU + 1;
    for (let v = 0; v < segV; v += 1) {
      for (let u = 0; u < segU; u += 1) {
        const a = base + v * stride + u;
        idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
      }
    }
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Hanging leafy ivy tendril strip hanging down from y = 0 to y = -1. */
export function createIvyTendrilGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const pairs = 5;
  for (let i = 0; i < pairs; i += 1) {
    const y0 = -(i / pairs);
    const y1 = -((i + 1) / pairs);
    const sway = Math.sin(i * 1.3) * 0.04;
    const base = pos.length / 3;
    const w = 0.065 * (1 - i * 0.08);
    pos.push(sway - w, y0, 0, sway + w, y0, 0, sway - w * 0.85, y1, 0.03, sway + w * 0.85, y1, -0.03);
    norm.push(0, 0.15, 0.98, 0, 0.15, 0.98, 0, 0.15, 0.98, 0, 0.15, 0.98);
    idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Sculpted 5-petal wildflower blossom cup on a slender stem, grounded at y = 0..1. */
export function createWildflowerBlossomGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  // Slender crossed stem planes (0..0.84)
  const addQuad = (
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    p2: readonly [number, number, number],
    p3: readonly [number, number, number],
    n: readonly [number, number, number]
  ): void => {
    const b = pos.length / 3;
    pos.push(...p0, ...p1, ...p2, ...p3);
    norm.push(...n, ...n, ...n, ...n);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  addQuad([-0.022, 0, 0], [0.022, 0, 0], [0.016, 0.86, 0], [-0.016, 0.86, 0], [0, 0.2, 0.98]);
  addQuad([0, 0, -0.022], [0, 0, 0.022], [0, 0.86, 0.016], [0, 0.86, -0.016], [0.98, 0.2, 0]);

  // 5 radiating cupped petals at y = 0.86..1.0
  const petals = 5;
  const petalLen = 0.24;
  const petalHalfW = 0.085;
  for (let p = 0; p < petals; p += 1) {
    const a = (p / petals) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const tx = -sa, tz = ca;
    const base = pos.length / 3;
    pos.push(
      0, 0.85, 0,
      ca * petalLen * 0.52 - tx * petalHalfW, 0.93, sa * petalLen * 0.52 - tz * petalHalfW,
      ca * petalLen, 0.99, sa * petalLen,
      ca * petalLen * 0.52 + tx * petalHalfW, 0.93, sa * petalLen * 0.52 + tz * petalHalfW
    );
    const nx = ca * 0.35, ny = 0.93, nz = sa * 0.35;
    norm.push(0, 1, 0, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** 4-blade radiating grass tuft grounded at y = 0..0.55. */
export function createGrassTuftGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const blades = 4;
  for (let i = 0; i < blades; i += 1) {
    const a = (i / blades) * Math.PI * 2 + 0.3;
    const ca = Math.cos(a), sa = Math.sin(a);
    const tx = -sa, tz = ca;
    const h = 0.42 + (i % 2) * 0.14;
    const lean = 0.16 + (i % 3) * 0.05;
    const base = pos.length / 3;
    pos.push(
      -tx * 0.055, 0, -tz * 0.055,
       tx * 0.055, 0,  tz * 0.055,
      ca * lean * 0.45 - tx * 0.032, h * 0.58, sa * lean * 0.45 - tz * 0.032,
      ca * lean * 0.45 + tx * 0.032, h * 0.58, sa * lean * 0.45 + tz * 0.032,
      ca * lean, h, sa * lean
    );
    norm.push(ca * 0.3, 0.95, sa * 0.3, ca * 0.3, 0.95, sa * 0.3, ca * 0.4, 0.9, sa * 0.4, ca * 0.4, 0.9, sa * 0.4, ca * 0.5, 0.85, sa * 0.5);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Tiny diamond crystal facet for sparkling snow / sunlit quartz glints. */
export function createCrystalGlintGeometry(radius: number): Geometry {
  const r = radius;
  const h = radius * 0.8;
  const positions = new Float32Array([
    0, h, 0,
    r, 0, 0,
    0, 0, r,
    -r, 0, 0,
    0, 0, -r,
    0, -h * 0.4, 0
  ]);
  const normals = new Float32Array([
    0, 1, 0,
    1, 0.3, 0,
    0, 0.3, 1,
    -1, 0.3, 0,
    0, 0.3, -1,
    0, -1, 0
  ]);
  const indices = new Uint16Array([
    0, 2, 1,  0, 3, 2,  0, 4, 3,  0, 1, 4,
    5, 1, 2,  5, 2, 3,  5, 3, 4,  5, 4, 1
  ]);
  return buildIndexedPbrGeometry(positions, normals, indices);
}

/** Faceted mossy granite boulder seated cleanly at y = 0. */
export function createBoulderGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const segU = 8, segV = 5;
  for (let v = 0; v <= segV; v += 1) {
    const theta = (v / segV) * Math.PI;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    for (let u = 0; u <= segU; u += 1) {
      const phi = (u / segU) * Math.PI * 2;
      const facet = 0.82 + 0.22 * Math.sin(phi * 2.0 + 0.6) * Math.sin(theta * 2.0) + 0.1 * Math.cos(phi * 3.0);
      const nx = Math.cos(phi) * sinT;
      const ny = cosT;
      const nz = Math.sin(phi) * sinT;
      const y = Math.max(-0.08, (ny * 0.68 + 0.48) * facet);
      pos.push(nx * 0.92 * facet, y, nz * 0.85 * facet);
      norm.push(nx, ny, nz);
    }
  }
  const stride = segU + 1;
  for (let v = 0; v < segV; v += 1) {
    for (let u = 0; u < segU; u += 1) {
      const a = v * stride + u;
      idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
    }
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Stylized layered conifer/biome tree with grounded trunk + 3 tiered canopy cones (y = 0..3.6). */
export function createBiomeTreeGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const sides = 7;

  // Trunk cylinder (y = 0..1.1)
  const trunkBase = pos.length / 3;
  for (let i = 0; i <= sides; i += 1) {
    const a = (i / sides) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    pos.push(ca * 0.16, 0, sa * 0.16, ca * 0.11, 1.15, sa * 0.11);
    norm.push(ca, 0.08, sa, ca, 0.08, sa);
  }
  for (let i = 0; i < sides; i += 1) {
    const v0 = trunkBase + i * 2;
    idx.push(v0, v0 + 1, v0 + 2, v0 + 2, v0 + 1, v0 + 3);
  }

  // 3 stacked canopy tiers
  const tiers: readonly (readonly [number, number, number])[] = [
    [0.95, 2.25, 1.15],
    [1.65, 2.95, 0.90],
    [2.35, 3.65, 0.62]
  ];
  for (const [yBot, yTop, rad] of tiers) {
    const tipIndex = pos.length / 3;
    pos.push(0, yTop, 0);
    norm.push(0, 1, 0);
    const ringStart = pos.length / 3;
    for (let i = 0; i <= sides; i += 1) {
      const a = (i / sides) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      pos.push(ca * rad, yBot, sa * rad);
      norm.push(ca * 0.78, 0.62, sa * 0.78);
    }
    for (let i = 0; i < sides; i += 1) {
      idx.push(tipIndex, ringStart + i + 1, ringStart + i);
    }
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Unit box grounded at y = 0..1 for fence posts/rails/structures. */
export function createUnitPostGeometry(w: number, h: number, d: number, centeredY = false): Geometry {
  const hw = w * 0.5, hd = d * 0.5;
  const y0 = centeredY ? -h * 0.5 : 0;
  const y1 = centeredY ? h * 0.5 : h;
  const faces: readonly (readonly [readonly [number, number, number], readonly (readonly [number, number, number])[]])[] = [
    [[0, 0, 1], [[-hw, y0, hd], [hw, y0, hd], [hw, y1, hd], [-hw, y1, hd]]],
    [[0, 0, -1], [[hw, y0, -hd], [-hw, y0, -hd], [-hw, y1, -hd], [hw, y1, -hd]]],
    [[1, 0, 0], [[hw, y0, hd], [hw, y0, -hd], [hw, y1, -hd], [hw, y1, hd]]],
    [[-1, 0, 0], [[-hw, y0, -hd], [-hw, y0, hd], [-hw, y1, hd], [-hw, y1, -hd]]],
    [[0, 1, 0], [[-hw, y1, hd], [hw, y1, hd], [hw, y1, -hd], [-hw, y1, -hd]]],
    [[0, -1, 0], [[-hw, y0, -hd], [hw, y0, -hd], [hw, y0, hd], [-hw, y0, hd]]]
  ];
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  for (const [n, verts] of faces) {
    const b = pos.length / 3;
    for (const v of verts) {
      pos.push(v[0], v[1], v[2]);
      norm.push(n[0], n[1], n[2]);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Flat annular/solid disc grounded in XZ plane for scorch decals or ground rings. */
export function createDiscGeometry(radius: number, segments = 24): Geometry {
  const pos: number[] = [0, 0, 0];
  const norm: number[] = [0, 1, 0];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    pos.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
    norm.push(0, 1, 0);
  }
  for (let i = 1; i <= segments; i += 1) {
    idx.push(0, i + 1, i);
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

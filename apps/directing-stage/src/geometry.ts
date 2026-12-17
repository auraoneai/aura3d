import { geometry, type AuraCustomGeometrySpec } from "@aura3d/engine";
import {
  bakeMeshCavityAO,
  bevelBoxMesh,
  latheMesh,
  mergeRawMeshes,
  paintMeshColors,
  transformMesh,
  tubeSweepMesh,
  type RawMesh,
  type V3,
  type V4
} from "@aura3d/engine/sculpt";
import { WATER_Y } from "./shaders";

export const BRIDGE_Z = 2.5;
export const BRIDGE_HALF_LEN = 8.8;
export const BRIDGE_HALF_W = 1.75;
export const SHRINE_POS = [9.8, 0, 3.8] as const;
export const VIADUCT_Z = -27.0;
export const WATERFALL_Z = -44.2;

export function riverCenterX(z: number): number {
  const dz = z - BRIDGE_Z;
  return Math.sin(dz * 0.055) * 4.4 + Math.sin(dz * 0.024) * 1.6;
}

export function riverHalfWidth(z: number): number {
  const pool = z < -34 ? Math.min(3.6, (-34 - z) * 0.34) : 0;
  return 4.3 + Math.sin(z * 0.065) * 0.55 + pool;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function valleyHeight(x: number, z: number): number {
  const rx = riverCenterX(z);
  const hw = riverHalfWidth(z);
  const dx = Math.abs(x - rx);

  const hills =
    Math.sin(x * 0.092 + 0.5) * Math.cos(z * 0.082 - 0.3) * 0.68 +
    Math.sin(x * 0.21 - z * 0.16) * 0.24;

  const bankT = smoothstep(hw * 0.52, hw + 3.4, dx);
  let y = -1.95 + bankT * (3.65 + hills * 0.85);

  const shrineDist = Math.hypot(x - SHRINE_POS[0], z - SHRINE_POS[2]);
  const shrinePad = 1 - smoothstep(2.6, 6.4, shrineDist);
  y = y * (1 - shrinePad * 0.72) + 2.55 * (shrinePad * 0.72);

  const abutL = 1 - smoothstep(1.8, 5.2, Math.hypot(x + BRIDGE_HALF_LEN, z - BRIDGE_Z));
  const abutR = 1 - smoothstep(1.8, 5.2, Math.hypot(x - BRIDGE_HALF_LEN, z - BRIDGE_Z));
  const abut = Math.max(abutL, abutR);
  y = y * (1 - abut * 0.78) + 2.18 * (abut * 0.78);

  const cliffT = smoothstep(14.5, 42.0, dx);
  const terrace = Math.sin(dx * 0.42 + Math.sin(z * 0.12) * 1.4) * 0.65;
  const crag = Math.sin(x * 0.15 + z * 0.11) * 1.15 + Math.cos(z * 0.19 - x * 0.08) * 0.75;
  y += Math.pow(cliffT, 1.38) * 17.5 + cliffT * (terrace + crag);

  const headT = smoothstep(-40.5, -49.5, z);
  const notch = 1 - smoothstep(1.8, 5.6, Math.abs(x - riverCenterX(WATERFALL_Z)));
  y += Math.pow(headT, 1.25) * (17.2 - notch * 2.2) + headT * Math.sin(x * 0.25) * 0.85;

  const poolDist = Math.hypot(x - riverCenterX(WATERFALL_Z), z - (WATERFALL_Z + 2.8));
  const poolMask = 1 - smoothstep(3.2, 7.2, poolDist);
  y = y * (1 - poolMask * 0.85) + -1.85 * (poolMask * 0.85);

  return y;
}

export function bridgeDeckY(x: number): number {
  const t = Math.max(-1, Math.min(1, x / BRIDGE_HALF_LEN));
  return 2.18 + Math.cos(t * Math.PI * 0.5) * 0.88;
}

export function isOnBridge(x: number, z: number): boolean {
  return Math.abs(x) <= BRIDGE_HALF_LEN + 0.4 && Math.abs(z - BRIDGE_Z) <= BRIDGE_HALF_W;
}

export function isInWater(x: number, z: number): boolean {
  if (isOnBridge(x, z)) return false;
  return valleyHeight(x, z) < WATER_Y - 0.10;
}

export function surfaceHeight(x: number, z: number): number {
  const gy = valleyHeight(x, z);
  if (Math.abs(x) <= BRIDGE_HALF_LEN + 0.8 && Math.abs(z - BRIDGE_Z) <= BRIDGE_HALF_W + 0.35) {
    const bx = 1 - smoothstep(BRIDGE_HALF_LEN - 0.5, BRIDGE_HALF_LEN + 0.8, Math.abs(x));
    const bz = 1 - smoothstep(BRIDGE_HALF_W - 0.25, BRIDGE_HALF_W + 0.35, Math.abs(z - BRIDGE_Z));
    const blend = bx * bz;
    const bridged = Math.max(gy, gy * (1 - blend) + (bridgeDeckY(x) + 0.14) * blend);
    if (blend > 0.15) return bridged;
  }
  return Math.max(gy, WATER_Y - 0.44);
}

// Continuous weathered warm limestone + lower mossy dampness vertex-color sampler (zero flat stripes!)
function weatheredLimestone(pos: V3, norm: V3, baseMossY: number): V3 {
  const n1 = Math.sin(pos[0] * 0.55 + pos[1] * 0.38) * Math.cos(pos[2] * 0.62 - pos[0] * 0.29) * 0.5 + 0.5;
  const n2 = Math.sin(pos[0] * 1.65 - pos[1] * 1.15 + pos[2] * 0.9) * 0.5 + 0.5;
  const warm = 0.45 + 0.40 * n1 + 0.15 * n2;
  let r = 0.58 + warm * 0.19;
  let g = 0.53 + warm * 0.17;
  let b = 0.44 + warm * 0.14;
  // Subtle damp moss near water/bases and upward crevices
  const moss = (1 - smoothstep(baseMossY - 0.6, baseMossY + 2.6, pos[1])) * (0.42 + 0.45 * n1)
    + Math.max(0, norm[1]) * smoothstep(0.55, 0.92, n2) * 0.16;
  const m = Math.max(0, Math.min(0.65, moss));
  r = r * (1 - m) + 0.34 * m;
  g = g * (1 - m) + 0.41 * m;
  b = b * (1 - m) + 0.29 * m;
  return [r, g, b];
}

// Smooth, watertight extruded curved masonry arch + solid spandrel wall + curved barrel soffit (ZERO jagged teeth!)
function buildArchSpanMesh(opts: {
  cx: number; zCenter: number; halfSpan: number; depthZ: number;
  springY: number; crownY: number; topY: (x: number) => number; segs?: number;
}): RawMesh {
  const segs = opts.segs ?? 22;
  const hz = opts.depthZ * 0.5;
  const ry = opts.crownY - opts.springY;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushQuad = (a: V3, b: V3, c: V3, d: V3, n: V3, u0: number, u1: number) => {
    const base = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    for (let k = 0; k < 4; k += 1) normals.push(...n);
    uvs.push(u0, 0, u1, 0, u1, 1, u0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let i = 0; i < segs; i += 1) {
    const u0 = i / segs, u1 = (i + 1) / segs;
    const a0 = u0 * Math.PI, a1 = u1 * Math.PI;
    const x0 = opts.cx - Math.cos(a0) * opts.halfSpan;
    const x1 = opts.cx - Math.cos(a1) * opts.halfSpan;
    const y0 = opts.springY + Math.sin(a0) * ry;
    const y1 = opts.springY + Math.sin(a1) * ry;
    const t0 = opts.topY(x0), t1 = opts.topY(x1);
    const zF = opts.zCenter + hz, zB = opts.zCenter - hz;

    // Front (+Z) and back (-Z) continuous spandrel faces
    pushQuad([x0, y0, zF], [x1, y1, zF], [x1, t1, zF], [x0, t0, zF], [0, 0, 1], u0, u1);
    pushQuad([x1, y1, zB], [x0, y0, zB], [x0, t0, zB], [x1, t1, zB], [0, 0, -1], u0, u1);

    // Smooth curved underside barrel-vault soffit (inward radial normal pointing toward arch center)
    const am = (a0 + a1) * 0.5;
    const nx = Math.cos(am), ny = -Math.sin(am);
    const nl = Math.hypot(nx, ny) || 1;
    pushQuad([x0, y0, zB], [x1, y1, zB], [x1, y1, zF], [x0, y0, zF], [nx / nl, ny / nl, 0], u0, u1);
  }
  return { positions, normals, uvs, indices };
}

export function buildTerrainGeometry(segs = 96): AuraCustomGeometrySpec {
  const minX = -62, maxX = 62, minZ = -58, maxZ = 48;
  const cols = segs + 1;
  const vCount = cols * cols;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  const colors = new Float32Array(vCount * 4);
  const indices = new Uint32Array(segs * segs * 6);
  const eps = 0.45;

  for (let iz = 0; iz <= segs; iz += 1) {
    const vz = iz / segs;
    const z = minZ + (maxZ - minZ) * vz;
    for (let ix = 0; ix <= segs; ix += 1) {
      const vx = ix / segs;
      const x = minX + (maxX - minX) * vx;
      const y = valleyHeight(x, z);
      const idx = iz * cols + ix;
      positions[idx * 3] = x; positions[idx * 3 + 1] = y; positions[idx * 3 + 2] = z;

      const hx = valleyHeight(x + eps, z) - valleyHeight(x - eps, z);
      const hz = valleyHeight(x, z + eps) - valleyHeight(x, z - eps);
      const nx = -hx, ny = 2 * eps, nz = -hz;
      const nl = Math.hypot(nx, ny, nz) || 1;
      normals[idx * 3] = nx / nl; normals[idx * 3 + 1] = ny / nl; normals[idx * 3 + 2] = nz / nl;
      uvs[idx * 2] = vx; uvs[idx * 2 + 1] = vz;

      const rx = riverCenterX(z), hw = riverHalfWidth(z);
      const bank = 1 - smoothstep(hw * 0.72, hw + 2.6, Math.abs(x - rx));
      const trailToBridge = (1 - smoothstep(1.3, 3.0, Math.abs(z - BRIDGE_Z))) * (1 - smoothstep(8.0, 16.5, Math.abs(x)));
      const trailShrine = 1 - smoothstep(1.4, 3.6, Math.hypot(x - SHRINE_POS[0], z - SHRINE_POS[2]));
      colors[idx * 4] = Math.max(0, Math.min(1, Math.max(trailToBridge * 0.7, trailShrine * 0.85)));
      colors[idx * 4 + 1] = 1 - bank;
      colors[idx * 4 + 2] = bank;
      colors[idx * 4 + 3] = 1;
    }
  }
  let o = 0;
  for (let iz = 0; iz < segs; iz += 1) {
    for (let ix = 0; ix < segs; ix += 1) {
      const a = iz * cols + ix, b = a + 1, c = a + cols, d = c + 1;
      indices[o++] = a; indices[o++] = c; indices[o++] = b;
      indices[o++] = b; indices[o++] = c; indices[o++] = d;
    }
  }
  return geometry.define({ positions, normals, uvs, colors, indices });
}

export function buildRiverGeometry(lengthSegs = 88, widthSegs = 14): AuraCustomGeometrySpec {
  const zMin = -46.5, zMax = 47.0;
  const stride = widthSegs + 1;
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let i = 0; i <= lengthSegs; i += 1) {
    const u = i / lengthSegs, z = zMin + (zMax - zMin) * u;
    const cx = riverCenterX(z), hw = riverHalfWidth(z) * 1.38;
    for (let j = 0; j <= widthSegs; j += 1) {
      const v = j / widthSegs;
      positions.push(cx + (v * 2 - 1) * hw, WATER_Y, z);
      normals.push(0, 1, 0);
      uvs.push(u * 16, v);
    }
  }
  for (let i = 0; i < lengthSegs; i += 1) {
    for (let j = 0; j < widthSegs; j += 1) {
      const a = i * stride + j, b = a + 1, c = a + stride, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  return geometry.define({ positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs), indices: Uint16Array.from(indices) });
}

export function buildWaterfallGeometry(): AuraCustomGeometrySpec {
  const wfX = riverCenterX(WATERFALL_Z);
  const cols = 16, rows = 20, stride = cols + 1;
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let r = 0; r <= rows; r += 1) {
    const v = r / rows, drop = 1 - v;
    const y = -0.3 + v * 15.6;
    const z = WATERFALL_Z - 1.2 + Math.pow(drop, 0.72) * 3.1;
    const halfW = 2.6 + drop * 1.65;
    for (let c = 0; c <= cols; c += 1) {
      const u = c / cols;
      positions.push(wfX + (u * 2 - 1) * halfW, y, z + Math.sin(u * Math.PI) * 0.55);
      normals.push(0, 0.14, 0.99);
      uvs.push(u, v);
    }
  }
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = r * stride + c, b = a + 1, d = a + stride, e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }
  return geometry.define({ positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs), indices: Uint16Array.from(indices) });
}

// Soft-feathered crossed spray mist cards + horizontal plunge-pool foam ring (replaces opaque white ovals!)
export function buildWaterfallMistGeometry(): AuraCustomGeometrySpec {
  const wfX = riverCenterX(WATERFALL_Z);
  const baseZ = WATERFALL_Z + 1.9;
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];

  const addCard = (cx: number, cy: number, cz: number, hw: number, hh: number, yaw: number) => {
    const base = positions.length / 3;
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    positions.push(
      cx - ca * hw, cy - hh, cz - sa * hw,
      cx + ca * hw, cy - hh, cz + sa * hw,
      cx + ca * hw, cy + hh, cz + sa * hw,
      cx - ca * hw, cy + hh, cz - sa * hw
    );
    for (let k = 0; k < 4; k += 1) normals.push(-sa, 0, ca);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  // Horizontal plunge-pool foam ring on water surface (normal.y = 1 flags ring mode in shader)
  const rBase = positions.length / 3;
  const rx = 5.6, rz = 4.6, ry = WATER_Y + 0.05;
  positions.push(wfX - rx, ry, baseZ - rz, wfX + rx, ry, baseZ - rz, wfX + rx, ry, baseZ + rz, wfX - rx, ry, baseZ + rz);
  for (let k = 0; k < 4; k += 1) normals.push(0, 1, 0);
  uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
  indices.push(rBase, rBase + 3, rBase + 2, rBase, rBase + 2, rBase + 1);

  // Soft billowing spray plume cards angled cleanly at plunge base
  addCard(wfX, 1.9, baseZ + 0.6, 5.4, 2.5, 0.0);
  addCard(wfX - 1.8, 1.5, baseZ + 1.1, 3.8, 2.0, 0.28);
  addCard(wfX + 1.8, 1.5, baseZ + 1.1, 3.8, 2.0, -0.28);
  addCard(wfX, 2.5, baseZ - 0.2, 4.4, 2.7, 0.52);

  return geometry.define({ positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs), indices: Uint16Array.from(indices) });
}

export function buildViaductGeometry(): AuraCustomGeometrySpec {
  const parts: RawMesh[] = [];
  const deckY = 11.4, spanCount = 5, spanW = 12.0, pierW = 2.4;
  const startX = -((spanCount * spanW) * 0.5);

  // Solid masonry piers rooted deep below canyon floor + chamfered impost caps
  for (let i = 0; i <= spanCount; i += 1) {
    const px = startX + i * spanW;
    const groundY = Math.min(valleyHeight(px, VIADUCT_Z) - 2.6, -2.8);
    const h = deckY - 0.2 - groundY;
    parts.push(transformMesh(bevelBoxMesh(pierW, h, 3.7, 0.10), { pos: [px, groundY + h * 0.5, VIADUCT_Z] }));
    parts.push(transformMesh(bevelBoxMesh(pierW + 0.85, 2.8, 4.45, 0.14), { pos: [px, groundY + 1.6, VIADUCT_Z] }));
    parts.push(transformMesh(bevelBoxMesh(pierW + 0.42, 0.48, 4.1, 0.08), { pos: [px, deckY - 5.4, VIADUCT_Z] }));
  }

  // Smooth continuous extruded semicircular arches + solid spandrel walls + centered keystones
  const archHalf = (spanW - pierW) * 0.5 + 0.05;
  for (let i = 0; i < spanCount; i += 1) {
    const cx = startX + (i + 0.5) * spanW;
    parts.push(buildArchSpanMesh({
      cx, zCenter: VIADUCT_Z, halfSpan: archHalf, depthZ: 3.55,
      springY: deckY - 5.4, crownY: deckY - 1.1, topY: () => deckY - 0.2, segs: 20
    }));
    // Clean centered chamfered keystone at arch crown (strictly level!)
    parts.push(transformMesh(bevelBoxMesh(0.75, 0.92, 3.82, 0.07), { pos: [cx, deckY - 0.82, VIADUCT_Z] }));
  }

  // Continuous molded stringcourse cornice & weathered limestone parapets
  const totalLen = spanCount * spanW + 8.0;
  parts.push(transformMesh(bevelBoxMesh(totalLen, 0.72, 4.25, 0.10), { pos: [0, deckY + 0.08, VIADUCT_Z] }));
  parts.push(transformMesh(bevelBoxMesh(totalLen, 0.92, 0.40, 0.06), { pos: [0, deckY + 0.84, VIADUCT_Z + 1.84] }));
  parts.push(transformMesh(bevelBoxMesh(totalLen, 0.92, 0.40, 0.06), { pos: [0, deckY + 0.84, VIADUCT_Z - 1.84] }));
  parts.push(transformMesh(bevelBoxMesh(totalLen + 0.2, 0.18, 0.54, 0.04), { pos: [0, deckY + 1.34, VIADUCT_Z + 1.84] }));
  parts.push(transformMesh(bevelBoxMesh(totalLen + 0.2, 0.18, 0.54, 0.04), { pos: [0, deckY + 1.34, VIADUCT_Z - 1.84] }));

  return mergeRawMeshes(parts.map((p) => bakeMeshCavityAO(paintMeshColors(p, (pos, norm) => weatheredLimestone(pos, norm, 1.4)), 0.22)));
}

export function buildBridgeGeometry(): AuraCustomGeometrySpec {
  const parts: RawMesh[] = [];
  const segs = 18;

  // Seamless continuous masonry arch + curved spandrel wall spanning the gorge river (ZERO jagged teeth!)
  parts.push(buildArchSpanMesh({
    cx: 0, zCenter: BRIDGE_Z, halfSpan: BRIDGE_HALF_LEN - 1.4, depthZ: BRIDGE_HALF_W * 1.92,
    springY: -1.1, crownY: 2.66, topY: (x) => bridgeDeckY(x) - 0.02, segs: 24
  }));
  // Single clean chamfered keystone centered at crown
  parts.push(transformMesh(bevelBoxMesh(0.58, 0.62, BRIDGE_HALF_W * 2.04, 0.05), { pos: [0, 2.76, BRIDGE_Z] }));

  // Smooth curved flagstone deck + continuous beveled side parapets + stone coping rail
  for (let i = 0; i < segs; i += 1) {
    const x0 = -BRIDGE_HALF_LEN + (i / segs) * (BRIDGE_HALF_LEN * 2);
    const x1 = -BRIDGE_HALF_LEN + ((i + 1) / segs) * (BRIDGE_HALF_LEN * 2);
    const xm = (x0 + x1) * 0.5, ym = bridgeDeckY(xm);
    const slope = Math.atan2(bridgeDeckY(x1) - bridgeDeckY(x0), x1 - x0);
    const segLen = Math.hypot(x1 - x0, bridgeDeckY(x1) - bridgeDeckY(x0)) + 0.14;

    parts.push(transformMesh(bevelBoxMesh(segLen, 0.34, BRIDGE_HALF_W * 2.08, 0.05), { pos: [xm, ym - 0.04, BRIDGE_Z], rot: [0, 0, slope] }));
    for (const sz of [-1, 1] as const) {
      const pz = BRIDGE_Z + sz * (BRIDGE_HALF_W - 0.14);
      parts.push(transformMesh(bevelBoxMesh(segLen, 0.66, 0.28, 0.04), { pos: [xm, ym + 0.44, pz], rot: [0, 0, slope] }));
      parts.push(transformMesh(bevelBoxMesh(segLen + 0.04, 0.12, 0.38, 0.03), { pos: [xm, ym + 0.80, pz], rot: [0, 0, slope] }));
    }
  }

  // Deeply grounded bank abutments + 4 carved stone bridge lantern piers
  for (const sx of [-1, 1] as const) {
    parts.push(transformMesh(bevelBoxMesh(3.2, 4.4, BRIDGE_HALF_W * 2.18, 0.10), { pos: [sx * (BRIDGE_HALF_LEN - 0.6), 0.15, BRIDGE_Z] }));
    for (const sz of [-1, 1] as const) {
      const lx = sx * 4.2, lz = BRIDGE_Z + sz * (BRIDGE_HALF_W - 0.12), ly = bridgeDeckY(lx);
      parts.push(transformMesh(bevelBoxMesh(0.46, 1.32, 0.46, 0.06), { pos: [lx, ly + 0.78, lz] }));
      parts.push(transformMesh(bevelBoxMesh(0.58, 0.16, 0.58, 0.04), { pos: [lx, ly + 1.88, lz] }));
    }
  }
  return mergeRawMeshes(parts.map((p) => bakeMeshCavityAO(paintMeshColors(p, (pos, norm) => weatheredLimestone(pos, norm, 1.1)), 0.22)));
}

export function buildShrineGeometry(): AuraCustomGeometrySpec {
  const parts: RawMesh[] = [];
  parts.push(transformMesh(bevelBoxMesh(3.4, 0.36, 3.4, 0.08), { pos: [0, 0.14, 0] }));
  parts.push(transformMesh(bevelBoxMesh(2.3, 0.34, 2.3, 0.07), { pos: [0, 0.46, 0] }));
  const pedestal = latheMesh([[0, 0], [0.58, 0.06], [0.46, 0.36], [0.28, 0.55], [0.24, 1.48], [0.44, 1.68], [0.48, 1.82], [0, 1.84]], 14);
  parts.push(transformMesh(pedestal, { pos: [0, 0.62, 0] }));
  for (let i = 0; i < 4; i += 1) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    parts.push(transformMesh(bevelBoxMesh(0.10, 0.72, 0.10, 0.02), { pos: [Math.cos(a) * 0.34, 2.80, Math.sin(a) * 0.34] }));
  }
  const roof = latheMesh([[0.86, 0], [0.92, 0.10], [0.62, 0.36], [0.26, 0.64], [0.16, 0.82], [0.20, 0.96], [0, 1.16]], 14);
  parts.push(transformMesh(roof, { pos: [0, 3.12, 0] }));
  parts.push(transformMesh(bevelBoxMesh(1.4, 0.42, 0.56, 0.06), { pos: [-1.8, 0.24, 0.9], rot: [0, 0.45, 0] }));
  return mergeRawMeshes(parts.map((p) => bakeMeshCavityAO(paintMeshColors(p, (pos, norm) => weatheredLimestone(pos, norm, 0.5)), 0.26)));
}

// Finely sculpted mini-expedition rover (flared fenders, tapered hood, bull-bar, angled windshield, roof rack + gear)
export function buildExplorerChassisGeometry(): AuraCustomGeometrySpec {
  const parts: RawMesh[] = [];
  const terra = "#d96126", titanium = "#cfd7e0", slate = "#2c3540", darkTrim = "#1b2129", glass = "#162a3d", gear = "#987c4b";

  // Underbody skid plate, side rocker sills & armored lower tub
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(1.24, 0.24, 2.18, 0.05), { pos: [0, 0.42, 0] }), darkTrim));
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(1.38, 0.12, 1.18, 0.03), { pos: [0, 0.38, 0] }), slate));
  // Tapered main body & sculpted front expedition hood + radiator grille
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(1.28, 0.36, 1.98, 0.08), { pos: [0, 0.72, -0.04] }), terra));
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(1.16, 0.22, 0.74, 0.07), { pos: [0, 0.88, 0.66], rot: [0.10, 0, 0] }), terra));
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(0.86, 0.22, 0.08, 0.02), { pos: [0, 0.72, 0.99] }), darkTrim));
  // Flared wheel-arch fenders over all 4 wheels
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      parts.push(paintMeshColors(transformMesh(bevelBoxMesh(0.24, 0.12, 0.72, 0.03), { pos: [sx * 0.72, 0.84, sz * 0.74] }), darkTrim));
      parts.push(paintMeshColors(transformMesh(bevelBoxMesh(0.22, 0.26, 0.14, 0.02), { pos: [sx * 0.71, 0.70, sz * 1.06] }), darkTrim));
    }
  }
  // Cab greenhouse, sloped glass windshield, side windows & titanium roof shell
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(1.14, 0.44, 1.06, 0.09), { pos: [0, 1.12, -0.08] }), titanium));
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(0.98, 0.32, 0.10, 0.02), { pos: [0, 1.14, 0.45], rot: [-0.28, 0, 0] }), glass));
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(1.18, 0.26, 0.76, 0.03), { pos: [0, 1.15, -0.10] }), glass));
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(1.06, 0.08, 0.98, 0.03), { pos: [0, 1.37, -0.12] }), slate));
  // Rear cargo pack, spare wheel & expedition roof rack with strapped gear + canister
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(1.12, 0.42, 0.56, 0.07), { pos: [0, 1.04, -0.78] }), slate));
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(0.56, 0.20, 0.48, 0.04), { pos: [0.18, 1.50, -0.18] }), gear));
  const canister = latheMesh([[0, -0.22], [0.11, -0.22], [0.11, 0.22], [0, 0.22]], 12);
  parts.push(paintMeshColors(transformMesh(canister, { pos: [-0.26, 1.49, -0.16], rot: [Math.PI * 0.5, 0, 0] }), "#c9a86a"));
  const spare = latheMesh([[0.12, -0.10], [0.27, -0.10], [0.27, 0.10], [0.12, 0.10]], 16);
  parts.push(paintMeshColors(transformMesh(spare, { pos: [0, 0.88, -1.12], rot: [Math.PI * 0.5, 0, 0] }), darkTrim));
  // Front & rear bumpers + tubular bull-bar, roof rails & pennant antenna mast
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(1.38, 0.16, 0.20, 0.04), { pos: [0, 0.48, 1.12] }), titanium));
  parts.push(paintMeshColors(transformMesh(bevelBoxMesh(1.36, 0.16, 0.20, 0.04), { pos: [0, 0.48, -1.10] }), slate));
  const bullBar: V4[] = [[-0.44, 0.54, 1.22, 0.028], [-0.40, 0.84, 1.20, 0.028], [0.40, 0.84, 1.20, 0.028], [0.44, 0.54, 1.22, 0.028]];
  const roofRailL: V4[] = [[-0.48, 1.40, 0.34, 0.024], [-0.48, 1.46, 0.24, 0.024], [-0.48, 1.46, -0.58, 0.024], [-0.48, 1.40, -0.66, 0.024]];
  const roofRailR: V4[] = [[0.48, 1.40, 0.34, 0.024], [0.48, 1.46, 0.24, 0.024], [0.48, 1.46, -0.58, 0.024], [0.48, 1.40, -0.66, 0.024]];
  const mast: V4[] = [[-0.44, 1.24, -0.82, 0.022], [-0.44, 2.38, -0.86, 0.014]];
  parts.push(paintMeshColors(tubeSweepMesh(bullBar, 8), slate));
  parts.push(paintMeshColors(tubeSweepMesh(roofRailL, 8), titanium));
  parts.push(paintMeshColors(tubeSweepMesh(roofRailR, 8), titanium));
  parts.push(paintMeshColors(tubeSweepMesh(mast, 8), titanium));

  return mergeRawMeshes(parts.map((p) => bakeMeshCavityAO(p, 0.22)));
}

export function buildExplorerWheelGeometry(): AuraCustomGeometrySpec {
  const tire = latheMesh([[0.18, -0.15], [0.36, -0.15], [0.39, -0.09], [0.39, 0.09], [0.36, 0.15], [0.18, 0.15]], 18);
  const rim = latheMesh([[0, -0.12], [0.21, -0.12], [0.21, 0.12], [0, 0.12]], 14);
  return mergeRawMeshes([
    paintMeshColors(transformMesh(tire, { rot: [0, 0, Math.PI * 0.5] }), "#20252b"),
    paintMeshColors(transformMesh(rim, { rot: [0, 0, Math.PI * 0.5] }), "#c9a86a")
  ]);
}

export function buildExplorerPennantGeometry(): AuraCustomGeometrySpec {
  const cols = 12, rows = 2, stride = cols + 1;
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let r = 0; r <= rows; r += 1) {
    const v = r / rows;
    for (let c = 0; c <= cols; c += 1) {
      const u = c / cols;
      positions.push(u * 0.96, (v - 0.5) * 2 * 0.22 * (1 - u * 0.72), 0);
      normals.push(0, 0, 1); uvs.push(u, v);
    }
  }
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = r * stride + c, b = a + 1, d = a + stride, e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }
  return geometry.define({ positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs), indices: Uint16Array.from(indices) });
}

export function buildBoulderGeometry(): AuraCustomGeometrySpec {
  const profile: readonly (readonly [number, number])[] = [
    [0, 0], [0.58, 0.03], [0.84, 0.14], [0.96, 0.30], [0.98, 0.48], [0.93, 0.66],
    [0.84, 0.82], [0.71, 0.96], [0.54, 1.07], [0.34, 1.14], [0.16, 1.18], [0, 1.20]
  ];
  const raw = latheMesh(profile, 28, false);
  for (let i = 0; i < raw.positions.length; i += 3) {
    const x = raw.positions[i]!, y = raw.positions[i + 1]!, z = raw.positions[i + 2]!;
    // Craggy multi-octave Highland river granite (non-ceramic weathered rock)
    const w1 = 0.16 * Math.sin(x * 3.4 + y * 2.7 + 0.6) * Math.cos(z * 3.1 - y * 2.1);
    const w2 = 0.095 * Math.sin(x * 7.8 - z * 6.4 + y * 5.2);
    const w3 = 0.055 * Math.cos(y * 11.5 + x * 6.2 + z * 7.7);
    const s = 1 + w1 + w2 + w3 * 0.45;
    raw.positions[i] = x * s;
    raw.positions[i + 1] = Math.max(0, y * (1 + w3));
    raw.positions[i + 2] = z * s * 0.86;
  }
  // Recompute smooth vertex normals after displacement
  const nx = new Float32Array(raw.positions.length);
  for (let t = 0; t < raw.indices.length; t += 3) {
    const a = raw.indices[t]! * 3, b = raw.indices[t + 1]! * 3, c = raw.indices[t + 2]! * 3;
    const ux = raw.positions[b]! - raw.positions[a]!, uy = raw.positions[b + 1]! - raw.positions[a + 1]!, uz = raw.positions[b + 2]! - raw.positions[a + 2]!;
    const vx = raw.positions[c]! - raw.positions[a]!, vy = raw.positions[c + 1]! - raw.positions[a + 1]!, vz = raw.positions[c + 2]! - raw.positions[a + 2]!;
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    for (const k of [a, b, c]) { nx[k] += fx; nx[k + 1] += fy; nx[k + 2] += fz; }
  }
  for (let i = 0; i < raw.normals.length; i += 3) {
    const l = Math.hypot(nx[i]!, nx[i + 1]!, nx[i + 2]!) || 1;
    raw.normals[i] = nx[i]! / l; raw.normals[i + 1] = nx[i + 1]! / l; raw.normals[i + 2] = nx[i + 2]! / l;
  }
  // Mossy dark Highland granite shading (emerald-olive moss cap + weathered basalt granite sides)
  const colored = paintMeshColors(raw, (pos, norm) => {
    const n = 0.5 + 0.5 * Math.sin(pos[0] * 5.2 + pos[2] * 4.1) * Math.cos(pos[1] * 6.4 - pos[0] * 3.3);
    const strata = 0.5 + 0.5 * Math.sin(pos[1] * 11.5 + pos[0] * 2.4);
    const moss = Math.max(0, Math.min(1, (norm[1] - 0.56) * 2.6 * (0.45 + 0.55 * n)));
    const gr = 0.36 + 0.16 * n + 0.08 * strata;
    const r = gr * (1 - moss) + 0.22 * moss;
    const g = (gr * 1.01) * (1 - moss) + 0.34 * moss;
    const b = (gr * 0.96) * (1 - moss) + 0.16 * moss;
    return [r, g, b];
  });
  return mergeRawMeshes([bakeMeshCavityAO(colored, 0.36)]);
}

export function buildBirdGeometry(): AuraCustomGeometrySpec {
  return mergeRawMeshes([
    paintMeshColors(bevelBoxMesh(0.14, 0.10, 0.56, 0.03), "#202833"),
    paintMeshColors(transformMesh(bevelBoxMesh(0.72, 0.04, 0.24, 0.015), { pos: [-0.36, 0.08, 0.02], rot: [0, 0.18, -0.24] }), "#293341"),
    paintMeshColors(transformMesh(bevelBoxMesh(0.72, 0.04, 0.24, 0.015), { pos: [0.36, 0.08, 0.02], rot: [0, -0.18, 0.24] }), "#293341")
  ]);
}

export function buildRainStreakGeometry(): AuraCustomGeometrySpec {
  return mergeRawMeshes([bevelBoxMesh(0.022, 1.35, 0.022, 0)]);
}

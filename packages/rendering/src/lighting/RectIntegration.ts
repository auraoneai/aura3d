import {
  evaluateLtcRect,
  getLtcLutTables,
  type LtcAreaLightSpec,
  type LtcEvaluationResult,
  type LtcLutTables,
  type LtcSurfaceSample
} from "./LtcAreaLights";

/** Gauss pairs in a mirror-centred asinh domain. Bound the work even
 * for near-coplanar samples. Two nodes resolve one transformed cell. */
export const RECT_CELL_SPAN = 0.85;
export const RECT_MAX_CELLS = 20;

export type RectIntegrationMode = "ltc" | "quadrature";

/** Default rectangular area-light integration path (fast analytic Heitz LTC). */
export const RECT_DEFAULT_INTEGRATION_MODE: RectIntegrationMode = "ltc";

export interface RectAreaLightLtcOptions {
  /** Integration path (`"ltc"` fast analytic default; `"quadrature"` adaptive Gauss fallback). */
  readonly mode?: RectIntegrationMode;
  /** Optional pre-built LTC lookup tables (defaults to lazy-cached 64×64 tables). */
  readonly tables?: LtcLutTables;
  /** Optional quadrature sample budget when `mode === "quadrature"`. */
  readonly sampleBudget?: number;
}

/**
 * Cap a rect-integration grid so its four Gauss samples per cell never exceed `sampleBudget`; both axes shrink in
 * proportion, so the cell aspect the adaptive heuristic picked is preserved. Mirrors the budget clamp emitted into
 * the GLSL and WGSL light loops. `undefined` (or any non-positive value) means the full adaptive budget.
 */
export function rectBudgetCapCells(cellsX: number, cellsY: number, sampleBudget?: number): [number, number] {
  if (sampleBudget === undefined || sampleBudget <= 0) return [cellsX, cellsY];
  const maxCells = Math.max(1, Math.floor(sampleBudget / 4));
  const total = cellsX * cellsY;
  if (total <= maxCells) return [cellsX, cellsY];
  const shrink = Math.sqrt(maxCells / total);
  let x = Math.max(1, Math.floor(cellsX * shrink));
  let y = Math.max(1, Math.floor(cellsY * shrink));
  // Integer clamping can leave extreme aspect ratios over budget: walk the dominant axis down until the grid fits.
  while (x * y > maxCells) {
    if (x >= y && x > 1) x -= 1;
    else if (y > 1) y -= 1;
    else break;
  }
  return [x, y];
}

/** CPU reference for one axis of the adaptive area integral. */
export function rectQuadratureAxis(half: number, hit: number, scale: number): [number, number][] {
  const focus = Math.max(-half, Math.min(half, hit));
  const start = -Math.asinh((half + focus) / scale);
  const extent = Math.asinh((half - focus) / scale) - start;
  const cells = Math.min(RECT_MAX_CELLS, Math.max(1, Math.ceil(extent / RECT_CELL_SPAN)));
  const step = extent / cells;
  const nodes: [number, number][] = [];
  for (let i = 0; i < cells; i++) {
    for (const sign of [-1, 1]) {
      const q = start + (i + 0.5 + sign / Math.sqrt(12)) * step;
      nodes.push([focus + scale * Math.sinh(q), scale * Math.cosh(q) * step * 0.5]);
    }
  }
  return nodes;
}

/**
 * Evaluates a rectangular area light via fast analytic Heitz LTC by default (`mode: "ltc"`),
 * with exact backward-compatible adaptive Gauss quadrature (`mode: "quadrature"`) via `rectQuadratureAxis`.
 */
export function evaluateRectAreaLightLtc(
  surface: LtcSurfaceSample,
  light: Omit<LtcAreaLightSpec, "shape"> & { readonly shape?: "rect" },
  options: RectAreaLightLtcOptions = {}
): LtcEvaluationResult {
  const mode = options.mode ?? RECT_DEFAULT_INTEGRATION_MODE;
  if (mode !== "ltc" && mode !== "quadrature") {
    throw new RangeError(`Unsupported rect integration mode "${String(mode)}". Expected "ltc" | "quadrature".`);
  }
  const rectLight: LtcAreaLightSpec = { ...light, shape: "rect" };
  if (mode === "ltc") {
    return evaluateLtcRect(surface, rectLight, options.tables ?? getLtcLutTables());
  }

  // Adaptive Gauss quadrature reference path using rectQuadratureAxis + rectBudgetCapCells.
  const ltcBaseline = evaluateLtcRect(surface, rectLight, options.tables ?? getLtcLutTables());
  const hw = rectLight.size[0] * 0.5;
  const hh = rectLight.size[1] * 0.5;
  const nx = surface.normal[0], ny = surface.normal[1], nz = surface.normal[2];
  const nLen = Math.hypot(nx, ny, nz) || 1;
  const N: [number, number, number] = [nx / nLen, ny / nLen, nz / nLen];
  const vx = surface.viewDir[0], vy = surface.viewDir[1], vz = surface.viewDir[2];
  const vLen = Math.hypot(vx, vy, vz) || 1;
  const V: [number, number, number] = [vx / vLen, vy / vLen, vz / vLen];
  const nv = Math.max(1e-4, N[0] * V[0] + N[1] * V[1] + N[2] * V[2]);

  const dirRaw = rectLight.direction ?? [0, -1, 0];
  const dLen = Math.hypot(dirRaw[0], dirRaw[1], dirRaw[2]) || 1;
  const Ldir: [number, number, number] = [dirRaw[0] / dLen, dirRaw[1] / dLen, dirRaw[2] / dLen];
  const upHint = rectLight.up ?? (Math.abs(Ldir[1]) < 0.98 ? [0, 1, 0] : [0, 0, 1]);
  let rx = upHint[1] * Ldir[2] - upHint[2] * Ldir[1];
  let ry = upHint[2] * Ldir[0] - upHint[0] * Ldir[2];
  let rz = upHint[0] * Ldir[1] - upHint[1] * Ldir[0];
  let rLen = Math.hypot(rx, ry, rz);
  if (rLen <= 1e-6) {
    rx = 1; ry = 0; rz = 0; rLen = 1;
  }
  const Rax: [number, number, number] = [rx / rLen, ry / rLen, rz / rLen];
  const Uax: [number, number, number] = [
    Ldir[1] * Rax[2] - Ldir[2] * Rax[1],
    Ldir[2] * Rax[0] - Ldir[0] * Rax[2],
    Ldir[0] * Rax[1] - Ldir[1] * Rax[0]
  ];

  const relX = rectLight.position[0] - surface.position[0];
  const relY = rectLight.position[1] - surface.position[1];
  const relZ = rectLight.position[2] - surface.position[2];
  const planeDist = Math.abs(relX * Ldir[0] + relY * Ldir[1] + relZ * Ldir[2]);
  const r = Math.max(0.025, Math.min(1, surface.roughness));
  const alpha = r * r;
  const a2 = alpha * alpha;
  const scale = Math.max(1e-3, Math.max(planeDist, 0.05) * Math.min(1, 2 * alpha * Math.max(0.08, nv)));

  // Mirror ray hit on light plane for quadrature focus.
  const reflX = 2 * nv * N[0] - V[0];
  const reflY = 2 * nv * N[1] - V[1];
  const reflZ = 2 * nv * N[2] - V[2];
  const reflDenom = reflX * Ldir[0] + reflY * Ldir[1] + reflZ * Ldir[2];
  let hitU = 0;
  let hitV = 0;
  if (Math.abs(reflDenom) > 1e-5) {
    const tHit = (relX * Ldir[0] + relY * Ldir[1] + relZ * Ldir[2]) / reflDenom;
    if (tHit > 0) {
      const ox = reflX * tHit - relX;
      const oy = reflY * tHit - relY;
      const oz = reflZ * tHit - relZ;
      hitU = ox * Rax[0] + oy * Rax[1] + oz * Rax[2];
      hitV = ox * Uax[0] + oy * Uax[1] + oz * Uax[2];
    }
  }

  let xs = rectQuadratureAxis(hw, hitU, scale);
  let ys = rectQuadratureAxis(hh, hitV, scale);
  if (options.sampleBudget !== undefined && options.sampleBudget > 0) {
    const [capX, capY] = rectBudgetCapCells(Math.max(1, xs.length >> 1), Math.max(1, ys.length >> 1), options.sampleBudget);
    if (capX * 2 < xs.length) xs = rectQuadratureAxis(hw, hitU, scale * (xs.length / (capX * 2)));
    if (capY * 2 < ys.length) ys = rectQuadratureAxis(hh, hitV, scale * (ys.length / (capY * 2)));
  }

  const twoSided = rectLight.twoSided ?? false;
  let specEnergy = 0;
  let diffEnergy = 0;
  const f0 = surface.specularF0 ?? [1, 1, 1];
  const diffAlb = surface.diffuseColor ?? [0, 0, 0];
  let specR = 0, specG = 0, specB = 0;

  for (const [u, wu] of xs) {
    for (const [v, wv] of ys) {
      const dx = relX + u * Rax[0] + v * Uax[0];
      const dy = relY + u * Rax[1] + v * Uax[1];
      const dz = relZ + u * Rax[2] + v * Uax[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= 1e-10) continue;
      const invD = 1 / Math.sqrt(d2);
      const lx = dx * invD, ly = dy * invD, lz = dz * invD;
      const nl = lx * N[0] + ly * N[1] + lz * N[2];
      if (nl <= 1e-6) continue;
      const cosLight = -(lx * Ldir[0] + ly * Ldir[1] + lz * Ldir[2]);
      const emitFace = twoSided ? Math.abs(cosLight) : Math.max(0, cosLight);
      if (emitFace <= 1e-6) continue;

      const dOmega = (wu * wv * emitFace) / d2;
      diffEnergy += (nl / Math.PI) * dOmega;

      const hx = lx + V[0], hy = ly + V[1], hz = lz + V[2];
      const hLen = Math.hypot(hx, hy, hz);
      if (hLen <= 1e-8) continue;
      const nh = Math.max(0, (hx * N[0] + hy * N[1] + hz * N[2]) / hLen);
      const vh = Math.max(0, (hx * V[0] + hy * V[1] + hz * V[2]) / hLen);
      const denom = 1 + (a2 - 1) * nh * nh;
      const D = a2 / (Math.PI * denom * denom);
      const G = 0.5 / (nl * Math.sqrt(a2 + (1 - a2) * nv * nv) + nv * Math.sqrt(a2 + (1 - a2) * nl * nl));
      const baseSpec = D * G * nl * dOmega;
      specEnergy += baseSpec;
      const schlick = Math.pow(Math.max(0, 1 - vh), 5);
      specR += baseSpec * (f0[0] + (1 - f0[0]) * schlick);
      specG += baseSpec * (f0[1] + (1 - f0[1]) * schlick);
      specB += baseSpec * (f0[2] + (1 - f0[2]) * schlick);
    }
  }

  const col = rectLight.color ?? [1, 1, 1];
  const intensity = rectLight.intensity ?? 1;
  const radR = col[0] * intensity;
  const radG = col[1] * intensity;
  const radB = col[2] * intensity;

  const specular: readonly [number, number, number] = [specR * radR, specG * radG, specB * radB];
  const diffuse: readonly [number, number, number] = [diffEnergy * diffAlb[0] * radR, diffEnergy * diffAlb[1] * radG, diffEnergy * diffAlb[2] * radB];
  return {
    specularFormFactor: specEnergy,
    diffuseFormFactor: diffEnergy,
    specular,
    diffuse,
    total: [diffuse[0] + specular[0], diffuse[1] + specular[1], diffuse[2] + specular[2]],
    ...(ltcBaseline.textureLookup ? { textureLookup: ltcBaseline.textureLookup } : {})
  };
}

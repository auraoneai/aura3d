/**
 * Independent binary64 references of the Khronos glTF PBR extension formulas, written from the extension texts
 * (KhronosGroup/glTF extensions/2.0/Khronos/KHR_materials_<name>/README.md, "BRDF" / "Implementation" sections) and the
 * papers they cite. Nothing here is copied from Aura shader code; the tests compare the shipped shader functions to
 * these at sample points.
 *
 * Conventions: unit vectors, N.L, N.V in [0, 1]; perceptual roughness r, alpha = r^2.
 */
export type V3 = readonly [number, number, number];

export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const mul = (a: V3, b: V3): V3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
export const normalize = (a: V3): V3 => scale(a, 1 / Math.hypot(...a));
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);

/** Unit direction from polar angle theta (from +Z) and azimuth phi, both in degrees. */
export function direction(thetaDeg: number, phiDeg: number): V3 {
  const t = (thetaDeg * Math.PI) / 180, p = (phiDeg * Math.PI) / 180;
  return [Math.sin(t) * Math.cos(p), Math.sin(t) * Math.sin(p), Math.cos(t)];
}

// ── core metallic-roughness BRDF (glTF 2.0 spec, Appendix B) ────────────────

/** Schlick: F = F0 + (F90 - F0) (1 - |V.H|)^5. */
export function fresnelSchlick(f0: V3, f90: number, vDotH: number): V3 {
  const w = (1 - clamp01(vDotH)) ** 5;
  return [f0[0] + (f90 - f0[0]) * w, f0[1] + (f90 - f0[1]) * w, f0[2] + (f90 - f0[2]) * w];
}
/** Trowbridge-Reitz / GGX: D = a^2 / (pi ((N.H)^2 (a^2 - 1) + 1)^2). */
export function dGgx(alpha: number, nDotH: number): number {
  const a2 = alpha * alpha;
  const d = nDotH * nDotH * (a2 - 1) + 1;
  return a2 / (Math.PI * d * d);
}
/** Height-correlated Smith visibility V = G / (4 N.L N.V) (Heitz 2014 eq. 99). */
export function vSmithGgxCorrelated(alpha: number, nDotL: number, nDotV: number): number {
  const a2 = alpha * alpha;
  const gl = nDotV * Math.sqrt(nDotL * nDotL * (1 - a2) + a2);
  const gv = nDotL * Math.sqrt(nDotV * nDotV * (1 - a2) + a2);
  return 0.5 / (gl + gv);
}

// ── KHR_materials_clearcoat ─────────────────────────────────────────────────

/** Clearcoat specular BRDF (without N.L): F(0.04, 1, V.H) D(alpha_c) V(alpha_c), alpha_c = coatRoughness^2. */
export function clearcoatBrdf(l: V3, v: V3, nc: V3, coatRoughness: number): V3 {
  const h = normalize(add(l, v));
  const alpha = coatRoughness * coatRoughness;
  const spec = dGgx(alpha, dot(nc, h)) * vSmithGgxCorrelated(alpha, dot(nc, l), dot(nc, v));
  return scale(fresnelSchlick([0.04, 0.04, 0.04], 1, dot(v, h)), spec);
}
/** Layering: color * (1 - coat * Fc(Nc.V)) + coat * f_coat, Fc = F_Schlick(0.04, 1, Nc.V). */
export function clearcoatLayer(base: V3, coat: number, nc: V3, v: V3, coatDirect: V3, coatIndirect: V3): V3 {
  const fc = fresnelSchlick([0.04, 0.04, 0.04], 1, dot(nc, v))[0];
  return add(scale(base, 1 - coat * fc), scale(add(coatDirect, coatIndirect), coat));
}

// ── KHR_materials_sheen (Estevez & Kulla 2017, Neubelt & Pettineo 2013) ────

/** Charlie NDF: D = (2 + 1/a) sin(theta_h)^(1/a) / (2 pi), a = r^2. */
export function dCharlie(r: number, nDotH: number): number {
  const a = r * r;
  return (2 + 1 / a) * Math.pow(1 - nDotH * nDotH, 0.5 / a) / (2 * Math.PI);
}
/** Neubelt visibility V = 1 / (4 (N.L + N.V - N.L N.V)). */
export const vNeubelt = (nDotV: number, nDotL: number): number => 1 / (4 * (nDotL + nDotV - nDotL * nDotV));
/** f_sheen = sheenColor D V (without N.L). */
export function sheenBrdf(l: V3, v: V3, n: V3, color: V3, r: number): V3 {
  const h = normalize(add(l, v));
  return scale(color, dCharlie(r, dot(n, h)) * vNeubelt(dot(n, v), dot(n, l)));
}
/**
 * Directional albedo E(mu, r) = integral over the hemisphere of D V (N.L) d omega_l for unit sheen color, by
 * midpoint quadrature in (cos theta_l, phi). Used to check the albedo-scaling table. `boundVisibility` integrates
 * min(V, 1), the bounded visibility the shader evaluates, so the table can be checked against the lobe it scales.
 */
export function sheenAlbedo(nDotV: number, r: number, steps = 192, boundVisibility = false): number {
  const v: V3 = [Math.sqrt(Math.max(0, 1 - nDotV * nDotV)), 0, nDotV];
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const mu = (i + 0.5) / steps;
    const s = Math.sqrt(1 - mu * mu);
    for (let j = 0; j < 2 * steps; j++) {
      const phi = (2 * Math.PI * (j + 0.5)) / (2 * steps);
      const l: V3 = [s * Math.cos(phi), s * Math.sin(phi), mu];
      const h = normalize(add(l, v));
      const vis = vNeubelt(nDotV, mu);
      sum += dCharlie(r, h[2]) * (boundVisibility ? Math.min(vis, 1) : vis) * mu;
    }
  }
  return (sum * 2 * Math.PI) / (steps * 2 * steps);
}
/** Albedo scaling of the layer below the sheen: 1 - max(sheenColor) E. */
export const sheenScaling = (color: V3, e: number): number => 1 - Math.max(...color) * e;

// ── KHR_materials_ior / KHR_materials_specular ─────────────────────────────

/** F0 from IOR against air: ((ior - 1) / (ior + 1))^2. */
export const f0FromIor = (ior: number): number => ((ior - 1) / (ior + 1)) ** 2;
/** Dielectric F0 = min(F0(ior) * specularColor, 1) * specular; F90 = specular; metals mix toward baseColor / 1. */
export function specularF0F90(ior: number, specularColor: V3, specular: number, baseColor: V3, metallic: number): { f0: V3; f90: number } {
  const d = specularColor.map((c) => Math.min(f0FromIor(ior) * c, 1) * specular) as unknown as V3;
  return {
    f0: [0, 1, 2].map((i) => d[i]! * (1 - metallic) + baseColor[i]! * metallic) as unknown as V3,
    f90: specular * (1 - metallic) + metallic
  };
}

// ── KHR_materials_anisotropy ────────────────────────────────────────────────

/** Anisotropic frame from the extension: direction = R(rotation) * dir(texture), strength = factor * tex.b. */
export function anisotropyFrame(t: V3, b: V3, n: V3, strengthFactor: number, rotation: number, tex?: V3) {
  let dir: [number, number] = [1, 0];
  let strength = strengthFactor;
  if (tex) {
    const raw: [number, number] = [tex[0] * 2 - 1, tex[1] * 2 - 1];
    const len = Math.hypot(...raw);
    dir = [raw[0] / len, raw[1] / len];
    strength *= tex[2];
  }
  const c = Math.cos(rotation), s = Math.sin(rotation);
  // mat2(c, s, -s, c) * dir (column-major), the extension's rotation.
  const rotated: [number, number] = [c * dir[0] - s * dir[1], s * dir[0] + c * dir[1]];
  const at = normalize(add(scale(t, rotated[0]), scale(b, rotated[1])));
  const ab = cross(n, at);
  return { t: at, b: ab, strength };
}
/** Anisotropic GGX (KHR_materials_anisotropy "BRDF"): a_t = mix(a, 1, s^2), a_b = a; returns F D V (no N.L). */
export function anisotropicSpecular(l: V3, v: V3, n: V3, t: V3, b: V3, roughness: number, strength: number, f0: V3, f90: number): V3 {
  const h = normalize(add(l, v));
  const alpha = roughness * roughness;
  const at = alpha + (1 - alpha) * strength * strength, ab = alpha;
  const a2 = at * ab;
  const f: V3 = [ab * dot(t, h), at * dot(b, h), a2 * dot(n, h)];
  const w2 = a2 / dot(f, f);
  const d = (a2 * w2 * w2) / Math.PI;
  const lambdaV = dot(n, l) * Math.hypot(at * dot(t, v), ab * dot(b, v), dot(n, v));
  const lambdaL = dot(n, v) * Math.hypot(at * dot(t, l), ab * dot(b, l), dot(n, l));
  const vis = 0.5 / (lambdaV + lambdaL);
  return scale(fresnelSchlick(f0, f90, dot(v, h)), d * vis);
}

// ── KHR_materials_volume / KHR_materials_dispersion ────────────────────────

/** Beer-Lambert: T = attenuationColor^(distance / attenuationDistance). */
export const beerLambert = (distance: number, color: V3, attenuationDistance: number): V3 =>
  color.map((c) => Math.pow(c, distance / attenuationDistance)) as unknown as V3;
/**
 * KHR_materials_dispersion: dispersion = 20 / V_d with Abbe number V_d = (n_d - 1) / (n_F - n_C); the F-C spread is
 * therefore (n_d - 1) dispersion / 20, and red (C line) / blue (F line) take n_d -/+ half of it.
 */
export function dispersionIors(ior: number, dispersion: number): V3 {
  if (dispersion === 0) return [ior, ior, ior];
  const abbe = 20 / dispersion;
  const half = (ior - 1) / abbe / 2;
  return [ior - half, ior, ior + half];
}
/** KHR_materials_volume refraction ray (glTF Sample Viewer getVolumeTransmissionRay): normalize(refract(-v, n, 1/ior)) * thickness * scale. */
export function volumeRay(n: V3, v: V3, thickness: number, ior: number, modelScale = 1): V3 {
  const i = scale(v, -1);
  const eta = 1 / ior;
  const c = dot(n, i);
  const k = 1 - eta * eta * (1 - c * c);
  const refracted = add(scale(i, eta), scale(n, -(eta * c + Math.sqrt(k))));
  return scale(normalize(refracted), thickness * modelScale);
}

// ── KHR_materials_iridescence ──────────────────────────────────────────────

/** CIE 1931 2-degree observer, multi-lobe Gaussian fit (Wyman, Sloan & Shirley, JCGT 2(2) 2013, eq. 2 / table 1). */
export function cie1931(lambda: number): V3 {
  // Each lobe is a piecewise Gaussian exp(-((lambda - mu) * t)^2 / 2) with t = t1 below mu and t2 above (paper table 1).
  const g = (mu: number, t1: number, t2: number) => { const t = (lambda - mu) * (lambda < mu ? t1 : t2); return Math.exp(-0.5 * t * t); };
  return [
    1.056 * g(599.8, 0.0264, 0.0323) + 0.362 * g(442.0, 0.0624, 0.0374) - 0.065 * g(501.1, 0.049, 0.0382),
    0.821 * g(568.8, 0.0213, 0.0247) + 0.286 * g(530.9, 0.0613, 0.0322),
    1.217 * g(437.0, 0.0845, 0.0278) + 0.681 * g(459.0, 0.0385, 0.0725)
  ];
}
/** CIE XYZ -> linear Rec.709 (sRGB primaries, D65), IEC 61966-2-1. */
export function xyzToRec709(x: V3): V3 {
  return [
    3.2404542 * x[0] - 1.5371385 * x[1] - 0.4985314 * x[2],
    -0.969266 * x[0] + 1.8760108 * x[1] + 0.041556 * x[2],
    0.0556434 * x[0] - 0.2040259 * x[1] + 1.0572252 * x[2]
  ];
}
/** Refractive index from a normal-incidence F0 against air: (1 + sqrt F0) / (1 - sqrt F0). */
export const iorFromF0 = (f0: number): number => (1 + Math.sqrt(f0)) / (1 - Math.sqrt(f0));

/**
 * glTF Sample Viewer / Belcour & Barla 2017 `evalIridescence` (KHR_materials_iridescence "Implementation"): two-term
 * Fourier approximation of the spectral integral, Schlick interface reflectances, analytic XYZ sensitivity fit.
 * Ported from the published algorithm for a model-to-model comparison, not as the exact physics.
 */
export function sampleViewerIridescence(outsideIor: number, filmIor: number, cosTheta1: number, thickness: number, baseF0: V3): V3 {
  const sq = (x: number) => x * x;
  const smooth = (e0: number, e1: number, x: number) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
  const schlick = (f0: number, cos: number) => f0 + (1 - f0) * (1 - cos) ** 5;
  const iorToF0 = (t: number, i: number) => sq((t - i) / (t + i));
  const sensitivity = (opd: number, shift: V3): V3 => {
    const phase = 2 * Math.PI * opd * 1e-9;
    const val: V3 = [5.4856e-13, 4.4201e-13, 5.2481e-13];
    const pos: V3 = [1.681e6, 1.7953e6, 2.2084e6];
    const vr: V3 = [4.3278e9, 9.3046e9, 6.6121e9];
    const xyz = [0, 1, 2].map((i) => val[i]! * Math.sqrt(2 * Math.PI * vr[i]!) * Math.cos(pos[i]! * phase + shift[i]!) * Math.exp(-sq(phase) * vr[i]!));
    xyz[0]! += 9.747e-14 * Math.sqrt(2 * Math.PI * 4.5282e9) * Math.cos(2.2399e6 * phase + shift[0]) * Math.exp(-4.5282e9 * sq(phase));
    return xyzToRec709(xyz.map((x) => x / 1.0685e-7) as unknown as V3);
  };
  const film = outsideIor + (filmIor - outsideIor) * smooth(0, 0.03, thickness);
  const cos2Sq = 1 - sq(outsideIor / film) * (1 - sq(cosTheta1));
  if (cos2Sq < 0) return [1, 1, 1];
  const cos2 = Math.sqrt(cos2Sq);
  const r12 = schlick(iorToF0(film, outsideIor), cosTheta1);
  const t121 = 1 - r12;
  const phi12 = film < outsideIor ? Math.PI : 0;
  const phi21 = Math.PI - phi12;
  const out: number[] = [];
  const opd = 2 * film * thickness * cos2;
  for (let c = 0; c < 3; c++) {
    const baseIor = iorFromF0(Math.min(Math.max(baseF0[c]!, 0), 0.9999));
    const r23 = schlick(iorToF0(baseIor, film), cos2);
    const phi = phi21 + (baseIor < film ? Math.PI : 0);
    const r123 = Math.min(Math.max(r12 * r23, 1e-5), 0.9999);
    const rs = (sq(t121) * r23) / (1 - r123);
    let i = r12 + rs;
    let cm = rs - t121;
    for (let m = 1; m <= 2; m++) {
      cm *= Math.sqrt(r123);
      const shift: V3 = [m * phi, m * phi, m * phi];
      i += cm * 2 * sensitivity(m * opd, shift)[c]!;
    }
    out.push(Math.max(i, 0));
  }
  return out as unknown as V3;
}

// ── KHR_materials_diffuse_roughness ────────────────────────────────────────

/** Qualitative Oren-Nayar (Oren & Nayar 1994, eq. 30), sigma in radians; returns the factor multiplying rho / pi. */
export function orenNayarQualitative(n: V3, v: V3, l: V3, sigma: number): number {
  const s2 = sigma * sigma;
  const a = 1 - 0.5 * s2 / (s2 + 0.33);
  const b = 0.45 * s2 / (s2 + 0.09);
  const thetaI = Math.acos(clamp01(dot(n, l))), thetaR = Math.acos(clamp01(dot(n, v)));
  const pl = normalize(add(l, scale(n, -dot(n, l)))), pv = normalize(add(v, scale(n, -dot(n, v))));
  const cosPhi = Math.sin(thetaI) > 1e-9 && Math.sin(thetaR) > 1e-9 ? dot(pl, pv) : 0;
  const alpha = Math.max(thetaI, thetaR), beta = Math.min(thetaI, thetaR);
  return a + b * Math.max(0, cosPhi) * Math.sin(alpha) * Math.tan(beta);
}
/**
 * Energy-preserving Oren-Nayar (EON, Portsmouth, Kutz & Hill 2025), the model the KHR_materials_diffuse_roughness
 * draft specifies (shared with OpenPBR). Returns the full BRDF for albedo rho (single + multiple scattering).
 */
export function energyPreservingOrenNayar(rho: number, r: number, n: V3, v: V3, l: V3): number {
  const c1 = 0.5 - 2 / (3 * Math.PI), c2 = 2 / 3 - 28 / (15 * Math.PI);
  const eFon = (mu: number) => {
    const m = 1 - mu;
    const g = m * (0.0571085289 + m * (0.491881867 + m * (-0.332181442 + m * 0.0714429953)));
    return (1 + r * g) / (1 + c1 * r);
  };
  const mi = dot(n, l), mo = dot(n, v);
  const s = dot(l, v) - mi * mo;
  const sOverT = s > 0 ? s / Math.max(mi, mo) : s;
  const af = 1 / (1 + c1 * r);
  const fss = (rho / Math.PI) * af * (1 + r * sOverT);
  const avg = af * (1 + c2 * r);
  const rhoMs = (rho * rho * avg) / (1 - rho * (1 - avg));
  const eps = 1e-7;
  const fms = (rhoMs / Math.PI) * Math.max(eps, 1 - eFon(mo)) * Math.max(eps, 1 - eFon(mi)) / Math.max(eps, 1 - avg);
  return fss + fms;
}

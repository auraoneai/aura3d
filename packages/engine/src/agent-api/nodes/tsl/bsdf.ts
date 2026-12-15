import { op, toNode, tslError, type TslInput, type TslNode } from "./ir.js";

type Angles = { dotNL: TslInput; dotNV: TslInput };
type Isotropic = { alpha: TslInput };
type Anisotropic = { alphaT: TslInput; alphaB: TslInput };
type Fresnel = { f0: TslInput; f90?: TslInput; dotVH: TslInput };
type Half = { dotNH: TslInput };
type HalfAxes = { dotTH: TslInput; dotBH: TslInput };
type Axes = { dotTV: TslInput; dotBV: TslInput; dotTL: TslInput; dotBL: TslInput };
const scalar = (input: TslInput): TslNode => {
  const n = toNode(input);
  return n.type === "float" ? n : tslError("tsl-type-mismatch", "BSDF angle and roughness inputs must be float");
};
const color = (input: TslInput): TslNode => {
  const n = toNode(input);
  return n.type === "vec3" || n.type === "float" ? n : tslError("tsl-type-mismatch", "BSDF color must be vec3 or float");
};
const sq = (x: TslNode) => x.mul(x);
const cosine = (x: TslInput) => scalar(x).saturate();
const width = (x: TslInput) => scalar(x).max(1e-4);
const fifth = (x: TslNode) => sq(sq(x)).mul(x);
const reciprocal = (x: TslNode) => op("div", 1, x.max(1e-7));

/** GGX normal distribution. alpha is the squared perceptual roughness. */
function D_GGX({ alpha, dotNH }: Isotropic & Half): TslNode {
  const a2 = sq(width(alpha));
  const h2 = sq(cosine(dotNH));
  // Keep alpha^2 at normal incidence even when 1 - alpha^2 rounds to 1 in f32.
  return a2.div(sq(h2.oneMinus().add(h2.mul(a2))).mul(Math.PI));
}

function D_GGX_Anisotropic({ alphaT, alphaB, dotNH, dotTH, dotBH }: Anisotropic & Half & HalfAxes): TslNode {
  const t = width(alphaT), b = width(alphaB);
  const norm2 = sq(scalar(dotTH).div(t)).add(sq(scalar(dotBH).div(b))).add(sq(cosine(dotNH))).max(1e-7);
  return op("div", 1, sq(norm2).mul(t).mul(b).mul(Math.PI));
}

function V_GGX_SmithCorrelated({ alpha, dotNV, dotNL }: Isotropic & Angles): TslNode {
  const v = cosine(dotNV), l = cosine(dotNL), a2 = sq(width(alpha));
  const projected = (n: TslNode) => sq(n).oneMinus().mul(a2).add(sq(n)).sqrt();
  return reciprocal(l.mul(projected(v)).add(v.mul(projected(l)))).mul(0.5);
}

function V_GGX_SmithCorrelated_Anisotropic(p: Anisotropic & Angles & Axes): TslNode {
  const v = cosine(p.dotNV), l = cosine(p.dotNL);
  const projected = (n: TslNode, t: TslInput, b: TslInput) =>
    sq(width(p.alphaT).mul(scalar(t))).add(sq(width(p.alphaB).mul(scalar(b)))).add(sq(n)).sqrt();
  return reciprocal(l.mul(projected(v, p.dotTV, p.dotBV)).add(v.mul(projected(l, p.dotTL, p.dotBL)))).mul(0.5);
}

/** Exact fifth-power Schlick interpolation. */
function F_Schlick({ f0, f90 = 1, dotVH }: Fresnel): TslNode {
  const base = color(f0);
  return base.add(color(f90).sub(base).mul(fifth(cosine(dotVH).oneMinus())));
}

function Schlick_to_F0({ f, f90 = 1, dotVH }: Omit<Fresnel, "f0"> & { f: TslInput }): TslNode {
  const weight = fifth(cosine(dotVH).oneMinus()).min(0.9999);
  return color(f).sub(color(f90).mul(weight)).div(weight.oneMinus());
}

/** Single-scattering BRDF without incident radiance or the projected-area factor. */
function BRDF_GGX(p: Fresnel & Angles & Half & (Isotropic | Anisotropic & Axes & HalfAxes)): TslNode {
  const distribution = "alpha" in p ? D_GGX(p) : D_GGX_Anisotropic(p);
  const visibility = "alpha" in p ? V_GGX_SmithCorrelated(p) : V_GGX_SmithCorrelated_Anisotropic(p);
  return F_Schlick(p).mul(distribution).mul(visibility);
}

function BRDF_Lambert(diffuseColor: TslInput): TslNode {
  return color(diffuseColor).mul(1 / Math.PI);
}

/** Charlie distribution with Neubelt visibility. */
function BRDF_Sheen(p: Angles & Half & { sheen: TslInput; roughness: TslInput }): TslNode {
  const l = cosine(p.dotNL), v = cosine(p.dotNV);
  const exponent = reciprocal(sq(cosine(p.roughness)));
  const sin2 = sq(cosine(p.dotNH)).oneMinus().max(1 / 128);
  const d = sin2.pow(exponent.mul(0.5)).mul(exponent.add(2)).div(2 * Math.PI);
  return color(p.sheen).mul(d).mul(reciprocal(l.add(v).sub(l.mul(v)).mul(4)).saturate());
}

/** Energy-preserving Oren–Nayar diffuse reflection with the polynomial directional albedo fit. */
function BRDF_EON(p: Angles & { dotLV: TslInput; diffuseColor: TslInput; roughness: TslInput }): TslNode {
  const l = cosine(p.dotNL), v = cosine(p.dotNV), r = cosine(p.roughness), rho = color(p.diffuseColor).saturate();
  const s = scalar(p.dotLV).sub(l.mul(v));
  const slope = s.min(0).add(s.max(0).div(l.max(v).max(1e-7)));
  const a = reciprocal(r.mul(0.5 - 2 / (3 * Math.PI)).add(1));
  const single = a.mul(r.mul(slope).add(1)).mul(rho);
  const mean = a.mul(r.mul(2 / 3 - 28 / (15 * Math.PI)).add(1));
  const loss = (mu: TslNode) => {
    const x = mu.oneMinus();
    const fit = x.mul(0.0714429953).sub(0.332181442).mul(x).add(0.491881867).mul(x).add(0.0571085289).mul(x);
    return a.mul(r.mul(fit).add(1)).oneMinus().max(0);
  };
  const multiple = sq(rho).mul(mean).mul(reciprocal(rho.mul(mean.oneMinus()).oneMinus()));
  return single.add(multiple.mul(loss(l)).mul(loss(v)).mul(reciprocal(mean.oneMinus()))).div(Math.PI);
}

export const tslBsdf = {
  D_GGX, D_GGX_Anisotropic, V_GGX_SmithCorrelated, V_GGX_SmithCorrelated_Anisotropic,
  F_Schlick, Schlick_to_F0, BRDF_GGX, BRDF_Lambert, BRDF_Sheen, BRDF_EON
};

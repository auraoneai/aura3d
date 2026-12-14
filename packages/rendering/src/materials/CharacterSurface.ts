/** Character optics are expressed in millimetres, independent of the scene's world scale. */
export type CharacterRgb = readonly [number, number, number];

export interface SkinOptics {
  readonly thicknessMm?: number;
  readonly diffusionRadiusMm?: CharacterRgb;
  /** Perturb the incident light toward the normal before evaluating the backscatter lobe. */
  readonly distortion?: number;
  /** Forward-scattering angular exponent. */
  readonly power?: number;
  /** Fraction of the available backlight entering the directional lobe. */
  readonly scale?: number;
  /** Multiplier of optical depth. Zero disables absorption. */
  readonly attenuation?: number;
  readonly scatteringColor?: CharacterRgb;
}

export interface HairOptics {
  /** Tangent tilt relative to the card normal, in radians. */
  readonly primaryShift?: number;
  readonly secondaryShift?: number;
  /** Blend of the two highlights. */
  readonly secondaryWeight?: number;
  readonly strandPower?: number;
}

export type CharacterSurface =
  | ({ readonly kind: "skin" } & Required<SkinOptics>)
  | ({ readonly kind: "hair" } & Required<HairOptics>)
  | { readonly kind: "textile"; readonly interiorNormalScale: number }
  | { readonly kind: "eye"; readonly irisDepthMm: number; readonly irisRadiusUv: number };

function bounded(name: string, value: number, low: number, high: number): number {
  if (!Number.isFinite(value) || value < low || value > high) {
    throw new RangeError(`material character optics: ${name} must be within [${low}, ${high}]`);
  }
  return value;
}

function rgb(name: string, value: CharacterRgb, low: number, high: number): CharacterRgb {
  if (!Array.isArray(value) || value.length !== 3) throw new RangeError(`${name} requires three channels`);
  return [bounded(name, value[0], low, high), bounded(name, value[1], low, high), bounded(name, value[2], low, high)];
}

export function resolveSkinOptics(input: SkinOptics = {}): Extract<CharacterSurface, { kind: "skin" }> {
  return {
    kind: "skin",
    thicknessMm: bounded("thicknessMm", input.thicknessMm ?? 1, 0, 1e6),
    diffusionRadiusMm: rgb("diffusionRadiusMm", input.diffusionRadiusMm ?? [2.8, 1.1, 0.55], 1e-6, 1e6),
    distortion: bounded("distortion", input.distortion ?? 0.15, 0, 0.99),
    power: bounded("power", input.power ?? 4, 0.01, 512),
    scale: bounded("scale", input.scale ?? 0.35, 0, 1),
    attenuation: bounded("attenuation", input.attenuation ?? 1, 0, 1000),
    scatteringColor: rgb("scatteringColor", input.scatteringColor ?? [1, 1, 1], 0, 1)
  };
}

export function resolveHairOptics(input: HairOptics = {}): Extract<CharacterSurface, { kind: "hair" }> {
  return {
    kind: "hair",
    primaryShift: bounded("primaryShift", input.primaryShift ?? -0.12, -Math.PI / 2, Math.PI / 2),
    secondaryShift: bounded("secondaryShift", input.secondaryShift ?? 0.22, -Math.PI / 2, Math.PI / 2),
    secondaryWeight: bounded("secondaryWeight", input.secondaryWeight ?? 0.35, 0, 1),
    strandPower: bounded("strandPower", input.strandPower ?? 80, 1, 512)
  };
}

/** Beer-Lambert transmittance for a thickness texel (linear green). No emission. */
export function skinTransmittance(profile: Required<SkinOptics>, mapGreen = 1): CharacterRgb {
  const depth = profile.thicknessMm * profile.attenuation * bounded("thickness sample", mapGreen, 0, 1);
  const channel = (i: 0 | 1 | 2) => profile.scatteringColor[i] * Math.exp(-depth / profile.diffusionRadiusMm[i]);
  return [channel(0), channel(1), channel(2)];
}

/** A zero fourth component disables each optional lobe on a reused shader. */
export function characterSurfaceParameters(input?: CharacterSurface): Record<string, readonly [number, number, number, number]> {
  const skin = input?.kind === "skin" ? resolveSkinOptics(input) : undefined;
  const hair = input?.kind === "hair" ? resolveHairOptics(input) : undefined;
  const depth = skin ? skin.thicknessMm * skin.attenuation : 0;
  return {
    u_characterLayers: input?.kind === "eye"
      ? [bounded("irisDepthMm", input.irisDepthMm, 0, 20) / 1000, bounded("irisRadiusUv", input.irisRadiusUv, 0.001, 0.5), 0, 0]
      : input?.kind === "textile" ? [0, 0, bounded("interiorNormalScale", input.interiorNormalScale, -2, 2), 1] : [0, 0, 1, 0],
    u_skinShape: skin ? [skin.distortion, skin.scale, skin.power, 1] : [0, 0, 1, 0],
    u_skinDepth: skin ? [depth / skin.diffusionRadiusMm[0], depth / skin.diffusionRadiusMm[1], depth / skin.diffusionRadiusMm[2], 0] : [0, 0, 0, 0],
    u_skinTint: skin ? [...skin.scatteringColor, 1] : [1, 1, 1, 0],
    u_hairStrands: hair ? [hair.primaryShift, hair.secondaryShift, hair.secondaryWeight, hair.strandPower] : [0, 0, 0, 0]
  };
}

/**
 * Static sRGB card maps only. Integrate linear premultiplied color over each
 * footprint (including odd edges), then choose a coverage-preserving cutoff
 * quantile. Resolve ties deterministically across the level to within one texel.
 */
export function hairCoverageMips(
  base: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  cutoff: number
): Array<{ width: number; height: number; data: Uint8Array }> {
  bounded("alphaCutoff", cutoff, 0, 1);
  if (!Number.isSafeInteger(base.width) || !Number.isSafeInteger(base.height) || base.width <= 0 || base.height <= 0 ||
    base.data.length !== base.width * base.height * 4) throw new RangeError("hair coverage expects packed RGBA8 pixels");
  const threshold = Math.ceil(cutoff * 255);
  let visible = 0;
  for (let i = 3; i < base.data.length; i += 4) if (base.data[i]! >= threshold) visible++;
  const fraction = visible / (base.width * base.height);
  const levels = [{ width: base.width, height: base.height, data: base.data }];
  const linear = Float32Array.from({ length: 256 }, (_, i) => i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4);
  const encode = (v: number) => Math.round(255 * (v < 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  let prev = base;
  while (prev.width > 1 || prev.height > 1) {
    const width = Math.max(1, prev.width >> 1), height = Math.max(1, prev.height >> 1);
    const data = new Uint8Array(width * height * 4);
    const hist = new Uint32Array(256);
    for (let y = 0; y < height; y++) {
      const y0 = Math.floor(y * prev.height / height), y1 = Math.floor((y + 1) * prev.height / height);
      for (let x = 0; x < width; x++) {
        const x0 = Math.floor(x * prev.width / width), x1 = Math.floor((x + 1) * prev.width / width);
        let r = 0, g = 0, b = 0, a = 0;
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
          const k = (yy * prev.width + xx) * 4;
          const alpha = prev.data[k + 3]!;
          r += alpha * linear[prev.data[k]!]!;
          g += alpha * linear[prev.data[k + 1]!]!;
          b += alpha * linear[prev.data[k + 2]!]!;
          a += alpha;
        }
        const d = (y * width + x) * 4;
        if (a > 0) {
          data[d] = encode(r / a);
          data[d + 1] = encode(g / a);
          data[d + 2] = encode(b / a);
        }
        const alpha = Math.round(a / ((x1 - x0) * (y1 - y0)));
        data[d + 3] = alpha;
        hist[alpha] = hist[alpha]! + 1;
      }
    }
    let ties = Math.round(fraction * width * height), boundary = 255;
    while (boundary > 0 && ties > hist[boundary]!) ties -= hist[boundary--]!;
    let accumulator = 0;
    for (let i = 3; i < data.length; i += 4) {
      const alpha = data[i]!;
      let covered = alpha > boundary;
      if (alpha === boundary) {
        accumulator += ties;
        if (accumulator >= hist[boundary]!) {
          covered = true;
          accumulator -= hist[boundary]!;
        }
      }
      data[i] = covered ? Math.max(threshold, alpha) : Math.min(threshold - 1, alpha);
    }
    prev = { width, height, data };
    levels.push({ width, height, data });
  }
  return levels;
}

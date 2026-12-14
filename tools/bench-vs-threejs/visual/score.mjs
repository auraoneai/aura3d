// WP24. Inputs are tightly packed RGB8 display, linear RGB32F radiance and projected
// Uint32 IDs, with zero reserved for background. All error metrics are lower-is-better.
import { deltaE2000 } from "../../look-metrics/region-luma.mjs";

const luma = (data, i) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
const quantile = (sorted, q) => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];
const kernel = Float64Array.from({ length: 11 }, (_, i) => Math.exp(-0.5 * ((i - 5) / 1.5) ** 2));
const sum = kernel.reduce((x, y) => x + y);
for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;

function matchFrames(sample, reference, nMasks) {
  const { width, height } = reference;
  if (![width, height, nMasks].every((n) => Number.isSafeInteger(n) && n > 0) || width * height > 16_777_216) {
    throw new Error("invalid frame extent or empty mask registry");
  }
  const count = width * height;
  for (const frame of [sample, reference]) {
    if (frame.width !== width || frame.height !== height ||
      !(frame.rgb instanceof Uint8Array) || frame.rgb.length !== count * 3 ||
      !(frame.linear instanceof Float32Array) || frame.linear.length !== count * 3 ||
      !(frame.ids instanceof Uint32Array) || frame.ids.length !== count) {
      throw new Error("mismatched display, linear or ID plane");
    }
    let flat = true;
    for (let i = 0; i < count; i++) {
      if (frame.ids[i] > nMasks) throw new Error("unknown projected ID");
      for (let c = 0; c < 3; c++) {
        if (!Number.isFinite(frame.linear[3 * i + c])) throw new Error("nonfinite radiance");
        if (frame.rgb[3 * i + c] !== frame.rgb[c]) flat = false;
      }
    }
    if (flat) throw new Error("blank display image");
  }
}

// Separable 11 × 11 Gaussian moments, with edge replication and an 11-line rolling buffer.
// Values stay in display codes [0,255] so C1 and C2 are expressed in that domain.
function ssimMap(a, b, width, height) {
  const scores = new Float32Array(width * height);
  const strip = new Float64Array(11 * width * 5);
  const c1 = 2.55 ** 2, c2 = 7.65 ** 2;
  const xLuma = new Float64Array(width), yLuma = new Float64Array(width);
  for (let row = 0; row < height + 10; row++) {
    const y = Math.max(0, Math.min(height - 1, row - 5));
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      xLuma[x] = luma(a, i);
      yLuma[x] = luma(b, i);
    }
    for (let x = 0; x < width; x++) {
      let u = 0, v = 0, uu = 0, vv = 0, uv = 0;
      for (let k = 0; k < 11; k++) {
        const j = Math.min(width - 1, Math.max(0, x - 5 + k));
        const ax = xLuma[j], by = yLuma[j], w = kernel[k];
        u += w * ax;
        v += w * by;
        uu += w * ax * ax;
        vv += w * by * by;
        uv += w * ax * by;
      }
      const p = ((row % 11) * width + x) * 5;
      strip[p] = u;
      strip[p + 1] = v;
      strip[p + 2] = uu;
      strip[p + 3] = vv;
      strip[p + 4] = uv;
      if (row < 10) continue;
      u = v = uu = vv = uv = 0;
      for (let k = 0; k < 11; k++) {
        const j = (((row - 10 + k) % 11) * width + x) * 5;
        const w = kernel[k];
        u += w * strip[j];
        v += w * strip[j + 1];
        uu += w * strip[j + 2];
        vv += w * strip[j + 3];
        uv += w * strip[j + 4];
      }
      scores[(row - 10) * width + x] = ((2 * u * v + c1) * (2 * (uv - u * v) + c2)) /
        ((u * u + v * v + c1) * (uu - u * u + vv - v * v + c2));
    }
  }
  return scores;
}

export function scoreFrame(sample, reference, masks) {
  if (!Array.isArray(masks) || new Set(masks).size !== masks.length || masks.some((id) => !id)) throw new Error("invalid masks");
  matchFrames(sample, reference, masks.length);
  const { width, height, ids } = reference;
  const ssim = ssimMap(sample.rgb, reference.rgb, width, height);
  const regions = masks.map(() => ({ union: 0, intersection: 0, ssim: 0, deltaE: [], relative: [], maxDark: 0,
    boundaryPixels: 0, boundaryError: 0 }));
  const seen = new Int32Array(masks.length);
  for (let i = 0; i < ids.length; i++) {
    const a = sample.ids[i], r = ids[i];
    if (a) regions[a - 1].union++;
    if (r && r !== a) regions[r - 1].union++;
    if (r && r === a) regions[r - 1].intersection++;
    const x = i % width, y = Math.floor(i / width);
    const j = 3 * i;
    const diff = Math.abs(luma(sample.rgb, j) - luma(reference.rgb, j));
    let interior = !!r && x >= 2 && y >= 2 && x < width - 2 && y < height - 2;
    let boundary = false;
    // Record both sides of each projected boundary once, even at a multi-region junction.
    for (let yy = Math.max(0, y - 3); yy <= Math.min(height - 1, y + 3); yy++) {
      for (let xx = Math.max(0, x - 3); xx <= Math.min(width - 1, x + 3); xx++) {
        const other = ids[yy * width + xx];
        if (other === r) continue;
        boundary = true;
        if (Math.abs(yy - y) <= 2 && Math.abs(xx - x) <= 2) interior = false;
        if (other && seen[other - 1] !== i + 1) {
          seen[other - 1] = i + 1;
          regions[other - 1].boundaryPixels++;
          regions[other - 1].boundaryError += diff;
        }
      }
    }
    if (!r) continue;
    const region = regions[r - 1];
    if (boundary) {
      region.boundaryPixels++;
      region.boundaryError += diff;
    }
    if (!interior) continue;
    region.ssim += ssim[i];
    region.deltaE.push(deltaE2000(sample.rgb.subarray(j, j + 3), reference.rgb.subarray(j, j + 3)));
    const expected = luma(reference.linear, j);
    const error = Math.abs(luma(sample.linear, j) - expected);
    if (expected > 0.1) region.relative.push(error / expected);
    else region.maxDark = Math.max(region.maxDark, error);
  }
  return Object.fromEntries(regions.map((r, i) => {
    if (!r.deltaE.length || !r.union) throw new Error("empty projected interior mask: " + masks[i]);
    r.deltaE.sort((a, b) => a - b);
    r.relative.sort((a, b) => a - b);
    const metrics = {
      pixels: r.deltaE.length, boundaryPixels: r.boundaryPixels,
      boundaryMeanError: r.boundaryPixels ? r.boundaryError / r.boundaryPixels : null,
      ssim: r.ssim / r.deltaE.length, medianDeltaE: quantile(r.deltaE, 0.5), p95DeltaE: quantile(r.deltaE, 0.95),
      p95Relative: r.relative.length ? quantile(r.relative, 0.95) : 0, maxDark: r.maxDark,
      iou: r.intersection / r.union
    };
    const pass = metrics.ssim >= 0.97 && metrics.medianDeltaE <= 2 && metrics.p95DeltaE <= 5 &&
      metrics.p95Relative <= 0.05 && metrics.maxDark <= 0.005 && metrics.iou >= 0.99;
    return [masks[i], { ...metrics, pass }];
  }));
}

// Reproject errors, not intensities. Coordinates are unjittered current minus previous
// pixel centers. Newly exposed surfaces get two frames to converge, following motion.
export function scoreTemporal(sample, reference, maskCount, previous) {
  matchFrames(sample, reference, maskCount);
  const { width, height, motionXY, visibility } = reference;
  const n = width * height;
  if (!(motionXY instanceof Float32Array) || motionXY.length !== n * 2 ||
    !(visibility instanceof Uint8Array) || visibility.length !== n ||
    (previous && (previous.width !== width || previous.height !== height))) throw new Error("invalid temporal guides or stale history");
  const errors = new Float32Array(n * 3), pending = new Uint8Array(n);
  const residuals = new Float32Array(n);
  let samples = 0, newlyVisible = 0, stale = 0, visible = 0;
  for (let i = 0; i < n; i++) {
    const dx = motionXY[2 * i], dy = motionXY[2 * i + 1];
    const kind = visibility[i];
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || kind > 3 || (reference.ids[i] && !kind)) throw new Error("invalid motion or visibility");
    if (!kind) continue;
    visible++;
    let maxError = 0;
    for (let c = 3 * i; c < 3 * i + 3; c++) {
      errors[c] = sample.rgb[c] - reference.rgb[c];
      maxError = Math.max(maxError, Math.abs(errors[c]));
    }
    if (kind === 2) {
      newlyVisible++;
      pending[i] = maxError > 5 ? 1 : 0;
      continue;
    }
    if (!previous) continue;
    const x = (i % width) - dx, y = Math.floor(i / width) - dy;
    if (x < 0 || x > width - 1 || y < 0 || y > height - 1) throw new Error("motion exits prior frame without disocclusion");
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
    const fx = x - x0, fy = y - y0;
    const p = width * y0 + x0, q = width * y0 + x1, s = width * y1 + x0, t = width * y1 + x1;
    if (previous.pending[Math.round(y) * width + Math.round(x)] && maxError > 5) stale++;
    if (kind !== 1) continue;
    let residual = 0;
    for (let c = 0; c < 3; c++) {
      const prior = previous.errors;
      const top = (1 - fx) * prior[p * 3 + c] + fx * prior[q * 3 + c];
      const bottom = (1 - fx) * prior[s * 3 + c] + fx * prior[t * 3 + c];
      residual = Math.max(residual, Math.abs(errors[i * 3 + c] - ((1 - fy) * top + fy * bottom)));
    }
    residuals[samples++] = residual;
  }
  if (!visible || (previous && !samples)) throw new Error("no visible temporal controls");
  const p95 = samples ? quantile(residuals.subarray(0, samples).sort(), 0.95) : 0;
  return { pass: p95 <= 3 && stale === 0, p95, samples, newlyVisible, stale, state: { width, height, pending, errors } };
}

export function scoreGates(scene, values) {
  if (!values || Object.keys(values).length !== Object.keys(scene.gates).length) throw new Error("incomplete or extra scene gates");
  return Object.fromEntries(Object.entries(scene.gates).map(([name, [op, limit]]) => {
    const v = values[name];
    if (!Number.isFinite(v) || v < 0) throw new Error("invalid local metric " + name);
    const pass = op === "<=" ? v <= limit : op === "<" ? v < limit : op === ">=" ? v >= limit : v === limit;
    return [name, { value: v, threshold: op + " " + limit, pass }];
  }));
}

// Independent seeds move particle coverage. Compare the per-seed mean radiance of
// each region, its sample variance across seeds, and the fraction of covered pixels.
// A zero ID is background. A missing region cannot be hidden by another seed.
export function measureRegions(frame, masks) {
  const pixels = new Float64Array(masks.length);
  const radiance = new Float64Array(masks.length);
  for (let i = 0; i < frame.ids.length; i++) {
    const id = frame.ids[i];
    if (id === 0) continue;
    if (id > masks.length) throw new Error("invalid mask in stochastic output");
    const y = luma(frame.linear, 3 * i);
    if (!Number.isFinite(y)) throw new Error("nonfinite stochastic radiance");
    pixels[id - 1]++;
    radiance[id - 1] += y;
  }
  return Object.fromEntries(masks.map((name, i) => {
    if (!pixels[i]) throw new Error("empty stochastic mask: " + name);
    return [name, { mean: radiance[i] / pixels[i], coverage: pixels[i] / frame.ids.length }];
  }));
}

export function scoreSeeds(samples, masks, firstSeed) {
  const seen = new Set(samples.map((s) => s.seed));
  if (samples.length !== 16 || !samples.every((_, i) => seen.has(firstSeed + i))) throw new Error("missing common seed");
  return Object.fromEntries(masks.map((mask) => {
    const summarize = (arm) => {
      const means = samples.map((s) => s[arm][mask].mean);
      const coverage = samples.map((s) => s[arm][mask].coverage);
      if (!means.every(Number.isFinite) || !coverage.every((x) => x > 0 && x <= 1)) throw new Error("invalid stochastic sample");
      const mean = means.reduce((a, b) => a + b) / means.length;
      const variance = means.reduce((a, b) => a + (b - mean) ** 2, 0) / (means.length - 1);
      return { mean, variance, coverage: coverage.reduce((a, b) => a + b) / coverage.length };
    };
    const observed = summarize("sample");
    const reference = summarize("reference");
    const coverageError = Math.abs(observed.coverage - reference.coverage);
    const meanError = Math.abs(observed.mean - reference.mean);
    const tolerance = reference.mean > 0.1 ? 0.05 * reference.mean : 0.005;
    const varianceDifference = observed.variance - reference.variance;
    return [mask, { observed, reference, varianceDifference, coverageError, meanError, tolerance,
      pass: meanError <= tolerance && coverageError <= 0.02 }];
  }));
}

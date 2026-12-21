/**
 * Merged lobe texture packs sample every layer through one repeat / trilinear sampler, and each slot reproduces its
 * own glTF sampler in the shader (LOBE_PACK_EMULATION_GLSL / _WGSL). This evaluates the shipped shader text on the
 * CPU (support/shaderEval.ts): the array read is a host reference of what the pack's real sampler returns (bilinear,
 * repeat, box mips), and the expected value is an independent reference of the slot's own sampler on its source
 * texture, per the GL ES 3.0 sampling rules (wrap, nearest / linear, mipmap nearest / linear, lambda from derivatives).
 */
import { describe, expect, it } from "vitest";
import { LOBE_PACK_EMULATION_GLSL, LOBE_PACK_EMULATION_WGSL } from "../../../packages/rendering/src/materials/LobeTexturePack";
import { components, shaderModule, vec, type Value } from "./support/shaderEval";

type Level = { readonly w: number; readonly h: number; readonly texels: readonly number[][] };
type Wrap = 0 | 1 | 2 | 3;

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

/** Box-filtered mip chain of a w x h RGBA texture. */
function mips(w: number, h: number, texels: number[][]): Level[] {
  const levels: Level[] = [{ w, h, texels }];
  while (levels.at(-1)!.w > 1 || levels.at(-1)!.h > 1) {
    const top = levels.at(-1)!;
    const nw = Math.max(1, top.w >> 1), nh = Math.max(1, top.h >> 1);
    const next: number[][] = [];
    for (let y = 0; y < nh; y += 1) for (let x = 0; x < nw; x += 1) {
      const taps = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => top.texels[Math.min(top.h - 1, y * 2 + dy!) * top.w + Math.min(top.w - 1, x * 2 + dx!)]!);
      next.push([0, 1, 2, 3].map((c) => taps.reduce((sum, tap) => sum + tap[c]!, 0) / 4));
    }
    levels.push({ w: nw, h: nh, texels: next });
  }
  return levels;
}

/** GL ES 3.0 texel index wrap (section 3.8.10). */
function wrapIndex(i: number, size: number, mode: Wrap): number {
  if (mode === 0) return ((i % size) + size) % size;
  if (mode === 1) return Math.min(size - 1, Math.max(0, i));
  if (mode === 3) return Math.min(size - 1, i < 0 ? -1 - i : i);
  const m = ((i % (2 * size)) + 2 * size) % (2 * size);
  return m < size ? m : 2 * size - 1 - m;
}

/** One level of a texture read with the given wrap modes and filter. */
function sampleLevel(level: Level, u: number, v: number, wrapU: Wrap, wrapV: Wrap, nearest: boolean): number[] {
  const at = (x: number, y: number) => level.texels[wrapIndex(y, level.h, wrapV) * level.w + wrapIndex(x, level.w, wrapU)]!;
  if (nearest) return [...at(Math.floor(u * level.w), Math.floor(v * level.h))];
  const x = u * level.w - 0.5, y = v * level.h - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  return [0, 1, 2, 3].map((c) =>
    (1 - fx) * (1 - fy) * at(x0, y0)[c]! + fx * (1 - fy) * at(x0 + 1, y0)[c]! + (1 - fx) * fy * at(x0, y0 + 1)[c]! + fx * fy * at(x0 + 1, y0 + 1)[c]!);
}

/** The slot's own sampler on its source (GL ES 3.0 lambda / level selection, no lod bias or clamps). */
function reference(levels: Level[], u: number, v: number, lambda: number, wrapU: Wrap, wrapV: Wrap, magNearest: boolean, minMode: number): number[] {
  if (lambda <= 0) return sampleLevel(levels[0]!, u, v, wrapU, wrapV, magNearest);
  const nearest = minMode === 0 || minMode === 2 || minMode === 4;
  if (minMode < 2) return sampleLevel(levels[0]!, u, v, wrapU, wrapV, nearest);
  const q = levels.length - 1;
  const d = Math.min(lambda, q);
  if (minMode < 4) return sampleLevel(levels[Math.min(q, Math.round(d))]!, u, v, wrapU, wrapV, nearest);
  const low = Math.floor(d), high = Math.min(low + 1, q), t = d - low;
  const a = sampleLevel(levels[low]!, u, v, wrapU, wrapV, nearest), b = sampleLevel(levels[high]!, u, v, wrapU, wrapV, nearest);
  return a.map((value, c) => value * (1 - t) + b[c]! * t);
}

/** Nearest scale-up of a w x h texture by an integer factor (the pack copy of a nearest slot). */
function upscale(w: number, h: number, texels: number[][], factor: number): number[][] {
  const out: number[][] = [];
  for (let y = 0; y < h * factor; y += 1) for (let x = 0; x < w * factor; x += 1) out.push(texels[Math.floor(y / factor) * w + Math.floor(x / factor)]!);
  return out;
}

const SOURCE = 4;
const rand = random(7);
const source = Array.from({ length: SOURCE * SOURCE }, () => [rand(), rand(), rand(), 1]);
const sourceLevels = mips(SOURCE, SOURCE, source);

function harness(lang: "glsl" | "wgsl", arrayLevels: Level[], derivative = 0) {
  // The pack's real sampler: bilinear, repeat on both axes, trilinear between levels.
  const read = (...args: Value[]): Value => {
    const coord = components(args[lang === "glsl" ? 1 : 2]!);
    const level = Number(args[lang === "glsl" ? 2 : 4]);
    const low = Math.floor(level), t = level - low;
    const a = sampleLevel(arrayLevels[low]!, coord[0]!, coord[1]!, 0, 0, false);
    if (t === 0) return vec(...a);
    const b = sampleLevel(arrayLevels[Math.min(low + 1, arrayLevels.length - 1)]!, coord[0]!, coord[1]!, 0, 0, false);
    return vec(...a.map((value, c) => value * (1 - t) + b[c]! * t));
  };
  const dx = () => vec(derivative, 0);
  const dy = () => vec(0, 0);
  return shaderModule(lang === "glsl" ? LOBE_PACK_EMULATION_GLSL : LOBE_PACK_EMULATION_WGSL, {
    lang,
    host: lang === "glsl"
      ? { textureLod: (_s, coord, level) => read(null, vec(...components(coord!).slice(0, 2)), level!), dFdx: dx, dFdy: dy }
      : { textureSampleLevel: (_t, _s, coord, _layer, level) => read(null, null, coord!, null, level!), dpdx: dx, dpdy: dy }
  });
}

const COORDS = [-1.37, -0.5, -0.02, 0, 0.01, 0.124, 0.125, 0.3, 0.5, 0.874, 0.99, 1, 1.03, 1.6, 2.41];
const WRAPS: readonly Wrap[] = [0, 1, 2, 3];

describe.each(["glsl", "wgsl"] as const)("lobe pack sampler emulation (%s)", (lang) => {
  it("reproduces every address mode with linear and nearest magnification at level 0", () => {
    const m = harness(lang, sourceLevels);
    for (const wrapU of WRAPS) for (const wrapV of WRAPS) for (const nearest of [false, true]) for (const u of COORDS) for (const v of COORDS) {
      const args: Value[] = lang === "glsl"
        ? [null, vec(u, v), 0, 0, 0, vec(SOURCE, SOURCE), { t: "vec", k: "i", c: [wrapU, wrapV] }, nearest]
        : [null, null, vec(u, v), 0, 0, 0, vec(SOURCE, SOURCE), { t: "vec", k: "i", c: [wrapU, wrapV] }, nearest];
      const got = components(m.call("a3dLobePackLevel", ...args));
      const want = sampleLevel(sourceLevels[0]!, u, v, wrapU, wrapV, nearest);
      got.forEach((value, c) => expect(value, `wrap ${wrapU}/${wrapV} nearest ${nearest} uv ${u},${v} c${c}`).toBeCloseTo(want[c]!, 9));
    }
  });

  it("reads a nearest slot scaled up into a larger array through the level bias", () => {
    // A 4 x 4 nearest slot in a 16 x 16 array: the copy is a nearest 4x scale-up, source level 0 is array level 2.
    const arrayLevels = mips(SOURCE * 4, SOURCE * 4, upscale(SOURCE, SOURCE, source, 4));
    const m = harness(lang, arrayLevels);
    for (const wrapU of WRAPS) for (const u of COORDS) for (const v of COORDS) {
      const args: Value[] = lang === "glsl"
        ? [null, vec(u, v), 0, 0, 2, vec(SOURCE, SOURCE), { t: "vec", k: "i", c: [wrapU, 1] }, true]
        : [null, null, vec(u, v), 0, 0, 2, vec(SOURCE, SOURCE), { t: "vec", k: "i", c: [wrapU, 1] }, true];
      const got = components(m.call("a3dLobePackLevel", ...args));
      const want = sampleLevel(sourceLevels[0]!, u, v, wrapU, 1, true);
      got.forEach((value, c) => expect(value, `wrap ${wrapU} uv ${u},${v}`).toBeCloseTo(want[c]!, 9));
    }
  });

  it("selects magnification, minification and mip mode from the UV derivatives like the slot's own sampler", () => {
    // lambda = log2(derivative * size): magnified, between levels, and past the last level.
    for (const lambda of [-1, 0.3, 1, 1.4, 1.75, 3.2]) {
      const m = harness(lang, sourceLevels, 2 ** lambda / SOURCE);
      for (const minMode of [0, 1, 2, 3, 4, 5]) for (const magNearest of [false, true]) for (const wrap of [0, 1, 2] as const) for (const [u, v] of [[0.13, 0.62], [0.9, 0.05], [1.37, -0.4]] as const) {
        const args: Value[] = lang === "glsl"
          ? [null, vec(u, v), 0, vec(SOURCE, SOURCE), sourceLevels.length, 0, { t: "vec", k: "i", c: [wrap, wrap] }, magNearest, minMode]
          : [null, null, vec(u, v), 0, vec(SOURCE, SOURCE), sourceLevels.length, 0, { t: "vec", k: "i", c: [wrap, wrap] }, magNearest, minMode];
        const got = components(m.call("a3dLobePackEmu", ...args));
        const want = reference(sourceLevels, u, v, lambda, wrap, wrap, magNearest, minMode);
        got.forEach((value, c) => expect(value, `lambda ${lambda} min ${minMode} mag ${magNearest} wrap ${wrap} uv ${u},${v}`).toBeCloseTo(want[c]!, 6));
      }
    }
  });
});

/**
 * The reference checks in brdf-lobes-reference.test.ts must be able to fail. Each case applies one plausible
 * formula error to the shipped GLSL chunk text and shows that the same reference comparison and tolerance now
 * rejects it (the unmutated text passes in the main suite).
 */
import { describe, expect, it } from "vitest";
import { COMMON_CHUNK_GLSL } from "../../../packages/rendering/src/program/chunks/common.glsl";
import { BRDF_CHUNK_GLSL } from "../../../packages/rendering/src/program/chunks/brdf.glsl";
import { A3D_PRD04_BSDF_LOBES_COMMON } from "../../../packages/rendering/src/shaders/physical/bsdf_lobes_common.glsl";
import { A3D_PRD04_CLEARCOAT } from "../../../packages/rendering/src/shaders/physical/clearcoat.glsl";
import { A3D_PRD04_SHEEN } from "../../../packages/rendering/src/shaders/physical/sheen.glsl";
import { A3D_PRD04_ANISOTROPY } from "../../../packages/rendering/src/shaders/physical/anisotropy.glsl";
import { A3D_PRD04_SPECULAR_IOR } from "../../../packages/rendering/src/shaders/physical/specular_ior.glsl";
import { A3D_PRD04_VOLUME } from "../../../packages/rendering/src/shaders/physical/volume.glsl";
import { A3D_PRD04_IRIDESCENCE } from "../../../packages/rendering/src/shaders/physical/iridescence.glsl";
import { components, shaderModule, vec, type ShaderModule } from "./support/shaderEval";
import * as K from "./support/khronosReference";

const REL = 2 ** -12, ABS = 2 ** -20;
const N: K.V3 = [0, 0, 1], L = K.direction(45, 30), V = K.direction(30, 150);
const v3 = (a: K.V3) => vec(a[0], a[1], a[2]);
const withinTolerance = (actual: number[], expected: readonly number[]) =>
  expected.every((e, i) => Math.abs(actual[i]! - e) <= ABS + REL * Math.abs(e));

function build(chunk: { glsl: string }, mutate: (source: string) => string, mustChange = true): ShaderModule {
  const mutated = mutate(chunk.glsl);
  if (mustChange && mutated === chunk.glsl) throw new Error("mutation did not apply");
  return shaderModule([COMMON_CHUNK_GLSL, BRDF_CHUNK_GLSL, A3D_PRD04_BSDF_LOBES_COMMON.glsl, A3D_PRD04_SPECULAR_IOR.glsl, mutated].join("\n"),
    { lang: "glsl", f32: true, defines: { A3D_TRANSMISSION: 1 } });
}

const cases: { name: string; chunk: { glsl: string }; mutate: (s: string) => string; check: (m: ShaderModule) => boolean }[] = [
  { name: "clearcoat F0 0.05 instead of 0.04", chunk: A3D_PRD04_CLEARCOAT, mutate: (s) => s.replace("F_Schlick(vec3(0.04), 1.0, saturate(dot(viewDir, h)))", "F_Schlick(vec3(0.05), 1.0, saturate(dot(viewDir, h)))"),
    check: (m) => withinTolerance(components(m.call("a3dPrd04ClearcoatDirect", v3(L), v3(V), v3(N), 0.3)), K.clearcoatBrdf(L, V, N, 0.3)) },
  { name: "clearcoat alpha = roughness (not squared)", chunk: A3D_PRD04_CLEARCOAT, mutate: (s) => s.replace("float alpha = max(roughness * roughness, 0.002);", "float alpha = max(roughness, 0.002);"),
    check: (m) => withinTolerance(components(m.call("a3dPrd04ClearcoatDirect", v3(L), v3(V), v3(N), 0.3)), K.clearcoatBrdf(L, V, N, 0.3)) },
  { name: "sheen visibility without the product term", chunk: A3D_PRD04_SHEEN, mutate: (s) => s.replace("4.0 * (nDotL + nDotV - nDotL * nDotV)", "4.0 * (nDotL + nDotV)"),
    check: (m) => withinTolerance(components(m.call("a3dPrd04SheenDirect", v3(L), v3(V), v3(N), vec(1, 1, 1), 0.5)), K.sheenBrdf(L, V, N, [1, 1, 1], 0.5)) },
  { name: "sheen Charlie exponent 1/alpha instead of 1/(2 alpha) on sin^2", chunk: A3D_PRD04_SHEEN, mutate: (s) => s.replace("pow(sinSquared, 0.5 * inverseAlpha)", "pow(sinSquared, inverseAlpha)"),
    check: (m) => withinTolerance(components(m.call("a3dPrd04SheenDirect", v3(L), v3(V), v3(N), vec(1, 1, 1), 0.5)), K.sheenBrdf(L, V, N, [1, 1, 1], 0.5)) },
  { name: "anisotropy alpha_t = mix(alpha, 1, s) instead of s^2", chunk: A3D_PRD04_ANISOTROPY, mutate: (s) => s.replace("1.0, pow2(lobes.anisotropy)), 0.002)", "1.0, lobes.anisotropy), 0.002)"),
    check: (m) => {
      const lobes = { t: "ref" as const, value: m.struct("A3DPrd04Lobes"), get() { return this.value; }, set(x: never) { this.value = x; } };
      m.call("a3dPrd04AnisotropyInit", lobes as never, vec(0.6, 0), vec(0, 0, 0, 0), false, vec(1, 0, 0), vec(0, 1, 0), 0.4);
      const alpha = 0.16;
      return withinTolerance([(lobes.value as { f: Record<string, number> }).f.alphaT!], [alpha + (1 - alpha) * 0.36]);
    } },
  { name: "specular F0 without the min(..., 1) clamp", chunk: A3D_PRD04_SPECULAR_IOR, mutate: (s) => s.replace("return clamp(a3dPrd04IorToF0(vec3(max(ior, 1e-4)), 1.0) * colorFactor, 0.0, 1.0)", "return (a3dPrd04IorToF0(vec3(max(ior, 1e-4)), 1.0) * colorFactor)"),
    check: (m) => withinTolerance(components(m.call("a3dPrd04SpecIorSpecularColor", 3, vec(8, 8, 8), 1)), K.specularF0F90(3, [8, 8, 8], 1, [0, 0, 0], 0).f0) },
  { name: "Beer-Lambert with the distance ratio inverted", chunk: A3D_PRD04_VOLUME, mutate: (s) => s.replace("vec3(pathLength / attenuationDistance)", "vec3(attenuationDistance / pathLength)"),
    check: (m) => withinTolerance(components(m.call("a3dVolumeAttenuation", 2.4, vec(0.9, 0.6, 0.3), 4.5)), K.beerLambert(2.4, [0.9, 0.6, 0.3], 4.5)) },
  { name: "thin film optical path without cos(theta_2)", chunk: A3D_PRD04_IRIDESCENCE, mutate: (s) => s.replace("cos(4.0 * PI * n2 * thickness * c2 / wavelength)", "cos(4.0 * PI * n2 * thickness / wavelength)"),
    check: (m) => {
      const good = shaderModule([COMMON_CHUNK_GLSL, BRDF_CHUNK_GLSL, A3D_PRD04_BSDF_LOBES_COMMON.glsl, A3D_PRD04_IRIDESCENCE.glsl].join("\n"), { lang: "glsl", f32: true });
      const expected = components(good.call("a3dPrd04EvalIridescence", 1, 1.3, 0.5, 400, vec(0.04, 0.04, 0.04)));
      return withinTolerance(components(m.call("a3dPrd04EvalIridescence", 1, 1.3, 0.5, 400, vec(0.04, 0.04, 0.04))), expected);
    } }
];

describe("reference comparisons reject a wrong lobe formula", () => {
  for (const entry of cases) it(entry.name, () => {
    expect(entry.check(build(entry.chunk, (s) => s, false)), "unmutated passes").toBe(true);
    expect(entry.check(build(entry.chunk, entry.mutate)), "mutated fails").toBe(false);
  });
});

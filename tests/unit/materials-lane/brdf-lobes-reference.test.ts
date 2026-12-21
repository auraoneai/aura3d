/**
 * Audit row 15: the shipped physical-lobe shader functions, evaluated on the CPU (support/shaderEval.ts) from the exact
 * chunk text the renderer registers, against independent binary64 evaluations of the Khronos extension formulas
 * (support/khronosReference.ts) at sample points that include normal, oblique, grazing and boundary inputs.
 *
 * Three production sources per lobe where they exist:
 *   glsl       WebGL2 forward/generated path: `ShaderChunk.glsl` of the PRD-04 chunks + brdf/common chunks.
 *   wgslTwin   WebGPU portable/graph path: `ShaderChunk.wgsl` twins of the same chunks.
 *   generated  WebGPU generated PBR program: lobe functions extracted from a real createGeneratedPbrProgram fragment.
 *
 * Every evaluation rounds each arithmetic result to binary32 (Math.fround), as the GPU does. Tolerance: relative
 * 2^-12 plus absolute 2^-20 against the binary64 reference. A chain of ~50 binary32 operations accumulates at most
 * ~50 ulp (~3e-6 relative); 2^-12 (2.4e-4) leaves margin for pow/exp of large exponents (Charlie D raises sin^2 to
 * 1/(2 alpha) up to ~50, which amplifies a 1-ulp input error ~50x) while staying ~400x below the smallest effect a
 * wrong formula produces at these samples (a swapped visibility or a missing factor moves results by >10%).
 * Model differences (iridescence Fourier vs Airy, qualitative vs energy-preserving Oren-Nayar) are measured and
 * bounded separately, with the measured numbers in the assertion messages.
 */
import { describe, expect, it } from "vitest";
import { components, ref, vec, type ShaderModule, type Value } from "./support/shaderEval";
import { glslModule, lobeChunksAreRegistered, wgslGeneratedModule, wgslTwinModule } from "./support/productionShaders";
import * as K from "./support/khronosReference";
import { evalIridescence } from "../../qr/prd04/oracles/native-reference-optics";
import { A3D_SHEEN_ALBEDO_LUT, A3D_SHEEN_ALBEDO_LUT_SIZE } from "../../../packages/rendering/src/shaders/physical/sheenAlbedoLut";
import { PRD04_CALL_CHUNKS } from "../../../packages/rendering/src/shaders/physical/lobe_calls.glsl";
import { A3D_PRD04_TRANSMISSION } from "../../../packages/rendering/src/shaders/physical/transmission.glsl";
import { PHYSICAL_LIGHTING_WGSL } from "../../../packages/rendering/src/webgpu/PhysicalLighting.wgsl";
import { extractWgslFunction, shaderModule } from "./support/shaderEval";

const REL = 2 ** -12, ABS = 2 ** -20;
const v3 = (a: K.V3): Value => vec(a[0], a[1], a[2]);

function expectClose(actual: Value | number[], expected: readonly number[] | number, label: string, rel = REL, abs = ABS): void {
  const a = Array.isArray(actual) ? actual : components(actual as Value);
  const e = typeof expected === "number" ? [expected] : [...expected];
  expect(a.length, label).toBe(e.length);
  for (let i = 0; i < e.length; i++) {
    const bound = abs + rel * Math.abs(e[i]!);
    expect(Math.abs(a[i]! - e[i]!), `${label}[${i}]: shader ${a[i]} vs reference ${e[i]} (bound ${bound.toExponential(2)})`).toBeLessThanOrEqual(bound);
  }
}

const N: K.V3 = [0, 0, 1];
/** (light theta, light phi, view theta, view phi) in degrees: normal, oblique, opposite-azimuth, near-grazing. */
const GEOMETRY: readonly [number, number, number, number][] = [
  [0, 0, 0, 0], [20, 0, 35, 180], [45, 30, 45, 210], [60, 90, 10, 270], [30, 0, 30, 0],
  [75, 0, 75, 180], [80, 45, 20, 100], [5, 0, 85, 180], [50, 120, 70, 300], [85, 10, 60, 190], [40, 0, 40, 90]
];
const directions = GEOMETRY.map(([lt, lp, vt, vp]) => ({ l: K.direction(lt, lp), v: K.direction(vt, vp), label: `L(${lt},${lp}) V(${vt},${vp})` }));
const ROUGHNESS = [0.15, 0.35, 0.6, 1];

let glsl: ShaderModule, twin: ShaderModule, generated: ShaderModule;
const modules = () => {
  glsl ??= glslModule({ f32: true });
  twin ??= wgslTwinModule({ f32: true });
  generated ??= wgslGeneratedModule({ f32: true });
  return { glsl, twin, generated };
};

describe("the shader text under test is the registered production text", () => {
  it("uses the chunk objects the renderer registers", () => {
    expect(lobeChunksAreRegistered()).toBe(true);
  });
});

describe("KHR_materials_clearcoat", () => {
  it("coat specular F(0.04,1) D V matches the spec at 44 points on GLSL, WGSL twin and the generated WebGPU program", () => {
    const { glsl, twin, generated } = modules();
    for (const { l, v, label } of directions) for (const r of ROUGHNESS) {
      const expected = K.clearcoatBrdf(l, v, N, r);
      expectClose(glsl.call("a3dPrd04ClearcoatDirect", v3(l), v3(v), v3(N), r), expected, `glsl ${label} r${r}`);
      expectClose(twin.call("a3dPrd04ClearcoatDirect", v3(l), v3(v), v3(N), r), expected, `twin ${label} r${r}`);
      expectClose(generated.call("generatedClearcoatDirect", v3(N), v3(v), v3(l), r), expected, `generated ${label} r${r}`);
    }
  });

  it("uses the coat's own normal, not the base normal", () => {
    const { glsl } = modules();
    const coatNormal = K.normalize([0.3, -0.2, 1]);
    const l = K.direction(40, 0), v = K.direction(30, 200);
    expectClose(glsl.call("a3dPrd04ClearcoatDirect", v3(l), v3(v), v3(coatNormal), 0.3), K.clearcoatBrdf(l, v, coatNormal, 0.3), "tilted coat normal");
    expect(Math.abs(K.clearcoatBrdf(l, v, coatNormal, 0.3)[0] - K.clearcoatBrdf(l, v, N, 0.3)[0])).toBeGreaterThan(1e-3);
  });

  it("layers the base as base (1 - coat Fc(Nc.V)) + coat f_coat", () => {
    const { glsl, twin } = modules();
    const base: K.V3 = [0.4, 0.2, 0.1], direct: K.V3 = [0.3, 0.3, 0.3], indirect: K.V3 = [0.05, 0.06, 0.07];
    for (const { v, label } of directions) for (const coat of [0, 0.35, 1]) {
      const expected = K.clearcoatLayer(base, coat, N, v, direct, indirect);
      for (const [name, m] of [["glsl", glsl], ["twin", twin]] as const) {
        expectClose(m.call("a3dPrd04ComposeClearcoat", v3(base), coat, v3(N), v3(v), v3(direct), v3(indirect)), expected, `${name} ${label} coat ${coat}`);
      }
    }
  });

  it("samples the coat factor from texture R and coat roughness from texture G (with the 0.0525 floor)", () => {
    const { glsl, twin } = modules();
    for (const [factor, roughness, texR, texG] of [[0.8, 0.5, 0.5, 0.6], [1, 1, 1, 0.2], [0.3, 0.9, 0.25, 1]] as const) {
      for (const [name, m] of [["glsl", glsl], ["twin", twin]] as const) {
        const lobes = ref(m.struct("A3DPrd04Lobes"));
        m.call("a3dPrd04ClearcoatInit", lobes, factor, roughness, vec(texR, 0.9, 0.9, 0.9), vec(0.9, texG, 0.9, 0.9), v3(N), 0);
        const f = (lobes.value as { f: Record<string, number> }).f;
        expectClose([f.clearcoat!], factor * texR, `${name} coat factor`);
        expectClose([f.clearcoatRoughness!], Math.max(roughness * texG, 0.0525), `${name} coat roughness`);
      }
    }
  });
});

describe("KHR_materials_sheen", () => {
  it("sheen BRDF color * Charlie D * Neubelt V matches at 44 points on all three sources", () => {
    const { glsl, twin, generated } = modules();
    const color: K.V3 = [0.9, 0.4, 0.2];
    for (const { l, v, label } of directions) for (const r of ROUGHNESS) {
      const nl = K.dot(N, l), nv = K.dot(N, v);
      const nh = K.dot(N, K.normalize(K.add(l, v)));
      // Inside the shader's documented guards: D defined (nh < 1), Charlie sin^2 floor 2^-7, V bounded to 1.
      if (nh >= 1 - 1e-9 || 1 - nh * nh < 0.0078125 || K.vNeubelt(nv, nl) > 1) continue;
      const expected = K.sheenBrdf(l, v, N, color, r);
      expectClose(glsl.call("a3dPrd04SheenDirect", v3(l), v3(v), v3(N), v3(color), r), expected, `glsl ${label} r${r}`);
      expectClose(twin.call("a3dPrd04SheenDirect", v3(l), v3(v), v3(N), v3(color), r), expected, `twin ${label} r${r}`);
      expectClose(generated.call("generatedSheenDirect", v3(N), v3(v), v3(l), v3(color), r), expected, `generated ${label} r${r}`);
    }
  });

  it("Charlie D and Neubelt V match the published forms at their sample points", () => {
    const { glsl, twin } = modules();
    for (const r of [0.05, 0.2, 0.5, 0.8, 1]) for (const nh of [0, 0.3, 0.7, 0.95]) {
      const expected = Math.min(K.dCharlie(r, nh), 65504);
      // Below roughness 0.0447 the alpha floor 0.002 applies (documented in the chunk).
      const shaderR = r;
      if (r * r < 0.002) continue;
      expectClose([glsl.call("a3dPrd04DCharlie", shaderR, nh) as number], expected, `glsl D r${r} nh${nh}`);
      expectClose([twin.call("a3dPrd04DCharlie", shaderR, nh) as number], expected, `twin D r${r} nh${nh}`);
    }
    for (const [nv, nl] of [[1, 1], [0.6, 0.8], [0.3, 0.9], [0.5, 0.5]] as const) {
      expectClose([glsl.call("a3dPrd04VNeubelt", nv, nl) as number], Math.min(K.vNeubelt(nv, nl), 1), `V ${nv},${nl}`);
    }
  });

  it("the directional-albedo table holds the hemisphere integral of the shipped lobe (D min(V, 1) N.L) at every node", () => {
    const { glsl, twin, generated } = modules();
    const last = A3D_SHEEN_ALBEDO_LUT_SIZE - 1;
    let worstNode = 0;
    // Cubic-warped nodes: cell i holds (i / last)^3 on both axes.
    for (let i = 4; i <= last; i += 4) for (let j = 4; j <= last; j += 4) {
      const r = (i / last) ** 3, mu = (j / last) ** 3;
      if (r < 0.02) continue;
      const integral = Math.min(K.sheenAlbedo(mu, r, 160, true), 1);
      const table = glsl.call("a3dPrd04IBLSheen", mu, r) as number;
      worstNode = Math.max(worstNode, Math.abs(table - integral));
      // 3 x 10^-3: 160 x 320 midpoint quadrature (converged to 5e-5 for r >= 0.02) plus the table's 16384-sample generation noise.
      expect(Math.abs(table - integral), `E(mu ${mu.toFixed(4)}, r ${r.toFixed(4)}): table ${table} vs integral ${integral}`).toBeLessThan(3e-3);
      expectClose([twin.call("a3dPrd04IBLSheen", mu, r) as number], table, `twin table ${mu},${r}`);
      expectClose([generated.call("generatedSheenAlbedo", mu, r) as number], table, `generated table ${mu},${r}`);
    }
    expect(worstNode).toBeGreaterThan(0); // a real comparison, not the same numbers
    expect(A3D_SHEEN_ALBEDO_LUT).toHaveLength(A3D_SHEEN_ALBEDO_LUT_SIZE ** 2);
  });

  it("between nodes, the cubic-warped 64 x 64 read stays within 0.004 of the integral everywhere (r >= 0.02, mu >= 0.01)", () => {
    const { glsl } = modules();
    let worst = 0, worstAt = "";
    for (const r of [0.02, 0.03, 0.05, 0.08, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.75, 0.9, 1]) for (const mu of [0.01, 0.02, 0.05, 0.08, 0.1, 0.15, 0.2, 0.3, 0.35, 0.5, 0.65, 0.8, 0.95, 1]) {
      const integral = Math.min(K.sheenAlbedo(mu, r, 160, true), 1);
      const table = glsl.call("a3dPrd04IBLSheen", mu, r) as number;
      const d = Math.abs(table - integral);
      if (d > worst) { worst = d; worstAt = `mu ${mu}, r ${r}: table ${table.toFixed(4)} integral ${integral.toFixed(4)}`; }
    }
    expect(worst, worstAt).toBeLessThan(0.004);
    console.info(`sheen albedo table: largest off-node interpolation error ${worst.toFixed(4)} at ${worstAt}`);
  });

  it("scales the layer below by 1 - max(sheenColor) E (view and max(view, light) forms)", () => {
    const { glsl, twin } = modules();
    for (const color of [[0.9, 0.4, 0.2], [0.1, 0.1, 0.6], [1, 1, 1]] as K.V3[]) for (const { l, v, label } of directions) {
      const r = 0.6;
      const eView = glsl.call("a3dPrd04IBLSheen", K.dot(N, v), r) as number;
      const eLight = glsl.call("a3dPrd04IBLSheen", K.dot(N, l), r) as number;
      for (const [name, m] of [["glsl", glsl], ["twin", twin]] as const) {
        expectClose([m.call("a3dPrd04SheenEnergyCompensationIndirect", v3(N), v3(v), v3(color), r) as number], K.sheenScaling(color, eView), `${name} indirect ${label}`);
        expectClose([m.call("a3dPrd04SheenEnergyCompensation", v3(N), v3(v), v3(l), v3(color), r) as number], K.sheenScaling(color, Math.max(eView, eLight)), `${name} direct ${label}`);
      }
    }
  });

  it("samples sheen color from texture RGB and sheen roughness from texture A", () => {
    const { glsl, twin } = modules();
    for (const [name, m] of [["glsl", glsl], ["twin", twin]] as const) {
      const lobes = ref(m.struct("A3DPrd04Lobes"));
      m.call("a3dPrd04SheenInit", lobes, vec(0.8, 0.6, 0.4), 0.7, vec(0.5, 0.25, 1, 0.3), vec(0.1, 0.2, 0.3, 0.5));
      const f = (lobes.value as { f: Record<string, Value> }).f;
      expectClose(f.sheenColor!, [0.4, 0.15, 0.4], `${name} color`);
      expectClose([f.sheenRoughness as number], 0.35, `${name} roughness`);
    }
  });
});

describe("KHR_materials_specular and KHR_materials_ior", () => {
  const cases: [number, K.V3, number][] = [[1.5, [1, 1, 1], 1], [1.33, [1, 0.5, 0.2], 0.7], [2.4, [1, 1, 1], 0.25], [1.0, [1, 1, 1], 1], [3, [4, 4, 4], 1], [1.8, [0.2, 0.9, 1], 0]];
  it("F0 = min(F0(ior) specularColor, 1) specular and F90 = specular, blended toward metal by metallic", () => {
    const { glsl, twin } = modules();
    for (const [ior, color, specular] of cases) for (const metallic of [0, 0.5, 1]) {
      const base: K.V3 = [0.9, 0.6, 0.3];
      const { f0, f90 } = K.specularF0F90(ior, color, specular, base, metallic);
      for (const [name, m] of [["glsl", glsl], ["twin", twin]] as const) {
        const dielectric = m.call("a3dPrd04SpecIorSpecularColor", ior, v3(color), specular);
        expectClose(m.call("a3dPrd04SpecIorSpecularColorBlended", dielectric, v3(base), metallic), f0, `${name} F0 ior ${ior} metallic ${metallic}`);
        expectClose([m.call("a3dPrd04SpecIorSpecularF90", specular, metallic) as number], f90, `${name} F90`);
      }
      // The base material every lit GLSL program builds applies the same definition.
      const material = glsl.call("a3dMakeMaterial", v3(base), metallic, 0.5, ior, specular, v3(color), v3(N)) as { f: Record<string, Value> };
      expectClose(material.f.specularColorBlended!, f0, `a3dMakeMaterial F0 ior ${ior} metallic ${metallic}`);
      expectClose([material.f.specularF90 as number], f90, "a3dMakeMaterial F90");
    }
  });

  it("samples specular strength from texture A and specular color from texture RGB", () => {
    const { glsl, twin } = modules();
    for (const [name, m] of [["glsl", glsl], ["twin", twin]] as const) {
      const intensity = ref(0);
      const color = m.call("a3dPrd04SpecIorFactors", vec(1, 0.8, 0.6), 0.9, vec(0.5, 0.5, 1), 0.4, intensity);
      expectClose(color, [0.5, 0.4, 0.6], `${name} color`);
      expectClose([intensity.value as number], 0.36, `${name} strength`);
    }
  });
});

describe("KHR_materials_anisotropy", () => {
  const T: K.V3 = [1, 0, 0], B: K.V3 = [0, 1, 0];
  const frames: { strength: number; rotation: number; tex?: K.V3 }[] = [
    { strength: 0.8, rotation: 0 }, { strength: 0.5, rotation: Math.PI / 2 }, { strength: 1, rotation: 0.7 },
    { strength: 0.9, rotation: 0, tex: [1, 0.5, 1] }, { strength: 0.7, rotation: 0.4, tex: [0.5, 1, 0.6] }, { strength: 1, rotation: -1.1, tex: [0.85, 0.85, 0.5] }
  ];

  it("decodes direction (rotation x texture RG) and strength (factor x texture B) into the tangent frame and alpha_t", () => {
    const { glsl, twin } = modules();
    for (const frame of frames) for (const roughness of [0.2, 0.6]) {
      const expected = K.anisotropyFrame(T, B, N, frame.strength, frame.rotation, frame.tex);
      const factor = vec(Math.cos(frame.rotation) * frame.strength, Math.sin(frame.rotation) * frame.strength);
      for (const [name, m] of [["glsl", glsl], ["twin", twin]] as const) {
        const lobes = ref(m.struct("A3DPrd04Lobes"));
        m.call("a3dPrd04AnisotropyInit", lobes, factor, frame.tex ? vec(...frame.tex, 1) : vec(0, 0, 0, 0), Boolean(frame.tex), v3(T), v3(B), roughness);
        const f = (lobes.value as { f: Record<string, Value> }).f;
        const label = `${name} s${frame.strength} rot${frame.rotation.toFixed(2)} tex${frame.tex ?? "-"}`;
        expectClose([f.anisotropy as number], expected.strength, `${label} strength`);
        expectClose(f.anisotropyT!, expected.t, `${label} T`);
        expectClose(f.anisotropyB!, expected.b, `${label} B`);
        const alpha = roughness * roughness;
        expectClose([f.alphaT as number], alpha + (1 - alpha) * expected.strength ** 2, `${label} alpha_t`);
      }
    }
  });

  it("anisotropic GGX F D V matches the spec at 66 points on all three sources", () => {
    const { glsl, twin, generated } = modules();
    const f0: K.V3 = [0.95, 0.64, 0.54], f90 = 1;
    for (const frame of frames.slice(0, 3)) for (const { l, v, label } of directions) for (const roughness of [0.25, 0.55]) {
      const fr = K.anisotropyFrame(T, B, N, frame.strength, frame.rotation);
      const expected = K.anisotropicSpecular(l, v, N, fr.t, fr.b, roughness, fr.strength, f0, f90);
      const alpha = roughness * roughness;
      const alphaT = alpha + (1 - alpha) * fr.strength ** 2;
      for (const [name, m] of [["glsl", glsl], ["twin", twin]] as const) {
        const lobes = m.struct("A3DPrd04Lobes", { alphaT, anisotropy: fr.strength, anisotropyT: v3(fr.t), anisotropyB: v3(fr.b) });
        expectClose(m.call("a3dPrd04AnisotropyDirect", v3(l), v3(v), v3(N), v3(f0), f90, roughness, lobes), expected, `${name} ${label} r${roughness} s${frame.strength}`);
      }
      expectClose(generated.call("generatedAnisotropicGgx", v3(N), v3(v), v3(l), v3(fr.t), v3(fr.b), alphaT, alpha, v3(f0), f90), expected, `generated ${label}`);
    }
  });
});

describe("KHR_materials_volume and KHR_materials_dispersion", () => {
  it("attenuates by Beer-Lambert attenuationColor^(distance / attenuationDistance)", () => {
    const { glsl, twin } = modules();
    for (const [d, color, dist] of [[0.5, [0.9, 0.5, 0.1], 1], [2.4, [0.9, 0.6, 0.3], 4.5], [1, [1, 1, 1], 0.2], [3, [0.2, 0.7, 0.99], 0.75]] as [number, K.V3, number][]) {
      const expected = K.beerLambert(d, color, dist);
      expectClose(glsl.call("a3dVolumeAttenuation", d, v3(color), dist), expected, `glsl d${d}`);
      expectClose(twin.call("a3dVolumeAttenuation", d, v3(color), dist), expected, `twin d${d}`);
    }
    // Spec limits: zero path and infinite attenuation distance transmit everything.
    expectClose(glsl.call("a3dVolumeAttenuation", 0, vec(0.1, 0.2, 0.3), 1), [1, 1, 1], "zero path");
    expectClose(glsl.call("a3dVolumeAttenuation", 1, vec(0.1, 0.2, 0.3), Infinity), [1, 1, 1], "infinite distance");
  });

  it("refracts the thickness ray as normalize(refract(-v, n, 1/ior)) * thickness * model scale", () => {
    const transmissionGlsl = glslModule({ f32: true, extra: "" });
    const wgsl = shaderModule([PHYSICAL_LIGHTING_WGSL, extractWgslFunction(A3D_PRD04_TRANSMISSION.wgsl!, "a3dVolumeTransmissionRay")].join("\n"), { lang: "wgsl", f32: true });
    for (const scaleFactor of [1, 2.5]) {
      const model = { t: "mat" as const, cols: [[scaleFactor, 0, 0, 0], [0, scaleFactor, 0, 0], [0, 0, scaleFactor, 0], [0, 0, 0, 1]] };
      for (const [thetaV, ior, thickness] of [[0, 1.5, 0.4], [35, 1.5, 0.4], [60, 1.33, 1], [80, 2.4, 0.1]] as const) {
        const v = K.direction(thetaV, 30);
        const expected = K.volumeRay(N, v, thickness, ior, scaleFactor);
        expectClose(transmissionGlsl.call("a3dVolumeTransmissionRay", v3(N), v3(v), thickness, ior, model), expected, `glsl theta${thetaV} scale${scaleFactor}`);
        expectClose(wgsl.call("a3dVolumeTransmissionRay", v3(N), v3(v), thickness, ior, model), expected, `wgsl theta${thetaV} scale${scaleFactor}`);
      }
    }
    expect(A3D_PRD04_TRANSMISSION.glsl).toContain("a3dVolumeTransmissionRay");
  });

  it("spreads the per-channel IOR by (ior - 1) dispersion / 20 between red and blue (Abbe number 20 / dispersion)", () => {
    const { glsl, twin } = modules();
    for (const [ior, dispersion] of [[1.5, 0], [1.5, 1], [1.5, 5], [2.4, 0.4], [1.1, 20], [1, 3]] as const) {
      const expected = K.dispersionIors(ior, dispersion);
      expectClose(glsl.call("a3dPrd04DispersionIors", ior, dispersion), expected, `glsl ior${ior} d${dispersion}`);
      expectClose(twin.call("a3dPrd04DispersionIors", ior, dispersion), expected, `twin ior${ior} d${dispersion}`);
      if (dispersion > 0 && ior > 1) {
        const abbe = (expected[1] - 1) / (expected[2] - expected[0]);
        expect(abbe).toBeCloseTo(20 / dispersion, 9);
      }
    }
  });
});

describe("KHR_materials_iridescence", () => {
  /** Independent spectral reference: exact Airy reflectance per wavelength (oracle), CIE-fit weights, per-channel normalized. */
  function spectralReference(filmIor: number, cosine: number, thickness: number, baseF0: K.V3): K.V3 {
    const total = [0, 0, 0], norm = [0, 0, 0];
    for (let i = 0; i <= 40; i++) {
      const lambda = 380 + 10 * i;
      const weight = K.xyzToRec709(K.cie1931(lambda));
      for (let c = 0; c < 3; c++) {
        const substrate = K.iorFromF0(Math.min(baseF0[c]!, 0.9999));
        const [reflectance] = evalIridescence({ cosThetaIncident: cosine, filmThicknessNm: thickness, samples: [{ wavelengthNm: lambda, incidentIor: 1, filmIor, substrateIor: substrate }] });
        total[c]! += weight[c]! * reflectance!;
        norm[c]! += weight[c]!;
      }
    }
    return total.map((t, c) => Math.min(Math.max(t / norm[c]!, 0), 1)) as unknown as K.V3;
  }
  const films: [number, number, number, K.V3][] = [
    [1.3, 1, 400, [0.04, 0.04, 0.04]], [1.3, 0.6, 400, [0.04, 0.04, 0.04]], [1.5, 0.3, 250, [0.04, 0.04, 0.04]] /* film = substrate: no interference, bare interface */,
    [1.8, 0.9, 600, [0.95, 0.64, 0.54]], [1.33, 0.15, 150, [0.56, 0.57, 0.58]], [2.0, 0.5, 800, [0.04, 0.04, 0.04]],
    [1.2, 0.8, 100, [0.9, 0.9, 0.9]], [1.6, 0.05, 350, [0.2, 0.1, 0.05]]
  ];

  it("the 41-wavelength Airy evaluator equals an independent spectral reference (exact complex Fresnel amplitudes)", () => {
    const { glsl, twin, generated } = modules();
    for (const [filmIor, cosine, thickness, f0] of films) {
      const expected = spectralReference(filmIor, cosine, thickness, f0);
      const label = `film ${filmIor} cos ${cosine} d ${thickness} F0 ${f0}`;
      // Summation of 41 f32 terms with mixed signs; 2^-10 relative + 2^-16 absolute covers the accumulated rounding.
      expectClose(glsl.call("a3dPrd04EvalIridescence", 1, filmIor, cosine, thickness, v3(f0)), expected, `glsl ${label}`, 2 ** -10, 2 ** -16);
      expectClose(twin.call("a3dPrd04EvalIridescence", 1, filmIor, cosine, thickness, v3(f0)), expected, `twin ${label}`, 2 ** -10, 2 ** -16);
      expectClose(generated.call("a3dPrd04EvalIridescence", 1, filmIor, cosine, thickness, v3(f0)), expected, `generated ${label}`, 2 ** -10, 2 ** -16);
    }
  });

  it("shifts hue with view angle and stays within 0.12 of the Khronos Sample Viewer (Belcour-Barla Fourier) model", () => {
    const { glsl } = modules();
    let worst = 0, worstLabel = "";
    for (const [filmIor, cosine, thickness, f0] of films) {
      if (f0[0] > 0.5) continue; // the Fourier model's Schlick substrate term is a dielectric approximation
      const aura = components(glsl.call("a3dPrd04EvalIridescence", 1, filmIor, cosine, thickness, v3(f0)));
      const viewer = K.sampleViewerIridescence(1, filmIor, cosine, thickness, f0);
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(aura[c]! - viewer[c]!);
        if (d > worst) { worst = d; worstLabel = `film ${filmIor} cos ${cosine} d ${thickness} ch${c}: Aura ${aura[c]!.toFixed(4)} viewer ${viewer[c]!.toFixed(4)}`; }
      }
    }
    expect(worst, `largest model difference ${worst.toFixed(4)} at ${worstLabel}`).toBeLessThan(0.12);
    console.info(`iridescence: largest difference Aura spectral Airy vs Sample Viewer Fourier = ${worst.toFixed(4)} (${worstLabel})`);
    const normal = components(glsl.call("a3dPrd04EvalIridescence", 1, 1.3, 1, 400, vec(0.04, 0.04, 0.04)));
    const oblique = components(glsl.call("a3dPrd04EvalIridescence", 1, 1.3, 0.5, 400, vec(0.04, 0.04, 0.04)));
    const hue = (c: number[]) => Math.atan2(Math.sqrt(3) * (c[1]! - c[2]!), 2 * c[0]! - c[1]! - c[2]!);
    expect(Math.abs(hue(normal) - hue(oblique)), `hue ${hue(normal).toFixed(3)} -> ${hue(oblique).toFixed(3)}`).toBeGreaterThan(0.3);
  });

  it("reads the film factor from texture R and thickness = mix(min, max, texture G)", () => {
    const { glsl, twin } = modules();
    for (const [name, m] of [["glsl", glsl], ["twin", twin]] as const) {
      const lobes = ref(m.struct("A3DPrd04Lobes"));
      m.call("a3dPrd04IridescenceInit", lobes, 0.8, 1.3, vec(0.5, 0, 0, 1), vec(0, 0.25, 0, 1), 100, 500, vec(0.04, 0.04, 0.04), vec(0.5, 0.5, 0.5), 0, 0.8);
      const f = (lobes.value as { f: Record<string, Value> }).f;
      expectClose([f.iridescence as number], 0.4, `${name} factor`);
      expectClose([f.iridescenceThickness as number], 200, `${name} thickness`);
      expectClose(f.iridescenceFresnel!, spectralReference(1.3, 0.8, 200, [0.04, 0.04, 0.04]), `${name} film Fresnel`, 2 ** -10, 2 ** -16);
    }
  });
});

describe("KHR_materials_diffuse_roughness", () => {
  // The shader returns F with BRDF = rho * F / pi, so the reference BRDF is compared as pi * f_EON / rho.
  const albedos = [[0.8, 0.8, 0.8], [0.9, 0.4, 0.1], [0.05, 0.5, 1]] as const;
  it("GLSL and WGSL rough diffuse equal the draft's energy-preserving Oren-Nayar (EON) per channel", () => {
    const { glsl } = modules();
    const wgsl = shaderModule(PHYSICAL_LIGHTING_WGSL, { lang: "wgsl", f32: true });
    let points = 0;
    for (const { l, v, label } of directions) for (const r of [0.15, 0.5, 0.85, 1]) for (const rho of albedos) {
      if (K.dot(N, l) <= 0.02 || K.dot(N, v) <= 0.02) continue;
      const expected = rho.map((channel) => (Math.PI * K.energyPreservingOrenNayar(channel, r, N, v, l)) / channel);
      expectClose(glsl.call("a3dRoughDiffuse", v3(N), v3(v), v3(l), r, 0, v3(rho)) as never, expected, `glsl ${label} r${r} rho${rho}`);
      expectClose(wgsl.call("a3dPhysicalRoughDiffuse", v3(N), v3(v), v3(l), r, 0, v3(rho)) as never, expected, `wgsl ${label} r${r} rho${rho}`);
      points += 1;
    }
    expect(points).toBeGreaterThanOrEqual(30);
  });

  it("is exactly Lambert at roughness 0 and conserves energy for a white surface", () => {
    const { glsl } = modules();
    for (const { l, v } of directions) {
      expect(components(glsl.call("a3dRoughDiffuse", v3(N), v3(v), v3(l), 0, 0, v3([0.5, 0.5, 0.5])) as never)).toEqual([1, 1, 1]);
    }
    // Directional albedo of rho = 1 at r = 1: integral of f cos over the hemisphere stays within 2% of 1 (EON's claim).
    for (const mu of [0.2, 0.5, 0.9]) {
      const view = K.direction(Math.acos(mu) * 180 / Math.PI, 0);
      let sum = 0;
      const steps = 96;
      for (let i = 0; i < steps; i += 1) for (let j = 0; j < 2 * steps; j += 1) {
        const cosTheta = (i + 0.5) / steps, phi = ((j + 0.5) / (2 * steps)) * 2 * Math.PI;
        const sinTheta = Math.sqrt(1 - cosTheta * cosTheta);
        const light: K.V3 = [sinTheta * Math.cos(phi), sinTheta * Math.sin(phi), cosTheta];
        const f = components(glsl.call("a3dRoughDiffuse", v3(N), v3(view), v3(light), 1, 0, v3([1, 1, 1])) as never)[0]! / Math.PI;
        sum += f * cosTheta;
      }
      const albedo = sum * (2 * Math.PI) / (steps * 2 * steps);
      expect(Math.abs(albedo - 1), `albedo at mu ${mu}: ${albedo}`).toBeLessThan(0.02);
    }
  });
});

describe("per-light composition of the GLSL lobe call chunks", () => {
  const call = (name: string) => PRD04_CALL_CHUNKS.find((chunk) => chunk.name === name)!.glsl;
  const harness = `
${call("a3d_prd04_lobes_state")}
${call("a3d_prd04_clearcoat_pars")}
${call("a3d_prd04_sheen_pars")}
${call("a3d_prd04_iridescence_pars")}
uniform vec3 u_environmentColor;
uniform float u_environmentIntensity;
vec3 a3dLobeEnvironment(vec3 direction, float roughness) { return vec3(0.2, 0.3, 0.4); }
vec3 harnessCoat(vec3 L, vec3 V, vec3 N, vec3 radiance, float coat, float coatRoughness, vec3 baseDirect) {
  PhysicalMaterial material = a3dMakeMaterial(vec3(0.5), 0.0, 0.5, 1.5, 1.0, vec3(1.0), N);
  vec3 geometryNormal = N;
  a3dPrd04LobesEnsure(material.ior, material.roughness, geometryNormal);
  a3dLobes.clearcoat = coat; a3dLobes.clearcoatRoughness = coatRoughness; a3dLobes.clearcoatNormal = N;
  vec3 directDiffuse = baseDirect; vec3 directSpecular = vec3(0.0); vec3 indirectDiffuse = vec3(0.0); vec3 indirectSpecular = vec3(0.0);
  ${call("a3d_prd04_clearcoat_direct_call")}
  ${call("a3d_prd04_clearcoat_ibl_call")}
  return directDiffuse + directSpecular + indirectDiffuse + indirectSpecular;
}
vec3 harnessSheen(vec3 L, vec3 V, vec3 N, vec3 radiance, vec3 sheenColor, float sheenRoughness, vec3 baseDirect) {
  PhysicalMaterial material = a3dMakeMaterial(vec3(0.5), 0.0, 0.5, 1.5, 1.0, vec3(1.0), N);
  vec3 geometryNormal = N;
  vec3 a3dLobeIrradiance = vec3(0.0);
  a3dPrd04LobesEnsure(material.ior, material.roughness, geometryNormal);
  a3dLobes.sheenColor = sheenColor; a3dLobes.sheenRoughness = sheenRoughness;
  vec3 directDiffuse = baseDirect; vec3 directSpecular = vec3(0.0); vec3 indirectDiffuse = vec3(0.0); vec3 indirectSpecular = vec3(0.0);
  ${call("a3d_prd04_sheen_direct_call")}
  ${call("a3d_prd04_sheen_ibl_call")}
  return directDiffuse + directSpecular + indirectDiffuse + indirectSpecular;
}
vec3 harnessIridescence(vec3 L, vec3 V, vec3 N, vec3 radiance, float strength, float thickness) {
  PhysicalMaterial material = a3dMakeMaterial(vec3(0.5), 0.0, 0.4, 1.5, 1.0, vec3(1.0), N);
  vec3 geometryNormal = N;
  a3dPrd04LobesEnsure(material.ior, material.roughness, geometryNormal);
  a3dPrd04IridescenceInit(a3dLobes, strength, 1.3, vec4(1.0), vec4(1.0), thickness, thickness, material.specularColor, material.baseColor, material.metallic, saturate(dot(N, V)));
  vec3 directSpecular = radiance * saturate(dot(N, L)) * F_Schlick(material.specularColorBlended, material.specularF90, saturate(dot(V, normalize(L + V))))
    * D_GGX(pow2(material.roughness), saturate(dot(N, normalize(L + V)))) * V_GGX_SmithCorrelated(pow2(material.roughness), saturate(dot(N, L)), saturate(dot(N, V)));
  ${call("a3d_prd04_iridescence_direct_call")}
  return directSpecular;
}
`;
  const harnessModule = () => glslModule({ f32: true, extra: harness, uniforms: { u_environmentColor: vec(0, 0, 0), u_environmentIntensity: 0 } });

  it("clearcoat: base (1 - coat Fc) + coat (radiance N.L f_coat + env (0.04 A + B))", () => {
    const m = harnessModule();
    const radiance: K.V3 = [2, 2, 2], base: K.V3 = [0.3, 0.2, 0.1];
    for (const { l, v, label } of directions) for (const coat of [0.5, 1]) {
      const r = 0.25;
      const fCoat = K.scale(K.mul(radiance, K.clearcoatBrdf(l, v, N, r)), K.dot(N, l));
      const env: K.V3 = [0.2, 0.3, 0.4];
      const coatRoughness = Math.max(r, 0.0525);
      const nv = Math.min(Math.max(K.dot(N, v), 0), 1);
      // Split-sum env response from Aura's own DFG table (the production data, sampled on the CPU).
      const dfgA = (m.call("a3dDFG", coatRoughness, nv) as { c: number[] }).c;
      const envResponse = env.map((e) => e * Math.min(Math.max(0.04 * dfgA[0]! + dfgA[1]!, 0), 1)) as unknown as K.V3;
      const expected = K.clearcoatLayer(base, coat, N, v, fCoat, envResponse);
      // A fresh module per case: the lobe state is a global that a real fragment initializes once.
      const fresh = harnessModule();
      expectClose(fresh.call("harnessCoat", v3(l), v3(v), v3(N), v3(radiance), coat, r, v3(base)), expected, `${label} coat ${coat}`);
    }
  });

  it("sheen: base (1 - max(color) E(N.V)) + radiance N.L f_sheen", () => {
    const radiance: K.V3 = [1.5, 1.5, 1.5], base: K.V3 = [0.3, 0.2, 0.1], color: K.V3 = [0.8, 0.3, 0.6];
    for (const { l, v, label } of directions) {
      const r = 0.5;
      const nl = K.dot(N, l), nv = K.dot(N, v), nh = K.dot(N, K.normalize(K.add(l, v)));
      if (nh >= 1 - 1e-9 || 1 - nh * nh < 0.0078125 || K.vNeubelt(nv, nl) > 1) continue;
      const m = harnessModule();
      const e = m.call("a3dPrd04IBLSheen", nv, r) as number;
      const expected = K.add(K.scale(base, K.sheenScaling(color, e)), K.scale(K.mul(radiance, K.sheenBrdf(l, v, N, color, r)), nl));
      expectClose(m.call("harnessSheen", v3(l), v3(v), v3(N), v3(radiance), v3(color), r, v3(base)), expected, label);
    }
  });

  it("iridescence: the per-light delta turns F D V into mix(F, F_film, strength) D V", () => {
    const radiance: K.V3 = [1, 1, 1];
    for (const { l, v, label } of directions) for (const strength of [0.5, 1]) {
      const nl = K.dot(N, l), nv = K.dot(N, v);
      if (nl <= 0 || nv <= 0) continue;
      const m = harnessModule();
      const h = K.normalize(K.add(l, v));
      const alpha = 0.4 * 0.4;
      const f0 = K.f0FromIor(1.5);
      const f = K.fresnelSchlick([f0, f0, f0], 1, K.dot(v, h));
      const film = spectral(nv);
      const mixed = [0, 1, 2].map((i) => f[i]! * (1 - strength) + film[i]! * strength) as unknown as K.V3;
      const expected = K.scale(K.mul(radiance, mixed), nl * K.dGgx(alpha, K.dot(N, h)) * K.vSmithGgxCorrelated(alpha, nl, nv));
      expectClose(m.call("harnessIridescence", v3(l), v3(v), v3(N), v3(radiance), strength, 380), expected, `${label} s${strength}`, 2 ** -10, 2 ** -16);
    }
    function spectral(cosine: number): K.V3 {
      const total = [0, 0, 0], norm = [0, 0, 0];
      for (let i = 0; i <= 40; i++) {
        const lambda = 380 + 10 * i, w = K.xyzToRec709(K.cie1931(lambda));
        const [refl] = evalIridescence({ cosThetaIncident: Math.max(cosine, 1e-4), filmThicknessNm: 380, samples: [{ wavelengthNm: lambda, incidentIor: 1, filmIor: 1.3, substrateIor: 1.5 }] });
        for (let c = 0; c < 3; c++) { total[c]! += w[c]! * refl!; norm[c]! += w[c]!; }
      }
      return total.map((t, c) => Math.min(Math.max(t / norm[c]!, 0), 1)) as unknown as K.V3;
    }
  });
});

describe("sheen albedo table provenance", () => {
  it("sheenAlbedoLut.ts is exactly what tools/materials/sheen-albedo-lut.mjs generates", async () => {
    const { spawnSync } = await import("node:child_process");
    const result = spawnSync(process.execPath, ["tools/materials/sheen-albedo-lut.mjs", "--check"], { encoding: "utf8" });
    expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  }, 60_000);
});

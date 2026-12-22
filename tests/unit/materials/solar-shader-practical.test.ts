/**
 * Row 26: `material.pbr/metal({ shader: "solar-sun" | "solar-corona", coreColor, rimColor, noiseStrength, falloff })`
 * draw with the paired GLSL + WGSL solar program, and `practical: true` scales emission with the world practical
 * scale. Covers spec → uniform mapping, render-item lowering through the real compiler, GLSL compile/link with
 * glslangValidator, the WGSL twin (binding/location reflection + Naga when installed), the practical contributor,
 * the world scale provider, diagnostics, and regression (plain PBR unchanged).
 */
import "@aura3d/engine";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PBRMaterial, type RenderItem } from "@aura3d/rendering";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { materialIgnoredOptions } from "../../../packages/engine/src/agent-api/nodes/optionDiagnostics";
import { PBR_UNRENDERED_OPTIONS } from "../../../packages/engine/src/agent-api/nodes/materialOptionNotes";
import { isSolarShaderSpec, resolveSolarShaderValues, solarCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/material.solar";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import {
  createProductionPrimitiveMaterial,
  createProductionRuntimePrimitiveEntries,
  isPoolableStaticPrimitiveMaterialNode,
  productionPrimitiveMaterialPoolKey
} from "../../../packages/engine/src/agent-api/compiler/primitives";
import {
  applyPracticalEmission,
  currentPracticalScale,
  practicalEmissionOf,
  PRACTICAL_EMISSION_CONTRIBUTOR,
  setPracticalScaleProvider
} from "../../../packages/engine/src/agent-api/compiler/practicalEmission";
import { worldPracticalScale } from "../../../packages/engine/src/production-runtime/world/PracticalScale";
import { biomeRecords, timeOfDayRecords } from "../../../packages/engine/src/agent-api/compiler/world";
import { applyBiomeOverrides, describeBiome } from "../../../packages/engine/src/agent-api/world/biomes";
import { practicalScaleFor, sunPositionFor } from "../../../packages/engine/src/agent-api/world/timeOfDay";
import { DIAGNOSTIC_ONLY_FIELDS } from "../../../packages/engine/src/contracts/compiler";
import { OPTION_COVERAGE_ROWS } from "../../../packages/engine/src/agent-api/compiler/optionCoverage";
import type { AuraPrimitiveNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { checkWgslTwin } from "../apps/wgslTwinChecks";

const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;
const nagaAvailable = spawnSync("naga", ["--version"]).status === 0;

const primitiveNode = (spec: Parameters<typeof material.pbr>[0], extra: Record<string, unknown> = {}): AuraPrimitiveNode =>
  primitives.sphere({ name: "probe", material: material.pbr(spec), ...extra } as never).toJSON() as unknown as AuraPrimitiveNode;

/** The material the primitive lowering (createProductionRuntimePrimitiveEntries → resources) submits for a node. */
function loweredMaterial(node: unknown): { getParameter(name: string): unknown; readonly shaderKey: string; dispose(): void } {
  const entry = createProductionRuntimePrimitiveEntries([(node as { toJSON(): unknown }).toJSON() as never])[0]!;
  return entry.resources[0]!.material as never;
}

function compileGlsl(vertex: string, fragment: string, label: string): void {
  expect(vertex.startsWith("#version 300 es")).toBe(true);
  expect(fragment.startsWith("#version 300 es")).toBe(true);
  if (!glslangAvailable) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-solar-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex);
    writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}


/** Recording native WebGPU device (as in native-depth-preview-webgpu.test.ts): real host-side WebGPUDevice program path. */
async function fakeWebGPU() {
  const modules: { readonly label?: string; readonly code: string }[] = [];
  const native = {
    limits: { maxBufferSize: 1_000_000, maxVertexBuffers: 8 },
    queue: { writeBuffer() {}, submit() {}, onSubmittedWorkDone: async () => undefined },
    createBuffer: (descriptor: { readonly label?: string }) => ({ label: descriptor.label ?? "", destroy() {} }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createSampler: () => ({}),
    createShaderModule(descriptor: { readonly label?: string; readonly code: string }) { modules.push(descriptor); return descriptor; },
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: (descriptor: unknown) => descriptor,
    createCommandEncoder: () => ({ beginRenderPass: () => ({ end() {} }), finish: () => ({}) }),
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  const context = { configure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) };
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, device: native, canvas: { getContext: () => context } as unknown as HTMLCanvasElement });
  return { device, modules };
}

const uval = (spec: { readonly uniforms?: unknown }, name: string): unknown =>
  ((spec.uniforms as Record<string, { readonly value?: unknown }>)[name])?.value;

const SOLAR_SPECS = [
  ["solarSun", material.solarSun()],
  ["solarCorona", material.solarCorona()],
  ["pbr-sun", material.pbr({ shader: "solar-sun", coreColor: "#ffffff", rimColor: "#ff2200", noiseStrength: 0.4, falloff: 2 })],
  ["metal-corona", material.metal({ shader: "solar-corona", falloff: 4, opacity: 0.5 })],
  ["sun-translucent", material.solarSun({ opacity: 0.6 })]
] as const;

describe("row 26: solar shader spec mapping", () => {
  it("maps every authored solar field to its uniform", () => {
    const spec = material.pbr({ shader: "solar-sun", color: "#ff0000", coreColor: "#ffffff", rimColor: "#000000", noiseStrength: 0.4, falloff: 3, emissiveIntensity: 5, opacity: 0.8 });
    expect(isSolarShaderSpec(spec)).toBe(true);
    const values = resolveSolarShaderValues(spec as never);
    expect(values.coreColor).toEqual([1, 1, 1]);
    expect(values.rimColor).toEqual([0, 0, 0]);
    expect(values.noiseStrength).toBe(0.4);
    expect(values.falloff).toBe(3);
    expect(values.intensity).toBe(5);
    expect(values.opacity).toBe(0.8);
    const custom = solarCustomMaterialSpec(spec as never);
    expect(uval(custom, "solarCoreColor")).toEqual([1, 1, 1]);
    expect(uval(custom, "solarFalloff")).toBe(3);
    expect(uval(custom, "solarNoise")).toBe(0.4);
    expect(uval(custom, "solarIntensity")).toBe(5);
    expect(custom.glsl.fragment).toContain("uTime");
  });

  it("the sun is opaque and the corona is an additive, depth-write-off, double-sided halo", () => {
    expect(solarCustomMaterialSpec(material.solarSun() as never)).not.toHaveProperty("transparent");
    const corona = solarCustomMaterialSpec(material.solarCorona() as never);
    expect(corona).toMatchObject({ transparent: true, blending: "additive", depthWrite: false, side: "double", fog: false });
    expect(uval(corona, "solarOpacity")).toBeCloseTo(0.36, 6);
    expect(solarCustomMaterialSpec(material.solarSun({ opacity: 0.5 }) as never)).toMatchObject({ transparent: true, depthWrite: false });
  });

  it("clamps out-of-range values instead of producing NaN or negative exponents", () => {
    const values = resolveSolarShaderValues({ shader: "solar-corona", noiseStrength: 7, falloff: -2 } as never);
    expect(values.noiseStrength).toBe(1);
    expect(values.falloff).toBe(0.05);
  });
});

describe("row 26: compiler lowering", () => {
  it("a solar-tagged primitive draws with the solar program, not PBR", () => {
    for (const [name, spec] of SOLAR_SPECS) {
      const created = createProductionPrimitiveMaterial(primitiveNode(spec));
      try {
        expect(created, name).not.toBeInstanceOf(PBRMaterial);
        expect(created.name, name).toContain(`a3d-production-${spec.shader}-primitive`);
        expect(created.getParameter("u_solarFalloff"), name).toBeCloseTo(resolveSolarShaderValues(spec as never).falloff, 5);
      } finally {
        created.dispose();
      }
    }
  });

  it("solar-tagged materials never share the scalar PBR pool", () => {
    expect(isPoolableStaticPrimitiveMaterialNode(primitiveNode(material.solarSun()))).toBe(false);
    expect(isPoolableStaticPrimitiveMaterialNode(primitiveNode({ color: "#ffffff" }))).toBe(true);
  });

  it("each solar field changes the lowered primitive material", () => {
    const read = (spec: Parameters<typeof material.pbr>[0], uniform: string): string => {
      const mat = loweredMaterial(primitives.sphere({ name: "sun", material: material.pbr(spec) }));
      try {
        return uniform === "shaderKey" ? mat.shaderKey : JSON.stringify(mat.getParameter(uniform));
      } finally {
        mat.dispose();
      }
    };
    const tag = { shader: "solar-sun" } as const;
    expect(read({ ...tag, coreColor: "#ffffff" }, "u_solarCoreColor")).not.toBe(read({ ...tag, coreColor: "#ff0000" }, "u_solarCoreColor"));
    expect(read({ ...tag, rimColor: "#ffffff" }, "u_solarRimColor")).not.toBe(read({ ...tag, rimColor: "#0000ff" }, "u_solarRimColor"));
    expect(read({ ...tag, noiseStrength: 0.1 }, "u_solarNoise")).not.toBe(read({ ...tag, noiseStrength: 0.3 }, "u_solarNoise"));
    expect(read({ ...tag, falloff: 1.5 }, "u_solarFalloff")).not.toBe(read({ ...tag, falloff: 3 }, "u_solarFalloff"));
    expect(read({ shader: "solar-sun" }, "shaderKey")).not.toBe(read({ shader: "solar-corona" }, "shaderKey"));
    expect(read({ ...tag, falloff: 3 }, "u_solarFalloff")).toBe("3");
  });

  it("regression: plain material.pbr still lowers to PBRMaterial with an unchanged pool key", () => {
    const node = primitiveNode({ color: "#d7dee8", emissive: "#ff8800", emissiveIntensity: 2 });
    const created = createProductionPrimitiveMaterial(node);
    try {
      expect(created).toBeInstanceOf(PBRMaterial);
      expect(practicalEmissionOf(created)).toBeUndefined();
    } finally {
      created.dispose();
    }
    const key = JSON.parse(productionPrimitiveMaterialPoolKey(node)) as unknown[];
    expect(key[0]).toBe("pbr");
    expect(key.at(-1)).toBe(false);
  });
});

describe("row 26: GLSL + WGSL programs", () => {
  for (const [name, spec] of SOLAR_SPECS) {
    it(`${name}: baked GLSL compiles and links`, () => {
      const created = createCustomShaderMaterial(solarCustomMaterialSpec(spec as never), `solar-${name}`);
      try {
        compileGlsl(created.sources.glsl.vertex, created.sources.glsl.fragment, name);
      } finally {
        created.dispose();
      }
    });

    it(`${name}: WGSL twin matches the GLSL program's locations and bindings`, () => {
      checkWgslTwin(`solar-${name}`, solarCustomMaterialSpec(spec as never), true);
    });
  }

  it("compiles both solar programs on the WebGPU device path (device-injected WGSL)", async () => {
    const gpu = await fakeWebGPU();
    const dir = mkdtempSync(join(tmpdir(), "a3d-solar-wgsl-"));
    try {
      for (const [name, spec] of [["sun", material.solarSun()], ["corona", material.solarCorona()]] as const) {
        const created = createCustomShaderMaterial(solarCustomMaterialSpec(spec as never), `solar-gpu-${name}`);
        const before = gpu.modules.length;
        try {
          expect(created.compile(gpu.device).ok, name).toBe(true);
          const modules = gpu.modules.slice(before);
          expect(modules.length, name).toBeGreaterThanOrEqual(1);
          expect(modules.map((m) => m.code).join("\n"), name).toContain("u_solarFalloff");
          if (!nagaAvailable) continue;
          for (const [index, module] of modules.entries()) {
            const file = join(dir, `${name}-${index}.wgsl`);
            writeFileSync(file, module.code);
            const res = spawnSync("naga", [file], { encoding: "utf8" });
            expect(res.status, `${name} module ${index}: ${res.stdout}${res.stderr}`).toBe(0);
          }
        } finally {
          created.dispose();
        }
      }
    } finally {
      gpu.device.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("row 26: practical-light scaling", () => {
  let release: (() => void) | null = null;
  afterEach(() => { release?.(); release = null; biomeRecords.clear(); timeOfDayRecords.clear(); });

  it("records the authored emission of a practical PBR and solar material", () => {
    const pbr = createProductionPrimitiveMaterial(primitiveNode({ emissive: "#ffaa00", emissiveIntensity: 3, practical: true }));
    const sun = createProductionPrimitiveMaterial(primitiveNode({ ...material.solarSun({ emissiveIntensity: 4 }), practical: true }));
    try {
      expect(practicalEmissionOf(pbr)).toEqual({ uniform: "u_emissiveStrength", base: 3 });
      expect(practicalEmissionOf(sun)).toEqual({ uniform: "u_solarIntensity", base: 4 });
    } finally {
      pbr.dispose();
      sun.dispose();
    }
  });

  it("the contributor writes base × scale each frame and restores the authored value at scale 1", () => {
    const pbr = createProductionPrimitiveMaterial(primitiveNode({ emissive: "#ffaa00", emissiveIntensity: 3, practical: true }));
    const plain = createProductionPrimitiveMaterial(primitiveNode({ emissive: "#ffaa00", emissiveIntensity: 3 }));
    try {
      const items = [{ material: pbr }, { material: plain }] as unknown as RenderItem[];
      expect(applyPracticalEmission(items, 0.25)).toBe(1);
      expect(pbr.getParameter("u_emissiveStrength")).toBeCloseTo(0.75, 6);
      expect(plain.getParameter("u_emissiveStrength")).toBeCloseTo(3, 6);
      expect(applyPracticalEmission(items, 0.25)).toBe(0);
      release = setPracticalScaleProvider(() => 1.4);
      expect(PRACTICAL_EMISSION_CONTRIBUTOR.collect!(items as RenderItem[], {} as never)).toBe(items);
      expect(pbr.getParameter("u_emissiveStrength")).toBeCloseTo(4.2, 6);
      release();
      release = null;
      expect(currentPracticalScale()).toBe(1);
      applyPracticalEmission(items, currentPracticalScale());
      expect(pbr.getParameter("u_emissiveStrength")).toBeCloseTo(3, 6);
    } finally {
      pbr.dispose();
      plain.dispose();
    }
  });

  it("the contributor is gated on the flag that compiles biome / time-of-day nodes", () => {
    expect(PRACTICAL_EMISSION_CONTRIBUTOR.flag).toBe("A3D_QR_WORLD_BIOME");
    expect(PRACTICAL_EMISSION_CONTRIBUTOR.phases).toEqual(["collect"]);
  });

  it("the world scale is 1 without world nodes, the biome override with a biome, and the sun factor with time of day", () => {
    expect(worldPracticalScale()).toBe(1);
    const biome = { kind: "biome", id: "b1", biome: "outdoor-day", overrides: { practicalScale: 0.5 } } as never;
    biomeRecords.set("b1", { node: biome, rig: applyBiomeOverrides(describeBiome("outdoor-day"), { practicalScale: 0.5 }) });
    expect(worldPracticalScale()).toBe(0.5);
    const options = { id: "t1", hour: 22 } as never;
    timeOfDayRecords.set("t1", { kind: "time-of-day", id: "t1", options } as never);
    const night = practicalScaleFor(sunPositionFor(options, 22));
    expect(worldPracticalScale()).toBeCloseTo(night * 0.5, 6);
    timeOfDayRecords.set("t1", { kind: "time-of-day", id: "t1", options: { id: "t1", hour: 12 } } as never);
    expect(worldPracticalScale()).toBeLessThan(night * 0.5);
  });

  it("the world lane installs the provider", async () => {
    await import("../../../packages/engine/src/lanes/prd10");
    biomeRecords.set("b2", { node: {} as never, rig: applyBiomeOverrides(describeBiome("outdoor-day"), { practicalScale: 0.3 }) });
    expect(currentPracticalScale()).toBeCloseTo(0.3, 6);
  });
});

describe("row 26: diagnostics and coverage tables", () => {
  it("no PBR field is unconditionally unrendered any more", () => {
    expect(PBR_UNRENDERED_OPTIONS).toEqual([]);
    expect(materialIgnoredOptions(material.solarSun())).toEqual([]);
    expect(materialIgnoredOptions(material.pbr({ shader: "solar-corona", coreColor: "#fff", falloff: 2 }))).toEqual([]);
    expect(materialIgnoredOptions(material.pbr({ emissive: "#fff", practical: true }))).toEqual([]);
  });

  it("solar fields without a shader tag, maps under a tag, and practical on unlit are still reported", () => {
    expect(materialIgnoredOptions(material.pbr({ coreColor: "#fff", falloff: 2 }))[0]).toMatch(/OPTION_IGNORED material\.pbr.*"coreColor", "falloff".*solar shader/);
    expect(materialIgnoredOptions(material.metal({ shader: "solar-sun", unlit: true }))[0]).toMatch(/OPTION_IGNORED material\.metal.*"unlit"/);
    expect(materialIgnoredOptions(material.pbr({ unlit: true, practical: true }))[0]).toMatch(/"practical"/);
  });

  it("material.practical leaves DIAGNOSTIC_ONLY_FIELDS and the six fields are runtime coverage rows", () => {
    expect(DIAGNOSTIC_ONLY_FIELDS["material.practical"]).toBeUndefined();
    for (const builder of ["material.pbr", "material.metal"]) {
      for (const field of ["shader", "coreColor", "rimColor", "noiseStrength", "falloff", "practical"]) {
        const row = OPTION_COVERAGE_ROWS.find((r) => r.builder === builder && r.field === field);
        expect(row?.disposition, `${builder}.${field}`).toBe("runtime");
      }
    }
  });
});

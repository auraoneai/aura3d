/**
 * `instances.model({ impostor, shadowLod: "impostor" })` card programs: the gated octahedral card (colour pass) and
 * its paired light-facing, alpha-tested depth program. Every GLSL stage the WebGL2 backend compiles is checked with
 * glslangValidator and every WGSL stage the WebGPU backend compiles with naga (both skip when the tool is absent,
 * unless A3D_REQUIRE_NAGA=1).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { globalShaderSource } from "../../../packages/rendering/src/index.js";
import { createNativeShaderSources } from "../../../packages/rendering/src/WebGPUDevice.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { instanceImpostorMaterialSpec, INSTANCE_IMPOSTOR_SHADERS } from "../../../packages/engine/src/instances-model/InstanceImpostor.js";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture.js";

const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const naga = spawnSync("naga", ["--version"]).status === 0;
const layout = { gridDim: 8, tileResolution: 16, atlasWidth: 128, atlasHeight: 128, center: [0, 1, 0] as const, radius: 1.5, alphaCutoff: 0.5 };
const atlas = () => texture.data({ data: new Uint8Array(128 * 128 * 4), width: 128, height: 128, colorSpace: "linear" });

function withDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-inst-imp-"));
  try { run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("instances.model impostor card programs", () => {
  it("splices the caster-only gate into both card stages", () => {
    const forward = INSTANCE_IMPOSTOR_SHADERS.forward;
    expect(forward.glsl.vertex).toContain("u_a3dImpGate > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0)");
    expect(forward.wgsl.vertex).toContain("aura.u_a3dImpGate > 0.5");
    expect(INSTANCE_IMPOSTOR_SHADERS.depth.glsl.vertex).toContain("u_a3dShadowCasterPass < 0.5");
    expect(INSTANCE_IMPOSTOR_SHADERS.depth.wgsl.vertex).toContain("aura.u_a3dShadowCasterPass < 0.5");
  });

  for (const gate of [0, 1] as const) {
    it(`card gate ${gate}: forward and depth programs compile on both backends`, () => {
      const material = createCustomShaderMaterial(instanceImpostorMaterialSpec(layout, atlas(), atlas(), gate), `imp-test-${gate}`);
      try {
        expect(material.customDepthShaderKey).toBeDefined();
        const pairs = [globalShaderSource(material.shaderKey)!, globalShaderSource(material.customDepthShaderKey!)!];
        for (const pair of pairs) {
          expect(pair.vertex.startsWith("#version 300 es")).toBe(true);
          expect(pair.webgpu).toBeDefined();
        }
        withDir((dir) => {
          pairs.forEach((pair, index) => {
            if (glslang) {
              writeFileSync(join(dir, `${index}.vert`), pair.vertex);
              writeFileSync(join(dir, `${index}.frag`), pair.fragment);
              const res = spawnSync("glslangValidator", [join(dir, `${index}.vert`), join(dir, `${index}.frag`)], { encoding: "utf8" });
              expect(res.status, `${pair.marker}: ${res.stdout}${res.stderr}`).toBe(0);
            }
            if (naga) {
              // The exact WGSL the WebGPU device compiles: portable bindings injected at the marker.
              const native = createNativeShaderSources({ label: pair.marker, vertex: pair.vertex, fragment: pair.fragment, webgpu: pair.webgpu, portableBindings: pair.portableBindings } as never);
              for (const [stage, source] of [["vs", native.vertex], ["fs", native.fragment]] as const) {
                const file = join(dir, `${index}-${stage}.wgsl`);
                writeFileSync(file, source);
                expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), `${pair.marker} ${stage}`).not.toThrow();
              }
            }
          });
        });
      } finally {
        material.dispose();
      }
    });
  }

  it.runIf(process.env.A3D_REQUIRE_NAGA === "1")("requires the validators when asked", () => {
    expect(glslang && naga).toBe(true);
  });
});

describe("GPU-driven LOD compute stages", () => {
  it.runIf(naga)("cull and finalize WGSL validate with naga", async () => {
    const { INSTANCE_LOD_CULL_WGSL, INSTANCE_LOD_FINALIZE_WGSL } = await import("../../../packages/engine/src/instances-model/InstanceLodGpu.js");
    withDir((dir) => {
      for (const [name, code] of [["cull", INSTANCE_LOD_CULL_WGSL], ["finalize", INSTANCE_LOD_FINALIZE_WGSL]] as const) {
        const file = join(dir, `${name}.wgsl`);
        writeFileSync(file, code);
        expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), name).not.toThrow();
      }
    });
  });
});

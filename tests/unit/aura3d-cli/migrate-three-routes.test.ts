import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { afterEach, expect, it, vi } from "vitest";
import { THREE_TO_A3D_MAPPINGS } from "../../../packages/aura3d-cli/src/migrate-three/mappings";
import { buildMigrateReport, formatMigrateReport } from "../../../packages/aura3d-cli/src/migrate-three/report";
import { portThreeModule } from "../../../packages/aura3d-cli/src/migrate-three/portModule";
import { createComputeSurface } from "../../../packages/engine/src/agent-api/index";
import * as engine from "../../../packages/engine/src/public/index";
import type { ComputeGPUDeviceLike } from "../../../packages/rendering/src/compute/index";
import { cleanupTmp, tmp, writeFixture } from "./asset-post/fixtures";

afterEach(cleanupTmp);

const source = 'import * as T from "three"; new T.MMDLoader(); new T.OBJExporter(); new T.GPUComputationRenderer(); T.compute(kernel, 65);';
const result = portThreeModule(source);
const report = buildMigrateReport([...result.rows, ...result.rows]);

it("groups recipes once per report, preserving the original diagnostics and counts", () => {
  expect(result.code).toBe(source);
  expect(JSON.parse(formatMigrateReport(report))).toEqual(report);
  expect(report.counts.none).toBe(8);
  expect(report.manualRoutes?.map(route => route.constructs)).toEqual([
    ["MMDLoader", "OBJExporter"], ["ComputeNode", "GPUComputationRenderer"]
  ]);
  const rows = THREE_TO_A3D_MAPPINGS.map(entry => ({ ...entry, line: 1 }));
  const routes = buildMigrateReport(rows).manualRoutes!;
  expect(routes.flatMap(route => route.constructs).sort()).toEqual(
    rows.filter(row => row.mapping === "none" || (row.mapping === "approximate" && row.target === "model"))
      .map(row => row.construct).sort());
  expect(buildMigrateReport(rows.filter(row => row.mapping === "exact")).manualRoutes).toBeUndefined();
});

// Execute the static example and the generated asset module with only their declared imports.
function load(source: string, modules: Record<string, unknown>) {
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  const exports = {};
  compileFunction(outputText, ["require", "exports"])((name: string) => modules[name], exports);
  return exports;
}

it("admits an offline GLB through the reported commands and builds the scene from generated assets", async () => {
  const route = report.manualRoutes!.find(row => row.id === "typed-glb")!;
  const root = tmp("aura3d-migration-route-");
  const repo = resolve(import.meta.dirname, "../../..");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "migration-test", private: true, type: "module" }));
  await writeFixture(root, "subject.glb", { texture: true });
  const provenance: Record<string, string> = {
    license: "CC0-1.0", "license URL": "https://creativecommons.org/publicdomain/zero/1.0/",
    "source URL": "https://example.test/subject", "download URL": "https://example.test/subject.glb",
    author: "Test", "ISO timestamp": "2026-05-01T00:00:00Z"
  };
  for (const command of route.commands!) {
    const [binary, ...args] = command.replace(/"<([^>]+)>"/g, (_, key: string) => provenance[key]!).split(" ");
    expect(binary).toBe("aura3d");
    execFileSync(join(repo, "node_modules/.bin/tsx"), ["--tsconfig", join(repo, "tsconfig.base.json"),
      join(repo, "packages/aura3d-cli/src/cli.ts"), ...args], { cwd: root, timeout: 25_000 });
  }
  const generated = load(readFileSync(join(root, "src/aura-assets.ts"), "utf8"), { "@aura3d/engine": engine });
  const { world } = load(route.example, { "@aura3d/engine": engine, "./aura-assets": generated }) as { world: ReturnType<typeof engine.scene> };
  const { assets } = generated as { assets: { subject: Parameters<typeof engine.model>[0] } };
  expect(world.toJSON().nodes).toEqual([engine.model(assets.subject).toJSON()]);
  expect(assets.subject).toMatchObject({ format: "glb", hash: expect.stringMatching(/^sha256-/) });
}, 80_000);

const example = report.manualRoutes!.find(row => row.id === "webgpu-compute")!.example;
const run = compileFunction("return (async () => {\n" + example + "\n})();", ["app"]);
it("stops before allocation if WebGPU is unavailable", async () => {
  const ready = vi.fn();
  await expect(run({ ready, compute: createComputeSurface(() => "webgl2") })).rejects.toThrow("WebGPU compute required");
  expect(ready).toHaveBeenCalledOnce();
});

it("releases the first buffer and pipeline if allocating its partner fails", async () => {
  const releaseInput = vi.fn(), releasePipeline = vi.fn();
  const compute = {
    available: true,
    pipeline: () => ({ dispose: releasePipeline }),
    buffer: vi.fn().mockReturnValueOnce({ dispose: releaseInput }).mockImplementation(() => { throw new Error("allocation failed"); })
  };
  await expect(run({ ready: vi.fn(), compute })).rejects.toThrow("allocation failed");
  expect(releaseInput).toHaveBeenCalledOnce();
  expect(releasePipeline).toHaveBeenCalledOnce();
});

it("dispatches two rounded workgroups per step, swaps storage buffers and releases resources", async () => {
  const dispatchWorkgroups = vi.fn();
  const destroy = vi.fn();
  const groups: unknown[][] = [];
  const device: ComputeGPUDeviceLike = {
    queue: { submit() {}, writeBuffer() {}, async onSubmittedWorkDone() {} },
    createShaderModule: () => ({}),
    createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBuffer: ({ size }) => ({ destroy, async mapAsync() {}, getMappedRange: () => new ArrayBuffer(size), unmap() {} }),
    createBindGroup: descriptor => {
      const { entries } = descriptor as { entries: { resource: { buffer: unknown } }[] };
      groups.push(entries.map(entry => entry.resource.buffer));
      return {};
    },
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups, end() {} }),
      copyBufferToBuffer() {}, finish: () => ({})
    })
  };
  const compute = createComputeSurface();
  const values = await run({ ready: () => compute.bind(device), compute });
  expect(values).toHaveLength(65);
  expect(dispatchWorkgroups.mock.calls).toEqual([[2, 1, 1], [2, 1, 1]]);
  expect(groups[0]![0]).not.toBe(groups[0]![1]);
  expect(groups[0]![0]).toBe(groups[1]![1]);
  expect(groups[0]![1]).toBe(groups[1]![0]);
  expect(destroy).toHaveBeenCalledTimes(3);
});

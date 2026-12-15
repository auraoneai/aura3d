import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { islandGroundMaterial } from "../../../apps/showcase-patrol-wing/src/world-materials";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src/ShaderLibraryCore";
import { createNativeShaderSources } from "../../../packages/rendering/src/WebGPUDevice";
import { checkWgslDepthTwin, checkWgslTwin } from "../apps/wgslTwinChecks";

it("binds the Patrol Wing terrain and its shadow pass for the first WebGPU frame", () => {
  const terrain = islandGroundMaterial().custom!;
  checkWgslTwin("patrol-wing", terrain, true);
  checkWgslDepthTwin("patrol-wing", terrain);
  expect(terrain.wgsl!.fragment).not.toMatch(/\b(?:let|var|const)\s+macro\b/);
});

const hasNaga = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;
it.runIf(hasNaga || process.env.A3D_REQUIRE_NAGA === "1")("validates the native Patrol Wing terrain stages with Naga", () => {
  const terrain = createCustomShaderMaterial(islandGroundMaterial().custom!, "patrol-wing-boot");
  const directory = mkdtempSync(join(tmpdir(), "patrol-wing-terrain-"));
  try {
    const pair = globalShaderSource(terrain.shaderKey)!;
    const native = createNativeShaderSources({ ...pair, label: pair.name });
    for (const stage of ["vertex", "fragment"] as const) {
      const file = stage + ".wgsl";
      writeFileSync(join(directory, file), native[stage]);
      execFileSync("naga", [file], { cwd: directory, encoding: "utf8" });
    }
  } finally {
    terrain.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});

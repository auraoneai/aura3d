import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { TONGUES, WHITE_WATER } from "../../../examples/where-the-wind-wanders-port/whiteWater";
import { streamSpec } from "../../../examples/where-the-wind-wanders-port/world";
import { streamFilm } from "./whiteWaterFilm";

describe("white water on the meadow stream", () => {
  it("is on by default, off in the original look, and the same in both shader languages", () => {
    expect(streamSpec().uniforms!.whiteWater).toMatchObject({ value: 1 });
    expect(streamSpec(0).uniforms!.whiteWater).toMatchObject({ value: 0 });
    const { glsl, wgsl } = streamSpec() as { glsl: { fragment: string }; wgsl: { fragment: string } };
    for (const source of [glsl.fragment, wgsl.fragment]) {
      expect(source.match(/tongue = max\(tongue/g)).toHaveLength(TONGUES.length);
      expect(source).toMatch(/white \* [\d.]+ \* (aura\.u_)?whiteWater/);
    }
  });

  it.skipIf(spawnSync("naga", ["--version"]).status !== 0)("validates as WGSL", () => {
    const material = createCustomShaderMaterial(streamSpec() as Parameters<typeof createCustomShaderMaterial>[0], "stream-white-water"), dir = mkdtempSync(join(tmpdir(), "white-water-"));
    try {
      const file = join(dir, "stream.wgsl");
      writeFileSync(file, injectPortableBindings(material.sources.wgsl!.fragment, (material as unknown as { readonly bindings: Parameters<typeof injectPortableBindings>[1] }).bindings));
      const r = spawnSync("naga", [file], { encoding: "utf8" });
      expect(r.status, r.stdout + r.stderr).toBe(0);
    } finally {
      material.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fills a clear share of the picture by the mill without flashing along the walk", () => {
    const film = streamFilm(21);
    expect(film.spans).toEqual([]);
    expect(film.area).toBeLessThan(0.18);
    // White covers at least 3% of the frame at 17 and 18 s, all of it on open water.
    expect(Math.min(film.share[17]!, film.share[18]!)).toBeGreaterThan(0.03);
    expect(WHITE_WATER.flow).toBeLessThan(1);
  }, 240_000);
});

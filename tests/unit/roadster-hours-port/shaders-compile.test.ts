import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src";
import { allProgramSpecs } from "../../../examples/roadster-hours-port/materials";
import { LOOKS, ORIGINAL_LOOKS } from "../../../examples/roadster-hours-port/look";

/** Bakes every `material.custom` program through the engine's prelude and compiles it with the reference GLSL compiler. */
const available = spawnSync("glslangValidator", ["--version"]).status === 0;

describe("roadster-hours-port GLSL bakes under #version 300 es", () => {
  const looks = [...Object.values(LOOKS).map((look) => ["", look] as const), ...Object.values(ORIGINAL_LOOKS).map((look) => ["original-", look] as const)];
  for (const [prefix, look] of looks) for (const { name: programName, spec } of allProgramSpecs(look)) {
    const name = `${prefix}${look.id}-${programName}`;
    it(`${name} bakes with its version header first`, () => {
      const material = createCustomShaderMaterial(spec, `rh-port-${name}`);
      try {
        const { vertex, fragment } = material.sources.glsl;
        expect(vertex.startsWith("#version 300 es")).toBe(true);
        expect(fragment.startsWith("#version 300 es")).toBe(true);
      } finally { material.dispose(); }
    });
    it.skipIf(!available)(`${name} links under glslangValidator`, () => {
      const material = createCustomShaderMaterial(spec, `rh-port-link-${name}`);
      const dir = mkdtempSync(join(tmpdir(), "rh-glsl-"));
      try {
        const { vertex, fragment } = material.sources.glsl;
        writeFileSync(join(dir, "p.vert"), vertex);
        writeFileSync(join(dir, "p.frag"), fragment);
        const result = spawnSync("glslangValidator", [join(dir, "p.vert"), join(dir, "p.frag")], { encoding: "utf8" });
        expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
        // 6.0 a3d_ssr: the SSR guide variant (road, terrain, sea) links too.
        const ssrKey = (material as { customSsrShaderKey?: string }).customSsrShaderKey;
        if (ssrKey) {
          const pair = globalShaderSource(ssrKey)!;
          writeFileSync(join(dir, "s.vert"), pair.vertex);
          writeFileSync(join(dir, "s.frag"), pair.fragment);
          const guided = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
          expect(guided.status, `${guided.stdout}${guided.stderr}`).toBe(0);
        }
      } finally { material.dispose(); rmSync(dir, { recursive: true, force: true }); }
    });
  }

  it("the road, terrain and sea publish SSR guide variants (a3d_ssr)", () => {
    for (const { name, spec } of allProgramSpecs(Object.values(LOOKS)[0]!)) {
      const material = createCustomShaderMaterial(spec, `rh-port-ssr-${name}`);
      try {
        const writes = /#include <a3d_ssr>/.test(spec.glsl.fragment);
        expect(typeof (material as { customSsrShaderKey?: string }).customSsrShaderKey === "string", name).toBe(writes);
      } finally { material.dispose(); }
    }
    const guided = allProgramSpecs(Object.values(LOOKS)[0]!).filter(({ spec }) => /#include <a3d_ssr>/.test(spec.glsl.fragment)).map(({ name }) => name);
    expect(guided.length).toBeGreaterThanOrEqual(3);
  });
});

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { flashFor } from "../../../apps/showcase-beat-hopper/src/fx";
import { LOOK } from "../../../apps/showcase-beat-hopper/src/look";
import { STRIPE_PASS, allProgramSpecs } from "../../../apps/showcase-beat-hopper/src/world";
import { jumpRimSpec, laneDashSpec } from "../../../apps/showcase-beat-hopper/src/stage-shaders";

/**
 * WCAG 2.3.1 limits for the near runway (real-GPU film qa flagged 11 of 15 s): the deck's near zone is steady, lane dashes
 * and crate rims ease out near the camera, and the per-hop effects stay small and faint (two or three fire a second).
 */
const spec = (name: string) => allProgramSpecs().find((p) => p.name === name)!.spec;

describe("beat-hopper flash safety", () => {
  it("settles the near deck in both shading languages", () => {
    const deck = spec("deck");
    for (const src of [deck.glsl!.fragment, deck.wgsl!.fragment]) {
      expect(src).toMatch(/nearDeck = smoothstep\(-36\.0, -12\.0, vWorld\.z\)/);
      expect(src).toMatch(/eqCell = mix\(eq\w+, 0\.70, nearDeck\)/);
      expect(src).toMatch(/eqAmp = mix\(.*, 0\.86, nearDeck\)/);
      expect(src).toMatch(/deckPulse = .*\* \(1\.0 - 0\.8 \* nearDeck\)/);
      expect(src).toContain("laneLine");
    }
    for (const src of [spec("gap-chasm").glsl!.fragment, spec("gap-chasm").wgsl!.fragment]) expect(src).toMatch(/1\.0 - 0\.8 \* smoothstep\(0\.0, 1\.6, vWorld\.z\)/);
  });

  it("fades lane dashes across the same zone and dims passed crate rims", () => {
    expect(laneDashSpec().uniforms!.uFade).toMatchObject({ value: [-36, -12, 1, 0] });
    expect(jumpRimSpec().uniforms!.uFade).toMatchObject({ value: [0.2, 1.6, 0.18, 1] });
    expect(STRIPE_PASS.tone).toBeLessThanOrEqual(0.25);
  });

  it("keeps landing rings inside about one and a half lanes and screen flashes faint", () => {
    expect(LOOK.ring.radius + LOOK.ring.growth * LOOK.ring.life).toBeLessThanOrEqual(1.6);
    for (const sound of ["perfect", "good", "miss", "milestone", "gameover", "hop", "duck"] as const) {
      const f = flashFor({ sound } as Parameters<typeof flashFor>[0]);
      if (f) expect(f.strength, sound).toBeLessThanOrEqual(0.12);
    }
  });

  const naga = spawnSync("naga", ["--version"]).status === 0;
  it.skipIf(!naga)("the deck, gap and marking programs validate as WGSL", () => {
    const dir = mkdtempSync(join(tmpdir(), "bh-wgsl-"));
    try {
      for (const name of ["deck", "gap-chasm", "lane-dash", "jump-rim"]) {
        const material = createCustomShaderMaterial(spec(name), `bh-flash-${name}`);
        try {
          for (const stage of ["vertex", "fragment"] as const) {
            const file = join(dir, `${name}-${stage}.wgsl`);
            writeFileSync(file, injectPortableBindings(material.sources.wgsl![stage], (material as unknown as { readonly bindings: Parameters<typeof injectPortableBindings>[1] }).bindings));
            const r = spawnSync("naga", [file], { encoding: "utf8" });
            expect(r.status, `${name} ${stage}: ${r.stdout}${r.stderr}`).toBe(0);
          }
        } finally {
          material.dispose();
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * Audit row 32 — `effects.underwater` renders through an auto-mounted post pass: the node carries the pass
 * (`userData.auraPostPasses`) and a per-frame driver (`userData.auraPostDriver`, resolved from the effect handle
 * registry). The pass GLSL is compiled with glslangValidator inside the custom-pass prelude, and the WGSL the post
 * translator generates from it is validated with naga (both skipped when the tool is missing).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { effectsUnderwater } from "../../../packages/engine/src/agent-api/world/underwaterAndOcean";
import { UNDERWATER_POST_PASS_GLSL } from "../../../packages/engine/src/agent-api/world/underwaterPostPass";
import { resolveEffectHandle } from "../../../packages/engine/src/production-runtime/effects/EffectHandleRegistry";
import type { AuraPostDriver, AuraPostDriverFrame } from "../../../packages/engine/src/agent-api/post/postDriver";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";

const has = (tool: string, arg: string): boolean => spawnSync(tool, [arg]).status === 0;
const glslang = has("glslangValidator", "--version");
const naga = has("naga", "--version");

function validate(tool: string, file: string, source: string): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-uw-"));
  try {
    writeFileSync(join(dir, file), source);
    const res = spawnSync(tool, [join(dir, file)], { encoding: "utf8" });
    expect(res.status, `${tool}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const camera = (y: number): AuraPostDriverFrame["camera"] => ({
  position: [0, y, 4], forward: [0, 0, -1], up: [0, 1, 0], fovDeg: 50, near: 0.1, far: 300
});

function nodeAndDriver(options: Parameters<typeof effectsUnderwater>[0]) {
  const builder = effectsUnderwater(options);
  const node = builder.toJSON() as unknown as { kind: string; effect: string; userData: { auraPostPasses: readonly { name: string; insertAt: string; inputs?: readonly string[]; fragment: { glsl: string } }[]; auraPostDriver: string } };
  const driver = resolveEffectHandle<AuraPostDriver & { last: Record<string, unknown> | null }>(node.userData.auraPostDriver);
  return { builder, node, driver: driver! };
}

describe("effects.underwater auto-mounted post pass", () => {
  it("puts one linear-HDR colour+depth pass and a registered driver on the node", () => {
    const { builder, node, driver } = nodeAndDriver({ waterHeight: 0 });
    expect(node.kind).toBe("effect");
    expect(node.effect).toBe("underwater");
    expect(node.userData.auraPostPasses).toHaveLength(1);
    const pass = node.userData.auraPostPasses[0]!;
    expect(pass.insertAt).toBe("before-tonemap");
    expect(pass.inputs).toEqual(["color", "depth"]);
    expect(pass.fragment.glsl).toBe(UNDERWATER_POST_PASS_GLSL);
    expect(builder.handle.postPass).toBe(pass);
    expect(typeof driver.update).toBe("function");
    // Builder chaining keeps the same userData record, so the driver id still resolves.
    const moved = builder.position(1, 2, 3).toJSON() as unknown as { userData: { auraPostDriver: string } };
    expect(resolveEffectHandle(moved.userData.auraPostDriver)).toBe(driver);
  });

  it("is an identity copy while the camera is above the water", () => {
    const { node, driver } = nodeAndDriver({ waterHeight: 0 });
    const name = node.userData.auraPostPasses[0]!.name;
    const out = driver.update({ dt: 1 / 60, time: 1, camera: camera(2) }) as Record<string, Record<string, unknown>>;
    expect(out[name]!.u_uwActive).toBe(0);
    expect(driver.update({ dt: 1 / 60, time: 1, camera: null })).toEqual({ [name]: { u_uwActive: 0 } });
  });

  it("activates with absorption, full submersion and a dive shock once the camera goes under", () => {
    const { node, driver } = nodeAndDriver({ waterHeight: 1.5, absorption: [0.4, 0.08, 0.03] });
    const name = node.userData.auraPostPasses[0]!.name;
    driver.update({ dt: 1 / 60, time: 0, camera: camera(3) });
    const out = (driver.update({ dt: 1 / 60, time: 1 / 60, camera: camera(-2) }) as Record<string, Record<string, number | number[]>>)[name]!;
    expect(out.u_uwActive).toBe(1);
    const waterline = out.u_uwWaterline as number[];
    expect(waterline[0]).toBe(1.5);
    expect(waterline[1]).toBe(1);
    expect((out.u_uwShock as number[]).some((v) => v > 0)).toBe(true);
    expect(out.u_uwCamPos).toEqual([0, -2, 4]);
    expect((out.u_uwProj as number[])[1]).toBeCloseTo(Math.tan((50 * Math.PI) / 360), 6);
    // Absorption is a static pass uniform authored at build time.
    expect((node.userData.auraPostPasses[0] as unknown as { uniforms: Record<string, unknown> }).uniforms.u_uwAbsorption).toEqual([0.4, 0.08, 0.03]);
  });

  it("reports a split lens when the waterline straddles the camera, sampling a height function", () => {
    const { node, driver } = nodeAndDriver({ waterHeight: (x, z) => 0.5 + 0 * (x + z) });
    const name = node.userData.auraPostPasses[0]!.name;
    const out = (driver.update({ dt: 1 / 60, time: 0, camera: camera(0.5) }) as Record<string, Record<string, number[] | number>>)[name]!;
    expect(out.u_uwActive).toBe(1);
    const [h, submersion, lineY] = out.u_uwWaterline as number[];
    expect(h).toBe(0.5);
    expect(submersion).toBeGreaterThan(0.01);
    expect(submersion).toBeLessThan(0.99);
    expect(lineY).toBeCloseTo(0.5, 3);
  });

  it("GLSL compiles in the custom-pass prelude (glslangValidator)", () => {
    if (!glslang) return;
    validate("glslangValidator", "uw.frag", customPassFragmentSource(UNDERWATER_POST_PASS_GLSL));
  });

  it("translates to WGSL for the WebGPU post chain and validates (naga)", () => {
    const translation = translatePostFragmentToWgsl(UNDERWATER_POST_PASS_GLSL);
    expect(translation.textures.map((t) => t.name).sort()).toEqual(["u_color", "u_depthLinear"]);
    expect(translation.uniforms.map((u) => u.name)).toContain("u_uwWaterline");
    if (!naga) return;
    validate("naga", "uw.wgsl", translation.wgsl);
  });
});

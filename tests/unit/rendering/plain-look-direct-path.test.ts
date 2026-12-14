import { describe, expect, it } from "vitest";
import { effects, environments, lights, material, primitives, scene } from "@aura3d/engine";
import { qrCoreOutputOn } from "@aura3d/rendering";
import type { QrFlags } from "@aura3d/rendering/contracts";
import { applyRenderPathToCanvas, decodedModelDirectPathBlockers, isAutoDirectRenderPath, isDirectRenderPath, leaveDirectPath, LEAVE_DIRECT_PATH, materialNeedsHdrTarget, plainLookDirectPathBlockers, plainLookMaterialBlockers, renderPathBlockers, resolveAppRenderPath } from "../../../packages/engine/src/agent-api/app/renderPath";
import { createPlainOutput } from "../../../packages/engine/src/agent-api/looks/plainLook";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";

/**
 * Parity step 3: the engine's plain look (Khronos PBR Neutral, chosen when the author picked no look or output) no
 * longer forces the HDR multisampled target. These are the pure decisions; the rendered proof is
 * tests/browser/direct-path-parity.spec.ts and tests/browser/frame-cost.spec.ts on software WebGL2.
 */
const coreOn = (): QrFlags => resolveQrFlags({});
const cube = () => primitives.box({ name: "cube", material: material.pbr({ color: "#d86a3a" }) });
const lit = () => scene().add(lights.ambient({ intensity: 1 })).add(cube()).toJSON();
// 6.0: the visual defaults (AO, SSR) need the HDR target, so these direct-path decisions opt out of them.
const plainApp = (snapshot: ReturnType<typeof lit>, extra: Record<string, unknown> = {}) => ({ scene: snapshot, output: createPlainOutput(), effects: false, ...extra }) as never;

describe("plain look on the direct render path", () => {
  it("a lit scene on the plain look takes the direct path under auto quality", () => {
    const snapshot = lit();
    expect(renderPathBlockers(snapshot, plainApp(snapshot))).toEqual([]);
    const chosen = resolveAppRenderPath(snapshot, plainApp(snapshot), coreOn());
    expect(chosen.report).toMatchObject({ path: "direct", quality: "auto" });
    expect(chosen.direct).toBe(true);
    expect(qrCoreOutputOn(chosen.flags)).toBe(false);
  });

  it("production and cinematic keep the HDR target for the same scene", () => {
    const snapshot = lit();
    for (const quality of ["production", "cinematic"] as const) {
      const chosen = resolveAppRenderPath(snapshot, plainApp(snapshot, { quality }), coreOn());
      expect(chosen.report).toMatchObject({ path: "hdr-msaa", quality });
      expect(chosen.direct).toBe(false);
    }
  });

  it("post-processing keeps the HDR target on the plain look", () => {
    const snapshot = scene().add(lights.ambient({ intensity: 1 })).add(cube()).add(effects.bloom({ intensity: 0.4 })).toJSON();
    const chosen = resolveAppRenderPath(snapshot, plainApp(snapshot), coreOn());
    expect(chosen.report.path).toBe("hdr-msaa");
    expect(chosen.report.reason).toContain('effect "bloom"');
  });

  it("an authored output is still its own HDR-target reason (unchanged)", () => {
    const snapshot = lit();
    expect(renderPathBlockers(snapshot, { scene: snapshot, output: { toneMapping: "neutral" } } as never))
      .toContain("output options (tone mapping, exposure, dithering) are authored");
    expect(renderPathBlockers(snapshot, { scene: snapshot, output: { toneMapping: "aces" } } as never))
      .toContain("output options (tone mapping, exposure, dithering) are authored");
  });

  it("a visible environment background keeps the HDR target: its shader has its own curve", () => {
    const visible = scene().add(environments.neutral({ background: true })).add(lights.ambient({ intensity: 1 })).add(cube()).toJSON();
    expect(plainLookDirectPathBlockers(visible.nodes)).toEqual(["plain look: visible environment background"]);
    expect(resolveAppRenderPath(visible, plainApp(visible), coreOn()).report.path).toBe("hdr-msaa");
    const hidden = scene().add(environments.neutral({ background: false })).add(lights.ambient({ intensity: 1 })).add(cube()).toJSON();
    expect(plainLookDirectPathBlockers(hidden.nodes)).toEqual([]);
    expect(resolveAppRenderPath(hidden, plainApp(hidden), coreOn()).report.path).toBe("direct");
  });

  it("a createGame scene (it carries the FX pool nodes) keeps the HDR target", () => {
    const game = scene().add(lights.ambient({ intensity: 1 })).add(cube())
      .add(primitives.sphere({ name: "a3g-fx-spark", material: material.pbr({ color: "#ffffff" }) })).toJSON();
    expect(plainLookDirectPathBlockers(game.nodes)).toEqual(["plain look: game scene (output-pass overlays and effect passes)"]);
    const chosen = resolveAppRenderPath(game, plainApp(game), coreOn());
    expect(chosen.report.path).toBe("hdr-msaa");
    // Only the plain look reads this: the same scene without it is decided as before.
    expect(renderPathBlockers(game, { scene: game } as never)).toEqual([]);
  });

  it("the generator switched off keeps the HDR target: only generated programs carry the neutral curve", () => {
    const snapshot = lit();
    const flags = resolveQrFlags({ options: ["-core_generator"] });
    const chosen = resolveAppRenderPath(snapshot, plainApp(snapshot), flags);
    expect(chosen.report.path).toBe("hdr-msaa");
    expect(chosen.report.reason).toContain("generated programs are off");
    // Without the plain look the same flags still take the direct path, as before.
    expect(resolveAppRenderPath(snapshot, { scene: snapshot, effects: false } as never, flags).report.path).toBe("direct");
  });

  it("decoded GLB materials: a shader outside the generated set blocks the direct path only on the plain look", () => {
    const actor = (shaderKey: string) => ({ actor: { collectRenderItems: () => [{ label: "mesh", material: { shaderKey } }] } });
    expect(decodedModelDirectPathBlockers([actor("aura3d/pbr-direct")], true)).toEqual([]);
    expect(decodedModelDirectPathBlockers([actor("aura3d/skinned-lit")], true)).toEqual([]);
    expect(decodedModelDirectPathBlockers([actor("aura3d/pbr-specular-glossiness")], true))
      .toEqual(['plain look: material shader "aura3d/pbr-specular-glossiness" has no neutral encode']);
    // A material whose shader cannot be read is treated the same way.
    expect(plainLookMaterialBlockers([{}, undefined, { shaderKey: "aura3d/unlit" }])).toEqual(['plain look: material shader "unknown" has no neutral encode']);
    expect(decodedModelDirectPathBlockers([actor("aura3d/pbr-specular-glossiness")])).toEqual([]);
    // A material instance is judged by its base material.
    const instance = { actor: { collectRenderItems: () => [{ material: { baseMaterial: { shaderKey: "aura3d/pbr-textured" } } }] } };
    expect(decodedModelDirectPathBlockers([instance], true)).toEqual([]);
  });

  it("safe-basic keeps the encode it had: the neutral encode and the route exit are for quality auto only", () => {
    const snapshot = lit();
    const auto = {};
    applyRenderPathToCanvas(auto, resolveAppRenderPath(snapshot, plainApp(snapshot), coreOn()));
    expect(isDirectRenderPath(auto)).toBe(true);
    expect(isAutoDirectRenderPath(auto)).toBe(true);
    const safe = {};
    applyRenderPathToCanvas(safe, resolveAppRenderPath(snapshot, plainApp(snapshot, { quality: "safe-basic" }), coreOn()));
    expect(isDirectRenderPath(safe)).toBe(true);
    expect(isAutoDirectRenderPath(safe)).toBe(false);
    const production = {};
    applyRenderPathToCanvas(production, resolveAppRenderPath(snapshot, plainApp(snapshot, { quality: "production" }), coreOn()));
    expect(isDirectRenderPath(production)).toBe(false);
    expect(isAutoDirectRenderPath(production)).toBe(false);
    // A later HDR mount on the same canvas clears the mark.
    applyRenderPathToCanvas(auto, resolveAppRenderPath(snapshot, plainApp(snapshot, { quality: "production" }), coreOn()));
    expect(isAutoDirectRenderPath(auto)).toBe(false);
  });

  it("names the runtime materials that need the HDR target", () => {
    expect(materialNeedsHdrTarget(material.pbr({ color: "#ffffff" }))).toBe(false);
    expect(materialNeedsHdrTarget(undefined)).toBe(false);
    expect(materialNeedsHdrTarget({ color: "#ffffff", opacity: 0.5 })).toBe(true);
    expect(materialNeedsHdrTarget({ color: "#ffffff", alphaMode: "blend" })).toBe(true);
    expect(materialNeedsHdrTarget({ color: "#ffffff", transmission: 0.8 })).toBe(true);
    expect(materialNeedsHdrTarget({ kind: "custom", custom: {} })).toBe(true);
    expect(materialNeedsHdrTarget({ color: "#ffffff", opacity: 1, transmission: 0 })).toBe(false);
  });

  it("leaveDirectPath asks only an app that carries the hook", () => {
    expect(leaveDirectPath(undefined, "x")).toBe(false);
    expect(leaveDirectPath({}, "x")).toBe(false);
    const asked: string[] = [];
    const app = { [LEAVE_DIRECT_PATH]: (what: string) => { asked.push(what); return true; } };
    expect(leaveDirectPath(app, "app.setOutput()")).toBe(true);
    expect(asked).toEqual(["app.setOutput()"]);
  });
});

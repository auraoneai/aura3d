import { describe, expect, it, vi } from "vitest";
import { postPassLibrary as pass } from "../../../packages/engine/src/agent-api/nodes/effects.passes.js";
import { postEffectBuilders as effects } from "../../../packages/engine/src/agent-api/nodes/effects.post.js";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl.js";
import { DISPLAY_GRADE_GLSL } from "../../../packages/rendering/src/post/shaders/displayGrade.glsl.js";
import { DISPLAY_GRADE_WGSL } from "../../../packages/rendering/src/post/shaders/displayGrade.wgsl.js";
import { FINALIZE_FXAA_FUSED_GLSL } from "../../../packages/rendering/src/post/shaders/finalize.glsl.js";
import { FINALIZE_FXAA_FUSED_WGSL } from "../../../packages/rendering/src/post/shaders/finalize.wgsl.js";

// Keep this focused on the pass factories, avoiding unrelated scene and renderer imports.
vi.mock("../../../packages/engine/src/agent-api/nodes/effects.composite.js", () => ({}));
vi.mock("../../../packages/engine/src/agent-api/colorUtils.js", () => ({}));

describe("spatial filters on the shared post path", () => {
  it("keeps unsharp as the default and exposes adaptive gain on both backends", () => {
    const adaptive = pass.sharpen({ mode: "adaptive", strength: 1.25 });
    expect(pass.sharpen().uniforms).toEqual({ u_strength: 0.5, u_adaptive: 0 });
    expect(adaptive.uniforms).toEqual({ u_strength: 1.25, u_adaptive: 1 });
    expect(translatePostFragmentToWgsl(adaptive.fragment.glsl).uniforms.map(u => u.name)).toContain("u_adaptive");
    expect(() => pass.sharpen({ strength: 4.01 })).toThrow(/strength/);
    expect(() => pass.sharpen({ mode: "unknown" as never })).toThrow(/mode/);
  });

  it("maps vignette migration fields before the bridge validates authored keys", () => {
    expect(effects.vignette({ offset: 2, darkness: 0.75 }).toJSON()).toMatchObject({
      intensity: 1, smoothness: 2, color: [0.25, 0.25, 0.25], postAuthored: ["intensity", "color"]
    });
    expect(effects.vignette({ offset: 0 }).toJSON().intensity).toBe(0);
    expect(effects.vignette().toJSON().intensity).toBe(0.3);
    expect(effects.vignette({ offset: 1, intensity: 0.6, darkness: 0, color: "#ff0000", smoothness: 3 }).toJSON())
      .toMatchObject({ intensity: 0.6, color: "#ff0000", smoothness: 3, postAuthored: ["intensity", "color", "smoothness"] });
    expect(() => effects.vignette({ darkness: 1.2 })).toThrow(/darkness/);
    expect(() => effects.vignette({ offset: -1 })).toThrow(/offset/);
  });

  it("uses the same vignette equation with and without fused FXAA", () => {
    const equation = (shader: string) => shader.match(/if \(u(?:_params\.)?_?vignette[^)]*\)\s*\{[^}]*\}/i)?.[0]
      .replace(/\/\/[^\n]*/g, "").replace(/v_uv/g, "uv").replace(/\s+/g, "");
    for (const [grade, fused] of [[DISPLAY_GRADE_GLSL, FINALIZE_FXAA_FUSED_GLSL], [DISPLAY_GRADE_WGSL, FINALIZE_FXAA_FUSED_WGSL]] as const) {
      expect(equation(grade)).toBeDefined();
      expect(equation(fused)).toEqual(equation(grade));
    }
  });

  it.each(["gaussian", "box", "triangle"] as const)("uses output-grid spacing for both %s axes", kernel => {
    const [h, v, up] = pass.blur({ kernel, radiusX: 0, radiusY: 4, scale: 0.375 });
    expect(h).toMatchObject({ scale: 0.375, uniforms: { u_direction: [1, 0], u_radius: 0 } });
    expect(v).toMatchObject({ scale: 0.375, uniforms: { u_direction: [0, 1], u_radius: 4 } });
    expect(up?.scale).toBeUndefined();
    for (const step of [h!, v!, pass.hashBlur({ samples: 9 })]) {
      expect(step.fragment.glsl).toContain("fwidth(v_uv)");
      expect(translatePostFragmentToWgsl(step.fragment.glsl).wgsl).toContain("fwidth(");
    }
    expect(() => pass.blur({ radiusX: 33 })).toThrow(/radiusX/);
  });

  it("requires integral sectors and a normalized centre, and keeps all mirror directions", () => {
    const folded = pass.kaleidoscope({ sides: 6, angle: 0.3, center: [0.25, 0.7] });
    expect(folded.uniforms).toEqual({ u_sides: 6, u_angle: 0.3, u_center: [0.25, 0.7] });
    expect(translatePostFragmentToWgsl(folded.fragment.glsl).wgsl).toContain("atan2(");
    expect(() => pass.kaleidoscope({ sides: 1.5 })).toThrow(/integer/);
    expect(() => pass.kaleidoscope({ center: [0.2, NaN] })).toThrow(/center/);
    for (const [i, side] of (["left", "right", "top", "bottom"] as const).entries()) {
      expect(pass.mirror({ side }).uniforms).toEqual({ u_side: i });
    }
  });
});

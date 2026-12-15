import { describe, expect, it, vi } from "vitest";
// Colour parsing pulls in the full scene compiler. These passes take texture inputs only.
vi.mock("../../../packages/engine/src/agent-api/colorUtils", () => ({ colorToRgba: vi.fn() }));
vi.mock("../../../packages/engine/src/agent-api/nodes/effects.composite", () => ({ effects: {} }));
vi.mock("../../../packages/engine/src/agent-api/nodes/shadows", () => ({ shadows: {} }));
import { postPassLibrary } from "../../../packages/engine/src/agent-api/nodes/effects.passes";
import { postEffectBuilders } from "../../../packages/engine/src/agent-api/nodes/effects.post";
import { createSceneTransition, type SceneTransitionOptions } from "../../../packages/engine/src/agent-api/post/sceneTransition";
import type { AuraTextureRef } from "../../../packages/engine/src/agent-api/nodes/types";
import { nativeScreenControls, validateNativePostEffect } from "../../../packages/rendering/src/post/NativeEffectShaders";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";

describe("WP09 temporal and dual-input effects", () => {
  const mask = { kind: "aura-texture-ref" } as AuraTextureRef;
  it("carries an inclusive normalized history cutoff independently of per-frame decay", () => {
    expect(postEffectBuilders.afterimage().toJSON()).toMatchObject({ decay: 0.85 });
    const spot = postEffectBuilders.afterimage({ decay: 0.75, cutoff: 51 / 255 }).toJSON();
    expect(spot.cutoff).toBe(0.2);
    expect(nativeScreenControls({ kind: "afterimage", decay: spot.decay!, cutoff: spot.cutoff }, 17)[0]).toBeCloseTo(0.2);
    expect(() => postEffectBuilders.afterimage({ cutoff: 1.1 })).toThrow();
    expect(() => validateNativePostEffect({ kind: "afterimage", decay: 1, cutoff: NaN })).toThrow("cutoff");
  });
  it("keeps both live texture references and reveal parameters", () => {
    const from = { ...mask }, texture = { ...mask };
    const node = postEffectBuilders.transition({ from, texture, mask, softness: 0.15, progress: 0.5 }).toJSON();
    expect(node.transitionFrom).toBe(from);
    expect(node.mask).toBe(mask);
    expect(node.texture).toBe(texture);
    expect(node.softness).toBe(0.15);
    expect(() => postEffectBuilders.transition({ texture, softness: -1 })).toThrow();
  });
  it.each([undefined, "preserve", "straight", "associated"] as const)("translates a %s blend with independent opacity", alphaMode => {
    const pass = postPassLibrary.blend({ buffer: "source", amount: 0.5, opacity: 0.5, alphaMode });
    expect(pass.uniforms).toMatchObject({ u_amount: 0.5, u_opacity: 0.5, u_alphaMode: alphaMode === "associated" ? 2 : alphaMode === "straight" ? 1 : 0 });
    expect(translatePostFragmentToWgsl(pass.fragment.glsl).uniforms.map(u => u.name)).toContain("u_alphaMode");
  });
  it("advances each active scene once and releases inactive, resized and disposed outputs", () => {
    const draws: string[] = [];
    const targets: { dispose: ReturnType<typeof vi.fn> }[] = [];
    let width = 8, progress = 0;
    const options = {
      from: { viewKey: "a", camera: { side: "a" }, scene: {} },
      to: { viewKey: "b", camera: { side: "b" }, scene: {} },
      mask, softness: 0.05, progress: () => progress, size: () => ({ width, height: 4 }),
      renderer: {
        render: ({ camera }: { camera: { side: string } }) => draws.push(camera.side),
        device: {
          captureState: () => new Map(),
          createRenderTarget: (size: object) => {
            const target = { ...size, colorTexture: {}, dispose: vi.fn() };
            targets.push(target);
            return target;
          }
        }
      }
    } as unknown as SceneTransitionOptions;
    const pass = postPassLibrary.transition(options);
    expect(translatePostFragmentToWgsl(pass.fragment.glsl).textures.map(t => t.name)).toContain("u_reveal");
    const transition = createSceneTransition(options);
    const first = transition.draw();
    expect(first.u_from).toBe(first.u_to);
    progress = 0.5;
    const half = transition.draw();
    expect(half.u_from).not.toBe(half.u_to);
    expect(half.u_from).toBe(first.u_from);
    progress = 1;
    const last = transition.draw();
    expect(last.u_to).toBe(half.u_to);
    expect(last.u_from).toBe(last.u_to);
    expect(targets[0]!.dispose).toHaveBeenCalledOnce();
    width = 16;
    transition.draw();
    expect(draws).toEqual(["a", "a", "b", "b", "b"]);
    transition.dispose();
    for (const target of targets) expect(target.dispose).toHaveBeenCalledOnce();
    const shared = createSceneTransition({ ...options, to: options.from, progress: 0.5 });
    shared.draw();
    expect(draws.slice(5)).toEqual(["a"]);
    shared.dispose();
  });
});

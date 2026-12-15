/**
 * GU47 E-E (WP-5) item 1: `outline({ targets })`. The renderer's target outline draws a mask of ONLY the target items
 * and inks a ring around the mask's visible silhouette; an outline without `targets` is untouched.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Geometry, MockRenderDevice, VertexFormat, VertexBuffer, SkinnedLitMaterial } from "../../../../packages/rendering/src";
import { outlineStyleOf, outlineTargetsField } from "../../../../packages/engine/src/agent-api/nodes/outlineTargets";
import type { RenderItem } from "../../../../packages/rendering/src/ForwardPass";
import {
  OUTLINE_TARGET_MASK_LABEL,
  OUTLINE_TARGET_SHADER_MARKER,
  OUTLINE_TARGET_SHADER_SOURCES,
  OutlineTargetPass,
  lastOutlineTargetRecord,
  outlineTargetCoverage,
  outlineTargetInkMask,
  outlineTargetLabelMatches,
  outlineTargetsOf,
  resetOutlineTargetRecord,
  selectOutlineTargetItems
} from "../../../../packages/rendering/src/renderer/OutlineTargets";
import { postprocessRequiresDepthTexture } from "../../../../packages/rendering/src/renderer/PostprocessExecution";

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function item(label: string): RenderItem {
  return { geometry: Geometry.triangle(), modelMatrix: IDENTITY, label };
}

/** The engine's labels for a scene: primitives `primitive-<i>:<resource>:<node>`, models `actor-<i>:mesh-<j>:<id>:...`. */
const SCENE: readonly RenderItem[] = [
  item("primitive-0:sphere-1:rider"),
  item("primitive-1:box-2:crate"),
  item("primitive-2:plane-3:ground"),
  item("primitive-3:box-4:big-rider"),
  item("actor-0:mesh-0:hero:Body:geometry-0"),
  item("actor-0:mesh-1:hero:Head:geometry-1"),
  item("actor-1:mesh-0:villain:Body:geometry-0"),
  item("sky")
];

afterEach(() => resetOutlineTargetRecord());

describe("GU47 E-E outline targets: options", () => {
  it("reads targets only when the outline has the field", () => {
    expect(outlineTargetsOf(undefined)).toBeNull();
    expect(outlineTargetsOf(true)).toBeNull();
    expect(outlineTargetsOf({ width: 2 })).toBeNull();
    expect(outlineTargetsOf({ targets: ["rider", "", 3, "hero"] })).toEqual(["rider", "hero"]);
    expect(outlineTargetsOf({ targets: [] })).toEqual([]);
  });

  it("asks for a sampleable scene depth only for a targeted outline", () => {
    expect(postprocessRequiresDepthTexture({ outline: { width: 2 } })).toBe(false);
    expect(postprocessRequiresDepthTexture({ outline: { targets: ["rider"] } as never })).toBe(true);
  });
});

describe("GU47 E-E outline targets: the mask holds only target items", () => {
  it("matches primitive node names, model ids and exact labels, never a name suffix", () => {
    const set = new Set(["rider", "hero", "sky"]);
    expect(outlineTargetLabelMatches("primitive-0:sphere-1:rider", set)).toBe(true);
    expect(outlineTargetLabelMatches("primitive-3:box-4:big-rider", set)).toBe(false);
    expect(outlineTargetLabelMatches("primitive-9:rider:crate", set)).toBe(false);
    expect(outlineTargetLabelMatches("actor-0:mesh-1:hero:Head:geometry-1", set)).toBe(true);
    expect(outlineTargetLabelMatches("actor-1:mesh-0:villain:hero:geometry-0", set)).toBe(false);
    expect(outlineTargetLabelMatches("sky", set)).toBe(true);
    expect(outlineTargetLabelMatches(undefined, set)).toBe(false);
    expect(outlineTargetLabelMatches("primitive-0:sphere-1:rider", new Set())).toBe(false);
  });

  it("selects exactly the target nodes' items", () => {
    expect(selectOutlineTargetItems(SCENE, ["rider", "hero"]).map((entry) => entry.label)).toEqual([
      "primitive-0:sphere-1:rider",
      "actor-0:mesh-0:hero:Body:geometry-0",
      "actor-0:mesh-1:hero:Head:geometry-1"
    ]);
    expect(selectOutlineTargetItems(SCENE, [])).toEqual([]);
    expect(selectOutlineTargetItems(SCENE, ["nobody"])).toEqual([]);
  });

  it("the mask pass draws only target items, then one blended ink draw", () => {
    const device = new MockRenderDevice();
    device.beginFrame(32, 16);
    const record = new OutlineTargetPass(device).execute({
      items: SCENE,
      targets: ["hero", "rider"],
      viewProjectionMatrix: IDENTITY,
      width: 32,
      height: 16,
      color: [27, 34, 54, 255],
      radius: 2,
      opacity: 1,
      output: null
    });
    device.endFrame();
    // The caster-variant depth program labels each draw `<item label>:<instance batch>`.
    const labels = device.drawCommands.map((command) => command.label);
    expect(labels).toEqual([
      "primitive-0:sphere-1:rider:0",
      "actor-0:mesh-0:hero:Body:geometry-0:0",
      "actor-0:mesh-1:hero:Head:geometry-1:0",
      "gu47-outline-targets-ink"
    ]);
    expect(record).toMatchObject({ inked: true, occlusion: "none", radius: 2, targets: ["hero", "rider"] });
    expect(record.maskItems).toEqual(labels.slice(0, 3).map((label) => label!.replace(/:0$/, "")));
    expect(lastOutlineTargetRecord()).toBe(record);
    const ink = device.drawCommands.at(-1)!;
    expect(ink.renderState).toMatchObject({ blend: true, depthTest: false, depthWrite: false });
    const color = ink.uniforms!.get("u_outlineColor") as readonly number[];
    expect(color.map((v) => Math.round(v * 255))).toEqual([27, 34, 54, 255]);
    expect(ink.uniforms!.get("u_outlineParams")).toEqual([2, 2e-4, 0, 0]);
    expect(ink.uniforms!.get("u_outlineTexel")).toEqual([1 / 32, 1 / 16]);
  });

  it("no matching item: no mask and no ink draw", () => {
    const device = new MockRenderDevice();
    device.beginFrame(8, 8);
    const record = new OutlineTargetPass(device).execute({ items: SCENE, targets: ["nobody"], viewProjectionMatrix: IDENTITY, width: 8, height: 8, output: null });
    device.endFrame();
    expect(device.drawCommands).toHaveLength(0);
    expect(record).toMatchObject({ inked: false, maskItems: [] });
  });

  it("binds hidden ink on the existing draw only when scene depth is available", () => {
    const device = new MockRenderDevice();
    const pass = new OutlineTargetPass(device);
    const target = device.createRenderTarget({ width: 8, height: 8, depth: "texture" });
    const inputs = {
      items: SCENE, targets: ["rider"], viewProjectionMatrix: IDENTITY, width: 8, height: 8,
      hiddenInkColor: [0, 255, 0, 128] as const, opacity: 0.5, output: null
    };
    device.beginFrame(8, 8);
    expect(pass.execute({ ...inputs, sceneDepth: target.depthTexture }).occlusion).toBe("scene-depth");
    const ink = device.drawCommands.at(-1)!;
    expect(ink.uniforms!.get("u_outlineHiddenColor")).toEqual([0, 1, 0, 64 / 255]);
    expect(pass.execute(inputs).occlusion).toBe("none");
    expect(device.drawCommands.at(-1)!.uniforms!.get("u_outlineHiddenColor")).toEqual([0, 1, 0, 0]);
    const secondInk = device.drawCommands.at(-1)!;
    expect(secondInk.vertexBuffer).toBe(ink.vertexBuffer);
    expect(secondInk.shader).toBe(ink.shader);
    expect(secondInk.vertexFormat).toBe(ink.vertexFormat);
    device.endFrame();
  });

  it("the ink program carries its marker, samples the mask and the scene depth, and loops at most 6 px plus 2 px of glow", () => {
    expect(OUTLINE_TARGET_MASK_LABEL).toBe("a3d.gu47.outlineTargetMask");
    for (const source of [OUTLINE_TARGET_SHADER_SOURCES.vertex, OUTLINE_TARGET_SHADER_SOURCES.fragment]) {
      expect(source.startsWith("#version 300 es")).toBe(true);
      expect(source).toContain(OUTLINE_TARGET_SHADER_MARKER);
    }
    const fragment = OUTLINE_TARGET_SHADER_SOURCES.fragment;
    expect(fragment).toContain("uniform sampler2D u_outlineMask;");
    expect(fragment).toContain("uniform sampler2D u_outlineScene;");
    expect(fragment).toContain("step <= 8;");
    expect(fragment).toContain("const vec2 OUTLINE_DIRS[8] = vec2[8](vec2(1.0, 0.0), vec2(-1.0, 0.0)");
  });
});

/** A `w` x `h` coverage frame with the rectangle [x0, x1) x [y0, y1) set. */
function rect(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) out[y * w + x] = 1;
  return out;
}

/** Fraction of the rectangle's outer perimeter pixels that carry ink. */
function perimeterInked(ink: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number): number {
  let total = 0;
  let inked = 0;
  for (let x = x0; x < x1; x += 1) for (const y of [y0 - 1, y1]) { total += 1; inked += ink[y * w + x]!; }
  for (let y = y0; y < y1; y += 1) for (const x of [x0 - 1, x1]) { total += 1; inked += ink[y * w + x]!; }
  return inked / total;
}

describe("GU47 E-E outline targets: ink ring (CPU mirror of the shader)", () => {
  it("inks the whole silhouette perimeter, never inside the target or far from it", () => {
    const w = 40, h = 30;
    const covered = rect(w, h, 10, 8, 22, 20);
    const ink = outlineTargetInkMask(covered, w, h, 1);
    expect(perimeterInked(ink, w, 10, 8, 22, 20)).toBe(1);
    for (let i = 0; i < covered.length; i += 1) if (covered[i]) expect(ink[i]).toBe(0);
    // The top rows (sky) are 5+ px away from the target: no ink there at radius 1.
    expect(ink.slice(0, 3 * w).every((v) => v === 0)).toBe(true);
    const ring3 = outlineTargetInkMask(covered, w, h, 3);
    expect(ring3[(8 - 3) * w + 15]).toBe(1);
    expect(ring3[(8 - 4) * w + 15]).toBe(0);
  });

  it("an empty mask inks nothing and the radius clamps to 1..6", () => {
    expect(outlineTargetInkMask(new Uint8Array(64), 8, 8, 3).every((v) => v === 0)).toBe(true);
    const covered = rect(30, 30, 14, 14, 15, 15);
    const wide = outlineTargetInkMask(covered, 30, 30, 40);
    expect(wide[14 * 30 + 14 + 6]).toBe(1);
    expect(wide[14 * 30 + 14 + 7]).toBe(0);
  });

  it("with scene depth, target pixels behind other geometry are not covered", () => {
    const w = 20, h = 1;
    const mask = new Float32Array(w).fill(1);
    for (let x = 5; x < 15; x += 1) mask[x] = 0.5;
    const scene = new Float32Array(w).fill(0.5);
    for (let x = 10; x < 20; x += 1) scene[x] = 0.3; // an occluder in front of the right half
    expect(Array.from(outlineTargetCoverage(mask))).toEqual(Array.from({ length: w }, (_, x) => (x >= 5 && x < 15 ? 1 : 0)));
    expect(Array.from(outlineTargetCoverage(mask, scene))).toEqual(Array.from({ length: w }, (_, x) => (x >= 5 && x < 10 ? 1 : 0)));
  });
});

describe("R187-694 visible and occluded style channels", () => {
  it("preserves targeted style fields and model aliases without changing the luma outline", () => {
    const style = outlineStyleOf({ glow: 0.25, pulseFrequency: 2, pattern: "dots",
      hiddenWidth: 3, hiddenPattern: "stripes", hiddenPulseFrequency: 0, hiddenGlow: 0 });
    const authored = { kind: "effect", effect: "outline", ...style, targets: ["hero"] } as const;
    expect(outlineTargetsField(authored, [{ kind: "model", name: "hero", asset: { id: "hero-asset" } }]))
      .toEqual({ ...style, targets: ["hero", "hero-asset"] });
    expect(outlineTargetsField({ kind: "effect", effect: "outline", ...style })).toEqual({});
    expect(() => outlineStyleOf({ pattern: "invalid" as never })).toThrow(/pattern/);
  });

  it("matches independent visible and occluded rectangles while the actor crosses a screen", () => {
    const w = 64, h = 32;
    for (let frame = 0; frame < 30; frame++) {
      const left = 8 + frame, right = left + 12;
      const mask = new Float32Array(w * h).fill(1);
      const scene = new Float32Array(w * h).fill(1);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (x >= left && x < right && y >= 8 && y < 24) mask[y * w + x] = 0.6;
        if (x >= 32 || x < 4) scene[y * w + x] = 0.2;
      }
      const visible = outlineTargetCoverage(mask, scene);
      const all = outlineTargetCoverage(mask);
      const hidden = all.map((value, i) => value - visible[i]!);
      const a = outlineTargetInkMask(visible, w, h, 2);
      const b = outlineTargetInkMask(hidden, w, h, 3);
      const actual = a.map((value, i) => value || (!all[i] && b[i] ? 2 : 0));
      const expected = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const inside = x >= left && x < right && y >= 8 && y < 24;
        const ring = (lo: number, hi: number, r: number) => lo < hi && x >= lo - r && x < hi + r && y >= 8 - r && y < 24 + r;
        if (ring(left, Math.min(32, right), 2) && !(inside && x < 32)) expected[y * w + x] = 1;
        else if (ring(Math.max(left, 32), right, 3) && !inside) expected[y * w + x] = 2;
      }
      // At a one-pixel-wide sliver, the eight search rays can miss a corner
      // between diagonals. Check the one-pixel bound in both directions.
      for (const [source, reference] of [[actual, expected], [expected, actual]] as const) {
        for (let i = 0; i < source.length; i++) {
          if (!source[i] || source[i] === reference[i]) continue;
          const adjacent = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
          expect(adjacent.some(offset => reference[i + offset] === source[i])).toBe(true);
        }
      }
      expect(actual.every((value, i) => i % w >= 4 || !value)).toBe(true);
    }
  });

  it("uses the pose clock and independent halo, pulse and pattern controls on the selected draw", () => {
    const device = new MockRenderDevice();
    const pass = new OutlineTargetPass(device);
    const target = device.createRenderTarget({ width: 32, height: 16, depth: "texture" });
    const inputs = {
      items: SCENE, targets: ["hero"], viewProjectionMatrix: IDENTITY, width: 32, height: 16,
      sceneDepth: target.depthTexture, radius: 2, glow: 0.4, pulseFrequency: 2, pattern: "dots" as const,
      hiddenWidth: 6, hiddenInkColor: [0, 255, 0, 255] as const,
      hiddenGlow: 0.8, hiddenPulseFrequency: 1, hiddenPattern: "stripes" as const, output: null
    };
    device.beginFrame(32, 16);
    const record = pass.execute({ ...inputs, timeSeconds: 0.25 });
    expect(record.maskItems).toEqual([SCENE[4]!.label, SCENE[5]!.label]);
    const ink = device.drawCommands.at(-1)!.uniforms!;
    expect(ink.get("u_outlineVisibleStyle")).toEqual([2, 0.4, 0.5, 2]);
    expect(ink.get("u_outlineHiddenStyle")).toEqual([6, 0.8, 0.75, 1]);
    expect(ink.get("u_outlineParams")).toEqual([8, 2e-4, 1, 0]);
    pass.execute({ ...inputs, timeSeconds: 0.5 });
    expect(device.drawCommands.at(-1)!.uniforms!.get("u_outlineVisibleStyle")).toEqual([2, 0.4, 1, 2]);
    expect(device.drawCommands.at(-1)!.uniforms!.get("u_outlineHiddenStyle")).toEqual([6, 0.8, 0.5, 1]);
    expect(() => pass.execute({ ...inputs, glow: NaN })).toThrow(/finite/);
    expect(() => pass.execute({ ...inputs, pattern: "invalid" as never })).toThrow(/pattern/);
    device.endFrame();
    pass.dispose();
    target.dispose();
    device.dispose();
  });
});

describe("R187-694 posed selection mask submission", () => {
  it.each(["webgl2", "webgpu"])("binds the moving actor, excluding the occluder on %s", (kind) => {
    const device = new MockRenderDevice();
    Object.defineProperty(device, "kind", { value: kind });
    const pass = new OutlineTargetPass(device);
    const vertices = new VertexBuffer(VertexFormat.P3N3J4W4, 3);
    for (let i = 0; i < 3; i++) {
      vertices.setAttribute(i, "position", [i === 1 ? 0.25 : 0, i === 2 ? 0.25 : 0, 0]);
      vertices.setAttribute(i, "normal", [0, 0, 1]);
      vertices.setAttribute(i, "weights", [1, 0, 0, 0]);
    }
    const geometry = new Geometry(vertices);
    const material = new SkinnedLitMaterial();
    const target = device.createRenderTarget({ width: 32, height: 16, depth: "texture" });
    for (const offset of [-0.5, 0, 0.5]) {
      device.beginFrame(32, 16);
      const matrices = IDENTITY.slice();
      matrices[12] = offset;
      const actor = { geometry, material, label: "hero-0:Head", skinning: { jointCount: 1, matrices } };
      const record = pass.execute({
        items: [SCENE[1]!, actor], targets: ["hero"], viewProjectionMatrix: IDENTITY,
        width: 32, height: 16, sceneDepth: target.depthTexture, hiddenInkColor: [0, 255, 0, 255],
        hiddenWidth: 4, pattern: "dots", output: null
      });
      expect(record.maskItems).toEqual(["hero-0:Head"]);
      const mask = device.drawCommands.at(-2)!;
      expect(mask.uniforms!.get("u_jointMatrices")).toEqual(matrices);
      expect(device.drawCommands.at(-1)!.uniforms!.get("u_outlineHiddenStyle")).toEqual([4, 0, 1, 2]);
      device.endFrame();
    }
    pass.dispose();
    target.dispose();
    material.dispose();
    geometry.dispose();
    device.dispose();
  });
});

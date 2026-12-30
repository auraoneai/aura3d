import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { material, type AuraRuntimeNodeHandle, type AuraSceneNode } from "@aura3d/engine";
import { collectRuntimeNodeHandles } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { WIDE_ICE_LIGHT, dimmableIce, iceLightFor, mountOrbitalV64Layer } from "../../../apps/showcase-strange-orbit-port/src/v640-orbital";
import { createRace } from "../../../examples/strange-orbit-port/race";

type Custom = { readonly custom: { readonly glsl: { readonly fragment: string }; readonly wgsl: { readonly fragment: string }; readonly uniforms: Record<string, { readonly value: unknown }> } };
const ice = material.iceCrystal({ crackDepth: 0.48, frostAmount: 0.42 }), dim = dimmableIce(ice) as unknown as Custom;

describe("the ice rocks beside the start straight", () => {
  it("are dimmed in a wide frame and left alone on a phone", () => {
    expect([390 / 844, 0.99].map(iceLightFor)).toEqual([1, 1]);
    expect([1, 4 / 3, 16 / 9].map(iceLightFor)).toEqual([WIDE_ICE_LIGHT, WIDE_ICE_LIGHT, WIDE_ICE_LIGHT]);
  });

  it("change by one factor only, 1 until it is set, in both shader languages", () => {
    const old = ice as unknown as Custom;
    expect(dim.custom.uniforms.u_iceLight).toEqual({ type: "f32", value: 1 });
    expect(dim.custom.glsl.fragment.replace(" * u_iceLight", "")).toBe(old.custom.glsl.fragment);
    expect(dim.custom.wgsl.fragment.replace(" * aura.u_iceLight", "")).toBe(old.custom.wgsl.fragment);
    const odd = { custom: { glsl: { vertex: "", fragment: "x" }, wgsl: { vertex: "", fragment: "y" } } } as never;
    expect(dimmableIce(odd)).toBe(odd);
  });

  it("all three meshes get the light of the frame's shape, once per change", () => {
    // The engine's own handles: writing to the group round a rock, not to its mesh, throws.
    const handles = new Map<string, AuraRuntimeNodeHandle>(), writes: string[] = [];
    const layer = mountOrbitalV64Layer({ nodes: {
      get: (id: string) => handles.get(id),
      add: (node: { toJSON?(): AuraSceneNode } & AuraSceneNode) => {
        const raw = typeof node.toJSON === "function" ? node.toJSON() : node;
        for (const [id, handle] of collectRuntimeNodeHandles({ nodes: [raw] } as never)) {
          handles.set(id, handle);
          if (!id.includes("cryo-asteroid")) continue;
          const set = handle.setUniform!.bind(handle);
          handle.setUniform = (name, value) => { writes.push(`${id} ${name} ${String(value)}`); return set(name, value); };
        }
        return handles.get((raw as { runtime?: { id: string } }).runtime?.id ?? "");
      }
    } } as never), race = createRace();
    const seen = (aspect: number): string[] => { writes.length = 0; layer.update(race, 1 / 60, aspect); layer.update(race, 1 / 60, aspect); return [...writes]; };
    const all = (light: number): string[] => [0, 1, 2].map((i) => `orbit-v64-cryo-asteroid-${i}-mesh u_iceLight ${light}`);
    expect(seen(390 / 844)).toEqual([]);
    expect(seen(16 / 9)).toEqual(all(WIDE_ICE_LIGHT));
    expect(seen(390 / 844)).toEqual(all(1));
    layer.dispose();
  });

  it.skipIf(["glslangValidator", "naga"].some((tool) => spawnSync(tool, ["--version"]).status !== 0))("compile as GLSL and as WGSL", () => {
    const built = createCustomShaderMaterial(dim.custom as never, "so-ice"), dir = mkdtempSync(join(tmpdir(), "so-ice-"));
    try {
      writeFileSync(join(dir, "ice.frag"), built.sources.glsl.fragment);
      writeFileSync(join(dir, "ice.wgsl"), injectPortableBindings(built.sources.wgsl!.fragment, globalShaderSource(built.shaderKey)!.portableBindings ?? []));
      for (const [tool, file] of [["glslangValidator", "ice.frag"], ["naga", "ice.wgsl"]] as const) { const { status, stdout, stderr } = spawnSync(tool, [join(dir, file)], { encoding: "utf8" }); expect(status, stdout + stderr).toBe(0); }
    } finally { built.dispose(); rmSync(dir, { recursive: true, force: true }); }
  });
});

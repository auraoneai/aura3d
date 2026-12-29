import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuraApp, geometry, scene } from "@aura3d/engine";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { globalShaderSource } from "../../../packages/rendering/src/index";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { buildFurniture, buildPosts, buildProps } from "../../../examples/drift-and-deliver-port/city";
import { POSTS_ID, POST_THIN, postGeometry, postMaterial, postWidth } from "../../../examples/drift-and-deliver-port/look";
import { FADE, createOccluderFader } from "../../../examples/drift-and-deliver-port/occluderFade";
import { buildBlocks } from "../../../examples/drift-and-deliver-port/world";
import { drive, scanDrive } from "./driveFilm";

describe("Gridlock Courier posts beside the camera (WCAG 2.3.1)", () => {
  it("near black far posts flashed in the turn 22 s in; light and thinned near the camera they do not", async () => {
    const turn = drive(24.5).slice(20 * 60);
    expect((await scanDrive(turn, { props: "old" })).streaks.violations.length).toBeGreaterThan(0);
    const now = (await scanDrive(turn)).streaks;
    expect(now.violations).toEqual([]);
    expect(now.area).toBeLessThan(0.18);
  }, 180_000);

  it("posts are whole where the courier drives and gone at the lens, the same in both shader languages", () => {
    expect([postWidth(POST_THIN.gone), postWidth(POST_THIN.full), postWidth(30)]).toEqual([0, 1, 1]);
    const spec = postMaterial(0.6) as unknown as { customMaterial?: AuraCustomMaterialSpec; custom?: AuraCustomMaterialSpec }, authored = spec.customMaterial ?? spec.custom ?? (spec as unknown as AuraCustomMaterialSpec);
    for (const code of [authored.glsl!.vertex, authored.wgsl!.vertex]) expect(code).toContain(`smoothstep(${POST_THIN.gone.toFixed(1)}, ${POST_THIN.full.toFixed(1)}`);
    const tools = ["glslangValidator", "naga"].every((tool) => spawnSync(tool, ["--version"]).status === 0);
    if (!tools) return;
    const compiled = createCustomShaderMaterial(authored, "posts"), dir = mkdtempSync(join(tmpdir(), "posts-"));
    try {
      const pair = globalShaderSource(compiled.shaderKey)!, wgsl = compiled.sources.wgsl!, bind = (code: string) => injectPortableBindings(code, pair.portableBindings ?? []);
      for (const [name, code] of Object.entries({ "a.vert": pair.vertex, "a.frag": pair.fragment, "v.wgsl": bind(wgsl.vertex), "f.wgsl": bind(wgsl.fragment) })) {
        writeFileSync(join(dir, name), code);
        const r = spawnSync(name.endsWith("wgsl") ? "naga" : "glslangValidator", [join(dir, name)], { encoding: "utf8" });
        expect(r.status, r.stdout + r.stderr).toBe(0);
      }
    } finally {
      compiled.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("splits the posts from the other furniture without losing any, each vertex knowing its post", () => {
    const f = buildFurniture(buildBlocks()), all = buildProps(f), posts = buildPosts(f), rest = buildProps(f, { posts: true });
    expect(posts.indices.length + rest.indices.length).toBe(all.indices.length);
    const places = new Set([...f.lamps, ...f.signals].map((p) => `${Math.fround(p.x)},${Math.fround(p.z)}`));
    for (let i = 0; i < posts.positions.length / 3; i++) {
      const x = posts.uvs[i * 2]!, z = posts.uvs[i * 2 + 1]!;
      expect(Math.hypot(posts.positions[i * 3]! - x, posts.positions[i * 3 + 2]! - z)).toBeLessThan(2.1);
      if (i % 97 === 0) expect(places.has(`${Math.fround(x)},${Math.fround(z)}`)).toBe(true);
    }
  });

  it("never mounts an empty furniture mesh, which is all that is left where every tree is a model", () => {
    const f = buildFurniture(buildBlocks());
    expect(buildProps(f, { posts: true, pedestrians: true, tree: () => true }).indices).toHaveLength(0);
    const look = readFileSync("examples/drift-and-deliver-port/look.ts", "utf8");
    expect(look).toMatch(/if \(props\.indices\.length\) b\.add\(geometry\.custom\(geo\(props, "props"\)/);
    expect(look).toMatch(/if \(posts\.indices\.length\) b\.add\(geometry\.custom\(postGeometry\(posts\)/);
  });

  it("the posts mount in a scene with their own attribute", () => {
    const m = buildPosts(buildFurniture(buildBlocks()), { lamp: (x) => x > -400, signal: (x) => x > -400 }), app = createAuraApp(undefined, { scene: scene().add(geometry.custom(postGeometry(m), { name: POSTS_ID, material: postMaterial(0.6) }).runtime({ id: POSTS_ID })), autoStart: false });
    try { expect(app.nodes.has(POSTS_ID)).toBe(true); expect(() => app.nodes.get(POSTS_ID)?.setUniform?.("u_winGlow", 1.2)).not.toThrow(); } finally { app.dispose?.(); }
  });

  it("the modelled lamps near the start fade at the lens too, wherever the courier is", () => {
    const at = (x: number) => ({ position: [x, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: 1 });
    const fader = createOccluderFader([{ opaqueIds: ["mast"], ghostIds: ["g0", "g1"], transforms: [at(0), at(9)], volumes: [[{ x: 0, z: 0, r: 0.25, yMin: 0, yMax: 4.6 }], [{ x: 9, z: 0, r: 0.25, yMin: 0, yMax: 4.6 }]] }]);
    for (let i = 0; i < 20; i++) fader.update(1 / 60, [FADE.nearEyeMetres, 3.4, 0], [2, 1, 30], () => undefined);
    expect(fader.faded()).toEqual([[0]]);
  });
});

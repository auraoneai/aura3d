/**
 * Row 41 (owner directive: no sorted fallbacks). Every frame feature and
 * material class listed as "still sorted" in the first pass must take the
 * weighted path through createAuraApp: fog, environment background and image
 * lighting, clipping, depth of field, textured,
 * skinned, instanced, vertex-coloured and emissive-mapped materials, and a
 * group above 1024 triangles. Transmission is proven at renderer level in
 * tests/unit/rendering/native-render-order-phases.test.ts (the mock device has
 * no mipmapped render targets, which the app transmission capture allocates).
 * MSAA and TAA reach the renderer only through the PostGraph v2 chain, which the
 * mock device cannot host; they are proven at renderer level in
 * native-weighted-renderer-integration.test.ts (4x and TAA frames) and
 * native-render-bundle-root-integration.test.ts (WebGPU 4x with depth resolve).
 * Mock-device evidence (command streams); pixels are the formats-verify oit-* cases.
 */
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  camera, clipping, createAuraApp, defineAuraAssets, effects, environments, geometry, instances, lights, material, model, primitives, scene, texture
} from "../../../packages/engine/src/public/index";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";

class FakeCanvas {
  width = 64; height = 48; clientWidth = 64; clientHeight = 48;
  style: Record<string, string> = {}; dataset: Record<string, string> = {}; parentElement = null;
  getBoundingClientRect() { return { width: 64, height: 48, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext() { return null; }
  addEventListener() {}
  removeEventListener() {}
}

function mockDevices() {
  vi.stubGlobal("HTMLCanvasElement", FakeCanvas);
  vi.stubGlobal("window", { innerWidth: 64, innerHeight: 48, location: { href: "https://site.test/", search: "" }, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("location", { origin: "https://site.test", href: "https://site.test/" });
  vi.stubGlobal("crypto", webcrypto);
  // The glTF loader decodes the fixture's embedded PNG; Node has no image decoder.
  vi.stubGlobal("createImageBitmap", async () => ({ width: 16, height: 16, close() {} }));
  const renderers: Renderer[] = [];
  const create = Renderer.create.bind(Renderer);
  vi.spyOn(Renderer, "create").mockImplementation(async (options) => {
    const renderer = await create({ ...options, backend: "mock", requiredFeatures: [] });
    const device = renderer.device as MockRenderDevice & { drawTransmissionCapture?(command: unknown): void };
    // The mock records the transmission capture copy as an ordinary draw (as tests/unit/rendering/native-render-order-phases does).
    device.drawTransmissionCapture = (command) => device.draw(command as never);
    Object.defineProperty(device, "kind", { value: "webgl2" });
    Object.defineProperty(device, "info", { value: { ...device.info,
      capabilities: [...(device.info.capabilities ?? []), "hdr-render-targets", "float-blending"] } });
    const render = renderer.render.bind(renderer);
    vi.spyOn(renderer, "render").mockImplementation((input: any, cam?: any) => {
      const source = input?.source ?? input;
      lastPost.push(source?.postprocess);
      return render(input, cam);
    });
    renderers.push(renderer);
    return renderer;
  });
  return renderers;
}

const glass = (color: string, extra: Record<string, unknown> = {}) => material.pbr({ color, opacity: 0.5, roughness: 0.4, ...extra } as never);
const checker = () => {
  const data = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) data.set(((i % 4) + (i >> 2)) % 2 ? [240, 40, 40, 160] : [40, 40, 240, 160], i * 4);
  return texture.data({ width: 4, height: 4, data, colorSpace: "srgb" });
};
const base = () => scene().transparencyMode("weighted")
  .add(lights.sun({ elevationDeg: 45, azimuthDeg: 30, intensity: 2 }))
  .add(primitives.plane({ name: "ground", size: [8, 1, 8], material: material.pbr({ color: "#808080" }) }))
  .camera(camera.perspective({ position: [0, 2, 5], target: [0, 1, 0] }));

const skinnedFixture = readFileSync(new URL("../../../fixtures/formats/gltf/skinned-blend.gltf", import.meta.url));

const CASES: Record<string, () => ReturnType<typeof scene>> = {
  lit: () => base().add(primitives.box({ name: "a", position: [0, 1, 0], material: glass("#ff3030") })).add(primitives.box({ name: "b", position: [0.4, 1, 0.3], material: glass("#3050ff") })),
  fog: () => base().add(effects.fog({ density: 0.08, color: "#9fb7d9" })).add(primitives.box({ name: "a", position: [0, 1, 0], material: glass("#ff3030") })),
  "env-background": () => base().add(environments.studio({ background: true } as never)).add(primitives.box({ name: "a", position: [0, 1, 0], material: glass("#ff3030") })),
  textured: () => base().add(primitives.box({ name: "tex", position: [0, 1, 0], material: material.pbr({ texture: checker(), opacity: 0.6 } as never) })),
  "emissive-map": () => base().add(primitives.box({ name: "glow", position: [0, 1, 0], material: material.pbr({ color: "#202020", opacity: 0.5, emissive: "#ffffff", emissiveMap: checker() } as never) })),
  instanced: () => base().add(instances.box({ name: "crates", size: [0.5, 0.5, 0.5], transforms: [{ position: [0, 1, 0] }, { position: [0.3, 1.1, 0.2] }, { position: [-0.3, 0.9, -0.2] }],
    colors: ["#ff4040", "#40ff40", "#4040ff"], material: glass("#ffffff") })),
  "vertex-colors": () => base().add(geometry.custom({ positions: [[-1, 0.5, 0], [1, 0.5, 0], [0, 2, 0]], normals: [[0, 0, 1], [0, 0, 1], [0, 0, 1]],
    colors: ["#ff0000", "#00ff00", "#0000ff"] } as never, { name: "tri", material: glass("#ffffff", { vertexColors: "on" }) } as never)),
  clipping: () => base().clipping(clipping.global({ planes: [[1, 0, 0, 0.2]] } as never)).add(primitives.box({ name: "a", position: [0, 1, 0], material: glass("#ff3030") })),
  dof: () => base().add(effects.depthOfField({ focusDistance: 5, aperture: 0.05 } as never)).add(primitives.box({ name: "a", position: [0, 1, 0], material: glass("#ff3030") })),
  "custom-shader": () => base().add(primitives.box({ name: "custom", position: [0, 1, 0], material: material.custom({
    glsl: { fragment: "uniform vec3 tint;\nout vec4 outColor;\nvoid main() { outColor = vec4(tint, 0.5); }" },
    uniforms: { tint: { type: "vec3", value: [1, 0.4, 0.1] } }, transparent: true, depthWrite: false
  } as never) })),
  "large-group": () => base().add(primitives.sphere({ name: "dense", position: [0, 1, 0], material: glass("#ff3030"), params: { widthSegments: 64, heightSegments: 48 } } as never)),
  skinned: () => {
    const assets = defineAuraAssets({ quad: { type: "model", format: "gltf", url: "/aura-assets/skinned-blend.gltf",
      hash: `sha256-${createHash("sha256").update(skinnedFixture).digest("hex")}`, metadata: { sourcePath: "public/aura-assets/skinned-blend.gltf" } } as never });
    return base().add(model(assets.quad, { name: "skinned-glass" }));
  }
};

/** Uniforms the weighted draws must bind, proving the feature is shaded in the weighted program (not stripped). */
const EXPECT_UNIFORMS: Record<string, readonly string[]> = {
  fog: ["u_fogColor", "u_fogDensity"],
  "env-background": ["u_envSpecular", "u_envSH"],
  textured: ["u_baseColorMap"],
  "emissive-map": ["u_emissiveMap"],
  "vertex-colors": ["u_vertexColorMode"],
  clipping: ["u_a3dClipPlanes"],
  skinned: ["u_boneTexture", "u_baseColorMap"],
  lit: ["u_shadowMapTexture"],
  "custom-shader": ["u_a3dTransparencyWeightScale"]
};
const lastPost: unknown[] = [];

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); lastPost.length = 0; });

describe("weighted transparency is taken for every frame feature and material class", () => {
  it.each(Object.keys(CASES))("%s", async (id) => {
    const renderers = mockDevices();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(Uint8Array.from(skinnedFixture).buffer as ArrayBuffer, { headers: { "content-type": "model/gltf+json" } })));
    // The mock device has no WebGL2 host for PostGraph v2, so the app post chain is
    // routed through the legacy chain (A3D_QR_POST off). The weighted eligibility and
    // execution code is the same for both chains; TAA/MSAA/DoF post options are
    // still lowered by the compiler and reach the renderer.
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, { scene: CASES[id]!(), autoStart: false, resize: false,
      qualityRebuild: { flags: { A3D_QR_POST: false } } } as never);
    try {
      await app.ready();
      let report: unknown;
      for (let i = 0; i < 16; i++) {
        app.step(1 / 60);
        report = renderers.at(-1)?.transparencyDiagnostics;
        if ((report as { mode?: string } | null)?.mode === "weighted") break;
      }
      const errors = app.diagnostics().errors;
      expect(errors, JSON.stringify(errors)).toEqual([]);
      expect(report, JSON.stringify(report)).toEqual({ mode: "weighted" });
      expect(app.diagnostics().transparency).toEqual({ requested: "weighted", mode: "weighted" });
      const device = renderers.at(-1)!.device as MockRenderDevice;
      device.drawCommands.length = 0;
      app.step(1 / 60);
      expect(device.drawCommands.some((command) => command.label === "weighted-transparency-composite")).toBe(true);
      const weighted = device.drawCommands.filter((command) => command.uniforms?.has?.("u_a3dOpaqueDepth"));
      expect(weighted.length).toBeGreaterThanOrEqual(2);
      const uniforms = new Set(weighted.flatMap((command) => [...command.uniforms!.keys()]));
      for (const name of EXPECT_UNIFORMS[id] ?? []) expect(uniforms.has(name), `${id}: weighted draws bind ${name} (${[...uniforms].join(",")})`).toBe(true);
      if (id === "dof") expect((lastPost.at(-1) as { depthOfField?: unknown } | undefined)?.depthOfField).toBeDefined();
    } finally { app.dispose(); }
  });
});

/**
 * AUDIT row 24: alpha-tested and alpha-hashed shadow casters cut their coverage out of the shadow/depth pass instead of
 * casting as opaque. Each case asserts on the mock-device depth draw: an alpha variant was selected and the cutoff,
 * base-color map, instance alpha or hash inputs were bound. GLSL variants compile with glslangValidator and the derived
 * custom-caster WGSL validates with naga when the tools are installed.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { DepthPass, depthAlphaVariantForItem } from "../../../packages/rendering/src/DepthPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Material } from "../../../packages/rendering/src/Material";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { MockRenderDevice, type DrawCommand } from "../../../packages/rendering/src/RenderDevice";
import { ShadowPass } from "../../../packages/rendering/src/ShadowPass";
import { ShadowMap } from "../../../packages/rendering/src/ShadowMap";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { TexturedUnlitMaterial } from "../../../packages/rendering/src/TexturedUnlitMaterial";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { globalShaderSource } from "../../../packages/rendering/src/ShaderLibraryCore";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { shadowCasterVariantId, type ShadowCasterVariantKey } from "../../../packages/rendering/src/contracts/shadows";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { createLeanCoreShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import {
  PRD02_DEPTH_SHADER_NAME, prd02DepthVariantDefines, prd02DepthVariantForVertexFormat, prd02DepthWgsl,
  registerPrd02DepthShader, resolvePrd02ShadowCasterVariant
} from "../../../packages/rendering/src/shadows/Prd02DepthShaderLibrary";
import { wrapGlslFragment, wrapWgslFragment } from "../../../packages/rendering/src/shadows/CustomAlphaDepth";
import { DirectionalLight } from "@aura3d/scene";

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const shifted = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, 0, 1];
const glslang = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0;
const naga = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;

/** Physical-lighting defaults (A3D_QR_CORE generated programs) and flag-off legacy programs. */
const FLAG_SETS = {
  generated: { A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_LIGHTING: true },
  legacy: {}
} as const;

function device(kind: "webgl2" | "webgpu", flags: Readonly<Record<string, boolean>>): MockRenderDevice {
  const mock = new MockRenderDevice();
  Object.defineProperty(mock, "kind", { value: kind });
  (mock as MockRenderDevice & { drawChecked: (command: DrawCommand) => void }).drawChecked = mock.draw.bind(mock);
  setRendererQrFlags(createTrustedQrFlags(flags), mock);
  return mock;
}

const texture = (): Texture => new Texture({ width: 2, height: 2, data: new Uint8Array([255, 255, 255, 255, 255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 255]) });

function texturedPbr(options: { readonly cutoff?: number; readonly blend?: boolean } = {}): TexturedPBRMaterial {
  const material = new TexturedPBRMaterial({ baseColorTexture: texture(), ...(options.blend ? { renderState: { blend: true, depthWrite: false } } : {}) } as never);
  if (options.cutoff !== undefined) material.setParameter("u_alphaCutoff", options.cutoff);
  return material;
}

/** Draws one caster through the shadow-side depth pass with the PRD-02 variant resolver; returns the depth draw. */
function depthDraw(kind: "webgl2" | "webgpu", flags: Readonly<Record<string, boolean>>, item: Parameters<typeof resolvePrd02ShadowCasterVariant>[0]): DrawCommand {
  const mock = device(kind, flags);
  mock.beginFrame(8, 8);
  try {
    new DepthPass({ checkedSubmission: true, clippingPass: "shadow", casters: [item],
      variantResolver: (caster) => resolvePrd02ShadowCasterVariant(caster, createTrustedQrFlags(flags), {} as never) })
      .execute({ device: mock, width: 8, height: 8 });
    expect(mock.drawCommands).toHaveLength(1);
    return mock.drawCommands[0]!;
  } finally { mock.endFrame(); mock.dispose(); }
}

afterEach(() => vi.restoreAllMocks());

describe("alpha-tested and alpha-hashed shadow casters", () => {
  for (const [route, flags] of Object.entries(FLAG_SETS)) for (const kind of ["webgl2", "webgpu"] as const) {
    describe(`${route} programs on ${kind}`, () => {
      it("cuts a textured PBR alpha-tested caster out by its base-color map", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const geometry = Geometry.litPlane({ textured: true });
        const material = texturedPbr({ cutoff: 0.5 });
        try {
          const draw = depthDraw(kind, flags, { geometry, material, label: `fence-${route}-${kind}` });
          expect(draw.uniforms?.get("u_alphaCutoff")).toBe(0.5);
          expect((draw.uniforms?.get("u_baseColorTexture") as TextureBinding).texture).toBe((material.getParameter("u_baseColorTexture") as TextureBinding).texture);
          expect(draw.uniforms?.has("u_baseColorTextureScale")).toBe(true);
          expect(warn.mock.calls.some((call) => /DEPTH_ALPHA_MASK_DEGRADED/.test(String(call[0])))).toBe(false);
        } finally { material.dispose(); geometry.dispose(); }
      });

      it("hashes a blended textured caster that asks to cast (castShadow: true)", () => {
        const geometry = Geometry.litPlane({ textured: true });
        const material = texturedPbr({ blend: true });
        try {
          const draw = depthDraw(kind, flags, { geometry, material, castShadow: true, label: `glass-${route}-${kind}` });
          expect(draw.uniforms?.get("u_alphaCutoff")).toBe(0);
          expect(draw.uniforms?.has("u_a3dClipModel")).toBe(true); // world position for the hash
          expect((draw.uniforms?.get("u_baseColorTexture") as TextureBinding).texture).not.toBeNull();
        } finally { material.dispose(); geometry.dispose(); }
      });

      it("hashes per instance with the instance color alpha of a blended instanced caster", () => {
        const geometry = Geometry.litPlane({ textured: true });
        const material = new UnlitMaterial({ renderState: { blend: true, depthWrite: false } } as never);
        const colors = new Float32Array([1, 1, 1, 0.3, 1, 1, 1, 0.8]);
        try {
          const draw = depthDraw(kind, flags, { geometry, material, castShadow: true, label: `cards-${route}-${kind}`,
            instanceTransforms: new Float32Array([...identity, ...shifted]), instanceColors: colors });
          expect(draw.uniforms?.get("u_depthInstanceColors")).toEqual(colors);
          expect(draw.instanceCount).toBe(2);
        } finally { material.dispose(); geometry.dispose(); }
      });

      it("cuts a textured-unlit sprite card (alpha-tested) out by its map", () => {
        const geometry = Geometry.litPlane({ textured: true });
        const material = new TexturedUnlitMaterial({ texture: texture() });
        material.setParameter("u_alphaCutoff", 0.5);
        try {
          const draw = depthDraw(kind, flags, { geometry, material, label: `card-${route}-${kind}` });
          expect(draw.uniforms?.get("u_alphaCutoff")).toBe(0.5);
          expect((draw.uniforms?.get("u_baseColorTexture") as TextureBinding).texture).not.toBeNull();
        } finally { material.dispose(); geometry.dispose(); }
      });
    });
  }

  it("a library program outside the legacy set casts through a depth program derived from its forward pair", () => {
    const library = createLeanCoreShaderLibrary();
    library.register({ name: "test/foreign-legacy-program", marker: "@aura3d-shader:test-foreign",
      vertex: "#version 300 es\n// @aura3d-shader:test-foreign\nlayout(location = 0) in vec3 a_position;\nuniform mat4 u_modelViewProjection;\nvoid main() { gl_Position = u_modelViewProjection * vec4(a_position, 1.0); }\n",
      fragment: "#version 300 es\n// @aura3d-shader:test-foreign\nprecision highp float;\nuniform vec4 u_baseColor;\nout vec4 outColor;\nvoid main() { outColor = u_baseColor * vec4(1.0, 1.0, 1.0, step(0.5, fract(gl_FragCoord.x * 0.25))); }\n" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const geometry = Geometry.triangle();
    const material = new Material({ name: "foreign", shaderKey: "test/foreign-legacy-program", parameters: { u_alphaCutoff: 0.5, u_baseColor: [1, 1, 1, 1] } });
    const mock = device("webgl2", {});
    try {
      mock.beginFrame(8, 8);
      new DepthPass({ checkedSubmission: true, shaderLibrary: library, casters: [{ geometry, material, label: "foreign" }] }).execute({ device: mock, width: 8, height: 8 });
      const draw = mock.drawCommands[0]!;
      expect(draw.shader!.label).toMatch(/test\/foreign-legacy-program\/alpha-depth/);
      expect(draw.uniforms?.get("u_a3dDepthAlphaCutoff")).toBe(0.5);
      expect(warn.mock.calls.some((call) => /DEPTH_ALPHA_MASK_DEGRADED/.test(String(call[0])))).toBe(false);
      mock.endFrame();
    } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it("the flag-off ShadowPass draws blended casters that ask to cast instead of skipping them", () => {
    const geometry = Geometry.litPlane({ textured: true });
    const material = new PBRMaterial({ baseColor: [1, 1, 1, 0.5], renderState: { blend: true, depthWrite: false } } as never);
    const skipped = new PBRMaterial({ baseColor: [1, 1, 1, 0.5], renderState: { blend: true, depthWrite: false } } as never);
    const mock = device("webgl2", {});
    const light = new DirectionalLight("sun");
    light.castsShadow = true;
    try {
      const pass = new ShadowPass({ light, shadowMap: new ShadowMap({ size: 8 }), viewProjectionMatrix: identity,
        casters: [{ geometry, material, castShadow: true }, { geometry, material: skipped }] });
      const result = pass.execute({ device: mock, width: 8, height: 8 });
      expect(result).toMatchObject({ rendered: true, casterCount: 1, skippedTransparentCasters: 1 });
      const draw = mock.drawCommands.find((command) => command.uniforms?.has("u_alphaCutoff"));
      expect(draw?.uniforms?.get("u_a3dClipModel")).toBeDefined();
      pass.dispose();
    } finally { material.dispose(); skipped.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it("opaque casters keep their variant keys and ids", () => {
    const geometry = Geometry.litPlane({ textured: true });
    const opaque = new TexturedPBRMaterial({ baseColorTexture: texture() } as never);
    const plain = new UnlitMaterial();
    const mock = device("webgpu", FLAG_SETS.generated);
    try {
      for (const material of [opaque, plain]) {
        const key = resolvePrd02ShadowCasterVariant({ geometry, material }, createTrustedQrFlags(FLAG_SETS.generated), {} as never);
        expect(key.alphaTest || key.alphaHash).toBe(false);
        expect(depthAlphaVariantForItem({ geometry, material }, key, mock)).toBe(key);
        expect(shadowCasterVariantId(key)).toBe(shadowCasterVariantId({ ...key }));
      }
    } finally { opaque.dispose(); plain.dispose(); geometry.dispose(); mock.dispose(); }
  });
});

describe("custom shader casters", () => {
  const spec = (fragment: string, extra: Record<string, unknown> = {}) => ({
    glsl: { vertex: "void main() { gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }", fragment },
    castShadow: true,
    ...extra
  });

  it("draw an alpha-tested custom caster with a derived depth program that runs the forward fragment", () => {
    const material = createCustomShaderMaterial(spec("out vec4 outColor; void main() { float a = step(0.5, fract(gl_FragCoord.x)); if (a < 0.5) discard; outColor = vec4(1.0, 1.0, 1.0, a); }") as never, "alpha-letters");
    const geometry = Geometry.triangle();
    const mock = device("webgl2", {});
    try {
      mock.beginFrame(8, 8);
      new DepthPass({ casters: [{ geometry, material, label: "sdf-letters" }] }).execute({ device: mock, width: 8, height: 8 });
      const draw = mock.drawCommands[0]!;
      expect(draw.uniforms?.get("u_a3dDepthAlphaCutoff")).toBe(0);
      expect(draw.uniforms?.get("u_a3dDepthAlphaHash")).toBe(0);
      expect(draw.shader?.label ?? "").toMatch(/alpha-depth/);
      mock.endFrame();
    } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it("hash a blended custom caster that casts (transparent: true, castShadow: true)", () => {
    const material = createCustomShaderMaterial(spec("out vec4 outColor; void main() { outColor = vec4(1.0, 1.0, 1.0, 0.5); }", { transparent: true }) as never, "alpha-glass");
    const geometry = Geometry.triangle();
    const mock = device("webgl2", {});
    try {
      mock.beginFrame(8, 8);
      new DepthPass({ clippingPass: "shadow", casters: [{ geometry, material, castShadow: true }] }).execute({ device: mock, width: 8, height: 8 });
      expect(mock.drawCommands[0]!.uniforms?.get("u_a3dDepthAlphaHash")).toBe(1);
      mock.endFrame();
    } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it("draws a blended custom caster without a depth program from its forward pair, whatever type its baseColor has", () => {
    // Depth of field draws blended surfaces into its lens depth; these games' labels and rims use a color3 baseColor.
    const material = createCustomShaderMaterial({
      glsl: { fragment: "uniform vec3 u_baseColor; uniform float u_alpha; out vec4 color; void main(){ color = vec4(u_baseColor, u_alpha); }" },
      wgsl: { fragment: "@fragment fn main() -> @location(0) vec4<f32> { return vec4<f32>(aura.u_baseColor, aura.u_alpha); }" },
      uniforms: { baseColor: { type: "color3", value: [1, 0.5, 0.25] }, alpha: { type: "f32", value: 0.8 } },
      transparent: true, depthWrite: false
    } as never);
    for (const kind of ["webgl2", "webgpu"] as const) {
      const draw = depthDraw(kind, FLAG_SETS.generated, { geometry: Geometry.litCube(1), material, label: "rim", castShadow: true });
      expect(draw.shader!.label).toContain("alpha-depth");
      expect(Array.from(draw.uniforms!.get("u_baseColor") as ArrayLike<number>)).toEqual([1, 0.5, 0.25]);
    }
    material.dispose();
  });

  it("keep the opaque custom depth program for opaque custom casters", () => {
    const material = createCustomShaderMaterial(spec("out vec4 outColor; void main() { outColor = vec4(1.0); }") as never, "opaque-custom");
    const geometry = Geometry.triangle();
    const mock = device("webgl2", {});
    try {
      mock.beginFrame(8, 8);
      new DepthPass({ casters: [{ geometry, material }] }).execute({ device: mock, width: 8, height: 8 });
      expect(mock.drawCommands[0]!.uniforms?.has("u_a3dDepthAlphaCutoff")).toBe(false);
      mock.endFrame();
    } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it("reads window depth and the hash texel from a position builtin inside the entry's input struct", () => {
    const wrapped = wrapWgslFragment("struct In { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };\n@fragment fn fs_main(input: In) -> @location(0) vec4<f32> { return vec4<f32>(input.uv, 0.0, 0.5); }") as string;
    expect(wrapped).toContain("a3dDepthAlphaHashTexel(input.position.xy)");
    expect(wrapped).toContain("vec4<f32>(vec3<f32>(input.position.z), 1.0)");
  });

  it("wrap GLSL and WGSL fragments and refuse unwrappable ones with a reason", () => {
    expect(wrapGlslFragment("out vec4 a; out vec4 b; void main() {}")).toMatchObject({ reason: expect.stringMatching(/none at layout\(location = 0\)/) });
    expect(wrapGlslFragment("out ivec4 c; void main() { c = ivec4(1); }")).toMatchObject({ reason: expect.stringMatching(/integer/) });
    const wrapped = wrapWgslFragment("@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> { return vec4<f32>(uv, 0.0, uv.x); }");
    expect(typeof wrapped).toBe("string");
    expect(wrapped as string).toContain("a3dAuthorFragmentMain(uv)");
    expect(wrapped as string).toContain("@builtin(position) a3dDepthFragCoord");
  });

  it.runIf(naga)("derived WGSL validates with naga", () => {
    const dir = mkdtempSync(join(tmpdir(), "a3d-alpha-wgsl-"));
    try {
      const body = wrapWgslFragment("@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> { return vec4<f32>(uv, 0.0, uv.x); }") as string;
      const file = join(dir, "f.wgsl");
      writeFileSync(file, `struct A { u_a3dDepthAlphaCutoff: f32, u_a3dDepthAlphaHash: f32, };\n@group(0) @binding(0) var<uniform> aura: A;\n${body}`);
      expect(() => execFileSync("naga", [file], { encoding: "utf8" })).not.toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.runIf(glslang)("derived GLSL compiles with glslangValidator", () => {
    const material = createCustomShaderMaterial(spec("out vec4 outColor; void main() { if (gl_FragCoord.x < 1.0) discard; outColor = vec4(1.0, 1.0, 1.0, 0.25); }") as never, "alpha-compile");
    const geometry = Geometry.triangle();
    const mock = device("webgl2", {});
    const dir = mkdtempSync(join(tmpdir(), "a3d-alpha-glsl-"));
    try {
      mock.beginFrame(8, 8);
      new DepthPass({ casters: [{ geometry, material }] }).execute({ device: mock, width: 8, height: 8 });
      const label = mock.drawCommands[0]!.shader!.label;
      const pair = globalShaderSource(label)!;
      writeFileSync(join(dir, "s.vert"), pair.vertex);
      writeFileSync(join(dir, "s.frag"), pair.fragment);
      expect(() => execFileSync("glslangValidator", ["-l", join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" })).not.toThrow();
      mock.endFrame();
    } finally { rmSync(dir, { recursive: true, force: true }); material.dispose(); geometry.dispose(); mock.dispose(); }
  });
});

describe("depth alpha variants used by the new paths compile", () => {
  it.runIf(glslang)("legacy map + vertex + instance alpha + hash permutations link", () => {
    const library = createLeanCoreShaderLibrary();
    registerPrd02DepthShader(library);
    const geometry = Geometry.litPlane({ textured: true });
    const dir = mkdtempSync(join(tmpdir(), "a3d-alpha-variants-"));
    try {
      for (const hash of [false, true]) for (const map of [undefined, 0] as const) for (const instance of [false, true]) {
        const key = prd02DepthVariantForVertexFormat({ skinning: 0, skinningTexture: false, morphTargets: false, instanced: instance, batched: false,
          alphaTest: !hash, alphaHash: hash, doubleSided: false,
          features: { ...(map !== undefined ? { "prd02.depthAlphaMap": map } : {}), ...(instance ? { "prd02.depthInstanceAlpha": true } : {}) } },
          geometry.vertexBuffer.format, "webgl2");
        const source = library.compileSource(PRD02_DEPTH_SHADER_NAME, { defines: prd02DepthVariantDefines(key) });
        const name = `${+hash}-${map ?? "n"}-${+instance}`;
        writeFileSync(join(dir, `${name}.vert`), source.vertex);
        writeFileSync(join(dir, `${name}.frag`), source.fragment);
        expect(() => execFileSync("glslangValidator", ["-l", join(dir, `${name}.vert`), join(dir, `${name}.frag`)], { encoding: "utf8" })).not.toThrow();
        expect(prd02DepthWgsl(key).webgpu.fragment).toContain(hash ? "a3dAlphaHash" : "u_alphaCutoff");
      }
    } finally { rmSync(dir, { recursive: true, force: true }); geometry.dispose(); }
  });
});

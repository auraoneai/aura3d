/**
 * Lane shadows-2 (item 4): the alpha cut-out shadow fallbacks that used to cast opaque with DEPTH_ALPHA_MASK_DEGRADED.
 * Each case asserts on the mock-device depth draw (program selection and uniform mapping) on WebGL2 and WebGPU; every
 * new GLSL variant compiles with glslangValidator and every new WGSL stage validates with naga (when installed).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { multiplyMat4, type Mat4 } from "@aura3d/scene";
import { DepthPass, depthAlphaNeedsRasterCamera, depthAlphaVariantForItem, depthInstanceColors, depthLightRay } from "../../../packages/rendering/src/DepthPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { MockRenderDevice, type DrawCommand, type PortableShaderBinding } from "../../../packages/rendering/src/RenderDevice";
import { ScreenSpaceLineMaterial } from "../../../packages/rendering/src/ScreenSpaceLineMaterial";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { createLeanCoreShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { IndexBuffer } from "../../../packages/rendering/src/IndexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { createSpriteQuadGeometry } from "../../../packages/rendering/src/SpriteGeometry";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import type { ShadowCasterVariantKey } from "../../../packages/rendering/src/contracts/shadows";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { createClippedScreenSpaceLineShader } from "../../../packages/rendering/src/forward/ScreenSpaceLineClipping";
import { createSpecializedLineDepthShader } from "../../../packages/rendering/src/shadows/SpecializedDepthShader";
import { logDepthParamsForProjection, wrapGlslFragment, wrapWgslFragment } from "../../../packages/rendering/src/shadows/CustomAlphaDepth";
import { expandPointQuads, pointQuadDepthSources, pointQuadVariantKey, skinPoints, type PointQuadDepthVariant } from "../../../packages/rendering/src/shadows/PointQuadDepth";
import {
  PRD02_DEPTH_SHADER_NAME, prd02DepthVariantDefines, prd02DepthVariantForVertexFormat, prd02DepthWgsl, registerPrd02DepthShader
} from "../../../packages/rendering/src/shadows/Prd02DepthShaderLibrary";
import { certifiedDefaultScreenLineSource } from "../../../packages/rendering/src/renderer/TrustedShaderLibrary";

const glslang = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0;
const naga = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;
const identity: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const view: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1];
const projection: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1.02, -1, 0, 0, -0.202, 0];
const lightViewProjection: Mat4 = [0.1, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, -0.1, 0, 0, 0, 0, 1];
const camera = { viewMatrix: view, projectionMatrix: projection, viewport: [640, 360] as const };
const GENERATED = { A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_LIGHTING: true, A3D_PARITY_LINES: true } as const;

function device(kind: "webgl2" | "webgpu", flags: Readonly<Record<string, boolean>> = {}): MockRenderDevice {
  const mock = new MockRenderDevice();
  Object.defineProperty(mock, "kind", { value: kind });
  (mock as MockRenderDevice & { drawChecked: (command: DrawCommand) => void }).drawChecked = mock.draw.bind(mock);
  setRendererQrFlags(createTrustedQrFlags(flags), mock);
  return mock;
}

function draw(mock: MockRenderDevice, casters: RenderItem[], options: Partial<ConstructorParameters<typeof DepthPass>[0]> = {}): DrawCommand[] {
  mock.beginFrame(8, 8);
  try {
    new DepthPass({ checkedSubmission: true, clippingPass: "shadow", viewProjectionMatrix: lightViewProjection, cameraPosition: [0, 0, 5], casters, ...options })
      .execute({ device: mock, width: 8, height: 8 });
    return [...mock.drawCommands];
  } finally { mock.endFrame(); }
}

function points(count: number, colors = false): Geometry {
  const format = colors
    ? new VertexFormat([{ semantic: "position", components: 3, offset: 0 }, { semantic: "color", components: 4, offset: 12 }], 28)
    : VertexFormat.P3;
  const buffer = new VertexBuffer(format, count);
  for (let i = 0; i < count; i += 1) {
    buffer.setAttribute(i, "position", [i * 0.25, 0, 0]);
    if (colors) buffer.setAttribute(i, "color", [1, 1, 1, i % 2 ? 0.2 : 1]);
  }
  return new Geometry(buffer, null, "points");
}

const rgba = (alpha: number): Texture => new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, alpha]) });

/** Substitute `/* @aura3d-bindings *\/` with a uniform block and texture bindings built from the portable bindings. */
function withBindings(source: string, bindings: readonly PortableShaderBinding[]): string {
  const wgslType: Record<string, string> = { float: "f32", vec2: "vec2<f32>", vec3: "vec3<f32>", vec4: "vec4<f32>", mat4: "mat4x4<f32>" };
  const fields = bindings.filter((binding) => wgslType[binding.kind]).map((binding) =>
    `  ${binding.name}: ${binding.arrayLength ? `array<${wgslType[binding.kind]}, ${binding.arrayLength}>` : wgslType[binding.kind]},`);
  let slot = 1;
  const textures = bindings.filter((binding) => binding.kind === "texture2d").map((binding) =>
    `@group(0) @binding(${slot++}) var ${binding.name}Sampler: sampler;\n@group(0) @binding(${slot++}) var ${binding.name}Texture: texture_2d<f32>;`);
  return source.replace("/* @aura3d-bindings */", `struct AuraUniforms {\n${fields.join("\n")}\n};\n@group(0) @binding(0) var<uniform> aura: AuraUniforms;\n${textures.join("\n")}`);
}

function validateWgsl(stages: { readonly vertex: string; readonly fragment: string }, bindings: readonly PortableShaderBinding[], name: string): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-alpha2-wgsl-"));
  try {
    for (const [stage, code] of Object.entries(stages)) {
      const file = join(dir, `${name}-${stage}.wgsl`);
      writeFileSync(file, withBindings(code, bindings));
      expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), `${name} ${stage}`).not.toThrow();
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function compileGlsl(vertex: string, fragment: string, name: string): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-alpha2-glsl-"));
  try {
    writeFileSync(join(dir, `${name}.vert`), vertex);
    writeFileSync(join(dir, `${name}.frag`), fragment);
    expect(() => execFileSync("glslangValidator", ["-l", join(dir, `${name}.vert`), join(dir, `${name}.frag`)], { encoding: "utf8", stdio: "pipe" }), name).not.toThrow();
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

afterEach(() => vi.restoreAllMocks());

describe("points cut their footprint out of depth and shadows", () => {
  for (const kind of ["webgl2", "webgpu"] as const) {
    it(`draws masked round points as camera-facing quads on ${kind}`, () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const geometry = points(3, true);
      const material = new UnlitMaterial({ alphaTest: 0.5, roundPoints: true, pointSize: 12, vertexColors: true });
      const mock = device(kind);
      try {
        const [command] = draw(mock, [{ geometry, material, castShadow: true, label: "dust", clippingRasterCamera: camera }]);
        expect(command!.label).toBe("dust:point-quads");
        expect(command!.topology).toBe("triangles");
        expect(command!.vertexCount).toBe(18);
        expect(command!.shader!.label).toBe(`prd02/point-quad-depth:${pointQuadVariantKey({ round: true, map: false, transformed: false, mask: false,
          vertexAlpha: true, attenuated: false, uncapped: false, hash: false, logarithmic: false })}`);
        expect(command!.uniforms!.get("u_alphaCutoff")).toBe(0.5);
        expect(command!.uniforms!.get("u_a3dPointRaster")).toEqual([12, 640, 360, 0.12]);
        expect(Array.from(command!.uniforms!.get("u_a3dDepthViewProjection") as ArrayLike<number>)).toEqual(lightViewProjection);
        expect(command!.renderState?.cullMode).toBe("none");
        expect(warn.mock.calls.some((call) => /DEPTH_ALPHA_MASK_DEGRADED|WEBGPU_POINT_DEPTH_SKIPPED/.test(String(call[0])))).toBe(false);
      } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
    });

    it(`cuts generated point maps and billboard masks, attenuated, on ${kind}`, () => {
      const geometry = points(2);
      const material = new UnlitMaterial({ alphaTest: 0.4, sizeAttenuation: true, map: new TextureBinding({ name: "u_pointMap", texture: rgba(90) }) });
      material.setParameter("u_billboardMask", new TextureBinding({ name: "u_billboardMask", texture: rgba(255) }));
      material.setParameter("u_billboardMaskScale", [2, 2]);
      const mock = device(kind, GENERATED);
      try {
        const [command] = draw(mock, [{ geometry, material, castShadow: true, clippingRasterCamera: camera }]);
        expect(command!.shader!.label).toMatch(/point-quad-depth:/);
        expect((command!.uniforms!.get("u_pointMap") as TextureBinding).texture).toBe((material.getParameter("u_pointMap") as TextureBinding).texture);
        expect(command!.uniforms!.get("u_billboardMaskScale")).toEqual([2, 2]);
      } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
    });
  }

  it("draws clipped masked points on WebGPU through the retained-point quads (no WEBGPU_POINT_DEPTH_SKIPPED)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const geometry = points(4);
    const material = new UnlitMaterial({ alphaTest: 0.5, roundPoints: true });
    const mock = device("webgpu");
    try {
      const commands = draw(mock, [{ geometry, material, castShadow: true, clippingRasterCamera: camera,
        globalClipping: { planes: [[-1, 0, 0, 0.3]], clipShadows: true } }]);
      expect(commands).toHaveLength(1);
      expect(commands[0]!.vertexCount).toBe(12); // two of four points survive x <= 0.3
      expect(warn.mock.calls.some((call) => /WEBGPU_POINT_DEPTH_SKIPPED/.test(String(call[0])))).toBe(false);
    } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it("instanced points draw one quad set per instance with the instance alpha; skinned points skin on the CPU", () => {
    const geometry = points(2);
    const material = new UnlitMaterial({ alphaTest: 0.5 });
    const mock = device("webgl2");
    try {
      const shifted = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 3, 0, 1];
      const commands = draw(mock, [{ geometry, material, castShadow: true, clippingRasterCamera: camera,
        instanceTransforms: new Float32Array([...identity, ...shifted]), instanceColors: [1, 1, 1, 1, 1, 1, 1, 0.25] }]);
      expect(commands.map((command) => command.label)).toEqual(["point-caster:point-quads#0", "point-caster:point-quads#1"]);
      expect(commands[1]!.uniforms!.get("u_baseColor")).toEqual([1, 1, 1, 0.25]);
      expect(Array.from(commands[1]!.uniforms!.get("u_modelMatrix") as ArrayLike<number>).slice(12, 15)).toEqual([0, 3, 0]);
      const skinned = skinPoints(geometry, { start: 0, count: 2 }, { jointCount: 1, matrices: new Float32Array(shifted) });
      try {
        // No weights: positions stay unskinned (the forward rule for an all-zero weight vector).
        expect(skinned.vertexBuffer.getDecodedAttribute(1, "position")).toEqual([0.25, 0, 0]);
      } finally { skinned.dispose(); }
    } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it("reads engine index-quad points (u_pointQuad) back as points and cuts them like any point caster", () => {
    const vertices = new VertexBuffer(VertexFormat.P3, 8);
    for (let i = 0; i < 8; i += 1) vertices.setAttribute(i, "position", [i < 4 ? 0 : 1, 0, 0]);
    const geometry = new Geometry(vertices, new IndexBuffer([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7], 8));
    const material = new UnlitMaterial({ alphaTest: 0.5, roundPoints: true, pointSize: 300 });
    material.setParameter("u_pointQuad", 1);
    const mock = device("webgl2", GENERATED);
    try {
      const [command] = draw(mock, [{ geometry, material, clippingRasterCamera: camera }]);
      expect(command!.label).toBe("point-caster:point-quads");
      expect(command!.vertexCount).toBe(12);
    } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it("expands six corners per point with gl_PointCoord-style corners and carries vertex colour", () => {
    const geometry = points(2, true);
    const quads = expandPointQuads(geometry, { start: 0, count: 2 }, true);
    try {
      expect(quads.vertexBuffer.vertexCount).toBe(12);
      expect(quads.vertexBuffer.getDecodedAttribute(6, "position")).toEqual([0.25, 0, 0]);
      expect(quads.vertexBuffer.getDecodedAttribute(1, "custom:a_pointCorner")).toEqual([0, 1]);
      expect(quads.vertexBuffer.getDecodedAttribute(7, "color")[3]).toBeCloseTo(0.2, 5);
    } finally { quads.dispose(); geometry.dispose(); }
  });

  it("the Renderer records the raster camera only for masked specialized casters", () => {
    const geometry = points(1);
    const masked = new UnlitMaterial({ alphaTest: 0.5 });
    const opaque = new UnlitMaterial();
    const sprite = new UnlitMaterial({ spriteMode: true, alphaTest: 0.5 });
    const flags = createTrustedQrFlags(GENERATED);
    try {
      expect(depthAlphaNeedsRasterCamera({ geometry, material: masked, castShadow: true }, flags)).toBe(true);
      expect(depthAlphaNeedsRasterCamera({ geometry, material: opaque, castShadow: true }, flags)).toBe(false);
      expect(depthAlphaNeedsRasterCamera({ geometry, material: masked, castShadow: false }, flags)).toBe(false);
      expect(depthAlphaNeedsRasterCamera({ geometry: Geometry.triangle(), material: sprite }, flags)).toBe(true);
      // Legacy sprites draw their model-space quad in forward too.
      expect(depthAlphaNeedsRasterCamera({ geometry: Geometry.triangle(), material: sprite }, createTrustedQrFlags({}))).toBe(false);
    } finally { masked.dispose(); opaque.dispose(); sprite.dispose(); geometry.dispose(); }
  });

  it.runIf(glslang)("every point-quad GLSL variant links", () => {
    for (let bits = 0; bits < 1 << 9; bits += 37) {
      const variant = variantFromBits(bits);
      const sources = pointQuadDepthSources(variant);
      compileGlsl(sources.vertex, sources.fragment, `points-${pointQuadVariantKey(variant)}`);
    }
  });

  it.runIf(naga)("every point-quad WGSL variant validates", () => {
    for (let bits = 0; bits < 1 << 9; bits += 37) {
      const sources = pointQuadDepthSources(variantFromBits(bits));
      validateWgsl(sources.webgpu, sources.portableBindings, `points-${bits}`);
    }
  });
});

function variantFromBits(bits: number): PointQuadDepthVariant {
  const bit = (index: number) => (bits & (1 << index)) !== 0;
  return { round: bit(0), map: bit(1), transformed: bit(1) && bit(2), mask: bit(3), vertexAlpha: bit(4), attenuated: bit(5), uncapped: bit(6), hash: bit(7), logarithmic: bit(8) };
}

describe("sprites and lines", () => {
  for (const kind of ["webgl2", "webgpu"] as const) {
    it(`re-expands a masked sprite from the raster camera and cuts its map on ${kind}`, () => {
      const geometry = createSpriteQuadGeometry();
      const material = new UnlitMaterial({ spriteMode: true, alphaTest: 0.5 });
      material.setParameter("u_baseColorTexture", new TextureBinding({ name: "u_baseColorMap", texture: rgba(40) }));
      material.setParameter("u_billboardMask", new TextureBinding({ name: "u_billboardMask", texture: rgba(255) }));
      const mock = device(kind, GENERATED);
      try {
        const [command] = draw(mock, [{ geometry, material, label: "flare", clippingRasterCamera: camera }]);
        expect(command!.vertexFormat!.hasAttribute("uv")).toBe(true);
        expect(command!.uniforms!.get("u_alphaCutoff")).toBe(0.5);
        expect(command!.uniforms!.has("u_alphaMapTexture")).toBe(true); // billboard mask bound under the alpha-map names
      } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
    });

    it(`hashes a blended casting screen-space line through the alpha line depth program on ${kind}`, () => {
      const geometry = Geometry.screenSpaceLineSegments([{ start: [-1, 0, 0], end: [1, 0, 0] }]);
      const material = new ScreenSpaceLineMaterial({ width: 6, color: [1, 1, 1, 0.5] });
      const mock = device(kind);
      try {
        const [command] = draw(mock, [{ geometry, material, castShadow: true, clippingRasterCamera: camera }], { shaderLibrary: createDefaultShaderLibrary() });
        expect(command!.shader!.label).toBe("aura3d/screen-space-line:clipped:depth:alpha");
        expect(command!.uniforms!.get("u_a3dDepthAlphaHash")).toBe(1);
        expect(command!.uniforms!.get("u_a3dDepthAlphaCutoff")).toBe(0);
      } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
    });
  }

  it("a masked line or point without the raster camera that expanded it is a contract error, never an opaque fallback", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const geometry = Geometry.screenSpaceLineSegments([{ start: [-1, 0, 0], end: [1, 0, 0] }]);
    const material = new ScreenSpaceLineMaterial({ width: 6, color: [1, 1, 1, 0.5] });
    const dots = points(2);
    const dotMaterial = new UnlitMaterial({ alphaTest: 0.5 });
    const mock = device("webgl2");
    try {
      expect(() => draw(mock, [{ geometry, material, castShadow: true, label: "wire" }], { shaderLibrary: createDefaultShaderLibrary() })).toThrow(/raster camera/);
      expect(() => draw(mock, [{ geometry: dots, material: dotMaterial, castShadow: true, clippingRasterCamera: { viewMatrix: view, projectionMatrix: projection } }])).toThrow(/viewport/);
      expect(warn.mock.calls.some((call) => /DEPTH_ALPHA_MASK_DEGRADED/.test(String(call[0])))).toBe(false);
    } finally { material.dispose(); geometry.dispose(); dotMaterial.dispose(); dots.dispose(); mock.dispose(); }
  });

  it("instanced generated sprites expand per instance with their own colour alpha", () => {
    const geometry = createSpriteQuadGeometry();
    const material = new UnlitMaterial({ spriteMode: true, alphaTest: 0.5 });
    const mock = device("webgpu", GENERATED);
    try {
      const commands = draw(mock, [{ geometry, material, clippingRasterCamera: camera,
        instanceTransforms: new Float32Array([...identity, ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, 0, 1]]), instanceColors: [1, 1, 1, 1, 1, 1, 1, 0.3] }]);
      expect(commands).toHaveLength(2);
      expect(commands[1]!.uniforms!.get("u_a3dPackedLoopColor")).toEqual([1, 1, 1, Math.fround(0.3)]);
    } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it.runIf(glslang)("the alpha line depth GLSL links (plain and logarithmic)", () => {
    const library = createDefaultShaderLibrary();
    for (const logarithmic of [false, true]) {
      const sources = createSpecializedLineDepthShader(createClippedScreenSpaceLineShader(certifiedDefaultScreenLineSource(library)!), { logarithmic, alpha: true });
      const compiled = { vertex: sources.vertex, fragment: sources.fragment };
      compileGlsl(compiled.vertex, compiled.fragment, `line-alpha-${logarithmic}`);
      expect(sources.webgpu!.fragment).toContain("a3dAlphaHash(clipWorld)");
    }
  });
});

describe("base-colour UV mapping, UV sets 2/3 and instance colour streams", () => {
  it("legacy textured PBR reproduces environment mapping and the linear transform", () => {
    const geometry = Geometry.litPlane({ textured: true });
    const material = new TexturedPBRMaterial({ baseColorTexture: rgba(30) } as never);
    material.setParameter("u_alphaCutoff", 0.5);
    const key: ShadowCasterVariantKey = { skinning: 0, skinningTexture: false, morphTargets: false, instanced: false, batched: false,
      alphaTest: true, alphaHash: false, doubleSided: false, features: {} };
    const mock = device("webgl2");
    try {
      material.setParameter("u_baseColorMapping", [1, 0, 0.3, 1]);
      expect(depthAlphaVariantForItem({ geometry, material }, key, mock).features["prd02.depthAlphaMapping"]).toBe(2);
      material.setParameter("u_baseColorMapping", [0, 0, 0, 0]);
      material.setParameter("u_baseColorLinear", [0.5, 0, 0, 0]);
      expect(depthAlphaVariantForItem({ geometry, material }, key, mock).features["prd02.depthAlphaMapping"]).toBe(1);
      material.setParameter("u_baseColorMapping", [1, 0, 0.3, 1]);
      const [command] = draw(mock, [{ geometry, material, label: "chrome-fence" }]);
      expect(command!.uniforms!.get("u_baseColorMapping")).toEqual([1, 0, 0.3, 1]);
      // The sun cascade's light ray: an orthographic pass travels along its depth axis (here world -z).
      const ray = Array.from(command!.uniforms!.get("u_a3dDepthLightRay") as ArrayLike<number>);
      expect(ray[3]).toBe(0);
      expect(ray[2]).toBeCloseTo(-1, 5);
      expect(command!.uniforms!.has("u_a3dClipModel")).toBe(true);
    } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it("derives the light ray: travel direction for orthographic passes, the light position for perspective ones", () => {
    const ortho = Array.from(depthLightRay(lightViewProjection));
    expect(ortho[3]).toBe(0);
    expect(ortho[2]).toBeCloseTo(-1, 5);
    const eye = Array.from(depthLightRay(multiplyMat4(projection, view)));
    expect(eye[3]).toBe(1);
    [0, 0, 5].forEach((value, index) => expect(eye[index]).toBeCloseTo(value, 4));
  });

  it("opaque and unmapped casters keep their variant keys unchanged (regression)", () => {
    const geometry = Geometry.litPlane({ textured: true });
    const material = new TexturedPBRMaterial({ baseColorTexture: rgba(30) } as never);
    material.setParameter("u_alphaCutoff", 0.5);
    const key: ShadowCasterVariantKey = { skinning: 0, skinningTexture: false, morphTargets: false, instanced: false, batched: false,
      alphaTest: true, alphaHash: false, doubleSided: false, features: {} };
    const mock = device("webgl2");
    try {
      const selected = depthAlphaVariantForItem({ geometry, material }, key, mock);
      expect(selected.features).toEqual({ "prd02.depthAlphaMap": 0 });
      const defines = prd02DepthVariantDefines(selected);
      expect([defines.A3D_DEPTH_ALPHA_MAPPING, defines.A3D_DEPTH_ALPHA_ENV, defines.A3D_DEPTH_WORLD]).toEqual([0, 0, 0]);
      const opaque = { ...key, alphaTest: false };
      expect(depthAlphaVariantForItem({ geometry, material }, opaque, mock)).toBe(opaque);
    } finally { material.dispose(); geometry.dispose(); mock.dispose(); }
  });

  it("reads a custom a_instanceColor stream as per-instance alpha", () => {
    const item = { geometry: Geometry.triangle(), material: new UnlitMaterial({ alphaTest: 0.5 }),
      instanceTransforms: new Float32Array([...identity, ...identity]),
      instanceAttributes: [{ shaderName: "a_instanceColor", components: 4 as const, data: [1, 1, 1, 0.2, 1, 1, 1, 1] }] };
    try {
      expect(Array.from(depthInstanceColors(item)!)).toEqual([1, 1, 1, Math.fround(0.2), 1, 1, 1, 1]);
      const mock = device("webgl2");
      try {
        const [command] = draw(mock, [item]);
        expect(Array.from(command!.uniforms!.get("u_depthInstanceColors") as ArrayLike<number>).slice(0, 8)).toEqual([1, 1, 1, Math.fround(0.2), 1, 1, 1, 1]);
      } finally { mock.dispose(); }
    } finally { item.material.dispose(); item.geometry.dispose(); }
  });

  it("accepts UV sets 2 and 3 and rejects a missing attribute", () => {
    const base: ShadowCasterVariantKey = { skinning: 0, skinningTexture: false, morphTargets: false, instanced: false, batched: false,
      alphaTest: true, alphaHash: false, doubleSided: false, features: {} };
    const format = new VertexFormat([{ semantic: "position", components: 3, offset: 0 }, { semantic: "uv2", components: 2, offset: 12 }, { semantic: "uv3", components: 2, offset: 20 }], 28);
    expect(() => prd02DepthVariantForVertexFormat({ ...base, features: { "prd02.depthAlphaMap": 2 } }, format)).not.toThrow();
    expect(() => prd02DepthVariantForVertexFormat({ ...base, features: { "prd02.depthAlphaMap": 3 } }, format)).not.toThrow();
    expect(() => prd02DepthVariantForVertexFormat({ ...base, features: { "prd02.depthAlphaMap": 1 } }, format)).toThrow(/uv1/);
    expect(prd02DepthWgsl({ ...base, features: { "prd02.depthAlphaMap": 3 } }).webgpu.vertex).toContain("@location(15) alphaUv: vec2<f32>");
  });

  const DEPTH_VARIANTS: readonly [string, ShadowCasterVariantKey][] = (() => {
    const k = (features: Record<string, string | number | boolean>, extra: Partial<ShadowCasterVariantKey> = {}): ShadowCasterVariantKey =>
      ({ skinning: 0, skinningTexture: false, morphTargets: false, instanced: false, batched: false, alphaTest: true, alphaHash: false, doubleSided: false, features, ...extra });
    return [
      ["linear-uv0", k({ "prd02.depthAlphaMap": 0, "prd02.depthAlphaMapping": 1 })],
      ["env-lit-uv1", k({ "prd02.depthAlphaMap": 1, "prd02.depthAlphaMapping": 2 })],
      ["env-unlit-uv2", k({ "prd02.depthAlphaMap": 2, "prd02.depthAlphaMapping": 3 })],
      ["env-lit-skinned-instanced", k({ "prd02.depthAlphaMap": 0, "prd02.depthAlphaMapping": 2 }, { skinning: 4, instanced: true })],
      ["uv3-hash", k({ "prd02.depthAlphaMap": 3 }, { alphaTest: false, alphaHash: true })],
      ["instance-alpha-dense", k({ "prd02.depthInstanceAlpha": true, "prd02.depthInstanceAttr": 1 }, { instanced: true })],
      ["instance-alpha-dense-8", k({ "prd02.depthInstanceAlpha": true, "prd02.depthInstanceAttr": 1 }, { instanced: true, skinning: 8 })],
      // Eight influences + an alpha map on UV stream 2 (sets 2 and 6, location 13) + dense attribute instancing: the
      // instance block moves to 10, 11, 12, 14 (colour 15) so every input fits 16 attributes.
      ["dense-8-uv2-alpha", k({ "prd02.depthAlphaMap": 2, "prd02.depthInstanceAlpha": true, "prd02.depthInstanceAttr": 1 }, { instanced: true, skinning: 8 })],
      ["dense-8-uv6-alpha", k({ "prd02.depthAlphaMap": 6, "prd02.depthInstanceAttr": 1 }, { instanced: true, skinning: 8 })],
      ["billboard-mask", k({ "prd02.depthAlphaMap": 0, "prd02.depthGreenMask": 0, "prd02.depthMaskSource": "billboard" })]
    ];
  })();

  it("keeps an eight-influence, attribute-instanced depth caster with a UV set 2 or 6 alpha map within 16 locations", () => {
    const library = createLeanCoreShaderLibrary();
    registerPrd02DepthShader(library);
    for (const name of ["dense-8-uv2-alpha", "dense-8-uv6-alpha"]) {
      const key = DEPTH_VARIANTS.find(([variant]) => variant === name)![1];
      const source = library.compileSource(PRD02_DEPTH_SHADER_NAME, { defines: prd02DepthVariantDefines(key) });
      const glLocations = [...source.vertex.matchAll(/layout\(location = (\d+)\) in \w+ (\w+);/g)]
        .filter((match) => !/#if/.test(match[0]))
        .map((match) => Number(match[1]));
      const wgsl = prd02DepthWgsl(key).webgpu.vertex;
      const inputs = wgsl.slice(wgsl.indexOf("@vertex fn vs_main("), wgsl.indexOf("-> DepthOutput"));
      const gpuLocations = [...inputs.matchAll(/@location\((\d+)\) (\w+): vec/g)].map((match) => Number(match[1]));
      expect(new Set(gpuLocations).size, name).toBe(gpuLocations.length);
      expect(Math.max(...gpuLocations), name).toBeLessThan(16);
      expect(wgsl).toContain("@location(13) alphaUv");
      expect(wgsl).toContain("@location(14) instance3: vec4<f32>");
      expect(glLocations.length).toBeGreaterThan(0);
      expect(prd02DepthVariantDefines(key).A3D_DEPTH_INSTANCE_HIGH).toBe(1);
    }
  });

  it.runIf(glslang)("every new prd02 depth GLSL variant links", () => {
    const library = createLeanCoreShaderLibrary();
    registerPrd02DepthShader(library);
    for (const [name, key] of DEPTH_VARIANTS) {
      const source = library.compileSource(PRD02_DEPTH_SHADER_NAME, { defines: prd02DepthVariantDefines(key) });
      compileGlsl(source.vertex, source.fragment, name);
    }
  });

  it.runIf(naga)("every new prd02 depth WGSL variant validates", () => {
    for (const [name, key] of DEPTH_VARIANTS) {
      const { webgpu, portableBindings } = prd02DepthWgsl(key);
      validateWgsl(webgpu, portableBindings, name);
    }
  });
});

describe("custom casters: logarithmic derived alpha depth", () => {
  it("recovers the perspective view distance from window depth", () => {
    const near = 0.1, far = 100, f = 1;
    const perspective: Mat4 = [f, 0, 0, 0, 0, f, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0, -2 * far * near / (far - near), 0];
    const [x, y, z, w] = logDepthParamsForProjection(perspective, false);
    for (const distance of [0.5, 3, 40]) {
      const clipZ = perspective[10] * -distance + perspective[14];
      const clipW = distance;
      const windowDepth = (clipZ / clipW + 1) / 2;
      expect(-(x + y * windowDepth) / (z + w * windowDepth)).toBeCloseTo(distance, 3);
    }
  });

  it("wraps GLSL and WGSL forward fragments into a log-depth alpha program", () => {
    const glsl = wrapGlslFragment("out vec4 color; void main() { color = vec4(1.0, 1.0, 1.0, 0.5); }", { logarithmic: true });
    expect(glsl as string).toContain("gl_FragDepth = a3dLogDepth;");
    const wgsl = wrapWgslFragment("@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> { return vec4<f32>(uv, 0.0, uv.x); }", { logarithmic: true });
    expect(wgsl as string).toContain("@builtin(frag_depth) depth: f32");
  });

  it.runIf(glslang)("the derived log GLSL fragment compiles", () => {
    const fragment = `#version 300 es\nprecision highp float;\n${wrapGlslFragment("out vec4 color; void main() { color = vec4(1.0, 1.0, 1.0, 0.5); }", { logarithmic: true }) as string}`;
    compileGlsl("#version 300 es\nlayout(location = 0) in vec3 p;\nvoid main() { gl_Position = vec4(p, 1.0); }\n", fragment.replace("#version 300 es\nprecision highp float;\nout vec4 color;", "#version 300 es\nprecision highp float;\nout vec4 color;"), "custom-log");
  });

  it.runIf(naga)("the derived log WGSL fragment validates", () => {
    const body = wrapWgslFragment("@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> { return vec4<f32>(uv, 0.0, uv.x); }", { logarithmic: true }) as string;
    const dir = mkdtempSync(join(tmpdir(), "a3d-alpha2-log-"));
    try {
      const file = join(dir, "f.wgsl");
      writeFileSync(file, `struct A { u_a3dDepthAlphaCutoff: f32, u_a3dDepthAlphaHash: f32, u_a3dLogDepthRange: vec2<f32>, u_a3dLogDepthParams: vec4<f32>, };\n@group(0) @binding(0) var<uniform> aura: A;\n${body}`);
      expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("custom casters: forward fragments that used to be unwrappable", () => {
  const VERT = "#version 300 es\nlayout(location = 0) in vec3 p;\nvoid main() { gl_Position = vec4(p, 1.0); }\n";
  const mrt = "#version 300 es\nprecision highp float;\nlayout(location = 1) out vec4 guide;\nlayout(location = 0) out vec4 color;\nvoid main() { color = vec4(1.0, 1.0, 1.0, 0.3); guide = vec4(0.0); }\n";
  const depthWrite = "#version 300 es\nprecision highp float;\nout vec4 color;\nfloat bias() { gl_FragDepth = gl_FragCoord.z + 0.01; return 1.0; }\nvoid main() { color = vec4(bias(), 1.0, 1.0, 0.5); }\n";
  const vec3Out = "#version 300 es\nprecision highp float;\nout vec3 color;\nvoid main() { color = vec3(1.0); }\n";

  it("wraps GLSL through output 0, keeps author depth writes, and gives non-vec4 outputs alpha 1", () => {
    for (const logarithmic of [false, true]) {
      const wrapped = wrapGlslFragment(mrt, { logarithmic }) as string;
      expect(wrapped).toContain("float a3dDepthAlpha = color.a;");
      const depth = wrapGlslFragment(depthWrite, { logarithmic }) as string;
      expect(depth).toContain("a3dAuthorFragDepth = gl_FragCoord.z;");
      expect(depth.indexOf("highp float a3dAuthorFragDepth;")).toBeLessThan(depth.indexOf("float bias()"));
      expect(wrapGlslFragment(vec3Out, { logarithmic }) as string).toContain("float a3dDepthAlpha = 1.0;");
    }
  });

  it.runIf(glslang)("the wrapped GLSL variants compile", () => {
    for (const logarithmic of [false, true]) for (const [name, source] of [["mrt", mrt], ["depth", depthWrite], ["vec3", vec3Out]] as const) {
      compileGlsl(VERT, wrapGlslFragment(source, { logarithmic }) as string, `wrap-${name}-${logarithmic}`);
    }
  });

  const structOut = `struct Out { @location(0) color: vec4<f32>, @location(1) guide: vec4<f32>, @builtin(frag_depth) depth: f32, };
@fragment fn fs_main(@location(0) uv: vec2<f32>, @builtin(position) frag: vec4<f32>) -> Out {
  var o: Out; o.color = vec4<f32>(uv, 0.0, uv.x); o.guide = vec4<f32>(0.0); o.depth = frag.z * 0.5; return o;
}`;
  const rawStage = `struct Mine { tint: vec4<f32>, };
@group(0) @binding(0) var<uniform> mine: Mine;
@fragment fn main_fs(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> { return mine.tint * vec4<f32>(1.0, 1.0, 1.0, uv.y); }`;

  it("wraps a WGSL output struct through its @location(0) member and keeps its frag_depth", () => {
    const wrapped = wrapWgslFragment(structOut) as string;
    expect(wrapped).toContain("let a3dDepthAlpha = a3dAuthorOut.color.a;");
    expect(wrapped).toContain("A3dAlphaLogDepthOutput(vec4<f32>(vec3<f32>(a3dAuthorOut.depth), 1.0), a3dAuthorOut.depth)");
  });

  it("wraps a raw WGSL stage by appending the depth uniforms to its own block", () => {
    const raw = { vertex: "", bindings: [{ name: "tint", kind: "vec4" as const }] };
    const wrapped = wrapWgslFragment(rawStage, { raw }) as string;
    expect(wrapped).toMatch(/struct Mine \{ tint: vec4<f32>,\s*u_a3dDepthAlphaCutoff: f32,\s*u_a3dDepthAlphaHash: f32,/);
    expect(wrapped).toContain("mine.u_a3dDepthAlphaCutoff");
    // A raw stage with no block of its own gets one declared from the material's numeric bindings.
    const bare = wrapWgslFragment("@fragment fn f() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }", { raw }) as string;
    expect(bare).toContain("struct A3dRawDepthUniforms {\n  tint: vec4<f32>,");
    // A raw passthrough block that is not a portable block leaves no slot.
    expect(wrapWgslFragment(rawStage, { raw: { vertex: "", bindings: [] } })).toMatchObject({ reason: expect.stringMatching(/non-portable uniform block/) });
  });

  it.runIf(naga)("the wrapped WGSL variants validate", () => {
    const dir = mkdtempSync(join(tmpdir(), "a3d-alpha2-wrap-"));
    try {
      const block = (log: boolean) => `struct A { u_a3dDepthAlphaCutoff: f32, u_a3dDepthAlphaHash: f32, ${log ? "u_a3dLogDepthRange: vec2<f32>, u_a3dLogDepthParams: vec4<f32>," : ""} };\n@group(0) @binding(0) var<uniform> aura: A;\n`;
      const raw = { vertex: "", bindings: [{ name: "tint", kind: "vec4" as const }] };
      for (const logarithmic of [false, true]) {
        const files = {
          struct: block(logarithmic) + (wrapWgslFragment(structOut, { logarithmic }) as string),
          raw: wrapWgslFragment(rawStage, { logarithmic, raw }) as string,
          bare: wrapWgslFragment("@fragment fn f() -> @location(0) vec3<f32> { return vec3<f32>(1.0); }", { logarithmic, raw }) as string
        };
        for (const [name, code] of Object.entries(files)) {
          const file = join(dir, `${name}-${logarithmic}.wgsl`);
          writeFileSync(file, code);
          expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), `${name} ${logarithmic}`).not.toThrow();
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

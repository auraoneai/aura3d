import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd03";
import "../../../packages/rendering/src/lanes/prd04";
import "../../../packages/rendering/src/lanes/prd06";
import { GLTFLoader, LoadContext, createGLTFRenderResources, type DecodedGLTFImage, type GLTFRenderResources } from "@aura3d/assets";
import { FBXLoader, parseFBX } from "../../../packages/assets/src/loaders/FBXLoader";
import { createRenderDevice } from "../../../packages/rendering/src";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass";
import { MockRenderDevice, type RenderDevice, type RenderShaderProgram, type ShaderSources } from "../../../packages/rendering/src/RenderDevice";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { VertexFormat, uvSetStream, vertexFormatHasUvSet } from "../../../packages/rendering/src/VertexFormat";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding, isTextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { SkinnedLitMaterial } from "../../../packages/rendering/src/SkinnedLitMaterial";
import { Geometry as GeometryClass, IndexBuffer, type Geometry, type Material } from "../../../packages/rendering/src";
import { GltfBuilder, addQuad, solidPng, WHITE } from "../../browser/parity-loading-gltf-fixtures";
import { createProofWebGPU } from "../rendering/webgpu-rtt-mock";
import { createGeneratedPbrProgram } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { createGeneratedUnlitProgram } from "../../../packages/rendering/src/webgpu/GeneratedUnlitProgram";

/**
 * Eight UV sets: TEXCOORD_n + 4 rides in the `.zw` half of the TEXCOORD_n stream, so the renderer binds
 * TEXCOORD_0..7 in the four vertex locations (2, 7, 13, 15) it always used. A glTF quad with six sets and an FBX
 * quad with eight put every texture on its own set; both backends generate, validate (glslangValidator / naga) and
 * draw programs that sample each texture from its declared set.
 */
const imageDecoder = async (): Promise<DecodedGLTFImage> => ({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([255, 255, 255, 255]) });
const FLAGS = ["A3D_QR_CORE", "A3D_QR_CORE_GENERATOR", "A3D_QR_MATERIALS"];

/** Set n of the quad is QUAD_UV scaled by n + 1 and offset by n / 10, so every set is distinguishable. */
const setUv = (n: number): number[] => [0, 1, 1, 1, 1, 0, 0, 0].map((v, i) => v * (n + 1) + (i % 2 ? 0 : n / 10));

/** Six sets; base colour, metallic-roughness, normal, occlusion, emissive and clearcoat each sample their own. */
function sixSetQuad(): Buffer {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder);
  for (let n = 0; n < 6; n += 1) attributes[`TEXCOORD_${n}`] = builder.accessor(new Float32Array(setUv(n)), "VEC2");
  builder.image(solidPng(WHITE), "image/png");
  return builder.build({
    extensionsUsed: ["KHR_materials_clearcoat"],
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Quad", mesh: 0 }],
    meshes: [{ name: "QuadMesh", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{
      name: "Textured",
      pbrMetallicRoughness: { baseColorTexture: { index: 0, texCoord: 0 }, metallicRoughnessTexture: { index: 0, texCoord: 1 } },
      normalTexture: { index: 0, texCoord: 2 },
      occlusionTexture: { index: 0, texCoord: 3 },
      emissiveFactor: [1, 1, 1],
      emissiveTexture: { index: 0, texCoord: 4 },
      extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatTexture: { index: 0, texCoord: 5 } } }
    }],
    textures: [{ source: 0 }]
  });
}

async function loadGltf(): Promise<{ resources: GLTFRenderResources; geometry: Geometry; material: Material }> {
  const document = sixSetQuad();
  const asset = await new GLTFLoader().load({ url: `data:model/gltf+json;base64,${document.toString("base64")}`, format: "gltf" }, new LoadContext());
  const resources = await createGLTFRenderResources(asset, { imageDecoder });
  return { resources, geometry: resources.geometryLibrary.get("QuadMesh")!, material: resources.materialLibrary.get("Textured")! };
}

const FBX_EIGHT = readFileSync(join(__dirname, "../../../fixtures/formats/fbx/uv-eight-sets.fbx"), "utf8");

async function loadFbx(): Promise<{ resources: GLTFRenderResources; geometry: Geometry; material: Material }> {
  const loader = new FBXLoader();
  const asset = await loader.load({ url: "data:application/octet-stream," + encodeURIComponent(FBX_EIGHT), type: "fbx" }, new LoadContext());
  const resources = await createGLTFRenderResources(asset, { imageDecoder });
  const geometry = [...resources.geometryLibrary.values()][0]!;
  const material = [...resources.materialLibrary.values()][0]!;
  return { resources, geometry, material };
}

/** Rows of set `n` read back from its packed stream. */
function readSet(geometry: Geometry, n: number): number[] {
  const { semantic, half } = uvSetStream(n);
  const buffer = geometry.getAttributeBuffer(semantic);
  return [0, 1, 2, 3].flatMap((index) => {
    const value = [...buffer.getAttribute(index, semantic)];
    return half === "xy" ? value.slice(0, 2) : value.slice(2, 4);
  });
}

class CaptureDevice extends MockRenderDevice {
  readonly sources: ShaderSources[] = [];
  override createShaderProgram(source: ShaderSources): RenderShaderProgram {
    this.sources.push(source);
    return super.createShaderProgram(source);
  }
}

function flagsOn(device: RenderDevice): void {
  setRendererQrFlags({ values: Object.fromEntries(FLAGS.map((name) => [name, true])), on: (name: string) => FLAGS.includes(name) } as never, device);
}

function tool(name: string): string | undefined {
  try { return execFileSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).trim() || undefined; } catch { return undefined; }
}

function glslValidate(source: ShaderSources): void {
  const glslang = tool("glslangValidator");
  if (!glslang) return;
  const dir = mkdtempSync(join(tmpdir(), "aura-uv8-glsl-"));
  try {
    for (const [stage, code] of [["vert", source.vertex], ["frag", source.fragment]] as const) {
      const file = join(dir, `s.${stage}`);
      writeFileSync(file, code);
      execFileSync(glslang, [file], { stdio: "pipe" });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function nagaValidate(modules: readonly string[]): void {
  const naga = tool("naga");
  if (!naga) return;
  const dir = mkdtempSync(join(tmpdir(), "aura-uv8-wgsl-"));
  try {
    modules.forEach((code, index) => {
      const file = join(dir, `m${index}.wgsl`);
      writeFileSync(file, code);
      execFileSync(naga, [file], { stdio: "pipe" });
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function drawWebGL2(geometry: Geometry, material: Material): ShaderSources {
  const device = new CaptureDevice();
  Object.defineProperty(device, "kind", { value: "webgl2" });
  flagsOn(device);
  try {
    device.beginFrame(8, 8);
    new ForwardPass({ items: [{ geometry, material }] }).execute({ device, width: 8, height: 8 });
    device.endFrame();
    expect(device.drawCommands).toHaveLength(1);
    // The draw binds each packed stream at its fixed location.
    const format = device.drawCommands[0]!.vertexFormat!;
    expect(format).toBe(geometry.vertexBuffer.format);
    return device.sources.find((source) => source.fragment.includes("u_emissiveMap"))!;
  } finally { device.dispose(); }
}

async function drawWebGPU(geometry: Geometry, material: Material): Promise<{ vertex: string; fragment: string; modules: string[] }> {
  const mock = createProofWebGPU();
  const native = mock.native as unknown as Record<string, unknown> & { queue: Record<string, unknown> };
  native.queue.writeTexture = () => undefined;
  native.createBindGroupLayout = (descriptor: unknown) => ({ descriptor });
  native.createPipelineLayout = (descriptor: unknown) => ({ descriptor });
  const device = await createRenderDevice({ backend: "webgpu", webgpu: mock.webgpu });
  flagsOn(device);
  try {
    const target = device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: "texture" } as never);
    device.setRenderTarget(target);
    device.beginFrame(8, 8);
    new ForwardPass({ items: [{ geometry, material }] }).execute({ device, width: 8, height: 8 });
    device.endFrame();
    expect(device.getDiagnostics().drawCalls).toBe(1);
    target.dispose();
    return { vertex: mock.modules.find((code) => code.includes("@vertex"))!, fragment: mock.modules.find((code) => code.includes("@fragment"))!, modules: [...mock.modules] };
  } finally { device.dispose(); }
}

describe("UV set packing in VertexFormat", () => {
  it("maps sets 0..7 onto four streams and reports a set only when its half is present", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((n) => uvSetStream(n))).toEqual([
      { semantic: "uv", half: "xy", components: 2 }, { semantic: "uv1", half: "xy", components: 2 },
      { semantic: "uv2", half: "xy", components: 2 }, { semantic: "uv3", half: "xy", components: 2 },
      { semantic: "uv", half: "zw", components: 4 }, { semantic: "uv1", half: "zw", components: 4 },
      { semantic: "uv2", half: "zw", components: 4 }, { semantic: "uv3", half: "zw", components: 4 }
    ]);
    expect(() => uvSetStream(8)).toThrow(RangeError);
    const format = new VertexFormat([
      { semantic: "position", components: 3, offset: 0 },
      { semantic: "uv", components: 4, offset: 12 },
      { semantic: "uv1", components: 2, offset: 28 }
    ]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((n) => vertexFormatHasUvSet(format, n))).toEqual([true, true, false, false, true, false, false, false]);
    // Eight sets still occupy only the four legacy locations.
    expect(format.attributes.map((attribute) => attribute.shaderLocation)).toEqual([0, 2, 7]);
  });
});

describe("glTF with six UV sets, each texture on its own set", () => {
  it("carries TEXCOORD_4 and TEXCOORD_5 in the .zw halves of uv and uv1 and keeps every material texCoord", async () => {
    const { resources, geometry, material } = await loadGltf();
    try {
      const format = geometry.vertexBuffer.format;
      expect(format.getAttribute("uv").components).toBe(4);
      expect(format.getAttribute("uv1").components).toBe(4);
      expect(format.getAttribute("uv2").components).toBe(2);
      expect(format.getAttribute("uv3").components).toBe(2);
      for (let n = 0; n < 6; n += 1) expect(readSet(geometry, n).map((v) => Math.round(v * 1e5) / 1e5), `set ${n}`).toEqual(setUv(n).map((v) => Math.round(v * 1e5) / 1e5));
      expect(material.getParameter("u_baseColorTextureTexCoord")).toBe(0);
      expect(material.getParameter("u_metallicRoughnessTextureTexCoord")).toBe(1);
      expect(material.getParameter("u_normalTextureTexCoord")).toBe(2);
      expect(material.getParameter("u_occlusionTextureTexCoord")).toBe(3);
      expect(material.getParameter("u_emissiveTextureTexCoord")).toBe(4);
      expect(material.getParameter("u_clearcoatTextureTexCoord")).toBe(5);
      expect(resources.materialFidelityDiagnostics.filter((d) => d.issue === "unsupported-texcoord-set")).toEqual([]);
    } finally { resources.dispose(); }
  });

  it("generates WebGL2 GLSL that unpacks v_uv4 and v_uv5 from vec4 streams and passes glslangValidator", async () => {
    const { resources, geometry, material } = await loadGltf();
    try {
      const source = drawWebGL2(geometry, material);
      expect(source.vertex).toMatch(/layout\(location = 2\) in vec4 a_uv;/);
      expect(source.vertex).toMatch(/layout\(location = 7\) in vec4 a_uv1;/);
      expect(source.vertex).toMatch(/layout\(location = 13\) in vec2 a_uv2;/);
      expect(source.vertex).toContain("v_uv4 = a_uv.zw;");
      expect(source.vertex).toContain("v_uv5 = a_uv1.zw;");
      expect(source.vertex).toContain("v_uv = a_uv.xy;");
      const sampleLine = (map: string) => source.fragment.split("\n").find((line) => line.includes(`texture(${map}`));
      expect(sampleLine("u_emissiveMap")).toContain("v_uv4");
      expect(source.fragment).toMatch(/v_uv5/);
      glslValidate(source);
    } finally { resources.dispose(); }
  });

  it("draws on WebGPU with WGSL that reads input.uv.zw and input.uv1.zw and validates with naga", async () => {
    const { resources, geometry, material } = await loadGltf();
    try {
      const { vertex, fragment, modules } = await drawWebGPU(geometry, material);
      expect(vertex).toMatch(/@location\(2\) uv: vec4f/);
      expect(vertex).toMatch(/@location\(7\) uv1: vec4f/);
      expect(vertex).toMatch(/@location\(13\) uv2: vec2f/);
      expect(fragment).toContain("input.uv.zw");
      expect(fragment).toContain("input.uv1.zw");
      expect(fragment).toContain("input.uv.xy");
      nagaValidate(modules);
    } finally { resources.dispose(); }
  });
});

describe("FBX with eight UV sets, each texture on its own set", () => {
  it("passes every layer through as TEXCOORD_n and keeps each texture's own set without a UV limit diagnostic", async () => {
    const result = await parseFBX(FBX_EIGHT);
    expect(result.diagnostics.map((d) => d.code)).not.toContain("FBX_MATERIAL_UV_SET_LIMIT");
    const primitive = (result.gltf.meshes as any[])[0].primitives[0];
    expect(Object.keys(primitive.attributes).filter((k) => k.startsWith("TEXCOORD_")).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((n) => `TEXCOORD_${n}`));
    const material = (result.gltf.materials as any[])[0];
    const sets = [material.normalTexture, material.emissiveTexture, material.occlusionTexture, material.pbrMetallicRoughness.metallicRoughnessTexture,
      material.extensions.KHR_materials_specular.specularColorTexture, material.extensions.KHR_materials_specular.specularTexture,
      material.pbrMetallicRoughness.baseColorTexture].map((info: any) => info.texCoord ?? 0);
    expect(sets).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("loads all eight sets into the packed streams and draws on both backends with validated shaders", async () => {
    const { resources, geometry, material } = await loadFbx();
    try {
      const format = geometry.vertexBuffer.format;
      expect(["uv", "uv1", "uv2", "uv3"].map((s) => format.getAttribute(s as "uv").components)).toEqual([4, 4, 4, 4]);
      expect(material.getParameter("u_baseColorTextureTexCoord")).toBe(7);
      expect(resources.materialFidelityDiagnostics.filter((d) => d.issue === "unsupported-texcoord-set")).toEqual([]);
      const glsl = drawWebGL2(geometry, material);
      expect(glsl.vertex).toContain("v_uv7 = a_uv3.zw;");
      expect(glsl.fragment.split("\n").find((line) => line.includes("texture(u_baseColorMap"))).toContain("v_uv7");
      glslValidate(glsl);
      // The WebGPU proof mock replays non-indexed draws only as a single triangle; draw the same vertices indexed.
      const vertexCount = geometry.vertexBuffer.vertexCount;
      const indexed = new GeometryClass(geometry.vertexBuffer, geometry.indexBuffer ?? new IndexBuffer(Array.from({ length: vertexCount }, (_, i) => i), vertexCount), geometry.topology, geometry.bounds);
      const wgsl = await drawWebGPU(indexed, material);
      expect(wgsl.vertex).toMatch(/@location\(15\) uv3: vec4f/);
      expect(wgsl.fragment).toContain("input.uv3.zw");
      nagaValidate(wgsl.modules);
    } finally { resources.dispose(); }
  });

  it("compacts a material whose sampled layer lies past TEXCOORD_7 into the bound sets", async () => {
    // Two more layers (uv8, uv9) and the diffuse map moved to uv9: a layer the renderer cannot bind directly.
    const layer = (i: number) => `  LayerElementUV: ${i} {\n   Version: 101\n   Name: "uv${i}"\n   MappingInformationType: "ByVertice"\n   ReferenceInformationType: "Direct"\n   UV: *8 { a: 0,0,1,0,0,1,1,1 }\n  }\n`;
    const shifted = FBX_EIGHT.replace("  LayerElementUV: 7 {", layer(8) + layer(9) + "  LayerElementUV: 7 {")
      .replace('"UVSet", "KString", "", "A", "uv7"', '"UVSet", "KString", "", "A", "uv9"');
    expect(shifted).toContain('"A", "uv9"');
    const result = await parseFBX(shifted);
    expect(result.diagnostics.map((d) => d.code)).not.toContain("FBX_MATERIAL_UV_SET_LIMIT");
    const material = (result.gltf.materials as any[])[0];
    const sets = [material.normalTexture, material.emissiveTexture, material.occlusionTexture, material.pbrMetallicRoughness.metallicRoughnessTexture,
      material.extensions.KHR_materials_specular.specularColorTexture, material.extensions.KHR_materials_specular.specularTexture,
      material.pbrMetallicRoughness.baseColorTexture].map((info: any) => info.texCoord ?? 0);
    // The seven sampled layers (1..6 and 9) move to TEXCOORD_0..6 in layer order.
    expect(sets).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const primitive = (result.gltf.meshes as any[])[0].primitives[0];
    expect(Object.keys(primitive.attributes).filter((k) => k.startsWith("TEXCOORD_"))).toHaveLength(10);
  });
});

describe("attribute budget", () => {
  const deformFlags = { values: { A3D_QR_ANIMATION: true, A3D_QR_MATERIALS: true }, on: (name: string) => name === "A3D_QR_ANIMATION" || name === "A3D_QR_MATERIALS" };
  const program = (uvSet: number) => generateProgramImpl(normalizeProgramFeatures({
    lighting: "lit", skinning: { influences: 8, palette: "texture" }, instancing: { color: true },
    maps: { baseColor: { uvSet, transform: false } }, features: { "prd06.deform": "skin8" }
  } as never), { flags: deformFlags } as never);
  const inputLocations = (vertex: string) => [...vertex.matchAll(/layout\(location = (\d+)\) in /g)].map((match) => Number(match[1]));

  it("draws eight-influence skinning with instancing and UV set 2 or 6 by reading the instance block from a data texture", () => {
    for (const set of [2, 6]) {
      const generated = program(set);
      expect(generated.defines.A3D_INSTANCE_TEXTURE).toBe(true);
      const locations = inputLocations(generated.vertex);
      expect(Math.max(...locations)).toBeLessThan(16);
      // No instance-rate input: joints1/weights1 keep 8/9 and UV stream 2 keeps 13.
      expect(generated.vertex).not.toMatch(/in vec4 a_instance(Matrix\d|Color);/);
      expect(generated.vertex).toContain("layout(location = 8) in vec4 a_joints1;");
      expect(generated.vertex).toContain(`layout(location = 13) in ${set === 6 ? "vec4" : "vec2"} a_uv2;`);
      expect(generated.vertex).toContain("uniform highp sampler2D u_a3dInstanceTexture;");
      expect(generated.vertex).toContain("texelFetch(u_a3dInstanceTexture");
      expect(generated.vertex).toContain("gl_InstanceID");
      expect(generated.vertex).toContain(set === 6 ? "v_uv6 = a_uv2.zw;" : "v_uv2 = a_uv2;");
      expect(generated.fragment.split("\n").find((line) => line.includes("texture(u_baseColorMap"))).toContain(`v_uv${set}`);
      glslValidate({ vertex: generated.vertex, fragment: generated.fragment } as ShaderSources);
    }
  });

  it("emits lit and unlit WGSL that loads the instance block by instance_index, with or without instance colours", () => {
    for (const lighting of ["lit", "unlit"] as const) for (const set of [2, 6]) for (const color of [true, false]) {
      const generated = generateProgramImpl(normalizeProgramFeatures({
        lighting, skinning: { influences: 8, palette: "texture" }, instancing: { color },
        maps: { baseColor: { uvSet: set, transform: false } },
        features: { "prd06.deform": "skin8", ...(lighting === "unlit" ? { "a3d.nativePrimitive": "triangles" } : {}) }
      } as never), { flags: deformFlags } as never);
      glslValidate({ vertex: generated.vertex, fragment: generated.fragment } as ShaderSources);
      const native = lighting === "unlit" ? createGeneratedUnlitProgram(generated.descriptor as never) : createGeneratedPbrProgram(generated.descriptor as never);
      const label = `${lighting} set ${set} colour ${color}`;
      expect(native.requiredInstanceLocations, label).toEqual([]);
      expect(native.vertex, label).toContain("@builtin(instance_index) instanceIndex: u32");
      expect(native.vertex, label).toContain("let instance3 = generatedInstanceTexel(instanceIndex, 3u);");
      expect(native.vertex.includes("let instanceColor = generatedInstanceTexel(instanceIndex, 4u);"), label).toBe(color);
      const resources = "deformationResources" in native ? native.deformationResources : native.resources;
      expect(resources.some((resource) => resource.uniform === "u_a3dInstanceTexture" && resource.textureBinding === 142), label).toBe(true);
      const inputs = native.vertex.slice(native.vertex.indexOf("fn vs_main("), native.vertex.indexOf("-> VertexOutput"));
      expect(Math.max(...[...inputs.matchAll(/@location\((\d+)\)/g)].map((match) => Number(match[1]))), label).toBeLessThan(16);
      nagaValidate([native.vertex, native.fragment]);
    }
  });

  it("fits sets 5 and 7 beside eight influences, instancing and instance colour within 16 attributes", () => {
    for (const set of [5, 7]) {
      const generated = program(set);
      expect(generated.defines.A3D_INSTANCE_TEXTURE).toBeUndefined();
      expect(generated.vertex).toContain(`v_uv${set} = a_uv${set - 4}.zw;`);
      const locations = inputLocations(generated.vertex);
      expect(Math.max(...locations)).toBeLessThan(16);
      // Stream 1 (set 5) and stream 3 (set 7) sit at 7 and 15, clear of joints1/weights1 (8, 9) and the instance block (10..14).
      expect(generated.vertex).toContain(`layout(location = ${set === 5 ? 7 : 15}) in vec4 a_uv${set - 4};`);
      expect(generated.vertex).toContain("layout(location = 10) in vec4 a_instanceMatrix0;");
      expect(generated.vertex).not.toContain("u_a3dInstanceTexture");
      glslValidate({ vertex: generated.vertex, fragment: generated.fragment } as ShaderSources);
    }
  });

  /** A skinned triangle (two joints, eight influences) whose base map samples UV set `set` from a vec4 UV stream 2. */
  function skinnedUvGeometry(set: 2 | 6): GeometryClass {
    const format = new VertexFormat([
      { semantic: "position", components: 3, offset: 0 }, { semantic: "normal", components: 3, offset: 12 },
      { semantic: "joints", components: 4, offset: 24 }, { semantic: "weights", components: 4, offset: 40 },
      { semantic: "joints1", components: 4, offset: 56 }, { semantic: "weights1", components: 4, offset: 72 },
      { semantic: "uv2", components: set === 6 ? 4 : 2, offset: 88 }
    ], set === 6 ? 104 : 96);
    const vertices = new VertexBuffer(format, 3);
    for (let index = 0; index < 3; index += 1) {
      vertices.setAttribute(index, "position", [index === 1 ? 1 : 0, index === 2 ? 1 : 0, 0]);
      vertices.setAttribute(index, "normal", [0, 0, 1]);
      vertices.setAttribute(index, "joints", [0, 0, 0, 0]);
      vertices.setAttribute(index, "weights", [0.5, 0, 0, 0]);
      vertices.setAttribute(index, "joints1", [1, 0, 0, 0]);
      vertices.setAttribute(index, "weights1", [0.5, 0, 0, 0]);
      vertices.setAttribute(index, "uv2", set === 6 ? [0, 0, index * 0.25, 0.5] : [index * 0.25, 0.5]);
    }
    return new GeometryClass(vertices, new IndexBuffer([0, 1, 2], 3), "triangles");
  }
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const translated = (x: number) => identity.map((value, index) => index === 12 ? x : value);
  const secondJoint = identity.map((value, index) => index === 13 ? 2 : value);
  const skinnedItem = (geometry: GeometryClass, set: 2 | 6) => {
    const texture = new Texture({ width: 1, height: 1, format: "rgba8", data: new Uint8Array([255, 255, 255, 255]) });
    const material = new SkinnedLitMaterial({ extraInfluences: true, maxJoints: 128,
      baseColorTexture: new TextureBinding({ name: "u_baseColorTexture", texture }), textureTexCoords: { baseColor: set } });
    return {
      material, texture,
      item: { geometry, material, skinning: { jointCount: 2, matrices: new Float32Array([...identity, ...secondJoint]), extraInfluences: true },
        instanceTransforms: new Float32Array([...identity, ...translated(3), ...translated(-2)]),
        instanceColors: new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0.5]) }
    };
  };
  const instanceTexels = (binding: unknown) => {
    expect(isTextureBinding(binding)).toBe(true);
    const texture = (binding as TextureBinding).texture!;
    expect(texture.format).toBe("rgba32f");
    return texture.data as Float32Array;
  };
  const animationFlags = (device: RenderDevice) => setRendererQrFlags({
    values: Object.fromEntries([...FLAGS, "A3D_QR_ANIMATION"].map((name) => [name, true])),
    on: (name: string) => [...FLAGS, "A3D_QR_ANIMATION"].includes(name)
  } as never, device);

  it("binds the instance matrices and colours as the instance texture on a WebGL2 draw (sets 2 and 6)", () => {
    for (const set of [2, 6] as const) {
      const device = new CaptureDevice();
      Object.defineProperty(device, "kind", { value: "webgl2" });
      animationFlags(device);
      const geometry = skinnedUvGeometry(set);
      const { item, material, texture } = skinnedItem(geometry, set);
      try {
        device.beginFrame(8, 8);
        new ForwardPass({ items: [item] }).execute({ device, width: 8, height: 8 });
        device.endFrame();
        expect(device.drawCommands).toHaveLength(1);
        const draw = device.drawCommands[0]!;
        expect(draw.instanceCount).toBe(3);
        // No instance-rate attributes: the block is a texture, so every bound location stays below 16.
        expect(draw.instanceAttributes ?? []).toEqual([]);
        const reflected = [...draw.shader!.reflection.attributes.values()];
        expect(Math.max(...reflected)).toBeLessThan(16);
        expect(draw.shader!.reflection.attributes.get("a_uv2")).toBe(13);
        expect(draw.shader!.reflection.attributes.get("a_joints1")).toBe(8);
        const texels = instanceTexels(draw.uniforms?.get("u_a3dInstanceTexture"));
        // Five texels per instance: matrix columns 0..3, then the colour.
        expect(Array.from(texels.subarray(20, 36))).toEqual(translated(3));
        expect(Array.from(texels.subarray(36, 40))).toEqual([0, 1, 0, 1]);
        expect(Array.from(texels.subarray(40 + 12, 40 + 16))).toEqual([-2, 0, 0, 1]);
        expect(Array.from(texels.subarray(56, 60))).toEqual([0, 0, 1, 0.5]);
        expect(isTextureBinding(draw.uniforms?.get("u_boneTexture"))).toBe(true);
        const source = device.sources.find((candidate) => candidate.vertex.includes("u_a3dInstanceTexture"))!;
        expect(source.fragment.split("\n").find((line) => line.includes("texture(u_baseColorMap"))).toContain(`v_uv${set}`);
        glslValidate(source);
      } finally { geometry.dispose(); material.dispose(); texture.dispose(); device.dispose(); }
    }
  });

  it("draws the same item on WebGPU with WGSL that loads the instance block by instance_index and validates with naga", async () => {
    for (const set of [2, 6] as const) {
      const mock = createProofWebGPU();
      const native = mock.native as unknown as Record<string, unknown> & { queue: Record<string, unknown> };
      native.queue.writeTexture = () => undefined;
      native.createBindGroupLayout = (descriptor: unknown) => ({ descriptor });
      native.createPipelineLayout = (descriptor: unknown) => ({ descriptor });
      const pipelines: Record<string, unknown>[] = [];
      const createPipeline = native.createRenderPipeline as (descriptor: Record<string, unknown>) => unknown;
      native.createRenderPipeline = (descriptor: Record<string, unknown>) => { pipelines.push(descriptor); return createPipeline(descriptor); };
      const groups: { entries: readonly { binding: number; resource: unknown }[] }[] = [];
      const createGroup = native.createBindGroup as (descriptor: { entries: readonly { binding: number; resource: unknown }[] }) => unknown;
      native.createBindGroup = (descriptor: { entries: readonly { binding: number; resource: unknown }[] }) => { groups.push(descriptor); return createGroup(descriptor); };
      const device = await createRenderDevice({ backend: "webgpu", webgpu: mock.webgpu });
      animationFlags(device);
      const geometry = skinnedUvGeometry(set);
      const { item, material, texture } = skinnedItem(geometry, set);
      try {
        const target = device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: "texture" } as never);
        device.setRenderTarget(target);
        device.beginFrame(8, 8);
        new ForwardPass({ items: [item] }).execute({ device, width: 8, height: 8 });
        device.endFrame();
        expect(device.getDiagnostics().drawCalls).toBe(1);
        target.dispose();
        const vertex = mock.modules.find((code) => code.includes("@vertex") && code.includes("generatedInstanceTexel"))!;
        expect(vertex).toContain("@builtin(instance_index) instanceIndex: u32");
        expect(vertex).toContain("@group(0) @binding(142) var u_a3dInstanceTextureTexture: texture_2d<f32>;");
        expect(vertex).toMatch(/@location\(13\) uv2: vec[24]f/);
        expect(vertex).not.toMatch(/@location\(1[0-4]\) instance/);
        const fragment = mock.modules.find((code) => code.includes("@fragment") && code.includes("textureSample(u_baseColorMapTexture"))!;
        expect(fragment).toContain(set === 6 ? "generatedMapUv(mappedUv(input.uv2.zw" : "generatedMapUv(mappedUv(input.uv2,");
        // Vertex buffers carry no instance-rate stream and every location is below 16.
        const layouts = ((pipelines.at(-1)!.vertex as { buffers: ({ stepMode: string; attributes: { shaderLocation: number }[] } | null)[] }).buffers).filter(Boolean);
        expect(layouts.some((layout) => layout!.stepMode === "instance")).toBe(false);
        expect(Math.max(...layouts.flatMap((layout) => layout!.attributes.map((attribute) => attribute.shaderLocation)))).toBeLessThan(16);
        // The material bind group binds the instance texture at 142.
        expect(groups.some((group) => group.entries.some((entry) => entry.binding === 142))).toBe(true);
        nagaValidate([vertex, fragment]);
      } finally { geometry.dispose(); material.dispose(); texture.dispose(); device.dispose(); }
    }
  });
});

describe("formats-verify fixture gltf/uv8.gltf", () => {
  it("matches its generator and gives quad n an unlit base map on TEXCOORD_n that draws on WebGL2", async () => {
    const { uv8Document } = await import("../../../tools/formats-fixtures/gltf-uv8");
    const file = readFileSync(join(__dirname, "../../../fixtures/formats/gltf/uv8.gltf"));
    expect(file.equals(uv8Document())).toBe(true);
    const asset = await new GLTFLoader().load({ url: `data:model/gltf+json;base64,${file.toString("base64")}`, format: "gltf" }, new LoadContext());
    const resources = await createGLTFRenderResources(asset, { imageDecoder });
    try {
      for (let n = 0; n < 8; n += 1) {
        const material = resources.materialLibrary.get(`UvSet${n}`)!;
        const geometry = resources.geometryLibrary.get(`QuadSet${n}`)!;
        expect(material.getParameter("u_baseColorTextureTexCoord") ?? material.getParameter("u_texCoord"), `set ${n}`).toBe(n);
        expect(vertexFormatHasUvSet(geometry.vertexBuffer.format, n), `set ${n}`).toBe(true);
        expect(readSet(geometry, n)[2], `set ${n}`).toBeCloseTo(n + 1, 5);
        const source = drawWebGL2Unlit(geometry, material);
        const sample = source.fragment.split("\n").find((line) => line.includes("texture(u_baseColorMap"));
        expect(sample, `set ${n}`).toContain(`v_uv${n || ""}`);
        glslValidate(source);
      }
      // Generated unlit WGSL for an upper set on each widened stream.
      for (const n of [4, 6, 7]) {
        const { vertex, fragment, modules } = await drawWebGPU(resources.geometryLibrary.get(`QuadSet${n}`)!, resources.materialLibrary.get(`UvSet${n}`)!);
        expect(vertex, `set ${n}`).toMatch(new RegExp(`@location\\(${[2, 7, 13, 15][n - 4]}\\) uv${n - 4 || ""}: vec4f`));
        expect(fragment, `set ${n}`).toContain(`input.uv${n - 4 || ""}.zw`);
        nagaValidate(modules);
      }
      expect(resources.materialFidelityDiagnostics.filter((d) => d.issue === "unsupported-texcoord-set")).toEqual([]);
    } finally { resources.dispose(); }
  });
});

function drawWebGL2Unlit(geometry: Geometry, material: Material): ShaderSources {
  const device = new CaptureDevice();
  Object.defineProperty(device, "kind", { value: "webgl2" });
  flagsOn(device);
  try {
    device.beginFrame(8, 8);
    new ForwardPass({ items: [{ geometry, material }] }).execute({ device, width: 8, height: 8 });
    device.endFrame();
    expect(device.drawCommands).toHaveLength(1);
    return device.sources.find((source) => source.fragment.includes("u_baseColorMap"))!;
  } finally { device.dispose(); }
}

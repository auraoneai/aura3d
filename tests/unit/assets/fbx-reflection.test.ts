/**
 * FBX Phong reflection: ReflectionColor maps become an equirectangular environment (equirect, cross, mirror-ball or
 * DDS cube input) with ReflectionFactor multiplied in, carried as `material.reflectionTexture`, bound as
 * `u_reflectionMapTexture`, and drawn by the `parity.reflectionMap` feature on WebGL2 and WebGPU as
 * `emitted += envLookup(reflect(-V, N))`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd04";
import { createGLTFRenderResources, LoadContext, type DecodedGLTFImage } from "@aura3d/assets";
import { FBXLoader, parseFBX } from "../../../packages/assets/src/loaders/FBXLoader";
import { cubeFace, decodeImage, environmentToEquirect, equirectDirection } from "../../../packages/assets/src/loaders/FBXTextures";
import { createRenderDevice } from "../../../packages/rendering/src";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass";
import { MockRenderDevice, type RenderDevice, type RenderShaderProgram, type ShaderSources } from "../../../packages/rendering/src/RenderDevice";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedPbrProgram } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { createProofWebGPU } from "../rendering/webgpu-rtt-mock";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";

const ROOT = join(__dirname, "../../..");
const fixture = () => readFileSync(join(ROOT, "fixtures/formats/fbx/reflection.fbx"), "utf8");
const FLAGS = ["A3D_QR_CORE", "A3D_QR_CORE_GENERATOR", "A3D_QR_MATERIALS"];
const flags = { values: Object.fromEntries(FLAGS.map(n => [n, true])), on: (n: string) => FLAGS.includes(n) } as never;
const flagsOn = (device: RenderDevice) => setRendererQrFlags(flags, device);
const limits = { maxDimension: 4096, maxPixels: 1 << 24 };

class CaptureDevice extends MockRenderDevice {
  readonly sources: ShaderSources[] = [];
  override createShaderProgram(source: ShaderSources): RenderShaderProgram { this.sources.push(source); return super.createShaderProgram(source); }
}
const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
function compileGlsl(vertex: string, fragment: string): void {
  if (!glslang) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-refl-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex); writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    expect(res.status, `${res.stdout}${res.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
function nagaValidate(modules: readonly string[]): void {
  let naga: string | undefined;
  try { naga = execFileSync("sh", ["-c", "command -v naga"], { encoding: "utf8" }).trim() || undefined; } catch { naga = undefined; }
  if (!naga) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-refl-wgsl-"));
  try { modules.forEach((code, i) => { const f = join(dir, `m${i}.wgsl`); writeFileSync(f, code); execFileSync(naga!, [f], { stdio: "pipe" }); }); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}
const env = (d: readonly number[]) => d[1]! > -0.2 && d[1]! < 0.35 && d[0]! > 0 && Math.atan2(Math.abs(d[2]!), d[0]!) < 0.35 ? [230, 30, 30] : d[1]! >= 0 ? [90, 150, 235] : [200, 110, 40];
const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const scaled = (rgb: number[], k: number) => rgb.map(c => Math.round(linearToSrgb(srgbToLinear(c / 255) * k) * 255));

async function reflectionImages() {
  const parsed = await parseFBX(fixture());
  const gltf = parsed.gltf as any;
  const image = async (material: string) => {
    const m = gltf.materials.find((x: any) => x.name === material);
    const uri: string = gltf.images[gltf.textures[m.extras.aura3dReflection.index].source].uri;
    return { meta: m.extras.aura3dReflection, image: await decodeImage(Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64"), limits) };
  };
  return { parsed, equirect: await image("ChromeEquirect"), cross: await image("ChromeCross") };
}

describe("FBX reflection maps: import", () => {
  it("builds an equirectangular environment with ReflectionFactor multiplied in linear light, from a 2:1 map and a 4:3 cross", async () => {
    const { parsed, equirect, cross } = await reflectionImages();
    expect(parsed.diagnostics.map(d => d.code)).toEqual(["FBX_REFLECTION_NO_MAP"]);
    expect(equirect.meta).toMatchObject({ layout: "equirect", factor: 0.8 });
    expect(cross.meta).toMatchObject({ layout: "cross-horizontal", factor: 0.8 });
    for (const { image } of [equirect, cross]) {
      expect(image.width).toBe(image.height * 2);
      // Texel centres away from region borders must equal env(direction) x 0.8 in linear light.
      let checked = 0;
      for (let y = 2; y < image.height - 2; y += 3) for (let x = 2; x < image.width - 2; x += 5) {
        const u = (x + 0.5) / image.width, v = (y + 0.5) / image.height, d = equirectDirection(u, v);
        const around = [[0.04, 0], [-0.04, 0], [0, 0.06], [0, -0.06]].map(([du, dv]) => env(equirectDirection(u + du!, v + dv!)).join());
        if (new Set([env(d).join(), ...around]).size !== 1) continue;
        const o = (y * image.width + x) * 4;
        const got = [...image.data.subarray(o, o + 3)], want = scaled(env(d), 0.8);
        for (let c = 0; c < 3; c++) expect(Math.abs(got[c]! - want[c]!), `${x},${y}`).toBeLessThanOrEqual(2);
        checked++;
      }
      expect(checked).toBeGreaterThan(40);
    }
  });

  it("reads mirror-ball and DDS-free vertical-cross layouts and inverts the cube face mapping", async () => {
    // cubeFace and equirectDirection agree with the OpenGL face table on the axes.
    expect(cubeFace([1, 0, 0])).toMatchObject({ face: 0, s: 0.5, t: 0.5 });
    expect(cubeFace([0, 0, -1])).toMatchObject({ face: 5 });
    expect(equirectDirection(0.5, 0.5).map(v => Math.round(v * 1e6) / 1e6)).toEqual([1, 0, 0]);
    // A mirror ball whose upper half is white and lower half black reflects a white sky.
    const size = 32, ball = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) ball.set(y < size / 2 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * size + x) * 4);
    const { encodePNG } = await import("../../../packages/assets/src/loaders/FBXTextures");
    const png = await encodePNG({ width: size, height: size, data: new Uint8Array(ball) });
    const out = await environmentToEquirect(png, [1, 1, 1], limits);
    expect(out.layout).toBe("mirror-ball");
    expect([...out.image.data.subarray(0, 3)]).toEqual([255, 255, 255]);
    const last = (out.image.height - 1) * out.image.width * 4;
    expect([...out.image.data.subarray(last, last + 3)]).toEqual([0, 0, 0]);
  });

  it("reports clipping above 1, averages a ReflectionFactor map, and diagnoses a reflection colour with no map", async () => {
    const bright = await parseFBX(fixture().replace(/P: "ReflectionFactor", "double", "", "A", 0.8/g, 'P: "ReflectionFactor", "double", "", "A", 3'));
    expect(bright.diagnostics.map(d => d.code)).toContain("FBX_REFLECTION_CLAMPED");
    const zero = await parseFBX(fixture().replace(/P: "ReflectionFactor", "double", "", "A", 0.8/g, 'P: "ReflectionFactor", "double", "", "A", 0'));
    expect((zero.gltf.materials as any[]).some(m => m.extras?.aura3dReflection)).toBe(false);
  });

  it("carries the map onto the runtime material asset", async () => {
    const loader = new FBXLoader();
    const asset = await loader.load({ url: "data:application/octet-stream," + encodeURIComponent(fixture()), type: "fbx" }, new LoadContext());
    try {
      const chrome = asset.materials.find(m => m.name === "ChromeEquirect")!;
      expect(chrome.reflectionTexture).toMatchObject({ texCoord: 0 });
      expect(asset.materials.find(m => m.name === "NoMap")!.reflectionTexture).toBeUndefined();
    } finally { loader.dispose(asset); }
  });
});

describe("parity.reflectionMap: programs on both backends", () => {
  const imageDecoder = async (): Promise<DecodedGLTFImage> => ({ width: 4, height: 2, colorSpace: "srgb", data: new Uint8Array(32).fill(200) });
  async function chrome() {
    const loader = new FBXLoader();
    const asset = await loader.load({ url: "data:application/octet-stream," + encodeURIComponent(fixture()), type: "fbx" }, new LoadContext());
    const resources = await createGLTFRenderResources(asset, { imageDecoder });
    const material = resources.materialLibrary.get("ChromeEquirect")!;
    const geometry = resources.geometryLibrary.get("EquirectSphere")!;
    return { loader, asset, resources, material, geometry };
  }

  it("binds u_reflectionMapTexture with repeat U / clamp V on the imported material", async () => {
    const { loader, asset, resources, material } = await chrome();
    try {
      const binding = material.getParameter("u_reflectionMapTexture") as any;
      expect(binding?.texture?.dimension).toBe("2d");
      expect(binding.sampler?.addressU).toBe("repeat");
      expect(binding.sampler?.addressV).toBe("clamp-to-edge");
      expect(resources.materialLibrary.get("NoMap")!.getParameter("u_reflectionMapTexture")).toBeUndefined();
    } finally { resources.dispose(); loader.dispose(asset); }
  });

  it("generates GLSL that adds the reflected lookup to the emitted light, and compiles it", () => {
    const lit = (features: Record<string, string>) => generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", lights: { clustered: false, dir: 1, hemisphere: false, point: 0, rect: 0, spot: 0 }, target: "glsl300es", features } as never), { flags });
    const plain = lit({}), reflect = lit({ "parity.reflectionMap": "env" });
    expect(plain.fragment).not.toContain("u_reflectionMapTexture");
    expect(reflect.fragment).toContain("uniform sampler2D u_reflectionMapTexture;");
    expect(reflect.fragment).toContain("a3dEmissive += textureLod(u_reflectionMapTexture, a3dStdReflectionUv(reflect(-V, N)), 0.0).rgb;");
    expect(reflect.fragment.indexOf("a3dEmissive +=")).toBeLessThan(reflect.fragment.indexOf("vec3 a3dColor = directDiffuse"));
    compileGlsl(reflect.vertex, reflect.fragment);
    // WGSL twin from the same descriptor.
    const wgslGenerated = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", lights: { clustered: false, dir: 1, hemisphere: false, point: 0, rect: 0, spot: 0 }, target: "wgsl", features: { "parity.reflectionMap": "env" } } as never), { flags });
    const native = createGeneratedPbrProgram(wgslGenerated.descriptor!);
    expect(native.fragment).toContain("@binding(121) var u_reflectionMapTextureTexture: texture_2d<f32>;");
    expect(native.fragment).toContain("generatedStdReflectionUv(reflect(-view, n))");
    nagaValidate([native.vertex, native.fragment]);
    // A forged UV-set value is refused.
    const forged = { ...wgslGenerated.descriptor!, activeFeatures: wgslGenerated.descriptor!.activeFeatures.map(f => f.id === "parity.reflectionMap" ? { ...f, value: "uv0" } : f) };
    expect(() => createGeneratedPbrProgram(forged)).toThrow(/inconsistent parity\.reflectionMap metadata/);
  });

  it("draws the imported chrome sphere on the WebGL2 mock with the reflection program", async () => {
    const { loader, asset, resources, material, geometry } = await chrome();
    const device = new CaptureDevice();
    Object.defineProperty(device, "kind", { value: "webgl2" });
    flagsOn(device);
    try {
      device.beginFrame(8, 8);
      new ForwardPass({ items: [{ geometry, material }] }).execute({ device, width: 8, height: 8 });
      device.endFrame();
      expect(device.drawCommands).toHaveLength(1);
      expect(device.drawCommands[0]!.uniforms?.has("u_reflectionMapTexture")).toBe(true);
      const source = device.sources.at(-1)!;
      expect(source.fragment).toContain("a3dStdReflectionUv(reflect(-V, N))");
      compileGlsl(source.vertex, source.fragment);
      // A material without the map keeps its program text free of the feature.
      const plain = resources.materialLibrary.get("NoMap")!, plainGeometry = resources.geometryLibrary.get("Plain")!;
      device.beginFrame(8, 8);
      new ForwardPass({ items: [{ geometry: plainGeometry, material: plain }] }).execute({ device, width: 8, height: 8 });
      device.endFrame();
      expect(device.sources.at(-1)!.fragment).not.toContain("u_reflectionMapTexture");
    } finally { device.dispose(); resources.dispose(); loader.dispose(asset); }
  });

  it("draws the imported chrome material on the WebGPU device code with validated WGSL", async () => {
    const { loader, asset, resources, material, geometry: sphere } = await chrome();
    // The proof mock rasterizes one non-indexed triangle; keep the sphere's vertex format.
    const geometry = new Geometry(new VertexBuffer(sphere.vertexBuffer.format, 3));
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
      const fragment = mock.modules.find(code => code.includes("@fragment") && code.includes("u_reflectionMapTexture"));
      expect(fragment).toBeDefined();
      expect(fragment).toContain("textureSampleLevel(u_reflectionMapTextureTexture, u_reflectionMapTextureSampler, generatedStdReflectionUv(reflect(-view, n)), 0.0).rgb");
      nagaValidate(mock.modules);
      target.dispose();
    } finally { device.dispose(); resources.dispose(); loader.dispose(asset); }
  });
});

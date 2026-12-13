import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { ViteDevServer } from "vite";
import { encodeBasisFixture } from "../fixtures/gltf/basis-ktx2";
import { rawKtx2Chain } from "../fixtures/gltf/raw-ktx2";
import { installedAuraPackageAliases } from "./installed-package-resolve";
import { createServer } from "./native-vite-server";

const mikk = createRequire(import.meta.url)("mikktspace") as {
  generateTangents(positions: Float32Array, normals: Float32Array, uvs: Float32Array): Float32Array;
};
const mirrored = {
  positions: [-0.8, -0.8, 0, 0.8, -0.8, 0, 0.8, 0.8, 0, -0.8, -0.8, 0, 0.8, 0.8, 0, -0.8, 0.8, 0],
  normals: Array.from({ length: 6 }, () => [0, 0, 1]).flat(),
  uvs: [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 1, 0],
  reference: [1, 0, 0, -1, 1, 0, 0, -1, 1, 0, 0, -1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]
};

const trianglePositions = [-1, -1, 0, 1, -1, 0, 0, 1, 0];
const trianglePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP4z8DwHwyBNBAw/AcAR8oI+ItOQ4UAAAAASUVORK5CYII=", "base64");
function triangleFixtures() {
  const geometry = Buffer.alloc(66);
  [...trianglePositions, 0, 0, 1, 0, 0.5, 1].forEach((value, i) => geometry.writeFloatLE(value, i * 4));
  [0, 2, 1].forEach((value, i) => geometry.writeUInt16LE(value, 60 + i * 2));
  const views = [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 24 },
    { buffer: 0, byteOffset: 60, byteLength: 6 }];
  const doc = {
    asset: { version: "2.0" }, bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, type: "VEC3", count: 3, min: [-1, -1, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, type: "VEC2", count: 3 },
      { bufferView: 2, componentType: 5123, type: "SCALAR", count: 3 }
    ],
    samplers: [{ minFilter: 9728, magFilter: 9728 }],
    textures: [{ source: 0, sampler: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    nodes: [{ translation: [2, 3, 4], children: [1] }, { name: "Triangle", scale: [2, 3, 1], mesh: 0 }],
    scenes: [{ nodes: [0] }], scene: 0
  };
  const pngOffset = 68;
  const bin = Buffer.alloc(Math.ceil((pngOffset + trianglePng.length) / 4) * 4);
  geometry.copy(bin);
  trianglePng.copy(bin, pngOffset);
  const glbDoc = JSON.stringify({ ...doc, buffers: [{ byteLength: pngOffset + trianglePng.length }],
    bufferViews: [...views, { buffer: 0, byteOffset: pngOffset, byteLength: trianglePng.length }],
    images: [{ bufferView: 3, mimeType: "image/png" }] });
  const jsonChunk = Buffer.from(glbDoc.padEnd(Math.ceil(glbDoc.length / 4) * 4, " "));
  const glb = Buffer.alloc(28 + jsonChunk.length + bin.length);
  [0x46546c67, 2, glb.length, jsonChunk.length, 0x4e4f534a].forEach((value, i) => glb.writeUInt32LE(value, i * 4));
  jsonChunk.copy(glb, 20);
  glb.writeUInt32LE(bin.length, 20 + jsonChunk.length);
  glb.writeUInt32LE(0x004e4942, 24 + jsonChunk.length);
  bin.copy(glb, 28 + jsonChunk.length);
  return {
    glb, geometry,
    sidecars: JSON.stringify({ ...doc, buffers: [{ byteLength: geometry.length, uri: "triangle.bin" }],
      images: [{ uri: "triangle.png", mimeType: "image/png" }] }),
    embedded: "data:model/gltf+json;base64," + Buffer.from(JSON.stringify({ ...doc,
      buffers: [{ byteLength: geometry.length, uri: "data:application/octet-stream;base64," + geometry.toString("base64") }],
      images: [{ uri: "data:image/png;base64," + trianglePng.toString("base64") }]
    })).toString("base64")
  };
}
const triangle = triangleFixtures();

const moduleName = "virtual:r187-loader-image-stream-e";
const moduleId = `\0${moduleName}`;
const script = String.raw`
import { resolveQrFlags, texture } from "@aura3d/engine";
import { createGLTFRenderResources, FileLoader, GLTFLoader, ImageBitmapLoader, ImageLoader, LoadContext, transcodeKTX2BasisTexture } from "@aura3d/engine/assets";
import { computeAuraMikkTSpaceTangents } from "@aura3d/engine/geometry-tools";
import { DirectionalLight } from "@aura3d/engine/renderer";
import { exportGLTF } from "@aura3d/assets/exporters";
import { createRenderDevice, Renderer, RenderPipeline, Sampler, Texture, TextureBinding, VertexFormat } from "@aura3d/rendering";

window.r187MirroredTangents = async ({ backend, positions, normals, uvs, reference, raw }) => {
  const input = { kind: "aura-custom-geometry", positions, normals, uvs, indices: [] };
  const generator = { generateTangents: () => Float32Array.from(raw) };
  const tangents = computeAuraMikkTSpaceTangents(input, generator).tangents;
  const flipped = computeAuraMikkTSpaceTangents(input, generator, { negateSign: false }).tangents;
  const frames = [reference, tangents, flipped];
  const normalMap = { width: 1, height: 1, data: Uint8Array.of(183, 157, 236, 255) };
  const png = Uint8Array.from(atob(texture.toDataURL(normalMap).split(",")[1]), c => c.charCodeAt(0));
  const { data } = exportGLTF({
    metersPerUnit: 1, upAxis: "Y", uvOrigin: "top-left",
    roots: [0, 1, 2], nodes: frames.map((_, mesh) => ({ mesh })),
    meshes: frames.map((values, i) => ({ name: "mesh-" + i, primitives: [{
      material: 0, attributes: {
        POSITION: { itemSize: 3, values: positions }, NORMAL: { itemSize: 3, values: normals },
        TEXCOORD_0: { itemSize: 2, values: uvs }, TANGENT: { itemSize: 4, values }
      }
    }] })),
    materials: [{ name: "mirrored-normal-map", baseColor: [0.75, 0.75, 0.75, 1], roughness: 1,
      metallic: 0, doubleSided: true, normalTexture: "normal.png" }],
    dependencies: [{ name: "normal.png", mimeType: "image/png", data: png }]
  }, { binary: true });
  const url = URL.createObjectURL(new Blob([data], { type: "model/gltf-binary" }));
  const loader = new GLTFLoader();
  try {
    const asset = await loader.load({ url, type: "gltf", format: "glb" }, new LoadContext());
    const resources = await createGLTFRenderResources(asset, { materialsR185: true, failOnMissingTexture: true });
    try {
      const size = 64;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const renderer = await Renderer.create({ backend, canvas, width: size, height: size, antialias: false,
        clearColor: [0, 0, 0, 1], qrFlags: resolveQrFlags({ options: ["core", "materials"], env: {} }) });
      try {
        const target = renderer.device.createRenderTarget({ width: size, height: size, format: "rgba8", depth: true });
        try {
          const material = resources.materialLibrary.get("mirrored-normal-map");
          if (!material?.getParameter("u_normalTexture")) throw new Error("Missing normal-map binding");
          const light = new DirectionalLight();
          const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
          const captures = [];
          for (const mesh of asset.meshes) {
            const geometry = resources.geometryLibrary.get(mesh.name);
            const capture = [];
            for (const direction of [[-0.6, 0, -0.8], [0.6, 0, -0.8], [0, -0.6, -0.8], [0, 0.6, -0.8], [0, 0, -1]]) {
              const diagnostics = await renderer.renderAsync({
                renderItems: [{ geometry, material, modelMatrix: identity, modelViewProjectionMatrix: identity }],
                renderTarget: target, cameraPosition: [0, 0, 4], cameraPolicy: "identity",
                postprocess: false, shadow: false, environmentLighting: false,
                collectedLights: [{ kind: "directional", direction, color: [1, 1, 1], intensity: 2,
                  position: [0, 0, 0], range: 0, spotAngle: 0, penumbra: 0, layerMask: 0xffffffff, castsShadow: false, source: light }]
              });
              if (!diagnostics.drawCalls || diagnostics.lastError) throw new Error(JSON.stringify(diagnostics));
              renderer.device.setRenderTarget(target);
              const pixels = renderer.device.readPixelsAsync ? await renderer.device.readPixelsAsync(0, 0, size, size) : renderer.device.readPixels(0, 0, size, size);
              renderer.device.setRenderTarget(null);
              for (let y = 12; y < size - 12; y++) for (let x = 12; x < size - 12; x++) {
                const logicalY = backend === "webgl2" ? y : size - 1 - y;
                if (Math.abs(x - logicalY) > 4) capture.push(pixels[(y * size + x) * 4]);
              }
            }
            captures.push(capture);
          }
          const maxDiff = other => Math.max(...captures[0].map((value, i) => Math.abs(value - other[i])));
          return { backend: renderer.device.kind, adapter: renderer.device.info,
            tangents: asset.meshes.map(mesh => mesh.tangents.flat()),
            minReference: Math.min(...captures[0].slice(-captures[0].length / 5)),
            authoredByteMax: maxDiff(captures[1]), flippedByteMax: maxDiff(captures[2]) };
        } finally { target.dispose(); }
      } finally { renderer.dispose(); }
    } finally {
      await resources.disposeAsync();
      resources.scene.dispose();
      loader.dispose(asset);
    }
  } finally { URL.revokeObjectURL(url); }
};

async function samplerProbe(backend) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 4;
  document.body.append(canvas);
  const device = await createRenderDevice({
    backend, ...(backend === "webgl2" ? { canvas, antialias: false, errorCheckMode: "strict" } : { requireNativeRendering: true })
  });
  const target = device.createRenderTarget({ width: 4, height: 4, format: "rgba8", depth: false });
  const data = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
  const vertexBuffer = device.createBuffer("vertex", data.byteLength, data);
  const shader = device.createShaderProgram({
    label: "r187-mip-filter",
    vertex: "#version 300 es\nlayout(location=0) in vec3 a_position; void main(){gl_Position=vec4(a_position,1.0);}",
    fragment: "#version 300 es\nprecision highp float; uniform sampler2D u_texture; uniform float u_gradient; uniform float u_coord; uniform float u_coordV; out vec4 outColor; void main(){outColor=textureGrad(u_texture,vec2(u_coord,u_coordV),vec2(u_gradient,0.0),vec2(0.0,u_gradient));}",
    portableBindings: [{ name: "u_gradient", kind: "float" }, { name: "u_coord", kind: "float" }, { name: "u_coordV", kind: "float" }, { name: "u_texture", kind: "texture2d", required: true }],
    webgpu: {
      vertex: "/* @aura3d-bindings */\n@vertex fn main(@location(0) p:vec3<f32>)->@builtin(position) vec4<f32>{return vec4<f32>(p,1.0);}",
      fragment: "/* @aura3d-bindings */\n@fragment fn main()->@location(0) vec4<f32>{return textureSampleGrad(u_textureTexture,u_textureSampler,vec2<f32>(aura.u_coord,aura.u_coordV),vec2<f32>(aura.u_gradient,0.0),vec2<f32>(0.0,aura.u_gradient));}"
    }
  });
  const pipeline = new RenderPipeline({
    shader, vertexFormat: VertexFormat.P3,
    renderState: { cullMode: "none", depthTest: false, depthWrite: false, blend: false }
  });
  async function sample(tex, sampler, lod, coord, v = coord) {
    const uniforms = new Map([["u_texture", new TextureBinding({ name: "u_texture", texture: tex, sampler, required: true })],
      ["u_gradient", 2 ** lod / tex.width], ["u_coord", coord], ["u_coordV", v]]);
    device.beginFrame(4, 4);
    try {
      device.setRenderTarget(target);
      device.clear([0, 0, 0, 0]);
      device.draw(pipeline.createDrawCommand({ vertexBuffer, vertexCount: 3, uniforms }));
    } finally { device.endFrame(); }
    await device.waitForSubmittedWork?.();
    return Array.from(device.readPixelsAsync ? await device.readPixelsAsync(1, 1, 1, 1) : device.readPixels(1, 1, 1, 1));
  }
  return {
    device, sample,
    async dispose() {
      pipeline.dispose(); shader.dispose(); vertexBuffer.dispose(); target.dispose();
      device.dispose(); await device.whenDisposed?.(); canvas.remove();
    }
  };
}

window.r187MipFilters = async backend => {
  const tex = new Texture({
    width: 16, height: 16, format: "rgba8", colorSpace: "linear", generateMipmaps: false,
    mipLevels: [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255]].map((rgba, level) => {
      const size = 16 >> level;
      return { width: size, height: size, data: new Uint8Array(Array.from({ length: size * size }, () => rgba).flat()) };
    })
  });
  const probe = await samplerProbe(backend);
  const sample = (minFilter, lod) => probe.sample(tex, new Sampler({ minFilter, magFilter: "linear", maxAnisotropy: 1 }), lod, 0.5);
  try {
    return {
      backend: probe.device.kind,
      nearest: await sample("nearest", 1.75),
      linear: await sample("linear", 1.75),
      nearestMid: await sample("nearest-mipmap-nearest", 1.25),
      nearestSmall: await sample("linear-mipmap-nearest", 1.75),
      blended: await sample("linear-mipmap-linear", 1.5),
      nearestBlended: await sample("nearest-mipmap-linear", 1.5),
      nearestAgain: await sample("nearest", 1.75),
      lastError: probe.device.getDiagnostics().lastError
    };
  } finally {
    tex.dispose();
    await probe.dispose();
  }
};

window.r187ZstdMips = async backend => {
  const probe = await samplerProbe(backend);
  const sampler = new Sampler({ minFilter: "nearest-mipmap-nearest", magFilter: "nearest" });
  const NativeWorker = window.Worker;
  const workers = [];
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      this.record = { url: String(url), terminations: 0 };
      workers.push(this.record);
    }
    terminate() {
      this.record.terminations++;
      super.terminate();
    }
  };
  async function inspect(name) {
    const response = await fetch("/r187-ktx2/" + name);
    if (!response.ok) throw new Error("KTX2 fixture fetch failed: " + name);
    const decoded = await transcodeKTX2BasisTexture(new Uint8Array(await response.arrayBuffer()), {
      targetFormat: "rgba8", transcoderUrl: "/r187-basis/", workerCount: 1
    });
    const tex = new Texture({ width: decoded.width, height: decoded.height,
      format: decoded.format, colorSpace: decoded.colorSpace, mipLevels: decoded.mipLevels, generateMipmaps: false });
    try {
      const samples = [];
      for (const [level, mip] of decoded.mipLevels.entries()) {
        const uv = 0.5 / mip.width;
        samples.push(await probe.sample(tex, sampler, level, uv));
      }
      return { format: decoded.format, mips: decoded.mipLevels.map(mip => [mip.width, mip.height]), samples };
    } finally { tex.dispose(); }
  }
  try {
    const raw = await inspect("raw.ktx2");
    const uastc = await inspect("basis.ktx2");
    return { raw, uastc, workers, lastError: probe.device.getDiagnostics().lastError };
  } finally {
    window.Worker = NativeWorker;
    await probe.dispose();
  }
};

window.r187GLTFFilters = async backend => {
  const mesh = new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0, 0, 0, 1, 0, 0.5, 1]);
  const buffer = "data:application/octet-stream;base64," + btoa(String.fromCharCode(...new Uint8Array(mesh.buffer)));
  const doc = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: mesh.byteLength, uri: buffer }],
    bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 24 }],
    accessors: [{ bufferView: 0, componentType: 5126, type: "VEC3", count: 3, min: [-1, -1, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, type: "VEC2", count: 3 }],
    samplers: [{ minFilter: 9728, magFilter: 9728 }, { minFilter: 9987, magFilter: 9729 }],
    images: [{ uri: imageFixture() }],
    textures: [{ source: 0, sampler: 0 }, { source: 0, sampler: 1 }],
    materials: [{ name: "nearest", normalTexture: { index: 0 } }, { name: "linear", normalTexture: { index: 1 } }],
    meshes: [{ primitives: [0, 1].map(material => ({ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material })) }],
    nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0
  };
  const url = "data:model/gltf+json;base64," + btoa(JSON.stringify(doc));
  const asset = await new GLTFLoader().load({ format: "gltf", url }, new LoadContext());
  const resources = await createGLTFRenderResources(asset, {
    failOnMissingTexture: true,
    imageDecoder: () => ({
      width: 2, height: 2, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255])
    })
  });
  try {
    const binding = name => resources.materialLibrary.get(
      resources.renderableBindings.find(entry => entry.sourceMaterialName === name).materialKey
    ).getParameter("u_normalTexture");
    const nearest = binding("nearest"), linear = binding("linear");
    const probe = await samplerProbe(backend);
    try {
      const sample = binding => probe.sample(binding.texture, binding.sampler, -1, 0.625);
      return {
        backend: probe.device.kind, sameImage: nearest.texture === linear.texture,
        nearestFilter: [nearest.sampler.minFilter, nearest.sampler.magFilter, nearest.sampler.maxAnisotropy],
        linearFilter: [linear.sampler.minFilter, linear.sampler.magFilter, linear.sampler.maxAnisotropy],
        yellow: await sample(nearest), mixed: await sample(linear), yellowAgain: await sample(nearest),
        lastError: probe.device.getDiagnostics().lastError
      };
    } finally { await probe.dispose(); }
  } finally {
    if (resources.disposeAsync) await resources.disposeAsync();
    else resources.dispose();
  }
};

window.r187GLTFContainers = async ({ backend, embedded }) => {
  const probe = await samplerProbe(backend);
  const loader = new GLTFLoader();
  try {
    const snapshots = [];
    for (const [url, format] of [["/r187-containers/triangle.glb", "glb"], ["/r187-containers/triangle.gltf", "gltf"], [embedded, "gltf"]]) {
      const asset = await loader.load({ url, type: "gltf", format }, new LoadContext({ headers: { "X-R187-Fixture": "triangle" } }));
      try {
        const resources = await createGLTFRenderResources(asset, { failOnMissingTexture: true });
        try {
          resources.scene.update();
          const m = resources.scene.findByName("Triangle")[0].transform.worldMatrix;
          const { indices, positions } = asset.meshes[0];
          const transformed = positions.map(([x, y, z]) =>
            [0, 1, 2].map(i => m[i] * x + m[i + 4] * y + m[i + 8] * z + m[i + 12]));
          const { materialKey } = resources.renderableBindings[0];
          const binding = resources.materialLibrary.get(materialKey).getParameter("u_baseColorTexture");
          const texels = [];
          for (const [u, v] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
            texels.push(await probe.sample(binding.texture, binding.sampler, -1, u, v));
          }
          snapshots.push({ indices, transformed, texels });
        } finally {
          await resources.disposeAsync();
          resources.scene.dispose();
        }
      } finally { loader.dispose(asset); }
    }
    return { backend: probe.device.kind, snapshots, lastError: probe.device.getDiagnostics().lastError };
  } finally { await probe.dispose(); }
};

function imageFixture() {
  const bytes = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 255, 255, 0, 255]);
  return texture.toDataURL({ width: 2, height: 2, data: bytes });
}

function readPixels(source, width, height) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  context.drawImage(source, 0, 0);
  return Array.from(context.getImageData(0, 0, width, height).data);
}

window.r187Bitmap = async () => {
  const url = imageFixture();
  const loader = new ImageBitmapLoader().setOptions({ flipY: true, premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const flipped = await loader.loadAsync(url);
  const actualFlip = readPixels(flipped, 2, 2);
  flipped.close();
  const explicit = await loader.setOptions({ imageOrientation: "from-image" }).loadAsync(url);
  const actualExplicit = readPixels(explicit, 2, 2);
  explicit.close();

  const nativeDecode = window.createImageBitmap;
  let start;
  let finish;
  const started = new Promise(resolve => { start = resolve; });
  const ready = new Promise(resolve => { finish = resolve; });
  let closes = 0;
  let deliveries = 0;
  window.createImageBitmap = async (...args) => {
    const bitmap = await nativeDecode(...args);
    const close = bitmap.close.bind(bitmap);
    bitmap.close = () => { closes++; close(); };
    start();
    await ready;
    return bitmap;
  };
  try {
    const controller = new AbortController();
    const pending = loader.load(url, () => deliveries++, undefined, undefined, { signal: controller.signal });
    await Promise.race([started, pending]);
    controller.abort(new Error("stop decode"));
    const reason = await pending.catch(error => error.message);
    finish();
    await new Promise(resolve => setTimeout(resolve, 0));
    return { actualFlip, actualExplicit, closes, deliveries, reason };
  } finally {
    finish();
    window.createImageBitmap = nativeDecode;
  }
};

window.r187ImageFallback = async () => {
  const url = imageFixture();
  const loader = new ImageLoader();
  const native = await loader.load({ url }, new LoadContext());
  const expected = readPixels(native.source, native.width, native.height);
  await loader.dispose(native);
  const decode = window.createImageBitmap;
  const create = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  const created = [];
  const revoked = [];
  try {
    window.createImageBitmap = undefined;
    URL.createObjectURL = (blob) => {
      const objectUrl = create(blob);
      created.push(objectUrl);
      return objectUrl;
    };
    URL.revokeObjectURL = (objectUrl) => { revoked.push(objectUrl); revoke(objectUrl); };
    const image = await loader.load({ url }, new LoadContext());
    const matches = readPixels(image.source, image.width, image.height).every((value, i) => value === expected[i]);
    const dimensions = [image.source.naturalWidth, image.source.naturalHeight];
    await loader.dispose(image);
    const failure = await loader.load({ url: "data:image/png;base64,AAAA" }, new LoadContext())
      .then(() => undefined, error => error.message);
    return { dimensions, matches, failure, created: created.length, allRevoked: created.every((url, i) => url === revoked[i]), revoked: revoked.length };
  } finally {
    window.createImageBitmap = decode;
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
  }
};

window.r187Image = async () => {
  const source = { width: 2, height: 1, data: new Uint8Array([188, 128, 0, 255, 31, 91, 251, 27]) };
  const linear = texture.srgbToLinear(source);
  const opaque = { width: 2, height: 1, data: new Uint8Array([17, 53, 211, 255, 199, 97, 29, 255]) };
  const uri = texture.toDataURL(opaque);
  const image = new Image();
  image.src = uri;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  let rejection;
  try { texture.toDataURL({ width: 2, height: 1, data: new Uint8Array(4) }); }
  catch (error) { rejection = error.message; }
  return {
    source: Array.from(source.data), linear: Array.from(linear.data),
    kind: uri.split(",")[0], dimensions: [canvas.width, canvas.height],
    decoded: Array.from(context.getImageData(0, 0, 2, 1).data), rejection
  };
};

window.r187File = async () => {
  const nativeFetch = window.fetch;
  const requests = [];
  window.fetch = (url, init) => {
    requests.push({ headers: Object.fromEntries(new Headers(init?.headers)), credentials: init?.credentials });
    return nativeFetch(url, init);
  };
  try {
    const loader = new FileLoader().setRequestHeader({ "x-layer": "header", "x-retain": "yes" })
      .setRequestOptions({ credentials: "include", headers: { "x-layer": "default" } });
    const results = [];
    for (const [type, path] of [[null, "plain"], ["text", "plain"], ["blob", "plain"], ["json", "json"], ["document", "document"]]) {
      if (type === "document") loader.setMimeType("text/xml");
      if (type !== null) loader.setResponseType(type);
      const progress = [];
      const result = await loader.loadAsync("/r187-file/" + path, (event) => progress.push(event),
        { credentials: "omit", headers: { "x-layer": "per-call" } });
      let value = result;
      if (result instanceof ArrayBuffer) value = Array.from(new Uint8Array(result));
      if (result instanceof Blob) value = await result.text();
      if (result instanceof Document) value = [result.documentElement.tagName, result.documentElement.textContent];
      results.push({ value, progress: progress.at(-1) });
    }
    const controller = new AbortController();
    let successes = 0;
    let rejections = 0;
    let reason;
    await loader.load("/r187-file/plain", () => successes++, () => controller.abort(new Error("stop stream")),
      () => rejections++, { signal: controller.signal }).catch((error) => { reason = error.message; });
    return { results, requests, successes, rejections, reason };
  } finally {
    window.fetch = nativeFetch;
  }
};
`;

let server: ViteDevServer | undefined;
let origin: string;

test.beforeAll(async () => {
  const root = process.env.A3D_INSTALLED_PACKAGE_ROOT;
  if (!root) throw new Error("A3D_INSTALLED_PACKAGE_ROOT must identify the validated packed candidate consumer");
  const aliases = installedAuraPackageAliases();
  for (const name of ["@aura3d/engine", "@aura3d/engine/assets", "@aura3d/engine/geometry-tools", "@aura3d/engine/renderer", "@aura3d/assets/exporters", "@aura3d/rendering"]) {
    const entry = aliases.find((alias) => alias.find === name);
    if (!entry || realpathSync(entry.replacement).includes("/packages/")) throw new Error(`Expected packed ${name} entrypoint`);
  }
  const basisFiles = new Map(["ktx2.worker.js", "basis_transcoder.js", "basis_transcoder.wasm"].map(name =>
    [name, readFileSync(resolve(root, "node_modules/@aura3d/engine/dist/engine/agent-api/app/worker-assets", name))]));
  const [raw, basis] = [rawKtx2Chain(true).bytes, await encodeBasisFixture(true, true)];
  server = await createServer({
    root: process.cwd(), logLevel: "error", resolve: { alias: [...aliases] },
    server: { fs: { allow: [process.cwd(), resolve(root)] } },
    plugins: [{
      name: "r187-loader-image-stream-e",
      resolveId(id) { return id === moduleName ? moduleId : undefined; },
      load(id) { return id === moduleId ? script : undefined; },
      configureServer(instance) {
        instance.middlewares.use("/r187-stream-e.html", (_request, response) => {
          response.setHeader("Content-Type", "text/html");
          response.end('<!doctype html><script type="module" src="/@id/__x00__virtual:r187-loader-image-stream-e"></script>');
        });
        instance.middlewares.use("/r187-containers", (request, response) => {
          if (request.headers["x-r187-fixture"] !== "triangle") {
            response.writeHead(400).end("Expected inherited fixture header");
            return;
          }
          const path = request.url?.split("?", 1)[0];
          if (path === "/triangle.glb") response.writeHead(200, { "Content-Type": "model/gltf-binary" }).end(triangle.glb);
          else if (path === "/triangle.gltf") response.writeHead(200, { "Content-Type": "model/gltf+json" }).end(triangle.sidecars);
          else if (path === "/triangle.bin") response.writeHead(200, { "Content-Type": "application/octet-stream" }).end(triangle.geometry);
          else if (path === "/triangle.png") response.writeHead(200, { "Content-Type": "image/png" }).end(trianglePng);
          else response.writeHead(404).end();
        });
        instance.middlewares.use("/r187-file", (request, response) => {
          const path = request.url?.split("?", 1)[0];
          const text = path === "/document" ? "<height>4</height>" : path === "/json" ? '{"height":4}' : "height";
          response.setHeader("Content-Type", "application/octet-stream");
          response.setHeader("Content-Length", Buffer.byteLength(text));
          response.write(text.slice(0, 2));
          setImmediate(() => response.end(text.slice(2)));
        });
        instance.middlewares.use("/r187-ktx2", (request, response) => {
          const bytes = request.url === "/raw.ktx2" ? raw : request.url === "/basis.ktx2" ? basis : undefined;
          if (!bytes) return response.writeHead(404).end();
          response.writeHead(200, { "Content-Type": "image/ktx2" }).end(bytes);
        });
        instance.middlewares.use("/r187-basis", (request, response) => {
          const name = request.url?.slice(1) ?? "";
          const bytes = basisFiles.get(name);
          if (!bytes) return response.writeHead(404).end();
          response.writeHead(200, { "Content-Type": name.endsWith(".wasm") ? "application/wasm" : "text/javascript" }).end(bytes);
        });
      }
    }]
  });
  await server.listen(0);
  origin = server.resolvedUrls?.local[0] ?? "";
  if (!origin) throw new Error("Candidate test server has no local origin");
});

test.afterAll(async () => { await server?.close(); });

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-479 ${backend} samples installed Zstd RGBA8 and UASTC mips and releases decoder workers`, async ({ page }, testInfo) => {
    await page.goto(`${origin}r187-stream-e.html`);
    await page.waitForFunction(() => "r187ZstdMips" in window);
    const result = await page.evaluate(backend => (window as unknown as {
      r187ZstdMips(backend: string): Promise<{
        raw: unknown; uastc: { samples: number[][] }; workers: { url: string; terminations: number }[]; lastError: unknown;
      }>
    }).r187ZstdMips(backend), backend);
    await testInfo.attach(`R187-479-${backend}`, { body: JSON.stringify(result), contentType: "application/json" });
    expect(result.raw).toEqual({ format: "rgba8", mips: [[4, 4], [2, 2], [1, 1]],
      samples: [[0, 1, 2, 3], [40, 41, 42, 43], [80, 81, 82, 83]] });
    expect(result.uastc).toMatchObject({ format: "rgba8", mips: [[8, 8], [4, 4], [2, 2], [1, 1]] });
    expect(result.uastc.samples).toHaveLength(4);
    for (const pixel of result.uastc.samples) {
      expect(pixel).toHaveLength(4);
      [32, 128, 224, 255].forEach((channel, i) => expect(Math.abs(pixel[i]! - channel)).toBeLessThanOrEqual(8));
    }
    expect(result.workers).toHaveLength(4);
    expect(result.workers.filter(worker => worker.url.includes("ktx2.worker"))).toHaveLength(1);
    expect(result.workers.filter(worker => worker.url.includes("zstd.worker"))).toHaveLength(3);
    expect(result.workers.map(worker => worker.terminations)).toEqual([1, 1, 1, 1]);
    expect(result.lastError).toBeNull();
  });
  test(`R187-376 ${backend} preserves mirrored normal-map tangents across GLB`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const raw = mikk.generateTangents(Float32Array.from(mirrored.positions), Float32Array.from(mirrored.normals), Float32Array.from(mirrored.uvs));
    await page.goto(`${origin}r187-stream-e.html`);
    await page.waitForFunction(() => "r187MirroredTangents" in window);
    const result = await page.evaluate(input => (window as unknown as {
      r187MirroredTangents(input: unknown): Promise<{
        backend: string; tangents: number[][]; minReference: number; authoredByteMax: number; flippedByteMax: number;
      }>
    }).r187MirroredTangents(input), { ...mirrored, raw: Array.from(raw), backend });
    await testInfo.attach(`R187-376-${backend}`, { body: JSON.stringify(result), contentType: "application/json" });
    expect(result.backend).toBe(backend);
    const flipped = mirrored.reference.map((value, i) => i % 4 === 3 ? -value : value);
    expect(result.tangents).toEqual([mirrored.reference, mirrored.reference, flipped]);
    expect(result.minReference).toBeGreaterThan(10);
    expect(result.authoredByteMax).toBeLessThanOrEqual(1);
    expect(result.flippedByteMax).toBeGreaterThan(10);
  });

  test(`R187-464 ${backend} samples the authored mip chain without sampler state bleed`, async ({ page }, testInfo) => {
    await page.goto(`${origin}r187-stream-e.html`);
    await page.waitForFunction(() => "r187MipFilters" in window);
    const result = await page.evaluate(backend => (window as unknown as {
      r187MipFilters(backend: string): Promise<{ blended: number[]; nearestBlended: number[] }>
    }).r187MipFilters(backend), backend);
    await testInfo.attach(`R187-464-${backend}`, { body: JSON.stringify(result), contentType: "application/json" });
    expect(result).toMatchObject({
      backend, nearest: [255, 0, 0, 255], linear: [255, 0, 0, 255],
      nearestMid: [0, 255, 0, 255], nearestSmall: [0, 0, 255, 255],
      nearestAgain: [255, 0, 0, 255], lastError: null
    });
    for (const pixel of [result.blended, result.nearestBlended]) {
      expect(pixel).toHaveLength(4);
      [0, 128, 128, 255].forEach((expected, channel) => {
        expect(Math.abs(pixel[channel]! - expected)).toBeLessThanOrEqual(1);
      });
    }
  });
  test(`R187-507 ${backend} loads the same textured triangle from GLB, sidecars and data URIs`, async ({ page }, testInfo) => {
    await page.goto(`${origin}r187-stream-e.html`);
    await page.waitForFunction(() => "r187GLTFContainers" in window);
    const result = await page.evaluate(input => (window as unknown as {
      r187GLTFContainers(input: unknown): Promise<{
        backend: string; snapshots: { indices: number[]; transformed: number[][]; texels: number[][] }[]; lastError: unknown;
      }>
    }).r187GLTFContainers(input), { backend, embedded: triangle.embedded });
    await testInfo.attach(`R187-507-${backend}`, { body: JSON.stringify(result), contentType: "application/json" });
    expect(result.backend).toBe(backend);
    expect(result.lastError).toBeNull();
    expect(result.snapshots).toHaveLength(3);
    for (const snapshot of result.snapshots) {
      expect(snapshot.indices).toEqual([0, 2, 1]);
      expect(snapshot.transformed).toEqual([[0, 0, 4], [4, 0, 4], [2, 6, 4]]);
      expect(snapshot.texels).toEqual([[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255]]);
    }
  });
  test(`R187-512 ${backend} honors nearest glTF normal filtering on a shared image`, async ({ page }, testInfo) => {
    await page.goto(`${origin}r187-stream-e.html`);
    await page.waitForFunction(() => "r187GLTFFilters" in window);
    const result = await page.evaluate(backend => (window as unknown as {
      r187GLTFFilters(backend: string): Promise<{ mixed: number[] }>
    }).r187GLTFFilters(backend), backend);
    await testInfo.attach(`R187-512-${backend}`, { body: JSON.stringify(result), contentType: "application/json" });
    expect(result).toMatchObject({
      backend, sameImage: true, nearestFilter: ["nearest", "nearest", 1],
      linearFilter: ["linear-mipmap-linear", "linear", 8], yellow: [255, 255, 0, 255],
      yellowAgain: [255, 255, 0, 255], lastError: null
    });
    expect(result.mixed).toHaveLength(4);
    expect(result.mixed[2]).toBeGreaterThan(0);
    expect(result.mixed[3]).toBe(255);
  });
}

test("R187-488 honors bitmap orientation precedence and closes one late decode", async ({ page }, testInfo) => {
  await page.goto(`${origin}r187-stream-e.html`);
  const result = await page.evaluate(() => (window as unknown as { r187Bitmap(): Promise<unknown> }).r187Bitmap());
  await testInfo.attach("R187-488-bitmap", { body: JSON.stringify(result), contentType: "application/json" });
  const top = [255, 0, 0, 255, 0, 255, 0, 128];
  const bottom = [0, 0, 255, 255, 255, 255, 0, 255];
  expect(result).toEqual({ actualFlip: [...bottom, ...top], actualExplicit: [...top, ...bottom], closes: 1, deliveries: 0, reason: "stop decode" });
});

test("R187-489 HTML image fallback matches four corners and revokes both object URLs", async ({ page }, testInfo) => {
  await page.goto(`${origin}r187-stream-e.html`);
  const result = await page.evaluate(() => (window as unknown as { r187ImageFallback(): Promise<unknown> }).r187ImageFallback());
  await testInfo.attach("R187-489-image-fallback", { body: JSON.stringify(result), contentType: "application/json" });
  expect(result).toEqual({ dimensions: [2, 2], matches: true, failure: expect.stringContaining("Image decode failed"), created: 2, allRevoked: true, revoked: 2 });
});

test("R187-473 preserves alpha and round-trips exact opaque PNG bytes", async ({ page }, testInfo) => {
  await page.goto(`${origin}r187-stream-e.html`);
  const result = await page.evaluate(() => (window as unknown as { r187Image(): Promise<unknown> }).r187Image());
  await testInfo.attach("R187-473-image", { body: JSON.stringify(result), contentType: "application/json" });
  expect(result).toEqual({
    source: [188, 128, 0, 255, 31, 91, 251, 27], linear: [128, 55, 0, 255, 3, 27, 246, 27],
    kind: "data:image/png;base64", dimensions: [2, 1], decoded: [17, 53, 211, 255, 199, 97, 29, 255],
    rejection: expect.stringContaining("8-bit RGBA pixels")
  });
});

test("R187-487 reads all streamed response forms, overrides request options and cancels callbacks", async ({ page }, testInfo) => {
  await page.goto(`${origin}r187-stream-e.html`);
  const result = await page.evaluate(() => (window as unknown as { r187File(): Promise<unknown> }).r187File());
  await testInfo.attach("R187-487-file", { body: JSON.stringify(result), contentType: "application/json" });
  expect(result).toEqual({
    results: [
      { value: [104, 101, 105, 103, 104, 116], progress: { loaded: 6, total: 6 } },
      { value: "height", progress: { loaded: 6, total: 6 } },
      { value: "height", progress: { loaded: 6, total: 6 } },
      { value: { height: 4 }, progress: { loaded: 12, total: 12 } },
      { value: ["height", "4"], progress: { loaded: 18, total: 18 } }
    ],
    requests: [
      ...Array.from({ length: 5 }, () => ({ headers: { "x-layer": "per-call", "x-retain": "yes" }, credentials: "omit" })),
      { headers: { "x-layer": "default", "x-retain": "yes" }, credentials: "include" }
    ],
    successes: 0, rejections: 1, reason: "stop stream"
  });
});

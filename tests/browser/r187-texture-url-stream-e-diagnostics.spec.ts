import { expect, test } from "@playwright/test";
import { exportEXR } from "../../packages/assets/src/exporters/EXRExporter";
import type { Texture } from "../../packages/rendering/src/Texture";
import type { TextureBinding } from "../../packages/rendering/src/TextureBinding";
import { encodeBasisFixture } from "../fixtures/gltf/basis-ktx2";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { encodePng } from "./parity-loading-gltf-fixtures";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server.close(); });

test("R187-443 decodes a Basis texture with local assets and reports the absent codec", async ({ page }, info) => {
  const url = "/fixtures/r187/basis-local.ktx2";
  const encoded = await encodeBasisFixture(false, false, true);
  await page.route("**/*", route => {
    const request = new URL(route.request().url());
    if (request.origin !== server.origin) return route.abort();
    if (request.pathname === url) return route.fulfill({ body: Buffer.from(encoded), contentType: "image/ktx2" });
    if (request.pathname.startsWith("/r187-no-codecs/")) return route.fulfill({ status: 404 });
    return route.continue();
  });
  await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`);
  const result = await page.evaluate(async ({ origin, url }) => {
    const { texture } = await import(origin + "/packages/engine/src/public/index.ts") as typeof import("../../packages/engine/src/public/index");
    const { createAssetDecoderRegistry } =
      await import(origin + "/packages/assets/src/browser-index.ts") as typeof import("../../packages/assets/src/browser-index");
    const loaded = await texture.load(url);
    try {
      const { width, height, format } = loaded.texture;
      const registry = createAssetDecoderRegistry({
        basePath: "/r187-no-codecs/", maxTextureSize: 8, workerCount: 1,
        capabilities: { astc: false, bptc: false, etc2: false, s3tc: false, s3tcSrgb: false }
      });
      try {
        const missing = await registry.require(["ktx2"]).then(() => null, (error: Error) => error.name);
        return { width, height, format, missing };
      } finally { await registry.disposeAsync(); }
    } finally { loaded.dispose(); }
  }, { origin: server.origin, url });
  expect(result).toEqual({ width: 8, height: 8, format: "rgba8", missing: "AssetDecoderUnavailable" });
  await info.attach("R187-443-local-basis-codec", { body: JSON.stringify(result), contentType: "application/json" });
});

test("R187-470 loads asymmetric PNG, HDR and EXR and cleans up an aborted PNG decode", async ({ page }, info) => {
  const root = "/fixtures/r187/url-formats/";
  const png = encodePng(2, 2, [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255]]);
  const hdr = Buffer.concat([
    Buffer.from("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 2\n"),
    Buffer.from([128, 0, 0, 131, 0, 128, 0, 130, 0, 0, 128, 129, 128, 128, 0, 128])
  ]);
  const exr = exportEXR({ attachments: [{ name: "color", width: 2, height: 2, layers: [{ name: "", channels: [
    { name: "R", type: "float", data: new Float32Array([4, 0, 0, 0.5]) },
    { name: "G", type: "float", data: new Float32Array([0, 2, 0, 0.5]) },
    { name: "B", type: "float", data: new Float32Array([0, 0, 1, 0]) }
  ] }] }] }, { attachment: "color", layer: "", compression: "none" });
  await page.route(`**${root}*`, async route => {
    const file = new URL(route.request().url()).pathname.slice(root.length);
    if (file === "corners.png" || file === "late.png") await route.fulfill({ body: png, contentType: "image/png" });
    else if (file === "high.hdr") await route.fulfill({ body: hdr, contentType: "application/octet-stream" });
    else if (file === "high.exr") await route.fulfill({ body: Buffer.from(exr.data as Uint8Array), contentType: "application/octet-stream" });
    else await route.fulfill({ status: 404 });
  });
  await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`);
  const result = await page.evaluate(async ({ origin, root }) => {
    const { texture } = await import(origin + "/packages/engine/src/public/index.ts") as typeof import("../../packages/engine/src/public/index");
    const { bindAppAssetEventScope, createAppAssetEventScope, unbindAppAssetEventScope } =
      await import(origin + "/packages/engine/src/agent-api/assetEvents.ts") as typeof import("../../packages/engine/src/agent-api/assetEvents");
    const app = {} as NonNullable<NonNullable<Parameters<typeof texture.load>[1]>["app"]>;
    const errors: (string | undefined)[] = [];
    bindAppAssetEventScope(app, createAppAssetEventScope({ onAssetError: event => errors.push(event.url) }));
    const bitmapDecoder = globalThis.createImageBitmap;
    let closes = 0;
    try {
      const image = await texture.load(root + "corners.png", { app });
      const ctx = new OffscreenCanvas(2, 2).getContext("2d")!;
      try { ctx.drawImage(image.texture.source as ImageBitmap, 0, 0); } finally { image.dispose(); }
      const high = [];
      for (const file of ["high.hdr", "high.exr"]) {
        const handle = await texture.load(root + file, { app });
        try {
          const { data, format, flipY } = handle.texture;
          if (!(data instanceof Float32Array || data instanceof Uint16Array)) throw new Error("Expected HDR pixels");
          const values = data instanceof Uint16Array ? Array.from(data, texture.fromHalfFloat) : Array.from(data);
          high.push({ format, flipY, peak: Math.max(...values) });
        } finally { handle.dispose(); }
      }
      await texture.load(root + "missing.png", { app }).then(handle => {
        handle.dispose();
        throw new Error("Missing PNG loaded");
      }, () => undefined);
      let decoding!: () => void;
      const started = new Promise<void>(resolve => { decoding = resolve; });
      let finish!: (bitmap: ImageBitmap) => void;
      globalThis.createImageBitmap = (() => new Promise<ImageBitmap>(resolve => {
        finish = resolve;
        decoding();
      })) as typeof createImageBitmap;
      const late = texture.load(root + "late.png", { app }).then(handle => {
        handle.dispose();
        return "delivered";
      }, (error: Error) => error.name);
      await started;
      unbindAppAssetEventScope(app);
      const lateResult = await late;
      const bitmap = await Reflect.apply(bitmapDecoder, globalThis, [ctx.canvas]) as ImageBitmap;
      const close = bitmap.close.bind(bitmap);
      bitmap.close = () => { closes++; close(); };
      finish(bitmap);
      await new Promise(resolve => setTimeout(resolve, 0));
      return { corners: Array.from(ctx.getImageData(0, 0, 2, 2).data), high, errors, lateResult, closes };
    } finally {
      globalThis.createImageBitmap = bitmapDecoder;
      unbindAppAssetEventScope(app);
    }
  }, { origin: server.origin, root });
  expect(result).toEqual({
    corners: [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255],
    high: [{ format: "rgba16f", flipY: false, peak: 4 }, { format: "rgba16f", flipY: false, peak: 4 }],
    errors: [root + "missing.png"], lateResult: "AbortError", closes: 1
  });
  await info.attach("R187-470-url-formats", { body: JSON.stringify(result), contentType: "application/json" });
});

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-485 ${backend} samples the six reflected axes of a URL cube`, async ({ page }, testInfo) => {
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`, { waitUntil: "domcontentloaded" });
    const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255]];
    const pixels = await page.evaluate(async ({ backend, colors, origin }) => {
      const { texture } = await import(origin + "/packages/engine/src/public/index.ts") as typeof import("../../packages/engine/src/public/index");
      const { createRenderDevice, RenderPipeline, Sampler, TextureBinding, VertexFormat } =
        await import(origin + "/packages/rendering/src/index.ts") as typeof import("../../packages/rendering/src/index");
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 4;
      const image = document.createElement("canvas");
      image.width = image.height = 4;
      const ctx = image.getContext("2d")!;
      const urls = colors.map(([r, g, b]) => {
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(0, 0, 4, 4);
        return image.toDataURL();
      });
      const cube = await texture.loadCube(urls);
      try {
        const device = await createRenderDevice({
          backend, ...(backend === "webgl2" ? { canvas, antialias: false, errorCheckMode: "strict" } : { requireNativeRendering: true })
        });
        try {
          if (device.kind !== backend) throw new Error(`Unexpected backend: ${device.kind}`);
          const target = device.createRenderTarget({ width: 4, height: 4, format: "rgba8", depth: false });
          const vertices = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
          const buffer = device.createBuffer("vertex", vertices.byteLength, vertices);
          const shader = device.createShaderProgram({
            label: "r187-url-cube-reflection",
            marker: "r187-url-cube-reflection",
            vertex: "#version 300 es\n// r187-url-cube-reflection\nlayout(location=0) in vec3 a_position; void main(){gl_Position=vec4(a_position,1.0);}",
            fragment: "#version 300 es\n// r187-url-cube-reflection\nprecision highp float; uniform samplerCube u_cube; uniform vec3 u_incident; out vec4 outColor; void main(){outColor=textureLod(u_cube,reflect(u_incident,vec3(0,0,1)),0.0);}",
            portableBindings: [{ name: "u_cube", kind: "texture-cube", required: true }, { name: "u_incident", kind: "vec3" }],
            webgpu: {
              vertex: "/* @aura3d-bindings */\n@vertex fn main(@location(0) p:vec3<f32>)->@builtin(position) vec4<f32>{return vec4<f32>(p,1.0);}",
              fragment: "/* @aura3d-bindings */\n@fragment fn main()->@location(0) vec4<f32>{return textureSampleLevel(u_cubeTexture,u_cubeSampler,reflect(aura.u_incident,vec3<f32>(0,0,1)),0.0);}"
            }
          });
          const pipeline = new RenderPipeline({
            shader, vertexFormat: VertexFormat.P3, renderState: { cullMode: "none", depthTest: false, depthWrite: false, blend: false }
          });
          try {
            const sampler = new Sampler({ minFilter: "nearest", magFilter: "nearest" });
            const binding = new TextureBinding({ name: "u_cube", texture: cube.texture, sampler, required: true });
            const output: number[][] = [];
            for (const incident of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, -1], [0, 0, 1]] as const) {
              const uniforms = new Map<string, TextureBinding | readonly [number, number, number]>([["u_cube", binding], ["u_incident", incident]]);
              device.beginFrame(4, 4);
              try {
                device.setRenderTarget(target);
                device.clear([0, 0, 0, 0]);
                device.draw(pipeline.createDrawCommand({ vertexBuffer: buffer, vertexCount: 3, uniforms }));
              } finally { device.endFrame(); }
              await device.waitForSubmittedWork?.();
              output.push(Array.from(device.readPixelsAsync ? await device.readPixelsAsync(1, 1, 1, 1) : device.readPixels(1, 1, 1, 1)));
            }
            return output;
          } finally { pipeline.dispose(); shader.dispose(); buffer.dispose(); target.dispose(); }
        } finally { device.dispose(); }
      } finally { cube.dispose(); }
    }, { backend, colors, origin: server.origin });
    await testInfo.attach(`R187-485-${backend}-reflected-axes`, { body: JSON.stringify(pixels), contentType: "application/json" });
    expect(pixels).toEqual(colors.map(rgb => [...rgb, 255]));
  });
}

test("R187-458, R187-477 and R187-495 sample source URL textures in WebGL2 and release the image lease once", async ({ page }, testInfo) => {
  const root = "/fixtures/r187/nested/textures/";
  const files = ["alpha-etc1s.ktx2", "alpha-uastc.ktx2"];
  const fixtures = await Promise.all([encodeBasisFixture(false, false, true), encodeBasisFixture(true, true, true)]);
  await page.route("**/fixtures/r187/nested/textures/*", async route => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1);
    const index = files.findIndex(file => file === name);
    if (index !== -1) {
      await route.fulfill({ status: 200, contentType: "image/ktx2", body: Buffer.from(fixtures[index]!) });
    } else {
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`, { waitUntil: "domcontentloaded" });
  const result = await page.evaluate(async ({ origin, root, files }) => {
    const { texture } = await import(origin + "/packages/engine/src/public/index.ts");
    const { createAssetDecoderRegistry } = await import(origin + "/packages/assets/src/browser-index.ts");
    const { textureUploadFormat, resolveCompressedTextureFormatReal, probeCompressedTextureCapabilities } =
      await import(origin + "/packages/rendering/src/webgl2/TextureFormats.ts") as typeof import("../../packages/rendering/src/webgl2/TextureFormats");
    const { isCompressedTextureFormat } =
      await import(origin + "/packages/rendering/src/Texture.ts") as typeof import("../../packages/rendering/src/Texture");
    const grayCanvas = document.createElement("canvas");
    grayCanvas.width = grayCanvas.height = 1;
    grayCanvas.getContext("2d")!.fillStyle = "#808080";
    grayCanvas.getContext("2d")!.fillRect(0, 0, 1, 1);
    const png = await new Promise<Blob>((resolve, reject) =>
      grayCanvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG encoding failed"))));
    const grayUrl = URL.createObjectURL(png);
    const canvas = document.createElement("canvas");
    canvas.width = 8; canvas.height = 1;
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: false });
    if (!gl) throw new Error("WebGL2 unavailable");
    const program = gl.createProgram()!;
    try {
      for (const [type, source] of [
        [gl.VERTEX_SHADER, "#version 300 es\nout vec2 uv; void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.0-1.0,0,1);}"],
        [gl.FRAGMENT_SHADER, "#version 300 es\nprecision highp float; in vec2 uv; uniform sampler2D image; out vec4 color; void main(){color=texture(image,uv);}"]
      ] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source); gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader failed");
        gl.attachShader(program, shader); gl.deleteShader(shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Program link failed");
      gl.useProgram(program);
      const sample = (backing: Texture): { format: string; sizes: number[][]; pixels: number[][] } => {
        const native = gl.createTexture();
        try {
          gl.bindTexture(gl.TEXTURE_2D, native);
          const compressed = isCompressedTextureFormat(backing.format)
            ? resolveCompressedTextureFormatReal(backing.format, backing.colorSpace, gl)
            : null;
          const upload = compressed === null ? textureUploadFormat(gl, backing) : undefined;
          const sizes: number[][] = [], pixels: number[][] = [];
          for (let level = 0; level < backing.mipLevelCount; level++) {
            const mip = backing.getMipLevel(level);
            const width = mip?.width ?? backing.width;
            const height = mip?.height ?? backing.height;
            sizes.push([width, height]);
            if (compressed !== null && mip) {
              gl.compressedTexImage2D(gl.TEXTURE_2D, level, compressed, width, height, 0, mip.data);
            } else if (mip && upload) {
              gl.texImage2D(gl.TEXTURE_2D, level, upload.internalFormat, width, height, 0, upload.format, upload.type, mip.data);
            } else if (upload && backing.source) {
              gl.texImage2D(gl.TEXTURE_2D, level, upload.internalFormat, upload.format, upload.type, backing.source);
            } else {
              throw new Error(`No source for mip ${level}`);
            }
          }
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          for (const [level, [width]] of sizes.entries()) {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, level);
            gl.viewport(0, 0, width!, 1); gl.drawArrays(gl.TRIANGLES, 0, 3);
            const bytes = new Uint8Array(width! * 4);
            gl.readPixels(0, 0, width!, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
            pixels.push([...bytes]);
          }
          if (gl.getError() !== gl.NO_ERROR) throw new Error(`WebGL upload or sample failed: ${backing.format}`);
          return { format: backing.format, sizes, pixels };
        } finally { gl.deleteTexture(native); }
      };
      const capabilities = probeCompressedTextureCapabilities(gl);
      const registry = createAssetDecoderRegistry({ basePath: "/aura-decoders/", capabilities, maxTextureSize: 8, workerCount: 1 });
      const ktx2 = [];
      try {
        for (const file of files) {
          const compressed = await texture.load(root + file, { ktx2Registry: registry });
          try {
            const fallback = await texture.load(root + file);
            try { ktx2.push({ compressed: sample(compressed.texture), fallback: sample(fallback.texture) }); }
            finally { fallback.dispose(); }
          } finally { compressed.dispose(); }
        }
      } finally { await registry.disposeAsync(); }
      const loaded = await texture.load(grayUrl);
      const linear = texture.data({ width: 1, height: 1, data: new Uint8Array([128, 128, 128, 255]) });
      const bitmap = loaded.texture.source as ImageBitmap;
      const originalClose = bitmap.close.bind(bitmap);
      let closes = 0;
      bitmap.close = () => { closes++; originalClose(); };
      try {
        const srgbSample = sample(loaded.texture).pixels[0]![0]!;
        const linearSample = sample(linear.texture).pixels[0]![0]!;
        const source = texture.source({ image: bitmap, release: () => loaded.dispose() });
        const colorView = source.view({ colorSpace: "srgb" });
        const dataView = source.view({ colorSpace: "linear" });
        let shared: { initial: number[]; revised: number[]; beforeLastRelease: number };
        try {
          if (colorView.texture.source !== bitmap || dataView.texture.source !== bitmap) throw new Error("Views did not share the decoded bitmap");
          const views = [colorView.texture, dataView.texture];
          const sampleViews = () => views.map(backing => sample(backing).pixels[0]![0]! / 255);
          const initial = sampleViews();
          const revisions = views.map(backing => backing.revision);
          source.invalidate();
          if (views.some((backing, i) => backing.revision !== revisions[i]! + 1)) throw new Error("A shared view missed invalidation");
          const revised = sampleViews();
          colorView.dispose();
          shared = { initial, revised, beforeLastRelease: closes };
        } finally { colorView.dispose(); dataView.dispose(); source.dispose(); }
        for (let tick = 0; tick < 30 && closes === 0; tick++) await new Promise(resolve => setTimeout(resolve, 10));
        loaded.dispose(); loaded.dispose();
        return { ktx2, srgbSample: srgbSample / 255, linearSample: linearSample / 255, closes, shared };
      } finally { linear.dispose(); loaded.dispose(); }
    } finally { gl.deleteProgram(program); URL.revokeObjectURL(grayUrl); }
  }, { origin: server.origin, root, files });

  expect(Math.abs(result.srgbSample - 0.216)).toBeLessThanOrEqual(0.005);
  expect(Math.abs(result.linearSample - 0.502)).toBeLessThanOrEqual(0.005);
  expect(result.closes).toBe(1);
  expect(result.shared.beforeLastRelease).toBe(0);
  for (const [srgb, linear] of [result.shared.initial, result.shared.revised]) {
    expect(Math.abs(srgb! - 0.216)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(linear! - 0.502)).toBeLessThanOrEqual(0.005);
  }
  await testInfo.attach("R187-458-shared-image-views", { body: JSON.stringify(result.shared), contentType: "application/json" });
  for (const [index, pair] of result.ktx2.entries()) {
    const sizes = index === 0 ? [[8, 8]] : [[8, 8], [4, 4], [2, 2], [1, 1]];
    expect(pair.compressed.format).not.toBe("rgba8");
    expect(pair.fallback.format).toBe("rgba8");
    expect(pair.compressed.sizes).toEqual(sizes);
    expect(pair.fallback.sizes).toEqual(sizes);
    for (const source of [pair.compressed, pair.fallback]) {
      for (let x = 0; x < 8; x++) expect(Math.abs(source.pixels[0]![x * 4 + 3]! - (x * 32 + 16))).toBeLessThanOrEqual(18);
    }
  }
  await testInfo.attach("R187-477-495-source-samples", { body: JSON.stringify(result), contentType: "application/json" });
});

test("R187-460 uploads only new displayed video frames and cancels its subscription", async ({ page }, testInfo) => {
  await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`, { waitUntil: "domcontentloaded" });
  const result = await page.evaluate(async origin => {
    const { texture } = await import(origin + "/packages/engine/src/public/index.ts");
    const source = document.createElement("canvas");
    source.width = source.height = 8;
    const painter = source.getContext("2d")!;
    const paint = (color: string) => { painter.fillStyle = color; painter.fillRect(0, 0, 8, 8); };
    paint("#ff0000");
    const stream = source.captureStream(15);
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    const nextFrame = () => new Promise<void>((resolve, reject) => {
      const callback = video.requestVideoFrameCallback(() => { clearTimeout(timeout); resolve(); });
      const timeout = setTimeout(() => {
        video.cancelVideoFrameCallback(callback);
        reject(new Error("Timed out waiting for a displayed video frame"));
      }, 5000);
    });
    let cancelled = 0;
    const cancel = video.cancelVideoFrameCallback.bind(video);
    video.cancelVideoFrameCallback = id => { cancelled++; cancel(id); };
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) throw new Error("WebGL2 unavailable");
    const native = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    let handle: ReturnType<typeof texture.video> | undefined;
    try {
      await video.play();
      await nextFrame();
      handle = texture.video({ video, colorSpace: "linear" });
      const backing = handle!.texture;
      let revision = -1, uploads = 0;
      const bind = () => {
        backing.pollContentRevision?.();
        if (backing.revision === revision) return;
        gl.bindTexture(gl.TEXTURE_2D, native);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, video);
        revision = backing.revision;
        uploads++;
      };
      const read = () => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, native, 0);
        const pixel = new Uint8Array(4);
        gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (gl.getError() !== gl.NO_ERROR) throw new Error("Video upload failed");
        return [...pixel];
      };
      bind();
      const red = read();
      paint("#00ff00");
      await nextFrame();
      bind(); bind();
      const green = read();
      video.pause();
      const before = uploads;
      await new Promise(resolve => setTimeout(resolve, 50));
      bind();
      handle!.dispose(); handle!.dispose();
      return { red, green, before, uploads, cancelled };
    } finally {
      handle?.dispose();
      gl.deleteFramebuffer(framebuffer); gl.deleteTexture(native);
      video.pause(); video.srcObject = null; stream.getTracks().forEach(track => track.stop());
    }
  }, server.origin);
  expect(result.red[0]).toBeGreaterThanOrEqual(231);
  expect(result.red[1]).toBeLessThanOrEqual(24);
  expect(result.green[1]).toBeGreaterThanOrEqual(231);
  expect(result.green[0]).toBeLessThanOrEqual(24);
  expect(result).toMatchObject({ before: 2, uploads: 2, cancelled: 1 });
  await testInfo.attach("R187-460-source-samples", { body: JSON.stringify(result), contentType: "application/json" });
});

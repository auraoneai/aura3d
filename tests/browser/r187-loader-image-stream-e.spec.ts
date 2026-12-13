import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { ViteDevServer } from "vite";
import { installedAuraPackageAliases } from "./installed-package-resolve";
import { createServer } from "./native-vite-server";

const moduleName = "virtual:r187-loader-image-stream-e";
const moduleId = `\0${moduleName}`;
const script = `
import { texture } from "@aura3d/engine";
import { FileLoader, ImageBitmapLoader, ImageLoader, LoadContext } from "@aura3d/engine/assets";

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
  for (const name of ["@aura3d/engine", "@aura3d/engine/assets"]) {
    const entry = aliases.find((alias) => alias.find === name);
    if (!entry || realpathSync(entry.replacement).includes("/packages/")) throw new Error(`Expected packed ${name} entrypoint`);
  }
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
        instance.middlewares.use("/r187-file", (request, response) => {
          const path = request.url?.split("?", 1)[0];
          const text = path === "/document" ? "<height>4</height>" : path === "/json" ? '{"height":4}' : "height";
          response.setHeader("Content-Type", "application/octet-stream");
          response.setHeader("Content-Length", Buffer.byteLength(text));
          response.write(text.slice(0, 2));
          setImmediate(() => response.end(text.slice(2)));
        });
      }
    }]
  });
  await server.listen(0);
  origin = server.resolvedUrls?.local[0] ?? "";
  if (!origin) throw new Error("Candidate test server has no local origin");
});

test.afterAll(async () => { await server?.close(); });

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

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
import { FileLoader } from "@aura3d/engine/assets";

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
